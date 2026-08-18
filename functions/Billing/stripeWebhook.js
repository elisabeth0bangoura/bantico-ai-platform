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
      plan === "individual" ||
      plan === "team"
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

  await workspaceRef.update(
    billingUpdate,
  );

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

      cancelAtPeriodEnd,

      cancellationScheduled,

      cancelAt:
        subscription.cancel_at ||
        null,
    },
  );

  return true;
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