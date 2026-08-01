"use strict";

const { createHash } = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  logger,
} = require("firebase-functions");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret(
  "ZERNIO_API_KEY"
);

const OPENAI_API_KEY = defineSecret(
  "OPENAI_API_KEY"
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const REDDIT_PUBLIC_API_BASE_URL =
  "https://www.reddit.com";

const REDDIT_USER_AGENT =
  "Bantico/1.0 (Reddit relationship discovery)";

const REDDIT_PROFILE_CACHE_TTL_MS =
  24 * 60 * 60 * 1000;

const REDDIT_PROFILE_FAILURE_CACHE_TTL_MS =
  5 * 60 * 1000;

const REDDIT_PROFILE_CACHE_VERSION = 5;

const REDDIT_PROFILE_FETCH_CONCURRENCY = 4;
const REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST = 12;
const REDDIT_PROFILE_REQUEST_TIMEOUT_MS = 4500;

const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

const ALLOWED_SORT_VALUES = new Set([
  "relevance",
  "hot",
  "top",
  "new",
  "comments",
]);

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":"),
    )
    .digest("hex");
}

function getRetryDelayMs(response, attempt) {
  const retryAfter =
    response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000,
      );
    }

    const retryAt = Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000,
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(error) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message = getErrorMessage(error)
    .toLowerCase();

  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("socket") ||
    message.includes("timeout")
  );
}

