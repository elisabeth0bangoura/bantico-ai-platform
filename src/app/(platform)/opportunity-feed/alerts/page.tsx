"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  onSnapshot,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import {
  BookmarkPlus,
  Check,
  ChevronDown,
  Clock3,
  Download,
  ExternalLink,
  FileText,
  Filter,
  Flame,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  Target,
  UserRound,
  X,
  Zap,
} from "lucide-react";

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
  redditScore: number;
  commentCount: number;
  relevanceScore: number | null;
  relevanceReason: string;
  matchesOriginalIntent: boolean;
  status: string;
  discoveredAt: number;
};

type Opportunity = {
  id: string;
  personKey: string;
  redditUsername: string;
  displayName: string;
  avatarUrl?: string;
  profileUrl: string;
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
};

type ColumnKey =
  | "person"
  | "score"
  | "intent"
  | "reason"
  | "evidence"
  | "discovered"
  | "source";

type OpportunityHoverCardState = {
  opportunity: Opportunity;
  top: number;
  left: number;
} | null;

const COLUMN_STORAGE_KEY = "bantico:opportunity-feed-column-widths:v1";

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  score: 150,
  intent: 180,
  reason: 360,
  evidence: 330,
  discovered: 180,
  source: 170,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  score: 120,
  intent: 150,
  reason: 220,
  evidence: 220,
  discovered: 150,
  source: 140,
};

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

const INTENT_PILL_STYLES: Record<OpportunityIntent, string> = {
  "High intent": "border-[#d9cdea] bg-[#f4effa] text-[#4a3076]",
  "Problem aware": "border-[#ced4e9] bg-[#f0f2f9] text-[#2a3677]",
  Relevant: "border-[#cbdce8] bg-[#eef5fa] text-[#224a73]",
  Unscored: "border-[#d7d8dc] bg-[#f5f5f6] text-[#4f5155]",
};

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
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
    redditScore: readNumber(data.redditScore) ?? 0,
    commentCount: readNumber(data.commentCount) ?? 0,
    relevanceScore: readNumber(data.relevanceScore),
    relevanceReason: readString(data.relevanceReason),
    matchesOriginalIntent: data.matchesOriginalIntent === true,
    status: readString(data.status) || "new",
    discoveredAt,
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
      personKey,
      redditUsername: latest.redditUsername,
      displayName: latest.displayName,
      avatarUrl:
        personResults.find((result) => result.avatarUrl)?.avatarUrl || undefined,
      profileUrl: latest.profileUrl,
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
      source: "Reddit",
      subreddit: latest.subreddit,
      status: normalizeStatus(latest.status),
      searchIds,
      searchNames,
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
  icon,
  label,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  icon: React.ReactNode;
  label: string;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  return (
    <th className="relative h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d]">
      <div className="flex min-w-0 items-center gap-[7px]">
        <span className="shrink-0 text-[#8b8d91]">{icon}</span>
        <span className="truncate">{label}</span>
        <MoreHorizontal className="ml-auto h-[13px] w-[13px] shrink-0 text-[#a2a4a7]" />
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function IntentPill({ intent }: { intent: OpportunityIntent }) {
  return (
    <span
      className={[
        "inline-flex h-6 max-w-full min-w-0 items-center justify-center gap-[4px] truncate rounded-md border-[0.5px] px-[7px] py-[2px] text-[12px] font-[500] leading-5 outline-none",
        INTENT_PILL_STYLES[intent],
      ].join(" ")}
      title={intent}
    >
      <span className="min-w-0 truncate leading-5">{intent}</span>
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
  onOpenEvidence,
  onAddRelationship,
}: {
  card: NonNullable<OpportunityHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenEvidence: (opportunity: Opportunity) => void;
  onAddRelationship: (opportunity: Opportunity) => void;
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
            <a
              href={opportunity.profileUrl}
              target="_blank"
              rel="noreferrer"
              className="block truncate text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              u/{opportunity.redditUsername}
            </a>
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

        <div className="flex h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px]">
          <button
            type="button"
            onClick={() => onAddRelationship(opportunity)}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dfe0e3] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#44464a] hover:bg-[#f6f6f6]"
            style={{ borderRadius: 8 }}
          >
            <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Add relationship
          </button>
        </div>
      </div>
    </div>
  );
}

