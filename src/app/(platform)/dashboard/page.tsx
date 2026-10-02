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

import { auth, db } from "@/lib/firebaseClient";
import CreateCampaignModal from "./CreateCampaignModal";
import Charts from "./Charts";
import { useWorkspace } from "../WorkspaceContext";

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
  max-width: 1600px;
  margin: 0 auto;
  padding: 0 40px;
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
  .bantico-db-shell { padding-left: 24px; padding-right: 24px; }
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


/* ------------------------------------------------------------------
   Customer dashboard — Platform screenshot style
   ------------------------------------------------------------------ */

.bantico-customer-db {
  width: 100%;
  min-height: 100%;
  padding: 64px 30px 48px;
  background: transparent;
  color: #171717;
}

.bantico-platform-preview {
  width: 100%;
  margin: 0;
}

.bantico-platform-card {
  position: relative;
  width: 100%;
  background: transparent;
  border: 0;
  border-radius: 0;
  overflow: visible;
  box-shadow: none;
}

.bantico-platform-breadcrumbs {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 14px 18px;
  border-bottom: 1px solid #eceff1;
  font-size: 13px;
  color: #1f2937;
  background: #ffffff;
}

.bantico-platform-breadcrumb-brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-weight: 600;
  color: #111827;
}

.bantico-platform-brand-dot {
  width: 18px;
  height: 18px;
  border-radius: 999px;
  background: #111111;
  position: relative;
  flex: 0 0 auto;
}

.bantico-platform-brand-dot::after {
  content: "";
  position: absolute;
  inset: 4px;
  border-radius: 999px;
  background: #ffffff;
}

.bantico-platform-shell {
  display: grid;
  grid-template-columns: 46px minmax(0, 1fr);
  min-height: 560px;
}

.bantico-platform-sidebar {
  border-right: 1px solid #eceff1;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 12px 8px;
}

.bantico-platform-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  border: 1px solid transparent;
  color: #4b5563;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
}

.bantico-platform-icon.active {
  color: #111827;
  border-color: #e5e7eb;
  background: #fafafa;
}

.bantico-platform-content {
  width: 100%;
  padding: 0;
  background: transparent;
}

.bantico-platform-summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 18px;
  flex-wrap: wrap;
}

.bantico-platform-summary-stats {
  display: flex;
  align-items: baseline;
  gap: 18px;
  flex-wrap: wrap;
}

.bantico-platform-summary-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  color: #4b5563;
  font-size: 14px;
}

.bantico-platform-summary-item strong {
  color: #111827;
  font-size: 15px;
  font-weight: 700;
}

.bantico-platform-summary-controls {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}

.bantico-platform-status-pill,
.bantico-platform-period-pill {
  height: 34px;
  border-radius: 10px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  padding: 0 12px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  color: #111827;
}

.bantico-platform-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #65c18c;
}

.bantico-platform-period-select {
  border: 0;
  background: transparent;
  color: #111827;
  font-size: 13px;
  outline: none;
}

.bantico-platform-metrics {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}

.bantico-platform-metrics .bantico-supabase-card {
  min-width: 0;
  border-radius: 10px;
  border-color: #e5e7eb;
  box-shadow: none;
}

.bantico-platform-metrics .bantico-supabase-card-head {
  margin-bottom: 10px;
}

.bantico-platform-lower {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(280px, 0.9fr);
  gap: 10px;
}

.bantico-platform-panel {
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: #ffffff;
  min-height: 198px;
}

.bantico-platform-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 12px 14px;
  border-bottom: 1px solid #eceff1;
}

.bantico-platform-panel-title {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}

.bantico-platform-panel-link {
  font-size: 12px;
  color: #6b7280;
  text-decoration: none;
}

.bantico-platform-conversation-head,
.bantico-platform-conversation-row {
  display: grid;
  grid-template-columns: minmax(150px, 1fr) minmax(160px, 1.2fr) 140px;
  gap: 12px;
  align-items: center;
  padding: 10px 14px;
}

