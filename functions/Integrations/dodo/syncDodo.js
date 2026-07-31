const { onRequest } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const crypto = require("crypto");

const {
  auth,
  db,
  applyCors,
  handleOptions,
  ts,
} = require("../../Onboarding/shared");

const BANTICO_ENCRYPTION_KEY = defineSecret("BANTICO_ENCRYPTION_KEY");

const PROVIDER = "dodo";
const REGION = "europe-west3";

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

function removeUndefined(input) {
  const output = {};

  for (const [key, value] of Object.entries(input)) {
    output[key] = value === undefined ? null : value;
  }

  return output;
}

function toDate(value) {
  if (!value) return null;
  if (value instanceof Date) return value;

  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.toMillis === "function") return new Date(value.toMillis());
  if (typeof value.seconds === "number") return new Date(value.seconds * 1000);

  return null;
}

function normalizeCountry(value) {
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

function getAmountFromMinorUnits(value) {
  const amount = Number(value || 0);

  if (!Number.isFinite(amount) || amount <= 0) return 0;

  return Math.round((amount / 100) * 100) / 100;
}

function toMonthlyAmountFromMinorUnits(amountMinor, interval, intervalCount = 1) {
  const base = getAmountFromMinorUnits(amountMinor);
  const count = Number(intervalCount || 1) || 1;
  const cleanInterval = safeString(interval).toLowerCase();

  switch (cleanInterval) {
    case "year":
    case "yearly":
    case "annually":
      return base / (12 * count);
    case "week":
    case "weekly":
      return (base * 52) / (12 * count);
    case "day":
    case "daily":
      return (base * 365) / (12 * count);
    case "month":
    case "monthly":
    default:
      return base / count;
  }
}

function getMetadataValue(...metadataObjects) {
  const keys = [
    "visitorId",
    "bntVisitorId",
    "fingerprint",
    "sessionId",
    "bntSessionId",
    "campaignId",
    "bntCampaignId",
    "linkId",
    "bntLinkId",
    "source",
    "utm_source",
    "medium",
    "utm_medium",
    "content",
    "utm_content",
    "leadId",
    "bntLeadId",
  ];

  const result = {};

  for (const metadata of metadataObjects) {
    if (!metadata || typeof metadata !== "object") continue;

    for (const key of keys) {
      const value = safeString(metadata[key]);

      if (value && !result[key]) {
        result[key] = value;
      }
    }
  }

  return result;
}

function getProjectRef(uid, projectId) {
  return db
    .collection("businesses")
    .doc(uid)
    .collection("Projects")
    .doc(projectId);
}

async function findConnectedProviderProjectId(uid) {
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
      .doc(PROVIDER)
      .get();

    if (!integrationSnap.exists) continue;

    const integration = integrationSnap.data() || {};

    if (
      integration.provider === PROVIDER &&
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

  const connectedProjectId = await findConnectedProviderProjectId(uid);

  if (!connectedProjectId) {
    throw new Error("No connected Dodo project found");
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
    parts[integrationsIndex + 1] === PROVIDER;

  return {
    uid,
    projectId,
    isProjectIntegration,
  };
}

function getDodoBaseUrl(integration) {
  const customBase =
    safeString(integration.apiBaseUrl) ||
    safeString(integration.baseUrl) ||
    safeString(integration.endpoint);

  if (customBase) return customBase.replace(/\/$/, "");

  return integration.livemode === false
    ? "https://test.dodopayments.com"
    : "https://live.dodopayments.com";
}

async function fetchDodoJson(baseUrl, apiKey, path, params = {}) {
  const url = new URL(`${baseUrl.replace(/\/$/, "")}/${path.replace(/^\//, "")}`);

  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(key, String(value));
  }

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Dodo API ${path} failed: ${response.status} ${text || response.statusText}`
    );
  }

  return response.json();
}

async function paginateDodo(baseUrl, apiKey, path, params = {}) {
  const allItems = [];
  let pageNumber = 0;

  while (pageNumber < 500) {
    const data = await fetchDodoJson(baseUrl, apiKey, path, {
      ...params,
      page_size: 100,
      page_number: pageNumber,
    });

    const items = Array.isArray(data?.items)
      ? data.items
      : Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data)
          ? data
          : [];

    allItems.push(...items);

    if (items.length < 100) break;

    pageNumber++;
  }

  return allItems;
}

function getDodoPaymentId(payment) {
  return (
    safeString(payment.payment_id) ||
    safeString(payment.id) ||
    safeString(payment.invoice_id)
  );
}

function getDodoCustomerIdFromPayment(payment) {
  return (
    safeString(payment.customer?.customer_id) ||
    safeString(payment.customer_id) ||
    safeString(payment.customerId)
  );
}

function getDodoCustomerEmailFromPayment(payment) {
  return normalizeEmail(
    payment.customer?.email ||
      payment.customer_email ||
      payment.email ||
      payment.customerEmail
  );
}

function getDodoPaymentAmount(payment) {
  return getAmountFromMinorUnits(
    payment.total_amount ??
      payment.amount ??
      payment.amount_paid ??
      payment.net_amount ??
      0
  );
}

function getDodoPaymentDate(payment) {
  return (
    toDate(payment.created_at) ||
    toDate(payment.paid_at) ||
    toDate(payment.createdAt) ||
    new Date()
  );
}

function getDodoPaymentStatus(payment) {
  return safeString(payment.status).toLowerCase();
}

function isPaidDodoPayment(payment) {
  const status = getDodoPaymentStatus(payment);

  return (
    status === "succeeded" ||
    status === "paid" ||
    status === "completed" ||
    status === "successful"
  );
}

function getDodoCountryFromPayment(payment) {
  return normalizeCountry(
    payment.billing?.country ||
      payment.billing_country ||
      payment.customer?.billing?.country ||
      payment.customer?.country ||
      payment.customer?.metadata?.countryCode ||
      payment.customer?.metadata?.country ||
      payment.metadata?.countryCode ||
      payment.metadata?.country ||
      ""
  );
}

function getSubscriptionCustomerId(subscription) {
  return (
    safeString(subscription.customer?.customer_id) ||
    safeString(subscription.customer_id) ||
    safeString(subscription.customerId)
  );
}

function getSubscriptionCustomerEmail(subscription) {
  return normalizeEmail(
    subscription.customer?.email ||
      subscription.customer_email ||
      subscription.email ||
      subscription.customerEmail
  );
}

function getSubscriptionStatus(subscription) {
  return safeString(subscription.status).toLowerCase();
}

function isActiveSubscription(subscription) {
  const status = getSubscriptionStatus(subscription);

  return (
    status === "active" ||
    status === "trialing" ||
    status === "trial" ||
    status === "on_trial"
  );
}

function getSubscriptionMonthlyRevenue(subscription) {
  return toMonthlyAmountFromMinorUnits(
    subscription.recurring_pre_tax_amount ??
      subscription.recurring_amount ??
      subscription.amount ??
      subscription.price ??
      subscription.unit_amount ??
      0,
    subscription.payment_frequency_interval ||
      subscription.subscription_period_interval ||
      "month",
    subscription.payment_frequency_count ||
      subscription.subscription_period_count ||
      1
  );
}

function getSubscriptionCountry(subscription) {
  return normalizeCountry(
    subscription.billing?.country ||
      subscription.customer?.metadata?.countryCode ||
      subscription.customer?.metadata?.country ||
      subscription.metadata?.countryCode ||
      subscription.metadata?.country ||
      ""
  );
}

async function upsertDodoPayments(uid, projectId, paymentsInput) {
  const projectRef = getProjectRef(uid, projectId);
  const paymentsRef = projectRef.collection("payments");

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

  for (const payment of paymentsInput) {
    if (!isPaidDodoPayment(payment)) continue;

    const rawPaymentId = getDodoPaymentId(payment);
    if (!rawPaymentId) continue;

    const amount = getDodoPaymentAmount(payment);
    if (!amount || amount <= 0) continue;

    const paidAt = getDodoPaymentDate(payment);
    const { country, countryCode } = getDodoCountryFromPayment(payment);

    const customerId = getDodoCustomerIdFromPayment(payment);
    const customerEmail = getDodoCustomerEmailFromPayment(payment);

    const metadata = getMetadataValue(payment.metadata, payment.customer?.metadata);

    const paymentId = `dodo_payment_${rawPaymentId}`;

    const normalizedPayment = removeUndefined({
      id: paymentId,
      ownerUid: uid,
      projectId,

      provider: "dodo",
      source: "dodo",
      eventType: "payment_completed",
      status: "paid",

      paymentId: rawPaymentId,
      dodoPaymentId: rawPaymentId,
      invoiceId: safeString(payment.invoice_id) || null,
      dodoInvoiceId: safeString(payment.invoice_id) || null,
      subscriptionId: safeString(payment.subscription_id) || null,
      dodoSubscriptionId: safeString(payment.subscription_id) || null,

      customerId: customerId || null,
      dodoCustomerId: customerId || null,
      customerEmail: customerEmail || null,
      email: customerEmail || null,

      amount,
      amountCents: Number(
        payment.total_amount ??
          payment.amount ??
          payment.amount_paid ??
          payment.net_amount ??
          0
      ),
      revenue: amount,
      cashRevenue: amount,
      currency: safeString(payment.currency).toUpperCase() || "EUR",

      country: country || null,
      countryCode: countryCode || null,

      visitorId: metadata.visitorId || metadata.bntVisitorId || null,
      fingerprint: metadata.fingerprint || null,
      sessionId: metadata.sessionId || metadata.bntSessionId || null,
      campaignId: metadata.campaignId || metadata.bntCampaignId || null,
      linkId: metadata.linkId || metadata.bntLinkId || null,
      sourceRef: metadata.source || metadata.utm_source || null,
      medium: metadata.medium || metadata.utm_medium || null,
      content: metadata.content || metadata.utm_content || null,
      leadId: metadata.leadId || metadata.bntLeadId || null,

      dodoCreatedAt: paidAt,
      paidAt,
      createdAt: paidAt,
      updatedAt: ts(),
    });

    normalizedPayments.push(normalizedPayment);

    batch.set(paymentsRef.doc(paymentId), normalizedPayment, { merge: true });
    batchCount++;

    await commitBatch(false);
  }

  await commitBatch(true);

  console.log(
    `[upsertDodoPayments] wrote ${normalizedPayments.length} payment(s) for uid=${uid}, projectId=${projectId}`
  );

  return normalizedPayments;
}

async function syncBuyersToVisitors(uid, projectId, activeSubscriptions, payments) {
  const projectRef = getProjectRef(uid, projectId);

  if (!activeSubscriptions.length && !payments.length) return;

  const subscriptionCustomerMap = new Map();
  const subscriptionEmailMap = new Map();

  for (const subscription of activeSubscriptions) {
    const customerId = getSubscriptionCustomerId(subscription);
    const email = getSubscriptionCustomerEmail(subscription);
    const monthlyRevenue = getSubscriptionMonthlyRevenue(subscription);
    const { country, countryCode } = getSubscriptionCountry(subscription);

    const payload = {
      customerId,
      email,
      mrrRevenue: Math.round(monthlyRevenue * 100) / 100,
      country,
      countryCode,
    };

    if (customerId) subscriptionCustomerMap.set(customerId, payload);
    if (email) subscriptionEmailMap.set(email, payload);
  }

  const paymentCustomerMap = new Map();
  const paymentEmailMap = new Map();
  const paymentVisitorMap = new Map();
  const paymentSessionMap = new Map();
  const paymentFingerprintMap = new Map();

  for (const payment of payments) {
    const payload = {
      customerId: safeString(payment.customerId || payment.dodoCustomerId),
      email: normalizeEmail(payment.customerEmail || payment.email),
      cashRevenue: Number(payment.amount || payment.cashRevenue || payment.revenue || 0),
      country: payment.country || "",
      countryCode: payment.countryCode || "",
      visitorId: safeString(payment.visitorId),
      sessionId: safeString(payment.sessionId),
      fingerprint: safeString(payment.fingerprint),
      dodoPaymentId: safeString(payment.dodoPaymentId || payment.paymentId),
      dodoSubscriptionId: safeString(payment.dodoSubscriptionId || payment.subscriptionId),
    };

    if (payload.customerId) paymentCustomerMap.set(payload.customerId, payload);
    if (payload.email) paymentEmailMap.set(payload.email, payload);
    if (payload.visitorId) paymentVisitorMap.set(payload.visitorId, payload);
    if (payload.sessionId) paymentSessionMap.set(payload.sessionId, payload);
    if (payload.fingerprint) paymentFingerprintMap.set(payload.fingerprint, payload);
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

    const customerId = safeString(data.dodoCustomerId || data.customerId);
    const email = normalizeEmail(data.email);
    const visitorId = safeString(data.visitorId || visitorDoc.id);
    const sessionId = safeString(data.sessionId);
    const fingerprint = safeString(data.fingerprint);

    const subscriptionMatch =
      (customerId && subscriptionCustomerMap.get(customerId)) ||
      (email && subscriptionEmailMap.get(email)) ||
      null;

    const paymentMatch =
      (customerId && paymentCustomerMap.get(customerId)) ||
      (email && paymentEmailMap.get(email)) ||
      (visitorId && paymentVisitorMap.get(visitorId)) ||
      (sessionId && paymentSessionMap.get(sessionId)) ||
      (fingerprint && paymentFingerprintMap.get(fingerprint)) ||
      null;

    if (!subscriptionMatch && !paymentMatch) continue;

    const mrrRevenue =
      typeof subscriptionMatch?.mrrRevenue === "number"
        ? subscriptionMatch.mrrRevenue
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

    const finalCustomerId =
      subscriptionMatch?.customerId ||
      paymentMatch?.customerId ||
      customerId ||
      null;

    const updatePayload = removeUndefined({
      isBuyer: true,
      paymentProvider: "dodo",
      revenue,
      mrrRevenue,
      cashRevenue,
      dodoCustomerId: finalCustomerId,
      customerId: finalCustomerId,
      dodoPaymentId: paymentMatch?.dodoPaymentId || null,
      dodoSubscriptionId:
        subscriptionMatch?.subscriptionId || paymentMatch?.dodoSubscriptionId || null,
      country: data.country || paymentMatch?.country || subscriptionMatch?.country || null,
      countryCode:
        data.countryCode ||
        paymentMatch?.countryCode ||
        subscriptionMatch?.countryCode ||
        null,
      updatedAt: ts(),
    });

    batch.set(visitorDoc.ref, updatePayload, { merge: true });
    batchCount++;
    updateCount++;

    await commitBatch(false);
  }

  await commitBatch(true);

  console.log(
    `[syncDodoBuyersToVisitors] updated ${updateCount} visitor(s) for uid=${uid}, projectId=${projectId}`
  );
}

function buildRevenueStats(now, payments) {
  const revenueByMonth = {};
  const countryStats = {};

  for (const payment of payments) {
    const amount = Number(payment.amount || payment.revenue || 0);
    if (!amount || amount <= 0) continue;

    const d = toDate(payment.paidAt) || toDate(payment.createdAt) || now;

    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
      2,
      "0"
    )}`;

    revenueByMonth[key] = (revenueByMonth[key] || 0) + amount;

    const countryKey = payment.countryCode || payment.country;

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
      countryStats[countryKey].revenue += amount;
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
      payments.reduce((sum, payment) => sum + Number(payment.amount || 0), 0) * 100
    ) / 100;

  return {
    revenueHistory,
    topCountries,
    totalRevenueLast12Months,
  };
}

async function runSync(uid, encryptionKeyValue, projectId = "") {
  const resolvedProjectId = await resolveProjectId(uid, projectId);
  const projectRef = getProjectRef(uid, resolvedProjectId);

  const integrationRef = projectRef.collection("integrations").doc(PROVIDER);
  const integrationSnap = await integrationRef.get();

  if (!integrationSnap.exists) {
    throw new Error("Dodo not connected");
  }

  const integration = integrationSnap.data() || {};

  if (integration.status !== "connected") {
    throw new Error("Dodo not connected");
  }

  const encryptedKey =
    integration.keyCiphertext ||
    integration.apiKeyCiphertext ||
    integration.tokenCiphertext ||
    "";

  if (!encryptedKey) {
    throw new Error("Missing encrypted Dodo API key");
  }

  const apiKey = decryptText(encryptedKey, encryptionKeyValue);
  const baseUrl = getDodoBaseUrl(integration);

  const now = new Date();
  const twelveMonthsAgo = new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000);

  const [rawPayments, rawSubscriptions] = await Promise.all([
    paginateDodo(baseUrl, apiKey, "/payments", {
      created_at_gte: twelveMonthsAgo.toISOString(),
    }),
    paginateDodo(baseUrl, apiKey, "/subscriptions", {}),
  ]);

  const dodoPayments = await upsertDodoPayments(
    uid,
    resolvedProjectId,
    rawPayments
  );

  const activeSubscriptions = rawSubscriptions.filter(isActiveSubscription);

  let mrr = 0;
  const activeCustomerIds = new Set();

  for (const subscription of activeSubscriptions) {
    const customerId = getSubscriptionCustomerId(subscription);
    if (customerId) activeCustomerIds.add(customerId);

    mrr += getSubscriptionMonthlyRevenue(subscription);
  }

  mrr = Math.round(mrr * 100) / 100;

  const { revenueHistory, topCountries, totalRevenueLast12Months } =
    buildRevenueStats(now, dodoPayments);

  const metricsRef = projectRef.collection("metrics").doc(PROVIDER);

  const payload = removeUndefined({
    ownerUid: uid,
    projectId: resolvedProjectId,
    provider: PROVIDER,

    mrr,
    totalRevenueLast12Months,
    totalActiveCustomers: activeCustomerIds.size,
    totalActiveSubscriptions: activeSubscriptions.length,
    revenueHistory,
    topCountries,

    livemode: integration.livemode === true,
    lastSyncedAt: ts(),
    syncStatus: "success",
  });

  await metricsRef.set(payload, { merge: true });

  await projectRef.set(
    {
      dodoMetrics: {
        mrr,
        totalRevenueLast12Months,
        totalActiveCustomers: activeCustomerIds.size,
        totalActiveSubscriptions: activeSubscriptions.length,
        lastSyncedAt: ts(),
      },
      updatedAt: ts(),
    },
    { merge: true }
  );

  await db.collection("businesses").doc(uid).set(
    {
      lastDodoSyncProjectId: resolvedProjectId,
      updatedAt: ts(),
    },
    { merge: true }
  );

  await syncBuyersToVisitors(
    uid,
    resolvedProjectId,
    activeSubscriptions,
    dodoPayments
  );

  console.log(
    `[syncDodo] uid=${uid} projectId=${resolvedProjectId} mrr=${mrr} revenue=${totalRevenueLast12Months}`
  );

  return payload;
}

