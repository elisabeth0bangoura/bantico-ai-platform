// functions/Integrations/stripe/stripeCreateSubscription.js

const { onRequest } = require("firebase-functions/v2/https");
const logger = require("firebase-functions/logger");
const { defineSecret, defineString } = require("firebase-functions/params");
const admin = require("firebase-admin");
const Stripe = require("stripe");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const { FieldValue } = admin.firestore;

const STRIPE_SECRET_KEY_TEST = defineSecret("STRIPE_SECRET_KEY_TEST");

const STRIPE_TEST_PRICE_100K_MONTHLY = defineString("STRIPE_TEST_PRICE_100K_MONTHLY");
const STRIPE_TEST_PRICE_100K_YEARLY = defineString("STRIPE_TEST_PRICE_100K_YEARLY");
const STRIPE_TEST_PRICE_300K_MONTHLY = defineString("STRIPE_TEST_PRICE_300K_MONTHLY");
const STRIPE_TEST_PRICE_300K_YEARLY = defineString("STRIPE_TEST_PRICE_300K_YEARLY");
const STRIPE_TEST_PRICE_500K_MONTHLY = defineString("STRIPE_TEST_PRICE_500K_MONTHLY");
const STRIPE_TEST_PRICE_500K_YEARLY = defineString("STRIPE_TEST_PRICE_500K_YEARLY");
const STRIPE_TEST_PRICE_1M_MONTHLY = defineString("STRIPE_TEST_PRICE_1M_MONTHLY");
const STRIPE_TEST_PRICE_1M_YEARLY = defineString("STRIPE_TEST_PRICE_1M_YEARLY");
const STRIPE_TEST_PRICE_2_5M_MONTHLY = defineString("STRIPE_TEST_PRICE_2_5M_MONTHLY");
const STRIPE_TEST_PRICE_2_5M_YEARLY = defineString("STRIPE_TEST_PRICE_2_5M_YEARLY");
const STRIPE_TEST_PRICE_5M_MONTHLY = defineString("STRIPE_TEST_PRICE_5M_MONTHLY");
const STRIPE_TEST_PRICE_5M_YEARLY = defineString("STRIPE_TEST_PRICE_5M_YEARLY");
const STRIPE_TEST_PRICE_10M_MONTHLY = defineString("STRIPE_TEST_PRICE_10M_MONTHLY");
const STRIPE_TEST_PRICE_10M_YEARLY = defineString("STRIPE_TEST_PRICE_10M_YEARLY");
const STRIPE_TEST_PRICE_15M_MONTHLY = defineString("STRIPE_TEST_PRICE_15M_MONTHLY");
const STRIPE_TEST_PRICE_15M_YEARLY = defineString("STRIPE_TEST_PRICE_15M_YEARLY");
const STRIPE_TEST_PRICE_20M_MONTHLY = defineString("STRIPE_TEST_PRICE_20M_MONTHLY");
const STRIPE_TEST_PRICE_20M_YEARLY = defineString("STRIPE_TEST_PRICE_20M_YEARLY");
const STRIPE_TEST_PRICE_25M_MONTHLY = defineString("STRIPE_TEST_PRICE_25M_MONTHLY");
const STRIPE_TEST_PRICE_25M_YEARLY = defineString("STRIPE_TEST_PRICE_25M_YEARLY");

const PRICE_MAP = {
  monthly: {
    "100K": STRIPE_TEST_PRICE_100K_MONTHLY,
    "300K": STRIPE_TEST_PRICE_300K_MONTHLY,
    "500K": STRIPE_TEST_PRICE_500K_MONTHLY,
    "1M": STRIPE_TEST_PRICE_1M_MONTHLY,
    "2_5M": STRIPE_TEST_PRICE_2_5M_MONTHLY,
    "5M": STRIPE_TEST_PRICE_5M_MONTHLY,
    "10M": STRIPE_TEST_PRICE_10M_MONTHLY,
    "15M": STRIPE_TEST_PRICE_15M_MONTHLY,
    "20M": STRIPE_TEST_PRICE_20M_MONTHLY,
    "25M": STRIPE_TEST_PRICE_25M_MONTHLY,
  },
  annually: {
    "100K": STRIPE_TEST_PRICE_100K_YEARLY,
    "300K": STRIPE_TEST_PRICE_300K_YEARLY,
    "500K": STRIPE_TEST_PRICE_500K_YEARLY,
    "1M": STRIPE_TEST_PRICE_1M_YEARLY,
    "2_5M": STRIPE_TEST_PRICE_2_5M_YEARLY,
    "5M": STRIPE_TEST_PRICE_5M_YEARLY,
    "10M": STRIPE_TEST_PRICE_10M_YEARLY,
    "15M": STRIPE_TEST_PRICE_15M_YEARLY,
    "20M": STRIPE_TEST_PRICE_20M_YEARLY,
    "25M": STRIPE_TEST_PRICE_25M_YEARLY,
  },
};

