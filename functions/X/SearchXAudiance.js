const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");

const X_BEARER_TOKEN = defineSecret("X_BEARER_TOKEN");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const X_API = "https://api.x.com/2";
const OPENAI_MODEL = "gpt-5.6-luna";

const USER_FIELDS = [
  "created_at",
  "description",
  "location",
  "profile_image_url",
  "public_metrics",
  "url",
  "verified",
  "verified_type",
  "protected",
].join(",");

const FOLLOWERS_PER_PAGE = 100;
const AI_BATCH_SIZE = 20;
const DEFAULT_SCAN_LIMIT = 600;
const MAX_SCAN_LIMIT = 1000;
const DEFAULT_TARGET_MATCHES = 20;
const MAX_TARGET_MATCHES = 25;
const DEFAULT_MIN_SCORE = 45;
const DEFAULT_LOOKBACK_DAYS = 30;
const MAX_LOOKBACK_DAYS = 90;
const ACTIVITY_POSTS_PER_USER = 20;
const ACTIVITY_GROUP_SIZE = 6;
const ACTIVITY_GROUP_CONCURRENCY = 3;
const MAX_ACTIVITY_CANDIDATES = 60;
const GLOBAL_MENTION_MAX_DAYS = 7;
const MENTION_POSTS_PER_PAGE = 100;

function cleanHandle(value = "") {
  return String(value)
    .trim()
    .replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
}

function extractHandleFromQuery(value = "") {
  const match = String(value).match(
    /(?:^|\s)@([A-Za-z0-9_]{1,15})(?=\s|$|[.,!?;:])/,
  );
  return match ? match[1] : "";
}

function normalize(value = "") {
  return String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function errorMessage(error) {
  if (!error) return "Unknown error";
  if (error instanceof Error) return error.message;
  return String(error);
}

function extractOpenAIText(data) {
  if (typeof data?.output_text === "string" && data.output_text) {
    return data.output_text;
  }

  const chunks = [];

  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (
        content?.type === "output_text" &&
        typeof content.text === "string"
      ) {
        chunks.push(content.text);
      }
    }
  }

  return chunks.join("");
}