const syncDodoHttp = onRequest(
  {
    region: REGION,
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
        provider: PROVIDER,
        projectId: metrics.projectId,
        metrics,
      });
    } catch (err) {
      console.error("syncDodoHttp error:", err);

      return res.status(500).json({
        error: err.message || "Dodo sync failed.",
      });
    }
  }
);

const syncDodoScheduled = onSchedule(
  {
    schedule: "every 6 hours",
    region: REGION,
    secrets: [BANTICO_ENCRYPTION_KEY],
    timeoutSeconds: 540,
  },
  async () => {
    const snap = await db
      .collectionGroup("integrations")
      .where("provider", "==", PROVIDER)
      .where("status", "==", "connected")
      .get();

    if (snap.empty) {
      console.log("[syncDodoScheduled] No connected Dodo accounts.");
      return;
    }

    const results = await Promise.allSettled(
      snap.docs.map(async (integrationDoc) => {
        const { uid, projectId, isProjectIntegration } =
          getContextFromIntegrationRef(integrationDoc.ref);

        if (!isProjectIntegration || !uid || !projectId) {
          console.warn("[syncDodoScheduled] skipped non-project integration", {
            path: integrationDoc.ref.path,
          });

          return;
        }

        try {
          await runSync(uid, BANTICO_ENCRYPTION_KEY.value(), projectId);
        } catch (err) {
          console.error(
            `[syncDodoScheduled] uid=${uid} projectId=${projectId} failed:`,
            err.message
          );
        }
      })
    );

    const succeeded = results.filter((r) => r.status === "fulfilled").length;

    console.log(
      `[syncDodoScheduled] done — ${succeeded}/${results.length} succeeded`
    );
  }
);

module.exports = {
  runSync,
  syncDodoHttp,
  syncDodoScheduled,
};