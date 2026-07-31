// app/api/stripe/webhook/route.ts

import { NextRequest, NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const STRIPE_MODE = "live" as const;

type BillingCycle = "monthly" | "annually";

type StripeSubscriptionDoc = {
  uid?: string | null;
  email?: string | null;
  customerId?: string | null;
  subscriptionId?: string | null;
  status?: string | null;
  state?: string | null;
  planKey?: string | null;
  billingCycle?: BillingCycle | null;
  priceId?: string | null;
  paymentIntentId?: string | null;
  latestInvoiceId?: string | null;
  mode?: string | null;
  stripeMode?: string | null;
  visitorId?: string | null;
  campaignId?: string | null;
  linkId?: string | null;
  sessionId?: string | null;
  monthlyPrice?: number | null;
  cashRevenue?: number | null;
  mrrRevenue?: number | null;
};

type InvoiceWithMaybeSubscription = Stripe.Invoice & {
  subscription?: string | { id?: string | null } | null;
  payment_intent?: string | { id?: string | null } | null;
};

type SubscriptionWithMaybePeriods = Stripe.Subscription & {
  current_period_start?: number | null;
  current_period_end?: number | null;
};

type SubscriptionItemWithMaybePeriods = Stripe.SubscriptionItem & {
  current_period_start?: number | null;
  current_period_end?: number | null;
};

type TrackingContext = {
  uid: string;
  visitorId: string | null;
  campaignId: string | null;
  linkId: string | null;
  sessionId: string | null;
};

type BillingAmounts = {
  monthlyPrice: number | null;
  cashRevenue: number | null;
  mrrRevenue: number | null;
};

function getEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing ${name}`);
  }

  return value;
}

function getStripeSecretKey(): string {
  return getEnv("STRIPE_SECRET_KEY_LIVE");
}

function getStripeWebhookSecret(): string {
  return getEnv("STRIPE_WEBHOOK_SECRET_LIVE");
}

function getStripe(): Stripe {
  return new Stripe(getStripeSecretKey(), {
    apiVersion: "2026-02-25.clover" as Stripe.LatestApiVersion,
  });
}

function normalizeOptionalString(value: unknown): string | null {
  if (value === null || value === undefined) return null;

  const str = String(value).trim();

  return str.length ? str : null;
}

function toNullableNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim().length) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function getMetadataValue(
  metadata: Record<string, string> | undefined,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = normalizeOptionalString(metadata?.[key]);
    if (value) return value;
  }

  return null;
}

function getCustomerId(
  customer: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined
): string | null {
  if (!customer) return null;
  if (typeof customer === "string") return customer;
  if ("id" in customer && typeof customer.id === "string") return customer.id;

  return null;
}

function getInvoiceSubscriptionId(invoice: Stripe.Invoice): string | null {
  const typedInvoice = invoice as InvoiceWithMaybeSubscription;

  if (typeof typedInvoice.subscription === "string") {
    return typedInvoice.subscription;
  }

  if (
    typedInvoice.subscription &&
    typeof typedInvoice.subscription === "object" &&
    typeof typedInvoice.subscription.id === "string"
  ) {
    return typedInvoice.subscription.id;
  }

  return null;
}

function getPriceIdFromSubscription(subscription: Stripe.Subscription): string | null {
  return subscription.items.data[0]?.price?.id ?? null;
}

function getPaymentIntentIdFromInvoice(
  invoice: Stripe.Invoice | null | undefined
): string | null {
  if (!invoice) return null;

  const typedInvoice = invoice as InvoiceWithMaybeSubscription;

  if (typeof typedInvoice.payment_intent === "string") {
    return typedInvoice.payment_intent;
  }

  if (
    typedInvoice.payment_intent &&
    typeof typedInvoice.payment_intent === "object" &&
    typeof typedInvoice.payment_intent.id === "string"
  ) {
    return typedInvoice.payment_intent.id;
  }

  return null;
}

function getLatestInvoiceId(
  invoice: string | Stripe.Invoice | null | undefined
): string | null {
  if (!invoice) return null;
  if (typeof invoice === "string") return invoice;
  if ("id" in invoice && typeof invoice.id === "string") return invoice.id;

  return null;
}

function getCurrentPeriodStart(subscription: Stripe.Subscription): string | null {
  const typedSubscription = subscription as SubscriptionWithMaybePeriods;

  if (typeof typedSubscription.current_period_start === "number") {
    return new Date(typedSubscription.current_period_start * 1000).toISOString();
  }

  const firstItem = subscription.items.data[0] as
    | SubscriptionItemWithMaybePeriods
    | undefined;

  if (typeof firstItem?.current_period_start === "number") {
    return new Date(firstItem.current_period_start * 1000).toISOString();
  }

  return null;
}

function getCurrentPeriodEnd(subscription: Stripe.Subscription): string | null {
  const typedSubscription = subscription as SubscriptionWithMaybePeriods;

  if (typeof typedSubscription.current_period_end === "number") {
    return new Date(typedSubscription.current_period_end * 1000).toISOString();
  }

  const firstItem = subscription.items.data[0] as
    | SubscriptionItemWithMaybePeriods
    | undefined;

  if (typeof firstItem?.current_period_end === "number") {
    return new Date(firstItem.current_period_end * 1000).toISOString();
  }

  return null;
}

function mapSubscriptionState(status: Stripe.Subscription.Status): string {
  switch (status) {
    case "active":
      return "active";
    case "trialing":
      return "trialing";
    case "past_due":
      return "past_due";
    case "incomplete":
    case "incomplete_expired":
      return "incomplete";
    case "unpaid":
      return "unpaid";
    case "canceled":
      return "canceled";
    default:
      return String(status);
  }
}

function getEventLabel(eventKey: string): string {
  switch (eventKey) {
    case "payment_completed":
      return "Payment completed";
    case "payment_failed":
      return "Payment failed";
    case "subscription_started":
      return "Subscription started";
    case "subscription_renewed":
      return "Subscription renewed";
    case "subscription_canceled":
      return "Subscription canceled";
    default:
      return eventKey;
  }
}

function getEventCategory(eventKey: string): string {
  if (eventKey.startsWith("payment_")) return "payment";
  if (eventKey.startsWith("subscription_")) return "subscription";

  return "other";
}

function uniqueStrings(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter(Boolean) as string[])];
}

function getTrackingContext(
  subscription: Stripe.Subscription,
  stored: StripeSubscriptionDoc | null,
  uid: string
): TrackingContext {
  return {
    uid,
    visitorId:
      getMetadataValue(subscription.metadata, "visitorId") ||
      stored?.visitorId ||
      null,
    campaignId:
      getMetadataValue(subscription.metadata, "bntCampaignId", "campaignId") ||
      stored?.campaignId ||
      null,
    linkId:
      getMetadataValue(subscription.metadata, "bntLinkId", "linkId") ||
      stored?.linkId ||
      null,
    sessionId:
      getMetadataValue(subscription.metadata, "bntSessionId", "sessionId") ||
      stored?.sessionId ||
      null,
  };
}

function getBillingAmounts(stored: StripeSubscriptionDoc | null): BillingAmounts {
  return {
    monthlyPrice: toNullableNumber(stored?.monthlyPrice),
    cashRevenue: toNullableNumber(stored?.cashRevenue),
    mrrRevenue: toNullableNumber(stored?.mrrRevenue),
  };
}

function deriveNormalizedEventKeys(params: {
  sourceEvent: string;
  invoice?: Stripe.Invoice | null;
  subscription: Stripe.Subscription;
  previousStatus?: string | null;
}): string[] {
  const { sourceEvent, invoice, subscription, previousStatus } = params;

  if (sourceEvent === "invoice.payment_failed") {
    return ["payment_failed"];
  }

  if (sourceEvent === "customer.subscription.deleted") {
    return ["subscription_canceled"];
  }

  if (sourceEvent === "invoice.paid" || sourceEvent === "invoice.payment_succeeded") {
    const keys: string[] = ["payment_completed"];

    const billingReason = normalizeOptionalString(invoice?.billing_reason);

    const isNowActive =
      subscription.status === "active" || subscription.status === "trialing";

    const wasPreviouslyActive =
      previousStatus === "active" || previousStatus === "trialing";

    if (
      billingReason === "subscription_create" ||
      (!wasPreviouslyActive && isNowActive)
    ) {
      keys.push("subscription_started");
    } else if (billingReason === "subscription_cycle") {
      keys.push("subscription_renewed");
    }

    return uniqueStrings(keys);
  }

  return [];
}

async function findUidByCustomerId(customerId: string): Promise<string | null> {
  const db = getAdminDb();

  const qs = await db
    .collection("stripeCustomers")
    .where("customerId", "==", customerId)
    .limit(1)
    .get();

  if (qs.empty) return null;

  return qs.docs[0].id;
}

async function getStoredSubscription(
  subscriptionId: string
): Promise<StripeSubscriptionDoc | null> {
  const db = getAdminDb();

  const snap = await db.collection("stripeSubscriptions").doc(subscriptionId).get();

  if (!snap.exists) return null;

  return (snap.data() || {}) as StripeSubscriptionDoc;
}

async function updateVisitorByVisitorIdOrFingerprint(
  visitorId: string,
  updater: (ref: FirebaseFirestore.DocumentReference, path: string) => Promise<void>
): Promise<boolean> {
  const db = getAdminDb();

  const q = await db
    .collectionGroup("visitors")
    .where("visitorId", "==", visitorId)
    .limit(1)
    .get();

  if (!q.empty) {
    await updater(q.docs[0].ref, q.docs[0].ref.path);
    return true;
  }

  const q2 = await db
    .collectionGroup("visitors")
    .where("fingerprint", "==", visitorId)
    .limit(1)
    .get();

  if (!q2.empty) {
    await updater(q2.docs[0].ref, q2.docs[0].ref.path);
    return true;
  }

  return false;
}

async function markVisitorAsBuyer(params: {
  visitorId: string | null;
  planKey: string | null;
  billingCycle: BillingCycle | null;
  priceId: string | null;
  subscriptionId: string;
  customerId: string | null;
  monthlyPrice: number | null;
  cashRevenue: number | null;
  mrrRevenue: number | null;
  campaignId: string | null;
  linkId: string | null;
  sessionId: string | null;
  normalizedEventKey: string;
  sourceEvent: string;
}) {
  const {
    visitorId,
    planKey,
    billingCycle,
    priceId,
    subscriptionId,
    customerId,
    monthlyPrice,
    cashRevenue,
    mrrRevenue,
    campaignId,
    linkId,
    sessionId,
    normalizedEventKey,
    sourceEvent,
  } = params;

  if (!visitorId) {
    console.warn("[stripe webhook] markVisitorAsBuyer skipped: no visitorId");
    return;
  }

  try {
    const found = await updateVisitorByVisitorIdOrFingerprint(
      visitorId,
      async (ref, path) => {
        console.log("[stripe webhook] markVisitorAsBuyer found visitor", {
          visitorId,
          path,
          subscriptionId,
        });

        await ref.set(
          {
            isBuyer: true,
            revenue: mrrRevenue ?? null,
            cashRevenue: cashRevenue ?? null,
            mrrRevenue: mrrRevenue ?? null,
            planKey: planKey ?? null,
            billingCycle: billingCycle ?? null,
            priceId: priceId ?? null,
            planMonthlyPrice: monthlyPrice ?? null,
            subscriptionId,
            customerId: customerId ?? null,
            campaignId: campaignId ?? null,
            linkId: linkId ?? null,
            sessionId: sessionId ?? null,
            convertedViaEvent: normalizedEventKey,
            convertedSourceEvent: sourceEvent,
            convertedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }
    );

    if (!found) {
      console.warn("[stripe webhook] markVisitorAsBuyer visitor not found", {
        visitorId,
        subscriptionId,
      });
    }
  } catch (error) {
    console.error("[stripe webhook] markVisitorAsBuyer failed", {
      visitorId,
      subscriptionId,
      error,
    });
  }
}

async function recordNormalizedEvent(params: {
  uid: string;
  eventKey: string;
  dedupeId: string;
  sourceEvent: string;
  subscriptionId: string;
  customerId: string | null;
  planKey: string | null;
  billingCycle: BillingCycle | null;
  priceId: string | null;
  visitorId: string | null;
  campaignId: string | null;
  linkId: string | null;
  sessionId: string | null;
  invoiceId?: string | null;
  amountCents?: number | null;
  currency?: string | null;
}) {
  const {
    uid,
    eventKey,
    dedupeId,
    sourceEvent,
    subscriptionId,
    customerId,
    planKey,
    billingCycle,
    priceId,
    visitorId,
    campaignId,
    linkId,
    sessionId,
    invoiceId,
    amountCents,
    currency,
  } = params;

  const db = getAdminDb();
  const summaryRef = db.doc(`businesses/${uid}/eventCatalog/${eventKey}`);
  const eventRef = summaryRef.collection("events").doc(dedupeId);

  await db.runTransaction(async (tx) => {
    const existingEvent = await tx.get(eventRef);

    if (existingEvent.exists) {
      return;
    }

    const existingSummary = await tx.get(summaryRef);

    tx.set(
      summaryRef,
      {
        key: eventKey,
        label: getEventLabel(eventKey),
        provider: "stripe",
        source: "stripe",
        category: getEventCategory(eventKey),
        count: FieldValue.increment(1),
        updatedAt: FieldValue.serverTimestamp(),
        lastSeenAt: FieldValue.serverTimestamp(),
        ...(existingSummary.exists
          ? {}
          : {
              createdAt: FieldValue.serverTimestamp(),
              firstSeenAt: FieldValue.serverTimestamp(),
            }),
      },
      { merge: true }
    );

    tx.set(
      eventRef,
      {
        key: eventKey,
        label: getEventLabel(eventKey),
        provider: "stripe",
        source: "stripe",
        sourceEvent,
        subscriptionId,
        customerId: customerId ?? null,
        planKey: planKey ?? null,
        billingCycle: billingCycle ?? null,
        priceId: priceId ?? null,
        visitorId: visitorId ?? null,
        campaignId: campaignId ?? null,
        linkId: linkId ?? null,
        sessionId: sessionId ?? null,
        invoiceId: invoiceId ?? null,
        amountCents: typeof amountCents === "number" ? amountCents : null,
        currency: currency ?? null,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function upsertFromSubscription(params: {
  subscription: Stripe.Subscription;
  sourceEvent: string;
  invoice?: Stripe.Invoice | null;
}) {
  const { subscription, sourceEvent, invoice } = params;
  const db = getAdminDb();

  const customerId = getCustomerId(subscription.customer);
  const subscriptionId = subscription.id;
  const priceId = getPriceIdFromSubscription(subscription);
  const stored = await getStoredSubscription(subscriptionId);
  const previousStatus = stored?.status ?? null;

  let uid =
    subscription.metadata?.firebaseUid ||
    subscription.metadata?.uid ||
    stored?.uid ||
    null;

  if (!uid && customerId) {
    uid = await findUidByCustomerId(customerId);
  }

  if (!uid) {
    console.warn("[stripe webhook] No uid found for subscription", {
      subscriptionId,
      customerId,
      sourceEvent,
    });
    return;
  }

  const latestInvoice =
    subscription.latest_invoice && typeof subscription.latest_invoice !== "string"
      ? subscription.latest_invoice
      : null;

  const paymentIntentId = getPaymentIntentIdFromInvoice(latestInvoice);

  const latestInvoiceId =
    getLatestInvoiceId(subscription.latest_invoice) || invoice?.id || null;

  const planKey = subscription.metadata?.planKey || stored?.planKey || null;

  const rawBillingCycle = subscription.metadata?.billingCycle;

  const billingCycle: BillingCycle | null =
    rawBillingCycle === "monthly" || rawBillingCycle === "annually"
      ? rawBillingCycle
      : stored?.billingCycle || null;

  const status = subscription.status;
  const state = mapSubscriptionState(status);
  const currentPeriodStart = getCurrentPeriodStart(subscription);
  const currentPeriodEnd = getCurrentPeriodEnd(subscription);
  const tracking = getTrackingContext(subscription, stored, uid);
  const amounts = getBillingAmounts(stored);

  await db.collection("stripeSubscriptions").doc(subscriptionId).set(
    {
      uid,
      customerId,
      subscriptionId,
      status,
      state,
      planKey,
      billingCycle,
      priceId,
      latestInvoiceId,
      paymentIntentId,
      mode: STRIPE_MODE,
      stripeMode: STRIPE_MODE,
      visitorId: tracking.visitorId,
      campaignId: tracking.campaignId,
      linkId: tracking.linkId,
      sessionId: tracking.sessionId,
      monthlyPrice: amounts.monthlyPrice,
      cashRevenue: amounts.cashRevenue,
      mrrRevenue: amounts.mrrRevenue,
      cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
      currentPeriodStart,
      currentPeriodEnd,
      sourceEvent,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.doc(`businesses/${uid}`).set(
    {
      billing: {
        plan: {
          id: planKey,
          planKey,
          billingCycle,
          state,
          status,
          stripeMode: STRIPE_MODE,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
          checkoutSessionId: null,
          latestInvoiceId,
          paymentIntentId,
          currentPeriodStart,
          currentPeriodEnd,
          sourceEvent,
          activatedAt:
            status === "active" || status === "trialing"
              ? FieldValue.serverTimestamp()
              : null,
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.doc(`onboardingSelections/${uid}`).set(
    {
      billing: {
        plan: {
          id: planKey,
          planKey,
          billingCycle,
          state,
          status,
          stripeMode: STRIPE_MODE,
          stripeSubscriptionId: subscriptionId,
          stripePriceId: priceId,
          latestInvoiceId,
          paymentIntentId,
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const normalizedEventKeys = deriveNormalizedEventKeys({
    sourceEvent,
    invoice,
    subscription,
    previousStatus,
  });

  for (const eventKey of normalizedEventKeys) {
    const dedupeBase = invoice?.id
      ? `${eventKey}:${invoice.id}`
      : `${eventKey}:${subscriptionId}:${sourceEvent}`;

    await recordNormalizedEvent({
      uid,
      eventKey,
      dedupeId: dedupeBase,
      sourceEvent,
      subscriptionId,
      customerId,
      planKey,
      billingCycle,
      priceId,
      visitorId: tracking.visitorId,
      campaignId: tracking.campaignId,
      linkId: tracking.linkId,
      sessionId: tracking.sessionId,
      invoiceId: invoice?.id || latestInvoiceId,
      amountCents:
        typeof invoice?.amount_paid === "number" ? invoice.amount_paid : null,
      currency: normalizeOptionalString(invoice?.currency),
    });
  }

  if (normalizedEventKeys.includes("payment_completed")) {
    await markVisitorAsBuyer({
      visitorId: tracking.visitorId,
      planKey,
      billingCycle,
      priceId,
      subscriptionId,
      customerId,
      monthlyPrice: amounts.monthlyPrice,
      cashRevenue: amounts.cashRevenue,
      mrrRevenue: amounts.mrrRevenue,
      campaignId: tracking.campaignId,
      linkId: tracking.linkId,
      sessionId: tracking.sessionId,
      normalizedEventKey: "payment_completed",
      sourceEvent,
    });
  }

  console.log("[stripe webhook] subscription upserted", {
    uid,
    customerId,
    subscriptionId,
    status,
    sourceEvent,
    stripeMode: STRIPE_MODE,
    normalizedEventKeys,
  });
}

async function markCanceled(params: {
  subscription: Stripe.Subscription;
  sourceEvent: string;
}) {
  const { subscription, sourceEvent } = params;
  const db = getAdminDb();

  const customerId = getCustomerId(subscription.customer);
  const subscriptionId = subscription.id;
  const stored = await getStoredSubscription(subscriptionId);

  let uid =
    subscription.metadata?.firebaseUid ||
    subscription.metadata?.uid ||
    stored?.uid ||
    null;

  if (!uid && customerId) {
    uid = await findUidByCustomerId(customerId);
  }

  if (!uid) {
    console.warn("[stripe webhook] No uid found for canceled subscription", {
      subscriptionId,
      customerId,
      sourceEvent,
    });
    return;
  }

  const tracking = getTrackingContext(subscription, stored, uid);

  await db.collection("stripeSubscriptions").doc(subscriptionId).set(
    {
      uid,
      customerId,
      subscriptionId,
      status: "canceled",
      state: "canceled",
      mode: STRIPE_MODE,
      stripeMode: STRIPE_MODE,
      visitorId: tracking.visitorId,
      campaignId: tracking.campaignId,
      linkId: tracking.linkId,
      sessionId: tracking.sessionId,
      sourceEvent,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.doc(`businesses/${uid}`).set(
    {
      billing: {
        plan: {
          state: "canceled",
          status: "canceled",
          stripeMode: STRIPE_MODE,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          cancelAtPeriodEnd: false,
          sourceEvent,
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await db.doc(`onboardingSelections/${uid}`).set(
    {
      billing: {
        plan: {
          state: "canceled",
          status: "canceled",
          stripeMode: STRIPE_MODE,
          stripeSubscriptionId: subscriptionId,
          updatedAt: FieldValue.serverTimestamp(),
        },
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await recordNormalizedEvent({
    uid,
    eventKey: "subscription_canceled",
    dedupeId: `subscription_canceled:${subscriptionId}`,
    sourceEvent,
    subscriptionId,
    customerId,
    planKey: stored?.planKey || null,
    billingCycle: stored?.billingCycle || null,
    priceId: stored?.priceId || null,
    visitorId: tracking.visitorId,
    campaignId: tracking.campaignId,
    linkId: tracking.linkId,
    sessionId: tracking.sessionId,
    invoiceId: null,
    amountCents: null,
    currency: null,
  });

  console.log("[stripe webhook] subscription canceled", {
    uid,
    customerId,
    subscriptionId,
    sourceEvent,
    stripeMode: STRIPE_MODE,
  });
}

export async function POST(req: NextRequest) {
  let event: Stripe.Event;

  try {
    const stripe = getStripe();
    const webhookSecret = getStripeWebhookSecret();
    const signature = req.headers.get("stripe-signature");

    if (!signature) {
      return NextResponse.json(
        { error: "Missing stripe-signature header" },
        { status: 400 }
      );
    }

    const body = await req.text();

    event = stripe.webhooks.constructEvent(body, signature, webhookSecret);
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Invalid webhook signature";

    console.error("[stripe webhook] signature verification failed:", message);

    return NextResponse.json(
      { error: `Webhook Error: ${message}` },
      { status: 400 }
    );
  }

  try {
    const stripe = getStripe();

    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;

        await upsertFromSubscription({
          subscription,
          sourceEvent: event.type,
        });

        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;

        await markCanceled({
          subscription,
          sourceEvent: event.type,
        });

        break;
      }

      case "invoice.paid":
      case "invoice.payment_failed":
      case "invoice.payment_succeeded": {
        const invoice = event.data.object as Stripe.Invoice;
        const subscriptionId = getInvoiceSubscriptionId(invoice);

        if (!subscriptionId) {
          console.warn("[stripe webhook] invoice event missing subscription id", {
            eventType: event.type,
            invoiceId: invoice.id,
          });

          break;
        }

        const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
          expand: ["latest_invoice.payment_intent"],
        });

        await upsertFromSubscription({
          subscription,
          sourceEvent: event.type,
          invoice,
        });

        break;
      }

      default: {
        console.log("[stripe webhook] unhandled event:", event.type);
        break;
      }
    }

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("[stripe webhook] handler failed:", error);

    return NextResponse.json(
      {
        error: error instanceof Error ? error.message : "Webhook handler failed",
      },
      { status: 500 }
    );
  }
}