async function zernioGet(
  path,
  apiKey,
  attempt = 1,
) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const retryable =
        response.status === 429 ||
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs = getRetryDelayMs(
          response,
          attempt,
        );

        logger.warn(
          "Retrying Zernio Reddit search request",
          {
            path,
            status: response.status,
            attempt,
            delayMs,
          },
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1,
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(body || {});

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`,
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(error) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 * 2 ** (attempt - 1);

      logger.warn(
        "Retrying Zernio Reddit search network request",
        {
          path,
          attempt,
          delayMs,
          error: getErrorMessage(error),
        },
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1,
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


function decodeRedditUrl(value) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value
    .trim()
    .replaceAll("&amp;", "&");

  return normalized || null;
}

function getFirstRedditImageUrl(...values) {
  for (const value of values) {
    const normalized = decodeRedditUrl(value);

    if (normalized) {
      return normalized;
    }
  }

  return null;
}

function normalizeRedditUsername(value) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value
    .trim()
    .replace(/^u\//i, "");

  if (
    !normalized ||
    normalized === "[deleted]" ||
    normalized === "AutoModerator"
  ) {
    return null;
  }

  return normalized;
}

function extractPublicLinks(...values) {
  const links = new Set();
  const pattern = /https?:\/\/[^\s<>()\[\]{}"']+/gi;

  for (const value of values) {
    if (typeof value !== "string") {
      continue;
    }

    const matches = value.match(pattern) || [];

    for (const match of matches) {
      const normalized = match
        .replace(/[.,!?;:]+$/, "")
        .trim();

      if (normalized) {
        links.add(normalized);
      }
    }
  }

  return [...links];
}

async function redditPublicGet(path) {
  const controller = new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REDDIT_PROFILE_REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${REDDIT_PUBLIC_API_BASE_URL}${path}`,
      {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": REDDIT_USER_AGENT,
        },
        signal: controller.signal,
      },
    );

    const rawBody = await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const error = new Error(
        `Reddit public API returned HTTP ${response.status}`,
      );

      error.status = response.status;
      throw error;
    }

    if (!body || typeof body !== "object") {
      throw new Error(
        "Reddit public profile returned an invalid response.",
      );
    }

    return body;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeRedditProfile(
  username,
  response,
) {
  const data =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : {};

  const subreddit =
    data.subreddit &&
    typeof data.subreddit === "object"
      ? data.subreddit
      : {};

  const publicDescription =
    typeof subreddit.public_description === "string"
      ? subreddit.public_description.trim()
      : "";

  const publicDescriptionHtml =
    typeof subreddit.public_description_html === "string"
      ? subreddit.public_description_html
      : null;

  const profileTitle =
    typeof subreddit.title === "string"
      ? subreddit.title.trim()
      : "";

  const avatarUrl = getFirstRedditImageUrl(
    data.snoovatar_img,
    data.icon_img,
    subreddit.icon_img,
    subreddit.community_icon,
  );

  const bannerUrl = getFirstRedditImageUrl(
    data.profile_img,
    subreddit.banner_img,
    subreddit.banner_background_image,
    subreddit.header_img,
  );

  const createdUtc = Number.isFinite(
    Number(data.created_utc),
  )
    ? Number(data.created_utc)
    : null;

  const normalizedUsername =
    typeof data.name === "string" &&
    data.name.trim()
      ? data.name.trim()
      : username;

  return {
    username: normalizedUsername,
    displayName:
      profileTitle || normalizedUsername,
    profileUrl:
      `https://www.reddit.com/user/${encodeURIComponent(normalizedUsername)}`,
    avatarUrl,
    iconImg: decodeRedditUrl(data.icon_img),
    snoovatarImg: decodeRedditUrl(data.snoovatar_img),
    bannerUrl,
    profileTitle: profileTitle || null,
    publicDescription:
      publicDescription || null,
    publicDescriptionHtml,
    profileLinks: extractPublicLinks(
      publicDescription,
      publicDescriptionHtml,
    ),
    createdUtc,
    accountAgeDays: createdUtc
      ? Math.max(
          0,
          Math.floor(
            (Date.now() - createdUtc * 1000) /
              (24 * 60 * 60 * 1000),
          ),
        )
      : null,
    totalKarma: Number.isFinite(
      Number(data.total_karma),
    )
      ? Number(data.total_karma)
      : null,
    linkKarma: Number.isFinite(
      Number(data.link_karma),
    )
      ? Number(data.link_karma)
      : null,
    commentKarma: Number.isFinite(
      Number(data.comment_karma),
    )
      ? Number(data.comment_karma)
      : null,
    awarderKarma: Number.isFinite(
      Number(data.awarder_karma),
    )
      ? Number(data.awarder_karma)
      : null,
    awardeeKarma: Number.isFinite(
      Number(data.awardee_karma),
    )
      ? Number(data.awardee_karma)
      : null,
    verified: data.verified === true,
    hasVerifiedEmail:
      data.has_verified_email === true,
    isGold: data.is_gold === true,
    isModerator: data.is_mod === true,
    isEmployee: data.is_employee === true,
    over18:
      data.over_18 === true ||
      subreddit.over_18 === true,
    subreddit: {
      displayName:
        typeof subreddit.display_name === "string"
          ? subreddit.display_name
          : null,
      displayNamePrefixed:
        typeof subreddit.display_name_prefixed === "string"
          ? subreddit.display_name_prefixed
          : null,
      title: profileTitle || null,
      publicDescription:
        publicDescription || null,
      iconImg: getFirstRedditImageUrl(
        subreddit.icon_img,
        subreddit.community_icon,
      ),
      headerImg: decodeRedditUrl(
        subreddit.header_img,
      ),
      bannerImg: getFirstRedditImageUrl(
        subreddit.banner_img,
        subreddit.banner_background_image,
      ),
      subscribers: Number.isFinite(
        Number(subreddit.subscribers),
      )
        ? Number(subreddit.subscribers)
        : null,
      over18: subreddit.over_18 === true,
    },
    fetchedAtMs: Date.now(),
    source: "reddit_public_profile",
  };
}

function getRedditProfileRef(uid, username) {
  return db
    .collection("users")
    .doc(uid)
    .collection("redditProfiles")
    .doc(
      createDocumentId(
        username.toLowerCase(),
      ),
    );
}

async function getCachedRedditProfile(
  uid,
  username,
) {
  const snapshot = await getRedditProfileRef(
    uid,
    username,
  ).get();

  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data() || {};
  const cacheExpiresAtMs = Number(
    data.cacheExpiresAtMs,
  );

  if (
    data.cacheVersion !== REDDIT_PROFILE_CACHE_VERSION ||
    !Number.isFinite(cacheExpiresAtMs) ||
    cacheExpiresAtMs <= Date.now()
  ) {
    return null;
  }

  return data.profile || null;
}

