const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const Stripe = require("stripe");
const crypto = require("crypto");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();
const STRIPE_SECRET_KEY = defineSecret("STRIPE_SECRET_KEY");

const REGION = "europe-west3";
const DEFAULT_PUBLIC_PAY_ORIGIN = "https://app.bantico.com";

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

function getPublicPayOrigin(req, body = {}) {
  const requested = cleanString(
    body.publicPayOrigin || body.appOrigin || body.origin
  );

  if (requested && ALLOWED_ORIGINS.has(requested)) return requested;

  const requestOrigin = getOrigin(req);

  if (requestOrigin) return requestOrigin;

  return DEFAULT_PUBLIC_PAY_ORIGIN;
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

function normalizeColumnKey(value) {
  return cleanString(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "");
}

function extractCellValue(value) {
  if (value == null) return "";

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const extracted = extractCellValue(item);
      if (cleanString(extracted)) return extracted;
    }

    return "";
  }

  if (typeof value === "object") {
    const record = value;

    const valueKeys = [
      "value",
      "displayValue",
      "rawValue",
      "text",
      "content",
      "amount",
      "price",
      "revenue",
      "selectedValue",
      "cellValue",
      "formatted",
      "formattedValue",
      "label",
      "priceLabel",
    ];

    for (const key of valueKeys) {
      const extracted = record[key];

      if (cleanString(extracted)) return extracted;
    }

    return "";
  }

  return "";
}

function getColumnValue(data = {}, names = []) {
  const wanted = new Set(names.map(normalizeColumnKey));

  const labelKeys = [
    "key",
    "id",
    "name",
    "label",
    "title",
    "header",
    "field",
    "column",
    "columnName",
    "accessor",
  ];

  const valueKeys = [
    "value",
    "displayValue",
    "rawValue",
    "text",
    "content",
    "amount",
    "price",
    "revenue",
    "selectedValue",
    "cellValue",
    "formatted",
    "formattedValue",
    "label",
    "priceLabel",
  ];

  const seen = new WeakSet();

  function scan(node, depth = 0) {
    if (!node || depth > 8) return "";

    if (
      typeof node === "string" ||
      typeof node === "number" ||
      typeof node === "boolean"
    ) {
      return "";
    }

    if (typeof node !== "object") return "";

    if (seen.has(node)) return "";
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = scan(item, depth + 1);
        if (cleanString(found)) return found;
      }

      return "";
    }

    const record = node;

    for (const [key, value] of Object.entries(record)) {
      if (wanted.has(normalizeColumnKey(key))) {
        const extracted = extractCellValue(value);
        if (cleanString(extracted)) return extracted;
      }
    }

    const cellLabel = labelKeys
      .map((key) => record[key])
      .find((value) => wanted.has(normalizeColumnKey(value)));

    if (cellLabel) {
      for (const key of valueKeys) {
        const extracted = extractCellValue(record[key]);
        if (cleanString(extracted)) return extracted;
      }
    }

    const priorityContainers = [
      record.raw,
      record.row,
      record.columns,
      record.columnValues,
      record.values,
      record.cells,
      record.customFields,
      record.customColumns,
      record.enrichments,
      record.fields,
      record.data,
    ];

    for (const container of priorityContainers) {
      const found = scan(container, depth + 1);
      if (cleanString(found)) return found;
    }

    for (const value of Object.values(record)) {
      const found = scan(value, depth + 1);
      if (cleanString(found)) return found;
    }

    return "";
  }

  return scan(data);
}