const PLAN_MONTHLY_PRICE = {
  "100K": 19,
  "300K": 29,
  "500K": 49,
  "1M": 79,
  "2_5M": 129,
  "5M": 229,
  "10M": 399,
  "15M": 549,
  "20M": 699,
  "25M": 889,
};

function getBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  return req.body;
}

function getStripeClient() {
  const key = STRIPE_SECRET_KEY_TEST.value();
  if (!key) throw new Error("Missing STRIPE_SECRET_KEY_TEST");
  return new Stripe(key, { apiVersion: "2024-06-20" });
}

function getPriceId(planKey, billingCycle) {
  const priceParam = PRICE_MAP?.[billingCycle]?.[planKey];
  const priceId = priceParam ? priceParam.value() : null;
  if (!priceId) {
    throw new Error(`Missing Stripe price for plan "${planKey}" / "${billingCycle}"`);
  }
  return priceId;
}

function getPlanAmounts(planKey, billingCycle) {
  const monthlyPrice = PLAN_MONTHLY_PRICE[planKey] ?? 0;
  const cashRevenue = billingCycle === "annually" ? monthlyPrice * 12 : monthlyPrice;
  const mrrRevenue = monthlyPrice;

  return {
    monthlyPrice,
    cashRevenue,
    mrrRevenue,
  };
}

function normalizeOptionalString(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  return str.length ? str : null;
}

function metadataValue(value) {
  const normalized = normalizeOptionalString(value);
  return normalized || "";
}

async function verifyFirebaseUser(req) {
  const authHeader = req.headers.authorization || "";
  if (!authHeader.startsWith("Bearer ")) {
    const err = new Error("Missing Authorization Bearer token");
    err.statusCode = 401;
    throw err;
  }

  const decoded = await admin.auth().verifyIdToken(authHeader.slice(7).trim());
  const userRecord = await admin.auth().getUser(decoded.uid);
  const email = userRecord.email || decoded.email || null;

  if (!email) {
    const err = new Error("Authenticated user has no email");
    err.statusCode = 400;
    throw err;
  }

  return {
    uid: decoded.uid,
    email,
    name: userRecord.displayName || decoded.name || null,
  };
}

function buildCustomerMetadata(uid, tracking = {}) {
  return {
    firebaseUid: uid,
    uid,
    visitorId: metadataValue(tracking.visitorId),
    bntCampaignId: metadataValue(tracking.campaignId),
    bntLinkId: metadataValue(tracking.linkId),
    bntSessionId: metadataValue(tracking.sessionId),
  };
}

