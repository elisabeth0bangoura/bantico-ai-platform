import { NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { stripe } from "@/lib/stripeServer";

export const runtime = "nodejs";

type BillingMetadata = {
  organisationId: string;
  workspaceId: string;
  userId: string;
  plan: "individual" | "team" | "";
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

function readMetadata(
  metadata: Record<string, string> | null | undefined,
): BillingMetadata {
  const planValue = clean(metadata?.plan);
  const intervalValue = clean(metadata?.interval);

  return {
    organisationId: clean(metadata?.organisationId),
    workspaceId: clean(metadata?.workspaceId),
    userId: clean(metadata?.userId),
    plan:
      planValue === "individual" || planValue === "team"
        ? planValue
        : "",
    interval:
      intervalValue === "month" || intervalValue === "year"
        ? intervalValue
        : "",
  };
}

function accessForSubscriptionStatus(status: string): boolean {
  return status === "active" || status === "trialing";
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

      await workspaceRef.set(
        {
          billing: buildBillingPatch({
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
            plan:
              subscriptionMetadata.plan || metadata.plan,
            interval:
              subscriptionMetadata.interval || metadata.interval,
            priceId:
              sub.items?.data?.[0]?.price?.id || "",
            cancelAtPeriodEnd:
              subscription.cancel_at_period_end === true,
            sourceEvent: eventType,
          }),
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

  await workspaceRef.set(
    {
      billing: buildBillingPatch({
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
      }),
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

  await workspaceRef.set(
    {
      billing: buildBillingPatch({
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
      }),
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