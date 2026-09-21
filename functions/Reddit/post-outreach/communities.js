"use strict";

/*
 * Bantico Website Campaign Generator
 * ----------------------------------
 * 1) Crawls a customer's public website (same-origin only).
 * 2) Extracts deterministic brand evidence: colors, fonts, logos, imagery,
 *    screenshots/illustrations, copy, product pages and visual assets.
 * 3) Uses OpenAI vision + an OpenAI Agent to build a reusable brand profile.
 * 4) Uses a second OpenAI Agent to create a 1-31 day campaign (30 by default).
 * 5) Saves the campaign + daily post records to Firestore.
 * 6) Generates LinkedIn campaign visuals on demand with GPT Image 2 and stores
 *    the final assets in Firebase Storage. Reddit remains text-only.
 *
 * npm dependencies used by this file:
 *   firebase-admin
 *   firebase-functions
 *   @openai/agents
 *   zod
 *
 * Optional dependency:
 *   sharp
 * If sharp is installed, the backend can composite the customer's exact logo
 * on top of the generated visual. If it is not installed, generation still
 * works and the post record retains the exact logo URL for frontend overlay.
 *
 * Exports:
 *   createWebsiteMonthlyCampaign
 *   createBrandCampaignPreview
 *   generateWebsiteCampaignImages
 *   generateWebsiteCampaignImage
 */

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getAuth,
} = require("firebase-admin/auth");

const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  getStorage,
} = require("firebase-admin/storage");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  logger,
} = require("firebase-functions");

const {
  onRequest,
} = require("firebase-functions/v2/https");

const crypto = require("node:crypto");
const dns = require("node:dns").promises;
const net = require("node:net");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const storage = getStorage();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const OPENAI_RESPONSES_URL =
  "https://api.openai.com/v1/responses";

const OPENAI_IMAGES_GENERATIONS_URL =
  "https://api.openai.com/v1/images/generations";

const OPENAI_IMAGES_EDITS_URL =
  "https://api.openai.com/v1/images/edits";

// Keep the text model aligned with the Agents SDK model already used in the
// existing Bantico backend. These are intentionally constants so they are easy
// to change in one place later.
const CAMPAIGN_AGENT_MODEL = "gpt-5.4-mini";
const VISUAL_ANALYSIS_MODEL = "gpt-6-astra";

// Current GPT Image model intended for fast, high-quality campaign assets.
const IMAGE_MODEL = "gpt-image-2";

const MAX_WEBSITE_INPUT_LENGTH = 1000;
const WEBSITE_FETCH_TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 4;
const MAX_PAGE_BYTES = 1_500_000;
const MAX_PAGE_TEXT = 50_000;
const MAX_PAGE_HTML_FOR_AGENT = 12_000;
const MAX_SITE_PAGES = 7;
const MAX_STYLESHEETS = 8;
const MAX_STYLESHEET_BYTES = 500_000;
const MAX_VISUAL_ASSETS = 18;
const MAX_VISION_IMAGES = 6;
const MAX_REFERENCE_IMAGE_BYTES = 6_000_000;
const MAX_CAMPAIGN_DAYS = 31;
const DEFAULT_CAMPAIGN_DAYS = 30;
const PREVIEW_CAMPAIGN_DAYS = 5;
const MAX_IMAGE_BATCH = 30;
const PREVIEW_IMAGE_BATCH = 5;
const IMAGE_CONCURRENCY = 2;

const PRIORITY_PAGE_HINTS = [
  "about",
  "product",
  "products",
  "feature",
  "features",
  "solution",
  "solutions",
  "service",
  "services",
  "pricing",
  "customer",
  "customers",
  "use-case",
  "use-cases",
  "how-it-works",
  "tour",
  "demo",
];

const PLATFORM_VALUES = [
  "linkedin",
  "reddit",
  "x",
  "instagram",
  "facebook",
];

let openAIAgentsSdkPromise = null;
let sharpPromise = null;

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

