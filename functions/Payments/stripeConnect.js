const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const Stripe = require("stripe");
const crypto = require("crypto");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();

const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");
const STRIPE_CONNECT_WEBHOOK_SECRET = defineSecret(
  "STRIPE_CONNECT_WEBHOOK_SECRET"
);

const REGION = "europe-west3";

const STRIPE_CONNECT_REFRESH_URL =
  "https://stripeconnectrefresh-snzoakuexq-ey.a.run.app";

const DEFAULT_APP_ORIGIN = "https://app.bantico.com";

const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
  "http://localhost:3003",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:3002",
  "http://127.0.0.1:3003",
  "https://bantico.com",
  "https://www.bantico.com",
  "https://app.bantico.com",
]);

function getOrigin(req) {
  const origin = String(req.headers.origin || "").trim();

  if (ALLOWED_ORIGINS.has(origin)) return origin;

  return DEFAULT_APP_ORIGIN;
}

function setCors(req, res) {
  const origin = getOrigin(req);

  res.set("Access-Control-Allow-Origin", origin);
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function createStripe() {
  return new Stripe(STRIPE_SECRET_KEY.value(), {
    apiVersion: "2024-06-20",
  });
}

async function requireAuth(req) {
  const header = String(req.headers.authorization || "");
  const match = header.match(/^Bearer (.+)$/);

  if (!match) {
    const error = new Error("Missing Authorization Bearer token.");
    error.status = 401;
    throw error;
  }

  const decoded = await admin.auth().verifyIdToken(match[1]);

  if (!decoded?.uid) {
    const error = new Error("Invalid auth token.");
    error.status = 401;
    throw error;
  }

  return decoded.uid;
}

function makeState() {
  return crypto.randomBytes(18).toString("hex");
}

function normalizeStripeStatus(account) {
  if (account.charges_enabled && account.payouts_enabled) return "active";
  if (account.details_submitted) return "reviewing";
  return "pending";
}

function cleanUrl(value) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  try {
    const withProtocol = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    const url = new URL(withProtocol);

    if (!url.hostname || url.hostname === "localhost") return "";

    return url.toString();
  } catch {
    return "";
  }
}

async function loadBusiness(uid) {
  const snap = await db.doc(`businesses/${uid}`).get();
  return snap.exists ? snap.data() || {} : {};
}

function getBusinessEmail(business) {
  return (
    business.email ||
    business.ownerEmail ||
    business.notificationEmail ||
    business.billingEmail ||
    business.contactEmail ||
    undefined
  );
}

function getBusinessName(business) {
  return (
    business.freelancerName ||
    business.workspaceName ||
    business.businessName ||
    business.companyName ||
    business.name ||
    "Bantico user"
  );
}

function getBusinessUrl(business) {
  return (
    cleanUrl(business.websiteUrl) ||
    cleanUrl(business.business_domain_link) ||
    cleanUrl(business.domain) ||
    "https://bantico.com"
  );
}

function isConnectSetupError(error) {
  const message = String(error?.message || "").toLowerCase();

  return (
    message.includes("signed up for connect") ||
    message.includes("register your platform") ||
    message.includes("complete your platform profile") ||
    message.includes("dashboard.stripe.com/connect")
  );
}

function cleanString(value = "") {
  return String(value ?? "").trim();
}

function pickFirst(...values) {
  for (const value of values) {
    const clean = cleanString(value);
    if (clean) return clean;
  }

  return "";
}

function removeUndefined(value) {
  if (Array.isArray(value)) {
    return value.map(removeUndefined).filter((item) => item !== undefined);
  }

  if (value && typeof value === "object") {
    const result = {};

    Object.entries(value).forEach(([key, item]) => {
      const clean = removeUndefined(item);
      if (clean !== undefined) result[key] = clean;
    });

    return result;
  }

  if (value === undefined) return undefined;

  return value;
}

function getStripeObjectId(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value.id === "string") return value.id;
  return "";
}

