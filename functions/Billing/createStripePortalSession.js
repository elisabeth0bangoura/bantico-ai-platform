const { onRequest, onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const Stripe = require("stripe");

const {
  auth,
  db,
} = require("../Onboarding/shared");

const STRIPE_SECRET_KEY =
  defineSecret("STRIPE_SECRET_KEY");

const APP_URL = "https://app.bantico.com";

function clean(value) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function getBearerToken(req) {
  const authorization = clean(
    req.headers.authorization,
  );

  return authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
}

function getSafeReturnUrl(value) {
  const fallback =
    `${APP_URL}/settings/billing`;

  const raw = clean(value);

  if (!raw) {
    return fallback;
  }

  try {
    const url = new URL(raw);

    /*
     * Production portal sessions may only
     * redirect back to the live Bantico app.
     */
    const allowedOrigins = new Set([
      APP_URL,
    ]);

    if (!allowedOrigins.has(url.origin)) {
      return fallback;
    }

    return url.toString();
  } catch {
    return fallback;
  }
}

function getStripeCustomerId(workspace) {
  const billing =
    workspace?.billing &&
    typeof workspace.billing === "object"
      ? workspace.billing
      : {};

  return clean(
    billing.stripeCustomerId ||
      billing.customerId ||
      workspace.stripeCustomerId ||
      workspace.customerId,
  );
}

function getStripeSubscriptionId(workspace) {
  const billing =
    workspace?.billing &&
    typeof workspace.billing === "object"
      ? workspace.billing
      : {};

  return clean(
    billing.stripeSubscriptionId ||
      billing.subscriptionId ||
      workspace.stripeSubscriptionId ||
      workspace.subscriptionId,
  );
}

const createStripePortalSession = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    timeoutSeconds: 60,
    invoker: "public",
    cors: true,
    secrets: [
      STRIPE_SECRET_KEY,
    ],
  },

  async (req, res) => {
    if (req.method === "OPTIONS") {
      return res
        .status(204)
        .send("");
    }

    if (req.method !== "POST") {
      return res
        .status(405)
        .json({
          error:
            "Method not allowed.",
        });
    }

    try {
      /*
       * Authenticate Bantico user.
       */
      const authToken =
        getBearerToken(req);

      if (!authToken) {
        return res
          .status(401)
          .json({
            error:
              "Missing auth token.",
          });
      }

      const decoded =
        await auth.verifyIdToken(
          authToken,
        );

      const body =
        req.body &&
        typeof req.body === "object"
          ? req.body
          : {};

      const organisationId =
        clean(
          body.organisationId ||
            body.organizationId,
        );

      const workspaceId =
        clean(
          body.workspaceId ||
            body.workSpaceId ||
            body.businessId,
        );

      if (
        !organisationId ||
        !workspaceId
      ) {
        return res
          .status(400)
          .json({
            error:
              "organisationId and workspaceId are required.",
          });
      }

      /*
       * Load workspace and membership.
       */
      const workspaceRef =
        db
          .collection("Organisation")
          .doc(organisationId)
          .collection("WorkSpace")
          .doc(workspaceId);

      const personRef =
        workspaceRef
          .collection("People")
          .doc(decoded.uid);

      const [
        workspaceSnap,
        personSnap,
      ] =
        await Promise.all([
          workspaceRef.get(),
          personRef.get(),
        ]);

      if (!workspaceSnap.exists) {
        return res
          .status(404)
          .json({
            error:
              "Workspace not found.",
          });
      }

      if (!personSnap.exists) {
        return res
          .status(403)
          .json({
            error:
              "Your account is not a member of this workspace.",
          });
      }

      const workspace =
        workspaceSnap.data() || {};

      const person =
        personSnap.data() || {};

      const role =
        clean(
          person.role,
        ).toLowerCase();

      /*
       * Only owners/admins may manage billing.
       */
      const canManageBilling =
        person.isOwner === true ||
        role === "owner" ||
        role === "admin";

      if (!canManageBilling) {
        return res
          .status(403)
          .json({
            error:
              "You do not have permission to manage billing for this workspace.",
          });
      }

      /*
       * LIVE Stripe secret.
       */
      const secretKey =
        STRIPE_SECRET_KEY.value();

      if (!secretKey) {
        return res
          .status(500)
          .json({
            error:
              "Stripe secret key is not configured.",
          });
      }

      const stripe =
        new Stripe(
          secretKey,
        );

      /*
       * Resolve the LIVE Stripe Customer.
       */
      let stripeCustomerId =
        getStripeCustomerId(
          workspace,
        );

      /*
       * Fallback:
       *
       * Older billing records may only contain
       * the Stripe subscription ID.
       */
      if (!stripeCustomerId) {
        const subscriptionId =
          getStripeSubscriptionId(
            workspace,
          );

        if (subscriptionId) {
          const subscription =
            await stripe.subscriptions.retrieve(
              subscriptionId,
            );

          stripeCustomerId =
            typeof subscription.customer ===
            "string"
              ? subscription.customer
              : clean(
                  subscription.customer?.id,
                );
        }
      }

      if (!stripeCustomerId) {
        return res
          .status(400)
          .json({
            error:
              "No Stripe customer is connected to this workspace yet.",
          });
      }

      /*
       * Confirm the live Stripe customer exists.
       */
      const customer =
        await stripe.customers.retrieve(
          stripeCustomerId,
        );

      if (
        !customer ||
        customer.deleted === true
      ) {
        return res
          .status(400)
          .json({
            error:
              "The Stripe customer for this workspace no longer exists.",
          });
      }

      /*
       * Never allow production Stripe to redirect
       * to localhost or an unknown domain.
       */
      const returnUrl =
        getSafeReturnUrl(
          body.returnUrl,
        );

      /*
       * Create LIVE Stripe Customer Portal session.
       */
      const session =
        await stripe.billingPortal.sessions.create({
          customer:
            stripeCustomerId,

          return_url:
            returnUrl,
        });

      if (!session.url) {
        return res
          .status(500)
          .json({
            error:
              "Stripe did not return a billing portal URL.",
          });
      }

      console.log(
        "[createStripePortalSession] success",
        {
          organisationId,
          workspaceId,
          uid:
            decoded.uid,
          stripeCustomerId,
        },
      );

      return res
        .status(200)
        .json({
          ok: true,
          url:
            session.url,
        });
    } catch (error) {
      console.error(
        "[createStripePortalSession] failed",
        error,
      );

      const message =
        error instanceof Error
          ? error.message
          : "Could not open the Stripe billing portal.";

      return res
        .status(500)
        .json({
          error:
            message,
        });
    }
  },
);