async function tryLoadSharp() {
  if (!sharpPromise) {
    sharpPromise = import("sharp")
      .then((module) => module.default || module)
      .catch(() => null);
  }

  return sharpPromise;
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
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

function getRequiredString(
  value,
  fieldName,
  maxLength,
) {
  if (
    typeof value !== "string" ||
    !value.trim()
  ) {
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

function getOptionalString(
  value,
  fieldName,
  maxLength,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  if (typeof value !== "string") {
    throw new Error(`${fieldName} must be a string.`);
  }

  const normalized = value.trim();

  if (!normalized) {
    return null;
  }

  if (normalized.length > maxLength) {
    throw new Error(
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizeFirestoreDocumentId(
  value,
  fieldName,
) {
  const id = getRequiredString(
    value,
    fieldName,
    500,
  );

  if (
    id === "." ||
    id === ".." ||
    id.includes("/")
  ) {
    throw new Error(`${fieldName} is invalid.`);
  }

  return id;
}

function readRequestBody(request) {
  const body = request.body;

  if (
    body &&
    typeof body === "object" &&
    !Buffer.isBuffer(body)
  ) {
    if (
      body.data &&
      typeof body.data === "object"
    ) {
      return body.data;
    }

    return body;
  }

  if (
    typeof body === "string" &&
    body.trim()
  ) {
    return JSON.parse(body);
  }

  if (Buffer.isBuffer(body)) {
    return JSON.parse(body.toString("utf8"));
  }

  return {};
}

async function requireFirebaseUserFromHttpRequest(
  request,
  body,
) {
  const authorization = readString(
    (typeof request.get === "function"
      ? request.get("authorization")
      : "") ||
      request.headers?.authorization ||
      request.headers?.Authorization,
  );

  const match = authorization.match(
    /^Bearer\s+(.+)$/i,
  );

  const idToken =
    match?.[1] ||
    readString(body?.idToken);

  if (!idToken) {
    throw new Error("Authentication is required.");
  }

  try {
    return await getAuth().verifyIdToken(idToken);
  } catch {
    throw new Error(
      "Authentication is invalid or expired.",
    );
  }
}

async function assertUserCanAccessWorkspace({
  uid,
  organisationId,
  workspaceId,
}) {
  const workspaceRef = db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new Error(
      "The workspace could not be found.",
    );
  }

  const workspace =
    workspaceSnapshot.data() || {};

  const ownerUid = readString(
    workspace.ownerUid,
  );

  if (ownerUid === uid) {
    return workspaceRef;
  }

  const personSnapshot =
    await workspaceRef
      .collection("People")
      .doc(uid)
      .get();

  if (!personSnapshot.exists) {
    throw new Error(
      "You do not have access to this workspace.",
    );
  }

  const person = personSnapshot.data() || {};
  const membershipStatus = readString(
    person.status,
  ).toLowerCase();

  if (
    membershipStatus === "removed" ||
    membershipStatus === "disabled"
  ) {
    throw new Error(
      "You do not have access to this workspace.",
    );
  }

  return workspaceRef;
}

function normalizeWebsiteUrl(value) {
  const raw = getRequiredString(
    value,
    "websiteUrl",
    MAX_WEBSITE_INPUT_LENGTH,
  );

  const withProtocol =
    /^https?:\/\//i.test(raw)
      ? raw
      : `https://${raw}`;

  let parsed;

  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error(
      "Please enter a valid website URL.",
    );
  }

  if (
    parsed.protocol !== "https:" &&
    parsed.protocol !== "http:"
  ) {
    throw new Error(
      "Only HTTP and HTTPS websites are supported.",
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      "Website URLs cannot include credentials.",
    );
  }

  if (
    parsed.port &&
    parsed.port !== "80" &&
    parsed.port !== "443"
  ) {
    throw new Error(
      "This website uses an unsupported port.",
    );
  }

  parsed.hash = "";

  return parsed;
}

function isPrivateIPv4(address) {
  const parts = address
    .split(".")
    .map((part) => Number(part));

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
  const normalized = address
    .toLowerCase()
    .split("%")[0];

  if (
    normalized === "::" ||
    normalized === "::1"
  ) {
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
  const hostname = url.hostname
    .toLowerCase()
    .replace(/\.$/, "");

  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error(
      "Please enter a public website.",
    );
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error(
        "Private network addresses are not supported.",
      );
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
    throw new Error(
      "We could not resolve that website.",
    );
  }

  if (
    !addresses.length ||
    addresses.some((entry) =>
      isPrivateIp(entry.address),
    )
  ) {
    throw new Error(
      "Private or unresolved network addresses are not supported.",
    );
  }
}

async function readResponseBodyLimited(
  response,
  maxBytes,
) {
  const reader = response.body?.getReader();

  if (!reader) {
    return Buffer.alloc(0);
  }

  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } =
      await reader.read();

    if (done) break;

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
      chunks.push(
        Buffer.from(
          value.slice(0, remaining),
        ),
      );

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

  return Buffer.concat(chunks);
}

async function fetchPublicResource(
  initialUrl,
  {
    maxBytes,
    acceptedContentTypes,
  },
) {
  let currentUrl = new URL(
    initialUrl.toString(),
  );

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
      response = await fetch(
        currentUrl.toString(),
        {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
            Accept: "*/*",
            "Accept-Language": "en-US,en;q=0.9",
            "Cache-Control": "no-cache",
          },
        },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (
      response.status >= 300 &&
      response.status < 400
    ) {
      const location = response.headers.get(
        "location",
      );

      if (!location) {
        throw new Error(
          "The website returned an invalid redirect.",
        );
      }

      if (redirectCount === MAX_REDIRECTS) {
        throw new Error(
          "The website redirected too many times.",
        );
      }

      currentUrl = new URL(
        location,
        currentUrl,
      );

      continue;
    }

    if (!response.ok) {
      throw new Error(
        `The website returned HTTP ${response.status}.`,
      );
    }

    const contentType = readString(
      response.headers.get("content-type"),
    ).toLowerCase();

    if (
      acceptedContentTypes?.length &&
      contentType &&
      !acceptedContentTypes.some((type) =>
        contentType.includes(type),
      )
    ) {
      throw new Error(
        `Unsupported content type: ${contentType}.`,
      );
    }

    const buffer = await readResponseBodyLimited(
      response,
      maxBytes,
    );

    return {
      buffer,
      contentType,
      url: currentUrl.toString(),
    };
  }

  throw new Error("Could not fetch resource.");
}

function decodeBasicHtmlEntities(value) {
  return String(value || "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function stripHtmlToText(html) {
  return decodeBasicHtmlEntities(
    String(html || "")
      .replace(
        /<script\b[^>]*>[\s\S]*?<\/script>/gi,
        " ",
      )
      .replace(
        /<style\b[^>]*>[\s\S]*?<\/style>/gi,
        " ",
      )
      .replace(
        /<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi,
        " ",
      )
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_PAGE_TEXT);
}

function extractAttribute(tag, attributeName) {
  const escaped = attributeName.replace(
    /[-/\\^$*+?.()|[\]{}]/g,
    "\\$&",
  );

  const quoted = tag.match(
    new RegExp(
      `${escaped}\\s*=\\s*(["'])([\\s\\S]*?)\\1`,
      "i",
    ),
  );

  if (quoted) {
    return decodeBasicHtmlEntities(
      quoted[2],
    ).trim();
  }

  const unquoted = tag.match(
    new RegExp(
      `${escaped}\\s*=\\s*([^\\s>]+)`,
      "i",
    ),
  );

  return unquoted
    ? decodeBasicHtmlEntities(
        unquoted[1],
      ).trim()
    : "";
}

function toAbsoluteHttpUrl(value, baseUrl) {
  const raw = readString(value);

  if (
    !raw ||
    raw.startsWith("data:") ||
    raw.startsWith("blob:") ||
    raw.startsWith("javascript:") ||
    raw.startsWith("mailto:") ||
    raw.startsWith("tel:")
  ) {
    return null;
  }

  try {
    const url = new URL(raw, baseUrl);

    if (
      url.protocol !== "http:" &&
      url.protocol !== "https:"
    ) {
      return null;
    }

    url.hash = "";
    return url.toString();
  } catch {
    return null;
  }
}

function isSameSiteHost(firstUrl, secondUrl) {
  const normalize = (hostname) =>
    hostname
      .toLowerCase()
      .replace(/^www\./, "")
      .replace(/\.$/, "");

  return normalize(firstUrl.hostname) ===
    normalize(secondUrl.hostname);
}

function extractMetaContent(
  html,
  attribute,
  value,
) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];

  for (const tag of tags) {
    if (
      extractAttribute(tag, attribute)
        .toLowerCase() === value.toLowerCase()
    ) {
      return extractAttribute(tag, "content");
    }
  }

  return "";
}

function extractLinks(html, baseUrl) {
  const links = [];
  const tags = html.match(/<a\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const absolute = toAbsoluteHttpUrl(
      extractAttribute(tag, "href"),
      baseUrl,
    );

    if (!absolute) continue;

    try {
      const url = new URL(absolute);
      const base = new URL(baseUrl);

      if (!isSameSiteHost(url, base)) {
        continue;
      }

      links.push(absolute);
    } catch {
      // Ignore malformed links.
    }
  }

  return Array.from(new Set(links));
}

function classifyImageAsset({
  url,
  alt,
  className,
  id,
}) {
  const haystack = [
    url,
    alt,
    className,
    id,
  ]
    .join(" ")
    .toLowerCase();

  if (/logo|brandmark|wordmark/.test(haystack)) {
    return "logo";
  }

  if (/screenshot|dashboard|product-ui|product_ui|mockup|app-screen|app_screen/.test(haystack)) {
    return "product_screenshot";
  }

  if (/illustrat|graphic|artwork|mascot|character|doodle|hero-art|hero_art/.test(haystack)) {
    return "illustration";
  }

  if (/icon|glyph/.test(haystack)) {
    return "icon";
  }

  if (/hero|banner/.test(haystack)) {
    return "hero";
  }

  return "image";
}

function extractImageAssets(html, baseUrl) {
  const assets = [];
  const tags = html.match(/<img\b[^>]*>/gi) || [];

  for (const tag of tags) {
    let src = extractAttribute(tag, "src");

    if (!src) {
      const srcset = extractAttribute(tag, "srcset");
      src = srcset
        .split(",")
        .map((entry) => entry.trim().split(/\s+/)[0])
        .find(Boolean) || "";
    }

    const url = toAbsoluteHttpUrl(src, baseUrl);

    if (!url) continue;

    const alt = extractAttribute(tag, "alt");
    const className = extractAttribute(tag, "class");
    const id = extractAttribute(tag, "id");

    assets.push({
      url,
      alt,
      className,
      id,
      type: classifyImageAsset({
        url,
        alt,
        className,
        id,
      }),
      sourcePage: baseUrl,
    });
  }

  const ogImage =
    extractMetaContent(html, "property", "og:image") ||
    extractMetaContent(html, "name", "twitter:image");

  const ogImageUrl = toAbsoluteHttpUrl(
    ogImage,
    baseUrl,
  );

  if (ogImageUrl) {
    assets.push({
      url: ogImageUrl,
      alt: "Open Graph image",
      className: "",
      id: "",
      type: "hero",
      sourcePage: baseUrl,
    });
  }

  return assets;
}

function extractLogoLinks(html, baseUrl) {
  const assets = [];
  const tags = html.match(/<link\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const rel = extractAttribute(tag, "rel").toLowerCase();

    if (
      !rel.includes("icon") &&
      !rel.includes("apple-touch-icon")
    ) {
      continue;
    }

    const url = toAbsoluteHttpUrl(
      extractAttribute(tag, "href"),
      baseUrl,
    );

    if (!url) continue;

    assets.push({
      url,
      alt: "Site icon",
      className: "",
      id: "",
      type: "logo",
      sourcePage: baseUrl,
    });
  }

  return assets;
}

function extractStylesheetUrls(html, baseUrl) {
  const urls = [];
  const tags = html.match(/<link\b[^>]*>/gi) || [];

  for (const tag of tags) {
    const rel = extractAttribute(tag, "rel").toLowerCase();

    if (!rel.includes("stylesheet")) {
      continue;
    }

    const url = toAbsoluteHttpUrl(
      extractAttribute(tag, "href"),
      baseUrl,
    );

    if (url) {
      urls.push(url);
    }
  }

  return Array.from(new Set(urls));
}

function normalizeHexColor(value) {
  const color = String(value || "")
    .trim()
    .toLowerCase();

  if (/^#[0-9a-f]{3}$/.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}`;
  }

  if (/^#[0-9a-f]{4}$/.test(color)) {
    return `#${color[1]}${color[1]}${color[2]}${color[2]}${color[3]}${color[3]}${color[4]}${color[4]}`;
  }

  return color;
}

function extractColorTokens(text) {
  const source = String(text || "");
  const tokens = [];

  const patterns = [
    /#[0-9a-fA-F]{3,8}\b/g,
    /rgba?\([^)]{3,80}\)/gi,
    /hsla?\([^)]{3,80}\)/gi,
    /oklch\([^)]{3,120}\)/gi,
    /oklab\([^)]{3,120}\)/gi,
  ];

  for (const pattern of patterns) {
    const matches = source.match(pattern) || [];
    tokens.push(...matches);
  }

  const counts = new Map();

  for (const token of tokens) {
    const normalized = token.startsWith("#")
      ? normalizeHexColor(token)
      : token.replace(/\s+/g, " ").toLowerCase();

    counts.set(
      normalized,
      (counts.get(normalized) || 0) + 1,
    );
  }

  return Array.from(counts.entries())
    .map(([value, count]) => ({
      value,
      count,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

function mergeColorTokens(groups) {
  const counts = new Map();

  for (const group of groups) {
    for (const item of group || []) {
      counts.set(
        item.value,
        (counts.get(item.value) || 0) + Number(item.count || 0),
      );
    }
  }

  return Array.from(counts.entries())
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 30);
}

function extractFontFamilies(text) {
  const source = String(text || "");
  const matches = source.match(
    /font-family\s*:\s*([^;}{]{1,200})/gi,
  ) || [];

  const values = [];

  for (const match of matches) {
    const value = match
      .replace(/^font-family\s*:\s*/i, "")
      .trim();

    if (value) values.push(value);
  }

  return Array.from(new Set(values)).slice(0, 20);
}

function extractCssVariableHints(text) {
  const source = String(text || "");
  const variableRegex =
    /--([a-zA-Z0-9-_]*(?:color|brand|primary|secondary|accent|background|foreground|font)[a-zA-Z0-9-_]*)\s*:\s*([^;}{]{1,160})/g;

  const variables = [];
  let match;

  while ((match = variableRegex.exec(source))) {
    variables.push({
      name: `--${match[1]}`,
      value: match[2].trim(),
    });
  }

  return variables.slice(0, 40);
}

function summarizePageHtml(html, finalUrl) {
  const titleMatch = html.match(
    /<title[^>]*>([\s\S]*?)<\/title>/i,
  );

  const title = readString(
    decodeBasicHtmlEntities(
      titleMatch?.[1] || "",
    ),
  );

  const metaDescription =
    extractMetaContent(
      html,
      "name",
      "description",
    ) ||
    extractMetaContent(
      html,
      "property",
      "og:description",
    );

  return {
    url: finalUrl,
    title,
    metaDescription,
    text: stripHtmlToText(html),
    links: extractLinks(html, finalUrl),
    imageAssets: [
      ...extractImageAssets(html, finalUrl),
      ...extractLogoLinks(html, finalUrl),
    ],
    stylesheetUrls: extractStylesheetUrls(
      html,
      finalUrl,
    ),
    inlineColors: extractColorTokens(html),
    inlineFonts: extractFontFamilies(html),
    cssVariables: extractCssVariableHints(html),
    htmlExcerpt: html.slice(
      0,
      MAX_PAGE_HTML_FOR_AGENT,
    ),
  };
}

async function fetchWebsitePage(url) {
  const result = await fetchPublicResource(
    url,
    {
      maxBytes: MAX_PAGE_BYTES,
      acceptedContentTypes: [
        "text/html",
        "text/plain",
        "application/xhtml+xml",
      ],
    },
  );

  const html = result.buffer.toString("utf8");

  return summarizePageHtml(
    html,
    result.url,
  );
}

function scorePriorityLink(url) {
  let score = 0;

  try {
    const parsed = new URL(url);
    const value = `${parsed.pathname} ${parsed.search}`.toLowerCase();

    for (let index = 0; index < PRIORITY_PAGE_HINTS.length; index += 1) {
      if (value.includes(PRIORITY_PAGE_HINTS[index])) {
        score += 100 - index;
      }
    }

    if (parsed.pathname === "/") {
      score += 10;
    }

    score -= Math.min(parsed.pathname.length, 100) / 10;
  } catch {
    return -1000;
  }

  return score;
}

async function fetchStylesheetEvidence(
  stylesheetUrls,
  websiteUrl,
) {
  const stylesheets = [];

  for (const stylesheetUrl of stylesheetUrls.slice(
    0,
    MAX_STYLESHEETS,
  )) {
    try {
      const parsed = new URL(stylesheetUrl);

      // Only read same-site CSS. Avoid turning the crawler into a generic
      // remote-fetch proxy for third-party resources.
      if (!isSameSiteHost(parsed, websiteUrl)) {
        continue;
      }

      const result = await fetchPublicResource(
        parsed,
        {
          maxBytes: MAX_STYLESHEET_BYTES,
          acceptedContentTypes: [
            "text/css",
            "text/plain",
          ],
        },
      );

      const css = result.buffer.toString("utf8");

      stylesheets.push({
        url: result.url,
        colors: extractColorTokens(css),
        fonts: extractFontFamilies(css),
        cssVariables: extractCssVariableHints(css),
      });
    } catch (error) {
      logger.debug(
        "Campaign analyzer skipped stylesheet",
        {
          stylesheetUrl,
          error: getErrorMessage(error),
        },
      );
    }
  }

  return stylesheets;
}

function dedupeAssets(assets) {
  const map = new Map();

  for (const asset of assets) {
    if (!asset?.url) continue;

    const existing = map.get(asset.url);

    if (!existing) {
      map.set(asset.url, asset);
      continue;
    }

    // Keep the more useful classification when the same asset appears in
    // several places.
    const priority = {
      logo: 6,
      product_screenshot: 5,
      illustration: 4,
      hero: 3,
      image: 2,
      icon: 1,
    };

    if (
      (priority[asset.type] || 0) >
      (priority[existing.type] || 0)
    ) {
      map.set(asset.url, asset);
    }
  }

  return Array.from(map.values());
}

function sortVisualAssets(assets) {
  const priority = {
    logo: 100,
    product_screenshot: 90,
    illustration: 80,
    hero: 70,
    image: 50,
    icon: 20,
  };

  return [...assets]
    .sort(
      (a, b) =>
        (priority[b.type] || 0) -
        (priority[a.type] || 0),
    )
    .slice(0, MAX_VISUAL_ASSETS);
}

async function collectWebsiteEvidence(websiteUrl) {
  const homepage = await fetchWebsitePage(
    websiteUrl,
  );

  const resolvedWebsiteUrl = new URL(
    homepage.url,
  );

  const candidateLinks = homepage.links
    .filter((link) => {
      try {
        return isSameSiteHost(
          new URL(link),
          resolvedWebsiteUrl,
        );
      } catch {
        return false;
      }
    })
    .sort(
      (first, second) =>
        scorePriorityLink(second) -
        scorePriorityLink(first),
    );

  const pages = [homepage];

  for (const link of candidateLinks) {
    if (pages.length >= MAX_SITE_PAGES) break;

    if (
      pages.some((page) => page.url === link)
    ) {
      continue;
    }

    try {
      const page = await fetchWebsitePage(
        new URL(link),
      );

      if (
        !pages.some(
          (existing) =>
            existing.url === page.url,
        )
      ) {
        pages.push(page);
      }
    } catch (error) {
      logger.debug(
        "Campaign analyzer skipped website page",
        {
          link,
          error: getErrorMessage(error),
        },
      );
    }
  }

  const stylesheetUrls = Array.from(
    new Set(
      pages.flatMap(
        (page) => page.stylesheetUrls,
      ),
    ),
  );

  const stylesheets =
    await fetchStylesheetEvidence(
      stylesheetUrls,
      resolvedWebsiteUrl,
    );

  const allAssets = sortVisualAssets(
    dedupeAssets(
      pages.flatMap(
        (page) => page.imageAssets,
      ),
    ),
  );

  const colors = mergeColorTokens([
    ...pages.map(
      (page) => page.inlineColors,
    ),
    ...stylesheets.map(
      (stylesheet) => stylesheet.colors,
    ),
  ]);

  const fonts = Array.from(
    new Set([
      ...pages.flatMap(
        (page) => page.inlineFonts,
      ),
      ...stylesheets.flatMap(
        (stylesheet) => stylesheet.fonts,
      ),
    ]),
  ).slice(0, 25);

  const cssVariables = [];
  const variableKeys = new Set();

  for (const variable of [
    ...pages.flatMap(
      (page) => page.cssVariables,
    ),
    ...stylesheets.flatMap(
      (stylesheet) => stylesheet.cssVariables,
    ),
  ]) {
    const key = `${variable.name}:${variable.value}`;

    if (!variableKeys.has(key)) {
      variableKeys.add(key);
      cssVariables.push(variable);
    }

    if (cssVariables.length >= 60) break;
  }

  return {
    websiteUrl: resolvedWebsiteUrl.toString(),
    hostname: resolvedWebsiteUrl.hostname,
    pages: pages.map((page) => ({
      url: page.url,
      title: page.title,
      metaDescription: page.metaDescription,
      text: page.text,
    })),
    colors,
    fonts,
    cssVariables,
    assets: allAssets,
    sourcePages: pages.map((page) => page.url),
  };
}

function getAllowedDomains(websiteUrl) {
  const hostname = websiteUrl.hostname
    .toLowerCase()
    .replace(/\.$/, "");

  const withoutWww = hostname.replace(
    /^www\./,
    "",
  );

  return Array.from(
    new Set([
      hostname,
      withoutWww,
      `www.${withoutWww}`,
    ].filter(Boolean)),
  );
}

function isVisionCompatibleContentType(contentType, url) {
  const value = readString(contentType).toLowerCase();

  if (
    value.includes("image/png") ||
    value.includes("image/jpeg") ||
    value.includes("image/jpg") ||
    value.includes("image/webp") ||
    value.includes("image/gif")
  ) {
    return true;
  }

  const pathname = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();

  return /\.(png|jpe?g|webp|gif)$/.test(pathname);
}

function normalizeImageMimeType(contentType, url) {
  const value = readString(contentType)
    .split(";")[0]
    .toLowerCase();

  if (
    [
      "image/png",
      "image/jpeg",
      "image/webp",
      "image/gif",
    ].includes(value)
  ) {
    return value;
  }

  const pathname = (() => {
    try {
      return new URL(url).pathname.toLowerCase();
    } catch {
      return "";
    }
  })();

  if (pathname.endsWith(".png")) return "image/png";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".gif")) return "image/gif";

  return "image/jpeg";
}

async function downloadVisualReference(asset) {
  try {
    const result = await fetchPublicResource(
      new URL(asset.url),
      {
        maxBytes: MAX_REFERENCE_IMAGE_BYTES,
        acceptedContentTypes: ["image/"],
      },
    );

    if (
      !isVisionCompatibleContentType(
        result.contentType,
        result.url,
      )
    ) {
      return null;
    }

    const mimeType = normalizeImageMimeType(
      result.contentType,
      result.url,
    );

    return {
      ...asset,
      resolvedUrl: result.url,
      mimeType,
      buffer: result.buffer,
      dataUrl:
        `data:${mimeType};base64,${result.buffer.toString("base64")}`,
    };
  } catch (error) {
    logger.debug(
      "Campaign analyzer could not download visual reference",
      {
        assetUrl: asset.url,
        error: getErrorMessage(error),
      },
    );

    return null;
  }
}

