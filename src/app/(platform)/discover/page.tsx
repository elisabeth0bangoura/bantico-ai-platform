"use client";

import type { ComponentType, FormEvent } from "react";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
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
  contentType?: "post" | "comment";
  zernioCommentId?: string | null;
  parentPostId?: string | null;
  parentPostTitle?: string | null;
  parentPostText?: string | null;
  parentPostUrl?: string | null;
  parentPostAuthor?: string | null;
  canReply?: boolean;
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

type DiscoverResultView = "people" | "posts";

function inferDiscoverResultView(value: string): DiscoverResultView {
  const normalized = value
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();

  if (!normalized) return "posts";

  const explicitlyRequestsContent =
    /\b(?:find|show|give|list|surface|return|search(?:\s+for)?)\s+(?:me\s+)?(?:reddit\s+)?(?:posts?|comments?|threads?|conversations?|discussions?|replies|content|mentions?)\b/i.test(
      normalized,
    ) ||
    /\b(?:posts?|comments?|threads?|conversations?|discussions?|replies)\s+(?:where|that|which|about|from|by|showing|mentioning)\b/i.test(
      normalized,
    );

  if (explicitlyRequestsContent) return "posts";

  const explicitlyRequestsPeople =
    /\b(?:people|persons?|users?|profiles?|accounts?|authors?|freelancers?|founders?|customers?|clients?|leads?|prospects?|candidates?|creators?|professionals?|developers?|designers?|marketers?|consultants?|contractors?|owners?|buyers?|sellers?|agencies?|businesses?|companies?|brands?|startups?|teams?)\b/i.test(
      normalized,
    ) ||
    /^(?:find|show|give|list|surface|return)\s+(?:me\s+)?(?:someone|anyone|who)\b/i.test(
      normalized,
    );

  return explicitlyRequestsPeople ? "people" : "posts";
}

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
  const contentType =
    post.contentType === "comment"
      ? "comment"
      : "post";

  return encodeURIComponent(
    `${contentType}:${String(
      post.zernioCommentId ||
      post.id ||
      post.fullname ||
      post.permalink ||
      post.url ||
      "result",
    )}`,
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
    contentType:
      post.contentType === "comment"
        ? "comment"
        : "post",
    postId:
      post.contentType === "comment"
        ? post.parentPostId || post.id
        : post.id,
    commentId:
      post.contentType === "comment"
        ? post.zernioCommentId || post.id
        : null,
    parentPostId: post.parentPostId || null,
    parentPostTitle: post.parentPostTitle || null,
    parentPostUrl: post.parentPostUrl || null,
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

function sanitizeUserFacingErrorMessage(
  message: unknown,
  fallback: string,
) {
  if (typeof message !== "string" || !message.trim()) {
    return fallback;
  }

  const normalized = message.trim();

  // Never expose internal providers, infrastructure, function names, or deployment details.
  if (
    /zernio/i.test(normalized) ||
    /a\.run\.app/i.test(normalized) ||
    /cloud run/i.test(normalized) ||
    /firebase function/i.test(normalized) ||
    /deploy(?:ed|ing|ment)?/i.test(normalized)
  ) {
    return fallback;
  }

  return normalized;
}

function getCallableErrorMessage(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;

  const value = payload as {
    error?: { message?: string };
    message?: string;
  };

  return sanitizeUserFacingErrorMessage(
    value.error?.message || value.message,
    fallback,
  );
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
    "No connected Reddit account was found. Connect Reddit first, then try the search again.",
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

function formatRedditRelativeTime(createdUtc: number | null) {
  if (!createdUtc) return "";

  const difference = Math.max(0, Date.now() - createdUtc * 1000);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes} min ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days} ${days === 1 ? "day" : "days"} ago`;

  return `${Math.floor(days / 7)}w ago`;
}

const suggestedSearches = [
  "Find Reddit conversations where founders are asking how to get customers",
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



type RelationshipListOption = {
  id: string;
  name: string;
};

function createRelationshipDocumentId(post: RedditPost) {
  const username = post.author?.replace(/^u\//i, "").trim().toLowerCase();

  if (!username) return null;

  return encodeURIComponent(`reddit:${username}`);
}

function buildRelationshipProfileData(
  post: RedditPost,
  listIds: string[],
  isNewRelationship: boolean,
) {
  const username = post.author?.replace(/^u\//i, "").trim() || "";
  const displayName =
    post.authorDisplayName ||
    post.authorProfile?.displayName ||
    post.authorProfile?.title ||
    username;
  const profileUrl =
    post.authorProfileUrl ||
    post.authorProfile?.profileUrl ||
    `https://www.reddit.com/user/${encodeURIComponent(username)}`;
  const avatarUrl =
    getPostAvatarCandidate(post) ||
    getRedditDefaultAvatar(username);

  return {
    personKey: `reddit:${username.toLowerCase()}`,
    platform: "reddit",
    source: "discover",
    redditUsername: username,
    username,
    personName: displayName,
    displayName,
    profileUrl,
    avatarUrl,
    authorAvatarUrl: avatarUrl,
    bio: post.authorProfile?.publicDescription?.trim() || null,
    totalKarma: Number.isFinite(Number(post.authorProfile?.totalKarma))
      ? Number(post.authorProfile?.totalKarma)
      : null,
    listIds,
    stage: "New",
    status: "active",
    updatedAt: serverTimestamp(),
    ...(isNewRelationship
      ? {
          createdAt: serverTimestamp(),
          addedAt: serverTimestamp(),
        }
      : {}),
  };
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
  const [lists, setLists] = useState<RelationshipListOption[]>([]);
  const [selectedListIds, setSelectedListIds] = useState<string[]>([]);
  const [isLoadingLists, setIsLoadingLists] = useState(false);
  const [savingListId, setSavingListId] = useState<string | null>(null);
  const [isSavingRelationship, setIsSavingRelationship] = useState(false);
  const [isSavingWatchlist, setIsSavingWatchlist] = useState(false);
  const [showNewListInput, setShowNewListInput] = useState(false);
  const [newListName, setNewListName] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);

  const relationshipDocumentId = createRelationshipDocumentId(post);

  useEffect(() => {
    if (!open) return;

    const userId = auth.currentUser?.uid;
    const resolvedRelationshipDocumentId = relationshipDocumentId;

    if (!userId) {
      setActionError("You must be signed in to save relationships.");
      return;
    }

    if (!resolvedRelationshipDocumentId) {
      setActionError("This Reddit profile cannot be saved.");
      return;
    }

    let cancelled = false;

    async function loadRelationshipState(
      resolvedUserId: string,
      resolvedDocumentId: string,
    ) {
      setIsLoadingLists(true);
      setActionError(null);

      try {
        const relationshipRef = doc(
          db,
          "users",
          resolvedUserId,
          "relationships",
          resolvedDocumentId,
        );
        const watchlistRef = doc(
          db,
          "users",
          resolvedUserId,
          "relationshipWatchlist",
          resolvedDocumentId,
        );

        const [listsSnapshot, relationshipSnapshot, watchlistSnapshot] =
          await Promise.all([
            getDocs(
              collection(
                db,
                "users",
                resolvedUserId,
                "relationshipLists",
              ),
            ),
            getDoc(relationshipRef),
            getDoc(watchlistRef),
          ]);

        if (cancelled) return;

        const loadedLists = listsSnapshot.docs
          .map((listDocument) => {
            const data = listDocument.data() as Record<string, unknown>;
            const name =
              readStoredString(data.name) ||
              readStoredString(data.title) ||
              readStoredString(data.label);

            return name
              ? {
                  id: listDocument.id,
                  name,
                }
              : null;
          })
          .filter(
            (
              list,
            ): list is RelationshipListOption => Boolean(list),
          )
          .sort((first, second) =>
            first.name.localeCompare(second.name),
          );

        const relationshipData = relationshipSnapshot.exists()
          ? relationshipSnapshot.data()
          : null;
        const storedListIds = Array.isArray(relationshipData?.listIds)
          ? relationshipData.listIds.filter(
              (value): value is string =>
                typeof value === "string" && Boolean(value.trim()),
            )
          : [];

        setLists(loadedLists);
        setSelectedListIds(storedListIds);
        setRelationshipAdded(relationshipSnapshot.exists());
        setWatching(watchlistSnapshot.exists());
      } catch (error) {
        if (!cancelled) {
          setActionError(
            error instanceof Error
              ? error.message
              : "Could not load relationship lists.",
          );
        }
      } finally {
        if (!cancelled) {
          setIsLoadingLists(false);
        }
      }
    }

    void loadRelationshipState(
      userId,
      resolvedRelationshipDocumentId,
    );

    return () => {
      cancelled = true;
    };
  }, [open, relationshipDocumentId]);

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

  function openRelationshipListPicker() {
    if (!relationshipDocumentId) {
      setActionError("This Reddit profile cannot be saved.");
      return;
    }

    setActionError(null);
    setShowLists((current) => !current);
  }

  async function saveRelationshipToAllRelationships() {
    const currentUser = auth.currentUser;

    if (
      !currentUser ||
      !relationshipDocumentId ||
      isSavingRelationship
    ) {
      if (!currentUser) {
        setActionError("You must be signed in to save relationships.");
      }
      return;
    }

    setIsSavingRelationship(true);
    setActionError(null);

    try {
      const relationshipRef = doc(
        db,
        "users",
        currentUser.uid,
        "relationships",
        relationshipDocumentId,
      );
      const batch = writeBatch(db);

      batch.set(
        relationshipRef,
        buildRelationshipProfileData(
          post,
          selectedListIds,
          !relationshipAdded,
        ),
        { merge: true },
      );

      await batch.commit();

      setRelationshipAdded(true);
      setShowLists(false);
      emitRedditProfileAction("add_relationship", post, "All relationships");
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not save this relationship.",
      );
    } finally {
      setIsSavingRelationship(false);
    }
  }

  async function addRelationshipOrOpenListPicker() {
    if (!relationshipDocumentId) {
      setActionError("This Reddit profile cannot be saved.");
      return;
    }

    if (!relationshipAdded && !isLoadingLists && lists.length === 0) {
      await saveRelationshipToAllRelationships();
      return;
    }

    openRelationshipListPicker();
  }

  async function toggleRelationshipList(list: RelationshipListOption) {
    const currentUser = auth.currentUser;

    if (!currentUser || !relationshipDocumentId || savingListId) {
      if (!currentUser) {
        setActionError("You must be signed in to save relationships.");
      }
      return;
    }

    const wasSelected = selectedListIds.includes(list.id);
    const nextListIds = wasSelected
      ? selectedListIds.filter((listId) => listId !== list.id)
      : [...selectedListIds, list.id];

    setSavingListId(list.id);
    setActionError(null);

    try {
      const relationshipRef = doc(
        db,
        "users",
        currentUser.uid,
        "relationships",
        relationshipDocumentId,
      );
      const memberRef = doc(
        db,
        "users",
        currentUser.uid,
        "relationshipLists",
        list.id,
        "members",
        relationshipDocumentId,
      );
      const batch = writeBatch(db);

      batch.set(
        relationshipRef,
        buildRelationshipProfileData(
          post,
          nextListIds,
          !relationshipAdded,
        ),
        { merge: true },
      );

      if (wasSelected) {
        batch.delete(memberRef);
      } else {
        batch.set(
          memberRef,
          {
            relationshipId: relationshipDocumentId,
            personKey: post.author
              ? `reddit:${post.author.toLowerCase()}`
              : null,
            redditUsername: post.author || null,
            addedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      }

      await batch.commit();

      setSelectedListIds(nextListIds);
      setRelationshipAdded(true);

      emitRedditProfileAction(
        wasSelected ? "add_relationship" : "add_list",
        post,
        list.name,
      );
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not update this relationship.",
      );
    } finally {
      setSavingListId(null);
    }
  }

  async function createNewRelationshipList() {
    const currentUser = auth.currentUser;
    const cleanedName = newListName.trim();

    if (
      !currentUser ||
      !relationshipDocumentId ||
      !cleanedName ||
      savingListId
    ) {
      if (!currentUser) {
        setActionError("You must be signed in to create a list.");
      }
      return;
    }

    const duplicate = lists.find(
      (list) =>
        list.name.toLowerCase() === cleanedName.toLowerCase(),
    );

    if (duplicate) {
      setNewListName("");
      setShowNewListInput(false);

      if (!selectedListIds.includes(duplicate.id)) {
        await toggleRelationshipList(duplicate);
      }

      return;
    }

    const newListRef = doc(
      collection(
        db,
        "users",
        currentUser.uid,
        "relationshipLists",
      ),
    );
    const nextListIds = [...selectedListIds, newListRef.id];

    setSavingListId(newListRef.id);
    setActionError(null);

    try {
      const relationshipRef = doc(
        db,
        "users",
        currentUser.uid,
        "relationships",
        relationshipDocumentId,
      );
      const memberRef = doc(
        newListRef,
        "members",
        relationshipDocumentId,
      );
      const batch = writeBatch(db);

      batch.set(newListRef, {
        name: cleanedName,
        normalizedName: cleanedName.toLowerCase(),
        type: "relationship",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(
        relationshipRef,
        buildRelationshipProfileData(
          post,
          nextListIds,
          !relationshipAdded,
        ),
        { merge: true },
      );

      batch.set(memberRef, {
        relationshipId: relationshipDocumentId,
        personKey: post.author
          ? `reddit:${post.author.toLowerCase()}`
          : null,
        redditUsername: post.author || null,
        addedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await batch.commit();

      setLists((current) =>
        [...current, { id: newListRef.id, name: cleanedName }].sort(
          (first, second) =>
            first.name.localeCompare(second.name),
        ),
      );
      setSelectedListIds(nextListIds);
      setRelationshipAdded(true);
      setNewListName("");
      setShowNewListInput(false);

      emitRedditProfileAction("add_list", post, cleanedName);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not create this list.",
      );
    } finally {
      setSavingListId(null);
    }
  }

  async function toggleWatchlist() {
    const currentUser = auth.currentUser;

    if (
      !currentUser ||
      !relationshipDocumentId ||
      isSavingWatchlist
    ) {
      if (!currentUser) {
        setActionError("You must be signed in to use the watchlist.");
      }
      return;
    }

    const nextWatching = !watching;
    const watchlistRef = doc(
      db,
      "users",
      currentUser.uid,
      "relationshipWatchlist",
      relationshipDocumentId,
    );
    const batch = writeBatch(db);

    setIsSavingWatchlist(true);
    setActionError(null);

    try {
      if (nextWatching) {
        batch.set(
          watchlistRef,
          {
            relationshipId: relationshipDocumentId,
            personKey: post.author
              ? `reddit:${post.author.toLowerCase()}`
              : null,
            platform: "reddit",
            redditUsername: post.author || null,
            displayName:
              post.authorDisplayName ||
              post.authorProfile?.displayName ||
              post.author ||
              null,
            profileUrl,
            avatarUrl:
              getPostAvatarCandidate(post) ||
              getRedditDefaultAvatar(post.author || "reddit"),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
      } else {
        batch.delete(watchlistRef);
      }

      await batch.commit();

      setWatching(nextWatching);

      if (nextWatching) {
        emitRedditProfileAction("add_watchlist", post);
      }
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : "Could not update the watchlist.",
      );
    } finally {
      setIsSavingWatchlist(false);
    }
  }

  const selectedListNames = lists
    .filter((list) => selectedListIds.includes(list.id))
    .map((list) => list.name);

  return (
    <div
      role="dialog"
      aria-label={`${username} profile actions`}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      className="absolute left-[-8px] top-[27px] z-[70] w-[318px] overflow-visible rounded-[12px] border border-black/[0.08] bg-white p-[14px] shadow-[0_18px_45px_rgba(0,0,0,0.14),0_3px_12px_rgba(0,0,0,0.07)]"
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
          onClick={() => void addRelationshipOrOpenListPicker()}
          disabled={isLoadingLists || isSavingRelationship}
          className={cn(
            "inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border px-[9px] text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-70",
            relationshipAdded
              ? "border-[#d8eadf] bg-[#edf8f1] text-[#37704b]"
              : showLists
                ? "border-[#d9d3fb] bg-[#f5f2ff] text-[#6651a6]"
                : "border-[#dddddd] bg-white text-[#414141] hover:bg-[#f7f7f7]",
          )}
        >
          {isSavingRelationship ? (
            <LoaderCircle
              className="h-[14px] w-[14px] animate-spin"
              strokeWidth={1.8}
            />
          ) : relationshipAdded ? (
            <Check className="h-[14px] w-[14px]" strokeWidth={2} />
          ) : (
            <UserPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
          )}
          {isSavingRelationship
            ? "Saving…"
            : relationshipAdded
              ? "Added"
              : "Add relationship"}
          <ChevronRight
            className={cn(
              "h-[12px] w-[12px] transition-transform",
              showLists && "rotate-90",
            )}
            strokeWidth={1.8}
          />
        </button>

        <button
          type="button"
          onClick={() => void toggleWatchlist()}
          disabled={isSavingWatchlist}
          className={cn(
            "inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border px-[9px] text-[12px] font-medium transition-colors disabled:cursor-default disabled:opacity-70",
            watching
              ? "border-[#ddd8fa] bg-[#f3f0ff] text-[#6952ad]"
              : "border-[#dddddd] bg-white text-[#414141] hover:bg-[#f7f7f7]",
          )}
        >
          {isSavingWatchlist ? (
            <LoaderCircle
              className="h-[14px] w-[14px] animate-spin"
              strokeWidth={1.8}
            />
          ) : watching ? (
            <Check className="h-[14px] w-[14px]" strokeWidth={2} />
          ) : (
            <BookmarkPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
          )}
          {watching ? "Watching" : "Watchlist"}
        </button>

        {relationshipAdded ? (
          <button
            type="button"
            onClick={openRelationshipListPicker}
            className="inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border border-[#dddddd] bg-white px-[9px] text-[12px] font-medium text-[#414141] transition-colors hover:bg-[#f7f7f7]"
          >
            <ListPlus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            <span className="max-w-[108px] truncate">
              {selectedListNames.length === 0
                ? "Add to list"
                : selectedListNames.length === 1
                  ? selectedListNames[0]
                  : `${selectedListNames.length} lists`}
            </span>
          </button>
        ) : null}
      </div>

      {actionError ? (
        <p className="mt-[8px] rounded-[6px] bg-red-50 px-[8px] py-[6px] text-[11px] leading-[16px] text-red-700">
          {actionError}
        </p>
      ) : null}

      {showLists ? (
        <div className="mt-[8px] w-full rounded-[9px] border border-black/[0.09] bg-white p-[5px] shadow-[0_8px_22px_rgba(0,0,0,0.09)]">
          <div className="flex h-[31px] items-center justify-between px-[7px]">
            <span className="text-[12px] font-semibold text-[#3f3f3f]">
              Add to list
            </span>
            {relationshipAdded ? (
              <span className="text-[10px] text-[#999999]">
                {selectedListIds.length} selected
              </span>
            ) : (
              <span className="text-[10px] text-[#999999]">
                Choose a list
              </span>
            )}
          </div>

          <div className="max-h-[188px] overflow-y-auto">
            {isLoadingLists ? (
              <div className="flex h-[64px] items-center justify-center text-[#8b8b8b]">
                <LoaderCircle
                  className="h-[15px] w-[15px] animate-spin"
                  strokeWidth={1.8}
                />
              </div>
            ) : lists.length ? (
              lists.map((list) => {
                const selected = selectedListIds.includes(list.id);
                const saving = savingListId === list.id;

                return (
                  <button
                    key={list.id}
                    type="button"
                    disabled={Boolean(savingListId)}
                    onClick={() => void toggleRelationshipList(list)}
                    className="flex h-[32px] w-full items-center gap-[8px] rounded-[6px] px-[7px] text-left text-[12px] text-[#484848] transition-colors hover:bg-[#f5f5f5] disabled:cursor-default disabled:opacity-70"
                  >
                    <span
                      className={cn(
                        "flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-[3px] border",
                        selected
                          ? "border-[#8172f4] bg-[#8172f4] text-white"
                          : "border-[#d5d5d5] bg-white",
                      )}
                    >
                      {saving ? (
                        <LoaderCircle
                          className="h-[10px] w-[10px] animate-spin"
                          strokeWidth={2}
                        />
                      ) : selected ? (
                        <Check
                          className="h-[10px] w-[10px]"
                          strokeWidth={2.4}
                        />
                      ) : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {list.name}
                    </span>
                  </button>
                );
              })
            ) : (
              <div className="px-[8px] py-[12px] text-[11px] leading-[16px] text-[#8b8b8b]">
                This person is saved in All relationships. Create a list to organize them further.
              </div>
            )}
          </div>

          <div className="mt-[4px] border-t border-[#eeeeee] pt-[4px]">
            {showNewListInput ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void createNewRelationshipList();
                }}
                className="flex items-center gap-[5px] px-[3px] py-[2px]"
              >
                <input
                  autoFocus
                  value={newListName}
                  onChange={(event) => setNewListName(event.target.value)}
                  placeholder="List name"
                  className="h-[29px] min-w-0 flex-1 rounded-[6px] border border-[#dddddd] bg-white px-[7px] text-[12px] text-[#383838] outline-none focus:border-[#9b8ff4]"
                />
                <button
                  type="submit"
                  disabled={!newListName.trim() || Boolean(savingListId)}
                  className="flex h-[29px] w-[29px] shrink-0 items-center justify-center rounded-[6px] bg-[#8172f4] text-white disabled:cursor-default disabled:bg-[#d8d3f7]"
                  aria-label="Create relationship list"
                >
                  {savingListId ? (
                    <LoaderCircle
                      className="h-[13px] w-[13px] animate-spin"
                      strokeWidth={1.8}
                    />
                  ) : (
                    <Check
                      className="h-[13px] w-[13px]"
                      strokeWidth={2}
                    />
                  )}
                </button>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setNewListName("");
                  setShowNewListInput(true);
                }}
                className="flex h-[31px] w-full items-center gap-[7px] rounded-[6px] px-[7px] text-left text-[12px] font-medium text-[#4f4f4f] hover:bg-[#f5f5f5]"
              >
                <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                Create new list
              </button>
            )}
          </div>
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
  animate = true,
}: {
  text: string;
  startDelay?: number;
  animate?: boolean;
}) {
  const [visibleText, setVisibleText] = useState(animate ? "" : text);
  const [isTyping, setIsTyping] = useState(animate && Boolean(text));

  useEffect(() => {
    if (!animate) {
      setVisibleText(text);
      setIsTyping(false);
      return;
    }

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
  }, [animate, startDelay, text]);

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

function RedditContentTypeBadge({
  contentType,
}: {
  contentType: "post" | "comment";
}) {
  const isComment = contentType === "comment";

  return (
    <span
      className={cn(
        "mx-[5px] inline-flex h-[19px] translate-y-[-1px] items-center rounded-[5px] border-[0.5px] px-[6px] text-[10.5px] font-[600] leading-none",
        isComment
          ? "border-[#cfe6d2] bg-[#eef8ef] text-[#2f6f3a]"
          : "border-[#d5e3f1] bg-[#f1f7fd] text-[#3e6590]",
      )}
    >
      {isComment ? "Comment" : "Post"}
    </span>
  );
}

function RedditTimelinePost({
  post,
  index,
  animate = true,
}: {
  post: RedditPost;
  index: number;
  animate?: boolean;
}) {
  const [isVisible, setIsVisible] = useState(!animate || index === 0);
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
    if (!animate || index === 0) {
      setIsVisible(true);
      return;
    }

    setIsVisible(false);

    const timeoutId = window.setTimeout(() => {
      setIsVisible(true);
    }, index * 260);

    return () => window.clearTimeout(timeoutId);
  }, [animate, index, post.id]);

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
  const isComment = post.contentType === "comment";
  const contentType = isComment ? "comment" : "post";
  const discussionTitle =
    post.parentPostTitle ||
    post.title ||
    "Untitled Reddit discussion";
  const body =
    post.selftext?.trim() ||
    (isComment
      ? "This comment does not include any additional text."
      : "This post does not include any additional text.");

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
            </button>

            <RedditContentTypeBadge contentType={contentType} />

            <span>{isComment ? "commented on" : "posted"}</span>{" "}
            <a
              href={getRedditPostUrl(post)}
              target="_blank"
              rel="noreferrer"
              className="font-medium text-[#282828] hover:text-[#111111] hover:underline"
            >
              {discussionTitle}
            </a>{" "}
            <span className="text-[14px] text-[#8a8a8a]">
              in {subreddit}
              {post.createdUtc
                ? ` · ${formatRedditRelativeTime(post.createdUtc)}`
                : ""}
            </span>
          </p>

          <div className="flex shrink-0 items-center gap-[9px] pt-[1px]">
            <RelevanceScoreLines score={post.relevanceScore} />

            <a
              href={getRedditPostUrl(post)}
              target="_blank"
              rel="noreferrer"
              aria-label={isComment ? "Open Reddit comment" : "Open Reddit post"}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[#8a8a8a] opacity-0 transition-opacity hover:bg-black/[0.045] hover:text-[#303030] group-hover:opacity-100"
            >
              <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.7} />
            </a>
          </div>
        </div>

        <div className="min-w-0 pb-[13px]">
          <div className="select-text text-[15px] font-normal leading-[24px] tracking-[0em] text-[#303030]">
            <StreamingText text={body} startDelay={120} animate={animate} />
          </div>
        </div>

        <div className="flex items-center gap-4 pb-[6px] text-[12px] leading-[16px] text-[#858585]">
          <span>↑ {post.score}</span>
          <span className="flex items-center gap-1">
            <MessageSquareText className="h-[13px] w-[13px]" strokeWidth={1.7} />
            {post.numComments}{" "}
            {isComment
              ? post.numComments === 1
                ? "reply"
                : "replies"
              : post.numComments === 1
                ? "comment"
                : "comments"}
          </span>
          <span className="text-[#a5a5a5]">Reddit</span>
        </div>
      </div>
    </article>
  );
}


