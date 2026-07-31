"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { collection, onSnapshot } from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import { useAutoSyncStripe } from "@/hooks/useAutoSyncStripe";
import { useAutoSyncRevenueCat } from "@/hooks/useAutoSyncRevenueCat";

export type Period =
  | "Live"
  | "Today"
  | "7d"
  | "30d"
  | "90d"
  | "12m"
  | "All time";

export type Timeline =
  | "live"
  | "today"
  | "7 days"
  | "30 days"
  | "90 days"
  | "12 months"
  | "64 months";

export function periodToTimeline(period: Period): Timeline {
  switch (period) {
    case "Live":
      return "live";
    case "Today":
      return "today";
    case "7d":
      return "7 days";
    case "30d":
      return "30 days";
    case "90d":
      return "90 days";
    case "12m":
      return "12 months";
    case "All time":
      return "64 months";
    default:
      return "30 days";
  }
}

export function timelineToPeriod(timeline: Timeline | null | undefined): Period | null {
  switch (timeline) {
    case "live":
      return "Live";
    case "today":
      return "Today";
    case "7 days":
      return "7d";
    case "30 days":
      return "30d";
    case "90 days":
      return "90d";
    case "12 months":
      return "12m";
    case "64 months":
      return "All time";
    default:
      return null;
  }
}

type WorkspaceRole = "owner" | "admin" | "member" | "client" | string;
type AccessScope = "all_projects" | "specific_projects" | string;

export type DashboardTopStat = {
  label: string;
  value: string;
  inlineMeta?: string;
  delta: number | string;
  isPositiveGood?: boolean;
  positiveTone?: DeltaTone;
  negativeTone?: DeltaTone;
};

type HeaderProps = {
  period?: Period | null;
  defaultPeriod?: Period;
  timeline?: Timeline | null;
  onPeriodChange?: (timeline: Timeline) => void;
  onPeriodRawChange?: (period: Period) => void;
  onRevenueMiniBarsChange?: (data: RevenueMiniBarsData) => void;

  workspaceId?: string | null;
  workspaceIdForReads?: string | null;
  businessId?: string | null;
  businessIdForReads?: string | null;
  ownerUid?: string | null;
  ownerUidForReads?: string | null;

  projectId?: string | null;
  projectIdForReads?: string | null;
  selectedProjectId?: string | null;
  currentProjectId?: string | null;
  activeProjectId?: string | null;

  role?: WorkspaceRole | null;
  workspaceRole?: WorkspaceRole | null;
  accessScope?: AccessScope | null;
  projectIds?: string[];

  isOwner?: boolean;
  isAdmin?: boolean;
  isMember?: boolean;
  isClient?: boolean;

  canManageBilling?: boolean;
  canManageSettings?: boolean;
  canManageTeam?: boolean;
  canCreateProject?: boolean;
  canCreateCampaign?: boolean;
  canEditCampaign?: boolean;
  canDelete?: boolean;
  canViewOnly?: boolean;
  canAccessProject?: boolean;

  /** Optional dashboard values. Falls back to the built-in preview values. */
  stats?: DashboardTopStat[];

  /** Removes the standalone page width and top padding when embedded in a dashboard. */
  embedded?: boolean;
};