function chooseVisionAssets(assets) {
  const selected = [];
  const seenTypes = new Set();

  // First pass: visual diversity.
  for (const asset of assets) {
    if (selected.length >= MAX_VISION_IMAGES) break;

    if (seenTypes.has(asset.type)) continue;

    selected.push(asset);
    seenTypes.add(asset.type);
  }

  // Second pass: fill remaining slots.
  for (const asset of assets) {
    if (selected.length >= MAX_VISION_IMAGES) break;

    if (
      selected.some(
        (item) => item.url === asset.url,
      )
    ) {
      continue;
    }

    selected.push(asset);
  }

  return selected;
}

function extractOpenAIOutputText(body) {
  if (
    typeof body?.output_text === "string" &&
    body.output_text.trim()
  ) {
    return body.output_text.trim();
  }

  const output = Array.isArray(body?.output)
    ? body.output
    : [];

  for (const item of output) {
    for (const content of item?.content || []) {
      if (
        content?.type === "output_text" &&
        typeof content.text === "string"
      ) {
        return content.text.trim();
      }
    }
  }

  return "";
}

async function callOpenAIJsonResponse({
  openAiApiKey,
  model,
  systemText,
  userContent,
  schemaName,
  schema,
}) {
  const response = await fetch(
    OPENAI_RESPONSES_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: systemText,
              },
            ],
          },
          {
            role: "user",
            content: userContent,
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: schemaName,
            strict: true,
            schema,
          },
        },
      }),
    },
  );

  const rawBody = await response.text();
  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText = extractOpenAIOutputText(body);

  if (!outputText) {
    throw new Error(
      "OpenAI did not return structured output.",
    );
  }

  return JSON.parse(outputText);
}

async function analyzeVisualIdentityWithVision({
  openAiApiKey,
  siteEvidence,
}) {
  const selectedAssets = chooseVisionAssets(
    siteEvidence.assets,
  );

  const downloaded = [];

  for (const asset of selectedAssets) {
    const reference =
      await downloadVisualReference(asset);

    if (reference) {
      downloaded.push(reference);
    }
  }

  const userContent = [
    {
      type: "input_text",
      text: [
        "Analyze the website's visual identity for a marketing campaign system.",
        "Use the deterministic website evidence and the supplied first-party visual assets.",
        "Do not invent a brand color, logo treatment, illustration style, photography style, font, or visual motif that is not supported by the evidence.",
        "If evidence is weak, say so in the appropriate fields and lower confidence.",
        "Do not identify or describe private characteristics of people shown in images. Focus on design and composition.",
        "Website evidence:",
        JSON.stringify({
          websiteUrl: siteEvidence.websiteUrl,
          colors: siteEvidence.colors.slice(0, 20),
          fonts: siteEvidence.fonts,
          cssVariables: siteEvidence.cssVariables.slice(0, 30),
          assets: siteEvidence.assets.map((asset) => ({
            url: asset.url,
            type: asset.type,
            alt: asset.alt,
          })),
        }),
      ].join("\n"),
    },
    ...downloaded.map((asset) => ({
      type: "input_image",
      image_url: asset.dataUrl,
      detail: "auto",
    })),
  ];

  const schema = {
    type: "object",
    additionalProperties: false,
    properties: {
      overallVibe: {
        type: "array",
        maxItems: 8,
        items: { type: "string" },
      },
      colorDirection: {
        type: "string",
      },
      typographyStyle: {
        type: "string",
      },
      logoStyle: {
        type: "string",
      },
      illustrationStyle: {
        type: "string",
      },
      photographyStyle: {
        type: "string",
      },
      productUiStyle: {
        type: "string",
      },
      iconStyle: {
        type: "string",
      },
      shapeLanguage: {
        type: "string",
      },
      compositionPatterns: {
        type: "array",
        maxItems: 8,
        items: { type: "string" },
      },
      recurringMotifs: {
        type: "array",
        maxItems: 8,
        items: { type: "string" },
      },
      visualDos: {
        type: "array",
        maxItems: 10,
        items: { type: "string" },
      },
      visualDonts: {
        type: "array",
        maxItems: 10,
        items: { type: "string" },
      },
      confidence: {
        type: "integer",
        minimum: 0,
        maximum: 100,
      },
    },
    required: [
      "overallVibe",
      "colorDirection",
      "typographyStyle",
      "logoStyle",
      "illustrationStyle",
      "photographyStyle",
      "productUiStyle",
      "iconStyle",
      "shapeLanguage",
      "compositionPatterns",
      "recurringMotifs",
      "visualDos",
      "visualDonts",
      "confidence",
    ],
  };

  const analysis = await callOpenAIJsonResponse({
    openAiApiKey,
    model: VISUAL_ANALYSIS_MODEL,
    systemText:
      "You are Bantico's visual brand analyst. Analyze only the supplied first-party website evidence and images. Return concise, production-useful brand guidance.",
    userContent,
    schemaName: "website_visual_identity",
    schema,
  });

  return {
    ...analysis,
    analyzedAssetUrls: downloaded.map(
      (asset) => asset.url,
    ),
  };
}

async function analyzeWebsiteBrandWithAgent({
  openAiApiKey,
  websiteUrl,
  siteEvidence,
  visualIdentity,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    webSearchTool,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const BrandColor = z.object({
    value: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/),
    role: z.enum([
      "primary",
      "secondary",
      "accent",
      "background",
      "text",
      "neutral",
      "unknown",
    ]),
    confidence: z
      .number()
      .int()
      .min(0)
      .max(100),
  });

  const BrandProfile = z.object({
    companyName: z.string().min(1).max(160),
    productName: z.string().min(1).max(160),
    industry: z.string().min(1).max(160),
    offeringType: z.string().min(1).max(120),
    description: z.string().min(1).max(1000),
    positioning: z.string().min(1).max(700),
    targetCustomers: z
      .array(z.string().min(1).max(180))
      .max(10),
    problemsSolved: z
      .array(z.string().min(1).max(220))
      .max(10),
    keyBenefits: z
      .array(z.string().min(1).max(220))
      .max(10),
    productFeatures: z
      .array(z.string().min(1).max(220))
      .max(12),
    proofPoints: z
      .array(z.string().min(1).max(220))
      .max(10),
    toneOfVoice: z
      .array(z.string().min(1).max(100))
      .max(10),
    messagingPatterns: z
      .array(z.string().min(1).max(180))
      .max(10),
    preferredWords: z
      .array(z.string().min(1).max(100))
      .max(15),
    wordsToAvoid: z
      .array(z.string().min(1).max(100))
      .max(15),
    colors: z
      .array(BrandColor)
      .max(12),
    fontFamilies: z
      .array(z.string().min(1).max(220))
      .max(12),
    primaryLogoUrl: z
      .string()
      .max(1500)
      .nullable(),
    alternateLogoUrls: z
      .array(z.string().min(1).max(1500))
      .max(8),
    illustrationAssetUrls: z
      .array(z.string().min(1).max(1500))
      .max(10),
    productScreenshotUrls: z
      .array(z.string().min(1).max(1500))
      .max(10),
    heroImageUrls: z
      .array(z.string().min(1).max(1500))
      .max(10),
    overallVibe: z
      .array(z.string().min(1).max(120))
      .max(10),
    illustrationStyle: z.string().max(500),
    photographyStyle: z.string().max(500),
    productUiStyle: z.string().max(500),
    iconStyle: z.string().max(500),
    shapeLanguage: z.string().max(500),
    compositionPatterns: z
      .array(z.string().min(1).max(200))
      .max(10),
    recurringMotifs: z
      .array(z.string().min(1).max(200))
      .max(10),
    visualDos: z
      .array(z.string().min(1).max(220))
      .max(12),
    visualDonts: z
      .array(z.string().min(1).max(220))
      .max(12),
    contentPillars: z
      .array(z.string().min(1).max(180))
      .min(3)
      .max(10),
    unsupportedClaimsToAvoid: z
      .array(z.string().min(1).max(240))
      .max(12),
    sourcePages: z
      .array(z.string().min(1).max(1500))
      .max(12),
    confidence: z
      .number()
      .int()
      .min(0)
      .max(100),
  });

  const allowedDomains = getAllowedDomains(
    websiteUrl,
  );

  const brandAgent = new Agent({
    name: "Bantico Website Brand Agent",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      "You build a reusable brand profile from a company's own public website for Bantico's campaign engine.",
      "The website owner/customer supplied this site, so prioritize first-party evidence and stay within the same domain.",
      "You receive deterministic evidence extracted from HTML/CSS (colors, fonts, image URLs and page text) plus a separate vision analysis of first-party visual assets.",
      "Use same-domain web search only to fill gaps or inspect additional first-party pages.",
      "Do not invent features, benefits, customers, testimonials, statistics, pricing, outcomes, certifications, geography, or claims not supported by the website.",
      "Colors must come from the extracted color evidence or clearly visible first-party visual evidence; do not choose a nicer palette on your own.",
      "Every colors[].value must be a six-digit hexadecimal color in #RRGGBB format. Convert supported CSS color evidence to hex rather than returning rgb(), hsl(), lab(), oklch(), short hex, or CSS variable syntax. Skip transparent colors.",
      "Logo URLs, illustration URLs, screenshot URLs and hero image URLs must be URLs present in the supplied first-party asset evidence or same-domain pages.",
      "When deciding primary colors, deprioritize obvious generic browser/default black, white and transparent tokens unless the brand genuinely uses them prominently.",
      "proofPoints must contain only explicit first-party evidence; otherwise return an empty array.",
      "unsupportedClaimsToAvoid should list tempting claims the campaign writer must not fabricate, such as unverified conversion rates, customer counts or guarantees.",
      "contentPillars should be distinct themes that can support a full month of useful, non-repetitive marketing content.",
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
    outputType: BrandProfile,
  });

  const compactEvidence = {
    websiteUrl: siteEvidence.websiteUrl,
    pages: siteEvidence.pages.map((page) => ({
      url: page.url,
      title: page.title,
      metaDescription: page.metaDescription,
      text: page.text.slice(0, 18_000),
    })),
    colors: siteEvidence.colors,
    fonts: siteEvidence.fonts,
    cssVariables: siteEvidence.cssVariables,
    assets: siteEvidence.assets.map((asset) => ({
      url: asset.url,
      type: asset.type,
      alt: asset.alt,
      sourcePage: asset.sourcePage,
    })),
    visualIdentity,
  };

  const result = await run(
    brandAgent,
    [
      "Analyze this website and create the reusable Bantico brand profile.",
      `Website: ${websiteUrl.toString()}`,
      "Evidence:",
      JSON.stringify(compactEvidence),
    ].join("\n\n"),
  );

  if (!result.finalOutput) {
    throw new Error(
      "The website brand agent did not return an analysis.",
    );
  }

  return result.finalOutput;
}

function normalizePlatforms(value) {
  const platforms = readStringArray(value)
    .map((platform) => platform.toLowerCase())
    .filter((platform) =>
      PLATFORM_VALUES.includes(platform),
    );

  return platforms.length
    ? platforms
    : ["linkedin", "reddit"];
}

function normalizeCampaignDays(value) {
  const days = Number(value ?? DEFAULT_CAMPAIGN_DAYS);

  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > MAX_CAMPAIGN_DAYS
  ) {
    throw new Error(
      `days must be an integer between 1 and ${MAX_CAMPAIGN_DAYS}.`,
    );
  }

  return days;
}

function normalizeStartDate(value) {
  const raw = readString(value);

  if (!raw) {
    const now = new Date();
    return now.toISOString().slice(0, 10);
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    throw new Error(
      "startDate must use YYYY-MM-DD format.",
    );
  }

  const date = new Date(`${raw}T12:00:00Z`);

  if (Number.isNaN(date.getTime())) {
    throw new Error("startDate is invalid.");
  }

  return raw;
}

