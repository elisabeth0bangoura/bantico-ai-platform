"use client";


import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ThinkingOrb } from "thinking-orbs";
import { BarChart3, Bookmark, Building2, ChevronDown, ChevronRight, Copy, FileText, Globe2, Hourglass, Info, Lock, Play, Search, Store, Sparkles, Square, TrendingUp, Zap } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
import { type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db, functions as defaultFunctions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";
import { usePathname } from "next/navigation";

/**
 * Visitors-style Bantico dashboard page.
 *
 * The chart is NOT hardcoded here anymore.
 * It renders ./Charts, which renders ./VisitorsChartView and uses
 * ./ChartDashboardTooltips for the interactive tooltips.
 *
 * Keep Charts.tsx, VisitorsChartView.tsx, and ChartDashboardTooltips.tsx
 * next to this page.tsx, or update the import paths to match your project.
 */


type DashboardLead = {
  id: string;
  redditUsername: string;
  displayName: string;
  avatarUrl: string | null;
  matchScore: number;
  whyTheyMatch: string;
  sourceTitle: string;
  sourceText: string;
  sourceUrl: string | null;
  subreddit: string | null;
  status: string;
  outreachStatus: string;
  campaignId: string | null;
  foundAtMs: number;
  outreachSentAtMs: number;
  lastReplyText: string;
  lastReplyAtMs: number;
  lastReplyStatus: string;
  foundFromPosts: boolean;
  foundFromComments: boolean;
};

// LinkedIn leads from the workspace Leads collection (discovery + imports).
// Kept separate from DashboardLead, which is keyed by Reddit username.
type DashboardLinkedInLead = {
  id: string;
  name: string;
  avatarUrl: string | null;
  profileUrl: string;
  linkedinProviderId: string;
  publicIdentifier: string;
  matchScore: number;
  outreachStatus: string;
  foundAtMs: number;
  requestSentAtMs: number;
  messageSentAtMs: number;
  replyAtMs: number;
  hasOutreachEvidence: boolean;
  interested: boolean;
  meeting: boolean;
  excluded: boolean;
};

type DashboardXLead = {
  id: string;
  username: string;
  name: string;
  matchScore: number;
  outreachStatus: string;
  foundAtMs: number;
  sentAtMs: number;
  failedAtMs: number;
  error: string;
  excluded: boolean;
};

type DashboardXDiscoveryRun = {
  id: string;
  status: string;
  createdAtMs: number;
  completedAtMs: number;
  updatedAtMs: number;
  resultCount: number;
  rawResultCount: number;
  error: string;
};

type DashboardXIntegrationState = {
  connected: boolean;
  connectionStatus: string;
  username: string;
  oauthStartedAtMs: number;
  connectedAtMs: number;
  disconnectedAtMs: number;
  updatedAtMs: number;
};

type DashboardCampaign = {
  id: string;
  name: string;
  status: string;
  active: boolean;
  sourcePlatform: string;
  leadsFound: number;
  dmsSent: number;
  replies: number;
  positiveReplies: number;
  interested: number;
  meetings: number;
  startedAtMs: number;
  createdAtMs: number;
  lastOutreachAtMs: number;
  updatedAtMs: number;
};

type CampaignAudienceProfile = {
  id: string;
  campaignId: string;
  username: string;
  avatarUrl: string | null;
  outreachStatus: string;
  outreachSentAtMs: number;
  foundAtMs: number;
};

type DashboardCampaignOutreach = {
  id: string;
  campaignId: string;
  leadId: string;
  status: string;
  sentAtMs: number;
  error: string;
};

type DashboardStats = {
  leadsFound: number;
  prospectsContacted: number;
  dmsSent: number;
  postsPublished: number;
  commentsPosted: number;
  replies: number;
  interested: number;
  responseRate: number;
  replyRate: number;
};

type CompanySpaceProfile = {
  name: string;
  websiteUrl: string;
  description: string;
  offering: string;
  offeringType: string;
  industry: string;
  country: string;
  logoUrl: string;
};

type DashboardPostOutreachPost = {
  id: string;
  platform: string;
  status: string;
  publishedAtMs: number;
  scheduledForMs: number;
  updatedAtMs: number;
  upvotes: number | null;
  comments: number | null;
};

type DashboardLiveLogRow = {
  id: string;
  atMs: number;
  status: string;
  method: string;
  pathname: string;
  message: string;
  organisationId?: string;
  workspaceId?: string;
  customerBaseName?: string;
  severity?: "info" | "warning" | "error";
};

type DashboardLinkedInInboxMessage = {
  id: string;
  chatId: string;
  participantName: string;
  avatarUrl: string | null;
  participantProviderId: string;
  publicIdentifier: string;
  campaignId: string;
  leadId: string;
  text: string;
  direction: "incoming" | "outgoing";
  atMs: number;
};

type DashboardSectionId =
  | "overview"
  | "acquisition"
  | "channels"
  | "pipeline";

const DEFAULT_DASHBOARD_SECTION_ORDER: DashboardSectionId[] = [
  "overview",
  "acquisition",
  "channels",
  "pipeline",
];

function normalizeDashboardSectionOrder(
  value: unknown,
): DashboardSectionId[] {
  if (!Array.isArray(value)) {
    return [
      ...DEFAULT_DASHBOARD_SECTION_ORDER,
    ];
  }

  const allowed =
    new Set<DashboardSectionId>(
      DEFAULT_DASHBOARD_SECTION_ORDER,
    );

  const normalized =
    value.filter(
      (
        item,
      ): item is DashboardSectionId =>
        typeof item ===
          "string" &&
        allowed.has(
          item as DashboardSectionId,
        ),
    );

  const unique =
    Array.from(
      new Set(
        normalized,
      ),
    );

  for (
    const sectionId of
      DEFAULT_DASHBOARD_SECTION_ORDER
  ) {
    if (
      !unique.includes(
        sectionId,
      )
    ) {
      unique.push(
        sectionId,
      );
    }
  }

  return unique;
}

function dashboardSectionOrderStorageKey(
  organisationId: string,
  workspaceId: string,
) {
  return [
    "bantico",
    "dashboard",
    "section-order",
    organisationId,
    workspaceId,
  ].join(":");
}

type DashboardReply = {
  id: string;
  username: string;
  copy: string;
  status: string;
  tone: "" | "purple" | "neutral";
  avatarUrl: string | null;
  atMs: number;
};

type DashboardChatMessage = {
  id: string;
  text: string;
  atMs: number;
  direction: "incoming" | "outgoing";
  source: string;
  campaignId: string;
  leadId: string;
  directOutreachMention: boolean;
  directOutreachMentionTypes: string[];
  directOutreachTrackingFingerprint: string;
};

type DashboardChatActivity = {
  chatId: string;
  username: string;
  avatarUrl: string | null;
  campaignId: string;
  leadId: string;
  intent: string;
  status: string;
  messages: DashboardChatMessage[];
};

type SyncRedditChatsResponse = {
  success?: boolean;
  conversationsFound?: number;
  conversationsSynced?: number;
  messagesSynced?: number;
};

type CallableHttpResponse<T> = {
  result?: T;
  error?: {
    message?: string;
  };
};

const SYNC_REDDIT_CHATS_URL =
  "https://syncredditchatsfromzernio-d75swaux4a-ew.a.run.app";

const DASHBOARD_SYNC_INTERVAL_MS = 2 * 60_000;

type FindLeadsAutomaticallyResponse = {
  success?: boolean;
  skipped?: boolean;
  reason?: string;
  resultCount?: number;
  postCandidateCount?: number;
  commentCandidateCount?: number;
  searchSignals?: string[];
  runId?: string;
  aiCreditsBypassed?: boolean;
  sourcingCreditsBypassed?: boolean;
  creditsCharged?: number;
  leads?: Array<Record<string, unknown>>;
};

function cleanDashboardString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function isNonNull<T>(
  value: T | null | undefined,
): value is T {
  return value !== null && value !== undefined;
}

function countryCodeForFlag(country: string) {
  const value = cleanDashboardString(country);
  if (!value) return "";

  const normalized = value
    .toLowerCase()
    .replace(/[._-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const countryCodes: Record<string, string> = {
    germany: "DE",
    deutschland: "DE",
    "united states": "US",
    "united states of america": "US",
    usa: "US",
    us: "US",
    america: "US",
    "united kingdom": "GB",
    uk: "GB",
    england: "GB",
    france: "FR",
    italy: "IT",
    spain: "ES",
    ireland: "IE",
    netherlands: "NL",
    belgium: "BE",
    switzerland: "CH",
    austria: "AT",
    sweden: "SE",
    norway: "NO",
    denmark: "DK",
    finland: "FI",
    poland: "PL",
    portugal: "PT",
    canada: "CA",
    australia: "AU",
    india: "IN",
    japan: "JP",
    china: "CN",
    singapore: "SG",
    brazil: "BR",
    mexico: "MX",
  };

  const code =
    /^[a-z]{2}$/i.test(value)
      ? value.toUpperCase()
      : countryCodes[normalized];

  return code ? code.toLowerCase() : "";
}

function dashboardNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

/*
 * Customer-visible outreach actions.
 *
 * LinkedIn's automated first touch is a connection request + personalized
 * note, so connection_requested is a real sent action and must be counted
 * exactly like a successful DM for Dashboard totals.
 */
const DASHBOARD_SENT_OUTREACH_STATUSES =
  new Set([
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
    "sent",
    "delivered",
    "success",
    "succeeded",
    "completed",
    "replied",
    "interested",
    "qualified",
    "meeting",
    "booked",
  ]);

function isDashboardSentOutreachStatus(
  value: unknown,
) {
  return DASHBOARD_SENT_OUTREACH_STATUSES.has(
    cleanDashboardString(value)
      .toLowerCase(),
  );
}

function dashboardOptionalNumber(
  ...values: unknown[]
): number | null {
  for (const value of values) {
    if (
      value === null ||
      value === undefined ||
      value === ""
    ) {
      continue;
    }

    const number = Number(value);

    if (
      Number.isFinite(number) &&
      number >= 0
    ) {
      return number;
    }
  }

  return null;
}

function toDashboardPostOutreachPost(
  id: string,
  raw: Record<string, unknown>,
): DashboardPostOutreachPost {
  const analytics =
    raw.analytics &&
    typeof raw.analytics === "object" &&
    !Array.isArray(raw.analytics)
      ? raw.analytics as Record<string, unknown>
      : {};

  const metrics =
    raw.metrics &&
    typeof raw.metrics === "object" &&
    !Array.isArray(raw.metrics)
      ? raw.metrics as Record<string, unknown>
      : {};

  const redditMetrics =
    raw.redditMetrics &&
    typeof raw.redditMetrics === "object" &&
    !Array.isArray(raw.redditMetrics)
      ? raw.redditMetrics as Record<string, unknown>
      : {};

  const status =
    cleanDashboardString(
      raw.status,
    ).toLowerCase();

  const publishedAtMs =
    dashboardToMillis(
      raw.publishedAt ||
      raw.published_at ||
      raw.publishRequestedAt ||
      (
        status === "published"
          ? raw.updatedAt ||
            raw.createdAt
          : null
      ),
    );

  return {
    id,
    platform:
      cleanDashboardString(
        raw.sourcePlatform ||
          raw.platform ||
          raw.source ||
          raw.channel,
      ).toLowerCase() ||
      "reddit",
    status,
    publishedAtMs,
    scheduledForMs:
      dashboardToMillis(
        raw.scheduledFor ||
        raw.scheduled_for,
      ),
    updatedAtMs:
      dashboardToMillis(
        raw.updatedAt ||
        raw.createdAt,
      ),
    upvotes:
      dashboardOptionalNumber(
        raw.upvotes,
        raw.score,
        raw.likes,
        analytics.upvotes,
        analytics.score,
        analytics.likes,
        metrics.upvotes,
        metrics.score,
        metrics.likes,
        redditMetrics.upvotes,
        redditMetrics.score,
        redditMetrics.likes,
      ),
    comments:
      dashboardOptionalNumber(
        raw.comments,
        raw.commentCount,
        raw.comment_count,
        raw.numComments,
        raw.num_comments,
        analytics.comments,
        analytics.commentCount,
        metrics.comments,
        metrics.commentCount,
        redditMetrics.comments,
        redditMetrics.commentCount,
      ),
  };
}

function getDashboardPeriodRange(
  period: string,
  allTimeStartMs = 0,
) {
  const now = new Date();
  const end = now.getTime();
  const start = new Date(now);

  switch (period) {
    case "Today":
      start.setHours(0, 0, 0, 0);
      break;

    case "Yesterday": {
      start.setDate(
        start.getDate() - 1,
      );
      start.setHours(0, 0, 0, 0);

      const yesterdayEnd =
        new Date(start);

      yesterdayEnd.setDate(
        yesterdayEnd.getDate() + 1,
      );

      return {
        start:
          start.getTime(),
        end:
          yesterdayEnd.getTime(),
      };
    }

    case "This week": {
      const day = start.getDay();
      const diff =
        day === 0
          ? 6
          : day - 1;

      start.setDate(
        start.getDate() - diff,
      );
      start.setHours(0, 0, 0, 0);
      break;
    }

    case "This month":
      start.setDate(1);
      start.setHours(0, 0, 0, 0);
      break;

    case "This year":
      start.setMonth(0, 1);
      start.setHours(0, 0, 0, 0);
      break;

    case "7 days":
      start.setTime(
        end -
          7 *
            24 *
            60 *
            60 *
            1000,
      );
      break;

    case "30 days":
      start.setTime(
        end -
          30 *
            24 *
            60 *
            60 *
            1000,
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

    case "All time":
      return {
        start:
          allTimeStartMs > 0
            ? allTimeStartMs
            : 0,
        end,
      };

    default:
      start.setHours(0, 0, 0, 0);
  }

  return {
    start:
      start.getTime(),
    end,
  };
}

function inDashboardPeriod(
  timestampMs: number,
  range: {
    start: number;
    end: number;
  },
) {
  return (
    timestampMs > 0 &&
    timestampMs >=
      range.start &&
    timestampMs <
      range.end
  );
}

function dashboardToMillis(value: unknown): number {
  if (!value) return 0;

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (typeof value === "object") {
    const record = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };

    if (typeof record.toMillis === "function") {
      return record.toMillis();
    }

    if (typeof record.toDate === "function") {
      const date = record.toDate();
      return date instanceof Date ? date.getTime() : 0;
    }

    const seconds = record.seconds ?? record._seconds;
    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function toDashboardLead(
  id: string,
  raw: Record<string, unknown>,
): DashboardLead {
  const username = String(
    raw.redditUsername ||
      raw.username ||
      "",
  )
    .trim()
    .replace(/^u\//i, "");

  const lastReplyText = cleanDashboardString(
    raw.lastReplyText ||
      raw.latestReplyText ||
      raw.replyText ||
      raw.lastInboundMessage ||
      raw.lastReply,
  );

  return {
    id,
    redditUsername: username,
    displayName:
      String(raw.displayName || username).trim() || username,
    avatarUrl:
      typeof raw.avatarUrl === "string" && raw.avatarUrl.trim()
        ? raw.avatarUrl.trim()
        : null,
    matchScore: dashboardNumber(raw.matchScore),
    whyTheyMatch: cleanDashboardString(raw.whyTheyMatch),
    sourceTitle: cleanDashboardString(raw.sourceTitle),
    sourceText: cleanDashboardString(raw.sourceText),
    sourceUrl:
      typeof raw.sourceUrl === "string" && raw.sourceUrl.trim()
        ? raw.sourceUrl.trim()
        : null,
    subreddit:
      typeof raw.subreddit === "string" && raw.subreddit.trim()
        ? raw.subreddit.trim()
        : null,
    status: cleanDashboardString(raw.status) || "found",
    outreachStatus:
      cleanDashboardString(raw.outreachStatus) || "not_started",
    campaignId:
      cleanDashboardString(raw.campaignId) || null,
    foundAtMs:
      dashboardToMillis(
        raw.lastFoundAt ||
          raw.foundAt ||
          raw.discoveredAt ||
          raw.createdAt ||
          raw.updatedAt,
      ),
    outreachSentAtMs:
      dashboardToMillis(
        raw.outreachSentAt ||
          raw.sentAt ||
          raw.lastOutreachAt,
      ),
    lastReplyText,
    lastReplyAtMs: dashboardToMillis(
      raw.lastReplyAt ||
        raw.latestReplyAt ||
        raw.repliedAt ||
        raw.lastInboundAt ||
        raw.updatedAt,
    ),
    lastReplyStatus:
      cleanDashboardString(
        raw.lastReplyStatus ||
          raw.replyStatus ||
          raw.status,
      ) || "Replied",
    foundFromPosts: raw.foundFromPosts === true,
    foundFromComments: raw.foundFromComments === true,
  };
}

const LINKEDIN_REQUEST_STATUSES = new Set([
  "connection_requested",
  "connection_request_sent",
  "invite_sent",
  "invitation_sent",
  "connection_pending",
  "requested",
  "request_sent",
  "already_pending",
]);

const LINKEDIN_MESSAGE_STATUSES = new Set([
  "sent",
  "message_sent",
  "dm_sent",
  "replied",
  "interested",
  "qualified",
  "meeting",
  "booked",
]);

function isDashboardLinkedInLead(raw: Record<string, unknown>) {
  const platform =
    cleanDashboardString(
      raw.platform ||
        raw.source,
    ).toLowerCase();

  const linkedinProviderId =
    cleanDashboardString(
      raw.linkedinId ||
        raw.linkedinProviderId ||
        raw.providerId ||
        raw.provider_id,
    );

  return (
    platform === "linkedin" ||
    Boolean(linkedinProviderId) ||
    Boolean(
      cleanDashboardString(
        raw.linkedinProfileUrl,
      ),
    )
  );
}

function toDashboardLinkedInLead(
  id: string,
  raw: Record<string, unknown>,
): DashboardLinkedInLead {
  const outreachStatus =
    cleanDashboardString(
      raw.outreachStatus,
    ).toLowerCase();

  const stage =
    cleanDashboardString(
      raw.stage ||
        raw.lastReplyStatus,
    ).toLowerCase();

  const linkedinProviderId =
    cleanDashboardString(
      raw.linkedinId ||
        raw.linkedinProviderId ||
        raw.providerId ||
        raw.provider_id,
    );

  const publicIdentifier =
    cleanDashboardString(
      raw.linkedinPublicIdentifier ||
        raw.publicIdentifier ||
        raw.linkedinUsername,
    );

  const profileUrl =
    cleanDashboardString(
      raw.linkedinProfileUrl ||
        raw.profileUrl,
    ) ||
    (
      publicIdentifier
        ? `https://www.linkedin.com/in/${encodeURIComponent(
            publicIdentifier,
          )}`
        : ""
    );

  const foundAtMs =
    dashboardToMillis(
      raw.createdAt ||
        raw.foundAt ||
        raw.discoveredAt ||
        raw.lastFoundAt,
    );

  /*
   * Keep this aligned with Connections -> Status.
   * These fields are what prove Bantico actually reached out to the lead.
   */
  const requestSentAtMs =
    dashboardToMillis(
      raw.linkedinInviteSentAt ||
        raw.manualConnectionRequestSentAt ||
        raw.outreachSentAt ||
        raw.lastConnectionCheckAt,
    );

  const requestEvidence = Boolean(
    requestSentAtMs ||
      raw.manualConnectionRequest === true ||
      raw.linkedinInviteAlreadyExisted === true ||
      [
        "connection_requested",
        "connection_request_sent",
        "invite_sent",
        "invitation_sent",
        "connection_pending",
        "request_sent",
        "requested",
        "connected",
        "accepted",
        "message_sent",
        "dm_sent",
        "sent",
        "replied",
        "interested",
        "qualified",
        "meeting",
        "booked",
      ].includes(
        outreachStatus,
      ),
  );

  const messageSentAtMs =
    dashboardToMillis(
      raw.linkedinFirstMessageSentAt ||
        raw.postAcceptanceMessageSentAt ||
        raw.lastOutgoingMessageAt ||
        raw.outreachSentAt ||
        raw.messageSentAt,
    ) ||
    (
      LINKEDIN_MESSAGE_STATUSES.has(
        outreachStatus,
      )
        ? dashboardToMillis(
            raw.updatedAt,
          ) ||
          foundAtMs
        : 0
    );

  const repliedByStatus =
    /repl|interested|qualified|positive|meeting|booked/.test(
      `${outreachStatus} ${stage}`,
    );

  const replyAtMs =
    dashboardToMillis(
      raw.lastIncomingMessageAt ||
        raw.lastReplyAt ||
        raw.latestReplyAt ||
        raw.repliedAt,
    ) ||
    (
      repliedByStatus
        ? dashboardToMillis(
            raw.updatedAt,
          ) ||
          foundAtMs
        : 0
    );

  return {
    id,
    name:
      cleanDashboardString(
        raw.displayName ||
          raw.fullName ||
          raw.name ||
          raw.username,
      ) ||
      publicIdentifier ||
      "LinkedIn prospect",
    avatarUrl:
      cleanDashboardString(
        raw.avatarUrl ||
          raw.profilePictureUrl ||
          raw.profile_picture_url ||
          raw.publicPictureUrl ||
          raw.profilePicture ||
          raw.participantPicture ||
          raw.profileImage ||
          raw.pictureUrl ||
          raw.photoUrl,
      ) || null,
    profileUrl,
    linkedinProviderId,
    publicIdentifier,
    matchScore:
      dashboardNumber(
        raw.matchScore,
      ),
    outreachStatus:
      outreachStatus ||
      "not_started",
    foundAtMs,
    requestSentAtMs,
    messageSentAtMs,
    replyAtMs,
    hasOutreachEvidence:
      requestEvidence,
    interested:
      /interested|qualified|positive|meeting|booked/.test(
        `${outreachStatus} ${stage}`,
      ),
    meeting:
      /meeting|booked/.test(
        `${outreachStatus} ${stage}`,
      ),
    excluded:
      raw.excluded === true ||
      raw.excludedFromOutreach ===
        true ||
      outreachStatus ===
        "excluded",
  };
}

function isDashboardXLead(
  raw: Record<string, unknown>,
) {
  const platform =
    cleanDashboardString(
      raw.platform ||
        raw.source ||
        raw.sourcePlatform ||
        raw.channel,
    )
      .toLowerCase();

  return (
    platform === "x" ||
    platform === "twitter" ||
    Boolean(
      cleanDashboardString(
        raw.xUsername ||
          raw.twitterUsername ||
          raw.xProfileUrl ||
          raw.twitterProfileUrl,
      ),
    )
  );
}

function toDashboardXLead(
  id: string,
  raw: Record<string, unknown>,
): DashboardXLead {
  const username =
    cleanDashboardString(
      raw.xUsername ||
        raw.twitterUsername ||
        raw.username ||
        raw.handle,
    ).replace(/^@+/, "");

  const status =
    cleanDashboardString(
      raw.outreachStatus ||
        raw.status,
    )
      .toLowerCase() ||
    "not_started";

  const foundAtMs =
    dashboardToMillis(
      raw.foundAt ||
        raw.discoveredAt ||
        raw.lastFoundAt ||
        raw.createdAt ||
        raw.updatedAt,
    );

  const sentAtMs =
    dashboardToMillis(
      raw.outreachSentAt ||
        raw.sentAt ||
        raw.lastOutreachAt,
    );

  const failedAtMs =
    dashboardToMillis(
      raw.outreachFailedAt ||
        raw.failedAt ||
        raw.lastFailureAt,
    );

  return {
    id,
    username,
    name:
      cleanDashboardString(
        raw.displayName,
      ) ||
      (
        username
          ? `@${username}`
          : "X prospect"
      ),
    matchScore:
      dashboardNumber(
        raw.matchScore ||
          raw.relevanceScore,
      ),
    outreachStatus:
      status,
    foundAtMs,
    sentAtMs,
    failedAtMs,
    error:
      cleanDashboardString(
        raw.outreachError ||
          raw.xLastOutreachError ||
          raw.lastError,
      ),
    excluded:
      raw.excluded === true ||
      raw.excludedFromOutreach === true ||
      raw.isExcluded === true ||
      status === "excluded" ||
      status === "do_not_contact",
  };
}

function toDashboardCampaign(
  id: string,
  raw: Record<string, unknown>,
): DashboardCampaign {
  const status =
    (
      cleanDashboardString(raw.status) ||
      "draft"
    ).toLowerCase();

  const active =
    raw.active === true ||
    status === "active" ||
    status === "running" ||
    status === "live";

  return {
    id,
    name:
      cleanDashboardString(
        raw.name ||
          raw.campaignName ||
          raw.title,
      ) || "Untitled campaign",
    status,
    active,
    sourcePlatform:
      cleanDashboardString(
        raw.sourcePlatform ||
          raw.platform ||
          raw.source,
      ).toLowerCase() ||
      "reddit",
    leadsFound:
      dashboardNumber(
        raw.leadsFound ??
          raw.leads,
      ),
    dmsSent:
      dashboardNumber(
        raw.dmsSent ??
          raw.sent,
      ),
    replies:
      dashboardNumber(
        raw.replies,
      ),
    positiveReplies:
      dashboardNumber(
        raw.positiveReplies,
      ),
    interested:
      dashboardNumber(
        raw.interested ??
          raw.positiveReplies,
      ),
    meetings:
      dashboardNumber(
        raw.meetings,
      ),
    startedAtMs:
      dashboardToMillis(
        raw.startedAt ||
          raw.started_at,
      ),
    createdAtMs:
      dashboardToMillis(
        raw.createdAt ||
          raw.created_at,
      ),
    lastOutreachAtMs:
      dashboardToMillis(
        raw.lastOutreachAt ||
          raw.last_outreach_at ||
          raw.outreachSentAt ||
          raw.sentAt,
      ),
    updatedAtMs:
      dashboardToMillis(
        raw.lastActivityAt ||
          raw.updatedAt ||
          raw.createdAt,
      ),
  };
}

function leadMeta(lead: DashboardLead) {
  if (lead.whyTheyMatch) return lead.whyTheyMatch;
  if (lead.sourceTitle) return lead.sourceTitle;
  if (lead.subreddit) return `Found in r/${lead.subreddit}`;
  return "Matched your business profile";
}

function normalizeDashboardRedditUsername(
  value: unknown,
) {
  return cleanDashboardString(value)
    .replace(
      /^https?:\/\/(?:www\.)?reddit\.com\/user\//i,
      "",
    )
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function dashboardMessageDirection(
  raw: Record<string, unknown>,
): "incoming" | "outgoing" {
  const direction =
    cleanDashboardString(
      raw.direction,
    ).toLowerCase();

  const outgoing =
    direction === "outgoing" ||
    direction === "sent" ||
    raw.isIncoming === false ||
    raw.incoming === false ||
    raw.isMine === true ||
    raw.fromMe === true;

  return outgoing
    ? "outgoing"
    : "incoming";
}

function toDashboardChatMessage(
  id: string,
  raw: Record<string, unknown>,
): DashboardChatMessage | null {
  const text =
    cleanDashboardString(
      raw.message ||
        raw.text ||
        raw.body ||
        raw.content,
    );

  const atMs =
    dashboardToMillis(
      raw.sentAt ||
        raw.createdAt ||
        raw.timestamp ||
        raw.createdTime ||
        raw.updatedAt,
    );

  if (!text || !atMs) {
    return null;
  }

  return {
    id,
    text,
    atMs,
    direction:
      dashboardMessageDirection(raw),
    source:
      cleanDashboardString(raw.source),
    campaignId:
      cleanDashboardString(
        raw.campaignId,
      ),
    leadId:
      cleanDashboardString(raw.leadId),
    directOutreachMention:
      raw.directOutreachMention ===
        true,
    directOutreachMentionTypes:
      Array.isArray(
        raw.directOutreachMentionTypes,
      )
        ? raw.directOutreachMentionTypes
            .map((value) =>
              cleanDashboardString(
                value,
              ),
            )
            .filter(Boolean)
        : [],
    directOutreachTrackingFingerprint:
      cleanDashboardString(
        raw.directOutreachTrackingFingerprint,
      ),
  };
}

function dashboardReplyStatus(
  lead: DashboardLead | null,
  chat: DashboardChatActivity,
  replyText = "",
) {
  const combined =
    [
      lead?.outreachStatus,
      lead?.status,
      lead?.lastReplyStatus,
      chat.intent,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

  if (
    combined.includes("meeting") ||
    combined.includes("booked")
  ) {
    return "Meeting";
  }

  if (
    combined.includes("interested") ||
    combined.includes("positive") ||
    combined.includes("qualified") ||
    combined.includes("pricing") ||
    combined.includes("demo")
  ) {
    return "Interested";
  }

  const normalizedReply =
    replyText
      .trim()
      .toLowerCase()
      .replace(/[’‘]/g, "'");

  /*
   * Explicit rejection/disqualification wins before any positive phrase.
   * Avoid a generic /\bno\b/ check because phrases like "no problem"
   * should not incorrectly become a rejection.
   */
  const explicitNegative =
    [
      /\bnot interested\b/,
      /\bno thanks\b/,
      /\bno thank you\b/,
      /\bdon't contact\b/,
      /\bdo not contact\b/,
      /\bstop messaging\b/,
      /\bleave me alone\b/,
      /\b(stopped|closed|shut down|ended)\b.{0,40}\b(business|store|company|brand)\b/,
      /\b(business|store|company|brand)\b.{0,40}\b(stopped|closed|shut down|ended)\b/,
      /\b(debt|debts|bankrupt|bankruptcy)\b/,
    ].some(
      (pattern) =>
        pattern.test(
          normalizedReply,
        ),
    );

  if (explicitNegative) {
    return "Replied";
  }

  /*
   * Positive buying intent includes direct yes/interest, willingness to
   * try the service, pricing questions, and trust/legitimacy objections
   * that happen after the prospect says they would be willing to buy.
   */
  const explicitInterest =
    [
      /\byes sure\b/,
      /\byes\b/,
      /\byeah\b/,
      /\byep\b/,
      /\bsure\b/,
      /\binterested\b/,
      /\bsounds good\b/,
      /\btell me more\b/,
      /\bwhat kind of help\b/,
      /\bwhat are you proposing\b/,
      /\bwhat do you offer\b/,
      /\bhow does it work\b/,
      /\bhow would it work\b/,
      /\bhow can you help\b/,
      /\bi would be willing\b/,
      /\bi'd be willing\b/,
      /\bi am willing\b/,
      /\bi'm willing\b/,
      /\bwould be willing to\b/,
      /\bi would try\b/,
      /\bi'd try\b/,
      /\bcan we try\b/,
      /\blet'?s try\b/,
      /\bpricing\b/,
      /\bprice\b/,
      /\bhow much\b/,
      /\bcost\b/,
      /\btest month\b/,
      /\bstart today\b/,
      /\bcan start\b/,
      /\bhow can you guarantee\b/,
      /\bguarantee\b.{0,40}\b(legit|service|work|results)\b/,
      /\blegit service\b/,
    ].some(
      (pattern) =>
        pattern.test(
          normalizedReply,
        ),
    );

  if (explicitInterest) {
    return "Interested";
  }

  return "Replied";
}

async function syncDashboardRedditChats(
  user: User,
  organisationId: string,
  workspaceId: string,
): Promise<SyncRedditChatsResponse> {
  const idToken =
    await user.getIdToken();

  const response =
    await fetch(
      SYNC_REDDIT_CHATS_URL,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${idToken}`,
          "Content-Type":
            "application/json",
        },
        body: JSON.stringify({
          data: {
            organisationId,
            workspaceId,
          },
        }),
      },
    );

  const payload =
    (await response
      .json()
      .catch(
        () => ({}),
      )) as CallableHttpResponse<
        SyncRedditChatsResponse
      >;

  if (
    !response.ok ||
    payload.error
  ) {
    const message =
      payload.error?.message ||
      `Reddit sync failed with status ${response.status}.`;

    // No Reddit account on this workspace is a normal state, not an error:
    // there is simply nothing to sync.
    if (/not connected|no reddit|not linked/i.test(message)) {
      return {};
    }

    throw new Error(message);
  }

  return payload.result ?? {};
}

function replyTone(
  status: string,
): DashboardReply["tone"] {
  const normalized =
    status.toLowerCase();

  if (
    normalized.includes("interested") ||
    normalized.includes("positive") ||
    normalized.includes("demo") ||
    normalized.includes("talk")
  ) {
    return "";
  }

  if (
    normalized.includes("reply") ||
    normalized.includes("respond")
  ) {
    return "purple";
  }

  return "neutral";
}

const visitorsCss = `
:root {
  --font-mono: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;
  --color-blue-500: oklch(62.3% .214 259.815);
  --color-gray-600: oklch(44.6% .03 256.802);
  --color-gray-700: oklch(37.3% .034 259.733);
  --color-black: #000;
  --color-white: #fff;
  --spacing: .25rem;
  --container-xs: 20rem;
  --container-sm: 24rem;
  --container-md: 28rem;
  --container-lg: 32rem;
  --container-xl: 36rem;
  --container-3xl: 48rem;
  --container-5xl: 64rem;

  --text-xs: .75rem;
  --text-sm: .875rem;
  --text-base: 1rem;
  --text-lg: 1.125rem;
  --text-xl: 1.25rem;
  --text-2xl: 1.5rem;
  --text-3xl: 1.875rem;
  --text-4xl: 2.25rem;
  --text-5xl: 3rem;
  --text-6xl: 3.75rem;
  --text-9xl: 8rem;

  --font-weight-normal: 400;
  --font-weight-medium: 500;
  --font-weight-semibold: 600;
  --font-weight-extrabold: 800;

  --tracking-tighter: -.05em;
  --tracking-normal: 0em;
  --tracking-widest: .1em;

  --leading-snug: 1.375;
  --leading-relaxed: 1.625;

  --radius-1: .125rem;
  --radius-2: .25rem;
  --radius-3: .375rem;
  --radius-4: .5rem;
  --radius-5: .75rem;
  --radius-6: 1rem;
  --radius-2xl: 1rem;
  --radius-3xl: 1.5rem;
  --radius-4xl: 2rem;

  --ease-out: cubic-bezier(0,0,.2,1);
  --ease-in-out: cubic-bezier(.4,0,.2,1);

  --blur-sm: 8px;
  --blur-md: 12px;
  --blur-lg: 16px;
  --blur-xl: 24px;
  --blur-2xl: 40px;

  --default-transition-duration: .15s;
  --default-transition-timing-function: cubic-bezier(.4,0,.2,1);

  --default-font-family: "OpenRunde","Open Runde","Inter",sans-serif;
  --default-mono-font-family: SF Mono,Menlo,"OpenRunde","Open Runde",sans-serif;

  --background: #fff;
  --background-subtle: #fafafa;

  --bg-1: #fff;
  --bg-2: #f5f5f5;
  --bg-3: #f0f0f0;
  --bg-4: #e8e8e8;

  --fg-1: #b3b3b3;
  --fg-2: #999;
  --fg-3: #666;
  --fg-4: #181925;

  --bg-a1: #00000008;
  --bg-a2: #0000000d;
  --bg-a3: #00000014;
  --bg-a4: #0000001f;

  --fg-a1: #0000004d;
  --fg-a2: #0006;
  --fg-a3: #0009;
  --fg-a4: #181925e0;

  --gray-1: #f7f7f7;
  --gray-2: #e0e0e0;
  --gray-3: #ccc;
  --gray-4: #b3b3b3;
  --gray-a1: #00000008;
  --gray-a2: #0000001a;
  --gray-a3: #0003;
  --gray-a4: #0000004d;

  --blue-1: #f0fbff;
  --blue-2: #c2f1ff;
  --blue-3: #4cd5ff;
  --blue-4: #00c4ff;

  --red-1: #fff3f0;
  --red-2: #ffe2db;
  --red-3: #ffd5cc;
  --red-4: #ff2f00;

  --green-1: #effbf2;
  --green-2: #c2efcd;
  --green-3: #71da8b;
  --green-4: #33c758;

  --amber-1: #fff8eb;
  --amber-2: #ffeac2;
  --amber-3: #ffc65c;
  --amber-4: #ffa600;

  --purple-1: #f1f1fe;
  --purple-2: #dad9fc;
  --purple-3: #b5b3f9;
  --purple-4: #918df6;

  --sky-1: #ebf2ff;
  --sky-2: #bed5fe;
  --sky-3: #689ffd;
  --sky-4: #2c78fc;

  --yellow-1: #fffdeb;
  --yellow-2: #fff6b3;
  --yellow-3: #ffec5c;
  --yellow-4: #f5d90a;

  --pink-1: #fff0f9;
  --pink-2: #ffc2e9;
  --pink-3: #f075c3;
  --pink-4: #d6409f;

  --orange-1: #fff6f0;
  --orange-2: #ffdac2;
  --orange-3: #ffa366;
  --orange-4: #f76808;

  --blue-a1: #00c4ff14;
  --blue-a2: #00c4ff29;
  --blue-a3: #00c4ff66;
  --blue-a4: #00c4ff;

  --red-a1: #ff2f0014;
  --red-a2: #ff2f0029;
  --red-a3: #ff2f0066;
  --red-a4: #ff2f00;

  --green-a1: #33c75814;
  --green-a2: #33c75829;
  --green-a3: #33c75866;
  --green-a4: #33c758;

  --amber-a1: #ffa60014;
  --amber-a2: #ffa60029;
  --amber-a3: #ffa60066;
  --amber-a4: #ffa600;

  --purple-a1: #918df614;
  --purple-a2: #918df629;
  --purple-a3: #918df666;
  --purple-a4: #918df6;

  --sky-a1: #2c78fc14;
  --sky-a2: #2c78fc29;
  --sky-a3: #2c78fc66;
  --sky-a4: #2c78fc;

  --yellow-a1: #f5d90a14;
  --yellow-a2: #f5d90a29;
  --yellow-a3: #f5d90a66;
  --yellow-a4: #f5d90a;

  --pink-a1: #d6409f14;
  --pink-a2: #d6409f29;
  --pink-a3: #d6409f66;
  --pink-a4: #d6409f;

  --orange-a1: #f7680814;
  --orange-a2: #f7680829;
  --orange-a3: #f7680866;
  --orange-a4: #f76808;

  --shadow-1: 0px 1px 1px #00000014,0px 0px 0px 1px #0000000d;
  --shadow-2: 0px 1px 3px #00000014,0px 0px 0px 1px #00000005;
  --shadow-3: 0px 1px 3px #0000000f,0px 8px 16px #0000000f,0px 0px 0px 1px #00000005;
  --shadow-4: 0px 3px 12px #0000000f,0px 4px 16px #0000000f,0px 0px 0px 1px #00000008;
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html,
body {
  margin: 0;
  min-height: 100%;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

button,
input,
select,
textarea {
  font: inherit;
}

button {
  border: 0;
}

a {
  color: inherit;
  text-decoration: none;
}

img,
svg {
  display: block;
}

.v-page {
  min-height: 100dvh;
  width: 100%;
  overflow-x: hidden;
  background: var(--background);
  color: var(--fg-3);
  font-family: var(--default-font-family, ui-sans-serif, system-ui, sans-serif);
  letter-spacing: -.02em;
  cursor: default;
}

.v-root {
  position: relative;
  display: flex;
  flex: 1;
  min-height: 100dvh;
  flex-direction: column;
}

.v-header {
  position: fixed;
  z-index: 50;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  flex-direction: column;
}

.v-header-blur {
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  bottom: -16px;
  pointer-events: none;
  background: color-mix(in srgb, var(--background) 1%, transparent);
  backdrop-filter: blur(16px);
  -webkit-backdrop-filter: blur(16px);
  mask: linear-gradient(to top, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 50%);
  -webkit-mask: linear-gradient(to top, rgba(0,0,0,0) 0%, rgba(0,0,0,1) 50%);
}

.v-header-gradient {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 32px;
  pointer-events: none;
  background: linear-gradient(to bottom, var(--background), transparent);
}

.v-container {
  width: 100%;
  max-width: var(--container-3xl);
  margin-inline: auto;
  padding-inline: 20px;
}

.v-header-inner {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding-top: 6px;
  padding-bottom: 6px;
}

.v-header-left,
.v-header-right {
  display: flex;
  align-items: center;
  gap: 12px;
}

.logo {
  width: 32px;
  height: 32px;
  color: var(--fg-4);
  flex-shrink: 0;
}

.logo:hover {
  opacity: .8;
}

.workspace-button {
  display: flex;
  height: 32px;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 0 10px 0 4px;
  border-radius: 999px;
  background: transparent;
  color: var(--fg-4);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all .15s var(--ease-out);
}

.workspace-button:hover {
  background: color-mix(in srgb, var(--bg-a2) 70%, transparent);
}

.workspace-favicon {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--bg-2);
  box-shadow: 0 0 0 1px rgba(0,0,0,.10);
  display: flex;
  align-items: center;
  justify-content: center;
}

.workspace-favicon-inner {
  width: 16px;
  height: 16px;
  border-radius: 999px;
  background: #181925;
  color: #fff;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 8px;
  font-weight: 600;
}

.avatar {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-4);
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.v-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 24px;
  width: 100%;
  padding-top: 58px;
  padding-bottom: 48px;
}

.top-controls {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.period-filter-wrap {
  position: relative;
}

.period-menu {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 80;
  width: 220px;
  min-width: 128px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--background);
  color: var(--fg-2);
  box-shadow: var(--shadow-3);
  transform-origin: top right;
  animation: periodMenuIn .15s var(--ease-out);
}

@keyframes periodMenuIn {
  from {
    opacity: 0;
    transform: translateY(-8px) scale(.95);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.period-menu-group {
  padding: 5px;
}

.period-menu-label {
  padding: 6px 8px 4px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.period-menu-item {
  width: 100%;
  min-height: 32px;
  padding: 6px 8px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
  text-align: left;
  cursor: default;
  transition: background .12s var(--ease-out);
}

.period-menu-item:hover {
  background: var(--bg-a1);
}

.period-menu-item-inner {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.period-menu-selected-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 999px;
  background: var(--purple-4);
}

.period-menu-separator {
  height: 1px;
  background: var(--bg-3);
}

.pill-button,
.round-button {
  background: var(--background);
  color: var(--fg-4);
  box-shadow: 0px 1px 1px rgba(0,0,0,.08), 0px 0px 0px 1px rgba(0,0,0,.05);
  transition: all .15s;
  cursor: pointer;
}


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

.acquisition-switch-pill {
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

.acquisition-switch-pill.run { right:35px; }
.acquisition-switch-pill.stop { right:1px; }

.pill-button:hover,
.round-button:hover {
  box-shadow: 0px 1px 1px rgba(0,0,0,.12), 0px 0px 0px 1px rgba(0,0,0,.10);
}

.pill-button {
  height: 32px;
  border-radius: 999px;
  padding: 0 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 500;
}

.round-button {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
}

.metrics {
  display: flex;
  width: 100%;
  align-items: flex-start;
  gap: 32px;
  overflow-x: auto;
  scrollbar-width: none;
}

.metrics::-webkit-scrollbar { display: none; }

.metric {
  min-width: 64px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.metric-label-row {
  display: flex;
  align-items: center;
  gap: 6px;
}

.metric-label {
  margin: 0;
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  line-height: 20px;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
}

.dot-purple { background: var(--purple-4); }
.dot-green { background: var(--green-4); }
.dot-gray { background: var(--gray-2); }

.metric-value {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 16px;
  font-weight: 500;
}

.delta {
  width: fit-content;
  height: 16px;
  padding: 0 4px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  font-size: 11px;
  font-weight: 500;
}

.delta-positive {
  background: var(--green-1);
  color: var(--green-4);
}

.delta-neutral {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.delta-negative {
  background: var(--red-1);
  color: var(--red-4);
}

.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0,1fr));
  gap: 24px;
}

.card {
  width: 100%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 16px;
  background: var(--background);
  box-shadow: var(--shadow-2);
}

.card-header {
  padding: 16px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.card-title {
  width: 100%;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 1;
  font-weight: 500;
  display: flex;
  align-items: center;
  gap: 4px;
}

.card-title-muted {
  color: var(--fg-2);
}

.mini-action {
  height: 24px;
  padding: 0 4px 0 8px;
  border-radius: 999px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  white-space: nowrap;
  cursor: pointer;
}

.mini-action:hover {
  background: var(--bg-a2);
}

.realtime-content {
  min-height: 80px;
  height: 80px;
  display: flex;
  align-items: flex-end;
  padding: 0 16px 0;
}

.realtime-bar-slot {
  height: 100%;
  flex: 1;
  padding: 0 1px;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
}

.realtime-bar {
  width: 100%;
  border-radius: 999px;
  flex-shrink: 0;
}

.realtime-bar.hot {
  height: 72px;
  background: color-mix(in srgb, var(--purple-4) 100%, transparent);
}

.realtime-bar.cold {
  height: 9.66667px;
  background: color-mix(in srgb, var(--sky-2) 30%, transparent);
}

.score-content {
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 0 16px 16px;
}

.score-ring {
  position: relative;
  width: 64px;
  height: 64px;
  flex-shrink: 0;
}

.score-ring svg {
  width: 64px;
  height: 64px;
}

.score-number {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-4);
  font-size: 18px;
  font-weight: 500;
}

.score-copy h5 {
  margin: 0;
  color: var(--fg-4);
  font-size: 16px;
  font-weight: 500;
}

.score-copy p {
  margin: 2px 0 0;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  max-width: 256px;
}

.stat-card-content {
  padding: 0 16px 16px;
  display: flex;
  align-items: flex-end;
  position: relative;
  min-height: 46px;
}

.visitors-stat-header-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 6px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
}

.visitors-revenue-content {
  padding: 0 16px 16px;
  display: flex;
  align-items: flex-end;
  gap: 16px;
  position: relative;
  min-height: 58px;
}

.visitors-revenue-value {
  width: 50%;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.visitors-sparkline {
  width: 50%;
  height: 40px;
  position: absolute;
  right: 16px;
  bottom: 16px;
}

.visitors-sales-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.visitors-sales-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.visitors-sales-value {
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.visitors-sales-copy {
  width: 50%;
  margin-top: -8px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.big-stat {
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
}

.header-badge-button {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  flex-shrink: 0;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  white-space: nowrap;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.header-badge-button:hover {
  background: var(--bg-a2);
  color: var(--fg-3);
}

.stat-side-copy {
  margin-left: auto;
  width: 50%;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.latest-replies-badge {
  height: 20px;
  min-width: 20px;
  width: fit-content;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border-radius: 5px;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 12px;
  line-height: 16px;
  font-weight: 500;
  white-space: nowrap;
}

.latest-replies-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.latest-replies-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
}

.latest-replies-value {
  display: inline-flex;
  align-items: center;
  color: var(--fg-4);
  font-size: 24px;
  line-height: 32px;
  font-weight: 500;
}

.latest-replies-copy {
  width: 50%;
  margin-top: -8px;
  color: var(--fg-2);
  font-size: 14px;
  line-height: 18px;
  text-align: right;
  text-wrap: balance;
}

.action-content {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.action-row,
.reply-preview {
  min-height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--bg-a1);
}

.campaign-list {
  padding: 0 16px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.campaign-progress-row {
  position: relative;
  height: 36px;
  min-height: 36px;
  display: flex;
  align-items: center;
  overflow: hidden;
  border-radius: 8px;
}

.campaign-progress-bg {
  position: absolute;
  inset: 0 auto 0 0;
  height: 36px;
  border-radius: 8px;
  background: var(--bg-a2);
}

.campaign-progress-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
}

.campaign-audience-stack {
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.campaign-audience-avatar {
  width: 16.5px;
  height: 16.5px;
  border-radius: 999px;
  object-fit: cover;
  background: var(--bg-3);
  box-shadow: 0 0 0 1px var(--background);
}

.campaign-audience-avatar + .campaign-audience-avatar {
  margin-left: -6px;
}

.action-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--green-4);
  flex-shrink: 0;
}

.action-copy,
.reply-preview-copy {
  min-width: 0;
  flex: 1;
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
}

.action-count {
  color: var(--fg-2);
  font-size: 12px;
  flex-shrink: 0;
}

.reply-preview {
  align-items: flex-start;
}

.reply-avatar {
  width: 24px;
  height: 24px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-3);
  color: var(--fg-3);
  font-size: 10px;
  font-weight: 600;
  flex-shrink: 0;
}

.reply-preview-copy strong {
  display: block;
  font-weight: 500;
  margin-bottom: 2px;
}

.reply-preview-copy span {
  color: var(--fg-2);
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.lead-list,
.reply-list {
  padding: 0 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.reddit-profile-list {
  padding: 0 8px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.reddit-profile-row {
  min-height: 40px;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 6px 10px;
  border-radius: 8px;
  transition: background .15s var(--ease-out);
}

.reddit-profile-row:hover {
  background: var(--bg-a1);
}

.reddit-profile-avatar {
  width: 16.5px;
  height: 16.5px;
  margin-top: .25px;
  border-radius: 999px;
  object-fit: cover;
  flex-shrink: 0;
  background: var(--bg-3);
}

.reddit-profile-main {
  min-width: 0;
  flex: 1;
}

.reddit-profile-name {
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reddit-profile-meta {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reddit-profile-side {
  display: flex;
  align-items: center;
  align-self: flex-start;
  gap: 6px;
  flex-shrink: 0;
}

.lead-item,
.reply-item {
  min-height: 54px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  transition: background .15s var(--ease-out);
}

.lead-item:hover,
.reply-item:hover {
  background: var(--bg-a1);
}

.lead-avatar,
.reply-item-avatar {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-3);
  color: var(--fg-3);
  font-size: 11px;
  font-weight: 600;
}

.lead-main,
.reply-item-main {
  min-width: 0;
  flex: 1;
}

.lead-name,
.reply-item-name {
  color: var(--fg-4);
  font-size: 13px;
  line-height: 17px;
  font-weight: 500;
}

.lead-meta,
.reply-item-copy {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.intent-pill {
  flex-shrink: 0;
  height: 20px;
  padding: 0 7px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  background: var(--green-1);
  color: var(--green-4);
  font-size: 11px;
  font-weight: 500;
}

.intent-pill.neutral {
  background: var(--bg-a1);
  color: var(--fg-2);
}

.intent-pill.purple {
  background: #e1d8fd;
  color: #483e98;
  border-radius: 999px;
}

.section-summary {
  padding: 0 16px 12px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 17px;
}

.spark {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 50%;
  height: 40px;
}

.list-card {
  height: 320px;
}

.tabs {
  display: flex;
  align-items: center;
  gap: 12px;
}

.tabs button {
  padding: 0;
  background: transparent;
  color: var(--fg-2);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
}

.tabs button.active,
.tabs button:hover {
  color: var(--fg-4);
}

.list-content {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
  padding: 0 8px 4px;
  mask-image: linear-gradient(to bottom,black,black calc(100% - 3rem),transparent);
  -webkit-mask-image: linear-gradient(to bottom,black,black calc(100% - 3rem),transparent);
}

.row {
  position: relative;
  height: 40px;
  display: flex;
  align-items: center;
  overflow: hidden;
  cursor: pointer;
}

.row-bg {
  position: absolute;
  inset: 2px auto 2px 0;
  border-radius: 8px;
  background: var(--bg-a2);
}

.row-inner {
  position: relative;
  z-index: 1;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
}

.row-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-2);
  font-size: 12px;
}

.row-name {
  min-width: 0;
  flex: 1;
  color: var(--fg-4);
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row:hover .row-name {
  text-decoration: underline;
}

.row-count {
  color: var(--fg-3);
  font-size: 14px;
  flex-shrink: 0;
}

.empty-card-content {
  height: 100%;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
}

.empty-icon {
  width: 40px;
  height: 32px;
  border-radius: 999px;
  border: 1px solid var(--bg-3);
  color: var(--fg-1);
  display: flex;
  align-items: center;
  justify-content: center;
}

.empty-text {
  color: var(--fg-1);
  font-size: 14px;
  font-weight: 500;
}



.pipeline-card-content {
  position: relative;
  min-height: 190px;
  padding: 0 16px 0;
  display: flex;
  flex-direction: column;
}

.pipeline-card-copy {
  position: relative;
  z-index: 2;
}

.pipeline-card-chart {
  width: 100%;
  min-height: 64px;
  height: 64px;
  margin-top: auto;
  display: flex;
  align-items: flex-end;
}

.pipeline-bars {
  width: 100%;
  height: 100%;
  min-height: 64px;
  display: flex;
  align-items: flex-end;
}

.pipeline-bar-slot {
  position: relative;
  flex: 1;
  height: 100%;
  overflow: hidden;
  padding: 0 1px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  cursor: pointer;
}

.pipeline-bar-hover {
  position: absolute;
  inset: 0;
  z-index: 5;
  background: var(--bg-3);
  border-radius: 2px;
  pointer-events: none;
}

.pipeline-bar {
  position: relative;
  z-index: 10;
  width: 100%;
  flex-shrink: 0;
  border-radius: 999px;
  transition:
    height .3s var(--ease-out),
    background .15s var(--ease-out);
}

/* Visitors-style "empty / no value" baseline */
.pipeline-bar.empty {
  height: 9.66667px;
  background: color-mix(in srgb, var(--green-2) 30%, transparent);
}

/* Real pipeline activity */
.pipeline-bar.active {
  background: var(--green-4);
}

.pipeline-bar-slot:hover .pipeline-bar.active {
  background: color-mix(in srgb, var(--green-4) 82%, black 0%);
}

.pipeline-modal-backdrop {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(24,25,37,.18);
}

.pipeline-modal {
  position: relative;
  width: 100%;
  max-width: 320px;
  overflow: hidden;
  border-radius: 20px;
  background: var(--background);
  box-shadow: var(--shadow-4);
}

.pipeline-modal-close {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 2;
  width: 30px;
  height: 30px;
  padding: 0;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-2);
  cursor: pointer;
  transition: background .15s var(--ease-out), color .15s var(--ease-out);
}

.pipeline-modal-close:hover {
  background: var(--bg-a2);
  color: var(--fg-4);
}

.pipeline-modal-header {
  padding: 24px 24px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
}

.pipeline-modal-subtitle {
  height: 24px;
  padding: 0 8px;
  border-radius: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--bg-a1);
  color: var(--fg-2);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.pipeline-modal-title {
  margin: 0;
  color: var(--fg-4);
  font-size: 20px;
  line-height: 24px;
  font-weight: 500;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-copy {
  max-width: 288px;
  margin: 0;
  color: var(--fg-3);
  font-size: 14px;
  line-height: 20px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-main {
  width: 100%;
  padding: 20px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.pipeline-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.pipeline-field-label-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.pipeline-field-label {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.pipeline-field-hint {
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.pipeline-input-wrap {
  height: 44px;
  display: flex;
  align-items: center;
  overflow: hidden;
  border-radius: 12px;
  background: var(--bg-a1);
  box-shadow: inset 0 0 0 1px var(--bg-a1);
}

.pipeline-currency {
  padding-left: 14px;
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.pipeline-input {
  width: 100%;
  height: 44px;
  padding: 0 14px 0 5px;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.pipeline-input::placeholder {
  color: var(--fg-1);
}

.pipeline-formula {
  padding: 12px;
  border-radius: 12px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 12px;
  line-height: 17px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-formula strong {
  color: var(--fg-4);
  font-weight: 500;
}

.pipeline-example {
  margin: 0;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 17px;
  text-align: center;
  text-wrap: balance;
}

.pipeline-modal-actions {
  padding: 0 24px 24px;
}

.pipeline-primary-button {
  width: 100%;
  height: 44px;
  padding: 0 20px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--purple-4);
  color: #fff;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: opacity .15s var(--ease-out), transform .15s var(--ease-out);
}

.pipeline-primary-button:hover:not(:disabled) {
  opacity: .9;
}

.pipeline-primary-button:active:not(:disabled) {
  transform: scale(.99);
}

.pipeline-primary-button:disabled {
  background: var(--purple-2);
  color: #fff;
  cursor: not-allowed;
}

.bottom-wrap {
  position: fixed;
  z-index: 50;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  padding: 0 20px 16px;
  max-width: 100%;
}

.bottom-shell {
  width: 254.305px;
  height: 42px;
  min-height: 42px;
  overflow: hidden;
  border-radius: 20px;
  background: #14141f;
  box-shadow: var(--shadow-3);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}

.bottom-nav {
  height: 42px;
  padding: 4px;
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
}

.nav-item {
  position: relative;
  min-width: 36px;
  min-height: 36px;
  padding: 0 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #9192a1;
}

.nav-item.active {
  color: #eaeaeb;
}

.nav-item.live {
  color: #9580ff;
}

.nav-pill {
  position: absolute;
  inset: 0;
  border-radius: 999px;
  background: #333447;
}

.nav-content {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 4px;
}

@media (min-width: 768px) {
  .v-header-gradient {
    display: none;
  }
}

@media (max-width: 767px) {
  .cards {
    grid-template-columns: 1fr;
  }
}


/* Company space profile: Supabase project-overview layout */
.sb-company-space {
  width:100%;
  padding:42px 28px 20px;
  display:grid;
  grid-template-columns:minmax(520px,.98fr) minmax(520px,1.02fr);
  gap:56px;
  align-items:stretch;
}

.sb-company-profile {
  min-width:0;
  display:flex;
  flex-direction:column;
  justify-content:center;
  padding:18px 18px 18px 18px;
}

.sb-company-header {
  min-width:0;
  margin-bottom:28px;
}

.sb-company-name {
  margin:0;
  max-width:100%;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.sb-company-url-row {
  min-height:32px;
  margin-top:6px;
  display:flex;
  align-items:center;
  gap:10px;
}

.sb-company-url {
  min-width:0;
  color:var(--fg-3);
  font-size:14px;
  line-height:20px;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.sb-company-url:hover { color:var(--fg-4); }

.sb-company-copy-button {
  height:28px;
  padding:0 10px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  gap:6px;
  flex:0 0 auto;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:var(--fg-3);
  font-size:12px;
  font-weight:500;
  cursor:pointer;
}

.sb-company-copy-button:hover {
  background:#fafafa;
  color:var(--fg-4);
}

.sb-company-meta {
  display:grid;
  grid-template-columns:repeat(2,minmax(0,1fr));
  column-gap:54px;
  row-gap:22px;
  width:100%;
  max-width:650px;
}

.sb-company-meta-item {
  min-width:0;
  min-height:66px;
  display:grid;
  grid-template-columns:64px minmax(0,1fr);
  align-items:center;
  gap:16px;
  border-radius:9px;
  cursor:default;
}

.sb-company-meta-icon {
  width:64px;
  height:64px;
  display:flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  color:var(--fg-4);
  transition:background .14s ease,border-color .14s ease,box-shadow .14s ease;
}

.sb-company-meta-item:hover .sb-company-meta-icon {
  background:#f7f7f7;
  border-color:rgba(24,25,37,.14);
  box-shadow:0 1px 2px rgba(0,0,0,.025);
}

.sb-company-meta-item:hover .sb-company-meta-value {
  color:var(--fg-4);
}

.sb-company-meta-copy { min-width:0; }

.sb-company-meta-label {
  display:block;
  color:var(--fg-3);
  font-size:10px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.12em;
  text-transform:uppercase;
}

.sb-company-meta-value {
  display:block;
  margin-top:6px;
  color:var(--fg-3);
  font-size:16px;
  line-height:22px;
  font-weight:400;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
  transition:color .14s ease;
}

.sb-company-map {
  min-height:420px;
  position:relative;
  display:flex;
  align-items:center;
  justify-content:center;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.10);
  border-radius:9px;
  background-color:#fff;
  background-image:radial-gradient(rgba(24,25,37,.13) .65px, transparent .65px);
  background-size:15px 15px;
}

.sb-company-map::before,
.sb-company-map::after {
  content:"";
  position:absolute;
  width:420px;
  height:1px;
  background:rgba(24,25,37,.055);
}
.sb-company-map::before { transform:rotate(24deg); }
.sb-company-map::after { transform:rotate(-21deg); }

.sb-company-node {
  position:relative;
  z-index:2;
  width:min(320px,calc(100% - 70px));
  min-height:94px;
  display:flex;
  align-items:center;
  gap:12px;
  padding:14px;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 2px 8px rgba(0,0,0,.035);
}

.sb-company-node-logo {
  width:38px;
  height:38px;
  flex:0 0 38px;
  display:flex;
  align-items:center;
  justify-content:center;
  overflow:hidden;
  border-radius:7px;
  background:var(--bg-2);
  color:var(--fg-3);
}
.sb-company-node-logo img { width:100%; height:100%; object-fit:cover; }
.sb-company-node-copy { min-width:0; flex:1; }
.sb-company-node-name {
  color:var(--fg-4);
  font-size:13px;
  line-height:18px;
  font-weight:500;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.sb-company-node-meta {
  margin-top:2px;
  color:var(--fg-2);
  font-size:11px;
  line-height:16px;
  overflow:hidden;
  text-overflow:ellipsis;
  white-space:nowrap;
}
.sb-company-node-side {
  flex:0 0 auto;
  align-self:stretch;
  display:flex;
  flex-direction:column;
  align-items:flex-end;
  justify-content:space-between;
  gap:10px;
}

.sb-company-country-flag {
  width:30px;
  height:30px;
  flex:0 0 30px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.09);
  border-radius:999px;
  background:#fff;
  overflow:hidden;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.sb-company-country-flag img,
.sb-company-country-flag svg {
  width:22px;
  height:22px;
  display:block;
}

.sb-company-node-status {
  flex:0 0 auto;
  display:inline-flex;
  align-items:center;
  gap:5px;
  color:var(--fg-2);
  font-size:10px;
}
.sb-company-node-status i {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--green-4);
}

@media (max-width: 1180px) {
  .sb-company-space {
    grid-template-columns:minmax(440px,.92fr) minmax(420px,1.08fr);
    gap:32px;
  }
  .sb-company-meta { column-gap:28px; }
}

@media (max-width: 980px) {
  .sb-company-space { grid-template-columns:1fr; gap:26px; }
  .sb-company-profile { padding-inline:0; }
  .sb-company-meta { max-width:none; }
  .sb-company-map { min-height:320px; }
}

@media (max-width: 680px) {
  .sb-company-space { padding:28px 18px 16px; }
  .sb-company-name { font-size:25px; line-height:32px; }
  .sb-company-meta { grid-template-columns:1fr; gap:14px; }
  .sb-company-map { min-height:240px; }
}

/* Supabase-style dashboard refresh */
.v-container {
  width: 100%;
  max-width: none;
  margin-inline: 0;
  padding-inline: 28px;
}

.v-main {
  gap: 28px;
  padding-top: 72px;
  padding-bottom: 72px;
}

.sb-overview {
  width: 100%;
  padding: 0 28px;
}

.sb-overview-heading,
.sb-section-heading {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.sb-overview-heading-left,
.sb-section-heading-left {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 18px;
}

.sb-drag-handle {
  width: 9px;
  height: 14px;
  flex: 0 0 auto;
  opacity: .55;
  background-image: radial-gradient(circle, #8f8f8f 1px, transparent 1.2px);
  background-size: 4px 4px;
  cursor: grab;
  touch-action: none;
  transition: opacity .12s ease;
}

.sb-drag-handle:hover {
  opacity: .9;
}

.sb-drag-handle:active {
  cursor: grabbing;
}

.sb-draggable-section {
  position: relative;
  transition:
    opacity .14s ease,
    transform .14s ease,
    box-shadow .14s ease;
}

.sb-draggable-section.sb-section-dragging {
  opacity: .46;
}

.sb-draggable-section.sb-section-drop-target::before {
  content: "";
  position: absolute;
  z-index: 5;
  left: 0;
  right: 0;
  top: -8px;
  height: 2px;
  border-radius: 999px;
  background: var(--purple-4);
  pointer-events: none;
}

.sb-overview-stat {
  display: inline-flex;
  align-items: baseline;
  gap: 7px;
  color: var(--fg-4);
  font-size: 16px;
  line-height: 22px;
  white-space: nowrap;
}

.sb-overview-stat strong {
  font-size: 18px;
  font-weight: 500;
}

.sb-overview-stat span {
  color: var(--fg-3);
  font-weight: 450;
}

.sb-dashboard-controls {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sb-dashboard-controls .top-controls {
  width: auto;
  gap: 10px;
}

.sb-metric-strip {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  align-items: stretch;
  gap: 12px;
  padding: 0;
}

.sb-metric-strip::-webkit-scrollbar { display: none; }

.sb-metric-card {
  min-width: 0;
  width: 100%;
  height: 196px;
  display: flex;
  flex-direction: column;
  padding: 16px;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.02);
}

.sb-metric-card-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.sb-metric-label {
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 10px;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.sb-metric-value {
  margin-top: 5px;
  color: var(--fg-4);
  font-size: 17px;
  line-height: 22px;
  font-weight: 500;
}

.sb-metric-meta {
  color: var(--fg-2);
  font-size: 10px;
  white-space: nowrap;
}

.sb-metric-chart {
  position: relative;
  flex: 1;
  min-height: 0;
  margin-top: 15px;
}

.sb-metric-bars {
  position: absolute;
  inset: 5px 0 26px;
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.sb-metric-bar-slot {
  position: relative;
  height: 100%;
  flex: 1;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  border-radius: 3px;
  outline: none;
  cursor: crosshair;
}

.sb-metric-bar-slot::before {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: 3px;
  background: transparent;
  pointer-events: none;
}

.sb-metric-bar-slot:hover::before,
.sb-metric-bar-slot.hovered::before,
.sb-metric-bar-slot:focus-visible::before {
  background: rgba(24,25,37,.035);
}

.sb-metric-bar {
  position: relative;
  z-index: 1;
  width: min(20px, 72%);
  min-width: 6px;
  border-radius: 1px 1px 0 0;
  background: #45ca92;
  transition: filter .12s ease, opacity .12s ease;
  pointer-events: none;
}

.sb-metric-bar-slot:hover .sb-metric-bar,
.sb-metric-bar-slot.hovered .sb-metric-bar,
.sb-metric-bar-slot:focus-visible .sb-metric-bar {
  filter: brightness(.94);
}

.sb-metric-tooltip {
  position: absolute;
  z-index: 20;
  top: 0;
  width: 148px;
  padding: 9px 10px;
  border: 1px solid rgba(24,25,37,.08);
  border-radius: 7px;
  background: rgba(255,255,255,.98);
  box-shadow: 0 8px 24px rgba(24,25,37,.12), 0 1px 3px rgba(24,25,37,.08);
  transform: translate(-50%, -8px);
  color: var(--fg-3);
  pointer-events: none;
}

.sb-metric-tooltip-date {
  margin-bottom: 7px;
  color: var(--fg-3);
  font-size: 11px;
  line-height: 15px;
  font-weight: 500;
}

.sb-metric-tooltip-row {
  display: grid;
  grid-template-columns: 8px minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 11px;
  line-height: 15px;
}

.sb-metric-tooltip-dot {
  width: 7px;
  height: 7px;
  border-radius: 1px;
  background: #45ca92;
}

.sb-metric-tooltip-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--fg-2);
}

.sb-metric-tooltip-row strong {
  color: var(--fg-4);
  font-weight: 600;
}

.sb-metric-empty {
  position: absolute;
  inset: 0 0 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--fg-1);
  font-size: 11px;
}

.sb-metric-axis {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 9px;
}

.sb-section {
  width: 100%;
  padding: 0 28px;
}

.sb-section-title {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--fg-4);
  font-size: 17px;
  line-height: 24px;
  font-weight: 500;
}

.sb-section-action {
  color: var(--fg-2);
  font-size: 12px;
}

.sb-chart-panel {
  width: 100%;
  min-height: 360px;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 8px;
  background: #fff;
}

.sb-chart-panel > * {
  width: 100% !important;
  max-width: none !important;
  margin-inline: 0 !important;
}

.sb-channel-grid {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.sb-channel-card {
  min-width: 0;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 8px;
  background: #fff;
}

.sb-channel-card-header {
  min-height: 72px;
  padding: 14px 16px 12px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  border-bottom: 1px solid rgba(24,25,37,.08);
}

.sb-channel-card-title {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 20px;
  font-weight: 500;
}

.sb-channel-card-description {
  max-width: 420px;
  margin-top: 3px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 17px;
}

.sb-channel-card-action {
  height: 26px;
  flex: 0 0 auto;
  padding: 0 5px 0 9px;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
  transition: background .12s ease;
}

.sb-channel-card-action:hover {
  background: var(--bg-a2);
}

.sb-channel-metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
}

.sb-channel-metric {
  min-width: 0;
  min-height: 108px;
  padding: 14px 16px;
  border-right: 1px solid rgba(24,25,37,.08);
}

.sb-channel-metric:last-child {
  border-right: 0;
}

.sb-channel-metric-label {
  color: var(--fg-2);
  font-family: var(--font-mono);
  font-size: 9px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .07em;
  text-transform: uppercase;
}

.sb-channel-metric-value {
  margin-top: 7px;
  color: var(--fg-4);
  font-size: 22px;
  line-height: 28px;
  font-weight: 500;
  letter-spacing: -.025em;
}

.sb-channel-metric-detail {
  margin-top: 4px;
  overflow: hidden;
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  text-overflow: ellipsis;
}

.sb-reports {
  overflow: hidden;
}

.sb-reports .cards {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  width: 100%;
}

.sb-reports .cards::-webkit-scrollbar {
  display: none;
}

.sb-reports .card {
  width: 100%;
  min-width: 0;
  height: 128px;
  scroll-snap-align: start;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 8px;
  background: #fff;
  box-shadow: none;
}

.sb-reports .card-header {
  min-height: 50px;
  padding: 14px 16px 10px;
}

.sb-reports .card-title {
  font-size: 14px;
  line-height: 20px;
}

.sb-reports-card-actions {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex-shrink: 0;
}

.sb-reports .section-summary,
.sb-reports .action-content,
.sb-reports .stat-card-content,
.sb-reports .visitors-sales-content,
.sb-reports .reddit-profile-list {
  font-size: 12px;
}

@media (max-width: 1280px) {
  .sb-metric-strip {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }

  .sb-channel-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .sb-channel-metric:nth-child(2) {
    border-right: 0;
  }

  .sb-channel-metric:nth-child(-n + 2) {
    border-bottom: 1px solid rgba(24,25,37,.08);
  }

  .sb-reports .cards {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}


/* Bantico admin: per-base operator controls */
.sb-operator-section {
  width: 100%;
  padding: 4px 28px 0;
}

.sb-operator-heading {
  width: 100%;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 14px;
}

.sb-operator-heading-copy {
  min-width: 0;
}

.sb-operator-kicker {
  color: var(--fg-2);
  font-size: 11px;
  line-height: 14px;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
  margin-bottom: 4px;
}

.sb-operator-title {
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.sb-operator-subtitle {
  margin-top: 3px;
  color: var(--fg-2);
  font-size: 13px;
  line-height: 18px;
}

.sb-operator-global-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.sb-operator-action {
  height: 30px;
  padding: 0 10px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--background);
  color: var(--fg-4);
  box-shadow: 0 1px 1px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.06);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.sb-operator-action:hover { background: var(--bg-a1); }
.sb-operator-action.stop { color: var(--fg-3); }

.sb-operator-channel {
  width: 100%;
}

.sb-operator-channel + .sb-operator-channel {
  margin-top: 22px;
  padding-top: 20px;
  border-top: 1px solid rgba(24,25,37,.08);
}

.sb-operator-channel-heading {
  margin-bottom: 10px;
}

.sb-operator-channel-name {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 18px;
  font-weight: 600;
}

.sb-operator-channel-detail {
  margin-top: 2px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.sb-operator-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0,1fr));
  gap: 12px;
}

.sb-operator-card {
  min-width: 0;
  min-height: 118px;
  padding: 14px 14px 13px;
  border-radius: 12px;
  background: var(--background);
  box-shadow: var(--shadow-2);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 18px;
}

.sb-operator-card-top,
.sb-operator-card-bottom {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.sb-operator-card-bottom { align-items: center; }

.sb-operator-card-title {
  color: var(--fg-4);
  font-size: 14px;
  line-height: 18px;
  font-weight: 500;
}

.sb-operator-card-description {
  margin-top: 3px;
  max-width: 260px;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

.sb-operator-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  color: var(--fg-3);
  font-size: 12px;
  font-weight: 500;
  white-space: nowrap;
}

.sb-operator-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--gray-3);
}

.sb-operator-status.running .sb-operator-status-dot { background: var(--green-4); }
.sb-operator-status.busy .sb-operator-status-dot { background: var(--amber-4); }

.sb-operator-feedback {
  margin-top: -8px;
  padding: 7px 8px;
  border-radius: 8px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 11px;
  line-height: 15px;
  overflow-wrap: anywhere;
}

.sb-operator-feedback.success {
  background: var(--green-1);
  color: var(--green-4);
}

.sb-operator-feedback.error {
  background: var(--red-1);
  color: var(--red-4);
}

.sb-operator-meta {
  min-width: 0;
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-operator-control-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.sb-operator-run-once {
  height: 28px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--bg-a1);
  color: var(--fg-3);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
.sb-operator-run-once:hover { background: var(--bg-a2); color: var(--fg-4); }
.sb-operator-run-once:disabled { opacity: .45; cursor: default; }

@media (max-width: 1180px) {
  .sb-operator-grid { grid-template-columns: repeat(2, minmax(0,1fr)); }
}


.sb-admin-status-section {
  margin-top: 18px;
}

.sb-admin-status-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  border: 1px solid var(--bg-3);
  border-radius: 12px;
  overflow: hidden;
  background: var(--background);
}

.sb-admin-status-card {
  min-width: 0;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-right: 1px solid var(--bg-3);
}

.sb-admin-status-card:last-child {
  border-right: 0;
}

.sb-admin-status-label {
  color: var(--fg-2);
  font-size: 11px;
  line-height: 16px;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.sb-admin-status-value-row {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--fg-4);
  font-size: 14px;
}

.sb-admin-status-value-row strong,
.sb-admin-status-number {
  color: var(--fg-4);
  font-size: 18px;
  line-height: 24px;
  font-weight: 500;
}

.sb-admin-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  flex: 0 0 auto;
  background: var(--gray-3);
}

.sb-admin-status-dot.running { background: var(--green-4); }
.sb-admin-status-dot.stopped { background: var(--gray-3); }

.sb-admin-status-detail {
  color: var(--fg-2);
  font-size: 12px;
  line-height: 16px;
}

@media (max-width: 980px) {
  .sb-admin-status-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sb-admin-status-card:nth-child(2) { border-right: 0; }
  .sb-admin-status-card:nth-child(-n+2) { border-bottom: 1px solid var(--bg-3); }
}

@media (max-width: 620px) {
  .sb-admin-status-grid { grid-template-columns: 1fr; }
  .sb-admin-status-card {
    border-right: 0;
    border-bottom: 1px solid var(--bg-3);
  }
  .sb-admin-status-card:last-child { border-bottom: 0; }
}

@media (max-width: 760px) {
  .sb-operator-section { padding-inline: 16px; }
  .sb-operator-heading { align-items: flex-start; flex-direction: column; }
  .sb-operator-grid { grid-template-columns: 1fr; }
}

@media (max-width: 760px) {
  .v-container,
  .sb-overview,
  .sb-section {
    padding-inline: 16px;
  }

  .sb-overview-heading,
  .sb-section-heading {
    align-items: flex-start;
    flex-direction: column;
  }

  .sb-overview-heading-left {
    flex-wrap: wrap;
    gap: 8px 16px;
  }

  .sb-metric-strip,
  .sb-channel-grid,
  .sb-reports .cards {
    grid-template-columns: 1fr;
  }

  .sb-channel-card-header {
    align-items: flex-start;
    flex-direction: column;
  }

  .sb-channel-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}


/* 11x-inspired customer dashboard ------------------------------------------------ */
.b11-shell {
  width: 100%;
  padding: 32px 28px 56px;
}

.b11-breadcrumbs {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 10px;
  color: #a0a2a7;
  font-size: 11px;
  line-height: 16px;
}

.b11-breadcrumbs strong {
  color: #73767b;
  font-weight: 500;
}

.b11-title-row {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;
}

.b11-title {
  margin: 0;
  color: #202124;
  font-size: 24px;
  line-height: 30px;
  font-weight: 600;
  letter-spacing: -.035em;
}

.b11-subtitle {
  margin-top: 4px;
  color: #9a9da2;
  font-size: 12px;
  line-height: 18px;
}

.b11-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 30px;
  padding: 0 11px;
  border: 1px solid #e4e5e7;
  border-radius: 999px;
  background: #fff;
  color: #4b4e52;
  font-size: 11px;
  font-weight: 500;
  white-space: nowrap;
}

.b11-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #37c96b;
}

.b11-workspace {
  display: grid;
  grid-template-columns: minmax(290px, .78fr) minmax(0, 1.55fr);
  min-height: 620px;
  overflow: hidden;
  border: 1px solid #e3e4e6;
  border-radius: 13px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
}

.b11-agent {
  display: flex;
  min-width: 0;
  flex-direction: column;
  border-right: 1px solid #e6e7e9;
  background: #fbfbfb;
}

.b11-agent-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 48px;
  padding: 0 13px;
  border-bottom: 1px solid #e8e9eb;
  background: #fff;
}

.b11-agent-tabs {
  display: flex;
  align-items: center;
  gap: 6px;
}

.b11-agent-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  color: #72757a;
  font-size: 11px;
  font-weight: 500;
}

.b11-agent-chip.active {
  background: #f0f1f2;
  color: #252629;
}

.b11-mini-avatar {
  display: inline-flex;
  width: 17px;
  height: 17px;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  background: #202124;
  color: #fff;
  font-size: 8px;
  font-weight: 700;
}

.b11-agent-body {
  position: relative;
  flex: 1;
  padding: 28px 28px 22px;
}

.b11-flow {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 19px;
  min-height: 410px;
}

.b11-flow::before {
  content: "";
  position: absolute;
  top: 26px;
  bottom: 48px;
  left: 50%;
  width: 1px;
  background: #dfe1e3;
  transform: translateX(-50%);
}

.b11-flow-card,
.b11-flow-choice,
.b11-flow-stat {
  position: relative;
  z-index: 2;
  border: 1px solid #dedfe2;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.035);
}

.b11-flow-card {
  width: min(100%, 250px);
  padding: 10px 12px;
  border-radius: 7px;
  text-align: center;
}

.b11-flow-card-label {
  color: #8b8e93;
  font-size: 9px;
  line-height: 12px;
  text-transform: uppercase;
  letter-spacing: .045em;
}

.b11-flow-card-value {
  margin-top: 3px;
  color: #292b2e;
  font-size: 11px;
  line-height: 16px;
  font-weight: 550;
}

.b11-agent-avatar {
  position: relative;
  z-index: 3;
  display: flex;
  width: 36px;
  height: 36px;
  align-items: center;
  justify-content: center;
  border: 3px solid #fbfbfb;
  border-radius: 50%;
  background: #ede3d8;
  color: #2f3032;
  font-size: 11px;
  font-weight: 700;
  box-shadow: 0 0 0 1px #dadcdf;
}

.b11-flow-question {
  position: relative;
  z-index: 2;
  padding: 7px 12px;
  border: 1px solid #dedfe2;
  border-radius: 7px;
  background: #fff;
  color: #55585d;
  font-size: 10px;
  line-height: 14px;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
}

.b11-flow-choice {
  padding: 7px 12px;
  border-radius: 6px;
  background: #163b39;
  border-color: #163b39;
  color: #fff;
  font-size: 10px;
  line-height: 14px;
  font-weight: 500;
}

.b11-flow-stats {
  position: relative;
  z-index: 2;
  display: flex;
  width: min(100%, 278px);
  align-items: center;
  justify-content: space-between;
  gap: 42px;
  margin-top: 2px;
}

.b11-flow-stat {
  min-width: 104px;
  padding: 9px 10px;
  border-radius: 7px;
  text-align: center;
}

.b11-flow-stat strong {
  display: block;
  color: #292b2e;
  font-size: 12px;
  line-height: 15px;
  font-weight: 600;
}

.b11-flow-stat span {
  display: block;
  margin-top: 2px;
  color: #9a9da2;
  font-size: 9px;
  line-height: 12px;
}

.b11-agent-input {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 12px 12px;
  padding: 5px 6px 5px 10px;
  border: 1px solid #dedfe2;
  border-radius: 9px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
}

.b11-agent-input input {
  min-width: 0;
  flex: 1;
  height: 28px;
  border: 0;
  outline: 0;
  background: transparent;
  color: #2d2f32;
  font-size: 10px;
}

.b11-agent-input input::placeholder { color: #a4a7ac; }

.b11-send {
  height: 27px;
  padding: 0 12px;
  border-radius: 6px;
  background: #202124;
  color: #fff;
  font-size: 10px;
  font-weight: 550;
  cursor: pointer;
}

.b11-content {
  min-width: 0;
  padding: 22px 22px 26px;
  background: #fff;
}

.b11-table-section + .b11-table-section { margin-top: 29px; }

.b11-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.b11-section-title {
  color: #55585d;
  font-size: 11px;
  line-height: 16px;
  font-weight: 500;
}

.b11-view-link {
  color: #879099;
  font-size: 9px;
  line-height: 14px;
  font-weight: 500;
}

.b11-table {
  overflow: hidden;
  border: 1px solid #e4e5e7;
  border-radius: 7px;
  background: #fff;
}

.b11-tr {
  display: grid;
  grid-template-columns: minmax(165px,1.6fr) minmax(90px,.75fr) minmax(86px,.7fr) minmax(92px,.8fr);
  min-height: 39px;
  align-items: center;
  border-top: 1px solid #eceef0;
}

.b11-tr:first-child { border-top: 0; }

.b11-tr.header {
  min-height: 31px;
  background: #fafafa;
  color: #9a9da2;
  font-size: 9px;
}

.b11-td {
  min-width: 0;
  padding: 0 10px;
  color: #55585d;
  font-size: 10px;
  line-height: 14px;
}

.b11-td + .b11-td { border-left: 1px solid #eceef0; }

.b11-name-cell {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  color: #35373a;
  font-weight: 500;
}

.b11-row-avatar {
  display: inline-flex;
  width: 19px;
  height: 19px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  border-radius: 50%;
  background: #f0f1f2;
  color: #61656a;
  font-size: 8px;
  font-weight: 600;
}

.b11-row-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.b11-row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.b11-channel {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

.b11-channel-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #b7bbc0;
}

.b11-channel-dot.reddit { background: #ff6a00; }
.b11-channel-dot.linkedin { background: #2c78fc; }
.b11-channel-dot.x { background: #202124; }

.b11-state {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-height: 20px;
  max-width: 100%;
  padding: 2px 7px;
  border-radius: 4px;
  background: #f3f4f5;
  color: #70747a;
  font-size: 9px;
  line-height: 14px;
  white-space: nowrap;
}

.b11-state.running { background: #effaf2; color: #2f9650; }
.b11-state.approval { background: #fff7e9; color: #a96a08; }
.b11-state.contacted { background: #edf3ff; color: #447bc7; }
.b11-state.reply { background: #f3efff; color: #7051bd; }

.b11-empty {
  padding: 18px 12px;
  color: #9ca0a5;
  font-size: 10px;
  line-height: 15px;
}

.b11-summary-strip {
  display: grid;
  grid-template-columns: repeat(4, minmax(0,1fr));
  gap: 1px;
  margin-top: 20px;
  overflow: hidden;
  border: 1px solid #e5e6e8;
  border-radius: 8px;
  background: #e8e9eb;
}

.b11-summary-item {
  background: #fafafa;
  padding: 12px 13px;
}

.b11-summary-item span {
  display: block;
  color: #a0a3a8;
  font-size: 9px;
  line-height: 12px;
}

.b11-summary-item strong {
  display: block;
  margin-top: 3px;
  color: #303236;
  font-size: 13px;
  line-height: 17px;
  font-weight: 600;
}

@media (max-width: 980px) {
  .b11-shell { padding: 28px 18px 44px; }
  .b11-workspace { grid-template-columns: 1fr; }
  .b11-agent { border-right: 0; border-bottom: 1px solid #e6e7e9; }
  .b11-agent-body { min-height: 420px; }
}

@media (max-width: 680px) {
  .b11-shell { padding: 24px 14px 38px; }
  .b11-title-row { align-items: flex-start; flex-direction: column; }
  .b11-content { padding: 16px 12px 20px; }
  .b11-tr { grid-template-columns: minmax(145px,1.4fr) minmax(82px,.7fr) minmax(78px,.7fr) minmax(88px,.8fr); }
  .b11-table { overflow-x: auto; }
  .b11-tr { min-width: 560px; }
  .b11-summary-strip { grid-template-columns: repeat(2, minmax(0,1fr)); }
}


/* -------------------------------------------------------------------------- */
/* Supabase-inspired customer dashboard                                       */
/* -------------------------------------------------------------------------- */

.supa-dashboard {
  width: 100%;
  min-height: 100%;
  padding: 42px 54px 72px;
  color: #1f1f1f;
  background: #fff;
  font-family: "OpenRunde","Open Runde","Inter",ui-sans-serif,system-ui,sans-serif;
}

.supa-hero {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(460px, 1.05fr);
  gap: 44px;
  align-items: stretch;
}

.supa-project {
  padding: 62px 0 26px 2px;
}

.supa-project-title {
  margin: 0;
  color: #151515;
  font-size: 27px;
  line-height: 1.15;
  font-weight: 500;
  letter-spacing: -0.035em;
}

.supa-project-url {
  margin-top: 12px;
  display: flex;
  align-items: center;
  gap: 10px;
  color: #5f6368;
  font-size: 13px;
}

.supa-copy {
  height: 28px;
  padding: 0 10px;
  border: 1px solid #dfe1e4;
  border-radius: 6px;
  background: #fff;
  color: #333;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}

.supa-copy:hover {
  background: #fafafa;
}

.supa-project-grid {
  margin-top: 30px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px 36px;
  max-width: 600px;
}

.supa-project-item {
  min-width: 0;
  display: grid;
  grid-template-columns: 46px minmax(0,1fr);
  gap: 14px;
  align-items: center;
}

.supa-project-icon {
  width: 46px;
  height: 46px;
  border: 1px solid #e0e2e5;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
  color: #303236;
  font-size: 18px;
}

.supa-dot-grid-icon {
  width: 24px;
  height: 24px;
  display: grid;
  grid-template-columns: repeat(3, 5px);
  grid-template-rows: repeat(3, 5px);
  gap: 3px;
}

.supa-dot-grid-icon span {
  width: 5px;
  height: 5px;
  border-radius: 999px;
  background: #3ecf8e;
}

.supa-item-label {
  color: #666a70;
  font-size: 10px;
  line-height: 1.2;
  font-weight: 600;
  letter-spacing: .13em;
  text-transform: uppercase;
}

.supa-item-value {
  margin-top: 5px;
  color: #202124;
  font-size: 15px;
  line-height: 1.25;
  font-weight: 500;
}

.supa-item-value.muted {
  color: #85898f;
  font-weight: 400;
}

.supa-engine {
  position: relative;
  min-height: 440px;
  overflow: hidden;
  border: 1px solid #e2e4e7;
  border-radius: 9px;
  background-color: #fff;
  background-image: radial-gradient(circle, #e4e6e8 1px, transparent 1px);
  background-size: 16px 16px;
}

.supa-engine-toolbar {
  position: absolute;
  right: 14px;
  top: 14px;
  z-index: 3;
  display: flex;
  overflow: hidden;
  border: 1px solid #dfe1e4;
  border-radius: 7px;
  background: #fff;
}

.supa-engine-tool {
  width: 34px;
  height: 31px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-right: 1px solid #e8eaed;
  color: #7a7e84;
  background: #fff;
  font-size: 13px;
}

.supa-engine-tool:last-child { border-right: 0; }

.supa-engine-line {
  position: absolute;
  left: 50%;
  top: 38%;
  width: 1px;
  height: 115px;
  background: #dadde0;
}

.supa-engine-node {
  position: absolute;
  left: 50%;
  top: 53%;
  width: 292px;
  transform: translate(-50%, -50%);
  border: 1px solid #dde0e3;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 3px 8px rgba(0,0,0,.035);
}

.supa-engine-node-top {
  display: flex;
  align-items: flex-start;
  gap: 11px;
  padding: 15px 14px 13px;
}

.supa-engine-badge {
  width: 28px;
  height: 28px;
  flex: 0 0 auto;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #3ecf8e;
  color: #0f5132;
  font-size: 13px;
  font-weight: 700;
}

.supa-engine-name {
  min-width: 0;
  flex: 1;
  color: #242628;
  font-size: 13px;
  line-height: 1.25;
  font-weight: 600;
}

.supa-engine-meta {
  margin-top: 4px;
  color: #767b82;
  font-size: 11px;
  line-height: 1.35;
}

.supa-engine-status {
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #33373b;
  font-size: 11px;
  white-space: nowrap;
}

.supa-engine-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #3ecf8e;
}

.supa-team-heading {
  position: absolute;
  left: 18px;
  top: 17px;
  z-index: 3;
}

.supa-team-eyebrow {
  color: #8a8e94;
  font-size: 9px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: .13em;
  text-transform: uppercase;
}

.supa-team-title {
  margin-top: 5px;
  color: #232527;
  font-size: 13px;
  line-height: 1.2;
  font-weight: 600;
}

.supa-team-hub {
  position: absolute;
  left: 50%;
  top: 83px;
  width: 210px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  border: 1px solid #dde0e3;
  border-radius: 7px;
  background: #fff;
  box-shadow: 0 3px 8px rgba(0,0,0,.035);
}

.supa-team-hub-copy {
  min-width: 0;
  flex: 1;
}

.supa-team-hub-title {
  color: #252729;
  font-size: 12px;
  line-height: 1.2;
  font-weight: 600;
}

.supa-team-hub-meta {
  margin-top: 3px;
  color: #83878d;
  font-size: 10px;
  line-height: 1.25;
}

.supa-team-trunk {
  position: absolute;
  left: 50%;
  top: 132px;
  width: 1px;
  height: 35px;
  background: #dadde0;
}

.supa-team-grid {
  position: absolute;
  left: 18px;
  right: 18px;
  top: 166px;
  bottom: 18px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-content: center;
  gap: 10px;
}

.supa-team-card {
  min-width: 0;
  min-height: 92px;
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 12px;
  border: 1px solid #e0e2e5;
  border-radius: 7px;
  background: rgba(255,255,255,.96);
  box-shadow: 0 2px 6px rgba(0,0,0,.025);
}

.supa-team-card:last-child {
  grid-column: 1 / -1;
  width: calc(50% - 5px);
  justify-self: center;
}

.supa-team-avatar {
  width: 30px;
  height: 30px;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 7px;
  background: #3ecf8e;
  border: 1px solid #2caf78;
  color: #0b4f36;
  font-size: 11px;
  font-weight: 700;
}

.supa-team-card-copy {
  min-width: 0;
  flex: 1;
}

.supa-team-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.supa-team-person {
  min-width: 0;
  color: #242628;
  font-size: 11px;
  line-height: 1.2;
  font-weight: 600;
}

.supa-team-department {
  color: #7b8086;
  font-weight: 500;
}

.supa-team-state {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: #64686e;
  font-size: 9px;
  white-space: nowrap;
}

.supa-team-state::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #3ecf8e;
}

.supa-team-description {
  margin-top: 5px;
  color: #858a90;
  font-size: 9px;
  line-height: 1.35;
}

.supa-team-metric {
  margin-top: 7px;
  color: #3f4348;
  font-size: 9px;
  line-height: 1.2;
  font-weight: 600;
}

.supa-engine-node-bottom {
  display: grid;
  grid-template-columns: repeat(3, minmax(0,1fr));
  border-top: 1px solid #eceef0;
}

.supa-engine-stat {
  padding: 10px 12px;
  border-right: 1px solid #eceef0;
}

.supa-engine-stat:last-child { border-right: 0; }

.supa-engine-stat span {
  display: block;
  color: #888d93;
  font-size: 9px;
  line-height: 1.2;
}

.supa-engine-stat strong {
  display: block;
  margin-top: 3px;
  color: #303236;
  font-size: 11px;
  line-height: 1.2;
  font-weight: 600;
}

.supa-section {
  margin-top: 44px;
}

.supa-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 15px;
}

.supa-section-title-wrap {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.supa-grip {
  color: #8d9298;
  font-size: 16px;
  line-height: 1;
  letter-spacing: -2px;
}

.supa-section-title {
  margin: 0;
  color: #202124;
  font-size: 15px;
  line-height: 1.3;
  font-weight: 500;
}

.supa-section-subvalue {
  color: #222;
  font-size: 14px;
  font-weight: 500;
}

.supa-section-muted {
  color: #60646b;
  font-size: 13px;
}

.supa-period {
  height: 30px;
  padding: 0 10px;
  border: 1px solid #dfe1e4;
  border-radius: 6px;
  background: #fff;
  color: #333;
  font-size: 11px;
}

.supa-metrics-row {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(255px, 1fr);
  gap: 12px;
  overflow-x: auto;
  padding-bottom: 4px;
  scrollbar-width: thin;
}

.supa-metric-card {
  min-height: 222px;
  position: relative;
  overflow: hidden;
  border: 1px solid #e1e3e6;
  border-radius: 8px;
  background: #fff;
  padding: 15px 14px 16px;
}

.supa-metric-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}

.supa-metric-name {
  color: #34373b;
  font-size: 10px;
  line-height: 1.2;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.supa-metric-value {
  margin-top: 5px;
  color: #242628;
  font-size: 15px;
  line-height: 1.2;
  font-weight: 500;
}

.supa-metric-mini {
  display: flex;
  align-items: center;
  gap: 12px;
  color: #6f747a;
  font-size: 9px;
  text-transform: uppercase;
  letter-spacing: .08em;
}

.supa-metric-mini b {
  color: #242628;
  font-size: 12px;
  letter-spacing: 0;
}

.supa-mini-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  display: inline-block;
  margin-right: 4px;
}

.supa-mini-dot.green { background: #3ecf8e; }
.supa-mini-dot.amber { background: #d89b00; }
.supa-mini-dot.red { background: #ce4b4b; }

.supa-chart-baseline {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 28px;
  height: 1px;
  background: #e7e9eb;
}

.supa-chart-bar {
  position: absolute;
  bottom: 29px;
  left: 52%;
  width: 22px;
  min-height: 12px;
  border-radius: 1px 1px 0 0;
  background: #3ecf8e;
}

.supa-chart-caption {
  position: absolute;
  left: 14px;
  right: 14px;
  bottom: 9px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #92969c;
  font-size: 9px;
}

.supa-advisor {
  border: 1px solid #e1e3e6;
  border-radius: 8px;
  min-height: 228px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #fff;
}

.supa-advisor-inner {
  text-align: center;
  padding: 34px 20px;
  max-width: 520px;
}

.supa-advisor-icon {
  width: 30px;
  height: 30px;
  margin: 0 auto 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #6f757c;
  font-size: 19px;
}

.supa-advisor-title {
  color: #3b3e42;
  font-size: 12px;
  font-weight: 500;
}

.supa-advisor-copy {
  margin-top: 4px;
  color: #8c9197;
  font-size: 11px;
  line-height: 1.4;
}

.supa-action-button {
  height: 29px;
  padding: 0 10px;
  border: 1px solid #dfe1e4;
  border-radius: 6px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  background: #fff;
  color: #303236;
  font-size: 11px;
  font-weight: 500;
}

.supa-reports {
  min-height: 210px;
  border: 1px dashed #dfe2e5;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 28px;
}

.supa-reports-title {
  color: #2d3034;
  font-size: 12px;
  font-weight: 600;
}

.supa-reports-copy {
  margin-top: 4px;
  color: #858a90;
  font-size: 11px;
}

.supa-report-button {
  margin-top: 14px;
  height: 29px;
  padding: 0 10px;
  border: 1px solid #dfe1e4;
  border-radius: 6px;
  background: #fff;
  color: #303236;
  font-size: 11px;
  font-weight: 500;
}

@media (max-width: 1050px) {
  .supa-dashboard { padding: 34px 28px 60px; }
  .supa-hero {
    grid-template-columns: 1fr;
    gap: 20px;
  }
  .supa-project { padding-top: 30px; }
  .supa-engine { min-height: 360px; }
}

@media (max-width: 680px) {
  .supa-dashboard { padding: 28px 16px 44px; }
  .supa-project-grid { grid-template-columns: 1fr; }
  .supa-engine { min-height: 610px; }
  .supa-engine-node { width: calc(100% - 40px); }
  .supa-team-grid {
    grid-template-columns: 1fr;
    top: 164px;
  }
  .supa-team-card:last-child {
    grid-column: auto;
    width: 100%;
  }
  .supa-section-head { align-items: flex-start; }
}


/* ===== Bantico dashboard — Supabase reference layout ===== */
.bantico-db {
  width: 100%;
  color: #171717;
  font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

.bantico-db-shell {
  width: 100%;
  max-width: none;
  margin: 0;
  padding: 0 28px;
}

.bantico-db-hero {
  padding-top: 72px;
  padding-bottom: 0;
}

.bantico-db-hero-grid {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 32px;
  align-items: start;
}

.bantico-db-project {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.bantico-db-title {
  margin: 0;
  color: #171717;
  font-size: 28px;
  line-height: 1.2;
  font-weight: 500;
  letter-spacing: -0.025em;
}

.bantico-db-url-row {
  margin-top: 12px;
  display: flex;
  align-items: center;
  gap: 12px;
}

.bantico-db-url {
  min-width: 0;
  max-width: 400px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #6f6f6f;
  font-size: 13px;
}

.bantico-db-tiny-button {
  height: 26px;
  padding: 0 10px;
  border: 1px solid #d7d7d7;
  border-radius: 6px;
  background: #fff;
  color: #303030;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 450;
  box-shadow: 0 1px 1px rgba(0,0,0,.02);
  cursor: pointer;
}

.bantico-db-tiny-button:hover { background: #f8f8f8; }

.bantico-db-summary {
  margin-top: 32px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 24px;
}

.bantico-db-summary-item {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 16px;
}

.bantico-db-summary-icon {
  width: 64px;
  min-width: 64px;
  height: 64px;
  border: 1px solid #e3e3e3;
  border-radius: 6px;
  background: #fcfcfc;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #353535;
}

.bantico-db-dot-grid {
  width: 28px;
  display: grid;
  grid-template-columns: repeat(3, 6px);
  gap: 4px;
}

.bantico-db-dot-grid span {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #3ecf8e;
}

.bantico-db-summary-copy { min-width: 0; flex: 1; }
.bantico-db-summary-label {
  color: #6f6f6f;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 11px;
  line-height: 1.1;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}
.bantico-db-summary-value {
  min-height: 34px;
  padding-top: 4px;
  display: flex;
  align-items: center;
  color: #262626;
  font-size: 15px;
  line-height: 1.35;
  font-weight: 450;
}
.bantico-db-summary-value.muted { color: #8f8f8f; }


/* Supabase-style customer activity log */
.bantico-db-logs {
  width: 100%;
  height: 500px;
  min-width: 0;
  overflow: hidden;
  border: 1px solid #dfdfdf;
  border-radius: 6px;
  background: #fff;
}

.bantico-db-log-scroll {
  width: 100%;
  height: 100%;
  overflow: auto;
  scrollbar-width: thin;
  scrollbar-color: rgba(0,0,0,.16) transparent;
}

.bantico-db-log-scroll::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}

.bantico-db-log-scroll::-webkit-scrollbar-thumb {
  background: rgba(0,0,0,.14);
  border-radius: 999px;
}

.bantico-db-log-scroll::-webkit-scrollbar-track {
  background: transparent;
}

.bantico-db-log-table {
  width: 100%;
  min-width: 1030px;
  border-collapse: collapse;
  border-spacing: 0;
  table-layout: fixed;
  caption-side: bottom;
  color: #262626;
  font-size: 12px;
}

.bantico-db-log-table thead {
  position: sticky;
  top: 0;
  z-index: 3;
  background: #f7f7f7;
}

.bantico-db-log-table th {
  height: 36px;
  padding: 0 8px;
  border-bottom: 1px solid #e5e5e5;
  color: #737373;
  background: #f7f7f7;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 12px;
  line-height: 36px;
  font-weight: 400;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  position: relative;
}

.bantico-db-log-table th:not(:last-child)::after {
  content: "";
  position: absolute;
  top: 0;
  right: 0;
  width: 1px;
  height: 100%;
  background: rgba(229,229,229,.65);
}

.bantico-db-log-level-column {
  width: 42px;
  min-width: 42px;
  padding-left: 14px !important;
  padding-right: 12px !important;
}

.bantico-db-log-date-column {
  width: 140px;
  padding-left: 12px !important;
}

.bantico-db-log-customer-column {
  width: 170px;
  min-width: 170px;
}

.bantico-db-log-type-column {
  width: 32px;
}

.bantico-db-log-status-column {
  width: 70px;
}

.bantico-db-log-method-column {
  width: 64px;
}

.bantico-db-log-path-column {
  width: 250px;
}

.bantico-db-log-message-column {
  width: auto;
}

.bantico-db-log-row {
  height: 30px;
  border-bottom: 1px solid #ededed;
  cursor: pointer;
  transition: background 120ms ease;
}

.bantico-db-log-row:last-child {
  border-bottom: 0;
}

.bantico-db-log-row:hover {
  background: #f6f6f6;
}

.bantico-db-log-row--warning {
  background: rgba(245, 158, 11, .045);
}

.bantico-db-log-row--warning:hover {
  background: rgba(245, 158, 11, .085);
}

.bantico-db-log-row--warning .bantico-db-log-dot {
  background: #f59e0b;
}

.bantico-db-log-row--warning .bantico-db-log-message-cell {
  color: #9a5b08 !important;
}

.bantico-db-log-row--error {
  background: rgba(220, 38, 38, .045);
}

.bantico-db-log-row--error:hover {
  background: rgba(220, 38, 38, .085);
}

.bantico-db-log-row--error .bantico-db-log-dot {
  background: #dc2626;
}

.bantico-db-log-row--error .bantico-db-log-message-cell {
  color: #b42318 !important;
}

.bantico-db-log-status--warning {
  color: #c46a08 !important;
  font-weight: 600;
}

.bantico-db-log-status--error {
  color: #c81e1e !important;
  font-weight: 600;
}

.bantico-db-log-table td {
  height: 30px;
  padding: 4px 8px;
  color: #292929;
  font-size: 12px;
  line-height: 20px;
  vertical-align: middle;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.bantico-db-log-level-cell {
  width: 42px;
  min-width: 42px;
  padding-left: 14px !important;
  padding-right: 12px !important;
}

.bantico-db-log-level-control {
  width: 16px;
  height: 16px;
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bantico-db-log-dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: #b8b8b8;
  transition: opacity 120ms ease;
}

.bantico-db-log-checkbox {
  position: absolute;
  inset: 0;
  width: 16px;
  height: 16px;
  border: 1px solid #cfcfcf;
  border-radius: 3px;
  background: rgba(255,255,255,.8);
  opacity: 0;
  transition: opacity 120ms ease, border-color 120ms ease;
}

.bantico-db-log-row:hover .bantico-db-log-dot {
  opacity: 0;
}

.bantico-db-log-row:hover .bantico-db-log-checkbox {
  opacity: 1;
}

.bantico-db-log-date-cell {
  width: 140px;
  padding-left: 12px !important;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  letter-spacing: -.02em;
}

.bantico-db-log-date {
  display: inline-block;
  border-bottom: 1px solid transparent;
}

.bantico-db-log-row:hover .bantico-db-log-date {
  border-bottom-style: dashed;
  border-bottom-color: #8c8c8c;
}

.bantico-db-log-customer-cell {
  width: 170px;
  min-width: 170px;
  color: #262626 !important;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-weight: 500;
  letter-spacing: -.02em;
}

.bantico-db-log-customer-name {
  display: inline-block;
  max-width: 150px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: middle;
  color: #1f1f1f;
  font-weight: 600;
}

.bantico-db-log-message-customer {
  color: #343434;
  font-weight: 600;
}

.bantico-db-log-message-separator {
  color: #a3a3a3;
}

.bantico-db-log-type-cell {
  width: 32px;
  padding-left: 8px !important;
  padding-right: 8px !important;
}

.bantico-db-log-type-icon {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  color: #9a9a9a;
}

.bantico-db-log-status-cell {
  width: 70px;
}

.bantico-db-log-status {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  color: #262626;
}

.bantico-db-log-method-cell,
.bantico-db-log-path-cell,
.bantico-db-log-message-cell {
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  letter-spacing: -.02em;
}

.bantico-db-log-method-cell {
  width: 64px;
  color: #8a8a8a !important;
}

.bantico-db-log-path-cell {
  width: 250px;
  color: #343434 !important;
}

.bantico-db-log-message-cell {
  color: #777 !important;
}

.bantico-db-log-empty-row {
  height: 72px;
}

.bantico-db-log-empty-row td {
  padding: 24px 14px;
  color: #9a9a9a !important;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  text-align: center;
}

@media (max-width: 1050px) {
  .bantico-db-logs {
    height: 430px;
  }
}

@media (max-width: 680px) {
  .bantico-db-logs {
    height: 380px;
  }
}

.bantico-db-canvas {
  width: 100%;
  height: 500px;
  position: relative;
  overflow: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: rgba(0,0,0,.18) transparent;
  border: 1px solid #dfdfdf;
  border-radius: 6px;
  background: #fff;
  cursor: grab;
}
.bantico-db-canvas.dragging { cursor: grabbing; user-select: none; }
.bantico-db-canvas::-webkit-scrollbar { width: 8px; height: 8px; }
.bantico-db-canvas::-webkit-scrollbar-thumb { background: rgba(0,0,0,.14); border-radius: 999px; }
.bantico-db-canvas::-webkit-scrollbar-track { background: transparent; }

.bantico-db-canvas-stage {
  position: relative;
  width: 1120px;
  height: 760px;
  min-width: 1120px;
  min-height: 760px;
  background-color: #fff;
  background-image: radial-gradient(circle, rgba(0,0,0,.17) .45px, transparent .55px);
  background-size: 18px 18px;
}

.bantico-db-canvas-links {
  position: absolute;
  inset: 0;
  width: 1120px;
  height: 760px;
  pointer-events: none;
}
.bantico-db-canvas-links path {
  fill: none;
  stroke: rgba(38,38,38,.16);
  stroke-width: 1.25;
}

.bantico-db-canvas-actions {
  position: absolute;
  z-index: 4;
  top: 16px;
  right: 16px;
  display: flex;
  align-items: center;
}

.bantico-db-canvas-action {
  width: 34px;
  height: 26px;
  padding: 0;
  border: 1px solid #d7d7d7;
  background: #fff;
  color: #666;
  display: flex;
  align-items: center;
  justify-content: center;
}
.bantico-db-canvas-action:first-child { border-radius: 6px 0 0 6px; }
.bantico-db-canvas-action:last-child { margin-left: -1px; border-radius: 0 6px 6px 0; opacity: .5; }

.bantico-db-node-wrap {
  position: absolute;
  left: 400px;
  top: 315px;
  width: 320px;
  z-index: 3;
}

.bantico-db-agent-node {
  position: absolute;
  z-index: 2;
  width: 270px;
  min-height: 108px;
  padding: 12px;
  border: 1px solid #dcdcdc;
  border-radius: 6px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.025);
  cursor: default;
}
.bantico-db-agent-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}
.bantico-db-agent-person { display:flex; align-items:flex-start; gap:10px; min-width:0; }
.bantico-db-agent-avatar {
  width: 30px;
  min-width: 30px;
  height: 30px;
  border-radius: 6px;
  border: 1px solid #b7e7cb;
  background: #6DCC93;
  color: #000;
  display:flex;
  align-items:center;
  justify-content:center;
  font-size:12px;
  font-weight:600;
}
.bantico-db-agent-name { color:#292929; font-size:12px; line-height:16px; font-weight:500; }
.bantico-db-agent-name span { color:#858585; font-weight:400; }
.bantico-db-agent-desc { margin-top:2px; color:#8a8a8a; font-size:10px; line-height:14px; }
.bantico-db-agent-status {
  display:inline-flex; align-items:center; gap:5px; flex:0 0 auto;
  color:#777; font-size:9px; line-height:14px; white-space:nowrap;
}
.bantico-db-agent-status::before { content:""; width:6px; height:6px; border-radius:999px; background:#3ecf8e; }
.bantico-db-agent-metric { margin-top:12px; padding-left:40px; color:#3d3d3d; font-size:10px; font-weight:500; }

.bantico-db-node {
  width: 320px;
  overflow: hidden;
  border: 1px solid #d8d8d8;
  border-radius: 5px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.03);
}

.bantico-db-node-main {
  width: 100%;
  min-height: 94px;
  padding: 12px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.bantico-db-node-left { display: flex; gap: 12px; min-width: 0; }
.bantico-db-node-icon {
  width: 32px;
  min-width: 32px;
  height: 32px;
  border: 1px solid #279d68;
  border-radius: 6px;
  background: #3ecf8e;
  color: #0b4f35;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
}
.bantico-db-node-copy { min-width: 0; }
.bantico-db-node-title { color: #272727; font-size: 13px; font-weight: 500; }
.bantico-db-node-line { margin-top: 3px; color: #777; font-size: 12px; line-height: 1.25; }
.bantico-db-node-line.secondary { color: #9a9a9a; }
.bantico-db-node-state {
  margin-top: 3px;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: #6d6d6d;
  font-size: 11px;
  white-space: nowrap;
}
.bantico-db-node-state::before {
  content: "";
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: #3ecf8e;
}

.bantico-db-node-foot {
  min-height: 38px;
  padding: 8px 12px;
  border-top: 1px solid #e5e5e5;
  display: flex;
  align-items: center;
  gap: 12px;
  color: #3d3d3d;
  font-size: 11px;
}
.bantico-db-node-foot span + span::before {
  content: "·";
  margin-right: 12px;
  color: #aaa;
}
.bantico-db-node-foot em { color: #7b7b7b; font-style: normal; }

.bantico-db-lower {
  padding-top: 24px;
  padding-bottom: 128px;
  display: flex;
  flex-direction: column;
  gap: 48px;
}

.bantico-db-section { position: relative; min-width: 0; }
.bantico-db-section-head {
  margin-bottom: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.bantico-db-section-heading {
  display: flex;
  align-items: center;
  gap: 24px;
  color: #6f6f6f;
  font-size: 14px;
}
.bantico-db-section-heading strong { color: #202020; font-weight: 500; }
.bantico-db-section-title { color: #202020; font-size: 16px; font-weight: 500; }

.bantico-db-activity-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(250px, 1fr));
  gap: 16px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.bantico-db-activity-grid::-webkit-scrollbar { display: none; }

.bantico-db-activity-card {
  height: 256px;
  min-width: 250px;
  overflow: hidden;
  border: 1px solid #e0e0e0;
  border-radius: 8px;
  background: #fff;
  display: flex;
  flex-direction: column;
}
.bantico-db-activity-card-head {
  padding: 16px 16px 0;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px;
}
.bantico-db-activity-card-name {
  color: #6f6f6f;
  font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .07em;
  text-transform: uppercase;
}
.bantico-db-activity-card-value { margin-top: 5px; color: #242424; font-size: 16px; font-weight: 500; }
.bantico-db-activity-card-meta { color: #666; font-size: 11px; }
.bantico-db-activity-card-meta::before { content: ""; display:inline-block; width:6px; height:6px; margin-right:6px; border-radius:999px; background:#d89d14; vertical-align:1px; }
.bantico-db-activity-card-meta.green::before { background:#3ecf8e; }
.bantico-db-mini-chart {
  position: relative;
  flex: 1;
  margin: 18px 16px 10px;
  border-bottom: 1px solid #eeeeee;
}
.bantico-db-mini-chart-bar {
  position: absolute;
  left: 62%;
  bottom: 0;
  width: 20px;
  min-height: 12px;
  background: #3ecf8e;
}
.bantico-db-chart-axis {
  padding: 0 16px 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: #9a9a9a;
  font-size: 10px;
}

.bantico-db-empty-block {
  height: 256px;
  border: 1px solid #e1e1e1;
  border-radius: 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  color: #707070;
  font-size: 13px;
}
.bantico-db-empty-block strong { color: #3b3b3b; font-weight: 500; }
.bantico-db-empty-block p { margin: 7px 0 0; color: #858585; }

.bantico-db-reports {
  height: 256px;
  border: 2px dashed #e3e3e3;
  border-radius: 4px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
}
.bantico-db-reports h4 { margin: 0; color:#333; font-size:14px; font-weight:500; }
.bantico-db-reports p { margin: 7px 0 14px; color:#777; font-size:12px; }

@media (max-width: 1180px) {
  .bantico-db-shell { padding-left: 20px; padding-right: 20px; }
  .bantico-db-hero-grid { grid-template-columns: 1fr; }
  .bantico-db-canvas { height: 430px; }
}

@media (max-width: 720px) {
  .bantico-db-shell { padding-left: 16px; padding-right: 16px; }
  .bantico-db-hero { padding-top: 56px; }
  .bantico-db-title { font-size: 24px; }
  .bantico-db-summary { grid-template-columns: 1fr; gap: 16px; }
  .bantico-db-canvas { height: 380px; }
  .bantico-db-node { width: calc(100% - 48px); }
  .bantico-db-lower { padding-bottom: 72px; }
  .bantico-db-section-head { align-items: flex-start; }
  .bantico-db-section-heading { gap: 12px; flex-wrap: wrap; }
}


/* Admin dashboard — Supabase-style metrics + replied people */
.sb-admin-dashboard-section {
  width: 100%;
  min-width: 0;
}

.sb-admin-overview-head {
  margin-bottom: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.sb-admin-overview-stats {
  display: flex;
  align-items: baseline;
  gap: 24px;
  flex-wrap: wrap;
}

.sb-admin-overview-stat {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: #667085;
  font-size: 13px;
}

.sb-admin-overview-stat strong {
  color: #181925;
  font-size: 14px;
  font-weight: 600;
}

.sb-admin-period-control {
  height: 32px;
  padding: 0 9px;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 7px;
  background: #fff;
  color: #344054;
  box-shadow: 0 1px 2px rgba(0,0,0,.02);
  font-size: 12px;
  outline: none;
}

.sb-admin-period-control:hover,
.sb-admin-period-control:focus {
  border-color: rgba(24,25,37,.18);
}

.sb-admin-response-grid {
  margin-top: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(300px, .9fr);
  gap: 12px;
}

.sb-admin-panel {
  min-width: 0;
  overflow: hidden;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(0,0,0,.02);
}

.sb-admin-panel-head {
  min-height: 42px;
  padding: 0 13px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  border-bottom: 1px solid rgba(24,25,37,.08);
}

.sb-admin-panel-title {
  color: #181925;
  font-size: 13px;
  font-weight: 600;
}

.sb-admin-light-button {
  min-height: 28px;
  padding: 0 9px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid rgba(24,25,37,.12);
  border-radius: 7px;
  background: #fff;
  color: #475467;
  box-shadow: 0 1px 2px rgba(0,0,0,.02);
  font-size: 11px;
  text-decoration: none;
}

.sb-admin-light-button:hover {
  background: #fafafa;
  border-color: rgba(24,25,37,.18);
}

.sb-admin-conversation-head,
.sb-admin-conversation-row {
  display: grid;
  grid-template-columns: minmax(170px, 1fr) minmax(220px, 1.5fr) 100px;
  gap: 12px;
  align-items: center;
  padding: 9px 13px;
}

.sb-admin-conversation-head {
  color: #98a2b3;
  font-family: var(--font-mono);
  font-size: 9px;
  font-weight: 600;
  letter-spacing: .08em;
  text-transform: uppercase;
}

.sb-admin-conversation-row {
  min-height: 43px;
  border-top: 1px solid rgba(24,25,37,.07);
  color: #344054;
  font-size: 12px;
}

.sb-admin-conversation-person {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 9px;
}

.sb-admin-avatar {
  width: 22px;
  height: 22px;
  flex: 0 0 auto;
  border-radius: 999px;
  object-fit: cover;
  border: 1px solid rgba(24,25,37,.08);
  background: #f5f5f5;
}

.sb-admin-avatar-fallback {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #667085;
  font-size: 9px;
  font-weight: 700;
}

.sb-admin-conversation-name,
.sb-admin-conversation-signal {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sb-admin-conversation-name {
  color: #181925;
  font-weight: 500;
}

.sb-admin-stage {
  justify-self: end;
  width: fit-content;
  min-height: 20px;
  padding: 0 8px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #d9dee7;
  border-radius: 999px;
  background: #fff;
  color: #475467;
  font-size: 10px;
  line-height: 18px;
}

.sb-admin-stage.interested,
.sb-admin-stage.meeting {
  border-color: #bfe8d2;
  background: #f3fbf7;
  color: #18794e;
}

.sb-admin-empty-row {
  padding: 30px 13px;
  color: #98a2b3;
  font-size: 12px;
}

.sb-admin-health {
  padding: 13px;
}

.sb-admin-health-list {
  display: flex;
  flex-direction: column;
  gap: 11px;
}

.sb-admin-health-row {
  display: flex;
  align-items: center;
  gap: 9px;
  color: #475467;
  font-size: 12px;
}

.sb-admin-health-check {
  width: 15px;
  height: 15px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 1px solid #dfe3e8;
  border-radius: 4px;
  background: #fff;
  color: #3ecf8e;
  font-size: 10px;
}

.sb-admin-health-check.warn {
  border-color: #ead7ad;
  background: #fffaf0;
  color: #946200;
}

@media (max-width: 1040px) {
  .sb-admin-response-grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .sb-admin-overview-head {
    align-items: flex-start;
    flex-direction: column;
  }

  .sb-admin-conversation-head,
  .sb-admin-conversation-row {
    grid-template-columns: 1fr;
  }

  .sb-admin-stage {
    justify-self: start;
  }
}


/* Admin dashboard full-width layout */
.bantico-db,
.bantico-db > .bantico-db-shell,
.bantico-db .bantico-db-shell {
  width: 100% !important;
  max-width: none !important;
}

.bantico-db .bantico-db-shell {
  margin-left: 0 !important;
  margin-right: 0 !important;
  box-sizing: border-box;
}

@media (min-width: 1181px) {
  .bantico-db .bantico-db-shell {
    padding-left: 28px !important;
    padding-right: 28px !important;
  }
}

`;

const Chevron = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16" style={{ color: "var(--fg-2)", marginLeft: -2 }}>
    <path d="M4 9.5L8 13.5L12 9.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M4 6.5L8 2.5L12 6.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const ArrowRight = () => (
  <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
    <path d="M6 12L10 8L6 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const Logo = () => (
  <svg className="logo" viewBox="0 0 32 32" fill="none">
    <path d="M16 3C27 3 31 10 31 16C31 22 27 29 16 29C5 29 1 22 1 16C1 10 5 3 16 3ZM15 9C11.134 9 8 12.134 8 16C8 19.866 11.134 23 15 23H17C20.866 23 24 19.866 24 16C24 12.134 20.866 9 17 9H15Z" fill="currentColor"/>
  </svg>
);

function Header() {
  return (
    <header className="v-header">
      <div className="v-header-blur"/>
      <div className="v-header-gradient"/>
      <div className="v-container v-header-inner">
        <div className="v-header-left">
          <a href="/admin/dashboard"><Logo /></a>
          <button className="workspace-button">
            <span className="workspace-favicon">
           
            </span>
            <span>Bantico</span>
            <Chevron />
          </button>
        </div>

      </div>
    </header>
  );
}

const DashboardIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M15 14H1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
    <path d="M15 10C10.5 10 12.5313 2 8 2C3.5 2 5.5 10 1 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const PeopleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 15c3.866 0 7-3.134 7-7S11.866 1 8 1 1 4.134 1 8s3.134 7 7 7Z" stroke="currentColor" strokeWidth="1.5"/>
    <path d="M5.29 9.4c.31 1.21 1.41 2.1 2.71 2.1s2.4-.89 2.71-2.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"/>
    <circle cx="5.55" cy="6.25" r="1.05" fill="currentColor"/>
    <circle cx="10.45" cy="6.25" r="1.05" fill="currentColor"/>
  </svg>
);

const PerformanceIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M10.2703 6.48649L8.19668 10.4609M14.0541 10.8378H1.94595M12.9497 3.05026C10.2161.316581 5.78393.316581 3.05026 3.05026.316581 5.78391.316581 10.2161 3.05026 12.9497 5.78391 15.6834 10.2161 15.6834 12.9497 12.9497 15.6834 10.2161 15.6834 5.78393 12.9497 3.05026Z" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const FunnelIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M1 15s1.5-2 3-2h4s2.5-2.5 4-2.5H15M4 13V3H8V13M4 3C2.5 3 1 1 1 1M8 3s2.5 2.5 4 2.5H15M12 5.5v5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
);

const SettingsIcon = () => (
  <svg width="20" height="20" viewBox="0 0 16 16" fill="none">
    <path d="M8 1c.437 0 .846.219 1.088.582l.432.648c.349.524.986.777 1.599.635l.533-.123c.45-.104.921.031 1.248.358.327.327.462.798.358 1.248l-.123.533c-.142.613.111 1.25.635 1.599l.648.432C14.781 7.154 15 7.563 15 8c0 .437-.219.846-.582 1.088l-.648.432c-.524.349-.777.986-.635 1.599l.123.533c.104.45-.031.921-.358 1.248-.327.327-.798.462-1.248.358l-.533-.123c-.613-.142-1.25.111-1.599.635l-.432.648C8.846 14.781 8.437 15 8 15c-.437 0-.846-.219-1.088-.582l-.432-.648c-.349-.524-.986-.777-1.599-.635l-.533.123c-.45.104-.921-.031-1.248-.358-.327-.327-.462-.798-.358-1.248l.123-.533c.142-.613-.111-1.25-.635-1.599l-.648-.432C1.219 8.846 1 8.437 1 8c0-.437.219-.846.582-1.088l.648-.432c.524-.349.777-.986.635-1.599l-.123-.533c-.104-.45.031-.921.358-1.248.327-.327.798-.462 1.248-.358l.533.123c.613.142 1.25-.111 1.599-.635l.432-.648C7.154 1.219 7.563 1 8 1Z" stroke="currentColor" strokeWidth="1.5"/>
    <circle cx="8" cy="8" r="2.081" stroke="currentColor" strokeWidth="1.5"/>
  </svg>
);

const GlobeIcon = () => (
  <svg width="20" height="20" fill="none" viewBox="0 0 16 16">
    <path d="M8 15c3.866 0 7-3.134 7-7s-3.134-7-7-7M8 15c-3.866 0-7-3.134-7-7s3.134-7 7-7M8 15c-1.776 0-3.216-3.134-3.216-7S6.224 1 8 1M8 15c1.776 0 3.216-3.134 3.216-7S9.776 1 8 1M14.811 8H1.189" stroke="currentColor" strokeWidth="1.5"/>
  </svg>
);

function BottomNav() {
  const nav = [
    { icon: <DashboardIcon/>, active: true },
    { icon: <PeopleIcon/> },
    { icon: <PerformanceIcon/> },
    { icon: <FunnelIcon/> },
    { icon: <SettingsIcon/> },
    { icon: <GlobeIcon/>, live: true, count: "0" },
  ];

  return (
    <div className="bottom-wrap">
      <div className="bottom-shell">
        <nav className="bottom-nav">
          {nav.map((item, i) => (
            <a className={`nav-item ${item.active ? "active" : ""} ${item.live ? "live" : ""}`} href="#" key={i}>
              {item.active && <span className="nav-pill"/>}
              <span className="nav-content">
                {item.icon}
                {item.count && <span>{item.count}</span>}
              </span>
            </a>
          ))}
        </nav>
      </div>
    </div>
  );
}

function Metrics({
  stats,
}: {
  stats: DashboardStats;
}) {
  const metrics = [
    ["Prospects found", String(stats.leadsFound), "purple"],
    ["Contacted", String(stats.prospectsContacted), "green"],
    ["Replies", String(stats.replies), "gray"],
    ["Interested", String(stats.interested), "green"],
  ];

  return (
    <div className="metrics">
      {metrics.map(([label, value, dot]) => (
        <div className="metric" key={label}>
          <div>
            <div className="metric-label-row">
              <h6 className="metric-label">{label}</h6>
              <span className={`dot dot-${dot}`} />
            </div>
            <div className="metric-value">{value}</div>
          </div>
        </div>
      ))}
    </div>
  );
}


type SupabaseMetricEvent = {
  atMs: number;
  value?: number;
};

type SupabaseMetricBucket = {
  value: number;
  startMs: number;
  endMs: number;
};

function buildSupabaseMetricBuckets(
  events: SupabaseMetricEvent[],
  range: { start: number; end: number },
  bucketCount = 9,
): SupabaseMetricBucket[] {
  const span = Math.max(1, range.end - range.start);
  const bucketSpan = span / bucketCount;
  const buckets = Array.from(
    { length: bucketCount },
    (_, index): SupabaseMetricBucket => ({
      value: 0,
      startMs: range.start + bucketSpan * index,
      endMs:
        index === bucketCount - 1
          ? range.end
          : range.start + bucketSpan * (index + 1),
    }),
  );

  events.forEach((event) => {
    if (!event.atMs || event.atMs < range.start || event.atMs >= range.end) {
      return;
    }

    const ratio = Math.min(
      0.999999,
      Math.max(0, (event.atMs - range.start) / span),
    );
    const index = Math.floor(ratio * bucketCount);
    buckets[index].value += Number.isFinite(event.value) ? Number(event.value) : 1;
  });

  return buckets;
}

function formatSupabaseMetricDate(value: number) {
  if (!value) return "—";

  try {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return "—";
  }
}

function formatSupabaseMetricBucketDate(value: number) {
  if (!value) return "—";

  try {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return "—";
  }
}

function formatDashboardLogDate(value: number) {
  if (!value) return "—";

  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      day: "2-digit",
      month: "short",
      year: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }).formatToParts(new Date(value));

    const pick = (type: string) =>
      parts.find((part) => part.type === type)?.value || "";

    return `${pick("day")} ${pick("month")} ${pick("year")} ${pick("hour")}:${pick("minute")}:${pick("second")}`;
  } catch {
    return "—";
  }
}

function dashboardLogStatusCode(
  value: unknown,
  hasError = false,
) {
  const status =
    cleanDashboardString(value)
      .toLowerCase()
      .replace(/\s+/g, "_");

  // Operational warnings stay orange rather than being turned into generic
  // red 500s just because the backend also attached an error/detail string.
  if (
    status.includes("rate_limit") ||
    status === "429"
  ) {
    return "429";
  }

  if (
    status.includes("blocked") ||
    status.includes("forbidden") ||
    status.includes("connection_required")
  ) {
    return "403";
  }

  if (
    status.includes("unauth") ||
    status.includes("expired_session")
  ) {
    return "401";
  }

  if (
    status.includes("paused") ||
    status.includes("stopped") ||
    status.includes("cancel") ||
    status.includes("skipped")
  ) {
    return "409";
  }

  if (
    hasError ||
    status.includes("failed") ||
    status.includes("error") ||
    status.includes("send_unknown")
  ) {
    return "500";
  }

  if (
    status.includes("queued") ||
    status.includes("scheduled") ||
    status.includes("running") ||
    status.includes("sending") ||
    status.includes("pending") ||
    status.includes("waiting") ||
    status.includes("started") ||
    status === "due"
  ) {
    return "202";
  }

  return "200";
}

function trimDashboardLogText(
  value: unknown,
  max = 180,
) {
  const text =
    cleanDashboardString(value)
      .replace(/\s+/g, " ");

  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}


function dashboardWorkspaceContextFromPath(
  path: string,
) {
  const parts =
    String(path || "")
      .split("/")
      .filter(Boolean);

  const workspaceIndex =
    parts.indexOf("WorkSpace");

  if (
    workspaceIndex < 1 ||
    !parts[workspaceIndex + 1]
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  return {
    organisationId:
      parts[workspaceIndex - 1] || "",
    workspaceId:
      parts[workspaceIndex + 1] || "",
  };
}

function dashboardWorkspaceKey(
  organisationId: string,
  workspaceId: string,
) {
  return `${organisationId}:${workspaceId}`;
}

function dashboardCustomerBaseNameFromWorkspace(
  raw: Record<string, unknown>,
  workspaceId: string,
) {
  const businessProfile =
    raw.businessProfile &&
    typeof raw.businessProfile === "object" &&
    !Array.isArray(raw.businessProfile)
      ? raw.businessProfile as Record<string, unknown>
      : {};

  return (
    cleanDashboardString(raw.companyName) ||
    cleanDashboardString(raw.businessName) ||
    cleanDashboardString(raw.name) ||
    cleanDashboardString(businessProfile.companyName) ||
    cleanDashboardString(businessProfile.businessName) ||
    cleanDashboardString(businessProfile.name) ||
    (
      workspaceId
        ? `Workspace ${workspaceId.slice(0, 8)}`
        : "Unknown customer base"
    )
  );
}

function dashboardPlatformLabel(
  value: unknown,
) {
  const platform =
    cleanDashboardString(value)
      .toLowerCase();

  if (
    platform === "linkedin" ||
    platform.includes("linkedin")
  ) {
    return "LinkedIn";
  }

  if (
    platform === "x" ||
    platform === "twitter" ||
    platform.includes("twitter")
  ) {
    return "X";
  }

  if (
    platform === "reddit" ||
    platform.includes("reddit")
  ) {
    return "Reddit";
  }

  return "Acquisition";
}

function dashboardPlatformSlug(
  value: unknown,
) {
  const label =
    dashboardPlatformLabel(value);

  if (label === "LinkedIn") return "linkedin";
  if (label === "X") return "x";
  if (label === "Reddit") return "reddit";
  return "acquisition";
}

function dashboardLogSeverity(
  log: DashboardLiveLogRow,
): "info" | "warning" | "error" {
  if (log.severity) return log.severity;

  const status =
    Number(log.status) || 0;

  const text =
    `${log.pathname} ${log.message}`
      .toLowerCase();

  if (
    status >= 500 ||
    /\b(failed|fatal|exception|send unknown|internal error)\b/.test(text)
  ) {
    return "error";
  }

  if (
    status >= 400 ||
    /\b(rate limit|blocked|forbidden|paused|stopped|warning|skipped|not allowed|connection required)\b/.test(text)
  ) {
    return "warning";
  }

  return "info";
}

function dashboardLogTimestamp(
  raw: Record<string, unknown>,
  ...fields: string[]
) {
  for (const field of fields) {
    const ms =
      dashboardToMillis(
        raw[field],
      ) ||
      dashboardNumber(
        raw[field],
      );

    if (ms > 0) return ms;
  }

  return 0;
}

function toDashboardAutopilotLog(
  id: string,
  raw: Record<string, unknown>,
): DashboardLiveLogRow | null {
  const atMs =
    dashboardToMillis(
      raw.at ||
        raw.createdAt ||
        raw.updatedAt,
    ) ||
    dashboardNumber(raw.atMs);

  if (!atMs) return null;

  const platform =
    cleanDashboardString(raw.platform)
      .toLowerCase() ||
    "all";

  const event =
    cleanDashboardString(raw.event)
      .toLowerCase() ||
    "activity";

  const error =
    cleanDashboardString(raw.error);

  const platformPath =
    platform === "all"
      ? "acquisition"
      : platform;

  let pathname =
    `/${platformPath}/autopilot`;

  let method = "POST";
  let message =
    `${platform === "all" ? "Acquisition" : platform === "linkedin" ? "LinkedIn" : "Reddit"} autopilot: ${event.replace(/_/g, " ")}`;

  if (event === "cycle_started") {
    message =
      `${platform === "linkedin" ? "LinkedIn" : "Reddit"} cycle started · finding leads, writing messages and queueing`;
  } else if (
    event === "cycle_finished" ||
    event === "cycle_failed"
  ) {
    const newLeads =
      dashboardNumber(raw.newLeads);
    const messagesWritten =
      dashboardNumber(raw.messagesWritten);
    const queued =
      dashboardNumber(raw.queued);
    const sentNow =
      dashboardNumber(raw.sentNow);

    message = [
      `${platform === "linkedin" ? "LinkedIn" : "Reddit"} cycle ${event === "cycle_failed" ? "failed" : "finished"}`,
      `${newLeads} new leads`,
      `${messagesWritten} messages`,
      `${queued} queued`,
      `${sentNow} sent now`,
    ].join(" | ");
  } else if (event === "autopilot_started") {
    pathname = "/acquisition/autopilot/start";
    message =
      `Customer acquisition autopilot started${raw.durationDays ? ` | ${dashboardNumber(raw.durationDays)} days` : ""}`;
  } else if (event === "autopilot_paused") {
    pathname = "/acquisition/autopilot/pause";
    message = "Customer acquisition autopilot paused";
  } else if (event === "autopilot_finished") {
    pathname = "/acquisition/autopilot/finish";
    message =
      trimDashboardLogText(
        raw.detail ||
          "Customer acquisition autopilot finished",
      );
  } else if (event === "emergency_stop") {
    pathname = "/acquisition/outreach/stop";
    message = "Emergency stop applied to customer outreach";
  }

  if (error) {
    message =
      `${message} | ${trimDashboardLogText(error, 120)}`;
  }

  return {
    id: `autopilot:${id}`,
    atMs,
    status:
      dashboardLogStatusCode(
        event,
        Boolean(error),
      ),
    method,
    pathname,
    message,
  };
}

function SupabaseMetricCard({
  label,
  value,
  events,
  range,
  meta,
  tooltipLabel,
}: {
  label: string;
  value: string;
  events: SupabaseMetricEvent[];
  range: { start: number; end: number };
  meta?: string;
  tooltipLabel?: string;
}) {
  const [hoveredBucketIndex, setHoveredBucketIndex] = useState<number | null>(null);
  const buckets = buildSupabaseMetricBuckets(events, range);
  const max = Math.max(...buckets.map((bucket) => bucket.value), 1);
  const hasActivity = buckets.some((bucket) => bucket.value > 0);
  const hoveredBucket =
    hoveredBucketIndex === null
      ? null
      : buckets[hoveredBucketIndex] || null;
  const resolvedTooltipLabel = tooltipLabel || label;

  return (
    <div className="sb-metric-card">
      <div className="sb-metric-card-top">
        <div>
          <div className="sb-metric-label">{label}</div>
          <div className="sb-metric-value">{value}</div>
        </div>

        {meta ? <span className="sb-metric-meta">{meta}</span> : null}
      </div>

      <div className="sb-metric-chart">
        <div className="sb-metric-bars">
          {buckets.map((bucket, index) => (
            <span
              key={`${label}-${index}`}
              className={`sb-metric-bar-slot ${
                hoveredBucketIndex === index ? "hovered" : ""
              }`}
              onMouseEnter={() => setHoveredBucketIndex(index)}
              onMouseLeave={() => setHoveredBucketIndex(null)}
              onFocus={() => setHoveredBucketIndex(index)}
              onBlur={() => setHoveredBucketIndex(null)}
              tabIndex={0}
              aria-label={`${formatSupabaseMetricBucketDate(bucket.startMs)}: ${
                bucket.value
              } ${resolvedTooltipLabel}`}
            >
              <span
                className="sb-metric-bar"
                style={{
                  height:
                    bucket.value > 0
                      ? `${Math.max(12, (bucket.value / max) * 100)}%`
                      : "0%",
                }}
              />
            </span>
          ))}
        </div>

        {hoveredBucket && hoveredBucketIndex !== null ? (
          <div
            className="sb-metric-tooltip"
            style={{
              left: `${((hoveredBucketIndex + 0.5) / buckets.length) * 100}%`,
            }}
            role="tooltip"
          >
            <div className="sb-metric-tooltip-date">
              {formatSupabaseMetricBucketDate(hoveredBucket.startMs)}
            </div>
            <div className="sb-metric-tooltip-row">
              <span className="sb-metric-tooltip-dot" aria-hidden="true" />
              <span className="sb-metric-tooltip-label">
                {resolvedTooltipLabel}
              </span>
              <strong>{hoveredBucket.value}</strong>
            </div>
          </div>
        ) : null}

        {!hasActivity ? (
          <div className="sb-metric-empty">No activity</div>
        ) : null}

        <div className="sb-metric-axis">
          <span>{formatSupabaseMetricDate(range.start)}</span>
          <span>{formatSupabaseMetricDate(range.end)}</span>
        </div>
      </div>
    </div>
  );
}

function Card({children, className=""}:{children:React.ReactNode;className?:string}) {
  return <div className={`card ${className}`}>{children}</div>;
}


function CampaignAudienceStack({
  people,
}:{
  people:{ username:string; avatarUrl:string | null }[];
}) {
  const visible = people
    .filter((person) => person.username)
    .slice(0, 3);

  return (
    <span
      className="campaign-audience-stack"
      aria-label={`${people.length} target profiles`}
    >
      {visible.map((person, index) => (
        <img
          key={person.username}
          className="campaign-audience-avatar"
          src={
            person.avatarUrl ||
            `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${index % 8}.png`
          }
          alt={`u/${person.username}`}
          title={`u/${person.username}`}
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
        />
      ))}
    </span>
  );
}

function ActiveCampaignsCard({
  campaigns,
  leads,
  audienceByCampaign,
  loading,
  error,
}: {
  campaigns: DashboardCampaign[];
  leads: DashboardLead[];
  audienceByCampaign: Record<string, CampaignAudienceProfile[]>;
  loading: boolean;
  error: string;
}) {
  const activeCampaigns =
    campaigns.filter((campaign) => {
      if (campaign.active) return true;

      // Keep a campaign visible as running while it still has leads that
      // have not received their first outreach yet. The backend may update
      // the campaign document status separately from the per-lead queue.
      return leads.some((lead) => {
        if (lead.campaignId !== campaign.id) return false;

        const outreachStatus =
          cleanDashboardString(lead.outreachStatus).toLowerCase();

        return (
          !lead.outreachSentAtMs &&
          (
            !outreachStatus ||
            outreachStatus === "not_started" ||
            outreachStatus === "pending" ||
            outreachStatus === "queued" ||
            outreachStatus === "sending"
          )
        );
      });
    });

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          <span>
            <span>{activeCampaigns.length}</span>{" "}
            {activeCampaigns.length === 1 ? "campaign" : "campaigns"}
          </span>
          <span className="card-title-muted">running now</span>
        </div>
        <Link href="/campaigns" className="mini-action">View campaigns <ArrowRight/></Link>
      </div>

      <div className="campaign-list">
        {loading ? (
          <div className="section-summary">Loading campaigns…</div>
        ) : error ? (
          <div className="section-summary">{error}</div>
        ) : activeCampaigns.length === 0 ? (
          <div className="section-summary">No campaigns are running.</div>
        ) : (
          activeCampaigns
            .slice(0, 3)
            .map((campaign) => {
              const campaignLeads =
                (
                  audienceByCampaign[
                    campaign.id
                  ] ||
                  leads
                    .filter(
                      (lead) =>
                        lead.campaignId ===
                        campaign.id,
                    )
                    .map((lead) => ({
                      id: lead.id,
                      username:
                        lead.redditUsername,
                      avatarUrl:
                        lead.avatarUrl,
                      outreachStatus:
                        lead.outreachStatus,
                      outreachSentAtMs:
                        lead.outreachSentAtMs,
                    }))
                ).map((lead) => ({
                  username:
                    lead.username,
                  avatarUrl:
                    lead.avatarUrl,
                }));

              const progress =
                campaign.leadsFound > 0
                  ? Math.max(
                      1,
                      Math.min(
                        100,
                        (
                          campaign.dmsSent /
                          campaign.leadsFound
                        ) * 100,
                      ),
                    )
                  : 1;

              return (
                <Link
                  href="/campaigns"
                  className="campaign-progress-row"
                  key={campaign.id}
                >
                  <span
                    className="campaign-progress-bg"
                    style={{
                      width: `${progress}%`,
                    }}
                    aria-hidden="true"
                  />
                  <span className="campaign-progress-inner">
                    <CampaignAudienceStack people={campaignLeads}/>
                    <span className="action-copy">{campaign.name}</span>
                    <span className="intent-pill">Running</span>
                  </span>
                </Link>
              );
            })
        )}
      </div>
    </Card>
  );
}




function NeedsAttentionCard({
  interestedCount,
  replyCount,
  activeCampaignCount,
}: {
  interestedCount: number;
  replyCount: number;
  activeCampaignCount: number;
}) {
  const hasInterested = interestedCount > 0;
  const hasReplies = replyCount > 0;

  const message = hasInterested
    ? `${interestedCount} ${interestedCount === 1 ? "interested prospect needs" : "interested prospects need"} your attention.`
    : hasReplies
      ? `${replyCount} ${replyCount === 1 ? "prospect has" : "prospects have"} replied.`
      : activeCampaignCount > 0
        ? "Nothing needs your attention right now. We’re handling the campaign."
        : "No campaign is running right now.";

  const href = hasInterested || hasReplies ? "/inbox/chats" : "/campaigns";
  const actionLabel = hasInterested || hasReplies ? "Open inbox" : "View campaigns";

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Needs your attention</div>
        <Link href={href} className="mini-action">
          {actionLabel} <ArrowRight/>
        </Link>
      </div>

      <div className="action-content">
        <div className="action-row">
          <span className="action-dot" />
          <span className="action-copy">{message}</span>
        </div>

        {!hasInterested && !hasReplies && activeCampaignCount > 0 ? (
          <div className="section-summary">
            We&apos;ll let you know when a message needs approval or a prospect replies.
          </div>
        ) : null}
      </div>
    </Card>
  );
}


function OutreachSentCard({ value }: { value: number }) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Outreach sent</div>
        <span className="visitors-stat-header-badge">Live</span>
      </div>

      <div className="visitors-revenue-content">
        <div className="visitors-revenue-value">{value}</div>

        <div className="visitors-sparkline" aria-hidden="true" />
      </div>
    </Card>
  );
}


function PostActivityCard({
  postsPublished,
  commentsPosted,
}: {
  postsPublished: number;
  commentsPosted: number;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Post outreach</div>
        <Link href="/post-outreach" className="mini-action">
          View posts <ArrowRight/>
        </Link>
      </div>

      <div className="visitors-sales-content">
        <div className="visitors-sales-row">
          <span className="visitors-sales-value">{postsPublished}</span>
          <span className="visitors-sales-copy">
            {postsPublished === 1 ? "post published" : "posts published"}
          </span>
        </div>

        <div className="section-summary">
          {commentsPosted} {commentsPosted === 1 ? "comment" : "comments"} posted · No post scheduled next
        </div>
      </div>
    </Card>
  );
}

function ChannelPerformanceCard({
  title,
  description,
  href,
  actionLabel,
  metrics,
}: {
  title: string;
  description: string;
  href: string;
  actionLabel: string;
  metrics: Array<{
    label: string;
    value: string;
    detail?: string;
  }>;
}) {
  return (
    <div className="sb-channel-card">
      <div className="sb-channel-card-header">
        <div>
          <div className="sb-channel-card-title">
            {title}
          </div>

          <div className="sb-channel-card-description">
            {description}
          </div>
        </div>

        <Link
          href={href}
          className="sb-channel-card-action"
        >
          {actionLabel}
          <ArrowRight />
        </Link>
      </div>

      <div className="sb-channel-metrics">
        {metrics.map((metric) => (
          <div
            className="sb-channel-metric"
            key={`${title}-${metric.label}`}
          >
            <div className="sb-channel-metric-label">
              {metric.label}
            </div>

            <div className="sb-channel-metric-value">
              {metric.value}
            </div>

            {metric.detail ? (
              <div className="sb-channel-metric-detail">
                {metric.detail}
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function AcquisitionStatusCard({
  activeCampaigns,
  leadDiscoveryRunning,
}: {
  activeCampaigns: number;
  leadDiscoveryRunning: boolean;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">
          Acquisition
          <span className="card-title-muted">running</span>
        </div>
        <span className="visitors-stat-header-badge">Live</span>
      </div>

      <div
        className="action-content"
        style={{
          gap: 10,
          paddingTop: 2,
        }}
      >
        <div
          className="action-row"
          style={{
            background: "transparent",
            padding: 0,
            minHeight: 24,
            borderRadius: 0,
          }}
        >
          <span className="action-dot" />
          <span className="action-copy">
            {leadDiscoveryRunning
              ? "Finding new prospects now"
              : "Prospect discovery is monitoring Reddit"}
          </span>
        </div>

        <div
          className="action-row"
          style={{
            background: "transparent",
            padding: 0,
            minHeight: 24,
            borderRadius: 0,
          }}
        >
          <span className="action-dot" />
          <span className="action-copy">
            DM outreach · {activeCampaigns} {activeCampaigns === 1 ? "campaign" : "campaigns"} active
          </span>
        </div>

        <div
          className="action-row"
          style={{
            background: "transparent",
            padding: 0,
            minHeight: 24,
            borderRadius: 0,
          }}
        >
          <span className="action-dot" />
          <span className="action-copy">
            Post outreach · Ready for scheduled publishing
          </span>
        </div>
      </div>
    </Card>
  );
}

function ActiveConversationsCard({
  activeConversations,
  repliedToday,
}: {
  activeConversations: number;
  repliedToday: number;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Active conversations</div>
        <span className="visitors-stat-header-badge">
          Current
        </span>
      </div>

      <div className="visitors-sales-content">
        <div className="visitors-sales-row">
          <span className="visitors-sales-value">
            {activeConversations}
          </span>
          <span className="visitors-sales-copy">
            {repliedToday} {repliedToday === 1 ? "person replied" : "people replied"} today
          </span>
        </div>
      </div>
    </Card>
  );
}

function PerformanceStatCard({
  title,
  value,
  detail,
  period = "Last 7 days",
}:{
  title:string;
  value:string;
  detail:string;
  period?:string;
}) {
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">{title}</div>
        <span className="badge">{period}</span>
      </div>
      <div className="stat-card-content">
        <div>
          <div className="big-stat">{value}</div>
          <div style={{
            marginTop: "4px",
            color: "var(--fg-2)",
            fontSize: "13px",
            lineHeight: "17px"
          }}>
            {detail}
          </div>
        </div>
      </div>
    </Card>
  );
}

function PipelineValueCard({
  interestedProspects,
  interestedAtMs,
  periodRange,
  organisationId,
  workspaceId,
}: {
  interestedProspects: number;
  interestedAtMs: number[];
  periodRange: {
    start: number;
    end: number;
  };
  organisationId: string;
  workspaceId: string;
}) {
  const DEFAULT_DEAL_SIZE = 29;

  const [dealSize, setDealSize] =
    useState<number>(
      DEFAULT_DEAL_SIZE,
    );
  const [draftDealSize, setDraftDealSize] =
    useState("");
  const [isOpen, setIsOpen] =
    useState(false);

  const [
    hoveredPipelineBucket,
    setHoveredPipelineBucket,
  ] = useState<number | null>(
    null,
  );

  const dealSizeStorageKey =
    useMemo(
      () =>
        organisationId &&
        workspaceId
          ? `bantico:dashboard:averageDealValue:${organisationId}:${workspaceId}`
          : "",
      [
        organisationId,
        workspaceId,
      ],
    );

  /*
   * Average deal value is persistent workspace data.
   *
   * Primary source:
   * Organisation/{org}/WorkSpace/{workspace}
   *   dashboardSettings.averageDealValue
   *
   * Behavior:
   * - The UI always starts with $29 instead of `—`.
   * - A saved browser value is restored immediately.
   * - Firestore is the persistent source of truth.
   * - If an older workspace has no saved value yet, Bantico automatically
   *   initializes it to $29 once. The user does NOT need to enter it again.
   */
  useEffect(() => {
    if (
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    const workspaceRef =
      doc(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
      );

    const cached =
      dealSizeStorageKey
        ? Number(
            window.localStorage.getItem(
              dealSizeStorageKey,
            ),
          )
        : 0;

    if (
      Number.isFinite(cached) &&
      cached > 0
    ) {
      setDealSize(cached);
    }

    let initializedMissingValue =
      false;

    const unsubscribe =
      onSnapshot(
        workspaceRef,
        (workspaceSnapshot) => {
          const workspaceData =
            workspaceSnapshot.data() as
              | Record<
                  string,
                  unknown
                >
              | undefined;

          const dashboardSettings =
            (
              workspaceData
                ?.dashboardSettings &&
              typeof workspaceData
                .dashboardSettings ===
                "object"
                ? workspaceData
                    .dashboardSettings
                : {}
            ) as Record<
              string,
              unknown
            >;

          const stored =
            Number(
              dashboardSettings
                .averageDealValue,
            );

          if (
            Number.isFinite(
              stored,
            ) &&
            stored > 0
          ) {
            setDealSize(stored);

            if (
              dealSizeStorageKey
            ) {
              window.localStorage.setItem(
                dealSizeStorageKey,
                String(stored),
              );
            }

            return;
          }

          /*
           * One-time migration/default for workspaces created before
           * averageDealValue existed.
           */
          if (
            !initializedMissingValue
          ) {
            initializedMissingValue =
              true;

            const initialValue =
              Number.isFinite(
                cached,
              ) &&
              cached > 0
                ? cached
                : DEFAULT_DEAL_SIZE;

            setDealSize(
              initialValue,
            );

            if (
              dealSizeStorageKey
            ) {
              window.localStorage.setItem(
                dealSizeStorageKey,
                String(
                  initialValue,
                ),
              );
            }

            void setDoc(
              workspaceRef,
              {
                dashboardSettings: {
                  averageDealValue:
                    initialValue,
                  currency:
                    "USD",
                  updatedAt:
                    serverTimestamp(),
                },
              },
              {
                merge: true,
              },
            ).catch(
              (error) => {
                console.error(
                  "[Bantico Dashboard] Could not initialize average deal value:",
                  error,
                );
              },
            );
          }
        },
        (error) => {
          /*
           * Even if Firestore is temporarily unavailable, keep the cached
           * value/default so the dashboard never falls back to `—`.
           */
          console.debug(
            "[Bantico Dashboard] Could not subscribe to average deal value:",
            error,
          );
        },
      );

    return () => {
      unsubscribe();
    };
  }, [
    organisationId,
    workspaceId,
    dealSizeStorageKey,
  ]);

  const pipelineValue =
    dealSize *
    interestedProspects;

  const formattedPipeline =
    new Intl.NumberFormat(
      "en-US",
      {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      },
    ).format(
      pipelineValue,
    );

  const pipelineBuckets =
    useMemo(() => {
      /*
       * Visitors-style mini history:
       * exactly 30 calendar-day buckets, ending with today.
       *
       * Each bar = one day.
       */
      const bucketCount = 30;

      const todayStart =
        new Date();

      todayStart.setHours(
        0,
        0,
        0,
        0,
      );

      const firstDay =
        new Date(
          todayStart,
        );

      firstDay.setDate(
        firstDay.getDate() -
          (
            bucketCount -
            1
          ),
      );

      const buckets =
        Array.from(
          {
            length:
              bucketCount,
          },
          (
            _,
            index,
          ) => {
            const start =
              new Date(
                firstDay,
              );

            start.setDate(
              firstDay.getDate() +
                index,
            );

            const end =
              new Date(
                start,
              );

            end.setDate(
              end.getDate() +
                1,
            );

            return {
              count: 0,
              startMs:
                start.getTime(),
              endMs:
                end.getTime(),
              label:
                start.toLocaleDateString(
                  "en-US",
                  {
                    month:
                      "short",
                    day:
                      "numeric",
                  },
                ),
            };
          },
        );

      interestedAtMs.forEach(
        (timestamp) => {
          if (
            !Number.isFinite(
              timestamp,
            )
          ) {
            return;
          }

          const index =
            buckets.findIndex(
              (bucket) =>
                timestamp >=
                  bucket.startMs &&
                timestamp <
                  bucket.endMs,
            );

          if (index >= 0) {
            buckets[index].count +=
              1;
          }
        },
      );

      return buckets;
    }, [
      interestedAtMs,
    ]);

  function openEditor() {
    setDraftDealSize(
      String(dealSize),
    );
    setIsOpen(true);
  }

  async function saveDealSize() {
    const parsed =
      Number(
        draftDealSize,
      );

    if (
      !Number.isFinite(
        parsed,
      ) ||
      parsed <= 0
    ) {
      return;
    }

    /*
     * Update the UI immediately, then persist.
     */
    setDealSize(parsed);
    setIsOpen(false);

    if (
      dealSizeStorageKey
    ) {
      window.localStorage.setItem(
        dealSizeStorageKey,
        String(parsed),
      );
    }

    if (
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    try {
      await setDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        ),
        {
          dashboardSettings: {
            averageDealValue:
              parsed,
            currency:
              "USD",
            updatedAt:
              serverTimestamp(),
          },
        },
        {
          merge: true,
        },
      );
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Could not save average deal value:",
        error,
      );
    }
  }

  const displayedInterestedProspects =
    hoveredPipelineBucket !== null
      ? pipelineBuckets[
          hoveredPipelineBucket
        ]?.count ?? 0
      : interestedProspects;

  const displayedPipelineDate =
    hoveredPipelineBucket !== null
      ? pipelineBuckets[
          hoveredPipelineBucket
        ]?.label || ""
      : "";

  const displayedPipelineValue =
    displayedInterestedProspects *
    dealSize;

  const displayedFormattedPipeline =
    new Intl.NumberFormat(
      "en-US",
      {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      },
    ).format(
      displayedPipelineValue,
    );

  const displayedProspectLabel =
    `${displayedPipelineDate
      ? `${displayedPipelineDate} · `
      : ""
    }${displayedInterestedProspects} interested prospect${
      displayedInterestedProspects === 1
        ? ""
        : "s"
    } × ${new Intl.NumberFormat(
      "en-US",
      {
        style: "currency",
        currency: "USD",
        maximumFractionDigits: 0,
      },
    ).format(
      dealSize,
    )} average deal value.`;

  return (
    <>
      <Card>
        <div className="card-header">
          <div className="card-title">Estimated pipeline</div>
          <button
            className="header-badge-button"
            type="button"
            onClick={openEditor}
          >
            Edit deal size
          </button>
        </div>

        <div className="pipeline-card-content">
          <div className="pipeline-card-copy">
            <div className="big-stat">{displayedFormattedPipeline}</div>

            <div
              style={{
                marginTop: "4px",
                color: "var(--fg-2)",
                fontSize: "13px",
                lineHeight: "17px",
                maxWidth: "290px",
              }}
            >
              {displayedProspectLabel}
            </div>
          </div>

          <div
            className="pipeline-card-chart"
            aria-label="Estimated pipeline activity by day for the last 30 days"
          >
            <div className="pipeline-bars">
              {pipelineBuckets.map(
                (
                  bucket,
                  index,
                ) => {
                  const count =
                    bucket.count;

                  const active =
                    count > 0;

                  /*
                   * Visitors-style compact activity bars.
                   *
                   * A single interested event should NOT become the tallest
                   * possible bar just because it is the max bucket.
                   */
                  const activeHeight =
                    active
                      ? Math.min(
                          30,
                          10 +
                            count *
                              8,
                        )
                      : 9.66667;

                  return (
                    <div
                      className="pipeline-bar-slot"
                      key={index}
                      title={`${bucket.label} · ${
                        active
                          ? `${count} interested prospect${
                              count === 1
                                ? ""
                                : "s"
                            }`
                          : "0 interested prospects"
                      }`}
                      onMouseEnter={() =>
                        setHoveredPipelineBucket(
                          index,
                        )
                      }
                      onMouseLeave={() =>
                        setHoveredPipelineBucket(
                          null,
                        )
                      }
                      onFocus={() =>
                        setHoveredPipelineBucket(
                          index,
                        )
                      }
                      onBlur={() =>
                        setHoveredPipelineBucket(
                          null,
                        )
                      }
                      tabIndex={0}
                    >
                      {hoveredPipelineBucket ===
                      index ? (
                        <div
                          className="pipeline-bar-hover"
                          aria-hidden="true"
                        />
                      ) : null}

                      <div
                        className={`pipeline-bar ${
                          active
                            ? "active"
                            : "empty"
                        }`}
                        style={{
                          height:
                            `${activeHeight}px`,
                        }}
                      />
                    </div>
                  );
                },
              )}
            </div>
          </div>
        </div>
      </Card>

      {isOpen ? (
        <div
          className="pipeline-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setIsOpen(false);
            }
          }}
        >
          <div
            className="pipeline-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pipeline-modal-title"
          >
            <button
              className="pipeline-modal-close"
              type="button"
              aria-label="Close"
              onClick={() => setIsOpen(false)}
            >
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <path
                  d="M4 4L12 12M12 4L4 12"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
            </button>

            <div className="pipeline-modal-header">
              <span className="pipeline-modal-subtitle">Pipeline</span>

              <h2 id="pipeline-modal-title" className="pipeline-modal-title">
                Set your average deal value
              </h2>

              <p className="pipeline-modal-copy">
                Enter how much a typical new customer is worth to your business.
                Bantico uses it to estimate the value of your interested prospects.
              </p>
            </div>

            <div className="pipeline-modal-main">
              <div className="pipeline-field">
                <div className="pipeline-field-label-row">
                  <label
                    className="pipeline-field-label"
                    htmlFor="average-deal-value"
                  >
                    Average deal value
                  </label>
                  <span className="pipeline-field-hint">Per customer</span>
                </div>

                <div className="pipeline-input-wrap">
                  <span className="pipeline-currency">$</span>
                  <input
                    id="average-deal-value"
                    className="pipeline-input"
                    type="number"
                    min="1"
                    step="1"
                    placeholder="3,000"
                    value={draftDealSize}
                    onChange={(event) => setDraftDealSize(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        saveDealSize();
                      }

                      if (event.key === "Escape") {
                        setIsOpen(false);
                      }
                    }}
                    autoFocus
                  />
                </div>
              </div>

              <div className="pipeline-formula">
                <strong>Average deal value × Interested prospects</strong>
                <br />
                = Estimated pipeline
              </div>

              <p className="pipeline-example">
                Example: your average deal value × the real number of interested prospects.
              </p>
            </div>

            <div className="pipeline-modal-actions">
              <button
                className="pipeline-primary-button"
                type="button"
                disabled={
                  !draftDealSize ||
                  !Number.isFinite(Number(draftDealSize)) ||
                  Number(draftDealSize) <= 0
                }
                onClick={saveDealSize}
              >
                Save deal value
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

function RedditProfileAvatar({
  username,
  avatarIndex,
  avatarUrl,
}:{
  username:string;
  avatarIndex:number;
  avatarUrl?:string | null;
}) {
  return (
    <img
      className="reddit-profile-avatar"
      src={
        avatarUrl ||
        `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${avatarIndex % 8}.png`
      }
      alt={`u/${username}`}
      title={`u/${username}`}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
    />
  );
}


function InterestedLeadsCard({
  leads,
  loading,
  running,
  error,
  status,
  canRun,
  onRun,
}: {
  leads: DashboardLead[];
  loading: boolean;
  running: boolean;
  error: string;
  status: string;
  canRun: boolean;
  onRun: () => void;
}) {
  const rankedLeads =
    [...leads]
      .sort(
        (first, second) =>
          second.matchScore - first.matchScore ||
          second.foundAtMs - first.foundAtMs,
      );

  const priorityLeads =
    rankedLeads.slice(0, 1);

  const hiddenPriorityCount =
    Math.max(
      0,
      rankedLeads.length -
        priorityLeads.length,
    );

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Priority prospects</div>

        <div className="sb-reports-card-actions">
          {hiddenPriorityCount > 0 ? (
            <span className="badge">
              +{hiddenPriorityCount}
            </span>
          ) : null}

          <Link href="/view-leads" className="mini-action">
            View leads <ArrowRight/>
          </Link>
        </div>
      </div>

      <div className="section-summary">
        Prospects showing the strongest buying intent.
      </div>

      <div className="reddit-profile-list">
        {(loading || running) && priorityLeads.length === 0 ? (
          <div className="section-summary">
            {status || (running ? "Running lead discovery…" : "Loading leads…")}
          </div>
        ) : null}

        {!loading && !running && error && priorityLeads.length === 0 ? (
          <div className="section-summary">{error}</div>
        ) : null}

        {!loading && !running && !error && status && priorityLeads.length === 0 ? (
          <div className="section-summary">{status}</div>
        ) : null}

        {!loading && !running && !error && !status && priorityLeads.length === 0 ? (
          <div className="section-summary">
            No qualified leads found yet.
          </div>
        ) : null}

        {priorityLeads.map((lead, index) => (
          <Link
            href="/view-leads"
            className="reddit-profile-row"
            key={lead.id || lead.redditUsername}
          >
            <RedditProfileAvatar
              username={lead.redditUsername}
              avatarIndex={index + 1}
              avatarUrl={lead.avatarUrl}
            />

            <div className="reddit-profile-main">
              <div className="reddit-profile-name">
                u/{lead.redditUsername}
              </div>
              <div className="reddit-profile-meta">
                {leadMeta(lead)}
              </div>
            </div>

            <div className="reddit-profile-side">
              <span className="intent-pill">
                {Math.round(lead.matchScore)}% match
              </span>
            </div>
          </Link>
        ))}
      </div>
    </Card>
  );
}

function LatestRepliesCard({
  replies,
}: {
  replies: DashboardReply[];
}) {
  const visibleReplies =
    replies.slice(0, 1);

  const hiddenReplyCount =
    Math.max(
      0,
      replies.length -
        visibleReplies.length,
    );

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Recent responses</div>

        <div className="sb-reports-card-actions">
          {hiddenReplyCount > 0 ? (
            <span className="badge">
              +{hiddenReplyCount}
            </span>
          ) : null}

          <Link href="/inbox/chats" className="mini-action">
            Open inbox <ArrowRight/>
          </Link>
        </div>
      </div>

      <div className="section-summary">
        Latest replies from your outreach.
      </div>

      <div className="reddit-profile-list">
        {replies.length === 0 ? (
          <div className="section-summary">
            No prospect replies yet.
          </div>
        ) : (
          visibleReplies.map((reply, index) => (
            <Link
              href="/inbox/chats"
              className="reddit-profile-row"
              key={reply.id}
            >
              <RedditProfileAvatar
                username={reply.username}
                avatarIndex={index + 1}
                avatarUrl={reply.avatarUrl}
              />

              <div className="reddit-profile-main">
                <div className="reddit-profile-name">
                  u/{reply.username}
                </div>
                <div className="reddit-profile-meta">
                  “{reply.copy}”
                </div>
              </div>

              <div className="reddit-profile-side">
                <span className={`intent-pill ${reply.tone}`}>
                  {reply.status}
                </span>
              </div>
            </Link>
          ))
        )}
      </div>
    </Card>
  );
}


type OperatorControlCardProps = {
  title: string;
  description: string;
  running: boolean;
  busy?: boolean;
  meta: string;
  onStart: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  onRunOnce?: () => void | Promise<void>;
  runOnceDisabled?: boolean;
  feedback?: string;
  feedbackTone?: "neutral" | "success" | "error";
};

function OperatorControlCard({
  title,
  description,
  running,
  busy = false,
  meta,
  onStart,
  onStop,
  onRunOnce,
  runOnceDisabled = false,
  feedback = "",
  feedbackTone = "neutral",
}: OperatorControlCardProps) {
  const statusLabel = busy ? "Running now" : running ? "Running" : "Stopped";

  const handlePlay = async () => {
    if (busy || runOnceDisabled) {
      return;
    }

    /*
     * One Play button only:
     * - if stopped, enable the system first
     * - if the card has a manual run action, execute it immediately after
     * - if there is no manual run action, Play simply starts the system
     */
    if (!running) {
      await onStart();
    }

    if (onRunOnce) {
      await onRunOnce();
    }
  };

  return (
    <div className="sb-operator-card">
      <div className="sb-operator-card-top">
        <div>
          <div className="sb-operator-card-title">{title}</div>
          <div className="sb-operator-card-description">{description}</div>
        </div>

        <div
          className={`sb-operator-status ${busy ? "busy" : running ? "running" : ""}`}
          aria-live="polite"
        >
          <span className="sb-operator-status-dot" aria-hidden="true" />
          {statusLabel}
        </div>
      </div>

      {feedback ? (
        <div
          className={`sb-operator-feedback ${feedbackTone}`}
          role={feedbackTone === "error" ? "alert" : "status"}
          aria-live="polite"
          title={feedback}
        >
          {feedback}
        </div>
      ) : null}

      <div className="sb-operator-card-bottom">
        <div className="sb-operator-meta" title={meta}>{meta}</div>

        <div className="sb-operator-control-wrap">
          <div className="acquisition-switch" role="group" aria-label={`${title} control`}>
            <span
              className={`acquisition-switch-pill ${running ? "run" : "stop"}`}
              aria-hidden="true"
            />
            <button
              type="button"
              className={`acquisition-switch-button ${running ? "active" : ""}`}
              onClick={() => void handlePlay()}
              disabled={busy || runOnceDisabled}
              aria-pressed={running}
              aria-label={onRunOnce ? `Run ${title} now` : `Start ${title}`}
              title={onRunOnce ? `Run ${title} now` : `Start ${title}`}
            >
              <Play className="h-[14px] w-[14px]" strokeWidth={1.8} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={`acquisition-switch-button ${!running ? "active" : ""}`}
              onClick={() => void onStop()}
              disabled={busy}
              aria-pressed={!running}
              aria-label={`Stop ${title}`}
              title={`Stop ${title}`}
            >
              <Square className="h-[13px] w-[13px]" strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================
 * Customer view: Plain-style "who answered" list
 * ============================================================ */

const CR_BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const crLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${CR_BRANDFETCH_KEY}`;

type CustomerReply = {
  id: string;
  chatId: string;
  platform: "linkedin" | "reddit";
  name: string;
  avatar: string;
  headline: string;
  text: string;
  atMs: number;
  interested: boolean;
  // All incoming messages from this contacted person, most recent first.
  // Keep the existing `text` field for the inbox and status UI unchanged.
  inboundTexts?: string[];
  /* Who followed up on the latest inbound reply: a named operator, the team, or nobody yet. */
  answeredBy: "agent" | "team" | "waiting";
  answeredAtMs: number;
};

const CR_AGENT_NAME = "Elisabeth";

const CR_CSS = `
@import url("https://fonts.googleapis.com/css2?family=Inter:wght@400..600&display=swap");
.cr-page { min-height:100vh; background:#fff; color:#1f1f28; font-family:"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size:14px; line-height:20px; -webkit-font-smoothing:antialiased; font-feature-settings:"kern" 1; }
.cr-page *, .cr-page *::before, .cr-page *::after { box-sizing:border-box; }
.cr-page button { font:inherit; border:0; background:none; color:inherit; cursor:pointer; padding:0; }
.cr-page a { color:inherit; text-decoration:none; }
.cr-header { height:72px; padding:0 28px; display:flex; align-items:center; gap:10px; }
.cr-header svg { color:#636370; }
.cr-title { margin:0; font-size:22px; line-height:28px; font-weight:475; letter-spacing:-.01em; }
.cr-tabs { padding:0 28px; display:flex; align-items:center; gap:6px; }
.cr-tab { height:28px; padding:0 9px; border-radius:6px; display:inline-flex; align-items:center; gap:6px; color:#636370; font-weight:475; transition:background .15s ease-in-out; }
.cr-tab:hover { background:#f0f0f5; }
.cr-tab.active { background:#eef9f2; color:#1f1f28; box-shadow:0 0 0 1px #cff4d9; }
.cr-tab-count { color:#8e8e9c; font-weight:400; }
.cr-tab img { width:14px; height:14px; border-radius:4px; }
.cr-section { padding:28px 28px 0; }
.cr-section-head { display:flex; align-items:baseline; gap:8px; }
.cr-section-title { font-size:15px; font-weight:550; }
.cr-section-count { color:#8e8e9c; }
.cr-section-sub { margin:2px 0 0; color:#636370; font-size:13px; }
.cr-rows { margin:14px -28px 0; border-top:1px solid #e7e7ef; }
.cr-row { width:100%; min-height:62px; padding:10px 28px; display:grid; grid-template-columns:minmax(160px,230px) 92px minmax(0,1fr) 100px 100px; align-items:center; gap:16px; border-bottom:1px solid #e7e7ef; text-align:left; transition:background .12s ease-in-out; }
.cr-row:hover { background:#f9f9fc; }
.cr-person { display:flex; align-items:center; gap:10px; min-width:0; }
.cr-avatar { width:24px; height:24px; flex-shrink:0; border-radius:6px; object-fit:cover; background:#f0f0f5; display:inline-flex; align-items:center; justify-content:center; color:#fff; font-size:11px; font-weight:550; }
.cr-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-size:15px; font-weight:475; }
.cr-chip { height:22px; padding:0 7px 0 5px; border-radius:6px; display:inline-flex; align-items:center; gap:5px; background:#fff; color:#636370; font-size:12px; white-space:nowrap; box-shadow:0 0 0 1px #20272c14; }
.cr-chip img { width:14px; height:14px; border-radius:4px; }
.cr-text { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; color:#636370; font-size:14px; }
.cr-text strong { color:#1f1f28; font-weight:550; margin-right:6px; }
.cr-status { display:inline-flex; align-items:center; gap:6px; color:#1f1f28; font-size:13px; white-space:nowrap; }
.cr-status-dot { width:8px; height:8px; border-radius:999px; background:#cdcddb; }
.cr-status.interested .cr-status-dot { background:#6DCC93; box-shadow:0 0 0 3px #e2f9e8; }
.cr-time { display:inline-flex; align-items:center; justify-content:flex-end; gap:6px; color:#636370; font-size:13px; white-space:nowrap; }
.cr-time svg { color:#8e8e9c; }
.cr-empty { padding:56px 28px; text-align:center; color:#636370; }
.cr-empty strong { display:block; color:#1f1f28; font-weight:550; font-size:15px; margin-bottom:4px; }
.cr-skel { height:62px; border-bottom:1px solid #e7e7ef; padding:0 28px; display:flex; align-items:center; gap:12px; }
.cr-skel span { height:10px; border-radius:999px; background:#f0f0f5; animation:crPulse 1.3s ease-in-out infinite; }
@keyframes crPulse { 0%,100% { opacity:.55 } 50% { opacity:1 } }

/* Tabs: the app's global button reset strips padding/radius, so force them */
.cr-tabs { gap:8px; padding-top:2px; }
.cr-page .cr-tab {
  height:30px !important;
  padding:0 12px !important;
  border-radius:8px !important;
  gap:8px;
  background:transparent;
}
.cr-page .cr-tab:hover { background:#f0f0f5 !important; }
.cr-page .cr-tab.active {
  background:#eef9f2 !important;
  box-shadow:0 0 0 1px #cff4d9 !important;
}
.cr-page .cr-tab-count { margin-left:2px; }

.cr-row { grid-template-columns:minmax(170px,240px) 96px minmax(0,1fr) 120px 190px 100px; gap:20px; }
.cr-status { gap:8px; }
.cr-handled {
  height:24px;
  padding:0 9px 0 7px;
  border-radius:7px;
  display:inline-flex;
  align-items:center;
  gap:7px;
  width:fit-content;
  font-size:12px;
  font-weight:475;
  white-space:nowrap;
}
.cr-handled svg { flex-shrink:0; }
.cr-handled.agent { background:#e2f9e8; color:#008046; }
.cr-handled.you { background:#f0f0f5; color:#636370; }
.cr-handled.waiting { background:#eef2ff; color:#4a52d1; }

/* Intro card (same as Leads) */
.cr-intro { position:relative; overflow:hidden; margin:20px 28px 0; padding:28px; border-radius:12px; background:#f1faf5; }
.cr-intro-lines { position:absolute; inset:0; width:100%; height:100%; pointer-events:none; color:rgba(109,204,147,.45); }
.cr-intro-card { position:relative; padding:26px 28px 24px; border-radius:10px; background:#fff; box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14; animation:crIntroIn .35s cubic-bezier(.22,1,.36,1) both; }
@keyframes crIntroIn { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:translateY(0); } }
.cr-intro-logo { width:24px; height:24px; object-fit:contain; display:block; }
.cr-intro-title { margin:16px 0 0; font-size:20px; line-height:28px; font-weight:550; letter-spacing:-.01em; }
.cr-intro-text { margin:6px 0 0; max-width:820px; color:#636370; font-size:14px; line-height:22px; }
.cr-page .cr-intro-close { position:absolute; top:14px; right:14px; width:30px !important; height:30px !important; border-radius:7px !important; display:flex; align-items:center; justify-content:center; color:#636370; }
.cr-page .cr-intro-close:hover { background:#f0f0f5 !important; color:#1f1f28; }
.cr-latest { margin-top:18px; padding:14px 16px; border-radius:10px; background:#f9f9fc; box-shadow:0 0 0 1px #20272c0f; display:flex; gap:12px; align-items:flex-start; }
.cr-latest-label { margin:18px 0 0; color:#8e8e9c; font-size:12px; font-weight:475; letter-spacing:.02em; }
.cr-latest .cr-avatar { width:32px; height:32px; border-radius:8px; font-size:13px; }
.cr-latest-body { min-width:0; flex:1; }
.cr-latest-head { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.cr-latest-name { font-weight:550; }
.cr-latest-time { color:#8e8e9c; font-size:12px; }
.cr-latest-text { margin-top:4px; color:#1f1f28; font-size:14px; line-height:21px; display:-webkit-box; -webkit-line-clamp:3; -webkit-box-orient:vertical; overflow:hidden; }
.cr-latest-handled { margin-left:auto; }
.cr-intro-actions { display:flex; flex-wrap:wrap; gap:6px; margin-top:18px; }
.cr-page .cr-intro-button { height:30px !important; padding:0 11px !important; border-radius:6px !important; display:inline-flex; align-items:center; font-size:13px; font-weight:475; background:#fff; color:#1f1f28; box-shadow:0px 0px 0px 1px #20272c14, 0px 1px 1px 0px #20272c14; }
.cr-page .cr-intro-button:hover { background:#f9f9fc !important; }
.cr-page .cr-intro-button.primary { background:#1f1f28 !important; color:#fff; box-shadow:0px 1px 2px 0px #20272c3d, inset 0 1px 0 rgba(255,255,255,.12); }

@media (max-width: 1100px) {
  .cr-row { grid-template-columns:minmax(150px,200px) minmax(0,1fr) 110px 170px 90px; }
  .cr-row .cr-chip { display:none; }
}
@media (max-width: 760px) {
  .cr-row { grid-template-columns:minmax(0,1fr) 150px 80px; }
  .cr-row .cr-text, .cr-row .cr-status { display:none; }
  .cr-intro { margin:8px 16px 0; padding:14px; }
}

/* Same look as the Activity page: centered column, bold headings,
   pill tabs, simple divided rows. */
.cr-wrap { max-width:1200px; margin:0 auto; padding:0 12px 48px; }
@media (max-width:900px){ .cr-wrap { padding:0 0 48px; } }
.cr-page { color:#111; }
.cr-header { height:auto; padding:8px 28px 0; }
.cr-header svg { display:none; }
.cr-title { font-size:24px; line-height:30px; font-weight:600; letter-spacing:-.025em; color:#111; }
.cr-tabs { padding:16px 28px 0; }
.cr-page .cr-tab {
  height:36px !important;
  padding:0 16px !important;
  border-radius:999px !important;
  border:1px solid #dedede !important;
  background:#fff !important;
  color:#343434;
  font-size:14px;
  font-weight:500;
  box-shadow:none !important;
}
.cr-page .cr-tab:hover { background:#f7f7f7 !important; }
.cr-page .cr-tab.active {
  background:#000 !important;
  border-color:#000 !important;
  color:#fff !important;
  box-shadow:none !important;
}
.cr-page .cr-tab.active .cr-tab-count { color:#bdbdbd; }
.cr-section { padding:24px 28px 0; }
.cr-section-title { font-size:15px; font-weight:600; color:#111; }
.cr-section-count { color:#9a9a9a; }
.cr-section-sub { color:#5f6368; font-size:14px; }
.cr-rows { margin:12px 0 0; border-top:1px solid #e6e6e6; }
.cr-row { padding:14px 0; min-height:64px; border-bottom:1px solid #e6e6e6; }
.cr-row:hover { background:transparent; }
.cr-row:hover .cr-name { text-decoration:underline; }
.cr-avatar { width:36px; height:36px; border-radius:999px; font-size:13px; }
.cr-name { font-size:15px; font-weight:600; color:#111; }
.cr-text { color:#333; font-size:15px; }
.cr-time { color:#9a9a9a; font-size:14px; }
.cr-skel { padding:0; border-bottom:1px solid #e6e6e6; }
.cr-empty { padding:48px 0; border-bottom:1px solid #e6e6e6; color:#7a7a7a; }
.cr-empty strong { color:#111; font-weight:600; }
`;

function crAgo(ms: number) {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const min = 60_000, hour = 60 * min, day = 24 * hour;
  if (diff < min) return "just now";
  if (diff < hour) return `${Math.floor(diff / min)}min ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(new Date(ms));
}

const CR_AVATAR_COLORS = ["#e57373", "#6DCC93", "#c4893b", "#9b7be0", "#d77bb8", "#5c9ded"];

function crInitialColor(name: string) {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return CR_AVATAR_COLORS[hash % CR_AVATAR_COLORS.length];
}

function crMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "object" && value && "toMillis" in value && typeof (value as { toMillis?: unknown }).toMillis === "function") {
    try { return (value as { toMillis: () => number }).toMillis(); } catch { return 0; }
  }
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function crIsIncoming(data: Record<string, unknown>) {
  const direction = String(data.direction || "").toLowerCase();
  const outgoing =
    direction === "outgoing" ||
    direction === "sent" ||
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true;
  return !outgoing;
}

/* Same rule as the Inbox: a message counts as ours only with a Bantico marker. */
function crSentByBantico(data: Record<string, unknown>) {
  const source = String(data.source || "").toLowerCase();
  return (
    data.automated === true ||
    Boolean(String(data.automationType || "").trim()) ||
    Boolean(String(data.campaignId || "").trim()) ||
    Boolean(String(data.sentByUid || "").trim()) ||
    /bantico|campaign|follow|opener|automation|flow/.test(source)
  );
}

/* "Dr. Anna-Lena Müller, CPC" -> "anna lena müller cpc", for matching chats to leads by name. */
function crNameKey(value: unknown) {
  return String(value || "")
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/** Extract real human-readable chat text; nested provider payloads are not strings. */
function crText(data: Record<string, unknown>) {
  const unpack = (value: unknown, depth = 0): string => {
    if (typeof value === "string") return value.trim();
    if (depth > 3 || value == null) return "";
    if (Array.isArray(value)) {
      return value.map((part) => unpack(part, depth + 1)).filter(Boolean).join(" ").trim();
    }
    if (typeof value !== "object") return "";
    const record = value as Record<string, unknown>;
    for (const key of ["text", "plainText", "message", "body", "content", "value", "parts", "blocks"]) {
      const candidate = unpack(record[key], depth + 1);
      if (candidate) return candidate;
    }
    return "";
  };
  for (const key of ["message", "text", "body", "content", "plainText", "messageText"]) {
    const candidate = unpack(data[key]);
    if (candidate && candidate !== "[object Object]") return candidate;
  }
  return "";
}

function CrHandledChip({ row }: { row: CustomerReply }) {
  if (row.answeredBy === "agent") {
    return (
      <span className="cr-handled agent" title={row.answeredAtMs ? `Answered ${crAgo(row.answeredAtMs)}` : undefined}>
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 6 9 17l-5-5" />
        </svg>
        {CR_AGENT_NAME} replied
      </span>
    );
  }
  if (row.answeredBy === "team") {
    return <span className="cr-handled you">Bantico team replied</span>;
  }
  return (
    <span className="cr-handled waiting">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path d="M12 2v5M12 17v5M2 12h5M17 12h5M4.9 4.9l3.5 3.5M15.6 15.6l3.5 3.5M4.9 19.1l3.5-3.5M15.6 8.4l3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
      Awaiting follow-up
    </span>
  );
}

/* ------------------------------------------------------------------------ */
/* Dashboard progress, "Uber for outreach": one live status at the top,      */
/* a progress bar, the team running it, trip details, the route (4 stages)   */
/* and the next people in line. Shows Bantico working before replies come.   */
/* ------------------------------------------------------------------------ */

type DpRecord = Record<string, unknown>;

const DP_STAGES: Array<{ key: string; title: string }> = [
  { key: "leadsFound", title: "Finding prospects for you" },
  { key: "qualityControl", title: "Checking your prospect list" },
  { key: "approval", title: "Your review and approval" },
  { key: "outreach", title: "Reaching out for you" },
];

const DP_SENT = /sent|request|invite|messaged|connected|accepted|replied|reply|interested|qualified|meeting|booked/;
const DP_ACCEPTED = /connected|accepted|messaged|replied|reply|interested|qualified|meeting|booked/;
const DP_REPLIED = /replied|reply|interested|qualified|positive|meeting|booked/;
const DP_INTERESTED = /interested|qualified|positive|meeting|booked/;

function dpMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "object") {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  return 0;
}

function dpText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function dpList(value: unknown): string[] {
  return Array.isArray(value) ? value.map(dpText).filter(Boolean) : [];
}

function dpWhen(ms: number) {
  if (!ms) return "";
  const d = new Date(ms);
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${d.toLocaleDateString("en-US", { month: "short", day: "numeric" })}, ${time}`;
}

/* ---------------- LetterGlitch — React Bits (reactbits.dev), inlined + StrictMode fix ---------------- */

type ClickEffect = 'tear' | 'burst' | 'none';

interface LetterGlitchProps extends Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> {
  glitchColors?: string[];
  baseColor?: string;
  characters?: string;
  fontFamily?: string;
  fontSize?: number;
  spacing?: number;
  density?: number;
  baseOpacity?: number;
  glitchAmount?: number;
  speed?: number;
  smooth?: boolean;
  interactive?: boolean;
  cursorRadius?: number;
  clickEffect?: ClickEffect;
  flow?: number;
  edgeFade?: number;
  centerFade?: number;
  intro?: boolean;
  lightMode?: boolean;
  backgroundColor?: string;
  dpr?: number;
  style?: React.CSSProperties;
}

type Settings = {
  colors: string[];
  baseColor: string;
  characters: string;
  fontFamily: string;
  fontSize: number;
  spacing: number;
  density: number;
  baseOpacity: number;
  glitchAmount: number;
  speed: number;
  smooth: boolean;
  interactive: boolean;
  cursorRadius: number;
  clickEffect: ClickEffect;
  flow: number;
  edgeFade: number;
  centerFade: number;
  intro: boolean;
  backgroundColor?: string;
  dpr?: number;
};

type Walker = {
  x: number;
  y: number;
  angle: number;
  life: number;
  span: number;
  speed: number;
  color: number;
  carry: number;
  after: number;
  wiggle: number;
  branch: number;
};

type WalkerInput = Omit<Walker, 'carry' | 'after' | 'wiggle' | 'branch'> & Partial<Walker>;

type Program = { program: WebGLProgram; uniforms: Record<string, WebGLUniformLocation | null> };

const DEFAULT_CHARACTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ!@#$&*()-_+=/[]{};:<>.,0123456789';
const DEFAULT_FONT = "ui-monospace, 'SF Mono', 'JetBrains Mono', Menlo, Consolas, 'Liberation Mono', monospace";
const DARK_COLORS = ['#ffffff', '#61dca3'];
const LIGHT_COLORS = ['#18181b', '#0f9f6e'];
const MAX_COLORS = 8;
const INTRO_SECONDS = 1.4;
const REST_RATE = 0.2;
const GLITCH_RATE = 0.1;
const MAX_WALKERS = 48;

const VERTEX = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D uAtlas;
uniform sampler2D uState;
uniform ivec2 uCell;
uniform ivec2 uGrid;
uniform int uAtlasColumns;
uniform vec2 uResolution;
uniform vec2 uOrigin;
uniform vec3 uBase;
uniform float uBaseOpacity;
uniform vec3 uColors[8];
uniform float uEdge;
uniform float uCenter;
uniform vec2 uPointer;
uniform float uRadius;
uniform float uPresence;
uniform float uReveal;
uniform float uTime;
uniform float uFlow;
uniform float uFlowScale;
uniform vec4 uBackground;
out vec4 outColor;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 w = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}

float smoother(float x) {
  x = clamp(x, 0.0, 1.0);
  return x * x * x * (x * (x * 6.0 - 15.0) + 10.0);
}

void main() {
  vec2 frag = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y) - uOrigin;
  ivec2 q = ivec2(floor(frag));
  ivec2 cell = q / uCell;
  vec4 color = vec4(0.0);
  if (all(greaterThanEqual(q, ivec2(0))) && all(lessThan(cell, uGrid))) {
    vec4 state = texelFetch(uState, cell, 0);
    int glyph = int(state.r * 255.0 + 0.5);
    ivec2 texel = ivec2(glyph % uAtlasColumns, glyph / uAtlasColumns) * uCell + (q - cell * uCell);
    float coverage = texelFetch(uAtlas, texel, 0).a;
    if (coverage > 0.0) {
      vec2 center = vec2(cell * uCell) + vec2(uCell) * 0.5 + uOrigin;
      float mask = 1.0;
      if (uEdge > 0.0) {
        vec2 edge = min(center, uResolution - center) / uEdge;
        mask = smoother(edge.x) * smoother(edge.y);
      }
      if (uCenter > 0.0) {
        vec2 room = max(abs(center - uResolution * 0.5) - uResolution * vec2(0.3, 0.24), 0.0);
        float soft = min(uResolution.x, uResolution.y) * 0.24;
        mask *= 1.0 - uCenter * (1.0 - smoother(length(room) / soft));
      }
      float seed = hash(vec2(cell) + 17.0);
      float rest = state.g * uBaseOpacity * (0.8 + 0.2 * sin(uTime * (0.5 + 1.2 * seed) + seed * 40.0));
      if (uFlow > 0.0) {
        vec2 p = center / uFlowScale;
        float n = 0.65 * noise(p + vec2(uTime * 0.05, uTime * 0.03)) + 0.35 * noise(p * 2.03 - vec2(uTime * 0.04, -uTime * 0.06));
        rest *= mix(1.0, 0.1 + 1.7 * smoothstep(0.25, 0.8, n), uFlow);
      }
      if (uPresence > 0.0) {
        float d = length(center - uPointer) / uRadius;
        float f = clamp(1.0 - d * d, 0.0, 1.0);
        rest = mix(rest, max(rest, uReveal * step(0.004, state.g)), f * f * uPresence);
      }
      float heat = state.b;
      rest = min(rest, 1.0) * (1.0 - heat);
      vec3 tint = uColors[int(state.a * 255.0 + 0.5)];
      float weight = coverage * mask;
      color = vec4((uBase * rest + tint * heat) * weight, (rest + heat) * weight);
    }
  }
  outColor = color + uBackground * (1.0 - color.a);
}`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const smoother = (value: number) => {
  const x = clamp(value, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

const compile = (gl: WebGL2RenderingContext, type: number, source: string) => {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  return null;
};

const link = (gl: WebGL2RenderingContext): Program | null => {
  const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return null;
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  gl.deleteShader(vertex);
  gl.deleteShader(fragment);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const uniforms: Record<string, WebGLUniformLocation | null> = {};
  const count = gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < count; i++) {
    const info = gl.getActiveUniform(program, i);
    if (!info) continue;
    const name = info.name.replace(/\[0\]$/, '');
    uniforms[name] = gl.getUniformLocation(program, name);
  }
  return { program, uniforms };
};

const LetterGlitch = ({
  glitchColors,
  baseColor,
  characters = DEFAULT_CHARACTERS,
  fontFamily = DEFAULT_FONT,
  fontSize = 14,
  spacing = 0.6,
  density = 0.9,
  baseOpacity = 0.16,
  glitchAmount = 0.5,
  speed = 1,
  smooth = true,
  interactive = true,
  cursorRadius = 140,
  clickEffect = 'tear',
  flow = 0.5,
  edgeFade = 0,
  centerFade = 0,
  intro = true,
  lightMode = false,
  backgroundColor,
  dpr,
  className = '',
  style,
  ...rest
}: LetterGlitchProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const customColors = Array.isArray(glitchColors) && glitchColors.length ? glitchColors : null;
  const settings: Settings = {
    colors: (customColors || (lightMode ? LIGHT_COLORS : DARK_COLORS)).slice(0, MAX_COLORS),
    baseColor: baseColor || (lightMode ? '#18181b' : '#ffffff'),
    characters: characters || DEFAULT_CHARACTERS,
    fontFamily: fontFamily || DEFAULT_FONT,
    fontSize: clamp(fontSize, 6, 96),
    spacing: clamp(spacing, 0, 2),
    density: clamp(density, 0, 1),
    baseOpacity: clamp(baseOpacity, 0, 1),
    glitchAmount: clamp(glitchAmount, 0, 1),
    speed: Math.max(0, speed),
    smooth,
    interactive,
    cursorRadius: Math.max(0, cursorRadius),
    clickEffect,
    flow: clamp(flow, 0, 1),
    edgeFade: clamp(edgeFade, 0, 0.5),
    centerFade: clamp(centerFade, 0, 1),
    intro,
    backgroundColor,
    dpr
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const gl = canvas?.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      depth: false,
      stencil: false
    });
    if (!container || !canvas || !gl) return undefined;

    const program = link(gl);
    if (!program) return undefined;
    const u = program.uniforms;
    const vao = gl.createVertexArray();
    const makeTexture = () => {
      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return texture;
    };
    const atlasTexture = makeTexture();
    const stateTexture = makeTexture();
    const maxSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    const atlas = document.createElement('canvas');
    const atlasContext = atlas.getContext('2d');
    const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    if (!atlasContext) return undefined;

    const colorCache = new Map<string, number[]>();
    const parse = (value: string): number[] => {
      const key = String(value);
      const cached = colorCache.get(key);
      if (cached) return cached;
      let rgb = [1, 1, 1];
      if (probe) {
        probe.clearRect(0, 0, 1, 1);
        probe.fillStyle = '#ffffff';
        probe.fillStyle = key;
        probe.fillRect(0, 0, 1, 1);
        const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
        rgb = [r / 255, g / 255, b / 255];
      }
      colorCache.set(key, rgb);
      return rgb;
    };

    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const view = { width: 1, height: 1, ratio: 1 };
    const grid = { cols: 0, rows: 0, cellW: 0, cellH: 0, originX: 0, originY: 0, atlasColumns: 1 };
    const pointer = { x: 0, y: 0, sx: 0, sy: 0, inside: false, presence: 0, stir: 0, fresh: true };
    const walkers: Walker[] = [];
    const palette = new Float32Array(MAX_COLORS * 3);
    const loadedFonts = new Set<string>();
    let pool: number[] = [0];
    let typeKey = '';
    let paletteKey = '';
    let colorCount = 1;
    let count = 0;
    let data = new Uint8Array(0);
    let heat = new Float32Array(0);
    let peak = new Float32Array(0);
    let hold = new Float32Array(0);
    let fade = new Float32Array(0);
    let wait = new Float32Array(0);
    let delay = new Float32Array(0);
    let luck = new Float32Array(0);
    let level = new Float32Array(0);
    let born = new Float32Array(0);
    let slot = new Int32Array(0);
    let active = new Int32Array(0);
    let activeCount = 0;
    let introLeft = settingsRef.current.intro && !reduce;
    let clock = 0;
    let time = 0;
    let density = -1;
    let restCarry = 0;
    let glitchCarry = 0;
    let cursorCarry = 0;
    let dirty = true;
    let raf = 0;
    let last = 0;
    let visible = true;
    let alive = true;

    const randomGlyph = () => pool[(Math.random() * pool.length) | 0];
    const randomColor = () => (Math.random() * colorCount) | 0;

    const restValue = (i: number, appear = 1) =>
      luck[i] < settingsRef.current.density ? Math.round(level[i] * 255 * appear) : 0;

    const cellAt = (x: number, y: number) => {
      const c = Math.floor((x - grid.originX) / grid.cellW);
      const r = Math.floor((y - grid.originY) / grid.cellH);
      if (c < 0 || r < 0 || c >= grid.cols || r >= grid.rows) return -1;
      return r * grid.cols + c;
    };

    const ignite = (i: number, strength: number, holdTime: number, fadeTime: number, color: number, after = 0) => {
      if (slot[i] < 0) {
        slot[i] = activeCount;
        active[activeCount++] = i;
        heat[i] = 0;
        hold[i] = holdTime;
        peak[i] = strength;
        fade[i] = fadeTime;
        wait[i] = 0;
        delay[i] = after;
        data[i * 4 + 3] = color;
        return;
      }
      if (heat[i] < 0.15) data[i * 4 + 3] = color;
      peak[i] = hold[i] > 0 ? Math.max(peak[i], strength) : strength;
      hold[i] = Math.max(hold[i], holdTime);
      fade[i] = Math.max(fade[i], fadeTime);
      delay[i] = Math.min(delay[i], after);
    };

    const release = (k: number) => {
      const i = active[k];
      const moved = active[--activeCount];
      active[k] = moved;
      slot[moved] = k;
      slot[i] = -1;
      heat[i] = 0;
      data[i * 4 + 2] = 0;
    };

    const buildType = () => {
      const s = settingsRef.current;
      const size = s.fontSize * view.ratio;
      const font = `${size}px ${s.fontFamily}`;
      const chars = Array.from(s.characters);
      const unique = Array.from(new Set(chars)).slice(0, 256);
      atlasContext.font = font;
      let advance = 1;
      unique.forEach(char => {
        advance = Math.max(advance, atlasContext.measureText(char).width);
      });
      const metrics = atlasContext.measureText('M');
      const cellW = Math.max(2, Math.ceil(advance + size * s.spacing));
      const cellH = Math.max(2, Math.ceil(size * (0.95 + s.spacing)));
      const columns = Math.max(1, Math.min(unique.length, Math.floor(maxSize / cellW)));
      atlas.width = columns * cellW;
      atlas.height = Math.ceil(unique.length / columns) * cellH;
      atlasContext.font = font;
      atlasContext.textAlign = 'center';
      atlasContext.textBaseline = 'alphabetic';
      atlasContext.fillStyle = '#ffffff';
      const baseline = cellH / 2 + (metrics.actualBoundingBoxAscent - metrics.actualBoundingBoxDescent) / 2;
      unique.forEach((char, i) => {
        atlasContext.fillText(char, (i % columns) * cellW + cellW / 2, Math.floor(i / columns) * cellH + baseline);
      });
      gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
      const lookup = new Map(unique.map((char, i) => [char, i]));
      const nextPool = chars.map(char => lookup.get(char)).filter((index): index is number => index !== undefined);
      const charsChanged = nextPool.length !== pool.length || nextPool.some((index, i) => index !== pool[i]);
      pool = nextPool.length ? nextPool : [0];
      const resized = cellW !== grid.cellW || cellH !== grid.cellH;
      grid.cellW = cellW;
      grid.cellH = cellH;
      grid.atlasColumns = columns;
      if (!loadedFonts.has(font) && document.fonts?.load) {
        loadedFonts.add(font);
        document.fonts
          .load(font, s.characters)
          .then(() => {
            if (!alive) return;
            typeKey = '';
            wake();
          })
          .catch(() => {});
      }
      return { resized, charsChanged };
    };

    const birthTime = (c: number, r: number, cols: number, rows: number) => {
      const dx = (c + 0.5) / cols - 0.5;
      const dy = (r + 0.5) / rows - 0.5;
      const radial = Math.min(1, Math.hypot(dx, dy * 0.8) * 1.6);
      return INTRO_SECONDS * (0.3 * radial + 0.7 * Math.random() ** 1.3);
    };

    const buildGrid = () => {
      const cols = Math.ceil(canvas.width / grid.cellW) + 1;
      const rows = Math.ceil(canvas.height / grid.cellH) + 1;
      grid.originX = Math.floor((canvas.width - cols * grid.cellW) / 2);
      grid.originY = Math.floor((canvas.height - rows * grid.cellH) / 2);
      if (cols === grid.cols && rows === grid.rows) return;
      const n = cols * rows;
      const nextData = new Uint8Array(n * 4);
      const nextLuck = new Float32Array(n);
      const nextLevel = new Float32Array(n);
      const nextBorn = new Float32Array(n);
      const shiftC = Math.floor((grid.cols - cols) / 2);
      const shiftR = Math.floor((grid.rows - rows) / 2);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const oc = c + shiftC;
          const or = r + shiftR;
          if (oc >= 0 && or >= 0 && oc < grid.cols && or < grid.rows) {
            const j = or * grid.cols + oc;
            nextData[i * 4] = data[j * 4];
            nextData[i * 4 + 1] = data[j * 4 + 1];
            nextLuck[i] = luck[j];
            nextLevel[i] = level[j];
            nextBorn[i] = born[j];
          } else {
            nextData[i * 4] = randomGlyph();
            nextLuck[i] = Math.random();
            nextLevel[i] = 0.55 + 0.45 * Math.random();
            nextBorn[i] = introLeft ? birthTime(c, r, cols, rows) : -1;
          }
        }
      }
      grid.cols = cols;
      grid.rows = rows;
      count = n;
      data = nextData;
      luck = nextLuck;
      level = nextLevel;
      born = nextBorn;
      heat = new Float32Array(n);
      peak = new Float32Array(n);
      hold = new Float32Array(n);
      fade = new Float32Array(n);
      wait = new Float32Array(n);
      delay = new Float32Array(n);
      slot = new Int32Array(n).fill(-1);
      active = new Int32Array(n);
      activeCount = 0;
      walkers.length = 0;
      for (let i = 0; i < n; i++) data[i * 4 + 1] = born[i] >= 0 ? 0 : restValue(i);
      density = settingsRef.current.density;
      gl.bindTexture(gl.TEXTURE_2D, stateTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
      dirty = false;
    };

    const syncType = () => {
      const s = settingsRef.current;
      const key = `${s.fontSize * view.ratio}|${s.fontFamily}|${s.spacing}|${s.characters}`;
      if (key === typeKey) return;
      typeKey = key;
      const { resized, charsChanged } = buildType();
      if (resized || !grid.cols) buildGrid();
      if (charsChanged) {
        for (let i = 0; i < count; i++) data[i * 4] = randomGlyph();
        dirty = true;
      }
    };

    const syncPalette = () => {
      const s = settingsRef.current;
      const key = s.colors.join(',');
      if (key === paletteKey) return;
      paletteKey = key;
      colorCount = Math.max(1, s.colors.length);
      for (let i = 0; i < MAX_COLORS; i++) {
        const rgb = parse(s.colors[Math.min(i, colorCount - 1)] ?? '#ffffff');
        palette[i * 3] = rgb[0];
        palette[i * 3 + 1] = rgb[1];
        palette[i * 3 + 2] = rgb[2];
      }
      for (let i = 0; i < count; i++) {
        if (data[i * 4 + 3] >= colorCount) data[i * 4 + 3] = randomColor();
      }
      dirty = true;
    };

    const addWalker = (walker: WalkerInput) => {
      if (walkers.length < MAX_WALKERS) walkers.push({ carry: 0, after: 0, wiggle: 0, branch: 0, ...walker });
    };

    const spawnTear = (x: number, y: number) => {
      const center = cellAt(x, y);
      if (center < 0) return;
      const r0 = Math.floor(center / grid.cols);
      const width = grid.cols * grid.cellW;
      for (let dr = -2; dr <= 2; dr++) {
        const r = r0 + dr;
        if (r < 0 || r >= grid.rows) continue;
        const weight = 1 - Math.abs(dr) / 3;
        if (dr !== 0 && Math.random() > 0.3 + 0.6 * weight) continue;
        const color = randomColor();
        const rowY = grid.originY + (r + 0.5) * grid.cellH;
        const shift = (Math.random() - 0.5) * 6 * grid.cellW * (1 - weight);
        [0, Math.PI].forEach(angle => {
          const life = width * (0.12 + 0.5 * weight * (0.4 + 0.6 * Math.random()));
          addWalker({
            x: x + shift,
            y: rowY,
            angle,
            life,
            span: life,
            speed: (2200 + Math.random() * 1200) * view.ratio,
            after: Math.abs(dr) * 0.035 + Math.random() * 0.03,
            color
          });
        });
      }
    };

    const spawnRays = (x: number, y: number) => {
      const reach = Math.min(view.width, view.height) * view.ratio;
      const rays = 5 + ((Math.random() * 3) | 0);
      const turn = Math.random() * Math.PI * 2;
      for (let k = 0; k < rays; k++) {
        const life = reach * (0.25 + Math.random() * 0.3);
        addWalker({
          x,
          y,
          angle: turn + (k / rays) * Math.PI * 2 + (Math.random() - 0.5) * 0.4,
          life,
          span: life,
          speed: (700 + Math.random() * 400) * view.ratio,
          wiggle: 0.2,
          branch: 0.03,
          color: randomColor()
        });
      }
    };

    const spawnBurst = (x: number, y: number) => {
      const center = cellAt(x, y);
      if (center < 0) return;
      ignite(center, 1, 0.08, 0.8, randomColor());
      if (settingsRef.current.clickEffect === 'burst') spawnRays(x, y);
      else spawnTear(x, y);
    };

    const stepWalkers = (dt: number) => {
      for (let k = walkers.length - 1; k >= 0; k--) {
        const w = walkers[k];
        if (w.after > 0) {
          w.after -= dt;
          continue;
        }
        const step = Math.max(
          1,
          Math.abs(Math.cos(w.angle)) * grid.cellW + Math.abs(Math.sin(w.angle)) * grid.cellH * 0.6
        );
        w.carry += w.speed * dt;
        while (w.carry >= step && w.life > 0) {
          w.carry -= step;
          w.life -= step;
          w.angle += (Math.random() - 0.5) * w.wiggle;
          w.x += Math.cos(w.angle) * step;
          w.y += Math.sin(w.angle) * step;
          const i = cellAt(w.x, w.y);
          if (i < 0) {
            w.life = 0;
            break;
          }
          const left = w.life / w.span;
          ignite(i, 0.5 + 0.5 * left, 0.03 + Math.random() * 0.05, 0.5 + 0.5 * left, w.color);
          if (w.branch && Math.random() < w.branch) {
            const side = Math.random() < 0.5 ? -1 : 1;
            const life = w.life * (0.45 + Math.random() * 0.3);
            addWalker({
              x: w.x,
              y: w.y,
              angle: w.angle + side * (0.5 + Math.random() * 0.5),
              life,
              span: w.span,
              speed: w.speed,
              wiggle: w.wiggle,
              color: w.color
            });
          }
        }
        if (w.life <= 0) walkers.splice(k, 1);
      }
    };

    const ambient = (dt: number) => {
      const s = settingsRef.current;
      if (reduce || s.speed <= 0 || !count) return;
      restCarry += count * REST_RATE * s.speed * dt;
      let changes = Math.min(count, restCarry | 0);
      restCarry -= changes;
      while (changes-- > 0) {
        const i = (Math.random() * count) | 0;
        if (slot[i] < 0) {
          data[i * 4] = randomGlyph();
          dirty = true;
        }
      }
      const tempo = Math.max(s.speed, 0.2);
      glitchCarry += count * s.glitchAmount ** 1.6 * GLITCH_RATE * s.speed * dt;
      let events = Math.min(count, glitchCarry | 0);
      glitchCarry -= events;
      while (events-- > 0) {
        const i = (Math.random() * count) | 0;
        const color = randomColor();
        const strength = 0.45 + 0.55 * Math.random();
        const holdTime = (0.04 + Math.random() * 0.26) / tempo;
        const fadeTime = (0.45 + Math.random() * 0.6) / tempo;
        const roll = Math.random();
        if (roll < 0.24) {
          const c = i % grid.cols;
          const long = roll < 0.015;
          const length = Math.min(
            grid.cols - c,
            long ? 10 + ((Math.random() * 24) | 0) : 2 + ((Math.random() * 7) | 0)
          );
          const pace = (long ? 0.012 : 0.028) / tempo;
          for (let k = 0; k < length; k++) ignite(i + k, strength, holdTime, fadeTime, color, k * pace);
        } else {
          ignite(i, strength, holdTime, fadeTime, color);
        }
      }
    };

    const excite = (dt: number) => {
      const s = settingsRef.current;
      if (pointer.presence < 0.02 || reduce || !count) return;
      const radius = s.cursorRadius * view.ratio;
      if (radius < 1) return;
      const c0 = Math.max(0, Math.floor((pointer.sx - radius - grid.originX) / grid.cellW));
      const c1 = Math.min(grid.cols - 1, Math.floor((pointer.sx + radius - grid.originX) / grid.cellW));
      const r0 = Math.max(0, Math.floor((pointer.sy - radius - grid.originY) / grid.cellH));
      const r1 = Math.min(grid.rows - 1, Math.floor((pointer.sy + radius - grid.originY) / grid.cellH));
      const chance = pointer.presence * (3 + 9 * pointer.stir) * dt;
      for (let r = r0; r <= r1; r++) {
        const dy = (grid.originY + (r + 0.5) * grid.cellH - pointer.sy) / radius;
        for (let c = c0; c <= c1; c++) {
          const dx = (grid.originX + (c + 0.5) * grid.cellW - pointer.sx) / radius;
          const d = dx * dx + dy * dy;
          if (d >= 1) continue;
          const i = r * grid.cols + c;
          if (slot[i] < 0 && Math.random() < (1 - d) * (1 - d) * chance) {
            data[i * 4] = randomGlyph();
            dirty = true;
          }
        }
      }
      const cells = (Math.PI * radius * radius) / (grid.cellW * grid.cellH);
      cursorCarry += cells * pointer.presence * (0.15 + 4 * pointer.stir) * dt;
      let sparks = Math.min(512, cursorCarry | 0);
      cursorCarry -= sparks;
      while (sparks-- > 0) {
        const angle = Math.random() * Math.PI * 2;
        const distance = Math.sqrt(Math.random());
        const falloff = (1 - distance * distance) ** 2;
        if (Math.random() > falloff) continue;
        const i = cellAt(
          pointer.sx + Math.cos(angle) * distance * radius,
          pointer.sy + Math.sin(angle) * distance * radius
        );
        if (i < 0) continue;
        ignite(
          i,
          (0.3 + 0.7 * Math.random()) * (0.45 + 0.55 * pointer.stir),
          0.02 + Math.random() * 0.08,
          0.35 + Math.random() * 0.4,
          randomColor()
        );
      }
    };

    const settle = (dt: number) => {
      const s = settingsRef.current;
      const tempo = Math.max(s.speed, 0.5);
      const attack = 1 - Math.exp(-dt / 0.05);
      for (let k = 0; k < activeCount; ) {
        const i = active[k];
        if (delay[i] > 0) {
          delay[i] -= dt;
          k++;
          continue;
        }
        let h = heat[i];
        if (hold[i] > 0) {
          hold[i] -= dt;
          h = s.smooth ? h + (peak[i] - h) * attack : peak[i];
        } else {
          h = s.smooth ? h * Math.exp((-dt * 4) / Math.max(fade[i], 0.05)) : 0;
        }
        if (h < 0.012 && hold[i] <= 0) {
          release(k);
          dirty = true;
          continue;
        }
        heat[i] = h;
        wait[i] -= dt;
        if (wait[i] <= 0) {
          data[i * 4] = randomGlyph();
          wait[i] = ((0.045 + 0.45 * (1 - h) * (1 - h)) * (0.6 + 0.8 * Math.random())) / tempo;
        }
        data[i * 4 + 2] = Math.round(h * 255);
        dirty = true;
        k++;
      }
    };

    const reveal = (dt: number) => {
      if (!introLeft) return;
      const s = settingsRef.current;
      let pending = false;
      for (let i = 0; i < count; i++) {
        const t = born[i];
        if (t < 0) continue;
        const age = clock - t;
        if (age < 0) {
          pending = true;
          continue;
        }
        if (age < dt && Math.random() < (luck[i] < s.density ? 0.45 : 0.12)) {
          ignite(i, 0.4 + 0.5 * Math.random(), 0.02, 0.35 + Math.random() * 0.35, randomColor());
        }
        const appear = s.smooth ? smoother(age / 0.35) : 1;
        data[i * 4 + 1] = restValue(i, appear);
        if (appear >= 1) born[i] = -1;
        else pending = true;
      }
      dirty = true;
      if (!pending) introLeft = false;
    };

    const frame = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      const s = settingsRef.current;
      const dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
      last = now;
      clock += dt;
      if (!reduce) time += dt * s.speed;
      syncType();
      syncPalette();
      if (s.density !== density) {
        density = s.density;
        for (let i = 0; i < count; i++) if (born[i] < 0) data[i * 4 + 1] = restValue(i);
        dirty = true;
      }
      const goal = s.interactive && pointer.inside && !reduce ? 1 : 0;
      pointer.presence += (goal - pointer.presence) * (1 - Math.exp(-dt / 0.25));
      if (Math.abs(goal - pointer.presence) < 0.002) pointer.presence = goal;
      const px = pointer.sx;
      const py = pointer.sy;
      const follow = 1 - Math.exp(-dt / 0.07);
      pointer.sx += (pointer.x - pointer.sx) * follow;
      pointer.sy += (pointer.y - pointer.sy) * follow;
      const moved = Math.hypot(pointer.sx - px, pointer.sy - py) / view.ratio / dt;
      pointer.stir += (clamp(moved / 1400, 0, 1) - pointer.stir) * (1 - Math.exp(-dt / 0.12));
      if (pointer.stir < 0.001) pointer.stir = 0;
      reveal(dt);
      ambient(dt);
      excite(dt);
      stepWalkers(dt);
      settle(dt);

      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.disable(gl.BLEND);
      gl.useProgram(program.program);
      gl.bindVertexArray(vao);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, stateTexture);
      if (dirty) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, grid.cols, grid.rows, gl.RGBA, gl.UNSIGNED_BYTE, data);
        dirty = false;
      }
      gl.uniform1i(u.uState, 1);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, atlasTexture);
      gl.uniform1i(u.uAtlas, 0);
      gl.uniform2i(u.uCell, grid.cellW, grid.cellH);
      gl.uniform2i(u.uGrid, grid.cols, grid.rows);
      gl.uniform1i(u.uAtlasColumns, grid.atlasColumns);
      gl.uniform2f(u.uResolution, canvas.width, canvas.height);
      gl.uniform2f(u.uOrigin, grid.originX, grid.originY);
      gl.uniform3fv(u.uBase, parse(s.baseColor));
      gl.uniform1f(u.uBaseOpacity, s.baseOpacity);
      gl.uniform3fv(u.uColors, palette);
      gl.uniform1f(u.uEdge, s.edgeFade * Math.min(canvas.width, canvas.height));
      gl.uniform1f(u.uCenter, s.centerFade);
      gl.uniform2f(u.uPointer, pointer.sx, pointer.sy);
      gl.uniform1f(u.uRadius, Math.max(1, s.cursorRadius * view.ratio));
      gl.uniform1f(u.uPresence, pointer.presence);
      gl.uniform1f(u.uReveal, Math.min(1, s.baseOpacity * 3.5));
      gl.uniform1f(u.uTime, time);
      gl.uniform1f(u.uFlow, s.flow);
      gl.uniform1f(u.uFlowScale, Math.max(canvas.width, canvas.height) * 0.32);
      if (s.backgroundColor) {
        const [r, g, b] = parse(s.backgroundColor);
        gl.uniform4f(u.uBackground, r, g, b, 1);
      } else {
        gl.uniform4f(u.uBackground, 0, 0, 0, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      const busy =
        (!reduce && s.speed > 0) ||
        activeCount > 0 ||
        walkers.length > 0 ||
        introLeft ||
        (pointer.presence !== 0 && pointer.presence !== 1) ||
        pointer.stir > 0;
      if (busy) raf = requestAnimationFrame(frame);
      else last = 0;
    };

    function wake() {
      if (!raf && visible && !document.hidden) raf = requestAnimationFrame(frame);
    }

    const resize = () => {
      const s = settingsRef.current;
      view.width = Math.max(1, container.clientWidth);
      view.height = Math.max(1, container.clientHeight);
      view.ratio = Math.min(s.dpr || window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.round(view.width * view.ratio));
      canvas.height = Math.max(1, Math.round(view.height * view.ratio));
      syncType();
      if (grid.cols) buildGrid();
      wake();
    };

    const locate = (event: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      pointer.inside = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height;
      pointer.x = x * view.ratio;
      pointer.y = y * view.ratio;
      if (pointer.fresh || pointer.presence < 0.02) {
        pointer.sx = pointer.x;
        pointer.sy = pointer.y;
        pointer.fresh = false;
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      locate(event);
      wake();
    };

    const onPointerDown = (event: PointerEvent) => {
      locate(event);
      const s = settingsRef.current;
      if (!pointer.inside || s.clickEffect === 'none' || reduce || !count) return;
      spawnBurst(pointer.x, pointer.y);
      wake();
    };

    const onPointerUp = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') pointer.inside = false;
    };

    const onPointerLeave = () => {
      pointer.inside = false;
      wake();
    };

    const onVisibility = () => {
      last = 0;
      wake();
    };

    const onFonts = () => {
      typeKey = '';
      wake();
    };

    const resizeObserver = new ResizeObserver(resize);
    resizeObserver.observe(container);
    const intersection = new IntersectionObserver(entries => {
      visible = entries.some(entry => entry.isIntersecting);
      if (visible) {
        last = 0;
        wake();
      }
    });
    intersection.observe(container);
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', onPointerDown, { passive: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    document.documentElement.addEventListener('pointerleave', onPointerLeave);
    document.addEventListener('visibilitychange', onVisibility);
    document.fonts?.addEventListener?.('loadingdone', onFonts);
    resize();
    wakeRef.current = wake;

    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      wakeRef.current = null;
      resizeObserver.disconnect();
      intersection.disconnect();
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      document.removeEventListener('visibilitychange', onVisibility);
      document.fonts?.removeEventListener?.('loadingdone', onFonts);
      gl.deleteTexture(atlasTexture);
      gl.deleteTexture(stateTexture);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program.program);
      // Bantico fix: no loseContext() — Next dev (StrictMode) re-mounts on the same canvas.
    };
  }, []);

  useEffect(() => {
    wakeRef.current?.();
  });

  return (
    <div
      ref={containerRef}
      className={`letter-glitch${className ? ` ${className}` : ''}`}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', ...style }}
      {...rest}
    >
      <canvas
        ref={canvasRef}
        className="letter-glitch-canvas"
        aria-hidden="true"
        style={{ position: 'absolute', inset: 0, display: 'block', width: '100%', height: '100%' }}
      />
    </div>
  );
};


/** One-line message preview: first ~44 chars, cut at a word, with an ellipsis. */
function sxShort(text: string, max = 44) {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?-]+$/, "")}…`;
}

const DP_HERO: Record<string, { label: string; title: string; text: string; action: string }> = {
  leadsFound: {
    label: "Prospect discovery is running",
    title: "Your prospect list is growing.",
    text: "Bantico finds matching prospects using your targeting and prepares the next outreach batch for approval.",
    action: "View prospects",
  },
  qualityControl: {
    label: "Prospect review is in progress",
    title: "Your prospect list is being prepared.",
    text: "Bantico organizes the prospect list and prepares it for review before outreach begins.",
    action: "View prospect list",
  },
  approval: {
    label: "Approval required",
    title: "Your next outreach batch is ready.",
    text: "Review the prospects and messages, then approve who Bantico can contact.",
    action: "Review prospects",
  },
  outreach: {
    label: "Outreach is running",
    title: "",
    text: "",
    action: "View prospects",
  },
};

/** Queue totals come from a server-side, workspace-authorized callable.
 * The LinkedInRequestQueue collection should never be opened up in Firestore rules.
 * When the callable is not deployed or cannot be reached, lead-document counts remain visible.
 */
function useLinkedInRequestQueueMetrics(organisationId: string, workspaceId: string) {
  const [metrics, setMetrics] = useState<{ sentCount: number; pendingCount: number; lastSuccessfulSentAtMs: number } | null>(null);

  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setMetrics(null);
      return;
    }
    let live = true;
    setMetrics(null);
    const getMetrics = httpsCallable<
      { organisationId: string; workspaceId: string },
      { sentCount?: number; pendingCount?: number; lastSuccessfulSentAtMs?: number }
    >(getFunctions(auth.app, "europe-west3"), "getLinkedInRequestQueueMetrics", { timeout: 15000 });
    const refresh = async () => {
      try {
        const { data } = await getMetrics({ organisationId, workspaceId });
        if (!live) return;
        setMetrics({
          sentCount: Math.max(0, Number(data.sentCount) || 0),
          pendingCount: Math.max(0, Number(data.pendingCount) || 0),
          lastSuccessfulSentAtMs: Math.max(0, Number(data.lastSuccessfulSentAtMs) || 0),
        });
      } catch {
        // Keep existing lead evidence; never reset a previously known good count on a transient error.
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 30_000);
    return () => { live = false; clearInterval(timer); };
  }, [organisationId, workspaceId]);

  return metrics;
}

/* ------------------------------------------------------------------------ */
/* Customer dashboard UI primitives (hero, stat cards, data lists, rings).   */
/* ------------------------------------------------------------------------ */

/*
 * The customer never has to reply: our team answers every conversation.
 * "Replying" = their message is the latest and our answer is on its way.
 * "Not interested" = they said no, so the conversation is closed and needs no answer.
 */
type SxStatus = "interested" | "waiting" | "handled" | "declined";

const SX_NOT_INTERESTED = /\b(not interested|no interest|no thanks|no thank you|not for us|not looking|not right now|not at the moment|not a fit|not the right fit|not a priority|not in the market|unsubscribe|please stop|remove me|we('| a)?re (good|all set|covered)|i'?m (good|all set|covered)|already have|we have (hr|someone|a team|an? )|(do ?n['o]?t|do not|don't) (have|need|see) (any |a )?(need|needs|use|requirement)|(do ?n['o]?t|do not|don't) need|no (current )?(need|needs|requirement)|(any|no) (internal )?[a-z ]{0,30}needs at the moment|pass on this|i'?ll pass)\b/i;

const SX_INTERESTED = /\b(interested|tell me more|let'?s (talk|chat|connect|schedule|set up)|sounds (good|great|interesting)|happy to (chat|talk|connect)|send (me )?(more|info|details)|how much|pricing|price|cost|demo|call|meeting|calendly|book|schedule|when are you free|what('| i)s your availability|would love to|yes please)\b/i;

/*
 * "Interested" only when the conversation was explicitly marked interested
 * (intent / qualified / meeting / booked). Keywords like "connect" or "call"
 * gave false positives, so a friendly reply without a clear yes stays "Replied".
 */
function sxStatusOf(row: CustomerReply): SxStatus {
  if (SX_NOT_INTERESTED.test(row.text)) return "declined";
  if (row.interested) return "interested";
  return row.answeredBy === "waiting" ? "waiting" : "handled";
}

const SX_STATUS_LABEL: Record<SxStatus, string> = {
  interested: "Interested",
  waiting: "Replying",
  handled: "Replied",
  declined: "Not interested",
};

function SxMark({ size = 16 }: { size?: number }) {
  return <Sparkles size={size} strokeWidth={1.75} aria-hidden="true" />;
}

function SxIconBars() {
  return <BarChart3 size={14} strokeWidth={2} aria-hidden="true" />;
}

function SxIconInfo() {
  return <Info size={15} strokeWidth={1.75} aria-hidden="true" />;
}

function SxIconSummary() {
  return <FileText size={18} strokeWidth={1.75} aria-hidden="true" />;
}

function SxIconLock() {
  return <Lock className="sx-lock" size={13} strokeWidth={2} aria-hidden="true" />;
}

function SxLogo({ platform, size = 14 }: { platform: "linkedin" | "reddit"; size?: number }) {
  return (
    <img
      className="sx-brand-logo"
      src={crLogo(platform === "linkedin" ? "linkedin.com" : "reddit.com")}
      alt=""
      width={size}
      height={size}
      style={{ width: size, height: size }}
      loading="lazy"
      decoding="async"
      aria-hidden="true"
    />
  );
}

function SxChevron() {
  return <ChevronRight size={18} strokeWidth={1.75} aria-hidden="true" />;
}

function SxHourglass() {
  return <Hourglass className="sx-hourglass" size={16} strokeWidth={1.75} aria-hidden="true" />;
}

const SX_NOTCH_COUNT = 27;

/** Notched score ring: 27 radial notches on a 252° arc, filled by percent. */
function SxNotchRing({
  percent,
  tone,
  className,
  children,
}: {
  percent: number;
  tone: "good" | "mid" | "low" | "none";
  className?: string;
  children?: React.ReactNode;
}) {
  const filled = tone === "none" ? 0 : Math.round((Math.max(0, Math.min(100, percent)) / 100) * SX_NOTCH_COUNT);
  const cx = 79;
  const cy = 66.5;
  return (
    <div className={`sx-ring ${className || ""}`}>
      <svg viewBox="23.14 10.64 111.72 111.72" aria-hidden="true">
        {Array.from({ length: SX_NOTCH_COUNT }, (_, i) => {
          const angle = -126 + (252 / (SX_NOTCH_COUNT - 1)) * i;
          return (
            <g key={i} transform={`rotate(${angle} ${cx} ${cy})`}>
              <rect
                x={cx - 2.4}
                y={cy - 55.5}
                width={4.8}
                height={12.5}
                rx={2.2}
                className={`sx-notch ${i < filled ? `sx-notch-on ${tone}` : "sx-notch-off"}`}
                style={{ animationDelay: `${i * 15}ms` }}
              />
            </g>
          );
        })}
      </svg>
      <div className="sx-ring-center">{children}</div>
    </div>
  );
}

function SxCoverageRing({ percent }: { percent: number }) {
  const c = 2 * Math.PI * 18;
  const p = Math.max(0, Math.min(100, percent));
  const tone = p >= 75 ? "good" : p >= 40 ? "mid" : "low";
  return (
    <span className={`sx-cov ${tone}`} aria-label={`${Math.round(p)}% complete`}>
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <circle cx="20" cy="20" r="18" fill="none" className="sx-cov-track" strokeWidth="2.5" />
        <circle
          cx="20"
          cy="20"
          r="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={c}
          strokeDashoffset={c * (1 - p / 100)}
          transform="rotate(-90 20 20)"
        />
      </svg>
      <span className="sx-cov-inner">
        <TrendingUp size={14} strokeWidth={2} aria-hidden="true" />
      </span>
    </span>
  );
}

/** Cumulative area chart (smoothed), with the latest value pinned top-right. */
function SxAreaChart({ values }: { values: number[] }) {
  const W = 312;
  const H = 128;
  const top = 24;
  const bottom = 124;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => ({
    x: values.length > 1 ? (i / (values.length - 1)) * W : W,
    y: bottom - (v / max) * (bottom - top),
  }));
  let line = pts.length ? `M${pts[0].x},${pts[0].y}` : "";
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    const c1x = p1.x + (p2.x - p0.x) / 6;
    const c1y = Math.min(bottom, Math.max(top, p1.y + (p2.y - p0.y) / 6));
    const c2x = p2.x - (p3.x - p1.x) / 6;
    const c2y = Math.min(bottom, Math.max(top, p2.y - (p3.y - p1.y) / 6));
    line += ` C${c1x},${c1y} ${c2x},${c2y} ${p2.x},${p2.y}`;
  }
  const area = pts.length ? `${line} L${W},${bottom} L0,${bottom} Z` : "";
  const last = pts[pts.length - 1] || { x: W, y: bottom };
  const lastValue = values[values.length - 1] || 0;
  return (
    <div className="sx-chart">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id="sxAreaFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#a290e5" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#a290e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        <line x1="0" x2={W} y1={last.y} y2={last.y} className="sx-chart-ref" vectorEffect="non-scaling-stroke" />
        <path d={area} fill="url(#sxAreaFill)" />
        <path d={line} fill="none" className="sx-chart-line" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="sx-chart-label" style={{ top: Math.max(0, last.y - 34) }}>{lastValue.toLocaleString("en-US")}</span>
      <span className="sx-chart-pulse" style={{ top: last.y - 8 }} aria-hidden="true" />
      <span className="sx-chart-dot" style={{ top: last.y - 6 }} aria-hidden="true" />
    </div>
  );
}

function sxPersonName(l: DpRecord) {
  return (
    dpText(l.displayName) ||
    [dpText(l.firstName), dpText(l.lastName)].filter(Boolean).join(" ") ||
    (dpText(l.redditUsername) ? `u/${dpText(l.redditUsername)}` : "") ||
    "LinkedIn member"
  );
}

function sxPersonAvatar(l: DpRecord) {
  return dpText(l.avatarUrl) || dpText(l.profilePictureUrl) || dpText(l.publicPictureUrl);
}

/* ---------------- Visitors-style line chart ---------------- */
type VzStage = "contacted" | "accepted" | "replied" | "interested";
type VzPeriod = "today" | "yesterday" | "week" | "month" | "year" | "7d" | "30d" | "6m" | "12m" | "all";
// Same stage colours as the Reports funnel.
const VZ_COLORS: Record<VzStage, string> = { contacted: "#7856FF", accepted: "#80E1D9", replied: "#FF7557", interested: "#F8BC3B" };
const VZ_LABEL: Record<VzStage | "discovered", string> = { discovered: "Discovered", contacted: "Contacted", accepted: "Accepted", replied: "Replied", interested: "Interested" };
const VZ_PERIOD_LABEL: Record<VzPeriod, string> = {
  today: "Today", yesterday: "Yesterday", week: "This week", month: "This month", year: "This year",
  "7d": "7 days", "30d": "30 days", "6m": "6 months", "12m": "12 months", all: "All time",
};
// Same groups as the Visitors period menu (separator between each group).
const VZ_PERIOD_GROUPS: VzPeriod[][] = [["today", "yesterday", "week", "month", "year"], ["7d", "30d", "6m", "12m"], ["all"]];

function VzLineChart({ dates, series, focus, hourly = false }: {
  hourly?: boolean;
  dates: number[];
  series: { stage: VzStage; label: string; color: string; values: number[] }[];
  focus: VzStage | null;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(320, el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const H = 380, TOP = 24, BOTTOM = 44, LEFT = 0, RIGHT = 64;
  const plotH = H - TOP - BOTTOM;
  const n = Math.max(1, dates.length);
  const x = (i: number) => LEFT + (n <= 1 ? 0 : (i * (width - LEFT - RIGHT)) / (n - 1));
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const y = (v: number) => TOP + plotH * (1 - v / (max * 1.15));
  // Smooth curve through the daily points (midpoint quadratic, like Visitors).
  const pathFor = (values: number[]) => {
    const pts = values.map((v, i) => ({ x: x(i), y: y(v) }));
    if (!pts.length) return "";
    let d = `M 0 ${pts[0].y} L ${pts[0].x} ${pts[0].y}`;
    for (let i = 1; i < pts.length; i++) {
      const p = pts[i - 1], c = pts[i];
      d += ` Q ${p.x} ${p.y} ${(p.x + c.x) / 2} ${(p.y + c.y) / 2}`;
    }
    const last = pts[pts.length - 1];
    return `${d} T ${last.x} ${last.y}`;
  };
  const endX = x(n - 1);
  const base = TOP + plotH;
  const fmt = (ms: number) => hourly
    ? new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })
    : new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  // Draw the highlighted line last so it sits on top.
  // One dot per day, thinned out so they stay ~44px apart; keep clear of the start label and the end pill.
  const dotStep = Math.max(1, Math.ceil((n - 1) / Math.max(1, Math.floor(endX / 44))));
  const axisDots: number[] = [];
  for (let i = dotStep; i < n - 1; i += dotStep) {
    if (x(i) > 100 && endX - x(i) > 44) axisDots.push(i);
  }
  const ordered = [...series].sort((a, b) => Number(a.stage === focus) - Number(b.stage === focus));

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const px = Math.max(0, Math.min(endX, e.clientX - rect.left));
    setHover(Math.round((px / Math.max(1, endX)) * (n - 1)));
  };

  return (
    <div ref={ref} className="vz-chart" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg width="100%" height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label="Daily outreach milestones">
        {ordered.map((s) => {
          const d = pathFor(s.values);
          const dim = focus && focus !== s.stage;
          const empty = !s.values.some((v) => v > 0);
          return (
            <g key={s.stage} style={{ opacity: dim ? 0.18 : empty ? 0.35 : 1, transition: "opacity 0.15s" }}>
              <path d={`${d} L ${endX} ${base} L 0 ${base} Z`} fill={s.color} opacity={focus === s.stage ? 0.08 : 0.035} />
              <path d={d} fill="none" stroke={s.color} strokeWidth={focus === s.stage ? 2.4 : 1.8} strokeLinecap="round" strokeLinejoin="round" />
            </g>
          );
        })}
        {/* "Now" guide at the right edge, like Visitors */}
        <line x1={endX} x2={endX} y1={0} y2={base + 6} stroke="#e8e8e8" strokeWidth="1.5" />
        {hover != null ? <line x1={x(hover)} x2={x(hover)} y1={0} y2={base + 6} stroke="#181925" strokeOpacity="0.25" strokeWidth="1.5" strokeDasharray="4 4" /> : null}
        {hover != null ? series.map((s) => (
          <circle key={s.stage} cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="3.5" fill={s.color} stroke="#fff" strokeWidth="2" opacity={focus && focus !== s.stage ? 0.2 : 1} />
        )) : null}
        <text x={40} y={base + 30} fill="#999" fontSize="12">{fmt(dates[0])}</text>
        {/* Day dots along the bottom axis, like Visitors */}
        {axisDots.map((i) => (
          <circle key={i} cx={x(i)} cy={base + 26} r="2.5" fill={hover === i ? "#999" : "#e0e0e0"} />
        ))}
      </svg>
      <span className="vz-axisPill" style={{ left: endX, top: base + 16 }}>{fmt(dates[n - 1])}</span>
      {hover != null ? (
        <div className="vz-tip" style={{ left: Math.max(12, Math.min(width - 220, x(hover) + 14)) }} role="tooltip">
          <strong>{hourly ? `${new Date(dates[hover]).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })} · ${fmt(dates[hover])}` : new Date(dates[hover]).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</strong>
          {series.map((s) => (
            <div key={s.stage} style={{ opacity: focus && focus !== s.stage ? 0.4 : 1 }}>
              <span className="vz-statDot" style={{ background: s.color }} />{s.label}<b>{(s.values[hover] ?? 0).toLocaleString("en-US")}</b>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* Where an agent sends from: LinkedIn, email, Reddit (Brandfetch logos, same as the inbox). */
const VZ_CHANNEL_DOMAINS: [RegExp, string, string][] = [
  [/linkedin/, "linkedin.com", "LinkedIn"],
  [/gmail|google/, "gmail.com", "Gmail"],
  [/outlook|microsoft|office/, "outlook.com", "Outlook"],
  [/email|mail|smtp/, "gmail.com", "Email"],
  [/reddit/, "reddit.com", "Reddit"],
];
function VzChannelLogos({ sources }: { sources: string[] }) {
  const seen = new Set<string>();
  const logos = sources.flatMap((src) => {
    const hit = VZ_CHANNEL_DOMAINS.find(([re]) => re.test(src));
    if (!hit || seen.has(hit[1])) return [];
    seen.add(hit[1]);
    return [{ domain: hit[1], label: hit[2] }];
  });
  if (!logos.length) return <span className="vz-channels is-empty" aria-hidden="true" />;
  return (
    <span className="vz-channels" title={logos.map((l) => l.label).join(", ")}>
      {logos.slice(0, 2).map((l) => (
        <img key={l.domain} src={crLogo(l.domain)} alt={l.label} width={18} height={18} loading="lazy" />
      ))}
    </span>
  );
}

/* Visitors-style reporting card: title, text tabs, rows with a bar sized to the value. */
type VzRow = {
  label: string;
  value: number;
  display?: string;
  color?: string;
  hint?: string;
  href?: string;
  icon?: { flag?: string; logo?: string; letter?: string; company?: string };
};

// A report is ready once this many people from that ICP have been contacted.
const VZ_REPORT_MIN_CONTACTED = 30;

/* Market tests: every test runs 60 days; a slice needs this many people before we show a rate. */
const MT_TEST_DAYS = 60;
const MT_MIN_SLICE = 10;
type MtVerdict = "winning" | "promising" | "weak" | "wrong" | "early";
const MT_VERDICT: Record<MtVerdict, { label: string; rank: number; tone: string }> = {
  winning: { label: "Working", rank: 0, tone: "is-win" },
  promising: { label: "Promising", rank: 1, tone: "is-promising" },
  weak: { label: "Not landing", rank: 2, tone: "is-weak" },
  wrong: { label: "Wrong channel", rank: 3, tone: "is-weak" },
  early: { label: "Too early", rank: 4, tone: "is-early" },
};

/*
 * Verdict rules (SAME rules in audiences/page.tsx).
 * Acceptance is the fast LinkedIn signal (judge after ~100 invites and 7 days).
 * Replies are the slow signal (they arrive 2-4 weeks after the request).
 */
const MT_MIN_INVITES = 100;
const MT_MIN_AGE_DAYS = 7;
const MT_REPLY_WINDOW_DAYS = 28;
const MT_ACCEPT_WRONG_CHANNEL = 0.03;
const MT_ACCEPT_NOT_LANDING = 0.15;
const MT_ACCEPT_HEALTHY = 0.25;
function mtVerdictOf(r: {
  contacted: number; accepted: number; replied: number; interested: number;
  firstSentAt: number; linkedin: boolean;
}): MtVerdict {
  const { contacted, accepted, replied, interested, firstSentAt, linkedin } = r;
  const ageDays = firstSentAt ? (Date.now() - firstSentAt) / (24 * 60 * 60 * 1000) : 0;
  const replyRate = contacted ? replied / contacted : 0;
  // Replies coming in always win over the early-signal rules.
  if (replied >= 3 && replyRate >= 0.05) return "winning";
  if (interested >= 1) return "promising";
  if (contacted < MT_MIN_INVITES || ageDays < MT_MIN_AGE_DAYS) return "early";
  if (linkedin) {
    const acceptRate = accepted / contacted;
    if (acceptRate < MT_ACCEPT_WRONG_CHANNEL) return "wrong";
    if (acceptRate < MT_ACCEPT_NOT_LANDING) return "weak";
    // People connect but nobody answers after the reply window: the message is the problem.
    if (ageDays >= MT_REPLY_WINDOW_DAYS && replied === 0) return "weak";
    return acceptRate >= MT_ACCEPT_HEALTHY ? "promising" : "early";
  }
  // Email has no acceptance step: judge on replies after two weeks.
  if (ageDays >= 14 && replied === 0) return "weak";
  return replyRate >= 0.02 ? "promising" : "early";
}

const vzDomain = (value: string) => {
  const v = value.trim().toLowerCase();
  if (!v || /linkedin\.com/.test(v)) return "";
  try {
    return new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};

const VZ_US_STATES = new Set(["alabama","alaska","arizona","arkansas","california","colorado","connecticut","delaware","florida","georgia","hawaii","idaho","illinois","indiana","iowa","kansas","kentucky","louisiana","maine","maryland","massachusetts","michigan","minnesota","mississippi","missouri","montana","nebraska","nevada","new hampshire","new jersey","new mexico","new york","north carolina","north dakota","ohio","oklahoma","oregon","pennsylvania","rhode island","south carolina","south dakota","tennessee","texas","utah","vermont","virginia","washington","west virginia","wisconsin","wyoming","district of columbia","washington dc","washington d.c."]);
const VZ_CA_PROVINCES = new Set(["ontario","quebec","british columbia","alberta","manitoba","saskatchewan","nova scotia","new brunswick","newfoundland and labrador","prince edward island"]);
const VZ_MORE_COUNTRIES: Record<string, string> = {
  "south africa": "za", "new zealand": "nz", israel: "il", "united arab emirates": "ae", uae: "ae", nigeria: "ng", kenya: "ke", ghana: "gh",
  argentina: "ar", colombia: "co", chile: "cl", peru: "pe", "south korea": "kr", korea: "kr", taiwan: "tw", "hong kong": "hk",
  indonesia: "id", philippines: "ph", vietnam: "vn", thailand: "th", malaysia: "my", pakistan: "pk", bangladesh: "bd", egypt: "eg",
  turkey: "tr", "türkiye": "tr", turkiye: "tr", greece: "gr", czechia: "cz", "czech republic": "cz", romania: "ro", hungary: "hu",
  ukraine: "ua", estonia: "ee", latvia: "lv", lithuania: "lt", luxembourg: "lu", iceland: "is", croatia: "hr", serbia: "rs",
  bulgaria: "bg", slovakia: "sk", slovenia: "si", "saudi arabia": "sa", qatar: "qa", morocco: "ma", cyprus: "cy", malta: "mt",
  scotland: "gb", wales: "gb", "northern ireland": "gb", "england, united kingdom": "gb",
};
const VZ_US_METROS = /\b(bay area|new york city|greater (boston|chicago|seattle|houston|philadelphia|atlanta|denver|austin|miami|los angeles|san diego|dallas)|silicon valley)\b/i;
const vzRegionName = (code: string) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "region" }).of(code.toUpperCase()) || code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
};

/* "Austin, Texas, United States" → { code: "us", name: "United States" }. */
function vzCountry(location: string): { code: string; name: string } {
  const parts = location.split(",").map((p) => p.trim().toLowerCase()).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i].replace(/^greater\s+|\s+(metropolitan|metro)?\s*area$/g, "").trim();
    const code =
      countryCodeForFlag(p) || VZ_MORE_COUNTRIES[p] ||
      (VZ_US_STATES.has(p) ? "us" : VZ_CA_PROVINCES.has(p) ? "ca" : /^london$/.test(p) ? "gb" : "");
    if (code && code.length === 2) return { code, name: vzRegionName(code) };
  }
  if (VZ_US_METROS.test(location)) return { code: "us", name: "United States" };
  return { code: "", name: "" };
}

/*
 * Group job titles so "Founder & CEO", "Co-founder and CEO" and "Chief Executive Officer"
 * count as one role. Order matters: founders/CEOs first, then other C-level, then
 * department leads (Head / VP / Director), then the title itself, tidied up.
 */
const VZ_FUNCTIONS: [RegExp, string][] = [
  [/\b(sales|revenue|business development|bd|commercial|account)/, "Sales"],
  [/\b(marketing|growth|brand|demand gen|content)/, "Marketing"],
  [/\b(engineering|technology|tech|software|it|infrastructure|platform)\b/, "Engineering"],
  [/\b(product|design|ux)\b/, "Product"],
  [/\b(operations|ops|supply chain|logistics)\b/, "Operations"],
  [/\b(people|hr|human resources|talent|recruit)/, "People"],
  [/\b(finance|accounting|controller)\b/, "Finance"],
  [/\b(customer success|customer experience|support|cx)\b/, "Customer Success"],
  [/\b(partnership|alliances|channel)/, "Partnerships"],
];
const VZ_ROLE_GROUPS = new Set([
  "Founder / CEO", "CTO", "COO", "CFO", "CMO", "CRO / Chief Sales", "CPO", "Owner", "Managing Director",
  "Investor", "President", "Partner", "Head / Director", "Board / Advisor",
]);
function vzRoleGroup(rawTitle: string) {
  const t = rawTitle.toLowerCase().replace(/[-–—]/g, " ").replace(/\s+/g, " ").trim();
  if (!t) return "";
  // Includes common non-English titles (Chinese, Japanese, German, French, Spanish, Portuguese).
  if (/\b(co ?founder|founder|founding|ceo|chief executive|gründer|mitgründer|fondateur|cofondateur|pdg|fundador|cofundador)\b/.test(t) ||
    /首席执行官|执行长|创始人|联合创始人|創辦人|創業者|代表取締役|社長|대표이사/.test(t)) return "Founder / CEO";
  if (/\b(cto|chief technology|chief technical)\b/.test(t)) return "CTO";
  if (/\b(coo|chief operating)\b/.test(t)) return "COO";
  if (/\b(cfo|chief financial)\b/.test(t)) return "CFO";
  if (/\b(cmo|chief marketing|chief growth)\b/.test(t)) return "CMO";
  if (/\b(cro|chief revenue|chief sales|chief commercial)\b/.test(t)) return "CRO / Chief Sales";
  if (/\b(cpo|chief product)\b/.test(t)) return "CPO";
  if (/\b(owner|proprietor)\b/.test(t)) return "Owner";
  if (/\b(managing director|geschäftsführer|general manager|directeur général|director general)\b/.test(t) || /总经理|總經理/.test(t)) return "Managing Director";
  if (/\b(investor|angel|lp|limited partner|venture|vc)\b/.test(t)) return "Investor";
  if ((/\bpresident\b/.test(t) && !/\bvice\b/.test(t)) || /总裁|總裁/.test(t)) return "President";
  if (/\bpartner\b/.test(t) && !/partnership/.test(t)) return "Partner";
  if (/\b(head|vp|vice president|director|lead|chief)\b/.test(t)) {
    const fn = VZ_FUNCTIONS.find(([re]) => re.test(t));
    return fn ? `Head of ${fn[1]}` : "Head / Director";
  }
  if (/\bmanager\b/.test(t)) {
    const fn = VZ_FUNCTIONS.find(([re]) => re.test(t));
    return fn ? `${fn[1]} Manager` : "Manager";
  }
  if (/\b(board|chair|chairman|chairwoman|advisor|adviser)\b/.test(t)) return "Board / Advisor";
  // Anything else: the title itself, in one consistent casing.
  const tidy = t.replace(/\b([a-z])/g, (m) => m.toUpperCase());
  return tidy.length > 40 ? `${tidy.slice(0, 37)}…` : tidy;
}

/* First part of a LinkedIn location, without "Greater … Area". */
function vzCity(location: string) {
  const first = location.split(",")[0]?.trim() || "";
  const city = first.replace(/^greater\s+/i, "").replace(/\s+(metropolitan|metro)?\s*area$/i, "").trim();
  return city && !vzCountry(city).code ? city : "";
}

/*
 * Leads only have a company name, so we ask Brandfetch's Brand Search API for the domain
 * (same client id as the logo CDN). Only an exact name match counts, so small companies
 * never get a bigger brand's logo. Results are cached in memory and in localStorage.
 */
const VZ_BF_CACHE_KEY = "bantico:brandfetch-domains:v1";
const vzBfMemory = new Map<string, Promise<string>>();
const vzNormName = (v: string) =>
  v.toLowerCase().replace(/[,.]|\b(inc|llc|ltd|gmbh|ag|corp|co|company|limited|sas|bv|plc)\b/g, "").replace(/\s+/g, " ").trim();
function vzReadBfCache(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(VZ_BF_CACHE_KEY) || "{}") as Record<string, string>; } catch { return {}; }
}
function vzLookupCompanyDomain(company: string): Promise<string> {
  const key = vzNormName(company);
  if (!key) return Promise.resolve("");
  const cached = vzReadBfCache()[key];
  if (cached !== undefined) return Promise.resolve(cached);
  const pending = vzBfMemory.get(key);
  if (pending) return pending;
  const request = fetch(`https://api.brandfetch.io/v2/search/${encodeURIComponent(company)}?c=${CR_BRANDFETCH_KEY}`)
    .then((res) => (res.ok ? res.json() : []))
    .then((results: { name?: string; domain?: string }[]) => {
      const hit = (Array.isArray(results) ? results : []).find((r) => r.domain && vzNormName(r.name || "") === key);
      const domain = hit?.domain || "";
      try { localStorage.setItem(VZ_BF_CACHE_KEY, JSON.stringify({ ...vzReadBfCache(), [key]: domain })); } catch { /* storage off */ }
      return domain;
    })
    .catch(() => "");
  vzBfMemory.set(key, request);
  return request;
}

function VzRowIcon({ icon }: { icon?: VzRow["icon"] }) {
  const [broken, setBroken] = useState(false);
  const [foundDomain, setFoundDomain] = useState("");
  const company = icon && !icon.logo ? icon.company || "" : "";
  useEffect(() => {
    if (!company) return;
    let alive = true;
    void vzLookupCompanyDomain(company).then((d) => { if (alive) setFoundDomain(d); });
    return () => { alive = false; };
  }, [company]);
  if (!icon) return null;
  if (icon.flag) return <CircleFlag countryCode={icon.flag} height={16} width={16} className="vz-rowIcon" />;
  const logo = icon.logo || (foundDomain ? crLogo(foundDomain) : "");
  if (logo && !broken) {
    return <img src={logo} alt="" width={16} height={16} className="vz-rowIcon vz-logo" loading="lazy" onError={() => setBroken(true)} />;
  }
  const letter = (icon.letter || "").trim().charAt(0).toUpperCase();
  return letter ? <span className="vz-rowIcon vz-letter">{letter}</span> : null;
}

// Extra Mixpanel series colours for table swatches (cycled per row).
const MX_SWATCHES = ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B", "#B2596E", "#72BEF4", "#FFB27A", "#0D7EA0", "#3BA974", "#FEBBB2"];

/**
 * Reply signals are based only on *inbound* message content per person.
 * Do not count generic acknowledgements as buying interest, or infer why
 * someone said no. If their intent is unclear, show short real examples rather
 * than inventing percentages or claiming AI has analyzed the conversation.
 */
type SxReplySignalResult = {
  total: number;
  supportive: number;
  friction: number;
  unclassified: number;
  positiveTopics: Array<{ label: string; count: number }>;
  frictionTopics: Array<{ label: string; count: number }>;
  neutralSamples: string[];
};

type SxSignalMatch = { kind: "positive" | "negative"; labels: string[] };

function sxReplySignalForMessage(raw: string): SxSignalMatch | null {
  const message = raw.toLowerCase().replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim();
  if (!message || message === "[object object]") return null;
  const negative: string[] = [];
  const positive: string[] = [];
  // Explicit objections must beat words like "pricing" or "interested".
  if (/\b(too expensive|price (?:is|seems|looks) too high|out of (?:our|my) budget|outside (?:our|the) budget|can(?:'t|not) afford|costs? too much|zu teuer|kein budget)\b/i.test(message)) negative.push("Pricing objection");
  if (/\b(not (?:relevant|a fit|the right fit|for us|something we need)|doesn'?t (?:fit|apply)|not our (?:industry|business)|we (?:don'?t|do not) (?:carry|stock|sell|work with)|wrong (?:person|company)|nicht relevant|passt nicht)\b/i.test(message)) negative.push("Audience / product fit");
  if (/\b(not (?:right now|at the moment|a priority|this quarter)|maybe (?:later|next year)|bad timing|next (?:quarter|year)|check back (?:next|in|after)|reach out (?:next|in|after)|contact (?:me|us) (?:later|next)|kein bedarf|gerade nicht|später vielleicht)\b/i.test(message)) negative.push("Timing / priority");
  if (/\b(we (?:already have|use) (?:a|our|another) (?:vendor|provider|partner|solution|agency)|already (?:covered|sorted|have a supplier)|happy with (?:our|my) (?:current|existing)|switch(?:ing)? (?:is )?not (?:a priority|possible)|wir haben bereits (?:einen|eine))\b/i.test(message)) negative.push("Existing solution");
  if (/\b(what (?:exactly|do you mean)|(?:i|we) (?:don'?t|do not) understand|not clear (?:what|how|why)|unclear (?:what|how)|confus(?:ed|ing)|who (?:are you|is this)|was genau (?:ist|meinen))\b/i.test(message)) negative.push("Offer needs clarification");
  if (SX_NOT_INTERESTED.test(message) || /\b(no,? (?:thank you|thanks)|no interest|not interested|please (?:stop|remove)|do not contact|unsubscribe|take me off|don't message me|not buying|kein interesse|nein danke|bitte nicht mehr)\b/i.test(message)) {
    if (!negative.length) negative.push("Offer declined");
  }
  if (negative.length) return { kind: "negative", labels: negative };

  if (/\b(pric(?:e|ing|es)|price list|quote|quotation|cost per|wholesale|retail price|margin|minimum order|moq|budget|how much|what(?:'s| is) (?:the|your) (?:price|cost)|preisliste|was kostet|angebot schicken)\b/i.test(message) &&
      /[?]|\b(how|what|can|could|would|send|provide|please|need|interested|quote|prices|pricing|costs?|wholesale|margin|list|price|was|wie|bitte)\b/i.test(message)) positive.push("Asked about pricing / terms");
  if (/\b(send (?:me|us) (?:the |some |more )?(?:details|information|info|catalog(?:ue)?|brochure|deck|presentation|product|website|link)|share (?:the |your |some )?(?:details|information|info|catalog(?:ue)?|brochure|deck)|more (?:info|details|information)|tell me more|what (?:does|do|is|are) (?:it|you|this|the product)|how (?:does|would|can) (?:it|this|that|you) work|how can you help|product (?:sheet|specifications)|can you explain|send(?:en)? (?:sie|mir) (?:infos|information)|mehr infos)\b/i.test(message)) positive.push("Asked for details");
  if (/\b(book|schedule|arrange|set up) (?:a |the )?(?:call|meeting|demo)|let'?s (?:talk|chat|meet|schedule|connect)|happy to (?:talk|chat|meet|schedule)|when are you (?:free|available)|(?:my|our) calend(?:ar|ly)|(?:call|meeting) (?:next|tomorrow|today)|lass uns (?:sprechen|telefonieren)\b/i.test(message)) positive.push("Call / meeting interest");
  if (/\b(sample(?:s| pack)?|try (?:it|them|the product)|trial|pilot|test the product|test (?:it|this|your product)|prob(?:e|ieren)|muster)\b/i.test(message) && !/\b(no|not|never|don'?t|without)\b.{0,20}\b(sample|trial|pilot|test)\b/i.test(message)) positive.push("Trial / samples interest");
  if (/\b(forward(?:ed|ing)? (?:this|it) to (?:our|the|my) (?:buyer|team|purchasing|colleague|partner)|introduce you to|i'?ll connect you with|loop in (?:our|my)|speak to (?:our|the) buyer|cc(?:ing)? (?:our|my) (?:buyer|colleague))\b/i.test(message)) positive.push("Decision-maker referral");
  if (/\b(?:(i(?:'m| am)|we(?:'re| are)) (?:very )?interested|yes(?:,? please|,? let'?s|,? send)|sounds (?:good|great|interesting|promising)|would love (?:to|more)|i'?d love (?:to|more)|open to (?:a|discussing|trying)|happy to (?:learn|hear)|i'?m in|let'?s do it|we(?:'d| would) like to (?:explore|try)|ich bin interessiert|klingt interessant)\b/i.test(message)) positive.push("Expressed interest");
  // A substantive follow-up question is engagement, not proof of purchase intent.
  // Polite greetings and acknowledgements remain unclassified.
  if (!positive.length && /[?]/.test(message) &&
      /\b(how|what|where|when|which|who|can you|could you|do you|would you|is there|are there|is it|does it|would it|can we|could we|wie|was|wann|welche|können sie)\b/i.test(message) &&
      !/\b(who are you|why are you messaging|why (did|are) you|stop contacting|where did you get)\b/i.test(message)) {
    positive.push("Asked a follow-up question");
  }
  return positive.length ? { kind: "positive", labels: positive } : null;
}

function sxAnalyzeReplySignals(replies: CustomerReply[]): SxReplySignalResult {
  const positives = new Map<string, number>();
  const objections = new Map<string, number>();
  const neutralSamples: string[] = [];
  let supportive = 0;
  let friction = 0;
  let unclassified = 0;
  const increment = (map: Map<string, number>, label: string) =>
    map.set(label, (map.get(label) || 0) + 1);

  for (const reply of replies) {
    // newest first; the latest explicit signal wins over an older one
    const messages = (reply.inboundTexts?.length ? reply.inboundTexts : [reply.text])
      .map((value) => String(value || "").trim())
      .filter((value) => Boolean(value) && value !== "[object Object]");
    let chosen: SxSignalMatch | null = null;
    for (const message of messages) {
      chosen = sxReplySignalForMessage(message);
      if (chosen) break;
    }
    if (!chosen && reply.interested) chosen = { kind: "positive", labels: ["Marked interested"] };
    if (chosen?.kind === "negative") {
      friction += 1;
      chosen.labels.forEach((label) => increment(objections, label));
    } else if (chosen?.kind === "positive") {
      supportive += 1;
      chosen.labels.forEach((label) => increment(positives, label));
    } else {
      unclassified += 1;
      const sample = messages[0]?.replace(/\s+/g, " ").slice(0, 85).trim();
      if (sample && neutralSamples.length < 2) neutralSamples.push(sample);
    }
  }
  const top = (map: Map<string, number>) => [...map.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3).map(([label, count]) => ({ label, count }));
  return { total: replies.length, supportive, friction, unclassified,
    positiveTopics: top(positives), frictionTopics: top(objections), neutralSamples };
}

/** The same two-sided gray/pink comparison shape as the supplied reference. */
function SxReplySignalsPanel({ signals, loading }: { signals: SxReplySignalResult; loading: boolean }) {
  const { total, supportive, friction, unclassified } = signals;
  const replyTip = useVzCardTooltip();
  const classified = supportive + friction;
  // Do not hide existing data until 5 replies / 3 keyword matches: 1 real
  // reply is still one real reply. Unclear replies remain unclassified.
  const ready = !loading && total > 0;
  const positivePct = ready ? Math.round((supportive / total) * 100) : null;
  const frictionPct = ready ? Math.round((friction / total) * 100) : null;
  // Pink is the proportion of *all* replies with possible friction. The
  // remaining replies stay gray; unknown messages are never treated as wins.
  const leftShare = total > 0 ? (1 - friction / total) * 100 : 100;
  const summary = loading
    ? "Loading reply evidence…"
    : !total
      ? "No reply messages yet. This chart updates when contacted people respond."
      : !classified
        ? signals.neutralSamples.length
          ? `No clear buying intent or objections yet. Recent replies: ${signals.neutralSamples.map((text) => `“${text}”`).join(" · ")}. These are real messages; review the conversation before changing the experiment.`
          : `${total} replied ${total === 1 ? "person" : "people"}, but their readable reply text is unavailable here. Review the synced messages before drawing conclusions.`
        : `From ${total} replied ${total === 1 ? "person" : "people"}: ${supportive} showed engagement${signals.positiveTopics[0] ? ` (${signals.positiveTopics[0].label.toLowerCase()})` : ""}, ${friction} raised possible friction${signals.frictionTopics[0] ? ` (${signals.frictionTopics[0].label.toLowerCase()})` : ""}${unclassified ? `, and ${unclassified} had no clear signal` : ""}. Keep the experiment running while collecting evidence.`;

  return (
    <div className="rs-panel" aria-label="Messaging reply signals">
      <div className="rs-heading">Messaging resonance <span className="rs-muted">· {loading ? "Loading replies" : `${total} replied ${total === 1 ? "person" : "people"}`}</span></div>
      <div className="rs-numbers">
        <div className="rs-stat"
          onMouseMove={(e) => replyTip.show(e, {
            title: "Engagement signals", metric: "Replied people", value: `${supportive} of ${total}`,
            accent: "#7856FF", detail: `${positivePct == null ? "–" : `${positivePct}%`} with identifiable engagement. ${unclassified} unclassified.`,
          })}
          onMouseLeave={replyTip.hide}>
          <span className="rs-statTitle">Engagement signals</span><strong>{positivePct == null ? "–" : `${positivePct}%`}</strong>
        </div>
        <div className="rs-stat rs-statRight"
          onMouseMove={(e) => replyTip.show(e, {
            title: "Possible friction", metric: "Replied people", value: `${friction} of ${total}`,
            accent: "#f39ad7", detail: `${frictionPct == null ? "–" : `${frictionPct}%`} with identifiable objections. ${unclassified} unclassified.`,
          })}
          onMouseLeave={replyTip.hide}>
          <span className="rs-statTitle">Possible friction</span><strong>{frictionPct == null ? "–" : `${frictionPct}%`}</strong>
        </div>
      </div>
      <p className="rs-summary">{summary}</p>
      <div className="rs-comparison"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const frictionArea = ready && friction > 0 && e.clientX >= rect.left + (rect.width * leftShare) / 100;
          replyTip.show(e, frictionArea
            ? { title: "Possible friction", metric: "Replied people", value: `${friction} of ${total}`, accent: "#f39ad7", detail: "Replies with an identifiable objection" }
            : { title: "Other replies", metric: "Replied people", value: `${total - friction} of ${total}`, accent: "#a3a3a8", detail: `${supportive} engagement · ${unclassified} not classified` });
        }}
        onMouseLeave={replyTip.hide}
        role="img" aria-label={ready
        ? `${supportive} of ${total} replies show engagement, ${friction} show friction, and ${unclassified} cannot yet be classified. Pink shows the friction share.`
        : "No reply evidence available for comparison yet."}>
        <div className="rs-bar">
          {ready && friction > 0 ? <div className="rs-barPink" style={{ left: `${leftShare}%` }} /> : null}
        </div>
        {ready && friction > 0 && friction < total ? <div className="rs-divider" style={{ left: `${leftShare}%` }} /> : null}
      </div>
      <div className="rs-columns">
        <div className="rs-column"
          onMouseMove={(e) => replyTip.show(e, {
            title: "What's landing", metric: "Engagement signals", value: `${supportive} replies`,
            accent: "#7856FF", detail: signals.positiveTopics.length
              ? signals.positiveTopics.map((item) => `${item.label}: ${item.count}`).join(" · ")
              : "No identifiable engagement in the available replies yet",
          })}
          onMouseLeave={replyTip.hide}>
          <div className="rs-columnHead">What's landing</div>
          {signals.positiveTopics.length ? signals.positiveTopics.map((item) =>
            <span className="rs-pill" key={item.label}>{item.label} · {item.count}</span>) :
            <span className="rs-muted">No clear signals yet</span>}
        </div>
        <div className="rs-column rs-columnRight"
          onMouseMove={(e) => replyTip.show(e, {
            title: "What's causing friction", metric: "Possible friction", value: `${friction} replies`,
            accent: "#f39ad7", detail: signals.frictionTopics.length
              ? signals.frictionTopics.map((item) => `${item.label}: ${item.count}`).join(" · ")
              : "No identifiable objections in the available replies yet",
          })}
          onMouseLeave={replyTip.hide}>
          <div className="rs-columnHead">What's causing friction</div>
          {signals.frictionTopics.length ? signals.frictionTopics.map((item) =>
            <span className="rs-pill" key={item.label}>{item.label} · {item.count}</span>) :
            <span className="rs-muted">No clear objections yet</span>}
        </div>
      </div>
      <VzCardTooltip tooltip={replyTip.tooltip} />
    </div>
  );
}

/** The same white floating Bantico tooltip used for dashboard chart hover. */
type VzCardTooltipInfo = {
  title: string;
  metric: string;
  value: string;
  accent: string;
  detail?: string;
};
type VzCardTooltipPoint = VzCardTooltipInfo & { x: number; y: number };

function useVzCardTooltip() {
  const [tooltip, setTooltip] = useState<VzCardTooltipPoint | null>(null);
  const show = (
    event: React.MouseEvent<HTMLElement> | React.FocusEvent<HTMLElement>,
    info: VzCardTooltipInfo,
  ) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const cursorX = "clientX" in event ? event.clientX : rect.left + rect.width / 2;
    const cursorY = "clientY" in event ? event.clientY : rect.top + rect.height / 2;
    // Fixed positioning means the tooltip floats beyond the cards' overflow:hidden
    // without changing any card, table, or chart geometry.
    const x = Math.max(8, Math.min(cursorX + 14, window.innerWidth - 244));
    const y = Math.max(8, Math.min(
      cursorY > 145 ? cursorY - (info.detail ? 130 : 110) : cursorY + 15,
      window.innerHeight - 138,
    ));
    setTooltip({ ...info, x, y });
  };
  const hide = () => setTooltip(null);
  return { tooltip, show, hide };
}

function VzCardTooltip({ tooltip }: { tooltip: VzCardTooltipPoint | null }) {
  if (!tooltip || typeof document === "undefined") return null;
  return createPortal(
    <div className="vz-cardHoverTip" role="tooltip" style={{ left: tooltip.x, top: tooltip.y }}>
      <span className="vz-cardHoverAccent" style={{ background: tooltip.accent }} aria-hidden="true" />
      <span className="vz-cardHoverContent">
        <strong>{tooltip.title}</strong>
        <span className="vz-cardHoverMetric">{tooltip.metric}</span>
        <span className="vz-cardHoverValue"><b>{tooltip.value}</b></span>
        {tooltip.detail ? <span className="vz-cardHoverDetail">{tooltip.detail}</span> : null}
      </span>
    </div>,
    document.body,
  );
}

type VzTab = { key: string; label: string; rows: VzRow[]; column?: string; valueLabel?: string; hintLabel?: string; content?: React.ReactNode };

/* Clean data table in the style of Mixpanel's breakdown table: swatch, name, numbers. */
function VzReportCard({ title, tabs, empty, note, seeAllHref }: {
  seeAllHref?: string;
  title: string;
  tabs: VzTab[];
  empty: string;
  note?: string;
}) {
  const [active, setActive] = useState(tabs[0]?.key);
  const rowTip = useVzCardTooltip();
  const tab = tabs.find((t) => t.key === active) || tabs[0];
  const rows = tab?.rows || [];
  const hasHint = rows.some((r) => r.hint);
  return (
    <section className="mx-tCard mx-board">
      <header className="mx-cHead">
        <h3 className="mx-cTitle">{title}</h3>
        {seeAllHref ? <Link href={seeAllHref} className="mx-cLink">See all<ChevronRight size={14} aria-hidden="true" /></Link> : null}
      </header>
      {tabs.length > 1 ? (
        <div className="mx-tTabs mx-cTabs" role="tablist">
          {tabs.map((t) => (
            <button key={t.key} type="button" role="tab" aria-selected={t.key === tab?.key} className="mx-tTab" onClick={() => setActive(t.key)}>
              {t.label}
            </button>
          ))}
        </div>
      ) : null}
      {tab?.content ? (
        tab.content
      ) : rows.length === 0 ? (
        <p className="mx-tEmpty">{empty}</p>
      ) : (
        <div className="mx-table" role="table">
          <div className={`mx-tr mx-th ${hasHint ? "" : "no-hint"}`} role="row">
            <span role="columnheader">{tab?.column || tab?.label}</span>
            {hasHint ? <span role="columnheader" className="mx-num">{tab?.hintLabel || ""}</span> : null}
            <span role="columnheader" className="mx-num">{tab?.valueLabel || "People"}</span>
          </div>
          <div className="mx-tBody">
            {rows.slice(0, 6).map((r, i) => {
              const inner = (
                <>
                  <span className="mx-tName">
                    {r.icon ? <VzRowIcon icon={r.icon} /> : <i className="mx-swatch" style={{ background: r.color || MX_SWATCHES[i % MX_SWATCHES.length] }} />}
                    <span className={`mx-ellipsis ${r.href ? "mx-link" : ""}`}>{r.label}</span>
                  </span>
                  {hasHint ? <span className="mx-num mx-muted">{r.hint || ""}</span> : null}
                  <span className="mx-num">{r.display ?? r.value.toLocaleString("en-US")}</span>
                </>
              );
              const tipInfo: VzCardTooltipInfo = {
                title: r.label,
                metric: tab?.valueLabel || "People",
                value: r.display ?? r.value.toLocaleString("en-US"),
                accent: r.color || (r.icon ? "#7856FF" : MX_SWATCHES[i % MX_SWATCHES.length]),
                detail: r.hint ? `${tab?.hintLabel || "Conversion"}: ${r.hint}` : undefined,
              };
              return r.href
                ? <Link key={r.label} href={r.href} className={`mx-tr is-link ${hasHint ? "" : "no-hint"}`} role="row"
                    onMouseMove={(e) => rowTip.show(e, tipInfo)} onMouseLeave={rowTip.hide}
                    onFocus={(e) => rowTip.show(e, tipInfo)} onBlur={rowTip.hide}>{inner}</Link>
                : <div key={r.label} className={`mx-tr ${hasHint ? "" : "no-hint"}`} role="row"
                    onMouseMove={(e) => rowTip.show(e, tipInfo)} onMouseLeave={rowTip.hide}>{inner}</div>;
            })}
          </div>
        </div>
      )}
      {note || rows.length > 6 ? (
        <p className="mx-tNote">{rows.length > 6 ? `Top 6 of ${rows.length}` : ""}{rows.length > 6 && note ? " · " : ""}{note || ""}</p>
      ) : null}
      <VzCardTooltip tooltip={rowTip.tooltip} />
    </section>
  );
}

function VzGauge({ score, tone }: { score: number | null; tone: "good" | "mid" | "low" | "none" }) {
  const r = 30, c = 2 * Math.PI * r;
  const color = tone === "good" ? "#33c758" : tone === "mid" ? "#ffa600" : tone === "low" ? "#ff2f00" : "#e8e8e8";
  return (
    <span className="vz-gauge">
      <svg width="74" height="74" viewBox="0 0 74 74" aria-hidden="true">
        <circle cx="37" cy="37" r={r} fill="none" stroke="#f0f0f0" strokeWidth="6" />
        {score != null ? (
          <circle cx="37" cy="37" r={r} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round"
            strokeDasharray={`${(Math.max(0, Math.min(100, score)) / 100) * c} ${c}`} transform="rotate(-90 37 37)" />
        ) : null}
      </svg>
      <span className="vz-gaugeNum">{score == null ? "–" : score}</span>
    </span>
  );
}

/* ---------------- Mixpanel-style dashboard cards ---------------- */
type MpSeries = { label: string; color: string; values: number[]; dashed?: boolean };
// One solid colour per series (no gradients). Same colours as the stage dots.
// Mixpanel chart palette. Last entry is the grey used for "Other".
const MP_PALETTE = ["#7856FF", "#FF7557", "#80E1D9", "#F8BC3B", "#C0C8D2"];

function mpScale(max: number) {
  if (!(max > 0)) return { top: 4, ticks: [0, 1, 2, 3, 4] };
  const raw = max / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) || raw;
  return { top: step * 4, ticks: [0, 1, 2, 3, 4].map((i) => i * step) };
}

function mpFormat(value: number, suffix = "") {
  const v = Math.abs(value) >= 1000
    ? `${(value / 1000).toFixed(Math.abs(value) >= 10000 ? 0 : 1)}K`
    : Number.isInteger(value) ? String(value) : value.toFixed(1);
  return `${v}${suffix}`;
}

function MpCard({ title, subtitle, legend, children, className = "", actions }: {
  actions?: React.ReactNode;
  title: string;
  subtitle?: string;
  legend?: { label: string; color: string }[];
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`mp-card ${className}`}>
      <header className="mp-cardHead">
        <span className="mp-cardIcon"><BarChart3 size={15} strokeWidth={1.8} aria-hidden="true" /></span>
        <div className="mp-cardHeadText">
          <h3 className="mp-cardTitle">{title}</h3>
          {subtitle ? <p className="mp-cardSub">{subtitle}</p> : null}
        </div>
        {actions ? <div className="mp-cardActions">{actions}</div> : null}
      </header>
      <div className="mp-cardBody">
        {legend && legend.length ? (
          <div className="mp-legend">
            {legend.map((l) => (
              <span key={l.label} className="mp-legendItem"><i style={{ background: l.color }} />{l.label}</span>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </section>
  );
}

/* Bar (optionally stacked) or line chart with y gridlines, like Mixpanel boards. */
function MpChart({ kind, labels, series, stacked = false, suffix = "", empty = "No data in this period", height = 230, minimal = false }: {
  minimal?: boolean;
  height?: number;
  kind: "bar" | "line";
  labels: string[];
  series: MpSeries[];
  stacked?: boolean;
  suffix?: string;
  empty?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(360);
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(220, el.getBoundingClientRect().width));
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = Math.max(1, labels.length);
  const H = height, PAD_L = minimal ? 4 : 40, PAD_R = minimal ? 4 : 6, PAD_T = 10, PAD_B = 24;
  const plotW = Math.max(10, width - PAD_L - PAD_R);
  const plotH = H - PAD_T - PAD_B;
  const totals = Array.from({ length: n }, (_, i) =>
    stacked ? series.reduce((s, x) => s + (x.values[i] || 0), 0) : Math.max(0, ...series.map((x) => x.values[i] || 0)));
  const { top, ticks } = mpScale(Math.max(0, ...totals));
  const y = (v: number) => PAD_T + plotH * (1 - v / top);
  const band = plotW / n;
  // Mixpanel-style wide bars: ~80% of each slot, small gap between days.
  const barW = Math.max(2, band * 0.8);
  const xCenter = (i: number) => PAD_L + band * i + band / 2;
  const xLine = (i: number) => PAD_L + (n <= 1 ? plotW / 2 : (plotW * i) / (n - 1));
  const xOf = kind === "bar" ? xCenter : xLine;
  const labelIdx = minimal ? (n > 1 ? [0, n - 1] : [0]) : n <= 4 ? Array.from({ length: n }, (_, i) => i) : [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
  const hasData = totals.some((t) => t > 0);

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return;
    const px = e.clientX - rect.left - PAD_L;
    const i = kind === "bar" ? Math.floor(px / band) : Math.round((px / Math.max(1, plotW)) * (n - 1));
    setHover(i >= 0 && i < n ? i : null);
  };

  return (
    <div ref={ref} className="mp-chart" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
      <svg width="100%" height={H} viewBox={`0 0 ${width} ${H}`} role="img" aria-label="Chart">
        {(minimal ? [] : ticks).map((t) => (
          <g key={t}>
            <line x1={PAD_L} x2={width - PAD_R} y1={y(t)} y2={y(t)} stroke={t === 0 ? "#d5dbe1" : "#ebeef1"} strokeWidth="1" />
            <text x={PAD_L - 8} y={y(t) + 4} textAnchor="end" className="mp-axis">{mpFormat(t, suffix)}</text>
          </g>
        ))}
        {hover != null ? (
          kind === "bar"
            ? <rect x={PAD_L + band * hover} y={PAD_T} width={band} height={plotH} fill="#000" opacity="0.035" />
            : <line x1={xLine(hover)} x2={xLine(hover)} y1={PAD_T} y2={PAD_T + plotH} stroke="#181925" strokeOpacity="0.2" strokeDasharray="3 3" />
        ) : null}
        {kind === "bar"
          ? Array.from({ length: n }, (_, i) => {
              let base = 0;
              return (
                <g key={i}>
                  {series.map((s, si) => {
                    const v = s.values[i] || 0;
                    if (v <= 0) return null;
                    const x = stacked ? xCenter(i) - barW / 2 : xCenter(i) - barW / 2 + (barW / series.length) * si;
                    const w = stacked ? barW : barW / series.length;
                    const y0 = stacked ? base : 0;
                    if (stacked) base += v;
                    // Stacked segments get a 2px gap and rounded corners, like Mixpanel.
                    const gap = stacked && y0 > 0 ? 2 : 0;
                    const h = Math.max(1, y(y0) - y(y0 + v) - gap);
                    return <rect key={s.label} x={x} y={y(y0 + v)} width={w} height={h} rx={3} ry={3} fill={s.color} />;
                  })}
                </g>
              );
            })
          : series.map((s) => (
              <polyline
                key={s.label}
                points={s.values.map((v, i) => `${xLine(i)},${y(v || 0)}`).join(" ")}
                fill="none"
                stroke={s.color}
                strokeDasharray={s.dashed ? "4 4" : undefined}
                strokeWidth="2.75"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            ))}
        {kind === "line" && hover != null
          ? series.map((s) => <circle key={s.label} cx={xLine(hover)} cy={y(s.values[hover] || 0)} r="4.5" fill={s.color} stroke="#fff" strokeWidth="2" />)
          : null}
        {labelIdx.map((i) => (
          <text key={i} x={i === 0 && n > 1 ? PAD_L : i === n - 1 && n > 1 ? width - PAD_R : xOf(i)} y={H - 6} textAnchor={i === 0 && n > 1 ? "start" : i === n - 1 && n > 1 ? "end" : "middle"} className="mp-axis">
            {labels[i]}
          </text>
        ))}
      </svg>
      {!hasData ? <div className={`mp-empty ${minimal ? "is-minimal" : ""}`}>{empty}</div> : null}
      {hover != null && hasData ? (
        <div className="mp-tip" style={{ left: Math.max(8, Math.min(width - 210, xOf(hover) + barW / 2 + 10)) }} role="tooltip">
          <span className="mp-tipAccent" style={{ background: series.length === 1 ? series[0].color : "#7856FF" }} />
          <span className="mp-tipBody">
            <strong>{labels[hover]}</strong>
            {series.length === 1 ? (
              <span className="mp-tipLine"><span>{series[0].label}</span></span>
            ) : null}
            {series.length === 1 ? (
              <span className="mp-tipLine"><code>{mpFormat(series[0].values[hover] || 0, suffix)}</code><span>{suffix === "%" ? "reply rate" : "total"}</span></span>
            ) : series.filter((s) => (s.values[hover] || 0) > 0 || series.length <= 4).map((s) => (
              <span key={s.label} className="mp-tipLine"><i style={{ background: s.color }} /><span className="mp-tipName">{s.label}</span><code>{mpFormat(s.values[hover] || 0, suffix)}</code></span>
            ))}
            {series.length > 1 && stacked ? (
              <span className="mp-tipLine mp-tipTotal"><span className="mp-tipName">Total</span><code>{mpFormat(totals[hover] || 0, suffix)}</code></span>
            ) : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/* Stripe-style overview card: title + change, big value, previous period, chart, footer link. */
function StMetricCard({ title, value, prev, change, href, children }: {
  title: string;
  value: string;
  prev?: string;
  change?: number | "new" | null;
  href?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="st-card">
      <div className="st-cardTop">
        <span className="st-cardTitle">{title}</span>
        {change == null ? null : change === "new" ? (
          <span className="st-change is-up">New</span>
        ) : (
          <span className={`st-change ${change > 0 ? "is-up" : change < 0 ? "is-down" : ""}`}>
            {change > 0 ? "+" : ""}{change}%
          </span>
        )}
      </div>
      <div className="st-cardValueRow">
        <span className="st-cardValue">{value}</span>
        {prev ? <span className="st-cardPrev">{prev}</span> : null}
      </div>
      <div className="st-cardChart">{children}</div>
      <div className="st-cardFoot">
        {href ? <Link href={href} className="st-footLink">View more</Link> : <span />}
        <span className="st-footMuted">Updated just now</span>
      </div>
    </section>
  );
}

function SxTile({ src, name }: { src?: string; name: string }) {
  return (
    <span className="sx-tile">
      {src ? (
        <img src={src} alt="" referrerPolicy="no-referrer" loading="lazy" decoding="async" />
      ) : (
        <span className="sx-tile-initial" style={{ background: crInitialColor(name) }}>
          {name.replace(/^u\//, "").charAt(0).toUpperCase() || "?"}
        </span>
      )}
    </span>
  );
}

/* ─── Account health (SAME code in dashboard/page.tsx and account-health/page.tsx) ───
 * Score = 40% what the connected accounts can safely do (plan + not over the limits)
 *       + 40% how people react to the outreach (accept, reply, open requests, "no"s)
 *       + 20% profile trust (photo, headline, About…), once the profile was checked.
 * Missing parts are left out and the rest is weighted up.
 */
type AhPlan = "free" | "premium" | "sales_navigator" | "recruiter";
type AhReply = { platform: string; text: string; intent?: string };
type AhLimits = {
  label: string; invitesPerDay: number; invitesPerWeek: number;
  notesPerMonth: number | null; messagesPerDay: number; inmailsPerMonth: number;
};
// Safe limits Bantico works with (LinkedIn doesn't publish official numbers).
const AH_LIMITS: Record<AhPlan, AhLimits> = {
  free: { label: "Free LinkedIn", invitesPerDay: 15, invitesPerWeek: 100, notesPerMonth: 5, messagesPerDay: 100, inmailsPerMonth: 0 },
  premium: { label: "LinkedIn Premium", invitesPerDay: 25, invitesPerWeek: 150, notesPerMonth: null, messagesPerDay: 100, inmailsPerMonth: 5 },
  sales_navigator: { label: "Sales Navigator", invitesPerDay: 30, invitesPerWeek: 200, notesPerMonth: null, messagesPerDay: 150, inmailsPerMonth: 50 },
  recruiter: { label: "LinkedIn Recruiter", invitesPerDay: 30, invitesPerWeek: 200, notesPerMonth: null, messagesPerDay: 150, inmailsPerMonth: 30 },
};
const AH_REDDIT_DMS_PER_DAY = 20;
const AH_NEGATIVE = /\b(not interested|no thanks|no thank you|not for us|not looking|unsubscribe|please stop|remove me|not relevant|we'?re good|all set)\b/i;

function computeAccountHealth(input: {
  leads: Record<string, unknown>[]; replies: AhReply[]; plan: AhPlan | null; profileTrustScore: number | null;
}) {
  const t = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const m = (v: unknown): number => {
    if (!v) return 0;
    if (typeof v === "number") return v;
    if (typeof v === "string") { const n = Date.parse(v); return Number.isFinite(n) ? n : 0; }
    const o = v as { toMillis?: () => number; seconds?: number };
    if (typeof o.toMillis === "function") return o.toMillis();
    if (typeof o.seconds === "number") return o.seconds * 1000;
    return 0;
  };
  const REPLIED = ["replied", "interested", "qualified", "in_conversation", "meeting_booked", "not_interested"];
  const REQUESTED = ["connection_request_sent", "connection_requested", "already_pending", "connected", "accepted",
    "sent", "message_sent", ...REPLIED];
  const DAY = 24 * 60 * 60 * 1000, now = Date.now();
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const startToday = today.getTime(), weekAgo = now - 7 * DAY;

  let requested = 0, accepted = 0, notAccepted = 0, pendingOld = 0, messaged = 0, statusReplies = 0, interested = 0;
  let invitesToday = 0, invitesWeek = 0, messagesToday = 0, redditSent = 0, redditToday = 0;
  for (const d of input.leads) {
    if (d.excluded === true || d.hiddenFromCustomer === true) continue;
    const platform = t(d.platform || d.source).toLowerCase();
    const status = t(d.outreachStatus).toLowerCase();
    const replied = REPLIED.includes(status) || Boolean(d.repliedAt || d.lastReplyAt || d.lastIncomingMessageAt);
    if (platform === "reddit") {
      const at = m(d.outreachSentAt) || m(d.redditDmSentAt) || m(d.dmSentAt);
      if (at > 0 || ["sent", "message_sent", ...REPLIED].includes(status)) {
        redditSent++;
        if (at >= startToday) redditToday++;
      }
      continue;
    }
    if (platform && platform !== "linkedin") continue;
    const inviteAt = m(d.linkedinInviteSentAt) || m(d.manualConnectionRequestSentAt) || m(d.outreachSentAt);
    const isAccepted = d.linkedinConnectionAccepted === true || t(d.linkedinConnectionRequestStatus).toLowerCase() === "accepted";
    if (!(isAccepted || inviteAt > 0 || t(d.linkedinInvitationId) || REQUESTED.includes(status))) continue;
    requested++;
    if (inviteAt >= startToday) invitesToday++;
    if (inviteAt >= weekAgo) invitesWeek++;
    if (isAccepted) accepted++;
    else { notAccepted++; if (inviteAt && now - inviteAt > 14 * DAY) pendingOld++; }
    const msgAt = Math.max(m(d.linkedinFirstMessageSentAt), m(d.postAcceptanceMessageSentAt),
      m(d.agentFirstMessageSentAt), m(d.agentNoReplySentAt));
    if (msgAt >= startToday) messagesToday++;
    if (msgAt > 0 || ["sent", "message_sent", ...REPLIED].includes(status)) messaged++;
    if (replied) statusReplies++;
    if (["interested", "qualified", "meeting_booked"].includes(status)) interested++;
  }
  const li = input.replies.filter((r) => r.platform === "linkedin");
  const replied = Math.max(li.length, statusReplies);
  messaged = Math.max(messaged, replied);
  const negative = li.filter((r) => /not[_ ]interested/.test(t(r.intent).toLowerCase()) || AH_NEGATIVE.test(r.text)).length;
  const redditReplied = input.replies.filter((r) => r.platform === "reddit").length;

  // How people react (0–100), from 10 requests on.
  let reaction: number | null = null;
  if (requested >= 10) {
    const a = Math.min(1, (accepted / requested) / 0.40);
    const r = messaged ? Math.min(1, (replied / messaged) / 0.20) : 0;
    const st = 1 - Math.min(1, (pendingOld / requested) / 0.5);
    const ng = replied ? 1 - Math.min(1, negative / replied) : 1;
    reaction = Math.round(a * 35 + r * 35 + st * 20 + ng * 10);
  }
  // What the account can safely do (0–100).
  const limits = input.plan ? AH_LIMITS[input.plan] : null;
  const warnings: string[] = [];
  let capacity: number | null = null;
  if (limits) {
    let c = input.plan === "free" ? 45 : input.plan === "premium" ? 75 : 100;
    if (invitesWeek > limits.invitesPerWeek) { c -= 35; warnings.push(`Over the weekly limit: ${invitesWeek} requests in 7 days (safe: ~${limits.invitesPerWeek}). LinkedIn may restrict the account.`); }
    else if (invitesWeek > limits.invitesPerWeek * 0.85) { c -= 15; warnings.push(`Close to the weekly limit: ${invitesWeek} of ~${limits.invitesPerWeek} requests in 7 days.`); }
    if (invitesToday > limits.invitesPerDay) { c -= 20; warnings.push(`${invitesToday} requests today, above the safe ~${limits.invitesPerDay} per day.`); }
    if (messagesToday > limits.messagesPerDay) { c -= 10; warnings.push(`${messagesToday} messages today, above the safe ~${limits.messagesPerDay} per day.`); }
    if (input.plan === "free") {
      warnings.push(`Free account: only ~${limits.notesPerMonth} requests a month can include a note. Premium or Sales Navigator allows notes on every request.`);
      warnings.push("Free account: no InMails, so people who aren't connected can't be messaged directly.");
    }
    capacity = Math.max(0, c);
  }
  if (redditSent && redditToday > AH_REDDIT_DMS_PER_DAY) warnings.push(`${redditToday} Reddit DMs today, above the safe ~${AH_REDDIT_DMS_PER_DAY} per day.`);

  const parts = ([[capacity, 0.4], [reaction, 0.4], [input.profileTrustScore, 0.2]] as [number | null, number][])
    .filter(([v]) => v != null) as [number, number][];
  const score = parts.length ? Math.round(parts.reduce((s, [v, w]) => s + v * w, 0) / parts.reduce((s, [, w]) => s + w, 0)) : null;
  const label = score == null ? "Not enough data" : score >= 80 ? "Strong" : score >= 60 ? "Good" : score >= 40 ? "Fair" : "Needs work";
  const tone: "good" | "mid" | "low" | "none" = score == null ? "none" : score >= 60 ? "good" : score >= 40 ? "mid" : "low";
  return {
    score, label, tone, capacity, reaction, limits, warnings,
    requested, accepted, notAccepted, pendingOld, messaged, replied, interested, negative,
    invitesToday, invitesWeek, messagesToday, redditSent, redditToday, redditReplied,
  };
}
/* ─── end Account health ─── */

/* ─── GTM plan: what was tested (crossed out) and what to do next ─── */
/*
 * One note at the top of Home. Each tested market is a line; finished ones
 * are crossed out with their numbers and what they mean. Under "Next step"
 * come 2-3 options from the channel ladder (LinkedIn -> email -> in person),
 * or a different audience when the audience, not the channel, is the problem.
 * Same data, verdict rules and recovery of older outreach as GTM History.
 */
type PlanChannel = "linkedin" | "email";
type PlanTest = {
  id: string;
  name: string;
  /** The message people got: the template, or the newest one actually sent. */
  message: string;
  messageLabel: string;
  channels: PlanChannel[];
  running: boolean;
  firstSentAt: number;
  lastSentAt: number;
  contacted: number;
  accepted: number;
  replied: number;
  interested: number;
  verdict: MtVerdict;
  href: string;
  roles: string;
};
type PlanOption = {
  key: string;
  title: string;
  detail: string;
  kind: "email" | "in_person" | "message" | "audience" | "scale" | "wait";
  marketId?: string;
  market?: string;
  roles?: string;
  company?: string;
};

const PLAN_VERTICALS = [
  { key: "chiropractic", label: "Chiropractors", regex: /\bchiropract(?:ic|or|ors)|\bchiro\b/i, events: "local wellness expos and chiropractic association meetings" },
  { key: "interior_design", label: "Interior designers", regex: /\binterior design(?:er|ers|ing)?\b/i, events: "design trade shows, showroom openings and ASID chapter events" },
  { key: "nursing_home", label: "Nursing homes", regex: /\bnursing home|senior living|assisted living\b/i, events: "senior care conferences and state long-term-care association events" },
  { key: "dental", label: "Dental practices", regex: /\bdentist|dental practice|orthodontist\b/i, events: "dental association meetings and dental trade shows" },
  { key: "veterinary", label: "Veterinary clinics", regex: /\bveterinarian|veterinary|vet clinic\b/i, events: "veterinary conferences and local practice-owner meetups" },
] as const;

/** "Find B2B Decision-Makers for Sumo AI CRM" -> "B2B Decision-Makers". */
function planName(raw: string) {
  const cleaned = raw
    .replace(/^find\s+/i, "")
    .replace(/\s+for\s+[^,·]+$/i, "")
    .replace(/\s+email\s+list\s*$/i, "")
    .trim();
  return cleaned ? cleaned[0].toUpperCase() + cleaned.slice(1) : raw || "Market test";
}
/** Known audience names read naturally mid-sentence ("meet interior designers"). */
function planInSentence(name: string) {
  return PLAN_VERTICALS.some((v) => v.label.toLowerCase() === name.toLowerCase()) ? name.toLowerCase() : name;
}

function planSentAt(l: DpRecord) {
  return dpMillis(l.linkedinInviteSentAt) || dpMillis(l.manualConnectionRequestSentAt) || dpMillis(l.outreachSentAt) ||
    dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt) || dpMillis(l.emailSentAt) || dpMillis(l.firstEmailSentAt) ||
    dpMillis(l.everContactedAt);
}
function planStatus(l: DpRecord) {
  return (dpText(l.emailOutreachStatus) || dpText(l.outreachStatus) || dpText(l.status)).toLowerCase();
}

const planNameKey = (v: unknown) => dpText(v).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();

function buildGtmPlan(agents: DpRecord[], leads: DpRecord[], linkTo: (p: string) => string, repliedNames: Set<string> = new Set()): PlanTest[] {
  const raw = agents.filter((a) => {
    if (a.deleted === true) return false;
    const type = dpText(a.type).toLowerCase();
    if (type === "icp") return true;
    if (type !== "outreach") return false;
    const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as DpRecord;
    const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as DpRecord;
    return dpList(a.sources).some((s) => s.toLowerCase() === "email") || Boolean(dpText(ef.body) || dpText(a.prospectListName));
  });
  const byId = new Map(raw.map((a) => [String(a.id), a]));
  const ownerOf = (l: DpRecord) => {
    for (const f of ["emailOutreachAgentId", "icpAgentId", "prospectingAgentId", "agentId", "sourceAgentId", "foundByAgentId", "experimentId"]) {
      const a = byId.get(dpText(l[f]));
      if (a) return a;
    }
    const m = raw.filter((a) => dpText(a.marketId) && dpText(a.marketId) === dpText(l.marketId));
    if (m.length === 1) return m[0];
    // Untagged LinkedIn leads belong to the only LinkedIn test, but only if they
    // were contacted after it started (same rule as the test page).
    const isLinkedIn = dpText(l.platform || l.source).toLowerCase() === "linkedin" ||
      Boolean(dpText(l.linkedinProviderId) || dpText(l.linkedinId) || dpText(l.linkedinProfileUrl));
    if (!isLinkedIn) return undefined;
    const liTests = raw.filter((a) => dpText(a.type).toLowerCase() === "icp" && dpList(a.sources).map((x) => x.toLowerCase()).includes("linkedin"));
    if (liTests.length !== 1) return undefined;
    const startedAt = dpMillis(liTests[0].startedAt) || dpMillis(liTests[0].createdAt);
    const at = planSentAt(l);
    return !startedAt || !at || at >= startedAt - 86_400_000 ? liTests[0] : undefined;
  };
  const accepted = (l: DpRecord) => Boolean(
    dpMillis(l.linkedinConnectedAt) || dpMillis(l.connectionAcceptedAt) || l.linkedinConnectionAccepted === true ||
    dpText(l.linkedinConnectionRequestStatus).toLowerCase() === "accepted" || DP_ACCEPTED.test(planStatus(l)),
  );
  const leadName = (l: DpRecord) => planNameKey(dpText(l.name) || dpText(l.fullName) || [dpText(l.firstName), dpText(l.lastName)].filter(Boolean).join(" "));
  // Same reply evidence everywhere: status, any reply time, or a reply in the conversation.
  const replied = (l: DpRecord) => /repl|interested|meeting|booked|qualified|in_conversation/.test(planStatus(l)) ||
    Boolean(dpMillis(l.lastReplyAt) || dpMillis(l.repliedAt) || dpMillis(l.linkedinRepliedAt) || dpMillis(l.emailRepliedAt) ||
      dpMillis(l.firstReplyAt) || dpMillis(l.replyReceivedAt) || dpMillis(l.lastInboundMessageAt)) ||
    (repliedNames.size > 0 && repliedNames.has(leadName(l)));
  const interested = (l: DpRecord) => /^(interested|qualified|positive|meeting|booked)$/.test(planStatus(l));
  const contacted = leads.filter((l) => l.excluded !== true && planSentAt(l) > 0);
  const summarise = (people: DpRecord[], hint: PlanChannel[]) => {
    const uniq = [...new Map(people.map((p) => [String(p.id), p])).values()];
    const times = uniq.map(planSentAt).filter(Boolean);
    const li = uniq.some((p) => dpMillis(p.linkedinInviteSentAt) || dpMillis(p.linkedinFirstMessageSentAt));
    const em = uniq.some((p) => dpMillis(p.emailSentAt) || dpMillis(p.firstEmailSentAt));
    const channels: PlanChannel[] = hint.length ? hint : [...(li || !em ? ["linkedin" as PlanChannel] : []), ...(em ? ["email" as PlanChannel] : [])];
    const r = {
      contacted: uniq.length, accepted: uniq.filter(accepted).length, replied: uniq.filter(replied).length,
      interested: uniq.filter(interested).length,
      firstSentAt: times.length ? Math.min(...times) : 0, lastSentAt: times.length ? Math.max(...times) : 0, channels,
    };
    return { ...r, verdict: mtVerdictOf({ ...r, linkedin: channels.includes("linkedin") }) };
  };

  // Older outreach without a linked test, recognised from the people's own titles.
  const legacy = new Map<string, DpRecord[]>();
  for (const l of contacted) {
    const profile = [l.industry, l.companyIndustry, l.jobTitle, l.title, l.headline].map(dpText).join(" ");
    const v = PLAN_VERTICALS.find((x) => x.regex.test(profile));
    if (!v) continue;
    const owner = ownerOf(l);
    if (owner && v.regex.test([owner.name, owner.marketName, owner.industry, ...dpList(owner.targetIndustries)].map(dpText).join(" "))) continue;
    legacy.set(v.key, [...(legacy.get(v.key) || []), l]);
  }
  const recovered: PlanTest[] = [...legacy.entries()].filter(([, people]) => people.length >= 5).map(([key, people]) => ({
    id: `recovered:${key}`, name: PLAN_VERTICALS.find((v) => v.key === key)!.label, running: false, message: "", messageLabel: "",
    href: linkTo("/gtm-history"), roles: "", ...summarise(people, []),
  }));
  const claimed = new Set([...legacy.entries()].filter(([, p]) => p.length >= 5).flatMap(([, p]) => p.map((x) => String(x.id))));
  const assigned = new Map<string, DpRecord[]>();
  for (const l of contacted) {
    if (claimed.has(String(l.id))) continue;
    const owner = ownerOf(l);
    if (owner) assigned.set(String(owner.id), [...(assigned.get(String(owner.id)) || []), l]);
  }
  const regular = raw.flatMap((a): PlanTest[] => {
    const id = String(a.id);
    const sources = dpList(a.sources).map((s) => s.toLowerCase());
    const type = dpText(a.type).toLowerCase();
    const channels: PlanChannel[] = [
      ...(sources.includes("linkedin") || (type === "icp" && !sources.length) ? ["linkedin" as PlanChannel] : []),
      ...(sources.includes("email") || type === "outreach" ? ["email" as PlanChannel] : []),
    ];
    const s = summarise(assigned.get(id) || [], channels);
    const rawStatus = (dpText((a.prospecting as DpRecord | undefined)?.status) || dpText(a.status)).toLowerCase();
    const running = a.archived !== true && (a.active === true || /running|active|live|searching/.test(rawStatus)) &&
      !/paused|stopped|completed|archived/.test(rawStatus);
    if (!s.contacted && !running) return [];
    const people = assigned.get(id) || [];
    const newest = (field: string) => [...people].filter((p) => dpText(p[field]))
      .sort((x, y) => planSentAt(y) - planSentAt(x))[0];
    const fu = (a.followUp && typeof a.followUp === "object" ? a.followUp : {}) as DpRecord;
    const template = dpText(fu.afterConnectionAccepted) || dpText(a.postAcceptanceMessage);
    const sentFirst = template ? undefined : newest("postAcceptanceMessageSent");
    const sentInvite = template || sentFirst ? undefined : newest("connectionRequestMessageSent");
    const sentTo = (p?: DpRecord) => (p ? dpText(p.name) || [dpText(p.firstName), dpText(p.lastName)].filter(Boolean).join(" ") : "");
    const message = template || dpText(sentFirst?.postAcceptanceMessageSent) || dpText(sentInvite?.connectionRequestMessageSent);
    const messageLabel = template ? "After they accept"
      : sentFirst ? `After they accept · as sent to ${sentTo(sentFirst)}`
      : sentInvite ? `Invite note · as sent to ${sentTo(sentInvite)}` : "";
    return [{
      id, name: planName(dpText(a.marketName) || dpText(a.name) || dpText(a.prospectListName)), running, message, messageLabel,
      href: type === "outreach" ? linkTo(`/agents/${encodeURIComponent(id)}`) : linkTo(`/reports/${encodeURIComponent(id)}`),
      roles: dpList(a.titles).join(", "), ...s,
    }];
  });
  return [...regular, ...recovered].sort((x, y) => x.firstSentAt - y.firstSentAt);
}

function planWhy(t: PlanTest): string {
  const acc = t.contacted ? t.accepted / t.contacted : 0;
  const p = (n: number) => `${Math.round((n / Math.max(1, t.contacted)) * 1000) / 10}%`;
  if (t.verdict === "winning") return `${t.replied} replies (${p(t.replied)}). This audience works.`;
  if (t.verdict === "promising") return t.interested ? `${t.interested} interested so far.` : `${p(t.accepted)} accepted, a good sign.`;
  if (t.verdict === "wrong") return `Almost nobody accepted (${p(t.accepted)}). They don't connect with strangers on LinkedIn.`;
  if (t.verdict === "weak") {
    if (t.channels.includes("linkedin") && acc >= MT_ACCEPT_NOT_LANDING) return `${p(t.accepted)} accepted but nobody replied. The message doesn't land.`;
    if (t.channels.includes("linkedin")) return `Only ${p(t.accepted)} accepted. LinkedIn isn't reaching them.`;
    return "No replies on email.";
  }
  if (!t.running) {
    if (t.channels.includes("linkedin") && acc < MT_ACCEPT_NOT_LANDING) return `Stopped after ${t.contacted} people. Only ${p(t.accepted)} accepted.`;
    return `Stopped after ${t.contacted} people, before a clear result.`;
  }
  if (t.channels.includes("linkedin") && t.contacted >= 50 && acc < MT_ACCEPT_NOT_LANDING) {
    return `Only ${p(t.accepted)} accepted so far, an early sign it may not land.`;
  }
  return t.contacted ? `${t.contacted} reached so far. Verdict after ~${MT_MIN_INVITES} people and ${MT_MIN_AGE_DAYS} days.` : "Starting.";
}

/** The channel ladder: LinkedIn -> email -> in person, or a new audience. */
function planOptions(tests: PlanTest[], suggestion: { id: string; name: string; roles: string; company: string } | null): PlanOption[] {
  const out: PlanOption[] = [];
  const newAudience = (): PlanOption | null => suggestion ? {
    key: `audience:${suggestion.id}`, kind: "audience", title: `Test a new audience: ${suggestion.name}`,
    detail: "To see whether it's the audience or the channel.", marketId: suggestion.id, market: suggestion.name,
    roles: suggestion.roles, company: suggestion.company,
  } : null;
  const working = tests.find((t) => t.verdict === "winning" || (t.verdict === "promising" && t.interested > 0));
  if (working) {
    out.push({ key: `scale:${working.id}`, kind: "scale", title: `Scale ${working.name}`, detail: "Put more people and a second channel behind the audience that works." });
    out.push({ key: `message:${working.id}`, kind: "message", title: `Test a second message on ${working.name}`, detail: "Find out whether the audience or the wording is doing the work." });
    const n = newAudience(); if (n) out.push(n);
    return out.slice(0, 3);
  }
  // The latest test that has a verdict (or the latest one at all).
  const judged = [...tests].reverse().find((t) => t.verdict !== "early") || null;
  const latest = tests[tests.length - 1] || null;
  // The newest test wins as soon as it shows a clear early signal.
  const latestSignal = Boolean(latest && latest.channels.includes("linkedin") && latest.contacted >= 50 &&
    latest.accepted / latest.contacted < MT_ACCEPT_NOT_LANDING);
  const focus = latest && (latest.verdict !== "early" || latestSignal) ? latest : judged || latest;
  if (!focus) {
    const n = newAudience(); if (n) out.push(n);
    return out;
  }
  // Everything tried for this audience so far, on every channel.
  const same = tests.filter((t) => t.name === focus.name);
  const tried = (c: PlanChannel) => same.some((t) => t.channels.includes(c));
  const failedOn = (c: PlanChannel) => same.some((t) => t.channels.includes(c) && !t.running &&
    (t.verdict === "weak" || t.verdict === "wrong" || (t.verdict === "early" && t.replied === 0)));
  const vertical = PLAN_VERTICALS.find((v) => v.regex.test(focus.name));
  // In person is the LAST step: only after LinkedIn and email both didn't work.
  const inPerson: PlanOption = {
    key: `inperson:${focus.id}`, kind: "in_person", title: `Last try: meet ${planInSentence(focus.name)} in person`,
    detail: `${vertical ? `For example at ${vertical.events}.` : "At industry events, trade shows and local business meetups."} If that doesn't work either, move on from this audience.`,
  };
  const acc = focus.contacted ? focus.accepted / focus.contacted : 0;
  const lowAccept = focus.channels.includes("linkedin") && (focus.verdict === "wrong" || focus.verdict === "weak" ? acc < MT_ACCEPT_NOT_LANDING : focus.contacted >= 50 && acc < MT_ACCEPT_NOT_LANDING);

  if (!judged && !lowAccept) {
    out.push({ key: `wait:${focus.id}`, kind: "wait", title: `Keep the ${planInSentence(focus.name)} test running`, detail: "Replies usually arrive 2–4 weeks after the request." });
    const n = newAudience(); if (n) out.push({ ...n, detail: "Run it in parallel to learn faster." });
    return out;
  }
  if (focus.channels.includes("linkedin") && !lowAccept && acc >= MT_ACCEPT_NOT_LANDING && focus.replied === 0) {
    // The channel works (they connect), the message doesn't.
    out.push({ key: `message:${focus.id}`, kind: "message", title: `Test a new first message for ${planInSentence(focus.name)}`,
      detail: "They connect but don't reply, so the channel works and the message doesn't." });
  } else if (!tried("email")) {
    out.push({ key: `email:${focus.id}`, kind: "email", title: `Test ${planInSentence(focus.name)} on email`,
      detail: "Same audience, next channel: shows whether LinkedIn was the problem.", market: focus.name, roles: focus.roles });
  } else if (!tried("linkedin")) {
    out.push({ key: `linkedin:${focus.id}`, kind: "email", title: `Test ${planInSentence(focus.name)} on LinkedIn`,
      detail: "Same audience, other channel: shows whether email was the problem.", market: focus.name, roles: focus.roles });
  } else if (failedOn("linkedin") && failedOn("email")) {
    out.push(inPerson);
  } else {
    out.push({ key: `wait:${focus.id}`, kind: "wait", title: `Let the email test for ${planInSentence(focus.name)} finish`,
      detail: "Email replies usually come within 2 weeks." });
  }
  const n = newAudience(); if (n) out.push(n);
  return out.slice(0, 3);
}
/* ─── end GTM plan ─── */

function CustomerRepliesView({
  organisationId,
  workspaceId,
}: {
  organisationId: string;
  workspaceId: string;
}) {
  const pathname = usePathname() || "";
  // Admin testing controls are hidden for customers. The callable independently
  // verifies internal Bantico admin authorization on the server.
  const { isInternalAdmin } = useWorkspace();
  const { showAdminTools, viewAsCustomer } = useViewMode();
  const canTestCustomerEmails = isInternalAdmin === true && showAdminTools === true && viewAsCustomer !== true;
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (url: string) => (isAdmin ? `/admin${url}` : url);
  const inboxBase = isAdmin ? "/admin/connections" : "/connections";
  // Detailed account health page (opened from the "Account health" card).
  const healthHref = isAdmin ? "/admin/account-health" : "/account-health";
  const leadsHref = linkTo("/view-leads");
  const activityHref = linkTo("/activity");
  const integrationsHref = linkTo("/integrations");

  const [filter, setFilter] = useState<"all" | "linkedin" | "reddit">("all");
  const [statusFilter, setStatusFilter] = useState<SxStatus | "all">("all");
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [replySearch, setReplySearch] = useState("");
  // Dark Premium banner: closing it hides it for 7 days on this browser.
  const premiumBannerKey = `bantico:dashboard:premiumBannerClosedAt:${organisationId}:${workspaceId}`;
  const [premiumBannerDismissed, setPremiumBannerDismissed] = useState(false);
  useEffect(() => {
    try {
      const closedAt = Number(window.localStorage.getItem(premiumBannerKey) || 0);
      setPremiumBannerDismissed(closedAt > 0 && Date.now() - closedAt < 7 * 86_400_000);
    } catch {
      setPremiumBannerDismissed(false);
    }
  }, [premiumBannerKey]);
  const dismissPremiumBanner = () => {
    setPremiumBannerDismissed(true);
    try {
      window.localStorage.setItem(premiumBannerKey, String(Date.now()));
    } catch {
      // Browser storage unavailable: hide for this session only.
    }
  };

  const [workspace, setWorkspace] = useState<DpRecord | null>(null);
  const [leads, setLeads] = useState<DpRecord[] | null>(null);
  const queueMetrics = useLinkedInRequestQueueMetrics(organisationId, workspaceId);

  // Same workspace /Markets collection as Market Discovery. Never show
  // suggested audience names or descriptions hardcoded for a customer.
  const [suggestedMarkets, setSuggestedMarkets] = useState<
    Array<{ id: string; name: string; why: string; roles: string; evidence: string; company: string; origin: "product" | "results"; batch: number; rank: number }>
  >([]);
  const [suggestedMarketsLoading, setSuggestedMarketsLoading] = useState(true);
  const [suggestedMarketsError, setSuggestedMarketsError] = useState(false);
  const [openMarketSuggestion, setOpenMarketSuggestion] = useState<string | null>(null);
  const [marketSuggestionBusy, setMarketSuggestionBusy] = useState<string | null>(null);
  const [marketSuggestionActionError, setMarketSuggestionActionError] = useState("");

  useEffect(() => {
    setSuggestedMarkets([]);
    setSuggestedMarketsLoading(Boolean(organisationId && workspaceId));
    setSuggestedMarketsError(false);
    setOpenMarketSuggestion(null);
    setMarketSuggestionActionError("");
    if (!organisationId || !workspaceId) return;

    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Markets"),
      (snapshot) => {
        const markets = snapshot.docs.flatMap((marketDoc) => {
          const data = marketDoc.data() as Record<string, unknown>;
          const name = typeof data.name === "string" ? data.name.trim() : "";
          const status = typeof data.status === "string" ? data.status.trim().toLowerCase() : "";
          if (!name || (status && status !== "suggested")) return [];
          const str = (value: unknown) => typeof value === "string" ? value.trim() : "";
          const why = str(data.why) || str(data.description);
          const evidence = str(data.evidence) || "Based on your product description";
          // basis "engagement" = built from who accepted / replied in earlier tests.
          const origin: "product" | "results" = data.origin === "results" || data.basis === "engagement" ? "results" : "product";
          return [{
            id: marketDoc.id,
            name,
            why,
            roles: str(data.roles),
            evidence,
            company: str(data.company),
            origin,
            batch: Number(data.batchNumber) || 0,
            rank: Number(data.rank) || 99,
          }];
        });
        // Match Audiences: newest batch, ideas backed by results first, then
        // the order the analysis ranked them in.
        const ordered = [...markets].sort((a, b) => b.batch - a.batch || a.rank - b.rank);
        setSuggestedMarkets([
          ...ordered.filter((market) => market.origin === "results"),
          ...ordered.filter((market) => market.origin !== "results"),
        ].slice(0, 3));
        setSuggestedMarketsLoading(false);
        setSuggestedMarketsError(false);
      },
      () => {
        setSuggestedMarkets([]);
        setSuggestedMarketsLoading(false);
        setSuggestedMarketsError(true);
      },
    );
  }, [organisationId, workspaceId]);

  // Bantico admin only: rebuild suggestions from who accepted / replied so far.
  // The callable checks admin rights again on the server.
  const canRefreshMarkets = isInternalAdmin === true && showAdminTools === true && viewAsCustomer !== true;
  const [marketsRefreshing, setMarketsRefreshing] = useState(false);
  const [marketsRefreshNote, setMarketsRefreshNote] = useState("");
  const refreshMarketSuggestions = async () => {
    if (!organisationId || !workspaceId || marketsRefreshing) return;
    setMarketsRefreshing(true);
    setMarketsRefreshNote("");
    try {
      const res = await httpsCallable<
        { organisationId: string; workspaceId: string; refresh: boolean },
        { status?: string }
      >(defaultFunctions, "generateMarketSuggestions")({ organisationId, workspaceId, refresh: true });
      const status = res.data?.status || "";
      setMarketsRefreshNote(status === "generated" ? "New suggestions are ready."
        : status === "generating" ? "Already generating, check back in a minute."
        : status === "retry_later" ? "The last attempt failed. Try again in a few minutes."
        : status === "missing_knowledge" ? "Add Knowledge for this customer first."
        : "Nothing changed.");
    } catch (error) {
      setMarketsRefreshNote(error instanceof Error ? error.message : "Could not refresh suggestions.");
    } finally {
      setMarketsRefreshing(false);
    }
  };

  // Save a market idea without creating an Agent or marking a test as running.
  // The Markets snapshot removes saved ideas from the suggestions automatically.
  const saveMarketForLater = async (market: (typeof suggestedMarkets)[number]) => {
    if (!organisationId || !workspaceId || marketSuggestionBusy) return;
    setMarketSuggestionBusy(market.id);
    setMarketSuggestionActionError("");
    try {
      await setDoc(
        doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Markets", market.id),
        {
          name: market.name,
          why: market.why,
          roles: market.roles,
          origin: market.origin,
          evidence: market.evidence,
          company: market.company,
          status: "saved",
          savedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setOpenMarketSuggestion(null);
    } catch {
      setMarketSuggestionActionError("Could not save this market. Please try again.");
    } finally {
      setMarketSuggestionBusy(null);
    }
  };

  // Opening the wizard MUST NOT change market status. Abandoning the wizard
  // leaves the suggested market available; no outreach is started here.
  const configureMarketTest = (market: (typeof suggestedMarkets)[number]) => {
    const params = new URLSearchParams({
      start: "find-customers",
      marketId: market.id,
      market: market.name,
      roles: market.roles,
    });
    if (market.company) params.set("company", market.company);
    window.location.assign(`${linkTo("/agents")}?${params.toString()}`);
  };

  // Approval of each new batch of 30-50 people (LeadApprovalBatches.js).
  const [approvalRemoved, setApprovalRemoved] = useState<Set<string>>(() => new Set());
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalNotice, setApprovalNotice] = useState("");
  const [approvalError, setApprovalError] = useState("");
  // Optional approval emails are a workspace-level preference, not a per-browser setting.
  const [approvalModeOpen, setApprovalModeOpen] = useState(false);
  const [approvalModeChoice, setApprovalModeChoice] = useState<"automatic" | "each_batch">("each_batch");
  const [weeklyUpdatesChoice, setWeeklyUpdatesChoice] = useState(false);
  const [approvalModeSaving, setApprovalModeSaving] = useState(false);
  const [approvalModeError, setApprovalModeError] = useState("");
  const [testEmailSending, setTestEmailSending] = useState<"first_list" | "next_batch" | "weekly_update" | null>(null);
  const [testEmailResult, setTestEmailResult] = useState("");
  const [testEmailError, setTestEmailError] = useState("");

  // Which platforms this customer base has connected. null = unknown.
  const [connected, setConnected] = useState<{ linkedin: boolean | null; reddit: boolean | null }>({
    linkedin: null,
    reddit: null,
  });

  const [byPlatform, setByPlatform] = useState<Record<"linkedin" | "reddit", CustomerReply[]>>({
    linkedin: [],
    reddit: [],
  });
  const [loaded, setLoaded] = useState<Record<"linkedin" | "reddit", boolean>>({
    linkedin: false,
    reddit: false,
  });

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    const offWorkspace = onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snap) => setWorkspace((snap.data() as DpRecord) || {}),
      () => setWorkspace({}),
    );
    const offLeads = onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snap) => setLeads(snap.docs.map((d) => ({ id: d.id, ...(d.data() as DpRecord) }))),
      () => setLeads([]),
    );
    return () => {
      offWorkspace();
      offLeads();
    };
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    const ids = { organisationId, workspaceId };
    const check = async (name: string) => {
      try {
        const result = await httpsCallable<typeof ids, { connected?: boolean }>(defaultFunctions, name)(ids);
        return result.data?.connected === true;
      } catch {
        return null;
      }
    };
    void Promise.all([check("getLinkedInAccountConnection"), check("getMyZernioRedditConnection")]).then(
      ([linkedin, reddit]) => {
        if (!cancelled) setConnected({ linkedin, reddit });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [organisationId, workspaceId]);

  /*
   * People Bantico contacted: key -> first send time.
   * LinkedIn keys: "li:<providerId>" / "li:<publicIdentifier>"; Reddit: "rd:<username>".
   */
  const contacted = useMemo(() => {
    if (!leads) return null;
    const map = new Map<string, number>();
    leads.forEach((data) => {
      const sentAt =
        crMillis(data.outreachSentAt) ||
        crMillis(data.linkedinInviteSentAt) ||
        crMillis(data.manualConnectionRequestSentAt) ||
        crMillis(data.linkedinFirstMessageSentAt) ||
        crMillis(data.postAcceptanceMessageSentAt);
      const status = String(data.outreachStatus || "").toLowerCase();
      const touched =
        sentAt > 0 ||
        /sent|requested|invite|connected|accepted|replied|interested|qualified|meeting|booked/.test(status);
      if (!touched) return;

      const keys = [
        String(data.linkedinId || data.linkedinProviderId || data.providerId || "").trim(),
        String(data.linkedinPublicIdentifier || data.publicIdentifier || "").trim(),
      ]
        .filter(Boolean)
        .map((value) => `li:${value.toLowerCase()}`);
      const redditName = String(data.redditUsername || data.username || "")
        .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
        .replace(/^\/?u\//i, "")
        .replace(/\/+$/, "")
        .trim()
        .toLowerCase();
      if (redditName && !keys.length) keys.push(`rd:${redditName}`);
      // Name as a backup match, in case a LinkedIn chat has a different id format than the lead.
      const leadName = crNameKey(
        data.name || data.fullName || [data.firstName, data.lastName].filter(Boolean).join(" "),
      );
      if (leadName && (keys.some((key) => key.startsWith("li:")) || String(data.platform || data.source || "").toLowerCase() === "linkedin")) {
        keys.push(`nm:${leadName}`);
      }

      keys.forEach((key) => {
        const current = map.get(key);
        map.set(key, current ? Math.min(current, sentAt || current) : sentAt);
      });
    });
    return map;
  }, [leads]);

  useEffect(() => {
    if (!organisationId || !workspaceId || !contacted) return;
    const contactedMap = contacted;
    let cancelled = false;

    const watch = (platform: "linkedin" | "reddit", collectionName: string) =>
      onSnapshot(
        collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, collectionName),
        async (snapshot) => {
          const rows = await Promise.all(
            snapshot.docs.slice(0, 200).map(async (chatDoc) => {
              const data = chatDoc.data() as Record<string, unknown>;
              // Same rule as the inbox: chats hidden from the customer never show here.
              if (data.hiddenFromCustomer === true) return null;
              try {
                const username = String(data.participantUsername || data.username || "")
                  .replace(/^\/?u\//i, "")
                  .trim();
                const providerId = String(data.participantId || data.linkedinProviderId || "").trim();
                const publicIdentifier = String(data.publicIdentifier || "").trim();
                const leadKeys =
                  platform === "linkedin"
                    ? [providerId, publicIdentifier].filter(Boolean).map((v) => `li:${v.toLowerCase()}`)
                    : username
                      ? [`rd:${username.toLowerCase()}`]
                      : [];

                const messages = (await getDocs(collection(chatDoc.ref, "messages"))).docs
                  .map((m) => m.data() as Record<string, unknown>)
                  .map((m) => ({
                    raw: m,
                    incoming: crIsIncoming(m),
                    text: crText(m),
                    atMs: crMillis(m.sentAt) || crMillis(m.createdAt) || crMillis(m.timestamp),
                  }));

                /* When did Bantico first reach out to this person? */
                const touchTimes = [
                  ...messages.filter((m) => !m.incoming && crSentByBantico(m.raw)).map((m) => m.atMs),
                  crMillis(data.automatedOpenerSentAt),
                  ...leadKeys.map((key) => contactedMap.get(key) ?? 0),
                ].filter((ms) => ms > 0);
                /*
                 * Only people on this workspace's lead list count. Chats with the
                 * customer's own contacts (friends, colleagues) are never replies.
                 */
                const chatName = platform === "linkedin" ? crNameKey(data.participantName || data.name) : "";
                const onLeadList =
                  leadKeys.some((key) => contactedMap.has(key)) ||
                  Boolean(chatName && contactedMap.has(`nm:${chatName}`));
                if (!onLeadList) return null;
                if (chatName && contactedMap.get(`nm:${chatName}`)) touchTimes.push(contactedMap.get(`nm:${chatName}`) as number);
                const firstTouch = touchTimes.length ? Math.min(...touchTimes) : 0;

                /* Only replies that came after our first message. */
                const incoming = messages
                  .filter((m) => m.incoming && m.text && (!firstTouch || m.atMs >= firstTouch))
                  .sort((a, b) => b.atMs - a.atMs);
                if (incoming.length === 0) return null;

                const answers = messages
                  .filter((m) => !m.incoming && m.atMs > incoming[0].atMs)
                  .sort((a, b) => a.atMs - b.atMs);
                const agentAnswer = answers.find((m) =>
                  /elisabeth/i.test(
                    String(
                      m.raw.senderName ||
                        m.raw.sentByName ||
                        m.raw.agentName ||
                        m.raw.operatorName ||
                        m.raw.senderDisplayName ||
                        "",
                    ),
                  ),
                );
                const answeredBy: CustomerReply["answeredBy"] = agentAnswer
                  ? "agent"
                  : answers.length
                    ? "team"
                    : "waiting";
                const answeredAtMs = (agentAnswer || answers[0])?.atMs || 0;
                const name =
                  platform === "reddit"
                    ? username
                      ? `u/${username}`
                      : String(data.participantName || "Reddit user")
                    : String(data.participantName || data.name || "LinkedIn member");
                const intent = String(data.intent || data.intentLabel || data.status || "").toLowerCase();

                return {
                  id: `${platform}:${chatDoc.id}`,
                  chatId: chatDoc.id,
                  platform,
                  name,
                  avatar: String(data.participantPicture || data.participantAvatar || ""),
                  headline: String(data.participantHeadline || ""),
                  text: incoming[0].text,
                  atMs: incoming[0].atMs,
                  inboundTexts: incoming.map((m) => m.text),
                  interested:
                    /interested|positive|qualified|pricing|demo|meeting|booked/.test(intent) &&
                    !/not[_ ]interested/.test(intent),
                  answeredBy,
                  answeredAtMs,
                } as CustomerReply;
              } catch {
                return null;
              }
            }),
          );

          if (cancelled) return;
          setByPlatform((current) => ({
            ...current,
            [platform]: rows.filter((row): row is CustomerReply => Boolean(row)),
          }));
          setLoaded((current) => ({ ...current, [platform]: true }));
        },
        () => setLoaded((current) => ({ ...current, [platform]: true })),
      );

    const stopLinkedIn = watch("linkedin", "linkedinChats");
    const stopReddit = watch("reddit", "redditChats");

    return () => {
      cancelled = true;
      stopLinkedIn();
      stopReddit();
    };
  }, [organisationId, workspaceId, contacted]);

  /* ---------------- Approval batch ---------------- */

  const approvalBatchId = dpText(
    ((workspace?.leadApproval && typeof workspace.leadApproval === "object"
      ? workspace.leadApproval
      : {}) as DpRecord).openBatchId,
  );
  const approvalLeads = useMemo(
    () =>
      approvalBatchId
        ? (leads || []).filter(
            (l) => dpText(l.approvalBatchId) === approvalBatchId && dpText(l.approvalStatus) === "pending",
          )
        : [],
    [leads, approvalBatchId],
  );

  useEffect(() => {
    setApprovalRemoved(new Set());
    setApprovalError("");
  }, [approvalBatchId]);

  // Coming from the approval email (?approval=...): scroll to the list.
  useEffect(() => {
    if (!approvalLeads.length || typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).get("approval")) return;
    document.getElementById("sx-approval")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [approvalLeads.length]);

  const toggleApprovalRemoved = (leadId: string) => {
    setApprovalRemoved((current) => {
      const next = new Set(current);
      if (next.has(leadId)) next.delete(leadId);
      else next.add(leadId);
      return next;
    });
  };

  const approveBatch = async () => {
    if (!approvalBatchId || approvalBusy) return;
    setApprovalBusy(true);
    setApprovalError("");
    try {
      const approve = httpsCallable<
        { organisationId: string; workspaceId: string; batchId: string; removedLeadIds: string[] },
        { approvedCount?: number; removedCount?: number }
      >(getFunctions(auth.app, "europe-west3"), "approveLeadApprovalBatch", { timeout: 120_000 });
      const { data } = await approve({
        organisationId,
        workspaceId,
        batchId: approvalBatchId,
        removedLeadIds: Array.from(approvalRemoved),
      });
      const approved = Number(data?.approvedCount || 0);
      setApprovalNotice(
        `Thanks! ${approved} ${approved === 1 ? "person is" : "people are"} approved. Outreach starts now, one request about every 30 minutes.`,
      );
    } catch (error) {
      setApprovalError(error instanceof Error ? error.message : "Could not approve the list. Please try again.");
    } finally {
      setApprovalBusy(false);
    }
  };

  const approvalSettings = (workspace?.leadApproval && typeof workspace.leadApproval === "object"
    ? workspace.leadApproval : {}) as DpRecord;
  const savedApprovalMode = dpText(approvalSettings.mode) === "automatic" ? "automatic" : "each_batch";
  // Opt-in is independent of the approval mode and is OFF until explicitly enabled.
  const weeklyUpdatesEnabled = workspace?.weeklyOutreachUpdates != null &&
    typeof workspace.weeklyOutreachUpdates === "object" &&
    (workspace.weeklyOutreachUpdates as DpRecord).enabled === true;

  const openApprovalModeModal = () => {
    setApprovalModeChoice(savedApprovalMode);
    setWeeklyUpdatesChoice(weeklyUpdatesEnabled);
    setApprovalModeError("");
    setTestEmailResult("");
    setTestEmailError("");
    setApprovalModeOpen(true);
  };

  useEffect(() => {
    if (!approvalModeOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !approvalModeSaving) setApprovalModeOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [approvalModeOpen, approvalModeSaving]);

  const saveApprovalMode = async () => {
    if (!organisationId || !workspaceId || approvalModeSaving) return;
    setApprovalModeSaving(true);
    setApprovalModeError("");
    try {
      // Server-side preference change also releases any previously held
      // prospects and arms the real LinkedIn queue for active workspaces.
      // A browser-only Firestore update could leave old pending leads stuck.
      const save = httpsCallable<
        { organisationId: string; workspaceId: string; mode: "automatic" | "each_batch"; weeklyUpdatesEnabled: boolean },
        { success: boolean; queueWarning?: string }
      >(getFunctions(auth.app, "europe-west3"), "setOutreachEmailPreferences", { timeout: 120_000 });
      const response = await save({
        organisationId,
        workspaceId,
        mode: approvalModeChoice,
        weeklyUpdatesEnabled: weeklyUpdatesChoice,
      });
      if (!response.data?.success) throw new Error("Could not save outreach email settings.");
      if (response.data.queueWarning) {
        setApprovalModeError(`Settings saved, but outreach cannot resume yet: ${response.data.queueWarning}`);
      } else {
        setApprovalModeOpen(false);
      }
    } catch (error) {
      setApprovalModeError(error instanceof Error ? error.message : "Couldn't save your preference. Please try again.");
    } finally {
      setApprovalModeSaving(false);
    }
  };

  const sendAdminEmailTest = async (type: "first_list" | "next_batch" | "weekly_update") => {
    if (!canTestCustomerEmails || testEmailSending || !organisationId || !workspaceId) return;
    setTestEmailSending(type);
    setTestEmailResult("");
    setTestEmailError("");
    try {
      const fn = httpsCallable<
        { organisationId: string; workspaceId: string; type: "first_list" | "next_batch" | "weekly_update" },
        { success: boolean; sentTo: string }
      >(getFunctions(auth.app, "europe-west3"), "sendOutreachEmailTest", { timeout: 45_000 });
      const response = await fn({ organisationId, workspaceId, type });
      if (!response.data?.success) throw new Error("The email service didn't confirm delivery.");
      setTestEmailResult(`Email accepted for delivery to ${response.data.sentTo}. Check your inbox.`);
    } catch (error) {
      setTestEmailError(error instanceof Error ? error.message : "Couldn't send the email.");
    } finally {
      setTestEmailSending(null);
    }
  };

  /* ---------------- Replies (one row per person) ---------------- */

  const all = useMemo(() => {
    const recent = [...byPlatform.linkedin, ...byPlatform.reddit].sort((a, b) => b.atMs - a.atMs);
    const people = new Map<string, CustomerReply>();
    for (const reply of recent) {
      const key = `${reply.platform}:${reply.name.trim().toLowerCase() || reply.chatId}`;
      if (!people.has(key)) people.set(key, reply);
    }
    return [...people.values()];
  }, [byPlatform]);
  const repliesLoading = !loaded.linkedin || !loaded.reddit;
  const replySignals = sxAnalyzeReplySignals(all);
  const searchKey = replySearch.trim().toLowerCase();
  const visible = all.filter(
    (row) =>
      (filter === "all" || row.platform === filter) &&
      (statusFilter === "all" || sxStatusOf(row) === statusFilter) &&
      `${row.name} ${row.text} ${row.headline}`.toLowerCase().includes(searchKey),
  );
  // Conversations our team still has to answer. Closed "not interested" ones don't count.
  const waitingCount = all.filter((row) => sxStatusOf(row) === "waiting").length;
  const handledCount = all.length - waitingCount;
  /*
   * Interested = the reply itself shows interest (not just a saved "intent" tag,
   * which is usually empty), or the lead was marked interested / qualified / meeting.
   */
  const NOT_INTERESTED = SX_NOT_INTERESTED;
  const INTERESTED = SX_INTERESTED;
  const isInterestedReply = (row: CustomerReply) => sxStatusOf(row) === "interested";
  const interestedFromLeads = (leads || []).filter((l) =>
    /interested|qualified|meeting|booked/.test(String(l.outreachStatus || "").toLowerCase()) &&
    !/not[_ ]interested/.test(String(l.outreachStatus || "").toLowerCase())).length;
  const interestedCount = Math.min(all.length || interestedFromLeads,
    Math.max(all.filter(isInterestedReply).length, interestedFromLeads));
  const handledPct = all.length ? Math.round((handledCount / all.length) * 100) : 0;

  /* ---------------- Outreach view model ---------------- */

  const view = useMemo(() => {
    const ws = workspace || {};
    const everyone = leads || [];
    const status = (l: DpRecord) => dpText(l.outreachStatus).toLowerCase();
    const sentAt = (l: DpRecord) =>
      dpMillis(l.linkedinInviteSentAt) ||
      dpMillis(l.outreachSentAt) ||
      dpMillis(l.manualConnectionRequestSentAt) ||
      dpMillis(l.dmSentAt) ||
      dpMillis(l.linkedinFirstMessageSentAt);
    const foundAt = (l: DpRecord) =>
      Math.max(dpMillis(l.createdAt), dpMillis(l.discoveredAt), dpMillis(l.foundAt), Number(l.foundAtMs || 0));

    // Removed leads are internal: customers only see the list that's left.
    const isRemoved = (l: DpRecord) => l.excluded === true || status(l) === "excluded";
    const inList = everyone.filter((l) => !isRemoved(l));
    // Anyone we actually contacted counts, even if removed from the list later.
    const sent = everyone.filter((l) => {
      const s = status(l);
      return (
        sentAt(l) > 0 ||
        Boolean(dpMillis(l.everContactedAt)) ||
        l.linkedinPreviouslyInvited === true ||
        (DP_SENT.test(s) && !/^not[_ ]|excluded|failed|sending|needs/.test(s))
      );
    });
    const accepted = sent.filter(
      (l) => DP_ACCEPTED.test(status(l)) || dpMillis(l.linkedinConnectedAt) > 0 || dpMillis(l.connectionAcceptedAt) > 0,
    );
    const interestedLeads = everyone.filter((l) => DP_INTERESTED.test(status(l)));

    const platformValues = everyone.map((l) => dpText(l.platform || l.sourcePlatform || l.source).toLowerCase());
    const hasReddit = platformValues.some((p) => p.includes("reddit"));
    const hasLinkedIn = platformValues.some((p) => p.includes("linkedin"));
    const channel =
      hasReddit && hasLinkedIn ? "LinkedIn and Reddit" : hasReddit ? "Reddit" : hasLinkedIn ? "LinkedIn" : "your connected channels";

    const stagesDone = (ws.researchStages && typeof ws.researchStages === "object"
      ? ws.researchStages
      : {}) as DpRecord;
    const firstOpen = DP_STAGES.findIndex((s) => !dpMillis(stagesDone[s.key]));
    const currentIndex = firstOpen === -1 ? DP_STAGES.length - 1 : firstOpen;
    const lastFoundAt = inList.reduce((max, l) => Math.max(max, foundAt(l)), 0);
    const actualRequestCount = Math.max(sent.length, queueMetrics?.sentCount ?? 0);
    const lastSentAt = Math.max(
      sent.reduce((max, l) => Math.max(max, sentAt(l)), 0),
      queueMetrics?.lastSuccessfulSentAtMs ?? 0,
    );

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const foundToday = inList.filter((l) => foundAt(l) >= todayStart.getTime()).length;
    const sentToday = sent.filter((l) => sentAt(l) >= todayStart.getTime()).length;
    // Week starts Monday 00:00 (local time).
    const weekStart = new Date(todayStart);
    weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
    const sentThisWeek = sent.filter((l) => sentAt(l) >= weekStart.getTime()).length;

    const stageText: Record<string, string> = {
      leadsFound: everyone.length ? `${everyone.length} people found for you` : "Finding prospects",
      qualityControl: "Prospect list and message checked",
      approval: dpMillis(stagesDone.approval) ? "Approved by you" : "Waiting for your approval",
      outreach: actualRequestCount ? `${actualRequestCount} people contacted` : "Begins after approval",
    };

    const route = DP_STAGES.map((s, i) => {
      const doneAt = dpMillis(stagesDone[s.key]);
      const state: "done" | "current" | "upcoming" = doneAt ? "done" : i === firstOpen ? "current" : "upcoming";
      const atMs =
        doneAt ||
        (state === "current" && s.key === "leadsFound" ? lastFoundAt : 0) ||
        (state === "current" && s.key === "outreach" ? lastSentAt : 0);
      return { ...s, state, atMs, text: stageText[s.key] };
    });

    const profile = (ws.businessProfile && typeof ws.businessProfile === "object"
      ? ws.businessProfile
      : {}) as DpRecord;
    const who = dpList(profile.targetCustomers)[0] || "";
    const places = dpList(profile.targetLocations).length
      ? dpList(profile.targetLocations)
      : dpList(profile.countries).length
        ? dpList(profile.countries)
        : dpList(profile.targetCountries);

    // Cumulative outreach for the last 30 days. Undated sends (status only or
    // queue-only records) are counted in the baseline so the end equals the total.
    const days = 30;
    const dayEnds = Array.from({ length: days }, (_, i) => {
      const d = new Date(todayStart);
      d.setDate(d.getDate() - (days - 1 - i) + 1);
      return d.getTime();
    });
    const datedSends = sent.map(sentAt).filter((ms) => ms > 0);
    const baseline = Math.max(0, actualRequestCount - datedSends.length);
    const cumulative = dayEnds.map((end) => baseline + datedSends.filter((ms) => ms < end).length);

    const contactedAvatars = [...sent]
      .sort((a, b) => sentAt(b) - sentAt(a))
      .map((l) => ({ id: String(l.id), src: sxPersonAvatar(l), name: sxPersonName(l) }))
      .sort((a, b) => Number(Boolean(b.src)) - Number(Boolean(a.src)))
      .slice(0, 3);

    const recentLeads = [...inList].sort((a, b) => foundAt(b) - foundAt(a)).slice(0, 7);

    return {
      key: DP_STAGES[currentIndex].key,
      progressPct: firstOpen === -1 ? 100 : Math.round(((currentIndex + 0.5) / DP_STAGES.length) * 100),
      leadsFound: everyone.length,
      inListCount: inList.length,
      contacted: actualRequestCount,
      accepted: accepted.length,
      interestedLeads: interestedLeads.length,
      foundToday,
      sentToday,
      sentThisWeek,
      channel,
      hasLinkedIn,
      hasReddit,
      who,
      places: places.join(", "),
      route,
      cumulative,
      contactedAvatars,
      recentLeads,
      waiting: Math.max(0, inList.length - sent.filter((l) => inList.includes(l)).length),
      lastActivityAt: Math.max(lastSentAt, lastFoundAt),
      missingLeadRecords: Math.max(0, (queueMetrics?.sentCount ?? 0) - sent.length),
      companyName:
        dpText(ws.companyName) || dpText(ws.businessName) || dpText(profile.companyName) || dpText(ws.name) || "Bantico",
      logoUrl: dpText(profile.logoUrl) || dpText(ws.logoUrl),
    };
  }, [workspace, leads, queueMetrics]);

  /* Account health: same calculation as the Account health page (computeAccountHealth). */
  const [profileTrustScore, setProfileTrustScore] = useState<number | null>(null);
  const [accountPlan, setAccountPlan] = useState<AhPlan | null>(null);
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;
    getDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "integrations", "linkedin"))
      .then((snap) => {
        const data = (snap.data() || {}) as Record<string, unknown>;
        const score = Number((data.profileTrust as { score?: unknown } | undefined)?.score);
        const isPlan = (v: unknown): v is AhPlan => typeof v === "string" && v in AH_LIMITS;
        if (cancelled) return;
        setProfileTrustScore(Number.isFinite(score) ? score : null);
        setAccountPlan(isPlan(data.accountPlanOverride) ? data.accountPlanOverride : isPlan(data.accountPlan) ? data.accountPlan : null);
      })
      .catch(() => { if (!cancelled) { setProfileTrustScore(null); setAccountPlan(null); } });
    return () => { cancelled = true; };
  }, [organisationId, workspaceId]);

  const health = useMemo(() => computeAccountHealth({
    leads: (leads || []) as Record<string, unknown>[],
    replies: all.map((row) => ({ platform: row.platform, text: row.text, intent: row.interested ? "interested" : "" })),
    plan: accountPlan, profileTrustScore,
  }), [leads, all, accountPlan, profileTrustScore]);

  /* ---------------- Agents (live, from the workspace Agents collection) ---------------- */
  const [agents, setAgents] = useState<DpRecord[] | null>(null);
  // GTM plan: the next step the customer ticked (before starting it).
  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    setAgents(null);
    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Agents"),
      (snap) => setAgents(snap.docs.map((d) => ({ id: d.id, ...(d.data() as DpRecord) }))),
      () => setAgents([]),
    );
  }, [organisationId, workspaceId]);

  /* Visitors-style overview: period picker, highlighted line, dated milestones. */
  const [period, setPeriod] = useState<VzPeriod>("30d");
  const [periodOpen, setPeriodOpen] = useState(false);
  const [focusStage, setFocusStage] = useState<VzStage | null>(null);
  const vzEvents = useMemo(() => {
    const out: { stage: VzStage | "discovered"; at: number }[] = [];
    for (const l of leads || []) {
      const found = Math.max(dpMillis(l.createdAt), dpMillis(l.discoveredAt), dpMillis(l.foundAt), Number(l.foundAtMs || 0));
      if (found > 0 && l.excluded !== true) out.push({ stage: "discovered", at: found });
      const sentAt = dpMillis(l.linkedinInviteSentAt) || dpMillis(l.outreachSentAt) || dpMillis(l.manualConnectionRequestSentAt) ||
        dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt);
      if (sentAt > 0) out.push({ stage: "contacted", at: sentAt });
      const acceptedAt = dpMillis(l.linkedinConnectedAt) || dpMillis(l.connectionAcceptedAt);
      if (acceptedAt > 0) out.push({ stage: "accepted", at: acceptedAt });
    }
    for (const r of all) {
      if (r.atMs > 0) out.push({ stage: "replied", at: r.atMs });
      if (r.atMs > 0 && sxStatusOf(r) === "interested") out.push({ stage: "interested", at: r.atMs });
    }
    return out.filter((e) => e.at <= Date.now() + 60_000);
  }, [leads, all]);

  if (!workspace || !leads) {
    return (
      <div className="lf-page">
        <style dangerouslySetInnerHTML={{ __html: LF_CSS }} />
        <div className="lf-wrap">
          <div className="lf-skel" style={{ height: 44, width: 320 }} />
          <div className="lf-skel" style={{ height: 96 }} />
          <div className="lf-skel" style={{ height: 220 }} />
        </div>
      </div>
    );
  }

  const hero = DP_HERO[view.key];

  // Meetings only count leads explicitly marked as booked (no guessing from message text).
  const meetingsCount = (leads || []).filter((l) => {
    const s = dpText(l.outreachStatus).toLowerCase();
    return /meeting|booked/.test(s) && !/not[_ ]/.test(s);
  }).length;

  /* Period maths: counts inside the selected period vs the period before (dated records only). */
  const DAY_MS = 24 * 60 * 60 * 1000;
  const todayStart = (() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); })();
  const earliestDay = vzEvents.length ? Math.min(...vzEvents.map((e) => e.at)) : todayStart;
  const HOUR_MS = 60 * 60 * 1000;
  const tomorrowStart = todayStart + DAY_MS;
  const nowDate = new Date(todayStart);
  const weekStart = todayStart - ((nowDate.getDay() + 6) % 7) * DAY_MS; // Monday
  const monthStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1).getTime();
  const yearStart = new Date(nowDate.getFullYear(), 0, 1).getTime();
  const [periodStart, periodEnd] = ((): [number, number] => {
    switch (period) {
      case "today": return [todayStart, tomorrowStart];
      case "yesterday": return [todayStart - DAY_MS, todayStart];
      case "week": return [weekStart, tomorrowStart];
      case "month": return [monthStart, tomorrowStart];
      case "year": return [yearStart, tomorrowStart];
      case "7d": return [todayStart - 6 * DAY_MS, tomorrowStart];
      case "30d": return [todayStart - 29 * DAY_MS, tomorrowStart];
      case "6m": return [todayStart - 182 * DAY_MS, tomorrowStart];
      case "12m": return [todayStart - 364 * DAY_MS, tomorrowStart];
      default: return [Math.min(todayStart - 6 * DAY_MS, new Date(earliestDay).setHours(0, 0, 0, 0)), tomorrowStart];
    }
  })();
  const periodLength = periodEnd - periodStart;
  const prevStart = periodStart - periodLength;
  // Hours for a single day, days up to ~3 months, weeks for longer periods.
  const stepMs = periodLength <= DAY_MS ? HOUR_MS : periodLength <= 92 * DAY_MS ? DAY_MS : 7 * DAY_MS;
  const countIn = (stage: VzStage | "discovered", from: number, to: number) =>
    vzEvents.filter((e) => e.stage === stage && e.at >= from && e.at < to).length;
  const allTime: Record<VzStage | "discovered", number> = {
    discovered: view.leadsFound,
    contacted: view.contacted,
    accepted: view.accepted,
    replied: Math.max(all.length, health.replied),
    interested: interestedCount,
  };
  const statCards = (["discovered", "contacted", "accepted", "replied", "interested"] as const).map((stage) => {
    const cur = countIn(stage, periodStart, periodEnd);
    const prev = countIn(stage, prevStart, periodStart);
    const change = period === "all" ? null : prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? "new" as const : 0;
    return {
      stage,
      label: VZ_LABEL[stage],
      color: stage === "discovered" ? "" : VZ_COLORS[stage],
      value: period === "all" ? allTime[stage] : cur,
      change,
    };
  });
  const chartDates = Array.from({ length: Math.max(1, Math.ceil(periodLength / stepMs)) }, (_, i) => periodStart + i * stepMs);
  const chartSeries = (["contacted", "accepted", "replied", "interested"] as const).map((stage) => ({
    stage,
    label: VZ_LABEL[stage],
    color: VZ_COLORS[stage],
    values: chartDates.map((at) => countIn(stage, at, Math.min(at + stepMs, periodEnd))),
  }));

  /* Sent per day, last 30 days (small bars in the "sent today" card). */
  const sentPerDay = Array.from({ length: 30 }, (_, i) => {
    const day = todayStart - (29 - i) * DAY_MS;
    return { day, count: countIn("contacted", day, day + DAY_MS) };
  });
  const sentPerDayMax = Math.max(1, ...sentPerDay.map((d) => d.count));

  /* Reporting cards: who we found, and how outreach is converting. */
  const prospectBreakdown = (() => {
    // Count leads per label; `icon` keeps the first logo/flag seen for that label.
    const tally = (pick: (l: DpRecord) => string, icon?: (l: DpRecord) => VzRow["icon"]): VzRow[] => {
      const counts = new Map<string, { value: number; icon?: VzRow["icon"] }>();
      for (const l of leads) {
        if (l.excluded === true) continue;
        const key = pick(l);
        if (!key) continue;
        const cur = counts.get(key);
        if (cur) {
          cur.value += 1;
          if (!cur.icon && icon) cur.icon = icon(l);
        } else counts.set(key, { value: 1, icon: icon ? icon(l) : undefined });
      }
      return [...counts.entries()]
        .sort((a, b) => b[1].value - a[1].value || a[0].localeCompare(b[0]))
        .slice(0, 25)
        .map(([label, v]) => ({ label, value: v.value, icon: v.icon }));
    };
    const domainOf = (l: DpRecord) => vzDomain(dpText(l.companyDomain) || dpText(l.companyWebsite) || dpText(l.website) || dpText(l.companyUrl));
    const role = (l: DpRecord) =>
      vzRoleGroup(dpText(l.jobTitle) || dpText(l.headline).split(/\s+(?:at|@)\s+|\s*[|·•,]\s*/i)[0]);
    return {
      roles: (() => {
        // Titles that fit no group and only one person has go into "Other", so the list stays readable.
        const rows = tally(role);
        const known = (label: string) => VZ_ROLE_GROUPS.has(label) || /^Head of |Manager$/.test(label);
        const other = rows.filter((r) => r.value === 1 && !known(r.label)).length;
        const kept = rows.filter((r) => !(r.value === 1 && !known(r.label)));
        return other ? [...kept, { label: "Other", value: other }] : kept;
      })(),
      companies: tally((l) => dpText(l.companyName), (l) => {
        const domain = domainOf(l);
        return domain ? { logo: crLogo(domain), letter: dpText(l.companyName) } : { company: dpText(l.companyName), letter: dpText(l.companyName) };
      }),
      countries: tally((l) => vzCountry(dpText(l.location)).name, (l) => ({ flag: vzCountry(dpText(l.location)).code })),
      cities: tally((l) => vzCity(dpText(l.location)), (l) => ({ flag: vzCountry(dpText(l.location)).code })),
    };
  })();
  const pct = (a: number, b: number) => (b > 0 ? `${Math.min(100, Math.round((a / b) * 100))}%` : "");
  const replyCounts = { interested: 0, waiting: 0, handled: 0, declined: 0 } as Record<SxStatus, number>;
  for (const r of all) replyCounts[sxStatusOf(r)] += 1;
  const rate = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
  const channelCounts = new Map<string, number>();
  for (const r of all) {
    const label = r.platform === "reddit" ? "Reddit" : "LinkedIn";
    channelCounts.set(label, (channelCounts.get(label) || 0) + 1);
  }
  const resultRows: { funnel: VzRow[]; rates: VzRow[]; replies: VzRow[]; channels: VzRow[] } = {
    rates: [
      { label: "Acceptance rate", value: rate(allTime.accepted, allTime.contacted), display: `${rate(allTime.accepted, allTime.contacted)}%`, color: VZ_COLORS.accepted },
      { label: "Reply rate", value: rate(allTime.replied, allTime.contacted), display: `${rate(allTime.replied, allTime.contacted)}%`, color: VZ_COLORS.replied },
      { label: "Interested rate", value: rate(allTime.interested, allTime.replied), display: `${rate(allTime.interested, allTime.replied)}%`, color: VZ_COLORS.interested, hint: "of replies" },
      { label: "Meeting rate", value: rate(meetingsCount, allTime.replied), display: `${rate(meetingsCount, allTime.replied)}%`, hint: "of replies" },
    ],
    channels: [...channelCounts.entries()].sort((a, b) => b[1] - a[1]).map(([label, value]) => ({ label, value, href: inboxBase })),
    funnel: [
      { label: "Discovered", value: allTime.discovered },
      { label: "Contacted", value: allTime.contacted, color: VZ_COLORS.contacted, hint: pct(allTime.contacted, allTime.discovered) },
      { label: "Accepted", value: allTime.accepted, color: VZ_COLORS.accepted, hint: pct(allTime.accepted, allTime.contacted) },
      { label: "Replied", value: allTime.replied, color: VZ_COLORS.replied, hint: pct(allTime.replied, allTime.accepted || allTime.contacted) },
      { label: "Interested", value: allTime.interested, color: VZ_COLORS.interested, hint: pct(allTime.interested, allTime.replied) },
      { label: "Meetings", value: meetingsCount, hint: pct(meetingsCount, allTime.interested) },
    ],
    replies: (["interested", "waiting", "handled", "declined"] as const)
      .map((k) => ({ label: SX_STATUS_LABEL[k], value: replyCounts[k], href: inboxBase }))
      .filter((r) => r.value > 0),
  };

  // Daily pace: ~1 request every 30 minutes keeps the LinkedIn account safe.
  const DAILY_TARGET = 28;
  const rowHref = (row: CustomerReply) => `${inboxBase}?lead=${encodeURIComponent(row.chatId)}&channel=${row.platform}`;

  // Plan: free workspaces have weekly reaches; everyone else has no weekly cap.
  const billing = (workspace?.billing && typeof workspace.billing === "object" ? workspace.billing : {}) as DpRecord;
  const planName = String(billing.plan ?? workspace?.plan ?? "").toLowerCase();
  const isFreePlan = planName === "free";
  const reachesUsed = Math.min(view.sentThisWeek || 0, FREE_WEEKLY_REACHES);
  const reachesLeft = Math.max(0, FREE_WEEKLY_REACHES - reachesUsed);

  /* Agents: status, problems and what each one is doing, from the agent documents. */
  const agentRows = (agents || [])
    .filter((a) => a.deleted !== true && a.archived !== true)
    .map((a) => {
      const id = String(a.id);
      const type = dpText(a.type).toLowerCase();
      const prospecting = (a.prospecting && typeof a.prospecting === "object" ? a.prospecting : {}) as DpRecord;
      const rawStatus = (dpText(prospecting.status) || dpText(a.status)).toLowerCase();
      const lastError = dpText(a.lastError) || dpText(prospecting.lastError) || dpText(prospecting.error);
      const state: "running" | "paused" | "error" =
        lastError || /error|failed|blocked|disconnected/.test(rawStatus)
          ? "error"
          : a.active === true || /running|active|live/.test(rawStatus)
            ? "running"
            : "paused";
      const sources = dpList(a.sources).map((s) => s.toLowerCase());
      const lastRunAt = Math.max(
        dpMillis(prospecting.lastRunAt), dpMillis(a.lastRunAt), dpMillis(prospecting.updatedAt), dpMillis(a.updatedAt),
      );
      return {
        id,
        name: dpText(a.name) || (type === "followups" ? "Reply Agent" : type === "icp" ? "Prospect Finder" : "Agent"),
        kind: type === "followups" ? "Reply Agent" : type === "icp" ? "Prospect Finder" : "",
        sources,
        state,
        detail: lastError || dpText(prospecting.statusDetail) || dpText(a.statusDetail) || "",
        lastRunAt,
      };
    })
    .sort((x, y) => ({ error: 0, running: 1, paused: 2 }[x.state] - { error: 0, running: 1, paused: 2 }[y.state]) || y.lastRunAt - x.lastRunAt);
  /*
   * Reports: one per ICP we tested (each Prospect Finder agent). Leads are matched to the agent by
   * agentId (or the older field names below) or by the market the agent was started from.
   */
  const icpReports = (agents || [])
    .filter((a) => a.deleted !== true && a.archived !== true && dpText(a.type).toLowerCase() === "icp")
    .map((a) => {
      const id = String(a.id);
      const marketId = dpText(a.marketId);
      const mine = leads.filter((l) =>
        [l.agentId, l.icpAgentId, l.sourceAgentId, l.foundByAgentId, l.prospectingAgentId].some((v) => dpText(v) === id) ||
        Boolean(marketId && dpText(l.marketId) === marketId),
      );
      const contacted = mine.filter((l) =>
        dpMillis(l.linkedinInviteSentAt) || dpMillis(l.outreachSentAt) || dpMillis(l.manualConnectionRequestSentAt) ||
        dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt) || dpMillis(l.everContactedAt),
      ).length;
      const statusOf = (l: DpRecord) => dpText(l.outreachStatus || l.status).toLowerCase();
      const accepted = mine.filter((l) =>
        dpMillis(l.linkedinConnectedAt) || dpMillis(l.connectionAcceptedAt) ||
        l.linkedinConnectionAccepted === true ||
        dpText(l.linkedinConnectionRequestStatus).toLowerCase() === "accepted" ||
        DP_ACCEPTED.test(statusOf(l)),
      ).length;
      // Age of the test = first request we actually sent, not when the agent was created.
      const sentTimes = mine
        .map((l) => dpMillis(l.linkedinInviteSentAt) || dpMillis(l.outreachSentAt) || dpMillis(l.manualConnectionRequestSentAt) ||
          dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt))
        .filter((ms) => ms > 0);
      const firstSentAt = sentTimes.length ? Math.min(...sentTimes) : 0;
      const agentSources = dpList(a.sources).map((v) => v.toLowerCase());
      const linkedin = !agentSources.length || agentSources.includes("linkedin");
      const replied = mine.filter((l) => /repl|interested|meeting|booked/.test(statusOf(l))).length;
      const interested = mine.filter((l) => /interested|meeting|booked/.test(statusOf(l)) && !/not[_ ]interested/.test(statusOf(l))).length;
      const startedAt = dpMillis(a.createdAt);
      // Every market test runs 60 days; LinkedIn replies usually arrive after 2-4 weeks.
      const day = startedAt ? Math.min(MT_TEST_DAYS, Math.max(1, Math.floor((Date.now() - startedAt) / DAY_MS) + 1)) : 0;
      const verdict = mtVerdictOf({ contacted, accepted, replied, interested, firstSentAt, linkedin });
      return {
        id,
        name: dpText(a.marketName) || dpText(a.name) || "Market test",
        detail: dpText(a.prospecting && typeof a.prospecting === "object" ? (a.prospecting as DpRecord).statusDetail : "") || dpText(a.statusDetail),
        contacted, accepted, replied, interested,
        day, verdict,
        leadIds: mine.map((l) => String(l.id)),
        ready: contacted >= VZ_REPORT_MIN_CONTACTED,
        href: linkTo(`/reports/${encodeURIComponent(id)}`),
        startedAt,
      };
    })
    .sort((x, y) => MT_VERDICT[x.verdict].rank - MT_VERDICT[y.verdict].rank || y.contacted - x.contacted || y.startedAt - x.startedAt);

  const planTests = buildGtmPlan(agents || [], leads, linkTo, new Set(all.map((r) => planNameKey(r.name)).filter(Boolean)));
  const liveTests = planTests.filter((t) => t.running).sort((x, y) => y.contacted - x.contacted);
  const recentTests = [...planTests].sort((x, y) => (y.lastSentAt || y.firstSentAt) - (x.lastSentAt || x.firstSentAt)).slice(0, 4);
  const planNext = planOptions(planTests, suggestedMarkets[0] || null);
  const startPlanOption = (o: PlanOption) => {
    if (o.kind === "audience" && o.marketId) {
      const params = new URLSearchParams({ start: "find-customers", marketId: o.marketId, market: o.market || "", roles: o.roles || "" });
      if (o.company) params.set("company", o.company);
      window.location.assign(`${linkTo("/agents")}?${params.toString()}`);
      return;
    }
    if (o.kind === "email" || o.kind === "message" || o.kind === "scale") {
      window.location.assign(`${linkTo("/agents")}?create=true`);
      return;
    }
  };

  /*
   * Who replies: reply rate per role / country across everyone we contacted.
   * Small groups show "Not enough data" instead of a misleading percentage.
   */
  const whoReplies = (() => {
    const statusOf = (l: DpRecord) => dpText(l.outreachStatus || l.status).toLowerCase();
    const wasContacted = (l: DpRecord) => Boolean(
      dpMillis(l.linkedinInviteSentAt) || dpMillis(l.outreachSentAt) || dpMillis(l.manualConnectionRequestSentAt) ||
      dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt) || dpMillis(l.everContactedAt),
    );
    const didReply = (l: DpRecord) =>
      /repl|interested|meeting|booked/.test(statusOf(l)) || Boolean(dpMillis(l.lastReplyAt) || dpMillis(l.lastIncomingMessageAt) || dpMillis(l.repliedAt));
    const contactedLeads = leads.filter((l) => l.excluded !== true && wasContacted(l));
    const rates = (pick: (l: DpRecord) => string, icon?: (l: DpRecord) => VzRow["icon"]): VzRow[] => {
      const groups = new Map<string, { contacted: number; replied: number; icon?: VzRow["icon"] }>();
      for (const l of contactedLeads) {
        const key = pick(l);
        if (!key) continue;
        const g = groups.get(key) || { contacted: 0, replied: 0, icon: icon ? icon(l) : undefined };
        g.contacted += 1;
        if (didReply(l)) g.replied += 1;
        groups.set(key, g);
      }
      return [...groups.entries()]
        .map(([label, g]) => {
          const enough = g.contacted >= MT_MIN_SLICE;
          const r = rate(g.replied, g.contacted);
          return {
            label,
            icon: g.icon,
            value: enough ? r : 0,
            display: enough ? `${r}%` : "–",
            hint: `${g.replied}/${g.contacted}`,
            enough,
            contacted: g.contacted,
          };
        })
        .sort((x, y) => Number(y.enough) - Number(x.enough) || y.value - x.value || y.contacted - x.contacted)
        .slice(0, 25)
        .map(({ label, icon: i, value, display, hint }) => ({ label, icon: i, value, display, hint }));
    };
    const role = (l: DpRecord) =>
      vzRoleGroup(dpText(l.jobTitle) || dpText(l.headline).split(/\s+(?:at|@)\s+|\s*[|·•,]\s*/i)[0]);
    return {
      roles: rates(role),
      countries: rates((l) => vzCountry(dpText(l.location)).name, (l) => ({ flag: vzCountry(dpText(l.location)).code })),
      markets: icpReports.map((r) => {
        const enough = r.contacted >= MT_MIN_SLICE;
        return {
          label: r.name,
          value: enough ? rate(r.replied, r.contacted) : 0,
          display: enough ? `${rate(r.replied, r.contacted)}%` : "–",
          hint: `${r.replied}/${r.contacted}`,
          href: r.href,
        };
      }),
    };
  })();
  const agentErrors = agentRows.filter((a) => a.state === "error");
  const pausedAgents = agentRows.filter((a) => a.state === "paused");
  const runningAgents = agentRows.filter((a) => a.state === "running");

  // Interested people still waiting for an answer: the only conversations the dashboard surfaces.
  const interestedWaiting = all.filter((row) => sxStatusOf(row) === "interested" && row.answeredBy === "waiting");

  /* Everything the customer has to act on, most urgent first. */
  type Need = { key: string; tone: "warn" | "action"; title: string; detail: string; href?: string; onClick?: () => void; count?: number };
  const needs: Need[] = [];
  if (connected.linkedin === false) {
    needs.push({ key: "linkedin", tone: "warn", title: "LinkedIn is disconnected", detail: "Outreach is paused until LinkedIn is connected again.", href: integrationsHref });
  }
  agentErrors.forEach((a) => needs.push({
    key: `agent-${a.id}`, tone: "warn", title: `${a.name} needs attention`, detail: a.detail || "This agent stopped with an error.", href: linkTo(`/agents?agent=${encodeURIComponent(a.id)}`),
  }));
  if (isFreePlan && reachesLeft === 0) {
    needs.push({ key: "plan", tone: "warn", title: "Weekly free reaches used", detail: "Outreach continues on Monday, or right away with Premium.", href: UPGRADE_HREF });
  }
  health.warnings.slice(0, 1).forEach((w, i) => needs.push({ key: `health-${i}`, tone: "warn", title: "LinkedIn account limit", detail: w, href: leadsHref }));
  if (approvalLeads.length) {
    needs.push({
      key: "approval", tone: "action", count: approvalLeads.length - approvalRemoved.size,
      title: "Approve your next prospects", detail: "We only contact them after you approve the list.",
      onClick: () => document.getElementById("lf-approval")?.scrollIntoView({ behavior: "smooth", block: "start" }),
    });
  }
  if (interestedWaiting.length) {
    needs.push({
      key: "interested", tone: "action", count: interestedWaiting.length,
      title: interestedWaiting.length === 1 ? "An interested prospect is waiting" : "Interested prospects are waiting",
      detail: interestedWaiting.slice(0, 3).map((r) => r.name).join(", "),
      href: interestedWaiting.length === 1 ? rowHref(interestedWaiting[0]) : `${inboxBase}?status=interested`,
    });
  }

  // "What Bantico is doing now", from real activity only.
  const nowText =
    connected.linkedin === false
      ? "Paused: LinkedIn is disconnected."
      : view.key === "approval"
        ? "Waiting for your approval before contacting anyone."
        : view.key === "leadsFound" || view.key === "qualityControl"
          ? "Finding and checking prospects that match your target."
          : view.waiting
            ? `Working through ${view.waiting.toLocaleString("en-US")} people on your list.`
            : "Finding new matches and reaching out with your approved settings.";
  const running = connected.linkedin !== false && agentErrors.length === 0 && (runningAgents.length > 0 || view.key === "outreach");


  /* ---------------- Mixpanel-style board data ---------------- */
  const mpHourly = stepMs < DAY_MS;
  const mpLabels = chartDates.map((at) => mpHourly
    ? new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false })
    : new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
  const mpBucketEnd = (at: number) => Math.min(at + stepMs, periodEnd);
  // Clicking a number in the stats row switches this chart (default: contacted).
  const mpStage: VzStage = focusStage || "contacted";
  const mpStageSeries: MpSeries[] = [{
    label: VZ_LABEL[mpStage],
    color: VZ_COLORS[mpStage],
    values: chartDates.map((at) => countIn(mpStage, at, mpBucketEnd(at))),
  }];
  // Reply rate as it builds up over the period (replies so far / people reached so far).
  let mpCumContacted = 0;
  let mpCumReplied = 0;
  const mpReplyRateSeries: MpSeries[] = [{
    label: "Reply rate",
    color: VZ_COLORS.replied,
    values: chartDates.map((at) => {
      mpCumContacted += countIn("contacted", at, mpBucketEnd(at));
      mpCumReplied += countIn("replied", at, mpBucketEnd(at));
      return mpCumContacted ? Math.round((mpCumReplied / mpCumContacted) * 1000) / 10 : 0;
    }),
  }];
  const mpContactedTotal = statCards.find((s) => s.stage === "contacted")?.value || 0;
  const mpRepliedTotal = statCards.find((s) => s.stage === "replied")?.value || 0;
  const mpInterestedTotal = statCards.find((s) => s.stage === "interested")?.value || 0;

  const mpLeadById = new Map(leads.map((l) => [String(l.id), l]));
  const mpSentAt = (l: DpRecord) =>
    dpMillis(l.linkedinInviteSentAt) || dpMillis(l.outreachSentAt) || dpMillis(l.manualConnectionRequestSentAt) ||
    dpMillis(l.dmSentAt) || dpMillis(l.linkedinFirstMessageSentAt);
  const mpReplyAt = (l: DpRecord) => dpMillis(l.lastIncomingMessageAt) || dpMillis(l.lastReplyAt) || dpMillis(l.repliedAt);
  const mpBucketOf = (at: number) =>
    at >= periodStart && at < periodEnd ? Math.min(chartDates.length - 1, Math.floor((at - periodStart) / stepMs)) : -1;

  // Reached per market (top 4 markets, the rest grouped as "Other markets").
  const mpMarketSeries: MpSeries[] = (() => {
    const groups = icpReports.slice(0, 4).map((m) => ({ label: m.name, ids: m.leadIds }));
    if (icpReports.length > 4) groups.push({ label: "Other markets", ids: icpReports.slice(4).flatMap((m) => m.leadIds) });
    return groups.map((g, i) => {
      const values = chartDates.map(() => 0);
      g.ids.forEach((id) => {
        const lead = mpLeadById.get(id);
        const b = lead ? mpBucketOf(mpSentAt(lead)) : -1;
        if (b >= 0) values[b] += 1;
      });
      return { label: g.label, color: MP_PALETTE[i] || MP_PALETTE[4], values };
    });
  })();

  // Replies per role (top 3 roles, the rest grouped as "Other roles").
  const mpRoleSeries: MpSeries[] = (() => {
    const roleOf = (l: DpRecord) =>
      vzRoleGroup(dpText(l.jobTitle) || dpText(l.headline).split(/\s+(?:at|@)\s+|\s*[|·•,]\s*/i)[0]) || "Unknown role";
    const replied = leads
      .filter((l) => l.excluded !== true)
      .map((l) => ({ role: roleOf(l), bucket: mpBucketOf(mpReplyAt(l)) }))
      .filter((r) => r.bucket >= 0);
    const counts = new Map<string, number>();
    replied.forEach((r) => counts.set(r.role, (counts.get(r.role) || 0) + 1));
    const topRoles = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([role]) => role);
    const labelsFor = [...topRoles, ...(counts.size > topRoles.length ? ["Other roles"] : [])];
    return labelsFor.map((label, i) => {
      const values = chartDates.map(() => 0);
      replied.forEach((r) => {
        const key = topRoles.includes(r.role) ? r.role : "Other roles";
        if (key === label) values[r.bucket] += 1;
      });
      return { label, color: label === "Other roles" ? MP_PALETTE[4] : MP_PALETTE[i], values };
    });
  })();

  /* ---------------- Stripe-style "Today" + overview data ---------------- */
  const stHourLabels = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, "0")}:00`);
  const stNowHour = new Date().getHours();
  const stCumulative = (stage: VzStage, from: number) => {
    let c = 0;
    return Array.from({ length: 24 }, (_, h) => {
      c += countIn(stage, from + h * HOUR_MS, from + (h + 1) * HOUR_MS);
      return c;
    });
  };
  const stTodaySeries: MpSeries[] = [
    { label: "Yesterday", color: "#C0C8D2", values: stCumulative("contacted", todayStart - DAY_MS), dashed: true },
    { label: "Today", color: VZ_COLORS.contacted, values: stCumulative("contacted", todayStart).slice(0, stNowHour + 1) },
  ];
  const stToday = (stage: VzStage | "discovered") => countIn(stage, todayStart, todayStart + DAY_MS);
  const stYesterday = (stage: VzStage | "discovered") => countIn(stage, todayStart - DAY_MS, todayStart);

  const stPrevLabel = period === "all" ? "" : "previous period";
  const stOverview = ([
    { stage: "contacted", title: "People reached", color: VZ_COLORS.contacted, href: leadsHref },
    { stage: "accepted", title: "Requests accepted", color: VZ_COLORS.accepted, href: leadsHref },
    { stage: "replied", title: "Replies", color: VZ_COLORS.replied, href: inboxBase },
    { stage: "interested", title: "Interested", color: VZ_COLORS.interested, href: `${inboxBase}?status=interested` },
    { stage: "discovered", title: "Prospects found", color: "#0D7EA0", href: leadsHref },
  ] as const).map((c) => {
    const card = statCards.find((s) => s.stage === c.stage);
    const prev = countIn(c.stage, prevStart, periodStart);
    return {
      ...c,
      value: (card?.value || 0).toLocaleString("en-US"),
      change: card?.change ?? null,
      prev: stPrevLabel ? `${prev.toLocaleString("en-US")} ${stPrevLabel}` : "",
      series: [{
        label: c.title,
        color: c.color,
        values: chartDates.map((at) => countIn(c.stage, at, mpBucketEnd(at))),
      }] as MpSeries[],
    };
  });
  const stPrevContacted = countIn("contacted", prevStart, periodStart);
  const stPrevReplied = countIn("replied", prevStart, periodStart);
  const stReplyRateNow = rate(mpRepliedTotal, mpContactedTotal);
  const stReplyRatePrev = rate(stPrevReplied, stPrevContacted);

  const mxHour = new Date().getHours();
  const mxGreeting = mxHour < 12 ? "Good morning" : mxHour < 18 ? "Good afternoon" : "Good evening";

  return (
    <div className="lf-page">
      <style dangerouslySetInnerHTML={{ __html: SX_CSS }} />
      <style dangerouslySetInnerHTML={{ __html: LF_CSS + HM_CSS }} />

      <div className="lf-wrap mx-wrap">
        {/* Mixpanel home: greeting + status */}
        <div className="mx-head">
          <div>
            <h1 className="mx-h1">{mxGreeting}</h1>
            <p className="mx-sub">
              <span className={`vz-dot ${running ? "on" : agentErrors.length || connected.linkedin === false ? "off" : ""}`} />
              {nowText} · {stToday("contacted").toLocaleString("en-US")} of ~{DAILY_TARGET} sent today
            </p>
          </div>
          <div className="vz-barRight">
            <span className={`vz-status ${running ? "is-on" : "is-warn"}`} title={nowText}>
              <span className="vz-statusDot" />
              {running ? "Running" : agentErrors.length || connected.linkedin === false ? "Needs attention" : hero.label}
            </span>
            <button type="button" className="vz-iconBtn" aria-label="Approval settings" title="Approval settings" onClick={openApprovalModeModal}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
            </button>
          </div>
        </div>

        {/* Things that need the customer (full width now) */}
        <div className="mx-one">
          {/* Needs your attention */}
          <section className="vz-card">
            <div className="vz-cardHead">
              <h2 className="vz-cardTitle">
                {needs.length ? `${needs.length} ${needs.length === 1 ? "thing needs" : "things need"} you` : "Nothing needs you"}
              </h2>
              <Link href={inboxBase} className="vz-pillLink">Inbox<ChevronRight size={14} /></Link>
            </div>
            {needs.length ? (
              <div className="vz-rows">
                {needs.slice(0, 4).map((n) => {
                  const inner = (
                    <>
                      <span className={`vz-rowDot ${n.tone === "warn" ? "warn" : ""}`} />
                      <span className="vz-rowText">
                        <span className="vz-rowTitle">{n.title}</span>
                        <span className="vz-muted vz-small vz-ellipsis">{n.detail}</span>
                      </span>
                      {n.count ? <span className="vz-rowNum">{n.count}</span> : <ChevronRight size={15} className="vz-chev" />}
                    </>
                  );
                  return n.href
                    ? <Link key={n.key} href={n.href} className="vz-row">{inner}</Link>
                    : <button key={n.key} type="button" onClick={n.onClick} className="vz-row">{inner}</button>;
                })}
              </div>
            ) : (
              <p className="vz-body">We&apos;ll show approvals, interested prospects and anything that stops outreach here.</p>
            )}
          </section>

        </div>

        {/* Approval batch (an action, so it stays on the dashboard) */}
        {approvalLeads.length ? (
          <section className="vz-card vz-approval" id="lf-approval">
            <div className="lf-hRow">
              <h2 className="vz-cardTitle">{approvalLeads.length - approvalRemoved.size} people ready for your approval</h2>
              <div className="lf-actions">
                <Link href={leadsHref} className="lf-btn">Review the list</Link>
                <button
                  type="button"
                  className="lf-btn lf-btnSoft"
                  onClick={() => void approveBatch()}
                  disabled={approvalBusy || approvalRemoved.size >= approvalLeads.length}
                >
                  {approvalBusy ? "Approving…" : `Approve ${approvalLeads.length - approvalRemoved.size}`}
                </button>
              </div>
            </div>
            <div className="lf-box">
              {approvalLeads.map((l) => {
                const id = String(l.id);
                const removed = approvalRemoved.has(id);
                const name = sxPersonName(l);
                const role = [dpText(l.jobTitle) || dpText(l.headline), dpText(l.companyName)].filter(Boolean).join(" · ");
                const place = dpText(l.location).replace(/,\s*United States$/i, "");
                const profileUrl = dpText(l.linkedinProfileUrl) || dpText(l.profileUrl) || dpText(l.linkedinUrl);
                return (
                  <div className={`lf-row lf-personRow ${removed ? "is-removed" : ""}`} key={id}>
                    <SxTile src={sxPersonAvatar(l)} name={name} />
                    <span className="lf-needText">
                      {profileUrl
                        ? <a className="lf-strong lf-ellipsis" href={profileUrl} target="_blank" rel="noopener noreferrer">{name}</a>
                        : <span className="lf-strong lf-ellipsis">{name}</span>}
                      <span className="lf-muted lf-ellipsis">{role || "LinkedIn member"}</span>
                    </span>
                    {place ? <span className="lf-chip lf-hideSm">{place}</span> : null}
                    <button type="button" className="lf-chip lf-chipBtn" onClick={() => toggleApprovalRemoved(id)} disabled={approvalBusy}>
                      {removed ? "Undo" : "Remove"}
                    </button>
                  </div>
                );
              })}
            </div>
            {approvalError ? <p className="lf-error">{approvalError}</p> : null}
            {approvalNotice ? <p className="lf-muted">{approvalNotice}</p> : null}
            <p className="lf-muted lf-small">
              {approvalRemoved.size
                ? `${approvalRemoved.size} removed, they won't be contacted.`
                : "After approval, one request goes out about every 30 minutes."}
            </p>
          </section>
        ) : null}

        {/* Running now: the live test, like Vercel's Production Deployment card */}
        <section className="mx-section">
          <div className="hm-card">
            <div className="hm-cardHead">
              <h2 className="hm-title">{liveTests.length ? "Running now" : "Nothing running"}</h2>
              <span className="hm-actions">
                {liveTests[0] ? <Link href={liveTests[0].href} className="hm-btn">Open test</Link> : null}
                <Link href={linkTo("/gtm-history")} className="hm-btn">GTM History</Link>
              </span>
            </div>
            {liveTests[0] ? (() => {
              const t = liveTests[0];
              const pctOf = (n: number) => (t.contacted ? `${Math.round((n / t.contacted) * 1000) / 10}%` : "–");
              return (
                <>
                  <div className={`hm-body${t.message ? "" : " is-solo"}`}>
                    {t.message ? (
                      <div className="hm-preview">
                        <span className="hm-k">{t.messageLabel}</span>
                        <p className="hm-msg">{t.message}</p>
                      </div>
                    ) : null}
                    <div className="hm-meta">
                      <div className="hm-field">
                        <span className="hm-k">Test</span>
                        <Link href={t.href} className="hm-name">{t.name}</Link>
                      </div>
                      <div className="hm-grid">
                        <div className="hm-field"><span className="hm-k">Status</span>
                          <span className="hm-v"><i className="hm-dot is-live" aria-hidden="true" />Running<span className={`hm-verdict is-${t.verdict}`}>{HM_VERDICT[t.verdict]}</span></span></div>
                        <div className="hm-field"><span className="hm-k">Started</span><span className="hm-v">{t.firstSentAt ? new Date(t.firstSentAt).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "–"}</span></div>
                        <div className="hm-field"><span className="hm-k">Reached</span><span className="hm-v">{t.contacted.toLocaleString("en-US")}{t.channels.includes("linkedin") ? <span className="hm-dim">{pctOf(t.accepted)} accepted</span> : null}</span></div>
                        <div className="hm-field"><span className="hm-k">Replied</span><span className="hm-v">{t.replied}<span className="hm-dim">{pctOf(t.replied)}</span></span></div>
                      </div>
                      {t.roles ? <div className="hm-field"><span className="hm-k">Audience</span><span className="hm-v hm-wrap">{t.roles}</span></div> : null}
                    </div>
                  </div>
                  <div className="hm-foot">
                    <span>{planWhy(t)}</span>
                    {liveTests.length > 1 ? (
                      <span className="hm-also">Also running: {liveTests.slice(1).map((o, i) => (
                        <React.Fragment key={o.id}>{i ? ", " : ""}<Link href={o.href}>{o.name}</Link></React.Fragment>
                      ))}</span>
                    ) : null}
                  </div>
                </>
              );
            })() : (
              <p className="hm-empty">No test is running. Pick the next one below to keep learning.</p>
            )}
          </div>

          {/* Three cards, like Vercel's checklist / observability / analytics row */}
          <div className="hm-row3">
            <div className="hm-card hm-small">
              <div className="hm-smallHead">
                <h3>Next tests</h3>
                {canRefreshMarkets ? (
                  <button type="button" className="hm-link" onClick={() => void refreshMarketSuggestions()} disabled={marketsRefreshing}
                    title="Rebuild the suggested audiences from who accepted and replied. Only visible to Bantico.">
                    {marketsRefreshing ? "Analysing…" : "Refresh"}
                  </button>
                ) : null}
              </div>
              {planNext.length ? (
                <ul className="hm-list">
                  {planNext.map((o) => (
                    <li key={o.key}>
                      <span className="hm-listText">
                        <b>{o.title}</b>
                        <span>{o.detail}</span>
                      </span>
                      {o.kind !== "wait" && o.kind !== "in_person" ? (
                        <button type="button" className="hm-btn hm-btnSm" onClick={() => startPlanOption(o)}>Start</button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="hm-dim hm-pad">No suggestion yet.</p>}
              {marketsRefreshNote ? <p className="hm-dim hm-pad">{marketsRefreshNote}</p> : null}
            </div>

            <div className="hm-card hm-small">
              <div className="hm-smallHead"><h3>Sending</h3><Link href={healthHref} className="hm-link">Account health</Link></div>
              <div className="hm-stats">
                <div><span className="hm-k">Sent today</span><span className="hm-big">{stToday("contacted").toLocaleString("en-US")}<span className="hm-dim">of ~{DAILY_TARGET}</span></span></div>
                <div><span className="hm-k">LinkedIn</span>
                  <span className="hm-v"><i className={`hm-dot ${connected.linkedin === false ? "is-stopped" : connected.linkedin ? "is-kept" : ""}`} aria-hidden="true" />
                    {connected.linkedin === false ? "Disconnected" : connected.linkedin ? "Connected" : "Checking…"}</span></div>
                <div><span className="hm-k">Problems</span>
                  <span className="hm-v"><i className={`hm-dot ${agentErrors.length ? "is-stopped" : "is-kept"}`} aria-hidden="true" />
                    {agentErrors.length ? `${agentErrors.length} need${agentErrors.length === 1 ? "s" : ""} attention` : "None"}</span></div>
              </div>
            </div>

            <div className="hm-card hm-small">
              <div className="hm-smallHead"><h3>Recent tests</h3><Link href={linkTo("/gtm-history")} className="hm-link">All</Link></div>
              {recentTests.length ? (
                <ul className="hm-list">
                  {recentTests.map((t) => (
                    <li key={t.id}>
                      <Link href={t.href} className="hm-testRow">
                        <i className={`hm-dot ${t.running ? "is-live" : t.verdict === "winning" ? "is-kept" : t.verdict === "weak" || t.verdict === "wrong" ? "is-stopped" : ""}`} aria-hidden="true" />
                        <span className="hm-listText">
                          <b>{t.name}</b>
                          <span>{t.contacted.toLocaleString("en-US")} reached · {t.replied} {t.replied === 1 ? "reply" : "replies"} · {t.running ? "Running" : t.verdict === "early" ? "Stopped" : HM_VERDICT[t.verdict]}</span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : <p className="hm-dim hm-pad">No tests yet.</p>}
            </div>
          </div>
        </section>

        {/* Mixpanel "Your Product" panel: three numbers with charts */}
        <section className="mx-section">
          <div className="mx-sectionHead">
            <h2 className="mx-h2">Your outreach</h2>
              <div className="mp-periods" role="group" aria-label="Period">
            {(["today", "yesterday", "7d", "30d", "6m", "12m", "all"] as VzPeriod[]).map((p) => (
              <button key={p} type="button" className={`mp-period ${period === p ? "is-active" : ""}`} aria-pressed={period === p} onClick={() => setPeriod(p)}>
                {({ today: "Today", yesterday: "Yesterday", "7d": "7D", "30d": "30D", "6m": "6M", "12m": "12M", all: "All" } as Partial<Record<VzPeriod, string>>)[p]}
              </button>
            ))}
          </div>
          </div>
          <div className="mx-panel mx-panel3">
            <div className="mx-slot">
              <span className="mx-slotValue">{mpFormat(mpContactedTotal)}</span>
              <span className="mx-slotLabel">People reached · {VZ_PERIOD_LABEL[period]}</span>
              <MpChart kind="bar" minimal height={150} labels={mpLabels} series={stOverview[0].series} />
            </div>
            <div className="mx-slot">
              <span className="mx-slotValue">{mpFormat(mpRepliedTotal)}</span>
              <span className="mx-slotLabel">Replies{mpInterestedTotal ? ` · ${mpInterestedTotal} interested` : ""}</span>
              <MpChart kind="bar" minimal height={150} labels={mpLabels} series={stOverview[2].series} />
            </div>
            <div className="mx-slot">
              <span className="mx-slotValue">{stReplyRateNow}%</span>
              <span className="mx-slotLabel">Reply rate{stPrevLabel ? ` · ${stReplyRatePrev}% previous period` : ""}</span>
              <MpChart kind="bar" minimal height={150} labels={mpLabels} series={mpReplyRateSeries} suffix="%" />
            </div>
          </div>
        </section>

        {/* Settings footer */}
        <footer className="lf-foot">
          <span className="lf-muted">
            Approvals: {savedApprovalMode === "each_batch" ? "you approve each new batch" : "automatic"} · Weekly email: {weeklyUpdatesEnabled ? "on" : "off"}
          </span>
          <span className="lf-actions">
            <Link href={healthHref} className="lf-link">Account health</Link>
            <button type="button" className="lf-link" onClick={openApprovalModeModal}>Approval settings</button>
          </span>
        </footer>
      </div>

      {approvalModeOpen ? (
        <div
          className="sx-approval-mode-backdrop"
          data-open=""
          data-slot="dialog-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !approvalModeSaving) setApprovalModeOpen(false);
          }}
        >
          <div
            className="sx-approval-mode-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="sx-approval-mode-heading"
            aria-describedby="sx-approval-mode-description"
          >
            <div className="sx-approval-mode-content">
              <div className="sx-approval-mode-top">
                <span className="sx-approval-mode-accent" aria-hidden="true" />
                <button
                  type="button"
                  className="sx-approval-mode-close"
                  aria-label="Close approval settings"
                  onClick={() => setApprovalModeOpen(false)}
                  disabled={approvalModeSaving}
                >×</button>
              </div>
              <div className="sx-approval-mode-header">
                <h2 id="sx-approval-mode-heading">Outreach email settings</h2>
                <p id="sx-approval-mode-description">Choose how Bantico handles approvals and weekly progress emails.</p>
              </div>
              <div className="sx-approval-mode-options" role="radiogroup" aria-label="Future outreach approval setting">
                <button
                  type="button"
                  role="radio"
                  aria-checked={approvalModeChoice === "automatic"}
                  className={`sx-approval-mode-option ${approvalModeChoice === "automatic" ? "active" : ""}`}
                  onClick={() => setApprovalModeChoice("automatic")}
                  disabled={approvalModeSaving}
                >
                  <span className="sx-approval-mode-option-icon"><Zap size={19} strokeWidth={1.7} /></span>
                  <span className="sx-approval-mode-option-text">
                    <strong>Continue automatically</strong>
                    <span>New eligible prospects enter outreach automatically. No approval emails.</span>
                  </span>
                  <span className="sx-approval-mode-selection" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={approvalModeChoice === "each_batch"}
                  className={`sx-approval-mode-option ${approvalModeChoice === "each_batch" ? "active" : ""}`}
                  onClick={() => setApprovalModeChoice("each_batch")}
                  disabled={approvalModeSaving}
                >
                  <span className="sx-approval-mode-option-icon"><FileText size={19} strokeWidth={1.7} /></span>
                  <span className="sx-approval-mode-option-text">
                    <strong>Approve every batch by email</strong>
                    <span>Get an email when new prospects are ready. We only contact them after you approve.</span>
                  </span>
                  <span className="sx-approval-mode-selection" aria-hidden="true" />
                </button>
              </div>
              <div className="sx-weekly-updates">
                <div className="sx-weekly-updates-copy">
                  <strong>Weekly outreach updates</strong>
                  <span>Get an email every Monday with prospects found, requests sent, messages, follow-ups, replies, and pending approvals.</span>
                  <small>Sent to the customer base owner’s email. Independent of your approval settings.</small>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-label="Receive weekly outreach updates by email"
                  aria-checked={weeklyUpdatesChoice}
                  className={`sx-weekly-updates-switch ${weeklyUpdatesChoice ? "is-on" : ""}`}
                  onClick={() => setWeeklyUpdatesChoice((current) => !current)}
                  disabled={approvalModeSaving}
                >
                  <span className="sx-weekly-updates-knob" />
                </button>
              </div>
              <div className="sx-approval-mode-note">
                <Info size={15} aria-hidden="true" />
                <span>Automatic mode skips batch approval. Review-every-batch mode holds new prospects until you approve them.</span>
              </div>
              {canTestCustomerEmails ? (
                <section className="sx-admin-mail-tests" aria-label="Admin email preview delivery">
                  <strong>Admin only · Send emails to yourself</strong>
                  <p>Send the same email customers receive to your signed-in admin address first. Sample totals are used, and approval links are view-only. No customer is emailed and no outreach is started.</p>
                  <div className="sx-admin-mail-test-buttons">
                    <button type="button" disabled={Boolean(testEmailSending)} onClick={() => sendAdminEmailTest("first_list")}>
                      {testEmailSending === "first_list" ? "Sending…" : "Send first list email"}
                    </button>
                    <button type="button" disabled={Boolean(testEmailSending)} onClick={() => sendAdminEmailTest("next_batch")}>
                      {testEmailSending === "next_batch" ? "Sending…" : "Send next batch email"}
                    </button>
                    <button type="button" disabled={Boolean(testEmailSending)} onClick={() => sendAdminEmailTest("weekly_update")}>
                      {testEmailSending === "weekly_update" ? "Sending…" : "Send weekly email"}
                    </button>
                  </div>
                  {testEmailResult ? <p role="status" className="sx-admin-mail-success">{testEmailResult}</p> : null}
                  {testEmailError ? <p role="alert" className="sx-approval-mode-error">{testEmailError}</p> : null}
                </section>
              ) : null}
              {approvalModeError ? <p role="alert" className="sx-approval-mode-error">{approvalModeError}</p> : null}
            </div>
            <div className="sx-approval-mode-actions">
              <button type="button" className="sx-approval-mode-cancel" onClick={() => setApprovalModeOpen(false)} disabled={approvalModeSaving}>Cancel</button>
              <button type="button" className="sx-approval-mode-save" onClick={saveApprovalMode} disabled={approvalModeSaving}>
                {approvalModeSaving ? "Saving…" : "Save preference"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Free plan: people Bantico reaches per week (Monday to Sunday). */
const FREE_WEEKLY_REACHES = 5;
/** Where "Go Premium" goes. Change this once the billing page exists. */
const UPGRADE_HREF = "/admin/billing";

/* Lightfield-style dashboard layout (same tokens as Contacts). */
const HM_VERDICT: Record<MtVerdict, string> = { winning: "Working", promising: "Promising", weak: "Not landing", wrong: "Wrong channel", early: "Too early" };

const HM_CSS = `
.hm-card { border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; overflow: hidden; min-width: 0; }
.hm-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 14px 20px; border-bottom: 1px solid #f0f0f0; }
.hm-title { margin: 0; font-size: 15px; font-weight: 600; color: #2a2a2f; }
.hm-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.hm-btn { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border: 0; border-radius: 8px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 13px; font-weight: 500; text-decoration: none; cursor: pointer; white-space: nowrap; }
.hm-btn:hover { background: #ececec; }
.hm-btnSm { height: 28px; padding: 0 10px; font-size: 12px; flex: none; }
.hm-body { display: grid; grid-template-columns: minmax(240px, 360px) minmax(0, 1fr); gap: 28px; padding: 20px; }
.hm-body.is-solo { grid-template-columns: minmax(0, 1fr); }
.hm-preview { display: flex; flex-direction: column; gap: 6px; padding: 14px 16px; border-radius: 10px; background: #fafafa; align-self: start; max-height: 220px; overflow: auto; }
.hm-msg { margin: 0; font-size: 13px; line-height: 19px; color: #2a2a2f; white-space: pre-wrap; overflow-wrap: anywhere; }
.hm-meta { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.hm-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; }
.hm-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.hm-k { font-size: 12px; color: #8f8f91; }
.hm-v { display: inline-flex; align-items: center; flex-wrap: wrap; gap: 6px; font-size: 14px; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.hm-wrap { line-height: 20px; }
.hm-name { font-size: 15px; font-weight: 600; color: #2a2a2f; text-decoration: none; }
.hm-name:hover { color: #7856FF; }
.hm-dim { color: #8f8f91; font-size: 12px; font-weight: 400; }
.hm-dot { width: 8px; height: 8px; border-radius: 50%; background: #c9c9cc; flex: none; display: inline-block; }
.hm-dot.is-live { background: #7856FF; } .hm-dot.is-kept { background: #3fb57e; } .hm-dot.is-stopped { background: #FF7557; }
.hm-verdict { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 4px; font-size: 11px; font-weight: 500; background: #f6f6f6; color: #626266; }
.hm-verdict.is-winning { background: #e7f5ee; color: #217d57; } .hm-verdict.is-promising { background: #edecfc; color: #463dbb; }
.hm-verdict.is-weak, .hm-verdict.is-wrong { background: #fdeeea; color: #bc452d; }
.hm-foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; padding: 12px 20px; border-top: 1px solid #f0f0f0; background: #fafafa; font-size: 13px; color: #626266; }
.hm-also a { color: #2a2a2f; text-decoration: none; font-weight: 500; } .hm-also a:hover { color: #7856FF; }
.hm-empty { margin: 0; padding: 20px; font-size: 14px; color: #626266; }
.hm-row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.hm-small { display: flex; flex-direction: column; }
.hm-smallHead { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 14px 18px 8px; }
.hm-smallHead h3 { margin: 0; font-size: 14px; font-weight: 600; color: #2a2a2f; }
.hm-link { border: 0; padding: 0; background: transparent; color: #8f8f91; font: inherit; font-size: 13px; text-decoration: none; cursor: pointer; }
.hm-link:hover { color: #2a2a2f; }
.hm-list { margin: 0; padding: 0 18px 10px; list-style: none; display: flex; flex-direction: column; }
.hm-list li { display: flex; align-items: center; gap: 10px; padding: 9px 0; }
.hm-list li + li { border-top: 1px solid #f4f4f4; }
.hm-listText { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; font-size: 13px; line-height: 18px; }
.hm-listText b { font-weight: 500; color: #2a2a2f; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.hm-listText span { color: #8f8f91; font-size: 12px; }
.hm-testRow { display: flex; align-items: center; gap: 10px; width: 100%; min-width: 0; color: inherit; text-decoration: none; }
.hm-testRow:hover b { color: #7856FF; }
.hm-stats { display: flex; flex-direction: column; gap: 14px; padding: 8px 18px 18px; }
.hm-stats > div { display: flex; flex-direction: column; gap: 4px; }
.hm-big { display: inline-flex; align-items: baseline; gap: 6px; font-size: 22px; font-weight: 600; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.hm-pad { margin: 0; padding: 0 18px 16px; }
@media (max-width: 1100px) { .hm-row3 { grid-template-columns: 1fr; } .hm-body { grid-template-columns: 1fr; } }
@media (max-width: 640px) { .hm-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
`;

const LF_CSS = `
/* GTM plan note */
.gp-note { display: flex; flex-direction: column; padding: 20px 24px 18px; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; }
.gp-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }
.gp-head .mx-h2 { margin: 0; }
.gp-link { display: inline-flex; align-items: center; gap: 2px; color: #4f44e0; font-size: 13px; font-weight: 500; text-decoration: none; }
.gp-link:hover { text-decoration: underline; }
.gp-test { padding: 10px 0; }
.gp-test + .gp-test { border-top: 1px solid #f3f3f3; }
.gp-testTop { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.gp-testName { font-size: 15px; font-weight: 600; color: #2a2a2f; text-decoration: none; }
.gp-testName:hover { color: #4f44e0; }
.gp-test.is-done .gp-testName { color: #8f8f91; font-weight: 500; text-decoration: line-through; text-decoration-color: #b5b5b8; }
.gp-testStats { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #626266; font-variant-numeric: tabular-nums; }
.gp-live { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 4px; background: #e7f5ee; color: #217d57; font-size: 11px; font-weight: 500; }
.gp-why { margin: 3px 0 0; font-size: 13px; line-height: 19px; color: #626266; }
.gp-test.is-done .gp-why { color: #8f8f91; }
.gp-divider { display: flex; align-items: center; gap: 12px; margin: 14px 0 6px; font-size: 12px; font-weight: 600; color: #2a2a2f; text-transform: uppercase; letter-spacing: .4px; }
.gp-divider::before, .gp-divider::after { content: ""; flex: 1; height: 1px; background: #e9e9e9; }
.gp-options { display: flex; flex-direction: column; gap: 4px; margin: 0 -12px; }
.gp-wait { margin: 2px 12px 6px; font-size: 13px; line-height: 19px; color: #626266; }
.gp-wait b { font-weight: 600; color: #2a2a2f; }
.gp-option { display: flex; align-items: center; gap: 12px; border-radius: 8px; }
.gp-option:hover, .gp-option.is-on { background: #f6f6f6; }
.gp-check { display: flex; align-items: flex-start; gap: 12px; flex: 1; min-width: 0; padding: 10px 10px; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; }
.gp-box { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 18px; height: 18px; margin-top: 1px; border: 1.5px solid #c8c8cb; border-radius: 5px; background: #fff; color: #7856FF; }
.gp-option.is-on .gp-box { border-color: #7856FF; }
.gp-optText { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.gp-optTitle { font-size: 14px; font-weight: 500; color: #2a2a2f; }
.gp-optDetail { font-size: 13px; line-height: 18px; color: #626266; }
.gp-start { flex: none; height: 30px; margin-right: 10px; padding: 0 14px; border: 0; border-radius: 6px; background: #7856FF; color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.gp-start:hover { background: #6845f0; }
/* Page-wide button resets remove padding; keep the hover area roomy. */
.gp-note .gp-option .gp-check { padding: 12px 12px; border-radius: 8px; }
.gp-note .gp-option .gp-start { margin-right: 12px; }
@media (max-width: 700px) { .gp-note { padding: 16px; } .gp-testStats { width: 100%; } }
.lf-page {
  --lf-bg: #fff; --lf-raised: #fff; --lf-hover: oklch(0% 0 0 / 0.035); --lf-active: oklch(0% 0 0 / 0.06);
  --lf-fg1: oklch(0% 0 0 / 0.85); --lf-fg2: oklch(0% 0 0 / 0.6); --lf-fg3: oklch(0% 0 0 / 0.5); --lf-fg4: oklch(0% 0 0 / 0.35);
  --lf-border: oklch(0% 0 0 / 0.08); --lf-border2: oklch(0% 0 0 / 0.12); --lf-bar: oklch(0% 0 0 / 0.55);
  --lf-green-bg: oklch(52.53% 0.1579 143.37 / 0.1); --lf-green-fg: #1d571e;
  --lf-orange-bg: oklch(72.44% 0.1623 61.09 / 0.14); --lf-orange-fg: #80511c;
  background: var(--lf-bg); color: var(--lf-fg1); min-height: 100%;
  font-family: var(--font-inter, "Inter"), ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
  font-size: 13px; font-weight: 425; line-height: 1.38; -webkit-font-smoothing: antialiased;
}
.lf-page *, .lf-page *::before, .lf-page *::after { box-sizing: border-box; }
.lf-page :where(h1, h2, p) { margin: 0; }
.lf-page :where(a) { color: inherit; text-decoration: none; }
.lf-page :where(button) { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
.lf-wrap { max-width: 1180px; margin: 0 auto; padding: 28px 30px 0; display: flex; flex-direction: column; gap: 24px; }
.lf-muted { color: var(--lf-fg3); }
.lf-small { font-size: 12px; }
.lf-strong { font-weight: 500; color: var(--lf-fg1); }
.lf-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.lf-warnText { color: var(--lf-orange-fg); }

.lf-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.lf-headText { display: flex; flex-direction: column; gap: 2px; }
.lf-title { font-size: 20px; font-weight: 500; letter-spacing: -0.01em; }
.lf-headRight { display: flex; align-items: center; gap: 8px; }
.lf-pill { display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px; border-radius: 999px; border: 0.5px solid var(--lf-border2); background: var(--lf-raised); font-weight: 500; }
.lf-pill.is-on .lf-dot { background: #2f9e44; }
.lf-pill.is-warn { color: var(--lf-orange-fg); }
.lf-pill.is-warn .lf-dot { background: #e8590c; }
.lf-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--lf-fg4); flex: none; display: inline-block; }
.lf-dot.on { background: #2f9e44; }
.lf-dot.off { background: #e8590c; }
.lf-now { margin-top: -12px !important; color: var(--lf-fg2); }
.lf-nowLabel { display: inline-block; margin-right: 8px; padding: 1px 6px; border-radius: 5px; background: var(--lf-active); color: var(--lf-fg1); font-size: 11px; font-weight: 500; }

.lf-btn { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 11px; border-radius: 7px; border: 0.5px solid var(--lf-border2) !important; background: var(--lf-raised) !important; font-weight: 450; white-space: nowrap; box-shadow: 0 1px 1px oklch(0% 0 0 / 0.03); }
.lf-btn:hover:not(:disabled) { background: #f7f7f7 !important; }
.lf-btnDark { background: var(--lf-fg1) !important; color: #fff !important; border-color: transparent !important; }
.lf-btnDark:hover:not(:disabled) { background: #000 !important; }
.lf-btn:disabled { opacity: 0.5; cursor: default; }
.lf-link { font-size: 12px; font-weight: 500; color: var(--lf-fg2) !important; padding: 2px 6px; border-radius: 6px; }
.lf-link:hover { background: var(--lf-hover) !important; color: var(--lf-fg1) !important; }
.lf-inlineLink { text-decoration: underline; text-decoration-color: var(--lf-border2); text-underline-offset: 2px; }
.lf-actions { display: inline-flex; align-items: center; gap: 6px; }

.lf-status { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border: 0.5px solid var(--lf-border); border-radius: 8px; background: var(--lf-raised); }
.lf-statusCell { display: flex; flex-direction: column; gap: 4px; padding: 12px 14px; border-left: 0.5px solid var(--lf-border); min-width: 0; }
.lf-statusCell:first-child { border-left: 0; }
.lf-statusCell:hover { background: var(--lf-hover); }
.lf-statusLabel { font-size: 12px; color: var(--lf-fg3); }
.lf-statusValue { display: flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; }
.lf-statusSub { font-size: 12px; color: var(--lf-fg3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.lf-meter { display: block; height: 4px; border-radius: 2px; background: var(--lf-active); overflow: hidden; margin-top: 4px; }
.lf-meter > span { display: block; height: 100%; background: var(--lf-bar); }

.lf-section { display: flex; flex-direction: column; gap: 10px; min-width: 0; scroll-margin-top: 16px; }
.lf-hRow { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.lf-h { font-size: 13px; font-weight: 500; }
.lf-box { border: 0.5px solid var(--lf-border); border-radius: 8px; background: var(--lf-raised); overflow: hidden; }
.lf-row { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 52px; padding: 8px 14px; border-top: 0.5px solid var(--lf-border); }
.lf-box > :first-child, .lf-box > div:first-child > .lf-row { border-top: 0; }
a.lf-row:hover, button.lf-row:hover { background: var(--lf-hover); }
.lf-needIcon { width: 28px; height: 28px; border-radius: 7px; display: grid; place-items: center; background: var(--lf-active); flex: none; }
.lf-needIcon.is-warn { background: var(--lf-orange-bg); color: var(--lf-orange-fg); }
.lf-needText { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.lf-count { min-width: 22px; height: 20px; padding: 0 6px; border-radius: 10px; background: var(--lf-fg1); color: #fff; font-size: 12px; font-weight: 500; display: grid; place-items: center; font-variant-numeric: tabular-nums; }
.lf-chev { color: var(--lf-fg4); flex: none; transition: transform 0.15s; }
.lf-chev.is-open { transform: rotate(180deg); }
.lf-empty { padding: 16px 14px; color: var(--lf-fg2); }

.lf-funnel { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); border: 0.5px solid var(--lf-border); border-radius: 8px; background: var(--lf-raised); }
.lf-step { display: flex; flex-direction: column; gap: 4px; padding: 14px 16px; border-left: 0.5px solid var(--lf-border); min-width: 0; cursor: help; }
.lf-step:first-child { border-left: 0; }
.lf-stepLabel { color: var(--lf-fg2); }
.lf-stepValue { font-size: 24px; font-weight: 500; letter-spacing: -0.01em; line-height: 1.15; font-variant-numeric: tabular-nums; }
.lf-stepSub { font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.lf-wrapEnd { padding-top: 20px; padding-bottom: 56px; }
.lf-stats { display: flex; flex-wrap: wrap; gap: 20px 40px; padding-top: 4px; }
.lf-stat { display: flex; flex-direction: column; gap: 3px; min-width: 0; cursor: help; }
.lf-statLabel { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; color: var(--lf-fg3); }
.lf-statDot { width: 7px; height: 7px; border-radius: 50%; }
.lf-statValue { font-size: 18px; font-weight: 500; color: var(--lf-fg1); font-variant-numeric: tabular-nums; line-height: 1.3; }
.lf-delta { align-self: flex-start; display: inline-flex; align-items: center; height: 18px; padding: 0 5px; border-radius: 4px; font-size: 11.5px; font-weight: 500; white-space: nowrap; }
.lf-delta.is-up { background: var(--lf-green-bg); color: var(--lf-green-fg); }
.lf-delta.is-none { background: var(--lf-active); color: var(--lf-fg3); }
/* ---- Visitors look (tokens from their CSS) ---- */
.lf-page { --vz-fg: #181925; --vz-fg2: #666; --vz-fg3: #999; --vz-row: #f5f5f5; --vz-row2: #f0f0f0;
  --vz-shadow: 0 1px 3px #00000014, 0 0 0 1px #00000005; --vz-shadow-menu: 0 1px 3px #0000000f, 0 8px 16px #0000000f, 0 0 0 1px #00000005; }
.vz-top { gap: 22px; }
/* Top toolbar. Own class name: ".vz-bar" is also the report bar row (36px, overflow hidden), which was cutting off the period menu. */
.vz-topBar { position: relative; z-index: 20; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.vz-periodWrap { position: relative; }
.vz-period { display: inline-flex !important; align-items: center; gap: 8px; height: 34px; padding: 0 12px !important; border-radius: 999px; box-shadow: var(--vz-shadow); font-size: 14px; font-weight: 500; color: var(--vz-fg) !important; background: #fff !important; }
.vz-period svg { color: var(--vz-fg3); }
.vz-menu { position: absolute; top: calc(100% + 6px); left: 0; z-index: 30; min-width: 170px; padding: 4px; border-radius: 12px; background: #fff; box-shadow: var(--vz-shadow-menu); }
.vz-periodMenu { width: 220px; padding: 0; border-radius: 8px; overflow: hidden; box-shadow: 0 1px 2px rgba(0,0,0,.06), 0 10px 30px rgba(0,0,0,.08), 0 0 0 1px rgba(0,0,0,.05); }
.vz-menuGroup { padding: 5px; }
.vz-menuGroup + .vz-menuGroup { border-top: 1px solid #f0f0f0; }
.vz-menuLabel { padding: 6px 8px 4px; font-size: 14px; line-height: 20px; font-weight: 500; color: #999; }
.vz-periodMenu .vz-menuItem { display: flex !important; align-items: center; justify-content: space-between; gap: 8px; padding: 6px 8px !important; border-radius: 4px; font-size: 14px; line-height: 20px; font-weight: 500; color: #181925 !important; text-align: left; }
.vz-periodMenu .vz-menuItem:hover { background: rgba(0,0,0,.04) !important; }
.vz-periodMenu .vz-menuItem[aria-selected="true"] { background: none !important; }
.vz-periodMenu .vz-menuItem[aria-selected="true"]:hover { background: rgba(0,0,0,.04) !important; }
.vz-menuCheck { width: 8px; height: 8px; border-radius: 50%; background: #286CFB; flex-shrink: 0; }
.vz-menuItem { display: block; width: 100%; padding: 8px 10px !important; border-radius: 8px; font-size: 14px; color: var(--vz-fg) !important; }
.vz-menuItem:hover, .vz-menuItem[aria-selected="true"] { background: var(--vz-row) !important; }
.vz-barRight { display: flex; align-items: center; gap: 8px; }
.vz-status { display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 12px; border-radius: 999px; box-shadow: var(--vz-shadow); font-size: 13px; font-weight: 500; color: var(--vz-fg); background: #fff; }
.vz-statusDot { width: 7px; height: 7px; border-radius: 50%; background: #b3b3b3; }
.vz-status.is-on .vz-statusDot { background: #33c758; }
.vz-status.is-warn .vz-statusDot { background: #ffa600; }
.vz-iconBtn { width: 34px; height: 34px; display: grid !important; place-items: center; border-radius: 999px; box-shadow: var(--vz-shadow); color: var(--vz-fg2) !important; background: #fff !important; }
.vz-iconBtn:hover { color: var(--vz-fg) !important; }

.vz-stats { display: flex; flex-wrap: wrap; gap: 14px 32px; }
.vz-stat { display: flex !important; flex-direction: column; align-items: flex-start; gap: 2px; padding: 0 !important; text-align: left; transition: opacity 0.15s; }
.vz-stat.is-dim { opacity: 0.4; }
.vz-statLabel { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 500; color: var(--vz-fg3); }
button.vz-stat:hover .vz-statLabel, .vz-stat[aria-pressed="true"] .vz-statLabel { color: var(--vz-fg2); }
.vz-statDot { width: 7px; height: 7px; border-radius: 50%; display: inline-block; flex: none; }
.vz-statValue { font-size: 14px; font-weight: 500; color: var(--vz-fg); font-variant-numeric: tabular-nums; line-height: 1.5; }
.vz-chip { display: inline-flex; align-items: center; height: 16px; margin-top: 2px; padding: 0 4px; border-radius: 5px; font-size: 11px; font-weight: 500; font-variant-numeric: tabular-nums; }
.vz-chip.is-up { background: #effbf2; color: #258e3f; }
.vz-chip.is-down { background: #fff3f0; color: #b32100; }
.vz-chip.is-flat { background: var(--vz-row); color: var(--vz-fg3); }

.vz-chart { position: relative; width: 100%; height: 380px; cursor: crosshair; }
.vz-chart svg { display: block; }
.vz-axisPill { position: absolute; transform: translateX(-50%); height: 22px; padding: 0 8px; border-radius: 999px; background: #f0f0f0; color: #666; font-size: 12px; font-weight: 500; display: inline-flex; align-items: center; white-space: nowrap; pointer-events: none; }
.vz-tip { position: absolute; top: 16px; width: 200px; padding: 12px 14px; border-radius: 14px; background: #fff; box-shadow: var(--vz-shadow-menu); font-size: 12px; color: var(--vz-fg); pointer-events: none; z-index: 5; }
.vz-tip > strong { display: block; margin-bottom: 8px; font-weight: 600; }
.vz-tip > div { display: flex; align-items: center; gap: 7px; margin-top: 6px; color: var(--vz-fg2); }
.vz-tip b { margin-left: auto; color: var(--vz-fg); font-weight: 500; }

.vz-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.vz-grid.is-single { grid-template-columns: minmax(0, 1fr); }
.vz-card { display: flex; flex-direction: column; gap: 14px; padding: 16px; border-radius: 16px; background: #fff; box-shadow: var(--vz-shadow); min-width: 0; }
.vz-cardHead { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.vz-cardTitle { font-size: 16px; font-weight: 500; color: var(--vz-fg); letter-spacing: -0.01em; }
.vz-muted { color: var(--vz-fg3); font-weight: 400; }
.vz-strong { color: var(--vz-fg); font-weight: 500; }
.vz-small { font-size: 12.5px; }
.vz-noWrap { white-space: nowrap; }
.vz-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.vz-body { font-size: 14px; color: var(--vz-fg3); line-height: 1.45; }
.vz-body > .vz-dot { display: inline-block; margin-right: 7px; vertical-align: 1px; }
.vz-pillLink { display: inline-flex; align-items: center; gap: 2px; height: 26px; padding: 0 8px 0 10px; border-radius: 999px; background: var(--vz-row); color: var(--vz-fg2) !important; font-size: 12.5px; font-weight: 500; white-space: nowrap; }
.vz-pillLink:hover { background: var(--vz-row2); color: var(--vz-fg) !important; }
.vz-facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: auto; }
.vz-fact { display: flex; flex-direction: column; gap: 3px; padding: 12px 14px; border-radius: 12px; background: var(--vz-row); font-size: 13px; min-width: 0; }
a.vz-fact:hover { background: var(--vz-row2); }
.vz-factValue { display: inline-flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 500; color: var(--vz-fg); }
.vz-dot { width: 7px; height: 7px; border-radius: 50%; background: #b3b3b3; }
.vz-dot.on { background: #33c758; }
.vz-dot.off { background: #ff2f00; }
.vz-rows { display: flex; flex-direction: column; gap: 6px; }
.vz-rowGroup { display: flex; flex-direction: column; }
.vz-row { display: flex !important; align-items: center; gap: 12px; width: 100%; min-height: 46px; padding: 6px 14px !important; border-radius: 10px; background: var(--vz-row) !important; text-align: left; }
.vz-row:hover { background: var(--vz-row2) !important; }
.vz-rowDot { width: 7px; height: 7px; border-radius: 50%; background: #b3b3b3; flex: none; }
.vz-rowDot.on { background: #33c758; }
.vz-rowDot.warn { background: #ffa600; }
.vz-rowText { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.vz-rowTitle { font-size: 14px; color: var(--vz-fg); }
.vz-rowNum { font-size: 14px; color: var(--vz-fg); font-variant-numeric: tabular-nums; }
.vz-chev { color: var(--vz-fg3); flex: none; transition: transform 0.15s; }
.vz-chev.is-open { transform: rotate(180deg); }
.vz-approval .lf-hRow { margin: 0; }
.vz-approval .lf-box { border: 0; border-radius: 0; display: flex; flex-direction: column; gap: 6px; background: transparent; }
.vz-approval .lf-row { border: 0 !important; border-radius: 10px; background: var(--vz-row); padding: 8px 14px; }
.vz-approval .lf-row.is-removed { opacity: 0.5; }
.vz-approval .lf-chip { background: #fff; border-color: transparent; box-shadow: 0 0 0 1px #0000000d; }
.vz-approval > .lf-muted { margin: 0; }
.vz-grid + .vz-approval, .vz-approval + .vz-grid { margin-top: 0; }
/* Visitors realtime bars: columns with 1px side padding, rounded pills, sky-2 (#bed5fe), empty days at 30%. */
/* Like Visitors: no bottom padding, bars sit on the card's bottom edge and the card clips them. */
.vz-sentCard { padding-bottom: 0; overflow: hidden; }
.vz-sentCard .vz-spark { margin-bottom: -4px; }
.vz-spark { display: flex; align-items: flex-end; width: 100%; flex: 1; min-height: 64px; margin-top: auto; }
.vz-sparkCol { position: relative; flex: 1; height: 100%; min-height: 64px; padding: 0 1px; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden; cursor: pointer; }
.vz-sparkBar { width: 100%; flex-shrink: 0; height: 9.67px; min-height: 9.67px; border-radius: 999px; background: color-mix(in srgb, #bed5fe 30%, transparent); transition: height 0.3s ease-out, background-color 0.3s ease-out; }
.vz-sparkBar.has-value { background: #bed5fe; }
.vz-sparkCol:hover .vz-sparkBar { background: #689ffd; }
.vz-score { display: flex; align-items: center; gap: 16px; }
.vz-scoreText { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.vz-gauge { position: relative; width: 74px; height: 74px; flex: none; display: grid; place-items: center; }
.vz-gauge svg { position: absolute; inset: 0; }
.vz-gaugeNum { font-size: 18px; font-weight: 500; color: var(--vz-fg); font-variant-numeric: tabular-nums; }
.vz-report { height: 320px; padding: 0; gap: 0; overflow: hidden; }
.vz-report .vz-cardHead { padding: 16px; }
.vz-tabs { display: inline-flex; gap: 12px; }
.vz-tab { font-size: 14px; font-weight: 500; color: var(--vz-fg3) !important; padding: 0 !important; transition: color 0.2s; }
.vz-tab:hover, .vz-tab[aria-selected="true"] { color: var(--vz-fg) !important; }
.vz-reportBody { flex: 1; min-height: 0; overflow: auto; padding: 0 8px 8px; display: flex; flex-direction: column; gap: 4px; scrollbar-width: none; }
.vz-reportEmpty { padding: 8px; }
.vz-bar { position: relative; display: flex; align-items: center; height: 36px; flex: none; border-radius: 6px; overflow: hidden; }
.vz-barFill { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 6px; background: #0000000d; transition: width 0.3s ease-out; }
.vz-barText { position: relative; z-index: 1; display: flex; align-items: center; gap: 8px; width: 100%; padding: 0 12px 0 14px; font-size: 14px; min-width: 0; }
.vz-barLabel { color: var(--vz-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.vz-bar.is-link:hover .vz-barLabel { text-decoration: underline; }
.vz-barHint { color: var(--vz-fg3); font-size: 12.5px; }
.vz-barValue { margin-left: auto; color: var(--vz-fg2); font-variant-numeric: tabular-nums; }
.vz-agentRow { min-height: 40px; }
.vz-agentRow .vz-rowTitle { flex: 1; min-width: 0; }
.vz-errText { color: #b32100; }
.vz-channels { display: inline-flex; align-items: center; flex: none; }
.vz-channels img { width: 18px; height: 18px; border-radius: 5px; box-shadow: 0 0 0 2px var(--vz-row); background: #fff; }
.vz-channels img + img { margin-left: -5px; }
.vz-channels.is-empty { width: 18px; height: 18px; border-radius: 5px; background: #e8e8e8; }
.vz-rowIcon { width: 16px; height: 16px; flex: none; border-radius: 50%; }
.vz-logo { border-radius: 4px; object-fit: cover; }
.vz-letter { display: inline-grid; place-items: center; border-radius: 4px; background: #e8e8e8; color: var(--vz-fg2); font-size: 10px; font-weight: 600; }
.vz-reports { min-height: 220px; }
/* ---- Stripe layout + Mixpanel charts ---- */
.lf-page { --st-text: #414552; --st-heading: #21252c; --st-muted: #687385; --st-border: #ebeef1; --st-hover: #f6f8fa;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Ubuntu, sans-serif; color: var(--st-text); }
.lf-page .vz-card { box-shadow: none; border: 1px solid var(--st-border); border-radius: 8px; }
.lf-page .vz-cardTitle { color: var(--st-heading); font-size: 15px; font-weight: 600; }
.st-wrap { padding-top: 24px; gap: 20px; }
.st-pageHead { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.st-h1 { margin: 0; font-size: 28px; line-height: 36px; font-weight: 700; letter-spacing: -0.01em; color: var(--st-heading); }
.st-now { margin: 4px 0 0 !important; font-size: 14px; color: var(--st-muted); }
.st-now .vz-dot { display: inline-block; margin-right: 8px; vertical-align: 1px; }
.st-today { display: grid; grid-template-columns: minmax(0, 1fr) 260px; border-top: 1px solid var(--st-border); border-bottom: 1px solid var(--st-border); }
.st-todayMain { padding: 20px 24px 12px 0; min-width: 0; }
.st-todayStats { display: flex; gap: 40px; margin-bottom: 8px; }
.st-todayStat { display: flex; flex-direction: column; gap: 4px; }
.st-label { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--st-muted); }
.st-label i { width: 8px; height: 8px; border-radius: 2px; }
.st-bigValue { font-size: 24px; line-height: 32px; font-weight: 600; color: var(--st-heading); font-variant-numeric: tabular-nums; }
.st-midValue { font-size: 18px; line-height: 32px; font-weight: 500; color: var(--st-muted); font-variant-numeric: tabular-nums; }
.st-target { font-size: 13px; font-weight: 400; color: var(--st-muted); }
.st-todaySide { display: flex; flex-direction: column; border-left: 1px solid var(--st-border); }
.st-sideItem { display: flex; flex-direction: column; gap: 2px; padding: 16px 20px; border-top: 1px solid var(--st-border); }
.st-sideItem:first-child { border-top: 0; }
.st-sideItem:hover { background: var(--st-hover); }
.st-sideValue { font-size: 20px; line-height: 28px; font-weight: 600; color: var(--st-heading); font-variant-numeric: tabular-nums; }
.st-sideLink { font-size: 13px; font-weight: 500; color: #7856FF; }
.st-sectionHead { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-top: 12px; }
.st-h2 { margin: 0; font-size: 20px; line-height: 28px; font-weight: 700; color: var(--st-heading); }
.st-controls { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.st-compare { font-size: 13px; color: var(--st-muted); }
.st-grid { gap: 16px; }
.st-card { display: flex; flex-direction: column; min-width: 0; padding: 16px 16px 0; border: 1px solid var(--st-border); border-radius: 8px; background: #fff; }
.st-cardTop { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.st-cardTitle { font-size: 14px; font-weight: 600; color: var(--st-text); }
.st-change { display: inline-flex; align-items: center; height: 20px; padding: 0 6px; border-radius: 4px; font-size: 12px; font-weight: 500; background: #ebeef1; color: #545969; font-variant-numeric: tabular-nums; }
.st-change.is-up { background: #d7f7c2; color: #006908; }
.st-change.is-down { background: #ffe7f2; color: #b3093c; }
.st-cardValueRow { display: flex; align-items: baseline; gap: 8px; margin-top: 6px; flex-wrap: wrap; }
.st-cardValue { font-size: 20px; line-height: 28px; font-weight: 600; color: var(--st-heading); font-variant-numeric: tabular-nums; }
.st-cardPrev { font-size: 13px; color: var(--st-muted); }
.st-cardChart { margin: 8px -4px 0; }
.st-cardFoot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 4px -16px 0; padding: 10px 16px; border-top: 1px solid var(--st-border); font-size: 13px; }
.st-footLink { font-weight: 500; color: #7856FF !important; }
.st-footMuted { color: var(--st-muted); }
/* Soft grey pills instead of white buttons with shadows */
.lf-page .vz-status, .lf-page .vz-iconBtn { box-shadow: none; background: #f0f0f0 !important; }
.lf-page .vz-iconBtn:hover { background: #e8e8e8 !important; }
/* Mixpanel cards + market table in Stripe greys */
.lf-page .mp-card { border-color: var(--st-border); border-radius: 8px; }
.lf-page .mp-cardHead { border-bottom-color: var(--st-border); }
.lf-page .mp-cardIcon { color: #7856FF; background: #f6f8fa; }
.lf-page .mp-axis { fill: #87909f; }
.lf-page .mp-periods { border-color: #d5dbe1; border-radius: 6px; height: 30px; }
.lf-page .mp-period { font-size: 13px; }
.lf-page .mp-period + .mp-period { border-left-color: var(--st-border) !important; }
.lf-page .mp-period.is-active { background: #ebeef1 !important; color: var(--st-heading) !important; }
.lf-page .mt-table { gap: 0; }
.lf-page .mt-tr { border-radius: 0; background: transparent; border-top: 1px solid var(--st-border); padding: 8px 12px; }
.lf-page a.mt-tr:hover { background: var(--st-hover); }
.lf-page .mt-head { border-top: 0; font-size: 12px; font-weight: 600; color: var(--st-muted); text-transform: uppercase; letter-spacing: 0.03em; }

/* ---- One design system: Stripe tiles + Mixpanel tokens (replaces the old Visitors look) ---- */
.lf-page { --mx-gray1: #f6f6f6; --mx-gray2: #e9e9e9; --mx-gray3: #8f8f91; --mx-gray4: #626266; --mx-gray5: #2a2a2f; --mx-blue1: #4f44e0;
  --st-text: var(--mx-gray5); --st-heading: var(--mx-gray5); --st-muted: var(--mx-gray4); --st-border: var(--mx-gray2); --st-hover: var(--mx-gray1);
  background: var(--mx-gray1); letter-spacing: -0.1px; }
.lf-page .st-today { background: #fff; border: 1px solid var(--st-border); border-radius: 12px; padding: 0 0 0 20px; }
.lf-page .st-card, .lf-page .mp-card, .lf-page .vz-card { background: #fff; border: 1px solid var(--st-border); border-radius: 12px; box-shadow: none; }
.lf-page .st-sideLink, .lf-page .st-footLink { color: var(--mx-blue1) !important; }
/* Mixpanel cards in the same tile style as the overview */
.lf-page .mp-cardHead { border-bottom: 0; padding: 16px 16px 4px; }
.lf-page .mp-cardIcon { display: none; }
.lf-page .mp-cardTitle { font-size: 14px; font-weight: 600; }
.lf-page .mp-cardSub { font-size: 13px; color: var(--st-muted); }
.lf-page .mp-cardBody { padding-top: 4px; }
.lf-page .mp-note { background: transparent; }
/* Old pill rows -> Stripe list rows */
.lf-page .vz-cardHead { padding-bottom: 4px; }
.lf-page .vz-rows { gap: 0; }
.lf-page .vz-row { background: transparent !important; border-radius: 0; border-top: 1px solid var(--st-border); padding: 10px 0 !important; min-height: 52px; }
.lf-page .vz-rows > :first-child .vz-row, .lf-page .vz-rows > .vz-row:first-child { border-top: 0; }
.lf-page .vz-row:hover { background: var(--st-hover) !important; }
.lf-page .vz-rowTitle { font-weight: 500; color: var(--st-heading); }
.lf-page .vz-pillLink { background: transparent; height: auto; padding: 0; color: var(--mx-blue1) !important; font-weight: 500; }
.lf-page .vz-pillLink:hover { background: transparent; text-decoration: underline; }
.lf-page .vz-approval .lf-row { background: transparent; border-radius: 0; border-top: 1px solid var(--st-border) !important; padding: 10px 0; }
.lf-page .vz-approval .lf-box > :first-child { border-top: 0 !important; }
.lf-page .vz-emptyIcon { box-shadow: none; background: var(--mx-gray1); }
/* Report lists (Stripe "Top customers" style) */
.st-list { padding: 16px 16px 0; height: auto; min-height: 320px; }
.st-listHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 8px; }
.lf-page .vz-tab { font-size: 13px; color: var(--st-muted) !important; }
.lf-page .vz-tab[aria-selected="true"] { color: var(--st-heading) !important; }
.st-listBody { flex: 1; max-height: 300px; overflow: auto; scrollbar-width: thin; }
.st-listRow { display: flex; align-items: center; gap: 16px; padding: 10px 0; border-top: 1px solid var(--st-border); }
.st-listRow:first-child { border-top: 0; }
a.st-listRow:hover { background: var(--st-hover); }
.st-listMain { display: flex; flex-direction: column; gap: 6px; flex: 1; min-width: 0; }
.st-listLabel { display: flex; align-items: center; gap: 8px; min-width: 0; }
.st-listName { font-size: 14px; font-weight: 500; color: var(--st-heading); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.st-listTrack { display: block; height: 4px; border-radius: 2px; background: var(--mx-gray1); overflow: hidden; }
.st-listTrack > span { display: block; height: 100%; border-radius: 2px; background: #7856FF; }
.st-listSide { display: flex; flex-direction: column; align-items: flex-end; gap: 2px; flex: none; }
.st-listValue { font-size: 14px; font-weight: 600; color: var(--st-heading); font-variant-numeric: tabular-nums; }
.st-listHint { font-size: 12px; color: var(--mx-gray3); font-variant-numeric: tabular-nums; }
.st-listEmpty { margin: 0 !important; padding: 24px 0; font-size: 14px; color: var(--st-muted); }
.lf-page .lf-foot { border-top-color: var(--st-border); }
@media (max-width: 900px) {
  .st-today { grid-template-columns: minmax(0, 1fr); }
  .st-todayMain { padding-right: 0; }
  .st-todaySide { border-left: 0; border-top: 1px solid var(--st-border); flex-direction: row; }
  .st-sideItem { flex: 1; border-top: 0; border-left: 1px solid var(--st-border); }
  .st-sideItem:first-child { border-left: 0; }
}
@media (max-width: 600px) { .st-todaySide { flex-direction: column; } .st-sideItem { border-left: 0; border-top: 1px solid var(--st-border); } }

/* ---- Mixpanel-style board ---- */
.mp-wrap { padding-top: 8px; }
.mp-sectionTitle { margin-top: 8px !important; font-size: 24px; font-weight: 600; letter-spacing: -0.02em; color: var(--vz-fg); }
.mp-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
.mp-card { display: flex; flex-direction: column; min-width: 0; border: 1px solid #e6e6e6; border-radius: 12px; background: #fff; overflow: hidden; }
.mp-cardHead { display: flex; align-items: flex-start; gap: 10px; padding: 14px 16px 12px; border-bottom: 1px solid #ededed; }
.mp-cardIcon { display: grid; place-items: center; width: 22px; height: 22px; flex: none; border-radius: 6px; background: #f0f0f0; color: #8881FE; margin-top: 1px; }
.mp-cardHeadText { min-width: 0; }
.mp-cardTitle { margin: 0; font-size: 16px; font-weight: 500; color: var(--vz-fg); line-height: 22px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-cardSub { margin: 2px 0 0 !important; font-size: 13px; color: var(--vz-fg2); line-height: 18px; }
.mp-cardBody { display: flex; flex-direction: column; gap: 6px; padding: 12px 14px 10px; flex: 1; min-height: 270px; }
.mp-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 4px 14px; font-size: 12.5px; color: var(--vz-fg2); }
.mp-legendItem { display: inline-flex; align-items: center; gap: 6px; max-width: 160px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-legendItem i { width: 10px; height: 10px; border-radius: 2px; flex: none; }
.mp-big { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; text-align: center; }
.mp-bigValue { font-size: 72px; line-height: 1; font-weight: 600; letter-spacing: -0.04em; color: var(--vz-fg); font-variant-numeric: tabular-nums; }
.mp-bigSub { font-size: 13px; color: var(--vz-fg2); }
.mp-chart { position: relative; width: 100%; cursor: crosshair; }
.mp-chart svg { display: block; }
.mp-axis { fill: #999; font-size: 11px; font-family: var(--font-mono, ui-monospace, monospace); }
.mp-empty { position: absolute; inset: 0 0 24px 40px; display: grid; place-items: center; color: var(--vz-fg3); font-size: 13px; pointer-events: none; }
.mp-tip { position: absolute; top: 8px; display: flex; gap: 10px; min-width: 170px; max-width: 220px; padding: 10px 12px; border-radius: 8px; background: #fff; box-shadow: 0 4px 12px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); font-size: 13px; line-height: 17px; color: #2a2a2f; pointer-events: none; z-index: 5; }
.mp-tipAccent { flex: none; width: 3px; border-radius: 2px; }
.mp-tipBody { display: flex; flex-direction: column; gap: 5px; min-width: 0; flex: 1; }
.mp-tipBody > strong { font-weight: 500; }
.mp-tipLine { display: flex; align-items: center; gap: 6px; min-width: 0; color: #626266; }
.mp-tipLine i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.mp-tipName { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mp-tipLine code { padding: 1px 5px; border-radius: 4px; background: #f6f6f6; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; }
.mp-tipTotal { padding-top: 5px; border-top: 1px solid #f0f0f0; color: #2a2a2f; }
.ms-list { display: flex; flex-direction: column; }
.ms-row { display: flex; align-items: flex-start; gap: 16px; padding: 12px 24px; border-top: 1px solid #f0f0f0; }
.ms-row:first-child { border-top: 0; }
.ms-main { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; flex: 1; min-width: 0; padding: 0; border: 0; background: none; font: inherit; text-align: left; cursor: pointer; outline: none; }
.ms-name { font-size: 14px; font-weight: 500; color: #2a2a2f; }
.ms-main:hover .ms-name { color: #4f44e0; }
.ms-why { font-size: 13px; line-height: 19px; color: #626266; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.ms-why.is-open { display: block; -webkit-line-clamp: unset; }
.ms-evidence { font-size: 12px; line-height: 17px; color: #8f8f91; }
.ms-evidence.is-results { color: #463dbb; }
.ms-headActions { display: inline-flex; align-items: center; gap: 8px; }
.ms-refresh { height: 28px; padding: 0 10px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.ms-refresh:hover { background: #ececec; }
.ms-refresh:disabled { opacity: .6; cursor: default; }
.ms-refreshNote { margin: 8px 0 0; font-size: 12px; color: #626266; }
.ms-tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
.ms-tag { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 4px; background: #f6f6f6; font-size: 12px; color: #626266; }
.ms-tag.is-more { color: #8f8f91; }
.ms-actions { display: flex; align-items: center; gap: 4px; flex: none; padding-top: 1px; }
.ms-test { height: 30px; padding: 0 14px; border: 0; border-radius: 6px; background: #7856FF; color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
.ms-test:hover:not(:disabled) { background: #6845f0; }
.ms-save { display: inline-flex; align-items: center; gap: 5px; height: 30px; padding: 0 10px; border: 0; border-radius: 6px; background: #f6f6f6; color: #2a2a2f; font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.ms-save:hover:not(:disabled) { background: #ececec; }
.ms-save svg { color: #626266; }
.ms-test:disabled, .ms-save:disabled { opacity: .5; cursor: default; }
@media (max-width: 640px) { .ms-row { flex-direction: column; gap: 10px; padding: 14px 16px; } }
.mp-note { padding: 18px 8px; font-size: 16px; line-height: 1.55; color: var(--vz-fg); }
.mp-note p { margin: 0 0 8px !important; }
.mp-note ol { margin: 0 0 14px; padding-left: 22px; }
.mp-note li { margin: 2px 0; }
.mp-noteMuted { font-size: 14px; color: var(--vz-fg2); }
.mp-periods { display: inline-flex; align-items: stretch; height: 34px; border: 1px solid #e6e6e6; border-radius: 8px; background: #fff; overflow: hidden; }
.mp-period { padding: 0 12px !important; font-size: 13.5px; font-weight: 500; color: var(--vz-fg2) !important; text-align: center; }
.mp-period + .mp-period { border-left: 1px solid #ededed !important; }
.mp-period:hover { background: #f7f7f7 !important; color: var(--vz-fg) !important; }
.mp-period.is-active { background: #f0f0f0 !important; color: var(--vz-fg) !important; }
@media (max-width: 1000px) { .mp-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 700px) {
  .mp-grid { grid-template-columns: minmax(0, 1fr); }
  .mp-periods { overflow-x: auto; max-width: 100%; }
  .mp-bigValue { font-size: 56px; }
}

/* Market tests table (Mixpanel-style rows, soft grey, one solid colour per state) */
.mt-table { display: flex; flex-direction: column; gap: 4px; overflow-x: auto; }
.mt-tr { display: grid; grid-template-columns: minmax(180px, 2fr) minmax(110px, 1fr) repeat(4, minmax(72px, .7fr)) minmax(96px, .8fr); align-items: center; gap: 12px; min-width: 720px; min-height: 48px; padding: 6px 14px; border-radius: 10px; background: var(--vz-row); font-size: 14px; color: var(--vz-fg); font-variant-numeric: tabular-nums; }
a.mt-tr:hover { background: var(--vz-row2); }
.mt-head { min-height: 30px; background: transparent; color: var(--vz-fg3); font-size: 12.5px; font-weight: 500; }
.mt-num { text-align: right; justify-self: end; }
.mt-market { display: flex; flex-direction: column; min-width: 0; }
.mt-day { display: flex; flex-direction: column; gap: 5px; }
.mt-progress { display: block; width: 100%; max-width: 110px; height: 4px; border-radius: 999px; background: #e8e8e8; overflow: hidden; }
.mt-progress > span { display: block; height: 100%; background: #286CFB; border-radius: 999px; }
.mt-verdict { display: inline-flex; align-items: center; height: 22px; padding: 0 9px; border-radius: 999px; font-size: 12px; font-weight: 500; white-space: nowrap; }
.mt-verdict.is-win { background: #effbf2; color: #258e3f; }
.mt-verdict.is-promising { background: #ebf2ff; color: #2c78fc; }
.mt-verdict.is-weak { background: #fff3f0; color: #b32100; }
.mt-verdict.is-early { background: #f0f0f0; color: #666; }
.lf-btnSoft { background: #f0f0f0 !important; border-color: transparent !important; box-shadow: none !important; color: #181925 !important; border-radius: 999px !important; }
.lf-btnSoft:hover:not(:disabled) { background: #e8e8e8 !important; }
.vz-reportRow { min-height: 52px; }
.vz-readyChip { height: 20px; padding: 0 7px; font-size: 12px; margin: 0; white-space: nowrap; }
.vz-emptyState { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px; padding: 32px 16px; text-align: center; color: var(--vz-fg3); font-size: 14px; }
.vz-emptyIcon { width: 32px; height: 32px; display: grid; place-items: center; border-radius: 50%; box-shadow: var(--vz-shadow); color: var(--vz-fg3); margin-bottom: 4px; }
.vz-detail { display: flex; flex-direction: column; gap: 6px; padding: 10px 14px 4px; font-size: 13px; color: var(--vz-fg2); }
@media (max-width: 760px) {
  .vz-grid { grid-template-columns: minmax(0, 1fr); }
  .vz-stats { gap: 14px 28px; }
  .vz-chart { height: 300px; }
}
.lf-bleed { width: 100%; padding: 8px 0 4px; }
.lf-bleed .bg-white { background: transparent !important; }
.lf-chartBox { padding: 20px; }
.lf-chartBox > .relative { border-radius: 4px; }
.lf-chip { display: inline-flex; align-items: center; height: 22px; padding: 0 7px; border: 0.5px solid var(--lf-border) !important; border-radius: 6px; font-size: 12px; font-weight: 500; white-space: nowrap; flex: none; }
.lf-chipBtn:hover { background: var(--lf-hover) !important; }
.lf-green { background: var(--lf-green-bg) !important; color: var(--lf-green-fg); }
.lf-orange { background: var(--lf-orange-bg) !important; color: var(--lf-orange-fg); }
.lf-personRow .sx-tile { flex: none; }
.lf-personRow.is-removed .lf-needText { opacity: 0.45; text-decoration: line-through; }
.lf-marks { display: flex; gap: 4px; flex: none; }
.lf-mark { width: 18px; height: 18px; border-radius: 4px; display: grid; place-items: center; font-size: 10px; font-weight: 700; }
.lf-markLi { background: #0a66c2; color: #fff; }
.lf-markMail { border: 0.5px solid var(--lf-border2); color: var(--lf-fg2); }
.lf-when { width: 60px; text-align: right; font-size: 12px; flex: none; }
.lf-detail { display: flex; flex-direction: column; gap: 6px; padding: 4px 14px 14px 54px; color: var(--lf-fg2); }
.lf-detail .lf-actions { margin-top: 6px; }
.lf-error { color: #b42318; }
.lf-foot { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 4px; border-top: 0.5px solid var(--lf-border); padding-top: 14px; }
.lf-skel { display: block; border-radius: 8px; background: var(--lf-active); animation: lf-pulse 1.4s ease-in-out infinite; }
@keyframes lf-pulse { 50% { opacity: 0.5; } }
@media (prefers-reduced-motion: reduce) { .lf-skel { animation: none; } }

@media (max-width: 900px) {
  .lf-status { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .lf-statusCell:nth-child(3) { border-left: 0; }
  .lf-statusCell:nth-child(n+3) { border-top: 0.5px solid var(--lf-border); }
  .lf-funnel { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .lf-step:nth-child(4) { border-left: 0; }
  .lf-step:nth-child(n+4) { border-top: 0.5px solid var(--lf-border); }
}
@media (max-width: 600px) {
  .lf-wrap { padding: 20px 16px 0; }
  .lf-wrapEnd { padding-bottom: 48px; }
  .lf-funnel { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .lf-step { border-left: 0.5px solid var(--lf-border) !important; border-top: 0.5px solid var(--lf-border); }
  .lf-step:nth-child(odd) { border-left: 0 !important; }
  .lf-step:nth-child(-n+2) { border-top: 0; }
  .lf-hideSm { display: none !important; }
}

/* ---- Mixpanel home look: white page, full width, big greeting, panels ---- */
.lf-page { background: #fff !important; font-family: "Inter", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Helvetica, Arial, sans-serif; color: #2a2a2f; }
.lf-page .mx-wrap { max-width: none; padding: 48px 48px 64px; gap: 40px; }
.mx-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.mx-h1 { margin: 0; font-size: 34px; line-height: 42px; font-weight: 700; letter-spacing: -0.02em; color: #2a2a2f; }
.mx-sub { margin: 8px 0 0 !important; font-size: 14px; color: #626266; }
.mx-sub .vz-dot { display: inline-block; margin-right: 8px; vertical-align: 1px; }
.mx-section { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.mx-sectionHead { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
.mx-h2 { margin: 0; font-size: 18px; line-height: 24px; font-weight: 600; color: #2a2a2f; }
.mx-note { margin: 0 !important; font-size: 13px; color: #8f8f91; }
.mx-tiles { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 16px; }
.mx-tile { display: flex; flex-direction: column; min-width: 0; padding: 6px; border: 1px solid #e9e9e9; border-radius: 8px; background: #fff; color: #2a2a2f !important; transition: border-color .15s; }
.mx-tile:hover { border-color: #c9c9cc; }
.mx-tilePreview { display: flex; align-items: flex-end; justify-content: center; gap: 6px; height: 64px; padding: 10px 24px; border-radius: 6px; background: #f6f6f6; }
.mx-tileBar { width: 18px; border-radius: 2px 2px 0 0; opacity: .85; }
.mx-tileBody { display: flex; flex-direction: column; gap: 2px; padding: 12px 10px 8px; min-width: 0; }
.mx-tileName { font-size: 15px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-tileMeta { font-size: 13px; color: #8f8f91; }
.mx-tileAll { align-items: center; justify-content: center; gap: 8px; min-height: 126px; font-size: 15px; font-weight: 500; }
.mx-panel { display: grid; gap: 48px; padding: 32px; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; }
.mx-panel3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.mx-panel2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.mx-slot { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.mx-slotValue { font-size: 40px; line-height: 44px; font-weight: 600; letter-spacing: -0.02em; color: #2a2a2f; font-variant-numeric: tabular-nums; }
.mx-slotLabel { font-size: 15px; color: #2a2a2f; margin-bottom: 16px; }
.mx-slotTitle { font-size: 15px; font-weight: 600; color: #2a2a2f; }
.mx-slot .mp-legend { justify-content: flex-start; }
.mp-empty.is-minimal { inset: 0 0 24px 0; }
.mx-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 24px; }
.mx-one { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; }
/* Cards inside the page read like Mixpanel panels */
.lf-page .vz-card, .lf-page .st-card { border: 1px solid #e9e9e9; border-radius: 12px; padding: 24px 28px; box-shadow: none; background: #fff; }
.lf-page .st-list { padding: 24px 28px 0; }
.lf-page .vz-cardTitle, .lf-page .st-cardTitle { font-size: 18px; font-weight: 600; color: #2a2a2f; }
.lf-page .vz-row { border-top: 0 !important; padding: 8px 0 !important; min-height: 44px; border-radius: 6px; }
.lf-page .vz-row:hover { background: #f6f6f6 !important; }
.lf-page .st-listRow { border-top: 0; padding: 10px 0; }
.lf-page .vz-pillLink, .lf-page .st-sideLink, .lf-page .st-footLink { color: #4f44e0 !important; }
.lf-page .mp-periods { border-color: #e9e9e9; border-radius: 6px; }
.lf-page .mp-period.is-active { background: #f6f6f6 !important; color: #2a2a2f !important; }
@media (max-width: 1280px) { .mx-tiles { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 900px) {
  .lf-page .mx-wrap { padding: 28px 20px 48px; }
  .mx-panel3, .mx-panel2, .mx-two { grid-template-columns: minmax(0, 1fr); }
  .mx-tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}


/* ---- Mixpanel report cards (icon + title + subtitle, divider, centred legend) ---- */
.lf-page .mx-cards { gap: 28px; }
.lf-page .mp-card { border: 1px solid #e9e9e9; border-radius: 12px; }
.lf-page .mp-cardHead { display: flex; padding: 20px 24px 16px; border-bottom: 1px solid #e9e9e9; }
.lf-page .mp-cardIcon { display: grid; width: 24px; height: 24px; background: transparent; color: #7856FF; }
.lf-page .mp-cardTitle { font-size: 18px; font-weight: 600; color: #2a2a2f; }
.lf-page .mp-cardSub { font-size: 15px; color: #626266; margin-top: 4px !important; }
.lf-page .mp-cardBody { padding: 16px 20px 12px; gap: 10px; }
.lf-page .mp-legend { justify-content: center; font-size: 14px; color: #2a2a2f; }
.lf-page .mp-legendItem i { width: 12px; height: 12px; border-radius: 3px; }
.lf-page .mp-axis { font-size: 12px; fill: #626266; }


/* Horizontal bar charts (Mixpanel style) for the breakdown cards */
.lf-page .mp-cardActions { margin-left: auto; align-self: center; }
.lf-page .mx-hbCard .mp-cardBody { min-height: 0; padding: 16px 24px 20px; }
.mx-hb { display: flex; flex-direction: column; gap: 10px; max-height: 330px; overflow: auto; scrollbar-width: thin; }
.mx-hbRow { display: grid; grid-template-columns: minmax(110px, 30%) minmax(0, 1fr) 72px; align-items: center; gap: 14px; min-height: 28px; color: #2a2a2f !important; }
a.mx-hbRow:hover .mx-hbName { text-decoration: underline; }
.mx-hbLabel { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mx-hbName { font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mx-hbTrack { display: block; height: 22px; }
.mx-hbBar { display: block; height: 100%; border-radius: 3px; min-width: 3px; }
.mx-hbValue { display: flex; flex-direction: column; align-items: flex-end; font-size: 14px; font-weight: 500; font-variant-numeric: tabular-nums; }
.mx-hbHint { font-size: 12px; font-weight: 400; color: #8f8f91; }
.mx-hbEmpty { padding: 40px 0; text-align: center; font-size: 14px; color: #8f8f91; }


/* ---- Clean Mixpanel-style data tables ---- */
.mx-tCard { display: flex; flex-direction: column; min-width: 0; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; overflow: hidden; }
.mx-tHead { display: flex; align-items: flex-end; justify-content: space-between; gap: 16px; padding: 20px 24px 0; border-bottom: 1px solid #e9e9e9; }
.mx-tTitle { margin: 0 0 14px; font-size: 16px; font-weight: 600; color: #2a2a2f; }
.mx-tTabs { display: flex; gap: 20px; }
.mx-tTab { position: relative; padding: 0 0 14px !important; font-size: 14px; font-weight: 500; color: #8f8f91 !important; }
.mx-tTab:hover { color: #2a2a2f !important; }
.mx-tTab[aria-selected="true"] { color: #4f44e0 !important; }
.mx-tTab[aria-selected="true"]::after { content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 2px; background: #4f44e0; }
.mx-table { display: flex; flex-direction: column; }
.mx-tBody { max-height: 336px; overflow: auto; scrollbar-width: thin; }
.mx-tr { display: grid; grid-template-columns: minmax(0, 1fr) 128px 96px; align-items: center; gap: 16px; min-height: 48px; padding: 0 24px; border-top: 1px solid #f0f0f0; color: #2a2a2f !important; font-size: 14px; }
.mx-tr.no-hint { grid-template-columns: minmax(0, 1fr) 96px; }
.mx-tBody .mx-tr:first-child { border-top: 0; }
a.mx-tr:hover { background: #f6f6f6; }
.mx-th { min-height: 40px; border-top: 0; border-bottom: 1px solid #f0f0f0; font-size: 13px; font-weight: 500; color: #626266 !important; }
.mx-tName { display: flex; align-items: center; gap: 10px; min-width: 0; }
.mx-swatch { width: 12px; height: 12px; border-radius: 3px; flex: none; }
.mx-ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.mx-num { justify-self: end; text-align: right; font-family: "SF Mono", ui-monospace, Menlo, monospace; font-size: 13px; font-variant-numeric: tabular-nums; white-space: nowrap; }
.mx-th .mx-num { font-family: inherit; }
.mx-muted { color: #8f8f91; }
.mx-tEmpty { margin: 0 !important; padding: 48px 24px; text-align: center; font-size: 14px; color: #8f8f91; }
.mx-tNote { margin: 0 !important; padding: 12px 24px; border-top: 1px solid #f0f0f0; font-size: 12px; color: #8f8f91; }
/* Floating chart-style hover for report rows and Reply signals.
   Portal to document.body keeps it visible above the original clipped cards. */
.vz-cardHoverTip { position:fixed; z-index:9999; display:flex; align-items:stretch; gap:9px; max-width:230px; min-width:150px; padding:9px 11px; border:1px solid #e4e4e7; border-radius:8px; background:#fff; color:#2a2a2f; box-shadow:0 8px 24px #1819251f,0 1px 4px #18192512; pointer-events:none; font-family:var(--default-font-family,ui-sans-serif,system-ui,sans-serif); }
.vz-cardHoverAccent { width:3px; flex:0 0 3px; border-radius:2px; }
.vz-cardHoverContent { display:flex; flex-direction:column; gap:4px; min-width:0; font-size:11px; line-height:1.35; }
.vz-cardHoverContent > strong { color:#2a2a2f; font-size:12px; font-weight:600; overflow-wrap:anywhere; }
.vz-cardHoverMetric { color:#85858a; }
.vz-cardHoverValue b { color:#2a2a2f; font-size:12px; font-weight:600; font-variant-numeric:tabular-nums; }
.vz-cardHoverDetail { color:#8f8f91; line-height:1.4; overflow-wrap:anywhere; }

/* Reply signals: two-sided gray/pink comparison, plain neutral copy & labels. */
.rs-panel { display:flex; flex-direction:column; flex:1; gap:14px; padding:20px 20px 12px; min-width:0; color:#2a2a2f; }
.rs-heading { font-size:13px; font-weight:600; }
.rs-muted { font-size:12px; font-weight:400; color:#8f8f91; }
.rs-numbers { display:flex; justify-content:space-between; align-items:flex-start; gap:12px; }
.rs-stat { display:flex; flex-direction:column; gap:6px; min-width:0; }
.rs-statRight { text-align:right; align-items:flex-end; }
.rs-statTitle { font-size:12px; color:#626266; }
.rs-stat strong { font-size:27px; line-height:1.15; letter-spacing:-.035em; font-weight:600; font-variant-numeric:tabular-nums; }
.rs-summary { font-size:12px; line-height:1.55; color:#626266; margin:0; }
.rs-comparison { position:relative; height:34px; margin:7px 0 2px; }
.rs-bar { position:absolute; top:6px; left:0; right:0; height:28px; border-radius:999px; overflow:hidden; background:#d6d6d8; }
.rs-barPink { position:absolute; top:0; right:0; bottom:0; background:#f39ad7; }
.rs-divider { position:absolute; top:-7px; bottom:0; width:0; border-left:1px dashed #939397; transform:translateX(-.5px); }
.rs-columns { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1fr); gap:18px; }
.rs-column { display:flex; flex-direction:column; gap:7px; align-items:flex-start; min-width:0; }
.rs-columnRight { align-items:flex-end; text-align:right; }
.rs-columnHead { font-size:13px; font-weight:600; margin-bottom:2px; }
.rs-pill { display:inline-block; max-width:100%; overflow-wrap:anywhere; padding:5px 9px; border-radius:7px; color:#626266; background:#f6f6f6; border:1px solid #e9e9e9; font-size:11px; line-height:1.4; }
.rs-footnote { margin:auto 0 0; padding-top:8px; color:#8f8f91; font-size:11px; line-height:1.45; }
@media(max-width:480px) { .rs-panel { padding:16px; } .rs-columns{gap:10px;} .rs-stat strong{font-size:23px;} }
/* Agents / Needs you / Next markets cards: same header + row lines as the tables */
.lf-page .vz-card { padding: 20px 24px 8px; gap: 8px; }
.lf-page .vz-cardHead { padding-bottom: 14px; margin: 0 -24px; padding-left: 24px; padding-right: 24px; border-bottom: 1px solid #e9e9e9; }
.lf-page .vz-cardTitle { font-size: 16px; font-weight: 600; }
.lf-page .vz-rows { margin: 0 -24px; }
.lf-page .vz-row { border-radius: 0; border-top: 1px solid #f0f0f0 !important; padding: 0 24px !important; min-height: 48px; }
.lf-page .vz-rows > :first-child .vz-row, .lf-page .vz-rows > .vz-row:first-child { border-top: 0 !important; }
.lf-page .vz-rowTitle { font-size: 14px; font-weight: 500; }


/* Mixpanel list details: title outside, tabs inside, blue item links, full-width "See all" */
.mx-col { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.lf-page .mx-tHead { align-items: flex-end; justify-content: flex-start; padding: 14px 24px 0; min-height: 49px; }
.lf-page .mx-tHead:empty { display: none; }
.lf-page .mx-tTab { padding-bottom: 12px !important; }
.mx-link { color: #4f44e0; font-weight: 500; }
a.mx-tr:hover .mx-link { text-decoration: underline; }
.mx-seeAll { display: flex; align-items: center; justify-content: center; height: 36px; margin: 8px 20px 20px; border: 1px solid #e9e9e9; border-radius: 6px; background: #fff; font-size: 15px; font-weight: 500; color: #2a2a2f !important; }
.mx-seeAll:hover { background: #f6f6f6; }
.mx-tNote + .mx-seeAll { margin-top: 0; }
/* Mixpanel board cards: title inside, equal heights per row, compact rows */
.mx-two { align-items: stretch; }
.mx-board { height: 100%; min-height: 380px; }
.mx-cHead { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px 0; }
.mx-cTitle { display: flex; align-items: baseline; gap: 8px; margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; color: #2a2a2f; }
.mx-cCount { font-size: 13px; font-weight: 400; color: #8f8f91; }
.mx-cLink { display: inline-flex; align-items: center; gap: 2px; font-size: 13px; font-weight: 500; color: #4f44e0 !important; }
.mx-cLink:hover { text-decoration: underline; }
.lf-page .mx-cTabs, .mx-cTabs { display: flex; gap: 20px; margin-top: 10px; padding: 0 20px; border-bottom: 1px solid #e9e9e9; }
.lf-page .mx-cTabs .mx-tTab { padding-bottom: 10px !important; font-size: 13px; }
.mx-board .mx-table { flex: 1; }
.mx-board .mx-tBody { max-height: none; overflow: visible; }
.mx-board .mx-tr { min-height: 40px; padding: 0 20px; font-size: 13px; }
.mx-board .mx-th { min-height: 36px; font-size: 12px; }
.mx-board .mx-tEmpty { flex: 1; display: flex; align-items: center; justify-content: center; padding: 32px 20px; font-size: 13px; }
.mx-board .mx-tNote { margin-top: auto !important; padding: 10px 20px; }
.lf-page .mx-board .vz-rows { margin: 0; padding: 6px 0; }
.lf-page .mx-board .vz-row { min-height: 44px; padding: 0 20px !important; border-top: 1px solid #f0f0f0 !important; border-radius: 0; }
.lf-page .mx-board .vz-rows > :first-child { border-top: 0 !important; }
.mx-board .vz-body { padding: 16px 20px; }
.lf-page a.vz-row .vz-rowTitle { color: #4f44e0; }

`;

const SX_CSS = `
.sx-plan-banner{display:flex;align-items:center;gap:14px;width:100%;padding:14px 16px 14px 14px;border-radius:24px;margin-bottom:12px}
.sx-plan-banner-dark{background:#171717;color:#fff}
.sx-plan-banner-amber{background:#fff6e5}
.sx-plan-banner-light{background:#fff;box-shadow:0 2px 2px #0000000a,0 8px 8px -8px #0000000a}
.sx-plan-banner-icon{flex-shrink:0;width:36px;height:36px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center}
.sx-plan-banner-icon.dark{background:#262626;color:#b8a4f8}
.sx-plan-banner-icon.amber{background:#fff;color:#a35200;box-shadow:0 1px 2px #0000000d}
.sx-plan-banner-icon.light{background:#f6f2ff;color:#8b7bd2}
.sx-plan-banner-copy{min-width:0;flex:1}
.sx-plan-banner-title{margin:0;font-size:15px;line-height:20px;font-weight:500;color:#171717}
.sx-plan-banner-dark .sx-plan-banner-title{color:#fff}
.sx-plan-banner-sub{margin:2px 0 0;font-size:12px;line-height:17px;color:#666}
.sx-plan-banner-dark .sx-plan-banner-sub{color:#bdbdbd}
.sx-plan-banner-actions{display:flex;align-items:center;gap:8px;flex-shrink:0}
.sx-plan-banner-close{height:40px;padding:0 14px;border:0;border-radius:999px;background:transparent;color:#fff;font-size:15px;font-weight:500;cursor:pointer}
.sx-plan-banner-close:hover{background:#262626}
.sx-plan-banner-cta{height:40px;padding:0 18px;border-radius:999px;background:#fff;color:#171717!important;display:inline-flex;align-items:center;font-size:15px;font-weight:500;white-space:nowrap}
.sx-plan-banner-cta:hover{background:#f2f2f2}
.sx-plan-banner-link{flex-shrink:0;padding:0 8px;font-size:15px;font-weight:500;color:#a35200!important;white-space:nowrap}
.sx-plan-banner-light .sx-plan-banner-link{color:#5e52ac!important}
.sx-plan-banner-link:hover{text-decoration:underline}
@media(max-width:640px){.sx-plan-banner{flex-wrap:wrap}.sx-plan-banner-actions,.sx-plan-banner-link{width:100%;justify-content:flex-end}}
@import url("https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&family=Instrument+Serif&display=swap");
.sx-page{--sx-canvas:#fafafa;--sx-white:#fff;--sx-g100:#f2f2f2;--sx-g200:#ebebeb;--sx-g300:#e5e5e5;--sx-g400:#d9d9d9;--sx-g700:#8f8f8f;--sx-g900:#666;--sx-ink:#171717;--sx-b100:#f6f2ff;--sx-b200:#e1d8fd;--sx-b400:#b8a4f8;--sx-b500:#a290e5;--sx-b600:#8b7bd2;--sx-b700:#7567bf;--sx-b900:#483e98;--sx-shadow-medium:0 2px 2px 0 #0000000a,0 8px 8px -8px #0000000a;--sx-shadow-200:0 1px 2px 0 #0000000a,0 3px 6px -2px #0000000a;--sx-shadow-300:0 2px 4px 0 #0000000a,0 8px 16px -8px #0000000a;min-height:100%;background:var(--sx-canvas);color:var(--sx-ink);font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
.sx-page *,.sx-page *::before,.sx-page *::after{box-sizing:border-box}
.sx-page :where(a){color:inherit;text-decoration:none}
.sx-page :where(button){font:inherit;border:0;background:none;color:inherit;cursor:pointer;padding:0}
.sx-page :where(p,h2,h3){margin:0}
.sx-section{max-width:1440px;margin:0 auto;padding:32px 24px;display:flex;flex-direction:column;gap:16px}

/* Hero */
.sx-hero{position:relative;isolation:isolate;overflow:hidden;height:440px;border-radius:32px;background:#0d0d0d;padding:32px;box-shadow:var(--sx-shadow-200)}
.sx-hero-loading{animation:sxPulse 1.4s ease-in-out infinite}
.sx-hero-shader{position:absolute;inset:0;z-index:-2;pointer-events:none}
.sx-hero-dots{position:absolute;inset:-10% -10% -10% 30%;background-image:radial-gradient(circle,#b8a4f8 1px,transparent 1.4px),radial-gradient(circle,#8b7bd2 .8px,transparent 1.2px);background-size:9px 9px,5px 5px;background-position:0 0,2px 3px;mask-image:radial-gradient(ellipse 60% 70% at 65% 55%,#000 0%,rgba(0,0,0,.5) 45%,transparent 75%);-webkit-mask-image:radial-gradient(ellipse 60% 70% at 65% 55%,#000 0%,rgba(0,0,0,.5) 45%,transparent 75%);animation:sxDrift 24s linear infinite}
.sx-hero-glow{position:absolute;right:-8%;top:10%;width:70%;height:90%;background:radial-gradient(ellipse at center,rgba(162,144,229,.55),rgba(72,62,152,.25) 40%,transparent 70%);filter:blur(20px)}
.sx-hero-fade{position:absolute;inset:0;z-index:-1;pointer-events:none;background:linear-gradient(to right,#0d0d0d 18%,rgba(13,13,13,.6) 45%,rgba(13,13,13,0) 75%)}
.sx-hero-inner{position:relative;height:100%;display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between}
.sx-hero-top{display:flex;align-items:center;gap:12px}
.sx-hero-mark{display:inline-flex;width:28px;height:28px;align-items:center;justify-content:center;color:var(--sx-b500)}
.sx-hero-label{color:#f2f2f2;font-size:20px;line-height:24px;font-weight:500}
.sx-hero-bottom{display:flex;flex-direction:column;align-items:flex-start;gap:40px}
.sx-hero-copy{display:flex;flex-direction:column;gap:8px;max-width:34rem}
.sx-hero-title{color:#f2f2f2;font-family:"Geist",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;font-size:42px;line-height:48px;font-weight:500;letter-spacing:-1.2px}
.sx-hero-text{color:#ffffffc7;font-size:20px;line-height:24px;font-weight:500}
.sx-hero-cta{display:inline-flex;align-items:center;justify-content:center;height:48px;padding:0 24px;border-radius:999px;background:var(--sx-b400);color:var(--sx-ink)!important;font-size:17px;line-height:24px;letter-spacing:-.34px;font-weight:500;white-space:nowrap;transition:background .15s}
.sx-hero-cta:hover{background:var(--sx-b700);color:#fff!important}

/* Layout */
.sx-grid{display:grid;grid-template-columns:minmax(0,1fr);align-items:start;column-gap:32px;row-gap:16px}
.sx-main{display:flex;flex-direction:column;gap:16px;min-width:0;align-self:start}
.sx-aside{display:flex;flex-direction:column;gap:16px;min-width:0}
@media (min-width:1280px){.sx-grid{grid-template-columns:minmax(0,1fr) 360px}.sx-aside{position:sticky;top:32px}}

/* Cards */
.sx-card{display:flex;flex-direction:column;overflow:hidden;background:var(--sx-white);color:var(--sx-ink);font-size:15px;line-height:20px}
.sx-h4{font-size:20px;line-height:28px;font-weight:600;color:var(--sx-ink)}

/* Stats */
.sx-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.sx-stat{position:relative;min-height:112px;display:flex;flex-direction:column;justify-content:space-between;gap:16px;padding:16px;border-radius:24px;background:var(--sx-white);box-shadow:var(--sx-shadow-medium);--sx-stat-bg:var(--sx-g100);transition:background .15s}
.sx-stat:has(.sx-stat-overlay:hover){background:var(--sx-g100);--sx-stat-bg:var(--sx-white)}
.sx-stat-overlay{position:absolute;inset:0;border-radius:inherit}
.sx-stat-top{display:flex;align-items:flex-start;justify-content:space-between;gap:8px}
.sx-stat-value{display:flex;height:44px;min-width:57px;flex-shrink:0;align-items:center;justify-content:center;padding:8px 12px;border-radius:16px;background:var(--sx-stat-bg);font-size:25px;line-height:28px;font-weight:600;font-variant-numeric:tabular-nums}
.sx-stat-link{position:relative;z-index:1;color:var(--sx-g700);font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.28px}
.sx-stat-link:hover{color:var(--sx-ink)}
.sx-stat-bottom{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:2px 8px}
.sx-stat-label{color:var(--sx-g700);font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.sx-stat-note{color:#5e52ac;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}
@media (max-width:1450px){.sx-stats{grid-template-columns:repeat(2,minmax(0,1fr));}}
@media (max-width:640px){.sx-stats{grid-template-columns:1fr;}}

/* Market Discovery dashboard preview. These rules reproduce the full Market Discovery
   suggestion card's 40px tile, hover, badge, chevron, expand and actions. */
.sx-market-preview{padding:16px;border-radius:24px;box-shadow:var(--sx-shadow-medium);gap:14px}
.sx-market-preview-heading{display:flex;flex-direction:column;gap:3px;padding:4px 2px 0}
.sx-market-preview-heading p{font-size:13px;line-height:19px;color:var(--sx-g700);margin:0}
.sx-market-preview-items{display:flex;flex-direction:column;gap:0}
.sx-market-preview-empty{margin:0;padding:12px 3px 16px;color:var(--sx-g700);font-size:13px;line-height:19px}
.sx-market-suggestion{min-width:0}
.sx-market-suggestion-head{display:flex;width:100%;min-width:0;align-items:center;gap:12px;padding:14px 8px;border:0;border-radius:16px;background:transparent;color:var(--sx-ink);font:inherit;text-align:left;cursor:pointer;transition:background-color .15s}
.sx-market-suggestion-head:hover{background:#f2f2f2}
.sx-market-suggestion-head:focus-visible{outline:2px solid #0072f5;outline-offset:-2px}
.sx-market-suggestion-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:#f2f2f2;color:#171717;box-shadow:none;border:0}
.sx-market-suggestion-copy{display:flex;min-width:0;flex:1;flex-direction:column;gap:1px}
.sx-market-suggestion-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:15px;line-height:20px;font-weight:600;letter-spacing:-.28px}
.sx-market-suggestion-sub{font-size:13px;line-height:20px;letter-spacing:.12px;color:#8f8f8f;white-space:normal;overflow:visible;display:block;padding-top:3px}
.sx-market-suggestion-trailing{display:flex;flex-shrink:0;align-items:center;gap:12px}
.sx-market-suggestion-badge{display:inline-flex;align-items:center;padding:4px 10px;border-radius:999px;font-size:13px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap}
.sx-market-suggestion-badge.suggested{background:#e1d8fd;color:#483e98}
.sx-market-suggestion-badge.from-replies{background:#effbef;color:#297a3a}
.sx-market-suggestion-chevron{color:#8f8f8f;transition:transform .2s cubic-bezier(.23,1,.32,1)}
.sx-market-suggestion-chevron.expanded{transform:rotate(180deg)}
.sx-market-suggestion-detail{margin:0 8px 16px 56px;padding:12px 14px;border-radius:16px;background:#fafafa;font-size:14px;line-height:21px}
.sx-market-suggestion-detail p{margin:0 0 8px}
.sx-market-suggestion-detail strong{font-weight:600}
.sx-market-suggestion-source{color:#8f8f8f;font-size:12px}
.sx-market-suggestion-actions{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.sx-market-suggestion-test{display:inline-flex;align-items:center;justify-content:center;padding:9px 14px;border:0;border-radius:999px;background:#171717;color:#f2f2f2;font:inherit;font-size:13px;font-weight:500;cursor:pointer}
.sx-market-suggestion-test:hover:not(:disabled){opacity:.86}
.sx-market-suggestion-test:disabled,.sx-market-suggestion-dismiss:disabled{opacity:.5;cursor:default}
.sx-market-suggestion-dismiss{display:inline-flex;align-items:center;justify-content:center;padding:9px 14px;border:0;border-radius:999px;background:#f2f2f2;color:#171717;font:inherit;font-size:13px;font-weight:500;cursor:pointer;transition:background-color .15s}
.sx-market-suggestion-dismiss:hover:not(:disabled){background:#ebebeb}
.sx-market-suggestion-fineprint{margin:8px 0 0!important;color:#8f8f8f;font-size:12px;line-height:16px}
.sx-market-suggestion-error{font-size:13px;line-height:20px;color:#b42318;margin:0;padding:6px 8px}
.sx-market-preview-more{margin-top:2px}
@media(max-width:640px){.sx-market-suggestion-head{padding:12px 4px}.sx-market-suggestion-detail{margin-left:0}.sx-market-suggestion-trailing{gap:6px}.sx-market-suggestion-badge{font-size:11px;padding:4px 7px}}

/* Data list */
.sx-list{gap:12px;padding:16px;border-radius:24px;box-shadow:var(--sx-shadow-medium)}
/* Keep the prospects list content-height instead of stretching to the right rail. */
.sx-prospects-list{flex:0 0 auto}
/* Comfortable spacing for the visible prospects. */
.sx-prospects-list .sx-row{min-height:62px;padding-top:8px;padding-bottom:8px}
.sx-prospects-list > .sx-btn-block{margin-top:8px}
.sx-list-head{display:flex;align-items:center;gap:8px;padding:4px 0}
.sx-list-title{font-size:20px;line-height:28px;font-weight:600}
.sx-list-count{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:24px;padding:0 8px;border-radius:999px;background:var(--sx-g100);color:var(--sx-g900);font-size:12px;font-weight:500}
.sx-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.sx-chips{display:flex;align-items:center;gap:6px}
.sx-toolbar-right{display:flex;flex:1;min-width:0;align-items:center;gap:8px}
.sx-page .sx-chip{flex-shrink:0;white-space:nowrap;padding:8px 10px;border-radius:999px;background:var(--sx-white);color:var(--sx-ink);font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;box-shadow:inset 0 0 0 1px var(--sx-g400);transition:background .2s,box-shadow .2s,color .2s}
.sx-page .sx-chip:hover{background:var(--sx-g100)}
.sx-page .sx-chip.active{background:var(--sx-ink);color:#f2f2f2;box-shadow:inset 0 0 0 1px var(--sx-ink)}
.sx-search{display:flex;flex:1;min-width:0;height:32px;align-items:center;gap:8px;padding:0 16px;border:1px solid #00000028;border-radius:999px;background:var(--sx-white);box-shadow:0 1px 2px 0 #0000000a,0 2px 4px -1px #00000005;color:var(--sx-g700)}
.sx-search:focus-within{border-color:#c9c9c9}
.sx-search input{flex:1;min-width:0;padding:0;border:0;outline:none;background:transparent;color:var(--sx-ink);font:inherit;font-size:14px;line-height:20px;letter-spacing:-.28px}
.sx-search input::placeholder{color:var(--sx-g700)}
.sx-search input::-webkit-search-cancel-button{appearance:none}
.sx-select-wrap{position:relative;flex-shrink:0}
.sx-page .sx-select{display:flex;align-items:center;gap:4px;padding:8px 10px;border-radius:999px;background:var(--sx-g100);font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;transition:background .15s}
.sx-page .sx-select:hover{background:var(--sx-g200)}
.sx-menu{position:absolute;right:0;top:calc(100% + 8px);z-index:20;width:200px;padding:5px;border-radius:12px;background:var(--sx-white);box-shadow:0 1px 3px #0000000f,0 8px 16px #0000000f,0 0 0 1px #00000005;animation:sxMenu .15s ease-out}
.sx-page .sx-menu-item{display:flex;width:100%;min-height:32px;align-items:center;justify-content:space-between;padding:6px 8px;border-radius:6px;font-size:14px;line-height:20px;font-weight:500;text-align:left}
.sx-page .sx-menu-item:hover{background:var(--sx-g100)}
.sx-menu-dot{width:8px;height:8px;border-radius:999px;background:var(--sx-b500)}
.sx-rows{display:flex;flex-direction:column}
.sx-row{display:flex;min-width:0;min-height:74px;align-items:center;gap:12px;margin:0 -12px;padding:12px;border-radius:16px;text-align:left;transition:background .15s}
a.sx-row:hover{background:var(--sx-g100)}
.sx-row-static,.sx-row-skeleton{cursor:default}
.sx-row-muted{opacity:.55}
.sx-row-removed .sx-row-name{text-decoration:line-through}
.sx-row-removed .sx-tile,.sx-row-removed .sx-row-sub{opacity:.45}
.sx-tile{display:flex;width:40px;height:40px;flex-shrink:0;align-items:center;justify-content:center;overflow:hidden;border-radius:12px;background:var(--sx-g100)}
.sx-tile img{width:24px;height:24px;border-radius:999px;object-fit:cover}
.sx-tile-initial{display:flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:999px;color:#fff;font-size:11px;font-weight:600}
.sx-tile-num{color:var(--sx-g900);font-size:14px;font-weight:600}
.sx-row-content{display:flex;flex:1;min-width:0;flex-direction:column;gap:1px}
.sx-row-title{display:flex;min-width:0;align-items:center;gap:8px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.sx-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
a.sx-row-name:hover{text-decoration:underline}
.sx-row-sub{min-width:0;max-width:26rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--sx-g700);font-size:12px;line-height:16px}
.sx-row-trailing{display:flex;flex-shrink:0;align-items:center;justify-content:flex-end;gap:8px;margin-left:16px}
.sx-row-trailing>.sx-badge{min-width:96px;justify-content:center;text-align:center}
.sx-row-trailing>.sx-badge-outline{min-width:104px;justify-content:center}
.sx-badge-new{display:inline-flex;flex-shrink:0;align-items:center;padding:2px 6px;border-radius:999px;background:#e1d8fd;color:#483e98;font-size:10px;line-height:14px;font-weight:500;letter-spacing:.12px}
.sx-badge-outline,.sx-badge{display:inline-flex;flex-shrink:0;align-items:center;justify-content:center;padding:4px 10px;border-radius:999px;font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;white-space:nowrap}
.sx-badge-outline{color:var(--sx-g900);box-shadow:inset 0 0 0 1px var(--sx-g400)}
.sx-badge.red{background:#feeaea;color:#cb2a2f}
.sx-badge.amber{background:#fff1d9;color:#a35200}
.sx-badge.green{background:#effbef;color:#297a3a}
.sx-badge.gray{background:var(--sx-g100);color:var(--sx-ink)}
.sx-badge.purple{background:#e1d8fd;color:#483e98}
.sx-page .sx-badge-button{cursor:pointer;transition:filter .15s}
.sx-page .sx-badge-button:hover{filter:brightness(.96)}
.sx-empty{display:flex;flex-direction:column;align-items:center;gap:4px;padding:32px 12px;text-align:center}
.sx-empty strong{font-size:15px;font-weight:500}
.sx-empty span{color:var(--sx-g700);font-size:13px}
.sx-skel-line{height:12px;width:45%;border-radius:999px;background:var(--sx-g100);animation:sxPulse 1.3s ease-in-out infinite}

/* Buttons */
.sx-btn{display:inline-flex;height:40px;flex-shrink:0;align-items:center;justify-content:center;gap:8px;padding:0 16px;border-radius:999px;font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px;white-space:nowrap;transition:background .15s}
.sx-btn-black{background:var(--sx-ink);color:#f2f2f2!important}
.sx-btn-black:hover{background:var(--sx-g900)}
.sx-btn-black:disabled{opacity:.5;cursor:default}
.sx-btn-gray{background:var(--sx-g100);color:var(--sx-ink)!important}
.sx-btn-gray:hover{background:var(--sx-g200)}
.sx-btn-block{width:100%}
.sx-btn-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.sx-mark-brand{display:inline-flex;color:var(--sx-b500)}
.sx-mark-lg{width:24px;height:24px}

/* Locked-style card */
.sx-locked{gap:12px;padding:16px;border-radius:24px;box-shadow:var(--sx-shadow-200)}
.sx-locked-head{display:flex;flex-direction:column;gap:14px}
.sx-locked-copy{flex:1;min-width:0;padding:12px}
.sx-locked-sub{color:var(--sx-g900);font-size:15px;line-height:20px;font-weight:500}
.sx-locked-actions{display:flex;flex-shrink:0;align-items:center;gap:14px}
@media (min-width:640px){.sx-locked-head{flex-direction:row;align-items:center}}
.sx-footnote{display:flex;flex-wrap:wrap;align-items:center;gap:4px;color:var(--sx-g700);font-size:15px;line-height:20px;font-weight:500}
.sx-footnote-strong{color:var(--sx-ink)}
.sx-hourglass{flex-shrink:0;animation:sxHourglass 4s cubic-bezier(.22,1,.36,1) infinite}
.sx-error{color:#cb2a2f;font-size:13px}
.sx-admin-note{color:var(--sx-g900);font-size:12px;line-height:16px}

/* Health card */
.sx-health{gap:16px;padding:16px;border-radius:32px;box-shadow:var(--sx-shadow-medium)}
.sx-health-top{display:flex;align-items:flex-start;gap:20px;min-height:96px}
.sx-ring{position:relative;flex-shrink:0}
.sx-ring svg{display:block;width:100%;height:100%;overflow:visible}
.sx-ring-lg{width:112px;height:112px}
.sx-ring-sm{width:80px;height:80px}
.sx-ring-center{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none}
.sx-notch{transition:transform .15s ease-out;transform-box:fill-box;transform-origin:center}
@media (hover:hover){.sx-notch:hover{transform:scale(1.35)}}
.sx-mark{position:relative;display:inline-block;flex-shrink:0}
.sx-mark-dot{position:absolute;border-radius:999px;background:currentColor;opacity:.5;translate:-50% -50%;animation:sxMarkPulse 2s ease-in-out infinite}
.sx-icon-btn{display:inline-flex;width:28px;height:28px;flex-shrink:0;align-items:center;justify-content:center;border-radius:999px;background:var(--sx-g100);color:var(--sx-ink);transition:background .15s}
.sx-icon-btn:hover{background:var(--sx-g200)}
.sx-lock{flex-shrink:0;color:var(--sx-g700)}
.sx-mini-title-row{display:flex;min-width:0;align-items:center;gap:6px}
.sx-info{display:flex;color:var(--sx-g700);cursor:help}
.sx-badge-outline{gap:5px}
.sx-badge-outline svg,.sx-badge-outline img{flex-shrink:0}
.sx-brand-logo{display:block;flex-shrink:0;border-radius:4px;object-fit:contain}
.sx-notch-off{fill:var(--sx-g200);fill-opacity:.8;animation:sxNotch .4s ease-out both}
.sx-notch-on{animation:sxNotch .4s ease-out both}
.sx-notch-on.good{fill:#45a557}.sx-notch-on.mid{fill:#ffb224}.sx-notch-on.low{fill:#e5484d}
.sx-ring-avatar{display:flex;width:64%;height:64%;align-items:center;justify-content:center;overflow:hidden;border-radius:999px;background:#6e3fc6;color:#fff;font-size:34px;font-weight:500}
.sx-ring-avatar img{width:100%;height:100%;object-fit:cover}
.sx-ring-number{color:var(--sx-g900);font-size:18px;font-weight:600;font-variant-numeric:tabular-nums}
.sx-health-copy{display:flex;min-width:0;flex:1;flex-direction:column;justify-content:center;gap:4px;align-self:stretch}
.sx-health-score{font-size:25px;line-height:36px;font-weight:600}
.sx-health-score.good{color:#297a3a}.sx-health-score.mid{color:#a35200}.sx-health-score.low{color:#cb2a2f}.sx-health-score.none{color:var(--sx-g700)}
.sx-health-name{font-size:17px;line-height:24px;font-weight:500;letter-spacing:-.34px}
.sx-health-meta{color:var(--sx-g700);font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.sx-summary{display:flex;min-height:154px;flex-direction:column;justify-content:space-between;gap:6px;padding:20px;border-radius:24px;background:var(--sx-b100)}
.sx-summary-title{color:var(--sx-b900);font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.sx-summary-body{flex:1;color:var(--sx-b600);font-size:15px;line-height:20px;letter-spacing:-.28px}
.sx-summary-foot{color:var(--sx-b900);font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px}

/* Autopilot card */
.sx-auto{gap:16px;padding:20px;border-radius:32px;box-shadow:var(--sx-shadow-200)}
.sx-auto-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sx-auto-orb{width:30px;height:30px;flex:0 0 30px;display:flex;align-items:center;justify-content:center;overflow:visible}
.sx-auto-orb canvas,.sx-auto-orb svg{width:24px!important;height:24px!important;max-width:24px;max-height:24px}
.sx-auto-text{max-width:20rem;margin-top:4px!important;color:var(--sx-g900);font-size:15px;line-height:20px;letter-spacing:-.28px}
.sx-brand-text{color:var(--sx-b600)}
.sx-auto-people{display:flex;align-items:center;gap:10px}
.sx-avatar-group{display:flex}
.sx-avatar-group img{width:24px;height:24px;border-radius:999px;object-fit:cover;box-shadow:0 0 0 2px var(--sx-white);background:var(--sx-g100)}
.sx-avatar-group > *+*{margin-left:-8px}
.sx-avatar-initial{display:inline-flex;width:24px;height:24px;align-items:center;justify-content:center;border-radius:999px;box-shadow:0 0 0 2px var(--sx-white);color:#fff;font-size:10px;font-weight:600}
.sx-auto-more{font-size:12px;line-height:16px;font-weight:500;letter-spacing:.12px;font-variant-numeric:tabular-nums}
.sx-auto-caption{color:var(--sx-g700);font-size:12px;line-height:16px}
.sx-chart{position:relative;height:128px;animation:sxReveal 1.4s cubic-bezier(.33,1,.68,1) both}
.sx-chart svg{display:block;width:100%;height:100%;overflow:visible}
.sx-chart-ref{stroke:var(--sx-b400);stroke-dasharray:4 4;stroke-width:1}
.sx-chart-line{stroke:var(--sx-b600);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}
.sx-chart-label{position:absolute;right:-12px;padding:4px 8px;border-radius:6px;background:var(--sx-white);box-shadow:var(--sx-shadow-300);font-family:"Geist Mono",ui-monospace,monospace;font-size:12px;line-height:16px;font-weight:500;font-variant-numeric:tabular-nums}
.sx-chart-dot{position:absolute;right:-6px;width:12px;height:12px;border-radius:999px;background:var(--sx-b600);box-shadow:0 0 0 2px var(--sx-white),0 0 0 6px rgba(139,123,210,.1)}
.sx-chart-pulse{position:absolute;right:-10px;width:20px;height:20px;border-radius:999px;border:1.5px solid rgba(139,123,210,.4);animation:sxPulseRing 3s linear infinite}
.sx-chart-caption{display:flex;align-items:center;justify-content:space-between;margin-top:4px;color:var(--sx-g700);font-size:12px;line-height:16px}

/* Mini (status) card */
.sx-mini{gap:16px;padding:16px;border-radius:24px;box-shadow:var(--sx-shadow-200)}
.sx-mini-head{display:flex;height:24px;align-items:center;justify-content:space-between;gap:8px}
.sx-mini-title{font-size:15px;line-height:20px;font-weight:500}
.sx-mini-body{display:flex;align-items:center;justify-content:space-between;gap:8px}
.sx-mini-left{display:flex;align-items:center;gap:8px}
.sx-mini-right{display:flex;min-width:0;flex-direction:column;align-items:flex-end;gap:2px;text-align:right;font-size:12px;line-height:16px}
.sx-mini-label{color:var(--sx-g700)}
.sx-mini-value{font-weight:500}
.sx-cov{position:relative;display:grid;width:40px;height:40px;flex-shrink:0;place-items:center}
.sx-cov.good{color:#45a557}.sx-cov.mid{color:#ffb224}.sx-cov.low{color:#cb2a2f}
.sx-cov > svg{position:absolute;inset:0;width:100%;height:100%}
.sx-cov-track{stroke:var(--sx-g300)}
.sx-cov-inner{position:relative;display:flex;width:32px;height:32px;align-items:center;justify-content:center;border-radius:999px;background:var(--sx-g100);color:var(--sx-ink)}

/* Rate card */
.sx-rep{gap:16px;padding:16px;border-radius:32px;box-shadow:var(--sx-shadow-medium)}
.sx-rep-clickable{position:relative;cursor:pointer;transition:box-shadow .15s}
.sx-rep-clickable:hover{box-shadow:var(--sx-shadow-medium),0 0 0 1px #e5e5e5}
.sx-card-link{position:absolute;inset:0;z-index:1;border-radius:inherit}
.sx-rep-clickable a:not(.sx-card-link),.sx-rep-clickable button{position:relative;z-index:2}
.sx-rep-top{display:flex;align-items:flex-start;gap:20px;min-height:80px}
.sx-rep-copy{display:flex;min-width:0;flex:1;flex-direction:column;gap:2px}
.sx-rep-value{font-size:20px;line-height:28px;font-weight:600}
.sx-rep-value.muted{color:var(--sx-g700)}
.sx-rep-count{font-size:30px;line-height:36px;font-variant-numeric:tabular-nums}
.sx-rep-name{color:var(--sx-g900);font-size:15px;line-height:20px;font-weight:500;letter-spacing:-.28px}
.sx-rep-desc{color:var(--sx-g700);font-size:12px;line-height:16px}

/* Channels card */
.sx-channels{gap:16px;padding:20px;border-radius:32px;box-shadow:none}
.sx-email-brand-icon{display:flex;align-items:center;justify-content:center;width:48px;height:48px;border-radius:999px;background:#fff;border:1px solid var(--sx-g200);flex-shrink:0}
.sx-email-preference-note{font-size:12px;line-height:18px;color:var(--sx-g700);margin-top:8px!important}
/* Bantico dialog: compact selection layout, using our platform's Geist and scrim tokens. */
@keyframes sx-approval-overlay-in{from{opacity:0}to{opacity:1}}
@keyframes sx-approval-dialog-in{from{opacity:0;transform:translateY(8px) scale(.985)}to{opacity:1;transform:translateY(0) scale(1)}}
.sx-approval-mode-backdrop{--sx-dialog-scrim:#00000036;position:fixed;inset:0;isolation:isolate;z-index:9999;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--sx-dialog-scrim);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px);user-select:none;animation:sx-approval-overlay-in 250ms cubic-bezier(.16,1,.3,1) both}
.sx-approval-mode-modal{width:min(100%,550px);max-height:calc(100dvh - 40px);display:flex;flex-direction:column;overflow:hidden;background:#fff;color:var(--sx-ink);border-radius:26px;box-shadow:0 14px 38px #00000012;user-select:text;animation:sx-approval-dialog-in 250ms cubic-bezier(.16,1,.3,1) both}
.sx-approval-mode-content{padding:22px 22px 20px;overflow-y:auto;min-height:0}
.sx-approval-mode-top{display:flex;align-items:center;justify-content:space-between;min-height:22px;margin-bottom:19px}
.sx-approval-mode-accent{display:block;width:23px;height:5px;border-radius:99px;background:var(--sx-b700)}
.sx-approval-mode-close{display:flex;align-items:center;justify-content:center;width:28px;height:28px;color:var(--sx-g700);border-radius:999px;background:transparent;font-size:23px;line-height:1;transition:background .15s,color .15s}
.sx-approval-mode-close:hover{background:var(--sx-g100);color:var(--sx-ink)}
.sx-approval-mode-header h2{max-width:445px;font-size:23px;line-height:29px;letter-spacing:-.65px;font-weight:600;margin:0}
.sx-approval-mode-header p{font-size:14px;line-height:20px;color:var(--sx-g900);margin-top:7px}
.sx-approval-mode-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin-top:23px}
.sx-approval-mode-option{position:relative;display:flex;flex-direction:column;align-items:flex-start;text-align:left;min-height:191px;width:100%;gap:0;border:1px solid #dfdfdf!important;border-radius:20px;padding:14px;background:#fff;transition:border-color .15s,box-shadow .15s,background .15s;cursor:pointer}
.sx-approval-mode-option:hover{border-color:#a8a8a8!important;background:#fcfcfc}
.sx-approval-mode-option.active{border:2px solid #171717!important;padding:13px;background:#fff}
.sx-approval-mode-option:focus-visible{outline:2px solid var(--sx-b700);outline-offset:3px}
.sx-approval-mode-option-icon{display:flex;align-items:center;justify-content:center;width:44px;height:44px;flex-shrink:0;border-radius:14px;background:#f2f2f2;color:#666;margin-bottom:14px}
.sx-approval-mode-option-text{display:flex;flex-direction:column;gap:5px;color:var(--sx-g900);font-size:12px;line-height:17px;max-width:100%;padding-right:3px}
.sx-approval-mode-option-text strong{color:var(--sx-ink);font-size:14px;line-height:20px;font-weight:600;letter-spacing:-.2px}
.sx-approval-mode-selection{position:absolute;right:14px;top:15px;width:17px;height:17px;border:1.5px solid #ddd;border-radius:50%;background:#fff}
.sx-approval-mode-option.active .sx-approval-mode-selection{border:5px solid var(--sx-b700)}
.sx-weekly-updates{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-top:17px;padding:15px;border:1px solid #e6e6e6;border-radius:16px;background:#fff}
.sx-weekly-updates-copy{display:flex;flex-direction:column;min-width:0;gap:4px;font-size:12px;line-height:17px;color:#777}
.sx-weekly-updates-copy strong{font-size:14px;line-height:20px;font-weight:600;color:#171717}
.sx-weekly-updates-copy small{font-size:11px;line-height:16px;color:#929292}
/* Delivery tests appear only to internal admins; the production customer modal is unchanged. */
.sx-admin-mail-tests{margin-top:14px;padding:15px;border:1px solid #e6e6e6;border-radius:16px;background:#fafafa}
.sx-admin-mail-tests>strong{display:block;color:#171717;font-size:13px;font-weight:600}
.sx-admin-mail-tests>p{margin:5px 0 0;font-size:12px;line-height:18px;color:#777}
.sx-admin-mail-test-buttons{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}
.sx-admin-mail-test-buttons button{padding:9px 11px!important;background:#fff!important;border:1px solid #dedede!important;color:#171717!important;border-radius:999px!important;font-size:12px;font-weight:500;cursor:pointer}
.sx-admin-mail-test-buttons button:hover:not(:disabled){background:#f0f0f0!important}
.sx-admin-mail-test-buttons button:disabled{opacity:.55;cursor:wait}
.sx-admin-mail-tests .sx-admin-mail-success{color:#256e45;font-size:12px;line-height:18px;margin-top:10px}
.sx-weekly-updates-switch{display:flex;align-items:center;flex:none;width:40px;height:24px;padding:3px;border-radius:999px!important;border:0!important;background:#dedede!important;cursor:pointer;transition:background .2s}
.sx-weekly-updates-switch.is-on{background:#171717!important}
.sx-weekly-updates-switch:focus-visible{outline:2px solid var(--sx-b700);outline-offset:3px}
.sx-weekly-updates-switch:disabled{cursor:wait;opacity:.6}
.sx-weekly-updates-knob{display:block;width:18px;height:18px;border-radius:50%;background:#fff;box-shadow:0 1px 2px #00000020;transform:translateX(0);transition:transform .2s}
.sx-weekly-updates-switch.is-on .sx-weekly-updates-knob{transform:translateX(16px)}
.sx-approval-mode-note{display:flex;align-items:flex-start;gap:9px;padding:10px 12px;margin-top:14px;background:#f4f4f4;border-radius:14px;color:#737373;font-size:12px;line-height:17px}
.sx-approval-mode-note svg{flex-shrink:0;margin-top:1px;color:#999}
.sx-approval-mode-error{font-size:13px;line-height:19px;color:#b91c1c;margin-top:12px}
.sx-approval-mode-actions{display:flex;align-items:center;gap:10px;padding:18px 22px;border-top:1px solid #eee;background:#fff}
.sx-approval-mode-actions button{display:flex;align-items:center;justify-content:center;flex:1;height:38px;border-radius:999px;font-size:13px;font-weight:600;transition:background .15s,opacity .15s}
.sx-approval-mode-actions button:disabled{cursor:not-allowed;opacity:.6}
.sx-approval-mode-cancel{background:#f2f2f2!important;color:#171717!important}
.sx-approval-mode-cancel:hover:not(:disabled){background:#e8e8e8!important}
.sx-approval-mode-save{background:#171717!important;color:#fff!important}
.sx-approval-mode-save:hover:not(:disabled){background:#333!important}
@media(max-width:520px){.sx-approval-mode-backdrop{padding:12px}.sx-approval-mode-modal{border-radius:22px;max-height:calc(100dvh - 24px)}.sx-approval-mode-content{padding:18px}.sx-approval-mode-header h2{font-size:21px;line-height:26px}.sx-approval-mode-options{gap:9px}.sx-approval-mode-option{padding:11px;min-height:210px;border-radius:16px}.sx-approval-mode-option.active{padding:10px}.sx-approval-mode-option-text strong{font-size:13px;line-height:18px}.sx-approval-mode-actions{padding:14px 18px}}
@media(max-width:380px){.sx-approval-mode-options{grid-template-columns:1fr}.sx-approval-mode-option{min-height:0}.sx-approval-mode-option.active{min-height:0}}
@media(prefers-reduced-motion:reduce){.sx-approval-mode-backdrop,.sx-approval-mode-modal{animation:none}}

.sx-whatsapp{display:block;width:24px;height:24px;flex-shrink:0;color:var(--sx-ink)}
.sx-channel-list{display:flex;flex-direction:column}
.sx-channel-row{display:flex;align-items:center;gap:10px;margin:0 -8px;padding:8px;border-radius:12px;transition:background .15s}
.sx-channel-row:hover{background:var(--sx-g100)}
.sx-channel-icon{display:flex;width:32px;height:32px;flex-shrink:0;align-items:center;justify-content:center;border-radius:10px;font-size:12px;font-weight:700}
.sx-channel-icon.linkedin{background:#e7f3ff}
.sx-channel-icon.reddit{background:#fff6f0}
.sx-channel-name{flex:1;font-size:15px;font-weight:500}

/* Responsive */
@media (max-width:639px){
  .sx-section{padding:24px 8px}
  .sx-hero{height:280px;margin:0 -8px;border-radius:32px;padding:16px 18px}
  .sx-hero-top{gap:8px}.sx-hero-mark{width:24px;height:24px}
  .sx-hero-label{font-size:17px;line-height:24px}
  .sx-hero-bottom{gap:24px}
  .sx-hero-title{font-size:30px;line-height:36px;letter-spacing:-.8px}
  .sx-hero-text{font-size:17px;line-height:24px;font-weight:400}
  .sx-hero-cta{height:40px;padding:0 16px;font-size:15px}
  .sx-stats{gap:8px}
  .sx-stat{padding:12px;gap:8px}
  .sx-stat-link{display:none}
  .sx-stat-bottom{flex-direction:column-reverse;align-items:flex-start}
  .sx-stat-label{font-size:12px}
  .sx-toolbar{flex-direction:column;align-items:stretch}
  .sx-chips{overflow-x:auto;scrollbar-width:none}
  .sx-row-trailing{gap:6px}
  .sx-hide-sm{display:none}
}

@keyframes sxNotch{from{opacity:0;transform:scale(0)}}
@keyframes sxMarkPulse{0%,100%{opacity:.5;transform:scale(1)}50%{opacity:1;transform:scale(1.5)}}
@keyframes sxFade{from{opacity:0}}
@keyframes sxMenu{from{opacity:0;transform:translateY(-8px) scale(.95)}}
@keyframes sxPulse{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes sxDrift{from{background-position:0 0,2px 3px}to{background-position:180px 90px,92px 48px}}
@keyframes sxHourglass{0%,40%{rotate:0deg}50%,90%{rotate:180deg}100%{rotate:360deg}}
@keyframes sxPulseRing{0%{opacity:.5;transform:scale(.5)}100%{opacity:0;transform:scale(1.75)}}
@keyframes sxReveal{from{clip-path:inset(-40px 100% -12px 0)}to{clip-path:inset(-40px -40px -12px 0)}}
/* Dashboard cards: remove shadows and use a soft gray border. */
.sx-page .sx-card,
.sx-page .sx-stat,
.sx-page .sx-hero,
.sx-page .sx-market-preview,
.sx-page .sx-list,
.sx-page .sx-locked,
.sx-page .sx-health,
.sx-page .sx-auto,
.sx-page .sx-mini,
.sx-page .sx-rep,
.sx-page .sx-channels {
  box-shadow: none !important;
  border: 1px solid #e7e7ea !important;
}
.sx-page .sx-rep-clickable:hover {
  box-shadow: none !important;
  border-color: #ddddE3 !important;
}

.sx-page .sx-rep .sx-notch-on.good{fill:var(--sx-b600)}
@media (prefers-reduced-motion:reduce){.sx-page *{animation:none!important;transition:none!important}}
`;

const SHOW_FULL_ADMIN_DASHBOARD = false;

export default function BanticoVisitorsFull() {
  const { showAdminTools } = useViewMode();
  const [period, setPeriod] = useState("All time");
  const [acquisitionRunning, setAcquisitionRunning] = useState(false);
  const [leadDiscoveryEnabled, setLeadDiscoveryEnabled] = useState(false);
  const [campaignsEnabled, setCampaignsEnabled] = useState(false);
  const [directOutreachEnabled, setDirectOutreachEnabled] = useState(false);
  const [postOutreachEnabled, setPostOutreachEnabled] = useState(false);
  const [inboxSyncEnabled, setInboxSyncEnabled] = useState(false);

  // Existing acquisitionControl fields are the LinkedIn runtime controls.
  const [plannedAcquisitionSystems, setPlannedAcquisitionSystems] = useState({
    leadDiscovery: false,
    campaigns: false,
    directOutreach: false,
    postOutreach: false,
    inboxSync: false,
  });

  // Reddit runs independently from LinkedIn.
  const [redditAcquisitionRunning, setRedditAcquisitionRunning] = useState(false);
  const [redditLeadDiscoveryEnabled, setRedditLeadDiscoveryEnabled] = useState(false);
  const [redditCampaignsEnabled, setRedditCampaignsEnabled] = useState(false);
  const [redditDirectOutreachEnabled, setRedditDirectOutreachEnabled] = useState(false);
  const [redditPostOutreachEnabled, setRedditPostOutreachEnabled] = useState(false);
  const [redditInboxSyncEnabled, setRedditInboxSyncEnabled] = useState(false);

  const [plannedRedditSystems, setPlannedRedditSystems] = useState({
    leadDiscovery: false,
    campaigns: false,
    directOutreach: false,
    postOutreach: false,
    inboxSync: false,
  });

  const [linkedInLeadDiscoveryRunning, setLinkedInLeadDiscoveryRunning] =
    useState(false);
  const [redditOutreachRunning, setRedditOutreachRunning] =
    useState(false);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] = useState(0);

  const [
    dashboardSectionOrder,
    setDashboardSectionOrder,
  ] = useState<
    DashboardSectionId[]
  >([
    ...DEFAULT_DASHBOARD_SECTION_ORDER,
  ]);

  const [
    draggedDashboardSection,
    setDraggedDashboardSection,
  ] = useState<
    DashboardSectionId | null
  >(null);

  const [
    dashboardDropTarget,
    setDashboardDropTarget,
  ] = useState<
    DashboardSectionId | null
  >(null);

  const {
    user,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
    loading: workspaceContextLoading,
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  const [dashboardLeads, setDashboardLeads] = useState<DashboardLead[]>([]);
  const [dashboardLinkedInLeads, setDashboardLinkedInLeads] =
    useState<DashboardLinkedInLead[]>([]);
  const [dashboardXLeads, setDashboardXLeads] =
    useState<DashboardXLead[]>([]);
  const [
    dashboardXDiscoveryRuns,
    setDashboardXDiscoveryRuns,
  ] = useState<DashboardXDiscoveryRun[]>([]);
  const [
    dashboardXIntegration,
    setDashboardXIntegration,
  ] = useState<DashboardXIntegrationState>({
    connected: false,
    connectionStatus: "",
    username: "",
    oauthStartedAtMs: 0,
    connectedAtMs: 0,
    disconnectedAtMs: 0,
    updatedAtMs: 0,
  });
  const [dashboardLeadsLoading, setDashboardLeadsLoading] = useState(false);
  const [dashboardLeadsError, setDashboardLeadsError] = useState("");
  const [dashboardLeadsStatus, setDashboardLeadsStatus] = useState("");
  const [dashboardLeadDiscoveryRunning, setDashboardLeadDiscoveryRunning] =
    useState(false);

  const [dashboardCampaigns, setDashboardCampaigns] =
    useState<DashboardCampaign[]>([]);
  const [dashboardCampaignsLoading, setDashboardCampaignsLoading] =
    useState(false);
  const [dashboardCampaignsError, setDashboardCampaignsError] =
    useState("");

  const [
    dashboardCampaignAudienceByCampaign,
    setDashboardCampaignAudienceByCampaign,
  ] = useState<
    Record<string, CampaignAudienceProfile[]>
  >({});

  const [
    dashboardCampaignOutreachByCampaign,
    setDashboardCampaignOutreachByCampaign,
  ] = useState<
    Record<string, DashboardCampaignOutreach[]>
  >({});

  const [
    dashboardPostOutreachPosts,
    setDashboardPostOutreachPosts,
  ] = useState<
    DashboardPostOutreachPost[]
  >([]);

  const [
    dashboardLinkedInPosts,
    setDashboardLinkedInPosts,
  ] = useState<
    DashboardPostOutreachPost[]
  >([]);

  const [
    dashboardBackendLogs,
    setDashboardBackendLogs,
  ] = useState<
    DashboardLiveLogRow[]
  >([]);

  const [
    dashboardLinkedInInboxMessages,
    setDashboardLinkedInInboxMessages,
  ] = useState<
    DashboardLinkedInInboxMessage[]
  >([]);

  /*
   * Internal admin log feed.
   *
   * Unlike the customer-specific cards on the left, this feed intentionally
   * spans every customer WorkSpace so an operator can see which company/base
   * produced each backend event.
   */
  const [
    adminWorkspaceNames,
    setAdminWorkspaceNames,
  ] = useState<
    Record<string, string>
  >({});

  const [
    adminGlobalLogSources,
    setAdminGlobalLogSources,
  ] = useState<
    Record<string, DashboardLiveLogRow[]>
  >({});

  const [
    adminGlobalLogsLoading,
    setAdminGlobalLogsLoading,
  ] = useState(false);

  const [
    adminGlobalLogsError,
    setAdminGlobalLogsError,
  ] = useState("");

  const [
    dashboardChatActivity,
    setDashboardChatActivity,
  ] = useState<
    Record<string, DashboardChatActivity>
  >({});

  const [campaignContext, setCampaignContext] = useState({
    organisationId: "",
    workspaceId: "",
    role: "",
    loading: true,
    error: "",
  });

  const [companySpace, setCompanySpace] = useState<CompanySpaceProfile>({
    name: "Company space",
    websiteUrl: "",
    description: "",
    offering: "",
    offeringType: "",
    industry: "",
    country: "",
    logoUrl: "",
  });

  const {
    organisationId,
    workspaceId,
    role,
    loading: campaignContextLoading,
  } = campaignContext;

  const canEdit =
    role === "owner" ||
    role === "admin" ||
    role === "member";

  const workspaceReady = Boolean(
    !campaignContextLoading &&
      user &&
      organisationId &&
      workspaceId &&
      canEdit
  );

  // Lead discovery should not depend on the campaign editor role check.
  // As soon as the signed-in user and Bantico IDs are resolved, the dashboard
  // Run button can call findLeadsAutomatically again.
  const leadDiscoveryReady = Boolean(
    user &&
      organisationId &&
      workspaceId
  );

  const applyAcquisitionControl = (
    control: Record<string, unknown>,
  ) => {
    // Existing fields remain LinkedIn for backend compatibility.
    setAcquisitionRunning(control.engineRunning === true);
    setLeadDiscoveryEnabled(control.leadDiscovery === true);
    setCampaignsEnabled(control.campaigns === true);
    setDirectOutreachEnabled(control.directOutreach === true);
    setPostOutreachEnabled(control.postOutreach === true);
    setInboxSyncEnabled(control.inboxSync === true);

    // Reddit has its own independent runtime flags.
    setRedditAcquisitionRunning(control.redditEngineRunning === true);
    setRedditLeadDiscoveryEnabled(control.redditLeadDiscovery === true);
    setRedditCampaignsEnabled(control.redditCampaigns === true);
    setRedditDirectOutreachEnabled(control.redditDirectOutreach === true);
    setRedditPostOutreachEnabled(control.redditPostOutreach === true);
    setRedditInboxSyncEnabled(control.redditInboxSync === true);
  };

  const persistAcquisitionControl = async (
    patch: Record<string, boolean>,
  ) => {
    if (!organisationId || !workspaceId) return;

    const workspaceReference = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );

    await setDoc(
      workspaceReference,
      {
        acquisitionControl: {
          ...patch,
          updatedAt: serverTimestamp(),
          updatedBy: user?.uid || null,
        },
      },
      { merge: true },
    );
  };

  const runLinkedInLeadDiscovery = async () => {
    if (
      !user ||
      !organisationId ||
      !workspaceId ||
      linkedInLeadDiscoveryRunning
    ) {
      return;
    }

    setLinkedInLeadDiscoveryRunning(true);

    try {
      const functions = getFunctions(
        auth.app,
        "europe-west3",
      );

      const discoverLinkedInLeads =
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          Record<string, unknown>
        >(
          functions,
          "discoverLinkedInLeads",
          {
            timeout: 330_000,
          },
        );

      const response =
        await discoverLinkedInLeads({
          organisationId,
          workspaceId,
        });

      console.info(
        "[Bantico Dashboard] LinkedIn lead discovery RUN NOW result:",
        response.data,
      );
    } catch (error) {
      console.error(
        "[Bantico Dashboard] LinkedIn lead discovery failed:",
        error,
      );
    } finally {
      setLinkedInLeadDiscoveryRunning(false);
    }
  };

  const runLinkedInAcquisitionNow = async () => {
    if (
      !user ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    const functions = getFunctions(
      auth.app,
      "europe-west3",
    );

    const runNow = httpsCallable<
      {
        organisationId: string;
        workspaceId: string;
      },
      {
        success?: boolean;
        campaignId?: string | null;
        prepared?: unknown;
        outreach?: unknown;
        senderReason?: string | null;
        sentCount?: number;
        attemptedCount?: number;
      }
    >(
      functions,
      "runAcquisitionAutopilotNow",
      {
        timeout: 570_000,
      },
    );

    const response =
      await runNow({
        organisationId,
        workspaceId,
      });

    console.info(
      "[Bantico Dashboard] Direct outreach RUN NOW result:",
      response.data,
    );

    if (
      response.data?.senderReason &&
      response.data.senderReason !== "sent"
    ) {
      console.info(
        "[Bantico Dashboard] First LinkedIn outreach result:",
        {
          reason:
            response.data.senderReason,
          sentCount:
            response.data.sentCount || 0,
          attemptedCount:
            response.data.attemptedCount || 0,
          campaignId:
            response.data.campaignId || null,
        },
      );
    }
  };

  const setOperatorSystem = async (
    key:
      | "engineRunning"
      | "leadDiscovery"
      | "campaigns"
      | "directOutreach"
      | "postOutreach"
      | "inboxSync",
    enabled: boolean,
  ) => {
    let patch: Record<string, boolean> = {
      [key]: enabled,
    };

    /*
     * A subsystem cannot actually run while the master engine is stopped.
     * Starting any child therefore starts the engine too.
     *
     * Direct outreach is a complete DM acquisition chain:
     * existing untouched leads -> campaign queue -> outreach -> inbox sync.
     * Lead discovery is enabled as well, but the backend only refills after
     * existing unsent leads have been worked first.
     */
    if (enabled) {
      if (key === "engineRunning") {
        /*
         * The master engine must never reset child controls from acquisitionPlan.
         * Older customer bases may not have a populated acquisitionPlan, which
         * previously caused Play on the engine to write every child back to false.
         */
        patch = {
          engineRunning: true,
        };
      } else if (key === "directOutreach") {
        patch = {
          engineRunning: true,
          leadDiscovery: true,
          campaigns: true,
          directOutreach: true,
          inboxSync: true,
        };
      } else {
        patch = {
          engineRunning: true,
          [key]: true,
        };
      }
    } else if (key === "engineRunning") {
      patch = {
        engineRunning: false,
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,
      };
    } else if (key === "directOutreach") {
      patch = {
        directOutreach: false,
        campaigns: false,
        leadDiscovery: false,
        inboxSync: false,
      };
    }

    // Optimistic UI update so the button visibly responds immediately.
    if ("engineRunning" in patch) {
      setAcquisitionRunning(patch.engineRunning === true);
    }
    if ("leadDiscovery" in patch) {
      setLeadDiscoveryEnabled(patch.leadDiscovery === true);
    }
    if ("campaigns" in patch) {
      setCampaignsEnabled(patch.campaigns === true);
    }
    if ("directOutreach" in patch) {
      setDirectOutreachEnabled(patch.directOutreach === true);
    }
    if ("postOutreach" in patch) {
      setPostOutreachEnabled(patch.postOutreach === true);
    }
    if ("inboxSync" in patch) {
      setInboxSyncEnabled(patch.inboxSync === true);
    }

    try {
      await persistAcquisitionControl(patch);

      // Play/Run is handled by the card's single Play button.
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Could not start/persist acquisition control:",
        error,
      );
    }
  };

  const setRedditOperatorSystem = async (
    key:
      | "redditEngineRunning"
      | "redditLeadDiscovery"
      | "redditCampaigns"
      | "redditDirectOutreach"
      | "redditPostOutreach"
      | "redditInboxSync",
    enabled: boolean,
  ) => {
    let patch: Record<string, boolean> = {
      [key]: enabled,
    };

    if (enabled) {
      if (key === "redditEngineRunning") {
        /*
         * Do not derive live child controls from acquisitionPlan here.
         * Snapbook and other older bases can have an empty/legacy plan while
         * their runtime controls are valid. Starting the master engine should
         * only start the master engine, never turn outreach back off.
         */
        patch = {
          redditEngineRunning: true,
        };
      } else if (key === "redditDirectOutreach") {
        patch = {
          redditEngineRunning: true,
          redditLeadDiscovery: true,
          redditCampaigns: true,
          redditDirectOutreach: true,
          redditInboxSync: true,
        };
      } else {
        patch = {
          redditEngineRunning: true,
          [key]: true,
        };
      }
    } else if (key === "redditEngineRunning") {
      patch = {
        redditEngineRunning: false,
        redditLeadDiscovery: false,
        redditCampaigns: false,
        redditDirectOutreach: false,
        redditPostOutreach: false,
        redditInboxSync: false,
      };
    } else if (key === "redditDirectOutreach") {
      patch = {
        redditDirectOutreach: false,
        redditCampaigns: false,
        redditLeadDiscovery: false,
        redditInboxSync: false,
      };
    }

    if ("redditEngineRunning" in patch) {
      setRedditAcquisitionRunning(patch.redditEngineRunning === true);
    }
    if ("redditLeadDiscovery" in patch) {
      setRedditLeadDiscoveryEnabled(patch.redditLeadDiscovery === true);
    }
    if ("redditCampaigns" in patch) {
      setRedditCampaignsEnabled(patch.redditCampaigns === true);
    }
    if ("redditDirectOutreach" in patch) {
      setRedditDirectOutreachEnabled(patch.redditDirectOutreach === true);
    }
    if ("redditPostOutreach" in patch) {
      setRedditPostOutreachEnabled(patch.redditPostOutreach === true);
    }
    if ("redditInboxSync" in patch) {
      setRedditInboxSyncEnabled(patch.redditInboxSync === true);
    }

    try {
      await persistAcquisitionControl(patch);

      // Play/Run is handled by the card's single Play button.

      if (
        enabled &&
        key === "redditInboxSync" &&
        user &&
        organisationId &&
        workspaceId
      ) {
        await syncDashboardRedditChats(
          user,
          organisationId,
          workspaceId,
        );
      }
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Could not persist Reddit acquisition control:",
        error,
      );
    }
  };


  useEffect(() => {
    if (!organisationId || !workspaceId) {
      applyAcquisitionControl({});
      setPlannedAcquisitionSystems({
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,
      });
      setPlannedRedditSystems({
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,
      });
      setPlannedRedditSystems({
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,
      });
      return;
    }

    const workspaceReference = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );

    return onSnapshot(
      workspaceReference,
      (snapshot) => {
        if (!snapshot.exists()) {
          applyAcquisitionControl({});
          setPlannedAcquisitionSystems({
            leadDiscovery: false,
            campaigns: false,
            directOutreach: false,
            postOutreach: false,
            inboxSync: false,
          });
          setPlannedRedditSystems({
            leadDiscovery: false,
            campaigns: false,
            directOutreach: false,
            postOutreach: false,
            inboxSync: false,
          });
          return;
        }

        const workspaceData =
          snapshot.data() as Record<string, unknown>;

        const acquisitionPlan =
          workspaceData.acquisitionPlan &&
          typeof workspaceData.acquisitionPlan === "object" &&
          !Array.isArray(workspaceData.acquisitionPlan)
            ? workspaceData.acquisitionPlan as Record<string, unknown>
            : {};

        const linkedinPlan =
          acquisitionPlan.linkedin &&
          typeof acquisitionPlan.linkedin === "object" &&
          !Array.isArray(acquisitionPlan.linkedin)
            ? acquisitionPlan.linkedin as Record<string, unknown>
            : {};

        const redditPlan =
          acquisitionPlan.reddit &&
          typeof acquisitionPlan.reddit === "object" &&
          !Array.isArray(acquisitionPlan.reddit)
            ? acquisitionPlan.reddit as Record<string, unknown>
            : {};

        const linkedinDm =
          linkedinPlan.dmOutreach &&
          typeof linkedinPlan.dmOutreach === "object" &&
          !Array.isArray(linkedinPlan.dmOutreach)
            ? linkedinPlan.dmOutreach as Record<string, unknown>
            : {};

        const linkedinPosting =
          linkedinPlan.posting &&
          typeof linkedinPlan.posting === "object" &&
          !Array.isArray(linkedinPlan.posting)
            ? linkedinPlan.posting as Record<string, unknown>
            : {};

        const redditDm =
          redditPlan.dmOutreach &&
          typeof redditPlan.dmOutreach === "object" &&
          !Array.isArray(redditPlan.dmOutreach)
            ? redditPlan.dmOutreach as Record<string, unknown>
            : {};

        const redditPosting =
          redditPlan.posting &&
          typeof redditPlan.posting === "object" &&
          !Array.isArray(redditPlan.posting)
            ? redditPlan.posting as Record<string, unknown>
            : {};

        const linkedinDmSelected =
          linkedinDm.enabled === true;

        const linkedinPostingSelected =
          linkedinPosting.enabled === true;

        const redditDmSelected =
          redditDm.enabled === true;

        const redditPostingSelected =
          redditPosting.enabled === true;

        const plannedSystems = {
          leadDiscovery: linkedinDmSelected,
          campaigns: linkedinDmSelected,
          directOutreach: linkedinDmSelected,
          postOutreach: linkedinPostingSelected,
          inboxSync: linkedinDmSelected,
        };

        const redditPlannedSystems = {
          leadDiscovery: redditDmSelected,
          campaigns: redditDmSelected,
          directOutreach: redditDmSelected,
          postOutreach: redditPostingSelected,
          inboxSync: redditDmSelected,
        };

        setPlannedAcquisitionSystems(plannedSystems);
        setPlannedRedditSystems(redditPlannedSystems);

        const control =
          workspaceData.acquisitionControl &&
          typeof workspaceData.acquisitionControl === "object" &&
          !Array.isArray(workspaceData.acquisitionControl)
            ? workspaceData.acquisitionControl as Record<string, unknown>
            : {};

        /*
         * New bases write acquisitionControl directly. For older bases that
         * already have an acquisitionPlan but no runtime control yet, derive
         * the initial runtime state from the saved plan instead of showing
         * every system as Running or every system as Stopped incorrectly.
         */
        if (Object.keys(control).length === 0) {
          const planEnabled =
            acquisitionPlan.enabled === true &&
            acquisitionPlan.autopilot !== false;

          applyAcquisitionControl({
            engineRunning:
              planEnabled &&
              Object.values(plannedSystems).some(Boolean),
            ...plannedSystems,
            redditEngineRunning:
              planEnabled &&
              Object.values(redditPlannedSystems).some(Boolean),
            redditLeadDiscovery:
              redditPlannedSystems.leadDiscovery,
            redditCampaigns:
              redditPlannedSystems.campaigns,
            redditDirectOutreach:
              redditPlannedSystems.directOutreach,
            redditPostOutreach:
              redditPlannedSystems.postOutreach,
            redditInboxSync:
              redditPlannedSystems.inboxSync,
          });
          return;
        }

        applyAcquisitionControl(control);
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not watch acquisition control:",
          error,
        );
        applyAcquisitionControl({});
        setPlannedAcquisitionSystems({
          leadDiscovery: false,
          campaigns: false,
          directOutreach: false,
          postOutreach: false,
          inboxSync: false,
        });
      },
    );
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (
      typeof window ===
        "undefined"
    ) {
      return;
    }

    if (
      !organisationId ||
      !workspaceId
    ) {
      setDashboardSectionOrder([
        ...DEFAULT_DASHBOARD_SECTION_ORDER,
      ]);
      return;
    }

    const storageKey =
      dashboardSectionOrderStorageKey(
        organisationId,
        workspaceId,
      );

    try {
      const stored =
        window.localStorage
          .getItem(
            storageKey,
          );

      if (!stored) {
        setDashboardSectionOrder([
          ...DEFAULT_DASHBOARD_SECTION_ORDER,
        ]);
        return;
      }

      setDashboardSectionOrder(
        normalizeDashboardSectionOrder(
          JSON.parse(
            stored,
          ),
        ),
      );
    } catch {
      setDashboardSectionOrder([
        ...DEFAULT_DASHBOARD_SECTION_ORDER,
      ]);
    }
  }, [
    organisationId,
    workspaceId,
  ]);

  function persistDashboardSectionOrder(
    nextOrder:
      DashboardSectionId[],
  ) {
    const normalized =
      normalizeDashboardSectionOrder(
        nextOrder,
      );

    setDashboardSectionOrder(
      normalized,
    );

    if (
      typeof window ===
        "undefined" ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    try {
      window.localStorage
        .setItem(
          dashboardSectionOrderStorageKey(
            organisationId,
            workspaceId,
          ),
          JSON.stringify(
            normalized,
          ),
        );
    } catch {
      // Reordering still works for this session even if localStorage is unavailable.
    }
  }

  function dashboardSectionVisualOrder(
    sectionId:
      DashboardSectionId,
  ) {
    const index =
      dashboardSectionOrder
        .indexOf(
          sectionId,
        );

    return (
      index >= 0
        ? index
        : DEFAULT_DASHBOARD_SECTION_ORDER
            .indexOf(
              sectionId,
            )
    ) + 10;
  }

  function startDashboardSectionDrag(
    event:
      React.DragEvent<HTMLElement>,
    sectionId:
      DashboardSectionId,
  ) {
    setDraggedDashboardSection(
      sectionId,
    );

    setDashboardDropTarget(
      null,
    );

    event.dataTransfer
      .setData(
        "text/plain",
        sectionId,
      );

    event.dataTransfer
      .setData(
        "application/x-bantico-dashboard-section",
        sectionId,
      );

    event.dataTransfer.effectAllowed =
      "move";
  }

  function dragOverDashboardSection(
    event:
      React.DragEvent<HTMLElement>,
    sectionId:
      DashboardSectionId,
  ) {
    if (
      !draggedDashboardSection ||
      draggedDashboardSection ===
        sectionId
    ) {
      return;
    }

    event.preventDefault();

    event.dataTransfer.dropEffect =
      "move";

    if (
      dashboardDropTarget !==
        sectionId
    ) {
      setDashboardDropTarget(
        sectionId,
      );
    }
  }

  function dropDashboardSection(
    event:
      React.DragEvent<HTMLElement>,
    targetSectionId:
      DashboardSectionId,
  ) {
    event.preventDefault();

    const transferredSection =
      event.dataTransfer
        .getData(
          "application/x-bantico-dashboard-section",
        ) ||
      event.dataTransfer
        .getData(
          "text/plain",
        );

    const sourceSectionId =
      (
        draggedDashboardSection ||
        transferredSection
      ) as DashboardSectionId;

    if (
      !DEFAULT_DASHBOARD_SECTION_ORDER
        .includes(
          sourceSectionId,
        ) ||
      sourceSectionId ===
        targetSectionId
    ) {
      setDraggedDashboardSection(
        null,
      );

      setDashboardDropTarget(
        null,
      );

      return;
    }

    const nextOrder = [
      ...dashboardSectionOrder,
    ];

    const sourceIndex =
      nextOrder.indexOf(
        sourceSectionId,
      );

    const targetIndex =
      nextOrder.indexOf(
        targetSectionId,
      );

    if (
      sourceIndex < 0 ||
      targetIndex < 0
    ) {
      setDraggedDashboardSection(
        null,
      );

      setDashboardDropTarget(
        null,
      );

      return;
    }

    nextOrder.splice(
      sourceIndex,
      1,
    );

    nextOrder.splice(
      targetIndex,
      0,
      sourceSectionId,
    );

    persistDashboardSectionOrder(
      nextOrder,
    );

    setDraggedDashboardSection(
      null,
    );

    setDashboardDropTarget(
      null,
    );
  }

  function endDashboardSectionDrag() {
    setDraggedDashboardSection(
      null,
    );

    setDashboardDropTarget(
      null,
    );
  }

  useEffect(() => {
    let cancelled = false;
    let unsubscribeWorkspaceProfile: (() => void) | null = null;
    let unsubscribeOrganisationProfile: (() => void) | null = null;

    const resetCompanySpace = () => {
      setCompanySpace({
        name: "Company space",
        websiteUrl: "",
        description: "",
        offering: "",
        offeringType: "",
        industry: "",
        country: "",
        logoUrl: "",
      });
    };

    if (workspaceContextLoading) {
      setCampaignContext((current) => ({
        ...current,
        loading: true,
        error: "",
      }));

      return () => {
        cancelled = true;
      };
    }

    if (
      !user ||
      !activeOrganisationId ||
      !activeWorkspaceId
    ) {
      setCampaignContext({
        organisationId: "",
        workspaceId: "",
        role: "",
        loading: false,
        error: "",
      });

      resetCompanySpace();

      return () => {
        cancelled = true;
      };
    }

    const organisationId =
      activeOrganisationId;

    const workspaceId =
      activeWorkspaceId;

    setCampaignContext({
      organisationId,
      workspaceId,
      role: "",
      loading: true,
      error: "",
    });

    /*
     * Clear the previous company immediately whenever the active base changes.
     * This prevents the Dashboard from briefly showing Bantico/Snapbook data
     * while the newly selected customer workspace is loading.
     */
    resetCompanySpace();

    const resolveCanonicalWorkspace =
      async () => {
        try {
          const workspaceRef =
            doc(
              db,
              "Organisation",
              organisationId,
              "WorkSpace",
              workspaceId,
            );

          const organisationRef =
            doc(
              db,
              "Organisation",
              organisationId,
            );

          const [
            workspaceSnap,
            organisationSnap,
          ] = await Promise.all([
            getDoc(workspaceRef),
            getDoc(organisationRef),
          ]);

          if (!workspaceSnap.exists()) {
            throw new Error(
              "WorkSpace does not exist.",
            );
          }

          const workspaceData =
            workspaceSnap.data() as Record<
              string,
              unknown
            >;

          const organisationData =
            organisationSnap.exists()
              ? (organisationSnap.data() as Record<
                  string,
                  unknown
                >)
              : {};

          const readObject = (
            value: unknown,
          ): Record<string, unknown> => {
            return value &&
              typeof value === "object" &&
              !Array.isArray(value)
              ? (value as Record<
                  string,
                  unknown
                >)
              : {};
          };

          const readLogoUrl = (
            value: unknown,
          ) => {
            if (
              typeof value ===
              "string"
            ) {
              return cleanDashboardString(
                value,
              );
            }

            const objectValue =
              readObject(value);

            return (
              cleanDashboardString(
                objectValue.url,
              ) ||
              cleanDashboardString(
                objectValue.logoUrl,
              )
            );
          };

          const buildCompanySpace = (
            nextWorkspaceData: Record<
              string,
              unknown
            >,
            nextOrganisationData: Record<
              string,
              unknown
            >,
          ): CompanySpaceProfile => {
            const rawBusinessProfile =
              readObject(
                nextWorkspaceData.businessProfile,
              );

            const workspaceOffering =
              readObject(
                nextWorkspaceData.offering,
              );

            const organisationOffering =
              readObject(
                nextOrganisationData.offering,
              );

            /*
             * Customer bases created from the admin signup panel store the
             * analyzed website data inside `offering`. Older Bantico workspaces
             * can still have the same data inside `businessProfile`, so the
             * Dashboard supports both shapes.
             */
            const companyName =
              cleanDashboardString(
                nextWorkspaceData.companyName,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.businessName,
              ) ||
              cleanDashboardString(
                nextOrganisationData.companyName,
              ) ||
              cleanDashboardString(
                nextOrganisationData.businessName,
              ) ||
              cleanDashboardString(
                nextOrganisationData.name,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.name,
              ) ||
              cleanDashboardString(
                rawBusinessProfile.companyName,
              ) ||
              cleanDashboardString(
                rawBusinessProfile.businessName,
              ) ||
              "Company space";

            const companyWebsite =
              cleanDashboardString(
                workspaceOffering.websiteUrl,
              ) ||
              cleanDashboardString(
                organisationOffering.websiteUrl,
              ) ||
              cleanDashboardString(
                rawBusinessProfile.websiteUrl,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.websiteUrl,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.website,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.url,
              ) ||
              cleanDashboardString(
                nextOrganisationData.websiteUrl,
              ) ||
              cleanDashboardString(
                nextOrganisationData.website,
              ) ||
              cleanDashboardString(
                nextOrganisationData.url,
              );

            const companyLogo =
              cleanDashboardString(
                rawBusinessProfile.logoUrl,
              ) ||
              readLogoUrl(
                rawBusinessProfile.logo,
              ) ||
              cleanDashboardString(
                nextWorkspaceData.logoUrl,
              ) ||
              readLogoUrl(
                nextWorkspaceData.logo,
              ) ||
              cleanDashboardString(
                nextOrganisationData.logoUrl,
              ) ||
              readLogoUrl(
                nextOrganisationData.logo,
              );

            return {
              name: companyName,
              websiteUrl:
                companyWebsite,
              description:
                cleanDashboardString(
                  workspaceOffering.description,
                ) ||
                cleanDashboardString(
                  organisationOffering.description,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.description,
                ) ||
                cleanDashboardString(
                  nextWorkspaceData.description,
                ) ||
                cleanDashboardString(
                  nextOrganisationData.description,
                ),
              offering:
                cleanDashboardString(
                  workspaceOffering.name,
                ) ||
                cleanDashboardString(
                  organisationOffering.name,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.offering,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.name,
                ) ||
                cleanDashboardString(
                  nextWorkspaceData.offeringName,
                ),
              offeringType:
                cleanDashboardString(
                  workspaceOffering.type,
                ) ||
                cleanDashboardString(
                  organisationOffering.type,
                ) ||
                cleanDashboardString(
                  nextWorkspaceData.companyType,
                ) ||
                cleanDashboardString(
                  nextOrganisationData.companyType,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.offeringType,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.type,
                ),
              industry:
                cleanDashboardString(
                  workspaceOffering.industry,
                ) ||
                cleanDashboardString(
                  organisationOffering.industry,
                ) ||
                cleanDashboardString(
                  nextWorkspaceData.industry,
                ) ||
                cleanDashboardString(
                  nextOrganisationData.industry,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.industry,
                ),
              country:
                cleanDashboardString(
                  nextWorkspaceData.country,
                ) ||
                cleanDashboardString(
                  nextOrganisationData.country,
                ) ||
                cleanDashboardString(
                  rawBusinessProfile.country,
                ),
              logoUrl: companyLogo,
            };
          };

          if (!cancelled) {
            setCompanySpace(
              buildCompanySpace(
                workspaceData,
                organisationData,
              ),
            );
          }

          let resolvedRole = "";

          /*
           * Internal Bantico admin access does not require us to create
           * Elisabeth as a People member inside every customer workspace.
           * Firestore rules already authorize the internal admin account.
           */
          if (
            isInternalAdmin &&
            isAdminCustomerMode
          ) {
            resolvedRole = "admin";
          } else if (
            String(
              workspaceData.ownerUid ||
                "",
            ) === user.uid
          ) {
            resolvedRole = "owner";
          } else {
            const personRef =
              doc(
                db,
                "Organisation",
                organisationId,
                "WorkSpace",
                workspaceId,
                "People",
                user.uid,
              );

            const personSnap =
              await getDoc(personRef);

            if (
              personSnap.exists()
            ) {
              const personData =
                personSnap.data() as Record<
                  string,
                  unknown
                >;

              const active =
                personData.active !==
                  false &&
                String(
                  personData.status ||
                    "",
                ) !== "disabled";

              if (active) {
                resolvedRole =
                  String(
                    personData.role ||
                      "member",
                  );
              }
            }
          }

          if (
            resolvedRole !==
              "owner" &&
            resolvedRole !==
              "admin" &&
            resolvedRole !==
              "member"
          ) {
            throw new Error(
              "Signed-in user is not an editable WorkSpace member.",
            );
          }

          if (!cancelled) {
            setCampaignContext({
              organisationId,
              workspaceId,
              role: resolvedRole,
              loading: false,
              error: "",
            });
          }

          /*
           * Keep the company card live. If the admin edits the customer base
           * or the customer later completes more onboarding fields, the
           * Dashboard updates without requiring a refresh.
           */
          let latestWorkspaceData =
            workspaceData;

          let latestOrganisationData =
            organisationData;

          const refreshCompanySpace =
            () => {
              if (cancelled) {
                return;
              }

              setCompanySpace(
                buildCompanySpace(
                  latestWorkspaceData,
                  latestOrganisationData,
                ),
              );
            };

          unsubscribeWorkspaceProfile =
            onSnapshot(
              workspaceRef,
              (snapshot) => {
                if (
                  !snapshot.exists()
                ) {
                  return;
                }

                latestWorkspaceData =
                  snapshot.data() as Record<
                    string,
                    unknown
                  >;

                refreshCompanySpace();
              },
              (error) => {
                console.error(
                  "[Bantico Dashboard] Could not listen to active workspace profile:",
                  error,
                );
              },
            );

          unsubscribeOrganisationProfile =
            onSnapshot(
              organisationRef,
              (snapshot) => {
                latestOrganisationData =
                  snapshot.exists()
                    ? (snapshot.data() as Record<
                        string,
                        unknown
                      >)
                    : {};

                refreshCompanySpace();
              },
              (error) => {
                console.error(
                  "[Bantico Dashboard] Could not listen to active organisation profile:",
                  error,
                );
              },
            );
        } catch (error) {
          console.error(
            "Failed to resolve active Bantico workspace:",
            {
              error,
              organisationId,
              workspaceId,
              userUid: user.uid,
              isInternalAdmin,
              isAdminCustomerMode,
            },
          );

          if (!cancelled) {
            setCampaignContext({
              organisationId,
              workspaceId,
              role: "",
              loading: false,
              error:
                error instanceof
                Error
                  ? error.message
                  : "Could not resolve WorkSpace.",
            });
          }
        }
      };

    void resolveCanonicalWorkspace();

    return () => {
      cancelled = true;
      unsubscribeWorkspaceProfile?.();
      unsubscribeOrganisationProfile?.();
    };
  }, [
    user,
    activeOrganisationId,
    activeWorkspaceId,
    workspaceContextLoading,
    isInternalAdmin,
    isAdminCustomerMode,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardLeads([]);
      setDashboardLinkedInLeads([]);
      setDashboardXLeads([]);
      setDashboardLeadsLoading(false);
      return;
    }

    setDashboardLeadsLoading(true);
    setDashboardLeadsError("");

    const leadsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Leads",
      );

    return onSnapshot(
      leadsRef,
      (snapshot) => {
        const leads =
          snapshot.docs
            // LinkedIn and X leads are handled separately so they never
            // get mislabeled as Reddit activity in the customer log.
            .filter((leadDoc) => {
              const raw =
                leadDoc.data() as Record<
                  string,
                  unknown
                >;

              return (
                !isDashboardLinkedInLead(raw) &&
                !isDashboardXLead(raw)
              );
            })
            .map((leadDoc) =>
              toDashboardLead(
                leadDoc.id,
                leadDoc.data() as Record<
                  string,
                  unknown
                >,
              ),
            )
            .filter(
              (lead) =>
                Boolean(
                  lead.redditUsername,
                ) &&
                lead.matchScore >= 40,
            )
            .sort(
              (first, second) =>
                second.matchScore - first.matchScore ||
                second.foundAtMs - first.foundAtMs,
            );

        setDashboardLeads(
          leads,
        );
        setDashboardLinkedInLeads(
          snapshot.docs
            .filter((leadDoc) =>
              isDashboardLinkedInLead(
                leadDoc.data() as Record<string, unknown>,
              ),
            )
            .map((leadDoc) =>
              toDashboardLinkedInLead(
                leadDoc.id,
                leadDoc.data() as Record<string, unknown>,
              ),
            )
            .filter((lead) => !lead.excluded),
        );
        setDashboardXLeads(
          snapshot.docs
            .filter((leadDoc) =>
              isDashboardXLead(
                leadDoc.data() as Record<string, unknown>,
              ),
            )
            .map((leadDoc) =>
              toDashboardXLead(
                leadDoc.id,
                leadDoc.data() as Record<string, unknown>,
              ),
            )
            .filter((lead) => !lead.excluded)
            .sort(
              (first, second) =>
                second.matchScore -
                  first.matchScore ||
                second.foundAtMs -
                  first.foundAtMs,
            ),
        );
        setDashboardLeadsLoading(
          false,
        );
        setDashboardLeadsError(
          "",
        );
      },
      (error) => {
        console.error(
          "Could not listen to Bantico Leads:",
          error,
        );

        setDashboardLeads([]);
        setDashboardLinkedInLeads([]);
        setDashboardXLeads([]);
        setDashboardLeadsLoading(
          false,
        );
        setDashboardLeadsError(
          error instanceof Error
            ? error.message
            : "Could not load Bantico leads.",
        );
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardCampaigns([]);
      setDashboardCampaignsLoading(
        false,
      );
      return;
    }

    setDashboardCampaignsLoading(
      true,
    );
    setDashboardCampaignsError(
      "",
    );

    const campaignsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Campaigns",
      );

    return onSnapshot(
      campaignsRef,
      (snapshot) => {
        const campaigns =
          snapshot.docs
            .map((campaignDoc) =>
              toDashboardCampaign(
                campaignDoc.id,
                campaignDoc.data() as Record<
                  string,
                  unknown
                >,
              ),
            )
            .sort(
              (first, second) =>
                second.updatedAtMs -
                first.updatedAtMs,
            );

        setDashboardCampaigns(
          campaigns,
        );
        setDashboardCampaignsLoading(
          false,
        );
        setDashboardCampaignsError(
          "",
        );
      },
      (error) => {
        console.error(
          "Could not listen to Bantico Campaigns:",
          error,
        );

        setDashboardCampaigns([]);
        setDashboardCampaignsLoading(
          false,
        );
        setDashboardCampaignsError(
          error instanceof Error
            ? error.message
            : "Could not load campaigns.",
        );
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId ||
      dashboardCampaigns.length === 0
    ) {
      setDashboardCampaignAudienceByCampaign(
        {},
      );
      return;
    }

    const unsubscribers =
      dashboardCampaigns.map(
        (campaign) =>
          onSnapshot(
            collection(
              db,
              "Organisation",
              organisationId,
              "WorkSpace",
              workspaceId,
              "Campaigns",
              campaign.id,
              "Leads",
            ),
            (snapshot) => {
              const audience =
                snapshot.docs
                  .map((leadDoc) => {
                    const data =
                      leadDoc.data() as
                        Record<
                          string,
                          unknown
                        >;

                    const username =
                      normalizeDashboardRedditUsername(
                        data.redditUsername ||
                          data.username ||
                          data.displayName,
                      );

                    if (!username) {
                      return null;
                    }
                    const outreachStatus =
                      cleanDashboardString(
                        data.outreachStatus ||
                          data.status,
                      ).toLowerCase() ||
                      "not_started";

                    const outreachSentAtMs =
                      dashboardToMillis(
                        data.outreachSentAt ||
                          data.sentAt ||
                          data.lastOutreachAt ||
                          data.everContactedAt ||
                          data.linkedinInviteSentAt ||
                          data.connectionRequestSentAt ||
                          data.inviteSentAt ||
                          data.outreachCompletedAt ||
                          data.deliveredAt ||
                          (
                            isDashboardSentOutreachStatus(
                              outreachStatus,
                            )
                              ? data.updatedAt
                              : null
                          ),
                      );

                    return {
                      id: leadDoc.id,
                      campaignId:
                        campaign.id,
                      username,
                      avatarUrl:
                        cleanDashboardString(
                          data.avatarUrl ||
                            data.participantPicture ||
                            data.profilePicture ||
                            data.iconImg ||
                            data.snoovatarImg,
                        ) || null,
                      outreachStatus,
                      outreachSentAtMs,
                      foundAtMs:
                        dashboardToMillis(
                          data.lastFoundAt ||
                            data.foundAt ||
                            data.discoveredAt ||
                            data.selectedAt ||
                            data.addedAt ||
                            data.createdAt ||
                            data.updatedAt,
                        ),
                    };
                  })
                  .filter(
                    (
                      person,
                    ): person is CampaignAudienceProfile =>
                      person !== null,
                  );

              setDashboardCampaignAudienceByCampaign(
                (current) => ({
                  ...current,
                  [campaign.id]:
                    audience,
                }),
              );
            },
            (error) => {
              console.error(
                `[Bantico Dashboard] Could not load campaign Leads for ${campaign.id}:`,
                error,
              );
            },
          ),
      );

    return () => {
      unsubscribers.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );
    };
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
    dashboardCampaigns,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId ||
      dashboardCampaigns.length === 0
    ) {
      setDashboardCampaignOutreachByCampaign(
        {},
      );
      return;
    }

    const liveCampaignIds =
      new Set(
        dashboardCampaigns.map(
          (campaign) =>
            campaign.id,
        ),
      );

    setDashboardCampaignOutreachByCampaign(
      (current) =>
        Object.fromEntries(
          Object.entries(
            current,
          ).filter(
            ([campaignId]) =>
              liveCampaignIds.has(
                campaignId,
              ),
          ),
        ),
    );

    const unsubscribers =
      dashboardCampaigns.map(
        (campaign) =>
          onSnapshot(
            collection(
              db,
              "Organisation",
              organisationId,
              "WorkSpace",
              workspaceId,
              "Campaigns",
              campaign.id,
              "Outreach",
            ),
            (snapshot) => {
              const outreach =
                snapshot.docs
                  .map((outreachDoc) => {
                    const data =
                      outreachDoc.data() as
                        Record<
                          string,
                          unknown
                        >;

                    const status =
                      cleanDashboardString(
                        data.status,
                      ).toLowerCase();

                    const sentAtMs =
                      dashboardToMillis(
                        data.sentAt ||
                          data.sent_at ||
                          data.sentAtMs ||
                          data.outreachSentAt ||
                          data.outreach_sent_at ||
                          data.outreachSentAtMs ||
                          data.deliveredAt ||
                          data.completedAt ||
                          data.failedAt ||
                          data.outreachFailedAt ||
                          data.lastErrorAt ||
                          data.createdAt ||
                          data.updatedAt,
                      );

                    return {
                      id: outreachDoc.id,
                      campaignId:
                        cleanDashboardString(
                          data.campaignId,
                        ) ||
                        campaign.id,
                      leadId:
                        cleanDashboardString(
                          data.leadId,
                        ) ||
                        outreachDoc.id,
                      status,
                      sentAtMs,
                      error:
                        cleanDashboardString(
                          data.error ||
                            data.outreachError ||
                            data.lastError ||
                            data.failureReason,
                        ),
                    };
                  })
                  .filter(
                    (item) =>
                      item.sentAtMs > 0,
                  );

              setDashboardCampaignOutreachByCampaign(
                (current) => ({
                  ...current,
                  [campaign.id]:
                    outreach,
                }),
              );
            },
            (error) => {
              console.error(
                `[Bantico Dashboard] Could not load campaign Outreach for ${campaign.id}:`,
                error,
              );
            },
          ),
      );

    return () => {
      unsubscribers.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );
    };
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
    dashboardCampaigns,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !user ||
      !organisationId ||
      !workspaceId
    ) {
      return;
    }

    let disposed = false;
    let syncInFlight = false;
    let lastSyncStartedAtMs = 0;

    const runSync = async () => {
      const nowMs = Date.now();

      if (
        disposed ||
        syncInFlight ||
        document.visibilityState ===
          "hidden" ||
        (
          lastSyncStartedAtMs > 0 &&
          nowMs - lastSyncStartedAtMs <
            DASHBOARD_SYNC_INTERVAL_MS
        )
      ) {
        return;
      }

      lastSyncStartedAtMs = nowMs;
      syncInFlight = true;

      try {
        await syncDashboardRedditChats(
          user,
          organisationId,
          workspaceId,
        );
      } catch (error) {
        /*
         * Do not blank the Dashboard if a background Zernio refresh fails.
         * Existing Firestore data remains visible; the next interval/focus
         * will retry.
         */
        console.error(
          "[Bantico Dashboard] Reddit chat sync failed:",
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
        DASHBOARD_SYNC_INTERVAL_MS,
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
    workspaceReady,
    user,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardXDiscoveryRuns([]);
      return;
    }

    const runsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "LeadDiscoveryRuns",
      );

    return onSnapshot(
      runsRef,
      (snapshot) => {
        const runs =
          snapshot.docs
            .map((runDoc) => {
              const raw =
                runDoc.data() as Record<
                  string,
                  unknown
                >;

              const source =
                cleanDashboardString(
                  raw.source ||
                    raw.platform,
                ).toLowerCase();

              if (
                source !== "x" &&
                source !== "twitter"
              ) {
                return null;
              }

              return {
                id:
                  runDoc.id,
                status:
                  cleanDashboardString(
                    raw.status,
                  ).toLowerCase() ||
                  "running",
                createdAtMs:
                  dashboardToMillis(
                    raw.createdAt,
                  ),
                completedAtMs:
                  dashboardToMillis(
                    raw.completedAt,
                  ),
                updatedAtMs:
                  dashboardToMillis(
                    raw.updatedAt,
                  ),
                resultCount:
                  dashboardNumber(
                    raw.newResultCount ||
                      raw.resultCount,
                  ),
                rawResultCount:
                  dashboardNumber(
                    raw.rawResultCount,
                  ),
                error:
                  cleanDashboardString(
                    raw.error,
                  ),
              } satisfies DashboardXDiscoveryRun;
            })
            .filter(isNonNull)
            .sort(
              (first, second) =>
                Math.max(
                  second.completedAtMs,
                  second.updatedAtMs,
                  second.createdAtMs,
                ) -
                Math.max(
                  first.completedAtMs,
                  first.updatedAtMs,
                  first.createdAtMs,
                ),
            )
            .slice(0, 25);

        setDashboardXDiscoveryRuns(
          runs,
        );
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not load X LeadDiscoveryRuns:",
          error,
        );
        setDashboardXDiscoveryRuns([]);
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardXIntegration({
        connected: false,
        connectionStatus: "",
        username: "",
        oauthStartedAtMs: 0,
        connectedAtMs: 0,
        disconnectedAtMs: 0,
        updatedAtMs: 0,
      });
      return;
    }

    const integrationRef =
      doc(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Integrations",
        "x",
      );

    return onSnapshot(
      integrationRef,
      (snapshot) => {
        const raw =
          snapshot.exists()
            ? snapshot.data() as Record<
                string,
                unknown
              >
            : {};

        setDashboardXIntegration({
          connected:
            raw.connected === true,
          connectionStatus:
            cleanDashboardString(
              raw.connectionStatus,
            ).toLowerCase(),
          username:
            cleanDashboardString(
              raw.xUsername ||
                raw.username,
            ).replace(/^@+/, ""),
          oauthStartedAtMs:
            dashboardToMillis(
              raw.oauthStartedAt,
            ),
          connectedAtMs:
            dashboardToMillis(
              raw.connectedAt,
            ),
          disconnectedAtMs:
            dashboardToMillis(
              raw.disconnectedAt,
            ),
          updatedAtMs:
            dashboardToMillis(
              raw.updatedAt,
            ),
        });
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not load X integration:",
          error,
        );
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (!isInternalAdmin) {
      setAdminWorkspaceNames({});
      setAdminGlobalLogSources({});
      setAdminGlobalLogsLoading(false);
      setAdminGlobalLogsError("");
      return;
    }

    let cancelled = false;
    let refreshInFlight = false;

    const loadAllCustomerLogs =
      async () => {
        if (
          cancelled ||
          refreshInFlight
        ) {
          return;
        }

        refreshInFlight = true;

        setAdminGlobalLogsLoading(
          true,
        );

        setAdminGlobalLogsError("");

        try {
          const organisations =
            await getDocs(
              collection(
                db,
                "Organisation",
              ),
            );

          const names:
            Record<string, string> = {};

          const allRows:
            DashboardLiveLogRow[] = [];

          const pushRow = (
            row:
              DashboardLiveLogRow,
          ) => {
            if (
              !row.atMs ||
              !Number.isFinite(
                row.atMs,
              )
            ) {
              return;
            }

            allRows.push(
              row,
            );
          };

          for (
            const organisationDocument of
              organisations.docs
          ) {
            if (cancelled) return;

            const organisationIdForLog =
              organisationDocument.id;

            const organisationData =
              organisationDocument.data() as Record<
                string,
                unknown
              >;

            let workspaces;

            try {
              workspaces =
                await getDocs(
                  collection(
                    db,
                    "Organisation",
                    organisationIdForLog,
                    "WorkSpace",
                  ),
                );
            } catch (error) {
              const message =
                error instanceof Error
                  ? error.message
                  : String(error);

              pushRow({
                id:
                  `admin:${organisationIdForLog}:workspace-list-error`,
                atMs:
                  Date.now(),
                status:
                  "500",
                method:
                  "GET",
                pathname:
                  "/admin/customer-bases",
                message:
                  `Could not load customer workspaces | ${trimDashboardLogText(message, 160)}`,
                organisationId:
                  organisationIdForLog,
                workspaceId:
                  "",
                customerBaseName:
                  cleanDashboardString(
                    organisationData.companyName ||
                      organisationData.businessName ||
                      organisationData.name,
                  ) ||
                  "Organisation",
                severity:
                  "error",
              });

              continue;
            }

            for (
              const workspaceDocument of
                workspaces.docs
            ) {
              if (cancelled) return;

              const workspaceIdForLog =
                workspaceDocument.id;

              const workspaceData =
                workspaceDocument.data() as Record<
                  string,
                  unknown
                >;

              const workspaceKey =
                dashboardWorkspaceKey(
                  organisationIdForLog,
                  workspaceIdForLog,
                );

              const customerBaseName =
                cleanDashboardString(
                  workspaceData.companyName,
                ) ||
                cleanDashboardString(
                  workspaceData.businessName,
                ) ||
                cleanDashboardString(
                  workspaceData.name,
                ) ||
                cleanDashboardString(
                  organisationData.companyName,
                ) ||
                cleanDashboardString(
                  organisationData.businessName,
                ) ||
                cleanDashboardString(
                  organisationData.name,
                ) ||
                `Workspace ${workspaceIdForLog.slice(0, 8)}`;

              names[
                workspaceKey
              ] =
                customerBaseName;

              const baseFields = {
                organisationId:
                  organisationIdForLog,
                workspaceId:
                  workspaceIdForLog,
                customerBaseName,
              };

              /*
               * Reddit scheduler heartbeat lives directly on the workspace.
               * This gives us the reason a customer did/didn't send even when
               * Campaign/Outreach has no new success record.
               */
              const scheduler =
                workspaceData.redditOutreachScheduler &&
                typeof workspaceData.redditOutreachScheduler ===
                  "object" &&
                !Array.isArray(
                  workspaceData.redditOutreachScheduler,
                )
                  ? workspaceData.redditOutreachScheduler as Record<
                      string,
                      unknown
                    >
                  : {};

              const schedulerAtMs =
                dashboardLogTimestamp(
                  scheduler,
                  "lastCheckedAt",
                  "lastCheckedAtMs",
                );

              if (schedulerAtMs) {
                const reason =
                  cleanDashboardString(
                    scheduler.lastReason,
                  ).toLowerCase() ||
                  (
                    scheduler.lastSent ===
                      true
                      ? "sent"
                      : "checked"
                  );

                const schedulerError =
                  cleanDashboardString(
                    scheduler.lastError,
                  );

                const hardError =
                  Boolean(
                    schedulerError,
                  ) ||
                  /failed|error|send_unknown/i.test(
                    reason,
                  );

                const warning =
                  !hardError &&
                  /daily_limit|rate_limit|blocked|paused|stopped|not_connected|connection_required|skipped|quota/i.test(
                    reason,
                  );

                const sentCount =
                  dashboardNumber(
                    scheduler.lastSentCount,
                  );

                pushRow({
                  id:
                    `admin:${workspaceKey}:reddit-scheduler:${schedulerAtMs}`,
                  atMs:
                    schedulerAtMs,
                  status:
                    hardError
                      ? "500"
                      : /daily_limit|rate_limit|quota/i.test(
                            reason,
                          )
                        ? "429"
                        : warning
                          ? "409"
                          : scheduler.lastSent ===
                              true
                            ? "200"
                            : "202",
                  method:
                    "RUN",
                  pathname:
                    "/reddit/outreach/scheduler",
                  message:
                    [
                      `Reddit scheduler ${reason.replace(/_/g, " ")}`,
                      sentCount > 0
                        ? `${sentCount} sent`
                        : "",
                      cleanDashboardString(
                        scheduler.lastCampaignId,
                      )
                        ? `campaign ${cleanDashboardString(scheduler.lastCampaignId).slice(0, 12)}`
                        : "",
                      schedulerError
                        ? trimDashboardLogText(
                            schedulerError,
                            140,
                          )
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" | "),
                  ...baseFields,
                  severity:
                    hardError
                      ? "error"
                      : warning
                        ? "warning"
                        : "info",
                });
              }

              const safeGetDocs =
                async (
                  label: string,
                  collectionRef:
                    ReturnType<
                      typeof collection
                    >,
                ) => {
                  try {
                    return await getDocs(
                      collectionRef,
                    );
                  } catch (error) {
                    const message =
                      error instanceof Error
                        ? error.message
                        : String(error);

                    pushRow({
                      id:
                        `admin:${workspaceKey}:read-error:${label}`,
                      atMs:
                        Date.now(),
                      status:
                        "500",
                      method:
                        "GET",
                      pathname:
                        `/admin/logs/${label}`,
                      message:
                        `Could not read ${label} | ${trimDashboardLogText(message, 160)}`,
                      ...baseFields,
                      severity:
                        "error",
                    });

                    return null;
                  }
                };

              const [
                autopilotSnapshot,
                discoverySnapshot,
                campaignSnapshot,
                redditPostsSnapshot,
                linkedInPostsSnapshot,
                leadsSnapshot,
              ] =
                await Promise.all([
                  safeGetDocs(
                    "OutreachAutopilotLog",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "OutreachAutopilotLog",
                    ),
                  ),
                  safeGetDocs(
                    "LeadDiscoveryRuns",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "LeadDiscoveryRuns",
                    ),
                  ),
                  safeGetDocs(
                    "Campaigns",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "Campaigns",
                    ),
                  ),
                  safeGetDocs(
                    "PostOutreachPosts",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "PostOutreachPosts",
                    ),
                  ),
                  safeGetDocs(
                    "LinkedInPosts",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "LinkedInPosts",
                    ),
                  ),
                  safeGetDocs(
                    "Leads",
                    collection(
                      db,
                      "Organisation",
                      organisationIdForLog,
                      "WorkSpace",
                      workspaceIdForLog,
                      "Leads",
                    ),
                  ),
                ]);

              /*
               * Daily outreach audit log.
               */
              autopilotSnapshot?.docs.forEach(
                (logDoc) => {
                  const row =
                    toDashboardAutopilotLog(
                      logDoc.id,
                      logDoc.data() as Record<
                        string,
                        unknown
                      >,
                    );

                  if (!row) return;

                  pushRow({
                    ...row,
                    id:
                      `admin:${workspaceKey}:${row.id}`,
                    ...baseFields,
                  });
                },
              );

              /*
               * Actual discovery runs.
               */
              discoverySnapshot?.docs.forEach(
                (runDoc) => {
                  const raw =
                    runDoc.data() as Record<
                      string,
                      unknown
                    >;

                  const rawPlatform =
                    cleanDashboardString(
                      raw.platform ||
                        raw.source ||
                        raw.type,
                    ).toLowerCase();

                  const platform =
                    rawPlatform.includes(
                      "linkedin",
                    )
                      ? "linkedin"
                      : rawPlatform.includes(
                            "reddit",
                          )
                        ? "reddit"
                        : (
                            rawPlatform ===
                              "x" ||
                            rawPlatform.includes(
                              "twitter",
                            )
                          )
                          ? "x"
                          : "";

                  if (!platform) {
                    return;
                  }

                  const status =
                    cleanDashboardString(
                      raw.status,
                    ).toLowerCase() ||
                    "completed";

                  const error =
                    cleanDashboardString(
                      raw.error ||
                        raw.lastError,
                    );

                  const atMs =
                    dashboardLogTimestamp(
                      raw,
                      "completedAt",
                      "failedAt",
                      "updatedAt",
                      "createdAt",
                    );

                  if (!atMs) return;

                  const resultCount =
                    dashboardNumber(
                      raw.newResultCount ||
                        raw.resultCount ||
                        raw.totalStoredLeadCount,
                    );

                  const rawCount =
                    dashboardNumber(
                      raw.rawResultCount ||
                        raw.rawPostCount ||
                        raw.totalEvidenceCount ||
                        raw.rankedEvidenceCount,
                    );

                  const providerErrors =
                    Array.isArray(
                      raw.providerErrors,
                    )
                      ? raw.providerErrors
                          .map((item) =>
                            cleanDashboardString(
                              item,
                            ),
                          )
                          .filter(Boolean)
                      : [];

                  const failedSearchCount =
                    dashboardNumber(
                      raw.failedSearchCount,
                    );

                  const warningDetail =
                    providerErrors[0] ||
                    (
                      failedSearchCount > 0
                        ? `${failedSearchCount} provider searches failed`
                        : ""
                    );

                  const hardError =
                    status ===
                      "failed" ||
                    Boolean(error);

                  const warning =
                    !hardError &&
                    Boolean(
                      warningDetail,
                    );

                  pushRow({
                    id:
                      `admin:${workspaceKey}:discovery:${runDoc.id}:${status}`,
                    atMs,
                    status:
                      hardError
                        ? "500"
                        : warning
                          ? "409"
                          : dashboardLogStatusCode(
                              status,
                            ),
                    method:
                      "POST",
                    pathname:
                      `/${platform}/lead-discovery`,
                    message:
                      hardError
                        ? `${dashboardPlatformLabel(platform)} lead discovery failed${error ? ` | ${trimDashboardLogText(error, 140)}` : ""}`
                        : status ===
                            "running"
                          ? `${dashboardPlatformLabel(platform)} lead discovery running`
                          : `${dashboardPlatformLabel(platform)} lead discovery ${status.replace(/_/g, " ")} | ${resultCount} qualified prospects${rawCount ? ` | ${rawCount} raw results` : ""}${warningDetail ? ` | ${trimDashboardLogText(warningDetail, 120)}` : ""}`,
                    ...baseFields,
                    severity:
                      hardError
                        ? "error"
                        : warning
                          ? "warning"
                          : "info",
                  });
                },
              );

              /*
               * Leads are also a real source of provider/outreach failures.
               * We intentionally only log meaningful outreach state here
               * (sent / failed / blocked / rate limited) so the feed doesn't
               * become 100 rows of "lead found".
               */
              leadsSnapshot?.docs.forEach(
                (leadDoc) => {
                  const raw =
                    leadDoc.data() as Record<
                      string,
                      unknown
                    >;

                  const platform =
                    dashboardPlatformSlug(
                      raw.platform ||
                        raw.source ||
                        raw.sourcePlatform ||
                        (
                          raw.redditUsername ||
                          raw.subreddit
                            ? "reddit"
                            : ""
                        ),
                    );

                  if (
                    ![
                      "reddit",
                      "linkedin",
                      "x",
                    ].includes(
                      platform,
                    )
                  ) {
                    return;
                  }

                  const status =
                    cleanDashboardString(
                      raw.outreachStatus,
                    ).toLowerCase();

                  const error =
                    cleanDashboardString(
                      raw.outreachError ||
                        raw.xLastOutreachError ||
                        raw.lastError,
                    );

                  const sentAtMs =
                    dashboardLogTimestamp(
                      raw,
                      "outreachSentAt",
                      "linkedinInviteSentAt",
                      "linkedinFollowUpSentAt",
                      "messageSentAt",
                      "sentAt",
                      "lastOutreachAt",
                    );

                  const failedAtMs =
                    dashboardLogTimestamp(
                      raw,
                      "outreachFailedAt",
                      "failedAt",
                      "lastFailureAt",
                    );

                  const username =
                    cleanDashboardString(
                      raw.redditUsername ||
                        raw.xUsername ||
                        raw.twitterUsername ||
                        raw.displayName ||
                        raw.username,
                    );

                  if (
                    sentAtMs &&
                    isDashboardSentOutreachStatus(
                      status,
                    )
                  ) {
                    pushRow({
                      id:
                        `admin:${workspaceKey}:lead-sent:${leadDoc.id}:${sentAtMs}`,
                      atMs:
                        sentAtMs,
                      status:
                        "200",
                      method:
                        "POST",
                      pathname:
                        `/${platform}/outreach`,
                      message:
                        (() => {
                          const normalizedUsername =
                            platform === "reddit"
                              ? (
                                  username.toLowerCase().startsWith("u/")
                                    ? username.slice(2)
                                    : username
                                )
                              : platform === "x"
                                ? (
                                    username.startsWith("@")
                                      ? username.slice(1)
                                      : username
                                  )
                                : username;

                          return `${dashboardPlatformLabel(platform)} first-touch sent${normalizedUsername ? ` | ${platform === "reddit" ? `u/${normalizedUsername}` : platform === "x" ? `@${normalizedUsername}` : normalizedUsername}` : ""}`;
                        })(),
                      ...baseFields,
                      severity:
                        "info",
                    });
                  }

                  const looksFailed =
                    /failed|error|send_unknown/i.test(
                      status,
                    );

                  const looksWarning =
                    /rate_limited|blocked|forbidden|connection_required|not_allowed|dm_not_allowed|quota|skipped/i.test(
                      status,
                    );

                  if (
                    failedAtMs ||
                    error ||
                    looksFailed ||
                    looksWarning
                  ) {
                    const atMs =
                      failedAtMs ||
                      dashboardLogTimestamp(
                        raw,
                        "updatedAt",
                        "createdAt",
                      );

                    if (!atMs) return;

                    pushRow({
                      id:
                        `admin:${workspaceKey}:lead-error:${leadDoc.id}:${status}:${atMs}`,
                      atMs,
                      status:
                        looksFailed ||
                        (
                          Boolean(error) &&
                          !looksWarning
                        )
                          ? "500"
                          : /rate_limit|quota/i.test(
                                status,
                              )
                            ? "429"
                            : "409",
                      method:
                        "POST",
                      pathname:
                        `/${platform}/outreach`,
                      message:
                        [
                          `${dashboardPlatformLabel(platform)} outreach ${status.replace(/_/g, " ") || "error"}`,
                          username,
                          error
                            ? trimDashboardLogText(
                                error,
                                140,
                              )
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" | "),
                      ...baseFields,
                      severity:
                        looksFailed ||
                        (
                          Boolean(error) &&
                          !looksWarning
                        )
                          ? "error"
                          : "warning",
                    });
                  }
                },
              );

              /*
               * Campaigns + Campaign/Outreach.
               */
              if (campaignSnapshot) {
                for (
                  const campaignDoc of
                    campaignSnapshot.docs
                ) {
                  const raw =
                    campaignDoc.data() as Record<
                      string,
                      unknown
                    >;

                  const platform =
                    dashboardPlatformSlug(
                      raw.sourcePlatform ||
                        raw.platform ||
                        raw.source,
                    );

                  const name =
                    cleanDashboardString(
                      raw.name ||
                        raw.campaignName ||
                        raw.title,
                    ) ||
                    `${dashboardPlatformLabel(platform)} campaign`;

                  const createdAtMs =
                    dashboardLogTimestamp(
                      raw,
                      "createdAt",
                    );

                  const updatedAtMs =
                    dashboardLogTimestamp(
                      raw,
                      "lastActivityAt",
                      "updatedAt",
                      "createdAt",
                    );

                  const campaignStatus =
                    cleanDashboardString(
                      raw.status,
                    ).toLowerCase() ||
                    "active";

                  const campaignError =
                    cleanDashboardString(
                      raw.lastOutreachError ||
                        raw.outreachPauseDetails ||
                        raw.lastError,
                    );

                  /*
                   * Campaign state is useful even when createdAt wasn't stored
                   * on an older campaign. updatedAt is still a real timestamp.
                   */
                  const campaignAtMs =
                    createdAtMs ||
                    updatedAtMs;

                  if (campaignAtMs) {
                    const hardError =
                      Boolean(
                        campaignError,
                      ) ||
                      campaignStatus ===
                        "failed";

                    const warning =
                      !hardError &&
                      /paused|stopped|cancel/i.test(
                        campaignStatus,
                      );

                    pushRow({
                      id:
                        `admin:${workspaceKey}:campaign:${campaignDoc.id}:${campaignStatus}:${campaignAtMs}`,
                      atMs:
                        campaignAtMs,
                      status:
                        hardError
                          ? "500"
                          : warning
                            ? "409"
                            : campaignStatus ===
                                "active"
                              ? "202"
                              : "200",
                      method:
                        "POST",
                      pathname:
                        `/${platform}/campaign`,
                      message:
                        [
                          `${name} ${campaignStatus}`,
                          dashboardNumber(
                            raw.leadsFound ??
                              raw.leads,
                          ) > 0
                            ? `${dashboardNumber(raw.leadsFound ?? raw.leads)} prospects`
                            : "",
                          dashboardNumber(
                            raw.dmsSent ??
                              raw.sent,
                          ) > 0
                            ? `${dashboardNumber(raw.dmsSent ?? raw.sent)} sent`
                            : "",
                          campaignError
                            ? trimDashboardLogText(
                                campaignError,
                                140,
                              )
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" | "),
                      ...baseFields,
                      severity:
                        hardError
                          ? "error"
                          : warning
                            ? "warning"
                            : "info",
                    });
                  }

                  const outreachSnapshot =
                    await safeGetDocs(
                      `Campaigns/${campaignDoc.id}/Outreach`,
                      collection(
                        campaignDoc.ref,
                        "Outreach",
                      ),
                    );

                  outreachSnapshot?.docs.forEach(
                    (outreachDoc) => {
                      const outreachRaw =
                        outreachDoc.data() as Record<
                          string,
                          unknown
                        >;

                      const outreachPlatform =
                        dashboardPlatformSlug(
                          outreachRaw.platform ||
                            outreachRaw.sourcePlatform ||
                            outreachRaw.source ||
                            platform,
                        );

                      const rawStatus =
                        cleanDashboardString(
                          outreachRaw.status,
                        ).toLowerCase() ||
                        "updated";

                      const outreachError =
                        cleanDashboardString(
                          outreachRaw.error ||
                            outreachRaw.outreachError ||
                            outreachRaw.failureReason ||
                            outreachRaw.failureCode,
                        );

                      const atMs =
                        dashboardLogTimestamp(
                          outreachRaw,
                          "sentAt",
                          "requestedAt",
                          "failedAt",
                          "skippedAt",
                          "updatedAt",
                          "createdAt",
                        );

                      if (!atMs) return;

                      const person =
                        cleanDashboardString(
                          outreachRaw.participantUsername ||
                            outreachRaw.xUsername ||
                            outreachRaw.redditUsername ||
                            outreachRaw.linkedinPublicIdentifier ||
                            outreachRaw.participantName ||
                            outreachRaw.leadId,
                        );

                      const hardError =
                        /failed|send_unknown|error/i.test(
                          rawStatus,
                        );

                      const warning =
                        !hardError &&
                        (
                          Boolean(
                            outreachError,
                          ) ||
                          /rate_limited|blocked|forbidden|connection_required|skipped|not_allowed|dm_not_allowed|quota/i.test(
                            rawStatus,
                          )
                        );

                      let action =
                        `${dashboardPlatformLabel(outreachPlatform)} outreach ${rawStatus.replace(/_/g, " ")}`;

                      if (
                        rawStatus ===
                          "connection_requested"
                      ) {
                        action =
                          "LinkedIn connection request sent";
                      } else if (
                        [
                          "sent",
                          "message_sent",
                          "dm_sent",
                        ].includes(
                          rawStatus,
                        )
                      ) {
                        action =
                          `${dashboardPlatformLabel(outreachPlatform)} first-touch sent`;
                      }

                      pushRow({
                        id:
                          `admin:${workspaceKey}:outreach:${campaignDoc.id}:${outreachDoc.id}:${rawStatus}:${atMs}`,
                        atMs,
                        status:
                          hardError
                            ? "500"
                            : /rate_limit|quota/i.test(
                                  rawStatus,
                                )
                              ? "429"
                              : warning
                                ? "409"
                                : dashboardLogStatusCode(
                                    rawStatus,
                                    Boolean(
                                      outreachError,
                                    ),
                                  ),
                        method:
                          "POST",
                        pathname:
                          `/${outreachPlatform}/outreach`,
                        message:
                          [
                            action,
                            person,
                            outreachError
                              ? trimDashboardLogText(
                                  outreachError,
                                  140,
                                )
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" | "),
                        ...baseFields,
                        severity:
                          hardError
                            ? "error"
                            : warning
                              ? "warning"
                              : "info",
                      });
                    },
                  );
                }
              }

              const addPostRows = (
                snapshot:
                  typeof redditPostsSnapshot,
                platform:
                  "reddit" |
                  "linkedin",
              ) => {
                snapshot?.docs.forEach(
                  (postDoc) => {
                    const raw =
                      postDoc.data() as Record<
                        string,
                        unknown
                      >;

                    const status =
                      cleanDashboardString(
                        raw.status,
                      ).toLowerCase() ||
                      "updated";

                    const error =
                      cleanDashboardString(
                        raw.lastError ||
                          raw.error,
                      );

                    const atMs =
                      dashboardLogTimestamp(
                        raw,
                        "publishedAt",
                        "lastErrorAt",
                        "scheduledFor",
                        "updatedAt",
                        "createdAt",
                      );

                    if (!atMs) return;

                    const hardError =
                      Boolean(error) ||
                      status ===
                        "failed";

                    pushRow({
                      id:
                        `admin:${workspaceKey}:post:${platform}:${postDoc.id}:${status}:${atMs}`,
                      atMs,
                      status:
                        hardError
                          ? "500"
                          : dashboardLogStatusCode(
                              status,
                            ),
                      method:
                        "POST",
                      pathname:
                        `/${platform}/posts`,
                      message:
                        `${dashboardPlatformLabel(platform)} post ${status.replace(/_/g, " ")}${error ? ` | ${trimDashboardLogText(error, 140)}` : ""}`,
                      ...baseFields,
                      severity:
                        hardError
                          ? "error"
                          : "info",
                    });
                  },
                );
              };

              addPostRows(
                redditPostsSnapshot,
                "reddit",
              );

              addPostRows(
                linkedInPostsSnapshot,
                "linkedin",
              );
            }
          }

          if (cancelled) return;

          /*
           * Dedupe the same real-world event mirrored in Lead + Outreach.
           */
          const deduped =
            new Map<
              string,
              DashboardLiveLogRow
            >();

          allRows
            .sort(
              (first, second) =>
                second.atMs -
                first.atMs,
            )
            .forEach(
              (row) => {
                const key = [
                  row.organisationId ||
                    "",
                  row.workspaceId ||
                    "",
                  Math.floor(
                    row.atMs /
                      1000,
                  ),
                  row.pathname,
                  row.message
                    .toLowerCase()
                    .replace(
                      /\s+/g,
                      " ",
                    )
                    .trim(),
                ].join("|");

                if (!deduped.has(key)) {
                  deduped.set(
                    key,
                    row,
                  );
                }
              },
            );

          const nextRows =
            Array.from(
              deduped.values(),
            )
              .sort(
                (first, second) =>
                  second.atMs -
                  first.atMs,
              )
              .slice(
                0,
                300,
              );

          setAdminWorkspaceNames(
            names,
          );

          setAdminGlobalLogSources({
            allCustomerActivity:
              nextRows,
          });
        } catch (error) {
          const message =
            error instanceof Error
              ? error.message
              : String(error);

          console.error(
            "[Bantico Dashboard] Could not load all-customer logs:",
            error,
          );

          if (!cancelled) {
            setAdminGlobalLogsError(
              message ||
                "Could not load customer logs.",
            );
          }
        } finally {
          refreshInFlight = false;

          if (!cancelled) {
            setAdminGlobalLogsLoading(
              false,
            );
          }
        }
      };

    void loadAllCustomerLogs();

    /*
     * This is an operator dashboard, so keep it fresh without requiring a page
     * reload. 30 seconds avoids turning nine customer bases into a high-volume
     * Firestore polling loop.
     */
    const refreshTimer =
      window.setInterval(
        () => {
          void loadAllCustomerLogs();
        },
        30_000,
      );

    return () => {
      cancelled = true;

      window.clearInterval(
        refreshTimer,
      );
    };
  }, [
    isInternalAdmin,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardBackendLogs([]);
      return;
    }

    const logQuery =
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "OutreachAutopilotLog",
        ),
        orderBy("atMs", "desc"),
        limit(100),
      );

    return onSnapshot(
      logQuery,
      (snapshot) => {
        setDashboardBackendLogs(
          snapshot.docs
            .map((logDoc) =>
              toDashboardAutopilotLog(
                logDoc.id,
                logDoc.data() as Record<
                  string,
                  unknown
                >,
              ),
            )
            .filter(isNonNull),
        );
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not load OutreachAutopilotLog:",
          error,
        );
        setDashboardBackendLogs([]);
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardLinkedInPosts([]);
      return;
    }

    const postsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "LinkedInPosts",
      );

    return onSnapshot(
      postsRef,
      (snapshot) => {
        const posts =
          snapshot.docs
            .map((postDoc) => ({
              ...toDashboardPostOutreachPost(
                postDoc.id,
                postDoc.data() as Record<
                  string,
                  unknown
                >,
              ),
              platform: "linkedin",
            }))
            .sort(
              (first, second) =>
                Math.max(
                  second.publishedAtMs,
                  second.scheduledForMs,
                  second.updatedAtMs,
                ) -
                Math.max(
                  first.publishedAtMs,
                  first.scheduledForMs,
                  first.updatedAtMs,
                ),
            );

        setDashboardLinkedInPosts(posts);
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not load LinkedInPosts:",
          error,
        );
        setDashboardLinkedInPosts([]);
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardLinkedInInboxMessages([]);
      return;
    }

    const chatsQuery =
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "linkedinChats",
        ),
        orderBy("lastMessageAt", "desc"),
        limit(20),
      );

    const messageUnsubscribes =
      new Map<string, () => void>();

    const latestByChat =
      new Map<
        string,
        DashboardLinkedInInboxMessage[]
      >();

    const publish =
      () => {
        setDashboardLinkedInInboxMessages(
          Array.from(
            latestByChat.values(),
          )
            .flat()
            .sort(
              (first, second) =>
                second.atMs -
                first.atMs,
            )
            .slice(0, 100),
        );
      };

    const clearMessages =
      () => {
        messageUnsubscribes.forEach(
          (unsubscribe) =>
            unsubscribe(),
        );
        messageUnsubscribes.clear();
        latestByChat.clear();
      };

    const unsubscribeChats =
      onSnapshot(
        chatsQuery,
        (snapshot) => {
          clearMessages();

          snapshot.docs.forEach(
            (chatDoc) => {
              const chatData =
                chatDoc.data() as Record<
                  string,
                  unknown
                >;

              const participantName =
                cleanDashboardString(
                  chatData.participantName ||
                    chatData.displayName ||
                    chatData.publicIdentifier,
                ) ||
                "LinkedIn prospect";

              const participantAvatarUrl =
                cleanDashboardString(
                  chatData.participantPicture ||
                    chatData.participantAvatar ||
                    chatData.avatarUrl ||
                    chatData.profilePicture ||
                    chatData.profilePictureUrl ||
                    chatData.publicPictureUrl ||
                    chatData.profileImage ||
                    chatData.pictureUrl ||
                    chatData.photoUrl,
                ) || null;

              const participantProviderId =
                cleanDashboardString(
                  chatData.participantId ||
                    chatData.linkedinProviderId ||
                    chatData.providerId ||
                    chatData.provider_id,
                );

              const publicIdentifier =
                cleanDashboardString(
                  chatData.publicIdentifier ||
                    chatData.linkedinPublicIdentifier ||
                    chatData.linkedinUsername,
                );

              const chatCampaignId =
                cleanDashboardString(
                  chatData.campaignId,
                );

              const chatLeadId =
                cleanDashboardString(
                  chatData.leadId,
                );

              const messagesQuery =
                query(
                  collection(
                    chatDoc.ref,
                    "messages",
                  ),
                  orderBy(
                    "sentAtMs",
                    "desc",
                  ),
                  limit(20),
                );

              const unsubscribeMessages =
                onSnapshot(
                  messagesQuery,
                  (messagesSnapshot) => {
                    const messages =
                      messagesSnapshot.docs
                        .map(
                          (messageDoc) => {
                            const data =
                              messageDoc.data() as Record<
                                string,
                                unknown
                              >;

                            const atMs =
                              dashboardToMillis(
                                data.sentAt ||
                                  data.timestamp ||
                                  data.createdAt,
                              ) ||
                              dashboardNumber(
                                data.sentAtMs,
                              );

                            if (!atMs) {
                              return null;
                            }

                            return {
                              id:
                                messageDoc.id,
                              chatId:
                                chatDoc.id,
                              participantName,
                              avatarUrl:
                                participantAvatarUrl,
                              participantProviderId,
                              publicIdentifier,
                              campaignId:
                                cleanDashboardString(
                                  data.campaignId,
                                ) ||
                                chatCampaignId,
                              leadId:
                                cleanDashboardString(
                                  data.leadId,
                                ) ||
                                chatLeadId,
                              text:
                                trimDashboardLogText(
                                  data.message ||
                                    data.text ||
                                    data.body ||
                                    data.content,
                                  140,
                                ),
                              direction:
                                dashboardMessageDirection(
                                  data,
                                ),
                              atMs,
                            };
                          },
                        )
                        .filter(isNonNull);

                    latestByChat.set(
                      chatDoc.id,
                      messages,
                    );
                    publish();
                  },
                  (error) => {
                    console.error(
                      `[Bantico Dashboard] Could not load LinkedIn messages for ${chatDoc.id}:`,
                      error,
                    );
                  },
                );

              messageUnsubscribes.set(
                chatDoc.id,
                unsubscribeMessages,
              );
            },
          );

          publish();
        },
        (error) => {
          console.error(
            "[Bantico Dashboard] Could not load linkedinChats:",
            error,
          );
          setDashboardLinkedInInboxMessages([]);
        },
      );

    return () => {
      unsubscribeChats();
      clearMessages();
    };
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardPostOutreachPosts([]);
      return;
    }

    const postsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "PostOutreachPosts",
      );

    return onSnapshot(
      postsRef,
      (snapshot) => {
        const posts =
          snapshot.docs
            .map(
              (postDoc) =>
                toDashboardPostOutreachPost(
                  postDoc.id,
                  postDoc.data() as Record<
                    string,
                    unknown
                  >,
                ),
            )
            .sort(
              (first, second) =>
                Math.max(
                  second.publishedAtMs,
                  second.scheduledForMs,
                  second.updatedAtMs,
                ) -
                Math.max(
                  first.publishedAtMs,
                  first.scheduledForMs,
                  first.updatedAtMs,
                ),
            );

        setDashboardPostOutreachPosts(
          posts,
        );
      },
      (error) => {
        console.error(
          "[Bantico Dashboard] Could not load Post Outreach posts:",
          error,
        );

        setDashboardPostOutreachPosts(
          [],
        );
      },
    );
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  useEffect(() => {
    if (
      !workspaceReady ||
      !organisationId ||
      !workspaceId
    ) {
      setDashboardChatActivity({});
      return;
    }

    const chatsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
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
        chatsRef,
        (snapshot) => {
          clearMessageListeners();

          const chatMeta =
            new Map<
              string,
              Omit<
                DashboardChatActivity,
                "messages"
              >
            >();

          snapshot.docs.forEach(
            (chatDoc) => {
              const data =
                chatDoc.data() as
                  Record<
                    string,
                    unknown
                  >;

              const username =
                normalizeDashboardRedditUsername(
                  data.participantUsername ||
                    data.redditUsername ||
                    data.username ||
                    data.participantName,
                );

              if (!username) {
                return;
              }

              const meta = {
                chatId:
                  chatDoc.id,
                username,
                avatarUrl:
                  cleanDashboardString(
                    data.participantPicture ||
                      data.avatarUrl ||
                      data.profilePicture ||
                      data.iconImg ||
                      data.snoovatarImg,
                  ) || null,
                campaignId:
                  cleanDashboardString(
                    data.campaignId,
                  ),
                leadId:
                  cleanDashboardString(
                    data.leadId,
                  ),
                intent:
                  cleanDashboardString(
                    data.intent ||
                      data.intentLabel ||
                      data.replyIntent ||
                      data.classification ||
                      data.status,
                  ),
                status:
                  cleanDashboardString(
                    data.status ||
                      data.state ||
                      data.conversationStatus ||
                      data.chatStatus,
                  ),
              };

              chatMeta.set(
                chatDoc.id,
                meta,
              );

              setDashboardChatActivity(
                (current) => ({
                  ...current,
                  [chatDoc.id]: {
                    ...meta,
                    messages:
                      current[
                        chatDoc.id
                      ]?.messages ||
                      [],
                  },
                }),
              );

              const unsubscribeMessages =
                onSnapshot(
                  collection(
                    chatDoc.ref,
                    "messages",
                  ),
                  (
                    messagesSnapshot,
                  ) => {
                    const messages =
                      messagesSnapshot.docs
                        .map(
                          (
                            messageDoc,
                          ) =>
                            toDashboardChatMessage(
                              messageDoc.id,
                              messageDoc.data() as
                                Record<
                                  string,
                                  unknown
                                >,
                            ),
                        )
                        .filter(
                          (
                            message,
                          ): message is DashboardChatMessage =>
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

                    setDashboardChatActivity(
                      (current) => ({
                        ...current,
                        [chatDoc.id]: {
                          ...meta,
                          messages,
                        },
                      }),
                    );
                  },
                  (error) => {
                    console.error(
                      `[Bantico Dashboard] Could not load Reddit messages for u/${username}:`,
                      error,
                    );
                  },
                );

              messageUnsubscribes.set(
                chatDoc.id,
                unsubscribeMessages,
              );
            },
          );

          const liveChatIds =
            new Set(
              snapshot.docs.map(
                (document) =>
                  document.id,
              ),
            );

          setDashboardChatActivity(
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
            "[Bantico Dashboard] Could not listen to redditChats:",
            error,
          );
        },
      );

    return () => {
      unsubscribeChats();
      clearMessageListeners();
    };
  }, [
    workspaceReady,
    organisationId,
    workspaceId,
  ]);

  const runRedditLeadDiscovery = async () => {
    if (
      !leadDiscoveryReady ||
      !user ||
      !organisationId ||
      !workspaceId ||
      dashboardLeadDiscoveryRunning
    ) {
      return;
    }

    setDashboardLeadDiscoveryRunning(true);
    setDashboardLeadsError("");
    setDashboardLeadsStatus(
      "Scanning Reddit posts for qualified prospects…",
    );

    try {
      // Use the exact Firebase app that owns the current Auth session.
      // This avoids accidentally invoking Functions from a different/default app.
      const functions = getFunctions(
        auth.app,
        "europe-west1",
      );

      const findLeads = httpsCallable<
        {
          organisationId: string;
          workspaceId: string;
        },
        FindLeadsAutomaticallyResponse
      >(
        functions,
        "findLeadsAutomatically",
        {
          // The backend lead-discovery function can run for up to 300 seconds.
          // Firebase callable clients otherwise time out much earlier by default.
          timeout: 330_000,
        },
      );

      const response = await findLeads({
        organisationId,
        workspaceId,
      });

      const backendData = response.data || {};

      if (backendData.skipped) {
        const reason = String(
          backendData.reason || "",
        );

        const message =
          reason === "reddit_not_connected"
            ? "Reddit is not connected. Connect Reddit before running lead discovery."
            : reason === "reddit_automation_disabled"
              ? "Reddit lead discovery is disabled for this workspace."
              : reason === "lead_discovery_stopped"
                ? "Reddit Lead discovery is stopped."
                : reason === "business_profile_missing"
                  ? "Complete the Business Profile before running Reddit lead discovery."
                  : reason === "no_search_signals"
                    ? "Bantico could not create Reddit search signals from this Business Profile."
                    : reason === "workspace_not_found"
                      ? "The Bantico workspace could not be found."
                      : reason
                        ? `Lead discovery was skipped: ${reason}.`
                        : "Lead discovery was skipped.";

        setDashboardLeadsError(message);
        setDashboardLeadsStatus("");
        return;
      }

      // Show returned leads immediately. The Firestore listener will keep this
      // list authoritative as the backend finishes persisting the same leads.
      const returnedLeads = Array.isArray(backendData.leads)
        ? backendData.leads
            .map((raw, index) => {
              const username = normalizeDashboardRedditUsername(
                raw.redditUsername ?? raw.username,
              );

              return toDashboardLead(
                cleanDashboardString(raw.id ?? raw.leadId) ||
                  username ||
                  `backend-${index}`,
                raw,
              );
            })
            .filter(
              (lead) =>
                Boolean(lead.redditUsername) &&
                lead.matchScore >= 40,
            )
        : [];

      if (returnedLeads.length > 0) {
        setDashboardLeads(
          (current) => {
            const byUsername =
              new Map<string, DashboardLead>();

            [...current, ...returnedLeads].forEach(
              (lead) => {
                const key =
                  normalizeDashboardRedditUsername(
                    lead.redditUsername,
                  ).toLowerCase();

                if (!key) return;

                const existing =
                  byUsername.get(key);

                if (
                  !existing ||
                  lead.matchScore > existing.matchScore ||
                  (
                    lead.matchScore === existing.matchScore &&
                    lead.foundAtMs > existing.foundAtMs
                  )
                ) {
                  byUsername.set(
                    key,
                    lead,
                  );
                }
              },
            );

            return Array.from(
              byUsername.values(),
            ).sort(
              (first, second) =>
                second.matchScore - first.matchScore ||
                second.foundAtMs - first.foundAtMs,
            );
          },
        );
      }

      const newLeadCount = Number(
        backendData.resultCount ?? returnedLeads.length ?? 0,
      );

      const scannedEvidence =
        Number(backendData.postCandidateCount || 0) +
        Number(backendData.commentCandidateCount || 0);

      const creditCopy =
        backendData.sourcingCreditsBypassed ||
        backendData.aiCreditsBypassed
        ? "Admin run — no credit used."
        : `${Number(
            backendData.creditsCharged ?? 1,
          )} credit used.`;

      if (newLeadCount > 0) {
        setDashboardLeadsStatus(
          `Run finished. ${newLeadCount} qualified lead${newLeadCount === 1 ? "" : "s"} found. ${creditCopy}`,
        );
      } else if (scannedEvidence > 0) {
        setDashboardLeadsStatus(
          `Run finished. No qualified new Reddit prospects were found (${scannedEvidence} candidates checked). ${creditCopy}`,
        );
      } else {
        setDashboardLeadsStatus(
          `Run finished. No qualifying Reddit candidates were found. ${creditCopy}`,
        );
      }
    } catch (error) {
      console.error(
        "Lead discovery Run failed:",
        error,
      );

      const errorCode =
        error &&
        typeof error === "object" &&
        "code" in error
          ? String((error as { code?: unknown }).code || "")
          : "";

      const message =
        error instanceof Error
          ? error.message
          : "Lead discovery failed. The Run credit was not charged.";

      setDashboardLeadsError(
        errorCode
          ? `${message} (${errorCode})`
          : message,
      );
      setDashboardLeadsStatus("");
    } finally {
      setDashboardLeadDiscoveryRunning(false);
    }
  };

  const runRedditCampaignOutreachNow = async () => {
    if (
      !user ||
      !organisationId ||
      !workspaceId ||
      redditOutreachRunning
    ) {
      return;
    }

    setRedditOutreachRunning(true);

    try {
      const functions = getFunctions(
        auth.app,
        "europe-west1",
      );

      const runNow = httpsCallable<
        {
          organisationId: string;
          workspaceId: string;
          campaignId?: string;
        },
        {
          sent?: boolean;
          sentCount?: number;
          failedCount?: number;
          completed?: boolean;
          reason?: string;
          campaignId?: string;
          results?: unknown[];
        }
      >(
        functions,
        "runRedditCampaignOutreachNow",
        {
          timeout: 150_000,
        },
      );

      const response =
        await runNow({
          organisationId,
          workspaceId,
        });

      console.info(
        "[Bantico Dashboard] Reddit direct outreach RUN NOW result:",
        response.data,
      );
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Reddit direct outreach failed:",
        error,
      );
    } finally {
      setRedditOutreachRunning(false);
    }
  };

  const campaignDmCount =
    dashboardCampaigns.reduce(
      (total, campaign) =>
        total +
        campaign.dmsSent,
      0,
    );

  const leadByUsername =
    new Map(
      dashboardLeads.map(
        (lead) => [
          lead.redditUsername.toLowerCase(),
          lead,
        ],
      ),
    );

  const realCampaignReplies =
    Object.values(
      dashboardChatActivity,
    )
      .map((chat) => {
        const usernameKey =
          chat.username.toLowerCase();

        const lead =
          (
            chat.leadId
              ? dashboardLeads.find(
                  (candidate) =>
                    candidate.id ===
                    chat.leadId,
                )
              : undefined
          ) ||
          leadByUsername.get(
            usernameKey,
          );

        if (
          !lead ||
          !lead.campaignId
        ) {
          return null;
        }

        /*
         * The campaign sender writes campaignId/leadId onto redditChats.
         * Prefer those exact links; username is only a compatibility
         * fallback for chats created before those fields existed.
         */
        if (
          chat.leadId &&
          chat.leadId !==
            lead.id
        ) {
          return null;
        }

        if (
          chat.campaignId &&
          chat.campaignId !==
            lead.campaignId
        ) {
          return null;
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

        const incomingAfterSend =
          chat.messages
            .filter(
              (message) =>
                message.direction ===
                  "incoming" &&
                (
                  !campaignSendAtMs ||
                  message.atMs >=
                    campaignSendAtMs
                ),
            )
            .sort(
              (
                first,
                second,
              ) =>
                second.atMs -
                first.atMs,
            )[0];

        if (!incomingAfterSend) {
          return null;
        }

        const status =
          dashboardReplyStatus(
            lead,
            chat,
            incomingAfterSend.text,
          );

        return {
          id:
            `${chat.chatId}:${incomingAfterSend.id}`,
          leadId:
            lead.id,
          username:
            lead.redditUsername,
          copy:
            incomingAfterSend.text,
          status,
          tone:
            replyTone(status),
          avatarUrl:
            chat.avatarUrl ||
            lead.avatarUrl,
          atMs:
            incomingAfterSend.atMs,
        };
      })
      .filter(
        (
          reply,
        ): reply is DashboardReply & {
          leadId: string;
        } =>
          reply !== null,
      );

  /*
   * One prospect counts once in Dashboard reply metrics even if they send
   * several inbound messages. Recent responses still shows the latest
   * inbound message from that person.
   */
  const latestReplyByLead =
    new Map<
      string,
      DashboardReply
    >();

  realCampaignReplies.forEach(
    (reply) => {
      const current =
        latestReplyByLead.get(
          reply.leadId,
        );

      if (
        !current ||
        reply.atMs >
          current.atMs
      ) {
        latestReplyByLead.set(
          reply.leadId,
          reply,
        );
      }
    },
  );

  const dashboardReplies: DashboardReply[] =
    Array.from(
      latestReplyByLead.values(),
    ).sort(
      (first, second) =>
        second.atMs -
        first.atMs,
    );

  /*
   * Pipeline & conversations uses the real Reddit inbox, not campaign-only
   * outreach records. A conversation is active when the thread has received
   * at least one inbound message and is not explicitly closed/archived/resolved.
   */
  const todayRange =
    getDashboardPeriodRange(
      "Today",
    );

  const activeConversationUsers =
    new Set<string>();

  const repliedTodayUsers =
    new Set<string>();

  const latestInboxReplyByUser =
    new Map<
      string,
      DashboardReply
    >();

  Object.values(
    dashboardChatActivity,
  ).forEach((chat) => {
    const username =
      normalizeDashboardRedditUsername(
        chat.username,
      );

    const usernameKey =
      username.toLowerCase();

    if (!usernameKey) return;

    const incomingMessages =
      chat.messages
        .filter(
          (message) =>
            message.direction ===
            "incoming",
        )
        .sort(
          (first, second) =>
            first.atMs -
            second.atMs,
        );

    if (
      incomingMessages.length === 0
    ) {
      return;
    }

    const normalizedStatus =
      chat.status
        .trim()
        .toLowerCase();

    const isClosed =
      normalizedStatus === "closed" ||
      normalizedStatus === "archived" ||
      normalizedStatus === "resolved" ||
      normalizedStatus === "done";

    if (!isClosed) {
      activeConversationUsers.add(
        usernameKey,
      );
    }

    if (
      incomingMessages.some(
        (message) =>
          inDashboardPeriod(
            message.atMs,
            todayRange,
          ),
      )
    ) {
      repliedTodayUsers.add(
        usernameKey,
      );
    }

    const latestIncoming =
      incomingMessages[
        incomingMessages.length - 1
      ];

    const lead =
      leadByUsername.get(
        usernameKey,
      ) || null;

    const status =
      dashboardReplyStatus(
        lead,
        chat,
        latestIncoming.text,
      );

    const reply: DashboardReply = {
      id:
        `${chat.chatId}:${latestIncoming.id}`,
      username,
      copy:
        latestIncoming.text,
      status,
      tone:
        replyTone(status),
      avatarUrl:
        chat.avatarUrl ||
        lead?.avatarUrl ||
        null,
      atMs:
        latestIncoming.atMs,
    };

    const current =
      latestInboxReplyByUser.get(
        usernameKey,
      );

    if (
      !current ||
      reply.atMs >
        current.atMs
    ) {
      latestInboxReplyByUser.set(
        usernameKey,
        reply,
      );
    }
  });

  const dashboardInboxReplies =
    Array.from(
      latestInboxReplyByUser.values(),
    ).sort(
      (first, second) =>
        second.atMs -
        first.atMs,
    );

  const currentHighIntentLeadByUser =
    new Map<
      string,
      DashboardLead
    >();

  dashboardLeads.forEach(
    (lead) => {
      const username =
        normalizeDashboardRedditUsername(
          lead.redditUsername,
        ).toLowerCase();

      if (!username) return;

      const current =
        currentHighIntentLeadByUser.get(
          username,
        );

      if (
        !current ||
        lead.matchScore >
          current.matchScore ||
        (
          lead.matchScore ===
            current.matchScore &&
          lead.foundAtMs >
            current.foundAtMs
        )
      ) {
        currentHighIntentLeadByUser.set(
          username,
          lead,
        );
      }
    },
  );

  const currentHighIntentLeads =
    Array.from(
      currentHighIntentLeadByUser.values(),
    ).sort(
      (first, second) =>
        second.matchScore -
          first.matchScore ||
        second.foundAtMs -
          first.foundAtMs,
    );

  /*
   * Base-control counters must reflect the actual campaign queue, not only
   * Reddit-style high-intent Lead documents or synced chat messages.
   *
   * This is especially important for LinkedIn autopilot:
   * - all 49 queued Campaign/Leads are real prospects;
   * - connection_requested means the connection request + note was sent;
   * - a LinkedIn first touch does not need to exist in redditChats.
   */
  const operationalProspectIds =
    new Set<string>();

  dashboardLeads.forEach((lead) => {
    if (lead.id) {
      operationalProspectIds.add(
        lead.id,
      );
    }
  });

  const operationalDirectOutreachSentLeadIds =
    new Set<string>();

  const operationalDirectOutreachReplyLeadIds =
    new Set<string>();

  Object.values(
    dashboardCampaignAudienceByCampaign,
  )
    .flat()
    .forEach((lead) => {
      if (lead.id) {
        operationalProspectIds.add(
          lead.id,
        );
      }

      if (
        lead.outreachSentAtMs > 0 ||
        isDashboardSentOutreachStatus(
          lead.outreachStatus,
        )
      ) {
        operationalDirectOutreachSentLeadIds.add(
          lead.id,
        );
      }

      const status =
        lead.outreachStatus
          .trim()
          .toLowerCase();

      if (
        status.includes("replied") ||
        status.includes("reply") ||
        status.includes("interested") ||
        status.includes("qualified") ||
        status.includes("meeting") ||
        status.includes("booked")
      ) {
        operationalDirectOutreachReplyLeadIds.add(
          lead.id,
        );
      }
    });

  Object.values(
    dashboardCampaignOutreachByCampaign,
  )
    .flat()
    .forEach((outreach) => {
      if (
        outreach.leadId &&
        outreach.sentAtMs > 0 &&
        (
          !outreach.status ||
          isDashboardSentOutreachStatus(
            outreach.status,
          )
        )
      ) {
        operationalDirectOutreachSentLeadIds.add(
          outreach.leadId,
        );
      }
    });

  dashboardLeads.forEach((lead) => {
    if (
      lead.id &&
      (
        lead.outreachSentAtMs > 0 ||
        isDashboardSentOutreachStatus(
          lead.outreachStatus,
        )
      )
    ) {
      operationalDirectOutreachSentLeadIds.add(
        lead.id,
      );
    }

    const status =
      lead.outreachStatus
        .trim()
        .toLowerCase();

    if (
      lead.id &&
      (
        status.includes("replied") ||
        status.includes("reply") ||
        status.includes("interested") ||
        status.includes("qualified") ||
        status.includes("meeting") ||
        status.includes("booked")
      )
    ) {
      operationalDirectOutreachReplyLeadIds.add(
        lead.id,
      );
    }
  });

  const operationalProspectCount =
    operationalProspectIds.size;

  const operationalDirectOutreachSent =
    operationalDirectOutreachSentLeadIds.size;

  const operationalDirectOutreachReplies =
    operationalDirectOutreachReplyLeadIds.size;

  const interestedLeadIds =
    new Set<string>();

  const meetingLeadIds =
    new Set<string>();

  dashboardLeads.forEach(
    (lead) => {
      const matchingChats =
        Object.values(
          dashboardChatActivity,
        ).filter(
          (chat) =>
            (
              chat.leadId &&
              chat.leadId ===
                lead.id
            ) ||
            chat.username.toLowerCase() ===
              lead.redditUsername.toLowerCase(),
        );

      const combined =
        [
          lead.outreachStatus,
          lead.status,
          lead.lastReplyStatus,
          ...matchingChats.map(
            (chat) =>
              chat.intent,
          ),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();

      if (
        combined.includes(
          "meeting",
        ) ||
        combined.includes(
          "booked",
        )
      ) {
        meetingLeadIds.add(
          lead.id,
        );
        interestedLeadIds.add(
          lead.id,
        );
        return;
      }

      if (
        combined.includes(
          "interested",
        ) ||
        combined.includes(
          "positive",
        ) ||
        combined.includes(
          "qualified",
        ) ||
        combined.includes(
          "pricing",
        ) ||
        combined.includes(
          "demo",
        )
      ) {
        interestedLeadIds.add(
          lead.id,
        );
      }
    },
  );

  /*
   * Canonical first-outreach source:
   * Campaigns/{campaignId}/Outreach/{leadId}
   *
   * markOutreachSuccess writes one successful send record here immediately,
   * so the Dashboard does not have to wait for redditChats to sync before the
   * "Outreach sent" / "DMs sent" number updates.
   */
  const canonicalSendByKey = new Map<string, number>();
  const canonicalSendCampaignIdByKey =
    new Map<string, string>();

  const successfulOutreachStatuses =
    DASHBOARD_SENT_OUTREACH_STATUSES;

  Object.values(
    dashboardCampaignOutreachByCampaign,
  )
    .flat()
    .forEach((outreach) => {
      if (
        !outreach.sentAtMs ||
        (
          outreach.status &&
          !successfulOutreachStatuses.has(
            outreach.status,
          )
        )
      ) {
        return;
      }

      const key =
        outreach.leadId
          ? `lead:${outreach.leadId}`
          : `outreach:${outreach.campaignId}:${outreach.id}`;

      if (!canonicalSendByKey.has(key)) {
        canonicalSendByKey.set(
          key,
          outreach.sentAtMs,
        );
        canonicalSendCampaignIdByKey.set(
          key,
          outreach.campaignId,
        );
      }
    });

  /*
   * Compatibility fallback #1: canonical redditChats/messages.
   * Campaign messages are written immediately by markOutreachSuccess and later
   * merged with the authoritative Zernio sync.
   */
  const campaignOutreachSendEvents =
    Object.values(dashboardChatActivity)
      .flatMap((chat) =>
        chat.messages
          .filter(
            (message) =>
              message.direction === "outgoing" &&
              (
                message.source === "campaign_outreach" ||
                Boolean(message.campaignId) ||
                Boolean(message.leadId)
              ),
          )
          .map((message) => ({
            key:
              message.leadId
                ? `lead:${message.leadId}`
                : message.campaignId
                  ? `campaign:${message.campaignId}:chat:${chat.chatId}`
                  : `chat:${chat.chatId}:message:${message.id}`,
            atMs: message.atMs,
            campaignId:
              message.campaignId ||
              chat.campaignId ||
              "",
          })),
      );

  campaignOutreachSendEvents.forEach((event) => {
    if (
      event.atMs > 0 &&
      !canonicalSendByKey.has(event.key)
    ) {
      canonicalSendByKey.set(
        event.key,
        event.atMs,
      );
      canonicalSendCampaignIdByKey.set(
        event.key,
        event.campaignId,
      );
    }
  });

  /*
   * Compatibility fallback #2: Campaign-local Leads. A sent campaign Lead is
   * itself authoritative even if an older audit document is missing.
   */
  Object.values(
    dashboardCampaignAudienceByCampaign,
  )
    .flat()
    .forEach((lead) => {
      if (
        !successfulOutreachStatuses.has(
          lead.outreachStatus,
        ) &&
        !lead.outreachSentAtMs
      ) {
        return;
      }

      const campaign =
        dashboardCampaigns.find(
          (candidate) =>
            candidate.id ===
            lead.campaignId,
        );

      const sentAtMs =
        lead.outreachSentAtMs ||
        campaign?.lastOutreachAtMs ||
        campaign?.updatedAtMs ||
        campaign?.startedAtMs ||
        campaign?.createdAtMs ||
        0;

      if (!sentAtMs) return;

      const key =
        `lead:${lead.id}`;

      if (!canonicalSendByKey.has(key)) {
        canonicalSendByKey.set(
          key,
          sentAtMs,
        );
        canonicalSendCampaignIdByKey.set(
          key,
          lead.campaignId,
        );
      }
    });

  // Compatibility fallback #3: older sends that only exist on the workspace Lead.
  dashboardLeads.forEach((lead) => {
    if (!lead.outreachSentAtMs) return;

    const key = `lead:${lead.id}`;
    if (!canonicalSendByKey.has(key)) {
      canonicalSendByKey.set(
        key,
        lead.outreachSentAtMs,
      );
      canonicalSendCampaignIdByKey.set(
        key,
        lead.campaignId || "",
      );
    }
  });

  /*
   * Final source-of-truth fallback: Campaign.dmsSent / Campaign.sent.
   * The backend increments this counter in the same batch as every successful
   * Reddit DM. If a client cannot read a historical Outreach/message document,
   * never let the Dashboard incorrectly fall back to zero.
   */
  dashboardCampaigns.forEach((campaign) => {
    const detailedCount =
      Array.from(
        canonicalSendCampaignIdByKey.values(),
      ).filter(
        (campaignId) =>
          campaignId === campaign.id,
      ).length;

    const missingCount =
      Math.max(
        0,
        campaign.dmsSent -
          detailedCount,
      );

    const fallbackAtMs =
      campaign.lastOutreachAtMs ||
      campaign.updatedAtMs ||
      campaign.startedAtMs ||
      campaign.createdAtMs ||
      0;

    if (
      missingCount <= 0 ||
      !fallbackAtMs
    ) {
      return;
    }

    for (
      let index = 0;
      index < missingCount;
      index += 1
    ) {
      const key =
        `campaign:${campaign.id}:aggregate:${index}`;

      canonicalSendByKey.set(
        key,
        fallbackAtMs,
      );
      canonicalSendCampaignIdByKey.set(
        key,
        campaign.id,
      );
    }
  });

  const canonicalCampaignSendTimes =
    Array.from(canonicalSendByKey.values());

  /*
   * Leads Found is the actual campaign audience, not the workspace discovery
   * inventory. This keeps the Dashboard aligned with the people selected for DM
   * outreach (for example 14 selected veterinary prospects = 14 leads found).
   */
  const workspaceLeadFoundAtByUsername =
    new Map<string, number>();

  dashboardLeads.forEach((lead) => {
    const key =
      normalizeDashboardRedditUsername(
        lead.redditUsername,
      ).toLowerCase();

    if (key && lead.foundAtMs > 0) {
      workspaceLeadFoundAtByUsername.set(
        key,
        lead.foundAtMs,
      );
    }
  });

  const campaignById =
    new Map(
      dashboardCampaigns.map(
        (campaign) => [
          campaign.id,
          campaign,
        ],
      ),
    );

  const canonicalCampaignLeadEvents =
    Object.entries(
      dashboardCampaignAudienceByCampaign,
    ).flatMap(
      ([campaignId, audience]) =>
        audience.map((lead) => {
          const usernameKey =
            normalizeDashboardRedditUsername(
              lead.username,
            ).toLowerCase();

          const campaign =
            campaignById.get(
              campaignId,
            );

          return {
            id:
              `${campaignId}:${lead.id}`,
            campaignId,
            foundAtMs:
              lead.foundAtMs ||
              workspaceLeadFoundAtByUsername.get(
                usernameKey,
              ) ||
              campaign?.startedAtMs ||
              campaign?.createdAtMs ||
              campaign?.updatedAtMs ||
              0,
          };
        }),
    );

  const earliestDashboardEventMs =
    [
      ...canonicalCampaignLeadEvents.map(
        (lead) =>
          lead.foundAtMs,
      ),
      ...dashboardLeads.flatMap(
        (lead) => [
          lead.foundAtMs,
          lead.outreachSentAtMs,
          lead.lastReplyAtMs,
        ],
      ),
      ...canonicalCampaignSendTimes,
      ...dashboardReplies.map(
        (reply) =>
          reply.atMs,
      ),
    ]
      .filter(
        (value) =>
          Number.isFinite(
            value,
          ) &&
          value > 0,
      )
      .sort(
        (
          first,
          second,
        ) =>
          first -
          second,
      )[0] ||
    Date.now();

  const dashboardPeriodRange =
    getDashboardPeriodRange(
      period,
      earliestDashboardEventMs,
    );

  /*
   * Direct outreach attribution
   * ---------------------------
   * A Reddit conversation counts as Bantico direct outreach when the first
   * outgoing DM in the selected period clearly mentions the workspace's
   * brand/product or company website/domain.
   *
   * This intentionally does NOT depend on campaign metadata, so manual DMs
   * sent through the inbox are measured too.
   */
  const genericBrandTerms =
    new Set([
      "app",
      "business",
      "company",
      "platform",
      "product",
      "saas",
      "service",
      "services",
      "software",
      "tool",
    ]);

  const companyWebsiteHost = (() => {
    const raw =
      cleanDashboardString(
        companySpace.websiteUrl,
      );

    if (!raw) return "";

    try {
      return new URL(
        /^https?:\/\//i.test(raw)
          ? raw
          : `https://${raw}`,
      ).hostname
        .replace(/^www\./i, "")
        .toLowerCase();
    } catch {
      return raw
        .replace(/^https?:\/\//i, "")
        .replace(/^www\./i, "")
        .split("/")[0]
        .toLowerCase();
    }
  })();

  const websiteBrandLabel =
    companyWebsiteHost
      .split(".")
      .filter(Boolean)[0] || "";

  const directOutreachBrandTerms =
    Array.from(
      new Set(
        [
          cleanDashboardString(
            companySpace.name,
          ),
          cleanDashboardString(
            companySpace.offering,
          ),
          companyWebsiteHost,
          websiteBrandLabel,
        ]
          .map((value) =>
            value
              .trim()
              .toLowerCase(),
          )
          .filter(
            (value) =>
              value.length >= 3 &&
              !genericBrandTerms.has(
                value,
              ),
          ),
      ),
    );

  const isDirectOutreachMessage =
    (
      message:
        DashboardChatMessage,
    ) => {
      if (
        message.direction !==
        "outgoing"
      ) {
        return false;
      }

      /*
       * Canonical source is the backend Zernio inbox sync. The fallback keeps
       * historical Firestore messages measurable until they have been fetched
       * and tagged by the new sync logic.
       */
      if (
        message.directOutreachMention
      ) {
        return true;
      }

      const normalizedText =
        message.text
          .toLowerCase()
          .replace(
            /https?:\/\/www\./g,
            "",
          )
          .replace(
            /https?:\/\//g,
            "",
          );

      return directOutreachBrandTerms.some(
        (term) =>
          normalizedText.includes(
            term,
          ),
      );
    };

  const directOutreachProspectByUser =
    new Map<
      string,
      {
        sentAtMs: number;
        replyAtMs: number;
        interested: boolean;
      }
    >();

  Object.values(
    dashboardChatActivity,
  ).forEach((chat) => {
    const username =
      normalizeDashboardRedditUsername(
        chat.username,
      ).toLowerCase();

    if (!username) return;

    const firstBrandedMessage =
      chat.messages
        .filter(
          (message) =>
            isDirectOutreachMessage(
              message,
            ) &&
            inDashboardPeriod(
              message.atMs,
              dashboardPeriodRange,
            ),
        )
        .sort(
          (first, second) =>
            first.atMs -
            second.atMs,
        )[0];

    if (!firstBrandedMessage) {
      return;
    }

    const firstReplyAfterOutreach =
      chat.messages
        .filter(
          (message) =>
            message.direction ===
              "incoming" &&
            message.atMs >=
              firstBrandedMessage.atMs,
        )
        .sort(
          (first, second) =>
            first.atMs -
            second.atMs,
        )[0];

    const lead =
      leadByUsername.get(
        username,
      ) || null;

    const replyStatus =
      firstReplyAfterOutreach
        ? dashboardReplyStatus(
            lead,
            chat,
            firstReplyAfterOutreach.text,
          )
        : "";

    directOutreachProspectByUser.set(
      username,
      {
        sentAtMs:
          firstBrandedMessage.atMs,
        replyAtMs:
          firstReplyAfterOutreach?.atMs ||
          0,
        interested:
          replyStatus ===
            "Interested" ||
          replyStatus ===
            "Meeting",
      },
    );
  });

  const directOutreachProspects =
    Array.from(
      directOutreachProspectByUser.values(),
    );

  const directOutreachSent =
    directOutreachProspects.length;

  const directOutreachReplies =
    directOutreachProspects.filter(
      (prospect) =>
        prospect.replyAtMs > 0,
    ).length;

  const directOutreachInterested =
    directOutreachProspects.filter(
      (prospect) =>
        prospect.interested,
    ).length;

  const directOutreachReplyRate =
    directOutreachSent > 0
      ? (
          directOutreachReplies /
          directOutreachSent
        ) * 100
      : 0;

  const periodLeads =
    dashboardLeads.filter(
      (lead) =>
        inDashboardPeriod(
          lead.foundAtMs,
          dashboardPeriodRange,
        ),
    );

  const periodCampaignLeads =
    canonicalCampaignLeadEvents.filter(
      (lead) =>
        inDashboardPeriod(
          lead.foundAtMs,
          dashboardPeriodRange,
        ),
    );

  const aggregateCampaignLeadCount =
    dashboardCampaigns.reduce(
      (total, campaign) =>
        total + campaign.leadsFound,
      0,
    );

  const periodLeadCount =
    periodCampaignLeads.length > 0
      ? periodCampaignLeads.length
      : period === "All time" &&
          aggregateCampaignLeadCount > 0
        ? aggregateCampaignLeadCount
        : periodLeads.length;

  const periodReplies =
    dashboardReplies.filter(
      (reply) =>
        inDashboardPeriod(
          reply.atMs,
          dashboardPeriodRange,
        ),
    );

  const periodInterestedUsers =
    new Set(
      periodReplies
        .filter(
          (reply) =>
            reply.status ===
              "Interested" ||
            reply.status ===
              "Meeting",
        )
        .map(
          (reply) =>
            reply.username
              .toLowerCase(),
        ),
    );

  const leadUsernameById =
    new Map<string, string>();

  dashboardLeads.forEach(
    (lead) => {
      const username =
        normalizeDashboardRedditUsername(
          lead.redditUsername,
        ).toLowerCase();

      if (
        lead.id &&
        username
      ) {
        leadUsernameById.set(
          lead.id,
          username,
        );
      }
    },
  );

  Object.values(
    dashboardCampaignAudienceByCampaign,
  )
    .flat()
    .forEach((lead) => {
      const username =
        normalizeDashboardRedditUsername(
          lead.username,
        ).toLowerCase();

      if (
        lead.id &&
        username &&
        !leadUsernameById.has(
          lead.id,
        )
      ) {
        leadUsernameById.set(
          lead.id,
          username,
        );
      }
    });

  Object.values(
    dashboardChatActivity,
  ).forEach((chat) => {
    const username =
      normalizeDashboardRedditUsername(
        chat.username,
      ).toLowerCase();

    if (
      chat.leadId &&
      username &&
      !leadUsernameById.has(
        chat.leadId,
      )
    ) {
      leadUsernameById.set(
        chat.leadId,
        username,
      );
    }
  });

  const periodContactedProspectByKey =
    new Map<string, number>();

  canonicalSendByKey.forEach(
    (
      sentAtMs,
      canonicalKey,
    ) => {
      if (
        !inDashboardPeriod(
          sentAtMs,
          dashboardPeriodRange,
        )
      ) {
        return;
      }

      const leadId =
        canonicalKey.startsWith(
          "lead:",
        )
          ? canonicalKey.slice(
              "lead:".length,
            )
          : "";

      const username =
        leadId
          ? leadUsernameById.get(
              leadId,
            ) || ""
          : "";

      const prospectKey =
        username
          ? `user:${username}`
          : canonicalKey;

      const existingAtMs =
        periodContactedProspectByKey.get(
          prospectKey,
        );

      if (
        !existingAtMs ||
        sentAtMs <
          existingAtMs
      ) {
        periodContactedProspectByKey.set(
          prospectKey,
          sentAtMs,
        );
      }
    },
  );

  const periodContactedUsernames =
    new Set(
      Array.from(
        periodContactedProspectByKey.keys(),
      )
        .filter((key) =>
          key.startsWith(
            "user:",
          ),
        )
        .map((key) =>
          key.slice(
            "user:".length,
          ),
        ),
    );

  const periodContactedProspectEvents =
    Array.from(
      periodContactedProspectByKey.values(),
    ).map((atMs) => ({
      atMs,
    }));

  const periodResponseByUser =
    new Map<string, number>();

  periodReplies.forEach(
    (reply) => {
      const username =
        normalizeDashboardRedditUsername(
          reply.username,
        ).toLowerCase();

      if (!username) return;

      const existingAtMs =
        periodResponseByUser.get(
          username,
        );

      if (
        !existingAtMs ||
        reply.atMs <
          existingAtMs
      ) {
        periodResponseByUser.set(
          username,
          reply.atMs,
        );
      }
    },
  );

  const periodRespondedContactedByUser =
    new Map<string, number>();

  periodResponseByUser.forEach(
    (
      atMs,
      username,
    ) => {
      if (
        periodContactedUsernames.has(
          username,
        )
      ) {
        periodRespondedContactedByUser.set(
          username,
          atMs,
        );
      }
    },
  );

  const periodResponseEvents =
    Array.from(
      periodRespondedContactedByUser.values(),
    ).map((atMs) => ({
      atMs,
    }));

  const periodProspectsContacted =
    periodContactedProspectByKey.size;

  const periodUniqueResponses =
    periodRespondedContactedByUser.size;

  const periodResponseRate =
    periodProspectsContacted > 0
      ? (
          periodUniqueResponses /
          periodProspectsContacted
        ) * 100
      : 0;

  const periodDmCount =
    canonicalCampaignSendTimes.filter((sentAtMs) =>
      inDashboardPeriod(
        sentAtMs,
        dashboardPeriodRange,
      ),
    ).length;

  /*
   * Estimated pipeline is CURRENT OPEN PIPELINE, not a historical
   * period metric. A prospect who became interested yesterday is still
   * part of today's pipeline until they are closed/disqualified.
   *
   * Keep the top KPI row period-filtered, but the pipeline card uses the
   * full current Interested/Meeting set.
   */
  const currentPipelineReplies =
    dashboardReplies.filter(
      (reply) =>
        reply.status ===
          "Interested" ||
        reply.status ===
          "Meeting",
    );

  const currentPipelineUsers =
    new Set(
      currentPipelineReplies.map(
        (reply) =>
          reply.username
            .toLowerCase(),
      ),
    );

  const currentPipelineInterestedAtMs =
    currentPipelineReplies.map(
      (reply) =>
        reply.atMs,
    );

  const periodPublishedPosts =
    dashboardPostOutreachPosts.filter(
      (post) =>
        (
          post.status ===
            "published" ||
          post.publishedAtMs >
            0
        ) &&
        inDashboardPeriod(
          post.publishedAtMs,
          dashboardPeriodRange,
        ),
    );

  const periodScheduledPosts =
    dashboardPostOutreachPosts.filter(
      (post) =>
        post.status ===
          "scheduled" &&
        post.scheduledForMs >
          0 &&
        inDashboardPeriod(
          post.scheduledForMs,
          dashboardPeriodRange,
        ),
    );

  const postUpvoteMetricsAvailable =
    periodPublishedPosts.some(
      (post) =>
        post.upvotes !== null,
    );

  const postCommentMetricsAvailable =
    periodPublishedPosts.some(
      (post) =>
        post.comments !== null,
    );

  const periodPostUpvotes =
    periodPublishedPosts.reduce(
      (
        total,
        post,
      ) =>
        total +
        (
          post.upvotes ||
          0
        ),
      0,
    );

  const periodPostComments =
    periodPublishedPosts.reduce(
      (
        total,
        post,
      ) =>
        total +
        (
          post.comments ||
          0
        ),
      0,
    );

  // LinkedIn leads that live in the selected workspace Leads collection.
  // Campaign audience leads are already represented by the canonical campaign
  // events above, so keep them out of the extra workspace-lead totals.
  const linkedInCampaignAudienceIds = new Set(
    Object.entries(dashboardCampaignAudienceByCampaign)
      .filter(([campaignId]) =>
        dashboardCampaigns.some(
          (campaign) =>
            campaign.id === campaignId &&
            campaign.sourcePlatform === "linkedin",
        ),
      )
      .flatMap(([, audience]) => audience.map((lead) => lead.id)),
  );

  const workspaceLinkedInLeads = dashboardLinkedInLeads.filter(
    (lead) => !linkedInCampaignAudienceIds.has(lead.id),
  );

  const inPeriod = (atMs: number) =>
    atMs > 0 && inDashboardPeriod(atMs, dashboardPeriodRange);

  const periodLinkedInFound = workspaceLinkedInLeads.filter((lead) =>
    inPeriod(lead.foundAtMs),
  ).length;

  const periodLinkedInContacted = workspaceLinkedInLeads.filter(
    (lead) => inPeriod(lead.requestSentAtMs) || inPeriod(lead.messageSentAtMs),
  ).length;

  const periodLinkedInMessages = workspaceLinkedInLeads.filter((lead) =>
    inPeriod(lead.messageSentAtMs),
  ).length;

  const totalProspectsContacted =
    periodProspectsContacted + periodLinkedInContacted;

  /*
   * Replies shown in the selected customer base must come from people Bantico
   * actually contacted. Connections -> Status uses WorkSpace/Leads as the
   * source of truth, so the admin dashboard uses the same source.
   *
   * This intentionally does not require Campaigns/{campaignId}/Leads because
   * LinkedIn outreach leads can live directly under WorkSpace/Leads.
   */
  const outreachedLinkedInLeads = dashboardLinkedInLeads.filter(
    (lead) => lead.hasOutreachEvidence && !lead.excluded,
  );

  const linkedInOutreachLeadById = new Map(
    outreachedLinkedInLeads.map((lead) => [lead.id, lead]),
  );

  const linkedInOutreachLeadByProviderId = new Map(
    outreachedLinkedInLeads
      .filter((lead) => Boolean(lead.linkedinProviderId))
      .map((lead) => [lead.linkedinProviderId, lead]),
  );

  const linkedInOutreachLeadByPublicIdentifier = new Map(
    outreachedLinkedInLeads
      .filter((lead) => Boolean(lead.publicIdentifier))
      .map((lead) => [lead.publicIdentifier.trim().toLowerCase(), lead]),
  );

  const linkedInOutreachLeadByName = new Map(
    outreachedLinkedInLeads
      .filter((lead) => Boolean(lead.name))
      .map((lead) => [lead.name.trim().toLowerCase(), lead]),
  );

  const findLinkedInOutreachLeadForMessage = (
    message: DashboardLinkedInInboxMessage,
  ): DashboardLinkedInLead | null => {
    if (message.leadId && linkedInOutreachLeadById.has(message.leadId)) {
      return linkedInOutreachLeadById.get(message.leadId) || null;
    }

    if (
      message.participantProviderId &&
      linkedInOutreachLeadByProviderId.has(message.participantProviderId)
    ) {
      return (
        linkedInOutreachLeadByProviderId.get(message.participantProviderId) ||
        null
      );
    }

    const publicIdentifierKey = message.publicIdentifier.trim().toLowerCase();
    if (
      publicIdentifierKey &&
      linkedInOutreachLeadByPublicIdentifier.has(publicIdentifierKey)
    ) {
      return (
        linkedInOutreachLeadByPublicIdentifier.get(publicIdentifierKey) || null
      );
    }

    // Compatibility fallback for older synced chats without provider IDs.
    // It is still safe because we only match against Leads with outreach evidence.
    const nameKey = message.participantName.trim().toLowerCase();
    if (nameKey && linkedInOutreachLeadByName.has(nameKey)) {
      return linkedInOutreachLeadByName.get(nameKey) || null;
    }

    return null;
  };

  const periodRedditCampaignReplies = periodReplies;

  const periodLinkedInInboxReplyByLead = new Map<
    string,
    {
      message: DashboardLinkedInInboxMessage;
      lead: DashboardLinkedInLead;
    }
  >();

  dashboardLinkedInInboxMessages
    .filter(
      (message) =>
        message.direction === "incoming" &&
        inDashboardPeriod(message.atMs, dashboardPeriodRange),
    )
    .forEach((message) => {
      const lead = findLinkedInOutreachLeadForMessage(message);
      if (!lead) return;

      const current = periodLinkedInInboxReplyByLead.get(lead.id);
      if (!current || message.atMs > current.message.atMs) {
        periodLinkedInInboxReplyByLead.set(lead.id, { message, lead });
      }
    });

  const periodLinkedInCampaignReplies = Array.from(
    periodLinkedInInboxReplyByLead.values(),
  );

  const actualPeriodReplyEvents: SupabaseMetricEvent[] = [
    ...periodRedditCampaignReplies.map((reply) => ({ atMs: reply.atMs })),
    ...periodLinkedInCampaignReplies.map(({ message }) => ({
      atMs: message.atMs,
    })),
  ].filter((event) => event.atMs > 0);

  const actualPeriodLinkedInInterested = periodLinkedInCampaignReplies.filter(
    ({ lead }) => lead.interested,
  ).length;

  const totalReplies = actualPeriodReplyEvents.length;

  const dashboardStats: DashboardStats = {
    leadsFound: periodLeadCount + periodLinkedInFound,
    prospectsContacted: totalProspectsContacted,
    dmsSent: periodDmCount + periodLinkedInMessages,
    postsPublished: periodPublishedPosts.length,
    commentsPosted: periodPostComments,
    replies: totalReplies,
    interested: periodInterestedUsers.size + actualPeriodLinkedInInterested,
    responseRate:
      totalProspectsContacted > 0
        ? (totalReplies / totalProspectsContacted) * 100
        : 0,
    replyRate:
      totalProspectsContacted > 0
        ? (totalReplies / totalProspectsContacted) * 100
        : 0,
  };

  const openCampaignModal = () => {
    setCampaignModalResetKey((current) => current + 1);
    setCampaignModalOpen(true);
  };

  const closeCampaignModal = () => {
    setCampaignModalOpen(false);
  };

  const periodGroups = [
    ["Today", "Yesterday", "This week", "This month", "This year"],
    ["7 days", "30 days", "6 months", "12 months"],
    ["All time"],
  ];

  const companyWebsiteLabel = (() => {
    if (!companySpace.websiteUrl) return "Website not set";
    try {
      return new URL(
        /^https?:\/\//i.test(companySpace.websiteUrl)
          ? companySpace.websiteUrl
          : `https://${companySpace.websiteUrl}`,
      ).hostname.replace(/^www\./i, "");
    } catch {
      return companySpace.websiteUrl;
    }
  })();

  const companyWebsiteHref = companySpace.websiteUrl
    ? /^https?:\/\//i.test(companySpace.websiteUrl)
      ? companySpace.websiteUrl
      : `https://${companySpace.websiteUrl}`
    : "";

  const companyDescription =
    companySpace.description ||
    companySpace.offering ||
    "Your company profile, acquisition activity and customer signals in one space.";

  const linkedInCampaigns =
    dashboardCampaigns.filter(
      (campaign) =>
        campaign.sourcePlatform === "linkedin",
    );

  const redditCampaigns =
    dashboardCampaigns.filter(
      (campaign) =>
        campaign.sourcePlatform === "reddit",
    );

  const linkedInCampaignIds =
    new Set(linkedInCampaigns.map((campaign) => campaign.id));

  const redditCampaignIds =
    new Set(redditCampaigns.map((campaign) => campaign.id));

  const channelStats = (
    campaignIds: Set<string>,
    includeWorkspaceRedditData = false,
    workspaceLinkedIn: DashboardLinkedInLead[] = [],
  ) => {
    const prospects = new Set<string>();
    const sent = new Set<string>();
    const replies = new Set<string>();

    workspaceLinkedIn.forEach((lead) => {
      prospects.add(lead.id);
      if (lead.requestSentAtMs > 0 || lead.messageSentAtMs > 0) {
        sent.add(lead.id);
      }
      if (lead.replyAtMs > 0) {
        replies.add(lead.id);
      }
    });

    Object.entries(
      dashboardCampaignAudienceByCampaign,
    ).forEach(([campaignId, audience]) => {
      if (!campaignIds.has(campaignId)) return;

      audience.forEach((lead) => {
        if (lead.id) prospects.add(lead.id);

        if (
          lead.id &&
          (
            lead.outreachSentAtMs > 0 ||
            isDashboardSentOutreachStatus(
              lead.outreachStatus,
            )
          )
        ) {
          sent.add(lead.id);
        }

        const status =
          lead.outreachStatus
            .trim()
            .toLowerCase();

        if (
          lead.id &&
          (
            status.includes("reply") ||
            status.includes("interested") ||
            status.includes("qualified") ||
            status.includes("meeting") ||
            status.includes("booked")
          )
        ) {
          replies.add(lead.id);
        }
      });
    });

    Object.entries(
      dashboardCampaignOutreachByCampaign,
    ).forEach(([campaignId, outreach]) => {
      if (!campaignIds.has(campaignId)) return;

      outreach.forEach((item) => {
        if (item.leadId) prospects.add(item.leadId);

        if (
          item.leadId &&
          item.sentAtMs > 0 &&
          (
            !item.status ||
            isDashboardSentOutreachStatus(
              item.status,
            )
          )
        ) {
          sent.add(item.leadId);
        }
      });
    });

    if (includeWorkspaceRedditData) {
      dashboardLeads.forEach((lead) => {
        if (lead.id) prospects.add(lead.id);

        if (
          lead.id &&
          (
            lead.outreachSentAtMs > 0 ||
            isDashboardSentOutreachStatus(
              lead.outreachStatus,
            )
          )
        ) {
          sent.add(lead.id);
        }

        const status =
          lead.outreachStatus
            .trim()
            .toLowerCase();

        if (
          lead.id &&
          (
            status.includes("reply") ||
            status.includes("interested") ||
            status.includes("qualified") ||
            status.includes("meeting") ||
            status.includes("booked")
          )
        ) {
          replies.add(lead.id);
        }
      });

      Object.values(
        dashboardChatActivity,
      ).forEach((chat) => {
        if (
          chat.messages.some(
            (message) =>
              message.direction === "incoming",
          )
        ) {
          replies.add(
            chat.leadId ||
              chat.username,
          );
        }
      });
    }

    return {
      prospects: prospects.size,
      sent: sent.size,
      replies: replies.size,
    };
  };

  const linkedInOperationalStats =
    channelStats(
      linkedInCampaignIds,
      false,
      dashboardLinkedInLeads,
    );

  const redditOperationalStats =
    channelStats(
      redditCampaignIds,
      true,
    );

  const linkedInPosts =
    dashboardPostOutreachPosts.filter(
      (post) =>
        post.platform === "linkedin",
    );

  const redditPosts =
    dashboardPostOutreachPosts.filter(
      (post) =>
        post.platform === "reddit",
    );

  const linkedInPublishedPosts =
    linkedInPosts.filter(
      (post) =>
        post.status === "published" ||
        post.publishedAtMs > 0,
    ).length;

  const linkedInScheduledPosts =
    linkedInPosts.filter(
      (post) =>
        post.status === "scheduled",
    ).length;

  const redditPublishedPosts =
    redditPosts.filter(
      (post) =>
        post.status === "published" ||
        post.publishedAtMs > 0,
    ).length;

  const redditScheduledPosts =
    redditPosts.filter(
      (post) =>
        post.status === "scheduled",
    ).length;

  const runAllBaseSystems = async () => {
    const nextControl = {
      // LinkedIn
      engineRunning: true,
      leadDiscovery: plannedAcquisitionSystems.leadDiscovery,
      campaigns: plannedAcquisitionSystems.campaigns,
      directOutreach: plannedAcquisitionSystems.directOutreach,
      postOutreach: plannedAcquisitionSystems.postOutreach,
      inboxSync: plannedAcquisitionSystems.inboxSync,

      // Reddit
      redditEngineRunning: true,
      redditLeadDiscovery: plannedRedditSystems.leadDiscovery,
      redditCampaigns: plannedRedditSystems.campaigns,
      redditDirectOutreach: plannedRedditSystems.directOutreach,
      redditPostOutreach: plannedRedditSystems.postOutreach,
      redditInboxSync: plannedRedditSystems.inboxSync,
    };

    applyAcquisitionControl(nextControl);

    try {
      await persistAcquisitionControl(nextControl);
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Could not start acquisition plan:",
        error,
      );
    }
  };

  const stopAllBaseSystems = async () => {
    // Stop the UI immediately, then persist the backend kill switch.
    setAcquisitionRunning(false);
    setLeadDiscoveryEnabled(false);
    setCampaignsEnabled(false);
    setDirectOutreachEnabled(false);
    setPostOutreachEnabled(false);
    setInboxSyncEnabled(false);

    setRedditAcquisitionRunning(false);
    setRedditLeadDiscoveryEnabled(false);
    setRedditCampaignsEnabled(false);
    setRedditDirectOutreachEnabled(false);
    setRedditPostOutreachEnabled(false);
    setRedditInboxSyncEnabled(false);

    try {
      await persistAcquisitionControl({
        // LinkedIn
        engineRunning: false,
        leadDiscovery: false,
        campaigns: false,
        directOutreach: false,
        postOutreach: false,
        inboxSync: false,

        // Reddit
        redditEngineRunning: false,
        redditLeadDiscovery: false,
        redditCampaigns: false,
        redditDirectOutreach: false,
        redditPostOutreach: false,
        redditInboxSync: false,
      });
    } catch (error) {
      console.error(
        "[Bantico Dashboard] Could not stop all systems:",
        error,
      );
    }
  };

  const effectiveLeadDiscoveryRunning =
    acquisitionRunning && leadDiscoveryEnabled;
  const effectiveCampaignsRunning =
    acquisitionRunning && campaignsEnabled;
  const effectiveDirectOutreachRunning =
    acquisitionRunning && directOutreachEnabled;
  const effectivePostOutreachRunning =
    acquisitionRunning && postOutreachEnabled;
  const effectiveInboxSyncRunning =
    acquisitionRunning && inboxSyncEnabled;

  const effectiveRedditLeadDiscoveryRunning =
    redditAcquisitionRunning && redditLeadDiscoveryEnabled;
  const effectiveRedditCampaignsRunning =
    redditAcquisitionRunning && redditCampaignsEnabled;
  const effectiveRedditDirectOutreachRunning =
    redditAcquisitionRunning && redditDirectOutreachEnabled;
  const effectiveRedditPostOutreachRunning =
    redditAcquisitionRunning && redditPostOutreachEnabled;
  const effectiveRedditInboxSyncRunning =
    redditAcquisitionRunning && redditInboxSyncEnabled;

  const effectiveSystemsRunningCount = [
    effectiveLeadDiscoveryRunning,
    effectiveCampaignsRunning,
    effectiveDirectOutreachRunning,
    effectivePostOutreachRunning,
    effectiveInboxSyncRunning,
    effectiveRedditLeadDiscoveryRunning,
    effectiveRedditCampaignsRunning,
    effectiveRedditDirectOutreachRunning,
    effectiveRedditPostOutreachRunning,
    effectiveRedditInboxSyncRunning,
  ].filter(Boolean).length;

  const anyAcquisitionRunning =
    acquisitionRunning ||
    redditAcquisitionRunning;

  const activeCampaignRows = dashboardCampaigns
    .filter((campaign) => campaign.active || campaign.status === "running" || campaign.status === "live")
    .slice(0, 4);

  const visibleCampaignRows =
    activeCampaignRows.length > 0
      ? activeCampaignRows
      : dashboardCampaigns.slice(0, 4);

  const latestProspectRows = [...dashboardLeads]
    .sort((first, second) =>
      second.matchScore - first.matchScore ||
      second.foundAtMs - first.foundAtMs,
    )
    .slice(0, 5);

  const channelForLead = (lead: DashboardLead) => {
    const url = (lead.sourceUrl || "").toLowerCase();
    if (url.includes("linkedin.com")) return "LinkedIn";
    if (url.includes("x.com") || url.includes("twitter.com")) return "X";
    return "Reddit";
  };

  const companyTargetLabel =
    companySpace.industry ||
    companySpace.offeringType ||
    companySpace.offering ||
    "Your ideal customer profile";

  const runningCampaignCount = dashboardCampaigns.filter(
    (campaign) => campaign.active,
  ).length;

  const pendingApprovalCount = dashboardCampaigns.filter(
    (campaign) =>
      campaign.status === "draft" ||
      campaign.status === "pending" ||
      campaign.status === "pending_approval" ||
      campaign.status === "needs_approval",
  ).length;

  const channelLabels = Array.from(
    new Set(
      dashboardCampaigns
        .map((campaign) => {
          const source = campaign.sourcePlatform.toLowerCase();
          if (source === "linkedin") return "LinkedIn";
          if (source === "x" || source === "twitter") return "X";
          if (source === "reddit") return "Reddit";
          return "";
        })
        .filter(Boolean),
    ),
  );

  const channelsDisplay =
    channelLabels.length > 0
      ? channelLabels.join(" · ")
      : "Reddit · LinkedIn · X";

  const acquisitionHealthLabel =
    pendingApprovalCount > 0
      ? `${pendingApprovalCount} ${pendingApprovalCount === 1 ? "campaign" : "campaigns"} need approval`
      : "No action needed right now";

  const acquisitionHealthCopy =
    pendingApprovalCount > 0
      ? "Choose a message variation so Bantico can continue the outreach."
      : "Bantico will let you know when a campaign needs approval or a prospect replies.";

  const engineStatus =
    anyAcquisitionRunning
      ? "Running"
      : dashboardCampaigns.length > 0
        ? "Ready"
        : "Waiting";

  const dashboardLogRows =
    useMemo<
      DashboardLiveLogRow[]
    >(() => {
      const rows: DashboardLiveLogRow[] = [
        ...dashboardBackendLogs,
      ];

      const push = (
        row: DashboardLiveLogRow,
      ) => {
        if (!row.atMs) return;
        rows.push(row);
      };

      dashboardLeads.forEach(
        (lead) => {
          if (lead.foundAtMs) {
            push({
              id:
                `reddit:lead-found:${lead.id}`,
              atMs:
                lead.foundAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/reddit/lead-discovery",
              message:
                `Qualified prospect found | u/${lead.redditUsername}${lead.matchScore ? ` | ${lead.matchScore}% match` : ""}`,
            });
          }

          if (lead.outreachSentAtMs) {
            push({
              id:
                `reddit:lead-sent:${lead.id}`,
              atMs:
                lead.outreachSentAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/reddit/outreach",
              message:
                `Reddit first-touch sent | u/${lead.redditUsername}`,
            });
          }

          if (lead.lastReplyAtMs) {
            push({
              id:
                `reddit:reply:${lead.id}`,
              atMs:
                lead.lastReplyAtMs,
              status:
                "200",
              method:
                "SYNC",
              pathname:
                "/reddit/inbox",
              message:
                `Reply received | u/${lead.redditUsername}${lead.lastReplyText ? ` | ${trimDashboardLogText(lead.lastReplyText, 100)}` : ""}`,
            });
          }
        },
      );

      dashboardLinkedInLeads.forEach(
        (lead) => {
          if (lead.foundAtMs) {
            push({
              id:
                `linkedin:lead-found:${lead.id}`,
              atMs:
                lead.foundAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/linkedin/lead-discovery",
              message:
                `Qualified prospect found | ${lead.name}${lead.matchScore ? ` | ${lead.matchScore}% match` : ""}`,
            });
          }

          if (lead.requestSentAtMs) {
            push({
              id:
                `linkedin:request:${lead.id}`,
              atMs:
                lead.requestSentAtMs,
              status:
                dashboardLogStatusCode(
                  lead.outreachStatus ||
                    "connection_requested",
                ),
              method:
                "POST",
              pathname:
                "/linkedin/outreach/connection-request",
              message:
                `LinkedIn connection request sent | ${lead.name}`,
            });
          }

          if (
            lead.messageSentAtMs &&
            lead.messageSentAtMs !==
              lead.requestSentAtMs
          ) {
            push({
              id:
                `linkedin:message:${lead.id}`,
              atMs:
                lead.messageSentAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/linkedin/outreach/message",
              message:
                `LinkedIn message sent | ${lead.name}`,
            });
          }

          if (lead.replyAtMs) {
            push({
              id:
                `linkedin:reply:${lead.id}`,
              atMs:
                lead.replyAtMs,
              status:
                "200",
              method:
                "SYNC",
              pathname:
                "/linkedin/inbox",
              message:
                `LinkedIn reply received | ${lead.name}`,
            });
          }
        },
      );

      dashboardXLeads.forEach(
        (lead) => {
          if (lead.foundAtMs) {
            push({
              id:
                `x:lead-found:${lead.id}`,
              atMs:
                lead.foundAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/x/lead-discovery",
              message:
                `Qualified X prospect found | ${lead.username ? `@${lead.username}` : lead.name}${lead.matchScore ? ` | ${lead.matchScore}% match` : ""}`,
            });
          }

          if (lead.sentAtMs) {
            push({
              id:
                `x:outreach-sent:${lead.id}`,
              atMs:
                lead.sentAtMs,
              status:
                "200",
              method:
                "POST",
              pathname:
                "/x/outreach",
              message:
                `X DM sent | ${lead.username ? `@${lead.username}` : lead.name}`,
            });
          }

          if (lead.failedAtMs) {
            push({
              id:
                `x:outreach-failed:${lead.id}:${lead.outreachStatus}`,
              atMs:
                lead.failedAtMs,
              status:
                dashboardLogStatusCode(
                  lead.outreachStatus,
                  true,
                ),
              method:
                "POST",
              pathname:
                "/x/outreach",
              message:
                [
                  `X DM ${lead.outreachStatus.replace(/_/g, " ") || "failed"}`,
                  lead.username
                    ? `@${lead.username}`
                    : lead.name,
                  lead.error
                    ? trimDashboardLogText(
                        lead.error,
                        100,
                      )
                    : "",
                ]
                  .filter(Boolean)
                  .join(" | "),
            });
          }
        },
      );

      dashboardXDiscoveryRuns.forEach(
        (run) => {
          const atMs =
            run.completedAtMs ||
            run.updatedAtMs ||
            run.createdAtMs;

          if (!atMs) return;

          if (run.status === "running") {
            push({
              id:
                `x:discovery-run:${run.id}:running`,
              atMs,
              status:
                "202",
              method:
                "POST",
              pathname:
                "/x/lead-discovery",
              message:
                "X lead discovery running",
            });
            return;
          }

          if (run.status === "failed") {
            push({
              id:
                `x:discovery-run:${run.id}:failed`,
              atMs,
              status:
                "500",
              method:
                "POST",
              pathname:
                "/x/lead-discovery",
              message:
                `X lead discovery failed${run.error ? ` | ${trimDashboardLogText(run.error, 120)}` : ""}`,
            });
            return;
          }

          push({
            id:
              `x:discovery-run:${run.id}:${run.status}`,
            atMs,
            status:
              dashboardLogStatusCode(
                run.status,
              ),
            method:
              "POST",
            pathname:
              "/x/lead-discovery",
            message:
              `X lead discovery ${run.status.replace(/_/g, " ")} | ${run.resultCount} qualified prospects${run.rawResultCount ? ` | ${run.rawResultCount} raw results` : ""}`,
          });
        },
      );

      if (
        dashboardXIntegration.oauthStartedAtMs
      ) {
        push({
          id:
            "x:integration:oauth-started",
          atMs:
            dashboardXIntegration.oauthStartedAtMs,
          status:
            "202",
          method:
            "POST",
          pathname:
            "/x/integration/connect",
          message:
            "X account connection started",
        });
      }

      if (
        dashboardXIntegration.connectedAtMs
      ) {
        push({
          id:
            "x:integration:connected",
          atMs:
            dashboardXIntegration.connectedAtMs,
          status:
            "200",
          method:
            "POST",
          pathname:
            "/x/integration/connect",
          message:
            `X account connected${dashboardXIntegration.username ? ` | @${dashboardXIntegration.username}` : ""}`,
        });
      }

      if (
        dashboardXIntegration.disconnectedAtMs
      ) {
        push({
          id:
            "x:integration:disconnected",
          atMs:
            dashboardXIntegration.disconnectedAtMs,
          status:
            "200",
          method:
            "POST",
          pathname:
            "/x/integration/disconnect",
          message:
            "X account disconnected",
        });
      }

      const campaignById =
        new Map(
          dashboardCampaigns.map(
            (campaign) => [
              campaign.id,
              campaign,
            ] as const,
          ),
        );

      Object.values(
        dashboardCampaignAudienceByCampaign,
      )
        .flat()
        .forEach(
          (lead) => {
            const campaign =
              dashboardCampaigns.find(
                (item) =>
                  item.id ===
                  lead.campaignId,
              );

            const platform =
              campaign?.sourcePlatform ||
              "reddit";

            if (lead.foundAtMs) {
              push({
                id:
                  `campaign-audience:found:${lead.campaignId}:${lead.id}`,
                atMs:
                  lead.foundAtMs,
                status:
                  "200",
                method:
                  "POST",
                pathname:
                  `/${platform}/lead-discovery`,
                message:
                  `Campaign prospect found${lead.username ? ` | ${lead.username}` : ""}`,
              });
            }

            if (lead.outreachSentAtMs) {
              push({
                id:
                  `campaign-audience:sent:${lead.campaignId}:${lead.id}`,
                atMs:
                  lead.outreachSentAtMs,
                status:
                  "200",
                method:
                  "POST",
                pathname:
                  `/${platform}/outreach`,
                message:
                  `${dashboardPlatformLabel(platform)} first-touch sent${lead.username ? ` | ${lead.username}` : ""}`,
              });
            }
          },
        );

      dashboardCampaigns.forEach(
        (campaign) => {
          if (campaign.createdAtMs) {
            push({
              id:
                `campaign:create:${campaign.id}`,
              atMs:
                campaign.createdAtMs,
              status:
                "201",
              method:
                "POST",
              pathname:
                "/campaigns/create",
              message:
                `${campaign.name} created | ${campaign.sourcePlatform || "acquisition"}`,
            });
          }

          if (
            campaign.updatedAtMs &&
            campaign.updatedAtMs >
              campaign.createdAtMs +
                1000 &&
            [
              "completed",
              "paused",
              "failed",
              "cancelled",
              "canceled",
            ].includes(
              campaign.status,
            )
          ) {
            push({
              id:
                `campaign:status:${campaign.id}:${campaign.status}`,
              atMs:
                campaign.updatedAtMs,
              status:
                dashboardLogStatusCode(
                  campaign.status,
                ),
              method:
                "POST",
              pathname:
                `/campaigns/${campaign.id}`,
              message:
                `${campaign.name} ${campaign.status}`,
            });
          }
        },
      );

      Object.values(
        dashboardCampaignOutreachByCampaign,
      )
        .flat()
        .forEach(
          (outreach) => {
            const campaign =
              campaignById.get(
                outreach.campaignId,
              );

            const platform =
              campaign?.sourcePlatform ||
              "outreach";

            const status =
              outreach.status ||
              "sent";

            push({
              id:
                `campaign:outreach:${outreach.campaignId}:${outreach.id}:${status}`,
              atMs:
                outreach.sentAtMs,
              status:
                dashboardLogStatusCode(
                  status,
                  Boolean(outreach.error),
                ),
              method:
                "POST",
              pathname:
                `/${platform}/outreach`,
              message:
                [
                  `${platform === "linkedin" ? "LinkedIn" : platform === "reddit" ? "Reddit" : platform === "x" || platform === "twitter" ? "X" : "Customer"} outreach ${status.replace(/_/g, " ")}`,
                  outreach.leadId
                    ? `lead ${outreach.leadId.slice(0, 12)}`
                    : "",
                  outreach.error
                    ? trimDashboardLogText(
                        outreach.error,
                        100,
                      )
                    : "",
                ]
                  .filter(Boolean)
                  .join(" | "),
            });
          },
        );

      Object.values(
        dashboardChatActivity,
      ).forEach(
        (chat) => {
          chat.messages
            .filter(
              (message) =>
                message.direction ===
                "incoming",
            )
            .forEach(
              (message) => {
                push({
                  id:
                    `reddit:chat:${chat.chatId}:${message.id}`,
                  atMs:
                    message.atMs,
                  status:
                    "200",
                  method:
                    "SYNC",
                  pathname:
                    "/reddit/inbox",
                  message:
                    `Reddit reply received | u/${chat.username}${message.text ? ` | ${trimDashboardLogText(message.text, 100)}` : ""}`,
                });
              },
            );
        },
      );

      dashboardLinkedInInboxMessages.forEach(
        (message) => {
          push({
            id:
              `linkedin:chat:${message.chatId}:${message.id}`,
            atMs:
              message.atMs,
            status:
              "200",
            method:
              "SYNC",
            pathname:
              "/linkedin/inbox",
            message:
              `${message.direction === "incoming" ? "LinkedIn reply received" : "LinkedIn message synced"} | ${message.participantName}${message.text ? ` | ${trimDashboardLogText(message.text, 100)}` : ""}`,
          });
        },
      );

      const addPostRows = (
        posts:
          DashboardPostOutreachPost[],
        forcedPlatform = "",
      ) => {
        posts.forEach(
          (post) => {
            const platform =
              forcedPlatform ||
              post.platform ||
              "reddit";

            const status =
              post.status ||
              "draft";

            const atMs =
              post.publishedAtMs ||
              (
                status ===
                  "scheduled"
                  ? post.scheduledForMs
                  : 0
              ) ||
              post.updatedAtMs;

            if (!atMs) return;

            push({
              id:
                `${platform}:post:${post.id}:${status}`,
              atMs,
              status:
                dashboardLogStatusCode(
                  status,
                ),
              method:
                "POST",
              pathname:
                `/${platform}/posts`,
              message:
                `${platform === "linkedin" ? "LinkedIn" : "Reddit"} post ${status.replace(/_/g, " ")}`,
            });
          },
        );
      };

      addPostRows(
        dashboardPostOutreachPosts,
        "reddit",
      );

      addPostRows(
        dashboardLinkedInPosts,
        "linkedin",
      );

      /*
       * A few backend paths can surface the same real-world event through both
       * a canonical audit record and a synced inbox/Lead mirror. Keep the
       * newest/highest-fidelity copy and suppress near-identical duplicates.
       */
      const deduped =
        new Map<
          string,
          DashboardLiveLogRow
        >();

      rows
        .sort(
          (first, second) =>
            second.atMs -
            first.atMs,
        )
        .forEach(
          (row) => {
            const roundedSecond =
              Math.floor(
                row.atMs / 1000,
              );

            const normalizedMessage =
              row.message
                .toLowerCase()
                .replace(
                  /[a-f0-9]{12,}/g,
                  "",
                )
                .replace(
                  /\s+/g,
                  " ",
                )
                .trim();

            const key = [
              roundedSecond,
              row.pathname,
              normalizedMessage,
            ].join("|");

            if (!deduped.has(key)) {
              deduped.set(
                key,
                row,
              );
            }
          },
        );

      return Array.from(
        deduped.values(),
      )
        .sort(
          (first, second) =>
            second.atMs -
            first.atMs,
        )
        .slice(0, 100);
    }, [
      dashboardBackendLogs,
      dashboardLeads,
      dashboardLinkedInLeads,
      dashboardXLeads,
      dashboardXDiscoveryRuns,
      dashboardXIntegration,
      dashboardCampaigns,
      dashboardCampaignAudienceByCampaign,
      dashboardCampaignOutreachByCampaign,
      dashboardChatActivity,
      dashboardLinkedInInboxMessages,
      dashboardPostOutreachPosts,
      dashboardLinkedInPosts,
    ]);

  const adminDashboardLogRows =
    useMemo<
      DashboardLiveLogRow[]
    >(() => {
      const rows =
        Object.values(
          adminGlobalLogSources,
        )
          .flat()
          .map(
            (row) => {
              const key =
                dashboardWorkspaceKey(
                  row.organisationId ||
                    "",
                  row.workspaceId ||
                    "",
                );

              return {
                ...row,
                customerBaseName:
                  adminWorkspaceNames[
                    key
                  ] ||
                  (
                    row.workspaceId
                      ? `Workspace ${row.workspaceId.slice(0, 8)}`
                      : "Unknown customer base"
                  ),
              };
            },
          )
          .filter(
            (row) =>
              row.atMs > 0,
          )
          .sort(
            (first, second) =>
              second.atMs -
              first.atMs,
          );

      /*
       * Several canonical structures intentionally shadow the same provider
       * event (for example a campaign send and the inbox sync). Dedupe only
       * near-identical rows from the SAME customer base.
       */
      const deduped =
        new Map<
          string,
          DashboardLiveLogRow
        >();

      rows.forEach(
        (row) => {
          const key = [
            row.organisationId ||
              "",
            row.workspaceId ||
              "",
            Math.floor(
              row.atMs /
                1000,
            ),
            row.pathname,
            row.message
              .toLowerCase()
              .replace(
                /\s+/g,
                " ",
              )
              .trim(),
          ].join("|");

          if (!deduped.has(key)) {
            deduped.set(
              key,
              row,
            );
          }
        },
      );

      return Array.from(
        deduped.values(),
      )
        .sort(
          (first, second) =>
            second.atMs -
            first.atMs,
        )
        .slice(
          0,
          250,
        );
    }, [
      adminGlobalLogSources,
      adminWorkspaceNames,
    ]);

  /*
   * Internal admin = ALL customer bases.
   * Normal customer/member = only the currently opened WorkSpace.
   */
  const visibleDashboardLogRows =
    useMemo<
      DashboardLiveLogRow[]
    >(() => {
      const currentWorkspaceRows =
        dashboardLogRows.map(
          (row) => ({
            ...row,
            organisationId,
            workspaceId,
            customerBaseName:
              companySpace.name ||
              (
                workspaceId
                  ? `Workspace ${workspaceId.slice(0, 8)}`
                  : "Customer base"
              ),
          }),
        );

      if (isInternalAdmin) {
        if (
          adminDashboardLogRows.length >
          0
        ) {
          return adminDashboardLogRows;
        }

        if (
          adminGlobalLogsError
        ) {
          return [
            {
              id:
                "admin-global-log-load-error",
              atMs:
                Date.now(),
              status:
                "500",
              method:
                "GET",
              pathname:
                "/admin/customer-logs",
              message:
                `Could not load all customer logs | ${trimDashboardLogText(adminGlobalLogsError, 180)}`,
              customerBaseName:
                "Bantico Admin",
              severity:
                "error",
            },
            ...currentWorkspaceRows,
          ];
        }

        return currentWorkspaceRows;
      }

      return currentWorkspaceRows;
    }, [
      isInternalAdmin,
      adminDashboardLogRows,
      adminGlobalLogsError,
      dashboardLogRows,
      organisationId,
      workspaceId,
      companySpace.name,
    ]);

  const adminProspectMetricEvents: SupabaseMetricEvent[] = [
    ...(periodCampaignLeads.length > 0 ? periodCampaignLeads : periodLeads).map(
      (lead) => ({ atMs: lead.foundAtMs }),
    ),
    ...workspaceLinkedInLeads
      .filter((lead) => inPeriod(lead.foundAtMs))
      .map((lead) => ({ atMs: lead.foundAtMs })),
  ].filter((event) => event.atMs > 0);

  const adminContactedMetricEvents: SupabaseMetricEvent[] = [
    ...periodContactedProspectEvents,
    ...workspaceLinkedInLeads
      .map((lead) => ({
        atMs: lead.messageSentAtMs || lead.requestSentAtMs,
      }))
      .filter((event) => inPeriod(event.atMs)),
  ].filter((event) => event.atMs > 0);

  const adminReplyMetricEvents: SupabaseMetricEvent[] = actualPeriodReplyEvents;

  const adminInterestedMetricEvents: SupabaseMetricEvent[] = [
    ...periodReplies
      .filter(
        (reply) => reply.status === "Interested" || reply.status === "Meeting",
      )
      .map((reply) => ({ atMs: reply.atMs })),
    ...periodLinkedInCampaignReplies
      .filter(({ lead }) => lead.interested)
      .map(({ message, lead }) => ({
        atMs: message.atMs || lead.replyAtMs || lead.foundAtMs,
      })),
  ].filter((event) => event.atMs > 0);

  const adminCampaignMetricEvents: SupabaseMetricEvent[] = dashboardCampaigns
    .map((campaign) => ({
      atMs:
        campaign.startedAtMs ||
        campaign.createdAtMs ||
        campaign.updatedAtMs ||
        campaign.lastOutreachAtMs,
    }))
    .filter((event) => event.atMs > 0);

  const latestLinkedInOutreachReplyByLead = new Map<
    string,
    {
      message: DashboardLinkedInInboxMessage;
      lead: DashboardLinkedInLead;
    }
  >();

  dashboardLinkedInInboxMessages
    .filter((message) => message.direction === "incoming")
    .forEach((message) => {
      const lead = findLinkedInOutreachLeadForMessage(message);
      if (!lead) return;

      const current = latestLinkedInOutreachReplyByLead.get(lead.id);
      if (!current || message.atMs > current.message.atMs) {
        latestLinkedInOutreachReplyByLead.set(lead.id, { message, lead });
      }
    });

  const adminLatestConversations = [
    ...dashboardReplies.map((reply) => ({
      id: `reddit:${reply.id}`,
      name: `u/${reply.username}`,
      avatarUrl: reply.avatarUrl,
      signal: trimDashboardLogText(reply.copy, 90),
      stage: reply.status,
      atMs: reply.atMs,
      platform: "Reddit",
    })),
    ...Array.from(latestLinkedInOutreachReplyByLead.values()).map(
      ({ message, lead }) => ({
        id: `linkedin:${lead.id}:${message.id}`,
        name: lead.name || message.participantName || "LinkedIn prospect",
        avatarUrl: lead.avatarUrl || message.avatarUrl || null,
        signal: trimDashboardLogText(message.text, 90),
        stage: /interested|qualified|positive|meeting|booked/.test(
          lead.outreachStatus,
        )
          ? lead.meeting
            ? "Meeting"
            : "Interested"
          : "Replied",
        atMs: message.atMs,
        platform: "LinkedIn",
      }),
    ),
  ]
    .sort((first, second) => second.atMs - first.atMs)
    .slice(0, 6);

  /* Admins and customers see the same dashboard (status, progress, replies).
     Set SHOW_FULL_ADMIN_DASHBOARD to true to bring back the old admin view. */
  if (!showAdminTools || !SHOW_FULL_ADMIN_DASHBOARD) {
    return (
      <>
        <CustomerRepliesView
          organisationId={typeof activeOrganisationId === "string" ? activeOrganisationId : ""}
          workspaceId={typeof activeWorkspaceId === "string" ? activeWorkspaceId : ""}
        />
      </>
    );
  }

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: visitorsCss }} />

      <div className="v-page">
        <main className="bantico-db">
          <div className="bantico-db-shell bantico-db-hero">
            <div className="bantico-db-hero-grid">
              <section className="bantico-db-project">
                <div>
                  <h1 className="bantico-db-title">
                    {(companySpace.name || "Bantico")}&apos;s customer acquisition
                  </h1>

                  <div className="bantico-db-url-row">
                    <span className="bantico-db-url">
                      {companyWebsiteLabel || "Customer acquisition workspace"}
                    </span>
                    {companySpace.websiteUrl ? (
                      <button
                        type="button"
                        className="bantico-db-tiny-button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(companySpace.websiteUrl);
                        }}
                      >
                        Copy
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m6 9 6 6 6-6" />
                        </svg>
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="bantico-db-summary">
                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <div className="bantico-db-dot-grid">
                        {Array.from({ length: 6 }).map((_, index) => <span key={index} />)}
                      </div>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Status</div>
                      <div className="bantico-db-summary-value">{engineStatus}</div>
                    </div>
                  </div>

                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" />
                      </svg>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Campaigns</div>
                      <div className="bantico-db-summary-value">{runningCampaignCount.toLocaleString()}</div>
                    </div>
                  </div>

                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M7 17 17 7" /><path d="M7 7h10v10" />
                      </svg>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Channels</div>
                      <div className="bantico-db-summary-value muted">{channelsDisplay}</div>
                    </div>
                  </div>

                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="5" y="4" width="14" height="16" rx="2" /><path d="M9 8h6M9 12h6M9 16h4" />
                      </svg>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Prospects found</div>
                      <div className="bantico-db-summary-value">{dashboardStats.leadsFound.toLocaleString()}</div>
                    </div>
                  </div>

                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M4 5h16v11H8l-4 4V5Z" /><path d="M8 9h8M8 12h5" />
                      </svg>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Replies</div>
                      <div className="bantico-db-summary-value">{dashboardStats.replies.toLocaleString()}</div>
                    </div>
                  </div>

                  <div className="bantico-db-summary-item">
                    <div className="bantico-db-summary-icon" aria-hidden="true">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" />
                      </svg>
                    </div>
                    <div className="bantico-db-summary-copy">
                      <div className="bantico-db-summary-label">Interested</div>
                      <div className="bantico-db-summary-value">{dashboardStats.interested.toLocaleString()}</div>
                    </div>
                  </div>
                </div>
              </section>

              <section
                className="bantico-db-logs"
                aria-label="Customer activity logs"
              >
                <div className="bantico-db-log-scroll">
                  <table className="bantico-db-log-table">
                    <thead>
                      <tr>
                        <th className="bantico-db-log-level-column" aria-label="Level" />
                        <th className="bantico-db-log-customer-column">Customer base</th>
                        <th className="bantico-db-log-date-column">Date</th>
                        <th className="bantico-db-log-type-column" aria-label="Log type" />
                        <th className="bantico-db-log-status-column">Status</th>
                        <th className="bantico-db-log-method-column">Method</th>
                        <th className="bantico-db-log-path-column">Pathname</th>
                        <th className="bantico-db-log-message-column">Event message</th>
                      </tr>
                    </thead>

                    <tbody>
                      {visibleDashboardLogRows.length ? (
                        visibleDashboardLogRows.map((log, index) => {
                          const severity =
                            dashboardLogSeverity(
                              log,
                            );

                          return (
                          <tr
                            key={`${log.id}-${index}`}
                            className={`bantico-db-log-row bantico-db-log-row--${severity}`}
                          >
                            <td className="bantico-db-log-level-cell">
                              <div className="bantico-db-log-level-control">
                                <span className="bantico-db-log-dot" />
                                <span className="bantico-db-log-checkbox" aria-hidden="true" />
                              </div>
                            </td>

                            <td
                              className="bantico-db-log-customer-cell"
                              title={log.customerBaseName || "Unknown customer base"}
                            >
                              <span className="bantico-db-log-customer-name">
                                {log.customerBaseName || "Unknown customer base"}
                              </span>
                            </td>

                            <td className="bantico-db-log-date-cell">
                              <span className="bantico-db-log-date">
                                {formatDashboardLogDate(log.atMs)}
                              </span>
                            </td>

                            <td className="bantico-db-log-type-cell">
                              <span
                                className="bantico-db-log-type-icon"
                                role="img"
                                aria-label="backend activity"
                              >
                                <svg
                                  xmlns="http://www.w3.org/2000/svg"
                                  width="14"
                                  height="14"
                                  viewBox="0 0 24 24"
                                  fill="none"
                                  stroke="currentColor"
                                  strokeWidth="1.5"
                                  strokeLinecap="round"
                                  strokeLinejoin="round"
                                  aria-hidden="true"
                                >
                                  <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z" />
                                  <path d="m3.3 7 8.7 5 8.7-5" />
                                  <path d="M12 22V12" />
                                </svg>
                              </span>
                            </td>

                            <td className="bantico-db-log-status-cell">
                              <span className={`bantico-db-log-status bantico-db-log-status--${severity}`}>
                                {log.status}
                              </span>
                            </td>

                            <td className="bantico-db-log-method-cell">
                              {log.method}
                            </td>

                            <td
                              className="bantico-db-log-path-cell"
                              title={log.pathname}
                            >
                              {log.pathname}
                            </td>

                            <td
                              className="bantico-db-log-message-cell"
                              title={log.message}
                            >
                              {log.message}
                            </td>
                          </tr>
                          );
                        })
                      ) : (
                        <tr className="bantico-db-log-empty-row">
                          <td colSpan={8}>
                            {isInternalAdmin && adminGlobalLogsLoading
                              ? "Loading customer activity…"
                              : "No customer activity yet."}
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>

          <div className="bantico-db-shell bantico-db-lower">
            <section className="sb-admin-dashboard-section">
              <div className="sb-admin-overview-head">
                <div className="sb-admin-overview-stats">
                  <span className="sb-admin-overview-stat">
                    <strong>{dashboardStats.prospectsContacted.toLocaleString()}</strong>
                    <span>Outreach activity</span>
                  </span>
                  <span className="sb-admin-overview-stat">
                    <strong>{dashboardStats.replyRate.toFixed(1)}%</strong>
                    <span>Reply rate</span>
                  </span>
                </div>

                <select
                  className="sb-admin-period-control"
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  aria-label="Dashboard period"
                >
                  {periodGroups.flat().map((periodOption) => (
                    <option key={periodOption} value={periodOption}>
                      {periodOption}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sb-metric-strip">
                <SupabaseMetricCard
                  label="Prospects"
                  value={dashboardStats.leadsFound.toLocaleString()}
                  events={adminProspectMetricEvents}
                  range={dashboardPeriodRange}
                  meta={`qualified ${dashboardStats.leadsFound.toLocaleString()}`}
                  tooltipLabel="prospects"
                />

                <SupabaseMetricCard
                  label="Contacted"
                  value={dashboardStats.prospectsContacted.toLocaleString()}
                  events={adminContactedMetricEvents}
                  range={dashboardPeriodRange}
                  meta={`sent ${dashboardStats.prospectsContacted.toLocaleString()}`}
                  tooltipLabel="contacted"
                />

                <SupabaseMetricCard
                  label="Replies"
                  value={dashboardStats.replies.toLocaleString()}
                  events={adminReplyMetricEvents}
                  range={dashboardPeriodRange}
                  meta={`reply rate ${dashboardStats.replyRate.toFixed(1)}%`}
                  tooltipLabel="replies"
                />

                <SupabaseMetricCard
                  label="Interested"
                  value={dashboardStats.interested.toLocaleString()}
                  events={adminInterestedMetricEvents}
                  range={dashboardPeriodRange}
                  meta={`positive ${dashboardStats.interested.toLocaleString()}`}
                  tooltipLabel="interested"
                />

                <SupabaseMetricCard
                  label="Campaigns"
                  value={dashboardCampaigns.length.toLocaleString()}
                  events={adminCampaignMetricEvents}
                  range={dashboardPeriodRange}
                  meta={`running ${runningCampaignCount.toLocaleString()}`}
                  tooltipLabel="campaigns"
                />
              </div>

              <div className="sb-admin-response-grid">
                <section className="sb-admin-panel">
                  <div className="sb-admin-panel-head">
                    <span className="sb-admin-panel-title">Latest replies</span>
                    <Link href="/connections" className="sb-admin-light-button">
                      View all
                    </Link>
                  </div>

                  <div className="sb-admin-conversation-head">
                    <span>Prospect</span>
                    <span>Reply</span>
                    <span>Stage</span>
                  </div>

                  {adminLatestConversations.length > 0 ? (
                    adminLatestConversations.map((conversation) => {
                      const normalizedStage = String(
                        conversation.stage || "Replied",
                      ).toLowerCase();
                      const stageClass = normalizedStage.includes("meeting")
                        ? "meeting"
                        : normalizedStage.includes("interest")
                          ? "interested"
                          : "replied";

                      return (
                        <div
                          className="sb-admin-conversation-row"
                          key={conversation.id}
                        >
                          <div className="sb-admin-conversation-person">
                            {conversation.avatarUrl ? (
                              <img
                                className="sb-admin-avatar"
                                src={conversation.avatarUrl}
                                alt=""
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : (
                              <span
                                className="sb-admin-avatar sb-admin-avatar-fallback"
                                aria-hidden="true"
                              >
                                {conversation.name
                                  .replace(/^u\//i, "")
                                  .trim()
                                  .charAt(0)
                                  .toUpperCase() || "?"}
                              </span>
                            )}
                            <span className="sb-admin-conversation-name">
                              {conversation.name}
                            </span>
                          </div>

                          <span
                            className="sb-admin-conversation-signal"
                            title={conversation.signal}
                          >
                            {conversation.signal}
                          </span>

                          <span className={`sb-admin-stage ${stageClass}`}>
                            {String(conversation.stage || "Replied")}
                          </span>
                        </div>
                      );
                    })
                  ) : (
                    <div className="sb-admin-empty-row">
                      No Bantico-attributed replies for this customer base yet.
                    </div>
                  )}
                </section>

                <aside className="sb-admin-panel">
                  <div className="sb-admin-panel-head">
                    <span className="sb-admin-panel-title">
                      {pendingApprovalCount > 0 || dashboardStats.interested > 0
                        ? "Bantico needs your attention"
                        : "No issues found"}
                    </span>
                    <Link
                      href={pendingApprovalCount > 0 ? "/campaigns" : "/inbox"}
                      className="sb-admin-light-button"
                    >
                      Ask Bantico
                    </Link>
                  </div>

                  <div className="sb-admin-health">
                    <div className="sb-admin-health-list">
                      <div className="sb-admin-health-row">
                        <span className="sb-admin-health-check">✓</span>
                        <span>
                          {dashboardStats.leadsFound.toLocaleString()} prospects found in this period
                        </span>
                      </div>
                      <div className="sb-admin-health-row">
                        <span className="sb-admin-health-check">✓</span>
                        <span>
                          {dashboardStats.prospectsContacted.toLocaleString()} prospects contacted
                        </span>
                      </div>
                      <div className="sb-admin-health-row">
                        <span className="sb-admin-health-check">✓</span>
                        <span>
                          {dashboardStats.replies.toLocaleString()} campaign {dashboardStats.replies === 1 ? "reply" : "replies"}
                        </span>
                      </div>
                      <div className="sb-admin-health-row">
                        <span
                          className={`sb-admin-health-check ${pendingApprovalCount > 0 ? "warn" : ""}`}
                        >
                          {pendingApprovalCount > 0 ? "!" : "✓"}
                        </span>
                        <span>
                          {pendingApprovalCount > 0
                            ? `${pendingApprovalCount} ${pendingApprovalCount === 1 ? "campaign needs" : "campaigns need"} message approval`
                            : "No message approvals waiting"}
                        </span>
                      </div>
                    </div>
                  </div>
                </aside>
              </div>
            </section>

            <section className="bantico-db-section">
              <div className="bantico-db-section-head">
                <div className="bantico-db-section-title">Reports</div>
                <Link href="/campaigns" className="bantico-db-tiny-button">+ &nbsp;Add block</Link>
              </div>
              <div className="bantico-db-reports">
                <h4>Build a customer acquisition report</h4>
                <p>Keep track of the metrics that matter most to your campaigns.</p>
                <Link href="/campaigns" className="bantico-db-tiny-button">View campaigns&nbsp;&nbsp;+</Link>
              </div>
            </section>
          </div>
        </main>
      </div>

   
    </>

  );
};