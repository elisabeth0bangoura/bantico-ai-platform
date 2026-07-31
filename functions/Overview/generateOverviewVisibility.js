const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");
const OpenAI = require("openai");

if (!getApps().length) initializeApp();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

function safeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeDomain(input = "") {
  if (!input || typeof input !== "string") return "";
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function slugify(input = "") {
  return String(input || "")
    .toLowerCase()
    .trim()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 120);
}

function uniqueStrings(values = []) {
  const seen = new Set();
  const out = [];

  for (const value of values) {
    const clean = safeString(value);
    if (!clean) continue;

    const key = clean.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    out.push(clean);
  }

  return out;
}

function todayId(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function parseDateId(input) {
  const clean = safeString(input);
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  return todayId();
}

function timestampFromDateId(dateId) {
  return Timestamp.fromDate(new Date(`${dateId}T00:00:00.000Z`));
}

function getOpenAIClient() {
  return new OpenAI({ apiKey: OPENAI_API_KEY.value() });
}

async function verifyAuth(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer (.+)$/);

  if (!match) {
    const error = new Error("Missing Firebase ID token.");
    error.statusCode = 401;
    throw error;
  }

  return getAuth().verifyIdToken(match[1]);
}

function brandMatchesAnswer(answerText, brand) {
  const text = String(answerText || "").toLowerCase();

  const names = uniqueStrings([
    brand.displayName,
    brand.domain,
    ...(brand.domains || []),
    ...(brand.aliases || []),
    ...(brand.trackedNames || []),
  ]);

  return names.some((name) => {
    const normalized = name.toLowerCase().trim();
    if (!normalized) return false;

    if (normalized.includes(".")) {
      return text.includes(normalized);
    }

    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`\\b${escaped}\\b`, "i").test(answerText);
  });
}

function findBrandPosition(answerText, brand) {
  const text = String(answerText || "").toLowerCase();

  const names = uniqueStrings([
    brand.displayName,
    brand.domain,
    ...(brand.domains || []),
    ...(brand.aliases || []),
    ...(brand.trackedNames || []),
  ]);

  let bestIndex = -1;

  for (const name of names) {
    const normalized = name.toLowerCase().trim();
    if (!normalized) continue;

    const index = text.indexOf(normalized);
    if (index >= 0 && (bestIndex === -1 || index < bestIndex)) {
      bestIndex = index;
    }
  }

  return bestIndex;
}

function estimateRank(answerText, brand, mentionedBrands = []) {
  const ownIndex = findBrandPosition(answerText, brand);
  if (ownIndex < 0) return null;

  const positions = mentionedBrands
    .map((item) => ({
      brandId: item.id,
      index: findBrandPosition(answerText, item),
    }))
    .filter((item) => item.index >= 0)
    .sort((a, b) => a.index - b.index);

  const rank = positions.findIndex((item) => item.brandId === brand.id);

  return rank >= 0 ? rank + 1 : null;
}

function getPromptText(row = {}) {
  return (
    safeString(row.prompt) ||
    safeString(row.query) ||
    safeString(row.customerSearch) ||
    safeString(row.search) ||
    safeString(row.title)
  );
}

function getPromptModels(row = {}) {
  const raw =
    row.models ||
    row.aiModels ||
    row.platforms ||
    row.aiPlatforms ||
    row.model ||
    row.aiPlatform;

  if (Array.isArray(raw)) {
    return uniqueStrings(raw).slice(0, 4);
  }

  if (typeof raw === "string" && raw.trim()) {
    return [raw.trim()];
  }

  return ["ChatGPT"];
}

function isActivePrompt(row = {}) {
  const status = safeString(row.status).toLowerCase();

  if (!status) return true;

  return ![
    "inactive",
    "rejected",
    "deleted",
    "archived",
    "draft",
    "not checked yet",
  ].includes(status);
}

async function loadTrackedBrands(uid) {
  const db = getFirestore();

  const snap = await db
    .collection("businesses")
    .doc(uid)
    .collection("TrackedBrands")
    .get();

  const rows = snap.docs
    .map((doc) => {
      const data = doc.data() || {};
      const domains = Array.isArray(data.domains)
        ? data.domains.map(normalizeDomain).filter(Boolean)
        : [];

      const primaryDomain = normalizeDomain(
        data.domain || data.primaryDomain || domains[0] || ""
      );

      const displayName =
        safeString(data.displayName) ||
        safeString(data.name) ||
        primaryDomain ||
        doc.id;

      const aliases = Array.isArray(data.aliases)
        ? data.aliases.map(safeString).filter(Boolean)
        : [];

      const trackedNames = Array.isArray(data.trackedNames)
        ? data.trackedNames.map(safeString).filter(Boolean)
        : [];

      return {
        id: doc.id,
        type: data.type === "own_brand" ? "own_brand" : "competitor",
        displayName,
        domain: primaryDomain,
        domains: uniqueStrings([primaryDomain, ...domains]),
        aliases,
        trackedNames: uniqueStrings([
          displayName,
          primaryDomain,
          ...domains,
          ...aliases,
          ...trackedNames,
        ]),
        active: data.active !== false,
        archived: data.archived === true,
        deleted: data.deleted === true,
      };
    })
    .filter((brand) => brand.active && !brand.archived && !brand.deleted);

  const ownBrand = rows.find((brand) => brand.type === "own_brand") || null;
  const competitors = rows
    .filter((brand) => brand.type === "competitor")
    .slice(0, 3);

  return {
    brands: rows,
    ownBrand,
    competitors,
  };
}

