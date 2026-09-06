// ChartDashboardTooltips.tsx

"use client";

import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Activity,
  Bot,
  Code2,
  Flame,
  History,
  Megaphone,
  MousePointerClick,
  Route,
  Target,
  UsersRound,
} from "lucide-react";

type AccessScope = "all_projects" | "specific_projects" | string;

export type ProjectAwareProps = {
  workspaceId?: string | null;
  workspaceIdForReads?: string | null;
  businessId?: string | null;
  businessIdForReads?: string | null;
  ownerUid?: string | null;
  ownerUidForReads?: string | null;
  projectId?: string | null;
  projectIdForReads?: string | null;
  projectIds?: string[];
  accessScope?: AccessScope | null;
  workspaceRole?: string | null;
  role?: string | null;
  canAccessProject?: boolean;
};

type ResolvedTooltipScope = {
  ownerUidForReads: string | null;
  workspaceIdForReads: string | null;
  businessIdForReads: string | null;
  projectIdForReads: string | null;
  projectIds: string[];
  accessScope: AccessScope | null;
  workspaceRole: string | null;
  canAccessProject: boolean;
};

export type TooltipVisitor = {
  id: string;
  browser?: string;
  city?: string;
  country?: string;
  countryCode?: string;
  device?: string;
  source?: string;
  referrer?: string;
  revenue?: number;
  sessions?: number;
  events?: number;
  isBuyer?: boolean;
  pages?: string[];
  visitorId?: string;
  utmCampaign?: string;
  utmMedium?: string;
  utmSource?: string;
  firstSeen?: { seconds: number; nanoseconds: number } | null;
  lastSeen?: { seconds: number; nanoseconds: number } | null;
  updatedAt?: { seconds: number; nanoseconds: number } | null;

  clicked?: boolean;
  hasClicked?: boolean;
  linkClicked?: boolean;
  clicks?: number;
  clickCount?: number;

  warm?: boolean;
  isWarm?: boolean;
  active?: boolean;
  isActive?: boolean;
  pageViews?: number;
  pagesViewed?: number;
  visits?: number;
  visitCount?: number;
  returnVisits?: number;
  returnCount?: number;

  highIntent?: boolean;
  isHighIntent?: boolean;
  viewedPricing?: boolean;
  pricingViewed?: boolean;
  viewedDemo?: boolean;
  demoViewed?: boolean;
  startedSignup?: boolean;
  signupStarted?: boolean;
  checkoutStarted?: boolean;
  startedCheckout?: boolean;
  intentScore?: number;
  leadScore?: number;
  score?: number;
  status?: string;
  leadStatus?: string;
  latestAction?: string;
  lastAction?: string;
  currentPage?: string;
  lastPage?: string;
  path?: string;

  // Reddit outreach campaign fields
  redditUsername?: string;
  redditAvatarUrl?: string;
  avatarUrl?: string;
  profileImageUrl?: string;
  profilePicture?: string;
  snoovatarImg?: string;
  iconImg?: string;
  subreddit?: string;
  community?: string;
  campaignId?: string;
  campaignName?: string;
  dmSent?: boolean;
  messageSent?: boolean;
  contacted?: boolean;
  replied?: boolean;
  positiveReply?: boolean;
  interested?: boolean;
  replyStatus?: string;
  outreachStatus?: string;
  intentLabel?: string;
};

export type TooltipPayment = {
  id: string;
  createdAt?: string;
  amount?: number;
  currency?: string;
  status?: string;
  stripeCustomerId?: string;
  source?: string;
  referrer?: string;
  utmSource?: string;
  city?: string;
  countryCode?: string;
  browser?: string;
  customerName?: string;
  customerEmail?: string;

  provider?: "stripe" | "polar" | "dodo" | string;
  campaignId?: string;
  campaign_id?: string;
  utmCampaign?: string;
  utm_campaign?: string;
  targetId?: string;
  target_id?: string;
  leadName?: string;
  leadEmail?: string;

  // Reddit outreach reply fields
  redditUsername?: string;
  subreddit?: string;
  community?: string;
  campaignName?: string;
  replyStatus?: string;
  responseType?: string;
  positiveReply?: boolean;
  interested?: boolean;
};

export type TooltipApiEvent = {
  id?: string;
  eventId?: string;
  logicalEventId?: string;

  createdAt?: string | number | Date;
  timestamp?: string | number | Date;
  timestampMs?: number;

  eventType?: string;
  type?: string;
  eventName?: string;
  name?: string;
  customEventName?: string;

  eventOrigin?: string;
  eventStream?: string;
  isApiEvent?: boolean;
  sourceCollection?: string;
  eventCollection?: string;
  collectionName?: string;

  events?: number;
  eventCount?: number;
  eventsCount?: number;

  source?: string;
  sourcePlatform?: string;
  referrer?: string;
  utmSource?: string;
  utm_source?: string;
  utmMedium?: string;
  utm_medium?: string;
  utmCampaign?: string;
  utm_campaign?: string;

  page?: string;
  path?: string;
  url?: string;
  href?: string;
  destination?: string;

  visitorId?: string;
  sessionId?: string;
  fingerprint?: string;
  anonymousId?: string;
  userId?: string;
  leadId?: string;
  email?: string;
  customerEmail?: string;

  city?: string;
  country?: string;
  countryCode?: string;
  browser?: string;
  device?: string;

  amount?: number;
  revenue?: number;
  value?: number;
  currency?: string;
  status?: string;

  // Reddit outreach event fields
  redditUsername?: string;
  subreddit?: string;
  community?: string;
  campaignName?: string;
  outreachStatus?: string;
  replyStatus?: string;
};

const TOOLTIP_SPRING = { type: "spring", duration: 0.2, bounce: 0.2 } as const;

export const BRAND_COLOR = "#8B7CF6";
const TOOLTIP_BRAND_FETCH_TOKEN = "1idHhyM4UatCQKFblcg";
const API_EVENT_COLOR = "#8B7CF6";

const SOURCE_COLORS: Record<string, string> = {
  Direct: "#71717a",
  Instagram: "#FCA1ED",
  TikTok: "#111111",
  Google: "#60a5fa",
  Facebook: "#2563eb",
  LinkedIn: "#0a66c2",
  Reddit: "#f97316",
  Twitter: "#0f172a",
  X: "#0f172a",
  "X / Twitter": "#0f172a",
  YouTube: "#ef4444",
  OpenAI: "#10b981",
  ChatGPT: "#10b981",
  Perplexity: "#111827",
  Claude: "#8b5cf6",
  Gemini: "#4285F4",
  Bantico: BRAND_COLOR,
  Localhost: BRAND_COLOR,
};

const SOURCE_DOMAINS: Record<string, string | null> = {
  Direct: null,
  Instagram: "instagram.com",
  TikTok: "tiktok.com",
  Google: "google.com",
  Facebook: "facebook.com",
  LinkedIn: "linkedin.com",
  Reddit: "reddit.com",
  Twitter: "x.com",
  X: "x.com",
  "X / Twitter": "x.com",
  YouTube: "youtube.com",
  OpenAI: "openai.com",
  ChatGPT: "openai.com",
  Perplexity: "perplexity.ai",
  Claude: "anthropic.com",
  Gemini: "gemini.google.com",
  Bantico: null,
  Localhost: null,
};

type SourceLike = {
  utmSource?: string;
  utm_source?: string;
  source?: string;
  sourcePlatform?: string;
  referrer?: string;
  subreddit?: string;
  community?: string;
};

