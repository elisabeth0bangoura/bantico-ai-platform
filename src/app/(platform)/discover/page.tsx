"use client";

import type { ComponentType, FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import {
  ArrowRight,
  BookmarkPlus,
  Check,
  Clock3,
  ChevronRight,
  MessageCircle,
  MessageSquareText,
  History,
  ExternalLink,
  Link2,
  ListPlus,
  LoaderCircle,
  Paperclip,
  Plus,
  SlidersHorizontal,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { Send12 } from "reicon-react";


const REDDIT_SEARCH_ENDPOINT =
  "https://searchredditpostsfromzernio-d75swaux4a-ew.a.run.app";

const REDDIT_PROFILE_ENRICHMENT_ENDPOINT =
  "https://enrichredditprofiles-d75swaux4a-ew.a.run.app";

type RedditPost = {
  id: string;
  fullname?: string;
  title: string;
  selftext: string;
  author: string | null;
  subreddit: string | null;
  permalink: string | null;
  url: string | null;
  score: number;
  numComments: number;
  createdUtc: number | null;
  subredditIconUrl?: string | null;
  subredditIconImg?: string | null;
  communityIcon?: string | null;
  authorAvatarUrl?: string | null;
  authorSnoovatarImg?: string | null;
  authorIconImg?: string | null;
  authorAvatarType?: "snoovatar" | "icon" | null;
  authorProfileStatus?:
    | "pending"
    | "enriched"
    | "no_avatar"
    | "temporarily_unavailable"
    | "not_found"
    | "unavailable";
  iconImg?: string | null;
  snoovatarImg?: string | null;
  avatar?: string | null;
  authorDisplayName?: string | null;
  authorProfileUrl?: string | null;
  authorProfile?: {
    username?: string | null;
    displayName?: string | null;
    title?: string | null;
    publicDescription?: string | null;
    avatarUrl?: string | null;
    iconImg?: string | null;
    snoovatarImg?: string | null;
    profileUrl?: string | null;
    totalKarma?: number | null;
    accountAgeDays?: number | null;
    subreddit?: {
      iconImg?: string | null;
    } | null;
  } | null;
  relevanceScore?: number | null;
  relevanceReason?: string | null;
  matchesOriginalIntent?: boolean;
  matchedQueries?: string[];
};

type RedditSearchResponse = {
  success: boolean;
  searchId: string;
  query: string;
  subreddit: string | null;
  sort: string;
  resultCount: number;
  posts: RedditPost[];
  pagination?: {
    after?: string | null;
    before?: string | null;
  };
};

type RedditProfileEnrichmentItem = {
  username: string | null;
  status:
    | "enriched"
    | "no_avatar"
    | "temporarily_unavailable"
    | "not_found";
  authorAvatarUrl?: string | null;
  authorSnoovatarImg?: string | null;
  authorIconImg?: string | null;
  authorAvatarType?: "snoovatar" | "icon" | null;
  authorProfileUrl?: string | null;
  authorDisplayName?: string | null;
  authorProfile?: RedditPost["authorProfile"];
};

type RedditProfileEnrichmentResponse = {
  success: boolean;
  profiles: RedditProfileEnrichmentItem[];
};


function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function createTrackedSearchName(value: string) {
  let name = value.trim().replace(/\s+/g, " ");

  name = name
    .replace(/^(find me|show me|search for|find|show)\s+/i, "")
    .replace(
      /^(reddit\s+)?(posts?|conversations?|people|users?|leads?)\s+(where|who|that|showing|about)\s+/i,
      "",
    )
    .replace(/\s+(on|from)\s+reddit\s*$/i, "")
    .trim();

  if (!name) return "Tracked search";

  const maximumLength = 54;

  if (name.length > maximumLength) {
    const shortened = name.slice(0, maximumLength + 1);
    const lastSpace = shortened.lastIndexOf(" ");
    name = `${shortened.slice(0, lastSpace > 28 ? lastSpace : maximumLength).trim()}…`;
  }

  return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

function createTrackedResultDocumentId(post: RedditPost) {
  return encodeURIComponent(
    String(post.id || post.fullname || post.permalink || post.url || "result"),
  );
}

function buildTrackedResultData({
  post,
  searchId,
  searchQuery,
}: {
  post: RedditPost;
  searchId: string;
  searchQuery: string;
}) {
  const relevanceScore = Number(post.relevanceScore);

  return {
    searchId,
    searchQuery,
    platform: "reddit",
    source: "discover",
    postId: post.id,
    fullname: post.fullname || null,
    personKey: post.author
      ? `reddit:${post.author.toLowerCase()}`
      : null,
    redditUsername: post.author || null,
    authorDisplayName:
      post.authorDisplayName ||
      post.authorProfile?.displayName ||
      post.author ||
      null,
    authorProfileUrl:
      post.authorProfileUrl ||
      post.authorProfile?.profileUrl ||
      (post.author
        ? `https://www.reddit.com/user/${encodeURIComponent(post.author)}`
        : null),
    authorAvatarUrl:
      getPostAvatarCandidate(post) || null,
    title: post.title || "",
    text: (post.selftext || "").slice(0, 12000),
    subreddit: post.subreddit || null,
    subredditIconUrl:
      normalizeRedditImageUrl(
        post.subredditIconUrl ||
          post.subredditIconImg ||
          post.communityIcon ||
          null,
      ) || null,
    postUrl: getRedditPostUrl(post),
    redditScore: Number.isFinite(Number(post.score))
      ? Number(post.score)
      : 0,
    commentCount: Number.isFinite(Number(post.numComments))
      ? Number(post.numComments)
      : 0,
    createdUtc: post.createdUtc || null,
    relevanceScore: Number.isFinite(relevanceScore)
      ? relevanceScore
      : null,
    relevanceReason: post.relevanceReason || null,
    matchesOriginalIntent:
      post.matchesOriginalIntent === true,
    matchedQueries: Array.isArray(post.matchedQueries)
      ? post.matchedQueries
      : [],
    status: "new",
    updatedAt: serverTimestamp(),
    savedAt: serverTimestamp(),
  };
}

function getCallableErrorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;

  const value = payload as {
    error?: { message?: string };
    message?: string;
  };

  return value.error?.message || value.message || fallback;
}

async function resolveZernioAccountId(uid: string) {
  const urlAccountId = new URLSearchParams(window.location.search)
    .get("accountId")
    ?.trim();

  if (urlAccountId) return urlAccountId;

  const storedAccountId = window.localStorage
    .getItem("zernioRedditAccountId")
    ?.trim();

  if (storedAccountId) return storedAccountId;

  const syncSnapshot = await getDoc(
    doc(db, "users", uid, "integrationSyncs", "zernioReddit"),
  );

  const syncAccountId = syncSnapshot.exists()
    ? syncSnapshot.data().requestedAccountId
    : null;

  if (typeof syncAccountId === "string" && syncAccountId.trim()) {
    window.localStorage.setItem(
      "zernioRedditAccountId",
      syncAccountId.trim(),
    );

    return syncAccountId.trim();
  }

  const chatsSnapshot = await getDocs(
    firestoreQuery(
      collection(db, "users", uid, "redditChats"),
      limit(1),
    ),
  );

  const chatAccountId = chatsSnapshot.docs[0]?.data()?.zernioAccountId;

  if (typeof chatAccountId === "string" && chatAccountId.trim()) {
    window.localStorage.setItem(
      "zernioRedditAccountId",
      chatAccountId.trim(),
    );

    return chatAccountId.trim();
  }

  throw new Error(
    "No connected Zernio Reddit account was found. Connect Reddit first, then try the search again.",
  );
}

function getRedditPostUrl(post: RedditPost) {
  if (post.permalink) {
    return post.permalink.startsWith("http")
      ? post.permalink
      : `https://www.reddit.com${post.permalink}`;
  }

  return post.url || "https://www.reddit.com";
}

function formatRedditDate(createdUtc: number | null) {
  if (!createdUtc) return "";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(createdUtc * 1000));
}

const suggestedSearches = [
  "Find Reddit posts where founders are asking how to get customers",
  "Find people asking for a CRM or outreach tool recommendation",
  "Find freelancers who need help finding clients",
  "Find conversations showing strong buying intent",
];

type AttentionConversation = {
  id: string;
  title: string;
  username: string;
  subreddit: string;
  postUrl: string | null;
  trackedSearchId: string;
  trackedSearchName: string;
  score: number;
  reason: string;
  createdAtMs: number;
  subredditAvatarUrl: string | null;
  authorAvatarUrl: string | null;
};

type AttentionPerson = {
  id: string;
  username: string;
  profileUrl: string | null;
  trackedSearchId: string;
  score: number;
  reason: string;
  createdAtMs: number;
  avatarUrl: string | null;
};

type AttentionFollowUp = {
  id: string;
  username: string;
  action: string;
  detail: string;
  href: string;
  priority: number;
  createdAtMs: number;
  avatarUrl: string | null;
};

type AttentionData = {
  conversations: AttentionConversation[];
  people: AttentionPerson[];
  followUps: AttentionFollowUp[];
};

type AttentionCardItem = {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: "purple" | "blue" | "green" | "orange" | "neutral";
  kind: "conversation" | "person" | "followup";
  avatarUrl?: string | null;
  fallbackAvatarUrl: string;
  avatarAlt: string;
  onClick: () => void;
};

const EMPTY_ATTENTION_DATA: AttentionData = {
  conversations: [],
  people: [],
  followUps: [],
};

const REDDIT_BRAND_AVATAR_URL =
  "https://www.redditstatic.com/desktop2x/img/favicon/android-icon-192x192.png";

const subredditAvatarCache = new Map<string, string>();

function getRedditDefaultAvatar(username: string) {
  const normalized = username.replace(/^u\//i, "").trim() || "reddit";
  let hash = 0;

  for (const character of normalized) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function readNestedStoredString(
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

    const result = readStoredString(current);
    if (result) return result;
  }

  return "";
}

function normalizeAttentionImageUrl(value: unknown) {
  const normalized = readStoredString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!normalized) return "";
  if (normalized.startsWith("//")) return `https:${normalized}`;
  if (/^http:\/\//i.test(normalized)) {
    return normalized.replace(/^http:\/\//i, "https://");
  }

  return normalized;
}

function extractStoredAuthorAvatar(data: Record<string, unknown>) {
  return normalizeAttentionImageUrl(
    readNestedStoredString(data, [
      ["authorSnoovatarImg"],
      ["authorAvatarUrl"],
      ["authorIconImg"],
      ["avatarUrl"],
      ["avatar"],
      ["authorProfile", "snoovatarImg"],
      ["authorProfile", "avatarUrl"],
      ["authorProfile", "iconImg"],
      ["profile", "avatarUrl"],
    ]),
  );
}

function extractStoredSubredditAvatar(data: Record<string, unknown>) {
  return normalizeAttentionImageUrl(
    readNestedStoredString(data, [
      ["subredditIconUrl"],
      ["subredditIconImg"],
      ["communityIcon"],
      ["subredditAvatarUrl"],
      ["subreddit", "iconUrl"],
      ["subreddit", "icon_img"],
      ["subreddit", "community_icon"],
      ["subredditData", "icon_img"],
      ["subredditData", "community_icon"],
    ]),
  );
}

function extractStoredRelationshipAvatar(data: Record<string, unknown>) {
  return normalizeAttentionImageUrl(
    readNestedStoredString(data, [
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
      ["participant", "avatar"],
      ["participant", "avatarUrl"],
      ["participant", "imageUrl"],
      ["participant", "photo"],
      ["participant", "profilePicture"],
      ["participant", "iconImg"],
      ["user", "avatar"],
      ["user", "avatarUrl"],
      ["user", "profilePicture"],
      ["profile", "avatar"],
      ["profile", "avatarUrl"],
    ]),
  );
}

async function fetchSubredditAvatar(subreddit: string) {
  const normalized = subreddit.replace(/^r\//i, "").trim().toLowerCase();

  if (!normalized || normalized === "reddit") {
    return REDDIT_BRAND_AVATAR_URL;
  }

  const cached = subredditAvatarCache.get(normalized);
  if (cached) return cached;

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(
      `https://www.reddit.com/r/${encodeURIComponent(normalized)}/about.json?raw_json=1`,
      {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      },
    );

    if (!response.ok) throw new Error("Subreddit profile could not be loaded.");

    const payload = (await response.json()) as {
      data?: {
        icon_img?: string;
        community_icon?: string;
        header_img?: string;
      };
    };

    const icon = normalizeAttentionImageUrl(
      payload.data?.icon_img ||
        payload.data?.community_icon ||
        payload.data?.header_img ||
        "",
    );
    const resolved = icon || REDDIT_BRAND_AVATAR_URL;

    subredditAvatarCache.set(normalized, resolved);
    return resolved;
  } catch {
    subredditAvatarCache.set(normalized, REDDIT_BRAND_AVATAR_URL);
    return REDDIT_BRAND_AVATAR_URL;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function readStoredString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readStoredNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function readStoredMessage(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;

  return (
    readStoredString(record.message) ||
    readStoredString(record.text) ||
    readStoredString(record.body) ||
    readStoredString(record.content)
  );
}

function toStoredMilliseconds(value: unknown) {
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

function formatAttentionRelativeTime(timestamp: number) {
  if (!timestamp) return "Recently";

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

function getStoredTrackedSearchName(
  data: Record<string, unknown>,
  fallback: string,
) {
  return (
    readStoredString(data.sidebarLabel) ||
    readStoredString(data.name) ||
    readStoredString(data.title) ||
    readStoredString(data.label) ||
    createTrackedSearchName(readStoredString(data.query)) ||
    fallback
  );
}

function getAttentionResultTimestamp(data: Record<string, unknown>) {
  const createdUtc = readStoredNumber(data.createdUtc);

  return (
    (createdUtc ? createdUtc * 1000 : 0) ||
    toStoredMilliseconds(data.savedAt) ||
    toStoredMilliseconds(data.fetchedAt) ||
    toStoredMilliseconds(data.updatedAt)
  );
}

function isRedditSystemUsername(username: string) {
  const normalized = username.toLowerCase();

  return (
    !normalized ||
    normalized.startsWith("#") ||
    normalized === "reddit" ||
    normalized === "redditadmin" ||
    normalized === "automoderator" ||
    normalized === "[deleted]"
  );
}

async function loadAttentionData(uid: string): Promise<AttentionData> {
  const trackedSearchSnapshot = await getDocs(
    collection(db, "users", uid, "trackedSearches"),
  );

  const trackedSearches = trackedSearchSnapshot.docs
    .map((trackedSearchDocument) => {
      const data = trackedSearchDocument.data() as Record<string, unknown>;
      const status = readStoredString(data.status).toLowerCase();

      return {
        id: trackedSearchDocument.id,
        data,
        status,
        updatedAt:
          toStoredMilliseconds(data.updatedAt) ||
          toStoredMilliseconds(data.createdAt),
      };
    })
    .filter(
      (trackedSearch) =>
        trackedSearch.data.isActive !== false &&
        trackedSearch.status !== "paused" &&
        trackedSearch.status !== "deleted" &&
        trackedSearch.status !== "archived",
    )
    .sort((first, second) => second.updatedAt - first.updatedAt)
    .slice(0, 8);

  const trackedResultGroups = await Promise.all(
    trackedSearches.map(async (trackedSearch) => {
      const resultsSnapshot = await getDocs(
        firestoreQuery(
          collection(
            db,
            "users",
            uid,
            "trackedSearches",
            trackedSearch.id,
            "results",
          ),
          limit(30),
        ),
      );

      return {
        trackedSearch,
        results: resultsSnapshot.docs,
      };
    }),
  );

  const conversationMap = new Map<string, AttentionConversation>();

  for (const group of trackedResultGroups) {
    const trackedSearchName = getStoredTrackedSearchName(
      group.trackedSearch.data,
      "Tracked search",
    );

    for (const resultDocument of group.results) {
      const data = resultDocument.data() as Record<string, unknown>;
      const username =
        readStoredString(data.redditUsername) ||
        readStoredString(data.author) ||
        "Reddit user";
      const postId =
        readStoredString(data.postId) ||
        readStoredString(data.fullname) ||
        resultDocument.id;
      const title =
        readStoredString(data.title) ||
        readStoredString(data.text).slice(0, 110) ||
        "New Reddit conversation";
      const score = Math.max(
        0,
        Math.min(100, readStoredNumber(data.relevanceScore)),
      );
      const createdAtMs = getAttentionResultTimestamp(data);
      const postUrl =
        readStoredString(data.postUrl) ||
        readStoredString(data.url) ||
        null;
      const authorAvatarUrl = extractStoredAuthorAvatar(data) || null;
      const subredditAvatarUrl = extractStoredSubredditAvatar(data) || null;
      const key = postId.toLowerCase();
      const candidate: AttentionConversation = {
        id: `${group.trackedSearch.id}:${resultDocument.id}`,
        title,
        username,
        subreddit: readStoredString(data.subreddit) || "reddit",
        postUrl,
        trackedSearchId: group.trackedSearch.id,
        trackedSearchName,
        score,
        reason:
          readStoredString(data.relevanceReason) ||
          `Matched ${trackedSearchName}`,
        createdAtMs,
        subredditAvatarUrl,
        authorAvatarUrl,
      };
      const existing = conversationMap.get(key);

      if (
        !existing ||
        candidate.createdAtMs > existing.createdAtMs ||
        candidate.score > existing.score
      ) {
        conversationMap.set(key, candidate);
      }
    }
  }

  const topConversations = [...conversationMap.values()]
    .sort((first, second) => {
      const timeDifference = second.createdAtMs - first.createdAtMs;
      return timeDifference || second.score - first.score;
    })
    .slice(0, 3);

  const conversations = await Promise.all(
    topConversations.map(async (conversation) => ({
      ...conversation,
      subredditAvatarUrl:
        conversation.subredditAvatarUrl ||
        (await fetchSubredditAvatar(conversation.subreddit)),
    })),
  );

  const peopleMap = new Map<string, AttentionPerson>();

  for (const conversation of conversationMap.values()) {
    if (isRedditSystemUsername(conversation.username)) continue;

    const key = conversation.username.toLowerCase();
    const candidate: AttentionPerson = {
      id: key,
      username: conversation.username,
      profileUrl: `https://www.reddit.com/user/${encodeURIComponent(
        conversation.username.replace(/^u\//i, ""),
      )}`,
      trackedSearchId: conversation.trackedSearchId,
      score: conversation.score,
      reason: conversation.reason,
      createdAtMs: conversation.createdAtMs,
      avatarUrl:
        conversation.authorAvatarUrl ||
        getRedditDefaultAvatar(conversation.username),
    };
    const existing = peopleMap.get(key);

    if (
      !existing ||
      candidate.score > existing.score ||
      candidate.createdAtMs > existing.createdAtMs
    ) {
      peopleMap.set(key, candidate);
    }
  }

  const people = [...peopleMap.values()]
    .sort((first, second) => {
      const scoreDifference = second.score - first.score;
      return scoreDifference || second.createdAtMs - first.createdAtMs;
    })
    .slice(0, 3);

  const relationshipsSnapshot = await getDocs(
    firestoreQuery(
      collection(db, "users", uid, "redditChats"),
      limit(60),
    ),
  );

  const followUps = relationshipsSnapshot.docs
    .map((relationshipDocument): AttentionFollowUp | null => {
      const data = relationshipDocument.data() as Record<string, unknown>;
      const username = (
        readStoredString(data.participantName) ||
        readStoredString(data.participantId) ||
        readStoredString(data.redditUsername)
      ).replace(/^u\//i, "");

      if (isRedditSystemUsername(username)) return null;

      const lastMessageValue = data.lastMessage;
      const lastMessageRecord =
        lastMessageValue && typeof lastMessageValue === "object"
          ? (lastMessageValue as Record<string, unknown>)
          : {};
      const lastMessage =
        readStoredMessage(lastMessageValue) ||
        readStoredString(data.preview);
      const direction = (
        readStoredString(lastMessageRecord.direction) ||
        readStoredString(data.lastMessageDirection) ||
        readStoredString(data.direction)
      ).toLowerCase();
      const outgoing = /outgoing|outbound|sent|self/.test(direction);
      const lastActivityAt =
        toStoredMilliseconds(data.lastMessageAt) ||
        toStoredMilliseconds(data.lastMessageTimestamp) ||
        toStoredMilliseconds(lastMessageRecord.createdAt) ||
        toStoredMilliseconds(lastMessageRecord.sentAt) ||
        toStoredMilliseconds(lastMessageRecord.timestamp) ||
        toStoredMilliseconds(data.updatedAt) ||
        toStoredMilliseconds(data.createdAt);
      const ageDays = lastActivityAt
        ? (Date.now() - lastActivityAt) / 86_400_000
        : 0;
      const storedNextStep =
        readStoredString(data.nextStep) ||
        readStoredString(data.recommendedAction) ||
        readStoredString(data.nextAction);
      const normalizedStoredStep = storedNextStep.toLowerCase();
      const stage =
        readStoredString(data.stage) ||
        readStoredString(data.relationshipStage) ||
        readStoredString(data.salesStage) ||
        "Relationship";

      if (/unqualified|customer/.test(stage.toLowerCase())) return null;

      let action = storedNextStep;
      let priority = 0;

      if (
        action &&
        /waiting for reply|no action|maintain relationship/.test(
          normalizedStoredStep,
        )
      ) {
        action = "";
      }

      if (action) {
        priority = 3;
      } else if (!outgoing && lastMessage) {
        action = "Reply";
        priority = 4;
      } else if (outgoing && ageDays >= 3) {
        action = "Follow up";
        priority = 2;
      } else {
        return null;
      }

      return {
        id: relationshipDocument.id,
        username,
        action,
        detail: `${stage} · ${formatAttentionRelativeTime(lastActivityAt)}`,
        href: `/records/people/${encodeURIComponent(
          relationshipDocument.id,
        )}`,
        priority,
        createdAtMs: lastActivityAt,
        avatarUrl:
          extractStoredRelationshipAvatar(data) ||
          getRedditDefaultAvatar(username),
      };
    })
    .filter(
      (followUp): followUp is AttentionFollowUp => Boolean(followUp),
    )
    .sort((first, second) => {
      const priorityDifference = second.priority - first.priority;
      return priorityDifference || first.createdAtMs - second.createdAtMs;
    })
    .slice(0, 3);

  return {
    conversations,
    people,
    followUps,
  };
}

function getAuthorInitials(author: string | null) {
  if (!author) return "R";

  const parts = author
    .split(/[\s_-]+/)
    .filter(Boolean)
    .slice(0, 2);

  if (parts.length > 1) {
    return parts.map((part) => part[0]?.toUpperCase()).join("");
  }

  return author.slice(0, 2).toUpperCase();
}

function normalizeRedditImageUrl(value?: string | null) {
  if (!value) return null;

  return value
    .replace(/&amp;/g, "&")
    .replace(/^http:\/\//i, "https://")
    .trim();
}

function getPostAvatarCandidate(post: RedditPost) {
  return normalizeRedditImageUrl(
    post.authorSnoovatarImg ||
      post.authorProfile?.snoovatarImg ||
      post.authorAvatarUrl ||
      post.authorProfile?.avatarUrl ||
      post.authorIconImg ||
      post.authorProfile?.iconImg ||
      post.authorProfile?.subreddit?.iconImg ||
      post.iconImg ||
      post.snoovatarImg ||
      post.avatar,
  );
}

function RedditAuthorAvatar({
  post,
  size = 34,
}: {
  post: RedditPost;
  size?: number;
}) {
  const avatarUrl = getPostAvatarCandidate(post);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [avatarUrl]);

  if (avatarUrl && !failed) {
    const isSnoovatar =
      post.authorAvatarType === "snoovatar" ||
      avatarUrl ===
        normalizeRedditImageUrl(
          post.authorProfile?.snoovatarImg,
        ) ||
      avatarUrl ===
        normalizeRedditImageUrl(
          post.authorSnoovatarImg,
        );

    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl}
        alt={post.author ? `u/${post.author} profile` : "Reddit profile"}
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={cn(
          "relative z-10 shrink-0 rounded-full bg-[#efefef] shadow-[0_0_0_3px_#FAFAFA]",
          isSnoovatar
            ? "object-contain p-[2px]"
            : "object-cover",
        )}
        style={{ width: size, height: size }}
      />
    );
  }

  const fallbackAvatarNumber = post.author
    ? ([...post.author].reduce((total, character) => total + character.charCodeAt(0), 0) % 7) + 1
    : 1;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${fallbackAvatarNumber}.png`}
      alt={post.author ? `u/${post.author} Reddit avatar` : "Reddit user avatar"}
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      className="relative z-10 shrink-0 rounded-full bg-[#efefef] object-cover shadow-[0_0_0_3px_#FAFAFA]"
      style={{ width: size, height: size }}
    />
  );
}

function chunkValues<T>(values: T[], size: number) {
  const chunks: T[][] = [];

  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }

  return chunks;
}

async function requestRedditProfileBatch({
  idToken,
  usernames,
}: {
  idToken: string;
  usernames: string[];
}) {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const response = await fetch(
      REDDIT_PROFILE_ENRICHMENT_ENDPOINT,
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          data: { usernames },
        }),
      },
    );

    const payload = (await response.json()) as {
      result?: RedditProfileEnrichmentResponse;
      data?: RedditProfileEnrichmentResponse;
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(
        getCallableErrorMessage(
          payload,
          "Reddit profile enrichment failed.",
        ),
      );
    }

    const result = payload.result || payload.data;
    return Array.isArray(result?.profiles)
      ? result.profiles
      : [];
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function enrichRedditProfilesInBackground({
  idToken,
  posts,
  onBatch,
}: {
  idToken: string;
  posts: RedditPost[];
  onBatch: (
    profiles: RedditProfileEnrichmentItem[],
  ) => void;
}) {
  const usernames = [
    ...new Set(
      posts
        .map((post) => post.author?.trim())
        .filter(
          (username): username is string =>
            Boolean(username),
        ),
    ),
  ];

  for (const batch of chunkValues(usernames, 8)) {
    try {
      const profiles =
        await requestRedditProfileBatch({
          idToken,
          usernames: batch,
        });

      onBatch(profiles);
    } catch (error) {
      console.warn(
        "Could not enrich a Reddit profile batch",
        error,
      );

      onBatch(
        batch.map((username) => ({
          username,
          status: "temporarily_unavailable",
        })),
      );
    }

    await new Promise((resolve) => {
      window.setTimeout(resolve, 150);
    });
  }
}


function emitRedditProfileAction(
  action: "add_relationship" | "add_watchlist" | "add_list",
  post: RedditPost,
  listName?: string,
) {
  window.dispatchEvent(
    new CustomEvent("bantico:reddit-profile-action", {
      detail: {
        action,
        listName: listName || null,
        author: post.author,
        profileUrl:
          post.authorProfileUrl ||
          post.authorProfile?.profileUrl ||
          (post.author
            ? `https://www.reddit.com/user/${encodeURIComponent(post.author)}`
            : null),
        post,
      },
    }),
  );
}

