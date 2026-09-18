"use client";



import React, { useEffect, useMemo, useRef, useState } from "react";
import { Liveline, type LivelinePoint, type LivelineSeries } from "liveline";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import {
  CircleCheck,
  EllipsisVertical,
  Layers3,
  Loader2,
  Pause,
  Play,
} from "lucide-react";
import { type User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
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

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import CreateCampaignModal from "./CreateCampaignModal";

type CampaignStatus = "active" | "paused" | "completed";

type Campaign = {
  id: string;
  name: string;
  description: string;
  status: CampaignStatus;
  channel?: string;
  leads: number;
  sent: number;
  replies: number;
  interested: number;
  meetings: number;
  lastActive: string;
  updatedAtMs: number;
};

/*
 * Website screenshot mode
 * -----------------------
 * Keep this true while taking marketing screenshots. It swaps only the
 * campaigns rendered by this page for polished demo data; your Firestore
 * listeners and real campaign data stay untouched underneath.
 *
 * Set this back to false for the real admin view.
 */
const WEBSITE_SCREENSHOT_MODE = true;

const MOCK_SCREENSHOT_CAMPAIGNS: Campaign[] = [
  { id: "mock-founder-outreach", name: "Founder outreach", description: "High-intent founder conversations", status: "active", channel: "Reddit", leads: 412, sent: 328, replies: 54, interested: 18, meetings: 7, lastActive: "2h", updatedAtMs: Date.now() - 2 * 60 * 60 * 1000 },
  { id: "mock-saas-us", name: "SaaS leads · US", description: "US SaaS decision makers", status: "active", channel: "LinkedIn", leads: 380, sent: 301, replies: 42, interested: 15, meetings: 5, lastActive: "4h", updatedAtMs: Date.now() - 4 * 60 * 60 * 1000 },
  { id: "mock-reddit-smb", name: "Reddit SMB push", description: "SMB buying-signal monitoring", status: "paused", channel: "Reddit", leads: 289, sent: 210, replies: 28, interested: 9, meetings: 3, lastActive: "1d", updatedAtMs: Date.now() - 24 * 60 * 60 * 1000 },
  { id: "mock-warm-outbound", name: "Warm outbound test", description: "Founder-led warm outbound", status: "active", channel: "Twitter / X", leads: 362, sent: 290, replies: 38, interested: 14, meetings: 4, lastActive: "6h", updatedAtMs: Date.now() - 6 * 60 * 60 * 1000 },
  { id: "mock-invoicing", name: "Freelancer invoicing", description: "Freelancers looking for invoicing tools", status: "completed", channel: "Product Hunt", leads: 184, sent: 142, replies: 26, interested: 11, meetings: 4, lastActive: "3d", updatedAtMs: Date.now() - 3 * 24 * 60 * 60 * 1000 },
  { id: "mock-soc2", name: "SOC 2 kit launch", description: "Security and compliance founders", status: "active", channel: "LinkedIn", leads: 520, sent: 410, replies: 68, interested: 24, meetings: 8, lastActive: "1h", updatedAtMs: Date.now() - 1 * 60 * 60 * 1000 },
  { id: "mock-singapore", name: "Singapore SMB", description: "Singapore founders and operators", status: "paused", channel: "Reddit", leads: 176, sent: 133, replies: 16, interested: 6, meetings: 2, lastActive: "2d", updatedAtMs: Date.now() - 2 * 24 * 60 * 60 * 1000 },
  { id: "mock-pet", name: "Pet creator leads", description: "Pet creators and affiliate partners", status: "completed", channel: "Twitter / X", leads: 395, sent: 322, replies: 70, interested: 21, meetings: 7, lastActive: "5d", updatedAtMs: Date.now() - 5 * 24 * 60 * 60 * 1000 },
  { id: "mock-devtools", name: "Developer tools launch", description: "Developers evaluating agent tooling", status: "active", channel: "Hacker News", leads: 228, sent: 176, replies: 31, interested: 12, meetings: 4, lastActive: "8h", updatedAtMs: Date.now() - 8 * 60 * 60 * 1000 },
  { id: "mock-reddit-founders", name: "Founder intent signals", description: "Founders actively asking for recommendations", status: "active", channel: "Reddit", leads: 310, sent: 244, replies: 37, interested: 13, meetings: 3, lastActive: "3h", updatedAtMs: Date.now() - 3 * 60 * 60 * 1000 },
  { id: "mock-ph-retarget", name: "Launch retargeting", description: "Product launch follow-up", status: "paused", channel: "Product Hunt", leads: 156, sent: 119, replies: 18, interested: 5, meetings: 1, lastActive: "4d", updatedAtMs: Date.now() - 4 * 24 * 60 * 60 * 1000 },
  { id: "mock-agencies", name: "Agency replacement", description: "Teams evaluating outbound alternatives", status: "completed", channel: "LinkedIn", leads: 271, sent: 215, replies: 34, interested: 12, meetings: 4, lastActive: "6d", updatedAtMs: Date.now() - 6 * 24 * 60 * 60 * 1000 },
  { id: "mock-ai-founders", name: "AI founders", description: "AI startup founders", status: "completed", channel: "Reddit", leads: 248, sent: 196, replies: 29, interested: 10, meetings: 3, lastActive: "7d", updatedAtMs: Date.now() - 7 * 24 * 60 * 60 * 1000 },
  { id: "mock-b2b", name: "B2B software buyers", description: "B2B evaluation conversations", status: "completed", channel: "LinkedIn", leads: 330, sent: 261, replies: 41, interested: 14, meetings: 5, lastActive: "8d", updatedAtMs: Date.now() - 8 * 24 * 60 * 60 * 1000 },
  { id: "mock-buildinpublic", name: "Build in public", description: "Founder community conversations", status: "completed", channel: "Twitter / X", leads: 205, sent: 161, replies: 25, interested: 8, meetings: 2, lastActive: "9d", updatedAtMs: Date.now() - 9 * 24 * 60 * 60 * 1000 },
  { id: "mock-launch", name: "Launch week", description: "Launch-week acquisition", status: "completed", channel: "Product Hunt", leads: 192, sent: 150, replies: 24, interested: 9, meetings: 3, lastActive: "10d", updatedAtMs: Date.now() - 10 * 24 * 60 * 60 * 1000 },
  { id: "mock-hn", name: "Technical early adopters", description: "Engineering leaders and builders", status: "completed", channel: "Hacker News", leads: 219, sent: 171, replies: 27, interested: 9, meetings: 2, lastActive: "11d", updatedAtMs: Date.now() - 11 * 24 * 60 * 60 * 1000 },
  { id: "mock-ops", name: "Operations leaders", description: "Operations and RevOps teams", status: "completed", channel: "LinkedIn", leads: 306, sent: 239, replies: 35, interested: 11, meetings: 4, lastActive: "12d", updatedAtMs: Date.now() - 12 * 24 * 60 * 60 * 1000 },
  { id: "mock-community", name: "Community intent", description: "High-intent community discussions", status: "completed", channel: "Reddit", leads: 264, sent: 207, replies: 33, interested: 12, meetings: 4, lastActive: "13d", updatedAtMs: Date.now() - 13 * 24 * 60 * 60 * 1000 },
  { id: "mock-other", name: "Partner referrals", description: "Partner and ecosystem referrals", status: "completed", channel: "Other", leads: 133, sent: 98, replies: 15, interested: 5, meetings: 2, lastActive: "14d", updatedAtMs: Date.now() - 14 * 24 * 60 * 60 * 1000 },
];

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
    channel:
      readString(data.channel) ||
      readString(data.sourceChannel) ||
      readString(data.platform) ||
      "Reddit",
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding-inline:20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
  display:flex;
  flex-direction:column;
  gap:24px;
}