/* ------------------------------------------------------------------ */
/* Billing page (in the Bantico UI): what they pay, payments, cancel.  */
/* ------------------------------------------------------------------ */

const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";
const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/** Owner/admin of the workspace (or the Bantico team) may see and change billing. */
async function billingAccess(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in first.");
  const organisationId = clean(request.data?.organisationId);
  const workspaceId = clean(request.data?.workspaceId);
  if (!SAFE_ID.test(organisationId) || !SAFE_ID.test(workspaceId)) {
    throw new HttpsError("invalid-argument", "organisationId and workspaceId are required.");
  }
  const workspaceRef = db.collection("Organisation").doc(organisationId).collection("WorkSpace").doc(workspaceId);
  const [workspaceSnap, personSnap, orgSnap] = await Promise.all([
    workspaceRef.get(),
    workspaceRef.collection("People").doc(request.auth.uid).get(),
    db.collection("Organisation").doc(organisationId).get(),
  ]);
  if (!workspaceSnap.exists) throw new HttpsError("not-found", "Workspace not found.");
  const workspace = workspaceSnap.data() || {};
  const token = request.auth.token || {};
  const person = personSnap.exists ? personSnap.data() || {} : {};
  const role = clean(person.role).toLowerCase();
  const allowed =
    clean(token.email).toLowerCase() === INTERNAL_ADMIN_EMAIL || token.admin === true || token.banticoAdmin === true ||
    clean(workspace.ownerUid) === request.auth.uid || clean(orgSnap.data()?.ownerUid) === request.auth.uid ||
    (personSnap.exists && person.active !== false && (person.isOwner === true || role === "owner" || role === "admin"));
  if (!allowed) throw new HttpsError("permission-denied", "Only the account owner can manage billing.");
  return { workspaceRef, workspace };
}

