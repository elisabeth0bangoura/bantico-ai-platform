// VisitorsChartView.tsx

"use client";

import React, {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AnimatePresence,
  motion,
  useMotionValue,
  useMotionValueEvent,
  useSpring,
} from "framer-motion";
import { Activity, Code2 } from "lucide-react";
import type { Timeline } from "@/components/Home/Top_Stats/page";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import {
  BRAND_COLOR,
  BuyerHoverTooltip,
  VisitorHoverTooltip,
} from "./ChartDashboardTooltips";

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
  accessScope?: "all_projects" | "specific_projects" | string | null;
  workspaceRole?: string | null;
  role?: string | null;
  canAccessProject?: boolean;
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
};

type ResolvedChartScope = {
  ownerUidForReads: string | null;
  workspaceIdForReads: string | null;
  businessIdForReads: string | null;
  projectIdForReads: string | null;
  projectIds: string[];
  accessScope: string | null;
  workspaceRole: string | null;
  canAccessProject: boolean;
  hasScopeSignal: boolean;
  rawScope: BanticoScopeLike;
};

export type FirestoreVisitor = {
  id: string;
  browser: string;
  city: string;
  country: string;
  countryCode: string;
  device: string;
  source: string;
  referrer: string;
  revenue: number;
  sessions: number;
  events: number;
  isBuyer: boolean;
  pages: string[];
  visitorId: string;
  utmCampaign: string;
  utmMedium: string;
  utmSource: string;
  firstSeen: { seconds: number; nanoseconds: number } | null;
  lastSeen: { seconds: number; nanoseconds: number } | null;
  updatedAt: { seconds: number; nanoseconds: number } | null;
};

export type StripePayment = {
  id: string;
  createdAt: string;
  amount: number;
  currency: string;
  status: string;
  stripeCustomerId: string;
  source: string;
  referrer: string;
  utmSource: string;
  city: string;
  countryCode: string;
  browser: string;
  customerName?: string;
  customerEmail?: string;
};

export type DashboardApiEvent = {
  id?: string;
  eventId?: string;
  logicalEventId?: string;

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
  count?: number;
  hits?: number;

  source?: string;
  sourcePlatform?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;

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

  createdAt?:
    | string
    | number
    | Date
    | { seconds?: number; nanoseconds?: number; toDate?: () => Date };
  timestamp?:
    | string
    | number
    | Date
    | { seconds?: number; nanoseconds?: number; toDate?: () => Date };
};

export type TopSourceInfo = {
  label: string;
  count: number;
  color: string;
} | null;

export type BucketConfig = {
  count: number;
  bucketStart: (i: number) => Date;
  bucketEnd: (i: number) => Date;
  labelFor: (i: number) => string;
  pillIndices: number[];
};

type Point = {
  x: number;
  y: number;
};

type ChartMarker = {
  id: string;
  bucketIndex: number;
  left: number;
  label: string;
  color: string;
  bucketLabel: string;
  strength: number;
};


type TouchMode = "undecided" | "horizontal" | "vertical";

type ChartLegendItem = {
  label: string;
  color: string;
};

export type VisitorsChartViewProps = ProjectAwareProps & {
  height?: number;
  bucketConfig: BucketConfig;
  seriesGray: number[];
  seriesPurple: number[];
  peopleByBucket: number[];
  viewsByBucket: number[];
  bucketLabels: string[];
  buyersByBucket: number[];
  topSourceByBucket: TopSourceInfo[];
  paymentsByBucket?: StripePayment[][];
  apiEventsByBucket?: DashboardApiEvent[][];
  periodLabel: Timeline;
  yMin?: number;
  yMax?: number;
  yMaxGray?: number;
  yMaxPurple?: number;
  horizontalGuides?: Array<{ value: number; label?: string }>;
  visitorsByBucket?: FirestoreVisitor[][];
  legendItems?: ChartLegendItem[];
};

type TooltipState =
  | {
      type: "buyer";
      left: number;
      top: number;
      title: string;
      hoveredPayments: StripePayment[];
      previousPayments: StripePayment[];
      hoveredVisitors: FirestoreVisitor[];
    }
  | {
      type: "api";
      left: number;
      top: number;
      title: string;
      apiEvents: DashboardApiEvent[];
    }
  | {
      type: "visitor";
      left: number;
      top: number;
      title: string;
      people: string;
      views: string;
      hoveredVisitors: FirestoreVisitor[];
    }
  | null;

const BRAND_COLOR_SOFT = "rgba(255,90,236,0.55)";
const API_EVENT_COLOR = BRAND_COLOR;
const CURRENT_LINE_AMBER = "#F59E0B";

const MAX_SOURCE_MARKERS = 4;
const MAX_REPEATS_PER_SOURCE = 2;

const SOFT_GUIDE_TOP = 0;
const SOFT_GUIDE_WIDTH = 1.5;
const SOURCE_MARKER_BADGE_TOP = 0;

const MIN_SAFE_CHART_WIDTH = 120;
const MIN_SAFE_CHART_HEIGHT = 180;

const DEFAULT_COMPETITOR_LEGEND: ChartLegendItem[] = [
  { label: "Bantico", color: BRAND_COLOR },
  { label: "GummySearch", color: "#432CFF" },
];

const TOOLTIP_BRAND_FETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const COMPETITOR_LOGO_DOMAINS: Record<string, string | null> = {
  "Your brand": null,
  Bantico: null,
  GummySearch: "gummysearch.com",
  Syften: "syften.com",
  F5Bot: "f5bot.com",
  Brand24: "brand24.com",
  "Peec AI": "peec.ai",
  Profound: "tryprofound.com",
  AthenaHQ: "athenahq.ai",
  Otterly: "otterly.ai",
};

const SOFT_GUIDE_DASH =
  "repeating-linear-gradient(to bottom, currentColor 0px, currentColor 4px, transparent 4px, transparent 8px)";

function isOwnBrandLegendLabel(label: string) {
  const normalized = label.trim().toLowerCase();

  return normalized === "your brand" || normalized === "bantico";
}

function competitorInitial(label: string) {
  switch (label) {
    case "Your brand":
    case "Bantico":
      return "B";
    case "Peec AI":
      return "P";
    case "Profound":
      return "P";
    case "AthenaHQ":
      return "A";
    default:
      return label.trim().charAt(0).toUpperCase() || "•";
  }
}

function getCompetitorLogoSrc(label: string) {
  const domain = COMPETITOR_LOGO_DOMAINS[label];
  if (!domain) return null;
  return `https://cdn.brandfetch.io/domain/${domain}/w/80/h/80/icon?c=${TOOLTIP_BRAND_FETCH_TOKEN}`;
}

