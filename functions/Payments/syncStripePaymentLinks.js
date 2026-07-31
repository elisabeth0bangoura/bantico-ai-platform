const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const Stripe = require("stripe");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();
const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");

const REGION = "europe-west3";
const DEFAULT_PUBLIC_PAY_ORIGIN = "https://app.bantico.com";
const MAX_PAYMENT_LINKS = 300;
const PAGE_SIZE = 100;

const ALLOWED_ORIGINS = new Set([
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
  "http://localhost:3003",
  "http://localhost:3004",
  "http://localhost:3005",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
  "http://127.0.0.1:3002",
  "http://127.0.0.1:3003",
  "http://127.0.0.1:3004",
  "http://127.0.0.1:3005",
  "https://bantico.com",
  "https://www.bantico.com",
  "https://app.bantico.com",
]);

function cleanString(value = "") {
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

function getOrigin(req) {
  const origin = cleanString(req.headers.origin);

  if (ALLOWED_ORIGINS.has(origin)) return origin;

  return DEFAULT_PUBLIC_PAY_ORIGIN;
}

function setCors(req, res) {
  const origin = getOrigin(req);

  res.set("Access-Control-Allow-Origin", origin);
  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Methods", "POST,OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function createStripe() {
  return new Stripe(STRIPE_SECRET_KEY.value(), {
    apiVersion: "2024-06-20",
  });
}

async function verifyRequest(req) {
  const authHeader = req.headers.authorization || "";
  const tokenMatch = authHeader.match(/^Bearer (.+)$/);

  if (!tokenMatch) {
    return {
      ok: false,
      status: 401,
      error: "Missing Authorization token.",
    };
  }

  try {
    const decodedToken = await admin.auth().verifyIdToken(tokenMatch[1]);

    return {
      ok: true,
      uid: decodedToken.uid,
      decodedToken,
    };
  } catch (error) {
    return {
      ok: false,
      status: 401,
      error: "Invalid Authorization token.",
    };
  }
}

async function canAccessWorkspace({ uid, ownerUidForReads }) {
  if (!uid || !ownerUidForReads) return false;
  if (uid === ownerUidForReads) return true;

  const membershipSnap = await db
    .collection("users")
    .doc(uid)
    .collection("WorkspaceMemberships")
    .doc(ownerUidForReads)
    .get();

  if (membershipSnap.exists) {
    const data = membershipSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }

  const teamMemberSnap = await db
    .collection("businesses")
    .doc(ownerUidForReads)
    .collection("TeamMembers")
    .doc(uid)
    .get();

  if (teamMemberSnap.exists) {
    const data = teamMemberSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }

  return false;
}

function formatMoneyFromCents(amountCents, currency = "usd") {
  const amount = Number(amountCents || 0) / 100;

  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: cleanString(currency || "usd").toUpperCase(),
      maximumFractionDigits: amountCents % 100 === 0 ? 0 : 2,
    }).format(amount);
  } catch {
    return `$${Math.round(amount).toLocaleString("en-US")}`;
  }
}

function formatPriceLabel(amountCents, currency = "usd", interval = "one_time") {
  const money = formatMoneyFromCents(amountCents, currency);

  if (interval === "month") return `${money}/mo`;
  if (interval === "year") return `${money}/yr`;

  return money;
}

function stripeTimestampFromSeconds(seconds) {
  const value = Number(seconds);

  if (!Number.isFinite(value) || value <= 0) return null;

  return admin.firestore.Timestamp.fromMillis(Math.round(value * 1000));
}

function getExpandedObject(value) {
  if (!value || typeof value !== "object") return null;
  if (typeof value === "string") return null;
  return value;
}

function derivePricingFromLineItems(lineItems = []) {
  const firstItem = lineItems[0] || {};
  const price = getExpandedObject(firstItem.price);
  const product = getExpandedObject(price?.product);

  const amountCents = Number(
    price?.unit_amount ??
      firstItem.amount_total ??
      firstItem.amount_subtotal ??
      0
  );

  const currency = cleanString(price?.currency || firstItem.currency || "usd").toLowerCase();
  const recurringInterval = cleanString(price?.recurring?.interval).toLowerCase();

  let interval = "one_time";

  if (recurringInterval === "month") interval = "month";
  if (recurringInterval === "year") interval = "year";

  const productName = pickFirst(
    product?.name,
    firstItem.description,
    price?.nickname
  );

  return {
    amountCents: Number.isFinite(amountCents) && amountCents > 0 ? Math.round(amountCents) : 0,
    currency: currency || "usd",
    interval,
    productName,
    priceLabel: formatPriceLabel(
      Number.isFinite(amountCents) && amountCents > 0 ? Math.round(amountCents) : 0,
      currency || "usd",
      interval
    ),
    stripeProductId: cleanString(product?.id),
    stripePriceId: cleanString(price?.id),
  };
}