async function cacheRedditProfile(
  uid,
  username,
  profile,
  ttlMs = REDDIT_PROFILE_CACHE_TTL_MS,
) {
  await getRedditProfileRef(
    uid,
    username,
  ).set(
    {
      platform: "reddit",
      username,
      profile,
      cacheVersion:
        REDDIT_PROFILE_CACHE_VERSION,
      cacheExpiresAtMs:
        Date.now() + ttlMs,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function fetchRedditProfile(
  uid,
  username,
) {
  const cached = await getCachedRedditProfile(
    uid,
    username,
  );

  if (cached) {
    return cached;
  }

  try {
    const response = await redditPublicGet(
      `/user/${encodeURIComponent(username)}/about.json?raw_json=1`,
    );

    const profile = normalizeRedditProfile(
      username,
      response,
    );

    await cacheRedditProfile(
      uid,
      username,
      profile,
    );

    return profile;
  } catch (error) {
    logger.warn(
      "Could not enrich Reddit author profile",
      {
        uid,
        username,
        error: getErrorMessage(error),
      },
    );

    const statusCode = Number(error?.status);
    const isNotFound = statusCode === 404;

    const fallbackProfile = {
      username,
      displayName: username,
      profileUrl:
        `https://www.reddit.com/user/${encodeURIComponent(username)}`,
      avatarUrl: null,
      iconImg: null,
      snoovatarImg: null,
      publicDescription: null,
      profileLinks: [],
      temporarilyUnavailable: !isNotFound,
      fetchStatus: isNotFound
        ? "not_found"
        : "temporarily_unavailable",
      fetchError: getErrorMessage(error),
      fetchedAtMs: Date.now(),
      source: "reddit_public_profile",
    };

    await cacheRedditProfile(
      uid,
      username,
      fallbackProfile,
      isNotFound
        ? 60 * 60 * 1000
        : REDDIT_PROFILE_FAILURE_CACHE_TTL_MS,
    );

    return fallbackProfile;
  }
}

async function mapWithConcurrency(
  values,
  concurrency,
  mapper,
) {
  const results = new Array(values.length);
  let nextIndex = 0;

  async function worker() {
    while (true) {
      const currentIndex = nextIndex;
      nextIndex += 1;

      if (currentIndex >= values.length) {
        return;
      }

      results[currentIndex] = await mapper(
        values[currentIndex],
        currentIndex,
      );
    }
  }

  const workerCount = Math.min(
    Math.max(concurrency, 1),
    values.length,
  );

  await Promise.all(
    Array.from(
      { length: workerCount },
      () => worker(),
    ),
  );

  return results;
}

function normalizeRequestedUsernames(value) {
  if (!Array.isArray(value)) {
    throw new HttpsError(
      "invalid-argument",
      "usernames must be an array.",
    );
  }

  const usernames = [
    ...new Set(
      value
        .map((username) =>
          normalizeRedditUsername(username),
        )
        .filter(Boolean),
    ),
  ];

  if (usernames.length === 0) {
    return [];
  }

  if (
    usernames.length >
    REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST
  ) {
    throw new HttpsError(
      "invalid-argument",
      `No more than ${REDDIT_PROFILE_MAX_USERNAMES_PER_REQUEST} usernames may be enriched at once.`,
    );
  }

  return usernames;
}

function serializeRedditProfile(profile) {
  const avatarUrl =
    profile?.snoovatarImg ||
    profile?.avatarUrl ||
    profile?.iconImg ||
    null;

  const status =
    profile?.fetchStatus === "not_found"
      ? "not_found"
      : profile?.fetchStatus ===
          "temporarily_unavailable"
        ? "temporarily_unavailable"
        : avatarUrl
          ? "enriched"
          : "no_avatar";

  return {
    username: profile?.username || null,
    status,
    authorAvatarUrl: avatarUrl,
    authorSnoovatarImg:
      profile?.snoovatarImg || null,
    authorIconImg:
      profile?.iconImg || null,
    authorAvatarType:
      profile?.snoovatarImg
        ? "snoovatar"
        : profile?.iconImg
          ? "icon"
          : null,
    authorProfileUrl:
      profile?.profileUrl || null,
    authorDisplayName:
      profile?.displayName ||
      profile?.username ||
      null,
    authorProfile: profile || null,
  };
}

async function enrichRedditUsernames({
  uid,
  usernames,
}) {
  const profiles = await mapWithConcurrency(
    usernames,
    REDDIT_PROFILE_FETCH_CONCURRENCY,
    (username) =>
      fetchRedditProfile(
        uid,
        username,
      ),
  );

  return profiles
    .filter(Boolean)
    .map(serializeRedditProfile);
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
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`,
    );
  }

  const normalized = value.trim();

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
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
    return undefined;
  }

  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a string.`,
    );
  }

  const normalized = value.trim();

  if (!normalized) {
    return undefined;
  }

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function normalizeSubreddit(value) {
  const subreddit = getOptionalString(
    value,
    "subreddit",
    100,
  );

  if (!subreddit) {
    return undefined;
  }

  return subreddit
    .replace(/^https?:\/\/(www\.)?reddit\.com\/r\//i, "")
    .replace(/^r\//i, "")
    .replace(/\/$/, "")
    .trim();
}

function normalizeLimit(value) {
  if (value === undefined || value === null) {
    return DEFAULT_LIMIT;
  }

  const parsed = Number(value);

  if (!Number.isInteger(parsed)) {
    throw new HttpsError(
      "invalid-argument",
      "limit must be an integer.",
    );
  }

  return Math.min(
    Math.max(parsed, 1),
    MAX_LIMIT,
  );
}

function normalizeSort(value) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return "new";
  }

  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      "sort must be a string.",
    );
  }

  const normalized = value
    .trim()
    .toLowerCase();

  if (!ALLOWED_SORT_VALUES.has(normalized)) {
    throw new HttpsError(
      "invalid-argument",
      "sort must be relevance, hot, top, new, or comments.",
    );
  }

  return normalized;
}