function getSafeErrorPayload(error) {
  if (isConnectSetupError(error)) {
    return {
      status: 409,
      message:
        "Stripe Connect is not enabled for the Stripe secret key currently saved in Firebase. Open the same Stripe sandbox/account, finish Connect Platform setup, copy that account's secret key from Developers → API keys, then update STRIPE_SECRET_KEY in Firebase.",
      stripeMessage: error?.message || "",
    };
  }

  return {
    status: error?.status || error?.statusCode || 500,
    message: error?.message || "Stripe Connect request failed.",
    stripeMessage: error?.message || "",
  };
}

async function createOrReuseConnectedAccount({
  stripe,
  uid,
  business,
  stripeRef,
  existing,
}) {
  let accountId = String(existing.accountId || "").trim();

  if (accountId) {
    try {
      const account = await stripe.accounts.retrieve(accountId);

      await stripeRef.set(
        {
          accountId,
          accountType: "standard",
          provider: "stripe_connect",
          status: normalizeStripeStatus(account),
          chargesEnabled: !!account.charges_enabled,
          payoutsEnabled: !!account.payouts_enabled,
          detailsSubmitted: !!account.details_submitted,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      return {
        accountId,
        account,
      };
    } catch (error) {
      console.warn(
        "[createStripeConnectOnboardingLink] Existing Stripe account could not be retrieved. Creating a new one.",
        error?.message || error
      );

      accountId = "";
    }
  }

  const account = await stripe.accounts.create({
    type: "standard",
    email: getBusinessEmail(business),
    business_profile: {
      name: getBusinessName(business),
      url: getBusinessUrl(business),
    },
    metadata: {
      banticoUid: uid,
    },
  });

  accountId = account.id;

  await stripeRef.set(
    {
      accountId,
      accountType: "standard",
      provider: "stripe_connect",
      status: normalizeStripeStatus(account),
      chargesEnabled: !!account.charges_enabled,
      payoutsEnabled: !!account.payouts_enabled,
      detailsSubmitted: !!account.details_submitted,
      createdAt:
        existing.createdAt || admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return {
    accountId,
    account,
  };
}

exports.createStripeConnectOnboardingLink = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    secrets: [STRIPE_SECRET_KEY],
  },
  async (req, res) => {
    setCors(req, res);

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed." });
      return;
    }

    try {
      const uid = await requireAuth(req);
      const stripe = createStripe();
      const appOrigin = getOrigin(req);

      const business = await loadBusiness(uid);

      const stripeRef = db.doc(
        `businesses/${uid}/integrations/stripeConnect`
      );

      const stripeSnap = await stripeRef.get();
      const existing = stripeSnap.exists ? stripeSnap.data() || {} : {};

      const { accountId } = await createOrReuseConnectedAccount({
        stripe,
        uid,
        business,
        stripeRef,
        existing,
      });

      const state = makeState();

      await db.doc(`stripeConnectStates/${state}`).set({
        uid,
        accountId,
        appOrigin,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
      });

      const returnUrl = `${appOrigin}/payments?stripe=return&state=${encodeURIComponent(
        state
      )}`;

      const refreshUrl = `${STRIPE_CONNECT_REFRESH_URL}?state=${encodeURIComponent(
        state
      )}`;

      const accountLink = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: "account_onboarding",
        collection_options: {
          fields: "eventually_due",
        },
      });

      await stripeRef.set(
        {
          lastOnboardingState: state,
          lastOnboardingReturnUrl: returnUrl,
          lastOnboardingRefreshUrl: refreshUrl,
          lastOnboardingUrlCreatedAt:
            admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      res.status(200).json({
        url: accountLink.url,
        accountId,
      });
    } catch (error) {
      const safe = getSafeErrorPayload(error);

      console.error("[createStripeConnectOnboardingLink]", {
        message: safe.message,
        stripeMessage: safe.stripeMessage,
      });

      res.status(safe.status).json({
        error: safe.message,
        stripeMessage: safe.stripeMessage,
      });
    }
  }
);

exports.stripeConnectRefresh = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    secrets: [STRIPE_SECRET_KEY],
  },
  async (req, res) => {
    try {
      const stripe = createStripe();

      const state = String(req.query.state || "").trim();

      if (!state) {
        res.redirect(`${DEFAULT_APP_ORIGIN}/payments?stripe=missing_state`);
        return;
      }

      const stateSnap = await db.doc(`stripeConnectStates/${state}`).get();

      if (!stateSnap.exists) {
        res.redirect(`${DEFAULT_APP_ORIGIN}/payments?stripe=invalid_state`);
        return;
      }

      const stateData = stateSnap.data() || {};
      const accountId = String(stateData.accountId || "").trim();
      const appOrigin = String(stateData.appOrigin || DEFAULT_APP_ORIGIN);

      if (!accountId) {
        res.redirect(`${appOrigin}/payments?stripe=missing_account`);
        return;
      }

      const returnUrl = `${appOrigin}/payments?stripe=return&state=${encodeURIComponent(
        state
      )}`;

      const refreshUrl = `${STRIPE_CONNECT_REFRESH_URL}?state=${encodeURIComponent(
        state
      )}`;

      const accountLink = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: refreshUrl,
        return_url: returnUrl,
        type: "account_onboarding",
        collection_options: {
          fields: "eventually_due",
        },
      });

      res.redirect(accountLink.url);
    } catch (error) {
      console.error("[stripeConnectRefresh]", error);
      res.redirect(`${DEFAULT_APP_ORIGIN}/payments?stripe=refresh_error`);
    }
  }
);

