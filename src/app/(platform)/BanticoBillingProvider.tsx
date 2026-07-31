"use client";

import React, {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  type DocumentData,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import { usePlatformChrome } from "./PlatformChromeContext";

export type BanticoPlanKey =
  | "none"
  | "starter"
  | "agency"
  | "pro"
  | "enterprise"
  | "internal";

export type BillingLimitValue = number | "unlimited" | "custom";

export type BillingFeatureKey =
  | "activeCampaigns"
  | "teamSeats"
  | "clientViewers"
  | "historyDays"
  | "exports"
  | "whiteLabel"
  | "campaignComparisons"
  | "clientPortal"
  | "realtimeClientPresence"
  | "sso"
  | "sla"
  | "customIntegrations";

export type BanticoPlanLimits = {
  activeCampaigns: BillingLimitValue;
  teamSeats: BillingLimitValue;
  clientViewers: BillingLimitValue;
  historyDays: BillingLimitValue;

  campaignTracking: boolean;
  visitorIdentification: boolean;
  leadJourneys: boolean;
  alerts: boolean;
  companyIdentification: boolean;
  connectedRevenue: boolean;

  clientPortal: boolean;
  realtimeClientPresence: boolean;
  prioritySupport: boolean;

  whiteLabel: boolean;
  exports: boolean;
  campaignComparisons: boolean;
  dedicatedSupport: boolean;

  sso: boolean;
  sla: boolean;
  customIntegrations: boolean;
};

export type BanticoBillingContextValue = {
  loading: boolean;
  billingOwnerUid: string;
  planKey: BanticoPlanKey;
  planName: string;
  status: string;
  state: string;
  isSubscribed: boolean;
  isInternal: boolean;
  isEnterprise: boolean;
  cancelAtPeriodEnd: boolean;
  currentPeriodEnd: string | null;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripePriceId: string;
  limits: BanticoPlanLimits;
  rawBillingPlan: Record<string, unknown> | null;
  rawStripeSubscription: Record<string, unknown> | null;
  canUse: (feature: BillingFeatureKey, currentUsage?: number) => boolean;
  isLimitReached: (feature: BillingFeatureKey, currentUsage?: number) => boolean;
  getLimit: (feature: BillingFeatureKey) => BillingLimitValue | boolean;
  getUpgradeMessage: (
    feature: BillingFeatureKey,
    currentUsage?: number
  ) => string;
};

const PLAN_LIMITS: Record<BanticoPlanKey, BanticoPlanLimits> = {
  none: {
    activeCampaigns: 0,
    teamSeats: 0,
    clientViewers: 0,
    historyDays: 0,

    campaignTracking: false,
    visitorIdentification: false,
    leadJourneys: false,
    alerts: false,
    companyIdentification: false,
    connectedRevenue: false,

    clientPortal: false,
    realtimeClientPresence: false,
    prioritySupport: false,

    whiteLabel: false,
    exports: false,
    campaignComparisons: false,
    dedicatedSupport: false,

    sso: false,
    sla: false,
    customIntegrations: false,
  },

  starter: {
    activeCampaigns: 3,
    teamSeats: 1,
    clientViewers: 1,
    historyDays: 90,

    campaignTracking: true,
    visitorIdentification: true,
    leadJourneys: true,
    alerts: true,
    companyIdentification: true,
    connectedRevenue: true,

    clientPortal: false,
    realtimeClientPresence: false,
    prioritySupport: false,

    whiteLabel: false,
    exports: false,
    campaignComparisons: false,
    dedicatedSupport: false,

    sso: false,
    sla: false,
    customIntegrations: false,
  },

  agency: {
    activeCampaigns: 10,
    teamSeats: 3,
    clientViewers: "unlimited",
    historyDays: 365,

    campaignTracking: true,
    visitorIdentification: true,
    leadJourneys: true,
    alerts: true,
    companyIdentification: true,
    connectedRevenue: true,

    clientPortal: true,
    realtimeClientPresence: true,
    prioritySupport: true,

    whiteLabel: false,
    exports: false,
    campaignComparisons: false,
    dedicatedSupport: false,

    sso: false,
    sla: false,
    customIntegrations: false,
  },

  pro: {
    activeCampaigns: "unlimited",
    teamSeats: 10,
    clientViewers: "unlimited",
    historyDays: "unlimited",

    campaignTracking: true,
    visitorIdentification: true,
    leadJourneys: true,
    alerts: true,
    companyIdentification: true,
    connectedRevenue: true,

    clientPortal: true,
    realtimeClientPresence: true,
    prioritySupport: true,

    whiteLabel: true,
    exports: true,
    campaignComparisons: true,
    dedicatedSupport: true,

    sso: false,
    sla: false,
    customIntegrations: false,
  },

  enterprise: {
    activeCampaigns: "unlimited",
    teamSeats: "custom",
    clientViewers: "unlimited",
    historyDays: "unlimited",

    campaignTracking: true,
    visitorIdentification: true,
    leadJourneys: true,
    alerts: true,
    companyIdentification: true,
    connectedRevenue: true,

    clientPortal: true,
    realtimeClientPresence: true,
    prioritySupport: true,

    whiteLabel: true,
    exports: true,
    campaignComparisons: true,
    dedicatedSupport: true,

    sso: true,
    sla: true,
    customIntegrations: true,
  },

  internal: {
    activeCampaigns: "unlimited",
    teamSeats: "unlimited",
    clientViewers: "unlimited",
    historyDays: "unlimited",

    campaignTracking: true,
    visitorIdentification: true,
    leadJourneys: true,
    alerts: true,
    companyIdentification: true,
    connectedRevenue: true,

    clientPortal: true,
    realtimeClientPresence: true,
    prioritySupport: true,

    whiteLabel: true,
    exports: true,
    campaignComparisons: true,
    dedicatedSupport: true,

    sso: true,
    sla: true,
    customIntegrations: true,
  },
};

const PLAN_LABELS: Record<BanticoPlanKey, string> = {
  none: "No plan",
  starter: "Starter",
  agency: "Agency",
  pro: "Pro",
  enterprise: "Enterprise",
  internal: "Internal",
};

const ACTIVE_SUBSCRIPTION_STATES = new Set([
  "active",
  "trialing",
  "paid",
  "complete",
]);

const STARTER_PRICE_IDS = [
  "price_1TQRlKIZUPFJdrf1zTRhg9Tc",
  process.env.NEXT_PUBLIC_STRIPE_STARTER_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_STARTER_MONTHLY_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_STARTER_YEARLY_PRICE_ID,
].filter(Boolean) as string[];

const AGENCY_PRICE_IDS = [
  process.env.NEXT_PUBLIC_STRIPE_AGENCY_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_AGENCY_MONTHLY_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_AGENCY_YEARLY_PRICE_ID,
].filter(Boolean) as string[];

const PRO_PRICE_IDS = [
  process.env.NEXT_PUBLIC_STRIPE_PRO_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_PRO_MONTHLY_PRICE_ID,
  process.env.NEXT_PUBLIC_STRIPE_PRO_YEARLY_PRICE_ID,
].filter(Boolean) as string[];

const ENTERPRISE_PRICE_IDS = [
  process.env.NEXT_PUBLIC_STRIPE_ENTERPRISE_PRICE_ID,
].filter(Boolean) as string[];

const INTERNAL_PRICE_IDS = [
  "price_1TQeFVIZUPFJdrf193I1OuDW",
  process.env.NEXT_PUBLIC_STRIPE_INTERNAL_PRICE_ID,
].filter(Boolean) as string[];

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function normalizeWorkspaceId(value: unknown): string {
  if (Array.isArray(value)) return normalizeWorkspaceId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeWorkspaceId(record.ownerUidForReads) ||
      normalizeWorkspaceId(record.businessId) ||
      normalizeWorkspaceId(record.workspaceId) ||
      normalizeWorkspaceId(record.ownerUid) ||
      normalizeWorkspaceId(record.id)
    );
  }

  const raw = safeString(value);

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function getPlatformWorkspaceId(platformChrome: unknown) {
  if (!platformChrome || typeof platformChrome !== "object") return "";

  const record = platformChrome as Record<string, unknown>;

  return (
    normalizeWorkspaceId(record.ownerUidForReads) ||
    normalizeWorkspaceId(record.ownerUid) ||
    normalizeWorkspaceId(record.businessId) ||
    normalizeWorkspaceId(record.workspaceId) ||
    normalizeWorkspaceId(record.selectedWorkspaceId) ||
    normalizeWorkspaceId(record.currentWorkspaceId) ||
    normalizeWorkspaceId(record.activeWorkspaceId) ||
    normalizeWorkspaceId(record.selectedBusinessId)
  );
}

