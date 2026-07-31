import Stripe from "stripe";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { getAdminAuth, getAdminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type StripeMode = "live";
type PlanId = "test" | "starter" | "agency" | "pro";
type PriceCycle = "monthly" | "yearly";
type BillingCycle = "monthly" | "annually";
type BillingCycleInput = "monthly" | "yearly" | "annually";

type CheckoutBody = {
  tier?: PlanId;
  billingCycle?: BillingCycleInput;
  successPath?: string;
  cancelPath?: string;
  visitorId?: string;
  campaignId?: string;
  linkId?: string;
  sessionId?: string;
};

type PlanConfig = {
  id: PlanId;
  name: string;
  monthlyCredits: number;
  monthlyUsd: number;
  aiPrompts: number;
  projectsCount: number;
  seatsCount: number;
  projects: string;
  seats: string;
  aiChecks: string;
  internalTest?: boolean;
};

type PhoneAddon = {
  selected: string;
  cents: number;
  currency: string;
  label: string;
};

type OnboardingSelectionsDoc = {
  number?: {
    selected?: string;
    status?: string;
    country?: string;
    inventoryType?: string;
    monthlyTotal?: {
      amount?: number | string;
      currency?: string;
    };
  };
};

const STRIPE_MODE: StripeMode = "live";
const YEARLY_DISCOUNT_PCT = 20;

const PLAN_CONFIGS: Record<PlanId, PlanConfig> = {
  test: {
    id: "test",
    name: "Test_1",
    monthlyCredits: 1,
    monthlyUsd: 1,
    aiPrompts: 1,
    projectsCount: 1,
    seatsCount: 1,
    projects: "1 test project",
    seats: "1 test seat",
    aiChecks: "Production webhook test",
    internalTest: true,
  },
  starter: {
    id: "starter",
    name: "Starter",
    monthlyCredits: 3,
    monthlyUsd: 79,
    aiPrompts: 3,
    projectsCount: 1,
    seatsCount: 1,
    projects: "3 active campaigns",
    seats: "1 team seat",
    aiChecks: "Instant lead alerts — email",
  },
  agency: {
    id: "agency",
    name: "Agency",
    monthlyCredits: 10,
    monthlyUsd: 149,
    aiPrompts: 10,
    projectsCount: 3,
    seatsCount: 3,
    projects: "10 active campaigns",
    seats: "3 team seats",
    aiChecks: "Slack + email alerts",
  },
  pro: {
    id: "pro",
    name: "Pro",
    monthlyCredits: 999,
    monthlyUsd: 249,
    aiPrompts: 999,
    projectsCount: 999,
    seatsCount: 10,
    projects: "Unlimited campaigns",
    seats: "10 team seats",
    aiChecks: "Slack + email alerts",
  },
};

function getRequiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing env var: ${name}`);
  return value;
}

function getStripeSecretKey(): string {
  return getRequiredEnv("STRIPE_SECRET_KEY_LIVE");
}

function getStripeClient(): Stripe {
  return new Stripe(getStripeSecretKey(), {
    apiVersion: "2026-02-25.clover" as Stripe.LatestApiVersion,
  });
}

function isPlanId(value: unknown): value is PlanId {
  return (
    value === "test" ||
    value === "starter" ||
    value === "agency" ||
    value === "pro"
  );
}

function normalizeBillingCycle(input: BillingCycleInput | undefined): {
  priceCycle: PriceCycle;
  billingCycle: BillingCycle;
} {
  if (input === "yearly" || input === "annually") {
    return { priceCycle: "yearly", billingCycle: "annually" };
  }
  return { priceCycle: "monthly", billingCycle: "monthly" };
}

function priceEnvName(plan: PlanId, cycle: PriceCycle): string {
  if (plan === "test") return "STRIPE_LIVE_PRICE_TEST_MONTHLY";
  return `STRIPE_LIVE_PRICE_${plan.toUpperCase()}_${cycle.toUpperCase()}`;
}

function getPriceId(plan: PlanId, cycle: PriceCycle): string {
  return getRequiredEnv(priceEnvName(plan, cycle));
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str.length ? str : null;
}

function metadataValue(value: unknown): string {
  return normalizeOptionalString(value) || "";
}

function toCents(amount: unknown): number | null {
  const n =
    typeof amount === "number"
      ? amount
      : typeof amount === "string"
        ? parseFloat(amount)
        : NaN;
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.round(n * 100));
}

function normalizeRelativePath(value: unknown, fallback: string): string {
  const raw = normalizeOptionalString(value);
  if (!raw) return fallback;
  if (raw.startsWith("http://") || raw.startsWith("https://")) {
    try {
      const url = new URL(raw);
      return `${url.pathname}${url.search}${url.hash}`;
    } catch {
      return fallback;
    }
  }
  return raw.startsWith("/") ? raw : `/${raw}`;
}

function baseUrl(req: Request): string {
  const origin = req.headers.get("origin")?.trim().replace(/\/$/, "") || "";
  const isLocalOrigin = origin.includes("localhost") || origin.includes("127.0.0.1");
  if (isLocalOrigin) return origin;
  const fromEnv =
    process.env.APP_URL ||
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_SITE_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  if (origin) return origin;
  return "https://app.bantico.com";
}

async function requireAuthContext(req: Request): Promise<{ uid: string; email: string | null }> {
  const authHeader = req.headers.get("authorization") || "";
  const match = authHeader.match(/^Bearer (.+)$/);
  if (!match) throw new Error("Missing Authorization Bearer token");
  const decoded = await getAdminAuth().verifyIdToken(match[1]);
  return {
    uid: decoded.uid,
    email: typeof decoded.email === "string" ? decoded.email : null,
  };
}

async function getPhoneAddon(uid: string): Promise<PhoneAddon | null> {
  const db = getAdminDb();
  const selSnap = await db.doc(`onboardingSelections/${uid}`).get();
  if (!selSnap.exists) return null;

  const data = (selSnap.data() || {}) as OnboardingSelectionsDoc;
  const number = data.number;
  const selected = String(number?.selected || "").trim();
  const status = String(number?.status || "").trim();
  if (!selected) return null;

  const terminalStatuses = new Set(["active", "provisioned", "purchased", "paid", "completed"]);
  if (status && terminalStatuses.has(status)) return null;

  const cents = toCents(number?.monthlyTotal?.amount);
  const currency = String(number?.monthlyTotal?.currency || "usd").toLowerCase();
  if (cents == null || cents <= 0) return null;

  const country = String(number?.country || "").toUpperCase();
  const inventoryType = String(number?.inventoryType || "");

  return {
    selected,
    cents,
    currency,
    label: `WhatsApp Business Number Subscription (${selected})${country ? ` - ${country}` : ""}${inventoryType ? ` - ${inventoryType}` : ""}`,
  };
}

function buildPlanPayload(params: {
  plan: PlanConfig;
  billingCycle: BillingCycle;
  stripePriceId: string;
  checkoutSessionId: string;
  visitorId: string | null;
  campaignId: string | null;
  linkId: string | null;
  sessionId: string | null;
}) {
  const { plan, billingCycle, stripePriceId, checkoutSessionId, visitorId, campaignId, linkId, sessionId } = params;

  const yearlyMonthlyUsd = Math.round(plan.monthlyUsd * (1 - YEARLY_DISCOUNT_PCT / 100));

  return {
    id: plan.id,
    planKey: plan.id,
    name: plan.name,
    monthlyCredits: plan.monthlyCredits,
    monthlyCreditsPerMonth: plan.monthlyCredits,
    trackedVisitorLimitPerMonth: plan.monthlyCredits,
    monthlyTrackingLimit: plan.monthlyCredits,
    aiPromptLimitPerMonth: plan.aiPrompts,
    aiPromptCheckFrequency: "weekly",
    projects: plan.projects,
    projectsCount: plan.projectsCount,
    seats: plan.seats,
    seatsCount: plan.seatsCount,
    aiChecks: plan.aiChecks,
    monthlyUsd: plan.monthlyUsd,
    yearlyMonthlyUsd,
    yearlyUsd: yearlyMonthlyUsd * 12,
    billingCycle,
    stripeMode: STRIPE_MODE,
    stripePriceId,
    internalTest: plan.internalTest === true,
    state: "checkout_created",
    status: "checkout_created",
    checkoutSessionId,
    checkoutStartedAt: FieldValue.serverTimestamp(),
    checkoutUpdatedAt: FieldValue.serverTimestamp(),
    visitorId,
    campaignId,
    linkId,
    sessionId,
    selectedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };
}

export async function POST(req: Request) {
  try {
    const stripe = getStripeClient();
    const { uid, email } = await requireAuthContext(req);
    const body = (await req.json().catch(() => ({}))) as CheckoutBody;
    const tier = body.tier;

    if (!isPlanId(tier)) {
      throw new Error("Missing or invalid tier. Use test, starter, agency, or pro.");
    }

    const plan = PLAN_CONFIGS[tier];
    const normalized = normalizeBillingCycle(body.billingCycle);
    const priceCycle: PriceCycle = tier === "test" ? "monthly" : normalized.priceCycle;
    const billingCycle: BillingCycle = tier === "test" ? "monthly" : normalized.billingCycle;

    const visitorId = normalizeOptionalString(body.visitorId);
    const campaignId = normalizeOptionalString(body.campaignId);
    const linkId = normalizeOptionalString(body.linkId);
    const trackingSessionId = normalizeOptionalString(body.sessionId);

    const successPath = normalizeRelativePath(body.successPath, "/dashboard");
    const cancelPath = normalizeRelativePath(body.cancelPath, "/signup/select-subscription-tier");

    const app = baseUrl(req);
    const planPrice = getPriceId(tier, priceCycle);
    const activePriceEnvName = priceEnvName(tier, priceCycle);
    const addon = tier === "test" ? null : await getPhoneAddon(uid);

    console.log("[stripe create-checkout] using LIVE price", {
      stripeMode: STRIPE_MODE,
      tier,
      priceCycle,
      priceEnvName: activePriceEnvName,
      planPrice,
      app,
      internalTest: plan.internalTest === true,
    });

    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      { price: planPrice, quantity: 1 },
    ];

    if (addon) {
      lineItems.push({
        price_data: {
          currency: addon.currency,
          unit_amount: addon.cents,
          recurring: { interval: "month" },
          product_data: { name: addon.label },
        },
        quantity: 1,
      });
    }

    const yearlyCashRevenue = Math.round(plan.monthlyUsd * (1 - YEARLY_DISCOUNT_PCT / 100)) * 12;

    const metadata: Record<string, string> = {
      uid,
      firebaseUid: uid,
      tier,
      planKey: tier,
      billingCycle,
      stripeMode: STRIPE_MODE,
      priceEnvName: activePriceEnvName,
      priceId: planPrice,
      monthlyPrice: String(plan.monthlyUsd),
      mrrRevenue: String(plan.monthlyUsd),
      cashRevenue: billingCycle === "monthly" ? String(plan.monthlyUsd) : String(yearlyCashRevenue),
      internalTest: plan.internalTest === true ? "true" : "false",
      phoneSelected: addon?.selected || "",
      visitorId: metadataValue(visitorId),
      bntCampaignId: metadataValue(campaignId),
      bntLinkId: metadataValue(linkId),
      bntSessionId: metadataValue(trackingSessionId),
    };

    const successUrl = `${app}${successPath}${successPath.includes("?") ? "&" : "?"}paid=1&session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${app}${cancelPath}`;

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: lineItems,
      client_reference_id: uid,
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata,
      subscription_data: { metadata },
      allow_promotion_codes: true,
      ...(email ? { customer_email: email } : {}),
    });

    if (!session.url) throw new Error("Stripe did not return a checkout URL.");

    const db = getAdminDb();

    const planPayload = buildPlanPayload({
      plan,
      billingCycle,
      stripePriceId: planPrice,
      checkoutSessionId: session.id,
      visitorId,
      campaignId,
      linkId,
      sessionId: trackingSessionId,
    });

    const onboardingPayload: Record<string, unknown> = {
      updatedAt: FieldValue.serverTimestamp(),
      billing: { plan: planPayload },
    };

    if (addon) {
      onboardingPayload["number.status"] = "checkout_created";
      onboardingPayload["number.checkoutSessionId"] = session.id;
      onboardingPayload["number.updatedAt"] = FieldValue.serverTimestamp();
    }

    await Promise.all([
      db.doc(`businesses/${uid}`).set(
        { billing: { plan: planPayload }, updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      ),
      db.doc(`onboardingSelections/${uid}`).set(onboardingPayload, { merge: true }),
    ]);

    return NextResponse.json({
      url: session.url,
      sessionId: session.id,
      stripeMode: STRIPE_MODE,
      priceId: planPrice,
      priceEnvName: activePriceEnvName,
      successUrl,
      cancelUrl,
      internalTest: plan.internalTest === true,
    });
  } catch (error: unknown) {
    console.error("[stripe create-checkout] error", error);
    const message = error instanceof Error ? error.message : "Failed to start checkout";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}