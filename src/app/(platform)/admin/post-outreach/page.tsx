"use client";



import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
  CalendarDays,
  CircleCheck,
  CircleX,
  EllipsisVertical,
  FileText,
  Layers3,
  Loader2,
  Play,
  Square,
} from "lucide-react";
import { type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import DraftPostPanel, { type DraftPost } from "./drafts/panel";
import CreateCampaignModal, { type CampaignBaseOption } from "./CreateCampaignModal";

type CampaignStatus = "active" | "paused" | "completed";

type Campaign = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  leads: number;
  sent: number;
  replies: number;
  interested: number;
  meetings: number;
  lastActive: string;
  updatedAtMs: number;
};

type CampaignPayment = {
  id: string;
  provider: string;
  status: string;
  amount: number;
  currency: string;
  paidAtMs: number;
  campaignId: string;
  campaignName: string;
};

type PostOutreachListStatus =
  | "draft"
  | "scheduled"
  | "published"
  | "failed";

type PostOutreachListItem = DraftPost & {
  listStatus: PostOutreachListStatus;
  rawStatus: string;
  scheduledForMs: number;
  publishedAtMs: number;
  timezone?: string;
  redditUrl?: string;
  lastError?: string;
  zernioPostId?: string;
  upvotes: number;
  comments: number;
  replies: number;
};


const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

const RUN_REDDIT_CAMPAIGN_OUTREACH_NOW_URL =
  "https://runredditcampaignoutreachnow-d75swaux4a-ew.a.run.app";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type RedditProfile = {
  id: string;
  username: string;
  avatarUrl?: string;
  lastActivityAt: number;
};

type SyncResult = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type RunRedditCampaignOutreachNowResult = {
  sent?: boolean;
  failed?: boolean;
  skipped?: boolean;
  reason?: string;
  campaignId?: string;
  leadId?: string;
  redditUsername?: string;
  conversationId?: string;
  messageId?: string;
  status?: string;
  paused?: boolean;
  error?: string;
};

type CallableResponse<T> = {
  result?: T;
  error?: {
    message?: string;
    status?: string;
    details?: unknown;
  };
};

type CancelPostOutreachPostResult = {
  success?: boolean;
  postId?: string;
  action?: string;
  cancelledRemoteSchedule?: boolean;
  deleted?: boolean;
  errorCode?: string;
  error?: string;
  providerStatus?: number | null;
};

type FirebaseCallableErrorLike = {
  code?: string;
  message?: string;
  details?: unknown;
};

function postActionErrorMessage(error: unknown) {
  const callable =
    error && typeof error === "object"
      ? (error as FirebaseCallableErrorLike)
      : null;

  const details =
    callable?.details &&
    typeof callable.details === "object"
      ? (callable.details as Record<string, unknown>)
      : {};

  const detailedMessage =
    readString(details.originalError) ||
    readString(details.message) ||
    readString(details.reason);

  if (detailedMessage) {
    return detailedMessage;
  }

  const message = readString(callable?.message);

  if (
    message &&
    !/^internal$/i.test(message) &&
    !/^functions\/internal$/i.test(message)
  ) {
    return message.replace(
      /^Firebase:\s*/i,
      "",
    );
  }

  return "Could not cancel this scheduled post. Please try again.";
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function cleanWorkspaceId(value: unknown) {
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


function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}


function normalizeRedditUsername(value: string) {
  return value.replace(/^\/?u\//i, "").trim();
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";

  if (cleaned.startsWith("//")) {
    return `https:${cleaned}`;
  }

  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") {
    return "";
  }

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

    if (result) {
      return result;
    }
  }

  return "";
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
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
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
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && value.trim()) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function normalizePostOutreachListStatus(
  value: unknown,
): PostOutreachListStatus {
  const status = readString(value).toLowerCase();

  if (
    status === "published" ||
    status === "complete" ||
    status === "completed" ||
    status === "success" ||
    status === "succeeded"
  ) {
    return "published";
  }

  if (
    status === "failed" ||
    status === "error" ||
    status === "rejected"
  ) {
    return "failed";
  }

  if (
    status === "scheduled" ||
    status === "queued" ||
    status === "pending" ||
    status === "publishing"
  ) {
    return "scheduled";
  }

  return "draft";
}

function readPostMetric(
  data: DocumentData,
  keys: string[],
) {
  const metrics =
    data.metrics && typeof data.metrics === "object"
      ? (data.metrics as Record<string, unknown>)
      : {};

  for (const key of keys) {
    const direct = Number(data[key]);
    if (Number.isFinite(direct) && direct >= 0) return direct;

    const nested = Number(metrics[key]);
    if (Number.isFinite(nested) && nested >= 0) return nested;
  }

  return 0;
}

function mapPostOutreachDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): PostOutreachListItem {
  const data = snapshot.data();
  const rawStatus = readString(data.status).toLowerCase() || "draft";
  const createdAtMs = toMillis(data.createdAt);
  const updatedAtMs =
    toMillis(data.updatedAt) ||
    toMillis(data.scheduledFor) ||
    toMillis(data.publishedAt) ||
    createdAtMs ||
    Date.now();

  return {
    id: snapshot.id,
    subreddit: readString(data.subreddit).replace(/^r\//i, ""),
    postType: readString(data.postType) || "draft",
    postTypeLabel:
      readString(data.postTypeLabel) ||
      readString(data.postType) ||
      "Draft",
    title: readString(data.title),
    body: typeof data.body === "string" ? data.body : "",
    angle: readString(data.angle),
    topic: readString(data.topic),
    cta: readString(data.cta),
    disclosure: readString(data.disclosure),
    ruleWarnings: Array.isArray(data.ruleWarnings)
      ? data.ruleWarnings.map(readString).filter(Boolean)
      : [],
    communityRules: Array.isArray(data.communityRules)
      ? data.communityRules
      : [],
    communityRulesAvailable:
      data.communityRulesAvailable === true ||
      (Array.isArray(data.communityRules) && data.communityRules.length > 0),
    communityRulesSource: readString(data.communityRulesSource),
    status: rawStatus,
    createdAtMs: createdAtMs || updatedAtMs,
    updatedAtMs,
    listStatus: normalizePostOutreachListStatus(rawStatus),
    rawStatus,
    scheduledForMs: toMillis(data.scheduledFor),
    publishedAtMs: toMillis(data.publishedAt),
    timezone: readString(data.timezone) || undefined,
    redditUrl: readString(data.redditUrl) || undefined,
    lastError: readString(data.lastError) || undefined,
    zernioPostId: readString(data.zernioPostId) || undefined,
    upvotes: readPostMetric(data, ["upvotes", "score", "redditScore", "reddit_score"]),
    comments: readPostMetric(data, ["comments", "commentCount", "commentsCount", "numComments", "num_comments"]),
    replies: readPostMetric(data, ["replies", "replyCount", "repliesCount"]),
  };
}

function postOutreachStatusLabel(status: PostOutreachListStatus) {
  switch (status) {
    case "draft":
      return "Draft";
    case "scheduled":
      return "Scheduled";
    case "published":
      return "Published";
    case "failed":
      return "Failed";
  }
}

function getPostOutreachActivityMs(post: PostOutreachListItem) {
  if (post.listStatus === "published") {
    return post.publishedAtMs || post.updatedAtMs || post.createdAtMs;
  }

  if (post.listStatus === "scheduled") {
    return post.scheduledForMs || post.updatedAtMs || post.createdAtMs;
  }

  return post.updatedAtMs || post.createdAtMs;
}

function getPostOutreachTimeLabel(post: PostOutreachListItem) {
  const value = getPostOutreachActivityMs(post);
  if (!value) return "—";

  if (post.listStatus === "scheduled" && post.scheduledForMs > Date.now()) {
    try {
      return new Intl.DateTimeFormat("en", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: post.timezone || undefined,
      }).format(new Date(post.scheduledForMs));
    } catch {
      return new Date(post.scheduledForMs).toLocaleString();
    }
  }

  return formatCampaignRelativeTime(value);
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function mapRedditProfileDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): RedditProfile {
  const data = snapshot.data();

  const username = normalizeRedditUsername(
    readString(data.participantUsername) ||
      readString(data.participantName) ||
      readString(data.participantId) ||
      readString(data.redditUsername) ||
      readString(data.username) ||
      "reddit",
  );

  const lastMessage =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;

  const lastActivityAt =
    toMillis(data.lastMessageAt) ||
    toMillis(data.lastMessageTimestamp) ||
    toMillis(lastMessage?.createdAt) ||
    toMillis(lastMessage?.sentAt) ||
    toMillis(lastMessage?.timestamp) ||
    toMillis(data.createdAt);

  return {
    id: snapshot.id,
    username,
    avatarUrl: extractStoredAvatarUrl(data),
    lastActivityAt,
  };
}

function isRedditSystemProfile(profile: RedditProfile) {
  const username = profile.username.toLowerCase();

  return (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]"
  );
}

async function callRedditChatSync(
  user: User,
  workspaceContext: BanticoWorkspaceContext,
): Promise<SyncResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(SYNC_REDDIT_CHATS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: {
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
      },
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as CallableResponse<
    SyncResult
  >;

  if (!response.ok || payload.error) {
    throw new Error(
      payload.error?.message ||
        `Reddit chat sync failed with status ${response.status}.`,
    );
  }

  return payload.result ?? {};
}

async function callRunRedditCampaignOutreachNow(
  user: User,
  workspaceContext: BanticoWorkspaceContext,
  campaignId: string,
): Promise<RunRedditCampaignOutreachNowResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(RUN_REDDIT_CAMPAIGN_OUTREACH_NOW_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      data: {
        organisationId: workspaceContext.organisationId,
        workspaceId: workspaceContext.workspaceId,
        campaignId,
      },
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as CallableResponse<
    RunRedditCampaignOutreachNowResult
  >;

  if (!response.ok || payload.error) {
    throw new Error(
      payload.error?.message ||
        `Could not start Reddit campaign outreach (${response.status}).`,
    );
  }

  return payload.result ?? {};
}

async function callCancelPostOutreachPost(
  workspaceContext: BanticoWorkspaceContext,
  postId: string,
): Promise<CancelPostOutreachPostResult> {
  const functions = getFunctions(
    auth.app,
    "europe-west1",
  );

  const cancelPost = httpsCallable<
    {
      organisationId: string;
      workspaceId: string;
      postId: string;
      action: "cancel";
    },
    CancelPostOutreachPostResult
  >(
    functions,
    "refreshPostOutreachStatus",
    { timeout: 90_000 },
  );

  const response = await cancelPost({
    organisationId: workspaceContext.organisationId,
    workspaceId: workspaceContext.workspaceId,
    postId,
    action: "cancel",
  });

  return response.data ?? {};
}

function readCampaignNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function readCampaignMoney(value: unknown) {
  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (
    typeof value === "string" &&
    value.trim()
  ) {
    const parsed =
      Number(
        value.replace(
          /[,$€£\s]/g,
          "",
        ),
      );

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function isSuccessfulCampaignPaymentStatus(
  value: unknown,
) {
  const status =
    readString(value)
      .toLowerCase();

  return [
    "paid",
    "succeeded",
    "success",
    "completed",
    "complete",
    "captured",
    "settled",
  ].some(
    (candidate) =>
      status === candidate ||
      status.includes(candidate),
  );
}

function normalizeCampaignPaymentAmount(
  data: Record<string, unknown>,
) {
  const major =
    readCampaignMoney(
      data.amountMajor ??
      data.amount_major ??
      data.revenue ??
      data.value,
    );

  if (major > 0) {
    return major;
  }

  const minor =
    readCampaignMoney(
      data.amountTotal ??
      data.amount_total ??
      data.amountReceived ??
      data.amount_received ??
      data.amountPaid ??
      data.amount_paid ??
      data.totalAmount ??
      data.total_amount,
    );

  if (minor > 0) {
    return minor / 100;
  }

  const raw =
    readCampaignMoney(
      data.amount,
    );

  if (
    raw > 0 &&
    (
      data.amountInCents === true ||
      data.amount_in_cents === true ||
      data.minorUnits === true ||
      data.minor_units === true
    )
  ) {
    return raw / 100;
  }

  return raw;
}

function mapCampaignPayment(
  id: string,
  data: Record<string, unknown>,
): CampaignPayment | null {
  const status =
    readString(
      data.status ??
      data.paymentStatus ??
      data.payment_status,
    ).toLowerCase();

  if (
    !isSuccessfulCampaignPaymentStatus(
      status,
    )
  ) {
    return null;
  }

  const amount =
    normalizeCampaignPaymentAmount(
      data,
    );

  const paidAtMs =
    toMillis(
      data.paidAt ??
      data.paid_at ??
      data.succeededAt ??
      data.succeeded_at ??
      data.completedAt ??
      data.completed_at ??
      data.createdAt ??
      data.created_at ??
      data.timestamp ??
      data.updatedAt,
    );

  if (
    amount <= 0 ||
    paidAtMs <= 0
  ) {
    return null;
  }

  return {
    id,
    provider:
      readString(
        data.provider ??
        data.paymentProvider ??
        data.payment_provider,
      ).toLowerCase() ||
      "payment",
    status,
    amount,
    currency:
      readString(
        data.currency,
      ).toUpperCase() ||
      "USD",
    paidAtMs,
    campaignId:
      readString(
        data.campaignId ??
        data.campaign_id,
      ),
    campaignName:
      readString(
        data.campaignName ??
        data.campaign_name ??
        data.utmCampaign ??
        data.utm_campaign,
      ),
  };
}

function formatCampaignRevenue(
  amount: number,
  currency = "USD",
) {
  try {
    return new Intl.NumberFormat(
      "en-US",
      {
        style: "currency",
        currency:
          (currency || "USD")
            .toUpperCase(),
        maximumFractionDigits:
          Number.isInteger(amount)
            ? 0
            : 2,
      },
    ).format(amount);
  } catch {
    return `$${amount.toFixed(
      Number.isInteger(amount)
        ? 0
        : 2,
    )}`;
  }
}

function formatCampaignRelativeTime(value: unknown) {
  const ms = toMillis(value);

  if (!ms) return "—";

  const diff = Math.max(0, Date.now() - ms);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))}m`;
  if (diff < day) return `${Math.max(1, Math.floor(diff / hour))}h`;

  return `${Math.max(1, Math.floor(diff / day))}d`;
}

function mapCampaignDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Campaign {
  const data = snapshot.data();
  const rawStatus = readString(data.status).toLowerCase();

  const status: CampaignStatus =
    rawStatus === "completed" ||
    rawStatus === "complete" ||
    rawStatus === "finished" ||
    rawStatus === "done" ||
    Boolean(data.completedAt)
      ? "completed"
      : data.active === true ||
          rawStatus === "active" ||
          rawStatus === "running" ||
          rawStatus === "live"
        ? "active"
        : "paused";

  const activityTimestamp =
    data.lastActivityAt ||
    data.updatedAt ||
    data.createdAt;

  return {
    id: snapshot.id,
    name:
      readString(data.name) ||
      readString(data.campaignName) ||
      readString(data.title) ||
      "Untitled campaign",
    description:
      readString(data.description) ||
      readString(data.objective) ||
      readString(data.goal) ||
      "Reddit customer acquisition campaign",
    status,
    leads: readCampaignNumber(
      data.leadsFound ??
      data.leads ??
      data.targetsCount,
    ),
    sent: readCampaignNumber(
      data.dmsSent ??
      data.sent,
    ),
    replies: readCampaignNumber(data.replies),
    interested: readCampaignNumber(
      data.interested ??
      data.positiveReplies,
    ),
    meetings: readCampaignNumber(data.meetings),
    lastActive: formatCampaignRelativeTime(activityTimestamp),
    updatedAtMs: toMillis(activityTimestamp),
  };
}

type CampaignLeadProfile = RedditProfile & {
  campaignId: string;
  outreachStatus: string;
  status: string;
  lastReplyStatus: string;
  outreachSentAtMs: number;
  everContactedAtMs: number;
  zernioConversationId: string;
  zernioMessageId: string;
};


type CampaignChatMessage = {
  id: string;
  text: string;
  atMs: number;
  direction: "incoming" | "outgoing";
  source: string;
  campaignId: string;
  leadId: string;
};

type CampaignChatActivity = {
  chatId: string;
  username: string;
  avatarUrl?: string;
  campaignId: string;
  leadId: string;
  intent: string;
  messages: CampaignChatMessage[];
};

type CampaignOutreachCompletion = {
  loaded: boolean;
  total: number;
  sent: number;
  complete: boolean;
};

const CAMPAIGNS_SYNC_INTERVAL_MS = 30_000;

function mapCampaignChatMessage(
  id: string,
  data: DocumentData,
): CampaignChatMessage | null {
  const text =
    readString(
      data.message ||
        data.text ||
        data.body ||
        data.content,
    );

  const atMs =
    toMillis(
      data.sentAt ||
        data.createdAt ||
        data.timestamp ||
        data.createdTime ||
        data.updatedAt,
    );

  if (!text || !atMs) {
    return null;
  }

  const direction =
    readString(
      data.direction,
    ).toLowerCase();

  const outgoing =
    direction === "outgoing" ||
    direction === "sent" ||
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true;

  return {
    id,
    text,
    atMs,
    direction:
      outgoing
        ? "outgoing"
        : "incoming",
    source:
      readString(data.source),
    campaignId:
      readString(data.campaignId),
    leadId:
      readString(data.leadId),
  };
}

function incomingReplyLooksInterested(
  messages: CampaignChatMessage[],
) {
  const replyText = messages
    .filter((message) => message.direction === "incoming")
    .map((message) => message.text)
    .join("\n")
    .toLowerCase()
    .replace(/[’‘]/g, "'");

  if (!replyText) return false;

  // Explicit disqualification / rejection always wins over soft-positive text.
  const disqualifiedOrNegative = [
    /\bno thanks\b/,
    /\bnot interested\b/,
    /\bdon't need\b/,
    /\bdo not need\b/,
    /\bnot looking\b/,
    /\bstop messaging\b/,
    /\bleave me alone\b/,
    /\b(stopped|closed|shut down|ended)\b.{0,40}\b(business|store|company|brand)\b/,
    /\b(business|store|company|brand)\b.{0,40}\b(stopped|closed|shut down|ended)\b/,
    /\b(looking|trying)\b.{0,24}\b(job|work)\b/,
    /\b(debt|debts|bankrupt|bankruptcy)\b/,
  ].some((pattern) => pattern.test(replyText));

  if (disqualifiedOrNegative) return false;

  return [
    /\b(interested|sounds good|sure|definitely)\b/,
    /\b(yes|yeah|yep)\b/,
    /\bdepends\b/,
    /\btell me more\b/,
    /\bwhat kind of help\b/,
    /\bwhat are you proposing\b/,
    /\bwhat do you offer\b/,
    /\bhow (does|would) (it|this) work\b/,
    /\bhow can you help\b/,
    /\b(price|pricing|how much|cost|demo|meeting|book a call)\b/,
    /\b(i'd|i would) (like|try|be interested)\b/,
  ].some((pattern) => pattern.test(replyText));
}

function isCampaignLeadFinished(lead: CampaignLeadProfile) {
  /*
   * A campaign-local Lead is finished once first-contact outreach has
   * already happened or a lifecycle field is terminal.
   */
  if (
    lead.outreachSentAtMs > 0 ||
    lead.everContactedAtMs > 0 ||
    Boolean(lead.zernioConversationId) ||
    Boolean(lead.zernioMessageId)
  ) {
    return true;
  }

  const terminalStatuses = new Set([
    "sent",
    "replied",
    "interested",
    "meeting",
    "booked",
    "failed",
  ]);

  return [
    lead.outreachStatus,
    lead.status,
    lead.lastReplyStatus,
  ].some((status) => terminalStatuses.has(status));
}

function realCampaignOutcomeStatus(
  lead: CampaignLeadProfile,
  chat: CampaignChatActivity,
  replyMessages: CampaignChatMessage[],
) {
  const combined =
    [
      lead.outreachStatus,
      lead.status,
      lead.lastReplyStatus,
      chat.intent,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

  if (
    combined.includes("meeting") ||
    combined.includes("booked")
  ) {
    return "meeting";
  }

  // Check negative states before `interested` so `not_interested` cannot
  // accidentally count as a positive outcome.
  if (
    combined.includes("not_interested") ||
    combined.includes("not interested") ||
    combined.includes("disqualified") ||
    combined.includes("closed_business") ||
    combined.includes("business_closed")
  ) {
    return "replied";
  }

  if (
    combined.includes("interested") ||
    combined.includes("positive") ||
    combined.includes("qualified") ||
    combined.includes("pricing") ||
    combined.includes("demo") ||
    incomingReplyLooksInterested(replyMessages)
  ) {
    return "interested";
  }

  return "replied";
}

function mapCampaignLeadDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  campaignIdOverride = "",
): CampaignLeadProfile | null {
  const data = snapshot.data();

  const username = normalizeRedditUsername(
    readString(data.redditUsername) ||
    readString(data.username),
  );

  const campaignId =
    readString(campaignIdOverride) ||
    readString(data.campaignId);

  if (!username || !campaignId) {
    return null;
  }

  return {
    id: snapshot.id,
    username,
    avatarUrl:
      normalizeAvatarUrl(readString(data.avatarUrl)) ||
      extractStoredAvatarUrl(data),
    lastActivityAt:
      toMillis(data.lastFoundAt) ||
      toMillis(data.updatedAt) ||
      toMillis(data.createdAt),
    campaignId,
    outreachStatus:
      readString(data.outreachStatus).toLowerCase(),
    status:
      readString(data.status).toLowerCase(),
    lastReplyStatus:
      readString(
        data.lastReplyStatus ||
        data.replyStatus,
      ).toLowerCase(),
    outreachSentAtMs:
      toMillis(
        data.outreachSentAt ||
        data.sentAt ||
        data.lastOutreachAt,
      ),
    everContactedAtMs:
      toMillis(data.everContactedAt),
    zernioConversationId:
      readString(
        data.zernioConversationId ||
        data.conversationId,
      ),
    zernioMessageId:
      readString(
        data.zernioMessageId ||
        data.messageId,
      ),
  };
}

const css = `
:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --color-black:#000;
  --color-white:#fff;
  --spacing:.25rem;
  --container-3xl:48rem;
  --text-xs:.75rem;
  --text-sm:.875rem;
  --text-base:1rem;
  --text-lg:1.125rem;
  --text-xl:1.25rem;
  --text-2xl:1.5rem;
  --font-weight-normal:400;
  --font-weight-medium:500;
  --font-weight-semibold:600;
  --ease-out:cubic-bezier(0,0,.2,1);
  --ease-in-out:cubic-bezier(.4,0,.2,1);
  --default-font-family:"OpenRunde","Open Runde","Inter",sans-serif;
  --default-mono-font-family:SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;

  --background:#fff;
  --background-subtle:#fafafa;
  --bg-1:#fff;
  --bg-2:#f5f5f5;
  --bg-3:#f0f0f0;
  --bg-4:#e8e8e8;
  --fg-1:#b3b3b3;
  --fg-2:#999;
  --fg-3:#666;
  --fg-4:#181925;
  --bg-a1:#00000008;
  --bg-a2:#0000000d;
  --bg-a3:#00000014;
  --bg-a4:#0000001f;
  --fg-a1:#0000004d;
  --fg-a2:#0006;
  --fg-a3:#0009;
  --fg-a4:#181925e0;

  --gray-1:#f7f7f7;
  --gray-2:#e0e0e0;
  --gray-3:#ccc;
  --gray-4:#b3b3b3;

  --green-1:#effbf2;
  --green-2:#c2efcd;
  --green-3:#71da8b;
  --green-4:#33c758;
  --amber-1:#fff8eb;
  --amber-4:#ffa600;
  --purple-1:#f1f1fe;
  --purple-2:#dad9fc;
  --purple-3:#b5b3f9;
  --purple-4:#918df6;
  --sky-1:#ebf2ff;
  --sky-2:#bed5fe;
  --sky-4:#2c78fc;

  --shadow-1:0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-2:0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3:0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
}

