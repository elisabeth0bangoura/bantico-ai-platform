"use client";


import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Play, Search, Square } from "lucide-react";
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
  updateDoc,
} from "firebase/firestore";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import CreateCampaignModal, { type CampaignBaseOption } from "./CreateCampaignModal";

/**
 * Bantico DM Outreach dashboard.
 *
 * The old standalone performance line chart has been removed.
 * DM Outreach now uses the same dashboard layout and compact metric
 * charts as Post Outreach.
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
  everContactedAtMs: number;
  everContactedCampaignId: string | null;
  linkedinInviteSentAtMs: number;
  linkedinDoNotResend: boolean;
  linkedinPreviouslyInvited: boolean;
  outreachFailurePermanent: boolean;
  lastReplyText: string;
  lastReplyAtMs: number;
  lastReplyStatus: string;
  foundFromPosts: boolean;
  foundFromComments: boolean;
};

type DashboardCampaign = {
  id: string;
  name: string;
  platform: "reddit" | "linkedin" | "x";
  status: string;
  active: boolean;
  leadsFound: number;
  dmsSent: number;
  alreadyContacted: number;
  couldNotSend: number;
  replies: number;
  positiveReplies: number;
  interested: number;
  meetings: number;
  updatedAtMs: number;
};

type CampaignAudienceProfile = {
  id: string;
  username: string;
  avatarUrl: string | null;
  outreachStatus: string;
  foundAtMs: number;
  outreachSentAtMs: number;
  everContactedAtMs: number;
  linkedinDoNotResend: boolean;
  linkedinPreviouslyInvited: boolean;
  outreachFailurePermanent: boolean;
};

type DashboardCampaignOutreach = {
  id: string;
  campaignId: string;
  leadId: string;
  platform: "reddit" | "linkedin" | "x" | "";
  status: string;
  failureCode: string;
  permanent: boolean;
  sentAtMs: number;
  updatedAtMs: number;
};

type DashboardStats = {
  leadsFound: number;
  dmsSent: number;
  postsPublished: number;
  commentsPosted: number;
  replies: number;
  interested: number;
  alreadyContacted: number;
  couldNotSend: number;
  revenue: number;
  revenueCurrency: string;
  replyRate: number;
};

type DashboardPayment = {
  id: string;
  provider: string;
  status: string;
  amount: number;
  currency: string;
  paidAtMs: number;
  campaignId: string;
  redditUsername: string;
};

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
};

type DashboardChatActivity = {
  chatId: string;
  username: string;
  avatarUrl: string | null;
  campaignId: string;
  leadId: string;
  intent: string;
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

const RUN_REDDIT_CAMPAIGN_OUTREACH_NOW_URL =
  "https://runredditcampaignoutreachnow-d75swaux4a-ew.a.run.app";

type RunRedditCampaignOutreachNowResult = {
  sent?: boolean;
  failed?: boolean;
  skipped?: boolean;
  reason?: string;
  campaignId?: string;
  leadId?: string;
};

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
  creditsCharged?: number;
  leads?: Array<Record<string, unknown>>;
};

function cleanDashboardString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeCustomerOutreachStatus(
  value: unknown,
) {
  return cleanDashboardString(
    value,
  )
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

function isCustomerAlreadyContactedStatus(
  value: unknown,
  failureCode: unknown = "",
) {
  const status =
    normalizeCustomerOutreachStatus(
      value,
    );

  const code =
    normalizeCustomerOutreachStatus(
      failureCode,
    );

  return (
    status === "already_contacted" ||
    status ===
      "skipped_already_contacted" ||
    code ===
      "linkedin_cannot_resend_yet"
  );
}

function isCustomerCouldNotSendStatus(
  value: unknown,
  permanent = false,
  failureCode: unknown = "",
) {
  if (
    isCustomerAlreadyContactedStatus(
      value,
      failureCode,
    )
  ) {
    return false;
  }

  const status =
    normalizeCustomerOutreachStatus(
      value,
    );

  return (
    status === "skipped" ||
    status === "could_not_send" ||
    (
      status ===
        "connection_request_failed" &&
      permanent
    )
  );
}

function isCustomerVisibleOutreachSentStatus(
  value: unknown,
) {
  const status =
    normalizeCustomerOutreachStatus(
      value,
    );

  return [
    "connection_requested",
    "connection_request_sent",
    "invite_sent",
    "invitation_sent",
    "sent",
    "replied",
    "interested",
    "meeting",
    "booked",
  ].includes(status);
}

function dashboardNumber(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function dashboardMoneyNumber(value: unknown) {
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
    const parsed = Number(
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

function isSuccessfulDashboardPaymentStatus(value: unknown) {
  const status =
    cleanDashboardString(
      value,
    ).toLowerCase();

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

function normalizeDashboardPaymentAmount(
  raw: Record<string, unknown>,
) {
  const major =
    dashboardMoneyNumber(
      raw.amountMajor ??
      raw.amount_major ??
      raw.revenue ??
      raw.value,
    );

  if (major > 0) {
    return major;
  }

  const minor =
    dashboardMoneyNumber(
      raw.amountTotal ??
      raw.amount_total ??
      raw.amountReceived ??
      raw.amount_received ??
      raw.amountPaid ??
      raw.amount_paid ??
      raw.totalAmount ??
      raw.total_amount,
    );

  if (minor > 0) {
    return minor / 100;
  }

  const rawAmount =
    dashboardMoneyNumber(
      raw.amount,
    );

  if (
    rawAmount > 0 &&
    (
      raw.amountInCents === true ||
      raw.amount_in_cents === true ||
      raw.minorUnits === true ||
      raw.minor_units === true
    )
  ) {
    return rawAmount / 100;
  }

  return rawAmount;
}

function toDashboardPayment(
  id: string,
  raw: Record<string, unknown>,
): DashboardPayment | null {
  const status =
    cleanDashboardString(
      raw.status ??
      raw.paymentStatus ??
      raw.payment_status,
    ).toLowerCase();

  if (
    !isSuccessfulDashboardPaymentStatus(
      status,
    )
  ) {
    return null;
  }

  const amount =
    normalizeDashboardPaymentAmount(
      raw,
    );

  const paidAtMs =
    dashboardToMillis(
      raw.paidAt ??
      raw.paid_at ??
      raw.succeededAt ??
      raw.succeeded_at ??
      raw.completedAt ??
      raw.completed_at ??
      raw.createdAt ??
      raw.created_at ??
      raw.timestamp ??
      raw.updatedAt,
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
      cleanDashboardString(
        raw.provider ??
        raw.paymentProvider ??
        raw.payment_provider,
      ).toLowerCase() ||
      "payment",
    status,
    amount,
    currency:
      cleanDashboardString(
        raw.currency,
      ).toUpperCase() ||
      "USD",
    paidAtMs,
    campaignId:
      cleanDashboardString(
        raw.campaignId ??
        raw.campaign_id,
      ),
    redditUsername:
      normalizeDashboardRedditUsername(
        raw.redditUsername ??
        raw.reddit_username ??
        raw.username,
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

  const normalizedOutreachStatus =
    normalizeCustomerOutreachStatus(
      raw.outreachStatus,
    );

  const explicitSuccessfulSendAtMs =
    dashboardToMillis(
      raw.outreachSentAt ||
        raw.sentAt ||
        raw.lastOutreachAt ||
        raw.linkedinInviteSentAt ||
        raw.connectionRequestSentAt ||
        raw.inviteSentAt ||
        raw.requestedAt,
    );

  const outreachSentAtMs =
    explicitSuccessfulSendAtMs ||
    (
      isCustomerVisibleOutreachSentStatus(
        normalizedOutreachStatus,
      )
        ? dashboardToMillis(
            raw.updatedAt,
          )
        : 0
    );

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
      normalizedOutreachStatus ||
      "not_started",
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
    outreachSentAtMs,

    everContactedAtMs:
      dashboardToMillis(
        raw.everContactedAt,
      ),

    everContactedCampaignId:
      cleanDashboardString(
        raw.everContactedCampaignId,
      ) || null,

    linkedinInviteSentAtMs:
      dashboardToMillis(
        raw.linkedinInviteSentAt ||
          raw.connectionRequestSentAt ||
          raw.inviteSentAt,
      ),

    linkedinDoNotResend:
      raw.linkedinDoNotResend === true,

    linkedinPreviouslyInvited:
      raw.linkedinPreviouslyInvited ===
      true,

    outreachFailurePermanent:
      raw.outreachFailurePermanent ===
      true,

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

  const rawPlatform =
    cleanDashboardString(
      raw.sourcePlatform ||
        raw.platform ||
        raw.source,
    ).toLowerCase();

  const platform: "reddit" | "linkedin" | "x" =
    rawPlatform === "linkedin"
      ? "linkedin"
      : rawPlatform === "x" || rawPlatform === "twitter"
        ? "x"
        : "reddit";

  return {
    id,
    platform,
    name:
      cleanDashboardString(
        raw.name ||
          raw.campaignName ||
          raw.title,
      ) || "Untitled campaign",
    status,
    active,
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
    alreadyContacted: 0,
    couldNotSend: 0,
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
  };
}

function dashboardReplyStatus(
  lead: DashboardLead,
  chat: DashboardChatActivity,
  replyText = "",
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

async function callAdminRunRedditCampaignOutreachNow(
  user: User,
  organisationId: string,
  workspaceId: string,
  campaignId: string,
): Promise<RunRedditCampaignOutreachNowResult> {
  const idToken = await user.getIdToken();

  const response = await fetch(
    RUN_REDDIT_CAMPAIGN_OUTREACH_NOW_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${idToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        data: {
          organisationId,
          workspaceId,
          campaignId,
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
      RunRedditCampaignOutreachNowResult
    >;

  if (
    !response.ok ||
    payload.error
  ) {
    throw new Error(
      payload.error?.message ||
        `Could not start Reddit campaign outreach (${response.status}).`,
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

/* Supabase-style DM Outreach dashboard */
.dm-page-shell {
  width:100%;
  max-width:none;
  padding:58px 28px 120px;
  display:flex;
  flex-direction:column;
  gap:42px;
}

.dm-page-header {
  width:100%;
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
}

.dm-page-title {
  margin:0;
  color:var(--fg-4);
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.dm-page-subtitle {
  margin:4px 0 0;
  color:var(--fg-2);
  font-size:14px;
  line-height:20px;
}

.dm-create-button {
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
  cursor:pointer;
}

.dm-create-button:hover {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
}

.dm-summary-row {
  width:100%;
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.dm-summary-copy {
  display:flex;
  align-items:center;
  gap:26px;
  color:var(--fg-3);
  font-size:16px;
  line-height:22px;
}

.dm-summary-copy strong {
  color:var(--fg-4);
  font-weight:500;
}

.dm-summary-actions {
  display:flex;
  align-items:center;
  gap:10px;
}

.dm-running-status {
  display:inline-flex;
  align-items:center;
  gap:7px;
  color:var(--fg-3);
  font-size:12px;
  line-height:18px;
  white-space:nowrap;
}

.dm-running-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--gray-3);
}

.dm-running-dot.live {
  background:var(--green-4);
}

.dm-metrics-scroll {
  width:100%;
  overflow-x:auto;
  overscroll-behavior-x:contain;
  scrollbar-width:none;
  -ms-overflow-style:none;
}

.dm-metrics-scroll::-webkit-scrollbar {
  display:none;
}

.dm-metrics-row {
  min-width:max-content;
  width:100%;
  display:flex;
  align-items:stretch;
  gap:14px;
}

.dm-metric-card {
  width:max(300px,21vw);
  min-width:300px;
  height:232px;
  flex:1 0 300px;
  display:flex;
  flex-direction:column;
  padding:14px 14px 12px;
  border:1px solid rgba(24,25,37,.105);
  border-radius:10px;
  background:#fff;
  box-shadow:0 1px 2px rgba(24,25,37,.025);
}

.dm-metric-card-header {
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:12px;
}

.dm-metric-label {
  color:var(--fg-3);
  font-family:var(--font-mono);
  font-size:10px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.11em;
  text-transform:uppercase;
}

.dm-metric-value {
  margin-top:3px;
  color:var(--fg-4);
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.dm-metric-meta {
  color:var(--fg-2);
  font-size:10px;
  line-height:14px;
  text-align:right;
  white-space:nowrap;
}

.dm-mini-chart {
  position:relative;
  min-height:0;
  flex:1;
  margin-top:10px;
  overflow:hidden;
}

.dm-mini-chart-grid {
  position:absolute;
  inset:0 0 24px;
  display:grid;
  grid-template-rows:repeat(3,1fr);
  pointer-events:none;
}

.dm-mini-chart-grid > span {
  border-top:1px dashed rgba(24,25,37,.07);
}

.dm-mini-bars {
  position:absolute;
  left:0;
  right:0;
  top:8px;
  bottom:24px;
  display:grid;
  grid-template-columns:repeat(12,minmax(0,1fr));
  gap:6px;
  align-items:end;
}

.dm-mini-bar-hitbox {
  width:100%;
  height:100%;
  padding:0;
  border:0;
  background:transparent;
  display:flex;
  align-items:flex-end;
  justify-content:center;
  cursor:default;
  outline:none;
}

.dm-mini-bar {
  width:100%;
  min-height:2px;
  border-radius:2px 2px 0 0;
  background:#45cf93;
  opacity:.92;
  transition:opacity .12s ease, transform .12s ease;
}

.dm-mini-bar-hitbox:hover .dm-mini-bar,
.dm-mini-bar-hitbox:focus-visible .dm-mini-bar,
.dm-mini-bar.active {
  opacity:1;
  transform:translateY(-1px);
}

.dm-mini-bar.empty {
  background:rgba(24,25,37,.08);
  opacity:1;
}

.dm-chart-tooltip {
  position:absolute;
  top:2px;
  z-index:5;
  min-width:112px;
  padding:8px 10px;
  transform:translateX(-50%);
  border:1px solid rgba(24,25,37,.09);
  border-radius:8px;
  background:#fff;
  box-shadow:0 12px 28px rgba(24,25,37,.10);
  pointer-events:none;
}

.dm-chart-tooltip-time {
  color:var(--fg-3);
  font-size:11px;
  line-height:15px;
  white-space:nowrap;
}

.dm-chart-tooltip-row {
  margin-top:6px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  color:var(--fg-4);
  font-size:11px;
  line-height:15px;
  font-weight:500;
}

.dm-chart-tooltip-key {
  display:inline-flex;
  align-items:center;
  gap:6px;
}

.dm-chart-tooltip-dot {
  width:9px;
  height:9px;
  border-radius:2px;
  background:#45cf93;
}

.dm-no-data {
  position:absolute;
  inset:0 0 24px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:var(--fg-1);
  font-size:11px;
  line-height:16px;
  pointer-events:none;
}

.dm-card-axis {
  position:absolute;
  left:0;
  right:0;
  bottom:0;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  color:var(--fg-1);
  font-family:var(--font-mono);
  font-size:9px;
  line-height:13px;
}

.dm-performance-section,
.dm-reports-section {
  width:100%;
}

.dm-section-heading {
  width:100%;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:12px;
}

.dm-section-heading h2 {
  margin:0;
  color:var(--fg-4);
  font-size:16px;
  line-height:22px;
  font-weight:500;
}

.dm-section-heading span {
  color:var(--fg-2);
  font-size:12px;
}

.dm-chart-frame {
  width:100%;
  min-height:390px;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.105);
  border-radius:8px;
  background:#fff;
}