.controls-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  width:100%;
}

.search-slot {
  width:100%;
}

.search-wrap {
  position:relative;
  width:100%;
  max-width:288px;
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
  border:0;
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

.campaign-status-segment {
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

.campaign-status-button {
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

.campaign-status-button:hover,
.campaign-status-button.active {
  color:var(--fg-4);
}

.campaign-status-button svg {
  width:15px;
  height:15px;
  stroke-width:1.55;
}

.campaign-status-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:var(--background);
  box-shadow:
    0px 1px 1px rgba(0,0,0,.08),
    0px 0px 0px 1px rgba(0,0,0,.04);
  transition:left .2s ease;
}

.campaign-status-four .campaign-status-pill.pos-0 { left:1px; }
.campaign-status-four .campaign-status-pill.pos-1 { left:35px; }
.campaign-status-four .campaign-status-pill.pos-2 { left:69px; }
.campaign-status-four .campaign-status-pill.pos-3 { left:103px; }

.campaign-filter-wrap {
  position:relative;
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
  box-shadow:
    0px 1px 1px rgba(0,0,0,.08),
    0px 0px 0px 1px rgba(0,0,0,.05);
  cursor:pointer;
  transition:all .15s;
}

.round-button:hover,
.round-button.active {
  color:var(--fg-4);
  box-shadow:
    0px 1px 1px rgba(0,0,0,.12),
    0px 0px 0px 1px rgba(0,0,0,.10);
}

.campaign-filter-menu {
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

.campaign-filter-menu-group {
  padding:5px;
}

.campaign-filter-menu-label {
  padding:6px 8px 4px;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.campaign-filter-menu-item {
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

.campaign-filter-menu-item:hover {
  background:var(--bg-a1);
}

.campaign-filter-selected-dot {
  width:8px;
  height:8px;
  flex:0 0 auto;
  border-radius:999px;
  background:var(--purple-4);
}

/* Visitors performance-page top */
.performance-controls-wrap {
  width:100%;
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:8px 20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:0 20px;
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
  max-width:var(--container-3xl);
  margin-inline:auto;
  padding:40px 20px;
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

/* Supabase-style Campaigns page */
.page-body {
  gap:42px;
  padding:58px 28px 120px;
}

.sb-campaign-overview {
  width:100%;
  min-width:0;
}

.sb-campaign-page-header {
  width:100%;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
  margin-bottom:54px;
}

.sb-campaign-page-title {
  margin:0;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.sb-campaign-page-subtitle {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
}

.sb-campaign-create-button {
  height:34px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  flex:0 0 auto;
  padding:0 13px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:var(--fg-4);
  font-size:13px;
  line-height:20px;
  font-weight:500;
  cursor:pointer;
  box-shadow:0 1px 2px rgba(0,0,0,.025);
  transition:background .15s ease,border-color .15s ease;
}

.sb-campaign-create-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
}

.sb-campaign-summary-row {
  width:100%;
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.sb-campaign-summary-copy {
  display:flex;
  align-items:center;
  gap:26px;
  color:var(--fg-3);
  font-size:16px;
  line-height:22px;
}

.sb-campaign-summary-copy strong {
  color:var(--fg-4);
  font-weight:500;
}

.sb-campaign-period-dropdown {
  position:relative;
  z-index:30;
}

.sb-campaign-period-button {
  height:32px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:7px;
  padding:0 10px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  cursor:pointer;
}

.sb-campaign-metrics-scroll {
  width:100%;
  overflow:visible;
}

.sb-campaign-metrics-row {
  width:100%;
  display:grid;
  grid-template-columns:repeat(4,minmax(0,1fr));
  gap:8px;
  align-items:stretch;
}

.sb-campaign-metric-card {
  min-width:0;
  min-height:112px;
  overflow:hidden;
  display:flex;
  flex-direction:column;
  border:1px solid rgba(24,25,37,.12);
  border-radius:8px;
  background:#fff;
  color:var(--fg-4);
  box-shadow:0 1px 2px rgba(0,0,0,.035);
  transition:
    background-color .12s ease,
    border-color .12s ease,
    box-shadow .12s ease;
}

.sb-campaign-metric-card:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.16);
}

.sb-campaign-metric-card-header {
  min-height:42px;
  padding:14px 16px 0;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:12px;
}

.sb-campaign-metric-label {
  min-width:0;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:14px;
  font-weight:500;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.sb-campaign-metric-card-body {
  flex:1;
  padding:7px 16px 16px;
  display:flex;
  align-items:flex-start;
}

.sb-campaign-metric-value {
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:400;
  font-variant-numeric:tabular-nums;
  letter-spacing:-.015em;
}

@media (max-width:1280px) {
  .sb-campaign-metrics-row {
    grid-template-columns:repeat(3,minmax(0,1fr));
  }
}

@media (max-width:820px) {
  .sb-campaign-metrics-row {
    grid-template-columns:repeat(2,minmax(0,1fr));
  }
}

@media (max-width:640px) {
  .sb-campaign-metrics-row {
    grid-template-columns:1fr;
  }
}

/* Screenshot analytics ---------------------------------------------------- */
.sb-campaign-analytics-grid {
  width:100%;
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:8px;
  margin-top:14px;
}

.sb-campaign-analytics-card {
  min-width:0;
  min-height:236px;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.12);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.025);
}

.sb-campaign-analytics-card-header {
  min-height:58px;
  padding:13px 14px 8px;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:14px;
}

.sb-campaign-analytics-title {
  margin:0;
  color:var(--fg-4);
  font-size:14px;
  line-height:20px;
  font-weight:500;
}

.sb-campaign-analytics-subtitle {
  margin:2px 0 0;
  color:var(--fg-2);
  font-size:11px;
  line-height:16px;
}

.sb-campaign-activity-legend {
  display:flex;
  align-items:center;
  gap:14px;
  padding-top:2px;
  color:var(--fg-3);
  font-size:10px;
  white-space:nowrap;
}

.sb-campaign-activity-legend-item {
  display:flex;
  align-items:center;
  gap:5px;
}

.sb-campaign-legend-dot,
.sb-channel-dot {
  width:7px;
  height:7px;
  flex:0 0 auto;
  border-radius:999px;
}

.sb-campaign-activity-chart {
  height:168px;
  padding:0 12px 10px;
}

.sb-campaign-activity-stage {
  position:relative;
  width:100%;
  height:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.07);
  border-radius:7px;
  background:#fff;
  color-scheme:light;
  cursor:crosshair;
}

.sb-campaign-activity-grid {
  position:absolute;
  z-index:2;
  inset:0;
  pointer-events:none;
}

.sb-campaign-activity-grid-line {
  position:absolute;
  left:0;
  right:0;
  height:1px;
  background:#E4E4E4;
  opacity:.38;
}

.sb-campaign-activity-grid-line.v {
  top:0;
  bottom:0;
  width:1px;
  height:auto;
  background:#E4E4E4;
  opacity:.38;
}

.sb-campaign-activity-stage svg {
  width:100%;
  height:100%;
  display:block;
  overflow:visible;
}

.sb-campaign-activity-stage canvas {
  width:100% !important;
  height:100% !important;
  display:block;
  background:#fff !important;
}

.sb-campaign-activity-line {
  fill:none;
  stroke-linecap:round;
  stroke-linejoin:round;
  vector-effect:non-scaling-stroke;
}

.sb-campaign-activity-cursor {
  position:absolute;
  z-index:3;
  top:0;
  bottom:0;
  width:1px;
  pointer-events:none;
  background:rgba(24,25,37,.14);
  transform:translateX(-.5px);
}

.sb-campaign-activity-tooltip {
  position:absolute;
  z-index:4;
  top:10px;
  min-width:116px;
  padding:7px 8px;
  border:1px solid rgba(24,25,37,.08);
  border-radius:8px;
  background:rgba(255,255,255,.96);
  box-shadow:0 6px 18px rgba(24,25,37,.10),0 1px 2px rgba(24,25,37,.05);
  backdrop-filter:blur(10px);
  -webkit-backdrop-filter:blur(10px);
  pointer-events:none;
  transform:translateX(-50%);
}

.sb-campaign-activity-tooltip-row {
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:14px;
  color:var(--fg-3);
  font-size:10px;
  line-height:16px;
  white-space:nowrap;
}

.sb-campaign-activity-tooltip-label {
  display:flex;
  align-items:center;
  gap:5px;
}

.sb-campaign-activity-tooltip-value {
  color:var(--fg-4);
  font-variant-numeric:tabular-nums;
  font-weight:500;
}

.sb-campaign-activity-glow {
  opacity:.12;
  filter:blur(4px);
}

/* Peec-style vertical channel visibility chart */
.sb-channel-visibility-chart {
  height:174px;
  padding:0 12px 12px 10px;
  display:grid;
  grid-template-columns:34px minmax(0,1fr);
  gap:6px;
}

.sb-channel-y-axis {
  position:relative;
  height:132px;
  color:var(--fg-2);
  font-size:10px;
  line-height:1;
  font-variant-numeric:tabular-nums;
}

.sb-channel-y-axis span {
  position:absolute;
  right:0;
  transform:translateY(-50%);
}

.sb-channel-y-axis span:nth-child(1) { top:0; transform:none; }
.sb-channel-y-axis span:nth-child(2) { top:40%; }
.sb-channel-y-axis span:nth-child(3) { top:70%; }
.sb-channel-y-axis span:nth-child(4) { bottom:-2px; transform:none; }

.sb-channel-plot {
  position:relative;
  height:160px;
  min-width:0;
}

.sb-channel-grid {
  position:absolute;
  inset:0 0 28px;
  pointer-events:none;
}

.sb-channel-grid-line {
  position:absolute;
  left:0;
  right:0;
  height:1px;
  background:#E4E4E4;
  opacity:.38;
}

.sb-channel-grid-line.v {
  top:0;
  bottom:0;
  width:1px;
  height:auto;
  background:#E4E4E4;
  opacity:.38;
}

.sb-channel-columns {
  position:absolute;
  inset:0 0 0;
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  gap:8px;
  align-items:end;
}

.sb-channel-column {
  position:relative;
  height:160px;
  min-width:0;
  display:flex;
  flex-direction:column;
  justify-content:flex-end;
  align-items:center;
}

.sb-channel-bar-slot {
  position:relative;
  width:100%;
  height:132px;
  display:flex;
  align-items:flex-end;
  justify-content:center;
}

.sb-channel-vertical-bar {
  width:min(44px,48%);
  min-height:3px;
  border-radius:7px 7px 3px 3px;
  box-shadow:inset 0 0 0 1px rgba(255,255,255,.18);
}

.sb-channel-axis-label {
  height:28px;
  width:100%;
  display:flex;
  align-items:flex-end;
  justify-content:center;
  gap:0;
  color:var(--fg-3);
  font-size:9px;
  line-height:11px;
  white-space:nowrap;
  overflow:hidden;
}

.sb-channel-brand-logo {
  width:20px;
  height:20px;
  flex:0 0 20px;
  border-radius:999px;
  object-fit:cover;
  display:block;
}

.sb-channel-axis-name {
  max-width:70px;
  overflow:hidden;
  text-overflow:ellipsis;
}

@media (max-width:960px) {
  .sb-campaign-analytics-grid {
    grid-template-columns:1fr;
  }
}

.sb-campaign-performance-section {
  width:100%;
}

.sb-campaign-section-heading {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:12px;
}

.sb-campaign-section-heading h2 {
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
}

.sb-campaign-section-heading span {
  color:var(--fg-2);
  font-size:12px;
}

.sb-campaign-chart-frame {
  width:100%;
  min-height:390px;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.105);
  border-radius:8px;
  background:#fff;
}

.sb-campaign-chart-frame .chart-shell {
  width:100%;
  height:390px;
  margin:0;
}

.sb-campaign-list-heading {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin:0 0 -24px;
}

.sb-campaign-list-title {
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
}

.sb-campaign-list-count {
  color:var(--fg-2);
  font-size:12px;
  line-height:18px;
  white-space:nowrap;
}

.performance-controls-wrap,
.performance-summary-wrap,
.list-controls-wrap,
.section-heading-inner,
.campaign-row-inner {
  max-width:none;
}

.list-controls-wrap,
.section-heading-inner,
.campaign-row-inner {
  padding-left:0;
  padding-right:0;
}

.list-stack {
  gap:34px;
}

.section-heading-inner {
  padding-top:8px;
  padding-bottom:8px;
}

/* Posts-style campaign table */
.campaign-table {
  width:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.campaign-table-head,
.campaign-table .campaign-row-inner {
  width:100%;
  display:grid;
  grid-template-columns:minmax(190px,2fr) minmax(110px,1fr) minmax(96px,.8fr) 80px 64px 64px 64px 76px 88px 44px 32px;
  align-items:center;
  column-gap:16px;
  padding:0 14px;
}

.campaign-table-head {
  min-height:38px;
  border-bottom:1px solid rgba(24,25,37,.08);
  background:#fafafa;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.campaign-table-head > :nth-last-child(2),
.campaign-table-head > :last-child {
  text-align:right;
}

.campaign-table .campaign-row {
  width:100%;
  min-height:46px;
  height:auto;
  display:block;
  border-bottom:1px solid rgba(24,25,37,.06);
  background:#fff;
  cursor:pointer;
  outline:none;
  transition:background-color .12s ease;
}

.campaign-table .campaign-row:last-of-type {
  border-bottom:0;
}

.campaign-table .campaign-row:hover,
.campaign-table .campaign-row:focus-visible {
  background:#fafafa;
  outline:none;
}

.campaign-table .campaign-row:hover .campaign-row-inner,
.campaign-table .campaign-row:focus-visible .campaign-row-inner {
  background:transparent;
}

.campaign-table .campaign-row-inner {
  position:relative;
  z-index:1;
  min-height:46px;
  height:auto;
  max-width:none;
  margin:0;
  overflow:visible;
}

.campaign-table .campaign-primary {
  min-width:0;
  display:flex;
  align-items:center;
  gap:9px;
  overflow:hidden;
}

.campaign-table .campaign-name-wrap {
  min-width:0;
  flex:1;
}

.campaign-table .campaign-name {
  margin:0;
  color:var(--fg-4);
  font-size:13px;
  line-height:18px;
  font-weight:500;
}

.campaign-table .campaign-status-col {
  min-width:0;
  display:flex;
  align-items:center;
}

.campaign-table .status-pill {
  height:24px;
  gap:5px;
  padding:0 8px 0 5px;
  border-radius:6px;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
}

.campaign-table .status-dot {
  width:7px;
  height:7px;
}

.campaign-table .campaign-leads {
  width:auto;
  min-width:0;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  font-weight:400;
  white-space:nowrap;
}

.campaign-table .campaign-time {
  width:auto;
  min-width:0;
  text-align:right;
  color:var(--fg-2);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:16px;
  white-space:nowrap;
}

.campaign-table .campaign-menu-wrap {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  min-width:0;
}

.campaign-table .campaign-menu-button {
  width:26px;
  height:26px;
}

.campaign-table-empty {
  padding:44px 20px;
  color:var(--fg-2);
  text-align:center;
  font-size:13px;
  line-height:20px;
}

@media (max-width:900px) {
  .campaign-table-head,
  .campaign-table .campaign-row-inner {
    grid-template-columns:minmax(0,1.8fr) 110px 80px 84px 32px;
  }
}

@media (max-width:720px) {
  .campaign-table-head,
  .campaign-table .campaign-row-inner {
    grid-template-columns:minmax(0,1fr) 88px 68px 32px;
  }

  .campaign-table-head > :nth-child(4),
  .campaign-table .campaign-row-inner > :nth-child(4) {
    display:none;
  }
}

@media (max-width:900px) {
  .page-body {
    padding-left:18px;
    padding-right:18px;
  }

  .sb-campaign-page-header {
    margin-bottom:38px;
  }

}

@media (max-width:640px) {
  .sb-campaign-page-header {
    flex-direction:column;
    align-items:stretch;
  }

  .sb-campaign-create-button {
    align-self:flex-start;
  }

  .sb-campaign-summary-row {
    align-items:flex-start;
  }

  .sb-campaign-summary-copy {
    flex-direction:column;
    align-items:flex-start;
    gap:4px;
  }
}


/* Bantico admin campaign operations */
.admin-campaign-metrics {
  grid-template-columns:repeat(4,minmax(0,1fr));
}

.admin-campaign-list-subtitle {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:13px;
  line-height:18px;
  font-weight:400;
}

.admin-campaign-table-head,
.campaign-table .campaign-row-inner {
  grid-template-columns:minmax(190px,2fr) minmax(110px,1fr) minmax(96px,.8fr) 80px 64px 64px 64px 76px 88px 44px 32px;
  column-gap:14px;
}

.campaign-base,
.campaign-channel,
.campaign-number {
  min-width:0;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  color:var(--fg-3);
  font-size:13px;
  line-height:18px;
}

.campaign-number {
  color:var(--fg-4);
  font-variant-numeric:tabular-nums;
}

.campaign-inline-control {
  display:flex;
  align-items:center;
  justify-content:center;
}

.campaign-run-control,
.campaign-completed-control {
  width:30px;
  height:30px;
  border-radius:999px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  background:var(--background);
  color:var(--fg-2);
  box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);
}

.campaign-run-control {
  cursor:pointer;
  transition:all .15s var(--ease-out);
}

.campaign-run-control:hover {
  color:var(--fg-4);
  box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.10);
}

.campaign-run-control.running {
  color:var(--green-4);
  background:var(--green-1);
}

.campaign-run-control:disabled {
  cursor:not-allowed;
  opacity:.55;
}

.campaign-completed-control {
  color:var(--green-4);
  background:var(--green-1);
  box-shadow:none;
}

@media (max-width: 1180px) {
  .campaign-table {
    overflow-x:auto;
  }

  .admin-campaign-table-head,
  .campaign-table .campaign-row-inner {
    min-width:1160px;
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

function smoothCampaignSeries(values: number[], perSegment = 9) {
  if (values.length < 3) return values.slice();

  const out: number[] = [];
  const n = values.length;

  for (let index = 0; index < n - 1; index += 1) {
    const p0 = values[Math.max(0, index - 1)];
    const p1 = values[index];
    const p2 = values[index + 1];
    const p3 = values[Math.min(n - 1, index + 2)];

    for (let step = 0; step < perSegment; step += 1) {
      const t = step / perSegment;
      const t2 = t * t;
      const t3 = t2 * t;

      out.push(
        0.5 *
          (2 * p1 +
            (-p0 + p2) * t +
            (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
            (-p0 + 3 * p1 - 3 * p2 + p3) * t3),
      );
    }
  }

  out.push(values[n - 1]);
  return out;
}

function makeCampaignActivityPoints(
  values: number[],
  spanSecs = 42,
): LivelinePoint[] {
  const dense = smoothCampaignSeries(values);
  const end = Math.floor(Date.now() / 1000);
  const gap = spanSecs / Math.max(dense.length - 1, 1);

  return dense.map((value, index) => ({
    time: end - (dense.length - 1 - index) * gap,
    value,
  }));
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
  void payments;
  void period;
  void setPeriod;

  const activeCampaigns = campaigns.filter(
    (campaign) => campaign.status === "active",
  ).length;
  const pausedCampaigns = campaigns.filter(
    (campaign) => campaign.status === "paused",
  ).length;
  const completedCampaigns = campaigns.filter(
    (campaign) => campaign.status === "completed",
  ).length;

  const metrics = [
    { label: "Total campaigns", value: String(campaigns.length) },
    { label: "Running", value: String(activeCampaigns) },
    { label: "Paused", value: String(pausedCampaigns) },
    { label: "Completed", value: String(completedCampaigns) },
  ];

  /* Marketing-screenshot chart data. These values are intentionally mock data. */
  const activityData = useMemo(
    () => ({
      sent: [82, 116, 98, 103, 91, 124, 101, 87, 105, 146, 133, 151, 178, 155, 171, 188, 196, 181, 162, 174, 207, 183, 190, 188, 205, 226, 199, 235, 236, 273, 247, 226],
      replies: [18, 31, 27, 25, 29, 21, 34, 26, 23, 38, 47, 45, 51, 58, 69, 55, 63, 71, 76, 65, 59, 78, 70, 73, 72, 84, 96, 77, 87, 101, 92, 84],
      interested: [4, 9, 7, 6, 8, 5, 10, 7, 6, 11, 14, 13, 15, 16, 22, 16, 19, 23, 20, 18, 17, 25, 21, 24, 23, 27, 34, 25, 29, 38, 35, 32],
    }),
    [],
  );

  const activityPoints = useMemo(
    () => ({
      sent: makeCampaignActivityPoints(activityData.sent),
      replies: makeCampaignActivityPoints(activityData.replies),
      interested: makeCampaignActivityPoints(activityData.interested),
    }),
    [activityData],
  );

  /*
   * Keep raw values for the tooltip, but use a secondary visual scale for the
   * smaller reply / interested series so they stay readable next to sent.
   * The chart has no numeric Y-axis, so this only affects vertical separation.
   */
  const activityDisplayPoints = useMemo(
    () => ({
      sent: activityPoints.sent,
      replies: activityPoints.replies.map((point) => ({
        ...point,
        value: point.value * 1.85,
      })),
      interested: activityPoints.interested.map((point) => ({
        ...point,
        value: point.value * 4.4,
      })),
    }),
    [activityPoints],
  );

  const activitySeries = useMemo<LivelineSeries[]>(
    () => [
      {
        id: "sent",
        label: "",
        data: activityDisplayPoints.sent,
        value: activityDisplayPoints.sent.at(-1)?.value ?? 0,
        color: "#34c759",
      },
      {
        id: "replies",
        label: "",
        data: activityDisplayPoints.replies,
        value: activityDisplayPoints.replies.at(-1)?.value ?? 0,
        color: "#438bf7",
      },
      {
        id: "interested",
        label: "",
        data: activityDisplayPoints.interested,
        value: activityDisplayPoints.interested.at(-1)?.value ?? 0,
        color: "#8b5cf6",
      },
    ],
    [activityDisplayPoints],
  );

  const [activityHoverIndex, setActivityHoverIndex] = useState<number | null>(null);
  const activityPointCount = activityPoints.sent.length;

  const updateActivityHover = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const progress = Math.max(
      0,
      Math.min(1, (event.clientX - rect.left) / Math.max(rect.width, 1)),
    );

    setActivityHoverIndex(
      Math.round(progress * Math.max(activityPointCount - 1, 0)),
    );
  };

  const channels = [
    {
      label: "Reddit",
      share: 38,
      color: "#ff5a36",
      logoUrl: "https://cdn.brandfetch.io/domain/reddit24.com/w/400/h/400?c=1idHhyM4UatCQKFblcg",
    },
    {
      label: "LinkedIn",
      share: 26,
      color: "#2f80ed",
      logoUrl: "https://cdn.brandfetch.io/domain/bizo.com/w/400/h/400?c=1idHhyM4UatCQKFblcg",
    },
  ];
  const channelChartMax = 50;

  return (
    <section className="sb-campaign-overview">
      <div className="sb-campaign-page-header">
        <div>
          <h1 className="sb-campaign-page-title">Campaign operations</h1>
          <p className="sb-campaign-page-subtitle">
            Monitor and control acquisition campaigns from the Bantico admin.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {WEBSITE_SCREENSHOT_MODE ? (
            <button type="button" className="sb-campaign-create-button" aria-label="Screenshot period">
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
                <rect x="2.25" y="3.25" width="9.5" height="8.5" rx="1.5" stroke="currentColor" strokeWidth="1.2" />
                <path d="M4.5 1.75V4.5M9.5 1.75V4.5M2.5 5.5H11.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
              </svg>
              Last 30 days
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <path d="M3.5 4.75L6 7.25L8.5 4.75" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ) : null}

          <button
            type="button"
            className="sb-campaign-create-button"
            onClick={onStartCampaign}
          >
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true">
              <path d="M7 2.5V11.5M2.5 7H11.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
            New campaign
          </button>
        </div>
      </div>

      <div className="sb-campaign-summary-row">
        <div className="sb-campaign-summary-copy">
          <span><strong>{activeCampaigns}</strong> running</span>
          <span><strong>{pausedCampaigns}</strong> paused</span>
          <span><strong>{completedCampaigns}</strong> completed</span>
          {WEBSITE_SCREENSHOT_MODE ? (
            <span><strong>{campaigns.length}</strong> total campaigns</span>
          ) : null}
        </div>
      </div>

      <div className="sb-campaign-metrics-scroll">
        <div className="sb-campaign-metrics-row admin-campaign-metrics">
          {metrics.map((metric) => (
            <div className="sb-campaign-metric-card" key={metric.label}>
              <div className="sb-campaign-metric-card-header">
                <div className="sb-campaign-metric-label">{metric.label}</div>
              </div>
              <div className="sb-campaign-metric-card-body">
                <div className="sb-campaign-metric-value">{metric.value}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {WEBSITE_SCREENSHOT_MODE ? (
        <div className="sb-campaign-analytics-grid">
          <div className="sb-campaign-analytics-card activity">
            <div className="sb-campaign-analytics-card-header">
              <div>
                <h3 className="sb-campaign-analytics-title">Outreach activity</h3>
                <p className="sb-campaign-analytics-subtitle">Last 30 days · Daily activity across all campaigns</p>
              </div>

              <div className="sb-campaign-activity-legend" aria-label="Chart legend">
                <span className="sb-campaign-activity-legend-item"><span className="sb-campaign-legend-dot" style={{ background: "#34c759" }} />Messages sent</span>
                <span className="sb-campaign-activity-legend-item"><span className="sb-campaign-legend-dot" style={{ background: "#438bf7" }} />Replies</span>
                <span className="sb-campaign-activity-legend-item"><span className="sb-campaign-legend-dot" style={{ background: "#8b5cf6" }} />Interested</span>
              </div>
            </div>

            <div className="sb-campaign-activity-chart">
              <div
                className="sb-campaign-activity-stage"
                onPointerDown={updateActivityHover}
                onPointerMove={updateActivityHover}
                onPointerLeave={() => setActivityHoverIndex(null)}
                onPointerCancel={() => setActivityHoverIndex(null)}
                onPointerUp={() => setActivityHoverIndex(null)}
              >
                <div className="sb-campaign-activity-grid" aria-hidden="true">
                  {[33.333, 66.666].map((top) => (
                    <span
                      key={`activity-grid-h-${top}`}
                      className="sb-campaign-activity-grid-line"
                      style={{ top: `${top}%` }}
                    />
                  ))}
                  {[25, 50, 75].map((left) => (
                    <span
                      key={`activity-grid-v-${left}`}
                      className="sb-campaign-activity-grid-line v"
                      style={{ left: `${left}%` }}
                    />
                  ))}
                </div>

                <Liveline
                  data={[]}
                  value={0}
                  series={activitySeries}
                  theme="light"
                  grid={false}
                  pulse={false}
                  window={42}
                  paused
                  scrub={false}
                  cursor="default"
                  lineWidth={2.25}
                  padding={{ top: 18, right: 8, bottom: 16, left: 8 }}
                  formatValue={(value) => Math.round(value).toLocaleString("en-US")}
                />

                {activityHoverIndex !== null && activityPointCount > 1 ? (
                  <>
                    <span
                      className="sb-campaign-activity-cursor"
                      style={{
                        left: `${(activityHoverIndex / (activityPointCount - 1)) * 100}%`,
                      }}
                    />

                    <div
                      className="sb-campaign-activity-tooltip"
                      style={{
                        left: `${Math.min(
                          Math.max(
                            (activityHoverIndex / (activityPointCount - 1)) * 100,
                            13,
                          ),
                          87,
                        )}%`,
                      }}
                    >
                      {[
                        {
                          label: "Messages sent",
                          value: activityPoints.sent[activityHoverIndex]?.value ?? 0,
                          color: "#34c759",
                        },
                        {
                          label: "Replies",
                          value: activityPoints.replies[activityHoverIndex]?.value ?? 0,
                          color: "#438bf7",
                        },
                        {
                          label: "Interested",
                          value: activityPoints.interested[activityHoverIndex]?.value ?? 0,
                          color: "#8b5cf6",
                        },
                      ].map((row) => (
                        <div className="sb-campaign-activity-tooltip-row" key={row.label}>
                          <span className="sb-campaign-activity-tooltip-label">
                            <span
                              className="sb-campaign-legend-dot"
                              style={{ background: row.color }}
                            />
                            {row.label}
                          </span>
                          <span className="sb-campaign-activity-tooltip-value">
                            {Math.round(row.value)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>
            </div>
          </div>

          <div className="sb-campaign-analytics-card">
            <div className="sb-campaign-analytics-card-header">
              <div>
                <h3 className="sb-campaign-analytics-title">Channel distribution</h3>
                <p className="sb-campaign-analytics-subtitle">Leads sourced by channel · Last 30 days</p>
              </div>
            </div>

            <div className="sb-channel-visibility-chart">
              <div className="sb-channel-y-axis" aria-hidden="true">
                <span>50%</span>
                <span>30%</span>
                <span>15%</span>
                <span>0%</span>
              </div>

              <div className="sb-channel-plot">
                <div className="sb-channel-grid" aria-hidden="true">
                  <span className="sb-channel-grid-line" style={{ top: 0 }} />
                  <span className="sb-channel-grid-line" style={{ top: "40%" }} />
                  <span className="sb-channel-grid-line" style={{ top: "70%" }} />
                  <span className="sb-channel-grid-line" style={{ bottom: 0 }} />
                </div>

                <div className="sb-channel-columns">
                  {channels.map((channel) => (
                    <div className="sb-channel-column" key={channel.label} title={`${channel.label}: ${channel.share}%`}>
                      <div className="sb-channel-bar-slot">
                        <div
                          className="sb-channel-vertical-bar"
                          style={{
                            height: `${Math.max((channel.share / channelChartMax) * 100, 2)}%`,
                            background: channel.color,
                          }}
                        />
                      </div>

                      <div className="sb-channel-axis-label">
                        <img
                          className="sb-channel-brand-logo"
                          src={channel.logoUrl}
                          alt={`${channel.label} logo`}
                          loading="eager"
                          referrerPolicy="no-referrer"
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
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

    if (WEBSITE_SCREENSHOT_MODE && campaign.id.startsWith("mock-")) {
      setMenuOpen(false);
      return;
    }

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

        <span
          className="campaign-base"
          title={WEBSITE_SCREENSHOT_MODE ? "Bantico" : workspaceContext.workspaceId}
        >
          {WEBSITE_SCREENSHOT_MODE ? "Bantico" : workspaceContext.workspaceId}
        </span>

        <div className="campaign-status-col">
          <span className={`status-pill ${campaign.status}`}>
            <span className={`status-dot ${campaign.status}`} />
            <span>
              {campaign.status === "active"
                ? "Running"
                : campaign.status === "completed"
                  ? "Completed"
                  : "Paused"}
            </span>
          </span>
        </div>

        <span className="campaign-channel">{campaign.channel || "Reddit"}</span>
        <span className="campaign-number">{campaign.leads}</span>
        <span className="campaign-number">{campaign.sent}</span>
        <span className="campaign-number">{campaign.replies}</span>
        <span className="campaign-number">{campaign.interested}</span>

        <span className="campaign-time">
          {campaign.lastActive}
        </span>

        <div
          className="campaign-inline-control"
          role="group"
          aria-label={`Run controls for ${campaign.name}`}
        >
          {campaign.status === "completed" ? (
            <span className="campaign-completed-control" title="Campaign completed">
              <CircleCheck size={14} strokeWidth={1.6} />
            </span>
          ) : (
            <button
              type="button"
              className={`campaign-run-control ${
                campaign.status === "active" ? "running" : ""
              }`}
              disabled={saving}
              onClick={toggleCampaignStatus}
              title={campaign.status === "active" ? "Pause campaign" : "Run campaign"}
              aria-label={
                campaign.status === "active"
                  ? `Pause ${campaign.name}`
                  : `Run ${campaign.name}`
              }
            >
              {campaign.status === "active" ? (
                <Pause size={14} strokeWidth={1.6} />
              ) : (
                <Play size={14} strokeWidth={1.6} />
              )}
            </button>
          )}
        </div>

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


export default function CampaignsPage() {
  const {
    user: currentUser,
    loading: workspaceLoading,
    organisationId,
    workspaceId,
  } = useWorkspace();

  const workspaceContext = useMemo<BanticoWorkspaceContext | null>(() => {
    const cleanOrganisationId = cleanWorkspaceId(organisationId);
    const cleanWorkspaceIdValue = cleanWorkspaceId(workspaceId);

    if (!cleanOrganisationId || !cleanWorkspaceIdValue) {
      return null;
    }

    return {
      organisationId: cleanOrganisationId,
      workspaceId: cleanWorkspaceIdValue,
    };
  }, [organisationId, workspaceId]);

  const currentUserId = currentUser?.uid ?? null;

  const [query, setQuery] = useState("");
  const [period, setPeriod] = useState<CampaignPeriod>("24 hours");
  const [filter, setFilter] = useState<"all" | CampaignStatus>("all");
  const [campaignSort, setCampaignSort] =
    useState<"latest" | "oldest">("latest");
  const [campaignFilterMenuOpen, setCampaignFilterMenuOpen] =
    useState(false);
  const campaignFilterMenuRef =
    useRef<HTMLDivElement | null>(null);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] = useState(0);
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
    if (!campaignFilterMenuOpen) return;

    const closeCampaignFilterMenu = (
      event: MouseEvent,
    ) => {
      if (
        !campaignFilterMenuRef.current?.contains(
          event.target as Node,
        )
      ) {
        setCampaignFilterMenuOpen(false);
      }
    };

    document.addEventListener(
      "mousedown",
      closeCampaignFilterMenu,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        closeCampaignFilterMenu,
      );
    };
  }, [campaignFilterMenuOpen]);

  useEffect(() => {
    /*
     * WorkspaceContext is the only source of truth for campaign data.
     * In internal-admin customer mode this is the selected customer base;
     * the signed-in admin user is only the authenticated operator.
     */
    setRedditProfiles([]);
    setCampaigns([]);
    setPayments([]);
    setCampaignLeadProfiles([]);
    setCampaignLocalLeadsByCampaign({});
    setCampaignCompletionByCampaign({});
    setCampaignChatActivity({});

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
    currentUser &&
      workspaceContext?.organisationId &&
      workspaceContext?.workspaceId
  );


  const campaignsForDisplay = useMemo<Campaign[]>(
    () =>
      WEBSITE_SCREENSHOT_MODE
        ? MOCK_SCREENSHOT_CAMPAIGNS
        : campaignsWithRealOutcomes,
    [campaignsWithRealOutcomes],
  );

  const visibleCampaigns = useMemo<Campaign[]>(() => {
    const q = query.trim().toLowerCase();

    return campaignsForDisplay
      .filter((campaign) => {
        const matchesFilter =
          filter === "all" ||
          campaign.status === filter;

        const matchesQuery =
          !q ||
          campaign.name
            .toLowerCase()
            .includes(q) ||
          campaign.description
            .toLowerCase()
            .includes(q);

        return matchesFilter && matchesQuery;
      })
      .sort((first, second) =>
        campaignSort === "oldest"
          ? first.updatedAtMs -
            second.updatedAtMs
          : second.updatedAtMs -
            first.updatedAtMs,
      );
  }, [
    campaignsForDisplay,
    query,
    filter,
    campaignSort,
  ]);

  const campaignStatusPosition =
    filter === "active"
      ? 1
      : filter === "paused"
        ? 2
        : filter === "completed"
          ? 3
          : 0;

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: css }} />

      <div className="v-page">
        <div className="v-root">

          <main className="page-body">
            <CampaignPerformanceTop
              campaigns={campaignsForDisplay}
              payments={payments}
              period={period}
              setPeriod={setPeriod}
              onStartCampaign={openCampaignModal}
            />

            <div className="sb-campaign-list-heading">
              <div>
                <h2 className="sb-campaign-list-title">
                  All campaigns
                </h2>
                <p className="admin-campaign-list-subtitle">
                  Run, pause, inspect, and manage campaign activity.
                </p>
              </div>

              <span className="sb-campaign-list-count">
                {visibleCampaigns.length}{" "}
                {visibleCampaigns.length === 1
                  ? "campaign"
                  : "campaigns"}
              </span>
            </div>

            <div className="list-controls-wrap">
              <div className="controls-row">
                <div className="search-slot">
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
                      aria-label="Search campaigns"
                    />
                  </div>
                </div>

                <div className="controls-right">
                  <div className="campaign-status-segment campaign-status-four">
                    <span
                      className={`campaign-status-pill pos-${campaignStatusPosition}`}
                      aria-hidden="true"
                    />

                    <button
                      type="button"
                      title="All campaigns"
                      aria-label="All campaigns"
                      className={`campaign-status-button ${
                        filter === "all"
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
                      title="Active campaigns"
                      aria-label="Active campaigns"
                      className={`campaign-status-button ${
                        filter === "active"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "active",
                        )
                      }
                    >
                      <Play />
                    </button>

                    <button
                      type="button"
                      title="Paused campaigns"
                      aria-label="Paused campaigns"
                      className={`campaign-status-button ${
                        filter === "paused"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "paused",
                        )
                      }
                    >
                      <Pause />
                    </button>

                    <button
                      type="button"
                      title="Completed campaigns"
                      aria-label="Completed campaigns"
                      className={`campaign-status-button ${
                        filter === "completed"
                          ? "active"
                          : ""
                      }`}
                      onClick={() =>
                        setFilter(
                          "completed",
                        )
                      }
                    >
                      <CircleCheck />
                    </button>
                  </div>

                  <div
                    className="campaign-filter-wrap"
                    ref={campaignFilterMenuRef}
                  >
                    <button
                      type="button"
                      className={`round-button ${
                        campaignFilterMenuOpen
                          ? "active"
                          : ""
                      }`}
                      aria-label="Sort campaigns"
                      aria-haspopup="menu"
                      aria-expanded={
                        campaignFilterMenuOpen
                      }
                      title="Sort campaigns"
                      onClick={() =>
                        setCampaignFilterMenuOpen(
                          (open) =>
                            !open,
                        )
                      }
                    >
                      <FilterIcon />
                    </button>

                    {campaignFilterMenuOpen ? (
                      <div
                        className="campaign-filter-menu"
                        role="menu"
                        aria-label="Sort campaigns"
                      >
                        <div className="campaign-filter-menu-group">
                          <div className="campaign-filter-menu-label">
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
                                className="campaign-filter-menu-item"
                                onClick={() => {
                                  setCampaignSort(
                                    value,
                                  );
                                  setCampaignFilterMenuOpen(
                                    false,
                                  );
                                }}
                              >
                                <span>
                                  {label}
                                </span>

                                {campaignSort ===
                                value ? (
                                  <span
                                    className="campaign-filter-selected-dot"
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
            </div>

            <div className="campaign-table">
              <div className="campaign-table-head admin-campaign-table-head">
                <span>Campaign</span>
                <span>Base</span>
                <span>Status</span>
                <span>Channel</span>
                <span>Leads</span>
                <span>Sent</span>
                <span>Replies</span>
                <span>Interested</span>
                <span>Last active</span>
                <span>Run</span>
                <span />
              </div>

              {visibleCampaigns.map((campaign, index) => (
                <CampaignRow
                  key={campaign.id}
                  campaign={campaign}
                  profiles={profilesForCampaign(campaign.id)}
                  workspaceContext={workspaceContext!}
                  openMenuAbove={index === visibleCampaigns.length - 1}
                />
              ))}

              {visibleCampaigns.length === 0 ? (
                <div className="campaign-table-empty">
                  {workspaceReady
                    ? "No campaigns yet. Start a campaign to begin outreach."
                    : "Loading campaigns…"}
                </div>
              ) : null}
            </div>
          </main>
        </div>
      </div>

      <CreateCampaignModal
        key={`campaigns-create-campaign-${campaignModalResetKey}`}
        open={campaignModalOpen}
        hasCampaigns={campaigns.length > 0}
        canEdit={workspaceReady}
        user={currentUser}
        organisationId={workspaceContext?.organisationId ?? ""}
        workspaceId={workspaceContext?.workspaceId ?? ""}
        workspaceReady={workspaceReady}
        resetKey={campaignModalResetKey}
        onClose={closeCampaignModal}
        onCreated={() => {
          setCampaignModalOpen(false);
          setCampaignModalResetKey((current) => current + 1);
        }}
      />
    </>
  );
}
