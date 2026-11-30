import { NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { stripe } from "@/lib/stripeServer";

export const runtime = "nodejs";

/*
 * IMPORTANT:
 * This route may remain as a billing webhook fallback, but the canonical
 * production Stripe webhook is the Firebase `stripeBillingWebhook`.
 *
 * Welcome email delivery is handled separately by the Firestore-triggered
 * `sendWelcomeEmail` function after billing becomes active.
 */

type BillingPlan =
  // Self-serve plans (Nov 2026). lead_research = list only, no outreach.
  | "lead_research"
  | "linkedin"
  | "email"
  | "starter"
  | "pro"
  | "business"
  | "advanced"
  | "scale";

// Only the older plans have AI credits; the self-serve plans have none.
const AI_CREDIT_LIMIT_BY_PLAN: Partial<Record<BillingPlan, number>> = {
  starter: 100,
  pro: 300,
  business: 1000,
  advanced: 2500,
  scale: 5000,
};

const AI_CREDIT_POLICY_VERSION = 2;

type BillingMetadata = {
  organisationId: string;
  workspaceId: string;
  userId: string;
  plan: BillingPlan | "";
  interval: "month" | "year" | "";
};

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function getId(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    "id" in value &&
    typeof (value as { id?: unknown }).id === "string"
  ) {
    return (value as { id: string }).id;
  }

  return "";
}

function isBillingPlan(value: string): value is BillingPlan {
  return (
    value === "lead_research" ||
    value === "linkedin" ||
    value === "email" ||
    value === "starter" ||
    value === "pro" ||
    value === "business" ||
    value === "advanced" ||
    value === "scale"
  );
}

function readMetadata(
  metadata: Record<string, string> | null | undefined,
): BillingMetadata {
  const planValue = clean(metadata?.plan).toLowerCase();
  const intervalValue = clean(metadata?.interval).toLowerCase();

  return {
    organisationId: clean(metadata?.organisationId),
    workspaceId: clean(metadata?.workspaceId),
    userId: clean(metadata?.userId),
    plan: isBillingPlan(planValue) ? planValue : "",
    interval:
      intervalValue === "month" || intervalValue === "year"
        ? intervalValue
        : "",
  };
}

function accessForSubscriptionStatus(status: string): boolean {
  return status === "active" || status === "trialing";
}


function getAiCreditLimit(
  plan: string,
  interval: string,
): number | null {
  const normalizedPlan = clean(plan).toLowerCase();
  const normalizedInterval = clean(interval).toLowerCase();

  if (
    !isBillingPlan(normalizedPlan) ||
    (normalizedInterval !== "month" &&
      normalizedInterval !== "year")
  ) {
    return null;
  }

  const monthlyLimit = AI_CREDIT_LIMIT_BY_PLAN[normalizedPlan];
  if (typeof monthlyLimit !== "number") {
    return null;
  }

  // Monthly plans receive one monthly allowance.
  // Yearly plans are billed for 12 months at once, so they receive
  // 12 monthly allowances for the annual Stripe billing period.
  return normalizedInterval === "year"
    ? monthlyLimit * 12
    : monthlyLimit;
}

function getSubscriptionCreditPeriod(
  subscription: Stripe.Subscription,
) {
  const source = subscription as Stripe.Subscription & {
    current_period_start?: number;
    current_period_end?: number;
    items?: {
      data?: Array<{
        current_period_start?: number;
        current_period_end?: number;
        price?: {
          id?: string;
          recurring?: {
            interval?: string;
          } | null;
        };
      }>;
    };
  };

  const item = source.items?.data?.[0];

  const rawStart =
    source.current_period_start ??
    item?.current_period_start;

  const rawEnd =
    source.current_period_end ??
    item?.current_period_end;

  const start =
    Number.isFinite(Number(rawStart)) && Number(rawStart) > 0
      ? Number(rawStart)
      : 0;

  const end =
    Number.isFinite(Number(rawEnd)) && Number(rawEnd) > 0
      ? Number(rawEnd)
      : 0;

  return {
    start,
    end,
    key:
      start && end
        ? `${subscription.id}:${start}:${end}`
        : "",
  };
}