.dm-chart-frame .chart-shell {
  width:100%;
  height:390px;
  margin:0;
}

.dm-reports-scroll {
  width:100%;
  overflow-x:auto;
  overscroll-behavior-x:contain;
  scrollbar-width:none;
  -ms-overflow-style:none;
}

.dm-reports-scroll::-webkit-scrollbar {
  display:none;
}

.dm-reports-row {
  display:flex;
  align-items:stretch;
  gap:12px;
  width:max-content;
  min-width:100%;
}

.dm-reports-row > .card {
  width:360px;
  min-width:360px;
  min-height:180px;
  flex:0 0 360px;
  border:1px solid rgba(24,25,37,.105);
  border-radius:8px;
  box-shadow:none;
}

.dm-reports-row > .card .card-header {
  padding:14px;
}

.dm-reports-row > .card .section-summary,
.dm-reports-row > .card .action-content,
.dm-reports-row > .card .visitors-sales-content,
.dm-reports-row > .card .stat-card-content,
.dm-reports-row > .card .latest-replies-content,
.dm-reports-row > .card .reddit-profile-list,
.dm-reports-row > .card .campaign-list {
  padding-left:14px;
  padding-right:14px;
}

.dm-reports-row > .card .card-title {
  font-size:14px;
}

.dm-period-wrap {
  position:relative;
  z-index:40;
}

