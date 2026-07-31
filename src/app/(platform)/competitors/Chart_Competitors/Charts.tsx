// Charts.tsx

"use client";

import React, { useMemo, useEffect, useState } from "react";
import type { Timeline } from "@/components/Home/Top_Stats/page";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import VisitorsChartView, {
  type BucketConfig,
  type FirestoreVisitor,
  type TopSourceInfo,
  type StripePayment,
  type DashboardApiEvent,
} from "./VisitorsChartView";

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

type ChartsProps = ProjectAwareProps & {
  timeline?: Timeline | null;
  selectedCompetitorName?: string | null;
};

type BanticoScopeLike = ProjectAwareProps & {
  uid?: string | null;
  userId?: string | null;
  authUid?: string | null;

  selectedWorkspaceId?: string | null;
  currentWorkspaceId?: string | null;
  activeWorkspaceId?: string | null;

  selectedProjectId?: string | null;
  currentProjectId?: string | null;
  activeProjectId?: string | null;

  setRightPanelContext?: (value: Record<string, unknown>) => void;
  setRightPanelScope?: (value: Record<string, unknown>) => void;
  setPanelContext?: (value: Record<string, unknown>) => void;
};

type ResolvedDemoScope = {
  ownerUidForReads: string;
  workspaceIdForReads: string;
  businessIdForReads: string;
  projectIdForReads: string;
  projectIds: string[];
  accessScope: AccessScope;
  workspaceRole: string;
  canAccessProject: boolean;
  rawScope: BanticoScopeLike;
};

function cleanString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

function firstCleanString(...values: unknown[]) {
  for (const value of values) {
    const text = cleanString(value);

    if (
      text &&
      text !== "null" &&
      text !== "undefined" &&
      text !== "false" &&
      text !== "[object Object]"
    ) {
      return text;
    }
  }

  return "";
}

function uniqueStrings(values: unknown[]) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const text = cleanString(value);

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
          cleanString(record.projectId) ||
          cleanString(record.id) ||
          cleanString(record.slug)
        );
      }

      return "";
    })
  );
}

function useResolvedDemoScope(input: ProjectAwareProps): ResolvedDemoScope {
  const rawScope = useBanticoScope() as BanticoScopeLike;

  const ownerUidForReads =
    firstCleanString(
      input.ownerUidForReads,
      rawScope.ownerUidForReads,
      input.ownerUid,
      rawScope.ownerUid,
      input.businessIdForReads,
      rawScope.businessIdForReads,
      input.businessId,
      rawScope.businessId,
      input.workspaceIdForReads,
      rawScope.workspaceIdForReads,
      input.workspaceId,
      rawScope.workspaceId,
      rawScope.selectedWorkspaceId,
      rawScope.currentWorkspaceId,
      rawScope.activeWorkspaceId,
      rawScope.authUid,
      rawScope.uid,
      rawScope.userId,
      "demo-owner"
    ) || "demo-owner";

  const workspaceIdForReads =
    firstCleanString(
      input.workspaceIdForReads,
      rawScope.workspaceIdForReads,
      input.workspaceId,
      rawScope.workspaceId,
      rawScope.selectedWorkspaceId,
      rawScope.currentWorkspaceId,
      rawScope.activeWorkspaceId,
      ownerUidForReads,
      "demo-workspace"
    ) || "demo-workspace";

  const businessIdForReads =
    firstCleanString(
      input.businessIdForReads,
      rawScope.businessIdForReads,
      input.businessId,
      rawScope.businessId,
      ownerUidForReads,
      "demo-business"
    ) || "demo-business";

  const projectIds = uniqueStrings([
    ...normalizeProjectIds(input.projectIds),
    ...normalizeProjectIds(rawScope.projectIds),
  ]);

  const projectIdForReads =
    firstCleanString(
      input.projectIdForReads,
      input.projectId,
      rawScope.projectIdForReads,
      rawScope.projectId,
      rawScope.currentProjectId,
      rawScope.selectedProjectId,
      rawScope.activeProjectId,
      projectIds[0],
      "demo-project"
    ) || "demo-project";

  return {
    ownerUidForReads,
    workspaceIdForReads,
    businessIdForReads,
    projectIdForReads,
    projectIds: projectIds.length ? projectIds : [projectIdForReads],
    accessScope:
      (firstCleanString(input.accessScope, rawScope.accessScope) as AccessScope) ||
      "all_projects",
    workspaceRole:
      firstCleanString(
        input.workspaceRole,
        input.role,
        rawScope.workspaceRole,
        rawScope.role,
        "owner"
      ) || "owner",
    canAccessProject: true,
    rawScope,
  };
}

