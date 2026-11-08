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

module.exports = {
  createStripePortalSession,
  getBillingOverview,
  setBillingCancellation,
};