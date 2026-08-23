"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
} from "firebase/firestore";
import {
  getDownloadURL,
  getStorage,
  ref as storageRef,
  uploadBytes,
} from "firebase/storage";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowLeft,
  Building2,
  Check,
  ChevronsUpDown,
  FileText,
  GripVertical,
  Heading1,
  ImagePlus,
  List,
  ListOrdered,
  ListTodo,
  MessageSquare,
  Minus,
  MoreVertical,
  Palette,
  Plus,
  Search,
  Star,
  Table2,
  Trash2,
  UserRound,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type NoteSeedType =
  | "client_note"
  | "company_note"
  | "follow_up"
  | "pricing"
  | "project"
  | "template"
  | "archived";

type NoteSeed = {
  id: string;
  title: string;
  body: string;
  group: string;
  updatedLabel: string;
  updatedRaw: string;
  relatedTo: string;
  company: string;
  companyDomain: string;
  type: NoteSeedType;
};

type NoteRelation = {
  relatedTo: string;
  company: string;
  companyDomain: string;
};

type NoteRecord = {
  id: string;
  name: string;
  domain: string;
  type: "Company" | "Person";
  logoUrl?: string;
  source?: string;
  profileUrl?: string;
};

type NoteStatus = "active" | "draft" | "completed" | "archived";
type BlockType =
  | "title"
  | "description"
  | "bullet"
  | "numbered"
  | "todo"
  | "divider"
  | "image"
  | "table";
type BlockColor =
  | "default"
  | "gray"
  | "purple"
  | "blue"
  | "green"
  | "yellow"
  | "red";

type NoteTable = {
  headers: string[];
  rows: string[][];
  columnWidths?: number[];
};

type NoteBlock = {
  id: string;
  type: BlockType;
  text: string;
  done?: boolean;
  dueDate?: string;
  color: BlockColor;
  table?: NoteTable;
  imageUrl?: string;
  imagePath?: string;
  imageName?: string;
  imageAlt?: string;
  imageWidthPct?: number;
  imageFit?: "fit" | "crop";
  imageXPct?: number;
  imageTextEnabled?: boolean;
  imageTextSide?: "left" | "right";
};

type ContextMenuState = {
  open: boolean;
  x: number;
  y: number;
  blockId: string | null;
};

type SelectionToolbarState = {
  open: boolean;
  x: number;
  y: number;
  blockId: string | null;
};

type DragState = {
  blockId: string | null;
  overBlockId: string | null;
  position: "before" | "after";
};

type StyleVars = React.CSSProperties & Record<string, string>;

const IMAGE_DEFAULT_WIDTH_PCT = 70;
const IMAGE_MIN_WIDTH_PCT = 25;
const IMAGE_MAX_WIDTH_PCT = 100;

const TABLE_DEFAULT_COLUMN_WIDTH = 190;
const TABLE_MIN_COLUMN_WIDTH = 110;
const TABLE_MAX_COLUMN_WIDTH = 620;

function clampTableColumnWidth(value: unknown) {
  const numeric = Number(value);

  if (!Number.isFinite(numeric)) {
    return TABLE_DEFAULT_COLUMN_WIDTH;
  }

  return Math.min(
    TABLE_MAX_COLUMN_WIDTH,
    Math.max(TABLE_MIN_COLUMN_WIDTH, numeric),
  );
}

function resolveTableColumnWidths(table: NoteTable) {
  return table.headers.map((_, index) =>
    clampTableColumnWidth(
      table.columnWidths?.[index] ??
        TABLE_DEFAULT_COLUMN_WIDTH,
    ),
  );
}

const STYLE_VARS: StyleVars = {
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
  "--fg-4-10": "rgba(24,25,37,0.10)",
  "--purple-2": "#dad9fc",
  "--purple-4": "#918df6",
};

const STATUS_OPTIONS: { value: NoteStatus; label: string }[] = [
  { value: "active", label: "Active" },
  { value: "draft", label: "Draft" },
  { value: "completed", label: "Completed" },
  { value: "archived", label: "Archived" },
];

const COLOR_OPTIONS: {
  value: BlockColor;
  label: string;
  swatch: string;
  background: string;
  text: string;
  hex: string;
}[] = [
  {
    value: "default",
    label: "Default",
    swatch: "bg-white border border-black/10",
    background: "bg-transparent",
    text: "text-[var(--fg-4)]",
    hex: "#181925",
  },
  {
    value: "gray",
    label: "Gray",
    swatch: "bg-[#f3f3f1]",
    background: "bg-[#f7f7f5]",
    text: "text-[#4f4a45]",
    hex: "#4f4a45",
  },
  {
    value: "purple",
    label: "Purple",
    swatch: "bg-[#eeeafd]",
    background: "bg-[#f5f2ff]",
    text: "text-[#4f3bf4]",
    hex: "#4f3bf4",
  },
  {
    value: "blue",
    label: "Blue",
    swatch: "bg-[#e9f2ff]",
    background: "bg-[#f1f7ff]",
    text: "text-[#2563eb]",
    hex: "#2563eb",
  },
  {
    value: "green",
    label: "Green",
    swatch: "bg-[#eaf7ed]",
    background: "bg-[#f2faf4]",
    text: "text-[#2f7d42]",
    hex: "#2f7d42",
  },
  {
    value: "yellow",
    label: "Yellow",
    swatch: "bg-[#fff3cf]",
    background: "bg-[#fff8df]",
    text: "text-[#946200]",
    hex: "#946200",
  },
  {
    value: "red",
    label: "Red",
    swatch: "bg-[#ffe8e5]",
    background: "bg-[#fff2f0]",
    text: "text-[#b42318]",
    hex: "#b42318",
  },
];

const TEXT_COLOR_OPTIONS = [
  { label: "Black", hex: "#181925", swatch: "bg-[#181925]" },
  { label: "Gray", hex: "#6b7280", swatch: "bg-[#6b7280]" },
  { label: "Purple", hex: "#4f3bf4", swatch: "bg-[#4f3bf4]" },
  { label: "Blue", hex: "#2563eb", swatch: "bg-[#2563eb]" },
  { label: "Green", hex: "#2f7d42", swatch: "bg-[#2f7d42]" },
  { label: "Yellow", hex: "#946200", swatch: "bg-[#d97706]" },
  { label: "Red", hex: "#b42318", swatch: "bg-[#b42318]" },
];

const FONT_SIZE_OPTIONS = Array.from({ length: 23 }, (_, index) => index + 10);

function makeId(prefix = "block") {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function readRouteParamValue(value: unknown) {
  if (Array.isArray(value)) {
    return decodeURIComponent(String(value[0] || "")).trim();
  }

  return decodeURIComponent(String(value || "")).trim();
}


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceValue(value: unknown) {
  return String(value ?? "").trim();
}

function persistNoteWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      context.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Browser storage must never block note loading.
  }
}

function readStoredNoteWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage
        .getItem(ORGANISATION_ID_KEY)
        ?.trim() ||
      window.localStorage
        .getItem("banticoOrganisationId")
        ?.trim() ||
      window.localStorage
        .getItem("organisationId")
        ?.trim() ||
      "";

    workspaceId =
      window.sessionStorage
        .getItem(WORKSPACE_ID_KEY)
        ?.trim() ||
      window.localStorage
        .getItem("bantico:selectedWorkspaceId")
        ?.trim() ||
      window.localStorage
        .getItem("workspaceId")
        ?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceValue(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanWorkspaceValue(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolveNoteWorkspaceContext(
  user: User,
  item?: {
    organisationId?: string;
    workspaceId?: string;
  },
): Promise<BanticoWorkspaceContext> {
  const itemOrganisationId =
    cleanWorkspaceValue(item?.organisationId);
  const itemWorkspaceId =
    cleanWorkspaceValue(item?.workspaceId);

  if (itemOrganisationId && itemWorkspaceId) {
    const snapshot = await getDoc(
      doc(
        db,
        "Organisation",
        itemOrganisationId,
        "WorkSpace",
        itemWorkspaceId,
      ),
    );

    if (snapshot.exists()) {
      const context = {
        organisationId: itemOrganisationId,
        workspaceId: itemWorkspaceId,
      };
      persistNoteWorkspaceContext(context);
      return context;
    }
  }

  if (typeof window !== "undefined") {
    const params = new URLSearchParams(window.location.search);

    const organisationId =
      params.get("organisationId")?.trim() ||
      params.get("organizationId")?.trim() ||
      "";

    const workspaceId =
      params.get("workspaceId")?.trim() ||
      params.get("workSpaceId")?.trim() ||
      "";

    if (organisationId && workspaceId) {
      const snapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        ),
      );

      if (snapshot.exists()) {
        const context = { organisationId, workspaceId };
        persistNoteWorkspaceContext(context);
        return context;
      }
    }
  }

  const stored = readStoredNoteWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const snapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (snapshot.exists()) {
      persistNoteWorkspaceContext(stored);
      return stored;
    }
  }

  const ownedOrganisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(10),
    ),
  );

  for (const organisationDocument of ownedOrganisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId = cleanWorkspaceValue(
      organisationData.currentWorkspaceId,
    );

    if (currentWorkspaceId) {
      const snapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (snapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };
        persistNoteWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        limit(10),
      ),
    );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistNoteWorkspaceContext(context);
      return context;
    }
  }

  // Team-member fallback. Canonical membership lives in:
  // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}
  const peopleMatches = await getDocs(
    query(
      collectionGroup(db, "People"),
      where("uid", "==", user.uid),
      limit(20),
    ),
  );

  for (const personDocument of peopleMatches.docs) {
    const personData =
      personDocument.data() as Record<string, unknown>;
    const status =
      cleanWorkspaceValue(personData.status).toLowerCase();

    if (
      status === "inactive" ||
      status === "disabled" ||
      status === "removed"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceValue(personData.organisationId) ||
      cleanWorkspaceValue(personData.organizationId);
    const workspaceId =
      cleanWorkspaceValue(personData.workspaceId) ||
      cleanWorkspaceValue(personData.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const context = { organisationId, workspaceId };
    persistNoteWorkspaceContext(context);
    return context;
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be resolved.",
  );
}

function getNoteWorkspaceRef(
  context: BanticoWorkspaceContext,
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function noteTypeLabel(type: NoteSeedType) {
  if (type === "client_note") return "Client note";
  if (type === "company_note") return "Company note";
  if (type === "follow_up") return "Follow-up";
  if (type === "pricing") return "Pricing";
  if (type === "project") return "Project";
  if (type === "template") return "Template";
  return "Archived";
}

function statusTextClass(status: NoteStatus) {
  if (status === "active") return "text-[#2563eb]";
  if (status === "draft") return "text-[#b45309]";
  if (status === "completed") return "text-[#2f7d42]";
  return "text-[#6b7280]";
}

function defaultTextForBlock(type: BlockType) {
  if (type === "title") return "New title";
  if (type === "description") return "";
  if (type === "bullet") return "New point";
  if (type === "numbered") return "New point";
  if (type === "todo") return "New task";
  if (type === "table") return "";
  return "";
}

function createBlock(type: BlockType, text = defaultTextForBlock(type)): NoteBlock {
  return {
    id: makeId(type),
    type,
    text,
    done: false,
    dueDate: "",
    color: "default",
  };
}

function createDefaultBlocks(note: NoteSeed | null): NoteBlock[] {
  if (!note) {
    return [
      createBlock("title", "Untitled note"),
      createBlock("description", "Write your note here."),
      createBlock("todo", "Add next step"),
    ];
  }

  return [
    createBlock("title", note.title),
    createBlock("description", note.body),
    createBlock("todo", `Follow up with ${note.relatedTo}`),
  ];
}

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function parseMarkdownTable(value: string): NoteTable | null {
  const lines = value
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const tableLines = lines.filter(
    (line) => line.startsWith("|") && line.endsWith("|"),
  );

  if (tableLines.length < 2) return null;

  const parseRow = (line: string) =>
    line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  const headers = parseRow(tableLines[0]).filter(Boolean);
  const separator = parseRow(tableLines[1]);
  const looksLikeSeparator =
    separator.length >= headers.length &&
    separator.every((cell) => /^:?-{3,}:?$/.test(cell.replace(/\s/g, "")));

  if (!headers.length || !looksLikeSeparator) return null;

  const rows = tableLines
    .slice(2)
    .map(parseRow)
    .filter((row) => row.some((cell) => cell.trim().length > 0))
    .map((row) => headers.map((_, index) => row[index] || ""));

  if (!rows.length) return null;

  return { headers, rows };
}

function sortIndexedKeys(value: Record<string, unknown>, prefix: string) {
  return Object.keys(value).sort((a, b) => {
    const aNumber = Number(a.replace(prefix, ""));
    const bNumber = Number(b.replace(prefix, ""));

    if (Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return aNumber - bNumber;
    }

    return a.localeCompare(b);
  });
}

function normalizeTable(value: unknown): NoteTable | undefined {
  if (!value || typeof value !== "object") return undefined;

  const data = value as Record<string, unknown>;

  let headers: string[] = [];

  if (Array.isArray(data.headers)) {
    headers = data.headers.map((item) => String(item ?? "").trim()).filter(Boolean);
  } else if (data.columns && typeof data.columns === "object" && !Array.isArray(data.columns)) {
    const columns = data.columns as Record<string, unknown>;
    headers = sortIndexedKeys(columns, "c")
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

    rows = sortIndexedKeys(rowMap, "r")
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

  let columnWidths: number[] | undefined;

  const rawColumnWidths = data.columnWidths;

  if (Array.isArray(rawColumnWidths)) {
    columnWidths = headers.map((_, index) =>
      clampTableColumnWidth(rawColumnWidths[index]),
    );
  } else if (
    data.widths &&
    typeof data.widths === "object" &&
    !Array.isArray(data.widths)
  ) {
    const widths = data.widths as Record<string, unknown>;

    columnWidths = headers.map((_, index) =>
      clampTableColumnWidth(widths[`c${index}`]),
    );
  }

  return {
    headers,
    rows,
    columnWidths,
  };
}

function NoteTableCheckbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={
        indeterminate
          ? "mixed"
          : checked
      }
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#8677ff] bg-[#8677ff] text-white"
          : "border-[#d9dade] bg-[#FAFAFA] text-transparent hover:border-[#a2a4a7]",
      ].join(" ")}
      style={{ borderRadius: 5 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[7px] rounded-full bg-[#FAFAFA]" />
      ) : (
        <Check
          className="h-[10px] w-[10px]"
          strokeWidth={2.6}
        />
      )}
    </button>
  );
}

function NoteTableResizeHandle({
  columnIndex,
  onResize,
  onReset,
}: {
  columnIndex: number;
  onResize: (
    columnIndex: number,
    delta: number,
  ) => void;
  onReset: (
    columnIndex: number,
  ) => void;
}) {
  const [dragging, setDragging] =
    useState(false);
  const startXRef =
    useRef(0);
  const appliedDeltaRef =
    useRef(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (
      event: MouseEvent,
    ) => {
      const totalDelta =
        event.clientX -
        startXRef.current;

      const incrementalDelta =
        totalDelta -
        appliedDeltaRef.current;

      appliedDeltaRef.current =
        totalDelta;

      onResize(
        columnIndex,
        incrementalDelta,
      );
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor =
        "";
      document.body.style.userSelect =
        "";
    };

    window.addEventListener(
      "mousemove",
      handleMove,
    );

    window.addEventListener(
      "mouseup",
      handleUp,
    );

    return () => {
      window.removeEventListener(
        "mousemove",
        handleMove,
      );

      window.removeEventListener(
        "mouseup",
        handleUp,
      );
    };
  }, [
    columnIndex,
    dragging,
    onResize,
  ]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize column ${
        columnIndex + 1
      }`}
      onDoubleClick={() =>
        onReset(columnIndex)
      }
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();

        startXRef.current =
          event.clientX;

        appliedDeltaRef.current =
          0;

        setDragging(true);

        document.body.style.cursor =
          "col-resize";

        document.body.style.userSelect =
          "none";
      }}
      className="absolute -right-[5px] top-0 z-30 h-full w-[10px] cursor-col-resize"
    >
      <span
        className={[
          "absolute bottom-0 left-[4px] top-0 w-px transition-colors",
          dragging
            ? "bg-[#8677ff]"
            : "bg-transparent group-hover/header:bg-[#d5d6d8]",
        ].join(" ")}
      />
    </div>
  );
}

function createTableBlock(markdown: string): NoteBlock | null {
  const table = parseMarkdownTable(markdown);

  if (!table) return null;

  return {
    id: makeId("table"),
    type: "table",
    text: markdown.trim(),
    color: "default",
    table,
  };
}

function dateInputDaysFromNow(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);

  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(date.getDate()).padStart(2, "0")}`;
}

function createOutreachLeadTemplateBlocks(relation: NoteRelation): NoteBlock[] {
  const company = relation.company && relation.company !== "No company"
    ? relation.company
    : "this lead";
  const relatedTo = relation.relatedTo && relation.relatedTo !== "Unassigned"
    ? relation.relatedTo
    : "the lead";

  const safeCompany = escapeHtml(company);
  const safeRelatedTo = escapeHtml(relatedTo);

  return [
    createBlock("title", `Outreach lead note · ${company}`),
    createBlock(
      "description",
      `<strong>Lead context</strong><br/><br/>` +
        `<strong>Company:</strong> ${safeCompany}<br/>` +
        `<strong>Person / account:</strong> ${safeRelatedTo}<br/>` +
        `<strong>Goal:</strong> understand whether this account has a real outreach, follow-up, or sales-timing problem Bantico can help with.`,
    ),
    createBlock("description", `<strong>Why this lead could fit Bantico</strong>`),
    createBlock(
      "bullet",
      `They likely care about turning outreach into booked conversations, replies, or paid work.`,
    ),
    createBlock(
      "bullet",
      `Bantico can track known leads after a link is shared, so follow-up timing is no longer guessed.`,
    ),
    createBlock(
      "bullet",
      `The best angle is not generic CRM software — it is visibility into what happens after the link is sent.`,
    ),
    createBlock("description", `<strong>Outreach angle</strong>`),
    createBlock(
      "numbered",
      `Mention the exact workflow: cold emails, LinkedIn messages, proposals, or payment links.`,
    ),
    createBlock(
      "numbered",
      `Point out the hidden problem: they do not know when the lead comes back later.`,
    ),
    createBlock(
      "numbered",
      `Keep the message short, human, and focused on timing signals instead of dashboards.`,
    ),
    createBlock(
      "description",
      `<strong>Suggested first message</strong><br/><br/>` +
        `Hey ${safeRelatedTo}, quick question — when you send a prospect or client a link and they do not reply, do you currently know if they come back later and check the page again? ` +
        `I am building Bantico for exactly that: tracking known leads after outreach so you can follow up when they are actually active, not randomly.`,
    ),
    {
      ...createBlock("todo", `Research ${company} and confirm the right contact`),
      dueDate: dateInputDaysFromNow(0),
    },
    {
      ...createBlock("todo", `Write first outreach message for ${company}`),
      dueDate: dateInputDaysFromNow(1),
    },
    {
      ...createBlock("todo", `Follow up if ${relatedTo} opens or revisits the link`),
      dueDate: dateInputDaysFromNow(3),
    },
  ];
}


type BanticoTemplateGroup =
  | "suggested"
  | "sales_workflow"
  | "client_work";

type BanticoTemplateId =
  | "outreach_lead_note"
  | "website_visit_follow_up"
  | "discovery_call_notes"
  | "partnership_opportunity"
  | "pricing_objection_notes"
  | "cold_outreach_research"
  | "linkedin_dm_follow_up"
  | "email_sequence_notes"
  | "lead_qualification"
  | "reactivation_note"
  | "client_kickoff_notes"
  | "payment_follow_up"
  | "renewal_reminder"
  | "project_handoff";