function toCreditTimestamp(value: number) {
  return value > 0
    ? new Date(value * 1000)
    : null;
}

function eventCanResetAiCredits(eventType: string): boolean {
  return (
    eventType === "checkout.session.completed" ||
    eventType === "invoice.paid" ||
    eventType === "invoice.payment_succeeded"
  );
}

function buildAiCreditPatch({
  currentBilling,
  subscription,
  plan,
  interval,
  eventType,
}: {
  currentBilling: Record<string, unknown>;
  subscription: Stripe.Subscription;
  plan: string;
  interval: string;
  eventType: string;
}): Record<string, unknown> {
  const limit = getAiCreditLimit(plan, interval);

  if (limit === null) {
    return {};
  }

  const period = getSubscriptionCreditPeriod(subscription);
  const previousPeriodKey = clean(currentBilling.aiCreditsPeriodKey);

  const existingUsed = Number(currentBilling.aiCreditsUsed);
  const hasExistingCounter =
    Number.isFinite(existingUsed) && existingUsed >= 0;

  const eligibleToInitialize =
    subscription.status === "active" ||
    subscription.status === "trialing";

  const startsNewPaidPeriod =
    eventCanResetAiCredits(eventType) &&
    Boolean(period.key) &&
    previousPeriodKey !== period.key;

  const shouldInitialize =
    eligibleToInitialize && !hasExistingCounter;

  const patch: Record<string, unknown> = {
    aiCreditsLimit: limit,
    aiCreditsPolicyVersion: AI_CREDIT_POLICY_VERSION,
  };

  if (period.start) {
    patch.aiCreditsPeriodStart = toCreditTimestamp(period.start);
  }

  if (period.end) {
    patch.aiCreditsPeriodEnd = toCreditTimestamp(period.end);
  }

  if (shouldInitialize || startsNewPaidPeriod) {
    patch.aiCreditsUsed = 0;
    patch.aiCreditsReserved = 0;

    if (period.key) {
      patch.aiCreditsPeriodKey = period.key;
    }

    patch.aiCreditsLastResetAt = FieldValue.serverTimestamp();
  }

  return patch;
}

function buildBillingPatch(values: {
  status?: string;
  accessAllowed?: boolean;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
  stripeCheckoutSessionId?: string;
  userId?: string;
  plan?: string;
  interval?: string;
  priceId?: string;
  cancelAtPeriodEnd?: boolean;
  sourceEvent: string;
}) {
  /*
   * Only add defined/non-empty values.
   * This avoids Firestore errors from undefined fields.
   */
  const billing: Record<string, unknown> = {
    sourceEvent: values.sourceEvent,
    updatedAt: FieldValue.serverTimestamp(),
  };

  if (values.status) {
    billing.status = values.status;
  }

  if (typeof values.accessAllowed === "boolean") {
    billing.accessAllowed = values.accessAllowed;
  }

  if (values.stripeCustomerId) {
    billing.stripeCustomerId = values.stripeCustomerId;
  }

  if (values.stripeSubscriptionId) {
    billing.stripeSubscriptionId = values.stripeSubscriptionId;
  }

  if (values.stripeCheckoutSessionId) {
    billing.stripeCheckoutSessionId = values.stripeCheckoutSessionId;
  }

  if (values.userId) {
    billing.userId = values.userId;
  }

  if (values.plan) {
    billing.plan = values.plan;
  }

  if (values.interval) {
    billing.interval = values.interval;
  }

  if (values.priceId) {
    billing.priceId = values.priceId;
  }

  if (typeof values.cancelAtPeriodEnd === "boolean") {
    billing.cancelAtPeriodEnd = values.cancelAtPeriodEnd;
  }

  return billing;
}