async function createRedditSearchQueries(
  userQuery,
  openAiApiKey,
) {
  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-5-mini",
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "Convert a natural-language Reddit discovery request into concise Reddit search queries.",
                  "Return 3 to 6 short keyword or phrase queries.",
                  "Keep the original intent.",
                  "Do not add subreddit names unless the user explicitly names one.",
                  "Avoid full sentences and filler words.",
                ].join(" "),
              },
            ],
          },
          {
            role: "user",
            content: [
              {
                type: "input_text",
                text: userQuery,
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "reddit_search_queries",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                queries: {
                  type: "array",
                  minItems: 3,
                  maxItems: 6,
                  items: { type: "string" },
                },
              },
              required: ["queries"],
            },
          },
        },
      }),
    },
  );

  const rawBody = await response.text();
  let body = null;

  try {
    body = rawBody ? JSON.parse(rawBody) : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const outputText =
    typeof body?.output_text === "string"
      ? body.output_text
      : body?.output
          ?.flatMap((item) => item?.content || [])
          ?.find((item) => item?.type === "output_text")
          ?.text;

  if (!outputText) {
    throw new Error(
      "OpenAI did not return Reddit search queries.",
    );
  }

  const parsed = JSON.parse(outputText);
  const queries = Array.isArray(parsed?.queries)
    ? parsed.queries
        .filter((value) => typeof value === "string")
        .map((value) => value.trim())
        .filter(Boolean)
    : [];

  if (queries.length === 0) {
    throw new Error(
      "OpenAI returned an empty Reddit search query list.",
    );
  }

  return [...new Set(queries)].slice(0, 6);
}