type BanticoTemplate = {
  id: BanticoTemplateId;
  title: string;
  description: string;
  group: BanticoTemplateGroup;
  tag: string;
};

const BANTICO_TEMPLATES: BanticoTemplate[] = [
  {
    id: "outreach_lead_note",
    title: "Outreach lead note",
    description: "Research the lead, define the angle, draft the message, and add follow-up tasks.",
    group: "suggested",
    tag: "Lead",
  },
  {
    id: "website_visit_follow_up",
    title: "Follow-up after website visit",
    description: "For a known lead who came back after your outreach or sequence.",
    group: "suggested",
    tag: "Signal",
  },
  {
    id: "discovery_call_notes",
    title: "Discovery call notes",
    description: "Capture pain points, current workflow, objections, budget, and next steps.",
    group: "suggested",
    tag: "Call",
  },
  {
    id: "partnership_opportunity",
    title: "Partnership opportunity",
    description: "Evaluate whether the account is a useful partner, channel, or co-marketing fit.",
    group: "suggested",
    tag: "Partner",
  },
  {
    id: "pricing_objection_notes",
    title: "Pricing objection notes",
    description: "Track price concerns, value gaps, budget context, and a cleaner follow-up.",
    group: "suggested",
    tag: "Objection",
  },
  {
    id: "cold_outreach_research",
    title: "Cold outreach research",
    description: "Collect trigger events, ICP fit, likely pain, and the reason to contact them now.",
    group: "sales_workflow",
    tag: "Research",
  },
  {
    id: "linkedin_dm_follow_up",
    title: "LinkedIn DM follow-up",
    description: "Plan a short human follow-up without sounding automated or spammy.",
    group: "sales_workflow",
    tag: "LinkedIn",
  },
  {
    id: "email_sequence_notes",
    title: "Email sequence notes",
    description: "Track sequence angle, replies, clicks, objections, and next follow-up move.",
    group: "sales_workflow",
    tag: "Email",
  },
  {
    id: "lead_qualification",
    title: "Lead qualification",
    description: "Score fit, urgency, pain, authority, timing, and next action.",
    group: "sales_workflow",
    tag: "Qualify",
  },
  {
    id: "reactivation_note",
    title: "Re-activation note",
    description: "For old or quiet leads that became active again after a long gap.",
    group: "sales_workflow",
    tag: "Return",
  },
  {
    id: "client_kickoff_notes",
    title: "Client kickoff notes",
    description: "Clarify scope, deliverables, dates, payment, communication, and owner.",
    group: "client_work",
    tag: "Client",
  },
  {
    id: "payment_follow_up",
    title: "Payment follow-up",
    description: "Track unpaid work, payment link status, friendly reminder copy, and due date.",
    group: "client_work",
    tag: "Payment",
  },
  {
    id: "renewal_reminder",
    title: "Renewal reminder",
    description: "Prepare renewal timing, value delivered, next package, and reminder tasks.",
    group: "client_work",
    tag: "Renewal",
  },
  {
    id: "project_handoff",
    title: "Project handoff",
    description: "Summarize delivered work, access, links, open items, and next owner.",
    group: "client_work",
    tag: "Handoff",
  },
];

const TEMPLATE_TAG_COLORS = [
  "#EFBBA7",
  "#A7DDEE",
  "#B2E4B8",
  "#BDE4DD",
  "#ECAFC6",
  "#CBB0E0",
] as const;

function getTemplateTagColor(index: number) {
  return TEMPLATE_TAG_COLORS[index % TEMPLATE_TAG_COLORS.length];
}

function templateGroupLabel(group: BanticoTemplateGroup) {
  if (group === "suggested") return "Suggested for this lead";
  if (group === "sales_workflow") return "Sales workflow";
  return "Client / work";
}

function getTemplateIcon(template: BanticoTemplate) {
  if (template.group === "suggested") {
    return <MessageSquare size={14} strokeWidth={2} />;
  }

  if (template.group === "sales_workflow") {
    return <ListTodo size={14} strokeWidth={2} />;
  }

  return <FileText size={14} strokeWidth={2} />;
}

function createWorkflowTemplateBlocks({
  relation,
  title,
  introTitle,
  intro,
  bullets,
  numberedTitle,
  numbered,
  messageTitle,
  message,
  todos,
}: {
  relation: NoteRelation;
  title: string;
  introTitle: string;
  intro: string;
  bullets: string[];
  numberedTitle: string;
  numbered: string[];
  messageTitle: string;
  message: string;
  todos: Array<{ text: string; days: number }>;
}): NoteBlock[] {
  const company = relation.company && relation.company !== "No company"
    ? relation.company
    : "this lead";
  const relatedTo = relation.relatedTo && relation.relatedTo !== "Unassigned"
    ? relation.relatedTo
    : "the lead";

  const safeCompany = escapeHtml(company);
  const safeRelatedTo = escapeHtml(relatedTo);

  return [
    createBlock("title", title.replaceAll("{company}", company).replaceAll("{lead}", relatedTo)),
    createBlock(
      "description",
      `<strong>${escapeHtml(introTitle)}</strong><br/><br/>` +
        intro
          .replaceAll("{company}", safeCompany)
          .replaceAll("{lead}", safeRelatedTo),
    ),
    createBlock("description", `<strong>${escapeHtml(numberedTitle)}</strong>`),
    ...numbered.map((item) =>
      createBlock(
        "numbered",
        item.replaceAll("{company}", safeCompany).replaceAll("{lead}", safeRelatedTo),
      ),
    ),
    createBlock("description", `<strong>Signals / notes</strong>`),
    ...bullets.map((item) =>
      createBlock(
        "bullet",
        item.replaceAll("{company}", safeCompany).replaceAll("{lead}", safeRelatedTo),
      ),
    ),
    createBlock(
      "description",
      `<strong>${escapeHtml(messageTitle)}</strong><br/><br/>` +
        message
          .replaceAll("{company}", safeCompany)
          .replaceAll("{lead}", safeRelatedTo),
    ),
    ...todos.map((todo) => ({
      ...createBlock(
        "todo",
        todo.text.replaceAll("{company}", company).replaceAll("{lead}", relatedTo),
      ),
      dueDate: dateInputDaysFromNow(todo.days),
    })),
  ];
}