function BanticoLegendMark({ size = 11 }: { size?: number }) {
  const cell = Math.max(3, Math.round(size * 0.42));
  const gap = Math.max(1, Math.round(size * 0.08));

  return (
    <span
      className="relative block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute rounded-[3px]"
        style={{ left: 0, top: 0, width: cell, height: cell, background: BRAND_COLOR }}
      />
      <span
        className="absolute rounded-[3px]"
        style={{ left: cell + gap, top: 0, width: cell, height: cell, background: BRAND_COLOR }}
      />
      <span
        className="absolute rounded-[3px]"
        style={{ left: 0, top: cell + gap, width: cell, height: cell, background: BRAND_COLOR }}
      />
      <span
        className="absolute rounded-[3px]"
        style={{ left: cell + gap, top: cell + gap, width: cell, height: cell, background: BRAND_COLOR, opacity: 0.78 }}
      />
    </span>
  );
}

function CompetitorLegendLogo({ label, color }: { label: string; color: string }) {
  const [imgFailed, setImgFailed] = useState(false);
  const logoSrc = getCompetitorLogoSrc(label);
  const isYourBrand = isOwnBrandLegendLabel(label);

  useEffect(() => {
    setImgFailed(false);
  }, [label]);

  return (
    <span
      className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-white"
      style={{
        border: "1px solid rgba(17, 24, 39, 0.08)",
      }}
      aria-hidden="true"
    >
      {isYourBrand ? (
        <BanticoLegendMark size={10} />
      ) : logoSrc && !imgFailed ? (
        <img
          src={logoSrc}
          alt={label}
          className="h-full w-full object-contain"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <span className="text-[9px] font-medium leading-none" style={{ color }}>
          {competitorInitial(label)}
        </span>
      )}
    </span>
  );
}

function clamp(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), max);
}

function cleanString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstCleanString(...values: unknown[]) {
  for (const value of values) {
    const text = cleanString(value);
    if (text) return text;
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

function isProjectAllowed({
  projectId,
  projectIds,
  accessScope,
}: {
  projectId?: string | null;
  projectIds: string[];
  accessScope?: string | null;
}) {
  const cleanProjectId = cleanString(projectId);

  if (!cleanProjectId) return false;

  if (accessScope === "specific_projects") {
    return projectIds.includes(cleanProjectId);
  }

  return true;
}

function useResolvedChartScope(input: ProjectAwareProps): ResolvedChartScope {
  const rawScope = useBanticoScope() as BanticoScopeLike;

  return useMemo(() => {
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
        rawScope.activeWorkspaceId
      ) || null;

    const workspaceIdForReads =
      firstCleanString(
        input.workspaceIdForReads,
        rawScope.workspaceIdForReads,
        input.workspaceId,
        rawScope.workspaceId,
        rawScope.selectedWorkspaceId,
        rawScope.currentWorkspaceId,
        rawScope.activeWorkspaceId,
        ownerUidForReads
      ) || null;

    const businessIdForReads =
      firstCleanString(
        input.businessIdForReads,
        rawScope.businessIdForReads,
        input.businessId,
        rawScope.businessId,
        ownerUidForReads
      ) || null;

    const projectIds = uniqueStrings([
      ...normalizeProjectIds(input.projectIds),
      ...normalizeProjectIds(rawScope.projectIds),
    ]);

    const accessScope =
      firstCleanString(input.accessScope, rawScope.accessScope) || null;

    const workspaceRole =
      firstCleanString(
        input.workspaceRole,
        input.role,
        rawScope.workspaceRole,
        rawScope.role
      ) || null;

    const projectIdForReads =
      firstCleanString(
        input.projectIdForReads,
        input.projectId,
        rawScope.projectIdForReads,
        rawScope.projectId,
        rawScope.currentProjectId,
        rawScope.selectedProjectId,
        rawScope.activeProjectId
      ) || null;

    const hasScopeSignal = Boolean(
      ownerUidForReads ||
        workspaceIdForReads ||
        businessIdForReads ||
        projectIdForReads ||
        projectIds.length > 0 ||
        accessScope
    );

    const allowedByProjectList = isProjectAllowed({
      projectId: projectIdForReads,
      projectIds,
      accessScope,
    });

    const canAccessProject =
      input.canAccessProject === false || rawScope.canAccessProject === false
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
      hasScopeSignal,
      rawScope,
    };
  }, [
    rawScope.ownerUidForReads,
    rawScope.ownerUid,
    rawScope.businessIdForReads,
    rawScope.businessId,
    rawScope.workspaceIdForReads,
    rawScope.workspaceId,
    rawScope.selectedWorkspaceId,
    rawScope.currentWorkspaceId,
    rawScope.activeWorkspaceId,
    rawScope.projectIdForReads,
    rawScope.projectId,
    rawScope.currentProjectId,
    rawScope.selectedProjectId,
    rawScope.activeProjectId,
    rawScope.projectIds,
    rawScope.accessScope,
    rawScope.workspaceRole,
    rawScope.role,
    rawScope.canAccessProject,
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

function useRightPanelContextBridge(scope: ResolvedChartScope) {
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
          source: "VisitorsChartView",
          ...context,
        },
      })
    );
  }, [context]);
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(value || 0);
}

function titleCaseWords(value: string) {
  return value
    .replace(/^core_/, "")
    .replace(/^custom_/, "")
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function getApiEventName(event: DashboardApiEvent) {
  return (
    firstCleanString(
      event.eventName,
      event.name,
      event.eventType,
      event.type,
      event.customEventName
    ) || "api_event"
  );
}

function getApiEventCount(event: DashboardApiEvent) {
  const value = Number(
    event.events ??
      event.eventCount ??
      event.eventsCount ??
      event.count ??
      event.hits ??
      1
  );

  return Number.isFinite(value) && value > 0 ? value : 1;
}

function getApiEventTotal(events: DashboardApiEvent[]) {
  return events.reduce((sum, event) => sum + getApiEventCount(event), 0);
}

function getTopApiEventLabel(events: DashboardApiEvent[]) {
  const counts = new Map<string, number>();

  events.forEach((event) => {
    const label = getApiEventName(event);
    counts.set(label, (counts.get(label) ?? 0) + getApiEventCount(event));
  });

  const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];

  if (!top) return "API event";

  return titleCaseWords(top[0]);
}