async function listAllPaymentLinks(stripe, stripeAccountId, maxCount = MAX_PAYMENT_LINKS) {
  const links = [];
  let startingAfter = "";

  while (links.length < maxCount) {
    const params = {
      limit: Math.min(PAGE_SIZE, maxCount - links.length),
    };

    if (startingAfter) {
      params.starting_after = startingAfter;
    }

    const page = await stripe.paymentLinks.list(params, {
      stripeAccount: stripeAccountId,
    });

    links.push(...(page.data || []));

    if (!page.has_more || !page.data?.length) break;

    startingAfter = page.data[page.data.length - 1].id;
  }

  return links;
}

async function findExistingPaymentPage({ ownerUid, projectId, stripePaymentLinkId }) {
  const projectCollection = db
    .collection("businesses")
    .doc(ownerUid)
    .collection("Projects")
    .doc(projectId)
    .collection("PaymentPages");

  const directSnap = await projectCollection.doc(stripePaymentLinkId).get();

  if (directSnap.exists) {
    return {
      docId: directSnap.id,
      data: directSnap.data() || {},
      projectRef: directSnap.ref,
    };
  }

  const byStripeIdSnap = await projectCollection
    .where("stripePaymentLinkId", "==", stripePaymentLinkId)
    .limit(1)
    .get();

  if (!byStripeIdSnap.empty) {
    const doc = byStripeIdSnap.docs[0];

    return {
      docId: doc.id,
      data: doc.data() || {},
      projectRef: doc.ref,
    };
  }

  const globalByStripeIdSnap = await db
    .collection("paymentPages")
    .where("stripePaymentLinkId", "==", stripePaymentLinkId)
    .limit(1)
    .get();

  if (!globalByStripeIdSnap.empty) {
    const doc = globalByStripeIdSnap.docs[0];
    const data = doc.data() || {};
    const slug = cleanString(data.slug) || doc.id;

    const projectRef = projectCollection.doc(slug);
    const projectSnap = await projectRef.get();

    return {
      docId: projectSnap.exists ? projectSnap.id : slug,
      data: projectSnap.exists ? projectSnap.data() || {} : data,
      projectRef,
      globalRef: doc.ref,
    };
  }

  return {
    docId: stripePaymentLinkId,
    data: null,
    projectRef: projectCollection.doc(stripePaymentLinkId),
    globalRef: db.collection("paymentPages").doc(stripePaymentLinkId),
  };
}

function isAssignedClientName(value) {
  const name = cleanString(value);

  return Boolean(name && name.toLowerCase() !== "unassigned");
}

function isAssignedCompanyName(value) {
  const name = cleanString(value);

  return Boolean(name && name.toLowerCase() !== "stripe");
}

function mergeImportedPaymentPage({ existing, imported }) {
  if (!existing) return imported;

  const merged = {
    ...imported,
  };

  if (cleanString(existing.clientId)) merged.clientId = existing.clientId;
  if (cleanString(existing.workId)) merged.workId = existing.workId;
  if (cleanString(existing.clientWorkId)) {
    merged.clientWorkId = existing.clientWorkId;
  }

  if (isAssignedClientName(existing.clientName)) {
    merged.clientName = existing.clientName;
  }

  if (isAssignedCompanyName(existing.companyName)) {
    merged.companyName = existing.companyName;
  }

  if (
    cleanString(existing.serviceName) &&
    cleanString(existing.serviceName).toLowerCase() !== "stripe payment link"
  ) {
    merged.serviceName = existing.serviceName;
  }

  if (cleanString(existing.note)) merged.note = existing.note;
  if (cleanString(existing.priceLabel) && existing.source !== "stripe_import") {
    merged.priceLabel = existing.priceLabel;
  }

  if (cleanString(existing.publicUrl) && !cleanString(existing.stripePaymentLinkUrl)) {
    merged.publicUrl = existing.publicUrl;
  }

  if (existing.createdAt) merged.createdAt = existing.createdAt;
  if (existing.createdByUid) merged.createdByUid = existing.createdByUid;
  if (existing.sentAt) merged.sentAt = existing.sentAt;

  const existingStatus = cleanString(existing.paymentStatus).toLowerCase();

  if (existingStatus === "paid") {
    merged.paymentStatus = existing.paymentStatus;
    merged.status = existing.status || "paid";
    merged.paidAt = existing.paidAt || merged.paidAt;
    merged.customerEmail = existing.customerEmail || merged.customerEmail;
    merged.customerName = existing.customerName || merged.customerName;
    merged.amountPaidCents = existing.amountPaidCents || merged.amountPaidCents;
    merged.stripeCheckoutSessionId =
      existing.stripeCheckoutSessionId || merged.stripeCheckoutSessionId;
    merged.stripePaymentIntentId =
      existing.stripePaymentIntentId || merged.stripePaymentIntentId;
    merged.stripeSubscriptionId =
      existing.stripeSubscriptionId || merged.stripeSubscriptionId;
  }

  if (existing.source && existing.source !== "stripe_import") {
    merged.source = existing.source;
    merged.importedFromStripe = existing.importedFromStripe === true;
  }

  return removeUndefined(merged);
}

