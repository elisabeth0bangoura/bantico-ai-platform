const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const OpenAI = require("openai");

if (!getApps().length) initializeApp();

const SERPER_API_KEY = defineSecret("SERPER_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const ALLOWED_DRAFT_TYPES = new Set([
  "pricing_comparison",
  "comparison_page",
  "blog_post",
  "landing_page",
]);

const VALID_COMPARISON_CELLS = new Set(["✓", "✗"]);

function pickFirstString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function sanitizeComparisonCell(value) {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (VALID_COMPARISON_CELLS.has(v)) return v;
  return null;
}

function normalizeDomain(input = "") {
  if (!input || typeof input !== "string") return "";
  let v = input.trim().toLowerCase();
  v = v.replace(/^https?:\/\//, "").replace(/^www\./, "").split("/")[0];
  return v;
}

function competitorBaseFromDomain(domain = "") {
  return normalizeDomain(domain)
    .replace(/\.(com|io|app|co|ai|net|org|now|dev|xyz|site)$/, "")
    .replace(/[.-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractHostname(url = "") {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return normalizeDomain(url);
  }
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

function titleCase(input = "") {
  return String(input || "")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

function toFiniteNumber(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function safeJsonParse(text, fallback = null) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function buildKeywordRowId(keyword = "", competitorDomain = "") {
  return slugify(`${keyword}--${normalizeDomain(competitorDomain) || "no-competitor"}`);
}

function deriveFitFromScore(score) {
  if (typeof score !== "number") return "Medium";
  if (score >= 85) return "High";
  if (score >= 72) return "Medium";
  return "Low";
}

function uniqueStrings(values = []) {
  const seen = new Set();
  const out = [];

  for (const value of values) {
    const clean = typeof value === "string" ? value.trim() : "";
    if (!clean) continue;

    const key = clean.toLowerCase();
    if (seen.has(key)) continue;

    seen.add(key);
    out.push(clean);
  }

  return out;
}

function estimateWordCount(text = "") {
  return String(text || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function inferIntent(keyword = "") {
  const q = String(keyword || "").toLowerCase();

  if (
    q.includes("alternative") ||
    q.includes("alternatives") ||
    q.includes("vs") ||
    q.includes("compare") ||
    q.includes("comparison") ||
    q.includes("competitor")
  ) {
    return "Compare";
  }

  if (
    q.includes("best") ||
    q.includes("software") ||
    q.includes("tool") ||
    q.includes("platform") ||
    q.includes("app") ||
    q.includes("pricing") ||
    q.includes("cost") ||
    q.includes("worth it")
  ) {
    return "Buying";
  }

  if (
    q.includes("how") ||
    q.includes("why") ||
    q.includes("fix") ||
    q.includes("improve") ||
    q.includes("increase") ||
    q.includes("problem") ||
    q.includes("guide") ||
    q.includes("tips")
  ) {
    return "Problem";
  }

  return "Info";
}

function estimateKd(organic = []) {
  const count = Array.isArray(organic) ? organic.slice(0, 10).length : 0;
  if (count >= 8) return "High";
  if (count >= 4) return "Med";
  return "Low";
}

function computeScore({ position, kd, intent }) {
  let score = 70;

  if (typeof position === "number") {
    if (position <= 3) score += 18;
    else if (position <= 10) score += 10;
    else if (position <= 20) score += 4;
    else score -= 4;
  }

  if (kd === "Low") score += 10;
  if (kd === "High") score -= 8;
  if (intent === "Buying") score += 7;
  if (intent === "Compare") score += 5;

  return Math.max(50, Math.min(98, score));
}

function buildPositionDetails(position) {
  if (typeof position === "number" && position > 0) {
    if (position <= 3) {
      return {
        positionBand: "1_3_strong",
        positionHeadline: "1–3 strong",
        positionExplanation:
          "The competitor already owns a very strong spot, so the new asset has to be clearer and more useful to compete.",
      };
    }

    if (position <= 10) {
      return {
        positionBand: "4_10_winnable",
        positionHeadline: "4–10 winnable",
        positionExplanation:
          "This is still first-page territory, which usually means the keyword is worth attacking with a focused asset.",
      };
    }

    return {
      positionBand: "11_plus_weaker",
      positionHeadline: "11+ weaker",
      positionExplanation:
        "The competitor is visible, but this opening is usually less proven than a first-page keyword.",
    };
  }

  return {
    positionBand: "not_found",
    positionHeadline: "Competitor not found",
    positionExplanation:
      "The competitor was not found in the top results for this query.",
  };
}

function buildSerpExamples(organic = []) {
  if (!Array.isArray(organic) || !organic.length) return [];

  return organic.slice(0, 4).map((item) => {
    const title = typeof item.title === "string" ? item.title.trim() : "";
    const link = typeof item.link === "string" ? item.link.trim() : "";
    const snippet = typeof item.snippet === "string" ? item.snippet.trim() : "";

    return {
      position:
        typeof item.position === "number" && Number.isFinite(item.position)
          ? item.position
          : null,
      title: title || "Untitled result",
      link: link || "",
      snippet: snippet || "",
      domain: extractHostname(link) || "",
    };
  });
}

async function callSerper({ q, gl = "de", hl = "en", num = 10 }) {
  const response = await fetch("https://google.serper.dev/search", {
    method: "POST",
    headers: {
      "X-API-KEY": SERPER_API_KEY.value(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ q, gl, hl, num, autocorrect: true }),
  });

  const text = await response.text();

  if (!response.ok) {
    throw new Error(`Serper failed (${response.status}): ${text}`);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Serper returned invalid JSON.");
  }
}

function findCompetitorPosition(organic = [], competitorDomain = "") {
  if (!competitorDomain) return null;

  for (const item of organic) {
    const host = extractHostname(item.link || "");
    if (host === competitorDomain || host.endsWith(`.${competitorDomain}`)) {
      return item.position ?? null;
    }
  }

  return null;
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

function getOpenAIClient() {
  return new OpenAI({ apiKey: OPENAI_API_KEY.value() });
}

async function clearOldRows(uid) {
  const db = getFirestore();
  const ref = db
    .collection("businesses")
    .doc(uid)
    .collection("integrations")
    .doc("keywordOpportunities")
    .collection("rows");

  const snap = await ref.get();
  if (snap.empty) return;

  for (let i = 0; i < snap.docs.length; i += 400) {
    const batch = db.batch();
    snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
    await batch.commit();
  }
}

function extractBusinessContext({ business = {}, offering = {}, body = {} } = {}) {
  return {
    businessName: pickFirstString(
      offering.name,
      offering.businessName,
      offering.productName,
      body.businessName,
      business.businessName,
      business.name,
      business.productName,
      business.title
    ),
    website: pickFirstString(
      offering.url,
      offering.website,
      body.website,
      business.website,
      business.url,
      business.site
    ),
    description: pickFirstString(
      offering.description,
      body.description,
      business.description,
      business.summary,
      business.about,
      business.shortDescription,
      business.longDescription
    ),
    category: pickFirstString(
      offering.category,
      body.category,
      business.category,
      business.industry,
      business.vertical
    ),
    audience: pickFirstString(
      offering.audience,
      offering.targetAudience,
      body.audience,
      business.audience,
      business.targetAudience,
      business.icp,
      business.idealCustomerProfile
    ),
    productType: pickFirstString(
      offering.type,
      offering.productType,
      body.productType,
      business.productType,
      business.type
    ),
    tagline: pickFirstString(
      offering.tagline,
      offering.slogan,
      body.tagline,
      business.tagline,
      business.slogan
    ),
    imageCount:
      typeof offering.imageCount === "number"
        ? offering.imageCount
        : typeof body.imageCount === "number"
        ? body.imageCount
        : typeof business.imageCount === "number"
        ? business.imageCount
        : 0,
    offeringPath: `/businesses/${pickFirstString(
      offering.userId,
      body.userId,
      business.userId
    ) || "uid"}/ProductOffering/current`,
  };
}

async function loadBusinessContextForUser(uid, body = {}) {
  const db = getFirestore();

  const [businessSnap, offeringSnap] = await Promise.all([
    db.collection("businesses").doc(uid).get(),
    db.collection("businesses").doc(uid).collection("ProductOffering").doc("current").get(),
  ]);

  const business = businessSnap.exists ? businessSnap.data() || {} : {};
  const offering = offeringSnap.exists ? offeringSnap.data() || {} : {};

  return extractBusinessContext({ business, offering, body });
}

function compactObject(obj = {}) {
  return Object.fromEntries(
    Object.entries(obj).filter(([, value]) => {
      if (Array.isArray(value)) return value.length > 0;
      return value !== null && value !== undefined && value !== "";
    })
  );
}

function buildBusinessPromptContext(businessContext = {}) {
  return compactObject({
    businessName: businessContext.businessName,
    productType: businessContext.productType,
    website: businessContext.website,
    description: businessContext.description,
    category: businessContext.category,
    audience: businessContext.audience,
    tagline: businessContext.tagline,
    imageCount: businessContext.imageCount,
    sourceOfTruth: businessContext.offeringPath || "Firestore ProductOffering/current",
  });
}

function domainFromCompetitorDocId(docId = "") {
  const raw = String(docId || "").trim().toLowerCase();
  if (!raw) return "";

  const withoutPrefix = raw.replace(/^competitor-/, "");
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(withoutPrefix)) {
    return normalizeDomain(withoutPrefix);
  }

  const parts = withoutPrefix.split("-").filter(Boolean);
  if (parts.length >= 2) {
    const tld = parts[parts.length - 1];
    if (/^[a-z]{2,}$/.test(tld)) {
      return normalizeDomain(`${parts.slice(0, -1).join("-")}.${tld}`);
    }
  }

  return "";
}

async function loadCompetitorsFromFirestore(uid) {
  const db = getFirestore();

  const snap = await db
    .collection("businesses")
    .doc(uid)
    .collection("Competitors")
    .get();

  if (snap.empty) return [];

  const rows = [];

  for (const d of snap.docs) {
    const data = d.data() || {};

    const domain = normalizeDomain(
      pickFirstString(
        data.domain,
        data.website,
        data.url,
        data.site,
        data.competitorDomain,
        data.hostname,
        extractHostname(data.iconUrl || ""),
        domainFromCompetitorDocId(d.id)
      )
    );

    if (!domain) continue;

    rows.push({
      id: d.id,
      domain,
      name: pickFirstString(
        data.name,
        data.title,
        data.businessName,
        data.competitorName,
        titleCase(competitorBaseFromDomain(domain))
      ),
      website: pickFirstString(data.website, data.url, `https://${domain}`),
      description: pickFirstString(
        data.description,
        data.summary,
        data.about,
        data.shortDescription
      ),
      category: pickFirstString(data.category, data.industry, data.vertical),
      iconUrl: pickFirstString(data.iconUrl),
      selected: data.selected === true,
      rank: Number.isFinite(Number(data.rank)) ? Number(data.rank) : 999999,
    });
  }

  if (!rows.length) return [];

  const baseList = rows.some((c) => c.selected)
    ? rows.filter((c) => c.selected)
    : rows;

  baseList.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.name.localeCompare(b.name);
  });

  const seen = new Set();
  const out = [];

  for (const item of baseList) {
    if (seen.has(item.domain)) continue;
    seen.add(item.domain);
    out.push(item);
  }

  return out;
}

function buildAllowedCompetitorSet(competitors = []) {
  return new Map(
    competitors
      .map((c) => [String(c.name || "").trim().toLowerCase(), String(c.name || "").trim()])
      .filter(([k, v]) => k && v)
  );
}

const AI_DRAFT_SCHEMAS = {
  pricing_comparison: `{
  "type": "pricing_comparison",
  "sectionLabel": string,
  "headline": string,
  "subheadline": string,
  "rows": [{ "label": string, "value": string }],
  "bottomNote": string,
  "cta": string
}`,
  comparison_page: `{
  "type": "comparison_page",
  "badge": string,
  "headline": string,
  "subheadline": string,
  "productName": string,
  "competitors": string[],
  "rows": [{ "feature": string, "values": string[] }],
  "bottomNote": string,
  "cta": string
}`,
  blog_post: `{
  "type": "blog_post",
  "title": string,
  "excerpt": string,
  "intro": string,
  "sections": [{ "heading": string, "body": string, "bullets": string[] }],
  "closing": string,
  "cta": string,
  "metaTitle": string,
  "metaDescription": string,
  "coverImagePrompt": string,
  "fullMarkdown": string
}`,
  landing_page: `{
  "type": "landing_page",
  "label": string,
  "headline": string,
  "subheadline": string,
  "cards": [{ "title": string, "body": string }],
  "bottomNote": string,
  "cta": string
}`,
};

function validateAiDraft(
  aiDraft,
  draftType,
  { allowedCompetitors = [], businessName = "" } = {}
) {
  if (!aiDraft || typeof aiDraft !== "object") return null;
  if (!ALLOWED_DRAFT_TYPES.has(draftType)) return null;

  switch (draftType) {
    case "pricing_comparison": {
      const sectionLabel =
        typeof aiDraft.sectionLabel === "string" ? aiDraft.sectionLabel.trim() : "";
      const headline = typeof aiDraft.headline === "string" ? aiDraft.headline.trim() : "";
      const subheadline =
        typeof aiDraft.subheadline === "string" ? aiDraft.subheadline.trim() : "";
      const rows = Array.isArray(aiDraft.rows)
        ? aiDraft.rows
            .filter((r) => r && typeof r.label === "string" && typeof r.value === "string")
            .map((r) => ({ label: r.label.trim(), value: r.value.trim() }))
            .filter((r) => r.label && r.value)
            .slice(0, 8)
        : [];
      const bottomNote =
        typeof aiDraft.bottomNote === "string" ? aiDraft.bottomNote.trim() : "";
      const cta = typeof aiDraft.cta === "string" ? aiDraft.cta.trim() : "";

      if (!headline || rows.length < 3) return null;

      return {
        type: "pricing_comparison",
        sectionLabel,
        headline,
        subheadline,
        rows,
        bottomNote,
        cta,
      };
    }

    case "comparison_page": {
      const headline = typeof aiDraft.headline === "string" ? aiDraft.headline.trim() : "";
      const subheadline =
        typeof aiDraft.subheadline === "string" ? aiDraft.subheadline.trim() : "";
      const badge = typeof aiDraft.badge === "string" ? aiDraft.badge.trim() : "";
      const productName =
        typeof aiDraft.productName === "string" && aiDraft.productName.trim()
          ? aiDraft.productName.trim()
          : businessName;

      const allowedMap = buildAllowedCompetitorSet(allowedCompetitors);

      const competitors = Array.isArray(aiDraft.competitors)
        ? aiDraft.competitors
            .map((name) => (typeof name === "string" ? name.trim() : ""))
            .filter(Boolean)
            .map((name) => allowedMap.get(name.toLowerCase()) || null)
            .filter(Boolean)
        : [];

      const uniqueCompetitors = uniqueStrings(competitors).slice(0, 4);
      if (!headline || !productName || uniqueCompetitors.length === 0) return null;

      const totalColumns = 1 + uniqueCompetitors.length;

      const rows = Array.isArray(aiDraft.rows)
        ? aiDraft.rows
            .filter((row) => row && typeof row.feature === "string" && Array.isArray(row.values))
            .map((row) => {
              const values = row.values
                .slice(0, totalColumns)
                .map((value) => sanitizeComparisonCell(value))
                .filter(Boolean);

              return {
                feature: row.feature.trim(),
                values,
              };
            })
            .filter((row) => row.feature && row.values.length === totalColumns)
            .slice(0, 12)
        : [];

      const bottomNote =
        typeof aiDraft.bottomNote === "string" ? aiDraft.bottomNote.trim() : "";
      const cta = typeof aiDraft.cta === "string" ? aiDraft.cta.trim() : "";

      if (rows.length < 4) return null;

      return {
        type: "comparison_page",
        badge,
        headline,
        subheadline,
        productName,
        competitors: uniqueCompetitors,
        rows,
        bottomNote,
        cta,
      };
    }

    case "blog_post": {
      const title = typeof aiDraft.title === "string" ? aiDraft.title.trim() : "";
      const excerpt = typeof aiDraft.excerpt === "string" ? aiDraft.excerpt.trim() : "";
      const intro = typeof aiDraft.intro === "string" ? aiDraft.intro.trim() : "";
      const sections = Array.isArray(aiDraft.sections)
        ? aiDraft.sections
            .filter((s) => s && typeof s.heading === "string" && typeof s.body === "string")
            .map((s) => ({
              heading: s.heading.trim(),
              body: s.body.trim(),
              bullets: Array.isArray(s.bullets)
                ? s.bullets
                    .filter((b) => typeof b === "string" && b.trim())
                    .map((b) => b.trim())
                    .slice(0, 6)
                : [],
            }))
            .filter((s) => s.heading && s.body)
            .slice(0, 8)
        : [];
      const closing = typeof aiDraft.closing === "string" ? aiDraft.closing.trim() : "";
      const cta = typeof aiDraft.cta === "string" ? aiDraft.cta.trim() : "";
      const metaTitle =
        typeof aiDraft.metaTitle === "string" ? aiDraft.metaTitle.trim() : "";
      const metaDescription =
        typeof aiDraft.metaDescription === "string" ? aiDraft.metaDescription.trim() : "";
      const coverImagePrompt =
        typeof aiDraft.coverImagePrompt === "string"
          ? aiDraft.coverImagePrompt.trim()
          : "";
      const fullMarkdown =
        typeof aiDraft.fullMarkdown === "string" ? aiDraft.fullMarkdown.trim() : "";

      if (
        !title ||
        !excerpt ||
        !intro ||
        !closing ||
        !metaTitle ||
        !metaDescription ||
        !coverImagePrompt
      ) {
        return null;
      }

      if (sections.length < 3) return null;
      if (intro.length < 120) return null;
      if (estimateWordCount(fullMarkdown) < 700) return null;

      return {
        type: "blog_post",
        title,
        excerpt,
        intro,
        sections,
        closing,
        cta,
        metaTitle,
        metaDescription,
        coverImagePrompt,
        fullMarkdown,
      };
    }

    case "landing_page": {
      const label = typeof aiDraft.label === "string" ? aiDraft.label.trim() : "";
      const headline = typeof aiDraft.headline === "string" ? aiDraft.headline.trim() : "";
      const subheadline =
        typeof aiDraft.subheadline === "string" ? aiDraft.subheadline.trim() : "";
      const cards = Array.isArray(aiDraft.cards)
        ? aiDraft.cards
            .filter((c) => c && typeof c.title === "string" && typeof c.body === "string")
            .map((c) => ({ title: c.title.trim(), body: c.body.trim() }))
            .filter((c) => c.title && c.body)
            .slice(0, 6)
        : [];
      const bottomNote =
        typeof aiDraft.bottomNote === "string" ? aiDraft.bottomNote.trim() : "";
      const cta = typeof aiDraft.cta === "string" ? aiDraft.cta.trim() : "";

      if (!headline || cards.length < 3) return null;

      return {
        type: "landing_page",
        label,
        headline,
        subheadline,
        cards,
        bottomNote,
        cta,
      };
    }

    default:
      return null;
  }
}

async function generateSeedQueriesWithAI({ businessContext, competitor, maxQueries = 5 }) {
  const openai = getOpenAIClient();
  const promptBusinessContext = buildBusinessPromptContext(businessContext);

  const prompt = `
Return strict JSON only.

You are generating realistic Google search queries for SEO opportunity discovery.

Business context from Firestore:
${JSON.stringify(promptBusinessContext, null, 2)}

Competitor from Firestore:
${JSON.stringify(compactObject(competitor), null, 2)}

Rules:
- Return 4 to ${Math.max(4, Math.min(8, maxQueries))} queries.
- Queries must be useful for finding high-intent commercial, evaluation, comparison, pricing, alternative, or problem-aware searches related to the business above.
- Ground the queries in the actual business description, product type, audience, and website context above.
- Use the actual competitor above.
- Keep each query under 80 characters.
- No duplicates.
- No explanations.

Return:
{
  "queries": string[]
}`;

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.3,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "Return valid JSON only." },
      { role: "user", content: prompt },
    ],
  });

  const content = response.choices?.[0]?.message?.content || "{}";
  const parsed = safeJsonParse(content, {}) || {};

  return uniqueStrings(Array.isArray(parsed.queries) ? parsed.queries : [])
    .filter((q) => q.length >= 3 && q.length <= 80)
    .slice(0, maxQueries);
}

async function enrichKeywordRowWithAI({
  businessContext,
  selectedCompetitor,
  additionalCompetitors,
  keyword,
  intent,
  kd,
  position,
  score,
  topResultTitle,
  topResultSnippet,
  serpExamples = [],
}) {
  const openai = getOpenAIClient();
  const fit = deriveFitFromScore(score);
  const positionDetails = buildPositionDetails(position);

  const allowedCompetitors = uniqueStrings([
    selectedCompetitor.name,
    ...additionalCompetitors.map((c) => c.name),
  ]).slice(0, 4);

  const prompt = `
Return strict JSON only.

You are analyzing one SEO keyword opportunity for the business below.
You must decide the best asset type and generate a structured preview draft for that asset.

Business context from Firestore:
${JSON.stringify(buildBusinessPromptContext(businessContext), null, 2)}

Selected competitor from Firestore:
${JSON.stringify(compactObject(selectedCompetitor), null, 2)}

Additional competitors from Firestore you may use if helpful for a comparison page:
${JSON.stringify(additionalCompetitors.map((c) => compactObject(c)), null, 2)}

Keyword data:
${JSON.stringify(
  {
    keyword,
    intent,
    kd,
    competitorPosition: position,
    opportunityScore: score,
    topResultTitle,
    topResultSnippet,
    serpExamples,
  },
  null,
  2
)}

Rules:
- Ground everything in the Firestore business context and competitor data above.
- Use exactly one draftType from: pricing_comparison, comparison_page, blog_post, landing_page.
- If you do not have enough confidence to create a useful asset, return shouldCreate=false.
- Do not invent fake competitors.
- If draftType is comparison_page, competitors must only come from this allow-list: ${JSON.stringify(
    allowedCompetitors
  )}
- For comparison_page, use only "✓" or "✗".
- Every comparison_page rows[].values item must be exactly "✓" or "✗".
- If you are not confident enough about a comparison feature row, omit that row entirely.
- For blog_post, return a real structured article preview and include fullMarkdown with at least 700 words.
- Keep the guidance simple and concrete.
- No placeholders.

Schemas:
- pricing_comparison: ${AI_DRAFT_SCHEMAS.pricing_comparison}
- comparison_page: ${AI_DRAFT_SCHEMAS.comparison_page}
- blog_post: ${AI_DRAFT_SCHEMAS.blog_post}
- landing_page: ${AI_DRAFT_SCHEMAS.landing_page}

Return:
{
  "shouldCreate": boolean,
  "reason": string,
  "draftType": "pricing_comparison" | "comparison_page" | "blog_post" | "landing_page",
  "recommendedNextMove": string,
  "recommendedAsset": string,
  "whyThisFits": string,
  "whatToInclude": string[],
  "expectedOutcome": string,
  "aiDraft": object
}`;

  const response = await openai.chat.completions.create({
    model: "gpt-4o-mini",
    temperature: 0.35,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: "Return valid JSON only." },
      { role: "user", content: prompt },
    ],
  });

  const content = response.choices?.[0]?.message?.content || "{}";
  const parsed = safeJsonParse(content, {}) || {};
  const shouldCreate = parsed.shouldCreate === true;

  if (!shouldCreate) {
    return {
      ok: false,
      reason:
        typeof parsed.reason === "string" && parsed.reason.trim()
          ? parsed.reason.trim()
          : "AI declined to create this keyword opportunity.",
    };
  }

  const draftType =
    typeof parsed.draftType === "string" && ALLOWED_DRAFT_TYPES.has(parsed.draftType)
      ? parsed.draftType
      : null;

  if (!draftType) {
    return { ok: false, reason: "AI returned an invalid draftType." };
  }

  const aiDraft = validateAiDraft(parsed.aiDraft, draftType, {
    allowedCompetitors,
    businessName: businessContext.businessName,
  });

  if (!aiDraft) {
    return { ok: false, reason: "AI returned an invalid aiDraft." };
  }

  const recommendedNextMove =
    typeof parsed.recommendedNextMove === "string" && parsed.recommendedNextMove.trim()
      ? parsed.recommendedNextMove.trim()
      : "";

  const recommendedAsset =
    typeof parsed.recommendedAsset === "string" && parsed.recommendedAsset.trim()
      ? parsed.recommendedAsset.trim()
      : "";

  const whyThisFits =
    typeof parsed.whyThisFits === "string" && parsed.whyThisFits.trim()
      ? parsed.whyThisFits.trim()
      : "";

  const whatToInclude = uniqueStrings(
    Array.isArray(parsed.whatToInclude) ? parsed.whatToInclude : []
  ).slice(0, 5);

  const expectedOutcome =
    typeof parsed.expectedOutcome === "string" && parsed.expectedOutcome.trim()
      ? parsed.expectedOutcome.trim()
      : "";

  if (
    !recommendedNextMove ||
    !recommendedAsset ||
    !whyThisFits ||
    !whatToInclude.length ||
    !expectedOutcome
  ) {
    return { ok: false, reason: "AI returned incomplete opportunity guidance." };
  }

  return {
    ok: true,
    keywordId: buildKeywordRowId(keyword, selectedCompetitor.domain),
    draftType,
    recommendedNextMove,
    recommendedAsset,
    whyThisFits,
    whatToInclude,
    expectedOutcome,
    aiDraft,
    fit,
    positionDetails,
  };
}