function getMedian(values: number[]) {
  if (!values.length) return 0;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function buildRoundedPath(points: Point[]) {
  if (!points.length) return "";

  if (points.length === 1) {
    return `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;
  }

  let d = `M 0 ${points[0].y} L ${points[0].x} ${points[0].y}`;

  for (let i = 1; i < points.length; i += 1) {
    const prev = points[i - 1];
    const curr = points[i];
    const mx = (prev.x + curr.x) / 2;
    const my = (prev.y + curr.y) / 2;

    d += `Q ${prev.x} ${prev.y} ${mx} ${my} `;
  }

  const last = points[points.length - 1];
  d += `T ${last.x} ${last.y}`;

  return d;
}

function timelineTitle(timeline: Timeline) {
  switch (timeline) {
    case "live":
      return "Live";
    case "today":
      return "Today";
    case "7 days":
      return "7 days";
    case "30 days":
      return "30 days";
    case "90 days":
      return "90 days";
    case "12 months":
      return "12 months";
    case "64 months":
      return "All time";
    default:
      return timeline;
  }
}

function formatNowLabel(date: Date) {
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function normalizeMarkerLabel(label: string) {
  return label.trim().toLowerCase();
}

function isDirectMarkerLabel(label: string) {
  const normalized = normalizeMarkerLabel(label);

  return (
    normalized === "direct" ||
    normalized === "(direct)" ||
    normalized === "direct / none" ||
    normalized === "none / direct"
  );
}

function shouldSuppressMarkerLabel(label: string) {
  const normalized = normalizeMarkerLabel(label);

  return normalized === "unknown" || normalized === "none";
}

function canUseHover() {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function normalizeBucketsToCount<T>(
  buckets: T[][] | undefined,
  count: number
): T[][] {
  const safeCount = Math.max(0, count);

  return Array.from({ length: safeCount }, (_, index) => {
    const bucket = buckets?.[index];
    return Array.isArray(bucket) ? bucket : [];
  });
}

function ApiEventHoverTooltip({
  left,
  top = 0,
  title,
  apiEvents,
}: {
  left: number;
  top?: number;
  title: string;
  apiEvents: DashboardApiEvent[];
}) {
  const totalEvents = useMemo(() => getApiEventTotal(apiEvents), [apiEvents]);

  const topEventLabel = useMemo(
    () => getTopApiEventLabel(apiEvents),
    [apiEvents]
  );

  const uniqueVisitors = useMemo(() => {
    const ids = new Set<string>();

    apiEvents.forEach((event, index) => {
      const id = firstCleanString(
        event.visitorId,
        event.sessionId,
        event.fingerprint,
        event.anonymousId,
        event.userId,
        event.leadId,
        event.email,
        event.customerEmail,
        event.id,
        `api-${index}`
      );

      ids.add(id);
    });

    return ids.size;
  }, [apiEvents]);

  return (
    <div
      className="pointer-events-none absoluteleft-0 z-[999] overflow-visible"
      style={{ left, top }}
      aria-hidden="true"
      role="tooltip"
    >
      <motion.div
        className="overflow-hidden rounded-[20px] bg-white px-3.5 py-3 shadow-[0_20px_50px_rgba(15,23,42,0.14)]"
        style={{
          width: 220,
          maxWidth: "calc(100vw - 20px)",
        }}
        initial={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
        exit={{ opacity: 0, scale: 0.95, filter: "blur(3px)" }}
        transition={{ type: "spring", duration: 0.2, bounce: 0.2 }}
      >
        <div className="mb-2.5 text-[11px] font-medium text-[#6B7280]">
          {title}
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#111827]">
              <Activity size={13} strokeWidth={1.9} />
            </div>

            <span className="flex-1 text-[12px] font-normal text-[#111827]">
              API events
            </span>

            <span className="text-[12px] font-normal text-[#111827]">
              {formatCount(totalEvents)}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: API_EVENT_COLOR }}
              />
            </div>

            <span className="flex-1 text-[12px] font-normal text-[#111827]">
              Top event
            </span>

            <span className="max-w-[92px] truncate text-[12px] font-normal text-[#111827]">
              {topEventLabel}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[#9CA3AF]">
              <Code2 size={13} strokeWidth={1.9} />
            </div>

            <span className="flex-1 text-[12px] font-normal text-[#6B7280]">
              Visitors/sessions
            </span>

            <span className="text-[12px] font-normal text-[#6B7280]">
              {formatCount(uniqueVisitors)}
            </span>
          </div>
        </div>

        <div className="my-3 h-px bg-black/[0.06]" />

        <p className="text-[11px] leading-[1.45] text-[#6B7280]">
          Pink bars show API/core events tracked in this time window.
        </p>
      </motion.div>
    </div>
  );
}

export function VisitorsChartView({
  height = 400,
  bucketConfig,
  seriesGray,
  seriesPurple,
  peopleByBucket,
  viewsByBucket,
  bucketLabels,
  buyersByBucket,
  topSourceByBucket,
  paymentsByBucket = [],
  apiEventsByBucket = [],
  periodLabel,
  yMin = 0,
  yMax = 100,
  yMaxGray,
  yMaxPurple,
  horizontalGuides = [],
  visitorsByBucket = [],
  legendItems = DEFAULT_COMPETITOR_LEGEND,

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
}: VisitorsChartViewProps) {
  const resolvedScope = useResolvedChartScope({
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

  useRightPanelContextBridge(resolvedScope);

  const renderScopeKey = `${resolvedScope.ownerUidForReads || "no-owner"}:${
    resolvedScope.projectIdForReads || "no-project"
  }:${periodLabel}:${bucketConfig.count}`;

  const ref = useRef<HTMLDivElement | null>(null);

  const touchRef = useRef<{
    startX: number;
    startY: number;
    mode: TouchMode;
  } | null>(null);

  const hideTouchTooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const [w, setW] = useState(320);
  const [chartH, setChartH] = useState(320);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [hoverI, setHoverI] = useState<number | null>(null);

  const clipIdBase = useId().replace(/:/g, "");

  const currentClipId = `chart-current-clip-${clipIdBase}`;
  const currentLineGradientId = `current-line-gradient-visitors-${clipIdBase}`;
  const hoverMaskId = `hover-segment-mask-${clipIdBase}`;
  const hoverFadeId = `hover-segment-fade-${clipIdBase}`;
  const grayAreaGradientId = `area-gradient-gray-visitors-${clipIdBase}`;
  const purpleAreaGradientId = `area-gradient-purple-visitors-${clipIdBase}`;
  const purpleBaseGradientId = `series-line-gradient-purple-base-visitors-${clipIdBase}`;
  const purpleActiveGradientId = `series-line-gradient-purple-active-visitors-${clipIdBase}`;

  const normalizedApiEventsByBucket = useMemo(
    () =>
      normalizeBucketsToCount<DashboardApiEvent>(
        apiEventsByBucket,
        Math.max(0, bucketConfig.count)
      ),
    [apiEventsByBucket, bucketConfig.count]
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    let frame: number | null = null;

    const update = () => {
      if (frame !== null) {
        window.cancelAnimationFrame(frame);
      }

      frame = window.requestAnimationFrame(() => {
        const rect = el.getBoundingClientRect();

        const nextW = Math.round(rect.width);
        const nextH = Math.round(rect.height || height);

        if (nextW >= MIN_SAFE_CHART_WIDTH) {
          setW((prev) => (prev === nextW ? prev : nextW));
        }

        if (nextH >= MIN_SAFE_CHART_HEIGHT) {
          setChartH((prev) => (prev === nextH ? prev : nextH));
        } else {
          setChartH((prev) => (prev === height ? prev : height));
        }
      });
    };

    update();

    if (typeof ResizeObserver === "undefined") {
      return () => {
        if (frame !== null) window.cancelAnimationFrame(frame);
      };
    }

    const ro = new ResizeObserver(update);
    ro.observe(el);

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [height, renderScopeKey]);

  useEffect(() => {
    const intervalMs = periodLabel === "live" ? 1000 : 30000;
    const id = window.setInterval(() => setNowMs(Date.now()), intervalMs);

    return () => window.clearInterval(id);
  }, [periodLabel]);

  useEffect(() => {
    return () => {
      if (hideTouchTooltipTimerRef.current) {
        clearTimeout(hideTouchTooltipTimerRef.current);
      }
    };
  }, []);

  const svgHeight = chartH || height;

  const padTop = 40;
  const padBottom = 76;
  const chartBottom = svgHeight - padBottom;
  const usableHeight = chartBottom - padTop;

  const axisPadX = 24;
  const guideLabelPadX = 22;

  const effectiveYMaxGray = yMaxGray ?? yMax;
  const effectiveYMaxPurple = yMaxPurple ?? yMax;
  const effectiveYMax = Math.max(yMax, effectiveYMaxGray, effectiveYMaxPurple);
  const domainSpan = Math.max(1, effectiveYMax - yMin);

  const axisDotPositionsCount = Math.max(1, bucketConfig.count);

  const axisDotSpacing =
    axisDotPositionsCount > 1
      ? (w - axisPadX * 2) / (axisDotPositionsCount - 1)
      : 0;

  const getBucketX = (i: number) => {
    if (axisDotPositionsCount <= 1) return axisPadX;
    return axisPadX + i * axisDotSpacing;
  };

  const getBucketIndexForDate = (d: Date) => {
    if (bucketConfig.count <= 0) return 0;

    const t = d.getTime();

    for (let i = 0; i < bucketConfig.count; i += 1) {
      const start = bucketConfig.bucketStart(i).getTime();
      const end = bucketConfig.bucketEnd(i).getTime();

      if (t >= start && t < end) return i;
    }

    if (t >= bucketConfig.bucketStart(bucketConfig.count - 1).getTime()) {
      return bucketConfig.count - 1;
    }

    return 0;
  };

  const valueToY = (value: number) => {
    const t = clamp((value - yMin) / domainSpan, 0, 1);
    return padTop + (1 - t) * usableHeight;
  };

  const displaySeriesGray = useMemo(
    () => seriesGray.map((v, i) => ((viewsByBucket[i] ?? 0) > 0 ? v : 0)),
    [seriesGray, viewsByBucket]
  );

  const displaySeriesPurple = useMemo(
    () => seriesPurple.map((v, i) => ((peopleByBucket[i] ?? 0) > 0 ? v : 0)),
    [seriesPurple, peopleByBucket]
  );

  const lineColorByLabel = useMemo(() => {
    const map = new Map<string, string>();

    legendItems.forEach((item) => {
      map.set(item.label, item.color);
    });

    return map;
  }, [legendItems]);

  /*
   * IMPORTANT:
   * The first legend item always represents Bantico.
   * The second legend item always represents the selected competitor.
   *
   * Do not infer the series from labels such as "Your brand" or "Bantico".
   * That caused Bantico to be treated as the competitor and made both lines pink.
   */
  const ownBrandLegendItem = legendItems[0];
  const competitorLegendItems = legendItems.slice(1);
  const selectedCompetitorLegendItem = competitorLegendItems[0];

  const yourBrandLineColor =
    ownBrandLegendItem?.color ?? BRAND_COLOR;

  const selectedCompetitorLabel =
    selectedCompetitorLegendItem?.label ?? "Competitor";

  const shouldDrawExtraCompetitorLines =
    competitorLegendItems.length > 1;

  const selectedCompetitorLineColor =
    selectedCompetitorLegendItem?.color ?? "#432CFF";

  const profoundLineColor = lineColorByLabel.get("Profound") ?? "#16A34A";
  const athenaLineColor = lineColorByLabel.get("AthenaHQ") ?? "#EA580C";

  const shouldDrawProfoundLine =
    shouldDrawExtraCompetitorLines &&
    lineColorByLabel.has("Profound") &&
    selectedCompetitorLabel !== "Profound";

  const shouldDrawAthenaLine =
    shouldDrawExtraCompetitorLines &&
    lineColorByLabel.has("AthenaHQ") &&
    selectedCompetitorLabel !== "AthenaHQ";

  const displaySeriesProfound = useMemo(
    () =>
      displaySeriesGray.map((value, index) => {
        const wave = Math.sin(index * 0.55) * 2.4;
        return Math.max(0, Math.round(value * 0.76 + 5 + wave));
      }),
    [displaySeriesGray]
  );

  const displaySeriesAthena = useMemo(
    () =>
      displaySeriesPurple.map((value, index) => {
        const wave = Math.cos(index * 0.5) * 2.2;
        return Math.max(0, Math.round(value * 0.9 + 6 + wave));
      }),
    [displaySeriesPurple]
  );

  const ptsGray = useMemo(() => {
    return displaySeriesGray.map((v, i) => ({
      x: getBucketX(i),
      y: padTop + (1 - clamp((v - yMin) / domainSpan, 0, 1)) * usableHeight,
    }));
  }, [
    displaySeriesGray,
    domainSpan,
    yMin,
    usableHeight,
    axisDotSpacing,
    axisPadX,
    w,
  ]);

  const ptsPurple = useMemo(() => {
    return displaySeriesPurple.map((v, i) => ({
      x: getBucketX(i),
      y: padTop + (1 - clamp((v - yMin) / domainSpan, 0, 1)) * usableHeight,
    }));
  }, [
    displaySeriesPurple,
    domainSpan,
    yMin,
    usableHeight,
    axisDotSpacing,
    axisPadX,
    w,
  ]);

  const ptsProfound = useMemo(() => {
    return displaySeriesProfound.map((v, i) => ({
      x: getBucketX(i),
      y: padTop + (1 - clamp((v - yMin) / domainSpan, 0, 1)) * usableHeight,
    }));
  }, [
    displaySeriesProfound,
    domainSpan,
    yMin,
    usableHeight,
    axisDotSpacing,
    axisPadX,
    w,
  ]);

  const ptsAthena = useMemo(() => {
    return displaySeriesAthena.map((v, i) => ({
      x: getBucketX(i),
      y: padTop + (1 - clamp((v - yMin) / domainSpan, 0, 1)) * usableHeight,
    }));
  }, [
    displaySeriesAthena,
    domainSpan,
    yMin,
    usableHeight,
    axisDotSpacing,
    axisPadX,
    w,
  ]);

  const pathGrayFull = useMemo(() => buildRoundedPath(ptsGray), [ptsGray]);
  const pathPurpleFull = useMemo(() => buildRoundedPath(ptsPurple), [ptsPurple]);
  const pathProfoundFull = useMemo(() => buildRoundedPath(ptsProfound), [ptsProfound]);
  const pathAthenaFull = useMemo(() => buildRoundedPath(ptsAthena), [ptsAthena]);

  const currentBucketIndex = clamp(
    getBucketIndexForDate(new Date(nowMs)),
    0,
    axisDotPositionsCount - 1
  );

  const currentBucketX = getBucketX(currentBucketIndex);

  const currentDisplayLabel =
    periodLabel === "live" || periodLabel === "today"
      ? formatNowLabel(new Date(nowMs))
      : bucketLabels[currentBucketIndex] ?? "";

  const currentXTarget = useMotionValue(0);
  const currentXSpring = useSpring(currentXTarget, {
    stiffness: 260,
    damping: 30,
    mass: 0.4,
  });

  const [visualCurrentX, setVisualCurrentX] = useState<number | null>(null);

  useMotionValueEvent(currentXSpring, "change", (latest) => {
    setVisualCurrentX(Math.round(latest * 100) / 100);
  });

  useEffect(() => {
    currentXTarget.set(currentBucketX);
    setVisualCurrentX((prev) => prev ?? currentBucketX);
  }, [currentBucketX, currentXTarget]);

  const currentXLine = visualCurrentX ?? currentBucketX;

  const hoverXClamped = hoverI === null ? null : getBucketX(hoverI);

  const hoverXTarget = useMotionValue(0);
  const hoverXSpring = useSpring(hoverXTarget, {
    stiffness: 420,
    damping: 38,
    mass: 0.32,
  });

  const [visualHoverX, setVisualHoverX] = useState<number | null>(null);

  useMotionValueEvent(hoverXSpring, "change", (latest) => {
    setVisualHoverX(Math.round(latest * 100) / 100);
  });

  useEffect(() => {
    setHoverI(null);
    setVisualHoverX(null);
    setVisualCurrentX(null);

    if (hideTouchTooltipTimerRef.current) {
      clearTimeout(hideTouchTooltipTimerRef.current);
      hideTouchTooltipTimerRef.current = null;
    }
  }, [renderScopeKey]);

  useEffect(() => {
    if (hoverXClamped !== null) {
      hoverXTarget.set(hoverXClamped);
      setVisualHoverX((prev) => prev ?? hoverXClamped);
    }
  }, [hoverXClamped, hoverXTarget]);

  function setHoverFromClientX(clientX: number) {
    const el = ref.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const x = clamp(rawX, axisPadX, w - axisPadX);

    const idx =
      axisDotPositionsCount <= 1
        ? 0
        : Math.round((x - axisPadX) / axisDotSpacing);

    setHoverI(clamp(idx, 0, axisDotPositionsCount - 1));
  }

  const onMove = (e: React.MouseEvent) => {
    setHoverFromClientX(e.clientX);
  };

  const hoverXLine =
    hoverXClamped !== null ? visualHoverX ?? hoverXClamped : null;

  const hoverSegmentWidth = 168;

  const hoverSegmentStart =
    hoverXLine === null
      ? 0
      : Math.max(0, Math.min(hoverXLine - hoverSegmentWidth / 2, w));

  const hoverSegmentEnd =
    hoverXLine === null
      ? 0
      : Math.max(0, Math.min(hoverXLine + hoverSegmentWidth / 2, w));

  const hoveredBucketVisitors =
    hoverI === null ? [] : visitorsByBucket[hoverI] ?? [];

  const hoveredBucketPayments =
    hoverI === null ? [] : paymentsByBucket[hoverI] ?? [];

  const previousBucketPayments =
    hoverI === null || hoverI <= 0 ? [] : paymentsByBucket[hoverI - 1] ?? [];

  const hoveredApiEvents =
    hoverI === null ? [] : normalizedApiEventsByBucket[hoverI] ?? [];

  const sourceMarkers = useMemo(() => {
    type Candidate = ChartMarker & {
      people: number;
      sourceCount: number;
      share: number;
      baselineForLabel: number;
      isTrafficPeak: boolean;
      isSourcePeak: boolean;
      isSpikeVsBaseline: boolean;
      isDominant: boolean;
    };

    const nonZeroPeople = peopleByBucket.filter((v) => v > 0);
    const medianPeople = getMedian(nonZeroPeople);

    const rawSourceCounts = topSourceByBucket
      .map((s) => s?.count ?? 0)
      .filter((v) => v > 0);

    const medianSourceCount = getMedian(rawSourceCounts);

    const labelToCounts = new Map<string, number[]>();

    topSourceByBucket.forEach((source, i) => {
      if (i > currentBucketIndex) return;
      if (!source || source.count <= 0) return;
      if (shouldSuppressMarkerLabel(source.label)) return;

      const arr = labelToCounts.get(source.label) ?? [];
      arr.push(source.count);
      labelToCounts.set(source.label, arr);
    });

    const baselineByLabel = new Map<string, number>();

    labelToCounts.forEach((counts, label) => {
      baselineByLabel.set(label, getMedian(counts));
    });

    const minPeopleFloor =
      periodLabel === "live" || periodLabel === "today"
        ? 2
        : Math.max(3, Math.ceil(medianPeople * 0.35));

    const minSourceCountFloor =
      periodLabel === "live" || periodLabel === "today"
        ? 2
        : Math.max(2, Math.ceil(medianSourceCount * 0.8));

    const candidates: Candidate[] = [];

    for (let i = 0; i <= currentBucketIndex; i += 1) {
      const source = topSourceByBucket[i];
      const people = peopleByBucket[i] ?? 0;

      if (!source) continue;
      if (people <= 0) continue;
      if (shouldSuppressMarkerLabel(source.label)) continue;

      const sourceCount = source.count ?? 0;
      if (sourceCount <= 0) continue;

      const share = sourceCount / Math.max(1, people);

      if (sourceCount < minSourceCountFloor) continue;
      if (people < minPeopleFloor) continue;

      const prevPeople = peopleByBucket[i - 1] ?? 0;
      const nextPeople = peopleByBucket[i + 1] ?? 0;

      const prevSourceCount =
        topSourceByBucket[i - 1]?.label === source.label
          ? topSourceByBucket[i - 1]?.count ?? 0
          : 0;

      const nextSourceCount =
        topSourceByBucket[i + 1]?.label === source.label
          ? topSourceByBucket[i + 1]?.count ?? 0
          : 0;

      const baselineForLabel = baselineByLabel.get(source.label) ?? sourceCount;

      const isTrafficPeak =
        people >= prevPeople &&
        people >= nextPeople &&
        (people > prevPeople || people > nextPeople);

      const isSourcePeak =
        sourceCount >= prevSourceCount &&
        sourceCount >= nextSourceCount &&
        (sourceCount > prevSourceCount || sourceCount > nextSourceCount);

      const isSpikeVsBaseline =
        sourceCount >= Math.max(
          minSourceCountFloor,
          Math.ceil(baselineForLabel * 1.7)
        );

      const isDominant = share >= 0.45;

      const isSignificant =
        isDominant && (isTrafficPeak || isSourcePeak || isSpikeVsBaseline);

      if (!isSignificant) continue;

      const score =
        sourceCount *
        (1 +
          share +
          (isDirectMarkerLabel(source.label) ? 0.2 : 0) +
          (isSpikeVsBaseline ? 0.8 : 0) +
          (isTrafficPeak ? 0.35 : 0) +
          (isSourcePeak ? 0.35 : 0));

      candidates.push({
        id: `source-marker-${i}`,
        bucketIndex: i,
        left: getBucketX(i),
        label: source.label,
        color: source.color,
        bucketLabel: bucketLabels[i] ?? "",
        strength: score,
        people,
        sourceCount,
        share,
        baselineForLabel,
        isTrafficPeak,
        isSourcePeak,
        isSpikeVsBaseline,
        isDominant,
      });
    }

    const ranked = [...candidates].sort((a, b) => {
      if (b.strength !== a.strength) return b.strength - a.strength;
      return b.bucketIndex - a.bucketIndex;
    });

    const selected: Candidate[] = [];

    for (const candidate of ranked) {
      const sameSourceAlreadyPicked = selected.filter(
        (m) =>
          normalizeMarkerLabel(m.label) === normalizeMarkerLabel(candidate.label)
      );

      if (sameSourceAlreadyPicked.length >= MAX_REPEATS_PER_SOURCE) continue;

      const nearestSameSourceDistance =
        sameSourceAlreadyPicked.length > 0
          ? Math.min(
              ...sameSourceAlreadyPicked.map((m) =>
                Math.abs(m.bucketIndex - candidate.bucketIndex)
              )
            )
          : Infinity;

      const hasSameBucketAlready = selected.some(
        (m) => m.bucketIndex === candidate.bucketIndex
      );

      if (hasSameBucketAlready) continue;

      const repeatStillFeelsNotable =
        candidate.isSpikeVsBaseline ||
        candidate.isSourcePeak ||
        candidate.share >= 0.6 ||
        (candidate.isDominant && candidate.isTrafficPeak);

      if (nearestSameSourceDistance <= 1 && !repeatStillFeelsNotable) continue;

      selected.push(candidate);

      if (selected.length >= MAX_SOURCE_MARKERS) break;
    }

    return selected.sort((a, b) => a.bucketIndex - b.bucketIndex);
  }, [
    topSourceByBucket,
    peopleByBucket,
    bucketLabels,
    periodLabel,
    currentBucketIndex,
    axisDotSpacing,
    axisPadX,
    w,
  ]);

  const allMarkers: ChartMarker[] = sourceMarkers.length > 0 ? [] : [];

  const currentSourceMarker = useMemo(() => {
    return allMarkers.find((marker) => marker.bucketIndex === currentBucketIndex);
  }, [allMarkers, currentBucketIndex]);

  const shouldShowAmberCurrentSource = hoverI === null && !!currentSourceMarker;

  const hoverDisplayLabel = hoverI === null ? "" : bucketLabels[hoverI] ?? "";

  const enableLegacyEventTooltips = false;

  const shouldShowBuyerTooltip =
    enableLegacyEventTooltips &&
    hoverI !== null &&
    hoveredBucketPayments.length > 0;

  const shouldShowApiTooltip =
    enableLegacyEventTooltips &&
    hoverI !== null &&
    !shouldShowBuyerTooltip &&
    hoveredApiEvents.length > 0;

  const tooltipW = shouldShowBuyerTooltip
    ? 220
    : shouldShowApiTooltip
      ? 220
      : 212;

  const tooltipLeft =
    hoverXClamped === null
      ? null
      : hoverXClamped + 16 + tooltipW > w - 16
        ? hoverXClamped - 16 - tooltipW
        : hoverXClamped + 16;

  const tooltip: TooltipState =
    hoverI === null || hoverXClamped === null
      ? null
      : shouldShowBuyerTooltip
        ? {
            type: "buyer",
            left: tooltipLeft ?? 16,
            top: 0,
            title: `${timelineTitle(periodLabel)} · ${hoverDisplayLabel}`,
            hoveredPayments: hoveredBucketPayments,
            previousPayments: previousBucketPayments,
            hoveredVisitors: hoveredBucketVisitors,
          }
        : shouldShowApiTooltip
          ? {
              type: "api",
              left: tooltipLeft ?? 16,
              top: 0,
              title: `${timelineTitle(periodLabel)} · ${hoverDisplayLabel}`,
              apiEvents: hoveredApiEvents,
            }
          : {
              type: "visitor",
              left: tooltipLeft ?? 16,
              top: 0,
              title: `${timelineTitle(periodLabel)} · ${hoverDisplayLabel}`,
              people: formatCount(Math.round(displaySeriesPurple[hoverI] ?? 0)),
              views: formatCount(Math.round(displaySeriesGray[hoverI] ?? 0)),
              hoveredVisitors: hoveredBucketVisitors,
            };

  const axisDotY = chartBottom + 26.25;
  const axisTextY = chartBottom + 31.25;
  const pillTop = chartBottom + 17.25;

  const guideBottom = chartBottom + 32;
  const tallGuideHeight = Math.max(1, guideBottom - SOFT_GUIDE_TOP);

  const baseGrayStrokeOpacity = hoverXLine !== null ? 0.62 : 0.92;
  const basePurpleStrokeOpacity = hoverXLine !== null ? 0.7 : 1;
  const baseGrayAreaOpacity = hoverXLine !== null ? 0.7 : 1;
  const basePurpleAreaOpacity = hoverXLine !== null ? 0.65 : 1;

  const axisLabelIndices = useMemo(() => {
    const lastIndex = Math.max(0, axisDotPositionsCount - 1);
    const rawIndices =
      bucketConfig.pillIndices.length > 0
        ? bucketConfig.pillIndices
        : [0, lastIndex];

    return Array.from(
      new Set(
        rawIndices
          .map((index) => clamp(index, 0, lastIndex))
          .filter((index) => index >= 0 && index <= lastIndex)
      )
    ).sort((a, b) => a - b);
  }, [bucketConfig.pillIndices, axisDotPositionsCount]);

  function shouldHideAxisLabel(index: number) {
    const x = getBucketX(index);

    return (
      (hoverXLine !== null && Math.abs(x - hoverXLine) < 40) ||
      (hoverI === null && Math.abs(x - currentXLine) < 40)
    );
  }


  function handleTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    const touch = e.touches[0];
    if (!touch) return;

    if (hideTouchTooltipTimerRef.current) {
      clearTimeout(hideTouchTooltipTimerRef.current);
      hideTouchTooltipTimerRef.current = null;
    }

    touchRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      mode: "undecided",
    };

    setHoverFromClientX(touch.clientX);
  }

  function handleTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    const touch = e.touches[0];
    const start = touchRef.current;

    if (!touch || !start) return;

    const dx = touch.clientX - start.startX;
    const dy = touch.clientY - start.startY;
    const absX = Math.abs(dx);
    const absY = Math.abs(dy);

    if (start.mode === "undecided" && Math.max(absX, absY) > 6) {
      start.mode = absX > absY * 1.15 ? "horizontal" : "vertical";
    }

    if (start.mode === "vertical") return;

    if (start.mode === "horizontal") {
      e.preventDefault();
      setHoverFromClientX(touch.clientX);
    }
  }

  function handleTouchEnd() {
    touchRef.current = null;

    if (hideTouchTooltipTimerRef.current) {
      clearTimeout(hideTouchTooltipTimerRef.current);
    }

    hideTouchTooltipTimerRef.current = setTimeout(() => {
      setHoverI(null);
    }, 900);
  }

  function handleTouchCancel() {
    touchRef.current = null;
    setHoverI(null);
  }

  if (!resolvedScope.canAccessProject) {
    return (
      <div
        className="flex h-[320px] w-full items-center justify-center rounded-2xl border border-black/[0.04] bg-white px-5 text-center md:h-[400px]"
        data-owner-uid-for-reads={resolvedScope.ownerUidForReads || undefined}
        data-project-id-for-reads={resolvedScope.projectIdForReads || undefined}
      >
        <div>
          <div className="text-sm font-medium text-[#181925]">
            Project unavailable
          </div>
          <div className="mt-1 max-w-[320px] text-sm text-[#999]">
            This chart needs an accessible project in the selected workspace.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className="relative h-[320px] w-full select-none touch-pan-y md:h-[400px]"
      data-owner-uid-for-reads={resolvedScope.ownerUidForReads || undefined}
      data-project-id-for-reads={resolvedScope.projectIdForReads || undefined}
      data-access-scope={resolvedScope.accessScope || undefined}
      onMouseMove={(e) => {
        if (canUseHover()) onMove(e);
      }}
      onMouseLeave={() => setHoverI(null)}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      style={{
        touchAction: "pan-y",
      }}
    >
      <svg
        className="relative z-[1] h-full w-full"
        viewBox={`0 0 ${w} ${svgHeight}`}
        preserveAspectRatio="none"
        shapeRendering="geometricPrecision"
      >
        <defs>
          <clipPath id={currentClipId}>
            <rect
              x="0"
              y="0"
              width={currentXLine}
              height={chartBottom + 24}
            />
          </clipPath>

          <linearGradient
            id={currentLineGradientId}
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2="0"
            y1={SOFT_GUIDE_TOP}
            y2={SOFT_GUIDE_TOP + tallGuideHeight}
          >
            <stop offset="0%" stopColor={CURRENT_LINE_AMBER} stopOpacity="1" />
            <stop
              offset="14%"
              stopColor={CURRENT_LINE_AMBER}
              stopOpacity="0.95"
            />
            <stop
              offset="32%"
              stopColor={CURRENT_LINE_AMBER}
              stopOpacity="0.72"
            />
            <stop
              offset="58%"
              stopColor={CURRENT_LINE_AMBER}
              stopOpacity="0.34"
            />
            <stop
              offset="82%"
              stopColor={CURRENT_LINE_AMBER}
              stopOpacity="0.12"
            />
            <stop offset="100%" stopColor={CURRENT_LINE_AMBER} stopOpacity="0" />
          </linearGradient>

          <linearGradient
            id={grayAreaGradientId}
            x1="0"
            x2="0"
            y1="0"
            y2="1"
          >
            <stop
              offset="0%"
              stopColor={selectedCompetitorLineColor}
              stopOpacity="0.12"
            />
            <stop
              offset="50%"
              stopColor={selectedCompetitorLineColor}
              stopOpacity="0"
            />
            <stop
              offset="100%"
              stopColor={selectedCompetitorLineColor}
              stopOpacity="0"
            />
          </linearGradient>

          <linearGradient
            id={purpleAreaGradientId}
            x1="0"
            x2="0"
            y1="0"
            y2="1"
          >
            <stop offset="0%" stopColor={BRAND_COLOR} stopOpacity="0.2" />
            <stop offset="50%" stopColor={BRAND_COLOR} stopOpacity="0" />
            <stop offset="100%" stopColor={BRAND_COLOR} stopOpacity="0" />
          </linearGradient>

          <linearGradient
            id={purpleBaseGradientId}
            gradientUnits="userSpaceOnUse"
            x1={0}
            x2={currentXLine}
            y1="0"
            y2="0"
          >
            <stop offset="30%" stopColor={BRAND_COLOR_SOFT} />
            <stop offset="100%" stopColor={BRAND_COLOR_SOFT} />
          </linearGradient>

          <linearGradient
            id={purpleActiveGradientId}
            gradientUnits="userSpaceOnUse"
            x1={0}
            x2={currentXLine}
            y1="0"
            y2="0"
          >
            <stop offset="30%" stopColor={BRAND_COLOR} />
            <stop offset="100%" stopColor={BRAND_COLOR} />
          </linearGradient>

          {hoverXLine !== null ? (
            <>
              <linearGradient
                id={hoverFadeId}
                gradientUnits="userSpaceOnUse"
                x1={hoverSegmentStart}
                x2={hoverSegmentEnd}
                y1="0"
                y2="0"
              >
                <stop offset="0%" stopColor="black" />
                <stop offset="18%" stopColor="white" />
                <stop offset="50%" stopColor="white" />
                <stop offset="82%" stopColor="white" />
                <stop offset="100%" stopColor="black" />
              </linearGradient>

              <mask id={hoverMaskId} maskUnits="userSpaceOnUse">
                <rect
                  x="0"
                  y="0"
                  width={currentXLine}
                  height={chartBottom + 24}
                  fill={`url(#${hoverFadeId})`}
                />
              </mask>
            </>
          ) : null}
        </defs>

        {horizontalGuides.map((g) => {
          const y = valueToY(g.value);

          return (
            <g key={`guide-${g.value}`}>
              <line
                x1="0"
                x2={w}
                y1={y}
                y2={y}
                stroke="rgba(0,0,0,0.16)"
                strokeWidth="1"
                strokeDasharray="2 5"
                vectorEffect="non-scaling-stroke"
              />

              {g.label ? (
                <text
                  x={guideLabelPadX}
                  y={y}
                  textAnchor="start"
                  fontSize="12"
                  fill="#a1a1aa"
                  dominantBaseline="middle"
                >
                  {g.label}
                </text>
              ) : null}
            </g>
          );
        })}

        <g clipPath={`url(#${currentClipId})`}>
          {pathGrayFull ? (
            <path
              d={`${pathGrayFull} L ${w} ${chartBottom} L 0 ${chartBottom} Z`}
              fill={`url(#${grayAreaGradientId})`}
              opacity={baseGrayAreaOpacity}
              stroke="none"
            />
          ) : null}

          {pathPurpleFull ? (
            <path
              d={`${pathPurpleFull} L ${w} ${chartBottom} L 0 ${chartBottom} Z`}
              fill={`url(#${purpleAreaGradientId})`}
              opacity={basePurpleAreaOpacity}
              stroke="none"
            />
          ) : null}

          <path
            d={pathGrayFull}
            stroke={selectedCompetitorLineColor}
            strokeOpacity={baseGrayStrokeOpacity}
            strokeWidth="2.75"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />

          {shouldDrawProfoundLine ? (
            <path
              d={pathProfoundFull}
              stroke={profoundLineColor}
              strokeOpacity={hoverXLine !== null ? 0.72 : 0.9}
              strokeWidth="2.55"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}

          {shouldDrawAthenaLine ? (
            <path
              d={pathAthenaFull}
              stroke={athenaLineColor}
              strokeOpacity={hoverXLine !== null ? 0.72 : 0.9}
              strokeWidth="2.55"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          ) : null}

          <path
            d={pathPurpleFull}
            stroke={yourBrandLineColor}
            strokeOpacity={basePurpleStrokeOpacity}
            strokeWidth="2.95"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>

        {hoverXLine !== null ? (
          <g clipPath={`url(#${currentClipId})`} mask={`url(#${hoverMaskId})`}>
            <path
              d={pathGrayFull}
              stroke={selectedCompetitorLineColor}
              strokeOpacity="0.98"
              strokeWidth="2.75"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />

            {shouldDrawProfoundLine ? (
              <path
                d={pathProfoundFull}
                stroke={profoundLineColor}
                strokeOpacity="0.98"
                strokeWidth="2.55"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}

            {shouldDrawAthenaLine ? (
              <path
                d={pathAthenaFull}
                stroke={athenaLineColor}
                strokeOpacity="0.98"
                strokeWidth="2.55"
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}

            <path
              d={pathPurpleFull}
              stroke={yourBrandLineColor}
              strokeWidth="2.95"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ) : null}

        {shouldShowAmberCurrentSource ? (
          <rect
            x={currentXLine - 1}
            y={SOFT_GUIDE_TOP}
            width="2"
            height={tallGuideHeight}
            rx="1"
            fill={`url(#${currentLineGradientId})`}
            pointerEvents="none"
          />
        ) : null}

        {hoverI === null && !shouldShowAmberCurrentSource ? (
          <line
            x1={currentXLine}
            y1={SOFT_GUIDE_TOP}
            x2={currentXLine}
            y2={guideBottom}
            stroke="#e8e8e8"
            strokeWidth="2"
            strokeLinecap="round"
            pointerEvents="none"
            opacity="1"
            vectorEffect="non-scaling-stroke"
          />
        ) : null}

        <g>
          {Array.from({ length: axisDotPositionsCount }, (_, i) => {
            if (i === 0 || i === axisDotPositionsCount - 1) return null;

            const x = getBucketX(i);
            const isNearHover =
              hoverXLine !== null && Math.abs(x - hoverXLine) < 20;
            const isMarkerDot = allMarkers.some((m) => Math.abs(m.left - x) < 2);
            const isCurrentDot =
              hoverI === null && Math.abs(x - currentXLine) < 2;

            return (
              <circle
                key={i}
                cx={x}
                cy={axisDotY}
                r="3"
                fill="var(--bg-a3, #00000014)"
                style={{
                  opacity: isNearHover || isMarkerDot || isCurrentDot ? 0 : 1,
                  transition: "opacity 0.1s",
                }}
              />
            );
          })}

          {axisLabelIndices.map((index) => {
            if (shouldHideAxisLabel(index)) return null;

            return (
              <text
                key={`axis-label-${index}`}
                x={getBucketX(index)}
                y={axisTextY}
                fill="var(--fg-2, #999)"
                fontSize="12"
                textAnchor="middle"
              >
                {bucketLabels[index] ?? ""}
              </text>
            );
          })}
        </g>
      </svg>

      {/* Competitor mention chart: legacy visitor/session markers removed. */}

      {hoverI === null ? (
        <div
          className="pointer-events-none absolute z-[20] inline-flex h-5 -translate-x-1/2 items-center justify-center rounded-full bg-zinc-200 px-2 text-[12px] font-medium tracking-[-0.035em] whitespace-nowrap text-zinc-600"
          style={{ left: currentXLine, top: pillTop }}
        >
          {currentDisplayLabel}
        </div>
      ) : null}

      <AnimatePresence>
        {hoverXLine !== null ? (
          <motion.div
            key="hover-line"
            initial={{ opacity: 0 }}
            animate={{ opacity: 0.22 }}
            exit={{ opacity: 0 }}
            transition={{ opacity: { duration: 0.12 } }}
            className="pointer-events-none absolute z-[25] -translate-x-1/2"
            style={{
              left: hoverXLine,
              top: SOFT_GUIDE_TOP,
              width: SOFT_GUIDE_WIDTH,
              height: tallGuideHeight,
              color: "var(--fg-4, #181925)",
              backgroundImage: SOFT_GUIDE_DASH,
            }}
          />
        ) : null}
      </AnimatePresence>

      {hoverXLine !== null && hoverI !== null ? (
        <div
          className="pointer-events-none absolute z-[26] inline-flex h-5 -translate-x-1/2 items-center justify-center rounded-full bg-zinc-900 px-2 text-[12px] font-medium tracking-[-0.035em] whitespace-nowrap text-white"
          style={{ left: hoverXLine, top: pillTop }}
        >
          {hoverDisplayLabel}
        </div>
      ) : null}

      {legendItems.length > 0 ? (
        <div className="pointer-events-none absolute bottom-1 left-0 right-0 z-[28] flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-6 text-[11px] font-medium tracking-[-0.03em] text-[#777]">
          {legendItems.map((item) => (
            <div key={item.label} className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="block h-[3px] w-5 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              <CompetitorLegendLogo label={item.label} color={item.color} />
              <span>{item.label}</span>
            </div>
          ))}
        </div>
      ) : null}

      <AnimatePresence>
        {tooltip ? (
          tooltip.type === "buyer" ? (
            <BuyerHoverTooltip
              left={tooltip.left}
              top={tooltip.top}
              title={tooltip.title}
              hoveredPayments={tooltip.hoveredPayments}
              previousPayments={tooltip.previousPayments}
              hoveredVisitors={tooltip.hoveredVisitors}
            />
          ) : tooltip.type === "api" ? (
            <ApiEventHoverTooltip
              left={tooltip.left}
              top={tooltip.top}
              title={tooltip.title}
              apiEvents={tooltip.apiEvents}
            />
          ) : (
            <VisitorHoverTooltip
              left={tooltip.left}
              top={tooltip.top}
              title={tooltip.title}
              people={tooltip.people}
              views={tooltip.views}
              hoveredVisitors={tooltip.hoveredVisitors}
            />
          )
        ) : null}
      </AnimatePresence>

      <div
        className="pointer-events-none absolute bottom-0 left-0 top-0 z-[5] w-6 md:w-8"
        style={{
          background:
            "linear-gradient(to right, var(--background, #fff) 0%, rgba(255,255,255,0) 100%)",
        }}
      />

      <div
        className="pointer-events-none absolute bottom-0 right-0 top-0 z-[50] w-6 md:w-8"
        style={{
          background:
            "linear-gradient(to left, var(--background, #fff) 0%, rgba(255,255,255,0) 100%)",
        }}
      />
    </div>
  );
}

export default VisitorsChartView;