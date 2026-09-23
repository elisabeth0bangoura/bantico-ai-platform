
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
  onSnapshot,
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
import { useWorkspace } from "../../WorkspaceContext";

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
  padding-top: 30px;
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
    ["Outreach sent", String(stats.dmsSent), "", "green", "positive"],
    ["Posts published", String(stats.postsPublished), "", "purple", "neutral"],
    ["Comments posted", String(stats.commentsPosted), "", "gray", "neutral"],
    ["Replies", String(stats.replies), "", "gray", "positive"],
    ["Interested", String(stats.interested), "", "green", "positive"],
  ];

  return (
    <div className="metrics">
      {metrics.map(([label,value,delta,dot,tone]) => (
        <div className="metric" key={label}>
          <div>
            <div className="metric-label-row">
              <h6 className="metric-label">{label}</h6>
              {dot && <span className={`dot dot-${dot}`}/>}
            </div>
            <div className="metric-value">{value}</div>
          </div>
          {delta ? <span className={`delta delta-${tone}`}>{delta}</span> : null}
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
        Reddit profiles showing the strongest buying intent.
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
        Latest replies from Reddit prospects.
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
                    };
                  })
                  .filter(
                    (item) =>
                      item.sentAtMs > 0 &&
                      (
                        !item.status ||
                        isDashboardSentOutreachStatus(
                          item.status,
                        )
                      ),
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

  const dashboardStats: DashboardStats = {
    leadsFound:
      periodLeadCount,
    prospectsContacted:
      periodProspectsContacted,
    dmsSent:
      periodDmCount,
    postsPublished:
      periodPublishedPosts.length,
    commentsPosted:
      periodPostComments,
    replies:
      periodUniqueResponses,
    interested:
      periodInterestedUsers.size,
    responseRate:
      periodResponseRate,
    replyRate:
      periodProspectsContacted > 0
        ? (
            periodUniqueResponses /
            periodProspectsContacted
          ) * 100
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
  ) => {
    const prospects = new Set<string>();
    const sent = new Set<string>();
    const replies = new Set<string>();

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

  return (
    <>
      <style dangerouslySetInnerHTML={{__html: visitorsCss}} />

      <div className="v-page">
        <div className="v-root">
     
          <div className="v-main">
            <section className="sb-company-space" aria-label="Company space">
              <div className="sb-company-profile">
                <div className="sb-company-header">
                  <h1 className="sb-company-name">{companySpace.name}</h1>

                  <div className="sb-company-url-row">
                    {companyWebsiteHref ? (
                      <a
                        className="sb-company-url"
                        href={companyWebsiteHref}
                        target="_blank"
                        rel="noreferrer"
                        title={companySpace.websiteUrl}
                      >
                        {companySpace.websiteUrl}
                      </a>
                    ) : (
                      <span className="sb-company-url">Website not set</span>
                    )}

                    {companySpace.websiteUrl ? (
                      <button
                        type="button"
                        className="sb-company-copy-button"
                        aria-label="Copy company website"
                        title="Copy website"
                        onClick={() => {
                          if (typeof navigator !== "undefined") {
                            void navigator.clipboard?.writeText(companySpace.websiteUrl);
                          }
                        }}
                      >
                        <span>Copy</span>
                        <Copy size={12} strokeWidth={1.5} aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                </div>

                <div className="sb-company-meta">
                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <CheckCircle2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Status</span>
                      <span className="sb-company-meta-value">Active</span>
                    </span>
                  </div>

                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <Building2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Company type</span>
                      <span className="sb-company-meta-value">
                        {companySpace.offeringType || "Company workspace"}
                      </span>
                    </span>
                  </div>

                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <Globe2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Industry</span>
                      <span className="sb-company-meta-value">
                        {companySpace.industry || "Not set"}
                      </span>
                    </span>
                  </div>

                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <Building2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Offering</span>
                      <span className="sb-company-meta-value">
                        {companySpace.offering || "Not set"}
                      </span>
                    </span>
                  </div>

                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <Globe2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Website</span>
                      <span className="sb-company-meta-value">{companyWebsiteLabel}</span>
                    </span>
                  </div>

                  <div className="sb-company-meta-item">
                    <span className="sb-company-meta-icon" aria-hidden="true">
                      <CheckCircle2 size={20} strokeWidth={1.5} />
                    </span>
                    <span className="sb-company-meta-copy">
                      <span className="sb-company-meta-label">Profile</span>
                      <span className="sb-company-meta-value">
                        {companySpace.description ? "Configured" : "Needs details"}
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="sb-company-map" aria-hidden="true">
                <div className="sb-company-node">
                  <div className="sb-company-node-logo">
                    {companySpace.logoUrl ? (
                      <img src={companySpace.logoUrl} alt="" />
                    ) : (
                      <Building2 size={18} strokeWidth={1.5} />
                    )}
                  </div>
                  <div className="sb-company-node-copy">
                    <div className="sb-company-node-name">{companySpace.name}</div>
                    <div className="sb-company-node-meta">
                      {[
                        companySpace.industry ||
                          companySpace.offeringType ||
                          companyWebsiteLabel,
                        companySpace.country,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </div>
                  </div>

                  <div className="sb-company-node-side">
                    {companySpace.country &&
                    countryCodeForFlag(companySpace.country) ? (
                      <span
                        className="sb-company-country-flag"
                        title={companySpace.country}
                        aria-label={companySpace.country}
                      >
                        <CircleFlag
                          countryCode={countryCodeForFlag(
                            companySpace.country,
                          )}
                          height={22}
                          width={22}
                        />
                      </span>
                    ) : null}

                    <span className="sb-company-node-status">
                      <i /> Active
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <section className="sb-operator-section" aria-label="Base controls">
              <div className="sb-operator-heading">
                <div className="sb-operator-heading-copy">
                  <div className="sb-operator-kicker">Bantico admin</div>
                  <div className="sb-operator-title">Base controls</div>
                  <div className="sb-operator-subtitle">
                    LinkedIn and Reddit run independently. Control each channel system separately.
                  </div>
                </div>

                <div className="sb-operator-global-actions">
                  <button type="button" className="sb-operator-action" onClick={runAllBaseSystems}>
                    <Play size={13} strokeWidth={1.8} aria-hidden="true" />
                    Start all
                  </button>
                  <button type="button" className="sb-operator-action stop" onClick={stopAllBaseSystems}>
                    <Square size={12} strokeWidth={1.8} aria-hidden="true" />
                    Stop all
                  </button>
                </div>
              </div>

              <div className="sb-operator-channel">
                <div className="sb-operator-channel-heading">
                  <div className="sb-operator-channel-name">LinkedIn</div>
                  <div className="sb-operator-channel-detail">
                    LinkedIn acquisition controls and runtime state.
                  </div>
                </div>

                <div className="sb-operator-grid">
                  <OperatorControlCard
                    title="Acquisition engine"
                    description="Master LinkedIn acquisition process for this base."
                    running={acquisitionRunning}
                    meta={`${linkedInCampaigns.filter((campaign) => campaign.active).length} active campaigns`}
                    onStart={() => void setOperatorSystem("engineRunning", true)}
                    onStop={() => void setOperatorSystem("engineRunning", false)}
                  />

                  <OperatorControlCard
                    title="Lead discovery"
                    description="Find and score new LinkedIn prospects."
                    running={effectiveLeadDiscoveryRunning}
                    busy={linkedInLeadDiscoveryRunning}
                    meta={`${linkedInOperationalStats.prospects} LinkedIn prospects available`}
                    onStart={() => setOperatorSystem("leadDiscovery", true)}
                    onStop={() => setOperatorSystem("leadDiscovery", false)}
                    onRunOnce={runLinkedInLeadDiscovery}
                    runOnceDisabled={!leadDiscoveryReady || linkedInLeadDiscoveryRunning}
                  />

                  <OperatorControlCard
                    title="Campaigns"
                    description="Allow LinkedIn campaign automations to process this base."
                    running={effectiveCampaignsRunning}
                    meta={`${linkedInCampaigns.filter((campaign) => campaign.active).length} active · ${linkedInCampaigns.length} total`}
                    onStart={() => void setOperatorSystem("campaigns", true)}
                    onStop={() => void setOperatorSystem("campaigns", false)}
                  />

                  <OperatorControlCard
                    title="Direct outreach"
                    description="LinkedIn connection-request outreach and first touches."
                    running={effectiveDirectOutreachRunning}
                    meta={`${linkedInOperationalStats.sent} sent · ${linkedInOperationalStats.replies} replies`}
                    onStart={() => void setOperatorSystem("directOutreach", true)}
                    onStop={() => void setOperatorSystem("directOutreach", false)}
                    onRunOnce={runLinkedInAcquisitionNow}
                    runOnceDisabled={!workspaceReady}
                  />

                  <OperatorControlCard
                    title="Post outreach"
                    description="LinkedIn publishing and scheduled posts."
                    running={effectivePostOutreachRunning}
                    meta={`${linkedInPublishedPosts} published · ${linkedInScheduledPosts} scheduled`}
                    onStart={() => void setOperatorSystem("postOutreach", true)}
                    onStop={() => void setOperatorSystem("postOutreach", false)}
                  />

                  <OperatorControlCard
                    title="Inbox sync"
                    description="Sync LinkedIn replies and conversation activity into Bantico."
                    running={effectiveInboxSyncRunning}
                    meta={`${linkedInOperationalStats.replies} replies tracked`}
                    onStart={() => void setOperatorSystem("inboxSync", true)}
                    onStop={() => void setOperatorSystem("inboxSync", false)}
                  />
                </div>
              </div>

              <div className="sb-operator-channel">
                <div className="sb-operator-channel-heading">
                  <div className="sb-operator-channel-name">Reddit</div>
                  <div className="sb-operator-channel-detail">
                    Reddit acquisition controls, discovery, outreach and inbox runtime state.
                  </div>
                </div>

                <div className="sb-operator-grid">
                  <OperatorControlCard
                    title="Acquisition engine"
                    description="Master Reddit acquisition process for this base."
                    running={redditAcquisitionRunning}
                    meta={`${redditCampaigns.filter((campaign) => campaign.active).length} active campaigns`}
                    onStart={() => void setRedditOperatorSystem("redditEngineRunning", true)}
                    onStop={() => void setRedditOperatorSystem("redditEngineRunning", false)}
                  />

                  <OperatorControlCard
                    title="Lead discovery"
                    description="Find and score qualified Reddit prospects from relevant posts."
                    running={effectiveRedditLeadDiscoveryRunning}
                    busy={dashboardLeadDiscoveryRunning}
                    meta={`${redditOperationalStats.prospects} Reddit prospects available`}
                    feedback={
                      dashboardLeadsError ||
                      dashboardLeadsStatus
                    }
                    feedbackTone={
                      dashboardLeadsError
                        ? "error"
                        : dashboardLeadDiscoveryRunning
                          ? "neutral"
                          : dashboardLeadsStatus.startsWith("Run finished.")
                            ? "success"
                            : "neutral"
                    }
                    onStart={() => setRedditOperatorSystem("redditLeadDiscovery", true)}
                    onStop={() => setRedditOperatorSystem("redditLeadDiscovery", false)}
                    onRunOnce={runRedditLeadDiscovery}
                    runOnceDisabled={!leadDiscoveryReady || dashboardLeadDiscoveryRunning}
                  />

                  <OperatorControlCard
                    title="Campaigns"
                    description="Allow Reddit campaign automations to process this base."
                    running={effectiveRedditCampaignsRunning}
                    meta={`${redditCampaigns.filter((campaign) => campaign.active).length} active · ${redditCampaigns.length} total`}
                    onStart={() => void setRedditOperatorSystem("redditCampaigns", true)}
                    onStop={() => void setRedditOperatorSystem("redditCampaigns", false)}
                  />

                  <OperatorControlCard
                    title="Direct outreach"
                    description="One first-touch Reddit DM per run. Existing untouched prospects are worked before automatic refill."
                    running={effectiveRedditDirectOutreachRunning}
                    busy={redditOutreachRunning}
                    meta={`${redditOperationalStats.sent} sent · ${redditOperationalStats.replies} replies`}
                    onStart={() => setRedditOperatorSystem("redditDirectOutreach", true)}
                    onStop={() => setRedditOperatorSystem("redditDirectOutreach", false)}
                    onRunOnce={runRedditCampaignOutreachNow}
                    runOnceDisabled={
                      !workspaceReady ||
                      redditOutreachRunning
                    }
                  />

                  <OperatorControlCard
                    title="Post outreach"
                    description="Reddit publishing and scheduled posts."
                    running={effectiveRedditPostOutreachRunning}
                    meta={`${redditPublishedPosts} published · ${redditScheduledPosts} scheduled`}
                    onStart={() => void setRedditOperatorSystem("redditPostOutreach", true)}
                    onStop={() => void setRedditOperatorSystem("redditPostOutreach", false)}
                  />

                  <OperatorControlCard
                    title="Inbox sync"
                    description="Sync Reddit replies and conversation activity into Bantico."
                    running={effectiveRedditInboxSyncRunning}
                    meta={`${activeConversationUsers.size} active conversations`}
                    onStart={() => void setRedditOperatorSystem("redditInboxSync", true)}
                    onStop={() => void setRedditOperatorSystem("redditInboxSync", false)}
                  />
                </div>
              </div>
            </section>

            <section className="sb-operator-section sb-admin-status-section" aria-label="Base status">
              <div className="sb-operator-heading">
                <div className="sb-operator-heading-copy">
                  <div className="sb-operator-kicker">Operations</div>
                  <div className="sb-operator-title">Base status</div>
                  <div className="sb-operator-subtitle">
                    Operational state only. Customer-facing acquisition analytics live inside the base workspace, not in Bantico Admin.
                  </div>
                </div>
              </div>

              <div className="sb-admin-status-grid">
                <div className="sb-admin-status-card">
                  <span className="sb-admin-status-label">Base</span>
                  <div className="sb-admin-status-value-row">
                    <span className={`sb-admin-status-dot ${anyAcquisitionRunning ? "running" : "stopped"}`} aria-hidden="true" />
                    <strong>{anyAcquisitionRunning ? "Running" : "Stopped"}</strong>
                  </div>
                  <span className="sb-admin-status-detail">Master acquisition engine</span>
                </div>

                <div className="sb-admin-status-card">
                  <span className="sb-admin-status-label">Systems running</span>
                  <strong className="sb-admin-status-number">
                    {effectiveSystemsRunningCount}/10
                  </strong>
                  <span className="sb-admin-status-detail">LinkedIn + Reddit channel systems</span>
                </div>

                <div className="sb-admin-status-card">
                  <span className="sb-admin-status-label">Campaigns</span>
                  <strong className="sb-admin-status-number">
                    {dashboardCampaigns.filter((campaign) => campaign.active).length}
                  </strong>
                  <span className="sb-admin-status-detail">Active campaigns</span>
                </div>

                <div className="sb-admin-status-card">
                  <span className="sb-admin-status-label">Connection</span>
                  <div className="sb-admin-status-value-row">
                    <span className={`sb-admin-status-dot ${workspaceReady ? "running" : "stopped"}`} aria-hidden="true" />
                    <strong>{workspaceReady ? "Ready" : "Needs attention"}</strong>
                  </div>
                  <span className="sb-admin-status-detail">Workspace availability</span>
                </div>
              </div>
            </section>
          </div>
        </div>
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