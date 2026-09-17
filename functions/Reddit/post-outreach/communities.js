"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");
const { defineSecret } = require("firebase-functions/params");

const {
  ZERNIO_API_KEY,
  OPENAI_API_KEY,
  cleanString,
  getRequiredString,
  assertWorkspaceAccess,
  normalizeWorkspaceBusinessProfile,
  businessProfileHasContext,
  businessProfileToPrompt,
  resolveCurrentZernioRedditAccount,
  callOpenAiJson,
  searchZernioPosts,
  extractZernioSearchItems,
  normalizeRedditPost,
  fetchRedditCommunityContext,
  nowTimestamp,
} = require("./shared");

const REDDITAPI_KEY = defineSecret("REDDITAPI_KEY");
const REDDIT_RULES_MANAGED_BASE = "https://api.redditapis.com";
const REDDIT_RULES_MANAGED_PATH = "/api/reddit/sub";

const MAX_SEARCH_QUERIES = 12;
const MAX_COMMUNITY_CANDIDATES = 80;
const MAX_RANKING_CANDIDATES = 32;
const MAX_RETURNED_COMMUNITIES = 20;
const TARGET_COMMUNITY_COUNT = 20;
const MAX_DISCOVERY_ROUNDS = 2;
const MIN_COMMUNITY_FIT = 65;
const MAX_PROMOTION_POLICY_BATCH = 40;
const REDDIT_RULES_FETCH_TIMEOUT_MS = 8_000;
const REDDIT_RULES_USER_AGENT =
  "Bantico/1.0 (Post Outreach community rules filter)";

function buildSearchQuerySchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      queries: {
        type: "array",
        minItems: 8,
        maxItems: MAX_SEARCH_QUERIES,
        items: { type: "string" },
      },
    },
    required: ["queries"],
  };
}

function buildCommunityRankingSchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      communities: {
        type: "array",
        maxItems: MAX_RANKING_CANDIDATES,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: { type: "string" },
            fitScore: { type: "integer", minimum: 0, maximum: 100 },
            audienceFit: { type: "string" },
            reason: { type: "string" },
            suggestedPostAngles: {
              type: "array",
              maxItems: 4,
              items: { type: "string" },
            },
            riskNotes: { type: "string" },
            eligible: { type: "boolean" },
            rejectionReason: { type: "string" },
          },
          required: [
            "name",
            "fitScore",
            "audienceFit",
            "reason",
            "suggestedPostAngles",
            "riskNotes",
            "eligible",
            "rejectionReason",
          ],
        },
      },
    },
    required: ["communities"],
  };
}

function buildPromotionPolicySchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      results: {
        type: "array",
        maxItems: MAX_PROMOTION_POLICY_BATCH,
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            name: { type: "string" },
            promotionProhibited: { type: "boolean" },
            reason: { type: "string" },
            matchedRules: {
              type: "array",
              maxItems: 6,
              items: { type: "string" },
            },
          },
          required: [
            "name",
            "promotionProhibited",
            "reason",
            "matchedRules",
          ],
        },
      },
    },
    required: ["results"],
  };
}

async function generateDynamicSearchQueries(profile, openAiApiKey, excludedCommunities = []) {
  const result = await callOpenAiJson({
    apiKey: openAiApiKey,
    name: "post_outreach_reddit_search_queries",
    schema: buildSearchQuerySchema(),
    system: [
      "You generate Reddit search queries for B2B or B2C community discovery.",
      "Use ONLY the supplied business profile. Never assume an industry, persona, geography, company size, or customer type that is not supported by the profile.",
      "The goal is not to find buyers directly. The goal is to discover Reddit communities where the configured ideal customers actually spend time or where the configured problems/workflows are discussed.",
      "Create short search queries that are likely to surface posts authored inside those communities.",
      "Mix audience-role/category terms, problem/workflow terms, and market-specific terms when present.",
      "Do not hardcode agencies, SaaS founders, developers, automotive businesses, or any other vertical unless the profile itself indicates it.",
      "Return 8 to 12 concise, diverse queries. Cover multiple angles from the saved profile so the search can discover a broad set of relevant communities.",
      "When excluded communities are supplied, intentionally vary the search language so the searches can uncover other relevant communities instead of repeatedly surfacing the same subreddits.",
      "Do not lower audience quality just to avoid an excluded community.",
    ].join(" "),
    input: {
      businessProfile: businessProfileToPrompt(profile),
      excludedCommunities: (Array.isArray(excludedCommunities) ? excludedCommunities : [])
        .map(cleanString)
        .filter(Boolean)
        .slice(0, 80),
    },
  });

  return (result.queries || [])
    .map(cleanString)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_QUERIES);
}

function collectCommunityCandidates(searchResults) {
  const map = new Map();

  for (const { query, payload } of searchResults) {
    for (const raw of extractZernioSearchItems(payload)) {
      const post = normalizeRedditPost(raw);
      if (!post?.subreddit) continue;

      const key = post.subreddit.toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          name: post.subreddit,
          matchedQueries: new Set(),
          samplePosts: [],
          occurrenceCount: 0,
        });
      }

      const candidate = map.get(key);
      candidate.matchedQueries.add(query);
      candidate.occurrenceCount += 1;
      if (candidate.samplePosts.length < 2) {
        candidate.samplePosts.push({
          title: cleanString(post.title).slice(0, 180),
          text: post.selftext.slice(0, 280),
          author: post.author,
          score: post.score,
          comments: post.numComments,
        });
      }
    }
  }

  return [...map.values()]
    .sort((a, b) => b.occurrenceCount - a.occurrenceCount)
    .slice(0, MAX_COMMUNITY_CANDIDATES)
    .map((item) => ({
      ...item,
      matchedQueries: [...item.matchedQueries],
    }));
}

function normalizeRedditRule(rule) {
  if (!rule || typeof rule !== "object") {
    return null;
  }

  const shortName = cleanString(
    rule.short_name ||
      rule.shortName ||
      rule.title ||
      rule.name,
  );

  const description = cleanString(
    rule.description ||
      rule.body,
  );

  const violationReason = cleanString(
    rule.violation_reason ||
      rule.violationReason,
  );

  const appliesTo = cleanString(
    rule.applies_to ||
      rule.appliesTo ||
      rule.kind ||
      rule.type,
  ).toLowerCase();

  const kind = cleanString(
    rule.kind ||
      rule.type ||
      rule.applies_to ||
      rule.appliesTo,
  );

  const priority = Number.isFinite(Number(rule.priority))
    ? Number(rule.priority)
    : null;

  const createdUtc = Number.isFinite(Number(rule.created_utc ?? rule.createdUtc))
    ? Number(rule.created_utc ?? rule.createdUtc)
    : null;

  const created = cleanString(rule.created);

  if (
    !shortName &&
    !description &&
    !violationReason &&
    !kind &&
    !appliesTo
  ) {
    return null;
  }

  return {
    shortName,
    description,
    violationReason,
    appliesTo,
    kind,
    priority,
    createdUtc,
    created,
  };
}