async function getWorkspaceRef(
  metadata: BillingMetadata,
  customerId = "",
) {
  /*
   * Primary path: metadata written by create-checkout-session.
   */
  if (metadata.organisationId && metadata.workspaceId) {
    const ref = adminDb
      .collection("Organisation")
      .doc(metadata.organisationId)
      .collection("WorkSpace")
      .doc(metadata.workspaceId);

    const snap = await ref.get();

    if (snap.exists) {
      return ref;
    }
  }

  /*
   * Fallback: create-checkout-session already stores
   * billing.stripeCustomerId before sending the user to Stripe.
   */
  if (customerId) {
    const result = await adminDb
      .collectionGroup("WorkSpace")
      .where("billing.stripeCustomerId", "==", customerId)
      .limit(1)
      .get();

    if (!result.empty) {
      return result.docs[0].ref;
    }
  }

  return null;
}

async function saveCheckoutCompleted(
  session: Stripe.Checkout.Session,
  eventType: string,
) {
  const metadata = readMetadata(session.metadata);
  const customerId = getId(session.customer);
  const subscriptionId = getId(session.subscription);

  const workspaceRef = await getWorkspaceRef(
    metadata,
    customerId,
  );

  if (!workspaceRef) {
    throw new Error(
      `Checkout completed but Bantico workspace could not be resolved. organisation=${metadata.organisationId || "missing"} workspace=${metadata.workspaceId || "missing"} customer=${customerId || "missing"}`,
    );
  }

  /*
   * Stripe sent us back from a completed subscription Checkout.
   * For card payments payment_status is "paid".
   *
   * Write access immediately so /signup/payment-success can redirect
   * without waiting for another Stripe event.
   */
  const paymentConfirmed =
    session.payment_status === "paid" ||
    session.payment_status === "no_payment_required";

  const billing = buildBillingPatch({
    status: paymentConfirmed ? "active" : "processing",
    accessAllowed: paymentConfirmed,
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    stripeCheckoutSessionId: session.id,
    userId: metadata.userId,
    plan: metadata.plan,
    interval: metadata.interval,
    sourceEvent: eventType,
  });

  const checkoutCreditLimit = getAiCreditLimit(
    metadata.plan,
    metadata.interval,
  );

  if (paymentConfirmed && checkoutCreditLimit !== null) {
    billing.aiCreditsLimit = checkoutCreditLimit;
    billing.aiCreditsPolicyVersion = AI_CREDIT_POLICY_VERSION;
    billing.aiCreditsUsed = 0;
    billing.aiCreditsReserved = 0;
    billing.aiCreditsPeriodKey =
      `checkout:${subscriptionId || session.id}`;
    billing.aiCreditsLastResetAt =
      FieldValue.serverTimestamp();
  }

  await workspaceRef.set(
    {
      billing,
    },
    {
      merge: true,
    },
  );

  /*
   * If the Subscription can already be retrieved, merge its authoritative
   * status/price too. Failure here must NOT undo the access write above.
   */
  if (subscriptionId) {
    try {
      const subscription =
        await stripe.subscriptions.retrieve(subscriptionId);

      const sub = subscription as Stripe.Subscription & {
        items?: {
          data?: Array<{
            price?: {
              id?: string;
            };
          }>;
        };
      };

      const subscriptionMetadata = readMetadata(
        subscription.metadata,
      );

      const currentWorkspaceSnapshot = await workspaceRef.get();
      const currentWorkspace = currentWorkspaceSnapshot.data() || {};
      const currentBilling =
        currentWorkspace.billing &&
        typeof currentWorkspace.billing === "object"
          ? (currentWorkspace.billing as Record<string, unknown>)
          : {};

      const effectivePlan =
        subscriptionMetadata.plan || metadata.plan;
      const effectiveInterval =
        subscriptionMetadata.interval || metadata.interval;

      const billingPatch = buildBillingPatch({
        status: subscription.status,
        accessAllowed: accessForSubscriptionStatus(
          subscription.status,
        ),
        stripeCustomerId:
          getId(subscription.customer) || customerId,
        stripeSubscriptionId: subscription.id,
        stripeCheckoutSessionId: session.id,
        userId:
          subscriptionMetadata.userId || metadata.userId,
        plan: effectivePlan,
        interval: effectiveInterval,
        priceId:
          sub.items?.data?.[0]?.price?.id || "",
        cancelAtPeriodEnd:
          subscription.cancel_at_period_end === true,
        sourceEvent: eventType,
      });

      Object.assign(
        billingPatch,
        buildAiCreditPatch({
          currentBilling,
          subscription,
          plan: effectivePlan,
          interval: effectiveInterval,
          eventType,
        }),
      );

      await workspaceRef.set(
        {
          billing: billingPatch,
        },
        {
          merge: true,
        },
      );
    } catch (error) {
      console.warn(
        "[Stripe webhook] Checkout was saved, but subscription enrichment was skipped:",
        error,
      );
    }
  }

  /*
   * Welcome email is intentionally NOT sent from this Next.js webhook.
   *
   * Production flow:
   * Stripe -> Firebase stripeBillingWebhook -> Firestore billing update
   * -> sendWelcomeEmail Firestore trigger -> Resend.
   *
   * This avoids duplicate welcome emails if this fallback webhook route
   * is ever configured alongside the Firebase production webhook.
   */
}