type BanticoScopeLike = HeaderProps & {
  uid?: string | null;
  userId?: string | null;
  authUid?: string | null;

  loading?: boolean;
  isLoading?: boolean;
  scopeLoading?: boolean;
  isReady?: boolean;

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

type ResolvedHeaderScope = {
  uid: string | null;
  ownerUidForReads: string | null;
  workspaceIdForReads: string | null;
  businessIdForReads: string | null;
  projectIdForReads: string | null;
  projectIds: string[];
  accessScope: AccessScope | null;
  workspaceRole: WorkspaceRole | null;
  canAccessProject: boolean;
  isResolvingProject: boolean;
  projectError: string | null;
  rawScope: BanticoScopeLike;
};

type PaymentSyncScope = {
  enabled: boolean;
  ownerUidForReads: string | null;
  workspaceId: string | null;
  businessId: string | null;
  projectId: string | null;
  projectIdForReads: string | null;
};

const useScopedAutoSyncStripe = useAutoSyncStripe as unknown as (
  scope?: PaymentSyncScope
) => void;

const useScopedAutoSyncRevenueCat = useAutoSyncRevenueCat as unknown as (
  scope?: PaymentSyncScope
) => void;

type RevenueProvider = "stripe" | "polar" | "dodo";

type StripePayment = {
  id: string;
  provider?: RevenueProvider;
  createdAt: string;
  amount: number;
  currency: string;
  status: string;
  stripeCustomerId?: string;
  customerId?: string;
  source?: string;
  referrer?: string;
  utmSource?: string;
  city?: string;
  countryCode?: string;
  browser?: string;
  customerName?: string;
  customerEmail?: string;
  campaignId?: string;
  campaign_id?: string;
  targetId?: string;
  target_id?: string;
  projectId?: string;
  project_id?: string;
  projectSlug?: string;
  project?: string;
};

type RawCampaign = Record<string, unknown> & {
  id: string;
};

type RawTarget = Record<string, unknown> & {
  id: string;
  campaignId: string;
};

type MetricValue = {
  current: number;
  prior: number;
  delta: number;
  rate?: number;
};

type OutreachStatsCore = {
  targeted: MetricValue;
  clicked: MetricValue;
  warm: MetricValue;
  highIntent: MetricValue;
  revenue: MetricValue;
};

type OutreachStats = OutreachStatsCore & {
  loaded: boolean;
};

export type RevenueMiniBarsData = {
  values: number[];
  hoverValues: number[];
  labels: string[];
  bucketStartMs: number[];
  total: number;
  highlightIndex: number;
  rangeLabel: string;
};

type DeltaTone = "good" | "bad" | "warn";

function useUid(): string | null {
  const [uid, setUid] = useState<string | null>(
    () => getAuth().currentUser?.uid ?? null
  );

  useEffect(() => {
    return onAuthStateChanged(getAuth(), (user) => setUid(user?.uid ?? null));
  }, []);

  return uid;
}

function cleanString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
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

function canReadProject({
  projectIdForReads,
  accessScope,
  projectIds,
}: {
  projectIdForReads?: string | null;
  accessScope?: AccessScope | null;
  projectIds?: string[];
}) {
  const cleanProjectId = cleanString(projectIdForReads);

  if (!cleanProjectId) return false;

  if (accessScope === "specific_projects") {
    return Array.isArray(projectIds) && projectIds.includes(cleanProjectId);
  }

  return true;
}

function useResolvedHeaderScope(input: HeaderProps): ResolvedHeaderScope {
  const rawScope = (useBanticoScope() ?? {}) as BanticoScopeLike;
  const uid = useUid();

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
      uid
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

  const projectIds = useMemo(
    () =>
      uniqueStrings([
        ...normalizeProjectIds(input.projectIds),
        ...normalizeProjectIds(rawScope.projectIds),
      ]),
    [input.projectIds, rawScope.projectIds]
  );

  const accessScope =
    (firstCleanString(input.accessScope, rawScope.accessScope) as
      | AccessScope
      | "") || null;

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
      input.selectedProjectId,
      input.currentProjectId,
      input.activeProjectId,
      rawScope.projectIdForReads,
      rawScope.projectId,
      rawScope.currentProjectId,
      rawScope.selectedProjectId,
      rawScope.activeProjectId,
      projectIds[0]
    ) || null;

  const allowedByProjectList = canReadProject({
    projectIdForReads,
    accessScope,
    projectIds,
  });

  const scopeStillResolving = Boolean(
    rawScope.loading ||
      rawScope.isLoading ||
      rawScope.scopeLoading ||
      rawScope.isReady === false
  );

  const isResolvingProject = !uid || scopeStillResolving;

  const canAccessResolvedProject =
    input.canAccessProject === false || rawScope.canAccessProject === false
      ? false
      : Boolean(ownerUidForReads && projectIdForReads && allowedByProjectList);

  const projectError = !ownerUidForReads
    ? "No workspace found."
    : !projectIdForReads
      ? "No project found."
      : !allowedByProjectList
        ? "You do not have access to this project."
        : null;

  return {
    uid,
    ownerUidForReads,
    workspaceIdForReads,
    businessIdForReads,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    canAccessProject: canAccessResolvedProject,
    isResolvingProject,
    projectError,
    rawScope,
  };
}

function useRightPanelContextBridge(scope: ResolvedHeaderScope) {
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

  const setRightPanelContext = rawScope?.setRightPanelContext;
  const setRightPanelScope = rawScope?.setRightPanelScope;
  const setPanelContext = rawScope?.setPanelContext;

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
    const applySetter = (maybeSetter: unknown) => {
      if (typeof maybeSetter !== "function") return;

      try {
        (maybeSetter as (value: Record<string, unknown>) => void)(context);
      } catch {}
    };

    applySetter(setRightPanelContext);
    applySetter(setRightPanelScope);
    applySetter(setPanelContext);

    if (typeof window === "undefined") return;

    window.dispatchEvent(
      new CustomEvent("bantico:right-panel-context-change", {
        detail: {
          source: "TopStats",
          ...context,
        },
      })
    );
  }, [setRightPanelContext, setRightPanelScope, setPanelContext, context]);
}

function useStripePayments(
  period: Period,
  ownerUidForReads: string | null,
  projectIdForReads: string | null,
  enabled = true
): [StripePayment[], boolean] {
  const [payments, setPayments] = useState<StripePayment[]>([]);
  const [loaded, setLoaded] = useState(false);
  const loadedOnceRef = useRef(false);
  const uid = useUid();

  useEffect(() => {
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    async function loadPayments() {
      const auth = getAuth();
      const user = auth.currentUser;

      if (!enabled || !uid || !user || !ownerUidForReads || !projectIdForReads) {
        if (!cancelled && !loadedOnceRef.current) {
          setPayments([]);
          setLoaded(true);
        }

        return;
      }

      try {
        const token = await user.getIdToken();
        const { priorStart, isAllTime } = getPeriodBounds(period);

        const params = new URLSearchParams();

        params.set("workspaceId", ownerUidForReads);
        params.set("businessId", ownerUidForReads);
        params.set("ownerUid", ownerUidForReads);
        params.set("ownerUidForReads", ownerUidForReads);
        params.set("projectId", projectIdForReads);
        params.set("projectIdForReads", projectIdForReads);

        if (!isAllTime) {
          params.set(
            "created_gte",
            String(Math.floor(priorStart.getTime() / 1000))
          );
          params.set("created_lte", String(Math.floor(Date.now() / 1000)));
        }

        const endpoints: { provider: RevenueProvider; url: string }[] = [
          { provider: "stripe", url: "/api/stripe/chart-payments" },
          { provider: "polar", url: "/api/polar/chart-payments" },
          { provider: "dodo", url: "/api/dodo/chart-payments" },
        ];

        const results = await Promise.all(
          endpoints.map((endpoint) =>
            fetchPaymentsFromEndpoint(
              endpoint.provider,
              endpoint.url,
              token,
              params
            )
          )
        );

        if (!cancelled) {
          loadedOnceRef.current = true;
          setPayments(results.flat());
          setLoaded(true);
        }
      } catch (error) {
        console.error("Attributed revenue payments fetch error:", error);

        if (!cancelled && !loadedOnceRef.current) {
          setPayments([]);
          setLoaded(true);
        }
      }
    }

    if (!loadedOnceRef.current) {
      setLoaded(false);
    }

    loadPayments();
    intervalId = setInterval(loadPayments, 30000);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [enabled, uid, period, ownerUidForReads, projectIdForReads]);

  return [payments, loaded];
}

async function fetchPaymentsFromEndpoint(
  provider: RevenueProvider,
  url: string,
  token: string,
  params: URLSearchParams
): Promise<StripePayment[]> {
  try {
    const qs = params.toString();
    const res = await fetch(`${url}${qs ? `?${qs}` : ""}`, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });

    if (!res.ok) return [];

    const json = await res.json();

    const rows = Array.isArray(json.payments)
      ? json.payments
      : Array.isArray(json.data)
        ? json.data
        : Array.isArray(json.items)
          ? json.items
          : [];

    return rows
      .map((row: unknown, index: number) =>
        normalizePayment(row, provider, index)
      )
      .filter(Boolean) as StripePayment[];
  } catch {
    return [];
  }
}