async function getPaidDetailsFromCheckoutSessions(stripe, stripeAccountId, paymentLinkId) {
  const sessions = await stripe.checkout.sessions.list(
    {
      payment_link: paymentLinkId,
      limit: 10,
    },
    {
      stripeAccount: stripeAccountId,
    }
  );

  for (const session of sessions.data || []) {
    const paymentStatus = cleanString(session.payment_status).toLowerCase();

    if (paymentStatus !== "paid" && paymentStatus !== "no_payment_required") {
      continue;
    }

    const customerDetails = session.customer_details || {};
    const amountPaid = Number(session.amount_total || 0);

    return removeUndefined({
      paymentStatus: "paid",
      status: "paid",
      amountPaidCents: amountPaid > 0 ? amountPaid : undefined,
      customerEmail: pickFirst(
        customerDetails.email,
        session.customer_email,
        session.receipt_email
      ),
      customerName: pickFirst(
        customerDetails.name,
        customerDetails.individual_name
      ),
      stripeCheckoutSessionId: session.id,
      stripePaymentIntentId:
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id,
      stripeSubscriptionId:
        typeof session.subscription === "string"
          ? session.subscription
          : session.subscription?.id,
      paidAt: admin.firestore.FieldValue.serverTimestamp(),
    });
  }

  return null;
}

async function importPaymentLink({
  stripe,
  stripeAccountId,
  paymentLink,
  ownerUidForReads,
  projectId,
}) {
  const stripePaymentLinkId = cleanString(paymentLink.id);

  if (!stripePaymentLinkId) {
    return { skipped: true, reason: "missing_id" };
  }

  const lineItemsPage = await stripe.paymentLinks.listLineItems(
    stripePaymentLinkId,
    { limit: 5, expand: ["data.price.product"] },
    { stripeAccount: stripeAccountId }
  );

  const pricing = derivePricingFromLineItems(lineItemsPage.data || []);
  const metadata = paymentLink.metadata || {};

  const serviceName = pickFirst(
    metadata.serviceName,
    pricing.productName,
    "Stripe payment link"
  );

  const existingMatch = await findExistingPaymentPage({
    ownerUid: ownerUidForReads,
    projectId,
    stripePaymentLinkId,
  });

  const docId = existingMatch.docId || stripePaymentLinkId;
  const now = admin.firestore.FieldValue.serverTimestamp();

  let importedPayload = removeUndefined({
    slug: docId,
    id: docId,
    paymentPageId: docId,
    ownerUid: ownerUidForReads,
    ownerUidForReads,
    projectId,

    source: "stripe_import",
    importedFromStripe: true,

    clientName: "Unassigned",
    companyName: "Stripe",
    serviceName,

    amountCents: pricing.amountCents,
    currency: pricing.currency,
    interval: pricing.interval,
    priceLabel: pricing.priceLabel,

    paymentStatus: "unpaid",
    status: paymentLink.active === false ? "inactive" : "active",
    active: paymentLink.active !== false,

    publicUrl: cleanString(paymentLink.url),
    stripePaymentLinkUrl: cleanString(paymentLink.url),
    stripePaymentLinkId,
    stripeAccountId,
    stripeProductId: pricing.stripeProductId || undefined,
    stripePriceId: pricing.stripePriceId || undefined,

    stripeCreatedAt: stripeTimestampFromSeconds(paymentLink.created),
    createdAt: existingMatch.data?.createdAt || now,
    updatedAt: now,
    importedAt: now,
  });

  try {
    const paidDetails = await getPaidDetailsFromCheckoutSessions(
      stripe,
      stripeAccountId,
      stripePaymentLinkId
    );

    if (paidDetails) {
      importedPayload = {
        ...importedPayload,
        ...paidDetails,
      };
    }
  } catch (error) {
    console.warn(
      "[syncStripePaymentLinks] Could not load checkout sessions",
      stripePaymentLinkId,
      error?.message || error
    );
  }

  const payload = mergeImportedPaymentPage({
    existing: existingMatch.data,
    imported: importedPayload,
  });

  const projectRef = db
    .collection("businesses")
    .doc(ownerUidForReads)
    .collection("Projects")
    .doc(projectId)
    .collection("PaymentPages")
    .doc(docId);

  const globalRef = db.collection("paymentPages").doc(docId);

  const batch = db.batch();
  batch.set(projectRef, payload, { merge: true });
  batch.set(globalRef, payload, { merge: true });
  await batch.commit();

  return {
    skipped: false,
    docId,
    created: !existingMatch.data,
    updated: Boolean(existingMatch.data),
  };
}

