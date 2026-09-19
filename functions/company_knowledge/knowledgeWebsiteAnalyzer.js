"use strict";

/**
 * Bantico — Knowledge Website Analyzer
 *
 * Dedicated Firebase Function for Settings > Knowledge only.
 *
 * It analyzes a company's website and fills exactly the fields shown in the
 * Knowledge UI:
 *
 * 1. What you sell       -> businessProfile.offering
 * 2. About your business -> businessProfile.description
 * 3. Ideal customers     -> businessProfile.targetCustomers
 * 4. Customer problems   -> businessProfile.customerProblems
 * 5. Buying signals      -> businessProfile.buyingSignals
 * 6. Countries           -> businessProfile.countries
 * 7. Targeting           -> businessProfile.targetDetails
 *
 * Request:
 * POST {
 *   websiteUrl: "https://example.com",
 *   organisationId: "...",
 *   workspaceId: "..."
 * }
 * Authorization: Bearer <Firebase ID token>
 */

const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, getFirestore } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const { onRequest } = require("firebase-functions/v2/https");

const dns = require("node:dns").promises;
const net = require("node:net");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const KNOWLEDGE_AGENT_MODEL = "gpt-5.4-mini";

const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

const MAX_WEBSITE_INPUT_LENGTH = 1000;
const MAX_HOMEPAGE_BYTES = 1_250_000;
const MAX_HOMEPAGE_TEXT = 60_000;
const WEBSITE_FETCH_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 4;

let openAIAgentsSdkPromise = null;

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function readString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function readStringArray(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((item) => readString(item))
        .filter(Boolean),
    ),
  );
}

function getRequiredString(value, fieldName, maxLength) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`${fieldName} is required.`);
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    throw new Error(
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizeFirestoreDocumentId(value, fieldName) {
  const id = getRequiredString(value, fieldName, 500);

  if (id === "." || id === ".." || id.includes("/")) {
    throw new Error(`${fieldName} is invalid.`);
  }

  return id;
}

async function loadOpenAIAgentsSdk() {
  if (!openAIAgentsSdkPromise) {
    openAIAgentsSdkPromise = Promise.all([
      import("@openai/agents"),
      import("zod"),
    ]).then(([agents, zod]) => ({
      ...agents,
      z: zod.z,
    }));
  }

  return openAIAgentsSdkPromise;
}

function readRequestBody(request) {
  const body = request.body;

  if (body && typeof body === "object" && !Buffer.isBuffer(body)) {
    // Also accept a Firebase-callable-style { data: ... } envelope.
    if (body.data && typeof body.data === "object") {
      return body.data;
    }

    return body;
  }

  if (typeof body === "string" && body.trim()) {
    try {
      return JSON.parse(body);
    } catch {
      throw new Error("The request body must be valid JSON.");
    }
  }

  if (Buffer.isBuffer(body)) {
    try {
      return JSON.parse(body.toString("utf8"));
    } catch {
      throw new Error("The request body must be valid JSON.");
    }
  }

  return {};
}

async function requireFirebaseUserFromHttpRequest(request, body) {
  const authorization = readString(
    (typeof request.get === "function"
      ? request.get("authorization")
      : "") ||
      request.headers?.authorization ||
      request.headers?.Authorization,
  );

  const match = authorization.match(/^Bearer\s+(.+)$/i);

  const idToken = match?.[1] || readString(body?.idToken);

  if (!idToken) {
    throw new Error("Authentication is required.");
  }

  try {
    return await getAuth().verifyIdToken(idToken);
  } catch {
    throw new Error("Authentication is invalid or expired.");
  }
}

function isInternalAdminToken(decodedToken) {
  const email = readString(decodedToken?.email).toLowerCase();

  return email === INTERNAL_ADMIN_EMAIL.toLowerCase();
}

async function assertUserCanAccessWorkspace({
  decodedToken,
  organisationId,
  workspaceId,
}) {
  const uid = readString(decodedToken?.uid);

  if (!uid) {
    throw new Error("Authentication is required.");
  }

  const workspaceRef = db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);

  const workspaceSnapshot = await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new Error("The workspace could not be found.");
  }

  /*
   * Bantico internal admin override.
   *
   * Elisabeth can operate inside any customer base selected in admin mode
   * without needing a People/{uid} membership inside that customer's
   * workspace. The target workspace still has to exist.
   */
  if (isInternalAdminToken(decodedToken)) {
    return workspaceRef;
  }

  const workspace = workspaceSnapshot.data() || {};
  const ownerUid = readString(workspace.ownerUid);

  if (ownerUid === uid) {
    return workspaceRef;
  }

  const personSnapshot = await workspaceRef
    .collection("People")
    .doc(uid)
    .get();

  if (!personSnapshot.exists) {
    throw new Error("You do not have access to this workspace.");
  }

  const person = personSnapshot.data() || {};
  const membershipStatus = readString(person.status).toLowerCase();

  if (
    membershipStatus === "removed" ||
    membershipStatus === "disabled"
  ) {
    throw new Error("You do not have access to this workspace.");
  }

  return workspaceRef;
}