function RedditProfileHoverCard({
  post,
  open,
  onEnter,
  onLeave,
}: {
  post: RedditPost;
  open: boolean;
  onEnter: () => void;
  onLeave: () => void;
}) {
  const [relationshipAdded, setRelationshipAdded] = useState(false);
  const [watching, setWatching] = useState(false);
  const [showLists, setShowLists] = useState(false);
  const [selectedList, setSelectedList] = useState<string | null>(null);

  if (!open) return null;

  const username = post.author ? `u/${post.author}` : "Reddit user";
  const displayName =
    post.authorDisplayName ||
    post.authorProfile?.displayName ||
    post.authorProfile?.title ||
    null;
  const description = post.authorProfile?.publicDescription?.trim() || null;
  const profileUrl =
    post.authorProfileUrl ||
    post.authorProfile?.profileUrl ||
    (post.author
      ? `https://www.reddit.com/user/${encodeURIComponent(post.author)}`
      : "https://www.reddit.com");

  function addToRelationship() {
    setRelationshipAdded(true);
    emitRedditProfileAction("add_relationship", post);
  }

  function toggleWatchlist() {
    setWatching((current) => {
      const next = !current;
      if (next) emitRedditProfileAction("add_watchlist", post);
      return next;
    });
  }

  function chooseList(listName: string) {
    setSelectedList(listName);
    setShowLists(false);
    emitRedditProfileAction("add_list", post, listName);
  }

  return (
    <div
      role="dialog"
      aria-label={`${username} profile actions`}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="absolute left-[-8px] top-[27px] z-[70] w-[318px] rounded-[12px] border border-black/[0.08] bg-white p-[14px] shadow-[0_18px_45px_rgba(0,0,0,0.14),0_3px_12px_rgba(0,0,0,0.07)]"
    >
      <div className="flex items-start gap-[10px]">
        <RedditAuthorAvatar post={post} size={42} />
        <div className="min-w-0 flex-1 pt-[1px]">
          <div className="truncate text-[14px] font-semibold leading-[19px] text-[#1f1f1f]">
            {username}
          </div>
          {displayName && displayName !== username ? (
            <div className="mt-[1px] truncate text-[12px] leading-[17px] text-[#777777]">
              {displayName}
            </div>
          ) : null}
          <div className="mt-[3px] flex flex-wrap items-center gap-x-2 text-[11px] leading-[16px] text-[#9a9a9a]">
            <span>Reddit profile</span>
            {Number.isFinite(Number(post.authorProfile?.totalKarma)) ? (
              <span>{Number(post.authorProfile?.totalKarma).toLocaleString()} karma</span>
            ) : null}
          </div>
        </div>
      </div>

      {description ? (
        <p className="mt-[11px] line-clamp-3 text-[12px] leading-[18px] text-[#505050]">
          {description}
        </p>
      ) : post.authorProfileStatus === "pending" ? (
        <p className="mt-[11px] text-[12px] leading-[18px] text-[#8b8b8b]">
          Loading public Reddit profile…
        </p>
      ) : post.authorProfileStatus === "not_found" ? (
        <p className="mt-[11px] text-[12px] leading-[18px] text-[#8b8b8b]">
          This Reddit profile could not be found or is no longer available.
        </p>
      ) : post.authorProfileStatus === "temporarily_unavailable" ? null : (
        <p className="mt-[11px] text-[12px] leading-[18px] text-[#8b8b8b]">
          No public bio was provided. Save the person to begin building a relationship profile from their conversations.
        </p>
      )}

      <div className="mt-[13px] flex flex-wrap items-center gap-[6px]">
        <button
          type="button"
          onClick={addToRelationship}
          className={cn(
            "inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border px-[9px] text-[12px] font-medium transition-colors",
            relationshipAdded
              ? "border-[#d8eadf] bg-[#edf8f1] text-[#37704b]"
              : "border-[#dddddd] bg-white text-[#414141] hover:bg-[#f7f7f7]",
          )}
        >
          {relationshipAdded ? (
            <Check className="h-[14px] w-[14px]" strokeWidth={2} />
          ) : (
            <UserPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
          )}
          {relationshipAdded ? "Added" : "Add relationship"}
        </button>

        <button
          type="button"
          onClick={toggleWatchlist}
          className={cn(
            "inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border px-[9px] text-[12px] font-medium transition-colors",
            watching
              ? "border-[#ddd8fa] bg-[#f3f0ff] text-[#6952ad]"
              : "border-[#dddddd] bg-white text-[#414141] hover:bg-[#f7f7f7]",
          )}
        >
          {watching ? (
            <Check className="h-[14px] w-[14px]" strokeWidth={2} />
          ) : (
            <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
          )}
          {watching ? "Watching" : "Watchlist"}
        </button>

        <button
          type="button"
          onClick={() => setShowLists((current) => !current)}
          className="inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border border-[#dddddd] bg-white px-[9px] text-[12px] font-medium text-[#414141] transition-colors hover:bg-[#f7f7f7]"
        >
          {selectedList ? (
            <Check className="h-[14px] w-[14px]" strokeWidth={2} />
          ) : (
            <ListPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
          )}
          <span className="max-w-[92px] truncate">
            {selectedList || "Add to list"}
          </span>
        </button>
      </div>

      {showLists ? (
        <div className="mt-[7px] rounded-[8px] border border-[#e5e5e5] bg-[#fafafa] p-[4px]">
          {["Potential", "Warm leads", "Research later"].map((listName) => (
            <button
              key={listName}
              type="button"
              onClick={() => chooseList(listName)}
              className="flex h-[29px] w-full items-center justify-between rounded-[5px] px-[8px] text-left text-[12px] text-[#484848] hover:bg-white"
            >
              <span>{listName}</span>
              {selectedList === listName ? (
                <Check className="h-[13px] w-[13px] text-[#6651a6]" strokeWidth={2} />
              ) : null}
            </button>
          ))}
          <button
            type="button"
            onClick={() => chooseList("New list")}
            className="flex h-[29px] w-full items-center gap-[6px] rounded-[5px] px-[8px] text-left text-[12px] font-medium text-[#555555] hover:bg-white"
          >
            <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Create new list
          </button>
        </div>
      ) : null}

      <a
        href={profileUrl}
        target="_blank"
        rel="noreferrer"
        className="mt-[8px] flex h-[29px] items-center justify-between rounded-[6px] px-[7px] text-[12px] text-[#696969] hover:bg-[#f6f6f6] hover:text-[#303030]"
      >
        <span>View Reddit profile</span>
        <ExternalLink className="h-[13px] w-[13px]" strokeWidth={1.7} />
      </a>
    </div>
  );
}

