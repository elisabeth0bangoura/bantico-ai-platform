"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  addDoc,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
  type Unsubscribe,
} from "firebase/firestore";
import {
  Activity,
  AtSign,
  Bookmark,
  Building2,
  CalendarDays,
  Check,
  CheckSquare,
  CircleUserRound,
  Copy,
  ExternalLink,
  FileText,
  Globe2,
  Link2,
  ListPlus,
  LoaderCircle,
  Mail,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  UserRound,
  X,
  Zap,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type Stage =
  | "New"
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Qualified"
  | "Call booked"
  | "Customer"
  | "Unqualified";

type MainTab =
  | "overview"
  | "activity"
  | "matches"
  | "posts"
  | "comments"
  | "tasks"
  | "notes";

type RelationshipRecord = {
  id: string;
  redditUsername: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  whoTheyAre: string;
  stage: Stage;
  tags: string[];
  nextStep: string;
  source: string;
  profileUrl: string;
  email: string;
  phone: string;
  company: string;
  location: string;
  listIds: string[];
  createdAtMs: number;
  updatedAtMs: number;
  lastInteractionAtMs: number;
  lastMessage: string;
  matchScore: number;
  intent: string;
  whyTheyMatch: string;
  likelyNeed: string;
  possibleValue: string;
  latestEvidenceTitle: string;
  latestEvidenceUrl: string;
  watchlistStatus: string;
  watchingSinceMs: number;
  lastActiveAtMs: number;
  lastSyncedAtMs: number;
  newActivityCount: number;
  postsSinceAdded: number;
  commentsSinceAdded: number;
  relevantMatchCount: number;
  totalPostsCaptured: number;
  totalCommentsCaptured: number;
  latestActivityType: string;
  latestActivitySubreddit: string;
  activeSubreddits: string[];
  lastSyncStatus: string;
  lastSyncMessage: string;
  lastSyncError: string;
  relationshipId: string;
  addedFrom: string;
  originTrackedSearchName: string;
  originTrackedSearchId: string;
  originTrackedSearchDocumentId: string;
  originTrackedSearchQuery: string;
  originTrackedSearchUrl: string;
};

type WatchlistActivityType = "post" | "comment" | "activity";

type WatchlistActivityRecord = {
  id: string;
  type: WatchlistActivityType;
  title: string;
  body: string;
  subreddit: string;
  url: string;
  createdAtMs: number;
  score: number;
  commentCount: number;
  viewed: boolean;
  dismissed: boolean;
  isRelevant: boolean;
  relevanceScore: number;
  intent: string;
  relevanceReason: string;
  suggestedAction: string;
  analysisStatus: string;
};

type WatchlistBackendSyncResult = {
  success: boolean;
  watchlistId: string;
  fetchedPosts: number;
  newPosts: number;
  postsSinceAdded: number;
  commentsSinceAdded: number;
  relevantMatchCount: number;
  unseenActivityCount: number;
  latestActivity?: string;
  latestActivityUrl?: string;
  latestActivityType?: string;
  latestActivityAtMs?: number;
  lastSyncStatus?: string;
  lastSyncMessage?: string;
};

type OpportunityAnalysis = {
  opportunitySummary: string;
  whoTheyAre: string;
  personType: string;
  whyTheyMatch: string;
  likelyNeed: string;
  possibleValue: string;
  intent: string;
  matchScore: number;
  signals: string[];
  suggestedApproach: string;
  suggestedFirstMessage: string | null;
  risksOrUnknowns: string[];
  confidence: number;
};

type AnalyzeOpportunityResponse = {
  success: boolean;
  cached: boolean;
  trackedSearchId: string;
  resultId: string;
  redditUsername: string;
  evidenceCount: number;
  analysis: OpportunityAnalysis;
};

type RedditOpportunityReply = {
  reply: string;
  approach: string;
  whyItFits: string;
  mentionsProduct: boolean;
  followUpQuestion: string | null;
  confidence: number;
};

type GenerateRedditOpportunityReplyResponse = {
  success: boolean;
  cached: boolean;
  draftId: string;
  result: RedditOpportunityReply;
};

type PostRedditOpportunityCommentResponse = {
  success: boolean;
  cached: boolean;
  postingId: string;
  trackedSearchId: string;
  resultId: string;
  postId: string;
  commentId: string | null;
  response: {
    success: boolean;
    commentId: string | null;
    isReply: boolean;
    cid: string | null;
    postId: string;
    accountId: string;
  };
};

type TimelineItem = {
  id: string;
  kind: "message" | "system";
  direction?: "incoming" | "outgoing";
  actor: string;
  action: string;
  body: string;
  timestampMs: number;
};

type RelationshipTask = {
  id: string;
  title: string;
  completed: boolean;
  createdAtMs: number;
};

type RelationshipNote = {
  id: string;
  body: string;
  createdAtMs: number;
};

type RelationshipList = {
  id: string;
  name: string;
};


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
    // Browser storage must never block the Watchlist page.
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
    query(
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
      query(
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
    query(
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

const ANALYZE_OPPORTUNITY_ALERT_URL =
  "https://analyzeopportunityalert-d75swaux4a-ew.a.run.app";

const GENERATE_REDDIT_OPPORTUNITY_REPLY_URL =
  "https://generateredditopportunityreply-d75swaux4a-ew.a.run.app";

const POST_REDDIT_OPPORTUNITY_COMMENT_URL =
  "https://postredditopportunitycomment-d75swaux4a-ew.a.run.app";

const WATCHLIST_REFRESH_FUNCTION_NAME = "refreshRelationshipWatchlistUser";
const WATCHLIST_REFRESH_REGION = "europe-west1";

const EMPTY_RELATIONSHIP: RelationshipRecord = {
  id: "",
  redditUsername: "Reddit user",
  displayName: "Reddit user",
  avatarUrl: "",
  bio: "",
  whoTheyAre: "Not identified yet",
  stage: "New",
  tags: [],
  nextStep: "Review relationship",
  source: "Reddit",
  profileUrl: "https://www.reddit.com",
  email: "",
  phone: "",
  company: "",
  location: "",
  listIds: [],
  createdAtMs: 0,
  updatedAtMs: 0,
  lastInteractionAtMs: 0,
  lastMessage: "",
  matchScore: 0,
  intent: "Unknown",
  whyTheyMatch: "",
  likelyNeed: "",
  possibleValue: "",
  latestEvidenceTitle: "",
  latestEvidenceUrl: "",
  watchlistStatus: "active",
  watchingSinceMs: 0,
  lastActiveAtMs: 0,
  lastSyncedAtMs: 0,
  newActivityCount: 0,
  postsSinceAdded: 0,
  commentsSinceAdded: 0,
  relevantMatchCount: 0,
  totalPostsCaptured: 0,
  totalCommentsCaptured: 0,
  latestActivityType: "",
  latestActivitySubreddit: "",
  activeSubreddits: [],
  lastSyncStatus: "",
  lastSyncMessage: "",
  lastSyncError: "",
  relationshipId: "",
  addedFrom: "Watchlist",
  originTrackedSearchName: "",
  originTrackedSearchId: "",
  originTrackedSearchDocumentId: "",
  originTrackedSearchQuery: "",
  originTrackedSearchUrl: "",
};

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readBoolean(value: unknown) {
  return value === true || readString(value).toLowerCase() === "true";
}

function readStringArray(value: unknown) {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((item) => readString(item))
        .filter(Boolean),
    ),
  );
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

    const resolved = readString(current);
    if (resolved) return resolved;
  }

  return "";
}

function toMillis(value: unknown) {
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
    return typeof seconds === "number" ? seconds * 1000 : 0;
  }

  return 0;
}

function formatRelativeTime(timestampMs: number) {
  if (!timestampMs) return "—";

  const difference = Math.max(0, Date.now() - timestampMs);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function formatLongDate(timestampMs: number) {
  if (!timestampMs) return "Recently";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestampMs);
}

function formatDateOnly(timestampMs: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(timestampMs);
}

function readOpportunityScore(data: DocumentData) {
  const candidates = [
    data.matchScore,
    data.score,
    data.relevanceScore,
    data.fitScore,
  ];

  for (const candidate of candidates) {
    const parsed = Number(candidate);

    if (!Number.isFinite(parsed)) continue;
    if (parsed <= 1) return Math.round(parsed * 100);

    return Math.max(0, Math.min(100, Math.round(parsed)));
  }

  return 0;
}

function normalizeOpportunityIntent(value: unknown) {
  const normalized = readString(value).toLowerCase();

  if (
    normalized.includes("high") ||
    normalized.includes("buying") ||
    normalized.includes("ready")
  ) {
    return "High intent";
  }

  if (
    normalized.includes("problem") ||
    normalized.includes("pain") ||
    normalized.includes("aware")
  ) {
    return "Problem aware";
  }

  if (normalized) return "Relevant";
  return "Unknown";
}

function cleanOpportunitySentence(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replace(/\s*\(exact match[^)]*\)\.?$/i, "")
    .replace(/\s*\(.*?match.*?\)\.?$/i, "")
    .trim();
}

function inferLikelyNeed(
  latestEvidenceTitle: string,
  latestEvidenceText: string,
  whyTheyMatch: string,
) {
  const evidence = cleanOpportunitySentence(
    latestEvidenceTitle || latestEvidenceText,
  );

  if (evidence) {
    const asksFor = evidence.match(
      /(?:what (?:is|are)|best|recommend(?:ation|ations)? for|looking for|need(?:ing)?|asks? for)\s+(.+)/i,
    );

    if (asksFor?.[1]) {
      const need = asksFor[1]
        .replace(/[?.!]+$/, "")
        .replace(/^the\s+/i, "")
        .trim();

      if (need) {
        return need.charAt(0).toUpperCase() + need.slice(1);
      }
    }

    return evidence;
  }

  return cleanOpportunitySentence(whyTheyMatch);
}

function inferOpportunityValue(
  intent: string,
  likelyNeed: string,
) {
  if (intent === "High intent") {
    return likelyNeed
      ? `A strong potential customer actively looking for ${likelyNeed.toLowerCase()}.`
      : "A strong potential customer who appears ready to evaluate a solution.";
  }

  if (intent === "Problem aware") {
    return "A potential customer or research contact who clearly understands the problem but may still be exploring options.";
  }

  return "A potential customer or useful research contact worth reviewing before outreach.";
}

function normalizeStage(value: unknown): Stage {
  const normalized = readString(value).toLowerCase();
  const stages: Record<string, Stage> = {
    new: "New",
    saved: "New",
    contacted: "Contacted",
    replied: "Replied",
    response: "Replied",
    interested: "Interested",
    qualified: "Qualified",
    "call booked": "Call booked",
    "meeting booked": "Call booked",
    customer: "Customer",
    client: "Customer",
    unqualified: "Unqualified",
  };

  return stages[normalized] || "New";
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

function getAbsoluteRedditUrl(value: string) {
  const url = value.trim();

  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) {
    return `https://www.reddit.com${url}`;
  }

  return `https://www.reddit.com/${url.replace(/^\/+/, "")}`;
}

function extractAvatar(data: DocumentData, username: string) {
  const stored = readNestedString(data, [
    ["avatarUrl"],
    ["authorAvatarUrl"],
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["profilePicture"],
    ["profilePictureUrl"],
    ["iconImg"],
    ["snoovatarImg"],
    ["authorProfile", "avatarUrl"],
    ["authorProfile", "snoovatarImg"],
    ["participant", "avatarUrl"],
    ["participant", "picture"],
  ]);

  return normalizeAvatarUrl(stored) || getRedditFallbackAvatar(username);
}

