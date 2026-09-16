"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  CheckCircle2,
  Clock3,
  CreditCard,
  FileSpreadsheet,
  Gauge,
  Info,
  Mail,
  MousePointerClick,
  ReceiptText,
  Route,
  Settings2,
  Slack,
  Target,
  Users,
  Zap,
} from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
} from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";
import BillingUpgradeModal, {
  type CurrentBillingState,
} from "./BillingUpgradeModal";

type BillingPageProps = {
  selectedProjectId?: string;
};

type ProjectRow = {
  id: string;
  projectId?: string;
  name?: string;
  projectName?: string;
  domainHost?: string;
  domain?: string;
  websiteUrl?: string;
  business_domain_link?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
};

type EventCategory = "pageview" | "outbound" | "custom" | "transaction";
type BillingTab = "subscription" | "invoices" | "payment";
type BillingCycle = "monthly" | "annually";
type PlanId = "starter" | "growth" | "agency" | "custom";

type DailyEventBucket = {
  dateKey: string;
  label: string;
  total: number;
  pageview: number;
  outbound: number;
  custom: number;
  transaction: number;
};

type EventStats = {
  loading: boolean;
  total: number;
  categoryCounts: Record<EventCategory, number>;
  bars: DailyEventBucket[];
  startLabel: string;
  endLabel: string;
};

type PlanFeature = {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
};

type Plan = {
  id: PlanId;
  name: string;
  eyebrow: string;
  description: string;
  monthlyPrice: number | null;
  annualMonthlyPrice: number | null;
  includedLeads: string;
  cta: string;
  featuresLabel: string;
  features: PlanFeature[];
};

type LeadTier = {
  label: string;
  value: number;
  planId: PlanId;
};

const BRAND_COLOR = "#4F3BF4";
const FREE_LEAD_LIMIT = 100;

const PAID_PLAN_LEAD_LIMITS: Record<string, number> = {
  starter: 1000,
  growth: 5000,
  agency: 25000,
};

const LEAD_TIERS: LeadTier[] = [
  { label: "500", value: 500, planId: "starter" },
  { label: "1k", value: 1000, planId: "starter" },
  { label: "2.5k", value: 2500, planId: "growth" },
  { label: "5k", value: 5000, planId: "growth" },
  { label: "10k", value: 10000, planId: "agency" },
  { label: "25k", value: 25000, planId: "agency" },
  { label: "50k+", value: 50000, planId: "custom" },
];

const PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    eyebrow: "For solo founders",
    description:
      "Start tracking targeted leads after your outreach sequence ends.",
    monthlyPrice: 49,
    annualMonthlyPrice: 39,
    includedLeads: "Up to 1,000 tracked leads/mo",
    cta: "Choose Starter",
    featuresLabel: "Included",
    features: [
      { icon: FileSpreadsheet, label: "CSV lead import" },
      { icon: MousePointerClick, label: "Unique tracked links" },
      { icon: Route, label: "Lead journey tracking" },
      { icon: Mail, label: "Email notifications" },
      { icon: Clock3, label: "30-day activity history" },
    ],
  },
  {
    id: "growth",
    name: "Growth",
    eyebrow: "For outbound teams",
    description: "Turn dead leads into live intent signals across campaigns.",
    monthlyPrice: 149,
    annualMonthlyPrice: 119,
    includedLeads: "Up to 5,000 tracked leads/mo",
    cta: "Upgrade to Growth",
    featuresLabel: "Everything in Starter, plus",
    features: [
      { icon: Target, label: "Multiple targeted campaigns" },
      { icon: Slack, label: "Slack notifications" },
      { icon: Bell, label: "Return-visit alerts" },
      { icon: BarChart3, label: "Campaign reporting" },
      { icon: Clock3, label: "1-year activity history" },
    ],
  },
  {
    id: "agency",
    name: "Agency",
    eyebrow: "For outreach agencies",
    description:
      "Show clients which leads visited, returned, and showed intent.",
    monthlyPrice: 399,
    annualMonthlyPrice: 319,
    includedLeads: "Up to 25,000 tracked leads/mo",
    cta: "Upgrade to Agency",
    featuresLabel: "Everything in Growth, plus",
    features: [
      { icon: Users, label: "Team members" },
      { icon: BarChart3, label: "Client-ready reporting" },
      { icon: Gauge, label: "Assigned lead alerts" },
      { icon: CheckCircle2, label: "CSV export workflows" },
      { icon: Zap, label: "Priority onboarding" },
    ],
  },
];

const CUSTOM_PLAN: Plan = {
  id: "custom",
  name: "Custom",
  eyebrow: "For high-volume teams",
  description: "For higher lead volume, onboarding, or client reporting.",
  monthlyPrice: null,
  annualMonthlyPrice: null,
  includedLeads: "50,000+ tracked leads/mo",
  cta: "Book demo",
  featuresLabel: "Custom includes",
  features: [
    { icon: Target, label: "Higher tracked lead volume" },
    { icon: Users, label: "Agency onboarding" },
    { icon: Slack, label: "Custom Slack alert setup" },
    { icon: BarChart3, label: "Client reporting workflows" },
    { icon: Zap, label: "Priority support" },
  ],
};

const ALL_PLANS = [...PLANS, CUSTOM_PLAN];

const EMPTY_EVENT_STATS: EventStats = {
  loading: true,
  total: 0,
  categoryCounts: {
    pageview: 0,
    outbound: 0,
    custom: 0,
    transaction: 0,
  },
  bars: [],
  startLabel: "",
  endLabel: "",
};

const DEFAULT_BILLING_STATE: CurrentBillingState = {
  loading: true,
  planKey: "",
  planName: "Loading",
  statusLabel: "Loading",
  status: "",
  billingCycle: "",
  monthlyUsd: null,
  yearlyMonthlyUsd: null,
  eventsUsed: 0,
  eventLimit: null,
  periodLine: "Loading your billing information.",
  projectLabel: "Current project",
  cancelAtPeriodEnd: false,
};

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function money(amount: number) {
  return `$${amount.toFixed(0)}`;
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  const str = String(value).trim();

  return str.length ? str : null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};

  return value as Record<string, unknown>;
}

function firstString(
  records: Array<Record<string, unknown>>,
  keys: string[],
): string | null {
  for (const record of records) {
    for (const key of keys) {
      const value = normalizeOptionalString(record[key]);

      if (value) return value;
    }
  }

  return null;
}

