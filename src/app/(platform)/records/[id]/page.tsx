"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  arrayUnion,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookmarkPlus,
  Building2,
  Calendar,
  Check,
  ChevronDown,
  Clock3,
  Download,
  Filter,
  ExternalLink,
  EyeOff,
  GripVertical,
  FileText,
  Globe2,
  Mail,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  SlidersHorizontal,
  Star,
  Tag,
  UserRound,
  UsersRound,
  X,
  Zap,
} from "lucide-react";

type OpportunityIntent =
  | "High intent"
  | "Problem aware"
  | "Relevant"
  | "Unscored";

type Stage =
  | "New"
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Qualified"
  | "Call booked"
  | "Customer"
  | "Unqualified";

type Person = {
  id: string;
  redditUsername: string;
  avatarUrl?: string;
  email?: string;
  whoTheyAre: string;
  stage: Stage;
  tags: string[];
  nextStep: string;
  lastInteraction: string;
  lastInteractionAtMs?: number;
  addedAtMs?: number;
  source: string;
  lastMessage: string;
  relationshipSummary?: string;
  aiMessageCount?: number;
  analysisLoading?: boolean;
  analysisError?: string;

  // Exact canonical workspace source IDs. These are carried into the detail
  // route so the detail page never has to guess which Firestore document
  // produced this visible row.
  relationshipDocumentId?: string;
  redditChatId?: string;

  // Opportunity Feed metadata. Relationships added from Opportunity Feed
  // keep this context so the exact same hover card can be rendered here.
  opportunityIntent?: OpportunityIntent;
  opportunityMatchScore?: number | null;
  opportunityReason?: string;
  latestEvidence?: string;
  latestEvidenceUrl?: string;
  evidenceCount?: number;
  trackedSearchNames?: string[];
  subreddit?: string;
  discoveredAtMs?: number;
};

type RelationshipCandidate = Person & {
  origin: "conversation" | "opportunity";
  sourceDocumentId: string;
  trackedSearchId?: string;
  discoveredAtMs?: number;
  contextLabel: string;
};

type ColumnKey =
  | "person"
  | "whoTheyAre"
  | "stage"
  | "tags"
  | "nextStep"
  | "lastInteraction"
  | "addedAt"
  | "source";

type EditableField =
  | "redditUsername"
  | "whoTheyAre"
  | "nextStep"
  | "lastInteraction"
  | "source";

type EditingCell = {
  id: string;
  field: EditableField | "stage" | "tags";
} | null;

type SortDirection = "asc" | "desc";

type ColumnSortState = {
  column: ColumnKey;
  direction: SortDirection;
} | null;

type ColumnMenuState = {
  column: ColumnKey;
  top: number;
  left: number;
} | null;

type AddColumnMenuState = {
  top: number;
  left: number;
} | null;

type PersonHoverCardState = {
  person: Person;
  top: number;
  left: number;
} | null;

type PersonDetailFocus = "notes" | "tasks" | "comments";


type AnalyzeAllRedditProfileItem = {
  username: string;
  status?: "analyzed" | "no_public_evidence" | "failed" | string;
  whoTheyAre?: string;
  personType?: string;
  tags?: unknown;
  industryTags?: unknown;
  confidence?: number;
  cached?: boolean;
  error?: string;
};

type AnalyzeAllRedditPeopleProfilesResponse = {
  success: boolean;
  totalPeopleFound: number;
  processedCount: number;
  analyzedCount: number;
  noPublicEvidenceCount: number;
  failedCount: number;
  truncated: boolean;
  profiles: AnalyzeAllRedditProfileItem[];
};

const ANALYZE_ALL_REDDIT_PROFILES_FUNCTION =
  "redditProfileFunctions-analyzeAllRedditPeopleProfiles";
const PROFILE_ANALYSIS_LIMIT = 250;

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type RelationshipListView = "table" | "pipeline" | "watchlist";

type RelationshipListMeta = {
  id: string;
  name: string;
  view: RelationshipListView;
  type: string;
  recordType: string;
};

function normalizeRelationshipListView(data: DocumentData): RelationshipListView {
  const type = readString(data.type).toLowerCase();
  const recordType = readString(data.recordType).toLowerCase();
  const view = readString(data.view).toLowerCase();

  // `type` / `recordType` are also checked because older list creation code
  // accidentally stored `view: "list"` even when the user selected Pipeline.
  if (
    view === "pipeline" ||
    view === "board" ||
    type === "pipeline" ||
    recordType === "pipeline"
  ) {
    return "pipeline";
  }

  if (
    view === "watchlist" ||
    type === "watchlist" ||
    recordType === "watchlist"
  ) {
    return "watchlist";
  }

  return "table";
}

function getRelationshipListName(data: DocumentData) {
  return (
    readString(data.name) ||
    readString(data.title) ||
    readString(data.listName) ||
    "Untitled list"
  );
}

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceIds(ids: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(ORGANISATION_ID_KEY, ids.organisationId);
    window.sessionStorage.setItem(WORKSPACE_ID_KEY, ids.workspaceId);
    window.localStorage.setItem("banticoOrganisationId", ids.organisationId);
    window.localStorage.setItem("organisationId", ids.organisationId);
    window.localStorage.setItem("bantico:selectedWorkspaceId", ids.workspaceId);
    window.localStorage.setItem("workspaceId", ids.workspaceId);
  } catch {
    // Browser storage must never block the relationship table.
  }
}

function readStoredWorkspaceIds(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft = window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId || cleanStoredId(draft.organisationId);
        workspaceId = workspaceId || cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolveBanticoWorkspaceContext(
  currentUser: User,
): Promise<BanticoWorkspaceContext> {
  const uid = currentUser.uid;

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
      const ids = { organisationId, workspaceId };
      persistWorkspaceIds(ids);
      return ids;
    }
  }

  const stored = readStoredWorkspaceIds();
  if (stored.organisationId && stored.workspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) return stored;
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem("bantico:selectedWorkspaceId") ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;
    const currentWorkspaceId = cleanStoredId(
      organisationData.currentWorkspaceId,
    );

    for (const workspaceId of Array.from(
      new Set([selectedWorkspaceHint, currentWorkspaceId].filter(Boolean)),
    )) {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        const ids = { organisationId, workspaceId };
        persistWorkspaceIds(ids);
        return ids;
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(db, "Organisation", organisationId, "WorkSpace"),
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistWorkspaceIds(ids);
      return ids;
    }
  }

  const people = await getDocs(
    firestoreQuery(
      collectionGroup(db, "People"),
      where("uid", "==", uid),
      limit(10),
    ),
  );

  for (const personDocument of people.docs) {
    const data = personDocument.data() as Record<string, unknown>;
    const status = cleanStoredId(data.status).toLowerCase();
    if (status === "disabled" || status === "inactive") continue;

    const organisationId =
      cleanStoredId(data.organisationId) ||
      cleanStoredId(data.organizationId);
    const workspaceId =
      cleanStoredId(data.workspaceId) || cleanStoredId(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const ids = { organisationId, workspaceId };
    persistWorkspaceIds(ids);
    return ids;
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

function getWorkspaceDocumentRef(
  organisationId: string,
  workspaceId: string,
) {
  return doc(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
  );
}

const COLUMN_STORAGE_KEY = "relationships-column-widths:v4";
const COLUMN_ORDER_STORAGE_KEY = "relationships-column-order:v2";
const HIDDEN_COLUMNS_STORAGE_KEY = "relationships-hidden-columns:v1";

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "person",
  "whoTheyAre",
  "stage",
  "tags",
  "nextStep",
  "lastInteraction",
  "addedAt",
  "source",
];

const DEFAULT_HIDDEN_COLUMNS: ColumnKey[] = [];

const COLUMN_LABELS: Record<ColumnKey, string> = {
  person: "Person",
  whoTheyAre: "Who they are",
  stage: "Stage",
  tags: "Tags",
  nextStep: "Next step",
  lastInteraction: "Last interaction",
  addedAt: "Added",
  source: "Source",
};

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  whoTheyAre: 210,
  stage: 180,
  tags: 250,
  nextStep: 255,
  lastInteraction: 190,
  addedAt: 150,
  source: 170,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  whoTheyAre: 170,
  stage: 150,
  tags: 190,
  nextStep: 180,
  lastInteraction: 160,
  addedAt: 130,
  source: 140,
};

const STAGES: Stage[] = [
  "New",
  "Contacted",
  "Replied",
  "Interested",
  "Qualified",
  "Call booked",
  "Customer",
  "Unqualified",
];

const STAGE_RANK: Record<Stage, number> = {
  Unqualified: 0,
  New: 1,
  Contacted: 2,
  Replied: 3,
  Interested: 4,
  Qualified: 5,
  "Call booked": 6,
  Customer: 7,
};

const STAGE_PILL_STYLES: Record<Stage, string> = {
  New: "bg-[#F1F1F3] text-[#66686C]",
  Contacted: "bg-[#DFF4FA] text-[#176C8A]",
  Replied: "bg-[#E2F2FB] text-[#1768AE]",
  Interested: "bg-[#F9EED7] text-[#956A05]",
  Qualified: "bg-[#DDF7E7] text-[#18783A]",
  "Call booked": "bg-[#D8F7F5] text-[#137D82]",
  Customer: "bg-[#D9F7EC] text-[#1A8369]",
  Unqualified: "bg-[#F9E4EA] text-[#A12A56]",
};

const INTENT_PILL_STYLES: Record<OpportunityIntent, string> = {
  "High intent": "bg-[#DDF7E7] text-[#18783A]",
  "Problem aware": "bg-[#F0E7FF] text-[#7142B7]",
  Relevant: "bg-[#E2F2FB] text-[#1768AE]",
  Unscored: "bg-[#F1F1F3] text-[#66686C]",
};

const TAG_PILL_STYLES = [
  "bg-[#F0E7FF] text-[#7142B7]", // Purple
  "bg-[#F8E4F1] text-[#A12D71]", // Pink
  "bg-[#F9E4EA] text-[#A12A56]", // Cherry
  "bg-[#F9E8E4] text-[#A33B2E]", // Red
  "bg-[#FAE9DF] text-[#A74519]", // Vermilion
  "bg-[#F9EAD9] text-[#A25B08]", // Orange
  "bg-[#F9EED7] text-[#956A05]", // Amber
  "bg-[#F8F1C7] text-[#7E7200]", // Yellow
  "bg-[#EAF5D5] text-[#5D7D08]", // Lime
  "bg-[#DDF5D9] text-[#258438]", // Shamrock
  "bg-[#DDF7E7] text-[#18783A]", // Green
  "bg-[#D7F5EC] text-[#187B69]", // Teal
  "bg-[#D9F7EC] text-[#1A8369]", // Mint
  "bg-[#D8F7F5] text-[#137D82]", // Turquoise
  "bg-[#DFF4FA] text-[#176C8A]", // Sky
  "bg-[#E2F2FB] text-[#1768AE]", // Blue
  "bg-[#E5F0FB] text-[#2F65AE]", // Indigo
  "bg-[#E6EEF9] text-[#355EAD]", // Sapphire
  "bg-[#ECE9FC] text-[#6650B8]", // Violet
  "bg-[#EFEBFA] text-[#674BB0]", // Grape
] as const;

const NEUTRAL_TAG_PILL_STYLE =
  "bg-[#F1F1F3] text-[#66686C]";

const INITIAL_PEOPLE: Person[] = [];
const PEOPLE_SESSION_CACHE_PREFIX = "bantico:relationship-list-people:v1:";

function loadCachedPeople(
  userId?: string | null,
  listId?: string | null,
): Person[] {
  if (!userId || !listId || typeof window === "undefined") return [];

  try {
    const raw = window.sessionStorage.getItem(
      `${PEOPLE_SESSION_CACHE_PREFIX}${userId}:${listId}`,
    );
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter(
        (item): item is Person =>
          Boolean(
            item &&
              typeof item === "object" &&
              typeof item.id === "string" &&
              typeof item.redditUsername === "string",
          ),
      )
      .map((person) => ({
        ...person,
        tags: Array.isArray(person.tags)
          ? person.tags.filter((tag): tag is string => typeof tag === "string")
          : [],
        lastInteractionAtMs:
          typeof person.lastInteractionAtMs === "number" &&
          Number.isFinite(person.lastInteractionAtMs)
            ? person.lastInteractionAtMs
            : 0,
        addedAtMs:
          typeof person.addedAtMs === "number" &&
          Number.isFinite(person.addedAtMs)
            ? person.addedAtMs
            : 0,
      }));
  } catch {
    return [];
  }
}

function saveCachedPeople(
  userId: string,
  listId: string,
  people: Person[],
) {
  if (!userId || !listId || typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      `${PEOPLE_SESSION_CACHE_PREFIX}${userId}:${listId}`,
      JSON.stringify(people),
    );
  } catch {
    // The live Firestore table still works when browser storage is unavailable.
  }
}


function escapeCsvCell(value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsvFile(fileName: string, rows: unknown[][]) {
  const csv = rows
    .map((row) => row.map((value) => escapeCsvCell(value)).join(","))
    .join("\r\n");
  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8",
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1_000);
}

function detectCsvDelimiter(value: string) {
  const firstNonEmptyLine = value
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((line) => line.trim()) || "";
  const candidates = [",", ";", "\t"] as const;
  let selected: (typeof candidates)[number] = ",";
  let highestCount = -1;

  for (const candidate of candidates) {
    let count = 0;
    let insideQuotes = false;

    for (let index = 0; index < firstNonEmptyLine.length; index += 1) {
      const character = firstNonEmptyLine[index];

      if (character === '"') {
        if (insideQuotes && firstNonEmptyLine[index + 1] === '"') {
          index += 1;
        } else {
          insideQuotes = !insideQuotes;
        }
      } else if (!insideQuotes && character === candidate) {
        count += 1;
      }
    }

    if (count > highestCount) {
      highestCount = count;
      selected = candidate;
    }
  }

  return selected;
}

function parseCsv(value: string) {
  const input = value.replace(/^\uFEFF/, "");
  const delimiter = detectCsvDelimiter(input);
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let insideQuotes = false;

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];

    if (character === '"') {
      if (insideQuotes && input[index + 1] === '"') {
        field += '"';
        index += 1;
      } else {
        insideQuotes = !insideQuotes;
      }
      continue;
    }

    if (!insideQuotes && character === delimiter) {
      row.push(field.trim());
      field = "";
      continue;
    }

    if (!insideQuotes && (character === "\n" || character === "\r")) {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      row.push(field.trim());
      field = "";

      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      continue;
    }

    field += character;
  }

  row.push(field.trim());
  if (row.some((cell) => cell.trim())) rows.push(row);

  return rows;
}

function normalizeCsvHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\uFEFF/, "")
    .replace(/[^a-z0-9]+/g, "");
}

function readCsvField(
  row: string[],
  headerIndexes: ReadonlyMap<string, number>,
  aliases: string[],
) {
  for (const alias of aliases) {
    const index = headerIndexes.get(normalizeCsvHeader(alias));
    if (index !== undefined) return row[index]?.trim() || "";
  }

  return "";
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function normalizeOpportunityIntent(value: unknown): OpportunityIntent {
  const normalized = readString(value).toLowerCase();

  if (normalized === "high intent" || normalized === "high_intent") {
    return "High intent";
  }

  if (normalized === "problem aware" || normalized === "problem_aware") {
    return "Problem aware";
  }

  if (normalized === "relevant") return "Relevant";
  return "Unscored";
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(value.map((item) => readString(item)).filter(Boolean)),
  );
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^u\//i, "").trim();
}


function normalizeIdentityValue(value: unknown) {
  return readString(value).replace(/\s+/g, " ");
}

function isPlaceholderWhoTheyAre(value: unknown) {
  const normalized = normalizeIdentityValue(value).toLowerCase();

  return (
    !normalized ||
    normalized === "—" ||
    normalized === "unknown" ||
    normalized === "unknown reddit user" ||
    normalized === "reddit user" ||
    normalized.startsWith("reddit user ") ||
    normalized === "not identified yet" ||
    normalized === "profile not analyzed yet" ||
    normalized === "analyzing profile..." ||
    normalized === "analyzing profile…" ||
    normalized === "no public role found"
  );
}

function toShortRoleLabel(value: unknown) {
  const identity = normalizeIdentityValue(value);
  const text = identity.toLowerCase();

  if (isPlaceholderWhoTheyAre(identity)) return "—";

  if (/potential customer|prospect|interested buyer|evaluating (?:the )?(?:offer|product|service)|asking about pricing|asking for pricing/.test(text)) return "Potential customer";
  if (/beta tester|early tester|agreed to test|wants to test/.test(text)) return "Beta tester";
  if (/research contact|research participant|user interview|giving feedback/.test(text)) return "Research contact";
  if (/potential partner|partnership|collaborator|collaboration/.test(text)) return "Potential partner";
  if (/community member/.test(text)) return "Community member";
  if (/agency|studio|growth shop|marketing shop/.test(text)) return "Agency owner";
  if (/founder|co[- ]?founder|startup|saas|building|builder|bootstrapped/.test(text)) return "Founder";
  if (/business owner|small business|ecommerce|e-commerce|shopify|store owner/.test(text)) return "Business owner";
  if (/developer|engineer|programmer|software|full[- ]?stack|frontend|backend/.test(text)) return "Developer";
  if (/designer|ux|ui|product design|graphic/.test(text)) return "Designer";
  if (/freelancer|independent consultant|contractor/.test(text)) return "Freelancer";
  if (/marketer|marketing|growth|seo|content strategist/.test(text)) return "Marketer";
  if (/investor|angel|vc|venture capitalist/.test(text)) return "Investor";
  if (/sales|sdr|bdr|account executive|business development/.test(text)) return "Sales";
  if (/recruiter|talent|hiring manager/.test(text)) return "Recruiter";
  if (/product manager|product lead|head of product/.test(text)) return "Product manager";
  if (/consultant|advisor/.test(text)) return "Consultant";
  if (/creator|youtube|tiktok|newsletter|community/.test(text)) return "Creator";
  if (/student|studying|university|college/.test(text)) return "Student";

  return "—";
}

function resolveWhoTheyAreDisplay(value: unknown, _loading = false) {
  const identity = normalizeIdentityValue(value);
  const normalized = identity.toLowerCase();

  if (normalized === "profile unavailable") {
    return "Profile unavailable";
  }

  // Historical failed/unfinished runs should not look like a permanent error.
  // Only a failure from the current explicit enrichment attempt is rendered as
  // "Analysis unavailable" by the row UI below.
  if (
    normalized === "analysis unavailable" ||
    normalized === "not enriched"
  ) {
    return "Not enriched";
  }

  return toShortRoleLabel(value);
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") return "";

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }
      current = (current as Record<string, unknown>)[key];
    }

    const result = readString(current);
    if (result) return result;
  }

  return "";
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";
  if (cleaned.startsWith("//")) return `https:${cleaned}`;
  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }
  return cleaned;
}