function chargeRow(charge) {
  const refunded = charge.refunded === true || Number(charge.amount_refunded || 0) >= Number(charge.amount || 0) && Number(charge.amount || 0) > 0;
  const status = refunded ? "Refunded"
    : charge.status === "succeeded" && charge.paid ? "Paid"
      : charge.status === "pending" ? "Pending" : "Failed";
  return {
    id: charge.id,
    date: Number(charge.created || 0) * 1000,
    description: clean(charge.description) || clean(charge.calculated_statement_descriptor) || "Outreach order",
    amount: Number(charge.amount || 0) / 100,
    currency: clean(charge.currency).toUpperCase() || "USD",
    status,
    receiptUrl: clean(charge.receipt_url),
  };
}

/** Plan + payments for the Billing page. Reads Stripe live; never writes. */
const getBillingOverview = onCall(
  { region: "europe-west3", timeoutSeconds: 60, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspace } = await billingAccess(request);
    const billing = workspace.billing && typeof workspace.billing === "object" ? workspace.billing : {};
    const stripe = new Stripe(STRIPE_SECRET_KEY.value());

    let customerId = getStripeCustomerId(workspace);
    const subscriptionId = getStripeSubscriptionId(workspace);
    let plan = { kind: "none", name: "", amount: 0, currency: "USD", interval: "", status: "", renewsAt: 0, endsAt: 0, cancelScheduled: false };

    if (subscriptionId) {
      try {
        const sub = await stripe.subscriptions.retrieve(subscriptionId, { expand: ["items.data.price.product"] });
        if (!customerId) customerId = typeof sub.customer === "string" ? sub.customer : clean(sub.customer?.id);
        const item = sub.items?.data?.[0] || {};
        const price = item.price || {};
        const product = price.product && typeof price.product === "object" ? price.product : {};
        const periodEnd = Number(sub.current_period_end || item.current_period_end || 0) * 1000;
        const cancelScheduled = sub.cancel_at_period_end === true || Boolean(sub.cancel_at);
        plan = {
          kind: "subscription",
          name: clean(product.name) || clean(billing.plan) || "Bantico subscription",
          amount: Number(price.unit_amount || 0) / 100,
          currency: clean(price.currency).toUpperCase() || "USD",
          interval: clean(price.recurring?.interval),
          status: clean(sub.status),
          renewsAt: cancelScheduled ? 0 : periodEnd,
          endsAt: cancelScheduled ? (Number(sub.cancel_at || 0) * 1000 || periodEnd) : Number(sub.ended_at || 0) * 1000,
          cancelScheduled,
        };
      } catch (error) {
        console.error("[getBillingOverview] subscription", error.message);
      }
    }

    // Payments: everything charged to their Stripe customer, plus a one-time
    // payment recorded on the workspace (payment links can come without a customer).
    const rows = new Map();
    if (customerId) {
      try {
        const charges = await stripe.charges.list({ customer: customerId, limit: 24 });
        charges.data.forEach((charge) => rows.set(charge.id, chargeRow(charge)));
      } catch (error) {
        console.error("[getBillingOverview] charges", error.message);
      }
    }
    const paymentId = clean(billing.stripePaymentId || billing.stripePaymentIntentId || billing.stripeChargeId);
    if (paymentId) {
      try {
        let charge = null;
        if (paymentId.startsWith("pi_")) {
          const intent = await stripe.paymentIntents.retrieve(paymentId, { expand: ["latest_charge"] });
          charge = intent.latest_charge && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
        } else if (paymentId.startsWith("ch_")) {
          charge = await stripe.charges.retrieve(paymentId);
        }
        if (charge) rows.set(charge.id, chargeRow(charge));
      } catch (error) {
        console.error("[getBillingOverview] one-time payment", error.message);
      }
    }
    const payments = [...rows.values()].sort((a, b) => b.date - a.date);

    if (plan.kind === "none" && (clean(billing.billingType) === "one_time" || payments.length)) {
      const last = payments.find((p) => p.status === "Paid");
      plan = {
        ...plan,
        kind: "one_time",
        name: "LinkedIn outreach",
        amount: Number(billing.amountPaid) || last?.amount || 0,
        currency: (clean(billing.currency) || last?.currency || "USD").toUpperCase(),
        status: last ? "paid" : clean(billing.status),
      };
    }

    return { plan, payments, hasPaymentMethod: Boolean(customerId) };
  },
);