function firstNumber(
  records: Array<Record<string, unknown>>,
  keys: string[],
): number | null {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];

      if (typeof value === "number" && Number.isFinite(value)) {
        return value;
      }

      if (typeof value === "string" && value.trim()) {
        const parsed = Number(value);

        if (Number.isFinite(parsed)) return parsed;
      }
    }
  }

  return null;
}

function firstValue(
  records: Array<Record<string, unknown>>,
  keys: string[],
): unknown {
  for (const record of records) {
    for (const key of keys) {
      if (record[key] !== undefined && record[key] !== null) {
        return record[key];
      }
    }
  }

  return null;
}

function valueToDate(value: unknown): Date | null {
  if (!value) return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "string") {
    const parsed = new Date(value);

    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (typeof value === "number") {
    const parsed = new Date(value);

    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  if (typeof value === "object") {
    const maybeTimestamp = value as {
      seconds?: number;
      toDate?: () => Date;
    };

    if (typeof maybeTimestamp.toDate === "function") {
      const parsed = maybeTimestamp.toDate();

      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    if (typeof maybeTimestamp.seconds === "number") {
      const parsed = new Date(maybeTimestamp.seconds * 1000);

      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }
  }

  return null;
}

function formatDate(value: unknown): string | null {
  const date = valueToDate(value);

  if (!date) return null;

  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatShortDate(date: Date) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "2-digit",
  }).format(date);
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US").format(value);
}

function routeParamToString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0]?.trim() ?? "";

  return value?.trim() ?? "";
}

function getStoredProjectId() {
  if (typeof window === "undefined") return "";

  return (
    window.localStorage.getItem("bantico:selectedProjectId")?.trim() ||
    window.localStorage.getItem("selectedProjectId")?.trim() ||
    window.localStorage.getItem("projectId")?.trim() ||
    ""
  );
}

function resolveProjectId(params: {
  selectedProjectId?: string;
  searchParams: ReturnType<typeof useSearchParams>;
  routeParams: Record<string, string | string[] | undefined>;
}) {
  const { selectedProjectId, searchParams, routeParams } = params;

  return (
    selectedProjectId?.trim() ||
    searchParams.get("projectId")?.trim() ||
    searchParams.get("project")?.trim() ||
    searchParams.get("pid")?.trim() ||
    routeParamToString(routeParams.projectId) ||
    routeParamToString(routeParams.project) ||
    routeParamToString(routeParams.pid) ||
    routeParamToString(routeParams.id) ||
    getStoredProjectId() ||
    ""
  );
}

function getProjectCanonicalId(project: ProjectRow) {
  return project.projectId || project.id;
}