function renderInlineRedditMarkdown(value: string) {
  const parts = value.split(/(\*\*[^*]+\*\*|__[^_]+__)/g);

  return parts.map((part, index) => {
    const isAsteriskBold = part.startsWith("**") && part.endsWith("**");
    const isUnderscoreBold = part.startsWith("__") && part.endsWith("__");

    if (isAsteriskBold || isUnderscoreBold) {
      return (
        <strong key={`${part}-${index}`} className="font-semibold text-[#222222]">
          {part.slice(2, -2)}
        </strong>
      );
    }

    return <span key={`${part}-${index}`}>{part}</span>;
  });
}

function StreamingText({
  text,
  startDelay = 0,
}: {
  text: string;
  startDelay?: number;
}) {
  const [visibleText, setVisibleText] = useState("");
  const [isTyping, setIsTyping] = useState(true);

  useEffect(() => {
    setVisibleText("");
    setIsTyping(true);

    if (!text) {
      setIsTyping(false);
      return;
    }

    let index = 0;
    let intervalId: number | null = null;

    const timeoutId: number = window.setTimeout(() => {
      const charactersPerTick = Math.max(1, Math.ceil(text.length / 240));

      intervalId = window.setInterval(() => {
        index = Math.min(text.length, index + charactersPerTick);
        setVisibleText(text.slice(0, index));

        if (index >= text.length) {
          if (intervalId) window.clearInterval(intervalId);
          setIsTyping(false);
        }
      }, 10);
    }, startDelay);

    return () => {
      window.clearTimeout(timeoutId);
      if (intervalId) window.clearInterval(intervalId);
    };
  }, [startDelay, text]);

  const lines = visibleText.split("\n");

  return (
    <div aria-label={text} className="whitespace-normal">
      {lines.map((line, index) => {
        const bulletMatch = line.match(/^\s*[-*+]\s+(.+)$/);
        const isLastLine = index === lines.length - 1;
        const cursor =
          isTyping && isLastLine ? (
            <span
              aria-hidden="true"
              className="ml-[1px] inline-block h-[1.05em] w-[2px] translate-y-[2px] animate-pulse rounded-full bg-[#666666]"
            />
          ) : null;

        if (!line.trim()) {
          return (
            <div key={`blank-${index}`} className="h-[16px]">
              {cursor}
            </div>
          );
        }

        if (bulletMatch) {
          return (
            <div
              key={`bullet-${index}`}
              className="grid grid-cols-[14px_minmax(0,1fr)] gap-[4px]"
            >
              <span aria-hidden="true" className="text-[#454545]">
                •
              </span>
              <span>
                {renderInlineRedditMarkdown(bulletMatch[1])}
                {cursor}
              </span>
            </div>
          );
        }

        return (
          <div key={`line-${index}`}>
            {renderInlineRedditMarkdown(line)}
            {cursor}
          </div>
        );
      })}
    </div>
  );
}

