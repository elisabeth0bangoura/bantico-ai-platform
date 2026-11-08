const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");

const Stripe = require("stripe");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

/*
 * Current paid Bantico plans.
 * Customer-facing allowances for these plans are SOURCING credits,
 * handled by the sourcing-credit engine — not by aiCreditsLimit here.
 */
const BILLING_PLANS = new Set([
  "starter",
  "pro",
  "business",
  "advanced",
  "scale",
]);

/*
 * Legacy billing support only.
 * Keep this so an existing legacy Individual subscription is not
 * unexpectedly changed by the pricing migration. New Bantico plans
 * must never map their sourcing-credit allowances into aiCreditsLimit.
 */
const LEGACY_INDIVIDUAL_MONTHLY_AI_CREDIT_LIMIT = 2000;
const AI_CREDIT_POLICY_VERSION = 1;

/*
 * This Mixpanel project is hosted in the EU.
 * Keep billing analytics server-side so Stripe remains
 * the source of truth for payment/subscription events.
 */
const MIXPANEL_API_HOST =
  "https://api-eu.mixpanel.com";

function clean(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function getStripeId(value) {
  if (typeof value === "string") {
    return value;
  }

  if (
    value &&
    typeof value === "object" &&
    typeof value.id === "string"
  ) {
    return value.id;
  }

  return "";
}

function isBillingPlan(value) {
  return BILLING_PLANS.has(
    clean(value).toLowerCase(),
  );
}

function getBillingMetadata(metadata = {}) {
  const plan =
    clean(
      metadata.plan,
    ).toLowerCase();

  const interval =
    clean(
      metadata.interval,
    ).toLowerCase();

  return {
    organisationId:
      clean(
        metadata.organisationId,
      ),

    workspaceId:
      clean(
        metadata.workspaceId,
      ),

    userId:
      clean(
        metadata.userId,
      ),

    plan:
      isBillingPlan(plan)
        ? plan
        : "",

    interval:
      interval === "month" ||
      interval === "year"
        ? interval
        : "",
  };
}

function getWorkspaceIds(metadata = {}) {
  const billingMetadata =
    getBillingMetadata(
      metadata,
    );

  return {
    organisationId:
      billingMetadata.organisationId,

    workspaceId:
      billingMetadata.workspaceId,
  };
}

function hasWorkspaceIds(ids) {
  return Boolean(
    ids?.organisationId &&
      ids?.workspaceId,
  );
}

function toFirestoreTimestamp(value) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value <= 0
  ) {
    return null;
  }

  return Timestamp.fromMillis(
    value * 1000,
  );
}

/**
 * Don't immediately lock somebody out
 * because Stripe is retrying a failed payment.
 *
 * Actual ended/canceled/unpaid subscriptions
 * will have accessAllowed = false.
 */
function subscriptionAllowsAccess(
  status,
) {
  return [
    "active",
    "trialing",
    "past_due",
  ].includes(
    clean(
      status,
    ).toLowerCase(),
  );
}


/*
 * Legacy AI-credit support only.
 *
 * IMPORTANT:
 * Starter / Pro / Business / Advanced / Scale use sourcing credits:
 * 100 / 300 / 1,000 / 2,500 / 5,000 sourcing Runs.
 * Those allowances are resolved and consumed by the sourcing-credit
 * engine and must NOT be written into billing.aiCreditsLimit here.
 */
function getAiCreditLimit(
  plan,
  interval,
) {
  const normalizedPlan =
    clean(plan).toLowerCase();

  const normalizedInterval =
    clean(interval).toLowerCase();

  if (
    normalizedPlan === "individual" &&
    normalizedInterval === "month"
  ) {
    return LEGACY_INDIVIDUAL_MONTHLY_AI_CREDIT_LIMIT;
  }

  return null;
}

function getSubscriptionCreditPeriod(
  subscription,
) {
  const item =
    subscription?.items?.data?.[0] || {};

  const rawStart =
    subscription?.current_period_start ??
    item?.current_period_start;

  const rawEnd =
    subscription?.current_period_end ??
    item?.current_period_end;

  const start =
    Number.isFinite(Number(rawStart)) &&
    Number(rawStart) > 0
      ? Number(rawStart)
      : 0;

  const end =
    Number.isFinite(Number(rawEnd)) &&
    Number(rawEnd) > 0
      ? Number(rawEnd)
      : 0;

  return {
    start,
    end,
    key:
      start && end
        ? `${clean(subscription?.id) || "subscription"}:${start}:${end}`
        : "",
  };
}

