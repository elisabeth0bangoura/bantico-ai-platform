"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  setDoc,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
  where,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import {
  Activity,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  BookmarkPlus,
  Check,
  ChevronDown,
  CircleDot,
  Clock3,
  ExternalLink,
  Eye,
  EyeOff,
  Facebook,
  FileText,
  Filter,
  Flame,
  Globe2,
  GripVertical,
  Hash,
  Instagram,
  Linkedin,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessagesSquare,
  MoreHorizontal,
  Music2,
  PanelLeft,
  Phone,
  Plus,
  Rows3,
  Search,
  SlidersHorizontal,
  Target,
  Twitter,
  UserRound,
  UserRoundPlus,
  X,
  Youtube,
  Zap,
} from "lucide-react";


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanStoredWorkspaceId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWatchlistWorkspaceIds(ids: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Storage must never block Watchlists.
  }
}

function readStoredWatchlistWorkspaceIds(): BanticoWorkspaceContext {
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
          cleanStoredWorkspaceId(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanStoredWorkspaceId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return { organisationId, workspaceId };
}

async function resolveWatchlistWorkspaceContext(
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
      persistWatchlistWorkspaceIds(ids);
      return ids;
    }
  }

  const stored = readStoredWatchlistWorkspaceIds();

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
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanStoredWorkspaceId(
        organisationData.currentWorkspaceId,
      );

    for (const workspaceId of Array.from(
      new Set(
        [
          selectedWorkspaceHint,
          currentWorkspaceId,
        ].filter(Boolean),
      ),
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
        persistWatchlistWorkspaceIds(ids);
        return ids;
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistWatchlistWorkspaceIds(ids);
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
    const data =
      personDocument.data() as Record<string, unknown>;
    const status =
      cleanStoredWorkspaceId(data.status).toLowerCase();

    if (status === "disabled" || status === "inactive") {
      continue;
    }

    const organisationId =
      cleanStoredWorkspaceId(data.organisationId) ||
      cleanStoredWorkspaceId(data.organizationId);

    const workspaceId =
      cleanStoredWorkspaceId(data.workspaceId) ||
      cleanStoredWorkspaceId(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const ids = { organisationId, workspaceId };
    persistWatchlistWorkspaceIds(ids);
    return ids;
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

function getWatchlistWorkspaceRef(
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

type OpportunityIntent =
  | "High intent"
  | "Problem aware"
  | "Relevant"
  | "Unscored";

type OpportunityStatus = "New" | "Reviewing" | "Saved" | "Dismissed";

type TrackedSearch = {
  id: string;
  searchId: string;
  name: string;
  query: string;
  isActive: boolean;
  status: string;
};

type StoredResult = {
  id: string;
  searchId: string;
  searchName: string;
  searchQuery: string;
  personKey: string;
  redditUsername: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl: string;
  title: string;
  text: string;
  subreddit: string;
  postUrl: string;
  source: string;
  redditScore: number;
  commentCount: number;
  relevanceScore: number | null;
  relevanceReason: string;
  matchesOriginalIntent: boolean;
  status: string;
  discoveredAt: number;
  email: string;
  websiteUrl: string;
  linkedInUrl: string;
  xUrl: string;
  instagramUrl: string;
  facebookUrl: string;
  tiktokUrl: string;
  youtubeUrl: string;
  discordUrl: string;
  whatsappUrl: string;
};

type Opportunity = {
  id: string;
  relationshipId: string;
  personKey: string;
  redditUsername: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl: string;
  newActivityCount: number;
  postsSinceAdded: number;
  commentsSinceAdded: number;
  latestActivity: string;
  latestActivityUrl: string;
  latestActivityType: "post" | "comment" | "activity";
  lastActiveAt: number;
  watchingSince: number;
  addedFrom: string;
  relationshipStage: string;
  isRelationship: boolean;
  activeSubreddits: string[];
  matchScore: number | null;
  intent: OpportunityIntent;
  reason: string;
  latestEvidence: string;
  latestEvidenceUrl: string;
  evidenceCount: number;
  discoveredAt: number;
  source: string;
  subreddit: string;
  status: OpportunityStatus;
  searchIds: string[];
  searchNames: string[];
  email: string;
  websiteUrl: string;
  linkedInUrl: string;
  xUrl: string;
  instagramUrl: string;
  facebookUrl: string;
  tiktokUrl: string;
  youtubeUrl: string;
  discordUrl: string;
  whatsappUrl: string;
};

type ColumnKey =
  | "person"
  | "newActivity"
  | "postsSinceAdded"
  | "commentsSinceAdded"
  | "latestActivity"
  | "lastActive"
  | "watchingSince"
  | "addedFrom"
  | "relationship"
  | "reddit"
  | "trackedSearch"
  | "subreddit";

type SortDirection = "asc" | "desc";

type ExportFormat = "xlsx" | "csv" | "json";
type ExportScope = "view" | "selected";

type ExportNotice = {
  message: string;
  tone: "success" | "error";
} | null;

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

type CalculationType =
  | "countEmpty"
  | "countFilled"
  | "percentEmpty"
  | "percentFilled";

type CalculationMenuState = {
  column: ColumnKey;
  top: number;
  left: number;
} | null;

type OpportunityHoverCardState = {
  opportunity: Opportunity;
  top: number;
  left: number;
} | null;

type WatchlistActivityFilter = "New activity" | "Posts" | "Comments";

type WatchlistBackendSyncResult = {
  success: boolean;
  watchlistId: string;
  fetchedPosts: number;
  newPosts: number;
  postsSinceAdded: number;
  commentsSinceAdded: number;
  relevantMatchCount: number;
  unseenActivityCount: number;
};

type WatchlistActivitySummary = {
  newActivityCount: number;
  postsSinceAdded: number;
  commentsSinceAdded: number;
  latestActivity: string;
  latestActivityUrl: string;
  latestActivityType: "post" | "comment" | "activity";
  lastActiveAt: number;
  activeSubreddits: string[];
};

const WATCHLIST_REFRESH_FUNCTION_NAME = "refreshRelationshipWatchlistUser";
const WATCHLIST_REFRESH_REGION = "europe-west1";

const COLUMN_STORAGE_KEY = "bantico:watchlists-column-widths:v1";
const COLUMN_ORDER_STORAGE_KEY = "bantico:watchlists-column-order:v1";
const HIDDEN_COLUMNS_STORAGE_KEY = "bantico:watchlists-hidden-columns:v2";

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "person",
  "newActivity",
  "postsSinceAdded",
  "commentsSinceAdded",
  "addedFrom",
  "latestActivity",
  "lastActive",
  "watchingSince",
  "relationship",
  "reddit",
  "trackedSearch",
  "subreddit",
];

const DEFAULT_HIDDEN_COLUMNS: ColumnKey[] = [
  "relationship",
  "reddit",
  "trackedSearch",
  "subreddit",
];

const OPPORTUNITY_PROPERTY_COLUMNS: ColumnKey[] = [
  "person",
  "newActivity",
  "postsSinceAdded",
  "commentsSinceAdded",
  "latestActivity",
  "lastActive",
  "watchingSince",
  "addedFrom",
  "relationship",
  "trackedSearch",
  "subreddit",
];

const CHANNEL_PROPERTY_COLUMNS: ColumnKey[] = ["reddit"];

const COLUMN_LABELS: Record<ColumnKey, string> = {
  person: "Person",
  newActivity: "New activity",
  postsSinceAdded: "Posts since added",
  commentsSinceAdded: "Comments since added",
  latestActivity: "Latest activity",
  lastActive: "Last active",
  watchingSince: "Watching since",
  addedFrom: "Source",
  relationship: "Relationship",
  reddit: "Reddit profile",
  trackedSearch: "Tracked search",
  subreddit: "Subreddits active in",
};

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  newActivity: 145,
  postsSinceAdded: 170,
  commentsSinceAdded: 190,
  latestActivity: 390,
  lastActive: 145,
  watchingSince: 165,
  addedFrom: 250,
  relationship: 170,
  reddit: 240,
  trackedSearch: 240,
  subreddit: 230,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  newActivity: 120,
  postsSinceAdded: 145,
  commentsSinceAdded: 165,
  latestActivity: 240,
  lastActive: 120,
  watchingSince: 140,
  addedFrom: 190,
  relationship: 145,
  reddit: 170,
  trackedSearch: 170,
  subreddit: 170,
};

const WATCHLIST_ACTIVITY_FILTERS: WatchlistActivityFilter[] = [
  "New activity",
  "Posts",
  "Comments",
];

const INTENTS: OpportunityIntent[] = [
  "High intent",
  "Problem aware",
  "Relevant",
  "Unscored",
];

const INTENT_RANK: Record<OpportunityIntent, number> = {
  "High intent": 4,
  "Problem aware": 3,
  Relevant: 2,
  Unscored: 1,
};

const RELATIONSHIP_PILL_COLORS = {
  purple: "bg-[#F0E7FF] text-[#7142B7]",
  indigo: "bg-[#E5F0FB] text-[#2F65AE]",
  blue: "bg-[#E2F2FB] text-[#1768AE]",
  green: "bg-[#DDF7E7] text-[#18783A]",
  yellow: "bg-[#F8F1C7] text-[#7E7200]",
  orange: "bg-[#F9EAD9] text-[#A25B08]",
  red: "bg-[#F9E4EA] text-[#A12A56]",
  neutral: "bg-[#F1F1F3] text-[#66686C]",
} as const;

const RELATIONSHIP_PILL_BASE_CLASS =
  "inline-flex h-[20px] max-w-none min-w-max shrink-0 items-center justify-center gap-[4px] whitespace-nowrap px-[7px] text-[11px] font-[500] leading-none outline-none";

const INTENT_PILL_STYLES: Record<OpportunityIntent, string> = {
  "High intent": RELATIONSHIP_PILL_COLORS.green,
  "Problem aware": RELATIONSHIP_PILL_COLORS.purple,
  Relevant: RELATIONSHIP_PILL_COLORS.blue,
  Unscored: RELATIONSHIP_PILL_COLORS.neutral,
};

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readFirstString(
  data: DocumentData,
  keys: string[],
) {
  for (const key of keys) {
    const value = key.split(".").reduce<unknown>((current, segment) => {
      if (!current || typeof current !== "object") return undefined;
      return (current as Record<string, unknown>)[segment];
    }, data);
    const normalized = readString(value);
    if (normalized) return normalized;
  }

  return "";
}

function normalizeWebUrl(value: string) {
  const cleaned = value.trim();
  if (!cleaned) return "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(cleaned)) return cleaned;
  return `https://${cleaned.replace(/^\/\//, "")}`;
}

function socialProfileUrl(column: string, value: string) {
  const cleaned = value.trim();
  if (!cleaned) return "";
  if (/^https?:\/\//i.test(cleaned)) return cleaned;

  const handle = cleaned.replace(/^@/, "");

  if (column === "email") return `mailto:${cleaned}`;
  if (column === "website") return normalizeWebUrl(cleaned);
  if (column === "linkedin") {
    return `https://www.linkedin.com/in/${encodeURIComponent(handle)}`;
  }
  if (column === "x") return `https://x.com/${encodeURIComponent(handle)}`;
  if (column === "instagram") {
    return `https://www.instagram.com/${encodeURIComponent(handle)}`;
  }
  if (column === "facebook") {
    return `https://www.facebook.com/${encodeURIComponent(handle)}`;
  }
  if (column === "tiktok") {
    return `https://www.tiktok.com/@${encodeURIComponent(handle)}`;
  }
  if (column === "youtube") {
    return `https://www.youtube.com/@${encodeURIComponent(handle)}`;
  }
  if (column === "whatsapp") {
    const phoneNumber = cleaned.replace(/[^0-9]/g, "");
    return phoneNumber ? `https://wa.me/${phoneNumber}` : "";
  }

  return "";
}

function compactLinkLabel(value: string) {
  return value
    .replace(/^mailto:/i, "")
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");
}

function sanitizeExportFileName(value: string) {
  const normalized = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();

  return normalized || "opportunities";
}

function sanitizeSpreadsheetText(value: string) {
  return /^[=+\-@]/.test(value) ? `'${value}` : value;
}

function escapeCsvCell(value: unknown) {
  if (value === null || value === undefined) return "";

  const textValue = sanitizeSpreadsheetText(
    value instanceof Date ? value.toISOString() : String(value),
  );

  return `"${textValue.replaceAll('"', '""')}"`;
}

function downloadBrowserFile(blob: Blob, fileName: string) {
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

function readNumber(value: unknown): number | null {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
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

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }

  return 0;
}

function formatRelativeTime(timestamp: number) {
  if (!timestamp) return "—";

  const difference = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function formatWatchingSince(timestamp: number) {
  if (!timestamp) return "—";

  const watchedDate = new Date(timestamp);
  const now = new Date();

  const watchedDay = new Date(
    watchedDate.getFullYear(),
    watchedDate.getMonth(),
    watchedDate.getDate(),
  ).getTime();
  const today = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();

  const dayDifference = Math.round(
    (today - watchedDay) / 86_400_000,
  );

  if (dayDifference === 0) return "Today";
  if (dayDifference === 1) return "Yesterday";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year:
      watchedDate.getFullYear() !== now.getFullYear()
        ? "numeric"
        : undefined,
  }).format(watchedDate);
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

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getWatchlistRefreshUrl() {
  const configuredUrl =
    process.env.NEXT_PUBLIC_REFRESH_WATCHLIST_PERSON_URL?.trim() || "";

  if (configuredUrl) return configuredUrl;

  const projectId = auth.app.options.projectId;

  return projectId
    ? `https://${WATCHLIST_REFRESH_REGION}-${projectId}.cloudfunctions.net/${WATCHLIST_REFRESH_FUNCTION_NAME}`
    : "";
}

async function refreshWatchlistFromBackend(
  watchlistId: string,
  workspaceContext: BanticoWorkspaceContext,
): Promise<WatchlistBackendSyncResult> {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error("You must be signed in to refresh the Watchlist.");
  }

  const refreshUrl = getWatchlistRefreshUrl();

  if (!refreshUrl) {
    throw new Error("The Watchlist refresh endpoint is not configured.");
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch(refreshUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: {
        watchlistId,
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      },
    }),
  });
  const rawBody = await response.text();

  let body: {
    result?: WatchlistBackendSyncResult;
    error?: string | { message?: string };
  } | null = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok || !body?.result?.success) {
    const errorMessage =
      typeof body?.error === "string"
        ? body.error
        : body?.error?.message;

    throw new Error(
      errorMessage ||
        `Watchlist refresh failed with HTTP ${response.status}.`,
    );
  }

  return body.result;
}

