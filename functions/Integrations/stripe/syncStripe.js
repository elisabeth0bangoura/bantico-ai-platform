const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const crypto = require("crypto");
const Stripe = require("stripe");

const {
  auth,
  db,
  applyCors,
  handleOptions,
  ts,
} = require("../../Onboarding/shared");

const BANTICO_ENCRYPTION_KEY = defineSecret("BANTICO_ENCRYPTION_KEY");

const countryDisplayNames =
  typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function"
    ? new Intl.DisplayNames(["en"], { type: "region" })
    : null;

function buildEncryptionKey(secretValue) {
  return crypto.createHash("sha256").update(String(secretValue)).digest();
}

function decryptText(ciphertext, secretValue) {
  const parts = String(ciphertext).split(":");

  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid ciphertext format");
  }

  const [, ivB64, tagB64, encB64] = parts;
  const key = buildEncryptionKey(secretValue);
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const encrypted = Buffer.from(encB64, "base64url");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);

  return Buffer.concat([
    decipher.update(encrypted),
    decipher.final(),
  ]).toString("utf8");
}

function safeString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalizeEmail(value) {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function parseRequestBody(req) {
  if (typeof req.body === "string") {
    const trimmed = req.body.trim();
    return trimmed ? JSON.parse(trimmed) : {};
  }

  if (Buffer.isBuffer(req.body)) {
    const raw = req.body.toString("utf8").trim();
    return raw ? JSON.parse(raw) : {};
  }

  if (req.rawBody && Buffer.isBuffer(req.rawBody)) {
    const raw = req.rawBody.toString("utf8").trim();
    return raw ? JSON.parse(raw) : {};
  }

  if (req.body && typeof req.body === "object") {
    return req.body;
  }

  return {};
}

function getRequestedProjectId(req, body = {}) {
  return (
    safeString(body.projectId) ||
    safeString(body.project_id) ||
    safeString(body.activeProjectId) ||
    safeString(req.query?.projectId) ||
    safeString(req.query?.project_id)
  );
}

function getStripeObjectId(value) {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (typeof value.id === "string") return value.id;
  return "";
}

function getMetadataValue(metadata = {}, ...keys) {
  for (const key of keys) {
    const value = safeString(metadata?.[key]);
    if (value) return value;
  }

  return "";
}

function normalizeStripeCountry(value) {
  const raw = safeString(value);

  if (!raw) {
    return {
      country: "",
      countryCode: "",
    };
  }

  const upper = raw.toUpperCase();

  if (/^[A-Z]{2}$/.test(upper)) {
    return {
      country: countryDisplayNames?.of(upper) || upper,
      countryCode: upper,
    };
  }

  return {
    country: raw,
    countryCode: "",
  };
}

function getCustomerEmail(customer) {
  if (!customer || customer.deleted === true) return "";
  return normalizeEmail(customer.email);
}

function getCustomerCountry(customer) {
  if (!customer || customer.deleted === true) {
    return {
      country: "",
      countryCode: "",
    };
  }

  return normalizeStripeCountry(
    customer.address?.country ||
      customer.shipping?.address?.country ||
      customer.metadata?.countryCode ||
      customer.metadata?.country ||
      ""
  );
}

function getInvoiceCountry(invoice, customer) {
  const invoiceCountry =
    invoice.customer_address?.country ||
    invoice.customer_shipping?.address?.country ||
    "";

  if (invoiceCountry) {
    return normalizeStripeCountry(invoiceCountry);
  }

  return getCustomerCountry(customer);
}

async function getStripeCustomer(stripe, customerId, customerCache) {
  if (!customerId) return null;

  if (customerCache.has(customerId)) {
    return customerCache.get(customerId);
  }

  try {
    const customer = await stripe.customers.retrieve(customerId);
    customerCache.set(customerId, customer);
    return customer;
  } catch (err) {
    console.warn(
      `[syncStripe] could not fetch customer ${customerId}:`,
      err.message
    );

    customerCache.set(customerId, null);
    return null;
  }
}

function toMonthlyAmount(amount, interval, intervalCount = 1) {
  const base = amount / 100;
  const count = intervalCount || 1;

  switch (interval) {
    case "year":
      return base / (12 * count);
    case "week":
      return (base * 52) / (12 * count);
    case "day":
      return (base * 365) / (12 * count);
    case "month":
    default:
      return base / count;
  }
}

async function paginateAll(fn) {
  const results = [];
  let lastId = null;

  while (true) {
    const params = { limit: 100 };

    if (lastId) {
      params.starting_after = lastId;
    }

    const page = await fn(params);
    results.push(...page.data);

    if (!page.has_more || page.data.length === 0) {
      break;
    }

    lastId = page.data[page.data.length - 1].id;
  }

  return results;
}

function getProjectRef(uid, projectId) {
  return db
    .collection("businesses")
    .doc(uid)
    .collection("Projects")
    .doc(projectId);
}

async function findConnectedStripeProjectId(uid) {
  const projectsSnap = await db
    .collection("businesses")
    .doc(uid)
    .collection("Projects")
    .get();

  if (projectsSnap.empty) return "";

  for (const projectDoc of projectsSnap.docs) {
    const projectData = projectDoc.data() || {};
    const status = safeString(projectData.status).toLowerCase();

    if (
      projectData.active === false ||
      projectData.archived === true ||
      projectData.deleted === true ||
      status === "archived" ||
      status === "deleted"
    ) {
      continue;
    }

    const integrationSnap = await projectDoc.ref
      .collection("integrations")
      .doc("stripe")
      .get();

    if (!integrationSnap.exists) continue;

    const integration = integrationSnap.data() || {};

    if (
      integration.provider === "stripe" &&
      integration.status === "connected"
    ) {
      return projectDoc.id;
    }
  }

  return "";
}

async function resolveProjectId(uid, requestedProjectId = "") {
  const cleanRequestedProjectId = safeString(requestedProjectId);

  if (cleanRequestedProjectId) {
    const projectSnap = await getProjectRef(uid, cleanRequestedProjectId).get();

    if (!projectSnap.exists) {
      throw new Error("Project not found");
    }

    return cleanRequestedProjectId;
  }

  const connectedProjectId = await findConnectedStripeProjectId(uid);

  if (!connectedProjectId) {
    throw new Error("No connected Stripe project found");
  }

  return connectedProjectId;
}

function getContextFromIntegrationRef(integrationRef) {
  const parts = integrationRef.path.split("/");

  const businessIndex = parts.indexOf("businesses");
  const projectsIndex = parts.indexOf("Projects");
  const integrationsIndex = parts.indexOf("integrations");

  const uid =
    businessIndex >= 0 && parts[businessIndex + 1]
      ? parts[businessIndex + 1]
      : "";

  const projectId =
    projectsIndex >= 0 && parts[projectsIndex + 1]
      ? parts[projectsIndex + 1]
      : "";

  const isProjectIntegration =
    Boolean(uid) &&
    Boolean(projectId) &&
    integrationsIndex > projectsIndex &&
    parts[integrationsIndex + 1] === "stripe";

  return {
    uid,
    projectId,
    isProjectIntegration,
  };
}

async function upsertStripePayments(uid, projectId, stripe, invoices) {
  const projectRef = getProjectRef(uid, projectId);
  const paymentsRef = projectRef.collection("payments");

  const customerCache = new Map();
  const normalizedPayments = [];

  let batch = db.batch();
  let batchCount = 0;

  async function commitBatch(force = false) {
    if (batchCount === 0) return;
    if (!force && batchCount < 400) return;

    await batch.commit();

    batch = db.batch();
    batchCount = 0;
  }

  for (const invoice of invoices) {
    if (!invoice.amount_paid || invoice.amount_paid <= 0) continue;

    const customerId = getStripeObjectId(invoice.customer);
    const subscriptionId = getStripeObjectId(invoice.subscription);
    const paymentIntentId = getStripeObjectId(invoice.payment_intent);

    const customer =
      typeof invoice.customer === "object" && invoice.customer?.deleted !== true
        ? invoice.customer
        : await getStripeCustomer(stripe, customerId, customerCache);

    const subscription =
      typeof invoice.subscription === "object" ? invoice.subscription : null;

    const paymentIntent =
      typeof invoice.payment_intent === "object"
        ? invoice.payment_intent
        : null;

    const customerEmail =
      normalizeEmail(invoice.customer_email) || getCustomerEmail(customer);

    const { country, countryCode } = getInvoiceCountry(invoice, customer);

    const amount = Math.round((invoice.amount_paid / 100) * 100) / 100;
    const currency = safeString(invoice.currency).toUpperCase() || "EUR";

    const invoiceMetadata = invoice.metadata || {};
    const customerMetadata = customer?.metadata || {};
    const subscriptionMetadata = subscription?.metadata || {};
    const paymentIntentMetadata = paymentIntent?.metadata || {};

    const visitorId =
      getMetadataValue(invoiceMetadata, "visitorId", "bntVisitorId") ||
      getMetadataValue(paymentIntentMetadata, "visitorId", "bntVisitorId") ||
      getMetadataValue(subscriptionMetadata, "visitorId", "bntVisitorId") ||
      getMetadataValue(customerMetadata, "visitorId", "bntVisitorId") ||
      "";

    const fingerprint =
      getMetadataValue(invoiceMetadata, "fingerprint") ||
      getMetadataValue(paymentIntentMetadata, "fingerprint") ||
      getMetadataValue(subscriptionMetadata, "fingerprint") ||
      getMetadataValue(customerMetadata, "fingerprint") ||
      "";

    const sessionId =
      getMetadataValue(invoiceMetadata, "sessionId", "bntSessionId") ||
      getMetadataValue(paymentIntentMetadata, "sessionId", "bntSessionId") ||
      getMetadataValue(subscriptionMetadata, "sessionId", "bntSessionId") ||
      getMetadataValue(customerMetadata, "sessionId", "bntSessionId") ||
      "";

    const campaignId =
      getMetadataValue(invoiceMetadata, "campaignId", "bntCampaignId") ||
      getMetadataValue(paymentIntentMetadata, "campaignId", "bntCampaignId") ||
      getMetadataValue(subscriptionMetadata, "campaignId", "bntCampaignId") ||
      getMetadataValue(customerMetadata, "campaignId", "bntCampaignId") ||
      "";

    const linkId =
      getMetadataValue(invoiceMetadata, "linkId", "bntLinkId") ||
      getMetadataValue(paymentIntentMetadata, "linkId", "bntLinkId") ||
      getMetadataValue(subscriptionMetadata, "linkId", "bntLinkId") ||
      getMetadataValue(customerMetadata, "linkId", "bntLinkId") ||
      "";

    const source =
      getMetadataValue(invoiceMetadata, "source", "utm_source") ||
      getMetadataValue(paymentIntentMetadata, "source", "utm_source") ||
      getMetadataValue(subscriptionMetadata, "source", "utm_source") ||
      getMetadataValue(customerMetadata, "source", "utm_source") ||
      "";

    const medium =
      getMetadataValue(invoiceMetadata, "medium", "utm_medium") ||
      getMetadataValue(paymentIntentMetadata, "medium", "utm_medium") ||
      getMetadataValue(subscriptionMetadata, "medium", "utm_medium") ||
      getMetadataValue(customerMetadata, "medium", "utm_medium") ||
      "";

    const content =
      getMetadataValue(invoiceMetadata, "content", "utm_content") ||
      getMetadataValue(paymentIntentMetadata, "content", "utm_content") ||
      getMetadataValue(subscriptionMetadata, "content", "utm_content") ||
      getMetadataValue(customerMetadata, "content", "utm_content") ||
      "";

    const leadId =
      getMetadataValue(invoiceMetadata, "leadId", "bntLeadId") ||
      getMetadataValue(paymentIntentMetadata, "leadId", "bntLeadId") ||
      getMetadataValue(subscriptionMetadata, "leadId", "bntLeadId") ||
      getMetadataValue(customerMetadata, "leadId", "bntLeadId") ||
      "";

    const paidAt = new Date(invoice.created * 1000);
    const paymentId = `stripe_invoice_${invoice.id}`;

    const payment = {
      id: paymentId,
      ownerUid: uid,
      projectId,

      provider: "stripe",
      source: "stripe",
      eventType: "payment_completed",
      status: "paid",

      invoiceId: invoice.id,
      paymentIntentId: paymentIntentId || null,
      subscriptionId: subscriptionId || null,

      customerId: customerId || null,
      stripeCustomerId: customerId || null,
      customerEmail: customerEmail || null,
      email: customerEmail || null,

      amount,
      amountCents: invoice.amount_paid,
      revenue: amount,
      cashRevenue: amount,
      currency,

      country: country || null,
      countryCode: countryCode || null,

      visitorId: visitorId || null,
      fingerprint: fingerprint || null,
      sessionId: sessionId || null,
      campaignId: campaignId || null,
      linkId: linkId || null,
      sourceRef: source || null,
      medium: medium || null,
      content: content || null,
      leadId: leadId || null,

      stripeCreatedAt: paidAt,
      paidAt,
      createdAt: paidAt,
      updatedAt: ts(),
    };

    normalizedPayments.push(payment);

    batch.set(paymentsRef.doc(paymentId), payment, { merge: true });
    batchCount++;

    await commitBatch(false);
  }

  await commitBatch(true);

  if (normalizedPayments.length > 0) {
    console.log(
      `[upsertStripePayments] wrote ${normalizedPayments.length} payment(s) for uid=${uid}, projectId=${projectId}`
    );
  }

  return normalizedPayments;
}

// ─── Match Stripe buyers → project visitor docs ──────────────────────────────

async function syncBuyersToVisitors(
  uid,
  projectId,
  stripe,
  allActiveSubs,
  stripePayments = []
) {
  if (!allActiveSubs.length && !stripePayments.length) return;

  const projectRef = getProjectRef(uid, projectId);

  const customerRevenueMap = new Map();

  for (const sub of allActiveSubs) {
    const customerId =
      typeof sub.customer === "string" ? sub.customer : sub.customer?.id;

    if (!customerId) continue;

    let monthlyRevenue = 0;

    for (const item of sub.items.data) {
      const price = item.price;

      if (!price?.unit_amount) continue;

      monthlyRevenue += toMonthlyAmount(
        price.unit_amount,
        price.recurring?.interval || "month",
        price.recurring?.interval_count || 1
      );
    }

    customerRevenueMap.set(
      customerId,
      Math.round(monthlyRevenue * 100) / 100
    );
  }

  const customerEmailMap = new Map();

  await Promise.all(
    [...customerRevenueMap.keys()].map(async (customerId) => {
      try {
        const customer = await stripe.customers.retrieve(customerId);
        const email = normalizeEmail(customer.email);
        const { country, countryCode } = getCustomerCountry(customer);

        if (email) {
          customerEmailMap.set(email, {
            customerId,
            revenue: customerRevenueMap.get(customerId),
            country,
            countryCode,
          });
        }
      } catch (err) {
        console.warn(
          `[syncBuyersToVisitors] could not fetch customer ${customerId}:`,
          err.message
        );
      }
    })
  );

  const customerPaymentMap = new Map();
  const paymentEmailMap = new Map();

  for (const payment of stripePayments) {
    const customerId = safeString(
      payment.customerId || payment.stripeCustomerId
    );

    const email = normalizeEmail(payment.customerEmail || payment.email);

    const cashRevenue = Number(
      payment.amount || payment.cashRevenue || payment.revenue || 0
    );

    const payload = {
      customerId,
      email,
      cashRevenue: Number.isFinite(cashRevenue) ? cashRevenue : 0,
      country: payment.country || "",
      countryCode: payment.countryCode || "",
    };

    if (customerId) {
      const existing = customerPaymentMap.get(customerId) || {
        customerId,
        cashRevenue: 0,
        country: payload.country,
        countryCode: payload.countryCode,
      };

      existing.cashRevenue += payload.cashRevenue;
      existing.country = existing.country || payload.country;
      existing.countryCode = existing.countryCode || payload.countryCode;

      customerPaymentMap.set(customerId, existing);
    }

    if (email) {
      const existing = paymentEmailMap.get(email) || {
        customerId,
        cashRevenue: 0,
        country: payload.country,
        countryCode: payload.countryCode,
      };

      existing.cashRevenue += payload.cashRevenue;
      existing.country = existing.country || payload.country;
      existing.countryCode = existing.countryCode || payload.countryCode;

      paymentEmailMap.set(email, existing);
    }
  }

  if (
    !customerRevenueMap.size &&
    !customerEmailMap.size &&
    !customerPaymentMap.size &&
    !paymentEmailMap.size
  ) {
    return;
  }

  const visitorsSnap = await projectRef.collection("visitors").get();

  if (visitorsSnap.empty) return;

  let batch = db.batch();
  let batchCount = 0;
  let updateCount = 0;

  async function commitBatch(force = false) {
    if (batchCount === 0) return;
    if (!force && batchCount < 400) return;

    await batch.commit();

    batch = db.batch();
    batchCount = 0;
  }

  for (const visitorDoc of visitorsSnap.docs) {
    const data = visitorDoc.data() || {};

    const visitorStripeCustomerId = safeString(
      data.stripeCustomerId || data.customerId
    );

    const directSubscriptionMatch =
      visitorStripeCustomerId && customerRevenueMap.has(visitorStripeCustomerId);

    const directPaymentMatch =
      visitorStripeCustomerId && customerPaymentMap.has(visitorStripeCustomerId);

    const email = normalizeEmail(data.email);

    const emailSubscriptionMatch = email && customerEmailMap.has(email);
    const emailPaymentMatch = email && paymentEmailMap.has(email);

    if (
      directSubscriptionMatch ||
      directPaymentMatch ||
      emailSubscriptionMatch ||
      emailPaymentMatch
    ) {
      const subscriptionMatch = directSubscriptionMatch
        ? {
            customerId: visitorStripeCustomerId,
            revenue: customerRevenueMap.get(visitorStripeCustomerId),
          }
        : emailSubscriptionMatch
          ? customerEmailMap.get(email)
          : null;

      const paymentMatch = directPaymentMatch
        ? customerPaymentMap.get(visitorStripeCustomerId)
        : emailPaymentMatch
          ? paymentEmailMap.get(email)
          : null;

      const stripeCustomerId =
        subscriptionMatch?.customerId ||
        paymentMatch?.customerId ||
        visitorStripeCustomerId ||
        null;

      const mrrRevenue =
        typeof subscriptionMatch?.revenue === "number"
          ? Math.round(subscriptionMatch.revenue * 100) / 100
          : null;

      const cashRevenue =
        typeof paymentMatch?.cashRevenue === "number"
          ? Math.round(paymentMatch.cashRevenue * 100) / 100
          : null;

      const revenue =
        mrrRevenue && mrrRevenue > 0
          ? mrrRevenue
          : cashRevenue && cashRevenue > 0
            ? cashRevenue
            : null;

      const updatePayload = {
        isBuyer: true,
        revenue,
        mrrRevenue,
        cashRevenue,
        stripeCustomerId,
        customerId: stripeCustomerId,
        updatedAt: ts(),
      };

      if (!data.country && paymentMatch?.country) {
        updatePayload.country = paymentMatch.country;
      }

      if (!data.countryCode && paymentMatch?.countryCode) {
        updatePayload.countryCode = paymentMatch.countryCode;
      }

      batch.set(visitorDoc.ref, updatePayload, { merge: true });
      batchCount++;
      updateCount++;

      await commitBatch(false);
    }
  }

  await commitBatch(true);

  if (updateCount > 0) {
    console.log(
      `[syncBuyersToVisitors] updated ${updateCount} visitor(s) as buyers for uid=${uid}, projectId=${projectId}`
    );
  }
}

// ─── Core sync ────────────────────────────────────────────────────────────────

async function runSync(uid, encryptionKeyValue, projectId = "") {
  const resolvedProjectId = await resolveProjectId(uid, projectId);
  const projectRef = getProjectRef(uid, resolvedProjectId);

  const integrationRef = projectRef.collection("integrations").doc("stripe");

  const integrationSnap = await integrationRef.get();

  if (!integrationSnap.exists) {
    throw new Error("Stripe not connected");
  }

  const integration = integrationSnap.data() || {};

  if (integration.status !== "connected") {
    throw new Error("Stripe not connected");
  }

  const apiKey = decryptText(integration.keyCiphertext, encryptionKeyValue);
  const stripe = new Stripe(apiKey);

  const now = new Date();

  const startOfThisMonthTs = Math.floor(
    new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000
  );

  const startOfLastMonthTs = Math.floor(
    new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime() / 1000
  );

  const thirtyDaysAgoTs =
    Math.floor(Date.now() / 1000) - 30 * 24 * 60 * 60;

  const twelveMonthsAgoTs =
    Math.floor(Date.now() / 1000) - 365 * 24 * 60 * 60;

  const [activeSubs, trialingSubs] = await Promise.all([
    paginateAll((p) =>
      stripe.subscriptions.list({
        ...p,
        status: "active",
        expand: ["data.items.data.price"],
      })
    ),
    paginateAll((p) =>
      stripe.subscriptions.list({
        ...p,
        status: "trialing",
        expand: ["data.items.data.price"],
      })
    ),
  ]);

  const allActiveSubs = [...activeSubs, ...trialingSubs];

  let mrr = 0;
  const activeCustomerIds = new Set();

  for (const sub of allActiveSubs) {
    const customerId =
      typeof sub.customer === "string" ? sub.customer : sub.customer?.id;

    if (customerId) {
      activeCustomerIds.add(customerId);
    }

    for (const item of sub.items.data) {
      const price = item.price;

      if (!price?.unit_amount) continue;

      mrr += toMonthlyAmount(
        price.unit_amount,
        price.recurring?.interval || "month",
        price.recurring?.interval_count || 1
      );
    }
  }

  mrr = Math.round(mrr * 100) / 100;

  const totalActiveCustomers = activeCustomerIds.size;

  const newSubsThisMonth = allActiveSubs.filter(
    (s) => s.created >= startOfThisMonthTs
  ).length;

  const newSubsLastMonth = allActiveSubs.filter(
    (s) => s.created >= startOfLastMonthTs && s.created < startOfThisMonthTs
  ).length;

  const customerGrowthRate =
    newSubsLastMonth > 0
      ? Math.round(
          ((newSubsThisMonth - newSubsLastMonth) / newSubsLastMonth) * 10000
        ) / 100
      : null;

  const canceledLast30d = await paginateAll((p) =>
    stripe.subscriptions.list({
      ...p,
      status: "canceled",
      created: { gte: thirtyDaysAgoTs },
    })
  );

  const churnedCount = canceledLast30d.length;

  const churnRatePercent =
    totalActiveCustomers + churnedCount > 0
      ? Math.round(
          (churnedCount / (totalActiveCustomers + churnedCount)) * 10000
        ) / 100
      : 0;

  const invoices = await paginateAll((p) =>
    stripe.invoices.list({
      ...p,
      status: "paid",
      created: { gte: twelveMonthsAgoTs },
      expand: ["data.customer", "data.payment_intent", "data.subscription"],
    })
  );

  const stripePayments = await upsertStripePayments(
    uid,
    resolvedProjectId,
    stripe,
    invoices
  );

  const revenueByMonth = {};
  const countryStats = {};

  for (const payment of stripePayments) {
    if (!payment.amount) continue;

    const d = payment.paidAt || payment.stripeCreatedAt || new Date();

    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
      2,
      "0"
    )}`;

    revenueByMonth[key] = (revenueByMonth[key] || 0) + payment.amount;

    const countryKey = payment.country || payment.countryCode;

    if (countryKey) {
      if (!countryStats[countryKey]) {
        countryStats[countryKey] = {
          country: payment.country || countryKey,
          countryCode: payment.countryCode || "",
          count: 0,
          revenue: 0,
        };
      }

      countryStats[countryKey].count += 1;
      countryStats[countryKey].revenue += payment.amount;
    }
  }

  const revenueHistory = [];

  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
      2,
      "0"
    )}`;

    revenueHistory.push({
      month: key,
      revenue: Math.round((revenueByMonth[key] || 0) * 100) / 100,
    });
  }

  const topCountries = Object.values(countryStats)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10)
    .map((item) => ({
      country: item.country,
      countryCode: item.countryCode,
      count: item.count,
      revenue: Math.round(item.revenue * 100) / 100,
    }));

  const totalRevenueLast12Months =
    Math.round(
      stripePayments.reduce((sum, payment) => sum + (payment.amount || 0), 0) *
        100
    ) / 100;

  const metricsRef = projectRef.collection("metrics").doc("stripe");

  const payload = {
    ownerUid: uid,
    projectId: resolvedProjectId,

    mrr,
    totalRevenueLast12Months,
    totalActiveCustomers,
    totalActiveSubscriptions: allActiveSubs.length,
    newCustomersThisMonth: newSubsThisMonth,
    newCustomersLastMonth: newSubsLastMonth,
    customerGrowthRate,
    churnedLast30Days: churnedCount,
    churnRatePercent,
    revenueHistory,
    topCountries,

    livemode: integration.livemode === true,
    lastSyncedAt: ts(),
    syncStatus: "success",
  };

  await metricsRef.set(payload, { merge: true });

  await projectRef.set(
    {
      stripeMetrics: {
        mrr,
        totalRevenueLast12Months,
        totalActiveCustomers,
        newCustomersThisMonth: newSubsThisMonth,
        churnRatePercent,
        lastSyncedAt: ts(),
      },
      updatedAt: ts(),
    },
    { merge: true }
  );

  await db.collection("businesses").doc(uid).set(
    {
      lastStripeSyncProjectId: resolvedProjectId,
      updatedAt: ts(),
    },
    { merge: true }
  );

  try {
    await syncBuyersToVisitors(
      uid,
      resolvedProjectId,
      stripe,
      allActiveSubs,
      stripePayments
    );
  } catch (err) {
    console.warn(
      `[runSync] syncBuyersToVisitors failed for uid=${uid}, projectId=${resolvedProjectId}:`,
      err.message
    );
  }

  console.log(
    `[syncStripe] uid=${uid} projectId=${resolvedProjectId} mrr=${mrr} revenue=${totalRevenueLast12Months} customers=${totalActiveCustomers}`
  );

  return payload;
}

