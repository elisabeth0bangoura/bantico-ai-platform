"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import type {
  Stripe,
  StripeCardElement,
  StripeElements,
} from "@stripe/stripe-js";
import {
  CardElement,
  Elements,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";

import { auth } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import { CountingNumber } from "@/components/animate-ui/primitives/texts/counting-number";

const stripePromise = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY
  ? loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY)
  : null;

const CREATE_STRIPE_SUBSCRIPTION_URL =
  process.env.NEXT_PUBLIC_CREATE_STRIPE_SUBSCRIPTION_URL || "";

const BRAND = "#4F3BF4";
const BRAND_MID = "#7B67FF";
const BRAND_SOFT = "#C9C2FF";

export type CurrentBillingState = {
  loading: boolean;
  planKey: string;
  planName: string;
  statusLabel: string;
  status: string;
  billingCycle: string;
  monthlyUsd: number | null;
  yearlyMonthlyUsd: number | null;
  eventsUsed: number;
  eventLimit: number | null;
  periodLine: string;
  projectLabel: string;
  cancelAtPeriodEnd: boolean;
};

type BillingCycle = "monthly" | "annually";
type PlanKey = "starter" | "growth" | "agency" | "custom";

type PlanOption = {
  key: PlanKey;
  name: string;
  price: number | null;
};

type BanticoScopeLike =
  | {
      ownerUidForReads?: string | null;
      ownerUid?: string | null;
      businessId?: string | null;
      workspaceId?: string | null;
      selectedWorkspaceId?: string | null;
      currentWorkspaceId?: string | null;
      activeWorkspaceId?: string | null;
      ownerBusinessId?: string | null;
      activeBusinessId?: string | null;
      selectedBusinessId?: string | null;
      panelUserId?: string | null;
      userId?: string | null;
      uid?: string | null;

      business?: { id?: string | null; businessId?: string | null } | null;
      workspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      selectedWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      currentWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      activeWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;

      projectIdForReads?: string | null;
      panelProjectId?: string | null;
      selectedProjectId?: string | null;
      currentProjectId?: string | null;
      activeProjectId?: string | null;
      projectId?: string | null;

      selectedProject?: { id?: string | null; projectId?: string | null } | null;
      currentProject?: { id?: string | null; projectId?: string | null } | null;
      activeProject?: { id?: string | null; projectId?: string | null } | null;
      project?: { id?: string | null; projectId?: string | null } | null;
    }
  | null
  | undefined;


  

const PLAN_OPTIONS: Record<BillingCycle, PlanOption[]> = {
  monthly: [
    { key: "starter", name: "Starter", price: 49 },
    { key: "growth", name: "Growth", price: 149 },
    { key: "agency", name: "Agency", price: 399 },
    { key: "custom", name: "Custom", price: null },
  ],
  annually: [
    { key: "starter", name: "Starter", price: 39 },
    { key: "growth", name: "Growth", price: 119 },
    { key: "agency", name: "Agency", price: 319 },
    { key: "custom", name: "Custom", price: null },
  ],
};

const FALLBACK_PLAN: PlanOption = {
  key: "starter",
  name: "Starter",
  price: 49,
};

const PROJECT_STORAGE_KEYS = [
  "bantico:selectedProjectId",
  "selectedProjectId",
  "projectId",
];

type SubmitArgs = {
  stripe: Stripe;
  elements: StripeElements;
  cardElement: StripeCardElement;
};

type BillingUpgradeModalProps = {
  open: boolean;
  currentBilling: CurrentBillingState;
  resolvedProjectId: string;
  resolvedOwnerUidForReads?: string | null;
  onClose: () => void;
  onSubscribed?: () => void;
};

function cleanString(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";

  const clean = value.trim();

  if (!clean) return "";
  if (clean === "null") return "";
  if (clean === "undefined") return "";
  if (clean === "[object Object]") return "";

  return clean;
}

function cleanProjectId(value: unknown): string {
  if (Array.isArray(value)) return cleanProjectId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanProjectId(record.projectIdForReads) ||
      cleanProjectId(record.projectId) ||
      cleanProjectId(record.selectedProjectId) ||
      cleanProjectId(record.currentProjectId) ||
      cleanProjectId(record.activeProjectId) ||
      cleanProjectId(record.defaultProjectId) ||
      cleanProjectId(record.id) ||
      cleanProjectId(record.slug) ||
      cleanProjectId(record.projectSlug)
    );
  }

  return cleanString(value);
}