exports.syncStripeConnectStatus = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    secrets: [STRIPE_SECRET_KEY],
  },
  async (req, res) => {
    setCors(req, res);

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed." });
      return;
    }

    try {
      const uid = await requireAuth(req);
      const stripe = createStripe();

      const stripeRef = db.doc(
        `businesses/${uid}/integrations/stripeConnect`
      );

      const stripeSnap = await stripeRef.get();

      if (!stripeSnap.exists || !stripeSnap.data()?.accountId) {
        res.status(200).json({
          connected: false,
          status: "not_connected",
          chargesEnabled: false,
          payoutsEnabled: false,
          detailsSubmitted: false,
        });
        return;
      }

      const accountId = String(stripeSnap.data().accountId || "").trim();
      const account = await stripe.accounts.retrieve(accountId);

      const payload = {
        connected: true,
        accountId,
        accountType: "standard",
        provider: "stripe_connect",
        status: normalizeStripeStatus(account),
        chargesEnabled: !!account.charges_enabled,
        payoutsEnabled: !!account.payouts_enabled,
        detailsSubmitted: !!account.details_submitted,
        requirements: account.requirements || null,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      await stripeRef.set(payload, { merge: true });

      res.status(200).json(payload);
    } catch (error) {
      const safe = getSafeErrorPayload(error);

      console.error("[syncStripeConnectStatus]", {
        message: safe.message,
        stripeMessage: safe.stripeMessage,
      });

      res.status(safe.status).json({
        error: safe.message,
        stripeMessage: safe.stripeMessage,
      });
    }
  }
);

async function findOwnerUidForStripeAccount(stripeAccountId) {
  const matches = await db
    .collectionGroup("integrations")
    .where("accountId", "==", stripeAccountId)
    .limit(10)
    .get();

  for (const docSnap of matches.docs) {
    if (docSnap.id !== "stripeConnect") continue;

    const ownerUid = docSnap.ref.parent.parent?.id;

    if (ownerUid) return ownerUid;
  }

  return "";
}

function mapPaymentPageDoc(docSnap) {
  const data = docSnap.data() || {};

  return {
    slug: cleanString(data.slug) || docSnap.id,
    ownerUid: pickFirst(data.ownerUid, data.ownerUidForReads),
    projectId: cleanString(data.projectId),
    clientId: cleanString(data.clientId),
    data,
  };
}

async function findPaymentPageByStripePaymentLinkId(paymentLinkId) {
  if (!paymentLinkId) return null;

  const globalSnap = await db
    .collection("paymentPages")
    .where("stripePaymentLinkId", "==", paymentLinkId)
    .limit(1)
    .get();

  if (!globalSnap.empty) {
    return mapPaymentPageDoc(globalSnap.docs[0]);
  }

  const projectSnap = await db
    .collectionGroup("PaymentPages")
    .where("stripePaymentLinkId", "==", paymentLinkId)
    .limit(1)
    .get();

  if (!projectSnap.empty) {
    return mapPaymentPageDoc(projectSnap.docs[0]);
  }

  return null;
}