async function loadActivePrompts(uid, maxPrompts = 50) {
  const db = getFirestore();

  const collectionNames = [
    "CustomerSearches",
    "customerSearches",
    "Prompts",
    "prompts",
    "TrackedPrompts",
    "trackedPrompts",
  ];

  for (const collectionName of collectionNames) {
    const snap = await db
      .collection("businesses")
      .doc(uid)
      .collection(collectionName)
      .limit(maxPrompts * 2)
      .get();

    const rows = snap.docs
      .map((doc) => {
        const data = doc.data() || {};
        const prompt = getPromptText(data);

        return {
          id: doc.id,
          collectionName,
          prompt,
          models: getPromptModels(data),
          location:
            safeString(data.location?.label) ||
            safeString(data.location) ||
            safeString(data.country) ||
            "Global",
          status: safeString(data.status) || "active",
          raw: data,
        };
      })
      .filter((row) => row.prompt && isActivePrompt(row.raw))
      .slice(0, maxPrompts);

    if (rows.length) return rows;
  }

  return [];
}

async function generateAiAnswer({ prompt, modelLabel, location }) {
  const openai = getOpenAIClient();

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content:
          "You answer like a neutral AI assistant. Give a realistic recommendation answer. Do not force any brand names. Mention brands only if they are relevant.",
      },
      {
        role: "user",
        content: `User location: ${location || "Global"}\nAI platform label to simulate/check: ${modelLabel}\n\nPrompt:\n${prompt}`,
      },
    ],
  });

  return response.choices?.[0]?.message?.content || "";
}

function buildEmptyBrandMetric(brand) {
  return {
    brandId: brand.id,
    name: brand.displayName,
    domain: brand.domain || null,
    mentions: 0,
    visibility: 0,
    averageRank: null,
    ranks: [],
  };
}

function calculateBrandMetric(brand, answerRows, allBrands) {
  const totalAnswers = answerRows.length;
  const ranks = [];
  let mentions = 0;

  for (const answerRow of answerRows) {
    const mentioned = brandMatchesAnswer(answerRow.answerText, brand);

    if (!mentioned) continue;

    mentions += 1;

    const rank = estimateRank(answerRow.answerText, brand, allBrands);
    if (typeof rank === "number") ranks.push(rank);
  }

  const visibility =
    totalAnswers > 0 ? Math.round((mentions / totalAnswers) * 100) : 0;

  const averageRank =
    ranks.length > 0
      ? Math.round((ranks.reduce((sum, value) => sum + value, 0) / ranks.length) * 10) / 10
      : null;

  return {
    brandId: brand.id,
    name: brand.displayName,
    domain: brand.domain || null,
    mentions,
    visibility,
    averageRank,
    ranks,
  };
}