function useOutreachStats(
  period: Period,
  ownerUidForReads: string | null,
  projectIdForReads: string | null,
  enabled = true
): OutreachStats {
  const uid = useUid();
  const [campaigns, setCampaigns] = useState<RawCampaign[]>([]);
  const [targetsByCampaign, setTargetsByCampaign] = useState<
    Record<string, RawTarget[]>
  >({});
  const [loaded, setLoaded] = useState(false);
  const loadedOnceRef = useRef(false);

  useEffect(() => {
    if (!enabled || !uid || !ownerUidForReads || !projectIdForReads) {
      if (!loadedOnceRef.current) {
        setCampaigns([]);
        setTargetsByCampaign({});
        setLoaded(true);
      }

      return;
    }

    if (!loadedOnceRef.current) {
      setLoaded(false);
    }

    let targetUnsubs: Array<() => void> = [];

    const campaignUnsub = onSnapshot(
      collection(
        db,
        "businesses",
        ownerUidForReads,
        "Projects",
        projectIdForReads,
        "Campaigns"
      ),
      (snap) => {
        targetUnsubs.forEach((unsub) => unsub());
        targetUnsubs = [];

        const nextCampaigns = snap.docs.map(
          (d) => ({ id: d.id, ...d.data() }) as RawCampaign
        );

        setCampaigns(nextCampaigns);

        if (nextCampaigns.length === 0) {
          loadedOnceRef.current = true;
          setTargetsByCampaign({});
          setLoaded(true);
          return;
        }

        setTargetsByCampaign({});

        nextCampaigns.forEach((campaign) => {
          const unsub = onSnapshot(
            collection(
              db,
              "businesses",
              ownerUidForReads,
              "Projects",
              projectIdForReads,
              "Campaigns",
              campaign.id,
              "Targets"
            ),
            (targetSnap) => {
              const rows = targetSnap.docs.map(
                (d) =>
                  ({
                    id: d.id,
                    campaignId: campaign.id,
                    ...d.data(),
                  }) as RawTarget
              );

              setTargetsByCampaign((prev) => ({
                ...prev,
                [campaign.id]: rows,
              }));

              loadedOnceRef.current = true;
              setLoaded(true);
            },
            () => {
              loadedOnceRef.current = true;
              setLoaded(true);
            }
          );

          targetUnsubs.push(unsub);
        });
      },
      () => {
        loadedOnceRef.current = true;
        setLoaded(true);
      }
    );

    return () => {
      campaignUnsub();
      targetUnsubs.forEach((unsub) => unsub());
    };
  }, [enabled, uid, ownerUidForReads, projectIdForReads]);

  const targets = useMemo(
    () => Object.values(targetsByCampaign).flat(),
    [targetsByCampaign]
  );

  const stats = useMemo(
    () => buildOutreachStats(period, campaigns, targets),
    [period, campaigns, targets]
  );

  return {
    ...stats,
    loaded,
  };
}

function getPeriodBounds(period: Period) {
  const now = new Date();

  if (period === "Live") {
    const ms = 20 * 60 * 1000;
    return {
      now,
      currentStart: new Date(now.getTime() - ms),
      priorStart: new Date(now.getTime() - ms * 2),
      isAllTime: false,
      periodDays: 20 / 60 / 24,
    };
  }

  if (period === "Today") {
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);

    return {
      now,
      currentStart: todayStart,
      priorStart: new Date(todayStart.getTime() - 86_400_000),
      isAllTime: false,
      periodDays: 1,
    };
  }

  const days: Partial<Record<Period, number>> = {
    "7d": 7,
    "30d": 30,
    "90d": 90,
    "12m": 365,
  };

  if (days[period]) {
    const dayCount = days[period]!;
    const ms = dayCount * 86_400_000;

    return {
      now,
      currentStart: new Date(now.getTime() - ms),
      priorStart: new Date(now.getTime() - ms * 2),
      isAllTime: false,
      periodDays: dayCount,
    };
  }

  return {
    now,
    currentStart: new Date(0),
    priorStart: new Date(0),
    isAllTime: true,
    periodDays: 30,
  };
}

