import { NextResponse } from "next/server";
import Stripe from "stripe";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { stripe } from "@/lib/stripeServer";

export const runtime = "nodejs";

const INDIVIDUAL_MONTHLY_AI_CREDIT_LIMIT = 2000;
const AI_CREDIT_POLICY_VERSION = 1;

const RESEND_EMAILS_URL =
  "https://api.resend.com/emails";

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


function getAiCreditLimit(
  plan: string,
  interval: string,
): number | null {
  if (
    clean(plan).toLowerCase() === "individual" &&
    clean(interval).toLowerCase() === "month"
  ) {
    return INDIVIDUAL_MONTHLY_AI_CREDIT_LIMIT;
  }

  return null;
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

async function triggerWelcomeEmail({
  organisationId,
  workspaceId,
  personId,
  checkoutSessionId,
}: {
  organisationId: string;
  workspaceId: string;
  personId: string;
  checkoutSessionId: string;
}) {
  /*
   * Send the welcome email directly from this server-side Stripe webhook.
   *
   * This removes the fragile Vercel -> Firebase Function hop and the
   * WELCOME_EMAIL_INTERNAL_SECRET dependency. The webhook already runs on
   * the server and can safely use the Resend API key from Vercel.
   */
  const resendApiKey =
    process.env.RESEND_API_KEY?.trim();

  const templateId =
    process.env.RESEND_WELCOME_TEMPLATE_ID?.trim();

  const from =
    process.env.RESEND_FROM_EMAIL?.trim();

  const firstNameVariable =
    process.env.RESEND_WELCOME_FIRST_NAME_VARIABLE?.trim() ||
    "FIRST_NAME";

  if (!resendApiKey) {
    throw new Error(
      "Missing RESEND_API_KEY.",
    );
  }

  if (!templateId) {
    throw new Error(
      "Missing RESEND_WELCOME_TEMPLATE_ID.",
    );
  }

  if (!from) {
    throw new Error(
      "Missing RESEND_FROM_EMAIL.",
    );
  }

  const personRef = adminDb
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId)
    .collection("People")
    .doc(personId);

  const personSnapshot =
    await personRef.get();

  if (!personSnapshot.exists) {
    throw new Error(
      `Welcome email person not found: ${personId}`,
    );
  }

  const person =
    personSnapshot.data() || {};

  const email =
    clean(person.email).toLowerCase();

  const firstName =
    clean(person.firstName) || "there";

  if (!email) {
    throw new Error(
      `Welcome email recipient has no email address: ${personId}`,
    );
  }

  const response = await fetch(
    RESEND_EMAILS_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${resendApiKey}`,
        "Content-Type":
          "application/json",
        "Idempotency-Key":
          `welcome-email/${checkoutSessionId}`,
      },
      body: JSON.stringify({
        from,
        to: email,
        template: {
          id: templateId,
          variables: {
            [firstNameVariable]:
              firstName,
          },
        },
      }),
    },
  );

  const raw =
    await response.text();

  let payload: unknown = null;

  try {
    payload =
      raw
        ? JSON.parse(raw)
        : null;
  } catch {
    payload = raw;
  }

  if (!response.ok) {
    throw new Error(
      `Resend welcome email failed (${response.status}): ${
        typeof payload === "string"
          ? payload
          : JSON.stringify(payload)
      }`,
    );
  }

  const resendEmailId =
    payload &&
    typeof payload === "object" &&
    "id" in payload &&
    typeof (
      payload as {
        id?: unknown;
      }
    ).id === "string"
      ? (
          payload as {
            id: string;
          }
        ).id
      : "";

  return {
    email,
    firstName,
    resendEmailId,
  };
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
   * Welcome email:
   * send only after a genuinely paid Checkout.
   *
   * checkout.session.completed is the initial Checkout flow,
   * not a monthly renewal event. The Firestore marker also
   * prevents another Checkout from sending a second welcome.
   */
  if (paymentConfirmed) {
    const latestWorkspaceSnapshot =
      await workspaceRef.get();

    const latestWorkspace =
      latestWorkspaceSnapshot.data() || {};

    const latestBilling =
      latestWorkspace.billing &&
      typeof latestWorkspace.billing === "object"
        ? (latestWorkspace.billing as Record<string, unknown>)
        : {};

    const alreadySentWelcome =
      Boolean(latestBilling.welcomeEmailSentAt);

    if (!alreadySentWelcome) {
      const resolvedOrganisationId =
        metadata.organisationId ||
        workspaceRef.parent.parent?.id ||
        "";

      const resolvedWorkspaceId =
        metadata.workspaceId ||
        workspaceRef.id;

      const resolvedPersonId =
        metadata.userId ||
        clean(latestBilling.userId);

      if (
        resolvedOrganisationId &&
        resolvedWorkspaceId &&
        resolvedPersonId
      ) {
        const welcomeEmail =
          await triggerWelcomeEmail({
            organisationId:
              resolvedOrganisationId,
            workspaceId:
              resolvedWorkspaceId,
            personId:
              resolvedPersonId,
            checkoutSessionId:
              session.id,
          });

        await workspaceRef.set(
          {
            billing: {
              welcomeEmailSentAt:
                FieldValue.serverTimestamp(),
              welcomeEmailCheckoutSessionId:
                session.id,
              welcomeEmailResendId:
                welcomeEmail.resendEmailId ||
                null,
            },
          },
          {
            merge: true,
          },
        );

        console.log(
          "[Stripe webhook] Welcome email triggered:",
          {
            organisationId: resolvedOrganisationId,
            workspaceId: resolvedWorkspaceId,
            personId: resolvedPersonId,
            checkoutSessionId: session.id,
            resendEmailId:
              welcomeEmail.resendEmailId ||
              null,
          },
        );
      } else {
        console.warn(
          "[Stripe webhook] Paid checkout could not trigger welcome email because Bantico identity is incomplete.",
          {
            organisationId:
              resolvedOrganisationId || "missing",
            workspaceId:
              resolvedWorkspaceId || "missing",
            personId:
              resolvedPersonId || "missing",
            checkoutSessionId: session.id,
          },
        );
      }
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