function getWorkspaceIdFromBrowser() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  const fromUrl =
    normalizeWorkspaceId(params.get("ownerUidForReads")) ||
    normalizeWorkspaceId(params.get("ownerUid")) ||
    normalizeWorkspaceId(params.get("businessId")) ||
    normalizeWorkspaceId(params.get("workspaceId")) ||
    normalizeWorkspaceId(params.get("wid"));

  if (fromUrl) return fromUrl;

  const storageKeys = [
    "bantico:selectedWorkspaceId",
    "selectedWorkspaceId",
    "workspaceId",
    "businessId",
    "ownerUid",
  ];

  for (const key of storageKeys) {
    const value = normalizeWorkspaceId(window.localStorage.getItem(key));
    if (value) return value;
  }

  return "";
}

function getMembershipOwnerUid(membershipId: string, data: DocumentData) {
  return (
    normalizeWorkspaceId(data.businessId) ||
    normalizeWorkspaceId(data.ownerUid) ||
    normalizeWorkspaceId(data.workspaceId) ||
    normalizeWorkspaceId(membershipId)
  );
}

function isActiveMembership(data: DocumentData) {
  const status = normalizeKey(data.status);

  return !["revoked", "removed", "deleted", "disabled"].includes(status);
}

async function resolveBillingOwnerUid({
  authUid,
  requestedWorkspaceId,
}: {
  authUid: string;
  requestedWorkspaceId: string;
}) {
  const safeAuthUid = normalizeWorkspaceId(authUid);
  const safeWorkspaceId = normalizeWorkspaceId(requestedWorkspaceId);

  if (!safeAuthUid) return "";

  if (safeWorkspaceId && safeWorkspaceId === safeAuthUid) {
    return safeAuthUid;
  }

  try {
    if (safeWorkspaceId) {
      const directMembershipSnap = await getDoc(
        doc(db, "users", safeAuthUid, "WorkspaceMemberships", safeWorkspaceId)
      );

      if (directMembershipSnap.exists()) {
        return getMembershipOwnerUid(
          directMembershipSnap.id,
          directMembershipSnap.data()
        );
      }
    }

    const membershipsSnap = await getDocs(
      collection(db, "users", safeAuthUid, "WorkspaceMemberships")
    );

    const memberships = membershipsSnap.docs.map((membershipDoc) => ({
      id: membershipDoc.id,
      data: membershipDoc.data(),
    }));

    const matchingMembership = memberships.find((membership) => {
      const ownerUid = getMembershipOwnerUid(membership.id, membership.data);

      return (
        safeWorkspaceId &&
        (membership.id === safeWorkspaceId ||
          ownerUid === safeWorkspaceId ||
          normalizeWorkspaceId(membership.data.businessId) ===
            safeWorkspaceId ||
          normalizeWorkspaceId(membership.data.workspaceId) ===
            safeWorkspaceId ||
          normalizeWorkspaceId(membership.data.ownerUid) === safeWorkspaceId)
      );
    });

    if (matchingMembership) {
      return getMembershipOwnerUid(matchingMembership.id, matchingMembership.data);
    }

    const activeMembership = memberships.find((membership) =>
      isActiveMembership(membership.data)
    );

    if (activeMembership) {
      return getMembershipOwnerUid(activeMembership.id, activeMembership.data);
    }
  } catch {
    // Fall through to requested workspace or auth user.
  }

  return safeWorkspaceId || safeAuthUid;
}

