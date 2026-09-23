"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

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

const MAX_SEARCH_QUERIES = 8;
const MAX_COMMUNITY_CANDIDATES = 12;
const MAX_RETURNED_COMMUNITIES = 12;

function buildSearchQuerySchema() {
  return {
    type: "object",
    additionalProperties: false,
    properties: {
      queries: {
        type: "array",
        minItems: 4,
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
        maxItems: MAX_RETURNED_COMMUNITIES,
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

async function generateDynamicSearchQueries(profile, openAiApiKey) {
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
      "Return 4 to 8 concise queries.",
    ].join(" "),
    input: { businessProfile: businessProfileToPrompt(profile) },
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

async function rankCommunities(profile, candidates, openAiApiKey) {
  const result = await callOpenAiJson({
    apiKey: openAiApiKey,
    name: "post_outreach_community_ranking",
    schema: buildCommunityRankingSchema(),
    system: [
      "You rank Reddit communities for a company's Post Outreach strategy.",
      "Everything must be dynamic from the provided business profile. Never favor a specific industry or audience unless the profile says to.",
      "A strong community contains the configured ideal customers OR consistently discusses the problems, workflows, buying signals, market, or use cases that matter to them.",
      "Audience-level fit is mandatory. A few keyword-matching posts inside an otherwise unrelated subreddit are NOT enough.",
      "Mark eligible=false when the subreddit is primarily general-interest, entertainment, memes, unrelated finance/investing, news, politics, fandom, or another audience that does not meaningfully overlap with the configured ideal customers.",
      "Do not let a large subreddit or isolated matching post inflate the score. The community itself must make sense as a place where this business should intentionally post.",
      "Prefer focused communities where useful, authentic posts could naturally fit over huge generic communities with only weak topical overlap.",
      "Use subreddit title, description, rules, recent sample posts, and matched queries together as evidence.",
      "Do not recommend a community simply because its name or one post contains a keyword.",
      "A community should generally not receive a fitScore above 70 unless the subreddit audience itself clearly overlaps with the saved ICP.",
      "If eligible=false, explain the mismatch briefly in rejectionReason.",
      "Rules matter. If the supplied rules prohibit promotion, links, surveys, research requests, or automated posting, reflect that in riskNotes and lower fit when it materially limits the intended strategy.",
      "Never suggest deceptive astroturfing or pretending to be an unrelated customer. Promotional content must be transparent about affiliation when relevant.",
      "Return judgments for the supplied candidates; the application will discard ineligible communities.",
    ].join(" "),
    input: {
      businessProfile: businessProfileToPrompt(profile),
      candidates,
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
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY],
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

    const { workspaceRef, workspaceData } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
    });

    const profile = normalizeWorkspaceBusinessProfile(workspaceData);
    if (!businessProfileHasContext(profile)) {
      throw new HttpsError(
        "failed-precondition",
        "Complete Business Settings before searching for Post Outreach communities.",
      );
    }

    const apiKey = ZERNIO_API_KEY.value();
    const openAiApiKey = OPENAI_API_KEY.value();
    if (!apiKey || !openAiApiKey) {
      throw new HttpsError("failed-precondition", "Post Outreach API secrets are missing.");
    }

    const redditAccount = await resolveCurrentZernioRedditAccount({
      workspaceRef,
      requestedAccountId: data.accountId,
    });

    try {
      const queries = await generateDynamicSearchQueries(profile, openAiApiKey);

      const settled = await Promise.allSettled(
        queries.map(async (query) => ({
          query,
          payload: await searchZernioPosts({
            apiKey,
            accountId: redditAccount.accountId,
            query,
            limit: 35,
            sort: "relevance",
          }),
        })),
      );

      const successfulSearches = settled
        .filter((result) => result.status === "fulfilled")
        .map((result) => result.value);

      if (!successfulSearches.length) {
        throw new Error("Zernio returned no successful community discovery searches.");
      }

      const rawCandidates = collectCommunityCandidates(successfulSearches);
      const enrichedCandidates = await Promise.all(
        rawCandidates.map(async (candidate) => ({
          ...candidate,
          community: await fetchRedditCommunityContext(candidate.name, {
            apiKey,
            accountId: redditAccount.accountId,
          }),
        })),
      );

      const ranked = await rankCommunities(profile, enrichedCandidates, openAiApiKey);
      const byName = new Map(
        enrichedCandidates.map((candidate) => [candidate.name.toLowerCase(), candidate]),
      );

      const communities = ranked
        .filter((ranking) => ranking?.eligible === true)
        .map((ranking) => {
          const source = byName.get(cleanString(ranking.name).replace(/^r\//i, "").toLowerCase());
          if (!source) return null;

          const fitScore = Number(ranking.fitScore || 0);

          // Post Outreach should show communities that are actually worth
          // intentionally posting in. Weak keyword overlap is not enough.
          if (fitScore < 65) return null;

          return {
            name: source.name,
            title: source.community?.title || "",
            description: source.community?.description || "",
            subscribers: source.community?.subscribers || 0,
            rules: source.community?.rules || [],
            rulesAvailable: source.community?.rulesAvailable === true,
            rulesSource: source.community?.rulesSource || "unavailable",
            rulesFetchedAt: source.community?.rulesFetchedAt || null,
            submissionType: source.community?.submissionType || "",
            fitScore,
            audienceFit: ranking.audienceFit,
            reason: ranking.reason,
            suggestedPostAngles: ranking.suggestedPostAngles || [],
            riskNotes: ranking.riskNotes || "",
            matchedQueries: source.matchedQueries,
            samplePosts: source.samplePosts,
            redditUrl: `https://www.reddit.com/r/${source.name}/`,
          };
        })
        .filter(Boolean)
        .sort((a, b) => b.fitScore - a.fitScore)
        .slice(0, MAX_RETURNED_COMMUNITIES);

      await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
        {
          queries,
          communities,
          accountId: redditAccount.accountId,
          generatedAt: nowTimestamp(),
          generatedBy: request.auth.uid,
        },
        { merge: true },
      );

      return { success: true, queries, communities };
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
          ? "Business Settings were too large for community discovery. Bantico now compacts them automatically; please run again after deploying this version."
          : originalError.includes("timed out")
            ? "Community discovery timed out while contacting a provider. Please run it again."
            : "Could not find Post Outreach communities.",
        { originalError },
      );
    }
  },
);

module.exports = { findPostOutreachCommunities };