async function fetchRedditSubredditRules(subreddit, redditApiKey) {
  const name = cleanString(subreddit)
    .replace(/^r\//i, "");

  if (!name) {
    return {
      available: false,
      rules: [],
      source: "unavailable",
      error: "missing_subreddit",
    };
  }

  const errors = [];
  const managedKey = cleanString(redditApiKey);

  /*
   * Production path: use the managed Reddit rules endpoint. Reddit's native
   * unauthenticated /about/rules.json endpoint is frequently 403-blocked from
   * Firebase / Cloud datacenter IPs, even when the same URL works in a browser.
   */
  if (managedKey) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      REDDIT_RULES_FETCH_TIMEOUT_MS,
    );

    try {
      const response = await fetch(
        `${REDDIT_RULES_MANAGED_BASE}${REDDIT_RULES_MANAGED_PATH}/${encodeURIComponent(name)}/rules`,
        {
          method: "GET",
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${managedKey}`,
            "User-Agent": REDDIT_RULES_USER_AGENT,
          },
          redirect: "follow",
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        throw new Error(
          `Managed Reddit rules API returned HTTP ${response.status}${body ? `: ${body.slice(0, 240)}` : ""}`,
        );
      }

      const payload = await response.json();
      const rawRules = Array.isArray(payload?.rules)
        ? payload.rules
        : Array.isArray(payload?.data?.rules)
          ? payload.data.rules
          : [];

      const rules = rawRules
        .map(normalizeRedditRule)
        .filter(Boolean);

      logger.info("Fetched subreddit rules from managed Reddit rules API", {
        subreddit: name,
        ruleCount: rules.length,
      });

      return {
        available: true,
        rules,
        source: "redditapis_managed_rules",
        fetchedAt: new Date().toISOString(),
        error: "",
      };
    } catch (error) {
      errors.push(
        `managed: ${error?.message || String(error)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  } else {
    errors.push("managed: REDDITAPI_KEY is missing");
  }

  /*
   * Development fallback only. This can work from a laptop but is not trusted
   * as the production path because Reddit may reject cloud/datacenter IPs.
   */
  const endpoints = [
    `https://www.reddit.com/r/${encodeURIComponent(name)}/about/rules.json?raw_json=1`,
    `https://old.reddit.com/r/${encodeURIComponent(name)}/about/rules.json?raw_json=1`,
  ];

  for (const url of endpoints) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      REDDIT_RULES_FETCH_TIMEOUT_MS,
    );

    try {
      const response = await fetch(url, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": REDDIT_RULES_USER_AGENT,
        },
        redirect: "follow",
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(
          `Reddit rules API returned HTTP ${response.status}`,
        );
      }

      const payload = await response.json();
      const rawRules = Array.isArray(payload?.rules)
        ? payload.rules
        : Array.isArray(payload?.data?.rules)
          ? payload.data.rules
          : [];

      const rules = rawRules
        .map(normalizeRedditRule)
        .filter(Boolean);

      logger.info("Fetched subreddit rules from native Reddit fallback", {
        subreddit: name,
        ruleCount: rules.length,
        endpoint: url.includes("old.reddit.com") ? "old" : "www",
      });

      return {
        available: true,
        rules,
        source: url.includes("old.reddit.com")
          ? "reddit_old_rules_api"
          : "reddit_public_rules_api",
        fetchedAt: new Date().toISOString(),
        error: "",
      };
    } catch (error) {
      errors.push(
        `${url.includes("old.reddit.com") ? "old" : "www"}: ${error?.message || String(error)}`,
      );
    } finally {
      clearTimeout(timeout);
    }
  }

  logger.error(
    "Could not verify subreddit rules. Community will not be trusted for Post Outreach.",
    {
      subreddit: name,
      errors,
    },
  );

  return {
    available: false,
    rules: [],
    source: "unavailable",
    error: errors.join(" | "),
  };
}