function useRightPanelContextBridge(scope: ResolvedDemoScope) {
  const {
    ownerUidForReads,
    workspaceIdForReads,
    businessIdForReads,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    canAccessProject,
    rawScope,
  } = scope;

  const context = useMemo(
    () => ({
      ownerUid: ownerUidForReads,
      ownerUidForReads,

      workspaceId: workspaceIdForReads,
      workspaceIdForReads,

      businessId: businessIdForReads,
      businessIdForReads,

      projectId: projectIdForReads,
      projectIdForReads,
      projectIds,

      accessScope,
      workspaceRole,
      canAccessProject,
    }),
    [
      ownerUidForReads,
      workspaceIdForReads,
      businessIdForReads,
      projectIdForReads,
      projectIds,
      accessScope,
      workspaceRole,
      canAccessProject,
    ]
  );

  useEffect(() => {
    const setters = [
      rawScope?.setRightPanelContext,
      rawScope?.setRightPanelScope,
      rawScope?.setPanelContext,
    ];

    setters.forEach((setter) => {
      if (typeof setter !== "function") return;

      try {
        setter(context);
      } catch {}
    });

    if (typeof window === "undefined") return;

    window.dispatchEvent(
      new CustomEvent("bantico:right-panel-context-change", {
        detail: {
          source: "ChartsDemo",
          ...context,
        },
      })
    );
  }, [
    rawScope?.setRightPanelContext,
    rawScope?.setRightPanelScope,
    rawScope?.setPanelContext,
    context,
  ]);
}