type RedditAuthorResultGroup = {
  id: string;
  authorLabel: string;
  results: RedditPost[];
};

function groupRedditResultsByAuthor(
  results: RedditPost[],
): RedditAuthorResultGroup[] {
  const groups = new Map<string, RedditAuthorResultGroup>();
  const orderedGroups: RedditAuthorResultGroup[] = [];

  results.forEach((result, index) => {
    const normalizedAuthor = result.author
      ?.replace(/^u\//i, "")
      .trim()
      .toLowerCase();
    const groupId = normalizedAuthor
      ? `author:${normalizedAuthor}`
      : `result:${result.contentType || "post"}:${result.id}:${index}`;

    let group = groups.get(groupId);

    if (!group) {
      group = {
        id: groupId,
        authorLabel: result.author
          ? `u/${result.author.replace(/^u\//i, "")}`
          : "Reddit user",
        results: [],
      };

      groups.set(groupId, group);
      orderedGroups.push(group);
    }

    group.results.push(result);
  });

  return orderedGroups;
}

function RedditAuthorResultGroup({
  group,
  index,
  animate = true,
}: {
  group: RedditAuthorResultGroup;
  index: number;
  animate?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const hiddenResultCount = Math.max(0, group.results.length - 1);
  const visibleResults = expanded
    ? group.results
    : group.results.slice(0, 1);

  return (
    <section>
      {visibleResults.map((post, resultIndex) => (
        <RedditTimelinePost
          key={`${group.id}:${post.contentType || "post"}:${post.id}:${post.subreddit || "reddit"}:${resultIndex}`}
          post={post}
          index={index + resultIndex}
          animate={animate}
        />
      ))}

      {hiddenResultCount > 0 ? (
        <div className="-mt-[12px] mb-[20px] ml-[36px]">
          <button
            type="button"
            onClick={() => setExpanded((current) => !current)}
            className="inline-flex h-[30px] items-center gap-[6px] rounded-[7px] border border-[#e1e1e1] bg-white px-[9px] text-[12px] font-[500] text-[#5f6165] shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-colors hover:bg-[#f7f7f7] hover:text-[#303236]"
          >
            <ChevronRight
              className={cn(
                "h-[13px] w-[13px] transition-transform",
                expanded && "rotate-90",
              )}
              strokeWidth={1.8}
            />
            {expanded
              ? `Hide additional results from ${group.authorLabel}`
              : `Show ${hiddenResultCount} more ${
                  hiddenResultCount === 1 ? "result" : "results"
                } from ${group.authorLabel}`}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function getStrongestAuthorResult(results: RedditPost[]) {
  return [...results].sort((first, second) => {
    const relevanceDifference =
      Number(second.relevanceScore || 0) -
      Number(first.relevanceScore || 0);

    if (relevanceDifference !== 0) return relevanceDifference;

    const dateDifference =
      Number(second.createdUtc || 0) -
      Number(first.createdUtc || 0);

    if (dateDifference !== 0) return dateDifference;

    return Number(second.score || 0) - Number(first.score || 0);
  })[0];
}

function RelevanceScoreLines({
  score,
}: {
  score?: number | null;
}) {
  const numericScore = Number(score);

  if (!Number.isFinite(numericScore)) return null;

  const normalizedScore = Math.max(0, Math.min(100, Math.round(numericScore)));
  const activeLineCount = normalizedScore > 0
    ? Math.max(1, Math.ceil(normalizedScore / 10))
    : 0;

  return (
    <div
      className="inline-flex items-center gap-[7px]"
      aria-label={`Relevance score ${normalizedScore} percent`}
      title={`Relevance score: ${normalizedScore}%`}
    >
      <div className="flex items-center gap-[2px]" aria-hidden="true">
        {Array.from({ length: 10 }).map((_, lineIndex) => (
          <span
            key={lineIndex}
            className={cn(
              "h-[12px] w-[2px] rounded-full",
              lineIndex < activeLineCount
                ? "bg-[#67C467]"
                : "bg-[#67C467]/20",
            )}
          />
        ))}
      </div>

      <span className="text-[11px] font-[500] tabular-nums text-[#6f7377]">
        {normalizedScore}%
      </span>
    </div>
  );
}

function RedditPersonResultCard({
  group,
  index,
  animate = true,
}: {
  group: RedditAuthorResultGroup;
  index: number;
  animate?: boolean;
}) {
  const post = getStrongestAuthorResult(group.results);
  const [isVisible, setIsVisible] = useState(!animate || index === 0);
  const [isProfileCardOpen, setIsProfileCardOpen] = useState(false);
  const profileCloseTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!animate || index === 0) {
      setIsVisible(true);
      return;
    }

    setIsVisible(false);

    const timeoutId = window.setTimeout(() => {
      setIsVisible(true);
    }, index * 180);

    return () => window.clearTimeout(timeoutId);
  }, [animate, index, group.id]);

  useEffect(() => {
    return () => {
      if (profileCloseTimerRef.current) {
        window.clearTimeout(profileCloseTimerRef.current);
      }
    };
  }, []);

  if (!post || !isVisible) return null;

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

  const normalizedUsername = post.author?.replace(/^u\//i, "").trim() || "";
  const username = normalizedUsername ? `u/${normalizedUsername}` : "Reddit user";
  const displayName =
    post.authorDisplayName ||
    post.authorProfile?.displayName ||
    post.authorProfile?.title ||
    null;
  const description = post.authorProfile?.publicDescription?.trim() || null;
  const profileUrl =
    post.authorProfileUrl ||
    post.authorProfile?.profileUrl ||
    (normalizedUsername
      ? `https://www.reddit.com/user/${encodeURIComponent(normalizedUsername)}`
      : "https://www.reddit.com");
  const isComment = post.contentType === "comment";
  const evidenceTitle =
    post.parentPostTitle ||
    post.title ||
    "Reddit conversation";
  const evidenceText =
    post.selftext?.trim() ||
    (isComment
      ? "This comment does not include any additional text."
      : "This post does not include any additional text.");
  const evidenceLabel = isComment ? "Matching comment" : "Matching post";
  const matchCount = group.results.length;
  const relevanceReason = post.relevanceReason?.trim() || null;

  return (
    <article className="mx-[6px] mb-[14px] rounded-[14px] p-[15px]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-[11px]">
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label={`Open ${username} profile actions`}
              onMouseEnter={openProfileCard}
              onMouseLeave={closeProfileCardSoon}
              onFocus={openProfileCard}
              onBlur={closeProfileCardSoon}
              className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/50"
            >
              <RedditAuthorAvatar post={post} size={42} />
            </button>

            <RedditProfileHoverCard
              post={post}
              open={isProfileCardOpen}
              onEnter={openProfileCard}
              onLeave={closeProfileCardSoon}
            />
          </div>

          <div className="min-w-0 pt-[1px]">
            <button
              type="button"
              onMouseEnter={openProfileCard}
              onMouseLeave={closeProfileCardSoon}
              onFocus={openProfileCard}
              onBlur={closeProfileCardSoon}
              className="block max-w-full truncate rounded-[3px] text-left text-[15px] font-semibold leading-[20px] text-[#202124] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
            >
              {username}
            </button>

            {displayName && displayName !== username ? (
              <div className="mt-[1px] truncate text-[12px] leading-[17px] text-[#777777]">
                {displayName}
              </div>
            ) : null}

            <div className="mt-[3px] flex flex-wrap items-center gap-x-[7px] text-[11px] leading-[16px] text-[#999999]">
              <span>Reddit profile</span>
              <span>·</span>
              <span>
                {matchCount} matching {matchCount === 1 ? "conversation" : "conversations"}
              </span>
              {Number.isFinite(Number(post.authorProfile?.totalKarma)) ? (
                <>
                  <span>·</span>
                  <span>{Number(post.authorProfile?.totalKarma).toLocaleString()} karma</span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-[10px]">
          <RelevanceScoreLines score={post.relevanceScore} />

          <a
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${username} on Reddit`}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#303030]"
          >
            <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.7} />
          </a>
        </div>
      </div>

      {description ? (
        <p className="mt-[11px] line-clamp-2 text-[12px] leading-[18px] text-[#5f6165]">
          {description}
        </p>
      ) : null}

      {relevanceReason ? (
        <div className="mt-[12px] rounded-[9px] bg-[#f6f6f6] px-[11px] py-[9px] text-[12px] leading-[18px] text-[#505257]">
          <span className="font-semibold text-[#303236]">Why this person matched: </span>
          {relevanceReason}
        </div>
      ) : null}

      <div className="mt-[12px] rounded-[10px] bg-[#fcfcfc] px-[12px] py-[10px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.045em] text-[#969696]">
            {evidenceLabel}
          </span>
          <span className="text-[11px] text-[#9a9a9a]">
            r/{post.subreddit || "reddit"}
            {post.createdUtc ? ` · ${formatRedditRelativeTime(post.createdUtc)}` : ""}
          </span>
        </div>

        <a
          href={getRedditPostUrl(post)}
          target="_blank"
          rel="noreferrer"
          className="mt-[5px] block text-[13px] font-semibold leading-[18px] text-[#2c2d30] hover:underline"
        >
          {evidenceTitle}
        </a>

        <p className="mt-[5px] line-clamp-3 text-[12px] leading-[18px] text-[#66686c]">
          {evidenceText}
        </p>
      </div>
    </article>
  );
}

function SavedSearchSkeleton() {
  const bodyLineWidths = [
    ["w-[92%]", "w-[84%]", "w-[76%]"],
    ["w-[88%]", "w-[95%]", "w-[64%]"],
    ["w-[94%]", "w-[81%]", "w-[70%]"],
    ["w-[86%]", "w-[91%]", "w-[58%]"],
  ];

  return (
    <div
      role="status"
      aria-label="Loading saved Discover search"
      className="animate-pulse"
    >
      <span className="sr-only">Loading saved search</span>

      <div className="ml-auto h-[38px] w-[64%] max-w-[470px] rounded-[12px] bg-[#e9e9e9]" />

      <div className="mt-[24px] px-[6px]">
        <div className="h-[12px] w-[92px] rounded-full bg-[#e5e5e5]" />
      </div>

      <div className="mt-[24px] space-y-[30px]">
        {bodyLineWidths.map((lineWidths, index) => (
          <div
            key={index}
            className="mx-[6px] grid grid-cols-[24px_minmax(0,1fr)] gap-[6px]"
          >
            <div className="mt-[2px] h-[18px] w-[18px] rounded-full bg-[#dedede]" />

            <div className="min-w-0">
              <div className="flex items-center gap-[7px]">
                <div className="h-[12px] w-[116px] rounded-full bg-[#dfdfdf]" />
                <div className="h-[18px] w-[38px] rounded-[5px] bg-[#e8e8e8]" />
                <div className="h-[12px] w-[48%] rounded-full bg-[#e4e4e4]" />
              </div>

              <div className="mt-[19px] space-y-[10px]">
                {lineWidths.map((widthClass, lineIndex) => (
                  <div
                    key={lineIndex}
                    className={cn(
                      "h-[11px] rounded-full bg-[#e7e7e7]",
                      widthClass,
                    )}
                  />
                ))}
              </div>

              <div className="mt-[18px] flex items-center gap-[14px]">
                <div className="h-[9px] w-[28px] rounded-full bg-[#e9e9e9]" />
                <div className="h-[9px] w-[68px] rounded-full bg-[#e9e9e9]" />
                <div className="h-[9px] w-[38px] rounded-full bg-[#ececec]" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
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
  const router = useRouter();
  const [savedSearchIdFromUrl, setSavedSearchIdFromUrl] = useState("");

  useEffect(() => {
    const syncSavedSearchIdFromUrl = () => {
      const nextSearchId =
        new URLSearchParams(window.location.search).get("searchId")?.trim() || "";

      setSavedSearchIdFromUrl((currentSearchId) =>
        currentSearchId === nextSearchId ? currentSearchId : nextSearchId,
      );
    };

    syncSavedSearchIdFromUrl();
    window.addEventListener("popstate", syncSavedSearchIdFromUrl);

    return () => {
      window.removeEventListener("popstate", syncSavedSearchIdFromUrl);
    };
  }, []);

  // Keep ?searchId= in sync when App Router updates the URL while preserving
  // this client component instance.
  useEffect(() => {
    const nextSearchId =
      new URLSearchParams(window.location.search).get("searchId")?.trim() || "";

    setSavedSearchIdFromUrl((currentSearchId) =>
      currentSearchId === nextSearchId ? currentSearchId : nextSearchId,
    );
  });

  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [posts, setPosts] = useState<RedditPost[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isLoadingSavedSearch, setIsLoadingSavedSearch] = useState(false);
  const [animateCurrentResults, setAnimateCurrentResults] = useState(false);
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
  const loadedSavedSearchIdRef = useRef<string | null>(null);

  const canSubmit =
    query.trim().length > 0 &&
    !isSearching &&
    !isLoadingSavedSearch;
  const isChatEmpty =
    messages.length === 0 &&
    posts.length === 0 &&
    !savedSearchIdFromUrl &&
    !isLoadingSavedSearch;
  const groupedPosts = groupRedditResultsByAuthor(posts);
  const currentResultView = inferDiscoverResultView(
    currentSearchQuery || messages[messages.length - 1] || "",
  );
  const visibleResultCount =
    currentResultView === "people"
      ? groupedPosts.length
      : posts.length;

  function replaceDiscoverSearchId(searchId: string | null) {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);

    if (searchId) {
      params.set("searchId", searchId);
    } else {
      params.delete("searchId");
    }

    params.delete("newSearch");

    const queryString = params.toString();
    const href = queryString
      ? `${window.location.pathname}?${queryString}`
      : window.location.pathname;

    router.replace(href, { scroll: false });
  }

  useEffect(() => {
    let cancelled = false;

    async function loadSavedSearch(uid: string, searchId: string) {
      if (loadedSavedSearchIdRef.current === searchId) return;

      const loadId = activeSearchIdRef.current + 1;
      activeSearchIdRef.current = loadId;
      loadedSavedSearchIdRef.current = searchId;

      setIsLoadingSavedSearch(true);
      setIsSearching(false);
      setAnimateCurrentResults(false);
      setSearchError(null);
      setTrackSearchError(null);

      // Keep the currently visible saved search on screen while the next one
      // loads. Clearing these here makes Discover briefly render its empty
      // home state between saved searches.

      try {
        const searchRef = doc(
          db,
          "users",
          uid,
          "redditSearches",
          searchId,
        );

        const [searchSnapshot, resultSnapshot, trackedSnapshot] =
          await Promise.all([
            getDoc(searchRef),
            getDocs(collection(searchRef, "posts")),
            getDoc(
              doc(db, "users", uid, "trackedSearches", searchId),
            ),
          ]);

        if (cancelled || activeSearchIdRef.current !== loadId) return;

        if (!searchSnapshot.exists()) {
          throw new Error("This saved Discover search no longer exists.");
        }

        const searchData = searchSnapshot.data();
        const savedQuery =
          typeof searchData.query === "string"
            ? searchData.query.trim()
            : "";

        const savedPosts = resultSnapshot.docs
          .map((resultDocument) => ({
            id: resultDocument.id,
            ...(resultDocument.data() as Omit<RedditPost, "id">),
          }))
          .filter((post) => Boolean(post.id))
          .sort((first, second) => {
            const relevanceDifference =
              Number(second.relevanceScore || 0) -
              Number(first.relevanceScore || 0);

            if (relevanceDifference !== 0) {
              return relevanceDifference;
            }

            const queryDifference =
              (second.matchedQueries?.length || 0) -
              (first.matchedQueries?.length || 0);

            if (queryDifference !== 0) {
              return queryDifference;
            }

            const scoreDifference =
              Number(second.score || 0) - Number(first.score || 0);

            if (scoreDifference !== 0) {
              return scoreDifference;
            }

            return Number(second.createdUtc || 0) - Number(first.createdUtc || 0);
          });

        setQuery("");
        setMessages(savedQuery ? [savedQuery] : []);
        setPosts(savedPosts);
        setCurrentSearchId(searchId);
        setCurrentSearchQuery(savedQuery);
        setIsSearchTracked(
          trackedSnapshot.exists() &&
            trackedSnapshot.data().isActive !== false,
        );
      } catch (error) {
        if (cancelled || activeSearchIdRef.current !== loadId) return;

        // Preserve the previously visible search when the new saved search
        // cannot be loaded. This prevents a second flash back to the empty
        // Discover screen and leaves the user with useful context.
        loadedSavedSearchIdRef.current = null;
        setSearchError(
          error instanceof Error
            ? error.message
            : "Could not load this saved Discover search.",
        );
      } finally {
        if (!cancelled && activeSearchIdRef.current === loadId) {
          setIsLoadingSavedSearch(false);
        }
      }
    }

    const unsubscribe = onAuthStateChanged(auth, (user) => {
      if (!savedSearchIdFromUrl) {
        loadedSavedSearchIdRef.current = null;
        setIsLoadingSavedSearch(false);
        return;
      }

      if (!user) {
        setSearchError("You must be signed in to open a saved search.");
        setIsLoadingSavedSearch(false);
        return;
      }

      void loadSavedSearch(user.uid, savedSearchIdFromUrl);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [savedSearchIdFromUrl]);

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
    loadedSavedSearchIdRef.current = null;
    replaceDiscoverSearchId(null);
    setAnimateCurrentResults(false);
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
        resultView: currentResultView,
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

    if (!cleanedQuery || isSearching || isLoadingSavedSearch) return;

    const currentUser = auth.currentUser;

    if (!currentUser) {
      setSearchError("You must be signed in to search Reddit.");
      return;
    }

    const activeSearchId =
      activeSearchIdRef.current + 1;
    activeSearchIdRef.current = activeSearchId;

    // Each Discover search is its own saved session, not another message
    // appended to the previous search.
    setMessages([cleanedQuery]);
    loadedSavedSearchIdRef.current = null;
    setAnimateCurrentResults(true);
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
          getCallableErrorMessage(
            payload,
            "We couldn't complete the Reddit search. Please try again.",
          ),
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
      loadedSavedSearchIdRef.current = result.searchId;
      replaceDiscoverSearchId(result.searchId);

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

      const fallbackMessage =
        "We couldn't complete the Reddit search. Please try again.";

      setSearchError(
        isAbortError
          ? "The search took too long. Please try again."
          : sanitizeUserFacingErrorMessage(
              error instanceof Error ? error.message : null,
              fallbackMessage,
            ),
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
              {isLoadingSavedSearch ? (
                <SavedSearchSkeleton />
              ) : (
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
                    {currentResultView === "people"
                      ? "Finding matching people on Reddit…"
                      : "Searching Reddit posts and comments…"}
                  </div>
                ) : null}

                {searchError ? (
                  <div className="rounded-[12px] border border-red-200 bg-red-50 px-4 py-3 text-[14px] leading-5 text-red-700">
                    {searchError}
                  </div>
                ) : null}

                {!isSearching && !isLoadingSavedSearch && !searchError && messages.length > 0 && posts.length === 0 ? (
                  <div className="rounded-[12px] border border-[#e7e7e7] bg-white px-4 py-4 text-[14px] text-[#666666]">
                    {currentResultView === "people"
                      ? "No matching people were found. Try a shorter or broader description."
                      : "No matching Reddit posts or comments were found. Try a shorter keyword or phrase."}
                  </div>
                ) : null}

                {posts.length > 0 ? (
                  <div className="mt-[14px]">
                    <div className="mb-[12px] flex min-h-[30px] items-center justify-between gap-3 px-[6px]">
                      <div className="text-[13px] font-normal leading-[18px] text-[#777777]">
                        {currentResultView === "people"
                          ? `${visibleResultCount} ${
                              visibleResultCount === 1 ? "person" : "people"
                            } found`
                          : `${visibleResultCount} ${
                              visibleResultCount === 1 ? "result" : "results"
                            } found`}
                      </div>

                    
                    </div>

                    {trackSearchError ? (
                      <div className="mb-[12px] px-[6px] text-[12px] leading-[17px] text-red-600">
                        {trackSearchError}
                      </div>
                    ) : null}

                    <div>
                      {currentResultView === "people"
                        ? groupedPosts.map((group, index) => (
                            <RedditPersonResultCard
                              key={`${messages[messages.length - 1] || "search"}-${group.id}`}
                              group={group}
                              index={index}
                              animate={animateCurrentResults}
                            />
                          ))
                        : groupedPosts.map((group, index) => (
                            <RedditAuthorResultGroup
                              key={`${messages[messages.length - 1] || "search"}-${group.id}`}
                              group={group}
                              index={index}
                              animate={animateCurrentResults}
                            />
                          ))}
                    </div>
                  </div>
                ) : null}
              </div>
              )}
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