"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  Bell,
  ContactRound,
  User as UserIcon,
  ListTodo,
  Target,
  ThumbsUp,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  arrayUnion,
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import { useWorkspace } from "../WorkspaceContext";


const NOTIFICATION_REFRESH_INTERVAL_MS = 60_000; // refresh every 1 minute
const NOTIFICATION_REFRESH_THROTTLE_MS = 55_000; // prevents duplicate refreshes inside the same minute

const FALLBACK_REDDIT_AVATAR_DATA_URI =
  "data:image/svg+xml;charset=UTF-8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
      <circle cx="32" cy="32" r="32" fill="#E9EEF9"/>
      <circle cx="32" cy="34" r="18" fill="#7C94D8"/>
      <circle cx="25" cy="32" r="2.5" fill="white"/>
      <circle cx="39" cy="32" r="2.5" fill="white"/>
      <path d="M24 41c5 4 11 4 16 0" fill="none" stroke="white" stroke-width="2.5" stroke-linecap="round"/>
      <path d="M32 16l7-5" fill="none" stroke="#7C94D8" stroke-width="2.5" stroke-linecap="round"/>
      <circle cx="41" cy="10" r="3" fill="#7C94D8"/>
    </svg>`,
  );

type RefreshRedditNotificationsRequest = {
  organisationId: string;
  workspaceId: string;
};

type RefreshRedditNotificationsResponse = {
  success: boolean;
  accountsProcessed: number;
  notificationsCreated: number;
  summaries?: Array<{
    accountId: string;
    conversationsChecked: number;
    postsChecked: number;
    notificationsCreated: number;
  }>;
};

type RefreshLinkedInNotificationsResponse = {
  success: boolean;
  chatsChecked: number;
  messagesChecked: number;
  notificationsCreated: number;
  reason?: string;
};

type NotificationDoc = {
  id: string;
  ownerUid?: string;
  title?: string;
  message?: string;
  body?: string;
  href?: string;
  type?: string;
  kind?: string;
  category?: string;
  event?: string;
  platform?: string;
  source?: string;
  accountId?: string;
  redditUsername?: string;
  personKey?: string;
  chatId?: string;
  conversationId?: string;
  messageId?: string;
  postId?: string;
  commentId?: string;
  parentCommentId?: string | null;
  subreddit?: string | null;
  sourceUrl?: string | null;
  delta?: number;
  likeCount?: number;
  previousLikeCount?: number;
  avatar?: string;
  avatarUrl?: string;
  redditAvatarUrl?: string;
  profileImage?: string;
  profileImageUrl?: string;
  profilePicture?: string;
  profilePictureUrl?: string;
  iconImg?: string;
  snoovatarImg?: string;
  unread?: boolean;
  read?: boolean;
  readAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type SidebarNotificationsProps = {
  /** "sidebar" = row in the sidebar, "header" = round bell in the top header. */
  variant?: "sidebar" | "header";
  collapsed?: boolean;
  shellTopPx: number;
  userId?: string | null;
  onTriggerClick?: () => void;
};

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";
const NOTIFICATION_READ_IDS_STORAGE_PREFIX =
  "bantico.notifications.readIds";

function getNotificationReadIdsStorageKey(
  userId: string,
  workspaceContext: BanticoWorkspaceContext | null,
) {
  if (
    !userId ||
    !workspaceContext
  ) {
    return "";
  }

  return [
    NOTIFICATION_READ_IDS_STORAGE_PREFIX,
    workspaceContext.organisationId,
    workspaceContext.workspaceId,
    userId,
  ].join(":");
}

function readLocalNotificationReadIds(
  userId: string,
  workspaceContext: BanticoWorkspaceContext | null,
) {
  if (
    typeof window === "undefined"
  ) {
    return new Set<string>();
  }

  const storageKey =
    getNotificationReadIdsStorageKey(
      userId,
      workspaceContext,
    );

  if (!storageKey) {
    return new Set<string>();
  }

  try {
    const raw =
      window.localStorage.getItem(
        storageKey,
      );

    if (!raw) {
      return new Set<string>();
    }

    const parsed =
      JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return new Set<string>();
    }

    return new Set<string>(
      parsed
        .map(cleanId)
        .filter(Boolean),
    );
  } catch {
    return new Set<string>();
  }
}

function persistLocalNotificationReadIds(
  userId: string,
  workspaceContext: BanticoWorkspaceContext | null,
  readIds: ReadonlySet<string>,
) {
  if (
    typeof window === "undefined"
  ) {
    return;
  }

  const storageKey =
    getNotificationReadIdsStorageKey(
      userId,
      workspaceContext,
    );

  if (!storageKey) {
    return;
  }

  try {
    window.localStorage.setItem(
      storageKey,
      JSON.stringify(
        Array.from(readIds).slice(
          -500,
        ),
      ),
    );
  } catch {
    // Local persistence must never block notification navigation.
  }
}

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
    // Browser storage must never block notifications.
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
    const routeParams = new URLSearchParams(window.location.search);
    const organisationId =
      routeParams.get("organisationId")?.trim() ||
      routeParams.get("organizationId")?.trim() ||
      "";
    const workspaceId =
      routeParams.get("workspaceId")?.trim() ||
      routeParams.get("workSpaceId")?.trim() ||
      "";

    if (organisationId && workspaceId) {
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

    if (workspaceSnapshot.exists()) {
      return stored;
    }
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
        limit(10),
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

    const workspaceDocument = personDocument.ref.parent.parent;
    const organisationDocument = workspaceDocument?.parent.parent;

    if (
      workspaceDocument &&
      organisationDocument &&
      workspaceDocument.parent.id === "WorkSpace" &&
      organisationDocument.parent.id === "Organisation"
    ) {
      const ids = {
        organisationId: organisationDocument.id,
        workspaceId: workspaceDocument.id,
      };
      persistWorkspaceIds(ids);
      return ids;
    }

    const organisationId =
      cleanStoredId(data.organisationId) ||
      cleanStoredId(data.organizationId);
    const workspaceId =
      cleanStoredId(data.workspaceId) || cleanStoredId(data.workSpaceId);

    if (organisationId && workspaceId) {
      const ids = { organisationId, workspaceId };
      persistWorkspaceIds(ids);
      return ids;
    }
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

type RedditAvatarLookup = Record<string, string>;

type RedditAvatarSource = {
  id: string;
  data: DocumentData;
};

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeStatusKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

const REDDIT_AVATAR_PATHS: string[][] = [
  ["redditAvatarUrl"],
  ["comment", "from", "picture"],
  ["comment", "from", "avatar"],
  ["comment", "from", "avatarUrl"],
  ["comment", "from", "profileImage"],
  ["comment", "from", "profileImageUrl"],
  ["comment", "from", "profilePicture"],
  ["comment", "from", "profilePictureUrl"],
  ["comment", "from", "iconImg"],
  ["comment", "from", "snoovatarImg"],
  ["comment", "author", "picture"],
  ["comment", "author", "avatar"],
  ["comment", "author", "avatarUrl"],
  ["comment", "author", "profileImage"],
  ["comment", "author", "profileImageUrl"],
  ["comment", "author", "profilePicture"],
  ["from", "picture"],
  ["from", "avatar"],
  ["from", "avatarUrl"],
  ["from", "profileImage"],
  ["from", "profileImageUrl"],
  ["from", "profilePicture"],
  ["from", "profilePictureUrl"],
  ["from", "iconImg"],
  ["from", "snoovatarImg"],
  ["author", "picture"],
  ["author", "avatar"],
  ["author", "avatarUrl"],
  ["author", "profileImage"],
  ["author", "profileImageUrl"],
  ["author", "profilePicture"],
  ["message", "sender", "picture"],
  ["message", "sender", "avatar"],
  ["message", "sender", "avatarUrl"],
  ["message", "sender", "profileImage"],
  ["message", "sender", "profilePicture"],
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
  ["profileImage"],
  ["profileImageUrl"],
  ["profile_image"],
  ["profile_image_url"],
  ["profilePicture"],
  ["profilePictureUrl"],
  ["photoUrl"],
  ["picture"],
  ["image"],
  ["imageUrl"],
  ["thumbnail"],
  ["iconImg"],
  ["icon_img"],
  ["snoovatarImg"],
  ["snoovatar_img"],
  ["participant", "picture"],
  ["participant", "avatar"],
  ["participant", "avatarUrl"],
  ["participant", "image"],
  ["participant", "imageUrl"],
  ["participant", "profileImage"],
  ["participant", "profilePicture"],
  ["participant", "iconImg"],
  ["contact", "picture"],
  ["contact", "avatar"],
  ["contact", "avatarUrl"],
  ["contact", "imageUrl"],
  ["contact", "profilePicture"],
  ["profile", "avatar"],
  ["profile", "avatarUrl"],
  ["profile", "image"],
  ["profile", "imageUrl"],
  ["profile", "profileImage"],
  ["profile", "profilePicture"],
  ["profile", "iconImg"],
  ["data", "avatar"],
  ["data", "avatarUrl"],
  ["data", "profileImage"],
  ["data", "profilePicture"],
  ["data", "iconImg"],
  ["data", "snoovatarImg"],
];

function readPathValue(value: unknown, path: string[]) {
  let current: unknown = value;

  for (const key of path) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function cleanAvatarUrl(value: unknown) {
  const url = safeString(value);

  if (
    !url ||
    url === "null" ||
    url === "undefined" ||
    url === "[object Object]"
  ) {
    return "";
  }

  if (url.startsWith("//")) return `https:${url}`;
  return url;
}

function getRedditAvatarFromData(value: unknown) {
  for (const path of REDDIT_AVATAR_PATHS) {
    const avatarUrl = cleanAvatarUrl(readPathValue(value, path));
    if (avatarUrl) return avatarUrl;
  }

  return "";
}

function normalizeRedditUsername(value: unknown) {
  return safeString(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function getNotificationRedditUsername(notification: NotificationDoc) {
  const directUsername = normalizeRedditUsername(notification.redditUsername);
  if (directUsername) return directUsername;

  const personKey = safeString(notification.personKey);
  if (personKey.toLowerCase().startsWith("reddit:")) {
    const personKeyUsername = normalizeRedditUsername(personKey);
    if (personKeyUsername) return personKeyUsername;
  }

  const searchableText = [
    notification.title,
    notification.message,
    notification.body,
  ]
    .map(safeString)
    .join(" ");
  const titleMatch = searchableText.match(/(?:^|\s)u\/([A-Za-z0-9_-]{3,20})/i);

  return normalizeRedditUsername(titleMatch?.[1]);
}

function getDefaultRedditAvatar(username: string) {
  if (!username) return "";

  let hash = 0;
  for (let index = 0; index < username.length; index += 1) {
    hash = (hash * 31 + username.charCodeAt(index)) >>> 0;
  }

  const avatarNumber = (hash % 7) + 1;
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${avatarNumber}.png`;
}