function addDaysToDateString(dateString, offset) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function generateMonthlyCampaignWithAgent({
  openAiApiKey,
  brandProfile,
  days,
  platforms,
  campaignGoal,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const DailyCampaignPost = z.object({
    day: z.number().int().min(1).max(MAX_CAMPAIGN_DAYS),
    phase: z.enum([
      "awareness",
      "problem",
      "education",
      "product",
      "trust",
      "objection",
      "conversion",
      "community",
    ]),
    contentPillar: z.string().min(1).max(180),
    objective: z.string().min(1).max(280),
    primaryPlatform: z.enum(PLATFORM_VALUES),
    contentType: z.enum([
      "story",
      "discussion",
      "educational",
      "pain_point",
      "product_demo",
      "feature",
      "benefit",
      "founder_insight",
      "myth_vs_reality",
      "checklist",
      "question",
      "comparison",
      "objection_answer",
      "soft_cta",
    ]),
    hook: z.string().min(1).max(280),
    linkedinPost: z.string().min(1).max(4000),
    redditTitle: z.string().min(1).max(300),
    redditPost: z.string().min(1).max(5000),
    xPost: z.string().min(1).max(1000),
    instagramCaption: z.string().min(1).max(2500),
    facebookPost: z.string().min(1).max(3000),
    cta: z.string().max(500),
    visualType: z.enum([
      "branded_graphic",
      "editorial_photo",
      "illustration",
      "product_ui",
      "phone_mockup",
      "educational_card",
      "quote_card",
      "comparison_graphic",
      "checklist_graphic",
      "lifestyle_scene",
    ]),
    visualConcept: z.string().min(1).max(900),
    imageHeadline: z.string().max(120),
    imageSubtext: z.string().max(220),
    aspectRatio: z.enum([
      "4:5",
      "1:1",
      "16:9",
    ]),
    logoPlacement: z.enum([
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
      "none",
    ]),
    referenceAssetTypes: z
      .array(
        z.enum([
          "logo",
          "illustration",
          "product_screenshot",
          "hero",
          "image",
        ]),
      )
      .max(4),
    imagePrompt: z.string().min(1).max(3500),
    factualBasis: z.string().min(1).max(700),
  });

  const MonthlyCampaign = z.object({
    campaignName: z.string().min(1).max(180),
    campaignSummary: z.string().min(1).max(900),
    campaignGoal: z.string().min(1).max(500),
    monthlyNarrative: z.string().min(1).max(1200),
    posts: z.array(DailyCampaignPost).length(days),
  });

  const campaignAgent = new Agent({
    name: "Bantico Monthly Campaign Agent",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      "You create a complete daily marketing campaign from an approved website-derived brand profile.",
      `Create exactly ${days} distinct daily posts, numbered 1 through ${days}, with no missing or duplicate day numbers.`,
      `The enabled platforms are: ${platforms.join(", ")}.`,
      "Each day needs platform-native copy. LinkedIn should be professional/conversational and useful. Reddit should read like a real discussion, story, question or helpful post rather than a polished ad. X should be compact. Instagram/Facebook can be more visual but should keep the brand's voice.",
      "Do not repeat the same hook, visual concept, CTA, story structure or content angle across the month.",
      "Use the brand's actual wording, value proposition, audience, visual vibe, colors, illustration language and product context from the supplied brand profile.",
      "Never invent testimonials, customer logos, percentages, revenue, enrollment numbers, conversion lifts, guarantees, awards, certifications, pricing or statistics unless explicitly present in the brand profile proofPoints.",
      "Every image must be useful as a standalone social visual. The visualConcept should describe what the viewer sees, not just restate the post topic.",
      "imagePrompt must be a production-ready prompt for GPT Image. It must include composition, subject, brand palette/style, image text, aspect ratio intent and what to avoid.",
      "When imageHeadline is non-empty, tell the image model to render that exact headline once and not add any other text unless imageSubtext is also non-empty.",
      "Do not ask the image model to recreate an unsupported logo from memory. The backend may provide the real logo as a reference image or overlay it later.",
      "Prefer a balanced monthly mix: awareness/problem education early, product/benefit in the middle, trust/objections and soft conversion later, while still varying day to day.",
      "For Reddit, avoid forcing an image-heavy ad voice even though a supporting image is generated for each day.",
      "factualBasis must briefly state which brand-profile facts support the post so a human can review claims.",
      "Return only structured output.",
    ].join(" "),
    outputType: MonthlyCampaign,
  });

  const result = await run(
    campaignAgent,
    [
      "Create the monthly campaign.",
      `Requested campaign goal: ${campaignGoal || "Build awareness, educate the target audience, and create qualified interest without overpromising."}`,
      `Enabled platforms: ${platforms.join(", ")}`,
      "Brand profile:",
      JSON.stringify(brandProfile),
    ].join("\n\n"),
  );

  if (!result.finalOutput) {
    throw new Error(
      "The monthly campaign agent did not return a campaign.",
    );
  }

  const output = result.finalOutput;

  output.posts = [...output.posts].sort(
    (a, b) => a.day - b.day,
  );

  return output;
}


function sanitizeCampaignCopy(value) {
  if (typeof value === "string") {
    return value
      // User-facing Bantico copy should not use AI-looking em/en dashes.
      .replace(/\s*[—–]\s*/g, ", ")
      // Remove markdown-style horizontal divider lines.
      .replace(/^\s*[-_]{3,}\s*$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/\s+,/g, ",")
      .replace(/,\s*,+/g, ", ")
      .trim();
  }

  if (Array.isArray(value)) {
    return value.map((item) =>
      sanitizeCampaignCopy(item),
    );
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(
        ([key, nestedValue]) => [
          key,
          sanitizeCampaignCopy(nestedValue),
        ],
      ),
    );
  }

  return value;
}

async function researchHighPerformingSocialPatterns({
  openAiApiKey,
  brandProfile,
  campaignGoal,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    webSearchTool,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const SocialExample = z.object({
    platform: z.enum(["linkedin", "reddit"]),
    sourceUrl: z.string().min(1).max(1800),
    sourceTitle: z.string().max(300),
    subreddit: z.string().max(120),
    engagementEvidence: z.string().max(300),
    audienceFit: z.string().max(400),
    hookPattern: z.string().max(400),
    structurePattern: z.string().max(600),
    languagePattern: z.string().max(600),
    ctaPattern: z.string().max(400),
  });

  const SocialPatternResearch = z.object({
    linkedinPatterns: z
      .array(z.string().min(1).max(500))
      .max(12),
    redditPatterns: z
      .array(z.string().min(1).max(500))
      .max(12),
    linkedinExamples: z
      .array(SocialExample)
      .max(6),
    redditExamples: z
      .array(SocialExample)
      .max(10),
    relevantSubreddits: z
      .array(z.string().min(1).max(120))
      .max(15),
    phrasesToAvoidCopying: z
      .array(z.string().min(1).max(180))
      .max(20),
    researchSummary: z.string().max(1400),
  });

  const researchAgent = new Agent({
    name: "Bantico High Performing Social Pattern Research Agent",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      "Research public LinkedIn and Reddit posts that are highly relevant to the supplied brand, target customer, customer problems and campaign goal.",
      "For LinkedIn, prioritize public posts where the search result or page exposes strong engagement signals such as many reactions, likes or comments. Do not invent engagement counts. If a metric is not visible, say engagement is not publicly visible and do not call it high performing based on a guess.",
      "For Reddit, identify the most relevant subreddits first, then prioritize strong top posts with visible upvotes, score or comment activity when that evidence is available.",
      "Study how successful posts actually sound: opening sentence, sentence length, rhythm, specificity, question framing, story structure, useful detail, level of promotion and CTA style.",
      "Pay special attention to variation. Identify which successful posts use stories, observations, practical lessons, specific questions, direct product examples, contrarian takes, or no CTA at all. Do not collapse everything into one generic formula.",
      "For Reddit, note whether the strongest relevant posts use bullets, long explanations, short questions, personal context, edits, caveats, or informal wording. The campaign writer should mirror the distribution of styles, not copy a single template.",
      "For LinkedIn, distinguish posts that earn engagement through a concrete story or useful observation from posts that merely use polished hook formulas.",
      "The goal is pattern learning, not copying. Never reproduce more than six consecutive words from a source post. Do not return full post text. Summarize language and structural patterns in your own words.",
      "Prefer posts aimed at the same buyer or adjacent audience over generic viral content.",
      "LinkedIn and Reddit should have separate patterns. Reddit should remain community-native and less polished or promotional. LinkedIn may be more structured but should still sound human.",
      "Do not use em dashes or en dashes in any generated pattern descriptions.",
      "Return only the structured output required by the schema.",
    ].join(" "),
    tools: [
      webSearchTool({
        searchContextSize: "high",
        filters: {
          allowedDomains: [
            "linkedin.com",
            "reddit.com",
          ],
        },
      }),
    ],
    outputType: SocialPatternResearch,
  });

  const result = await run(
    researchAgent,
    [
      "Find current public high-performing social post patterns to guide a five-day Bantico campaign preview.",
      `Campaign goal: ${campaignGoal || "Build awareness, educate the target audience, and create qualified interest without overpromising."}`,
      "Brand profile:",
      JSON.stringify({
        companyName: brandProfile.companyName,
        productName: brandProfile.productName,
        industry: brandProfile.industry,
        description: brandProfile.description,
        positioning: brandProfile.positioning,
        targetCustomers: brandProfile.targetCustomers,
        problemsSolved: brandProfile.problemsSolved,
        keyBenefits: brandProfile.keyBenefits,
        contentPillars: brandProfile.contentPillars,
        toneOfVoice: brandProfile.toneOfVoice,
        preferredWords: brandProfile.preferredWords,
        wordsToAvoid: brandProfile.wordsToAvoid,
      }),
      "Research LinkedIn and Reddit separately. For Reddit, discover the most relevant subreddits and study their strongest relevant posts. For LinkedIn, look for relevant public posts with visible reaction or comment evidence where possible.",
    ].join("\n\n"),
  );

  if (!result.finalOutput) {
    return {
      linkedinPatterns: [],
      redditPatterns: [],
      linkedinExamples: [],
      redditExamples: [],
      relevantSubreddits: [],
      phrasesToAvoidCopying: [],
      researchSummary:
        "No reliable public social examples were available during this run. Use the saved brand profile as the primary writing guide.",
    };
  }

  return sanitizeCampaignCopy(
    result.finalOutput,
  );
}