async function openAIJson({
  name,
  schema,
  instructions,
  input,
  maxOutputTokens = 2500,
}) {
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${OPENAI_API_KEY.value()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: OPENAI_MODEL,
      instructions,
      input,
      max_output_tokens: maxOutputTokens,
      text: {
        format: {
          type: "json_schema",
          name,
          schema,
          strict: true,
        },
      },
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    const message =
      data?.error?.message ||
      data?.message ||
      JSON.stringify(data);

    console.error("[SearchXAudiance] OpenAI error", response.status, data);

    throw new HttpsError(
      "failed-precondition",
      `OpenAI API error ${response.status}: ${message}`,
      { provider: "openai", status: response.status },
    );
  }

  const text = extractOpenAIText(data);

  if (!text) {
    throw new HttpsError(
      "failed-precondition",
      "OpenAI returned no structured output.",
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new HttpsError(
      "failed-precondition",
      "OpenAI returned invalid JSON.",
    );
  }
}

async function xRequest(path, params = {}) {
  const url = new URL(`${X_API}${path}`);

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${X_BEARER_TOKEN.value()}`,
    },
  });

  const data = await response.json();

  if (!response.ok) {
    const message =
      data?.detail ||
      data?.title ||
      data?.errors?.[0]?.detail ||
      data?.errors?.[0]?.message ||
      JSON.stringify(data);

    console.error("[SearchXAudiance] X API error", response.status, data);

    throw new HttpsError(
      "failed-precondition",
      `X API error ${response.status}: ${message}`,
      { provider: "x", status: response.status },
    );
  }

  return data;
}

async function lookupUserByUsername(username) {
  const handle = cleanHandle(username);

  if (!handle) {
    throw new HttpsError("invalid-argument", "Invalid X username.");
  }

  const data = await xRequest(
    `/users/by/username/${encodeURIComponent(handle)}`,
    { "user.fields": USER_FIELDS },
  );

  if (!data.data) {
    throw new HttpsError(
      "not-found",
      `X account @${handle} was not found.`,
    );
  }

  return data.data;
}

async function searchXUsers(brandQuery) {
  const query = String(brandQuery || "")
    .replace(/[^A-Za-z0-9_' ]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 50);

  if (!query) {
    throw new HttpsError(
      "invalid-argument",
      "Could not create an X account search query.",
    );
  }

  const data = await xRequest("/users/search", {
    query,
    max_results: 10,
    "user.fields": USER_FIELDS,
  });

  return data.data || [];
}

async function parseSemanticQuery(query, explicitHandle = "") {
  const parsed = await openAIJson({
    name: "x_audience_query",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        brandQuery: { type: "string" },
        relationshipMode: {
          type: "string",
          enum: ["followers", "mentions"],
        },
        identityCriteria: { type: "string" },
        requiresProfileFilter: { type: "boolean" },
        requiresRecentActivity: { type: "boolean" },
        activityCriteria: { type: "string" },
        lookbackDays: {
          type: "integer",
          minimum: 1,
          maximum: MAX_LOOKBACK_DAYS,
        },
      },
      required: [
        "brandQuery",
        "relationshipMode",
        "identityCriteria",
        "requiresProfileFilter",
        "requiresRecentActivity",
        "activityCriteria",
        "lookbackDays",
      ],
    },
    instructions:
      "Parse a natural-language X prospecting request. " +
      "relationshipMode is a HARD relationship requirement and must preserve exactly what the user asked. " +
      "'followers' means the returned people MUST follow the target X account. " +
      "'mentions' means the returned people are discovered from posts that mention/discuss the target brand; they are NOT required to follow it. " +
      "NEVER reinterpret 'following @brand', 'followers of @brand', or 'people who follow @brand' as mentions. " +
      "NEVER reinterpret 'people mentioning @brand', 'people talking about @brand', or 'people complaining about @brand' as followers unless the user explicitly also says they must follow it. " +
      "If a query says 'followers of @attio who complained about their CRM', relationshipMode='followers'; the CRM complaint is activityCriteria and the post does NOT need to mention Attio. " +
      "If a query says 'founders who complained about Attio', relationshipMode='mentions'; the author does NOT have to follow Attio. " +
      "brandQuery is the company/brand anchoring the relationship. " +
      "identityCriteria describes WHO the person must be based on profile metadata. " +
      "requiresProfileFilter is false when the user wants any person and specifies no role/identity. " +
      "requiresRecentActivity is true when the request includes recent behavior/post intent in addition to the relationship, or when relationshipMode='mentions'. " +
      "activityCriteria contains ONLY extra semantic behavior beyond the hard relationship. " +
      "For relationshipMode='mentions' and a query that only asks for people mentioning the brand, activityCriteria may be empty because the mention itself is already enforced by search. " +
      `lookbackDays defaults to ${DEFAULT_LOOKBACK_DAYS} unless the user explicitly gives another time window. ` +
      "Do not invent requirements. " +
      (explicitHandle
        ? `The exact target X account is @${explicitHandle}. `
        : "") +
      "Examples: " +
      "'Find founders following @attio who complained about their CRM in the last 30 days' => relationshipMode='followers', identityCriteria='founders', requiresProfileFilter=true, requiresRecentActivity=true, activityCriteria='complained or expressed frustration about their CRM', lookbackDays=30. " +
      "'Find founders who complained about @attio' => relationshipMode='mentions', identityCriteria='founders', requiresProfileFilter=true, requiresRecentActivity=true, activityCriteria='complained or expressed frustration about Attio'. " +
      "'Find people mentioning @attio' => relationshipMode='mentions', identityCriteria='any person', requiresProfileFilter=false, requiresRecentActivity=true, activityCriteria=''.",
    input: query,
    maxOutputTokens: 700,
  });

  return applyRelationshipGuardrails(parsed, query, explicitHandle);
}

function applyRelationshipGuardrails(parsed, query, explicitHandle = "") {
  const text = String(query || "").toLowerCase();
  const handle = cleanHandle(explicitHandle).toLowerCase();

  const followWords =
    /\b(following|follows|followed|followers?|people\s+who\s+follow|audience\s+of)\b/i;

  const mentionWords =
    /\b(mentioning|mentions?|mentioned|talking\s+about|talked\s+about|discussing|discussed|complaining\s+about|complained\s+about)\b/i;

  // "following @attio who mentioned HubSpot" must stay a follower search.
  if (followWords.test(text)) {
    return {
      ...parsed,
      relationshipMode: "followers",
    };
  }

  if (handle) {
    const escaped = handle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const mentionTarget = new RegExp(
      `(?:mention(?:ing|ed|s)?|talk(?:ing|ed)?\\s+about|discuss(?:ing|ed)?|complain(?:ing|ed)?\\s+about)[^\\n]{0,40}@?${escaped}\\b`,
      "i",
    );

    if (mentionTarget.test(text)) {
      return {
        ...parsed,
        relationshipMode: "mentions",
      };
    }
  }

  if (mentionWords.test(text) && parsed.relationshipMode === "mentions") {
    return parsed;
  }

  return parsed;
}

async function chooseBrandCandidate(brandQuery, candidates) {
  if (!candidates.length) {
    throw new HttpsError(
      "not-found",
      `No X accounts found for "${brandQuery}".`,
    );
  }

  const wanted = normalize(brandQuery);

  const exact = candidates.find(
    (user) =>
      normalize(user.name) === wanted ||
      normalize(user.username) === wanted,
  );

  if (exact) return exact;
  if (candidates.length === 1) return candidates[0];

  const selection = await openAIJson({
    name: "x_brand_match",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        username: { type: "string" },
        confidence: {
          type: "integer",
          minimum: 0,
          maximum: 100,
        },
      },
      required: ["username", "confidence"],
    },
    instructions:
      "Choose the X account that most likely represents the requested company or brand. " +
      "Use only the supplied candidates. Return an empty username if none is a credible match.",
    input: JSON.stringify({
      requestedBrand: brandQuery,
      candidates: candidates.map((user) => ({
        username: user.username,
        name: user.name,
        bio: user.description || "",
        location: user.location || "",
        followers: user.public_metrics?.followers_count || 0,
        verified: Boolean(user.verified),
      })),
    }),
    maxOutputTokens: 300,
  });

  if (!selection.username || selection.confidence < 45) {
    throw new HttpsError(
      "not-found",
      `Could not confidently resolve "${brandQuery}" to an X account.`,
    );
  }

  const chosen = candidates.find(
    (user) =>
      user.username.toLowerCase() ===
      selection.username.toLowerCase(),
  );

  if (!chosen) {
    throw new HttpsError(
      "not-found",
      "The selected X account was not in the candidate list.",
    );
  }

  return chosen;
}

async function resolveBrand({ brandUsername, brandQuery }) {
  if (brandUsername) {
    return lookupUserByUsername(brandUsername);
  }

  const explicitHandle = String(brandQuery || "").match(
    /@([A-Za-z0-9_]{1,15})/,
  );

  if (explicitHandle) {
    return lookupUserByUsername(explicitHandle[1]);
  }

  const candidates = await searchXUsers(brandQuery);
  return chooseBrandCandidate(brandQuery, candidates);
}

async function getFollowersPage(
  userId,
  maxResults,
  paginationToken,
) {
  const data = await xRequest(`/users/${userId}/followers`, {
    max_results: maxResults,
    pagination_token: paginationToken || undefined,
    "user.fields": USER_FIELDS,
  });

  return {
    followers: data.data || [],
    nextToken: data.meta?.next_token || null,
    resultCount: data.meta?.result_count || 0,
  };
}

function isoDaysAgo(days) {
  return new Date(
    Date.now() - clampInt(days, 1, MAX_LOOKBACK_DAYS, DEFAULT_LOOKBACK_DAYS) * 86400000,
  ).toISOString();
}

async function getRecentPosts(user, lookbackDays) {
  try {
    const data = await xRequest(`/users/${user.id}/tweets`, {
      max_results: ACTIVITY_POSTS_PER_USER,
      start_time: isoDaysAgo(lookbackDays),
      exclude: "retweets",
      "tweet.fields": "id,text,created_at,lang,public_metrics,referenced_tweets",
    });

    return {
      user,
      posts: Array.isArray(data.data) ? data.data : [],
      error: null,
    };
  } catch (error) {
    console.error(
      `[SearchXAudiance] Could not load recent posts for @${user.username}`,
      error,
    );

    return {
      user,
      posts: [],
      error: errorMessage(error),
    };
  }
}

async function mapGroupsWithConcurrency(groups, concurrency, worker) {
  const results = new Array(groups.length);
  let nextIndex = 0;

  async function runWorker() {
    while (true) {
      const index = nextIndex;
      nextIndex += 1;

      if (index >= groups.length) return;

      results[index] = await worker(groups[index], index);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, groups.length) },
    () => runWorker(),
  );

  await Promise.all(workers);
  return results;
}

function buildCandidateProfile(user, decision = null) {
  return {
    user,
    profileDecision: decision,
  };
}

async function qualifyProfileCandidates({
  followers,
  identityCriteria,
  requiresProfileFilter,
  brand,
  minScore,
}) {
  if (!requiresProfileFilter) {
    return prioritizeFollowers(followers, identityCriteria).map((user) =>
      buildCandidateProfile(user, null),
    );
  }

  const prioritized = prioritizeFollowers(followers, identityCriteria);
  const batches = [];

  for (let i = 0; i < prioritized.length; i += AI_BATCH_SIZE) {
    batches.push(prioritized.slice(i, i + AI_BATCH_SIZE));
  }

  const candidateMap = new Map();

  await Promise.all(
    batches.map(async (batch) => {
      const decisions = await classifyBatch(identityCriteria, brand, batch);
      const byId = new Map(decisions.map((item) => [item.id, item]));

      for (const user of batch) {
        const decision = byId.get(user.id);

        if (
          decision?.match === true &&
          Number(decision.score || 0) >= minScore
        ) {
          candidateMap.set(
            user.id,
            buildCandidateProfile(user, decision),
          );
        }
      }
    }),
  );

  return prioritized
    .filter((user) => candidateMap.has(user.id))
    .map((user) => candidateMap.get(user.id));
}

async function classifyActivityBatch({
  activityCriteria,
  lookbackDays,
  candidates,
}) {
  const result = await openAIJson({
    name: "x_recent_activity_matches",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        results: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              id: { type: "string" },
              match: { type: "boolean" },
              score: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              reason: { type: "string" },
              evidencePostId: { type: "string" },
              evidenceText: { type: "string" },
              evidenceCreatedAt: { type: "string" },
              tags: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: [
              "id",
              "match",
              "score",
              "reason",
              "evidencePostId",
              "evidenceText",
              "evidenceCreatedAt",
              "tags",
            ],
          },
        },
      },
      required: ["results"],
    },
    instructions:
      `Evaluate whether each person's own X posts from the last ${lookbackDays} days satisfy the requested recent-activity intent. ` +
      "Use only the supplied posts. Do not infer activity from the bio. " +
      "Semantic matches are allowed: a complaint does not need to use the exact word 'complaint'; frustration, switching tools, workflow pain, dissatisfaction, or asking for alternatives may qualify when relevant. " +
      "Do not count retweeted content as the person's own opinion. " +
      "If there is no clear evidence in the supplied posts, set match=false. " +
      "For a match, copy one short evidence post excerpt exactly from the supplied post text, and return its post id and created_at. " +
      "Keep reason short and evidence-based.",
    input: JSON.stringify({
      activityCriteria,
      people: candidates.map(({ user, posts }) => ({
        id: user.id,
        name: user.name || "",
        username: user.username || "",
        bio: user.description || "",
        posts: posts.map((post) => ({
          id: post.id,
          text: post.text || "",
          created_at: post.created_at || "",
          lang: post.lang || "",
        })),
      })),
    }),
    maxOutputTokens: 2600,
  });

  return result.results || [];
}

