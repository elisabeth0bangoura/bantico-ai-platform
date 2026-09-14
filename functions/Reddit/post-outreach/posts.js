"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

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

      const generated = await callOpenAiJson({
        apiKey: openAiApiKey,
        name: "post_outreach_draft",
        schema: postTypeSchema(),
        system: [
          "You write Reddit posts for Bantico Post Outreach.",
          "Use the supplied company profile, selected subreddit, subreddit rules, and selected post format.",
          "Do not assume facts about the company, product, customers, results, or market that are not in the input.",
          "Write like a real person: specific, clear, natural, and useful. Avoid generic AI phrasing, inflated claims, fake vulnerability, fake customer stories, fake statistics, and excessive formatting.",
          "Never use em dashes (—), en dashes (–), double hyphens (--), triple hyphens (---), or Markdown horizontal-rule separators in generated copy. Use normal sentences, commas, periods, colons, parentheses, or the word to for numeric ranges instead.",
          "Never create deceptive astroturfing. If the author represents the product/company and the product is mentioned, the writing must not pretend they discovered it independently.",
          "Treat the supplied subreddit moderator rules as hard constraints. If the requested format conflicts with a rule, adapt the draft to comply when possible and list the conflict in ruleWarnings. Do not attempt to evade moderation, flair, disclosure, self-promotion, AI-content, or posting requirements.",
          "If subreddit.rulesAvailable is false, do not claim the draft is rule-compliant. Add a concise ruleWarnings entry saying the community rules could not be verified and the user should review them before publishing.",
          "Reddit titles must be 300 characters or fewer. Keep titles concise.",
          `Selected format: ${format.label}. ${format.instructions}`,
        ].join(" "),
        input: {
          businessProfile: businessProfileToPrompt(profile),
          subreddit: community,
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

      const title = normalizeGeneratedRedditCopy(generated.title).slice(0, 300);
      const body = normalizeGeneratedRedditCopy(generated.body).slice(0, 40000);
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
        excerpt: normalizeGeneratedRedditCopy(generated.excerpt).slice(0, 500),
        angle: normalizeGeneratedRedditCopy(generated.angle).slice(0, 1000),
        cta: normalizeGeneratedRedditCopy(generated.cta).slice(0, 1000),
        disclosure: normalizeGeneratedRedditCopy(generated.disclosure).slice(0, 1000),
        ruleWarnings: Array.isArray(generated.ruleWarnings)
          ? generated.ruleWarnings.map(normalizeGeneratedRedditCopy).filter(Boolean).slice(0, 8)
          : [],
        communityRules: Array.isArray(community?.rules)
          ? community.rules.slice(0, 20)
          : [],
        communityRulesAvailable: community?.rulesAvailable === true,
        communityRulesSource: cleanString(community?.rulesSource) || "unavailable",
        communityRulesFetchedAt: community?.rulesFetchedAt || null,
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