function RedditTimelinePost({
  post,
  index,
}: {
  post: RedditPost;
  index: number;
}) {
  const [isVisible, setIsVisible] = useState(index === 0);
  const [isProfileCardOpen, setIsProfileCardOpen] = useState(false);
  const profileCloseTimerRef = useRef<number | null>(null);

  function openProfileCard() {
    if (profileCloseTimerRef.current) {
      window.clearTimeout(profileCloseTimerRef.current);
      profileCloseTimerRef.current = null;
    }
    setIsProfileCardOpen(true);
  }

  function closeProfileCardSoon() {
    if (profileCloseTimerRef.current) {
      window.clearTimeout(profileCloseTimerRef.current);
    }

    profileCloseTimerRef.current = window.setTimeout(() => {
      setIsProfileCardOpen(false);
      profileCloseTimerRef.current = null;
    }, 150);
  }

  useEffect(() => {
    if (index === 0) {
      setIsVisible(true);
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setIsVisible(true);
    }, index * 260);

    return () => window.clearTimeout(timeoutId);
  }, [index, post.id]);

  useEffect(() => {
    return () => {
      if (profileCloseTimerRef.current) {
        window.clearTimeout(profileCloseTimerRef.current);
      }
    };
  }, []);

  if (!isVisible) return null;

  const author = post.author ? `u/${post.author}` : "Reddit user";
  const subreddit = `r/${post.subreddit || "reddit"}`;
  const body = post.selftext?.trim() || "This post does not include any additional text.";

  return (
    <article className="mx-[6px] mb-[22px] grid grid-cols-[24px_minmax(0,1fr)] gap-[6px] last:mb-0">
      <div className="relative flex h-7 w-6 items-center justify-center">
        <button
          type="button"
          aria-label={`Open ${author} profile actions`}
          onMouseEnter={openProfileCard}
          onMouseLeave={closeProfileCardSoon}
          onFocus={openProfileCard}
          onBlur={closeProfileCardSoon}
          className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/50"
        >
          <RedditAuthorAvatar post={post} size={18} />
        </button>

        <RedditProfileHoverCard
          post={post}
          open={isProfileCardOpen}
          onEnter={openProfileCard}
          onLeave={closeProfileCardSoon}
        />
      </div>

      <div className="min-w-0 pb-[13px]">
        <div className="group flex min-h-7 items-start justify-between gap-3">
          <p className="min-w-0 flex-1 pb-[13px] pt-[4px] pr-3 text-[15px] font-normal leading-[22px] tracking-[-0.005em] text-[#575757]">
            <button
              type="button"
              onMouseEnter={openProfileCard}
              onMouseLeave={closeProfileCardSoon}
              onFocus={openProfileCard}
              onBlur={closeProfileCardSoon}
              className="rounded-[3px] font-semibold text-[#1f1f1f] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
            >
              {author}
            </button>{" "}
            <span>posted</span>{" "}
            <a
              href={getRedditPostUrl(post)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[#282828] hover:text-[#111111] hover:underline"
            >
              {post.title || "Untitled Reddit post"}
            </a>{" "}
            <span className="text-[14px] text-[#8a8a8a]">
              in {subreddit}
              {post.createdUtc ? ` · ${formatRedditDate(post.createdUtc)}` : ""}
            </span>
          </p>

          <a
            href={getRedditPostUrl(post)}
            target="_blank"
            rel="noreferrer"
            aria-label="Open Reddit post"
            className="mt-[1px] flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[#8a8a8a] opacity-0 transition-opacity hover:bg-black/[0.045] hover:text-[#303030] group-hover:opacity-100"
          >
            <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.7} />
          </a>
        </div>

        <div className="min-w-0 pb-[13px]">
          <div className="select-text text-[15px] font-normal leading-[24px] tracking-[0em] text-[#303030]">
            <StreamingText text={body} startDelay={120} />
          </div>
        </div>

        <div className="flex items-center gap-4 pb-[6px] text-[12px] leading-[16px] text-[#858585]">
          <span>↑ {post.score}</span>
          <span className="flex items-center gap-1">
            <MessageSquareText className="h-[13px] w-[13px]" strokeWidth={1.7} />
            {post.numComments} {post.numComments === 1 ? "comment" : "comments"}
          </span>
          <span className="text-[#a5a5a5]">Reddit</span>
        </div>
      </div>
    </article>
  );
}