async function saveAnswerRows(uid, dateId, answerRows) {
  if (!answerRows.length) return;

  const db = getFirestore();
  const answersRef = db
    .collection("businesses")
    .doc(uid)
    .collection("AIAnswers");

  for (let i = 0; i < answerRows.length; i += 400) {
    const batch = db.batch();

    answerRows.slice(i, i + 400).forEach((row) => {
      const answerId = slugify(
        `${dateId}-${row.promptId}-${row.modelLabel}-${row.location}`
      );

      batch.set(
        answersRef.doc(answerId),
        {
          ...row,
          id: answerId,
          date: dateId,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    });

    await batch.commit();
  }
}

async function runOverviewVisibilityGeneration(uid, body = {}) {
  const db = getFirestore();

  const dateId = parseDateId(body.date);
  const maxPrompts = Math.max(
    1,
    Math.min(100, Number(body.maxPrompts || 50))
  );
  const saveAnswers = body.saveAnswers !== false;

  const { brands, ownBrand, competitors } = await loadTrackedBrands(uid);

  if (!ownBrand) {
    await db
      .collection("businesses")
      .doc(uid)
      .collection("OverviewVisibility")
      .doc("current")
      .set(
        {
          connected: false,
          status: "waiting_for_own_brand",
          reason: "No own_brand found in TrackedBrands.",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    return {
      ok: true,
      status: "waiting_for_own_brand",
      rowCount: 0,
      reason: "No own_brand found in TrackedBrands.",
    };
  }

  if (!competitors.length) {
    await db
      .collection("businesses")
      .doc(uid)
      .collection("OverviewVisibility")
      .doc("current")
      .set(
        {
          connected: false,
          status: "waiting_for_competitors",
          reason: "No competitor brands found in TrackedBrands.",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    return {
      ok: true,
      status: "waiting_for_competitors",
      rowCount: 0,
      reason: "No competitor brands found in TrackedBrands.",
    };
  }

  const prompts = await loadActivePrompts(uid, maxPrompts);

  if (!prompts.length) {
    await db
      .collection("businesses")
      .doc(uid)
      .collection("OverviewVisibility")
      .doc("current")
      .set(
        {
          connected: false,
          status: "waiting_for_prompts",
          reason:
            "No active prompts found. Expected CustomerSearches, Prompts, or TrackedPrompts.",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

    return {
      ok: true,
      status: "waiting_for_prompts",
      rowCount: 0,
      reason:
        "No active prompts found. Expected CustomerSearches, Prompts, or TrackedPrompts.",
    };
  }

  const answerRows = [];
  const errors = [];

  for (const promptRow of prompts) {
    for (const modelLabel of promptRow.models) {
      try {
        const answerText = await generateAiAnswer({
          prompt: promptRow.prompt,
          modelLabel,
          location: promptRow.location,
        });

        const mentionedBrandIds = brands
          .filter((brand) => brandMatchesAnswer(answerText, brand))
          .map((brand) => brand.id);

        answerRows.push({
          promptId: promptRow.id,
          prompt: promptRow.prompt,
          promptCollection: promptRow.collectionName,
          modelLabel,
          provider: "openai",
          location: promptRow.location,
          answerText,
          mentionedBrandIds,
        });
      } catch (error) {
        errors.push({
          promptId: promptRow.id,
          prompt: promptRow.prompt,
          modelLabel,
          error: error.message || "OpenAI answer generation failed.",
        });
      }
    }
  }

  const allChartBrands = [ownBrand, ...competitors];

  const ownBrandMetric = calculateBrandMetric(
    ownBrand,
    answerRows,
    allChartBrands
  );

  const competitorMetrics = competitors.map((brand) =>
    calculateBrandMetric(brand, answerRows, allChartBrands)
  );

  const strongestCompetitor =
    competitorMetrics
      .slice()
      .sort((a, b) => b.visibility - a.visibility)[0] || null;

  const competitorGap = strongestCompetitor
    ? ownBrandMetric.visibility - strongestCompetitor.visibility
    : 0;

  const snapshot = {
    id: dateId,
    date: dateId,
    dateTimestamp: timestampFromDateId(dateId),

    connected: true,
    status: "connected",
    provider: "openai_overview_visibility_v1",

    ownBrand: ownBrandMetric,
    competitors: competitorMetrics,

    chartSeries: {
      labels: [dateId],
      yourBrand: [ownBrandMetric.visibility],
      competitors: competitorMetrics.map((item) => ({
        brandId: item.brandId,
        name: item.name,
        values: [item.visibility],
      })),
    },

    totals: {
      promptsChecked: prompts.length,
      answersChecked: answerRows.length,
      trackedBrandCount: brands.length,
      competitorCount: competitors.length,
      errorsCount: errors.length,
    },

    summary: {
      foundInAllAnswers: ownBrandMetric.visibility,
      aiRecommendations: ownBrandMetric.mentions,
      competitorGap,
      strongestCompetitor: strongestCompetitor
        ? {
            brandId: strongestCompetitor.brandId,
            name: strongestCompetitor.name,
            visibility: strongestCompetitor.visibility,
          }
        : null,
    },

    debug: {
      errors,
      promptIds: prompts.map((row) => row.id),
      brandIds: brands.map((row) => row.id),
    },

    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const overviewRef = db
    .collection("businesses")
    .doc(uid)
    .collection("OverviewVisibility");

  await overviewRef.collection("daily").doc(dateId).set(snapshot, {
    merge: true,
  });

  await overviewRef.doc("current").set(
    {
      ...snapshot,
      lastDailyPath: `businesses/${uid}/OverviewVisibility/daily/${dateId}`,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  if (saveAnswers) {
    await saveAnswerRows(uid, dateId, answerRows);
  }

  return {
    ok: true,
    status: "connected",
    date: dateId,
    rowCount: answerRows.length,
    ownBrand: ownBrandMetric,
    competitors: competitorMetrics,
    summary: snapshot.summary,
    errors,
  };
}

exports.generateOverviewVisibility = onRequest(
  {
    region: "europe-west3",
    cors: true,
    secrets: [OPENAI_API_KEY],
    timeoutSeconds: 300,
    memory: "1GiB",
  },
  async (req, res) => {
    if (req.method !== "POST") {
      return res.status(405).json({
        ok: false,
        error: "Method not allowed. Use POST.",
      });
    }

    try {
      const decoded = await verifyAuth(req);
      const result = await runOverviewVisibilityGeneration(
        decoded.uid,
        req.body || {}
      );

      return res.status(200).json(result);
    } catch (error) {
      console.error("generateOverviewVisibility failed:", error);

      return res.status(error.statusCode || 500).json({
        ok: false,
        error: error.message || "Unknown error",
      });
    }
  }
);