function activityMatchToResult({
  candidate,
  activityDecision,
}) {
  const user = candidate.user;
  const profileDecision = candidate.profileDecision;

  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.description || "",
    location: user.location || "",
    profileImageUrl: user.profile_image_url || "",
    followersCount: user.public_metrics?.followers_count || 0,
    followingCount: user.public_metrics?.following_count || 0,
    verified: Boolean(user.verified),
    xUrl: `https://x.com/${user.username}`,
    score: activityDecision.score,
    reason: activityDecision.reason,
    role: profileDecision?.role || "",
    company: profileDecision?.company || "",
    tags: [
      ...(Array.isArray(profileDecision?.tags) ? profileDecision.tags : []),
      ...(Array.isArray(activityDecision.tags) ? activityDecision.tags : []),
    ],
    activityEvidence: activityDecision.evidenceText || "",
    activityCreatedAt: activityDecision.evidenceCreatedAt || "",
    activityPostUrl: activityDecision.evidencePostId
      ? `https://x.com/${user.username}/status/${activityDecision.evidencePostId}`
      : "",
  };
}

async function findRecentActivityMatches({
  followers,
  parsed,
  brand,
  minScore,
  targetMatches,
  alreadyMatched,
  alreadyScanned,
  alreadyActivityChecked,
  request,
  response,
  activityCandidateBudget,
}) {
  let candidates = await qualifyProfileCandidates({
    followers,
    identityCriteria: parsed.identityCriteria,
    requiresProfileFilter: parsed.requiresProfileFilter,
    brand,
    minScore,
  });

  candidates = candidates.slice(0, activityCandidateBudget);

  if (request.acceptsStreaming) {
    response.sendChunk({
      type: "status",
      stage: "checking_recent_posts",
      message: `Checking recent posts from ${candidates.length} likely matches…`,
      scanned: alreadyScanned + followers.length,
      matched: alreadyMatched,
      activityChecked: alreadyActivityChecked,
    });
  }

  if (!candidates.length) {
    return {
      matches: [],
      scanned: alreadyScanned + followers.length,
      matched: alreadyMatched,
      activityChecked: alreadyActivityChecked,
      activityCandidatesUsed: 0,
    };
  }

  const groups = [];

  for (let i = 0; i < candidates.length; i += ACTIVITY_GROUP_SIZE) {
    groups.push(candidates.slice(i, i + ACTIVITY_GROUP_SIZE));
  }

  const emittedIds = new Set();
  const matches = [];
  let matched = alreadyMatched;
  let activityChecked = alreadyActivityChecked;
  let successfulTimelineReads = 0;
  let firstTimelineError = "";

  await mapGroupsWithConcurrency(
    groups,
    ACTIVITY_GROUP_CONCURRENCY,
    async (group) => {
      const timelines = await Promise.all(
        group.map(({ user }) =>
          getRecentPosts(user, parsed.lookbackDays),
        ),
      );

      for (const item of timelines) {
        if (!item.error) {
          successfulTimelineReads += 1;
        } else if (!firstTimelineError) {
          firstTimelineError = item.error;
        }
      }

      const withPosts = timelines
        .map((timeline) => {
          const original = group.find(
            (candidate) => candidate.user.id === timeline.user.id,
          );

          return {
            ...original,
            posts: timeline.posts,
          };
        })
        .filter((candidate) => candidate.posts.length > 0);

      activityChecked += group.length;

      if (!withPosts.length) {
        if (request.acceptsStreaming) {
          response.sendChunk({
            type: "progress",
            scanned: alreadyScanned + followers.length,
            matched,
            activityChecked,
          });
        }
        return;
      }

      const activityDecisions = await classifyActivityBatch({
        activityCriteria: parsed.activityCriteria,
        lookbackDays: parsed.lookbackDays,
        candidates: withPosts,
      });

      const byId = new Map(
        activityDecisions.map((item) => [item.id, item]),
      );

      for (const candidate of withPosts) {
        if (matched >= targetMatches) break;

        const activityDecision = byId.get(candidate.user.id);

        if (
          !activityDecision?.match ||
          Number(activityDecision.score || 0) < minScore ||
          emittedIds.has(candidate.user.id)
        ) {
          continue;
        }

        const match = activityMatchToResult({
          candidate,
          activityDecision,
        });

        emittedIds.add(candidate.user.id);
        matches.push(match);
        matched += 1;

        if (request.acceptsStreaming) {
          response.sendChunk({
            type: "match",
            match,
            scanned: alreadyScanned + followers.length,
            matched,
            activityChecked,
          });
        }
      }

      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "progress",
          scanned: alreadyScanned + followers.length,
          matched,
          activityChecked,
        });
      }
    },
  );

  if (
    candidates.length > 0 &&
    successfulTimelineReads === 0 &&
    firstTimelineError
  ) {
    throw new HttpsError(
      "failed-precondition",
      `X could not return recent posts for the candidate profiles: ${firstTimelineError}`,
    );
  }

  return {
    matches,
    scanned: alreadyScanned + followers.length,
    matched,
    activityChecked,
    activityCandidatesUsed: candidates.length,
  };
}