async function findPaymentPageByStripeSubscriptionId(subscriptionId) {
  if (!subscriptionId) return null;

  const globalSnap = await db
    .collection("paymentPages")
    .where("stripeSubscriptionId", "==", subscriptionId)
    .limit(1)
    .get();

  if (!globalSnap.empty) {
    return mapPaymentPageDoc(globalSnap.docs[0]);
  }

  const projectSnap = await db
    .collectionGroup("PaymentPages")
    .where("stripeSubscriptionId", "==", subscriptionId)
    .limit(1)
    .get();

  if (!projectSnap.empty) {
    return mapPaymentPageDoc(projectSnap.docs[0]);
  }

  return null;
}

async function getCurrentPaymentPageData({ slug, ownerUid, projectId }) {
  if (!slug || !ownerUid || !projectId) return null;

  const projectRef = db
    .collection("businesses")
    .doc(ownerUid)
    .collection("Projects")
    .doc(projectId)
    .collection("PaymentPages")
    .doc(slug);

  const projectSnap = await projectRef.get();

  if (projectSnap.exists) {
    return projectSnap.data() || {};
  }

  const globalSnap = await db.collection("paymentPages").doc(slug).get();

  if (globalSnap.exists) {
    return globalSnap.data() || {};
  }

  return null;
}

async function resolvePaymentPageRouting({
  metadata = {},
  paymentLinkId = "",
  subscriptionId = "",
  stripeAccountId = "",
}) {
  let slug = pickFirst(metadata.paymentPageSlug, metadata.slug);
  let ownerUid = pickFirst(
    metadata.ownerUid,
    metadata.ownerUidForReads,
    metadata.businessId
  );
  let projectId = pickFirst(metadata.projectId, metadata.projectIdForReads);
  let clientId = pickFirst(metadata.clientId);

  if (!slug && paymentLinkId) {
    const match = await findPaymentPageByStripePaymentLinkId(paymentLinkId);

    if (match) {
      slug = match.slug;
      ownerUid = ownerUid || match.ownerUid;
      projectId = projectId || match.projectId;
      clientId = clientId || match.clientId;
    }
  }

  if (!slug && subscriptionId) {
    const match = await findPaymentPageByStripeSubscriptionId(subscriptionId);

    if (match) {
      slug = match.slug;
      ownerUid = ownerUid || match.ownerUid;
      projectId = projectId || match.projectId;
      clientId = clientId || match.clientId;
    }
  }

  if (!ownerUid && stripeAccountId) {
    ownerUid = await findOwnerUidForStripeAccount(stripeAccountId);
  }

  return {
    slug,
    ownerUid,
    projectId,
    clientId,
  };
}

