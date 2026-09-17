"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const dns = require("node:dns").promises;
const net = require("node:net");

const {
  ZERNIO_API_KEY,
  OPENAI_API_KEY,
  cleanString,
  getRequiredString,
  getOptionalString,
  assertWorkspaceAccess,
  normalizeWorkspaceBusinessProfile,
  businessProfileHasContext,
  businessProfileToPrompt,
  resolveCurrentZernioRedditAccount,
  callOpenAiJson,
  fetchRedditCommunityContext,
  nowTimestamp,
} = require("./shared");

const POST_TYPES = Object.freeze({
  story: {
    label: "Story",
    instructions:
      "Write a genuine first-person story or lesson. Lead with the experience, tension, mistake, realization, or journey. Do not force the product into the opening. If the product is mentioned, make the affiliation clear and natural.",
  },
  guide: {
    label: "Guide",
    instructions:
      "Write a useful standalone guide with practical steps, examples, or a framework. The reader should get real value even if they never use the product. Mention the product only where it naturally supports the guide.",
  },
  educational: {
    label: "Educational",
    instructions:
      "Teach one useful concept, workflow, mistake, or insight relevant to the target audience. Keep the post concrete and discussion-worthy rather than generic thought leadership.",
  },
  discussion: {
    label: "Discussion",
    instructions:
      "Create a conversation-starting post built around a real opinion, tradeoff, question, or operational problem. Avoid bait questions and fake curiosity. Give enough context that people can respond meaningfully.",
  },
  promotional: {
    label: "Promotional",
    instructions:
      "Make the product or service clearly part of the post. Explain what it does, who it is for, and why it is useful. Do not disguise commercial intent. Keep the post relevant to the subreddit and avoid spammy claims.",
  },
  hard_promotional: {
    label: "Hard promotional",
    instructions:
      "Write a direct product pitch. The product is the main subject. Clearly explain the problem, product, differentiator, ideal user, and CTA. Never pretend to be an unrelated customer or community member. This format should only be used where community rules allow direct promotion.",
  },
  case_study: {
    label: "Case study / Result",
    instructions:
      "Write a case-study or result post using only facts provided in the input. Never invent metrics, customers, outcomes, testimonials, or timelines. If evidence is missing, write without fabricated numbers and explicitly keep claims qualitative.",
  },
  comparison: {
    label: "Comparison / Alternative",
    instructions:
      "Write a fair comparison, alternative, or better-way post around the actual workflow/problem. Do not invent competitor weaknesses. Explain tradeoffs and where the product fits.",
  },
});

function postTypeSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      title: { type: "string" },
      body: { type: "string" },
      excerpt: { type: "string" },
      angle: { type: "string" },
      cta: { type: "string" },
      disclosure: { type: "string" },
      ruleWarnings: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
    },
    required: ["title", "body", "excerpt", "angle", "cta", "disclosure", "ruleWarnings"],
  };
}


function communityPlanSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      communitySubject: { type: "string" },
      communityAudience: { type: "string" },
      subredditLanguage: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      relevantBusinessFacts: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      productName: { type: "string" },
      productSolutionStatement: { type: "string" },
      productConnection: { type: "string" },
      productMentionGuidance: { type: "string" },
      excludedBusinessContext: {
        type: "array",
        items: { type: "string" },
        maxItems: 12,
      },
      authorClaimsAllowed: {
        type: "array",
        items: { type: "string" },
        maxItems: 6,
      },
      recommendedAngle: { type: "string" },
      discussionQuestions: {
        type: "array",
        items: { type: "string" },
        maxItems: 3,
      },
      fitScore: {
        type: "number",
        minimum: 0,
        maximum: 100,
      },
      fitReason: { type: "string" },
      topicWasRewritten: { type: "boolean" },
    },
    required: [
      "communitySubject",
      "communityAudience",
      "subredditLanguage",
      "relevantBusinessFacts",
      "productName",
      "productSolutionStatement",
      "productConnection",
      "productMentionGuidance",
      "excludedBusinessContext",
      "authorClaimsAllowed",
      "recommendedAngle",
      "discussionQuestions",
      "fitScore",
      "fitReason",
      "topicWasRewritten",
    ],
  };
}

function postQualitySchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      subredditFit: {
        type: "number",
        minimum: 0,
        maximum: 100,
      },
      naturalness: {
        type: "number",
        minimum: 0,
        maximum: 100,
      },
      promotionRisk: {
        type: "number",
        minimum: 0,
        maximum: 100,
      },
      fabricatedPersona: { type: "boolean" },
      tooBroad: { type: "boolean" },
      tooLong: { type: "boolean" },
      surveyLike: { type: "boolean" },
      titleTooLong: { type: "boolean" },
      irrelevantBusinessLeakage: { type: "boolean" },
      productRelevanceMissing: { type: "boolean" },
      tooPromotional: { type: "boolean" },
      tooTechnical: { type: "boolean" },
      unnaturalCta: { type: "boolean" },
      productNotPresentedAsSolution: { type: "boolean" },
      issues: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      rewriteInstructions: { type: "string" },
    },
    required: [
      "subredditFit",
      "naturalness",
      "promotionRisk",
      "fabricatedPersona",
      "tooBroad",
      "tooLong",
      "surveyLike",
      "titleTooLong",
      "irrelevantBusinessLeakage",
      "productRelevanceMissing",
      "tooPromotional",
      "tooTechnical",
      "unnaturalCta",
      "productNotPresentedAsSolution",
      "issues",
      "rewriteInstructions",
    ],
  };
}

function shouldRegenerateDraft(review, postType) {
  if (!review || typeof review !== "object") return true;

  const subredditFit = Number(review.subredditFit || 0);
  const naturalness = Number(review.naturalness || 0);
  const promotionRisk = Number(review.promotionRisk || 0);

  if (subredditFit < 85) return true;
  if (naturalness < 90) return true;
  if (review.fabricatedPersona === true) return true;
  if (review.tooBroad === true) return true;
  if (review.tooLong === true) return true;
  if (review.surveyLike === true) return true;
  if (review.titleTooLong === true) return true;
  if (review.irrelevantBusinessLeakage === true) return true;
  if (review.productRelevanceMissing === true) return true;
  if (review.tooPromotional === true) return true;
  if (review.tooTechnical === true) return true;
  if (review.unnaturalCta === true) return true;
  if (review.productNotPresentedAsSolution === true) return true;

  if (
    !["promotional", "hard_promotional"].includes(postType) &&
    promotionRisk > 55
  ) {
    return true;
  }

  return false;
}

function normalizePostType(value) {
  const key = cleanString(value).toLowerCase().replace(/[ -]+/g, "_");
  if (!POST_TYPES[key]) {
    throw new HttpsError(
      "invalid-argument",
      `Invalid postType. Use one of: ${Object.keys(POST_TYPES).join(", ")}`,
    );
  }
  return key;
}


/*
 * Keep generated Reddit copy natural and avoid punctuation patterns that
 * commonly make AI-written posts obvious. This only normalizes generated
 * output; it does not rewrite text a user manually edits later.
 */
function normalizeGeneratedRedditCopy(value) {
  let text = cleanString(value);
  if (!text) return "";

  // Preserve numeric ranges while removing the Unicode en dash.
  text = text.replace(/(\d)\s*[–]\s*(\d)/g, "$1 to $2");

  // Remove em/en dash sentence punctuation entirely.
  text = text.replace(/[—–]/g, ", ");

  // Remove Markdown-style horizontal separators such as --- or ----.
  text = text.replace(/^\s*-{3,}\s*$/gm, "");

  // Remove spaced double/triple-hyphen sentence punctuation while preserving
  // normal hyphenated words and URLs.
  text = text.replace(/\s+--+\s+/g, ", ");

  // Clean up artifacts created by punctuation normalization.
  text = text
    .replace(/,\s*,+/g, ",")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();

  return text;
}


function cleanDiscussionMetaLabels(value) {
  let text = cleanString(value);
  if (!text) return "";

  /*
   * Reddit copy should read like normal prose, not AI/research notes.
   * Remove meta headings and short label + colon formatting such as:
   * Context:, Background:, Note:, Source:, Problem:, Solution:, Question:.
   */
  const metaLabelPattern =
    "(?:context|quick context|background|quick question|question|main question|primary question|looking for|short follow[- ]?up|follow[- ]?up|what i'?m looking for|note|notes|source|sources|problem|solution|takeaway|key takeaway|why this matters|example|summary|tldr|tl;dr|result|results|lesson|lesson learned)";

  text = text
    .replace(
      new RegExp(
        `^\\s*${metaLabelPattern}\\s*:\\s*`,
        "gim",
      ),
      "",
    )
    .replace(
      new RegExp(
        `\\n\\s*${metaLabelPattern}\\s*:\\s*`,
        "gim",
      ),
      "\n",
    )
    // Remove short standalone heading labels ending in a colon.
    .replace(
      /^\s*[A-Za-z][A-Za-z0-9 &'’+\-/]{0,35}:\s*$/gm,
      "",
    )
    .replace(/[→⇒➜➡]/g, "to")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}



function removeInternalResearchLanguage(value) {
  let text = cleanString(value);
  if (!text) return "";

  /*
   * Website/research evidence is backend-only grounding.
   * Never expose that process in user-visible Reddit copy.
   */
  text = text
    .replace(
      /\(\s*[^)]*(?:checked|tested|reviewed|read|looked at|verified|researched|scraped|website|site|source pages?|workflow notes?|research notes?|internal notes?)[^)]*\)/gi,
      "",
    )
    .replace(
      /(?:^|(?<=[.!?])\s+)[^.!?\n]*(?:i\s+(?:checked|tested|reviewed|read|looked at|verified|researched|scraped)\s+[^.!?\n]*(?:site|website|source|page|notes?)|according to (?:the )?(?:site|website|source)|based on (?:the )?(?:site|website|source|research)|from (?:the )?(?:site|website|source pages?)|notes? from (?:the )?(?:site|website)|workflow notes?|research notes?|internal notes?)[^.!?\n]*[.!?]?/gi,
      " ",
    )
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  return text;
}