export default function OpportunityFeedPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const selectedSearchId = searchParams.get("trackedSearchId")?.trim() || "";

  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [trackedSearches, setTrackedSearches] = useState<TrackedSearch[]>([]);
  const [storedResults, setStoredResults] = useState<StoredResult[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [intentFilters, setIntentFilters] = useState<OpportunityIntent[]>([]);
  const [searchText, setSearchText] = useState("");
  const [showSearchInput, setShowSearchInput] = useState(false);
  const [openMenu, setOpenMenu] = useState<"view" | "filter" | "export" | null>(
    null,
  );
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [hydrated, setHydrated] = useState(false);
  const [hoverCard, setHoverCard] = useState<OpportunityHoverCardState>(null);

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setHydrated(true);

    return onAuthStateChanged(auth, (user) => {
      setCurrentUserId(user?.uid ?? null);

      if (!user) {
        setTrackedSearches([]);
        setStoredResults([]);
        setIsLoading(false);
      }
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
    if (!currentUserId) return;

    const trackedSearchesReference = collection(
      db,
      "users",
      currentUserId,
      "trackedSearches",
    );

    return onSnapshot(
      trackedSearchesReference,
      (snapshot) => {
        const nextSearches = snapshot.docs
          .map(mapTrackedSearchDocument)
          .filter((trackedSearch) => {
            const status = trackedSearch.status.toLowerCase();
            return status !== "deleted" && status !== "archived";
          })
          .sort((first, second) => first.name.localeCompare(second.name));

        setTrackedSearches(nextSearches);
      },
      (error) => {
        console.error("Tracked searches could not be loaded", error);
        setLoadError("Tracked searches could not be loaded from Firebase.");
        setIsLoading(false);
      },
    );
  }, [currentUserId]);

  const trackedSearchKey = useMemo(
    () => trackedSearches.map((trackedSearch) => trackedSearch.id).join("|"),
    [trackedSearches],
  );

  useEffect(() => {
    if (!currentUserId) return;

    setLoadError(null);
    setIsLoading(true);

    const visibleSearches = selectedSearchId
      ? trackedSearches.filter(
          (trackedSearch) =>
            trackedSearch.id === selectedSearchId ||
            trackedSearch.searchId === selectedSearchId,
        )
      : trackedSearches;

    if (selectedSearchId && visibleSearches.length === 0) {
      setStoredResults([]);
      setIsLoading(false);
      return;
    }

    if (visibleSearches.length === 0) {
      setStoredResults([]);
      setIsLoading(false);
      return;
    }

    const buckets = new Map<string, StoredResult[]>();
    const loadedSearches = new Set<string>();

    const publish = () => {
      setStoredResults(Array.from(buckets.values()).flat());
      if (loadedSearches.size === visibleSearches.length) {
        setIsLoading(false);
      }
    };

    const unsubscribers = visibleSearches.map((trackedSearch) => {
      const resultsReference = collection(
        db,
        "users",
        currentUserId,
        "trackedSearches",
        trackedSearch.id,
        "results",
      );

      return onSnapshot(
        resultsReference,
        (snapshot) => {
          buckets.set(
            trackedSearch.id,
            snapshot.docs.map((resultDocument) =>
              mapResultDocument(resultDocument, trackedSearch),
            ),
          );
          loadedSearches.add(trackedSearch.id);
          publish();
        },
        (error) => {
          console.error(
            `Results could not be loaded for ${trackedSearch.name}`,
            error,
          );
          buckets.set(trackedSearch.id, []);
          loadedSearches.add(trackedSearch.id);
          setLoadError("Some opportunity results could not be loaded.");
          publish();
        },
      );
    });

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [currentUserId, selectedSearchId, trackedSearchKey]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  const selectedTrackedSearch = useMemo(() => {
    if (!selectedSearchId) return null;

    return (
      trackedSearches.find(
        (trackedSearch) =>
          trackedSearch.id === selectedSearchId ||
          trackedSearch.searchId === selectedSearchId,
      ) || null
    );
  }, [selectedSearchId, trackedSearches]);

  const opportunities = useMemo(
    () => groupResultsByPerson(storedResults),
    [storedResults],
  );

  const rows = useMemo(() => {
    const normalizedSearch = searchText.trim().toLowerCase();

    return opportunities
      .filter((opportunity) => {
        if (
          intentFilters.length > 0 &&
          !intentFilters.includes(opportunity.intent)
        ) {
          return false;
        }

        if (!normalizedSearch) return true;

        return [
          opportunity.redditUsername,
          opportunity.displayName,
          opportunity.reason,
          opportunity.latestEvidence,
          opportunity.searchNames.join(" "),
        ]
          .join(" ")
          .toLowerCase()
          .includes(normalizedSearch);
      })
      .sort((first, second) => {
        const scoreDifference =
          (second.matchScore ?? -1) - (first.matchScore ?? -1);

        if (scoreDifference !== 0) return scoreDifference;

        const intentDifference =
          INTENT_RANK[second.intent] - INTENT_RANK[first.intent];

        if (intentDifference !== 0) return intentDifference;

        return second.discoveredAt - first.discoveredAt;
      });
  }, [opportunities, intentFilters, searchText]);

  const pageTitle = selectedTrackedSearch?.name || "Opportunity feed";
  const allVisibleSelected =
    rows.length > 0 && rows.every((opportunity) => selectedIds.has(opportunity.id));
  const someVisibleSelected =
    !allVisibleSelected &&
    rows.some((opportunity) => selectedIds.has(opportunity.id));
  const totalTableWidth =
    Object.values(columnWidths).reduce<number>((sum, width) => sum + width, 0) +
    340;

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;

    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths]);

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

  function toggleIntentFilter(intent: OpportunityIntent) {
    setIntentFilters((current) =>
      current.includes(intent)
        ? current.filter((item) => item !== intent)
        : [...current, intent],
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

  function openEvidence(opportunity: Opportunity) {
    window.open(opportunity.latestEvidenceUrl, "_blank", "noopener,noreferrer");
  }

  function addRelationship(opportunity: Opportunity) {
    window.dispatchEvent(
      new CustomEvent("bantico:opportunity-add-relationship", {
        detail: {
          personKey: opportunity.personKey,
          redditUsername: opportunity.redditUsername,
          profileUrl: opportunity.profileUrl,
          avatarUrl: opportunity.avatarUrl || null,
          searchIds: opportunity.searchIds,
          reason: opportunity.reason,
          evidenceUrl: opportunity.latestEvidenceUrl,
        },
      }),
    );
  }

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#FAFAFA] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => setOpenMenu(null)}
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
            <Target className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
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
              {selectedTrackedSearch ? selectedTrackedSearch.name : "All opportunities"}
            </span>
          </button>

          <button
            type="button"
            aria-label="Open Discover"
            onClick={() => router.push("/discover")}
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
              onClick={() =>
                setOpenMenu((current) =>
                  current === "export" ? null : "export",
                )
              }
              className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.04]"
              style={{ borderRadius: 7 }}
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "export" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                {["Export current view", "Copy opportunity links"].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                      style={{ borderRadius: 7 }}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => router.push("/discover")}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[10px] text-[13px] font-[500] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.05)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Discover opportunities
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
                "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500] shadow-[0_1px_2px_rgba(16,17,18,0.03)]",
                intentFilters.length > 0 || openMenu === "filter"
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
                    Intent
                  </span>
                  {intentFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setIntentFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {INTENTS.map((intent) => (
                  <button
                    key={intent}
                    type="button"
                    onClick={() => toggleIntentFilter(intent)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        intentFilters.includes(intent)
                          ? "border-[#8677ff] bg-[#8677ff] text-white"
                          : "border-[#d9dade] bg-[#FAFAFA] text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {intent}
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
                placeholder="Search opportunities"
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
              aria-label="Search opportunities"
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
            onClick={() =>
              setOpenMenu((current) => (current === "view" ? null : "view"))
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-50 w-[230px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                Table settings
              </div>
              <button
                type="button"
                onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Reset column widths
              </button>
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
          }}
          className="h-full w-full overflow-auto bg-[#FAFAFA]"
          style={{ paddingBottom: 36 }}
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-[13px]"
            style={{ width: totalTableWidth, minWidth: "100%" }}
          >
            <colgroup>
              <col style={{ width: columnWidths.person }} />
              <col style={{ width: columnWidths.score }} />
              <col style={{ width: columnWidths.intent }} />
              <col style={{ width: columnWidths.reason }} />
              <col style={{ width: columnWidths.evidence }} />
              <col style={{ width: columnWidths.discovered }} />
              <col style={{ width: columnWidths.source }} />
              <col style={{ width: 340 }} />
            </colgroup>

            <thead className="sticky top-0 z-40 bg-[#FAFAFA]">
              <tr>
                <th className="sticky left-0 z-50 h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d] shadow-[1px_0_0_#ececef]">
                  <div className="flex items-center gap-[9px]">
                    <Checkbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      label="Select all opportunities"
                      onChange={toggleAllVisible}
                    />
                    <span className="truncate">Person</span>
                  </div>
                  <ResizeHandle
                    column="person"
                    onResize={resizeColumn}
                    onReset={resetColumn}
                  />
                </th>

                <HeaderCell
                  column="score"
                  icon={<Zap className="h-[14px] w-[14px]" />}
                  label="Match score"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="intent"
                  icon={<Flame className="h-[14px] w-[14px]" />}
                  label="Intent"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="reason"
                  icon={<Target className="h-[14px] w-[14px]" />}
                  label="Why they match"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="evidence"
                  icon={<FileText className="h-[14px] w-[14px]" />}
                  label="Latest evidence"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="discovered"
                  icon={<Clock3 className="h-[14px] w-[14px]" />}
                  label="Discovered"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="source"
                  icon={<MessageCircle className="h-[14px] w-[14px]" />}
                  label="Source"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <th className="h-[40px] border-b border-[#ececef] bg-[#FAFAFA] px-[12px] text-left font-[450] text-[#77797d]">
                  <button
                    type="button"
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
                    colSpan={8}
                    className="h-[96px] border-b border-[#ececef] px-[16px] text-[13px] text-[#77797d]"
                  >
                    Loading opportunities from Firebase…
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="h-[140px] border-b border-[#ececef] px-[16px] text-center text-[13px] text-[#8a8c90]"
                  >
                    {selectedTrackedSearch
                      ? "No saved opportunity results exist for this tracked search yet."
                      : "Track a search in Discover to create your first opportunity feed."}
                  </td>
                </tr>
              ) : (
                rows.map((opportunity) => {
                  const selected = selectedIds.has(opportunity.id);
                  const rowBackground = selected
                    ? "bg-[#f3f1ff]"
                    : "bg-[#FAFAFA]";

                  return (
                    <tr
                      key={opportunity.id}
                      className={[
                        "group",
                        selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                      ].join(" ")}
                    >
                      <td
                        className={[
                          "sticky left-0 z-20 h-[36px] border-b border-r border-[#ececef] px-[10px] shadow-[1px_0_0_#ececef]",
                          selected
                            ? "bg-[#f3f1ff]"
                            : "bg-[#FAFAFA] group-hover:bg-[#FAFAFA]",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 items-center gap-[9px]">
                          <Checkbox
                            checked={selected}
                            label={`Select ${opportunity.redditUsername}`}
                            onChange={() => toggleRow(opportunity.id)}
                          />
                          <a
                            href={opportunity.profileUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
                            onMouseEnter={(event) =>
                              scheduleHoverCard(opportunity, event.currentTarget)
                            }
                            onMouseLeave={scheduleHoverClose}
                          >
                            <NeutralPersonAvatar
                              username={opportunity.redditUsername}
                              avatarUrl={opportunity.avatarUrl}
                            />
                            <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                              u/{opportunity.redditUsername}
                            </span>
                          </a>
                          <button
                            type="button"
                            aria-label={`Add ${opportunity.redditUsername} as a relationship`}
                            title="Add relationship"
                            onClick={() => addRelationship(opportunity)}
                            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
                            style={{ borderRadius: 6 }}
                          >
                            <BookmarkPlus className="h-[12px] w-[12px]" strokeWidth={1.8} />
                          </button>
                        </div>
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        {opportunity.matchScore !== null ? (
                          <div className="flex items-center gap-[9px]">
                            <span className="min-w-[34px] text-[13px] font-[550] text-[#303236]">
                              {Math.round(opportunity.matchScore)}%
                            </span>

                            <span
                              className="flex h-[14px] items-end gap-[2px]"
                              aria-label={`${Math.round(opportunity.matchScore)} percent match`}
                            >
                              {Array.from({ length: 10 }, (_, index) => {
                                const threshold = (index + 1) * 10;

                                return (
                                  <span
                                    key={threshold}
                                    className={[
                                      "block h-[12px] w-[3px] rounded-full",
                                      opportunity.matchScore! >= threshold
                                        ? "bg-[#67C467]"
                                        : "bg-[#dfe4e0]",
                                    ].join(" ")}
                                  />
                                );
                              })}
                            </span>
                          </div>
                        ) : (
                          <span className="text-[13px] text-[#9a9ca0]">—</span>
                        )}
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        <IntentPill intent={opportunity.intent} />
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        <span
                          className="block truncate text-[13px] text-[#303236]"
                          title={opportunity.reason}
                        >
                          {opportunity.reason}
                        </span>
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        <a
                          href={opportunity.latestEvidenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236] hover:underline"
                          title={opportunity.latestEvidence}
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {opportunity.latestEvidence}
                          </span>
                          {opportunity.evidenceCount > 1 ? (
                            <span className="shrink-0 text-[11px] text-[#8a8c90]">
                              +{opportunity.evidenceCount - 1}
                            </span>
                          ) : null}
                        </a>
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        <span className="text-[13px] text-[#303236]">
                          {formatRelativeTime(opportunity.discoveredAt)}
                        </span>
                      </td>

                      <td className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}>
                        <div className="flex min-w-0 items-center gap-[7px] text-[13px] text-[#303236]">
                          <MessageCircle className="h-[13px] w-[13px] shrink-0 text-[#77797d]" strokeWidth={1.8} />
                          <span className="truncate">
                            Reddit{opportunity.subreddit ? ` · r/${opportunity.subreddit}` : ""}
                          </span>
                        </div>
                      </td>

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

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-[#FAFAFA]"
          aria-label="Table calculations"
        >
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${columnWidths.person}px ${columnWidths.score}px ${columnWidths.intent}px ${columnWidths.reason}px ${columnWidths.evidence}px ${columnWidths.discovered}px ${columnWidths.source}px 340px`,
            }}
          >
            <div className="h-[36px] border-r border-[#ececef] bg-[#FAFAFA]" />

            {["score", "intent", "reason", "evidence", "discovered", "source"].map(
              (field) => (
                <div
                  key={field}
                  className="flex h-[36px] items-center justify-center border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-center text-[13px] text-[#8a8c90]"
                >
                  + Add calculation
                </div>
              ),
            )}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>

          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-right text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.person }}
          >
            {rows.length} count
          </div>
        </div>
      </div>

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
          {["Add relationships", "Add to watchlist", "Dismiss"].map((label) => (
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

      {hoverCard && typeof document !== "undefined"
        ? createPortal(
            <OpportunityHoverCard
              card={hoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenEvidence={openEvidence}
              onAddRelationship={addRelationship}
            />,
            document.body,
          )
        : null}
    </main>
  );
}