function normalizeLookupValue(value: unknown) {
  return cleanId(value).toLowerCase();
}

function addAvatarLookupValue(
  lookup: RedditAvatarLookup,
  prefix: string,
  value: unknown,
  avatarUrl: string,
) {
  const normalized = normalizeLookupValue(value);
  if (!normalized || !avatarUrl) return;
  lookup[`${prefix}:${normalized}`] = avatarUrl;
}

function addUsernameAvatarLookup(
  lookup: RedditAvatarLookup,
  value: unknown,
  avatarUrl: string,
) {
  const username = normalizeRedditUsername(value);
  if (!username || !avatarUrl) return;

  lookup[`username:${username}`] = avatarUrl;
  lookup[`person:reddit:${username}`] = avatarUrl;
}

function buildRedditAvatarLookup(sources: RedditAvatarSource[]) {
  const lookup: RedditAvatarLookup = {};

  sources.forEach(({ id, data }) => {
    const avatarUrl = getRedditAvatarFromData(data);
    if (!avatarUrl) return;

    addAvatarLookupValue(lookup, "doc", id, avatarUrl);
    addAvatarLookupValue(lookup, "chat", id, avatarUrl);

    [
      data.chatId,
      data.redditChatId,
      data.threadId,
    ].forEach((value) => addAvatarLookupValue(lookup, "chat", value, avatarUrl));

    [
      data.conversationId,
      data.zernioConversationId,
      data.platformConversationId,
      data.contactId,
    ].forEach((value) =>
      addAvatarLookupValue(lookup, "conversation", value, avatarUrl),
    );

    [
      data.personKey,
      data.profileKey,
    ].forEach((value) => addAvatarLookupValue(lookup, "person", value, avatarUrl));

    [
      data.participantUsername,
      data.participantName,
      data.redditUsername,
      data.username,
      data.authorUsername,
      data.author,
      readPathValue(data, ["from", "username"]),
      readPathValue(data, ["from", "name"]),
      readPathValue(data, ["author", "username"]),
      readPathValue(data, ["author", "name"]),
      readPathValue(data, ["comment", "from", "username"]),
      readPathValue(data, ["comment", "from", "name"]),
      readPathValue(data, ["comment", "author", "username"]),
      readPathValue(data, ["comment", "author", "name"]),
      readPathValue(data, ["message", "sender", "username"]),
      readPathValue(data, ["message", "sender", "name"]),
      readPathValue(data, ["participant", "username"]),
      readPathValue(data, ["participant", "name"]),
      readPathValue(data, ["contact", "username"]),
      readPathValue(data, ["contact", "name"]),
      readPathValue(data, ["profile", "username"]),
      readPathValue(data, ["profile", "name"]),
    ].forEach((value) => addUsernameAvatarLookup(lookup, value, avatarUrl));

    addUsernameAvatarLookup(lookup, id, avatarUrl);
  });

  return lookup;
}

function getNotificationAvatar(
  notification: NotificationDoc,
  avatarLookup: RedditAvatarLookup,
) {
  const directAvatar = getRedditAvatarFromData(notification);
  if (directAvatar) return directAvatar;

  const chatId = normalizeLookupValue(notification.chatId);
  const conversationId = normalizeLookupValue(notification.conversationId);
  const personKey = normalizeLookupValue(notification.personKey);
  const username = getNotificationRedditUsername(notification);

  const candidateKeys = [
    chatId ? `chat:${chatId}` : "",
    chatId ? `doc:${chatId}` : "",
    conversationId ? `conversation:${conversationId}` : "",
    personKey ? `person:${personKey}` : "",
    username ? `username:${username}` : "",
    username ? `person:reddit:${username}` : "",
  ].filter(Boolean);

  for (const key of candidateKeys) {
    const avatarUrl = avatarLookup[key];
    if (avatarUrl) return avatarUrl;
  }

  return getDefaultRedditAvatar(username);
}