exports.syncStripePaymentLinks = onRequest(
  {
    region: REGION,
    timeoutSeconds: 300,
    memory: "512MiB",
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
      const authResult = await verifyRequest(req);

      if (!authResult.ok) {
        res.status(authResult.status).json({ error: authResult.error });
        return;
      }

      const uid = authResult.uid;
      const body = req.body && typeof req.body === "object" ? req.body : {};

      const ownerUidForReads = cleanString(
        body.ownerUidForReads || body.ownerUid || body.businessId || uid
      );

      const projectId = cleanString(
        body.projectIdForReads || body.projectId || body.currentProjectId
      );

      const requestedLimit = Number(body.limit || MAX_PAYMENT_LINKS);
      const maxLinks = Math.min(
        MAX_PAYMENT_LINKS,
        Number.isFinite(requestedLimit) && requestedLimit > 0
          ? Math.round(requestedLimit)
          : MAX_PAYMENT_LINKS
      );

      if (!ownerUidForReads) {
        res.status(400).json({ error: "Missing ownerUidForReads." });
        return;
      }

      if (!projectId) {
        res.status(400).json({ error: "Missing projectId." });
        return;
      }

      const allowed = await canAccessWorkspace({
        uid,
        ownerUidForReads,
      });

      if (!allowed) {
        res.status(403).json({
          error: "You do not have access to this workspace.",
        });
        return;
      }

      const stripeConnectSnap = await db
        .collection("businesses")
        .doc(ownerUidForReads)
        .collection("integrations")
        .doc("stripeConnect")
        .get();

      const stripeConnectData = stripeConnectSnap.exists
        ? stripeConnectSnap.data() || {}
        : {};

      const stripeAccountId = cleanString(stripeConnectData.accountId);

      if (!stripeAccountId) {
        res.status(400).json({
          error: "Connect Stripe before syncing payment links.",
        });
        return;
      }

      const stripe = createStripe();
      const paymentLinks = await listAllPaymentLinks(
        stripe,
        stripeAccountId,
        maxLinks
      );

      let importedCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const errors = [];

      for (const paymentLink of paymentLinks) {
        try {
          const result = await importPaymentLink({
            stripe,
            stripeAccountId,
            paymentLink,
            ownerUidForReads,
            projectId,
          });

          if (result.skipped) {
            skippedCount += 1;
            continue;
          }

          if (result.created) importedCount += 1;
          if (result.updated) updatedCount += 1;
        } catch (error) {
          console.error(
            "[syncStripePaymentLinks] Failed to import payment link",
            paymentLink?.id,
            error
          );

          errors.push({
            paymentLinkId: paymentLink?.id || "",
            message: error?.message || "Import failed.",
          });
        }
      }

      res.status(200).json({
        ok: true,
        stripeAccountId,
        listedCount: paymentLinks.length,
        importedCount,
        updatedCount,
        skippedCount,
        errorCount: errors.length,
        errors: errors.slice(0, 20),
      });
    } catch (error) {
      console.error("[syncStripePaymentLinks] error:", error);

      res.status(500).json({
        error: error?.message || "Failed to sync Stripe payment links.",
      });
    }
  }
);