function normalizeWebsite(value) {
  const raw = getRequiredString(
    value,
    "websiteUrl",
    MAX_WEBSITE_INPUT_LENGTH,
  );

  const withProtocol = /^https?:\/\//i.test(raw)
    ? raw
    : `https://${raw}`;

  let parsed;

  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error("Please enter a valid website URL.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Only HTTP and HTTPS websites are supported.");
  }

  if (parsed.username || parsed.password) {
    throw new Error("Website URLs cannot include credentials.");
  }

  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") {
    throw new Error("This website uses an unsupported port.");
  }

  parsed.hash = "";

  return parsed;
}

function isPrivateIPv4(address) {
  const parts = address.split(".").map((part) => Number(part));

  if (
    parts.length !== 4 ||
    parts.some(
      (part) =>
        !Number.isInteger(part) ||
        part < 0 ||
        part > 255,
    )
  ) {
    return true;
  }

  const [a, b] = parts;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIPv6(address) {
  const normalized = address.toLowerCase().split("%")[0];

  if (normalized === "::" || normalized === "::1") {
    return true;
  }

  if (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  ) {
    return true;
  }

  const mapped = normalized.match(
    /::ffff:(\d+\.\d+\.\d+\.\d+)$/,
  );

  if (mapped) {
    return isPrivateIPv4(mapped[1]);
  }

  return false;
}

function isPrivateIp(address) {
  const version = net.isIP(address);

  if (version === 4) {
    return isPrivateIPv4(address);
  }

  if (version === 6) {
    return isPrivateIPv6(address);
  }

  return true;
}

async function assertPublicWebsiteHost(url) {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");

  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Please enter a public website.");
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error("Private network addresses are not supported.");
    }

    return;
  }

  let addresses;

  try {
    addresses = await dns.lookup(hostname, {
      all: true,
      verbatim: true,
    });
  } catch {
    throw new Error("We could not resolve that website.");
  }

  if (!addresses.length) {
    throw new Error("We could not resolve that website.");
  }

  if (addresses.some((entry) => isPrivateIp(entry.address))) {
    throw new Error("Private network addresses are not supported.");
  }
}

async function readResponseBodyLimited(response, maxBytes) {
  const reader = response.body?.getReader();

  if (!reader) {
    return "";
  }

  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    const remaining = maxBytes - total;

    if (remaining <= 0) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors.
      }
      break;
    }

    if (value.byteLength > remaining) {
      chunks.push(Buffer.from(value.slice(0, remaining)));
      total += remaining;

      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors.
      }

      break;
    }

    chunks.push(Buffer.from(value));
    total += value.byteLength;
  }

  return Buffer.concat(chunks).toString("utf8");
}

function decodeBasicHtmlEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function extractHomepageSnapshot(html, finalUrl) {
  const titleMatch = html.match(
    /<title[^>]*>([\s\S]*?)<\/title>/i,
  );

  const descriptionMatch =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i,
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i,
    );

  const ogDescriptionMatch =
    html.match(
      /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["'][^>]*>/i,
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["'][^>]*>/i,
    );

  const cleanedText = decodeBasicHtmlEntities(
    html
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_HOMEPAGE_TEXT);

  return {
    url: finalUrl,
    title: readString(titleMatch?.[1]),
    metaDescription:
      readString(descriptionMatch?.[1]) ||
      readString(ogDescriptionMatch?.[1]),
    text: cleanedText,
  };
}

async function fetchPublicHomepage(initialUrl) {
  let currentUrl = new URL(initialUrl.toString());

  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECTS;
    redirectCount += 1
  ) {
    await assertPublicWebsiteHost(currentUrl);

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      WEBSITE_FETCH_TIMEOUT_MS,
    );

    let response;

    try {
      response = await fetch(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
          Accept:
            "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7",
          "Accept-Language": "en-US,en;q=0.9",
          "Cache-Control": "no-cache",
        },
      });
    } finally {
      clearTimeout(timeout);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");

      if (!location) {
        throw new Error("The website returned an invalid redirect.");
      }

      if (redirectCount === MAX_REDIRECTS) {
        throw new Error("The website redirected too many times.");
      }

      currentUrl = new URL(location, currentUrl);
      continue;
    }

    if (!response.ok) {
      throw new Error(`The website returned HTTP ${response.status}.`);
    }

    const contentType = readString(
      response.headers.get("content-type"),
    ).toLowerCase();

    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("text/plain") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      throw new Error("The website did not return an HTML page.");
    }

    const html = await readResponseBodyLimited(
      response,
      MAX_HOMEPAGE_BYTES,
    );

    return extractHomepageSnapshot(
      html,
      currentUrl.toString(),
    );
  }

  throw new Error("Could not fetch the website.");
}

function getAllowedDomains(websiteUrl) {
  const hostname = websiteUrl.hostname
    .toLowerCase()
    .replace(/\.$/, "");

  const withoutWww = hostname.replace(/^www\./, "");

  return Array.from(
    new Set(
      [hostname, withoutWww, `www.${withoutWww}`].filter(Boolean),
    ),
  );
}