function sanitizeXSearchTerm(value = "") {
  return String(value)
    .replace(/["\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function searchPostsMentioningBrand({
  brand,
  lookbackDays,
  paginationToken,
  maxResults = MENTION_POSTS_PER_PAGE,
}) {
  const effectiveLookbackDays = Math.min(
    clampInt(
      lookbackDays,
      1,
      MAX_LOOKBACK_DAYS,
      DEFAULT_LOOKBACK_DAYS,
    ),
    GLOBAL_MENTION_MAX_DAYS,
  );

  const brandName = sanitizeXSearchTerm(brand.name);
  const terms = [`@${brand.username}`];

  if (
    brandName &&
    normalize(brandName) !== normalize(brand.username)
  ) {
    terms.push(`"${brandName}"`);
  }

  const data = await xRequest("/tweets/search/recent", {
    query: `(${terms.join(" OR ")}) -is:retweet`,
    max_results: Math.max(10, Math.min(100, maxResults)),
    next_token: paginationToken || undefined,
    start_time: isoDaysAgo(effectiveLookbackDays),
    expansions: "author_id",
    "tweet.fields": "id,text,created_at,lang,public_metrics,author_id",
    "user.fields": USER_FIELDS,
  });

  const users = Array.isArray(data.includes?.users)
    ? data.includes.users
    : [];

  const usersById = new Map(
    users.map((user) => [user.id, user]),
  );

  const postsByAuthor = new Map();

  for (const post of data.data || []) {
    const authorId = post.author_id;
    if (!authorId || !usersById.has(authorId)) continue;

    if (!postsByAuthor.has(authorId)) {
      postsByAuthor.set(authorId, []);
    }

    postsByAuthor.get(authorId).push(post);
  }

  const candidates = [];

  for (const [authorId, posts] of postsByAuthor.entries()) {
    candidates.push({
      user: usersById.get(authorId),
      posts,
    });
  }

  return {
    candidates,
    postsScanned: Array.isArray(data.data) ? data.data.length : 0,
    nextToken: data.meta?.next_token || null,
    effectiveLookbackDays,
  };
}

function mentionCandidateToResult({
  candidate,
  profileDecision,
  post,
  reason,
  score = 100,
  tags = [],
}) {
  const user = candidate.user;

  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.description || "",
    location: user.location || "",
    profileImageUrl: user.profile_image_url || "",
    followersCount: user.public_metrics?.followers_count || 0,
    followingCount: user.public_metrics?.following_count || 0,
    verified: Boolean(user.verified),
    xUrl: `https://x.com/${user.username}`,
    score,
    reason,
    role: profileDecision?.role || "",
    company: profileDecision?.company || "",
    tags: [
      ...(Array.isArray(profileDecision?.tags) ? profileDecision.tags : []),
      ...tags,
    ],
    activityEvidence: post?.text || "",
    activityCreatedAt: post?.created_at || "",
    activityPostUrl: post?.id
      ? `https://x.com/${user.username}/status/${post.id}`
      : "",
  };
}

