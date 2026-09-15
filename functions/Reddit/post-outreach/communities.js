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

const MAX_SEARCH_QUERIES = 12;
const MAX_COMMUNITY_CANDIDATES = 80;
const MAX_RANKING_CANDIDATES = 32;
const MAX_RETURNED_COMMUNITIES = 20;
const TARGET_COMMUNITY_COUNT = 20;
const MAX_DISCOVERY_ROUNDS = 2;
const MIN_COMMUNITY_FIT = 50;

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
      rule.type,
  ).slice(0, 60);

  if (!shortName && !description && !kind) {
    return null;
  }

  return {
    shortName,
    description,
    kind,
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

  return {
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
    rules:
      metadataRulesAvailable
        ? nextRules
        : previousRules,
    rulesAvailable:
      metadataRulesAvailable ||
      existing?.rulesAvailable === true ||
      previousRules.length > 0,
    rulesSource:
      metadataRulesAvailable
        ? cleanString(metadata?.rulesSource) || "available"
        : cleanString(existing?.rulesSource) ||
          (previousRules.length > 0 ? "saved" : "unavailable"),
    rulesFetchedAt:
      metadataRulesAvailable
        ? metadata?.rulesFetchedAt || new Date().toISOString()
        : existing?.rulesFetchedAt || null,
    redditUrl:
      cleanString(existing?.redditUrl) ||
      `https://www.reddit.com/r/${
        cleanString(metadata?.name) ||
        cleanString(existing?.name).replace(/^r\//i, "")
      }/`,
    metadataRefreshedAt: new Date().toISOString(),
  };
}

async function refreshSavedCommunityMetadata({
  workspaceRef,
  communities,
  apiKey,
  accountId,
}) {
  return mapWithConcurrency(
    communities,
    6,
    async (community) => {
      const name = cleanString(community?.name).replace(/^r\//i, "");
      if (!name) return community;

      try {
        const metadata = await fetchRedditCommunityContext(name, {
          apiKey,
          accountId,
        });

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
            lastSeenAt: nowTimestamp(),
          },
          { merge: true },
        );
    },
  );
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
    if (!apiKey || !openAiApiKey) {
      throw new HttpsError("failed-precondition", "Post Outreach API secrets are missing.");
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
      const refreshedSavedCommunities = await refreshSavedCommunityMetadata({
        workspaceRef,
        communities: savedCommunities,
        apiKey,
        accountId: redditAccount.accountId,
      });

      /*
       * Discover enough unique communities to bring the workspace toward the
       * target count. A second round is only used when the first round does not
       * surface enough usable communities.
       */
      const queries = [];
      const excludedCommunityNames = new Set(previouslyFound);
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
                community: await fetchRedditCommunityContext(candidate.name, {
                  apiKey,
                  accountId: redditAccount.accountId,
                }),
              };
            } catch (metadataError) {
              logger.warn("Could not fetch community context during discovery", {
                subreddit: candidate.name,
                error: metadataError?.message || String(metadataError),
              });

              return {
                ...candidate,
                community: {
                  name: candidate.name,
                  title: "",
                  description: "",
                  subscribers: 0,
                  submissionType: "",
                  rules: [],
                  rulesAvailable: false,
                  rulesSource: "unavailable",
                },
              };
            }
          },
        );

        const ranked = await rankCommunities(
          profile,
          enrichedCandidates,
          openAiApiKey,
        );

        const byName = new Map(
          enrichedCandidates.map((candidate) => [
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
        .sort((a, b) => Number(b?.fitScore || 0) - Number(a?.fitScore || 0))
        .slice(0, 60);

      await persistCommunityArchive(
        workspaceRef,
        combinedCommunities,
      );

      await workspaceRef.collection("PostOutreach").doc("communityDiscovery").set(
        {
          queries,
          communities: combinedCommunities,
          accountId: redditAccount.accountId,
          generatedAt: nowTimestamp(),
          generatedBy: request.auth.uid,
          lastRunNewCommunities: newCommunities.length,
        },
        { merge: true },
      );

      return {
        success: true,
        queries,
        communities: newCommunities,
        allCommunities: combinedCommunities,
        newCommunitiesFound: newCommunities.length,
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
