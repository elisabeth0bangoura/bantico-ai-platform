const { onRequest } = require("firebase-functions/v2/https");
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

module.exports = {
  createStripePortalSession,
};