function getPaidPayloadFromCheckoutSession(session) {
  const customerDetails = session.customer_details || {};
  const amountPaid = Number(session.amount_total || 0);
  const currency = cleanString(session.currency || "usd").toLowerCase();

  return removeUndefined({
    paymentStatus: "paid",
    status: "paid",
    amountPaidCents: amountPaid > 0 ? amountPaid : undefined,
    amountCents: amountPaid > 0 ? amountPaid : undefined,
    currency,
    customerEmail: pickFirst(
      customerDetails.email,
      session.customer_email,
      session.receipt_email
    ),
    customerName: pickFirst(customerDetails.name, customerDetails.individual_name),
    stripeCheckoutSessionId: session.id,
    stripePaymentIntentId: getStripeObjectId(session.payment_intent),
    stripeSubscriptionId: getStripeObjectId(session.subscription),
    paidAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

function getPaidPayloadFromInvoice(invoice) {
  const amountPaid = Number(invoice.amount_paid || invoice.total || 0);
  const currency = cleanString(invoice.currency || "usd").toLowerCase();

  return removeUndefined({
    paymentStatus: "paid",
    status: "paid",
    amountPaidCents: amountPaid > 0 ? amountPaid : undefined,
    amountCents: amountPaid > 0 ? amountPaid : undefined,
    currency,
    customerEmail: cleanString(invoice.customer_email),
    stripePaymentIntentId: getStripeObjectId(invoice.payment_intent),
    stripeSubscriptionId: getStripeObjectId(invoice.subscription),
    stripeInvoiceId: invoice.id,
    paidAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

function getFailedPayload({
  sessionId = "",
  subscriptionId = "",
  paymentIntentId = "",
  invoiceId = "",
  reason = "",
}) {
  return removeUndefined({
    paymentStatus: "failed",
    status: "failed",
    stripeCheckoutSessionId: sessionId || undefined,
    stripeSubscriptionId: subscriptionId || undefined,
    stripePaymentIntentId: paymentIntentId || undefined,
    stripeInvoiceId: invoiceId || undefined,
    paymentFailureReason: reason || undefined,
    failedAt: admin.firestore.FieldValue.serverTimestamp(),
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  });
}

function paymentSessionIsPaid(session) {
  const paymentStatus = cleanString(session.payment_status).toLowerCase();

  return (
    paymentStatus === "paid" || paymentStatus === "no_payment_required"
  );
}

async function shouldApplyFailedUpdate({
  slug,
  ownerUid,
  projectId,
  failureContext,
}) {
  const currentData = await getCurrentPaymentPageData({
    slug,
    ownerUid,
    projectId,
  });

  if (!currentData) return failureContext.isDefinitiveFailure;

  const currentStatus = cleanString(currentData.paymentStatus).toLowerCase();

  if (currentStatus !== "paid") {
    return failureContext.isDefinitiveFailure;
  }

  if (!failureContext.isDefinitiveFailure) return false;

  const matchesSession =
    failureContext.sessionId &&
    failureContext.sessionId ===
      cleanString(currentData.stripeCheckoutSessionId);
  const matchesSubscription =
    failureContext.subscriptionId &&
    failureContext.subscriptionId ===
      cleanString(currentData.stripeSubscriptionId);
  const matchesIntent =
    failureContext.paymentIntentId &&
    failureContext.paymentIntentId ===
      cleanString(currentData.stripePaymentIntentId);

  return matchesSession || matchesSubscription || matchesIntent;
}

async function writePaymentPageUpdate({
  slug,
  ownerUid,
  projectId,
  clientId,
  payload,
}) {
  if (!slug || !ownerUid || !projectId) return;

  const batch = db.batch();
  const globalRef = db.collection("paymentPages").doc(slug);
  const projectRef = db
    .collection("businesses")
    .doc(ownerUid)
    .collection("Projects")
    .doc(projectId)
    .collection("PaymentPages")
    .doc(slug);

  batch.set(globalRef, payload, { merge: true });
  batch.set(projectRef, payload, { merge: true });

  if (clientId) {
    const clientRef = db
      .collection("businesses")
      .doc(ownerUid)
      .collection("Projects")
      .doc(projectId)
      .collection("Clients")
      .doc(clientId);

    batch.set(clientRef, payload, { merge: true });
  }

  await batch.commit();
}

async function applyPaidFromCheckoutSession(event, session) {
  const stripeAccountId = cleanString(event.account);
  const routing = await resolvePaymentPageRouting({
    metadata: session.metadata || {},
    paymentLinkId: getStripeObjectId(session.payment_link),
    subscriptionId: getStripeObjectId(session.subscription),
    stripeAccountId,
  });

  if (!routing.slug || !routing.ownerUid || !routing.projectId) {
    console.warn("[stripeConnectWebhook] Missing payment page routing data", {
      ...routing,
      stripeAccountId,
      sessionId: session.id,
      paymentLinkId: getStripeObjectId(session.payment_link),
    });
    return;
  }

  const paidPayload = getPaidPayloadFromCheckoutSession(session);

  await writePaymentPageUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    clientId: routing.clientId,
    payload: removeUndefined({
      ...paidPayload,
      stripeAccountId: stripeAccountId || undefined,
      ownerUid: routing.ownerUid,
      ownerUidForReads: routing.ownerUid,
      projectId: routing.projectId,
      clientId: routing.clientId,
    }),
  });
}

async function applyFailedFromCheckoutSession(event, session) {
  const stripeAccountId = cleanString(event.account);
  const routing = await resolvePaymentPageRouting({
    metadata: session.metadata || {},
    paymentLinkId: getStripeObjectId(session.payment_link),
    subscriptionId: getStripeObjectId(session.subscription),
    stripeAccountId,
  });

  if (!routing.slug || !routing.ownerUid || !routing.projectId) {
    console.warn(
      "[stripeConnectWebhook] Missing payment page routing data for failed checkout",
      {
        ...routing,
        stripeAccountId,
        sessionId: session.id,
      }
    );
    return;
  }

  const failureContext = {
    isDefinitiveFailure: true,
    sessionId: session.id,
    subscriptionId: getStripeObjectId(session.subscription),
    paymentIntentId: getStripeObjectId(session.payment_intent),
  };

  const canApply = await shouldApplyFailedUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    failureContext,
  });

  if (!canApply) {
    console.info(
      "[stripeConnectWebhook] Skipped failed update for already-paid payment page",
      {
        slug: routing.slug,
        sessionId: session.id,
      }
    );
    return;
  }

  await writePaymentPageUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    clientId: routing.clientId,
    payload: removeUndefined({
      ...getFailedPayload({
        sessionId: session.id,
        subscriptionId: getStripeObjectId(session.subscription),
        paymentIntentId: getStripeObjectId(session.payment_intent),
        reason: cleanString(session.last_payment_error?.message) || "checkout_failed",
      }),
      stripeAccountId: stripeAccountId || undefined,
      ownerUid: routing.ownerUid,
      ownerUidForReads: routing.ownerUid,
      projectId: routing.projectId,
      clientId: routing.clientId,
    }),
  });
}

