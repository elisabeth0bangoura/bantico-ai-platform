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

const MAX_SEARCH_QUERIES = 16;
const MAX_COMMUNITY_CANDIDATES = 250;
const MAX_RANKING_CANDIDATES = 40; // one OpenAI ranking batch
const MAX_TOPIC_RANK_CANDIDATES = 160;
const MAX_RULE_CHECK_CANDIDATES = 60;
const MAX_RETURNED_COMMUNITIES = 60;

// Discovery is deliberately broad. Topic fit is a ranking signal, not a
// near-perfect-ICP gate. Only clearly unrelated communities should fall below it.
const MIN_COMMUNITY_FIT = 30;
const MAX_PROMOTION_POLICY_BATCH = 40;
const REDDIT_RULES_FETCH_TIMEOUT_MS = 3_500;
const REDDIT_RULES_USER_AGENT =
  "Bantico/1.0 (Post Outreach community rules filter)";

function buildSearchQuerySchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      queries: {
        type: "array",
        minItems: 12,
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
      "The goal is not to find buyers directly. The goal is to discover Reddit communities where the configured ideal customers spend time, where adjacent professionals spend time, or where the configured problems/workflows are discussed.",
      "Create short search queries that are likely to surface posts authored inside those communities.",
      "Mix direct audience-role/category terms, adjacent professional-role terms, problem/workflow terms, use-case terms, and market/geography terms when present.",
      "For niche businesses, deliberately include both narrow vertical searches and broader but still plausible audience/problem searches so discovery does not collapse to one or two subreddits.",
      "Do not hardcode agencies, SaaS founders, developers, automotive businesses, or any other vertical unless the profile itself indicates it.",
      "Return 12 to 16 concise, diverse queries. Cover direct audience terms, industry/category terms, adjacent roles, problems, workflows, use cases, tools, and geography when supported by the profile. The goal is broad community coverage, not only high-intent buyer searches.",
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
      if (candidate.samplePosts.length < 4) {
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
  const name = cleanString(subreddit).replace(/^r\//i, "");

  if (!name) {
    return {
      available: false,
      rules: [],
      source: "unavailable",
      error: "missing_subreddit",
    };
  }

  const managedKey = cleanString(redditApiKey);
  if (!managedKey) {
    // Community discovery must never fail just because rule verification is
    // temporarily unavailable. Keep the community and flag it for review.
    return {
      available: false,
      rules: [],
      source: "unavailable",
      error: "REDDITAPI_KEY is missing",
    };
  }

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

    return {
      available: true,
      rules: rawRules.map(normalizeRedditRule).filter(Boolean),
      source: "redditapis_managed_rules",
      fetchedAt: new Date().toISOString(),
      error: "",
    };
  } catch (error) {
    logger.warn("Could not verify subreddit rules; keeping community as unverified", {
      subreddit: name,
      error: error?.message || String(error),
    });

    return {
      available: false,
      rules: [],
      source: "unavailable",
      error: error?.message || String(error),
    };
  } finally {
    clearTimeout(timeout);
  }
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
    community?.promotionPolicySource === "openai_semantic_rules_gate_v4" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v3" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v2" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate" ||
    community?.promotionPolicySource === "deterministic_allow_default_v4" ||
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
    community?.promotionPolicySource === "openai_semantic_rules_gate_v4" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v3" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate_v2" ||
    community?.promotionPolicySource === "openai_semantic_rules_gate" ||
    community?.promotionPolicySource === "deterministic_allow_default_v4" ||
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

  const batchSize = 20;
  const batches = [];
  for (let offset = 0; offset < source.length; offset += batchSize) {
    batches.push(source.slice(offset, offset + batchSize));
  }

  const settled = await Promise.allSettled(
    batches.map(async (batch) => {
      const result = await callOpenAiJson({
        apiKey: openAiApiKey,
        name: "post_outreach_promotion_prohibition_gate",
        schema: buildPromotionPolicySchema(),
        system: [
          "You check subreddit moderator rules for normal transparent self-promotion.",
          "For each subreddit answer only whether its supplied published rules CLEARLY prohibit a company/founder from making a normal standalone post that transparently mentions or promotes its own product, service, app, SaaS, website, startup, company, or business.",
          "Only evaluate rules that apply to posts or all content. Ignore comment-only restrictions.",
          "DEFAULT TO promotionProhibited=false. Do not require an explicit rule saying promotion is allowed.",
          "Return true only for a clear prohibition such as no self-promotion, no advertising, no business/product promotion, promotional posts removed, or promotion only in a designated recurring thread.",
          "Rules that merely ban spam, low-effort posts, deception, off-topic posts, or link dumping do not by themselves prohibit transparent substantive self-promotion.",
          "If promotion is allowed with conditions such as disclosure, flair, frequency limits, being useful/on-topic, or following another rule, return false.",
          "If wording is ambiguous, return false and do not infer moderator intent.",
          "matchedRules should contain only the exact rule titles/names that materially support a prohibition.",
          "Return one result for every supplied subreddit and preserve each subreddit name exactly.",
        ].join(" "),
        input: {
          communities: batch.map(compactCommunityForPromotionPolicy),
        },
      });

      return {
        batch,
        results: Array.isArray(result?.results) ? result.results : [],
      };
    }),
  );

  const classified = [];

  settled.forEach((entry, batchIndex) => {
    const batch = batches[batchIndex] || [];
    const returned = entry.status === "fulfilled" ? entry.value.results : [];

    if (entry.status === "rejected") {
      logger.warn("Promotion-rule classifier failed; using deterministic allow-by-default fallback", {
        error: entry.reason?.message || String(entry.reason),
        subreddits: batch.map((community) => community?.name),
      });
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
      let promotionProhibited = decision?.promotionProhibited === true;
      let reason = cleanString(decision?.reason).slice(0, 1200);
      let matchedRules = Array.isArray(decision?.matchedRules)
        ? decision.matchedRules.map(cleanString).filter(Boolean).slice(0, 6)
        : [];

      // Keep a deterministic safety net for obvious explicit bans.
      const deterministicReason = getPromotionBlockReasonFromRulesOnly(community);
      if (deterministicReason) {
        promotionProhibited = true;
        if (!reason) reason = deterministicReason;
        if (!matchedRules.length) matchedRules = [deterministicReason];
      }

      classified.push({
        ...community,
        promotionPolicy: promotionProhibited ? "blocked" : "allowed",
        normalPromotionalPostsAllowed: !promotionProhibited,
        promotionPolicyReason:
          reason ||
          (promotionProhibited
            ? "A published subreddit rule clearly prohibits normal standalone promotional posts."
            : "No supplied subreddit rule clearly prohibits transparent standalone self-promotion."),
        promotionMatchedRules: matchedRules,
        promotionPolicyCheckedAt: new Date().toISOString(),
        promotionPolicySource: decision
          ? "openai_semantic_rules_gate_v4"
          : "deterministic_allow_default_v4",
      });
    });
  });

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


function compactRuleForStorage(rule) {
  if (!rule || typeof rule !== "object") return null;

  const shortName = cleanString(
    rule.shortName || rule.short_name || rule.title || rule.name,
  ).slice(0, 220);
  const description = cleanString(
    rule.description || rule.body,
  ).slice(0, 1600);
  const violationReason = cleanString(
    rule.violationReason || rule.violation_reason,
  ).slice(0, 600);
  const appliesTo = cleanString(
    rule.appliesTo || rule.applies_to || rule.kind || rule.type,
  ).slice(0, 80);
  const kind = cleanString(
    rule.kind || rule.type || rule.appliesTo || rule.applies_to,
  ).slice(0, 80);

  if (!shortName && !description && !violationReason && !appliesTo && !kind) {
    return null;
  }

  return { shortName, description, violationReason, appliesTo, kind };
}

function compactSamplePostForStorage(post) {
  if (!post || typeof post !== "object") return null;
  return {
    title: cleanString(post.title).slice(0, 220),
    text: cleanString(post.text || post.selftext || post.body).slice(0, 700),
    author: cleanString(post.author).slice(0, 100),
    score: Number(post.score || 0),
    comments: Number(post.comments || post.numComments || 0),
  };
}

function compactCommunityForArchive(community) {
  const name = cleanString(community?.name).replace(/^r\//i, "");
  const rules = Array.isArray(community?.rules)
    ? community.rules.map(compactRuleForStorage).filter(Boolean).slice(0, 25)
    : [];
  const samplePosts = Array.isArray(community?.samplePosts)
    ? community.samplePosts.map(compactSamplePostForStorage).filter(Boolean).slice(0, 4)
    : [];

  return {
    name,
    title: cleanString(community?.title).slice(0, 260),
    description: cleanString(community?.description).slice(0, 2200),
    subscribers: Number(community?.subscribers || 0),
    submissionType: cleanString(community?.submissionType).slice(0, 80),
    fitScore: Number(community?.fitScore || 0),
    audienceFit: cleanString(community?.audienceFit).slice(0, 900),
    reason: cleanString(community?.reason).slice(0, 1800),
    suggestedPostAngles: Array.isArray(community?.suggestedPostAngles)
      ? community.suggestedPostAngles.map(cleanString).filter(Boolean).slice(0, 4).map((v) => v.slice(0, 500))
      : [],
    riskNotes: cleanString(community?.riskNotes).slice(0, 1400),
    matchedQueries: Array.isArray(community?.matchedQueries)
      ? community.matchedQueries.map(cleanString).filter(Boolean).slice(0, 12).map((v) => v.slice(0, 220))
      : [],
    samplePosts,
    redditUrl: cleanString(community?.redditUrl).slice(0, 500) || (name ? `https://www.reddit.com/r/${name}/` : ""),
    rules,
    rulesAvailable: community?.rulesAvailable === true,
    rulesSource: cleanString(community?.rulesSource).slice(0, 120),
    rulesFetchedAt: community?.rulesFetchedAt || null,
    rulesFetchError: cleanString(community?.rulesFetchError).slice(0, 700),
    promotionPolicy: cleanString(community?.promotionPolicy).slice(0, 80),
    normalPromotionalPostsAllowed:
      typeof community?.normalPromotionalPostsAllowed === "boolean"
        ? community.normalPromotionalPostsAllowed
        : null,
    requiresRuleReview: community?.requiresRuleReview === true,
    promotionPolicyReason: cleanString(community?.promotionPolicyReason).slice(0, 1600),
    promotionMatchedRules: Array.isArray(community?.promotionMatchedRules)
      ? community.promotionMatchedRules.map(cleanString).filter(Boolean).slice(0, 6).map((v) => v.slice(0, 500))
      : [],
    promotionPolicyCheckedAt: community?.promotionPolicyCheckedAt || null,
    promotionPolicySource: cleanString(community?.promotionPolicySource).slice(0, 120),
    excluded: community?.excluded === true,
    excludedFromPostOutreach: community?.excludedFromPostOutreach === true,
    exclusionReason: cleanString(community?.exclusionReason).slice(0, 120),
    promotionBlockReason: cleanString(community?.promotionBlockReason).slice(0, 1800),
    source: cleanString(community?.source).slice(0, 80) || "discovery",
    metadataRefreshedAt: community?.metadataRefreshedAt || null,
  };
}

function compactCommunityForDiscovery(community) {
  /*
   * IMPORTANT: PostOutreach/communityDiscovery is ONE Firestore document.
   * Firestore has a ~1 MiB document limit, so this function deliberately builds
   * a tiny index record from scratch instead of spreading the full community.
   * Full rules, sample posts, long descriptions, provider payloads, etc. live in
   * /Communities/{subreddit} as separate documents.
   */
  const name = cleanString(community?.name).replace(/^r\//i, "");

  return {
    name,
    title: cleanString(community?.title).slice(0, 180),
    description: cleanString(community?.description).slice(0, 420),
    subscribers: Number(community?.subscribers || 0),
    submissionType: cleanString(community?.submissionType).slice(0, 60),
    fitScore: Number(community?.fitScore || 0),
    audienceFit: cleanString(community?.audienceFit).slice(0, 360),
    reason: cleanString(community?.reason).slice(0, 700),
    suggestedPostAngles: Array.isArray(community?.suggestedPostAngles)
      ? community.suggestedPostAngles
          .map(cleanString)
          .filter(Boolean)
          .slice(0, 2)
          .map((value) => value.slice(0, 240))
      : [],
    riskNotes: cleanString(community?.riskNotes).slice(0, 420),
    matchedQueries: Array.isArray(community?.matchedQueries)
      ? community.matchedQueries
          .map(cleanString)
          .filter(Boolean)
          .slice(0, 4)
          .map((value) => value.slice(0, 140))
      : [],
    redditUrl:
      cleanString(community?.redditUrl).slice(0, 320) ||
      (name ? `https://www.reddit.com/r/${name}/` : ""),
    rulesAvailable: community?.rulesAvailable === true,
    rulesSource: cleanString(community?.rulesSource).slice(0, 100),
    promotionPolicy: cleanString(community?.promotionPolicy).slice(0, 40),
    normalPromotionalPostsAllowed:
      typeof community?.normalPromotionalPostsAllowed === "boolean"
        ? community.normalPromotionalPostsAllowed
        : null,
    requiresRuleReview: community?.requiresRuleReview === true,
    promotionPolicyReason: cleanString(community?.promotionPolicyReason).slice(0, 500),
    source: "discovery",
  };
}

async function persistCommunityArchive(workspaceRef, communities) {
  await mapWithConcurrency(
    communities,
    10,
    async (community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      if (!name) return;

      const storedCommunity = compactCommunityForArchive({
        ...community,
        name,
        excluded: false,
        excludedFromPostOutreach: false,
        exclusionReason: "",
        promotionBlockReason: "",
      });

      await workspaceRef
        .collection("Communities")
        .doc(name.toLowerCase())
        .set(
          {
            ...storedCommunity,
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

      const storedCommunity = compactCommunityForArchive({
        ...community,
        name,
        excluded: true,
        excludedFromPostOutreach: true,
        exclusionReason: "promotion_policy_not_allowed",
        promotionBlockReason,
      });

      await workspaceRef
        .collection("Communities")
        .doc(name.toLowerCase())
        .set(
          {
            ...storedCommunity,
            excludedAt: nowTimestamp(),
            lastSeenAt: nowTimestamp(),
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
      "Judge TOPICAL / AUDIENCE FIT here. Promotion-rule enforcement is handled separately by the application.",
      "Useful communities can be direct ICP communities, adjacent professional communities, industry communities, geography-specific communities where the ICP operates, or communities that repeatedly discuss the configured problems, workflows, buying signals, use cases, or tools.",
      "Do not require a perfect one-to-one ICP match. The purpose of discovery is to give the operator a useful range of communities and let the fit score communicate confidence.",
      "Set eligible=false only when the subreddit is clearly unrelated, primarily entertainment/memes/fandom/politics/news with no meaningful business relevance, or the evidence strongly shows that its recurring audience/topic does not fit the saved profile.",
      "Uncertainty by itself is NOT a reason to reject a community. If there is plausible recurring overlap, keep it eligible and give it a moderate score.",
      "A broad community can still be useful when a meaningful segment of its recurring audience matches the ICP or the business problem naturally belongs there. Do not reject broad professional, small-business, local, founder, operator, or industry communities merely because they are not exclusively about this exact product category.",
      "A single keyword-matching post is weak evidence, but several matched searches, relevant sample posts, the subreddit description, or a clearly relevant audience can together justify a moderate or strong score.",
      "Use fitScore as a gradient: roughly 35-49 for plausible/adjacent fit, 50-69 for good fit, and 70+ for strong direct fit. Scores below 35 should mean weak or clearly questionable relevance.",
      "Prefer focused communities when they exist, but do not suppress broader useful communities just because a niche community would be more precise.",
      "Use subreddit title, description, recent sample posts, matched queries, and audience clues together as evidence.",
      "Do not reject a candidate merely because subreddit rules are unavailable or could not be verified. Put rule uncertainty in riskNotes instead; the application will show a warning and verify before publishing.",
      "If supplied rules clearly prohibit promotion, mention that in riskNotes, but do not distort the topical fit score. The hard promotion gate runs outside this ranker.",
      "Never suggest deceptive astroturfing or pretending to be an unrelated customer. Promotional content must be transparent about affiliation when relevant.",
      "Return a judgment for every supplied candidate.",
    ].join(" "),
    input: {
      businessProfile: businessProfileToPrompt(profile),
      candidates: compactCandidatesForRanking(candidates),
    },
  });

  return Array.isArray(result.communities) ? result.communities : [];
}


function fallbackTopicRanking(candidate) {
  const matchedQueryCount = Array.isArray(candidate?.matchedQueries)
    ? candidate.matchedQueries.length
    : 0;
  const occurrenceCount = Number(candidate?.occurrenceCount || 0);
  const sampleCount = Array.isArray(candidate?.samplePosts)
    ? candidate.samplePosts.length
    : 0;

  // This is only used if an OpenAI ranking batch fails. The candidate already
  // came from business-profile-derived Reddit searches, so keep plausible ones
  // rather than turning a transient model error into an empty UI.
  const fitScore = Math.max(
    MIN_COMMUNITY_FIT,
    Math.min(65, 30 + matchedQueryCount * 5 + Math.min(occurrenceCount, 5) * 3 + sampleCount),
  );

  return {
    name: cleanString(candidate?.name),
    fitScore,
    audienceFit: "Discovered repeatedly from business-profile Reddit searches.",
    reason: "Kept as a plausible topical match because automated topic ranking was temporarily unavailable.",
    suggestedPostAngles: [],
    riskNotes: "Topic score used the fail-soft fallback and should be treated as approximate.",
    eligible: true,
    rejectionReason: "",
  };
}

async function rankCommunitiesInBatches(profile, candidates, openAiApiKey) {
  const source = (Array.isArray(candidates) ? candidates : [])
    .slice(0, MAX_TOPIC_RANK_CANDIDATES);

  if (!source.length) return [];

  const batches = [];
  for (let offset = 0; offset < source.length; offset += MAX_RANKING_CANDIDATES) {
    batches.push(source.slice(offset, offset + MAX_RANKING_CANDIDATES));
  }

  const settled = await Promise.allSettled(
    batches.map((batch) => rankCommunities(profile, batch, openAiApiKey)),
  );

  const byName = new Map();

  settled.forEach((entry, index) => {
    const batch = batches[index] || [];
    const rankings = entry.status === "fulfilled" && Array.isArray(entry.value)
      ? entry.value
      : [];

    if (entry.status === "rejected") {
      logger.warn("Topic ranking batch failed; using fail-soft ranking for that batch", {
        error: entry.reason?.message || String(entry.reason),
        subreddits: batch.map((candidate) => candidate?.name),
      });
    }

    rankings.forEach((ranking) => {
      const key = cleanString(ranking?.name).replace(/^r\//i, "").toLowerCase();
      if (key) byName.set(key, ranking);
    });

    batch.forEach((candidate) => {
      const key = cleanString(candidate?.name).replace(/^r\//i, "").toLowerCase();
      if (key && !byName.has(key)) {
        byName.set(key, fallbackTopicRanking(candidate));
      }
    });
  });

  return source
    .map((candidate) => {
      const key = cleanString(candidate?.name).replace(/^r\//i, "").toLowerCase();
      const ranking = byName.get(key) || fallbackTopicRanking(candidate);
      return { candidate, ranking };
    })
    .filter(({ ranking }) => Number(ranking?.fitScore || 0) >= MIN_COMMUNITY_FIT)
    .sort((a, b) => Number(b.ranking?.fitScore || 0) - Number(a.ranking?.fitScore || 0));
}

async function enrichTopicMatchWithRules(match, { apiKey, accountId, redditApiKey }) {
  const candidate = match?.candidate || {};
  const ranking = match?.ranking || fallbackTopicRanking(candidate);
  const name = cleanString(candidate?.name).replace(/^r\//i, "");

  const [metadataResult, rulesResult] = await Promise.allSettled([
    fetchRedditCommunityContext(name, { apiKey, accountId }),
    fetchRedditSubredditRules(name, redditApiKey),
  ]);

  const metadata = metadataResult.status === "fulfilled" && metadataResult.value
    ? metadataResult.value
    : {};
  const directRules = rulesResult.status === "fulfilled" && rulesResult.value
    ? rulesResult.value
    : { available: false, rules: [], source: "unavailable", error: "rule_fetch_failed" };

  // Direct managed rules are preferred. If they fail but the provider already
  // returned rules with the community metadata, use those as a fallback instead
  // of throwing the entire community away.
  const providerRules = Array.isArray(metadata?.rules)
    ? metadata.rules.map(normalizeRedditRule).filter(Boolean)
    : [];
  const hasProviderRules = providerRules.length > 0;
  const rulesAvailable = directRules.available === true || hasProviderRules;
  const rules = directRules.available === true
    ? directRules.rules
    : providerRules;
  const rulesSource = directRules.available === true
    ? directRules.source
    : hasProviderRules
      ? cleanString(metadata?.rulesSource) || "provider_metadata_rules"
      : "unavailable";

  return {
    candidate,
    ranking,
    community: {
      ...metadata,
      name: cleanString(metadata?.name) || name,
      title: cleanString(metadata?.title),
      description: cleanString(metadata?.description),
      subscribers: Number(metadata?.subscribers || 0),
      submissionType: cleanString(metadata?.submissionType),
      rules,
      rulesAvailable,
      rulesSource,
      rulesFetchedAt:
        directRules.available === true
          ? directRules.fetchedAt || new Date().toISOString()
          : null,
      rulesFetchError: rulesAvailable ? "" : cleanString(directRules?.error),
    },
  };
}

const findPostOutreachCommunities = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 180,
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

    const profile = normalizeWorkspaceBusinessProfile(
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
      throw new HttpsError(
        "failed-precondition",
        "Post Outreach API secrets are missing.",
      );
    }

    const redditAccount = await resolveCurrentZernioRedditAccount({
      workspaceRef,
      requestedAccountId: data.accountId,
    });

    // Manual exclusions are respected. Old automatic exclusions are not used as
    // discovery gates because the new run should be able to recover communities.
    const savedCommunities = await getSavedCommunityRecords(workspaceRef);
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

    const startedAt = Date.now();
    let queries = [];

    try {
      /*
       * PHASE 1: SEARCH REDDIT BROADLY.
       * Do not fetch subreddit rules here. We first build a large universe of
       * subreddits from business-profile-derived Reddit searches.
       */
      try {
        queries = await generateDynamicSearchQueries(
          profile,
          openAiApiKey,
          [...manualExcludedNames],
        );
      } catch (queryError) {
        logger.error("Could not generate Reddit community search queries", {
          error: queryError?.message || String(queryError),
        });
        throw queryError;
      }

      const searchSettled = await Promise.allSettled(
        queries.map(async (query, index) => ({
          query,
          payload: await searchZernioPosts({
            apiKey,
            accountId: redditAccount.accountId,
            query,
            limit: 100,
            sort: index % 3 === 0 ? "new" : "relevance",
          }),
        })),
      );

      const successfulSearches = searchSettled
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      const searchFailureCount = searchSettled.length - successfulSearches.length;
      if (searchFailureCount > 0) {
        logger.warn("Some Reddit community searches failed; continuing with successful searches", {
          failed: searchFailureCount,
          total: searchSettled.length,
        });
      }

      if (!successfulSearches.length) {
        const cached = savedCommunities
          .filter((community) => {
            const key = cleanString(community?.name).replace(/^r\//i, "").toLowerCase();
            return key && !manualExcludedNames.has(key) && community?.excluded !== true;
          })
          .sort((a, b) => Number(b?.fitScore || 0) - Number(a?.fitScore || 0))
          .slice(0, MAX_RETURNED_COMMUNITIES);

        logger.error("Every Reddit search request failed; returning cached communities", {
          cachedCount: cached.length,
        });

        const compactCached = cached.map(compactCommunityForDiscovery);

        return {
          success: true,
          partial: true,
          warning: "Reddit search was temporarily unavailable. Showing saved communities instead.",
          queries,
          communities: compactCached,
          allCommunities: compactCached,
          newCommunitiesFound: 0,
          discoveredCandidateCount: 0,
          topicMatchedCount: cached.length,
          promotionBlockedCount: 0,
          rulesUnverifiedCount: 0,
          durationMs: Date.now() - startedAt,
        };
      }

      const candidates = collectCommunityCandidates(successfulSearches)
        .filter((candidate) => {
          const key = cleanString(candidate?.name).replace(/^r\//i, "").toLowerCase();
          return key && !manualExcludedNames.has(key);
        });

      if (!candidates.length) {
        await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
          {
            queries,
            communities: [],
            generatedAt: nowTimestamp(),
            generatedBy: request.auth.uid,
            discoveredCandidateCount: 0,
            topicMatchedCount: 0,
            promotionBlockedCount: 0,
            rulesUnverifiedCount: 0,
            durationMs: Date.now() - startedAt,
          },
          { merge: true },
        );

        return {
          success: true,
          queries,
          communities: [],
          allCommunities: [],
          newCommunitiesFound: 0,
          discoveredCandidateCount: 0,
          topicMatchedCount: 0,
          promotionBlockedCount: 0,
          rulesUnverifiedCount: 0,
          durationMs: Date.now() - startedAt,
        };
      }

      /*
       * PHASE 2: TOPIC / AUDIENCE FILTER.
       * Rank the broad subreddit universe by the customer's business profile.
       * Rules are intentionally NOT part of this phase.
       */
      const topicRanked = await rankCommunitiesInBatches(
        profile,
        candidates,
        openAiApiKey,
      );

      const topicMatches = topicRanked
        .filter(({ ranking }) => {
          const fitScore = Number(ranking?.fitScore || 0);
          // A score below the floor means clearly weak topic relevance. We do
          // not also require eligible=true, because the numeric score is the
          // useful gradient and avoids over-aggressive binary rejection.
          return fitScore >= MIN_COMMUNITY_FIT;
        })
        .slice(0, MAX_RULE_CHECK_CANDIDATES);

      if (!topicMatches.length) {
        await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
          {
            queries,
            communities: [],
            generatedAt: nowTimestamp(),
            generatedBy: request.auth.uid,
            discoveredCandidateCount: candidates.length,
            topicMatchedCount: 0,
            promotionBlockedCount: 0,
            rulesUnverifiedCount: 0,
            durationMs: Date.now() - startedAt,
          },
          { merge: true },
        );

        return {
          success: true,
          queries,
          communities: [],
          allCommunities: [],
          newCommunitiesFound: 0,
          discoveredCandidateCount: candidates.length,
          topicMatchedCount: 0,
          promotionBlockedCount: 0,
          rulesUnverifiedCount: 0,
          durationMs: Date.now() - startedAt,
        };
      }

      /*
       * PHASE 3: ONLY NOW FETCH METADATA + RULES FOR THE TOPICAL MATCHES.
       * This is the expensive part, so it runs only for communities that already
       * match the business topic. A rules API failure never kills discovery.
       */
      const enrichedMatches = await mapWithConcurrency(
        topicMatches,
        12,
        async (match) =>
          enrichTopicMatchWithRules(match, {
            apiKey,
            accountId: redditAccount.accountId,
            redditApiKey,
          }),
      );

      const classified = await classifyPromotionPolicies(
        enrichedMatches.map((match) => match.community),
        openAiApiKey,
      );
      const classifiedByName = new Map(
        classified.map((community) => [
          cleanString(community?.name).replace(/^r\//i, "").toLowerCase(),
          community,
        ]),
      );

      const blockedRecords = [];
      const allowedRecords = [];
      let rulesUnverifiedCount = 0;

      enrichedMatches.forEach((match) => {
        const candidate = match.candidate || {};
        const ranking = match.ranking || fallbackTopicRanking(candidate);
        const baseCommunity = match.community || {};
        const key = cleanString(baseCommunity?.name || candidate?.name)
          .replace(/^r\//i, "")
          .toLowerCase();
        const policyCommunity = classifiedByName.get(key) || baseCommunity;
        const rulesAvailable = policyCommunity?.rulesAvailable === true;
        const blocked = rulesAvailable && communityBlocksPromotion(policyCommunity);
        const rulesWarning = rulesAvailable
          ? ""
          : "Self-promotion rules could not be verified automatically. Review this subreddit before posting.";

        const record = {
          ...policyCommunity,
          name: cleanString(policyCommunity?.name || candidate?.name).replace(/^r\//i, ""),
          title: cleanString(policyCommunity?.title),
          description: cleanString(policyCommunity?.description),
          subscribers: Number(policyCommunity?.subscribers || 0),
          submissionType: cleanString(policyCommunity?.submissionType),
          fitScore: Number(ranking?.fitScore || 0),
          audienceFit: cleanString(ranking?.audienceFit),
          reason: cleanString(ranking?.reason),
          suggestedPostAngles: Array.isArray(ranking?.suggestedPostAngles)
            ? ranking.suggestedPostAngles.map(cleanString).filter(Boolean).slice(0, 4)
            : [],
          riskNotes: [cleanString(ranking?.riskNotes), rulesWarning]
            .filter(Boolean)
            .join(" "),
          matchedQueries: Array.isArray(candidate?.matchedQueries)
            ? candidate.matchedQueries.map(cleanString).filter(Boolean)
            : [],
          samplePosts: Array.isArray(candidate?.samplePosts) ? candidate.samplePosts : [],
          redditUrl: `https://www.reddit.com/r/${cleanString(policyCommunity?.name || candidate?.name).replace(/^r\//i, "")}/`,
          promotionPolicy: rulesAvailable
            ? cleanString(policyCommunity?.promotionPolicy) || (blocked ? "blocked" : "allowed")
            : "unverified",
          normalPromotionalPostsAllowed: rulesAvailable ? !blocked : null,
          requiresRuleReview: !rulesAvailable,
          promotionPolicyReason: rulesAvailable
            ? cleanString(policyCommunity?.promotionPolicyReason)
            : rulesWarning,
          excluded: blocked,
          excludedFromPostOutreach: blocked,
          exclusionReason: blocked ? "promotion_policy_not_allowed" : "",
          promotionBlockReason: blocked ? getPromotionBlockReason(policyCommunity) : "",
          excludedAt: blocked ? nowTimestamp() : null,
          metadataRefreshedAt: new Date().toISOString(),
          lastSeenAt: nowTimestamp(),
          source: "discovery",
        };

        if (blocked) {
          blockedRecords.push(record);
        } else {
          if (!rulesAvailable) rulesUnverifiedCount += 1;
          allowedRecords.push(record);
        }
      });

      const communities = allowedRecords
        .sort((a, b) => Number(b?.fitScore || 0) - Number(a?.fitScore || 0))
        .slice(0, MAX_RETURNED_COMMUNITIES);

      // Persist visible communities as allowed/recoverable, and persist verified
      // promotion blocks separately so they do not come back through the archive.
      await persistCommunityArchive(workspaceRef, communities);
      if (blockedRecords.length) {
        await markPromotionBlockedCommunities(workspaceRef, blockedRecords);
      }

      const discoveryCommunities = communities.map(compactCommunityForDiscovery);

      await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
        {
          queries,
          communities: discoveryCommunities,
          accountId: redditAccount.accountId,
          generatedAt: nowTimestamp(),
          generatedBy: request.auth.uid,
          discoveredCandidateCount: candidates.length,
          topicMatchedCount: topicMatches.length,
          lastRunNewCommunities: communities.length,
          promotionBlockedCount: blockedRecords.length,
          rulesUnverifiedCount,
          rulesProvider: redditApiKey ? "redditapis_managed_rules" : "unavailable",
          durationMs: Date.now() - startedAt,
        },
        { merge: true },
      );

      return {
        success: true,
        queries,
        communities: discoveryCommunities,
        allCommunities: discoveryCommunities,
        newCommunitiesFound: discoveryCommunities.length,
        discoveredCandidateCount: candidates.length,
        topicMatchedCount: topicMatches.length,
        promotionBlockedCount: blockedRecords.length,
        rulesUnverifiedCount,
        rulesProvider: redditApiKey ? "redditapis_managed_rules" : "unavailable",
        durationMs: Date.now() - startedAt,
      };
    } catch (error) {
      logger.error("Post Outreach community discovery failed", {
        organisationId,
        workspaceId,
        error: error?.message || String(error),
        stack: error?.stack || null,
        durationMs: Date.now() - startedAt,
      });

      // Fail soft for provider/model errors. If there are cached communities,
      // return them rather than making the Communities page show only "internal".
      const cached = savedCommunities
        .filter((community) => {
          const key = cleanString(community?.name).replace(/^r\//i, "").toLowerCase();
          return key && !manualExcludedNames.has(key) && community?.excluded !== true;
        })
        .sort((a, b) => Number(b?.fitScore || 0) - Number(a?.fitScore || 0))
        .slice(0, MAX_RETURNED_COMMUNITIES);

      if (cached.length) {
        return {
          success: true,
          partial: true,
          warning: "Fresh community discovery hit a temporary provider error. Showing saved communities instead.",
          queries,
          communities: cached,
          allCommunities: cached,
          newCommunitiesFound: 0,
          discoveredCandidateCount: 0,
          topicMatchedCount: cached.length,
          promotionBlockedCount: 0,
          rulesUnverifiedCount: 0,
          durationMs: Date.now() - startedAt,
        };
      }

      throw new HttpsError(
        "internal",
        error?.message || "Could not find Post Outreach communities.",
        { originalError: error?.message || String(error) },
      );
    }
  },
);

module.exports = { findPostOutreachCommunities };