function valueToMs(value: unknown): number | null {
  if (!value) return null;

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const ms = new Date(value).getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof value === "object") {
    const maybe = value as {
      seconds?: number;
      _seconds?: number;
      toDate?: () => Date;
    };

    if (typeof maybe.toDate === "function") {
      const ms = maybe.toDate().getTime();
      return Number.isFinite(ms) ? ms : null;
    }

    if (typeof maybe.seconds === "number") return maybe.seconds * 1000;
    if (typeof maybe._seconds === "number") return maybe._seconds * 1000;
  }

  return null;
}

function getAnyMs(data: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const ms = valueToMs(data[key]);
    if (ms != null) return ms;
  }

  return null;
}

function isCurrentPeriod(
  data: Record<string, unknown>,
  keys: string[],
  period: Period,
  fallbackInclude = true
) {
  const bounds = getPeriodBounds(period);

  if (bounds.isAllTime) return true;

  const ms = getAnyMs(data, keys);
  if (ms == null) return fallbackInclude;

  return ms >= bounds.currentStart.getTime() && ms <= bounds.now.getTime();
}

function isPriorPeriod(
  data: Record<string, unknown>,
  keys: string[],
  period: Period
) {
  const bounds = getPeriodBounds(period);

  if (bounds.isAllTime) return false;

  const ms = getAnyMs(data, keys);
  if (ms == null) return false;

  return ms >= bounds.priorStart.getTime() && ms < bounds.currentStart.getTime();
}

function matchesProject(data: Record<string, unknown>, projectId: string | null) {
  const cleanProjectId = cleanString(projectId);
  if (!cleanProjectId) return true;

  const projectValues = [
    data.projectId,
    data.project_id,
    data.projectSlug,
    data.project_slug,
    data.projectKey,
    data.project,
  ]
    .map(cleanString)
    .filter(Boolean);

  if (projectValues.length === 0) return true;

  return projectValues.includes(cleanProjectId);
}

const TARGETED_DATE_KEYS = [
  "createdAt",
  "addedAt",
  "targetedAt",
  "importedAt",
  "created",
  "updatedAt",
];

const CLICK_DATE_KEYS = [
  "firstClickedAt",
  "lastClickedAt",
  "clickedAt",
  "lastClickAt",
  "clickAt",
  "lastActivityAt",
  "updatedAt",
];

const WARM_DATE_KEYS = [
  "lastSeenAt",
  "lastSeen",
  "lastActivityAt",
  "returnedAt",
  "visitedAt",
  "updatedAt",
];

const HIGH_INTENT_DATE_KEYS = [
  "highIntentAt",
  "intentAt",
  "pricingViewedAt",
  "demoViewedAt",
  "signupStartedAt",
  "checkoutStartedAt",
  "lastActivityAt",
  "updatedAt",
];

const REVENUE_DATE_KEYS = [
  "paidAt",
  "paymentAt",
  "revenueAt",
  "convertedAt",
  "lastRevenueAt",
  "updatedAt",
  "createdAt",
];

function buildOutreachStats(
  period: Period,
  campaigns: RawCampaign[],
  targets: RawTarget[]
): OutreachStatsCore {
  const hasTargets = targets.length > 0;

  const targetedCurrent = hasTargets
    ? countRows(targets, () => true, TARGETED_DATE_KEYS, period, "current")
    : sumCampaignMetric(campaigns, [
        "targetedLeads",
        "targetedCount",
        "targetsCount",
        "targetCount",
        "leadsCount",
        "recipientsCount",
      ]);

  const targetedPrior = hasTargets
    ? countRows(targets, () => true, TARGETED_DATE_KEYS, period, "prior")
    : 0;

  const clickedCurrent = hasTargets
    ? countRows(targets, hasClickedTarget, CLICK_DATE_KEYS, period, "current")
    : sumCampaignMetric(campaigns, [
        "clickedLeads",
        "clickedCount",
        "uniqueClickedLeads",
        "uniqueClicks",
        "clicks",
      ]);

  const clickedPrior = hasTargets
    ? countRows(targets, hasClickedTarget, CLICK_DATE_KEYS, period, "prior")
    : 0;

  const warmCurrent = hasTargets
    ? countRows(targets, isWarmTarget, WARM_DATE_KEYS, period, "current")
    : sumCampaignMetric(campaigns, [
        "warmLeads",
        "warmCount",
        "activeLeads",
        "activeCount",
        "engagedLeads",
      ]);

  const warmPrior = hasTargets
    ? countRows(targets, isWarmTarget, WARM_DATE_KEYS, period, "prior")
    : 0;

  const highIntentCurrent = hasTargets
    ? countRows(
        targets,
        hasHighIntentTarget,
        HIGH_INTENT_DATE_KEYS,
        period,
        "current"
      )
    : sumCampaignMetric(campaigns, [
        "highIntentLeads",
        "highIntentCount",
        "intentLeads",
        "pricingViewers",
        "demoViewers",
      ]);

  const highIntentPrior = hasTargets
    ? countRows(
        targets,
        hasHighIntentTarget,
        HIGH_INTENT_DATE_KEYS,
        period,
        "prior"
      )
    : 0;

  const targetRevenueCurrent = sumRevenueRows(
    targets,
    REVENUE_DATE_KEYS,
    period,
    "current"
  );

  const targetRevenuePrior = sumRevenueRows(
    targets,
    REVENUE_DATE_KEYS,
    period,
    "prior"
  );

  const campaignRevenueCurrent =
    targetRevenueCurrent > 0
      ? 0
      : sumRevenueRows(campaigns, REVENUE_DATE_KEYS, period, "current");

  const campaignRevenuePrior =
    targetRevenuePrior > 0
      ? 0
      : sumRevenueRows(campaigns, REVENUE_DATE_KEYS, period, "prior");

  const revenueCurrent = targetRevenueCurrent + campaignRevenueCurrent;
  const revenuePrior = targetRevenuePrior + campaignRevenuePrior;

  return {
    targeted: {
      current: targetedCurrent,
      prior: targetedPrior,
      delta: safeDeltaPct(targetedCurrent, targetedPrior),
    },
    clicked: {
      current: clickedCurrent,
      prior: clickedPrior,
      delta: safeDeltaPct(clickedCurrent, clickedPrior),
      rate: targetedCurrent > 0 ? (clickedCurrent / targetedCurrent) * 100 : 0,
    },
    warm: {
      current: warmCurrent,
      prior: warmPrior,
      delta: safeDeltaPct(warmCurrent, warmPrior),
      rate: targetedCurrent > 0 ? (warmCurrent / targetedCurrent) * 100 : 0,
    },
    highIntent: {
      current: highIntentCurrent,
      prior: highIntentPrior,
      delta: safeDeltaPct(highIntentCurrent, highIntentPrior),
      rate:
        targetedCurrent > 0 ? (highIntentCurrent / targetedCurrent) * 100 : 0,
    },
    revenue: {
      current: revenueCurrent,
      prior: revenuePrior,
      delta: safeDeltaPct(revenueCurrent, revenuePrior),
    },
  };
}

