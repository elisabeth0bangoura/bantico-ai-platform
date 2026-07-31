// app/api/stripe/chart-payments/route.ts

import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { getAdminAuth } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function pickString(...values: any[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function round2(n: number) {
  return Number(n.toFixed(2));
}

function normalizeCountryCode(value: string) {
  const code = String(value || "")
    .trim()
    .toUpperCase();

  return /^[A-Z]{2}$/.test(code) ? code : "";
}

function getChargeFeeAmount(charge: Stripe.Charge): number {
  const bt = charge.balance_transaction;
  if (!bt || typeof bt === "string") return 0;
  return Number(bt.fee ?? 0) / 100;
}

function getChargeNetAmount(charge: Stripe.Charge): number {
  const bt = charge.balance_transaction;

  if (!bt || typeof bt === "string") {
    return Number(charge.amount ?? 0) / 100;
  }

  return Number(bt.net ?? 0) / 100;
}

function getChargeGrossAmount(charge: Stripe.Charge): number {
  return Number(charge.amount ?? 0) / 100;
}

async function fetchAllCharges(
  stripe: Stripe,
  createdGte?: number,
  createdLte?: number
): Promise<Stripe.Charge[]> {
  const all: Stripe.Charge[] = [];
  let startingAfter: string | undefined;

  while (true) {
    const params: Stripe.ChargeListParams = {
      limit: 100,
      expand: ["data.balance_transaction"],
      ...(createdGte || createdLte
        ? {
            created: {
              ...(createdGte ? { gte: createdGte } : {}),
              ...(createdLte ? { lte: createdLte } : {}),
            },
          }
        : {}),
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    };

    const page = await stripe.charges.list(params);

    all.push(...page.data);

    if (!page.has_more || page.data.length === 0) break;

    startingAfter = page.data[page.data.length - 1].id;

    if (all.length >= 5000) break;
  }

  return all;
}

async function fetchAllInvoices(stripe: Stripe): Promise<Stripe.Invoice[]> {
  const all: Stripe.Invoice[] = [];
  let startingAfter: string | undefined;

  while (true) {
    const page = await stripe.invoices.list({
      limit: 100,
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });

    all.push(...page.data);

    if (!page.has_more || page.data.length === 0) break;

    startingAfter = page.data[page.data.length - 1].id;

    if (all.length >= 5000) break;
  }

  return all;
}

async function fetchAllSubscriptions(
  stripe: Stripe
): Promise<Stripe.Subscription[]> {
  const all: Stripe.Subscription[] = [];
  let startingAfter: string | undefined;

  while (true) {
    const page = await stripe.subscriptions.list({
      status: "all",
      limit: 100,
      expand: ["data.items.data.price"],
      ...(startingAfter ? { starting_after: startingAfter } : {}),
    });

    all.push(...page.data);

    if (!page.has_more || page.data.length === 0) break;

    startingAfter = page.data[page.data.length - 1].id;

    if (all.length >= 5000) break;
  }

  return all;
}

function pickCountryFromCharge(charge: Stripe.Charge): string {
  const metadata = charge.metadata ?? {};
  const billing = charge.billing_details;
  const shipping = charge.shipping;
  const pm = charge.payment_method_details as
    | Stripe.Charge.PaymentMethodDetails
    | null
    | undefined;

  const fromMetadata = normalizeCountryCode(
    pickString(
      metadata.countryCode,
      metadata.country_code,
      metadata.visitorCountryCode,
      metadata.visitor_country_code,
      metadata.geoCountryCode,
      metadata.geo_country_code
    )
  );

  if (fromMetadata) return fromMetadata;

  const fromBilling = normalizeCountryCode(
    pickString(billing?.address?.country)
  );

  if (fromBilling) return fromBilling;

  const fromShipping = normalizeCountryCode(
    pickString(shipping?.address?.country)
  );

  if (fromShipping) return fromShipping;

  if (pm?.type === "card") {
    const fromCard = normalizeCountryCode(pickString(pm.card?.country));
    if (fromCard) return fromCard;
  }

  return "";
}

async function pickCountryWithCustomerFallback(
  stripe: Stripe,
  charge: Stripe.Charge,
  customerCountryCache: Map<string, string>
): Promise<string> {
  const direct = pickCountryFromCharge(charge);
  if (direct) return direct;

  const customerId =
    typeof charge.customer === "string" ? charge.customer.trim() : "";

  if (!customerId) return "";

  if (customerCountryCache.has(customerId)) {
    return customerCountryCache.get(customerId)!;
  }

  try {
    const customer = await stripe.customers.retrieve(customerId);

    if (!customer || customer.deleted) {
      customerCountryCache.set(customerId, "");
      return "";
    }

    const fromCustomer = normalizeCountryCode(
      pickString(customer.address?.country, customer.shipping?.address?.country)
    );

    customerCountryCache.set(customerId, fromCustomer);
    return fromCustomer;
  } catch {
    customerCountryCache.set(customerId, "");
    return "";
  }
}

function subscriptionCountsAsCurrent(sub: Stripe.Subscription): boolean {
  const status = String(sub.status ?? "").toLowerCase();

  return (
    status === "active" ||
    status === "trialing" ||
    status === "past_due" ||
    status === "unpaid"
  );
}

function subscriptionItemToMonthlyAmount(item: Stripe.SubscriptionItem): number {
  const price = item.price;
  const recurring = price?.recurring;
  const quantity = Math.max(1, item.quantity ?? 1);
  const unitAmount = Number(price?.unit_amount ?? 0) / 100;

  if (!recurring || !unitAmount) return 0;

  const interval = recurring.interval;
  const intervalCount = Math.max(1, recurring.interval_count ?? 1);
  const gross = unitAmount * quantity;

  if (interval === "day") return (gross / intervalCount) * 30;
  if (interval === "week") return (gross / intervalCount) * (52 / 12);
  if (interval === "month") return gross / intervalCount;
  if (interval === "year") return gross / (12 * intervalCount);

  return 0;
}

function subscriptionToMonthlyAmount(sub: Stripe.Subscription): number {
  return round2(
    sub.items.data.reduce((sum, item) => {
      return sum + subscriptionItemToMonthlyAmount(item);
    }, 0)
  );
}

async function getSubscriptionSnapshot(stripe: Stripe) {
  const allSubscriptions = await fetchAllSubscriptions(stripe);

  const currentSubscriptions = allSubscriptions.filter(
    subscriptionCountsAsCurrent
  );

  const customerIds = new Set<string>();
  let currentSubscriptionRevenue = 0;

  const statusCounts: Record<string, number> = {};

  for (const sub of allSubscriptions) {
    const status = String(sub.status ?? "unknown").toLowerCase();
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  }

  for (const sub of currentSubscriptions) {
    const customerId =
      typeof sub.customer === "string" && sub.customer.trim()
        ? sub.customer.trim()
        : sub.id;

    customerIds.add(customerId);
    currentSubscriptionRevenue += subscriptionToMonthlyAmount(sub);
  }

  return {
    allSubscriptions,
    currentSubscriptionRevenue: round2(currentSubscriptionRevenue),
    activeSubscribers: customerIds.size,
    subscriptionDebug: {
      totalSubscriptions: allSubscriptions.length,
      countedSubscriptions: currentSubscriptions.length,
      statusCounts,
    },
  };
}

function getRecentFailedPaymentsBlocker(
  invoices: Stripe.Invoice[],
  nowMs = Date.now()
) {
  const last30dSec = Math.floor((nowMs - 30 * 24 * 60 * 60 * 1000) / 1000);

  const failedInvoices = invoices.filter((invoice) => {
    const status = String(invoice.status ?? "").toLowerCase();

    if ((invoice.created ?? 0) < last30dSec) return false;

    if (status === "paid" || status === "void" || status === "draft") {
      return false;
    }

    if ((invoice.amount_remaining ?? 0) <= 0) return false;
    if ((invoice.attempt_count ?? 0) < 1) return false;

    return true;
  });

  const failedPaymentsAmount = round2(
    failedInvoices.reduce((sum, invoice) => {
      return sum + Number(invoice.amount_remaining ?? 0) / 100;
    }, 0)
  );

  return {
    failedPaymentsAmount,
    failedPaymentsCount: failedInvoices.length,
  };
}

function getRecentMonthlyChurnBlocker(
  subscriptions: Stripe.Subscription[],
  nowMs = Date.now()
) {
  const last30dSec = Math.floor((nowMs - 30 * 24 * 60 * 60 * 1000) / 1000);

  const churned = subscriptions.filter((sub) => {
    const status = String(sub.status ?? "").toLowerCase();
    const endedAt = Number(sub.canceled_at ?? sub.ended_at ?? 0);

    if (!endedAt || endedAt < last30dSec) return false;

    return (
      status === "canceled" ||
      status === "unpaid" ||
      status === "incomplete_expired"
    );
  });

  const monthlyChurnAmount = round2(
    churned.reduce((sum, sub) => {
      return sum + subscriptionToMonthlyAmount(sub);
    }, 0)
  );

  return {
    monthlyChurnAmount,
    monthlyChurnCount: churned.length,
  };
}

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization") ?? "";
    const bearer = authHeader.startsWith("Bearer ")
      ? authHeader.slice(7)
      : "";

    if (!bearer) {
      return NextResponse.json(
        { error: "Missing auth token" },
        { status: 401 }
      );
    }

    const adminAuth = getAdminAuth();
    await adminAuth.verifyIdToken(bearer);

    const stripeKey = process.env.STRIPE_SECRET_KEY?.trim();

    if (!stripeKey) {
      return NextResponse.json(
        { error: "Missing STRIPE_SECRET_KEY" },
        { status: 400 }
      );
    }

    const stripe = new Stripe(stripeKey);

    const url = new URL(req.url);

    const gteParam = url.searchParams.get("created_gte");
    const lteParam = url.searchParams.get("created_lte");

    const createdGte = gteParam ? Number(gteParam) : undefined;
    const createdLte = lteParam ? Number(lteParam) : undefined;

    const [allCharges, allInvoices, subscriptionSnapshot] = await Promise.all([
      fetchAllCharges(stripe, createdGte, createdLte),
      fetchAllInvoices(stripe),
      getSubscriptionSnapshot(stripe),
    ]);

    const customerCountryCache = new Map<string, string>();

    const succeededCharges = allCharges.filter((charge) => {
      return charge.paid && charge.status === "succeeded";
    });

    const nowMs = Date.now();
    const last30dMs = nowMs - 30 * 24 * 60 * 60 * 1000;

    const succeededCharges30d = succeededCharges.filter((charge) => {
      return charge.created * 1000 >= last30dMs;
    });

    const payments = await Promise.all(
      succeededCharges.map(async (charge) => {
        const metadata = charge.metadata ?? {};
        const billing = charge.billing_details;

        const countryCode = await pickCountryWithCustomerFallback(
          stripe,
          charge,
          customerCountryCache
        );

        const grossAmount = round2(getChargeGrossAmount(charge));
        const feeAmount = round2(getChargeFeeAmount(charge));
        const netAmount = round2(getChargeNetAmount(charge));

        return {
          id: charge.id,
          createdAt: new Date(charge.created * 1000).toISOString(),

          amount: grossAmount,
          grossAmount,
          feeAmount,
          netAmount,

          currency: String(charge.currency ?? "usd").toUpperCase(),
          status: charge.status ?? "succeeded",

          stripeCustomerId:
            typeof charge.customer === "string" ? charge.customer : "",

          source: pickString(
            metadata.source,
            metadata.utmSource,
            metadata.utm_source,
            metadata.referrer
          ),

          referrer: pickString(metadata.referrer),
          utmSource: pickString(metadata.utmSource, metadata.utm_source),

          city: pickString(metadata.city, billing?.address?.city),
          countryCode,
          browser: pickString(metadata.browser),

          customerName: pickString(metadata.customerName, billing?.name),
          customerEmail: pickString(metadata.customerEmail, billing?.email),
        };
      })
    );

    const totalGrossRevenue = round2(
      succeededCharges.reduce((sum, charge) => {
        return sum + getChargeGrossAmount(charge);
      }, 0)
    );

    const totalStripeFees = round2(
      succeededCharges.reduce((sum, charge) => {
        return sum + getChargeFeeAmount(charge);
      }, 0)
    );

    const totalNetRevenue = round2(
      succeededCharges.reduce((sum, charge) => {
        return sum + getChargeNetAmount(charge);
      }, 0)
    );

    const last30dGrossRevenue = round2(
      succeededCharges30d.reduce((sum, charge) => {
        return sum + getChargeGrossAmount(charge);
      }, 0)
    );

    const last30dStripeFees = round2(
      succeededCharges30d.reduce((sum, charge) => {
        return sum + getChargeFeeAmount(charge);
      }, 0)
    );

    const last30dNetRevenue = round2(
      succeededCharges30d.reduce((sum, charge) => {
        return sum + getChargeNetAmount(charge);
      }, 0)
    );

    const failedPayments = getRecentFailedPaymentsBlocker(allInvoices, nowMs);

    const churn = getRecentMonthlyChurnBlocker(
      subscriptionSnapshot.allSubscriptions,
      nowMs
    );

    return NextResponse.json({
      payments,

      currentSubscriptionRevenue:
        subscriptionSnapshot.currentSubscriptionRevenue,
      activeSubscribers: subscriptionSnapshot.activeSubscribers,
      subscriptionDebug: subscriptionSnapshot.subscriptionDebug,

      totalGrossRevenue,
      totalStripeFees,
      totalNetRevenue,

      last30dGrossRevenue,
      last30dStripeFees,
      last30dNetRevenue,

      blockers: {
        failedPaymentsAmount: failedPayments.failedPaymentsAmount,
        failedPaymentsCount: failedPayments.failedPaymentsCount,
        monthlyChurnAmount: churn.monthlyChurnAmount,
        monthlyChurnCount: churn.monthlyChurnCount,
      },
    });
  } catch (error: any) {
    console.error("chart-payments route error:", error);

    return NextResponse.json(
      { error: error?.message ?? "Unknown server error" },
      { status: 500 }
    );
  }
}