function toMillis(value: unknown): number {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string") {
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value === "object") {
    const record = value as {
      toDate?: () => Date;
      seconds?: number;
    };

    if (typeof record.toDate === "function") {
      const date = record.toDate();

      return date instanceof Date && !Number.isNaN(date.getTime())
        ? date.getTime()
        : 0;
    }

    if (typeof record.seconds === "number") {
      return record.seconds * 1000;
    }
  }

  return 0;
}

function isCurrentPeriodValid(value: unknown) {
  const endMs = toMillis(value);

  if (!endMs) return true;

  return endMs > Date.now();
}

function pickBillingPlanFromBusiness(data: Record<string, unknown> | null) {
  const billing = data?.billing;

  if (!billing || typeof billing !== "object") return null;

  const billingRecord = billing as Record<string, unknown>;
  const plan = billingRecord.plan;

  if (plan && typeof plan === "object") {
    return {
      ...billingRecord,
      ...(plan as Record<string, unknown>),
    };
  }

  if (typeof plan === "string" && plan.trim()) {
    return {
      ...billingRecord,
      planKey: plan,
      plan,
    };
  }

  if (
    billingRecord.planKey ||
    billingRecord.key ||
    billingRecord.tier ||
    billingRecord.name ||
    billingRecord.stripePriceId ||
    billingRecord.priceId ||
    billingRecord.status ||
    billingRecord.state ||
    billingRecord.stripeSubscriptionId ||
    billingRecord.subscriptionId
  ) {
    return billingRecord;
  }

  return null;
}