type ConvertedLeadLine = {
  id: string;
  label: string;
  meta: string;
  sourceLabel: string;
  amount: number;
  countryCode?: string;
};

type ApiEventLine = {
  id: string;
  label: string;
  meta: string;
  count: number;
};

function cleanText(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstCleanString(...values: unknown[]) {
  for (const value of values) {
    const text = cleanText(value);
    if (text) return text;
  }

  return "";
}

function uniqueStrings(values: unknown[]) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const text = cleanText(value);

    if (!text || seen.has(text)) return;

    seen.add(text);
    result.push(text);
  });

  return result;
}

function normalizeProjectIds(value: unknown) {
  if (!Array.isArray(value)) return [];

  return uniqueStrings(
    value.map((item) => {
      if (typeof item === "string") return item;

      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;

        return (
          cleanText(record.projectId) ||
          cleanText(record.id) ||
          cleanText(record.slug)
        );
      }

      return "";
    })
  );
}

function canReadProject({
  projectIdForReads,
  accessScope,
  projectIds,
}: {
  projectIdForReads?: string | null;
  accessScope?: AccessScope | null;
  projectIds?: string[];
}) {
  const cleanProjectId = cleanText(projectIdForReads);

  if (!cleanProjectId) return false;

  if (accessScope === "specific_projects") {
    return Array.isArray(projectIds) && projectIds.includes(cleanProjectId);
  }

  return true;
}

function useResolvedTooltipScope(input: ProjectAwareProps): ResolvedTooltipScope {
  return useMemo(() => {
    const ownerUidForReads =
      firstCleanString(
        input.ownerUidForReads,
        input.ownerUid,
        input.businessIdForReads,
        input.businessId,
        input.workspaceIdForReads,
        input.workspaceId
      ) || null;

    const workspaceIdForReads =
      firstCleanString(
        input.workspaceIdForReads,
        input.workspaceId,
        ownerUidForReads
      ) || null;

    const businessIdForReads =
      firstCleanString(
        input.businessIdForReads,
        input.businessId,
        ownerUidForReads
      ) || null;

    const projectIds = normalizeProjectIds(input.projectIds);

    const accessScope =
      (firstCleanString(input.accessScope) as AccessScope | "") || null;

    const workspaceRole =
      firstCleanString(input.workspaceRole, input.role) || null;

    const projectIdForReads =
      firstCleanString(input.projectIdForReads, input.projectId) || null;

    const allowedByProjectList = canReadProject({
      projectIdForReads,
      accessScope,
      projectIds,
    });

    const hasScopeSignal = Boolean(
      ownerUidForReads ||
        workspaceIdForReads ||
        businessIdForReads ||
        projectIdForReads ||
        projectIds.length ||
        accessScope
    );

    const canAccessProject =
      input.canAccessProject === false
        ? false
        : hasScopeSignal
          ? Boolean(ownerUidForReads && projectIdForReads && allowedByProjectList)
          : true;

    return {
      ownerUidForReads,
      workspaceIdForReads,
      businessIdForReads,
      projectIdForReads,
      projectIds,
      accessScope,
      workspaceRole,
      canAccessProject,
    };
  }, [
    input.ownerUidForReads,
    input.ownerUid,
    input.businessIdForReads,
    input.businessId,
    input.workspaceIdForReads,
    input.workspaceId,
    input.projectIdForReads,
    input.projectId,
    input.projectIds,
    input.accessScope,
    input.workspaceRole,
    input.role,
    input.canAccessProject,
  ]);
}

function useTooltipRightPanelBridge(scope: ResolvedTooltipScope) {
  const context = useMemo(
    () => ({
      ownerUid: scope.ownerUidForReads,
      ownerUidForReads: scope.ownerUidForReads,

      workspaceId: scope.workspaceIdForReads,
      workspaceIdForReads: scope.workspaceIdForReads,

      businessId: scope.businessIdForReads,
      businessIdForReads: scope.businessIdForReads,

      projectId: scope.projectIdForReads,
      projectIdForReads: scope.projectIdForReads,
      projectIds: scope.projectIds,

      accessScope: scope.accessScope,
      workspaceRole: scope.workspaceRole,
      canAccessProject: scope.canAccessProject,
    }),
    [
      scope.ownerUidForReads,
      scope.workspaceIdForReads,
      scope.businessIdForReads,
      scope.projectIdForReads,
      scope.projectIds,
      scope.accessScope,
      scope.workspaceRole,
      scope.canAccessProject,
    ]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    window.dispatchEvent(
      new CustomEvent("bantico:right-panel-context-change", {
        detail: {
          source: "ChartDashboardTooltips",
          ...context,
        },
      })
    );
  }, [context]);
}

function sourceColor(label: string) {
  if (label.startsWith("r/")) return SOURCE_COLORS.Reddit;
  return SOURCE_COLORS[label] ?? SOURCE_COLORS.Reddit;
}

export function displaySourceLabel(label: string) {
  if (label === "Localhost") return "Bantico";
  return label;
}

function hostnameFromMaybeUrl(value: string) {
  if (!value) return "";

  try {
    const url = new URL(value);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return value
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split("?")[0]
      .toLowerCase()
      .trim();
  }
}

export function normalizeSource(input: SourceLike) {
  const subreddit =
    input.subreddit?.trim() ||
    input.community?.trim() ||
    "";

  if (subreddit) {
    return subreddit.startsWith("r/") ? subreddit : `r/${subreddit}`;
  }

  const raw =
    input.utmSource?.trim() ||
    input.utm_source?.trim() ||
    input.sourcePlatform?.trim() ||
    input.source?.trim() ||
    input.referrer?.trim() ||
    "Reddit";

  if (!raw) return "Reddit";

  const lower = raw.toLowerCase();
  const host = hostnameFromMaybeUrl(raw);

  if (
    lower === "direct" ||
    lower === "(direct)" ||
    lower === "none" ||
    lower === "null" ||
    lower === "unknown"
  ) {
    return "Reddit";
  }

  if (
    lower.startsWith("/") ||
    lower.includes("localhost") ||
    host.includes("localhost") ||
    host.includes("app.bantico.com") ||
    host === "bantico.com"
  ) {
    return "Bantico";
  }

  if (lower.includes("instagram") || host.includes("instagram.")) {
    return "Instagram";
  }

  if (lower.includes("tiktok") || host.includes("tiktok.")) return "TikTok";
  if (lower.includes("google") || host.includes("google.")) return "Google";

  if (
    lower.includes("facebook") ||
    lower.includes("fb.com") ||
    host.includes("facebook.")
  ) {
    return "Facebook";
  }

  if (lower.includes("linkedin") || host.includes("linkedin.")) {
    return "LinkedIn";
  }

  if (lower.includes("reddit") || host.includes("reddit.")) return "Reddit";

  if (
    lower.includes("twitter") ||
    host.includes("twitter.") ||
    lower === "x" ||
    host.includes("x.com") ||
    host.includes("t.co")
  ) {
    return "X / Twitter";
  }

  if (lower.includes("youtube") || host.includes("youtube.")) return "YouTube";

  if (
    lower.includes("openai") ||
    lower.includes("chatgpt") ||
    host.includes("openai.")
  ) {
    return "ChatGPT";
  }

  if (lower.includes("perplexity") || host.includes("perplexity.")) {
    return "Perplexity";
  }

  if (
    lower.includes("claude") ||
    lower.includes("anthropic") ||
    host.includes("anthropic.")
  ) {
    return "Claude";
  }

  if (lower.includes("gemini") || host.includes("gemini.")) return "Gemini";

  if (host && host.includes(".")) return host;

  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function sourceInitial(label: string) {
  if (label.startsWith("r/")) return "r/";

  switch (label) {
    case "Google":
      return "G";
    case "Instagram":
      return "I";
    case "TikTok":
      return "T";
    case "Facebook":
      return "f";
    case "LinkedIn":
      return "in";
    case "Reddit":
      return "R";
    case "YouTube":
      return "▶";
    case "OpenAI":
    case "ChatGPT":
      return "✦";
    case "Perplexity":
      return "P";
    case "Claude":
      return "C";
    case "Gemini":
      return "G";
    case "X":
    case "Twitter":
    case "X / Twitter":
      return "X";
    case "Direct":
      return "→";
    case "Bantico":
    case "Localhost":
      return "B";
    default:
      return label.slice(0, 1).toUpperCase();
  }
}

function resolveSourceDomain(label: string) {
  if (label.startsWith("r/")) return "reddit.com";

  const mapped = SOURCE_DOMAINS[label];
  if (mapped !== undefined) return mapped;

  const raw = label
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];

  if (!raw || raw.includes("localhost")) return null;
  if (!raw.includes(".")) return null;

  return raw;
}

