import "server-only";
import type Stripe from "stripe";
import { Timestamp, type DocumentReference } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";

export type BanticoPlan = "individual" | "team";
export type BanticoInterval = "month" | "year";

export type PriceConfig = {
  plan: BanticoPlan;
  interval: BanticoInterval;
  priceId: string;
};

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

export function getPriceConfig(
  plan: BanticoPlan,
  interval: BanticoInterval,
): PriceConfig {
  const table: Record<BanticoPlan, Record<BanticoInterval, string>> = {
    individual: {
      month: requiredEnv("STRIPE_PRICE_INDIVIDUAL_MONTHLY"),
      year: requiredEnv("STRIPE_PRICE_INDIVIDUAL_YEARLY"),
    },
    team: {
      month: requiredEnv("STRIPE_PRICE_TEAM_MONTHLY"),
      year: requiredEnv("STRIPE_PRICE_TEAM_YEARLY"),
    },
  };

  return { plan, interval, priceId: table[plan][interval] };
}

export function getPlanForPrice(priceId: string | null | undefined):
  | PriceConfig
  | null {
  if (!priceId) return null;

  const pairs: Array<[string, BanticoPlan, BanticoInterval]> = [
    [process.env.STRIPE_PRICE_INDIVIDUAL_MONTHLY ?? "", "individual", "month"],
    [process.env.STRIPE_PRICE_INDIVIDUAL_YEARLY ?? "", "individual", "year"],
    [process.env.STRIPE_PRICE_TEAM_MONTHLY ?? "", "team", "month"],
    [process.env.STRIPE_PRICE_TEAM_YEARLY ?? "", "team", "year"],
  ];

  const match = pairs.find(([id]) => id && id === priceId);
  return match
    ? { priceId: match[0], plan: match[1], interval: match[2] }
    : null;
}

export function idOf(
  value: string | { id: string } | null | undefined,
): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

export function subscriptionPeriodEnd(
  subscription: Stripe.Subscription,
): number | null {
  const ends = subscription.items.data
    .map((item) => item.current_period_end)
    .filter((value): value is number => typeof value === "number" && value > 0);

  if (typeof subscription.trial_end === "number" && subscription.trial_end > 0) {
    ends.push(subscription.trial_end);
  }

  return ends.length ? Math.max(...ends) : null;
}

export function subscriptionPriceId(
  subscription: Stripe.Subscription,
): string | null {
  return subscription.items.data[0]?.price?.id ?? null;
}

export function subscriptionAllowsAccess(status: Stripe.Subscription.Status): boolean {
  return status === "active" || status === "trialing";
}

export function unixToTimestamp(seconds: number | null | undefined) {
  return typeof seconds === "number" && seconds > 0
    ? Timestamp.fromMillis(seconds * 1000)
    : null;
}

export type ResolveWorkspaceArgs = {
  workspaceId?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
};

/**
 * Finds the Bantico workspace that owns this Stripe customer/subscription.
 * Metadata is preferred; stored Stripe IDs are the fallback.
 */
export async function resolveWorkspaceRef({
  workspaceId,
  customerId,
  subscriptionId,
}: ResolveWorkspaceArgs): Promise<DocumentReference | null> {
  if (workspaceId) {
    const ref = adminDb.collection("workspaces").doc(workspaceId);
    const snap = await ref.get();
    if (snap.exists) return ref;
  }

  if (subscriptionId) {
    const query = await adminDb
      .collection("workspaces")
      .where("billing.stripeSubscriptionId", "==", subscriptionId)
      .limit(1)
      .get();
    if (!query.empty) return query.docs[0].ref;
  }

  if (customerId) {
    const query = await adminDb
      .collection("workspaces")
      .where("billing.stripeCustomerId", "==", customerId)
      .limit(1)
      .get();
    if (!query.empty) return query.docs[0].ref;
  }

  return null;
}

/** Current Stripe API uses invoice.parent.subscription_details.subscription.
 * The legacy invoice.subscription field is included as a compatibility fallback.
 */
export function invoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const raw = invoice as Stripe.Invoice & {
    subscription?: string | { id: string } | null;
    parent?: {
      subscription_details?: {
        subscription?: string | { id: string } | null;
        metadata?: Record<string, string> | null;
      } | null;
    } | null;
  };

  return (
    idOf(raw.parent?.subscription_details?.subscription) ??
    idOf(raw.subscription) ??
    null
  );
}

export function invoiceSubscriptionMetadata(
  invoice: Stripe.Invoice,
): Record<string, string> {
  const raw = invoice as Stripe.Invoice & {
    parent?: {
      subscription_details?: {
        metadata?: Record<string, string> | null;
      } | null;
    } | null;
    subscription_details?: {
      metadata?: Record<string, string> | null;
    } | null;
  };

  return (
    raw.parent?.subscription_details?.metadata ??
    raw.subscription_details?.metadata ??
    {}
  );
}