function eventCanResetAiCredits(
  eventType,
) {
  return [
    "checkout.session.completed",
    "invoice.paid",
  ].includes(
    clean(eventType),
  );
}

function getSubscriptionPriceInfo(
  subscription,
) {
  const item =
    subscription?.items?.data?.[0];

  const price =
    item?.price;

  const recurringInterval =
    clean(
      price?.recurring?.interval,
    ).toLowerCase();

  return {
    priceId:
      getStripeId(price),

    interval:
      recurringInterval === "month" ||
      recurringInterval === "year"
        ? recurringInterval
        : "",
  };
}

async function getCurrentSubscription(
  stripe,
  value,
) {
  const subscriptionId =
    getStripeId(value);

  if (!subscriptionId) {
    return null;
  }

  try {
    return await stripe.subscriptions.retrieve(
      subscriptionId,
    );
  } catch (error) {
    logger.warn(
      "Could not retrieve current Stripe subscription",
      {
        subscriptionId,
        message:
          error.message,
      },
    );

    if (
      value &&
      typeof value === "object"
    ) {
      return value;
    }

    return null;
  }
}


function hasOwn(
  object,
  key,
) {
  return Object.prototype.hasOwnProperty.call(
    object,
    key,
  );
}

function isCancellationScheduled(
  subscription,
) {
  return (
    subscription?.cancel_at_period_end ===
      true ||
    (
      typeof subscription?.cancel_at ===
        "number" &&
      subscription.cancel_at > 0
    )
  );
}

/*
 * customer.subscription.updated can fire for many reasons.
 * Only count "Cancellation Scheduled" when Stripe actually
 * changed one of its cancellation scheduling fields and the
 * subscription is now scheduled to end.
 */
function isNewCancellationSchedule(
  event,
  subscription,
) {
  if (
    event?.type !==
    "customer.subscription.updated"
  ) {
    return false;
  }

  if (!isCancellationScheduled(subscription)) {
    return false;
  }

  const previous =
    event?.data?.previous_attributes &&
    typeof event.data.previous_attributes ===
      "object"
      ? event.data.previous_attributes
      : {};

  const cancelAtPeriodEndChanged =
    hasOwn(
      previous,
      "cancel_at_period_end",
    );

  const cancelAtChanged =
    hasOwn(
      previous,
      "cancel_at",
    );

  if (
    !cancelAtPeriodEndChanged &&
    !cancelAtChanged
  ) {
    return false;
  }

  const previousCancelAtPeriodEnd =
    cancelAtPeriodEndChanged
      ? previous.cancel_at_period_end ===
        true
      : subscription
          ?.cancel_at_period_end ===
        true;

  const previousCancelAt =
    cancelAtChanged
      ? previous.cancel_at
      : subscription?.cancel_at;

  const wasPreviouslyScheduled =
    previousCancelAtPeriodEnd ||
    (
      typeof previousCancelAt ===
        "number" &&
      previousCancelAt > 0
    );

  return !wasPreviouslyScheduled;
}

function getMixpanelBillingEventName({
  event,
  subscription,
}) {
  switch (event?.type) {
    case "invoice.paid":
      return "Subscription Payment Successful";

    case "invoice.payment_failed":
      return "Subscription Payment Failed";

    case "customer.subscription.deleted":
      return "Subscription Canceled";

    case "customer.subscription.updated":
      return isNewCancellationSchedule(
        event,
        subscription,
      )
        ? "Subscription Cancellation Scheduled"
        : "";

    default:
      return "";
  }
}