function createBanticoTemplateBlocks(
  templateId: BanticoTemplateId,
  relation: NoteRelation,
): NoteBlock[] {
  if (templateId === "outreach_lead_note") {
    return createOutreachLeadTemplateBlocks(relation);
  }

  if (templateId === "website_visit_follow_up") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Follow-up after website visit · {company}",
      introTitle: "Why this matters now",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Signal:</strong> this known lead visited again after outreach, which means the follow-up window may be open right now.`,
      numberedTitle: "Follow-up plan",
      numbered: [
        "Check which page {lead} visited and what that page tells you about intent.",
        "Reference the page or topic lightly — do not sound like surveillance.",
        "Ask one simple question that makes it easy to reply.",
      ],
      bullets: [
        "Do not restart a generic sequence.",
        "Use timing: they came back, so follow up while the context is fresh.",
        "Best CTA: ask if it is worth a quick look or if timing changed.",
      ],
      messageTitle: "Suggested follow-up",
      message:
        `Hey {lead}, quick one — I saw there may be renewed interest around {company}'s outreach / follow-up workflow. ` +
        `Is this still something worth looking at, or should I circle back later?`,
      todos: [
        { text: "Check latest visit/page activity for {company}", days: 0 },
        { text: "Send soft follow-up to {lead}", days: 0 },
        { text: "Add reminder if no reply", days: 2 },
      ],
    });
  }

  if (templateId === "discovery_call_notes") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Discovery call notes · {company}",
      introTitle: "Call context",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Goal:</strong> understand current outreach, tracking, follow-up, and sales workflow pain before pitching Bantico.`,
      numberedTitle: "Questions to ask",
      numbered: [
        "Where do your leads currently come from?",
        "What happens after a sequence ends and nobody replies?",
        "How do you know a lead came back to the website, pricing page, or proposal later?",
        "What follow-up task is currently manual or easy to forget?",
      ],
      bullets: [
        "Listen for spreadsheet, CRM, manual reminders, or missed timing language.",
        "Strong fit if they already send links but cannot connect visits back to known leads.",
        "Weak fit if they only need generic task tracking.",
      ],
      messageTitle: "Next-step summary",
      message:
        `Based on the call, {company} needs clearer visibility into what happens after the link is sent and when a lead becomes active again.`,
      todos: [
        { text: "Write call summary for {company}", days: 0 },
        { text: "Send recap and next step to {lead}", days: 1 },
        { text: "Create follow-up reminder", days: 3 },
      ],
    });
  }

  if (templateId === "partnership_opportunity") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Partnership opportunity · {company}",
      introTitle: "Partnership context",
      intro:
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Contact:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> decide whether this could become a channel, co-marketing, referral, integration, or service partnership.`,
      numberedTitle: "Evaluate fit",
      numbered: [
        "Audience overlap: do they reach founders, agencies, outbound teams, or service sellers?",
        "Mutual value: what do they get from mentioning or using Bantico?",
        "Distribution path: newsletter, community, client base, integration, or content.",
      ],
      bullets: [
        "Look for shared ICP, not just a big logo.",
        "Best partner: someone who already talks to teams with messy outreach follow-up.",
        "Avoid vague partnerships without a clear distribution action.",
      ],
      messageTitle: "Partnership opener",
      message:
        `Hey {lead}, I noticed {company} works with a similar audience. Bantico tracks what happens after a lead clicks an outreach link, so teams can follow up at the right moment. Could be interesting to explore a small co-marketing or referral test if there is audience overlap.`,
      todos: [
        { text: "Check audience overlap for {company}", days: 0 },
        { text: "Draft partnership angle", days: 1 },
        { text: "Follow up with {lead}", days: 3 },
      ],
    });
  }

  if (templateId === "pricing_objection_notes") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Pricing objection notes · {company}",
      introTitle: "Objection context",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Goal:</strong> separate real budget constraints from unclear value or bad timing.`,
      numberedTitle: "Clarify the objection",
      numbered: [
        "What price or plan did they react to?",
        "Was the objection budget, trust, priority, missing feature, or unclear ROI?",
        "What signal would prove value quickly?",
      ],
      bullets: [
        "Do not discount before understanding the gap.",
        "Tie pricing back to saved follow-up time, recovered leads, and booked calls.",
        "A small paid pilot may be better than a broad discount.",
      ],
      messageTitle: "Reply angle",
      message:
        `Totally fair on pricing. The main value is not another dashboard — it is knowing when a known lead comes back so follow-up happens while they are active. Would a small pilot make more sense than committing to a full workflow right away?`,
      todos: [
        { text: "Document exact objection from {lead}", days: 0 },
        { text: "Prepare value-based reply", days: 1 },
        { text: "Follow up with pilot option", days: 2 },
      ],
    });
  }

  if (templateId === "cold_outreach_research") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Cold outreach research · {company}",
      introTitle: "Research target",
      intro:
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Person:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> find a real reason to contact this lead without sounding generic.`,
      numberedTitle: "Research checklist",
      numbered: [
        "Find what {company} sells and who they sell to.",
        "Look for current outreach, sales, hiring, launch, or agency signals.",
        "Choose one concrete trigger to mention in the first line.",
      ],
      bullets: [
        "Good trigger: active outbound, new offer, agency growth, hiring SDRs, product launch.",
        "Bad trigger: vague compliment or generic industry observation.",
        "Tie the angle to known lead tracking after a link is shared.",
      ],
      messageTitle: "Cold message draft",
      message:
        `Hey {lead}, noticed {company} seems to be doing outreach / growth work. Curious — when someone clicks a link from your outreach but does not reply, do you know if they come back later? I am building Bantico to make that visible for known leads.`,
      todos: [
        { text: "Find one trigger for {company}", days: 0 },
        { text: "Write first cold message", days: 0 },
        { text: "Add {lead} to outreach list", days: 1 },
      ],
    });
  }

  if (templateId === "linkedin_dm_follow_up") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "LinkedIn DM follow-up · {company}",
      introTitle: "DM context",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Goal:</strong> follow up like a human, not like an automated sequence.`,
      numberedTitle: "DM structure",
      numbered: [
        "Start with context from the previous message or visit signal.",
        "Use one short line about the problem.",
        "End with a low-pressure question.",
      ],
      bullets: [
        "Keep it under 400 characters if possible.",
        "Do not send more than a safe daily LinkedIn volume.",
        "Best CTA: ask if this is relevant, not if they want a demo.",
      ],
      messageTitle: "DM draft",
      message:
        `Hey {lead}, quick follow-up — the thing I am solving with Bantico is knowing when a known lead comes back after the sequence/link was already sent. Is that something {company} currently tracks, or is it still mostly guessing?`,
      todos: [
        { text: "Review previous LinkedIn context for {lead}", days: 0 },
        { text: "Send short DM follow-up", days: 0 },
        { text: "Set reminder if no reply", days: 3 },
      ],
    });
  }

  if (templateId === "email_sequence_notes") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Email sequence notes · {company}",
      introTitle: "Sequence context",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Goal:</strong> track the outreach angle, sequence state, clicks, replies, and next move.`,
      numberedTitle: "Sequence notes",
      numbered: [
        "Main pain angle used in the sequence.",
        "Link sent and page destination.",
        "Open / click / website visit signals.",
        "Reply, objection, or silence.",
      ],
      bullets: [
        "If there was a click but no reply, follow-up should reference the problem, not the click directly.",
        "If there was no signal, wait or test a different angle.",
        "If there was a pricing visit, prioritize the lead.",
      ],
      messageTitle: "Next email idea",
      message:
        `Hey {lead}, checking back once — if tracking lead interest after a sequence is still manual at {company}, Bantico might help. It shows when a known lead comes back later so your team can follow up at the right time.`,
      todos: [
        { text: "Log current sequence step for {company}", days: 0 },
        { text: "Check latest lead signal", days: 1 },
        { text: "Send next email if signal is strong", days: 2 },
      ],
    });
  }

  if (templateId === "lead_qualification") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Lead qualification · {company}",
      introTitle: "Qualification summary",
      intro:
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> decide if this account deserves follow-up, nurturing, or removal.`,
      numberedTitle: "Qualification criteria",
      numbered: [
        "ICP fit: outbound team, founder, agency, freelancer, or service seller.",
        "Pain: do they send links and lose visibility after the click?",
        "Urgency: do they currently miss follow-up timing?",
        "Ability to pay: is the workflow valuable enough to budget for?",
      ],
      bullets: [
        "High priority if they have known leads and repeated page visits.",
        "Medium priority if they only need better notes/tasks.",
        "Low priority if they do not do outreach or send tracked links.",
      ],
      messageTitle: "Qualification decision",
      message:
        `{company} should be treated as a qualified lead if they already run outreach and need better timing signals after a link is sent.`,
      todos: [
        { text: "Score fit for {company}", days: 0 },
        { text: "Choose next action for {lead}", days: 1 },
        { text: "Move lead to correct list/status", days: 1 },
      ],
    });
  }

  if (templateId === "reactivation_note") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Re-activation note · {company}",
      introTitle: "Why this lead is active again",
      intro:
        `<strong>Lead:</strong> {lead}<br/>` +
        `<strong>Company:</strong> {company}<br/>` +
        `<strong>Goal:</strong> restart the conversation because there is a new signal, not because the calendar says so.`,
      numberedTitle: "Re-activation plan",
      numbered: [
        "Identify the last touchpoint and why the conversation went quiet.",
        "Capture the new signal that makes this lead worth revisiting.",
        "Send a short context-aware message.",
      ],
      bullets: [
        "Do not pretend this is a fresh lead.",
        "Best timing: same day as the new activity.",
        "Keep the tone warm and optional.",
      ],
      messageTitle: "Re-activation message",
      message:
        `Hey {lead}, resurfacing this because timing may have changed. If {company} is still trying to understand which leads come back after outreach, Bantico could help with that exact signal.`,
      todos: [
        { text: "Review old conversation with {lead}", days: 0 },
        { text: "Write re-activation note", days: 0 },
        { text: "Follow up only if there is another signal", days: 4 },
      ],
    });
  }

  if (templateId === "client_kickoff_notes") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Client kickoff notes · {company}",
      introTitle: "Kickoff context",
      intro:
        `<strong>Client:</strong> {company}<br/>` +
        `<strong>Main contact:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> make scope, deliverables, dates, communication, and payment clear before work starts.`,
      numberedTitle: "Kickoff checklist",
      numbered: [
        "Confirm scope and what is not included.",
        "Confirm payment link, amount, due date, and status.",
        "Confirm service start date, end date, and renewal reminder.",
        "Confirm how updates should be sent.",
      ],
      bullets: [
        "Good kickoff prevents messy follow-ups later.",
        "Save all client terms in Bantico instead of a random spreadsheet.",
        "Add protection notes if scope or payment risk exists.",
      ],
      messageTitle: "Kickoff note",
      message:
        `For {company}, the next step is to confirm scope, payment status, key dates, and follow-up ownership before work starts.`,
      todos: [
        { text: "Confirm scope with {lead}", days: 0 },
        { text: "Create or send payment link", days: 1 },
        { text: "Add renewal/reminder date", days: 2 },
      ],
    });
  }

  if (templateId === "payment_follow_up") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Payment follow-up · {company}",
      introTitle: "Payment context",
      intro:
        `<strong>Client:</strong> {company}<br/>` +
        `<strong>Contact:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> follow up without sounding awkward and keep the payment status clear.`,
      numberedTitle: "Follow-up checklist",
      numbered: [
        "Check payment link status.",
        "Confirm due date and whether work has started.",
        "Send a friendly reminder with the payment link.",
      ],
      bullets: [
        "Keep the message short and neutral.",
        "Mention the next step after payment, not only the money.",
        "Record paid date once completed.",
      ],
      messageTitle: "Payment reminder",
      message:
        `Hey {lead}, quick reminder for {company} — once the payment is completed, I can move ahead with the next step. Here is the payment link again: [payment link]`,
      todos: [
        { text: "Check payment status for {company}", days: 0 },
        { text: "Send payment reminder to {lead}", days: 0 },
        { text: "Update paid/unpaid status", days: 1 },
      ],
    });
  }

  if (templateId === "renewal_reminder") {
    return createWorkflowTemplateBlocks({
      relation,
      title: "Renewal reminder · {company}",
      introTitle: "Renewal context",
      intro:
        `<strong>Client:</strong> {company}<br/>` +
        `<strong>Contact:</strong> {lead}<br/>` +
        `<strong>Goal:</strong> ask for renewal before the service period ends instead of forgetting.`,
      numberedTitle: "Renewal plan",
      numbered: [
        "Summarize what was delivered.",
        "Show the next month/package option.",
        "Ask before the current period ends.",
      ],
      bullets: [
        "Best timing: before the end date, not after.",
        "Mention outcome/value first.",
        "Make the renewal decision easy.",
      ],
      messageTitle: "Renewal message",
      message:
        `Hey {lead}, the current work period for {company} is coming up soon. I can continue with the next cycle if you want — same setup, or we can adjust scope based on what worked best.`,
      todos: [
        { text: "Review delivered work for {company}", days: 0 },
        { text: "Prepare renewal offer", days: 1 },
        { text: "Send renewal reminder to {lead}", days: 2 },
      ],
    });
  }

  return createWorkflowTemplateBlocks({
    relation,
    title: "Project handoff · {company}",
    introTitle: "Handoff context",
    intro:
      `<strong>Client:</strong> {company}<br/>` +
      `<strong>Contact:</strong> {lead}<br/>` +
      `<strong>Goal:</strong> make sure delivered work, access, open items, and ownership are clear.`,
    numberedTitle: "Handoff checklist",
    numbered: [
      "List what was delivered.",
      "Add links, files, access, or assets.",
      "Write open items and owner.",
      "Confirm final approval or next step.",
    ],
    bullets: [
      "Good handoff reduces support confusion later.",
      "Keep all final links in one note.",
      "Add renewal or next project reminder if relevant.",
    ],
    messageTitle: "Handoff summary",
    message:
      `For {company}, final handoff should include delivered work, access, open items, and the next owner so nothing gets lost after delivery.`,
    todos: [
      { text: "Collect handoff links/assets for {company}", days: 0 },
      { text: "Send handoff summary to {lead}", days: 1 },
      { text: "Set follow-up or renewal reminder", days: 7 },
    ],
  });
}

function isNoteStatus(value: unknown): value is NoteStatus {
  return (
    value === "active" ||
    value === "draft" ||
    value === "completed" ||
    value === "archived"
  );
}

function isBlockType(value: unknown): value is BlockType {
  return (
    value === "title" ||
    value === "description" ||
    value === "bullet" ||
    value === "numbered" ||
    value === "todo" ||
    value === "divider" ||
    value === "image" ||
    value === "table"
  );
}

function isBlockColor(value: unknown): value is BlockColor {
  return (
    value === "default" ||
    value === "gray" ||
    value === "purple" ||
    value === "blue" ||
    value === "green" ||
    value === "yellow" ||
    value === "red"
  );
}

function clampImageWidth(value: unknown) {
  const n = Number(value);
  if (!Number.isFinite(n)) return IMAGE_DEFAULT_WIDTH_PCT;
  return Math.min(IMAGE_MAX_WIDTH_PCT, Math.max(IMAGE_MIN_WIDTH_PCT, n));
}

function normalizeImageFit(value: unknown): "fit" | "crop" {
  return value === "crop" ? "crop" : "fit";
}

function clampImageX(value: unknown) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 50;
  return Math.min(100, Math.max(0, n));
}

function normalizeImageTextSide(value: unknown): "left" | "right" {
  return value === "left" ? "left" : "right";
}

function normalizeBlocks(value: unknown, note: NoteSeed | null): NoteBlock[] {
  if (!Array.isArray(value)) return createDefaultBlocks(note);

  const normalized = value
    .map((item) => {
      if (!item || typeof item !== "object") return null;

      const data = item as Record<string, unknown>;
      const type = isBlockType(data.type) ? data.type : null;

      if (!type) return null;

      return {
        id:
          typeof data.id === "string" && data.id.trim()
            ? data.id
            : makeId(type),
        type,
        text: typeof data.text === "string" ? data.text : "",
        done: data.done === true,
        dueDate: typeof data.dueDate === "string" ? data.dueDate : "",
        color: isBlockColor(data.color) ? data.color : "default",
        table:
          type === "table"
            ? normalizeTable(data.table) || parseMarkdownTable(String(data.text || "")) || undefined
            : undefined,
        imageUrl: typeof data.imageUrl === "string" ? data.imageUrl : "",
        imagePath: typeof data.imagePath === "string" ? data.imagePath : "",
        imageName: typeof data.imageName === "string" ? data.imageName : "",
        imageAlt: typeof data.imageAlt === "string" ? data.imageAlt : "",
        imageWidthPct: clampImageWidth(data.imageWidthPct),
        imageFit: normalizeImageFit(data.imageFit),
        imageXPct: clampImageX(data.imageXPct),
        imageTextEnabled: data.imageTextEnabled === true,
        imageTextSide: normalizeImageTextSide(data.imageTextSide),
      } satisfies NoteBlock;
    })
    .filter(Boolean) as NoteBlock[];

  return normalized.length ? normalized : createDefaultBlocks(note);
}


function getTablePreviewText(table?: NoteTable) {
  if (!table || !table.headers.length) return "";

  const firstRows = table.rows.slice(0, 2).map((row) =>
    row
      .map((cell, index) => {
        const header = table.headers[index] || `Column ${index + 1}`;
        const value = String(cell || "").trim();
        return value ? `${header}: ${value}` : "";
      })
      .filter(Boolean)
      .join(" · "),
  );

  return [`Table: ${table.headers.join(" · ")}`, ...firstRows]
    .filter(Boolean)
    .join(" ")
    .trim();
}

function serializeBlocksForFirestore(blocks: NoteBlock[]) {
  return blocks.map((block) => {
    const cleanBlock: Record<string, unknown> = {
      id: block.id || makeId(block.type || "block"),
      type: block.type,
      text: String(block.text || ""),
      color: isBlockColor(block.color) ? block.color : "default",
    };

    if (block.type === "todo") {
      cleanBlock.done = block.done === true;
      cleanBlock.dueDate = block.dueDate || "";
    }

    if (block.type === "table") {
      const table = block.table || parseMarkdownTable(block.text || "");

      if (table) {
        const headers = table.headers.map((header) => String(header || ""));
        const columns = headers.reduce<Record<string, string>>((acc, header, index) => {
          acc[`c${index}`] = header;
          return acc;
        }, {});
        const rows = table.rows.reduce<Record<string, Record<string, string>>>((acc, row, rowIndex) => {
          acc[`r${rowIndex}`] = headers.reduce<Record<string, string>>((cells, _, cellIndex) => {
            cells[`c${cellIndex}`] = String(row[cellIndex] || "");
            return cells;
          }, {});
          return acc;
        }, {});

        const columnWidths =
          resolveTableColumnWidths(table);

        const widths =
          columnWidths.reduce<Record<string, number>>(
            (acc, width, index) => {
              acc[`c${index}`] =
                clampTableColumnWidth(width);
              return acc;
            },
            {},
          );

        cleanBlock.table = {
          columnCount: headers.length,
          rowCount: table.rows.length,
          columns,
          rows,
          widths,
        };
      }
    }

    if (block.type === "image") {
      cleanBlock.imageUrl = block.imageUrl || "";
      cleanBlock.imagePath = block.imagePath || "";
      cleanBlock.imageName = block.imageName || "";
      cleanBlock.imageAlt = block.imageAlt || "";
      cleanBlock.imageWidthPct = clampImageWidth(block.imageWidthPct);
      cleanBlock.imageFit = normalizeImageFit(block.imageFit);
      cleanBlock.imageXPct = clampImageX(block.imageXPct);
      cleanBlock.imageTextEnabled = block.imageTextEnabled === true;
      cleanBlock.imageTextSide = normalizeImageTextSide(block.imageTextSide);
    }

    return cleanBlock;
  });
}

function getImageSideTextWidthPct(imageTextEnabled: boolean) {
  return imageTextEnabled ? 26 : 0;
}

function getImageGroupWidthPct(imageWidthPct: number, imageTextEnabled: boolean) {
  const sideTextWidthPct = getImageSideTextWidthPct(imageTextEnabled);
  return Math.min(100, Math.max(imageWidthPct, imageWidthPct + sideTextWidthPct));
}

function getImageColumnPct(imageWidthPct: number, groupWidthPct: number) {
  if (groupWidthPct <= 0) return 100;
  return Math.min(100, Math.max(10, (imageWidthPct / groupWidthPct) * 100));
}

function getImageGridTemplateColumns({
  imageWidthPct,
  groupWidthPct,
  imageTextEnabled,
  imageTextSide,
}: {
  imageWidthPct: number;
  groupWidthPct: number;
  imageTextEnabled: boolean;
  imageTextSide: "left" | "right";
}) {
  if (!imageTextEnabled) return undefined;

  const imageColumnPct = getImageColumnPct(imageWidthPct, groupWidthPct);
  const textColumnPct = Math.max(0, 100 - imageColumnPct);

  if (imageTextSide === "left") {
    return `minmax(180px, ${textColumnPct}%) minmax(0, ${imageColumnPct}%)`;
  }

  return `minmax(0, ${imageColumnPct}%) minmax(180px, ${textColumnPct}%)`;
}

function getAutoImageTextSide(
  imageXPct: number,
  currentSide: "left" | "right",
): "left" | "right" {
  const x = clampImageX(imageXPct);
  if (x <= 40) return "right";
  if (x >= 60) return "left";
  return currentSide;
}

function colorMeta(color: BlockColor) {
  return COLOR_OPTIONS.find((item) => item.value === color) ?? COLOR_OPTIONS[0];
}

function plainTextFromHtml(html: string) {
  if (typeof document === "undefined") return html;

  const container = document.createElement("div");
  container.innerHTML = html;
  return container.textContent || "";
}

function plainTextFromBlock(block: NoteBlock) {
  return plainTextFromHtml(block.text || "").trim();
}

function normalizeTemplateStarterText(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function isTemplateStarterPlaceholderText(value: string) {
  const text = normalizeTemplateStarterText(value);

  if (!text) return true;

  const placeholders = new Set([
    "untitled note",
    "untitled template",
    "untitled bantico template",
    "new title",
    "write your note here.",
    "write a description...",
    "write a description",
    "start typing...",
    "start typing",
    "add next step",
    "new task",
    "new point",
    "add the first reusable section",
  ]);

  if (placeholders.has(text)) return true;
  if (text.startsWith("follow up with ")) return true;

  return false;
}

function blockHasTemplateWorkStarted(block: NoteBlock) {
  if (block.type === "image") {
    return Boolean(block.imageUrl || block.imagePath || plainTextFromBlock(block));
  }

  if (block.type === "table") {
    return Boolean(block.table?.headers.length && block.table?.rows.length);
  }

  if (block.done === true) return true;
  if (Boolean(block.dueDate)) return true;
  if (block.color !== "default") return true;

  if (block.type === "divider") return false;

  return !isTemplateStarterPlaceholderText(plainTextFromBlock(block));
}

function blocksHaveTemplateWorkStarted(blocks: NoteBlock[]) {
  return blocks.some(blockHasTemplateWorkStarted);
}

function formatTodoDateLabel(value?: string) {
  if (!value) return "Due date";

  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "Due date";

  const formatted = new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);

  return `Due ${formatted}`;
}

function safeStorageFileName(name: string) {
  return (name || "image")
    .trim()
    .replace(/[^a-zA-Z0-9._-]/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 120);
}

function getNoteTextPreview(blocks: NoteBlock[]) {
  const text = blocks
    .filter(
      (block) =>
        block.type !== "title" &&
        block.type !== "image" &&
        block.type !== "divider",
    )
    .map((block) => {
      if (block.type === "table") {
        return getTablePreviewText(block.table || parseMarkdownTable(block.text || "") || undefined);
      }

      return plainTextFromBlock(block);
    })
    .filter(Boolean)
    .join(" ")
    .trim();

  return text.slice(0, 500);
}

function getBlockPreviewHtml(block: NoteBlock, number: number) {
  if (block.type === "title" || block.type === "image" || block.type === "divider") {
    return "";
  }

  if (block.type === "table") {
    return escapeHtml(
      getTablePreviewText(block.table || parseMarkdownTable(block.text || "") || undefined),
    );
  }

  const html = String(block.text || "").trim();
  const text = plainTextFromBlock(block);

  if (!html && !text) return "";

  if (block.type === "bullet") return `• ${html || text}`;
  if (block.type === "numbered") return `${number}. ${html || text}`;

  return html || text;
}

function getNoteHtmlPreview(blocks: NoteBlock[]) {
  let number = 0;

  const html = blocks
    .map((block) => {
      if (block.type === "numbered") number += 1;
      return getBlockPreviewHtml(block, number);
    })
    .filter(Boolean)
    .join(" ")
    .trim();

  return html.slice(0, 1400);
}

function getNoteTitleHtml(blocks: NoteBlock[]) {
  const titleBlock = blocks.find((block) => block.type === "title");
  return String(titleBlock?.text || "").trim();
}

function cleanRelationText(value: unknown, fallback = "") {
  const text = typeof value === "string" ? value.trim() : "";
  return text || fallback;
}

function normalizeCompanyDomain(value: unknown) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return "";

  return raw
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0]
    .split("?")[0]
    .trim()
    .toLowerCase();
}

function normalizeRedditRecordName(value: unknown) {
  return String(value ?? "")
    .trim()
    .replace(/^u\//i, "")
    .replace(/^#+/, "")
    .trim();
}

function createRecordFromItem(
  item: NoteTakeComponentItem | undefined,
  note: NoteSeed | null,
): NoteRecord {
  const explicitType = item?.recordType === "Company" ? "Company" : "Person";
  const rawName =
    item?.recordName ||
    (explicitType === "Person" ? item?.clientName : item?.companyName) ||
    note?.relatedTo ||
    note?.company ||
    "";
  const name =
    explicitType === "Person"
      ? normalizeRedditRecordName(rawName) || "Unknown Reddit user"
      : String(rawName || "No company").trim();

  return {
    id: String(item?.recordId || item?.clientId || name || "record").trim(),
    name,
    domain:
      explicitType === "Company"
        ? normalizeCompanyDomain(item?.companyDomain || note?.companyDomain || "")
        : "",
    type: explicitType,
    logoUrl: item?.recordLogoUrl || item?.logoUrl || "",
    source: item?.recordSource || (explicitType === "Person" ? "Reddit" : ""),
    profileUrl: item?.recordProfileUrl || "",
  };
}

function normalizeNoteRecord(
  data: DocumentData,
  fallback: NoteRecord,
): NoteRecord {
  const rawRecord =
    data.record && typeof data.record === "object"
      ? (data.record as Record<string, unknown>)
      : null;
  const storedType = String(rawRecord?.type || data.recordType || fallback.type);
  const storedName = String(
    rawRecord?.name || data.recordName || data.company || data.relatedTo || fallback.name,
  ).trim();
  const relatedPerson = normalizeRedditRecordName(
    data.relatedTo || data.redditUsername || data.clientName || "",
  );
  const looksLikeLegacyHashtag = /^#+/.test(storedName);
  const type: NoteRecord["type"] =
    storedType === "Company" && !looksLikeLegacyHashtag
      ? "Company"
      : "Person";
  const fallbackPersonName = normalizeRedditRecordName(fallback.name);
  const hasSelectedRedditPerson =
    fallback.type === "Person" &&
    Boolean(fallbackPersonName) &&
    !/^(unknown reddit user|unassigned|reddit user)$/i.test(fallbackPersonName);

  const name =
    type === "Person"
      ? normalizeRedditRecordName(
          looksLikeLegacyHashtag && hasSelectedRedditPerson
            ? fallbackPersonName
            : looksLikeLegacyHashtag && relatedPerson
              ? relatedPerson
              : storedName,
        ) || relatedPerson || fallbackPersonName || "Unknown Reddit user"
      : storedName || fallback.name;

  return {
    id: String(rawRecord?.id || data.recordId || fallback.id),
    name,
    domain:
      type === "Company"
        ? normalizeCompanyDomain(rawRecord?.domain || data.recordDomain || data.companyDomain || fallback.domain)
        : "",
    type,
    logoUrl: String(rawRecord?.logoUrl || data.logoUrl || fallback.logoUrl || ""),
    source: String(rawRecord?.source || data.recordSource || fallback.source || ""),
    profileUrl: String(rawRecord?.profileUrl || data.recordProfileUrl || fallback.profileUrl || ""),
  };
}

function relationFromRecord(record: NoteRecord): NoteRelation {
  if (record.type === "Person") {
    return {
      relatedTo: normalizeRedditRecordName(record.name) || "Unassigned",
      company: "No company",
      companyDomain: "",
    };
  }

  return {
    relatedTo: "Unassigned",
    company: record.name || "No company",
    companyDomain: normalizeCompanyDomain(record.domain || ""),
  };
}

function createRelationFromNote(note: NoteSeed | null): NoteRelation {
  return {
    relatedTo: note?.relatedTo || "Unassigned",
    company: note?.company || "No company",
    companyDomain: normalizeCompanyDomain(note?.companyDomain || ""),
  };
}

function normalizeNoteRelation(
  data: DocumentData,
  note: NoteSeed | null,
  record: NoteRecord,
): NoteRelation {
  const recordFallback = relationFromRecord(record);
  const noteFallback = createRelationFromNote(note);

  return {
    relatedTo: cleanRelationText(
      data.relatedTo,
      record.type === "Person" ? recordFallback.relatedTo : noteFallback.relatedTo,
    ),
    company: cleanRelationText(
      data.company,
      record.type === "Company" ? recordFallback.company : "No company",
    ),
    companyDomain: normalizeCompanyDomain(
      data.companyDomain || (record.type === "Company" ? record.domain : ""),
    ),
  };
}

function relationInitial(value: string) {
  return (value || "?").trim().slice(0, 1).toUpperCase() || "?";
}

function faviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=64`;
}