function normalizeOptionalString(value: unknown): string | null {
  const str = cleanString(value);
  return str.length ? str : null;
}

function normalizeBillingCycle(value: string | null | undefined): BillingCycle {
  const normalized = (value || "").toLowerCase().trim();

  if (
    normalized === "annually" ||
    normalized === "annual" ||
    normalized === "yearly" ||
    normalized === "year"
  ) {
    return "annually";
  }

  return "monthly";
}

function normalizePlanKey(value: string | null | undefined): PlanKey | null {
  if (!value) return null;

  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalized.includes("starter")) return "starter";
  if (normalized.includes("growth")) return "growth";
  if (normalized.includes("team")) return "growth";

  if (normalized.includes("agency")) return "agency";
  if (normalized.includes("pro")) return "agency";

  if (normalized.includes("custom")) return "custom";
  if (normalized.includes("enterprise")) return "custom";
  if (normalized.includes("highvolume")) return "custom";

  return null;
}

function getPlanIndexFromFirebase(params: {
  planKey: string;
  planName: string;
  monthlyUsd: number | null;
  yearlyMonthlyUsd: number | null;
  billingCycle: BillingCycle;
}) {
  const { planKey, planName, monthlyUsd, yearlyMonthlyUsd, billingCycle } =
    params;

  const keyFromFirebase =
    normalizePlanKey(planKey) || normalizePlanKey(planName);

  if (keyFromFirebase) {
    const index = PLAN_OPTIONS[billingCycle].findIndex(
      (plan) => plan.key === keyFromFirebase
    );

    if (index >= 0) return index;
  }

  const priceToMatch =
    billingCycle === "annually" ? yearlyMonthlyUsd ?? monthlyUsd : monthlyUsd;

  if (priceToMatch !== null) {
    const index = PLAN_OPTIONS[billingCycle].findIndex(
      (plan) => plan.price === priceToMatch
    );

    if (index >= 0) return index;
  }

  return 0;
}

function getSuggestedUpgradeIndex(params: {
  currentIndex: number;
  currentPlanKey: string;
  currentPlanName: string;
  totalPlans: number;
}) {
  const { currentIndex, currentPlanKey, currentPlanName, totalPlans } = params;

  const normalizedPlan =
    normalizePlanKey(currentPlanKey) || normalizePlanKey(currentPlanName);

  if (!normalizedPlan) return 0;

  return Math.min(currentIndex + 1, Math.max(totalPlans - 1, 0));
}

function getOwnerUidForReadsFromScope(scope: BanticoScopeLike) {
  return cleanString(
    scope?.ownerUidForReads ||
      scope?.ownerUid ||
      scope?.businessId ||
      scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      scope?.ownerBusinessId ||
      scope?.activeBusinessId ||
      scope?.selectedBusinessId ||
      scope?.workspace?.ownerUidForReads ||
      scope?.selectedWorkspace?.ownerUidForReads ||
      scope?.currentWorkspace?.ownerUidForReads ||
      scope?.activeWorkspace?.ownerUidForReads ||
      scope?.workspace?.businessId ||
      scope?.selectedWorkspace?.businessId ||
      scope?.currentWorkspace?.businessId ||
      scope?.activeWorkspace?.businessId ||
      scope?.business?.businessId ||
      scope?.business?.id ||
      scope?.workspace?.id ||
      scope?.panelUserId ||
      scope?.userId ||
      scope?.uid ||
      ""
  );
}

function getWorkspaceIdFromScope(scope: BanticoScopeLike) {
  return cleanString(
    scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      scope?.workspace?.id ||
      scope?.selectedWorkspace?.id ||
      scope?.currentWorkspace?.id ||
      scope?.activeWorkspace?.id ||
      scope?.businessId ||
      scope?.ownerUidForReads ||
      ""
  );
}

function getProjectIdFromScope(scope: BanticoScopeLike) {
  return cleanProjectId(
    scope?.projectIdForReads ||
      scope?.panelProjectId ||
      scope?.selectedProjectId ||
      scope?.currentProjectId ||
      scope?.activeProjectId ||
      scope?.projectId ||
      scope?.selectedProject?.id ||
      scope?.selectedProject?.projectId ||
      scope?.currentProject?.id ||
      scope?.currentProject?.projectId ||
      scope?.activeProject?.id ||
      scope?.activeProject?.projectId ||
      scope?.project?.id ||
      scope?.project?.projectId ||
      ""
  );
}