async function applyPaidFromInvoice(event, invoice) {
  const stripeAccountId = cleanString(event.account);
  const subscriptionId = getStripeObjectId(invoice.subscription);
  const routing = await resolvePaymentPageRouting({
    metadata: invoice.metadata || {},
    paymentLinkId: getStripeObjectId(invoice.payment_link),
    subscriptionId,
    stripeAccountId,
  });

  if (!routing.slug || !routing.ownerUid || !routing.projectId) {
    console.warn("[stripeConnectWebhook] Missing payment page routing data for invoice.paid", {
      ...routing,
      invoiceId: invoice.id,
      subscriptionId,
    });
    return;
  }

  const paidPayload = getPaidPayloadFromInvoice(invoice);

  await writePaymentPageUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    clientId: routing.clientId,
    payload: removeUndefined({
      ...paidPayload,
      stripeAccountId: stripeAccountId || undefined,
      ownerUid: routing.ownerUid,
      ownerUidForReads: routing.ownerUid,
      projectId: routing.projectId,
      clientId: routing.clientId,
    }),
  });
}

async function applyFailedFromInvoice(event, invoice) {
  const stripeAccountId = cleanString(event.account);
  const subscriptionId = getStripeObjectId(invoice.subscription);
  const routing = await resolvePaymentPageRouting({
    metadata: invoice.metadata || {},
    paymentLinkId: getStripeObjectId(invoice.payment_link),
    subscriptionId,
    stripeAccountId,
  });

  if (!routing.slug || !routing.ownerUid || !routing.projectId) {
    console.warn(
      "[stripeConnectWebhook] Missing payment page routing data for invoice.payment_failed",
      {
        ...routing,
        invoiceId: invoice.id,
        subscriptionId,
      }
    );
    return;
  }

  const failureContext = {
    isDefinitiveFailure: true,
    subscriptionId,
    paymentIntentId: getStripeObjectId(invoice.payment_intent),
  };

  const canApply = await shouldApplyFailedUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    failureContext,
  });

  if (!canApply) {
    console.info(
      "[stripeConnectWebhook] Skipped invoice failed update for already-paid payment page",
      {
        slug: routing.slug,
        invoiceId: invoice.id,
      }
    );
    return;
  }

  await writePaymentPageUpdate({
    slug: routing.slug,
    ownerUid: routing.ownerUid,
    projectId: routing.projectId,
    clientId: routing.clientId,
    payload: removeUndefined({
      ...getFailedPayload({
        subscriptionId,
        paymentIntentId: getStripeObjectId(invoice.payment_intent),
        invoiceId: invoice.id,
        reason:
          cleanString(invoice.last_finalization_error?.message) ||
          "invoice_payment_failed",
      }),
      stripeAccountId: stripeAccountId || undefined,
      ownerUid: routing.ownerUid,
      ownerUidForReads: routing.ownerUid,
      projectId: routing.projectId,
      clientId: routing.clientId,
    }),
  });
}