function isRedditPersonNotification(notification: NotificationDoc) {
  const kind = getNotificationKind(notification);

  return Boolean(
    safeString(notification.redditUsername) ||
      safeString(notification.personKey) ||
      safeString(notification.chatId) ||
      safeString(notification.conversationId) ||
      kind.includes("dm") ||
      kind.includes("message") ||
      kind.includes("comment") ||
      kind.includes("reply"),
  );
}

function getTimestampMilliseconds(value: unknown) {
  if (!value) return 0;

  if (
    typeof value === "object" &&
    value !== null &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isNotificationUnread(
  notification: NotificationDoc,
  notificationsReadThroughAtMs = 0,
  notificationReadIds:
    ReadonlySet<string> = new Set(),
) {
  if (
    notificationReadIds.has(
      notification.id,
    )
  ) {
    return false;
  }

  const notificationReadAtMs =
    getTimestampMilliseconds(
      notification.readAt,
    );

  if (notificationReadAtMs > 0) {
    return false;
  }

  const notificationCreatedAtMs =
    getTimestampMilliseconds(notification.createdAt) ||
    getTimestampMilliseconds(notification.updatedAt);

  if (
    notificationsReadThroughAtMs > 0 &&
    notificationCreatedAtMs > 0 &&
    notificationCreatedAtMs <= notificationsReadThroughAtMs
  ) {
    return false;
  }

  if (typeof notification.unread === "boolean") {
    return notification.unread;
  }

  if (typeof notification.read === "boolean") {
    return !notification.read;
  }

  return true;
}

function getNotificationKind(notification: NotificationDoc) {
  return normalizeStatusKey(
    notification.type ||
      notification.kind ||
      notification.category ||
      notification.event,
  );
}

function getMixpanelNotificationCategory(
  notification: NotificationDoc,
) {
  const kind =
    getNotificationKind(
      notification,
    );

  if (
    kind ===
      "reddit_dm_reply" ||
    kind ===
      "message_received" ||
    kind.includes(
      "dm",
    )
  ) {
    return "dm_reply";
  }

  if (
    kind ===
      "reddit_comment_reply" ||
    kind.includes(
      "comment_reply",
    ) ||
    kind.includes(
      "reply",
    )
  ) {
    return "comment_reply";
  }

  if (
    kind ===
      "reddit_new_comment" ||
    kind ===
      "comment_received" ||
    kind.includes(
      "comment",
    )
  ) {
    return "new_comment";
  }

  if (
    kind.includes(
      "upvote",
    ) ||
    kind.includes(
      "reaction",
    ) ||
    kind.includes(
      "like",
    )
  ) {
    return "upvote";
  }

  if (
    kind.includes(
      "opportunity",
    ) ||
    kind.includes(
      "lead",
    )
  ) {
    return "opportunity";
  }

  if (
    kind.includes(
      "follow",
    ) ||
    kind.includes(
      "task",
    )
  ) {
    return "task";
  }

  return "other";
}

function getNotificationActor(notification: NotificationDoc) {
  const username = getNotificationRedditUsername(notification);

  return username ? `u/${username}` : "Someone";
}

function getNotificationTitle(notification: NotificationDoc) {
  const kind = getNotificationKind(notification);
  const actor = getNotificationActor(notification);

  if (kind === "reddit_dm_reply" || kind === "message_received") {
    return `${actor} replied to your Reddit DM`;
  }

  if (kind === "reddit_comment_reply") {
    return `${actor} replied to your Reddit comment`;
  }

  if (kind === "reddit_new_comment" || kind === "comment_received") {
    return `${actor} commented on your Reddit post`;
  }

  if (
    kind === "reddit_upvote_increase" ||
    kind === "reaction_received" ||
    kind.includes("upvote")
  ) {
    const delta = Number(notification.delta);

    if (Number.isFinite(delta) && delta > 0) {
      return `Your Reddit post gained ${delta} new ${delta === 1 ? "upvote" : "upvotes"}`;
    }

    return "Your Reddit post received new upvotes";
  }

  return (
    safeString(notification.title) ||
    safeString(notification.message) ||
    safeString(notification.body) ||
    "Bantico notification"
  );
}

function getNotificationPreview(notification: NotificationDoc) {
  const kind = getNotificationKind(notification);
  const message =
    safeString(notification.message) || safeString(notification.body);

  if (message) return message;

  if (kind.includes("upvote") || kind === "reaction_received") {
    const likeCount = Number(notification.likeCount);

    if (Number.isFinite(likeCount) && likeCount >= 0) {
      return `${likeCount} total Reddit ${likeCount === 1 ? "upvote" : "upvotes"}`;
    }
  }

  const rawTitle = safeString(notification.title);
  const cleanTitle = getNotificationTitle(notification);

  return rawTitle && rawTitle !== cleanTitle ? rawTitle : "";
}

function getNotificationDetailHref(
  notification: NotificationDoc,
  avatarUrl = "",
  workspaceContext:
    BanticoWorkspaceContext | null = null,
  userId = "",
) {
  const pathname =
    `/SidebarNotifications/${encodeURIComponent(
      notification.id,
    )}`;
  const searchParams =
    new URLSearchParams();
  const cleanAvatarUrl =
    avatarUrl.trim();
  const cleanUserId =
    userId.trim();

  if (
    workspaceContext?.organisationId
  ) {
    searchParams.set(
      "organisationId",
      workspaceContext.organisationId,
    );
  }

  if (
    workspaceContext?.workspaceId
  ) {
    searchParams.set(
      "workspaceId",
      workspaceContext.workspaceId,
    );
  }

  if (cleanUserId) {
    searchParams.set(
      "userId",
      cleanUserId,
    );
  }

  if (cleanAvatarUrl) {
    searchParams.set(
      "avatar",
      cleanAvatarUrl,
    );
  }

  const queryString =
    searchParams.toString();

  return queryString
    ? `${pathname}?${queryString}`
    : pathname;
}

function formatNotificationTime(notification: NotificationDoc) {
  const timestamp =
    getTimestampMilliseconds(notification.createdAt) ||
    getTimestampMilliseconds(notification.updatedAt);

  if (!timestamp) return "Now";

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

function getNotificationIcon(
  notification: NotificationDoc,
): LucideIcon | null {
  const kind = getNotificationKind(notification);

  if (
    safeString(notification.platform).toLowerCase() === "linkedin"
  ) {
    return UserIcon;
  }

  // Reddit DMs, comments, and replies use only the real Zernio profile image.
  // There is deliberately no message icon, initials, or placeholder fallback.
  if (isRedditPersonNotification(notification)) {
    return null;
  }

  if (
    kind.includes("upvote") ||
    kind.includes("reaction") ||
    kind.includes("like")
  ) {
    return ThumbsUp;
  }

  if (kind.includes("opportunity") || kind.includes("lead")) {
    return Target;
  }

  if (kind.includes("follow") || kind.includes("task")) {
    return ListTodo;
  }

  return ContactRound;
}

function NotificationsPopover({
  open,
  onClose,
  top,
  left,
  notifications,
  avatarLookup,
  loading,
  notificationsReadThroughAtMs,
  notificationReadIds,
  onOpenNotification,
  onMarkAllAsRead,
}: {
  open: boolean;
  onClose: () => void;
  top: number;
  left: number;
  notifications: NotificationDoc[];
  avatarLookup: RedditAvatarLookup;
  loading: boolean;
  notificationsReadThroughAtMs: number;
  notificationReadIds:
    ReadonlySet<string>;
  onOpenNotification: (
    notification: NotificationDoc,
    avatarUrl: string,
  ) => void;
  onMarkAllAsRead: () => void;
}) {
  if (!open || typeof document === "undefined") return null;

  const unreadCount = notifications.filter((notification) =>
    isNotificationUnread(
      notification,
      notificationsReadThroughAtMs,
      notificationReadIds,
    ),
  ).length;

  return createPortal(
    <div
      data-notifications-popover
      role="dialog"
      aria-label="Notifications"
      className="fixed z-[2147483646] w-[400px] overflow-hidden rounded-[20px] bg-white text-[#171717] shadow-[0_1px_3px_#0000000f,0_12px_24px_-8px_#00000024,0_0_0_1px_#0000000a]"
      style={{
        left,
        top,
        transformOrigin: "0px 0%",
        animation: "bantico-notifications-in 150ms ease both",
        willChange: "opacity, transform",
      }}
    >
      <style>{`
        @keyframes bantico-notifications-in {
          from { opacity: 0; transform: translateX(-4px) scale(0.985); }
          to { opacity: 1; transform: translateX(0) scale(1); }
        }
      `}</style>

      <div className="flex h-[540px] w-full flex-col" style={{ fontFamily: '"Geist", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif' }}>
        <div className="flex h-[56px] shrink-0 items-center justify-between border-b border-[#f2f2f2] pl-[20px] pr-[12px]">
          <div className="text-[15px] font-[600] tracking-[-0.28px] text-[#171717]">
            Notifications
          </div>

          <button
            type="button"
            aria-label="Close notifications"
            onClick={onClose}
            className="flex h-[32px] w-[32px] items-center justify-center rounded-full border border-transparent bg-transparent text-[#8f8f8f] outline-none transition-colors hover:bg-[#f2f2f2] hover:text-[#171717]"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-[8px] py-[8px]">
          {loading ? (
            <div className="space-y-[4px] px-[4px] pt-[4px]">
              {Array.from({ length: 4 }).map((_, index) => (
                <div
                  key={index}
                  className="flex min-h-[56px] items-center gap-[8px] rounded-[6px] p-[8px]"
                >
                  <span className="h-[24px] w-[24px] shrink-0 animate-pulse rounded-[5px] bg-black/[0.06]" />
                  <div className="min-w-0 flex-1 space-y-[7px]">
                    <div className="h-[10px] w-[82%] animate-pulse rounded-full bg-black/[0.06]" />
                    <div className="h-[10px] w-[54%] animate-pulse rounded-full bg-black/[0.045]" />
                  </div>
                </div>
              ))}
            </div>
          ) : notifications.length > 0 ? (
            notifications.map((notification) => {
              const avatarUrl = getNotificationAvatar(
                notification,
                avatarLookup,
              );
              const NotificationIcon = avatarUrl
                ? null
                : getNotificationIcon(notification);
              const unread = isNotificationUnread(
                notification,
                notificationsReadThroughAtMs,
                notificationReadIds,
              );
              const title = getNotificationTitle(notification);
              const preview = getNotificationPreview(notification);

              return (
                <button
                  key={`${notification.ownerUid || "notification"}:${notification.id}`}
                  type="button"
                  onClick={() => onOpenNotification(notification, avatarUrl)}
                  className={[
                    "flex min-h-[64px] w-full cursor-pointer items-start gap-[12px] rounded-[14px] px-[12px] py-[10px] text-left transition-colors hover:bg-[#f2f2f2]",
                    unread ? "bg-[#fafafa]" : "bg-transparent",
                  ].join(" ")}
                >
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt=""
                      aria-hidden="true"
                      referrerPolicy="no-referrer"
                      className="mt-[1px] h-[32px] w-[32px] shrink-0 rounded-full object-cover"
                      onError={(event) => {
                        const image = event.currentTarget;

                        if (image.src !== FALLBACK_REDDIT_AVATAR_DATA_URI) {
                          image.onerror = null;
                          image.src = FALLBACK_REDDIT_AVATAR_DATA_URI;
                          return;
                        }

                        image.style.display = "none";
                      }}
                    />
                  ) : NotificationIcon ? (
                    <div className="relative flex min-h-[32px] w-[32px] shrink-0 items-center justify-center pt-[1px]">
                      <div className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-black/[0.06] bg-white text-[#454545]">
                        <NotificationIcon
                          className="h-[16px] w-[16px]"
                          strokeWidth={1.8}
                        />
                      </div>
                    </div>
                  ) : null}

                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-start gap-[6px]">
                      <div
                        className="min-w-0 flex-1 line-clamp-2 text-[13px] font-[500] leading-[18px] text-[#262626]"
                        title={title}
                      >
                        {title}
                      </div>

                      <div
                        className={[
                          "flex min-w-[58px] shrink-0 items-center justify-end gap-[4px] pt-[1px] text-[11.5px] font-[500]",
                          unread ? "text-[#666666]" : "text-[#999999]",
                        ].join(" ")}
                      >
                        {unread ? (
                          <span
                            aria-hidden="true"
                            className="h-[6px] w-[6px] rounded-full bg-[#8b7bd2]"
                          />
                        ) : null}

                        <span>{formatNotificationTime(notification)}</span>
                      </div>
                    </div>

                    {preview ? (
                      <div
                        className="mt-[3px] line-clamp-2 text-[12px] leading-[17px] text-[#7a7a7a]"
                        title={preview}
                      >
                        {preview}
                      </div>
                    ) : null}
                  </div>
                </button>
              );
            })
          ) : (
            <div className="flex h-full flex-col items-center justify-center px-[24px] text-center">
              <Bell
                className="h-[34px] w-[34px] text-[#b8b8b8]"
                strokeWidth={1.5}
              />

              <div className="mt-[12px] text-[13px] font-[500] text-[#404040]">
                No notifications
              </div>

              <div className="mt-[5px] max-w-[250px] text-[12px] leading-[18px] text-[#8a8a8a]">
                New Reddit DMs, comment replies, upvotes, opportunities, and overdue
                follow-ups will appear here.
              </div>
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-end gap-[6px] border-t border-[#f2f2f2] px-[16px] py-[12px]">
          <button
            type="button"
            disabled={unreadCount === 0}
            onClick={onMarkAllAsRead}
            className="inline-flex h-[36px] items-center justify-center rounded-full border border-transparent bg-[#f2f2f2] px-[14px] text-[13px] font-[500] text-[#171717] outline-none transition-colors hover:bg-[#ebebeb] disabled:cursor-default disabled:bg-transparent disabled:text-[#a6a6a6]"
          >
            Mark all as read
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function SidebarNotifications({
  variant = "sidebar",
  collapsed = false,
  shellTopPx,
  userId,
  onTriggerClick,
}: SidebarNotificationsProps) {
  const router = useRouter();
  const notificationsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const notificationRefreshInFlightRef = useRef(false);
  const lastNotificationRefreshAtRef = useRef(0);

  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [notificationsTop, setNotificationsTop] = useState(76);
  const [notificationsLeft, setNotificationsLeft] = useState(192);
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [
    notificationsReadThroughAtMs,
    setNotificationsReadThroughAtMs,
  ] = useState(0);
  const [
    notificationReadIds,
    setNotificationReadIds,
  ] = useState<Set<string>>(
    new Set(),
  );
  const [redditAvatarLookup, setRedditAvatarLookup] =
    useState<RedditAvatarLookup>({});
  const [remoteRedditAvatarLookup, setRemoteRedditAvatarLookup] =
    useState<RedditAvatarLookup>({});
  const [redditAvatarsLoading, setRedditAvatarsLoading] = useState(true);
  const {
    user: workspaceUser,
    loading: workspaceProviderLoading,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
    isAdminCustomerMode,
  } = useWorkspace();

  const [authUserId, setAuthUserId] = useState<string | null>(
    () => auth.currentUser?.uid ?? null,
  );
  const [notificationTargetUserId, setNotificationTargetUserId] =
    useState("");
  const [notificationTargetUserIds, setNotificationTargetUserIds] =
    useState<string[]>([]);
  const [notificationTargetLoading, setNotificationTargetLoading] =
    useState(true);

  const combinedRedditAvatarLookup = useMemo(
    () => ({ ...redditAvatarLookup, ...remoteRedditAvatarLookup }),
    [redditAvatarLookup, remoteRedditAvatarLookup],
  );

  const cleanUserId = cleanId(userId);
  const authenticatedUserId =
    cleanId(workspaceUser?.uid) || cleanId(authUserId) || cleanUserId;

  /*
   * IMPORTANT:
   * WorkspaceContext is the single source of truth for the active Bantico
   * workspace. In admin customer mode this is Kevin/Omar/etc. — not the
   * internal Bantico workspace belonging to the signed-in admin.
   */
  const workspaceContext = useMemo<BanticoWorkspaceContext | null>(() => {
    const organisationId = cleanId(activeOrganisationId);
    const workspaceId = cleanId(activeWorkspaceId);

    if (!organisationId || !workspaceId) return null;

    return {
      organisationId,
      workspaceId,
    };
  }, [activeOrganisationId, activeWorkspaceId]);

  const workspaceRef = useMemo(() => {
    if (!workspaceContext) return null;

    return getWorkspaceDocumentRef(
      workspaceContext.organisationId,
      workspaceContext.workspaceId,
    );
  }, [workspaceContext]);

  /*
   * Normal users read their own People/{uid}/notifications.
   *
   * In admin customer mode Reddit and LinkedIn may have been connected by
   * different users. Resolve all relevant owners for this workspace so the
   * notification panel can merge both platforms.
   */
  useEffect(() => {
    let cancelled = false;

    if (!workspaceRef || !workspaceContext) {
      setNotificationTargetUserId("");
      setNotificationTargetUserIds([]);
      setNotificationTargetLoading(false);
      return;
    }

    if (!isAdminCustomerMode) {
      const userId = cleanId(authenticatedUserId);

      setNotificationTargetUserId(userId);
      setNotificationTargetUserIds(
        userId ? [userId] : [],
      );
      setNotificationTargetLoading(false);
      return;
    }

    setNotificationTargetLoading(true);

    void Promise.all([
      getDoc(doc(workspaceRef, "Integrations", "reddit")),
      getDoc(doc(workspaceRef, "integrations", "linkedin")),
      getDoc(doc(workspaceRef, "Integrations", "linkedin")),
      getDoc(workspaceRef),
      getDoc(doc(db, "Organisation", workspaceContext.organisationId)),
    ])
      .then(
        ([
          redditIntegrationSnapshot,
          linkedinIntegrationLowerSnapshot,
          linkedinIntegrationUpperSnapshot,
          workspaceSnapshot,
          organisationSnapshot,
        ]) => {
          if (cancelled) return;

          const redditIntegrationData =
            redditIntegrationSnapshot.exists()
              ? (redditIntegrationSnapshot.data() as DocumentData)
              : {};

          const linkedinIntegrationData =
            linkedinIntegrationLowerSnapshot.exists()
              ? (linkedinIntegrationLowerSnapshot.data() as DocumentData)
              : linkedinIntegrationUpperSnapshot.exists()
                ? (linkedinIntegrationUpperSnapshot.data() as DocumentData)
                : {};

          const workspaceData =
            workspaceSnapshot.exists()
              ? (workspaceSnapshot.data() as DocumentData)
              : {};

          const organisationData =
            organisationSnapshot.exists()
              ? (organisationSnapshot.data() as DocumentData)
              : {};

          const redditOwnerUid =
            cleanId(redditIntegrationData.connectedByUid) ||
            cleanId(redditIntegrationData.oauthStartedByUid);

          const linkedinOwnerUid =
            cleanId(linkedinIntegrationData.connectedByUid) ||
            cleanId(linkedinIntegrationData.oauthStartedByUid);

          const workspaceOwnerUid =
            cleanId(workspaceData.ownerUid);

          const organisationOwnerUid =
            cleanId(organisationData.ownerUid);

          const targetUserIds = Array.from(
            new Set(
              [
                redditOwnerUid,
                linkedinOwnerUid,
                workspaceOwnerUid,
                organisationOwnerUid,
              ].filter(Boolean),
            ),
          );

          const primaryTargetUserId =
            redditOwnerUid ||
            linkedinOwnerUid ||
            workspaceOwnerUid ||
            organisationOwnerUid ||
            "";

          console.log(
            "[SidebarNotifications] Resolved notification owners:",
            {
              redditOwnerUid: redditOwnerUid || null,
              linkedinOwnerUid: linkedinOwnerUid || null,
              workspaceOwnerUid: workspaceOwnerUid || null,
              organisationOwnerUid: organisationOwnerUid || null,
              targetUserIds,
            },
          );

          setNotificationTargetUserId(
            primaryTargetUserId,
          );
          setNotificationTargetUserIds(
            targetUserIds,
          );
        },
      )
      .catch((error) => {
        console.error(
          "Failed to resolve notification owners for the active workspace:",
          error,
        );

        if (!cancelled) {
          setNotificationTargetUserId("");
          setNotificationTargetUserIds([]);
        }
      })
      .finally(() => {
        if (!cancelled) {
          setNotificationTargetLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    workspaceRef,
    workspaceContext,
    isAdminCustomerMode,
    authenticatedUserId,
  ]);

  const activeUserId = isAdminCustomerMode
    ? cleanId(notificationTargetUserId)
    : authenticatedUserId;

  const workspaceLoading =
    workspaceProviderLoading || notificationTargetLoading;

  const personRef = useMemo(() => {
    if (!workspaceRef || !activeUserId) return null;
    return doc(workspaceRef, "People", activeUserId);
  }, [workspaceRef, activeUserId]);

  const notificationPersonRefs = useMemo(() => {
    if (!workspaceRef) return [];

    const ids =
      isAdminCustomerMode
        ? notificationTargetUserIds
        : activeUserId
          ? [activeUserId]
          : [];

    return Array.from(
      new Set(
        ids
          .map(cleanId)
          .filter(Boolean),
      ),
    ).map((uid) => ({
      uid,
      ref: doc(
        workspaceRef,
        "People",
        uid,
      ),
    }));
  }, [
    workspaceRef,
    isAdminCustomerMode,
    notificationTargetUserIds,
    activeUserId,
  ]);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setAuthUserId(user?.uid ?? null);
    });
  }, []);

  const refreshRedditNotifications = useCallback(async (force = false) => {
    const user = auth.currentUser;

    if (
      !user ||
      !workspaceContext ||
      notificationRefreshInFlightRef.current
    ) {
      return;
    }

    const now = Date.now();

    if (
      !force &&
      now - lastNotificationRefreshAtRef.current <
        NOTIFICATION_REFRESH_THROTTLE_MS
    ) {
      return;
    }

    notificationRefreshInFlightRef.current = true;

    try {
      const redditFunctions =
        getFunctions(
          auth.app,
          "europe-west1",
        );

      const linkedinFunctions =
        getFunctions(
          auth.app,
          "europe-west3",
        );

      const refreshRedditNotifications =
        httpsCallable<
          RefreshRedditNotificationsRequest,
          RefreshRedditNotificationsResponse
        >(
          redditFunctions,
          "refreshMyZernioRedditNotifications",
          { timeout: 180_000 },
        );

      const refreshLinkedInNotifications =
        httpsCallable<
          RefreshRedditNotificationsRequest,
          RefreshLinkedInNotificationsResponse
        >(
          linkedinFunctions,
          "refreshMyLinkedInNotifications",
          { timeout: 120_000 },
        );

      const payload = {
        organisationId:
          workspaceContext.organisationId,
        workspaceId:
          workspaceContext.workspaceId,
      };

      const [
        redditResult,
        linkedinResult,
      ] = await Promise.allSettled([
        refreshRedditNotifications(
          payload,
        ),
        refreshLinkedInNotifications(
          payload,
        ),
      ]);

      lastNotificationRefreshAtRef.current =
        Date.now();

      if (
        redditResult.status ===
        "fulfilled"
      ) {
        console.log(
          "[SidebarNotifications] Reddit notification refresh:",
          {
            authenticatedUid:
              user.uid,
            notificationTargetUid:
              activeUserId || null,
            organisationId:
              workspaceContext.organisationId,
            workspaceId:
              workspaceContext.workspaceId,
            success:
              redditResult.value.data?.success,
            accountsProcessed:
              redditResult.value.data?.accountsProcessed,
            notificationsCreated:
              redditResult.value.data?.notificationsCreated,
            summaries:
              redditResult.value.data?.summaries,
          },
        );
      } else {
        console.error(
          "Failed to refresh Reddit notifications:",
          redditResult.reason,
        );
      }

      if (
        linkedinResult.status ===
        "fulfilled"
      ) {
        console.log(
          "[SidebarNotifications] LinkedIn notification refresh:",
          {
            authenticatedUid:
              user.uid,
            notificationTargetUid:
              activeUserId || null,
            organisationId:
              workspaceContext.organisationId,
            workspaceId:
              workspaceContext.workspaceId,
            success:
              linkedinResult.value.data?.success,
            chatsChecked:
              linkedinResult.value.data?.chatsChecked,
            messagesChecked:
              linkedinResult.value.data?.messagesChecked,
            notificationsCreated:
              linkedinResult.value.data?.notificationsCreated,
            reason:
              linkedinResult.value.data?.reason,
          },
        );
      } else {
        console.error(
          "Failed to refresh LinkedIn notifications:",
          linkedinResult.reason,
        );
      }
    } finally {
      notificationRefreshInFlightRef.current = false;
    }
  }, [workspaceContext, activeUserId]);

  useEffect(() => {
    if (!activeUserId || !workspaceContext) return;

    void refreshRedditNotifications(true);

    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshRedditNotifications(true);
      }
    };

    const refreshWhenFocused = () => {
      void refreshRedditNotifications(true);
    };

    const intervalId = window.setInterval(() => {
      void refreshRedditNotifications();
    }, NOTIFICATION_REFRESH_INTERVAL_MS);

    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("focus", refreshWhenFocused);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("focus", refreshWhenFocused);
    };
  }, [activeUserId, workspaceContext, refreshRedditNotifications]);

  useEffect(() => {
    setNotificationsReadThroughAtMs(0);

    const localReadIds =
      readLocalNotificationReadIds(
        activeUserId,
        workspaceContext,
      );

    setNotificationReadIds(
      localReadIds,
    );

    if (!personRef) return;

    const unsubscribe = onSnapshot(
      personRef,
      (snapshot) => {
        const data = snapshot.exists()
          ? (snapshot.data() as DocumentData)
          : {};

        const readThroughAtMs =
          getTimestampMilliseconds(data.notificationsReadAt) ||
          getTimestampMilliseconds(data.notificationsReadThroughAt) ||
          0;
        const firestoreReadIds =
          Array.isArray(
            data.notificationReadIds,
          )
            ? data.notificationReadIds
                .map(cleanId)
                .filter(Boolean)
            : [];

        setNotificationsReadThroughAtMs((current) =>
          Math.max(current, readThroughAtMs),
        );

        setNotificationReadIds(
          (current: Set<string>) => {
            const next =
              new Set<string>(
                current,
              );

            firestoreReadIds.forEach(
              (notificationId) =>
                next.add(
                  notificationId,
                ),
            );

            persistLocalNotificationReadIds(
              activeUserId,
              workspaceContext,
              next,
            );

            return next;
          },
        );
      },
      (error) => {
        console.error(
          "Failed to load notification read state:",
          error,
        );
      },
    );

    return () => unsubscribe();
  }, [
    personRef,
    activeUserId,
    workspaceContext,
  ]);

  useEffect(() => {
    if (notificationPersonRefs.length === 0) {
      if (!workspaceLoading) {
        setNotifications([]);
        setNotificationsLoading(false);
      }

      return;
    }

    setNotificationsLoading(true);

    const notificationsByOwner =
      new Map<string, NotificationDoc[]>();

    const loadedOwners =
      new Set<string>();

    const publish = () => {
      const merged =
        Array.from(
          notificationsByOwner.values(),
        )
          .flat()
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.createdAt) ||
              getTimestampMilliseconds(first.updatedAt);

            const secondTimestamp =
              getTimestampMilliseconds(second.createdAt) ||
              getTimestampMilliseconds(second.updatedAt);

            return secondTimestamp - firstTimestamp;
          })
          .slice(0, 100);

      setNotifications(merged);

      if (
        loadedOwners.size >=
        notificationPersonRefs.length
      ) {
        setNotificationsLoading(false);
      }
    };

    const unsubscribes =
      notificationPersonRefs.map(
        ({ uid, ref }) =>
          onSnapshot(
            firestoreQuery(
              collection(
                ref,
                "notifications",
              ),
              orderBy(
                "createdAt",
                "desc",
              ),
              limit(100),
            ),
            (snapshot) => {
              const ownerNotifications =
                snapshot.docs.map(
                  (notificationDocument) =>
                    ({
                      id:
                        notificationDocument.id,
                      ownerUid: uid,
                      ...(notificationDocument.data() as DocumentData),
                    }) as NotificationDoc,
                );

              notificationsByOwner.set(
                uid,
                ownerNotifications,
              );

              loadedOwners.add(uid);

              console.log(
                "[SidebarNotifications] Firestore notification owner snapshot:",
                {
                  uid,
                  count:
                    ownerNotifications.length,
                  linkedinCount:
                    ownerNotifications.filter(
                      (notification) =>
                        safeString(
                          notification.platform,
                        ).toLowerCase() ===
                        "linkedin",
                    ).length,
                  newestId:
                    ownerNotifications[0]?.id ??
                    null,
                },
              );

              publish();
            },
            (error) => {
              console.error(
                `Failed to fetch notifications for sidebar owner ${uid}:`,
                error,
              );

              notificationsByOwner.set(
                uid,
                [],
              );
              loadedOwners.add(uid);
              publish();
            },
          ),
      );

    return () => {
      unsubscribes.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );
    };
  }, [
    notificationPersonRefs,
    workspaceLoading,
  ]);

  useEffect(() => {
    if (!workspaceRef) {
      setRedditAvatarLookup({});
      setRemoteRedditAvatarLookup({});
      setRedditAvatarsLoading(false);
      return;
    }

    setRedditAvatarsLoading(true);

    let chatSources: RedditAvatarSource[] = [];
    let profileSources: RedditAvatarSource[] = [];
    let inboxCommentSources: RedditAvatarSource[] = [];
    let chatsLoaded = false;
    let profilesLoaded = false;
    let inboxCommentsLoaded = false;

    const publishAvatarLookup = () => {
      // Dedicated profiles are placed last so they win over chat/comment records.
      setRedditAvatarLookup(
        buildRedditAvatarLookup([
          ...chatSources,
          ...inboxCommentSources,
          ...profileSources,
        ]),
      );

      if (chatsLoaded && profilesLoaded && inboxCommentsLoaded) {
        setRedditAvatarsLoading(false);
      }
    };

    const unsubscribeChats = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "redditChats"),
        limit(500),
      ),
      (snapshot) => {
        chatSources = snapshot.docs.map((chatDocument) => ({
          id: chatDocument.id,
          data: chatDocument.data(),
        }));
        chatsLoaded = true;
        publishAvatarLookup();
      },
      (error) => {
        console.error("Failed to load Zernio Reddit chat profiles:", error);
        chatSources = [];
        chatsLoaded = true;
        publishAvatarLookup();
      },
    );

    const unsubscribeProfiles = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "redditProfiles"),
        limit(500),
      ),
      (snapshot) => {
        profileSources = snapshot.docs.map((profileDocument) => ({
          id: profileDocument.id,
          data: profileDocument.data(),
        }));
        profilesLoaded = true;
        publishAvatarLookup();
      },
      (error) => {
        console.error("Failed to load Zernio Reddit profiles:", error);
        profileSources = [];
        profilesLoaded = true;
        publishAvatarLookup();
      },
    );

    const unsubscribeInboxComments = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "redditInboxComments"),
        limit(500),
      ),
      (snapshot) => {
        inboxCommentSources = snapshot.docs.map((commentDocument) => ({
          id: commentDocument.id,
          data: commentDocument.data(),
        }));
        inboxCommentsLoaded = true;
        publishAvatarLookup();
      },
      (error) => {
        console.error("Failed to load Reddit comment avatars:", error);
        inboxCommentSources = [];
        inboxCommentsLoaded = true;
        publishAvatarLookup();
      },
    );

    return () => {
      unsubscribeChats();
      unsubscribeProfiles();
      unsubscribeInboxComments();
    };
  }, [workspaceRef]);

  useEffect(() => {
    const usernames = Array.from(
      new Set(
        notifications
          .map(getNotificationRedditUsername)
          .filter(Boolean),
      ),
    ).filter(
      (username) =>
        !redditAvatarLookup[`username:${username}`] &&
        !remoteRedditAvatarLookup[`username:${username}`],
    );

    if (usernames.length === 0) return;

    const controller = new AbortController();

    void fetch("/api/reddit/profile-avatars", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        usernames: usernames.slice(0, 50),
        organisationId: workspaceContext?.organisationId || "",
        workspaceId: workspaceContext?.workspaceId || "",
      }),
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) return {};

        const payload = (await response.json()) as {
          avatars?: Record<string, string>;
        };

        return payload.avatars || {};
      })
      .then((avatars) => {
        const nextLookup: RedditAvatarLookup = {};

        Object.entries(avatars).forEach(([rawUsername, rawAvatarUrl]) => {
          const username = normalizeRedditUsername(rawUsername);
          const avatarUrl = cleanAvatarUrl(rawAvatarUrl);
          if (!username || !avatarUrl) return;

          nextLookup[`username:${username}`] = avatarUrl;
          nextLookup[`person:reddit:${username}`] = avatarUrl;
        });

        if (Object.keys(nextLookup).length > 0) {
          setRemoteRedditAvatarLookup((current) => ({
            ...current,
            ...nextLookup,
          }));
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        console.error("Failed to fetch missing Reddit profile images:", error);
      });

    return () => controller.abort();
  }, [
    notifications,
    redditAvatarLookup,
    remoteRedditAvatarLookup,
    workspaceContext,
  ]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const element = event.target as Element | null;
      const clickedNotificationTrigger = Boolean(
        element?.closest("[data-notifications-trigger]"),
      );
      const clickedNotificationPanel = Boolean(
        element?.closest("[data-notifications-popover]"),
      );

      if (!clickedNotificationTrigger && !clickedNotificationPanel) {
        setNotificationsOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setNotificationsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  const unreadNotificationCount = notifications.filter(
    (notification) =>
      isNotificationUnread(
        notification,
        notificationsReadThroughAtMs,
        notificationReadIds,
      ),
  ).length;

  function toggleNotifications() {
    const rect = notificationsTriggerRef.current?.getBoundingClientRect();

    if (variant === "header") {
      // Drop down under the bell, right-aligned with it.
      const width = 400;
      setNotificationsTop(
        Math.max(8, Math.min(window.innerHeight - 548, Math.round((rect?.bottom ?? 64) + 8))),
      );
      setNotificationsLeft(
        Math.max(8, Math.min(window.innerWidth - width - 8, Math.round((rect?.right ?? window.innerWidth - 16) - width))),
      );
    } else {
    setNotificationsTop(
      Math.max(
        shellTopPx + 8,
        Math.min(
          window.innerHeight - 548,
          rect?.top ?? shellTopPx + 48,
        ),
      ),
    );

    setNotificationsLeft(
      Math.round(
        (rect?.right ?? (collapsed ? 56 : 184)) + 6,
      ),
    );
    }

    const nextOpen = !notificationsOpen;

    setNotificationsOpen(nextOpen);
    onTriggerClick?.();

    if (nextOpen) {
      const currentUser =
        auth.currentUser;

      if (currentUser) {
        identifyMixpanelUser(
          currentUser.uid,
        );

        trackMixpanel(
          "Notifications Viewed",
          {
            source:
              "sidebar_notifications",
            notificationCount:
              notifications.length,
            unreadCount:
              unreadNotificationCount,
          },
        );
      }

      void refreshRedditNotifications(true);
    }
  }

  async function openNotification(
    notification: NotificationDoc,
    avatarUrl: string,
  ) {
    const wasUnread = isNotificationUnread(
      notification,
      notificationsReadThroughAtMs,
      notificationReadIds,
    );

    setNotificationReadIds(
      (current: Set<string>) => {
        const next =
          new Set<string>(
            current,
          );

        next.add(
          notification.id,
        );

        persistLocalNotificationReadIds(
          activeUserId,
          workspaceContext,
          next,
        );

        return next;
      },
    );

    setNotifications((current) =>
      current.map((item) =>
        item.id === notification.id
          ? {
              ...item,
              unread: false,
              read: true,
              readAt:
                new Date(),
            }
          : item,
      ),
    );

    const notificationOwnerUid =
      cleanId(
        notification.ownerUid,
      ) ||
      activeUserId;

    const notificationOwnerRef =
      workspaceRef &&
      notificationOwnerUid
        ? doc(
            workspaceRef,
            "People",
            notificationOwnerUid,
          )
        : null;

    if (notificationOwnerRef) {
      const results =
        await Promise.allSettled([
          updateDoc(
            notificationOwnerRef,
            {
              notificationReadIds:
                arrayUnion(
                  notification.id,
                ),
              updatedAt:
                serverTimestamp(),
            },
          ),
          updateDoc(
            doc(
              notificationOwnerRef,
              "notifications",
              notification.id,
            ),
            {
              unread: false,
              read: true,
              readAt:
                serverTimestamp(),
              updatedAt:
                serverTimestamp(),
            },
          ),
        ]);

      const failedWrites =
        results.filter(
          (result) =>
            result.status ===
            "rejected",
        );

      if (
        failedWrites.length > 0
      ) {
        console.warn(
          "Notification read state completed with failed Firestore write(s):",
          failedWrites,
        );
      }
    }

    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Notification Opened",
        {
          source:
            "sidebar_notifications",
          category:
            getMixpanelNotificationCategory(
              notification,
            ),
          platform: (() => {
            const platform =
              safeString(
                notification.platform,
              ).toLowerCase();

            if (
              platform === "reddit" ||
              platform === "linkedin"
            ) {
              return platform;
            }

            return "unknown";
          })(),
          wasUnread,
          hasAvatar:
            Boolean(
              avatarUrl,
            ),
        },
      );
    }

    setNotificationsOpen(false);
    router.push(
      getNotificationDetailHref(
        notification,
        avatarUrl,
        workspaceContext,
        cleanId(notification.ownerUid) ||
          activeUserId,
      ),
    );
  }

  async function markAllNotificationsAsRead() {
    if (!workspaceRef) return;

    const markedReadAtMs = Date.now();
    const unreadNotifications = notifications.filter(
      (notification) =>
        isNotificationUnread(
          notification,
          notificationsReadThroughAtMs,
          notificationReadIds,
        ),
    );

    if (unreadNotifications.length === 0) return;

    // Update the UI immediately.
    setNotificationsReadThroughAtMs((current) =>
      Math.max(current, markedReadAtMs),
    );
    setNotifications((current) =>
      current.map((notification) => ({
        ...notification,
        unread: false,
        read: true,
      })),
    );

    const readPayload = {
      unread: false,
      read: true,
      readAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    // Persist both:
    // 1. a user-level "everything before this point is read" marker
    // 2. each visible notification's own read state
    //
    // Promise.allSettled is intentional: one stale/deleted notification must
    // never make the entire "Mark all as read" operation fail.
    const ownerUids = Array.from(
      new Set(
        unreadNotifications
          .map(
            (notification) =>
              cleanId(
                notification.ownerUid,
              ) ||
              activeUserId,
          )
          .filter(Boolean),
      ),
    );

    const results = await Promise.allSettled([
      ...ownerUids.map((ownerUid) =>
        updateDoc(
          doc(
            workspaceRef,
            "People",
            ownerUid,
          ),
          {
            notificationsReadAt:
              serverTimestamp(),
            updatedAt:
              serverTimestamp(),
          },
        ),
      ),
      ...unreadNotifications.map(
        (notification) => {
          const ownerUid =
            cleanId(
              notification.ownerUid,
            ) ||
            activeUserId;

          if (!ownerUid) {
            return Promise.resolve();
          }

          return updateDoc(
            doc(
              workspaceRef,
              "People",
              ownerUid,
              "notifications",
              notification.id,
            ),
            readPayload,
          );
        },
      ),
    ]);

    const failedWrites = results.filter(
      (result) => result.status === "rejected",
    );

    if (failedWrites.length > 0) {
      console.warn(
        `Mark all as read completed with ${failedWrites.length} failed write(s).`,
        failedWrites,
      );
    }

    // If absolutely every Firestore write failed, allow the live snapshot to
    // become authoritative again rather than pretending the change persisted.
    if (failedWrites.length === results.length) {
      setNotificationsReadThroughAtMs(0);
      console.error(
        "Failed to persist Mark all as read. Check Firestore rules for the People document and notification documents.",
      );

      return;
    }

    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Notifications Marked All Read",
        {
          source:
            "sidebar_notifications",
          notificationCount:
            unreadNotifications.length,
          failedWriteCount:
            failedWrites.length,
          fullyPersisted:
            failedWrites.length ===
            0,
        },
      );
    }
  }

  const badgeText = unreadNotificationCount > 99 ? "99+" : String(unreadNotificationCount);

  if (variant === "header") {
    return (
      <>
        <button
          ref={notificationsTriggerRef}
          data-notifications-trigger
          type="button"
          onClick={toggleNotifications}
          className="ph-circle"
          aria-label={unreadNotificationCount ? `${unreadNotificationCount} unread notifications` : "Notifications"}
          aria-expanded={notificationsOpen}
        >
          <Bell strokeWidth={1.75} aria-hidden="true" />
          {unreadNotificationCount > 0 ? <span className="ph-badge">{badgeText}</span> : null}
        </button>

        <NotificationsPopover
          open={notificationsOpen}
          onClose={() => setNotificationsOpen(false)}
          top={notificationsTop}
          left={notificationsLeft}
          notifications={notifications}
          avatarLookup={combinedRedditAvatarLookup}
          loading={workspaceLoading || notificationsLoading || redditAvatarsLoading}
          notificationsReadThroughAtMs={notificationsReadThroughAtMs}
          notificationReadIds={notificationReadIds}
          onOpenNotification={(notification, avatarUrl) => void openNotification(notification, avatarUrl)}
          onMarkAllAsRead={() => void markAllNotificationsAsRead()}
        />
      </>
    );
  }

  return (
    <>
      <div className="shrink-0 px-2 pb-0.5">
        <button
          ref={notificationsTriggerRef}
          data-notifications-trigger
          type="button"
          onClick={toggleNotifications}
          aria-label="Notifications"
          aria-expanded={notificationsOpen}
          title={collapsed ? "Notifications" : undefined}
          className={[
            "relative flex h-9 w-full items-center overflow-hidden rounded-[10px] text-[15px] font-medium tracking-[-0.28px] text-[#171717] outline-none transition-colors duration-100",
            notificationsOpen ? "bg-[#f2f2f2]" : "hover:bg-[#f2f2f2]",
          ].join(" ")}
        >
          <span
            className="flex h-9 w-9 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <Bell className="h-4 w-4 shrink-0 text-[#171717]" strokeWidth={2} />
          </span>

          {!collapsed ? (
            <span className="min-w-0 flex-1 truncate text-left">Notifications</span>
          ) : null}

          {unreadNotificationCount > 0 ? (
            collapsed ? (
              <span
                aria-hidden="true"
                className="absolute right-[6px] top-[6px] h-2 w-2 rounded-full bg-[#e5484d] shadow-[0_0_0_2px_#fafafa]"
              />
            ) : (
              <span className="mr-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-[9px] bg-[#e5484d] px-1.5 text-[12px] font-medium leading-[18px] text-white tabular-nums">
                {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
              </span>
            )
          ) : null}
        </button>
      </div>

      <NotificationsPopover
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        top={notificationsTop}
        left={notificationsLeft}
        notifications={notifications}
        avatarLookup={combinedRedditAvatarLookup}
        loading={
          workspaceLoading || notificationsLoading || redditAvatarsLoading
        }
        notificationsReadThroughAtMs={notificationsReadThroughAtMs}
        notificationReadIds={notificationReadIds}
        onOpenNotification={(notification, avatarUrl) =>
          void openNotification(notification, avatarUrl)
        }
        onMarkAllAsRead={() => void markAllNotificationsAsRead()}
      />
    </>
  );
}