async function sendMixpanelEvent(
  eventName,
  properties,
) {
  const token =
    clean(
      process.env.MIXPANEL_TOKEN,
    );

  if (!token) {
    logger.warn(
      "Mixpanel billing event skipped: MIXPANEL_TOKEN is not configured",
      {
        eventName,
      },
    );

    return false;
  }

  try {
    const response =
      await fetch(
        `${MIXPANEL_API_HOST}/track?ip=0&verbose=1`,
        {
          method: "POST",
          headers: {
            "Content-Type":
              "application/json",
            Accept:
              "application/json",
          },
          body: JSON.stringify([
            {
              event:
                eventName,
              properties: {
                token,
                ...properties,
              },
            },
          ]),
        },
      );

    const responseBody =
      await response.text();

    let accepted =
      response.ok;

    try {
      const parsed =
        JSON.parse(
          responseBody,
        );

      if (
        parsed &&
        typeof parsed === "object" &&
        parsed.status === 0
      ) {
        accepted = false;
      }
    } catch {
      if (
        responseBody.trim() === "0"
      ) {
        accepted = false;
      }
    }

    if (!accepted) {
      logger.error(
        "Mixpanel billing event rejected",
        {
          eventName,
          status:
            response.status,
          response:
            responseBody.slice(
              0,
              500,
            ),
        },
      );

      return false;
    }

    logger.info(
      "Mixpanel billing event tracked",
      {
        eventName,
        distinctId:
          properties.distinct_id,
        stripeEventId:
          properties.stripeEventId,
      },
    );

    return true;
  } catch (error) {
    /*
     * Analytics must NEVER break billing.
     * Firestore remains the source of truth even
     * if Mixpanel is temporarily unavailable.
     */
    logger.error(
      "Mixpanel billing event failed",
      {
        eventName,
        message:
          error instanceof Error
            ? error.message
            : String(error),
      },
    );

    return false;
  }
}

async function trackBillingAnalytics({
  event,
  subscription,
  workspace,
  metadata,
  ids,
  customerId,
  status,
  accessAllowed,
  interval,
  priceId,
  cancellationScheduled,
}) {
  const eventName =
    getMixpanelBillingEventName({
      event,
      subscription,
    });

  if (!eventName) {
    return false;
  }

  const workspaceBilling =
    workspace?.billing &&
    typeof workspace.billing === "object"
      ? workspace.billing
      : {};

  /*
   * Prefer the Firebase user ID saved into Stripe metadata.
   * This keeps server-side billing events attached to the
   * same Mixpanel user as client-side product events.
   */
  const distinctId =
    metadata.userId ||
    clean(
      workspaceBilling.userId,
    ) ||
    clean(
      workspace.ownerUid,
    ) ||
    ids.workspaceId;

  const stripeObject =
    event?.data?.object &&
    typeof event.data.object === "object"
      ? event.data.object
      : {};

  const amountPaid =
    event?.type === "invoice.paid" &&
    typeof stripeObject.amount_paid ===
      "number"
      ? stripeObject.amount_paid / 100
      : undefined;

  const amountDue =
    (
      event?.type === "invoice.paid" ||
      event?.type ===
        "invoice.payment_failed"
    ) &&
    typeof stripeObject.amount_due ===
      "number"
      ? stripeObject.amount_due / 100
      : undefined;

  const currency =
    clean(
      stripeObject.currency,
    ).toUpperCase();

  const cancellationDetails =
    subscription?.cancellation_details &&
    typeof subscription
      .cancellation_details === "object"
      ? subscription
          .cancellation_details
      : {};

  return sendMixpanelEvent(
    eventName,
    {
      distinct_id:
        distinctId,

      /*
       * Stripe retries webhooks.
       * Using the Stripe event ID as $insert_id lets
       * Mixpanel deduplicate a retried delivery.
       */
      $insert_id:
        event.id,

      time:
        typeof event.created ===
          "number"
          ? event.created
          : Math.floor(
              Date.now() /
                1000,
            ),

      source:
        "stripe",

      environment:
        "production",

      organisationId:
        ids.organisationId,

      workspaceId:
        ids.workspaceId,

      userId:
        metadata.userId ||
        null,

      plan:
        metadata.plan ||
        clean(
          workspaceBilling.plan,
        ) ||
        null,

      interval:
        interval || null,

      priceId:
        priceId || null,

      stripeCustomerId:
        customerId || null,

      stripeSubscriptionId:
        subscription?.id ||
        null,

      stripeEventId:
        event.id,

      stripeEventType:
        event.type,

      subscriptionStatus:
        status || null,

      accessAllowed:
        accessAllowed === true,

      cancellationScheduled:
        cancellationScheduled === true,

      cancelAtPeriodEnd:
        subscription
          ?.cancel_at_period_end ===
        true,

      cancelAt:
        typeof subscription?.cancel_at ===
          "number"
          ? subscription.cancel_at
          : null,

      cancellationReason:
        clean(
          cancellationDetails.reason,
        ) || null,

      cancellationFeedback:
        clean(
          cancellationDetails.feedback,
        ) || null,

      invoiceId:
        event?.type.startsWith(
          "invoice.",
        )
          ? clean(
              stripeObject.id,
            ) || null
          : null,

      amountPaid,

      amountDue,

      currency:
        currency || null,
    },
  );
}