function countRows<T extends Record<string, unknown>>(
  rows: T[],
  predicate: (row: T) => boolean,
  dateKeys: string[],
  period: Period,
  bucket: "current" | "prior"
) {
  return rows.reduce((count, row) => {
    if (!predicate(row)) return count;

    const inBucket =
      bucket === "current"
        ? isCurrentPeriod(row, dateKeys, period, true)
        : isPriorPeriod(row, dateKeys, period);

    return inBucket ? count + 1 : count;
  }, 0);
}

function sumRevenueRows<T extends Record<string, unknown>>(
  rows: T[],
  dateKeys: string[],
  period: Period,
  bucket: "current" | "prior"
) {
  return rows.reduce((sum, row) => {
    const amount = getRevenueAmount(row);
    if (amount <= 0) return sum;

    const inBucket =
      bucket === "current"
        ? isCurrentPeriod(row, dateKeys, period, true)
        : isPriorPeriod(row, dateKeys, period);

    return inBucket ? sum + amount : sum;
  }, 0);
}

function sumCampaignMetric(campaigns: RawCampaign[], fields: string[]) {
  return campaigns.reduce((sum, campaign) => {
    return sum + firstNumberFromFields(campaign, fields);
  }, 0);
}

function hasClickedTarget(target: Record<string, unknown>) {
  if (booleanFromFields(target, ["clicked", "hasClicked", "linkClicked"])) {
    return true;
  }

  if (
    firstNumberFromFields(target, [
      "clicks",
      "clickCount",
      "clicksCount",
      "uniqueClicks",
      "linkClicks",
    ]) > 0
  ) {
    return true;
  }

  if (getAnyMs(target, CLICK_DATE_KEYS) != null) {
    return true;
  }

  const status = getStatusText(target);
  return status.includes("clicked");
}

function isWarmTarget(target: Record<string, unknown>) {
  if (booleanFromFields(target, ["warm", "isWarm", "active", "isActive"])) {
    return true;
  }

  const status = getStatusText(target);
  if (
    status.includes("warm") ||
    status.includes("active") ||
    status.includes("interested") ||
    status.includes("engaged")
  ) {
    return true;
  }

  const pageViews = firstNumberFromFields(target, [
    "pageViews",
    "pagesViewed",
    "views",
    "eventsCount",
    "eventCount",
  ]);

  const visits = firstNumberFromFields(target, [
    "visits",
    "visitCount",
    "sessions",
    "sessionsCount",
  ]);

  const returns = firstNumberFromFields(target, [
    "returnVisits",
    "returnCount",
    "revisits",
  ]);

  return hasClickedTarget(target) && (pageViews >= 2 || visits >= 1 || returns > 0);
}

function hasHighIntentTarget(target: Record<string, unknown>) {
  if (
    booleanFromFields(target, [
      "highIntent",
      "isHighIntent",
      "viewedPricing",
      "pricingViewed",
      "viewedDemo",
      "demoViewed",
      "startedSignup",
      "signupStarted",
      "checkoutStarted",
      "startedCheckout",
    ])
  ) {
    return true;
  }

  if (
    firstNumberFromFields(target, [
      "intentScore",
      "leadScore",
      "score",
      "buyingIntentScore",
    ]) >= 60
  ) {
    return true;
  }

  const haystack = [
    target.status,
    target.intent,
    target.latestAction,
    target.lastAction,
    target.lastPage,
    target.currentPage,
    target.page,
    target.path,
    target.entryPage,
    target.exitPage,
    target.pages,
    target.viewedPages,
    target.pagesViewed,
    target.eventNames,
    target.events,
    target.journey,
  ]
    .map(valueToSearchText)
    .join(" ")
    .toLowerCase();

  return [
    "pricing",
    "checkout",
    "signup",
    "sign up",
    "demo",
    "book",
    "calendar",
    "docs",
    "documentation",
    "contact",
    "payment",
    "subscribe",
  ].some((word) => haystack.includes(word));
}

function getStatusText(row: Record<string, unknown>) {
  return [
    row.status,
    row.leadStatus,
    row.state,
    row.stage,
    row.latestAction,
    row.lastAction,
  ]
    .map(valueToSearchText)
    .join(" ")
    .toLowerCase();
}