*,
*::before,
*::after {
  box-sizing:border-box;
}

html,
body {
  margin:0;
  min-height:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  -webkit-font-smoothing:antialiased;
  -moz-osx-font-smoothing:grayscale;
}

button,input {
  font:inherit;
}

button {
  border:0;
}

a {
  color:inherit;
  text-decoration:none;
}

svg {
  display:block;
}

.v-page {
  min-height:100dvh;
  width:100%;
  background:var(--background);
  color:var(--fg-3);
  font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif);
  letter-spacing:-.02em;
}

.v-root {
  position:relative;
  display:flex;
  min-height:100dvh;
  flex-direction:column;
}

.v-container {
  width:100%;
  max-width:none;
  margin:0;
  padding-inline:28px;
}

/* Visitors header */
.v-header {
  position:fixed;
  z-index:50;
  top:0;
  left:0;
  right:0;
  display:flex;
  flex-direction:column;
}

.v-header-blur {
  position:absolute;
  left:0;
  right:0;
  top:0;
  bottom:-16px;
  pointer-events:none;
  background:color-mix(in srgb,var(--background) 1%,transparent);
  backdrop-filter:blur(16px);
  -webkit-backdrop-filter:blur(16px);
  mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
  -webkit-mask:linear-gradient(to top,rgba(0,0,0,0) 0%,rgba(0,0,0,1) 50%);
}

.v-header-inner {
  position:relative;
  display:flex;
  align-items:center;
  justify-content:space-between;
  padding-top:4px;
  padding-bottom:4px;
}

.v-header-left,
.v-header-right {
  display:flex;
  align-items:center;
  gap:12px;
}

.logo {
  width:32px;
  height:32px;
  color:var(--fg-4);
  flex-shrink:0;
}

.workspace-button {
  display:flex;
  height:32px;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:0 10px 0 4px;
  border-radius:999px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
  transition:all .15s var(--ease-out);
}

.workspace-button:hover {
  background:color-mix(in srgb,var(--bg-a2) 70%,transparent);
}

.workspace-favicon {
  width:24px;
  height:24px;
  border-radius:999px;
  background:var(--bg-2);
  box-shadow:0 0 0 1px rgba(0,0,0,.10);
  display:flex;
  align-items:center;
  justify-content:center;
}

.workspace-favicon-inner {
  width:16px;
  height:16px;
  border-radius:999px;
  background:#181925;
  color:#fff;
  display:flex;
  align-items:center;
  justify-content:center;
  font-size:8px;
  font-weight:600;
}

.avatar {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--bg-4);
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  cursor:pointer;
}

/* exact People-page spacing */
.page-body {
  display:flex;
  flex:1;
  flex-direction:column;
  gap:32px;
  width:100%;
  padding-top:54px;
  padding-bottom:120px;
}

.controls-wrap {
  width:100%;
  max-width:none;
  margin:0;
  padding:0 28px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.search-slot {
  width:100%;
}

.search-wrap {
  position:relative;
  width:100%;
  max-width:360px;
}

.search-icon {
  position:absolute;
  left:10px;
  top:50%;
  transform:translateY(-50%);
  color:var(--fg-2);
  pointer-events:none;
  z-index:5;
}

.search-input {
  width:100%;
  height:32px;
  padding:0 12px 0 32px;
  border-radius:8px;
  background:var(--bg-2);
  color:var(--fg-4);
  outline:2px solid transparent;
  font-size:14px;
  font-weight:500;
  transition:all .15s;
}

.search-input::placeholder {
  color:var(--fg-1);
}

.search-input:focus {
  outline-color:var(--purple-4);
  box-shadow:0 0 0 2px var(--purple-2);
}

.controls-right {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.segment {
  height:32px;
  position:relative;
  display:inline-flex;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--bg-a1);
  width:max-content;
}

.segment button {
  position:relative;
  z-index:10;
  height:30px;
  min-width:32px;
  padding:0 8px;
  border-radius:999px;
  background:transparent;
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  transition:color .15s,background .15s,box-shadow .15s;
}

.segment button:hover {
  color:var(--fg-4);
}

.segment button.active {
  color:var(--fg-4);
  background:var(--background);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
}

.icon-segment button {
  width:32px;
  padding:0;
  display:flex;
  align-items:center;
  justify-content:center;
}

.round-button {
  width:30px;
  height:30px;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  cursor:pointer;
  transition:all .15s;
}

.round-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}



/* Visitors performance-page top */
.performance-controls-wrap {
  width:100%;
  max-width:none;
  margin:0;
  padding:0 28px;
}

.performance-controls-row {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
}

.performance-controls-right {
  display:flex;
  align-items:center;
  gap:12px;
}

.performance-period-dropdown {
  position:relative;
}

.period-menu {
  position:absolute;
  z-index:80;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:periodMenuIn .15s ease both;
}

.period-menu-group {
  padding:5px;
}

.period-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.period-menu-item {
  position:relative;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
  border-radius:6px;
  padding:6px 8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s ease;
}

.period-menu-item:hover,
.period-menu-item:focus-visible {
  background:var(--bg-a1);
}

.period-menu-item-inner {
  position:relative;
  z-index:1;
  display:flex;
  width:100%;
  align-items:center;
  justify-content:space-between;
  gap:8px;
}

.period-selected-dot {
  width:8px;
  height:8px;
  flex-shrink:0;
  border-radius:999px;
  background:var(--purple-4);
}


.performance-filter-dropdown {
  position:relative;
}

.filter-menu {
  position:absolute;
  z-index:80;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:periodMenuIn .15s ease both;
}

.filter-menu-group {
  padding:5px;
}

.filter-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.filter-menu-item {
  position:relative;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
  border-radius:6px;
  padding:6px 8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s ease;
}

.filter-menu-item:hover,
.filter-menu-item:focus-visible {
  background:var(--bg-a1);
}

.filter-menu-item-inner {
  position:relative;
  z-index:1;
  display:flex;
  width:100%;
  align-items:center;
  gap:8px;
}

.filter-menu-item-label {
  flex:1;
  display:flex;
  align-items:center;
  gap:8px;
}

.filter-menu-icon {
  width:16px;
  height:16px;
  flex-shrink:0;
  color:var(--fg-2);
}

.filter-submenu {
  position:absolute;
  z-index:90;
  top:0;
  right:calc(100% + 8px);
  width:180px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  box-shadow:var(--shadow-3);
  animation:periodMenuIn .15s ease both;
}

.filter-submenu-group {
  padding:5px;
}

.filter-submenu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.filter-selected-dot {
  width:8px;
  height:8px;
  flex-shrink:0;
  border-radius:999px;
  background:var(--purple-4);
}