function extractStoredAvatarUrl(data: DocumentData) {
  const avatar = readNestedString(data, [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participantIcon"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["participant_image_url"],
    ["participant_profile_picture"],
    ["avatar"],
    ["avatarUrl"],
    ["avatar_url"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["iconImg"],
    ["icon_img"],
    ["snoovatarImg"],
    ["snoovatar_img"],
    ["participant", "picture"],
    ["participant", "pictureUrl"],
    ["participant", "picture_url"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "avatar_url"],
    ["participant", "image"],
    ["participant", "imageUrl"],
    ["participant", "photo"],
    ["participant", "profilePicture"],
    ["participant", "iconImg"],
    ["participant", "icon_img"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["user", "profilePicture"],
    ["user", "iconImg"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
    ["profile", "iconImg"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;
  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function readMessageText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  return (
    readString(record.message) ||
    readString(record.text) ||
    readString(record.body) ||
    readString(record.content)
  );
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
    };
    if (typeof timestamp.toMillis === "function") return timestamp.toMillis();
    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }
  return 0;
}

function formatRelativeTime(timestamp: number, now = Date.now()) {
  if (!timestamp || !Number.isFinite(timestamp) || timestamp <= 0) return "—";
  const difference = Math.max(0, now - timestamp);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function readRealInteractionTimestamp(data: DocumentData) {
  const lastMessageRecord =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;
  const messageRecord =
    data.message && typeof data.message === "object"
      ? (data.message as Record<string, unknown>)
      : undefined;

  // Only fields that explicitly represent a real message, comment, reply,
  // mention, or interaction belong here. CRM created/updated/synced dates must
  // never be used as a last-interaction fallback.
  return (
    toMillis(data.lastInteractionAt) ||
    toMillis(data.lastInteractionAtMs) ||
    toMillis(data.lastActivityAt) ||
    toMillis(data.lastActivityAtMs) ||
    toMillis(data.lastMessageAt) ||
    toMillis(data.lastMessageTimestamp) ||
    toMillis(data.latestMessageAt) ||
    toMillis(data.latestMessageTimestamp) ||
    toMillis(data.lastCommentAt) ||
    toMillis(data.lastReplyAt) ||
    toMillis(data.lastMentionAt) ||
    toMillis(lastMessageRecord?.createdAt) ||
    toMillis(lastMessageRecord?.sentAt) ||
    toMillis(lastMessageRecord?.timestamp) ||
    toMillis(lastMessageRecord?.messageCreatedAt) ||
    toMillis(lastMessageRecord?.zernioCreatedAt) ||
    toMillis(lastMessageRecord?.createdUtc) ||
    toMillis(lastMessageRecord?.created_utc) ||
    toMillis(messageRecord?.createdAt) ||
    toMillis(messageRecord?.sentAt) ||
    toMillis(messageRecord?.timestamp) ||
    toMillis(messageRecord?.messageCreatedAt) ||
    toMillis(messageRecord?.zernioCreatedAt) ||
    toMillis(messageRecord?.createdUtc) ||
    toMillis(messageRecord?.created_utc)
  );
}

function getLastInteractionDisplay(person: Person, now = Date.now()) {
  const timestamp = Number(person.lastInteractionAtMs || 0);
  if (timestamp > 0) return formatRelativeTime(timestamp, now);
  return "No interaction";
}

function getAddedDisplay(person: Person, now = Date.now()) {
  const timestamp = Number(person.addedAtMs || 0);
  if (timestamp > 0) return formatRelativeTime(timestamp, now);
  return "—";
}

function readRelationshipAddedTimestamp(
  data: DocumentData,
  includeConversationCreatedAt = false,
) {
  const explicitlyAddedAt =
    toMillis(data.addedAt) ||
    toMillis(data.addedAtMs) ||
    toMillis(data.relationshipAddedAt) ||
    toMillis(data.addedToRelationshipsAt) ||
    toMillis(data.savedAt) ||
    toMillis(data.savedAtMs) ||
    toMillis(data.relationshipCreatedAt) ||
    toMillis(data.importedAt);

  if (explicitlyAddedAt > 0) return explicitlyAddedAt;

  // Older chat rows were placed in All relationships when their chat document
  // was first created. Use that stable creation/first-seen time as the legacy
  // list-entry timestamp. Never use updatedAt, syncedAt, or AI analysis dates.
  if (includeConversationCreatedAt) {
    return (
      toMillis(data.firstSeenAt) ||
      toMillis(data.firstSeenAtMs) ||
      toMillis(data.conversationCreatedAt) ||
      toMillis(data.threadCreatedAt) ||
      toMillis(data.createdAt) ||
      toMillis(data.createdAtMs) ||
      toMillis(data.zernioCreatedAt) ||
      toMillis(data.createdUtc) ||
      toMillis(data.created_utc)
    );
  }

  // A document in users/{uid}/relationships is itself the saved relationship.
  // Its creation time is therefore a valid Added fallback for older records.
  return toMillis(data.createdAt) || toMillis(data.createdAtMs);
}

function isOutgoingDirection(value: string) {
  return /outgoing|outbound|sent|self/i.test(value);
}

function normalizeStage(value: unknown): Stage | undefined {
  const stored = readString(value).toLowerCase();

  const aliases: Record<string, Stage> = {
    new: "New",
    saved: "New",
    contacted: "Contacted",
    replied: "Replied",
    response: "Replied",
    "interested prospect": "Interested",
    interested: "Interested",
    "qualified lead": "Qualified",
    qualified: "Qualified",
    "call booked": "Call booked",
    "meeting booked": "Call booked",
    client: "Customer",
    customer: "Customer",
    unqualified: "Unqualified",
  };

  return aliases[stored];
}

function readTags(data: DocumentData) {
  const candidates = [
    data.tags,
    data.industryTags,
    data.profileAnalysis?.tags,
    data.aiProfileAnalysis?.analysis?.tags,
    data.aiRelationshipAnalysis?.analysis?.tags,
    data.relationshipTags,
    data.labels,
    data.contactTags,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      const tags = candidate
        .map((value) => readString(value))
        .filter(Boolean);
      if (tags.length) return Array.from(new Set(tags));
    }

    const value = readString(candidate);
    if (value) {
      return Array.from(
        new Set(
          value
            .split(/[,|]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      );
    }
  }

  return [];
}

function normalizeAiTags(...values: unknown[]) {
  for (const value of values) {
    if (Array.isArray(value)) {
      return Array.from(
        new Set(
          value
            .map((item) => readString(item))
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ).slice(0, 3);
    }

    const text = readString(value);
    if (text) {
      return Array.from(
        new Set(
          text
            .split(/[,|]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      ).slice(0, 3);
    }
  }

  return [];
}

type StoredProfileAnalysis = {
  role?: string;
  tags: string[];
};

function deriveWhoTheyAre(
  data: DocumentData,
  _message = "",
  _outgoing = false,
) {
  const analyzed = readNestedString(data, [
    ["aiRelationshipAnalysis", "analysis", "whoTheyAre"],
    ["aiRelationshipAnalysis", "whoTheyAre"],
    ["relationshipAnalysis", "whoTheyAre"],
    ["profileAnalysis", "whoTheyAre"],
    ["aiProfile", "whoTheyAre"],
    ["aiProfileSummary", "whoTheyAre"],
    ["whoTheyAre"],
    ["who_they_are"],
    ["personType"],
    ["person_type"],
    ["contactType"],
    ["contact_type"],
    ["persona"],
    ["role"],
    ["jobTitle"],
    ["job_title"],
    ["occupation"],
    ["participantRole"],
    ["participantJobTitle"],
    ["participant", "role"],
    ["participant", "jobTitle"],
    ["participant", "job_title"],
    ["contact", "role"],
    ["contact", "jobTitle"],
    ["person", "role"],
    ["person", "jobTitle"],
    ["profile", "role"],
    ["profile", "jobTitle"],
    ["user", "role"],
    ["user", "jobTitle"],
    ["capturedDetails", "role"],
    ["capturedDetails", "jobTitle"],
    ["leadDetails", "role"],
    ["leadDetails", "jobTitle"],
    ["details", "role"],
    ["details", "jobTitle"],
  ]);

  return resolveWhoTheyAreDisplay(analyzed);
}

function inferStageFromIncomingMessage(message: string): Stage {
  const text = message.toLowerCase();

  if (
    /not interested|no thanks|not a fit|please stop|do not contact|remove me/.test(
      text,
    )
  ) {
    return "Unqualified";
  }

  if (
    /call booked|meeting booked|meeting scheduled|calendar invite|scheduled (?:a|the) call|booked (?:a|the) call/.test(
      text,
    )
  ) {
    return "Call booked";
  }

  if (
    /ready to move forward|send (?:the )?(?:contract|proposal|invoice)|let'?s do it|budget approved|we want to proceed|i want to proceed/.test(
      text,
    )
  ) {
    return "Qualified";
  }

  if (
    /\binterested\b|tell me more|would love to (?:try|test|see)|can you send|do you have (?:a )?(?:demo|website|link)|what (?:does|do) (?:it|you) cost|pricing|price|deliverables|case stud|examples/.test(
      text,
    )
  ) {
    return "Interested";
  }

  return "Replied";
}

function deriveStage(
  data: DocumentData,
  message: string,
  outgoing: boolean,
): Stage {
  const paymentStatus = readString(data.paymentStatus).toLowerCase();
  const confirmedCustomer =
    data.isCustomer === true ||
    data.customer === true ||
    paymentStatus === "paid" ||
    Boolean(data.customerSince) ||
    Boolean(data.convertedAt);

  if (confirmedCustomer) return "Customer";
  if (!message || message === "No messages yet") return "New";
  if (outgoing) return "Contacted";

  return inferStageFromIncomingMessage(message);
}

function deriveTags(
  data: DocumentData,
  _message: string,
  _outgoing: boolean,
) {
  // Industry/business tags are generated by the backend OpenAI analysis.
  // Do not infer or hard-code tags from the last message in the frontend.
  return readTags(data);
}

function deriveNextStep({
  data,
  stage,
  outgoing,
  lastActivityAt,
}: {
  data: DocumentData;
  stage: Stage;
  outgoing: boolean;
  lastActivityAt: number;
}) {
  const stored =
    readString(data.nextStep) ||
    readString(data.recommendedAction) ||
    readString(data.nextAction);
  if (stored) return stored;

  const ageDays = lastActivityAt
    ? (Date.now() - lastActivityAt) / 86_400_000
    : 0;

  if (stage === "Unqualified") return "No action";
  if (stage === "Customer") return "Maintain relationship";
  if (stage === "Call booked") return "Prepare for the call";

  if (!outgoing) {
    if (stage === "Interested") return "Reply with answers and details";
    if (stage === "Qualified") return "Reply and schedule the next step";
    return "Reply";
  }

  return ageDays >= 3 ? "Follow up" : "Waiting for reply";
}

function isRedditSystemRelationship(person: Person) {
  const username = person.redditUsername.toLowerCase();
  const text = person.lastMessage.toLowerCase();
  return (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]" ||
    /you have been (?:temporarily )?(?:muted|banned)|moderator team|modmail muting/.test(text)
  );
}

function mapConversationDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Person {
  const data = snapshot.data();
  const username = normalizeRedditUsername(
    readString(data.participantName) ||
      readString(data.participantId) ||
      "Unknown Reddit user",
  );
  const storedLastMessage =
    readMessageText(data.lastMessage) ||
    readString(data.preview);
  const normalizedStoredLastMessage = storedLastMessage.toLowerCase();
  const hasStoredInteractionMessage = Boolean(
    storedLastMessage &&
      ![
        "no messages yet",
        "added from discover",
        "found in opportunity feed",
      ].includes(normalizedStoredLastMessage),
  );
  const lastMessage = storedLastMessage || "No messages yet";
  const lastMessageRecord =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;
  const direction =
    readString(lastMessageRecord?.direction) ||
    readString(data.lastMessageDirection) ||
    readString(data.direction);
  const outgoing = isOutgoingDirection(direction);

  // A chat document existing is not itself an interaction. Read only explicit
  // message/comment/reply timestamps. In particular, never fall back to the
  // chat document's createdAt or syncedAt because those are often the time the
  // integration refreshed and made every row incorrectly show "Now".
  const explicitInteractionAt = readRealInteractionTimestamp(data);
  const lastActivityAt =
    hasStoredInteractionMessage || explicitInteractionAt > 0
      ? explicitInteractionAt
      : 0;
  const stage = deriveStage(data, lastMessage, outgoing);

  // Existing chat relationships entered this table when Bantico first stored
  // the chat. Prefer an explicit relationship-added timestamp; for legacy rows,
  // use the stable chat creation/first-seen time. Never use sync/update times.
  const addedAtMs = readRelationshipAddedTimestamp(data, true);

  return {
    id: snapshot.id,
    redditUsername: username,
    avatarUrl: extractStoredAvatarUrl(data),
    whoTheyAre: deriveWhoTheyAre(data, lastMessage, outgoing),
    stage,
    tags: deriveTags(data, lastMessage, outgoing),
    nextStep: deriveNextStep({
      data,
      stage,
      outgoing,
      lastActivityAt,
    }),
    lastInteraction:
      lastActivityAt > 0 ? formatRelativeTime(lastActivityAt) : "No interaction",
    lastInteractionAtMs: lastActivityAt,
    addedAtMs,
    source: "Reddit",
    lastMessage,
    redditChatId: snapshot.id,
  };
}


function mapSavedRelationshipDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Person {
  const data = snapshot.data();
  const username = normalizeRedditUsername(
    readString(data.redditUsername) ||
      readString(data.username) ||
      readString(data.personName) ||
      readString(data.displayName) ||
      "Unknown Reddit user",
  );

  const lastMessageRecord =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;

  const storedLastMessage =
    readMessageText(data.lastMessage) ||
    readString(data.lastMessageText) ||
    readString(data.preview);
  const normalizedStoredLastMessage = storedLastMessage.toLowerCase();
  const hasMeaningfulStoredMessage = Boolean(
    storedLastMessage &&
      ![
        "no messages yet",
        "added from discover",
        "found in opportunity feed",
        "imported from csv",
      ].includes(normalizedStoredLastMessage),
  );
  const relationshipOrigin = readString(data.relationshipOrigin).toLowerCase();
  const hasConversationLink = Boolean(
    readString(data.redditChatId) ||
      readString(data.conversationId) ||
      readString(data.chatId) ||
      relationshipOrigin === "conversation",
  );
  const explicitInteractionAt = readRealInteractionTimestamp(data);

  // Every timestamp accepted by readRealInteractionTimestamp is explicitly an
  // interaction field. It therefore counts even when older documents do not
  // contain a direction, interactionCount, or conversation link.
  // Added/discovered/created/updated timestamps are intentionally excluded.
  const lastActivityAt = explicitInteractionAt;

  const stage =
    normalizeStage(data.stage) ||
    normalizeStage(data.relationshipStage) ||
    "New";

  const lastMessage =
    readMessageText(data.lastMessage) ||
    readString(data.bio) ||
    "Added from Discover";

  const whoTheyAre = deriveWhoTheyAre(data, "", false);
  const addedAtMs = readRelationshipAddedTimestamp(data);

  const email =
    readString(data.email) ||
    readString(data.primaryEmail) ||
    readString(data.contactEmail) ||
    readString(data.workEmail) ||
    readNestedString(data, [
      ["contact", "email"],
      ["person", "email"],
      ["leadDetails", "email"],
      ["capturedDetails", "email"],
    ]);

  const opportunityIntent = normalizeOpportunityIntent(
    data.opportunityIntent ?? data.sourceIntent ?? data.intent,
  );
  const opportunityMatchScore =
    readNumber(data.opportunityMatchScore) ??
    readNumber(data.sourceMatchScore) ??
    readNumber(data.relevanceScore);
  const opportunityReason =
    readString(data.opportunityReason) ||
    readString(data.sourceWhyTheyMatch) ||
    readString(data.relevanceReason);
  const latestEvidence =
    readString(data.latestEvidence) ||
    readString(data.sourceEvidenceTitle);
  const latestEvidenceUrl =
    readString(data.latestEvidenceUrl) ||
    readString(data.sourceEvidenceUrl) ||
    readString(data.evidenceUrl);
  const evidenceCount =
    readNumber(data.evidenceCount) ?? (latestEvidence ? 1 : 0);
  const trackedSearchNames =
    readStringArray(data.trackedSearchNames).length > 0
      ? readStringArray(data.trackedSearchNames)
      : [
          readString(data.trackedSearchName) ||
            readString(data.originTrackedSearchName),
        ].filter(Boolean);
  const subreddit =
    readString(data.subreddit) || readString(data.sourceSubreddit);
  const discoveredAtMs =
    toMillis(data.discoveredAtMs) ||
    toMillis(data.opportunityDiscoveredAt) ||
    toMillis(data.sourceDiscoveredAtMs);

  return {
    id: snapshot.id,
    redditUsername: username,
    avatarUrl: extractStoredAvatarUrl(data),
    email: email || undefined,
    whoTheyAre,
    stage,
    tags: readTags(data),
    nextStep:
      readString(data.nextStep) ||
      readString(data.recommendedAction) ||
      readString(data.nextAction) ||
      "Review relationship",
    lastInteraction:
      lastActivityAt > 0 ? formatRelativeTime(lastActivityAt) : "No interaction",
    lastInteractionAtMs: lastActivityAt,
    addedAtMs,
    source:
      readString(data.platform).toLowerCase() === "reddit"
        ? "Reddit"
        : readString(data.source) || "Reddit",
    lastMessage,
    relationshipDocumentId: snapshot.id,
    opportunityIntent,
    opportunityMatchScore,
    opportunityReason: opportunityReason || undefined,
    latestEvidence: latestEvidence || undefined,
    latestEvidenceUrl: latestEvidenceUrl || undefined,
    evidenceCount,
    trackedSearchNames,
    subreddit: subreddit || undefined,
    discoveredAtMs: discoveredAtMs || undefined,
  };
}

function mergeRelationshipPeople(
  conversationPeople: Person[],
  savedRelationshipPeople: Person[],
) {
  const peopleByUsername = new Map<string, Person>();

  for (const person of savedRelationshipPeople) {
    peopleByUsername.set(person.redditUsername.toLowerCase(), person);
  }

  for (const conversationPerson of conversationPeople) {
    const key = conversationPerson.redditUsername.toLowerCase();
    const savedPerson = peopleByUsername.get(key);

    if (!savedPerson) {
      peopleByUsername.set(key, conversationPerson);
      continue;
    }

    peopleByUsername.set(key, {
      ...savedPerson,
      ...conversationPerson,

      // Keep the actual saved relationship Firestore document id.
      // The Reddit chat document id must not overwrite this or /people/[id]
      // will navigate to a non-existing relationship and return 404.
      id: savedPerson.id,

      relationshipDocumentId:
        savedPerson.relationshipDocumentId ||
        savedPerson.id,

      redditChatId:
        conversationPerson.redditChatId ||
        conversationPerson.id,

      // Keep relationship-owned contact details when chat data is merged in.
      email: savedPerson.email || conversationPerson.email,

      avatarUrl:
        conversationPerson.avatarUrl ||
        savedPerson.avatarUrl,
      whoTheyAre:
        !isPlaceholderWhoTheyAre(conversationPerson.whoTheyAre)
          ? conversationPerson.whoTheyAre
          : savedPerson.whoTheyAre,
      tags: Array.from(
        new Set([
          ...savedPerson.tags,
          ...conversationPerson.tags,
        ]),
      ),
      lastInteractionAtMs: Math.max(
        conversationPerson.lastInteractionAtMs || 0,
        savedPerson.lastInteractionAtMs || 0,
      ),
      lastInteraction:
        conversationPerson.lastInteractionAtMs || savedPerson.lastInteractionAtMs
          ? formatRelativeTime(
              Math.max(
                conversationPerson.lastInteractionAtMs || 0,
                savedPerson.lastInteractionAtMs || 0,
              ),
            )
          : "No interaction",
      addedAtMs:
        savedPerson.addedAtMs ||
        conversationPerson.addedAtMs ||
        0,
      lastMessage:
        conversationPerson.lastMessage ||
        savedPerson.lastMessage,
    });
  }

  // Keep Firestore's stable insertion order here. Sorting this merged array by
  // stage caused every async message-summary update to move complete rows around
  // the table. Explicit user-selected sorting is handled later in the rows memo.
  return [...peopleByUsername.values()].filter(
    (person) => !isRedditSystemRelationship(person),
  );
}


function preserveVisiblePeopleOrder(
  nextPeople: Person[],
  currentPeople: Person[],
) {
  if (currentPeople.length === 0) return nextPeople;

  const nextByUsername = new Map(
    nextPeople.map((person) => [
      normalizeRedditUsername(person.redditUsername).toLowerCase(),
      person,
    ]),
  );
  const seen = new Set<string>();
  const ordered: Person[] = [];

  // Keep every existing person in exactly the same visible position while
  // Firestore, message summaries, and AI profile enrichment update its fields.
  for (const currentPerson of currentPeople) {
    const key = normalizeRedditUsername(
      currentPerson.redditUsername,
    ).toLowerCase();
    const nextPerson = nextByUsername.get(key);

    if (!nextPerson || seen.has(key)) continue;
    ordered.push(nextPerson);
    seen.add(key);
  }

  // Newly discovered/saved people are appended once. They do not cause all
  // existing rows to be rearranged.
  for (const nextPerson of nextPeople) {
    const key = normalizeRedditUsername(
      nextPerson.redditUsername,
    ).toLowerCase();

    if (seen.has(key)) continue;
    ordered.push(nextPerson);
    seen.add(key);
  }

  return ordered;
}


function keepStableProfileRoles(
  nextPeople: Person[],
  currentPeople: Person[],
  roleCache: ReadonlyMap<string, string>,
  tagCache: ReadonlyMap<string, string[]>,
) {
  const currentByUsername = new Map(
    currentPeople.map((person) => [
      normalizeRedditUsername(person.redditUsername).toLowerCase(),
      person,
    ]),
  );

  return nextPeople.map((person) => {
    const username = normalizeRedditUsername(
      person.redditUsername,
    ).toLowerCase();
    const currentRole = currentByUsername.get(username)?.whoTheyAre;
    const cachedRole = roleCache.get(username);

    const stableRole =
      // Prefer the newest Firestore-derived row value first.
      (!isPlaceholderWhoTheyAre(person.whoTheyAre)
        ? person.whoTheyAre
        : "") ||
      cachedRole ||
      (!isPlaceholderWhoTheyAre(currentRole) ? currentRole : "") ||
      "—";

    // Prefer the newest Firestore-derived tags. Cached analyzer output is only
    // a fallback before the live profile/relationship snapshot arrives.
    const stableTags =
      person.tags.length > 0
        ? person.tags
        : tagCache.has(username)
          ? [...(tagCache.get(username) || [])]
          : person.tags;

    if (
      stableRole === person.whoTheyAre &&
      (
        stableTags.length === person.tags.length &&
        stableTags.every((tag, index) => tag === person.tags[index])
      )
    ) {
      return person;
    }

    return {
      ...person,
      whoTheyAre: stableRole,
      tags: stableTags,
    };
  });
}


function arePeopleRowsEqual(first: Person[], second: Person[]) {
  if (first === second) return true;
  if (first.length !== second.length) return false;

  return first.every((person, index) => {
    const other = second[index];
    if (!other) return false;

    return (
      person.id === other.id &&
      person.redditUsername === other.redditUsername &&
      person.avatarUrl === other.avatarUrl &&
      person.email === other.email &&
      person.whoTheyAre === other.whoTheyAre &&
      person.stage === other.stage &&
      (
        person.tags.length === other.tags.length &&
        person.tags.every((tag, tagIndex) => tag === other.tags[tagIndex])
      ) &&
      person.nextStep === other.nextStep &&
      person.lastInteraction === other.lastInteraction &&
      person.lastInteractionAtMs === other.lastInteractionAtMs &&
      person.addedAtMs === other.addedAtMs &&
      person.source === other.source &&
      person.lastMessage === other.lastMessage &&
      person.relationshipSummary === other.relationshipSummary &&
      person.aiMessageCount === other.aiMessageCount &&
      person.analysisLoading === other.analysisLoading &&
      person.analysisError === other.analysisError &&
      person.relationshipDocumentId === other.relationshipDocumentId &&
      person.redditChatId === other.redditChatId &&
      person.opportunityIntent === other.opportunityIntent &&
      person.opportunityMatchScore === other.opportunityMatchScore &&
      person.opportunityReason === other.opportunityReason &&
      person.latestEvidence === other.latestEvidence &&
      person.latestEvidenceUrl === other.latestEvidenceUrl &&
      person.evidenceCount === other.evidenceCount &&
      (person.trackedSearchNames || []).join("\u0000") ===
        (other.trackedSearchNames || []).join("\u0000") &&
      person.subreddit === other.subreddit &&
      person.discoveredAtMs === other.discoveredAtMs
    );
  });
}


type ConversationMessageDirection = "incoming" | "outgoing" | "unknown";

type ConversationMessage = {
  text: string;
  direction: ConversationMessageDirection;
  timestamp: number;
};

type ConversationMessageSummary = {
  messageCount: number;
  incomingCount: number;
  outgoingCount: number;
  hasIncoming: boolean;
  hasOutgoing: boolean;
  latestText: string;
  latestDirection: ConversationMessageDirection;
  earliestAtMs: number;
  latestAtMs: number;
};

function getMessageInteractionTimestamp(data: DocumentData) {
  const nestedMessage =
    data.message && typeof data.message === "object"
      ? (data.message as Record<string, unknown>)
      : undefined;

  return (
    toMillis(data.createdAt) ||
    toMillis(data.sentAt) ||
    toMillis(data.timestamp) ||
    toMillis(data.messageCreatedAt) ||
    toMillis(data.zernioCreatedAt) ||
    toMillis(data.createdUtc) ||
    toMillis(data.created_utc) ||
    toMillis(data.created_at) ||
    toMillis(data.sent_at) ||
    toMillis(data.message_created_at) ||
    toMillis(data.publishedAt) ||
    toMillis(nestedMessage?.createdAt) ||
    toMillis(nestedMessage?.sentAt) ||
    toMillis(nestedMessage?.timestamp) ||
    toMillis(nestedMessage?.messageCreatedAt) ||
    toMillis(nestedMessage?.zernioCreatedAt) ||
    toMillis(nestedMessage?.createdUtc) ||
    toMillis(nestedMessage?.created_utc) ||
    toMillis(nestedMessage?.created_at) ||
    toMillis(nestedMessage?.sent_at)
  );
}

function readMessageDirection(data: DocumentData): ConversationMessageDirection {
  const direction = (
    readString(data.direction) ||
    readString(data.messageDirection) ||
    readString(data.type) ||
    readString(data.senderType) ||
    readString(data.authorType)
  ).toLowerCase();

  if (/outgoing|outbound|sent|self|me|user/.test(direction)) return "outgoing";
  if (/incoming|inbound|received|them|participant|relationship/.test(direction)) {
    return "incoming";
  }

  return "unknown";
}

async function fetchConversationMessageSummary(
  organisationId: string,
  workspaceId: string,
  conversationId: string,
): Promise<ConversationMessageSummary> {
  const workspaceRef = getWorkspaceDocumentRef(organisationId, workspaceId);
  const messagesReference = collection(
    workspaceRef,
    "redditChats",
    conversationId,
    "messages",
  );

  const messagesSnapshot = await getDocs(messagesReference);
  const messages: ConversationMessage[] = messagesSnapshot.docs
    .map((messageSnapshot) => {
      const data = messageSnapshot.data();
      return {
        text:
          readMessageText(data) ||
          readMessageText(data.message) ||
          readString(data.text) ||
          readString(data.body),
        direction: readMessageDirection(data),
        timestamp: getMessageInteractionTimestamp(data),
      };
    })
    .filter((message) => message.text || message.timestamp)
    .sort((first, second) => first.timestamp - second.timestamp);

  const earliest = messages.find((message) => message.timestamp > 0);
  const latest = [...messages]
    .reverse()
    .find((message) => message.timestamp > 0 || message.text);
  const latestDirection: ConversationMessageDirection =
    latest?.direction ?? "unknown";
  const incomingCount = messages.filter(
    (message) => message.direction === "incoming",
  ).length;
  const outgoingCount = messages.filter(
    (message) => message.direction === "outgoing",
  ).length;

  return {
    messageCount: messages.length,
    incomingCount,
    outgoingCount,
    hasIncoming: incomingCount > 0,
    hasOutgoing: outgoingCount > 0,
    latestText: latest?.text || "",
    latestDirection,
    earliestAtMs: earliest?.timestamp || 0,
    latestAtMs: latest?.timestamp || 0,
  };
}

function applyConversationMessageSummary(
  person: Person,
  summary: ConversationMessageSummary,
): Person {
  if (summary.messageCount === 0) return person;

  const ageDays = summary.latestAtMs
    ? (Date.now() - summary.latestAtMs) / 86_400_000
    : 0;
  const latestWasOutgoing = summary.latestDirection === "outgoing";
  const latestWasIncoming = summary.latestDirection === "incoming";
  let stage: Stage = person.stage;
  let nextStep = person.nextStep;

  if (summary.hasIncoming) {
    stage = latestWasIncoming
      ? inferStageFromIncomingMessage(summary.latestText)
      : "Replied";
  } else if (summary.hasOutgoing) {
    stage = "Contacted";
  } else {
    stage = "New";
  }

  if (latestWasIncoming) {
    nextStep =
      stage === "Interested"
        ? "Reply with details"
        : stage === "Qualified"
          ? "Reply and schedule next step"
          : "Reply";
  } else if (latestWasOutgoing) {
    nextStep = ageDays >= 3 ? "Follow up" : "Waiting for reply";
  }

  return {
    ...person,
    stage,
    nextStep,
    lastInteraction:
      summary.latestAtMs > 0
        ? formatRelativeTime(summary.latestAtMs)
        : person.lastInteraction,
    lastInteractionAtMs:
      summary.latestAtMs > 0
        ? summary.latestAtMs
        : person.lastInteractionAtMs,
    addedAtMs:
      person.addedAtMs && person.addedAtMs > 0
        ? person.addedAtMs
        : summary.earliestAtMs || 0,
    lastMessage: summary.latestText || person.lastMessage,
  };
}

function loadColumnWidths(): Record<ColumnKey, number> {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    const value = window.localStorage.getItem(COLUMN_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_WIDTHS;

    return {
      ...DEFAULT_COLUMN_WIDTHS,
      ...(JSON.parse(value) as Partial<Record<ColumnKey, number>>),
    };
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}


function loadColumnOrder(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_COLUMN_ORDER;

  try {
    const value = window.localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_ORDER;

    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return DEFAULT_COLUMN_ORDER;

    const validColumns = parsed.filter(
      (column): column is ColumnKey =>
        typeof column === "string" &&
        DEFAULT_COLUMN_ORDER.includes(column as ColumnKey),
    );
    const uniqueColumns = Array.from(new Set(validColumns));

    return [
      ...uniqueColumns,
      ...DEFAULT_COLUMN_ORDER.filter(
        (column) => !uniqueColumns.includes(column),
      ),
    ];
  } catch {
    return DEFAULT_COLUMN_ORDER;
  }
}

function loadHiddenColumns(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_HIDDEN_COLUMNS;

  try {
    const value = window.localStorage.getItem(HIDDEN_COLUMNS_STORAGE_KEY);
    if (!value) return DEFAULT_HIDDEN_COLUMNS;

    const parsed = JSON.parse(value);
    if (!Array.isArray(parsed)) return DEFAULT_HIDDEN_COLUMNS;

    return Array.from(
      new Set(
        parsed.filter(
          (column): column is ColumnKey =>
            typeof column === "string" &&
            DEFAULT_COLUMN_ORDER.includes(column as ColumnKey) &&
            column !== "person",
        ),
      ),
    );
  } catch {
    return DEFAULT_HIDDEN_COLUMNS;
  }
}

function reorderColumns(
  currentOrder: ColumnKey[],
  draggedColumn: ColumnKey,
  targetColumn: ColumnKey,
  side: "before" | "after",
) {
  const nextOrder = currentOrder.filter(
    (column) => column !== draggedColumn,
  );
  const targetIndex = nextOrder.indexOf(targetColumn);

  if (targetIndex === -1) return currentOrder;

  nextOrder.splice(
    side === "after" ? targetIndex + 1 : targetIndex,
    0,
    draggedColumn,
  );

  return nextOrder;
}

function getColumnIcon(column: ColumnKey) {
  switch (column) {
    case "person":
      return <UserRound className="h-[14px] w-[14px]" />;
    case "whoTheyAre":
      return <UserRound className="h-[14px] w-[14px]" />;
    case "stage":
      return <Zap className="h-[14px] w-[14px]" />;
    case "tags":
      return <Tag className="h-[14px] w-[14px]" />;
    case "nextStep":
      return <Clock3 className="h-[14px] w-[14px]" />;
    case "lastInteraction":
      return <Mail className="h-[14px] w-[14px]" />;
    case "addedAt":
      return <Plus className="h-[14px] w-[14px]" />;
    case "source":
      return <Building2 className="h-[14px] w-[14px]" />;
  }
}

function Checkbox({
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
      aria-checked={indeterminate ? "mixed" : checked}
      onClick={(event) => {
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
        <Check className="h-[10px] w-[10px]" strokeWidth={2.6} />
      )}
    </button>
  );
}

function ToolbarButton({
  children,
  active = false,
  onClick,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-[30px] shrink-0 items-center gap-[6px] border px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors",
        active
          ? "border-[#d8d3ff] bg-[#f7f5ff]"
          : "border-[#e2e3e6] bg-[#FAFAFA] hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function forceRounded(
  node: HTMLElement | null,
  radius = "8px",
) {
  if (!node) return;
  node.style.setProperty("border-radius", radius, "important");
}

function NeutralPersonAvatar({
  username,
  avatarUrl,
  size = 16,
}: {
  username: string;
  avatarUrl?: string;
  size?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const resolvedAvatarUrl =
    avatarUrl && !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(username || "reddit");

  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden bg-[#f0f1f2] text-[#8e9094]"
      style={{ borderRadius: "50%", width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedAvatarUrl}
        alt={`u/${username} avatar`}
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setImageFailed(true)}
      />
    </span>
  );
}

function ResizeHandle({
  column,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const appliedDeltaRef = useRef(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: MouseEvent) => {
      const totalDelta = event.clientX - startXRef.current;
      const incrementalDelta = totalDelta - appliedDeltaRef.current;
      appliedDeltaRef.current = totalDelta;
      onResize(column, incrementalDelta);
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [column, dragging, onResize]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onDoubleClick={() => onReset(column)}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        startXRef.current = event.clientX;
        appliedDeltaRef.current = 0;
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      className="absolute -right-[5px] top-0 z-30 h-full w-[10px] cursor-col-resize"
    >
      <span
        className={[
          "absolute bottom-0 left-[4px] top-0 w-px transition-colors",
          dragging ? "bg-[#8677ff]" : "bg-transparent hover:bg-[#80acff]",
        ].join(" ")}
      />
    </div>
  );
}

function HeaderCell({
  column,
  children,
  isFirst,
  isDragging,
  sortDirection,
  headerRef,
  onPointerDown,
  onOpenMenu,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  children: React.ReactNode;
  isFirst: boolean;
  isDragging: boolean;
  sortDirection?: SortDirection;
  headerRef: (node: HTMLTableCellElement | null) => void;
  onPointerDown: (
    column: ColumnKey,
    event: React.PointerEvent<HTMLTableCellElement>,
  ) => void;
  onOpenMenu: (column: ColumnKey, anchor: HTMLButtonElement) => void;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  return (
    <th
      ref={headerRef}
      data-column-key={column}
      onPointerDown={(event) => onPointerDown(column, event)}
      className={[
        "group/header relative h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d] select-none transition-[opacity,background-color] duration-150",
        isFirst ? "sticky left-0 z-50 shadow-[1px_0_0_#ececef]" : "z-40",
        isDragging ? "bg-[#f4f2ff] opacity-35" : "",
      ].join(" ")}
      style={{
        cursor: isDragging ? "grabbing" : "grab",
        touchAction: "none",
      }}
    >
      <div className="flex min-w-0 items-center gap-[7px]">
        {children}

        {sortDirection === "asc" ? (
          <ArrowUp
            className="h-[13px] w-[13px] shrink-0 text-[#686a6f]"
            strokeWidth={1.8}
          />
        ) : sortDirection === "desc" ? (
          <ArrowDown
            className="h-[13px] w-[13px] shrink-0 text-[#686a6f]"
            strokeWidth={1.8}
          />
        ) : null}

        <GripVertical
          className="ml-auto h-[14px] w-[14px] shrink-0 text-[#92949a] opacity-0 transition-opacity duration-150 group-hover/header:opacity-100"
          strokeWidth={1.8}
        />

        <button
          type="button"
          data-column-menu-trigger="true"
          aria-label={`Open ${COLUMN_LABELS[column]} column menu`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;

            event.preventDefault();
            event.stopPropagation();
            onOpenMenu(column, event.currentTarget);
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();

            if (event.detail === 0) {
              onOpenMenu(column, event.currentTarget);
            }
          }}
          className="relative z-[70] flex h-[24px] w-[24px] shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-[6px] text-[#a2a4a7] hover:bg-black/[0.045] hover:text-[#55575b] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#80acff]"
          style={{ pointerEvents: "auto" }}
        >
          <MoreHorizontal className="pointer-events-none h-[14px] w-[14px]" />
        </button>
      </div>

      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function getTagPillStyle(tag: string) {
  let hash = 0;

  for (const character of tag) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return TAG_PILL_STYLES[hash % TAG_PILL_STYLES.length];
}

function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-full min-w-0 items-center justify-center gap-[4px] truncate px-[7px] text-[11px] font-[500] leading-none outline-none",
        STAGE_PILL_STYLES[stage],
      ].join(" ")}
      style={{ borderRadius: 5 }}
      title={stage}
    >
      <span className="min-w-0 truncate">{stage}</span>
    </span>
  );
}

function TagPill({
  tag,
  neutral = false,
}: {
  tag: string;
  neutral?: boolean;
}) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-none min-w-max shrink-0 items-center justify-center gap-[4px] whitespace-nowrap px-[7px] text-[11px] font-[500] leading-none outline-none",
        neutral ? NEUTRAL_TAG_PILL_STYLE : getTagPillStyle(tag),
      ].join(" ")}
      style={{ borderRadius: 5 }}
      title={tag}
    >
      <span className="whitespace-nowrap">{tag}</span>
    </span>
  );
}

function IntentPill({ intent }: { intent: OpportunityIntent }) {
  return (
    <span
      className={[
        "inline-flex h-[20px] max-w-full min-w-0 items-center justify-center gap-[4px] truncate rounded-[5px] px-[7px] text-[11px] font-[500] leading-none outline-none",
        INTENT_PILL_STYLES[intent],
      ].join(" ")}
      title={intent}
    >
      <span className="min-w-0 truncate">{intent}</span>
    </span>
  );
}

function MatchScoreIndicator({
  score,
  reason,
  showTooltip = true,
}: {
  score: number;
  reason: string;
  showTooltip?: boolean;
}) {
  const normalizedScore = Math.max(0, Math.min(100, Math.round(score)));
  const activeLineCount = Math.max(
    0,
    Math.min(10, Math.floor(normalizedScore / 10)),
  );
  const tooltipReason =
    reason.trim() ||
    "This match is based on how closely the Reddit conversation aligns with your tracked search.";
  const tooltipRows = tooltipReason
    .split(/\n+|\s*[•]\s*|\s*;\s*|\s+[—–]\s+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    <div className="group/match relative inline-flex shrink-0">
      <div
        tabIndex={0}
        aria-label={`Relevance score. ${tooltipReason}`}
        className="inline-flex cursor-help items-center gap-[2px] rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
      >
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={[
              "h-[13px] w-[2px] rounded-full",
              index < activeLineCount ? "bg-[#67C467]" : "bg-[#D9D9DC]",
            ].join(" ")}
          />
        ))}
      </div>

      {showTooltip ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute left-0 top-[calc(100%+7px)] z-[280] w-[300px] translate-y-1 overflow-hidden rounded-[10px] border border-black/[0.08] bg-white text-left opacity-0 shadow-[0_10px_28px_rgba(0,0,0,0.11)] transition-all duration-150 group-hover/match:translate-y-0 group-hover/match:opacity-100 group-focus-within/match:translate-y-0 group-focus-within/match:opacity-100"
        >
          <div className="px-[12px] py-[10px] text-[11px] font-semibold leading-[16px] text-[#303236]">
            Why this may be relevant
          </div>

          <div className="border-t border-black/[0.06]">
            {tooltipRows.map((row, index) => {
              const labelledRow = row.match(/^([^:]{2,34}):\s*(.+)$/);

              return (
                <div
                  key={`${row}-${index}`}
                  className={[
                    "px-[12px] py-[9px]",
                    index > 0 ? "border-t border-black/[0.06]" : "",
                  ].join(" ")}
                >
                  {labelledRow ? (
                    <>
                      <div className="text-[10px] font-semibold uppercase tracking-[0.035em] text-[#8a8c90]">
                        {labelledRow[1]}
                      </div>
                      <div className="mt-[3px] text-[11px] leading-[16px] text-[#56585d]">
                        {labelledRow[2]}
                      </div>
                    </>
                  ) : (
                    <div className="text-[11px] leading-[16px] text-[#56585d]">
                      {row}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function TextEditor({
  value,
  onSave,
  type = "text",
}: {
  value: string;
  onSave: (value: string) => void;
  type?: "text";
}) {
  const [draft, setDraft] = useState(value);

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSave(draft);
        if (event.key === "Escape") onSave(value);
      }}
      className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      style={{ borderRadius: 6 }}
    />
  );
}

function PersonHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenPerson,
  onOpenEvidence,
  onPrepareListMenu,
  onAddToList,
  onAddWatchlist,
  relationshipLists,
  listMembershipIds,
  listMembershipLoading,
  listActionLoadingId,
  isWatchlisted,
}: {
  card: NonNullable<PersonHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenPerson: (person: Person) => void;
  onOpenEvidence: (person: Person) => void;
  onPrepareListMenu: (person: Person) => void | Promise<void>;
  onAddToList: (person: Person, targetListId: string) => void | Promise<void>;
  onAddWatchlist: (person: Person) => void | Promise<void>;
  relationshipLists: RelationshipListMeta[];
  listMembershipIds: Set<string>;
  listMembershipLoading: boolean;
  listActionLoadingId: string | null;
  isWatchlisted: boolean;
}) {
  const { person } = card;
  const [listMenuOpen, setListMenuOpen] = useState(false);

  useEffect(() => {
    setListMenuOpen(false);
  }, [person.id]);
  const searchNames = person.trackedSearchNames || [];
  const intent = person.opportunityIntent || "Unscored";
  const reason =
    person.opportunityReason ||
    person.relationshipSummary ||
    (person.lastMessage &&
    !/^(no messages yet|added from discover|found in opportunity feed)$/i.test(
      person.lastMessage.trim(),
    )
      ? person.lastMessage
      : "") ||
    "Saved relationship.";
  const latestEvidence =
    person.latestEvidence ||
    (person.lastMessage &&
    !/^(no messages yet|added from discover|found in opportunity feed)$/i.test(
      person.lastMessage.trim(),
    )
      ? person.lastMessage
      : "Open Reddit profile");
  const subredditLabel = person.subreddit
    ? `r/${person.subreddit.replace(/^r\//i, "")}`
    : "Reddit";
  const evidenceMeta = [
    subredditLabel,
    person.discoveredAtMs ? formatRelativeTime(person.discoveredAtMs) : "",
  ]
    .filter(Boolean)
    .join(" · ");
  const interactionLabel =
    person.lastInteractionAtMs && person.lastInteractionAtMs > 0
      ? formatRelativeTime(person.lastInteractionAtMs)
      : "No previous interaction recorded";
  const nextAction = person.latestEvidenceUrl
    ? "Reply to this post"
    : person.nextStep || "Review opportunity";

  return (
    <div
      role="dialog"
      aria-label={`${person.redditUsername} opportunity preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[200] w-[356px] bg-transparent text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        filter:
          "drop-shadow(0 10px 26px rgba(28, 40, 64, 0.11)) drop-shadow(0 2px 5px rgba(28, 40, 64, 0.05))",
      }}
    >
      <div
        className="overflow-hidden border border-[#e1e2e5] bg-[#FAFAFA]"
        style={{ borderRadius: 14 }}
      >
        <div className="flex min-h-[62px] items-center gap-[10px] px-[12px] py-[10px]">
          <NeutralPersonAvatar
            username={person.redditUsername}
            avatarUrl={person.avatarUrl}
            size={32}
          />

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onOpenPerson(person)}
              className="block w-full truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              u/{person.redditUsername}
            </button>
            <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
              {searchNames.join(", ") || "Tracked opportunity"}
            </div>
          </div>
        </div>

        <div className="border-y border-[#ececef] bg-[#FAFAFA] px-[12px] py-[9px]">
          <div className="flex flex-wrap items-center gap-[8px]">
            <IntentPill intent={intent} />
            {person.opportunityMatchScore !== null &&
            person.opportunityMatchScore !== undefined ? (
              <MatchScoreIndicator
                score={person.opportunityMatchScore}
                reason={reason}
                showTooltip={false}
              />
            ) : null}
          </div>
          <p className="mt-[8px] line-clamp-3 text-[12px] leading-[18px] text-[#55575b]">
            {reason}
          </p>
        </div>

        <div className="px-[12px] py-[10px]">
          <div className="mb-[5px] text-[10.5px] font-[600] uppercase tracking-[0.035em] text-[#9a9ca0]">
            Latest evidence
          </div>
          <button
            type="button"
            onClick={() => onOpenEvidence(person)}
            className="flex min-h-[30px] w-full items-center gap-[7px] text-left text-[13px] font-[500] text-[#266df0] transition-colors hover:text-[#1d5fd8]"
          >
            <ExternalLink
              className="h-[13px] w-[13px] shrink-0 text-[#77797d]"
              strokeWidth={1.8}
            />
            <span className="min-w-0 flex-1 truncate">{latestEvidence}</span>
          </button>
          <div className="mt-[2px] flex items-center gap-[5px] pl-[20px] text-[11px] leading-[16px] text-[#96989c]">
            <span>{evidenceMeta}</span>
            {(person.evidenceCount || 0) > 1 ? (
              <>
                <span aria-hidden="true">·</span>
                <span>{(person.evidenceCount || 0) - 1} more evidence</span>
              </>
            ) : null}
          </div>
        </div>

        <div className="border-t border-[#ececef] bg-[#fcfcfc] px-[12px] py-[4px]">
          <div className="grid min-h-[38px] grid-cols-[116px_minmax(0,1fr)] items-center gap-[10px]">
            <div className="flex items-center gap-[7px] text-[11.5px] text-[#8a8c90]">
              <Clock3 className="h-[13px] w-[13px] shrink-0" strokeWidth={1.75} />
              <span>Last interaction</span>
            </div>
            <div className="truncate text-[12px] font-[500] text-[#4b4d51]">
              {interactionLabel}
            </div>
          </div>

          <div className="grid min-h-[38px] grid-cols-[116px_minmax(0,1fr)] items-center gap-[10px] border-t border-[#f0f0f1]">
            <div className="flex items-center gap-[7px] text-[11.5px] text-[#8a8c90]">
              <MessageCircle className="h-[13px] w-[13px] shrink-0" strokeWidth={1.75} />
              <span>Next action</span>
            </div>
            <div className="truncate text-[12px] font-[500] text-[#303236]">
              {nextAction}
            </div>
          </div>
        </div>

        <div className="flex h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px]">
          <button
            type="button"
            aria-haspopup="menu"
            aria-expanded={listMenuOpen}
            onClick={() => {
              const nextOpen = !listMenuOpen;
              setListMenuOpen(nextOpen);

              if (nextOpen) {
                void onPrepareListMenu(person);
              }
            }}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500]",
              listMenuOpen
                ? "border-[#cfd1d5] bg-[#f3f3f4] text-[#303236]"
                : "border-[#dfe0e3] bg-[#FAFAFA] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add to list
            <ChevronDown
              className={[
                "h-[12px] w-[12px] transition-transform",
                listMenuOpen ? "rotate-180" : "",
              ].join(" ")}
              strokeWidth={1.8}
            />
          </button>

          <button
            type="button"
            disabled={isWatchlisted}
            onClick={() => {
              if (!isWatchlisted) void onAddWatchlist(person);
            }}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500]",
              isWatchlisted
                ? "cursor-default border-[#dfe0e3] bg-[#f5f5f6] text-[#8a8c90]"
                : "border-[#dfe0e3] bg-[#FAFAFA] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            {isWatchlisted ? (
              <Check className="h-[14px] w-[14px]" strokeWidth={1.9} />
            ) : (
              <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            )}
            {isWatchlisted ? "In watchlist" : "Add to watchlist"}
          </button>
        </div>
      </div>

      {listMenuOpen ? (
        <div
          role="menu"
          aria-label={`Add u/${person.redditUsername} to list`}
          onMouseEnter={onMouseEnter}
          onMouseLeave={onMouseLeave}
          className="absolute left-[10px] top-[calc(100%+4px)] z-[230] w-[260px] overflow-hidden border border-[#dedfe2] bg-[#FAFAFA] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
          style={{ borderRadius: 10 }}
        >
          <div className="border-b border-[#ececef] px-[10px] py-[8px]">
            <div className="text-[11px] font-[600] uppercase tracking-[0.035em] text-[#9a9ca0]">
              Add to list
            </div>
          </div>

          <div className="max-h-[220px] overflow-y-auto p-[5px]">
            {listMembershipLoading ? (
              <div className="px-[9px] py-[12px] text-[12px] text-[#8a8c90]">
                Checking lists…
              </div>
            ) : relationshipLists.length === 0 ? (
              <div className="px-[9px] py-[12px] text-[12px] text-[#8a8c90]">
                No relationship lists yet.
              </div>
            ) : (
              relationshipLists.map((list) => {
                const alreadyAdded = listMembershipIds.has(list.id);
                const adding = listActionLoadingId === list.id;

                return (
                  <button
                    key={list.id}
                    type="button"
                    role="menuitem"
                    disabled={alreadyAdded || adding}
                    onClick={() => {
                      if (!alreadyAdded && !adding) {
                        void onAddToList(person, list.id);
                      }
                    }}
                    className={[
                      "flex min-h-[36px] w-full items-center gap-[8px] px-[8px] text-left",
                      alreadyAdded
                        ? "cursor-default bg-[#f5f5f6]"
                        : "hover:bg-black/[0.04]",
                    ].join(" ")}
                    style={{ borderRadius: 7 }}
                  >
                    <Rows3
                      className="h-[14px] w-[14px] shrink-0 text-[#77797d]"
                      strokeWidth={1.8}
                    />

                    <span className="min-w-0 flex-1 truncate text-[12px] font-[500] text-[#303236]">
                      {list.name}
                    </span>

                    {alreadyAdded ? (
                      <span className="inline-flex shrink-0 items-center gap-[4px] text-[11px] font-[500] text-[#7f8185]">
                        <Check className="h-[12px] w-[12px]" strokeWidth={2} />
                        Added
                      </span>
                    ) : adding ? (
                      <span className="shrink-0 text-[11px] text-[#8a8c90]">
                        Adding…
                      </span>
                    ) : (
                      <Plus
                        className="h-[13px] w-[13px] shrink-0 text-[#8a8c90]"
                        strokeWidth={1.9}
                      />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default function PeoplePage() {
  const router = useRouter();
  const params = useParams<Record<string, string | string[]>>();
  const searchParams = useSearchParams();

  const listId = useMemo(() => {
    const raw = params?.id;
    const value = Array.isArray(raw) ? raw[0] : raw;

    if (!value) return "";

    try {
      return decodeURIComponent(value).trim();
    } catch {
      return String(value).trim();
    }
  }, [params]);

  const requestedListView = useMemo<RelationshipListView | null>(() => {
    const value = (searchParams.get("view") || "").trim().toLowerCase();

    if (value === "pipeline") return "pipeline";
    if (value === "watchlist") return "watchlist";
    if (value === "table" || value === "relationships") return "table";

    return null;
  }, [searchParams]);

  const [listMeta, setListMeta] = useState<RelationshipListMeta | null>(null);
  const [listMetadataLoading, setListMetadataLoading] = useState(true);

  const [people, setPeople] = useState<Person[]>(() =>
    loadCachedPeople(auth.currentUser?.uid, listId),
  );
  const [authenticatedUserId, setAuthenticatedUserId] = useState<string | null>(
    () => auth.currentUser?.uid ?? null,
  );
  const [authReady, setAuthReady] = useState(Boolean(auth.currentUser));
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [workspaceLoadError, setWorkspaceLoadError] = useState("");
  const [relationshipsLoading, setRelationshipsLoading] = useState(true);
  const [bulkProfileAnalysisRunning, setBulkProfileAnalysisRunning] =
    useState(false);
  const [profileAnalysisRunningUsernames, setProfileAnalysisRunningUsernames] =
    useState<Set<string>>(new Set());
  const [profileAnalysisFailedUsernames, setProfileAnalysisFailedUsernames] =
    useState<Set<string>>(new Set());
  const [hydrated, setHydrated] = useState(false);
  const [relativeTimeNow, setRelativeTimeNow] = useState(() => Date.now());
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [stageFilters, setStageFilters] = useState<Stage[]>([]);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [draggingPipelinePersonId, setDraggingPipelinePersonId] =
    useState<string | null>(null);
  const [dragOverPipelineStage, setDragOverPipelineStage] =
    useState<Stage | null>(null);
  const [pipelineMoveError, setPipelineMoveError] = useState("");
  const [openMenu, setOpenMenu] = useState<
    "view" | "filter" | "import" | null
  >(null);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] =
    useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [hiddenColumns, setHiddenColumns] = useState<ColumnKey[]>([]);
  const [sortState, setSortState] = useState<ColumnSortState>(null);
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState>(null);
  const [addColumnMenu, setAddColumnMenu] =
    useState<AddColumnMenuState>(null);
  const [draggingColumn, setDraggingColumn] = useState<ColumnKey | null>(null);
  const [columnDragMoved, setColumnDragMoved] = useState(false);
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [showNewPersonModal, setShowNewPersonModal] = useState(false);
  const [conversationCandidates, setConversationCandidates] = useState<
    RelationshipCandidate[]
  >([]);
  const [opportunityCandidates, setOpportunityCandidates] = useState<
    RelationshipCandidate[]
  >([]);
  const [savedRelationshipUsernames, setSavedRelationshipUsernames] = useState<
    Set<string>
  >(new Set());

  const [relationshipLists, setRelationshipLists] = useState<
    RelationshipListMeta[]
  >([]);
  const [listMenuPerson, setListMenuPerson] = useState<Person | null>(null);
  const [listMenuMembershipIds, setListMenuMembershipIds] = useState<Set<string>>(
    new Set(),
  );
  const [listMenuLoading, setListMenuLoading] = useState(false);
  const [listActionLoadingId, setListActionLoadingId] = useState<string | null>(
    null,
  );
  const [watchlistedUsernames, setWatchlistedUsernames] = useState<Set<string>>(
    new Set(),
  );

  const [relationshipCandidateQuery, setRelationshipCandidateQuery] =
    useState("");
  const [relationshipCandidateSource, setRelationshipCandidateSource] =
    useState<"all" | "conversation" | "opportunity">("all");
  const [selectedRelationshipCandidate, setSelectedRelationshipCandidate] =
    useState<RelationshipCandidate | null>(null);
  const [relationshipCandidatesLoading, setRelationshipCandidatesLoading] =
    useState(false);
  const [relationshipCreating, setRelationshipCreating] = useState(false);
  const [relationshipCandidateError, setRelationshipCandidateError] =
    useState("");
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const headerCellRefs = useRef<
    Partial<Record<ColumnKey, HTMLTableCellElement | null>>
  >({});
  const dragPreviewRef = useRef<HTMLDivElement | null>(null);
  const dropIndicatorRef = useRef<HTMLDivElement | null>(null);
  const dragAnimationFrameRef = useRef<number | null>(null);
  const columnOrderRef = useRef<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const latestPointerRef = useRef({ x: 0, y: 0 });
  const columnDragRef = useRef<{
    column: ColumnKey;
    pointerId: number;
    startX: number;
    startY: number;
    pointerOffsetX: number;
    headerTop: number;
    headerWidth: number;
    moved: boolean;
  } | null>(null);
  const dropTargetRef = useRef<{
    column: ColumnKey;
    side: "before" | "after";
  } | null>(null);
  const [personHoverCard, setPersonHoverCard] =
    useState<PersonHoverCardState>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isAnalyzingProfilesRef = useRef(false);

  // While the bulk profile analyzer is running, Firestore profile snapshots
  // are buffered instead of repainting the full 51-row table for every single
  // profile write. The finished snapshot is committed once at the end.
  const profileRenderingLockedRef = useRef(false);

  const pendingProfileUsernamesRef = useRef<Set<string>>(new Set());
  const cachedPeopleUserRef = useRef<string | null>(
    auth.currentUser?.uid ?? null,
  );
  const latestSnapshotPeopleRef = useRef<Person[]>([]);
  const visiblePeopleRef = useRef<Person[]>(people);
  const analyzedRolesRef = useRef<Map<string, string>>(new Map());
  const analyzedTagsRef = useRef<Map<string, string[]>>(new Map());

  // Read this user's data directly from the existing Firebase Auth session.
  const currentUserId = authenticatedUserId;

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHiddenColumns(loadHiddenColumns());
    setHydrated(true);

    return onAuthStateChanged(auth, (user) => {
      const nextUserId = user?.uid ?? null;

      if (nextUserId && cachedPeopleUserRef.current !== nextUserId) {
        const cachedPeople = loadCachedPeople(nextUserId, listId);

        cachedPeopleUserRef.current = nextUserId;
        visiblePeopleRef.current = cachedPeople;
        latestSnapshotPeopleRef.current = cachedPeople;
        setPeople(cachedPeople);

        // Keep cached rows hidden behind the initial CRM skeleton until the
        // canonical workspace snapshot is coherent. The cache is used only to
        // preserve row ordering, not as a visibly half-loaded table.
        setRelationshipsLoading(true);
      } else if (!nextUserId) {
        cachedPeopleUserRef.current = null;
        setBulkProfileAnalysisRunning(false);
      }

      setAuthenticatedUserId(nextUserId);
      setAuthReady(true);

    });
  }, [listId]);

  useEffect(() => {
    if (!authReady) return;

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setWorkspaceContext(null);
      setWorkspaceLoadError("");
      return;
    }

    let cancelled = false;
    setWorkspaceLoadError("");

    void resolveBanticoWorkspaceContext(currentUser)
      .then((context) => {
        if (cancelled) return;
        setWorkspaceContext(context);
      })
      .catch((error) => {
        if (cancelled) return;

        console.error(
          "All relationships workspace could not be resolved",
          error,
        );
        setWorkspaceContext(null);
        setWorkspaceLoadError(
          error instanceof Error
            ? error.message
            : "Your Bantico workspace could not be loaded.",
        );
        setRelationshipsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, authenticatedUserId]);

  useEffect(() => {
    if (!workspaceContext || !listId) {
      setListMeta(null);
      setListMetadataLoading(Boolean(listId));
      return;
    }

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );
    const listRef = doc(workspaceRef, "Lists", listId);

    setListMetadataLoading(true);

    return onSnapshot(
      listRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setListMeta(null);
          setListMetadataLoading(false);
          setWorkspaceLoadError("This relationship list could not be found.");
          return;
        }

        const data = snapshot.data();
        const storedView = normalizeRelationshipListView(data);
        const resolvedView = requestedListView || storedView;

        setListMeta({
          id: snapshot.id,
          name: getRelationshipListName(data),
          view: resolvedView,
          type: readString(data.type),
          recordType: readString(data.recordType),
        });

        // A newly-created list carries ?view=... from the sidebar. If an older
        // write saved mismatched metadata, repair the Firestore document here.
        if (requestedListView && storedView !== requestedListView) {
          const repairedRecordType =
            requestedListView === "table" ? "relationships" : requestedListView;

          void updateDoc(listRef, {
            type: repairedRecordType,
            recordType: repairedRecordType,
            view: requestedListView,
            updatedAt: serverTimestamp(),
          }).catch((error) => {
            console.error("Relationship list view could not be repaired", error);
          });
        }

        setListMetadataLoading(false);
        setWorkspaceLoadError("");
      },
      (error) => {
        console.error("Relationship list metadata could not be loaded", error);
        setListMeta(null);
        setListMetadataLoading(false);
        setWorkspaceLoadError("This relationship list could not be loaded.");
      },
    );
  }, [
    listId,
    requestedListView,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) {
      setRelationshipLists([]);
      setWatchlistedUsernames(new Set());
      return;
    }

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );

    const listsReference = firestoreQuery(
      collection(workspaceRef, "Lists"),
      limit(100),
    );

    const unsubscribeLists = onSnapshot(
      listsReference,
      (snapshot) => {
        const nextLists: RelationshipListMeta[] = snapshot.docs
          .flatMap((listDocument): RelationshipListMeta[] => {
            const data = listDocument.data();
            const status = readString(data.status).toLowerCase();
            const view = normalizeRelationshipListView(data);

            const inactive =
              data.active === false ||
              data.archived === true ||
              data.deleted === true ||
              status === "inactive" ||
              status === "archived" ||
              status === "deleted";

            if (inactive || view === "watchlist") return [];

            return [
              {
                id: listDocument.id,
                name: getRelationshipListName(data),
                view,
                type: readString(data.type),
                recordType: readString(data.recordType),
              },
            ];
          })
          .sort((first, second) =>
            first.name.localeCompare(second.name, undefined, {
              sensitivity: "base",
            }),
          );

        setRelationshipLists(nextLists);
      },
      (error) => {
        console.error("Relationship lists could not be loaded", error);
        setRelationshipLists([]);
      },
    );

    const unsubscribeWatchlist = onSnapshot(
      collection(workspaceRef, "relationshipWatchlist"),
      (snapshot) => {
        const nextWatchlistedUsernames = new Set<string>();

        for (const watchlistDocument of snapshot.docs) {
          const data = watchlistDocument.data();
          const username = normalizeRedditUsername(
            readString(data.redditUsername) ||
              readString(data.username) ||
              readString(data.displayName),
          ).toLowerCase();

          if (username) nextWatchlistedUsernames.add(username);
        }

        setWatchlistedUsernames(nextWatchlistedUsernames);
      },
      (error) => {
        console.error("Relationship watchlist could not be loaded", error);
        setWatchlistedUsernames(new Set());
      },
    );

    return () => {
      unsubscribeLists();
      unsubscribeWatchlist();
    };
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    const refreshRelativeTimes = () => setRelativeTimeNow(Date.now());
    const intervalId = window.setInterval(refreshRelativeTimes, 30_000);
    const handleVisibilityChange = () => {
      if (!document.hidden) refreshRelativeTimes();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    if (!authReady || authenticatedUserId) return;

    // Never leave the user on an empty data table when the session expired.
    // Send them to login instead of presenting the existing relationships as deleted.
    router.replace("/login");
  }, [authReady, authenticatedUserId, router]);

  useEffect(() => {
    if (!currentUserId || relationshipsLoading) return;
    saveCachedPeople(currentUserId, listId, people);
  }, [currentUserId, listId, people, relationshipsLoading]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext || !listId) {
      if (visiblePeopleRef.current.length === 0 && !workspaceLoadError) {
        setRelationshipsLoading(true);
      }
      return;
    }

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );

    let cancelled = false;
    let chatSnapshotVersion = 0;
    let chatsReady = false;
    let relationshipsReady = false;
    let listMembersReady = false;
    let profilesReady = false;
    let messageSummariesReady = false;
    let initialTablePublished = false;
    let publishTimer: ReturnType<typeof setTimeout> | null = null;
    let initialFallbackTimer: ReturnType<typeof setTimeout> | null = null;

    let conversationPeople: Person[] = [];
    let savedRelationshipPeople: Person[] = [];
    let explicitListMemberIds = new Set<string>();
    let explicitListMemberUsernames = new Set<string>();
    let listMemberStageByRelationshipId = new Map<string, Stage>();
    let listMemberStageByUsername = new Map<string, Stage>();
    let profileAnalysisByUsername = new Map<string, StoredProfileAnalysis>();
    let previousSavedRelationshipUsernames: Set<string> | null = null;

    // CUSTOM LISTS ARE MANUAL AND EMPTY BY DEFAULT.
    // Never inherit All Relationships, chats, cached contacts, or old listIds.
    // Only Lists/{listId}/members may make a person visible on this page.
    visiblePeopleRef.current = [];
    latestSnapshotPeopleRef.current = [];
    setPeople([]);
    setSavedRelationshipUsernames(new Set());
    setRelationshipsLoading(true);

    // CRM-style first paint:
    // keep skeleton rows visible until the initial workspace data is coherent.
    // This prevents chats, saved relationships, message summaries and already
    // stored profile data from appearing in separate visible passes.
    //
    // The long-running OpenAI analysis is NOT included here; unresolved AI
    // cells get their own local skeleton after the table is visible.
    const initialRelationshipSourcesReady = () =>
      chatsReady &&
      relationshipsReady &&
      listMembersReady &&
      profilesReady &&
      messageSummariesReady;

    const getListMemberUsernames = () => {
      const usernames = new Set(explicitListMemberUsernames);

      // STRICT MANUAL MEMBERSHIP:
      // A custom list contains only people explicitly written to
      // Lists/{listId}/members. Relationship.listIds is intentionally ignored.
      for (const person of savedRelationshipPeople) {
        const relationshipIds = [
          person.relationshipDocumentId,
          person.id,
        ].filter(Boolean) as string[];

        const belongsToList = relationshipIds.some((id) =>
          explicitListMemberIds.has(id),
        );

        if (!belongsToList) continue;

        const username = normalizeRedditUsername(
          person.redditUsername,
        ).toLowerCase();

        if (username) usernames.add(username);
      }

      return usernames;
    };

    const syncListMemberUsernames = () => {
      setSavedRelationshipUsernames(getListMemberUsernames());
    };

    const buildCompletePeople = () => {
      const listMemberUsernames = getListMemberUsernames();

      const mergedPeople = mergeRelationshipPeople(
        conversationPeople,
        savedRelationshipPeople,
      ).filter((person) =>
        listMemberUsernames.has(
          normalizeRedditUsername(person.redditUsername).toLowerCase(),
        ),
      );

      return mergedPeople.map((person) => {
        const username = normalizeRedditUsername(
          person.redditUsername,
        ).toLowerCase();
        const storedAnalysis = profileAnalysisByUsername.get(username);

        // Pipeline stage is LIST-SPECIFIC. A relationship can be in several
        // lists and be in a different stage in each one.
        const memberStage =
          listMemberStageByRelationshipId.get(
            person.relationshipDocumentId || person.id,
          ) ||
          listMemberStageByRelationshipId.get(person.id) ||
          listMemberStageByUsername.get(username);

        return {
          ...person,
          ...(memberStage ? { stage: memberStage } : {}),
          ...(storedAnalysis
            ? {
                whoTheyAre: storedAnalysis.role || person.whoTheyAre,
                tags: [...storedAnalysis.tags],
              }
            : {}),
        };
      });
    };

    const commitCompletePeople = ({
      forceVisible = false,
    }: {
      forceVisible?: boolean;
    } = {}) => {
      if (cancelled) return;

      const nextPeople = buildCompletePeople();

      // REALTIME: every Firestore snapshot becomes visible immediately.
      // Do not suppress profile/relationship updates while AI analysis is running.
      latestSnapshotPeopleRef.current = nextPeople;

      setPeople((current) => {
        const orderedPeople = preserveVisiblePeopleOrder(
          nextPeople,
          current,
        );

        // Firestore is the source of truth. Do not let stale in-memory AI caches
        // overwrite a newer snapshot for Who they are, Tags, email, stage, etc.
        if (arePeopleRowsEqual(current, orderedPeople)) {
          visiblePeopleRef.current = current;
          return current;
        }

        visiblePeopleRef.current = orderedPeople;
        return orderedPeople;
      });
    };

    const publishCompletedSnapshot = () => {
      if (
        cancelled ||
        (
          !initialTablePublished &&
          !initialRelationshipSourcesReady()
        )
      ) {
        return;
      }

      // Render the coherent initial workspace snapshot once.
      if (!initialTablePublished) {
        initialTablePublished = true;

        if (initialFallbackTimer) {
          clearTimeout(initialFallbackTimer);
          initialFallbackTimer = null;
        }

        commitCompletePeople({ forceVisible: true });
        setRelationshipsLoading(false);
        return;
      }

      // During a bulk profile scan, dozens of Firestore profile documents can
      // be written one after another. Updating `people` for every write causes
      // the entire React table to repaint and visibly flicker.
      //
      // Buffer the newest complete snapshot but keep the visible table frozen.
      // The analyzer's finally block commits it once when the bulk run ends.
      if (profileRenderingLockedRef.current) {
        latestSnapshotPeopleRef.current =
          buildCompletePeople();
        return;
      }

      // Normal realtime changes outside bulk analysis are still coalesced.
      if (publishTimer) clearTimeout(publishTimer);

      publishTimer = setTimeout(() => {
        publishTimer = null;
        commitCompletePeople();
      }, 180);
    };

    const forceInitialPublishAfterTimeout = () => {
      if (cancelled || initialTablePublished) return;

      // Never leave the page loading forever if an optional enrichment
      // listener stalls, but never reveal only half of the relationship list.
      if (!chatsReady || !relationshipsReady || !listMembersReady) return;

      initialTablePublished = true;
      commitCompletePeople({ forceVisible: true });
      setRelationshipsLoading(false);
    };

    initialFallbackTimer = setTimeout(
      forceInitialPublishAfterTimeout,
      10_000,
    );

    const chatsReference = collection(workspaceRef, "redditChats");

    const savedRelationshipsReference = collection(
      workspaceRef,
      "relationships",
    );

    const listMembersReference = collection(
      workspaceRef,
      "Lists",
      listId,
      "members",
    );

    const redditProfilesReference = collection(workspaceRef, "redditProfiles");

    const unsubscribeChats = onSnapshot(
      chatsReference,
      (snapshot) => {
        const version = ++chatSnapshotVersion;
        chatsReady = true;

        const baseConversationPeople = snapshot.docs
          .map(mapConversationDocument)
          .filter((person) => !isRedditSystemRelationship(person));

        conversationPeople = baseConversationPeople;
        setConversationCandidates(
          baseConversationPeople.map((person) => ({
            ...person,
            origin: "conversation" as const,
            sourceDocumentId: person.id,
            contextLabel: person.lastMessage || "Reddit conversation",
          })),
        );
        messageSummariesReady = baseConversationPeople.length === 0;

        // Show base relationship rows immediately. Their real message times are
        // filled in below without blocking the entire table.
        publishCompletedSnapshot();

        if (messageSummariesReady) return;

        void Promise.all(
          baseConversationPeople.map(async (person) => {
            try {
              const summary = await fetchConversationMessageSummary(
                workspaceContext.organisationId,
                workspaceContext.workspaceId,
                person.id,
              );

              return applyConversationMessageSummary(person, summary);
            } catch (error) {
              console.error(
                `Message history could not be loaded for ${person.redditUsername}`,
                error,
              );
              return person;
            }
          }),
        ).then((peopleWithMessageHistory) => {
          if (cancelled || version !== chatSnapshotVersion) return;

          conversationPeople = peopleWithMessageHistory;
          setConversationCandidates(
            peopleWithMessageHistory.map((person) => ({
              ...person,
              origin: "conversation" as const,
              sourceDocumentId: person.id,
              contextLabel: person.lastMessage || "Reddit conversation",
            })),
          );
          messageSummariesReady = true;
          publishCompletedSnapshot();
        });
      },
      (error) => {
        chatsReady = true;
        messageSummariesReady = true;
        setConversationCandidates([]);
        publishCompletedSnapshot();
        console.error("Reddit relationships could not be loaded", error);
      },
    );

    // Realtime relationship listener: email, stage, next step and relationship
    // analysis fields update the visible row without refresh.
    const unsubscribeSavedRelationships = onSnapshot(
      savedRelationshipsReference,
      (snapshot) => {
        relationshipsReady = true;
        savedRelationshipPeople = snapshot.docs
          .map(mapSavedRelationshipDocument)
          .filter((person) => !isRedditSystemRelationship(person));

        const nextSavedUsernames = new Set(
          savedRelationshipPeople
            .map((person) =>
              normalizeRedditUsername(person.redditUsername).toLowerCase(),
            )
            .filter(Boolean),
        );

        syncListMemberUsernames();

        // Clay-style enrichment behavior: loading or adding a relationship must
        // never spend AI credits automatically. Existing Firestore analysis is
        // displayed as-is until the user explicitly runs the profile enrichment.
        // The backend evidence hash then keeps unchanged results without another
        // OpenAI request.
        previousSavedRelationshipUsernames = nextSavedUsernames;
        publishCompletedSnapshot();
      },
      (error) => {
        relationshipsReady = true;
        previousSavedRelationshipUsernames = new Set();
        syncListMemberUsernames();
        publishCompletedSnapshot();
        console.error("Saved relationships could not be loaded", error);
      },
    );

    const unsubscribeListMembers = onSnapshot(
      listMembersReference,
      (snapshot) => {
        listMembersReady = true;
        explicitListMemberIds = new Set();
        explicitListMemberUsernames = new Set();
        listMemberStageByRelationshipId = new Map();
        listMemberStageByUsername = new Map();

        for (const memberDocument of snapshot.docs) {
          const data = memberDocument.data();

          const relationshipId =
            readString(data.relationshipId) ||
            readString(data.relationshipDocumentId) ||
            readString(data.recordId) ||
            memberDocument.id;

          if (relationshipId) {
            explicitListMemberIds.add(relationshipId);
          }

          const username = normalizeRedditUsername(
            readString(data.redditUsername) ||
              readString(data.username) ||
              readString(data.personName),
          ).toLowerCase();

          if (username) {
            explicitListMemberUsernames.add(username);
          }

          const listSpecificStage =
            normalizeStage(
              data.pipelineStage ||
                data.stage ||
                data.relationshipStage,
            );

          if (listSpecificStage) {
            if (relationshipId) {
              listMemberStageByRelationshipId.set(
                relationshipId,
                listSpecificStage,
              );
            }

            listMemberStageByRelationshipId.set(
              memberDocument.id,
              listSpecificStage,
            );

            if (username) {
              listMemberStageByUsername.set(
                username,
                listSpecificStage,
              );
            }
          }
        }

        syncListMemberUsernames();
        publishCompletedSnapshot();
      },
      (error) => {
        listMembersReady = true;
        explicitListMemberIds = new Set();
        explicitListMemberUsernames = new Set();
        listMemberStageByRelationshipId = new Map();
        listMemberStageByUsername = new Map();
        syncListMemberUsernames();
        publishCompletedSnapshot();
        console.error("Relationship list members could not be loaded", error);
      },
    );

    // Realtime profile listener: backend changes to Who they are / Tags
    // are pushed into the visible table without refresh.
    const unsubscribeRedditProfiles = onSnapshot(
      redditProfilesReference,
      (snapshot) => {
        profilesReady = true;
        const nextAnalysis = new Map<string, StoredProfileAnalysis>();

        for (const profileSnapshot of snapshot.docs) {
          const data = profileSnapshot.data();
          const username = normalizeRedditUsername(
            readString(data.username) ||
              readString(data.redditUsername) ||
              readString(data.profile?.username),
          ).toLowerCase();

          const status = readString(data.analysisStatus).toLowerCase();
          if (!username) continue;

          const rawRole = readNestedString(data, [
            ["whoTheyAre"],
            ["personType"],
            ["aiProfileAnalysis", "analysis", "whoTheyAre"],
            ["aiProfileAnalysis", "analysis", "personType"],
          ]);
          const shortRole = toShortRoleLabel(rawRole);

          const resolvedRole =
            shortRole !== "—"
              ? shortRole
              : status === "no_public_evidence"
                ? "Profile unavailable"
                : status === "failed"
                  ? "Analysis unavailable"
                  : undefined;

          const tags = normalizeAiTags(
            data.tags,
            data.industryTags,
            data.aiProfileAnalysis?.analysis?.tags,
            data.profileAnalysis?.tags,
          );

          nextAnalysis.set(username, {
            role: resolvedRole,
            tags,
          });

          if (resolvedRole) {
            analyzedRolesRef.current.set(
              username,
              resolvedRole,
            );
          }

          analyzedTagsRef.current.set(username, tags);
        }

        profileAnalysisByUsername = nextAnalysis;
        publishCompletedSnapshot();
      },
      (error) => {
        profilesReady = true;
        publishCompletedSnapshot();
        console.error("Reddit profile analysis could not be loaded", error);
      },
    );

    return () => {
      cancelled = true;

      if (publishTimer) clearTimeout(publishTimer);
      if (initialFallbackTimer) clearTimeout(initialFallbackTimer);

      unsubscribeChats();
      unsubscribeSavedRelationships();
      unsubscribeListMembers();
      unsubscribeRedditProfiles();
    };
  }, [
    currentUserId,
    listId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    workspaceLoadError,
  ]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_STORAGE_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_ORDER_STORAGE_KEY,
      JSON.stringify(columnOrder),
    );
  }, [columnOrder, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      HIDDEN_COLUMNS_STORAGE_KEY,
      JSON.stringify(hiddenColumns),
    );
  }, [hiddenColumns, hydrated]);

  useEffect(() => {
    columnOrderRef.current = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );
  }, [columnOrder, hiddenColumns]);

  const rows = useMemo(() => {
    const normalizedSearchQuery = normalizeRedditUsername(searchQuery)
      .toLowerCase();

    const filtered = people.filter((person) => {
      const matchesStage =
        stageFilters.length === 0 ||
        stageFilters.includes(person.stage);

      if (!matchesStage) return false;
      if (!normalizedSearchQuery) return true;

      const searchableText = [
        person.redditUsername,
        `u/${person.redditUsername}`,
        person.email || "",
        person.whoTheyAre,
        person.stage,
        person.tags.join(" "),
        person.nextStep,
        getLastInteractionDisplay(person, relativeTimeNow),
        getAddedDisplay(person, relativeTimeNow),
        person.source,
        person.lastMessage,
      ]
        .join(" ")
        .toLowerCase();

      return searchableText.includes(normalizedSearchQuery);
    });

    // Without an explicit column sort, preserve the current visible order.
    // Automatically sorting by stage made rows jump whenever async message
    // summaries updated a person's stage.
    if (!sortState) return filtered;

    return [...filtered].sort((first, second) => {

      const readSortValue = (person: Person) => {
        switch (sortState.column) {
          case "person":
            return person.redditUsername;
          case "whoTheyAre":
            return resolveWhoTheyAreDisplay(person.whoTheyAre);
          case "stage":
            return STAGE_RANK[person.stage];
          case "tags":
            return person.tags.join(", ");
          case "nextStep":
            return person.nextStep;
          case "lastInteraction":
            return person.lastInteractionAtMs || 0;
          case "addedAt":
            return person.addedAtMs || 0;
          case "source":
            return person.source;
        }
      };

      const firstValue = readSortValue(first);
      const secondValue = readSortValue(second);
      const direction = sortState.direction === "asc" ? 1 : -1;

      if (typeof firstValue === "number" && typeof secondValue === "number") {
        return (firstValue - secondValue) * direction;
      }

      return String(firstValue).localeCompare(String(secondValue), undefined, {
        numeric: true,
        sensitivity: "base",
      }) * direction;
    });
  }, [people, relativeTimeNow, searchQuery, sortState, stageFilters]);

  const availableRelationshipCandidates = useMemo(() => {
    const candidatesByUsername = new Map<string, RelationshipCandidate>();

    for (const candidate of opportunityCandidates) {
      const key = normalizeRedditUsername(candidate.redditUsername).toLowerCase();
      if (!key || savedRelationshipUsernames.has(key)) continue;
      candidatesByUsername.set(key, candidate);
    }

    for (const candidate of conversationCandidates) {
      const key = normalizeRedditUsername(candidate.redditUsername).toLowerCase();
      if (!key || savedRelationshipUsernames.has(key)) continue;

      const opportunityCandidate = candidatesByUsername.get(key);
      candidatesByUsername.set(key, {
        ...candidate,
        contextLabel: opportunityCandidate
          ? "Conversation · Also found in opportunity feed"
          : candidate.contextLabel,
      });
    }

    const normalizedQuery = relationshipCandidateQuery.trim().toLowerCase();

    return [...candidatesByUsername.values()]
      .filter((candidate) => {
        if (
          relationshipCandidateSource !== "all" &&
          candidate.origin !== relationshipCandidateSource
        ) {
          return false;
        }

        if (!normalizedQuery) return true;

        return [
          candidate.redditUsername,
          candidate.whoTheyAre,
          candidate.tags.join(" "),
          candidate.contextLabel,
          candidate.lastMessage,
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedQuery);
      })
      .sort((first, second) => {
        if (first.origin !== second.origin) {
          return first.origin === "conversation" ? -1 : 1;
        }

        return first.redditUsername.localeCompare(second.redditUsername, undefined, {
          sensitivity: "base",
          numeric: true,
        });
      });
  }, [
    conversationCandidates,
    opportunityCandidates,
    relationshipCandidateQuery,
    relationshipCandidateSource,
    savedRelationshipUsernames,
  ]);

  const visibleColumnOrder = useMemo<ColumnKey[]>(() => {
    const visibleColumns = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );

    return visibleColumns.length > 0 ? visibleColumns : ["person"];
  }, [columnOrder, hiddenColumns]);

  const allVisibleSelected =
    rows.length > 0 && rows.every((person) => selectedIds.has(person.id));
  const someVisibleSelected =
    !allVisibleSelected && rows.some((person) => selectedIds.has(person.id));

  const totalTableWidth =
    visibleColumnOrder.reduce(
      (sum, column) => sum + columnWidths[column],
      0,
    ) + 340;

  const activeColumnMenuIndex = columnMenu
    ? visibleColumnOrder.indexOf(columnMenu.column)
    : -1;
  const hiddenColumnItems = columnOrder.filter((column) =>
    hiddenColumns.includes(column),
  );

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;

    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths, visibleColumnOrder]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function schedulePersonHoverCard(
    person: Person,
    anchor: HTMLElement,
  ) {
    cancelHoverClose();

    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }

    const rect = anchor.getBoundingClientRect();

    hoverOpenTimerRef.current = setTimeout(() => {
      const cardWidth = 340;
      const estimatedCardHeight = 240;
      const viewportPadding = 12;
      const gap = 4;

      let left = rect.left - 6;
      left = Math.max(
        viewportPadding,
        Math.min(left, window.innerWidth - cardWidth - viewportPadding),
      );

      let top = rect.bottom + gap;
      if (top + estimatedCardHeight > window.innerHeight - viewportPadding) {
        top = rect.top - estimatedCardHeight - gap;
      }

      top = Math.max(
        viewportPadding,
        Math.min(top, window.innerHeight - estimatedCardHeight - viewportPadding),
      );

      setPersonHoverCard({ person, top, left });
    }, 230);
  }

  function scheduleHoverClose() {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
    }

    hoverCloseTimerRef.current = setTimeout(() => {
      setPersonHoverCard(null);
    }, 150);
  }

function getCanonicalRelationshipDocumentId(person: Person) {
  const redditUsername = normalizeRedditUsername(person.redditUsername)
    .trim()
    .toLowerCase();

  return (
    person.relationshipDocumentId ||
    encodeURIComponent(`reddit:${redditUsername}`)
  );
}

async function preparePersonListMenu(person: Person) {
  if (!workspaceContext) {
    setWorkspaceLoadError(
      "Your Bantico organisation/workspace is not loaded yet.",
    );
    return;
  }

  const redditUsername = normalizeRedditUsername(person.redditUsername)
    .trim()
    .toLowerCase();

  if (!redditUsername) return;

  setListMenuPerson(person);
  setListMenuLoading(true);

  // Every visible person on this page is already a member of the current list.
  const membershipIds = new Set<string>();
  if (listId) membershipIds.add(listId);

  const relationshipDocumentId = getCanonicalRelationshipDocumentId(person);
  const workspaceRef = getWorkspaceDocumentRef(
    workspaceContext.organisationId,
    workspaceContext.workspaceId,
  );
  try {
    const memberChecks = await Promise.all(
      relationshipLists.map(async (list) => {
        const memberRef = doc(
          workspaceRef,
          "Lists",
          list.id,
          "members",
          relationshipDocumentId,
        );
        const memberSnapshot = await getDoc(memberRef);
        return memberSnapshot.exists() ? list.id : "";
      }),
    );

    for (const memberListId of memberChecks) {
      if (memberListId) membershipIds.add(memberListId);
    }

    setListMenuMembershipIds(membershipIds);
    setWorkspaceLoadError("");
  } catch (error) {
    console.error("Relationship list membership could not be checked", error);
    setWorkspaceLoadError(
      error instanceof Error
        ? error.message
        : "Could not check this relationship's lists.",
    );
  } finally {
    setListMenuLoading(false);
  }
}

async function addPersonToList(person: Person, targetListId: string) {
  if (
    !workspaceContext ||
    !authenticatedUserId ||
    !targetListId ||
    listActionLoadingId
  ) {
    return;
  }

  if (listMenuMembershipIds.has(targetListId)) return;

  const redditUsername = normalizeRedditUsername(person.redditUsername).trim();
  const normalizedUsername = redditUsername.toLowerCase();

  if (!normalizedUsername) {
    setWorkspaceLoadError("This relationship cannot be added to a list.");
    return;
  }

  const relationshipDocumentId = getCanonicalRelationshipDocumentId(person);
  const workspaceRef = getWorkspaceDocumentRef(
    workspaceContext.organisationId,
    workspaceContext.workspaceId,
  );
  const relationshipRef = doc(
    collection(workspaceRef, "relationships"),
    relationshipDocumentId,
  );
  const memberRef = doc(
    workspaceRef,
    "Lists",
    targetListId,
    "members",
    relationshipDocumentId,
  );

  setListActionLoadingId(targetListId);

  try {
    const existingMember = await getDoc(memberRef);

    if (existingMember.exists()) {
      setListMenuMembershipIds((current) => {
        if (current.has(targetListId)) return current;
        const next = new Set(current);
        next.add(targetListId);
        return next;
      });
      return;
    }

    const batch = writeBatch(db);

    // People shown in relationship lists are already relationships conceptually.
    // If this is a legacy chat-only row, silently create/merge the canonical
    // relationship document while adding it to another list.
    batch.set(
      relationshipRef,
      {
        personKey: `reddit:${normalizedUsername}`,
        platform: "reddit",
        source: person.source || "Reddit",
        redditUsername,
        username: redditUsername,
        personName: redditUsername,
        displayName: redditUsername,
        profileUrl: `https://www.reddit.com/user/${encodeURIComponent(
          redditUsername,
        )}`,
        avatarUrl: person.avatarUrl || null,
        whoTheyAre: person.whoTheyAre || "",
        role: person.whoTheyAre || "",
        stage: person.stage,
        tags: person.tags,
        nextStep: person.nextStep || "",
        redditChatId: person.redditChatId || "",
        listIds: arrayUnion(targetListId),
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        savedByUid: authenticatedUserId,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    batch.set(
      memberRef,
      {
        relationshipId: relationshipDocumentId,
        relationshipDocumentId,
        personKey: `reddit:${normalizedUsername}`,
        redditUsername,
        stage: person.stage,
        pipelineStage: person.stage,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        addedByUid: authenticatedUserId,
        addedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    await batch.commit();

    setListMenuMembershipIds((current) => {
      const next = new Set(current);
      next.add(targetListId);
      return next;
    });

    setWorkspaceLoadError("");

    identifyMixpanelUser(authenticatedUserId);
    trackMixpanel("Relationship Added To List", {
      userId: authenticatedUserId,
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
      relationshipId: relationshipDocumentId,
      redditUsername,
      fromListId: listId,
      targetListId,
      source: "relationship_list_hover",
    });
  } catch (error) {
    console.error("Relationship could not be added to list", error);
    setWorkspaceLoadError(
      error instanceof Error
        ? error.message
        : "Could not add this relationship to the list.",
    );
  } finally {
    setListActionLoadingId(null);
  }
}

function openPersonEvidence(person: Person) {
  const profileUrl = `https://www.reddit.com/user/${encodeURIComponent(
    normalizeRedditUsername(person.redditUsername),
  )}`;
  const url = person.latestEvidenceUrl || profileUrl;

  window.open(url, "_blank", "noopener,noreferrer");
}

async function addPersonToWatchlist(person: Person) {
  if (!workspaceContext) {
    setWorkspaceLoadError(
      "Your Bantico organisation/workspace is not loaded yet.",
    );
    return;
  }

  const redditUsername = normalizeRedditUsername(
    person.redditUsername,
  ).trim();
  const normalizedUsername = redditUsername.toLowerCase();

  if (!redditUsername) {
    setWorkspaceLoadError(
      "This Reddit profile cannot be added to the watchlist.",
    );
    return;
  }

  if (watchlistedUsernames.has(normalizedUsername)) {
    setWorkspaceLoadError("");
    return;
  }

  const relationshipDocumentId =
    person.relationshipDocumentId ||
    encodeURIComponent(`reddit:${normalizedUsername}`);

  const workspaceRef = getWorkspaceDocumentRef(
    workspaceContext.organisationId,
    workspaceContext.workspaceId,
  );

  const watchlistRef = doc(
    collection(workspaceRef, "relationshipWatchlist"),
    relationshipDocumentId,
  );

  try {
    const existingWatchlistEntry = await getDoc(watchlistRef);
    const batch = writeBatch(db);

    batch.set(
      watchlistRef,
      {
        relationshipId: relationshipDocumentId,
        relationshipDocumentId: person.relationshipDocumentId || "",
        redditChatId: person.redditChatId || "",
        redditUsername,
        username: redditUsername,
        displayName: redditUsername,
        avatarUrl: person.avatarUrl || "",
        profileUrl: `https://www.reddit.com/user/${encodeURIComponent(
          redditUsername,
        )}`,
        email: person.email || "",
        whoTheyAre: person.whoTheyAre || "",
        role: person.whoTheyAre || "",
        stage: person.stage,
        tags: person.tags,
        nextStep: person.nextStep || "",
        source: person.source || "Reddit",
        platform: "reddit",
        lastMessage: person.lastMessage || "",
        lastInteractionAtMs: person.lastInteractionAtMs || 0,
        addedAtMs: person.addedAtMs || 0,
        opportunityIntent: person.opportunityIntent || "Unscored",
        opportunityMatchScore: person.opportunityMatchScore ?? null,
        opportunityReason: person.opportunityReason || "",
        latestEvidence: person.latestEvidence || "",
        latestEvidenceUrl: person.latestEvidenceUrl || "",
        evidenceCount: person.evidenceCount || 0,
        trackedSearchNames: person.trackedSearchNames || [],
        sourceSubreddit: person.subreddit || "",
        sourceDiscoveredAtMs: person.discoveredAtMs || null,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        savedByUid: auth.currentUser?.uid || null,
        ...(existingWatchlistEntry.exists()
          ? {}
          : { createdAt: serverTimestamp(), addedAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    await batch.commit();

    setWatchlistedUsernames((current) => {
      if (current.has(normalizedUsername)) return current;
      const next = new Set(current);
      next.add(normalizedUsername);
      return next;
    });

    window.dispatchEvent(
      new CustomEvent("bantico:relationship-add-watchlist", {
        detail: {
          relationshipId: relationshipDocumentId,
          redditUsername,
        },
      }),
    );

    setWorkspaceLoadError("");
    setPersonHoverCard(null);
  } catch (error) {
    console.error("Relationship could not be added to watchlist", error);
    setWorkspaceLoadError(
      error instanceof Error
        ? error.message
        : "Could not add this relationship to the watchlist.",
    );
  }
}

function openPersonDetails(
  person: Person,
  focus?: PersonDetailFocus,
) {
  if (hoverOpenTimerRef.current) {
    clearTimeout(hoverOpenTimerRef.current);
    hoverOpenTimerRef.current = null;
  }

  if (hoverCloseTimerRef.current) {
    clearTimeout(hoverCloseTimerRef.current);
    hoverCloseTimerRef.current = null;
  }

  setPersonHoverCard(null);

  const redditUsername = normalizeRedditUsername(
    person.redditUsername,
  )
    .trim()
    .toLowerCase();

  // A custom relationship-list row must open the actual saved relationship
  // record. The old route used reddit:<username> under All Relationships, which
  // can resolve back to the list page instead of the relationship detail page.
  const relationshipId = (
    person.relationshipDocumentId || person.id || ""
  ).trim();

  if (!relationshipId) {
    setWorkspaceLoadError(
      "This relationship could not be opened because its relationship record is missing.",
    );
    return;
  }

  const detailPath = `/records/people/${encodeURIComponent(relationshipId)}`;
  const detailParams = new URLSearchParams();

  if (workspaceContext) {
    detailParams.set(
      "organisationId",
      workspaceContext.organisationId,
    );
    detailParams.set(
      "workspaceId",
      workspaceContext.workspaceId,
    );
  }

  // Preserve exact source hints for the detail page.
  detailParams.set("sourceCollection", "relationships");
  detailParams.set("sourceId", relationshipId);
  detailParams.set("relationshipId", relationshipId);

  if (person.redditChatId) {
    detailParams.set("redditChatId", person.redditChatId);
  }

  if (redditUsername) {
    detailParams.set("redditUsername", redditUsername);
  }

  if (focus) {
    detailParams.set("focus", focus);
  }

  if (
    typeof window !== "undefined" &&
    workspaceContext &&
    redditUsername
  ) {
    try {
      window.sessionStorage.setItem(
        `bantico:relationship-detail:${workspaceContext.organisationId}:${workspaceContext.workspaceId}:${redditUsername}`,
        JSON.stringify(person),
      );
    } catch {
      // Ignore browser storage failures.
    }
  }

  setWorkspaceLoadError("");

  const queryString = detailParams.toString();

  router.push(
    queryString
      ? `${detailPath}?${queryString}`
      : detailPath,
  );
}


  async function analyzeAllProfiles(force = false) {
    if (!auth.currentUser || !workspaceContext) return;

    /*
     * Existing relationships were previously skipped on the first Firestore
     * snapshot, so their Who they are / Tags cells could remain "—" forever.
     *
     * Run the existing bulk backend once for the authenticated user. The
     * backend already caches profiles when force is false, so this does
     * not force a fresh OpenAI analysis for every row on every visit.
     */
    if (isAnalyzingProfilesRef.current) {
      return;
    }

    isAnalyzingProfilesRef.current = true;
    profileRenderingLockedRef.current = true;
    setBulkProfileAnalysisRunning(true);

    try {
      const functions = getFunctions(auth.app, "europe-west1");
      const analyzeAllRedditProfiles = httpsCallable<
        {
          force: boolean;
          limit: number;
          organisationId: string;
          workspaceId: string;
        },
        AnalyzeAllRedditPeopleProfilesResponse
      >(
        functions,
        ANALYZE_ALL_REDDIT_PROFILES_FUNCTION,
        { timeout: 540_000 },
      );

      const result = await analyzeAllRedditProfiles({
        force,
        limit: PROFILE_ANALYSIS_LIMIT,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      });

      if (!result.data?.success) {
        throw new Error(
          "Profile analysis did not return a successful result.",
        );
      }

      const profiles = Array.isArray(result.data.profiles)
        ? result.data.profiles
        : [];
      const failedUsernames = new Set<string>();

      for (const profile of profiles) {
        const username = normalizeRedditUsername(
          profile.username || "",
        ).toLowerCase();

        if (!username) {
          continue;
        }

        const shortRole = toShortRoleLabel(
          profile.whoTheyAre || profile.personType,
        );

        const resolvedRole =
          shortRole !== "—"
            ? shortRole
            : profile.status === "no_public_evidence"
              ? "Profile unavailable"
              : profile.status === "failed"
                ? "Not enriched"
                : "";

        if (profile.status === "failed") {
          failedUsernames.add(username);
        }

        const tags = normalizeAiTags(
          profile.tags,
          profile.industryTags,
        );

        if (resolvedRole) {
          analyzedRolesRef.current.set(
            username,
            resolvedRole,
          );
        }

        /*
         * An empty array is meaningful: it clears old workflow/non-industry
         * labels instead of leaving stale tags in the table.
         */
        analyzedTagsRef.current.set(
          username,
          tags,
        );
      }

      // A current user-triggered bulk run may fail for individual rows. Keep
      // that transient failure state in memory only; after a reload the row is
      // neutral again and reads "Not enriched" instead of looking broken.
      setProfileAnalysisFailedUsernames(failedUsernames);
    } catch (error) {
      console.error(
        "All Reddit profiles could not be analyzed",
        error,
      );
    } finally {
      /*
       * Release the render lock and apply the buffered Firestore/callable
       * results once. This is the only full-table profile update for the bulk
       * run, so rows no longer flash repeatedly as each profile finishes.
       */
      profileRenderingLockedRef.current = false;

      const latestPeople =
        latestSnapshotPeopleRef.current;

      setPeople((current) => {
        const sourcePeople =
          latestPeople.length
            ? latestPeople
            : current;

        const orderedPeople =
          preserveVisiblePeopleOrder(
            sourcePeople,
            current,
          );

        const completedPeople =
          keepStableProfileRoles(
            orderedPeople,
            current,
            analyzedRolesRef.current,
            analyzedTagsRef.current,
          );

        if (
          arePeopleRowsEqual(
            current,
            completedPeople,
          )
        ) {
          visiblePeopleRef.current = current;
          return current;
        }

        visiblePeopleRef.current =
          completedPeople;

        return completedPeople;
      });

      isAnalyzingProfilesRef.current = false;
      setBulkProfileAnalysisRunning(false);

      /*
       * A relationship may have been added while the bulk scan was running.
       * The saved-relationship snapshot queues those usernames. Process them
       * after the initial bulk run completes.
       */
      const nextUsername =
        pendingProfileUsernamesRef.current
          .values()
          .next()
          .value as string | undefined;

      if (nextUsername) {
        pendingProfileUsernamesRef.current.delete(
          nextUsername,
        );

        window.setTimeout(() => {
          void analyzeProfile(
            nextUsername,
            false,
          );
        }, 0);
      }
    }
  }


  async function analyzeProfile(
    requestedUsername: string,
    force = false,
  ) {
    const username = normalizeRedditUsername(requestedUsername).trim();
    if (!auth.currentUser || !workspaceContext || !username) return;

    const usernameKey = username.toLowerCase();

    if (isAnalyzingProfilesRef.current) {
      pendingProfileUsernamesRef.current.add(usernameKey);
      return;
    }

    isAnalyzingProfilesRef.current = true;

    setProfileAnalysisRunningUsernames((current) => {
      const next = new Set(current);
      next.add(usernameKey);
      return next;
    });
    setProfileAnalysisFailedUsernames((current) => {
      if (!current.has(usernameKey)) return current;
      const next = new Set(current);
      next.delete(usernameKey);
      return next;
    });

    try {
      const functions = getFunctions(auth.app, "europe-west1");
      const analyzeRedditProfile = httpsCallable<
        {
          force: boolean;
          limit: number;
          username: string;
          organisationId: string;
          workspaceId: string;
        },
        AnalyzeAllRedditPeopleProfilesResponse
      >(
        functions,
        ANALYZE_ALL_REDDIT_PROFILES_FUNCTION,
        { timeout: 540_000 },
      );

      const result = await analyzeRedditProfile({
        force,
        limit: 1,
        username,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      });

      if (!result.data?.success) {
        throw new Error("Profile analysis did not return a successful result.");
      }

      const profiles = Array.isArray(result.data.profiles)
        ? result.data.profiles
        : [];
      let explicitFailure = profiles.length === 0;

      for (const profile of profiles) {
        const analyzedUsername = normalizeRedditUsername(
          profile.username || "",
        ).toLowerCase();

        if (!analyzedUsername) continue;

        const shortRole = toShortRoleLabel(
          profile.whoTheyAre || profile.personType,
        );

        const resolvedRole =
          shortRole !== "—"
            ? shortRole
            : profile.status === "no_public_evidence"
              ? "Profile unavailable"
              : profile.status === "failed"
                ? "Not enriched"
                : "";

        if (profile.status === "failed") {
          explicitFailure = true;
        }

        const tags = normalizeAiTags(
          profile.tags,
          profile.industryTags,
        );

        if (resolvedRole) {
          analyzedRolesRef.current.set(
            analyzedUsername,
            resolvedRole,
          );
        }

        analyzedTagsRef.current.set(analyzedUsername, tags);
      }

      setProfileAnalysisFailedUsernames((current) => {
        const next = new Set(current);
        if (explicitFailure) next.add(usernameKey);
        else next.delete(usernameKey);
        return next;
      });
    } catch (error) {
      setProfileAnalysisFailedUsernames((current) => {
        const next = new Set(current);
        next.add(usernameKey);
        return next;
      });
      console.error(`Reddit profile could not be analyzed for ${username}`, error);
    } finally {
      // A single-person analysis may have written its profile snapshot while
      // the request was running. Apply that latest snapshot once. This can
      // update only the newly added person; it no longer replaces the entire
      // table after a bulk scan.
      const latestPeople = latestSnapshotPeopleRef.current;

      setPeople((current) => {
        const sourcePeople = latestPeople.length ? latestPeople : current;
        const orderedPeople = preserveVisiblePeopleOrder(
          sourcePeople,
          current,
        );
        const completedPeople = keepStableProfileRoles(
          orderedPeople,
          current,
          analyzedRolesRef.current,
          analyzedTagsRef.current,
        );

        if (arePeopleRowsEqual(current, completedPeople)) {
          visiblePeopleRef.current = current;
          return current;
        }

        visiblePeopleRef.current = completedPeople;
        return completedPeople;
      });

      isAnalyzingProfilesRef.current = false;
      setProfileAnalysisRunningUsernames((current) => {
        if (!current.has(usernameKey)) return current;
        const next = new Set(current);
        next.delete(usernameKey);
        return next;
      });

      const nextUsername = pendingProfileUsernamesRef.current.values().next()
        .value as string | undefined;

      if (nextUsername) {
        pendingProfileUsernamesRef.current.delete(nextUsername);
        window.setTimeout(() => {
          void analyzeProfile(nextUsername, false);
        }, 0);
      }
    }
  }

  useEffect(() => {
    if (authenticatedUserId) return;

    // Logging out cancels local enrichment state. Page/auth/workspace changes
    // never start AI work by themselves.
    isAnalyzingProfilesRef.current = false;
    profileRenderingLockedRef.current = false;
    pendingProfileUsernamesRef.current.clear();
    setBulkProfileAnalysisRunning(false);
    setProfileAnalysisRunningUsernames(new Set());
    setProfileAnalysisFailedUsernames(new Set());
  }, [authenticatedUserId]);

  async function analyzeSelectedProfiles() {
    if (
      !auth.currentUser ||
      !workspaceContext ||
      bulkProfileAnalysisRunning ||
      selectedIds.size === 0
    ) {
      return;
    }

    const selectedPeople = visiblePeopleRef.current.filter((person) =>
      selectedIds.has(person.id),
    );

    if (selectedPeople.length === 0) return;

    // Run only rows the user selected. Each call uses force=false, so the
    // backend reuses the saved result when its evidence hash has not changed.
    setBulkProfileAnalysisRunning(true);

    try {
      for (const person of selectedPeople) {
        await analyzeProfile(person.redditUsername, false);
      }
    } finally {
      setBulkProfileAnalysisRunning(false);
    }
  }

  function updatePerson(id: string, patch: Partial<Person>) {
    setPeople((current) => {
      const next = current.map((person) =>
        person.id === id ? { ...person, ...patch } : person,
      );

      visiblePeopleRef.current = next;
      return next;
    });
  }


  async function movePipelinePersonToStage(
    person: Person,
    nextStage: Stage,
  ) {
    if (
      person.stage === nextStage ||
      !workspaceContext ||
      !authenticatedUserId ||
      !listId
    ) {
      setDraggingPipelinePersonId(null);
      setDragOverPipelineStage(null);
      return;
    }

    const previousStage = person.stage;

    // Optimistic move so drag/drop feels immediate.
    updatePerson(person.id, { stage: nextStage });
    setDraggingPipelinePersonId(null);
    setDragOverPipelineStage(null);
    setPipelineMoveError("");

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );

    const relationshipDocumentId =
      person.relationshipDocumentId || person.id;

    const memberRef = doc(
      workspaceRef,
      "Lists",
      listId,
      "members",
      relationshipDocumentId,
    );

    try {
      const batch = writeBatch(db);

      // Stage belongs to THIS list/pipeline, not globally to the relationship.
      batch.set(
        memberRef,
        {
          relationshipId: relationshipDocumentId,
          relationshipDocumentId,
          redditUsername: person.redditUsername,
          stage: nextStage,
          pipelineStage: nextStage,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          updatedByUid: authenticatedUserId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();

      identifyMixpanelUser(authenticatedUserId);
      trackMixpanel("Relationship Pipeline Stage Changed", {
        userId: authenticatedUserId,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        listId,
        relationshipId: relationshipDocumentId,
        fromStage: previousStage,
        toStage: nextStage,
      });
    } catch (error) {
      console.error("Pipeline stage could not be updated", error);
      updatePerson(person.id, { stage: previousStage });
      setPipelineMoveError(
        "Could not move this relationship. Try again.",
      );
    }
  }

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (allVisibleSelected) {
        rows.forEach((person) => next.delete(person.id));
      } else {
        rows.forEach((person) => next.add(person.id));
      }

      return next;
    });
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(650, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function openColumnActionsMenu(
    column: ColumnKey,
    anchor: HTMLButtonElement,
  ) {
    const rectangle = anchor.getBoundingClientRect();
    const menuWidth = 194;
    const menuHeight = 238;
    const viewportPadding = 8;
    const gap = 5;

    let left = rectangle.right - menuWidth;
    left = Math.max(
      viewportPadding,
      Math.min(left, window.innerWidth - menuWidth - viewportPadding),
    );

    let top = rectangle.bottom + gap;

    if (top + menuHeight > window.innerHeight - viewportPadding) {
      top = rectangle.top - menuHeight - gap;
    }

    top = Math.max(
      viewportPadding,
      Math.min(top, window.innerHeight - menuHeight - viewportPadding),
    );

    setOpenMenu(null);
    setAddColumnMenu(null);
    setColumnMenu({ column, top, left });
  }

  function openAddColumnPicker(anchor: HTMLButtonElement) {
    const rectangle = anchor.getBoundingClientRect();
    const menuWidth = 220;
    const menuHeight = Math.max(70, hiddenColumns.length * 34 + 46);
    const viewportPadding = 8;
    const gap = 5;

    let left = rectangle.left;
    left = Math.max(
      viewportPadding,
      Math.min(left, window.innerWidth - menuWidth - viewportPadding),
    );

    let top = rectangle.bottom + gap;

    if (top + menuHeight > window.innerHeight - viewportPadding) {
      top = rectangle.top - menuHeight - gap;
    }

    top = Math.max(
      viewportPadding,
      Math.min(top, window.innerHeight - menuHeight - viewportPadding),
    );

    setOpenMenu(null);
    setColumnMenu(null);
    setAddColumnMenu({ top, left });
  }

  function moveColumnOneStep(
    column: ColumnKey,
    direction: "left" | "right",
  ) {
    const currentIndex = visibleColumnOrder.indexOf(column);
    const targetIndex =
      direction === "left" ? currentIndex - 1 : currentIndex + 1;
    const targetColumn = visibleColumnOrder[targetIndex];

    if (!targetColumn) return;

    setColumnOrder((currentOrder) => {
      const nextOrder = [...currentOrder];
      const columnIndex = nextOrder.indexOf(column);
      const adjacentIndex = nextOrder.indexOf(targetColumn);

      if (columnIndex === -1 || adjacentIndex === -1) return currentOrder;

      [nextOrder[columnIndex], nextOrder[adjacentIndex]] = [
        nextOrder[adjacentIndex],
        nextOrder[columnIndex],
      ];

      return nextOrder;
    });

    setColumnMenu(null);
  }

  function hideColumn(column: ColumnKey) {
    if (column === "person" || visibleColumnOrder.length <= 1) return;

    setHiddenColumns((current) =>
      current.includes(column) ? current : [...current, column],
    );
    setSortState((current) =>
      current?.column === column ? null : current,
    );
    setColumnMenu(null);
  }

  function showColumn(column: ColumnKey) {
    setHiddenColumns((current) =>
      current.filter((hiddenColumn) => hiddenColumn !== column),
    );
    setAddColumnMenu(null);
  }

  function hideColumnDragVisuals() {
    if (dragPreviewRef.current) {
      dragPreviewRef.current.style.opacity = "0";
      dragPreviewRef.current.style.transform =
        "translate3d(-10000px, -10000px, 0)";
    }

    if (dropIndicatorRef.current) {
      dropIndicatorRef.current.style.opacity = "0";
      dropIndicatorRef.current.style.transform =
        "translate3d(-10000px, -10000px, 0)";
    }
  }

  function beginColumnDrag(
    column: ColumnKey,
    event: React.PointerEvent<HTMLTableCellElement>,
  ) {
    if (event.button !== 0) return;

    const target = event.target as HTMLElement;
    const interactiveTarget = target.closest(
      "button, a, input, textarea, select, [role='separator']",
    );

    if (interactiveTarget) return;

    event.preventDefault();
    window.getSelection()?.removeAllRanges();

    const rectangle = event.currentTarget.getBoundingClientRect();

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Window-level pointer listeners still keep the drag active.
    }

    latestPointerRef.current = {
      x: event.clientX,
      y: event.clientY,
    };
    columnDragRef.current = {
      column,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      pointerOffsetX: event.clientX - rectangle.left,
      headerTop: rectangle.top,
      headerWidth: rectangle.width,
      moved: false,
    };
    dropTargetRef.current = null;

    hideColumnDragVisuals();
    setDraggingColumn(column);
    setColumnDragMoved(false);
    setPersonHoverCard(null);
    setOpenMenu(null);
    setColumnMenu(null);
    setAddColumnMenu(null);

    document.body.style.userSelect = "none";
    document.body.style.cursor = "grabbing";
  }

  useEffect(() => {
    const scheduleDragFrame = () => {
      if (dragAnimationFrameRef.current !== null) return;

      dragAnimationFrameRef.current = window.requestAnimationFrame(runDragFrame);
    };

    const runDragFrame = () => {
      dragAnimationFrameRef.current = null;

      const dragState = columnDragRef.current;
      if (!dragState?.moved) return;

      const pointer = latestPointerRef.current;
      const scrollContainer = tableScrollRef.current;
      let scrollVelocity = 0;

      if (scrollContainer) {
        const scrollRectangle = scrollContainer.getBoundingClientRect();
        const edgeSize = 72;
        const maximumSpeed = 24;

        if (pointer.x < scrollRectangle.left + edgeSize) {
          const intensity = Math.min(
            1,
            (scrollRectangle.left + edgeSize - pointer.x) / edgeSize,
          );
          scrollVelocity = -Math.ceil(maximumSpeed * intensity);
        } else if (pointer.x > scrollRectangle.right - edgeSize) {
          const intensity = Math.min(
            1,
            (pointer.x - (scrollRectangle.right - edgeSize)) / edgeSize,
          );
          scrollVelocity = Math.ceil(maximumSpeed * intensity);
        }

        if (scrollVelocity !== 0) {
          const previousScrollLeft = scrollContainer.scrollLeft;
          scrollContainer.scrollLeft += scrollVelocity;

          if (scrollContainer.scrollLeft !== previousScrollLeft) {
            const scrollLeft = scrollContainer.scrollLeft;
            if (footerTrackRef.current) {
              footerTrackRef.current.style.transform =
                `translate3d(${-scrollLeft}px, 0, 0)`;
            }
          }
        }
      }

      if (dragPreviewRef.current) {
        const viewportPadding = 8;
        const previewLeft = Math.max(
          viewportPadding,
          Math.min(
            pointer.x - dragState.pointerOffsetX,
            window.innerWidth - dragState.headerWidth - viewportPadding,
          ),
        );

        dragPreviewRef.current.style.width = `${dragState.headerWidth}px`;
        dragPreviewRef.current.style.opacity = "0.96";
        dragPreviewRef.current.style.transform = `translate3d(${Math.round(
          previewLeft,
        )}px, ${Math.round(dragState.headerTop)}px, 0)`;
      }

      const candidates = columnOrderRef.current
        .filter((column) => column !== dragState.column)
        .map((column) => {
          const element = headerCellRefs.current[column];
          return element
            ? { column, rectangle: element.getBoundingClientRect() }
            : null;
        })
        .filter(
          (
            item,
          ): item is {
            column: ColumnKey;
            rectangle: DOMRect;
          } => Boolean(item),
        )
        .sort((first, second) => first.rectangle.left - second.rectangle.left);

      let nextTarget: {
        column: ColumnKey;
        side: "before" | "after";
      } | null = null;

      if (candidates.length > 0) {
        const firstCandidateAfterPointer = candidates.find(
          (candidate) =>
            pointer.x <
            candidate.rectangle.left + candidate.rectangle.width / 2,
        );

        if (firstCandidateAfterPointer) {
          nextTarget = {
            column: firstCandidateAfterPointer.column,
            side: "before",
          };
        } else {
          nextTarget = {
            column: candidates[candidates.length - 1].column,
            side: "after",
          };
        }
      }

      dropTargetRef.current = nextTarget;

      if (dropIndicatorRef.current && nextTarget) {
        const targetElement = headerCellRefs.current[nextTarget.column];
        const targetRectangle = targetElement?.getBoundingClientRect();

        if (targetRectangle) {
          const indicatorLeft =
            nextTarget.side === "before"
              ? targetRectangle.left
              : targetRectangle.right;

          dropIndicatorRef.current.style.height = `${targetRectangle.height}px`;
          dropIndicatorRef.current.style.opacity = "1";
          dropIndicatorRef.current.style.transform = `translate3d(${Math.round(
            indicatorLeft - 1,
          )}px, ${Math.round(targetRectangle.top)}px, 0)`;
        }
      } else if (dropIndicatorRef.current) {
        dropIndicatorRef.current.style.opacity = "0";
      }

      if (scrollVelocity !== 0 && columnDragRef.current?.moved) {
        scheduleDragFrame();
      }
    };

    const handlePointerMove = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;

      latestPointerRef.current = {
        x: event.clientX,
        y: event.clientY,
      };

      const movement = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY,
      );

      if (!dragState.moved && movement < 6) return;

      if (!dragState.moved) {
        dragState.moved = true;
        setColumnDragMoved(true);
      }

      event.preventDefault();
      scheduleDragFrame();
    };

    const finishColumnDrag = (commit: boolean) => {
      const dragState = columnDragRef.current;
      if (!dragState) return;

      if (dragState.moved) {
        runDragFrame();
      }

      const finalDropTarget = dropTargetRef.current;

      if (commit && dragState.moved && finalDropTarget) {
        setColumnOrder((currentOrder) =>
          reorderColumns(
            currentOrder,
            dragState.column,
            finalDropTarget.column,
            finalDropTarget.side,
          ),
        );
      }

      if (dragAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(dragAnimationFrameRef.current);
        dragAnimationFrameRef.current = null;
      }

      columnDragRef.current = null;
      dropTargetRef.current = null;
      hideColumnDragVisuals();
      setDraggingColumn(null);
      setColumnDragMoved(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };

    const handlePointerUp = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      finishColumnDrag(true);
    };

    const handlePointerCancel = (event: PointerEvent) => {
      const dragState = columnDragRef.current;
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      finishColumnDrag(false);
    };

    const handleWindowBlur = () => finishColumnDrag(false);

    window.addEventListener("pointermove", handlePointerMove, {
      passive: false,
    });
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerCancel);
    window.addEventListener("blur", handleWindowBlur);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerCancel);
      window.removeEventListener("blur", handleWindowBlur);

      if (dragAnimationFrameRef.current !== null) {
        window.cancelAnimationFrame(dragAnimationFrameRef.current);
      }

      columnDragRef.current = null;
      hideColumnDragVisuals();
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, []);

  function toggleStageFilter(stage: Stage) {
    setStageFilters((current) =>
      current.includes(stage)
        ? current.filter((item) => item !== stage)
        : [...current, stage],
    );
  }

  function closeRelationshipPicker() {
    if (relationshipCreating) return;
    setShowNewPersonModal(false);
    setSelectedRelationshipCandidate(null);
    setRelationshipCandidateQuery("");
    setRelationshipCandidateSource("all");
    setRelationshipCandidateError("");
  }

  async function loadOpportunityRelationshipCandidates() {
    if (!authenticatedUserId || !workspaceContext) return;

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );

    setRelationshipCandidatesLoading(true);
    setRelationshipCandidateError("");

    try {
      const trackedSearchSnapshot = await getDocs(
        collection(workspaceRef, "trackedSearches"),
      );
      const candidateBuckets = await Promise.all(
        trackedSearchSnapshot.docs.map(async (trackedSearchDocument) => {
          const trackedSearchData = trackedSearchDocument.data();
          const trackedSearchStatus = readString(
            trackedSearchData.status,
          ).toLowerCase();

          if (
            trackedSearchStatus === "deleted" ||
            trackedSearchStatus === "archived"
          ) {
            return [] as RelationshipCandidate[];
          }

          const trackedSearchName =
            readString(trackedSearchData.sidebarLabel) ||
            readString(trackedSearchData.name) ||
            readString(trackedSearchData.title) ||
            readString(trackedSearchData.query) ||
            "Opportunity feed";
          const resultSnapshot = await getDocs(
            collection(
              workspaceRef,
              "trackedSearches",
              trackedSearchDocument.id,
              "results",
            ),
          );

          return resultSnapshot.docs
            .map((resultDocument): RelationshipCandidate | null => {
              const data = resultDocument.data();
              const redditUsername = normalizeRedditUsername(
                readString(data.redditUsername) ||
                  readString(data.author) ||
                  readString(data.username),
              );

              if (!redditUsername) return null;

              const discoveredAt =
                toMillis(data.createdUtc) ||
                toMillis(data.savedAt) ||
                toMillis(data.fetchedAt) ||
                toMillis(data.updatedAt) ||
                toMillis(data.createdAt);
              const latestEvidence =
                readString(data.title) ||
                readString(data.text) ||
                readString(data.relevanceReason) ||
                "Found in opportunity feed";
              const avatarUrl = normalizeAvatarUrl(
                readNestedString(data, [
                  ["authorAvatarUrl"],
                  ["avatarUrl"],
                  ["authorProfile", "avatarUrl"],
                  ["authorProfile", "snoovatarImg"],
                ]),
              );
              const person: RelationshipCandidate = {
                id: `opportunity:${trackedSearchDocument.id}:${resultDocument.id}`,
                redditUsername,
                avatarUrl: avatarUrl || undefined,
                whoTheyAre: deriveWhoTheyAre(data),
                stage: "New",
                tags: readTags(data),
                nextStep:
                  readString(data.nextStep) ||
                  readString(data.recommendedAction) ||
                  "Review this opportunity",
                lastInteraction: "No interaction",
                lastInteractionAtMs: 0,
                addedAtMs: 0,
                discoveredAtMs: discoveredAt,
                source: "Reddit",
                lastMessage: latestEvidence,
                origin: "opportunity",
                sourceDocumentId: resultDocument.id,
                trackedSearchId: trackedSearchDocument.id,
                contextLabel: trackedSearchName,
              };

              return isRedditSystemRelationship(person) ? null : person;
            })
            .filter(
              (candidate): candidate is RelationshipCandidate =>
                candidate !== null,
            );
        }),
      );
      const candidatesByUsername = new Map<string, RelationshipCandidate>();

      for (const candidate of candidateBuckets.flat()) {
        const key = normalizeRedditUsername(
          candidate.redditUsername,
        ).toLowerCase();
        if (!key || candidatesByUsername.has(key)) continue;
        candidatesByUsername.set(key, candidate);
      }

      setOpportunityCandidates([...candidatesByUsername.values()]);
    } catch (error) {
      console.error("Opportunity candidates could not be loaded", error);
      setRelationshipCandidateError(
        "People from the opportunity feed could not be loaded.",
      );
    } finally {
      setRelationshipCandidatesLoading(false);
    }
  }

  function openRelationshipPicker() {
    setSelectedRelationshipCandidate(null);
    setRelationshipCandidateQuery("");
    setRelationshipCandidateSource("all");
    setRelationshipCandidateError("");
    setShowNewPersonModal(true);
    void loadOpportunityRelationshipCandidates();
  }

  async function createRelationshipFromCandidate() {
    if (
      !authenticatedUserId ||
      !workspaceContext ||
      !listId ||
      !selectedRelationshipCandidate ||
      relationshipCreating
    ) {
      return;
    }

    const candidate = selectedRelationshipCandidate;
    const relationshipDocumentId = encodeURIComponent(
      `reddit:${normalizeRedditUsername(candidate.redditUsername).toLowerCase()}`,
    );
    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );
    const relationshipRef = doc(
      collection(workspaceRef, "relationships"),
      relationshipDocumentId,
    );
    const listMemberRef = doc(
      workspaceRef,
      "Lists",
      listId,
      "members",
      relationshipDocumentId,
    );
    const batch = writeBatch(db);

    setRelationshipCreating(true);
    setRelationshipCandidateError("");

    try {
      const existingRelationship = await getDoc(relationshipRef);
      const isNewRelationship = !existingRelationship.exists();

      batch.set(
        relationshipRef,
        {
          redditUsername: candidate.redditUsername,
          username: candidate.redditUsername,
          displayName: candidate.redditUsername,
          avatarUrl: candidate.avatarUrl || "",
          whoTheyAre: candidate.whoTheyAre,
          role: candidate.whoTheyAre,
          stage: candidate.stage,
          tags: candidate.tags,
          nextStep: candidate.nextStep,
          source: "Reddit",
          platform: "reddit",
          lastMessage: candidate.lastMessage,
          listIds: arrayUnion(listId),
          ...(candidate.lastInteractionAtMs && candidate.lastInteractionAtMs > 0
            ? { lastInteractionAt: candidate.lastInteractionAtMs }
            : {}),
          relationshipOrigin: candidate.origin,
          sourceDocumentId: candidate.sourceDocumentId,
          ...(candidate.origin === "conversation"
            ? { redditChatId: candidate.sourceDocumentId }
            : {
                trackedSearchId: candidate.trackedSearchId || "",
                opportunityResultId: candidate.sourceDocumentId,
                opportunityDiscoveredAt:
                  candidate.discoveredAtMs || serverTimestamp(),
              }),
          createdAt: serverTimestamp(),
          addedAt: serverTimestamp(),
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          savedByUid: authenticatedUserId,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(
        listMemberRef,
        {
          relationshipId: relationshipDocumentId,
          relationshipDocumentId,
          personKey: `reddit:${normalizeRedditUsername(
            candidate.redditUsername,
          ).toLowerCase()}`,
          redditUsername: candidate.redditUsername,
          stage: candidate.stage,
          pipelineStage: candidate.stage,
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          addedByUid: authenticatedUserId,
          addedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();

      if (isNewRelationship) {
        identifyMixpanelUser(authenticatedUserId);

        trackMixpanel("Relationship Created", {
          userId: authenticatedUserId,
          relationshipId: relationshipDocumentId,
          redditUsername: candidate.redditUsername,
          source: "relationship_list",
          listId,
          relationshipOrigin: candidate.origin,
          sourceDocumentId: candidate.sourceDocumentId,
          trackedSearchId:
            candidate.origin === "opportunity"
              ? candidate.trackedSearchId || ""
              : "",
          opportunityResultId:
            candidate.origin === "opportunity"
              ? candidate.sourceDocumentId
              : "",
          stage: candidate.stage,
        });
      }

      setShowNewPersonModal(false);
      setSelectedRelationshipCandidate(null);
      setRelationshipCandidateQuery("");
      setRelationshipCandidateSource("all");
    } catch (error) {
      console.error("Relationship could not be created", error);
      setRelationshipCandidateError(
        "This relationship could not be created. Please try again.",
      );
    } finally {
      setRelationshipCreating(false);
    }
  }


  function getExportValue(person: Person, column: ColumnKey) {
    switch (column) {
      case "person":
        return person.redditUsername;
      case "whoTheyAre":
        return person.whoTheyAre;
      case "stage":
        return person.stage;
      case "tags":
        return person.tags.join("; ");
      case "nextStep":
        return person.nextStep;
      case "lastInteraction":
        return getLastInteractionDisplay(person, relativeTimeNow);
      case "addedAt":
        return getAddedDisplay(person, relativeTimeNow);
      case "source":
        return person.source;
    }
  }

  function exportCurrentView() {
    downloadCsvFile("relationships-current-view.csv", [
      visibleColumnOrder.map((column) => COLUMN_LABELS[column]),
      ...rows.map((person) =>
        visibleColumnOrder.map((column) => getExportValue(person, column)),
      ),
    ]);
    setOpenMenu(null);
  }

  function downloadImportTemplate() {
    const importTemplateColumns = DEFAULT_COLUMN_ORDER.filter(
      (column) => column !== "addedAt",
    );

    downloadCsvFile("relationships-import-template.csv", [
      importTemplateColumns.map((column) => COLUMN_LABELS[column]),
      [
        "example_user",
        "Founder",
        "New",
        "SaaS; B2B",
        "Review relationship",
        "No interaction",
        "Reddit",
      ],
    ]);
    setOpenMenu(null);
  }

  async function persistImportedPeople(importedPeople: Person[]) {
    if (
      !authenticatedUserId ||
      !workspaceContext ||
      !listId ||
      importedPeople.length === 0
    ) {
      return;
    }

    const workspaceRef = getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );
    const trackedNewRelationshipIds = new Set<string>();

    for (let startIndex = 0; startIndex < importedPeople.length; startIndex += 400) {
      const batch = writeBatch(db);
      const chunk = importedPeople.slice(startIndex, startIndex + 400);

      const preparedChunk = await Promise.all(
        chunk.map(async (person) => {
          const relationshipDocumentId = encodeURIComponent(
            `reddit:${person.redditUsername.toLowerCase()}`,
          );
          const relationshipRef = doc(
            collection(workspaceRef, "relationships"),
            relationshipDocumentId,
          );
          const existingRelationship = await getDoc(relationshipRef);

          return {
            person,
            relationshipDocumentId,
            relationshipRef,
            isNewRelationship: !existingRelationship.exists(),
          };
        }),
      );

      for (const item of preparedChunk) {
        batch.set(
          item.relationshipRef,
          {
            redditUsername: item.person.redditUsername,
            username: item.person.redditUsername,
            displayName: item.person.redditUsername,
            whoTheyAre: item.person.whoTheyAre,
            role: item.person.whoTheyAre,
            stage: item.person.stage,
            tags: item.person.tags,
            nextStep: item.person.nextStep,
            source: item.person.source,
            platform: item.person.source.toLowerCase(),
            importedFromCsv: true,
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            savedByUid: authenticatedUserId,
            listIds: arrayUnion(listId),
            createdAt: serverTimestamp(),
            addedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        const listMemberRef = doc(
          workspaceRef,
          "Lists",
          listId,
          "members",
          item.relationshipDocumentId,
        );

        batch.set(
          listMemberRef,
          {
            relationshipId: item.relationshipDocumentId,
            relationshipDocumentId: item.relationshipDocumentId,
            personKey: `reddit:${item.person.redditUsername.toLowerCase()}`,
            redditUsername: item.person.redditUsername,
            stage: item.person.stage,
            pipelineStage: item.person.stage,
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            addedByUid: authenticatedUserId,
            addedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }

      await batch.commit();

      identifyMixpanelUser(authenticatedUserId);

      for (const item of preparedChunk) {
        if (
          !item.isNewRelationship ||
          trackedNewRelationshipIds.has(item.relationshipDocumentId)
        ) {
          continue;
        }

        trackedNewRelationshipIds.add(item.relationshipDocumentId);

        trackMixpanel("Relationship Created", {
          userId: authenticatedUserId,
          relationshipId: item.relationshipDocumentId,
          redditUsername: item.person.redditUsername,
          source: "csv_import",
          relationshipOrigin: "csv_import",
          stage: item.person.stage,
        });
      }
    }
  }

  async function importCsvFile(file: File) {
    try {
      const csvRows = parseCsv(await file.text());

      if (csvRows.length < 2) {
        window.alert("This CSV does not contain any relationship rows.");
        return;
      }

      const headerIndexes = new Map(
        csvRows[0].map((header, index) => [normalizeCsvHeader(header), index]),
      );
      const importedPeople = csvRows
        .slice(1)
        .map((row, index): Person | null => {
          const redditUsername = normalizeRedditUsername(
            readCsvField(row, headerIndexes, [
              "Person",
              "Reddit username",
              "Reddit user",
              "Username",
              "Name",
            ]),
          );

          if (!redditUsername) return null;

          const importedStage = normalizeStage(
            readCsvField(row, headerIndexes, ["Stage", "Status"]),
          );
          const tags = readCsvField(row, headerIndexes, ["Tags", "Labels"])
            .split(/[;|,]/)
            .map((tag) => tag.trim())
            .filter(Boolean);

          return {
            id: `import-${Date.now()}-${index}-${redditUsername.toLowerCase()}`,
            redditUsername,
            whoTheyAre:
              readCsvField(row, headerIndexes, [
                "Who they are",
                "Role",
                "Job title",
                "Person type",
              ]) || "Profile not analyzed yet",
            stage: importedStage || "New",
            tags: Array.from(new Set(tags)),
            nextStep:
              readCsvField(row, headerIndexes, [
                "Next step",
                "Next action",
                "Recommended action",
              ]) || "Review relationship",
            lastInteraction: "No interaction",
            lastInteractionAtMs: 0,
            addedAtMs: 0,
            source:
              readCsvField(row, headerIndexes, [
                "Source",
                "Platform",
                "Channel",
              ]) || "Reddit",
            lastMessage:
              readCsvField(row, headerIndexes, [
                "Last message",
                "Message",
                "Notes",
              ]) || "Imported from CSV",
          };
        })
        .filter((person): person is Person => person !== null);

      if (importedPeople.length === 0) {
        window.alert(
          'No relationships were imported. Add a "Person" or "Reddit username" column.',
        );
        return;
      }

      setPeople((current) => {
        const byUsername = new Map(
          current.map((person) => [
            normalizeRedditUsername(person.redditUsername).toLowerCase(),
            person,
          ]),
        );

        for (const importedPerson of importedPeople) {
          const key = importedPerson.redditUsername.toLowerCase();
          const existing = byUsername.get(key);

          byUsername.set(
            key,
            existing
              ? {
                  ...existing,
                  ...importedPerson,
                  id: existing.id,
                  avatarUrl: existing.avatarUrl,
                  relationshipSummary: existing.relationshipSummary,
                  aiMessageCount: existing.aiMessageCount,
                }
              : importedPerson,
          );
        }

        const importedKeys = new Set(
          importedPeople.map((person) => person.redditUsername.toLowerCase()),
        );
        const next = [
          ...Array.from(byUsername.values()).filter((person) =>
            importedKeys.has(person.redditUsername.toLowerCase()),
          ),
          ...Array.from(byUsername.values()).filter(
            (person) => !importedKeys.has(person.redditUsername.toLowerCase()),
          ),
        ];

        visiblePeopleRef.current = next;
        return next;
      });

      await persistImportedPeople(importedPeople);
      window.alert(
        `${importedPeople.length} relationship${importedPeople.length === 1 ? "" : "s"} imported successfully.`,
      );
    } catch (error) {
      console.error("Relationships CSV could not be imported", error);
      window.alert("The CSV could not be imported. Check the file and try again.");
    } finally {
      if (importFileInputRef.current) importFileInputRef.current.value = "";
      setOpenMenu(null);
    }
  }

  function renderEditableText(
    person: Person,
    field: EditableField,
    value: string,
    options?: { muted?: boolean },
  ) {
    const editing =
      editingCell?.id === person.id && editingCell.field === field;

    if (editing) {
      return (
        <TextEditor
          value={value}
          onSave={(nextValue) => {
            updatePerson(
              person.id,
              field === "lastInteraction"
                ? { lastInteraction: nextValue, lastInteractionAtMs: 0 }
                : { [field]: nextValue },
            );
            setEditingCell(null);
          }}
        />
      );
    }

    return (
      <button
        type="button"
        onDoubleClick={() => setEditingCell({ id: person.id, field })}
        className={[
          "w-full truncate text-left text-[13px]",
          options?.muted ? "text-[#929498]" : "text-[#303236]",
        ].join(" ")}
        title={
          field === "redditUsername"
            ? undefined
            : `${value || "Empty"} — double-click to edit`
        }
      >
        {value || "—"}
      </button>
    );
  }

  function renderHeader(column: ColumnKey, isFirst: boolean) {
    return (
      <HeaderCell
        key={column}
        column={column}
        isFirst={isFirst}
        isDragging={draggingColumn === column && columnDragMoved}
        headerRef={(node) => {
          headerCellRefs.current[column] = node;
        }}
        onPointerDown={beginColumnDrag}
        onOpenMenu={openColumnActionsMenu}
        sortDirection={
          sortState?.column === column ? sortState.direction : undefined
        }
        onResize={resizeColumn}
        onReset={resetColumn}
      >
        {column === "person" ? (
          <>
            <Checkbox
              checked={allVisibleSelected}
              indeterminate={someVisibleSelected}
              label="Select all relationships"
              onChange={toggleAllVisible}
            />
            <span className="min-w-0 flex-1 truncate">Person</span>
            <button
              type="button"
              aria-label="Add relationship"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                setShowNewPersonModal(true);
              }}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#a2a4a7] hover:bg-black/[0.04] hover:text-[#55575b]"
              style={{ borderRadius: 6 }}
            >
              <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
            </button>
          </>
        ) : (
          <>
            <span className="shrink-0 text-[#8b8d91]">
              {getColumnIcon(column)}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {COLUMN_LABELS[column]}
            </span>
            {column === "whoTheyAre" ? (
              <button
                type="button"
                aria-label="Run AI profile enrichment"
                title="Run AI enrichment. Existing results are kept when the evidence has not changed."
                disabled={bulkProfileAnalysisRunning}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (!bulkProfileAnalysisRunning) {
                    void analyzeAllProfiles(false);
                  }
                }}
                className="relative z-[70] flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[6px] text-[#77797d] hover:bg-black/[0.045] hover:text-[#303236] disabled:cursor-wait disabled:opacity-45"
              >
                <Zap
                  className={[
                    "h-[13px] w-[13px]",
                    bulkProfileAnalysisRunning ? "animate-pulse" : "",
                  ].join(" ")}
                  strokeWidth={1.8}
                />
              </button>
            ) : null}
          </>
        )}
      </HeaderCell>
    );
  }

  function renderDataCell(
    person: Person,
    column: ColumnKey,
    rowBackground: string,
    isFirst: boolean,
  ) {
    if (column === "person") {
      const selected = selectedIds.has(person.id);

      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox
              checked={selected}
              label={`Select ${person.redditUsername}`}
              onChange={() => toggleRow(person.id)}
            />
            <button
              type="button"
              onClick={() => openPersonDetails(person)}
              className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
              onMouseEnter={(event) =>
                schedulePersonHoverCard(person, event.currentTarget)
              }
              onMouseLeave={scheduleHoverClose}
            >
              <NeutralPersonAvatar
                username={person.redditUsername}
                avatarUrl={person.avatarUrl}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                {person.redditUsername}
              </span>
            </button>
            <button
              type="button"
              aria-label={`Open comments for ${person.redditUsername}`}
              title="Open comments"
              onClick={() => openPersonDetails(person, "comments")}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
              style={{ borderRadius: 6 }}
            >
              <MessageCircle
                className="h-[12px] w-[12px]"
                strokeWidth={1.8}
              />
            </button>
          </div>
        </td>
      );
    }

    if (column === "whoTheyAre") {
      const usernameKey = normalizeRedditUsername(
        person.redditUsername,
      ).toLowerCase();
      const rowAnalysisRunning =
        profileAnalysisRunningUsernames.has(usernameKey);
      const rowAnalysisFailed =
        profileAnalysisFailedUsernames.has(usernameKey);
      const resolvedWhoTheyAre =
        resolveWhoTheyAreDisplay(person.whoTheyAre);
      const notEnriched =
        resolvedWhoTheyAre === "Not enriched" ||
        isPlaceholderWhoTheyAre(person.whoTheyAre);

      const runProfileButton = (
        <button
          type="button"
          aria-label={`Enrich u/${person.redditUsername}`}
          title="Run AI enrichment for this person"
          disabled={bulkProfileAnalysisRunning || rowAnalysisRunning}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            void analyzeProfile(person.redditUsername, false);
          }}
          className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[5px] text-[#8d8f93] hover:bg-black/[0.045] hover:text-[#303236] disabled:cursor-wait disabled:opacity-45"
        >
          <Zap
            className={[
              "h-[12px] w-[12px]",
              rowAnalysisRunning ? "animate-pulse" : "",
            ].join(" ")}
            strokeWidth={1.8}
          />
        </button>
      );

      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {bulkProfileAnalysisRunning &&
          isPlaceholderWhoTheyAre(person.whoTheyAre) ? (
            <div
              className="h-[10px] w-[92px] animate-pulse rounded-[4px] bg-[#ececef]"
              aria-label="Loading relationship profile"
            />
          ) : rowAnalysisFailed ? (
            <div className="flex min-w-0 items-center gap-[5px]">
              <span
                className="min-w-0 truncate text-[12.5px] text-[#9a9ca0]"
                title="The most recent enrichment attempt failed. You can try again."
              >
                Analysis unavailable
              </span>
              {runProfileButton}
            </div>
          ) : resolvedWhoTheyAre === "Profile unavailable" ? (
            <div className="flex min-w-0 items-center gap-[5px]">
              <span
                className="min-w-0 truncate text-[12.5px] text-[#9a9ca0]"
                title="Reddit profile is unavailable or no usable public profile evidence was found."
              >
                Profile unavailable
              </span>
              {runProfileButton}
            </div>
          ) : notEnriched ? (
            <div className="flex min-w-0 items-center gap-[5px]">
              <span
                className="min-w-0 truncate text-[12.5px] text-[#9a9ca0]"
                title="This relationship has not been enriched yet."
              >
                Not enriched
              </span>
              {runProfileButton}
            </div>
          ) : (
            renderEditableText(
              person,
              "whoTheyAre",
              resolvedWhoTheyAre,
              { muted: false },
            )
          )}
        </td>
      );
    }

    if (column === "stage") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] overflow-hidden border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {editingCell?.id === person.id && editingCell.field === "stage" ? (
            <select
              autoFocus
              value={person.stage}
              onChange={(event) => {
                updatePerson(person.id, {
                  stage: event.target.value as Stage,
                });
                setEditingCell(null);
              }}
              onBlur={() => setEditingCell(null)}
              className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] outline-none ring-2 ring-[#266df01a]"
              style={{ borderRadius: 6 }}
            >
              {STAGES.map((stage) => (
                <option key={stage} value={stage}>
                  {stage}
                </option>
              ))}
            </select>
          ) : (
            <button
              type="button"
              onDoubleClick={() =>
                setEditingCell({ id: person.id, field: "stage" })
              }
              className="flex w-full items-center truncate border-0 bg-transparent p-0 text-left shadow-none ring-0 outline-none"
              title="Double-click to edit"
            >
              <StagePill stage={person.stage} />
            </button>
          )}
        </td>
      );
    }

    if (column === "tags") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {editingCell?.id === person.id && editingCell.field === "tags" ? (
            <TextEditor
              value={person.tags.join(", ")}
              onSave={(value) => {
                updatePerson(person.id, {
                  tags: Array.from(
                    new Set(
                      value
                        .split(",")
                        .map((tag) => tag.trim())
                        .filter(Boolean),
                    ),
                  ),
                });
                setEditingCell(null);
              }}
            />
          ) : (
            <button
              type="button"
              onDoubleClick={() =>
                setEditingCell({ id: person.id, field: "tags" })
              }
              className="flex h-full w-full min-w-0 flex-nowrap items-center gap-[5px] overflow-hidden whitespace-nowrap text-left"
              title="Double-click to edit tags"
            >
              {person.tags.length ? (
                person.tags.map((tag) => <TagPill key={tag} tag={tag} />)
              ) : bulkProfileAnalysisRunning &&
                isPlaceholderWhoTheyAre(person.whoTheyAre) ? (
                <div className="flex items-center gap-[5px]">
                  <div className="h-[18px] w-[76px] animate-pulse rounded-[6px] bg-[#ececef]" />
                  <div className="h-[18px] w-[58px] animate-pulse rounded-[6px] bg-[#ececef]" />
                </div>
              ) : (
                <span className="text-[13px] text-[#9a9ca0]">—</span>
              )}
            </button>
          )}
        </td>
      );
    }

    if (column === "nextStep") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          {renderEditableText(person, "nextStep", person.nextStep, {
            muted: person.nextStep === "Review relationship",
          })}
        </td>
      );
    }

    if (column === "lastInteraction") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <span
            className={[
              "block truncate text-[13px]",
              getLastInteractionDisplay(person, relativeTimeNow) ===
              "No interaction"
                ? "text-[#9a9ca0]"
                : "text-[#24262b]",
            ].join(" ")}
          >
            {getLastInteractionDisplay(person, relativeTimeNow)}
          </span>
        </td>
      );
    }

    if (column === "addedAt") {
      return (
        <td
          key={column}
          className={[
            "h-[36px] border-b border-r border-[#ececef] px-[10px]",
            isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
            rowBackground,
          ].join(" ")}
        >
          <span
            className={[
              "block truncate text-[13px]",
              person.addedAtMs ? "text-[#24262b]" : "text-[#9a9ca0]",
            ].join(" ")}
            title={
              person.addedAtMs
                ? new Date(person.addedAtMs).toLocaleString()
                : "Added time was not recorded"
            }
          >
            {getAddedDisplay(person, relativeTimeNow)}
          </span>
        </td>
      );
    }

    return (
      <td
        key={column}
        className={[
          "h-[36px] border-b border-r border-[#ececef] px-[10px]",
          isFirst ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]" : "",
          rowBackground,
        ].join(" ")}
      >
        {renderEditableText(person, "source", person.source, {
          muted: !person.source,
        })}
      </td>
    );
  }

  const pipelineGroups = useMemo(
    () =>
      STAGES.map((stage) => ({
        stage,
        people: rows.filter((person) => person.stage === stage),
      })),
    [rows],
  );

  const PIPELINE_STAGE_DOTS: Record<string, string> = {
    New: "#D4D4D8",
    Contacted: "#8B9CF6",
    Replied: "#D89A4A",
    Interested: "#F2B51D",
    Qualified: "#34B75B",
    "Call booked": "#C084FC",
    Customer: "#4593E6",
    Unqualified: "#E65036",
  };

  const renderPipelineCard = (person: Person) => {
    const isDragging = draggingPipelinePersonId === person.id;
    const redditUsername = normalizeRedditUsername(
      person.redditUsername,
    );
    const redditLabel = `u/${redditUsername}`;
    const redditProfileUrl =
      `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`;
    const roleLabel = resolveWhoTheyAreDisplay(person.whoTheyAre);
    const addedLabel = getAddedDisplay(person, relativeTimeNow);

    return (
      <article
        key={person.id}
        draggable
        onDragStart={(event) => {
          setDraggingPipelinePersonId(person.id);
          setPipelineMoveError("");
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData("text/plain", person.id);
        }}
        onDragEnd={() => {
          setDraggingPipelinePersonId(null);
          setDragOverPipelineStage(null);
        }}
        onClick={() => openPersonDetails(person)}
        className={[
          "group relative select-none rounded-[8px] border border-[#E2E2E2] bg-white p-[8px]",
          "shadow-[0_1px_2px_rgba(0,0,0,0.035)] transition-[border-color,box-shadow,opacity]",
          "hover:border-[#D5D5D5] hover:shadow-[0_2px_6px_rgba(0,0,0,0.055)]",
          isDragging ? "cursor-grabbing opacity-20" : "cursor-grab opacity-100",
        ].join(" ")}
      >
        <div
          className="absolute right-2 top-2 flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();

              const currentIndex = STAGES.indexOf(person.stage);
              const nextStage =
                STAGES[Math.min(currentIndex + 1, STAGES.length - 1)];

              if (nextStage && nextStage !== person.stage) {
                void movePipelinePersonToStage(person, nextStage);
              }
            }}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
            aria-label="Move to next stage"
          >
            <ArrowRight className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openPersonDetails(person);
            }}
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A1A1AA] hover:bg-[#F5F5F5] hover:text-[#181925]"
            aria-label="Open relationship"
          >
            <MoreHorizontal className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex min-w-0 items-center gap-2 pr-14">
          <NeutralPersonAvatar
            username={person.redditUsername}
            avatarUrl={person.avatarUrl}
            size={18}
          />

          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              openPersonDetails(person);
            }}
            className="min-w-0 truncate text-left text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px] hover:text-[#4F3BF4]"
            title={`Open ${redditLabel}`}
          >
            {redditLabel}
          </button>
        </div>

        <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
          <div className="flex items-center gap-2">
            <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[#777]">
              <ArrowRight className="h-2.5 w-2.5" />
            </span>
            <span className="truncate">
              {person.nextStep || "Review opportunity"}
            </span>
          </div>

          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
            <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{redditLabel}</span>
          </div>

          <a
            href={redditProfileUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666] hover:text-[#4F3BF4]"
          >
            <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
            <span className="truncate">{redditProfileUrl}</span>
          </a>

          {roleLabel && roleLabel !== "—" ? (
            <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
              <FileText className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
              <span className="truncate">{roleLabel}</span>
            </div>
          ) : null}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex h-[20px] items-center rounded-[5px] border border-[#F0D6CF] bg-[#FBEDE9] px-2 text-[10.5px] font-semibold text-[#8A493D]">
                {person.source || "Reddit"}
              </span>
            </div>

            <span className="flex shrink-0 items-center gap-1 text-[11px] text-[#9A9AA3]">
              <Calendar className="h-3 w-3 shrink-0" />
              <span className="truncate">
                {addedLabel === "—" ? "No activity" : addedLabel}
              </span>
            </span>
          </div>
        </div>
      </article>
    );
  };

  const renderPipelineBoard = () => (
    <div className="hide-scrollbar relative h-full min-h-0 flex-1 overflow-auto bg-[#FAFAFA] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      {workspaceLoadError && rows.length === 0 ? (
        <div className="mx-6 mt-3 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
          {workspaceLoadError}
        </div>
      ) : null}

      {pipelineMoveError ? (
        <div className="mx-6 mt-3 rounded-[8px] border border-[#f0d6d2] bg-[#fff8f7] px-3 py-2 text-[12px] font-medium text-[#9a4f46]">
          {pipelineMoveError}
        </div>
      ) : null}

      <div
        className="inline-flex h-full min-h-full space-x-0 px-[4px] pb-0 pt-[6px] align-top md:pl-[24px] md:pr-[8px]"
        style={{ minWidth: `${Math.max(1, STAGES.length) * 246 + 32}px` }}
      >
        {relationshipsLoading || listMetadataLoading
          ? STAGES.map((stage, index) => (
              <div
                key={`${stage}-loading`}
                className="flex h-full w-[246px] shrink-0 flex-col bg-[#FAFAFA] px-1.5"
              >
                <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className="h-[9px] w-[9px] shrink-0 rounded-full"
                      style={{
                        backgroundColor:
                          PIPELINE_STAGE_DOTS[stage] || "#94A3B8",
                      }}
                    />
                    <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
                      {stage}
                    </span>
                    <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
                      0
                    </span>
                  </div>
                </div>

                <div className="mb-[7px] flex h-[32px] items-center gap-2 rounded-[6px] border border-[#ECECEC] bg-white px-3 text-[12px] font-medium text-[#B8B8BE]">
                  <Plus className="h-3.5 w-3.5 text-[#C9C9CF]" />
                  Create opportunity
                </div>

                <div className="flex flex-col gap-2 pb-4">
                  {Array.from({
                    length: index === 0 ? 3 : index === 1 ? 2 : 1,
                  }).map((_, cardIndex) => (
                    <div
                      key={`${stage}-shimmer-${cardIndex}`}
                      className="rounded-[10px] border border-[#E9E9E9] bg-white p-[10px] shadow-[0_1px_2px_rgba(24,25,37,0.04)]"
                    >
                      <div className="flex items-center gap-2">
                        <div className="h-[18px] w-[18px] shrink-0 animate-pulse rounded-[5px] bg-[#EFEFF2]" />
                        <div className="h-3.5 w-[96px] animate-pulse rounded-full bg-[#EFEFF2]" />
                      </div>
                      <div className="mt-3 space-y-2">
                        <div className="h-3 w-[92px] animate-pulse rounded-full bg-[#F1F1F3]" />
                        <div className="h-3 w-[118px] animate-pulse rounded-full bg-[#F1F1F3]" />
                        <div className="h-3 w-[84px] animate-pulse rounded-full bg-[#F1F1F3]" />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="sticky bottom-0 mt-auto flex h-[36px] shrink-0 items-center justify-center bg-[#FAFAFA] px-2 text-[12px] font-medium text-[#C0C0C6]">
                  <span>+ Add summary</span>
                </div>
              </div>
            ))
          : pipelineGroups.map(({ stage, people: stagePeople }) => {
              const isDropTarget =
                dragOverPipelineStage === stage &&
                Boolean(draggingPipelinePersonId);

              return (
                <section
                  key={stage}
                  onDragOver={(event) => {
                    if (!draggingPipelinePersonId) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDragOverPipelineStage(stage);
                  }}
                  onDragEnter={(event) => {
                    if (!draggingPipelinePersonId) return;
                    event.preventDefault();
                    setDragOverPipelineStage(stage);
                  }}
                  onDrop={(event) => {
                    event.preventDefault();

                    const draggedId =
                      draggingPipelinePersonId ||
                      event.dataTransfer.getData("text/plain");

                    const person = rows.find(
                      (item) => item.id === draggedId,
                    );

                    if (person) {
                      void movePipelinePersonToStage(person, stage);
                    } else {
                      setDraggingPipelinePersonId(null);
                      setDragOverPipelineStage(null);
                    }
                  }}
                  className={[
                    "relative flex h-full w-[246px] shrink-0 flex-col overflow-x-hidden px-1.5 transition-colors duration-150",
                    isDropTarget
                      ? "bg-[#F7F7FF] ring-1 ring-inset ring-[#DAD7FF]"
                      : "bg-[#FAFAFA]",
                  ].join(" ")}
                >
                  <div className="mb-[3px] flex h-[34px] items-center justify-between rounded-[8px] px-1.5 py-1.5 hover:bg-[#F5F5F5]">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-[12px] w-[12px] shrink-0 rounded-full border border-white shadow-[0_0_0_1px_rgba(0,0,0,0.10)]"
                        style={{
                          backgroundColor:
                            PIPELINE_STAGE_DOTS[stage] || "#94A3B8",
                        }}
                      />
                      <span className="truncate text-[12px] font-semibold text-[#343434]">
                        {stage}
                      </span>
                      <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#777]">
                        {stagePeople.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={openRelationshipPicker}
                        className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8A8A8F] hover:bg-[#F5F5F5] hover:text-[#181925]"
                        aria-label={`Add relationship to ${stage}`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#B1B1B7] hover:bg-[#F5F5F5] hover:text-[#181925]"
                        aria-label={`${stage} column actions`}
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={openRelationshipPicker}
                    className="mb-[7px] flex h-[32px] w-full items-center gap-2 rounded-[6px] border border-[#E2E2E2] bg-white px-3 text-left text-[12px] font-medium text-[#777] shadow-[0_1px_2px_rgba(0,0,0,0.02)] hover:border-[#D8D8D8] hover:bg-[#F8F8F8] hover:text-[#333]"
                  >
                    <Plus className="h-3.5 w-3.5 text-[#999]" />
                    Create opportunity
                  </button>

                  <div className="flex flex-col gap-[7px] pb-4">
                    {stagePeople.map(renderPipelineCard)}
                  </div>

                  <div className="sticky bottom-0 mt-auto shrink-0 bg-[#FAFAFA]">
                    <button
                      type="button"
                      className="flex h-[36px] w-full items-center justify-center rounded-[6px] px-2 text-[12px] font-medium text-[#8A8A8A] transition-colors hover:bg-[#F2F2F2] hover:text-[#343434]"
                    >
                      <span>+ Add summary</span>
                    </button>
                  </div>
                </section>
              );
            })}
      </div>
    </div>
  );

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#FAFAFA] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => {
        setOpenMenu(null);
        setColumnMenu(null);
        setAddColumnMenu(null);
      }}
    >
      <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex min-w-0 items-center gap-[8px]">
          <button
            type="button"
            aria-label="Toggle sidebar"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#4f5155] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <PanelLeft className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>

          <div className="flex min-w-0 items-center gap-[7px]">
            <UsersRound className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
            <h1 className="truncate text-[14px] font-[500] text-[#26272a]">
              {listMeta?.name || (listMetadataLoading ? "Loading…" : "Relationships")}
            </h1>
          </div>

          <button
            type="button"
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#e1e2e4] bg-[#f3f3f3] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#ededed]"
            style={{ borderRadius: 6 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            {listMeta?.view === "pipeline"
              ? "Pipeline"
              : listMeta?.view === "watchlist"
                ? "Watchlist"
                : "Table"}
          </button>

          <button
            type="button"
            aria-label="Add view"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#77797d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <input
              ref={importFileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                if (file) void importCsvFile(file);
              }}
            />

            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "import" ? null : "import",
                )
              }
              className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[8px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.035]"
              style={{ borderRadius: 6 }}
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "import" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-[#dedfe2] bg-white p-[5px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
                style={{ borderRadius: 8 }}
              >
                <button
                  type="button"
                  onClick={() => {
                    setOpenMenu(null);
                    importFileInputRef.current?.click();
                  }}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={exportCurrentView}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Export current view
                </button>
                <button
                  type="button"
                  onClick={downloadImportTemplate}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Download template
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={openRelationshipPicker}
            className="inline-flex h-[30px] items-center gap-[6px] bg-white px-[10px] text-[13px] font-[500] text-[#26272a] hover:bg-[#f6f6f6]"
            style={{ borderRadius: 6 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Create relationship
          </button>
        </div>
      </header>

      <div className="relative flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "filter" ? null : "filter",
                )
              }
              className={[
                "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500]",
                stageFilters.length > 0 || openMenu === "filter"
                  ? "border-[#d7d8da] bg-[#f2f2f2] text-[#252629]"
                  : "border-[#e1e2e4] bg-white text-[#303236] hover:bg-[#f6f6f6]",
              ].join(" ")}
              style={{ borderRadius: 6 }}
            >
              <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Filter
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-[#dedfe2] bg-white p-[6px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
                style={{ borderRadius: 8 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Stage
                  </span>
                  {stageFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setStageFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => toggleStageFilter(stage)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        stageFilters.includes(stage)
                          ? "border-[#3f4145] bg-[#3f4145] text-white"
                          : "border-[#d8d9dc] bg-white text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {stage}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div
            className="flex items-center"
            onClick={(event) => event.stopPropagation()}
          >
            {isSearchOpen ? (
              <div
                className="flex h-[30px] w-[250px] items-center gap-[7px] border border-[#d6d7d9] bg-white px-[8px]"
                style={{ borderRadius: 6 }}
              >
                <Search
                  className="h-[14px] w-[14px] shrink-0 text-[#73767b]"
                  strokeWidth={1.8}
                />

                <input
                  ref={searchInputRef}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") {
                      setSearchQuery("");
                      setIsSearchOpen(false);
                    }
                  }}
                  placeholder="Search relationships..."
                  aria-label="Search relationships"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#9a9ca0]"
                />

                <button
                  type="button"
                  aria-label="Close relationship search"
                  onClick={() => {
                    setSearchQuery("");
                    setIsSearchOpen(false);
                  }}
                  className="flex h-[20px] w-[20px] shrink-0 items-center justify-center text-[#8a8c90] hover:bg-black/[0.04] hover:text-[#303236]"
                  style={{ borderRadius: 5 }}
                >
                  <X className="h-[12px] w-[12px]" strokeWidth={1.8} />
                </button>
              </div>
            ) : (
              <button
                type="button"
                aria-label="Search relationships"
                onClick={() => {
                  setOpenMenu(null);
                  setIsSearchOpen(true);

                  window.requestAnimationFrame(() => {
                    searchInputRef.current?.focus();
                  });
                }}
                className="flex h-[30px] w-[30px] items-center justify-center border border-[#e1e2e4] bg-white text-[#303236] hover:bg-[#f6f6f6]"
                style={{ borderRadius: 6 }}
              >
                <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
            )}
          </div>
        </div>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() =>
              setOpenMenu((current) => (current === "view" ? null : "view"))
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#e1e2e4] bg-white px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#f6f6f6]"
            style={{ borderRadius: 6 }}
          >
            <SlidersHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-50 w-[230px] border border-[#dedfe2] bg-white p-[6px] shadow-[0_10px_26px_rgba(16,17,18,0.12)]"
              style={{ borderRadius: 8 }}
            >
              <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                {listMeta?.view === "pipeline"
                  ? "Pipeline settings"
                  : "Table settings"}
              </div>
              <button
                type="button"
                onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Reset column widths
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Refresh relationships
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#FAFAFA]">
        {listMetadataLoading ? (
          <div className="flex h-full w-full items-center justify-center bg-[#FAFAFA] text-[13px] text-[#8a8c90]">
            Loading list view…
          </div>
        ) : listMeta?.view === "pipeline" ? (
          renderPipelineBoard()
        ) : listMeta ? (
        <>
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setPersonHoverCard(null);
          }}
          className={[
            "h-full w-full bg-[#FAFAFA] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden",
            !relationshipsLoading &&
            !listMetadataLoading &&
            !workspaceLoadError &&
            rows.length === 0
              ? "overflow-hidden"
              : "overflow-auto",
          ].join(" ")}
          style={{ paddingBottom: 36 }}
        >
          <table
          className="table-fixed border-separate border-spacing-0 text-[13px]"
          style={{ width: totalTableWidth, minWidth: "100%" }}
        >
          <colgroup>
            {visibleColumnOrder.map((column) => (
              <col key={column} style={{ width: columnWidths[column] }} />
            ))}
            <col style={{ width: 340 }} />
          </colgroup>

          <thead className="sticky top-0 z-40 bg-[#FAFAFA]">
            <tr>
              {visibleColumnOrder.map((column, index) =>
                renderHeader(column, index === 0),
              )}
              <th className="h-[40px] border-b border-[#ececef] bg-[#FAFAFA] px-[12px] text-left font-[450] text-[#77797d]">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    openAddColumnPicker(event.currentTarget);
                  }}
                  className="inline-flex items-center gap-[7px] text-[13px] hover:text-[#303236]"
                >
                  <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Add column
                </button>
              </th>
            </tr>
          </thead>

          <tbody>
            {workspaceLoadError && rows.length === 0 ? (
              <tr>
                <td
                  colSpan={visibleColumnOrder.length + 1}
                  className="h-[90px] border-b border-[#ececef] bg-[#FAFAFA] px-[18px] text-[13px] text-[#b42318]"
                >
                  {workspaceLoadError}
                </td>
              </tr>
            ) : relationshipsLoading
              ? Array.from({ length: 12 }).map((_, index) => (
                  <tr key={`relationship-skeleton-${index}`}>
                    {visibleColumnOrder.map((column, cellIndex) => {
                      const width = columnWidths[column];
                      return (
                        <td
                          key={column}
                          className="h-[36px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px]"
                          style={{ width }}
                        >
                          <div
                            className="h-[10px] animate-pulse rounded-[4px] bg-[#ececef]"
                            style={{
                              width: `${Math.max(42, Math.min(130, width * (0.28 + ((index + cellIndex) % 4) * 0.08)))}px`,
                            }}
                          />
                        </td>
                      );
                    })}
                    <td className="h-[36px] border-b border-[#ececef] bg-[#FAFAFA]" />
                  </tr>
                ))
              : rows.length === 0
                ? null
                : rows.map((person) => {
                  const selected = selectedIds.has(person.id);
                  const rowBackground = selected
                    ? "bg-[#f3f1ff]"
                    : "bg-[#FAFAFA]";

                  return (
                    <tr
                      key={person.id}
                      className={[
                        "group",
                        selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                      ].join(" ")}
                    >
                      {visibleColumnOrder.map((column, index) =>
                        renderDataCell(
                          person,
                          column,
                          rowBackground,
                          index === 0,
                        ),
                      )}

                      <td
                        className={[
                          "h-[36px] border-b border-[#ececef]",
                          selected ? "bg-[#f3f1ff]" : "bg-[#FAFAFA]",
                        ].join(" ")}
                      />
                    </tr>
                  );
                })}
          </tbody>
        </table>
        </div>

        {!relationshipsLoading &&
        !listMetadataLoading &&
        !workspaceLoadError &&
        rows.length === 0 ? (
          <div className="absolute inset-x-0 top-[40px] z-30 flex justify-center bg-[#FAFAFA] pt-[28px]">
            <div className="w-full max-w-[420px] px-4 text-center">
              <div className="text-[14px] font-[550] text-[#303236]">
                This list is empty
              </div>
              <div className="mt-1 text-[12.5px] leading-5 text-[#8a8c90]">
                Add only the relationships you want in{" "}
                {listMeta?.name || "this list"}.
              </div>
              <button
                type="button"
                onClick={openRelationshipPicker}
                className="mt-4 inline-flex h-[30px] items-center gap-[6px] rounded-[6px] border border-[#dedfe2] bg-white px-[10px] text-[13px] font-[500] text-[#303236] hover:bg-[#f6f6f6]"
              >
                <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                Add relationship
              </button>
            </div>
          </div>
        ) : null}

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-[#FAFAFA]"
          aria-label="Table calculations"
        >
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${visibleColumnOrder
                .map((column) => `${columnWidths[column]}px`)
                .join(" ")} 340px`,
            }}
          >
            {visibleColumnOrder.map((column, index) => (
              <div
                key={column}
                className={[
                  "flex h-[36px] items-center border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-[13px]",
                  index === 0
                    ? "justify-end text-right font-[500] text-[#4e5054]"
                    : "justify-center text-center text-[#8a8c90]",
                ].join(" ")}
              >
                {index === 0
                  ? workspaceLoadError && rows.length === 0
                    ? "Load error"
                    : relationshipsLoading || listMetadataLoading
                      ? "Loading…"
                      : `${rows.length} count`
                  : "+ Add calculation"}
              </div>
            ))}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>
        </div>
        </>
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-[#FAFAFA] text-[13px] text-[#8a8c90]">
            This list could not be loaded.
          </div>
        )}
      </div>

      {selectedIds.size > 0 && listMeta?.view !== "pipeline" ? (
        <div
          className="pointer-events-auto absolute bottom-[62px] left-1/2 z-50 flex -translate-x-1/2 items-center border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_4px_12px_-2px_rgba(24,41,75,0.16),0_4px_8px_-4px_rgba(28,40,64,0.12)]"
          style={{ borderRadius: 14 }}
        >
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="flex h-[30px] items-center gap-[6px] px-[7px] text-[13px] text-[#55575b] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            <span
              className="inline-flex h-[20px] min-w-[20px] items-center justify-center bg-[#F0E7FF] px-[6px] text-[11px] font-[500] leading-none text-[#7142B7]"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />
          {["Add to list", "Prepare outreach", "Run workflow"].map((label) => (
            <button
              key={label}
              type="button"
              className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
              style={{ borderRadius: 7 }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="flex h-[30px] items-center gap-[5px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            More
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
        </div>
      ) : null}

      <div
        ref={dropIndicatorRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[310] w-[2px] bg-[#8677ff] opacity-0 shadow-[0_0_0_1px_rgba(134,119,255,0.18)]"
        style={{
          transform: "translate3d(-10000px, -10000px, 0)",
          willChange: "transform",
        }}
      />

      <div
        ref={dragPreviewRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[300] flex h-[40px] items-center gap-[7px] overflow-hidden rounded-[8px] border border-[#d9d2ff] bg-[#FAFAFA]/95 px-[10px] text-[13px] font-[500] text-[#4f3fa4] opacity-0 shadow-[0_10px_24px_rgba(28,40,64,0.18)] backdrop-blur-sm"
        style={{
          transform: "translate3d(-10000px, -10000px, 0)",
          transition: "opacity 80ms ease",
          willChange: "transform",
        }}
      >
        <GripVertical className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
        <span className="min-w-0 flex-1 truncate">
          {draggingColumn ? COLUMN_LABELS[draggingColumn] : ""}
        </span>
      </div>

      {columnMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              role="menu"
              aria-label={`${COLUMN_LABELS[columnMenu.column]} column actions`}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[400] w-[194px] rounded-[10px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] text-[#4f5155] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{
                top: columnMenu.top,
                left: columnMenu.left,
              }}
            >
              {columnMenu.column === "whoTheyAre" ? (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={bulkProfileAnalysisRunning}
                    onClick={() => {
                      setColumnMenu(null);
                      void analyzeAllProfiles(false);
                    }}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-40"
                    title="Keep existing results and analyze only new or changed evidence"
                  >
                    <Zap className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                    <span className="min-w-0 flex-1 truncate">Run / update all</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    disabled={bulkProfileAnalysisRunning || selectedIds.size === 0}
                    onClick={() => {
                      setColumnMenu(null);
                      void analyzeSelectedProfiles();
                    }}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
                    title={
                      selectedIds.size > 0
                        ? "Run the AI enrichment for the selected rows"
                        : "Select one or more rows first"
                    }
                  >
                    <Zap className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                    <span className="min-w-0 flex-1 truncate">
                      Run selected ({selectedIds.size})
                    </span>
                  </button>

                  <div className="px-[8px] pb-[6px] pt-[4px] text-[10.5px] leading-[15px] text-[#92949a]">
                    Existing AI results are kept when the evidence has not changed.
                  </div>

                  <div className="my-[4px] h-px bg-[#e5e6e8]" />
                </>
              ) : null}

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSortState({
                    column: columnMenu.column,
                    direction: "asc",
                  });
                  setColumnMenu(null);
                }}
                className={[
                  "flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]",
                  sortState?.column === columnMenu.column &&
                  sortState.direction === "asc"
                    ? "bg-black/[0.035] text-[#303236]"
                    : "",
                ].join(" ")}
              >
                <ArrowUp className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Sort ascending</span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "asc" ? (
                  <Check className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                ) : null}
              </button>

              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setSortState({
                    column: columnMenu.column,
                    direction: "desc",
                  });
                  setColumnMenu(null);
                }}
                className={[
                  "flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]",
                  sortState?.column === columnMenu.column &&
                  sortState.direction === "desc"
                    ? "bg-black/[0.035] text-[#303236]"
                    : "",
                ].join(" ")}
              >
                <ArrowDown className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Sort descending</span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "desc" ? (
                  <Check className="h-[13px] w-[13px] shrink-0" strokeWidth={2} />
                ) : null}
              </button>

              <div className="my-[4px] h-px bg-[#e5e6e8]" />

              <button
                type="button"
                role="menuitem"
                disabled={activeColumnMenuIndex <= 0}
                onClick={() => moveColumnOneStep(columnMenu.column, "left")}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowLeft className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Move left</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={
                  activeColumnMenuIndex === -1 ||
                  activeColumnMenuIndex >= visibleColumnOrder.length - 1
                }
                onClick={() => moveColumnOneStep(columnMenu.column, "right")}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowRight className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Move right</span>
              </button>

              <div className="my-[4px] h-px bg-[#e5e6e8]" />

              <button
                type="button"
                role="menuitem"
                disabled={
                  columnMenu.column === "person" ||
                  visibleColumnOrder.length <= 1
                }
                onClick={() => hideColumn(columnMenu.column)}
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <EyeOff className="h-[15px] w-[15px] shrink-0" strokeWidth={1.8} />
                <span className="min-w-0 flex-1 truncate">Hide column</span>
              </button>
            </div>,
            document.body,
          )
        : null}

      {addColumnMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              role="menu"
              aria-label="Add column"
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[400] w-[220px] rounded-[10px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] text-[#4f5155] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{
                top: addColumnMenu.top,
                left: addColumnMenu.left,
              }}
            >
              {hiddenColumnItems.length > 0 ? (
                hiddenColumnItems.map((column) => (
                  <button
                    key={column}
                    type="button"
                    role="menuitem"
                    onClick={() => showColumn(column)}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]"
                  >
                    <span className="shrink-0 text-[#77797d]">
                      {getColumnIcon(column)}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {COLUMN_LABELS[column]}
                    </span>
                  </button>
                ))
              ) : (
                <div className="px-[8px] py-[9px] text-[12px] text-[#8a8c90]">
                  All People columns are visible.
                </div>
              )}
            </div>,
            document.body,
          )
        : null}

      {personHoverCard && typeof document !== "undefined"
        ? createPortal(
            <PersonHoverCard
              card={personHoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenPerson={openPersonDetails}
              onOpenEvidence={openPersonEvidence}
              onPrepareListMenu={preparePersonListMenu}
              onAddToList={addPersonToList}
              onAddWatchlist={addPersonToWatchlist}
              relationshipLists={relationshipLists}
              listMembershipIds={
                listMenuPerson &&
                normalizeRedditUsername(
                  listMenuPerson.redditUsername,
                ).toLowerCase() ===
                  normalizeRedditUsername(
                    personHoverCard.person.redditUsername,
                  ).toLowerCase()
                  ? listMenuMembershipIds
                  : new Set<string>(listId ? [listId] : [])
              }
              listMembershipLoading={
                Boolean(listMenuLoading) &&
                Boolean(listMenuPerson) &&
                normalizeRedditUsername(
                  listMenuPerson?.redditUsername || "",
                ).toLowerCase() ===
                  normalizeRedditUsername(
                    personHoverCard.person.redditUsername,
                  ).toLowerCase()
              }
              listActionLoadingId={listActionLoadingId}
              isWatchlisted={watchlistedUsernames.has(
                normalizeRedditUsername(
                  personHoverCard.person.redditUsername,
                ).toLowerCase(),
              )}
            />,
            document.body,
          )
        : null}

      {showNewPersonModal ? (
        <div
          role="presentation"
          onMouseDown={closeRelationshipPicker}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/[0.16] p-[20px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-person-title"
            onMouseDown={(event) => event.stopPropagation()}
            className="w-full max-w-[560px] overflow-hidden border border-[#dddddf] bg-white shadow-[0_18px_60px_rgba(16,17,18,0.18)]"
            style={{ borderRadius: 8 }}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px]">
                <span className="flex h-[20px] w-[20px] items-center justify-center text-[#6f7175]">
                  <UserRound className="h-[14px] w-[14px]" strokeWidth={2} />
                </span>
                <h2
                  id="new-person-title"
                  className="text-[14px] font-[600] text-[#26272a]"
                >
                  Add relationship
                </h2>
              </div>
              <button
                type="button"
                onClick={closeRelationshipPicker}
                disabled={relationshipCreating}
                className="flex h-[24px] w-[24px] items-center justify-center text-[#6f7175] hover:bg-black/[0.04] disabled:opacity-50"
                style={{ borderRadius: 5 }}
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="border-b border-[#ececef] px-[14px] pb-[12px] pt-[13px]">
              <p className="mb-[10px] text-[12px] leading-[18px] text-[#77797d]">
                Choose someone from an existing conversation or your opportunity
                feed. New relationships cannot be created from a random username.
              </p>

              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-[10px] top-1/2 h-[14px] w-[14px] -translate-y-1/2 text-[#9a9ca0]"
                  strokeWidth={1.8}
                />
                <input
                  autoFocus
                  value={relationshipCandidateQuery}
                  onChange={(event) =>
                    setRelationshipCandidateQuery(event.target.value)
                  }
                  placeholder="Search people from conversations and opportunities"
                  className="h-[34px] w-full border border-[#dcdde0] bg-white pl-[32px] pr-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#9a9ca0] focus:border-[#b9bbbf]"
                  style={{ borderRadius: 6 }}
                />
              </div>

              <div className="mt-[9px] flex items-center gap-[6px]">
                {([
                  ["all", "All"],
                  ["conversation", "Conversations"],
                  ["opportunity", "Opportunity feed"],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setRelationshipCandidateSource(value)}
                    className={[
                      "h-[28px] px-[9px] text-[12px] font-[500]",
                      relationshipCandidateSource === value
                        ? "bg-[#f1f1f1] text-[#252629]"
                        : "bg-transparent text-[#67696d] hover:bg-[#f6f6f6]",
                    ].join(" ")}
                    style={{ borderRadius: 6 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="max-h-[360px] min-h-[250px] overflow-y-auto p-[7px]">
              {relationshipCandidateError ? (
                <div className="m-[7px] rounded-[8px] border border-[#efd7d2] bg-[#fff7f5] px-[10px] py-[9px] text-[12px] text-[#8b3b2e]">
                  {relationshipCandidateError}
                </div>
              ) : null}

              {relationshipCandidatesLoading &&
              availableRelationshipCandidates.length === 0 ? (
                <div className="flex min-h-[220px] items-center justify-center text-[13px] text-[#8a8c90]">
                  Loading people from conversations and opportunity feed…
                </div>
              ) : availableRelationshipCandidates.length > 0 ? (
                <div className="space-y-[2px]">
                  {availableRelationshipCandidates.map((candidate) => {
                    const selected =
                      selectedRelationshipCandidate?.id === candidate.id;
                    const sourceLabel =
                      candidate.origin === "conversation"
                        ? "Conversation"
                        : "Opportunity feed";

                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => setSelectedRelationshipCandidate(candidate)}
                        onDoubleClick={() => {
                          setSelectedRelationshipCandidate(candidate);
                        }}
                        className={[
                          "flex min-h-[54px] w-full items-center gap-[10px] px-[9px] py-[7px] text-left transition-colors",
                          selected
                            ? "bg-[#f2f2f2]"
                            : "hover:bg-black/[0.03]",
                        ].join(" ")}
                        style={{ borderRadius: 6 }}
                      >
                        <NeutralPersonAvatar
                          username={candidate.redditUsername}
                          avatarUrl={candidate.avatarUrl}
                          size={30}
                        />
                        <span className="min-w-0 flex-1">
                          <span className="flex min-w-0 items-center gap-[7px]">
                            <span className="truncate text-[13px] font-[550] text-[#303236]">
                              u/{candidate.redditUsername}
                            </span>
                            <span
                              className={[
                                "inline-flex h-[20px] shrink-0 items-center justify-center rounded-[5px] px-[7px] text-[11px] font-[500] leading-none",
                                candidate.origin === "conversation"
                                  ? "bg-[#DFF4FA] text-[#176C8A]"
                                  : "bg-[#F0E7FF] text-[#7142B7]",
                              ].join(" ")}
                            >
                              {sourceLabel}
                            </span>
                          </span>
                          <span className="mt-[2px] block truncate text-[12px] text-[#888a8e]">
                            {candidate.contextLabel}
                          </span>
                        </span>
                        <span
                          className={[
                            "flex h-[18px] w-[18px] shrink-0 items-center justify-center border",
                            selected
                              ? "border-[#7A74FF] bg-[#7A74FF] text-white"
                              : "border-[#d8d9dc] bg-white text-transparent",
                          ].join(" ")}
                          style={{ borderRadius: 4 }}
                        >
                          <Check className="h-[11px] w-[11px]" strokeWidth={2.4} />
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="flex min-h-[220px] flex-col items-center justify-center px-[28px] text-center">
                  <UserRound className="mb-[8px] h-[22px] w-[22px] text-[#a2a4a7]" strokeWidth={1.6} />
                  <div className="text-[13px] font-[550] text-[#4f5155]">
                    No available people found
                  </div>
                  <p className="mt-[4px] max-w-[330px] text-[12px] leading-[18px] text-[#8a8c90]">
                    People appear here after a conversation or after they are
                    discovered in an opportunity feed.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center justify-between gap-[10px] border-t border-[#ececef] px-[14px] py-[11px]">
              <span className="min-w-0 truncate text-[12px] text-[#8a8c90]">
                {selectedRelationshipCandidate
                  ? `Selected: u/${selectedRelationshipCandidate.redditUsername}`
                  : "Select one person to add"}
              </span>
              <div className="flex shrink-0 items-center gap-[7px]">
                <button
                  type="button"
                  onClick={closeRelationshipPicker}
                  disabled={relationshipCreating}
                  className="h-[30px] bg-white px-[10px] text-[13px] font-[500] text-[#3f4145] hover:bg-[#f6f6f6] disabled:opacity-50"
                  style={{ borderRadius: 6 }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void createRelationshipFromCandidate()}
                  disabled={!selectedRelationshipCandidate || relationshipCreating}
                  className="h-[30px] bg-[#f1f1f1] px-[11px] text-[13px] font-[550] text-[#292a2d] hover:bg-[#e9e9e9] disabled:cursor-not-allowed disabled:bg-[#f5f5f5] disabled:text-[#a2a4a7]"
                  style={{ borderRadius: 6 }}
                >
                  {relationshipCreating ? "Adding…" : "Add relationship"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}