.bantico-platform-conversation-head {
  padding-top: 8px;
  padding-bottom: 8px;
  font-size: 10px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #9ca3af;
}

.bantico-platform-conversation-row {
  font-size: 14px;
  color: #111827;
  border-top: 1px solid #f2f4f7;
}

.bantico-platform-conversation-name {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.bantico-platform-avatar {
  width: 20px;
  height: 20px;
  border-radius: 999px;
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  object-fit: cover;
  overflow: hidden;
  border: 1px solid #eceff1;
  background: #f5f5f5;
}

.bantico-platform-avatar-fallback {
  color: #475467;
  font-size: 9px;
  font-weight: 700;
  line-height: 1;
}

.bantico-platform-avatar-fallback.reddit {
  background: #f4eaff;
}

.bantico-platform-avatar-fallback.linkedin {
  background: #eaf5ff;
}

.bantico-platform-name-text,
.bantico-platform-signal-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bantico-platform-stage {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  justify-self: start;
  width: auto;
  min-width: 0;
  min-height: 20px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid #e5e7eb;
  font-size: 11px;
  line-height: 18px;
  color: #4b5563;
  background: #ffffff;
}

.bantico-platform-stage.replied {
  justify-self: end;
  width: fit-content;
  margin-right: 2px;
  border-color: #d9dee7;
  background: #ffffff !important;
  background-color: #ffffff !important;
  box-shadow: none !important;
  color: #475467;
}

.bantico-platform-stage.booked,
.bantico-platform-stage.interested {
  border-color: #b7e2c8;
  background: #effaf3;
  color: #1f7a46;
}

.bantico-platform-stage.approval,
.bantico-platform-stage.pending {
  border-color: #f2ddb1;
  background: #fff8ea;
  color: #a16207;
}

.bantico-platform-stage.contacted,
.bantico-platform-stage.sent {
  border-color: #d8dee7;
  background: #f8fafc;
  color: #475467;
}

.bantico-platform-health {
  padding: 12px 14px 14px;
}

.bantico-platform-health-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 12px;
}

.bantico-platform-health-status {
  font-size: 13px;
  font-weight: 600;
  color: #111827;
}

.bantico-platform-health-button {
  height: 30px;
  border-radius: 9px;
  border: 1px solid #e5e7eb;
  background: #fafafa;
  padding: 0 10px;
  font-size: 12px;
  color: #111827;
}

.bantico-platform-health-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bantico-platform-health-row {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  color: #374151;
}

.bantico-platform-health-check {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 11px;
  border: 1px solid #d1d5db;
  background: #ffffff;
  color: #111827;
}

.bantico-platform-health-check.ok {
  background: #111827;
  color: #ffffff;
  border-color: #111827;
}

.bantico-platform-health-check.warn {
  border-color: #f2ddb1;
  background: #fff8ea;
  color: #a16207;
}

.bantico-platform-live-badge {
  margin-top: 12px;
  display: flex;
  justify-content: flex-end;
}

.bantico-platform-live-badge span {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 22px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  font-size: 10px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: #9ca3af;
}

.bantico-platform-footer {
  width: min(1080px, 100%);
  margin: 10px auto 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: #6b7280;
  font-size: 14px;
}

.bantico-platform-footer-card {
  min-width: 220px;
  min-height: 44px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 18px;
  border-radius: 10px;
  border: 1px solid #e5e7eb;
  background: #ffffff;
  color: #111827;
}

.bantico-platform-footer-link {
  color: #6b7280;
  text-decoration: none;
}