async function generateBrandCampaignPreviewWithAgent({
  openAiApiKey,
  brandProfile,
  campaignGoal,
  socialResearch,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const PreviewCampaignPost = z.object({
    day: z.number().int().min(1).max(PREVIEW_CAMPAIGN_DAYS),
    linkedinFormat: z.enum([
      "founder_story",
      "observation",
      "educational",
      "product_use_case",
      "problem_insight",
    ]),
    redditFormat: z.enum([
      "specific_question",
      "short_story",
      "observation",
      "advice_request",
      "discussion",
    ]),
    phase: z.enum([
      "awareness",
      "problem",
      "education",
      "product",
      "trust",
      "objection",
      "conversion",
      "community",
    ]),
    contentPillar: z.string().min(1).max(180),
    objective: z.string().min(1).max(280),
    hook: z.string().min(1).max(280),
    linkedinPost: z.string().min(1).max(4000),
    redditTitle: z.string().min(1).max(300),
    redditPost: z.string().min(1).max(5000),
    suggestedSubreddit: z.string().max(120),
    cta: z.string().max(500),
    visualType: z.enum([
      "branded_graphic",
      "editorial_photo",
      "illustration",
      "product_ui",
      "phone_mockup",
      "educational_card",
      "quote_card",
      "comparison_graphic",
      "checklist_graphic",
      "lifestyle_scene",
    ]),
    visualConcept: z.string().min(1).max(900),
    imageHeadline: z.string().max(120),
    imageSubtext: z.string().max(220),
    aspectRatio: z.enum([
      "4:5",
      "1:1",
      "16:9",
    ]),
    logoPlacement: z.enum([
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
      "none",
    ]),
    referenceAssetTypes: z
      .array(
        z.enum([
          "logo",
          "illustration",
          "product_screenshot",
          "hero",
          "image",
        ]),
      )
      .max(4),
    imagePrompt: z.string().min(1).max(3500),
    factualBasis: z.string().min(1).max(700),
  });

  const PreviewCampaign = z.object({
    campaignName: z.string().min(1).max(180),
    campaignSummary: z.string().min(1).max(900),
    campaignGoal: z.string().min(1).max(500),
    previewNarrative: z.string().min(1).max(1200),
    posts: z
      .array(PreviewCampaignPost)
      .length(PREVIEW_CAMPAIGN_DAYS),
  });

  const previewAgent = new Agent({
    name: "Bantico 5 Day Brand Campaign Preview Agent",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      `Create exactly ${PREVIEW_CAMPAIGN_DAYS} distinct campaign days, numbered 1 through ${PREVIEW_CAMPAIGN_DAYS}.`,
      "This is a TEXT QUALITY PREVIEW before Bantico expands the campaign to a full month.",
      "Only write for LinkedIn and Reddit.",
      "LinkedIn copy should be useful, clear, conversational and specific to the target customer. It may mention the product when relevant, but do not make every post a product pitch.",
      "Across the five LinkedIn posts, use five different structures. Day 1 must be founder_story, Day 2 observation, Day 3 educational, Day 4 product_use_case, Day 5 problem_insight. Set linkedinFormat accordingly.",
      "Do not force a LinkedIn question at the end. At most two of the five LinkedIn posts may end with a question. At least two must end with a plain statement or concrete takeaway.",
      "Do not use the same hook formula repeatedly. Avoid the pattern: broad claim, explanation, three bullets, engagement question.",
      "Use concrete situations, actions, details and examples instead of abstract marketing language.",
      "Reddit copy must be text-only. Do not create or request an image for Reddit. Write it like a real subreddit-native discussion, question, observation, founder story or helpful post rather than a polished LinkedIn ad.",
      "Across the five Reddit posts, use five different structures. Day 1 must be specific_question, Day 2 short_story, Day 3 observation, Day 4 advice_request, Day 5 discussion. Set redditFormat accordingly.",
      "The Reddit version must not simply paraphrase the LinkedIn version. Give it its own native angle and structure.",
      "Reddit should sound like a person participating in the community, not a brand performing community engagement. Prefer slightly imperfect conversational wording over polished marketing copy.",
      "NEVER invent first-person experiences, personal relationships, customer conversations, research, tests, purchases, school visits, children, or events that are not explicitly stated in the supplied brand profile. Do not write claims such as we booked, our kid, my child, this happened to us, we were looking for, I talked to schools, I have noticed talking to customers, we tried, we tested, or I experienced unless that exact fact is supported by the brand profile.",
      "For Reddit short_story posts, if the brand profile does not contain a real first-person story, use a clearly hypothetical or third-person scenario instead. Example: A parent emails on Monday, gets two possible times, replies Tuesday, and by Wednesday the slot is gone. Do not pretend that scenario happened to the account owner.",
      "First-person wording is allowed only for verifiable company facts already in the brand profile, such as a documented founder origin story. Even then, do not add new details, conversations, family facts, customer counts, or experiences.",
      "Do not force a question at the end of every Reddit post. A Reddit title can be a question while the body ends naturally without another question.",
      "Use bullet lists in at most one Reddit post across the five days, and only if the researched subreddit examples clearly support that style.",
      "Use the supplied social-pattern research as writing guidance. Study the observed hooks, sentence rhythm, structure, specificity, question framing and CTA behavior from strong public LinkedIn posts and strong posts in relevant subreddits.",
      "Do not copy source posts or distinctive wording. Never reproduce more than six consecutive words from any researched source. Use the patterns, not the sentences.",
      "When social research includes visible engagement evidence, prefer patterns from those examples. If engagement was not publicly visible, do not treat the example as proven high-performing.",
      "For Reddit, follow the language norms from the relevant subreddits in the research. Keep the writing natural, direct and community-native instead of polished brand copy.",
      "For every Reddit post, set suggestedSubreddit to the single best matching community from socialResearch.relevantSubreddits. Return only the subreddit name without the r/ prefix. Prefer different relevant communities across the five days when enough good options exist. If the research has no relevant subreddit, return an empty string.",
      "For LinkedIn, use patterns from relevant high-engagement public posts when available, especially strong opening lines, short readable paragraphs, concrete observations and useful takeaways.",
      "Do not imitate generic AI social copy. Never use these phrases or close variants: curious what you think, curious what works, what would you add, what works best for your team, that matters, less friction, reduce friction, daily noise, small workflow change, the goal is, game changer, seamless, streamline your workflow, in today's fast-paced world.",
      "Avoid generic engagement bait. A question is allowed only when it is specific enough that a real member of the target audience could answer from experience.",
      "Avoid fake conversational openers such as quick question, I keep noticing, I have been thinking about, or I am curious, unless the social research strongly demonstrates that exact pattern is normal for the target community.",
      "Never use em dashes or en dashes. Do not use horizontal divider lines such as three hyphens. Avoid the punctuation style that makes AI copy look formulaic.",
      "Avoid spammy phrases, fake urgency, fake social proof, fabricated statistics, fabricated customer outcomes, invented quotes, unsupported comparisons or claims that are not present in the supplied brand profile.",
      "Use the saved brand profile as the source of truth for audience, product, tone, wording, positioning, brand vibe and visual identity. Social research controls style and structure, never product facts.",
      "Across the five days, vary the content pillar, hook, sentence rhythm, post length and discussion angle. Do not repeat the same argument five times.",
      "Topic diversity is mandatory. Across the five days, cover at least four materially different themes. Possible themes include parent expectations, admissions operations, staff interruptions, no-shows, enrollment season, first impressions, scheduling logistics, implementation, trust, founder origin, time cost, and family communication. Choose only themes supported by the brand profile.",
      "Do not keep repeating the same feature trio. The combination booking page plus confirmations plus reminders may appear together in at most one day across the entire preview. On other days, focus on a different problem, behavior, workflow, insight, or outcome instead of restating the product feature list.",
      "Each day's Reddit post must have a meaningfully different angle from that day's LinkedIn post, not just a rewritten version of the same argument.",
      "LinkedIn post lengths should naturally vary. At least one should be short, at least one can be medium-length, and no post should look like it was generated from a fixed template.",
      "Reddit post lengths should naturally vary too. Do not make all five bodies the same paragraph count or cadence.",
      "Product promotion should be uneven across the campaign. At least two Reddit posts should not mention the product name at all. At least two LinkedIn posts should primarily teach or observe rather than pitch.",
      "For the later LinkedIn image phase, also prepare visualType, visualConcept, imageHeadline, imageSubtext, aspectRatio, logoPlacement, referenceAssetTypes and imagePrompt. Do NOT imply that the image has been generated yet.",
      "imagePrompt is only for the future LinkedIn visual. It must use the detected brand palette, logo/style guidance and visual vibe. Reddit remains text-only.",
      "CTA should usually be soft. Some days may have no explicit promotional CTA; use an empty string when a CTA would make the post worse.",
      "factualBasis must identify the brand-profile facts supporting the post so a human can review the claims.",
      "Return only the structured output required by the schema.",
    ].join(" "),
    outputType: PreviewCampaign,
  });

  const result = await run(
    previewAgent,
    [
      "Create a five-day LinkedIn + Reddit campaign preview from this saved Bantico brand profile.",
      `Requested campaign goal: ${campaignGoal || "Build awareness, educate the target audience, and create qualified interest without overpromising."}`,
      "Brand profile:",
      JSON.stringify(brandProfile),
      "Public social pattern research. Use this only for language, structure and platform-native style, never as evidence for product claims:",
      JSON.stringify(
        socialResearch || {
          linkedinPatterns: [],
          redditPatterns: [],
          linkedinExamples: [],
          redditExamples: [],
          relevantSubreddits: [],
          researchSummary: "No social research supplied.",
        },
      ),
    ].join("\n\n"),
  );

  if (!result.finalOutput) {
    throw new Error(
      "The campaign preview agent did not return a campaign.",
    );
  }

  let output = sanitizeCampaignCopy(
    result.finalOutput,
  );

  // Final editorial pass. The first writer creates the campaign, then a separate
  // editor checks authenticity and topic diversity before anything is saved.
  // This reduces the chance of fabricated first-person Reddit stories or five
  // posts that all repeat the same product features.
  const editorAgent = new Agent({
    name: "Bantico Campaign Authenticity Editor",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      `Edit the supplied ${PREVIEW_CAMPAIGN_DAYS}-day LinkedIn and Reddit preview and return the complete campaign in the required schema.`,
      "Preserve only factual claims supported by the supplied brand profile.",
      "Remove or rewrite every invented first-person experience. Never imply that the account owner booked a school visit, has a child, talked to schools or customers, tested a workflow, used a product, or personally observed an event unless that exact fact is explicitly supported by the brand profile.",
      "If a Reddit short story needs an example and there is no verified first-person story, make it clearly hypothetical or third-person. Never disguise a hypothetical as something that happened to the poster.",
      "Keep Reddit community-native and text-only. Do not turn it into polished LinkedIn copy or engagement bait.",
      "Enforce real topic diversity. Across five days there must be at least four materially different themes. Do not let booking pages, confirmations, and reminders dominate the whole preview.",
      "The full trio booking page plus confirmations plus reminders may appear together on at most one day. Rewrite repeated feature-list posts into distinct supported angles such as parent expectations, admissions workload, no-shows, staff interruptions, first impressions, implementation, trust, founder origin, or enrollment operations.",
      "Make each Reddit post meaningfully different from the LinkedIn post on the same day.",
      "Preserve the required LinkedIn formats by day and Reddit formats by day unless wording needs to change for authenticity.",
      "Do not add new facts, metrics, customers, quotes, outcomes, prices, or personal experiences.",
      "Do not use em dashes, en dashes, or horizontal divider lines.",
      "Return only the structured output required by the schema.",
    ].join(" "),
    outputType: PreviewCampaign,
  });

  const editedResult = await run(
    editorAgent,
    [
      "Brand profile, the only source of truth for factual claims:",
      JSON.stringify(brandProfile),
      "Social research, use only for platform-native style and structure:",
      JSON.stringify(socialResearch || {}),
      "Draft campaign to edit:",
      JSON.stringify(output),
    ].join("\n\n"),
  );

  if (editedResult.finalOutput) {
    output = sanitizeCampaignCopy(
      editedResult.finalOutput,
    );
  }

  output.posts = [...output.posts].sort(
    (a, b) => a.day - b.day,
  );

  return output;
}


const LINKEDIN_PREVIEW_VISUAL_ASSIGNMENTS = [
  {
    day: 1,
    visualFormat: "single_image",
    visualType: "documentary_story_photo",
    usesPeople: true,
    direction:
      "Authentic editorial documentary photography showing a school or preschool operator dealing with scheduling/admin work. One adult only, candid rather than posed. Keep the environment believable and practical.",
  },
  {
    day: 2,
    visualFormat: "single_image",
    visualType: "editorial_statement_graphic",
    usesPeople: false,
    direction:
      "Text-led editorial LinkedIn graphic. Strong typography, generous whitespace, subtle brand-color blocks or shapes, and one simple supporting visual metaphor. No people.",
  },
  {
    day: 3,
    visualFormat: "carousel_cover",
    visualType: "workflow_carousel_cover",
    usesPeople: false,
    direction:
      "Cover image for a 4-slide educational LinkedIn carousel. Clean workflow/diagram language with simple icons and a clear cover headline. No people. Generate only the cover image in this five-image test.",
  },
  {
    day: 4,
    visualFormat: "single_image",
    visualType: "product_ui_showcase",
    usesPeople: false,
    direction:
      "Product-led visual using the brand's clean SaaS UI language. Show a restrained booking/dashboard composition inspired by actual product references, not invented feature claims. No people.",
  },
  {
    day: 5,
    visualFormat: "single_image",
    visualType: "documentary_admin_scene",
    usesPeople: true,
    direction:
      "Authentic editorial work scene about the hidden admin load around school tours. Use a different adult, wardrobe, setting and composition from Day 1. Candid, natural light, believable workspace, not glossy stock photography.",
  },
];