function RelationAvatar({
  label,
  imageUrl,
}: {
  label: string;
  imageUrl?: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const cleanImageUrl = String(imageUrl || "").trim();

  useEffect(() => {
    setImageFailed(false);
  }, [cleanImageUrl]);

  if (cleanImageUrl && !imageFailed) {
    return (
      <span className="grid h-[22px] w-[22px] shrink-0 place-items-center overflow-hidden rounded-full bg-[#f1f1f1] ring-1 ring-black/[0.06]">
        <img
          src={cleanImageUrl}
          alt={`${label} profile`}
          width={22}
          height={22}
          className="block h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      </span>
    );
  }

  return (
    <span
      className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-[#f1f1f1] text-[11px] font-semibold text-black/50 ring-1 ring-black/[0.06]"
      title={label}
      aria-label={`${label} profile fallback`}
    >
      {relationInitial(label)}
    </span>
  );
}

function readProfileValue(data: DocumentData | null, keys: string[]) {
  if (!data) return "";

  for (const key of keys) {
    const value = data[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

function resolveSidebarUserName(data: DocumentData | null, user: User | null) {
  const firstName = readProfileValue(data, ["first_name", "firstName", "firstname"]);
  const lastName = readProfileValue(data, ["last_name", "lastName", "lastname"]);
  const firstAndLast = [firstName, lastName].filter(Boolean).join(" ").trim();

  if (firstAndLast) return firstAndLast;

  const savedName = readProfileValue(data, [
    "full_name",
    "fullName",
    "displayName",
    "name",
    "userName",
  ]);

  if (savedName) return savedName;

  const authName = user?.displayName?.trim();
  if (authName) return authName;

  const emailName = user?.email?.split("@")[0]?.trim();
  return emailName || "User";
}

function sidebarProfileInitial(name: string) {
  const cleanName = String(name || "User")
    .replace(/[@._-]+/g, " ")
    .trim();

  const firstCharacter = Array.from(cleanName).find((character) =>
    /[A-Za-z0-9]/.test(character),
  );

  return (firstCharacter || "U").toUpperCase();
}

function SidebarProfileBadge({
  name,
  size = 24,
  round = false,
}: {
  name: string;
  size?: number;
  round?: boolean;
}) {
  const label = String(name || "User").trim() || "User";

  return (
    <span
      className={[
        "grid shrink-0 place-items-center bg-[#7B20A2] text-[11px] font-semibold leading-none text-white",
        round ? "rounded-full" : "rounded-[6px]",
      ].join(" ")}
      style={{ width: size, height: size }}
      title={label}
      aria-label={label}
    >
      {sidebarProfileInitial(label)}
    </span>
  );
}

function CompanyLogo({
  company,
  domain,
  logoUrl,
}: {
  company: string;
  domain: string;
  logoUrl?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const cleanDomain = normalizeCompanyDomain(domain);
  const brandfetchLogo = cleanDomain
    ? `https://cdn.brandfetch.io/domain/${cleanDomain}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`
    : "";

  const sources = [
    logoUrl || "",
    brandfetchLogo,
    cleanDomain ? faviconUrl(cleanDomain) : "",
  ].filter(Boolean);

  const src = sources[attempt];

  if (!src) {
    return (
      <span className="grid h-[24px] w-[24px] shrink-0 place-items-center rounded-[7px] bg-[#f1f1f1] text-[11px] font-semibold text-black/50 ring-1 ring-black/[0.06]">
        {relationInitial(company)}
      </span>
    );
  }

  return (
    <span className="grid h-[24px] w-[24px] shrink-0 place-items-center overflow-hidden rounded-[7px] bg-white ring-1 ring-black/[0.08]">
      <img
        src={src}
        alt=""
        width={24}
        height={24}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setAttempt((current) => current + 1)}
      />
    </span>
  );
}

function MenuItem({
  icon,
  label,
  hint,
  destructive,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  hint?: string;
  destructive?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[13px] font-medium transition-colors",
        destructive
          ? "text-[#b42318] hover:bg-[#fff2f0]"
          : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
      ].join(" ")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[var(--fg-2)]">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </span>

      {hint ? (
        <span className="ml-3 shrink-0 text-[11px] font-medium text-[var(--fg-1)]">
          {hint}
        </span>
      ) : null}
    </button>
  );
}

type NoteTakeComponentItem = {
  id?: string;
  workId?: string;
  clientWorkId?: string;
  clientId?: string;
  organisationId?: string;
  workspaceId?: string;

  // Legacy fields are accepted only so older callers do not break.
  // They are never used as Firestore storage paths.
  projectId?: string;
  ownerUid?: string;
  businessId?: string;
  activeWork?: string;
  workName?: string;
  serviceName?: string;
  projectName?: string;
  name?: string;
  clientName?: string;
  companyName?: string;
  companyDomain?: string;
  logoUrl?: string;
  recordId?: string;
  recordName?: string;
  recordType?: "Company" | "Person" | string;
  recordLogoUrl?: string;
  recordSource?: string;
  recordProfileUrl?: string;
  kind?: "notes" | "templates" | string;
  templateMode?: boolean;
  templateKind?: "note" | "template" | string;
};

function getFirstTablePreviewFromBlocks(blocks: NoteBlock[]): NoteTable | undefined {
  const tableBlock = blocks.find((block) => block.type === "table");
  const table = tableBlock?.table || parseMarkdownTable(tableBlock?.text || "") || undefined;

  if (!table?.headers.length || !table.rows.length) return undefined;

  return {
    headers: table.headers.map((header) => String(header || "")),
    rows: table.rows.map((row) =>
      table.headers.map((_, index) => String(row[index] || "")),
    ),
  };
}

type NoteTakeComponentPreviewPatch = {
  title?: string;
  titleHtml?: string;
  body?: string;
  bodyHtml?: string;
  htmlPreview?: string;
  textPreview?: string;
  previewTable?: NoteTable;
  favorite?: boolean;
  kind?: "notes" | "templates";
  record?: NoteRecord;
  updatedAtMs?: number;
};

type NoteTakeComponentProps = {
  item?: NoteTakeComponentItem;
  onClose?: () => void;
  onSavedChange?: (noteId: string, patch: NoteTakeComponentPreviewPatch) => void;
};

export default function NoteTakeComponent({
  item,
  onClose,
  onSavedChange,
}: NoteTakeComponentProps = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const params = useParams<Record<string, string | string[]>>();

  const routeNotesDetailId = readRouteParamValue(
    params.notesDetailId ||
      params.notesDetaillId ||
      params.workDetailId ||
      params.noteId,
  );

  const itemNoteId = readRouteParamValue(
    item?.workId || item?.clientWorkId || item?.id || "",
  );

  const notesDetailId = itemNoteId || routeNotesDetailId;

  const isTemplateMode =
    item?.templateMode === true ||
    item?.templateKind === "template" ||
    item?.kind === "templates" ||
    notesDetailId.startsWith("template_");

  const isCreateMode =
    Boolean(itemNoteId) ||
    searchParams.get("new") === "1" ||
    notesDetailId.startsWith("note_") ||
    notesDetailId.startsWith("new-note-");

  const note = useMemo(() => {
    if (!isCreateMode && !notesDetailId) return null;

    const recordType = item?.recordType === "Company" ? "Company" : "Person";
    const selectedPerson = normalizeRedditRecordName(
      item?.recordName || item?.clientName || "",
    );
    const selectedCompany = String(
      item?.recordName || item?.companyName || "",
    ).trim();

    return {
      id: notesDetailId || `note_${Date.now()}`,
      title: isTemplateMode ? "Untitled template" : "Untitled note",
      body: "",
      group: "Today",
      updatedLabel: "New note",
      updatedRaw: "Now",
      relatedTo:
        recordType === "Person" ? selectedPerson || "Unassigned" : "Unassigned",
      company:
        recordType === "Company" ? selectedCompany || "No company" : "No company",
      companyDomain:
        recordType === "Company" ? item?.companyDomain || "" : "",
      type: isTemplateMode ? "template" : "client_note",
    } satisfies NoteSeed;
  }, [
    item?.clientName,
    item?.companyDomain,
    item?.companyName,
    item?.recordName,
    item?.recordType,
    isCreateMode,
    isTemplateMode,
    notesDetailId,
  ]);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [workspaceLoadError, setWorkspaceLoadError] =
    useState("");
  const [sidebarUserName, setSidebarUserName] = useState("User");

  const noteExistsInFirebaseRef = useRef(false);

  const menuRef = useRef<HTMLDivElement | null>(null);
  const noteMenuRef = useRef<HTMLDivElement | null>(null);
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImageActionRef = useRef<{
    mode: "insert" | "replace";
    blockId: string | null;
  } | null>(null);
  const imageResizeRef = useRef<{
    blockId: string;
    startX: number;
    startWidthPct: number;
  } | null>(null);
  const imagePositionRef = useRef<{
    blockId: string;
    startX: number;
    startXPercent: number;
    startWidthPct: number;
    canvasWidth: number;
  } | null>(null);
  const editorRefs = useRef<Record<string, HTMLElement | null>>({});
  const selectedRangeRef = useRef<Range | null>(null);
  const toolbarPointerDownRef = useRef(false);
  const selectionUpdateTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const todoDateInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const noteEditorViewedRef = useRef(false);

  const [status, setStatus] = useState<NoteStatus>("active");
  const [showStatusMenu, setShowStatusMenu] = useState(false);
  const [showNoteMenu, setShowNoteMenu] = useState(false);
  const [isFavorite, setIsFavorite] = useState(false);
  const [showRelationModal, setShowRelationModal] = useState(false);
  const [showTablePasteModal, setShowTablePasteModal] = useState(false);
  const [tablePasteValue, setTablePasteValue] = useState("");
  const [tablePasteError, setTablePasteError] = useState("");
  const [pendingTableInsertAfterId, setPendingTableInsertAfterId] = useState<string | null>(null);
  const [templateActionOpen, setTemplateActionOpen] = useState<"library" | null>(
    null,
  );
  const [templateSearchQuery, setTemplateSearchQuery] = useState("");
  const [templateActionsHidden, setTemplateActionsHidden] = useState(false);

  const showTemplateLibrary = templateActionOpen === "library";
  const initialRecord = useMemo(
    () => createRecordFromItem(item, note),
    [
      item?.clientId,
      item?.clientName,
      item?.companyDomain,
      item?.companyName,
      item?.logoUrl,
      item?.recordId,
      item?.recordLogoUrl,
      item?.recordName,
      item?.recordProfileUrl,
      item?.recordSource,
      item?.recordType,
      note?.company,
      note?.companyDomain,
      note?.relatedTo,
    ],
  );
  const [noteRecord, setNoteRecord] = useState<NoteRecord>(() => initialRecord);
  const [noteRelation, setNoteRelation] = useState<NoteRelation>(() =>
    relationFromRecord(initialRecord),
  );
  const [relationDraft, setRelationDraft] = useState<NoteRelation>(() =>
    relationFromRecord(initialRecord),
  );
  const [blocks, setBlocks] = useState<NoteBlock[]>(() =>
    createDefaultBlocks(note),
  );

  const [selectedTableRows, setSelectedTableRows] =
    useState<Record<string, number[]>>({});

  const hasTableBlock = useMemo(
    () =>
      blocks.some((block) => {
        if (block.type !== "table") return false;

        const table =
          block.table ||
          parseMarkdownTable(block.text || "");

        return Boolean(
          table?.headers?.length &&
            table?.rows?.length,
        );
      }),
    [blocks],
  );
  const [pageLoaded, setPageLoaded] = useState(false);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "saved">(
    "idle",
  );
  const onSavedChangeRef = useRef(onSavedChange);

  useEffect(() => {
    onSavedChangeRef.current = onSavedChange;
  }, [onSavedChange]);
  const [isUploadingImage, setIsUploadingImage] = useState(false);
  const [activeImageDragId, setActiveImageDragId] = useState<string | null>(
    null,
  );

  const [contextMenu, setContextMenu] = useState<ContextMenuState>({
    open: false,
    x: 0,
    y: 0,
    blockId: null,
  });

  const [selectionToolbar, setSelectionToolbar] =
    useState<SelectionToolbarState>({
      open: false,
      x: 0,
      y: 0,
      blockId: null,
    });
  const [fontSizeMenuOpen, setFontSizeMenuOpen] = useState(false);
  const [selectedFontSize, setSelectedFontSize] = useState(15);

  const [dragState, setDragState] = useState<DragState>({
    blockId: null,
    overBlockId: null,
    position: "after",
  });

  const activeBlock = useMemo(() => {
    if (!contextMenu.blockId) return null;
    return blocks.find((block) => block.id === contextMenu.blockId) ?? null;
  }, [blocks, contextMenu.blockId]);

  const pageTitle = useMemo(() => {
    const firstTitle = blocks.find((block) => block.type === "title");
    const text = firstTitle ? plainTextFromBlock(firstTitle) : "";
    return text || note?.title || "Untitled note";
  }, [blocks, note?.title]);

  const isSelfRecord = useMemo(
    () => noteRecord.source === "You" || noteRecord.id.startsWith("self_"),
    [noteRecord.id, noteRecord.source],
  );

  const selectedRecordLabel = useMemo(() => {
    if (isSelfRecord) return noteRecord.name || "You";

    if (noteRecord.type === "Person") {
      const username = normalizeRedditRecordName(noteRecord.name);
      return username ? `u/${username}` : "Reddit user";
    }

    return noteRecord.name || "Company";
  }, [isSelfRecord, noteRecord.name, noteRecord.type]);

  const selectedRecordSource = useMemo(() => {
    if (isSelfRecord) return "You";
    if (noteRecord.type === "Person") return "Reddit";
    return noteRecord.source || "Company";
  }, [isSelfRecord, noteRecord.source, noteRecord.type]);

  const relationHasCustomValue = useMemo(() => {
    return (
      noteRelation.relatedTo !== "Unassigned" ||
      noteRelation.company !== "No company" ||
      Boolean(noteRelation.companyDomain)
    );
  }, [noteRelation]);

  const currentUserName = sidebarUserName;

  function trackNoteEditorEvent(
    eventName: string,
    properties: Record<string, unknown> = {},
  ) {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      return;
    }

    identifyMixpanelUser(
      currentUser.uid,
    );

    trackMixpanel(
      eventName,
      {
        source:
          "notes_editor",
        kind:
          isTemplateMode
            ? "template"
            : "note",
        recordType:
          noteRecord.type.toLowerCase(),
        recordSource:
          noteRecord.source ||
          "unknown",
        ...properties,
      },
    );
  }

  useEffect(() => {
    if (
      noteEditorViewedRef.current ||
      !pageLoaded ||
      !authUser?.uid ||
      !workspaceContext ||
      !notesDetailId ||
      !note
    ) {
      return;
    }

    noteEditorViewedRef.current =
      true;

    identifyMixpanelUser(
      authUser.uid,
    );

    trackMixpanel(
      "Note Editor Viewed",
      {
        source:
          "notes_editor",
        kind:
          isTemplateMode
            ? "template"
            : "note",
        recordType:
          noteRecord.type.toLowerCase(),
        recordSource:
          noteRecord.source ||
          "unknown",
      },
    );
  }, [
    authUser?.uid,
    isTemplateMode,
    note,
    noteRecord.source,
    noteRecord.type,
    notesDetailId,
    pageLoaded,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);


  const filteredTemplates = useMemo(() => {
    const q = templateSearchQuery.trim().toLowerCase();

    if (!q) return BANTICO_TEMPLATES;

    return BANTICO_TEMPLATES.filter((template) =>
      [template.title, template.description, template.tag, templateGroupLabel(template.group)]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [templateSearchQuery]);

  const hasStartedWorkingOnTemplate = useMemo(
    () => blocksHaveTemplateWorkStarted(blocks),
    [blocks],
  );

  const showTemplateStarterActions =
    isTemplateMode && !templateActionsHidden && !hasStartedWorkingOnTemplate;

  function hideTemplateStarterActions() {
    setTemplateActionsHidden(true);
    setTemplateActionOpen(null);
    setTemplateSearchQuery("");
  }

  function openRelationModal() {
    setRelationDraft(noteRelation);
    setShowRelationModal(true);
    setShowStatusMenu(false);
  }

  function saveRelationModal() {
    const nextRelation = {
      relatedTo: cleanRelationText(relationDraft.relatedTo, "Unassigned"),
      company: cleanRelationText(relationDraft.company, "No company"),
      companyDomain: normalizeCompanyDomain(relationDraft.companyDomain),
    };

    const relationChanged =
      nextRelation.relatedTo !==
        noteRelation.relatedTo ||
      nextRelation.company !==
        noteRelation.company ||
      nextRelation.companyDomain !==
        noteRelation.companyDomain;

    if (relationChanged) {
      trackNoteEditorEvent(
        "Note Relation Updated",
        {
          action: "updated",
          hasRelatedPerson:
            nextRelation.relatedTo !==
            "Unassigned",
          hasCompany:
            nextRelation.company !==
            "No company",
          hasCompanyDomain:
            Boolean(
              nextRelation.companyDomain,
            ),
        },
      );
    }

    setNoteRelation(nextRelation);
    setNoteRecord((current) => {
      if (current.type === "Person") {
        return {
          ...current,
          name: normalizeRedditRecordName(nextRelation.relatedTo) || current.name,
          domain: "",
        };
      }

      return {
        ...current,
        name: nextRelation.company || current.name,
        domain: nextRelation.companyDomain,
      };
    });
    setShowRelationModal(false);
  }

  function clearRelation() {
    const cleared = {
      relatedTo: "Unassigned",
      company: "No company",
      companyDomain: "",
    };

    if (relationHasCustomValue) {
      trackNoteEditorEvent(
        "Note Relation Updated",
        {
          action: "cleared",
          hasRelatedPerson: false,
          hasCompany: false,
          hasCompanyDomain: false,
        },
      );
    }

    setRelationDraft(cleared);
    setNoteRelation(cleared);
    setShowRelationModal(false);
  }

  function applyBanticoTemplate(templateId: BanticoTemplateId) {
    const nextBlocks = createBanticoTemplateBlocks(templateId, noteRelation);

    trackNoteEditorEvent(
      "Template Applied",
      {
        templateId,
        templateGroup:
          BANTICO_TEMPLATES.find(
            (template) =>
              template.id ===
              templateId,
          )?.group ||
          "unknown",
      },
    );

    setBlocks(nextBlocks);
    setStatus("active");
    hideTemplateStarterActions();

    window.setTimeout(() => {
      const firstTitleBlock = nextBlocks.find((block) => block.type === "title");
      if (!firstTitleBlock) return;
      editorRefs.current[firstTitleBlock.id]?.focus();
    }, 0);
  }

  function applyOutreachLeadTemplate() {
    applyBanticoTemplate("outreach_lead_note");
  }

  function createBlankTemplate() {
    trackNoteEditorEvent(
      "Template Started",
      {
        method: "blank",
      },
    );

    const nextBlocks = [
      createBlock("title", "Untitled Bantico template"),
      createBlock(
        "description",
        "Use this template for outreach leads, follow-ups, meetings, or client work.",
      ),
      createBlock("bullet", "Add the first reusable section"),
      createBlock("todo", "Add next step"),
    ];

    setBlocks(nextBlocks);
    setStatus("draft");
    hideTemplateStarterActions();

    window.setTimeout(() => {
      const firstTitleBlock = nextBlocks.find((block) => block.type === "title");
      if (!firstTitleBlock) return;
      editorRefs.current[firstTitleBlock.id]?.focus();
    }, 0);
  }


  function createTemplateFromCurrentNote() {
    trackNoteEditorEvent(
      "Template Started",
      {
        method:
          "current_note",
      },
    );

    const cleanTitle = pageTitle.trim() || "Untitled note";
    const nextBlocks = [
      createBlock("title", `${cleanTitle} Template`),
      ...blocks.filter((block) => block.type !== "title"),
    ];

    setBlocks(nextBlocks);
    setStatus("draft");
    hideTemplateStarterActions();
    setShowNoteMenu(false);

    window.setTimeout(() => {
      const firstTitleBlock = nextBlocks.find((block) => block.type === "title");
      if (!firstTitleBlock) return;
      editorRefs.current[firstTitleBlock.id]?.focus();
    }, 0);
  }

  async function deleteCurrentNote() {
    setShowNoteMenu(false);

    if (workspaceContext && notesDetailId) {
      try {
        await deleteDoc(
          doc(
            getNoteWorkspaceRef(workspaceContext),
            "notes",
            notesDetailId,
          ),
        );

        trackNoteEditorEvent(
          "Note Deleted",
        );
      } catch (error) {
        console.error(
          "Failed to delete Organisation note:",
          error,
        );

        return;
      }
    }

    goBackToNotes();
  }

  function goBackToNotes() {
    if (onClose) {
      onClose();
      return;
    }

    const qs = searchParams.toString();
    router.push(`/notes${qs ? `?${qs}` : ""}`);
  }

  useEffect(() => {
    setTemplateActionsHidden(false);
    setTemplateActionOpen(null);
    setTemplateSearchQuery("");
  }, [notesDetailId]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAuthUser(nextUser);
      setWorkspaceContext(null);
      setWorkspaceLoadError("");

      if (!nextUser) {
        setAuthReady(true);
        return;
      }

      setAuthReady(false);

      void resolveNoteWorkspaceContext(nextUser, {
        organisationId: item?.organisationId,
        workspaceId: item?.workspaceId,
      })
        .then((context) => {
          setWorkspaceContext(context);
          setWorkspaceLoadError("");
        })
        .catch((error) => {
          console.error(
            "Note Organisation / WorkSpace could not be resolved:",
            error,
          );
          setWorkspaceContext(null);
          setWorkspaceLoadError(
            error instanceof Error
              ? error.message
              : "Your Bantico Organisation / WorkSpace could not be found.",
          );
        })
        .finally(() => {
          setAuthReady(true);
        });
    });

    return () => unsubscribe();
  }, [item?.organisationId, item?.workspaceId]);


  useEffect(() => {
    let cancelled = false;

    if (!authUser) {
      setSidebarUserName("User");
      return () => {
        cancelled = true;
      };
    }

    setSidebarUserName(
      resolveSidebarUserName(null, authUser),
    );

    if (!workspaceContext) {
      return () => {
        cancelled = true;
      };
    }

    void getDoc(
      doc(
        getNoteWorkspaceRef(workspaceContext),
        "People",
        authUser.uid,
      ),
    )
      .then((snapshot) => {
        if (cancelled) return;

        setSidebarUserName(
          resolveSidebarUserName(
            snapshot.exists() ? snapshot.data() : null,
            authUser,
          ),
        );
      })
      .catch((error) => {
        console.warn(
          "Could not load the Organisation People profile for this note.",
          error,
        );
      });

    return () => {
      cancelled = true;
    };
  }, [
    authUser,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!authReady) return;

    setPageLoaded(false);
    editorRefs.current = {};

    if (!notesDetailId || !note) {
      noteExistsInFirebaseRef.current = false;
      setBlocks(createDefaultBlocks(note));
      setStatus(isTemplateMode ? "draft" : "active");
      setIsFavorite(false);
      setNoteRecord(initialRecord);
      setNoteRelation(relationFromRecord(initialRecord));
      window.setTimeout(() => setPageLoaded(true), 0);
      return;
    }

    const activeNote = note;

    if (!workspaceContext) {
      noteExistsInFirebaseRef.current = false;
      setBlocks(createDefaultBlocks(activeNote));
      setStatus(isTemplateMode ? "draft" : "active");
      setIsFavorite(false);
      setNoteRecord(initialRecord);
      setNoteRelation(relationFromRecord(initialRecord));
      window.setTimeout(() => setPageLoaded(true), 0);
      return;
    }

    const resolvedWorkspaceContext = workspaceContext;
    const activeNoteId = notesDetailId;
    let cancelled = false;

    async function loadNotePage() {
      try {
        const noteRef = doc(
          getNoteWorkspaceRef(resolvedWorkspaceContext),
          "notes",
          activeNoteId,
        );
        const snap = await getDoc(noteRef);

        if (cancelled) return;

        if (snap.exists()) {
          const data = snap.data() as DocumentData;
          const loadedBlocks = normalizeBlocks(data.blocks, activeNote);

          noteExistsInFirebaseRef.current = true;
          setBlocks(loadedBlocks);
          setStatus(
            isNoteStatus(data.status)
              ? data.status
              : isTemplateMode
                ? "draft"
                : "active",
          );
          setIsFavorite(data.favorite === true);
          const loadedRecord = normalizeNoteRecord(data, initialRecord);
          setNoteRecord(loadedRecord);
          setNoteRelation(normalizeNoteRelation(data, activeNote, loadedRecord));
          setTemplateActionsHidden(blocksHaveTemplateWorkStarted(loadedBlocks));
          setTemplateActionOpen(null);
          setTemplateSearchQuery("");
        } else {
          noteExistsInFirebaseRef.current = false;
          setBlocks(createDefaultBlocks(activeNote));
          setStatus(isTemplateMode ? "draft" : "active");
          setIsFavorite(false);
        }
      } catch (error) {
        console.error("Failed to load note page from Firebase:", error);
        noteExistsInFirebaseRef.current = false;
        setBlocks(createDefaultBlocks(activeNote));
        setStatus(isTemplateMode ? "draft" : "active");
        setIsFavorite(false);
      } finally {
        if (!cancelled) {
          setPageLoaded(true);
        }
      }
    }

    loadNotePage();

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    initialRecord,
    isTemplateMode,
    note,
    notesDetailId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!authReady) return;
    if (!pageLoaded) return;
    if (!note) return;
    if (!notesDetailId) return;
    if (!workspaceContext) return;

    const activeNote = note;
    const activeNoteId = notesDetailId;
    const resolvedWorkspaceContext = workspaceContext;
    const activeUserUid = authUser?.uid || "";

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }

    setSaveState("saving");

    saveTimerRef.current = window.setTimeout(async () => {
      try {
        const noteRef = doc(
          getNoteWorkspaceRef(resolvedWorkspaceContext),
          "notes",
          activeNoteId,
        );
        const textPreview = getNoteTextPreview(blocks);
        const bodyHtml = getNoteHtmlPreview(blocks);
        const titleHtml = getNoteTitleHtml(blocks);
        const cleanRecord: NoteRecord = {
          ...noteRecord,
          name:
            noteRecord.type === "Person"
              ? normalizeRedditRecordName(noteRecord.name)
              : String(noteRecord.name || "No company").trim(),
          domain:
            noteRecord.type === "Company"
              ? normalizeCompanyDomain(noteRecord.domain || noteRelation.companyDomain)
              : "",
        };

        const notePayload: Record<string, unknown> = {
          id: activeNoteId,
          noteId: activeNoteId,
          title: pageTitle,
          titleHtml,
          body: textPreview,
          bodyHtml,
          htmlPreview: bodyHtml,
          textPreview,
          status,
          favorite: isFavorite,
          type: isTemplateMode ? "template" : activeNote.type || "client_note",
          kind: isTemplateMode ? "templates" : "notes",
          noteKind: isTemplateMode ? "template" : "note",
          templateMode: isTemplateMode,
          organisationId:
            resolvedWorkspaceContext.organisationId,
          workspaceId:
            resolvedWorkspaceContext.workspaceId,
          group: activeNote.group || "Today",
          updatedLabel: "Updated today",
          updatedRaw: "Today",
          record: cleanRecord,
          recordId: cleanRecord.id,
          recordName: cleanRecord.name,
          recordType: cleanRecord.type,
          recordDomain: cleanRecord.domain,
          recordSource: cleanRecord.source || "",
          recordProfileUrl: cleanRecord.profileUrl || "",
          relatedTo:
            cleanRecord.type === "Person"
              ? cleanRecord.name
              : noteRelation.relatedTo || "Unassigned",
          relatedToLower: (
            cleanRecord.type === "Person"
              ? cleanRecord.name
              : noteRelation.relatedTo || "Unassigned"
          ).toLowerCase(),
          redditUsername: cleanRecord.type === "Person" ? cleanRecord.name : "",
          company:
            cleanRecord.type === "Company"
              ? cleanRecord.name
              : noteRelation.company || "No company",
          companyLower: (
            cleanRecord.type === "Company"
              ? cleanRecord.name
              : noteRelation.company || "No company"
          ).toLowerCase(),
          companyName: cleanRecord.type === "Company" ? cleanRecord.name : "",
          companyDomain:
            cleanRecord.type === "Company" ? cleanRecord.domain : "",
          logoUrl: cleanRecord.logoUrl || "",
          blocks: serializeBlocksForFirestore(blocks),
          updatedAt: serverTimestamp(),
          updatedByUid: activeUserUid,
        };

        onSavedChangeRef.current?.(activeNoteId, {
          title: pageTitle,
          titleHtml,
          body: textPreview,
          bodyHtml,
          htmlPreview: bodyHtml,
          textPreview,
          previewTable: getFirstTablePreviewFromBlocks(blocks),
          favorite: isFavorite,
          kind: isTemplateMode ? "templates" : "notes",
          record: cleanRecord,
          updatedAtMs: Date.now(),
        });

        if (!noteExistsInFirebaseRef.current) {
          notePayload.createdAt = serverTimestamp();
          notePayload.createdByUid = activeUserUid;
        }

        await setDoc(noteRef, notePayload, { merge: true });

        noteExistsInFirebaseRef.current = true;
        setSaveState("saved");
      } catch (error) {
        console.error("Failed to save note page to Firebase:", error);
        setSaveState("idle");
      }
    }, 350);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [
    authReady,
    authUser?.uid,
    blocks,
    isFavorite,
    isTemplateMode,
    note,
    noteRelation.company,
    noteRelation.companyDomain,
    noteRelation.relatedTo,
    noteRecord.domain,
    noteRecord.id,
    noteRecord.logoUrl,
    noteRecord.name,
    noteRecord.profileUrl,
    noteRecord.source,
    noteRecord.type,
    notesDetailId,
    pageLoaded,
    pageTitle,
    status,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    function closeMenu(event: MouseEvent) {
      const target = event.target as Node;

      if (menuRef.current?.contains(target)) return;
      if (selectionToolbarRef.current?.contains(target)) return;
      if (noteMenuRef.current?.contains(target)) return;

      setShowNoteMenu(false);
      setContextMenu((prev) => ({ ...prev, open: false }));
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        imageResizeRef.current = null;
        imagePositionRef.current = null;
        setContextMenu((prev) => ({ ...prev, open: false }));
        setSelectionToolbar((prev) => ({ ...prev, open: false }));
        setFontSizeMenuOpen(false);
        setShowStatusMenu(false);
        setShowNoteMenu(false);
        setShowRelationModal(false);
        setShowTablePasteModal(false);
        setTablePasteError("");
      }
    }

    document.addEventListener("mousedown", closeMenu);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeMenu);
      document.removeEventListener("keydown", closeOnEscape);

      if (selectionUpdateTimerRef.current !== null) {
        window.clearTimeout(selectionUpdateTimerRef.current);
      }

      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  function scheduleSelectionToolbarUpdate() {
    if (selectionUpdateTimerRef.current !== null) {
      window.clearTimeout(selectionUpdateTimerRef.current);
    }

    selectionUpdateTimerRef.current = window.setTimeout(() => {
      selectionUpdateTimerRef.current = null;
      updateSelectionToolbarFromSelection();
    }, 40);
  }

  function updateSelectionToolbarFromSelection() {
    if (toolbarPointerDownRef.current) return;

    const selection = window.getSelection();

    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const selectedText = selection.toString().trim();

    if (!selectedText) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const range = selection.getRangeAt(0);
    const anchorNode = selection.anchorNode;
    const anchorElement =
      anchorNode instanceof HTMLElement
        ? anchorNode
        : anchorNode?.parentElement ?? null;

    const editor = anchorElement?.closest<HTMLElement>("[data-note-editor-id]");

    if (!editor || !editor.dataset.noteEditorId) {
      setSelectionToolbar((prev) => ({ ...prev, open: false }));
      selectedRangeRef.current = null;
      return;
    }

    const rect = range.getBoundingClientRect();
    const savedRange = range.cloneRange();

    selectedRangeRef.current = savedRange;

    const startNode = savedRange.startContainer;
    const startElement =
      startNode instanceof HTMLElement ? startNode : startNode.parentElement;
    const computedSize = startElement
      ? Number.parseFloat(window.getComputedStyle(startElement).fontSize)
      : 15;

    if (Number.isFinite(computedSize)) {
      setSelectedFontSize(
        Math.min(32, Math.max(10, Math.round(computedSize))),
      );
    }
    setFontSizeMenuOpen(false);

    setSelectionToolbar({
      open: true,
      x: Math.max(12, Math.min(rect.left, window.innerWidth - 430)),
      y: Math.max(12, rect.top - 48),
      blockId: editor.dataset.noteEditorId,
    });
  }

  function openContextMenu(
    event: React.MouseEvent,
    blockId: string | null = null,
  ) {
    event.preventDefault();
    event.stopPropagation();

    const menuWidth = 240;
    const menuHeight = blockId ? 500 : 292;

    const safeX = Math.min(event.clientX, window.innerWidth - menuWidth - 12);
    const safeY = Math.min(event.clientY, window.innerHeight - menuHeight - 12);

    setContextMenu({
      open: true,
      x: Math.max(12, safeX),
      y: Math.max(12, safeY),
      blockId,
    });
  }

  function closeContextMenu() {
    setContextMenu((prev) => ({ ...prev, open: false }));
  }

  function addBlock(type: BlockType) {
    hideTemplateStarterActions();

    trackNoteEditorEvent(
      "Note Block Added",
      {
        blockType: type,
        method:
          "block_menu",
      },
    );

    const nextBlock = createBlock(type);

    setBlocks((prev) => {
      if (!contextMenu.blockId) return [...prev, nextBlock];

      const index = prev.findIndex((block) => block.id === contextMenu.blockId);
      if (index < 0) return [...prev, nextBlock];

      const copy = [...prev];
      copy.splice(index + 1, 0, nextBlock);
      return copy;
    });

    closeContextMenu();

    window.setTimeout(() => {
      const editor = editorRefs.current[nextBlock.id];
      editor?.focus();
    }, 0);
  }

  function insertBlockAfter(block: NoteBlock, afterBlockId: string | null) {
    hideTemplateStarterActions();

    trackNoteEditorEvent(
      "Note Block Added",
      {
        blockType:
          block.type,
        method:
          block.type === "table"
            ? "paste"
            : "insert",
      },
    );

    setBlocks((prev) => {
      if (!afterBlockId) return [...prev, block];

      const index = prev.findIndex((item) => item.id === afterBlockId);
      if (index < 0) return [...prev, block];

      const copy = [...prev];
      copy.splice(index + 1, 0, block);
      return copy;
    });
  }

  function openTablePasteModal(afterBlockId: string | null = contextMenu.blockId) {
    setPendingTableInsertAfterId(afterBlockId);
    setTablePasteValue("");
    setTablePasteError("");
    setShowTablePasteModal(true);
    closeContextMenu();
  }

  function closeTablePasteModal() {
    setShowTablePasteModal(false);
    setTablePasteValue("");
    setTablePasteError("");
    setPendingTableInsertAfterId(null);
  }

  function savePastedTable() {
    const tableBlock = createTableBlock(tablePasteValue);

    if (!tableBlock) {
      setTablePasteError("Paste a markdown table with a header row, separator row, and at least one data row.");
      return;
    }

    insertBlockAfter(tableBlock, pendingTableInsertAfterId);
    closeTablePasteModal();
  }

  function openImagePicker(mode: "insert" | "replace", blockId: string | null) {
    pendingImageActionRef.current = { mode, blockId };
    closeContextMenu();
    imageInputRef.current?.click();
  }

  async function uploadImageFile(file: File, imageId: string) {
    if (!workspaceContext || !notesDetailId) {
      throw new Error("Note is still loading. Please try again.");
    }

    const storage = getStorage();
    const safeName = safeStorageFileName(
      file.name || `${imageId}.png`,
    );
    const imagePath =
      `Organisation/${workspaceContext.organisationId}` +
      `/WorkSpace/${workspaceContext.workspaceId}` +
      `/notes/${notesDetailId}` +
      `/images/${imageId}-${safeName}`;
    const ref = storageRef(storage, imagePath);

    await uploadBytes(ref, file, {
      contentType: file.type || "image/png",
      customMetadata: {
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        uploadedByUid: authUser?.uid || "",
        noteId: notesDetailId,
        blockId: imageId,
      },
    });

    const imageUrl = await getDownloadURL(ref);

    return {
      imageUrl,
      imagePath,
      imageName: file.name || safeName,
      imageAlt: file.name || "Note image",
    };
  }

  async function handleImageFileChange(
    event: React.ChangeEvent<HTMLInputElement>,
  ) {
    const files = Array.from(event.target.files || []);
    const action = pendingImageActionRef.current;

    event.target.value = "";
    pendingImageActionRef.current = null;

    if (!files.length || !action) return;

    const imageFiles = files.filter((file) => file.type.startsWith("image/"));

    if (!imageFiles.length) {
      window.alert("Please choose an image file.");
      return;
    }

    hideTemplateStarterActions();
    setIsUploadingImage(true);
    setSaveState("saving");

    try {
      const uploadedBlocks: NoteBlock[] = await Promise.all(
        imageFiles.map(async (file): Promise<NoteBlock> => {
          const imageId = makeId("image");
          const uploaded = await uploadImageFile(file, imageId);

          return {
            id: imageId,
            type: "image",
            text: "",
            done: false,
            dueDate: "",
            color: "default",
            imageWidthPct: IMAGE_DEFAULT_WIDTH_PCT,
            imageFit: "fit",
            imageXPct: 50,
            imageTextEnabled: false,
            imageTextSide: "right",
            ...uploaded,
          };
        }),
      );

      trackNoteEditorEvent(
        "Note Image Uploaded",
        {
          mode:
            action.mode,
          imageCount:
            uploadedBlocks.length,
        },
      );

      if (action.mode === "replace" && action.blockId) {
        const [firstImage, ...extraImages] = uploadedBlocks;

        setBlocks((prev) => {
          let replaced = false;
          let next = prev.map((block) => {
            if (block.id !== action.blockId) return block;

            replaced = true;

            return {
              ...block,
              type: "image" as const,
              text: "",
              done: false,
              dueDate: "",
              color: "default" as const,
              imageUrl: firstImage.imageUrl,
              imagePath: firstImage.imagePath,
              imageName: firstImage.imageName,
              imageAlt: firstImage.imageAlt,
              imageWidthPct: block.imageWidthPct ?? firstImage.imageWidthPct,
              imageFit: block.imageFit ?? firstImage.imageFit,
              imageXPct: block.imageXPct ?? firstImage.imageXPct,
              imageTextEnabled:
                block.imageTextEnabled ?? firstImage.imageTextEnabled ?? false,
              imageTextSide:
                block.imageTextSide ?? firstImage.imageTextSide ?? "right",
            };
          });

          if (!replaced) next = [...next, firstImage];

          if (extraImages.length) {
            const replaceIndex = next.findIndex(
              (block) => block.id === action.blockId,
            );
            const insertIndex = replaceIndex >= 0 ? replaceIndex + 1 : next.length;
            next.splice(insertIndex, 0, ...extraImages);
          }

          return next;
        });

        return;
      }

      setBlocks((prev) => {
        if (!action.blockId) return [...prev, ...uploadedBlocks];

        const index = prev.findIndex((block) => block.id === action.blockId);
        if (index < 0) return [...prev, ...uploadedBlocks];

        const copy = [...prev];
        copy.splice(index + 1, 0, ...uploadedBlocks);
        return copy;
      });
    } catch (error) {
      console.error("Failed to add image:", error);
      window.alert("Could not add this image. Please try again.");
      setSaveState("idle");
    } finally {
      setIsUploadingImage(false);
    }
  }

  function removeImageFromBlock(id: string) {
    hideTemplateStarterActions();

    trackNoteEditorEvent(
      "Note Block Deleted",
      {
        blockType:
          "image",
      },
    );

    setBlocks((prev) => prev.filter((block) => block.id !== id));
  }

  function runImagePointerDrag({
    move,
    end,
  }: {
    move: (event: PointerEvent) => void;
    end?: () => void;
  }) {
    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;
    const previousTouchAction = document.body.style.touchAction;

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
    document.body.style.touchAction = "none";

    function handleMove(event: PointerEvent) {
      event.preventDefault();
      move(event);
    }

    function handleEnd() {
      document.removeEventListener("pointermove", handleMove);
      document.removeEventListener("pointerup", handleEnd);
      document.removeEventListener("pointercancel", handleEnd);

      imageResizeRef.current = null;
      imagePositionRef.current = null;
      setActiveImageDragId(null);

      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      document.body.style.touchAction = previousTouchAction;

      end?.();
    }

    document.addEventListener("pointermove", handleMove, { passive: false });
    document.addEventListener("pointerup", handleEnd);
    document.addEventListener("pointercancel", handleEnd);
  }

  function startImageResize(event: React.PointerEvent, block: NoteBlock) {
    event.preventDefault();
    event.stopPropagation();

    const frame = event.currentTarget.closest<HTMLElement>("[data-image-frame]");
    const grid = frame?.querySelector<HTMLElement>("[data-image-grid]");
    const startX = event.clientX;
    const startWidthPct = clampImageWidth(block.imageWidthPct);
    const imageTextEnabled = block.imageTextEnabled === true;
    const imageTextSide = normalizeImageTextSide(block.imageTextSide);

    let latestWidthPct = startWidthPct;

    imageResizeRef.current = null;
    imagePositionRef.current = null;
    setActiveImageDragId(block.id);

    runImagePointerDrag({
      move: (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        latestWidthPct = clampImageWidth(startWidthPct + delta / 7);

        const nextGroupWidthPct = getImageGroupWidthPct(
          latestWidthPct,
          imageTextEnabled,
        );

        if (frame) frame.style.width = `${nextGroupWidthPct}%`;

        if (grid) {
          const nextTemplate = getImageGridTemplateColumns({
            imageWidthPct: latestWidthPct,
            groupWidthPct: nextGroupWidthPct,
            imageTextEnabled,
            imageTextSide,
          });

          if (nextTemplate) grid.style.gridTemplateColumns = nextTemplate;
        }
      },
      end: () => {
        setBlocks((prev) =>
          prev.map((item) =>
            item.id === block.id
              ? {
                  ...item,
                  imageWidthPct: latestWidthPct,
                }
              : item,
          ),
        );
      },
    });
  }

  function toggleImageFit(id: string) {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageFit: block.imageFit === "crop" ? "fit" : "crop",
            }
          : block,
      ),
    );
  }

  function startImagePosition(event: React.PointerEvent, block: NoteBlock) {
    if (!block.imageUrl) return;

    event.preventDefault();
    event.stopPropagation();

    const canvas = event.currentTarget.closest<HTMLElement>("[data-image-canvas]");
    const frame = event.currentTarget.closest<HTMLElement>("[data-image-frame]");
    const canvasWidth = canvas?.getBoundingClientRect().width || 1;
    const startX = event.clientX;
    const startXPercent = clampImageX(block.imageXPct);
    const startWidthPct = clampImageWidth(block.imageWidthPct);
    const startGroupWidthPct = getImageGroupWidthPct(
      startWidthPct,
      block.imageTextEnabled === true,
    );
    const availableWidth = canvasWidth * (1 - startGroupWidthPct / 100);

    let latestXPercent = startXPercent;

    imageResizeRef.current = null;
    imagePositionRef.current = null;
    setActiveImageDragId(block.id);

    runImagePointerDrag({
      move: (moveEvent) => {
        const delta = moveEvent.clientX - startX;
        const deltaPercent =
          availableWidth > 0 ? (delta / availableWidth) * 100 : 0;

        latestXPercent = clampImageX(startXPercent + deltaPercent);

        const maxLeftPct = 100 - startGroupWidthPct;
        const nextLeftPct = (maxLeftPct * latestXPercent) / 100;

        if (frame) frame.style.marginLeft = `${nextLeftPct}%`;
      },
      end: () => {
        setBlocks((prev) =>
          prev.map((item) => {
            if (item.id !== block.id) return item;

            const currentSide = normalizeImageTextSide(item.imageTextSide);

            return {
              ...item,
              imageXPct: latestXPercent,
              imageTextSide:
                item.imageTextEnabled === true
                  ? getAutoImageTextSide(latestXPercent, currentSide)
                  : currentSide,
            };
          }),
        );
      },
    });
  }

  function setImageXPosition(id: string, imageXPct: number) {
    const nextImageXPct = clampImageX(imageXPct);

    setBlocks((prev) =>
      prev.map((block) => {
        if (block.id !== id) return block;

        const currentSide = normalizeImageTextSide(block.imageTextSide);

        return {
          ...block,
          imageXPct: nextImageXPct,
          imageTextSide:
            block.imageTextEnabled === true
              ? getAutoImageTextSide(nextImageXPct, currentSide)
              : currentSide,
        };
      }),
    );
  }

  function setImageSideText(id: string, side: "left" | "right") {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageTextEnabled: true,
              imageTextSide: side,
            }
          : block,
      ),
    );

    closeContextMenu();

    window.setTimeout(() => {
      editorRefs.current[id]?.focus();
    }, 0);
  }

  function removeImageSideText(id: string) {
    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id
          ? {
              ...block,
              imageTextEnabled: false,
              imageTextSide: block.imageTextSide || "right",
              text: "",
            }
          : block,
      ),
    );

    closeContextMenu();
  }

  function isTableRowSelected(
    blockId: string,
    rowIndex: number,
  ) {
    return (
      selectedTableRows[
        blockId
      ] || []
    ).includes(rowIndex);
  }

  function toggleTableRowSelection(
    blockId: string,
    rowIndex: number,
  ) {
    setSelectedTableRows(
      (current) => {
        const selected =
          new Set(
            current[
              blockId
            ] || [],
          );

        if (
          selected.has(
            rowIndex,
          )
        ) {
          selected.delete(
            rowIndex,
          );
        } else {
          selected.add(
            rowIndex,
          );
        }

        return {
          ...current,
          [blockId]:
            Array.from(
              selected,
            ).sort(
              (a, b) =>
                a - b,
            ),
        };
      },
    );
  }

  function toggleAllTableRows(
    blockId: string,
    rowCount: number,
  ) {
    setSelectedTableRows(
      (current) => {
        const selected =
          current[
            blockId
          ] || [];

        const allSelected =
          rowCount > 0 &&
          selected.length ===
            rowCount;

        return {
          ...current,
          [blockId]:
            allSelected
              ? []
              : Array.from(
                  {
                    length:
                      rowCount,
                  },
                  (
                    _,
                    index,
                  ) =>
                    index,
                ),
        };
      },
    );
  }

  function resizeTableColumn(
    blockId: string,
    columnIndex: number,
    delta: number,
  ) {
    setBlocks((current) =>
      current.map((block) => {
        if (
          block.id !== blockId ||
          block.type !== "table"
        ) {
          return block;
        }

        const table =
          block.table ||
          parseMarkdownTable(
            block.text || "",
          );

        if (!table) return block;

        const widths =
          resolveTableColumnWidths(
            table,
          );

        widths[columnIndex] =
          clampTableColumnWidth(
            widths[columnIndex] +
              delta,
          );

        return {
          ...block,
          table: {
            ...table,
            columnWidths:
              widths,
          },
        };
      }),
    );
  }

  function resetTableColumnWidth(
    blockId: string,
    columnIndex: number,
  ) {
    setBlocks((current) =>
      current.map((block) => {
        if (
          block.id !== blockId ||
          block.type !== "table"
        ) {
          return block;
        }

        const table =
          block.table ||
          parseMarkdownTable(
            block.text || "",
          );

        if (!table) return block;

        const widths =
          resolveTableColumnWidths(
            table,
          );

        widths[columnIndex] =
          TABLE_DEFAULT_COLUMN_WIDTH;

        return {
          ...block,
          table: {
            ...table,
            columnWidths:
              widths,
          },
        };
      }),
    );
  }

  function updateBlockText(id: string, text: string) {
    hideTemplateStarterActions();

    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, text } : block)),
    );
  }

  function updateBlockDueDate(id: string, dueDate: string) {
    hideTemplateStarterActions();

    const currentBlock =
      blocks.find(
        (block) =>
          block.id === id,
      );

    if (
      currentBlock?.type ===
      "todo" &&
      currentBlock.dueDate !==
        dueDate
    ) {
      trackNoteEditorEvent(
        "Note Todo Updated",
        {
          action:
            dueDate
              ? "due_date_set"
              : "due_date_cleared",
        },
      );
    }

    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, dueDate } : block)),
    );
  }

  function openTodoDatePicker(id: string) {
    const input = todoDateInputRefs.current[id];

    if (!input) return;

    const inputWithPicker = input as HTMLInputElement & {
      showPicker?: () => void;
    };

    input.focus({ preventScroll: true });

    if (typeof inputWithPicker.showPicker === "function") {
      try {
        inputWithPicker.showPicker();
        return;
      } catch {
        // Fallback.
      }
    }

    input.click();
  }

  function toggleTask(id: string) {
    hideTemplateStarterActions();

    const currentTask =
      blocks.find(
        (block) =>
          block.id === id &&
          block.type === "todo",
      );

    if (currentTask) {
      trackNoteEditorEvent(
        "Note Todo Updated",
        {
          action:
            currentTask.done
              ? "reopened"
              : "completed",
        },
      );
    }

    setBlocks((prev) =>
      prev.map((block) =>
        block.id === id ? { ...block, done: !block.done } : block,
      ),
    );
  }

  function updateBlockColor(id: string, color: BlockColor) {
    hideTemplateStarterActions();

    setBlocks((prev) =>
      prev.map((block) => (block.id === id ? { ...block, color } : block)),
    );
    closeContextMenu();
  }

  function deleteBlock(id: string) {
    hideTemplateStarterActions();

    const deletedBlock =
      blocks.find(
        (block) =>
          block.id === id,
      );

    if (deletedBlock) {
      trackNoteEditorEvent(
        "Note Block Deleted",
        {
          blockType:
            deletedBlock.type,
        },
      );
    }

    setBlocks((prev) => prev.filter((block) => block.id !== id));
    closeContextMenu();
  }

  function moveBlock(
    draggedId: string,
    targetId: string,
    position: "before" | "after",
  ) {
    if (draggedId === targetId) return;

    setBlocks((prev) => {
      const fromIndex = prev.findIndex((block) => block.id === draggedId);
      const targetIndex = prev.findIndex((block) => block.id === targetId);

      if (fromIndex < 0 || targetIndex < 0) return prev;

      const next = [...prev];
      const [draggedBlock] = next.splice(fromIndex, 1);

      const updatedTargetIndex = next.findIndex(
        (block) => block.id === targetId,
      );

      const insertIndex =
        position === "before" ? updatedTargetIndex : updatedTargetIndex + 1;

      next.splice(insertIndex, 0, draggedBlock);

      return next;
    });
  }

  function handleDragStart(event: React.DragEvent, blockId: string) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", blockId);

    setDragState({
      blockId,
      overBlockId: blockId,
      position: "after",
    });
  }

  function handleDragOver(event: React.DragEvent, blockId: string) {
    if (!dragState.blockId) return;

    event.preventDefault();

    const rect = event.currentTarget.getBoundingClientRect();
    const position =
      event.clientY < rect.top + rect.height / 2 ? "before" : "after";

    setDragState((prev) => ({
      ...prev,
      overBlockId: blockId,
      position,
    }));
  }

  function handleDrop(event: React.DragEvent, targetId: string) {
    event.preventDefault();

    const draggedId =
      dragState.blockId || event.dataTransfer.getData("text/plain") || "";

    if (draggedId) {
      moveBlock(draggedId, targetId, dragState.position);
    }

    setDragState({
      blockId: null,
      overBlockId: null,
      position: "after",
    });
  }

  function handleDragEnd() {
    setDragState({
      blockId: null,
      overBlockId: null,
      position: "after",
    });
  }

  function applyTextColor(hex: string) {
    toolbarPointerDownRef.current = true;

    const blockId = selectionToolbar.blockId;
    const editor = blockId ? editorRefs.current[blockId] : null;
    const savedRange = selectedRangeRef.current;

    if (!blockId || !editor || !savedRange) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const range = savedRange.cloneRange();

    if (!editor.contains(range.commonAncestorContainer)) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const selection = window.getSelection();

    editor.focus({ preventScroll: true });

    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    try {
      const span = document.createElement("span");
      span.style.color = hex;

      const selectedContent = range.extractContents();
      span.appendChild(selectedContent);
      range.insertNode(span);

      editor.normalize();
      updateBlockText(blockId, editor.innerHTML);
    } catch (error) {
      console.error("Failed to apply text color:", error);
      toolbarPointerDownRef.current = false;
      return;
    }

    selection?.removeAllRanges();
    selectedRangeRef.current = null;

    setSelectionToolbar((prev) => ({ ...prev, open: false }));

    window.setTimeout(() => {
      toolbarPointerDownRef.current = false;
    }, 80);
  }

  function applyTextFormat(format: "bold" | "italic" | "normal") {
    toolbarPointerDownRef.current = true;

    const blockId = selectionToolbar.blockId;
    const editor = blockId ? editorRefs.current[blockId] : null;
    const savedRange = selectedRangeRef.current;

    if (!blockId || !editor || !savedRange) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const range = savedRange.cloneRange();

    if (!editor.contains(range.commonAncestorContainer)) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const selection = window.getSelection();

    editor.focus({ preventScroll: true });

    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    try {
      if (format === "normal") {
        document.execCommand("removeFormat", false);
      } else {
        document.execCommand(format, false);
      }

      editor.normalize();
      updateBlockText(blockId, editor.innerHTML);
    } catch (error) {
      console.error(`Failed to apply ${format} formatting:`, error);
      toolbarPointerDownRef.current = false;
      return;
    }

    selection?.removeAllRanges();
    selectedRangeRef.current = null;

    setSelectionToolbar((prev) => ({ ...prev, open: false }));

    window.setTimeout(() => {
      toolbarPointerDownRef.current = false;
    }, 80);
  }

  function applyFontSize(sizePx: number) {
    toolbarPointerDownRef.current = true;

    const blockId = selectionToolbar.blockId;
    const editor = blockId ? editorRefs.current[blockId] : null;
    const savedRange = selectedRangeRef.current;
    const normalizedSize = Math.min(32, Math.max(10, Math.round(sizePx)));

    if (!blockId || !editor || !savedRange || !Number.isFinite(normalizedSize)) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const range = savedRange.cloneRange();

    if (!editor.contains(range.commonAncestorContainer)) {
      toolbarPointerDownRef.current = false;
      return;
    }

    const selection = window.getSelection();

    editor.focus({ preventScroll: true });

    if (selection) {
      selection.removeAllRanges();
      selection.addRange(range);
    }

    try {
      // execCommand handles selections that span several nested text nodes more
      // reliably than Range.surroundContents. We immediately replace the
      // temporary <font> markup with a clean inline span.
      document.execCommand("styleWithCSS", false, "false");
      const applied = document.execCommand("fontSize", false, "7");

      if (applied) {
        editor.querySelectorAll('font[size="7"]').forEach((fontNode) => {
          const span = document.createElement("span");
          span.style.fontSize = `${normalizedSize}px`;
          span.style.lineHeight = "inherit";

          while (fontNode.firstChild) {
            span.appendChild(fontNode.firstChild);
          }

          fontNode.replaceWith(span);
        });

        // Some browsers create a CSS span instead of a <font> element.
        editor
          .querySelectorAll<HTMLElement>('span[style*="xxx-large"]')
          .forEach((span) => {
            span.style.fontSize = `${normalizedSize}px`;
            span.style.lineHeight = "inherit";
          });
      } else {
        const span = document.createElement("span");
        span.style.fontSize = `${normalizedSize}px`;
        span.style.lineHeight = "inherit";

        const selectedContent = range.extractContents();
        span.appendChild(selectedContent);
        range.insertNode(span);
      }

      editor.normalize();
      updateBlockText(blockId, editor.innerHTML);
      setSelectedFontSize(normalizedSize);
    } catch (error) {
      console.error("Failed to apply font size:", error);
      toolbarPointerDownRef.current = false;
      return;
    }

    selection?.removeAllRanges();
    selectedRangeRef.current = null;
    setFontSizeMenuOpen(false);
    setSelectionToolbar((prev) => ({ ...prev, open: false }));

    window.setTimeout(() => {
      toolbarPointerDownRef.current = false;
    }, 80);
  }

  function handleContentPaste(event: React.ClipboardEvent<HTMLElement>) {
    event.preventDefault();

    const text = event.clipboardData.getData("text/plain");
    const tableBlock = createTableBlock(text);

    if (tableBlock) {
      const currentBlockId = event.currentTarget.dataset.noteEditorId || null;
      insertBlockAfter(tableBlock, currentBlockId);
      return;
    }

    document.execCommand("insertText", false, text);
  }

  function editableClassName(block: NoteBlock, base: string) {
    const meta = colorMeta(block.color);

    return [
      base,
      "select-text outline-none selection:bg-[#9ec5ff] selection:text-[#111827] empty:before:pointer-events-none empty:before:text-[var(--fg-1)] empty:before:content-[attr(data-placeholder)]",
      meta.text,
    ].join(" ");
  }

  function setEditorRef(block: NoteBlock, node: HTMLElement | null) {
    editorRefs.current[block.id] = node;

    if (!node) return;
    if (node.dataset.editorMountedFor === block.id) return;

    node.dataset.editorMountedFor = block.id;
    node.innerHTML = block.text || "";
  }

  function renderEditableBlock(block: NoteBlock) {
    if (block.type === "table") {
      const table = block.table || parseMarkdownTable(block.text);

      if (!table) {
        return (
          <button
            type="button"
            onClick={() => {
              setPendingTableInsertAfterId(block.id);
              setTablePasteValue(block.text || "");
              setTablePasteError("");
              setShowTablePasteModal(true);
            }}
            className="my-2 flex min-h-[92px] w-full flex-col items-center justify-center gap-1 rounded-[14px] border border-dashed border-[#dededb] bg-white text-center text-[13px] font-semibold text-[var(--fg-2)] transition-colors hover:border-[#c9c9c5] hover:text-[var(--fg-4)]"
          >
            <Table2 size={18} strokeWidth={2} />
            Paste markdown table
          </button>
        );
      }

      const columnWidths =
        resolveTableColumnWidths(
          table,
        );

      const selectedRows =
        selectedTableRows[
          block.id
        ] || [];

      const allRowsSelected =
        table.rows.length > 0 &&
        selectedRows.length ===
          table.rows.length;

      const someRowsSelected =
        !allRowsSelected &&
        selectedRows.length > 0;

      const checkboxColumnWidth =
        42;

      const totalTableWidth =
        checkboxColumnWidth +
        columnWidths.reduce(
          (sum, width) =>
            sum + width,
          0,
        );

      return (
        <div
          className="my-2 w-full overflow-hidden rounded-[9px] border border-[#ececef] bg-[#FAFAFA]"
          data-note-table="true"
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-left text-[13px]"
            style={{
              width:
                totalTableWidth,
              minWidth: "100%",
            }}
          >
            <colgroup>
              <col
                style={{
                  width:
                    checkboxColumnWidth,
                }}
              />

              {columnWidths.map(
                (
                  width,
                  index,
                ) => (
                  <col
                    key={`${block.id}-col-${index}`}
                    style={{
                      width,
                    }}
                  />
                ),
              )}
            </colgroup>

            <thead className="bg-[#FAFAFA]">
              <tr>
                <th
                  className="h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[12px]"
                  style={{
                    width:
                      checkboxColumnWidth,
                  }}
                >
                  <NoteTableCheckbox
                    checked={
                      allRowsSelected
                    }
                    indeterminate={
                      someRowsSelected
                    }
                    label="Select all table rows"
                    onChange={() =>
                      toggleAllTableRows(
                        block.id,
                        table.rows
                          .length,
                      )
                    }
                  />
                </th>

                {table.headers.map(
                  (
                    header,
                    index,
                  ) => (
                    <th
                      key={`${block.id}-header-${index}`}
                      title={
                        header
                      }
                      className="group/header relative h-[40px] select-none border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d] last:border-r-0"
                      style={{
                        width:
                          columnWidths[
                            index
                          ],
                      }}
                    >
                      <div className="min-w-0 truncate pr-1">
                        {
                          header
                        }
                      </div>

                      <NoteTableResizeHandle
                        columnIndex={
                          index
                        }
                        onResize={(
                          columnIndex,
                          delta,
                        ) =>
                          resizeTableColumn(
                            block.id,
                            columnIndex,
                            delta,
                          )
                        }
                        onReset={(
                          columnIndex,
                        ) =>
                          resetTableColumnWidth(
                            block.id,
                            columnIndex,
                          )
                        }
                      />
                    </th>
                  ),
                )}
              </tr>
            </thead>

            <tbody>
              {table.rows.map(
                (
                  row,
                  rowIndex,
                ) => {
                  const selected =
                    isTableRowSelected(
                      block.id,
                      rowIndex,
                    );

                  return (
                    <tr
                      key={`${block.id}-row-${rowIndex}`}
                      className="group/row"
                    >
                      <td
                        className={[
                          "h-[36px] border-b border-r border-[#ececef] px-[12px] transition-colors",
                          selected
                            ? "bg-[#f3f1ff]"
                            : "bg-[#FAFAFA] group-hover/row:bg-white",
                        ].join(
                          " ",
                        )}
                        style={{
                          width:
                            checkboxColumnWidth,
                        }}
                      >
                        <NoteTableCheckbox
                          checked={
                            selected
                          }
                          label={`Select row ${
                            rowIndex +
                            1
                          }`}
                          onChange={() =>
                            toggleTableRowSelection(
                              block.id,
                              rowIndex,
                            )
                          }
                        />
                      </td>

                      {table.headers.map(
                        (
                          _,
                          cellIndex,
                        ) => {
                          const value =
                            row[
                              cellIndex
                            ] || "";

                          return (
                            <td
                              key={`${block.id}-cell-${rowIndex}-${cellIndex}`}
                              title={
                                value
                              }
                              className={[
                                "h-[36px] border-b border-r border-[#ececef] px-[10px] text-[13px] font-[450] text-[#303236] transition-colors last:border-r-0",
                                selected
                                  ? "bg-[#f3f1ff]"
                                  : "bg-[#FAFAFA] group-hover/row:bg-white",
                              ].join(
                                " ",
                              )}
                              style={{
                                width:
                                  columnWidths[
                                    cellIndex
                                  ],
                              }}
                            >
                              <div className="min-w-0 truncate">
                                {
                                  value
                                }
                              </div>
                            </td>
                          );
                        },
                      )}
                    </tr>
                  );
                },
              )}
            </tbody>
          </table>

          {selectedRows.length >
          0 ? (
            <div className="flex h-[36px] items-center border-t border-[#ececef] bg-[#FAFAFA] px-[12px] text-[12px] font-[500] text-[#66686C]">
              <span className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[5px] bg-[#F0E7FF] px-[6px] text-[11px] font-[500] leading-none text-[#7142B7]">
                {
                  selectedRows.length
                }
              </span>

              <span className="ml-[7px]">
                {selectedRows.length ===
                1
                  ? "row selected"
                  : "rows selected"}
              </span>
            </div>
          ) : null}
        </div>
      );
    }

    if (block.type === "image") {
      const imageWidthPct = clampImageWidth(block.imageWidthPct);
      const imageFit = normalizeImageFit(block.imageFit);
      const imageXPct = clampImageX(block.imageXPct);
      const imageTextEnabled = block.imageTextEnabled === true;
      const imageTextSide = normalizeImageTextSide(block.imageTextSide);
      const imageGroupWidthPct = getImageGroupWidthPct(
        imageWidthPct,
        imageTextEnabled,
      );
      const imageGridTemplateColumns = getImageGridTemplateColumns({
        imageWidthPct,
        groupWidthPct: imageGroupWidthPct,
        imageTextEnabled,
        imageTextSide,
      });
      const maxLeftPct = 100 - imageGroupWidthPct;
      const imageLeftPct = (maxLeftPct * imageXPct) / 100;

      const imageMedia = (
        <div className="relative min-w-0">
          {block.imageUrl ? (
            <div
              title="Drag image left or right"
              onPointerDown={(event) => startImagePosition(event, block)}
              onContextMenu={(event) => openContextMenu(event, block.id)}
              className={[
                "relative w-full cursor-grab touch-none select-none overflow-hidden rounded-[12px] bg-transparent active:cursor-grabbing",
                imageFit === "crop" ? "aspect-[16/10]" : "",
              ].join(" ")}
            >
              <img
                src={block.imageUrl}
                alt={block.imageAlt || block.imageName || ""}
                className={[
                  "w-full rounded-[12px]",
                  imageFit === "crop"
                    ? "h-full object-cover"
                    : "max-h-[560px] object-contain",
                ].join(" ")}
                draggable={false}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openImagePicker("replace", block.id)}
              className="flex min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-[12px] border border-dashed border-[#dededb] bg-white text-[13px] font-medium text-[var(--fg-2)] transition-colors hover:border-[#c9c9c5] hover:text-[var(--fg-4)]"
            >
              <ImagePlus size={20} strokeWidth={1.9} />
              Add image
            </button>
          )}
        </div>
      );

      const imageTextPanel = imageTextEnabled ? (
        <div className="min-w-0">
          <div
            ref={(node) => setEditorRef(block, node)}
            data-note-editor-id={block.id}
            contentEditable
            suppressContentEditableWarning
            onInput={(event) =>
              updateBlockText(block.id, event.currentTarget.innerHTML)
            }
            onDragStart={(event) => event.preventDefault()}
            onPaste={handleContentPaste}
            onMouseUp={scheduleSelectionToolbarUpdate}
            onKeyUp={scheduleSelectionToolbarUpdate}
            data-placeholder="Write a description..."
            className={editableClassName(
              block,
              "min-h-[120px] w-full rounded-[12px] bg-transparent px-1 py-0 text-[15px] font-medium leading-7",
            )}
          />
        </div>
      ) : null;

      return (
        <div
          data-image-canvas
          className="group/image relative w-full overflow-visible rounded-[14px] bg-transparent"
        >
          <div
            data-image-frame
            className={[
              "relative max-w-full will-change-[margin-left,width]",
              activeImageDragId === block.id
                ? "transition-none"
                : "transition-[margin,width] duration-200 ease-out",
            ].join(" ")}
            style={{
              width: `${imageGroupWidthPct}%`,
              marginLeft: `${imageLeftPct}%`,
            }}
          >
            <div
              data-image-grid
              className={imageTextEnabled ? "grid items-start gap-4" : "block"}
              style={
                imageGridTemplateColumns
                  ? { gridTemplateColumns: imageGridTemplateColumns }
                  : undefined
              }
            >
              {imageTextEnabled && imageTextSide === "left"
                ? imageTextPanel
                : null}
              {imageMedia}
              {imageTextEnabled && imageTextSide === "right"
                ? imageTextPanel
                : null}
            </div>

            {block.imageUrl ? (
              <>
                <div
                  className="absolute right-2 top-2 flex items-center gap-1 opacity-0 transition-opacity group-hover/image:opacity-100"
                  onPointerDown={(event) => event.stopPropagation()}
                  onMouseDown={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    title="Align left"
                    onClick={() => setImageXPosition(block.id, 0)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignLeft size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    title="Align center"
                    onClick={() => setImageXPosition(block.id, 50)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignCenter size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    title="Align right"
                    onClick={() => setImageXPosition(block.id, 100)}
                    className="flex h-7 w-7 items-center justify-center rounded-full bg-white/90 text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    <AlignRight size={13} strokeWidth={2} />
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleImageFit(block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    {imageFit === "crop" ? "Fit" : "Crop"}
                  </button>

                  <button
                    type="button"
                    onClick={() => openImagePicker("replace", block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#181925] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    Replace
                  </button>

                  <button
                    type="button"
                    onClick={() => removeImageFromBlock(block.id)}
                    className="rounded-full bg-white/90 px-2.5 py-1 text-[11px] font-semibold text-[#b42318] shadow-[0_2px_10px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)] backdrop-blur"
                  >
                    Remove
                  </button>
                </div>

                <button
                  type="button"
                  aria-label="Resize image"
                  onPointerDown={(event) => startImageResize(event, block)}
                  className="absolute bottom-[-8px] right-[-8px] h-4 w-4 cursor-ew-resize touch-none rounded-full border border-black/10 bg-white opacity-0 shadow-[0_2px_10px_rgba(0,0,0,0.12)] transition-opacity group-hover/image:opacity-100"
                />
              </>
            ) : null}
          </div>
        </div>
      );
    }

    if (block.type === "title") {
      return (
        <div
          ref={(node) => setEditorRef(block, node)}
          data-note-editor-id={block.id}
          contentEditable
          suppressContentEditableWarning
          onInput={(event) =>
            updateBlockText(block.id, event.currentTarget.innerHTML)
          }
          onDragStart={(event) => event.preventDefault()}
          onPaste={handleContentPaste}
          onMouseUp={scheduleSelectionToolbarUpdate}
          onKeyUp={scheduleSelectionToolbarUpdate}
          data-placeholder="Title"
          className={editableClassName(
            block,
            "min-h-9 w-full bg-transparent text-[26px] font-semibold leading-9 tracking-[-0.03em]",
          )}
        />
      );
    }

    if (block.type === "bullet") {
      return (
        <div className="flex max-w-full items-start gap-3 py-[6px]">
          <span className="mt-[11px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#181925]" />

          <div
            ref={(node) => setEditorRef(block, node)}
            data-note-editor-id={block.id}
            contentEditable
            suppressContentEditableWarning
            onInput={(event) =>
              updateBlockText(block.id, event.currentTarget.innerHTML)
            }
            onDragStart={(event) => event.preventDefault()}
            onPaste={handleContentPaste}
            onMouseUp={scheduleSelectionToolbarUpdate}
            onKeyUp={scheduleSelectionToolbarUpdate}
            data-placeholder="Bullet point"
            className={editableClassName(
              block,
              "min-h-7 w-full bg-transparent text-[15px] font-medium leading-7",
            )}
          />
        </div>
      );
    }

    if (block.type === "numbered") {
      const currentIndex = blocks.findIndex((item) => item.id === block.id);
      const number = blocks
        .slice(0, currentIndex + 1)
        .filter((item) => item.type === "numbered").length;

      return (
        <div className="flex max-w-full items-start gap-3 py-[6px]">
          <span className="mt-[3px] w-5 shrink-0 text-right text-[15px] font-medium leading-7 text-[#181925]">
            {number}.
          </span>

          <div
            ref={(node) => setEditorRef(block, node)}
            data-note-editor-id={block.id}
            contentEditable
            suppressContentEditableWarning
            onInput={(event) =>
              updateBlockText(block.id, event.currentTarget.innerHTML)
            }
            onDragStart={(event) => event.preventDefault()}
            onPaste={handleContentPaste}
            onMouseUp={scheduleSelectionToolbarUpdate}
            onKeyUp={scheduleSelectionToolbarUpdate}
            data-placeholder="Numbered point"
            className={editableClassName(
              block,
              "min-h-7 w-full bg-transparent text-[15px] font-medium leading-7",
            )}
          />
        </div>
      );
    }

    if (block.type === "todo") {
      const dueLabel = formatTodoDateLabel(block.dueDate);
      const hasTodoText = plainTextFromBlock(block).length > 0;

      return (
        <div className="flex max-w-full items-start gap-3 py-[12px]">
          <button
            type="button"
            onClick={() => toggleTask(block.id)}
            className={[
              "mt-[16px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border transition-all",
              block.done
                ? "border-[#918df6] bg-[#918df6]"
                : "border-[rgba(0,0,0,0.15)] bg-white hover:border-[#918df6]",
            ].join(" ")}
          >
            {block.done ? (
              <Check size={11} strokeWidth={2.5} className="text-white" />
            ) : null}
          </button>

          <div className="relative flex min-w-0 items-start gap-2 pt-[12px]">
            {hasTodoText ? (
              <div
                className="absolute left-0 top-[-5px] inline-flex h-5 shrink-0 items-center"
                onMouseDown={(event) => event.stopPropagation()}
                onPointerDown={(event) => event.stopPropagation()}
                onClick={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openTodoDatePicker(block.id);
                  }}
                  className={[
                    "inline-flex h-5 shrink-0 cursor-pointer items-center rounded-md px-0 text-[11px] font-medium transition-colors",
                    block.dueDate
                      ? "text-black/45 hover:text-black/65"
                      : "text-black/25 hover:text-black/45",
                  ].join(" ")}
                >
                  {dueLabel}
                </button>

                <input
                  ref={(node) => {
                    todoDateInputRefs.current[block.id] = node;
                  }}
                  type="date"
                  value={block.dueDate || ""}
                  tabIndex={-1}
                  onChange={(event) =>
                    updateBlockDueDate(block.id, event.target.value)
                  }
                  onClick={(event) => event.stopPropagation()}
                  className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
                />
              </div>
            ) : null}

            <div
              ref={(node) => setEditorRef(block, node)}
              data-note-editor-id={block.id}
              contentEditable
              suppressContentEditableWarning
              onInput={(event) =>
                updateBlockText(block.id, event.currentTarget.innerHTML)
              }
              onDragStart={(event) => event.preventDefault()}
              onPaste={handleContentPaste}
              onMouseUp={scheduleSelectionToolbarUpdate}
              onKeyUp={scheduleSelectionToolbarUpdate}
              data-placeholder="To-do"
              className={[
                editableClassName(
                  block,
                  "min-h-7 min-w-[20px] max-w-[520px] bg-transparent text-[15px] font-medium leading-7",
                ),
                block.done
                  ? "text-[var(--fg-2)] line-through decoration-[var(--fg-2)]"
                  : "",
              ].join(" ")}
              style={{
                width: "fit-content",
              }}
            />
          </div>
        </div>
      );
    }

    return (
      <div
        ref={(node) => setEditorRef(block, node)}
        data-note-editor-id={block.id}
        contentEditable
        suppressContentEditableWarning
        onInput={(event) =>
          updateBlockText(block.id, event.currentTarget.innerHTML)
        }
        onDragStart={(event) => event.preventDefault()}
        onPaste={handleContentPaste}
        onMouseUp={scheduleSelectionToolbarUpdate}
        onKeyUp={scheduleSelectionToolbarUpdate}
        data-placeholder="Write a description..."
        className={editableClassName(
          block,
          "min-h-7 w-full bg-transparent text-[15px] font-medium leading-7",
        )}
      />
    );
  }

  function renderBlock(block: NoteBlock) {
    const meta = colorMeta(block.color);
    const isDragging = dragState.blockId === block.id;
    const showBeforeLine =
      dragState.overBlockId === block.id && dragState.position === "before";
    const showAfterLine =
      dragState.overBlockId === block.id && dragState.position === "after";

    const wrapperClass = [
      "group relative -mx-8 grid grid-cols-[40px_minmax(0,1fr)_34px] gap-1 rounded-[8px] px-2 py-1 transition-[background-color,opacity,transform] duration-150",
      block.type === "divider" ? "items-center" : "items-start",
      block.color !== "default" ? meta.background : "",
      isDragging
        ? "opacity-35"
        : block.type === "image"
          ? ""
          : "hover:bg-[rgba(0,0,0,0.018)]",
    ].join(" ");

    return (
      <div
        key={block.id}
        data-note-block
        data-note-block-id={block.id}
        onContextMenu={(event) => openContextMenu(event, block.id)}
        onDragOver={(event) => handleDragOver(event, block.id)}
        onDrop={(event) => handleDrop(event, block.id)}
        className="relative"
      >
        {showBeforeLine ? (
          <div className="absolute left-0 right-0 top-[-2px] z-10 h-[2px] rounded-full bg-[#4f3bf4]" />
        ) : null}

        <div className={wrapperClass}>
          <div
            className={[
              block.type === "todo" ? "mt-[22px]" : "mt-1",
              "flex h-6 w-[40px] items-center justify-center",
            ].join(" ")}
          >
            <button
              type="button"
              draggable
              onDragStart={(event) => handleDragStart(event, block.id)}
              onDragEnd={handleDragEnd}
              className={[
                block.type === "todo" ? "mt-[8px]" : "mt-1",
                "flex h-6 w-6 cursor-grab items-center justify-center rounded-md text-[var(--fg-1)] opacity-35 transition-all duration-150 hover:bg-white hover:text-[var(--fg-3)] active:cursor-grabbing group-hover:opacity-100",
              ].join(" ")}
              aria-label={`Drag ${plainTextFromHtml(block.text) || block.type}`}
            >
              <GripVertical size={15} strokeWidth={2} />
            </button>
          </div>

          {block.type === "divider" ? (
            <div className="py-3">
              <div className="border-t border-[#ececea]" />
            </div>
          ) : (
            <div className="min-w-0">{renderEditableBlock(block)}</div>
          )}

          <div
            className={[
              block.type === "todo" ? "mt-[22px]" : "mt-1",
              "flex h-6 w-[34px] items-center justify-end pr-1",
            ].join(" ")}
          >
            <button
              type="button"
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                deleteBlock(block.id);
              }}
              className={[
                "flex h-6 w-6 items-center justify-center rounded-md text-black/16 opacity-0 transition-all duration-150 hover:bg-[#fff2f0] hover:text-[#b42318] group-hover:opacity-100",
                block.type === "todo" ? "mt-[8px]" : "mt-1",
              ].join(" ")}
              aria-label="Delete block"
            >
              <Trash2 size={14} strokeWidth={2} />
            </button>
          </div>
        </div>

        {showAfterLine ? (
          <div className="absolute bottom-[-2px] left-0 right-0 z-10 h-[2px] rounded-full bg-[#4f3bf4]" />
        ) : null}
      </div>
    );
  }

  if (!note) {
    return (
      <div className="flex h-full min-h-0 w-full min-w-0 flex-1 overflow-hidden">
        <section
          className="flex h-full min-h-0 w-full min-w-0 flex-1 bg-white text-[var(--fg-3)] antialiased"
          style={STYLE_VARS}
        >
          <div className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col">
            <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5">
              <button
                type="button"
                onClick={goBackToNotes}
                className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
              >
                <ArrowLeft
                  className="h-4 w-4 text-[#202020]"
                  strokeWidth={2.1}
                />
              </button>

              <div className="min-w-0 flex-1">
                <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                  Note not found
                </h1>
              </div>
            </header>

            <main className="flex min-h-0 flex-1 items-center justify-center text-[14px] font-medium text-black/35">
              This fake note does not exist.
            </main>
          </div>
        </section>
      </div>
    );
  }


   return (
  <div
    className={[
      "bantico-notes-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
      "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
    ].join(" ")}
    style={STYLE_VARS}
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

      .bantico-notes-shell .notes-table-row:hover td {
        background-color: rgba(0, 0, 0, 0.018);
      }

      .bantico-notes-shell .notes-table-row:focus-visible td {
        background-color: rgba(145, 141, 246, 0.08);
      }
    `}</style>

    <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
      <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5 sm:px-6 lg:px-8">
        <button
          type="button"
          onClick={goBackToNotes}
          className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
        >
          <ArrowLeft className="h-4 w-4 text-[#202020]" strokeWidth={2.1} />
        </button>

        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <div className="min-w-0">
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
              {pageTitle}
            </h1>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 truncate text-[12px] font-medium text-[var(--fg-2)]">
              {isSelfRecord ? (
                <SidebarProfileBadge
                  name={noteRecord.name || "You"}
                  size={22}
                  round
                />
              ) : noteRecord.type === "Person" ? (
                <RelationAvatar
                  label={selectedRecordLabel}
                  imageUrl={noteRecord.logoUrl}
                />
              ) : noteRecord.domain ? (
                <CompanyLogo
                  company={selectedRecordLabel}
                  domain={noteRecord.domain}
                  logoUrl={noteRecord.logoUrl}
                />
              ) : (
                <RelationAvatar label={selectedRecordLabel} />
              )}
              <span className="truncate">{selectedRecordLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{selectedRecordSource}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {saveState !== "idle" ? (
            <span className="text-[12px] font-medium text-[var(--fg-2)]">
              {isUploadingImage
                ? "Adding image..."
                : saveState === "saving"
                  ? "Saving..."
                  : "Saved"}
            </span>
          ) : null}

          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowStatusMenu((prev) => !prev);
                setShowNoteMenu(false);
              }}
              className="inline-flex items-center gap-1.5 text-sm font-medium"
            >
              <span className={statusTextClass(status)}>
                {STATUS_OPTIONS.find((item) => item.value === status)?.label}
              </span>
              <ChevronsUpDown size={12} className="text-[var(--fg-2)]" />
            </button>

            {showStatusMenu ? (
              <div className="absolute right-0 top-[32px] z-50 w-[180px] overflow-hidden rounded-[14px] bg-white shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                <div className="px-1.5 py-1.5">
                  {STATUS_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => {
                        if (
                          option.value !==
                          status
                        ) {
                          trackNoteEditorEvent(
                            "Note Status Changed",
                            {
                              fromStatus:
                                status,
                              toStatus:
                                option.value,
                            },
                          );

                          setStatus(
                            option.value,
                          );
                        }

                        setShowStatusMenu(false);
                      }}
                      className={[
                        "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                        status === option.value
                          ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                          : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                      ].join(" ")}
                    >
                      <span>{option.label}</span>
                      {status === option.value ? (
                        <Check size={14} className="text-[var(--fg-3)]" />
                      ) : null}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          <SidebarProfileBadge name={currentUserName} size={24} />

          <div ref={noteMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setShowNoteMenu((prev) => !prev);
                setShowStatusMenu(false);
              }}
              className={[
                "grid h-8 w-8 place-items-center rounded-[8px] text-black/40 transition",
                showNoteMenu
                  ? "bg-black/[0.045] text-black/65"
                  : "hover:bg-black/[0.035] hover:text-black/65",
              ].join(" ")}
              aria-label="Note menu"
            >
              <MoreVertical size={16} />
            </button>

            {showNoteMenu ? (
              <div className="absolute right-0 top-[36px] z-[90] w-[238px] overflow-hidden rounded-[12px] border border-black/[0.06] bg-white shadow-[0_18px_50px_rgba(24,25,37,0.14),0_1px_2px_rgba(24,25,37,0.06)]">
                <div className="py-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      const nextFavorite =
                        !isFavorite;

                      trackNoteEditorEvent(
                        "Note Favorite Changed",
                        {
                          favorite:
                            nextFavorite,
                        },
                      );

                      setIsFavorite(
                        nextFavorite,
                      );
                      setShowNoteMenu(false);
                    }}
                    className="flex h-9 w-full items-center gap-2 px-3 text-left text-[14px] font-medium text-[#202020] transition hover:bg-black/[0.035]"
                  >
                    <Star
                      size={15}
                      className={
                        isFavorite
                          ? "fill-[#181925] text-[#181925]"
                          : "text-black/55"
                      }
                    />
                    {isFavorite ? "Remove from favorites" : "Add to favorites"}
                  </button>

                  <button
                    type="button"
                    onClick={createTemplateFromCurrentNote}
                    className="flex h-9 w-full items-center gap-2 px-3 text-left text-[14px] font-medium text-[#202020] transition hover:bg-black/[0.035]"
                  >
                    <FileText size={15} className="text-black/55" />
                    Create template from note
                  </button>
                </div>

                <div className="border-t border-black/[0.06] py-1.5">
                  <button
                    type="button"
                    onClick={deleteCurrentNote}
                    className="flex h-9 w-full items-center gap-2 px-3 text-left text-[14px] font-medium text-[#D04444] transition hover:bg-[#FFF2F2]"
                  >
                    <Trash2 size={15} />
                    Delete note
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {workspaceLoadError ? (
        <div className="mx-auto mt-3 w-full max-w-[720px] rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
          {workspaceLoadError}
        </div>
      ) : null}

      <main
        onContextMenu={(event) => {
          const selection = window.getSelection();

          if (selection && !selection.isCollapsed) return;

          const target = event.target as HTMLElement | null;

          if (target?.closest("[data-note-block]")) return;

          openContextMenu(event);
        }}
        className={[
          "notes-page-scroll min-h-0 flex-1 overflow-y-auto px-5 py-10 sm:px-6 lg:px-8",
          hasTableBlock
            ? "overflow-x-auto"
            : "overflow-x-hidden",
        ].join(" ")}
      >
        <div
          className={[
            "mx-auto w-full",
            hasTableBlock
              ? "min-w-max max-w-none"
              : "max-w-[720px]",
          ].join(" ")}
        >
          {showTemplateStarterActions ? (
            <div className="relative mb-8 overflow-visible">
              <div className="mb-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-black/35">
                Actions
              </div>

              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() =>
                    setTemplateActionOpen((current) =>
                      current === "library" ? null : "library",
                    )
                  }
                  className="flex h-9 w-full items-center gap-2 rounded-[7px] px-1.5 text-[15px] font-medium text-[#202020] transition hover:bg-black/[0.035]"
                >
                  <span className="grid h-6 w-6 place-items-center rounded-[6px] border border-black/[0.08] bg-white text-black/45">
                    <FileText size={14} />
                  </span>
                  View all templates
                </button>

                <button
                  type="button"
                  onClick={createBlankTemplate}
                  className="flex h-9 w-full items-center gap-2 rounded-[7px] px-1.5 text-[15px] font-medium text-[#202020] transition hover:bg-black/[0.035]"
                >
                  <span className="grid h-6 w-6 place-items-center rounded-[6px] border border-black/[0.08] bg-white text-black/45">
                    <Plus size={14} />
                  </span>
                  Create new template
                </button>

                {showTemplateLibrary ? (
                  <div className="absolute left-0 top-[80px] z-[999] w-[390px] overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0_12px_36px_rgba(24,25,37,0.12),0_1px_2px_rgba(24,25,37,0.06)]">
                    <div className="border-b border-black/[0.06] px-2 py-2">
                      <div className="relative">
                        <Search
                          size={14}
                          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-black/30"
                        />
                        <input
                          autoFocus
                          value={templateSearchQuery}
                          onChange={(event) =>
                            setTemplateSearchQuery(event.target.value)
                          }
                          placeholder="Search templates..."
                          className="h-8 w-full border-0 bg-transparent pl-7 pr-2 text-[14px] font-medium tracking-[-0.01em] text-[#202020] outline-none placeholder:text-black/30"
                        />
                      </div>
                    </div>

                    <div className="max-h-[300px] overflow-y-auto p-1.5">
                      {filteredTemplates.map((template) => {
                        const templateIndex = BANTICO_TEMPLATES.findIndex(
                          (item) => item.id === template.id,
                        );
                        const templateColor = getTemplateTagColor(
                          templateIndex >= 0 ? templateIndex : 0,
                        );

                        return (
                          <button
                            key={template.id}
                            type="button"
                            onClick={() => applyBanticoTemplate(template.id)}
                            className="flex w-full items-start gap-2.5 rounded-[8px] px-2 py-2 text-left transition hover:bg-black/[0.035]"
                          >
                            <span
                              className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-[7px] text-[#3D3935]"
                              style={{ backgroundColor: templateColor }}
                            >
                              {getTemplateIcon(template)}
                            </span>

                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[14px] font-medium tracking-[-0.01em] text-[#202020]">
                                {template.title}
                              </span>
                              <span className="mt-0.5 block truncate text-[12px] font-medium text-black/42">
                                {template.description}
                              </span>
                            </span>
                          </button>
                        );
                      })}

                      {filteredTemplates.length === 0 ? (
                        <div className="flex h-20 items-center justify-center text-[13px] font-medium text-black/35">
                          No templates found
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="space-y-1">
            {blocks.map((block) => renderBlock(block))}
          </div>

          <button
            type="button"
            onClick={(event) => openContextMenu(event, null)}
            className="mt-3 flex h-8 items-center gap-2 rounded-[8px] px-2 text-[14px] font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-a1)] hover:text-[var(--fg-4)]"
          >
            <Plus size={15} strokeWidth={2.2} />
            Add block
          </button>
        </div>
      </main>

      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={handleImageFileChange}
      />

      {showTablePasteModal ? (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/10 px-4 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeTablePasteModal();
          }}
        >
          <div className="w-full max-w-[720px] overflow-hidden rounded-[22px] border border-black/[0.06] bg-white shadow-[0_22px_70px_rgba(0,0,0,0.16)]">
            <div className="border-b border-[#f1f1f1] px-5 py-4">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--fg-2)]">
                    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-[#f5f2ff] text-[#4f3bf4]">
                      <Table2 size={15} strokeWidth={2} />
                    </span>
                    Table block
                  </div>
                  <h2 className="mt-2 text-[18px] font-semibold tracking-[-0.03em] text-[var(--fg-4)]">
                    Paste a markdown table
                  </h2>
                  <p className="mt-1 max-w-[560px] text-[13px] font-medium leading-5 text-[var(--fg-2)]">
                    Paste a table from ChatGPT, Markdown, or your notes. Bantico will turn it into a clean spreadsheet-style block.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={closeTablePasteModal}
                  className="flex h-8 w-8 items-center justify-center rounded-full text-[var(--fg-2)] transition-colors hover:bg-[#f5f5f5] hover:text-[var(--fg-4)]"
                  aria-label="Close table modal"
                >
                  <Plus className="h-4 w-4 rotate-45" strokeWidth={2.2} />
                </button>
              </div>
            </div>

            <div className="px-5 py-4">
              <textarea
                value={tablePasteValue}
                onChange={(event) => {
                  setTablePasteValue(event.target.value);
                  setTablePasteError("");
                }}
                placeholder={`| Users | Monthly Revenue | Gross Profit |\n| ----: | --------------: | -----------: |\n| 10 | $990 | $640 |`}
                className="min-h-[260px] w-full resize-none rounded-[16px] border border-black/[0.08] bg-[#fafafa] p-3.5 font-mono text-[12px] leading-5 text-[#181925] outline-none transition focus:border-black/[0.14] focus:bg-white focus:shadow-[0_0_0_3px_rgba(79,59,244,0.08)]"
                autoFocus
              />

              {tablePasteError ? (
                <div className="mt-2 rounded-[12px] bg-[#fff2f0] px-3 py-2 text-[12px] font-semibold text-[#b42318]">
                  {tablePasteError}
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#f1f1f1] px-5 py-4">
              <button
                type="button"
                onClick={() => {
                  setTablePasteValue("| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value | Value | Value |");
                  setTablePasteError("");
                }}
                className="rounded-full px-3 py-2 text-[13px] font-semibold text-[var(--fg-2)] transition-colors hover:bg-[#f5f5f5] hover:text-[var(--fg-4)]"
              >
                Add example
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeTablePasteModal}
                  className="rounded-full px-4 py-2 text-[13px] font-semibold text-[var(--fg-3)] transition-colors hover:bg-[#f5f5f5]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={savePastedTable}
                  className="rounded-full bg-[#181925] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_1px_1px_rgba(0,0,0,0.10)] transition-transform active:scale-[0.99]"
                >
                  Create table
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {showRelationModal ? (
        <div className="fixed inset-0 z-[140] flex items-center justify-center bg-black/20 px-4 backdrop-blur-[2px]">
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-[520px] overflow-hidden rounded-[20px] bg-white shadow-[0_24px_80px_rgba(0,0,0,0.18),0_0_0_1px_rgba(0,0,0,0.08)]"
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#f1f1f1] px-5 py-4">
              <div className="min-w-0">
                <h2 className="text-[16px] font-semibold tracking-[-0.02em] text-[#191919]">
                  Related person or company
                </h2>
                <p className="mt-1 text-[13px] font-medium leading-5 text-[var(--fg-2)]">
                  The selected Reddit person is used as the record. You can optionally add a company separately.
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowRelationModal(false)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-black/35 transition-colors hover:bg-[#f5f5f5] hover:text-black/70"
                aria-label="Close related client modal"
              >
                ×
              </button>
            </div>

            <div className="space-y-4 px-5 py-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block min-w-0">
                  <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg-3)]">
                    <UserRound size={13} strokeWidth={2} />
                    Related to
                  </span>
                  <input
                    value={relationDraft.relatedTo}
                    onChange={(event) =>
                      setRelationDraft((prev) => ({
                        ...prev,
                        relatedTo: event.target.value,
                      }))
                    }
                    placeholder="Client or person name"
                    className="h-10 w-full rounded-[12px] border border-black/[0.08] bg-[#fafafa] px-3 text-[14px] font-medium text-[var(--fg-4)] outline-none transition focus:border-black/[0.14] focus:bg-white focus:shadow-[0_0_0_3px_rgba(79,59,244,0.08)]"
                  />
                </label>

                <label className="block min-w-0">
                  <span className="mb-1.5 flex items-center gap-1.5 text-[12px] font-semibold text-[var(--fg-3)]">
                    <Building2 size={13} strokeWidth={2} />
                    Company / Client
                  </span>
                  <input
                    value={relationDraft.company}
                    onChange={(event) =>
                      setRelationDraft((prev) => ({
                        ...prev,
                        company: event.target.value,
                      }))
                    }
                    placeholder="Company or client name"
                    className="h-10 w-full rounded-[12px] border border-black/[0.08] bg-[#fafafa] px-3 text-[14px] font-medium text-[var(--fg-4)] outline-none transition focus:border-black/[0.14] focus:bg-white focus:shadow-[0_0_0_3px_rgba(79,59,244,0.08)]"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1.5 block text-[12px] font-semibold text-[var(--fg-3)]">
                  Company domain for logo
                </span>
                <input
                  value={relationDraft.companyDomain}
                  onChange={(event) =>
                    setRelationDraft((prev) => ({
                      ...prev,
                      companyDomain: event.target.value,
                    }))
                  }
                  placeholder="example.com"
                  className="h-10 w-full rounded-[12px] border border-black/[0.08] bg-[#fafafa] px-3 text-[14px] font-medium text-[var(--fg-4)] outline-none transition focus:border-black/[0.14] focus:bg-white focus:shadow-[0_0_0_3px_rgba(79,59,244,0.08)]"
                />
              </label>

            </div>

            <div className="flex items-center justify-between gap-3 border-t border-[#f1f1f1] px-5 py-4">
              <button
                type="button"
                onClick={clearRelation}
                className="rounded-full px-3 py-2 text-[13px] font-semibold text-[var(--fg-2)] transition-colors hover:bg-[#f5f5f5] hover:text-[var(--fg-4)]"
              >
                Clear
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowRelationModal(false)}
                  className="rounded-full px-4 py-2 text-[13px] font-semibold text-[var(--fg-3)] transition-colors hover:bg-[#f5f5f5]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={saveRelationModal}
                  className="rounded-full bg-[#181925] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_1px_1px_rgba(0,0,0,0.10)] transition-transform active:scale-[0.99]"
                >
                  Save relation
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {selectionToolbar.open ? (
        <div
          ref={selectionToolbarRef}
          className="fixed z-[110] flex items-center gap-1 rounded-[12px] bg-[#181925] p-1 shadow-[0_12px_32px_rgba(0,0,0,0.18)]"
          style={{ left: selectionToolbar.x, top: selectionToolbar.y }}
          onPointerDown={(event) => {
            toolbarPointerDownRef.current = true;
            event.preventDefault();
          }}
          onMouseDown={(event) => {
            toolbarPointerDownRef.current = true;
            event.preventDefault();
          }}
        >
          <div className="flex h-7 items-center gap-1 px-1.5 text-[11px] font-semibold text-white/70">
            <Palette size={13} />
            Text
          </div>

          <div className="mx-0.5 h-4 w-px bg-white/10" />

          <button
            type="button"
            title="Normal"
            aria-label="Normal text"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              toolbarPointerDownRef.current = true;
              applyTextFormat("normal");
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            className="flex h-7 items-center justify-center rounded-[8px] px-2 text-[11px] font-medium text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            Normal
          </button>

          <button
            type="button"
            title="Bold"
            aria-label="Bold"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              toolbarPointerDownRef.current = true;
              applyTextFormat("bold");
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[13px] font-bold text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            B
          </button>

          <button
            type="button"
            title="Italic"
            aria-label="Italic"
            onPointerDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
              toolbarPointerDownRef.current = true;
              applyTextFormat("italic");
            }}
            onMouseDown={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            className="flex h-7 w-7 items-center justify-center rounded-[8px] text-[13px] italic text-white/80 transition-colors hover:bg-white/10 hover:text-white"
          >
            I
          </button>

          <div className="mx-0.5 h-4 w-px bg-white/10" />

          <div className="relative">
            <button
              type="button"
              aria-label="Font size"
              aria-expanded={fontSizeMenuOpen}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toolbarPointerDownRef.current = true;
                setFontSizeMenuOpen((open) => !open);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              className="flex h-7 min-w-[66px] items-center justify-between gap-2 rounded-[8px] px-2 text-[11px] font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white"
            >
              <span>{selectedFontSize}px</span>
              <span className="text-[9px] text-white/45">▾</span>
            </button>

            {fontSizeMenuOpen ? (
              <div
                className="absolute left-0 top-[34px] z-[140] max-h-[238px] w-[72px] overflow-y-auto rounded-[10px] border border-white/10 bg-[#181925] p-1 shadow-[0_14px_36px_rgba(0,0,0,0.34)] [scrollbar-color:rgba(255,255,255,0.2)_transparent] [scrollbar-width:thin]"
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  toolbarPointerDownRef.current = true;
                }}
              >
                {FONT_SIZE_OPTIONS.map((size) => (
                  <button
                    key={size}
                    type="button"
                    onPointerDown={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      toolbarPointerDownRef.current = true;
                      applyFontSize(size);
                    }}
                    className={[
                      "flex h-7 w-full items-center rounded-[7px] px-2 text-left text-[11px] font-medium transition-colors",
                      size === selectedFontSize
                        ? "bg-white/12 text-white"
                        : "text-white/75 hover:bg-white/10 hover:text-white",
                    ].join(" ")}
                  >
                    {size}px
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="mx-0.5 h-4 w-px bg-white/10" />

          {TEXT_COLOR_OPTIONS.map((option) => (
            <button
              key={option.hex}
              type="button"
              title={option.label}
              onPointerDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
                toolbarPointerDownRef.current = true;
                applyTextColor(option.hex);
              }}
              onMouseDown={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
              className="flex h-7 w-7 items-center justify-center rounded-[8px] transition-colors hover:bg-white/10"
            >
              <span
                className={[
                  "h-3.5 w-3.5 rounded-full ring-1 ring-white/20",
                  option.swatch,
                ].join(" ")}
              />
            </button>
          ))}
        </div>
      ) : null}

      {contextMenu.open ? (
        <div
          ref={menuRef}
          className="fixed z-[100] w-[240px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_16px_50px_rgba(0,0,0,0.14),0_0_0_1px_rgba(0,0,0,0.07)]"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
            Add
          </div>

          <MenuItem
            icon={<Heading1 size={15} />}
            label="Title"
            hint="Large"
            onClick={() => addBlock("title")}
          />
          <MenuItem
            icon={<AlignLeft size={15} />}
            label="Description"
            hint="Text"
            onClick={() => addBlock("description")}
          />
          <MenuItem
            icon={<List size={15} />}
            label="Bullet points"
            hint="List"
            onClick={() => addBlock("bullet")}
          />
          <MenuItem
            icon={<ListOrdered size={15} />}
            label="Numbered list"
            hint="1, 2, 3"
            onClick={() => addBlock("numbered")}
          />
          <MenuItem
            icon={<Table2 size={15} />}
            label="Table"
            hint="Paste"
            onClick={() => openTablePasteModal(contextMenu.blockId)}
          />
          <MenuItem
            icon={<ImagePlus size={15} />}
            label="Image"
            hint="Upload"
            onClick={() => openImagePicker("insert", contextMenu.blockId)}
          />
          <MenuItem
            icon={<ListTodo size={15} />}
            label="To-do"
            hint="Task"
            onClick={() => addBlock("todo")}
          />
          <MenuItem
            icon={<Minus size={15} />}
            label="Divider"
            onClick={() => addBlock("divider")}
          />

          {activeBlock && activeBlock.type === "image" ? (
            <>
              <div className="my-1 h-px bg-[var(--bg-a2)]" />

              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
                Image layout
              </div>

              <MenuItem
                icon={<AlignLeft size={15} />}
                label="Text on left"
                hint="Side"
                onClick={() => setImageSideText(activeBlock.id, "left")}
              />

              <MenuItem
                icon={<AlignRight size={15} />}
                label="Text on right"
                hint="Side"
                onClick={() => setImageSideText(activeBlock.id, "right")}
              />

              {activeBlock.imageTextEnabled ? (
                <MenuItem
                  icon={<Minus size={15} />}
                  label="Remove side text"
                  onClick={() => removeImageSideText(activeBlock.id)}
                />
              ) : null}
            </>
          ) : null}

          {activeBlock &&
          activeBlock.type !== "divider" &&
          activeBlock.type !== "image" ? (
            <>
              <div className="my-1 h-px bg-[var(--bg-a2)]" />

              <div className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--fg-1)]">
                Block color
              </div>

              <div className="grid grid-cols-2 gap-1">
                {COLOR_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() =>
                      updateBlockColor(activeBlock.id, option.value)
                    }
                    className="flex items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-[12px] font-medium text-[var(--fg-4)] transition-colors hover:bg-[var(--bg-2)]"
                  >
                    <span
                      className={[
                        "h-3.5 w-3.5 shrink-0 rounded-full",
                        option.swatch,
                      ].join(" ")}
                    />
                    <span className="truncate">{option.label}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          {activeBlock ? (
            <>
              <div className="my-1 h-px bg-[var(--bg-a2)]" />

              <MenuItem
                icon={<Trash2 size={15} />}
                label="Delete block"
                destructive
                onClick={() => deleteBlock(activeBlock.id)}
              />
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  </div>

  );
}