function AttentionAvatar({
  item,
}: {
  item: AttentionCardItem;
}) {
  const [imageFailed, setImageFailed] = useState(false);
  const source =
    item.avatarUrl && !imageFailed
      ? item.avatarUrl
      : item.fallbackAvatarUrl;

  useEffect(() => {
    setImageFailed(false);
  }, [item.avatarUrl, item.fallbackAvatarUrl]);

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={source}
      alt={item.avatarAlt}
      className="h-[26px] w-[26px] shrink-0 rounded-full border border-black/[0.06] bg-white object-cover"
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setImageFailed(true)}
    />
  );
}

function AttentionBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: AttentionCardItem["badgeTone"];
}) {
  const toneClass =
    tone === "purple"
      ? "border-[#ded7f5] bg-[#f5f1ff] text-[#62478f]"
      : tone === "blue"
        ? "border-[#d5e3f1] bg-[#f1f7fd] text-[#3e6590]"
        : tone === "green"
          ? "border-[#cfe6d2] bg-[#eef8ef] text-[#2f6f3a]"
          : tone === "orange"
            ? "border-[#f1dfc7] bg-[#fff8ef] text-[#925b22]"
            : "border-[#e4e4e5] bg-[#f7f7f8] text-[#6b6d71]";

  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-[88px] shrink-0 items-center truncate rounded-[6px] border-[0.5px] px-[7px] text-[11px] font-[500]",
        toneClass,
      )}
    >
      {label}
    </span>
  );
}