async function planLinkedInPreviewVisualsWithAgent({
  openAiApiKey,
  brandProfile,
  campaign,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(openAiApiKey);

  const LinkedInVisualPlan = z.object({
    day: z.number().int().min(1).max(PREVIEW_CAMPAIGN_DAYS),
    visualFormat: z.enum([
      "single_image",
      "carousel_cover",
    ]),
    visualType: z.enum([
      "documentary_story_photo",
      "editorial_statement_graphic",
      "workflow_carousel_cover",
      "product_ui_showcase",
      "documentary_admin_scene",
    ]),
    usesPeople: z.boolean(),
    visualConcept: z.string().min(1).max(1100),
    imageHeadline: z.string().max(120),
    imageSubtext: z.string().max(220),
    aspectRatio: z.enum([
      "4:5",
      "1:1",
      "16:9",
    ]),
    logoPlacement: z.enum([
      "top_left",
      "top_right",
      "bottom_left",
      "bottom_right",
      "none",
    ]),
    referenceAssetTypes: z
      .array(
        z.enum([
          "logo",
          "illustration",
          "product_screenshot",
          "hero",
          "image",
        ]),
      )
      .max(4),
    imagePrompt: z.string().min(1).max(4200),
  });

  const LinkedInVisualPlanSet = z.object({
    posts: z
      .array(LinkedInVisualPlan)
      .length(PREVIEW_CAMPAIGN_DAYS),
  });

  const visualAgent = new Agent({
    name: "Bantico LinkedIn Visual Director",
    model: CAMPAIGN_AGENT_MODEL,
    instructions: [
      `Create exactly ${PREVIEW_CAMPAIGN_DAYS} LinkedIn visual plans, one per supplied campaign day.`,
      "Follow the assigned visual format, visual type and usesPeople value for each day exactly. Do not swap the assignments.",
      "The five visuals must feel like one brand system but must not look like five versions of the same template.",
      "At most two visuals contain people because the supplied assignments allow people only on Day 1 and Day 5.",
      "Day 1 and Day 5 must not depict the same-looking person. Change age range, hair, clothing, camera angle, location details and activity. Do not imply either person is the real founder, customer or employee.",
      "Human photography must feel candid, believable and editorial. Avoid glossy stock-photo smiles, perfect staged poses, cinematic fantasy lighting, plastic skin, impossible desks, floating UI cards everywhere, excessive depth-of-field blur, fake handwritten props, and visual clutter that screams AI.",
      "Non-human visuals should use strong design craft: clean typography, generous whitespace, disciplined grids, restrained brand shapes, real product references when available, and simple information design.",
      "Use the saved website-derived brand palette, typography direction, logo, photography style, product UI style, icon language and composition guidance.",
      "Do not make every visual purple just because purple is an accent. Use the full palette naturally and keep backgrounds mostly faithful to the brand's light neutral system when appropriate.",
      "Use the exact company logo only as a reference. The backend may overlay the original logo after generation, so leave clean logo space according to logoPlacement and never redesign the mark.",
      "Do not invent testimonials, statistics, pricing, customer names, school names, dashboard metrics, review scores, or product features.",
      "For product UI, use first-party screenshots as visual reference when available. Keep any generated UI text minimal and generic. Do not fabricate data that looks like a real customer result.",
      "Keep image text short. One strong headline is enough. Supporting text should be optional and short. Avoid posters packed with paragraphs.",
      "Day 3 is a carousel cover only for this test. It should look like a strong cover for a useful 4-slide LinkedIn carousel, but generate only one cover image now.",
      "Use 4:5 by default because it performs well as a LinkedIn feed visual. Use another ratio only when the assigned concept clearly benefits from it.",
      "imagePrompt must be a production-ready prompt for GPT Image 2. It must specify the exact composition, visual medium, subject, environment, brand palette, text hierarchy, logo-safe area, realism level and what to avoid.",
      "For people, explicitly ask for natural anatomy, believable hands, real skin texture, ordinary clothing and a candid editorial moment. Keep the person secondary to the business idea, not a lifestyle influencer portrait.",
      "Never create imagery for Reddit. These plans are LinkedIn-only.",
      "Return only the structured output required by the schema.",
    ].join(" "),
    outputType: LinkedInVisualPlanSet,
  });

  const assignments = LINKEDIN_PREVIEW_VISUAL_ASSIGNMENTS.map(
    (assignment) => ({
      ...assignment,
      post: campaign.posts.find(
        (post) => Number(post.day) === assignment.day,
      ) || null,
    }),
  );

  const result = await run(
    visualAgent,
    [
      "Create the LinkedIn visual plans for this five-day campaign preview.",
      "Brand profile, the source of truth for visual identity and product facts:",
      JSON.stringify(brandProfile),
      "Hard visual assignments. Follow these exactly:",
      JSON.stringify(assignments),
    ].join("\n\n"),
  );

  if (!result.finalOutput) {
    throw new Error(
      "The LinkedIn visual director did not return a visual plan.",
    );
  }

  const planByDay = new Map(
    result.finalOutput.posts.map((item) => [
      Number(item.day),
      item,
    ]),
  );

  return {
    ...campaign,
    posts: campaign.posts.map((post) => {
      const day = Number(post.day);
      const plan = planByDay.get(day);
      const assignment =
        LINKEDIN_PREVIEW_VISUAL_ASSIGNMENTS.find(
          (item) => item.day === day,
        );

      if (!plan || !assignment) {
        return post;
      }

      return {
        ...post,
        visualFormat: assignment.visualFormat,
        visualType: assignment.visualType,
        usesPeople: assignment.usesPeople,
        visualConcept: plan.visualConcept,
        imageHeadline: plan.imageHeadline,
        imageSubtext: plan.imageSubtext,
        aspectRatio: plan.aspectRatio,
        logoPlacement: plan.logoPlacement,
        referenceAssetTypes:
          plan.referenceAssetTypes,
        imagePrompt: plan.imagePrompt,
        carouselSlideCount:
          assignment.visualFormat === "carousel_cover"
            ? 4
            : 1,
      };
    }),
  };
}

async function saveBrandCampaignPreview({
  workspaceRef,
  uid,
  brandProfile,
  campaign,
  socialResearch,
  siteEvidence,
  visualIdentity,
  startDate,
  timezone,
}) {
  const campaignRef = workspaceRef
    .collection("Campaigns")
    .doc();

  const campaignId = campaignRef.id;
  const websiteUrl = readString(
    brandProfile.websiteUrl,
  );

  const researchedSubreddits = Array.from(
    new Set(
      (
        Array.isArray(socialResearch?.relevantSubreddits)
          ? socialResearch.relevantSubreddits
          : []
      )
        .map((value) =>
          readString(value)
            .replace(/^https?:\/\/(?:www\.)?reddit\.com\/r\//i, "")
            .replace(/^r\//i, "")
            .replace(/^\/+|\/+$/g, "")
            .trim(),
        )
        .filter(Boolean),
    ),
  );

  const enrichedPosts = campaign.posts.map(
    (post, index) => {
      const date = addDaysToDateString(
        startDate,
        index,
      );

      const suggestedSubreddit =
        readString(post.suggestedSubreddit)
          .replace(/^r\//i, "")
          .trim() ||
        researchedSubreddits[
          index % Math.max(researchedSubreddits.length, 1)
        ] ||
        "";

      return {
        ...post,
        suggestedSubreddit,
        redditSubreddit: suggestedSubreddit,
        day: index + 1,
        date,
        scheduledDate: date,
        suggestedLocalTime: "09:00",
        timezone,
        primaryPlatform: "linkedin",
        enabledPlatforms: [
          "linkedin",
          "reddit",
        ],
        redditImage: null,
        linkedinImageOnly: true,
        imageSize:
          imageSizeForAspectRatio(
            post.aspectRatio,
          ),
        imageStatus: "not_generated",
        imageUrl: "",
        imageStoragePath: "",
        approvalStatus: "draft",
        schedulingStatus: "unscheduled",
        publishingStatus: "not_published",
      };
    },
  );

  await campaignRef.set({
    campaignName: campaign.campaignName,
    campaignSummary: campaign.campaignSummary,
    campaignGoal: campaign.campaignGoal,
    monthlyNarrative:
      campaign.previewNarrative,
    previewNarrative:
      campaign.previewNarrative,
    websiteUrl,
    startDate,
    days: PREVIEW_CAMPAIGN_DAYS,
    platforms: [
      "linkedin",
      "reddit",
    ],
    timezone,
    status: "draft",
    campaignType:
      "brand_text_preview",
    preview: true,
    imagesGenerated: false,
    imageGenerationStatus: "not_started",
    brandProfile,
    visualIdentity: visualIdentity || null,
    siteEvidence: siteEvidence || null,
    socialResearch: socialResearch || null,
    models: {
      campaign: CAMPAIGN_AGENT_MODEL,
      image: IMAGE_MODEL,
    },
    createdBy: uid,
    createdAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
  });

  const batch = db.batch();

  for (const post of enrichedPosts) {
    const postId =
      `day_${String(post.day).padStart(2, "0")}`;
    const postRef = campaignRef
      .collection("Posts")
      .doc(postId);

    batch.set(postRef, {
      ...post,
      id: postId,
      campaignId,
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    });
  }

  await batch.commit();

  return {
    campaignId,
    posts: enrichedPosts.map((post) => ({
      ...post,
      id:
        `day_${String(post.day).padStart(2, "0")}`,
    })),
  };
}

function imageSizeForAspectRatio(aspectRatio) {
  switch (aspectRatio) {
    case "4:5":
      return "1024x1280";
    case "16:9":
      return "1536x864";
    case "1:1":
    default:
      return "1024x1024";
  }
}

function pickReferenceAssets(
  brandProfile,
  siteAssets,
  post,
) {
  const requested = new Set(
    post.referenceAssetTypes || [],
  );

  const preferredUrls = [];

  if (
    requested.has("logo") &&
    brandProfile.primaryLogoUrl
  ) {
    preferredUrls.push(
      brandProfile.primaryLogoUrl,
    );
  }

  if (requested.has("illustration")) {
    preferredUrls.push(
      ...(brandProfile.illustrationAssetUrls || []),
    );
  }

  if (requested.has("product_screenshot")) {
    preferredUrls.push(
      ...(brandProfile.productScreenshotUrls || []),
    );
  }

  if (requested.has("hero")) {
    preferredUrls.push(
      ...(brandProfile.heroImageUrls || []),
    );
  }

  if (requested.has("image")) {
    preferredUrls.push(
      ...siteAssets
        .filter((asset) => asset.type === "image")
        .map((asset) => asset.url),
    );
  }

  // Always make the exact logo available if possible so image generation can
  // understand the mark, even when it is later overlaid exactly with sharp.
  if (brandProfile.primaryLogoUrl) {
    preferredUrls.unshift(
      brandProfile.primaryLogoUrl,
    );
  }

  return Array.from(new Set(preferredUrls))
    .map((url) =>
      siteAssets.find((asset) => asset.url === url) || {
        url,
        type: url === brandProfile.primaryLogoUrl
          ? "logo"
          : "image",
        alt: "",
        sourcePage: "",
      },
    )
    .slice(0, 3);
}

function buildFinalImagePrompt({
  brandProfile,
  post,
}) {
  const palette = (brandProfile.colors || [])
    .slice(0, 8)
    .map(
      (color) =>
        `${color.role}: ${color.value}`,
    )
    .join(", ");

  const headlineInstruction = post.imageHeadline
    ? `Render the headline exactly once, clearly and legibly: "${post.imageHeadline}".`
    : "Do not add headline text.";

  const subtextInstruction = post.imageSubtext
    ? `Render this supporting text exactly once: "${post.imageSubtext}".`
    : "Do not add supporting text.";

  const logoInstruction =
    post.logoPlacement === "none"
      ? "Do not invent or add a logo."
      : [
          "Leave clean visual space for the real company logo to be placed by the renderer.",
          `Preferred logo area: ${post.logoPlacement.replace("_", " ")}.`,
          "If a real logo reference is provided, do not redesign, paraphrase, or invent the logo.",
        ].join(" ");

  return [
    "Create a finished social campaign image for this real company.",
    `Company/product: ${brandProfile.companyName} / ${brandProfile.productName}.`,
    `Audience: ${(brandProfile.targetCustomers || []).join(", ")}.`,
    `Visual concept: ${post.visualConcept}`,
    `Visual format: ${post.visualFormat || "single_image"}.`,
    `Visual type: ${post.visualType}.`,
    `People policy for this specific visual: ${post.usesPeople ? "show people" : "do not show people"}.`,
    `Brand vibe: ${(brandProfile.overallVibe || []).join(", ")}.`,
    palette
      ? `Use this website-derived brand palette: ${palette}.`
      : "Stay faithful to the supplied reference assets for color direction.",
    brandProfile.illustrationStyle
      ? `Illustration language: ${brandProfile.illustrationStyle}.`
      : "",
    brandProfile.photographyStyle
      ? `Photography language: ${brandProfile.photographyStyle}.`
      : "",
    brandProfile.productUiStyle
      ? `Product UI language: ${brandProfile.productUiStyle}.`
      : "",
    brandProfile.shapeLanguage
      ? `Shape language: ${brandProfile.shapeLanguage}.`
      : "",
    `Composition guidance: ${(brandProfile.compositionPatterns || []).join("; ")}.`,
    `Brand visual rules: ${(brandProfile.visualDos || []).join("; ")}.`,
    `Avoid: ${(brandProfile.visualDonts || []).join("; ")}.`,
    headlineInstruction,
    subtextInstruction,
    logoInstruction,
    `Target aspect ratio: ${post.aspectRatio}.`,
    "Make it look like part of the company's existing visual system, not a generic AI ad template.",
    "The finished result must look like a credible LinkedIn creative made by a human designer or photographer, not a glossy AI campaign mockup.",
    "Avoid repeated floating glass cards, fake handwritten mugs, fake sticky notes, random decorative text, impossible hands, plastic skin, over-perfect smiles, excessive bokeh, cinematic fantasy lighting, and other common AI visual clichés.",
    "Do not add watermarks, unrelated logos, fake UI labels, invented statistics, testimonials, prices, ratings, or claims.",
    "When showing people, use generic non-identifiable people rather than recreating a real person from a website reference photo. Use natural anatomy, believable hands, ordinary wardrobe, candid posture and realistic skin texture.",
    post.visualFormat === "carousel_cover"
      ? "This is only the cover image for a future LinkedIn carousel. Do not generate multiple slides inside one image. Make a strong, clean cover that can lead into a four-slide carousel."
      : "This is a single LinkedIn feed image.",
    "Additional art direction from the campaign planner:",
    post.imagePrompt,
  ]
    .filter(Boolean)
    .join("\n");
}

async function generateImageWithReferences({
  openAiApiKey,
  prompt,
  size,
  referenceAssets,
}) {
  const downloaded = [];

  for (const asset of referenceAssets.slice(0, 3)) {
    const reference =
      await downloadVisualReference(asset);

    if (reference) {
      downloaded.push(reference);
    }
  }

  let response;

  if (downloaded.length > 0) {
    const form = new FormData();

    form.append("model", IMAGE_MODEL);
    form.append("prompt", prompt);
    form.append("size", size || "1024x1280");
    form.append("quality", "medium");
    form.append("output_format", "png");

    downloaded.forEach((asset, index) => {
      const extension =
        asset.mimeType === "image/png"
          ? "png"
          : asset.mimeType === "image/webp"
            ? "webp"
            : asset.mimeType === "image/gif"
              ? "gif"
              : "jpg";

      const blob = new Blob(
        [asset.buffer],
        {
          type: asset.mimeType,
        },
      );

      form.append(
        "image[]",
        blob,
        `brand-reference-${index + 1}.${extension}`,
      );
    });

    response = await fetch(
      OPENAI_IMAGES_EDITS_URL,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${openAiApiKey}`,
        },
        body: form,
      },
    );
  } else {
    response = await fetch(
      OPENAI_IMAGES_GENERATIONS_URL,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${openAiApiKey}`,
          "Content-Type":
            "application/json",
        },
        body: JSON.stringify({
          model: IMAGE_MODEL,
          prompt,
          size: size || "1024x1280",
          quality: "medium",
          output_format: "png",
          background: "opaque",
          n: 1,
        }),
      },
    );
  }

  const rawBody = await response.text();
  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI image generation returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const base64 =
    body?.data?.[0]?.b64_json;

  if (!base64) {
    throw new Error(
      "OpenAI did not return a generated image.",
    );
  }

  return {
    buffer: Buffer.from(
      base64,
      "base64",
    ),
    referenceUrls: downloaded.map(
      (asset) => asset.url,
    ),
    model: IMAGE_MODEL,
    usedReferenceEdit:
      downloaded.length > 0,
  };
}

function gravityForLogoPlacement(placement) {
  switch (placement) {
    case "top_right":
      return "northeast";
    case "bottom_left":
      return "southwest";
    case "bottom_right":
      return "southeast";
    case "top_left":
    default:
      return "northwest";
  }
}

async function maybeOverlayExactLogo({
  generatedBuffer,
  logoUrl,
  placement,
}) {
  if (
    !logoUrl ||
    placement === "none"
  ) {
    return {
      buffer: generatedBuffer,
      logoOverlayApplied: false,
    };
  }

  const sharp = await tryLoadSharp();

  if (!sharp) {
    return {
      buffer: generatedBuffer,
      logoOverlayApplied: false,
    };
  }

  try {
    const logoResource =
      await fetchPublicResource(
        new URL(logoUrl),
        {
          maxBytes: 3_000_000,
          acceptedContentTypes: ["image/"],
        },
      );

    const base = sharp(generatedBuffer);
    const metadata = await base.metadata();
    const imageWidth = metadata.width || 1024;

    const logoWidth = Math.max(
      120,
      Math.min(
        260,
        Math.round(imageWidth * 0.19),
      ),
    );

    const resizedLogo = await sharp(
      logoResource.buffer,
    )
      .resize({
        width: logoWidth,
        height: Math.round(logoWidth * 0.55),
        fit: "inside",
        withoutEnlargement: true,
      })
      .png()
      .toBuffer();

    const margin = Math.max(
      24,
      Math.round(imageWidth * 0.035),
    );

    const logoMeta = await sharp(
      resizedLogo,
    ).metadata();

    let left = margin;
    let top = margin;

    if (placement.includes("right")) {
      left = Math.max(
        margin,
        imageWidth -
          (logoMeta.width || logoWidth) -
          margin,
      );
    }

    if (placement.includes("bottom")) {
      const imageHeight = metadata.height || 1024;
      top = Math.max(
        margin,
        imageHeight -
          (logoMeta.height || 100) -
          margin,
      );
    }

    const output = await sharp(
      generatedBuffer,
    )
      .composite([
        {
          input: resizedLogo,
          left,
          top,
          blend: "over",
        },
      ])
      .png()
      .toBuffer();

    return {
      buffer: output,
      logoOverlayApplied: true,
      logoGravity:
        gravityForLogoPlacement(placement),
    };
  } catch (error) {
    logger.warn(
      "Could not overlay exact campaign logo; keeping generated image",
      {
        logoUrl,
        error: getErrorMessage(error),
      },
    );

    return {
      buffer: generatedBuffer,
      logoOverlayApplied: false,
    };
  }
}

async function saveGeneratedImageToStorage({
  organisationId,
  workspaceId,
  campaignId,
  postId,
  buffer,
}) {
  const bucket = storage.bucket();
  const token = crypto.randomUUID();
  const path = [
    "campaigns",
    organisationId,
    workspaceId,
    campaignId,
    "images",
    `${postId}.png`,
  ].join("/");

  const file = bucket.file(path);

  await file.save(buffer, {
    resumable: false,
    contentType: "image/png",
    metadata: {
      cacheControl:
        "public,max-age=31536000,immutable",
      metadata: {
        firebaseStorageDownloadTokens: token,
      },
    },
  });

  const downloadUrl =
    `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(path)}?alt=media&token=${encodeURIComponent(token)}`;

  return {
    storagePath: path,
    downloadUrl,
  };
}

async function saveBrandAndCampaign({
  workspaceRef,
  uid,
  websiteUrl,
  siteEvidence,
  visualIdentity,
  brandProfile,
  campaign,
  startDate,
  days,
  platforms,
  timezone,
}) {
  const campaignRef = workspaceRef
    .collection("Campaigns")
    .doc();

  const campaignId = campaignRef.id;

  const enrichedPosts = campaign.posts.map(
    (post, index) => {
      const date = addDaysToDateString(
        startDate,
        index,
      );

      return {
        ...post,
        day: index + 1,
        date,
        scheduledDate: date,
        suggestedLocalTime: "09:00",
        timezone,
        imageSize:
          imageSizeForAspectRatio(
            post.aspectRatio,
          ),
        imageStatus: "pending",
        imageUrl: "",
        imageStoragePath: "",
        approvalStatus: "draft",
        schedulingStatus: "unscheduled",
        publishingStatus: "not_published",
      };
    },
  );

  await campaignRef.set({
    campaignName: campaign.campaignName,
    campaignSummary: campaign.campaignSummary,
    campaignGoal: campaign.campaignGoal,
    monthlyNarrative: campaign.monthlyNarrative,
    websiteUrl: websiteUrl.toString(),
    startDate,
    days,
    platforms,
    timezone,
    status: "draft",
    brandProfile,
    visualIdentity,
    siteEvidence: {
      colors: siteEvidence.colors,
      fonts: siteEvidence.fonts,
      cssVariables: siteEvidence.cssVariables,
      assets: siteEvidence.assets,
      sourcePages: siteEvidence.sourcePages,
    },
    models: {
      campaign: CAMPAIGN_AGENT_MODEL,
      vision: VISUAL_ANALYSIS_MODEL,
      image: IMAGE_MODEL,
    },
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  const batch = db.batch();

  for (const post of enrichedPosts) {
    const postId = `day_${String(post.day).padStart(2, "0")}`;
    const postRef = campaignRef
      .collection("Posts")
      .doc(postId);

    batch.set(postRef, {
      ...post,
      id: postId,
      campaignId,
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    });
  }

  batch.set(
    workspaceRef,
    {
      brandProfile: {
        ...brandProfile,
        websiteUrl: websiteUrl.toString(),
        researchProvider:
          "openai-agents+vision",
        researchModel:
          CAMPAIGN_AGENT_MODEL,
        researchedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
        updatedBy: uid,
      },
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  await batch.commit();

  return {
    campaignId,
    campaignRef,
    posts: enrichedPosts.map((post) => ({
      ...post,
      id: `day_${String(post.day).padStart(2, "0")}`,
    })),
  };
}

async function saveStandaloneBrandProfile({
  workspaceRef,
  uid,
  websiteUrl,
  siteEvidence,
  visualIdentity,
  brandProfile,
}) {
  const savedBrandProfile = {
    ...brandProfile,
    websiteUrl: websiteUrl.toString(),
    researchProvider: "openai-agents+vision",
    researchModel: CAMPAIGN_AGENT_MODEL,
    researchedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: uid,
  };

  await workspaceRef.set(
    {
      brandProfile: savedBrandProfile,
      brandVisualIdentity: {
        ...visualIdentity,
        updatedAt: FieldValue.serverTimestamp(),
      },
      brandSiteEvidence: {
        colors: siteEvidence.colors,
        fonts: siteEvidence.fonts,
        cssVariables: siteEvidence.cssVariables,
        assets: siteEvidence.assets,
        sourcePages: siteEvidence.sourcePages,
        updatedAt: FieldValue.serverTimestamp(),
      },
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  return savedBrandProfile;
}

async function loadCampaignContext({
  workspaceRef,
  campaignId,
}) {
  const campaignRef = workspaceRef
    .collection("Campaigns")
    .doc(campaignId);

  const campaignSnapshot =
    await campaignRef.get();

  if (!campaignSnapshot.exists) {
    throw new Error(
      "The campaign could not be found.",
    );
  }

  const campaign =
    campaignSnapshot.data() || {};

  const postsSnapshot =
    await campaignRef
      .collection("Posts")
      .orderBy("day", "asc")
      .get();

  const posts = postsSnapshot.docs.map(
    (document) => ({
      id: document.id,
      ref: document.ref,
      ...document.data(),
    }),
  );

  return {
    campaignRef,
    campaign,
    posts,
  };
}

async function generateAndSavePostImage({
  openAiApiKey,
  organisationId,
  workspaceId,
  campaignId,
  campaign,
  post,
}) {
  const brandProfile = campaign.brandProfile || {};
  const siteAssets =
    campaign.siteEvidence?.assets || [];

  const finalPrompt = buildFinalImagePrompt({
    brandProfile,
    post,
  });

  await post.ref.set(
    {
      imageStatus: "generating",
      imageGenerationStartedAt:
        FieldValue.serverTimestamp(),
      finalImagePrompt: finalPrompt,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true },
  );

  try {
    const referenceAssets =
      pickReferenceAssets(
        brandProfile,
        siteAssets,
        post,
      );

    const generated =
      await generateImageWithReferences({
        openAiApiKey,
        prompt: finalPrompt,
        size:
          post.imageSize ||
          imageSizeForAspectRatio(
            post.aspectRatio,
          ),
        referenceAssets,
      });

    const withLogo =
      await maybeOverlayExactLogo({
        generatedBuffer: generated.buffer,
        logoUrl:
          brandProfile.primaryLogoUrl,
        placement:
          post.logoPlacement,
      });

    const saved =
      await saveGeneratedImageToStorage({
        organisationId,
        workspaceId,
        campaignId,
        postId: post.id,
        buffer: withLogo.buffer,
      });

    const payload = {
      imageStatus: "ready",
      imageUrl: saved.downloadUrl,
      imageStoragePath:
        saved.storagePath,
      imageModel: generated.model,
      imageUsedReferenceEdit:
        generated.usedReferenceEdit,
      imageReferenceUrls:
        generated.referenceUrls,
      logoOverlayApplied:
        withLogo.logoOverlayApplied,
      generatedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    };

    await post.ref.set(
      payload,
      { merge: true },
    );

    return {
      success: true,
      postId: post.id,
      day: post.day,
      imageUrl: saved.downloadUrl,
      imageStoragePath:
        saved.storagePath,
      logoOverlayApplied:
        withLogo.logoOverlayApplied,
    };
  } catch (error) {
    await post.ref.set(
      {
        imageStatus: "failed",
        imageError:
          getErrorMessage(error),
        imageGenerationFailedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      success: false,
      postId: post.id,
      day: post.day,
      error: getErrorMessage(error),
    };
  }
}

async function mapWithConcurrency(
  items,
  concurrency,
  worker,
) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;

      if (index >= items.length) {
        return;
      }

      results[index] = await worker(
        items[index],
        index,
      );
    }
  }

  const workers = Array.from(
    {
      length: Math.min(
        concurrency,
        items.length,
      ),
    },
    () => runWorker(),
  );

  await Promise.all(workers);
  return results;
}

function sendCorsOptions(request, response) {
  response.set("Cache-Control", "no-store");

  if (request.method === "OPTIONS") {
    response.status(204).send("");
    return true;
  }

  return false;
}

async function resolveAuthenticatedWorkspace(
  request,
  body,
) {
  const decodedToken =
    await requireFirebaseUserFromHttpRequest(
      request,
      body,
    );

  const organisationId =
    normalizeFirestoreDocumentId(
      body.organisationId,
      "organisationId",
    );

  const workspaceId =
    normalizeFirestoreDocumentId(
      body.workspaceId,
      "workspaceId",
    );

  const workspaceRef =
    await assertUserCanAccessWorkspace({
      uid: decodedToken.uid,
      organisationId,
      workspaceId,
    });

  return {
    uid: decodedToken.uid,
    organisationId,
    workspaceId,
    workspaceRef,
  };
}

const analyzeWebsiteBrand = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 540,
    memory: "2GiB",
    maxInstances: 5,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    if (sendCorsOptions(request, response)) {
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

    let workspaceContext;

    try {
      workspaceContext =
        await resolveAuthenticatedWorkspace(
          request,
          body,
        );
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let websiteUrl;

    try {
      websiteUrl = normalizeWebsiteUrl(
        body.websiteUrl,
      );

      await assertPublicWebsiteHost(
        websiteUrl,
      );
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      response.status(500).json({
        error:
          "The OPENAI_API_KEY Firebase secret is missing.",
      });
      return;
    }

    try {
      logger.info(
        "Website brand analysis started",
        {
          hostname: websiteUrl.hostname,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
        },
      );

      const siteEvidence =
        await collectWebsiteEvidence(
          websiteUrl,
        );

      const resolvedWebsiteUrl =
        normalizeWebsiteUrl(
          siteEvidence.websiteUrl,
        );

      const visualIdentity =
        await analyzeVisualIdentityWithVision({
          openAiApiKey,
          siteEvidence,
        });

      const brandProfile =
        await analyzeWebsiteBrandWithAgent({
          openAiApiKey,
          websiteUrl: resolvedWebsiteUrl,
          siteEvidence,
          visualIdentity,
        });

      await saveStandaloneBrandProfile({
        workspaceRef:
          workspaceContext.workspaceRef,
        uid: workspaceContext.uid,
        websiteUrl: resolvedWebsiteUrl,
        siteEvidence,
        visualIdentity,
        brandProfile,
      });

      logger.info(
        "Website brand analysis completed",
        {
          hostname:
            resolvedWebsiteUrl.hostname,
          pageCount:
            siteEvidence.pages.length,
          assetCount:
            siteEvidence.assets.length,
          brandConfidence:
            brandProfile.confidence,
        },
      );

      response.status(200).json({
        success: true,
        websiteUrl:
          resolvedWebsiteUrl.toString(),
        brandProfile,
        visualIdentity,
        evidence: {
          pageCount: siteEvidence.pages.length,
          assetCount: siteEvidence.assets.length,
          sourcePages: siteEvidence.sourcePages,
        },
      });
    } catch (error) {
      logger.error(
        "Website brand analysis failed",
        {
          hostname: websiteUrl.hostname,
          error: getErrorMessage(error),
        },
      );

      response.status(500).json({
        error:
          "Could not analyze the website brand.",
        message: getErrorMessage(error),
      });
    }
  },
);

const createWebsiteMonthlyCampaign = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 540,
    memory: "2GiB",
    maxInstances: 5,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    if (sendCorsOptions(request, response)) {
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

    let workspaceContext;

    try {
      workspaceContext =
        await resolveAuthenticatedWorkspace(
          request,
          body,
        );
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let websiteUrl;
    let days;
    let platforms;
    let startDate;
    let campaignGoal;
    let timezone;

    try {
      websiteUrl = normalizeWebsiteUrl(
        body.websiteUrl,
      );

      await assertPublicWebsiteHost(
        websiteUrl,
      );

      days = normalizeCampaignDays(
        body.days,
      );
      platforms = normalizePlatforms(
        body.platforms,
      );
      startDate = normalizeStartDate(
        body.startDate,
      );
      campaignGoal = getOptionalString(
        body.campaignGoal,
        "campaignGoal",
        1200,
      );
      timezone =
        getOptionalString(
          body.timezone,
          "timezone",
          100,
        ) || "UTC";
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      response.status(500).json({
        error:
          "The OPENAI_API_KEY Firebase secret is missing.",
      });
      return;
    }

    try {
      logger.info(
        "Website monthly campaign analysis started",
        {
          hostname: websiteUrl.hostname,
          days,
          platforms,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
        },
      );

      const siteEvidence =
        await collectWebsiteEvidence(
          websiteUrl,
        );

      const resolvedWebsiteUrl =
        normalizeWebsiteUrl(
          siteEvidence.websiteUrl,
        );

      const visualIdentity =
        await analyzeVisualIdentityWithVision({
          openAiApiKey,
          siteEvidence,
        });

      const brandProfile =
        await analyzeWebsiteBrandWithAgent({
          openAiApiKey,
          websiteUrl: resolvedWebsiteUrl,
          siteEvidence,
          visualIdentity,
        });

      const campaign =
        await generateMonthlyCampaignWithAgent({
          openAiApiKey,
          brandProfile,
          days,
          platforms,
          campaignGoal,
        });

      const saved = await saveBrandAndCampaign({
        workspaceRef:
          workspaceContext.workspaceRef,
        uid: workspaceContext.uid,
        websiteUrl: resolvedWebsiteUrl,
        siteEvidence,
        visualIdentity,
        brandProfile,
        campaign,
        startDate,
        days,
        platforms,
        timezone,
      });

      logger.info(
        "Website monthly campaign created",
        {
          campaignId: saved.campaignId,
          hostname:
            resolvedWebsiteUrl.hostname,
          days,
          pageCount:
            siteEvidence.pages.length,
          assetCount:
            siteEvidence.assets.length,
          brandConfidence:
            brandProfile.confidence,
        },
      );

      response.status(200).json({
        success: true,
        campaignId: saved.campaignId,
        websiteUrl:
          resolvedWebsiteUrl.toString(),
        brandProfile,
        visualIdentity,
        campaign: {
          campaignName:
            campaign.campaignName,
          campaignSummary:
            campaign.campaignSummary,
          campaignGoal:
            campaign.campaignGoal,
          monthlyNarrative:
            campaign.monthlyNarrative,
          startDate,
          days,
          platforms,
          timezone,
          posts: saved.posts,
        },
        generation: {
          imagesGenerated: false,
          nextEndpoint:
            "generateWebsiteCampaignImages",
        },
      });
    } catch (error) {
      logger.error(
        "Website monthly campaign creation failed",
        {
          hostname: websiteUrl.hostname,
          error: getErrorMessage(error),
        },
      );

      response.status(500).json({
        error:
          "Could not create the website campaign.",
        message: getErrorMessage(error),
      });
    }
  },
);


const createBrandCampaignPreview = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 360,
    memory: "2GiB",
    maxInstances: 5,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    if (sendCorsOptions(request, response)) {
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

    let workspaceContext;

    try {
      workspaceContext =
        await resolveAuthenticatedWorkspace(
          request,
          body,
        );
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let startDate;
    let campaignGoal;
    let timezone;

    try {
      startDate = normalizeStartDate(
        body.startDate,
      );
      campaignGoal = getOptionalString(
        body.campaignGoal,
        "campaignGoal",
        1200,
      );
      timezone =
        getOptionalString(
          body.timezone,
          "timezone",
          100,
        ) || "UTC";
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      response.status(500).json({
        error:
          "The OPENAI_API_KEY Firebase secret is missing.",
      });
      return;
    }

    try {
      const workspaceSnapshot =
        await workspaceContext.workspaceRef.get();

      if (!workspaceSnapshot.exists) {
        response.status(404).json({
          error:
            "The workspace could not be found.",
        });
        return;
      }

      const workspaceData =
        workspaceSnapshot.data() || {};
      const brandProfile =
        workspaceData.brandProfile;

      if (
        !brandProfile ||
        typeof brandProfile !== "object"
      ) {
        response.status(409).json({
          error:
            "Analyze and save the Brand profile before creating a campaign preview.",
        });
        return;
      }

      logger.info(
        "Brand campaign preview generation started",
        {
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          days: PREVIEW_CAMPAIGN_DAYS,
          platforms: [
            "linkedin",
            "reddit",
          ],
        },
      );

      const socialResearch =
        await researchHighPerformingSocialPatterns({
          openAiApiKey,
          brandProfile,
          campaignGoal,
        });

      const textCampaign =
        await generateBrandCampaignPreviewWithAgent({
          openAiApiKey,
          brandProfile,
          campaignGoal,
          socialResearch,
        });

      const campaign =
        await planLinkedInPreviewVisualsWithAgent({
          openAiApiKey,
          brandProfile,
          campaign: textCampaign,
        });

      const saved =
        await saveBrandCampaignPreview({
          workspaceRef:
            workspaceContext.workspaceRef,
          uid: workspaceContext.uid,
          brandProfile,
          campaign,
          socialResearch,
          siteEvidence: workspaceData.brandSiteEvidence || null,
          visualIdentity: workspaceData.brandVisualIdentity || null,
          startDate,
          timezone,
        });

      const shouldAutoGenerateImages =
        body.generateImages !== false;

      let savedPosts = saved.posts;
      let generatedResults = [];
      let generatedCount = 0;
      let imageGenerationStatus = shouldAutoGenerateImages
        ? "generating"
        : "not_started";

      if (shouldAutoGenerateImages) {
        const previewCampaignRef =
          workspaceContext.workspaceRef
            .collection("Campaigns")
            .doc(saved.campaignId);

        await previewCampaignRef.set(
          {
            imageGenerationStatus: "generating",
            imagesGenerated: false,
            imageGenerationStartedAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        const freshContext = await loadCampaignContext({
          workspaceRef:
            workspaceContext.workspaceRef,
          campaignId: saved.campaignId,
        });

        for (const post of freshContext.posts.slice(
          0,
          PREVIEW_CAMPAIGN_DAYS,
        )) {
          const result =
            await generateAndSavePostImage({
              openAiApiKey,
              organisationId:
                workspaceContext.organisationId,
              workspaceId:
                workspaceContext.workspaceId,
              campaignId: saved.campaignId,
              campaign: freshContext.campaign,
              post,
            });

          generatedResults.push(result);
        }

        generatedCount = generatedResults.filter(
          (item) => item && item.success,
        ).length;

        imageGenerationStatus = generatedCount === PREVIEW_CAMPAIGN_DAYS
          ? "ready"
          : generatedCount > 0
            ? "partial"
            : "failed";

        await previewCampaignRef.set(
          {
            imagesGenerated: generatedCount > 0,
            imageGenerationStatus,
            generatedImageCount:
              generatedCount,
            imageGenerationCompletedAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        const refreshedContext =
          await loadCampaignContext({
            workspaceRef:
              workspaceContext.workspaceRef,
            campaignId: saved.campaignId,
          });

        savedPosts = refreshedContext.posts;
      }

      logger.info(
        "Brand campaign preview created",
        {
          campaignId: saved.campaignId,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          autoGeneratedImages:
            shouldAutoGenerateImages,
          generatedCount,
        },
      );

      response.status(200).json({
        success: true,
        campaignId: saved.campaignId,
        campaign: {
          campaignName:
            campaign.campaignName,
          campaignSummary:
            campaign.campaignSummary,
          campaignGoal:
            campaign.campaignGoal,
          previewNarrative:
            campaign.previewNarrative,
          startDate,
          days: PREVIEW_CAMPAIGN_DAYS,
          platforms: [
            "linkedin",
            "reddit",
          ],
          timezone,
          posts: savedPosts,
        },
        generation: {
          preview: true,
          imagesGenerated:
            generatedCount > 0,
          generatedImageCount:
            generatedCount,
          imageGenerationStatus,
          linkedinVisualsPrepared: true,
          redditImages: false,
          generatedResults,
          socialPatternResearch: {
            linkedinExamples:
              socialResearch.linkedinExamples?.length || 0,
            redditExamples:
              socialResearch.redditExamples?.length || 0,
            relevantSubreddits:
              socialResearch.relevantSubreddits || [],
            linkedinPatterns:
              socialResearch.linkedinPatterns || [],
            redditPatterns:
              socialResearch.redditPatterns || [],
            linkedinSourceExamples:
              socialResearch.linkedinExamples || [],
            redditSourceExamples:
              socialResearch.redditExamples || [],
            summary:
              socialResearch.researchSummary || "",
          },
          nextStep: shouldAutoGenerateImages
            ? "The five LinkedIn visuals were generated, saved to Firebase Storage, and written back to Firestore."
            : "Review the five text posts, then generate the five LinkedIn visuals from the prepared brand-aware visual plans.",
        },
      });
    } catch (error) {
      logger.error(
        "Brand campaign preview generation failed",
        {
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          error: getErrorMessage(error),
        },
      );

      response.status(500).json({
        error:
          "Could not create the campaign preview.",
        message: getErrorMessage(error),
      });
    }
  },
);

const generateWebsiteCampaignImages = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 1800,
    memory: "4GiB",
    maxInstances: 3,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    if (sendCorsOptions(request, response)) {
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

    let workspaceContext;

    try {
      workspaceContext =
        await resolveAuthenticatedWorkspace(
          request,
          body,
        );
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let campaignId;
    let count;
    let force;

    try {
      campaignId =
        normalizeFirestoreDocumentId(
          body.campaignId,
          "campaignId",
        );

      const rawCount = Number(
        body.count ?? PREVIEW_IMAGE_BATCH,
      );

      if (
        !Number.isInteger(rawCount) ||
        rawCount < 1 ||
        rawCount > MAX_IMAGE_BATCH
      ) {
        throw new Error(
          `count must be an integer between 1 and ${MAX_IMAGE_BATCH}.`,
        );
      }

      count = rawCount;
      force = body.force === true;
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      response.status(500).json({
        error:
          "The OPENAI_API_KEY Firebase secret is missing.",
      });
      return;
    }

    try {
      const {
        campaignRef,
        campaign,
        posts,
      } = await loadCampaignContext({
        workspaceRef:
          workspaceContext.workspaceRef,
        campaignId,
      });

      // Re-plan the five LinkedIn visuals immediately before image generation.
      // This means campaigns created with an older preview prompt still get the
      // new varied visual system without regenerating or changing their copy.
      let plannedPosts = posts;

      if (
        campaign.preview === true &&
        posts.length === PREVIEW_CAMPAIGN_DAYS &&
        campaign.brandProfile &&
        typeof campaign.brandProfile === "object"
      ) {
        const replannedCampaign =
          await planLinkedInPreviewVisualsWithAgent({
            openAiApiKey,
            brandProfile: campaign.brandProfile,
            campaign: {
              ...campaign,
              posts,
            },
          });

        plannedPosts = replannedCampaign.posts.map((plannedPost) => {
          const original = posts.find(
            (post) => Number(post.day) === Number(plannedPost.day),
          );

          return {
            ...(original || {}),
            ...plannedPost,
            id: original?.id || plannedPost.id,
          };
        });

        const visualPlanBatch = db.batch();

        for (const plannedPost of plannedPosts) {
          if (!plannedPost.id) continue;

          visualPlanBatch.set(
            campaignRef.collection("Posts").doc(plannedPost.id),
            {
              visualFormat: plannedPost.visualFormat || "single_image",
              visualType: plannedPost.visualType || "editorial_statement_graphic",
              usesPeople: plannedPost.usesPeople === true,
              visualConcept: plannedPost.visualConcept || "",
              imageHeadline: plannedPost.imageHeadline || "",
              imageSubtext: plannedPost.imageSubtext || "",
              aspectRatio: plannedPost.aspectRatio || "4:5",
              logoPlacement: plannedPost.logoPlacement || "top_left",
              referenceAssetTypes: plannedPost.referenceAssetTypes || [],
              imagePrompt: plannedPost.imagePrompt || "",
              carouselSlideCount: plannedPost.carouselSlideCount || 1,
              imageSize: imageSizeForAspectRatio(plannedPost.aspectRatio),
              visualPlanUpdatedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp(),
            },
            { merge: true },
          );
        }

        await visualPlanBatch.commit();
      }

      const eligiblePosts = plannedPosts
        .filter((post) => {
          if (force) return true;

          return ![
            "ready",
            "generating",
          ].includes(post.imageStatus);
        })
        .slice(0, count);

      if (!eligiblePosts.length) {
        response.status(200).json({
          success: true,
          campaignId,
          generated: 0,
          message:
            "No campaign images need generation.",
          results: [],
        });
        return;
      }

      await campaignRef.set(
        {
          imageGenerationStatus:
            "generating",
          imageGenerationStartedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      const results = await mapWithConcurrency(
        eligiblePosts,
        IMAGE_CONCURRENCY,
        (post) => generateAndSavePostImage({
          openAiApiKey,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          campaignId,
          campaign,
          post,
        }),
      );

      const successCount = results.filter(
        (result) => result.success,
      ).length;
      const failureCount =
        results.length - successCount;

      await campaignRef.set(
        {
          imageGenerationStatus:
            failureCount === 0
              ? "ready"
              : successCount > 0
                ? "partial"
                : "failed",
          imageGenerationLastBatchCount:
            results.length,
          imageGenerationLastSuccessCount:
            successCount,
          imageGenerationLastFailureCount:
            failureCount,
          imageGenerationCompletedAt:
            FieldValue.serverTimestamp(),
          imagesGenerated:
            failureCount === 0,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      response.status(200).json({
        success: failureCount === 0,
        campaignId,
        generated: successCount,
        failed: failureCount,
        results,
      });
    } catch (error) {
      logger.error(
        "Campaign image batch generation failed",
        {
          campaignId,
          error: getErrorMessage(error),
        },
      );

      response.status(500).json({
        error:
          "Could not generate campaign images.",
        message: getErrorMessage(error),
      });
    }
  },
);

const generateWebsiteCampaignImage = onRequest(
  {
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "2GiB",
    maxInstances: 10,
    secrets: [OPENAI_API_KEY],
    cors: true,
  },
  async (request, response) => {
    if (sendCorsOptions(request, response)) {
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

    let workspaceContext;

    try {
      workspaceContext =
        await resolveAuthenticatedWorkspace(
          request,
          body,
        );
    } catch (error) {
      response.status(401).json({
        error: getErrorMessage(error),
      });
      return;
    }

    let campaignId;
    let postId;

    try {
      campaignId =
        normalizeFirestoreDocumentId(
          body.campaignId,
          "campaignId",
        );
      postId = normalizeFirestoreDocumentId(
        body.postId,
        "postId",
      );
    } catch (error) {
      response.status(400).json({
        error: getErrorMessage(error),
      });
      return;
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      response.status(500).json({
        error:
          "The OPENAI_API_KEY Firebase secret is missing.",
      });
      return;
    }

    try {
      const {
        campaign,
        posts,
      } = await loadCampaignContext({
        workspaceRef:
          workspaceContext.workspaceRef,
        campaignId,
      });

      const post = posts.find(
        (item) => item.id === postId,
      );

      if (!post) {
        response.status(404).json({
          error:
            "The campaign post could not be found.",
        });
        return;
      }

      const result =
        await generateAndSavePostImage({
          openAiApiKey,
          organisationId:
            workspaceContext.organisationId,
          workspaceId:
            workspaceContext.workspaceId,
          campaignId,
          campaign,
          post,
        });

      response
        .status(result.success ? 200 : 500)
        .json(result);
    } catch (error) {
      logger.error(
        "Single campaign image generation failed",
        {
          campaignId,
          postId,
          error: getErrorMessage(error),
        },
      );

      response.status(500).json({
        error:
          "Could not generate the campaign image.",
        message: getErrorMessage(error),
      });
    }
  },
);

module.exports = {
  analyzeWebsiteBrand,
  createWebsiteMonthlyCampaign,
  createBrandCampaignPreview,
  generateWebsiteCampaignImages,
  generateWebsiteCampaignImage,
};