async function saveSubscription(
  subscription: Stripe.Subscription,
  eventType: string,
) {
  const metadata = readMetadata(subscription.metadata);
  const customerId = getId(subscription.customer);

  const workspaceRef = await getWorkspaceRef(
    metadata,
    customerId,
  );

  if (!workspaceRef) {
    throw new Error(
      `Subscription event could not resolve Bantico workspace. subscription=${subscription.id} organisation=${metadata.organisationId || "missing"} workspace=${metadata.workspaceId || "missing"} customer=${customerId || "missing"}`,
    );
  }

  const sub = subscription as Stripe.Subscription & {
    items?: {
      data?: Array<{
        price?: {
          id?: string;
        };
      }>;
    };
  };

  const workspaceSnapshot = await workspaceRef.get();
  const workspace = workspaceSnapshot.data() || {};
  const currentBilling =
    workspace.billing &&
    typeof workspace.billing === "object"
      ? (workspace.billing as Record<string, unknown>)
      : {};

  const billingPatch = buildBillingPatch({
    status: subscription.status,
    accessAllowed: accessForSubscriptionStatus(
      subscription.status,
    ),
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscription.id,
    userId: metadata.userId,
    plan: metadata.plan,
    interval: metadata.interval,
    priceId:
      sub.items?.data?.[0]?.price?.id || "",
    cancelAtPeriodEnd:
      subscription.cancel_at_period_end === true,
    sourceEvent: eventType,
  });

  Object.assign(
    billingPatch,
    buildAiCreditPatch({
      currentBilling,
      subscription,
      plan: metadata.plan,
      interval: metadata.interval,
      eventType,
    }),
  );

  await workspaceRef.set(
    {
      billing: billingPatch,
    },
    {
      merge: true,
    },
  );
}