.dm-period-button {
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

@media (max-width:900px) {
  .dm-page-shell {
    padding-left:18px;
    padding-right:18px;
  }

  .dm-metric-card {
    width:280px;
    min-width:280px;
    flex-basis:280px;
  }

  .dm-reports-row > .card {
    width:320px;
    min-width:320px;
    flex-basis:320px;
  }
}

@media (max-width:640px) {
  .dm-page-header {
    flex-direction:column;
    align-items:stretch;
  }

  .dm-create-button {
    align-self:flex-start;
  }

  .dm-summary-row {
    align-items:flex-start;
    flex-direction:column;
  }

  .dm-summary-copy {
    flex-direction:column;
    align-items:flex-start;
    gap:4px;
  }

  .dm-summary-actions {
    width:100%;
    justify-content:space-between;
  }
}


.post-dashboard {
  width:100%;
  max-width:none;
  margin:0;
  padding:78px 28px 0;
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

.post-header-actions {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:8px;
  flex:0 0 auto;
}

.post-sync-spinner {
  width:13px;
  height:13px;
  animation:postSyncSpin .8s linear infinite;
}

@keyframes postSyncSpin {
  to {
    transform:rotate(360deg);
  }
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

.post-create-button:disabled {
  cursor:not-allowed;
  opacity:.55;
  background:#fff;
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
    padding-top:78px;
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

.post-best-card.empty {
  min-height:150px;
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

.post-best-card.empty .post-best-empty {
  min-height:150px;
  padding:24px;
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
  position:relative;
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


/* DM Outreach campaign-table adaptations on top of the Post Outreach UI */
.dm-campaign-table {
  overflow-x:auto;
}

.dm-campaign-table .post-table-head,
.dm-campaign-table .post-table-row {
  min-width:1060px;
  grid-template-columns:
    minmax(220px,2fr)
    minmax(110px,.72fr)
    76px
    76px
    108px
    106px
    82px
    88px
    96px;
}

.dm-status-pill {
  width:max-content;
  min-height:24px;
  padding:0 8px 0 5px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:var(--fg-3);
  font-size:11px;
  line-height:16px;
  text-transform:capitalize;
}

.dm-status-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:var(--gray-3);
}

.dm-status-dot.live {
  background:var(--green-4);
}

.dm-campaign-search-icon {
  position:absolute;
  z-index:2;
  left:10px;
  top:50%;
  width:14px;
  height:14px;
  transform:translateY(-50%);
  color:var(--fg-2);
  pointer-events:none;
}

.dm-best-status {
  color:var(--fg-2);
  text-transform:capitalize;
}

@media (max-width:1120px) {
  .dm-campaign-table .post-table-head,
  .dm-campaign-table .post-table-row {
    min-width:1060px;
    grid-template-columns:
      minmax(220px,2fr)
      minmax(110px,.72fr)
      76px
      76px
      108px
      106px
      82px
      88px
      96px;
  }

  .dm-campaign-table .post-table-head > *,
  .dm-campaign-table .post-table-row > * {
    display:block;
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
    ["DMs sent", String(stats.dmsSent), "", "green", "positive"],
    ["Queued", String(stats.leadsFound), "", "purple", "neutral"],
    ["Follow-ups", String(stats.commentsPosted), "", "gray", "neutral"],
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
                      everContactedAtMs:
                        lead.everContactedAtMs,
                      linkedinDoNotResend:
                        lead.linkedinDoNotResend,
                      linkedinPreviouslyInvited:
                        lead.linkedinPreviouslyInvited,
                      outreachFailurePermanent:
                        lead.outreachFailurePermanent,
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


function SentActivityCard({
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
        <Link href="/campaigns" className="mini-action">
          View sent <ArrowRight/>
        </Link>
      </div>

      <div className="visitors-sales-content">
        <div className="visitors-sales-row">
          <span className="visitors-sales-value">{postsPublished}</span>
          <span className="visitors-sales-copy">
            {postsPublished === 1 ? "message sent" : "messages sent"}
          </span>
        </div>

        <div className="section-summary">
          {commentsPosted} follow-ups sent · Next outreach handled automatically
        </div>
      </div>
    </Card>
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
          DM outreach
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
              : "Finding and monitoring relevant prospects"}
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
            Queue · {activeCampaigns} {activeCampaigns === 1 ? "outreach flow" : "outreach flows"} active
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
  replies,
  outreachSent,
}: {
  replies: number;
  outreachSent: number;
}) {
  const replyRate =
    outreachSent > 0
      ? (replies / outreachSent) * 100
      : 0;

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Replies</div>
        <span className="visitors-stat-header-badge">
          {replyRate.toFixed(replyRate % 1 === 0 ? 0 : 1)}% RR
        </span>
      </div>

      <div className="visitors-sales-content">
        <div className="visitors-sales-row">
          <span className="visitors-sales-value">{replies}</span>
          <span className="visitors-sales-copy">
            {replies} {replies === 1 ? "reply" : "replies"} from {outreachSent} outreach {outreachSent === 1 ? "message" : "messages"} sent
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
  const priorityLeads = leads.slice(0, 3);

  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Priority prospects</div>

        <Link href="/view-leads" className="mini-action">
          View prospects <ArrowRight/>
        </Link>
      </div>

      <div className="section-summary">
        Qualified prospects ready for a demo, signup, or payment handoff.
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
  return (
    <Card>
      <div className="card-header">
        <div className="card-title">Recent responses</div>
        <Link href="/inbox" className="mini-action">
          Open inbox <ArrowRight/>
        </Link>
      </div>

      <div className="section-summary">
        Latest replies from people contacted through DM outreach.
      </div>

      <div className="reddit-profile-list">
        {replies.length === 0 ? (
          <div className="section-summary">
            No prospect replies yet.
          </div>
        ) : (
          replies.slice(0, 3).map((reply, index) => (
            <Link
              href="/inbox"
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

type DmMetricCardProps = {
  label: string;
  value: string;
  values: number[];
  rangeStartMs: number;
  rangeEndMs: number;
  period: string;
};

function formatDmMetricTime(timestamp: number, period: string) {
  if (!timestamp) return "";

  return new Date(timestamp).toLocaleString(
    "en-US",
    period === "Today" || period === "Yesterday"
      ? {
          hour: "numeric",
          minute: "2-digit",
        }
      : {
          month: "short",
          day: "numeric",
        },
  );
}

function DmMetricCard({
  label,
  value,
  values,
  rangeStartMs,
  rangeEndMs,
  period,
}: DmMetricCardProps) {
  const [hoveredIndex, setHoveredIndex] =
    useState<number | null>(null);

  const maxValue = Math.max(...values, 0);
  const hasData = maxValue > 0;
  const bucketCount = Math.max(values.length, 1);
  const duration = Math.max(
    1,
    rangeEndMs - rangeStartMs,
  );
  const bucketDuration =
    duration / bucketCount;

  const activeIndex =
    hoveredIndex !== null &&
    (values[hoveredIndex] ?? 0) > 0
      ? hoveredIndex
      : null;

  const activeValue =
    activeIndex !== null
      ? values[activeIndex] ?? 0
      : 0;

  const activeBucketStart =
    activeIndex !== null
      ? rangeStartMs +
        activeIndex *
          bucketDuration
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
          {period}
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

        {activeIndex !== null &&
        hasData ? (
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
              {formatDmMetricTime(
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

              <span>
                {activeValue}
              </span>
            </div>
          </div>
        ) : null}

        {hasData ? (
          <div className="post-metric-bars">
            {values.map(
              (
                barValue,
                index,
              ) => {
                const height =
                  Math.max(
                    8,
                    Math.round(
                      (barValue /
                        maxValue) *
                        100,
                    ),
                  );

                return (
                  <button
                    key={`${label}-${index}`}
                    type="button"
                    className="post-metric-bar-hitbox"
                    onMouseEnter={() =>
                      setHoveredIndex(
                        index,
                      )
                    }
                    onMouseLeave={() =>
                      setHoveredIndex(
                        null,
                      )
                    }
                    onFocus={() =>
                      setHoveredIndex(
                        index,
                      )
                    }
                    onBlur={() =>
                      setHoveredIndex(
                        null,
                      )
                    }
                    aria-label={`${label}: ${barValue}`}
                  >
                    <span
                      className={`post-metric-bar ${
                        barValue <= 0
                          ? "empty"
                          : ""
                      } ${
                        activeIndex ===
                        index
                          ? "active"
                          : ""
                      }`}
                      style={{
                        height: `${
                          barValue > 0
                            ? height
                            : 4
                        }%`,
                      }}
                    />
                  </button>
                );
              },
            )}
          </div>
        ) : (
          <div className="post-metric-empty">
            No activity in this period
          </div>
        )}

        <div className="post-metric-axis">
          <span>
            {formatDmMetricTime(
              rangeStartMs,
              period,
            )}
          </span>

          <span>
            {formatDmMetricTime(
              rangeEndMs,
              period,
            )}
          </span>
        </div>
      </div>
    </div>
  );
}


type AdminDmOutreachRow = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  campaignId: string;
  campaignName: string;
  status: string;
  active: boolean;
  sent: number;
  replies: number;
  interested: number;
  updatedAtMs: number;
};

type AdminDmOutreachBaseRow = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  campaigns: AdminDmOutreachRow[];
  campaignCount: number;
  activeCampaignCount: number;
  sent: number;
  replies: number;
  interested: number;
  updatedAtMs: number;
  running: boolean;
};

function adminDmCompanyName(
  workspaceData: Record<string, unknown>,
  organisationData: Record<string, unknown>,
  workspaceId: string,
) {
  return (
    cleanDashboardString(workspaceData.companyName) ||
    cleanDashboardString(workspaceData.businessName) ||
    cleanDashboardString(workspaceData.name) ||
    cleanDashboardString(organisationData.companyName) ||
    cleanDashboardString(organisationData.businessName) ||
    cleanDashboardString(organisationData.name) ||
    workspaceId
  );
}

function formatAdminDmAge(timestampMs: number) {
  if (!timestampMs) return "—";

  const diff = Math.max(0, Date.now() - timestampMs);
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;

  return `${Math.floor(days / 30)}mo`;
}


function AdminDmMetricCard({
  label,
  value,
  values,
  valueSuffix = "",
  emptyText = "No activity in this period",
}: {
  label: string;
  value: string | number;
  values: number[];
  valueSuffix?: string;
  emptyText?: string;
}) {
  const [hoveredIndex, setHoveredIndex] =
    useState<number | null>(null);

  const safeValues =
    values.length > 0
      ? values
      : [0];

  const maxValue = Math.max(
    0,
    ...safeValues,
  );

  const activeIndex =
    hoveredIndex !== null &&
    (safeValues[hoveredIndex] ?? 0) > 0
      ? hoveredIndex
      : null;

  const formatMetricValue = (
    metricValue: number,
  ) => {
    const normalized =
      Number.isFinite(metricValue)
        ? metricValue
        : 0;

    const text =
      Number.isInteger(normalized)
        ? new Intl.NumberFormat(
            "en-US",
            {
              maximumFractionDigits: 0,
            },
          ).format(normalized)
        : normalized.toFixed(1);

    return `${text}${valueSuffix}`;
  };

  return (
    <div className="admin-dm-metric-card">
      <div className="admin-dm-metric-card-header">
        <div>
          <div className="admin-dm-metric-label">
            {label}
          </div>

          <div className="admin-dm-metric-value">
            {value}
          </div>
        </div>
      </div>

      <div className="admin-dm-metric-chart">
        {maxValue <= 0 ? (
          <div className="admin-dm-metric-empty">
            {emptyText}
          </div>
        ) : null}

        <div className="admin-dm-metric-bars">
          {safeValues.map(
            (
              metricValue,
              index,
            ) => {
              const isEmpty =
                metricValue <= 0;

              const height =
                maxValue > 0 &&
                metricValue > 0
                  ? Math.max(
                      8,
                      (metricValue /
                        maxValue) *
                        100,
                    )
                  : 0;

              return (
                <button
                  type="button"
                  key={`${label}-${index}`}
                  className="admin-dm-metric-bar-hitbox"
                  onMouseEnter={() =>
                    setHoveredIndex(
                      index,
                    )
                  }
                  onMouseLeave={() =>
                    setHoveredIndex(
                      null,
                    )
                  }
                  onFocus={() =>
                    setHoveredIndex(
                      index,
                    )
                  }
                  onBlur={() =>
                    setHoveredIndex(
                      null,
                    )
                  }
                  aria-label={`${label}: ${formatMetricValue(
                    metricValue,
                  )}`}
                >
                  <span
                    className={`admin-dm-metric-bar ${
                      isEmpty
                        ? "empty"
                        : ""
                    } ${
                      activeIndex ===
                      index
                        ? "active"
                        : ""
                    }`}
                    style={
                      isEmpty
                        ? undefined
                        : {
                            height: `${height}%`,
                          }
                    }
                  />
                </button>
              );
            },
          )}
        </div>

        {activeIndex !== null ? (
          <div
            className="admin-dm-metric-tooltip"
            style={{
              left: `${
                ((activeIndex + 0.5) /
                  safeValues.length) *
                100
              }%`,
            }}
          >
            <div className="admin-dm-metric-tooltip-time">
              Customer base{" "}
              {activeIndex + 1}
            </div>

            <div className="admin-dm-metric-tooltip-row">
              <span className="admin-dm-metric-tooltip-key">
                <span className="admin-dm-metric-tooltip-dot" />
                {label}
              </span>

              <strong>
                {formatMetricValue(
                  safeValues[
                    activeIndex
                  ] ?? 0,
                )}
              </strong>
            </div>
          </div>
        ) : null}

        <div className="admin-dm-metric-axis">
          <span>All bases</span>
          <span>
            {safeValues.length}{" "}
            {safeValues.length === 1
              ? "base"
              : "bases"}
          </span>
        </div>
      </div>
    </div>
  );
}


const adminDmCss = `
.admin-dm-page {
  width:100%;
  min-height:100dvh;
  padding:58px 28px 96px;
  background:#fff;
  color:#181925;
}

.admin-dm-header {
  display:flex;
  align-items:flex-start;
  justify-content:space-between;
  gap:24px;
  margin-bottom:34px;
}

.admin-dm-title {
  margin:0;
  color:#181925;
  font-size:30px;
  line-height:38px;
  font-weight:500;
  letter-spacing:-.04em;
}

.admin-dm-subtitle {
  margin:4px 0 0;
  color:#999;
  font-size:14px;
  line-height:20px;
}

.admin-dm-header-actions {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:8px;
  flex:0 0 auto;
}

.admin-dm-header-link {
  height:32px;
  padding:0 11px;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:#181925;
  font-size:12px;
  line-height:18px;
  font-weight:500;
  box-shadow:0 1px 2px rgba(0,0,0,.025);
  cursor:pointer;
  transition:
    background-color .12s ease,
    border-color .12s ease,
    box-shadow .12s ease;
}

.admin-dm-header-link:hover:not(:disabled) {
  background:#fafafa;
  border-color:rgba(24,25,37,.18);
  box-shadow:0 1px 2px rgba(0,0,0,.04);
}

.admin-dm-header-link:disabled {
  cursor:not-allowed;
  opacity:.45;
}

.admin-dm-dashboard-section {
  width:100%;
}

.admin-dm-summary-row {
  width:100%;
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.admin-dm-summary-copy {
  display:flex;
  align-items:center;
  gap:26px;
  color:#666;
  font-size:16px;
  line-height:22px;
}

.admin-dm-summary-copy strong {
  color:#181925;
  font-weight:500;
}

.admin-dm-summary-actions {
  display:flex;
  align-items:center;
  gap:12px;
}

.admin-dm-live-status {
  display:inline-flex;
  align-items:center;
  gap:7px;
  color:#666;
  font-size:12px;
  line-height:18px;
  white-space:nowrap;
}

.admin-dm-live-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:#ccc;
}

.admin-dm-live-dot.live {
  background:#33c758;
}

.admin-dm-control-switch {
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

.admin-dm-control-switch-button {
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

.admin-dm-control-switch-button:hover,
.admin-dm-control-switch-button.active {
  color:#181925;
}

.admin-dm-control-switch-button:disabled {
  cursor:not-allowed;
  opacity:.45;
}

.admin-dm-control-switch-pill {
  position:absolute;
  z-index:1;
  top:1px;
  width:32px;
  height:30px;
  border-radius:999px;
  background:#fff;
  box-shadow:
    0 1px 1px rgba(0,0,0,.08),
    0 0 0 1px rgba(0,0,0,.04);
  transition:right .2s ease;
}

.admin-dm-control-switch-pill.run {
  right:35px;
}

.admin-dm-control-switch-pill.stop {
  right:1px;
}

.admin-dm-period-pill {
  height:32px;
  display:flex;
  align-items:center;
  padding:0 10px;
  border:1px solid rgba(24,25,37,.12);
  border-radius:7px;
  background:#fff;
  color:#666;
  font-size:12px;
  line-height:18px;
  font-weight:500;
  white-space:nowrap;
}

.admin-dm-metric-scroll {
  width:100%;
  overflow-x:auto;
  overscroll-behavior-x:contain;
  scrollbar-width:none;
  -ms-overflow-style:none;
}

.admin-dm-metric-scroll::-webkit-scrollbar {
  display:none;
}

.admin-dm-metric-grid {
  min-width:max-content;
  width:100%;
  display:flex;
  align-items:stretch;
  gap:0;
}

.admin-dm-metric-card {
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

.admin-dm-metric-card:first-child {
  border-radius:8px 0 0 8px;
}

.admin-dm-metric-card:last-child {
  border-right:1px solid rgba(24,25,37,.105);
  border-radius:0 8px 8px 0;
}

.admin-dm-metric-card-header {
  display:block;
}

.admin-dm-metric-label {
  color:#666;
  font-family:var(--font-mono, SF Mono, Menlo, monospace);
  font-size:10px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.11em;
  text-transform:uppercase;
}

.admin-dm-metric-value {
  margin-top:4px;
  color:#181925;
  font-size:20px;
  line-height:28px;
  font-weight:500;
}

.admin-dm-metric-chart {
  position:relative;
  min-height:0;
  flex:1;
  margin-top:12px;
  overflow:hidden;
  display:flex;
  align-items:flex-end;
}

.admin-dm-metric-bars {
  position:absolute;
  inset:0 0 21px;
  display:flex;
  align-items:flex-end;
  gap:4px;
  padding:22px 12px 0;
}

.admin-dm-metric-bar-hitbox {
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

.admin-dm-metric-bar-hitbox::before {
  content:"";
  position:absolute;
  inset:0 -2px;
  border-radius:3px;
  background:transparent;
  transition:background .12s ease;
}

.admin-dm-metric-bar-hitbox:hover::before,
.admin-dm-metric-bar-hitbox:focus-visible::before {
  background:rgba(24,25,37,.035);
}

.admin-dm-metric-bar {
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

.admin-dm-metric-bar-hitbox:hover .admin-dm-metric-bar,
.admin-dm-metric-bar-hitbox:focus-visible .admin-dm-metric-bar,
.admin-dm-metric-bar.active {
  filter:saturate(1.18) brightness(.93);
}

.admin-dm-metric-bar.empty {
  height:2px !important;
  min-height:2px;
  background:#dff7ec;
}

.admin-dm-metric-empty {
  position:absolute;
  inset:0 0 21px;
  display:flex;
  align-items:center;
  justify-content:center;
  color:#b3b3b3;
  font-size:11px;
  line-height:16px;
  pointer-events:none;
}

.admin-dm-metric-tooltip {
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

.admin-dm-metric-tooltip-time {
  color:#999;
  font-size:10px;
  line-height:14px;
  white-space:nowrap;
}

.admin-dm-metric-tooltip-row {
  margin-top:5px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:12px;
  color:#181925;
  font-size:11px;
  line-height:15px;
  font-weight:500;
}

.admin-dm-metric-tooltip-key {
  display:inline-flex;
  align-items:center;
  gap:6px;
}

.admin-dm-metric-tooltip-dot {
  width:8px;
  height:8px;
  border-radius:2px;
  background:#45cf93;
}

.admin-dm-metric-axis {
  position:absolute;
  left:0;
  right:0;
  bottom:0;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
  padding-top:8px;
  color:#b3b3b3;
  font-family:var(--font-mono, SF Mono, Menlo, monospace);
  font-size:9px;
  line-height:13px;
}

.admin-dm-section {
  margin-top:34px;
}

.admin-dm-section-heading {
  min-height:38px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:18px;
  margin-bottom:14px;
}

.admin-dm-section-title {
  margin:0;
  color:#181925;
  font-size:19px;
  line-height:28px;
  font-weight:500;
  letter-spacing:-.025em;
}

.admin-dm-count {
  color:#999;
  font-size:11px;
  line-height:16px;
}

.admin-dm-best-card {
  width:100%;
  min-height:230px;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.admin-dm-best-list {
  width:100%;
}

.admin-dm-best-head,
.admin-dm-best-row {
  width:100%;
  display:grid;
  grid-template-columns:
    minmax(0,2.2fr)
    minmax(100px,.7fr)
    78px
    78px
    84px
    92px;
  align-items:center;
  column-gap:16px;
  padding:0 16px;
}

.admin-dm-best-head {
  min-height:42px;
  background:#fff;
  color:#999;
  font-size:11px;
  line-height:16px;
}

.admin-dm-best-row {
  min-height:46px;
  border-top:1px solid rgba(24,25,37,.055);
  background:#fff;
  color:#666;
  font-size:12px;
  line-height:18px;
  text-align:left;
  cursor:pointer;
  transition:background .12s ease;
}

.admin-dm-best-row:hover {
  background:#fafafa;
}

.admin-dm-best-title {
  min-width:0;
  display:flex;
  align-items:center;
  gap:10px;
  overflow:hidden;
  color:#181925;
  font-weight:500;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.admin-dm-best-title b {
  width:20px;
  height:20px;
  flex:0 0 auto;
  display:inline-flex;
  align-items:center;
  justify-content:center;
  border-radius:5px;
  background:#f5f5f5;
  color:#999;
  font-size:10px;
  font-weight:500;
}

.admin-dm-best-empty {
  min-height:230px;
  display:flex;
  flex-direction:column;
  align-items:center;
  justify-content:center;
  gap:6px;
  color:#999;
  text-align:center;
}

.admin-dm-best-empty-icon {
  width:28px;
  height:28px;
  display:flex;
  align-items:center;
  justify-content:center;
  border:1px solid rgba(24,25,37,.10);
  border-radius:8px;
  color:#999;
  font-size:14px;
}

.admin-dm-best-empty strong {
  margin-top:4px;
  color:#181925;
  font-size:13px;
  line-height:18px;
  font-weight:500;
}

.admin-dm-best-empty span {
  max-width:430px;
  color:#999;
  font-size:12px;
  line-height:18px;
}

.admin-dm-bases-heading {
  display:flex;
  align-items:flex-end;
  justify-content:space-between;
  gap:16px;
}

.admin-dm-toolbar {
  margin:14px 0 12px;
  display:flex;
  align-items:center;
  justify-content:space-between;
  gap:16px;
}

.admin-dm-search-wrap {
  position:relative;
  width:256px;
}

.admin-dm-search-icon {
  position:absolute;
  left:10px;
  top:50%;
  width:14px;
  height:14px;
  transform:translateY(-50%);
  color:#999;
  pointer-events:none;
}

.admin-dm-search {
  width:100%;
  height:30px;
  padding:0 10px 0 31px;
  border:0;
  border-radius:7px;
  outline:none;
  background:#f5f5f5;
  color:#181925;
  font-size:12px;
  line-height:18px;
}

.admin-dm-search::placeholder {
  color:#b3b3b3;
}

.admin-dm-search:focus {
  box-shadow:0 0 0 1px rgba(24,25,37,.10);
}

.admin-dm-global-controls {
  display:flex;
  align-items:center;
  gap:10px;
}

.admin-dm-global-label {
  color:#999;
  font-size:11px;
  line-height:16px;
  white-space:nowrap;
}

.admin-dm-control-error {
  margin:-4px 0 12px;
  color:#c84a4a;
  font-size:11px;
  line-height:16px;
}

.admin-dm-table {
  width:100%;
  overflow:hidden;
  border:1px solid rgba(24,25,37,.11);
  border-radius:8px;
  background:#fff;
  box-shadow:0 1px 2px rgba(0,0,0,.02);
}

.admin-dm-table-head,
.admin-dm-row {
  width:100%;
  display:grid;
  grid-template-columns:
    minmax(190px,1.55fr)
    minmax(105px,.7fr)
    minmax(92px,.6fr)
    64px
    64px
    78px
    82px
    82px
    76px;
  align-items:center;
  column-gap:14px;
  padding:0 14px;
}

.admin-dm-table-head {
  min-height:38px;
  background:#fafafa;
  color:#999;
  font-family:var(--font-mono, SF Mono, Menlo, monospace);
  font-size:9px;
  line-height:14px;
  font-weight:600;
  letter-spacing:.07em;
  text-transform:uppercase;
}

.admin-dm-row {
  min-height:46px;
  border:0;
  background:#fff;
  color:#666;
  font-size:12px;
  line-height:18px;
  text-align:left;
  cursor:pointer;
  outline:none;
  transition:background .12s ease;
}

.admin-dm-row:hover,
.admin-dm-row:focus-visible {
  background:#fafafa;
}

.admin-dm-name {
  min-width:0;
  overflow:hidden;
  color:#181925;
  font-size:13px;
  line-height:18px;
  font-weight:500;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.admin-dm-muted {
  min-width:0;
  overflow:hidden;
  color:#999;
  text-overflow:ellipsis;
  white-space:nowrap;
}

.admin-dm-status {
  width:max-content;
  max-width:100%;
  min-height:24px;
  padding:0 8px 0 5px;
  display:inline-flex;
  align-items:center;
  gap:5px;
  border:1px solid rgba(24,25,37,.10);
  border-radius:6px;
  background:#fff;
  color:#666;
  font-size:11px;
  line-height:16px;
  text-transform:capitalize;
}

.admin-dm-status-dot {
  width:7px;
  height:7px;
  border-radius:999px;
  background:#b3b3b3;
}

.admin-dm-status-dot.live {
  background:#33c758;
}

.admin-dm-number {
  color:#666;
  font-size:12px;
  line-height:18px;
  font-variant-numeric:tabular-nums;
}

.admin-dm-last-active {
  color:#999;
  text-align:right;
  font-family:var(--font-mono, SF Mono, Menlo, monospace);
  font-size:10px;
  line-height:16px;
}

.admin-dm-row-control {
  display:flex;
  justify-content:flex-end;
}

.admin-dm-empty {
  padding:44px 20px;
  color:#999;
  font-size:13px;
  line-height:20px;
  text-align:center;
}

@media (max-width:1120px) {
  .admin-dm-page {
    padding-left:22px;
    padding-right:22px;
  }

  .admin-dm-table {
    overflow-x:auto;
  }

  .admin-dm-table-head,
  .admin-dm-row {
    min-width:980px;
  }

  .admin-dm-best-head,
  .admin-dm-best-row {
    min-width:760px;
  }

  .admin-dm-best-card {
    overflow-x:auto;
  }
}

@media (max-width:767px) {
  .admin-dm-page {
    padding-inline:16px;
  }

  .admin-dm-header {
    flex-direction:column;
  }

  .admin-dm-header-actions {
    width:100%;
    justify-content:flex-start;
  }

  .admin-dm-summary-row {
    align-items:flex-start;
    flex-direction:column;
  }

  .admin-dm-summary-copy {
    flex-direction:column;
    align-items:flex-start;
    gap:4px;
  }

  .admin-dm-summary-actions {
    width:100%;
    justify-content:space-between;
  }

  .admin-dm-toolbar {
    align-items:flex-start;
    flex-direction:column;
  }

  .admin-dm-search-wrap {
    width:100%;
  }
}
`;

function AdminDmOutreachOverview() {
  const router = useRouter();
  const {
    user,
    isInternalAdmin,
    enterCustomerBase,
  } = useWorkspace();

  const [rows, setRows] =
    useState<AdminDmOutreachRow[]>([]);
  const [loading, setLoading] =
    useState(true);
  const [error, setError] =
    useState("");
  const [search, setSearch] =
    useState("");
  const [savingCampaignId, setSavingCampaignId] =
    useState("");
  const [controlError, setControlError] =
    useState("");
  const [campaignModalOpen, setCampaignModalOpen] =
    useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] =
    useState(0);
  const [adminRefreshKey, setAdminRefreshKey] =
    useState(0);
  const [adminBaseOptions, setAdminBaseOptions] =
    useState<CampaignBaseOption[]>([]);

  useEffect(() => {
    let cancelled = false;

    if (!isInternalAdmin) {
      setRows([]);
      setAdminBaseOptions([]);
      setLoading(false);
      return;
    }

    const loadAllDmOutreach = async () => {
      setLoading(true);
      setError("");

      try {
        const organisationSnapshot =
          await getDocs(
            collection(
              db,
              "Organisation",
            ),
          );

        const nextRows: AdminDmOutreachRow[] = [];
        const nextBaseOptions: CampaignBaseOption[] = [];

        for (
          const organisationDocument of
            organisationSnapshot.docs
        ) {
          const nextOrganisationId =
            organisationDocument.id;

          const organisationData =
            organisationDocument.data() as Record<
              string,
              unknown
            >;

          const workspaceSnapshot =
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
              workspaceSnapshot.docs
          ) {
            const nextWorkspaceId =
              workspaceDocument.id;

            const workspaceData =
              workspaceDocument.data() as Record<
                string,
                unknown
              >;

            const companyName =
              adminDmCompanyName(
                workspaceData,
                organisationData,
                nextWorkspaceId,
              );

            nextBaseOptions.push({
              organisationId:
                nextOrganisationId,
              workspaceId:
                nextWorkspaceId,
              name:
                companyName,
              email:
                cleanDashboardString(
                  workspaceData.ownerEmail,
                ) ||
                cleanDashboardString(
                  workspaceData.pendingOwnerEmail,
                ) ||
                cleanDashboardString(
                  organisationData.ownerEmail,
                ),
              country:
                cleanDashboardString(
                  workspaceData.country,
                ) ||
                cleanDashboardString(
                  organisationData.country,
                ),
            });

            const [
              campaignsSnapshot,
              workspaceLeadsSnapshot,
            ] =
              await Promise.all([
                getDocs(
                  collection(
                    db,
                    "Organisation",
                    nextOrganisationId,
                    "WorkSpace",
                    nextWorkspaceId,
                    "Campaigns",
                  ),
                ),
                getDocs(
                  collection(
                    db,
                    "Organisation",
                    nextOrganisationId,
                    "WorkSpace",
                    nextWorkspaceId,
                    "Leads",
                  ),
                ),
              ]);

            const workspaceSentLeadIdsByCampaign =
              new Map<
                string,
                Set<string>
              >();

            workspaceLeadsSnapshot.docs.forEach(
              (leadDocument) => {
                const data =
                  leadDocument.data() as Record<
                    string,
                    unknown
                  >;

                const status =
                  normalizeCustomerOutreachStatus(
                    data.outreachStatus,
                  );

                const successful =
                  dashboardToMillis(
                    data.outreachSentAt ||
                      data.sentAt ||
                      data.lastOutreachAt ||
                      data.linkedinInviteSentAt ||
                      data.connectionRequestSentAt ||
                      data.inviteSentAt ||
                      data.requestedAt,
                  ) > 0 ||
                  isCustomerVisibleOutreachSentStatus(
                    status,
                  );

                if (!successful) {
                  return;
                }

                const campaignId =
                  cleanDashboardString(
                    data.campaignId,
                  ) ||
                  cleanDashboardString(
                    data.everContactedCampaignId,
                  );

                if (!campaignId) {
                  return;
                }

                const ids =
                  workspaceSentLeadIdsByCampaign.get(
                    campaignId,
                  ) ||
                  new Set<string>();

                ids.add(
                  leadDocument.id,
                );

                workspaceSentLeadIdsByCampaign.set(
                  campaignId,
                  ids,
                );
              },
            );

            for (
              const campaignDocument of
              campaignsSnapshot.docs
            ) {
              const campaign =
                toDashboardCampaign(
                  campaignDocument.id,
                  campaignDocument.data() as Record<
                    string,
                    unknown
                  >,
                );

              const [
                campaignLeadsSnapshot,
                campaignOutreachSnapshot,
              ] =
                await Promise.all([
                  getDocs(
                    collection(
                      db,
                      "Organisation",
                      nextOrganisationId,
                      "WorkSpace",
                      nextWorkspaceId,
                      "Campaigns",
                      campaign.id,
                      "Leads",
                    ),
                  ),
                  getDocs(
                    collection(
                      db,
                      "Organisation",
                      nextOrganisationId,
                      "WorkSpace",
                      nextWorkspaceId,
                      "Campaigns",
                      campaign.id,
                      "Outreach",
                    ),
                  ),
                ]);

              const canonicalSentLeadIds =
                new Set<string>(
                  workspaceSentLeadIdsByCampaign.get(
                    campaign.id,
                  ) ||
                    [],
                );

              campaignLeadsSnapshot.docs.forEach(
                (leadDocument) => {
                  const data =
                    leadDocument.data() as Record<
                      string,
                      unknown
                    >;

                  const successful =
                    dashboardToMillis(
                      data.outreachSentAt ||
                        data.sentAt ||
                        data.lastOutreachAt ||
                        data.linkedinInviteSentAt ||
                        data.connectionRequestSentAt ||
                        data.inviteSentAt ||
                        data.requestedAt,
                    ) > 0 ||
                    isCustomerVisibleOutreachSentStatus(
                      data.outreachStatus,
                    );

                  if (successful) {
                    canonicalSentLeadIds.add(
                      leadDocument.id,
                    );
                  }
                },
              );

              campaignOutreachSnapshot.docs.forEach(
                (outreachDocument) => {
                  const data =
                    outreachDocument.data() as Record<
                      string,
                      unknown
                    >;

                  if (
                    !isCustomerVisibleOutreachSentStatus(
                      data.status ||
                        data.outreachStatus,
                    )
                  ) {
                    return;
                  }

                  canonicalSentLeadIds.add(
                    cleanDashboardString(
                      data.leadId,
                    ) ||
                      outreachDocument.id,
                  );
                },
              );

              const hasCanonicalEvidence =
                campaignLeadsSnapshot.size >
                  0 ||
                campaignOutreachSnapshot.size >
                  0 ||
                (
                  workspaceSentLeadIdsByCampaign.get(
                    campaign.id,
                  )?.size ||
                  0
                ) > 0;

              const canonicalSent =
                hasCanonicalEvidence
                  ? canonicalSentLeadIds.size
                  : campaign.dmsSent;

              nextRows.push({
                id:
                  `${nextOrganisationId}:${nextWorkspaceId}:${campaign.id}`,
                organisationId:
                  nextOrganisationId,
                workspaceId:
                  nextWorkspaceId,
                companyName,
                campaignId:
                  campaign.id,
                campaignName:
                  campaign.name,
                status:
                  campaign.status,
                active:
                  campaign.active,
                sent:
                  canonicalSent,
                replies:
                  campaign.replies,
                interested:
                  campaign.interested,
                updatedAtMs:
                  campaign.updatedAtMs,
              });
            }
          }
        }

        nextRows.sort(
          (first, second) =>
            second.updatedAtMs -
              first.updatedAtMs ||
            first.companyName.localeCompare(
              second.companyName,
            ),
        );

        nextBaseOptions.sort(
          (first, second) =>
            first.name.localeCompare(
              second.name,
            ),
        );

        if (!cancelled) {
          setRows(nextRows);
          setAdminBaseOptions(
            nextBaseOptions,
          );
        }
      } catch (loadError) {
        console.error(
          "[Bantico Admin DM Outreach] Could not load all customer outreach:",
          loadError,
        );

        if (!cancelled) {
          setRows([]);
          setAdminBaseOptions([]);
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Could not load DM outreach.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadAllDmOutreach();

    return () => {
      cancelled = true;
    };
  }, [
    isInternalAdmin,
    adminRefreshKey,
  ]);

  const baseRows =
    useMemo(() => {
      const groups =
        new Map<
          string,
          AdminDmOutreachBaseRow
        >();

      rows.forEach((row) => {
        const baseId =
          `${row.organisationId}:${row.workspaceId}`;

        const current =
          groups.get(baseId);

        if (!current) {
          groups.set(
            baseId,
            {
              id: baseId,
              organisationId:
                row.organisationId,
              workspaceId:
                row.workspaceId,
              companyName:
                row.companyName,
              campaigns: [row],
              campaignCount: 1,
              activeCampaignCount:
                row.active ? 1 : 0,
              sent: row.sent,
              replies: row.replies,
              interested:
                row.interested,
              updatedAtMs:
                row.updatedAtMs,
              running: row.active,
            },
          );

          return;
        }

        current.campaigns.push(row);
        current.campaignCount += 1;
        current.activeCampaignCount +=
          row.active ? 1 : 0;
        current.sent += row.sent;
        current.replies += row.replies;
        current.interested +=
          row.interested;
        current.updatedAtMs =
          Math.max(
            current.updatedAtMs,
            row.updatedAtMs,
          );
        current.running =
          current.running ||
          row.active;
      });

      return Array.from(
        groups.values(),
      ).sort(
        (first, second) =>
          second.updatedAtMs -
            first.updatedAtMs ||
          first.companyName.localeCompare(
            second.companyName,
          ),
      );
    }, [rows]);

  const filteredBaseRows =
    useMemo(() => {
      const normalized =
        search.trim().toLowerCase();

      if (!normalized) {
        return baseRows;
      }

      return baseRows.filter(
        (base) =>
          base.companyName
            .toLowerCase()
            .includes(normalized),
      );
    }, [baseRows, search]);

  const totals =
    useMemo(() => {
      const sent =
        baseRows.reduce(
          (total, base) =>
            total + base.sent,
          0,
        );

      const replies =
        baseRows.reduce(
          (total, base) =>
            total + base.replies,
          0,
        );

      const interested =
        baseRows.reduce(
          (total, base) =>
            total +
            base.interested,
          0,
        );

      const activeCampaigns =
        baseRows.reduce(
          (total, base) =>
            total +
            base.activeCampaignCount,
          0,
        );

      const activeBases =
        baseRows.filter(
          (base) =>
            base.running ||
            base.sent > 0 ||
            base.replies > 0 ||
            base.interested > 0,
        ).length;

      const replyRate =
        sent > 0
          ? (replies / sent) * 100
          : 0;

      return {
        sent,
        replies,
        interested,
        activeCampaigns,
        activeBases,
        replyRate,
      };
    }, [baseRows]);

  const setBaseOutreach = async (
    event: React.MouseEvent<HTMLButtonElement>,
    base: AdminDmOutreachBaseRow,
    nextActive: boolean,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (savingCampaignId) {
      return;
    }

    setSavingCampaignId(base.id);
    setControlError("");

    try {
      const campaignsToUpdate =
        base.campaigns.filter(
          (campaign) =>
            nextActive
              ? campaign.status !==
                  "completed" &&
                !campaign.active
              : campaign.active,
        );

      await Promise.all(
        campaignsToUpdate.map(
          (campaign) =>
            updateDoc(
              doc(
                db,
                "Organisation",
                campaign.organisationId,
                "WorkSpace",
                campaign.workspaceId,
                "Campaigns",
                campaign.campaignId,
              ),
              {
                status:
                  nextActive
                    ? "active"
                    : "paused",
                active:
                  nextActive,
                automationEnabled:
                  nextActive,
                outreachEnabled:
                  nextActive,
                updatedAt:
                  serverTimestamp(),
              },
            ),
        ),
      );

      setRows(
        (current) =>
          current.map(
            (campaign) => {
              if (
                campaign.organisationId !==
                  base.organisationId ||
                campaign.workspaceId !==
                  base.workspaceId
              ) {
                return campaign;
              }

              if (
                nextActive &&
                campaign.status ===
                  "completed"
              ) {
                return campaign;
              }

              if (
                !nextActive &&
                !campaign.active
              ) {
                return campaign;
              }

              return {
                ...campaign,
                status:
                  nextActive
                    ? "active"
                    : "paused",
                active:
                  nextActive,
                updatedAtMs:
                  Date.now(),
              };
            },
          ),
      );

      if (nextActive) {
        const currentUser =
          auth.currentUser;

        if (currentUser) {
          const startedCampaigns =
            campaignsToUpdate.filter(
              (campaign) =>
                campaign.status !==
                "completed",
            );

          await Promise.allSettled(
            startedCampaigns.map(
              (campaign) =>
                callAdminRunRedditCampaignOutreachNow(
                  currentUser,
                  campaign.organisationId,
                  campaign.workspaceId,
                  campaign.campaignId,
                ),
            ),
          );
        }
      }
    } catch (saveError) {
      console.error(
        "[Bantico Admin DM Outreach] Could not update base outreach:",
        saveError,
      );

      setControlError(
        saveError instanceof Error
          ? saveError.message
          : "Could not update base outreach.",
      );
    } finally {
      setSavingCampaignId("");
    }
  };

  const allOutreachRunning =
    baseRows.length > 0 &&
    baseRows.some(
      (base) => base.running,
    );

  const setAllOutreach = async (
    event: React.MouseEvent<HTMLButtonElement>,
    nextActive: boolean,
  ) => {
    event.preventDefault();
    event.stopPropagation();

    if (
      savingCampaignId ||
      baseRows.length === 0
    ) {
      return;
    }

    setSavingCampaignId(
      "__all__",
    );
    setControlError("");

    try {
      const campaignsToUpdate =
        rows.filter(
          (campaign) =>
            nextActive
              ? campaign.status !==
                  "completed" &&
                !campaign.active
              : campaign.active,
        );

      await Promise.all(
        campaignsToUpdate.map(
          (campaign) =>
            updateDoc(
              doc(
                db,
                "Organisation",
                campaign.organisationId,
                "WorkSpace",
                campaign.workspaceId,
                "Campaigns",
                campaign.campaignId,
              ),
              {
                status:
                  nextActive
                    ? "active"
                    : "paused",
                active:
                  nextActive,
                automationEnabled:
                  nextActive,
                outreachEnabled:
                  nextActive,
                updatedAt:
                  serverTimestamp(),
              },
            ),
        ),
      );

      setRows(
        (current) =>
          current.map(
            (campaign) => {
              if (
                nextActive &&
                campaign.status ===
                  "completed"
              ) {
                return campaign;
              }

              if (
                !nextActive &&
                !campaign.active
              ) {
                return campaign;
              }

              return {
                ...campaign,
                status:
                  nextActive
                    ? "active"
                    : "paused",
                active:
                  nextActive,
                updatedAtMs:
                  Date.now(),
              };
            },
          ),
      );

      if (nextActive) {
        const currentUser =
          auth.currentUser;

        if (currentUser) {
          await Promise.allSettled(
            campaignsToUpdate.map(
              (campaign) =>
                callAdminRunRedditCampaignOutreachNow(
                  currentUser,
                  campaign.organisationId,
                  campaign.workspaceId,
                  campaign.campaignId,
                ),
            ),
          );
        }
      }
    } catch (saveError) {
      console.error(
        "[Bantico Admin DM Outreach] Could not update all outreach:",
        saveError,
      );

      setControlError(
        saveError instanceof Error
          ? saveError.message
          : "Could not update all outreach.",
      );
    } finally {
      setSavingCampaignId("");
    }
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
    (base: AdminDmOutreachBaseRow) => {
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

      router.push("/dm-outreach");
    };


  const bestPerformingBases =
    useMemo(
      () =>
        [...baseRows]
          .filter(
            (base) =>
              base.sent > 0 ||
              base.replies > 0 ||
              base.interested > 0,
          )
          .sort(
            (first, second) => {
              const firstRate =
                first.sent > 0
                  ? first.replies /
                    first.sent
                  : 0;

              const secondRate =
                second.sent > 0
                  ? second.replies /
                    second.sent
                  : 0;

              return (
                second.interested -
                  first.interested ||
                second.replies -
                  first.replies ||
                secondRate -
                  firstRate ||
                second.sent -
                  first.sent
              );
            },
          )
          .slice(0, 5),
      [baseRows],
    );

  const replyRateLabel =
    `${totals.replyRate.toFixed(
      totals.replyRate % 1 === 0
        ? 0
        : 1,
    )}%`;



  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html: adminDmCss,
        }}
      />

      <main className="admin-dm-page">
        <header className="admin-dm-header">
          <div>
            <h1 className="admin-dm-title">
              DM Outreach
            </h1>

            <p className="admin-dm-subtitle">
              Run Reddit DM campaigns and see what is performing.
            </p>
          </div>

          <div className="admin-dm-header-actions">
            <button
              type="button"
              className="admin-dm-header-link"
              onClick={openCampaignModal}
              disabled={
                !user ||
                !isInternalAdmin
              }
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 14 14"
                fill="none"
                aria-hidden="true"
                style={{
                  marginRight: 6,
                }}
              >
                <path
                  d="M7 2.5V11.5M2.5 7H11.5"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
             Create DM-Campaign
            </button>
          </div>
        </header>

        <section className="admin-dm-dashboard-section">
          <div className="admin-dm-summary-row">
            <div className="admin-dm-summary-copy">
              <span>
                <strong>
                  {baseRows.length}
                </strong>{" "}
                Customer bases
              </span>

              <span>
                <strong>
                  {replyRateLabel}
                </strong>{" "}
                Reply rate
              </span>
            </div>

            <div className="admin-dm-summary-actions">
              <div className="admin-dm-live-status">
                <span
                  className={`admin-dm-live-dot ${
                    allOutreachRunning
                      ? "live"
                      : ""
                  }`}
                  aria-hidden="true"
                />
                {allOutreachRunning
                  ? "Running"
                  : "Stopped"}
              </div>

              <div
                className="admin-dm-control-switch"
                role="group"
                aria-label="All company outreach control"
              >
                <span
                  className={`admin-dm-control-switch-pill ${
                    allOutreachRunning
                      ? "run"
                      : "stop"
                  }`}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  className={`admin-dm-control-switch-button ${
                    allOutreachRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingCampaignId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllOutreach(
                      event,
                      true,
                    )
                  }
                  aria-pressed={
                    allOutreachRunning
                  }
                  aria-label="Start outreach for all companies"
                  title="Start outreach for all companies"
                >
                  <Play
                    className="h-[14px] w-[14px]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className={`admin-dm-control-switch-button ${
                    !allOutreachRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingCampaignId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllOutreach(
                      event,
                      false,
                    )
                  }
                  aria-pressed={
                    !allOutreachRunning
                  }
                  aria-label="Stop outreach for all companies"
                  title="Stop outreach for all companies"
                >
                  <Square
                    className="h-[13px] w-[13px]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>
              </div>

              <div className="admin-dm-period-pill">
                All time
              </div>
            </div>
          </div>

          <div className="admin-dm-metric-scroll">
            <div className="admin-dm-metric-grid">
              <AdminDmMetricCard
                label="ACTIVE CAMPAIGNS"
                value={totals.activeCampaigns}
                values={baseRows.map(
                  (base) =>
                    base.activeCampaignCount,
                )}
              />

              <AdminDmMetricCard
                label="OUTREACH SENT"
                value={totals.sent}
                values={baseRows.map(
                  (base) => base.sent,
                )}
              />

              <AdminDmMetricCard
                label="REPLIES"
                value={totals.replies}
                values={baseRows.map(
                  (base) => base.replies,
                )}
              />

              <AdminDmMetricCard
                label="INTERESTED"
                value={totals.interested}
                values={baseRows.map(
                  (base) =>
                    base.interested,
                )}
              />

              <AdminDmMetricCard
                label="REPLY RATE"
                value={replyRateLabel}
                valueSuffix="%"
                values={baseRows.map(
                  (base) =>
                    base.sent > 0
                      ? (base.replies /
                          base.sent) *
                        100
                      : 0,
                )}
              />
            </div>
          </div>
        </section>

        <section className="admin-dm-section">
          <div className="admin-dm-section-heading">
            <h2 className="admin-dm-section-title">
              Best performing
            </h2>
          </div>

          <div className="admin-dm-best-card">
            {bestPerformingBases.length === 0 ? (
              <div className="admin-dm-best-empty">
                <div className="admin-dm-best-empty-icon">
                  ↗
                </div>

                <strong>
                  Waiting for engagement
                </strong>

                <span>
                  Performance will appear here once DM campaigns send outreach and receive replies.
                </span>
              </div>
            ) : (
              <div className="admin-dm-best-list">
                <div className="admin-dm-best-head">
                  <span>Base</span>
                  <span>Campaigns</span>
                  <span>Sent</span>
                  <span>Replies</span>
                  <span>Interested</span>
                  <span>Reply rate</span>
                </div>

                {bestPerformingBases.map(
                  (base, index) => {
                    const baseReplyRate =
                      base.sent > 0
                        ? (base.replies /
                            base.sent) *
                          100
                        : 0;

                    return (
                      <button
                        type="button"
                        key={base.id}
                        className="admin-dm-best-row"
                        onClick={() =>
                          openBase(base)
                        }
                      >
                        <span className="admin-dm-best-title">
                          <b>{index + 1}</b>
                          {base.companyName}
                        </span>

                        <span>
                          {base.campaignCount}
                        </span>

                        <span>
                          {base.sent}
                        </span>

                        <span>
                          {base.replies}
                        </span>

                        <span>
                          {base.interested}
                        </span>

                        <span>
                          {baseReplyRate.toFixed(
                            baseReplyRate %
                              1 ===
                            0
                              ? 0
                              : 1,
                          )}
                          %
                        </span>
                      </button>
                    );
                  },
                )}
              </div>
            )}
          </div>
        </section>

        <section className="admin-dm-section">
          <div className="admin-dm-bases-heading">
            <h2 className="admin-dm-section-title">
              Customer bases
            </h2>

            <span className="admin-dm-count">
              {filteredBaseRows.length}{" "}
              {filteredBaseRows.length === 1
                ? "base"
                : "bases"}
            </span>
          </div>

          <div className="admin-dm-toolbar">
            <div className="admin-dm-search-wrap">
              <Search
                className="admin-dm-search-icon"
                aria-hidden="true"
              />

              <input
                className="admin-dm-search"
                value={search}
                onChange={(event) =>
                  setSearch(
                    event.target.value,
                  )
                }
                placeholder=""
                aria-label="Search DM outreach"
              />
            </div>

            <div className="admin-dm-global-controls">
              <span className="admin-dm-global-label">
                All companies
              </span>

              <div
                className="admin-dm-control-switch"
                role="group"
                aria-label="All company outreach control"
              >
                <span
                  className={`admin-dm-control-switch-pill ${
                    allOutreachRunning
                      ? "run"
                      : "stop"
                  }`}
                  aria-hidden="true"
                />

                <button
                  type="button"
                  className={`admin-dm-control-switch-button ${
                    allOutreachRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingCampaignId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllOutreach(
                      event,
                      true,
                    )
                  }
                  aria-pressed={
                    allOutreachRunning
                  }
                  aria-label="Start outreach for all companies"
                  title="Start outreach for all companies"
                >
                  <Play
                    className="h-[14px] w-[14px]"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                </button>

                <button
                  type="button"
                  className={`admin-dm-control-switch-button ${
                    !allOutreachRunning
                      ? "active"
                      : ""
                  }`}
                  disabled={
                    savingCampaignId ===
                    "__all__"
                  }
                  onClick={(event) =>
                    void setAllOutreach(
                      event,
                      false,
                    )
                  }
                  aria-pressed={
                    !allOutreachRunning
                  }
                  aria-label="Stop outreach for all companies"
                  title="Stop outreach for all companies"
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

          {controlError ? (
            <div className="admin-dm-control-error">
              {controlError}
            </div>
          ) : null}

          <div className="admin-dm-table">
            <div className="admin-dm-table-head">
              <span>Base</span>
              <span>Campaigns</span>
              <span>Status</span>
              <span>Sent</span>
              <span>Replies</span>
              <span>Interested</span>
              <span>Reply rate</span>
              <span>Last active</span>
              <span>Control</span>
            </div>

            {loading ? (
              <div className="admin-dm-empty">
                Loading DM outreach…
              </div>
            ) : error ? (
              <div className="admin-dm-empty">
                {error}
              </div>
            ) : filteredBaseRows.length ===
              0 ? (
              <div className="admin-dm-empty">
                No customer bases with DM outreach found.
              </div>
            ) : (
              filteredBaseRows.map(
                (base) => {
                  const baseReplyRate =
                    base.sent > 0
                      ? (base.replies /
                          base.sent) *
                        100
                      : 0;

                  return (
                    <div
                      className="admin-dm-row"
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
                          event.key ===
                            " "
                        ) {
                          event.preventDefault();
                          openBase(base);
                        }
                      }}
                    >
                      <span className="admin-dm-name">
                        {base.companyName}
                      </span>

                      <span className="admin-dm-muted">
                        {base.campaignCount}{" "}
                        {base.campaignCount ===
                        1
                          ? "campaign"
                          : "campaigns"}
                      </span>

                      <span className="admin-dm-status">
                        <span
                          className={`admin-dm-status-dot ${
                            base.running
                              ? "live"
                              : ""
                          }`}
                        />
                        {base.running
                          ? "Running"
                          : "Stopped"}
                      </span>

                      <span className="admin-dm-number">
                        {base.sent}
                      </span>

                      <span className="admin-dm-number">
                        {base.replies}
                      </span>

                      <span className="admin-dm-number">
                        {base.interested}
                      </span>

                      <span className="admin-dm-number">
                        {baseReplyRate.toFixed(
                          baseReplyRate %
                            1 ===
                          0
                            ? 0
                            : 1,
                        )}
                        %
                      </span>

                      <span className="admin-dm-last-active">
                        {formatAdminDmAge(
                          base.updatedAtMs,
                        )}
                      </span>

                      <div
                        className="admin-dm-row-control"
                        onClick={(event) =>
                          event.stopPropagation()
                        }
                      >
                        <div
                          className="admin-dm-control-switch"
                          role="group"
                          aria-label={`${base.companyName} outreach control`}
                        >
                          <span
                            className={`admin-dm-control-switch-pill ${
                              base.running
                                ? "run"
                                : "stop"
                            }`}
                            aria-hidden="true"
                          />

                          <button
                            type="button"
                            className={`admin-dm-control-switch-button ${
                              base.running
                                ? "active"
                                : ""
                            }`}
                            disabled={
                              savingCampaignId ===
                              base.id
                            }
                            onClick={(event) =>
                              void setBaseOutreach(
                                event,
                                base,
                                true,
                              )
                            }
                            aria-pressed={
                              base.running
                            }
                            aria-label={`Start outreach for ${base.companyName}`}
                            title={`Start outreach for ${base.companyName}`}
                          >
                            <Play
                              className="h-[14px] w-[14px]"
                              strokeWidth={1.8}
                              aria-hidden="true"
                            />
                          </button>

                          <button
                            type="button"
                            className={`admin-dm-control-switch-button ${
                              !base.running
                                ? "active"
                                : ""
                            }`}
                            disabled={
                              savingCampaignId ===
                              base.id
                            }
                            onClick={(event) =>
                              void setBaseOutreach(
                                event,
                                base,
                                false,
                              )
                            }
                            aria-pressed={
                              !base.running
                            }
                            aria-label={`Stop outreach for ${base.companyName}`}
                            title={`Stop outreach for ${base.companyName}`}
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
                  );
                },
              )
            )}
          </div>
        </section>
      </main>

      <CreateCampaignModal
        open={campaignModalOpen}
        hasCampaigns={
          rows.length > 0
        }
        canEdit={
          Boolean(user) &&
          isInternalAdmin
        }
        user={
          user || null
        }
        organisationId=""
        workspaceId=""
        workspaceReady={
          adminBaseOptions.length > 0
        }
        allowBaseSelection
        baseOptions={
          adminBaseOptions
        }
        resetKey={
          campaignModalResetKey
        }
        onClose={
          closeCampaignModal
        }
        onCreated={() => {
          closeCampaignModal();
          setAdminRefreshKey(
            (current) =>
              current + 1,
          );
          setCampaignModalResetKey(
            (current) =>
              current + 1,
          );
        }}
      />
    </>
  );

}


function CustomerDmOutreachPage() {
  const {
    user,
    loading: workspaceContextLoading,
    organisationId,
    workspaceId,
    isInternalAdmin,
    isAdminCustomerMode,
  } = useWorkspace();

  const [period, setPeriod] = useState("Today");
  const [acquisitionRunning, setAcquisitionRunning] = useState(true);
  const [periodOpen, setPeriodOpen] = useState(false);
  const [campaignModalOpen, setCampaignModalOpen] = useState(false);
  const [campaignModalResetKey, setCampaignModalResetKey] = useState(0);
  const [campaignSearch, setCampaignSearch] = useState("");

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
    dashboardPayments,
    setDashboardPayments,
  ] = useState<
    DashboardPayment[]
  >([]);

  const [
    dashboardChatActivity,
    setDashboardChatActivity,
  ] = useState<
    Record<string, DashboardChatActivity>
  >({});

  const [role, setRole] = useState("");

  useEffect(() => {
    let cancelled = false;

    if (
      workspaceContextLoading ||
      !user ||
      !organisationId ||
      !workspaceId
    ) {
      setRole("");
      return () => {
        cancelled = true;
      };
    }

    /*
     * The selected Organisation/WorkSpace comes ONLY from WorkspaceContext.
     * In internal-admin customer mode, the admin is allowed to operate the
     * selected customer base without becoming its owner/member.
     */
    if (
      isInternalAdmin &&
      isAdminCustomerMode
    ) {
      setRole("admin");
      return () => {
        cancelled = true;
      };
    }

    const resolveSelectedWorkspaceRole = async () => {
      try {
        const workspaceRef = doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        );

        const workspaceSnap =
          await getDoc(workspaceRef);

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

        let resolvedRole = "";

        if (
          String(
            workspaceData.ownerUid || "",
          ) === user.uid
        ) {
          resolvedRole = "owner";
        } else {
          const personRef = doc(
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

          if (personSnap.exists()) {
            const personData =
              personSnap.data() as Record<
                string,
                unknown
              >;

            const active =
              personData.active !== false &&
              String(
                personData.status || "",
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

        if (!cancelled) {
          setRole(resolvedRole);
        }
      } catch (error) {
        console.error(
          "Failed to resolve selected Bantico workspace role:",
          {
            error,
            organisationId,
            workspaceId,
            userUid: user.uid,
          },
        );

        if (!cancelled) {
          setRole("");
        }
      }
    };

    void resolveSelectedWorkspaceRole();

    return () => {
      cancelled = true;
    };
  }, [
    user?.uid,
    workspaceContextLoading,
    organisationId,
    workspaceId,
    isInternalAdmin,
    isAdminCustomerMode,
  ]);

  const canEdit =
    role === "owner" ||
    role === "admin" ||
    role === "member";

  const workspaceReady = Boolean(
    !workspaceContextLoading &&
      user &&
      organisationId &&
      workspaceId &&
      canEdit
  );

  const leadDiscoveryReady = Boolean(
    !workspaceContextLoading &&
      user &&
      organisationId &&
      workspaceId
  );

  /*
   * Never leave one customer's data visible while WorkspaceContext switches
   * to another customer base.
   */
  useEffect(() => {
    setDashboardLeads([]);
    setDashboardLeadsError("");
    setDashboardLeadsStatus("");
    setDashboardCampaigns([]);
    setDashboardCampaignsError("");
    setDashboardCampaignAudienceByCampaign({});
    setDashboardCampaignOutreachByCampaign({});
    setDashboardPayments([]);
    setDashboardChatActivity({});
  }, [
    organisationId,
    workspaceId,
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

    const leadsQuery =
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "Leads",
        ),
        orderBy(
          "lastFoundAt",
          "desc",
        ),
        limit(50),
      );

    return onSnapshot(
      leadsQuery,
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
                lead.matchScore >= 80,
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

                    return {
                      id: leadDoc.id,
                      username,
                      avatarUrl:
                        cleanDashboardString(
                          data.avatarUrl ||
                            data.participantPicture ||
                            data.profilePicture ||
                            data.iconImg ||
                            data.snoovatarImg,
                        ) || null,
                      outreachStatus:
                        normalizeCustomerOutreachStatus(
                          data.outreachStatus,
                        ) ||
                        "not_started",
                      foundAtMs:
                        dashboardToMillis(
                          data.lastFoundAt ||
                            data.foundAt ||
                            data.discoveredAt ||
                            data.assignedAt ||
                            data.addedAt ||
                            data.createdAt ||
                            data.updatedAt,
                        ),
                      outreachSentAtMs:
                        dashboardToMillis(
                          data.outreachSentAt ||
                            data.sentAt ||
                            data.lastOutreachAt ||
                            data.linkedinInviteSentAt ||
                            data.connectionRequestSentAt ||
                            data.inviteSentAt ||
                            data.requestedAt ||
                            (
                              isCustomerVisibleOutreachSentStatus(
                                data.outreachStatus,
                              )
                                ? data.updatedAt
                                : null
                            ),
                        ),
                      everContactedAtMs:
                        dashboardToMillis(
                          data.everContactedAt,
                        ),
                      linkedinDoNotResend:
                        data.linkedinDoNotResend ===
                        true,
                      linkedinPreviouslyInvited:
                        data.linkedinPreviouslyInvited ===
                        true,
                      outreachFailurePermanent:
                        data.outreachFailurePermanent ===
                        true,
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
                      normalizeCustomerOutreachStatus(
                        data.status ||
                          data.outreachStatus,
                      );

                    const rawPlatform =
                      cleanDashboardString(
                        data.platform ||
                          data.sourcePlatform ||
                          data.source,
                      ).toLowerCase();

                    const successful =
                      isCustomerVisibleOutreachSentStatus(
                        status,
                      );

                    const sentAtMs =
                      successful
                        ? dashboardToMillis(
                            data.sentAt ||
                              data.outreachSentAt ||
                              data.requestedAt ||
                              data.linkedinInviteSentAt ||
                              data.connectionRequestSentAt ||
                              data.inviteSentAt ||
                              data.createdAt ||
                              data.updatedAt,
                          )
                        : 0;

                    const updatedAtMs =
                      dashboardToMillis(
                        data.sentAt ||
                          data.outreachSentAt ||
                          data.failedAt ||
                          data.skippedAt ||
                          data.requestedAt ||
                          data.updatedAt ||
                          data.createdAt,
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
                      platform:
                        rawPlatform === "linkedin"
                          ? "linkedin"
                          : rawPlatform === "x" ||
                              rawPlatform === "twitter"
                            ? "x"
                            : rawPlatform === "reddit"
                              ? "reddit"
                              : campaign.platform,
                      status,
                      failureCode:
                        cleanDashboardString(
                          data.failureCode,
                        ),
                      permanent:
                        data.permanent === true ||
                        data.outreachFailurePermanent ===
                          true,
                      sentAtMs,
                      updatedAtMs,
                    };
                  });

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
      !organisationId ||
      !workspaceId
    ) {
      setDashboardPayments([]);
      return;
    }

    const paymentsRef =
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Payments",
      );

    return onSnapshot(
      paymentsRef,
      (snapshot) => {
        const payments =
          snapshot.docs
            .map(
              (paymentDoc) =>
                toDashboardPayment(
                  paymentDoc.id,
                  paymentDoc.data() as Record<
                    string,
                    unknown
                  >,
                ),
            )
            .filter(
              (
                payment,
              ): payment is DashboardPayment =>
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

        setDashboardPayments(
          payments,
        );
      },
      (error) => {
        console.debug(
          "[Bantico Dashboard] Payments are not available yet:",
          error,
        );
        setDashboardPayments([]);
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

  const runLeadDiscovery = async () => {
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
      "Scanning Reddit posts and comments for 80%+ matches…",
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
            : reason === "business_profile_missing"
              ? "Complete your Business Profile in Settings before running."
              : reason === "no_search_signals"
                ? "Bantico could not create search signals from your Business Profile."
                : reason === "workspace_not_found"
                  ? "The Bantico workspace could not be found."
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
                lead.matchScore >= 80,
            )
        : [];

      if (returnedLeads.length > 0) {
        // Replace the visible list immediately with the leads returned by this run.
        // The Firestore listener then keeps the dashboard ordered by lastFoundAt,
        // so the newest qualified leads remain at the top instead of old high scores.
        setDashboardLeads(
          returnedLeads.slice(0, 50),
        );
      }

      const newLeadCount = Number(
        backendData.resultCount ?? returnedLeads.length ?? 0,
      );

      const scannedEvidence =
        Number(backendData.postCandidateCount || 0) +
        Number(backendData.commentCandidateCount || 0);

      const creditCopy = backendData.aiCreditsBypassed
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
          `Run finished. No prospects scored 80% or higher (${scannedEvidence} candidates checked). ${creditCopy}`,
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

  const dashboardCampaignsWithVisibleSent =
    useMemo(
      () =>
        dashboardCampaigns.map(
          (campaign) => {
            const successfulLeadIds =
              new Set<string>();

            const alreadyContactedLeadIds =
              new Set<string>();

            const couldNotSendLeadIds =
              new Set<string>();

            const canonicalLeadIds =
              new Set<string>();

            const outreach =
              dashboardCampaignOutreachByCampaign[
                campaign.id
              ] || [];

            outreach.forEach(
              (item) => {
                const leadId =
                  item.leadId ||
                  item.id;

                canonicalLeadIds.add(
                  leadId,
                );

                if (
                  isCustomerVisibleOutreachSentStatus(
                    item.status,
                  ) &&
                  item.sentAtMs > 0
                ) {
                  successfulLeadIds.add(
                    leadId,
                  );
                  return;
                }

                if (
                  isCustomerAlreadyContactedStatus(
                    item.status,
                    item.failureCode,
                  )
                ) {
                  alreadyContactedLeadIds.add(
                    leadId,
                  );
                  return;
                }

                if (
                  isCustomerCouldNotSendStatus(
                    item.status,
                    item.permanent,
                    item.failureCode,
                  )
                ) {
                  couldNotSendLeadIds.add(
                    leadId,
                  );
                }
              },
            );

            const audience =
              dashboardCampaignAudienceByCampaign[
                campaign.id
              ] || [];

            audience.forEach(
              (lead) => {
                canonicalLeadIds.add(
                  lead.id,
                );

                if (
                  lead.outreachSentAtMs >
                    0 ||
                  isCustomerVisibleOutreachSentStatus(
                    lead.outreachStatus,
                  )
                ) {
                  successfulLeadIds.add(
                    lead.id,
                  );
                  return;
                }

                if (
                  isCustomerAlreadyContactedStatus(
                    lead.outreachStatus,
                  ) ||
                  lead.linkedinPreviouslyInvited ||
                  lead.linkedinDoNotResend
                ) {
                  alreadyContactedLeadIds.add(
                    lead.id,
                  );
                  return;
                }

                if (
                  isCustomerCouldNotSendStatus(
                    lead.outreachStatus,
                    lead.outreachFailurePermanent,
                  )
                ) {
                  couldNotSendLeadIds.add(
                    lead.id,
                  );
                }
              },
            );

            dashboardLeads.forEach(
              (lead) => {
                const belongs =
                  lead.campaignId ===
                    campaign.id ||
                  lead.everContactedCampaignId ===
                    campaign.id;

                if (!belongs) {
                  return;
                }

                canonicalLeadIds.add(
                  lead.id,
                );

                if (
                  lead.outreachSentAtMs >
                    0 ||
                  isCustomerVisibleOutreachSentStatus(
                    lead.outreachStatus,
                  )
                ) {
                  successfulLeadIds.add(
                    lead.id,
                  );
                  return;
                }

                if (
                  isCustomerAlreadyContactedStatus(
                    lead.outreachStatus,
                  ) ||
                  lead.linkedinPreviouslyInvited ||
                  lead.linkedinDoNotResend
                ) {
                  alreadyContactedLeadIds.add(
                    lead.id,
                  );
                  return;
                }

                if (
                  isCustomerCouldNotSendStatus(
                    lead.outreachStatus,
                    lead.outreachFailurePermanent,
                  )
                ) {
                  couldNotSendLeadIds.add(
                    lead.id,
                  );
                }
              },
            );

            // One lead belongs to exactly one visible outcome bucket.
            successfulLeadIds.forEach(
              (leadId) => {
                alreadyContactedLeadIds.delete(
                  leadId,
                );
                couldNotSendLeadIds.delete(
                  leadId,
                );
              },
            );

            alreadyContactedLeadIds.forEach(
              (leadId) => {
                couldNotSendLeadIds.delete(
                  leadId,
                );
              },
            );

            /*
             * Never let newer failure/no-resend audit records erase an
             * already-persisted successful campaign send count.
             */
            const visibleSent =
              Math.max(
                successfulLeadIds.size,
                campaign.dmsSent,
              );

            const visibleLeads =
              canonicalLeadIds.size > 0
                ? canonicalLeadIds.size
                : Math.max(
                    campaign.leadsFound,
                    visibleSent +
                      alreadyContactedLeadIds.size +
                      couldNotSendLeadIds.size,
                  );

            return {
              ...campaign,
              leadsFound:
                visibleLeads,
              dmsSent:
                visibleSent,
              alreadyContacted:
                alreadyContactedLeadIds.size,
              couldNotSend:
                couldNotSendLeadIds.size,
            };
          },
        ),
      [
        dashboardCampaigns,
        dashboardCampaignAudienceByCampaign,
        dashboardCampaignOutreachByCampaign,
        dashboardLeads,
      ],
    );

  const campaignDmCount =
    dashboardCampaignsWithVisibleSent.reduce(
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
  const canonicalSendByKey =
    new Map<string, number>();

  const canonicalAlreadyContactedByKey =
    new Map<string, number>();

  const canonicalCouldNotSendByKey =
    new Map<string, number>();

  Object.values(
    dashboardCampaignOutreachByCampaign,
  )
    .flat()
    .forEach((outreach) => {
      const key =
        outreach.leadId
          ? `lead:${outreach.leadId}`
          : `outreach:${outreach.campaignId}:${outreach.id}`;

      if (
        isCustomerVisibleOutreachSentStatus(
          outreach.status,
        ) &&
        outreach.sentAtMs
      ) {
        if (
          !canonicalSendByKey.has(
            key,
          )
        ) {
          canonicalSendByKey.set(
            key,
            outreach.sentAtMs,
          );
        }

        return;
      }

      if (
        isCustomerAlreadyContactedStatus(
          outreach.status,
          outreach.failureCode,
        )
      ) {
        if (
          !canonicalAlreadyContactedByKey.has(
            key,
          )
        ) {
          canonicalAlreadyContactedByKey.set(
            key,
            outreach.updatedAtMs ||
              Date.now(),
          );
        }

        return;
      }

      if (
        isCustomerCouldNotSendStatus(
          outreach.status,
          outreach.permanent,
          outreach.failureCode,
        )
      ) {
        if (
          !canonicalCouldNotSendByKey.has(
            key,
          )
        ) {
          canonicalCouldNotSendByKey.set(
            key,
            outreach.updatedAtMs ||
              Date.now(),
          );
        }
      }
    });

  /*
   * Compatibility fallback #1: canonical redditChats/messages.
   * New campaign sends contain the same leadId, so this deduplicates against
   * the Outreach document instead of counting the same DM twice.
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
          })),
      );

  campaignOutreachSendEvents.forEach((event) => {
    if (!canonicalSendByKey.has(event.key)) {
      canonicalSendByKey.set(
        event.key,
        event.atMs,
      );
    }
  });

  /*
   * Compatibility fallback #2: Campaign-local Leads.
   * Keep this for older campaigns that predate Outreach audit documents.
   */
  Object.values(
    dashboardCampaignAudienceByCampaign,
  )
    .flat()
    .forEach((lead) => {
      const key =
        `lead:${lead.id}`;

      if (
        lead.outreachSentAtMs > 0 ||
        isCustomerVisibleOutreachSentStatus(
          lead.outreachStatus,
        )
      ) {
        if (
          lead.outreachSentAtMs > 0 &&
          !canonicalSendByKey.has(
            key,
          )
        ) {
          canonicalSendByKey.set(
            key,
            lead.outreachSentAtMs,
          );
        }

        return;
      }

      if (
        isCustomerAlreadyContactedStatus(
          lead.outreachStatus,
        ) ||
        lead.linkedinPreviouslyInvited ||
        lead.linkedinDoNotResend
      ) {
        if (
          !canonicalAlreadyContactedByKey.has(
            key,
          )
        ) {
          canonicalAlreadyContactedByKey.set(
            key,
            lead.everContactedAtMs ||
              lead.foundAtMs ||
              Date.now(),
          );
        }

        return;
      }

      if (
        isCustomerCouldNotSendStatus(
          lead.outreachStatus,
          lead.outreachFailurePermanent,
        )
      ) {
        if (
          !canonicalCouldNotSendByKey.has(
            key,
          )
        ) {
          canonicalCouldNotSendByKey.set(
            key,
            lead.foundAtMs ||
              Date.now(),
          );
        }
      }
    });

  // Compatibility fallback #3: durable workspace Lead state.
  dashboardLeads.forEach((lead) => {
    const key =
      `lead:${lead.id}`;

    if (lead.outreachSentAtMs > 0) {
      if (
        !canonicalSendByKey.has(
          key,
        )
      ) {
        canonicalSendByKey.set(
          key,
          lead.outreachSentAtMs,
        );
      }

      return;
    }

    if (
      isCustomerAlreadyContactedStatus(
        lead.outreachStatus,
      ) ||
      lead.linkedinPreviouslyInvited ||
      lead.linkedinDoNotResend
    ) {
      if (
        !canonicalAlreadyContactedByKey.has(
          key,
        )
      ) {
        canonicalAlreadyContactedByKey.set(
          key,
          lead.everContactedAtMs ||
            lead.foundAtMs ||
            Date.now(),
        );
      }

      return;
    }

    if (
      isCustomerCouldNotSendStatus(
        lead.outreachStatus,
        lead.outreachFailurePermanent,
      )
    ) {
      if (
        !canonicalCouldNotSendByKey.has(
          key,
        )
      ) {
        canonicalCouldNotSendByKey.set(
          key,
          lead.foundAtMs ||
            Date.now(),
        );
      }
    }
  });

  canonicalSendByKey.forEach(
    (_value, key) => {
      canonicalAlreadyContactedByKey.delete(
        key,
      );
      canonicalCouldNotSendByKey.delete(
        key,
      );
    },
  );

  canonicalAlreadyContactedByKey.forEach(
    (_value, key) => {
      canonicalCouldNotSendByKey.delete(
        key,
      );
    },
  );

  const canonicalCampaignSendTimes =
    Array.from(
      canonicalSendByKey.values(),
    );

  const canonicalAlreadyContactedTimes =
    Array.from(
      canonicalAlreadyContactedByKey.values(),
    );

  const canonicalCouldNotSendTimes =
    Array.from(
      canonicalCouldNotSendByKey.values(),
    );

  /*
   * Canonical lead-count source for the DM Outreach dashboard:
   * Campaigns/{campaignId}/Leads.
   *
   * The old dashboard used the workspace-level Leads collection here. That
   * collection is discovery state and can contain only the newest batch, so a
   * campaign with 14 assigned leads could incorrectly show "2 Leads found".
   * Campaign-local Leads are the actual audience for DM outreach. If those
   * documents have not loaded yet, fall back to the campaign's stored
   * leadsFound count so the KPI never collapses to the discovery batch size.
   */
  const canonicalCampaignLeadEventByKey =
    new Map<
      string,
      {
        atMs: number;
        value: number;
      }
    >();

  dashboardCampaigns.forEach(
    (campaign) => {
      const audience =
        dashboardCampaignAudienceByCampaign[
          campaign.id
        ] || [];

      audience.forEach(
        (lead) => {
          canonicalCampaignLeadEventByKey.set(
            `${campaign.id}:${lead.id}`,
            {
              atMs:
                lead.foundAtMs ||
                campaign.updatedAtMs ||
                Date.now(),
              value: 1,
            },
          );
        },
      );

      const outreach =
        dashboardCampaignOutreachByCampaign[
          campaign.id
        ] || [];

      outreach.forEach(
        (item) => {
          const key =
            `${campaign.id}:${item.leadId || item.id}`;

          if (
            !canonicalCampaignLeadEventByKey.has(
              key,
            )
          ) {
            canonicalCampaignLeadEventByKey.set(
              key,
              {
                atMs:
                  item.updatedAtMs ||
                  item.sentAtMs ||
                  campaign.updatedAtMs ||
                  Date.now(),
                value: 1,
              },
            );
          }
        },
      );
    },
  );

  dashboardLeads.forEach(
    (lead) => {
      const campaignId =
        lead.campaignId ||
        lead.everContactedCampaignId;

      if (!campaignId) {
        return;
      }

      const key =
        `${campaignId}:${lead.id}`;

      if (
        !canonicalCampaignLeadEventByKey.has(
          key,
        )
      ) {
        canonicalCampaignLeadEventByKey.set(
          key,
          {
            atMs:
              lead.foundAtMs ||
              lead.everContactedAtMs ||
              Date.now(),
            value: 1,
          },
        );
      }
    },
  );

  const canonicalLeadEvents =
    canonicalCampaignLeadEventByKey.size > 0
      ? Array.from(
          canonicalCampaignLeadEventByKey.values(),
        )
      : dashboardLeads.map(
          (lead) => ({
            atMs:
              lead.foundAtMs,
            value: 1,
          }),
        );

  const earliestDashboardEventMs =
    [
      ...canonicalLeadEvents.map(
        (event) => event.atMs,
      ),
      ...dashboardLeads.flatMap(
        (lead) => [
          lead.outreachSentAtMs,
          lead.lastReplyAtMs,
        ],
      ),
      ...canonicalCampaignSendTimes,
      ...canonicalAlreadyContactedTimes,
      ...canonicalCouldNotSendTimes,
      ...dashboardReplies.map(
        (reply) =>
          reply.atMs,
      ),
      ...dashboardPayments.map(
        (payment) =>
          payment.paidAtMs,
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

  const periodLeadEvents =
    canonicalLeadEvents.filter(
      (event) =>
        inDashboardPeriod(
          event.atMs,
          dashboardPeriodRange,
        ),
    );

  const periodLeadCount =
    periodLeadEvents.reduce(
      (total, event) =>
        total + event.value,
      0,
    );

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

  const periodPayments =
    dashboardPayments.filter(
      (payment) =>
        inDashboardPeriod(
          payment.paidAtMs,
          dashboardPeriodRange,
        ),
    );

  const periodRevenue =
    periodPayments.reduce(
      (
        total,
        payment,
      ) =>
        total +
        payment.amount,
      0,
    );

  const revenueCurrency =
    periodPayments[0]
      ?.currency ||
    "USD";

  const periodDmCount =
    canonicalCampaignSendTimes.filter((sentAtMs) =>
      inDashboardPeriod(
        sentAtMs,
        dashboardPeriodRange,
      ),
    ).length;

  const periodAlreadyContactedCount =
    canonicalAlreadyContactedTimes.filter(
      (atMs) =>
        inDashboardPeriod(
          atMs,
          dashboardPeriodRange,
        ),
    ).length;

  const periodCouldNotSendCount =
    canonicalCouldNotSendTimes.filter(
      (atMs) =>
        inDashboardPeriod(
          atMs,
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

  const dashboardStats: DashboardStats = {
    leadsFound:
      periodLeadCount,
    dmsSent:
      periodDmCount,
    postsPublished: 0,
    commentsPosted: 0,
    replies:
      periodReplies.length,
    interested:
      periodInterestedUsers.size,
    alreadyContacted:
      periodAlreadyContactedCount,
    couldNotSend:
      periodCouldNotSendCount,
    revenue:
      periodRevenue,
    revenueCurrency,
    replyRate:
      periodDmCount > 0
        ? (
            periodReplies.length /
            periodDmCount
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

  const activeCampaignCount =
    dashboardCampaignsWithVisibleSent.filter(
      (campaign) => campaign.active,
    ).length;

  const periodInterestedReplies =
    periodReplies.filter(
      (reply) =>
        reply.status === "Interested" ||
        reply.status === "Meeting",
    );

  const bucketStart =
    dashboardPeriodRange.start > 0
      ? dashboardPeriodRange.start
      : earliestDashboardEventMs;

  const bucketEnd =
    Math.max(
      dashboardPeriodRange.end,
      bucketStart + 1,
    );

  const buildBuckets = (
    events: Array<{ atMs: number; value?: number }>,
    bucketCount = 12,
  ) => {
    const buckets =
      Array.from(
        { length: bucketCount },
        () => 0,
      );

    const duration =
      Math.max(
        1,
        bucketEnd - bucketStart,
      );

    events.forEach((event) => {
      if (
        !event.atMs ||
        event.atMs < bucketStart ||
        event.atMs >= bucketEnd
      ) {
        return;
      }

      const position =
        (event.atMs - bucketStart) /
        duration;

      const bucketIndex =
        Math.min(
          bucketCount - 1,
          Math.max(
            0,
            Math.floor(
              position * bucketCount,
            ),
          ),
        );

      buckets[bucketIndex] +=
        Number.isFinite(event.value)
          ? Number(event.value)
          : 1;
    });

    return buckets;
  };

  const leadBuckets =
    buildBuckets(
      periodLeadEvents.map((event) => ({
        atMs: event.atMs,
        value: event.value,
      })),
    );

  const dmBuckets =
    buildBuckets(
      canonicalCampaignSendTimes.map(
        (atMs) => ({ atMs }),
      ),
    );

  const alreadyContactedBuckets =
    buildBuckets(
      canonicalAlreadyContactedTimes.map(
        (atMs) => ({
          atMs,
        }),
      ),
    );

  const couldNotSendBuckets =
    buildBuckets(
      canonicalCouldNotSendTimes.map(
        (atMs) => ({
          atMs,
        }),
      ),
    );

  const replyBuckets =
    buildBuckets(
      periodReplies.map((reply) => ({
        atMs: reply.atMs,
      })),
    );

  const interestedBuckets =
    buildBuckets(
      periodInterestedReplies.map(
        (reply) => ({
          atMs: reply.atMs,
        }),
      ),
    );

  const revenueBuckets =
    buildBuckets(
      periodPayments.map((payment) => ({
        atMs: payment.paidAtMs,
        value: payment.amount,
      })),
    );

  const replyRateBuckets =
    replyBuckets.map(
      (
        replyCount,
        index,
      ) => {
        const sentCount =
          dmBuckets[index] || 0;

        return sentCount > 0
          ? (replyCount /
              sentCount) *
              100
          : 0;
      },
    );

  const metricCards = [
    {
      label: "LEADS FOUND",
      value: String(
        dashboardStats.leadsFound,
      ),
      values:
        leadBuckets,
    },
    {
      label: "OUTREACH SENT",
      value: String(
        dashboardStats.dmsSent,
      ),
      values:
        dmBuckets,
    },
    {
      label: "ALREADY CONTACTED",
      value: String(
        dashboardStats.alreadyContacted,
      ),
      values:
        alreadyContactedBuckets,
    },
    {
      label: "COULD NOT SEND",
      value: String(
        dashboardStats.couldNotSend,
      ),
      values:
        couldNotSendBuckets,
    },
    {
      label: "REPLIES",
      value: String(
        dashboardStats.replies,
      ),
      values:
        replyBuckets,
    },
    {
      label: "INTERESTED",
      value: String(
        dashboardStats.interested,
      ),
      values:
        interestedBuckets,
    },
    {
      label: "REPLY RATE",
      value: `${dashboardStats.replyRate.toFixed(
        dashboardStats.replyRate %
          1 ===
        0
          ? 0
          : 1,
      )}%`,
      values:
        replyRateBuckets,
    },
  ];

  const bestPerformingCampaigns =
    [...dashboardCampaignsWithVisibleSent]
      .filter(
        (campaign) =>
          campaign.dmsSent > 0 ||
          campaign.replies > 0 ||
          campaign.interested >
            0,
      )
      .sort(
        (
          first,
          second,
        ) => {
          const firstRate =
            first.dmsSent > 0
              ? first.replies /
                first.dmsSent
              : 0;

          const secondRate =
            second.dmsSent > 0
              ? second.replies /
                second.dmsSent
              : 0;

          return (
            second.interested -
              first.interested ||
            second.replies -
              first.replies ||
            secondRate -
              firstRate ||
            second.dmsSent -
              first.dmsSent
          );
        },
      )
      .slice(0, 5);

  const normalizedCampaignSearch =
    campaignSearch
      .trim()
      .toLowerCase();

  const visibleCampaigns =
    dashboardCampaignsWithVisibleSent.filter(
      (campaign) =>
        !normalizedCampaignSearch ||
        campaign.name
          .toLowerCase()
          .includes(
            normalizedCampaignSearch,
          ) ||
        campaign.status
          .toLowerCase()
          .includes(
            normalizedCampaignSearch,
          ),
    );

  const hasCampaignActivity =
    dashboardCampaignsWithVisibleSent.some(
      (campaign) =>
        campaign.dmsSent > 0 ||
        campaign.replies > 0 ||
        campaign.interested >
          0,
    );


  return (
    <>
      <style
        dangerouslySetInnerHTML={{
          __html:
            visitorsCss,
        }}
      />

      <div className="v-page">
        <div className="v-root">
          <main>
            <div className="post-dashboard">
              <div className="post-dashboard-header">
                <div>
                  <h1>
                    DM Outreach
                  </h1>
                  <p>
                    Run Reddit DM campaigns and see what is performing.
                  </p>
                </div>

                <div className="post-header-actions">
                  <button
                    type="button"
                    className="post-create-button"
                    onClick={
                      openCampaignModal
                    }
                    disabled={
                      !canEdit
                    }
                  >
                    <span
                      aria-hidden="true"
                    >
                      +
                    </span>
                     Create campaign
                  </button>
                </div>
              </div>

              <section className="post-dashboard-section">
                <div className="post-summary-row">
                  <div className="post-summary-copy">
                    <span>
                      <strong>
                        {
                          dashboardStats.dmsSent
                        }
                      </strong>{" "}
                      Outreach sent
                    </span>

                    <span>
                      <strong>
                        {dashboardStats.replyRate.toFixed(
                          dashboardStats.replyRate %
                            1 ===
                          0
                            ? 0
                            : 1,
                        )}
                        %
                      </strong>{" "}
                      Reply rate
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

                      {acquisitionRunning
                        ? "Running"
                        : "Stopped"}
                    </div>

                    <div
                      className="acquisition-switch"
                      role="group"
                      aria-label="DM outreach control"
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
                        onClick={() =>
                          setAcquisitionRunning(
                            true,
                          )
                        }
                        aria-pressed={
                          acquisitionRunning
                        }
                        aria-label="Run DM outreach"
                        title="Run DM outreach"
                      >
                        <Play
                          className="h-[14px] w-[14px]"
                          strokeWidth={
                            1.8
                          }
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
                        onClick={() =>
                          setAcquisitionRunning(
                            false,
                          )
                        }
                        aria-pressed={
                          !acquisitionRunning
                        }
                        aria-label="Stop DM outreach"
                        title="Stop DM outreach"
                      >
                        <Square
                          className="h-[13px] w-[13px]"
                          strokeWidth={
                            1.8
                          }
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    <div className="post-period-select">
                      <button
                        type="button"
                        onClick={() =>
                          setPeriodOpen(
                            (
                              current,
                            ) =>
                              !current,
                          )
                        }
                      >
                        {period}
                        <Chevron />
                      </button>

                      {periodOpen ? (
                        <div className="post-period-menu">
                          {periodGroups
                            .flat()
                            .map(
                              (
                                option,
                              ) => (
                                <button
                                  type="button"
                                  key={
                                    option
                                  }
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
                                    {
                                      option
                                    }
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
                    {metricCards.map(
                      (
                        metric,
                      ) => (
                        <DmMetricCard
                          key={
                            metric.label
                          }
                          label={
                            metric.label
                          }
                          value={
                            metric.value
                          }
                          values={
                            metric.values
                          }
                          rangeStartMs={
                            bucketStart
                          }
                          rangeEndMs={
                            bucketEnd
                          }
                          period={
                            period
                          }
                        />
                      ),
                    )}
                  </div>
                </div>
              </section>

              <section className="post-dashboard-section">
                <div className="post-section-heading-row">
                  <h2>
                    Best performing
                  </h2>
                </div>

                <div
                  className={`post-best-card ${
                    bestPerformingCampaigns.length ===
                    0
                      ? "empty"
                      : ""
                  }`}
                >
                  {bestPerformingCampaigns.length ===
                  0 ? (
                    <div className="post-best-empty">
                      <div className="post-best-empty-icon">
                        ↗
                      </div>

                      <strong>
                        {hasCampaignActivity
                          ? "Waiting for more engagement"
                          : "No campaign activity yet"}
                      </strong>

                      <span>
                        {hasCampaignActivity
                          ? "Performance will appear here as your DM campaigns receive more replies and interested prospects."
                          : "Start a campaign to begin tracking DM outreach performance."}
                      </span>
                    </div>
                  ) : (
                    <div className="post-best-list">
                      <div className="post-best-head">
                        <span>
                          Campaign
                        </span>
                        <span>
                          Status
                        </span>
                        <span>
                          Sent
                        </span>
                        <span>
                          Replies
                        </span>
                        <span>
                          Interested
                        </span>
                      </div>

                      {bestPerformingCampaigns.map(
                        (
                          campaign,
                          index,
                        ) => (
                          <Link
                            href="/campaigns"
                            key={
                              campaign.id
                            }
                            className="post-best-row"
                          >
                            <span className="post-best-title">
                              <b>
                                {index +
                                  1}
                              </b>
                              {
                                campaign.name
                              }
                            </span>

                            <span className="dm-best-status">
                              {campaign.active
                                ? "Running"
                                : campaign.status}
                            </span>

                            <span>
                              {
                                campaign.dmsSent
                              }
                            </span>

                            <span>
                              {
                                campaign.replies
                              }
                            </span>

                            <span>
                              {
                                campaign.interested
                              }
                            </span>
                          </Link>
                        ),
                      )}
                    </div>
                  )}
                </div>
              </section>
            </div>

            <section className="post-posts-section">
              <div className="post-posts-toolbar">
                <h2 className="post-posts-title">
                  Campaigns
                </h2>

                <span className="post-posts-count">
                  {
                    visibleCampaigns.length
                  }{" "}
                  {visibleCampaigns.length ===
                  1
                    ? "campaign"
                    : "campaigns"}
                </span>
              </div>

              <div className="post-posts-tools">
                <div className="search-wrap">
                  <Search
                    className="dm-campaign-search-icon"
                    aria-hidden="true"
                  />

                  <input
                    className="search-input"
                    value={
                      campaignSearch
                    }
                    onChange={(
                      event,
                    ) =>
                      setCampaignSearch(
                        event.target
                          .value,
                      )
                    }
                    placeholder=""
                    aria-label="Search campaigns"
                  />
                </div>
              </div>

              <div className="post-table dm-campaign-table">
                <div className="post-table-head">
                  <span>
                    Campaign
                  </span>
                  <span>
                    Status
                  </span>
                  <span>
                    Leads
                  </span>
                  <span>
                    Sent
                  </span>
                  <span>
                    Already contacted
                  </span>
                  <span>
                    Could not send
                  </span>
                  <span>
                    Replies
                  </span>
                  <span>
                    Interested
                  </span>
                  <span>
                    Reply rate
                  </span>
                </div>

                {dashboardCampaignsLoading ? (
                  <div className="post-table-empty">
                    Loading campaigns…
                  </div>
                ) : dashboardCampaignsError ? (
                  <div className="post-table-empty">
                    {
                      dashboardCampaignsError
                    }
                  </div>
                ) : visibleCampaigns.length ===
                  0 ? (
                  <div className="post-table-empty">
                    No campaigns found.
                  </div>
                ) : (
                  visibleCampaigns.map(
                    (
                      campaign,
                    ) => {
                      const campaignReplyRate =
                        campaign.dmsSent >
                        0
                          ? (campaign.replies /
                              campaign.dmsSent) *
                            100
                          : 0;

                      return (
                        <Link
                          href="/campaigns"
                          key={
                            campaign.id
                          }
                          className="post-table-row"
                        >
                          <span className="post-table-title">
                            {
                              campaign.name
                            }
                          </span>

                          <span>
                            <span className="dm-status-pill">
                              <span
                                className={`dm-status-dot ${
                                  campaign.active
                                    ? "live"
                                    : ""
                                }`}
                                aria-hidden="true"
                              />
                              {campaign.active
                                ? "Running"
                                : campaign.status}
                            </span>
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.leadsFound
                            }
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.dmsSent
                            }
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.alreadyContacted
                            }
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.couldNotSend
                            }
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.replies
                            }
                          </span>

                          <span className="post-table-number">
                            {
                              campaign.interested
                            }
                          </span>

                          <span className="post-table-number">
                            {campaignReplyRate.toFixed(
                              campaignReplyRate %
                                1 ===
                              0
                                ? 0
                                : 1,
                            )}
                            %
                          </span>
                        </Link>
                      );
                    },
                  )
                )}
              </div>
            </section>
          </main>
        </div>
      </div>

      <CreateCampaignModal
        key={`dashboard-create-campaign-${campaignModalResetKey}`}
        open={
          campaignModalOpen
        }
        hasCampaigns={
          dashboardCampaigns.length >
          0
        }
        canEdit={
          canEdit
        }
        user={
          user
        }
        organisationId={
          organisationId
        }
        workspaceId={
          workspaceId
        }
        role={
          role
        }
        workspaceReady={
          workspaceReady
        }
        resetKey={
          campaignModalResetKey
        }
        onClose={
          closeCampaignModal
        }
        onCreated={() => {
          setCampaignModalOpen(
            false,
          );
          setCampaignModalResetKey(
            (
              current,
            ) =>
              current +
              1,
          );
        }}
      />
    </>
  );
}

export default function BanticoVisitorsFull() {
  return <CustomerDmOutreachPage />;
}