async function rankRedditPostsByIntent(
  userQuery,
  posts,
  openAiApiKey,
) {
  if (!Array.isArray(posts) || posts.length === 0) {
    return [];
  }

  const candidates = posts.slice(0, 80).map((post, index) => ({
    candidateId: `candidate_${index}`,
    post,
  }));

  const batches = [];

  for (let index = 0; index < candidates.length; index += 20) {
    batches.push(candidates.slice(index, index + 20));
  }

  const rankedBatches = await Promise.all(
    batches.map(async (batch) => {
      const response = await fetch(
        OPENAI_API_URL,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${openAiApiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: "gpt-5-mini",
            store: false,
            input: [
              {
                role: "system",
                content: [
                  {
                    type: "input_text",
                    text: [
                      "You are a strict relevance filter for Reddit lead discovery.",
                      "Judge every candidate only against the user's ORIGINAL request.",
                      "Do not reward a post merely because it contains overlapping words.",
                      "A post must satisfy every important condition in the request.",
                      "For example, if the user asks for founders asking how to get customers,",
                      "the author must appear to be a founder or startup builder AND must be actively asking",
                      "for advice about getting customers, users, clients, leads, sales, or customer acquisition.",
                      "Exclude posts that only discuss business ideas, employment, fundraising, founder stories,",
                      "general marketing education, news, or unrelated startup topics.",
                      "Use 90-100 for exact matches, 75-89 for strong matches, 40-74 for partial matches,",
                      "and 0-39 for irrelevant posts.",
                      "Set matchesIntent to true only when the score is at least 75.",
                      "Keep reasons short and factual.",
                    ].join(" "),
                  },
                ],
              },
              {
                role: "user",
                content: [
                  {
                    type: "input_text",
                    text: JSON.stringify({
                      originalRequest: userQuery,
                      candidates: batch.map(({ candidateId, post }) => ({
                        candidateId,
                        title: post.title || "",
                        text: (post.selftext || "").slice(0, 1600),
                        author: post.author || null,
                        subreddit: post.subreddit || null,
                      })),
                    }),
                  },
                ],
              },
            ],
            text: {
              format: {
                type: "json_schema",
                name: "reddit_post_relevance",
                strict: true,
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
                          candidateId: {
                            type: "string",
                          },
                          score: {
                            type: "integer",
                            minimum: 0,
                            maximum: 100,
                          },
                          matchesIntent: {
                            type: "boolean",
                          },
                          reason: {
                            type: "string",
                          },
                        },
                        required: [
                          "candidateId",
                          "score",
                          "matchesIntent",
                          "reason",
                        ],
                      },
                    },
                  },
                  required: ["results"],
                },
              },
            },
          }),
        },
      );

      const rawBody = await response.text();
      let body = null;

      try {
        body = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        body = null;
      }

      if (!response.ok) {
        throw new Error(
          `OpenAI relevance ranking returned HTTP ${response.status}: ${rawBody}`,
        );
      }

      const outputText =
        typeof body?.output_text === "string"
          ? body.output_text
          : body?.output
              ?.flatMap((item) => item?.content || [])
              ?.find((item) => item?.type === "output_text")
              ?.text;

      if (!outputText) {
        throw new Error(
          "OpenAI did not return Reddit relevance scores.",
        );
      }

      const parsed = JSON.parse(outputText);

      return Array.isArray(parsed?.results)
        ? parsed.results
        : [];
    }),
  );

  const scoreMap = new Map();

  rankedBatches
    .flat()
    .forEach((result) => {
      if (
        result &&
        typeof result.candidateId === "string" &&
        Number.isFinite(Number(result.score))
      ) {
        scoreMap.set(result.candidateId, {
          score: Math.max(
            0,
            Math.min(100, Number(result.score)),
          ),
          matchesIntent: result.matchesIntent === true,
          reason:
            typeof result.reason === "string"
              ? result.reason.trim()
              : "",
        });
      }
    });

  return candidates
    .map(({ candidateId, post }) => {
      const ranking = scoreMap.get(candidateId);

      if (!ranking) {
        return null;
      }

      return {
        ...post,
        relevanceScore: ranking.score,
        relevanceReason: ranking.reason,
        matchesOriginalIntent:
          ranking.matchesIntent &&
          ranking.score >= 75,
      };
    })
    .filter(
      (post) =>
        post &&
        post.matchesOriginalIntent === true &&
        post.relevanceScore >= 75,
    )
    .sort((first, second) => {
      const relevanceDifference =
        second.relevanceScore -
        first.relevanceScore;

      if (relevanceDifference !== 0) {
        return relevanceDifference;
      }

      const queryDifference =
        (second.matchedQueries?.length || 0) -
        (first.matchedQueries?.length || 0);

      if (queryDifference !== 0) {
        return queryDifference;
      }

      return (second.score || 0) - (first.score || 0);
    });
}