function getProjectIdFromUrl() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  return cleanProjectId(
    params.get("projectIdForReads") ||
      params.get("projectId") ||
      params.get("project") ||
      params.get("pid") ||
      params.get("project_id") ||
      params.get("activeProjectId") ||
      params.get("selectedProjectId") ||
      params.get("currentProjectId") ||
      ""
  );
}

function getOwnerUidForReadsFromUrl() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  return cleanString(
    params.get("ownerUidForReads") ||
      params.get("ownerUid") ||
      params.get("businessId") ||
      params.get("business_id") ||
      params.get("ownerBusinessId") ||
      params.get("owner_business_id") ||
      params.get("workspaceId") ||
      params.get("workspace") ||
      params.get("workspace_id") ||
      params.get("bid") ||
      params.get("wid") ||
      ""
  );
}

function getWorkspaceIdFromUrl() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  return cleanString(
    params.get("workspaceId") ||
      params.get("workspace") ||
      params.get("workspace_id") ||
      params.get("wid") ||
      params.get("businessId") ||
      params.get("ownerUidForReads") ||
      ""
  );
}

function getStoredProjectId(ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return "";

  const cleanOwner = cleanString(ownerUidForReads);

  const keys = cleanOwner
    ? [`bantico:${cleanOwner}:selectedProjectId`, ...PROJECT_STORAGE_KEYS]
    : PROJECT_STORAGE_KEYS;

  for (const key of keys) {
    const value = cleanProjectId(window.localStorage.getItem(key));
    if (value) return value;
  }

  return "";
}

function getTrackingContext() {
  if (typeof window === "undefined") {
    return {
      visitorId: null,
      campaignId: null,
      linkId: null,
      sessionId: null,
    };
  }

  const params = new URLSearchParams(window.location.search);

  function getFirstTrackingValue(
    localStorageKeys: string[],
    paramKeys: string[]
  ): string | null {
    for (const key of paramKeys) {
      const fromParam = normalizeOptionalString(params.get(key));
      if (fromParam) return fromParam;
    }

    for (const key of localStorageKeys) {
      try {
        const fromStorage = normalizeOptionalString(
          window.localStorage.getItem(key)
        );
        if (fromStorage) return fromStorage;
      } catch {}
    }

    return null;
  }

  const visitorId = getFirstTrackingValue(
    ["bnt_uid", "bnt_visitor_id", "visitorId"],
    ["bnt_uid", "bnt_visitor_id", "visitorId"]
  );

  const campaignId = getFirstTrackingValue(
    ["bnt_campaign_id", "campaignId"],
    ["bnt_campaign_id", "campaignId"]
  );

  const linkId = getFirstTrackingValue(
    ["bnt_link_id", "linkId"],
    ["bnt_link_id", "linkId"]
  );

  const sessionId = getFirstTrackingValue(
    ["bnt_session_id", "sessionId"],
    ["bnt_session_id", "sessionId"]
  );

  return {
    visitorId,
    campaignId,
    linkId,
    sessionId,
  };
}

function getUpgradeDescription(currentBilling: CurrentBillingState) {
  const label = currentBilling.projectLabel.toLowerCase();

  if (label.includes("team")) {
    return "Update your tier to add more team members to this workspace.";
  }

  if (label.includes("client")) {
    return "Update your tier to add more client viewers and share more reports.";
  }

  if (label.includes("campaign")) {
    return "Update your tier to create more active campaigns and keep tracking what converts.";
  }

  if (label.includes("project") || label.includes("workspace")) {
    return "Update your tier to unlock more projects, campaigns, seats, and client viewers.";
  }

  return "Update your tier to unlock higher limits across your Bantico workspace.";
}

function CloseIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
      <path
        d="M3.05131 3.05025L8.00106 8M8.00106 8L12.9508 12.9497M8.00106 8L3.05131 12.9497M8.00106 8L12.9508 3.05025"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function getSliderStopLeft(index: number, total: number) {
  if (total <= 1) return "calc(100% - 20px)";

  const step = (index + 1) / total;
  return `calc(${step * 100}% + ${12 - 32 * step}px)`;
}

function getSliderFillWidth(index: number, total: number) {
  if (total <= 1) return "calc(100% - 40px)";

  const step = (index + 1) / total;
  return `calc(${step * 100}% - ${step * 40}px)`;
}

function getSliderRemainingWidth(index: number, total: number) {
  if (total <= 1) return "0px";

  const step = (index + 1) / total;
  const remaining = 1 - step;

  return `calc(${remaining * 100}% - ${remaining * 40}px)`;
}