async function syncSubscriptionToWorkspace({
  subscription,
  event,
  fallbackIds = null,
}) {
  const metadata =
    getBillingMetadata(
      subscription?.metadata || {},
    );

  let ids = {
    organisationId:
      metadata.organisationId,

    workspaceId:
      metadata.workspaceId,
  };

  if (
    !hasWorkspaceIds(ids) &&
    fallbackIds
  ) {
    ids = {
      organisationId:
        clean(
          fallbackIds.organisationId,
        ),

      workspaceId:
        clean(
          fallbackIds.workspaceId,
        ),
    };
  }

  if (!hasWorkspaceIds(ids)) {
    logger.warn(
      "Stripe subscription has no Bantico workspace metadata",
      {
        eventId:
          event.id,

        eventType:
          event.type,

        subscriptionId:
          subscription?.id || null,
      },
    );

    return false;
  }

  const workspaceRef =
    db
      .collection("Organisation")
      .doc(ids.organisationId)
      .collection("WorkSpace")
      .doc(ids.workspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new Error(
      `Workspace not found: Organisation/${ids.organisationId}/WorkSpace/${ids.workspaceId}`,
    );
  }

  const workspace =
    workspaceSnapshot.data() || {};

  const status =
    clean(
      subscription.status,
    ).toLowerCase();

  const accessAllowed =
    subscriptionAllowsAccess(
      status,
    );

  const customerId =
    getStripeId(
      subscription.customer,
    );

  const {
    priceId,
    interval: priceInterval,
  } =
    getSubscriptionPriceInfo(
      subscription,
    );

  /**
   * Prefer Bantico metadata.
   * Fall back to the actual Stripe Price interval.
   */
  const interval =
    metadata.interval ||
    priceInterval;


  const workspaceBilling =
    workspace.billing &&
    typeof workspace.billing === "object"
      ? workspace.billing
      : {};

  const effectivePlan =
    metadata.plan ||
    clean(
      workspaceBilling.plan,
    ).toLowerCase();

  const effectiveInterval =
    interval ||
    clean(
      workspaceBilling.interval,
    ).toLowerCase();

  const aiCreditLimit =
    getAiCreditLimit(
      effectivePlan,
      effectiveInterval,
    );

  const aiCreditPeriod =
    getSubscriptionCreditPeriod(
      subscription,
    );

  /**
   * Stripe can schedule cancellation using:
   *
   * 1. cancel_at_period_end = true
   * 2. cancel_at = future timestamp
   *
   * Customer Portal can use cancel_at,
   * so Bantico tracks both forms.
   */
  const cancelAtPeriodEnd =
    subscription.cancel_at_period_end ===
    true;

  const cancelAt =
    toFirestoreTimestamp(
      subscription.cancel_at,
    );

  const cancellationScheduled =
    cancelAtPeriodEnd ||
    Boolean(
      subscription.cancel_at,
    );

  const billingUpdate = {
    "billing.status":
      status || "unknown",

    "billing.accessAllowed":
      accessAllowed,

    "billing.stripeCustomerId":
      customerId || null,

    "billing.stripeSubscriptionId":
      subscription.id || null,

    "billing.cancelAtPeriodEnd":
      cancelAtPeriodEnd,

    "billing.cancellationScheduled":
      cancellationScheduled,

    "billing.cancelAt":
      cancelAt,

    "billing.canceledAt":
      toFirestoreTimestamp(
        subscription.canceled_at,
      ),

    "billing.endedAt":
      toFirestoreTimestamp(
        subscription.ended_at,
      ),

    "billing.lastStripeEventId":
      event.id,

    "billing.lastStripeEventType":
      event.type,

    "billing.lastStripeEventCreated":
      toFirestoreTimestamp(
        event.created,
      ),

    "billing.updatedAt":
      FieldValue.serverTimestamp(),
  };

  /**
   * Keep Bantico billing information synchronized
   * with the actual Stripe Subscription.
   */
  if (metadata.userId) {
    billingUpdate[
      "billing.userId"
    ] = metadata.userId;
  }

  if (metadata.plan) {
    billingUpdate[
      "billing.plan"
    ] = metadata.plan;
  }

  if (interval) {
    billingUpdate[
      "billing.interval"
    ] = interval;
  }

  if (priceId) {
    billingUpdate[
      "billing.priceId"
    ] = priceId;
  }

  /*
   * Legacy AI-credit allocation only.
   *
   * Current paid plans use sourcing credits and intentionally do not
   * enter this block. Their sourcing allowance is derived from
   * billing.plan by the sourcing-credit engine.
   *
   * The period key below only protects the legacy AI-credit allowance
   * from duplicate Stripe webhook deliveries.
   */
  if (aiCreditLimit !== null) {
    billingUpdate[
      "billing.aiCreditsLimit"
    ] = aiCreditLimit;

    billingUpdate[
      "billing.aiCreditsPolicyVersion"
    ] = AI_CREDIT_POLICY_VERSION;

    if (aiCreditPeriod.start) {
      billingUpdate[
        "billing.aiCreditsPeriodStart"
      ] = toFirestoreTimestamp(
        aiCreditPeriod.start,
      );
    }

    if (aiCreditPeriod.end) {
      billingUpdate[
        "billing.aiCreditsPeriodEnd"
      ] = toFirestoreTimestamp(
        aiCreditPeriod.end,
      );
    }

    const previousPeriodKey =
      clean(
        workspaceBilling.aiCreditsPeriodKey,
      );

    const existingUsed =
      Number(
        workspaceBilling.aiCreditsUsed,
      );

    const hasExistingCounter =
      Number.isFinite(existingUsed) &&
      existingUsed >= 0;

    const eligibleToInitialize =
      status === "active" ||
      status === "trialing";

    const startsNewPaidPeriod =
      eventCanResetAiCredits(
        event.type,
      ) &&
      Boolean(
        aiCreditPeriod.key,
      ) &&
      previousPeriodKey !==
        aiCreditPeriod.key;

    const shouldInitialize =
      eligibleToInitialize &&
      !hasExistingCounter;

    if (
      shouldInitialize ||
      startsNewPaidPeriod
    ) {
      billingUpdate[
        "billing.aiCreditsUsed"
      ] = 0;

      billingUpdate[
        "billing.aiCreditsReserved"
      ] = 0;

      billingUpdate[
        "billing.aiCreditUsageByFeature"
      ] = {
        discover_search: 0,
        opportunity_analysis: 0,
        relationship_enrichment: 0,
        watchlist_analysis: 0,
        reddit_reply: 0,
      };

      if (aiCreditPeriod.key) {
        billingUpdate[
          "billing.aiCreditsPeriodKey"
        ] = aiCreditPeriod.key;
      }

      billingUpdate[
        "billing.aiCreditsLastResetAt"
      ] = FieldValue.serverTimestamp();

      billingUpdate[
        "billing.aiCreditsLastResetEventId"
      ] = event.id;
    }
  }

  await workspaceRef.update(
    billingUpdate,
  );

  /*
   * Firestore is updated first. Mixpanel is analytics only
   * and can never prevent a billing state change.
   */
  await trackBillingAnalytics({
    event,
    subscription,
    workspace,
    metadata,
    ids,
    customerId,
    status,
    accessAllowed,
    interval,
    priceId,
    cancellationScheduled,
  });

  logger.info(
    "Bantico workspace billing updated",
    {
      organisationId:
        ids.organisationId,

      workspaceId:
        ids.workspaceId,

      eventId:
        event.id,

      eventType:
        event.type,

      subscriptionId:
        subscription.id,

      customerId,

      status,

      accessAllowed,

      plan:
        metadata.plan,

      interval,

      priceId,

      aiCreditLimit,

      aiCreditPeriodKey:
        aiCreditPeriod.key ||
        null,

      cancelAtPeriodEnd,

      cancellationScheduled,

      cancelAt:
        subscription.cancel_at ||
        null,
    },
  );

  return true;
}