function planFromAlias(value: unknown): BanticoPlanKey {
  const raw = normalizeKey(value);

  if (!raw) return "none";

  if (raw === "starter") return "starter";
  if (raw === "starter_monthly") return "starter";
  if (raw === "starter_yearly") return "starter";
  if (raw === "starter_plan") return "starter";

  if (raw === "agency") return "agency";
  if (raw === "agency_monthly") return "agency";
  if (raw === "agency_yearly") return "agency";
  if (raw === "agency_plan") return "agency";

  if (raw === "pro") return "pro";
  if (raw === "pro_monthly") return "pro";
  if (raw === "pro_yearly") return "pro";
  if (raw === "pro_plan") return "pro";

  if (raw === "enterprise") return "enterprise";
  if (raw === "enterprise_plan") return "enterprise";
  if (raw === "organisation") return "enterprise";
  if (raw === "organization") return "enterprise";
  if (raw === "custom") return "enterprise";

  if (raw === "internal") return "internal";
  if (raw === "test") return "internal";
  if (raw === "test_1") return "internal";
  if (raw === "bantico_internal") return "internal";

  return "none";
}

function planFromPriceId(value: unknown): BanticoPlanKey {
  const priceId = safeString(value);

  if (!priceId) return "none";

  if (STARTER_PRICE_IDS.includes(priceId)) return "starter";
  if (AGENCY_PRICE_IDS.includes(priceId)) return "agency";
  if (PRO_PRICE_IDS.includes(priceId)) return "pro";
  if (ENTERPRISE_PRICE_IDS.includes(priceId)) return "enterprise";
  if (INTERNAL_PRICE_IDS.includes(priceId)) return "internal";

  return "none";
}

function firstConcretePlan(plans: BanticoPlanKey[]): BanticoPlanKey {
  return plans.find((plan) => plan !== "none") || "none";
}

function resolvePlanFromBusinessBillingPlan(
  billingPlan: Record<string, unknown> | null
): BanticoPlanKey {
  if (!billingPlan) return "none";

  if (billingPlan.internalTest === true) return "internal";
  if (billingPlan.isInternal === true) return "internal";

  return firstConcretePlan([
    planFromAlias(billingPlan.planKey),
    planFromAlias(billingPlan.key),
    planFromAlias(billingPlan.id),
    planFromAlias(billingPlan.tier),
    planFromAlias(billingPlan.plan),
    planFromAlias(billingPlan.name),
    planFromAlias(billingPlan.productName),
    planFromAlias(billingPlan.nickname),
    planFromPriceId(billingPlan.stripePriceId),
    planFromPriceId(billingPlan.priceId),
    planFromPriceId(billingPlan.stripePrice),
  ]);
}