/** Cancel at the end of the paid period, or undo that. The webhook syncs the workspace. */
const setBillingCancellation = onCall(
  { region: "europe-west3", timeoutSeconds: 60, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspace } = await billingAccess(request);
    const action = clean(request.data?.action);
    if (!["cancel", "resume"].includes(action)) throw new HttpsError("invalid-argument", "action must be cancel or resume.");
    const subscriptionId = getStripeSubscriptionId(workspace);
    if (!subscriptionId) throw new HttpsError("failed-precondition", "There's no subscription to cancel.");
    const stripe = new Stripe(STRIPE_SECRET_KEY.value());
    const sub = await stripe.subscriptions.update(subscriptionId, { cancel_at_period_end: action === "cancel" });
    console.log("[setBillingCancellation]", { uid: request.auth.uid, subscriptionId, action });
    const periodEnd = Number(sub.current_period_end || sub.items?.data?.[0]?.current_period_end || 0) * 1000;
    return { cancelScheduled: sub.cancel_at_period_end === true, endsAt: periodEnd };
  },
);


/* ------------------------------------------------------------------ */
/* Orders: request outreach in the app, pay with Stripe, it starts.    */
/* ------------------------------------------------------------------ */
/*
 * 1) createOrderCheckout saves the order as an Agent (type icp) with
 *    status "awaiting_payment" and opens a one-time Stripe Checkout.
 *    The price is decided HERE, never by the browser.
 * 2) confirmOrderPayment (called by the Orders page after Stripe sends the
 *    customer back, and on every visit for unpaid orders) checks the session
 *    with Stripe. Paid -> the order goes active and outreach starts
 *    (the prospecting agent picks it up like any activated order).
 * The subscription webhook ignores these sessions (mode "payment").
 */
const ORDER_PACKAGES = {
  linkedin: { title: "LinkedIn outreach", detail: "200 invitations + 1 follow-up", cents: 4900 },
  combined: { title: "LinkedIn + email outreach", detail: "200 invitations + 600 emails", cents: 9900 },
};
const ORDER_RETURN_ORIGINS = new Set([APP_URL, "http://localhost:3000"]);

function picks(value, prefix) {
  return (Array.isArray(value) ? value : [])
    .map((v) => ({ id: clean(v?.id), label: clean(v?.label).slice(0, 120) }))
    .filter((v) => v.id && v.label)
    .slice(0, 15)
    .map((v) => ({ id: prefix && v.id.startsWith(prefix) ? v.id.slice(prefix.length) : v.id, label: v.label }));
}

function orderAgentFields(order) {
  const titles = picks(order.titles, "JOB_TITLE:");
  const industries = picks(order.industries, "INDUSTRY:");
  // Only real LinkedIn location ids are searchable; free text stays as a label.
  const locations = picks(order.locations, "LOCATION:");
  const linkedinLocations = locations.filter((l) => /^\d+$/.test(l.id));
  const sizes = (Array.isArray(order.sizes) ? order.sizes : [])
    .map((s) => clean(s?.id || s).replace(/^size:/, "")).filter(Boolean).slice(0, 8);
  return {
    ...(titles.length ? { titles: titles.map((t) => t.label) } : {}),
    ...(industries.length ? {
      industry: industries[0].label,
      targetIndustries: industries.map((i) => i.label),
      targetIndustryIds: industries.map((i) => i.id),
    } : {}),
    ...(locations.length ? { locations: locations.map((l) => l.label) } : {}),
    ...(linkedinLocations.length ? { locationIds: linkedinLocations.map((l) => l.id) } : {}),
    ...(sizes.length ? { companySizes: sizes } : {}),
    linkedinTargeting: { titles, industries, excludedIndustries: [], locations: linkedinLocations, companySizes: sizes },
  };
}

