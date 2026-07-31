export type BanticoPlanKey =
  | "none"
  | "starter"
  | "agency"
  | "pro"
  | "enterprise"
  | "internal";

export type BanticoSubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "canceled"
  | "incomplete"
  | "unpaid"
  | "inactive"
  | "unknown";

export type BanticoFeature =
  | "campaignTracking"
  | "visitorIdentification"
  | "leadJourneys"
  | "alerts"
  | "companyIdentification"
  | "connectedRevenue"
  | "clientPortal"
  | "realtimeClientPresence"
  | "prioritySupport"
  | "whiteLabel"
  | "sharedReporting"
  | "exports"
  | "campaignComparisons"
  | "dedicatedSupport"
  | "sso"
  | "sla"
  | "customIntegrations"
  | "unlimitedClientWorkspaces";

export type BanticoPlanLimits = {
  activeCampaigns: number | null;
  teamSeats: number | null;
  clientViewers: number | null;
  historyDays: number | null;
  clientWorkspaces: number | null;
};

export type BanticoPlanConfig = {
  key: BanticoPlanKey;
  name: string;
  publicName: string;
  priceLabel: string;
  isPublic: boolean;
  isPaid: boolean;
  isInternal: boolean;
  limits: BanticoPlanLimits;
  features: Record<BanticoFeature, boolean>;
};

const baseFeatures: Record<BanticoFeature, boolean> = {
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
  sharedReporting: false,
  exports: false,
  campaignComparisons: false,
  dedicatedSupport: false,
  sso: false,
  sla: false,
  customIntegrations: false,
  unlimitedClientWorkspaces: false,
};

const starterFeatures: Record<BanticoFeature, boolean> = {
  ...baseFeatures,
  campaignTracking: true,
  visitorIdentification: true,
  leadJourneys: true,
  alerts: true,
  companyIdentification: true,
  connectedRevenue: true,
};

const agencyFeatures: Record<BanticoFeature, boolean> = {
  ...starterFeatures,
  clientPortal: true,
  realtimeClientPresence: true,
  prioritySupport: true,
};

const proFeatures: Record<BanticoFeature, boolean> = {
  ...agencyFeatures,
  whiteLabel: true,
  sharedReporting: true,
  exports: true,
  campaignComparisons: true,
  dedicatedSupport: true,
};

const enterpriseFeatures: Record<BanticoFeature, boolean> = {
  ...proFeatures,
  sso: true,
  sla: true,
  customIntegrations: true,
  unlimitedClientWorkspaces: true,
};

export const BANTICO_PLANS: Record<BanticoPlanKey, BanticoPlanConfig> = {
  none: {
    key: "none",
    name: "No active plan",
    publicName: "No active plan",
    priceLabel: "No access",
    isPublic: false,
    isPaid: false,
    isInternal: false,
    limits: {
      activeCampaigns: 0,
      teamSeats: 0,
      clientViewers: 0,
      historyDays: 0,
      clientWorkspaces: 0,
    },
    features: baseFeatures,
  },

  starter: {
    key: "starter",
    name: "Starter",
    publicName: "Starter",
    priceLabel: "$79/mo",
    isPublic: true,
    isPaid: true,
    isInternal: false,
    limits: {
      activeCampaigns: 3,
      teamSeats: 1,
      clientViewers: 1,
      historyDays: 90,
      clientWorkspaces: 1,
    },
    features: starterFeatures,
  },

  agency: {
    key: "agency",
    name: "Agency",
    publicName: "Agency",
    priceLabel: "$149/mo",
    isPublic: true,
    isPaid: true,
    isInternal: false,
    limits: {
      activeCampaigns: 10,
      teamSeats: 3,
      clientViewers: null,
      historyDays: 365,
      clientWorkspaces: 10,
    },
    features: agencyFeatures,
  },

  pro: {
    key: "pro",
    name: "Pro",
    publicName: "Pro",
    priceLabel: "$249/mo",
    isPublic: true,
    isPaid: true,
    isInternal: false,
    limits: {
      activeCampaigns: null,
      teamSeats: 10,
      clientViewers: null,
      historyDays: null,
      clientWorkspaces: null,
    },
    features: proFeatures,
  },

  enterprise: {
    key: "enterprise",
    name: "Enterprise",
    publicName: "Enterprise",
    priceLabel: "Contact us",
    isPublic: true,
    isPaid: true,
    isInternal: false,
    limits: {
      activeCampaigns: null,
      teamSeats: null,
      clientViewers: null,
      historyDays: null,
      clientWorkspaces: null,
    },
    features: enterpriseFeatures,
  },

  internal: {
    key: "internal",
    name: "Internal",
    publicName: "Internal",
    priceLabel: "Internal",
    isPublic: false,
    isPaid: true,
    isInternal: true,
    limits: {
      activeCampaigns: null,
      teamSeats: null,
      clientViewers: null,
      historyDays: null,
      clientWorkspaces: null,
    },
    features: enterpriseFeatures,
  },
};

export const PUBLIC_BANTICO_PLANS = [
  BANTICO_PLANS.starter,
  BANTICO_PLANS.agency,
  BANTICO_PLANS.pro,
  BANTICO_PLANS.enterprise,
];

export function normalizeBanticoPlanKey(value: unknown): BanticoPlanKey {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/-/g, "_");

  if (raw === "starter") return "starter";
  if (raw === "agency") return "agency";
  if (raw === "pro") return "pro";
  if (raw === "professional") return "pro";
  if (raw === "enterprise") return "enterprise";
  if (raw === "internal") return "internal";
  if (raw === "bantico_internal") return "internal";
  if (raw === "team_internal") return "internal";

  return "none";
}

export function normalizeBanticoSubscriptionStatus(
  value: unknown
): BanticoSubscriptionStatus {
  const raw = String(value ?? "")
    .trim()
    .toLowerCase();

  if (raw === "active") return "active";
  if (raw === "trialing") return "trialing";
  if (raw === "past_due") return "past_due";
  if (raw === "canceled" || raw === "cancelled") return "canceled";
  if (raw === "incomplete") return "incomplete";
  if (raw === "unpaid") return "unpaid";
  if (raw === "inactive") return "inactive";

  return "unknown";
}

export function isSubscriptionUsable({
  planKey,
  status,
}: {
  planKey: BanticoPlanKey;
  status: BanticoSubscriptionStatus;
}) {
  if (planKey === "internal") return true;

  return (
    planKey !== "none" &&
    (status === "active" || status === "trialing" || status === "past_due")
  );
}

export function isUnlimited(limit: number | null) {
  return limit === null;
}

export function isWithinLimit({
  current,
  limit,
}: {
  current: number;
  limit: number | null;
}) {
  if (limit === null) return true;
  return current < limit;
}

export function getRemainingLimit({
  current,
  limit,
}: {
  current: number;
  limit: number | null;
}) {
  if (limit === null) return null;
  return Math.max(0, limit - current);
}

export function getHistoryStartDate(historyDays: number | null) {
  if (historyDays === null) return null;
  if (historyDays <= 0) return new Date();

  const date = new Date();
  date.setDate(date.getDate() - historyDays);
  return date;
}