function readMessageText(value: unknown) {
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

function mapRelationshipDocument(
  snapshot: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData },
): RelationshipRecord {
  const data = snapshot.data();
  const username = (
    readString(data.redditUsername) ||
    readString(data.username) ||
    readString(data.participantName) ||
    readString(data.participantId) ||
    readString(data.personName) ||
    readString(data.displayName) ||
    "Reddit user"
  ).replace(/^u\//i, "");

  const lastMessageRecord =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : {};

  const createdAtMs =
    toMillis(data.createdAt) ||
    toMillis(data.addedAt) ||
    toMillis(data.savedAt);
  const updatedAtMs =
    toMillis(data.updatedAt) ||
    toMillis(data.lastMessageAt) ||
    createdAtMs;
  const lastInteractionAtMs =
    toMillis(data.lastMessageAt) ||
    toMillis(data.lastMessageTimestamp) ||
    toMillis(lastMessageRecord.createdAt) ||
    toMillis(lastMessageRecord.sentAt) ||
    toMillis(lastMessageRecord.timestamp) ||
    updatedAtMs;

  const displayName =
    readString(data.displayName) ||
    readString(data.personName) ||
    readString(data.authorDisplayName) ||
    username;

  const profileUrl =
    readString(data.profileUrl) ||
    readString(data.authorProfileUrl) ||
    `https://www.reddit.com/user/${encodeURIComponent(username)}`;

  return {
    id: snapshot.id,
    redditUsername: username,
    displayName,
    avatarUrl: extractAvatar(data, username),
    bio:
      readString(data.bio) ||
      readString(data.description) ||
      readString(data.publicDescription),
    whoTheyAre:
      readString(data.whoTheyAre) ||
      readString(data.role) ||
      readString(data.jobTitle) ||
      "Not identified yet",
    stage: normalizeStage(
      data.stage || data.relationshipStage || data.salesStage,
    ),
    tags: readStringArray(
      data.tags || data.relationshipTags || data.labels,
    ),
    nextStep:
      readString(data.nextStep) ||
      readString(data.recommendedAction) ||
      readString(data.nextAction) ||
      "Review relationship",
    source:
      readString(data.platform).toLowerCase() === "reddit"
        ? "Reddit"
        : readString(data.source) || "Reddit",
    profileUrl,
    email:
      readString(data.email) ||
      readString(data.emailAddress) ||
      readString(data.primaryEmail),
    phone:
      readString(data.phone) ||
      readString(data.phoneNumber) ||
      readString(data.telephone),
    company:
      readString(data.company) ||
      readString(data.companyName) ||
      readString(data.organization),
    location:
      readString(data.location) ||
      readString(data.primaryLocation),
    listIds: readStringArray(data.listIds),
    createdAtMs,
    updatedAtMs,
    lastInteractionAtMs,
    lastMessage:
      readMessageText(data.lastMessage) ||
      readString(data.preview) ||
      readString(data.lastMessageText),
    matchScore: readOpportunityScore(data),
    intent: normalizeOpportunityIntent(
      data.intent ||
      data.intentLabel ||
      data.intentType ||
      data.intentLevel ||
      data.matchIntent ||
      data.classification?.intent,
    ),
    whyTheyMatch:
      readString(data.whyTheyMatch) ||
      readString(data.relevanceReason) ||
      readString(data.matchReason),
    likelyNeed:
      readString(data.likelyNeed) ||
      readString(data.need) ||
      readString(data.problem),
    possibleValue:
      readString(data.possibleValue) ||
      readString(data.opportunityValue) ||
      readString(data.valueToYou),
    latestEvidenceTitle:
      readString(data.latestEvidenceTitle) ||
      readString(data.title) ||
      readString(data.postTitle),
    latestEvidenceUrl:
      readString(data.latestEvidenceUrl) ||
      readString(data.url) ||
      readString(data.permalink),
    watchlistStatus: "",
    watchingSinceMs: 0,
    lastActiveAtMs: lastInteractionAtMs,
    lastSyncedAtMs: updatedAtMs,
    newActivityCount: 0,
    postsSinceAdded: 0,
    commentsSinceAdded: 0,
    relevantMatchCount: 0,
    totalPostsCaptured: 0,
    totalCommentsCaptured: 0,
    latestActivityType: "",
    latestActivitySubreddit: "",
    activeSubreddits: [],
    lastSyncStatus: "",
    lastSyncMessage: "",
    lastSyncError: "",
    relationshipId: snapshot.id,
    addedFrom: readString(data.source) || "Relationship",
    originTrackedSearchName: "",
    originTrackedSearchId: "",
    originTrackedSearchDocumentId: "",
    originTrackedSearchQuery: "",
    originTrackedSearchUrl: "",
  };
}

function readWatchlistStringArray(data: DocumentData, keys: string[]) {
  for (const key of keys) {
    const value = key.split(".").reduce<unknown>((current, segment) => {
      if (!current || typeof current !== "object") return undefined;
      return (current as Record<string, unknown>)[segment];
    }, data);

    if (Array.isArray(value)) {
      return Array.from(
        new Set(value.map((item) => readString(item)).filter(Boolean)),
      );
    }
  }

  return [];
}

function mapWatchlistActivityDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): WatchlistActivityRecord {
  const data = snapshot.data();
  const rawType = (
    readString(data.type) ||
    readString(data.kind) ||
    (snapshot.id.startsWith("t1_") ? "comment" : "post")
  ).toLowerCase();
  const type: WatchlistActivityType =
    rawType === "comment"
      ? "comment"
      : rawType === "post"
        ? "post"
        : "activity";

  const createdAtMs =
    toMillis(data.createdAt) ||
    toMillis(data.createdAtMs) ||
    toMillis(data.createdUtc) ||
    toMillis(data.fetchedAt);

  return {
    id: snapshot.id,
    type,
    title:
      readString(data.title) ||
      readString(data.postTitle) ||
      (type === "comment" ? "Reddit comment" : "Reddit post"),
    body:
      readString(data.body) ||
      readString(data.selftext) ||
      readString(data.text) ||
      readString(data.content),
    subreddit: readString(data.subreddit).replace(/^r\//i, ""),
    url: getAbsoluteRedditUrl(
      readString(data.url) ||
        readString(data.permalink) ||
        readString(data.externalUrl),
    ),
    createdAtMs,
    score: readNumber(data.score ?? data.upvotes),
    commentCount: readNumber(data.numComments ?? data.commentCount),
    viewed: data.viewed === true,
    dismissed: data.dismissed === true,
    isRelevant: data.isRelevant === true && data.dismissed !== true,
    relevanceScore: readNumber(data.relevanceScore ?? data.matchScore),
    intent:
      readString(data.intent) ||
      readString(data.intentLabel) ||
      "Unknown",
    relevanceReason:
      readString(data.relevanceReason) ||
      readString(data.reason) ||
      readString(data.whyTheyMatch),
    suggestedAction:
      readString(data.suggestedAction) ||
      readString(data.recommendedAction) ||
      readString(data.nextStep),
    analysisStatus: readString(data.analysisStatus) || "pending",
  };
}

function mapWatchlistDocumentToRelationship(
  id: string,
  data: DocumentData,
  activities: WatchlistActivityRecord[] = [],
): RelationshipRecord {
  const username = (
    readString(data.redditUsername) ||
    readString(data.username) ||
    readString(data.personName) ||
    readString(data.displayName) ||
    "Reddit user"
  ).replace(/^u\//i, "");
  const latestActivity = activities[0] || null;
  const latestRelevant =
    activities.find((activity) => activity.isRelevant) || null;
  const watchingSinceMs =
    toMillis(data.watchingSince) ||
    toMillis(data.addedAt) ||
    toMillis(data.createdAt);
  const lastActiveAtMs =
    toMillis(data.lastActiveAt) ||
    toMillis(data.lastActivityAt) ||
    toMillis(data.latestActivityAt) ||
    latestActivity?.createdAtMs ||
    0;
  const lastSyncedAtMs =
    toMillis(data.lastSyncedAt) ||
    toMillis(data.updatedAt);
  const activeSubreddits = readWatchlistStringArray(data, [
    "activeSubreddits",
    "subreddits",
  ]);
  const latestActivityTitle =
    readString(data.latestActivity) ||
    latestActivity?.title ||
    latestActivity?.body ||
    "";
  const latestActivityUrl = getAbsoluteRedditUrl(
    readString(data.latestActivityUrl) || latestActivity?.url || "",
  );
  const relevantReason =
    latestRelevant?.relevanceReason ||
    readString(data.whyTheyMatch) ||
    readString(data.relevanceReason);
  const suggestedAction =
    latestRelevant?.suggestedAction ||
    readString(data.nextStep) ||
    readString(data.recommendedAction) ||
    (latestActivityTitle
      ? "Review the latest Reddit activity"
      : "Wait for new Reddit activity");
  const trackedSearchNames = readWatchlistStringArray(data, [
    "trackedSearchNames",
  ]);
  const trackedSearchIds = readWatchlistStringArray(data, [
    "trackedSearchIds",
  ]);
  const originTrackedSearchName =
    readString(data.originTrackedSearchName) ||
    readString(data.addedFromListName) ||
    readString(data.addedFromLabel) ||
    trackedSearchNames[0] ||
    "";
  const originTrackedSearchDocumentId =
    readString(data.originTrackedSearchDocumentId) ||
    trackedSearchIds[0] ||
    "";
  const originTrackedSearchId =
    readString(data.originTrackedSearchId) ||
    originTrackedSearchDocumentId ||
    trackedSearchIds[0] ||
    "";
  const originTrackedSearchQuery = readString(data.originTrackedSearchQuery);
  const originTrackedSearchUrl =
    readString(data.originTrackedSearchUrl) ||
    (originTrackedSearchId
      ? `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
          originTrackedSearchId,
        )}`
      : "");
  const genericAddedFrom =
    readString(data.addedFrom) || readString(data.origin) || "Watchlist";
  const addedFrom =
    originTrackedSearchName ||
    (/^opportunity[ _-]?feed$/i.test(genericAddedFrom)
      ? "Opportunity feed"
      : genericAddedFrom);
  const status = readString(data.status).toLowerCase();

  return {
    id,
    redditUsername: username,
    displayName:
      readString(data.displayName) ||
      readString(data.personName) ||
      `u/${username}`,
    avatarUrl:
      extractAvatar(data, username) || getRedditFallbackAvatar(username),
    bio:
      readString(data.bio) ||
      readString(data.description) ||
      readString(data.publicDescription),
    whoTheyAre:
      readString(data.whoTheyAre) ||
      readString(data.role) ||
      "Watched Reddit user",
    stage: normalizeStage(data.stage || data.relationshipStage),
    tags: Array.from(
      new Set([
        ...readStringArray(data.tags || data.relationshipTags || data.labels),
        ...activeSubreddits.map((subreddit) =>
          subreddit.startsWith("r/") ? subreddit : `r/${subreddit}`,
        ),
      ]),
    ),
    nextStep: suggestedAction,
    source: "Watchlist",
    profileUrl:
      readString(data.profileUrl) ||
      readString(data.redditProfileUrl) ||
      `https://www.reddit.com/user/${encodeURIComponent(username)}`,
    email:
      readString(data.email) ||
      readString(data.emailAddress) ||
      readString(data.primaryEmail),
    phone:
      readString(data.phone) ||
      readString(data.phoneNumber) ||
      readString(data.telephone),
    company:
      readString(data.company) ||
      readString(data.companyName) ||
      readString(data.organization),
    location:
      readString(data.location) ||
      readString(data.primaryLocation),
    listIds: readStringArray(data.listIds),
    createdAtMs: watchingSinceMs,
    updatedAtMs: lastSyncedAtMs || watchingSinceMs,
    lastInteractionAtMs: lastActiveAtMs,
    lastMessage: latestActivity?.body || latestActivityTitle,
    matchScore:
      latestRelevant?.relevanceScore || readOpportunityScore(data),
    intent:
      latestRelevant?.intent && latestRelevant.intent !== "Unknown"
        ? normalizeOpportunityIntent(latestRelevant.intent)
        : normalizeOpportunityIntent(
            data.intent || data.intentLabel || data.matchIntent,
          ),
    whyTheyMatch: relevantReason,
    likelyNeed:
      readString(data.likelyNeed) ||
      readString(data.need) ||
      (latestRelevant ? latestRelevant.title : ""),
    possibleValue:
      readString(data.possibleValue) ||
      readString(data.opportunityValue) ||
      latestRelevant?.suggestedAction ||
      "",
    latestEvidenceTitle: latestActivityTitle,
    latestEvidenceUrl: latestActivityUrl,
    watchlistStatus:
      status || (data.active === false ? "paused" : "active"),
    watchingSinceMs,
    lastActiveAtMs,
    lastSyncedAtMs,
    newActivityCount: readNumber(
      data.unseenActivityCount ??
        data.newActivityCount ??
        data.unreadActivityCount,
    ),
    postsSinceAdded: readNumber(data.postsSinceAdded ?? data.postCount),
    commentsSinceAdded: readNumber(
      data.commentsSinceAdded ?? data.commentCount,
    ),
    relevantMatchCount: readNumber(
      data.relevantMatchCount ?? data.matchCount,
    ),
    totalPostsCaptured: readNumber(data.totalPostsCaptured),
    totalCommentsCaptured: readNumber(data.totalCommentsCaptured),
    latestActivityType: readString(data.latestActivityType),
    latestActivitySubreddit: readString(
      data.latestActivitySubreddit,
    ).replace(/^r\//i, ""),
    activeSubreddits,
    lastSyncStatus: readString(data.lastSyncStatus),
    lastSyncMessage: readString(data.lastSyncMessage),
    lastSyncError: readString(data.lastSyncError),
    relationshipId:
      readString(data.relationshipId) || readString(data.personId),
    addedFrom,
    originTrackedSearchName,
    originTrackedSearchId,
    originTrackedSearchDocumentId,
    originTrackedSearchQuery,
    originTrackedSearchUrl,
  };
}

function mergeWatchlistProfile(
  watchlist: RelationshipRecord,
  relationshipProfile: RelationshipRecord | null,
): RelationshipRecord {
  if (!relationshipProfile) return watchlist;

  return {
    ...watchlist,
    displayName:
      watchlist.displayName !== `u/${watchlist.redditUsername}`
        ? watchlist.displayName
        : relationshipProfile.displayName,
    avatarUrl: relationshipProfile.avatarUrl || watchlist.avatarUrl,
    bio: relationshipProfile.bio || watchlist.bio,
    whoTheyAre:
      relationshipProfile.whoTheyAre !== "Not identified yet"
        ? relationshipProfile.whoTheyAre
        : watchlist.whoTheyAre,
    stage:
      relationshipProfile.stage !== "New"
        ? relationshipProfile.stage
        : watchlist.stage,
    tags: Array.from(
      new Set([...watchlist.tags, ...relationshipProfile.tags]),
    ),
    email: relationshipProfile.email || watchlist.email,
    phone: relationshipProfile.phone || watchlist.phone,
    company: relationshipProfile.company || watchlist.company,
    location: relationshipProfile.location || watchlist.location,
    listIds:
      relationshipProfile.listIds.length > 0
        ? relationshipProfile.listIds
        : watchlist.listIds,
    relationshipId: relationshipProfile.id,
  };
}

function mapWatchlistActivityToTimeline(
  activity: WatchlistActivityRecord,
  username: string,
): TimelineItem {
  const bodyParts = [activity.title];
  if (activity.body && activity.body !== activity.title) {
    bodyParts.push(activity.body);
  }
  if (activity.isRelevant && activity.relevanceReason) {
    bodyParts.push(`Why it matters: ${activity.relevanceReason}`);
  }

  return {
    id: activity.id,
    kind: "system",
    actor: `u/${username}`,
    action:
      activity.type === "comment"
        ? `commented${activity.subreddit ? ` in r/${activity.subreddit}` : " on Reddit"}`
        : `posted${activity.subreddit ? ` in r/${activity.subreddit}` : " on Reddit"}`,
    body: bodyParts.filter(Boolean).join("\n\n"),
    timestampMs: activity.createdAtMs,
  };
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
    throw new Error("You must be signed in to refresh this Watchlist.");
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

function decodeRouteValue(value: string) {
  // Route IDs can arrive double-encoded when an already encoded Firestore
  // document ID is passed through encodeURIComponent again. Decode a few
  // layers safely so reddit%253Ausername, reddit%3Ausername, and
  // reddit:username all resolve to the same relationship.
  let decoded = value;

  for (let index = 0; index < 4; index += 1) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch {
      break;
    }
  }

  return decoded;
}

function getRedditUsernameFromPersonId(value: string) {
  return decodeRouteValue(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .trim();
}

function getCanonicalRelationshipDocumentId(value: string) {
  const decoded = decodeRouteValue(value).trim();

  if (/^reddit:/i.test(decoded)) {
    const username = getRedditUsernameFromPersonId(decoded).toLowerCase();
    return encodeURIComponent(`reddit:${username}`);
  }

  return decoded;
}

function mapOpportunityResultDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  personKey: string,
): RelationshipRecord {
  const data = snapshot.data();
  const fallbackUsername = getRedditUsernameFromPersonId(personKey);
  const username = (
    readString(data.redditUsername) ||
    readString(data.author) ||
    fallbackUsername ||
    "Reddit user"
  ).replace(/^u\//i, "");
  const createdUtc = Number(data.createdUtc);
  const discoveredAtMs =
    (Number.isFinite(createdUtc) && createdUtc > 0
      ? createdUtc < 10_000_000_000
        ? createdUtc * 1000
        : createdUtc
      : 0) ||
    toMillis(data.savedAt) ||
    toMillis(data.fetchedAt) ||
    toMillis(data.updatedAt) ||
    Date.now();
  const subreddit = readString(data.subreddit).replace(/^r\//i, "");
  const displayName =
    readString(data.authorDisplayName) ||
    readNestedString(data, [
      ["authorProfile", "displayName"],
      ["authorProfile", "title"],
    ]) ||
    username;
  const profileUrl =
    readString(data.authorProfileUrl) ||
    readNestedString(data, [["authorProfile", "profileUrl"]]) ||
    `https://www.reddit.com/user/${encodeURIComponent(username)}`;
  const bio =
    readNestedString(data, [["authorProfile", "publicDescription"]]) ||
    readString(data.publicDescription);
  const latestEvidence =
    readString(data.text) ||
    readString(data.title) ||
    readString(data.relevanceReason);

  return {
    id: getCanonicalRelationshipDocumentId(personKey),
    redditUsername: username,
    displayName,
    avatarUrl: extractAvatar(data, username),
    bio,
    whoTheyAre: subreddit
      ? `Reddit user active in r/${subreddit}`
      : "Reddit user",
    stage: "New",
    tags: subreddit ? [`r/${subreddit}`] : [],
    nextStep: "Review this opportunity",
    source: "Discover",
    profileUrl,
    email: "",
    phone: "",
    company: "",
    location: "",
    listIds: [],
    createdAtMs: discoveredAtMs,
    updatedAtMs: discoveredAtMs,
    lastInteractionAtMs: discoveredAtMs,
    lastMessage: latestEvidence,
    matchScore: readOpportunityScore(data),
    intent: normalizeOpportunityIntent(
      data.intent ||
      data.intentLabel ||
      data.intentType ||
      data.intentLevel ||
      data.matchIntent ||
      data.classification?.intent,
    ),
    whyTheyMatch:
      readString(data.whyTheyMatch) ||
      readString(data.relevanceReason) ||
      readString(data.matchReason),
    likelyNeed:
      readString(data.likelyNeed) ||
      readString(data.need) ||
      readString(data.problem),
    possibleValue:
      readString(data.possibleValue) ||
      readString(data.opportunityValue) ||
      readString(data.valueToYou),
    latestEvidenceTitle:
      readString(data.latestEvidenceTitle) ||
      readString(data.title) ||
      readString(data.postTitle),
    latestEvidenceUrl:
      readString(data.latestEvidenceUrl) ||
      readString(data.url) ||
      readString(data.permalink),
    watchlistStatus: "",
    watchingSinceMs: discoveredAtMs,
    lastActiveAtMs: discoveredAtMs,
    lastSyncedAtMs: discoveredAtMs,
    newActivityCount: 0,
    postsSinceAdded: 0,
    commentsSinceAdded: 0,
    relevantMatchCount: 0,
    totalPostsCaptured: 0,
    totalCommentsCaptured: 0,
    latestActivityType: "",
    latestActivitySubreddit: subreddit,
    activeSubreddits: subreddit ? [subreddit] : [],
    lastSyncStatus: "",
    lastSyncMessage: "",
    lastSyncError: "",
    relationshipId: "",
    addedFrom: "Discover",
    originTrackedSearchName: "",
    originTrackedSearchId: "",
    originTrackedSearchDocumentId: "",
    originTrackedSearchQuery: "",
    originTrackedSearchUrl: "",
  };
}

async function resolveTrackedSearchDocumentIds(
  workspaceContext: BanticoWorkspaceContext,
  trackedSearchId: string,
) {
  const trackedSearchesRef = collection(
    getWatchlistWorkspaceRef(workspaceContext),
    "trackedSearches",
  );

  if (trackedSearchId) {
    const directSnapshot = await getDoc(
      doc(trackedSearchesRef, trackedSearchId),
    );

    if (directSnapshot.exists()) {
      return [directSnapshot.id];
    }

    const matchingSnapshot = await getDocs(
      query(
        trackedSearchesRef,
        where("searchId", "==", trackedSearchId),
        limit(1),
      ),
    );

    if (!matchingSnapshot.empty) {
      return [matchingSnapshot.docs[0].id];
    }
  }

  const trackedSearchSnapshot = await getDocs(
    query(trackedSearchesRef, limit(25)),
  );

  return trackedSearchSnapshot.docs.map((item) => item.id);
}

async function findOpportunityResult(
  workspaceContext: BanticoWorkspaceContext,
  trackedSearchId: string,
  personKey: string,
) {
  const username = getRedditUsernameFromPersonId(personKey);
  const normalizedPersonKey = username
    ? `reddit:${username.toLowerCase()}`
    : decodeRouteValue(personKey).toLowerCase();
  const trackedSearchDocumentIds = await resolveTrackedSearchDocumentIds(
    workspaceContext,
    trackedSearchId,
  );

  for (const searchDocumentId of trackedSearchDocumentIds) {
    const resultsRef = collection(
      getWatchlistWorkspaceRef(workspaceContext),
      "trackedSearches",
      searchDocumentId,
      "results",
    );
    const personKeySnapshot = await getDocs(
      query(
        resultsRef,
        where("personKey", "==", normalizedPersonKey),
        limit(1),
      ),
    );

    if (!personKeySnapshot.empty) {
      return {
        result: personKeySnapshot.docs[0],
        trackedSearchDocumentId: searchDocumentId,
      };
    }

    if (username) {
      const usernameSnapshot = await getDocs(
        query(
          resultsRef,
          where("redditUsername", "==", username),
          limit(1),
        ),
      );

      if (!usernameSnapshot.empty) {
        return {
          result: usernameSnapshot.docs[0],
          trackedSearchDocumentId: searchDocumentId,
        };
      }
    }
  }

  return null;
}

function applyOpportunityAnalysis(
  relationship: RelationshipRecord,
  analysis: OpportunityAnalysis,
): RelationshipRecord {
  return {
    ...relationship,
    whoTheyAre:
      analysis.whoTheyAre ||
      relationship.whoTheyAre,
    nextStep:
      analysis.suggestedApproach ||
      relationship.nextStep,
    matchScore:
      Number.isFinite(analysis.matchScore)
        ? analysis.matchScore
        : relationship.matchScore,
    intent:
      analysis.intent ||
      relationship.intent,
    whyTheyMatch:
      analysis.whyTheyMatch ||
      relationship.whyTheyMatch,
    likelyNeed:
      analysis.likelyNeed ||
      relationship.likelyNeed,
    possibleValue:
      analysis.possibleValue ||
      relationship.possibleValue,
  };
}

async function callAnalyzeOpportunityAlert({
  trackedSearchId,
  resultId,
  redditUsername,
  forceRefresh,
}: {
  trackedSearchId: string;
  resultId: string;
  redditUsername: string;
  forceRefresh: boolean;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You must be signed in to analyze this opportunity.",
    );
  }

  const idToken =
    await currentUser.getIdToken();

  const response = await fetch(
    ANALYZE_OPPORTUNITY_ALERT_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          trackedSearchId,
          resultId,
          redditUsername,
          forceRefresh,
        },
      }),
    },
  );

  const rawBody = await response.text();

  let body: {
    result?: AnalyzeOpportunityResponse;
    error?: {
      message?: string;
      status?: string;
      details?: unknown;
    };
  } | null = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok || body?.error) {
    throw new Error(
      body?.error?.message ||
      `Opportunity analysis failed with HTTP ${response.status}.`,
    );
  }

  if (!body?.result?.analysis) {
    throw new Error(
      "The opportunity analysis did not return usable data.",
    );
  }

  return body.result;
}

