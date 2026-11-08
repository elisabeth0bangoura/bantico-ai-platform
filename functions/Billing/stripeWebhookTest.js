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

const BILLING_PLANS = new Set([
  "starter",
  "pro",
  "business",
  "advanced",
  "scale",
]);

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

  /*
   * Prefer the interval stored in Bantico metadata.
   * If it is missing, use Stripe's actual recurring Price interval.
   */
  const interval =
    metadata.interval ||
    priceInterval;

  /*
   * Stripe can schedule cancellation in two ways:
   *
   * 1. cancel_at_period_end = true
   * 2. cancel_at = future timestamp
   *
   * Customer Portal can use the second form, so store both.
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

  /*
   * Keep Bantico billing details synchronized with the
   * actual Stripe Subscription.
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

exports.stripeSandboxBillingWebhook =
  onRequest(
    {
      secrets: [
        "STRIPE_TEST_SECRET_KEY",
        "STRIPE_TEST_WEBHOOK_SECRET",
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
            .STRIPE_TEST_SECRET_KEY,
        );

      let event;

      try {
        event =
          stripe.webhooks.constructEvent(
            req.rawBody,
            signature,
            process.env
              .STRIPE_TEST_WEBHOOK_SECRET,
          );
      } catch (error) {
        logger.error(
          "Stripe sandbox webhook signature verification failed",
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
        "Stripe sandbox billing event received",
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
        switch (event.type) {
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

            /*
             * IMPORTANT:
             *
             * Preserve ALL Bantico metadata on the Stripe Subscription.
             *
             * Previously we replaced the metadata with only:
             * organisationId + workspaceId.
             *
             * That removed plan, interval and userId.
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

          case "customer.subscription.deleted": {
            const subscription =
              event.data.object;

            await syncSubscriptionToWorkspace({
              subscription,
              event,
            });

            break;
          }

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
              "Unhandled Stripe sandbox billing event",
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
          "Stripe sandbox billing webhook processing failed",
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