function cleanGeneratedLinkStyle(value, includeLink) {
  let text = cleanString(value);
  if (!text || includeLink) return text;

  // For soft Reddit promotion, show recognizable bare domains instead of protocol URLs.
  return text
    .replace(/https?:\/\/(?:www\.)?/gi, "")
    .replace(/\bwww\./gi, "")
    .trim();
}



const WEBSITE_FETCH_TIMEOUT_MS = 12000;
const WEBSITE_MAX_PAGE_BYTES = 700000;
const WEBSITE_MAX_EVIDENCE_CHARS = 14000;
const WEBSITE_MAX_PAGES = 12;

function normalizeWebsiteUrl(value) {
  const raw = cleanString(value);
  if (!raw) return "";

  try {
    const candidate =
      /^https?:\/\//i.test(raw)
        ? raw
        : `https://${raw}`;

    const url = new URL(candidate);
    if (!["http:", "https:"].includes(url.protocol)) return "";

    url.hash = "";
    return url.toString();
  } catch (_) {
    return "";
  }
}

function isPrivateIpv4(address) {
  const parts = String(address)
    .split(".")
    .map((part) => Number(part));

  if (
    parts.length !== 4 ||
    parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)
  ) {
    return false;
  }

  const [a, b] = parts;

  return (
    a === 10 ||
    a === 127 ||
    a === 0 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isPrivateIp(address) {
  const ipVersion = net.isIP(address);
  if (ipVersion === 4) return isPrivateIpv4(address);
  if (ipVersion !== 6) return false;

  const normalized = String(address).toLowerCase();
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  );
}

async function assertPublicWebsiteUrl(urlValue) {
  const url = new URL(urlValue);
  const hostname = url.hostname.toLowerCase();

  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Website hostname is not public.");
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error("Website IP is not public.");
    }
    return;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length) {
    throw new Error("Website hostname could not be resolved.");
  }

  if (records.some((record) => isPrivateIp(record.address))) {
    throw new Error("Website resolves to a non-public IP.");
  }
}

