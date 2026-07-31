const { onRequest } = require("firebase-functions/v2/https");
const admin = require("firebase-admin");
const Stripe = require("stripe");

if (!admin.apps.length) {
  admin.initializeApp();
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice("Bearer ".length);
}

function getStripeClient() {
  const key = process.env.STRIPE_SECRET_KEY;

  if (!key) {
    throw new Error("Missing STRIPE_SECRET_KEY secret.");
  }

  return new Stripe(key);
}

function safeString(value) {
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

async function getPaymentData({ projectPaymentRef, globalPaymentRef }) {
  const [projectSnap, globalSnap] = await Promise.all([
    projectPaymentRef.get(),
    globalPaymentRef.get(),
  ]);

  const projectData = projectSnap.exists ? projectSnap.data() || {} : {};
  const globalData = globalSnap.exists ? globalSnap.data() || {} : {};

  return {
    ...globalData,
    ...projectData,
  };
}

async function resolveStripeIdsFromPaymentLink({
  stripe,
  stripeAccountId,
  stripePaymentLinkId,
}) {
  const result = {
    priceIds: new Set(),
    productIds: new Set(),
  };

  if (!stripePaymentLinkId) return result;

  try {
    const lineItems = await stripe.paymentLinks.listLineItems(
      stripePaymentLinkId,
      { limit: 100 },
      { stripeAccount: stripeAccountId }
    );

    for (const item of lineItems.data || []) {
      const price = item.price;

      if (!price) continue;

      if (typeof price === "string") {
        result.priceIds.add(price);
        continue;
      }

      if (price.id) {
        result.priceIds.add(price.id);
      }

      const product = price.product;

      if (typeof product === "string" && product) {
        result.productIds.add(product);
      } else if (product && product.id) {
        result.productIds.add(product.id);
      }
    }
  } catch (error) {
    console.warn("Could not list Stripe payment link line items:", error);
  }

  return result;
}

async function archiveStripePriceAndProduct({
  stripe,
  stripeAccountId,
  priceIds,
  productIds,
}) {
  const archivedPriceIds = [];
  const archivedProductIds = [];

  for (const priceId of Array.from(priceIds).filter(Boolean)) {
    try {
      const price = await stripe.prices.update(
        priceId,
        { active: false },
        { stripeAccount: stripeAccountId }
      );

      archivedPriceIds.push(price.id);

      const product = price.product;

      if (typeof product === "string" && product) {
        productIds.add(product);
      } else if (product && product.id) {
        productIds.add(product.id);
      }
    } catch (error) {
      console.warn(`Could not archive Stripe price ${priceId}:`, error);
    }
  }

  for (const productId of Array.from(productIds).filter(Boolean)) {
    try {
      const product = await stripe.products.update(
        productId,
        { active: false },
        { stripeAccount: stripeAccountId }
      );

      archivedProductIds.push(product.id);
    } catch (error) {
      console.warn(`Could not archive Stripe product ${productId}:`, error);
    }
  }

  return {
    archivedPriceIds,
    archivedProductIds,
  };
}

exports.deletePaymentLink = onRequest(
  {
    cors: true,
    secrets: ["STRIPE_SECRET_KEY"],
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        res.status(405).json({ error: "Method not allowed" });
        return;
      }

      const token = getBearerToken(req);

      if (!token) {
        res.status(401).json({ error: "Missing auth token." });
        return;
      }

      const decoded = await admin.auth().verifyIdToken(token);
      const uid = decoded.uid;

      const {
        ownerUidForReads,
        projectId,
        paymentPageId,
        stripePaymentLinkId,
        stripeProductId,
        stripePriceId,
        clientId,
        workId,
      } = req.body || {};

      if (!ownerUidForReads || !projectId || !paymentPageId) {
        res.status(400).json({ error: "Missing payment link data." });
        return;
      }

      if (ownerUidForReads !== uid) {
        res.status(403).json({ error: "Not allowed." });
        return;
      }

      const db = admin.firestore();
      const stripe = getStripeClient();

      const stripeConnectSnap = await db
        .doc(`businesses/${ownerUidForReads}/integrations/stripeConnect`)
        .get();

      const stripeAccountId = stripeConnectSnap.data()?.accountId;

      if (!stripeAccountId) {
        res.status(400).json({ error: "Stripe account is not connected." });
        return;
      }

      const projectPaymentRef = db.doc(
        `businesses/${ownerUidForReads}/Projects/${projectId}/PaymentPages/${paymentPageId}`
      );

      const globalPaymentRef = db.doc(`paymentPages/${paymentPageId}`);

      const paymentData = await getPaymentData({
        projectPaymentRef,
        globalPaymentRef,
      });

      const resolvedStripePaymentLinkId =
        safeString(stripePaymentLinkId) ||
        safeString(paymentData.stripePaymentLinkId) ||
        safeString(paymentData.paymentLinkId) ||
        safeString(paymentData.stripeLinkId) ||
        "";

      const priceIds = new Set(
        [
          stripePriceId,
          paymentData.stripePriceId,
          paymentData.priceId,
          paymentData.stripeDefaultPriceId,
          paymentData.defaultPriceId,
        ]
          .map(safeString)
          .filter(Boolean)
      );

      const productIds = new Set(
        [
          stripeProductId,
          paymentData.stripeProductId,
          paymentData.productId,
        ]
          .map(safeString)
          .filter(Boolean)
      );

      let stripePaymentLinkDeactivated = false;

      if (resolvedStripePaymentLinkId) {
        await stripe.paymentLinks.update(
          resolvedStripePaymentLinkId,
          { active: false },
          { stripeAccount: stripeAccountId }
        );

        stripePaymentLinkDeactivated = true;

        const idsFromPaymentLink = await resolveStripeIdsFromPaymentLink({
          stripe,
          stripeAccountId,
          stripePaymentLinkId: resolvedStripePaymentLinkId,
        });

        idsFromPaymentLink.priceIds.forEach((id) => priceIds.add(id));
        idsFromPaymentLink.productIds.forEach((id) => productIds.add(id));
      }

      const { archivedPriceIds, archivedProductIds } =
        await archiveStripePriceAndProduct({
          stripe,
          stripeAccountId,
          priceIds,
          productIds,
        });

      const deletePayload = {
        active: false,
        archived: true,
        deleted: true,
        status: "deleted",
        paymentStatus: "deleted",

        stripeActive: false,
        stripePaymentLinkActive: false,
        stripeProductActive: false,
        stripePriceActive: false,

        stripePaymentLinkDeactivated,
        stripeArchivedPriceIds: archivedPriceIds,
        stripeArchivedProductIds: archivedProductIds,

        deletedAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      };

      const batch = db.batch();

      batch.set(projectPaymentRef, deletePayload, { merge: true });
      batch.set(globalPaymentRef, deletePayload, { merge: true });

      if (clientId) {
        const clientRef = db.doc(
          `businesses/${ownerUidForReads}/Projects/${projectId}/Clients/${clientId}`
        );

        batch.set(
          clientRef,
          {
            active: false,
            archived: true,
            deleted: true,
            status: "deleted",
            state: "deleted",
            deletedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      }

      if (workId) {
        const workRef = db.doc(
          `businesses/${ownerUidForReads}/Projects/${projectId}/ClientWorks/${workId}`
        );

        batch.set(
          workRef,
          {
            active: false,
            archived: true,
            deleted: true,
            status: "deleted",
            state: "deleted",
            workStatus: "deleted",
            deletedAt: admin.firestore.FieldValue.serverTimestamp(),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          },
          { merge: true }
        );

        if (clientId) {
          const nestedWorkRef = db.doc(
            `businesses/${ownerUidForReads}/Projects/${projectId}/Clients/${clientId}/Works/${workId}`
          );

          batch.set(
            nestedWorkRef,
            {
              active: false,
              archived: true,
              deleted: true,
              status: "deleted",
              state: "deleted",
              workStatus: "deleted",
              deletedAt: admin.firestore.FieldValue.serverTimestamp(),
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          );
        }
      }

      await batch.commit();

      res.json({
        ok: true,
        paymentPageId,
        stripePaymentLinkId: resolvedStripePaymentLinkId || null,
        stripePaymentLinkDeactivated,
        archivedPriceIds,
        archivedProductIds,
      });
    } catch (error) {
      console.error("deletePaymentLink failed:", error);

      res.status(500).json({
        error: error?.message || "Failed to delete payment link.",
      });
    }
  }
);