async function findMentionAudiencePage({
  brand,
  parsed,
  minScore,
  targetMatches,
  alreadyMatched,
  alreadyScanned,
  request,
  response,
  paginationToken,
}) {
  const mentionPage = await searchPostsMentioningBrand({
    brand,
    lookbackDays: parsed.lookbackDays,
    paginationToken,
    maxResults: MENTION_POSTS_PER_PAGE,
  });

  if (request.acceptsStreaming) {
    response.sendChunk({
      type: "status",
      stage: "checking_mentions",
      message: `Found ${mentionPage.postsScanned} recent posts mentioning ${brand.name} · qualifying authors…`,
      scanned: alreadyScanned + mentionPage.postsScanned,
      matched: alreadyMatched,
      scanUnit: "posts",
    });
  }

  if (!mentionPage.candidates.length) {
    return {
      matches: [],
      scanned: alreadyScanned + mentionPage.postsScanned,
      matched: alreadyMatched,
      nextToken: mentionPage.nextToken,
      effectiveLookbackDays: mentionPage.effectiveLookbackDays,
    };
  }

  const rawUsers = mentionPage.candidates.map((item) => item.user);

  const profileCandidates = await qualifyProfileCandidates({
    followers: rawUsers,
    identityCriteria: parsed.identityCriteria,
    requiresProfileFilter: parsed.requiresProfileFilter,
    brand,
    minScore,
  });

  const profileById = new Map(
    profileCandidates.map((candidate) => [
      candidate.user.id,
      candidate.profileDecision,
    ]),
  );

  const eligible = mentionPage.candidates.filter((candidate) =>
    profileById.has(candidate.user.id),
  );

  // If the mention itself is the only requested activity, the X search is the hard filter.
  if (!String(parsed.activityCriteria || "").trim()) {
    const matches = [];
    let matched = alreadyMatched;

    for (const candidate of eligible) {
      if (matched >= targetMatches) break;

      const post = candidate.posts[0];
      const match = mentionCandidateToResult({
        candidate,
        profileDecision: profileById.get(candidate.user.id),
        post,
        reason: `Recently mentioned ${brand.name} on X.`,
        score: 100,
        tags: ["brand mention"],
      });

      matches.push(match);
      matched += 1;

      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "match",
          match,
          scanned: alreadyScanned + mentionPage.postsScanned,
          matched,
          scanUnit: "posts",
        });
      }
    }

    return {
      matches,
      scanned: alreadyScanned + mentionPage.postsScanned,
      matched,
      nextToken: mentionPage.nextToken,
      effectiveLookbackDays: mentionPage.effectiveLookbackDays,
    };
  }

  const groups = [];

  for (let i = 0; i < eligible.length; i += ACTIVITY_GROUP_SIZE) {
    groups.push(eligible.slice(i, i + ACTIVITY_GROUP_SIZE));
  }

  const matches = [];
  const emitted = new Set();
  let matched = alreadyMatched;

  await mapGroupsWithConcurrency(
    groups,
    ACTIVITY_GROUP_CONCURRENCY,
    async (group) => {
      const decisions = await classifyActivityBatch({
        activityCriteria: parsed.activityCriteria,
        lookbackDays: mentionPage.effectiveLookbackDays,
        candidates: group,
      });

      const byId = new Map(
        decisions.map((decision) => [decision.id, decision]),
      );

      for (const candidate of group) {
        if (matched >= targetMatches) break;

        const decision = byId.get(candidate.user.id);

        if (
          !decision?.match ||
          Number(decision.score || 0) < minScore ||
          emitted.has(candidate.user.id)
        ) {
          continue;
        }

        const evidencePost =
          candidate.posts.find(
            (post) => post.id === decision.evidencePostId,
          ) || candidate.posts[0];

        const match = mentionCandidateToResult({
          candidate,
          profileDecision: profileById.get(candidate.user.id),
          post: evidencePost,
          reason: decision.reason,
          score: decision.score,
          tags: Array.isArray(decision.tags) ? decision.tags : [],
        });

        emitted.add(candidate.user.id);
        matches.push(match);
        matched += 1;

        if (request.acceptsStreaming) {
          response.sendChunk({
            type: "match",
            match,
            scanned: alreadyScanned + mentionPage.postsScanned,
            matched,
            scanUnit: "posts",
          });
        }
      }
    },
  );

  if (request.acceptsStreaming) {
    response.sendChunk({
      type: "progress",
      scanned: alreadyScanned + mentionPage.postsScanned,
      matched,
      scanUnit: "posts",
    });
  }

  return {
    matches,
    scanned: alreadyScanned + mentionPage.postsScanned,
    matched,
    nextToken: mentionPage.nextToken,
    effectiveLookbackDays: mentionPage.effectiveLookbackDays,
  };
}