function getSourceImageSrc(label: string) {
  if (label === "Bantico" || label === "Localhost") return null;

  const domain = resolveSourceDomain(label);
  if (!domain) return null;

  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=${TOOLTIP_BRAND_FETCH_TOKEN}`;
}

function getTopSourceBadgeItems(visitors: TooltipVisitor[], max = 3) {
  const sourceMap = new Map<
    string,
    { label: string; count: number; countryCode: string }
  >();

  for (const visitor of visitors) {
    const label = normalizeSource(visitor);
    const existing = sourceMap.get(label);

    if (existing) {
      existing.count += 1;
    } else {
      sourceMap.set(label, {
        label,
        count: 1,
        countryCode: visitor.countryCode ?? "",
      });
    }
  }

  const sorted = Array.from(sourceMap.values()).sort((a, b) => b.count - a.count);

  return {
    items: sorted.slice(0, max),
    extra: Math.max(0, sorted.length - max),
  };
}

export function getTopPaymentSourceLabel(payments: TooltipPayment[]) {
  if (!payments.length) return null;

  const repliesBySubreddit = new Map<string, number>();

  for (const reply of payments) {
    const label = normalizeSource(reply);
    repliesBySubreddit.set(label, (repliesBySubreddit.get(label) ?? 0) + 1);
  }

  const top = Array.from(repliesBySubreddit.entries()).sort((a, b) => b[1] - a[1])[0];
  return top?.[0] ?? null;
}

export function getTopVisitorSourceLabel(visitors: TooltipVisitor[]) {
  if (!visitors.length) return null;

  const counts = new Map<string, number>();

  for (const visitor of visitors) {
    const label = normalizeSource(visitor);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
  return top?.[0] ?? null;
}

function toMoneyNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string") {
    const parsed = Number(value.replace(/[$,€£,\s]/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function formatMoney(amount: number, currency = "USD") {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: (currency || "USD").toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amount);
  } catch {
    return `$${Math.round(amount)}`;
  }
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(value || 0);
}

function compactId(value: string) {
  if (!value) return "";
  if (value.length <= 16) return value;
  return `${value.slice(0, 8)}…${value.slice(-4)}`;
}

function titleCaseWords(value: string) {
  return value
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function prettifyEmailToName(email: string) {
  const local = email.split("@")[0] || email;
  return titleCaseWords(local);
}

function visitorSearchText(visitor: TooltipVisitor) {
  return [
    visitor.status,
    visitor.leadStatus,
    visitor.latestAction,
    visitor.lastAction,
    visitor.currentPage,
    visitor.lastPage,
    visitor.path,
    visitor.subreddit,
    visitor.community,
    visitor.campaignName,
    visitor.replyStatus,
    visitor.outreachStatus,
    visitor.intentLabel,
    ...(Array.isArray(visitor.pages) ? visitor.pages : []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function hasIntentKeyword(text: string) {
  return [
    "need customers",
    "looking for customers",
    "find customers",
    "get customers",
    "customer acquisition",
    "lead generation",
    "outreach",
    "sales",
    "gtm",
    "go to market",
    "growth",
    "marketing",
    "recommend",
    "tool",
    "agency",
    "founder",
    "saas",
  ].some((word) => text.includes(word));
}

function visitorClicked(visitor: TooltipVisitor) {
  return (
    visitor.dmSent === true ||
    visitor.messageSent === true ||
    visitor.contacted === true ||
    visitor.replied === true ||
    visitor.clicked === true ||
    visitor.hasClicked === true ||
    visitor.linkClicked === true ||
    Number(visitor.clicks ?? 0) > 0 ||
    Number(visitor.clickCount ?? 0) > 0
  );
}

function visitorHighIntent(visitor: TooltipVisitor) {
  if (
    visitor.positiveReply === true ||
    visitor.interested === true ||
    visitor.replied === true ||
    visitor.highIntent === true ||
    visitor.isHighIntent === true
  ) {
    return true;
  }

  const score = Number(visitor.intentScore ?? visitor.leadScore ?? visitor.score ?? 0);

  if (Number.isFinite(score) && score >= 60) {
    return true;
  }

  const statusText = `${visitor.replyStatus ?? ""} ${visitor.outreachStatus ?? ""}`.toLowerCase();

  if (
    statusText.includes("interested") ||
    statusText.includes("positive") ||
    statusText.includes("qualified") ||
    statusText.includes("replied")
  ) {
    return true;
  }

  return hasIntentKeyword(visitorSearchText(visitor));
}

function visitorWarm(visitor: TooltipVisitor) {
  if (
    visitor.warm === true ||
    visitor.isWarm === true ||
    visitor.active === true ||
    visitor.isActive === true
  ) {
    return true;
  }

  const sessions = Number(visitor.sessions ?? visitor.visits ?? visitor.visitCount ?? 0);
  const events = Number(visitor.events ?? 0);
  const pageViews = Number(visitor.pageViews ?? visitor.pagesViewed ?? 0);
  const returnVisits = Number(visitor.returnVisits ?? visitor.returnCount ?? 0);
  const pageCount = Array.isArray(visitor.pages) ? visitor.pages.length : 0;

  return (
    visitorClicked(visitor) ||
    visitorHighIntent(visitor) ||
    sessions > 1 ||
    events > 1 ||
    pageViews > 1 ||
    pageCount > 1 ||
    returnVisits > 0
  );
}

function getPaymentProvider(payment: TooltipPayment) {
  const raw = firstCleanString(
    payment.replyStatus,
    payment.responseType,
    payment.status
  ).toLowerCase();

  if (payment.interested === true || payment.positiveReply === true) return "Positive";
  if (raw.includes("interested") || raw.includes("positive")) return "Positive";
  if (raw.includes("not interested") || raw.includes("negative")) return "Negative";
  if (raw.includes("reply") || raw.includes("replied")) return "Replied";
  if (raw.includes("delivered")) return "Delivered";

  return raw ? titleCaseWords(raw) : "Replied";
}

function getPaymentLeadKey(payment: TooltipPayment) {
  return (
    cleanText(payment.targetId) ||
    cleanText(payment.target_id) ||
    cleanText(payment.stripeCustomerId) ||
    cleanText(payment.customerEmail).toLowerCase() ||
    cleanText(payment.leadEmail).toLowerCase() ||
    payment.id
  );
}

function getPaymentLeadLabel(payment: TooltipPayment) {
  const username = cleanText(payment.redditUsername);
  if (username) return username.startsWith("u/") ? username : `u/${username}`;

  const explicitName = cleanText(payment.leadName) || cleanText(payment.customerName);
  if (explicitName) return explicitName;

  const email = cleanText(payment.leadEmail) || cleanText(payment.customerEmail);
  if (email) return prettifyEmailToName(email);

  return displaySourceLabel(normalizeSource(payment));
}

function getPaymentLeadMeta(payment: TooltipPayment) {
  const source = displaySourceLabel(normalizeSource(payment));
  const provider = getPaymentProvider(payment);
  const campaign =
    cleanText(payment.campaignName) ||
    cleanText(payment.utmCampaign) ||
    cleanText(payment.utm_campaign) ||
    cleanText(payment.campaignId) ||
    cleanText(payment.campaign_id);

  if (campaign) return `${source} · ${provider} · ${compactId(campaign)}`;
  return `${source} · ${provider}`;
}

function getTopCampaignLabel(payments: TooltipPayment[]) {
  const counts = new Map<string, number>();

  for (const payment of payments) {
    const label =
      cleanText(payment.campaignName) ||
      cleanText(payment.utmCampaign) ||
      cleanText(payment.utm_campaign) ||
      cleanText(payment.campaignId) ||
      cleanText(payment.campaign_id);

    if (!label) continue;

    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

function normalizeApiEventName(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/^core_/, "")
    .replace(/^custom_/, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function prettyEventName(value: string) {
  const normalized = normalizeApiEventName(value);
  if (!normalized) return "Campaign action";
  return titleCaseWords(normalized);
}

function getApiEventType(event: TooltipApiEvent) {
  return firstCleanString(
    event.eventName,
    event.name,
    event.eventType,
    event.type,
    event.customEventName
  );
}

function getApiEventCount(event: TooltipApiEvent) {
  const value = Number(event.events ?? event.eventCount ?? event.eventsCount ?? 1);
  return Number.isFinite(value) && value > 0 ? value : 1;
}

function getApiEventLeadKey(event: TooltipApiEvent, index: number) {
  return firstCleanString(
    event.leadId,
    event.email,
    event.customerEmail,
    event.visitorId,
    event.fingerprint,
    event.userId,
    event.anonymousId,
    event.sessionId,
    event.eventId,
    event.logicalEventId,
    event.id,
    `api-${index}`
  );
}

function getApiEventSourceLabel(event: TooltipApiEvent) {
  return normalizeSource(event);
}

function getApiEventSource(event: TooltipApiEvent[]) {
  const map = new Map<
    string,
    { label: string; count: number; countryCode?: string }
  >();

  for (const item of event) {
    const label = getApiEventSourceLabel(item);
    const existing = map.get(label);

    if (existing) {
      existing.count += getApiEventCount(item);
      if (!existing.countryCode && item.countryCode) {
        existing.countryCode = item.countryCode;
      }
    } else {
      map.set(label, {
        label,
        count: getApiEventCount(item),
        countryCode: item.countryCode,
      });
    }
  }

  return Array.from(map.values()).sort((a, b) => b.count - a.count)[0] ?? null;
}

function getApiEventLines(events: TooltipApiEvent[]) {
  const map = new Map<string, ApiEventLine>();

  events.forEach((event, index) => {
    const eventName = getApiEventType(event);
    const normalized = normalizeApiEventName(eventName);
    const key = normalized || `api-${index}`;
    const existing = map.get(key);
    const count = getApiEventCount(event);

    const path = firstCleanString(event.page, event.path, event.url, event.href);
    const meta = path ? compactId(path) : displaySourceLabel(getApiEventSourceLabel(event));

    if (existing) {
      existing.count += count;
    } else {
      map.set(key, {
        id: key,
        label: prettyEventName(eventName),
        meta,
        count,
      });
    }
  });

  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

function uniqueApiActorCount(events: TooltipApiEvent[]) {
  const ids = new Set<string>();

  events.forEach((event, index) => {
    ids.add(getApiEventLeadKey(event, index));
  });

  return ids.size;
}

function getApiTotalActivity(events: TooltipApiEvent[]) {
  return events.reduce((sum, event) => sum + getApiEventCount(event), 0);
}

function getApiPathCount(events: TooltipApiEvent[]) {
  const paths = new Set<string>();

  for (const event of events) {
    const path = firstCleanString(event.page, event.path, event.url, event.href);
    if (path) paths.add(path);
  }

  return paths.size;
}

function hashString(value: string) {
  let hash = 0;

  for (let i = 0; i < value.length; i += 1) {
    hash += value.charCodeAt(i);
  }

  return Math.abs(hash);
}

function BoringAvatar({
  name,
  size = 28,
}: {
  name: string;
  size?: number;
}) {
  const reactId = React.useId();
  const hash = hashString(String(name || "mention"));

  const variants = [
    {
      bg: "#43BCCD",
      p1: "#2D3047",
      p2: "#FF6B6B",
      t1: "translate(0 0) rotate(256 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-24 40 40) scale(1.2)",
    },
    {
      bg: "#F86624",
      p1: "#EA3546",
      p2: "#43BCCD",
      t1: "translate(0 0) rotate(352 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-168 40 40) scale(1.2)",
    },
    {
      bg: "#6BCB77",
      p1: "#4D96FF",
      p2: "#845EC2",
      t1: "translate(0 0) rotate(-304 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(96 40 40) scale(1.2)",
    },
    {
      bg: "#FF6B6B",
      p1: "#FFD93D",
      p2: "#6BCB77",
      t1: "translate(-4 4) rotate(-220 40 40) scale(1.4)",
      t2: "translate(2 -2) rotate(330 40 40) scale(1.4)",
    },
    {
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-6 6) rotate(-166 40 40) scale(1.3)",
      t2: "translate(-5 5) rotate(-69 40 40) scale(1.3)",
    },
    {
      bg: "#845EC2",
      p1: "#F9C80E",
      p2: "#F86624",
      t1: "translate(-4 4) rotate(-348 40 40) scale(1.4)",
      t2: "translate(-2 2) rotate(-162 40 40) scale(1.4)",
    },
    {
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-2 2) rotate(-146 40 40) scale(1.5)",
      t2: "translate(7 -7) rotate(39 40 40) scale(1.5)",
    },
    {
      bg: "#EA3546",
      p1: "#43BCCD",
      p2: "#2D3047",
      t1: "translate(2 2) rotate(234 40 40) scale(1.5)",
      t2: "translate(3 -3) rotate(171 40 40) scale(1.5)",
    },
    {
      bg: "#F9C80E",
      p1: "#4D96FF",
      p2: "#EA3546",
      t1: "translate(-5 3) rotate(118 40 40) scale(1.35)",
      t2: "translate(4 -4) rotate(-72 40 40) scale(1.35)",
    },
    {
      bg: "#2D3047",
      p1: "#43BCCD",
      p2: "#F86624",
      t1: "translate(-3 5) rotate(-288 40 40) scale(1.45)",
      t2: "translate(5 -1) rotate(44 40 40) scale(1.45)",
    },
    {
      bg: "#FFD93D",
      p1: "#FF6B6B",
      p2: "#845EC2",
      t1: "translate(3 3) rotate(205 40 40) scale(1.3)",
      t2: "translate(-4 -2) rotate(-115 40 40) scale(1.3)",
    },
    {
      bg: "#00C2A8",
      p1: "#4D96FF",
      p2: "#F9C80E",
      t1: "translate(-6 2) rotate(310 40 40) scale(1.4)",
      t2: "translate(4 4) rotate(128 40 40) scale(1.4)",
    },
    {
      bg: "#C34A36",
      p1: "#F9C80E",
      p2: "#43BCCD",
      t1: "translate(2 -4) rotate(-42 40 40) scale(1.45)",
      t2: "translate(-3 3) rotate(244 40 40) scale(1.45)",
    },
    {
      bg: "#B5B3F9",
      p1: "#8B7CF6",
      p2: "#4D96FF",
      t1: "translate(-4 2) rotate(156 40 40) scale(1.35)",
      t2: "translate(3 -5) rotate(-186 40 40) scale(1.35)",
    },
    {
      bg: "#8B7CF6",
      p1: "#C9C3FF",
      p2: "#43BCCD",
      t1: "translate(2 2) rotate(88 40 40) scale(1.4)",
      t2: "translate(-4 4) rotate(-256 40 40) scale(1.4)",
    },
    {
      bg: "#181925",
      p1: "#8B7CF6",
      p2: "#F9C80E",
      t1: "translate(-3 4) rotate(-128 40 40) scale(1.45)",
      t2: "translate(4 -4) rotate(214 40 40) scale(1.45)",
    },
  ];

  const variant = variants[hash % variants.length];
  const safeId = `${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${hash}`;
  const maskId = `tooltip-avatar-mask-${safeId}`;
  const filterId = `tooltip-avatar-filter-${safeId}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      role="img"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      className="block"
      aria-hidden="true"
    >
      <mask
        id={maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="80"
        height="80"
      >
        <rect width="80" height="80" rx="160" fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${maskId})`}>
        <rect width="80" height="80" fill={variant.bg} />

        <path
          filter={`url(#${filterId})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={variant.p1}
          transform={variant.t1}
        />

        <path
          filter={`url(#${filterId})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={variant.p2}
          transform={variant.t2}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>

      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
          <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
        </filter>
      </defs>
    </svg>
  );
}

function BanticoMark({ size = 12 }: { size?: number }) {
  const cell = Math.max(3, Math.round(size * 0.42));
  const gap = Math.max(1, Math.round(size * 0.08));

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute rounded-[4px]"
        style={{
          left: 0,
          top: 0,
          width: cell,
          height: cell,
          background: BRAND_COLOR,
        }}
      />
      <span
        className="absolute rounded-[4px]"
        style={{
          left: cell + gap,
          top: 0,
          width: cell,
          height: cell,
          background: BRAND_COLOR,
        }}
      />
      <span
        className="absolute rounded-[4px]"
        style={{
          left: 0,
          top: cell + gap,
          width: cell,
          height: cell,
          background: BRAND_COLOR,
        }}
      />
      <span
        className="absolute rounded-[4px]"
        style={{
          left: cell + gap,
          top: cell + gap,
          width: cell,
          height: cell,
          background: BRAND_COLOR,
          opacity: 0.75,
        }}
      />
    </div>
  );
}

export function SourceIcon({
  label,
  countryCode,
  size = 16,
}: ProjectAwareProps & {
  label: string;
  countryCode?: string;
  size?: number;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const normalizedLabel = displaySourceLabel(label);
  const isBrandSource =
    normalizedLabel === "Bantico" || label === "Bantico" || label === "Localhost";

  useEffect(() => {
    setImgFailed(false);
  }, [label, normalizedLabel]);

  const imgSrc = isBrandSource
    ? null
    : imgFailed
      ? null
      : getSourceImageSrc(normalizedLabel);

  const bg =
    normalizedLabel === "Google" || normalizedLabel === "ChatGPT"
      ? "#ffffff"
      : normalizedLabel === "Direct"
        ? "#f4f4f5"
        : isBrandSource
          ? "#ffffff"
          : sourceColor(normalizedLabel);

  const fg =
    normalizedLabel === "Google"
      ? "#4285F4"
      : normalizedLabel === "ChatGPT"
        ? "#10b981"
        : normalizedLabel === "Direct"
          ? "#52525b"
          : isBrandSource
            ? BRAND_COLOR
            : "#ffffff";
return (
    <div
      className="relative shrink-0 overflow-visible"
      style={{ width: size, height: size }}
    >
      <div
        className="flex h-full w-full items-center justify-center overflow-hidden rounded-full p-[1px] font-medium"
        style={{
          backgroundColor: bg,
          color: fg,
          fontSize: size <= 16 ? 9 : 10,
          lineHeight: 1,
        }}
      >
        {isBrandSource ? (
          <BanticoMark size={Math.max(10, Math.round(size * 0.72))} />
        ) : imgSrc ? (
          <img
            src={imgSrc}
            alt={normalizedLabel}
            className="h-full w-full object-contain"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <span>{sourceInitial(normalizedLabel)}</span>
        )}
      </div>
    </div>
  );
}

function LeadAvatar({
  seed,
  countryCode,
  size = 28,
}: {
  seed: string;
  countryCode?: string;
  size?: number;
}) {
return (
    <div
      className="relative shrink-0 overflow-visible"
      style={{ width: size, height: size }}
    >
      <div
        className="overflow-hidden rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]"
        style={{ width: size, height: size }}
      >
        <BoringAvatar name={seed} size={size} />
      </div>
    </div>
  );
}

function ConvertedLeadAvatarStack({
  leads,
  max = 4,
}: {
  leads: ConvertedLeadLine[];
  max?: number;
}) {
  if (!leads.length) return null;

  const visible = leads.slice(0, max);
  const extra = Math.max(0, leads.length - max);

  return (
    <div className="flex items-center">
      <div className="flex items-center">
        {visible.map((lead, index) => (
          <div
            key={lead.id}
            className={index === 0 ? "relative" : "relative -ml-2.5"}
            style={{ zIndex: visible.length - index }}
          >
            <LeadAvatar
              seed={`campaign:${lead.id}:${lead.label || ""}`}
              countryCode={lead.countryCode}
              size={28}
            />
          </div>
        ))}

        {extra > 0 ? (
          <div
            className="relative -ml-2.5 flex h-7 min-w-[28px] items-center justify-center rounded-full bg-[#F8F8F8] px-1.5 text-[10px] font-normal text-[#4B5563] shadow-[0_0_0_1px_rgba(0,0,0,0.06)]"
            style={{ zIndex: 0 }}
          >
            +{extra}
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function TopSourceBadge({
  left,
  label,
  top = 0,
  tone = "default",
}: ProjectAwareProps & {
  left: number;
  label: string;
  top?: number;
  tone?: "default" | "buyer" | "api";
}) {
  const [imgFailed, setImgFailed] = useState(false);

  const normalizedLabel = displaySourceLabel(label);
  const isBrandSource =
    normalizedLabel === "Bantico" || label === "Bantico" || label === "Localhost";

  useEffect(() => {
    setImgFailed(false);
  }, [label, normalizedLabel]);

  const imgSrc = isBrandSource
    ? null
    : imgFailed
      ? null
      : getSourceImageSrc(normalizedLabel);

  const outerShadow =
    tone === "buyer"
      ? "0px 2px 8px rgba(239,201,138,0.22), 0px 0px 0px 1px rgba(239,201,138,0.42)"
      : tone === "api"
        ? "0px 2px 8px rgba(139,124,246,0.18), 0px 0px 0px 1px rgba(139,124,246,0.28)"
        : "0px 1px 3px rgba(0,0,0,0.12)";

  const ringColor =
    tone === "buyer" ? "#A1DDA1" : tone === "api" ? BRAND_COLOR : "transparent";

  return (
    <div
      className="pointer-events-none absolute z-[40] -translate-x-1/2"
      style={{ left, top }}
    >
      <div
        className="flex h-6 w-6 items-center justify-center rounded-full bg-white"
        style={{
          boxShadow: outerShadow,
          border: `1px solid ${ringColor}`,
        }}
      >
        <div className="flex h-4 w-4 items-center justify-center overflow-hidden rounded-full bg-white">
          {isBrandSource ? (
            <BanticoMark size={12} />
          ) : imgSrc ? (
            <img
              src={imgSrc}
              alt={normalizedLabel}
              className="h-full w-full object-contain"
              onError={() => setImgFailed(true)}
            />
          ) : (
            <span className="text-[9px] font-normal leading-none text-zinc-700">
              {sourceInitial(normalizedLabel)}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

type OutreachPersonLine = {
  key: string;
  label: string;
  status: "Sent" | "Replied" | "Interested" | "Meeting";
  rank: number;
  avatarUrl?: string;
};

function getOutreachPersonStatus(
  visitor: TooltipVisitor,
): OutreachPersonLine["status"] | null {
  const statusText =
    [
      visitor.replyStatus,
      visitor.outreachStatus,
      visitor.intentLabel,
      visitor.status,
      visitor.leadStatus,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

  if (
    statusText.includes("meeting") ||
    statusText.includes("booked")
  ) {
    return "Meeting";
  }

  if (
    visitor.interested === true ||
    visitor.positiveReply === true ||
    statusText.includes("interested") ||
    statusText.includes("positive") ||
    statusText.includes("qualified")
  ) {
    return "Interested";
  }

  if (
    visitor.replied === true ||
    statusText.includes("replied") ||
    statusText.includes("reply")
  ) {
    return "Replied";
  }

  if (
    visitor.dmSent === true ||
    visitor.messageSent === true ||
    visitor.contacted === true ||
    statusText.includes("sent") ||
    statusText.includes("sending")
  ) {
    return "Sent";
  }

  return null;
}

function getOutreachPersonAvatar(
  visitor: TooltipVisitor,
) {
  return firstCleanString(
    visitor.redditAvatarUrl,
    visitor.avatarUrl,
    visitor.profileImageUrl,
    visitor.profilePicture,
    visitor.snoovatarImg,
    visitor.iconImg,
  );
}

function getOutreachPeople(
  visitors: TooltipVisitor[],
) {
  const rankByStatus: Record<
    OutreachPersonLine["status"],
    number
  > = {
    Sent: 1,
    Replied: 2,
    Interested: 3,
    Meeting: 4,
  };

  const byUsername =
    new Map<
      string,
      OutreachPersonLine
    >();

  visitors.forEach(
    (visitor, index) => {
      const username =
        cleanText(
          visitor.redditUsername,
        )
          .replace(/^\/?u\//i, "")
          .replace(/^@/, "")
          .trim();

      const status =
        getOutreachPersonStatus(
          visitor,
        );

      if (!username || !status) {
        return;
      }

      const key =
        username.toLowerCase();

      const next: OutreachPersonLine = {
        key:
          cleanText(visitor.id) ||
          cleanText(
            visitor.visitorId,
          ) ||
          `${key}-${index}`,
        label:
          `u/${username}`,
        status,
        rank:
          rankByStatus[status],
        avatarUrl:
          getOutreachPersonAvatar(
            visitor,
          ) || undefined,
      };

      const existing =
        byUsername.get(key);

      if (
        !existing ||
        next.rank >
          existing.rank
      ) {
        byUsername.set(
          key,
          next,
        );
        return;
      }

      if (
        existing &&
        !existing.avatarUrl &&
        next.avatarUrl
      ) {
        byUsername.set(
          key,
          {
            ...existing,
            avatarUrl:
              next.avatarUrl,
          },
        );
      }
    },
  );

  return Array.from(
    byUsername.values(),
  ).sort(
    (first, second) =>
      second.rank -
      first.rank ||
      first.label.localeCompare(
        second.label,
      ),
  );
}

function OutreachPeopleStack({
  visitors,
}: {
  visitors: TooltipVisitor[];
}) {
  const people =
    useMemo(
      () =>
        getOutreachPeople(
          visitors,
        ),
      [visitors],
    );

  if (!people.length) {
    return null;
  }

  const visible =
    people.slice(0, 3);

  const extra =
    Math.max(
      0,
      people.length -
        visible.length,
    );

  return (
    <div className="mt-2 flex items-center border-t border-[#ECECEC] pt-2">
      <div className="flex items-center">
        {visible.map(
          (person, index) => (
            <div
              key={person.key}
              className={index === 0 ? 'relative' : 'relative -ml-2'}
              title={`${person.label} — ${person.status}`}
            >
              <div className="h-6 w-6 overflow-hidden rounded-full border border-white bg-[#F5F5F5] shadow-[0_1px_2px_rgba(15,23,42,0.10)]">
                {person.avatarUrl ? (
                  <img
                    src={person.avatarUrl}
                    alt={person.label}
                    className="h-full w-full object-cover"
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    decoding="async"
                  />
                ) : (
                  <span
                    className="flex h-full w-full items-center justify-center bg-[#F5F5F5] text-[8px] font-medium text-[#9CA3AF]"
                    aria-hidden="true"
                  >
                    r/
                  </span>
                )}
              </div>
            </div>
          ),
        )}

        {extra > 0 ? (
          <div className="relative -ml-2 flex h-6 w-6 items-center justify-center rounded-full border border-white bg-[#F5F5F5] text-[10px] font-medium text-[#6B7280] shadow-[0_1px_2px_rgba(15,23,42,0.10)]">
            +{extra}
          </div>
        ) : null}
      </div>
    </div>
  );
}


/*
 * Kept for compatibility with any existing imports.
 * Insights now shows Reddit people/statuses instead of subreddit sources.
 */
export function SourceStack({
  visitors,
}: ProjectAwareProps & {
  visitors: TooltipVisitor[];
}) {
  return (
    <OutreachPeopleStack
      visitors={visitors}
    />
  );
}


function TooltipMetricRow({
  icon,
  label,
  value,
  muted = false,
  dotColor,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string | number;
  muted?: boolean;
  dotColor?: string;
}) {
  return (
    <div className="flex items-center gap-2">
      <div
        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center ${
          muted ? "text-[#9CA3AF]" : "text-[#111827]"
        }`}
      >
        {dotColor ? (
          <span
            className="h-1.5 w-1.5 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        ) : (
          icon
        )}
      </div>

      <span
        className={`flex-1 text-[12px] font-normal ${
          muted ? "text-[#6B7280]" : "text-[#111827]"
        }`}
      >
        {label}
      </span>

      <span
        className={`text-[12px] font-normal ${
          muted ? "text-[#6B7280]" : "text-[#111827]"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function VisitorHoverTooltip({
  left,
  top = 8,
  title,
  people,
  views,
  hoveredVisitors,
  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  ownerUid,
  ownerUidForReads,
  projectId,
  projectIdForReads,
  projectIds,
  accessScope,
  workspaceRole,
  role,
  canAccessProject,
}: ProjectAwareProps & {
  left: number;
  top?: number;
  title: string;
  people: string;
  views: string;
  hoveredVisitors: TooltipVisitor[];
}) {
  const resolvedScope = useResolvedTooltipScope({
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    ownerUid,
    ownerUidForReads,
    projectId,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    role,
    canAccessProject,
  });

  useTooltipRightPanelBridge(resolvedScope);

  const outreachPeople =
    useMemo(
      () =>
        getOutreachPeople(
          hoveredVisitors,
        ),
      [hoveredVisitors],
    );

  const sentPeopleCount =
    outreachPeople.filter(
      (person) =>
        person.status ===
          "Sent",
    ).length;

  const repliedPeopleCount =
    outreachPeople.filter(
      (person) =>
        person.status ===
          "Replied" ||
        person.status ===
          "Interested" ||
        person.status ===
          "Meeting",
    ).length;

  const dmsSent =
    Math.max(
      Number.parseInt(
        String(views),
        10,
      ) || 0,
      sentPeopleCount,
    );

  return (
    <div
      className="pointer-events-none absolute left-0 z-[999] overflow-visible"
      style={{ left, top }}
      aria-hidden="true"
      role="tooltip"
    >
      <motion.div
        className="w-[212px] overflow-visible rounded-[18px] bg-white shadow-[0_18px_40px_rgba(15,23,42,0.12)]"
        initial={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        transition={TOOLTIP_SPRING}
      >
        <h4 className="px-3 py-2 text-[11px] font-medium text-[#6B7280]">
          {title}
        </h4>

        <div className="space-y-1.5 overflow-visible px-3 pb-3">
          <TooltipMetricRow
            label="Leads found"
            value={people}
            dotColor={BRAND_COLOR}
          />

          <TooltipMetricRow
            label="DMs sent"
            value={dmsSent}
            dotColor="#D7D9DF"
          />

          <TooltipMetricRow
            label="Replies"
            value={repliedPeopleCount}
            dotColor="#33C758"
          />

          <OutreachPeopleStack
            visitors={
              hoveredVisitors
            }
          />
        </div>
      </motion.div>
    </div>
  );
}

export function ApiEventsHoverTooltip({
  left,
  top = 8,
  title,
  hoveredApiEvents,
  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  ownerUid,
  ownerUidForReads,
  projectId,
  projectIdForReads,
  projectIds,
  accessScope,
  workspaceRole,
  role,
  canAccessProject,
}: ProjectAwareProps & {
  left: number;
  top?: number;
  title: string;
  hoveredApiEvents: TooltipApiEvent[];
}) {
  const resolvedScope = useResolvedTooltipScope({
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    ownerUid,
    ownerUidForReads,
    projectId,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    role,
    canAccessProject,
  });

  useTooltipRightPanelBridge(resolvedScope);

  const totalEvents = useMemo(
    () => getApiTotalActivity(hoveredApiEvents),
    [hoveredApiEvents]
  );

  const uniqueActors = useMemo(
    () => uniqueApiActorCount(hoveredApiEvents),
    [hoveredApiEvents]
  );

  const uniquePaths = useMemo(
    () => getApiPathCount(hoveredApiEvents),
    [hoveredApiEvents]
  );

  const topSource = useMemo(
    () => getApiEventSource(hoveredApiEvents),
    [hoveredApiEvents]
  );

  const eventLines = useMemo(
    () => getApiEventLines(hoveredApiEvents),
    [hoveredApiEvents]
  );

  const topEvent = eventLines[0];

  return (
    <div
      className="pointer-events-none absolute left-0 z-[999] overflow-visible"
      style={{ left, top }}
      aria-hidden="true"
      role="tooltip"
    >
      <motion.div
        className="w-[252px] overflow-hidden rounded-[20px] bg-white px-3.5 py-3 shadow-[0_20px_50px_rgba(15,23,42,0.14)]"
        initial={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        transition={TOOLTIP_SPRING}
      >
        <div className="mb-2.5 text-[11px] font-medium text-[#6B7280]">
          {title}
        </div>

        <div className="space-y-1.5">
          <TooltipMetricRow
            label="Campaign actions"
            value={formatCount(totalEvents)}
            icon={<Activity size={13} strokeWidth={1.9} />}
            dotColor={API_EVENT_COLOR}
          />

          <TooltipMetricRow
            label="Leads touched"
            value={formatCount(uniqueActors)}
            icon={<UsersRound size={13} strokeWidth={1.9} />}
          />

          <TooltipMetricRow
            label="Threads touched"
            value={formatCount(uniquePaths)}
            icon={<Code2 size={13} strokeWidth={1.9} />}
            muted
          />
        </div>

        <div className="my-3 h-px bg-black/[0.06]" />

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
            <Bot size={12} strokeWidth={1.9} />
            <span>Top action</span>
          </div>

          {topEvent ? (
            <div className="flex items-center gap-2">
              <div className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#8B7CF6]/10">
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: API_EVENT_COLOR }}
                />
              </div>

              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-normal text-[#111827]">
                  {topEvent.label}
                </div>

                <div className="truncate text-[10.5px] font-medium text-[#6B7280]">
                  {topEvent.meta}
                </div>
              </div>

              <div className="text-[12px] font-normal text-[#111827]">
                {formatCount(topEvent.count)}
              </div>
            </div>
          ) : (
            <div className="text-[12px] font-normal text-[#111827]">
              No campaign action yet
            </div>
          )}
        </div>

        <div className="my-3 h-px bg-black/[0.06]" />

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
            <Route size={12} strokeWidth={1.9} />
            <span>Top subreddit</span>
          </div>

          {topSource ? (
            <div className="flex items-center gap-2">
              <SourceIcon
                label={topSource.label}
                countryCode={topSource.countryCode}
                size={18}
              />

              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-normal text-[#111827]">
                  {displaySourceLabel(topSource.label)}
                </div>
              </div>

              <div className="text-[12px] font-normal text-[#111827]">
                {formatCount(topSource.count)}
              </div>
            </div>
          ) : (
            <div className="text-[12px] font-normal text-[#111827]">
              No subreddit yet
            </div>
          )}

          <p className="mt-2 text-[11px] leading-[1.45] text-[#6B7280]">
            {topSource
              ? `Most campaign activity came from ${displaySourceLabel(
                  topSource.label
                )}.`
              : "No attributed subreddit yet."}
          </p>
        </div>

        {eventLines.length > 1 ? (
          <>
            <div className="my-3 h-px bg-black/[0.06]" />

            <div>
              <div className="mb-2 text-[11px] font-medium text-[#6B7280]">
                Action mix
              </div>

              <div className="space-y-1.5">
                {eventLines.slice(0, 4).map((line) => (
                  <div
                    key={line.id}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="truncate text-[12px] font-normal text-[#111827]">
                      {line.label}
                    </span>

                    <span className="text-[12px] font-normal text-[#111827]">
                      {formatCount(line.count)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}
      </motion.div>
    </div>
  );
}

export function BuyerHoverTooltip({
  left,
  top = 8,
  title,
  hoveredPayments,
  previousPayments,
  hoveredVisitors,
  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  ownerUid,
  ownerUidForReads,
  projectId,
  projectIdForReads,
  projectIds,
  accessScope,
  workspaceRole,
  role,
  canAccessProject,
}: ProjectAwareProps & {
  left: number;
  top?: number;
  title: string;
  hoveredPayments: TooltipPayment[];
  previousPayments: TooltipPayment[];
  hoveredVisitors: TooltipVisitor[];
}) {
  const resolvedScope = useResolvedTooltipScope({
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    ownerUid,
    ownerUidForReads,
    projectId,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    role,
    canAccessProject,
  });

  useTooltipRightPanelBridge(resolvedScope);

  const replyCount = useMemo(() => {
    const ids = new Set<string>();
    hoveredPayments.forEach((reply) => ids.add(getPaymentLeadKey(reply)));
    return ids.size;
  }, [hoveredPayments]);

  const previousReplyCount = useMemo(() => {
    const ids = new Set<string>();
    previousPayments.forEach((reply) => ids.add(getPaymentLeadKey(reply)));
    return ids.size;
  }, [previousPayments]);

  const positiveReplyCount = useMemo(() => {
    const ids = new Set<string>();

    hoveredPayments.forEach((reply) => {
      const status = firstCleanString(
        reply.replyStatus,
        reply.responseType,
        reply.status
      ).toLowerCase();

      if (
        reply.interested === true ||
        reply.positiveReply === true ||
        status.includes("interested") ||
        status.includes("positive")
      ) {
        ids.add(getPaymentLeadKey(reply));
      }
    });

    return ids.size;
  }, [hoveredPayments]);

  const outcomeLines = useMemo(() => {
    const map = new Map<string, number>();

    hoveredPayments.forEach((reply) => {
      const outcome = getPaymentProvider(reply);
      map.set(outcome, (map.get(outcome) ?? 0) + 1);
    });

    return Array.from(map.entries())
      .map(([outcome, count]) => ({ outcome, count }))
      .sort((a, b) => b.count - a.count);
  }, [hoveredPayments]);

  const topSubreddit = useMemo(() => {
    if (!hoveredPayments.length) return null;

    const counts = new Map<
      string,
      { label: string; count: number; countryCode?: string }
    >();

    hoveredPayments.forEach((reply) => {
      const label = normalizeSource(reply);
      const current = counts.get(label);

      if (current) {
        current.count += 1;
      } else {
        counts.set(label, {
          label,
          count: 1,
          countryCode: reply.countryCode || undefined,
        });
      }
    });

    return Array.from(counts.values()).sort((a, b) => b.count - a.count)[0] ?? null;
  }, [hoveredPayments]);

  const topCampaign = useMemo(
    () => getTopCampaignLabel(hoveredPayments),
    [hoveredPayments]
  );

  const repliedLeads = useMemo(() => {
    const map = new Map<string, ConvertedLeadLine>();

    hoveredPayments.forEach((reply) => {
      const id = getPaymentLeadKey(reply);
      const current = map.get(id);

      if (current) {
        current.amount += 1;
      } else {
        const sourceLabel = normalizeSource(reply);

        map.set(id, {
          id,
          label: getPaymentLeadLabel(reply),
          meta: getPaymentLeadMeta(reply),
          sourceLabel,
          amount: 1,
          countryCode: reply.countryCode || undefined,
        });
      }
    });

    return Array.from(map.values()).sort((a, b) => b.amount - a.amount);
  }, [hoveredPayments]);

  const topSubredditCountryCode: string | undefined =
    topSubreddit?.countryCode ??
    hoveredVisitors.find(
      (visitor) => normalizeSource(visitor) === topSubreddit?.label
    )?.countryCode ??
    undefined;

  const leadSummaryText = useMemo(() => {
    if (!repliedLeads.length) return "No replies yet.";

    const names = repliedLeads.slice(0, 2).map((lead) => lead.label);
    const remaining = Math.max(0, repliedLeads.length - names.length);

    return remaining > 0
      ? `${names.join(", ")} +${remaining} more`
      : names.join(", ");
  }, [repliedLeads]);

  return (
    <div
      className="pointer-events-none absolute left-0 z-[999] overflow-visible"
      style={{ left, top }}
      aria-hidden="true"
      role="tooltip"
    >
      <motion.div
        className="w-[252px] overflow-hidden rounded-[20px] bg-white px-3.5 py-3 shadow-[0_20px_50px_rgba(15,23,42,0.14)]"
        initial={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        transition={TOOLTIP_SPRING}
      >
        <div className="mb-2.5 text-[11px] font-medium text-[#6B7280]">
          {title}
        </div>

        <div className="space-y-1.5">
          <TooltipMetricRow
            label="Replies"
            value={formatCount(replyCount)}
            icon={<UsersRound size={13} strokeWidth={1.9} />}
          />

          <TooltipMetricRow
            label="Positive replies"
            value={formatCount(positiveReplyCount)}
            icon={<Flame size={13} strokeWidth={1.9} />}
          />

          <TooltipMetricRow
            label="Previous period"
            value={formatCount(previousReplyCount)}
            icon={<History size={13} strokeWidth={1.9} />}
            muted
          />
        </div>

        <div className="my-3 h-px bg-black/[0.06]" />

        <div>
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
            <Route size={12} strokeWidth={1.9} />
            <span>Top subreddit</span>
          </div>

          {topSubreddit ? (
            <div className="flex items-center gap-2">
              <SourceIcon
                label={topSubreddit.label}
                countryCode={topSubredditCountryCode}
                size={18}
              />

              <div className="min-w-0 flex-1">
                <div className="truncate text-[12px] font-normal text-[#111827]">
                  {displaySourceLabel(topSubreddit.label)}
                </div>
              </div>

              <div className="text-[12px] font-normal text-[#111827]">
                {formatCount(topSubreddit.count)}
              </div>
            </div>
          ) : (
            <div className="text-[12px] font-normal text-[#111827]">
              No subreddit yet
            </div>
          )}

          <p className="mt-2 text-[11px] leading-[1.45] text-[#6B7280]">
            {topSubreddit
              ? `Most replies came from ${displaySourceLabel(topSubreddit.label)}.`
              : "No subreddit has generated a reply in this window yet."}
          </p>
        </div>

        {topCampaign ? (
          <>
            <div className="my-3 h-px bg-black/[0.06]" />

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
                <Megaphone size={12} strokeWidth={1.9} />
                <span>Campaign</span>
              </div>

              <div className="truncate text-[12px] font-normal text-[#111827]">
                {compactId(topCampaign)}
              </div>
            </div>
          </>
        ) : null}

        {outcomeLines.length > 0 ? (
          <>
            <div className="my-3 h-px bg-black/[0.06]" />

            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
                <Target size={12} strokeWidth={1.9} />
                <span>Reply outcomes</span>
              </div>

              <div className="space-y-1.5">
                {outcomeLines.map((line) => (
                  <div
                    key={line.outcome}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-[12px] font-normal text-[#111827]">
                      {line.outcome}
                    </span>

                    <span className="text-[12px] font-normal text-[#111827]">
                      {formatCount(line.count)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {repliedLeads.length > 0 ? (
          <>
            <div className="my-3 h-px bg-black/[0.06]" />

            <div>
              <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-[#6B7280]">
                <MousePointerClick size={12} strokeWidth={1.9} />
                <span>Replied leads</span>
              </div>

              <div className="flex items-center gap-3">
                <ConvertedLeadAvatarStack leads={repliedLeads} max={4} />

                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-normal text-[#111827]">
                    {formatCount(replyCount)} replied leads
                  </div>

                  <div className="truncate text-[10.5px] font-medium text-[#6B7280]">
                    {leadSummaryText}
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </motion.div>
    </div>
  );
}