async function saveInvoice(
  invoice: Stripe.Invoice,
  eventType: string,
  paid: boolean,
) {
  const invoiceAny = invoice as Stripe.Invoice & {
    subscription?: string | Stripe.Subscription | null;
    parent?: {
      subscription_details?: {
        subscription?: string | Stripe.Subscription | null;
      } | null;
    } | null;
  };

  const subscriptionId =
    getId(invoiceAny.subscription) ||
    getId(
      invoiceAny.parent?.subscription_details?.subscription,
    );

  /*
   * API versions can represent the invoice->subscription relation
   * differently. If we can't resolve it, don't fail the entire webhook.
   * checkout.session.completed / customer.subscription.* already handle
   * the important access state.
   */
  if (!subscriptionId) {
    console.warn(
      `[Stripe webhook] ${eventType}: invoice has no resolvable subscription id; ignored.`,
    );
    return;
  }

  const subscription =
    await stripe.subscriptions.retrieve(subscriptionId);

  const metadata = readMetadata(subscription.metadata);
  const customerId =
    getId(invoice.customer) ||
    getId(subscription.customer);

  const workspaceRef = await getWorkspaceRef(
    metadata,
    customerId,
  );

  if (!workspaceRef) {
    throw new Error(
      `Invoice event could not resolve Bantico workspace. invoice=${invoice.id} subscription=${subscriptionId}`,
    );
  }

  const workspaceSnapshot = await workspaceRef.get();
  const workspace = workspaceSnapshot.data() || {};
  const currentBilling =
    workspace.billing &&
    typeof workspace.billing === "object"
      ? (workspace.billing as Record<string, unknown>)
      : {};

  const billingPatch = buildBillingPatch({
    status: paid ? "active" : subscription.status,
    accessAllowed:
      paid
        ? true
        : accessForSubscriptionStatus(subscription.status),
    stripeCustomerId: customerId,
    stripeSubscriptionId: subscriptionId,
    userId: metadata.userId,
    plan: metadata.plan,
    interval: metadata.interval,
    sourceEvent: eventType,
  });

  if (paid) {
    Object.assign(
      billingPatch,
      buildAiCreditPatch({
        currentBilling,
        subscription,
        plan: metadata.plan,
        interval: metadata.interval,
        eventType,
      }),
    );
  }

  await workspaceRef.set(
    {
      billing: billingPatch,
    },
    {
      merge: true,
    },
  );
}

async function wasProcessed(eventId: string) {
  const ref = adminDb
    .collection("stripeWebhookEvents")
    .doc(eventId);

  return (await ref.get()).exists;
}

async function markProcessed(event: Stripe.Event) {
  await adminDb
    .collection("stripeWebhookEvents")
    .doc(event.id)
    .set(
      {
        id: event.id,
        type: event.type,
        livemode: event.livemode,
        processedAt: FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );
}

export async function POST(request: Request) {
  const signature =
    request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json(
      {
        error: "Missing Stripe signature.",
      },
      {
        status: 400,
      },
    );
  }

  const secret =
    process.env.STRIPE_WEBHOOK_SECRET?.trim();

  if (!secret) {
    return NextResponse.json(
      {
        error: "Missing STRIPE_WEBHOOK_SECRET.",
      },
      {
        status: 500,
      },
    );
  }

  let event: Stripe.Event;

  try {
    /*
     * IMPORTANT: use the exact raw body for Stripe signature verification.
     */
    const rawBody = await request.text();

    event = stripe.webhooks.constructEvent(
      rawBody,
      signature,
      secret,
    );
  } catch (error) {
    console.error(
      "[Stripe webhook] Signature verification failed:",
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Invalid Stripe webhook signature.",
      },
      {
        status: 400,
      },
    );
  }

  try {
    if (await wasProcessed(event.id)) {
      return NextResponse.json({
        received: true,
        duplicate: true,
      });
    }

    switch (event.type) {
      case "checkout.session.completed": {
        await saveCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session,
          event.type,
        );
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        await saveSubscription(
          event.data.object as Stripe.Subscription,
          event.type,
        );
        break;
      }

      case "invoice.paid":
      case "invoice.payment_succeeded": {
        await saveInvoice(
          event.data.object as Stripe.Invoice,
          event.type,
          true,
        );
        break;
      }

      case "invoice.payment_failed": {
        await saveInvoice(
          event.data.object as Stripe.Invoice,
          event.type,
          false,
        );
        break;
      }

      default: {
        /*
         * Stripe CLI forwards many events (payment_intent.*, customer.*,
         * product.*, invoice.created, etc.). They are irrelevant to Bantico
         * access and should return 200 instead of producing noisy failures.
         */
        break;
      }
    }

    await markProcessed(event);

    return NextResponse.json({
      received: true,
      type: event.type,
    });
  } catch (error) {
    console.error(
      `[Stripe webhook] Handler failed for ${event.type}:`,
      error,
    );

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Stripe webhook handler failed.",
        type: event.type,
      },
      {
        status: 500,
      },
    );
  }
}