async function fetchWebsiteHtml(urlValue) {
  let currentUrl = urlValue;

  for (let redirectCount = 0; redirectCount < 4; redirectCount += 1) {
    await assertPublicWebsiteUrl(currentUrl);

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      WEBSITE_FETCH_TIMEOUT_MS,
    );

    try {
      const response = await fetch(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml",
          "User-Agent":
            "Mozilla/5.0 (compatible; BanticoPostOutreach/1.0; +https://bantico.com)",
        },
      });

      if (response.status >= 300 && response.status < 400) {
        const location = cleanString(response.headers.get("location"));
        if (!location) throw new Error("Website redirect had no location.");

        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      if (!response.ok) {
        throw new Error(`Website returned HTTP ${response.status}.`);
      }

      const contentType = cleanString(response.headers.get("content-type"))
        .toLowerCase();

      if (
        contentType &&
        !contentType.includes("text/html") &&
        !contentType.includes("application/xhtml+xml")
      ) {
        throw new Error("Website did not return HTML.");
      }

      const contentLength = Number(
        response.headers.get("content-length") || 0,
      );

      if (contentLength > WEBSITE_MAX_PAGE_BYTES) {
        throw new Error("Website page was too large.");
      }

      const html = (await response.text()).slice(
        0,
        WEBSITE_MAX_PAGE_BYTES,
      );

      return {
        url: currentUrl,
        html,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error("Website redirected too many times.");
}

function htmlToReadableText(html) {
  return String(html || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?(?:h1|h2|h3|h4|h5|h6|p|li|br|section|article|div|tr|td|th)[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractRelevantInternalLinks(html, baseUrl) {
  const base = new URL(baseUrl);
  const links = [];
  const seen = new Set();
  const hrefRegex = /href\s*=\s*["']([^"'#]+)["']/gi;
  const priority =
    /(features?|pricing|product|platform|solutions?|services?|capabilities|accounting|bookkeeping|invoic|payroll|crm)/i;

  let match;
  while ((match = hrefRegex.exec(String(html || "")))) {
    const rawHref = cleanString(match[1]);
    if (!rawHref) continue;

    try {
      const url = new URL(rawHref, baseUrl);

      if (!["http:", "https:"].includes(url.protocol)) continue;

      const hostA = url.hostname.replace(/^www\./i, "").toLowerCase();
      const hostB = base.hostname.replace(/^www\./i, "").toLowerCase();
      if (hostA !== hostB) continue;

      url.hash = "";
      const key = url.toString();
      if (seen.has(key)) continue;
      seen.add(key);

      if (priority.test(`${url.pathname} ${url.search}`)) {
        links.push(key);
      }
    } catch (_) {
      // Ignore malformed links.
    }

    if (links.length >= 8) break;
  }

  return links;
}

async function fetchBusinessWebsiteEvidence({
  websiteUrl,
  sourcePages = [],
}) {
  const seedUrls = [
    websiteUrl,
    ...(Array.isArray(sourcePages) ? sourcePages : []),
  ]
    .map(normalizeWebsiteUrl)
    .filter(Boolean);

  const uniqueSeedUrls = [...new Set(seedUrls)];

  if (!uniqueSeedUrls.length) {
    return {
      available: false,
      requestedUrl: "",
      pages: [],
      text: "",
      warning: "No business website URL or saved research source pages are available.",
    };
  }

  const pages = [];
  const fetchedUrls = new Set();
  let homepageHtml = "";
  let homepageUrl = "";

  /*
   * First re-check every saved research page. These are the pages Bantico
   * already used during customer research, so they are the strongest known
   * product sources. A safety cap prevents a malformed workspace from causing
   * an unbounded number of outbound requests.
   */
  for (const seedUrl of uniqueSeedUrls.slice(0, WEBSITE_MAX_PAGES)) {
    try {
      const page = await fetchWebsiteHtml(seedUrl);
      const resolvedUrl = page.url;

      if (fetchedUrls.has(resolvedUrl)) continue;
      fetchedUrls.add(resolvedUrl);

      pages.push({
        url: resolvedUrl,
        text: htmlToReadableText(page.html),
      });

      if (!homepageHtml) {
        homepageHtml = page.html;
        homepageUrl = resolvedUrl;
      }
    } catch (error) {
      logger.warn("Post Outreach saved website source fetch failed", {
        url: seedUrl,
        error: error?.message || String(error),
      });
    }
  }

  /*
   * If there is still capacity, discover a couple of relevant pages from the
   * first successfully fetched page. Saved sourcePages always take priority.
   */
  if (
    homepageHtml &&
    pages.length < WEBSITE_MAX_PAGES
  ) {
    const internalLinks = extractRelevantInternalLinks(
      homepageHtml,
      homepageUrl,
    );

    for (const link of internalLinks) {
      if (pages.length >= WEBSITE_MAX_PAGES) break;

      const normalizedLink = normalizeWebsiteUrl(link);
      if (!normalizedLink || fetchedUrls.has(normalizedLink)) continue;

      try {
        const page = await fetchWebsiteHtml(normalizedLink);
        if (fetchedUrls.has(page.url)) continue;

        fetchedUrls.add(page.url);
        pages.push({
          url: page.url,
          text: htmlToReadableText(page.html),
        });
      } catch (error) {
        logger.warn("Post Outreach discovered website page fetch failed", {
          url: normalizedLink,
          error: error?.message || String(error),
        });
      }
    }
  }

  const combined = pages
    .map(
      (page) =>
        `SOURCE URL: ${page.url}\n${page.text}`,
    )
    .join("\n\n")
    .slice(0, WEBSITE_MAX_EVIDENCE_CHARS);

  return {
    available: Boolean(combined),
    requestedUrl: uniqueSeedUrls[0] || "",
    pages: pages.map((page) => page.url),
    text: combined,
    warning: combined
      ? ""
      : "The saved business website pages could not be fetched. Do not infer website-only features.",
  };
}


const REDDIT_TOP_POSTS_BASE_URL = "https://api.redditapis.com";
const REDDIT_TOP_POSTS_LIMIT = 100;
const REDDIT_TOP_POSTS_TIMEOUT_MS = 15000;

async function fetchSubredditTopPosts({
  subreddit,
  apiKey,
  timeframe = "month",
  limit = REDDIT_TOP_POSTS_LIMIT,
}) {
  const cleanSubreddit = cleanString(subreddit).replace(/^r\//i, "");
  const allowedTimeframes = new Set(["day", "week", "month", "year", "all"]);
  const resolvedTimeframe = allowedTimeframes.has(timeframe) ? timeframe : "month";
  const resolvedLimit = Math.max(1, Math.min(100, Number(limit) || REDDIT_TOP_POSTS_LIMIT));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REDDIT_TOP_POSTS_TIMEOUT_MS);

  try {
    const url = new URL(
      `/api/reddit/sub/${encodeURIComponent(cleanSubreddit)}/top`,
      REDDIT_TOP_POSTS_BASE_URL,
    );
    url.searchParams.set("t", resolvedTimeframe);
    url.searchParams.set("limit", String(resolvedLimit));

    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });

    if (!response.ok) {
      throw new Error(`Top posts API returned HTTP ${response.status}.`);
    }

    const payload = await response.json();
    const posts = Array.isArray(payload?.posts) ? payload.posts : [];

    return posts.map((post) => ({
      id: cleanString(post?.id || post?.name),
      title: cleanString(post?.title).slice(0, 500),
      body: cleanString(post?.selftext || post?.body || post?.text).slice(0, 6000),
      upvotes: Number(post?.upvotes ?? post?.score ?? 0) || 0,
      comments: Number(post?.comments ?? post?.num_comments ?? 0) || 0,
      linkUrl: cleanString(post?.link_url || post?.url),
      isCrosspost: post?.is_crosspost === true,
    }));
  } finally {
    clearTimeout(timeout);
  }
}

function topPostPatternSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      selectedPostIds: {
        type: "array",
        items: { type: "string" },
        maxItems: 12,
      },
      titlePatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      openingPatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      bodyPatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      discussionPatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      tonePatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      avoidPatterns: {
        type: "array",
        items: { type: "string" },
        maxItems: 8,
      },
      summary: { type: "string" },
    },
    required: [
      "selectedPostIds",
      "titlePatterns",
      "openingPatterns",
      "bodyPatterns",
      "discussionPatterns",
      "tonePatterns",
      "avoidPatterns",
      "summary",
    ],
  };
}