async function searchZernioPosts({
  apiKey,
  accountId,
  query,
  subreddit,
  restrictSubreddit,
  sort,
  limit,
}) {
  const params = new URLSearchParams({
    accountId,
    q: query,
    sort,
    limit: String(limit),
  });

  if (subreddit) {
    params.set("subreddit", subreddit);
    params.set(
      "restrict_sr",
      restrictSubreddit ? "1" : "0",
    );
  }

  return zernioGet(
    `/reddit/search?${params.toString()}`,
    apiKey,
  );
}

function normalizePost(post) {
  const id =
    post?.id ||
    post?.fullname ||
    post?.permalink ||
    post?.url;

  if (!id) {
    return null;
  }

  return {
    ...post,
    id: String(post.id || id),
    provider: "zernio",
    platform: "reddit",
    zernioPostId: String(post.id || id),
    title:
      typeof post.title === "string"
        ? post.title
        : "",
    selftext:
      typeof post.selftext === "string"
        ? post.selftext
        : "",
    author:
      typeof post.author === "string"
        ? post.author
        : null,
    subreddit:
      typeof post.subreddit === "string"
        ? post.subreddit
        : null,
    permalink:
      typeof post.permalink === "string"
        ? post.permalink
        : null,
    url:
      typeof post.url === "string"
        ? post.url
        : null,
    score:
      Number.isFinite(Number(post.score))
        ? Number(post.score)
        : 0,
    numComments:
      Number.isFinite(Number(post.numComments))
        ? Number(post.numComments)
        : 0,
    createdUtc:
      Number.isFinite(Number(post.createdUtc))
        ? Number(post.createdUtc)
        : null,
  };
}