function findMoneyStringInData(data = {}) {
  const seen = new WeakSet();

  function scan(node, depth = 0) {
    if (!node || depth > 8) return "";

    if (typeof node === "string") {
      const value = node.trim();

      if (
        /[$€£]\s*\d/i.test(value) ||
        /\d[\d,.]*\s*\/\s*(mo|month|yr|year)/i.test(value)
      ) {
        return value;
      }

      return "";
    }

    if (typeof node === "number") return "";

    if (typeof node !== "object") return "";

    if (seen.has(node)) return "";
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = scan(item, depth + 1);
        if (found) return found;
      }

      return "";
    }

    const record = node;

    for (const [key, value] of Object.entries(record)) {
      const normalizedKey = normalizeColumnKey(key);

      const keyLooksLikeMoney =
        normalizedKey.includes("revenue") ||
        normalizedKey.includes("price") ||
        normalizedKey.includes("amount") ||
        normalizedKey.includes("payment");

      if (keyLooksLikeMoney) {
        const extracted = extractCellValue(value);
        const extractedString = cleanString(extracted);

        if (
          /[$€£]\s*\d/i.test(extractedString) ||
          /\d[\d,.]*\s*\/\s*(mo|month|yr|year)/i.test(extractedString)
        ) {
          return extractedString;
        }
      }

      const found = scan(value, depth + 1);
      if (found) return found;
    }

    return "";
  }

  return scan(data);
}

function parseMoneyToCents(value) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100);
  }

  const raw = cleanString(value);

  if (!raw) return 0;

  let cleaned = raw.replace(/[^0-9.,]/g, "").trim();

  if (!cleaned) return 0;

  const hasComma = cleaned.includes(",");
  const hasDot = cleaned.includes(".");

  if (hasComma && hasDot) {
    const lastComma = cleaned.lastIndexOf(",");
    const lastDot = cleaned.lastIndexOf(".");

    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (hasComma) {
    const parts = cleaned.split(",");
    const lastPart = parts[parts.length - 1] || "";

    if (lastPart.length === 3) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  } else if (hasDot) {
    const parts = cleaned.split(".");
    const lastPart = parts[parts.length - 1] || "";

    if (parts.length === 2 && lastPart.length === 3) {
      cleaned = cleaned.replace(/\./g, "");
    }
  }

  const amount = Number(cleaned);

  if (!Number.isFinite(amount) || amount <= 0) return 0;

  return Math.round(amount * 100);
}

function getAmountCentsFromRow(data = {}, body = {}) {
  const bodyAmountCents = Number(body.amountCents || 0);

  if (Number.isFinite(bodyAmountCents) && bodyAmountCents > 0) {
    return Math.round(bodyAmountCents);
  }

  const revenueColumnValue =
    getColumnValue(data, [
      "Revenue",
      "Monthly revenue",
      "Price",
      "Amount",
      "Service price",
      "Selected price",
      "Payment",
    ]) || findMoneyStringInData(data);

  const centsFields = [
    data.selectedPriceCents,
    data.priceCents,
    data.amountCents,
    data.revenueCents,
    data.monthlyRevenueCents,
    data.selectedAmountCents,
    data.selectedPricingAmountCents,
    data.selectedPricingOptionAmountCents,
  ];

  for (const value of centsFields) {
    const amount = Number(value);

    if (Number.isFinite(amount) && amount > 0) {
      return Math.round(amount);
    }
  }

  const objectCandidates = [
    data.selectedPricingOption,
    data.selectedPriceOption,
    data.pricingOption,
    data.selectedPricing,
    data.priceOption,
  ];

  for (const candidate of objectCandidates) {
    if (candidate && typeof candidate === "object") {
      const record = candidate;

      const nestedCents = [
        record.amountCents,
        record.priceCents,
        record.selectedPriceCents,
        record.monthlyAmountCents,
      ];

      for (const value of nestedCents) {
        const amount = Number(value);

        if (Number.isFinite(amount) && amount > 0) {
          return Math.round(amount);
        }
      }

      const nestedMoney =
        parseMoneyToCents(record.amount) ||
        parseMoneyToCents(record.price) ||
        parseMoneyToCents(record.value) ||
        parseMoneyToCents(record.label) ||
        parseMoneyToCents(record.priceLabel);

      if (nestedMoney > 0) return nestedMoney;
    }
  }

  return (
    parseMoneyToCents(revenueColumnValue) ||
    parseMoneyToCents(data.selectedPrice) ||
    parseMoneyToCents(data.price) ||
    parseMoneyToCents(data.amount) ||
    parseMoneyToCents(data.revenue) ||
    parseMoneyToCents(data.Revenue) ||
    parseMoneyToCents(data.monthlyRevenue) ||
    parseMoneyToCents(data.selectedPriceLabel) ||
    parseMoneyToCents(data.priceLabel) ||
    parseMoneyToCents(data.revenueLabel) ||
    parseMoneyToCents(data.selectedPricingLabel)
  );
}