async function getOrCreateStripeCustomer(stripe, { uid, email, name }, tracking = {}) {
  const customerRef = db.collection("stripeCustomers").doc(uid);
  const customerSnap = await customerRef.get();
  const customerMetadata = buildCustomerMetadata(uid, tracking);

  if (customerSnap.exists) {
    const existingId = customerSnap.get("customerId");
    if (existingId) {
      try {
        const existing = await stripe.customers.retrieve(existingId);

        if (existing && !existing.deleted) {
          await stripe.customers.update(existing.id, {
            email,
            name: name || undefined,
            metadata: customerMetadata,
          });

          await customerRef.set(
            {
              customerId: existing.id,
              uid,
              email,
              name: name || null,
              visitorId: normalizeOptionalString(tracking.visitorId),
              campaignId: normalizeOptionalString(tracking.campaignId),
              linkId: normalizeOptionalString(tracking.linkId),
              sessionId: normalizeOptionalString(tracking.sessionId),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true }
          );

          return existing.id;
        }
      } catch (err) {
        logger.warn("Stored Stripe customer not retrievable, recreating", {
          uid,
          existingId,
          error: err.message,
        });
      }
    }
  }

  const customer = await stripe.customers.create({
    email,
    name: name || undefined,
    metadata: customerMetadata,
  });

  await customerRef.set(
    {
      customerId: customer.id,
      uid,
      email,
      name: name || null,
      visitorId: normalizeOptionalString(tracking.visitorId),
      campaignId: normalizeOptionalString(tracking.campaignId),
      linkId: normalizeOptionalString(tracking.linkId),
      sessionId: normalizeOptionalString(tracking.sessionId),
      updatedAt: FieldValue.serverTimestamp(),
      ...(customerSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    },
    { merge: true }
  );

  return customer.id;
}

async function updateVisitorByVisitorIdOrFingerprint(visitorId, updater) {
  if (!visitorId) return false;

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

async function markVisitorCheckoutStarted(
  visitorId,
  {
    planKey,
    billingCycle,
    priceId,
    subscriptionId,
    customerId,
    campaignId,
    linkId,
    sessionId,
  }
) {
  if (!visitorId) {
    logger.warn("[markVisitorCheckoutStarted] no visitorId provided");
    return;
  }

  try {
    const { monthlyPrice, cashRevenue, mrrRevenue } = getPlanAmounts(
      planKey,
      billingCycle
    );

    const payload = {
      selectedPlanKey: planKey,
      selectedBillingCycle: billingCycle,
      selectedPriceId: priceId || null,
      selectedPlanMonthlyPrice: monthlyPrice,
      selectedCashRevenue: cashRevenue,
      selectedMrrRevenue: mrrRevenue,
      checkoutSubscriptionId: subscriptionId || null,
      checkoutCustomerId: customerId || null,
      checkoutCampaignId: campaignId || null,
      checkoutLinkId: linkId || null,
      checkoutSessionId: sessionId || null,
      checkoutStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const found = await updateVisitorByVisitorIdOrFingerprint(
      visitorId,
      async (ref, path) => {
        logger.info(`[markVisitorCheckoutStarted] found visitor at ${path}`);
        await ref.set(payload, { merge: true });
      }
    );

    if (!found) {
      logger.warn(
        `[markVisitorCheckoutStarted] visitor not found for visitorId=${visitorId}`
      );
    }
  } catch (err) {
    logger.error(`[markVisitorCheckoutStarted] failed: ${err.message}`, {
      stack: err.stack,
      visitorId,
    });
  }
}

async function markVisitorAsBuyer(
  visitorId,
  { planKey, billingCycle, priceId, subscriptionId, customerId }
) {
  if (!visitorId) {
    logger.warn("[markVisitorAsBuyer] no visitorId provided");
    return;
  }

  logger.info(
    `[markVisitorAsBuyer] starting lookup for visitorId=${visitorId} planKey=${planKey} billingCycle=${billingCycle}`
  );

  try {
    const { monthlyPrice, cashRevenue, mrrRevenue } = getPlanAmounts(
      planKey,
      billingCycle
    );

    const payload = {
      isBuyer: true,
      revenue: mrrRevenue,
      cashRevenue,
      mrrRevenue,
      planKey,
      billingCycle,
      priceId: priceId || null,
      planMonthlyPrice: monthlyPrice,
      subscriptionId: subscriptionId || null,
      customerId: customerId || null,
      convertedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    const found = await updateVisitorByVisitorIdOrFingerprint(
      visitorId,
      async (ref, path) => {
        logger.info(`[markVisitorAsBuyer] found visitor at ${path}`);
        await ref.update(payload);
      }
    );

    if (!found) {
      logger.warn(`[markVisitorAsBuyer] visitor not found for visitorId=${visitorId}`);
      return;
    }

    logger.info(`[markVisitorAsBuyer] ✅ updatedAsBuyer] ✅ updated buyer fields for ${visitorId}`);
  } catch (err) {
    logger.error(`[markVisitorAsBuyer] ❌ error: ${err.message}`, {
      stack: err.stack,
    });
  }
}

const createStripeSubscription = onRequest(
  {
    cors: true,
    timeoutSeconds: 60,
    memory: "256MiB",
    secrets: [STRIPE_SECRET_KEY_TEST],
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    try {
      const body = getBody(req);
      const planKey = normalizeOptionalString(body.planKey);
      const billingCycle = normalizeOptionalString(body.billingCycle);
      const visitorId = normalizeOptionalString(body.visitorId);
      const campaignId = normalizeOptionalString(body.campaignId);
      const linkId = normalizeOptionalString(body.linkId);
      const sessionId = normalizeOptionalString(body.sessionId);

      if (!planKey) {
        res.status(400).json({ error: "Missing planKey" });
        return;
      }

      if (billingCycle !== "monthly" && billingCycle !== "annually") {
        res.status(400).json({ error: 'billingCycle must be "monthly" or "annually"' });
        return;
      }

      const stripe = getStripeClient();
      const user = await verifyFirebaseUser(req);
      const priceId = getPriceId(planKey, billingCycle);
      const customerId = await getOrCreateStripeCustomer(
        stripe,
        user,
        { visitorId, campaignId, linkId, sessionId }
      );

      const { monthlyPrice, cashRevenue, mrrRevenue } = getPlanAmounts(
        planKey,
        billingCycle
      );

      const subscription = await stripe.subscriptions.create({
        customer: customerId,
        items: [{ price: priceId }],
        payment_behavior: "default_incomplete",
        collection_method: "charge_automatically",
        payment_settings: {
          save_default_payment_method: "on_subscription",
          payment_method_types: ["card"],
        },
        expand: ["latest_invoice.payment_intent"],
        metadata: {
          firebaseUid: user.uid,
          uid: user.uid,
          planKey,
          billingCycle,
          visitorId: metadataValue(visitorId),
          bntCampaignId: metadataValue(campaignId),
          bntLinkId: metadataValue(linkId),
          bntSessionId: metadataValue(sessionId),
          env: "test",
        },
      });

      let latestInvoice = subscription.latest_invoice;
      if (typeof latestInvoice === "string") {
        latestInvoice = await stripe.invoices.retrieve(latestInvoice, {
          expand: ["payment_intent"],
        });
      }

      if (!latestInvoice || typeof latestInvoice === "string") {
        res.status(500).json({ error: "Failed to load latest invoice" });
        return;
      }

      let paymentIntent = latestInvoice.payment_intent;
      if (typeof paymentIntent === "string") {
        paymentIntent = await stripe.paymentIntents.retrieve(paymentIntent);
      }

      if (!paymentIntent || !paymentIntent.client_secret) {
        res.status(500).json({ error: "Failed to create subscription payment intent" });
        return;
      }

      await db
        .collection("stripeSubscriptions")
        .doc(subscription.id)
        .set(
          {
            uid: user.uid,
            email: user.email,
            customerId,
            subscriptionId: subscription.id,
            status: subscription.status,
            planKey,
            billingCycle,
            priceId,
            monthlyPrice,
            cashRevenue,
            mrrRevenue,
            visitorId: visitorId || null,
            campaignId: campaignId || null,
            linkId: linkId || null,
            sessionId: sessionId || null,
            latestInvoiceId: latestInvoice.id,
            paymentIntentId: paymentIntent.id,
            mode: "test",
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

      if (visitorId) {
        await markVisitorCheckoutStarted(visitorId, {
          planKey,
          billingCycle,
          priceId,
          subscriptionId: subscription.id,
          customerId,
          campaignId,
          linkId,
          sessionId,
        });
      }

      res.status(200).json({
        clientSecret: paymentIntent.client_secret,
        subscriptionId: subscription.id,
        customerId,
        status: subscription.status,
      });
    } catch (error) {
      logger.error("createStripeSubscription failed", {
        message: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : null,
      });

      const statusCode =
        error?.statusCode && Number.isFinite(Number(error.statusCode))
          ? Number(error.statusCode)
          : 500;

      res.status(statusCode).json({
        error: error instanceof Error ? error.message : "Internal server error",
      });
    }
  }
);

module.exports = { createStripeSubscription }; 