async function handleCheckoutSessionCompleted(event) {
  const session = event.data?.object || {};

  if (!paymentSessionIsPaid(session)) {
    return;
  }

  await applyPaidFromCheckoutSession(event, session);
}

async function handleCheckoutSessionAsyncPaymentSucceeded(event) {
  const session = event.data?.object || {};
  await applyPaidFromCheckoutSession(event, session);
}

async function handleCheckoutSessionAsyncPaymentFailed(event) {
  const session = event.data?.object || {};
  await applyFailedFromCheckoutSession(event, session);
}

async function handleInvoicePaid(event) {
  const invoice = event.data?.object || {};
  await applyPaidFromInvoice(event, invoice);
}

async function handleInvoicePaymentFailed(event) {
  const invoice = event.data?.object || {};
  await applyFailedFromInvoice(event, invoice);
}

async function dispatchStripeConnectWebhookEvent(event) {
  switch (event.type) {
    case "checkout.session.completed":
      await handleCheckoutSessionCompleted(event);
      break;
    case "checkout.session.async_payment_succeeded":
      await handleCheckoutSessionAsyncPaymentSucceeded(event);
      break;
    case "checkout.session.async_payment_failed":
      await handleCheckoutSessionAsyncPaymentFailed(event);
      break;
    case "invoice.paid":
      await handleInvoicePaid(event);
      break;
    case "invoice.payment_failed":
      await handleInvoicePaymentFailed(event);
      break;
    default:
      break;
  }
}

exports.stripeConnectWebhook = onRequest(
  {
    region: REGION,
    timeoutSeconds: 60,
    memory: "512MiB",
    secrets: [STRIPE_CONNECT_WEBHOOK_SECRET, STRIPE_SECRET_KEY],
  },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).send("Method not allowed");
      return;
    }

    const stripe = createStripe();
    const signature = req.headers["stripe-signature"];

    if (!signature) {
      res.status(400).send("Missing Stripe signature.");
      return;
    }

    if (!req.rawBody) {
      res.status(400).send("Missing raw request body.");
      return;
    }

    let event;

    try {
      event = stripe.webhooks.constructEvent(
        req.rawBody,
        signature,
        STRIPE_CONNECT_WEBHOOK_SECRET.value()
      );
    } catch (error) {
      console.error("[stripeConnectWebhook] Signature verification failed:", error);
      res.status(400).send(`Webhook Error: ${error.message}`);
      return;
    }

    const eventRef = db.collection("stripeWebhookEvents").doc(event.id);
    const existingEvent = await eventRef.get();

    if (existingEvent.exists) {
      res.status(200).json({ received: true, duplicate: true });
      return;
    }

    try {
      await dispatchStripeConnectWebhookEvent(event);

      await eventRef.set(
        removeUndefined({
          id: event.id,
          type: event.type,
          account: event.account || null,
          livemode: event.livemode === true,
          processedAt: admin.firestore.FieldValue.serverTimestamp(),
        }),
        { merge: true }
      );

      res.status(200).json({ received: true });
    } catch (error) {
      console.error("[stripeConnectWebhook] Handler failed:", error);
      res.status(500).json({
        error: error?.message || "Webhook handler failed.",
      });
    }
  }
);