async function analyzeKnowledgeWithAgent({
  openAiApiKey,
  websiteUrl,
  homepage,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    webSearchTool,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const ShortItem = z.string().min(1).max(120);

  const KnowledgeAnalysis = z.object({
    offering: z.string().min(1).max(140),
    description: z.string().min(1).max(550),

    // Screenshot: Ideal customers -> Who are your customers?
    targetCustomers: z.array(ShortItem).min(1).max(5),

    // Screenshot: Customer problems -> Problems they have
    customerProblems: z.array(ShortItem).min(1).max(5),

    // Screenshot: Buying signals -> What should Bantico look for?
    buyingSignals: z.array(ShortItem).min(1).max(6),

    // Screenshot: Countries
    countries: z.array(z.string().min(1).max(80)).max(5),

    // Screenshot: Targeting
    targetDetails: z.array(z.string().min(1).max(80)).min(1).max(6),

    sourcePages: z.array(z.string().min(1).max(1000)).max(10),
    confidence: z.number().int().min(0).max(100),
  });

  const allowedDomains = getAllowedDomains(websiteUrl);

  const knowledgeAgent = new Agent({
    name: "Bantico Knowledge Analyzer",
    model: KNOWLEDGE_AGENT_MODEL,
    instructions: [
      "You analyze a company's own website only to fill Bantico's Settings > Knowledge form.",
      "Use first-party website evidence. Read the supplied homepage snapshot first, then use same-domain web search only when useful.",
      "Do not use unrelated domains. Do not invent features, customer groups, countries, pricing, claims, or demographics.",
      "The most important requirement is simplicity. These values are used for lead discovery and should be broad enough to find relevant conversations without becoming noisy.",

      "EXACT FIELD MAPPING FROM THE BANTICO KNOWLEDGE SCREEN:",
      "offering = 'What you sell' -> 'Product or service'. Return a short product/service name. Do not write a paragraph.",
      "description = 'About your business' -> 'Description'. Return 1-2 plain sentences explaining what the product/service does and why it is useful.",
      "targetCustomers = 'Ideal customers' -> 'Who are your customers?'. Return only 3-5 simple customer types. Use short labels such as 'Parents', 'Freelancers', 'SaaS companies', 'Veterinary clinics', or 'Small businesses'.",
      "customerProblems = 'Customer problems' -> 'Problems they have'. Return only 3-5 concrete problems. Use short natural phrases. Describe the problem, not a feature.",
      "buyingSignals = 'Buying signals' -> 'What should Bantico look for?'. Return only 4-6 short phrases or situations a real person might write in a Reddit post, comment, forum, or social conversation when they may need this product. Use natural language, not SEO keywords.",
      "countries = 'Countries'. Return [] for businesses that can reasonably sell globally. Add a country only when the actual offer is geographically restricted or clearly designed for that country.",
      "targetDetails = 'Targeting'. Return only 4-6 broad reusable targeting tags covering market, category, customer type, or use case. Keep them short and useful.",

      "SIMPLICITY RULES:",
      "Do not keyword-stuff.",
      "Do not create long synonym lists.",
      "Do not repeat the same concept across several variants.",
      "Prefer 'SaaS' over 'SaaS companies, SaaS startups, software companies, software startups' unless the distinctions actually matter.",
      "Prefer broad but relevant words that improve discovery.",
      "Keep most array items between 1 and 6 words.",
      "Do not fill the maximum number of items unless needed.",
      "Avoid generic tags such as 'Business', 'Technology', or 'People' when a more useful category is available.",
      "Buying signals can be inferred from supported product use cases and customer problems, but they must remain realistic and specific.",
      "sourcePages must contain only first-party URLs that materially informed the result.",
      "confidence is 0-100 and should be lower when the website is sparse, blocked, ambiguous, or contradictory.",
      "Return only the structured output required by the schema.",
    ].join(" "),
    tools: [
      webSearchTool({
        searchContextSize: "medium",
        filters: {
          allowedDomains,
        },
      }),
    ],
    outputType: KnowledgeAnalysis,
  });

  const result = await run(
    knowledgeAgent,
    [
      "Analyze this website for Bantico's Settings > Knowledge screen.",
      "",
      `Website: ${websiteUrl.toString()}`,
      "",
      "Return values for exactly these screen questions:",
      "1. What you sell -> Product or service",
      "2. About your business -> Description",
      "3. Ideal customers -> Who are your customers?",
      "4. Customer problems -> Problems they have",
      "5. Buying signals -> What should Bantico look for?",
      "6. Countries",
      "7. Targeting",
      "",
      "Keep the keywords SIMPLE. Fewer strong terms are better than many narrow terms.",
      "",
      "Backend-fetched homepage snapshot. If it is empty because the site blocked the request, use the same-domain web search tool:",
      JSON.stringify(homepage),
    ].join("\n"),
  );

  if (!result.finalOutput) {
    throw new Error("The Knowledge analyzer did not return an analysis.");
  }

  return result.finalOutput;
}

async function saveKnowledgeAnalysisToWorkspace({
  workspaceRef,
  uid,
  analysis,
  websiteUrl,
  sourcePages,
}) {
  const businessProfile = {
    offering: readString(analysis.offering),
    description: readString(analysis.description),
    targetCustomers: readStringArray(analysis.targetCustomers),
    customerProblems: readStringArray(analysis.customerProblems),
    buyingSignals: readStringArray(analysis.buyingSignals),
    countries: readStringArray(analysis.countries),
    targetDetails: readStringArray(analysis.targetDetails),

    websiteUrl: websiteUrl.toString(),
    sourcePages: readStringArray(sourcePages),
    researchConfidence: Number.isFinite(Number(analysis.confidence))
      ? Number(analysis.confidence)
      : null,
    researchProvider: "openai-agents",
    researchModel: KNOWLEDGE_AGENT_MODEL,
    researchedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: uid,
  };

  await workspaceRef.set(
    {
      businessProfile,
      updatedAt: FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  return businessProfile;
}

const analyzeKnowledgeWebsite = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 180,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    response.set("Cache-Control", "no-store");

    if (request.method === "OPTIONS") {
      response.status(204).send("");
      return;
    }

    if (request.method !== "POST") {
      response.status(405).json({
        error: "Method not allowed.",
      });
      return;
    }

    let body;

    try {
      body = readRequestBody(request);
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let decodedToken;
    let organisationId;
    let workspaceId;
    let workspaceRef;

    try {
      decodedToken = await requireFirebaseUserFromHttpRequest(
        request,
        body,
      );

      organisationId = normalizeFirestoreDocumentId(
        body.organisationId,
        "organisationId",
      );

      workspaceId = normalizeFirestoreDocumentId(
        body.workspaceId,
        "workspaceId",
      );

      workspaceRef = await assertUserCanAccessWorkspace({
        decodedToken,
        organisationId,
        workspaceId,
      });
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let websiteUrl;

    try {
      websiteUrl = normalizeWebsite(body.websiteUrl);
      await assertPublicWebsiteHost(websiteUrl);
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey = OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      logger.error("Knowledge analyzer OpenAI secret missing.");

      response.status(500).json({
        error: "The Knowledge analyzer is not configured.",
      });
      return;
    }

    try {
      let homepage;

      try {
        homepage = await fetchPublicHomepage(websiteUrl);
      } catch (homepageError) {
        logger.warn(
          "Direct Knowledge website fetch failed; continuing with same-domain web research",
          {
            hostname: websiteUrl.hostname,
            error: getErrorMessage(homepageError),
          },
        );

        homepage = {
          url: websiteUrl.toString(),
          title: "",
          metaDescription: "",
          text: "",
          fetchError: getErrorMessage(homepageError),
        };
      }

      const resolvedWebsiteUrl = normalizeWebsite(homepage.url);
      await assertPublicWebsiteHost(resolvedWebsiteUrl);

      const analysis = await analyzeKnowledgeWithAgent({
        openAiApiKey,
        websiteUrl: resolvedWebsiteUrl,
        homepage,
      });

      const sourcePages = Array.from(
        new Set(
          [homepage.url, ...analysis.sourcePages].filter(Boolean),
        ),
      ).slice(0, 10);

      const savedProfile = await saveKnowledgeAnalysisToWorkspace({
        workspaceRef,
        uid: decodedToken.uid,
        analysis,
        websiteUrl: resolvedWebsiteUrl,
        sourcePages,
      });

      logger.info("Knowledge website analysis completed", {
        hostname: resolvedWebsiteUrl.hostname,
        model: KNOWLEDGE_AGENT_MODEL,
        confidence: analysis.confidence,
        organisationId,
        workspaceId,
        internalAdmin: isInternalAdminToken(decodedToken),
      });

      // Return ONLY the values represented by the Knowledge screen.
      response.status(200).json({
        offering: savedProfile.offering,
        description: savedProfile.description,
        targetCustomers: savedProfile.targetCustomers,
        customerProblems: savedProfile.customerProblems,
        buyingSignals: savedProfile.buyingSignals,
        countries: savedProfile.countries,
        targetDetails: savedProfile.targetDetails,
      });
    } catch (error) {
      logger.error("Knowledge website analysis failed", {
        hostname: websiteUrl.hostname,
        error: getErrorMessage(error),
      });

      response.status(500).json({
        error: "Could not analyze this website.",
        message: getErrorMessage(error),
      });
    }
  },
);

module.exports = {
  analyzeKnowledgeWebsite,
};
