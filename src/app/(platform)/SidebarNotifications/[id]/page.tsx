"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import {
  Activity,
  AtSign,
  Bookmark,
  CalendarDays,
  Check,
  CircleUserRound,
  Copy,
  ExternalLink,
  FileText,
  Globe2,
  Link2,
  LoaderCircle,
  MessageCircle,
  MoreHorizontal,
  Send,
  UserRound,
  Zap,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type MainTab =
  | "overview"
  | "post"
  | "comment"
  | "thread"
  | "conversation"
  | "relationship"
  | "activity";

type NotificationRecord = {
  id: string;
  type: string;
  title: string;
  message: string;
  redditUsername: string;
  avatarUrl: string;
  sourceUrl: string;
  href: string;
  postId: string;
  commentId: string;
  parentCommentId: string;
  chatId: string;
  conversationId: string;
  subreddit: string;
  accountId: string;
  eventId: string;
  createdAtMs: number;
  updatedAtMs: number;
  unread: boolean;
  postTitle: string;
  postBody: string;
};

type RelatedPost = {
  id: string;
  title: string;
  body: string;
  subreddit: string;
  url: string;
  author: string;
  createdAtMs: number;
  score: number;
  commentCount: number;
};

type RelatedComment = {
  id: string;
  text: string;
  author: string;
  subreddit: string;
  url: string;
  postId: string;
  parentCommentId: string;
  createdAtMs: number;
  isOwn: boolean;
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

type RelationshipContext = {
  exists: boolean;
  displayName: string;
  stage: string;
  whoTheyAre: string;
  company: string;
  nextStep: string;
  source: string;
};

const EMPTY_RELATIONSHIP_CONTEXT: RelationshipContext = {
  exists: false,
  displayName: "",
  stage: "",
  whoTheyAre: "",
  company: "",
  nextStep: "",
  source: "",
};

const EMPTY_NOTIFICATION: NotificationRecord = {
  id: "",
  type: "notification",
  title: "Notification",
  message: "",
  redditUsername: "Reddit user",
  avatarUrl: "",
  sourceUrl: "",
  href: "",
  postId: "",
  commentId: "",
  parentCommentId: "",
  chatId: "",
  conversationId: "",
  subreddit: "",
  accountId: "",
  eventId: "",
  createdAtMs: 0,
  updatedAtMs: 0,
  unread: false,
  postTitle: "",
  postBody: "",
};

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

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

function persistWorkspaceIds(
  ids: BanticoWorkspaceContext,
) {
  if (
    typeof window ===
    "undefined"
  ) {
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
    // Browser storage must never block notification loading.
  }
}

function readStoredWorkspaceIds():
  BanticoWorkspaceContext {
  if (
    typeof window ===
    "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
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
            workspaceId?: unknown;
          };

        organisationId =
          organisationId ||
          readString(
            draft.organisationId,
          );

        workspaceId =
          workspaceId ||
          readString(
            draft.workspaceId,
          );
      }
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveBanticoWorkspaceContext(
  uid: string,
): Promise<BanticoWorkspaceContext> {
  if (
    typeof window !==
    "undefined"
  ) {
    const routeParams =
      new URLSearchParams(
        window.location.search,
      );

    const organisationId =
      routeParams
        .get(
          "organisationId",
        )
        ?.trim() ||
      routeParams
        .get(
          "organizationId",
        )
        ?.trim() ||
      "";

    const workspaceId =
      routeParams
        .get(
          "workspaceId",
        )
        ?.trim() ||
      routeParams
        .get(
          "workSpaceId",
        )
        ?.trim() ||
      "";

    if (
      organisationId &&
      workspaceId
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

        persistWorkspaceIds(
          ids,
        );

        return ids;
      }
    }
  }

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
    typeof window !==
    "undefined"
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
      readString(
        organisationData.currentWorkspaceId,
      );

    const workspaceCandidates =
      Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

    for (
      const workspaceId
      of workspaceCandidates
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

        persistWorkspaceIds(
          ids,
        );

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
          limit(10),
        ),
      );

    if (
      !workspaces.empty
    ) {
      const ids = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceIds(
        ids,
      );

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
      readString(
        data.status,
      ).toLowerCase();

    if (
      status ===
        "disabled" ||
      status ===
        "inactive"
    ) {
      continue;
    }

    const workspaceDocument =
      personDocument.ref.parent.parent;
    const organisationDocument =
      workspaceDocument?.parent.parent;

    if (
      workspaceDocument &&
      organisationDocument &&
      workspaceDocument.parent.id ===
        "WorkSpace" &&
      organisationDocument.parent.id ===
        "Organisation"
    ) {
      const ids = {
        organisationId:
          organisationDocument.id,
        workspaceId:
          workspaceDocument.id,
      };

      persistWorkspaceIds(
        ids,
      );

      return ids;
    }

    const organisationId =
      readString(
        data.organisationId,
      ) ||
      readString(
        data.organizationId,
      );

    const workspaceId =
      readString(
        data.workspaceId,
      ) ||
      readString(
        data.workSpaceId,
      );

    if (
      organisationId &&
      workspaceId
    ) {
      const ids = {
        organisationId,
        workspaceId,
      };

      persistWorkspaceIds(
        ids,
      );

      return ids;
    }
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

function readNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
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

function normalizeStatusKey(value: unknown) {
  return readString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeRedditUsername(value: unknown) {
  return readString(value).replace(/^u\//i, "");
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
  if (!username) return "";

  let hash = 0;

  for (let index = 0; index < username.length; index += 1) {
    hash = (hash * 31 + username.charCodeAt(index)) >>> 0;
  }

  const avatarNumber = (hash % 7) + 1;
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${avatarNumber}.png`;
}

const REDDIT_AVATAR_PATHS: ReadonlyArray<ReadonlyArray<string>> = [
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

function readPathValue(value: unknown, path: ReadonlyArray<string>) {
  let current: unknown = value;

  for (const key of path) {
    if (!current || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }

  return current;
}

function extractRedditAvatarFromData(value: unknown) {
  for (const path of REDDIT_AVATAR_PATHS) {
    const avatarUrl = normalizeAvatarUrl(readString(readPathValue(value, path)));
    if (avatarUrl) return avatarUrl;
  }

  return "";
}

async function fetchPublicRedditAvatar(username: string) {
  const cleanUsername = normalizeRedditUsername(username);
  if (!cleanUsername) return "";

  try {
    const response = await fetch("/api/reddit/profile-avatars", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ usernames: [cleanUsername] }),
    });

    if (!response.ok) return "";

    const payload = (await response.json()) as {
      avatars?: Record<string, string>;
    };

    const avatars = payload.avatars || {};

    return normalizeAvatarUrl(
      avatars[cleanUsername] ||
        avatars[cleanUsername.toLowerCase()] ||
        avatars[username] ||
        "",
    );
  } catch (error) {
    console.error("Failed to fetch the Reddit profile image:", error);
    return "";
  }
}

function getAbsoluteRedditUrl(value: string) {
  const url = value.trim();

  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) return `https://www.reddit.com${url}`;

  return `https://www.reddit.com/${url.replace(/^\/+/, "")}`;
}

function decodeRouteValue(value: string) {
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

function getNotificationKind(notification: NotificationRecord) {
  return normalizeStatusKey(notification.type);
}

function getMixpanelNotificationCategory(
  notification: NotificationRecord,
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

  if (
    kind.includes(
      "post",
    )
  ) {
    return "post";
  }

  return "other";
}

function getNotificationActor(notification: NotificationRecord) {
  const username = normalizeRedditUsername(notification.redditUsername);
  return username ? `u/${username}` : "Someone";
}

function buildNotificationTitle(data: DocumentData) {
  const type = normalizeStatusKey(
    data.type || data.kind || data.category || data.event,
  );
  const username = normalizeRedditUsername(
    data.redditUsername ||
      data.username ||
      data.actorUsername ||
      readNestedString(data, [
        ["actor", "username"],
        ["author", "username"],
        ["comment", "authorUsername"],
        ["comment", "from", "username"],
      ]),
  );
  const actor = username ? `u/${username}` : "Someone";

  if (type === "reddit_dm_reply" || type === "message_received") {
    return `${actor} replied to your Reddit DM`;
  }

  if (type === "reddit_comment_reply") {
    return `${actor} replied to your Reddit comment`;
  }

  if (type === "reddit_new_comment" || type === "comment_received") {
    return `${actor} commented on your Reddit post`;
  }

  if (type.includes("upvote") || type === "reaction_received") {
    return "Your Reddit post received new activity";
  }

  if (type.includes("post")) {
    return `${actor} posted on Reddit`;
  }

  return (
    readString(data.title) ||
    readString(data.message) ||
    readString(data.body) ||
    "Bantico notification"
  );
}

function mapNotificationDocument(id: string, data: DocumentData) {
  const redditUsername = normalizeRedditUsername(
    data.redditUsername ||
      data.username ||
      data.actorUsername ||
      readNestedString(data, [
        ["actor", "username"],
        ["author", "username"],
        ["comment", "authorUsername"],
        ["comment", "from", "username"],
        ["message", "from", "username"],
      ]),
  );

  const avatarUrl = extractRedditAvatarFromData(data);

  return {
    id,
    type:
      readString(data.type) ||
      readString(data.kind) ||
      readString(data.category) ||
      readString(data.event) ||
      "notification",
    title: buildNotificationTitle(data),
    message:
      readString(data.message) ||
      readString(data.body) ||
      readString(data.preview) ||
      readNestedString(data, [
        ["comment", "message"],
        ["comment", "text"],
        ["message", "text"],
        ["message", "body"],
      ]),
    redditUsername: redditUsername || "Reddit user",
    avatarUrl,
    sourceUrl: getAbsoluteRedditUrl(
      readString(data.sourceUrl) ||
        readString(data.redditUrl) ||
        readString(data.permalink) ||
        readString(data.url) ||
        readNestedString(data, [
          ["comment", "url"],
          ["comment", "permalink"],
          ["post", "url"],
          ["post", "permalink"],
        ]),
    ),
    href: readString(data.href),
    postId:
      readString(data.postId) ||
      readString(data.platformPostId) ||
      readNestedString(data, [
        ["comment", "postId"],
        ["comment", "platformPostId"],
        ["post", "id"],
        ["post", "platformPostId"],
      ]),
    commentId:
      readString(data.commentId) ||
      readString(data.platformCommentId) ||
      readNestedString(data, [
        ["comment", "id"],
        ["comment", "platformCommentId"],
      ]),
    parentCommentId:
      readString(data.parentCommentId) ||
      readNestedString(data, [
        ["comment", "parentId"],
        ["comment", "parentCommentId"],
      ]),
    chatId: readString(data.chatId),
    conversationId:
      readString(data.conversationId) ||
      readString(data.platformConversationId),
    subreddit: (
      readString(data.subreddit) ||
      readNestedString(data, [
        ["comment", "subreddit"],
        ["post", "subreddit"],
      ])
    ).replace(/^r\//i, ""),
    accountId: readString(data.accountId),
    eventId: readString(data.eventId),
    createdAtMs:
      toMillis(data.createdAt) ||
      toMillis(data.receivedAt) ||
      toMillis(data.timestamp) ||
      toMillis(data.updatedAt),
    updatedAtMs: toMillis(data.updatedAt) || toMillis(data.createdAt),
    unread: data.unread === true || data.read === false,
    postTitle:
      readString(data.postTitle) ||
      readNestedString(data, [["post", "title"]]),
    postBody:
      readString(data.postBody) ||
      readString(data.postText) ||
      readNestedString(data, [
        ["post", "body"],
        ["post", "selftext"],
        ["post", "text"],
      ]),
  } satisfies NotificationRecord;
}

function mapRelatedPost(
  snapshot: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData },
) {
  const data = snapshot.data();
  const id =
    readString(data.postId) ||
    readString(data.platformPostId) ||
    readString(data.id) ||
    snapshot.id;

  return {
    id,
    title:
      readString(data.title) ||
      readString(data.postTitle) ||
      readNestedString(data, [["post", "title"]]) ||
      "Reddit post",
    body:
      readString(data.body) ||
      readString(data.selftext) ||
      readString(data.text) ||
      readString(data.content) ||
      readNestedString(data, [
        ["post", "body"],
        ["post", "selftext"],
        ["post", "text"],
      ]),
    subreddit: (
      readString(data.subreddit) ||
      readNestedString(data, [["post", "subreddit"]])
    ).replace(/^r\//i, ""),
    url: getAbsoluteRedditUrl(
      readString(data.sourceUrl) ||
        readString(data.url) ||
        readString(data.permalink) ||
        readNestedString(data, [
          ["post", "url"],
          ["post", "permalink"],
        ]),
    ),
    author: normalizeRedditUsername(
      data.author ||
        data.redditUsername ||
        data.username ||
        readNestedString(data, [["post", "author"]]),
    ),
    createdAtMs:
      toMillis(data.createdAt) ||
      toMillis(data.createdUtc) ||
      toMillis(data.postedAt) ||
      toMillis(data.fetchedAt),
    score: readNumber(data.score ?? data.upvotes),
    commentCount: readNumber(data.numComments ?? data.commentCount),
  } satisfies RelatedPost;
}

function mapRelatedComment(
  snapshot: QueryDocumentSnapshot<DocumentData> | { id: string; data: () => DocumentData },
  currentUsernames: Set<string>,
) {
  const data = snapshot.data();
  const author = normalizeRedditUsername(
    data.redditUsername ||
      data.authorUsername ||
      data.author ||
      data.username ||
      readNestedString(data, [
        ["from", "username"],
        ["comment", "from", "username"],
      ]),
  );
  const direction = normalizeStatusKey(
    data.direction || data.messageDirection || data.type,
  );
  const isOwn =
    /outgoing|outbound|sent|self/.test(direction) ||
    currentUsernames.has(author.toLowerCase());

  return {
    id:
      readString(data.commentId) ||
      readString(data.platformCommentId) ||
      readString(data.id) ||
      snapshot.id,
    text:
      readString(data.message) ||
      readString(data.text) ||
      readString(data.body) ||
      readString(data.content) ||
      readNestedString(data, [
        ["comment", "message"],
        ["comment", "text"],
        ["comment", "body"],
      ]),
    author: author || (isOwn ? "You" : "Reddit user"),
    subreddit: (
      readString(data.subreddit) ||
      readNestedString(data, [["comment", "subreddit"]])
    ).replace(/^r\//i, ""),
    url: getAbsoluteRedditUrl(
      readString(data.sourceUrl) ||
        readString(data.url) ||
        readString(data.permalink) ||
        readNestedString(data, [
          ["comment", "url"],
          ["comment", "permalink"],
        ]),
    ),
    postId:
      readString(data.postId) ||
      readString(data.platformPostId) ||
      readNestedString(data, [
        ["comment", "postId"],
        ["comment", "platformPostId"],
      ]),
    parentCommentId:
      readString(data.parentCommentId) ||
      readString(data.parentId) ||
      readNestedString(data, [
        ["comment", "parentId"],
        ["comment", "parentCommentId"],
      ]),
    createdAtMs:
      toMillis(data.createdAt) ||
      toMillis(data.createdTime) ||
      toMillis(data.timestamp) ||
      toMillis(data.syncedAt),
    isOwn,
  } satisfies RelatedComment;
}

async function findDocumentByIdentifiers({
  workspaceContext,
  collectionNames,
  directIds,
  fieldValues,
}: {
  workspaceContext: BanticoWorkspaceContext;
  collectionNames: string[];
  directIds: string[];
  fieldValues: Array<{ field: string; value: string }>;
}) {
  const cleanDirectIds = Array.from(
    new Set(
      directIds
        .map(readString)
        .filter(Boolean),
    ),
  );
  const cleanFieldValues =
    fieldValues.filter(
      ({ field, value }) =>
        readString(field) &&
        readString(value),
    );

  const workspacePath = [
    "Organisation",
    workspaceContext.organisationId,
    "WorkSpace",
    workspaceContext.workspaceId,
  ] as const;

  for (const collectionName of collectionNames) {
    for (const directId of cleanDirectIds) {
      try {
        const directSnapshot =
          await getDoc(
            doc(
              db,
              ...workspacePath,
              collectionName,
              directId,
            ),
          );

        if (directSnapshot.exists()) {
          return directSnapshot;
        }
      } catch {
        // Keep trying the compatible workspace collections.
      }
    }

    for (const { field, value } of cleanFieldValues) {
      try {
        const result =
          await getDocs(
            query(
              collection(
                db,
                ...workspacePath,
                collectionName,
              ),
              where(
                field,
                "==",
                value,
              ),
              limit(1),
            ),
          );

        if (!result.empty) {
          return result.docs[0];
        }
      } catch {
        // Optional collections/fields may not exist for every workspace.
      }
    }
  }

  return null;
}

function mapConversationMessageDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  notification: NotificationRecord,
): TimelineItem | null {
  const data = snapshot.data();
  const body =
    readString(data.message) ||
    readString(data.text) ||
    readString(data.body) ||
    readString(data.content) ||
    readNestedString(data, [
      ["message", "text"],
      ["message", "body"],
    ]);

  if (!body) {
    return null;
  }

  const direction = normalizeStatusKey(
    data.direction ||
      data.messageDirection ||
      data.type,
  );
  const outgoing =
    /outgoing|outbound|sent|self/.test(
      direction,
    );
  const senderName =
    normalizeRedditUsername(
      data.senderName ||
        data.authorName ||
        data.redditUsername ||
        data.username ||
        readNestedString(data, [
          ["sender", "username"],
          ["from", "username"],
        ]),
    );

  return {
    id: `conversation-${snapshot.id}`,
    kind: "message",
    direction:
      outgoing
        ? "outgoing"
        : "incoming",
    actor:
      outgoing
        ? "You"
        : senderName
          ? `u/${senderName}`
          : getNotificationActor(
              notification,
            ),
    action:
      outgoing
        ? "sent a Reddit DM"
        : "replied in your Reddit conversation",
    body,
    timestampMs:
      toMillis(data.createdAt) ||
      toMillis(data.sentAt) ||
      toMillis(data.timestamp) ||
      toMillis(data.syncedAt),
  };
}

function mapRelationshipContext(
  snapshot:
    | QueryDocumentSnapshot<DocumentData>
    | {
        id: string;
        data: () => DocumentData;
      }
    | null,
): RelationshipContext {
  if (!snapshot) {
    return EMPTY_RELATIONSHIP_CONTEXT;
  }

  const data = snapshot.data();

  return {
    exists: true,
    displayName:
      readString(data.displayName) ||
      readString(data.fullName) ||
      readString(data.personName),
    stage:
      readString(data.stage) ||
      readString(data.status),
    whoTheyAre:
      readString(data.whoTheyAre) ||
      readString(data.role) ||
      readString(data.need),
    company:
      readString(data.company) ||
      readString(data.organisation) ||
      readString(data.organization),
    nextStep:
      readString(data.nextStep) ||
      readString(data.nextAction),
    source:
      readString(data.source) ||
      readString(data.relationshipOrigin) ||
      "reddit",
  };
}

async function resolveNotificationProfileAvatar({
  workspaceContext,
  notification,
  commentData,
  parentCommentData,
}: {
  workspaceContext: BanticoWorkspaceContext;
  notification: NotificationRecord;
  commentData?: DocumentData | null;
  parentCommentData?: DocumentData | null;
}) {
  const username = normalizeRedditUsername(notification.redditUsername);
  const lowerUsername = username.toLowerCase();
  const personKey = lowerUsername ? `reddit:${lowerUsername}` : "";
  const usernameCandidates = Array.from(
    new Set(
      [
        username,
        lowerUsername,
        username ? `u/${username}` : "",
        lowerUsername ? `u/${lowerUsername}` : "",
      ].filter(Boolean),
    ),
  );

  const directIds = Array.from(
    new Set(
      [
        ...usernameCandidates,
        personKey,
        personKey ? encodeURIComponent(personKey) : "",
        notification.chatId,
        notification.conversationId,
      ].filter(Boolean),
    ),
  );

  const profileFieldValues = usernameCandidates.flatMap((value) => [
    { field: "redditUsername", value },
    { field: "username", value },
    { field: "participantUsername", value },
    { field: "authorUsername", value },
  ]);

  if (personKey) {
    profileFieldValues.push(
      { field: "personKey", value: personKey },
      { field: "profileKey", value: personKey },
    );
  }

  const profileSnapshot = username
    ? await findDocumentByIdentifiers({
        workspaceContext,
        collectionNames: ["redditProfiles"],
        directIds,
        fieldValues: profileFieldValues,
      })
    : null;

  const chatFieldValues = usernameCandidates.flatMap((value) => [
    { field: "participantUsername", value },
    { field: "participantName", value },
    { field: "redditUsername", value },
    { field: "username", value },
  ]);

  if (personKey) {
    chatFieldValues.push({ field: "personKey", value: personKey });
  }

  const chatSnapshot = username
    ? await findDocumentByIdentifiers({
        workspaceContext,
        collectionNames: ["redditChats"],
        directIds,
        fieldValues: chatFieldValues,
      })
    : null;

  const publicAvatar = username
    ? await fetchPublicRedditAvatar(username)
    : "";

  // Match the notification popover exactly: a direct avatar stored on the
  // notification wins before profile, comment, chat, remote, and fallback data.
  return (
    notification.avatarUrl ||
    extractRedditAvatarFromData(profileSnapshot?.data()) ||
    extractRedditAvatarFromData(commentData) ||
    extractRedditAvatarFromData(parentCommentData) ||
    extractRedditAvatarFromData(chatSnapshot?.data()) ||
    publicAvatar ||
    getRedditFallbackAvatar(username || "reddit")
  );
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

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-[6px] flex min-h-[36px] items-center rounded-[6px] px-[6px] text-[13px] text-[#a0a0a0]">
      {children}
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

function NotificationAvatar({
  notification,
  size = 48,
}: {
  notification: NotificationRecord;
  size?: number;
}) {
  const source =
    notification.avatarUrl ||
    getRedditFallbackAvatar(notification.redditUsername || "reddit");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [source]);

  if (!failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={source}
        alt={getNotificationActor(notification)}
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

function Timeline({
  items,
  notification,
  compact = false,
}: {
  items: TimelineItem[];
  notification: NotificationRecord;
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
          className="group grid grid-cols-[24px_minmax(0,1fr)] gap-[7px]"
        >
          <div className="flex flex-col items-center">
            <div className="flex h-7 w-6 items-center justify-center">
              {item.kind === "message" && item.direction === "incoming" ? (
                <NotificationAvatar notification={notification} size={18} />
              ) : (
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#727272] text-[8px] font-medium text-white">
                  {item.direction === "outgoing" ? "E" : "B"}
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

function getNotificationCategory(notification: NotificationRecord) {
  const kind = getNotificationKind(notification);

  if (
    kind === "reddit_comment_reply" ||
    kind === "reddit_new_comment" ||
    kind === "comment_received"
  ) {
    return "Comments";
  }

  if (kind === "reddit_dm_reply" || kind === "message_received") {
    return "Messages";
  }

  if (kind.includes("upvote") || kind === "reaction_received") {
    return "Post activity";
  }

  if (kind.includes("post")) return "Posts";
  return "Notifications";
}

function getNotificationTypeLabel(notification: NotificationRecord) {
  const kind = getNotificationKind(notification);

  if (kind === "reddit_comment_reply") {
    return "Reply to your comment";
  }

  if (kind === "reddit_new_comment" || kind === "comment_received") {
    return "Comment on your post";
  }

  if (kind === "reddit_dm_reply" || kind === "message_received") {
    return "Message";
  }

  if (kind.includes("upvote") || kind === "reaction_received") {
    return "Post activity";
  }

  if (kind.includes("post")) return "Post";
  return "Notification";
}

function getNotificationExplanation(notification: NotificationRecord) {
  const kind = getNotificationKind(notification);
  const actor = getNotificationActor(notification);

  if (kind === "reddit_comment_reply") {
    return `${actor} replied to a comment you previously left on the related Reddit post.`;
  }

  if (kind === "reddit_new_comment" || kind === "comment_received") {
    return `${actor} added a new comment to one of your Reddit posts.`;
  }

  if (kind === "reddit_dm_reply" || kind === "message_received") {
    return `${actor} sent a new message in your Reddit conversation.`;
  }

  if (kind.includes("upvote") || kind === "reaction_received") {
    return "A Reddit post connected to your account received new engagement.";
  }

  return "Bantico captured new Reddit activity connected to you.";
}

export default function NotificationDetailPage() {
  const params = useParams<{ id?: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const passedAvatarUrl = normalizeAvatarUrl(
    searchParams.get("avatar") || "",
  );
  const rawNotificationId = Array.isArray(params?.id)
    ? params.id[0]
    : params?.id;
  const notificationId = decodeRouteValue(rawNotificationId || "");

  const [userId, setUserId] = useState<string | null>(null);
  const [notification, setNotification] =
    useState<NotificationRecord>(EMPTY_NOTIFICATION);
  const [relatedPost, setRelatedPost] = useState<RelatedPost | null>(null);
  const [relatedComment, setRelatedComment] =
    useState<RelatedComment | null>(null);
  const [parentComment, setParentComment] =
    useState<RelatedComment | null>(null);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [conversationMessages, setConversationMessages] =
    useState<TimelineItem[]>([]);
  const [relationshipContext, setRelationshipContext] =
    useState<RelationshipContext>(
      EMPTY_RELATIONSHIP_CONTEXT,
    );
  const [activeTab, setActiveTab] = useState<MainTab>("overview");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [replyDraft, setReplyDraft] = useState("");
  const [replyCopied, setReplyCopied] = useState(false);
  const [openingSource, setOpeningSource] = useState(false);
  const notificationDetailViewedRef = useRef("");
  const notificationTabViewedKeysRef = useRef<Set<string>>(
    new Set(),
  );

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setUserId(user?.uid || null);
    });
  }, []);

  useEffect(() => {
    if (!userId || !notificationId) return;

    let cancelled = false;

    async function loadNotification() {
      setLoading(true);
      setLoadError(null);

      try {
        const resolvedWorkspaceContext =
          await resolveBanticoWorkspaceContext(
            userId as string,
          );

        if (!cancelled) {
          setWorkspaceContext(
            resolvedWorkspaceContext,
          );
        }

        const notificationRef =
          doc(
            db,
            "Organisation",
            resolvedWorkspaceContext.organisationId,
            "WorkSpace",
            resolvedWorkspaceContext.workspaceId,
            "People",
            userId as string,
            "notifications",
            notificationId,
          );

        const notificationSnapshot =
          await getDoc(
            notificationRef,
          );

        if (
          !notificationSnapshot.exists()
        ) {
          throw new Error(
            "This notification could not be found in the current Bantico workspace.",
          );
        }

        const mappedNotification = mapNotificationDocument(
          notificationSnapshot.id,
          notificationSnapshot.data(),
        );

        if (cancelled) return;
        setNotification({
          ...mappedNotification,
          avatarUrl: passedAvatarUrl || mappedNotification.avatarUrl,
        });

        if (mappedNotification.unread) {
          void updateDoc(notificationRef, {
            unread: false,
            read: true,
            readAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          }).catch((error) => {
            console.error("Failed to mark notification as read:", error);
          });
        }

        const currentUsernames = new Set<string>();
        const currentUser = auth.currentUser;
        if (currentUser?.displayName) {
          currentUsernames.add(currentUser.displayName.toLowerCase());
        }
        if (currentUser?.email) {
          currentUsernames.add(currentUser.email.split("@")[0].toLowerCase());
        }

        const commentSnapshot = mappedNotification.commentId
          ? await findDocumentByIdentifiers({
              workspaceContext:
                resolvedWorkspaceContext,
              collectionNames: [
                "redditInboxComments",
                "redditComments",
                "comments",
              ],
              directIds: [mappedNotification.commentId],
              fieldValues: [
                { field: "commentId", value: mappedNotification.commentId },
                {
                  field: "platformCommentId",
                  value: mappedNotification.commentId,
                },
              ],
            })
          : null;

        const mappedNotificationKind =
          getNotificationKind(
            mappedNotification,
          );
        const mappedIsConversation =
          mappedNotificationKind.includes(
            "dm",
          ) ||
          mappedNotificationKind.includes(
            "message",
          );

        const mappedComment = commentSnapshot
          ? mapRelatedComment(
              commentSnapshot,
              currentUsernames,
            )
          : !mappedIsConversation &&
              (
                mappedNotification.commentId ||
                mappedNotification.message
              )
            ? {
                id:
                  mappedNotification.commentId ||
                  mappedNotification.id,
                text:
                  mappedNotification.message,
                author:
                  mappedNotification.redditUsername,
                subreddit:
                  mappedNotification.subreddit,
                url:
                  mappedNotification.sourceUrl,
                postId:
                  mappedNotification.postId,
                parentCommentId:
                  mappedNotification.parentCommentId,
                createdAtMs:
                  mappedNotification.createdAtMs,
                isOwn: false,
              }
            : null;

        const resolvedParentCommentId =
          mappedNotification.parentCommentId ||
          mappedComment?.parentCommentId ||
          "";

        const parentSnapshot = resolvedParentCommentId
          ? await findDocumentByIdentifiers({
              workspaceContext:
                resolvedWorkspaceContext,
              collectionNames: [
                "redditInboxComments",
                "redditComments",
                "comments",
              ],
              directIds: [resolvedParentCommentId],
              fieldValues: [
                { field: "commentId", value: resolvedParentCommentId },
                {
                  field: "platformCommentId",
                  value: resolvedParentCommentId,
                },
              ],
            })
          : null;

        const resolvedPostId =
          mappedNotification.postId || mappedComment?.postId || "";
        const postSnapshot = resolvedPostId
          ? await findDocumentByIdentifiers({
              workspaceContext:
                resolvedWorkspaceContext,
              collectionNames: [
                "redditInboxPosts",
                "redditPosts",
                "redditAccountPosts",
                "redditPostHistory",
              ],
              directIds: [resolvedPostId],
              fieldValues: [
                { field: "postId", value: resolvedPostId },
                { field: "platformPostId", value: resolvedPostId },
              ],
            })
          : null;

        const mappedPost = postSnapshot
          ? mapRelatedPost(postSnapshot)
          : resolvedPostId ||
              mappedNotification.postTitle ||
              mappedNotification.postBody ||
              mappedNotification.sourceUrl
            ? {
                id: resolvedPostId,
                title: mappedNotification.postTitle || "Related Reddit post",
                body: mappedNotification.postBody,
                subreddit: mappedNotification.subreddit,
                url: mappedNotification.sourceUrl,
                author: "",
                createdAtMs: 0,
                score: 0,
                commentCount: 0,
              }
            : null;

        let nextConversationMessages:
          TimelineItem[] = [];
        let nextRelationshipContext =
          EMPTY_RELATIONSHIP_CONTEXT;

        if (mappedIsConversation) {
          const conversationSnapshot =
            await findDocumentByIdentifiers({
              workspaceContext:
                resolvedWorkspaceContext,
              collectionNames: [
                "redditChats",
              ],
              directIds: [
                mappedNotification.chatId,
                mappedNotification.conversationId,
              ],
              fieldValues: [
                {
                  field:
                    "zernioConversationId",
                  value:
                    mappedNotification.conversationId,
                },
                {
                  field:
                    "conversationId",
                  value:
                    mappedNotification.conversationId,
                },
                {
                  field:
                    "platformConversationId",
                  value:
                    mappedNotification.conversationId,
                },
                {
                  field:
                    "chatId",
                  value:
                    mappedNotification.chatId,
                },
              ],
            });

          if (conversationSnapshot) {
            try {
              const messagesSnapshot =
                await getDocs(
                  collection(
                    db,
                    "Organisation",
                    resolvedWorkspaceContext.organisationId,
                    "WorkSpace",
                    resolvedWorkspaceContext.workspaceId,
                    "redditChats",
                    conversationSnapshot.id,
                    "messages",
                  ),
                );

              nextConversationMessages =
                messagesSnapshot.docs
                  .map((messageSnapshot) =>
                    mapConversationMessageDocument(
                      messageSnapshot,
                      mappedNotification,
                    ),
                  )
                  .filter(
                    (
                      item,
                    ): item is TimelineItem =>
                      Boolean(item),
                  )
                  .sort(
                    (first, second) =>
                      first.timestampMs -
                      second.timestampMs,
                  );
            } catch (error) {
              console.error(
                "Could not load Reddit conversation messages for notification context:",
                error,
              );
            }
          }

          const notificationMessage =
            mappedNotification.message.trim();

          if (
            notificationMessage &&
            !nextConversationMessages.some(
              (item) =>
                item.body.trim() ===
                notificationMessage,
            )
          ) {
            nextConversationMessages.push({
              id:
                `notification-message-${mappedNotification.id}`,
              kind:
                "message",
              direction:
                "incoming",
              actor:
                getNotificationActor(
                  mappedNotification,
                ),
              action:
                "replied in your Reddit conversation",
              body:
                mappedNotification.message,
              timestampMs:
                mappedNotification.createdAtMs,
            });

            nextConversationMessages.sort(
              (first, second) =>
                first.timestampMs -
                second.timestampMs,
            );
          }

          const username =
            normalizeRedditUsername(
              mappedNotification.redditUsername,
            );
          const relationshipPersonKey =
            username
              ? `reddit:${username.toLowerCase()}`
              : "";
          const relationshipSnapshot =
            username
              ? await findDocumentByIdentifiers({
                  workspaceContext:
                    resolvedWorkspaceContext,
                  collectionNames: [
                    "relationships",
                  ],
                  directIds: [
                    relationshipPersonKey,
                    encodeURIComponent(
                      relationshipPersonKey,
                    ),
                  ],
                  fieldValues: [
                    {
                      field:
                        "personKey",
                      value:
                        relationshipPersonKey,
                    },
                    {
                      field:
                        "redditUsername",
                      value:
                        username,
                    },
                    {
                      field:
                        "username",
                      value:
                        username,
                    },
                  ],
                })
              : null;

          nextRelationshipContext =
            mapRelationshipContext(
              relationshipSnapshot,
            );
        }

        const resolvedProfileAvatar = await resolveNotificationProfileAvatar({
          workspaceContext:
            resolvedWorkspaceContext,
          notification: mappedNotification,
          commentData: commentSnapshot?.data() || null,
          parentCommentData: parentSnapshot?.data() || null,
        });

        if (cancelled) return;
        setNotification({
          ...mappedNotification,
          avatarUrl:
            passedAvatarUrl ||
            resolvedProfileAvatar ||
            mappedNotification.avatarUrl,
        });
        setRelatedComment(mappedComment);
        setParentComment(
          parentSnapshot
            ? {
                ...mapRelatedComment(parentSnapshot, currentUsernames),
                isOwn: true,
              }
            : null,
        );
        setRelatedPost(mappedPost);
        setConversationMessages(
          nextConversationMessages,
        );
        setRelationshipContext(
          nextRelationshipContext,
        );
      } catch (error) {
        console.error("Notification details could not be loaded:", error);
        if (!cancelled) {
          setLoadError(
            error instanceof Error
              ? error.message
              : "The notification details could not be loaded from Firebase.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadNotification();

    return () => {
      cancelled = true;
    };
  }, [notificationId, passedAvatarUrl, userId]);

  const isConversationNotification = useMemo(() => {
    const kind = getNotificationKind(notification);
    return kind.includes("dm") || kind.includes("message");
  }, [notification]);

  const tabs = useMemo(() => {
    const nextTabs: Array<{
      id: MainTab;
      label: string;
      icon: React.ReactNode;
    }> = [
      {
        id: "overview",
        label: "Overview",
        icon: <Activity className="h-[14px] w-[14px]" />,
      },
    ];

    if (isConversationNotification) {
      nextTabs.push({
        id: "conversation",
        label: "Conversation",
        icon: <MessageCircle className="h-[14px] w-[14px]" />,
      });

      nextTabs.push({
        id: "relationship",
        label: "Relationship",
        icon: <UserRound className="h-[14px] w-[14px]" />,
      });
    } else {
      if (relatedPost || notification.postId || notification.sourceUrl) {
        nextTabs.push({
          id: "post",
          label: "From post",
          icon: <FileText className="h-[14px] w-[14px]" />,
        });
      }

      if (relatedComment || notification.commentId) {
        nextTabs.push({
          id: "comment",
          label: getNotificationKind(notification) === "reddit_comment_reply"
            ? "Reply"
            : "Comment",
          icon: <MessageCircle className="h-[14px] w-[14px]" />,
        });
      }

      if (parentComment || notification.parentCommentId) {
        nextTabs.push({
          id: "thread",
          label: "Comment thread",
          icon: <MessageCircle className="h-[14px] w-[14px]" />,
        });
      }
    }

    nextTabs.push({
      id: "activity",
      label: "Activity",
      icon: <Zap className="h-[14px] w-[14px]" />,
    });

    return nextTabs;
  }, [
    conversationMessages,
    isConversationNotification,
    notification,
    parentComment,
    relatedComment,
    relatedPost,
  ]);

  useEffect(() => {
    if (!tabs.some((tab) => tab.id === activeTab)) {
      setActiveTab("overview");
    }
  }, [activeTab, tabs]);

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !notification.id ||
      notificationDetailViewedRef.current ===
        notification.id
    ) {
      return;
    }

    notificationDetailViewedRef.current =
      notification.id;

    identifyMixpanelUser(
      userId,
    );

    trackMixpanel(
      "Notification Detail Viewed",
      {
        source:
          "notification_detail",
        platform:
          "reddit",
        category:
          getMixpanelNotificationCategory(
            notification,
          ),
        wasUnread:
          notification.unread,
        hasPost:
          Boolean(
            relatedPost ||
              notification.postId,
          ),
        hasComment:
          !isConversationNotification &&
          Boolean(
            relatedComment ||
              notification.commentId,
          ),
        hasConversation:
          isConversationNotification,
        hasSourceLink:
          Boolean(
            relatedComment?.url ||
              relatedPost?.url ||
              notification.sourceUrl ||
              notification.href,
          ),
      },
    );
  }, [
    isConversationNotification,
    loading,
    notification,
    relatedComment,
    relatedPost,
    userId,
  ]);

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !notification.id
    ) {
      return;
    }

    const viewKey =
      `${notification.id}:${activeTab}`;

    if (
      notificationTabViewedKeysRef.current.has(
        viewKey,
      )
    ) {
      return;
    }

    notificationTabViewedKeysRef.current.add(
      viewKey,
    );

    identifyMixpanelUser(
      userId,
    );

    trackMixpanel(
      "Notification Detail Tab Viewed",
      {
        source:
          "notification_detail",
        platform:
          "reddit",
        category:
          getMixpanelNotificationCategory(
            notification,
          ),
        tab:
          activeTab,
      },
    );
  }, [
    activeTab,
    loading,
    notification,
    userId,
  ]);

  const timeline = useMemo(() => {
    if (
      isConversationNotification &&
      conversationMessages.length > 0
    ) {
      return conversationMessages;
    }

    const items: TimelineItem[] = [];

    if (relatedPost) {
      items.push({
        id: `post-${relatedPost.id || notification.id}`,
        kind: "system",
        actor: relatedPost.author ? `u/${relatedPost.author}` : "Reddit",
        action: `published the related post${relatedPost.subreddit ? ` in r/${relatedPost.subreddit}` : ""}`,
        body: [relatedPost.title, relatedPost.body].filter(Boolean).join("\n\n"),
        timestampMs: relatedPost.createdAtMs || notification.createdAtMs,
      });
    }

    if (parentComment) {
      items.push({
        id: `parent-${parentComment.id}`,
        kind: "message",
        direction: "outgoing",
        actor: "You",
        action: "commented on the Reddit post",
        body: parentComment.text,
        timestampMs: parentComment.createdAtMs || notification.createdAtMs,
      });
    }

    if (relatedComment) {
      items.push({
        id: `comment-${relatedComment.id}`,
        kind: "message",
        direction: relatedComment.isOwn ? "outgoing" : "incoming",
        actor: relatedComment.isOwn
          ? "You"
          : relatedComment.author
            ? `u/${relatedComment.author}`
            : getNotificationActor(notification),
        action:
          getNotificationKind(notification) === "reddit_comment_reply"
            ? "replied to your Reddit comment"
            : "commented on the related Reddit post",
        body: relatedComment.text,
        timestampMs: relatedComment.createdAtMs || notification.createdAtMs,
      });
    } else if (notification.message) {
      items.push({
        id: `notification-${notification.id}`,
        kind: isConversationNotification ? "message" : "system",
        direction: isConversationNotification ? "incoming" : undefined,
        actor: getNotificationActor(notification),
        action: isConversationNotification
          ? "sent you a Reddit message"
          : "triggered this notification",
        body: notification.message,
        timestampMs: notification.createdAtMs,
      });
    }

    return items.sort((a, b) => a.timestampMs - b.timestampMs);
  }, [
    isConversationNotification,
    notification,
    parentComment,
    relatedComment,
    relatedPost,
  ]);

  const primarySourceUrl =
    relatedComment?.url ||
    relatedPost?.url ||
    notification.sourceUrl ||
    notification.href;

  function trackNotificationSourceOpened(
    openLocation: string,
    hasReplyDraft = false,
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
      "Notification Source Opened",
      {
        source:
          "notification_detail",
        platform:
          "reddit",
        category:
          getMixpanelNotificationCategory(
            notification,
          ),
        openLocation,
        hasReplyDraft,
      },
    );
  }

  async function copyAndOpenReply() {
    if (!primarySourceUrl) return;

    setOpeningSource(true);

    try {
      const reply =
        replyDraft.trim();

      if (reply) {
        await navigator.clipboard.writeText(reply);
        setReplyCopied(true);

        const currentUser =
          auth.currentUser;

        if (currentUser) {
          identifyMixpanelUser(
            currentUser.uid,
          );

          trackMixpanel(
            "Reply Copied",
            {
              source:
                "notification_detail",
              platform:
                "reddit",
              category:
                getMixpanelNotificationCategory(
                  notification,
                ),
              messageLength:
                reply.length,
              generatedDraft:
                false,
            },
          );
        }
      }

      trackNotificationSourceOpened(
        "reply_composer",
        Boolean(
          reply,
        ),
      );

      window.open(primarySourceUrl, "_blank", "noopener,noreferrer");
    } finally {
      window.setTimeout(() => setOpeningSource(false), 300);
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
            Notification unavailable
          </h1>
          <p className="mt-1 text-[13px] leading-5 text-[#777777]">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => router.back()}
            className="mt-4 h-[30px] rounded-[7px] border border-[#dedede] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5]"
          >
            Back to notifications
          </button>
        </div>
      </div>
    );
  }

  const renderMainContent = () => {
    if (activeTab === "overview") {
      if (isConversationNotification) {
        const recentMessages =
          conversationMessages.slice(
            -6,
          );
        const latestIncoming =
          [...conversationMessages]
            .reverse()
            .find(
              (item) =>
                item.direction ===
                "incoming",
            );

        return (
          <div className="flex flex-col gap-[22px] px-[6px]">
            <section>
              <SectionHeader
                title="Conversation context"
                action={
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTab(
                        "conversation",
                      )
                    }
                    className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                  >
                    Open conversation
                  </button>
                }
              />

              <div className="mt-1 rounded-[9px] border border-[#e6e6e6] bg-white px-4 pt-4">
                <Timeline
                  items={recentMessages}
                  notification={
                    notification
                  }
                />
              </div>
            </section>

            {latestIncoming ? (
              <section>
                <SectionHeader title="Latest reply" />
                <div className="rounded-[9px] border border-[#dedede] bg-[#f7f7f7] px-4 py-3">
                  <div className="mb-1.5 text-[12px] font-medium text-[#606060]">
                    {latestIncoming.actor}
                  </div>
                  <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                    {latestIncoming.body}
                  </p>
                </div>
              </section>
            ) : null}

            <section>
              <SectionHeader
                title="Relationship context"
                action={
                  <button
                    type="button"
                    onClick={() =>
                      setActiveTab(
                        "relationship",
                      )
                    }
                    className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                  >
                    See relationship
                  </button>
                }
              />

              {relationshipContext.exists ? (
                <div className="grid gap-2 rounded-[9px] border border-[#e6e6e6] bg-white px-4 py-3 text-[13px]">
                  {relationshipContext.stage ? (
                    <div className="flex items-start justify-between gap-4">
                      <span className="text-[#8a8a8a]">
                        Stage
                      </span>
                      <span className="text-right font-medium text-[#303030]">
                        {relationshipContext.stage}
                      </span>
                    </div>
                  ) : null}

                  {relationshipContext.whoTheyAre ? (
                    <div className="flex items-start justify-between gap-4">
                      <span className="text-[#8a8a8a]">
                        Who they are
                      </span>
                      <span className="max-w-[70%] text-right text-[#404040]">
                        {relationshipContext.whoTheyAre}
                      </span>
                    </div>
                  ) : null}

                  {relationshipContext.company ? (
                    <div className="flex items-start justify-between gap-4">
                      <span className="text-[#8a8a8a]">
                        Company
                      </span>
                      <span className="max-w-[70%] text-right text-[#404040]">
                        {relationshipContext.company}
                      </span>
                    </div>
                  ) : null}
                </div>
              ) : (
                <EmptyRow>
                  This Reddit contact has not been saved as a relationship yet.
                </EmptyRow>
              )}
            </section>

            <section>
              <SectionHeader title="Next step" />
              <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relationshipContext.nextStep ||
                  "Reply to the latest message and keep the conversation moving."}
              </p>
            </section>
          </div>
        );
      }

      return (
        <div className="flex flex-col gap-[18px] px-[6px]">
          <section className="overflow-hidden rounded-[8px] border-[0.5px] border-[#dedede] bg-[#f7f7f7]">
            <div className="flex h-[39px] items-center justify-between px-[13px]">
              <span className="text-[12px] font-[425] text-[#777777]">
                Notification
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                if (relatedComment) setActiveTab("comment");
                else if (relatedPost) setActiveTab("post");
              }}
              className="flex min-h-[40px] w-full items-center gap-2.5 rounded-b-[8px] px-[7px] text-left hover:bg-black/[0.025]"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[#8a8a8a]">
                <MessageCircle className="h-[15px] w-[15px]" strokeWidth={1.55} />
              </span>
              <span className="min-w-0 flex-1 text-[13px] font-[425] leading-[19px] text-[#363636]">
                {notification.title}
              </span>
            </button>
          </section>

          <section>
            <SectionHeader title="What happened" />
            <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
              {getNotificationExplanation(notification)}
            </p>
          </section>

          <section>
            <SectionHeader title="Notification message" />
            <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
              {notification.message ||
                "The notification did not include additional message text."}
            </p>
          </section>

          {relatedPost ? (
            <section>
              <SectionHeader
                title="From post"
                action={
                  <button
                    type="button"
                    onClick={() => setActiveTab("post")}
                    className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                  >
                    See post
                  </button>
                }
              />
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relatedPost.title}
              </p>
              {relatedPost.body ? (
                <p className="mt-2 select-text whitespace-pre-wrap text-[14px] leading-[22px] text-[#666666]">
                  {relatedPost.body}
                </p>
              ) : null}
            </section>
          ) : null}

          {parentComment ? (
            <section>
              <SectionHeader title="Your comment" />
              <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                {parentComment.text}
              </p>
            </section>
          ) : null}

          {relatedComment ? (
            <section>
              <SectionHeader
                title={
                  getNotificationKind(notification) === "reddit_comment_reply"
                    ? "Reply"
                    : "Comment"
                }
              />
              <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relatedComment.text || notification.message}
              </p>
            </section>
          ) : null}

          <section>
            <SectionHeader title="Activity" />
            <Timeline items={timeline} notification={notification} compact />
          </section>
        </div>
      );
    }

    if (activeTab === "post") {
      return (
        <div className="px-[6px]">
          <SectionHeader
            title="From post"
            action={
              primarySourceUrl ? (
                <a
                  href={relatedPost?.url || primarySourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() =>
                    trackNotificationSourceOpened(
                      "post_tab",
                    )
                  }
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1 text-[12px] text-[#4b70a5] hover:bg-black/[0.03]"
                >
                  Open Reddit
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null
            }
          />

          {relatedPost ? (
            <div className="mt-1">
              <h2 className="select-text text-[22px] font-medium leading-[30px] tracking-[-0.01em] text-[#242424]">
                {relatedPost.title}
              </h2>

              <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[#888888]">
                {relatedPost.subreddit ? <span>r/{relatedPost.subreddit}</span> : null}
                {relatedPost.author ? <span>· u/{relatedPost.author}</span> : null}
                {relatedPost.createdAtMs ? (
                  <span>· {formatLongDate(relatedPost.createdAtMs)}</span>
                ) : null}
              </div>

              {relatedPost.body ? (
                <p className="mt-5 select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                  {relatedPost.body}
                </p>
              ) : (
                <EmptyRow>The post body was not included in the notification data.</EmptyRow>
              )}
            </div>
          ) : (
            <EmptyRow>The related Reddit post could not be resolved.</EmptyRow>
          )}
        </div>
      );
    }

    if (activeTab === "comment") {
      return (
        <div className="px-[6px]">
          <SectionHeader
            title={
              getNotificationKind(notification) === "reddit_comment_reply"
                ? "Reply"
                : "Comment"
            }
            action={
              primarySourceUrl ? (
                <a
                  href={relatedComment?.url || primarySourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() =>
                    trackNotificationSourceOpened(
                      "comment_tab",
                    )
                  }
                  className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1 text-[12px] text-[#4b70a5] hover:bg-black/[0.03]"
                >
                  Open Reddit
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null
            }
          />

          {relatedComment ? (
            <article className="mt-1 rounded-[9px] border border-[#e8e8e8] bg-white p-4">
              <div className="flex items-center gap-2">
                <NotificationAvatar notification={notification} size={24} />
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-[#303030]">
                    {relatedComment.isOwn
                      ? "You"
                      : relatedComment.author
                        ? `u/${relatedComment.author}`
                        : getNotificationActor(notification)}
                  </div>
                  <div className="text-[11px] text-[#999999]">
                    {formatLongDate(
                      relatedComment.createdAtMs || notification.createdAtMs,
                    )}
                  </div>
                </div>
              </div>

              <p className="mt-4 select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relatedComment.text || notification.message}
              </p>
            </article>
          ) : (
            <EmptyRow>The comment text was not included in the notification.</EmptyRow>
          )}
        </div>
      );
    }

    if (activeTab === "thread") {
      const threadItems = timeline.filter(
        (item) => item.id.startsWith("parent-") || item.id.startsWith("comment-"),
      );

      return (
        <div className="px-[6px]">
          <SectionHeader title="Comment thread" />
          <Timeline items={threadItems} notification={notification} />
        </div>
      );
    }

    if (activeTab === "conversation") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Conversation" />
          <div className="mt-1 rounded-[9px] border border-[#e6e6e6] bg-white px-4 pt-4">
            <Timeline
              items={conversationMessages}
              notification={notification}
            />
          </div>
        </div>
      );
    }

    if (activeTab === "relationship") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Relationship context" />

          <div className="mt-1 overflow-hidden rounded-[9px] border border-[#e6e6e6] bg-white py-2">
            <DetailRow
              icon={<UserRound className="h-3.5 w-3.5" />}
              label="Person"
            >
              <div className="px-[6px] text-[12px] font-medium text-[#303030]">
                {relationshipContext.displayName ||
                  getNotificationActor(notification)}
              </div>
            </DetailRow>

            <DetailRow
              icon={<Activity className="h-3.5 w-3.5" />}
              label="Stage"
            >
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationshipContext.stage || "Not set"}
              </div>
            </DetailRow>

            <DetailRow
              icon={<CircleUserRound className="h-3.5 w-3.5" />}
              label="Who they are"
            >
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationshipContext.whoTheyAre || "Not captured yet"}
              </div>
            </DetailRow>

            <DetailRow
              icon={<Globe2 className="h-3.5 w-3.5" />}
              label="Company"
            >
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationshipContext.company || "Not captured yet"}
              </div>
            </DetailRow>
          </div>

          <section className="mt-5">
            <SectionHeader title="Next step" />
            <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[24px] text-[#303030]">
              {relationshipContext.nextStep ||
                "Reply to the latest message and keep the conversation moving."}
            </p>
          </section>
        </div>
      );
    }

    return (
      <div className="px-[6px]">
        <SectionHeader title="Activity" />
        <Timeline items={timeline} notification={notification} />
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
              <NotificationAvatar notification={notification} size={14} />
              <span className="max-w-[170px] truncate">
                {notification.title}
              </span>
            </button>

            <button
              type="button"
              aria-label="Notification actions"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            <nav className="ml-1 hidden min-w-0 flex-1 items-center gap-[5px] overflow-hidden sm:flex">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;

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
                    {tab.label}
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

                const currentUser =
                  auth.currentUser;

                if (currentUser) {
                  identifyMixpanelUser(
                    currentUser.uid,
                  );

                  trackMixpanel(
                    "Notification Link Copied",
                    {
                      source:
                        "notification_detail",
                      category:
                        getMixpanelNotificationCategory(
                          notification,
                        ),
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
                <ExternalLink className="h-3.5 w-3.5" />
                Open
              </button>

              {showCreateMenu ? (
                <div className="absolute right-0 top-[30px] z-50 w-[190px] rounded-[9px] border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                  <button
                    type="button"
                    disabled={!primarySourceUrl}
                    onClick={() => {
                      if (primarySourceUrl) {
                        trackNotificationSourceOpened(
                          "header_menu",
                        );

                        window.open(
                          primarySourceUrl,
                          "_blank",
                          "noopener,noreferrer",
                        );
                      }

                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5] disabled:opacity-45"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open on Reddit
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const copiedValue =
                        notification.message ||
                        notification.title;

                      await navigator.clipboard.writeText(
                        copiedValue,
                      );

                      const currentUser =
                        auth.currentUser;

                      if (currentUser) {
                        identifyMixpanelUser(
                          currentUser.uid,
                        );

                        trackMixpanel(
                          "Notification Copied",
                          {
                            source:
                              "notification_detail",
                            category:
                              getMixpanelNotificationCategory(
                                notification,
                              ),
                            contentType:
                              notification.message
                                ? "message"
                                : "title",
                            contentLength:
                              copiedValue.length,
                          },
                        );
                      }

                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy notification
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col px-[18px] pb-[130px] pt-[36px]">
            <div className="mb-[18px] flex items-start gap-4 px-[6px]">
              <NotificationAvatar notification={notification} size={48} />
              <div className="min-w-0 flex-1 pt-[4px]">
                <h1 className="text-[24px] font-medium leading-[31px] tracking-[-0.0125em] text-[#242424]">
                  {notification.title}
                </h1>
              </div>
            </div>

            {renderMainContent()}
          </div>

          <div className="sticky bottom-0 z-20 mx-auto w-full max-w-[732px] bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-[12px] pb-[8px] pt-6">
            <div className="rounded-[10px] border-[0.5px] border-[#dedede] bg-white p-[7px] shadow-[0_2px_10px_rgba(0,0,0,0.05)]">
              <div className="mb-1.5 flex items-center justify-between gap-3 px-1">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#777777]">
                  <MessageCircle className="h-3.5 w-3.5 shrink-0 text-[#8172f4]" />
                  <span className="truncate">
                    Reply to {getNotificationActor(notification)}
                  </span>
                </div>

                {replyCopied ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#edf8ef] px-2 py-0.5 text-[10px] font-medium text-[#3f7d4c]">
                    <Check className="h-3 w-3" />
                    Copied
                  </span>
                ) : null}
              </div>

              <div className="relative min-h-[84px]">
                <textarea
                  value={replyDraft}
                  onChange={(event) => {
                    setReplyDraft(event.target.value);
                    setReplyCopied(false);
                  }}
                  rows={4}
                  placeholder="Write your reply here. Bantico will copy it before opening Reddit…"
                  className="block min-h-[84px] w-full resize-none bg-transparent px-1 pb-[34px] pt-1 text-[13px] leading-[19px] text-[#303030] outline-none placeholder:text-[#aaaaaa]"
                />

                <div className="absolute bottom-0 left-0 right-0 flex items-center justify-between gap-2 px-1">
                  <span className="min-w-0 truncate text-[10px] text-[#aaaaaa]">
                    {primarySourceUrl
                      ? "Your text is copied before Reddit opens"
                      : "No Reddit link was included in this notification"}
                  </span>

                  <button
                    type="button"
                    disabled={!primarySourceUrl || openingSource}
                    onClick={() => void copyAndOpenReply()}
                    className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] bg-[#303030] px-2.5 text-[11px] font-medium text-white hover:bg-[#1f1f1f] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {openingSource ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    Open Reddit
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
            {isConversationNotification
              ? "Relationship context"
              : "Notification details"}
          </span>
          <button
            type="button"
            aria-label="Notification actions"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          {isConversationNotification ? (
            <>
              <div className="py-[9px]">
                <DetailRow
                  icon={<UserRound className="h-3.5 w-3.5" />}
                  label="Person"
                >
                  <div className="truncate px-[6px] text-[12px] font-medium text-[#303030]">
                    {relationshipContext.displayName ||
                      getNotificationActor(notification)}
                  </div>
                </DetailRow>

                <DetailRow
                  icon={<Activity className="h-3.5 w-3.5" />}
                  label="Stage"
                >
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    {relationshipContext.stage ||
                      (relationshipContext.exists
                        ? "Not set"
                        : "Not saved")}
                  </div>
                </DetailRow>

                <DetailRow
                  icon={<CircleUserRound className="h-3.5 w-3.5" />}
                  label="Who they are"
                >
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    {relationshipContext.whoTheyAre || "Not captured yet"}
                  </div>
                </DetailRow>

                {relationshipContext.company ? (
                  <DetailRow
                    icon={<Globe2 className="h-3.5 w-3.5" />}
                    label="Company"
                  >
                    <div className="px-[6px] text-[12px] text-[#303030]">
                      {relationshipContext.company}
                    </div>
                  </DetailRow>
                ) : null}

                <DetailRow
                  icon={<MessageCircle className="h-3.5 w-3.5" />}
                  label="Conversation"
                >
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    {conversationMessages.length}{" "}
                    {conversationMessages.length === 1
                      ? "message"
                      : "messages"}
                  </div>
                </DetailRow>

                <DetailRow
                  icon={<CalendarDays className="h-3.5 w-3.5" />}
                  label="Last contact"
                >
                  <div className="px-[6px] text-[12px] text-[#505050]">
                    {formatRelativeTime(
                      conversationMessages.at(-1)?.timestampMs ||
                        notification.createdAtMs,
                    )}
                  </div>
                </DetailRow>

                <DetailRow
                  icon={<Globe2 className="h-3.5 w-3.5" />}
                  label="Source"
                >
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    Reddit DM
                  </div>
                </DetailRow>
              </div>

              <section className="border-t border-[#eeeeee] py-[14px]">
                <div className="mb-2 flex items-center justify-between px-[14px]">
                  <span className="text-[13px] font-medium text-[#404040]">
                    Recent conversation
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveTab("conversation")}
                    className="text-[11px] text-[#777777] hover:text-[#303030]"
                  >
                    See all
                  </button>
                </div>

                <div className="space-y-2 px-[14px]">
                  {conversationMessages.slice(-3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActiveTab("conversation")}
                      className="block w-full rounded-[6px] px-1 py-1 text-left hover:bg-black/[0.025]"
                    >
                      <div className="text-[11px] font-medium text-[#777777]">
                        {item.actor}
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[12px] leading-[18px] text-[#505050]">
                        {item.body}
                      </div>
                    </button>
                  ))}

                  {conversationMessages.length === 0 ? (
                    <div className="text-[12px] text-[#aaaaaa]">
                      Conversation history has not synced yet.
                    </div>
                  ) : null}
                </div>
              </section>

              <section className="border-t border-[#eeeeee] py-[14px]">
                <div className="mb-2 px-[14px] text-[13px] font-medium text-[#404040]">
                  Next step
                </div>
                <div className="px-[14px] text-[12px] leading-[18px] text-[#505050]">
                  {relationshipContext.nextStep ||
                    "Reply to the latest message and keep the conversation moving."}
                </div>
              </section>

              {workspaceContext ? (
                <section className="border-t border-[#eeeeee] px-[14px] py-[14px]">
                  <button
                    type="button"
                    onClick={() =>
                      router.push(
                        `/inbox/chats?organisationId=${encodeURIComponent(
                          workspaceContext.organisationId,
                        )}&workspaceId=${encodeURIComponent(
                          workspaceContext.workspaceId,
                        )}&userId=${encodeURIComponent(
                          userId || "",
                        )}`,
                      )
                    }
                    className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[#dedede] bg-white px-2.5 text-[11px] font-medium text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Open full conversation
                  </button>
                </section>
              ) : null}
            </>
          ) : (
            <>
              <div className="py-[9px]">
                <DetailRow icon={<Zap className="h-3.5 w-3.5" />} label="Category">
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    {getNotificationCategory(notification)}
                  </div>
                </DetailRow>

                <DetailRow icon={<Activity className="h-3.5 w-3.5" />} label="Type">
                  <div className="truncate px-[6px] text-[12px] text-[#303030]">
                    {getNotificationTypeLabel(notification)}
                  </div>
                </DetailRow>

                <DetailRow icon={<UserRound className="h-3.5 w-3.5" />} label="From">
                  <div className="px-[6px] text-[12px] text-[#303030]">
                    {getNotificationActor(notification)}
                  </div>
                </DetailRow>

                <DetailRow icon={<Globe2 className="h-3.5 w-3.5" />} label="Source">
                  <div className="px-[6px] text-[12px] text-[#303030]">Reddit</div>
                </DetailRow>

                <DetailRow icon={<CalendarDays className="h-3.5 w-3.5" />} label="Received">
                  <div className="px-[6px] text-[12px] text-[#505050]">
                    {formatRelativeTime(notification.createdAtMs)}
                  </div>
                </DetailRow>

                <DetailRow icon={<Check className="h-3.5 w-3.5" />} label="Status">
                  <div className="px-[6px] text-[12px] text-[#303030]">Read</div>
                </DetailRow>

                {notification.subreddit || relatedPost?.subreddit ? (
                  <DetailRow icon={<AtSign className="h-3.5 w-3.5" />} label="Subreddit">
                    <div className="px-[6px] text-[12px] text-[#303030]">
                      r/{notification.subreddit || relatedPost?.subreddit}
                    </div>
                  </DetailRow>
                ) : null}

                <DetailRow icon={<ExternalLink className="h-3.5 w-3.5" />} label="Reddit">
                  {primarySourceUrl ? (
                    <a
                      href={primarySourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      onClick={() =>
                        trackNotificationSourceOpened(
                          "details",
                        )
                      }
                      className="flex min-h-[28px] items-center gap-1 rounded-[6px] px-[6px] text-[12px] text-[#4b70a5] hover:bg-black/[0.035]"
                    >
                      <span className="min-w-0 flex-1 truncate">Open source</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <div className="px-[6px] text-[12px] text-[#aaaaaa]">No link</div>
                  )}
                </DetailRow>
              </div>

              <section className="border-t border-[#eeeeee] py-[14px]">
                <div className="mb-2 flex items-center justify-between px-[14px]">
                  <span className="text-[13px] font-medium text-[#404040]">
                    Related post
                  </span>
                  {relatedPost ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("post")}
                      className="text-[11px] text-[#777777] hover:text-[#303030]"
                    >
                      See post
                    </button>
                  ) : null}
                </div>

                <div className="px-[14px]">
                  {relatedPost ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("post")}
                      className="w-full rounded-[6px] px-1 py-1 text-left hover:bg-black/[0.025]"
                    >
                      <div className="line-clamp-2 text-[12px] leading-[18px] text-[#505050]">
                        {relatedPost.title}
                      </div>
                      {relatedPost.subreddit ? (
                        <div className="mt-1 text-[11px] text-[#999999]">
                          r/{relatedPost.subreddit}
                        </div>
                      ) : null}
                    </button>
                  ) : (
                    <div className="text-[12px] text-[#aaaaaa]">
                      Post details unavailable
                    </div>
                  )}
                </div>
              </section>

              <section className="border-t border-[#eeeeee] py-[14px]">
                <div className="mb-2 flex items-center justify-between px-[14px]">
                  <span className="text-[13px] font-medium text-[#404040]">
                    {getNotificationKind(notification) === "reddit_comment_reply"
                      ? "Reply"
                      : "Comment"}
                  </span>
                  {relatedComment ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("comment")}
                      className="text-[11px] text-[#777777] hover:text-[#303030]"
                    >
                      See all
                    </button>
                  ) : null}
                </div>

                <div className="px-[14px]">
                  {relatedComment ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("comment")}
                      className="w-full rounded-[6px] px-1 py-1 text-left hover:bg-black/[0.025]"
                    >
                      <div className="line-clamp-3 text-[12px] leading-[18px] text-[#505050]">
                        {relatedComment.text || notification.message}
                      </div>
                    </button>
                  ) : (
                    <div className="text-[12px] text-[#aaaaaa]">No comment</div>
                  )}
                </div>
              </section>

              {parentComment ? (
                <section className="border-t border-[#eeeeee] py-[14px]">
                  <div className="mb-2 flex items-center justify-between px-[14px]">
                    <span className="text-[13px] font-medium text-[#404040]">
                      Your comment
                    </span>
                    <button
                      type="button"
                      onClick={() => setActiveTab("thread")}
                      className="text-[11px] text-[#777777] hover:text-[#303030]"
                    >
                      See thread
                    </button>
                  </div>
                  <div className="px-[14px]">
                    <div className="line-clamp-3 text-[12px] leading-[18px] text-[#505050]">
                      {parentComment.text}
                    </div>
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      </aside>
    </main>
  );
}