function valueToSearchText(value: unknown): string {
  if (value == null) return "";

  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);

  if (Array.isArray(value)) return value.map(valueToSearchText).join(" ");

  if (typeof value === "object") {
    try {
      return JSON.stringify(value);
    } catch {
      return "";
    }
  }

  return "";
}

function booleanFromFields(data: Record<string, unknown>, fields: string[]) {
  return fields.some((field) => data[field] === true);
}

function firstNumberFromFields(data: Record<string, unknown>, fields: string[]) {
  for (const field of fields) {
    const n = toNumber(data[field]);
    if (n > 0) return n;
  }

  return 0;
}

function getRevenueAmount(data: Record<string, unknown>) {
  const direct = firstNumberFromFields(data, [
    "attributedRevenue",
    "revenueAttributed",
    "revenue",
    "totalRevenue",
    "paidRevenue",
    "customerRevenue",
    "lifetimeValue",
    "ltv",
    "amountPaid",
    "paidAmount",
  ]);

  if (direct > 0) return direct;

  const providerRevenue = getNestedRecord(data, [
    "providerRevenue",
    "revenueByProvider",
    "revenueProviders",
  ]);

  if (providerRevenue) {
    return (
      toNumber(providerRevenue.stripe) +
      toNumber(providerRevenue.polar) +
      toNumber(providerRevenue.dodo)
    );
  }

  return 0;
}

function getNestedRecord(data: Record<string, unknown>, fields: string[]) {
  for (const field of fields) {
    const value = data[field];
    if (value && typeof value === "object" && !Array.isArray(value)) {
      return value as Record<string, unknown>;
    }
  }

  return null;
}

function normalizePayment(
  raw: unknown,
  provider: RevenueProvider,
  index: number
): StripePayment | null {
  if (!raw || typeof raw !== "object") return null;

  const row = raw as Record<string, unknown>;

  const createdMs =
    getAnyMs(row, [
      "createdAt",
      "created_at",
      "created",
      "paidAt",
      "paymentAt",
      "updatedAt",
    ]) ?? Date.now();

  const amount =
    firstNumberFromFields(row, [
      "amount",
      "revenue",
      "total",
      "totalAmount",
      "amountPaid",
      "paidAmount",
      "netAmount",
    ]) ||
    firstNumberFromFields(row, [
      "amount_cents",
      "amountCents",
      "total_cents",
      "totalCents",
    ]) / 100;

  return {
    id:
      cleanString(row.id) ||
      cleanString(row.paymentId) ||
      cleanString(row.payment_id) ||
      `${provider}-${index}-${createdMs}`,
    provider,
    createdAt: new Date(createdMs).toISOString(),
    amount,
    currency: cleanString(row.currency) || "USD",
    status:
      cleanString(row.status) ||
      cleanString(row.paymentStatus) ||
      cleanString(row.state) ||
      "paid",
    stripeCustomerId:
      cleanString(row.stripeCustomerId) || cleanString(row.customerId),
    customerId: cleanString(row.customerId),
    customerName: cleanString(row.customerName) || cleanString(row.name),
    customerEmail: cleanString(row.customerEmail) || cleanString(row.email),
    source: cleanString(row.source),
    referrer: cleanString(row.referrer),
    utmSource: cleanString(row.utmSource) || cleanString(row.utm_source),
    city: cleanString(row.city),
    countryCode: cleanString(row.countryCode),
    browser: cleanString(row.browser),
    campaignId: cleanString(row.campaignId),
    campaign_id: cleanString(row.campaign_id),
    targetId: cleanString(row.targetId),
    target_id: cleanString(row.target_id),
    projectId: cleanString(row.projectId),
    project_id: cleanString(row.project_id),
    projectSlug: cleanString(row.projectSlug),
    project: cleanString(row.project),
  };
}