async function analyzeTopPostsForSelectedFormat({
  apiKey,
  subreddit,
  postType,
  format,
  topPosts,
  businessProfile,
  topic,
}) {
  if (!Array.isArray(topPosts) || !topPosts.length) {
    return {
      selectedPostIds: [],
      titlePatterns: [],
      openingPatterns: [],
      bodyPatterns: [],
      discussionPatterns: [],
      tonePatterns: [],
      avoidPatterns: [],
      summary: "No top-post examples were available. Generate from subreddit rules and business context only.",
    };
  }

  // Keep the analysis prompt bounded even when the API returns 100 posts.
  const examples = topPosts.slice(0, 60).map((post) => ({
    id: post.id,
    title: post.title,
    body: post.body.slice(0, 2500),
    upvotes: post.upvotes,
    comments: post.comments,
  }));

  return callOpenAiJson({
    apiKey,
    name: "post_outreach_top_post_patterns",
    schema: topPostPatternSchema(),
    system: [
      "Analyze successful Reddit posts from one subreddit so another model can write an ORIGINAL post for that community.",
      "The user has selected a specific post format. Prefer examples that genuinely match that format and the requested topic/intent.",
      "Use engagement signals such as upvotes and comments, but relevance to the selected format matters more than raw score.",
      "Extract reusable structural patterns: title style, opening style, length, pacing, tone, formatting, how discussion is invited, and what makes the post feel native.",
      "Do not copy sentences, distinctive phrases, personal stories, claims, jokes, examples, or titles from source posts.",
      "Do not instruct the writer to impersonate any source author.",
      "Do not treat popularity as permission to violate current subreddit rules.",
      `Selected format: ${format.label}. ${format.instructions}`,
    ].join(" "),
    input: {
      subreddit,
      selectedPostType: postType,
      topic,
      businessProfile,
      topPosts: examples,
    },
  });
}


