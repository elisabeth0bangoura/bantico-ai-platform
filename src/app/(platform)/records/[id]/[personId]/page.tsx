// records/[id]/[personId]/page.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { getFunctions, httpsCallable } from "firebase/functions";
import {
  addDoc,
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
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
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

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";
const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

function cleanStoredId(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function persistWorkspaceIds(
  ids: BanticoWorkspaceContext,
) {
  if (typeof window === "undefined") {
    return;
  }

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
    // Browser storage must never block relationship details.
  }
}

function readStoredWorkspaceIds():
  BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params =
      new URLSearchParams(
        window.location.search,
      );

    organisationId =
      params.get("organisationId")?.trim() ||
      params.get("organizationId")?.trim() ||
      window.sessionStorage
        .getItem(
          ORGANISATION_ID_KEY,
        )
        ?.trim() ||
      window.localStorage
        .getItem(
          "banticoOrganisationId",
        )
        ?.trim() ||
      window.localStorage
        .getItem(
          "organisationId",
        )
        ?.trim() ||
      "";

    workspaceId =
      params.get("workspaceId")?.trim() ||
      params.get("workSpaceId")?.trim() ||
      window.sessionStorage
        .getItem(
          WORKSPACE_ID_KEY,
        )
        ?.trim() ||
      window.localStorage
        .getItem(
          "bantico:selectedWorkspaceId",
        )
        ?.trim() ||
      window.localStorage
        .getItem(
          "workspaceId",
        )
        ?.trim() ||
      "";

    if (
      !organisationId ||
      !workspaceId
    ) {
      const rawDraft =
        window.sessionStorage.getItem(
          SIGNUP_STORAGE_KEY,
        );

      if (rawDraft) {
        const draft =
          JSON.parse(
            rawDraft,
          ) as {
            organisationId?: unknown;
            organizationId?: unknown;
            workspaceId?: unknown;
            workSpaceId?: unknown;
          };

        organisationId =
          organisationId ||
          cleanStoredId(
            draft.organisationId,
          ) ||
          cleanStoredId(
            draft.organizationId,
          );

        workspaceId =
          workspaceId ||
          cleanStoredId(
            draft.workspaceId,
          ) ||
          cleanStoredId(
            draft.workSpaceId,
          );
      }
    }
  } catch {
    // Ignore malformed/unavailable browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveBanticoWorkspaceContext(
  currentUser: User,
): Promise<BanticoWorkspaceContext> {
  const uid = currentUser.uid;
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const workspaceSnapshot =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

    if (
      workspaceSnapshot.exists()
    ) {
      persistWorkspaceIds(
        stored,
      );

      return stored;
    }
  }

  const organisations =
    await getDocs(
      query(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          uid,
        ),
        limit(5),
      ),
    );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem(
            "workspaceId",
          ) ||
          ""
        ).trim()
      : "";

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data() as
        Record<string, unknown>;

    const currentWorkspaceId =
      cleanStoredId(
        organisationData
          .currentWorkspaceId,
      );

    for (
      const workspaceId
      of Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      )
    ) {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

      if (
        workspaceSnapshot.exists()
      ) {
        const ids = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(ids);
        return ids;
      }
    }

    const workspaces =
      await getDocs(
        query(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            uid,
          ),
          limit(5),
        ),
      );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceIds(ids);
      return ids;
    }
  }

  const people =
    await getDocs(
      query(
        collectionGroup(
          db,
          "People",
        ),
        where(
          "uid",
          "==",
          uid,
        ),
        limit(10),
      ),
    );

  for (
    const personDocument
    of people.docs
  ) {
    const data =
      personDocument.data() as
        Record<string, unknown>;

    const status =
      cleanStoredId(
        data.status,
      ).toLowerCase();

    if (
      status === "disabled" ||
      status === "inactive"
    ) {
      continue;
    }

    const organisationId =
      cleanStoredId(
        data.organisationId,
      ) ||
      cleanStoredId(
        data.organizationId,
      );

    const workspaceId =
      cleanStoredId(
        data.workspaceId,
      ) ||
      cleanStoredId(
        data.workSpaceId,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      continue;
    }

    const ids = {
      organisationId,
      workspaceId,
    };

    persistWorkspaceIds(ids);
    return ids;
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

function getWorkspaceDocumentRef(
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
  | "messages"
  | "tasks"
  | "notes"
  | "files";

type RelationshipRecord = {
  id: string;
  redditUsername: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  whoTheyAre: string;
  relationshipSummary: string;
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
};

type AnalyzeRedditRelationshipResponse = {
  success: boolean;
  cached?: boolean;
  relationshipId: string;
  redditUsername: string;
  redditChatId: string;
  messageCount: number;
  email?: string | null;
  contactDetails?: {
    fullName?: string | null;
    email?: string | null;
    phone?: string | null;
    company?: string | null;
    website?: string | null;
    role?: string | null;
    location?: string | null;
  };
  analysis?: {
    whoTheyAre?: string;
    relationshipSummary?: string;
    relationshipStage?: string;
    nextStep?: string;
    tags?: unknown;
    contactDetails?: {
      fullName?: string | null;
      email?: string | null;
      phone?: string | null;
      company?: string | null;
      website?: string | null;
      role?: string | null;
      location?: string | null;
    };
  };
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

const EMPTY_RELATIONSHIP: RelationshipRecord = {
  id: "",
  redditUsername: "Reddit user",
  displayName: "Reddit user",
  avatarUrl: "",
  bio: "",
  whoTheyAre: "Not identified yet",
  relationshipSummary: "",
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
};

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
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

function extractEmailAddress(value: string) {
  return (
    value.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0] ||
    ""
  )
    .replace(/[),.;:!?]+$/, "")
    .trim();
}

function extractPhoneNumber(value: string) {
  const candidates =
    value.match(/(?:\+?\d[\d\s().-]{6,}\d)/g) || [];

  for (const candidate of candidates) {
    const digits = candidate.replace(/\D/g, "");
    if (digits.length >= 7 && digits.length <= 15) {
      return candidate.replace(/[),.;:!?]+$/, "").trim();
    }
  }

  return "";
}