async function saveSearchResults({
  uid,
  searchId,
  searchData,
  posts,
}) {
  const searchRef = db
    .collection("users")
    .doc(uid)
    .collection("redditSearches")
    .doc(searchId);

  const bulkWriter = db.bulkWriter();

  bulkWriter.onWriteError((error) => {
    logger.error(
      "Firestore Reddit search write failed",
      {
        documentPath: error.documentRef.path,
        code: error.code,
        message: error.message,
        failedAttempts: error.failedAttempts,
      },
    );

    return error.failedAttempts < 3;
  });

  bulkWriter.set(
    searchRef,
    {
      ...searchData,
      resultCount: posts.length,
      status: "completed",
      searchedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  for (const post of posts) {
    const postDocumentId = createDocumentId(
      post.zernioPostId,
    );

    const postRef = searchRef
      .collection("posts")
      .doc(postDocumentId);

    bulkWriter.set(
      postRef,
      {
        ...post,
        searchId,
        matchedQuery: searchData.query,
        fetchedAt: FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );
  }

  await bulkWriter.close();
}

const searchRedditPostsFromZernio = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 300,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to search Reddit posts.",
      );
    }

    const uid = request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const accountId = getRequiredString(
      data.accountId,
      "accountId",
      200,
    );

    const query = getRequiredString(
      data.query ?? data.q,
      "query",
      500,
    );

    const subreddit = normalizeSubreddit(
      data.subreddit,
    );

    const sort = normalizeSort(data.sort);
    const limit = normalizeLimit(data.limit);

    const after = getOptionalString(
      data.after,
      "after",
      500,
    );

    const restrictSubreddit =
      subreddit
        ? data.restrictSubreddit !== false
        : false;

    const apiKey = ZERNIO_API_KEY.value();
    const openAiApiKey = OPENAI_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The ZERNIO_API_KEY Firebase secret is missing.",
      );
    }

    if (!openAiApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    const searchId = createDocumentId(
      uid,
      accountId,
      query.toLowerCase(),
      subreddit || "all-reddit",
      sort,
      after || "first-page",
    );

    const searchRef = db
      .collection("users")
      .doc(uid)
      .collection("redditSearches")
      .doc(searchId);

    await searchRef.set(
      {
        provider: "zernio",
        platform: "reddit",
        accountId,
        query,
        generatedQueries: [],
        subreddit: subreddit || null,
        restrictSubreddit,
        sort,
        limit,
        after: after || null,
        status: "searching",
        requestedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );

    try {
      const generatedQueries =
        await createRedditSearchQueries(
          query,
          openAiApiKey,
        );

      const responses = await Promise.all(
        generatedQueries.map((generatedQuery) =>
          searchZernioPosts({
            apiKey,
            accountId,
            query: generatedQuery,
            subreddit,
            restrictSubreddit,
            sort: "relevance",
            limit,
          }),
        ),
      );

      const postMap = new Map();

      responses.forEach((response, responseIndex) => {
        const generatedQuery = generatedQueries[responseIndex];
        const rawItems = Array.isArray(response.items)
          ? response.items
          : Array.isArray(response.data)
            ? response.data
            : [];

        rawItems
          .map(normalizePost)
          .filter(Boolean)
          .forEach((post) => {
            const key =
              post.zernioPostId ||
              post.permalink ||
              post.url;

            if (!postMap.has(key)) {
              postMap.set(key, {
                ...post,
                matchedQueries: [generatedQuery],
              });
              return;
            }

            const existing = postMap.get(key);
            existing.matchedQueries = [
              ...new Set([
                ...(existing.matchedQueries || []),
                generatedQuery,
              ]),
            ];
          });
      });

      const candidatePosts = [...postMap.values()]
        .sort((first, second) => {
          const queryDifference =
            (second.matchedQueries?.length || 0) -
            (first.matchedQueries?.length || 0);

          if (queryDifference !== 0) {
            return queryDifference;
          }

          return (second.score || 0) - (first.score || 0);
        })
        .slice(0, 80);

      const rankedPosts = (
        await rankRedditPostsByIntent(
          query,
          candidatePosts,
          openAiApiKey,
        )
      ).slice(0, limit);

      const posts = rankedPosts.map((post) => ({
        ...post,
        authorProfileStatus:
          normalizeRedditUsername(post.author)
            ? "pending"
            : "unavailable",
        authorProfile: null,
      }));

      const nextAfter = null;
      const before = null;

      await saveSearchResults({
        uid,
        searchId,
        searchData: {
          provider: "zernio",
          platform: "reddit",
          accountId,
          query,
          generatedQueries,
          subreddit: subreddit || null,
          restrictSubreddit,
          sort,
          limit,
          after: after || null,
          nextAfter,
          before,
        },
        posts,
      });

      logger.info(
        "Zernio Reddit search completed",
        {
          uid,
          accountId,
          searchId,
          query,
          generatedQueries,
          subreddit: subreddit || null,
          sort,
          limit,
          resultCount: posts.length,
          nextAfter,
        },
      );

      return {
        success: true,
        searchId,
        query,
        generatedQueries,
        subreddit: subreddit || null,
        sort,
        resultCount: posts.length,
        posts,
        pagination: {
          after: nextAfter,
          before,
        },
      };
    } catch (error) {
      logger.error(
        "Zernio Reddit search failed",
        {
          uid,
          accountId,
          searchId,
          query,
          subreddit: subreddit || null,
          error: getErrorMessage(error),
        },
      );

      await searchRef.set(
        {
          status: "failed",
          error: getErrorMessage(error),
          updatedAt: FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      if (error instanceof HttpsError) {
        throw error;
      }

      throw new HttpsError(
        "internal",
        "Could not search Reddit posts through Zernio.",
        {
          originalError: getErrorMessage(error),
        },
      );
    }
  },
);


const enrichRedditProfiles = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 60,
    memory: "512MiB",
    maxInstances: 20,
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to enrich Reddit profiles.",
      );
    }

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const usernames =
      normalizeRequestedUsernames(
        data.usernames,
      );

    if (usernames.length === 0) {
      return {
        success: true,
        profiles: [],
      };
    }

    const profiles =
      await enrichRedditUsernames({
        uid: request.auth.uid,
        usernames,
      });

    return {
      success: true,
      profiles,
    };
  },
);

module.exports = {
  searchRedditPostsFromZernio,
  enrichRedditProfiles,
};