function inferCurrency(data = {}, body = {}) {
  const explicit = cleanString(
    body.currency ||
      data.selectedPriceCurrency ||
      data.currency ||
      data.suggestedCurrency
  ).toLowerCase();

  if (explicit) {
    if (explicit === "usd" || explicit === "eur" || explicit === "gbp") {
      return explicit;
    }

    return explicit.slice(0, 3);
  }

  const revenueValue = cleanString(
    getColumnValue(data, [
      "Revenue",
      "Monthly revenue",
      "Price",
      "Amount",
      "Service price",
      "Selected price",
      "Payment",
    ]) || findMoneyStringInData(data)
  );

  if (revenueValue.includes("€")) return "eur";
  if (revenueValue.includes("£")) return "gbp";

  return "usd";
}

function inferInterval(data = {}, body = {}) {
  const explicit = cleanString(
    body.interval ||
      body.billingInterval ||
      data.selectedPriceInterval ||
      data.interval ||
      data.billingInterval ||
      data.billingPeriod
  ).toLowerCase();

  if (["month", "monthly", "mo"].includes(explicit)) return "month";
  if (["year", "yearly", "yr"].includes(explicit)) return "year";
  if (["one_time", "one-time", "once", "fixed"].includes(explicit)) {
    return "one_time";
  }

  const label = cleanString(
    getColumnValue(data, [
      "Revenue",
      "Monthly revenue",
      "Price",
      "Amount",
      "Service price",
      "Selected price",
      "Payment",
    ]) ||
      findMoneyStringInData(data) ||
      data.selectedPriceLabel ||
      data.priceLabel ||
      data.revenueLabel ||
      data.revenue ||
      data.price
  ).toLowerCase();

  if (label.includes("/mo") || label.includes("month")) return "month";
  if (label.includes("/yr") || label.includes("year")) return "year";

  return "one_time";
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

function formatPriceLabel(amountCents, currency = "usd", interval = "month") {
  const money = formatMoneyFromCents(amountCents, currency);

  if (interval === "month") return `${money}/mo`;
  if (interval === "year") return `${money}/yr`;

  return money;
}

function parseBoolean(value, defaultValue = false) {
  if (typeof value === "boolean") return value;
  if (value === 1 || value === "1" || value === "true") return true;
  if (value === 0 || value === "0" || value === "false") return false;
  return defaultValue;
}

function parsePositiveInt(value, fallback = 0) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount <= 0) return fallback;
  return Math.round(amount);
}

function getPaymentCollectionOptions(body = {}) {
  return {
    automaticTaxEnabled: parseBoolean(body.automaticTaxEnabled, false),
    collectCustomerName: parseBoolean(body.collectCustomerName, false),
    collectBusinessName: parseBoolean(body.collectBusinessName, false),
    collectBillingAddress: parseBoolean(body.collectBillingAddress, false),
    requirePhoneNumber: parseBoolean(body.requirePhoneNumber, false),
    limitPaymentsEnabled: parseBoolean(body.limitPaymentsEnabled, false),
    paymentLimit: parsePositiveInt(body.paymentLimit, 1),
    successRedirectUrl: cleanString(body.successRedirectUrl),
  };
}