function normalizePromotionRuleText(value) {
  return cleanString(value)
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function promotionRuleParts(rule) {
  if (typeof rule === "string") {
    const text = normalizePromotionRuleText(rule);
    return {
      title: text,
      body: "",
      text,
    };
  }

  if (!rule || typeof rule !== "object") {
    return {
      title: "",
      body: "",
      text: "",
    };
  }

  const title = normalizePromotionRuleText(
    rule.shortName ||
      rule.short_name ||
      rule.title ||
      rule.name,
  );

  const body = [
    rule.description,
    rule.body,
    rule.violationReason,
    rule.violation_reason,
  ]
    .map(normalizePromotionRuleText)
    .filter(Boolean)
    .join(" ");

  return {
    title,
    body,
    text: [title, body]
      .filter(Boolean)
      .join(" "),
  };
}

function promotionRuleText(rule) {
  return promotionRuleParts(rule).text;
}

function ruleBlocksPromotion(rule) {
  /*
   * We are deciding whether Bantico may create a POST in the subreddit.
   * A comments-only restriction must not hide an otherwise usable community.
   * Managed redditapis.com rules expose applies_to as posts/comments/all.
   * Native Reddit exposes kind as link/comment/all.
   */
  if (rule && typeof rule === "object") {
    const appliesTo = normalizePromotionRuleText(
      rule.appliesTo ||
        rule.applies_to ||
        rule.kind ||
        rule.type,
    );

    if (appliesTo === "comments" || appliesTo === "comment") {
      return false;
    }
  }

  const {
    title,
    body,
    text,
  } = promotionRuleParts(rule);

  if (!text) return false;

  /*
   * Hard gate for NORMAL standalone Post Outreach.
   *
   * Block a subreddit when its published moderator rules say normal business
   * promotion, self-promotion, advertising, marketing, solicitation, product
   * mentions, or own-business links are prohibited.
   *
   * Also block "promo thread only" communities from the normal community list.
   * Those can be supported later as a separate promo-thread workflow.
   *
   * Important: merely mentioning "self-promotion" is NOT enough to block a
   * subreddit. A rule such as "Self-Promotion Posts Should Also Follow Rule #1"
   * means promotion is allowed with conditions and must remain eligible.
   */
  const promotionTerm =
    /\b(?:self[-\s]?promo(?:tion)?|promo(?:tion|tions)?|promotion(?:s|al)?|advertis(?:e|ing|ement|ements)|marketing|solicit(?:ing|ation|ations)?|promote|advertise|market|solicit)\b/i;

  /*
   * Rule titles are usually the clearest source of truth. This catches:
   * - "No Self Promotion"
   * - "No business promotion posts"
   * - "No Soliciting, Promotion, or Direct Soliciting via DM"
   * without using an overly broad "no ... promotion" window across unrelated
   * sentences.
   */
  if (
    /^(?:no\b|do\s+not\b|don't\b|dont\b|prohibited\b|forbidden\b|banned\b)/i.test(title) &&
    promotionTerm.test(title)
  ) {
    return true;
  }

  const blockedPatterns = [
    /\bno\s+(?:self[-\s]?promo(?:tion)?|promo(?:tion|tions)?|promotion(?:s|al)?|advertis(?:e|ing|ements?)|marketing|solicit(?:ing|ation|ations)?)\b/i,
    /\bno\s+(?:business|product|service|company|startup|app|website)\s+(?:promotion|promotions|advertising|marketing|solicitation|posts?)\b/i,
    /\bno\s+promo(?:tion|tional)?\s+(?:posts?|content|links?)\b/i,
    /\bno\s+commercial\s+(?:content|posts?|promotion|advertising)\b/i,
    /\b(?:self[-\s]?promotion|promotion(?:s|al)?(?:\s+(?:content|posts?|links?))?|advertis(?:ing|ements?)|marketing|solicit(?:ing|ation|ations)?)\s+(?:is|are)\s+(?:not\s+allowed|not\s+permitted|prohibited|forbidden|banned|disallowed)\b/i,
    /\b(?:do\s+not|don't|dont|must\s+not|may\s+not|cannot|can't|cant)\s+(?:self[-\s]?promote|promote|advertise|market|solicit)\b/i,
    /\b(?:do\s+not|don't|dont)\s+post\s+(?:your|your\s+own|own)\s+(?:blog|website|site|app|product|service|business|company|startup|channel)\b/i,
    /\b(?:your|own)\s+(?:business|company|startup|app|product|service|website)\s+(?:may\s+not|must\s+not|cannot|can't|cant)\s+be\s+(?:promoted|advertised|marketed|linked)\b/i,

    /* r/smallbusiness-style wording. */
    /\b(?:we\s+are|we're|were)\s+not\s+here\s+to\b[^.!?]{0,140}\bpromote\s+(?:your|a|the)?\s*(?:product|business|service|company|startup|app|website)?\b/i,
    /\bproduct\s+mentions?\b[^.!?]{0,140}\b(?:will|shall|may)\s+(?:be\s+)?removed\b[^.!?]{0,140}\bpromotional\b/i,
    /\b(?:directly|indirectly)?\s*promotional\b[^.!?]{0,120}\b(?:will|shall|may)\s+(?:be\s+)?removed\b/i,
    /\b(?:promotion|promotional|self[-\s]?promotion)\b[^.!?]{0,100}\b(?:posts?|content|mentions?|links?)\b[^.!?]{0,100}\b(?:removed|prohibited|forbidden|banned|not\s+allowed)\b/i,

    /* Promotion is permitted only in a special recurring thread. */
    /\b(?:self[-\s]?promo(?:tion)?|promotion|advertising|marketing)\s+(?:is\s+)?(?:only|restricted)\s+(?:to|in)\s+(?:the\s+)?(?:weekly|monthly|designated|pinned|stickied|mega\s*thread|megathread|promo(?:tion)?\s+thread)\b/i,
    /\b(?:promotion|self[-\s]?promotion|advertising|marketing)\s+only\s+(?:in|within)\s+(?:a|the)\s+(?:weekly|monthly|designated|pinned|stickied|mega\s*thread|megathread|thread)\b/i,
    /\bpromote\s+(?:your|a|the)?\s*(?:business|product|service|company|startup|app|website)?\b[^.!?]{0,150}\b(?:weekly|monthly|designated|pinned|stickied|mega\s*thread|megathread|promo(?:tion)?[-\s]?thread|thread)\b[^.!?]{0,50}\bonly\b/i,
    /\b(?:weekly|monthly|designated|pinned|stickied|mega\s*thread|megathread|promo(?:tion)?[-\s]?thread)\b[^.!?]{0,100}\bonly\b[^.!?]{0,100}\b(?:promote|promotion|self[-\s]?promotion|advertising|marketing)\b/i,

    /\b(?:no|without)\s+(?:product|service|business|company|startup|app|website)\s+(?:promotion|promotions|advertising|marketing|solicitation)\b/i,
  ];

  return blockedPatterns.some(
    (pattern) => pattern.test(text),
  );
}

function getPromotionBlockReasonFromRulesOnly(community) {
  const rules =
    Array.isArray(community?.rules)
      ? community.rules
      : [];

  const blockedRule =
    rules.find(ruleBlocksPromotion);

  if (!blockedRule) {
    return "";
  }

  if (typeof blockedRule === "string") {
    return cleanString(blockedRule)
      .slice(0, 500);
  }

  const shortName =
    cleanString(
      blockedRule.shortName ||
        blockedRule.short_name ||
        blockedRule.title ||
        blockedRule.name,
    );

  const description =
    cleanString(
      blockedRule.description ||
        blockedRule.body ||
        blockedRule.violationReason ||
        blockedRule.violation_reason,
    );

  return [
    shortName,
    description,
  ]
    .filter(Boolean)
    .join(": ")
    .slice(0, 500);
}

function getPromotionBlockReason(community) {
  if (
    community?.promotionPolicySource === "openai_semantic_rules_gate_v3" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v2" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate" ||
    community?.promotionPolicySource === "allow_default_with_deterministic_safety_net" ||
    cleanString(community?.promotionPolicy)
  ) {
    const policy = cleanString(community?.promotionPolicy).toLowerCase();
    if (policy !== "blocked") {
      return "";
    }

    const policyLabel = "blocked";
    const reason = cleanString(community?.promotionPolicyReason);
    const matchedRules = Array.isArray(community?.promotionMatchedRules)
      ? community.promotionMatchedRules.map(cleanString).filter(Boolean).slice(0, 6)
      : [];

    return [
      `Promotion policy: ${policyLabel}`,
      reason,
      matchedRules.length ? `Matched rules: ${matchedRules.join(" | ")}` : "",
    ]
      .filter(Boolean)
      .join(". ")
      .slice(0, 1200);
  }

  return getPromotionBlockReasonFromRulesOnly(community);
}

function communityBlocksPromotion(community) {
  if (community?.rulesAvailable !== true) return false;

  /*
   * The hard decision is deliberately one-way:
   *   - clear published prohibition => block
   *   - no promotion rule / promotion allowed with conditions => allow
   *
   * We do NOT require a subreddit to explicitly say that promotion is allowed.
   */
  if (
    community?.promotionPolicySource === "openai_semantic_rules_gate_v3" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v2" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate" ||
    community?.promotionPolicySource === "allow_default_with_deterministic_safety_net"
  ) {
    return cleanString(community?.promotionPolicy).toLowerCase() === "blocked";
  }

  return Boolean(
    getPromotionBlockReasonFromRulesOnly(
      community,
    ),
  );
}

function promotionRuleAppliesToPosts(rule) {
  if (!rule || typeof rule !== "object") return true;

  const appliesTo = normalizePromotionRuleText(
    rule.appliesTo ||
      rule.applies_to ||
      rule.kind ||
      rule.type,
  );

  return appliesTo !== "comments" && appliesTo !== "comment";
}

function compactRuleForPromotionPolicy(rule) {
  if (typeof rule === "string") {
    const value = cleanString(rule).slice(0, 900);
    return value
      ? {
          name: value.slice(0, 220),
          description: value,
          violationReason: "",
          appliesTo: "posts",
        }
      : null;
  }

  if (!rule || typeof rule !== "object") return null;
  if (!promotionRuleAppliesToPosts(rule)) return null;

  const name = cleanString(
    rule.shortName ||
      rule.short_name ||
      rule.title ||
      rule.name,
  ).slice(0, 220);

  const description = cleanString(
    rule.description ||
      rule.body,
  ).slice(0, 1200);

  const violationReason = cleanString(
    rule.violationReason ||
      rule.violation_reason,
  ).slice(0, 500);

  const appliesTo = cleanString(
    rule.appliesTo ||
      rule.applies_to ||
      rule.kind ||
      rule.type,
  ).slice(0, 80);

  if (!name && !description && !violationReason) return null;

  return {
    name,
    description,
    violationReason,
    appliesTo,
  };
}

function compactCommunityForPromotionPolicy(community) {
  const name = cleanString(community?.name).replace(/^r\//i, "");
  const rules = Array.isArray(community?.rules)
    ? community.rules
        .map(compactRuleForPromotionPolicy)
        .filter(Boolean)
        .slice(0, 25)
    : [];

  return {
    name,
    rules,
  };
}

async function classifyPromotionPolicies(communities, openAiApiKey) {
  const source = (Array.isArray(communities) ? communities : [])
    .filter((community) => community?.rulesAvailable === true)
    .filter((community) => cleanString(community?.name));

  if (!source.length) return [];

  /*
   * Keep batches deliberately small. A partial/failed semantic response must
   * never turn into "promotion prohibited" and must never fail the entire
   * community discovery run. Default is ALLOW unless the published rules
   * clearly prohibit normal standalone promotion.
   */
  const batchSize = 12;
  const classified = [];

  for (let offset = 0; offset < source.length; offset += batchSize) {
    const batch = source.slice(offset, offset + batchSize);
    let returned = [];

    try {
      const result = await callOpenAiJson({
        apiKey: openAiApiKey,
        name: "post_outreach_promotion_prohibition_gate",
        schema: buildPromotionPolicySchema(),
        system: [
          "You are the hard subreddit-rules gate for Bantico Reddit Post Outreach.",
          "For each subreddit answer ONE question only: do the published moderator rules CLEARLY prohibit a company from making a normal standalone post that transparently mentions, links to, recommends, or promotes its own product, service, app, SaaS, website, startup, company, or business?",
          "Only evaluate rules that apply to POSTS or ALL content. Ignore comment-only rules.",
          "DEFAULT TO promotionProhibited=false. A subreddit does NOT need an explicit rule saying promotion is allowed.",
          "If the rules do not mention promotion, self-promotion, advertising, marketing, solicitation, promoting a business/product/app/SaaS, promotional links, or an equivalent restriction, return promotionProhibited=false.",
          "Return promotionProhibited=true only when the published rules clearly say or clearly mean that a normal standalone promotional post is not allowed.",
          "Examples that MUST return true include: no promotional content, no self-promotion, no advertising, no solicitation, no business promotion, no product/app/SaaS promotion, promotional product mentions will be removed, do not promote your business, or equivalent wording even when moderators phrase it differently.",
          "A rule title alone can be decisive. Example: '❌ Promotional Content' clearly prohibits promotional content and MUST return promotionProhibited=true even if the description is empty.",
          "If promotion is allowed only in a weekly/monthly/pinned/stickied/megathread, designated promo thread, special recurring thread, or only after moderator approval, return promotionProhibited=true because normal standalone Post Outreach is not allowed.",
          "If ordinary self-promotion is allowed but has conditions such as making an effort, being useful, staying on-topic, using flair, disclosing affiliation, or respecting a frequency/ratio limit, return promotionProhibited=false.",
          "Example: 'Self-Promotion Posts Should Also Follow Rule #1: Make an Effort Before You Post' => false.",
          "Example: 'No business promotion posts. Promote your business in the weekly Promote-your-business thread only.' => true.",
          "Rules that only ban spam, low-effort posts, link dumping, deception, off-topic content, or undisclosed affiliation are NOT enough by themselves to prohibit transparent substantive promotion. Return false unless the rules also prohibit promotion itself.",
          "Do not infer a prohibition from subreddit culture, community size, topic, or what you think moderators probably dislike. Use only the supplied published rules.",
          "If promotion-related wording is ambiguous but does not clearly prohibit normal promotion, return promotionProhibited=false. Only a clear prohibition should remove the subreddit.",
          "matchedRules must contain the exact short rule names/titles that materially support a prohibition when promotionProhibited=true. It may be empty when promotionProhibited=false.",
          "Return one result for every supplied subreddit and preserve each subreddit name exactly.",
        ].join(" "),
        input: {
          communities: batch.map(compactCommunityForPromotionPolicy),
        },
      });

      returned = Array.isArray(result?.results) ? result.results : [];
    } catch (error) {
      logger.warn(
        "Promotion-policy semantic classifier failed; using allow-by-default deterministic fallback",
        {
          error: error?.message || String(error),
          subreddits: batch.map((community) => community?.name),
        },
      );
    }

    const byName = new Map(
      returned.map((item) => [
        cleanString(item?.name).replace(/^r\//i, "").toLowerCase(),
        item,
      ]),
    );

    batch.forEach((community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      const decision = byName.get(name.toLowerCase());

      // Missing/partial AI result means ALLOW, never BLOCK.
      let promotionProhibited = decision?.promotionProhibited === true;
      let reason = cleanString(decision?.reason).slice(0, 1200);
      let matchedRules = Array.isArray(decision?.matchedRules)
        ? decision.matchedRules.map(cleanString).filter(Boolean).slice(0, 6)
        : [];

      // One-way deterministic safety net for obvious explicit prohibitions.
      const deterministicReason = getPromotionBlockReasonFromRulesOnly(community);
      if (deterministicReason) {
        promotionProhibited = true;
        if (!reason) reason = deterministicReason;
        if (!matchedRules.length) matchedRules = [deterministicReason].slice(0, 6);
      }

      const normalPromotionalPostsAllowed = !promotionProhibited;

      classified.push({
        ...community,
        promotionPolicy: promotionProhibited ? "blocked" : "allowed",
        normalPromotionalPostsAllowed,
        promotionPolicyReason:
          reason ||
          (promotionProhibited
            ? "A published subreddit rule clearly prohibits normal standalone promotional posts."
            : "No published subreddit rule clearly prohibits a normal transparent standalone promotional post."),
        promotionMatchedRules: matchedRules,
        promotionPolicyCheckedAt: new Date().toISOString(),
        promotionPolicySource: decision
          ? "openai_semantic_rules_gate_v3"
          : "allow_default_with_deterministic_safety_net",
      });
    });
  }

  return classified;
}

function mergePromotionPolicyResults(communities, classifiedCommunities) {
  const classifiedByName = new Map(
    (Array.isArray(classifiedCommunities) ? classifiedCommunities : []).map(
      (community) => [
        cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
        community,
      ],
    ),
  );

  return (Array.isArray(communities) ? communities : []).map((community) => {
    const key = cleanString(community?.name).replace(/^r\//i, "").toLowerCase();
    const classified = classifiedByName.get(key);
    if (!classified) return community;

    const merged = {
      ...community,
      promotionPolicy: classified.promotionPolicy,
      normalPromotionalPostsAllowed: classified.normalPromotionalPostsAllowed,
      promotionPolicyReason: classified.promotionPolicyReason,
      promotionMatchedRules: classified.promotionMatchedRules,
      promotionPolicyCheckedAt: classified.promotionPolicyCheckedAt,
      promotionPolicySource: classified.promotionPolicySource,
    };

    const previousExclusionReason = cleanString(community?.exclusionReason);
    const autoRulesExclusion =
      previousExclusionReason === "subreddit_rules_unverified" ||
      previousExclusionReason === "promotion_prohibited_by_subreddit_rules" ||
      previousExclusionReason === "promotion_policy_not_allowed";

    if (
      merged.rulesAvailable === true &&
      merged.normalPromotionalPostsAllowed === true &&
      autoRulesExclusion
    ) {
      merged.excluded = false;
      merged.excludedFromPostOutreach = false;
      merged.exclusionReason = "";
      merged.promotionBlockReason = "";
      merged.excludedAt = null;

      if (/^Excluded automatically because the subreddit rules prohibit promotion\.?$/i.test(cleanString(merged.reason))) {
        merged.reason = "";
      }

      if (/Promotion policy:\s*blocked|subreddit rules prohibit promotion/i.test(cleanString(merged.riskNotes))) {
        merged.riskNotes = "";
      }
    }

    return merged;
  });
}

async function fetchCommunityContextWithDirectRules(
  name,
  {
    apiKey,
    accountId,
    redditApiKey,
  },
) {
  let metadata = {};

  try {
    metadata =
      await fetchRedditCommunityContext(
        name,
        {
          apiKey,
          accountId,
        },
      );
  } catch (error) {
    logger.warn(
      "Could not fetch subreddit metadata from the connected provider",
      {
        subreddit: name,
        error:
          error?.message ||
          String(error),
      },
    );

    metadata = {
      name,
      title: "",
      description: "",
      subscribers: 0,
      submissionType: "",
      rules: [],
      rulesAvailable: false,
      rulesSource: "unavailable",
    };
  }

  const directRules =
    await fetchRedditSubredditRules(
      name,
      redditApiKey,
    );

  if (
    directRules.available
  ) {
    return {
      ...metadata,
      name:
        cleanString(metadata?.name) ||
        cleanString(name).replace(/^r\//i, ""),
      rules:
        directRules.rules,
      rulesAvailable: true,
      rulesSource:
        directRules.source,
      rulesFetchedAt:
        directRules.fetchedAt,
    };
  }

  /*
   * Do NOT trust provider/saved rules when the dedicated rules endpoint could
   * not be verified on this run. The managed redditapis.com endpoint is the
   * production source of truth for Post Outreach eligibility. This prevents
   * stale Firestore rules or a Zernio metadata response from allowing a
   * subreddit that currently blocks promotion.
   */
  return {
    ...metadata,
    name:
      cleanString(metadata?.name) ||
      cleanString(name).replace(/^r\//i, ""),
    rules: [],
    rulesAvailable: false,
    rulesSource: directRules.source || "unavailable",
    rulesFetchedAt: null,
    rulesFetchError: cleanString(directRules.error),
  };
}

function compactRuleForRanking(rule) {
  if (typeof rule === "string") {
    const text = cleanString(rule).slice(0, 260);
    return text || null;
  }

  if (!rule || typeof rule !== "object") {
    return null;
  }

  const shortName = cleanString(
    rule.shortName ||
      rule.short_name ||
      rule.title ||
      rule.name,
  ).slice(0, 120);

  const description = cleanString(
    rule.description ||
      rule.body ||
      rule.violationReason ||
      rule.violation_reason,
  ).slice(0, 280);

  const kind = cleanString(
    rule.kind ||
      rule.type ||
      rule.appliesTo ||
      rule.applies_to,
  ).slice(0, 60);

  const appliesTo = cleanString(
    rule.appliesTo ||
      rule.applies_to ||
      rule.kind ||
      rule.type,
  ).slice(0, 60);

  if (!shortName && !description && !kind && !appliesTo) {
    return null;
  }

  return {
    shortName,
    description,
    kind,
    appliesTo,
  };
}

function compactCandidateForRanking(candidate) {
  const community =
    candidate?.community &&
    typeof candidate.community === "object"
      ? candidate.community
      : {};

  const rules = Array.isArray(community.rules)
    ? community.rules
        .slice(0, 6)
        .map(compactRuleForRanking)
        .filter(Boolean)
    : [];

  const samplePosts = Array.isArray(candidate?.samplePosts)
    ? candidate.samplePosts
        .slice(0, 2)
        .map((post) => ({
          title: cleanString(post?.title).slice(0, 160),
          text: cleanString(
            post?.text ||
              post?.selftext ||
              post?.body,
          ).slice(0, 220),
          author: cleanString(post?.author).slice(0, 80),
          score: Number(post?.score || 0),
          comments: Number(post?.comments || 0),
        }))
    : [];

  return {
    name: cleanString(candidate?.name).slice(0, 100),
    occurrenceCount: Number(candidate?.occurrenceCount || 0),
    matchedQueries: Array.isArray(candidate?.matchedQueries)
      ? candidate.matchedQueries
          .map(cleanString)
          .filter(Boolean)
          .slice(0, 4)
          .map((item) => item.slice(0, 100))
      : [],
    samplePosts,
    community: {
      title: cleanString(community.title).slice(0, 180),
      description: cleanString(community.description).slice(0, 700),
      subscribers: Number(community.subscribers || 0),
      submissionType: cleanString(community.submissionType).slice(0, 80),
      rules,
    },
  };
}

function compactCandidatesForRanking(candidates) {
  return (Array.isArray(candidates) ? candidates : [])
    .slice(0, MAX_RANKING_CANDIDATES)
    .map(compactCandidateForRanking);
}

async function getPreviouslyFoundCommunityNames(workspaceRef) {
  const names = new Set();

  try {
    const [archiveSnapshot, discoverySnapshot] = await Promise.all([
      workspaceRef.collection("Communities").get(),
      workspaceRef.collection("PostOutreach").doc("communityDiscovery").get(),
    ]);

    archiveSnapshot.docs.forEach((document) => {
      const data = document.data() || {};
      const name = cleanString(data.name || document.id).replace(/^r\//i, "");
      if (name) names.add(name.toLowerCase());
    });

    if (discoverySnapshot.exists) {
      const data = discoverySnapshot.data() || {};
      const communities = Array.isArray(data.communities) ? data.communities : [];

      communities.forEach((community) => {
        const name = cleanString(community?.name).replace(/^r\//i, "");
        if (name) names.add(name.toLowerCase());
      });
    }
  } catch (error) {
    logger.warn("Could not load previously found communities before discovery", {
      error: error?.message || String(error),
    });
  }

  return names;
}

async function getExistingDiscoveryCommunities(workspaceRef) {
  try {
    const snapshot = await workspaceRef
      .collection("PostOutreach")
      .doc("communityDiscovery")
      .get();

    if (!snapshot.exists) return [];

    const data = snapshot.data() || {};
    return Array.isArray(data.communities) ? data.communities : [];
  } catch {
    return [];
  }
}

async function getSavedCommunityRecords(workspaceRef) {
  const byName = new Map();

  const [archiveSnapshot, discoveryCommunities] = await Promise.all([
    workspaceRef.collection("Communities").get().catch(() => null),
    getExistingDiscoveryCommunities(workspaceRef),
  ]);

  if (archiveSnapshot) {
    archiveSnapshot.docs.forEach((document) => {
      const data = document.data() || {};
      const name = cleanString(data.name || document.id).replace(/^r\//i, "");
      if (!name) return;

      byName.set(name.toLowerCase(), {
        ...data,
        name,
      });
    });
  }

  discoveryCommunities.forEach((community) => {
    const name = cleanString(community?.name).replace(/^r\//i, "");
    if (!name) return;

    const key = name.toLowerCase();
    const existing = byName.get(key) || {};

    byName.set(key, {
      ...existing,
      ...community,
      name,
    });
  });

  return [...byName.values()];
}

async function mapWithConcurrency(items, concurrency, worker) {
  const source = Array.isArray(items) ? items : [];
  const results = new Array(source.length);
  let cursor = 0;

  async function runWorker() {
    while (true) {
      const index = cursor;
      cursor += 1;

      if (index >= source.length) {
        return;
      }

      results[index] = await worker(source[index], index);
    }
  }

  const workerCount = Math.max(
    1,
    Math.min(Number(concurrency) || 1, source.length || 1),
  );

  await Promise.all(
    Array.from({ length: workerCount }, () => runWorker()),
  );

  return results;
}

function mergeRefreshedCommunity(existing, metadata) {
  const previousRules = Array.isArray(existing?.rules)
    ? existing.rules
    : [];

  const nextRules = Array.isArray(metadata?.rules)
    ? metadata.rules
    : [];

  const metadataRulesAvailable = metadata?.rulesAvailable === true;

  const merged = {
    ...existing,
    name:
      cleanString(metadata?.name) ||
      cleanString(existing?.name).replace(/^r\//i, ""),
    title:
      cleanString(metadata?.title) ||
      cleanString(existing?.title),
    description:
      cleanString(metadata?.description) ||
      cleanString(existing?.description),
    subscribers:
      Number(metadata?.subscribers || 0) > 0
        ? Number(metadata.subscribers)
        : Number(existing?.subscribers || 0),
    submissionType:
      cleanString(metadata?.submissionType) ||
      cleanString(existing?.submissionType),
    /*
     * Keep the previous rule text only as diagnostic history, but NEVER treat
     * it as verified when the current dedicated rules fetch failed.
     */
    rules:
      metadataRulesAvailable
        ? nextRules
        : previousRules,
    rulesAvailable: metadataRulesAvailable,
    rulesSource:
      metadataRulesAvailable
        ? cleanString(metadata?.rulesSource) || "redditapis_managed_rules"
        : "unavailable",
    rulesFetchedAt:
      metadataRulesAvailable
        ? metadata?.rulesFetchedAt || new Date().toISOString()
        : null,
    rulesFetchError:
      metadataRulesAvailable
        ? ""
        : cleanString(metadata?.rulesFetchError),
    redditUrl:
      cleanString(existing?.redditUrl) ||
      `https://www.reddit.com/r/${
        cleanString(metadata?.name) ||
        cleanString(existing?.name).replace(/^r\//i, "")
      }/`,
    metadataRefreshedAt: new Date().toISOString(),
  };

  return merged;
}

async function refreshSavedCommunityMetadata({
  workspaceRef,
  communities,
  apiKey,
  accountId,
  redditApiKey,
}) {
  return mapWithConcurrency(
    communities,
    6,
    async (community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      if (!name) return community;

      try {
        const metadata =
          await fetchCommunityContextWithDirectRules(
            name,
            {
              apiKey,
              accountId,
              redditApiKey,
            },
          );

        return mergeRefreshedCommunity(
          {
            ...community,
            name,
          },
          metadata,
        );
      } catch (error) {
        logger.warn("Could not refresh saved community metadata", {
          subreddit: name,
          error: error?.message || String(error),
        });

        return {
          ...community,
          name,
        };
      }
    },
  );
}

async function persistCommunityArchive(workspaceRef, communities) {
  await mapWithConcurrency(
    communities,
    10,
    async (community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      if (!name) return;

      await workspaceRef
        .collection("Communities")
        .doc(name.toLowerCase())
        .set(
          {
            ...community,
            name,
            excluded: false,
            excludedFromPostOutreach: false,
            exclusionReason: "",
            promotionBlockReason: "",
            excludedAt: null,
            lastSeenAt: nowTimestamp(),
          },
          { merge: true },
        );
    },
  );
}

async function markPromotionBlockedCommunities(
  workspaceRef,
  communities,
) {
  const blocked =
    (Array.isArray(communities)
      ? communities
      : [])
      .filter((community) =>
        communityBlocksPromotion(
          community,
        ),
      );

  await mapWithConcurrency(
    blocked,
    10,
    async (community) => {
      const name =
        cleanString(
          community?.name,
        ).replace(/^r\//i, "");

      if (!name) return;

      const promotionBlockReason =
        getPromotionBlockReason(
          community,
        );

      await workspaceRef
        .collection("Communities")
        .doc(name.toLowerCase())
        .set(
          {
            ...community,
            name,
            excluded: true,
            excludedFromPostOutreach: true,
            exclusionReason:
              "promotion_policy_not_allowed",
            promotionBlockReason,
            excludedAt:
              nowTimestamp(),
            lastSeenAt:
              nowTimestamp(),
          },
          { merge: true },
        );
    },
  );

  return blocked;
}

async function markRulesUnverifiedCommunities(
  workspaceRef,
  communities,
) {
  const unverified =
    (Array.isArray(communities)
      ? communities
      : [])
      .filter(
        (community) =>
          community?.rulesAvailable !== true &&
          community?.excluded !== true,
      );

  await mapWithConcurrency(
    unverified,
    10,
    async (community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      if (!name) return;

      await workspaceRef
        .collection("Communities")
        .doc(name.toLowerCase())
        .set(
          {
            ...community,
            name,
            excluded: true,
            excludedFromPostOutreach: true,
            exclusionReason: "subreddit_rules_unverified",
            promotionBlockReason:
              "Bantico could not verify this subreddit's current posting rules, so it was hidden from Post Outreach.",
            excludedAt: nowTimestamp(),
            lastSeenAt: nowTimestamp(),
          },
          { merge: true },
        );
    },
  );

  return unverified;
}

async function rankCommunities(profile, candidates, openAiApiKey) {
  const result = await callOpenAiJson({
    apiKey: openAiApiKey,
    name: "post_outreach_community_ranking",
    schema: buildCommunityRankingSchema(),
    system: [
      "You rank Reddit communities for a company's Post Outreach strategy.",
      "Everything must be dynamic from the provided business profile. Never favor a specific industry or audience unless the profile says to.",
      "A strong community contains the configured ideal customers OR consistently discusses the problems, workflows, buying signals, market, or use cases that matter to them.",
      "Topic relevance is a HARD GATE and is separate from the promotion-rules check. A subreddit can allow promotion and still be completely wrong for this business.",
      "Audience-level fit is mandatory. A few keyword-matching posts inside an otherwise unrelated subreddit are NOT enough.",
      "Set eligible=true only when the SUBREDDIT ITSELF has a meaningful recurring audience/topic overlap with the configured ideal customers, industry, workflows, problems, buying signals, or use cases.",
      "Mark eligible=false when the subreddit is primarily general-interest, entertainment, memes, unrelated finance/investing, news, politics, fandom, generic technology, generic social discussion, or another audience that does not meaningfully overlap with the configured ideal customers.",
      "A broad subreddit is not eligible merely because one or two sample posts happen to mention a matching keyword. The recurring community topic and audience must make strategic sense for this business.",
      "Do not let a large subreddit or isolated matching post inflate the score. The community itself must make sense as a place where this business should intentionally post.",
      "Prefer focused communities where useful, authentic posts could naturally fit over huge generic communities with only weak topical overlap.",
      "Use subreddit title, description, rules, recent sample posts, and matched queries together as evidence.",
      "Do not recommend a community simply because its name or one post contains a keyword.",
      "If you are uncertain whether the community itself is genuinely relevant to the configured ICP, set eligible=false.",
      "A community should generally not receive a fitScore above 70 unless the subreddit audience itself clearly overlaps with the saved ICP.",
      "If eligible=false, explain the mismatch briefly in rejectionReason.",
      "Rules are a hard constraint. Never mark a subreddit eligible when its rules prohibit self-promotion, advertising, marketing, business solicitation, promotional links, or promoting the poster's own product/service/company. Those communities should already be filtered before ranking, but reject them if any remain.",
      "Never suggest deceptive astroturfing or pretending to be an unrelated customer. Promotional content must be transparent about affiliation when relevant.",
      "Return a judgment for every supplied candidate. The application will discard ineligible communities and keep the strongest usable matches.",
    ].join(" "),
    input: {
      businessProfile: businessProfileToPrompt(profile),
      candidates: compactCandidatesForRanking(candidates),
    },
  });

  return Array.isArray(result.communities) ? result.communities : [];
}

const findPostOutreachCommunities = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY, REDDITAPI_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "You must be signed in.");
    }

    const data = request.data && typeof request.data === "object" ? request.data : {};
    const organisationId = getRequiredString(
      data.organisationId ?? data.organizationId,
      "organisationId",
      200,
    );
    const workspaceId = getRequiredString(data.workspaceId, "workspaceId", 200);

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
      throw new HttpsError(
        "failed-precondition",
        "Complete Business Settings before searching for Post Outreach communities.",
      );
    }

    const apiKey = ZERNIO_API_KEY.value();
    const openAiApiKey = OPENAI_API_KEY.value();
    const redditApiKey = REDDITAPI_KEY.value();
    if (!apiKey || !openAiApiKey) {
      throw new HttpsError("failed-precondition", "Post Outreach API secrets are missing.");
    }

    if (!redditApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "REDDITAPI_KEY is missing. Bantico cannot safely verify subreddit promotion rules without it.",
      );
    }

    const redditAccount = await resolveCurrentZernioRedditAccount({
      workspaceRef,
      requestedAccountId: data.accountId,
    });

    try {
      const savedCommunities = await getSavedCommunityRecords(workspaceRef);
      const previouslyFound = new Set(
        savedCommunities
          .map((community) =>
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          )
          .filter(Boolean),
      );

      /*
       * Refresh every already-saved subreddit first. This repairs stale member
       * counts and rules without deleting anything from Firestore.
       */
      const refreshedSavedCommunityRecords =
        await refreshSavedCommunityMetadata({
          workspaceRef,
          communities: savedCommunities,
          apiKey,
          accountId:
            redditAccount.accountId,
          redditApiKey,
        });

      const classifiedSavedCommunities =
        await classifyPromotionPolicies(
          refreshedSavedCommunityRecords,
          openAiApiKey,
        );

      const policyCheckedSavedCommunityRecords =
        mergePromotionPolicyResults(
          refreshedSavedCommunityRecords,
          classifiedSavedCommunities,
        );

      /*
       * Evaluate the saved archive in memory first. Do NOT mutate Firestore yet.
       * The Communities page listens to the archive live, so writing exclusions
       * halfway through a discovery run made the UI temporarily drop to 0 and
       * could leave it empty if a later step failed. We only commit exclusions
       * after the entire discovery run succeeds.
       */
      const blockedSavedCommunities =
        policyCheckedSavedCommunityRecords.filter((community) =>
          communityBlocksPromotion(community),
        );

      const unverifiedSavedCommunities =
        policyCheckedSavedCommunityRecords.filter(
          (community) =>
            community?.rulesAvailable !== true &&
            community?.excluded !== true,
        );

      const pendingBlockedByName = new Map();
      const pendingUnverifiedByName = new Map();

      const queueCommunity = (map, community) => {
        const name = cleanString(community?.name).replace(/^r\//i, "");
        if (!name) return;
        map.set(name.toLowerCase(), {
          ...community,
          name,
        });
      };

      blockedSavedCommunities.forEach((community) =>
        queueCommunity(pendingBlockedByName, community),
      );
      unverifiedSavedCommunities.forEach((community) =>
        queueCommunity(pendingUnverifiedByName, community),
      );

      const refreshedSavedCommunities =
        policyCheckedSavedCommunityRecords
          .filter(
            (community) =>
              community?.excluded !== true &&
              community?.rulesAvailable === true &&
              !communityBlocksPromotion(
                community,
              ) &&
              Number(community?.fitScore || 0) >= MIN_COMMUNITY_FIT, // hard topical-quality floor
          );

      /*
       * Discover enough unique communities to bring the workspace toward the
       * target count. A second round is only used when the first round does not
       * surface enough usable communities.
       */
      const queries = [];

      const manualExcludedNames = new Set(
        savedCommunities
          .filter(
            (community) =>
              community?.excluded === true &&
              cleanString(community?.exclusionSource) === "communities-page",
          )
          .map((community) =>
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          )
          .filter(Boolean),
      );

      const blockedSavedNames = new Set(
        blockedSavedCommunities
          .map((community) =>
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          )
          .filter(Boolean),
      );

      const excludedCommunityNames = new Set([
        ...manualExcludedNames,
        ...blockedSavedNames,
        ...refreshedSavedCommunities
          .map((community) =>
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          )
          .filter(Boolean),
      ]);

      const discoveredByName = new Map();

      const neededCommunityCount = Math.max(
        0,
        TARGET_COMMUNITY_COUNT - refreshedSavedCommunities.length,
      );

      for (
        let round = 0;
        round < MAX_DISCOVERY_ROUNDS &&
        discoveredByName.size < neededCommunityCount;
        round += 1
      ) {
        const roundQueries = await generateDynamicSearchQueries(
          profile,
          openAiApiKey,
          [...excludedCommunityNames],
        );

        roundQueries.forEach((query) => {
          if (query && !queries.includes(query)) {
            queries.push(query);
          }
        });

        const settled = await Promise.allSettled(
          roundQueries.map(async (query, index) => ({
            query,
            payload: await searchZernioPosts({
              apiKey,
              accountId: redditAccount.accountId,
              query,
              limit: 75,
              sort: (index + round) % 2 === 0 ? "relevance" : "new",
            }),
          })),
        );

        const successfulSearches = settled
          .filter((result) => result.status === "fulfilled")
          .map((result) => result.value);

        if (!successfulSearches.length) {
          if (round === 0 && refreshedSavedCommunities.length === 0) {
            throw new Error("The community search returned no successful results.");
          }
          break;
        }

        const rawCandidates = collectCommunityCandidates(successfulSearches)
          .filter((candidate) => {
            const name = cleanString(candidate?.name)
              .replace(/^r\//i, "")
              .toLowerCase();

            return name && !excludedCommunityNames.has(name);
          })
          .slice(0, MAX_RANKING_CANDIDATES);

        if (!rawCandidates.length) {
          continue;
        }

        const enrichedCandidates = await mapWithConcurrency(
          rawCandidates,
          6,
          async (candidate) => {
            try {
              return {
                ...candidate,
                community:
                  await fetchCommunityContextWithDirectRules(
                    candidate.name,
                    {
                      apiKey,
                      accountId:
                        redditAccount.accountId,
                      redditApiKey,
                    },
                  ),
              };
            } catch (rulesError) {
              logger.warn(
                "Could not fetch rules for discovered subreddit; skipping this candidate instead of failing discovery",
                {
                  subreddit: candidate?.name,
                  error: rulesError?.message || String(rulesError),
                },
              );

              return {
                ...candidate,
                community: {
                  name: cleanString(candidate?.name).replace(/^r\//i, ""),
                  title: "",
                  description: "",
                  subscribers: 0,
                  submissionType: "",
                  rules: [],
                  rulesAvailable: false,
                  rulesSource: "unavailable",
                  rulesFetchError: rulesError?.message || String(rulesError),
                },
              };
            }
          },
        );

        const classifiedCandidateCommunities =
          await classifyPromotionPolicies(
            enrichedCandidates.map((candidate) => candidate.community),
            openAiApiKey,
          );

        const policyCheckedCandidateCommunities =
          mergePromotionPolicyResults(
            enrichedCandidates.map((candidate) => candidate.community),
            classifiedCandidateCommunities,
          );

        const policyCheckedByName = new Map(
          policyCheckedCandidateCommunities.map((community) => [
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
            community,
          ]),
        );

        const policyCheckedCandidates = enrichedCandidates.map((candidate) => ({
          ...candidate,
          community:
            policyCheckedByName.get(
              cleanString(candidate?.name).replace(/^r\//i, "").toLowerCase(),
            ) || candidate.community,
        }));

        /*
         * Reddit's rules are authoritative here. Do not send promotion-blocked
         * communities to the AI ranker at all.
         */
        const promotionBlockedCandidates =
          policyCheckedCandidates.filter(
            (candidate) =>
              communityBlocksPromotion(
                candidate?.community,
              ),
          );

        const unverifiedRuleCandidates =
          policyCheckedCandidates.filter(
            (candidate) =>
              candidate?.community?.rulesAvailable !== true,
          );

        unverifiedRuleCandidates.forEach((candidate) => {
          const key = cleanString(candidate?.name)
            .replace(/^r\//i, "")
            .toLowerCase();
          if (key) excludedCommunityNames.add(key);

          logger.warn(
            "Skipped subreddit because its rules could not be verified",
            { subreddit: candidate?.name },
          );
        });

        unverifiedRuleCandidates.forEach((candidate) => {
          queueCommunity(
            pendingUnverifiedByName,
            {
              ...candidate.community,
              name: cleanString(candidate?.name).replace(/^r\//i, ""),
              matchedQueries: candidate.matchedQueries,
              samplePosts: candidate.samplePosts,
              redditUrl: `https://www.reddit.com/r/${cleanString(candidate?.name).replace(/^r\//i, "")}/`,
            },
          );
        });

        promotionBlockedCandidates.forEach(
          (candidate) => {
            const key =
              cleanString(
                candidate?.name,
              )
                .replace(/^r\//i, "")
                .toLowerCase();

            if (key) {
              excludedCommunityNames.add(
                key,
              );
            }

            logger.info(
              "Excluded subreddit from Post Outreach because promotion is prohibited by its rules",
              {
                subreddit:
                  candidate?.name,
                promotionBlockReason:
                  getPromotionBlockReason(
                    candidate?.community,
                  ),
              },
            );
          },
        );

        if (
          promotionBlockedCandidates.length >
          0
        ) {
          const newlyBlockedRecords =
            promotionBlockedCandidates.map(
              (candidate) => ({
                ...candidate.community,
                name:
                  cleanString(
                    candidate.name,
                  ).replace(/^r\//i, ""),
                fitScore: 0,
                audienceFit: "",
                reason:
                  "Excluded automatically because the subreddit rules prohibit promotion.",
                suggestedPostAngles: [],
                riskNotes:
                  getPromotionBlockReason(
                    candidate.community,
                  ),
                matchedQueries:
                  candidate.matchedQueries,
                samplePosts:
                  candidate.samplePosts,
                redditUrl:
                  `https://www.reddit.com/r/${cleanString(candidate.name).replace(/^r\//i, "")}/`,
              }),
            );

          newlyBlockedRecords.forEach((community) =>
            queueCommunity(
              pendingBlockedByName,
              community,
            ),
          );
        }

        const promotableCandidates =
          policyCheckedCandidates.filter(
            (candidate) =>
              candidate?.community?.rulesAvailable === true &&
              !communityBlocksPromotion(
                candidate?.community,
              ),
          );

        if (
          promotableCandidates.length === 0
        ) {
          rawCandidates.forEach(
            (candidate) => {
              const key =
                cleanString(
                  candidate?.name,
                )
                  .replace(/^r\//i, "")
                  .toLowerCase();

              if (key) {
                excludedCommunityNames.add(
                  key,
                );
              }
            },
          );

          continue;
        }

        const ranked = await rankCommunities(
          profile,
          promotableCandidates,
          openAiApiKey,
        );

        const byName = new Map(
          promotableCandidates.map((candidate) => [
            cleanString(candidate.name).replace(/^r\//i, "").toLowerCase(),
            candidate,
          ]),
        );

        const roundCommunities = ranked
          .filter((ranking) => ranking?.eligible === true)
          .map((ranking) => {
            const rankingName = cleanString(ranking.name)
              .replace(/^r\//i, "")
              .toLowerCase();

            const source = byName.get(rankingName);
            if (!source) return null;

            if (
              communityBlocksPromotion(
                source.community,
              )
            ) {
              return null;
            }

            const fitScore = Number(ranking.fitScore || 0);
            if (fitScore < MIN_COMMUNITY_FIT) return null;

            return {
              name: source.name,
              title: source.community?.title || "",
              description: source.community?.description || "",
              subscribers: source.community?.subscribers || 0,
              rules: source.community?.rules || [],
              rulesAvailable: source.community?.rulesAvailable === true,
              rulesSource: source.community?.rulesSource || "unavailable",
              rulesFetchedAt: source.community?.rulesFetchedAt || null,
              promotionPolicy: source.community?.promotionPolicy || "allowed",
              normalPromotionalPostsAllowed:
                source.community?.normalPromotionalPostsAllowed === true,
              promotionPolicyReason:
                source.community?.promotionPolicyReason || "",
              promotionMatchedRules:
                source.community?.promotionMatchedRules || [],
              promotionPolicyCheckedAt:
                source.community?.promotionPolicyCheckedAt || null,
              promotionPolicySource:
                source.community?.promotionPolicySource || "",
              submissionType: source.community?.submissionType || "",
              fitScore,
              audienceFit: ranking.audienceFit,
              reason: ranking.reason,
              suggestedPostAngles: ranking.suggestedPostAngles || [],
              riskNotes: ranking.riskNotes || "",
              matchedQueries: source.matchedQueries,
              samplePosts: source.samplePosts,
              redditUrl: `https://www.reddit.com/r/${source.name}/`,
              metadataRefreshedAt: new Date().toISOString(),
            };
          })
          .filter(Boolean)
          .sort((a, b) => b.fitScore - a.fitScore);

        roundCommunities.forEach((community) => {
          const key = cleanString(community.name)
            .replace(/^r\//i, "")
            .toLowerCase();

          if (!key || discoveredByName.has(key)) return;

          discoveredByName.set(key, community);
          excludedCommunityNames.add(key);
        });

        /*
         * Also exclude candidates already evaluated in this round so a second
         * round explores different subreddits instead of repeating the same pool.
         */
        rawCandidates.forEach((candidate) => {
          const key = cleanString(candidate?.name)
            .replace(/^r\//i, "")
            .toLowerCase();

          if (key) excludedCommunityNames.add(key);
        });
      }

      const newCommunities = [...discoveredByName.values()]
        .sort((a, b) => b.fitScore - a.fitScore)
        .slice(
          0,
          Math.min(
            MAX_RETURNED_COMMUNITIES,
            neededCommunityCount || MAX_RETURNED_COMMUNITIES,
          ),
        );

      const combinedByName = new Map();

      [...refreshedSavedCommunities, ...newCommunities].forEach((community) => {
        const name = cleanString(community?.name).replace(/^r\//i, "");
        if (!name) return;

        combinedByName.set(name.toLowerCase(), {
          ...community,
          name,
        });
      });

      const combinedCommunities = [...combinedByName.values()]
        .filter(
          (community) =>
            community?.excluded !== true &&
            community?.rulesAvailable === true &&
            community?.normalPromotionalPostsAllowed === true &&
            !communityBlocksPromotion(
              community,
            ) &&
            Number(community?.fitScore || 0) >= MIN_COMMUNITY_FIT, // hard topical-quality floor
        )
        .sort((a, b) => Number(b?.fitScore || 0) - Number(a?.fitScore || 0))
        .slice(0, 60);

      /*
       * Old versions sometimes restored automatically blocked archive records
       * with fitScore=0 and stale "Excluded automatically..." display text.
       * They are neither valid current recommendations nor manual exclusions.
       * Hide them unless this run rediscovered and reranked them successfully.
       */
      const currentAllowedNames = new Set(
        combinedCommunities
          .map((community) =>
            cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          )
          .filter(Boolean),
      );

      const staleLowFitSavedCommunities = policyCheckedSavedCommunityRecords
        .filter((community) => {
          const key = cleanString(community?.name)
            .replace(/^r\//i, "")
            .toLowerCase();

          return (
            key &&
            !currentAllowedNames.has(key) &&
            community?.excluded !== true &&
            !communityBlocksPromotion(community) &&
            Number(community?.fitScore || 0) < MIN_COMMUNITY_FIT
          );
        });

      /*
       * Commit only after discovery + rules classification + ranking succeeded.
       * Persist allowed communities first, then hide blocked/stale archive
       * records. This prevents the live UI from being emptied mid-run.
       */
      await persistCommunityArchive(
        workspaceRef,
        combinedCommunities,
      );

      const pendingBlockedCommunities =
        [...pendingBlockedByName.values()];
      const pendingUnverifiedCommunities =
        [...pendingUnverifiedByName.values()];

      await markPromotionBlockedCommunities(
        workspaceRef,
        pendingBlockedCommunities,
      );

      await mapWithConcurrency(
        staleLowFitSavedCommunities,
        10,
        async (community) => {
          const name = cleanString(community?.name).replace(/^r\//i, "");
          if (!name) return;

          await workspaceRef
            .collection("Communities")
            .doc(name.toLowerCase())
            .set(
              {
                excluded: true,
                excludedFromPostOutreach: true,
                exclusionReason: "below_fit_threshold",
                excludedAt: nowTimestamp(),
                lastSeenAt: nowTimestamp(),
              },
              { merge: true },
            );
        },
      );

      // Unverified rules are skipped for this run, but are not automatically
      // written as excluded. A provider hiccup must not permanently hide them.

      const promotionBlockedCount =
        pendingBlockedCommunities.length;
      const rulesUnverifiedCount =
        pendingUnverifiedCommunities.length;

      await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
        {
          queries,
          communities: combinedCommunities,
          accountId: redditAccount.accountId,
          generatedAt: nowTimestamp(),
          generatedBy: request.auth.uid,
          lastRunNewCommunities: newCommunities.length,
          promotionBlockedCount,
          rulesUnverifiedCount,
          rulesProvider: "redditapis_managed_rules",
          lastRunPromotionBlockedCommunities:
            promotionBlockedCount,
        },
        { merge: true },
      );

      return {
        success: true,
        queries,
        communities: newCommunities,
        allCommunities: combinedCommunities,
        newCommunitiesFound: newCommunities.length,
        promotionBlockedCount,
        rulesUnverifiedCount,
        rulesProvider: "redditapis_managed_rules",
        promotionBlockedCommunities:
          promotionBlockedCount,
      };
    } catch (error) {
      logger.error("Post Outreach community discovery failed", {
        organisationId,
        workspaceId,
        error: error?.message || String(error),
      });

      if (error instanceof HttpsError) throw error;
      const originalError = error?.message || String(error);

      const isContextLengthError =
        /context window|context_length_exceeded|input exceeds/i.test(
          originalError,
        );

      throw new HttpsError(
        "internal",
        isContextLengthError
          ? "Community discovery generated too much context to rank at once. Bantico now compacts the community evidence automatically; please try again after deploying this version."
          : originalError.includes("timed out")
            ? "Community discovery timed out while contacting a provider. Please run it again."
            : "Could not find Post Outreach communities.",
        { originalError },
      );
    }
  },
);

module.exports = { findPostOutreachCommunities };