function formatHour(d: Date) {
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function formatMonthDay(d: Date) {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

function startOfDay(date: Date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function startOfMonth(date: Date) {
  const d = new Date(date);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d;
}

function addMinutes(date: Date, minutes: number) {
  return new Date(date.getTime() + minutes * 60_000);
}

function addHours(date: Date, hours: number) {
  return new Date(date.getTime() + hours * 3_600_000);
}

function addDays(date: Date, days: number) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function addMonths(date: Date, months: number) {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}

function niceMax(raw: number) {
  if (raw <= 1) return 1;
  if (raw <= 2) return 2;
  if (raw <= 3) return 3;
  if (raw <= 5) return 5;
  if (raw <= 10) return 10;
  if (raw <= 20) return 20;
  if (raw <= 50) return 50;
  if (raw <= 100) return 100;
  return Math.ceil(raw / 25) * 25;
}

function normalizeTimeline(timeline: Timeline | null | undefined): Timeline {
  switch (timeline) {
    case "live":
    case "today":
    case "7 days":
    case "30 days":
    case "90 days":
    case "12 months":
    case "64 months":
      return timeline;
    default:
      return "30 days";
  }
}

function sourceColor(label: string) {
  const colors: Record<string, string> = {
    ChatGPT: "#10b981",
    Perplexity: "#111827",
    Gemini: "#4285F4",
    Claude: "#8b5cf6",
    Google: "#60a5fa",
    Reddit: "#f97316",
    LinkedIn: "#0a66c2",
    G2: "#ff492c",
    ProductHunt: "#da552f",
    Bantico: "#FF5AEC",
  };

  return colors[label] ?? "#a1a1aa";
}

function competitorLineColor(label: string) {
  const colors: Record<string, string> = {
    GummySearch: "#432CFF",
    Syften: "#432CFF",
    F5Bot: "#432CFF",
    Brand24: "#432CFF",
    "Peec AI": "#432CFF",
    Profound: "#432CFF",
    AthenaHQ: "#432CFF",
    Otterly: "#432CFF",
  };

  return colors[label] ?? "#432CFF";
}

const COMPETITOR_SERIES_BASE_VALUES: Record<string, number[]> = {
  GummySearch: [18, 21, 24, 28, 31, 35, 39, 43, 47, 52, 57, 61],
  Syften: [16, 19, 22, 25, 29, 32, 36, 39, 43, 47, 52, 57],
  F5Bot: [9, 11, 13, 15, 17, 20, 22, 25, 28, 30, 33, 34],
  Brand24: [6, 8, 9, 11, 12, 14, 16, 18, 20, 21, 23, 24],
  "Peec AI": [18, 21, 24, 28, 31, 35, 39, 43, 47, 52, 57, 61],
  Profound: [16, 19, 22, 25, 29, 32, 36, 39, 43, 47, 52, 57],
  AthenaHQ: [9, 11, 13, 15, 17, 20, 22, 25, 28, 30, 33, 34],
  Otterly: [6, 8, 9, 11, 12, 14, 16, 18, 20, 21, 23, 24],
};

function getCompetitorSeriesBaseValues(selectedCompetitorName?: string | null) {
  const competitorName = selectedCompetitorName?.trim() || "GummySearch";

  return (
    COMPETITOR_SERIES_BASE_VALUES[competitorName] ??
    COMPETITOR_SERIES_BASE_VALUES.GummySearch
  );
}

function makeFakeVisitor({
  id,
  source,
  bucketStart,
  countryCode = "US",
}: {
  id: string;
  source: string;
  bucketStart: Date;
  countryCode?: string;
}): FirestoreVisitor {
  const seconds = Math.floor(bucketStart.getTime() / 1000);

  return {
    id,
    browser: "Chrome",
    city: countryCode === "DE" ? "Frankfurt" : "San Francisco",
    country: countryCode === "DE" ? "Germany" : "United States",
    countryCode,
    device: "Desktop",
    source,
    referrer: source,
    revenue: 0,
    sessions: 2,
    events: 4,
    isBuyer: false,
    pages: ["/", "/ai-search-visibility", "/pricing"],
    visitorId: id,
    utmCampaign: "ai-search-visibility",
    utmMedium: "organic",
    utmSource: source,
    firstSeen: { seconds: seconds - 1800, nanoseconds: 0 },
    lastSeen: { seconds: seconds + 1800, nanoseconds: 0 },
    updatedAt: { seconds: seconds + 1800, nanoseconds: 0 },
  };
}

function makeFakePayment({
  id,
  amount,
  source,
  bucketStart,
  countryCode = "DE",
}: {
  id: string;
  amount: number;
  source: string;
  bucketStart: Date;
  countryCode?: string;
}): StripePayment {
  return {
    id,
    createdAt: bucketStart.toISOString(),
    amount,
    currency: "USD",
    status: "succeeded",
    stripeCustomerId: `cus_${id}`,
    source,
    referrer: source,
    utmSource: source,
    city: countryCode === "DE" ? "Frankfurt" : "New York",
    countryCode,
    browser: "Chrome",
    customerName: "Demo Customer",
    customerEmail: "demo@bantico.com",
  };
}

function makeFakeApiEvent({
  id,
  eventName,
  count,
  source,
  bucketStart,
}: {
  id: string;
  eventName: string;
  count: number;
  source: string;
  bucketStart: Date;
}): DashboardApiEvent {
  return {
    id,
    eventId: id,
    logicalEventId: id,
    eventType: eventName,
    type: eventName,
    eventName,
    name: eventName,
    customEventName: eventName,
    eventOrigin: "api",
    eventStream: "core",
    isApiEvent: true,
    sourceCollection: "demo",
    eventCollection: "demo",
    collectionName: "demo",
    events: count,
    eventCount: count,
    eventsCount: count,
    source,
    sourcePlatform: source,
    referrer: source,
    utmSource: source,
    utmMedium: "organic",
    utmCampaign: "ai-visibility",
    page: "/ai-search-visibility",
    path: "/ai-search-visibility",
    url: "/ai-search-visibility",
    href: "/ai-search-visibility",
    destination: "/ai-search-visibility",
    visitorId: `visitor_${id}`,
    sessionId: `session_${id}`,
    fingerprint: `fingerprint_${id}`,
    anonymousId: `anonymous_${id}`,
    userId: `user_${id}`,
    leadId: `lead_${id}`,
    email: "demo@bantico.com",
    customerEmail: "demo@bantico.com",
    createdAt: bucketStart.toISOString(),
    timestamp: bucketStart.toISOString(),
  };
}

function buildDemoSeries(count: number, baseValues: number[]) {
  return Array.from({ length: count }, (_, index) => {
    const position = index / Math.max(1, count - 1);
    const sourceIndex = Math.round(position * (baseValues.length - 1));
    const base = baseValues[sourceIndex] ?? baseValues[baseValues.length - 1] ?? 0;
    const wave = Math.round(Math.sin(index * 0.75) * 3);

    return Math.max(0, base + wave);
  });
}

function buildDemoChartData(
  bucketConfig: BucketConfig,
  timeline: Timeline,
  selectedCompetitorName?: string | null
) {
  const count = bucketConfig.count;

  const seriesPurple = buildDemoSeries(count, [
    8, 11, 14, 13, 18, 22, 25, 28, 31, 35, 38, 42,
  ]);

  const competitorBaseValues = getCompetitorSeriesBaseValues(selectedCompetitorName);
  const seriesGray = buildDemoSeries(count, competitorBaseValues);

  const peopleByBucket = seriesPurple.map((value) =>
    Math.max(1, Math.round(value / 3.8))
  );

  const viewsByBucket = seriesGray.map((value) =>
    Math.max(2, Math.round(value / 2))
  );

  const bucketLabels = Array.from({ length: count }, (_, i) =>
    bucketConfig.labelFor(i)
  );

  const sourceNames = [
    "ChatGPT",
    "Perplexity",
    "Reddit",
    "Google",
    "LinkedIn",
    "G2",
    "ProductHunt",
  ];

  const visitorsByBucket = Array.from({ length: count }, (_, bucketIndex) => {
    const visitorCount = peopleByBucket[bucketIndex] ?? 0;
    const bucketStart = bucketConfig.bucketStart(bucketIndex);

    return Array.from({ length: visitorCount }, (_, visitorIndex) => {
      const source = sourceNames[(bucketIndex + visitorIndex) % sourceNames.length];

      return makeFakeVisitor({
        id: `visitor-${bucketIndex}-${visitorIndex}`,
        source,
        bucketStart,
        countryCode: bucketIndex % 3 === 0 ? "DE" : "US",
      });
    });
  });

  const paymentsByBucket = Array.from({ length: count }, (_, bucketIndex) => {
    const shouldShowPayment =
      timeline === "live" || timeline === "today"
        ? [5, 11, 17].includes(bucketIndex)
        : [Math.floor(count * 0.28), Math.floor(count * 0.58), Math.floor(count * 0.84)].includes(
            bucketIndex
          );

    if (!shouldShowPayment) return [] as StripePayment[];

    return [
      makeFakePayment({
        id: `payment-${bucketIndex}`,
        amount: bucketIndex % 2 === 0 ? 199 : 79,
        source: bucketIndex % 2 === 0 ? "ChatGPT" : "Perplexity",
        bucketStart: bucketConfig.bucketStart(bucketIndex),
        countryCode: bucketIndex % 2 === 0 ? "US" : "DE",
      }),
    ];
  });

  const apiEventsByBucket = Array.from({ length: count }, (_, bucketIndex) => {
    const shouldShowApiEvent =
      timeline === "live" || timeline === "today"
        ? [3, 8, 14, 19].includes(bucketIndex)
        : [
            Math.floor(count * 0.18),
            Math.floor(count * 0.38),
            Math.floor(count * 0.68),
            Math.floor(count * 0.92),
          ].includes(bucketIndex);

    if (!shouldShowApiEvent) return [] as DashboardApiEvent[];

    return [
      makeFakeApiEvent({
        id: `api-${bucketIndex}-ai-answer-found`,
        eventName: "ai_answer_found",
        count: 6 + bucketIndex,
        source: "ChatGPT",
        bucketStart: bucketConfig.bucketStart(bucketIndex),
      }),
      makeFakeApiEvent({
        id: `api-${bucketIndex}-competitor-mentioned`,
        eventName: "competitor_mentioned",
        count: 3 + Math.round(bucketIndex / 2),
        source: "Perplexity",
        bucketStart: bucketConfig.bucketStart(bucketIndex),
      }),
    ];
  });

  const buyersByBucket = paymentsByBucket.map((bucket) => bucket.length);

  const topSourceByBucket: TopSourceInfo[] = Array.from(
    { length: count },
    (_, bucketIndex) => {
      const paymentBucket = paymentsByBucket[bucketIndex];

      if (paymentBucket?.length) {
        const label = paymentBucket[0]?.source || "ChatGPT";

        return {
          label,
          count: paymentBucket.length,
          color: sourceColor(label),
        };
      }

      const markerIndexes =
        timeline === "live" || timeline === "today"
          ? [2, 6, 10, 15]
          : [
              Math.floor(count * 0.12),
              Math.floor(count * 0.34),
              Math.floor(count * 0.56),
              Math.floor(count * 0.78),
            ];

      if (!markerIndexes.includes(bucketIndex)) return null;

      const label = sourceNames[bucketIndex % sourceNames.length] || "ChatGPT";

      return {
        label,
        count: Math.max(2, Math.round((peopleByBucket[bucketIndex] ?? 2) * 0.65)),
        color: sourceColor(label),
      };
    }
  );

  const yMaxPurple = niceMax(Math.max(...seriesPurple, 0) || 1);
  const yMaxGray = niceMax(Math.max(...seriesGray, 0) || 1);

  return {
    seriesPurple,
    seriesGray,
    peopleByBucket,
    viewsByBucket,
    yMaxPurple,
    yMaxGray,
    bucketLabels,
    buyersByBucket,
    topSourceByBucket,
    visitorsByBucket,
    paymentsByBucket,
    apiEventsByBucket,
  };
}

export default function Charts({
  timeline: timelineInput,
  selectedCompetitorName = "GummySearch",
  projectId,
  projectIdForReads,
  ownerUid,
  ownerUidForReads,
  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  projectIds = [],
  accessScope = "all_projects",
  workspaceRole = "owner",
  role = "owner",
  canAccessProject = true,
}: ChartsProps) {
  const timeline = normalizeTimeline(timelineInput);

  const resolvedScope = useResolvedDemoScope({
    projectId,
    projectIdForReads,
    ownerUid,
    ownerUidForReads,
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    role,
    canAccessProject,
  });

  useRightPanelContextBridge(resolvedScope);

  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const ms = timeline === "live" ? 10_000 : 60_000;
    const id = window.setInterval(() => setNowMs(Date.now()), ms);

    return () => window.clearInterval(id);
  }, [timeline]);

  const bucketConfig = useMemo<BucketConfig>(() => {
    const now = new Date(nowMs);

    if (timeline === "live") {
      const count = 20;
      const end = new Date(now);
      end.setSeconds(0, 0);

      const start = addMinutes(end, -(count - 1));

      return {
        count,
        bucketStart: (i) => addMinutes(start, i),
        bucketEnd: (i) => addMinutes(start, i + 1),
        labelFor: (i) => formatHour(addMinutes(start, i)),
        pillIndices: [0, 5, 10, 15, 19],
      };
    }

    if (timeline === "today") {
      const count = 24;
      const start = startOfDay(now);

      return {
        count,
        bucketStart: (i) => addHours(start, i),
        bucketEnd: (i) => addHours(start, i + 1),
        labelFor: (i) => formatHour(addHours(start, i)),
        pillIndices: [0, 6, 12, 18, 23],
      };
    }

    if (timeline === "7 days") {
      const count = 7;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
        },
        pillIndices: [0, 2, 4, 6],
      };
    }

    if (timeline === "30 days") {
      const count = 30;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return formatMonthDay(d);
        },
        pillIndices: [0, 7, 14, 21, 29],
      };
    }

    if (timeline === "90 days") {
      const count = 90;
      const start = startOfDay(addDays(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addDays(start, i),
        bucketEnd: (i) => addDays(start, i + 1),
        labelFor: (i) => {
          const d = addDays(start, i);
          return formatMonthDay(d);
        },
        pillIndices: [0, 15, 30, 45, 60, 75, 89],
      };
    }

    if (timeline === "12 months") {
      const count = 12;
      const months = [
        "Jan",
        "Feb",
        "Mar",
        "Apr",
        "May",
        "Jun",
        "Jul",
        "Aug",
        "Sep",
        "Oct",
        "Nov",
        "Dec",
      ];

      const start = startOfMonth(addMonths(now, -(count - 1)));

      return {
        count,
        bucketStart: (i) => addMonths(start, i),
        bucketEnd: (i) => addMonths(start, i + 1),
        labelFor: (i) => months[addMonths(start, i).getMonth()],
        pillIndices: [0, 2, 4, 6, 8, 10, 11],
      };
    }

    const count = 64;
    const months = [
      "Jan",
      "Feb",
      "Mar",
      "Apr",
      "May",
      "Jun",
      "Jul",
      "Aug",
      "Sep",
      "Oct",
      "Nov",
      "Dec",
    ];

    const start = startOfMonth(addMonths(now, -(count - 1)));

    return {
      count,
      bucketStart: (i) => addMonths(start, i),
      bucketEnd: (i) => addMonths(start, i + 1),
      labelFor: (i) => {
        const d = addMonths(start, i);
        return `${months[d.getMonth()]} ${d.getFullYear()}`;
      },
      pillIndices: [0, 12, 24, 36, 48, 63],
    };
  }, [timeline, nowMs]);

  const {
    seriesPurple,
    seriesGray,
    peopleByBucket,
    viewsByBucket,
    yMaxPurple,
    yMaxGray,
    bucketLabels,
    buyersByBucket,
    topSourceByBucket,
    visitorsByBucket,
    paymentsByBucket,
    apiEventsByBucket,
  } = useMemo(
    () => buildDemoChartData(bucketConfig, timeline, selectedCompetitorName),
    [bucketConfig, timeline, selectedCompetitorName]
  );

  const chartLegendItems = useMemo(() => {
    const competitorName =
      selectedCompetitorName?.trim() || "GummySearch";

    if (competitorName === "All competitors") {
      return [
        { label: "Bantico", color: "#FC00DF" },
        { label: "GummySearch", color: "#432CFF" },
        { label: "Syften", color: "#16A34A" },
        { label: "F5Bot", color: "#EA580C" },
        { label: "Brand24", color: "#64748B" },
      ];
    }

    return [
      { label: "Bantico", color: "#FC00DF" },
      { label: competitorName, color: "#432CFF" },
    ];
  }, [selectedCompetitorName]);

  return (
    <div
      className="relative h-[320px] w-full md:h-[400px]"
      style={{
        touchAction: "pan-y",
      }}
    >
      <VisitorsChartView
        workspaceId={resolvedScope.workspaceIdForReads}
        workspaceIdForReads={resolvedScope.workspaceIdForReads}
        businessId={resolvedScope.businessIdForReads}
        businessIdForReads={resolvedScope.businessIdForReads}
        ownerUid={resolvedScope.ownerUidForReads}
        ownerUidForReads={resolvedScope.ownerUidForReads}
        projectId={resolvedScope.projectIdForReads}
        projectIdForReads={resolvedScope.projectIdForReads}
        projectIds={resolvedScope.projectIds}
        accessScope={resolvedScope.accessScope}
        workspaceRole={resolvedScope.workspaceRole}
        role={resolvedScope.workspaceRole}
        canAccessProject={true}
        height={400}
        bucketConfig={bucketConfig}
        seriesGray={seriesGray}
        seriesPurple={seriesPurple}
        peopleByBucket={peopleByBucket}
        viewsByBucket={viewsByBucket}
        bucketLabels={bucketLabels}
        buyersByBucket={buyersByBucket}
        topSourceByBucket={topSourceByBucket}
        paymentsByBucket={paymentsByBucket}
        apiEventsByBucket={apiEventsByBucket}
        periodLabel={timeline}
        legendItems={chartLegendItems}
        yMin={0}
        yMax={Math.max(yMaxPurple, yMaxGray)}
        yMaxPurple={yMaxPurple}
        yMaxGray={yMaxGray}
        visitorsByBucket={visitorsByBucket}
      />
    </div>
  );
}