async function setKeywordOpportunityState(uid, payload = {}) {
  const db = getFirestore();
  const integrationRef = db
    .collection("businesses")
    .doc(uid)
    .collection("integrations")
    .doc("keywordOpportunities");

  await integrationRef.set(
    {
      ...payload,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  return integrationRef;
}

async function acquireGenerationLock(uid, ttlSeconds = 180) {
  const db = getFirestore();
  const lockRef = db
    .collection("businesses")
    .doc(uid)
    .collection("integrations")
    .doc("keywordOpportunities");

  const now = Timestamp.now();
  const expiresAt = Timestamp.fromMillis(now.toMillis() + ttlSeconds * 1000);

  const acquired = await db.runTransaction(async (tx) => {
    const snap = await tx.get(lockRef);
    const data = snap.exists ? snap.data() || {} : {};
    const existingExpiresAt = data.generationLockExpiresAt;

    if (
      data.generationLocked === true &&
      existingExpiresAt &&
      typeof existingExpiresAt.toMillis === "function" &&
      existingExpiresAt.toMillis() > now.toMillis()
    ) {
      return false;
    }

    tx.set(
      lockRef,
      {
        generationLocked: true,
        generationLockExpiresAt: expiresAt,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return true;
  });

  return acquired;
}

async function releaseGenerationLock(uid) {
  const db = getFirestore();
  const lockRef = db
    .collection("businesses")
    .doc(uid)
    .collection("integrations")
    .doc("keywordOpportunities");

  await lockRef.set(
    {
      generationLocked: false,
      generationLockExpiresAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

async function runKeywordOpportunityGenerationForUser(uid, body = {}, source = "manual") {
  const db = getFirestore();
  const lockAcquired = await acquireGenerationLock(uid);

  if (!lockAcquired) {
    return {
      ok: true,
      status: "skipped_locked",
      rowCount: 0,
      rows: [],
      errors: [],
    };
  }

  try {
    const businessContext = await loadBusinessContextForUser(uid, body);
    const maxCompetitors = Math.max(1, Math.min(10, toFiniteNumber(body?.maxCompetitors, 5)));
    const maxQueriesPerCompetitor = Math.max(
      1,
      Math.min(8, toFiniteNumber(body?.maxQueriesPerCompetitor, 5))
    );
    const gl = typeof body?.gl === "string" ? body.gl : "de";
    const hl = typeof body?.hl === "string" ? body.hl : "en";
    const num = Math.max(1, Math.min(10, toFiniteNumber(body?.num, 10)));
    const providedSeedQueries = uniqueStrings(
      Array.isArray(body?.seedQueries) ? body.seedQueries : []
    );

    const allCompetitors = await loadCompetitorsFromFirestore(uid);

    if (!allCompetitors.length) {
      await clearOldRows(uid);
      await setKeywordOpportunityState(uid, {
        connected: false,
        status: "waiting_for_competitors",
        provider: "serper_openai_firestore_productoffering_competitors",
        businessName: businessContext.businessName || null,
        businessWebsite: businessContext.website || null,
        businessType: businessContext.productType || null,
        gl,
        hl,
        rowCount: 0,
        competitorCount: 0,
        competitors: [],
        lastAttemptSource: source,
        debug: {
          errors: [],
          reason: "No competitors found in /businesses/{uid}/Competitors.",
          businessContext: buildBusinessPromptContext(businessContext),
          updatedAt: FieldValue.serverTimestamp(),
        },
      });

      return {
        ok: true,
        status: "waiting_for_competitors",
        rowCount: 0,
        rows: [],
        errors: [],
      };
    }

    const selectedCompetitors = allCompetitors.slice(0, maxCompetitors);

    await setKeywordOpportunityState(uid, {
      connected: false,
      status: "generating",
      provider: "serper_openai_firestore_productoffering_competitors",
      businessName: businessContext.businessName || null,
      businessWebsite: businessContext.website || null,
      businessType: businessContext.productType || null,
      gl,
      hl,
      rowCount: 0,
      competitorCount: selectedCompetitors.length,
      competitors: selectedCompetitors.map((c) => ({
        id: c.id,
        domain: c.domain,
        name: c.name,
        selected: c.selected === true,
        rank: c.rank,
      })),
      lastAttemptSource: source,
      debug: {
        businessContext: buildBusinessPromptContext(businessContext),
        updatedAt: FieldValue.serverTimestamp(),
      },
    });

    const queryJobs = [];
    const errors = [];

    for (const competitor of selectedCompetitors) {
      let queries = providedSeedQueries;

      if (!queries.length) {
        try {
          queries = await generateSeedQueriesWithAI({
            businessContext,
            competitor,
            maxQueries: maxQueriesPerCompetitor,
          });
        } catch (error) {
          errors.push({
            stage: "query_generation",
            competitorDomain: competitor.domain,
            error: error.message || "Failed to generate queries.",
          });
          continue;
        }
      }

      if (!queries.length) {
        errors.push({
          stage: "query_generation",
          competitorDomain: competitor.domain,
          error: "No queries were generated.",
        });
        continue;
      }

      for (const keyword of queries.slice(0, maxQueriesPerCompetitor)) {
        queryJobs.push({ competitor, keyword });
      }
    }

    const settled = await Promise.allSettled(
      queryJobs.map((job) => callSerper({ q: job.keyword, gl, hl, num }))
    );

    const rawRows = [];

    for (let i = 0; i < settled.length; i += 1) {
      const result = settled[i];
      const job = queryJobs[i];
      if (!job) continue;

      if (result.status === "rejected") {
        errors.push({
          stage: "serper",
          competitorDomain: job.competitor.domain,
          keyword: job.keyword,
          error: result.reason?.message || "Serper request failed.",
        });
        continue;
      }

      const data = result.value || {};
      const organic = Array.isArray(data.organic) ? data.organic : [];
      if (!organic.length) continue;

      const position = findCompetitorPosition(organic, job.competitor.domain);
      if (typeof position !== "number" || position <= 0) continue;

      const intent = inferIntent(job.keyword);
      const kd = estimateKd(organic);
      const score = computeScore({ position, kd, intent });
      const topResult = organic[0] || null;

      rawRows.push({
        keyword: job.keyword,
        score,
        position,
        volume: null,
        volumeLabel: "—",
        intent,
        kd,
        competitorDomain: job.competitor.domain,
        competitorName: job.competitor.name,
        competitorId: job.competitor.id,
        topResultTitle: topResult?.title || null,
        topResultLink: topResult?.link || null,
        topResultSnippet: topResult?.snippet || null,
        source: "serper",
        sourceQuery: job.keyword,
        serpExamples: buildSerpExamples(organic),
      });
    }

    const rows = [];

    for (const row of rawRows) {
      const selectedCompetitor = selectedCompetitors.find(
        (c) => c.domain === normalizeDomain(row.competitorDomain)
      );
      if (!selectedCompetitor) continue;

      const additionalCompetitors = selectedCompetitors
        .filter((c) => c.domain !== selectedCompetitor.domain)
        .slice(0, 3);

      try {
        const ai = await enrichKeywordRowWithAI({
          businessContext,
          selectedCompetitor,
          additionalCompetitors,
          keyword: row.keyword,
          intent: row.intent,
          kd: row.kd,
          position: row.position,
          score: row.score,
          topResultTitle: row.topResultTitle,
          topResultSnippet: row.topResultSnippet,
          serpExamples: row.serpExamples || [],
        });

        if (!ai.ok) {
          errors.push({
            stage: "ai_row_enrichment",
            competitorDomain: row.competitorDomain,
            keyword: row.keyword,
            error: ai.reason,
          });
          continue;
        }

        rows.push({
          keyword: row.keyword,
          score: row.score,
          volume: row.volume,
          volumeLabel: row.volumeLabel,
          intent: row.intent,
          kd: row.kd,
          fit: ai.fit,
          competitorDomain: row.competitorDomain,
          competitorName: row.competitorName,
          competitorId: row.competitorId,
          position: row.position,
          source: row.source,
          sourceQuery: row.sourceQuery,
          topResultTitle: row.topResultTitle,
          topResultLink: row.topResultLink,
          topResultSnippet: row.topResultSnippet,
          serpExamples: row.serpExamples,
          rowId: ai.keywordId,
          keywordId: ai.keywordId,
          draftType: ai.draftType,
          recommendedNextMove: ai.recommendedNextMove,
          recommendedAsset: ai.recommendedAsset,
          whyThisFits: ai.whyThisFits,
          whatToInclude: ai.whatToInclude,
          expectedOutcome: ai.expectedOutcome,
          aiDraft: ai.aiDraft,
          positionBand: ai.positionDetails.positionBand,
          positionHeadline: ai.positionDetails.positionHeadline,
          positionExplanation: ai.positionDetails.positionExplanation,
        });
      } catch (error) {
        errors.push({
          stage: "ai_row_enrichment",
          competitorDomain: row.competitorDomain,
          keyword: row.keyword,
          error: error.message || "AI enrichment failed.",
        });
      }
    }

    rows.sort((a, b) => b.score - a.score);

    await clearOldRows(uid);

    const integrationRef = await setKeywordOpportunityState(uid, {
      connected: true,
      status: "connected",
      provider: "serper_openai_firestore_productoffering_competitors",
      businessName: businessContext.businessName || null,
      businessWebsite: businessContext.website || null,
      businessType: businessContext.productType || null,
      gl,
      hl,
      rowCount: rows.length,
      competitorCount: selectedCompetitors.length,
      competitors: selectedCompetitors.map((c) => ({
        id: c.id,
        domain: c.domain,
        name: c.name,
        selected: c.selected === true,
        rank: c.rank,
      })),
      lastSyncedAt: FieldValue.serverTimestamp(),
      lastAttemptSource: source,
      debug: {
        errors,
        rawRowCount: rawRows.length,
        selectedCompetitorDomains: selectedCompetitors.map((c) => c.domain),
        businessContext: buildBusinessPromptContext(businessContext),
        updatedAt: FieldValue.serverTimestamp(),
      },
    });

    const rowsRef = integrationRef.collection("rows");

    for (let i = 0; i < rows.length; i += 400) {
      const batch = db.batch();

      rows.slice(i, i + 400).forEach((row, idx) => {
        const docId = row.keywordId || buildKeywordRowId(row.keyword, row.competitorDomain);

        batch.set(
          rowsRef.doc(docId),
          {
            ...row,
            rowId: docId,
            keywordId: docId,
            sortIndex: i + idx + 1,
            createdAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      });

      await batch.commit();
    }

    return {
      ok: true,
      status: "connected",
      rowCount: rows.length,
      rows,
      errors,
    };
  } finally {
    await releaseGenerationLock(uid);
  }
}

exports.generateKeywordOpportunitiesHttp = onRequest(
  {
    region: "europe-west3",
    cors: true,
    secrets: [SERPER_API_KEY, OPENAI_API_KEY],
    timeoutSeconds: 120,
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
      const uid = decoded.uid;

      const result = await runKeywordOpportunityGenerationForUser(
        uid,
        req.body || {},
        "manual_http"
      );

      return res.status(200).json(result);
    } catch (error) {
      console.error("generateKeywordOpportunitiesHttp failed:", error);

      return res.status(error.statusCode || 500).json({
        ok: false,
        error: error.message || "Unknown error",
      });
    }
  }
);