async function callGenerateRedditOpportunityReply({
  trackedSearchId,
  opportunityId,
  redditUsername,
  subreddit,
  postUrl,
  postTitle,
  postBody,
  whyMatch,
  intent,
  matchScore,
  opportunitySummary,
  whatTheyMayNeed,
  suggestedApproach,
  latestEvidence,
  replyInstructions,
  forceRefresh,
  signal,
}: {
  trackedSearchId: string;
  opportunityId: string;
  redditUsername: string;
  subreddit: string;
  postUrl: string;
  postTitle: string;
  postBody: string;
  whyMatch: string;
  intent: string;
  matchScore: number;
  opportunitySummary: string;
  whatTheyMayNeed: string;
  suggestedApproach: string;
  latestEvidence: string;
  replyInstructions: string;
  forceRefresh: boolean;
  signal?: AbortSignal;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You must be signed in to generate a Reddit reply.",
    );
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch(
    GENERATE_REDDIT_OPPORTUNITY_REPLY_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          trackedSearchId,
          opportunityId,
          redditUsername,
          subreddit: subreddit || undefined,
          postUrl: postUrl || undefined,
          postTitle,
          postBody: postBody || undefined,
          whyMatch: whyMatch || undefined,
          intent: intent || undefined,
          matchScore,
          opportunitySummary:
            opportunitySummary || undefined,
          whatTheyMayNeed:
            whatTheyMayNeed || undefined,
          suggestedApproach:
            suggestedApproach || undefined,
          latestEvidence:
            latestEvidence || undefined,
          replyInstructions:
            replyInstructions || undefined,
          tone: "helpful_not_salesy",
          forceRefresh,
        },
      }),
      signal,
    },
  );

  const rawBody = await response.text();

  let body: {
    result?: GenerateRedditOpportunityReplyResponse;
    error?: {
      message?: string;
      status?: string;
      details?: unknown;
    };
  } | null = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok || body?.error) {
    throw new Error(
      body?.error?.message ||
        `Reply generation failed with HTTP ${response.status}.`,
    );
  }

  if (!body?.result?.result?.reply) {
    throw new Error(
      "Bantico did not return a usable Reddit reply.",
    );
  }

  return body.result;
}

async function callPostRedditOpportunityComment({
  trackedSearchId,
  resultId,
  redditUsername,
  relationshipId,
  message,
}: {
  trackedSearchId: string;
  resultId: string;
  redditUsername: string;
  relationshipId: string;
  message: string;
}) {
  const currentUser = auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You must be signed in to post a Reddit comment.",
    );
  }

  const idToken = await currentUser.getIdToken();
  const response = await fetch(
    POST_REDDIT_OPPORTUNITY_COMMENT_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          trackedSearchId,
          resultId,
          redditUsername,
          relationshipId,
          message,
        },
      }),
    },
  );

  const rawBody = await response.text();

  let body: {
    result?: PostRedditOpportunityCommentResponse;
    error?: {
      message?: string;
      status?: string;
      details?: unknown;
    };
  } | null = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok || body?.error) {
    throw new Error(
      body?.error?.message ||
        `Posting the Reddit comment failed with HTTP ${response.status}.`,
    );
  }

  if (!body?.result?.success) {
    throw new Error(
      "Reddit did not confirm that the comment was posted.",
    );
  }

  return body.result;
}

function mergeRecords(
  relationship: RelationshipRecord,
  conversation?: RelationshipRecord | null,
) {
  if (!conversation) return relationship;

  return {
    ...relationship,
    displayName:
      relationship.displayName !== relationship.redditUsername
        ? relationship.displayName
        : conversation.displayName,
    avatarUrl: relationship.avatarUrl || conversation.avatarUrl,
    bio: relationship.bio || conversation.bio,
    whoTheyAre:
      relationship.whoTheyAre !== "Not identified yet"
        ? relationship.whoTheyAre
        : conversation.whoTheyAre,
    stage:
      conversation.stage !== "New"
        ? conversation.stage
        : relationship.stage,
    tags: Array.from(
      new Set([...relationship.tags, ...conversation.tags]),
    ),
    nextStep:
      conversation.nextStep !== "Review relationship"
        ? conversation.nextStep
        : relationship.nextStep,
    email: relationship.email || conversation.email,
    phone: relationship.phone || conversation.phone,
    company: relationship.company || conversation.company,
    location: relationship.location || conversation.location,
    lastInteractionAtMs: Math.max(
      relationship.lastInteractionAtMs,
      conversation.lastInteractionAtMs,
    ),
    lastMessage: conversation.lastMessage || relationship.lastMessage,
    matchScore: relationship.matchScore || conversation.matchScore,
    intent:
      relationship.intent !== "Unknown"
        ? relationship.intent
        : conversation.intent,
    whyTheyMatch:
      relationship.whyTheyMatch || conversation.whyTheyMatch,
    likelyNeed:
      relationship.likelyNeed || conversation.likelyNeed,
    possibleValue:
      relationship.possibleValue || conversation.possibleValue,
    latestEvidenceTitle:
      relationship.latestEvidenceTitle ||
      conversation.latestEvidenceTitle,
    latestEvidenceUrl:
      relationship.latestEvidenceUrl ||
      conversation.latestEvidenceUrl,
  };
}

function mapTimelineMessage(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  currentUsername: string,
): TimelineItem {
  const data = snapshot.data();
  const directionValue = (
    readString(data.direction) ||
    readString(data.messageDirection) ||
    readString(data.type)
  ).toLowerCase();
  const outgoing = /outgoing|outbound|sent|self/.test(directionValue);
  const body =
    readMessageText(data) ||
    readMessageText(data.message) ||
    "Message content is unavailable.";
  const timestampMs =
    toMillis(data.createdAt) ||
    toMillis(data.sentAt) ||
    toMillis(data.timestamp) ||
    toMillis(data.messageCreatedAt) ||
    toMillis(data.sourceCreatedAt) ||
    toMillis(data.providerCreatedAt);

  return {
    id: snapshot.id,
    kind: "message",
    direction: outgoing ? "outgoing" : "incoming",
    actor: outgoing ? "You" : `u/${currentUsername}`,
    action: outgoing ? "sent a Reddit message" : "sent you a Reddit message",
    body,
    timestampMs,
  };
}

function mapTask(snapshot: QueryDocumentSnapshot<DocumentData>): RelationshipTask {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    title: readString(data.title) || readString(data.name) || "Untitled task",
    completed: data.completed === true || readString(data.status) === "completed",
    createdAtMs: toMillis(data.createdAt) || toMillis(data.updatedAt),
  };
}

function mapNote(snapshot: QueryDocumentSnapshot<DocumentData>): RelationshipNote {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    body: readString(data.body) || readString(data.text) || "Empty note",
    createdAtMs: toMillis(data.createdAt) || toMillis(data.updatedAt),
  };
}

function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex h-[30px] items-center justify-between gap-3">
      <h2 className="text-[13px] font-[450] text-[#777777]">{title}</h2>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function AnalysisTextSkeleton({ lines = 3 }: { lines?: number }) {
  const widths = ["100%", "94%", "72%", "86%"];

  return (
    <div
      role="status"
      aria-label="Bantico is analyzing this section"
      className="space-y-2.5 py-0.5"
    >
      {Array.from({ length: lines }).map((_, index) => (
        <div
          key={index}
          className="h-4 animate-pulse rounded-full bg-[#e9e9e9]"
          style={{ width: widths[index % widths.length] }}
        />
      ))}
    </div>
  );
}