function formatMoney(value: number, decimals = 0) {
  return new Intl.NumberFormat("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

function MoneyNumber({
  value,
  className = "",
  decimals = 0,
  animateVersion,
}: {
  value: number;
  className?: string;
  decimals?: number;
  animateVersion: number;
}) {
  const previousValueRef = useRef(value);
  const previousAnimateVersionRef = useRef(animateVersion);

  const shouldAnimate =
    animateVersion > 0 && previousAnimateVersionRef.current !== animateVersion;

  const fromNumber = previousValueRef.current;

  useEffect(() => {
    previousValueRef.current = value;
    previousAnimateVersionRef.current = animateVersion;
  }, [value, animateVersion]);

  if (!shouldAnimate) {
    return (
      <span className={className}>
        ${formatMoney(value, decimals)}
      </span>
    );
  }

  return (
    <span className={className}>
      $
      <CountingNumber
        key={`${animateVersion}-${value}-${decimals}`}
        fromNumber={fromNumber}
        number={value}
        decimalPlaces={decimals}
        initiallyStable={false}
        transition={{
          stiffness: 520,
          damping: 42,
          mass: 0.55,
        }}
      />
    </span>
  );
}

function BillingForm({
  buttonLabel,
  loading,
  error,
  onSubmit,
}: {
  buttonLabel: string;
  loading: boolean;
  error: string | null;
  onSubmit: (args: SubmitArgs) => Promise<void>;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const [cardError, setCardError] = useState<string | null>(null);

  return (
    <form
      className="flex w-full flex-col items-center gap-6"
      onSubmit={async (e) => {
        e.preventDefault();

        if (!stripe || !elements) {
          setCardError("Stripe is still loading.");
          return;
        }

        const cardElement = elements.getElement(CardElement);

        if (!cardElement) {
          setCardError("Card input is not ready.");
          return;
        }

        setCardError(null);

        await onSubmit({ stripe, elements, cardElement });
      }}
    >
      <div className="flex min-h-12 w-full items-center rounded-lg bg-[#F5F5F5] px-4">
        <div className="w-full" style={{ minHeight: 24 }}>
          <CardElement
            options={{
              disableLink: false,
              hidePostalCode: true,
              style: {
                base: {
                  fontSize: "16px",
                  fontFamily: "inherit",
                  color: "#000000",
                  lineHeight: "24px",
                  "::placeholder": {
                    color: "#B3B3B3",
                  },
                },
                invalid: {
                  color: "#FF2F00",
                },
              },
            }}
            onChange={(e) => setCardError(e.error?.message ?? null)}
          />
        </div>
      </div>

      <div className="flex w-full flex-col items-center gap-4">
        {(cardError || error) && (
          <p className="text-center text-sm text-red-500">
            {cardError ?? error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading || !stripe || !elements}
          className="relative flex h-11 w-full select-none items-center justify-center gap-2 whitespace-nowrap rounded-full px-5 font-medium text-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition-all enabled:hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.99]"
          style={{ background: BRAND }}
        >
          {loading ? "Updating tier..." : buttonLabel}
        </button>

        <div className="flex items-center justify-start gap-1 text-[#999999]">
          <span className="text-xs">Powered by</span>

          <svg
            width="14"
            height="14"
            viewBox="0 0 400 400"
            fill="none"
            className="mt-px grayscale opacity-50"
          >
            <circle cx="200" cy="200" r="200" fill="#635BFF" />
            <path
              d="M184.401 155.5C184.401 146.1 192.101 142.4 204.901 142.4C223.301 142.4 246.501 148 264.901 157.9V101.1C244.801 93.1 225.001 90 205.001 90C155.901 90 123.301 115.6 123.301 158.4C123.301 225.1 215.201 214.5 215.201 243.3C215.201 254.4 205.501 258 192.001 258C171.901 258 146.301 249.8 126.001 238.7V296.2C148.501 305.9 171.201 310 192.001 310C242.301 310 276.901 285.1 276.901 241.8C276.501 169.8 184.401 182.6 184.401 155.5Z"
              fill="white"
            />
          </svg>
        </div>
      </div>
    </form>
  );
}

export default function BillingUpgradeModal({
  open,
  currentBilling,
  resolvedProjectId,
  resolvedOwnerUidForReads,
  onClose,
  onSubscribed,
}: BillingUpgradeModalProps) {
  const banticoScope = useBanticoScope() as BanticoScopeLike;

  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");
  const [selectedPlanIndex, setSelectedPlanIndex] = useState(0);
  const [checkoutLoading, setCheckoutLoading] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [modalStep, setModalStep] = useState<"tier" | "payment">("tier");
  const [priceAnimationVersion, setPriceAnimationVersion] = useState(0);

  const ownerUidForReads = useMemo(() => {
    return (
      cleanString(resolvedOwnerUidForReads) ||
      getOwnerUidForReadsFromScope(banticoScope) ||
      getOwnerUidForReadsFromUrl() ||
      cleanString(auth.currentUser?.uid)
    );
  }, [banticoScope, resolvedOwnerUidForReads]);

  const workspaceId = useMemo(() => {
    return (
      getWorkspaceIdFromScope(banticoScope) ||
      getWorkspaceIdFromUrl() ||
      ownerUidForReads
    );
  }, [banticoScope, ownerUidForReads]);

  const effectiveProjectId = useMemo(() => {
    return (
      cleanProjectId(resolvedProjectId) ||
      getProjectIdFromScope(banticoScope) ||
      getProjectIdFromUrl() ||
      getStoredProjectId(ownerUidForReads)
    );
  }, [banticoScope, ownerUidForReads, resolvedProjectId]);

  const plans = PLAN_OPTIONS[billingCycle] ?? PLAN_OPTIONS.monthly;
  const totalSteps = Math.max(plans.length, 1);

  const safeSelectedPlanIndex = Math.min(
    Math.max(selectedPlanIndex, 0),
    Math.max(totalSteps - 1, 0)
  );

  const selectedPlan = plans[safeSelectedPlanIndex] ?? FALLBACK_PLAN;
  const selectedPlanIsCustom = selectedPlan.key === "custom" || selectedPlan.price === null;
  const selectedPlanPrice = selectedPlan.price ?? 0;

  const monthlyPlan =
    PLAN_OPTIONS.monthly.find((plan) => plan.key === selectedPlan.key) ||
    FALLBACK_PLAN;

  const isAnnual = billingCycle === "annually";
  const monthlyListPrice = monthlyPlan.price ?? 0;
  const annualMonthlyPrice = selectedPlan.price ?? 0;
  const annualTotal = annualMonthlyPrice * 12;
  const annualListTotal = monthlyListPrice * 12;
  const annualSavings = Math.max(0, annualListTotal - annualTotal);

  const fillWidth = getSliderFillWidth(safeSelectedPlanIndex, totalSteps);
  const remainingWidth = getSliderRemainingWidth(
    safeSelectedPlanIndex,
    totalSteps
  );

  const dueToday = selectedPlanIsCustom
    ? 0
    : isAnnual
      ? annualTotal
      : selectedPlanPrice;

  const checkoutButtonLabel = selectedPlanIsCustom
    ? "Book demo"
    : isAnnual
      ? `Update tier for $${annualTotal.toFixed(2)}/yr`
      : `Update tier for $${selectedPlanPrice.toFixed(2)}/mo`;

  const recurringLine = selectedPlanIsCustom
    ? "Talk to us for higher lead volume, onboarding, custom Slack alert setup, and client reporting workflows."
    : isAnnual
      ? `Then $${selectedPlanPrice.toFixed(2)}/mo billed yearly ($${annualTotal.toFixed(
          2
        )}/year). Upgrade, downgrade, or cancel anytime.`
      : `Then $${selectedPlanPrice.toFixed(
          2
        )} per month. Upgrade, downgrade, or cancel anytime.`;

  const upgradeDescription = getUpgradeDescription(currentBilling);

  function handleBillingCycleChange(nextCycle: BillingCycle) {
    if (nextCycle === billingCycle) return;

    setCheckoutError(null);
    setBillingCycle(nextCycle);
    setPriceAnimationVersion((current) => current + 1);
  }

  useEffect(() => {
    if (!open) return;

    const nextCycle = normalizeBillingCycle(currentBilling.billingCycle);
    const currentIndex = getPlanIndexFromFirebase({
      planKey: currentBilling.planKey,
      planName: currentBilling.planName,
      monthlyUsd: currentBilling.monthlyUsd,
      yearlyMonthlyUsd: currentBilling.yearlyMonthlyUsd,
      billingCycle: nextCycle,
    });

    const nextIndex = getSuggestedUpgradeIndex({
      currentIndex,
      currentPlanKey: currentBilling.planKey,
      currentPlanName: currentBilling.planName,
      totalPlans: PLAN_OPTIONS[nextCycle].length,
    });

    setBillingCycle(nextCycle);
    setSelectedPlanIndex(nextIndex);
    setModalStep("tier");
    setCheckoutError(null);
    setCheckoutLoading(false);
    setPriceAnimationVersion(0);
  }, [
    open,
    currentBilling.planKey,
    currentBilling.planName,
    currentBilling.billingCycle,
    currentBilling.monthlyUsd,
    currentBilling.yearlyMonthlyUsd,
  ]);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    const prevPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !checkoutLoading) {
        onClose();
      }
    };

    document.addEventListener("keydown", onKey);

    return () => {
      document.body.style.overflow = prevOverflow;
      document.body.style.paddingRight = prevPaddingRight;
      document.removeEventListener("keydown", onKey);
    };
  }, [open, checkoutLoading, onClose]);

  useEffect(() => {
    setCheckoutError(null);
    setSelectedPlanIndex((current) =>
      Math.min(Math.max(current, 0), PLAN_OPTIONS[billingCycle].length - 1)
    );
  }, [billingCycle]);

  async function handleUpgrade({ stripe, cardElement }: SubmitArgs) {
    try {
      setCheckoutLoading(true);
      setCheckoutError(null);

      if (!stripePromise) {
        throw new Error("Missing NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY");
      }

      if (!CREATE_STRIPE_SUBSCRIPTION_URL) {
        throw new Error("Missing NEXT_PUBLIC_CREATE_STRIPE_SUBSCRIPTION_URL");
      }

      const user = auth.currentUser;

      if (!user) {
        throw new Error("You must be signed in to update your tier.");
      }

      if (!effectiveProjectId) {
        throw new Error("No project selected. Select a project before updating.");
      }

      if (selectedPlanIsCustom) {
        throw new Error("Custom plans are handled through a demo.");
      }

      const idToken = await user.getIdToken();
      const { visitorId, campaignId, linkId, sessionId } = getTrackingContext();

      const response = await fetch(CREATE_STRIPE_SUBSCRIPTION_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          ownerUidForReads: ownerUidForReads || null,
          businessId: ownerUidForReads || null,
          workspaceId: workspaceId || ownerUidForReads || null,
          projectId: effectiveProjectId,
          projectIdForReads: effectiveProjectId,

          planKey: selectedPlan.key,
          tier: selectedPlan.key,
          billingCycle,

          visitorId,
          campaignId,
          linkId,
          sessionId,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data?.error || "Failed to update tier.");
      }

      if (!data?.clientSecret) {
        throw new Error("Missing clientSecret from backend");
      }

      const result = await stripe.confirmCardPayment(data.clientSecret, {
        payment_method: {
          card: cardElement,
          billing_details: {
            email: user.email || undefined,
            name: user.displayName || undefined,
          },
        },
      });

      if (result.error) {
        throw new Error(result.error.message || "Payment confirmation failed");
      }

      const status = result.paymentIntent?.status;

      if (status === "succeeded" || status === "processing") {
        onClose();
        setModalStep("tier");

        if (onSubscribed) {
          onSubscribed();
        } else if (typeof window !== "undefined") {
          window.location.reload();
        }

        return;
      }

      throw new Error(`Unexpected payment status: ${status || "unknown"}`);
    } catch (error) {
      setCheckoutError(
        error instanceof Error ? error.message : "Something went wrong"
      );
    } finally {
      setCheckoutLoading(false);
    }
  }

  if (!open) return null;

  return (
    <>
      <style>{`
        .billing-range {
          -webkit-appearance: none;
          appearance: none;
          background: transparent;
        }

        .billing-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 32px;
          height: 32px;
          border-radius: 9999px;
          background: transparent;
          cursor: grab;
        }

        .billing-range::-moz-range-thumb {
          width: 32px;
          height: 32px;
          border-radius: 9999px;
          background: transparent;
          border: 0;
          cursor: grab;
        }
      `}</style>

      <Elements stripe={stripePromise}>
        <div
          className="fixed inset-0 z-90 bg-black/10 backdrop-blur-[2px]"
          onClick={() => {
            if (checkoutLoading) return;
            onClose();
          }}
        >
          <div className="fixed left-1/2 top-1/2 z-50 w-full max-w-[360px] -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-white shadow-md">
            <div
              role="dialog"
              aria-modal="true"
              className="relative overflow-hidden rounded-3xl"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  if (checkoutLoading) return;
                  onClose();
                }}
                className="absolute right-4 top-3 z-20 flex size-8 items-center justify-center rounded-full bg-black/[0.03] text-[#999999] transition-colors hover:bg-black/[0.06]"
                aria-label="Close"
              >
                <CloseIcon />
              </button>

              <div className="relative h-[480px]">
                <div
                  className={`absolute inset-0 transition-all duration-200 ${
                    modalStep === "tier"
                      ? "translate-x-0 opacity-100"
                      : "pointer-events-none -translate-x-6 opacity-0"
                  }`}
                >
                  <div className="flex h-full flex-col">
                    <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
                      <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                        Update tier
                      </span>

                      <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                        Update your tier
                      </h2>

                      <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                        {upgradeDescription}
                      </p>
                    </div>

                    <div className="flex w-full flex-1 flex-col gap-4 px-6 py-5">
                      <div className="relative inline-flex h-8 w-full items-stretch justify-center gap-0.5 rounded-full bg-black/[0.04] p-px">
                        <span
                          className="pointer-events-none absolute top-[1px] h-[30px] rounded-full bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.06),0px_0px_0px_1px_rgba(0,0,0,0.04)] transition-all duration-200"
                          style={{
                            width: "calc(50% - 1px)",
                            left:
                              billingCycle === "monthly" ? "1px" : "calc(50%)",
                          }}
                        />

                        <button
                          type="button"
                          onClick={() => handleBillingCycleChange("monthly")}
                          className={`relative z-10 flex flex-1 items-center justify-center rounded-full px-2 text-sm font-medium transition-colors ${
                            billingCycle === "monthly"
                              ? "text-[#181925]"
                              : "text-[#999999] hover:text-[#181925]"
                          }`}
                        >
                          Monthly
                        </button>

                        <button
                          type="button"
                          onClick={() => handleBillingCycleChange("annually")}
                          className={`relative z-10 flex flex-1 items-center justify-center rounded-full px-2 text-sm font-medium transition-colors ${
                            billingCycle === "annually"
                              ? "text-[#181925]"
                              : "text-[#999999] hover:text-[#181925]"
                          }`}
                        >
                          Annually
                        </button>
                      </div>

                      <div className="flex flex-col items-center gap-1.5">
                        <h5 className="text-sm font-medium text-[#666666]">
                          {selectedPlanIsCustom ? "Custom plan" : "Per month"}
                        </h5>

                        <div className="flex min-h-9 items-end justify-center gap-2">
                          {selectedPlanIsCustom ? (
                            <span className="inline-flex items-center text-3xl font-medium text-[#181925]">
                              Talk to us
                            </span>
                          ) : (
                            <>
                              {isAnnual ? (
                                <MoneyNumber
                                  value={monthlyListPrice}
                                  animateVersion={priceAnimationVersion}
                                  className="inline-flex items-center text-3xl font-medium text-[#B3B3B3] line-through"
                                />
                              ) : null}

                              <MoneyNumber
                                value={selectedPlanPrice}
                                animateVersion={priceAnimationVersion}
                                className="inline-flex items-center text-3xl font-medium text-[#4F3BF4]"
                              />
                            </>
                          )}
                        </div>

                        {isAnnual && !selectedPlanIsCustom ? (
                          <span className="text-center text-sm text-[#999999]">
                            Billed as{" "}
                            <span className="font-medium text-[#181925]">
                              <MoneyNumber
                                value={annualTotal}
                                animateVersion={priceAnimationVersion}
                                className="inline-flex items-center"
                              />{" "}
                              per year
                            </span>
                            , saving{" "}
                            <MoneyNumber
                              value={annualSavings}
                              animateVersion={priceAnimationVersion}
                              className="inline-flex items-center"
                            />
                          </span>
                        ) : null}

                        {selectedPlanIsCustom ? (
                          <span className="max-w-[260px] text-center text-sm leading-snug text-[#999999]">
                            For 50,000+ tracked leads, onboarding, and custom reporting.
                          </span>
                        ) : null}
                      </div>

                      <div className="flex flex-col gap-3">
                        <div className="flex items-center justify-between">
                          <h5 className="text-sm font-medium text-[#181925]">
                            Tier
                          </h5>

                          <span className="text-sm text-[#181925]">
                            {selectedPlan.name}
                          </span>
                        </div>

                        <div className="relative w-full select-none">
                          <div className="relative h-12 cursor-grab active:cursor-grabbing">
                            <div className="pointer-events-none absolute inset-0 flex items-center">
                              {plans.map((plan, index) => (
                                <div
                                  key={plan.key}
                                  className="absolute size-2 rounded-full bg-[#D1D1D1]"
                                  style={{
                                    left: getSliderStopLeft(index, totalSteps),
                                  }}
                                />
                              ))}
                            </div>

                            <div className="absolute inset-0 flex items-center gap-1">
                              <div
                                className="h-8 rounded-full transition-all"
                                style={{
                                  width: fillWidth,
                                  background: `linear-gradient(90deg, ${BRAND_SOFT} 0%, ${BRAND_MID} 55%, ${BRAND} 100%)`,
                                }}
                              />

                              <div
                                className="size-8 shrink-0 rounded-full bg-white shadow-[0_10px_30px_rgba(17,24,39,0.10),0_2px_8px_rgba(17,24,39,0.06)] outline-none transition-transform duration-75 ease-out active:scale-105"
                                tabIndex={0}
                                role="slider"
                                aria-valuemin={0}
                                aria-valuemax={plans.length - 1}
                                aria-valuenow={safeSelectedPlanIndex}
                                aria-disabled={false}
                              />

                              <div
                                className="h-8 rounded-full bg-transparent transition-all"
                                style={{ width: remainingWidth }}
                              />
                            </div>

                            <input
                              type="range"
                              min={0}
                              max={plans.length - 1}
                              step={1}
                              value={safeSelectedPlanIndex}
                              onChange={(e) => {
                                setSelectedPlanIndex(Number(e.target.value));
                              }}
                              className="billing-range absolute inset-0 z-10 h-full w-full cursor-grab opacity-0 active:cursor-grabbing"
                            />
                          </div>
                        </div>
                      </div>

                      {checkoutError ? (
                        <p className="text-center text-sm text-red-500">
                          {checkoutError}
                        </p>
                      ) : null}
                    </div>

                    <div className="px-6 pb-6">
                      <button
                        type="button"
                        onClick={() => {
                          setCheckoutError(null);

                          if (selectedPlanIsCustom) {
                            window.location.href = "/support";
                            return;
                          }

                          setModalStep("payment");
                        }}
                        className="flex h-11 w-full items-center justify-center rounded-full px-5 font-medium text-white transition-all hover:opacity-90 active:scale-[0.99]"
                        style={{ background: BRAND }}
                      >
                        {selectedPlanIsCustom ? "Book demo" : "Continue"}
                      </button>
                    </div>
                  </div>
                </div>

                <div
                  className={`absolute inset-0 transition-all duration-200 ${
                    modalStep === "payment"
                      ? "translate-x-0 opacity-100"
                      : "pointer-events-none translate-x-6 opacity-0"
                  }`}
                >
                  <div className="flex h-full flex-col">
                    <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
                      <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                        Payment
                      </span>

                      <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                        Confirm tier update
                      </h2>

                      <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                        Enter your card details to update your Bantico tier.
                      </p>
                    </div>

                    <div className="flex w-full flex-1 flex-col gap-4 px-6 py-5">
                      <div className="w-full rounded-lg bg-[#F5F5F5] p-1">
                        <div className="rounded-[8px] bg-white">
                          <div className="flex items-center justify-between px-4 py-2">
                            <div className="flex items-center gap-1.5">
                              <h6 className="text-sm font-medium text-[#181925]">
                                {selectedPlan.name} tier
                              </h6>

                              <button
                                type="button"
                                onClick={() => setModalStep("tier")}
                                className="text-sm font-medium underline hover:no-underline"
                                style={{ color: BRAND }}
                              >
                                Change
                              </button>
                            </div>

                            <span className="text-sm text-[#666666]">
                              <MoneyNumber
                                value={selectedPlanPrice}
                                animateVersion={priceAnimationVersion}
                                className="inline-flex items-center"
                              />
                              /mo
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-col gap-0.5 px-4 py-2">
                          <div className="flex items-center justify-between">
                            <h6 className="text-sm font-medium text-[#181925]">
                              Due today
                            </h6>

                            <span className="text-sm font-medium text-[#181925]">
                              <MoneyNumber
                                value={dueToday}
                                decimals={2}
                                animateVersion={priceAnimationVersion}
                                className="inline-flex items-center"
                              />
                            </span>
                          </div>

                          <p className="text-sm text-[#999999]">
                            {recurringLine}
                          </p>
                        </div>
                      </div>

                      <BillingForm
                        buttonLabel={checkoutButtonLabel}
                        loading={checkoutLoading}
                        error={checkoutError}
                        onSubmit={handleUpgrade}
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Elements>
    </>
  );
}