function getOpportunityRelationshipDocumentId(opportunity: Opportunity) {
  const username = opportunity.redditUsername
    .replace(/^u\//i, "")
    .trim()
    .toLowerCase();

  if (!username) return "";

  // This is the same deterministic ID used by Discover. It prevents duplicate
  // relationship and watchlist documents for the same Reddit account.
  return encodeURIComponent(`reddit:${username}`);
}

function buildOpportunityRelationshipData(
  opportunity: Opportunity,
  isNewRelationship: boolean,
) {
  const username = opportunity.redditUsername.replace(/^u\//i, "").trim();
  const displayName = opportunity.displayName || username;
  const personKey = `reddit:${username.toLowerCase()}`;

  return {
    personKey,
    platform: "reddit",
    source: "opportunity_feed",
    relationshipOrigin: "opportunity",
    redditUsername: username,
    username,
    personName: displayName,
    displayName,
    profileUrl: opportunity.profileUrl,
    avatarUrl: opportunity.avatarUrl || null,
    authorAvatarUrl: opportunity.avatarUrl || null,
    opportunityIntent: opportunity.intent,
    opportunityMatchScore: opportunity.matchScore,
    opportunityReason: opportunity.reason,
    latestEvidence: opportunity.latestEvidence,
    latestEvidenceUrl: opportunity.latestEvidenceUrl,
    evidenceCount: opportunity.evidenceCount,
    trackedSearchIds: opportunity.searchIds,
    trackedSearchNames: opportunity.searchNames,
    discoveredAtMs: opportunity.discoveredAt || null,
    updatedAt: serverTimestamp(),
    ...(isNewRelationship
      ? {
          stage: "New",
          status: "active",
          lastMessage: "Found in opportunity feed",
          createdAt: serverTimestamp(),
          addedAt: serverTimestamp(),
        }
      : {}),
  };
}

function buildOpportunityWatchlistData(
  opportunity: Opportunity,
  relationshipDocumentId: string,
  isNewWatchlistEntry: boolean,
) {
  const username = opportunity.redditUsername.replace(/^u\//i, "").trim();
  const displayName = opportunity.displayName || username;

  return {
    relationshipId: relationshipDocumentId,
    personKey: `reddit:${username.toLowerCase()}`,
    platform: "reddit",
    source: "opportunity_feed",
    redditUsername: username,
    displayName,
    profileUrl: opportunity.profileUrl,
    avatarUrl: opportunity.avatarUrl || getRedditFallbackAvatar(username),
    active: true,
    status: "active",
    reason: opportunity.reason,
    evidenceUrl: opportunity.latestEvidenceUrl,
    trackedSearchIds: opportunity.searchIds,
    trackedSearchNames: opportunity.searchNames,
    updatedAt: serverTimestamp(),
    ...(isNewWatchlistEntry
      ? {
          createdAt: serverTimestamp(),
          watchTimingVersion: 2,
          watchStartedAt: serverTimestamp(),
          addedToWatchlistAt: serverTimestamp(),
          watchingSince: serverTimestamp(),
          postsSinceAdded: 0,
          commentsSinceAdded: 0,
          unseenActivityCount: 0,
          newActivityCount: 0,
          relevantMatchCount: 0,
          latestActivity: "",
          latestActivityAt: null,
          lastActivityAt: null,
          lastActiveAt: null,
          lastSyncStatus: "pending",
        }
      : {}),
  };
}

function readFirstNumber(data: DocumentData, keys: string[]) {
  for (const key of keys) {
    const value = key.split(".").reduce<unknown>((current, segment) => {
      if (!current || typeof current !== "object") return undefined;
      return (current as Record<string, unknown>)[segment];
    }, data);
    const normalized = readNumber(value);
    if (normalized !== null) return normalized;
  }

  return 0;
}

function readFirstMillis(data: DocumentData, keys: string[]) {
  for (const key of keys) {
    const value = key.split(".").reduce<unknown>((current, segment) => {
      if (!current || typeof current !== "object") return undefined;
      return (current as Record<string, unknown>)[segment];
    }, data);
    const normalized = toMillis(value);
    if (normalized) return normalized;
  }

  return 0;
}

function readStringArray(data: DocumentData, keys: string[]) {
  for (const key of keys) {
    const value = key.split(".").reduce<unknown>((current, segment) => {
      if (!current || typeof current !== "object") return undefined;
      return (current as Record<string, unknown>)[segment];
    }, data);

    if (Array.isArray(value)) {
      const normalized = value
        .map((item) => String(item ?? "").trim())
        .filter(Boolean);
      if (normalized.length) return Array.from(new Set(normalized));
    }

    if (typeof value === "string" && value.trim()) {
      return Array.from(
        new Set(
          value
            .split(",")
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      );
    }
  }

  return [];
}

function watchlistSourceLabel(value: string) {
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  if (normalized === "opportunity_feed" || normalized === "opportunity") {
    return "Opportunity feed";
  }
  if (normalized === "relationships" || normalized === "relationship") {
    return "All relationships";
  }
  if (normalized === "discover") return "Discover";
  if (normalized === "chat" || normalized === "chats") return "Chat";
  return value.trim() || "Watchlist";
}

function summarizeWatchlistActivities(
  documents: QueryDocumentSnapshot<DocumentData>[],
  watchingSinceMs = 0,
): WatchlistActivitySummary {
  const activities = documents
    .map((snapshot) => {
      const data = snapshot.data();
      const rawType = (
        readFirstString(data, ["type", "kind", "activityType"]) ||
        (snapshot.id.startsWith("t1_") ? "comment" : "post")
      ).toLowerCase();
      const type: "post" | "comment" | "activity" =
        rawType === "comment"
          ? "comment"
          : rawType === "post"
            ? "post"
            : "activity";
      const createdAt =
        readFirstMillis(data, [
          "createdAt",
          "createdAtMs",
          "createdUtc",
          "redditCreatedAt",
          "fetchedAt",
        ]) || 0;
      const title = readFirstString(data, [
        "title",
        "postTitle",
        "activityTitle",
      ]);
      const body = readFirstString(data, [
        "body",
        "selftext",
        "text",
        "content",
      ]);
      const url = readFirstString(data, [
        "url",
        "permalink",
        "redditUrl",
        "externalUrl",
      ]);
      const subreddit = readFirstString(data, ["subreddit"]).replace(/^r\//i, "");

      return {
        id: snapshot.id,
        type,
        createdAt,
        title: title || body || (type === "comment" ? "Reddit comment" : "Reddit post"),
        url:
          url && !/^https?:\/\//i.test(url)
            ? `https://www.reddit.com${url.startsWith("/") ? url : `/${url}`}`
            : url,
        subreddit,
        unseen:
          data.viewed !== true &&
          data.read !== true &&
          data.dismissed !== true,
      };
    })
    .filter(
      (activity) =>
        !watchingSinceMs ||
        (activity.createdAt > 0 && activity.createdAt >= watchingSinceMs),
    )
    .sort((first, second) => second.createdAt - first.createdAt);

  const latest = activities[0] || null;
  const activeSubreddits = Array.from(
    new Set(activities.map((activity) => activity.subreddit).filter(Boolean)),
  );

  // The activity subcollection is the live source of truth. Counting the
  // captured activity documents prevents the table from staying at 0 while
  // the detail page already shows the imported Reddit history.
  return {
    newActivityCount: activities.filter((activity) => activity.unseen).length,
    postsSinceAdded: activities.filter((activity) => activity.type === "post").length,
    commentsSinceAdded: activities.filter(
      (activity) => activity.type === "comment",
    ).length,
    latestActivity: latest?.title || "",
    latestActivityUrl: latest?.url || "",
    latestActivityType: latest?.type || "activity",
    lastActiveAt: latest?.createdAt || 0,
    activeSubreddits,
  };
}

function mapWatchlistDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Opportunity {
  const data = snapshot.data();
  const redditUsername = readFirstString(data, [
    "redditUsername",
    "username",
    "authorUsername",
  ]).replace(/^u\//i, "");
  const displayName =
    readFirstString(data, ["displayName", "personName", "name"]) ||
    redditUsername ||
    "Reddit user";
  const relationshipId =
    readFirstString(data, ["relationshipId", "personId"]) || snapshot.id;
  const profileUrl =
    readFirstString(data, ["profileUrl", "redditProfileUrl"]) ||
    (redditUsername
      ? `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`
      : "https://www.reddit.com");
  const postsSinceAdded = readFirstNumber(data, [
    "postsSinceAdded",
    "activityStats.postsSinceAdded",
    "totalPostsCaptured",
    "postCount",
    "newPostsCount",
  ]);
  const commentsSinceAdded = readFirstNumber(data, [
    "commentsSinceAdded",
    "activityStats.commentsSinceAdded",
    "totalCommentsCaptured",
    "commentActivityCount",
    "newCommentsCount",
  ]);
  const newActivityCount = readFirstNumber(data, [
    "unseenActivityCount",
    "newActivityCount",
    "unreadActivityCount",
    "unreadCount",
    "activityStats.unreadCount",
  ]);
  const latestActivity = readFirstString(data, [
    "latestActivity",
    "latestActivity.title",
    "latestActivity.text",
    "latestActivity.body",
    "latestActivityTitle",
    "latestActivityText",
    "latestPostTitle",
    "latestCommentText",
    "latestEvidence",
  ]);
  const latestActivityId = readFirstString(data, ["latestActivityId"]);
  const storedLatestActivityUrl = readFirstString(data, [
    "latestActivityUrl",
    "latestActivity.url",
    "latestActivity.redditUrl",
    "latestPostUrl",
    "latestCommentUrl",
    "evidenceUrl",
  ]);
  const latestActivityUrl =
    storedLatestActivityUrl ||
    (latestActivityId.startsWith("t3_")
      ? `https://www.reddit.com/comments/${encodeURIComponent(
          latestActivityId.replace(/^t3_/, ""),
        )}`
      : "");
  const latestTypeValue = readFirstString(data, [
    "latestActivity.type",
    "latestActivityType",
  ]).toLowerCase();
  const latestActivityType =
    latestTypeValue === "post" || latestActivityId.startsWith("t3_")
      ? "post"
      : latestTypeValue === "comment" || latestActivityId.startsWith("t1_")
        ? "comment"
        : "activity";
  const lastActiveAt = readFirstMillis(data, [
    "latestActivityAt",
    "lastActivityAt",
    "lastActiveAt",
    "latestActivity.createdAt",
    "latestActivity.redditCreatedAt",
  ]);
  const watchingSince = readFirstMillis(data, [
    "watchStartedAt",
    "addedToWatchlistAt",
    "watchingSince",
  ]);
  const source = readFirstString(data, ["addedFrom", "source", "origin"]);
  const searchNames = readStringArray(data, [
    "trackedSearchNames",
    "searchNames",
  ]);
  const searchIds = readStringArray(data, [
    "trackedSearchIds",
    "searchIds",
  ]);
  const exactSourceName =
    readFirstString(data, [
      "originTrackedSearchName",
      "addedFromListName",
      "sourceContext.trackedSearchName",
      "sourceContext.listName",
      "trackedSearchName",
    ]) ||
    searchNames[0] ||
    watchlistSourceLabel(source);
  const originSearchId =
    readFirstString(data, [
      "originTrackedSearchDocumentId",
      "originTrackedSearchId",
      "sourceContext.trackedSearchDocumentId",
      "sourceContext.trackedSearchId",
    ]) || searchIds[0] || "";
  const activeSubreddits = readStringArray(data, [
    "activeSubreddits",
    "subreddits",
    "activityStats.subreddits",
  ]).map((item) => item.replace(/^r\//i, ""));
  const subreddit =
    activeSubreddits[0] ||
    readFirstString(data, ["subreddit", "latestActivity.subreddit"]).replace(
      /^r\//i,
      "",
    );

  return {
    id: snapshot.id,
    relationshipId,
    personKey:
      readFirstString(data, ["personKey"]) ||
      (redditUsername
        ? `reddit:${redditUsername.toLowerCase()}`
        : snapshot.id),
    redditUsername: redditUsername || displayName,
    displayName,
    avatarUrl:
      normalizeAvatarUrl(
        readFirstString(data, ["avatarUrl", "authorAvatarUrl", "profileImage"]),
      ) || getRedditFallbackAvatar(redditUsername || displayName),
    profileUrl,
    newActivityCount,
    postsSinceAdded,
    commentsSinceAdded,
    latestActivity,
    latestActivityUrl,
    latestActivityType,
    lastActiveAt,
    watchingSince,
    addedFrom: exactSourceName,
    relationshipStage: readFirstString(data, [
      "relationshipStage",
      "stage",
    ]),
    isRelationship: data.isRelationship === true,
    activeSubreddits: subreddit
      ? Array.from(new Set([...activeSubreddits, subreddit]))
      : activeSubreddits,
    matchScore: null,
    intent: "Unscored",
    reason: readFirstString(data, ["reason"]),
    latestEvidence: latestActivity,
    latestEvidenceUrl: latestActivityUrl,
    evidenceCount: postsSinceAdded + commentsSinceAdded,
    discoveredAt: watchingSince,
    source: exactSourceName,
    subreddit,
    status: "New",
    searchIds: originSearchId
      ? Array.from(new Set([originSearchId, ...searchIds]))
      : searchIds,
    searchNames: exactSourceName
      ? Array.from(new Set([exactSourceName, ...searchNames]))
      : searchNames,
    email: "",
    websiteUrl: "",
    linkedInUrl: "",
    xUrl: "",
    instagramUrl: "",
    facebookUrl: "",
    tiktokUrl: "",
    youtubeUrl: "",
    discordUrl: "",
    whatsappUrl: "",
  };
}

function getTrackedSearchName(data: DocumentData, id: string) {
  return (
    readString(data.sidebarLabel) ||
    readString(data.name) ||
    readString(data.title) ||
    readString(data.query) ||
    id
  );
}

function mapTrackedSearchDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): TrackedSearch {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    searchId: readString(data.searchId) || snapshot.id,
    name: getTrackedSearchName(data, snapshot.id),
    query: readString(data.query),
    isActive: data.isActive !== false,
    status: readString(data.status) || "active",
  };
}

function mapResultDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  trackedSearch: TrackedSearch,
): StoredResult {
  const data = snapshot.data();
  const redditUsername = readString(data.redditUsername).replace(/^u\//i, "");
  const createdUtc = readNumber(data.createdUtc);
  const savedAt = toMillis(data.savedAt) || toMillis(data.updatedAt);
  const discoveredAt = createdUtc ? createdUtc * 1000 : savedAt;
  const profileUrl =
    readString(data.authorProfileUrl) ||
    (redditUsername
      ? `https://www.reddit.com/user/${encodeURIComponent(redditUsername)}`
      : "https://www.reddit.com");

  return {
    id: snapshot.id,
    searchId: readString(data.searchId) || trackedSearch.searchId,
    searchName: trackedSearch.name,
    searchQuery: readString(data.searchQuery) || trackedSearch.query,
    personKey:
      readString(data.personKey) ||
      (redditUsername ? `reddit:${redditUsername.toLowerCase()}` : snapshot.id),
    redditUsername: redditUsername || "Unknown Reddit user",
    displayName:
      readString(data.authorDisplayName) || redditUsername || "Reddit user",
    avatarUrl: normalizeAvatarUrl(readString(data.authorAvatarUrl)) || undefined,
    profileUrl,
    title: readString(data.title),
    text: readString(data.text),
    subreddit: readString(data.subreddit),
    postUrl: readString(data.postUrl) || "https://www.reddit.com",
    source:
      readFirstString(data, ["source", "platform", "channel"]) || "Reddit",
    redditScore: readNumber(data.redditScore) ?? 0,
    commentCount: readNumber(data.commentCount) ?? 0,
    relevanceScore: readNumber(data.relevanceScore),
    relevanceReason: readString(data.relevanceReason),
    matchesOriginalIntent: data.matchesOriginalIntent === true,
    status: readString(data.status) || "new",
    discoveredAt,
    email: readFirstString(data, [
      "email",
      "authorEmail",
      "contactEmail",
      "publicEmail",
      "authorProfile.email",
      "profile.email",
      "contact.email",
    ]),
    websiteUrl: readFirstString(data, [
      "websiteUrl",
      "website",
      "companyWebsite",
      "authorWebsite",
      "authorProfile.websiteUrl",
      "authorProfile.website",
      "profile.websiteUrl",
      "profile.website",
    ]),
    linkedInUrl: readFirstString(data, [
      "linkedinUrl",
      "linkedInUrl",
      "linkedin",
      "authorLinkedinUrl",
      "authorProfile.linkedinUrl",
      "authorProfile.linkedInUrl",
      "profile.linkedinUrl",
    ]),
    xUrl: readFirstString(data, [
      "xUrl",
      "twitterUrl",
      "twitter",
      "x",
      "authorTwitterUrl",
      "authorProfile.xUrl",
      "authorProfile.twitterUrl",
      "profile.xUrl",
      "profile.twitterUrl",
    ]),
    instagramUrl: readFirstString(data, [
      "instagramUrl",
      "instagram",
      "authorInstagramUrl",
      "authorProfile.instagramUrl",
      "profile.instagramUrl",
    ]),
    facebookUrl: readFirstString(data, [
      "facebookUrl",
      "facebook",
      "authorFacebookUrl",
      "authorProfile.facebookUrl",
      "profile.facebookUrl",
    ]),
    tiktokUrl: readFirstString(data, [
      "tiktokUrl",
      "tikTokUrl",
      "tiktok",
      "authorTiktokUrl",
      "authorProfile.tiktokUrl",
      "profile.tiktokUrl",
    ]),
    youtubeUrl: readFirstString(data, [
      "youtubeUrl",
      "youTubeUrl",
      "youtube",
      "authorYoutubeUrl",
      "authorProfile.youtubeUrl",
      "profile.youtubeUrl",
    ]),
    discordUrl: readFirstString(data, [
      "discordUrl",
      "discord",
      "discordUsername",
      "authorProfile.discordUrl",
      "authorProfile.discord",
      "profile.discordUrl",
    ]),
    whatsappUrl: readFirstString(data, [
      "whatsappUrl",
      "whatsAppUrl",
      "whatsapp",
      "phone",
      "phoneNumber",
      "authorProfile.whatsappUrl",
      "authorProfile.phone",
      "profile.whatsappUrl",
      "profile.phone",
    ]),
  };
}

function deriveIntent(result: StoredResult): OpportunityIntent {
  const context = `${result.title} ${result.text}`.toLowerCase();

  if (
    /\blooking for\b|\bneed (?:a|an|some|help)\b|\bany recommendations?\b|\bcan anyone recommend\b|\bwhat (?:tool|crm|software|platform)\b|\bready to buy\b|\bpricing\b|\bdemo\b/.test(
      context,
    )
  ) {
    return "High intent";
  }

  if (
    /\bfrustrat(?:ed|ing)\b|\bmanual(?:ly)?\b|\bstruggl(?:e|ing)\b|\bpain(?:ful)?\b|\bhate\b|\bdoesn'?t work\b|\btoo much time\b|\bmiss(?:ed|ing) follow[- ]?ups?\b/.test(
      context,
    )
  ) {
    return "Problem aware";
  }

  if (
    result.matchesOriginalIntent ||
    (result.relevanceScore !== null && result.relevanceScore >= 50)
  ) {
    return "Relevant";
  }

  return "Unscored";
}

function normalizeStatus(value: string): OpportunityStatus {
  const normalized = value.trim().toLowerCase();

  if (normalized === "reviewing" || normalized === "in_review") {
    return "Reviewing";
  }

  if (normalized === "saved" || normalized === "relationship") {
    return "Saved";
  }

  if (normalized === "dismissed" || normalized === "ignored") {
    return "Dismissed";
  }

  return "New";
}

function getEvidenceLabel(result: StoredResult) {
  return result.title || result.text || "Reddit post";
}

function groupResultsByPerson(results: StoredResult[]): Opportunity[] {
  const groups = new Map<string, StoredResult[]>();

  results.forEach((result) => {
    const key = result.personKey || result.id;
    const current = groups.get(key) || [];
    current.push(result);
    groups.set(key, current);
  });

  return Array.from(groups.entries()).map(([personKey, personResults]) => {
    const sorted = [...personResults].sort(
      (first, second) => second.discoveredAt - first.discoveredAt,
    );
    const latest = sorted[0];
    const scored = personResults
      .map((result) => result.relevanceScore)
      .filter((score): score is number => score !== null);
    const matchScore = scored.length ? Math.max(...scored) : null;
    const strongestIntent = personResults
      .map(deriveIntent)
      .sort((first, second) => INTENT_RANK[second] - INTENT_RANK[first])[0];
    const reasonResult = [...personResults].sort((first, second) => {
      const firstHasReason = first.relevanceReason ? 1 : 0;
      const secondHasReason = second.relevanceReason ? 1 : 0;

      if (firstHasReason !== secondHasReason) {
        return secondHasReason - firstHasReason;
      }

      return (second.relevanceScore ?? -1) - (first.relevanceScore ?? -1);
    })[0];
    const searchIds = Array.from(
      new Set(personResults.map((result) => result.searchId).filter(Boolean)),
    );
    const searchNames = Array.from(
      new Set(personResults.map((result) => result.searchName).filter(Boolean)),
    );

    return {
      id: personKey,
      relationshipId: getOpportunityRelationshipDocumentId({
        redditUsername: latest.redditUsername,
      } as Opportunity),
      personKey,
      redditUsername: latest.redditUsername,
      displayName: latest.displayName,
      avatarUrl:
        personResults.find((result) => result.avatarUrl)?.avatarUrl || undefined,
      profileUrl: latest.profileUrl,
      newActivityCount: 0,
      postsSinceAdded: 0,
      commentsSinceAdded: 0,
      latestActivity: getEvidenceLabel(latest),
      latestActivityUrl: latest.postUrl,
      latestActivityType: "activity",
      lastActiveAt: latest.discoveredAt,
      watchingSince: latest.discoveredAt,
      addedFrom: searchNames[0] || "Opportunity feed",
      relationshipStage: "",
      isRelationship: false,
      activeSubreddits: latest.subreddit ? [latest.subreddit] : [],
      matchScore,
      intent: strongestIntent || "Unscored",
      reason:
        reasonResult.relevanceReason ||
        (reasonResult.searchQuery
          ? `Matched the tracked search: ${reasonResult.searchQuery}`
          : "Matched this tracked search."),
      latestEvidence: getEvidenceLabel(latest),
      latestEvidenceUrl: latest.postUrl,
      evidenceCount: personResults.length,
      discoveredAt: Math.max(
        ...personResults.map((result) => result.discoveredAt || 0),
      ),
      source: latest.source || "Reddit",
      subreddit: latest.subreddit,
      status: normalizeStatus(latest.status),
      searchIds,
      searchNames,
      email: personResults.find((result) => result.email)?.email || "",
      websiteUrl:
        personResults.find((result) => result.websiteUrl)?.websiteUrl || "",
      linkedInUrl:
        personResults.find((result) => result.linkedInUrl)?.linkedInUrl || "",
      xUrl: personResults.find((result) => result.xUrl)?.xUrl || "",
      instagramUrl:
        personResults.find((result) => result.instagramUrl)?.instagramUrl || "",
      facebookUrl:
        personResults.find((result) => result.facebookUrl)?.facebookUrl || "",
      tiktokUrl:
        personResults.find((result) => result.tiktokUrl)?.tiktokUrl || "",
      youtubeUrl:
        personResults.find((result) => result.youtubeUrl)?.youtubeUrl || "",
      discordUrl:
        personResults.find((result) => result.discordUrl)?.discordUrl || "",
      whatsappUrl:
        personResults.find((result) => result.whatsappUrl)?.whatsappUrl || "",
    };
  });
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
    if (!Array.isArray(parsed)) return [];

    const uniqueColumns = Array.from(
      new Set(
        parsed.filter(
          (column): column is ColumnKey =>
            typeof column === "string" &&
            DEFAULT_COLUMN_ORDER.includes(column as ColumnKey),
        ),
      ),
    );

    if (uniqueColumns.length >= DEFAULT_COLUMN_ORDER.length) {
      return uniqueColumns.filter((column) => column !== "person");
    }

    return uniqueColumns;
  } catch {
    return DEFAULT_HIDDEN_COLUMNS;
  }
}

function compareText(first: string, second: string) {
  return first.localeCompare(second, undefined, {
    sensitivity: "base",
    numeric: true,
  });
}

function compareOpportunities(
  first: Opportunity,
  second: Opportunity,
  column: ColumnKey,
  direction: SortDirection,
) {
  let comparison = 0;

  if (column === "person") {
    comparison = compareText(
      first.displayName || first.redditUsername,
      second.displayName || second.redditUsername,
    );
  } else if (column === "newActivity") {
    comparison = first.newActivityCount - second.newActivityCount;
  } else if (column === "postsSinceAdded") {
    comparison = first.postsSinceAdded - second.postsSinceAdded;
  } else if (column === "commentsSinceAdded") {
    comparison = first.commentsSinceAdded - second.commentsSinceAdded;
  } else if (column === "latestActivity") {
    comparison = compareText(first.latestActivity, second.latestActivity);
  } else if (column === "lastActive") {
    comparison = first.lastActiveAt - second.lastActiveAt;
  } else if (column === "watchingSince") {
    comparison = first.watchingSince - second.watchingSince;
  } else if (column === "addedFrom") {
    comparison = compareText(first.addedFrom, second.addedFrom);
  } else if (column === "relationship") {
    comparison = Number(first.isRelationship) - Number(second.isRelationship);
  } else if (column === "trackedSearch") {
    comparison = compareText(first.searchNames.join(" "), second.searchNames.join(" "));
  } else if (column === "subreddit") {
    comparison = compareText(
      first.activeSubreddits.join(" "),
      second.activeSubreddits.join(" "),
    );
  } else {
    comparison = compareText(first.redditUsername, second.redditUsername);
  }

  if (comparison === 0) {
    comparison = compareText(first.redditUsername, second.redditUsername);
  }

  return direction === "asc" ? comparison : -comparison;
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

            // Keyboard activation does not fire pointerdown.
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

function IntentPill({ intent }: { intent: OpportunityIntent }) {
  return (
    <span
      className={[
        RELATIONSHIP_PILL_BASE_CLASS,
        INTENT_PILL_STYLES[intent],
      ].join(" ")}
      style={{ borderRadius: 5 }}
      title={intent}
    >
      <span className="whitespace-nowrap">{intent}</span>
    </span>
  );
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

function OpportunityHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenPerson,
  onOpenEvidence,
  onAddRelationship,
  onAddWatchlist,
  relationshipAdded,
  watching,
  savingRelationship,
  savingWatchlist,
}: {
  card: NonNullable<OpportunityHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenPerson: (opportunity: Opportunity) => void;
  onOpenEvidence: (opportunity: Opportunity) => void;
  onAddRelationship: (opportunity: Opportunity) => void | Promise<void>;
  onAddWatchlist: (opportunity: Opportunity) => void | Promise<void>;
  relationshipAdded: boolean;
  watching: boolean;
  savingRelationship: boolean;
  savingWatchlist: boolean;
}) {
  const { opportunity } = card;

  return (
    <div
      role="dialog"
      aria-label={`${opportunity.redditUsername} opportunity preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[200] w-[340px] bg-transparent text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        filter:
          "drop-shadow(0 14px 24px rgba(28, 40, 64, 0.18)) drop-shadow(0 2px 5px rgba(28, 40, 64, 0.10))",
      }}
    >
      <div
        className="overflow-hidden border border-[#e1e2e5] bg-[#FAFAFA]"
        style={{ borderRadius: 14 }}
      >
        <div className="flex min-h-[62px] items-center gap-[10px] px-[12px] py-[10px]">
          <NeutralPersonAvatar
            username={opportunity.redditUsername}
            avatarUrl={opportunity.avatarUrl}
            size={32}
          />

          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={() => onOpenPerson(opportunity)}
              className="block w-full truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              u/{opportunity.redditUsername}
            </button>
            <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
              {opportunity.searchNames.join(", ") || "Tracked opportunity"}
            </div>
          </div>
        </div>

        <div className="border-y border-[#ececef] bg-[#FAFAFA] px-[12px] py-[9px]">
          <div className="flex flex-wrap items-center gap-[6px]">
            <IntentPill intent={opportunity.intent} />
            <span className="text-[12px] text-[#85878b]">
              {opportunity.matchScore !== null
                ? `${Math.round(opportunity.matchScore)}% match`
                : "No score"}
            </span>
          </div>
          <p className="mt-[8px] line-clamp-3 text-[12px] leading-[18px] text-[#55575b]">
            {opportunity.reason}
          </p>
        </div>

        <div className="px-[10px] py-[8px]">
          <button
            type="button"
            onClick={() => onOpenEvidence(opportunity)}
            className="flex min-h-[34px] w-full items-center gap-[8px] px-[8px] text-left text-[13px] text-[#266df0] transition-colors hover:bg-black/[0.035]"
            style={{ borderRadius: 8 }}
          >
            <ExternalLink className="h-[14px] w-[14px] shrink-0 text-[#65676b]" strokeWidth={1.8} />
            <span className="min-w-0 flex-1 truncate">
              {opportunity.latestEvidence}
            </span>
            <span className="shrink-0 text-[11px] text-[#989a9e]">
              {opportunity.evidenceCount} evidence
            </span>
          </button>
        </div>

        <div className="flex min-h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px] py-[8px]">
          <button
            type="button"
            disabled={savingRelationship || relationshipAdded}
            onClick={() => void onAddRelationship(opportunity)}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500] disabled:cursor-default disabled:opacity-75",
              relationshipAdded
                ? "border-[#ececef] bg-[#fff] text-[#44464a]"
                : "border-[#ececef] bg-[#fff] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            {savingRelationship ? (
              <LoaderCircle className="h-[14px] w-[14px] animate-spin" strokeWidth={1.8} />
            ) : relationshipAdded ? (
              <Check className="h-[14px] w-[14px]" strokeWidth={2} />
            ) : (
              <UserRoundPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            )}
            {savingRelationship
              ? "Saving…"
              : relationshipAdded
                ? "Added"
                : "Add relationship"}
          </button>

          <button
            type="button"
            disabled={savingWatchlist}
            onClick={() => void onAddWatchlist(opportunity)}
            title={watching ? "Remove from watchlist" : "Add to watchlist"}
            className={[
              "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[12px] font-[500] disabled:cursor-default disabled:opacity-75",
              watching
                ? "border-[#ececef] bg-[#fff] text-[#44464a]"
                : "border-[#ececef] bg-[#fff] text-[#44464a] hover:bg-[#f6f6f6]",
            ].join(" ")}
            style={{ borderRadius: 8 }}
          >
            {savingWatchlist ? (
              <LoaderCircle className="h-[14px] w-[14px] animate-spin" strokeWidth={1.8} />
            ) : watching ? (
              <Check className="h-[14px] w-[14px]" strokeWidth={2} />
            ) : (
              <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            )}
            {savingWatchlist ? "Saving…" : watching ? "Watching" : "Add to watchlist"}
          </button>
        </div>
      </div>
    </div>
  );
}

// BANTICO DISPLAY PANEL: sorting + property/channel visibility
export default function WatchlistsPage() {
  const router = useRouter();
  const [selectedPersonKey, setSelectedPersonKey] = useState("");

  useEffect(() => {
    const syncSelectedPersonKey = () => {
      const nextPersonKey =
        new URLSearchParams(window.location.search).get("person")?.trim() || "";

      setSelectedPersonKey(nextPersonKey);
    };

    syncSelectedPersonKey();
    window.addEventListener("popstate", syncSelectedPersonKey);

    return () => {
      window.removeEventListener("popstate", syncSelectedPersonKey);
    };
  }, []);

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [trackedSearches, setTrackedSearches] = useState<TrackedSearch[]>([]);
  const [storedResults, setStoredResults] = useState<StoredResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [activityFilters, setActivityFilters] = useState<WatchlistActivityFilter[]>([]);
  const [searchText, setSearchText] = useState("");
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [openMenu, setOpenMenu] = useState<"view" | "filter" | "export" | null>(
    null,
  );
  const [exportingFormat, setExportingFormat] =
    useState<ExportFormat | null>(null);
  const [exportNotice, setExportNotice] = useState<ExportNotice>(null);
  const [showDisplaySortPicker, setShowDisplaySortPicker] = useState(false);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] =
    useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [hiddenColumns, setHiddenColumns] = useState<ColumnKey[]>([]);
  const [sortState, setSortState] = useState<ColumnSortState>(null);
  const [columnMenu, setColumnMenu] = useState<ColumnMenuState>(null);
  const [addColumnMenu, setAddColumnMenu] =
    useState<AddColumnMenuState>(null);
  const [calculationMenu, setCalculationMenu] =
    useState<CalculationMenuState>(null);
  const [columnCalculations, setColumnCalculations] = useState<
    Partial<Record<ColumnKey, CalculationType>>
  >({});
  const [draggingColumn, setDraggingColumn] = useState<ColumnKey | null>(null);
  const [columnDragMoved, setColumnDragMoved] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [hoverCard, setHoverCard] = useState<OpportunityHoverCardState>(null);
  const [savedRelationshipIds, setSavedRelationshipIds] = useState<Set<string>>(
    new Set(),
  );
  const [watchedRelationshipIds, setWatchedRelationshipIds] = useState<Set<string>>(
    new Set(),
  );
  const [watchlistEntries, setWatchlistEntries] = useState<Opportunity[]>([]);
  const [activitySummaries, setActivitySummaries] = useState<
    Record<string, WatchlistActivitySummary>
  >({});
  const [savingRelationshipIds, setSavingRelationshipIds] = useState<Set<string>>(
    new Set(),
  );
  const [savingWatchlistIds, setSavingWatchlistIds] = useState<Set<string>>(
    new Set(),
  );
  const [actionNotice, setActionNotice] = useState<ExportNotice>(null);
  const visibleNotice = actionNotice || exportNotice;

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
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const backendRefreshAttemptedIdsRef = useRef<Set<string>>(new Set());
  const backendRefreshInFlightIdsRef = useRef<Set<string>>(new Set());
  const activityUnsubscribersRef = useRef<Map<string, Unsubscribe>>(new Map());
  const activityWatchStartRef = useRef<Map<string, number>>(new Map());
  const watchlistsViewedRef = useRef(false);

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHiddenColumns(loadHiddenColumns());
    setHydrated(true);

    return onAuthStateChanged(auth, (user) => {
      setCurrentUserId(user?.uid ?? null);

      if (!user) {
        setWorkspaceContext(null);
        setTrackedSearches([]);
        setStoredResults([]);
        setWatchlistEntries([]);
        setIsLoading(false);
        return;
      }

      setIsLoading(true);

      void resolveWatchlistWorkspaceContext(user)
        .then((context) => {
          setWorkspaceContext(context);
          setLoadError(null);
        })
        .catch((error) => {
          console.error(
            "Watchlist organisation/workspace could not be resolved",
            error,
          );
          setWorkspaceContext(null);
          setWatchlistEntries([]);
          setLoadError(
            error instanceof Error
              ? error.message
              : "Your Bantico organisation/workspace could not be found.",
          );
          setIsLoading(false);
        });
    });
  }, []);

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


  useEffect(() => {
    backendRefreshAttemptedIdsRef.current = new Set();
    backendRefreshInFlightIdsRef.current = new Set();

    for (const unsubscribe of activityUnsubscribersRef.current.values()) {
      unsubscribe();
    }
    activityUnsubscribersRef.current.clear();
    activityWatchStartRef.current.clear();
    setActivitySummaries({});

    if (!currentUserId || !workspaceContext) {
      if (!currentUserId) {
        setSavedRelationshipIds(new Set());
        setWatchedRelationshipIds(new Set());
        setWatchlistEntries([]);
        setIsLoading(false);
      }
      return;
    }

    const resolvedWorkspaceContext = workspaceContext;
    const workspaceRef =
      getWatchlistWorkspaceRef(resolvedWorkspaceContext);

    const relationshipsReference = collection(
      workspaceRef,
      "relationships",
    );

    const watchlistReference = collection(
      workspaceRef,
      "relationshipWatchlist",
    );

    const unsubscribeRelationships = onSnapshot(
      relationshipsReference,
      (snapshot) => {
        setSavedRelationshipIds(new Set(snapshot.docs.map((item) => item.id)));
      },
      (error) => {
        console.error("Relationships could not be loaded", error);
      },
    );

    const unsubscribeWatchlist = onSnapshot(
      watchlistReference,
      (snapshot) => {
        const activeDocuments = snapshot.docs.filter((item) => {
          const data = item.data();
          const status = readString(data.status).toLowerCase();

          return (
            data.active !== false &&
            status !== "paused" &&
            status !== "removed" &&
            status !== "deleted"
          );
        });

        // One-time v2 timing repair.
        // The previous implementation could preserve old document timestamps,
        // so people added to the Watchlist together appeared to have different
        // "Watching since" dates. Version 2 establishes one real watch-session
        // start and clears fake activity timestamps exactly once.
        for (const item of activeDocuments) {
          const data = item.data();
          const timingVersion = Number(data.watchTimingVersion || 0);

          if (timingVersion < 2) {
            void setDoc(
              item.ref,
              {
                watchTimingVersion: 2,
                watchStartedAt: serverTimestamp(),
                addedToWatchlistAt: serverTimestamp(),
                watchingSince: serverTimestamp(),
                latestActivityAt: null,
                lastActivityAt: null,
                lastActiveAt: null,
                postsSinceAdded: 0,
                commentsSinceAdded: 0,
                unseenActivityCount: 0,
                newActivityCount: 0,
                relevantMatchCount: 0,
                latestActivity: "",
                latestActivityUrl: "",
                latestActivityType: "",
                updatedAt: serverTimestamp(),
              },
              { merge: true },
            ).catch((error) => {
              console.error(
                `Could not repair Watchlist timing for ${item.id}`,
                error,
              );
            });
          }
        }

        const activeEntries = activeDocuments.map(mapWatchlistDocument);

        const activeIds = new Set(activeEntries.map((entry) => entry.id));

        for (const [watchlistId, unsubscribe] of activityUnsubscribersRef.current) {
          if (activeIds.has(watchlistId)) continue;
          unsubscribe();
          activityUnsubscribersRef.current.delete(watchlistId);
          activityWatchStartRef.current.delete(watchlistId);
          setActivitySummaries((current) => {
            const next = { ...current };
            delete next[watchlistId];
            return next;
          });
        }

        for (const entry of activeEntries) {
          const existingStart =
            activityWatchStartRef.current.get(entry.id) || 0;
          const existingUnsubscribe =
            activityUnsubscribersRef.current.get(entry.id);

          if (
            existingUnsubscribe &&
            existingStart === entry.watchingSince
          ) {
            continue;
          }

          if (existingUnsubscribe) {
            existingUnsubscribe();
            activityUnsubscribersRef.current.delete(entry.id);
          }

          activityWatchStartRef.current.set(
            entry.id,
            entry.watchingSince,
          );

          const activitiesReference = collection(
            workspaceRef,
            "relationshipWatchlist",
            entry.id,
            "activities",
          );

          const unsubscribeActivities = onSnapshot(
            activitiesReference,
            (activitySnapshot) => {
              const summary = summarizeWatchlistActivities(
                activitySnapshot.docs,
                entry.watchingSince,
              );

              setActivitySummaries((current) => ({
                ...current,
                [entry.id]: summary,
              }));
            },
            (error) => {
              console.error(
                `Watchlist activity could not be loaded for ${entry.id}`,
                error,
              );
            },
          );

          activityUnsubscribersRef.current.set(
            entry.id,
            unsubscribeActivities,
          );
        }

        setWatchedRelationshipIds(
          new Set(
            activeEntries.map((item) => item.relationshipId || item.id),
          ),
        );
        setWatchlistEntries(activeEntries);
        setLoadError(null);
        setIsLoading(false);

        const watchlistIdsToRefresh = activeEntries
          .map((entry) => entry.id)
          .filter(
            (watchlistId) =>
              !backendRefreshAttemptedIdsRef.current.has(watchlistId) &&
              !backendRefreshInFlightIdsRef.current.has(watchlistId),
          );

        for (const watchlistId of watchlistIdsToRefresh) {
          backendRefreshAttemptedIdsRef.current.add(watchlistId);
          backendRefreshInFlightIdsRef.current.add(watchlistId);

          void refreshWatchlistFromBackend(watchlistId, resolvedWorkspaceContext)
            .then((result) => {
              setWatchlistEntries((currentEntries) =>
                currentEntries.map((entry) =>
                  entry.id === watchlistId
                    ? {
                        ...entry,
                        newActivityCount: Math.max(
                          entry.newActivityCount,
                          Math.max(0, Number(result.unseenActivityCount) || 0),
                        ),
                        postsSinceAdded: Math.max(
                          entry.postsSinceAdded,
                          Math.max(0, Number(result.postsSinceAdded) || 0),
                        ),
                        commentsSinceAdded: Math.max(
                          entry.commentsSinceAdded,
                          Math.max(0, Number(result.commentsSinceAdded) || 0),
                        ),
                      }
                    : entry,
                ),
              );
            })
            .catch((error) => {
              console.error(
                `Watchlist backend refresh failed for ${watchlistId}`,
                error,
              );
            })
            .finally(() => {
              backendRefreshInFlightIdsRef.current.delete(watchlistId);
            });
        }
      },
      (error) => {
        console.error("Watchlist could not be loaded", error);
        setWatchlistEntries([]);
        setLoadError("Watchlist could not be loaded from Firebase.");
        setIsLoading(false);
      },
    );

    return () => {
      unsubscribeRelationships();
      unsubscribeWatchlist();

      for (const unsubscribe of activityUnsubscribersRef.current.values()) {
        unsubscribe();
      }
      activityUnsubscribersRef.current.clear();
      activityWatchStartRef.current.clear();
    };
  }, [currentUserId, workspaceContext]);

  useEffect(() => {
    if (
      watchlistsViewedRef.current ||
      isLoading ||
      !currentUserId ||
      !workspaceContext
    ) {
      return;
    }

    watchlistsViewedRef.current = true;

    identifyMixpanelUser(
      currentUserId,
    );

    trackMixpanel(
      "Watchlists Viewed",
      {
        source:
          "watchlists",
        platform:
          "reddit",
        watchedCount:
          watchlistEntries.length,
        withNewActivityCount:
          watchlistEntries.filter(
            (entry) =>
              entry.newActivityCount >
              0,
          ).length,
        relationshipCount:
          watchlistEntries.filter(
            (entry) =>
              entry.isRelationship ||
              savedRelationshipIds.has(
                entry.relationshipId,
              ),
          ).length,
      },
    );
  }, [
    currentUserId,
    isLoading,
    savedRelationshipIds,
    watchlistEntries,
    workspaceContext,
  ]);

  const watchlistRefreshKey = useMemo(
    () => watchlistEntries.map((entry) => entry.id).sort().join("|"),
    [watchlistEntries],
  );

  useEffect(() => {
    if (!currentUserId || !watchlistRefreshKey || !workspaceContext) return;

    const resolvedWorkspaceContext = workspaceContext;

    const refreshVisibleWatchlists = () => {
      const watchlistIds = watchlistRefreshKey.split("|").filter(Boolean);

      for (const watchlistId of watchlistIds) {
        if (backendRefreshInFlightIdsRef.current.has(watchlistId)) continue;

        backendRefreshInFlightIdsRef.current.add(watchlistId);
        void refreshWatchlistFromBackend(
          watchlistId,
          resolvedWorkspaceContext,
        )
          .catch((error) => {
            console.error(
              `Scheduled Watchlist refresh failed for ${watchlistId}`,
              error,
            );
          })
          .finally(() => {
            backendRefreshInFlightIdsRef.current.delete(watchlistId);
          });
      }
    };

    const intervalId = window.setInterval(
      refreshVisibleWatchlists,
      2 * 60 * 1000,
    );

    return () => window.clearInterval(intervalId);
  }, [currentUserId, watchlistRefreshKey, workspaceContext]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!exportNotice) return;

    const timeout = window.setTimeout(() => {
      setExportNotice(null);
    }, 3_200);

    return () => window.clearTimeout(timeout);
  }, [exportNotice]);

  useEffect(() => {
    if (!actionNotice) return;

    const timeout = window.setTimeout(() => {
      setActionNotice(null);
    }, 3_200);

    return () => window.clearTimeout(timeout);
  }, [actionNotice]);

  const rows = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();

    const filteredRows = watchlistEntries
      .map((entry) => {
        const activitySummary = activitySummaries[entry.id];

        return {
          ...entry,
          ...(activitySummary
            ? {
                // These fields mean "since I started watching", so only the
                // filtered activity subcollection is allowed to populate them.
                newActivityCount: activitySummary.newActivityCount,
                postsSinceAdded: activitySummary.postsSinceAdded,
                commentsSinceAdded: activitySummary.commentsSinceAdded,
                latestActivity: activitySummary.latestActivity,
                latestActivityUrl: activitySummary.latestActivityUrl,
                latestActivityType: activitySummary.latestActivityType,
                lastActiveAt: activitySummary.lastActiveAt,
                activeSubreddits: activitySummary.activeSubreddits,
                evidenceCount:
                  activitySummary.postsSinceAdded +
                  activitySummary.commentsSinceAdded,
              }
            : {}),
          isRelationship:
            entry.isRelationship ||
            savedRelationshipIds.has(entry.relationshipId),
        };
      })
      .filter((entry) => {
        if (
          activityFilters.includes("New activity") &&
          entry.newActivityCount === 0
        ) {
          return false;
        }
        if (
          activityFilters.includes("Posts") &&
          entry.postsSinceAdded === 0
        ) {
          return false;
        }
        if (
          activityFilters.includes("Comments") &&
          entry.commentsSinceAdded === 0
        ) {
          return false;
        }

        if (!normalizedSearch) return true;

        return [
          entry.redditUsername,
          entry.displayName,
          entry.latestActivity,
          entry.addedFrom,
          entry.searchNames.join(" "),
          entry.activeSubreddits.join(" "),
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedSearch);
      });

    if (sortState) {
      return [...filteredRows].sort((first, second) =>
        compareOpportunities(
          first,
          second,
          sortState.column,
          sortState.direction,
        ),
      );
    }

    return [...filteredRows].sort((first, second) => {
      const unreadDifference = second.newActivityCount - first.newActivityCount;
      if (unreadDifference !== 0) return unreadDifference;

      const activityDifference = second.lastActiveAt - first.lastActiveAt;
      if (activityDifference !== 0) return activityDifference;

      return second.watchingSince - first.watchingSince;
    });
  }, [
    activityFilters,
    activitySummaries,
    savedRelationshipIds,
    searchText,
    sortState,
    watchlistEntries,
  ]);

  const visibleColumnOrder = useMemo<ColumnKey[]>(() => {
    const visibleColumns: ColumnKey[] = columnOrder.filter(
      (column) => !hiddenColumns.includes(column),
    );

    return visibleColumns.length > 0 ? visibleColumns : ["person"];
  }, [columnOrder, hiddenColumns]);

  const pageTitle = "Watchlists";
  const allVisibleSelected =
    rows.length > 0 && rows.every((opportunity) => selectedIds.has(opportunity.id));
  const someVisibleSelected =
    !allVisibleSelected &&
    rows.some((opportunity) => selectedIds.has(opportunity.id));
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
  }, [visibleColumnOrder, columnWidths]);

  function getCalculationCellValue(
    opportunity: Opportunity,
    column: ColumnKey,
  ): unknown {
    if (column === "person") {
      return opportunity.displayName || opportunity.redditUsername;
    }
    if (column === "newActivity") return opportunity.newActivityCount;
    if (column === "postsSinceAdded") return opportunity.postsSinceAdded;
    if (column === "commentsSinceAdded") return opportunity.commentsSinceAdded;
    if (column === "latestActivity") return opportunity.latestActivity;
    if (column === "lastActive") return opportunity.lastActiveAt || null;
    if (column === "watchingSince") return opportunity.watchingSince || null;
    if (column === "addedFrom") return opportunity.addedFrom;
    if (column === "relationship") {
      return opportunity.isRelationship
        ? opportunity.relationshipStage || "Relationship"
        : "Not added";
    }
    if (column === "trackedSearch") return opportunity.searchNames;
    if (column === "subreddit") return opportunity.activeSubreddits;
    return opportunity.redditUsername;
  }

  function isCalculationValueEmpty(value: unknown) {
    if (value === null || value === undefined) return true;
    if (typeof value === "string") return value.trim().length === 0;
    if (Array.isArray(value)) return value.length === 0;
    return false;
  }

  function getCalculationLabel(
    column: ColumnKey,
    calculation: CalculationType | undefined,
  ) {
    if (!calculation) return "+ Add calculation";

    const emptyCount = rows.reduce(
      (total, opportunity) =>
        total +
        (isCalculationValueEmpty(
          getCalculationCellValue(opportunity, column),
        )
          ? 1
          : 0),
      0,
    );
    const filledCount = Math.max(0, rows.length - emptyCount);
    const emptyPercent =
      rows.length > 0 ? Math.round((emptyCount / rows.length) * 100) : 0;
    const filledPercent =
      rows.length > 0 ? Math.round((filledCount / rows.length) * 100) : 0;

    if (calculation === "countEmpty") return `${emptyCount} empty`;
    if (calculation === "countFilled") return `${filledCount} filled`;
    if (calculation === "percentEmpty") return `${emptyPercent}% empty`;
    return `${filledPercent}% filled`;
  }

  function openCalculationMenu(
    column: ColumnKey,
    anchor: HTMLButtonElement,
  ) {
    const rectangle = anchor.getBoundingClientRect();
    const menuWidth = 220;
    const menuHeight = 160;
    const viewportPadding = 8;
    const gap = 2;

    let left = rectangle.right - menuWidth;
    left = Math.max(
      viewportPadding,
      Math.min(left, window.innerWidth - menuWidth - viewportPadding),
    );

    let top = rectangle.top - menuHeight - gap;

    if (top < viewportPadding) {
      top = rectangle.bottom + gap;
    }

    top = Math.max(
      viewportPadding,
      Math.min(top, window.innerHeight - menuHeight - viewportPadding),
    );

    setOpenMenu(null);
    setShowDisplaySortPicker(false);
    setColumnMenu(null);
    setAddColumnMenu(null);
    setCalculationMenu({ column, top, left });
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
    setCalculationMenu(null);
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
    setShowDisplaySortPicker(false);
    setColumnMenu(null);
    setCalculationMenu(null);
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
  }

  function toggleColumnVisibility(column: ColumnKey) {
    if (hiddenColumns.includes(column)) {
      showColumn(column);
      return;
    }

    hideColumn(column);
  }

  function getRowsForExport(scope: ExportScope) {
    if (scope === "selected") {
      return rows.filter((opportunity) => selectedIds.has(opportunity.id));
    }

    return rows;
  }

  function getExportValue(
    column: ColumnKey,
    opportunity: Opportunity,
    preserveDate: boolean,
  ): string | number | Date {
    if (column === "person") return `u/${opportunity.redditUsername}`;
    if (column === "newActivity") return opportunity.newActivityCount;
    if (column === "postsSinceAdded") return opportunity.postsSinceAdded;
    if (column === "commentsSinceAdded") return opportunity.commentsSinceAdded;
    if (column === "latestActivity") return opportunity.latestActivity;
    if (column === "lastActive") {
      if (!opportunity.lastActiveAt) return "";
      const date = new Date(opportunity.lastActiveAt);
      return preserveDate ? date : date.toISOString();
    }
    if (column === "watchingSince") {
      if (!opportunity.watchingSince) return "";
      const date = new Date(opportunity.watchingSince);
      return preserveDate ? date : date.toISOString();
    }
    if (column === "addedFrom") return opportunity.addedFrom;
    if (column === "relationship") {
      return opportunity.isRelationship
        ? opportunity.relationshipStage || "Relationship"
        : "Not added";
    }
    if (column === "trackedSearch") return opportunity.searchNames.join(", ");
    if (column === "subreddit") {
      return opportunity.activeSubreddits.map((item) => `r/${item}`).join(", ");
    }
    return opportunity.profileUrl;
  }

  function getExportLink(column: ColumnKey, opportunity: Opportunity) {
    if (column === "person" || column === "reddit") {
      return opportunity.profileUrl;
    }
    if (column === "latestActivity") return opportunity.latestActivityUrl;
    return "";
  }

  function getExportFileBaseName(scope: ExportScope) {
    const date = new Date().toISOString().slice(0, 10);
    const scopeName = scope === "selected" ? "selected" : "current-view";

    return `bantico-${sanitizeExportFileName(pageTitle)}-${scopeName}-${date}`;
  }

  async function exportOpportunities(
    format: ExportFormat,
    scope: ExportScope,
  ) {
    const exportRows = getRowsForExport(scope);

    if (exportRows.length === 0) {
      setExportNotice({
        message:
          scope === "selected"
            ? "Select at least one watched person first."
            : "There are no watched people to export.",
        tone: "error",
      });
      return;
    }

    const headers = visibleColumnOrder.map((column) => COLUMN_LABELS[column]);
    const fileBaseName = getExportFileBaseName(scope);

    setExportingFormat(format);

    try {
      if (format === "xlsx") {
        const XLSX = await import("xlsx");
        const matrix: (string | number | Date)[][] = [
          headers,
          ...exportRows.map((opportunity) =>
            visibleColumnOrder.map((column) => {
              const value = getExportValue(column, opportunity, true);
              return typeof value === "string"
                ? sanitizeSpreadsheetText(value)
                : value;
            }),
          ),
        ];

        const worksheet = XLSX.utils.aoa_to_sheet(matrix, {
          cellDates: true,
        });

        worksheet["!cols"] = visibleColumnOrder.map((column) => ({
          wch: Math.max(12, Math.min(58, Math.round(columnWidths[column] / 7))),
        }));
        worksheet["!autofilter"] = {
          ref: XLSX.utils.encode_range({
            s: { r: 0, c: 0 },
            e: {
              r: exportRows.length,
              c: Math.max(0, visibleColumnOrder.length - 1),
            },
          }),
        };

        exportRows.forEach((opportunity, rowIndex) => {
          visibleColumnOrder.forEach((column, columnIndex) => {
            const address = XLSX.utils.encode_cell({
              r: rowIndex + 1,
              c: columnIndex,
            });
            const cell = worksheet[address];
            if (!cell) return;

            if (
              (column === "lastActive" && opportunity.lastActiveAt) ||
              (column === "watchingSince" && opportunity.watchingSince)
            ) {
              cell.z = "yyyy-mm-dd hh:mm";
            }

            const hyperlink = getExportLink(column, opportunity);
            if (hyperlink) {
              cell.l = { Target: hyperlink };
            }
          });
        });

        const workbook = XLSX.utils.book_new();
        workbook.Props = {
          Title: `${pageTitle} people`,
          Subject: "Bantico watchlist export",
          Author: "Bantico",
          CreatedDate: new Date(),
        };
        XLSX.utils.book_append_sheet(workbook, worksheet, "Watchlist");
        XLSX.writeFile(workbook, `${fileBaseName}.xlsx`, {
          compression: true,
          cellDates: true,
        });
      } else if (format === "csv") {
        const csvRows = [
          headers.map(escapeCsvCell).join(","),
          ...exportRows.map((opportunity) =>
            visibleColumnOrder
              .map((column) =>
                escapeCsvCell(getExportValue(column, opportunity, false)),
              )
              .join(","),
          ),
        ];

        downloadBrowserFile(
          new Blob([`\uFEFF${csvRows.join("\r\n")}`], {
            type: "text/csv;charset=utf-8",
          }),
          `${fileBaseName}.csv`,
        );
      } else {
        const watchlistPeopleForJson = exportRows.map((opportunity) =>
          Object.fromEntries(
            visibleColumnOrder.map((column) => [
              COLUMN_LABELS[column],
              getExportValue(column, opportunity, false),
            ]),
          ),
        );

        const json = JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            title: pageTitle,
            scope,
            rowCount: watchlistPeopleForJson.length,
            columns: headers,
            people: watchlistPeopleForJson,
          },
          null,
          2,
        );

        downloadBrowserFile(
          new Blob([json], { type: "application/json;charset=utf-8" }),
          `${fileBaseName}.json`,
        );
      }

      const userId =
        auth.currentUser?.uid ||
        currentUserId;

      if (userId) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Watchlist Exported",
          {
            source:
              "watchlists",
            format,
            scope,
            exportedCount:
              exportRows.length,
            columnCount:
              visibleColumnOrder.length,
            filtered:
              rows.length !==
              watchlistEntries.length,
          },
        );
      }

      setOpenMenu(null);
      setExportNotice({
        message: `${exportRows.length} ${
          exportRows.length === 1 ? "person" : "people"
        } exported as ${format.toUpperCase()}.`,
        tone: "success",
      });
    } catch (error) {
      console.error(`Could not export ${format}`, error);
      setExportNotice({
        message:
          format === "xlsx"
            ? 'Excel export failed. Run "npm install xlsx" and try again.'
            : "The export could not be created. Please try again.",
        tone: "error",
      });
    } finally {
      setExportingFormat(null);
    }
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
    setHoverCard(null);
    setOpenMenu(null);
    setColumnMenu(null);
    setAddColumnMenu(null);
    setCalculationMenu(null);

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
        rows.forEach((opportunity) => next.delete(opportunity.id));
      } else {
        rows.forEach((opportunity) => next.add(opportunity.id));
      }

      return next;
    });
  }

  function toggleActivityFilter(filter: WatchlistActivityFilter) {
    setActivityFilters((current) =>
      current.includes(filter)
        ? current.filter((item) => item !== filter)
        : [...current, filter],
    );
  }

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function scheduleHoverCard(
    opportunity: Opportunity,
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

      setHoverCard({ opportunity, top, left });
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
      setHoverCard(null);
    }, 150);
  }

  function openWatchlistDiscover(
    location:
      | "header_icon"
      | "header_button",
  ) {
    const userId =
      auth.currentUser?.uid ||
      currentUserId;

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Watchlist Add People Clicked",
        {
          source:
            "watchlists",
          platform:
            "reddit",
          location,
        },
      );
    }

    router.push(
      "/discover",
    );
  }

  function trackWatchlistEvidenceOpened(
    opportunity: Opportunity,
    location:
      | "hover_card"
      | "table",
  ) {
    const userId =
      auth.currentUser?.uid ||
      currentUserId;

    if (!userId) {
      return;
    }

    identifyMixpanelUser(
      userId,
    );

    trackMixpanel(
      "Evidence Opened",
      {
        source:
          "watchlists",
        platform:
          "reddit",
        location,
        evidenceType:
          opportunity.latestActivityType,
        newActivityCount:
          opportunity.newActivityCount,
        evidenceCount:
          opportunity.evidenceCount,
        hasRelationship:
          opportunity.isRelationship ||
          savedRelationshipIds.has(
            opportunity.relationshipId,
          ),
      },
    );
  }

  function openOpportunityPerson(opportunity: Opportunity) {
    setHoverCard(null);

    const userId = auth.currentUser?.uid || currentUserId;

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Watchlist Person Viewed",
        {
          source:
            "watchlists",
          platform:
            "reddit",
          newActivityCount:
            opportunity.newActivityCount,
          postsSinceAdded:
            opportunity.postsSinceAdded,
          commentsSinceAdded:
            opportunity.commentsSinceAdded,
          latestActivityType:
            opportunity.latestActivityType,
          hasRelationship:
            opportunity.isRelationship ||
            savedRelationshipIds.has(
              opportunity.relationshipId,
            ),
          hasEvidence:
            Boolean(
              opportunity.latestEvidenceUrl,
            ),
        },
      );
    }

    // The route ID is the Firestore relationshipWatchlist document ID.
    // The detail page can therefore read:
    // users/{userId}/relationshipWatchlist/{watchlistId}
    router.push(`/watchlists/${encodeURIComponent(opportunity.id)}`, {
      scroll: false,
    });
  }

  function openEvidence(opportunity: Opportunity) {
    trackWatchlistEvidenceOpened(
      opportunity,
      "hover_card",
    );

    window.open(
      opportunity.latestEvidenceUrl,
      "_blank",
      "noopener,noreferrer",
    );
  }

  function getOpportunityActionDetail(opportunity: Opportunity) {
    return {
      personKey: opportunity.personKey,
      redditUsername: opportunity.redditUsername,
      profileUrl: opportunity.profileUrl,
      avatarUrl: opportunity.avatarUrl || null,
      searchIds: opportunity.searchIds,
      reason: opportunity.reason,
      evidenceUrl: opportunity.latestEvidenceUrl,
    };
  }

  function setRelationshipSaving(documentId: string, saving: boolean) {
    setSavingRelationshipIds((current) => {
      const next = new Set(current);
      if (saving) next.add(documentId);
      else next.delete(documentId);
      return next;
    });
  }

  function setWatchlistSaving(documentId: string, saving: boolean) {
    setSavingWatchlistIds((current) => {
      const next = new Set(current);
      if (saving) next.add(documentId);
      else next.delete(documentId);
      return next;
    });
  }

  async function addRelationship(
    opportunity: Opportunity,
    showNotice = true,
  ) {
    const userId = auth.currentUser?.uid || currentUserId;
    const relationshipDocumentId =
      getOpportunityRelationshipDocumentId(opportunity);

    if (!userId) {
      setActionNotice({
        message: "You must be signed in to save a relationship.",
        tone: "error",
      });
      return;
    }

    if (!relationshipDocumentId) {
      setActionNotice({
        message: "This Reddit profile cannot be saved.",
        tone: "error",
      });
      return;
    }

    if (savedRelationshipIds.has(relationshipDocumentId)) {
      if (showNotice) {
        setActionNotice({
          message: `u/${opportunity.redditUsername} is already in relationships.`,
          tone: "success",
        });
      }
      return;
    }

    setRelationshipSaving(relationshipDocumentId, true);

    try {
      if (!workspaceContext) {
        throw new Error(
          "Your Bantico organisation/workspace is not loaded yet.",
        );
      }

      const workspaceRef =
        getWatchlistWorkspaceRef(workspaceContext);

      const relationshipRef = doc(
        collection(workspaceRef, "relationships"),
        relationshipDocumentId,
      );
      const existingRelationship = await getDoc(relationshipRef);
      const isNewRelationship = !existingRelationship.exists();

      await setDoc(
        relationshipRef,
        {
          ...buildOpportunityRelationshipData(
            opportunity,
            isNewRelationship,
          ),
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          savedByUid: auth.currentUser?.uid || null,
        },
        { merge: true },
      );

      if (isNewRelationship) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Relationship Created",
          {
            source:
              "watchlists",
            platform:
              "reddit",
            creationMethod:
              "watchlist",
            intent:
              opportunity.intent,
            matchScore:
              opportunity.matchScore,
            evidenceCount:
              opportunity.evidenceCount,
            hadNewActivity:
              opportunity.newActivityCount >
              0,
          },
        );
      }

      setSavedRelationshipIds((current) => {
        const next = new Set(current);
        next.add(relationshipDocumentId);
        return next;
      });

      window.dispatchEvent(
        new CustomEvent("bantico:opportunity-add-relationship", {
          detail: getOpportunityActionDetail(opportunity),
        }),
      );

      if (showNotice) {
        setActionNotice({
          message: `u/${opportunity.redditUsername} added to relationships.`,
          tone: "success",
        });
      }
    } catch (error) {
      console.error("Relationship could not be saved", error);
      setActionNotice({
        message:
          error instanceof Error
            ? error.message
            : "Could not save this relationship.",
        tone: "error",
      });
    } finally {
      setRelationshipSaving(relationshipDocumentId, false);
    }
  }

  async function saveWatchlistState(
    opportunity: Opportunity,
    shouldWatch: boolean,
    showNotice = true,
  ) {
    const userId = auth.currentUser?.uid || currentUserId;
    const relationshipDocumentId =
      getOpportunityRelationshipDocumentId(opportunity);

    if (!userId) {
      setActionNotice({
        message: "You must be signed in to use the watchlist.",
        tone: "error",
      });
      return;
    }

    if (!relationshipDocumentId) {
      setActionNotice({
        message: "This Reddit profile cannot be watched.",
        tone: "error",
      });
      return;
    }

    setWatchlistSaving(relationshipDocumentId, true);

    try {
      if (!workspaceContext) {
        throw new Error(
          "Your Bantico organisation/workspace is not loaded yet.",
        );
      }

      const workspaceRef =
        getWatchlistWorkspaceRef(workspaceContext);

      const watchlistRef = doc(
        collection(workspaceRef, "relationshipWatchlist"),
        relationshipDocumentId,
      );

      if (shouldWatch) {
        const existingWatchlistEntry = await getDoc(watchlistRef);
        const existingData = existingWatchlistEntry.exists()
          ? existingWatchlistEntry.data()
          : null;
        const existingStatus = readString(existingData?.status).toLowerCase();
        const isNewWatchlistEntry = !existingWatchlistEntry.exists();
        const isRestartingWatch =
          isNewWatchlistEntry ||
          existingData?.active === false ||
          existingStatus === "paused" ||
          existingStatus === "removed" ||
          existingStatus === "deleted";

        await setDoc(
          watchlistRef,
          {
            ...buildOpportunityWatchlistData(
              opportunity,
              relationshipDocumentId,
              isNewWatchlistEntry,
            ),
            ...(isRestartingWatch
              ? {
                  watchTimingVersion: 2,
                  watchStartedAt: serverTimestamp(),
                  addedToWatchlistAt: serverTimestamp(),
                  watchingSince: serverTimestamp(),
                  postsSinceAdded: 0,
                  commentsSinceAdded: 0,
                  unseenActivityCount: 0,
                  newActivityCount: 0,
                  relevantMatchCount: 0,
                  latestActivity: "",
                  latestActivityAt: null,
                  lastActivityAt: null,
                  lastActiveAt: null,
                  lastSyncStatus: "pending",
                }
              : {}),
            organisationId: workspaceContext.organisationId,
            workspaceId: workspaceContext.workspaceId,
            savedByUid: auth.currentUser?.uid || null,
          },
          { merge: true },
        );

        if (isNewWatchlistEntry) {
          identifyMixpanelUser(
            userId,
          );

          trackMixpanel(
            "Watchlist Added",
            {
              source:
                "watchlists",
              platform:
                "reddit",
              creationMethod:
                "watchlist",
              intent:
                opportunity.intent,
              matchScore:
                opportunity.matchScore,
              evidenceCount:
                opportunity.evidenceCount,
            },
          );
        } else if (
          isRestartingWatch
        ) {
          identifyMixpanelUser(
            userId,
          );

          trackMixpanel(
            "Watchlist Restarted",
            {
              source:
                "watchlists",
              platform:
                "reddit",
              intent:
                opportunity.intent,
              hasRelationship:
                opportunity.isRelationship ||
                savedRelationshipIds.has(
                  opportunity.relationshipId,
                ),
            },
          );
        }
      } else {
        await deleteDoc(
          watchlistRef,
        );

        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Watchlist Removed",
          {
            source:
              "watchlists",
            platform:
              "reddit",
            hadNewActivity:
              opportunity.newActivityCount >
              0,
            evidenceCount:
              opportunity.evidenceCount,
            hasRelationship:
              opportunity.isRelationship ||
              savedRelationshipIds.has(
                opportunity.relationshipId,
              ),
          },
        );
      }

      setWatchedRelationshipIds((current) => {
        const next = new Set(current);
        if (shouldWatch) next.add(relationshipDocumentId);
        else next.delete(relationshipDocumentId);
        return next;
      });

      if (shouldWatch) {
        window.dispatchEvent(
          new CustomEvent("bantico:opportunity-add-watchlist", {
            detail: getOpportunityActionDetail(opportunity),
          }),
        );
      }

      if (showNotice) {
        setActionNotice({
          message: shouldWatch
            ? `u/${opportunity.redditUsername} added to the watchlist.`
            : `u/${opportunity.redditUsername} removed from the watchlist.`,
          tone: "success",
        });
      }
    } catch (error) {
      console.error("Watchlist could not be updated", error);
      setActionNotice({
        message:
          error instanceof Error
            ? error.message
            : "Could not update the watchlist.",
        tone: "error",
      });
    } finally {
      setWatchlistSaving(relationshipDocumentId, false);
    }
  }

  async function addToWatchlist(opportunity: Opportunity) {
    const relationshipDocumentId =
      getOpportunityRelationshipDocumentId(opportunity);
    const currentlyWatching =
      relationshipDocumentId &&
      watchedRelationshipIds.has(relationshipDocumentId);

    await saveWatchlistState(opportunity, !currentlyWatching);
  }

  async function addSelectedRelationships() {
    const selectedOpportunities = rows.filter((opportunity) =>
      selectedIds.has(opportunity.id),
    );

    if (!selectedOpportunities.length) return;

    await Promise.all(
      selectedOpportunities.map((opportunity) =>
        addRelationship(opportunity, false),
      ),
    );

    setSelectedIds(new Set());
    setActionNotice({
      message: `${selectedOpportunities.length} ${
        selectedOpportunities.length === 1 ? "relationship" : "relationships"
      } saved.`,
      tone: "success",
    });
  }

  async function addSelectedToWatchlist() {
    const selectedOpportunities = rows.filter((opportunity) =>
      selectedIds.has(opportunity.id),
    );

    if (!selectedOpportunities.length) return;

    await Promise.all(
      selectedOpportunities.map((opportunity) =>
        saveWatchlistState(opportunity, true, false),
      ),
    );

    setSelectedIds(new Set());
    setActionNotice({
      message: `${selectedOpportunities.length} ${
        selectedOpportunities.length === 1 ? "person" : "people"
      } added to the watchlist.`,
      tone: "success",
    });
  }


  function getColumnIcon(column: ColumnKey) {
    if (column === "newActivity") return <Activity className="h-[14px] w-[14px]" />;
    if (column === "postsSinceAdded") return <FileText className="h-[14px] w-[14px]" />;
    if (column === "commentsSinceAdded") return <MessageCircle className="h-[14px] w-[14px]" />;
    if (column === "latestActivity") return <Zap className="h-[14px] w-[14px]" />;
    if (column === "lastActive") return <Clock3 className="h-[14px] w-[14px]" />;
    if (column === "watchingSince") return <BookmarkPlus className="h-[14px] w-[14px]" />;
    if (column === "addedFrom") return <Plus className="h-[14px] w-[14px]" />;
    if (column === "relationship") return <UserRound className="h-[14px] w-[14px]" />;
    if (column === "trackedSearch") return <Target className="h-[14px] w-[14px]" />;
    if (column === "subreddit") return <Hash className="h-[14px] w-[14px]" />;
    if (column === "reddit") return <MessageCircle className="h-[14px] w-[14px]" />;
    return <UserRound className="h-[14px] w-[14px]" />;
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
              label="Select all watched people"
              onChange={toggleAllVisible}
            />
            <span className="min-w-0 flex-1 truncate">Person</span>
          </>
        ) : (
          <>
            <span className="shrink-0 text-[#8b8d91]">
              {getColumnIcon(column)}
            </span>
            <span className="min-w-0 flex-1 truncate">
              {COLUMN_LABELS[column]}
            </span>
          </>
        )}
      </HeaderCell>
    );
  }

  function renderOpportunityCell(
    column: ColumnKey,
    opportunity: Opportunity,
    selected: boolean,
    isFirst: boolean,
  ) {
    const rowBackground = selected ? "bg-[#f3f1ff]" : "bg-[#FAFAFA]";
    const stickyClass = isFirst
      ? "sticky left-0 z-20 shadow-[1px_0_0_#ececef]"
      : "";
    const cellClass = [
      "h-[36px] border-b border-r border-[#ececef] px-[10px]",
      rowBackground,
      stickyClass,
    ].join(" ");

    const renderSimpleText = (value: string | number) => {
      const hasValue =
        typeof value === "number" || String(value || "").trim().length > 0;

      return (
        <td key={column} className={cellClass}>
          <span
            className="block truncate text-[13px] text-[#303236]"
            title={hasValue ? String(value) : ""}
          >
            {hasValue ? value : "—"}
          </span>
        </td>
      );
    };

    const renderChannelValue = (
      value: string,
      href: string,
      icon: React.ReactNode,
    ) => (
      <td key={column} className={cellClass}>
        {value ? (
          href ? (
            <a
              href={href}
              target={href.startsWith("mailto:") ? undefined : "_blank"}
              rel={href.startsWith("mailto:") ? undefined : "noreferrer"}
              className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236] hover:underline"
              title={value}
            >
              <span className="shrink-0 text-[#77797d]">{icon}</span>
              <span className="min-w-0 flex-1 truncate">
                {compactLinkLabel(value)}
              </span>
            </a>
          ) : (
            <div className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236]" title={value}>
              <span className="shrink-0 text-[#77797d]">{icon}</span>
              <span className="min-w-0 flex-1 truncate">{value}</span>
            </div>
          )
        ) : (
          <span className="text-[13px] text-[#9a9ca0]">—</span>
        )}
      </td>
    );

    if (column === "person") {
      return (
        <td key={column} className={cellClass}>
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox
              checked={selected}
              label={`Select ${opportunity.redditUsername}`}
              onChange={() => toggleRow(opportunity.id)}
            />
            <button
              type="button"
              onClick={() => openOpportunityPerson(opportunity)}
              onMouseEnter={(event) =>
                scheduleHoverCard(opportunity, event.currentTarget)
              }
              onMouseLeave={scheduleHoverClose}
              className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
              aria-current={
                selectedPersonKey === opportunity.personKey ? "page" : undefined
              }
            >
              <NeutralPersonAvatar
                username={opportunity.redditUsername}
                avatarUrl={opportunity.avatarUrl}
              />
              <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                u/{opportunity.redditUsername}
              </span>
            </button>
            {(() => {
              const relationshipDocumentId =
                getOpportunityRelationshipDocumentId(opportunity);
              const relationshipAdded =
                Boolean(relationshipDocumentId) &&
                savedRelationshipIds.has(relationshipDocumentId);
              const savingRelationship =
                Boolean(relationshipDocumentId) &&
                savingRelationshipIds.has(relationshipDocumentId);

              return (
                <button
                  type="button"
                  aria-label={
                    relationshipAdded
                      ? `${opportunity.redditUsername} is already a relationship`
                      : `Add ${opportunity.redditUsername} as a relationship`
                  }
                  title={relationshipAdded ? "Added to relationships" : "Add relationship"}
                  disabled={relationshipAdded || savingRelationship}
                  onClick={() => void addRelationship(opportunity)}
                  className={[
                    "flex h-[22px] w-[22px] shrink-0 items-center justify-center opacity-0 transition-opacity group-hover:opacity-100",
                    relationshipAdded
                      ? "text-[#4f8a5e]"
                      : "text-[#9da0a5] hover:bg-black/[0.04]",
                  ].join(" ")}
                  style={{ borderRadius: 5 }}
                >
                  {savingRelationship ? (
                    <LoaderCircle
                      className="h-[12px] w-[12px] animate-spin"
                      strokeWidth={1.8}
                    />
                  ) : relationshipAdded ? (
                    <Check className="h-[12px] w-[12px]" strokeWidth={2} />
                  ) : (
                    <UserRoundPlus
                      className="h-[12px] w-[12px]"
                      strokeWidth={1.8}
                    />
                  )}
                </button>
              );
            })()}
          </div>
        </td>
      );
    }

    if (column === "newActivity") {
      return (
        <td key={column} className={cellClass}>
          {opportunity.newActivityCount > 0 ? (
            <span
              className={[
                RELATIONSHIP_PILL_BASE_CLASS,
                RELATIONSHIP_PILL_COLORS.purple,
              ].join(" ")}
              style={{ borderRadius: 5 }}
            >
              <span className="whitespace-nowrap">
                {opportunity.newActivityCount} new
              </span>
            </span>
          ) : (
            <span className="text-[13px] text-[#9a9ca0]">0</span>
          )}
        </td>
      );
    }

    if (column === "postsSinceAdded") {
      return renderSimpleText(opportunity.postsSinceAdded);
    }

    if (column === "commentsSinceAdded") {
      return renderSimpleText(opportunity.commentsSinceAdded);
    }

    if (column === "latestActivity") {
      return (
        <td key={column} className={cellClass}>
          {opportunity.latestActivity ? (
            opportunity.latestActivityUrl ? (
              <a
                href={opportunity.latestActivityUrl}
                target="_blank"
                rel="noreferrer"
                onClick={() =>
                  trackWatchlistEvidenceOpened(
                    opportunity,
                    "table",
                  )
                }
                className="block min-w-0 truncate text-[13px] text-[#303236] hover:underline"
                title={opportunity.latestActivity}
              >
                {opportunity.latestActivity}
              </a>
            ) : (
              <div
                className="min-w-0 truncate text-[13px] text-[#303236]"
                title={opportunity.latestActivity}
              >
                {opportunity.latestActivity}
              </div>
            )
          ) : (
            <span className="text-[13px] text-[#9a9ca0]">No activity yet</span>
          )}
        </td>
      );
    }

    if (column === "lastActive") {
      return renderSimpleText(formatRelativeTime(opportunity.lastActiveAt));
    }

    if (column === "watchingSince") {
      return renderSimpleText(
        formatWatchingSince(opportunity.watchingSince),
      );
    }

    if (column === "addedFrom") {
      const trackedSearchId = opportunity.searchIds[0] || "";

      return (
        <td key={column} className={cellClass}>
          {trackedSearchId ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                router.push(
                  `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
                    trackedSearchId,
                  )}`,
                );
              }}
              className="block w-full whitespace-normal break-words text-left text-[13px] leading-[18px] text-[#303236] hover:underline"
              title={opportunity.addedFrom}
            >
              {opportunity.addedFrom}
            </button>
          ) : (
            <span
              className="block w-full whitespace-normal break-words text-[13px] leading-[18px] text-[#303236]"
              title={opportunity.addedFrom}
            >
              {opportunity.addedFrom}
            </span>
          )}
        </td>
      );
    }

    if (column === "relationship") {
      return (
        <td key={column} className={cellClass}>
          <span
            className={[
              RELATIONSHIP_PILL_BASE_CLASS,
              opportunity.isRelationship
                ? RELATIONSHIP_PILL_COLORS.green
                : RELATIONSHIP_PILL_COLORS.neutral,
            ].join(" ")}
            style={{ borderRadius: 5 }}
          >
            <span className="whitespace-nowrap">
              {opportunity.isRelationship
                ? opportunity.relationshipStage || "Relationship"
                : "Not added"}
            </span>
          </span>
        </td>
      );
    }

    if (column === "trackedSearch") {
      return renderSimpleText(opportunity.searchNames.join(", ") || "—");
    }

    if (column === "subreddit") {
      return renderSimpleText(
        opportunity.activeSubreddits.length
          ? opportunity.activeSubreddits.map((item) => `r/${item}`).join(", ")
          : "—",
      );
    }

    return renderChannelValue(
      `u/${opportunity.redditUsername}`,
      opportunity.profileUrl,
      <MessageCircle className="h-[13px] w-[13px]" strokeWidth={1.8} />,
    );
  }

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#FAFAFA] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => {
        setOpenMenu(null);
        setShowDisplaySortPicker(false);
        setColumnMenu(null);
        setAddColumnMenu(null);
        setCalculationMenu(null);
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
            <BookmarkPlus className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
            <h1 className="truncate text-[14px] font-[500] text-[#26272a]">
              {pageTitle}
            </h1>
          </div>

          <button
            type="button"
            className="inline-flex h-[30px] max-w-[260px] items-center gap-[6px] border border-[#dedfe2] bg-[#f1f1f1] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#ececec]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.8} />
            <span className="truncate">
              All watched people
            </span>
          </button>

          <button
            type="button"
            aria-label="Add people to watchlist"
            onClick={() =>
              openWatchlistDiscover(
                "header_icon",
              )
            }
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#77797d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setColumnMenu(null);
                setAddColumnMenu(null);
                setCalculationMenu(null);
                setShowDisplaySortPicker(false);
                setOpenMenu((current) =>
                  current === "export" ? null : "export",
                );
              }}
              className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.04]"
              style={{ borderRadius: 7 }}
            >
              <ArrowUpDown className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Export / Import
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "export" ? (
              <div
                role="menu"
                aria-label="Export and import watchlist"
                className="absolute right-0 top-[35px] z-[120] min-w-[200px] overflow-hidden border border-black/[0.08] bg-[#FAFAFA] p-[4px]"
                style={{
                  borderRadius: 8,
                  boxShadow:
                    "0 0 0 0.5px rgba(16, 17, 18, 0.10), 0 6px 18px rgba(16, 17, 18, 0.10)",
                }}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOpenMenu(null);
                    router.push("/chats");
                  }}
                  className="flex h-[31px] w-full items-center rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#44464a] hover:bg-black/[0.04]"
                >
                  Import accounts in chat
                </button>

                <div className="self-stretch py-[4px]">
                  <div className="h-px w-full bg-black/[0.08]" />
                </div>

                <button
                  type="button"
                  role="menuitem"
                  disabled={exportingFormat !== null}
                  onClick={() => exportOpportunities("csv", "view")}
                  className="flex h-[31px] w-full items-center rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#44464a] hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-50"
                >
                  Export view as CSV
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={exportingFormat !== null}
                  onClick={() => exportOpportunities("xlsx", "view")}
                  className="flex h-[31px] w-full items-center rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#44464a] hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-50"
                >
                  Export view as Excel (XLSX)
                </button>

                <button
                  type="button"
                  role="menuitem"
                  disabled={exportingFormat !== null}
                  onClick={() => exportOpportunities("json", "view")}
                  className="flex h-[31px] w-full items-center rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#44464a] hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-50"
                >
                  Export view as JSON
                </button>
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() =>
              openWatchlistDiscover(
                "header_button",
              )
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[10px] text-[13px] font-[500] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.05)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add people
          </button>
        </div>
      </header>

      <div className="relative flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() => {
                setColumnMenu(null);
                setAddColumnMenu(null);
                setOpenMenu((current) =>
                  current === "filter" ? null : "filter",
                );
              }}
              className={[
                "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500] shadow-[0_1px_2px_rgba(16,17,18,0.03)]",
                activityFilters.length > 0 || openMenu === "filter"
                  ? "border-[#b9cdf8] bg-[#f5f8ff] text-[#215bc4]"
                  : "border-[#dedfe2] bg-[#FAFAFA] text-[#303236] hover:bg-[#f5f5f5]",
              ].join(" ")}
              style={{ borderRadius: 7 }}
            >
              <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Filter
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Activity
                  </span>
                  {activityFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setActivityFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {WATCHLIST_ACTIVITY_FILTERS.map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    onClick={() => toggleActivityFilter(filter)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        activityFilters.includes(filter)
                          ? "border-[#8677ff] bg-[#8677ff] text-white"
                          : "border-[#d9dade] bg-[#FAFAFA] text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {filter}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {showSearchInput ? (
            <div className="flex h-[30px] w-[260px] items-center gap-[7px] border border-[#80acff] bg-[#FAFAFA] px-[8px] ring-2 ring-[#266df01a]" style={{ borderRadius: 7 }}>
              <Search className="h-[14px] w-[14px] shrink-0 text-[#77797d]" strokeWidth={1.8} />
              <input
                autoFocus
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
                placeholder="Search watched people"
                className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a2a4a7]"
              />
              <button
                type="button"
                onClick={() => {
                  setSearchText("");
                  setShowSearchInput(false);
                }}
                className="text-[#8a8c90]"
              >
                <X className="h-[13px] w-[13px]" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              aria-label="Search watched people"
              onClick={() => setShowSearchInput(true)}
              className="flex h-[30px] w-[30px] items-center justify-center border border-[#dedfe2] bg-[#FAFAFA] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
              style={{ borderRadius: 7 }}
            >
              <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>
          )}
        </div>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() => {
              setColumnMenu(null);
              setAddColumnMenu(null);
              setShowDisplaySortPicker(false);
              setOpenMenu((current) =>
                current === "view" ? null : "view",
              );
            }}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <SlidersHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-[120] flex max-h-[min(720px,calc(100dvh-130px))] w-[320px] flex-col overflow-hidden border border-black/[0.08] bg-[#FAFAFA] text-[#303236] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="relative p-[10px]">
                <div className="flex items-center justify-between gap-[12px]">
                  <div className="flex min-w-0 items-center gap-[7px] text-[13px] font-[500]">
                    <ArrowUpDown className="h-[15px] w-[15px] shrink-0 text-[#65676b]" strokeWidth={1.8} />
                    <span>Sorting</span>
                  </div>

                  <div className="flex min-w-0 items-center gap-[6px]">
                    <button
                      type="button"
                      onClick={() =>
                        setShowDisplaySortPicker((current) => !current)
                      }
                      className="flex h-[30px] w-[172px] min-w-0 items-center justify-between gap-[6px] border border-[#d9dade] bg-[#FAFAFA] px-[8px] text-left text-[12px] text-[#303236] hover:bg-[#f5f5f5]"
                      style={{ borderRadius: 7 }}
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {sortState
                          ? COLUMN_LABELS[sortState.column]
                          : "No sorting"}
                      </span>
                      <ChevronDown className="h-[12px] w-[12px] shrink-0 text-[#77797d]" />
                    </button>

                    <button
                      type="button"
                      disabled={!sortState}
                      aria-label={
                        sortState?.direction === "desc"
                          ? "Sort ascending"
                          : "Sort descending"
                      }
                      onClick={() =>
                        setSortState((current) =>
                          current
                            ? {
                                ...current,
                                direction:
                                  current.direction === "asc" ? "desc" : "asc",
                              }
                            : null,
                        )
                      }
                      className="flex h-[30px] w-[30px] items-center justify-center border border-[#d9dade] bg-[#FAFAFA] text-[#4f5155] hover:bg-[#f5f5f5] disabled:cursor-not-allowed disabled:opacity-40"
                      style={{ borderRadius: 7 }}
                    >
                      {sortState?.direction === "asc" ? (
                        <ArrowUp className="h-[14px] w-[14px]" strokeWidth={1.8} />
                      ) : (
                        <ArrowDown className="h-[14px] w-[14px]" strokeWidth={1.8} />
                      )}
                    </button>
                  </div>
                </div>

                {showDisplaySortPicker ? (
                  <div
                    className="absolute right-[46px] top-[44px] z-[140] max-h-[330px] w-[210px] overflow-auto border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_12px_28px_rgba(28,40,64,0.16)]"
                    style={{ borderRadius: 9 }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSortState(null);
                        setShowDisplaySortPicker(false);
                      }}
                      className="flex h-[32px] w-full items-center gap-[8px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]"
                      style={{ borderRadius: 7 }}
                    >
                      <ArrowUpDown className="h-[14px] w-[14px] shrink-0 text-[#77797d]" strokeWidth={1.8} />
                      <span className="min-w-0 flex-1 truncate">No sorting</span>
                      {!sortState ? <Check className="h-[13px] w-[13px]" /> : null}
                    </button>

                    {DEFAULT_COLUMN_ORDER.map((column) => (
                      <button
                        key={column}
                        type="button"
                        onClick={() => {
                          const defaultDirection: SortDirection =
                            column === "newActivity" ||
                            column === "postsSinceAdded" ||
                            column === "commentsSinceAdded" ||
                            column === "lastActive" ||
                            column === "watchingSince"
                              ? "desc"
                              : "asc";
                          setSortState({
                            column,
                            direction:
                              sortState?.column === column
                                ? sortState.direction
                                : defaultDirection,
                          });
                          setShowDisplaySortPicker(false);
                        }}
                        className="flex h-[32px] w-full items-center gap-[8px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]"
                        style={{ borderRadius: 7 }}
                      >
                        <span className="shrink-0 text-[#77797d]">
                          {getColumnIcon(column)}
                        </span>
                        <span className="min-w-0 flex-1 truncate">
                          {COLUMN_LABELS[column]}
                        </span>
                        {sortState?.column === column ? (
                          <Check className="h-[13px] w-[13px] shrink-0" />
                        ) : null}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>

              <div className="h-px bg-[#e5e6e8]" />

              <div className="min-h-0 flex-1 overflow-y-auto p-[10px]">
                <div className="text-[12px] font-[450] text-[#8a8c90]">
                  Display properties
                </div>

                <div className="mt-[8px] flex flex-wrap gap-[5px]">
                  {OPPORTUNITY_PROPERTY_COLUMNS.map((column) => {
                    const visible = !hiddenColumns.includes(column);
                    const locked = column === "person";

                    return (
                      <button
                        key={column}
                        type="button"
                        disabled={locked}
                        onClick={() => toggleColumnVisibility(column)}
                        className={[
                          "inline-flex h-[25px] max-w-[190px] items-center gap-[5px] border px-[7px] text-[12px] font-[500] transition-colors disabled:cursor-default",
                          visible
                            ? "border-[#d9dade] bg-[#f0f0f0] text-[#303236]"
                            : "border-[#dfe0e3] bg-[#FAFAFA] text-[#55575b] hover:bg-[#f5f5f5]",
                          locked ? "opacity-75" : "",
                        ].join(" ")}
                        style={{ borderRadius: 7 }}
                        title={locked ? "Person always stays visible" : undefined}
                      >
                        <span className="shrink-0 text-[#77797d]">
                          {getColumnIcon(column)}
                        </span>
                        <span className="min-w-0 truncate">
                          {COLUMN_LABELS[column]}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-[14px] text-[12px] font-[450] text-[#8a8c90]">
                  Channels & contact
                </div>

                <div className="mt-[8px] flex flex-wrap gap-[5px]">
                  {CHANNEL_PROPERTY_COLUMNS.map((column) => {
                    const visible = !hiddenColumns.includes(column);

                    return (
                      <button
                        key={column}
                        type="button"
                        onClick={() => toggleColumnVisibility(column)}
                        className={[
                          "inline-flex h-[25px] max-w-[190px] items-center gap-[5px] border px-[7px] text-[12px] font-[500] transition-colors",
                          visible
                            ? "border-[#d9dade] bg-[#f0f0f0] text-[#303236]"
                            : "border-[#dfe0e3] bg-[#FAFAFA] text-[#55575b] hover:bg-[#f5f5f5]",
                        ].join(" ")}
                        style={{ borderRadius: 7 }}
                      >
                        <span className="shrink-0 text-[#77797d]">
                          {getColumnIcon(column)}
                        </span>
                        <span className="min-w-0 truncate">
                          {COLUMN_LABELS[column]}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <p className="mt-[10px] text-[11px] leading-[16px] text-[#989a9e]">
                  Social columns appear empty until Bantico captures that profile or contact detail.
                </p>
              </div>

              <div className="h-px bg-[#e5e6e8]" />

              <div className="flex shrink-0 items-center justify-end gap-[5px] p-[10px]">
                <button
                  type="button"
                  onClick={() => {
                    setColumnOrder(DEFAULT_COLUMN_ORDER);
                    setColumnWidths(DEFAULT_COLUMN_WIDTHS);
                    setHiddenColumns(DEFAULT_HIDDEN_COLUMNS);
                    setSortState(null);
                    setShowDisplaySortPicker(false);
                  }}
                  className="h-[26px] px-[8px] text-[12px] font-[500] text-[#4f5155] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Reset
                </button>

                <button
                  type="button"
                  onClick={() => {
                    window.localStorage.setItem(
                      COLUMN_STORAGE_KEY,
                      JSON.stringify(columnWidths),
                    );
                    window.localStorage.setItem(
                      COLUMN_ORDER_STORAGE_KEY,
                      JSON.stringify(columnOrder),
                    );
                    window.localStorage.setItem(
                      HIDDEN_COLUMNS_STORAGE_KEY,
                      JSON.stringify(hiddenColumns),
                    );
                    setShowDisplaySortPicker(false);
                    setOpenMenu(null);
                  }}
                  className="h-[26px] px-[8px] text-[12px] font-[500] text-[#266df0] hover:bg-black/[0.04]"
                  style={{ borderRadius: 7 }}
                >
                  Save as my default
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {loadError ? (
        <div className="border-b border-red-200 bg-red-50 px-[12px] py-[8px] text-[12px] text-red-700">
          {loadError}
        </div>
      ) : null}

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#FAFAFA]">
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setHoverCard(null);
            setColumnMenu(null);
            setAddColumnMenu(null);
            setCalculationMenu(null);
          }}
          className={[
            "h-full w-full bg-[#FAFAFA]",
            !isLoading && rows.length === 0
              ? "overflow-y-auto overflow-x-hidden"
              : "overflow-auto",
          ].join(" ")}
          style={{ paddingBottom: !isLoading && rows.length === 0 ? 0 : 36 }}
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-[13px]"
            style={
              !isLoading && rows.length === 0
                ? { width: "100%", minWidth: "100%" }
                : { width: totalTableWidth, minWidth: "100%" }
            }
          >
            <colgroup>
              {visibleColumnOrder.map((column) => (
                <col
                  key={column}
                  style={
                    !isLoading && rows.length === 0
                      ? undefined
                      : { width: columnWidths[column] }
                  }
                />
              ))}
              <col
                style={
                  !isLoading && rows.length === 0
                    ? undefined
                    : { width: 340 }
                }
              />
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
              {isLoading ? (
                <tr>
                  <td
                    colSpan={visibleColumnOrder.length + 1}
                    className="h-[96px] border-b border-[#ececef] px-[16px] text-[13px] text-[#77797d]"
                  >
                    Loading watchlist from Firebase…
                  </td>
                </tr>
              ) : rows.length === 0 ? null : (
                rows.map((opportunity) => {
                  const selected = selectedIds.has(opportunity.id);

                  return (
                    <tr
                      key={opportunity.id}
                      className={[
                        "group",
                        selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                      ].join(" ")}
                    >
                      {visibleColumnOrder.map((column, index) =>
                        renderOpportunityCell(
                          column,
                          opportunity,
                          selected,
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
                })
              )}
            </tbody>
          </table>
        </div>

        {!isLoading && rows.length === 0 ? (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[40px] flex items-center justify-center px-[24px]">
            <p className="text-center text-[13px] text-[#8a8c90]">
              {watchlistEntries.length > 0
                ? "No people match your filters."
                : "No people in this watchlist yet."}
            </p>
          </div>
        ) : null}

        {isLoading || rows.length > 0 ? (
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
                {index === 0 ? (
                  `${rows.length} count`
                ) : (
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={calculationMenu?.column === column}
                    onClick={(event) => {
                      event.stopPropagation();

                      if (calculationMenu?.column === column) {
                        setCalculationMenu(null);
                        return;
                      }

                      openCalculationMenu(column, event.currentTarget);
                    }}
                    className="pointer-events-auto inline-flex min-h-[28px] w-full translate-y-[1px] items-center justify-center rounded-[6px] border-0 bg-transparent px-[8px] text-[13px] text-[#a2a4a7] shadow-none outline-none hover:bg-black/[0.035] hover:text-[#66686c] focus:outline-none focus-visible:outline-none focus-visible:ring-0"
                  >
                    <span className="truncate">
                      {getCalculationLabel(
                        column,
                        columnCalculations[column],
                      )}
                    </span>
                  </button>
                )}
              </div>
            ))}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>
        </div>
        ) : null}
      </div>


      <div
        ref={dropIndicatorRef}
        aria-hidden="true"
        className="pointer-events-none fixed left-0 top-0 z-[290] w-[3px] rounded-full bg-[#8677ff] opacity-0 shadow-[0_0_0_1px_rgba(255,255,255,0.7)]"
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

      {calculationMenu && typeof document !== "undefined"
        ? createPortal(
            <div
              role="menu"
              aria-label={`${COLUMN_LABELS[calculationMenu.column]} calculation`}
              onClick={(event) => event.stopPropagation()}
              className="fixed z-[500] flex max-h-[240px] w-[220px] flex-col overflow-hidden rounded-[9px] border border-[#e3e4e7] bg-white text-[#55575b] shadow-[0_3px_10px_rgba(28,40,64,0.07),0_1px_2px_rgba(28,40,64,0.04)]"
              style={{
                top: calculationMenu.top,
                left: calculationMenu.left,
              }}
            >
              <div className="min-h-0 flex-1 overflow-y-auto p-1">
                <div role="group" className="w-full">
                  {[
                    ["countEmpty", "Count empty"],
                    ["countFilled", "Count filled"],
                    ["percentEmpty", "Percent empty"],
                    ["percentFilled", "Percent filled"],
                  ].map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="menuitem"
                      title={label}
                      data-selected={
                        columnCalculations[calculationMenu.column] === value
                      }
                      onClick={() => {
                        setColumnCalculations((current) => ({
                          ...current,
                          [calculationMenu.column]: value as CalculationType,
                        }));
                        setCalculationMenu(null);
                      }}
                      className="flex min-h-7 w-full cursor-pointer select-none items-center justify-start gap-2 rounded-md bg-transparent px-2 py-1 text-left text-[13px] font-[450] text-[#55575b] outline-none hover:bg-[#f3f3f4] focus:bg-[#f3f3f4] data-[selected=true]:bg-[#f3f3f4] data-[selected=true]:text-[#303236]"
                    >
                      <span className="min-w-0 flex-1 truncate">
                        {label}
                      </span>
                    </button>
                  ))}

                  <div className="-mx-1 my-1">
                    <div className="h-[0.5px] w-full bg-[#dedfe2]" />
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setColumnCalculations((current) => {
                        const next = { ...current };
                        delete next[calculationMenu.column];
                        return next;
                      });
                      setCalculationMenu(null);
                    }}
                    className="flex min-h-7 w-full cursor-pointer select-none items-center justify-start gap-2 rounded-md bg-transparent px-2 py-1 text-left text-[13px] font-[450] text-[#55575b] outline-none hover:bg-[#f3f3f4] focus:bg-[#f3f3f4]"
                  >
                    <span className="min-w-0 flex-1 truncate">Clear</span>
                  </button>
                </div>
              </div>
            </div>,
            document.body,
          )
        : null}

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
                <ArrowUp
                  className="h-[15px] w-[15px] shrink-0"
                  strokeWidth={1.8}
                />
                <span className="min-w-0 flex-1 truncate">
                  Sort ascending
                </span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "asc" ? (
                  <Check
                    className="h-[13px] w-[13px] shrink-0"
                    strokeWidth={2}
                  />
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
                <ArrowDown
                  className="h-[15px] w-[15px] shrink-0"
                  strokeWidth={1.8}
                />
                <span className="min-w-0 flex-1 truncate">
                  Sort descending
                </span>
                {sortState?.column === columnMenu.column &&
                sortState.direction === "desc" ? (
                  <Check
                    className="h-[13px] w-[13px] shrink-0"
                    strokeWidth={2}
                  />
                ) : null}
              </button>

              <div className="my-[4px] h-px bg-[#e5e6e8]" />

              <button
                type="button"
                role="menuitem"
                disabled={activeColumnMenuIndex <= 0}
                onClick={() =>
                  moveColumnOneStep(columnMenu.column, "left")
                }
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowLeft
                  className="h-[15px] w-[15px] shrink-0"
                  strokeWidth={1.8}
                />
                <span className="min-w-0 flex-1 truncate">Move left</span>
              </button>

              <button
                type="button"
                role="menuitem"
                disabled={
                  activeColumnMenuIndex === -1 ||
                  activeColumnMenuIndex >= visibleColumnOrder.length - 1
                }
                onClick={() =>
                  moveColumnOneStep(columnMenu.column, "right")
                }
                className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-35"
              >
                <ArrowRight
                  className="h-[15px] w-[15px] shrink-0"
                  strokeWidth={1.8}
                />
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
                <EyeOff
                  className="h-[15px] w-[15px] shrink-0"
                  strokeWidth={1.8}
                />
                <span className="min-w-0 flex-1 truncate">
                  Hide column
                </span>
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
              <div className="px-[8px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                Hidden columns
              </div>

              {hiddenColumnItems.length ? (
                hiddenColumnItems.map((column) => (
                  <button
                    key={column}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      showColumn(column);
                      setAddColumnMenu(null);
                    }}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[7px] px-[8px] text-left text-[13px] hover:bg-black/[0.04]"
                  >
                    <Eye
                      className="h-[15px] w-[15px] shrink-0"
                      strokeWidth={1.8}
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {COLUMN_LABELS[column]}
                    </span>
                  </button>
                ))
              ) : (
                <div className="px-[8px] py-[9px] text-[12px] leading-[18px] text-[#8a8c90]">
                  All available columns are already visible.
                </div>
              )}
            </div>,
            document.body,
          )
        : null}

      {visibleNotice ? (
        <div
          role="status"
          aria-live="polite"
          className={[
            "pointer-events-none absolute bottom-[52px] right-[14px] z-[400] flex max-w-[360px] items-center gap-[8px] rounded-[10px] border bg-[#FAFAFA] px-[11px] py-[9px] text-[12px] font-[500] shadow-[0_10px_30px_rgba(28,40,64,0.16)]",
            visibleNotice.tone === "success"
              ? "border-[#cfe3d2] text-[#32623a]"
              : "border-[#efcccc] text-[#9b3535]",
          ].join(" ")}
        >
          <span
            className={[
              "flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full",
              visibleNotice.tone === "success"
                ? "bg-[#edf7ee]"
                : "bg-[#fff0f0]",
            ].join(" ")}
          >
            {visibleNotice.tone === "success" ? (
              <Check className="h-[11px] w-[11px]" strokeWidth={2.4} />
            ) : (
              <X className="h-[11px] w-[11px]" strokeWidth={2.4} />
            )}
          </span>
          {visibleNotice.message}
        </div>
      ) : null}

      {selectedIds.size > 0 ? (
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
              className="bg-[#8677ff] px-[5px] py-[1px] text-[12px] font-[600] text-white"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />
          <button
            type="button"
            onClick={() => void addSelectedRelationships()}
            className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            Add relationships
          </button>
          <button
            type="button"
            onClick={() => void Promise.all(
              rows
                .filter((person) => selectedIds.has(person.id))
                .map((person) => saveWatchlistState(person, false, false)),
            ).then(() => setSelectedIds(new Set()))}
            className="h-[30px] px-[9px] text-[13px] font-[500] text-[#b42318] hover:bg-[#fff2f0]"
            style={{ borderRadius: 7 }}
          >
            Remove from watchlist
          </button>
          <button
            type="button"
            className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            Dismiss
          </button>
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

      {hoverCard && typeof document !== "undefined"
        ? createPortal(
            <OpportunityHoverCard
              card={hoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenPerson={openOpportunityPerson}
              onOpenEvidence={openEvidence}
              onAddRelationship={addRelationship}
              onAddWatchlist={addToWatchlist}
              relationshipAdded={(() => {
                const documentId = getOpportunityRelationshipDocumentId(
                  hoverCard.opportunity,
                );
                return Boolean(documentId) && savedRelationshipIds.has(documentId);
              })()}
              watching={(() => {
                const documentId = getOpportunityRelationshipDocumentId(
                  hoverCard.opportunity,
                );
                return Boolean(documentId) && watchedRelationshipIds.has(documentId);
              })()}
              savingRelationship={(() => {
                const documentId = getOpportunityRelationshipDocumentId(
                  hoverCard.opportunity,
                );
                return Boolean(documentId) && savingRelationshipIds.has(documentId);
              })()}
              savingWatchlist={(() => {
                const documentId = getOpportunityRelationshipDocumentId(
                  hoverCard.opportunity,
                );
                return Boolean(documentId) && savingWatchlistIds.has(documentId);
              })()}
            />,
            document.body,
          )
        : null}
    </main>
  );
}