function AttentionMiniCard({
  title,
  icon: Icon,
  items,
  loading,
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
  onEmptyAction,
}: {
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  items: AttentionCardItem[];
  loading: boolean;
  emptyTitle: string;
  emptyDescription: string;
  emptyActionLabel: string;
  onEmptyAction: () => void;
}) {
  return (
    <div className="flex min-h-[238px] flex-col rounded-[18px] border border-[#e8e8e8] bg-[#FFFFFF] p-[14px]">
      <div className="mb-[10px] flex items-center gap-[8px] px-[2px]">
        <div className="flex h-[20px] w-[20px] items-center justify-center text-[#77797d]">
          <Icon size={14} />
        </div>

        <span className="text-[14px] font-[550] text-[#181925]">{title}</span>
      </div>

      {loading ? (
        <div className="space-y-[6px]">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex h-[54px] animate-pulse items-center gap-[9px] rounded-[10px] px-[8px]"
            >
              <span className="h-[24px] w-[24px] shrink-0 rounded-full bg-[#f0f0f0]" />
              <span className="min-w-0 flex-1 space-y-[6px]">
                <span className="block h-[9px] w-[70%] rounded-full bg-[#eeeeee]" />
                <span className="block h-[8px] w-[45%] rounded-full bg-[#f2f2f2]" />
              </span>
            </div>
          ))}
        </div>
      ) : items.length ? (
        <div className="flex flex-col gap-[3px]">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group flex min-h-[58px] w-full items-center gap-[9px] rounded-[10px] px-[8px] text-left transition-colors hover:bg-[#f8f8f8]"
            >
              <AttentionAvatar item={item} />

              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-[500] leading-[18px] text-[#292a2d]">
                  {item.title}
                </span>
                <span className="mt-[1px] block truncate text-[11.5px] leading-[16px] text-[#85878b]">
                  {item.subtitle}
                </span>
              </span>

              {item.badge ? (
                <AttentionBadge label={item.badge} tone={item.badgeTone} />
              ) : (
                <span className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-[#f4f4f4] text-[#a0a0a0] transition-colors group-hover:text-[#555555]">
                  <ArrowRight size={12} />
                </span>
              )}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex min-h-[176px] flex-1 flex-col items-center justify-center px-[12px] text-center">
          <p className="text-[13px] font-[550] text-[#3f4145]">{emptyTitle}</p>
          <p className="mt-[4px] max-w-[220px] text-[12px] leading-[17px] text-[#8a8c90]">
            {emptyDescription}
          </p>
          <button
            type="button"
            onClick={onEmptyAction}
            className="mt-[12px] inline-flex h-[30px] items-center gap-[5px] rounded-[7px] border border-[#dedfe2] bg-white px-[9px] text-[12px] font-[500] text-[#3f4145] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#f7f7f7]"
          >
            {emptyActionLabel}
            <ArrowRight className="h-[12px] w-[12px]" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function DiscoverPage() {
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [posts, setPosts] = useState<RedditPost[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [currentSearchId, setCurrentSearchId] = useState<string | null>(null);
  const [currentSearchQuery, setCurrentSearchQuery] = useState("");
  const [isSearchTracked, setIsSearchTracked] = useState(false);
  const [isUpdatingTrackedSearch, setIsUpdatingTrackedSearch] = useState(false);
  const [trackSearchError, setTrackSearchError] = useState<string | null>(null);
  const [attentionData, setAttentionData] = useState<AttentionData>(
    EMPTY_ATTENTION_DATA,
  );
  const [isAttentionLoading, setIsAttentionLoading] = useState(true);
  const [attentionError, setAttentionError] = useState<string | null>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const activeSearchIdRef = useRef(0);

  const canSubmit = query.trim().length > 0 && !isSearching;
  const isChatEmpty = messages.length === 0;

  useEffect(() => {
    let cancelled = false;

    async function refreshAttentionData(uid: string) {
      setIsAttentionLoading(true);
      setAttentionError(null);

      try {
        const nextAttentionData = await loadAttentionData(uid);

        if (!cancelled) {
          setAttentionData(nextAttentionData);
        }
      } catch (error) {
        if (!cancelled) {
          console.error("Could not load the attention section", error);
          setAttentionData(EMPTY_ATTENTION_DATA);
          setAttentionError(
            error instanceof Error
              ? error.message
              : "Could not load your latest opportunities.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsAttentionLoading(false);
        }
      }
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!user) {
        setAttentionData(EMPTY_ATTENTION_DATA);
        setIsAttentionLoading(false);
        return;
      }

      void refreshAttentionData(user.uid);
    });

    const handleTrackedSearchChange = () => {
      const uid = auth.currentUser?.uid;
      if (uid) void refreshAttentionData(uid);
    };

    window.addEventListener(
      "bantico:tracked-search-change",
      handleTrackedSearchChange,
    );

    return () => {
      cancelled = true;
      unsubscribe();
      window.removeEventListener(
        "bantico:tracked-search-change",
        handleTrackedSearchChange,
      );
    };
  }, []);

  function createNewSearch() {
    activeSearchIdRef.current += 1;
    setQuery("");
    setMessages([]);
    setPosts([]);
    setSearchError(null);
    setCurrentSearchId(null);
    setCurrentSearchQuery("");
    setIsSearchTracked(false);
    setIsUpdatingTrackedSearch(false);
    setTrackSearchError(null);

    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  function selectSuggestedSearch(suggestion: string) {
    setQuery(suggestion);

    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }

  async function toggleTrackSearch() {
    const currentUser = auth.currentUser;

    if (
      !currentUser ||
      !currentSearchId ||
      !currentSearchQuery ||
      isUpdatingTrackedSearch
    ) {
      return;
    }

    const nextTrackedState = !isSearchTracked;
    const trackedSearchRef = doc(
      db,
      "users",
      currentUser.uid,
      "trackedSearches",
      currentSearchId,
    );

    setIsUpdatingTrackedSearch(true);
    setTrackSearchError(null);

    try {
      const existingSnapshot = await getDoc(trackedSearchRef);
      const existingData = existingSnapshot.exists()
        ? existingSnapshot.data()
        : {};
      const generatedName = createTrackedSearchName(
        currentSearchQuery,
      );
      const savedName =
        typeof existingData.name === "string" &&
        existingData.name.trim()
          ? existingData.name.trim()
          : generatedName;
      const people = [
        ...new Set(
          posts
            .map((post) => post.author?.trim())
            .filter(
              (author): author is string =>
                Boolean(author),
            ),
        ),
      ];
      const trackedSearchData: Record<string, unknown> = {
        searchId: currentSearchId,
        name: savedName,
        sidebarLabel: savedName,
        query: currentSearchQuery,
        normalizedQuery: currentSearchQuery
          .trim()
          .toLowerCase(),
        platform: "reddit",
        source: "discover",
        type: "opportunity_feed",
        sidebarSection: "opportunity_feed",
        showInSidebar: true,
        route: `/opportunity-feed?trackedSearchId=${encodeURIComponent(currentSearchId)}`,
        isActive: nextTrackedState,
        status: nextTrackedState ? "active" : "paused",
        resultCount: posts.length,
        currentResultIds: posts.map((post) => post.id),
        currentPeople: people,
        peopleCount: people.length,
        lastSearchResultCount: posts.length,
        lastSearchCompletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (!existingSnapshot.exists()) {
        trackedSearchData.createdAt = serverTimestamp();
        trackedSearchData.unreadCount = 0;
      }

      if (nextTrackedState) {
        trackedSearchData.lastActivatedAt = serverTimestamp();
      } else {
        trackedSearchData.pausedAt = serverTimestamp();
      }

      const batch = writeBatch(db);

      batch.set(
        trackedSearchRef,
        trackedSearchData,
        { merge: true },
      );

      if (nextTrackedState) {
        posts.forEach((post) => {
          const resultRef = doc(
            trackedSearchRef,
            "results",
            createTrackedResultDocumentId(post),
          );

          batch.set(
            resultRef,
            buildTrackedResultData({
              post,
              searchId: currentSearchId,
              searchQuery: currentSearchQuery,
            }),
            { merge: true },
          );
        });
      }

      await batch.commit();

      setIsSearchTracked(nextTrackedState);

      window.dispatchEvent(
        new CustomEvent("bantico:tracked-search-change", {
          detail: {
            searchId: currentSearchId,
            query: currentSearchQuery,
            name: savedName,
            isActive: nextTrackedState,
            platform: "reddit",
            route: `/opportunity-feed?trackedSearchId=${encodeURIComponent(currentSearchId)}`,
          },
        }),
      );
    } catch (error) {
      setTrackSearchError(
        error instanceof Error
          ? error.message
          : "Could not update this tracked search.",
      );
    } finally {
      setIsUpdatingTrackedSearch(false);
    }
  }

  async function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanedQuery = query.trim();

    if (!cleanedQuery || isSearching) return;

    const currentUser = auth.currentUser;

    if (!currentUser) {
      setSearchError("You must be signed in to search Reddit.");
      return;
    }

    const activeSearchId =
      activeSearchIdRef.current + 1;
    activeSearchIdRef.current = activeSearchId;

    setMessages((current) => [...current, cleanedQuery]);
    setQuery("");
    setPosts([]);
    setSearchError(null);
    setCurrentSearchId(null);
    setCurrentSearchQuery(cleanedQuery);
    setIsSearchTracked(false);
    setIsUpdatingTrackedSearch(false);
    setTrackSearchError(null);
    setIsSearching(true);

    const searchAbortController = new AbortController();
    const searchTimeoutId = window.setTimeout(() => {
      searchAbortController.abort();
    }, 75000);

    try {
      const [idToken, accountId] = await Promise.all([
        currentUser.getIdToken(),
        resolveZernioAccountId(currentUser.uid),
      ]);

      const response = await fetch(REDDIT_SEARCH_ENDPOINT, {
        method: "POST",
        signal: searchAbortController.signal,
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          data: {
            accountId,
            query: cleanedQuery,
            sort: "new",
            limit: 25,
          },
        }),
      });

      const payload = (await response.json()) as {
        result?: RedditSearchResponse;
        data?: RedditSearchResponse;
        error?: { message?: string };
      };

      if (!response.ok) {
        throw new Error(
          getCallableErrorMessage(payload, "Reddit search failed."),
        );
      }

      const result = payload.result || payload.data;

      if (!result) {
        throw new Error("The search completed without returning a result.");
      }

      const immediatePosts = Array.isArray(result.posts)
        ? result.posts.map((post) => ({
            ...post,
            authorProfileStatus: post.author
              ? "pending" as const
              : "unavailable" as const,
          }))
        : [];

      setPosts(immediatePosts);
      setCurrentSearchId(result.searchId);
      setCurrentSearchQuery(result.query || cleanedQuery);

      const trackedSearchRef = doc(
        db,
        "users",
        currentUser.uid,
        "trackedSearches",
        result.searchId,
      );

      void getDoc(trackedSearchRef)
        .then((trackedSearchSnapshot) => {
          if (activeSearchIdRef.current !== activeSearchId) return;

          setIsSearchTracked(
            trackedSearchSnapshot.exists() &&
              trackedSearchSnapshot.data().isActive !== false,
          );
        })
        .catch(() => {
          if (activeSearchIdRef.current === activeSearchId) {
            setIsSearchTracked(false);
          }
        });

      void enrichRedditProfilesInBackground({
        idToken,
        posts: immediatePosts,
        onBatch: (profiles) => {
          if (
            activeSearchIdRef.current !==
            activeSearchId
          ) {
            return;
          }

          const profileMap = new Map(
            profiles
              .filter(
                (profile) => profile.username,
              )
              .map((profile) => [
                profile.username!.toLowerCase(),
                profile,
              ]),
          );

          setPosts((currentPosts) =>
            currentPosts.map((post) => {
              const username =
                post.author?.toLowerCase();
              const enriched = username
                ? profileMap.get(username)
                : null;

              if (!enriched) return post;

              return {
                ...post,
                authorProfileStatus:
                  enriched.status,
                authorAvatarUrl:
                  enriched.authorAvatarUrl || null,
                authorSnoovatarImg:
                  enriched.authorSnoovatarImg || null,
                authorIconImg:
                  enriched.authorIconImg || null,
                authorAvatarType:
                  enriched.authorAvatarType || null,
                authorProfileUrl:
                  enriched.authorProfileUrl || null,
                authorDisplayName:
                  enriched.authorDisplayName ||
                  post.authorDisplayName ||
                  post.author,
                authorProfile:
                  enriched.authorProfile || null,
              };
            }),
          );
        },
      });
    } catch (error) {
      const isAbortError =
        error instanceof DOMException &&
        error.name === "AbortError";

      setSearchError(
        isAbortError
          ? "The search took too long and was stopped. Please try again after deploying the faster backend."
          : error instanceof Error
            ? error.message
            : "Could not search Reddit posts.",
      );
    } finally {
      window.clearTimeout(searchTimeoutId);
      setIsSearching(false);
    }
  }

  const conversationAttentionItems: AttentionCardItem[] =
    attentionData.conversations.map((conversation) => ({
      id: conversation.id,
      title: conversation.title,
      subtitle: `u/${conversation.username.replace(/^u\//i, "")} · r/${conversation.subreddit} · ${formatAttentionRelativeTime(conversation.createdAtMs)}`,
      badge: conversation.score ? `${conversation.score}%` : "New",
      badgeTone: conversation.score >= 90 ? "purple" : "blue",
      kind: "conversation",
      avatarUrl: conversation.subredditAvatarUrl,
      fallbackAvatarUrl: REDDIT_BRAND_AVATAR_URL,
      avatarAlt: `r/${conversation.subreddit} profile`,
      onClick: () => {
        if (conversation.postUrl) {
          window.open(conversation.postUrl, "_blank", "noopener,noreferrer");
          return;
        }

        window.location.assign(
          `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
            conversation.trackedSearchId,
          )}`,
        );
      },
    }));

  const peopleAttentionItems: AttentionCardItem[] = attentionData.people.map(
    (person) => ({
      id: person.id,
      title: `u/${person.username.replace(/^u\//i, "")}`,
      subtitle: person.reason || "Matched one of your tracked searches",
      badge: person.score >= 90 ? "High intent" : "Relevant",
      badgeTone: person.score >= 90 ? "green" : "blue",
      kind: "person",
      avatarUrl: person.avatarUrl,
      fallbackAvatarUrl: getRedditDefaultAvatar(person.username),
      avatarAlt: `u/${person.username.replace(/^u\//i, "")} profile`,
      onClick: () => {
        window.location.assign(
          `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
            person.trackedSearchId,
          )}`,
        );
      },
    }),
  );

  const followUpAttentionItems: AttentionCardItem[] = attentionData.followUps.map(
    (followUp) => ({
      id: followUp.id,
      title: `${followUp.action} to u/${followUp.username}`,
      subtitle: followUp.detail,
      badge: "Due",
      badgeTone: "orange",
      kind: "followup",
      avatarUrl: followUp.avatarUrl,
      fallbackAvatarUrl: getRedditDefaultAvatar(followUp.username),
      avatarAlt: `u/${followUp.username.replace(/^u\//i, "")} profile`,
      onClick: () => window.location.assign(followUp.href),
    }),
  );

  const composer = (
    <form
      onSubmit={submitSearch}
      className="rounded-[12px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] p-[8px] shadow-[0_2px_10px_rgba(0,0,0,0.055)]"
    >
      <textarea
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        rows={3}
        placeholder="Describe who or what you want Bantico to find..."
        className="block min-h-[92px] max-h-[180px] w-full resize-none overflow-y-auto bg-transparent px-[6px] py-[6px] pr-[10px] text-[17px] leading-[25px] text-[#303030] outline-none placeholder:whitespace-normal placeholder:text-[#999999]"
      />

      <div className="flex h-[28px] items-center justify-between">
        <div className="flex items-center gap-[2px]">
          <button
            type="button"
            aria-label="Search history"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <History className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            aria-label="Search settings"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <SlidersHorizontal
              className="h-[16px] w-[16px]"
              strokeWidth={1.7}
            />
          </button>
        </div>

        <div className="flex items-center gap-[4px]">
          <button
            type="button"
            aria-label="Attach file"
            className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#474747] hover:bg-black/[0.045]"
          >
            <Paperclip className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            ref={(node) => {
              node?.style.setProperty("border-radius", "10px", "important");
            }}
            type="submit"
            aria-label="Search for opportunities"
            disabled={!canSubmit}
            className="flex h-[28px] w-[28px] items-center justify-center !rounded-[10px] bg-[#e1ddf6] text-white transition-colors enabled:bg-[#8677FF] enabled:text-white enabled:hover:bg-[#7868f2] disabled:cursor-default"
            style={{ borderRadius: "10px" }}
          >
            {isSearching ? (
              <LoaderCircle className="h-[15px] w-[15px] animate-spin" strokeWidth={1.8} />
            ) : (
              <Send12 className="h-[15px] w-[15px]" strokeWidth={1.8} />
            )}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="relative h-full min-h-[680px] w-full overflow-hidden bg-[#FAFAFA] font-[Inter,ui-sans-serif,system-ui,sans-serif] text-[#252525] antialiased">
      <header className="flex h-[44px] w-full shrink-0 items-center justify-end px-[14px]">
        <div className="flex shrink-0 items-center gap-[6px]">
          <button
            type="button"
            aria-label="Copy page link"
            className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] hover:bg-black/[0.045]"
          >
            <Link2 className="h-[16px] w-[16px]" strokeWidth={1.75} />
          </button>

          {!isChatEmpty && currentSearchQuery ? (
            <button
              type="button"
              onClick={() => void toggleTrackSearch()}
              disabled={!currentSearchId || isSearching || isUpdatingTrackedSearch}
              title={
                isSearching || !currentSearchId
                  ? "Track this search when results are ready"
                  : isSearchTracked
                    ? "Pause this tracked search"
                    : "Send new matching people to the Opportunity Feed"
              }
              className={cn(
                "inline-flex h-[30px] shrink-0 items-center gap-[6px] rounded-[7px] border px-[9px] text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-75",
                isSearchTracked
                  ? "border-[#d9c547] bg-[#EAD54B] text-[#000] hover:bg-[#ece8ff]"
                  : "border-[#d7d7d7] bg-white text-[#404040] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#f6f6f6]",
              )}
            >
              {isUpdatingTrackedSearch ? (
                <LoaderCircle
                  className="h-[14px] w-[14px] animate-spin"
                  strokeWidth={1.8}
                />
              ) : isSearchTracked ? (
                <Check className="h-[14px] w-[14px]" strokeWidth={2} />
              ) : (
                <BookmarkPlus
                  className="h-[14px] w-[14px]"
                  strokeWidth={1.8}
                />
              )}
              <span className="hidden sm:inline">
                {isUpdatingTrackedSearch
                  ? "Saving…"
                  : isSearchTracked
                    ? "Tracking"
                    : "Track this search"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={createNewSearch}
            className="flex h-[30px] items-center gap-[5px] rounded-[7px] border-[0.5px] border-[#d7d7d7] bg-white px-[9px] text-[13px] font-medium text-[#303030] shadow-[0_1px_2px_rgba(0,0,0,0.06)] hover:bg-[#f6f6f6]"
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />

            <span className="hidden sm:inline">New search</span>
          </button>
        </div>
      </header>

      <div className="absolute inset-x-0 bottom-0 top-[44px] overflow-y-auto">
        {isChatEmpty ? (
          <div className="flex min-h-full w-full flex-col items-center px-5 pb-[52px] pt-[96px] sm:px-8">
            <div className="w-full max-w-[660px]">{composer}</div>

            <div className="mt-[30px] w-full max-w-[660px]">
              <div className="mb-[11px] px-[2px] text-[14px] font-medium text-[#666666]">
                Try a search
              </div>

              <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
                {suggestedSearches.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => selectSuggestedSearch(suggestion)}
                    className="group flex min-h-[50px] w-full items-center justify-between gap-[12px] rounded-[9px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] px-[14px] py-[11px] text-left transition-colors hover:bg-black/[0.025]"
                  >
                    <span className="text-[14px] leading-[20px] text-[#4f4f4f]">
                      {suggestion}
                    </span>

                    <ChevronRight
                      className="h-[14px] w-[14px] shrink-0 text-[#a0a0a0] transition-transform group-hover:translate-x-[1px]"
                      strokeWidth={1.7}
                    />
                  </button>
                ))}
              </div>
            </div>

            <section className="mt-[72px] w-full max-w-[1010px] pb-[46px]">
              <div className="flex w-full flex-col items-center justify-center gap-1">
                <h2 className="text-[28px] font-medium tracking-[-0.025em] text-[#181925]">
                  What needs your attention
                </h2>

                <p className="text-center text-[15px] text-[#666666]">
                  Based on your tracked searches and relationships
                </p>

                {attentionError ? (
                  <p className="mt-[5px] text-center text-[12px] text-red-600">
                    {attentionError}
                  </p>
                ) : null}
              </div>

              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <AttentionMiniCard
                  title="New conversations to join"
                  icon={MessageCircle}
                  items={conversationAttentionItems}
                  loading={isAttentionLoading}
                  emptyTitle="No new conversations yet"
                  emptyDescription="Track a search and Bantico will surface new Reddit conversations here."
                  emptyActionLabel="Track a search"
                  onEmptyAction={() =>
                    selectSuggestedSearch(
                      "Find conversations showing strong buying intent",
                    )
                  }
                />

                <AttentionMiniCard
                  title="People showing buying intent"
                  icon={UsersRound}
                  items={peopleAttentionItems}
                  loading={isAttentionLoading}
                  emptyTitle="No people matched yet"
                  emptyDescription="Search for a problem or buying signal to find people already discussing it."
                  emptyActionLabel="Find people"
                  onEmptyAction={() =>
                    selectSuggestedSearch(
                      "Find people asking for a CRM or outreach tool recommendation",
                    )
                  }
                />

                <AttentionMiniCard
                  title="Follow-ups due"
                  icon={Clock3}
                  items={followUpAttentionItems}
                  loading={isAttentionLoading}
                  emptyTitle="You are caught up"
                  emptyDescription="Relationships that need a reply or follow-up will appear here."
                  emptyActionLabel="View relationships"
                  onEmptyAction={() => window.location.assign("/people")}
                />
              </div>
            </section>
          </div>
        ) : (
          <div className="relative flex min-h-full w-full flex-col items-center px-5 sm:px-8">
            <div className="w-full max-w-[732px] flex-1 py-[36px]">
              <div className="flex flex-col">
                {messages.map((message, index) => (
                  <div
                    key={`${message}-${index}`}
                    className="ml-auto max-w-[82%] rounded-[12px] bg-[#eeeeee] px-[12px] py-[9px] text-[14px] leading-[20px] text-[#303030]"
                  >
                    {message}
                  </div>
                ))}

                {isSearching ? (
                  <div className="flex items-center gap-2 py-3 text-[14px] text-[#777777]">
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    Searching Reddit posts…
                  </div>
                ) : null}

                {searchError ? (
                  <div className="rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-[14px] leading-5 text-red-700">
                    {searchError}
                  </div>
                ) : null}

                {!isSearching && !searchError && messages.length > 0 && posts.length === 0 ? (
                  <div className="rounded-[12px] border border-[#e7e7e7] bg-white px-4 py-4 text-[14px] text-[#666666]">
                    No matching Reddit posts were found. Try a shorter keyword or phrase.
                  </div>
                ) : null}

                {posts.length > 0 ? (
                  <div className="mt-[14px]">
                    <div className="mb-[12px] flex min-h-[30px] items-center justify-between gap-3 px-[6px]">
                      <div className="text-[13px] font-normal leading-[18px] text-[#777777]">
                        {posts.length} {posts.length === 1 ? "post" : "posts"} found
                      </div>

                    
                    </div>

                    {trackSearchError ? (
                      <div className="mb-[12px] px-[6px] text-[12px] leading-[17px] text-red-600">
                        {trackSearchError}
                      </div>
                    ) : null}

                    <div>
                      {posts.map((post, index) => (
                        <RedditTimelinePost
                          key={`${messages[messages.length - 1] || "search"}-${post.id}`}
                          post={post}
                          index={index}
                        />
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="sticky bottom-0 z-20 w-full bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-0 pb-[10px] pt-6">
              <div className="mx-auto w-full max-w-[740px]">{composer}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}