function isActiveProject(project: ProjectRow) {
  const status = (project.status || "").toLowerCase();

  return (
    project.active !== false &&
    project.archived !== true &&
    project.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function storeSelectedProject(project: ProjectRow) {
  if (typeof window === "undefined") return;

  const projectId = getProjectCanonicalId(project);
  const projectName = project.projectName || project.name || "";
  const projectDomain =
    project.domainHost ||
    project.domain ||
    project.websiteUrl ||
    project.business_domain_link ||
    "";

  window.localStorage.setItem("bantico:selectedProjectId", projectId);
  window.localStorage.setItem("selectedProjectId", projectId);
  window.localStorage.setItem("projectId", projectId);

  if (projectName) {
    window.localStorage.setItem("bantico:selectedProjectName", projectName);
  }

  if (projectDomain) {
    window.localStorage.setItem("bantico:selectedProjectDomain", projectDomain);
  }
}

function projectIdToDisplayName(projectId: string) {
  return projectId
    .trim()
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function startOfLocalDay(date: Date) {
  const next = new Date(date);

  next.setHours(0, 0, 0, 0);

  return next;
}

function addDays(date: Date, amount: number) {
  const next = new Date(date);

  next.setDate(next.getDate() + amount);

  return next;
}

function dateKey(date: Date) {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function classifyEventCategory(event: Record<string, unknown>): EventCategory {
  const eventName = (
    firstString(
      [event, asRecord(event.metadata), asRecord(event.properties)],
      [
        "eventName",
        "event",
        "type",
        "name",
        "eventType",
        "customEventName",
        "category",
      ],
    ) || ""
  ).toLowerCase();

  if (
    eventName.includes("payment") ||
    eventName.includes("subscription") ||
    eventName.includes("checkout_completed") ||
    eventName.includes("transaction") ||
    eventName.includes("invoice") ||
    eventName.includes("refund")
  ) {
    return "transaction";
  }

  if (
    eventName.includes("outbound") ||
    eventName.includes("external_link") ||
    eventName.includes("link_click") ||
    eventName.includes("button_click") ||
    eventName.includes("click")
  ) {
    return "outbound";
  }

  if (
    eventName.includes("custom") ||
    eventName.includes("signup") ||
    eventName.includes("pricing") ||
    eventName.includes("checkout_started")
  ) {
    return "custom";
  }

  if (
    eventName.includes("page_view") ||
    eventName.includes("pageview") ||
    eventName.includes("page-view") ||
    eventName.includes("visit")
  ) {
    return "pageview";
  }

  return "custom";
}

function getEventDate(event: Record<string, unknown>, fallback: Date) {
  const value = firstValue(
    [event, asRecord(event.metadata), asRecord(event.properties)],
    [
      "createdAt",
      "timestamp",
      "eventTimestamp",
      "ingestedAt",
      "receivedAt",
      "serverTimestamp",
      "time",
      "ts",
    ],
  );

  return valueToDate(value) || fallback;
}

function buildEventStats(events: Array<Record<string, unknown>>): EventStats {
  const today = startOfLocalDay(new Date());
  const start = addDays(today, -14);

  const bars = Array.from({ length: 15 }, (_, index) => {
    const date = addDays(start, index);

    return {
      dateKey: dateKey(date),
      label: formatShortDate(date),
      total: 0,
      pageview: 0,
      outbound: 0,
      custom: 0,
      transaction: 0,
    } satisfies DailyEventBucket;
  });

  const barMap = new Map(bars.map((bar) => [bar.dateKey, bar]));

  const categoryCounts: Record<EventCategory, number> = {
    pageview: 0,
    outbound: 0,
    custom: 0,
    transaction: 0,
  };

  events.forEach((event) => {
    const category = classifyEventCategory(event);
    const eventDate = startOfLocalDay(getEventDate(event, today));
    const key = dateKey(eventDate);

    categoryCounts[category] += 1;

    const bucket = barMap.get(key);

    if (bucket) {
      bucket[category] += 1;
      bucket.total += 1;
    }
  });

  return {
    loading: false,
    total: events.length,
    categoryCounts,
    bars,
    startLabel: formatShortDate(start),
    endLabel: formatShortDate(today),
  };
}

function getStatusLabel(status: string, hasPlan: boolean) {
  const normalized = status.toLowerCase();

  if (!hasPlan) return "Free trial";
  if (normalized === "active") return "Active";
  if (normalized === "trialing") return "Trial";
  if (normalized === "past_due") return "Past due";
  if (normalized === "canceled" || normalized === "cancelled")
    return "Canceled";
  if (normalized === "incomplete") return "Incomplete";

  return status ? status.replace(/_/g, " ") : "Unknown";
}

function buildPeriodLine(params: {
  status: string;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: unknown;
  trialEndsAt: unknown;
}) {
  const { status, cancelAtPeriodEnd, currentPeriodEnd, trialEndsAt } = params;
  const normalized = status.toLowerCase();
  const periodEndLabel = formatDate(currentPeriodEnd);
  const trialEndLabel = formatDate(trialEndsAt);

  if (cancelAtPeriodEnd && periodEndLabel) {
    return `Your plan cancels on ${periodEndLabel}`;
  }

  if (normalized === "active" && periodEndLabel) {
    return `Your current billing period ends on ${periodEndLabel}`;
  }

  if (normalized === "trialing" && trialEndLabel) {
    return `Your free trial ends on ${trialEndLabel}`;
  }

  if (normalized === "trialing" && periodEndLabel) {
    return `Your free trial ends on ${periodEndLabel}`;
  }

  if (normalized === "active") {
    return "Your subscription is active.";
  }

  if (status) {
    return `Your plan status is ${getStatusLabel(status, true)}.`;
  }

  return "No active subscription found.";
}

function normalizeBillingString(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function isFreeOrTrialPlanName(value: string) {
  const clean = normalizeBillingString(value);

  return clean.includes("free") || clean.includes("trial");
}

function resolveKnownPaidPlan(planKey: string, planName: string): Plan | null {
  const combined = `${planKey} ${planName}`.toLowerCase();

  return (
    PLANS.find((plan) => combined.includes(plan.id)) ||
    PLANS.find((plan) => combined.includes(plan.name.toLowerCase())) ||
    null
  );
}

function readLeadUsageFromRecords(records: Array<Record<string, unknown>>) {
  return (
    firstNumber(records, [
      "leadsTracked",
      "trackedLeads",
      "trackedLeadsThisPeriod",
      "monthlyLeadsUsed",
      "leadsUsed",
      "leadCount",
      "leadsCount",
      "targetsCount",
      "targetedLeads",
      "peopleCount",
      "contactsCount",
      "recipientsCount",
      "importedLeadsCount",
      "uploadedLeadsCount",
      "csvLeadsCount",
      "csvImportedLeads",
      "eventsUsed",
      "monthlyEventsUsed",
      "trackedEventsThisPeriod",
      "trackedVisitorsUsed",
      "usedEvents",
      "currentUsage",
      "events",
      "pageviews",
      "visitors",
    ]) ?? 0
  );
}

function readLeadLimitFromRecords(records: Array<Record<string, unknown>>) {
  return firstNumber(records, [
    "monthlyLeadLimit",
    "monthlyLeads",
    "leadLimit",
    "trackedLeadLimit",
    "trackedLeadsLimit",
    "monthlyTrackedLeadLimit",
    "monthlyTrackingLimit",
    "trackedVisitorLimitPerMonth",
    "monthlyEvents",
    "monthlyEventLimit",
    "eventLimit",
    "monthlyCreditsPerMonth",
    "monthlyCredits",
  ]);
}

function makeLeadUsageStats(total: number): EventStats {
  return {
    ...EMPTY_EVENT_STATS,
    loading: false,
    total: Math.max(0, Math.floor(Number(total || 0))),
  };
}

function readCampaignLeadUsage(data: Record<string, unknown>) {
  return readLeadUsageFromRecords([data]);
}

function buildBillingState(params: {
  businessData: Record<string, unknown>;
  projectData: Record<string, unknown>;
  selectedProjectId: string;
}): CurrentBillingState {
  const { businessData, projectData, selectedProjectId } = params;

  const businessBilling = asRecord(businessData.billing);
  const projectBilling = asRecord(projectData.billing);

  const businessPlan = asRecord(
    businessBilling.plan ||
      businessBilling.subscriptionPlan ||
      businessData.billingPlan ||
      businessData.subscriptionPlan,
  );

  const projectPlan = asRecord(
    projectBilling.plan ||
      projectBilling.subscriptionPlan ||
      projectData.billingPlan ||
      projectData.subscriptionPlan,
  );

  const businessUsage = asRecord(businessBilling.usage || businessData.usage);
  const projectUsage = asRecord(projectBilling.usage || projectData.usage);

  // Only billing-specific records belong here.
  // Do not include raw projectData/businessData because projectData.name can be
  // a product/project name like "NutirtionSignals", not a subscribed plan.
  const planRecords = [
    projectPlan,
    businessPlan,
    projectBilling,
    businessBilling,
  ];

  const billingRecords = [
    projectBilling,
    businessBilling,
    projectPlan,
    businessPlan,
  ];

  const usageRecords = [
    projectUsage,
    projectBilling,
    businessUsage,
    businessBilling,
    projectData,
    businessData,
  ];

  const rawPlanKey =
    firstString(planRecords, ["planKey", "key", "id", "tier"]) || "";

  const rawPlanName =
    firstString(planRecords, ["name", "planName", "productName"]) || "";

  const paidPlan = resolveKnownPaidPlan(rawPlanKey, rawPlanName);

  const rawStatus =
    firstString(billingRecords, ["state", "status", "subscriptionStatus"]) ||
    "";

  const normalizedStatus = normalizeBillingString(rawStatus);

  const stripeSubscriptionId = firstString(billingRecords, [
    "stripeSubscriptionId",
    "subscriptionId",
  ]);

  // A Stripe price id alone is not enough; it can exist before checkout.
  // Only an actual subscription id should unlock the paid billing state.
  const hasStripeSubscription = Boolean(stripeSubscriptionId);

  const hasPaidPlanName = Boolean(
    paidPlan &&
    !isFreeOrTrialPlanName(rawPlanKey) &&
    !isFreeOrTrialPlanName(rawPlanName),
  );

  const hasActivePaidSubscription = Boolean(
    hasStripeSubscription &&
    (hasPaidPlanName ||
      Boolean(rawPlanKey) ||
      Boolean(rawPlanName) ||
      hasStripeSubscription) &&
    !isFreeOrTrialPlanName(rawPlanKey) &&
    !isFreeOrTrialPlanName(rawPlanName) &&
    (!normalizedStatus ||
      normalizedStatus === "active" ||
      normalizedStatus === "trialing"),
  );

  const projectLabel =
    firstString([projectData], ["projectName", "name"]) ||
    (selectedProjectId
      ? projectIdToDisplayName(selectedProjectId)
      : "No project selected");

  const eventsUsed = readLeadUsageFromRecords(usageRecords);

  if (!hasActivePaidSubscription) {
    return {
      loading: false,
      planKey: "free",
      planName: "Free trial",
      statusLabel: "Free trial",
      status: "free",
      billingCycle: "",
      monthlyUsd: 0,
      yearlyMonthlyUsd: null,
      eventsUsed,
      eventLimit: FREE_LEAD_LIMIT,
      periodLine: `You are on the free lead plan. Track up to ${FREE_LEAD_LIMIT} leads before upgrading.`,
      projectLabel,
      cancelAtPeriodEnd: false,
    };
  }

  const planKey = paidPlan?.id || rawPlanKey;
  const planName = paidPlan?.name || rawPlanName || rawPlanKey || "Paid plan";
  const status = rawStatus || "active";
  const statusLabel = getStatusLabel(status, true);

  const billingCycleValue =
    firstString(planRecords, ["billingCycle", "cycle"]) || "";

  const monthlyUsd =
    firstNumber(planRecords, [
      "monthlyUsd",
      "monthlyPrice",
      "priceMonthly",
      "price",
    ]) ??
    paidPlan?.monthlyPrice ??
    null;

  const yearlyMonthlyUsd =
    firstNumber(planRecords, [
      "yearlyMonthlyUsd",
      "yearlyMonthlyPrice",
      "annualMonthlyUsd",
    ]) ??
    paidPlan?.annualMonthlyPrice ??
    null;

  const eventLimit =
    readLeadLimitFromRecords(planRecords) ??
    (paidPlan ? (PAID_PLAN_LEAD_LIMITS[paidPlan.id] ?? null) : null);

  const cancelAtPeriodEnd = Boolean(
    firstValue(billingRecords, ["cancelAtPeriodEnd"]),
  );

  const currentPeriodEnd = firstValue(billingRecords, [
    "currentPeriodEnd",
    "periodEnd",
    "endsAt",
  ]);

  const trialEndsAt = firstValue(billingRecords, [
    "trialEndsAt",
    "trialEnd",
    "trialEndsOn",
  ]);

  return {
    loading: false,
    planKey,
    planName,
    statusLabel,
    status,
    billingCycle: billingCycleValue,
    monthlyUsd,
    yearlyMonthlyUsd,
    eventsUsed,
    eventLimit,
    periodLine: buildPeriodLine({
      status,
      cancelAtPeriodEnd,
      currentPeriodEnd,
      trialEndsAt,
    }),
    projectLabel,
    cancelAtPeriodEnd,
  };
}

function getDisplayedMonthlyPrice(plan: Plan, billingCycle: BillingCycle) {
  return billingCycle === "annually"
    ? plan.annualMonthlyPrice
    : plan.monthlyPrice;
}

function getBillingDetail(plan: Plan, billingCycle: BillingCycle) {
  const price = getDisplayedMonthlyPrice(plan, billingCycle);

  if (price === null) return "Built around your workflow";

  if (billingCycle === "annually") {
    return `${money(price * 12)} billed yearly`;
  }

  return "Billed monthly";
}

function getPlanByName(planName: string) {
  const clean = planName.toLowerCase();

  return (
    ALL_PLANS.find((plan) => clean.includes(plan.id)) ||
    ALL_PLANS.find((plan) => clean.includes(plan.name.toLowerCase())) ||
    PLANS[0]
  );
}

function Pill({ children }: { children: React.ReactNode }) {
  return (
    <span className="inline-flex h-[22px] w-fit items-center rounded-full bg-[#E5D8FC] px-2 text-[12px] font-medium leading-none text-[#222]">
      {children}
    </span>
  );
}

function SoftButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#f5f5f5] px-3.5 text-[13px] font-medium text-[#191919] transition hover:bg-[#eeeeee] active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function PrimaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-9 items-center justify-center gap-1.5 rounded-full bg-[#181925] px-4 text-[13px] font-medium text-white transition hover:bg-black active:scale-[0.99] disabled:pointer-events-none disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function BillingTabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative flex h-10 items-center pb-0.5 text-[14px] font-medium transition-colors",
        active ? "text-[#191919]" : "text-[#77736c] hover:text-[#191919]",
      ].join(" ")}
    >
      {children}

      <span
        className={[
          "absolute bottom-0 left-0 right-0 h-0.5 rounded-full transition-colors",
          active ? "bg-[#191919]" : "bg-transparent",
        ].join(" ")}
      />
    </button>
  );
}

function UpgradePlanCard({
  plan,
  billingCycle,
  recommended,
  selectedLeadLabel,
  onChoose,
}: {
  plan: Plan;
  billingCycle: BillingCycle;
  recommended: boolean;
  selectedLeadLabel: string;
  onChoose: () => void;
}) {
  const price = getDisplayedMonthlyPrice(plan, billingCycle);
  const billingDetail = getBillingDetail(plan, billingCycle);

  return (
    <div
      className={[
        "relative flex min-h-[300px] flex-col rounded-[18px] border bg-white p-4 transition",
        recommended
          ? "border-[#4F3BF4] border-2"
          : "border-[#ebe8e1] hover:border-[#d8d4cc]",
      ].join(" ")}
    >
      {recommended ? (
        <div className="absolute right-3 top-3 rounded-full bg-[#4F3BF4] px-2.5 py-1 text-[11px] font-semibold text-white">
          Recommended for {selectedLeadLabel}
        </div>
      ) : null}

      <div className="pr-28">
        <p className="text-[13px] font-medium text-[#77736c]">{plan.eyebrow}</p>

        <h3 className="mt-1 text-[22px] font-semibold tracking-[-0.04em] text-[#191919]">
          {plan.name}
        </h3>
      </div>

      <p className="mt-3 min-h-[42px] text-[13px] leading-5 text-[#6f6b66]">
        {plan.description}
      </p>

      <div className="mt-4">
        {price === null ? (
          <>
            <p className="text-[22px] font-semibold tracking-[-0.04em] text-[#191919]">
              Talk to us
            </p>
            <p className="mt-1 text-[12px] text-[#77736c]">{billingDetail}</p>
          </>
        ) : (
          <>
            <p className="flex items-baseline gap-1 text-[#191919]">
              <span className="text-[13px] text-[#77736c]">From</span>
              <span className="text-[24px] font-semibold tracking-[-0.04em]">
                {money(price)}
              </span>
              <span className="text-[13px] text-[#77736c]">/mo</span>
            </p>

            <p className="mt-1 text-[12px] text-[#77736c]">{billingDetail}</p>
          </>
        )}

        <p className="mt-2 text-[12px] font-medium text-[#4F3BF4]">
          {plan.includedLeads}
        </p>
      </div>

      <ul className="mt-4 grid gap-2.5">
        {plan.features.slice(0, 4).map((feature) => {
          const Icon = feature.icon;

          return (
            <li
              key={feature.label}
              className="flex items-center gap-2 text-[13px] text-[#6f6b66]"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#f5f5f5]">
                <Icon className="h-3 w-3 text-[#77736c]" />
              </span>

              <span>{feature.label}</span>
            </li>
          );
        })}
      </ul>

      <div className="mt-auto pt-5">
        <PrimaryButton onClick={onChoose}>
          {plan.cta}
          <ArrowUpRight className="h-3.5 w-3.5" />
        </PrimaryButton>
      </div>
    </div>
  );
}

function LeadVolumeUpgradeSlider({
  onChoosePlan,
}: {
  onChoosePlan: () => void;
}) {
  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [leadIdx, setLeadIdx] = useState(3);
  const [dragP, setDragP] = useState<number | null>(null);
  const [railWidth, setRailWidth] = useState(0);

  const railRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastPRef = useRef(0);
  const lockedStepRef = useRef<number | null>(null);

  const isDragging = dragP !== null;
  const safeLeadIdx = useMemo(
    () => clamp(leadIdx, 0, LEAD_TIERS.length - 1),
    [leadIdx],
  );

  const snappedProgress01 = useMemo(() => {
    if (LEAD_TIERS.length <= 1) return 0;

    return safeLeadIdx / (LEAD_TIERS.length - 1);
  }, [safeLeadIdx]);

  const previewIdx = useMemo(() => {
    if (dragP == null) return safeLeadIdx;

    const next = Math.round(dragP * (LEAD_TIERS.length - 1));

    return clamp(next, 0, LEAD_TIERS.length - 1);
  }, [dragP, safeLeadIdx]);

  const visualP = dragP ?? snappedProgress01;
  const displayLeadIdx = dragP == null ? safeLeadIdx : previewIdx;
  const selectedTier = LEAD_TIERS[displayLeadIdx];
  const selectedLeadLabel = selectedTier.label;

  const recommendedPlan =
    ALL_PLANS.find((plan) => plan.id === selectedTier.planId) ?? PLANS[0];

  const KNOB = 40;
  const GAP = 8;
  const DOT = 8;
  const MAGNET_PX = 18;
  const RELEASE_PX = 26;

  const railW = Math.max(railWidth || 240, KNOB * 2 + GAP * 2);
  const START_X = KNOB + GAP;
  const END_X = Math.max(START_X, railW - KNOB);
  const TRAVEL = Math.max(1, END_X - START_X);

  useEffect(() => {
    const el = railRef.current;

    if (!el) return;

    const update = () => {
      setRailWidth(el.getBoundingClientRect().width);
    };

    update();

    let ro: ResizeObserver | null = null;

    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => update());
      ro.observe(el);
    }

    window.addEventListener("resize", update);

    return () => {
      if (ro) ro.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  function knobLeftForP(p: number) {
    return START_X + p * TRAVEL;
  }

  function knobLeftForIndex(i: number) {
    if (LEAD_TIERS.length <= 1) return START_X;

    const p = i / (LEAD_TIERS.length - 1);

    return START_X + p * TRAVEL;
  }

  function pFromClientX(clientX: number) {
    const el = railRef.current;

    if (!el) return 0;

    const r = el.getBoundingClientRect();
    const x = clamp(clientX - r.left, 0, railW);

    return clamp((x - START_X) / TRAVEL, 0, 1);
  }

  const knobLeft = useMemo(() => {
    return START_X + visualP * TRAVEL;
  }, [visualP, START_X, TRAVEL]);

  const fillWidth = useMemo(() => {
    return clamp(knobLeft - GAP, KNOB, railW);
  }, [knobLeft, railW]);

  function updateFromClientX(clientX: number) {
    if (LEAD_TIERS.length <= 1) return;

    const rawP = pFromClientX(clientX);
    const nearestIndex = Math.round(rawP * (LEAD_TIERS.length - 1));
    const stepP = nearestIndex / (LEAD_TIERS.length - 1);

    const rawKnobLeft = knobLeftForP(rawP);
    const stepKnobLeft = knobLeftForP(stepP);
    const dist = Math.abs(rawKnobLeft - stepKnobLeft);

    let nextP = rawP;

    if (lockedStepRef.current != null) {
      const lockedP = lockedStepRef.current / (LEAD_TIERS.length - 1);
      const lockedLeft = knobLeftForP(lockedP);
      const lockedDist = Math.abs(rawKnobLeft - lockedLeft);

      if (lockedDist <= RELEASE_PX) {
        nextP = lockedP;
      } else {
        lockedStepRef.current = null;
        nextP = rawP;
      }
    }

    if (lockedStepRef.current == null && dist <= MAGNET_PX) {
      lockedStepRef.current = nearestIndex;
      nextP = stepP;
    }

    lastPRef.current = nextP;
    setDragP(nextP);
  }

  function snapToNearestCommit() {
    if (LEAD_TIERS.length <= 1) return;

    const p = lastPRef.current;
    const next = Math.round(p * (LEAD_TIERS.length - 1));

    setLeadIdx(clamp(next, 0, LEAD_TIERS.length - 1));
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    lockedStepRef.current = null;

    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;

    updateFromClientX(e.clientX);
  }

  function onPointerUp() {
    if (!draggingRef.current) return;

    draggingRef.current = false;
    snapToNearestCommit();
    lockedStepRef.current = null;
    setDragP(null);
  }

  return (
    <section
      id="upgrade"
      className="overflow-hidden rounded-[18px] border border-[#e8e5df] bg-white"
    >
      <div className="border-b border-[#eeeae4] bg-[#fafafa] px-4 py-3 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#191919]">
              Upgrade by lead volume
            </p>

            <p className="mt-0.5 text-[13px] leading-5 text-[#77736c]">
              Slide your monthly lead volume. Bantico recommends the plan that
              fits your campaigns.
            </p>
          </div>

          <div
            className="inline-flex w-fit items-center gap-1 rounded-full bg-[#f5f5f5] p-1"
            role="radiogroup"
            aria-label="Billing frequency"
          >
            <button
              type="button"
              role="radio"
              aria-checked={billingCycle === "monthly"}
              onClick={() => setBillingCycle("monthly")}
              className={[
                "h-8 rounded-full px-3 text-[13px] font-medium transition",
                billingCycle === "monthly"
                  ? "bg-white text-[#191919] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[#77736c] hover:text-[#191919]",
              ].join(" ")}
            >
              Monthly
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={billingCycle === "annually"}
              onClick={() => setBillingCycle("annually")}
              className={[
                "h-8 rounded-full px-3 text-[13px] font-medium transition",
                billingCycle === "annually"
                  ? "bg-white text-[#191919] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[#77736c] hover:text-[#191919]",
              ].join(" ")}
            >
              Annual
            </button>
          </div>
        </div>
      </div>

      <div className="bg-[#f5f5f5] px-4 py-5 sm:px-5 sm:py-6">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-[#77736c]">
              Monthly tracked leads
            </p>

            <h2 className="mt-3 max-w-[560px] text-[32px] font-semibold leading-[0.98] tracking-[-0.06em] text-[#191919] sm:text-[42px]">
              Pick the volume you expect to track.
            </h2>
          </div>

          <div className="shrink-0 lg:text-right">
            <p className="text-[56px] font-semibold leading-none tracking-[-0.07em] text-[#4F3BF4] sm:text-[68px]">
              {selectedLeadLabel}
            </p>

            <p className="mt-1 text-[14px] text-[#6f6b66]">
              Recommended:{" "}
              <span className="font-semibold text-[#191919]">
                {recommendedPlan.name}
              </span>
            </p>
          </div>
        </div>

        <div className="mt-8">
          <div
            ref={railRef}
            className="relative h-10 w-full cursor-pointer select-none active:cursor-grabbing"
            style={{ touchAction: "none" }}
            role="slider"
            aria-label="Monthly tracked leads"
            aria-valuemin={0}
            aria-valuemax={LEAD_TIERS.length - 1}
            aria-valuenow={safeLeadIdx}
            aria-valuetext={`${selectedLeadLabel} leads, ${recommendedPlan.name} plan`}
            tabIndex={0}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={onPointerUp}
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                setLeadIdx((value) =>
                  clamp(value - 1, 0, LEAD_TIERS.length - 1),
                );
              }

              if (e.key === "ArrowRight") {
                setLeadIdx((value) =>
                  clamp(value + 1, 0, LEAD_TIERS.length - 1),
                );
              }
            }}
          >
            <div className="absolute left-0 top-0 h-10 w-full rounded-full bg-white" />

            <div
              className={[
                "absolute left-0 top-0 h-10 rounded-full bg-gradient-to-r from-[#C9C2FF] via-[#7B67FF] to-[#4F3BF4]",
                isDragging ? "" : "transition-[width] duration-150 ease-out",
              ].join(" ")}
              style={{ width: fillWidth }}
            />

            <div
              className={[
                "pointer-events-none absolute top-0 h-10 w-10 rounded-full bg-white",
                "ring-1 ring-black/[0.06]",
                "shadow-[0_10px_30px_rgba(17,24,39,0.10),0_2px_8px_rgba(17,24,39,0.06)]",
                "will-change-transform",
                isDragging ? "" : "transition-transform duration-150 ease-out",
              ].join(" ")}
              style={{ transform: `translateX(${knobLeft}px)` }}
              aria-hidden
            />

            {LEAD_TIERS.map((tier, index) => {
              const dotCenter = knobLeftForIndex(index) + KNOB / 2;
              const dotLeft = dotCenter - DOT / 2;
              const active = index <= displayLeadIdx;

              return (
                <button
                  key={tier.label}
                  type="button"
                  className={[
                    "absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full transition",
                    active ? "bg-white" : "bg-[#d7d7dc] hover:bg-[#bebec6]",
                  ].join(" ")}
                  style={{ left: dotLeft }}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setDragP(null);
                    setLeadIdx(index);
                  }}
                  aria-label={`Select ${tier.label} leads`}
                  title={tier.label}
                />
              );
            })}
          </div>

          <div className="mt-4 flex justify-between text-[12px] font-medium text-[#77736c]">
            {LEAD_TIERS.map((tier) => (
              <span key={tier.label}>{tier.label}</span>
            ))}
          </div>
        </div>
      </div>

      <div className="grid gap-4 border-t border-[#eeeae4] bg-white p-4 sm:p-5 xl:grid-cols-4">
        {ALL_PLANS.map((plan) => (
          <UpgradePlanCard
            key={plan.id}
            plan={plan}
            billingCycle={billingCycle}
            recommended={recommendedPlan.id === plan.id}
            selectedLeadLabel={selectedLeadLabel}
            onChoose={onChoosePlan}
          />
        ))}
      </div>
    </section>
  );
}
function SubscriptionView({
  displayedBilling,
  progress,
  eventLimitLabel,
  onOpenPlanModal,
}: {
  displayedBilling: CurrentBillingState;
  progress: number;
  eventLimitLabel: string;
  onOpenPlanModal: () => void;
}) {
  const currentPlan = getPlanByName(displayedBilling.planName);
  const billingStatus = displayedBilling.statusLabel || "Active";
  const amount =
    displayedBilling.statusLabel.toLowerCase().includes("trial") ||
    displayedBilling.planName.toLowerCase().includes("free")
      ? 0
      : (displayedBilling.monthlyUsd ?? currentPlan.monthlyPrice ?? 0);

  return (
    <div className="space-y-8 py-8">
      <section className="flex flex-col justify-between gap-6 lg:flex-row lg:items-start">
        <div>
          <p className="text-[28px] font-semibold tracking-[-0.045em] text-[#191919]">
            {displayedBilling.loading
              ? "Loading"
              : displayedBilling.statusLabel.toLowerCase().includes("trial")
                ? "Free Trial"
                : displayedBilling.planName}
          </p>

          <p className="mt-1 text-[14px] text-[#6f6b66]">
            {displayedBilling.periodLine}
          </p>
        </div>

        <div className="lg:text-right">
          <p className="text-[28px] font-semibold tracking-[-0.045em] text-[#191919]">
            ${amount.toFixed(2)}
          </p>

          <p className="mt-1 text-[13px] text-[#77736c]">
            Estimated current charge
          </p>
        </div>
      </section>

      <section className="overflow-hidden rounded-[18px]  bg-white shadow-sm">
        <div className="px-4 py-4 sm:px-5">
          <div className="flex flex-col gap-4 border-b border-dashed border-[#ddd8ce] pb-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[16px] font-semibold tracking-[-0.025em] text-[#191919]">
                Plan
              </p>

              <SoftButton onClick={onOpenPlanModal}>
                <BookOpen className="h-3.5 w-3.5" />
                See included features
              </SoftButton>
            </div>

            <Pill>{billingStatus}</Pill>
          </div>

          <div className="py-4">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-[15px] font-semibold text-[#191919]">
                    {displayedBilling.planName}
                  </p>

                  <Pill>
                    {displayedBilling.eventLimit
                      ? `Up to ${formatNumber(displayedBilling.eventLimit)} tracked leads/mo`
                      : currentPlan.includedLeads}
                  </Pill>
                </div>

                <p className="mt-1 text-[13px] text-[#77736c]">
                  {currentPlan.description}
                </p>
              </div>
            </div>
          </div>

          <div className="border-t border-dashed border-[#ddd8ce] pt-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-2 text-[13px] text-[#77736c]">
                <Info className="h-4 w-4" />
                <span>
                  Plan and seat changes may take a moment to appear here.
                </span>
              </div>

              <div className="text-[13px] text-[#77736c]">
                {formatNumber(displayedBilling.eventsUsed)} / {eventLimitLabel}{" "}
                tracked leads
              </div>
            </div>

            <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#f1f0ed]">
              <div
                className="h-full rounded-full transition-all duration-300"
                style={{
                  width: `${progress}%`,
                  backgroundColor: BRAND_COLOR,
                }}
              />
            </div>
          </div>
        </div>

        <LeadVolumeUpgradeSlider onChoosePlan={onOpenPlanModal} />
      </section>
    </div>
  );
}

function InvoicesView() {
  return (
    <div className="py-8">
      <section className="overflow-hidden rounded-[18px] shadow-sm bg-white">
        <div className="border-b border-[#eeeae4] bg-[#fafafa] px-5 py-3">
          <p className="text-[14px] font-semibold tracking-[-0.02em] text-[#191919]">
            Invoices
          </p>
        </div>

        <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
          <ReceiptText className="h-8 w-8 text-[#b3aea6]" />

          <p className="mt-4 text-[15px] font-semibold text-[#191919]">
            No invoices yet
          </p>

          <p className="mt-1 max-w-sm text-[13px] leading-5 text-[#77736c]">
            Your invoices will appear here after your first paid billing period.
          </p>
        </div>
      </section>
    </div>
  );
}

function PaymentDetailsView({
  onOpenPlanModal,
}: {
  onOpenPlanModal: () => void;
}) {
  return (
    <div className="py-8">
      <section className="rounded-[18px] shadow-sm bg-white px-5 py-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#77736c]" />

              <p className="text-[15px] font-semibold tracking-[-0.02em] text-[#191919]">
                Payment details
              </p>
            </div>

            <p className="mt-1 max-w-lg text-[13px] leading-5 text-[#77736c]">
              Manage your payment method, billing address, and subscription
              details.
            </p>
          </div>

          <SoftButton onClick={onOpenPlanModal}>
            <Settings2 className="h-3.5 w-3.5" />
            Manage billing
          </SoftButton>
        </div>
      </section>
    </div>
  );
}

export default function BillingPage({ selectedProjectId }: BillingPageProps) {
  const searchParams = useSearchParams();
  const routeParams =
    useParams<Record<string, string | string[] | undefined>>();

  const preferredProjectId = useMemo(
    () => resolveProjectId({ selectedProjectId, searchParams, routeParams }),
    [selectedProjectId, searchParams, routeParams],
  );

  const activeTab = useMemo<BillingTab>(() => {
    const tab = normalizeOptionalString(
      searchParams.get("billingTab"),
    )?.toLowerCase();

    if (tab === "invoices") return "invoices";
    if (tab === "payment") return "payment";

    return "subscription";
  }, [searchParams]);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [resolvedProjectId, setResolvedProjectId] = useState("");
  const [currentBilling, setCurrentBilling] = useState<CurrentBillingState>(
    DEFAULT_BILLING_STATE,
  );
  const [eventStats, setEventStats] = useState<EventStats>(EMPTY_EVENT_STATS);
  const [upgradeOpen, setUpgradeOpen] = useState(false);

  const displayedEventsUsed = useMemo(() => {
    if (eventStats.loading) return currentBilling.eventsUsed;

    return Math.max(currentBilling.eventsUsed, eventStats.total);
  }, [currentBilling.eventsUsed, eventStats.loading, eventStats.total]);

  const displayedBilling = useMemo<CurrentBillingState>(() => {
    return {
      ...currentBilling,
      eventsUsed: displayedEventsUsed,
    };
  }, [currentBilling, displayedEventsUsed]);

  const eventLimitLabel =
    displayedBilling.eventLimit === null
      ? "Unlimited"
      : formatNumber(displayedBilling.eventLimit);

  const progress = useMemo(() => {
    if (!displayedBilling.eventLimit || displayedBilling.eventLimit <= 0) {
      return 0;
    }

    return Math.min(
      100,
      Math.max(
        0,
        (displayedBilling.eventsUsed / displayedBilling.eventLimit) * 100,
      ),
    );
  }, [displayedBilling.eventLimit, displayedBilling.eventsUsed]);

  const actionButtonLabel =
    displayedBilling.status.toLowerCase() === "active"
      ? "Change plan"
      : "Upgrade early";

  function openPlanModal() {
    setUpgradeOpen(true);
  }

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
  }, []);

  useEffect(() => {
    if (!currentUser?.uid) {
      setResolvedProjectId("");
      return;
    }

    const projectsRef = collection(
      db,
      "businesses",
      currentUser.uid,
      "Projects",
    );

    return onSnapshot(
      projectsRef,
      (snapshot) => {
        const projects = snapshot.docs
          .map((projectDoc) => ({
            id: projectDoc.id,
            ...(projectDoc.data() as DocumentData),
          }))
          .filter(isActiveProject) as ProjectRow[];

        const storedProjectId = getStoredProjectId();
        const wantedProjectId = preferredProjectId || storedProjectId;

        const wantedProject = projects.find((project) => {
          const canonicalId = getProjectCanonicalId(project);

          return (
            canonicalId === wantedProjectId || project.id === wantedProjectId
          );
        });

        if (wantedProject) {
          const projectId = getProjectCanonicalId(wantedProject);

          storeSelectedProject(wantedProject);
          setResolvedProjectId(projectId);
          return;
        }

        if (projects.length === 1) {
          const onlyProject = projects[0];
          const projectId = getProjectCanonicalId(onlyProject);

          storeSelectedProject(onlyProject);
          setResolvedProjectId(projectId);
          return;
        }

        setResolvedProjectId("");
      },
      (error) => {
        console.error("Failed to resolve billing project:", error);
        setResolvedProjectId("");
      },
    );
  }, [currentUser?.uid, preferredProjectId]);

  useEffect(() => {
    let unsubscribeBusiness: (() => void) | undefined;
    let unsubscribeProject: (() => void) | undefined;

    if (!currentUser?.uid) {
      setCurrentBilling({
        ...DEFAULT_BILLING_STATE,
        loading: false,
        planKey: "",
        planName: "Free trial",
        statusLabel: "Free trial",
        periodLine: "Sign in to view your billing information.",
      });

      return;
    }

    setCurrentBilling((current) => ({
      ...current,
      loading: true,
      periodLine: "Loading your billing information.",
    }));

    let businessData: Record<string, unknown> | null = null;
    let projectData: Record<string, unknown> | null = resolvedProjectId
      ? null
      : {};

    function updateBillingState() {
      if (!businessData) return;
      if (resolvedProjectId && !projectData) return;

      setCurrentBilling(
        buildBillingState({
          businessData,
          projectData: projectData || {},
          selectedProjectId: resolvedProjectId,
        }),
      );
    }

    const businessRef = doc(db, "businesses", currentUser.uid);

    unsubscribeBusiness = onSnapshot(
      businessRef,
      (snapshot) => {
        businessData = snapshot.exists() ? snapshot.data() : {};
        updateBillingState();
      },
      (error) => {
        console.error("Failed to load business billing:", error);

        setCurrentBilling({
          ...DEFAULT_BILLING_STATE,
          loading: false,
          planKey: "",
          planName: "Unavailable",
          statusLabel: "Error",
          periodLine: "Could not load your billing information.",
        });
      },
    );

    if (resolvedProjectId) {
      const projectRef = doc(
        db,
        "businesses",
        currentUser.uid,
        "Projects",
        resolvedProjectId,
      );

      unsubscribeProject = onSnapshot(
        projectRef,
        (snapshot) => {
          projectData = snapshot.exists()
            ? {
                id: snapshot.id,
                ...snapshot.data(),
              }
            : {};

          updateBillingState();
        },
        (error) => {
          console.error("Failed to load project billing:", error);
          projectData = {};
          updateBillingState();
        },
      );
    }

    return () => {
      if (unsubscribeBusiness) unsubscribeBusiness();
      if (unsubscribeProject) unsubscribeProject();
    };
  }, [currentUser?.uid, resolvedProjectId]);

  useEffect(() => {
    if (!currentUser?.uid || !resolvedProjectId) {
      setEventStats({
        ...EMPTY_EVENT_STATS,
        loading: false,
      });

      return;
    }

    setEventStats(EMPTY_EVENT_STATS);

    let projectLeadCount = 0;
    let campaignLeadCount = 0;
    let projectLeadsLoaded = false;
    let campaignsLoaded = false;

    const emitLeadStats = () => {
      if (!projectLeadsLoaded || !campaignsLoaded) return;

      setEventStats(
        makeLeadUsageStats(Math.max(projectLeadCount, campaignLeadCount)),
      );
    };

    const projectLeadsRef = collection(
      db,
      "businesses",
      currentUser.uid,
      "Projects",
      resolvedProjectId,
      "Leads",
    );

    const campaignsRef = collection(
      db,
      "businesses",
      currentUser.uid,
      "Projects",
      resolvedProjectId,
      "Campaigns",
    );

    const unsubscribeProjectLeads = onSnapshot(
      projectLeadsRef,
      (snapshot) => {
        projectLeadCount = snapshot.size;
        projectLeadsLoaded = true;
        emitLeadStats();
      },
      (error) => {
        console.error("Failed to load billing project lead usage:", error);
        projectLeadCount = 0;
        projectLeadsLoaded = true;
        emitLeadStats();
      },
    );

    const unsubscribeCampaigns = onSnapshot(
      campaignsRef,
      (snapshot) => {
        campaignLeadCount = snapshot.docs.reduce((total, campaignDoc) => {
          return total + readCampaignLeadUsage(campaignDoc.data());
        }, 0);

        campaignsLoaded = true;
        emitLeadStats();
      },
      (error) => {
        console.error("Failed to load billing campaign lead usage:", error);
        campaignLeadCount = 0;
        campaignsLoaded = true;
        emitLeadStats();
      },
    );

    return () => {
      unsubscribeProjectLeads();
      unsubscribeCampaigns();
    };
  }, [currentUser?.uid, resolvedProjectId]);

  return (
    <>
      <main className="w-full bg-white text-[#181925] antialiased tracking-[-0.02em]">
        <div className="mx-auto w-full max-w-[1120px] px-5 pb-24 lg:px-0">
          {activeTab === "subscription" ? (
            <SubscriptionView
              displayedBilling={displayedBilling}
              progress={progress}
              eventLimitLabel={eventLimitLabel}
              //  actionButtonLabel={actionButtonLabel}
              onOpenPlanModal={openPlanModal}
            />
          ) : null}

          {activeTab === "invoices" ? <InvoicesView /> : null}

          {activeTab === "payment" ? (
            <PaymentDetailsView onOpenPlanModal={openPlanModal} />
          ) : null}
        </div>
      </main>

      <BillingUpgradeModal
        open={upgradeOpen}
        currentBilling={displayedBilling}
        resolvedProjectId={resolvedProjectId}
        onClose={() => setUpgradeOpen(false)}
        onSubscribed={() => {
          if (typeof window !== "undefined") {
            window.location.reload();
          }
        }}
      />
    </>
  );
}