function getPaymentDate(payment: StripePayment): Date | null {
  const d = new Date(payment.createdAt);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isSuccessfulPayment(payment: StripePayment) {
  const status = (payment.status ?? "").trim().toLowerCase();

  if (!status) return true;

  return (
    status === "paid" ||
    status === "succeeded" ||
    status === "success" ||
    status === "completed" ||
    status === "complete"
  );
}

function sumRevenue(payments: StripePayment[]) {
  return payments.reduce((sum, p) => sum + Number(p.amount ?? 0), 0);
}

function computeProviderRevenueStats(period: Period, payments: StripePayment[]) {
  const { now, currentStart, priorStart, isAllTime } = getPeriodBounds(period);
  const successfulPayments = payments.filter(isSuccessfulPayment);

  let currentPayments: StripePayment[] = [];
  let priorPayments: StripePayment[] = [];

  if (isAllTime) {
    currentPayments = successfulPayments;
    priorPayments = [];
  } else {
    currentPayments = successfulPayments.filter((payment) => {
      const d = getPaymentDate(payment);
      return d ? d >= currentStart && d <= now : false;
    });

    priorPayments = successfulPayments.filter((payment) => {
      const d = getPaymentDate(payment);
      return d ? d >= priorStart && d < currentStart : false;
    });
  }

  const current = sumRevenue(currentPayments);
  const prior = sumRevenue(priorPayments);

  return {
    current,
    prior,
    delta: safeDeltaPct(current, prior),
  };
}

function getRevenueMiniRangeLabel(period: Period) {
  switch (period) {
    case "Live":
      return "attributed revenue in the last 20 min";
    case "Today":
      return "attributed revenue today";
    case "7d":
      return "attributed revenue in the last 7 days";
    case "30d":
      return "attributed revenue in the last 30 days";
    case "90d":
      return "attributed revenue in the last 90 days";
    case "12m":
      return "attributed revenue in the last 12 months";
    case "All time":
      return "all-time attributed revenue";
    default:
      return "attributed revenue";
  }
}

function getMiniBarBucketSpec(
  period: Period,
  start: Date,
  now: Date,
  paymentsInRange: StripePayment[]
) {
  if (period === "Live") {
    return { bucketCount: 20, bucketMs: 60_000 };
  }

  if (period === "Today") {
    const elapsedHours = Math.max(
      1,
      Math.ceil((now.getTime() - start.getTime()) / (60 * 60 * 1000))
    );
    return { bucketCount: elapsedHours, bucketMs: 60 * 60 * 1000 };
  }

  if (period === "7d") {
    return { bucketCount: 28, bucketMs: 6 * 60 * 60 * 1000 };
  }

  if (period === "30d") {
    return { bucketCount: 30, bucketMs: 24 * 60 * 60 * 1000 };
  }

  if (period === "90d") {
    return { bucketCount: 30, bucketMs: 3 * 24 * 60 * 60 * 1000 };
  }

  if (period === "12m") {
    return {
      bucketCount: 12,
      bucketMs: Math.max(1, Math.ceil((now.getTime() - start.getTime()) / 12)),
    };
  }

  const dated = paymentsInRange.map(getPaymentDate).filter(Boolean) as Date[];
  const earliest = dated.length > 0 ? dated[0] : start;
  const spanMs = Math.max(1, now.getTime() - earliest.getTime());
  const approxMonths = Math.max(
    1,
    Math.ceil(spanMs / (30 * 24 * 60 * 60 * 1000))
  );
  const bucketCount = clamp(approxMonths, 12, 36);
  const bucketMs = Math.max(1, Math.ceil(spanMs / bucketCount));

  return { bucketCount, bucketMs };
}

function formatMiniBarLabel(period: Period, date: Date) {
  if (period === "Live" || period === "Today") {
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  }

  if (period === "7d" || period === "30d" || period === "90d") {
    return date.toLocaleDateString([], { month: "short", day: "numeric" });
  }

  return date.toLocaleDateString([], { month: "short", year: "2-digit" });
}

export function buildRevenueMiniBars(
  period: Period,
  payments: StripePayment[],
  nowMs = Date.now()
): RevenueMiniBarsData {
  const now = new Date(nowMs);
  const bounds = getPeriodBounds(period);

  const successfulPayments = payments.filter(isSuccessfulPayment);

  let rangeStart = bounds.currentStart;

  if (bounds.isAllTime) {
    const allDates = successfulPayments
      .map(getPaymentDate)
      .filter(Boolean) as Date[];

    rangeStart =
      allDates.sort((a, b) => a.getTime() - b.getTime())[0] ??
      new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  }

  const currentPayments = successfulPayments.filter((payment) => {
    const d = getPaymentDate(payment);
    if (!d) return false;
    return bounds.isAllTime ? d <= now : d >= rangeStart && d <= now;
  });

  const { bucketCount, bucketMs } = getMiniBarBucketSpec(
    period,
    rangeStart,
    now,
    currentPayments
  );

  const values = Array.from({ length: bucketCount }, () => 0);
  const labels = Array.from({ length: bucketCount }, () => "");
  const bucketStartMs = Array.from({ length: bucketCount }, () => 0);

  for (let i = 0; i < bucketCount; i++) {
    const bucketStart = new Date(rangeStart.getTime() + i * bucketMs);
    bucketStartMs[i] = bucketStart.getTime();
    labels[i] = formatMiniBarLabel(period, bucketStart);
  }

  for (const payment of currentPayments) {
    const d = getPaymentDate(payment);
    if (!d) continue;

    const diffMs = d.getTime() - rangeStart.getTime();
    const rawIndex = Math.floor(diffMs / bucketMs);
    const index = clamp(rawIndex, 0, bucketCount - 1);
    values[index] += Number(payment.amount ?? 0);
  }

  const rounded = values.map((value) => Math.round(value * 100) / 100);

  return {
    values: rounded,
    hoverValues: rounded,
    labels,
    bucketStartMs,
    total:
      Math.round(rounded.reduce((sum, value) => sum + value, 0) * 100) / 100,
    highlightIndex: Math.max(0, bucketCount - 1),
    rangeLabel: getRevenueMiniRangeLabel(period),
  };
}

function clamp(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), max);
}

function toNumber(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string") {
    const cleaned = value.replace(/[$,€£\s]/g, "");
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  return 0;
}

function safeDeltaPct(current: number, prior: number): number {
  if (prior <= 0) return current > 0 ? 100 : 0;
  return Math.round(((current - prior) / prior) * 100);
}

function fmtDeltaPct(n: number) {
  const sign = n >= 0 ? "+" : "";
  return `${sign}${Math.round(n)}%`;
}

function getDeltaPillColors(tone: DeltaTone) {
  if (tone === "good") {
    return { bg: "#effbf2", text: "#33c758" };
  }

  if (tone === "warn") {
    return { bg: "#fff8eb", text: "#ffa600" };
  }

  return { bg: "#fff3f0", text: "#ff2f00" };
}