function resolvePlanFromStripeSubscription(
  stripeSubscription: Record<string, unknown> | null
): BanticoPlanKey {
  if (!stripeSubscription) return "none";

  if (stripeSubscription.internalTest === true) return "internal";
  if (stripeSubscription.isInternal === true) return "internal";

  return firstConcretePlan([
    planFromAlias(stripeSubscription.planKey),
    planFromAlias(stripeSubscription.key),
    planFromAlias(stripeSubscription.id),
    planFromAlias(stripeSubscription.tier),
    planFromAlias(stripeSubscription.plan),
    planFromAlias(stripeSubscription.name),
    planFromAlias(stripeSubscription.productName),
    planFromAlias(stripeSubscription.nickname),
    planFromPriceId(stripeSubscription.priceId),
    planFromPriceId(stripeSubscription.stripePriceId),
    planFromPriceId(stripeSubscription.stripePrice),
  ]);
}

function resolvePlanKey({
  billingPlan,
  stripeSubscription,
}: {
  billingPlan: Record<string, unknown> | null;
  stripeSubscription: Record<string, unknown> | null;
}): BanticoPlanKey {
  const fromBusiness = resolvePlanFromBusinessBillingPlan(billingPlan);

  if (fromBusiness !== "none") {
    return fromBusiness;
  }

  return resolvePlanFromStripeSubscription(stripeSubscription);
}

function getStatusValue(
  billingPlan: Record<string, unknown> | null,
  stripeSubscription: Record<string, unknown> | null
) {
  return (
    normalizeKey(billingPlan?.status) ||
    normalizeKey(billingPlan?.state) ||
    normalizeKey(stripeSubscription?.status) ||
    normalizeKey(stripeSubscription?.state)
  );
}

function getRawString(
  billingPlan: Record<string, unknown> | null,
  stripeSubscription: Record<string, unknown> | null,
  keys: string[]
) {
  for (const key of keys) {
    const billingValue = safeString(billingPlan?.[key]);
    if (billingValue) return billingValue;

    const stripeValue = safeString(stripeSubscription?.[key]);
    if (stripeValue) return stripeValue;
  }

  return "";
}

const BanticoBillingContext =
  createContext<BanticoBillingContextValue | null>(null);