@media (max-width: 1100px) {
  .bantico-platform-metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .bantico-platform-lower {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 760px) {
  .bantico-customer-db {
    padding: 48px 16px 32px;
  }

  .bantico-platform-shell {
    grid-template-columns: 1fr;
  }

  .bantico-platform-sidebar {
    display: none;
  }

  .bantico-platform-content {
    padding: 16px;
  }

  .bantico-platform-metrics {
    grid-template-columns: 1fr;
  }

  .bantico-platform-conversation-head,
  .bantico-platform-conversation-row {
    grid-template-columns: 1fr;
  }

  .bantico-platform-footer {
    flex-direction: column;
    align-items: stretch;
  }

  .bantico-platform-footer-card {
    width: 100%;
  }
}


/* ==================================================================
   Supabase-light dashboard skin
   - white surfaces
   - thin neutral borders
   - no black-filled buttons
   - restrained green accent
   ================================================================== */

.bantico-customer-db {
  background: #ffffff !important;
}

.bantico-platform-content,
.bantico-platform-panel,
.bantico-platform-metrics .bantico-supabase-card {
  background: #ffffff !important;
}

.bantico-platform-metrics .bantico-supabase-card,
.bantico-platform-panel {
  border: 1px solid #e5e7eb !important;
  border-radius: 8px !important;
  box-shadow: none !important;
}

/* All dashboard controls: Supabase-like light treatment */
.bantico-platform-status-pill,
.bantico-platform-period-pill,
.bantico-platform-health-button,
.bantico-platform-stage,
.bantico-platform-period-select {
  background: #ffffff !important;
  color: #374151 !important;
  border-color: #dfe3e8 !important;
  box-shadow: none !important;
}

.bantico-platform-status-pill,
.bantico-platform-period-pill,
.bantico-platform-health-button {
  border: 1px solid #dfe3e8 !important;
  border-radius: 7px !important;
}

.bantico-platform-health-button {
  cursor: pointer;
}

.bantico-platform-health-button:hover,
.bantico-platform-period-pill:hover,
.bantico-platform-status-pill:hover {
  background: #f8faf9 !important;
  border-color: #d3d8de !important;
}

/* Replied stays compact, white and aligned to the right */
.bantico-platform-stage.replied {
  justify-self: end !important;
  width: fit-content !important;
  min-width: 0 !important;
  min-height: 20px !important;
  padding: 0 8px !important;
  margin-right: 0 !important;
  background: #ffffff !important;
  background-color: #ffffff !important;
  border: 1px solid #d9dee7 !important;
  color: #475467 !important;
  box-shadow: none !important;
}

/* Other status chips stay light too */
.bantico-platform-stage.booked,
.bantico-platform-stage.interested {
  background: #f3fbf7 !important;
  border-color: #bfe8d2 !important;
  color: #18794e !important;
}

.bantico-platform-stage.approval,
.bantico-platform-stage.pending {
  background: #fffaf0 !important;
  border-color: #ead7ad !important;
  color: #946200 !important;
}

.bantico-platform-stage.contacted,
.bantico-platform-stage.sent {
  background: #ffffff !important;
  border-color: #dfe3e8 !important;
  color: #667085 !important;
}

/* Remove black health/check blocks: use white + green accent */
.bantico-platform-health-check,
.bantico-platform-health-check.ok {
  background: #ffffff !important;
  border: 1px solid #dfe3e8 !important;
  color: #3ecf8e !important;
  box-shadow: none !important;
}

.bantico-platform-health-check.warn {
  background: #fffaf0 !important;
  border-color: #ead7ad !important;
  color: #946200 !important;
}

/* Supabase-ish green accents */
.bantico-platform-status-dot {
  background: #3ecf8e !important;
}

.bantico-platform-live-badge span {
  background: #ffffff !important;
  border: 1px solid #e5e7eb !important;
  color: #98a2b3 !important;
}

/* Keep table/card separators very light */
.bantico-platform-panel-head,
.bantico-platform-conversation-row {
  border-color: #eef0f2 !important;
}

.bantico-platform-panel-link {
  color: #667085 !important;
}

.bantico-platform-panel-link:hover {
  color: #344054 !important;
}

/* Neutral text hierarchy */
.bantico-platform-panel-title,
.bantico-platform-health-status {
  color: #111827 !important;
}

.bantico-platform-conversation-head {
  color: #98a2b3 !important;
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
          <a href="/dashboard"><Logo /></a>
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

export default function BanticoVisitorsFull() {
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

  // LinkedIn leads that live in the workspace Leads collection (discovery,
  // imports, connection requests from the Leads page). Leads that are also
  // in a LinkedIn campaign audience are already counted above.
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

  const periodLinkedInReplies = workspaceLinkedInLeads.filter((lead) =>
    inPeriod(lead.replyAtMs),
  ).length;

  const periodLinkedInInterested = workspaceLinkedInLeads.filter(
    (lead) => lead.interested && inPeriod(lead.replyAtMs || lead.foundAtMs),
  ).length;

  const totalProspectsContacted =
    periodProspectsContacted + periodLinkedInContacted;

  /*
   * Customer-facing LinkedIn conversations must belong to people Bantico
   * actually contacted. Connections -> Status uses WorkSpace/Leads as the
   * source of truth, so the dashboard must do the same.
   *
   * Do NOT require Campaigns/{id}/Leads here: LinkedIn outreach leads can
   * live directly in WorkSpace/Leads and still be genuine Bantico outreach.
   */
  const outreachedLinkedInLeads =
    dashboardLinkedInLeads.filter(
      (lead) =>
        lead.hasOutreachEvidence &&
        !lead.excluded,
    );

  const linkedInOutreachLeadById =
    new Map(
      outreachedLinkedInLeads.map(
        (lead) => [
          lead.id,
          lead,
        ],
      ),
    );

  const linkedInOutreachLeadByProviderId =
    new Map(
      outreachedLinkedInLeads
        .filter(
          (lead) =>
            Boolean(
              lead.linkedinProviderId,
            ),
        )
        .map(
          (lead) => [
            lead.linkedinProviderId,
            lead,
          ],
        ),
    );

  const linkedInOutreachLeadByPublicIdentifier =
    new Map(
      outreachedLinkedInLeads
        .filter(
          (lead) =>
            Boolean(
              lead.publicIdentifier,
            ),
        )
        .map(
          (lead) => [
            lead.publicIdentifier
              .trim()
              .toLowerCase(),
            lead,
          ],
        ),
    );

  const linkedInOutreachLeadByName =
    new Map(
      outreachedLinkedInLeads
        .filter(
          (lead) =>
            Boolean(
              lead.name,
            ),
        )
        .map(
          (lead) => [
            lead.name
              .trim()
              .toLowerCase(),
            lead,
          ],
        ),
    );

  const findLinkedInOutreachLeadForMessage = (
    message: DashboardLinkedInInboxMessage,
  ): DashboardLinkedInLead | null => {
    if (
      message.leadId &&
      linkedInOutreachLeadById.has(
        message.leadId,
      )
    ) {
      return (
        linkedInOutreachLeadById.get(
          message.leadId,
        ) ||
        null
      );
    }

    if (
      message.participantProviderId &&
      linkedInOutreachLeadByProviderId.has(
        message.participantProviderId,
      )
    ) {
      return (
        linkedInOutreachLeadByProviderId.get(
          message.participantProviderId,
        ) ||
        null
      );
    }

    const publicIdentifierKey =
      message.publicIdentifier
        .trim()
        .toLowerCase();

    if (
      publicIdentifierKey &&
      linkedInOutreachLeadByPublicIdentifier.has(
        publicIdentifierKey,
      )
    ) {
      return (
        linkedInOutreachLeadByPublicIdentifier.get(
          publicIdentifierKey,
        ) ||
        null
      );
    }

    /*
     * Older synced chat documents may not contain provider IDs yet.
     * Exact full-name matching is a compatibility fallback, using only
     * WorkSpace/Leads that already have Bantico outreach evidence.
     */
    const nameKey =
      message.participantName
        .trim()
        .toLowerCase();

    if (
      nameKey &&
      linkedInOutreachLeadByName.has(
        nameKey,
      )
    ) {
      return (
        linkedInOutreachLeadByName.get(
          nameKey,
        ) ||
        null
      );
    }

    return null;
  };

  const periodRedditCampaignReplies =
    periodReplies;

  const periodLinkedInInboxReplyByLead =
    new Map<
      string,
      {
        message: DashboardLinkedInInboxMessage;
        lead: DashboardLinkedInLead;
      }
    >();

  dashboardLinkedInInboxMessages
    .filter(
      (message) =>
        message.direction ===
          "incoming" &&
        inDashboardPeriod(
          message.atMs,
          dashboardPeriodRange,
        ),
    )
    .forEach((message) => {
      const lead =
        findLinkedInOutreachLeadForMessage(
          message,
        );

      if (!lead) {
        return;
      }

      const current =
        periodLinkedInInboxReplyByLead.get(
          lead.id,
        );

      if (
        !current ||
        message.atMs >
          current.message.atMs
      ) {
        periodLinkedInInboxReplyByLead.set(
          lead.id,
          {
            message,
            lead,
          },
        );
      }
    });

  const periodLinkedInCampaignReplies =
    Array.from(
      periodLinkedInInboxReplyByLead.values(),
    );

  const actualPeriodReplyEvents: SupabaseMetricEvent[] = [
    ...periodRedditCampaignReplies.map(
      (reply) => ({
        atMs: reply.atMs,
      }),
    ),
    ...periodLinkedInCampaignReplies.map(
      ({ message }) => ({
        atMs: message.atMs,
      }),
    ),
  ].filter((event) => event.atMs > 0);

  const totalReplies =
    actualPeriodReplyEvents.length;

  const dashboardStats: DashboardStats = {
    leadsFound:
      periodLeadCount + periodLinkedInFound,
    prospectsContacted:
      totalProspectsContacted,
    dmsSent:
      periodDmCount + periodLinkedInMessages,
    postsPublished:
      periodPublishedPosts.length,
    commentsPosted:
      periodPostComments,
    replies:
      totalReplies,
    interested:
      periodInterestedUsers.size + periodLinkedInInterested,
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

  /*
   * Customer dashboard — matches the compact dashboard shown on the public
   * Platform page, but every number below stays connected to the real
   * workspace data already loaded by this page.
   */
  const customerProspectMetricEvents: SupabaseMetricEvent[] = [
    ...(
      periodCampaignLeads.length > 0
        ? periodCampaignLeads
        : periodLeads
    ).map((lead) => ({
      atMs: lead.foundAtMs,
    })),
    ...workspaceLinkedInLeads
      .filter((lead) =>
        inPeriod(lead.foundAtMs),
      )
      .map((lead) => ({
        atMs: lead.foundAtMs,
      })),
  ].filter((event) => event.atMs > 0);

  const customerContactedMetricEvents: SupabaseMetricEvent[] = [
    ...periodContactedProspectEvents,
    ...workspaceLinkedInLeads
      .map((lead) => ({
        atMs:
          lead.messageSentAtMs ||
          lead.requestSentAtMs,
      }))
      .filter((event) =>
        inPeriod(event.atMs),
      ),
  ].filter((event) => event.atMs > 0);

  const customerReplyMetricEvents: SupabaseMetricEvent[] =
    actualPeriodReplyEvents;

  const customerInterestedMetricEvents: SupabaseMetricEvent[] = [
    ...periodReplies
      .filter(
        (reply) =>
          reply.status === "Interested" ||
          reply.status === "Meeting",
      )
      .map((reply) => ({
        atMs: reply.atMs,
      })),
    ...workspaceLinkedInLeads
      .filter(
        (lead) =>
          lead.interested &&
          inPeriod(
            lead.replyAtMs ||
            lead.foundAtMs,
          ),
      )
      .map((lead) => ({
        atMs:
          lead.replyAtMs ||
          lead.foundAtMs,
      })),
  ].filter((event) => event.atMs > 0);

  const customerMeetingMetricEvents: SupabaseMetricEvent[] = [
    ...periodReplies
      .filter(
        (reply) =>
          reply.status === "Meeting",
      )
      .map((reply) => ({
        atMs: reply.atMs,
      })),
    ...workspaceLinkedInLeads
      .filter(
        (lead) =>
          lead.meeting &&
          inPeriod(
            lead.replyAtMs ||
            lead.foundAtMs,
          ),
      )
      .map((lead) => ({
        atMs:
          lead.replyAtMs ||
          lead.foundAtMs,
      })),
  ].filter((event) => event.atMs > 0);

  const detailedCustomerMeetingCount =
    customerMeetingMetricEvents.length;

  const aggregateCampaignMeetingCount =
    dashboardCampaigns.reduce(
      (total, campaign) =>
        total + campaign.meetings,
      0,
    );

  const customerMeetingCount =
    period === "All time"
      ? Math.max(
          detailedCustomerMeetingCount,
          aggregateCampaignMeetingCount,
        )
      : detailedCustomerMeetingCount;

  const latestLinkedInOutreachReplyByLead =
    new Map<
      string,
      {
        message: DashboardLinkedInInboxMessage;
        lead: DashboardLinkedInLead;
      }
    >();

  dashboardLinkedInInboxMessages
    .filter(
      (message) =>
        message.direction ===
          "incoming",
    )
    .forEach((message) => {
      const lead =
        findLinkedInOutreachLeadForMessage(
          message,
        );

      if (!lead) {
        return;
      }

      const current =
        latestLinkedInOutreachReplyByLead.get(
          lead.id,
        );

      if (
        !current ||
        message.atMs >
          current.message.atMs
      ) {
        latestLinkedInOutreachReplyByLead.set(
          lead.id,
          {
            message,
            lead,
          },
        );
      }
    });

  const customerLatestConversations = [
    ...dashboardReplies.map(
      (reply) => ({
        id: `reddit:${reply.id}`,
        name: `u/${reply.username}`,
        avatarUrl:
          reply.avatarUrl,
        signal:
          trimDashboardLogText(
            reply.copy,
            78,
          ),
        stage: reply.status,
        atMs: reply.atMs,
        platform: "Reddit",
      }),
    ),
    ...Array.from(
      latestLinkedInOutreachReplyByLead.values(),
    ).map(
      ({
        message,
        lead,
      }) => ({
        id:
          `linkedin:${lead.id}:${message.id}`,
        name:
          lead.name ||
          message.participantName ||
          "LinkedIn prospect",
        avatarUrl:
          lead.avatarUrl ||
          message.avatarUrl ||
          null,
        signal:
          trimDashboardLogText(
            message.text,
            78,
          ),
        stage:
          /interested|qualified|positive|meeting|booked/.test(
            lead.outreachStatus,
          )
            ? (
                lead.meeting
                  ? "Meeting"
                  : "Interested"
              )
            : "Replied",
        atMs:
          message.atMs,
        platform:
          "LinkedIn",
      }),
    ),
  ]
    .sort(
      (first, second) =>
        second.atMs -
        first.atMs,
    )
    .slice(0, 4);

  const customerDashboardNeedsAttention =
    pendingApprovalCount > 0 ||
    dashboardStats.interested > 0;

  const activityCards = [
    {
      name: "Prospects",
      value: dashboardStats.leadsFound,
      secondaryLabel: "qualified",
      secondaryValue: dashboardStats.leadsFound,
      accent: "green",
      barHeight: Math.max(16, Math.min(78, dashboardStats.leadsFound)),
    },
    {
      name: "Contacted",
      value: dashboardStats.prospectsContacted,
      secondaryLabel: "sent",
      secondaryValue: dashboardStats.dmsSent,
      accent: "green",
      barHeight: Math.max(16, Math.min(78, dashboardStats.prospectsContacted)),
    },
    {
      name: "Replies",
      value: dashboardStats.replies,
      secondaryLabel: "reply rate",
      secondaryValue: `${Math.round(dashboardStats.replyRate || 0)}%`,
      accent: dashboardStats.replies > 0 ? "green" : "amber",
      barHeight: Math.max(12, Math.min(78, dashboardStats.replies * 12)),
    },
    {
      name: "Interested",
      value: dashboardStats.interested,
      secondaryLabel: "positive",
      secondaryValue: dashboardStats.interested,
      accent: dashboardStats.interested > 0 ? "green" : "amber",
      barHeight: Math.max(12, Math.min(78, dashboardStats.interested * 16)),
    },
    {
      name: "Campaigns",
      value: dashboardCampaigns.length,
      secondaryLabel: "running",
      secondaryValue: runningCampaignCount,
      accent: runningCampaignCount > 0 ? "green" : "amber",
      barHeight: Math.max(16, Math.min(78, dashboardCampaigns.length * 18)),
    },
  ];

  return (
    <>
      <style dangerouslySetInnerHTML={{ __html: visitorsCss }} />

      <div className="v-page">
        <main className="bantico-customer-db">
            <div className="bantico-platform-preview">
              <div className="bantico-platform-card">
                <section className="bantico-platform-content">
                    <div className="bantico-platform-summary">
                      <div className="bantico-platform-summary-stats">
                        <span className="bantico-platform-summary-item">
                          <strong>{dashboardStats.prospectsContacted.toLocaleString()}</strong>
                          <span>Outreach activity</span>
                        </span>

                        <span className="bantico-platform-summary-item">
                          <strong>{dashboardStats.replyRate.toFixed(1)}%</strong>
                          <span>Reply rate</span>
                        </span>
                      </div>

                      <div className="bantico-platform-summary-controls">
                        <span className="bantico-platform-status-pill">
                          <span className="bantico-platform-status-dot" />
                          <span>Autopilot · {engineStatus.toLowerCase()}</span>
                        </span>

                        <label className="bantico-platform-period-pill">
                          <select
                            className="bantico-platform-period-select"
                            value={period}
                            onChange={(event) => setPeriod(event.target.value)}
                          >
                            {periodGroups.flat().map((periodOption) => (
                              <option key={periodOption} value={periodOption}>
                                {periodOption}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    </div>

                    <div className="bantico-platform-metrics">
                      <SupabaseMetricCard
                        label="Prospects"
                        value={dashboardStats.leadsFound.toLocaleString()}
                        events={customerProspectMetricEvents}
                        range={dashboardPeriodRange}
                        meta={`qualified ${dashboardStats.leadsFound.toLocaleString()}`}
                        tooltipLabel="prospects"
                      />

                      <SupabaseMetricCard
                        label="Contacted"
                        value={dashboardStats.prospectsContacted.toLocaleString()}
                        events={customerContactedMetricEvents}
                        range={dashboardPeriodRange}
                        meta={`sent ${dashboardStats.prospectsContacted.toLocaleString()}`}
                        tooltipLabel="contacted"
                      />

                      <SupabaseMetricCard
                        label="Replies"
                        value={dashboardStats.replies.toLocaleString()}
                        events={customerReplyMetricEvents}
                        range={dashboardPeriodRange}
                        meta={`reply rate ${Math.round(dashboardStats.replyRate || 0)}%`}
                        tooltipLabel="replies"
                      />

                      <SupabaseMetricCard
                        label="Interested"
                        value={dashboardStats.interested.toLocaleString()}
                        events={customerInterestedMetricEvents}
                        range={dashboardPeriodRange}
                        meta={`positive ${dashboardStats.interested.toLocaleString()}`}
                        tooltipLabel="interested"
                      />

                      <SupabaseMetricCard
                        label="Meetings"
                        value={customerMeetingCount.toLocaleString()}
                        events={customerMeetingMetricEvents}
                        range={dashboardPeriodRange}
                        meta={`booked ${customerMeetingCount.toLocaleString()}`}
                        tooltipLabel="meetings"
                      />
                    </div>

                    <div className="bantico-platform-lower">
                      <section className="bantico-platform-panel">
                        <div className="bantico-platform-panel-head">
                          <span className="bantico-platform-panel-title">Latest conversations</span>
                          <a className="bantico-platform-panel-link" href="#">
                            View all
                          </a>
                        </div>

                        <div className="bantico-platform-conversation-head">
                          <span>Prospect</span>
                          <span>Signal</span>
                          <span>Stage</span>
                        </div>

                        {customerLatestConversations.length > 0 ? (
                          customerLatestConversations.slice(0, 4).map((conversation) => {
                            const stage = String(conversation.stage || "").toLowerCase();
                            const stageClass =
                              stage.includes("reply") || stage.includes("book") || stage.includes("interest")
                                ? "replied"
                                : stage.includes("approval") || stage.includes("pending")
                                  ? "approval"
                                  : "contacted";

                            return (
                              <div className="bantico-platform-conversation-row" key={conversation.id}>
                                <div className="bantico-platform-conversation-name">
                                  {conversation.avatarUrl ? (
                                    <img
                                      className="bantico-platform-avatar"
                                      src={conversation.avatarUrl}
                                      alt=""
                                      referrerPolicy="no-referrer"
                                      loading="lazy"
                                      decoding="async"
                                    />
                                  ) : (
                                    <span
                                      className={`bantico-platform-avatar bantico-platform-avatar-fallback ${
                                        conversation.platform.toLowerCase()
                                      }`}
                                      aria-hidden="true"
                                    >
                                      {conversation.name
                                        .replace(/^u\//i, "")
                                        .trim()
                                        .charAt(0)
                                        .toUpperCase() || "?"}
                                    </span>
                                  )}
                                  <span className="bantico-platform-name-text">{conversation.name}</span>
                                </div>

                                <span className="bantico-platform-signal-text">{conversation.signal}</span>

                                <span className={`bantico-platform-stage ${stageClass}`}>
                                  {String(conversation.stage || "Contacted")
                                    .replace(/_/g, " ")
                                    .replace(/\b\w/g, (match) => match.toUpperCase())}
                                </span>
                              </div>
                            );
                          })
                        ) : (
                          <div className="bantico-platform-conversation-row">
                            <span className="bantico-platform-name-text">No recent conversations yet</span>
                            <span className="bantico-platform-signal-text">Bantico will show replies from people contacted through Bantico here.</span>
                            <span className="bantico-platform-stage contacted">Waiting</span>
                          </div>
                        )}
                      </section>

                      <aside className="bantico-platform-panel">
                        <div className="bantico-platform-health">
                          <div className="bantico-platform-health-top">
                            <span className="bantico-platform-health-status">
                              {customerDashboardNeedsAttention ? "Bantico needs your attention" : "Bantico found no issues"}
                            </span>

                            <button className="bantico-platform-health-button" type="button">
                              Ask Bantico
                            </button>
                          </div>

                          <div className="bantico-platform-health-list">
                            <div className="bantico-platform-health-row">
                              <span className="bantico-platform-health-check ok">✓</span>
                              <span>{dashboardStats.leadsFound.toLocaleString()} new signals found in this period</span>
                            </div>

                            <div className="bantico-platform-health-row">
                              <span className="bantico-platform-health-check ok">✓</span>
                              <span>{dashboardStats.prospectsContacted.toLocaleString()} outreach messages sent</span>
                            </div>

                            <div className="bantico-platform-health-row">
                              <span className="bantico-platform-health-check ok">✓</span>
                              <span>{runningCampaignCount.toLocaleString()} {runningCampaignCount === 1 ? "campaign" : "campaigns"} currently running</span>
                            </div>

                            <div className="bantico-platform-health-row">
                              <span className={`bantico-platform-health-check ${pendingApprovalCount > 0 ? "warn" : ""}`}>
                                {pendingApprovalCount > 0 ? "!" : "○"}
                              </span>
                              <span>
                                {pendingApprovalCount > 0
                                  ? `${pendingApprovalCount} ${pendingApprovalCount === 1 ? "draft is" : "drafts are"} waiting for your approval`
                                  : "No drafts waiting for you"}
                              </span>
                            </div>
                          </div>
                        </div>
                      </aside>
                    </div>

                    <div className="bantico-platform-live-badge">
                      <span>Live data</span>
                    </div>
                </section>
              </div>
            </div>
        </main>
      </div>

      <CreateCampaignModal
        key={`dashboard-create-campaign-${campaignModalResetKey}`}
        open={campaignModalOpen}
        hasCampaigns={dashboardCampaigns.length > 0}
        canEdit={canEdit}
        user={user}
        organisationId={organisationId}
        workspaceId={workspaceId}
        role={role}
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
};