/*
 * Automatic onboarding: the first successful checkout of a workspace asks the
 * reply engine (functions/Agents/ReplyAgent.js onReplyPlaybookRequest) to draft
 * the customer's playbook and email them "Quick check before we start" from
 * Alicia. Their reply updates it; one click approves it. Runs once per
 * workspace (skipped when a playbook or an open request already exists), so
 * Stripe retries and later orders never send it twice. Never blocks billing.
 */
async function requestPlaybookOnboarding(ids, eventId) {
  try {
    const ref = db
      .collection("Organisation").doc(ids.organisationId)
      .collection("WorkSpace").doc(ids.workspaceId);
    const started = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return false;
      const ws = snap.data() || {};
      const playbook = ws.replyPlaybook && typeof ws.replyPlaybook === "object" ? ws.replyPlaybook : {};
      const request = ws.replyPlaybookRequest && typeof ws.replyPlaybookRequest === "object" ? ws.replyPlaybookRequest : {};
      if (Number(playbook.version || 0) > 0 || Number(request.at || 0) > 0) return false;
      tx.set(ref, {
        replyPlaybookRequest: { at: Date.now(), source: "checkout", sendEmail: true, stripeEventId: eventId },
      }, { merge: true });
      return true;
    });
    logger.info("Playbook onboarding after checkout", { ...ids, eventId, started });
  } catch (error) {
    logger.error("Playbook onboarding request failed", { ...ids, eventId, message: error.message });
  }
}