function compactProfile(user) {
  return {
    id: user.id,
    name: user.name || "",
    username: user.username || "",
    bio: user.description || "",
    location: user.location || "",
    url: user.url || "",
    verified: Boolean(user.verified),
    verifiedType: user.verified_type || "",
    protected: Boolean(user.protected),
    followersCount: user.public_metrics?.followers_count || 0,
    followingCount: user.public_metrics?.following_count || 0,
    postCount: user.public_metrics?.post_count || 0,
  };
}

function publicBrand(user) {
  return {
    id: user.id,
    name: user.name,
    username: user.username,
    bio: user.description || "",
    location: user.location || "",
    profileImageUrl: user.profile_image_url || "",
    followersCount: user.public_metrics?.followers_count || 0,
    followingCount: user.public_metrics?.following_count || 0,
    verified: Boolean(user.verified),
    xUrl: `https://x.com/${user.username}`,
  };
}

function tokenizeCriteria(criteria) {
  const stopWords = new Set([
    "and",
    "or",
    "the",
    "a",
    "an",
    "of",
    "for",
    "who",
    "are",
    "is",
    "with",
    "in",
    "to",
    "from",
    "people",
    "person",
    "companies",
    "company",
    "following",
    "followers",
  ]);

  return normalize(criteria)
    .split(" ")
    .filter(
      (token) =>
        token.length >= 3 &&
        !stopWords.has(token),
    );
}

function profilePriority(user, criteria) {
  const text = normalize(
    [
      user.name,
      user.username,
      user.description,
      user.location,
    ].join(" "),
  );

  let score = user.description ? 5 : 0;

  const roleSignals = [
    "founder",
    "cofounder",
    "co founder",
    "ceo",
    "owner",
    "operator",
    "investor",
    "partner",
    "director",
    "head",
    "vp",
    "president",
    "entrepreneur",
    "building",
    "build",
    "saas",
    "startup",
    "agency",
    "marketing",
    "growth",
    "sales",
    "engineer",
  ];

  for (const signal of roleSignals) {
    if (text.includes(signal)) score += 2;
  }

  for (const token of tokenizeCriteria(criteria)) {
    if (text.includes(token)) score += 3;
  }

  return score;
}

function prioritizeFollowers(followers, criteria) {
  return [...followers].sort(
    (a, b) =>
      profilePriority(b, criteria) -
      profilePriority(a, criteria),
  );
}

async function classifyBatch(criteria, brand, users) {
  const result = await openAIJson({
    name: "x_prospect_matches",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        results: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            properties: {
              id: { type: "string" },
              match: { type: "boolean" },
              score: {
                type: "integer",
                minimum: 0,
                maximum: 100,
              },
              reason: { type: "string" },
              role: { type: "string" },
              company: { type: "string" },
              tags: {
                type: "array",
                items: { type: "string" },
              },
            },
            required: [
              "id",
              "match",
              "score",
              "reason",
              "role",
              "company",
              "tags",
            ],
          },
        },
      },
      required: ["results"],
    },
    instructions:
      "Qualify B2B prospects from public X profile metadata. " +
      "Every supplied profile already follows the target brand, so do not evaluate that relationship again. " +
      "Match the user's requested criteria semantically, not by exact wording. " +
      "Use only supplied metadata and never invent a job title, employer, location, company type, or identity. " +
      "Prefer useful recall while remaining evidence-based. " +
      "Founder and co-founder are equivalent for founder requests. CEO/president/owner can be relevant when the request allows senior startup leaders. " +
      "For a startup request, language such as founder, co-founder, building a company/product, entrepreneur or CEO is positive evidence. " +
      "For a SaaS/software request, require an explicit software, SaaS, app, platform, tech product or business-software signal. " +
      "If evidence is weak or absent, set match=false. " +
      "Keep reason to one short sentence.",
    input: JSON.stringify({
      targetBrand: {
        name: brand.name,
        username: brand.username,
        bio: brand.description || "",
      },
      criteria,
      profiles: users.map(compactProfile),
    }),
    maxOutputTokens: 2500,
  });

  return result.results || [];
}