const createOrderCheckout = onCall(
  { region: "europe-west3", timeoutSeconds: 60, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspaceRef, workspace } = await billingAccess(request);
    const order = request.data?.order && typeof request.data.order === "object" ? request.data.order : {};
    const packageKey = clean(order.packageKey) === "combined" ? "combined" : "linkedin";
    const pack = ORDER_PACKAGES[packageKey];
    const batches = Math.min(50, Math.max(1, Math.floor(Number(order.batches) || 1)));
    const fields = orderAgentFields(order);
    if (!fields.titles && !fields.targetIndustries) throw new HttpsError("invalid-argument", "Add who to reach.");
    if (!fields.locations) throw new HttpsError("invalid-argument", "Add where to reach them.");

    let origin = APP_URL;
    try {
      const u = new URL(clean(request.data?.returnUrl));
      if (ORDER_RETURN_ORIGINS.has(u.origin)) origin = u.origin;
    } catch { /* default to the app */ }

    const name = clean(order.name).slice(0, 80) ||
      [fields.titles?.slice(0, 2).join(", "), fields.locations?.slice(0, 2).join(", ")].filter(Boolean).join(" · ") ||
      pack.title;
    const orderRef = workspaceRef.collection("Agents").doc();
    const now = new Date();
    await orderRef.set({
      type: "icp",
      sources: ["linkedin"],
      platform: "linkedin",
      name,
      ...(clean(order.goal) ? { goal: clean(order.goal).slice(0, 400) } : {}),
      ...(clean(order.offer) ? { offer: clean(order.offer).slice(0, 600) } : {}),
      ...(clean(order.notes) ? { orderNotes: clean(order.notes).slice(0, 1500) } : {}),
      ...fields,
      ...(packageKey === "combined" ? { emailRequested: true } : {}),
      order: { packageKey, title: pack.title, detail: pack.detail, batches, amountCents: pack.cents * batches, currency: "usd" },
      active: false,
      status: "awaiting_payment",
      paymentStatus: "pending",
      createdByUid: request.auth.uid,
      createdFrom: { kind: "orders_page" },
      createdAt: now,
      updatedAt: now,
    });

    const stripe = new Stripe(STRIPE_SECRET_KEY.value());
    let customerId = getStripeCustomerId(workspace);
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: clean(request.auth.token?.email) || undefined,
        name: clean(workspace.companyName || workspace.name) || undefined,
        metadata: { organisationId: workspaceRef.parent.parent.id, workspaceId: workspaceRef.id },
      });
      customerId = customer.id;
      await workspaceRef.set({ billing: { stripeCustomerId: customerId } }, { merge: true });
    }

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      customer: customerId,
      line_items: [{
        quantity: batches,
        price_data: {
          currency: "usd",
          unit_amount: pack.cents,
          product_data: { name: pack.title, description: `${pack.detail} · ${name}`.slice(0, 300) },
        },
      }],
      payment_intent_data: { description: `${pack.title}: ${name}`.slice(0, 300) },
      metadata: {
        kind: "outreach_order",
        organisationId: workspaceRef.parent.parent.id,
        workspaceId: workspaceRef.id,
        orderId: orderRef.id,
        userId: request.auth.uid,
      },
      success_url: `${origin}/orders?paid=${orderRef.id}`,
      cancel_url: `${origin}/orders?canceled=${orderRef.id}`,
    });
    await orderRef.set({ checkoutSessionId: session.id }, { merge: true });
    console.log("[createOrderCheckout]", { orderId: orderRef.id, batches, packageKey });
    return { url: session.url, orderId: orderRef.id };
  },
);