function getInvoiceSubscriptionId(
  invoice,
) {
  return getStripeId(
    invoice?.parent
      ?.subscription_details
      ?.subscription ||
      invoice?.subscription,
  );
}

exports.stripeBillingWebhook =
  onRequest(
    {
      secrets: [
        "STRIPE_SECRET_KEY",
        "STRIPE_WEBHOOK_SECRET",
        "MIXPANEL_TOKEN",
      ],
    },

    async (req, res) => {
      if (req.method !== "POST") {
        return res
          .status(405)
          .send(
            "Method Not Allowed",
          );
      }

      const signature =
        req.headers[
          "stripe-signature"
        ];

      if (!signature) {
        logger.warn(
          "Stripe webhook request missing signature",
        );

        return res
          .status(400)
          .send(
            "Missing Stripe-Signature header",
          );
      }

      const stripe =
        new Stripe(
          process.env
            .STRIPE_SECRET_KEY,
        );

      let event;

      try {
        event =
          stripe.webhooks.constructEvent(
            req.rawBody,
            signature,
            process.env
              .STRIPE_WEBHOOK_SECRET,
          );
      } catch (error) {
        logger.error(
          "Stripe webhook signature verification failed",
          {
            message:
              error.message,
          },
        );

        return res
          .status(400)
          .send(
            "Webhook signature verification failed",
          );
      }

      logger.info(
        "Stripe billing event received",
        {
          eventId:
            event.id,

          eventType:
            event.type,

          livemode:
            event.livemode,
        },
      );

      try {
        /**
         * Extra production safety:
         * this webhook should only process live Stripe events.
         */
        if (event.livemode !== true) {
          logger.warn(
            "Ignoring non-live Stripe event on production webhook",
            {
              eventId:
                event.id,

              eventType:
                event.type,
            },
          );

          return res
            .status(200)
            .json({
              received: true,
              ignored: true,
            });
        }

        switch (event.type) {
          /**
           * Initial successful Checkout.
           */
          case "checkout.session.completed": {
            const session =
              event.data.object;

            /*
             * Every paid checkout (subscription or one-time order) starts
             * onboarding once per workspace.
             */
            const onboardingIds =
              getWorkspaceIds(
                session.metadata || {},
              );

            if (
              hasWorkspaceIds(onboardingIds) &&
              session.payment_status !== "unpaid"
            ) {
              await requestPlaybookOnboarding(
                onboardingIds,
                event.id,
              );
            }

            if (
              session.mode !==
              "subscription"
            ) {
              break;
            }

            const sessionMetadata =
              getBillingMetadata(
                session.metadata || {},
              );

            const ids = {
              organisationId:
                sessionMetadata.organisationId,

              workspaceId:
                sessionMetadata.workspaceId,
            };

            if (!hasWorkspaceIds(ids)) {
              throw new Error(
                `Checkout Session ${session.id} is missing organisationId/workspaceId metadata`,
              );
            }

            const subscriptionId =
              getStripeId(
                session.subscription,
              );

            if (!subscriptionId) {
              throw new Error(
                `Checkout Session ${session.id} has no subscription ID`,
              );
            }

            /**
             * Preserve ALL Bantico metadata on the
             * Stripe Subscription.
             *
             * This is important because future
             * subscription/invoice events need to know:
             *
             * organisationId
             * workspaceId
             * userId
             * plan
             * interval
             */
            const subscriptionMetadata = {
              organisationId:
                ids.organisationId,

              workspaceId:
                ids.workspaceId,
            };

            if (sessionMetadata.userId) {
              subscriptionMetadata.userId =
                sessionMetadata.userId;
            }

            if (sessionMetadata.plan) {
              subscriptionMetadata.plan =
                sessionMetadata.plan;
            }

            if (sessionMetadata.interval) {
              subscriptionMetadata.interval =
                sessionMetadata.interval;
            }

            await stripe.subscriptions.update(
              subscriptionId,
              {
                metadata:
                  subscriptionMetadata,
              },
            );

            const subscription =
              await stripe.subscriptions.retrieve(
                subscriptionId,
              );

            await syncSubscriptionToWorkspace({
              subscription,
              event,
              fallbackIds:
                ids,
            });

            /*
             * Welcome email is intentionally NOT sent from this Stripe webhook.
             *
             * Updating billing.status/accessAllowed above writes the WorkSpace
             * document. functions/Emails/welcomeEmail.js watches that document
             * and sends the paid welcome email automatically when billing
             * becomes active/trialing.
             */

            break;
          }

          /**
           * Initial subscription creation.
           */
          case "customer.subscription.created": {
            const subscription =
              await getCurrentSubscription(
                stripe,
                event.data.object,
              );

            if (subscription) {
              await syncSubscriptionToWorkspace({
                subscription,
                event,
              });
            }

            break;
          }

          /**
           * Handles:
           *
           * scheduled cancellation
           * cancellation reversed
           * plan changes
           * interval changes
           * status changes
           */
          case "customer.subscription.updated": {
            const subscription =
              await getCurrentSubscription(
                stripe,
                event.data.object,
              );

            if (subscription) {
              await syncSubscriptionToWorkspace({
                subscription,
                event,
              });
            }

            break;
          }

          /**
           * Subscription has actually ended.
           *
           * status becomes canceled and
           * accessAllowed becomes false.
           */
          case "customer.subscription.deleted": {
            const subscription =
              event.data.object;

            await syncSubscriptionToWorkspace({
              subscription,
              event,
            });

            break;
          }

          /**
           * Successful initial or recurring payment.
           */
          case "invoice.paid": {
            const invoice =
              event.data.object;

            const subscriptionId =
              getInvoiceSubscriptionId(
                invoice,
              );

            if (!subscriptionId) {
              logger.info(
                "Paid invoice is not attached to a subscription",
                {
                  invoiceId:
                    invoice.id,
                },
              );

              break;
            }

            const subscription =
              await getCurrentSubscription(
                stripe,
                subscriptionId,
              );

            if (subscription) {
              await syncSubscriptionToWorkspace({
                subscription,
                event,
              });
            }

            break;
          }

          /**
           * Payment failed.
           *
           * past_due remains temporarily allowed so
           * one failed payment does not immediately
           * lock the customer out.
           */
          case "invoice.payment_failed": {
            const invoice =
              event.data.object;

            const subscriptionId =
              getInvoiceSubscriptionId(
                invoice,
              );

            if (!subscriptionId) {
              logger.warn(
                "Failed invoice is not attached to a subscription",
                {
                  invoiceId:
                    invoice.id,
                },
              );

              break;
            }

            const subscription =
              await getCurrentSubscription(
                stripe,
                subscriptionId,
              );

            if (subscription) {
              await syncSubscriptionToWorkspace({
                subscription,
                event,
              });
            }

            break;
          }

          default: {
            logger.info(
              "Unhandled Stripe billing event",
              {
                eventId:
                  event.id,

                eventType:
                  event.type,
              },
            );
          }
        }

        return res
          .status(200)
          .json({
            received: true,
          });
      } catch (error) {
        logger.error(
          "Stripe billing webhook processing failed",
          {
            eventId:
              event.id,

            eventType:
              event.type,

            message:
              error.message,

            stack:
              error.stack,
          },
        );

        return res
          .status(500)
          .send(
            "Webhook processing failed",
          );
      }
    },
  );