export function BanticoBillingProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const platformChrome = usePlatformChrome() as unknown;

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [browserWorkspaceId, setBrowserWorkspaceId] = useState("");

  const [billingOwnerUid, setBillingOwnerUid] = useState("");
  const [ownerReady, setOwnerReady] = useState(false);

  const [businessData, setBusinessData] =
    useState<Record<string, unknown> | null>(null);

  const [stripeSubscription, setStripeSubscription] =
    useState<Record<string, unknown> | null>(null);

  const [businessLoaded, setBusinessLoaded] = useState(false);
  const [stripeLoaded, setStripeLoaded] = useState(false);

  const chromeWorkspaceId = useMemo(
    () => getPlatformWorkspaceId(platformChrome),
    [platformChrome]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const updateBrowserWorkspaceId = () => {
      setBrowserWorkspaceId(getWorkspaceIdFromBrowser());
    };

    updateBrowserWorkspaceId();

    window.addEventListener("popstate", updateBrowserWorkspaceId);
    window.addEventListener("storage", updateBrowserWorkspaceId);
    window.addEventListener("bantico:workspace-changed", updateBrowserWorkspaceId);
    window.addEventListener(
      "bantico:selectedWorkspaceChanged",
      updateBrowserWorkspaceId
    );
    window.addEventListener("bantico:scope-changed", updateBrowserWorkspaceId);

    const timer = window.setTimeout(updateBrowserWorkspaceId, 80);

    return () => {
      window.removeEventListener("popstate", updateBrowserWorkspaceId);
      window.removeEventListener("storage", updateBrowserWorkspaceId);
      window.removeEventListener(
        "bantico:workspace-changed",
        updateBrowserWorkspaceId
      );
      window.removeEventListener(
        "bantico:selectedWorkspaceChanged",
        updateBrowserWorkspaceId
      );
      window.removeEventListener("bantico:scope-changed", updateBrowserWorkspaceId);
      window.clearTimeout(timer);
    };
  }, [pathname]);

  useEffect(() => {
    if (!authReady) return;

    const authUid = authUser?.uid || "";

    if (!authUid) {
      setBillingOwnerUid("");
      setOwnerReady(true);
      return;
    }

    let cancelled = false;

    async function run() {
      setOwnerReady(false);

      const requestedWorkspaceId = chromeWorkspaceId || browserWorkspaceId;

      const ownerUid = await resolveBillingOwnerUid({
        authUid,
        requestedWorkspaceId,
      });

      if (!cancelled) {
        setBillingOwnerUid(ownerUid || authUid);
        setOwnerReady(true);
      }
    }

    void run();

    return () => {
      cancelled = true;
    };
  }, [authReady, authUser?.uid, chromeWorkspaceId, browserWorkspaceId]);

  useEffect(() => {
    if (!billingOwnerUid) {
      setBusinessData(null);
      setStripeSubscription(null);
      setBusinessLoaded(true);
      setStripeLoaded(true);
      return;
    }

    setBusinessLoaded(false);
    setStripeLoaded(false);

    const unsubscribeBusiness = onSnapshot(
      doc(db, "businesses", billingOwnerUid),
      (snapshot) => {
        setBusinessData(
          snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null
        );
        setBusinessLoaded(true);
      },
      (error) => {
        console.error("[BanticoBillingProvider] business listener error:", error);
        setBusinessData(null);
        setBusinessLoaded(true);
      }
    );

    const unsubscribeStripe = onSnapshot(
      doc(db, "stripeSubscriptions", billingOwnerUid),
      (snapshot) => {
        setStripeSubscription(
          snapshot.exists() ? (snapshot.data() as Record<string, unknown>) : null
        );
        setStripeLoaded(true);
      },
      (error) => {
        console.error("[BanticoBillingProvider] stripe listener error:", error);
        setStripeSubscription(null);
        setStripeLoaded(true);
      }
    );

    return () => {
      unsubscribeBusiness();
      unsubscribeStripe();
    };
  }, [billingOwnerUid]);

  const value = useMemo<BanticoBillingContextValue>(() => {
    const billingPlan = pickBillingPlanFromBusiness(businessData);

    const rawPlanKey = resolvePlanKey({
      billingPlan,
      stripeSubscription,
    });

    const status = getStatusValue(billingPlan, stripeSubscription);

    const state =
      normalizeKey(billingPlan?.state) ||
      normalizeKey(stripeSubscription?.state) ||
      status;

    const currentPeriodEnd =
      getRawString(billingPlan, stripeSubscription, [
        "currentPeriodEnd",
        "current_period_end",
        "periodEnd",
      ]) || null;

    const rawIsInternal = rawPlanKey === "internal";

    const hasActiveStatus =
      rawIsInternal || ACTIVE_SUBSCRIPTION_STATES.has(status || state);

    const periodValid = rawIsInternal || isCurrentPeriodValid(currentPeriodEnd);

    const isSubscribed =
      rawPlanKey !== "none" && hasActiveStatus && periodValid === true;

    const activePlanKey: BanticoPlanKey = isSubscribed ? rawPlanKey : "none";
    const limits = PLAN_LIMITS[activePlanKey];

    const isInternal = activePlanKey === "internal";
    const isEnterprise = activePlanKey === "enterprise";

    const getLimit = (feature: BillingFeatureKey) => {
      return limits[feature];
    };

    const canUse = (feature: BillingFeatureKey, currentUsage = 0) => {
      if (isInternal) return true;
      if (!isSubscribed) return false;

      const limit = limits[feature];

      if (limit === true) return true;
      if (limit === false) return false;
      if (limit === "unlimited") return true;
      if (limit === "custom") return true;

      if (typeof limit === "number") {
        return currentUsage < limit;
      }

      return Boolean(limit);
    };

    const isLimitReached = (feature: BillingFeatureKey, currentUsage = 0) => {
      if (isInternal) return false;
      if (!isSubscribed) return true;

      const limit = limits[feature];

      if (limit === "unlimited" || limit === "custom") return false;
      if (limit === true) return false;
      if (limit === false) return true;

      if (typeof limit === "number") {
        return currentUsage >= limit;
      }

      return false;
    };

    const getUpgradeMessage = (
      feature: BillingFeatureKey,
      currentUsage = 0
    ) => {
      if (!isSubscribed) {
        return "Bantico has no free plan. Choose a paid plan to create campaigns.";
      }

      const label = PLAN_LABELS[activePlanKey];
      const limit = limits[feature];

      if (feature === "activeCampaigns") {
        if (limit === "unlimited") {
          return `${label} includes unlimited active campaigns.`;
        }

        if (limit === "custom") {
          return `${label} includes custom active campaign limits.`;
        }

        return `Your ${label} plan includes ${limit} active campaigns. You currently have ${currentUsage}. Archive or delete one campaign, or upgrade to create more.`;
      }

      if (feature === "teamSeats") {
        if (limit === "unlimited") {
          return `${label} includes unlimited team seats.`;
        }

        if (limit === "custom") {
          return `${label} includes custom team seats.`;
        }

        return `Your ${label} plan includes ${limit} team seat${
          Number(limit) === 1 ? "" : "s"
        }. Upgrade to add more team members.`;
      }

      if (feature === "clientViewers") {
        if (limit === "unlimited") {
          return `${label} includes unlimited client viewers.`;
        }

        if (limit === "custom") {
          return `${label} includes custom client viewers.`;
        }

        return `Your ${label} plan includes ${limit} client viewer${
          Number(limit) === 1 ? "" : "s"
        }. Upgrade to add more clients.`;
      }

      if (feature === "historyDays") {
        if (limit === "unlimited") {
          return `${label} includes unlimited history.`;
        }

        if (limit === "custom") {
          return `${label} includes custom history.`;
        }

        return `Your ${label} plan includes ${limit} days of history. Upgrade for more history.`;
      }

      return `This feature is not included in your ${label} plan. Upgrade to unlock it.`;
    };

    return {
      loading: !authReady || !ownerReady || !businessLoaded || !stripeLoaded,
      billingOwnerUid,
      planKey: activePlanKey,
      planName: PLAN_LABELS[activePlanKey],
      status,
      state,
      isSubscribed,
      isInternal,
      isEnterprise,
      cancelAtPeriodEnd:
        billingPlan?.cancelAtPeriodEnd === true ||
        stripeSubscription?.cancelAtPeriodEnd === true,
      currentPeriodEnd,
      stripeCustomerId: getRawString(billingPlan, stripeSubscription, [
        "stripeCustomerId",
        "customerId",
      ]),
      stripeSubscriptionId: getRawString(billingPlan, stripeSubscription, [
        "stripeSubscriptionId",
        "subscriptionId",
      ]),
      stripePriceId: getRawString(billingPlan, stripeSubscription, [
        "stripePriceId",
        "priceId",
      ]),
      limits,
      rawBillingPlan: billingPlan,
      rawStripeSubscription: stripeSubscription,
      canUse,
      isLimitReached,
      getLimit,
      getUpgradeMessage,
    };
  }, [
    authReady,
    ownerReady,
    businessLoaded,
    stripeLoaded,
    billingOwnerUid,
    businessData,
    stripeSubscription,
  ]);

  return (
    <BanticoBillingContext.Provider value={value}>
      {children}
    </BanticoBillingContext.Provider>
  );
}

export function useBanticoBilling() {
  const context = useContext(BanticoBillingContext);

  if (!context) {
    throw new Error(
      "useBanticoBilling must be used inside BanticoBillingProvider"
    );
  }

  return context;
}