function mergeMatches(
  followers,
  decisions,
  minScore,
  maxMatches,
) {
  const byId = new Map(
    decisions.map((item) => [item.id, item]),
  );

  return followers
    .map((user) => {
      const ai = byId.get(user.id);
      if (!ai) return null;

      return {
        id: user.id,
        name: user.name,
        username: user.username,
        bio: user.description || "",
        location: user.location || "",
        profileImageUrl: user.profile_image_url || "",
        followersCount:
          user.public_metrics?.followers_count || 0,
        followingCount:
          user.public_metrics?.following_count || 0,
        verified: Boolean(user.verified),
        xUrl: `https://x.com/${user.username}`,
        score: ai.score,
        reason: ai.reason,
        role: ai.role,
        company: ai.company,
        tags: ai.tags,
      };
    })
    .filter(Boolean)
    .filter((item) => {
      const ai = byId.get(item.id);
      return ai?.match === true && item.score >= minScore;
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, maxMatches);
}

async function classifyPageFast({
  followers,
  criteria,
  brand,
  minScore,
  targetMatches,
  alreadyMatched,
  alreadyScanned,
  request,
  response,
}) {
  const prioritized = prioritizeFollowers(
    followers,
    criteria,
  );

  const batches = [];

  for (
    let i = 0;
    i < prioritized.length;
    i += AI_BATCH_SIZE
  ) {
    batches.push(
      prioritized.slice(i, i + AI_BATCH_SIZE),
    );
  }

  const emittedIds = new Set();
  const pageMatches = [];

  let matched = alreadyMatched;
  let completedProfiles = 0;
  let firstError = null;
  let successfulBatches = 0;

  const tasks = batches.map(async (batch) => {
    try {
      const decisions = await classifyBatch(
        criteria,
        brand,
        batch,
      );

      successfulBatches += 1;

      const matches = mergeMatches(
        batch,
        decisions,
        minScore,
        targetMatches,
      );

      completedProfiles += batch.length;

      for (const match of matches) {
        if (matched >= targetMatches) break;
        if (emittedIds.has(match.id)) continue;

        emittedIds.add(match.id);
        pageMatches.push(match);
        matched += 1;

        if (request.acceptsStreaming) {
          response.sendChunk({
            type: "match",
            match,
            scanned:
              alreadyScanned + completedProfiles,
            matched,
          });
        }
      }

      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "progress",
          scanned:
            alreadyScanned + completedProfiles,
          matched,
        });
      }
    } catch (error) {
      if (!firstError) firstError = error;

      console.error(
        "[SearchXAudiance] Classification batch failed",
        error,
      );

      completedProfiles += batch.length;

      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "progress",
          scanned:
            alreadyScanned + completedProfiles,
          matched,
        });
      }
    }
  });

  await Promise.all(tasks);

  if (
    successfulBatches === 0 &&
    firstError
  ) {
    throw firstError;
  }

  return {
    matches: pageMatches,
    scanned:
      alreadyScanned + followers.length,
    matched,
  };
}

exports.resolveXBrandAccount = onCall(
  {
    secrets: [X_BEARER_TOKEN],
    timeoutSeconds: 60,
    memory: "256MiB",
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Sign in first.",
      );
    }

    const brand = String(
      request.data?.brand || "",
    ).trim();

    if (!brand) {
      throw new HttpsError(
        "invalid-argument",
        "brand is required.",
      );
    }

    const explicit = cleanHandle(brand);

    if (
      /^[A-Za-z0-9_]{1,15}$/.test(explicit) &&
      (
        brand.startsWith("@") ||
        /x\.com/i.test(brand)
      )
    ) {
      const user =
        await lookupUserByUsername(explicit);

      return {
        selected: publicBrand(user),
        candidates: [publicBrand(user)],
      };
    }

    const candidates =
      await searchXUsers(brand);

    const selected =
      await chooseBrandCandidate(
        brand,
        candidates,
      );

    return {
      selected: publicBrand(selected),
      candidates:
        candidates.map(publicBrand),
    };
  },
);