const generatePostOutreachDraft = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 180,
    memory: "512MiB",
    maxInstances: 20,
    secrets: [OPENAI_API_KEY, ZERNIO_API_KEY],
  },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");

    const data = request.data && typeof request.data === "object" ? request.data : {};
    const organisationId = getRequiredString(data.organisationId ?? data.organizationId, "organisationId", 200);
    const workspaceId = getRequiredString(data.workspaceId, "workspaceId", 200);
    const subreddit = getRequiredString(data.subreddit, "subreddit", 100).replace(/^r\//i, "");
    const postType = normalizePostType(data.postType);
    const topic = getOptionalString(data.topic, 1000);
    const desiredCta = getOptionalString(data.desiredCta, 1000);
    const extraContext = getOptionalString(data.extraContext, 5000);
    const includeProductName = data.includeProductName !== false;
    const includeLink = data.includeLink === true;

    const {
      workspaceRef,
      workspaceData,
      organisationData,
    } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
      authData: request.auth,
    });

    const profile =
      normalizeWorkspaceBusinessProfile(
        workspaceData,
        organisationData,
      );
    if (!businessProfileHasContext(profile)) {
      throw new HttpsError("failed-precondition", "Complete Business Settings before generating posts.");
    }

    const openAiApiKey = OPENAI_API_KEY.value();
    const zernioApiKey = ZERNIO_API_KEY.value();

    if (!openAiApiKey || !zernioApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post Outreach API secrets are missing.",
      );
    }

    const redditAccount = await resolveCurrentZernioRedditAccount({
      workspaceRef,
      requestedAccountId: data.accountId,
    });

    try {
      const community = await fetchRedditCommunityContext(subreddit, {
        apiKey: zernioApiKey,
        accountId: redditAccount.accountId,
      });
      const format = POST_TYPES[postType];

      /*
       * Learn the native writing patterns of this exact subreddit before drafting.
       * We fetch the current month's top posts, then select/analyze examples that
       * match the user's chosen post type (Story, Discussion, Guide, etc.).
       */
      let topPosts = [];
      let topPostPatterns = null;
      try {
        topPosts = await fetchSubredditTopPosts({
          subreddit,
          apiKey: zernioApiKey,
          timeframe: "month",
          limit: REDDIT_TOP_POSTS_LIMIT,
        });

        topPostPatterns = await analyzeTopPostsForSelectedFormat({
          apiKey: openAiApiKey,
          subreddit,
          postType,
          format,
          topPosts,
          businessProfile: businessProfileToPrompt(profile),
          topic,
        });
      } catch (error) {
        logger.warn("Post Outreach top-post analysis failed; continuing without examples", {
          subreddit,
          postType,
          error: error?.message || String(error),
        });
      }

      const organisationOffering =
        organisationData?.offering &&
        typeof organisationData.offering === "object"
          ? organisationData.offering
          : {};

      const workspaceBusinessProfile =
        workspaceData?.businessProfile &&
        typeof workspaceData.businessProfile === "object"
          ? workspaceData.businessProfile
          : {};

      const savedSourcePages = [
        ...(Array.isArray(organisationOffering.sourcePages)
          ? organisationOffering.sourcePages
          : []),
        ...(Array.isArray(workspaceBusinessProfile.sourcePages)
          ? workspaceBusinessProfile.sourcePages
          : []),
      ]
        .map(cleanString)
        .filter(Boolean);

      const websiteEvidence =
        await fetchBusinessWebsiteEvidence({
          websiteUrl:
            profile.websiteUrl ||
            cleanString(organisationOffering.websiteUrl),
          sourcePages: [
            cleanString(organisationOffering.websiteUrl),
            ...savedSourcePages,
          ],
        });

      /*
       * Keep generation intentionally simple and reliable:
       * one OpenAI call using the business profile + subreddit context.
       * This avoids the old planner/reviewer chain that could make the callable
       * slow or fail after several provider requests.
       */
      const generated = await callOpenAiJson({
        apiKey: openAiApiKey,
        name: "post_outreach_draft",
        schema: postTypeSchema(),
        system: [
          "You write simple, natural Reddit posts for Bantico Post Outreach.",
          "The selected subreddit determines the subject of the post.",
          "Use the business profile only to find the part of the product that naturally solves a problem people in this subreddit care about.",
          "WEBSITE FEATURE GROUNDING IS REQUIRED: websiteEvidence contains live text re-fetched from the customer's saved website URL and saved research sourcePages when available. Treat that evidence as the source of truth for product capabilities, feature names, integrations, automation, compliance claims, workflows, and availability.",
          "Only claim that the product does something when that capability is explicitly supported by websiteEvidence or explicitly stated in the saved business profile. Never infer a feature because it would be useful, normal for the category, technically possible, or related to another verified feature.",
          "If websiteEvidence contradicts the saved profile, prefer the current website evidence for customer-facing feature claims.",
          "If websiteEvidence is unavailable, stay conservative and only use capabilities explicitly stated in the saved business profile. Do not fill gaps with assumptions.",
          "Do not turn 'coming soon', 'planned', 'beta', or future features into currently available features. Preserve those availability qualifiers exactly.",
          "Website evidence is INTERNAL ONLY. Never mention, imply, or reveal that you checked, tested, researched, scraped, read, verified, or used the customer's website, source pages, workflow notes, or research to write the post.",
          "Never write phrases such as 'I checked the website', 'I tested the workflow notes', 'according to the site', 'based on the website', 'from the site', or anything similar.",
          "Write as if you simply know the verified product facts. Do not expose the evidence-gathering process to the Reddit reader.",
          "Keep the post easy to understand. Use everyday words and short paragraphs.",
          "Do not write technical, consultant-style, research-style, or AI-sounding copy.",
          "Do not invent the author's identity, job, experience, customer status, company size, personal background, customers, results, metrics, or stories.",
          "The optional topic is only a suggestion. Rewrite or ignore it if it does not feel natural for the subreddit.",
          "For Discussion posts use a very simple structure: one familiar problem, one short sentence showing how the product helps, then one natural question.",
          "Discussion posts should usually be 50 to 100 words and contain one main question.",
          "Do not use numbered lists, sections, questionnaires, survey language, jargon, acronyms, implementation details, or feature dumps.",
          "Do not use meta labels or heading labels ending with a colon. Never write things like 'Context:', 'Background:', 'Note:', 'Source:', 'Problem:', 'Solution:', 'Question:', 'Quick question:', 'Follow-up:', 'Looking for:', 'Takeaway:', 'TLDR:', or similar framing.",
          "Do not structure the post as labeled sections. Write normal Reddit prose instead.",
          "Do not mention testing, checking, reviewing, researching, reading, scraping, verifying, or using the website, source pages, notes, prompts, research, or internal data.",
          "Do not use engagement bait such as 'comment if you want a checklist', 'DM me for the guide', 'reply for a template', or 'happy to share a write-up'.",
          "When includeProductName is true, mention the product naturally once. Prefer the recognizable brand + bare domain form when supported by the business profile, for example Snapbook.ai.",
          "Do not prepend https://, http://, or www. to the brand/domain. Do not use a Markdown link unless includeLink is true.",
          "The product should be presented as a natural solution to the subreddit-specific problem, but the post must not read like an advertisement.",
          "Treat subreddit moderator rules as hard constraints. If the requested format conflicts with a rule, adapt the draft when possible and explain the issue briefly in ruleWarnings.",
          "TOP-POST PATTERN GROUNDING: topPostPatterns summarizes successful posts from this exact subreddit that best match the user's selected post format. Use those patterns to make the draft feel native to this community.",
          "Learn structure, pacing, title style, tone, length, and discussion style from topPostPatterns, but write completely original copy for the current business and topic.",
          "Never copy or closely paraphrase a source post's title, sentences, distinctive phrases, personal story, joke, claim, or example. Never impersonate a source author.",
          "Current subreddit rules always override patterns found in historical top posts.",
          "If topPostPatterns is unavailable, generate normally from the subreddit context, rules, selected format, business profile, and website evidence.",
          "If subreddit.rulesAvailable is false, add a short ruleWarnings entry saying the rules could not be verified and should be reviewed before publishing.",
          "Titles should be simple, natural, and normally under 70 characters.",
          "Never use em dashes, en dashes, double hyphens, triple hyphens, arrows, or Markdown horizontal rules.",
          `Selected format: ${format.label}. ${format.instructions}`,
        ].join(" "),
        input: {
          businessProfile: businessProfileToPrompt(profile),
          websiteEvidence: {
            available: websiteEvidence.available,
            requestedUrl: websiteEvidence.requestedUrl,
            sourceUrls: websiteEvidence.pages,
            text: websiteEvidence.text,
            warning: websiteEvidence.warning,
          },
          subreddit: community,
          topPostPatterns: topPostPatterns || {
            selectedPostIds: [],
            summary: "Top-post pattern analysis was unavailable for this generation.",
          },
          topPostSampleMeta: {
            timeframe: "month",
            fetchedCount: topPosts.length,
          },
          postSettings: {
            postType,
            topic,
            desiredCta,
            extraContext,
            includeProductName,
            includeLink,
          },
        },
      });

      const title = cleanGeneratedLinkStyle(
        removeInternalResearchLanguage(
          cleanDiscussionMetaLabels(
            normalizeGeneratedRedditCopy(generated.title),
          ),
        ),
        includeLink,
      ).slice(0, 300);

      const body = cleanGeneratedLinkStyle(
        removeInternalResearchLanguage(
          cleanDiscussionMetaLabels(
            normalizeGeneratedRedditCopy(generated.body),
          ),
        ),
        includeLink,
      ).slice(0, 40000);
      if (!title) throw new Error("OpenAI returned an empty Reddit title.");

      const draftRef = workspaceRef.collection("PostOutreachPosts").doc();
      const draft = {
        id: draftRef.id,
        platform: "reddit",
        subreddit,
        postType,
        postTypeLabel: format.label,
        title,
        body,
        excerpt: cleanGeneratedLinkStyle(
          removeInternalResearchLanguage(
            cleanDiscussionMetaLabels(
              normalizeGeneratedRedditCopy(generated.excerpt),
            ),
          ),
          includeLink,
        ).slice(0, 500),
        angle: cleanGeneratedLinkStyle(
          removeInternalResearchLanguage(
            cleanDiscussionMetaLabels(
              normalizeGeneratedRedditCopy(generated.angle),
            ),
          ),
          includeLink,
        ).slice(0, 1000),
        cta: cleanGeneratedLinkStyle(
          removeInternalResearchLanguage(
            cleanDiscussionMetaLabels(
              normalizeGeneratedRedditCopy(generated.cta),
            ),
          ),
          includeLink,
        ).slice(0, 1000),
        disclosure: cleanGeneratedLinkStyle(
          removeInternalResearchLanguage(
            cleanDiscussionMetaLabels(
              normalizeGeneratedRedditCopy(generated.disclosure),
            ),
          ),
          includeLink,
        ).slice(0, 1000),
        ruleWarnings: Array.isArray(generated.ruleWarnings)
          ? generated.ruleWarnings.map(normalizeGeneratedRedditCopy).filter(Boolean).slice(0, 8)
          : [],
        communityRules: Array.isArray(community?.rules)
          ? community.rules.slice(0, 20)
          : [],
        communityRulesAvailable: community?.rulesAvailable === true,
        communityRulesSource: cleanString(community?.rulesSource) || "unavailable",
        communityRulesFetchedAt: community?.rulesFetchedAt || null,
        topPostGrounding: {
          timeframe: "month",
          fetchedCount: topPosts.length,
          selectedPostIds: Array.isArray(topPostPatterns?.selectedPostIds)
            ? topPostPatterns.selectedPostIds.slice(0, 12)
            : [],
          summary: cleanString(topPostPatterns?.summary).slice(0, 2000),
        },
        websiteGrounding: {
          available: websiteEvidence.available,
          requestedUrl: websiteEvidence.requestedUrl,
          savedResearchSourcePages: savedSourcePages,
          sourceUrls: websiteEvidence.pages,
          warning: websiteEvidence.warning,
        },
        topic,
        status: "draft",
        createdAt: nowTimestamp(),
        updatedAt: nowTimestamp(),
        createdBy: request.auth.uid,
      };

      await draftRef.set(draft);
      return { success: true, draft, community };
    } catch (error) {
      logger.error("Post Outreach draft generation failed", {
        organisationId,
        workspaceId,
        subreddit,
        postType,
        error: error?.message || String(error),
        stack: error?.stack || null,
      });
      if (error instanceof HttpsError) throw error;
      throw new HttpsError("internal", "Could not generate Reddit post draft.", {
        originalError: error?.message || String(error),
      });
    }
  },
);