const confirmOrderPayment = onCall(
  { region: "europe-west3", timeoutSeconds: 60, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspaceRef } = await billingAccess(request);
    const wanted = clean(request.data?.orderId);
    const agents = workspaceRef.collection("Agents");
    const docs = wanted
      ? [await agents.doc(wanted).get()].filter((d) => d.exists)
      : (await agents.where("status", "==", "awaiting_payment").limit(20).get()).docs;
    const stripe = new Stripe(STRIPE_SECRET_KEY.value());
    const results = [];
    for (const d of docs) {
      const data = d.data() || {};
      if (data.status !== "awaiting_payment" || !clean(data.checkoutSessionId)) {
        results.push({ orderId: d.id, status: clean(data.paymentStatus) || clean(data.status) });
        continue;
      }
      const session = await stripe.checkout.sessions.retrieve(clean(data.checkoutSessionId));
      if (session.metadata?.orderId !== d.id) {
        results.push({ orderId: d.id, status: "mismatch" });
        continue;
      }
      if (session.payment_status === "paid") {
        const now = new Date();
        await d.ref.set({
          active: true,
          status: "active",
          paymentStatus: "paid",
          paidAt: now,
          startedAt: now,
          updatedAt: now,
          payment: {
            sessionId: session.id,
            paymentIntentId: clean(typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id),
            amountCents: Number(session.amount_total || 0),
            currency: clean(session.currency) || "usd",
          },
        }, { merge: true });
        results.push({ orderId: d.id, status: "paid" });
      } else if (session.status === "expired") {
        await d.ref.set({ status: "canceled", paymentStatus: "expired", hiddenFromCustomer: true, updatedAt: new Date() }, { merge: true });
        results.push({ orderId: d.id, status: "expired" });
      } else {
        results.push({ orderId: d.id, status: "pending" });
      }
    }
    return { results };
  },
);

/** Customer left Stripe without paying: hide the unpaid order. */
const cancelUnpaidOrder = onCall(
  { region: "europe-west3", timeoutSeconds: 30, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspaceRef } = await billingAccess(request);
    const ref = workspaceRef.collection("Agents").doc(clean(request.data?.orderId));
    const snap = await ref.get();
    if (!snap.exists || snap.data()?.status !== "awaiting_payment") return { ok: true };
    const sessionId = clean(snap.data()?.checkoutSessionId);
    if (sessionId) {
      const stripe = new Stripe(STRIPE_SECRET_KEY.value());
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (session.payment_status === "paid") return { ok: false, paid: true };
      if (session.status === "open") await stripe.checkout.sessions.expire(sessionId).catch(() => undefined);
    }
    await ref.set({ status: "canceled", paymentStatus: "canceled", hiddenFromCustomer: true, updatedAt: new Date() }, { merge: true });
    return { ok: true };
  },
);

/* ------------------------------------------------------------------ */
/* Plan checkout from onboarding ("Pick your plan").                   */
/* ------------------------------------------------------------------ */
/*
 * The browser only says which plan and monthly/yearly. The Stripe price is
 * chosen HERE. Metadata (workspace, user, plan, interval) goes on the
 * session and the subscription, so stripeBillingWebhook saves billing.plan
 * on the right workspace. The backend reads billing.plan to decide what may
 * run (lead_research = no outreach).
 */
const PLAN_PRICES = {
  lead_research: { monthly: "price_1UhLTAL7DBXgeqF3Zaz3FpXf", yearly: "price_1UhLXKL7DBXgeqF3snwxbcxU" },
  // "LinkedIn Automation" self-serve: $19/month, $182.40/year (the webhook saves both as plan "pro" = full outreach).
  linkedin: { monthly: "price_1UhOaBL7DBXgeqF3rtci4EH7", yearly: "price_1UhOdwL7DBXgeqF3Arvq4ib8" },
  // Existing "Business (Monthly)" $99/month.
  email: { monthly: "price_1UCuTRL7DBXgeqF3gMt8ezzF", yearly: "" },
};
const PLAN_RETURN_ORIGINS = new Set([APP_URL, "http://localhost:3000"]);