function PersonAvatar({
  relationship,
  size = 48,
}: {
  relationship: RelationshipRecord;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const src = relationship.avatarUrl || getRedditFallbackAvatar(relationship.redditUsername);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={`u/${relationship.redditUsername}`}
        width={size}
        height={size}
        onError={() => setFailed(true)}
        referrerPolicy="no-referrer"
        className="shrink-0 rounded-[10px] border border-black/[0.06] bg-[#f2f2f2] object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[10px] border border-black/[0.06] bg-[#f2f2f2] text-[#8b8b8b]"
      style={{ width: size, height: size }}
    >
      <UserRound className="h-5 w-5" strokeWidth={1.7} />
    </span>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-[6px] flex min-h-[36px] items-center rounded-[6px] px-[6px] text-[13px] text-[#a0a0a0]">
      {children}
    </div>
  );
}

function Timeline({
  items,
  relationship,
  compact = false,
}: {
  items: TimelineItem[];
  relationship: RelationshipRecord;
  compact?: boolean;
}) {
  if (items.length === 0) {
    return <EmptyRow>No activity has been captured yet.</EmptyRow>;
  }

  const visibleItems = compact ? items.slice(0, 3) : items;

  return (
    <div>
      {visibleItems.map((item, index) => (
        <article
          key={item.id}
          className="grid grid-cols-[24px_minmax(0,1fr)] gap-[7px]"
        >
          <div className="flex flex-col items-center">
            <div className="flex h-7 w-6 items-center justify-center">
              {item.kind === "message" && item.direction === "incoming" ? (
                <PersonAvatar relationship={relationship} size={18} />
              ) : (
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#727272] text-[8px] font-medium text-white">
                  {item.kind === "system" ? "B" : "E"}
                </span>
              )}
            </div>
            {index < visibleItems.length - 1 ? (
              <span className="w-px flex-1 bg-[#e4e4e4]" />
            ) : null}
          </div>

          <div className="min-w-0 pb-[18px]">
            <div className="flex min-w-0 items-start justify-between gap-3 pt-[4px]">
              <div className="min-w-0 text-[13px] leading-[19px] text-[#777777]">
                <span className="font-medium text-[#303030]">{item.actor}</span>{" "}
                {item.action}
                <span className="ml-1 text-[#9c9c9c]">
                  · {formatRelativeTime(item.timestampMs)}
                </span>
              </div>
              <button
                type="button"
                aria-label="Activity actions"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#999999] opacity-0 hover:bg-black/[0.04] group-hover:opacity-100"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>

            {item.body ? (
              <div className="mt-[7px] whitespace-pre-wrap text-[14px] leading-[22px] text-[#363636]">
                {item.body}
              </div>
            ) : null}
          </div>
        </article>
      ))}
    </div>
  );
}

function WatchlistActivityFeed({
  activities,
  emptyText,
}: {
  activities: WatchlistActivityRecord[];
  emptyText: string;
}) {
  if (activities.length === 0) {
    return <EmptyRow>{emptyText}</EmptyRow>;
  }

  return (
    <div>
      {activities.map((activity, index) => (
        <article
          key={activity.id}
          className="group grid grid-cols-[24px_minmax(0,1fr)] gap-[7px]"
        >
          <div className="flex flex-col items-center">
            <div className="flex h-7 w-6 items-center justify-center">
              <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#727272] text-white">
                {activity.type === "comment" ? (
                  <MessageCircle className="h-2.5 w-2.5" strokeWidth={1.8} />
                ) : (
                  <FileText className="h-2.5 w-2.5" strokeWidth={1.8} />
                )}
              </span>
            </div>
            {index < activities.length - 1 ? (
              <span className="w-px flex-1 bg-[#e4e4e4]" />
            ) : null}
          </div>

          <div className="min-w-0 pb-[18px]">
            <div className="flex min-w-0 items-start justify-between gap-3 pt-[4px]">
              <div className="min-w-0 text-[13px] leading-[19px] text-[#777777]">
                <span className="font-medium text-[#303030]">
                  {activity.type === "comment" ? "Commented" : "Posted"}
                </span>
                {activity.subreddit
                  ? ` in r/${activity.subreddit}`
                  : " on Reddit"}
                <span className="ml-1 text-[#9c9c9c]">
                  · {formatRelativeTime(activity.createdAtMs)}
                </span>
              </div>

              {activity.url ? (
                <a
                  href={activity.url}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="Open activity on Reddit"
                  className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#999999] opacity-0 hover:bg-black/[0.04] group-hover:opacity-100"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              ) : null}
            </div>

            <div className="mt-[7px]">
              <div className="select-text whitespace-normal text-[14px] font-medium leading-[21px] text-[#363636]">
                {activity.title}
              </div>
              {activity.body ? (
                <p className="mt-1 line-clamp-5 select-text whitespace-pre-wrap text-[13px] leading-[20px] text-[#666666]">
                  {activity.body}
                </p>
              ) : null}
            </div>

            {activity.isRelevant ? (
              <div className="mt-2 rounded-[7px] border-[0.5px] border-[#c9dfcb] bg-[#eff7f0] px-2.5 py-2 text-[12px] leading-[19px] text-[#315e38]">
                <div className="flex items-center gap-1.5 font-medium">
                  <Sparkles className="h-3 w-3" />
                  Relevant match
                  {activity.relevanceScore > 0
                    ? ` · ${Math.round(activity.relevanceScore)}%`
                    : ""}
                </div>
                {activity.relevanceReason ? (
                  <p className="mt-1 text-[#47734d]">
                    {activity.relevanceReason}
                  </p>
                ) : null}
                {activity.suggestedAction ? (
                  <p className="mt-1 text-[#47734d]">
                    <span className="font-medium">Suggested action: </span>
                    {activity.suggestedAction}
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="mt-2 flex items-center gap-3 text-[11px] text-[#999999]">
              {activity.score !== 0 ? <span>{activity.score} points</span> : null}
              {activity.commentCount !== 0 ? (
                <span>{activity.commentCount} comments</span>
              ) : null}
              {activity.analysisStatus === "pending" ? (
                <span>Analysis pending</span>
              ) : null}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}

function DetailRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[34px] grid-cols-[112px_minmax(0,1fr)] items-center gap-[10px] px-[14px]">
      <div className="flex min-w-0 items-center gap-[7px] text-[12px] text-[#777777]">
        <span className="shrink-0 text-[#929292]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function MatchScoreBars({
  score,
}: {
  score: number;
}) {
  const normalizedScore = Math.max(
    0,
    Math.min(100, Math.round(score)),
  );
  const activeBars = Math.round(
    normalizedScore / 10,
  );

  return (
    <div className="flex min-h-[28px] items-center gap-2 px-[6px]">
      <span className="shrink-0 text-[12px] font-medium text-[#303030]">
        {normalizedScore
          ? `${normalizedScore}%`
          : "—"}
      </span>

      {normalizedScore ? (
        <div
          className="flex items-center gap-[2px]"
          aria-label={`${normalizedScore}% match score`}
        >
          {Array.from({ length: 10 }).map(
            (_, index) => (
              <span
                key={index}
                className={cn(
                  "h-[11px] w-[3px] rounded-full",
                  index < activeBars
                    ? "bg-[#67C467]"
                    : "bg-[#e2e2e2]",
                )}
              />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

function SuggestionInfoRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[38px] grid-cols-[122px_minmax(0,1fr)] items-center gap-[12px]">
      <div className="flex min-w-0 items-center gap-[8px] text-[12px] text-[#858585]">
        <span className="shrink-0 text-[#9a9a9a]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 truncate text-[13px] text-[#404040]">
        {children}
      </div>
    </div>
  );
}

function EditableDetailValue({
  value,
  placeholder,
  onSave,
  type = "text",
}: {
  value: string;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
  type?: "text" | "email" | "tel";
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  async function commit() {
    const nextValue = draft.trim();
    setSaving(true);

    try {
      await onSave(nextValue);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={cn(
          "flex min-h-[28px] w-full min-w-0 items-center rounded-[6px] px-[6px] text-left text-[12px] hover:bg-black/[0.035]",
          value ? "text-[#303030]" : "text-[#a0a0a0]",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{value || placeholder}</span>
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <input
        autoFocus
        type={type}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditing(false);
          if (event.key === "Enter") void commit();
        }}
        onBlur={() => void commit()}
        className="h-[28px] min-w-0 flex-1 rounded-[6px] border border-[#9cbcff] bg-white px-[7px] text-[12px] text-[#303030] outline-none ring-2 ring-[#4a8cff14]"
      />
      {saving ? (
        <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#777777]" />
      ) : null}
    </div>
  );
}

export default function PersonDetailPage() {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const rawPersonId = Array.isArray(params?.id) ? params.id[0] : params?.id;
  const personId = decodeRouteValue(rawPersonId || "");
  const selectedTrackedSearchId =
    searchParams.get("trackedSearchId")?.trim() || "";
  const defaultRelationshipDocumentId =
    getCanonicalRelationshipDocumentId(personId);

  const [userId, setUserId] = useState<string | null>(null);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [relationship, setRelationship] = useState<RelationshipRecord>(
    EMPTY_RELATIONSHIP,
  );
  const [relationshipDocumentId, setRelationshipDocumentId] = useState(
    defaultRelationshipDocumentId,
  );
  const [watchlistActivities, setWatchlistActivities] = useState<
    WatchlistActivityRecord[]
  >([]);
  const [refreshingWatchlist, setRefreshingWatchlist] = useState(false);
  const [isRelationship, setIsRelationship] = useState(false);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [tasks, setTasks] = useState<RelationshipTask[]>([]);
  const [notes, setNotes] = useState<RelationshipNote[]>([]);
  const [allLists, setAllLists] = useState<RelationshipList[]>([]);
  const [selectedListIds, setSelectedListIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<MainTab>("overview");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opportunityAnalysis, setOpportunityAnalysis] =
    useState<OpportunityAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] =
    useState(false);
  const [analysisError, setAnalysisError] =
    useState<string | null>(null);
  const [analysisNotice, setAnalysisNotice] =
    useState<string | null>(null);
  const analysisNoticeTimerRef = useRef<number | null>(null);
  const [opportunityResultId, setOpportunityResultId] =
    useState("");
  const [resolvedTrackedSearchId, setResolvedTrackedSearchId] =
    useState("");
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [showListMenu, setShowListMenu] = useState(false);
  const [showTaskExplanation, setShowTaskExplanation] = useState(false);
  const [taskExplanationPosition, setTaskExplanationPosition] = useState({
    top: 0,
    left: 0,
  });
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [taskDraft, setTaskDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [replyDraftId, setReplyDraftId] = useState("");
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyCanCancel, setReplyCanCancel] = useState(false);
  const [replyTyping, setReplyTyping] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyCopied, setReplyCopied] = useState(false);
  const [replyPosting, setReplyPosting] = useState(false);
  const [replyPosted, setReplyPosted] = useState(false);
  const [replyPostError, setReplyPostError] = useState<string | null>(null);
  const [postedCommentId, setPostedCommentId] = useState("");
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const replyRequestKeyRef = useRef("");
  const replyCopiedTimerRef = useRef<number | null>(null);
  const replyTypingTimerRef = useRef<number | null>(null);
  const replyCancelTimerRef = useRef<number | null>(null);
  const replyAbortControllerRef = useRef<AbortController | null>(null);
  const replyTypingRunRef = useRef(0);
  const suggestedTaskRowRef = useRef<HTMLDivElement | null>(null);
  const taskExplanationCloseTimerRef = useRef<number | null>(null);
  const watchlistDetailViewedRef = useRef("");
  const watchlistTabViewedKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    return () => {
      if (analysisNoticeTimerRef.current !== null) {
        window.clearTimeout(analysisNoticeTimerRef.current);
      }

      if (replyCopiedTimerRef.current !== null) {
        window.clearTimeout(replyCopiedTimerRef.current);
      }

      if (replyTypingTimerRef.current !== null) {
        window.clearTimeout(replyTypingTimerRef.current);
      }

      if (replyCancelTimerRef.current !== null) {
        window.clearTimeout(replyCancelTimerRef.current);
      }

      replyAbortControllerRef.current?.abort();
      replyAbortControllerRef.current = null;
      replyTypingRunRef.current += 1;
    };
  }, []);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setUserId(user?.uid || null);

      if (!user) {
        setWorkspaceContext(null);
        setLoading(false);
        return;
      }

      setLoading(true);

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
          setLoadError(
            error instanceof Error
              ? error.message
              : "Your Bantico organisation/workspace could not be found.",
          );
          setLoading(false);
        });
    });
  }, []);

  useEffect(() => {
    if (!userId || !personId || !workspaceContext) return;

    const resolvedRouteId = decodeRouteValue(personId);
    const workspaceRef = getWatchlistWorkspaceRef(workspaceContext);
    let cancelled = false;
    let unsubscribeWatchlist: Unsubscribe = () => {};
    let unsubscribeActivities: Unsubscribe = () => {};

    async function resolveWatchlistSnapshot() {
      const directCandidates = Array.from(
        new Set(
          [
            resolvedRouteId,
            personId,
            encodeURIComponent(resolvedRouteId),
          ].filter(Boolean),
        ),
      );

      for (const candidate of directCandidates) {
        const snapshot = await getDoc(
          doc(
            collection(workspaceRef, "relationshipWatchlist"),
            candidate,
          ),
        );

        if (snapshot.exists()) return snapshot;
      }

      const username = getRedditUsernameFromPersonId(resolvedRouteId);
      const watchlistsReference = collection(
        workspaceRef,
        "relationshipWatchlist",
      );
      const usernameCandidates = Array.from(
        new Set([username, username ? `u/${username}` : ""].filter(Boolean)),
      );
      const usernameFields = [
        "redditUsername",
        "username",
        "personName",
        "displayName",
      ];
      const lookups = await Promise.allSettled(
        usernameCandidates.flatMap((candidate) =>
          usernameFields.map((fieldName) =>
            getDocs(
              query(
                watchlistsReference,
                where(fieldName, "==", candidate),
                limit(1),
              ),
            ),
          ),
        ),
      );

      for (const lookup of lookups) {
        if (lookup.status !== "fulfilled") continue;
        const match = lookup.value.docs[0];
        if (match) return match;
      }

      return null;
    }

    async function resolveRelationshipProfile(
      watchlistData: DocumentData,
      username: string,
    ) {
      const relationshipsReference = collection(
        workspaceRef,
        "relationships",
      );
      const relationshipId =
        readString(watchlistData.relationshipId) ||
        readString(watchlistData.personId);

      if (relationshipId) {
        const direct = await getDoc(doc(relationshipsReference, relationshipId));
        if (direct.exists()) return mapRelationshipDocument(direct);
      }

      const canonicalRelationshipId = encodeURIComponent(
        `reddit:${username.toLowerCase()}`,
      );
      const canonical = await getDoc(
        doc(relationshipsReference, canonicalRelationshipId),
      );
      if (canonical.exists()) return mapRelationshipDocument(canonical);

      const usernameCandidates = Array.from(
        new Set([username, `u/${username}`].filter(Boolean)),
      );
      const usernameFields = [
        "redditUsername",
        "username",
        "personName",
        "displayName",
      ];
      const lookups = await Promise.allSettled(
        usernameCandidates.flatMap((candidate) =>
          usernameFields.map((fieldName) =>
            getDocs(
              query(
                relationshipsReference,
                where(fieldName, "==", candidate),
                limit(1),
              ),
            ),
          ),
        ),
      );

      for (const lookup of lookups) {
        if (lookup.status !== "fulfilled") continue;
        const match = lookup.value.docs[0];
        if (match) return mapRelationshipDocument(match);
      }

      return null;
    }

    async function loadWatchlist() {
      setLoading(true);
      setLoadError(null);

      try {
        const initialSnapshot = await resolveWatchlistSnapshot();

        if (!initialSnapshot?.exists()) {
          throw new Error("This watched Reddit user could not be found.");
        }

        const watchlistId = initialSnapshot.id;
        const watchlistRef = doc(
          collection(workspaceRef, "relationshipWatchlist"),
          watchlistId,
        );
        const initialWatchlistData = initialSnapshot.data();
        const username = (
          readString(initialWatchlistData.redditUsername) ||
          readString(initialWatchlistData.username) ||
          readString(initialWatchlistData.personName) ||
          readString(initialWatchlistData.displayName) ||
          getRedditUsernameFromPersonId(resolvedRouteId)
        ).replace(/^u\//i, "");

        const [initialActivitiesSnapshot, listsSnapshot, profileRecord] =
          await Promise.all([
            getDocs(
              query(
                collection(watchlistRef, "activities"),
                orderBy("createdAt", "desc"),
              ),
            ),
            getDocs(
              collection(
                workspaceRef,
                "relationshipLists",
              ),
            ),
            resolveRelationshipProfile(initialWatchlistData, username),
          ]);

        const initialActivities = initialActivitiesSnapshot.docs.map(
          mapWatchlistActivityDocument,
        );
        const initialRecord = mergeWatchlistProfile(
          mapWatchlistDocumentToRelationship(
            watchlistId,
            initialWatchlistData,
            initialActivities,
          ),
          profileRecord,
        );
        const loadedLists = listsSnapshot.docs
          .map((listDocument) => {
            const data = listDocument.data();
            const name =
              readString(data.name) ||
              readString(data.title) ||
              readString(data.label);

            return name ? { id: listDocument.id, name } : null;
          })
          .filter((item): item is RelationshipList => Boolean(item))
          .sort((first, second) => first.name.localeCompare(second.name));

        const [tasksSnapshot, notesSnapshot] = await Promise.all([
          getDocs(collection(watchlistRef, "tasks")),
          getDocs(collection(watchlistRef, "notes")),
        ]);

        if (cancelled) return;

        setRelationshipDocumentId(watchlistId);
        setRelationship(initialRecord);
        setWatchlistActivities(initialActivities);
        setTimeline(
          initialActivities.map((activity) =>
            mapWatchlistActivityToTimeline(activity, initialRecord.redditUsername),
          ),
        );
        setTasks(
          tasksSnapshot.docs
            .map(mapTask)
            .sort((first, second) => second.createdAtMs - first.createdAtMs),
        );
        setNotes(
          notesSnapshot.docs
            .map(mapNote)
            .sort((first, second) => second.createdAtMs - first.createdAtMs),
        );
        setAllLists(loadedLists);
        setSelectedListIds(initialRecord.listIds);
        setIsRelationship(Boolean(profileRecord));
        setOpportunityAnalysis(null);
        setAnalysisLoading(false);
        setAnalysisError(null);
        setOpportunityResultId("");
        setResolvedTrackedSearchId("");
        setLoading(false);

        if (
          initialRecord.originTrackedSearchName &&
          !readString(initialWatchlistData.originTrackedSearchName)
        ) {
          void setDoc(
            watchlistRef,
            {
              addedFrom: "opportunity_feed",
              addedFromListName: initialRecord.originTrackedSearchName,
              addedFromLabel: initialRecord.originTrackedSearchName,
              originTrackedSearchName: initialRecord.originTrackedSearchName,
              originTrackedSearchId:
                initialRecord.originTrackedSearchId || null,
              originTrackedSearchDocumentId:
                initialRecord.originTrackedSearchDocumentId || null,
              originTrackedSearchQuery:
                initialRecord.originTrackedSearchQuery || null,
              originTrackedSearchUrl:
                initialRecord.originTrackedSearchUrl || null,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          ).catch((error) => {
            console.error("Watchlist source could not be backfilled", error);
          });
        }

        const profileCache = profileRecord;

        unsubscribeWatchlist = onSnapshot(
          watchlistRef,
          (snapshot) => {
            if (!snapshot.exists() || cancelled) return;

            const snapshotData = snapshot.data();
            const mappedWatchlist = mapWatchlistDocumentToRelationship(
              snapshot.id,
              snapshotData,
              watchlistActivities,
            );

            setRelationship(
              mergeWatchlistProfile(mappedWatchlist, profileCache),
            );

            // Older Watchlist entries already contain trackedSearchNames. Save
            // the exact first list name into the new explicit origin fields so
            // Firebase becomes the source of truth for the details page.
            if (
              mappedWatchlist.originTrackedSearchName &&
              !readString(snapshotData.originTrackedSearchName)
            ) {
              void setDoc(
                watchlistRef,
                {
                  addedFrom: "opportunity_feed",
                  addedFromListName:
                    mappedWatchlist.originTrackedSearchName,
                  addedFromLabel:
                    mappedWatchlist.originTrackedSearchName,
                  originTrackedSearchName:
                    mappedWatchlist.originTrackedSearchName,
                  originTrackedSearchId:
                    mappedWatchlist.originTrackedSearchId || null,
                  originTrackedSearchDocumentId:
                    mappedWatchlist.originTrackedSearchDocumentId || null,
                  originTrackedSearchQuery:
                    mappedWatchlist.originTrackedSearchQuery || null,
                  originTrackedSearchUrl:
                    mappedWatchlist.originTrackedSearchUrl || null,
                  updatedAt: serverTimestamp(),
                },
                { merge: true },
              ).catch((error) => {
                console.error("Watchlist source could not be backfilled", error);
              });
            }
          },
          (error) => {
            console.error("Watchlist details could not be loaded", error);
            if (!cancelled) {
              setLoadError("The Watchlist details could not be loaded from Firebase.");
            }
          },
        );

        unsubscribeActivities = onSnapshot(
          query(
            collection(watchlistRef, "activities"),
            orderBy("createdAt", "desc"),
          ),
          (snapshot) => {
            if (cancelled) return;

            const nextActivities = snapshot.docs.map(
              mapWatchlistActivityDocument,
            );
            setWatchlistActivities(nextActivities);
            setTimeline(
              nextActivities.map((activity) =>
                mapWatchlistActivityToTimeline(activity, username),
              ),
            );
            setRelationship((current) =>
              mergeWatchlistProfile(
                mapWatchlistDocumentToRelationship(
                  current.id || watchlistId,
                  {
                    ...initialWatchlistData,
                    displayName: current.displayName,
                    avatarUrl: current.avatarUrl,
                    bio: current.bio,
                    whoTheyAre: current.whoTheyAre,
                    stage: current.stage,
                    tags: current.tags,
                    email: current.email,
                    phone: current.phone,
                    company: current.company,
                    location: current.location,
                    listIds: current.listIds,
                    watchlistStatus: current.watchlistStatus,
                    watchingSince: current.watchingSinceMs,
                    lastActiveAt: current.lastActiveAtMs,
                    lastSyncedAt: current.lastSyncedAtMs,
                    unseenActivityCount: current.newActivityCount,
                    postsSinceAdded: current.postsSinceAdded,
                    commentsSinceAdded: current.commentsSinceAdded,
                    relevantMatchCount: current.relevantMatchCount,
                    totalPostsCaptured: current.totalPostsCaptured,
                    totalCommentsCaptured: current.totalCommentsCaptured,
                    activeSubreddits: current.activeSubreddits,
                    lastSyncStatus: current.lastSyncStatus,
                    lastSyncMessage: current.lastSyncMessage,
                    lastSyncError: current.lastSyncError,
                    relationshipId: current.relationshipId,
                    addedFrom: current.addedFrom,
                    originTrackedSearchName: current.originTrackedSearchName,
                    originTrackedSearchId: current.originTrackedSearchId,
                    originTrackedSearchDocumentId:
                      current.originTrackedSearchDocumentId,
                    originTrackedSearchQuery: current.originTrackedSearchQuery,
                    originTrackedSearchUrl: current.originTrackedSearchUrl,
                  },
                  nextActivities,
                ),
                profileCache,
              ),
            );
          },
          (error) => {
            console.error("Watchlist activities could not be loaded", error);
            if (!cancelled) {
              showAnalysisNotice(
                "The Watchlist is available, but its activity history could not be loaded.",
              );
            }
          },
        );

        void setDoc(
          watchlistRef,
          {
            lastViewedAt: serverTimestamp(),
            unseenActivityCount: 0,
            newActivityCount: 0,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        ).catch(() => undefined);
      } catch (error) {
        if (!cancelled) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "This watched Reddit user could not be loaded.",
          );
          setLoading(false);
        }
      }
    }

    void loadWatchlist();

    return () => {
      cancelled = true;
      unsubscribeWatchlist();
      unsubscribeActivities();
    };
  }, [personId, userId, workspaceContext]);

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !relationshipDocumentId ||
      !relationship.id ||
      watchlistDetailViewedRef.current ===
        relationshipDocumentId
    ) {
      return;
    }

    watchlistDetailViewedRef.current =
      relationshipDocumentId;

    identifyMixpanelUser(
      userId,
    );

    trackMixpanel(
      "Watchlist Detail Viewed",
      {
        source:
          "watchlist_detail",
        platform:
          "reddit",
        stage:
          relationship.stage,
        intent:
          relationship.intent,
        matchScore:
          relationship.matchScore,
        isRelationship,
        newActivityCount:
          relationship.newActivityCount,
        postsSinceAdded:
          relationship.postsSinceAdded,
        commentsSinceAdded:
          relationship.commentsSinceAdded,
        relevantMatchCount:
          relationship.relevantMatchCount,
        taskCount:
          tasks.length,
        noteCount:
          notes.length,
      },
    );
  }, [
    isRelationship,
    loading,
    notes.length,
    relationship.commentsSinceAdded,
    relationship.id,
    relationship.intent,
    relationship.matchScore,
    relationship.newActivityCount,
    relationship.postsSinceAdded,
    relationship.relevantMatchCount,
    relationship.stage,
    relationshipDocumentId,
    tasks.length,
    userId,
  ]);

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !relationshipDocumentId ||
      !relationship.id
    ) {
      return;
    }

    const viewKey =
      `${relationshipDocumentId}:${activeTab}`;

    if (
      watchlistTabViewedKeysRef.current.has(
        viewKey,
      )
    ) {
      return;
    }

    watchlistTabViewedKeysRef.current.add(
      viewKey,
    );

    identifyMixpanelUser(
      userId,
    );

    trackMixpanel(
      "Watchlist Detail Tab Viewed",
      {
        source:
          "watchlist_detail",
        platform:
          "reddit",
        tab:
          activeTab,
      },
    );
  }, [
    activeTab,
    loading,
    relationship.id,
    relationshipDocumentId,
    userId,
  ]);

  const selectedLists = useMemo(
    () => allLists.filter((list) => selectedListIds.includes(list.id)),
    [allLists, selectedListIds],
  );

  const postActivities = useMemo(
    () => watchlistActivities.filter((activity) => activity.type === "post"),
    [watchlistActivities],
  );

  const commentActivities = useMemo(
    () => watchlistActivities.filter((activity) => activity.type === "comment"),
    [watchlistActivities],
  );

  const relevantActivities = useMemo(
    () =>
      watchlistActivities.filter(
        (activity) => activity.isRelevant && !activity.dismissed,
      ),
    [watchlistActivities],
  );

  // The parent Watchlist document and the activities subcollection update
  // independently. Always display the strongest real backend value so the
  // details panel cannot remain at 0 while the fetched posts are already shown.
  const resolvedNewActivityCount = useMemo(
    () =>
      Math.max(
        relationship.newActivityCount,
        watchlistActivities.filter(
          (activity) => !activity.viewed && !activity.dismissed,
        ).length,
      ),
    [relationship.newActivityCount, watchlistActivities],
  );

  const resolvedPostsSinceAdded = Math.max(
    relationship.postsSinceAdded,
    relationship.totalPostsCaptured,
    postActivities.length,
  );

  const resolvedCommentsSinceAdded = Math.max(
    relationship.commentsSinceAdded,
    relationship.totalCommentsCaptured,
    commentActivities.length,
  );

  const resolvedRelevantMatchCount = Math.max(
    relationship.relevantMatchCount,
    relevantActivities.length,
  );

  const latestWatchlistActivity = watchlistActivities[0] || null;
  const latestRelevantActivity = relevantActivities[0] || null;

  const openTasks = useMemo(
    () => tasks.filter((task) => !task.completed),
    [tasks],
  );

  const suggestedTaskAlreadyExists = useMemo(() => {
    const normalizedNextStep = relationship.nextStep.trim().toLowerCase();

    if (!normalizedNextStep) return false;

    return tasks.some(
      (task) => task.title.trim().toLowerCase() === normalizedNextStep,
    );
  }, [relationship.nextStep, tasks]);

  const latestConversationItem = useMemo(
    () => timeline.find((item) => item.kind === "message"),
    [timeline],
  );

  const suggestionReason = useMemo(() => {
    const personName = `u/${relationship.redditUsername}`;
    const latestContext = latestConversationItem?.body.trim();

    if (latestContext) {
      const shortenedContext =
        latestContext.length > 180
          ? `${latestContext.slice(0, 177).trimEnd()}...`
          : latestContext;

      return `${personName}'s latest Reddit activity may need attention. ${shortenedContext}`;
    }

    return `${personName} is being monitored in the Watchlist. The saved next step is “${relationship.nextStep}”.`;
  }, [
    latestConversationItem,
    relationship.nextStep,
    relationship.redditUsername,
    relationship.stage,
  ]);

  const suggestedDateMs =
    relationship.updatedAtMs ||
    relationship.createdAtMs ||
    Date.now();
  const suggestedDueDateMs = Date.now() + 3 * 86_400_000;

  const opportunityNeed = useMemo(
    () =>
      relationship.likelyNeed ||
      inferLikelyNeed(
        relationship.latestEvidenceTitle,
        relationship.lastMessage,
        relationship.whyTheyMatch,
      ),
    [relationship],
  );

  const opportunityValue = useMemo(
    () =>
      relationship.possibleValue ||
      inferOpportunityValue(
        relationship.intent,
        opportunityNeed,
      ),
    [opportunityNeed, relationship.intent, relationship.possibleValue],
  );

  const summary = useMemo(() => {
    const name = `u/${relationship.redditUsername}`;
    const postCount = resolvedPostsSinceAdded;
    const commentCount = resolvedCommentsSinceAdded;
    const relevantCount = resolvedRelevantMatchCount;

    if (watchlistActivities.length === 0) {
      return `${name} is being monitored by Bantico. No Reddit activity has been captured yet.`;
    }

    return `${name} is being monitored by Bantico. We have captured ${postCount} ${postCount === 1 ? "post" : "posts"} and ${commentCount} ${commentCount === 1 ? "comment" : "comments"} since monitoring began${relevantCount ? `, including ${relevantCount} relevant ${relevantCount === 1 ? "match" : "matches"}` : ""}.`;
  }, [
    commentActivities.length,
    postActivities.length,
    relevantActivities.length,
    relationship.redditUsername,
    resolvedCommentsSinceAdded,
    resolvedPostsSinceAdded,
    resolvedRelevantMatchCount,
    watchlistActivities.length,
  ]);

  const replySourceTitle = useMemo(
    () =>
      (
        relationship.latestEvidenceTitle ||
        relationship.lastMessage ||
        relationship.whyTheyMatch
      )
        .trim()
        .slice(0, 500),
    [
      relationship.lastMessage,
      relationship.latestEvidenceTitle,
      relationship.whyTheyMatch,
    ],
  );

  const replySourceBody = useMemo(() => {
    const body = relationship.lastMessage.trim();

    if (!body || body === replySourceTitle.trim()) {
      return "";
    }

    return body.slice(0, 12_000);
  }, [relationship.lastMessage, replySourceTitle]);

  const replySubreddit = useMemo(
    () =>
      relationship.tags
        .find((tag) => /^r\//i.test(tag))
        ?.replace(/^r\//i, "") || "",
    [relationship.tags],
  );

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !resolvedTrackedSearchId ||
      !opportunityResultId ||
      !relationship.redditUsername ||
      !replySourceTitle
    ) {
      return;
    }

    const requestKey = [
      userId,
      resolvedTrackedSearchId,
      opportunityResultId,
      relationship.redditUsername,
      replySourceTitle,
    ].join(":");

    if (replyRequestKeyRef.current === requestKey) {
      return;
    }

    replyRequestKeyRef.current = requestKey;
    setReplyPosted(false);
    setReplyPosting(false);
    setReplyPostError(null);
    setPostedCommentId("");
    void generateOpportunityReply(
      false,
      "automatic",
    );
  }, [
    loading,
    opportunityResultId,
    relationship.redditUsername,
    replySourceTitle,
    resolvedTrackedSearchId,
    userId,
  ]);

  const tabs: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    {
      id: "overview",
      label: "Overview",
      icon: <Activity className="h-[14px] w-[14px]" />,
    },
    {
      id: "activity",
      label: "Activity",
      icon: <Zap className="h-[14px] w-[14px]" />,
    },
    {
      id: "matches",
      label: "Matches",
      icon: <Sparkles className="h-[14px] w-[14px]" />,
    },
    {
      id: "posts",
      label: "Posts",
      icon: <FileText className="h-[14px] w-[14px]" />,
    },
    {
      id: "comments",
      label: "Comments",
      icon: <MessageCircle className="h-[14px] w-[14px]" />,
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: <CheckSquare className="h-[14px] w-[14px]" />,
    },
    {
      id: "notes",
      label: "Notes",
      icon: <FileText className="h-[14px] w-[14px]" />,
    },
  ];

  function cancelTaskExplanationClose() {
    if (taskExplanationCloseTimerRef.current !== null) {
      window.clearTimeout(taskExplanationCloseTimerRef.current);
      taskExplanationCloseTimerRef.current = null;
    }
  }

  function updateTaskExplanationPosition() {
    const row = suggestedTaskRowRef.current;
    if (!row) return;

    const rectangle = row.getBoundingClientRect();
    const cardWidth = 390;
    const viewportPadding = 10;
    const preferredLeft = rectangle.left - cardWidth - 10;
    const fallbackLeft = rectangle.right + 10;

    setTaskExplanationPosition({
      top: Math.max(viewportPadding, rectangle.top - 16),
      left:
        preferredLeft >= viewportPadding
          ? preferredLeft
          : Math.min(
              fallbackLeft,
              window.innerWidth - cardWidth - viewportPadding,
            ),
    });
  }

  function openTaskExplanation() {
    cancelTaskExplanationClose();
    updateTaskExplanationPosition();
    setShowTaskExplanation(true);
  }

  function scheduleTaskExplanationClose() {
    cancelTaskExplanationClose();

    taskExplanationCloseTimerRef.current = window.setTimeout(() => {
      setShowTaskExplanation(false);
      taskExplanationCloseTimerRef.current = null;
    }, 160);
  }

  useEffect(() => {
    if (!showTaskExplanation) return;

    const reposition = () => updateTaskExplanationPosition();

    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);

    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [showTaskExplanation]);

  function showAnalysisNotice(message: string) {
    if (analysisNoticeTimerRef.current !== null) {
      window.clearTimeout(analysisNoticeTimerRef.current);
    }

    setAnalysisNotice(message);

    analysisNoticeTimerRef.current = window.setTimeout(() => {
      setAnalysisNotice(null);
      analysisNoticeTimerRef.current = null;
    }, 4200);
  }

  async function refreshOpportunityAnalysis() {
    if (
      !resolvedTrackedSearchId ||
      !opportunityResultId ||
      !relationship.redditUsername
    ) {
      showAnalysisNotice(
        "The tracked-search result could not be resolved.",
      );
      return;
    }

    const hadExistingAnalysis =
      Boolean(opportunityAnalysis) ||
      Boolean(
        relationship.whyTheyMatch ||
        relationship.likelyNeed ||
        relationship.possibleValue ||
        relationship.intent !== "Unknown" ||
        relationship.matchScore > 0,
      );

    setAnalysisLoading(true);
    setAnalysisError(null);

    try {
      const response =
        await callAnalyzeOpportunityAlert({
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            opportunityResultId,
          redditUsername:
            relationship.redditUsername,
          forceRefresh: true,
        });

      setOpportunityAnalysis(
        response.analysis,
      );
      setRelationship((current) =>
        applyOpportunityAnalysis(
          current,
          response.analysis,
        ),
      );
      setAnalysisError(null);

      if (userId) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Analysis Refreshed",
          {
            source:
              "watchlist_detail",
            platform:
              "reddit",
            cached:
              response.cached,
            intent:
              normalizeOpportunityIntent(
                response.analysis.intent,
              ),
            matchScore:
              response.analysis.matchScore,
          },
        );
      }

      showAnalysisNotice(
        "Opportunity analysis updated.",
      );
    } catch (error) {
      if (hadExistingAnalysis) {
        setAnalysisError(null);
        showAnalysisNotice(
          "Could not refresh the analysis. Showing the previous version.",
        );
      } else {
        setAnalysisError(
          error instanceof Error
            ? error.message
            : "Could not analyze this opportunity.",
        );
      }
    } finally {
      setAnalysisLoading(false);
    }
  }

  async function refreshWatchlist() {
    if (!relationshipDocumentId || !workspaceContext) return;

    setRefreshingWatchlist(true);

    try {
      const result = await refreshWatchlistFromBackend(
        relationshipDocumentId,
        workspaceContext,
      );

      if (userId) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Watchlist Refreshed",
          {
            source:
              "watchlist_detail",
            platform:
              "reddit",
            fetchedPosts:
              result.fetchedPosts,
            newPosts:
              result.newPosts,
            postsSinceAdded:
              result.postsSinceAdded,
            commentsSinceAdded:
              result.commentsSinceAdded,
            relevantMatchCount:
              result.relevantMatchCount,
            unseenActivityCount:
              result.unseenActivityCount,
          },
        );
      }

      showAnalysisNotice(
        result.fetchedPosts > 0
          ? `Watchlist refreshed. Found ${result.fetchedPosts} Reddit ${result.fetchedPosts === 1 ? "post" : "posts"}.`
          : "Watchlist refreshed. No new Reddit posts found.",
      );
    } catch (error) {
      showAnalysisNotice(
        error instanceof Error
          ? error.message
          : "The Watchlist could not be refreshed.",
      );
    } finally {
      setRefreshingWatchlist(false);
    }
  }

  function stopReplyTyping() {
    replyTypingRunRef.current += 1;

    if (replyTypingTimerRef.current !== null) {
      window.clearTimeout(replyTypingTimerRef.current);
      replyTypingTimerRef.current = null;
    }

    setReplyTyping(false);
  }

  function typeReplyIntoComposer(value: string) {
    const reply = value.trim();

    stopReplyTyping();

    if (!reply) {
      setReplyDraft("");
      return;
    }

    const runId = replyTypingRunRef.current;
    const tokens = reply.match(/\S+\s*/g) || [reply];
    const tokensPerTick =
      tokens.length > 170 ? 3 : tokens.length > 90 ? 2 : 1;
    let tokenIndex = 0;
    let visibleReply = "";

    setReplyDraft("");
    setReplyTyping(true);

    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus({ preventScroll: true });
    });

    const typeNextTokens = () => {
      if (replyTypingRunRef.current !== runId) return;

      for (let index = 0; index < tokensPerTick; index += 1) {
        const token = tokens[tokenIndex];
        if (!token) break;

        visibleReply += token;
        tokenIndex += 1;
      }

      setReplyDraft(visibleReply);

      window.requestAnimationFrame(() => {
        const input = replyInputRef.current;
        if (!input) return;

        const end = input.value.length;
        input.setSelectionRange(end, end);
      });

      if (tokenIndex >= tokens.length) {
        replyTypingTimerRef.current = null;
        setReplyTyping(false);
        return;
      }

      replyTypingTimerRef.current = window.setTimeout(
        typeNextTokens,
        24,
      );
    };

    replyTypingTimerRef.current = window.setTimeout(
      typeNextTokens,
      140,
    );
  }

  function cancelReplyGeneration() {
    if (!replyLoading) return;

    replyAbortControllerRef.current?.abort();
    replyAbortControllerRef.current = null;

    if (replyCancelTimerRef.current !== null) {
      window.clearTimeout(replyCancelTimerRef.current);
      replyCancelTimerRef.current = null;
    }

    setReplyCanCancel(false);
    setReplyLoading(false);
    setReplyError("Reply generation was cancelled.");
  }

  async function generateOpportunityReply(
    forceRefresh: boolean,
    trigger:
      | "automatic"
      | "retry"
      | "composer" =
      "composer",
  ) {
    if (
      !resolvedTrackedSearchId ||
      !opportunityResultId ||
      !relationship.redditUsername ||
      !replySourceTitle
    ) {
      setReplyError(
        "The Reddit post context could not be resolved.",
      );
      return;
    }

    stopReplyTyping();
    replyAbortControllerRef.current?.abort();

    if (replyCancelTimerRef.current !== null) {
      window.clearTimeout(replyCancelTimerRef.current);
    }

    const abortController = new AbortController();
    replyAbortControllerRef.current = abortController;

    setReplyLoading(true);
    setReplyCanCancel(false);
    setReplyError(null);
    setReplyPostError(null);
    setReplyCopied(false);

    const cancelTimer = window.setTimeout(() => {
      if (replyAbortControllerRef.current !== abortController) return;

      setReplyCanCancel(true);
      replyCancelTimerRef.current = null;
    }, 2500);
    replyCancelTimerRef.current = cancelTimer;

    try {
      const response =
        await callGenerateRedditOpportunityReply({
          trackedSearchId: resolvedTrackedSearchId,
          opportunityId: opportunityResultId,
          redditUsername: relationship.redditUsername,
          subreddit: replySubreddit,
          postUrl: getAbsoluteRedditUrl(
            relationship.latestEvidenceUrl,
          ),
          postTitle: replySourceTitle,
          postBody: replySourceBody,
          whyMatch: relationship.whyTheyMatch,
          intent: relationship.intent,
          matchScore: relationship.matchScore,
          opportunitySummary: summary,
          whatTheyMayNeed: opportunityNeed,
          suggestedApproach:
            opportunityAnalysis?.suggestedApproach ||
            relationship.nextStep,
          latestEvidence:
            relationship.lastMessage ||
            relationship.latestEvidenceTitle,
          replyInstructions:
            "Write a genuinely helpful Reddit reply, not an advertisement. Answer the user's question first. Never begin with 'Use Bantico'. Mention Bantico only when it directly fits the stated need, explain its limitations honestly, and ask no more than one useful follow-up question.",
          forceRefresh,
          signal: abortController.signal,
        });

      if (abortController.signal.aborted) return;

      setReplyDraftId(response.draftId);

      if (
        trigger !==
        "automatic" &&
        userId
      ) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Opportunity Reply Regenerated",
          {
            source:
              "watchlist_detail",
            platform:
              "reddit",
            regenerationLocation:
              trigger,
            cached:
              response.cached,
            intent:
              relationship.intent,
            matchScore:
              relationship.matchScore,
          },
        );
      }

      typeReplyIntoComposer(response.result.reply);
    } catch (error) {
      if (
        error instanceof DOMException &&
        error.name === "AbortError"
      ) {
        return;
      }

      setReplyError(
        error instanceof Error
          ? error.message
          : "Could not generate a Reddit reply.",
      );
    } finally {
      if (replyAbortControllerRef.current === abortController) {
        replyAbortControllerRef.current = null;
        setReplyLoading(false);
        setReplyCanCancel(false);
      }

      if (replyCancelTimerRef.current === cancelTimer) {
        window.clearTimeout(cancelTimer);
        replyCancelTimerRef.current = null;
      }
    }
  }

  async function copyReplyDraft() {
    const reply = replyDraft.trim();
    if (!reply) return;

    try {
      await navigator.clipboard.writeText(reply);
      setReplyCopied(true);

      if (userId) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Reply Copied",
          {
            source:
              "watchlist_detail",
            platform:
              "reddit",
            messageLength:
              reply.length,
            generatedDraft:
              Boolean(
                replyDraftId,
              ),
          },
        );
      }

      if (replyCopiedTimerRef.current !== null) {
        window.clearTimeout(replyCopiedTimerRef.current);
      }

      replyCopiedTimerRef.current = window.setTimeout(() => {
        setReplyCopied(false);
        replyCopiedTimerRef.current = null;
      }, 1800);
    } catch {
      setReplyError(
        "The reply could not be copied. Select the text and copy it manually.",
      );
    }
  }

  async function postReplyDraft() {
    const message = replyDraft.trim();

    if (
      !message ||
      !resolvedTrackedSearchId ||
      !opportunityResultId ||
      !relationship.redditUsername
    ) {
      setReplyPostError(
        "The Reddit opportunity or comment text could not be resolved.",
      );
      return;
    }

    setReplyPosting(true);
    setReplyPostError(null);
    setReplyError(null);
    setReplyCopied(false);

    try {
      const response =
        await callPostRedditOpportunityComment({
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            opportunityResultId,
          redditUsername:
            relationship.redditUsername,
          relationshipId:
            relationshipDocumentId,
          message,
        });

      const postedAt = Date.now();

      if (userId) {
        identifyMixpanelUser(
          userId,
        );

        trackMixpanel(
          "Comment Sent",
          {
            source:
              "watchlist_detail",
            platform:
              "reddit",
            messageLength:
              message.length,
            generatedDraft:
              Boolean(
                replyDraftId,
              ),
            cached:
              response.cached,
            previousStage:
              relationship.stage,
            resultingStage:
              "Contacted",
          },
        );
      }

      setReplyPosted(true);
      setPostedCommentId(
        response.commentId ||
          response.response.commentId ||
          "",
      );
      setRelationship((current) => ({
        ...current,
        stage: "Contacted",
        nextStep: "Wait for a response",
        lastInteractionAtMs: postedAt,
        updatedAtMs: postedAt,
      }));
      setTimeline((current) => {
        const timelineId =
          `reddit-comment-${response.postingId}`;

        if (
          current.some(
            (item) => item.id === timelineId,
          )
        ) {
          return current;
        }

        return [
          {
            id: timelineId,
            kind: "message",
            direction: "outgoing",
            actor: "You",
            action: "posted a Reddit comment",
            body: message,
            timestampMs: postedAt,
          },
          ...current,
        ];
      });

      showAnalysisNotice(
        response.cached
          ? "This comment was already posted."
          : "Comment posted to Reddit.",
      );
    } catch (error) {
      setReplyPostError(
        error instanceof Error
          ? error.message
          : "Could not post the Reddit comment.",
      );
    } finally {
      setReplyPosting(false);
    }
  }

  function openOpportunityOnReddit() {
    const redditUrl = getAbsoluteRedditUrl(
      relationship.latestEvidenceUrl,
    );

    if (!redditUrl) return;

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Evidence Opened",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          evidenceType:
            relationship.latestActivityType ||
            "reddit_activity",
          intent:
            relationship.intent,
          matchScore:
            relationship.matchScore,
          hasRelationship:
            isRelationship,
        },
      );
    }

    window.open(
      redditUrl,
      "_blank",
      "noopener,noreferrer",
    );
  }

  async function ensureRelationshipDocument() {
    if (!userId || !relationshipDocumentId || !workspaceContext) return null;

    const workspaceRef = getWatchlistWorkspaceRef(workspaceContext);
    const relationshipRef = doc(
      collection(workspaceRef, "relationshipWatchlist"),
      relationshipDocumentId,
    );

    await setDoc(
      relationshipRef,
      {
        redditUsername: relationship.redditUsername,
        username: relationship.redditUsername,
        displayName: relationship.displayName,
        avatarUrl: relationship.avatarUrl,
        profileUrl: relationship.profileUrl,
        platform: "reddit",
        source: relationship.source.toLowerCase(),
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        savedByUid: userId,
        createdAt: relationship.createdAtMs
          ? new Date(relationship.createdAtMs)
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    return relationshipRef;
  }

  async function saveRelationshipField(
    field: keyof Pick<
      RelationshipRecord,
      "displayName" | "whoTheyAre" | "nextStep" | "email" | "phone" | "company" | "location"
    >,
    value: string,
  ) {
    const previousValue =
      readString(
        relationship[field],
      );
    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    await setDoc(
      relationshipRef,
      {
        [field]: value,
        ...(field === "whoTheyAre" ? { role: value } : {}),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    setRelationship((current) => ({ ...current, [field]: value }));

    if (
      userId &&
      previousValue !== value
    ) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Relationship Field Updated",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          field,
          action:
            value
              ? "updated"
              : "cleared",
        },
      );
    }
  }

  async function saveStage(stage: Stage) {
    const previousStage = relationship.stage;
    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    await setDoc(
      relationshipRef,
      { stage, updatedAt: serverTimestamp() },
      { merge: true },
    );

    if (userId && stage !== previousStage) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Relationship Stage Changed",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          fromStage:
            previousStage,
          toStage:
            stage,
          method:
            "watchlist_detail",
        },
      );
    }

    setRelationship((current) => ({ ...current, stage }));
  }

  async function toggleList(list: RelationshipList) {
    if (!userId || !relationshipDocumentId || !workspaceContext) return;

    const workspaceRef = getWatchlistWorkspaceRef(workspaceContext);
    const wasSelected = selectedListIds.includes(list.id);
    const nextListIds = wasSelected
      ? selectedListIds.filter((listId) => listId !== list.id)
      : [...selectedListIds, list.id];
    const relationshipRef = doc(
      collection(workspaceRef, "relationshipWatchlist"),
      relationshipDocumentId,
    );
    const memberRef = doc(
      workspaceRef,
      "relationshipLists",
      list.id,
      "members",
      relationshipDocumentId,
    );
    const batch = writeBatch(db);

    batch.set(
      relationshipRef,
      {
        redditUsername: relationship.redditUsername,
        displayName: relationship.displayName,
        avatarUrl: relationship.avatarUrl,
        profileUrl: relationship.profileUrl,
        listIds: nextListIds,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    if (wasSelected) {
      batch.delete(memberRef);
    } else {
      batch.set(
        memberRef,
        {
          relationshipId: relationshipDocumentId,
          redditUsername: relationship.redditUsername,
          addedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
    }

    await batch.commit();

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Relationship List Updated",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          action:
            wasSelected
              ? "removed"
              : "added",
          listCount:
            nextListIds.length,
        },
      );
    }

    setSelectedListIds(nextListIds);
    setRelationship((current) => ({ ...current, listIds: nextListIds }));
  }

  async function acceptSuggestedTask() {
    const title = relationship.nextStep.trim();

    if (!title || suggestedTaskAlreadyExists) {
      setShowTaskExplanation(false);
      setSuggestionDismissed(true);
      return;
    }

    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    const taskRef = await addDoc(collection(relationshipRef, "tasks"), {
      title,
      completed: false,
      source: "suggested-next-step",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Task Suggestion Accepted",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          hasRelatedRecord:
            true,
        },
      );

      trackMixpanel(
        "Task Created",
        {
          source:
            "watchlist_detail",
          creationMethod:
            "suggestion",
          platform:
            "reddit",
          hasRelatedRecord:
            true,
        },
      );
    }

    setTasks((current) => [
      {
        id: taskRef.id,
        title,
        completed: false,
        createdAtMs: Date.now(),
      },
      ...current,
    ]);
    setShowTaskExplanation(false);
    setSuggestionDismissed(true);
  }

  async function createTask() {
    const title = taskDraft.trim();
    if (!title || !userId || !relationshipDocumentId) return;

    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    const taskRef = await addDoc(collection(relationshipRef, "tasks"), {
      title,
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Task Created",
        {
          source:
            "watchlist_detail",
          creationMethod:
            "manual",
          platform:
            "reddit",
          hasRelatedRecord:
            true,
        },
      );
    }

    setTasks((current) => [
      {
        id: taskRef.id,
        title,
        completed: false,
        createdAtMs: Date.now(),
      },
      ...current,
    ]);
    setTaskDraft("");
  }

  async function toggleTask(task: RelationshipTask) {
    if (!userId || !relationshipDocumentId || !workspaceContext) return;

    const workspaceRef = getWatchlistWorkspaceRef(workspaceContext);
    const taskRef = doc(
      workspaceRef,
      "relationshipWatchlist",
      relationshipDocumentId,
      "tasks",
      task.id,
    );
    const completed = !task.completed;

    await updateDoc(taskRef, {
      completed,
      status: completed ? "completed" : "open",
      updatedAt: serverTimestamp(),
    });

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Task Updated",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
          action:
            completed
              ? "completed"
              : "reopened",
        },
      );
    }

    setTasks((current) =>
      current.map((item) =>
        item.id === task.id ? { ...item, completed } : item,
      ),
    );
  }

  async function createNote() {
    const body = noteDraft.trim();
    if (!body || !userId || !relationshipDocumentId) return;

    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    const noteRef = await addDoc(collection(relationshipRef, "notes"), {
      body,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    setNotes((current) => [
      { id: noteRef.id, body, createdAtMs: Date.now() },
      ...current,
    ]);

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Note Created",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
        },
      );
    }

    setNoteDraft("");
  }

  async function deleteNote(noteId: string) {
    if (!userId || !relationshipDocumentId || !workspaceContext) return;

    const workspaceRef = getWatchlistWorkspaceRef(workspaceContext);

    await deleteDoc(
      doc(
        workspaceRef,
        "relationshipWatchlist",
        relationshipDocumentId,
        "notes",
        noteId,
      ),
    );

    setNotes((current) => current.filter((note) => note.id !== noteId));

    if (userId) {
      identifyMixpanelUser(
        userId,
      );

      trackMixpanel(
        "Note Deleted",
        {
          source:
            "watchlist_detail",
          platform:
            "reddit",
        },
      );
    }
  }

  if (loading) {
    return (
      <main
        className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030]"
        style={{
          fontFamily:
            "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <section className="flex min-w-0 flex-1 flex-col border-r border-[#e8e8e8] bg-[#FAFAFA]">
          <header className="flex h-[44px] shrink-0 items-center justify-between px-[14px]">
            <div className="flex items-center gap-2">
              <div className="h-4 w-4 animate-pulse rounded-[5px] bg-[#e9e9e9]" />
              <div className="h-3 w-[128px] animate-pulse rounded-full bg-[#e9e9e9]" />
              <div className="h-5 w-5 animate-pulse rounded-[6px] bg-[#ededed]" />
            </div>

            <div className="flex items-center gap-2">
              <div className="h-6 w-6 animate-pulse rounded-[6px] bg-[#ededed]" />
              <div className="h-6 w-[68px] animate-pulse rounded-[6px] bg-[#ededed]" />
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-hidden">
            <div className="mx-auto w-full max-w-[732px] px-[18px] pb-[130px] pt-[36px]">
              <div className="mb-[18px] flex items-start gap-4 px-[6px]">
                <div className="h-12 w-12 shrink-0 animate-pulse rounded-[10px] bg-[#e8e8e8]" />

                <div className="min-w-0 flex-1 pt-[4px]">
                  <div className="h-7 w-[240px] animate-pulse rounded-[7px] bg-[#e8e8e8]" />
                </div>
              </div>

              <div className="flex flex-col gap-[18px] px-[6px]">
                <section className="overflow-hidden rounded-[8px] border border-[#e4e4e4] bg-[#f7f7f7]">
                  <div className="flex h-[39px] items-center px-[13px]">
                    <div className="h-3 w-[94px] animate-pulse rounded-full bg-[#e4e4e4]" />
                  </div>
                  <div className="flex h-[40px] items-center gap-2 px-[13px]">
                    <div className="h-4 w-4 animate-pulse rounded-[4px] bg-[#e1e1e1]" />
                    <div className="h-3 w-[280px] animate-pulse rounded-full bg-[#e1e1e1]" />
                  </div>
                </section>

                {Array.from({ length: 5 }).map((_, sectionIndex) => (
                  <section key={sectionIndex}>
                    <div className="mb-3 h-3 w-[145px] animate-pulse rounded-full bg-[#e7e7e7]" />
                    <div className="space-y-2.5">
                      <div className="h-4 w-full animate-pulse rounded-full bg-[#e9e9e9]" />
                      <div className="h-4 w-[94%] animate-pulse rounded-full bg-[#e9e9e9]" />
                      <div className="h-4 w-[72%] animate-pulse rounded-full bg-[#e9e9e9]" />
                    </div>
                  </section>
                ))}
              </div>
            </div>

            <div className="absolute bottom-0 left-1/2 w-full max-w-[732px] -translate-x-1/2 bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-[12px] pb-[8px] pt-6">
              <div className="rounded-[9px] border border-[#e2e2e2] bg-white p-[7px]">
                <div className="mb-2 flex items-center gap-2">
                  <div className="h-3 w-3 animate-pulse rounded-full bg-[#e6e6e6]" />
                  <div className="h-2.5 w-[100px] animate-pulse rounded-full bg-[#e6e6e6]" />
                </div>
                <div className="h-10 animate-pulse rounded-[6px] bg-[#f0f0f0]" />
              </div>
            </div>
          </div>
        </section>

        <aside className="flex w-[360px] shrink-0 flex-col bg-[#FAFAFA]">
          <div className="flex h-[44px] items-center justify-between px-[14px]">
            <div className="h-3 w-[112px] animate-pulse rounded-full bg-[#e7e7e7]" />
            <div className="h-5 w-5 animate-pulse rounded-[6px] bg-[#ededed]" />
          </div>

          <div className="border-t border-[#eeeeee] py-[10px]">
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className="grid min-h-[34px] grid-cols-[112px_minmax(0,1fr)] items-center gap-[10px] px-[14px]"
              >
                <div className="flex items-center gap-2">
                  <div className="h-3.5 w-3.5 animate-pulse rounded-[4px] bg-[#e5e5e5]" />
                  <div className="h-2.5 w-[62px] animate-pulse rounded-full bg-[#e8e8e8]" />
                </div>
                <div className="h-3 w-[110px] animate-pulse rounded-full bg-[#e8e8e8]" />
              </div>
            ))}
          </div>

          {Array.from({ length: 4 }).map((_, index) => (
            <section
              key={index}
              className="border-t border-[#eeeeee] px-[14px] py-[14px]"
            >
              <div className="h-3 w-[88px] animate-pulse rounded-full bg-[#e7e7e7]" />
              <div className="mt-3 h-3 w-[130px] animate-pulse rounded-full bg-[#ececec]" />
            </section>
          ))}
        </aside>
      </main>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-full min-h-[620px] items-center justify-center bg-[#FAFAFA] p-6">
        <div className="max-w-[420px] text-center">
          <CircleUserRound className="mx-auto h-7 w-7 text-[#a0a0a0]" />
          <h1 className="mt-3 text-[16px] font-medium text-[#303030]">
            Watchlist unavailable
          </h1>
          <p className="mt-1 text-[13px] leading-5 text-[#777777]">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => router.push("/watchlists")}
            className="mt-4 h-[30px] rounded-[7px] border border-[#dedede] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5]"
          >
            Back to Watchlists
          </button>
        </div>
      </div>
    );
  }

  const renderMainContent = () => {
    if (activeTab === "overview") {
      return (
        <div className="flex flex-col gap-[18px] px-[6px]">
          {relationship.nextStep &&
          !suggestionDismissed &&
          !suggestedTaskAlreadyExists ? (
            <section className="group/suggested relative overflow-visible rounded-[8px] border-[0.5px] border-[#dedede] bg-[#f7f7f7]">
              <div className="flex h-[39px] items-center justify-between px-[13px]">
                <span className="text-[12px] font-[425] text-[#777777]">
                  Suggested tasks
                </span>

                <div className="invisible flex items-center gap-1 group-hover/suggested:visible">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTaskExplanation(false);
                      setSuggestionDismissed(true);
                    }}
                    className="h-6 rounded-[6px] px-2 text-[11px] text-[#777777] hover:bg-black/[0.04]"
                  >
                    Dismiss all
                  </button>

                  <button
                    type="button"
                    onClick={() => void acceptSuggestedTask()}
                    className="h-6 rounded-[6px] px-2 text-[11px] text-[#777777] hover:bg-black/[0.04]"
                  >
                    Accept all
                  </button>
                </div>
              </div>

              <div
                ref={suggestedTaskRowRef}
                className="group/task relative"
                onMouseEnter={openTaskExplanation}
                onMouseLeave={scheduleTaskExplanationClose}
              >
                <div className="flex h-[40px] w-full items-center rounded-b-[8px] px-[7px] hover:bg-black/[0.025]">
                  <button
                    type="button"
                    onFocus={openTaskExplanation}
                    onBlur={scheduleTaskExplanationClose}
                    onClick={() => setActiveTab("tasks")}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[#8a8a8a]">
                      <CheckSquare
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.55}
                      />
                    </span>

                    <span className="min-w-0 flex-1 truncate text-[13px] font-[425] text-[#363636]">
                      {relationship.nextStep}
                    </span>
                  </button>

                  <div className="invisible flex shrink-0 items-center gap-1 group-hover/task:visible">
                    <button
                      type="button"
                      aria-label="Dismiss suggested task"
                      onClick={() => {
                        setShowTaskExplanation(false);
                        setSuggestionDismissed(true);
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8a8a8a] hover:bg-black/[0.045]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>

                    <button
                      type="button"
                      aria-label="Accept suggested task"
                      onClick={() => void acceptSuggestedTask()}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8a8a8a] hover:bg-black/[0.045]"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.7} />
                    </button>
                  </div>
                </div>

                {showTaskExplanation && typeof document !== "undefined"
                  ? createPortal(
                      <div
                        role="dialog"
                        aria-label="Suggested task details"
                        onMouseEnter={cancelTaskExplanationClose}
                        onMouseLeave={scheduleTaskExplanationClose}
                        className="fixed z-[9999] w-[390px] overflow-hidden rounded-[11px] border border-black/[0.09] bg-white shadow-[0_16px_46px_rgba(0,0,0,0.18)]"
                        style={{
                          top: taskExplanationPosition.top,
                          left: taskExplanationPosition.left,
                        }}
                      >
                        <div className="px-[18px] pb-[16px] pt-[16px]">
                          <div className="text-[13px] font-medium text-[#4a4a4a]">
                            Why this was suggested
                          </div>
                          <p className="mt-[9px] text-[13px] leading-[20px] text-[#4f4f4f]">
                            {suggestionReason}
                          </p>
                        </div>

                        <div className="border-t border-[#ececec] px-[18px] py-[12px]">
                          <div className="flex min-h-[36px] items-center gap-[10px]">
                            <span className="flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border border-[#cfcfcf] text-transparent">
                              <Check className="h-2.5 w-2.5" />
                            </span>
                            <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#404040]">
                              {relationship.nextStep}
                            </span>
                          </div>
                        </div>

                        <div className="border-t border-[#ececec] px-[18px] py-[11px]">
                          <SuggestionInfoRow
                            icon={<CircleUserRound className="h-3.5 w-3.5" />}
                            label="Related record"
                          >
                            <span className="inline-flex min-w-0 items-center gap-[8px]">
                              <PersonAvatar relationship={relationship} size={16} />
                              <span className="truncate">
                                {relationship.displayName || `u/${relationship.redditUsername}`}
                              </span>
                            </span>
                          </SuggestionInfoRow>
                          <SuggestionInfoRow
                            icon={<CalendarDays className="h-3.5 w-3.5" />}
                            label="Due date"
                          >
                            {formatDateOnly(suggestedDueDateMs)}
                          </SuggestionInfoRow>
                          <SuggestionInfoRow
                            icon={<MessageCircle className="h-3.5 w-3.5" />}
                            label="Source"
                          >
                            Latest Watchlist activity
                          </SuggestionInfoRow>
                          <SuggestionInfoRow
                            icon={<Sparkles className="h-3.5 w-3.5" />}
                            label="Date suggested"
                          >
                            {formatDateOnly(suggestedDateMs)}
                          </SuggestionInfoRow>
                        </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>
            </section>
          ) : null}

          <section>
            <SectionHeader
              title="Watchlist summary"
              action={
                <button
                  type="button"
                  onClick={() => void refreshWatchlist()}
                  disabled={refreshingWatchlist}
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030] disabled:opacity-50"
                >
                  {refreshingWatchlist ? (
                    <LoaderCircle className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  {refreshingWatchlist ? "Refreshing" : "Refresh"}
                </button>
              }
            />
            <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
              {summary}
            </p>
            {relationship.lastSyncError ? (
              <div className="mt-3 rounded-[7px] border border-[#ead6d6] bg-[#fff8f8] px-3 py-2 text-[12px] leading-5 text-[#a05252]">
                {relationship.lastSyncError}
              </div>
            ) : null}
          </section>

          <section>
            <SectionHeader title="Latest Reddit activity" />
            {latestWatchlistActivity ? (
              <WatchlistActivityFeed
                activities={[latestWatchlistActivity]}
                emptyText="No Reddit activity has been captured yet."
              />
            ) : (
              <EmptyRow>No Reddit activity has been captured yet.</EmptyRow>
            )}
          </section>

          <section>
            <SectionHeader title="What Bantico found" />
            <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
              {latestRelevantActivity
                ? latestRelevantActivity.relevanceReason ||
                  `${latestRelevantActivity.title} was marked as a relevant match.`
                : watchlistActivities.some(
                      (activity) => activity.analysisStatus === "pending",
                    )
                  ? "Bantico captured the Reddit activity. Product-match analysis is still pending."
                  : "No activity has been marked as a relevant match yet."}
            </p>
          </section>

          <section>
            <SectionHeader title="Suggested approach" />
            <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
              {latestRelevantActivity?.suggestedAction ||
                relationship.nextStep ||
                "Continue monitoring this person for new Reddit activity."}
            </p>
          </section>

          <section>
            <SectionHeader title="Active subreddits" />
            {relationship.activeSubreddits.length ? (
              <div className="flex flex-wrap gap-1.5">
                {relationship.activeSubreddits.map((subreddit) => (
                  <span
                    key={subreddit}
                    className="inline-flex h-[20px] items-center rounded-[5px] bg-[#E2F2FB] px-[7px] text-[11px] font-[500] leading-none text-[#1768AE]"
                  >
                    r/{subreddit.replace(/^r\//i, "")}
                  </span>
                ))}
              </div>
            ) : (
              <EmptyRow>No active subreddits captured yet.</EmptyRow>
            )}
          </section>

          <section>
            <SectionHeader
              title="Open tasks"
              action={
                <button
                  type="button"
                  onClick={() => setActiveTab("tasks")}
                  className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                >
                  See all
                </button>
              }
            />
            {openTasks.length ? (
              <div className="-mx-[6px]">
                {openTasks.slice(0, 3).map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => void toggleTask(task)}
                    className="flex h-9 w-full items-center gap-2 rounded-[6px] px-[6px] text-left hover:bg-black/[0.025]"
                  >
                    <span className="h-[14px] w-[14px] rounded-[4px] border border-[#cfcfcf]" />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[#505050]">
                      {task.title}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyRow>No open tasks</EmptyRow>
            )}
          </section>

          <section>
            <SectionHeader title="Recent activity" />
            <WatchlistActivityFeed
              activities={watchlistActivities.slice(0, 3)}
              emptyText="No Reddit activity has been captured yet."
            />
          </section>
        </div>
      );
    }

    if (activeTab === "activity") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="All activity" />
          <WatchlistActivityFeed
            activities={watchlistActivities}
            emptyText="No Reddit activity has been captured yet."
          />
        </div>
      );
    }

    if (activeTab === "matches") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Relevant matches" />
          <WatchlistActivityFeed
            activities={relevantActivities}
            emptyText="No relevant product matches have been found yet."
          />
        </div>
      );
    }

    if (activeTab === "posts") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Posts" />
          <WatchlistActivityFeed
            activities={postActivities}
            emptyText="No Reddit posts have been captured yet."
          />
        </div>
      );
    }

    if (activeTab === "comments") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Comments" />
          <WatchlistActivityFeed
            activities={commentActivities}
            emptyText="No Reddit comments have been captured yet."
          />
        </div>
      );
    }

    if (activeTab === "tasks") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Tasks" />
          <div className="mb-4 flex gap-2">
            <input
              value={taskDraft}
              onChange={(event) => setTaskDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createTask();
              }}
              placeholder="Create a task..."
              className="h-9 min-w-0 flex-1 rounded-[8px] border border-[#dddddd] bg-white px-3 text-[13px] outline-none focus:border-[#a9bfff] focus:ring-2 focus:ring-[#4a8cff12]"
            />
            <button
              type="button"
              disabled={!taskDraft.trim()}
              onClick={() => void createTask()}
              className="h-9 rounded-[8px] border border-[#dddddd] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5] disabled:opacity-50"
            >
              Add task
            </button>
          </div>

          <div className="divide-y divide-[#eeeeee] rounded-[9px] border border-[#e8e8e8] bg-white">
            {tasks.length ? (
              tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => void toggleTask(task)}
                  className="flex min-h-[46px] w-full items-center gap-3 px-3 text-left hover:bg-[#f8f8f8]"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 items-center justify-center rounded-[4px] border",
                      task.completed
                        ? "border-[#777777] bg-[#777777] text-white"
                        : "border-[#cfcfcf] bg-white text-transparent",
                    )}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[13px]",
                      task.completed
                        ? "text-[#999999] line-through"
                        : "text-[#404040]",
                    )}
                  >
                    {task.title}
                  </span>
                  <span className="text-[11px] text-[#999999]">
                    {formatRelativeTime(task.createdAtMs)}
                  </span>
                </button>
              ))
            ) : (
              <EmptyRow>No tasks yet</EmptyRow>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="px-[6px]">
        <SectionHeader title="Notes" />
        <div className="mb-4 overflow-hidden rounded-[9px] border border-[#dddddd] bg-white focus-within:border-[#a9bfff] focus-within:ring-2 focus-within:ring-[#4a8cff12]">
          <textarea
            value={noteDraft}
            onChange={(event) => setNoteDraft(event.target.value)}
            rows={4}
            placeholder="Write a note..."
            className="w-full resize-none px-3 py-3 text-[13px] leading-5 outline-none"
          />
          <div className="flex h-10 items-center justify-end border-t border-[#eeeeee] px-2">
            <button
              type="button"
              disabled={!noteDraft.trim()}
              onClick={() => void createNote()}
              className="h-7 rounded-[7px] border border-[#dddddd] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5] disabled:opacity-50"
            >
              Add note
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {notes.length ? (
            notes.map((note) => (
              <div
                key={note.id}
                className="group rounded-[9px] border border-[#e8e8e8] bg-white p-3"
              >
                <div className="flex items-start gap-3">
                  <p className="min-w-0 flex-1 whitespace-pre-wrap text-[13px] leading-5 text-[#444444]">
                    {note.body}
                  </p>
                  <button
                    type="button"
                    onClick={() => void deleteNote(note.id)}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#999999] opacity-0 hover:bg-black/[0.04] group-hover:opacity-100"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="mt-2 text-[11px] text-[#999999]">
                  {formatLongDate(note.createdAtMs)}
                </div>
              </div>
            ))
          ) : (
            <EmptyRow>No notes yet</EmptyRow>
          )}
        </div>
      </div>
    );
  };

  return (
    <main
      className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <section className="flex min-w-0 flex-1 flex-col border-r border-[#e8e8e8] bg-[#FAFAFA]">
        <header className="flex h-[44px] shrink-0 items-center justify-between bg-[#FAFAFA] px-[10px] xl:px-[14px]">
          <div className="flex min-w-0 flex-1 items-center gap-[6px]">
            <button
              type="button"
              onClick={() => router.back()}
              className="flex h-6 min-w-0 items-center gap-1.5 rounded-[6px] px-[2px] text-[12px] font-medium text-[#505050] hover:bg-black/[0.035]"
            >
              <PersonAvatar relationship={relationship} size={14} />
              <span className="max-w-[170px] truncate">
                {relationship.displayName}
              </span>
            </button>

            <button
              type="button"
              aria-label="Relationship actions"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            <nav className="ml-1 hidden min-w-0 flex-1 items-center gap-[5px] overflow-hidden sm:flex">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                const label = tab.label;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] border px-[7px] text-[12px] font-medium transition-colors",
                      active
                        ? "border-[#d9d9d9] bg-[#eeeeee] text-[#303030]"
                        : "border-transparent text-[#777777] hover:bg-black/[0.035] hover:text-[#404040]",
                    )}
                  >
                    {tab.icon}
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-[6px] bg-[#FAFAFA]">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(
                  window.location.href,
                );

                if (userId) {
                  identifyMixpanelUser(
                    userId,
                  );

                  trackMixpanel(
                    "Watchlist Link Copied",
                    {
                      source:
                        "watchlist_detail",
                      platform:
                        "reddit",
                    },
                  );
                }
              }}
              aria-label="Copy page link"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#666666] hover:bg-black/[0.035]"
            >
              <Link2 className="h-4 w-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowCreateMenu((current) => !current)}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#d8d8d8] bg-white px-[7px] text-[12px] font-medium text-[#404040] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#f5f5f5]"
              >
                <Plus className="h-3.5 w-3.5" />
                Create
              </button>

              {showCreateMenu ? (
                <div className="absolute right-0 top-[30px] z-50 w-[180px] rounded-[9px] border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("tasks");
                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    Create task
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("notes");
                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Add note
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col px-[18px] pb-[130px] pt-[36px]">
            <div className="mb-[18px] flex items-start gap-4 px-[6px]">
              <PersonAvatar relationship={relationship} size={48} />
              <div className="min-w-0 flex-1 pt-[4px]">
                <h1 className="truncate text-[24px] font-medium leading-[31px] tracking-[-0.0125em] text-[#242424]">
                  {relationship.displayName || `u/${relationship.redditUsername}`}
                </h1>
                <div className="mt-0.5 text-[12px] text-[#888888]">
                  Watching since {formatDateOnly(relationship.watchingSinceMs)} · Last active {formatRelativeTime(relationship.lastActiveAtMs)}
                </div>
              </div>
            </div>

            {renderMainContent()}
          </div>

          <div className="sticky bottom-0 z-20 mx-auto w-full max-w-[732px] bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-[12px] pb-[8px] pt-6">
            <div className="rounded-[10px] border-[0.5px] border-[#dedede] bg-white p-[7px] shadow-[0_2px_10px_rgba(0,0,0,0.05)]">
              <div className="mb-1.5 flex items-center justify-between gap-3 px-1">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#777777]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#8172f4]" />
                  <span className="truncate">
                    Reply to u/{relationship.redditUsername}
                  </span>
                </div>

                {replyPosted ? (
                  <span className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[5px] bg-[#DDF7E7] px-[7px] text-[11px] font-[500] leading-none text-[#18783A]">
                    <Check className="h-3 w-3" />
                    Posted
                  </span>
                ) : replyLoading ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[#777777]">
                    <LoaderCircle className="h-3 w-3 animate-spin text-[#8172f4]" />
                    Generating reply…
                  </span>
                ) : replyTyping ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[#777777]">
                    <Sparkles className="h-3 w-3 text-[#8172f4]" />
                    Writing draft…
                  </span>
                ) : replyDraftId ? (
                  <span className="shrink-0 text-[10px] text-[#aaaaaa]">
                    AI draft
                  </span>
                ) : null}
              </div>

              <div className="relative min-h-[84px]">
                <textarea
                  ref={replyInputRef}
                  value={replyDraft}
                  onChange={(event) => {
                    setReplyDraft(event.target.value);
                    setReplyCopied(false);
                  }}
                  rows={4}
                  readOnly={replyLoading || replyTyping || replyPosting || replyPosted}
                  aria-busy={replyLoading || replyTyping || replyPosting}
                  placeholder={
                    replyError
                      ? "Bantico could not create a reply yet."
                      : "Write a reply to the latest Reddit activity…"
                  }
                  className={cn(
                    "min-h-[84px] w-full resize-none bg-transparent px-1 text-[14px] leading-[21px] text-[#333333] outline-none placeholder:text-[#a7a7a7]",
                    replyLoading && "opacity-0",
                  )}
                />

                {replyLoading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 flex flex-col justify-center gap-2 px-1"
                  >
                    <div className="flex items-center gap-2 text-[12px] text-[#777777]">
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#8172f4]" />
                      <span>Bantico is reviewing the post and writing a helpful reply…</span>
                    </div>
                    <div className="space-y-2 pt-1" aria-hidden="true">
                      <div className="h-2.5 w-[94%] animate-pulse rounded-full bg-[#eeeeee]" />
                      <div className="h-2.5 w-[86%] animate-pulse rounded-full bg-[#eeeeee]" />
                      <div className="h-2.5 w-[68%] animate-pulse rounded-full bg-[#eeeeee]" />
                    </div>
                  </div>
                ) : null}
              </div>

              {replyError || replyPostError ? (
                <div className="mb-1 flex items-center justify-between gap-3 px-1 text-[11px] leading-4 text-[#b45454]">
                  <span>{replyPostError || replyError}</span>
                  {replyError && !replyPosting && !replyPosted ? (
                    <button
                      type="button"
                      onClick={() =>
                        void generateOpportunityReply(
                          true,
                          "retry",
                        )
                      }
                      disabled={!replySourceTitle}
                      className="shrink-0 rounded-[6px] px-2 py-1 font-medium text-[#6f60df] hover:bg-[#f2f0ff] disabled:opacity-40"
                    >
                      Try again
                    </button>
                  ) : null}
                </div>
              ) : null}

              <div className="flex min-h-8 items-center justify-between gap-3">
                <div className="min-w-0 px-1 text-[10px] leading-4 text-[#999999]">
                  {replyPosted
                    ? postedCommentId
                      ? `Posted to Reddit · ${postedCommentId}`
                      : "Comment posted to Reddit."
                    : replyPosting
                      ? "Posting this comment to Reddit…"
                      : replyLoading
                        ? "This can take a few seconds while Bantico checks the opportunity context."
                        : replyTyping
                          ? "Bantico is adding the draft to the composer."
                          : "Use the latest Watchlist activity as context for your reply."}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {replyLoading && replyCanCancel ? (
                    <button
                      type="button"
                      onClick={cancelReplyGeneration}
                      className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium text-[#777777] hover:bg-black/[0.04]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() =>
                      void generateOpportunityReply(
                        true,
                        "composer",
                      )
                    }
                    disabled={
                      replyLoading ||
                      replyTyping ||
                      replyPosting ||
                      replyPosted ||
                      !replySourceTitle
                    }
                    aria-label="Regenerate Reddit reply"
                    title="Regenerate reply"
                    className="flex h-7 w-7 items-center justify-center rounded-[7px] text-[#777777] hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-40"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyReplyDraft()}
                    disabled={
                      !replyDraft.trim() ||
                      replyLoading ||
                      replyTyping ||
                      replyPosting
                    }
                    className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[#dddddd] bg-white px-2 text-[11px] font-medium text-[#555555] hover:bg-[#f6f6f6] disabled:cursor-default disabled:opacity-40"
                  >
                    {replyCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {replyCopied ? "Copied" : "Copy"}
                  </button>

                  <button
                    type="button"
                    onClick={openOpportunityOnReddit}
                    disabled={!relationship.latestEvidenceUrl}
                    aria-label="Open the original post on Reddit"
                    title="Open on Reddit"
                    className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-[#dddddd] bg-white text-[#666666] hover:bg-[#f6f6f6] disabled:cursor-default disabled:opacity-40"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void postReplyDraft()}
                    disabled={
                      !replyDraft.trim() ||
                      replyLoading ||
                      replyTyping ||
                      replyPosting ||
                      replyPosted ||
                      !resolvedTrackedSearchId ||
                      !opportunityResultId
                    }
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[11px] font-medium transition-colors disabled:cursor-default",
                      replyPosted
                        ? "border border-[#cfe8d5] bg-[#edf8ef] text-[#3f7d4c]"
                        : "bg-[#8172f4] text-white hover:bg-[#7566ea] disabled:bg-[#e9e7f7]",
                    )}
                  >
                    {replyPosting ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : replyPosted ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {replyPosting
                      ? "Posting…"
                      : replyPosted
                        ? "Posted"
                        : "Send comment"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className="flex w-[360px] shrink-0 flex-col bg-[#FAFAFA]">
        <div className="flex h-[44px] shrink-0 items-center justify-between px-[14px]">
          <span className="text-[13px] font-medium text-[#404040]">
            Watchlist details
          </span>
          <button
            type="button"
            aria-label="Watchlist actions"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          <div className="py-[9px]">
            <DetailRow icon={<UserRound className="h-3.5 w-3.5" />} label="Person">
              <div className="px-[6px] text-[12px] text-[#303030]">
                u/{relationship.redditUsername}
              </div>
            </DetailRow>

            <DetailRow icon={<Zap className="h-3.5 w-3.5" />} label="Status">
              <div className="px-[6px] text-[12px] capitalize text-[#303030]">
                {relationship.watchlistStatus === "active"
                  ? "Watching"
                  : relationship.watchlistStatus || "Watching"}
              </div>
            </DetailRow>

            <DetailRow icon={<Link2 className="h-3.5 w-3.5" />} label="Added from">
              {relationship.originTrackedSearchUrl ? (
                <a
                  href={relationship.originTrackedSearchUrl}
                  className="flex min-h-[28px] min-w-0 items-center gap-1 rounded-[6px] px-[6px] text-[12px] text-[#4b70a5] hover:bg-black/[0.035]"
                  title={relationship.addedFrom}
                >
                  <span className="min-w-0 flex-1 truncate">
                    {relationship.addedFrom}
                  </span>
                  <ExternalLink className="h-3 w-3 shrink-0" />
                </a>
              ) : (
                <div
                  className="truncate px-[6px] text-[12px] text-[#303030]"
                  title={relationship.addedFrom}
                >
                  {relationship.addedFrom}
                </div>
              )}
            </DetailRow>

            <DetailRow icon={<Activity className="h-3.5 w-3.5" />} label="New activity">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {resolvedNewActivityCount}
              </div>
            </DetailRow>

            <DetailRow icon={<FileText className="h-3.5 w-3.5" />} label="Posts since added">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {resolvedPostsSinceAdded}
              </div>
            </DetailRow>

            <DetailRow icon={<MessageCircle className="h-3.5 w-3.5" />} label="Comments since added">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {resolvedCommentsSinceAdded}
              </div>
            </DetailRow>

            <DetailRow icon={<Sparkles className="h-3.5 w-3.5" />} label="Relevant matches">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {resolvedRelevantMatchCount}
              </div>
            </DetailRow>

            <DetailRow icon={<CalendarDays className="h-3.5 w-3.5" />} label="Watching since">
              <div className="px-[6px] text-[12px] text-[#505050]">
                {formatDateOnly(relationship.watchingSinceMs)}
              </div>
            </DetailRow>

            <DetailRow icon={<Activity className="h-3.5 w-3.5" />} label="Last active">
              <div className="px-[6px] text-[12px] text-[#505050]">
                {formatRelativeTime(relationship.lastActiveAtMs)}
              </div>
            </DetailRow>

            <DetailRow icon={<RefreshCw className="h-3.5 w-3.5" />} label="Last synced">
              <div className="px-[6px] text-[12px] text-[#505050]">
                {formatRelativeTime(relationship.lastSyncedAtMs)}
              </div>
            </DetailRow>

            <DetailRow icon={<ExternalLink className="h-3.5 w-3.5" />} label="Reddit">
              <a
                href={relationship.profileUrl}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[28px] items-center gap-1 rounded-[6px] px-[6px] text-[12px] text-[#4b70a5] hover:bg-black/[0.035]"
              >
                <span className="min-w-0 flex-1 truncate">Open profile</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </DetailRow>
          </div>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">
                Latest activity
              </span>
              <MessageCircle className="h-3.5 w-3.5 text-[#888888]" />
            </div>
            <div className="px-[14px]">
              {latestWatchlistActivity ? (
                <a
                  href={latestWatchlistActivity.url || relationship.profileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="block rounded-[6px] px-1 py-1 text-[12px] leading-[18px] text-[#555555] hover:bg-black/[0.025]"
                >
                  <span className="line-clamp-3">
                    {latestWatchlistActivity.title}
                  </span>
                  <span className="mt-1 block text-[11px] text-[#999999]">
                    {formatRelativeTime(latestWatchlistActivity.createdAtMs)}
                  </span>
                </a>
              ) : (
                <div className="text-[12px] leading-5 text-[#aaaaaa]">
                  No Reddit activity has been captured yet.
                </div>
              )}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">
                Sync details
              </span>
              <RefreshCw className="h-3.5 w-3.5 text-[#888888]" />
            </div>
            <DetailRow icon={<Zap className="h-3.5 w-3.5" />} label="Sync status">
              <div className="px-[6px] text-[12px] capitalize text-[#303030]">
                {relationship.lastSyncStatus || "Waiting"}
              </div>
            </DetailRow>
            <div className="px-[14px] pt-1 text-[12px] leading-5 text-[#777777]">
              {relationship.lastSyncError ||
                relationship.lastSyncMessage ||
                "The Watchlist syncs automatically every two minutes."}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 px-[14px] text-[13px] font-medium text-[#404040]">
              Active subreddits
            </div>
            <div className="px-[14px]">
              {relationship.activeSubreddits.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {relationship.activeSubreddits.map((subreddit) => (
                    <span
                      key={subreddit}
                      className="inline-flex h-[20px] items-center rounded-[5px] bg-[#E2F2FB] px-[7px] text-[11px] font-[500] leading-none text-[#1768AE]"
                    >
                      r/{subreddit.replace(/^r\//i, "")}
                    </span>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[#aaaaaa]">
                  No subreddits captured yet.
                </div>
              )}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">
                Relationship
              </span>
            </div>
            <div className="px-[14px] text-[12px] text-[#777777]">
              {isRelationship
                ? "This person is also saved in All relationships."
                : "This person is only in the Watchlist."}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">
                Tasks
              </span>
              <button
                type="button"
                onClick={() => setActiveTab("tasks")}
                className="text-[11px] text-[#777777] hover:text-[#303030]"
              >
                See all
              </button>
            </div>
            <div className="px-[14px]">
              {openTasks[0] ? (
                <button
                  type="button"
                  onClick={() => void toggleTask(openTasks[0])}
                  className="flex min-h-8 w-full items-center gap-2 rounded-[6px] px-1 text-left hover:bg-black/[0.025]"
                >
                  <span className="h-3.5 w-3.5 rounded-[4px] border border-[#cccccc]" />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[#505050]">
                    {openTasks[0].title}
                  </span>
                </button>
              ) : (
                <span className="text-[12px] text-[#aaaaaa]">No tasks</span>
              )}
            </div>
          </section>
        </div>
      </aside>

      {analysisNotice ? (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-[10000] max-w-[350px] rounded-[9px] border border-black/[0.09] bg-[#303030] px-3.5 py-2.5 text-[12px] leading-[18px] text-white shadow-[0_12px_34px_rgba(0,0,0,0.2)]"
        >
          {analysisNotice}
        </div>
      ) : null}
    </main>
  );
}