function buildStripePaymentLinkParams({
  priceId,
  metadata,
  successUrl,
  collectionOptions,
  isRecurring = false,
}) {
  const params = {
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    metadata,
    after_completion: {
      type: "redirect",
      redirect: {
        url: successUrl,
      },
    },
  };

  if (isRecurring) {
    params.subscription_data = {
      metadata,
    };
  }

  if (collectionOptions.automaticTaxEnabled) {
    params.automatic_tax = { enabled: true };
  }

  if (collectionOptions.collectBillingAddress) {
    params.billing_address_collection = "required";
  }

  if (
    collectionOptions.collectCustomerName ||
    collectionOptions.collectBusinessName
  ) {
    params.name_collection = {};

    if (collectionOptions.collectCustomerName) {
      params.name_collection.individual = { enabled: true };
    }

    if (collectionOptions.collectBusinessName) {
      params.name_collection.business = { enabled: true };
    }
  }

  if (collectionOptions.requirePhoneNumber) {
    params.phone_number_collection = { enabled: true };
  }

  if (
    collectionOptions.limitPaymentsEnabled &&
    collectionOptions.paymentLimit > 0
  ) {
    params.restrictions = {
      completed_sessions: {
        limit: collectionOptions.paymentLimit,
      },
    };
  }

  return params;
}

function getPriceLabel(data = {}, body = {}, amountCents = 0, currency = "usd", interval = "one_time") {
  const revenueValue =
    getColumnValue(data, [
      "Revenue",
      "Monthly revenue",
      "Price",
      "Amount",
      "Service price",
      "Selected price",
      "Payment",
    ]) || findMoneyStringInData(data);

  const raw = pickFirst(
    body.priceLabel,
    body.revenueLabel,
    data.selectedPriceLabel,
    data.priceLabel,
    data.revenueLabel,
    data.selectedPricingLabel,
    data.selectedPricingOption?.label,
    data.selectedPricingOption?.priceLabel,
    revenueValue,
    data.revenue,
    data.Revenue
  );

  if (raw && /[$€£]/.test(raw)) return raw;

  return formatPriceLabel(amountCents, currency, interval);
}