function cleanExplicitContactValue(value: string, maxLength = 160) {
  return value
    .replace(/^[\s"'`:-]+/, "")
    .replace(/[\s"'`]+$/, "")
    .replace(/[.!?]+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function extractExplicitValue(
  value: string,
  patterns: RegExp[],
  maxLength = 160,
) {
  for (const pattern of patterns) {
    const match = value.match(pattern);
    const extracted = cleanExplicitContactValue(match?.[1] || "", maxLength);
    if (extracted) return extracted;
  }

  return "";
}

function extractWebsite(value: string) {
  const explicitlyLabeled = extractExplicitValue(
    value,
    [
      /(?:my\s+)?website\s*(?:is|:)\s*(https?:\/\/[^\s,;]+|www\.[^\s,;]+|[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s,;]*)/i,
      /(?:my\s+)?site\s*(?:is|:)\s*(https?:\/\/[^\s,;]+|www\.[^\s,;]+|[a-z0-9-]+(?:\.[a-z0-9-]+)+[^\s,;]*)/i,
    ],
    300,
  );

  if (!explicitlyLabeled) return "";

  const cleaned = explicitlyLabeled.replace(/[),.;:!?]+$/, "");
  return /^https?:\/\//i.test(cleaned)
    ? cleaned
    : `https://${cleaned}`;
}

function extractFullName(value: string) {
  return extractExplicitValue(
    value,
    [
      /(?:my\s+name\s+is|my\s+name's|i\s+am\s+called|i'm\s+called)\s+([^\n,;.!?]{2,100})/i,
      /(?:^|\n)\s*name\s*:\s*([^\n,;.!?]{2,100})/i,
    ],
    100,
  );
}

function extractCompany(value: string) {
  return extractExplicitValue(
    value,
    [
      /(?:my\s+company\s+is|company\s*:)\s*([^\n,;.!?]{2,160})/i,
      /(?:i\s+work\s+(?:at|for)|i'm\s+with|i\s+am\s+with)\s+([^\n,;.!?]{2,160})/i,
      /(?:i'm|i\s+am)\s+(?:the\s+)?(?:founder|co-founder|owner|ceo)\s+(?:of|at)\s+([^\n,;.!?]{2,160})/i,
    ],
    160,
  );
}

function extractRole(value: string) {
  return extractExplicitValue(
    value,
    [
      /(?:my\s+role\s+is|role\s*:|job\s+title\s*(?:is|:))\s*([^\n,;.!?]{2,120})/i,
      /(?:i\s+work\s+as)\s+(?:an?\s+)?([^\n,;.!?]{2,120})/i,
      /(?:i'm|i\s+am)\s+(?:an?\s+)?(founder|co-founder|owner|ceo|cto|developer|designer|marketer|consultant|freelancer|engineer|manager)(?:\b|\s)/i,
    ],
    120,
  );
}

function extractLocation(value: string) {
  return extractExplicitValue(
    value,
    [
      /(?:i'm|i\s+am)\s+based\s+in\s+([^\n,;.!?]{2,120})/i,
      /(?:i\s+live\s+in|my\s+location\s+is|location\s*:)\s+([^\n,;.!?]{2,120})/i,
    ],
    120,
  );
}

function extractContactDetailsFromTimeline(items: TimelineItem[]) {
  // Use every non-outgoing Reddit message. Some older synced messages do not
  // have a clean direction value, so requiring direction === "incoming" can
  // silently skip valid contact information.
  const candidateMessages = [...items]
    .filter(
      (item) =>
        item.kind === "message" &&
        item.direction !== "outgoing" &&
        Boolean(item.body.trim()),
    )
    .sort((first, second) => second.timestampMs - first.timestampMs);

  const details = {
    fullName: "",
    email: "",
    phone: "",
    company: "",
    website: "",
    role: "",
    location: "",
  };

  for (const item of candidateMessages) {
    if (!details.fullName) details.fullName = extractFullName(item.body);
    if (!details.email) details.email = extractEmailAddress(item.body);
    if (!details.phone) details.phone = extractPhoneNumber(item.body);
    if (!details.company) details.company = extractCompany(item.body);
    if (!details.website) details.website = extractWebsite(item.body);
    if (!details.role) details.role = extractRole(item.body);
    if (!details.location) details.location = extractLocation(item.body);

    if (Object.values(details).every(Boolean)) break;
  }

  return details;
}

function getAnalyzedContactDetails(
  response: AnalyzeRedditRelationshipResponse,
) {
  return {
    fullName:
      readString(response.contactDetails?.fullName) ||
      readString(response.analysis?.contactDetails?.fullName),
    email:
      readString(response.email) ||
      readString(response.contactDetails?.email) ||
      readString(response.analysis?.contactDetails?.email),
    phone:
      readString(response.contactDetails?.phone) ||
      readString(response.analysis?.contactDetails?.phone),
    company:
      readString(response.contactDetails?.company) ||
      readString(response.analysis?.contactDetails?.company),
    website:
      readString(response.contactDetails?.website) ||
      readString(response.analysis?.contactDetails?.website),
    role:
      readString(response.contactDetails?.role) ||
      readString(response.analysis?.contactDetails?.role),
    location:
      readString(response.contactDetails?.location) ||
      readString(response.analysis?.contactDetails?.location),
  };
}

async function withAbortSignal<T>(
  operation: Promise<T>,
  signal?: AbortSignal,
) {
  if (!signal) return operation;

  if (signal.aborted) {
    throw new DOMException("The operation was aborted.", "AbortError");
  }

  return await new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };

    signal.addEventListener("abort", onAbort, { once: true });

    operation.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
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

  const analyzedFullName = readNestedString(data, [
    ["contactDetails", "fullName"],
    ["aiRelationshipAnalysis", "analysis", "contactDetails", "fullName"],
    ["aiRelationshipAnalysis", "contactDetails", "fullName"],
    ["analysis", "contactDetails", "fullName"],
  ]);

  const displayName =
    readString(data.displayName) ||
    readString(data.personName) ||
    readString(data.authorDisplayName) ||
    analyzedFullName ||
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
      readNestedString(data, [
        ["contactDetails", "role"],
        ["aiRelationshipAnalysis", "analysis", "contactDetails", "role"],
        ["aiRelationshipAnalysis", "contactDetails", "role"],
        ["analysis", "contactDetails", "role"],
      ]) ||
      "Not identified yet",
    relationshipSummary:
      readString(data.relationshipSummary) ||
      readString(data.summary) ||
      readNestedString(data, [
        ["aiRelationshipAnalysis", "analysis", "relationshipSummary"],
        ["profileAnalysis", "summary"],
      ]),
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
      readString(data.primaryEmail) ||
      readNestedString(data, [
        ["contactDetails", "email"],
        ["aiRelationshipAnalysis", "analysis", "contactDetails", "email"],
        ["aiRelationshipAnalysis", "contactDetails", "email"],
        ["analysis", "contactDetails", "email"],
      ]),
    phone:
      readString(data.phone) ||
      readString(data.phoneNumber) ||
      readString(data.telephone) ||
      readNestedString(data, [
        ["contactDetails", "phone"],
        ["aiRelationshipAnalysis", "analysis", "contactDetails", "phone"],
        ["aiRelationshipAnalysis", "contactDetails", "phone"],
        ["analysis", "contactDetails", "phone"],
      ]),
    company:
      readString(data.company) ||
      readString(data.companyName) ||
      readString(data.organization) ||
      readNestedString(data, [
        ["contactDetails", "company"],
        ["aiRelationshipAnalysis", "analysis", "contactDetails", "company"],
        ["aiRelationshipAnalysis", "contactDetails", "company"],
        ["analysis", "contactDetails", "company"],
      ]),
    location:
      readString(data.location) ||
      readString(data.primaryLocation) ||
      readNestedString(data, [
        ["contactDetails", "location"],
        ["aiRelationshipAnalysis", "analysis", "contactDetails", "location"],
        ["aiRelationshipAnalysis", "contactDetails", "location"],
        ["analysis", "contactDetails", "location"],
      ]),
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
  };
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

function normalizeRedditIdentity(value: unknown) {
  return readString(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .trim()
    .toLowerCase();
}

function relationshipDataMatchesRedditUsername(
  data: DocumentData,
  username: string,
) {
  const target = normalizeRedditIdentity(username);

  if (!target) {
    return false;
  }

  return [
    data.redditUsername,
    data.username,
    data.personName,
    data.displayName,
    data.personKey,
  ].some((value) => normalizeRedditIdentity(value) === target);
}

function chatDataMatchesRedditUsername(
  data: DocumentData,
  username: string,
) {
  const target = normalizeRedditIdentity(username);

  if (!target) {
    return false;
  }

  return [
    data.participantName,
    data.participantId,
    data.redditUsername,
    data.username,
    data.personKey,
  ].some((value) => normalizeRedditIdentity(value) === target);
}

async function resolveRelationshipDocument(
  workspaceContext: BanticoWorkspaceContext,
  routeValue: string,
) {
  const relationshipsReference = collection(
    getWorkspaceDocumentRef(
      workspaceContext,
    ),
    "relationships",
  );

  const decodedRouteValue = decodeRouteValue(routeValue).trim();
  const canonicalId =
    getCanonicalRelationshipDocumentId(decodedRouteValue);

  const directIdCandidates = Array.from(
    new Set(
      [
        routeValue,
        decodedRouteValue,
        canonicalId,
        encodeURIComponent(decodedRouteValue),
      ].filter(Boolean),
    ),
  );

  for (const documentId of directIdCandidates) {
    try {
      const snapshot = await getDoc(
        doc(relationshipsReference, documentId),
      );

      if (snapshot.exists()) {
        return snapshot;
      }
    } catch {
      // Keep trying the compatibility fallbacks below.
    }
  }

  const username =
    getRedditUsernameFromPersonId(decodedRouteValue);

  if (!username) {
    return null;
  }

  const usernameCandidates = Array.from(
    new Set(
      [
        username,
        `u/${username}`,
        username.toLowerCase(),
        `u/${username.toLowerCase()}`,
      ].filter(Boolean),
    ),
  );

  const usernameFields = [
    "redditUsername",
    "username",
    "personName",
    "displayName",
    "personKey",
  ];

  const exactLookups = await Promise.allSettled(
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

  for (const result of exactLookups) {
    if (result.status !== "fulfilled") {
      continue;
    }

    const match = result.value.docs[0];

    if (match) {
      return match;
    }
  }

  /*
   * Final compatibility fallback:
   * older Bantico relationship documents may use random/hash document IDs,
   * mixed-case Reddit usernames, or only personKey. Firestore equality queries
   * are case-sensitive, so compare the identity locally.
   */
  const allRelationshipsSnapshot =
    await getDocs(relationshipsReference);

  return (
    allRelationshipsSnapshot.docs.find((relationshipDocument) =>
      relationshipDataMatchesRedditUsername(
        relationshipDocument.data(),
        username,
      ),
    ) || null
  );
}

async function resolveRedditChatDocument(
  workspaceContext: BanticoWorkspaceContext,
  routeValue: string,
  usernameHint = "",
) {
  const chatsReference = collection(
    getWorkspaceDocumentRef(
      workspaceContext,
    ),
    "redditChats",
  );

  const decodedRouteValue = decodeRouteValue(routeValue).trim();
  const canonicalId =
    getCanonicalRelationshipDocumentId(decodedRouteValue);

  const directIdCandidates = Array.from(
    new Set(
      [
        routeValue,
        decodedRouteValue,
        canonicalId,
        encodeURIComponent(decodedRouteValue),
      ].filter(Boolean),
    ),
  );

  for (const documentId of directIdCandidates) {
    try {
      const snapshot = await getDoc(
        doc(chatsReference, documentId),
      );

      if (snapshot.exists()) {
        return snapshot;
      }
    } catch {
      // Continue with username-based matching.
    }
  }

  const username =
    normalizeRedditIdentity(usernameHint) ||
    normalizeRedditIdentity(
      getRedditUsernameFromPersonId(decodedRouteValue),
    );

  if (!username) {
    return null;
  }

  const usernameCandidates = Array.from(
    new Set([
      username,
      `u/${username}`,
      usernameHint,
      usernameHint ? `u/${normalizeRedditIdentity(usernameHint)}` : "",
    ].filter(Boolean)),
  );

  const usernameFields = [
    "participantName",
    "participantId",
    "redditUsername",
    "username",
    "personKey",
  ];

  const exactLookups = await Promise.allSettled(
    usernameCandidates.flatMap((candidate) =>
      usernameFields.map((fieldName) =>
        getDocs(
          query(
            chatsReference,
            where(fieldName, "==", candidate),
            limit(1),
          ),
        ),
      ),
    ),
  );

  for (const result of exactLookups) {
    if (result.status !== "fulfilled") {
      continue;
    }

    const match = result.value.docs[0];

    if (match) {
      return match;
    }
  }

  const allChatsSnapshot = await getDocs(chatsReference);

  return (
    allChatsSnapshot.docs.find((chatDocument) =>
      chatDataMatchesRedditUsername(
        chatDocument.data(),
        username,
      ),
    ) || null
  );
}

function mapOpportunityResultDocument(
  snapshot: { id: string; data: () => DocumentData },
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
    relationshipSummary: "",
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
  };
}

async function resolveTrackedSearchDocumentIds(
  workspaceContext: BanticoWorkspaceContext,
  trackedSearchId: string,
) {
  const trackedSearchesRef = collection(
    getWorkspaceDocumentRef(
      workspaceContext,
    ),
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
  preferredResultId = "",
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
      getWorkspaceDocumentRef(
        workspaceContext,
      ),
      "trackedSearches",
      searchDocumentId,
      "results",
    );

    if (preferredResultId) {
      const directResultSnapshot = await getDoc(
        doc(resultsRef, preferredResultId),
      );

      if (directResultSnapshot.exists()) {
        return {
          result: directResultSnapshot,
          trackedSearchDocumentId: searchDocumentId,
        };
      }
    }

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

async function callAnalyzeRedditRelationship({
  workspaceContext,
  relationshipId,
  redditUsername,
  forceRefresh,
}: {
  workspaceContext: BanticoWorkspaceContext;
  relationshipId: string;
  redditUsername: string;
  forceRefresh: boolean;
}) {
  const functions = getFunctions(auth.app, "europe-west1");

  const callable = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      relationshipId: string;
      redditUsername: string;
      forceRefresh: boolean;
    },
    AnalyzeRedditRelationshipResponse
  >(
    functions,
    "analyzeRedditRelationship",
    { timeout: 180_000 },
  );

  const result = await callable({
    organisationId:
      workspaceContext.organisationId,
    workspaceId:
      workspaceContext.workspaceId,
    relationshipId,
    redditUsername,
    forceRefresh,
  });

  return result.data;
}


async function callAnalyzeOpportunityAlert({
  workspaceContext,
  trackedSearchId,
  resultId,
  redditUsername,
  relationshipId,
  forceRefresh,
}: {
  workspaceContext: BanticoWorkspaceContext;
  trackedSearchId: string;
  resultId: string;
  redditUsername: string;
  relationshipId?: string;
  forceRefresh: boolean;
}) {
  if (!auth.currentUser) {
    throw new Error(
      "You must be signed in to analyze this opportunity.",
    );
  }

  const functions = getFunctions(auth.app, "europe-west1");
  const callable = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      trackedSearchId: string;
      resultId: string;
      redditUsername: string;
      relationshipId?: string;
      forceRefresh: boolean;
    },
    AnalyzeOpportunityResponse
  >(
    functions,
    "analyzeOpportunityAlert",
    { timeout: 180_000 },
  );

  const result = await callable({
    organisationId:
      workspaceContext.organisationId,
    workspaceId:
      workspaceContext.workspaceId,
    trackedSearchId,
    resultId,
    redditUsername,
    relationshipId: relationshipId || undefined,
    forceRefresh,
  });

  if (!result.data?.analysis) {
    throw new Error(
      "The opportunity analysis did not return usable data.",
    );
  }

  return result.data;
}

async function callGenerateRedditOpportunityReply({
  workspaceContext,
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
  workspaceContext: BanticoWorkspaceContext;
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
  if (!auth.currentUser) {
    throw new Error(
      "You must be signed in to generate a Reddit reply.",
    );
  }

  const functions = getFunctions(auth.app, "europe-west1");
  const callable = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      trackedSearchId: string;
      opportunityId: string;
      redditUsername: string;
      subreddit?: string;
      postUrl?: string;
      postTitle: string;
      postBody?: string;
      whyMatch?: string;
      intent?: string;
      matchScore: number;
      opportunitySummary?: string;
      whatTheyMayNeed?: string;
      suggestedApproach?: string;
      latestEvidence?: string;
      additionalInstructions?: string;
      tone: string;
      forceRefresh: boolean;
    },
    GenerateRedditOpportunityReplyResponse
  >(
    functions,
    "generateRedditOpportunityReply",
    { timeout: 120_000 },
  );

  const result = await withAbortSignal(
    callable({
      organisationId:
        workspaceContext.organisationId,
      workspaceId:
        workspaceContext.workspaceId,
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
      opportunitySummary: opportunitySummary || undefined,
      whatTheyMayNeed: whatTheyMayNeed || undefined,
      suggestedApproach: suggestedApproach || undefined,
      latestEvidence: latestEvidence || undefined,
      additionalInstructions: replyInstructions || undefined,
      tone: "helpful_not_salesy",
      forceRefresh,
    }),
    signal,
  );

  if (!result.data?.result?.reply) {
    throw new Error(
      "Bantico did not return a usable Reddit reply.",
    );
  }

  return result.data;
}

async function callPostRedditOpportunityComment({
  workspaceContext,
  trackedSearchId,
  resultId,
  redditUsername,
  relationshipId,
  postUrl,
  message,
}: {
  workspaceContext: BanticoWorkspaceContext;
  trackedSearchId: string;
  resultId: string;
  redditUsername: string;
  relationshipId: string;
  postUrl: string;
  message: string;
}) {
  if (!auth.currentUser) {
    throw new Error(
      "You must be signed in to post a Reddit comment.",
    );
  }

  const functions = getFunctions(auth.app, "europe-west1");
  const callable = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      trackedSearchId: string;
      resultId: string;
      redditUsername: string;
      relationshipId?: string;
      postUrl?: string;
      message: string;
    },
    PostRedditOpportunityCommentResponse
  >(
    functions,
    "postRedditOpportunityComment",
    { timeout: 90_000 },
  );

  const result = await callable({
    organisationId:
      workspaceContext.organisationId,
    workspaceId:
      workspaceContext.workspaceId,
    trackedSearchId,
    resultId,
    redditUsername,
    relationshipId: relationshipId || undefined,
    postUrl: postUrl || undefined,
    message,
  });

  if (!result.data?.success) {
    throw new Error(
      "Reddit did not confirm that the comment was posted.",
    );
  }

  return result.data;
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
    relationshipSummary:
      relationship.relationshipSummary ||
      conversation.relationshipSummary,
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
    toMillis(data.zernioCreatedAt);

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
  const params = useParams<{ id?: string; personId?: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();

  // This file lives at records/[id]/[personId]/page.tsx.
  // `id` is the list slug (for example "All-Relationships"); the actual
  // relationship/person identifier is the second dynamic segment: `personId`.
  const rawPersonId = Array.isArray(params?.personId)
    ? params.personId[0]
    : params?.personId;
  const personId = decodeRouteValue(rawPersonId || "");
  const selectedTrackedSearchId =
    searchParams.get("trackedSearchId")?.trim() || "";

  /*
   * The list page carries the exact Firestore source document into this route.
   * URLSearchParams already decodes one URL layer, which is exactly what we
   * want for Firestore IDs such as `reddit%3Ausername`. Do not decode these
   * values again before using them as Firestore document IDs.
   */
  const sourceCollection =
    searchParams.get("sourceCollection")?.trim() || "";
  const sourceId =
    searchParams.get("sourceId")?.trim() || "";
  const relationshipIdHint =
    searchParams.get("relationshipId")?.trim() || "";
  const redditChatIdHint =
    searchParams.get("redditChatId")?.trim() || "";

  const defaultRelationshipDocumentId =
    getCanonicalRelationshipDocumentId(personId);

  const [userId, setUserId] = useState<string | null>(null);
  const [
    workspaceContext,
    setWorkspaceContext,
  ] =
    useState<
      BanticoWorkspaceContext | null
    >(null);
  const [
    workspaceReady,
    setWorkspaceReady,
  ] = useState(false);

  const [relationship, setRelationship] = useState<RelationshipRecord>(
    EMPTY_RELATIONSHIP,
  );
  const [relationshipDocumentId, setRelationshipDocumentId] = useState(
    defaultRelationshipDocumentId,
  );
  const [relationshipSaved, setRelationshipSaved] = useState(false);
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
  const opportunityViewedTrackedRef = useRef("");
  const relationshipViewedTrackedRef = useRef("");
  const relationshipCreatedTrackedRef = useRef("");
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
    return onAuthStateChanged(
      auth,
      (user) => {
        setUserId(
          user?.uid || null,
        );
        setWorkspaceContext(
          null,
        );
        setWorkspaceReady(
          false,
        );

        if (!user) {
          setWorkspaceReady(
            true,
          );
          setLoading(false);
          return;
        }

        setLoading(true);
        setLoadError(null);

        void resolveBanticoWorkspaceContext(
          user,
        )
          .then((context) => {
            setWorkspaceContext(
              context,
            );
            setWorkspaceReady(
              true,
            );
          })
          .catch((error) => {
            setWorkspaceReady(
              true,
            );
            setLoadError(
              error instanceof Error
                ? error.message
                : "Could not resolve the Bantico workspace.",
            );
            setLoading(false);
          });
      },
    );
  }, []);

  useEffect(() => {
    if (
      !userId ||
      !personId ||
      !workspaceContext
    ) {
      return;
    }

    const resolvedUserId = userId;
    const resolvedWorkspaceContext =
      workspaceContext;
    const resolvedPersonId = personId;
    const canonicalRelationshipId =
      getCanonicalRelationshipDocumentId(resolvedPersonId);
    let cancelled = false;
    let coreLoaded = false;

    async function loadRelationship(
      activeUserId: string,
      activePersonId: string,
    ) {
      setLoading(true);
      setLoadError(null);
      setRelationshipSaved(false);

      try {
        /*
         * Resolve the saved relationship independently from the route shape.
         *
         * This supports:
         * - old hash/random Firestore relationship IDs
         * - reddit%253Ausername URLs
         * - reddit%3Ausername URLs
         * - reddit:username values
         * - mixed-case Reddit usernames
         */
        const workspaceRef =
          getWorkspaceDocumentRef(
            resolvedWorkspaceContext,
          );

        /*
         * FIRST: honor the exact Firestore source passed by All Relationships.
         * This avoids rediscovering a row by username when the list already knows
         * the exact Organisation -> WorkSpace document that produced it.
         */
        let relationshipSnapshot:
          | { id: string; exists: () => boolean; data: () => DocumentData }
          | null = null;
        let matchedChatSnapshot:
          | { id: string; exists: () => boolean; data: () => DocumentData }
          | null = null;

        const directRelationshipIds = Array.from(
          new Set(
            [
              sourceCollection === "relationships" ? sourceId : "",
              relationshipIdHint,
            ].filter(Boolean),
          ),
        );

        for (const documentId of directRelationshipIds) {
          try {
            const snapshot = await getDoc(
              doc(
                collection(workspaceRef, "relationships"),
                documentId,
              ),
            );

            if (snapshot.exists()) {
              relationshipSnapshot = snapshot;
              break;
            }
          } catch (error) {
            console.warn(
              "Direct Organisation relationship source lookup failed",
              {
                organisationId: resolvedWorkspaceContext.organisationId,
                workspaceId: resolvedWorkspaceContext.workspaceId,
                documentId,
                error,
              },
            );
          }
        }

        if (!relationshipSnapshot) {
          relationshipSnapshot =
            await resolveRelationshipDocument(
              resolvedWorkspaceContext,
              activePersonId,
            );
        }

        const relationshipAlreadySaved =
          Boolean(relationshipSnapshot?.exists());

        const relationshipUsername =
          relationshipSnapshot?.exists()
            ? mapRelationshipDocument(
                relationshipSnapshot,
              ).redditUsername
            : getRedditUsernameFromPersonId(
                activePersonId,
              );

        const directChatIds = Array.from(
          new Set(
            [
              sourceCollection === "redditChats" ? sourceId : "",
              redditChatIdHint,
            ].filter(Boolean),
          ),
        );

        for (const documentId of directChatIds) {
          try {
            const snapshot = await getDoc(
              doc(
                collection(workspaceRef, "redditChats"),
                documentId,
              ),
            );

            if (snapshot.exists()) {
              matchedChatSnapshot = snapshot;
              break;
            }
          } catch (error) {
            console.warn(
              "Direct Organisation Reddit chat source lookup failed",
              {
                organisationId: resolvedWorkspaceContext.organisationId,
                workspaceId: resolvedWorkspaceContext.workspaceId,
                documentId,
                error,
              },
            );
          }
        }

        // SECOND: compatibility fallback for old links or records without an
        // explicit source document id.
        if (!matchedChatSnapshot) {
          matchedChatSnapshot =
            await resolveRedditChatDocument(
              resolvedWorkspaceContext,
              activePersonId,
              relationshipUsername,
            );
        }

        const resolvedRelationshipDocumentId =
          relationshipSnapshot?.id ||
          canonicalRelationshipId;

        const listsSnapshot = await getDocs(
          collection(
            workspaceRef,
            "relationshipLists",
          ),
        );

        const relationshipRef = doc(
          collection(
            workspaceRef,
            "relationships",
          ),
          resolvedRelationshipDocumentId,
        );

        let baseRelationship: RelationshipRecord | null =
          relationshipSnapshot?.exists()
            ? mapRelationshipDocument(
                relationshipSnapshot,
              )
            : null;

        let conversationRecord: RelationshipRecord | null =
          matchedChatSnapshot?.exists()
            ? mapRelationshipDocument(
                matchedChatSnapshot,
              )
            : null;

        let conversationId =
          matchedChatSnapshot?.exists()
            ? matchedChatSnapshot.id
            : "";

        let opportunityResult:
          { id: string; data: () => DocumentData } | null = null;

        let opportunityTrackedSearchDocumentId = "";

        /*
         * A real Reddit chat is enough to open a relationship detail page.
         * If it has not yet been saved into users/{uid}/relationships, use the
         * chat as the base record. ensureRelationshipDocument() can persist it
         * later when the user edits/saves relationship data.
         */
        if (!baseRelationship && conversationRecord) {
          baseRelationship = {
            ...conversationRecord,
            id: resolvedRelationshipDocumentId,
          };
        }

        /*
         * Resolve the opportunity context even after a person has already been
         * saved as a relationship. Previously, a saved relationship caused this
         * lookup to be skipped unless trackedSearchId was still present in the URL,
         * which left analyze/generate/post without resultId + trackedSearchId.
         */
        const relationshipSourceData =
          relationshipSnapshot?.exists()
            ? relationshipSnapshot.data()
            : {};
        const storedTrackedSearchId =
          readString(relationshipSourceData.trackedSearchId) ||
          readString(relationshipSourceData.opportunityFeedId) ||
          readString(relationshipSourceData.pipelineId);
        const storedOpportunityResultId =
          readString(relationshipSourceData.opportunityResultId) ||
          readString(relationshipSourceData.resultId);
        const trackedSearchHint =
          selectedTrackedSearchId || storedTrackedSearchId;
        const shouldResolveOpportunity = Boolean(
          trackedSearchHint ||
            storedOpportunityResultId ||
            baseRelationship?.latestEvidenceUrl ||
            baseRelationship?.whyTheyMatch ||
            !baseRelationship,
        );

        if (shouldResolveOpportunity) {
          const opportunityMatch =
            await findOpportunityResult(
              resolvedWorkspaceContext,
              trackedSearchHint,
              activePersonId,
              storedOpportunityResultId,
            );

          if (opportunityMatch) {
            opportunityResult =
              opportunityMatch.result;

            opportunityTrackedSearchDocumentId =
              opportunityMatch.trackedSearchDocumentId;

            const opportunityRecord =
              mapOpportunityResultDocument(
                opportunityResult,
                activePersonId,
              );

            baseRelationship = baseRelationship
              ? mergeRecords(
                  baseRelationship,
                  opportunityRecord,
                )
              : opportunityRecord;
          }
        }

        if (!baseRelationship) {
          throw new Error(
            "This relationship could not be found in saved relationships, Reddit chats, or opportunity results.",
          );
        }

        const resolvedRelationship = mergeRecords(
          baseRelationship,
          conversationRecord,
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

        const initialTimelineItems: TimelineItem[] = [];

        if (opportunityResult) {
          const opportunityData = opportunityResult.data();
          initialTimelineItems.push({
            id: `opportunity-${opportunityResult.id}`,
            kind: "system",
            actor: "Bantico",
            action: "discovered this person in the opportunity feed",
            body:
              readString(opportunityData.title) ||
              readString(opportunityData.text) ||
              readString(opportunityData.relevanceReason),
            timestampMs: resolvedRelationship.createdAtMs,
          });
        } else {
          initialTimelineItems.push({
            id: "relationship-created",
            kind: "system",
            actor: "Bantico",
            action:
              resolvedRelationship.source.toLowerCase() === "discover"
                ? "saved this person from Discover"
                : "created this relationship",
            body: "",
            timestampMs:
              resolvedRelationship.createdAtMs ||
              resolvedRelationship.updatedAtMs,
          });
        }

        if (cancelled) return;

        // Render the opportunity as soon as the core Firestore record is ready.
        // AI analysis, messages, tasks, and notes load independently below.
        setRelationshipDocumentId(resolvedRelationshipDocumentId);
        setRelationshipSaved(relationshipAlreadySaved);
        setOpportunityResultId(opportunityResult?.id || "");
        setResolvedTrackedSearchId(
          opportunityTrackedSearchDocumentId ||
            storedTrackedSearchId ||
            selectedTrackedSearchId,
        );
        setOpportunityAnalysis(null);
        setAnalysisError(null);
        setRelationship({
          ...resolvedRelationship,
          id: resolvedRelationshipDocumentId,
        });
        setTimeline(initialTimelineItems);
        setAllLists(loadedLists);
        setSelectedListIds(resolvedRelationship.listIds);
        setLoading(false);
        coreLoaded = true;

        /*
         * AI CONTACT ENRICHMENT
         *
         * Do NOT gate this on conversationId. The backend already knows how to
         * find the Reddit chat from relationshipId + redditUsername. The old
         * conversationId guard could prevent the AI analyzer from running at all.
         *
         * When email is still empty, force one fresh AI pass so the new
         * contactDetails schema is actually evaluated instead of accepting an
         * older cached result.
         */
        if (
          relationshipSnapshot?.exists() &&
          resolvedRelationship.redditUsername
        ) {
          void (async () => {
            try {
              const analysisResponse =
                await callAnalyzeRedditRelationship({
                  workspaceContext:
                    resolvedWorkspaceContext,
                  relationshipId:
                    resolvedRelationshipDocumentId,
                  redditUsername:
                    resolvedRelationship.redditUsername,
                  forceRefresh:
                    !resolvedRelationship.email ||
                    !resolvedRelationship.phone ||
                    !resolvedRelationship.company ||
                    !resolvedRelationship.location ||
                    resolvedRelationship.whoTheyAre === "Not identified yet",
                });

              if (cancelled) return;

              const analyzedContactDetails =
                getAnalyzedContactDetails(analysisResponse);

              /*
               * Re-read the relationship after AI finishes because the backend
               * may persist contactDetails there. mapRelationshipDocument() now
               * understands both flat fields and nested contactDetails.
               */
              const refreshedRelationshipSnapshot =
                await getDoc(relationshipRef);

              if (cancelled) return;

              const refreshedRelationship =
                refreshedRelationshipSnapshot.exists()
                  ? mapRelationshipDocument(
                      refreshedRelationshipSnapshot,
                    )
                  : null;

              const contactPatch: Record<string, string> = {};
              const nestedContactPatch: Record<string, string> = {};
              const currentEmail =
                refreshedRelationship?.email || resolvedRelationship.email;
              const currentPhone =
                refreshedRelationship?.phone || resolvedRelationship.phone;
              const currentCompany =
                refreshedRelationship?.company || resolvedRelationship.company;
              const currentLocation =
                refreshedRelationship?.location || resolvedRelationship.location;

              if (!currentEmail && analyzedContactDetails.email) {
                contactPatch.email = analyzedContactDetails.email;
              }
              if (!currentPhone && analyzedContactDetails.phone) {
                contactPatch.phone = analyzedContactDetails.phone;
              }
              if (!currentCompany && analyzedContactDetails.company) {
                contactPatch.company = analyzedContactDetails.company;
              }
              if (!currentLocation && analyzedContactDetails.location) {
                contactPatch.location = analyzedContactDetails.location;
              }
              if (analyzedContactDetails.fullName) {
                nestedContactPatch.fullName = analyzedContactDetails.fullName;
              }
              if (analyzedContactDetails.email) {
                nestedContactPatch.email = analyzedContactDetails.email;
              }
              if (analyzedContactDetails.phone) {
                nestedContactPatch.phone = analyzedContactDetails.phone;
              }
              if (analyzedContactDetails.company) {
                nestedContactPatch.company = analyzedContactDetails.company;
              }
              if (analyzedContactDetails.website) {
                nestedContactPatch.website = analyzedContactDetails.website;
              }
              if (analyzedContactDetails.role) {
                nestedContactPatch.role = analyzedContactDetails.role;
              }
              if (analyzedContactDetails.location) {
                nestedContactPatch.location = analyzedContactDetails.location;
              }

              // IMPORTANT: show extracted information immediately. A Firestore
              // permissions/write error must never prevent the UI from displaying
              // an email that was successfully extracted from the conversation.
              setRelationship((current) => ({
                ...current,
                email:
                  refreshedRelationship?.email ||
                  analyzedContactDetails.email ||
                  current.email,
                phone:
                  refreshedRelationship?.phone ||
                  analyzedContactDetails.phone ||
                  current.phone,
                company:
                  refreshedRelationship?.company ||
                  analyzedContactDetails.company ||
                  current.company,
                location:
                  refreshedRelationship?.location ||
                  analyzedContactDetails.location ||
                  current.location,
                displayName:
                  current.displayName !== current.redditUsername
                    ? current.displayName
                    : analyzedContactDetails.fullName || current.displayName,
                whoTheyAre:
                  refreshedRelationship?.whoTheyAre ||
                  analysisResponse.analysis?.whoTheyAre ||
                  analyzedContactDetails.role ||
                  current.whoTheyAre,
                relationshipSummary:
                  refreshedRelationship?.relationshipSummary ||
                  analysisResponse.analysis?.relationshipSummary ||
                  current.relationshipSummary,
                nextStep:
                  refreshedRelationship?.nextStep ||
                  analysisResponse.analysis?.nextStep ||
                  current.nextStep,
              }));

              if (
                Object.keys(contactPatch).length > 0 ||
                Object.keys(nestedContactPatch).length > 0
              ) {
                try {
                  const latestRawData = refreshedRelationshipSnapshot.exists()
                    ? refreshedRelationshipSnapshot.data()
                    : {};
                  const existingNestedContact =
                    latestRawData.contactDetails &&
                    typeof latestRawData.contactDetails === "object"
                      ? (latestRawData.contactDetails as Record<string, unknown>)
                      : {};

                  await setDoc(
                    relationshipRef,
                    {
                      ...contactPatch,
                      ...(analyzedContactDetails.website
                        ? { website: analyzedContactDetails.website }
                        : {}),
                      ...(analyzedContactDetails.role
                        ? { role: analyzedContactDetails.role }
                        : {}),
                      contactDetails: {
                        ...existingNestedContact,
                        ...nestedContactPatch,
                      },
                      updatedAt: serverTimestamp(),
                    },
                    { merge: true },
                  );
                } catch (contactPersistenceError) {
                  console.error(
                    "AI contact details were extracted but could not be persisted:",
                    contactPersistenceError,
                  );
                }
              }
            } catch (error) {
              console.error(
                "AI relationship analysis/contact extraction failed:",
                error,
              );
            }
          })();
        }

        if (relationshipSnapshot?.exists()) {
          const relationshipViewedKey = [
            activeUserId,
            resolvedRelationshipDocumentId,
          ].join(":");

          if (
            relationshipViewedTrackedRef.current !==
            relationshipViewedKey
          ) {
            relationshipViewedTrackedRef.current =
              relationshipViewedKey;

            identifyMixpanelUser(activeUserId);
            trackMixpanel("Relationship Viewed", {
              userId: activeUserId,
              source: "relationship_detail",
              platform: "reddit",
              relationshipId:
                resolvedRelationshipDocumentId,
              redditUsername:
                resolvedRelationship.redditUsername,
              stage:
                resolvedRelationship.stage,
              relationshipSource:
                resolvedRelationship.source,
              listCount:
                resolvedRelationship.listIds.length,
              hasConversation:
                Boolean(conversationId),
            });
          }
        }

        if (opportunityResult && opportunityTrackedSearchDocumentId) {
          const opportunityViewedKey = [
            activeUserId,
            opportunityTrackedSearchDocumentId,
            opportunityResult.id,
          ].join(":");

          if (opportunityViewedTrackedRef.current !== opportunityViewedKey) {
            opportunityViewedTrackedRef.current = opportunityViewedKey;

            const opportunityData = opportunityResult.data();

            identifyMixpanelUser(activeUserId);
            trackMixpanel("Opportunity Viewed", {
              userId: activeUserId,
              source: "opportunity_detail",
              platform: "reddit",
              trackedSearchId: opportunityTrackedSearchDocumentId,
              opportunityId: opportunityResult.id,
              relationshipId: resolvedRelationshipDocumentId,
              redditUsername: resolvedRelationship.redditUsername,
              subreddit: readString(opportunityData.subreddit).replace(
                /^r\//i,
                "",
              ),
              matchScore: resolvedRelationship.matchScore,
              intent: resolvedRelationship.intent,
            });
          }

          setAnalysisLoading(true);

          void callAnalyzeOpportunityAlert({
            workspaceContext:
              resolvedWorkspaceContext,
            trackedSearchId: opportunityTrackedSearchDocumentId,
            resultId: opportunityResult.id,
            redditUsername: resolvedRelationship.redditUsername,
            relationshipId: resolvedRelationshipDocumentId,
            forceRefresh: false,
          })
            .then((analysisResponse) => {
              if (cancelled) return;

              setOpportunityAnalysis(analysisResponse.analysis);
              setRelationship((current) =>
                applyOpportunityAnalysis(current, analysisResponse.analysis),
              );
              setAnalysisError(null);
            })
            .catch((analysisFailure) => {
              if (cancelled) return;

              const hasExistingOpportunityContent = Boolean(
                resolvedRelationship.whyTheyMatch ||
                  resolvedRelationship.likelyNeed ||
                  resolvedRelationship.possibleValue ||
                  resolvedRelationship.intent !== "Unknown" ||
                  resolvedRelationship.matchScore > 0,
              );

              setAnalysisError(
                hasExistingOpportunityContent
                  ? null
                  : analysisFailure instanceof Error
                    ? analysisFailure.message
                    : "Could not analyze this opportunity.",
              );
            })
            .finally(() => {
              if (!cancelled) setAnalysisLoading(false);
            });
        } else {
          setAnalysisLoading(false);
        }

        void (async () => {
          /*
           * CONTACT EXTRACTION MUST NOT DEPEND ON TASKS/NOTES OR A FIRESTORE
           * WRITE. Load the Reddit messages first, extract immediately, update
           * the UI immediately, then persist in a separate best-effort step.
           */
          try {
            const messagesSnapshot = conversationId
              ? await getDocs(
                  collection(
                    getWorkspaceDocumentRef(
                      resolvedWorkspaceContext,
                    ),
                    "redditChats",
                    conversationId,
                    "messages",
                  ),
                )
              : null;

            if (cancelled) return;

            const messageItems = messagesSnapshot
              ? messagesSnapshot.docs.map((messageDocument) =>
                  mapTimelineMessage(
                    messageDocument,
                    resolvedRelationship.redditUsername,
                  ),
                )
              : [];

            // Also inspect the already-loaded last message as a fallback. This
            // covers records where the message subcollection is temporarily
            // unavailable but the chat document still contains the message text.
            const extractionItems = [...messageItems];
            if (resolvedRelationship.lastMessage) {
              extractionItems.push({
                id: "relationship-last-message-contact-fallback",
                kind: "message",
                direction: "incoming",
                actor: `u/${resolvedRelationship.redditUsername}`,
                action: "sent you a Reddit message",
                body: resolvedRelationship.lastMessage,
                timestampMs: resolvedRelationship.lastInteractionAtMs,
              });
            }

            const messageContactDetails =
              extractContactDetailsFromTimeline(extractionItems);

            // Update React state BEFORE any Firestore write. For the message
            // "Hey so here is my email: ebang087@gmail.com" this sets the email
            // immediately on the right-hand Contact details panel.
            setRelationship((current) => ({
              ...current,
              email: current.email || messageContactDetails.email,
              phone: current.phone || messageContactDetails.phone,
              company: current.company || messageContactDetails.company,
              location: current.location || messageContactDetails.location,
              displayName:
                current.displayName !== current.redditUsername
                  ? current.displayName
                  : messageContactDetails.fullName || current.displayName,
              whoTheyAre:
                current.whoTheyAre !== "Not identified yet"
                  ? current.whoTheyAre
                  : messageContactDetails.role || current.whoTheyAre,
            }));

            setTimeline(
              [...messageItems, ...initialTimelineItems].sort(
                (first, second) => second.timestampMs - first.timestampMs,
              ),
            );

            const hasExtractedContactDetails =
              Object.values(messageContactDetails).some(Boolean);

            if (hasExtractedContactDetails) {
              try {
                const latestRelationshipSnapshot = await getDoc(relationshipRef);
                const latestData = latestRelationshipSnapshot.exists()
                  ? latestRelationshipSnapshot.data()
                  : {};
                const existingContactDetails =
                  latestData.contactDetails &&
                  typeof latestData.contactDetails === "object"
                    ? (latestData.contactDetails as Record<string, unknown>)
                    : {};

                const contactDetailsPatch: Record<string, string> = {};
                const flatPatch: Record<string, string> = {};

                if (messageContactDetails.fullName) {
                  contactDetailsPatch.fullName = messageContactDetails.fullName;
                  if (
                    !readString(latestData.displayName) ||
                    normalizeRedditIdentity(latestData.displayName) ===
                      normalizeRedditIdentity(resolvedRelationship.redditUsername)
                  ) {
                    flatPatch.displayName = messageContactDetails.fullName;
                  }
                }
                if (messageContactDetails.email) {
                  contactDetailsPatch.email = messageContactDetails.email;
                  if (!readString(latestData.email)) {
                    flatPatch.email = messageContactDetails.email;
                  }
                }
                if (messageContactDetails.phone) {
                  contactDetailsPatch.phone = messageContactDetails.phone;
                  if (!readString(latestData.phone)) {
                    flatPatch.phone = messageContactDetails.phone;
                  }
                }
                if (messageContactDetails.company) {
                  contactDetailsPatch.company = messageContactDetails.company;
                  if (!readString(latestData.company)) {
                    flatPatch.company = messageContactDetails.company;
                  }
                }
                if (messageContactDetails.website) {
                  contactDetailsPatch.website = messageContactDetails.website;
                  if (!readString(latestData.website)) {
                    flatPatch.website = messageContactDetails.website;
                  }
                }
                if (messageContactDetails.role) {
                  contactDetailsPatch.role = messageContactDetails.role;
                  if (!readString(latestData.role)) {
                    flatPatch.role = messageContactDetails.role;
                  }
                  if (
                    !readString(latestData.whoTheyAre) ||
                    readString(latestData.whoTheyAre) === "Not identified yet"
                  ) {
                    flatPatch.whoTheyAre = messageContactDetails.role;
                  }
                }
                if (messageContactDetails.location) {
                  contactDetailsPatch.location = messageContactDetails.location;
                  if (!readString(latestData.location)) {
                    flatPatch.location = messageContactDetails.location;
                  }
                }

                await setDoc(
                  relationshipRef,
                  {
                    ...flatPatch,
                    contactDetails: {
                      ...existingContactDetails,
                      ...contactDetailsPatch,
                    },
                    updatedAt: serverTimestamp(),
                  },
                  { merge: true },
                );
              } catch (contactPersistenceError) {
                // Extraction already succeeded and is visible. Persistence can
                // fail independently without wiping the extracted contact info.
                console.error(
                  "Extracted contact details could not be persisted:",
                  contactPersistenceError,
                );
              }
            }
          } catch (messageLoadError) {
            console.error(
              "Reddit message loading/contact extraction failed:",
              messageLoadError,
            );
          }

          // Tasks and notes are unrelated to contact extraction. Load them
          // independently so a permissions error here cannot block email/phone.
          const [tasksResult, notesResult] = await Promise.allSettled([
            getDocs(collection(relationshipRef, "tasks")),
            getDocs(collection(relationshipRef, "notes")),
          ]);

          if (cancelled) return;

          if (tasksResult.status === "fulfilled") {
            setTasks(
              tasksResult.value.docs
                .map(mapTask)
                .sort((first, second) => second.createdAtMs - first.createdAtMs),
            );
          }

          if (notesResult.status === "fulfilled") {
            setNotes(
              notesResult.value.docs
                .map(mapNote)
                .sort((first, second) => second.createdAtMs - first.createdAtMs),
            );
          }
        })();
      } catch (error) {
        if (!cancelled && !coreLoaded) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "This relationship could not be loaded.",
          );
        } else if (!cancelled) {
          showAnalysisNotice(
            "Some additional details could not be loaded. The opportunity itself is still available.",
          );
        }
      } finally {
        if (!cancelled && !coreLoaded) setLoading(false);
      }
    }

    void loadRelationship(
      resolvedUserId,
      resolvedPersonId,
    );

    return () => {
      cancelled = true;
    };
  }, [
    personId,
    selectedTrackedSearchId,
    sourceCollection,
    sourceId,
    relationshipIdHint,
    redditChatIdHint,
    userId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const selectedLists = useMemo(
    () => allLists.filter((list) => selectedListIds.includes(list.id)),
    [allLists, selectedListIds],
  );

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

  const latestOutgoingConversationItem = useMemo(
    () =>
      timeline.find(
        (item) =>
          item.kind === "message" &&
          item.direction === "outgoing",
      ),
    [timeline],
  );

  const previousInteractionLabel = latestConversationItem
    ? `Reddit conversation · ${formatRelativeTime(
        latestConversationItem.timestampMs,
      )}`
    : "No previous interaction";

  const lastContactedLabel = latestOutgoingConversationItem
    ? formatRelativeTime(latestOutgoingConversationItem.timestampMs)
    : "—";

  const suggestionReason = useMemo(() => {
    const personName = `u/${relationship.redditUsername}`;
    const latestContext = latestConversationItem?.body.trim();

    if (latestContext) {
      const shortenedContext =
        latestContext.length > 180
          ? `${latestContext.slice(0, 177).trimEnd()}...`
          : latestContext;

      return `${personName}'s latest conversation indicates that this relationship still needs attention. ${shortenedContext}`;
    }

    return `${personName} is currently in the ${relationship.stage} stage and no completed follow-up has been recorded. The saved next step is “${relationship.nextStep}”.`;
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
    if (
      opportunityAnalysis?.opportunitySummary
    ) {
      return opportunityAnalysis.opportunitySummary;
    }

    const name = `u/${relationship.redditUsername}`;
    const intentLabel =
      relationship.intent !== "Unknown"
        ? `${relationship.intent.toLowerCase()} opportunity`
        : "potential opportunity";

    if (relationship.whyTheyMatch) {
      return `${name} is a ${intentLabel}. ${cleanOpportunitySentence(
        relationship.whyTheyMatch,
      )}`;
    }

    return `${name} is a ${intentLabel} discovered from recent Reddit activity.`;
  }, [opportunityAnalysis, relationship]);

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
    void generateOpportunityReply(false);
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
      id: "messages",
      label: "Messages",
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
    {
      id: "files",
      label: "Files",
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
          workspaceContext:
            workspaceContext!,
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            opportunityResultId,
          redditUsername:
            relationship.redditUsername,
          relationshipId:
            relationshipDocumentId,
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

  async function generateOpportunityReply(forceRefresh: boolean) {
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
          workspaceContext:
            workspaceContext!,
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
          workspaceContext:
            workspaceContext!,
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            opportunityResultId,
          redditUsername:
            relationship.redditUsername,
          relationshipId:
            relationshipDocumentId,
          postUrl: getAbsoluteRedditUrl(
            relationship.latestEvidenceUrl,
          ),
          message,
        });

      const postedAt = Date.now();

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

    window.open(
      redditUrl,
      "_blank",
      "noopener,noreferrer",
    );
  }

  function trackRelationshipCreated(
    source: string,
    list?: RelationshipList,
  ) {
    if (!userId || !relationshipDocumentId) return;

    const relationshipCreatedKey = `${userId}:${relationshipDocumentId}`;

    if (relationshipCreatedTrackedRef.current === relationshipCreatedKey) {
      return;
    }

    relationshipCreatedTrackedRef.current = relationshipCreatedKey;

    identifyMixpanelUser(userId);
    trackMixpanel("Relationship Created", {
      userId,
      relationshipId: relationshipDocumentId,
      redditUsername: relationship.redditUsername,
      source,
      platform: "reddit",
      organisationId:
        workspaceContext?.organisationId || "",
      workspaceId:
        workspaceContext?.workspaceId || "",
      trackedSearchId: resolvedTrackedSearchId || selectedTrackedSearchId,
      opportunityId: opportunityResultId,
      matchScore: relationship.matchScore,
      intent: relationship.intent,
      listId: list?.id || "",
      listName: list?.name || "",
    });
  }

  async function ensureRelationshipDocument() {
    if (
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return null;
    }

    const relationshipRef = doc(
      collection(
        getWorkspaceDocumentRef(
          workspaceContext,
        ),
        "relationships",
      ),
      relationshipDocumentId,
    );

    const existingRelationshipSnapshot = await getDoc(relationshipRef);
    const relationshipAlreadyExists = existingRelationshipSnapshot.exists();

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
        ...(resolvedTrackedSearchId
          ? {
              trackedSearchId: resolvedTrackedSearchId,
              opportunityFeedId: resolvedTrackedSearchId,
            }
          : {}),
        ...(opportunityResultId
          ? {
              opportunityResultId,
              resultId: opportunityResultId,
            }
          : {}),
        createdAt: relationship.createdAtMs
          ? new Date(relationship.createdAtMs)
          : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    setRelationshipSaved(true);

    if (!relationshipAlreadyExists) {
      trackRelationshipCreated("person_detail");
    }

    return relationshipRef;
  }

  async function saveRelationshipField(
    field: keyof Pick<
      RelationshipRecord,
      "displayName" | "whoTheyAre" | "nextStep" | "email" | "phone" | "company" | "location"
    >,
    value: string,
  ) {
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
  }

  async function saveStage(stage: Stage) {
    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    await setDoc(
      relationshipRef,
      { stage, updatedAt: serverTimestamp() },
      { merge: true },
    );

    setRelationship((current) => ({ ...current, stage }));
  }

  async function toggleList(list: RelationshipList) {
    if (
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return;
    }

    const wasSelected = selectedListIds.includes(list.id);
    const nextListIds = wasSelected
      ? selectedListIds.filter((listId) => listId !== list.id)
      : [...selectedListIds, list.id];
    const workspaceRef =
      getWorkspaceDocumentRef(
        workspaceContext,
      );

    const relationshipRef = doc(
      collection(
        workspaceRef,
        "relationships",
      ),
      relationshipDocumentId,
    );

    const memberRef = doc(
      collection(
        workspaceRef,
        "relationshipLists",
        list.id,
        "members",
      ),
      relationshipDocumentId,
    );
    const existingRelationshipSnapshot = await getDoc(relationshipRef);
    const relationshipAlreadyExists = existingRelationshipSnapshot.exists();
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
    setRelationshipSaved(true);

    if (!relationshipAlreadyExists && !wasSelected) {
      trackRelationshipCreated("list_added", list);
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
    if (
      !title ||
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return;
    }

    const relationshipRef = await ensureRelationshipDocument();
    if (!relationshipRef) return;

    const taskRef = await addDoc(collection(relationshipRef, "tasks"), {
      title,
      completed: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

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
    if (
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return;
    }

    const taskRef = doc(
      collection(
        getWorkspaceDocumentRef(
          workspaceContext,
        ),
        "relationships",
        relationshipDocumentId,
        "tasks",
      ),
      task.id,
    );
    const completed = !task.completed;

    await updateDoc(taskRef, {
      completed,
      status: completed ? "completed" : "open",
      updatedAt: serverTimestamp(),
    });

    setTasks((current) =>
      current.map((item) =>
        item.id === task.id ? { ...item, completed } : item,
      ),
    );
  }

  async function createNote() {
    const body = noteDraft.trim();
    if (
      !body ||
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return;
    }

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
    setNoteDraft("");
  }

  async function deleteNote(noteId: string) {
    if (
      !userId ||
      !workspaceContext ||
      !relationshipDocumentId
    ) {
      return;
    }

    await deleteDoc(
      doc(
        collection(
          getWorkspaceDocumentRef(
            workspaceContext,
          ),
          "relationships",
          relationshipDocumentId,
          "notes",
        ),
        noteId,
      ),
    );

    setNotes((current) => current.filter((note) => note.id !== noteId));
  }

  if (
    loading ||
    (
      userId &&
      !workspaceReady
    )
  ) {
    return (
      <main
        className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030] md:ml-[248px] md:w-[calc(100%_-_248px)]"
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
      <div className="flex h-full min-h-[620px] w-full items-center justify-center bg-[#FAFAFA] p-6 md:ml-[248px] md:w-[calc(100%_-_248px)]">
        <div className="max-w-[420px] text-center">
          <CircleUserRound className="mx-auto h-7 w-7 text-[#a0a0a0]" />
          <h1 className="mt-3 text-[16px] font-medium text-[#303030]">
            Relationship unavailable
          </h1>
          <p className="mt-1 text-[13px] leading-5 text-[#777777]">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => router.back()}
            className="mt-4 h-[30px] rounded-[7px] border border-[#dedede] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5]"
          >
            Back to relationships
          </button>
        </div>
      </div>
    );
  }

  const renderMainContent = () => {
    if (activeTab === "overview") {
      const summaryIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.opportunitySummary &&
        !relationship.whyTheyMatch;
      const identityIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.whoTheyAre &&
        (!relationship.whoTheyAre ||
          /^(reddit user|reddit user active in r\/)/i.test(
            relationship.whoTheyAre,
          ));
      const needIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.likelyNeed &&
        !relationship.likelyNeed;
      const valueIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.possibleValue &&
        !relationship.possibleValue;
      const approachIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.suggestedApproach &&
        (!relationship.nextStep ||
          /^(review this opportunity|review relationship)$/i.test(
            relationship.nextStep,
          ));

      return (
        <div className="flex flex-col gap-[18px] px-[6px]">
          {relationship.nextStep &&
          !approachIsLoading &&
          !suggestionDismissed &&
          !suggestedTaskAlreadyExists &&
          !/no action|maintain relationship/i.test(relationship.nextStep) ? (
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

                {showTaskExplanation &&
                typeof document !== "undefined"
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
                        icon={<UserRound className="h-3.5 w-3.5" />}
                        label="Assignee"
                      >
                        <span className="inline-flex min-w-0 items-center gap-[8px]">
                          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#8d8d8d] text-[8px] font-medium text-white">
                            E
                          </span>
                          <span className="truncate">Elisabeth Bangoura</span>
                        </span>
                      </SuggestionInfoRow>

                      <SuggestionInfoRow
                        icon={<CircleUserRound className="h-3.5 w-3.5" />}
                        label="Related records"
                      >
                        <span className="inline-flex min-w-0 items-center gap-[8px]">
                          <PersonAvatar
                            relationship={relationship}
                            size={16}
                          />
                          <span className="truncate">
                            {relationship.displayName}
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
                        {latestConversationItem
                          ? "Latest Reddit conversation"
                          : relationship.source}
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
              title="Opportunity summary"
              action={
                opportunityResultId ? (
                  <button
                    type="button"
                    onClick={() =>
                      void refreshOpportunityAnalysis()
                    }
                    disabled={analysisLoading}
                    className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030] disabled:opacity-50"
                  >
                    {analysisLoading ? (
                      <LoaderCircle className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {analysisLoading
                      ? "Analyzing"
                      : "Refresh analysis"}
                  </button>
                ) : null
              }
            />
            {analysisError &&
            !opportunityAnalysis &&
            !relationship.whyTheyMatch &&
            !relationship.likelyNeed &&
            !relationship.possibleValue ? (
              <div className="mb-3 rounded-[7px] border border-[#ead6d6] bg-[#fff8f8] px-3 py-2 text-[12px] leading-5 text-[#a05252]">
                {analysisError}
              </div>
            ) : null}
            {summaryIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {summary}
              </p>
            )}
          </section>

          <section>
            <SectionHeader title="Relationship context" />

            <div className="overflow-hidden rounded-[8px] border border-[#F5F5F5] bg-white">
              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Previous interaction
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {previousInteractionLabel}
                </span>
              </div>

              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-t border-[#F5F5F5] px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Relationship
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {relationshipSaved ? relationship.stage : "Not saved"}
                </span>
              </div>

              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-t border-[#F5F5F5] px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Last contacted
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {lastContactedLabel}
                </span>
              </div>
            </div>
          </section>

          <section>
            <SectionHeader title="Who this person appears to be" />
            {identityIsLoading ? (
              <AnalysisTextSkeleton lines={2} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityAnalysis?.whoTheyAre ||
                  relationship.whoTheyAre ||
                  "Bantico has not captured enough public information to identify this person yet."}
              </p>
            )}
          </section>

          <section>
            <SectionHeader title="What this person may need" />
            {needIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityAnalysis?.likelyNeed ||
                  opportunityNeed ||
                  "Bantico has not captured enough public context yet to explain what this person may need."}
              </p>
            )}
          </section>

          {relationship.latestEvidenceTitle || relationship.lastMessage ? (
            <section>
              <SectionHeader title="Latest evidence" />
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relationship.latestEvidenceTitle || relationship.lastMessage}
              </p>
              {relationship.latestEvidenceUrl ? (
                <a
                  href={
                    relationship.latestEvidenceUrl.startsWith("/")
                      ? `https://www.reddit.com${relationship.latestEvidenceUrl}`
                      : relationship.latestEvidenceUrl
                  }
                  target="_blank"
                  rel="noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-[12px] text-[#4b70a5] hover:underline"
                >
                  Open on Reddit
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
            </section>
          ) : null}

          <section>
            <SectionHeader title="What this opportunity could become" />
            {valueIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityAnalysis?.possibleValue || opportunityValue}
              </p>
            )}
          </section>

          <section>
            <SectionHeader title="Suggested approach" />
            {approachIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityAnalysis?.suggestedApproach ||
                  relationship.nextStep ||
                  "Review the public evidence before deciding whether to engage."}
              </p>
            )}
          </section>

          <section>
            <SectionHeader
              title="Upcoming meetings"
              action={
                <button
                  type="button"
                  className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                >
                  See all
                </button>
              }
            />
            <EmptyRow>No upcoming meetings</EmptyRow>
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
            <SectionHeader title="Activity" />
            <Timeline items={timeline} relationship={relationship} compact />
          </section>
        </div>
      );
    }

    if (activeTab === "activity") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Activity" />
          <Timeline items={timeline} relationship={relationship} />
        </div>
      );
    }

    if (activeTab === "messages") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Conversations" />
          <Timeline
            items={timeline.filter((item) => item.kind === "message")}
            relationship={relationship}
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

    if (activeTab === "notes") {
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
    }

    return (
      <div className="flex min-h-[320px] items-center justify-center px-[6px] text-center">
        <div>
          <FileText className="mx-auto h-6 w-6 text-[#aaaaaa]" />
          <div className="mt-3 text-[13px] font-medium text-[#666666]">
            No files
          </div>
          <div className="mt-1 text-[12px] text-[#999999]">
            Files shared by this relationship will appear here.
          </div>
        </div>
      </div>
    );
  };

  return (
    <main
      className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030] md:ml-[248px] md:w-[calc(100%_-_248px)]"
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
                const label = tab.id === "messages" ? "Conversations" : tab.label;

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
                await navigator.clipboard.writeText(window.location.href);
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
                  {relationship.displayName}
                </h1>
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
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#edf8ef] px-2 py-0.5 text-[10px] font-medium text-[#3f7d4c]">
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
                      : "Bantico will write a personalized reply here…"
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
                      onClick={() => void generateOpportunityReply(true)}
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
                          : "Review the draft before posting it on Reddit."}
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
                    onClick={() => void generateOpportunityReply(true)}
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
            Opportunity details
          </span>
          <button
            type="button"
            aria-label="Collapse relationship details"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          <div className="py-[9px]">
            <DetailRow icon={<UserRound className="h-3.5 w-3.5" />} label="Name">
              <EditableDetailValue
                value={relationship.displayName}
                placeholder="Set name"
                onSave={(value) => saveRelationshipField("displayName", value)}
              />
            </DetailRow>

            <DetailRow icon={<Zap className="h-3.5 w-3.5" />} label="Intent">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationship.intent}
              </div>
            </DetailRow>

            <DetailRow
              icon={<CircleUserRound className="h-3.5 w-3.5" />}
              label="Match score"
            >
              <MatchScoreBars
                score={relationship.matchScore}
              />
            </DetailRow>

            <DetailRow icon={<Globe2 className="h-3.5 w-3.5" />} label="Source">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationship.source}
              </div>
            </DetailRow>

            <DetailRow icon={<ExternalLink className="h-3.5 w-3.5" />} label="Reddit">
              <a
                href={relationship.profileUrl}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[28px] items-center gap-1 rounded-[6px] px-[6px] text-[12px] text-[#4b70a5] hover:bg-black/[0.035]"
              >
                <span className="min-w-0 flex-1 truncate">
                  u/{relationship.redditUsername}
                </span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </DetailRow>

            <DetailRow icon={<Activity className="h-3.5 w-3.5" />} label="Discovered">
              <div className="px-[6px] text-[12px] text-[#505050]">
                {formatRelativeTime(relationship.createdAtMs)}
              </div>
            </DetailRow>

            <DetailRow icon={<CalendarDays className="h-3.5 w-3.5" />} label="Next step">
              <EditableDetailValue
                value={
                  opportunityAnalysis?.suggestedApproach ||
                  (relationship.nextStep === "Review relationship"
                    ? "Review this opportunity"
                    : relationship.nextStep)
                }
                placeholder="Set next step"
                onSave={(value) => saveRelationshipField("nextStep", value)}
              />
            </DetailRow>

            <DetailRow icon={<MapPin className="h-3.5 w-3.5" />} label="Location">
              <EditableDetailValue
                value={relationship.location}
                placeholder="Set location"
                onSave={(value) => saveRelationshipField("location", value)}
              />
            </DetailRow>
          </div>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Lists</span>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowListMenu((current) => !current)}
                  className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>

                {showListMenu ? (
                  <div className="absolute right-0 top-[30px] z-50 w-[230px] rounded-[9px] border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                    <div className="px-2 py-1.5 text-[11px] font-medium text-[#888888]">
                      Add to list
                    </div>
                    {allLists.length ? (
                      allLists.map((list) => {
                        const selected = selectedListIds.includes(list.id);

                        return (
                          <button
                            key={list.id}
                            type="button"
                            onClick={() => void toggleList(list)}
                            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                          >
                            <span
                              className={cn(
                                "flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border",
                                selected
                                  ? "border-[#8172f4] bg-[#8172f4] text-white"
                                  : "border-[#d5d5d5] bg-white text-transparent",
                              )}
                            >
                              <Check className="h-2.5 w-2.5" />
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {list.name}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-2 py-3 text-[11px] leading-4 text-[#999999]">
                        No custom relationship lists yet.
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="px-[14px]">
              {selectedLists.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedLists.map((list) => (
                    <button
                      key={list.id}
                      type="button"
                      onClick={() => void toggleList(list)}
                      className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#dddddd] bg-white px-2 text-[11px] text-[#505050] hover:bg-[#f5f5f5]"
                    >
                      <ListPlus className="h-3 w-3" />
                      {list.name}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[#aaaaaa]">No lists</div>
              )}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Contact details</span>
            </div>

            <DetailRow icon={<AtSign className="h-3.5 w-3.5" />} label="Email">
              <EditableDetailValue
                value={relationship.email}
                placeholder="Add email"
                type="email"
                onSave={(value) => saveRelationshipField("email", value)}
              />
            </DetailRow>

            <DetailRow icon={<Mail className="h-3.5 w-3.5" />} label="Phone">
              <EditableDetailValue
                value={relationship.phone}
                placeholder="Add phone"
                type="tel"
                onSave={(value) => saveRelationshipField("phone", value)}
              />
            </DetailRow>

            <DetailRow icon={<Building2 className="h-3.5 w-3.5" />} label="Company">
              <EditableDetailValue
                value={relationship.company}
                placeholder="Add company"
                onSave={(value) => saveRelationshipField("company", value)}
              />
            </DetailRow>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Meetings</span>
              <button type="button" className="text-[11px] text-[#777777] hover:text-[#303030]">See all</button>
            </div>
            <div className="px-[14px] text-[12px] text-[#aaaaaa]">No meetings</div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Tasks</span>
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