// ─── HTTP trigger ─────────────────────────────────────────────────────────────

const syncStripeHttp = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    secrets: [BANTICO_ENCRYPTION_KEY],
    timeoutSeconds: 120,
  },
  async (req, res) => {
    if (handleOptions(req, res)) return;
    applyCors(req, res);

    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed." });
      }

      const header = req.headers.authorization || "";

      if (!header.startsWith("Bearer ")) {
        return res.status(401).json({ error: "Missing Authorization token." });
      }

      let decoded;

      try {
        decoded = await auth.verifyIdToken(header.slice(7).trim());
      } catch {
        return res.status(401).json({ error: "Unauthorized." });
      }

      const body = parseRequestBody(req);
      const requestedProjectId = getRequestedProjectId(req, body);

      const metrics = await runSync(
        decoded.uid,
        BANTICO_ENCRYPTION_KEY.value(),
        requestedProjectId
      );

      return res.status(200).json({
        ok: true,
        projectId: metrics.projectId,
        metrics,
      });
    } catch (err) {
      console.error("syncStripeHttp error:", err);

      return res.status(500).json({
        error: err.message || "Sync failed.",
      });
    }
  }
);

// ─── Scheduled sync ───────────────────────────────────────────────────────────

const syncStripeScheduled = onSchedule(
  {
    schedule: "every 6 hours",
    region: "europe-west3",
    secrets: [BANTICO_ENCRYPTION_KEY],
    timeoutSeconds: 540,
  },
  async () => {
    const snap = await db
      .collectionGroup("integrations")
      .where("provider", "==", "stripe")
      .where("status", "==", "connected")
      .get();

    if (snap.empty) {
      console.log("[syncStripeScheduled] No connected Stripe accounts.");
      return;
    }

    const results = await Promise.allSettled(
      snap.docs.map(async (integrationDoc) => {
        const { uid, projectId, isProjectIntegration } =
          getContextFromIntegrationRef(integrationDoc.ref);

        if (!isProjectIntegration || !uid || !projectId) {
          console.warn("[syncStripeScheduled] skipped non-project integration", {
            path: integrationDoc.ref.path,
          });

          return;
        }

        try {
          await runSync(uid, BANTICO_ENCRYPTION_KEY.value(), projectId);
        } catch (err) {
          console.error(
            `[syncStripeScheduled] uid=${uid} projectId=${projectId} failed:`,
            err.message
          );
        }
      })
    );

    const succeeded = results.filter((r) => r.status === "fulfilled").length;

    console.log(
      `[syncStripeScheduled] done — ${succeeded}/${results.length} succeeded`
    );
  }
);

module.exports = {
  runSync,
  syncStripeHttp,
  syncStripeScheduled,
  BANTICO_ENCRYPTION_KEY,
};