const createPlanCheckout = onCall(
  { region: "europe-west3", timeoutSeconds: 60, memory: "256MiB", secrets: [STRIPE_SECRET_KEY] },
  async (request) => {
    const { workspaceRef, workspace } = await billingAccess(request);
    const plan = clean(request.data?.plan);
    const interval = clean(request.data?.billing) === "yearly" ? "yearly" : "monthly";
    if (!PLAN_PRICES[plan]) throw new HttpsError("invalid-argument", "Unknown plan.");
    const priceId = PLAN_PRICES[plan][interval];
    if (!priceId) throw new HttpsError("failed-precondition", "This plan isn't available yet. Please reach out and we'll help you.");

    // Already paying: don't start a second subscription.
    const billing = workspace.billing && typeof workspace.billing === "object" ? workspace.billing : {};
    if (getStripeSubscriptionId(workspace) && ["active", "trialing", "past_due"].includes(clean(billing.status).toLowerCase())) {
      throw new HttpsError("already-exists", "You already have an active plan.");
    }

    let origin = APP_URL;
    try {
      const u = new URL(clean(request.data?.returnUrl));
      if (PLAN_RETURN_ORIGINS.has(u.origin)) origin = u.origin;
    } catch { /* default to the app */ }

    // Subscribe buttons inside the app (trial banner, upgrade popup) come back
    // to the app, not to onboarding. Only same-origin paths are allowed.
    const fromApp = clean(request.data?.from) === "app";
    let appReturnPath = "/dashboard";
    if (fromApp) {
      try {
        const u = new URL(clean(request.data?.returnUrl));
        if (u.origin === origin && u.pathname.startsWith("/") && !u.pathname.startsWith("//")) appReturnPath = `${u.pathname}${u.search}`;
      } catch { /* keep /dashboard */ }
    }

    const stripe = new Stripe(STRIPE_SECRET_KEY.value());
    const organisationId = workspaceRef.parent.parent.id;
    const workspaceId = workspaceRef.id;
    let customerId = getStripeCustomerId(workspace);
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: clean(request.auth.token?.email) || undefined,
        name: clean(workspace.companyName || workspace.name) || undefined,
        metadata: { organisationId, workspaceId },
      });
      customerId = customer.id;
      await workspaceRef.set({ billing: { stripeCustomerId: customerId } }, { merge: true });
    }

    const metadata = {
      organisationId, workspaceId, userId: request.auth.uid,
      plan, interval: interval === "yearly" ? "year" : "month",
    };
    const extraInboxes = plan === "email" ? Math.min(47, Math.max(0, Math.floor(Number(request.data?.extraInboxes) || 0))) : 0;
    if (extraInboxes) metadata.extraInboxes = String(extraInboxes);

    // First 7 days free on LinkedIn Automation: card is taken now, first charge on day 8.
    // One free week per workspace (billing.trialUsed is set by the webhook), never for a workspace that already had a subscription.
    const freeWeek = plan === "linkedin" && billing.trialUsed !== true && !getStripeSubscriptionId(workspace);

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer: customerId,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      subscription_data: { metadata, ...(freeWeek ? { trial_period_days: 7 } : {}) },
      payment_method_collection: "always",
      allow_promotion_codes: true,
      success_url: fromApp
        ? `${origin}/dashboard?checkout=success`
        : `${origin}/signup/onboarding?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: fromApp
        ? `${origin}${appReturnPath}`
        : `${origin}/signup/onboarding?checkout=canceled`,
    });
    console.log("[createPlanCheckout]", { organisationId, workspaceId, plan, interval, fromApp, freeWeek });
    return { url: session.url };
  },
);

module.exports = {
  createStripePortalSession,
  getBillingOverview,
  setBillingCancellation,
  createOrderCheckout,
  confirmOrderPayment,
  cancelUnpaidOrder,
  createPlanCheckout,
};