function slugify(value = "") {
  return (
    cleanString(value)
      .toLowerCase()
      .replace(/[/:?#\[\]@!$&'()*+,;=\s]+/g, "-")
      .replace(/[^a-z0-9-]+/g, "")
      .replace(/^-+|-+$/g, "")
      .slice(0, 70) || "payment"
  );
}

async function createUniqueSlug({ clientName, serviceName }) {
  const base = slugify(`${clientName}-${serviceName}`);

  for (let i = 0; i < 8; i += 1) {
    const suffix = crypto.randomBytes(3).toString("hex");
    const slug = `${base}-${suffix}`.slice(0, 96);
    const snap = await db.collection("paymentPages").doc(slug).get();

    if (!snap.exists) return slug;
  }

  return `${base}-${Date.now()}`.slice(0, 96);
}

function cleanStripeMetadata(input = {}) {
  const result = {};

  Object.entries(input).forEach(([key, value]) => {
    const cleanKey = cleanString(key).slice(0, 40);
    const cleanValue = cleanString(value).slice(0, 500);

    if (cleanKey && cleanValue) result[cleanKey] = cleanValue;
  });

  return result;
}

function buildPaymentContext({ body, clientData, clientId, projectId }) {
  const clientName = pickFirst(
    body.clientName,
    clientData.clientName,
    clientData.name,
    clientData.companyName,
    clientData.company,
    clientData.customerName,
    clientData.contactName,
    "Client"
  );

  const companyName = pickFirst(
    body.companyName,
    clientData.companyName,
    clientData.company,
    clientData.organization,
    clientName
  );

  const serviceName = pickFirst(
    body.serviceName,
    body.activeWork,
    clientData.serviceName,
    clientData.service,
    clientData.activeWork,
    clientData.currentWork,
    clientData.workName,
    clientData.title,
    clientData.projectName,
    clientData.name,
    "Client work"
  );

  const amountCents = getAmountCentsFromRow(clientData, body);
  const currency = inferCurrency(clientData, body);
  const interval = inferInterval(clientData, body);
  const collectionOptions = getPaymentCollectionOptions(body);
  const priceLabel = getPriceLabel(
    clientData,
    body,
    amountCents,
    currency,
    interval
  );

  const note = pickFirst(
    body.note,
    clientData.paymentNote,
    clientData.note,
    "We'll start once payment is received."
  );

  return {
    clientName,
    companyName,
    serviceName,
    amountCents,
    currency,
    interval,
    priceLabel,
    note,
    collectionOptions,
    projectId,
    clientId,
    workId: pickFirst(body.workId, clientData.workId, clientData.id, clientId),
  };
}

exports.createClientWorkPaymentPage = onRequest(
  {
    region: REGION,
    timeoutSeconds: 90,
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

      const clientId = cleanString(body.clientId);

      if (!ownerUidForReads) {
        res.status(400).json({ error: "Missing ownerUidForReads." });
        return;
      }

      if (!projectId) {
        res.status(400).json({ error: "Missing projectId." });
        return;
      }

      if (!clientId) {
        res.status(400).json({ error: "Missing clientId." });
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

      const clientRef = db
        .collection("businesses")
        .doc(ownerUidForReads)
        .collection("Projects")
        .doc(projectId)
        .collection("Clients")
        .doc(clientId);

      const clientSnap = await clientRef.get();

      if (!clientSnap.exists) {
        res.status(404).json({
          error: "Client row not found.",
          path: clientRef.path,
        });
        return;
      }

      const clientData = clientSnap.data() || {};

      const stripeConnectRef = db
        .collection("businesses")
        .doc(ownerUidForReads)
        .collection("integrations")
        .doc("stripeConnect");

      const stripeConnectSnap = await stripeConnectRef.get();
      const stripeConnectData = stripeConnectSnap.exists
        ? stripeConnectSnap.data() || {}
        : {};

      const stripeAccountId = cleanString(stripeConnectData.accountId);

      if (!stripeAccountId) {
        res.status(400).json({
          error: "Connect Stripe before creating payment links.",
        });
        return;
      }

      const stripe = createStripe();

      let chargesEnabled = stripeConnectData.chargesEnabled === true;

      if (!chargesEnabled) {
        const account = await stripe.accounts.retrieve(stripeAccountId);

        chargesEnabled = !!account.charges_enabled;

        await stripeConnectRef.set(
          removeUndefined({
            accountId: stripeAccountId,
            chargesEnabled,
            payoutsEnabled: !!account.payouts_enabled,
            detailsSubmitted: !!account.details_submitted,
            status:
              account.charges_enabled && account.payouts_enabled
                ? "active"
                : account.details_submitted
                  ? "reviewing"
                  : "pending",
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
          }),
          { merge: true }
        );
      }

      if (!chargesEnabled) {
        res.status(400).json({
          error:
            "Stripe is connected but charges are not enabled yet. Finish Stripe onboarding first.",
        });
        return;
      }

      const context = buildPaymentContext({
        body,
        clientData,
        clientId,
        projectId,
      });

      if (!context.amountCents || context.amountCents <= 0) {
        res.status(400).json({
          error: "This client row needs a saved Revenue price first.",
        });
        return;
      }

      const slug = await createUniqueSlug({
        clientName: context.clientName,
        serviceName: context.serviceName,
      });

      const publicPayOrigin = getPublicPayOrigin(req, body);
      const publicUrl = `${publicPayOrigin.replace(/\/+$/, "")}/pay/${slug}`;
      const successRedirectUrl =
        context.collectionOptions.successRedirectUrl ||
        `${publicUrl}?payment=success`;

      const metadata = cleanStripeMetadata({
        ownerUid: ownerUidForReads,
        projectId,
        clientId,
        workId: context.workId,
        paymentPageSlug: slug,
        bantico: "true",
      });

      const product = await stripe.products.create(
        {
          name: `${context.serviceName} for ${context.clientName}`.slice(0, 250),
          description: context.note.slice(0, 500),
          metadata,
        },
        {
          stripeAccount: stripeAccountId,
        }
      );

      const recurringInterval =
        context.interval === "month"
          ? "month"
          : context.interval === "year"
            ? "year"
            : "";

      const price = await stripe.prices.create(
        removeUndefined({
          currency: context.currency,
          unit_amount: context.amountCents,
          product: product.id,
          recurring: recurringInterval
            ? {
                interval: recurringInterval,
              }
            : undefined,
          metadata,
        }),
        {
          stripeAccount: stripeAccountId,
        }
      );

      const paymentLink = await stripe.paymentLinks.create(
        buildStripePaymentLinkParams({
          priceId: price.id,
          metadata,
          successUrl: successRedirectUrl,
          collectionOptions: context.collectionOptions,
          isRecurring: Boolean(recurringInterval),
        }),
        {
          stripeAccount: stripeAccountId,
        }
      );

      const now = admin.firestore.FieldValue.serverTimestamp();

      const paymentPagePayload = removeUndefined({
        slug,
        ownerUid: ownerUidForReads,
        ownerUidForReads,
        createdByUid: uid,

        projectId,
        clientId,
        workId: context.workId,

        clientName: context.clientName,
        companyName: context.companyName,
        serviceName: context.serviceName,
        note: context.note,

        amountCents: context.amountCents,
        currency: context.currency,
        interval: context.interval,
        priceLabel: context.priceLabel,

        automaticTaxEnabled: context.collectionOptions.automaticTaxEnabled,
        collectCustomerName: context.collectionOptions.collectCustomerName,
        collectBusinessName: context.collectionOptions.collectBusinessName,
        collectBillingAddress: context.collectionOptions.collectBillingAddress,
        requirePhoneNumber: context.collectionOptions.requirePhoneNumber,
        limitPaymentsEnabled: context.collectionOptions.limitPaymentsEnabled,
        paymentLimit: context.collectionOptions.limitPaymentsEnabled
          ? context.collectionOptions.paymentLimit
          : undefined,
        successRedirectUrl,

        paymentStatus: "unpaid",
        status: "active",

        publicUrl,
        stripePaymentLinkUrl: paymentLink.url,
        stripePaymentLinkId: paymentLink.id,
        stripeProductId: product.id,
        stripePriceId: price.id,
        stripeAccountId,

        sourceClientPath: clientRef.path,

        createdAt: now,
        updatedAt: now,
        sentAt: now,
      });

      const paymentPageRef = db.collection("paymentPages").doc(slug);

      const projectPaymentPageRef = db
        .collection("businesses")
        .doc(ownerUidForReads)
        .collection("Projects")
        .doc(projectId)
        .collection("PaymentPages")
        .doc(slug);

      const batch = db.batch();

      batch.set(paymentPageRef, paymentPagePayload, { merge: true });
      batch.set(projectPaymentPageRef, paymentPagePayload, { merge: true });

      batch.set(
        clientRef,
        removeUndefined({
          latestPaymentPageSlug: slug,
          latestPaymentPagePublicUrl: publicUrl,
          latestStripePaymentLinkUrl: paymentLink.url,
          paymentStatus: "unpaid",
          paymentPageCreatedAt: now,
          paymentAmountCents: context.amountCents,
          paymentCurrency: context.currency,
          paymentPriceLabel: context.priceLabel,
          updatedAt: now,
        }),
        { merge: true }
      );

      await batch.commit();

      res.status(200).json({
        ok: true,
        slug,
        publicUrl,
        stripePaymentLinkUrl: paymentLink.url,
        paymentPageId: slug,
        clientId,
        projectId,
        amountCents: context.amountCents,
        currency: context.currency,
        interval: context.interval,
        priceLabel: context.priceLabel,
        paths: {
          paymentPagePath: paymentPageRef.path,
          projectPaymentPagePath: projectPaymentPageRef.path,
          clientPath: clientRef.path,
        },
      });
    } catch (error) {
      console.error("createClientWorkPaymentPage error:", error);

      res.status(500).json({
        error: error?.message || "Failed to create payment page.",
      });
    }
  }
);