@keyframes periodMenuIn {
  from {
    opacity:0;
    transform:translateY(-8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.pill-button {
  height:32px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:8px;
  padding:0 10px;
  border-radius:999px;
  background:var(--background);
  color:var(--fg-4);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  font-size:14px;
  font-weight:500;
  white-space:nowrap;
  cursor:pointer;
  transition:all .15s var(--ease-out);
}

.pill-button:hover {
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

.performance-summary-wrap {
  width:100%;
  max-width:none;
  margin:0;
  padding:0 28px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.performance-summary {
  width:100%;
  display:flex;
  flex-direction:row;
  gap:24px;
  padding:32px 0;
}

.performance-summary-left,
.performance-summary-right {
  flex:1;
  min-width:0;
}

.performance-summary-left {
  display:flex;
  flex-direction:column;
  align-items:flex-start;
  gap:16px;
}

.performance-score-ring {
  position:relative;
  width:80px;
  height:80px;
  display:flex;
  align-items:center;
  justify-content:center;
}

.performance-score-ring svg {
  width:80px;
  height:80px;
}

.performance-score-number {
  position:absolute;
  inset:0;
  display:flex;
  align-items:center;
  justify-content:center;
  pointer-events:none;
  color:var(--fg-4);
  font-size:24px;
  line-height:32px;
  font-weight:500;
}

.performance-copy-group {
  display:flex;
  flex-direction:column;
  gap:8px;
}

.performance-title {
  margin:0;
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.performance-copy {
  max-width:288px;
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.performance-legend {
  display:flex;
  align-items:center;
  gap:16px;
  color:var(--fg-4);
  font-size:14px;
}

.performance-legend-item {
  display:flex;
  align-items:center;
  gap:6px;
  font-weight:500;
}

.performance-legend-dot {
  width:8px;
  height:8px;
  border-radius:999px;
}

.performance-summary-right {
  display:flex;
  flex-direction:column;
  gap:24px;
}

.performance-summary-right > p {
  margin:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
}

.performance-markers {
  flex:1;
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  align-content:start;
  row-gap:16px;
  column-gap:32px;
  flex-shrink:0;
}

.performance-marker {
  display:flex;
  flex-shrink:0;
  flex-direction:column;
  gap:2px;
}

.performance-marker-label {
  width:max-content;
  color:var(--fg-3);
  font-size:14px;
  font-weight:500;
  text-decoration:underline dotted;
  text-underline-offset:2px;
}

.performance-marker-value {
  display:flex;
  align-items:center;
  gap:4px;
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
}

.performance-marker-dot {
  width:8px;
  height:8px;
  border-radius:999px;
  background:var(--green-4);
}

/* List controls live below the chart, like a separate People-style section */
.list-controls-wrap {
  width:100%;
  max-width:none;
  margin:0;
  padding:0 28px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

/* Visitors performance-style full-width chart */
.chart-shell {
  width:calc(100% - 24px);
  height:400px;
  position:relative;
  margin-top:8px;
  margin-right:0;
  margin-bottom:8px;
  margin-left:24px;
  overflow:hidden;
}

.chart-shell svg {
  width:100%;
  height:100%;
  display:block;
  overflow:visible;
}

.chart-fade-left,
.chart-fade-right {
  width:32px;
  position:absolute;
  top:0;
  bottom:0;
  pointer-events:none;
  background:color-mix(in srgb,var(--background) 1%,transparent);
  backdrop-filter:blur(24px);
  -webkit-backdrop-filter:blur(24px);
}

.chart-fade-left {
  left:0;
  mask:linear-gradient(to right,#000 0%,transparent 100%);
  -webkit-mask:linear-gradient(to right,#000 0%,transparent 100%);
}

.chart-fade-right {
  right:0;
  mask:linear-gradient(to left,#000 0%,transparent 100%);
  -webkit-mask:linear-gradient(to left,#000 0%,transparent 100%);
}

/* exact Visitors full-width list pattern */
.list-stack {
  display:flex;
  flex-direction:column;
  gap:32px;
}

.list-section {
  display:flex;
  flex-direction:column;
}

.section-heading {
  border:0;
  display:flex;
  flex-direction:column;
  align-items:center;
  margin-bottom:0;
}

.section-heading-inner {
  width:100%;
  max-width:none;
  margin:0;
  padding:8px 28px;
  color:var(--fg-2);
  font-size:14px;
  font-weight:500;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  box-shadow:inset 0 -1px 0 var(--bg-a1);
}

.campaign-row {
  position:relative;
  width:100%;
  height:40px;
  display:flex;
  align-items:center;
  justify-content:center;
  cursor:pointer;
  outline:none;
}

.campaign-row:hover {
  background:transparent;
}

.campaign-row:hover .campaign-row-inner,
.campaign-row:focus-visible .campaign-row-inner {
  background:var(--bg-a1);
}

.campaign-row-inner {
  position:relative;
  z-index:10;
  width:100%;
  height:100%;
  max-width:none;
  margin:0;
  padding:0 28px;
  display:flex;
  align-items:center;
  justify-content:center;
  gap:16px;
  overflow:hidden;
}

.campaign-menu-wrap {
  position:relative;
  flex-shrink:0;
}

.campaign-menu-button {
  width:24px;
  height:24px;
  padding:0;
  border-radius:6px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:background .12s var(--ease-out),color .12s var(--ease-out);
}

.campaign-menu-button:hover,
.campaign-menu-button[aria-expanded="true"] {
  background:var(--bg-a1);
  color:var(--fg-4);
}

.campaign-action-menu {
  position:fixed;
  z-index:9999;
  width:256px;
  min-width:128px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  transform-origin:top right;
  animation:campaignMenuIn .15s var(--ease-out);
}

@keyframes campaignMenuIn {
  from {
    opacity:0;
    transform:translateY(-8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.campaign-action-menu.open-above {
  transform-origin:bottom right;
  animation-name:campaignMenuInAbove;
}

@keyframes campaignMenuInAbove {
  from {
    opacity:0;
    transform:translateY(8px) scale(.95);
  }
  to {
    opacity:1;
    transform:translateY(0) scale(1);
  }
}

.campaign-action-menu-group {
  padding:5px;
}

.campaign-action-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.campaign-action-menu-item {
  position:relative;
  width:100%;
  min-height:32px;
  padding:6px 8px;
  border-radius:6px;
  display:flex;
  align-items:center;
  gap:8px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:default;
  user-select:none;
  outline:none;
  transition:background-color .12s var(--ease-out);
}

.campaign-action-menu-item:hover,
.campaign-action-menu-item:focus-visible {
  background:var(--bg-a1);
}

.campaign-action-menu-item.danger {
  color:#d92d20;
}

.campaign-action-menu-item:disabled {
  opacity:.5;
  cursor:not-allowed;
}

.campaign-action-menu-separator {
  height:1px;
  margin:4px 0;
  background:var(--bg-a1);
}

.campaign-primary {
  display:flex;
  flex:1;
  align-items:center;
  gap:8px;
  overflow:hidden;
}

.campaign-icon-wrap {
  width:42px;
  height:22px;
  display:flex;
  align-items:center;
  flex-shrink:0;
  position:relative;
}

.reddit-profile-avatar {
  width:22px;
  height:22px;
  border-radius:999px;
  position:absolute;
  top:0;
  object-fit:cover;
  background:var(--bg-3);
  border:2px solid var(--background);
  box-shadow:0 0 0 1px rgba(24,25,37,.06);
}

.reddit-profile-avatar:nth-child(1) { left:0; z-index:3; }
.reddit-profile-avatar:nth-child(2) { left:10px; z-index:2; }
.reddit-profile-avatar:nth-child(3) { left:20px; z-index:1; }

.campaign-name-wrap {
  flex:1;
  display:flex;
  align-items:center;
  gap:4px;
  overflow:hidden;
  flex-shrink:0;
}

.campaign-name {
  color:var(--fg-4);
  font-size:14px;
  font-weight:500;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.campaign-row:hover .campaign-name {
  text-decoration:none;
}

.campaign-status-col {
  display:flex;
  flex:1;
  align-items:center;
  position:relative;
}

.status-pill {
  max-width:100%;
  height:24px;
  display:inline-flex;
  align-items:center;
  gap:4px;
  padding:0 10px 0 6px;
  border-radius:999px;
  background:var(--background);
  border:1px solid rgba(24,25,37,.10);
  background-clip:padding-box;
  color:var(--fg-2);
  font-size:12px;
  white-space:nowrap;
}

.status-pill.active,
.status-pill.completed {
  color:var(--fg-4);
}

.status-dot {
  width:8px;
  height:8px;
  border-radius:999px;
}

.status-dot.active {
  background:var(--green-4);
}

.status-dot.paused {
  background:var(--amber-4);
}

.status-dot.completed {
  background:var(--green-4);
}

.status-pill.draft {
  color:var(--fg-3);
}

.status-pill.scheduled,
.status-pill.published {
  color:var(--fg-4);
}

.status-pill.failed {
  color:#d92d20;
  border-color:rgba(217,45,32,.16);
}

.status-dot.draft {
  background:var(--fg-1);
}

.status-dot.scheduled {
  background:var(--purple-4);
}

.status-dot.published {
  background:var(--green-4);
}

.status-dot.failed {
  background:#d92d20;
}

.post-platform-icon {
  width:22px;
  height:22px;
  flex-shrink:0;
  display:flex;
  align-items:center;
  justify-content:center;
  color:var(--fg-2);
}

.post-platform-icon svg {
  width:15px;
  height:15px;
  stroke-width:1.5;
}

.post-community {
  width:112px;
  flex-shrink:0;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  color:var(--fg-2);
  font-size:13px;
  font-weight:500;
}

.post-type {
  width:92px;
  flex-shrink:0;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  color:var(--fg-2);
  font-size:13px;
  font-weight:500;
}

.post-time {
  width:126px;
  flex-shrink:0;
  text-align:right;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  color:var(--fg-2);
  font-size:13px;
}

.campaign-leads {
  width:80px;
  flex-shrink:0;
  color:var(--fg-2);
  font-size:13px;
  font-weight:500;
}

.campaign-time {
  width:32px;
  flex-shrink:0;
  text-align:right;
  color:var(--fg-2);
  font-size:13px;
}

.empty-state {
  width:100%;
  max-width:none;
  margin:0;
  padding:40px 28px;
  color:var(--fg-2);
  font-size:14px;
  text-align:center;
}

/* bottom nav */
.bottom-wrap {
  position:fixed;
  z-index:50;
  bottom:0;
  left:50%;
  transform:translateX(-50%);
  padding:0 20px 16px;
  max-width:100%;
}

.bottom-shell {
  width:254px;
  height:42px;
  min-height:42px;
  overflow:hidden;
  border-radius:20px;
  background:#14141f;
  box-shadow:var(--shadow-3);
  backdrop-filter:blur(12px);
  -webkit-backdrop-filter:blur(12px);
}

.bottom-nav {
  height:42px;
  padding:4px;
  display:flex;
  justify-content:center;
  align-items:center;
  gap:4px;
}

.nav-item {
  position:relative;
  min-width:36px;
  min-height:36px;
  padding:0 8px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:#9192a1;
}

.nav-item.active {
  color:#eaeaeb;
}

.nav-item.live {
  color:#9580ff;
}

.nav-pill {
  position:absolute;
  inset:0;
  border-radius:999px;
  background:#333447;
}

.nav-content {
  position:relative;
  z-index:1;
  display:flex;
  align-items:center;
  gap:4px;
}

@media (max-width:767px) {
  .v-container,
  .controls-wrap,
  .performance-controls-wrap,
  .performance-summary-wrap,
  .list-controls-wrap {
    padding-left:16px;
    padding-right:16px;
  }

  .section-heading-inner,
  .campaign-row-inner,
  .empty-state {
    padding-left:16px;
    padding-right:16px;
  }

  .performance-summary {
    flex-direction:column;
  }

  .performance-markers {
    grid-template-columns:repeat(2,minmax(0,1fr));
  }

  .chart-shell {
    height:320px;
  }

  .controls-row {
    flex-direction:column;
    align-items:stretch;
  }

  .search-wrap {
    max-width:none;
  }

  .controls-right {
    justify-content:space-between;
  }

  .campaign-status-col {
    display:none;
  }

  .campaign-leads {
    width:64px;
  }
}

/* Post Outreach dashboard: full-width Supabase-style layout */
.post-dashboard {
  width:100%;
  max-width:none;
  margin:0;
  padding:34px 28px 0;
  display:flex;
  flex-direction:column;
  gap:34px;
}

.post-dashboard-header {
  width:100%;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
  padding:0;
}

.post-dashboard-header h1 {
  margin:0;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.post-dashboard-header p {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
}

.post-create-button {
  height:32px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  flex:0 0 auto;
  padding:0 11px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:var(--fg-4);
  font-size:12px;
  line-height:18px;
  font-weight:500;
  cursor:pointer;
  box-shadow:0 1px 1px rgba(0,0,0,.02);
  transition:
    background-color .12s ease,
    border-color .12s ease,
    box-shadow .12s ease;
}

.post-create-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
  box-shadow:0 1px 2px rgba(0,0,0,.04);
}

.post-create-button span {
  margin-top:-1px;
  font-size:17px;
  line-height:1;
  font-weight:400;
}

.post-dashboard-section {
  width:100%;
}

.post-summary-row {
  width:100%;
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.post-summary-copy {
  display:flex;
  align-items:center;
  gap:26px;
  color:var(--fg-3);
  font-size:16px;
  line-height:22px;
}

.post-summary-copy strong {
  color:var(--fg-4);
  font-weight:500;
}

.post-summary-actions {
  display:flex;
  align-items:center;
  gap:12px;
}

.post-live-status {
  display:inline-flex;
  align-items:center;
  gap:7px;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  white-space:nowrap;
}


.post-live-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--gray-3);
}

.post-live-dot.live {
  background:var(--green-4);
}

/* Visitors.now-style run / stop switch */
.acquisition-switch {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--bg-a1);
  width:max-content;
}

.acquisition-switch-button {
  position:relative;
  z-index:2;
  width:32px;
  height:30px;
  padding:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:color .15s;
}

.acquisition-switch-button:hover,
.acquisition-switch-button.active {
  color:var(--fg-4);
}

.acquisition-switch-button:disabled {
  cursor:not-allowed;
  opacity:.45;
}

.acquisition-switch-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:var(--background);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.04);
  transition:right .2s ease;
}

.acquisition-switch-pill.run { right:35px; }
.acquisition-switch-pill.stop { right:1px; }

.post-section-heading-row {
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.post-section-heading-row h2 {
  margin:0;
  color:var(--fg-4);
  font-size:19px;
  line-height:28px;
  font-weight:500;
  letter-spacing:-.025em;
}

.post-period-select {
  position:relative;
  flex:0 0 auto;
}

.post-period-select > button {
  height:32px;
  display:flex;
  align-items:center;
  gap:7px;
  padding:0 10px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  font-weight:500;
  cursor:pointer;
}

.post-period-select > button:hover {
  background:#fafafa;
}

.post-period-menu {
  position:absolute;
  z-index:500;
  top:calc(100% + 6px);
  right:0;
  width:170px;
  padding:5px;
  border:1px solid rgba(24,25,37,.09);
  border-radius:10px;
  background:#fff;
  box-shadow:0 10px 28px rgba(0,0,0,.10);
}

.post-period-menu button {
  width:100%;
  min-height:32px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  padding:0 8px;
  border-radius:6px;
  background:transparent;
  color:var(--fg-4);
  font-size:12px;
  text-align:left;
  cursor:pointer;
}

.post-period-menu button:hover {
  background:var(--bg-a1);
}

.post-period-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--purple-4);
}

.post-metric-scroll {
  width:100%;
  overflow-x:auto;
  overscroll-behavior-x:contain;
  scrollbar-width:none;
  -ms-overflow-style:none;
}

.post-metric-scroll::-webkit-scrollbar {
  display:none;
}

.post-metric-grid {
  min-width:max-content;
  width:100%;
  display:flex;
  align-items:stretch;
  gap:0;
}

.post-metric-card {
  width:max(260px,20vw);
  min-width:260px;
  height:228px;
  flex:1 0 260px;
  display:flex;
  flex-direction:column;
  padding:16px 14px 12px;
  border:1px solid rgba(24,25,37,.105);
  border-right:0;
  border-radius:0;
  background:#fff;
  box-shadow:none;
}

.post-metric-card:first-child {
  border-radius:8px 0 0 8px;
}

.post-metric-card:last-child {
  border-right:1px solid rgba(24,25,37,.105);
  border-radius:0 8px 8px 0;
}

.post-metric-card-header {
  display:block;
}

.post-metric-label {
  color:var(--fg-3);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.11em;
  text-transform:uppercase;
}

.post-metric-value {
  margin-top:4px;
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.post-metric-meta {
  display:none;
}

.post-metric-chart {
  position:relative;
  min-height:0;
  flex:1;
  margin-top:12px;
  overflow:hidden;
  display:flex;
  align-items:flex-end;
}

.post-metric-chart-grid {
  display:none;
}

.post-metric-bars {
  position:absolute;
  inset:0 0 21px;
  display:flex;
  align-items:flex-end;
  gap:4px;
  padding:22px 12px 0;
}

.post-metric-bar-hitbox {
  position:relative;
  height:100%;
  min-width:10px;
  flex:1 1 10px;
  max-width:22px;
  display:flex;
  align-items:flex-end;
  justify-content:center;
  padding:0;
  border:0;
  border-radius:3px 3px 0 0;
  background:transparent;
  cursor:crosshair;
  outline:none;
}

.post-metric-bar-hitbox::before {
  content:"";
  position:absolute;
  inset:0 -2px 0;
  border-radius:3px;
  background:transparent;
  transition:background .12s ease;
}

.post-metric-bar-hitbox:hover::before,
.post-metric-bar-hitbox:focus-visible::before {
  background:rgba(24,25,37,.035);
}

.post-metric-bar {
  position:relative;
  z-index:1;
  width:100%;
  min-height:2px;
  border-radius:1px 1px 0 0;
  background:#45cf93;
  opacity:1;
  transition:
    height .16s ease,
    filter .12s ease;
  pointer-events:none;
}

.post-metric-bar-hitbox:hover .post-metric-bar,
.post-metric-bar-hitbox:focus-visible .post-metric-bar,
.post-metric-bar.active {
  filter:saturate(1.18) brightness(.93);
  transform:none;
}

.post-metric-bar.empty {
  height:2px !important;
  min-height:2px;
  background:#dff7ec;
  opacity:1;
}

.post-metric-tooltip {
  position:absolute;
  z-index:25;
  top:4px;
  transform:translateX(-50%);
  min-width:118px;
  max-width:176px;
  padding:8px 9px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:7px;
  background:rgba(255,255,255,.97);
  box-shadow:0 8px 24px rgba(0,0,0,.08);
  pointer-events:none;
}

.post-metric-tooltip-time {
  color:var(--fg-2);
  font-size:10px;
  line-height:14px;
  white-space:nowrap;
}

.post-metric-tooltip-row {
  margin-top:5px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  color:var(--fg-4);
  font-size:11px;
  line-height:15px;
  font-weight:500;
}

.post-metric-tooltip-key {
  display:inline-flex;
  align-items:center;
  gap:6px;
}

.post-metric-tooltip-dot {
  width:8px;
  height:8px;
  border-radius:2px;
  background:#45cf93;
}

.post-metric-empty {
  position:absolute;
  inset:0 0 21px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:var(--fg-1);
  font-size:11px;
  line-height:16px;
  pointer-events:none;
}

.post-metric-axis {
  position:absolute;
  left:0;
  right:0;
  bottom:0;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  padding-top:8px;
  color:var(--fg-1);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:13px;
}

@media (max-width:720px) {
  .post-dashboard {
    padding-left:16px;
    padding-right:16px;
  }

  .post-dashboard-header {
    flex-direction:column;
  }

  .post-summary-row {
    align-items:flex-start;
    flex-direction:column;
  }

  .post-summary-copy {
    flex-direction:column;
    align-items:flex-start;
    gap:4px;
  }

  .post-summary-actions {
    width:100%;
    justify-content:space-between;
  }
}

.post-best-card {
  min-height:260px;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:9px;
  background:#fff;
}

.post-best-empty {
  min-height:260px;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  gap:6px;
  color:var(--fg-2);
  text-align:center;
}

.post-best-empty-icon {
  width:32px;
  height:32px;
  display:flex;
  align-items:center;
  justify-content:center;
  margin-bottom:5px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:8px;
  color:var(--fg-2);
}

.post-best-empty strong {
  color:var(--fg-4);
  font-size:13px;
  font-weight:500;
}

.post-best-empty span {
  max-width:390px;
  font-size:12px;
  line-height:1.5;
}

.post-best-list {
  width:100%;
}

.post-best-head,
.post-best-row {
  display:grid;
  grid-template-columns:minmax(0,2fr) minmax(130px,.75fr) 84px 88px 98px;
  align-items:center;
  column-gap:18px;
  min-height:48px;
  padding:0 18px;
}

.post-best-head {
  color:var(--fg-2);
  font-size:11px;
  font-weight:500;
  border-bottom:1px solid var(--bg-a1);
}

.post-best-row {
  width:100%;
  border-bottom:1px solid var(--bg-a1);
  background:#fff;
  color:var(--fg-3);
  font-size:12px;
  text-align:left;
  cursor:pointer;
}

.post-best-row:last-child {
  border-bottom:0;
}

.post-best-row:hover {
  background:#fafafa;
}

.post-best-title {
  min-width:0;
  display:flex;
  align-items:center;
  gap:10px;
  overflow:hidden;
  color:var(--fg-4);
  text-overflow:ellipsis;
  white-space:nowrap;
}

.post-best-title b {
  width:20px;
  height:20px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  flex:0 0 20px;
  border-radius:5px;
  background:var(--bg-2);
  color:var(--fg-2);
  font-size:10px;
  font-weight:500;
}

.post-posts-section {
  width:100%;
  max-width:none;
  margin:0;
  padding:0 28px 100px;
}

.post-posts-toolbar {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:12px;
}

.post-posts-title {
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
  letter-spacing:-.02em;
}

.post-posts-count {
  color:var(--fg-2);
  font-size:12px;
  line-height:18px;
  white-space:nowrap;
}

.post-posts-tools {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  margin-bottom:18px;
}

.post-posts-tools .search-wrap {
  width:100%;
  max-width:288px;
}

.post-posts-tools .search-input {
  width:100%;
  height:32px;
  max-width:none;
  padding:0 12px 0 32px;
  border:0;
  border-radius:8px;
  outline:2px solid transparent;
  background:var(--bg-2);
  color:var(--fg-4);
  box-shadow:none;
  font-size:14px;
  line-height:20px;
  font-weight:500;
  transition:all .15s ease;
}

.post-posts-tools .search-input::placeholder {
  color:var(--fg-1);
}

.post-posts-tools .search-input:focus {
  outline-color:var(--purple-4);
  box-shadow:0 0 0 2px var(--purple-2);
}

.post-posts-controls {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
}

.post-status-segment {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:var(--bg-a1);
  width:max-content;
}

.post-status-button {
  position:relative;
  z-index:2;
  width:32px;
  height:30px;
  padding:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:color .15s ease;
}

.post-status-button:hover,
.post-status-button.active {
  color:var(--fg-4);
}

.post-status-button svg {
  width:15px;
  height:15px;
  stroke-width:1.55;
}

.post-status-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:var(--background);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.04);
  transition:left .2s ease;
}

.post-status-three .post-status-pill.pos-0 { left:1px; }
.post-status-three .post-status-pill.pos-1 { left:35px; }
.post-status-three .post-status-pill.pos-2 { left:69px; }

.post-status-two .post-status-pill.pos-0 { left:1px; }
.post-status-two .post-status-pill.pos-1 { left:35px; }

.post-filter-wrap {
  position:relative;
}

.post-filter-button {
  width:30px;
  height:30px;
  padding:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:0px 1px 1px rgba(0,0,0,.08),0px 0px 0px 1px rgba(0,0,0,.05);
  cursor:pointer;
  transition:all .15s ease;
}

.post-filter-button:hover,
.post-filter-button.active {
  color:var(--fg-4);
  box-shadow:0px 1px 1px rgba(0,0,0,.12),0px 0px 0px 1px rgba(0,0,0,.10);
}

.post-filter-menu {
  position:absolute;
  z-index:100;
  top:calc(100% + 8px);
  right:0;
  width:180px;
  overflow:hidden;
  border-radius:12px;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:var(--shadow-3);
  animation:periodMenuIn .15s ease both;
}

.post-filter-menu-group {
  padding:5px;
}

.post-filter-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.post-filter-menu-item {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:8px;
  padding:6px 8px;
  border-radius:6px;
  background:transparent;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
  text-align:left;
  cursor:pointer;
}

.post-filter-menu-item:hover {
  background:var(--bg-a1);
}

.post-filter-selected-dot {
  width:8px;
  height:8px;
  flex:0 0 auto;
  border-radius:999px;
  background:var(--purple-4);
}

@media (max-width:720px) {
  .post-posts-tools {
    align-items:stretch;
    flex-direction:column;
  }

  .post-posts-tools .search-wrap {
    max-width:none;
  }

  .post-posts-controls {
    width:100%;
    justify-content:flex-start;
    gap:10px;
    overflow-x:auto;
    padding-bottom:2px;
  }
}

.post-table {
  width:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.post-table-head,
.post-table-row {
  width:100%;
  display:grid;
  grid-template-columns:minmax(0,2.25fr) minmax(115px,.72fr) minmax(110px,.68fr) 78px 84px 128px 32px;
  align-items:center;
  column-gap:16px;
  padding:0 14px;
}

.post-table-head {
  min-height:38px;
  border-bottom:0;
  background:#fafafa;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.post-table-head > :nth-last-child(2),
.post-table-head > :last-child {
  text-align:right;
}

.post-table-row {
  min-height:46px;
  border-bottom:0;
  background:#fff;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  text-align:left;
  cursor:pointer;
  outline:none;
  transition:background-color .12s ease;
}

.post-table-row:hover,
.post-table-row:focus-visible {
  background:#fafafa;
  outline:none;
}

.post-table-primary {
  min-width:0;
  display:flex;
  align-items:center;
  gap:9px;
}

.post-platform-icon {
  width:22px;
  height:22px;
  flex-shrink:0;
  display:flex;
  align-items:center;
  justify-content:center;
  border-radius:5px;
  background:var(--bg-a1);
  color:var(--fg-2);
}

.post-platform-icon svg {
  width:14px;
  height:14px;
  stroke-width:1.5;
}

.post-table-title {
  overflow:hidden;
  color:var(--fg-4);
  font-size:13px;
  line-height:18px;
  font-weight:500;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.post-table-community,
.post-table-time {
  overflow:hidden;
  color:var(--fg-2);
  text-overflow:ellipsis;
  white-space:nowrap;
}

.post-table-community {
  font-size:12px;
  line-height:18px;
}

.post-table-number {
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
}

.post-table-time {
  text-align:right;
  font-family:var(--font-mono);
  font-size:10px;
  line-height:16px;
}

.post-table .status-pill {
  height:24px;
  gap:5px;
  padding:0 8px 0 5px;
  border-radius:6px;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
}

.post-table .status-dot {
  width:7px;
  height:7px;
}

.post-table-actions {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  min-width:0;
}

.post-table-menu-button {
  width:26px;
  height:26px;
  padding:0;
  border-radius:6px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:var(--fg-2);
  cursor:pointer;
  transition:
    background-color .12s ease,
    color .12s ease;
}

.post-table-menu-button:hover,
.post-table-menu-button[aria-expanded="true"] {
  background:var(--bg-a1);
  color:var(--fg-4);
}

.post-table-empty {
  padding:44px 20px;
  color:var(--fg-2);
  text-align:center;
  font-size:13px;
  line-height:20px;
}

@media (max-width:1120px) {
  .post-dashboard,
  .post-posts-section {
    padding-left:22px;
    padding-right:22px;
  }

  .post-posts-tools {
    align-items:flex-start;
    flex-wrap:wrap;
  }

  .post-table-head,
  .post-table-row {
    grid-template-columns:minmax(0,1.8fr) 120px 110px 96px 32px;
  }

  .post-table-head > :nth-child(4),
  .post-table-row > :nth-child(4),
  .post-table-head > :nth-child(5),
  .post-table-row > :nth-child(5) {
    display:none;
  }
}

@media (max-width:720px) {
  .post-dashboard,
  .post-posts-section {
    padding-left:16px;
    padding-right:16px;
  }

  .post-dashboard {
    gap:34px;
  }

  .post-dashboard-header {
    flex-direction:column;
  }

  .post-section-heading-row {
    align-items:flex-start;
    flex-direction:column;
  }

  .post-posts-tools {
    align-items:stretch;
    flex-direction:column;
  }

  .post-posts-tools,
  .post-posts-tools .search-wrap {
    width:100%;
    max-width:none;
  }

  .post-posts-tools .segment {
    max-width:100%;
    overflow-x:auto;
  }
}

`;

const Chevron = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color:"var(--fg-2)", marginLeft:-2 }}>
    <path d="M4 9.5L8 13.5L12 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M4 6.5L8 2.5L12 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" fill="none">
    <path d="M16 3C27 3 31 10 31 16C31 22 27 29 16 29C5 29 1 22 1 16C1 10 5 3 16 3ZM15 9C11.134 9 8 12.134 8 16C8 19.866 11.134 23 15 23H17C20.866 23 24 19.866 24 16C24 12.134 20.866 9 17 9H15Z" fill="currentColor" />
  </svg>
);



const SearchIcon = () => (
  <svg width="14" height="14" fill="none" viewBox="0 0 16 16">
    <path d="M15 15L11.5013 11.5013M11.5013 11.5013C12.6145 10.3881 13.303 8.85018 13.303 7.15152C13.303 3.75413 10.5489 1 7.15152 1C3.75413 1 1 3.75413 1 7.15152C1 10.5489 3.75413 13.303 7.15152 13.303C8.85018 13.303 10.3881 12.6145 11.5013 11.5013Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const FilterIcon = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M1 3H15M3 8H13M5 13H11" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);





function RedditProfileImage({
  profile,
  className,
}: {
  profile: RedditProfile;
  className: string;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [profile.avatarUrl]);

  const src =
    profile.avatarUrl && !imageFailed
      ? profile.avatarUrl
      : getRedditFallbackAvatar(profile.username || "reddit");

  return (
    <img
      src={src}
      alt={`u/${profile.username} avatar`}
      title={`u/${profile.username}`}
      className={className}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      onError={() => setImageFailed(true)}
    />
  );
}

function CampaignRedditProfiles({
  profiles,
}: {
  profiles: RedditProfile[];
}) {
  const visible = profiles.slice(0, 3);

  return (
    <div
      className="campaign-icon-wrap"
      aria-label={`${visible.length} Reddit profiles`}
    >
      {visible.map((profile) => (
        <RedditProfileImage
          key={profile.id}
          profile={profile}
          className="reddit-profile-avatar"
        />
      ))}
    </div>
  );
}



const DashboardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M15 14H1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M15 10C10.5 10 12.5313 2 8 2C3.5 2 5.5 10 1 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const PeopleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 15c3.866 0 7-3.134 7-7S11.866 1 8 1 1 4.134 1 8s3.134 7 7 7Z" stroke="currentColor" strokeWidth="1.5" />
    <path d="M5.29 9.4c.31 1.21 1.41 2.1 2.71 2.1s2.4-.89 2.71-2.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    <circle cx="5.55" cy="6.25" r="1.05" fill="currentColor" />
    <circle cx="10.45" cy="6.25" r="1.05" fill="currentColor" />
  </svg>
);

const PerformanceIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M10.2703 6.48649L8.19668 10.4609M14.0541 10.8378H1.94595M12.9497 3.05026C10.2161.316581 5.78393.316581 3.05026 3.05026.316581 5.78391.316581 10.2161 3.05026 12.9497 5.78391 15.6834 10.2161 15.6834 12.9497 12.9497 15.6834 10.2161 15.6834 5.78393 12.9497 3.05026Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const FunnelIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M1 15s1.5-2 3-2h4s2.5-2.5 4-2.5H15M4 13V3H8V13M4 3C2.5 3 1 1 1 1M8 3s2.5 2.5 4 2.5H15M12 5.5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SettingsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 1c.437 0 .846.219 1.088.582l.432.648c.349.524.986.777 1.599.635l.533-.123c.45-.104.921.031 1.248.358.327.327.462.798.358 1.248l-.123.533c-.142.613.111 1.25.635 1.599l.648.432C14.781 7.154 15 7.563 15 8c0 .437-.219.846-.582 1.088l-.648.432c-.524.349-.777.986-.635 1.599l.123.533c.104.45-.031.921-.358 1.248-.327.327-.798.462-1.248.358l-.533-.123c-.613-.142-1.25.111-1.599.635l-.432.648C8.846 14.781 8.437 15 8 15c-.437 0-.846-.219-1.088-.582l-.432-.648c-.349-.524-.986-.777-1.599-.635l-.533.123c-.45.104-.921-.031-1.248-.358-.327-.327-.462-.798-.358-1.248l.123-.533c.142-.613-.111-1.25-.635-1.599l-.648-.432C1.219 8.846 1 8.437 1 8c0-.437.219-.846.582-1.088l.648-.432c.524-.349.777-.986.635-1.599l-.123-.533c-.104-.45.031-.921.358-1.248.327-.327.798-.462 1.248-.358l.533.123c.613.142 1.25-.111 1.599-.635l.432-.648C7.154 1.219 7.563 1 8 1Z" stroke="currentColor" strokeWidth="1.5" />
    <circle cx="8" cy="8" r="2.081" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

const GlobeIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M8 15c3.866 0 7-3.134 7-7s-3.134-7-7-7M8 15c-3.866 0-7-3.134-7-7s3.134-7 7-7M8 15c-1.776 0-3.216-3.134-3.216-7S6.224 1 8 1M8 15c1.776 0 3.216-3.134 3.216-7S9.776 1 8 1M14.811 8H1.189" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);



type CampaignPeriod =
  | "24 hours"
  | "7 days"
  | "30 days"
  | "6 months"
  | "12 months";

const CAMPAIGN_PERIODS: CampaignPeriod[] = [
  "24 hours",
  "7 days",
  "30 days",
  "6 months",
  "12 months",
];

function getCampaignPeriodRange(
  period: CampaignPeriod,
) {
  const end = new Date();
  const start = new Date(end);

  switch (period) {
    case "24 hours":
      start.setTime(
        end.getTime() -
          24 * 60 * 60 * 1000,
      );
      break;

    case "7 days":
      start.setDate(
        start.getDate() - 7,
      );
      break;

    case "30 days":
      start.setDate(
        start.getDate() - 30,
      );
      break;

    case "6 months":
      start.setMonth(
        start.getMonth() - 6,
      );
      break;

    case "12 months":
      start.setMonth(
        start.getMonth() - 12,
      );
      break;
  }

  return {
    start: start.getTime(),
    end: end.getTime(),
  };
}


type PerformanceFilterKey =
  | "Campaign"
  | "DM status"
  | "Reply status"
  | "Lead intent"
  | "Outcome";

const STATIC_PERFORMANCE_FILTERS: Array<{
  key: Exclude<PerformanceFilterKey, "Campaign">;
  options: string[];
}> = [
  {
    key: "DM status",
    options: ["All DMs", "Sent", "Queued", "Failed"],
  },
  {
    key: "Reply status",
    options: ["All replies", "Replied", "No reply"],
  },
  {
    key: "Lead intent",
    options: ["All intent", "High intent", "Medium intent", "Low intent"],
  },
  {
    key: "Outcome",
    options: ["All outcomes", "Interested", "Not interested", "Meeting booked"],
  },
];

function getPerformanceFilters(campaigns: Campaign[]): Array<{
  key: PerformanceFilterKey;
  options: string[];
}> {
  return [
    {
      key: "Campaign",
      options: [
        "All campaigns",
        ...campaigns.map((campaign) => campaign.name),
      ],
    },
    ...STATIC_PERFORMANCE_FILTERS,
  ];
}

const CampaignFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M2 3.5H14M2 8H10M2 12.5H7" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
  </svg>
);

const StatusFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeWidth="1.25" />
    <path d="M5 8L7 10L11 6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SubredditFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919" stroke="currentColor" strokeWidth="1.25" />
  </svg>
);

const IntentFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M8 2.5V1M11.5 4L12.6 2.9M12.5 8H14M4.5 4L3.4 2.9M3.5 8H2M8 14.5V11.5M5.4 9.8C4.8 9.2 4.5 8.4 4.5 7.5C4.5 5.57 6.07 4 8 4C9.93 4 11.5 5.57 11.5 7.5C11.5 8.4 11.2 9.2 10.6 9.8C10.15 10.25 9.85 10.75 9.7 11.5H6.3C6.15 10.75 5.85 10.25 5.4 9.8Z" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const OutcomeFilterIcon = () => (
  <svg className="filter-menu-icon" width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M2 13.5L5.5 10L8 11.5L13.5 5.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M10.5 5.5H13.5V8.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

const SmallChevronRight = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color: "var(--fg-2)" }}>
    <path d="M6 12L10 8L6 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

function getPerformanceFilterIcon(key: PerformanceFilterKey) {
  switch (key) {
    case "Campaign":
      return <CampaignFilterIcon />;
    case "DM status":
      return <StatusFilterIcon />;
    case "Reply status":
      return <SubredditFilterIcon />;
    case "Lead intent":
      return <IntentFilterIcon />;
    case "Outcome":
      return <OutcomeFilterIcon />;
  }
}

function CampaignPerformanceTop({
  campaigns,
  payments,
  period,
  setPeriod,
  onStartCampaign,
}: {
  campaigns: Campaign[];
  payments: CampaignPayment[];
  period: CampaignPeriod;
  setPeriod: React.Dispatch<React.SetStateAction<CampaignPeriod>>;
  onStartCampaign: () => void;
}) {
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodDropdownRef = useRef<HTMLDivElement | null>(null);

  const [filterOpen, setFilterOpen] = useState(false);
  const [activeFilterMenu, setActiveFilterMenu] =
    useState<PerformanceFilterKey | null>(null);
  const [selectedPerformanceFilters, setSelectedPerformanceFilters] =
    useState<Partial<Record<PerformanceFilterKey, string>>>({});
  const filterDropdownRef = useRef<HTMLDivElement | null>(null);

  const performanceFilters = useMemo(
    () => getPerformanceFilters(campaigns),
    [campaigns],
  );

  useEffect(() => {
    if (!periodOpen) return;

    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as Node;

      if (
        periodDropdownRef.current &&
        !periodDropdownRef.current.contains(target)
      ) {
        setPeriodOpen(false);
      }

      if (
        filterDropdownRef.current &&
        !filterDropdownRef.current.contains(target)
      ) {
        setFilterOpen(false);
        setActiveFilterMenu(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPeriodOpen(false);
        setFilterOpen(false);
        setActiveFilterMenu(null);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [periodOpen, filterOpen]);

  const totalLeads = campaigns.reduce((sum, campaign) => sum + campaign.leads, 0);
  const totalSent = campaigns.reduce((sum, campaign) => sum + campaign.sent, 0);
  const totalReplies = campaigns.reduce((sum, campaign) => sum + campaign.replies, 0);
  const totalInterested = campaigns.reduce(
    (sum, campaign) => sum + campaign.interested,
    0,
  );
  const paymentRange =
    getCampaignPeriodRange(
      period,
    );

  const paymentsInPeriod =
    payments.filter(
      (payment) =>
        payment.paidAtMs >=
          paymentRange.start &&
        payment.paidAtMs <
          paymentRange.end,
    );

  const totalRevenue =
    paymentsInPeriod.reduce(
      (
        total,
        payment,
      ) =>
        total +
        payment.amount,
      0,
    );

  const revenueCurrency =
    paymentsInPeriod[0]
      ?.currency ||
    "USD";

  const replyRate = totalSent > 0 ? (totalReplies / totalSent) * 100 : 0;
  const interestedRate =
    totalReplies > 0 ? (totalInterested / totalReplies) * 100 : 0;

  const score = Math.round(replyRate);
  const ringRadius = 36;
  const circumference = 2 * Math.PI * ringRadius;
  const progress = Math.max(0, Math.min(score / 100, 1));
  const dashOffset = circumference * (1 - progress);

  return (
    <>
      <div className="performance-controls-wrap">
        <div className="performance-controls-row">
          <button
            type="button"
            className="pill-button"
            onClick={onStartCampaign}
            aria-haspopup="dialog"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M7 2.5V11.5M2.5 7H11.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            Create draft
          </button>

          <div className="performance-controls-right">
            <div
              className="performance-period-dropdown"
              ref={periodDropdownRef}
            >
              <button
                type="button"
                className="pill-button"
                aria-haspopup="menu"
                aria-expanded={periodOpen}
                onClick={() => setPeriodOpen((open) => !open)}
              >
                {period}
                <Chevron />
              </button>

              {periodOpen ? (
                <div
                  className="period-menu"
                  role="menu"
                  aria-label="Period"
                >
                  <div className="period-menu-group" role="group">
                    <div className="period-menu-label">
                      Period
                    </div>

                    {CAMPAIGN_PERIODS.map((option) => {
                      const selected = option === period;

                      return (
                        <button
                          type="button"
                          role="menuitem"
                          key={option}
                          className="period-menu-item"
                          onClick={() => {
                            setPeriod(option);
                            setPeriodOpen(false);
                          }}
                        >
                          <span className="period-menu-item-inner">
                            <span>{option}</span>

                            {selected ? (
                              <span className="period-selected-dot" />
                            ) : null}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>

            <div
              className="performance-filter-dropdown"
              ref={filterDropdownRef}
            >
              <button
                type="button"
                className="round-button"
                aria-label="Filter performance"
                aria-haspopup="menu"
                aria-expanded={filterOpen}
                onClick={() => {
                  setFilterOpen((open) => !open);
                  setActiveFilterMenu(null);
                }}
              >
                <FilterIcon />
              </button>

              {filterOpen ? (
                <div
                  className="filter-menu"
                  role="menu"
                  aria-label="Filter DMs by"
                >
                  <div className="filter-menu-group" role="group">
                    <div className="filter-menu-label">
                      Filter DMs by
                    </div>

                    {performanceFilters.map((item) => (
                      <button
                        type="button"
                        role="menuitem"
                        key={item.key}
                        className="filter-menu-item"
                        onMouseEnter={() => setActiveFilterMenu(item.key)}
                        onClick={() =>
                          setActiveFilterMenu((current) =>
                            current === item.key ? null : item.key,
                          )
                        }
                      >
                        <span className="filter-menu-item-inner">
                          <span className="filter-menu-item-label">
                            {getPerformanceFilterIcon(item.key)}
                            {item.key}
                          </span>

                          <SmallChevronRight />
                        </span>
                      </button>
                    ))}
                  </div>

                  {activeFilterMenu ? (
                    <div
                      className="filter-submenu"
                      role="menu"
                      aria-label={activeFilterMenu}
                    >
                      <div className="filter-submenu-group">
                        <div className="filter-submenu-label">
                          {activeFilterMenu}
                        </div>

                        {performanceFilters.find(
                          (item) => item.key === activeFilterMenu,
                        )?.options.map((option) => {
                          const selected =
                            selectedPerformanceFilters[activeFilterMenu] ===
                            option;

                          return (
                            <button
                              type="button"
                              role="menuitem"
                              key={option}
                              className="filter-menu-item"
                              onClick={() => {
                                setSelectedPerformanceFilters((current) => ({
                                  ...current,
                                  [activeFilterMenu]: option,
                                }));
                                setFilterOpen(false);
                                setActiveFilterMenu(null);
                              }}
                            >
                              <span className="filter-menu-item-inner">
                                <span>{option}</span>

                                {selected ? (
                                  <span className="filter-selected-dot" />
                                ) : null}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>

      <div className="performance-summary-wrap">
        <div className="performance-summary">
          <div className="performance-summary-left">
            <div className="performance-score-ring">
              <svg viewBox="0 0 80 80" aria-hidden="true">
                <circle
                  cx="40"
                  cy="40"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--bg-3)"
                  strokeWidth="8"
                />
                <circle
                  cx="40"
                  cy="40"
                  r={ringRadius}
                  fill="none"
                  stroke="var(--green-4)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 40 40)"
                  style={{ transition: "stroke-dashoffset 300ms ease-out" }}
                />
              </svg>

              <div className="performance-score-number">{score}%</div>
            </div>

            <div className="performance-copy-group">
              <h1 className="performance-title">Draft posts</h1>
              <p className="performance-copy">
                Review, edit, and schedule generated Reddit posts before they go live.
              </p>
            </div>

            <div className="performance-legend">
              <div className="performance-legend-item">
                <span
                  className="performance-legend-dot"
                  style={{ background: "var(--green-4)" }}
                />
                Replies
              </div>

              <div className="performance-legend-item">
                <span
                  className="performance-legend-dot"
                  style={{ background: "var(--purple-4)" }}
                />
                Interested
              </div>
            </div>
          </div>

          <div className="performance-summary-right">
            <p>
              Draft activity shows the posts Bantico has generated, reviewed, and prepared for publishing.
            </p>

            <div className="performance-markers">
              <div className="performance-marker">
                <span className="performance-marker-label">Generated</span>
                <span className="performance-marker-value">
                  {totalLeads}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Drafts</span>
                <span className="performance-marker-value">
                  {totalSent}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Scheduled</span>
                <span className="performance-marker-value">
                  {totalReplies}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Published</span>
                <span className="performance-marker-value">
                  {totalInterested}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Communities</span>
                <span className="performance-marker-value">
                  {formatCampaignRevenue(
                    totalRevenue,
                    revenueCurrency,
                  )}
                  <span className="performance-marker-dot" />
                </span>
              </div>

              <div className="performance-marker">
                <span className="performance-marker-label">Publish rate</span>
                <span className="performance-marker-value">
                  {Math.round(interestedRate)}%
                  <span className="performance-marker-dot" />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}


function PauseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5 3.25V12.75M11 3.25V12.75" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M5.25 3.5L12.25 8L5.25 12.5V3.5Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/>
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3.5 4.5H12.5M6 4.5V2.75H10V4.5M5 6.5V12M8 6.5V12M11 6.5V12M4.25 4.5L4.75 13.25H11.25L11.75 4.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}


type DeleteCampaignModalProps = {
  open: boolean;
  campaignName?: string | null;
  loading?: boolean;
  onClose: () => void;
  onDelete: () => void | Promise<void>;
};

const BRAND_RED = "#FF3B30";

function SoftButton({
  children,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="select-none flex h-11 w-full items-center justify-center gap-2 rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const RESET_MS = 1800;
  const REQUIRED_TAPS = 3;

  const resetTimerRef = React.useRef<number | null>(null);
  const [tapCount, setTapCount] = React.useState(1);

  const progress = Math.min((tapCount / REQUIRED_TAPS) * 100, 100);
  const rightClip = `${100 - progress}%`;

  const clearTimers = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

  }, []);

  const scheduleReset = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTapCount(1);
      resetTimerRef.current = null;
    }, RESET_MS);
  }, []);

  React.useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  React.useEffect(() => {
    if (!loading) return;
    clearTimers();
  }, [clearTimers, loading]);

  React.useEffect(() => {
    if (!loading) {
      setTapCount(1);
    }
  }, [loading]);

  function handleClick() {
    if (disabled || loading) return;

    const nextCount = Math.min(tapCount + 1, REQUIRED_TAPS);
    setTapCount(nextCount);

    if (nextCount >= REQUIRED_TAPS) {
      clearTimers();
      onComplete();
      return;
    }

    scheduleReset();
  }

  const label = loading
    ? "Deleting..."
    : tapCount >= REQUIRED_TAPS - 1
      ? "Delete campaign"
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
      onClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        handleClick();
      }}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex items-center justify-center text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : null}
        {label}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? (
          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
        ) : null}
        {label}
      </span>
    </button>
  );
}

function DeleteCampaignModal({
  open,
  campaignName,
  loading = false,
  onClose,
  onDelete,
}: DeleteCampaignModalProps) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999999]"
      onMouseDown={() => {
        if (!loading) {
          onClose();
        }
      }}
    >
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      <div className="absolute inset-0 overflow-y-auto">
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-campaign-title"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => {
              event.stopPropagation();
            }}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                Delete campaign
              </span>

              <h2
                id="delete-campaign-title"
                className="text-center text-xl font-medium leading-tight text-[#181925]"
              >
                You are about to delete this campaign
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                The campaign will be permanently removed.
              </p>

              {campaignName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {campaignName}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={() => void onDelete()}
                disabled={loading}
                loading={loading}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

type DeletePostModalProps = {
  open: boolean;
  title?: string | null;
  scheduled?: boolean;
  loading?: boolean;
  onClose: () => void;
  onDelete: () => void | Promise<void>;
};

function DeletePostModal({
  open,
  title,
  scheduled = false,
  loading = false,
  onClose,
  onDelete,
}: DeletePostModalProps) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[9999999]"
      onMouseDown={() => {
        if (!loading) onClose();
      }}
    >
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      <div className="absolute inset-0 overflow-y-auto">
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-post-title"
            className="grid w-full max-w-[380px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                {scheduled ? "Cancel scheduled post" : "Delete post"}
              </span>

              <h2
                id="delete-post-title"
                className="text-center text-xl font-medium leading-tight text-[#181925]"
              >
                {scheduled
                  ? "Cancel this scheduled Reddit post?"
                  : "Delete this post?"}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                {scheduled ? (
                  <>
                    Bantico will cancel the scheduled post first, then remove it from this workspace. It will not publish at the scheduled time.
                  </>
                ) : (
                  <>
                    <strong className="font-medium text-[#181925]">
                      This action cannot be undone.
                    </strong>{" "}
                    The post will be permanently removed.
                  </>
                )}
              </p>

              {title ? (
                <div className="mt-1 max-w-[300px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {title}
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Keep post
              </SoftButton>

              <button
                type="button"
                disabled={loading}
                onClick={() => void onDelete()}
                className="flex h-11 w-full items-center justify-center gap-2 rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition hover:bg-[#ffdedb] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <TrashIcon />
                )}
                {loading
                  ? scheduled
                    ? "Cancelling..."
                    : "Deleting..."
                  : scheduled
                    ? "Cancel & delete"
                    : "Delete post"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function postPeriodLabel(period: CampaignPeriod) {
  return period === "24 hours" ? "Last 24 hours" : `Last ${period}`;
}

function getPostEngagement(post: PostOutreachListItem) {
  return post.upvotes + post.comments + post.replies;
}

function formatDashboardDate(value: number) {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
    }).format(new Date(value));
  } catch {
    return "—";
  }
}

function formatPostMetricTime(
  timestamp: number,
  period: CampaignPeriod,
) {
  if (!timestamp) return "";

  try {
    return new Intl.DateTimeFormat(
      "en-US",
      period === "24 hours"
        ? {
            hour: "numeric",
            minute: "2-digit",
          }
        : {
            month: "short",
            day: "numeric",
          },
    ).format(new Date(timestamp));
  } catch {
    return "";
  }
}

function buildPostMetricBuckets(
  posts: PostOutreachListItem[],
  period: CampaignPeriod,
  kind:
    | "generated"
    | "scheduled"
    | "published"
    | "engagement"
    | "upvotes"
    | "comments",
) {
  const range = getCampaignPeriodRange(period);
  const bucketCount = period === "24 hours" ? 12 : period === "7 days" ? 7 : period === "30 days" ? 10 : 12;
  const span = Math.max(1, range.end - range.start);
  const values = Array.from({ length: bucketCount }, () => 0);

  for (const post of posts) {
    let timestamp = post.createdAtMs;
    let value = 1;

    if (kind === "scheduled") {
      if (post.listStatus !== "scheduled") continue;
      timestamp = post.scheduledForMs || post.updatedAtMs;
    } else if (kind === "published") {
      if (post.listStatus !== "published") continue;
      timestamp = post.publishedAtMs || post.updatedAtMs;
    } else if (kind === "engagement") {
      if (post.listStatus !== "published") continue;
      timestamp = post.publishedAtMs || post.updatedAtMs;
      value = getPostEngagement(post);
    } else if (kind === "upvotes") {
      if (post.listStatus !== "published") continue;
      timestamp = post.publishedAtMs || post.updatedAtMs;
      value = post.upvotes;
    } else if (kind === "comments") {
      if (post.listStatus !== "published") continue;
      timestamp = post.publishedAtMs || post.updatedAtMs;
      value = post.comments;
    }

    if (!timestamp || timestamp < range.start || timestamp > range.end) continue;
    const ratio = Math.min(0.999999, Math.max(0, (timestamp - range.start) / span));
    const index = Math.floor(ratio * bucketCount);
    values[index] += value;
  }

  return values;
}

function PostMetricCard({
  label,
  value,
  values,
  range,
  period,
}: {
  label: string;
  value: number;
  values: number[];
  range: { start: number; end: number };
  period: CampaignPeriod;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const maxValue = Math.max(...values, 0);
  const hasData = maxValue > 0;
  const bucketCount = Math.max(values.length, 1);
  const duration = Math.max(1, range.end - range.start);
  const bucketDuration = duration / bucketCount;

  const fallbackIndex = values.findIndex((item) => item > 0);
  const activeIndex =
    hoveredIndex !== null
      ? hoveredIndex
      : fallbackIndex >= 0
        ? fallbackIndex
        : null;

  const activeValue =
    activeIndex !== null
      ? values[activeIndex] ?? 0
      : 0;

  const activeBucketStart =
    activeIndex !== null
      ? range.start + activeIndex * bucketDuration
      : 0;

  return (
    <div className="post-metric-card">
      <div className="post-metric-card-header">
        <div>
          <div className="post-metric-label">
            {label}
          </div>

          <div className="post-metric-value">
            {value}
          </div>
        </div>

        <div className="post-metric-meta">
          {postPeriodLabel(period)}
        </div>
      </div>

      <div className="post-metric-chart">
        <div
          className="post-metric-chart-grid"
          aria-hidden="true"
        >
          <span />
          <span />
          <span />
        </div>

        {activeIndex !== null && hasData ? (
          <div
            className="post-metric-tooltip"
            style={{
              left: `${Math.min(
                88,
                Math.max(
                  12,
                  ((activeIndex + 0.5) /
                    bucketCount) *
                    100,
                ),
              )}%`,
            }}
          >
            <div className="post-metric-tooltip-time">
              {formatPostMetricTime(
                activeBucketStart,
                period,
              )}
            </div>

            <div className="post-metric-tooltip-row">
              <span className="post-metric-tooltip-key">
                <span
                  className="post-metric-tooltip-dot"
                  aria-hidden="true"
                />
                {label}
              </span>

              <span>{activeValue}</span>
            </div>
          </div>
        ) : null}

        {hasData ? (
          <div className="post-metric-bars">
            {values.map((barValue, index) => {
              const height = Math.max(
                8,
                Math.round(
                  (barValue / maxValue) * 100,
                ),
              );

              return (
                <button
                  key={`${label}-${index}`}
                  type="button"
                  className="post-metric-bar-hitbox"
                  onMouseEnter={() =>
                    setHoveredIndex(index)
                  }
                  onMouseLeave={() =>
                    setHoveredIndex(null)
                  }
                  onFocus={() =>
                    setHoveredIndex(index)
                  }
                  onBlur={() =>
                    setHoveredIndex(null)
                  }
                  aria-label={`${label}: ${barValue}`}
                >
                  <span
                    className={`post-metric-bar ${
                      barValue <= 0
                        ? "empty"
                        : ""
                    } ${
                      activeIndex === index
                        ? "active"
                        : ""
                    }`}
                    style={{
                      height: `${
                        barValue > 0 ? height : 4
                      }%`,
                    }}
                  />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="post-metric-empty">
            No activity yet
          </div>
        )}

        <div className="post-metric-axis">
          <span>
            {formatPostMetricTime(
              range.start,
              period,
            )}
          </span>

          <span>
            {formatPostMetricTime(
              range.end,
              period,
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

function PostOutreachDashboard({
  posts,
  period,
  setPeriod,
  onCreateDraft,
  onOpenPost,
  acquisitionRunning,
  acquisitionLoading,
  workspaceReady,
  onRunAcquisition,
  onStopAcquisition,
}: {
  posts: PostOutreachListItem[];
  period: CampaignPeriod;
  setPeriod: React.Dispatch<React.SetStateAction<CampaignPeriod>>;
  onCreateDraft: () => void;
  onOpenPost: (post: PostOutreachListItem) => void;
  acquisitionRunning: boolean;
  acquisitionLoading: boolean;
  workspaceReady: boolean;
  onRunAcquisition: () => void;
  onStopAcquisition: () => void;
}) {
  const [periodOpen, setPeriodOpen] = useState(false);
  const periodRef = useRef<HTMLDivElement | null>(null);
  const range = useMemo(() => getCampaignPeriodRange(period), [period]);

  useEffect(() => {
    if (!periodOpen) return;
    const close = (event: MouseEvent) => {
      if (!periodRef.current?.contains(event.target as Node)) setPeriodOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [periodOpen]);

  const postsInPeriod = useMemo(
    () =>
      posts.filter((post) => {
        const timestamp = getPostOutreachActivityMs(post);
        return timestamp >= range.start && timestamp <= range.end;
      }),
    [posts, range],
  );

  const generated = posts.filter(
    (post) => post.createdAtMs >= range.start && post.createdAtMs <= range.end,
  ).length;
  const scheduled = posts.filter(
    (post) =>
      post.listStatus === "scheduled" &&
      (post.scheduledForMs || post.updatedAtMs) >= range.start &&
      (post.scheduledForMs || post.updatedAtMs) <= range.end,
  ).length;
  const published = posts.filter(
    (post) =>
      post.listStatus === "published" &&
      (post.publishedAtMs || post.updatedAtMs) >= range.start &&
      (post.publishedAtMs || post.updatedAtMs) <= range.end,
  ).length;
  const publishedPostsInPeriod =
    postsInPeriod.filter(
      (post) =>
        post.listStatus ===
          "published",
    );

  const upvotes =
    publishedPostsInPeriod.reduce(
      (total, post) =>
        total + post.upvotes,
      0,
    );

  const comments =
    publishedPostsInPeriod.reduce(
      (total, post) =>
        total + post.comments,
      0,
    );

  const publishRate =
    generated > 0
      ? Math.round(
          (published /
            generated) *
            100,
        )
      : 0;

  const bestPerforming = [...posts]
    .filter((post) => post.listStatus === "published" && getPostEngagement(post) > 0)
    .sort((a, b) => getPostEngagement(b) - getPostEngagement(a))
    .slice(0, 5);

  return (
    <div className="post-dashboard">
      <div className="post-dashboard-header">
        <div>
          <h1>Post Outreach</h1>
          <p>Schedule Reddit posts and see what is performing.</p>
        </div>
        <button type="button" className="post-create-button" onClick={onCreateDraft}>
          <span aria-hidden="true">+</span>
          Create draft
        </button>
      </div>

      <section className="post-dashboard-section">
        <div className="post-summary-row">
          <div className="post-summary-copy">
            <span>
              <strong>
                {postsInPeriod.length}
              </strong>{" "}
              Total posts
            </span>

            <span>
              <strong>
                {publishRate}%
              </strong>{" "}
              Publish rate
            </span>
          </div>

          <div className="post-summary-actions">
            <div className="post-live-status">
              <span
                className={`post-live-dot ${
                  acquisitionRunning
                    ? "live"
                    : ""
                }`}
                aria-hidden="true"
              />
              {acquisitionLoading
                ? "Finding communities"
                : acquisitionRunning
                  ? "Running"
                  : "Stopped"}
            </div>

            <div
              className="acquisition-switch"
              role="group"
              aria-label="Post outreach control"
            >
              <span
                className={`acquisition-switch-pill ${
                  acquisitionRunning
                    ? "run"
                    : "stop"
                }`}
                aria-hidden="true"
              />

              <button
                type="button"
                className={`acquisition-switch-button ${
                  acquisitionRunning
                    ? "active"
                    : ""
                }`}
                onClick={onRunAcquisition}
                aria-pressed={acquisitionRunning}
                aria-label="Run post outreach"
                title={
                  acquisitionLoading
                    ? "Finding communities"
                    : "Run post outreach"
                }
                disabled={
                  acquisitionLoading ||
                  !workspaceReady
                }
              >
                <Play
                  className="h-[14px] w-[14px]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </button>

              <button
                type="button"
                className={`acquisition-switch-button ${
                  !acquisitionRunning
                    ? "active"
                    : ""
                }`}
                onClick={onStopAcquisition}
                aria-pressed={!acquisitionRunning}
                aria-label="Stop post outreach"
                title="Stop post outreach"
              >
                <Square
                  className="h-[13px] w-[13px]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
              </button>
            </div>

            <div
              className="post-period-select"
              ref={periodRef}
            >
              <button
                type="button"
                onClick={() =>
                  setPeriodOpen(
                    (current) =>
                      !current,
                  )
                }
              >
                {postPeriodLabel(period)}
                <Chevron />
              </button>

              {periodOpen ? (
                <div className="post-period-menu">
                  {CAMPAIGN_PERIODS.map(
                    (option) => (
                      <button
                        type="button"
                        key={option}
                        className={
                          period ===
                          option
                            ? "selected"
                            : ""
                        }
                        onClick={() => {
                          setPeriod(
                            option,
                          );
                          setPeriodOpen(
                            false,
                          );
                        }}
                      >
                        <span>
                          {postPeriodLabel(
                            option,
                          )}
                        </span>

                        {period ===
                        option ? (
                          <span className="post-period-dot" />
                        ) : null}
                      </button>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="post-metric-scroll">
          <div className="post-metric-grid">
            <PostMetricCard
              label="GENERATED POSTS"
              value={generated}
              values={buildPostMetricBuckets(
                posts,
                period,
                "generated",
              )}
              range={range}
              period={period}
            />

            <PostMetricCard
              label="SCHEDULED"
              value={scheduled}
              values={buildPostMetricBuckets(
                posts,
                period,
                "scheduled",
              )}
              range={range}
              period={period}
            />

            <PostMetricCard
              label="PUBLISHED"
              value={published}
              values={buildPostMetricBuckets(
                posts,
                period,
                "published",
              )}
              range={range}
              period={period}
            />

            <PostMetricCard
              label="UPVOTES"
              value={upvotes}
              values={buildPostMetricBuckets(
                posts,
                period,
                "upvotes",
              )}
              range={range}
              period={period}
            />

            <PostMetricCard
              label="COMMENTS"
              value={comments}
              values={buildPostMetricBuckets(
                posts,
                period,
                "comments",
              )}
              range={range}
              period={period}
            />
          </div>
        </div>
      </section>

      <section className="post-dashboard-section">
        <div className="post-section-heading-row">
          <h2>Best performing</h2>
        </div>
        <div className="post-best-card">
          {bestPerforming.length === 0 ? (
            <div className="post-best-empty">
              <div className="post-best-empty-icon">↗</div>
              <strong>No performance data yet</strong>
              <span>Published posts will appear here once engagement data is available.</span>
            </div>
          ) : (
            <div className="post-best-list">
              <div className="post-best-head">
                <span>Post</span><span>Community</span><span>Upvotes</span><span>Comments</span><span>Engagement</span>
              </div>
              {bestPerforming.map((post, index) => (
                <button type="button" key={post.id} className="post-best-row" onClick={() => onOpenPost(post)}>
                  <span className="post-best-title"><b>{index + 1}</b>{post.title || "Untitled Reddit post"}</span>
                  <span>{post.subreddit ? `r/${post.subreddit}` : "Reddit"}</span>
                  <span>{post.upvotes}</span>
                  <span>{post.comments}</span>
                  <span>{getPostEngagement(post)}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function PostOutreachRow({
  post,
  onOpen,
  workspaceContext,
}: {
  post: PostOutreachListItem;
  onOpen: (post: PostOutreachListItem) => void;
  workspaceContext: BanticoWorkspaceContext | null;
}) {
  const title = post.title || "Untitled Reddit post";
  const statusLabel = postOutreachStatusLabel(post.listStatus);
  const timeLabel = getPostOutreachTimeLabel(post);
  const canDelete =
    post.listStatus === "draft" ||
    post.listStatus === "scheduled" ||
    post.listStatus === "failed";
  const isScheduled = post.listStatus === "scheduled";

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;

    const closeMenu = (event: MouseEvent) => {
      const target = event.target as Node;

      if (
        menuButtonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }

      setMenuOpen(false);
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };

    window.addEventListener("mousedown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("mousedown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (!canDelete) return;

    const rect = event.currentTarget.getBoundingClientRect();
    const menuHeight = 92;
    const openAbove = rect.bottom + menuHeight + 12 > window.innerHeight;

    setMenuPosition({
      top: openAbove
        ? Math.max(8, rect.top - menuHeight - 8)
        : rect.bottom + 8,
      left: Math.max(
        8,
        Math.min(rect.right - 224, window.innerWidth - 232),
      ),
    });

    setMenuOpen((current) => !current);
  };

  const openDeleteModal = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setDeleteError("");
    setMenuOpen(false);
    setDeleteModalOpen(true);
  };

  const deletePost = async () => {
    if (deleting || !workspaceContext) return;

    setDeleting(true);
    setDeleteError("");

    try {
      const result = await callCancelPostOutreachPost(
        workspaceContext,
        post.id,
      );

      if (result.success !== true) {
        throw new Error(
          readString(result.error) ||
            "Could not cancel this scheduled post. It was not deleted.",
        );
      }

      setDeleteModalOpen(false);
    } catch (error) {
      console.error(
        "Could not cancel or delete Post Outreach post:",
        error,
      );

      setDeleteError(
        postActionErrorMessage(error),
      );
    } finally {
      setDeleting(false);
    }
  };

  const openPost = () => onOpen(post);

  return (
    <>
      <div
        className="post-table-row"
        role="button"
        tabIndex={0}
        aria-label={`Open ${title}`}
        onClick={openPost}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          if ((event.target as HTMLElement).closest("button")) return;
          event.preventDefault();
          openPost();
        }}
      >
        <span className="post-table-primary">
          <span className="post-platform-icon" aria-hidden="true"><FileText /></span>
          <span className="post-table-title">{title}</span>
        </span>
        <span className="post-table-community">{post.subreddit ? `r/${post.subreddit}` : "Reddit"}</span>
        <span>
          <span className={`status-pill ${post.listStatus}`}>
            <span className={`status-dot ${post.listStatus}`} />
            <span>{statusLabel}</span>
          </span>
        </span>
        <span className="post-table-number">{post.upvotes || "—"}</span>
        <span className="post-table-number">{post.comments || "—"}</span>
        <span className="post-table-time" title={timeLabel}>{timeLabel}</span>
        <span className="post-table-actions">
          {canDelete ? (
            <button
              ref={menuButtonRef}
              type="button"
              className="post-table-menu-button"
              aria-label={`Actions for ${title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={toggleMenu}
            >
              <EllipsisVertical size={16} strokeWidth={1.5} />
            </button>
          ) : null}
        </span>
      </div>

      {menuOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={menuRef}
              role="menu"
              className="campaign-action-menu"
              style={{
                top: menuPosition.top,
                left: menuPosition.left,
                width: 224,
              }}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
              }}
            >
              <div className="campaign-action-menu-group">
                <div className="campaign-action-menu-label">
                  Post actions
                </div>

                <button
                  type="button"
                  role="menuitem"
                  className="campaign-action-menu-item danger"
                  disabled={deleting || !workspaceContext}
                  onClick={openDeleteModal}
                >
                  <TrashIcon />
                  <span>
                    {isScheduled
                      ? "Cancel scheduled post"
                      : post.listStatus === "draft"
                        ? "Delete draft"
                        : "Delete post"}
                  </span>
                </button>
              </div>
            </div>,
            document.body,
          )
        : null}

      <DeletePostModal
        open={deleteModalOpen}
        title={title}
        scheduled={isScheduled}
        loading={deleting}
        onClose={() => {
          if (!deleting) {
            setDeleteModalOpen(false);
            setDeleteError("");
          }
        }}
        onDelete={deletePost}
      />

      {deleteError && deleteModalOpen && typeof document !== "undefined"
        ? createPortal(
            <div className="fixed bottom-5 left-1/2 z-[10000000] -translate-x-1/2 rounded-lg border border-red-200 bg-white px-4 py-2 text-sm text-red-600 shadow-lg">
              {deleteError}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function CampaignRow({
  campaign,
  profiles,
  workspaceContext,
  openMenuAbove = false,
}: {
  campaign: Campaign;
  profiles: RedditProfile[];
  workspaceContext: BanticoWorkspaceContext;
  openMenuAbove?: boolean;
}) {
  const router = useRouter();

  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
  const [saving, setSaving] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;

    const closeMenu = (event: MouseEvent) => {
      const target = event.target as Node;

      if (
        menuButtonRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }

      setMenuOpen(false);
    };

    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
      }
    };

    window.addEventListener("mousedown", closeMenu);
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      window.removeEventListener("mousedown", closeMenu);
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [menuOpen]);

  const toggleMenu = (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    const rect = event.currentTarget.getBoundingClientRect();

    const menuHeight = 118;

    setMenuPosition({
      top: openMenuAbove
        ? Math.max(8, rect.top - menuHeight - 8)
        : rect.bottom + 8,
      left: Math.max(
        8,
        Math.min(rect.right - 256, window.innerWidth - 264),
      ),
    });

    setMenuOpen((current) => !current);
  };

  const campaignRef = () =>
    doc(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "Campaigns",
      campaign.id,
    );

  const toggleCampaignStatus = async (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (saving) return;

    if (campaign.status === "completed") {
      setMenuOpen(false);
      return;
    }

    setSaving(true);

    try {
      const nextActive = campaign.status !== "active";

      await updateDoc(campaignRef(), {
        status: nextActive ? "active" : "paused",
        active: nextActive,
        automationEnabled: nextActive,
        outreachEnabled: nextActive,
        updatedAt: serverTimestamp(),
      });

      setMenuOpen(false);

      if (nextActive) {
        const currentUser = auth.currentUser;

        if (!currentUser) {
          throw new Error(
            "Campaign was resumed, but Bantico could not start outreach because you are signed out.",
          );
        }

        try {
          const result = await callRunRedditCampaignOutreachNow(
            currentUser,
            workspaceContext,
            campaign.id,
          );

          console.debug(
            "[Bantico Campaigns] Immediate Reddit outreach result:",
            result,
          );
        } catch (outreachError) {
          /*
           * Keep the campaign active if the immediate trigger fails.
           * The scheduled worker can still pick it up on the next run.
           */
          console.error(
            "Campaign resumed, but immediate Reddit outreach could not be started:",
            outreachError,
          );
        }
      }
    } catch (error) {
      console.error("Could not update campaign status:", error);
    } finally {
      setSaving(false);
    }
  };

  const openDeleteCampaignModal = (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (saving || deleting) return;

    setMenuOpen(false);
    setDeleteModalOpen(true);
  };

  const deleteCampaign = async () => {
    if (deleting) return;

    setDeleting(true);

    try {
      const assignedLeads = await getDocs(
        firestoreQuery(
          collection(
            getWorkspaceRef(workspaceContext),
            "Leads",
          ),
          where("campaignId", "==", campaign.id),
        ),
      );

      if (!assignedLeads.empty) {
        const batch = writeBatch(db);

        assignedLeads.docs.forEach((leadDocument) => {
          batch.update(leadDocument.ref, {
            campaignId: null,
            outreachStatus: "not_started",
            updatedAt: serverTimestamp(),
          });
        });

        await batch.commit();
      }

      await deleteDoc(campaignRef());
      setDeleteModalOpen(false);
    } catch (error) {
      console.error("Could not delete campaign:", error);
    } finally {
      setDeleting(false);
    }
  };

  const openCampaign = () => {
    router.push(`/campaigns/${encodeURIComponent(campaign.id)}`);
  };

  const handleCampaignRowClick = (
    event: React.MouseEvent<HTMLDivElement>,
  ) => {
    const target = event.target as HTMLElement;

    if (
      target.closest("button") ||
      target.closest('[role="menu"]')
    ) {
      return;
    }

    openCampaign();
  };

  const handleCampaignRowKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
  ) => {
    if (event.key !== "Enter" && event.key !== " ") {
      return;
    }

    const target = event.target as HTMLElement;

    if (
      target.closest("button") ||
      target.closest('[role="menu"]')
    ) {
      return;
    }

    event.preventDefault();
    openCampaign();
  };

  return (
    <div
      className="campaign-row"
      role="link"
      tabIndex={0}
      aria-label={`Open ${campaign.name}`}
      onClick={handleCampaignRowClick}
      onKeyDown={handleCampaignRowKeyDown}
    >
      <div className="campaign-row-inner">
        <div className="campaign-primary">
          <CampaignRedditProfiles profiles={profiles} />

          <div className="campaign-name-wrap">
            <h2 className="campaign-name">{campaign.name}</h2>
          </div>
        </div>

        <div className="campaign-status-col">
          <span className={`status-pill ${campaign.status}`}>
            <span className={`status-dot ${campaign.status}`} />
            <span>
              {campaign.status === "active"
                ? "Active"
                : campaign.status === "completed"
                  ? "Completed"
                  : "Paused"}
            </span>
          </span>
        </div>

        <span className="campaign-leads">
          {campaign.leads} leads
        </span>

        <span className="campaign-time">
          {campaign.lastActive}
        </span>

        <div className="campaign-menu-wrap">
          <button
            ref={menuButtonRef}
            type="button"
            className="campaign-menu-button"
            aria-label={`Actions for ${campaign.name}`}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={toggleMenu}
          >
            <EllipsisVertical size={16} strokeWidth={1.5} />
          </button>

          {menuOpen && typeof document !== "undefined"
            ? createPortal(
                <div
                  ref={menuRef}
                  role="menu"
                  className={`campaign-action-menu ${openMenuAbove ? "open-above" : ""}`}
                  style={{
                    top: menuPosition.top,
                    left: menuPosition.left,
                  }}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                >
                  <div className="campaign-action-menu-group">
                    <div className="campaign-action-menu-label">
                      Campaign actions
                    </div>

                    {campaign.status !== "completed" && (
                      <>
                        <button
                          type="button"
                          role="menuitem"
                          className="campaign-action-menu-item"
                          disabled={saving}
                          onClick={toggleCampaignStatus}
                        >
                          {campaign.status === "active" ? <PauseIcon /> : <PlayIcon />}
                          <span>
                            {campaign.status === "active"
                              ? "Pause campaign"
                              : "Resume campaign"}
                          </span>
                        </button>

                        <div className="campaign-action-menu-separator" />
                      </>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      className="campaign-action-menu-item danger"
                      disabled={saving || deleting}
                      onClick={openDeleteCampaignModal}
                    >
                      <TrashIcon />
                      <span>Delete campaign</span>
                    </button>
                  </div>
                </div>,
                document.body,
              )
            : null}
        </div>
      </div>

      <DeleteCampaignModal
        open={deleteModalOpen}
        campaignName={campaign.name}
        loading={deleting}
        onClose={() => {
          if (!deleting) {
            setDeleteModalOpen(false);
          }
        }}
        onDelete={deleteCampaign}
      />
    </div>
  );
}

function campaignPeriodToTimeline(
  period: CampaignPeriod,
): "today" | "7 days" | "30 days" | "90 days" | "12 months" {
  switch (period) {
    case "24 hours":
      return "today";
    case "7 days":
      return "7 days";
    case "30 days":
      return "30 days";
    case "6 months":
      return "90 days";
    case "12 months":
      return "12 months";
  }
}


type AdminPostOutreachBase = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  running: boolean;
  posts: number;
  drafts: number;
  scheduled: number;
  published: number;
  failed: number;
  upvotes: number;
  comments: number;
  updatedAtMs: number;
};

function adminPostCompanyName(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
  workspaceId: string,
) {
  return (
    readString(workspaceData.companyName) ||
    readString(workspaceData.businessName) ||
    readString(workspaceData.name) ||
    readString(organisationData.companyName) ||
    readString(organisationData.businessName) ||
    readString(organisationData.name) ||
    workspaceId
  );
}

function adminPostAge(timestampMs: number) {
  if (!timestampMs) return "—";

  const diff = Math.max(
    0,
    Date.now() - timestampMs,
  );
  const minutes = Math.floor(
    diff / 60_000,
  );

  if (minutes < 1) return "now";
  if (minutes < 60) {
    return `${minutes}m`;
  }

  const hours = Math.floor(
    minutes / 60,
  );
  if (hours < 24) {
    return `${hours}h`;
  }

  const days = Math.floor(
    hours / 24,
  );
  if (days < 30) {
    return `${days}d`;
  }

  return `${Math.floor(
    days / 30,
  )}mo`;
}

async function ensureAdminPostOutreachStarted(
  organisationId: string,
  workspaceId: string,
) {
  const currentUser =
    auth.currentUser;

  if (!currentUser) {
    throw new Error(
      "You are signed out.",
    );
  }

  const workspaceContext: BanticoWorkspaceContext =
    {
      organisationId,
      workspaceId,
    };

  const communityDiscoveryRef =
    doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "PostOutreach",
      "communityDiscovery",
    );

  const cachedSnapshot =
    await getDoc(
      communityDiscoveryRef,
    );

  const cached =
    cachedSnapshot.exists()
      ? (cachedSnapshot.data() as Record<
          string,
          unknown
        >)
      : {};

  if (
    !Array.isArray(
      cached.communities,
    ) ||
    cached.communities.length === 0
  ) {
    const functions =
      getFunctions(
        auth.app,
        "europe-west1",
      );

    const findCommunities =
      httpsCallable<
        {
          organisationId: string;
          workspaceId: string;
        },
        {
          success?: boolean;
          communities?: unknown[];
        }
      >(
        functions,
        "findPostOutreachCommunities",
        {
          timeout: 330_000,
        },
      );

    await findCommunities({
      organisationId,
      workspaceId,
    });
  }

  await updateDoc(
    getWorkspaceRef(
      workspaceContext,
    ),
    {
      postOutreachEnabled: true,
      updatedAt:
        serverTimestamp(),
    },
  );
}

const adminPostOutreachCss = `
.admin-post-page {
  width:100%;
  min-height:100dvh;
  padding:58px 28px 96px;
  background:#fff;
  color:#181925;
}

.admin-post-header {
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
}

.admin-post-title {
  margin:0;
  color:#181925;
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.admin-post-subtitle {
  margin:4px 0 0;
  color:#999;
  font-size:14px;
  line-height:20px;
}

.admin-post-create-button {
  height:32px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  flex:0 0 auto;
  padding:0 11px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:#181925;
  font-size:12px;
  line-height:18px;
  font-weight:500;
  cursor:pointer;
  box-shadow:0 1px 1px rgba(0,0,0,.02);
  transition:
    background-color .12s ease,
    border-color .12s ease,
    box-shadow .12s ease;
}

.admin-post-create-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
  box-shadow:0 1px 2px rgba(0,0,0,.04);
}

.admin-post-create-button:disabled {
  cursor:default;
  opacity:.45;
}

.admin-post-summary-copy {
  margin-top:44px;
  display:flex;
  align-items:center;
  flex-wrap:wrap;
  gap:26px;
  color:#666;
  font-size:14px;
  line-height:20px;
}

.admin-post-summary-copy strong {
  color:#181925;
  font-weight:500;
}

.admin-post-cards {
  margin-top:22px;
  display:grid;
  grid-template-columns:repeat(6,minmax(0,1fr));
  gap:8px;
}

.admin-post-card {
  min-height:100px;
  padding:14px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:8px;
  background:#fff;
}

.admin-post-card-label {
  color:#999;
  font-family:var(--font-mono,SF Mono,Menlo,monospace);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.admin-post-card-value {
  margin-top:18px;
  color:#181925;
  font-size:20px;
  line-height:26px;
  font-weight:500;
}

.admin-post-section {
  margin-top:38px;
}

.admin-post-section-heading {
  display:flex;
  align-items:flex-end;
  justify-content:space-between;
  gap:20px;
}

.admin-post-section-title {
  margin:0;
  color:#181925;
  font-size:15px;
  line-height:22px;
  font-weight:500;
}

.admin-post-section-copy {
  margin:2px 0 0;
  color:#999;
  font-size:12px;
  line-height:18px;
}

.admin-post-count {
  color:#999;
  font-size:11px;
  line-height:16px;
}

.admin-post-toolbar {
  margin-top:16px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.admin-post-search {
  width:230px;
  height:32px;
  padding:0 10px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:7px;
  outline:none;
  background:#fff;
  color:#181925;
  font-size:12px;
}

.admin-post-search::placeholder {
  color:#b3b3b3;
}

.admin-post-global {
  display:flex;
  align-items:center;
  gap:10px;
}

.admin-post-global-label {
  color:#999;
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.admin-post-switch {
  position:relative;
  display:inline-flex;
  height:32px;
  align-items:stretch;
  justify-content:center;
  gap:2px;
  padding:1px;
  border-radius:999px;
  background:rgba(0,0,0,.03);
  width:max-content;
}

.admin-post-switch-button {
  position:relative;
  z-index:2;
  width:32px;
  height:30px;
  padding:0;
  border-radius:999px;
  display:flex;
  align-items:center;
  justify-content:center;
  background:transparent;
  color:#999;
  cursor:pointer;
  transition:color .15s;
}

.admin-post-switch-button:hover,
.admin-post-switch-button.active {
  color:#181925;
}

.admin-post-switch-button:disabled {
  cursor:default;
  opacity:.45;
}

.admin-post-switch-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:#fff;
  box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.04);
  transition:left .2s ease,right .2s ease;
}

.admin-post-switch-pill.run {
  right:35px;
}

.admin-post-switch-pill.stop {
  right:1px;
}

.admin-post-error {
  margin-top:10px;
  color:#c84a4a;
  font-size:11px;
  line-height:16px;
}

.admin-post-table {
  margin-top:16px;
  width:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.10);
  border-radius:8px;
  background:#fff;
}

.admin-post-head,
.admin-post-row {
  display:grid;
  grid-template-columns:minmax(210px,1.4fr) 76px 88px 88px 70px 74px 82px 92px 90px;
  align-items:center;
  gap:14px;
  padding:0 13px;
}

.admin-post-head {
  min-height:36px;
  border-bottom:1px solid rgba(24,25,37,.08);
  background:#fafafa;
  color:#999;
  font-family:var(--font-mono,SF Mono,Menlo,monospace);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.admin-post-row {
  min-height:46px;
  border-bottom:1px solid rgba(24,25,37,.06);
  outline:none;
  background:#fff;
  color:#666;
  font-size:12px;
  line-height:18px;
  cursor:pointer;
  transition:background .12s ease;
}

.admin-post-row:last-child {
  border-bottom:0;
}

.admin-post-row:hover {
  background:#fafafa;
}

.admin-post-name {
  min-width:0;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  color:#181925;
  font-weight:500;
}

.admin-post-number {
  color:#181925;
  font-variant-numeric:tabular-nums;
}

.admin-post-status {
  width:max-content;
  min-height:22px;
  padding:0 7px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:#666;
  font-size:11px;
  line-height:16px;
}

.admin-post-dot {
  width:6px;
  height:6px;
  border-radius:999px;
  background:#b3b3b3;
}

.admin-post-dot.live {
  background:#33c758;
}

.admin-post-muted {
  color:#666;
}

.admin-post-empty {
  padding:44px 20px;
  color:#999;
  font-size:13px;
  line-height:20px;
  text-align:center;
}

@media (max-width:1100px) {
  .admin-post-cards {
    grid-template-columns:repeat(3,minmax(0,1fr));
  }

  .admin-post-table {
    overflow-x:auto;
  }

  .admin-post-head,
  .admin-post-row {
    min-width:1000px;
  }
}

@media (max-width:767px) {
  .admin-post-page {
    padding-inline:16px;
  }

  .admin-post-cards {
    grid-template-columns:repeat(2,minmax(0,1fr));
  }

  .admin-post-toolbar {
    align-items:flex-start;
    flex-direction:column;
  }

  .admin-post-search {
    width:100%;
  }

  .admin-post-global {
    width:100%;
    justify-content:flex-end;
  }
}
`;

function AdminPostOutreachOverview() {
  const router = useRouter();
  const {
    user: currentUser,
    isInternalAdmin,
    enterCustomerBase,
  } = useWorkspace();

  const [
    bases,
    setBases,
  ] =
    useState<
      AdminPostOutreachBase[]
    >([]);

  const [loading, setLoading] =
    useState(true);
  const [error, setError] =
    useState("");
  const [search, setSearch] =
    useState("");
  const [savingId, setSavingId] =
    useState("");
  const [campaignModalOpen, setCampaignModalOpen] =
    useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] =
    useState(0);
  const [adminRefreshKey, setAdminRefreshKey] =
    useState(0);

  useEffect(() => {
    let cancelled = false;

    if (!isInternalAdmin) {
      setBases([]);
      setLoading(false);
      return;
    }

    const loadAllPostOutreach =
      async () => {
        setLoading(true);
        setError("");

        try {
          const organisations =
            await getDocs(
              collection(
                db,
                "Organisation",
              ),
            );

          const nextBases:
            AdminPostOutreachBase[] =
            [];

          for (
            const organisationDocument of
              organisations.docs
          ) {
            const nextOrganisationId =
              organisationDocument.id;

            const organisationData =
              organisationDocument.data() as Record<
                string,
                unknown
              >;

            const workspaces =
              await getDocs(
                collection(
                  db,
                  "Organisation",
                  nextOrganisationId,
                  "WorkSpace",
                ),
              );

            for (
              const workspaceDocument of
                workspaces.docs
            ) {
              const nextWorkspaceId =
                workspaceDocument.id;

              const workspaceData =
                workspaceDocument.data() as Record<
                  string,
                  unknown
                >;

              const postsSnapshot =
                await getDocs(
                  collection(
                    db,
                    "Organisation",
                    nextOrganisationId,
                    "WorkSpace",
                    nextWorkspaceId,
                    "PostOutreachPosts",
                  ),
                );

              const posts =
                postsSnapshot.docs.map(
                  (postDocument) =>
                    mapPostOutreachDocument(
                      postDocument,
                    ),
                );

              const drafts =
                posts.filter(
                  (post) =>
                    post.listStatus ===
                    "draft",
                ).length;

              const scheduled =
                posts.filter(
                  (post) =>
                    post.listStatus ===
                    "scheduled",
                ).length;

              const published =
                posts.filter(
                  (post) =>
                    post.listStatus ===
                    "published",
                ).length;

              const failed =
                posts.filter(
                  (post) =>
                    post.listStatus ===
                    "failed",
                ).length;

              const updatedAtMs =
                Math.max(
                  toMillis(
                    workspaceData.updatedAt,
                  ),
                  ...posts.map(
                    (post) =>
                      getPostOutreachActivityMs(
                        post,
                      ),
                  ),
                  0,
                );

              const explicitRunning =
                typeof workspaceData.postOutreachEnabled ===
                "boolean"
                  ? workspaceData.postOutreachEnabled
                  : null;

              nextBases.push({
                id:
                  `${nextOrganisationId}:${nextWorkspaceId}`,
                organisationId:
                  nextOrganisationId,
                workspaceId:
                  nextWorkspaceId,
                companyName:
                  adminPostCompanyName(
                    workspaceData,
                    organisationData,
                    nextWorkspaceId,
                  ),
                running:
                  explicitRunning ??
                  scheduled > 0,
                posts:
                  posts.length,
                drafts,
                scheduled,
                published,
                failed,
                upvotes:
                  posts.reduce(
                    (total, post) =>
                      total +
                      post.upvotes,
                    0,
                  ),
                comments:
                  posts.reduce(
                    (total, post) =>
                      total +
                      post.comments,
                    0,
                  ),
                updatedAtMs,
              });
            }
          }

          nextBases.sort(
            (first, second) =>
              second.updatedAtMs -
                first.updatedAtMs ||
              first.companyName.localeCompare(
                second.companyName,
              ),
          );

          if (!cancelled) {
            setBases(nextBases);
          }
        } catch (loadError) {
          console.error(
            "[Bantico Admin Post Outreach] Could not load all bases:",
            loadError,
          );

          if (!cancelled) {
            setBases([]);
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Could not load Post Outreach.",
            );
          }
        } finally {
          if (!cancelled) {
            setLoading(false);
          }
        }
      };

    void loadAllPostOutreach();

    return () => {
      cancelled = true;
    };
  }, [
    isInternalAdmin,
    adminRefreshKey,
  ]);

  const campaignBaseOptions =
    useMemo<CampaignBaseOption[]>(
      () =>
        bases.map((base) => ({
          organisationId:
            base.organisationId,
          workspaceId:
            base.workspaceId,
          name:
            base.companyName,
        })),
      [bases],
    );

  const visibleBases =
    useMemo(() => {
      const normalized =
        search
          .trim()
          .toLowerCase();

      if (!normalized) {
        return bases;
      }

      return bases.filter(
        (base) =>
          base.companyName
            .toLowerCase()
            .includes(normalized),
      );
    }, [bases, search]);

  const totals =
    useMemo(() => {
      const totalPosts =
        bases.reduce(
          (total, base) =>
            total +
            base.posts,
          0,
        );

      const scheduled =
        bases.reduce(
          (total, base) =>
            total +
            base.scheduled,
          0,
        );

      const published =
        bases.reduce(
          (total, base) =>
            total +
            base.published,
          0,
        );

      const failed =
        bases.reduce(
          (total, base) =>
            total +
            base.failed,
          0,
        );

      const activeBases =
        bases.filter(
          (base) =>
            base.running,
        ).length;

      const publishRate =
        totalPosts > 0
          ? (
              published /
              totalPosts
            ) * 100
          : 0;

      return {
        totalPosts,
        scheduled,
        published,
        failed,
        activeBases,
        publishRate,
      };
    }, [bases]);

  const allRunning =
    bases.length > 0 &&
    bases.every(
      (base) => base.running,
    );

  const setBaseRunning =
    async (
      event:
        React.MouseEvent<HTMLButtonElement>,
      base:
        AdminPostOutreachBase,
      nextRunning: boolean,
    ) => {
      event.preventDefault();
      event.stopPropagation();

      if (savingId) {
        return;
      }

      setSavingId(base.id);
      setError("");

      try {
        if (nextRunning) {
          await ensureAdminPostOutreachStarted(
            base.organisationId,
            base.workspaceId,
          );
        } else {
          await updateDoc(
            doc(
              db,
              "Organisation",
              base.organisationId,
              "WorkSpace",
              base.workspaceId,
            ),
            {
              postOutreachEnabled:
                false,
              updatedAt:
                serverTimestamp(),
            },
          );
        }

        setBases(
          (current) =>
            current.map(
              (candidate) =>
                candidate.id ===
                base.id
                  ? {
                      ...candidate,
                      running:
                        nextRunning,
                      updatedAtMs:
                        Date.now(),
                    }
                  : candidate,
            ),
        );
      } catch (saveError) {
        console.error(
          "[Bantico Admin Post Outreach] Could not update base:",
          saveError,
        );

        setError(
          saveError instanceof Error
            ? saveError.message
            : "Could not update Post Outreach.",
        );
      } finally {
        setSavingId("");
      }
    };

  const setAllRunning =
    async (
      event:
        React.MouseEvent<HTMLButtonElement>,
      nextRunning: boolean,
    ) => {
      event.preventDefault();
      event.stopPropagation();

      if (
        savingId ||
        bases.length === 0
      ) {
        return;
      }

      setSavingId("__all__");
      setError("");

      const results =
        await Promise.allSettled(
          bases.map(
            async (base) => {
              if (nextRunning) {
                await ensureAdminPostOutreachStarted(
                  base.organisationId,
                  base.workspaceId,
                );
              } else {
                await updateDoc(
                  doc(
                    db,
                    "Organisation",
                    base.organisationId,
                    "WorkSpace",
                    base.workspaceId,
                  ),
                  {
                    postOutreachEnabled:
                      false,
                    updatedAt:
                      serverTimestamp(),
                  },
                );
              }

              return base.id;
            },
          ),
        );

      const successfulIds =
        new Set(
          results
            .filter(
              (
                result,
              ): result is PromiseFulfilledResult<string> =>
                result.status ===
                "fulfilled",
            )
            .map(
              (result) =>
                result.value,
            ),
        );

      setBases(
        (current) =>
          current.map(
            (base) =>
              successfulIds.has(
                base.id,
              )
                ? {
                    ...base,
                    running:
                      nextRunning,
                    updatedAtMs:
                      Date.now(),
                  }
                : base,
          ),
      );

      const failures =
        results.filter(
          (result) =>
            result.status ===
            "rejected",
        );

      if (
        failures.length > 0
      ) {
        setError(
          `Could not update ${failures.length} ${
            failures.length === 1
              ? "base"
              : "bases"
          }.`,
        );
      }

      setSavingId("");
    };

  const openCampaignModal = () => {
    setCampaignModalResetKey(
      (current) => current + 1,
    );
    setCampaignModalOpen(true);
  };

  const closeCampaignModal = () => {
    setCampaignModalOpen(false);
  };

  const openBase =
    (
      base:
        AdminPostOutreachBase,
    ) => {
      const entered =
        enterCustomerBase({
          organisationId:
            base.organisationId,
          workspaceId:
            base.workspaceId,
          companyName:
            base.companyName,
        });

      if (!entered) {
        return;
      }

      router.push(
        "/post-outreach",
      );
    };

  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html:
            adminPostOutreachCss,
        }}
      />

      <main className="admin-post-page">
        <header className="admin-post-header">
          <div>
            <h1 className="admin-post-title">
              Post Outreach
            </h1>

            <p className="admin-post-subtitle">
              Monitor Reddit post outreach across all customer bases.
            </p>
          </div>

          <button
            type="button"
            className="admin-post-create-button"
            onClick={openCampaignModal}
            disabled={
              !currentUser ||
              !isInternalAdmin ||
              campaignBaseOptions.length === 0
            }
          >
            <span aria-hidden="true">+</span>
            Create campaign
          </button>
        </header>

        <div className="admin-post-summary-copy">
          <span>
            <strong>
              {totals.activeBases}
            </strong>{" "}
            active bases
          </span>

          <span>
            <strong>
              {totals.totalPosts}
            </strong>{" "}
            posts
          </span>

          <span>
            <strong>
              {totals.scheduled}
            </strong>{" "}
            scheduled
          </span>

          <span>
            <strong>
              {totals.published}
            </strong>{" "}
            published
          </span>

          <span>
            <strong>
              {totals.publishRate.toFixed(
                totals.publishRate %
                    1 ===
                  0
                  ? 0
                  : 1,
              )}%
            </strong>{" "}
            publish rate
          </span>
        </div>

        <section className="admin-post-cards">
          {[
            {
              label:
                "Active bases",
              value:
                totals.activeBases,
            },
            {
              label:
                "Total posts",
              value:
                totals.totalPosts,
            },
            {
              label:
                "Scheduled",
              value:
                totals.scheduled,
            },
            {
              label:
                "Published",
              value:
                totals.published,
            },
            {
              label:
                "Failed",
              value:
                totals.failed,
            },
            {
              label:
                "Publish rate",
              value:
                `${totals.publishRate.toFixed(
                  totals.publishRate %
                      1 ===
                    0
                    ? 0
                    : 1,
                )}%`,
            },
          ].map((card) => (
            <div
              className="admin-post-card"
              key={card.label}
            >
              <div className="admin-post-card-label">
                {card.label}
              </div>

              <div className="admin-post-card-value">
                {card.value}
              </div>
            </div>
          ))}
        </section>

        <section className="admin-post-section">
          <div className="admin-post-section-heading">
            <div>
              <h2 className="admin-post-section-title">
                All post outreach
              </h2>

              <p className="admin-post-section-copy">
                Post activity grouped by customer base.
              </p>
            </div>

            <span className="admin-post-count">
              {visibleBases.length}{" "}
              {visibleBases.length === 1
                ? "base"
                : "bases"}
            </span>
          </div>

          <div className="admin-post-toolbar">
            <input
              className="admin-post-search"
              value={search}
              onChange={(event) =>
                setSearch(
                  event.target.value,
                )
              }
              placeholder="Search customer base"
              aria-label="Search Post Outreach"
            />

            <div className="admin-post-global">
              <span className="admin-post-global-label">
                All companies
              </span>

              <div
                className="admin-post-switch"
                role="group"
                aria-label="All company Post Outreach control"
              >
                <span
                  className={`admin-post-switch-pill ${
                    allRunning
                      ? "run"
                      : "stop"
                  }`}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  className={`admin-post-switch-button ${
                    allRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllRunning(
                      event,
                      true,
                    )
                  }
                  aria-pressed={
                    allRunning
                  }
                  aria-label="Start Post Outreach for all companies"
                  title="Start Post Outreach for all companies"
                >
                  <Play
                    className="h-[14px] w-[14px]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className={`admin-post-switch-button ${
                    !allRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllRunning(
                      event,
                      false,
                    )
                  }
                  aria-pressed={
                    !allRunning
                  }
                  aria-label="Stop Post Outreach for all companies"
                  title="Stop Post Outreach for all companies"
                >
                  <Square
                    className="h-[13px] w-[13px]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>
          </div>

          {error ? (
            <div className="admin-post-error">
              {error}
            </div>
          ) : null}

          <div className="admin-post-table">
            <div className="admin-post-head">
              <span>Base</span>
              <span>Posts</span>
              <span>Scheduled</span>
              <span>Published</span>
              <span>Failed</span>
              <span>Upvotes</span>
              <span>Comments</span>
              <span>Last active</span>
              <span>Control</span>
            </div>

            {loading ? (
              <div className="admin-post-empty">
                Loading Post Outreach…
              </div>
            ) : visibleBases.length ===
              0 ? (
              <div className="admin-post-empty">
                No customer bases found.
              </div>
            ) : (
              visibleBases.map(
                (base) => (
                  <div
                    className="admin-post-row"
                    key={base.id}
                    role="button"
                    tabIndex={0}
                    onClick={() =>
                      openBase(base)
                    }
                    onKeyDown={(event) => {
                      if (
                        event.key ===
                          "Enter" ||
                        event.key === " "
                      ) {
                        event.preventDefault();
                        openBase(base);
                      }
                    }}
                  >
                    <span className="admin-post-name">
                      {base.companyName}
                    </span>

                    <span className="admin-post-number">
                      {base.posts}
                    </span>

                    <span className="admin-post-number">
                      {base.scheduled}
                    </span>

                    <span className="admin-post-number">
                      {base.published}
                    </span>

                    <span className="admin-post-number">
                      {base.failed}
                    </span>

                    <span className="admin-post-number">
                      {base.upvotes}
                    </span>

                    <span className="admin-post-number">
                      {base.comments}
                    </span>

                    <span className="admin-post-muted">
                      {adminPostAge(
                        base.updatedAtMs,
                      )}
                    </span>

                    <div
                      className="admin-post-switch"
                      role="group"
                      aria-label={`${base.companyName} Post Outreach control`}
                      onClick={(event) =>
                        event.stopPropagation()
                      }
                    >
                      <span
                        className={`admin-post-switch-pill ${
                          base.running
                            ? "run"
                            : "stop"
                        }`}
                        aria-hidden="true"
                      />

                      <button
                        type="button"
                        className={`admin-post-switch-button ${
                          base.running
                            ? "active"
                            : ""
                        }`}
                        disabled={
                          savingId ===
                            base.id ||
                          savingId ===
                            "__all__"
                        }
                        onClick={(event) =>
                          void setBaseRunning(
                            event,
                            base,
                            true,
                          )
                        }
                        aria-pressed={
                          base.running
                        }
                        aria-label={`Start Post Outreach for ${base.companyName}`}
                        title={`Start Post Outreach for ${base.companyName}`}
                      >
                        <Play
                          className="h-[14px] w-[14px]"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        className={`admin-post-switch-button ${
                          !base.running
                            ? "active"
                            : ""
                        }`}
                        disabled={
                          savingId ===
                            base.id ||
                          savingId ===
                            "__all__"
                        }
                        onClick={(event) =>
                          void setBaseRunning(
                            event,
                            base,
                            false,
                          )
                        }
                        aria-pressed={
                          !base.running
                        }
                        aria-label={`Stop Post Outreach for ${base.companyName}`}
                        title={`Stop Post Outreach for ${base.companyName}`}
                      >
                        <Square
                          className="h-[13px] w-[13px]"
                          strokeWidth={1.8}
                          aria-hidden="true"
                        />
                      </button>
                    </div>
                  </div>
                ),
              )
            )}
          </div>
        </section>
      </main>

      <CreateCampaignModal
        key={`admin-post-create-campaign-${campaignModalResetKey}`}
        open={campaignModalOpen}
        hasCampaigns={false}
        canEdit={
          Boolean(
            currentUser &&
            isInternalAdmin,
          )
        }
        user={currentUser}
        organisationId=""
        workspaceId=""
        workspaceReady={true}
        allowBaseSelection={true}
        baseOptions={campaignBaseOptions}
        initialBaseKey=""
        role="admin"
        accessScope="workspace"
        resetKey={campaignModalResetKey}
        onClose={closeCampaignModal}
        onCreated={() => {
          setCampaignModalOpen(false);
          setCampaignModalResetKey(
            (current) => current + 1,
          );
          setAdminRefreshKey(
            (current) => current + 1,
          );
        }}
      />
    </>
  );
}

function CustomerPostOutreachPage() {
  const {
    user: currentUser,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext =
    useMemo<BanticoWorkspaceContext | null>(() => {
      const resolvedOrganisationId =
        cleanWorkspaceId(organisationId);

      const resolvedWorkspaceId =
        cleanWorkspaceId(workspaceId);

      if (
        !resolvedOrganisationId ||
        !resolvedWorkspaceId
      ) {
        return null;
      }

      return {
        organisationId:
          resolvedOrganisationId,
        workspaceId:
          resolvedWorkspaceId,
      };
    }, [
      organisationId,
      workspaceId,
    ]);

  useEffect(() => {
    setAcquisitionRunning(false);
    setPostOutreachCommunitiesLoading(false);
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const currentUserId =
    currentUser?.uid ?? null;

  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<CampaignPeriod>("24 hours");
  const [acquisitionRunning, setAcquisitionRunning] = useState(false);
  const [postOutreachCommunitiesLoading, setPostOutreachCommunitiesLoading] =
    useState(false);
  const [filter, setFilter] = useState<"all" | PostOutreachListStatus>("all");
  const [postSort, setPostSort] = useState<"latest" | "oldest">("latest");
  const [postFilterMenuOpen, setPostFilterMenuOpen] = useState(false);
  const postFilterMenuRef = useRef<HTMLDivElement | null>(null);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] = useState(0);
  const [selectedDraft, setSelectedDraft] = useState<DraftPost | null>(null);
  const [postOutreachPosts, setPostOutreachPosts] = useState<PostOutreachListItem[]>([]);
  const [redditProfiles, setRedditProfiles] = useState<RedditProfile[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [payments, setPayments] =
    useState<CampaignPayment[]>([]);
  const [campaignLeadProfiles, setCampaignLeadProfiles] =
    useState<CampaignLeadProfile[]>([]);

  const [
    campaignLocalLeadsByCampaign,
    setCampaignLocalLeadsByCampaign,
  ] = useState<Record<string, CampaignLeadProfile[]>>({});

  const [
    campaignCompletionByCampaign,
    setCampaignCompletionByCampaign,
  ] = useState<Record<string, CampaignOutreachCompletion>>({});

  const [
    campaignChatActivity,
    setCampaignChatActivity,
  ] = useState<
    Record<string, CampaignChatActivity>
  >({});

  useEffect(() => {
    if (!postFilterMenuOpen) return;

    const closePostFilterMenu = (
      event: MouseEvent,
    ) => {
      if (
        !postFilterMenuRef.current?.contains(
          event.target as Node,
        )
      ) {
        setPostFilterMenuOpen(false);
      }
    };

    document.addEventListener(
      "mousedown",
      closePostFilterMenu,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        closePostFilterMenu,
      );
    };
  }, [postFilterMenuOpen]);

  useEffect(() => {
    /*
     * WorkspaceContext is the single source of truth.
     * Switching customer bases clears the previous customer's live state
     * before the existing workspace-scoped listeners attach again.
     */
    setPostOutreachPosts([]);
    setRedditProfiles([]);
    setCampaigns([]);
    setPayments([]);
    setCampaignLeadProfiles([]);
    setCampaignLocalLeadsByCampaign({});
    setCampaignCompletionByCampaign({});
    setCampaignChatActivity({});
    setSelectedDraft(null);

    if (
      workspaceLoading ||
      !currentUser ||
      !workspaceContext
    ) {
      return;
    }
  }, [
    currentUserId,
    workspaceLoading,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceContext?.organisationId ||
      !workspaceContext?.workspaceId
    ) {
      setPostOutreachPosts([]);
      return;
    }

    const postsRef = collection(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "PostOutreachPosts",
    );

    return onSnapshot(
      postsRef,
      (snapshot) => {
        const nextPosts = snapshot.docs
          .map(mapPostOutreachDocument)
          .sort((a, b) => {
            const aTime = getPostOutreachActivityMs(a);
            const bTime = getPostOutreachActivityMs(b);
            return bTime - aTime;
          });

        setPostOutreachPosts(nextPosts);
      },
      (error) => {
        console.error(
          "Could not load Post Outreach posts:",
          error,
        );
      },
    );
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !currentUser ||
      !workspaceContext
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;

    const runSync = async () => {
      if (
        disposed ||
        syncInFlight ||
        document.visibilityState ===
          "hidden"
      ) {
        return;
      }

      syncInFlight = true;

      try {
        await callRedditChatSync(
          currentUser,
          workspaceContext,
        );
      } catch (error) {
        console.error(
          "Could not sync Reddit chats from Zernio:",
          error,
        );
      } finally {
        syncInFlight = false;
      }
    };

    const handleFocus = () => {
      void runSync();
    };

    const handleVisibilityChange =
      () => {
        if (
          document.visibilityState ===
          "visible"
        ) {
          void runSync();
        }
      };

    void runSync();

    const intervalId =
      window.setInterval(
        () => {
          void runSync();
        },
        CAMPAIGNS_SYNC_INTERVAL_MS,
      );

    window.addEventListener(
      "focus",
      handleFocus,
    );

    document.addEventListener(
      "visibilitychange",
      handleVisibilityChange,
    );

    return () => {
      disposed = true;

      window.clearInterval(
        intervalId,
      );

      window.removeEventListener(
        "focus",
        handleFocus,
      );

      document.removeEventListener(
        "visibilitychange",
        handleVisibilityChange,
      );
    };
  }, [
    currentUser,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setRedditProfiles([]);
      setCampaignChatActivity({});
      return;
    }

    const chatsReference = collection(
      getWorkspaceRef(workspaceContext),
      "redditChats",
    );

    const messageUnsubscribes =
      new Map<
        string,
        () => void
      >();

    const clearMessageListeners =
      () => {
        messageUnsubscribes.forEach(
          (unsubscribe) =>
            unsubscribe(),
        );

        messageUnsubscribes.clear();
      };

    const unsubscribeChats =
      onSnapshot(
        chatsReference,
        (snapshot) => {
          clearMessageListeners();

          const profiles = snapshot.docs
            .map(mapRedditProfileDocument)
            .filter(
              (profile) =>
                !isRedditSystemProfile(
                  profile,
                ),
            )
            .sort(
              (first, second) =>
                second.lastActivityAt -
                  first.lastActivityAt ||
                first.id.localeCompare(
                  second.id,
                ),
            );

          setRedditProfiles(
            profiles,
          );

          const liveChatIds =
            new Set(
              snapshot.docs.map(
                (document) =>
                  document.id,
              ),
            );

          snapshot.docs.forEach(
            (chatDocument) => {
              const data =
                chatDocument.data();

              const username =
                normalizeRedditUsername(
                  readString(
                    data.participantUsername,
                  ) ||
                  readString(
                    data.participantName,
                  ) ||
                  readString(
                    data.participantId,
                  ) ||
                  readString(
                    data.redditUsername,
                  ) ||
                  readString(
                    data.username,
                  ),
                );

              if (!username) {
                return;
              }

              const meta = {
                chatId:
                  chatDocument.id,
                username,
                avatarUrl:
                  extractStoredAvatarUrl(
                    data,
                  ),
                campaignId:
                  readString(
                    data.campaignId,
                  ),
                leadId:
                  readString(
                    data.leadId,
                  ),
                intent:
                  readString(
                    data.intent ||
                    data.intentLabel ||
                    data.replyIntent ||
                    data.classification ||
                    data.status,
                  ),
              };

              setCampaignChatActivity(
                (current) => ({
                  ...current,
                  [chatDocument.id]: {
                    ...meta,
                    messages:
                      current[
                        chatDocument.id
                      ]?.messages ||
                      [],
                  },
                }),
              );

              const unsubscribeMessages =
                onSnapshot(
                  collection(
                    chatDocument.ref,
                    "messages",
                  ),
                  (
                    messagesSnapshot,
                  ) => {
                    const messages =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDocument,
                          ) =>
                            mapCampaignChatMessage(
                              messageDocument.id,
                              messageDocument.data(),
                            ),
                        )
                        .filter(
                          (
                            message,
                          ): message is CampaignChatMessage =>
                            message !==
                            null,
                        )
                        .sort(
                          (
                            first,
                            second,
                          ) =>
                            first.atMs -
                            second.atMs,
                        );

                    setCampaignChatActivity(
                      (current) => ({
                        ...current,
                        [chatDocument.id]: {
                          ...meta,
                          messages,
                        },
                      }),
                    );
                  },
                  (error) => {
                    console.error(
                      `Could not load Reddit messages for u/${username}:`,
                      error,
                    );
                  },
                );

              messageUnsubscribes.set(
                chatDocument.id,
                unsubscribeMessages,
              );
            },
          );

          setCampaignChatActivity(
            (current) =>
              Object.fromEntries(
                Object.entries(
                  current,
                ).filter(
                  ([chatId]) =>
                    liveChatIds.has(
                      chatId,
                    ),
                ),
              ),
          );
        },
        (error) => {
          console.error(
            "Could not load Reddit profiles:",
            error,
          );

          setRedditProfiles([]);
          setCampaignChatActivity({});
        },
      );

    return () => {
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCampaigns([]);
      return;
    }

    const campaignsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Campaigns",
    );

    return onSnapshot(
      campaignsReference,
      (snapshot) => {
        const nextCampaigns = snapshot.docs
          .map(mapCampaignDocument)
          .sort(
            (first, second) =>
              second.updatedAtMs - first.updatedAtMs ||
              first.name.localeCompare(second.name),
          );

        setCampaigns(nextCampaigns);
      },
      (error) => {
        console.error("Could not load real Bantico campaigns:", error);
        setCampaigns([]);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext
    ) {
      setPayments([]);
      return;
    }

    const paymentsReference =
      collection(
        getWorkspaceRef(
          workspaceContext,
        ),
        "Payments",
      );

    return onSnapshot(
      paymentsReference,
      (snapshot) => {
        const nextPayments =
          snapshot.docs
            .map(
              (document) =>
                mapCampaignPayment(
                  document.id,
                  document.data() as Record<
                    string,
                    unknown
                  >,
                ),
            )
            .filter(
              (
                payment,
              ): payment is CampaignPayment =>
                payment !== null,
            )
            .sort(
              (
                first,
                second,
              ) =>
                first.paidAtMs -
                second.paidAtMs,
            );

        setPayments(
          nextPayments,
        );
      },
      (error) => {
        console.debug(
          "Could not load campaign revenue Payments yet:",
          error,
        );

        setPayments([]);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!currentUserId || !workspaceContext) {
      setCampaignLeadProfiles([]);
      return;
    }

    const leadsReference = collection(
      getWorkspaceRef(workspaceContext),
      "Leads",
    );

    return onSnapshot(
      leadsReference,
      (snapshot) => {
        const profiles = snapshot.docs
          .map((document) => mapCampaignLeadDocument(document))
          .filter(Boolean) as CampaignLeadProfile[];

        setCampaignLeadProfiles(profiles);
      },
      (error) => {
        console.error("Could not load campaign lead profiles:", error);
        setCampaignLeadProfiles([]);
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  /*
   * Campaign completion source of truth:
   *
   * /Organisation/{OrganisationId}
   * /WorkSpace/{WorkSpaceId}
   * /Campaigns/{CampaignId}
   * /Leads/{LeadId}
   *
   * IMPORTANT:
   * Outreach contains only messages that have already been sent. After the
   * first successful DM it therefore contains exactly one "sent" document,
   * which must NOT make a multi-lead campaign complete.
   *
   * A campaign is complete only when EVERY campaign-local Lead has reached a
   * terminal outreachStatus. Pending, sending, rate-limited, blocked, or
   * unknown-send Leads keep the campaign active/paused for later processing.
   */
  useEffect(() => {
    if (!currentUserId || !workspaceContext || campaigns.length === 0) {
      setCampaignCompletionByCampaign({});
      return;
    }

    const terminalStatuses = new Set([
      "sent",
      "replied",
      "interested",
      "failed",
      "skipped",
    ]);

    const unsubscribers = campaigns.map((campaign) => {
      const campaignLeadsReference = collection(
        getWorkspaceRef(workspaceContext),
        "Campaigns",
        campaign.id,
        "Leads",
      );

      return onSnapshot(
        campaignLeadsReference,
        (snapshot) => {
          const statuses = snapshot.docs.map((document) => {
            const data = document.data() as DocumentData;

            return readString(
              data.outreachStatus,
            ).toLowerCase() || "not_started";
          });

          const total = statuses.length;
          const finished = statuses.filter(
            (status) => terminalStatuses.has(status),
          ).length;

          const complete =
            total > 0 &&
            statuses.every(
              (status) => terminalStatuses.has(status),
            );

          setCampaignCompletionByCampaign((current) => ({
            ...current,
            [campaign.id]: {
              loaded: true,
              total,
              sent: finished,
              complete,
            },
          }));

          console.debug(
            "[Bantico Campaigns] Lead completion check",
            {
              campaignId: campaign.id,
              campaignLeadDocuments: total,
              finishedCampaignLeads: finished,
              statuses,
              complete,
            },
          );
        },
        (error) => {
          console.error(
            `Could not load campaign Leads for ${campaign.id}:`,
            error,
          );
        },
      );
    });

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    campaigns,
  ]);

  const campaignsWithRealOutcomes =
    useMemo<Campaign[]>(
      () => {
        const leadsById =
          new Map(
            campaignLeadProfiles.map(
              (lead) => [
                lead.id,
                lead,
              ],
            ),
          );

        const leadsByUsername =
          new Map(
            campaignLeadProfiles.map(
              (lead) => [
                lead.username.toLowerCase(),
                lead,
              ],
            ),
          );

        const repliedByCampaign =
          new Map<
            string,
            Set<string>
          >();

        const interestedByCampaign =
          new Map<
            string,
            Set<string>
          >();

        const meetingsByCampaign =
          new Map<
            string,
            Set<string>
          >();

        Object.values(
          campaignChatActivity,
        ).forEach(
          (chat) => {
            const lead =
              (
                chat.leadId
                  ? leadsById.get(
                      chat.leadId,
                    )
                  : undefined
              ) ||
              leadsByUsername.get(
                chat.username.toLowerCase(),
              );

            if (
              !lead ||
              !lead.campaignId
            ) {
              return;
            }

            if (
              chat.leadId &&
              chat.leadId !==
                lead.id
            ) {
              return;
            }

            if (
              chat.campaignId &&
              chat.campaignId !==
                lead.campaignId
            ) {
              return;
            }

            const campaignSendAtMs =
              chat.messages
                .filter(
                  (message) =>
                    message.direction ===
                      "outgoing" &&
                    (
                      message.source ===
                        "campaign_outreach" ||
                      message.campaignId ===
                        lead.campaignId ||
                      message.leadId ===
                        lead.id
                    ),
                )
                .map(
                  (message) =>
                    message.atMs,
                )
                .sort(
                  (
                    first,
                    second,
                  ) =>
                    first -
                    second,
                )[0] ||
              lead.outreachSentAtMs ||
              0;

            const replyMessages =
              chat.messages.filter(
                (message) =>
                  message.direction ===
                    "incoming" &&
                  (
                    !campaignSendAtMs ||
                    message.atMs >=
                      campaignSendAtMs
                  ),
              );

            const hasReply =
              replyMessages.length > 0;

            if (!hasReply) {
              return;
            }

            const campaignId =
              lead.campaignId;

            const repliedSet =
              repliedByCampaign.get(
                campaignId,
              ) ||
              new Set<string>();

            repliedSet.add(
              lead.id,
            );

            repliedByCampaign.set(
              campaignId,
              repliedSet,
            );

            const outcome =
              realCampaignOutcomeStatus(
                lead,
                chat,
                replyMessages,
              );

            if (
              outcome ===
                "interested" ||
              outcome ===
                "meeting"
            ) {
              const interestedSet =
                interestedByCampaign.get(
                  campaignId,
                ) ||
                new Set<string>();

              interestedSet.add(
                lead.id,
              );

              interestedByCampaign.set(
                campaignId,
                interestedSet,
              );
            }

            if (
              outcome ===
              "meeting"
            ) {
              const meetingSet =
                meetingsByCampaign.get(
                  campaignId,
                ) ||
                new Set<string>();

              meetingSet.add(
                lead.id,
              );

              meetingsByCampaign.set(
                campaignId,
                meetingSet,
              );
            }
          },
        );

        return campaigns.map(
          (campaign): Campaign => {
            const completionCheck =
              campaignCompletionByCampaign[
                campaign.id
              ];

            const finishedByLeadState =
              completionCheck?.complete ===
              true;

            const resolvedStatus: CampaignStatus =
              campaign.status === "completed" ||
              finishedByLeadState
                ? "completed"
                : campaign.status;

            return {
              ...campaign,
              status: resolvedStatus,
              replies:
                repliedByCampaign.get(
                  campaign.id,
                )?.size || 0,
              interested:
                interestedByCampaign.get(
                  campaign.id,
                )?.size || 0,
              meetings:
                meetingsByCampaign.get(
                  campaign.id,
                )?.size || 0,
            };
          },
        );
      },
      [
        campaigns,
        campaignLeadProfiles,
        campaignCompletionByCampaign,
        campaignChatActivity,
      ],
    );

  useEffect(() => {
    if (!workspaceContext) return;

    const rawStatusByCampaignId =
      new Map(
        campaigns.map((campaign) => [
          campaign.id,
          campaign.status,
        ]),
      );

    const newlyCompleted =
      campaignsWithRealOutcomes.filter(
        (campaign) =>
          campaign.status ===
            "completed" &&
          rawStatusByCampaignId.get(
            campaign.id,
          ) !== "completed",
      );

    if (newlyCompleted.length === 0) {
      return;
    }

    void Promise.all(
      newlyCompleted.map(
        async (campaign) => {
          try {
            await updateDoc(
              doc(
                db,
                "Organisation",
                workspaceContext.organisationId,
                "WorkSpace",
                workspaceContext.workspaceId,
                "Campaigns",
                campaign.id,
              ),
              {
                status: "completed",
                active: false,
                automationEnabled: false,
                outreachEnabled: false,
                completionReason:
                  "all_campaign_leads_finished",
                completedAt:
                  serverTimestamp(),
                updatedAt:
                  serverTimestamp(),
              },
            );
          } catch (error) {
            console.error(
              `Could not mark campaign ${campaign.id} completed:`,
              error,
            );
          }
        },
      ),
    );
  }, [
    campaigns,
    campaignsWithRealOutcomes,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const profilesForCampaign = (campaignId: string) => {
    return campaignLeadProfiles
      .filter((profile) => profile.campaignId === campaignId)
      .sort(
        (first, second) =>
          second.lastActivityAt - first.lastActivityAt,
      )
      .slice(0, 3)
      .map((leadProfile) => {
        const chatProfile = redditProfiles.find(
          (profile) =>
            profile.username.toLowerCase() ===
            leadProfile.username.toLowerCase(),
        );

        return {
          ...leadProfile,
          avatarUrl:
            leadProfile.avatarUrl ||
            chatProfile?.avatarUrl,
        };
      });
  };

  const openCampaignModal = () => {
    setCampaignModalResetKey((current) => current + 1);
    setCampaignModalOpen(true);
  };

  const closeCampaignModal = () => {
    setCampaignModalOpen(false);
  };

  const workspaceReady = Boolean(
    !workspaceLoading &&
      currentUser &&
      workspaceContext?.organisationId &&
      workspaceContext?.workspaceId
  );

  const runPostOutreachCommunityDiscovery = async () => {
    if (
      !workspaceReady ||
      !currentUser ||
      !workspaceContext ||
      postOutreachCommunitiesLoading
    ) {
      return;
    }

    const communityDiscoveryRef = doc(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "PostOutreach",
      "communityDiscovery",
    );

    try {
      /*
       * Reuse the workspace's saved discovery result first.
       * This preserves the previous behavior and prevents a switch click from
       * spending provider/OpenAI credits again when communities already exist.
       */
      const cachedSnapshot =
        await getDoc(
          communityDiscoveryRef,
        );

      if (cachedSnapshot.exists()) {
        const cached =
          cachedSnapshot.data() as Record<
            string,
            unknown
          >;

        if (
          Array.isArray(
            cached.communities,
          ) &&
          cached.communities.length > 0
        ) {
          setAcquisitionRunning(true);
          return;
        }
      }

      setPostOutreachCommunitiesLoading(
        true,
      );
      setAcquisitionRunning(true);

      const functions = getFunctions(
        auth.app,
        "europe-west1",
      );

      const findCommunities =
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          {
            success?: boolean;
            communities?: unknown[];
          }
        >(
          functions,
          "findPostOutreachCommunities",
          {
            timeout: 330_000,
          },
        );

      await findCommunities({
        organisationId:
          workspaceContext.organisationId,
        workspaceId:
          workspaceContext.workspaceId,
      });
    } catch (error) {
      console.error(
        "[Bantico Post Outreach] Community discovery failed:",
        error,
      );
      setAcquisitionRunning(false);
    } finally {
      setPostOutreachCommunitiesLoading(
        false,
      );
    }
  };

  const campaignChartRange =
    useMemo(
      () =>
        getCampaignPeriodRange(
          period,
        ),
      [period],
    );

  const visiblePosts = useMemo<PostOutreachListItem[]>(() => {
    const q = query.trim().toLowerCase();

    return postOutreachPosts
      .filter((post) => {
        const matchesFilter =
          filter === "all" ||
          post.listStatus === filter;

        const matchesQuery =
          !q ||
          post.title.toLowerCase().includes(q) ||
          post.body.toLowerCase().includes(q) ||
          post.subreddit.toLowerCase().includes(q) ||
          post.postTypeLabel.toLowerCase().includes(q) ||
          post.postType.toLowerCase().includes(q);

        return matchesFilter && matchesQuery;
      })
      .sort((first, second) => {
        const firstActivity =
          getPostOutreachActivityMs(first);
        const secondActivity =
          getPostOutreachActivityMs(second);

        return postSort === "oldest"
          ? firstActivity - secondActivity
          : secondActivity - firstActivity;
      });
  }, [
    postOutreachPosts,
    query,
    filter,
    postSort,
  ]);

  const firstPostStatusPosition =
    filter === "draft"
      ? 1
      : filter === "scheduled"
        ? 2
        : 0;

  const secondPostStatusPosition =
    filter === "failed"
      ? 1
      : 0;

  const draftPosts = visiblePosts.filter(
    (post) => post.listStatus === "draft",
  );
  const scheduledPosts = visiblePosts.filter(
    (post) => post.listStatus === "scheduled",
  );
  const publishedPosts = visiblePosts.filter(
    (post) => post.listStatus === "published",
  );
  const failedPosts = visiblePosts.filter(
    (post) => post.listStatus === "failed",
  );

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />

      <div className="v-page">
        <div className="v-root">

          <main className="page-body">
            <PostOutreachDashboard
              posts={postOutreachPosts}
              period={period}
              setPeriod={setPeriod}
              onCreateDraft={openCampaignModal}
              onOpenPost={setSelectedDraft}
              acquisitionRunning={acquisitionRunning}
              acquisitionLoading={postOutreachCommunitiesLoading}
              workspaceReady={workspaceReady}
              onRunAcquisition={() => {
                void runPostOutreachCommunityDiscovery();
              }}
              onStopAcquisition={() => {
                setAcquisitionRunning(false);
              }}
            />

            <section className="post-posts-section">
              <div className="post-posts-toolbar">
                <h2 className="post-posts-title">
                  Posts
                </h2>

                <span className="post-posts-count">
                  {visiblePosts.length}{" "}
                  {visiblePosts.length === 1
                    ? "post"
                    : "posts"}
                </span>
              </div>

              <div className="post-posts-tools">
                <div className="search-wrap">
                  <span className="search-icon">
                    <SearchIcon />
                  </span>

                  <input
                    className="search-input"
                    value={query}
                    onChange={(event) =>
                      setQuery(
                        event.target.value,
                      )
                    }
                    placeholder=""
                    aria-label="Search posts"
                  />
                </div>

                <div className="post-posts-controls">
                  <div className="post-status-segment post-status-three">
                    <span
                      className={`post-status-pill pos-${firstPostStatusPosition}`}
                      aria-hidden="true"
                    />

                    <button
                      type="button"
                      title="All posts"
                      aria-label="All posts"
                      className={`post-status-button ${
                        filter === "all" ||
                        filter === "published" ||
                        filter === "failed"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "all",
                        )
                      }
                    >
                      <Layers3 />
                    </button>

                    <button
                      type="button"
                      title="Drafts"
                      aria-label="Draft posts"
                      className={`post-status-button ${
                        filter === "draft"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "draft",
                        )
                      }
                    >
                      <FileText />
                    </button>

                    <button
                      type="button"
                      title="Scheduled"
                      aria-label="Scheduled posts"
                      className={`post-status-button ${
                        filter === "scheduled"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "scheduled",
                        )
                      }
                    >
                      <CalendarDays />
                    </button>
                  </div>

                  <div className="post-status-segment post-status-two">
                    <span
                      className={`post-status-pill pos-${secondPostStatusPosition}`}
                      aria-hidden="true"
                    />

                    <button
                      type="button"
                      title="Published"
                      aria-label="Published posts"
                      className={`post-status-button ${
                        filter === "published"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "published",
                        )
                      }
                    >
                      <CircleCheck />
                    </button>

                    <button
                      type="button"
                      title="Failed"
                      aria-label="Failed posts"
                      className={`post-status-button ${
                        filter === "failed"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "failed",
                        )
                      }
                    >
                      <CircleX />
                    </button>
                  </div>

                  <div
                    className="post-filter-wrap"
                    ref={postFilterMenuRef}
                  >
                    <button
                      type="button"
                      className={`post-filter-button ${
                        postFilterMenuOpen
                          ? "active"
                          : ""
                      }`}
                      aria-label="Sort posts"
                      aria-haspopup="menu"
                      aria-expanded={
                        postFilterMenuOpen
                      }
                      title="Sort posts"
                      onClick={() =>
                        setPostFilterMenuOpen(
                          (open) =>
                            !open,
                        )
                      }
                    >
                      <FilterIcon />
                    </button>

                    {postFilterMenuOpen ? (
                      <div
                        className="post-filter-menu"
                        role="menu"
                        aria-label="Sort posts"
                      >
                        <div className="post-filter-menu-group">
                          <div className="post-filter-menu-label">
                            Sort by
                          </div>

                          {(
                            [
                              [
                                "latest",
                                "Latest first",
                              ],
                              [
                                "oldest",
                                "Oldest first",
                              ],
                            ] as const
                          ).map(
                            ([
                              value,
                              label,
                            ]) => (
                              <button
                                type="button"
                                role="menuitem"
                                key={value}
                                className="post-filter-menu-item"
                                onClick={() => {
                                  setPostSort(
                                    value,
                                  );
                                  setPostFilterMenuOpen(
                                    false,
                                  );
                                }}
                              >
                                <span>
                                  {label}
                                </span>

                                {postSort ===
                                value ? (
                                  <span
                                    className="post-filter-selected-dot"
                                    aria-hidden="true"
                                  />
                                ) : null}
                              </button>
                            ),
                          )}
                        </div>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>

              <div className="post-table">
                <div className="post-table-head">
                  <span>Post</span>
                  <span>Community</span>
                  <span>Status</span>
                  <span>Upvotes</span>
                  <span>Comments</span>
                  <span>When</span>
                  <span />
                </div>

                {visiblePosts.map((post) => (
                  <PostOutreachRow
                    key={post.id}
                    post={post}
                    onOpen={setSelectedDraft}
                    workspaceContext={workspaceContext}
                  />
                ))}

                {visiblePosts.length === 0 ? (
                  <div className="post-table-empty">
                    {workspaceReady ? "No posts found" : "Loading posts…"}
                  </div>
                ) : null}
              </div>
            </section>
          </main>
        </div>
      </div>

      <DraftPostPanel
        key={`draft-post-panel-${campaignModalResetKey}-${selectedDraft?.id ?? "new"}`}
        open={campaignModalOpen || Boolean(selectedDraft)}
        createMode={campaignModalOpen && !selectedDraft}
        draft={selectedDraft}
        workspaceContext={workspaceContext}
        onClose={() => {
          setCampaignModalOpen(false);
          setSelectedDraft(null);
        }}
        onCreated={(draft) => {
          setCampaignModalOpen(false);
          setSelectedDraft(draft);
          setCampaignModalResetKey((current) => current + 1);
        }}
      />
    </>
  );
}


export default function DraftsPage() {
  const {
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  if (
    isInternalAdmin &&
    !isAdminCustomerMode
  ) {
    return (
      <AdminPostOutreachOverview />
    );
  }

  return (
    <CustomerPostOutreachPage />
  );
}

