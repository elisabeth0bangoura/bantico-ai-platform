"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Bell,
  ContactRound,
  ListTodo,
  Target,
  ThumbsUp,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import { getFunctions, httpsCallableFromURL } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";

const REFRESH_REDDIT_NOTIFICATIONS_URL =
  process.env.NEXT_PUBLIC_REFRESH_REDDIT_NOTIFICATIONS_URL ||
  "https://europe-west1-bantico-4d895.cloudfunctions.net/refreshMyZernioRedditNotifications";

const NOTIFICATION_REFRESH_INTERVAL_MS = 5 * 60_000;
const NOTIFICATION_REFRESH_THROTTLE_MS = 60_000;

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

type NotificationDoc = {
  id: string;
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
  profileImage?: string;
  profileImageUrl?: string;
  profilePicture?: string;
  profilePictureUrl?: string;
  iconImg?: string;
  snoovatarImg?: string;
  unread?: boolean;
  read?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type SidebarNotificationsProps = {
  collapsed?: boolean;
  shellTopPx: number;
  userId?: string | null;
  onTriggerClick?: () => void;
};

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
  const username = normalizeRedditUsername(notification.redditUsername);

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

  return "";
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

function isNotificationUnread(notification: NotificationDoc) {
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

function getNotificationActor(notification: NotificationDoc) {
  const username = safeString(notification.redditUsername).replace(/^u\//i, "");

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

function getNotificationHref(notification: NotificationDoc) {
  const explicitHref = safeString(notification.href);

  if (explicitHref) return explicitHref;

  const kind = getNotificationKind(notification);
  const chatId = cleanId(notification.chatId);
  const postId = cleanId(notification.postId);
  const commentId = cleanId(notification.commentId);

  if ((kind.includes("dm") || kind.includes("message")) && chatId) {
    return `/inbox/chats?chatId=${encodeURIComponent(chatId)}`;
  }

  if ((kind.includes("comment") || kind.includes("upvote")) && postId) {
    const query = new URLSearchParams({ postId });

    if (commentId) query.set("commentId", commentId);

    return `/inbox/comments?${query.toString()}`;
  }

  return "/pipeline";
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
  notifications,
  avatarLookup,
  loading,
  onOpenNotification,
  onMarkAllAsRead,
}: {
  open: boolean;
  onClose: () => void;
  top: number;
  notifications: NotificationDoc[];
  avatarLookup: RedditAvatarLookup;
  loading: boolean;
  onOpenNotification: (notification: NotificationDoc) => void;
  onMarkAllAsRead: () => void;
}) {
  if (!open) return null;

  const unreadCount = notifications.filter(isNotificationUnread).length;

  return (
    <div
      data-notifications-popover
      role="dialog"
      aria-label="Notifications"
      className="fixed z-[2147483646] w-[400px] overflow-hidden rounded-[8px] bg-white text-[#262626] shadow-[0_0_0_0.5px_rgba(0,0,0,0.12),0_6px_18px_rgba(0,0,0,0.06)]"
      style={{
        left: "252px",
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

      <div className="flex h-[540px] w-full flex-col">
        <div className="flex h-[44px] shrink-0 items-center justify-between px-[12px]">
          <div className="text-[13px] font-[500] text-[#262626]">
            Notifications
          </div>

          <button
            type="button"
            aria-label="Close notifications"
            onClick={onClose}
            className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] border border-transparent bg-transparent text-[#262626] outline-none hover:bg-black/[0.04]"
          >
            <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-[4px]">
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
              const unread = isNotificationUnread(notification);
              const title = getNotificationTitle(notification);
              const preview = getNotificationPreview(notification);

              return (
                <button
                  key={notification.id}
                  type="button"
                  onClick={() => onOpenNotification(notification)}
                  className={[
                    "flex min-h-[64px] w-full cursor-pointer items-start gap-[8px] rounded-[7px] p-[8px] text-left transition-colors hover:bg-black/[0.04]",
                    unread ? "bg-[#f8fbff]" : "bg-transparent",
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
                        // Do not replace a broken Zernio image with an icon,
                        // initials, or a placeholder.
                        event.currentTarget.style.display = "none";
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
                          unread ? "text-[#5f8fd8]" : "text-[#999999]",
                        ].join(" ")}
                      >
                        {unread ? (
                          <span
                            aria-hidden="true"
                            className="h-[6px] w-[6px] rounded-full bg-[#5f8fd8]"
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

        <div className="flex shrink-0 items-center justify-end gap-[6px] p-[12px]">
          <button
            type="button"
            disabled={unreadCount === 0}
            onClick={onMarkAllAsRead}
            className="inline-flex h-[24px] items-center justify-center rounded-[6px] border border-transparent bg-transparent px-[7px] py-[2px] text-[12px] font-[500] text-[#262626] outline-none hover:bg-black/[0.04] disabled:cursor-default disabled:text-[#a6a6a6] disabled:hover:bg-transparent"
          >
            Mark all as read
          </button>
        </div>
      </div>
    </div>
  );
}

export default function SidebarNotifications({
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
  const [notifications, setNotifications] = useState<NotificationDoc[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(true);
  const [redditAvatarLookup, setRedditAvatarLookup] =
    useState<RedditAvatarLookup>({});
  const [redditAvatarsLoading, setRedditAvatarsLoading] = useState(true);

  const cleanUserId = cleanId(userId);

  const refreshRedditNotifications = useCallback(async (force = false) => {
    const user = auth.currentUser;

    if (!user || notificationRefreshInFlightRef.current) return;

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
      const functions = getFunctions(auth.app, "europe-west1");
      const refreshNotifications = httpsCallableFromURL<
        Record<string, never>,
        RefreshRedditNotificationsResponse
      >(
        functions,
        REFRESH_REDDIT_NOTIFICATIONS_URL,
        { timeout: 180_000 },
      );

      await refreshNotifications({});
      lastNotificationRefreshAtRef.current = Date.now();
    } catch (error) {
      console.error("Failed to refresh Reddit notifications:", error);
    } finally {
      notificationRefreshInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!cleanUserId) return;

    void refreshRedditNotifications(true);

    const intervalId = window.setInterval(() => {
      void refreshRedditNotifications();
    }, NOTIFICATION_REFRESH_INTERVAL_MS);

    return () => window.clearInterval(intervalId);
  }, [cleanUserId, refreshRedditNotifications]);

  useEffect(() => {
    if (!cleanUserId) {
      setNotifications([]);
      setNotificationsLoading(false);
      return;
    }

    setNotificationsLoading(true);

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(db, "users", cleanUserId, "notifications"),
        limit(100),
      ),
      (snapshot) => {
        const nextNotifications = snapshot.docs
          .map(
            (notificationDocument) =>
              ({
                id: notificationDocument.id,
                ...(notificationDocument.data() as DocumentData),
              }) as NotificationDoc,
          )
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.createdAt) ||
              getTimestampMilliseconds(first.updatedAt);
            const secondTimestamp =
              getTimestampMilliseconds(second.createdAt) ||
              getTimestampMilliseconds(second.updatedAt);

            return secondTimestamp - firstTimestamp;
          });

        setNotifications(nextNotifications);
        setNotificationsLoading(false);
      },
      (error) => {
        console.error("Failed to fetch notifications for sidebar:", error);
        setNotifications([]);
        setNotificationsLoading(false);
      },
    );

    return () => unsubscribe();
  }, [cleanUserId]);

  useEffect(() => {
    if (!cleanUserId) {
      setRedditAvatarLookup({});
      setRedditAvatarsLoading(false);
      return;
    }

    setRedditAvatarsLoading(true);

    let chatSources: RedditAvatarSource[] = [];
    let profileSources: RedditAvatarSource[] = [];
    let chatsLoaded = false;
    let profilesLoaded = false;

    const publishAvatarLookup = () => {
      // Profiles are placed after chats so the dedicated Zernio profile record
      // wins when both records contain an image for the same Reddit user.
      setRedditAvatarLookup(
        buildRedditAvatarLookup([...chatSources, ...profileSources]),
      );

      if (chatsLoaded && profilesLoaded) {
        setRedditAvatarsLoading(false);
      }
    };

    const unsubscribeChats = onSnapshot(
      firestoreQuery(
        collection(db, "users", cleanUserId, "redditChats"),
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
        collection(db, "users", cleanUserId, "redditProfiles"),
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

    return () => {
      unsubscribeChats();
      unsubscribeProfiles();
    };
  }, [cleanUserId]);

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
    isNotificationUnread,
  ).length;

  function toggleNotifications() {
    const rect = notificationsTriggerRef.current?.getBoundingClientRect();

    setNotificationsTop(
      Math.max(
        shellTopPx + 8,
        Math.min(
          window.innerHeight - 548,
          rect?.top ?? shellTopPx + 48,
        ),
      ),
    );

    const nextOpen = !notificationsOpen;

    setNotificationsOpen(nextOpen);
    onTriggerClick?.();

    if (nextOpen) {
      void refreshRedditNotifications(true);
    }
  }

  async function openNotification(notification: NotificationDoc) {
    const wasUnread = isNotificationUnread(notification);

    if (wasUnread) {
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id
            ? { ...item, unread: false, read: true }
            : item,
        ),
      );

      if (cleanUserId) {
        try {
          await updateDoc(
            doc(db, "users", cleanUserId, "notifications", notification.id),
            {
              unread: false,
              read: true,
              readAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
          );
        } catch (error) {
          console.error("Failed to mark notification as read:", error);
        }
      }
    }

    setNotificationsOpen(false);
    router.push(getNotificationHref(notification));
  }

  async function markAllNotificationsAsRead() {
    const unreadNotifications = notifications.filter(isNotificationUnread);

    if (!cleanUserId || unreadNotifications.length === 0) return;

    const previousNotifications = notifications;

    setNotifications((current) =>
      current.map((notification) => ({
        ...notification,
        unread: false,
        read: true,
      })),
    );

    try {
      const batch = writeBatch(db);

      unreadNotifications.forEach((notification) => {
        batch.update(
          doc(db, "users", cleanUserId, "notifications", notification.id),
          {
            unread: false,
            read: true,
            readAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
        );
      });

      await batch.commit();
    } catch (error) {
      console.error("Failed to mark notifications as read:", error);
      setNotifications(previousNotifications);
    }
  }

  return (
    <>
      <div className="shrink-0 px-[8px] pb-[2px] pt-[4px]">
        <button
          ref={notificationsTriggerRef}
          data-notifications-trigger
          type="button"
          onClick={toggleNotifications}
          aria-label="Notifications"
          aria-expanded={notificationsOpen}
          title={collapsed ? "Notifications" : undefined}
          className={[
            "group flex h-[30px] w-full items-center rounded-[6px] text-[13px] font-[450] transition-colors duration-100",
            collapsed ? "justify-center px-0" : "justify-between px-2",
            notificationsOpen
              ? "bg-[#e7e7e5] text-[#272727]"
              : "text-[#404040] hover:bg-black/[0.045]",
          ].join(" ")}
        >
          <span
            className={[
              "flex min-w-0 items-center",
              collapsed ? "justify-center" : "gap-2",
            ].join(" ")}
          >
            <Bell
              className={[
                "h-[16px] w-[16px] shrink-0",
                notificationsOpen ? "text-[#303030]" : "text-[#555555]",
              ].join(" ")}
              strokeWidth={1.75}
            />
            {!collapsed ? <span className="truncate">Notifications</span> : null}
          </span>

          {!collapsed && unreadNotificationCount > 0 ? (
            <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-[#e8f2ff] px-1 text-[11px] font-medium text-[#4b8fe6]">
              {unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}
            </span>
          ) : null}
        </button>
      </div>

      <NotificationsPopover
        open={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        top={notificationsTop}
        notifications={notifications}
        avatarLookup={redditAvatarLookup}
        loading={notificationsLoading || redditAvatarsLoading}
        onOpenNotification={(notification) => void openNotification(notification)}
        onMarkAllAsRead={() => void markAllNotificationsAsRead()}
      />
    </>
  );
}