exports.searchXBrandAudience = onCall(
  {
    secrets: [
      X_BEARER_TOKEN,
      OPENAI_API_KEY,
    ],
    timeoutSeconds: 240,
    memory: "512MiB",
  },
  async (request, response) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "Sign in first.",
      );
    }

    const query = String(
      request.data?.query || "",
    ).trim();

    if (!query) {
      throw new HttpsError(
        "invalid-argument",
        'query is required, for example: "Find founders following @attio who complained about their CRM"',
      );
    }

    const suppliedBrandUsername =
      cleanHandle(
        request.data?.brandUsername || "",
      );

    const explicitHandle =
      suppliedBrandUsername ||
      extractHandleFromQuery(query);

    const scanLimit = clampInt(
      request.data?.scanLimit,
      100,
      MAX_SCAN_LIMIT,
      DEFAULT_SCAN_LIMIT,
    );

    const targetMatches = clampInt(
      request.data?.targetMatches ??
        request.data?.maxMatches,
      1,
      MAX_TARGET_MATCHES,
      DEFAULT_TARGET_MATCHES,
    );

    const minScore = clampInt(
      request.data?.minScore,
      0,
      100,
      DEFAULT_MIN_SCORE,
    );

    let paginationToken = String(
      request.data?.paginationToken || "",
    ).trim() || null;

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "status",
        stage: "understanding",
        message: "Understanding your search…",
      });
    }

    let parsed;
    let brand;

    if (explicitHandle) {
      const [parsedResult, brandResult] = await Promise.all([
        parseSemanticQuery(query, explicitHandle),
        lookupUserByUsername(explicitHandle),
      ]);

      parsed = parsedResult;
      brand = brandResult;
    } else {
      parsed = await parseSemanticQuery(query, "");

      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "status",
          stage: "resolving_brand",
          message: `Finding ${parsed.brandQuery} on X…`,
        });
      }

      brand = await resolveBrand({
        brandUsername: "",
        brandQuery: parsed.brandQuery,
      });
    }

    const scanUnit =
      parsed.relationshipMode === "mentions"
        ? "posts"
        : "followers";

    const interpreted = {
      brandQuery: parsed.brandQuery,
      brandUsername:
        explicitHandle || brand.username,
      criteria: parsed.identityCriteria,
      identityCriteria: parsed.identityCriteria,
      relationship: parsed.relationshipMode,
      requiresRecentActivity: parsed.requiresRecentActivity,
      activityCriteria: parsed.activityCriteria,
      lookbackDays: parsed.lookbackDays,
    };

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "brand",
        brand: publicBrand(brand),
        interpreted,
        scanUnit,
      });

      response.sendChunk({
        type: "status",
        stage: "searching",
        message:
          parsed.relationshipMode === "followers"
            ? parsed.requiresRecentActivity
              ? `Finding people who FOLLOW @${brand.username}, then checking their recent posts…`
              : `Searching people who FOLLOW @${brand.username}…`
            : `Searching recent posts that MENTION ${brand.name}; following @${brand.username} is not required…`,
        scanUnit,
      });
    }

    const allMatches = [];
    const seenMatchIds = new Set();

    let scanned = 0;
    let matched = 0;
    let activityChecked = 0;
    let activityCandidatesUsed = 0;
    let nextToken = paginationToken;
    let effectiveLookbackDays = parsed.lookbackDays;

    if (parsed.relationshipMode === "mentions") {
      while (
        scanned < scanLimit &&
        matched < targetMatches
      ) {
        const pageResult = await findMentionAudiencePage({
          brand,
          parsed,
          minScore,
          targetMatches,
          alreadyMatched: matched,
          alreadyScanned: scanned,
          request,
          response,
          paginationToken: nextToken,
        });

        for (const match of pageResult.matches) {
          if (seenMatchIds.has(match.id)) continue;
          seenMatchIds.add(match.id);
          allMatches.push(match);
        }

        scanned = pageResult.scanned;
        matched = pageResult.matched;
        nextToken = pageResult.nextToken;
        effectiveLookbackDays =
          pageResult.effectiveLookbackDays;

        if (!nextToken) break;
      }
    } else {
      while (
        scanned < scanLimit &&
        matched < targetMatches
      ) {
        const remaining =
          scanLimit - scanned;

        const pageSize = Math.min(
          FOLLOWERS_PER_PAGE,
          remaining,
        );

        const page =
          await getFollowersPage(
            brand.id,
            pageSize,
            nextToken,
          );

        if (!page.followers.length) {
          nextToken = null;
          break;
        }

        let pageResult;

        if (parsed.requiresRecentActivity) {
          const remainingActivityBudget = Math.max(
            0,
            MAX_ACTIVITY_CANDIDATES - activityCandidatesUsed,
          );

          if (remainingActivityBudget === 0) {
            break;
          }

          pageResult = await findRecentActivityMatches({
            followers: page.followers,
            parsed,
            brand,
            minScore,
            targetMatches,
            alreadyMatched: matched,
            alreadyScanned: scanned,
            alreadyActivityChecked: activityChecked,
            request,
            response,
            activityCandidateBudget: remainingActivityBudget,
          });

          activityChecked = pageResult.activityChecked;
          activityCandidatesUsed +=
            pageResult.activityCandidatesUsed;
        } else {
          pageResult = await classifyPageFast({
            followers: page.followers,
            criteria: parsed.identityCriteria,
            brand,
            minScore,
            targetMatches,
            alreadyMatched: matched,
            alreadyScanned: scanned,
            request,
            response,
          });
        }

        for (const match of pageResult.matches) {
          if (seenMatchIds.has(match.id)) continue;
          seenMatchIds.add(match.id);
          allMatches.push(match);
        }

        scanned = pageResult.scanned;
        matched = pageResult.matched;
        nextToken = page.nextToken;

        if (!nextToken) break;

        if (
          request.acceptsStreaming &&
          matched < targetMatches &&
          scanned < scanLimit
        ) {
          response.sendChunk({
            type: "status",
            stage: "searching_more",
            message: parsed.requiresRecentActivity
              ? `${matched} matches so far · checking more FOLLOWERS and their recent posts…`
              : `${matched} matches so far · searching more FOLLOWERS…`,
            scanned,
            matched,
            activityChecked,
            scanUnit: "followers",
          });
        }
      }
    }

    const finalMatches =
      allMatches.slice(0, targetMatches);

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "done",
        scanned,
        matched: finalMatches.length,
        targetMatches,
        scanLimit,
        nextToken,
        hasMore: Boolean(nextToken),
        activityChecked,
        scanUnit,
        relationship: parsed.relationshipMode,
        effectiveLookbackDays,
      });
    }

    return {
      query,
      interpreted,
      brand: publicBrand(brand),
      scanned,
      matched: finalMatches.length,
      targetMatches,
      scanLimit,
      matches: finalMatches,
      nextToken,
      hasMore: Boolean(nextToken),
      activityChecked,
      scanUnit,
      effectiveLookbackDays,
    };
  },
);