const savePostOutreachDraft = onCall(
  { region: "europe-west1", timeoutSeconds: 60, memory: "256MiB", maxInstances: 20 },
  async (request) => {
    if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");

    const data = request.data && typeof request.data === "object" ? request.data : {};
    const organisationId = getRequiredString(data.organisationId ?? data.organizationId, "organisationId", 200);
    const workspaceId = getRequiredString(data.workspaceId, "workspaceId", 200);
    const postId = getRequiredString(data.postId, "postId", 200);
    const title = getRequiredString(data.title, "title", 300);
    const body = getOptionalString(data.body, 40000);

    const { workspaceRef } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
      authData: request.auth,
    });

    const ref = workspaceRef.collection("PostOutreachPosts").doc(postId);
    const snapshot = await ref.get();
    if (!snapshot.exists) throw new HttpsError("not-found", "Post draft not found.");

    const existing = snapshot.data() || {};
    if (["published", "scheduled"].includes(cleanString(existing.status))) {
      throw new HttpsError(
        "failed-precondition",
        "A scheduled or published post cannot be edited through the draft editor.",
      );
    }

    await ref.set(
      {
        title,
        body,
        updatedAt: nowTimestamp(),
        updatedBy: request.auth.uid,
      },
      { merge: true },
    );

    return { success: true, postId, title, body };
  },
);

module.exports = {
  POST_TYPES,
  generatePostOutreachDraft,
  savePostOutreachDraft,
};
