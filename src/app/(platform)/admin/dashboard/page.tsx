"use client";


import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Building2, CheckCircle2, Copy, Globe2, Play, Square } from "lucide-react";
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
import LeadListReviewStatusBanner from "../LeadListReviewStatusBanner";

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
    throw new Error(
      payload.error?.message ||
        `Reddit sync failed with status ${response.status}.`,
    );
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
  background: var(--purple-a1);
  color: var(--purple-4);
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
        ? "Nothing needs your attention right now. Bantico is handling the campaign."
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

function crText(data: Record<string, unknown>) {
  return String(data.message || data.text || data.body || data.content || "").trim();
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
  { key: "leadsFound", title: "Leads found" },
  { key: "qualityControl", title: "Quality control" },
  { key: "approval", title: "Your approval" },
  { key: "outreach", title: "Outreach" },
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

const DP_HERO: Record<string, { title: string; text: string; action?: string }> = {
  leadsFound: {
    title: "Finding your leads",
    text: "We're searching for people who match your target customer.",
  },
  qualityControl: {
    title: "Checking your leads",
    text: "Every lead and message is checked before anything goes out.",
  },
  approval: {
    title: "Waiting for your approval",
    text: "Your leads are found and checked. One okay from you and outreach starts.",
    action: "Review leads",
  },
  outreach: {
    title: "Outreach is on its way",
    text: "We're reaching out to your leads on LinkedIn, a few people every day.",
    action: "View leads",
  },
};

function DpIcon({ name }: { name: "people" | "send" | "check" | "chat" | "star" | "pin" | "help" | "list" }) {
  const p = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  switch (name) {
    case "people":
      return <svg {...p}><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20a6.5 6.5 0 0 1 13 0" /><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6 6 0 0 1 3.5 6" /></svg>;
    case "send":
      return <svg {...p}><path d="M21 3 10 14" /><path d="m21 3-7 18-4-7-7-4Z" /></svg>;
    case "check":
      return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="m8 12.5 3 3 5-6" /></svg>;
    case "chat":
      return <svg {...p}><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12Z" /></svg>;
    case "star":
      return <svg {...p}><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9Z" /></svg>;
    case "pin":
      return <svg {...p}><path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" /><circle cx="12" cy="9.5" r="2.5" /></svg>;
    case "help":
      return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14" /><path d="M12 17.5h.01" /></svg>;
    case "list":
      return <svg {...p}><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>;
  }
}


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

function DashboardProgress({
  organisationId,
  workspaceId,
  conversationReplyCount,
  conversationInterestedCount,
}: {
  organisationId: string;
  workspaceId: string;
  conversationReplyCount: number | null;
  conversationInterestedCount: number | null;
}) {
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const leadsHref = isAdmin ? "/admin/view-leads" : "/view-leads";
  const activityHref = isAdmin ? "/admin/activity" : "/activity";

  const [workspace, setWorkspace] = useState<DpRecord | null>(null);
  const [leads, setLeads] = useState<DpRecord[] | null>(null);
  const queueMetrics = useLinkedInRequestQueueMetrics(organisationId, workspaceId);
  // Approval of each new batch of 30-50 people (LeadApprovalBatches.js).
  const [approvalRemoved, setApprovalRemoved] = useState<Set<string>>(() => new Set());
  const [approvalBusy, setApprovalBusy] = useState(false);
  const [approvalNotice, setApprovalNotice] = useState("");
  const [approvalError, setApprovalError] = useState("");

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

  // New list: start with nobody removed.
  useEffect(() => {
    setApprovalRemoved(new Set());
    setApprovalError("");
  }, [approvalBatchId]);

  // Coming from the approval email (?approval=...): scroll to the list.
  useEffect(() => {
    if (!approvalLeads.length || typeof window === "undefined") return;
    if (!new URLSearchParams(window.location.search).get("approval")) return;
    document.getElementById("dp-approval")?.scrollIntoView({ behavior: "smooth", block: "start" });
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

  const view = useMemo(() => {
    const ws = workspace || {};
    const all = leads || [];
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
    // excludedFromOutreach is only an outreach hold (e.g. waiting for manual
    // approval), so those people are still in the list.
    const isRemoved = (l: DpRecord) => l.excluded === true || status(l) === "excluded";
    const inList = all.filter((l) => !isRemoved(l));
    // Anyone we actually contacted counts, even if removed from the list later.
    const sent = all.filter((l) => {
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
    const replied = sent.filter((l) => DP_REPLIED.test(status(l)) || dpMillis(l.lastIncomingMessageAt) > 0);
    // A lead may be marked interested in a conversation even if its lead record
    // has no sent timestamp yet. Do not require a stale send-status flag.
    const interested = all.filter((l) => DP_INTERESTED.test(status(l)));
    const peopleReplied = conversationReplyCount === null ? replied.length : conversationReplyCount;
    const peopleInterested = Math.max(interested.length, conversationInterestedCount ?? 0);
    const platformValues = all.map((l) => dpText(l.platform || l.sourcePlatform || l.source).toLowerCase());
    const hasReddit = platformValues.some((p) => p.includes("reddit"));
    const hasLinkedIn = platformValues.some((p) => p.includes("linkedin"));
    const channel = hasReddit && hasLinkedIn ? "Reddit and LinkedIn" : hasReddit ? "Reddit" : hasLinkedIn ? "LinkedIn" : "your connected channels";
    const redditOnly = hasReddit && !hasLinkedIn;

    const stagesDone = (ws.researchStages && typeof ws.researchStages === "object"
      ? ws.researchStages
      : {}) as DpRecord;
    const firstOpen = DP_STAGES.findIndex((s) => !dpMillis(stagesDone[s.key]));
    const currentIndex = firstOpen === -1 ? DP_STAGES.length - 1 : firstOpen;
    const lastFoundAt = inList.reduce((max, l) => Math.max(max, foundAt(l)), 0);
    // Queue sentCount records actual successful invitations, including leads later removed.
    // Lead documents are still used for accepted/replied/interested and named lead rows.
    const actualRequestCount = Math.max(sent.length, queueMetrics?.sentCount ?? 0);
    const lastSentAt = Math.max(
      sent.reduce((max, l) => Math.max(max, sentAt(l)), 0),
      queueMetrics?.lastSuccessfulSentAtMs ?? 0,
    );

    const stageText: Record<string, string> = {
      // "Leads found" is historical, including leads later excluded from sending.
      leadsFound: all.length ? `${all.length} people found` : "Searching",
      qualityControl: "Leads and message checked",
      approval: dpMillis(stagesDone.approval) ? "Approved" : "Waiting for your okay",
      outreach: actualRequestCount ? `${actualRequestCount} contacted · ${peopleReplied} replied` : "Starts after approval",
    };

    const route = DP_STAGES.map((s, i) => {
      const doneAt = dpMillis(stagesDone[s.key]);
      const state = doneAt ? "done" : i === firstOpen ? "current" : "upcoming";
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
    const sizeMin = Number(profile.companySizeMin || 0);
    const sizeMax = Number(profile.companySizeMax || 0);
    const size = sizeMax ? `${sizeMin || 1}–${sizeMax} employees` : sizeMin ? `${sizeMin}+ employees` : "";

    const nextUp = [...inList]
      .filter((l) => !sent.includes(l) && dpText(l.approvalStatus) !== "pending")
      .sort((a, b) => foundAt(b) - foundAt(a))
      .slice(0, 3);

    return {
      key: DP_STAGES[currentIndex].key,
      progress: firstOpen === -1 ? 4 : currentIndex + 0.5,
      details: [
        { icon: "people" as const, text: `${all.length.toLocaleString("en-US")} leads found` },
        { icon: "send" as const, text: `${actualRequestCount} ${redditOnly ? "messages sent" : hasLinkedIn && !hasReddit ? "requests sent" : "outreach sent"}` },
        ...(hasLinkedIn ? [{ icon: "check" as const, text: `${accepted.length} accepted` }] : []),
        { icon: "chat" as const, text: `${peopleReplied} ${peopleReplied === 1 ? "person replied" : "people replied"}` },
        { icon: "star" as const, text: `${peopleInterested} interested` },
      ],
      channel,
      redditOnly,
      hasLinkedIn,
      hasReddit,
      targeting: [who, places.join(", "), size].filter(Boolean).join(" · "),
      route,
      nextUp,
      waiting: Math.max(0, inList.length - sent.filter((l) => inList.includes(l)).length),
      missingLeadRecords: Math.max(0, (queueMetrics?.sentCount ?? 0) - sent.length),
    };
  }, [workspace, leads, queueMetrics, conversationReplyCount, conversationInterestedCount]);

  if (!workspace || !leads) return null;

  const hero = DP_HERO[view.key];
  const stagePill = {
    done: { label: "Completed", cls: "done" },
    current: { label: "In progress", cls: "current" },
    upcoming: { label: "Up next", cls: "upcoming" },
  } as const;

  return (
    <div className="dp" aria-label="Your outreach">
      <style dangerouslySetInnerHTML={{ __html: dpCss }} />

      {/* Live status */}
      <div className="dp-top">
        <span className="dp-pill-live"><span className="dp-live-dot" />Live</span>
        <h1 className="dp-h1">{hero.title}</h1>
        <p className="dp-lead">{view.key === "outreach" ? `We're reaching out to your leads through ${view.channel} at the configured pace.` : hero.text}</p>
        <div className="dp-bar" aria-hidden="true">
          {DP_STAGES.map((s, i) => (
            <span
              key={s.key}
              className={`dp-bar-seg ${i + 1 <= view.progress ? "full" : i < view.progress ? "half" : ""}`}
            />
          ))}
        </div>
        {view.targeting ? (
          <p className="dp-team">
            <span className="dp-team-name">Bantico team</span> is reaching {view.targeting}
          </p>
        ) : null}
      </div>

      {/* Next step banner (same as Activity) */}
      <div className="dp-banner">
        <div className="dp-banner-left">
          <span className="dp-banner-icon">i</span>
          <div>
            <p className="dp-banner-title">Next step</p>
            <p className="dp-banner-text">
              {approvalLeads.length
                ? `${approvalLeads.length} new people are waiting for your okay. Check the list below and approve.`
                : view.key === "approval"
                ? "Approve the first message we emailed you, and outreach starts right away."
                : view.key === "outreach"
                  ? view.redditOnly
                    ? "Reddit messages are going out at the configured pace. Replies show up below."
                    : view.hasLinkedIn && !view.hasReddit
                      ? "LinkedIn connection requests are going out at the configured pace. Replies show up below."
                      : "Outreach is going out at the configured pace. Replies show up below."
                  : "Nothing to do for you right now. We'll let you know when it's time to review."}
            </p>
          </div>
        </div>
        <Link href={leadsHref} className="dp-banner-btn">{hero.action || "View leads"}</Link>
      </div>

      {/* New people waiting for the customer's approval */}
      {approvalLeads.length ? (
        <div className="dp-group" id="dp-approval">
          <div className="dp-group-head">
            <h2 className="dp-h2">
              New people to approve <span className="dp-h2-count">{approvalLeads.length - approvalRemoved.size}</span>
            </h2>
          </div>
          <p style={{ fontSize: 14, color: "#6b6b6b", margin: "0 0 8px" }}>
            Remove anyone we shouldn&apos;t contact, like an existing client, a competitor or a friend. Then approve, and outreach starts.
          </p>
          <div className="dp-list">
            {approvalLeads.map((l) => {
              const id = String(l.id);
              const removed = approvalRemoved.has(id);
              const name = dpText(l.displayName) || [dpText(l.firstName), dpText(l.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
              const avatar = dpText(l.avatarUrl) || dpText(l.profilePictureUrl) || dpText(l.publicPictureUrl);
              const role = [dpText(l.jobTitle) || dpText(l.headline), dpText(l.companyName)].filter(Boolean).join(" · ");
              const profileUrl = dpText(l.linkedinProfileUrl) || dpText(l.profileUrl) || dpText(l.linkedinUrl);
              return (
                <div className="dp-person" key={id} style={removed ? { opacity: 0.4 } : undefined}>
                  {avatar ? (
                    <img className="dp-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="dp-avatar dp-avatar-empty">{name.charAt(0)}</span>
                  )}
                  <span className="dp-person-body">
                    <span className="dp-person-name" style={removed ? { textDecoration: "line-through" } : undefined}>
                      {profileUrl ? (
                        <a href={profileUrl} target="_blank" rel="noopener noreferrer" style={{ color: "inherit" }}>{name}</a>
                      ) : name}
                    </span>
                    <span className="dp-person-role">{role}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => toggleApprovalRemoved(id)}
                    disabled={approvalBusy}
                    style={{ flexShrink: 0, padding: "6px 12px", borderRadius: 999, border: "1px solid #e0e0e0", background: "#fff", fontSize: 13, cursor: "pointer" }}
                  >
                    {removed ? "Undo" : "Remove"}
                  </button>
                </div>
              );
            })}
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 16, flexWrap: "wrap" }}>
            <button
              type="button"
              className="dp-banner-btn"
              onClick={() => void approveBatch()}
              disabled={approvalBusy || approvalRemoved.size >= approvalLeads.length}
              style={{ background: "#18181B", color: "#fff", border: 0, cursor: "pointer" }}
            >
              {approvalBusy ? "Approving…" : `Approve ${approvalLeads.length - approvalRemoved.size} people`}
            </button>
            {approvalRemoved.size ? (
              <span style={{ fontSize: 13, color: "#6b6b6b" }}>{approvalRemoved.size} removed, they won&apos;t be contacted.</span>
            ) : null}
          </div>
          {approvalError ? <p style={{ fontSize: 13, color: "#c84a4a", marginTop: 8 }}>{approvalError}</p> : null}
        </div>
      ) : approvalNotice ? (
        <p style={{ fontSize: 14, color: "#2f7a4b", margin: "0 0 24px" }}>{approvalNotice}</p>
      ) : null}

      {/* Numbers (same as Activity summary) */}
      <dl className={`dp-stats ${view.details.length === 4 ? "four" : ""}`}>
        {view.details.map((d) => {
          const [num, ...rest] = d.text.split(" ");
          const label = rest.join(" ");
          return (
            <div className="dp-stat" key={d.text}>
              <dt>{label.charAt(0).toUpperCase() + label.slice(1)}</dt>
              <dd>{num}</dd>
            </div>
          );
        })}
      </dl>

      {isAdmin && view.missingLeadRecords > 0 ? (
        <p style={{ fontSize: 12, color: "#6b6b6b", margin: "-24px 0 28px" }}>
          Sending log records {view.missingLeadRecords} more successful LinkedIn request{view.missingLeadRecords === 1 ? "" : "s"}
          {" "}than the available contacted-lead records. Check for an excluded, deleted, or missing lead.
        </p>
      ) : null}

      {/* Progress (same rows as Activity) */}
      <div className="dp-group">
        <div className="dp-group-head">
          <h2 className="dp-h2">Progress</h2>
          <Link href={activityHref} className="dp-link">View activity</Link>
        </div>
        <div className="dp-list">
          {view.route.map((s, i) => (
            <div className={`dp-item ${s.state}`} key={s.key}>
              <div className="dp-item-main">
                <div className="dp-item-meta">
                  <span className="dp-eyebrow">Step {i + 1}</span>
                  <span className={`dp-status ${stagePill[s.state as keyof typeof stagePill].cls}`}>
                    {stagePill[s.state as keyof typeof stagePill].label}
                  </span>
                </div>
                <h3 className="dp-item-title">{s.title}</h3>
                <p className="dp-item-text">{s.text}</p>
              </div>
              {s.atMs ? <span className="dp-item-time">Updated {dpWhen(s.atMs)}</span> : null}
            </div>
          ))}
        </div>
      </div>

      {/* Next in line */}
      {view.nextUp.length ? (
        <div className="dp-group">
          <div className="dp-group-head">
            <h2 className="dp-h2">Next in line <span className="dp-h2-count">{view.waiting}</span></h2>
            <Link href={leadsHref} className="dp-link">View all leads</Link>
          </div>
          <div className="dp-list">
            {view.nextUp.map((l) => {
              const name = dpText(l.displayName) || [dpText(l.firstName), dpText(l.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
              const avatar = dpText(l.avatarUrl) || dpText(l.profilePictureUrl) || dpText(l.publicPictureUrl);
              const role = dpText(l.jobTitle) || dpText(l.headline);
              const place = dpText(l.location).replace(/,\s*United States$/i, "");
              return (
                <Link href={leadsHref} className="dp-person" key={String(l.id)}>
                  {avatar ? (
                    <img className="dp-avatar" src={avatar} alt="" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="dp-avatar dp-avatar-empty">{name.charAt(0)}</span>
                  )}
                  <span className="dp-person-body">
                    <span className="dp-person-name">{name}</span>
                    <span className="dp-person-role">{role}</span>
                  </span>
                  <span className="dp-person-place">{place}</span>
                  <svg className="dp-chev" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
                </Link>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}

const dpCss = `
.dp{padding:40px 28px 12px;color:#111}
.dp-top{margin-bottom:28px}
.dp-pill-live{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;background:#ecf8f1;color:#087a4b;font-size:12px;font-weight:500}
.dp-live-dot{width:6px;height:6px;border-radius:999px;background:#12b76a}
.dp-h1{margin:12px 0 0;font-size:34px;line-height:40px;font-weight:600;letter-spacing:-.03em;color:#111}
.dp-lead{margin:8px 0 0;max-width:640px;font-size:15px;line-height:22px;color:#5f6368}
.dp-bar{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:22px;max-width:640px}
.dp-bar-seg{position:relative;height:4px;border-radius:999px;background:#e6e6e6;overflow:hidden}
.dp-bar-seg.full{background:#111}
.dp-bar-seg.half::after{content:"";position:absolute;inset:0;width:50%;background:#111;border-radius:999px}
.dp-team{margin:14px 0 0;font-size:14px;color:#6b6b6b}
.dp-team-name{color:#111;font-weight:600}
.dp-banner{display:flex;align-items:center;justify-content:space-between;gap:16px;margin-bottom:28px;padding:16px 20px;border-radius:14px;background:#eef3ff}
.dp-banner-left{display:flex;align-items:flex-start;gap:12px}
.dp-banner-icon{display:flex;align-items:center;justify-content:center;flex-shrink:0;width:28px;height:28px;margin-top:2px;border-radius:999px;background:#000;color:#fff;font-size:14px;font-weight:600}
.dp-banner-title{margin:0;font-size:14px;font-weight:600;color:#111}
.dp-banner-text{margin:2px 0 0;font-size:14px;color:#4d5561}
.dp-banner-btn{flex-shrink:0;padding:8px 16px;border-radius:999px;background:#dfe8fb;color:#111;font-size:14px;font-weight:600}
.dp-banner-btn:hover{background:#d3def5}
.dp-stats{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;margin:0 0 36px;padding:20px 8px;border-radius:14px;background:#f6f6f6}
.dp-stats.four{grid-template-columns:repeat(4,minmax(0,1fr))}
.dp-stat{padding:0 16px;border-left:1px solid #e2e2e2}
.dp-stat:first-child{border-left:0}
.dp-stat dt{font-size:14px;color:#606060}
.dp-stat dd{margin:4px 0 0;font-size:24px;line-height:30px;font-weight:600;letter-spacing:-.02em;color:#111}
.dp-group{margin-bottom:36px}
.dp-group-head{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:12px}
.dp-h2{margin:0;font-size:15px;font-weight:600;color:#111}
.dp-h2-count{margin-left:6px;font-weight:400;color:#9a9a9a}
.dp-link{font-size:14px;font-weight:500;color:#5f6368}
.dp-link:hover{color:#111}
.dp-list{border-top:1px solid #e6e6e6;border-bottom:1px solid #e6e6e6}
.dp-item{display:flex;align-items:flex-end;justify-content:space-between;gap:24px;padding:20px 0;border-top:1px solid #e6e6e6}
.dp-item:first-child{border-top:0}
.dp-item-main{min-width:0}
.dp-item-meta{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.dp-eyebrow{font-size:12px;font-weight:500;letter-spacing:.08em;text-transform:uppercase;color:#6c6c6c}
.dp-status{display:inline-flex;padding:4px 10px;border-radius:999px;font-size:12px;font-weight:500}
.dp-status.done{background:#ecf8f1;color:#087a4b}
.dp-status.current{background:#fff7e8;color:#8a5600}
.dp-status.upcoming{background:#f1f1f1;color:#5f5f5f}
.dp-item-title{margin:0;font-size:18px;line-height:24px;font-weight:600;letter-spacing:-.01em;color:#111}
.dp-item.upcoming .dp-item-title{color:#8a8a8a}
.dp-item-text{margin:4px 0 0;font-size:15px;line-height:22px;color:#333}
.dp-item.upcoming .dp-item-text{color:#9a9a9a}
.dp-item-time{flex-shrink:0;font-size:14px;color:#9a9a9a}
.dp-person{display:flex;align-items:center;gap:14px;padding:14px 0;border-top:1px solid #e6e6e6;color:#111}
.dp-person:first-child{border-top:0}
.dp-person:hover .dp-chev{color:#000;transform:translateX(2px)}
.dp-avatar{width:36px;height:36px;border-radius:999px;object-fit:cover;flex-shrink:0;background:#eee}
.dp-avatar-empty{display:flex;align-items:center;justify-content:center;color:#606060;font-size:14px;font-weight:600}
.dp-person-body{flex:1;min-width:0;display:flex;flex-direction:column}
.dp-person-name{font-size:15px;font-weight:600}
.dp-person-role{font-size:14px;color:#6b6b6b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dp-person-place{flex-shrink:0;font-size:14px;color:#9a9a9a}
.dp-chev{flex-shrink:0;color:#b8b8b8;transition:transform .15s,color .15s}
@media (max-width:800px){
  .dp-h1{font-size:28px;line-height:34px}
  .dp-stats,.dp-stats.four{grid-template-columns:repeat(2,minmax(0,1fr));row-gap:16px}
  .dp-stat:nth-child(odd){border-left:0}
  .dp-banner{flex-direction:column;align-items:flex-start}
  .dp-item{flex-direction:column;align-items:flex-start;gap:8px}
  .dp-person-place{display:none}
}
`;

function CustomerRepliesView({
  organisationId,
  workspaceId,
}: {
  organisationId: string;
  workspaceId: string;
}) {
  const pathname = usePathname() || "";
  const inboxBase = pathname.startsWith("/admin") ? "/admin/connections" : "/connections";
  const [filter, setFilter] = useState<"all" | "linkedin" | "reddit">("all");

  // Which platforms this customer base has connected. null = unknown
  // (still loading or the check failed): then the tab stays visible.
  const [connected, setConnected] = useState<{ linkedin: boolean | null; reddit: boolean | null }>({
    linkedin: null,
    reddit: null,
  });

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
  const [byPlatform, setByPlatform] = useState<Record<"linkedin" | "reddit", CustomerReply[]>>({
    linkedin: [],
    reddit: [],
  });
  const [loaded, setLoaded] = useState<Record<"linkedin" | "reddit", boolean>>({
    linkedin: false,
    reddit: false,
  });

  /*
   * People Bantico contacted, from the Leads collection: key -> first send time.
   * LinkedIn keys: "li:<providerId>" / "li:<publicIdentifier>"; Reddit: "rd:<username>".
   */
  const [contacted, setContacted] = useState<Map<string, number> | null>(null);

  useEffect(() => {
    if (!organisationId || !workspaceId) return;

    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snapshot) => {
        const map = new Map<string, number>();
        snapshot.docs.forEach((leadDoc) => {
          const data = leadDoc.data() as Record<string, unknown>;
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

          keys.forEach((key) => {
            const current = map.get(key);
            map.set(key, current ? Math.min(current, sentAt || current) : sentAt);
          });
        });
        setContacted(map);
      },
      () => setContacted(new Map()),
    );
  }, [organisationId, workspaceId]);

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
                  ...messages
                    .filter((m) => !m.incoming && crSentByBantico(m.raw))
                    .map((m) => m.atMs),
                  crMillis(data.automatedOpenerSentAt),
                  ...leadKeys.map((key) => contactedMap.get(key) ?? 0),
                ].filter((ms) => ms > 0);
                const touchedByUs =
                  touchTimes.length > 0 ||
                  messages.some((m) => !m.incoming && crSentByBantico(m.raw)) ||
                  String(data.source || "").toLowerCase().includes("campaign") ||
                  leadKeys.some((key) => contactedMap.has(key));
                if (!touchedByUs) return null;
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
                  /elisabeth/i.test(String(
                    m.raw.senderName || m.raw.sentByName || m.raw.agentName ||
                    m.raw.operatorName || m.raw.senderDisplayName || ""
                  ))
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
                  interested: /interested|positive|qualified|pricing|demo|meeting|booked/.test(intent) &&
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

  // One person may have several chats. Count/respond per distinct person, not per thread.
  const all = useMemo(() => {
    const recent = [...byPlatform.linkedin, ...byPlatform.reddit].sort((a, b) => b.atMs - a.atMs);
    const people = new Map<string, CustomerReply>();
    for (const reply of recent) {
      const key = `${reply.platform}:${reply.name.trim().toLowerCase() || reply.chatId}`;
      if (!people.has(key)) people.set(key, reply);
    }
    return [...people.values()];
  }, [byPlatform]);
  const visible = filter === "all" ? all : all.filter((row) => row.platform === filter);
  const loading = !loaded.linkedin || !loaded.reddit;
  const rowHref = (row: CustomerReply) =>
    `${inboxBase}?lead=${encodeURIComponent(row.chatId)}&channel=${row.platform}`;
  const renderAvatar = (row: CustomerReply) =>
    row.avatar ? (
      <img className="cr-avatar" src={row.avatar} alt="" referrerPolicy="no-referrer" />
    ) : (
      <span className="cr-avatar" style={{ background: crInitialColor(row.name) }} aria-hidden="true">
        {row.name.replace(/^u\//, "").charAt(0).toUpperCase()}
      </span>
    );

  return (
    <div className="cr-page">
      <style dangerouslySetInnerHTML={{ __html: CR_CSS }} />

      <div className="cr-wrap">
      {/* Live outreach status always on top, replies below. */}
      <DashboardProgress
        organisationId={organisationId}
        workspaceId={workspaceId}
        conversationReplyCount={loading ? null : all.length}
        conversationInterestedCount={loading ? null : all.filter((row) => row.interested).length}
      />

      <header className="cr-header">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z" />
          <path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1" />
        </svg>
        <h1 className="cr-title">Replies</h1>
      </header>

      <div className="cr-tabs" role="tablist">
        <button type="button" className={`cr-tab ${filter === "all" ? "active" : ""}`} onClick={() => setFilter("all")}>
          All <span className="cr-tab-count">{all.length}</span>
        </button>
        {/* A platform tab only shows when it's connected (or already has replies). */}
        {connected.linkedin !== false || byPlatform.linkedin.length > 0 ? (
          <button type="button" className={`cr-tab ${filter === "linkedin" ? "active" : ""}`} onClick={() => setFilter("linkedin")}>
            <img src={crLogo("linkedin.com")} alt="" /> LinkedIn <span className="cr-tab-count">{byPlatform.linkedin.length}</span>
          </button>
        ) : null}
        {connected.reddit !== false || byPlatform.reddit.length > 0 ? (
          <button type="button" className={`cr-tab ${filter === "reddit" ? "active" : ""}`} onClick={() => setFilter("reddit")}>
            <img src={crLogo("reddit.com")} alt="" /> Reddit <span className="cr-tab-count">{byPlatform.reddit.length}</span>
          </button>
        ) : null}
      </div>


      <section className="cr-section">
        <div className="cr-section-head">
          <span className="cr-section-title">Who answered</span>
          {!loading ? <span className="cr-section-count">{visible.length}</span> : null}
        </div>
        <p className="cr-section-sub">People who replied to messages we sent for you, newest first. Each person is counted once.</p>

        <div className="cr-rows">
          {loading && visible.length === 0 ? (
            [0, 1, 2, 3].map((i) => (
              <div className="cr-skel" key={i}>
                <span style={{ width: 24, height: 24, borderRadius: 6 }} />
                <span style={{ width: 140 }} />
                <span style={{ flex: 1, maxWidth: 420 }} />
              </div>
            ))
          ) : visible.length === 0 ? (
            <div className="cr-empty">
              <strong>No replies yet</strong>
              When someone answers one of our messages, they show up here.
            </div>
          ) : (
            visible.map((row) => (
              <Link
                key={row.id}
                className="cr-row"
                href={rowHref(row)}
              >
                <span className="cr-person">
                  {renderAvatar(row)}
                  <span className="cr-name">{row.name}</span>
                </span>

                <span className="cr-chip">
                  <img src={crLogo(row.platform === "linkedin" ? "linkedin.com" : "reddit.com")} alt="" />
                  {row.platform === "linkedin" ? "LinkedIn" : "Reddit"}
                </span>

                <span className="cr-text" title={row.text}>{row.text}</span>

                <span className={`cr-status ${row.interested ? "interested" : ""}`}>
                  <span className="cr-status-dot" aria-hidden="true" />
                  {row.interested ? "Interested" : "Replied"}
                </span>

                <CrHandledChip row={row} />

                <span className="cr-time">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
                  </svg>
                  {crAgo(row.atMs)}
                </span>
              </Link>
            ))
          )}
        </div>
      </section>
      </div>
    </div>
  );
}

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
        {showAdminTools ? (
          <div style={{ width: "100%", maxWidth: 1180, margin: "24px auto 0", padding: "0 24px" }}>
            <LeadListReviewStatusBanner
              organisationId={typeof activeOrganisationId === "string" ? activeOrganisationId : ""}
              workspaceId={typeof activeWorkspaceId === "string" ? activeWorkspaceId : ""}
            />
          </div>
        ) : null}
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
          <div style={{ width: "100%", maxWidth: 1180, margin: "24px auto 0", padding: "0 24px" }}>
            <LeadListReviewStatusBanner
              organisationId={typeof activeOrganisationId === "string" ? activeOrganisationId : ""}
              workspaceId={typeof activeWorkspaceId === "string" ? activeWorkspaceId : ""}
            />
          </div>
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
                        : "Bantico found no issues"}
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