function StatMini({
  value,
  delta,
  label,
  inlineMeta,
  isPositiveGood = true,
  positiveTone,
  negativeTone,
}: {
  value: string;
  delta: number | string;
  label: string;
  inlineMeta?: string;
  isPositiveGood?: boolean;
  positiveTone?: DeltaTone;
  negativeTone?: DeltaTone;
}) {
  const isPositive =
    typeof delta === "number"
      ? delta >= 0
      : !String(delta).trim().startsWith("-");

  const resolvedTone: DeltaTone =
    isPositive
      ? positiveTone ?? (isPositiveGood ? "good" : "bad")
      : negativeTone ?? (isPositiveGood ? "bad" : "good");

  const deltaColors = getDeltaPillColors(resolvedTone);

  const deltaLabel =
    typeof delta === "number" ? fmtDeltaPct(delta) : String(delta).trim();

  return (
    <div className="min-w-[112px] shrink-0 text-left sm:min-w-[116px]">
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium leading-4 text-zinc-400 sm:text-sm">
        <span>{label}</span>
      </div>

      <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">
        <div className="text-[14px] font-medium leading-4 text-zinc-900 sm:text-[15px]">
          {value}
        </div>
        {inlineMeta ? (
          <div className="text-[12px] font-medium leading-4 text-zinc-400">
            {inlineMeta}
          </div>
        ) : null}
      </div>

      <div className="mt-1">
        <span
          className="inline-flex h-4 items-center rounded-[5px] px-1 text-[11px] font-medium leading-none"
          style={{
            backgroundColor: deltaColors.bg,
            color: deltaColors.text,
          }}
        >
          {deltaLabel}
        </span>
      </div>
    </div>
  );
}



export default function Header({
  period: controlledPeriod,
  defaultPeriod = "30d",
  timeline: controlledTimeline,
  onPeriodChange,
  onPeriodRawChange,
  onRevenueMiniBarsChange,

  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  ownerUid,
  ownerUidForReads,

  projectId,
  projectIdForReads,
  selectedProjectId,
  currentProjectId,
  activeProjectId,

  role,
  workspaceRole,
  accessScope,
  projectIds,
  canAccessProject,

  stats,
  embedded = false,
}: HeaderProps) {
  const controlledTimelinePeriod = timelineToPeriod(controlledTimeline);
  const normalizedControlledPeriod = controlledPeriod ?? controlledTimelinePeriod;

  const [periodState, setPeriodState] = useState<Period>(
    normalizedControlledPeriod ?? defaultPeriod
  );
  const period = normalizedControlledPeriod ?? periodState;

  const lastEmittedPeriodRef = useRef<Period | null>(null);

  const resolvedScope = useResolvedHeaderScope({
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    ownerUid,
    ownerUidForReads,
    projectId,
    projectIdForReads,
    selectedProjectId,
    currentProjectId,
    activeProjectId,
    role,
    workspaceRole,
    accessScope,
    projectIds,
    canAccessProject,
  });

  useRightPanelContextBridge(resolvedScope);

  const paymentSyncScope = useMemo<PaymentSyncScope>(
    () => ({
      enabled: Boolean(
        resolvedScope.ownerUidForReads &&
          resolvedScope.projectIdForReads &&
          resolvedScope.canAccessProject
      ),
      ownerUidForReads: resolvedScope.ownerUidForReads,
      workspaceId: resolvedScope.workspaceIdForReads,
      businessId: resolvedScope.businessIdForReads,
      projectId: resolvedScope.projectIdForReads,
      projectIdForReads: resolvedScope.projectIdForReads,
    }),
    [
      resolvedScope.ownerUidForReads,
      resolvedScope.workspaceIdForReads,
      resolvedScope.businessIdForReads,
      resolvedScope.projectIdForReads,
      resolvedScope.canAccessProject,
    ]
  );

  useScopedAutoSyncStripe(paymentSyncScope);
  useScopedAutoSyncRevenueCat(paymentSyncScope);

  useEffect(() => {
    if (!normalizedControlledPeriod) return;
    setPeriodState((prev) =>
      prev === normalizedControlledPeriod ? prev : normalizedControlledPeriod
    );
  }, [normalizedControlledPeriod]);

  useEffect(() => {
    if (lastEmittedPeriodRef.current === period) return;

    lastEmittedPeriodRef.current = period;
    onPeriodChange?.(periodToTimeline(period));
    onPeriodRawChange?.(period);
  }, [period, onPeriodChange, onPeriodRawChange]);

  const resolvedStats = useMemo<DashboardTopStat[]>(
    () =>
      stats ?? [
        {
          label: "Emails sent",
          value: "—",
          inlineMeta: "Total emails",
          delta: "+8%",
        },
        {
          label: "Interested replies",
          value: "0",
          inlineMeta: "High intent",
          delta: "+18%",
        },
        {
          label: "Running campaigns",
          value: "0",
          inlineMeta: "Active",
          delta: "+4%",
        },
        {
          label: "Sites analyzed",
          value: "0",
          inlineMeta: "Total analyzed",
          delta: "-3%",
          positiveTone: "good",
          negativeTone: "good",
        },
      ],
    [stats]
  );

  function renderStats() {
    return resolvedStats.map((stat) => (
      <StatMini
        key={stat.label}
        label={stat.label}
        value={stat.value}
        inlineMeta={stat.inlineMeta}
        delta={stat.delta}
        isPositiveGood={stat.isPositiveGood}
        positiveTone={stat.positiveTone}
        negativeTone={stat.negativeTone}
      />
    ));
  }

  return (
    <div
      className={
        embedded
          ? "flex min-w-0 w-full max-w-full flex-col"
          : "mx-auto flex w-full max-w-3xl flex-col gap-6 px-5 pt-20 sm:pt-22"
      }
    >
      <div className="w-full min-w-0 overflow-x-auto scrollbar-hide [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <div className="grid min-w-[620px] grid-cols-4 gap-8 pb-1 xl:min-w-0">
          {renderStats()}
        </div>
      </div>
    </div>
  );
}