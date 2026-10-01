const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");

const HIKER_API_KEY = defineSecret("HIKER_API_KEY");
const SCRAPECREATORS_API_KEY = defineSecret("SCRAPECREATORS_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const HIKER_API = "https://api.hikerapi.com";
const SCRAPECREATORS_API = "https://api.scrapecreators.com";
const OPENAI_MODEL = "gpt-5.6-luna";

const SUPPORTED_PLATFORMS = new Set([
  "instagram",
  "threads",
  "facebook",
  "reddit",
]);

const AI_BATCH_SIZE = 20;
const DEFAULT_TARGET_MATCHES = 20;
const MAX_TARGET_MATCHES = 40;
const DEFAULT_MIN_SCORE = 45;
const DEFAULT_SCAN_LIMIT = 150;
const MAX_SCAN_LIMIT = 600;
const MAX_PROFILE_HYDRATIONS = 20;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function cleanHandle(value = "") {
  return String(value)
    .trim()
    .replace(/^https?:\/\/(www\.)?(instagram\.com|threads\.net)\//i, "")
    .replace(/^@/, "")
    .split(/[/?#]/)[0];
}

function extractAtHandle(value = "") {
  const match = String(value).match(/(?:^|\s)@([A-Za-z0-9._]{1,64})(?=\s|$|[.,!?;:])/);
  return match ? cleanHandle(match[1]) : "";
}

function extractFacebookUrl(value = "") {
  const match = String(value).match(/https?:\/\/(?:www\.)?facebook\.com\/[^\s)]+/i);
  return match ? match[0].replace(/[.,!?;:]+$/, "") : "";
}

function normalizeText(value = "") {
  return String(value)
    .replace(/\s+/g, " ")
    .trim();
}

function maybeIsoDate(value) {
  if (!value) return "";
  if (typeof value === "number") {
    const ms = value > 1000000000000 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

function extractOpenAIText(data) {
  if (typeof data?.output_text === "string" && data.output_text) return data.output_text;
  const chunks = [];
  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (content?.type === "output_text" && typeof content.text === "string") {
        chunks.push(content.text);
      }
    }
  }
  return chunks.join("");
}

async function openAIJson({ name, schema, instructions, input, maxOutputTokens = 2200 }) {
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
    const message = data?.error?.message || data?.message || JSON.stringify(data);
    throw new HttpsError(
      "failed-precondition",
      `OpenAI API error ${response.status}: ${message}`,
      { provider: "openai", status: response.status },
    );
  }

  const text = extractOpenAIText(data);
  if (!text) throw new HttpsError("failed-precondition", "OpenAI returned no structured output.");
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpsError("failed-precondition", "OpenAI returned invalid JSON.");
  }
}

async function requestJson(url, { headers = {}, provider }) {
  const response = await fetch(url, { headers });
  const text = await response.text();
  let data;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message =
      data?.message || data?.error?.message || data?.detail || data?.raw || JSON.stringify(data);
    throw new HttpsError(
      "failed-precondition",
      `${provider} API error ${response.status}: ${message}`,
      { provider, status: response.status },
    );
  }
  return data;
}

async function hikerRequest(path, params = {}) {
  const url = new URL(`${HIKER_API}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return requestJson(url, {
    provider: "hiker",
    headers: {
      "x-access-key": HIKER_API_KEY.value(),
      accept: "application/json",
    },
  });
}

async function scrapeCreatorsRequest(path, params = {}) {
  const url = new URL(`${SCRAPECREATORS_API}${path}`);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }
  return requestJson(url, {
    provider: "scrapecreators",
    headers: {
      "x-api-key": SCRAPECREATORS_API_KEY.value(),
      accept: "application/json",
    },
  });
}

async function parseSocialQuery(query) {
  return openAIJson({
    name: "social_audience_query",
    schema: {
      type: "object",
      additionalProperties: false,
      properties: {
        mode: { type: "string", enum: ["people", "content", "audience"] },
        searchText: { type: "string" },
        targetHandle: { type: "string" },
        identityCriteria: { type: "string" },
        contentCriteria: { type: "string" },
        requiresProfileFilter: { type: "boolean" },
        lookbackDays: { type: "integer", minimum: 1, maximum: 365 },
      },
      required: [
        "mode",
        "searchText",
        "targetHandle",
        "identityCriteria",
        "contentCriteria",
        "requiresProfileFilter",
        "lookbackDays",
      ],
    },
    instructions:
      "Parse a natural-language prospect discovery query for social platforms. " +
      "mode='audience' ONLY when the user explicitly asks for followers, people following, or the audience of a specific @account/brand. " +
      "mode='content' when the user wants people because of what they posted, discussed, asked, complained about, or showed interest in. " +
      "mode='people' for profile/identity searches such as founders, investors, creators, CEOs, fitness coaches, or people in a location. " +
      "targetHandle is the explicit @handle for audience searches, without @. Otherwise it is an empty string. " +
      "searchText should be the shortest useful provider search query, without filler such as 'find people who'. " +
      "identityCriteria describes who the person must be; use 'any person' when there is no identity requirement. " +
      "contentCriteria describes the post/comment behavior or topic; empty string when there is none. " +
      "requiresProfileFilter is true only when profile identity matters. Do not invent criteria. " +
      "Examples: 'founders talking about struggling to get customers' => content, searchText='struggling to get customers', identityCriteria='founders'. " +
      "'fitness creators' => people, searchText='fitness creators', identityCriteria='fitness creators'. " +
      "'people following @gymshark' => audience, targetHandle='gymshark', identityCriteria='any person'.",
    input: query,
    maxOutputTokens: 700,
  });
}

function profileUrlFor(platform, username, rawUrl = "") {
  if (rawUrl) return rawUrl;
  if (!username) return "";
  if (platform === "instagram") return `https://www.instagram.com/${username}/`;
  if (platform === "threads") return `https://www.threads.net/@${username}`;
  if (platform === "reddit") return `https://www.reddit.com/user/${username}/`;
  return "";
}

function makeCandidate({
  platform,
  id,
  name = "",
  username = "",
  bio = "",
  location = "",
  profileImageUrl = "",
  followersCount = 0,
  followingCount = 0,
  verified = false,
  profileUrl = "",
  evidence = "",
  evidenceUrl = "",
  evidenceCreatedAt = "",
}) {
  const cleanUsername = String(username || "").replace(/^@/, "").trim();
  const fallbackId = id || cleanUsername || name || Math.random().toString(36).slice(2);
  return {
    id: `${platform}:${fallbackId}`,
    sourceId: String(fallbackId),
    platform,
    name: normalizeText(name || cleanUsername || "Unknown"),
    username: cleanUsername,
    bio: normalizeText(bio),
    location: normalizeText(location),
    profileImageUrl: String(profileImageUrl || ""),
    followersCount: Number(followersCount || 0),
    followingCount: Number(followingCount || 0),
    verified: Boolean(verified),
    profileUrl: profileUrlFor(platform, cleanUsername, profileUrl),
    activityEvidence: normalizeText(evidence),
    activityPostUrl: String(evidenceUrl || ""),
    activityCreatedAt: maybeIsoDate(evidenceCreatedAt),
  };
}

function dedupeCandidates(items) {
  const map = new Map();
  for (const item of items) {
    if (!item) continue;
    const key = item.username
      ? `${item.platform}:${item.username.toLowerCase()}`
      : item.id;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
      continue;
    }
    map.set(key, {
      ...existing,
      ...item,
      bio: item.bio || existing.bio,
      profileImageUrl: item.profileImageUrl || existing.profileImageUrl,
      followersCount: Math.max(existing.followersCount || 0, item.followersCount || 0),
      followingCount: Math.max(existing.followingCount || 0, item.followingCount || 0),
      activityEvidence: item.activityEvidence || existing.activityEvidence,
      activityPostUrl: item.activityPostUrl || existing.activityPostUrl,
      activityCreatedAt: item.activityCreatedAt || existing.activityCreatedAt,
    });
  }
  return [...map.values()];
}

function textFromObject(obj) {
  if (!obj || typeof obj !== "object") return "";
  const possibilities = [
    obj.text,
    obj.caption?.text,
    obj.caption,
    obj.description,
    obj.body,
    obj.selftext,
    obj.title,
    obj.content,
  ];
  for (const value of possibilities) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function urlFromObject(obj) {
  if (!obj || typeof obj !== "object") return "";
  return String(obj.url || obj.permalink || obj.post_url || obj.link || obj.web_url || "");
}

function createdAtFromObject(obj) {
  if (!obj || typeof obj !== "object") return "";
  return (
    obj.created_at ||
    obj.creation_time ||
    obj.publishTime ||
    obj.published_at ||
    obj.taken_at ||
    obj.created_utc ||
    ""
  );
}

function collectUserObjects(value, platform, inheritedEvidence = {}) {
  const out = [];
  const visited = new WeakSet();

  function walk(node, evidence) {
    if (!node || typeof node !== "object") return;
    if (visited.has(node)) return;
    visited.add(node);

    const localText = textFromObject(node) || evidence.text || "";
    const localUrl = urlFromObject(node) || evidence.url || "";
    const localCreatedAt = createdAtFromObject(node) || evidence.createdAt || "";

    const possibleUsers = [];
    if (node.user && typeof node.user === "object") possibleUsers.push(node.user);
    if (node.author && typeof node.author === "object") possibleUsers.push(node.author);

    const looksLikeUser =
      typeof node.username === "string" &&
      (node.pk || node.id || node.full_name || node.biography || node.profile_pic_url);
    if (looksLikeUser) possibleUsers.push(node);

    for (const user of possibleUsers) {
      const username = user.username || user.uniqueId || user.handle || "";
      if (!username) continue;
      out.push(
        makeCandidate({
          platform,
          id: user.pk || user.id || user.strong_id__ || username,
          name: user.full_name || user.name || user.nickname || username,
          username,
          bio: user.biography || user.bio || user.signature || user.description || "",
          location: user.location || user.city || "",
          profileImageUrl:
            user.profile_pic_url_hd ||
            user.profile_pic_url ||
            user.profile_picture ||
            user.image ||
            user.avatar ||
            "",
          followersCount:
            user.follower_count ||
            user.followers_count ||
            user.edge_followed_by?.count ||
            user.public_metrics?.followers_count ||
            0,
          followingCount:
            user.following_count ||
            user.follow_count ||
            user.edge_follow?.count ||
            user.public_metrics?.following_count ||
            0,
          verified: user.is_verified || user.verified || false,
          profileUrl: user.url || "",
          evidence: localText,
          evidenceUrl: localUrl,
          evidenceCreatedAt: localCreatedAt,
        }),
      );
    }

    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child) walk(item, { text: localText, url: localUrl, createdAt: localCreatedAt });
      } else if (child && typeof child === "object") {
        walk(child, { text: localText, url: localUrl, createdAt: localCreatedAt });
      }
    }
  }

  walk(value, inheritedEvidence);
  return dedupeCandidates(out);
}

async function hydrateInstagramProfiles(candidates, maxHydrations = MAX_PROFILE_HYDRATIONS) {
  const selected = candidates.slice(0, maxHydrations);
  const rest = candidates.slice(maxHydrations);
  const hydrated = await Promise.all(
    selected.map(async (candidate) => {
      if (!candidate.username) return candidate;
      try {
        const user = await hikerRequest("/v1/user/by/username", { username: candidate.username });
        return makeCandidate({
          platform: "instagram",
          id: user.pk || user.id || candidate.sourceId,
          name: user.full_name || candidate.name,
          username: user.username || candidate.username,
          bio: user.biography || candidate.bio,
          location: user.city_name || user.location || candidate.location,
          profileImageUrl: user.profile_pic_url_hd || user.profile_pic_url || candidate.profileImageUrl,
          followersCount: user.follower_count || candidate.followersCount,
          followingCount: user.following_count || candidate.followingCount,
          verified: user.is_verified || candidate.verified,
          evidence: candidate.activityEvidence,
          evidenceUrl: candidate.activityPostUrl,
          evidenceCreatedAt: candidate.activityCreatedAt,
        });
      } catch {
        return candidate;
      }
    }),
  );
  return dedupeCandidates([...hydrated, ...rest]);
}

async function searchInstagram(parsed, cursor, scanLimit) {
  let brand = null;
  let nextCursor = null;
  let candidates = [];

  if (parsed.mode === "audience") {
    const handle = cleanHandle(parsed.targetHandle || extractAtHandle(parsed.searchText));
    if (!handle) {
      throw new HttpsError("invalid-argument", "Instagram audience searches need an @handle.");
    }

    const target = await hikerRequest("/v1/user/by/username", { username: handle });
    brand = makeCandidate({
      platform: "instagram",
      id: target.pk || target.id || handle,
      name: target.full_name || handle,
      username: target.username || handle,
      bio: target.biography || "",
      profileImageUrl: target.profile_pic_url_hd || target.profile_pic_url || "",
      followersCount: target.follower_count || 0,
      followingCount: target.following_count || 0,
      verified: target.is_verified || false,
    });

    const page = await hikerRequest("/v1/user/followers/chunk", {
      user_id: target.pk || target.id,
      max_id: cursor || undefined,
    });

    const rawUsers = page.users || page.followers || page.items || [];
    candidates = rawUsers.map((user) =>
      makeCandidate({
        platform: "instagram",
        id: user.pk || user.id || user.username,
        name: user.full_name || user.name || user.username,
        username: user.username,
        bio: user.biography || user.bio || "",
        profileImageUrl: user.profile_pic_url_hd || user.profile_pic_url || "",
        followersCount: user.follower_count || 0,
        followingCount: user.following_count || 0,
        verified: user.is_verified || false,
      }),
    );
    nextCursor = page.next_max_id || page.next_page_id || page.end_cursor || null;
  } else {
    const data = await hikerRequest("/v2/fbsearch/topsearch", {
      query: parsed.searchText,
      next_max_id: cursor || undefined,
      safe_int: true,
    });
    candidates = collectUserObjects(data, "instagram");
    nextCursor = data.next_max_id || data.next_page_id || null;
    candidates = await hydrateInstagramProfiles(candidates.slice(0, scanLimit));
  }

  return {
    platform: "instagram",
    candidates: candidates.slice(0, scanLimit),
    scanned: Math.min(candidates.length, scanLimit),
    nextCursor,
    brand,
    warning: "",
  };
}

async function searchThreads(parsed, cursor, scanLimit) {
  if (parsed.mode === "audience") {
    return {
      platform: "threads",
      candidates: [],
      scanned: 0,
      nextCursor: null,
      brand: null,
      warning: "Threads does not expose public follower-list search through this provider.",
    };
  }

  let data;
  if (parsed.mode === "people") {
    data = await scrapeCreatorsRequest("/v1/threads/search/users", {
      query: parsed.searchText,
    });
  } else {
    data = await scrapeCreatorsRequest("/v1/threads/search", {
      query: parsed.searchText,
    });
  }

  let candidates = collectUserObjects(data, "threads");

  if (parsed.mode === "people") {
    const top = candidates.slice(0, Math.min(10, scanLimit));
    const hydrated = await Promise.all(
      top.map(async (candidate) => {
        try {
          const profile = await scrapeCreatorsRequest("/v1/threads/profile", {
            handle: candidate.username,
            cache_max_age: "1d",
          });
          const found = collectUserObjects(profile, "threads")[0];
          return found
            ? {
                ...candidate,
                ...found,
                activityEvidence: candidate.activityEvidence || found.activityEvidence,
              }
            : candidate;
        } catch {
          return candidate;
        }
      }),
    );
    candidates = dedupeCandidates([...hydrated, ...candidates.slice(top.length)]);
  }

  return {
    platform: "threads",
    candidates: candidates.slice(0, scanLimit),
    scanned: Math.min(candidates.length, scanLimit),
    nextCursor: null,
    brand: null,
    warning: "",
  };
}

function redditCandidateFromObject(node, inherited = {}) {
  if (!node || typeof node !== "object") return null;
  const authorObj = node.author && typeof node.author === "object" ? node.author : null;
  const username =
    (typeof node.author === "string" ? node.author : "") ||
    authorObj?.username ||
    authorObj?.name ||
    node.author_name ||
    node.username ||
    "";

  if (!username || ["[deleted]", "AutoModerator"].includes(username)) return null;
  const evidence = textFromObject(node) || inherited.text || "";
  const evidenceUrl = urlFromObject(node) || inherited.url || "";
  const createdAt = createdAtFromObject(node) || inherited.createdAt || "";

  return makeCandidate({
    platform: "reddit",
    id: authorObj?.id || username,
    name: authorObj?.display_name || authorObj?.name || username,
    username,
    bio: authorObj?.description || "",
    profileImageUrl: authorObj?.icon_img || authorObj?.avatar || "",
    verified: Boolean(authorObj?.verified),
    evidence,
    evidenceUrl,
    evidenceCreatedAt: createdAt,
  });
}

function collectRedditCandidates(value) {
  const out = [];
  const visited = new WeakSet();
  function walk(node, inherited = {}) {
    if (!node || typeof node !== "object") return;
    if (visited.has(node)) return;
    visited.add(node);
    const local = {
      text: textFromObject(node) || inherited.text || "",
      url: urlFromObject(node) || inherited.url || "",
      createdAt: createdAtFromObject(node) || inherited.createdAt || "",
    };
    const candidate = redditCandidateFromObject(node, local);
    if (candidate) out.push(candidate);
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) for (const item of child) walk(item, local);
      else if (child && typeof child === "object") walk(child, local);
    }
  }
  walk(value);
  return dedupeCandidates(out);
}

async function searchReddit(parsed, cursor, scanLimit) {
  if (parsed.mode === "audience") {
    return {
      platform: "reddit",
      candidates: [],
      scanned: 0,
      nextCursor: null,
      brand: null,
      warning: "Reddit does not have follower-audience discovery for arbitrary accounts.",
    };
  }

  const common = {
    query: parsed.searchText,
    sort: "relevance",
    timeframe: parsed.lookbackDays <= 1 ? "day" : parsed.lookbackDays <= 7 ? "week" : parsed.lookbackDays <= 31 ? "month" : parsed.lookbackDays <= 365 ? "year" : "all",
    after: cursor || undefined,
    trim: false,
  };

  const [postsResult, commentsResult] = await Promise.allSettled([
    scrapeCreatorsRequest("/v1/reddit/search", { ...common, filter: "posts" }),
    scrapeCreatorsRequest("/v1/reddit/search", { ...common, filter: "comments" }),
  ]);

  const payloads = [];
  let nextCursor = null;
  for (const result of [postsResult, commentsResult]) {
    if (result.status === "fulfilled") {
      payloads.push(result.value);
      nextCursor = nextCursor || result.value.after || result.value.next || null;
    }
  }

  if (!payloads.length) {
    const reason = postsResult.status === "rejected" ? postsResult.reason : commentsResult.reason;
    throw reason;
  }

  const candidates = dedupeCandidates(payloads.flatMap(collectRedditCandidates));
  return {
    platform: "reddit",
    candidates: candidates.slice(0, scanLimit),
    scanned: Math.min(candidates.length, scanLimit),
    nextCursor,
    brand: null,
    warning: "",
  };
}

async function searchFacebook(parsed, cursor, scanLimit, originalQuery) {
  const profileUrl = extractFacebookUrl(originalQuery);
  if (!profileUrl) {
    return {
      platform: "facebook",
      candidates: [],
      scanned: 0,
      nextCursor: null,
      brand: null,
      warning:
        "Facebook global people/post search is not exposed by ScrapeCreators. Add a public Facebook profile/page URL to search that page and its public posts/comments.",
    };
  }

  const [profileData, postsData] = await Promise.all([
    scrapeCreatorsRequest("/v1/facebook/profile", {
      url: profileUrl,
      include_gated_profile: "true",
      cache_max_age: "1d",
    }),
    scrapeCreatorsRequest("/v1/facebook/profile/posts", {
      url: profileUrl,
      cursor: cursor || undefined,
    }),
  ]);

  const brandUsers = collectUserObjects(profileData, "facebook");
  const brand = brandUsers[0] || makeCandidate({
    platform: "facebook",
    id: profileData.id || profileUrl,
    name: profileData.name || profileData.title || "Facebook page",
    username: "",
    bio: profileData.description || profileData.bio || "",
    profileImageUrl: profileData.profile_picture || profileData.image || "",
    profileUrl,
  });

  const candidates = [];
  for (const post of postsData.posts || []) {
    const postEvidence = textFromObject(post);
    const postUrl = urlFromObject(post);
    const postCreatedAt = createdAtFromObject(post);

    if (post.author) {
      const author = typeof post.author === "object" ? post.author : { name: post.author };
      if (author.name && author.name !== brand.name) {
        candidates.push(
          makeCandidate({
            platform: "facebook",
            id: author.id || author.name,
            name: author.name,
            username: "",
            profileImageUrl: author.image || author.profile_picture || "",
            profileUrl: author.url || "",
            evidence: postEvidence,
            evidenceUrl: postUrl,
            evidenceCreatedAt: postCreatedAt,
          }),
        );
      }
    }

    for (const comment of post.topComments || post.top_comments || []) {
      const author = comment.author || {};
      const name = author.name || author.short_name || "";
      if (!name) continue;
      candidates.push(
        makeCandidate({
          platform: "facebook",
          id: author.id || name,
          name,
          username: "",
          profileImageUrl: author.profile_picture || author.image || "",
          profileUrl: author.url || "",
          evidence: comment.text || "",
          evidenceUrl: postUrl,
          evidenceCreatedAt: comment.created_at || comment.publishTime || postCreatedAt,
        }),
      );
    }
  }

  return {
    platform: "facebook",
    candidates: dedupeCandidates(candidates).slice(0, scanLimit),
    scanned: Math.min(candidates.length, scanLimit),
    nextCursor: postsData.cursor || null,
    brand,
    warning: "",
  };
}

async function qualifyCandidates({ candidates, parsed, minScore, targetMatches }) {
  if (!candidates.length) return [];
  const batches = [];
  for (let i = 0; i < candidates.length; i += AI_BATCH_SIZE) {
    batches.push(candidates.slice(i, i + AI_BATCH_SIZE));
  }

  const qualified = [];
  for (const batch of batches) {
    const result = await openAIJson({
      name: "social_prospect_matches",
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
                score: { type: "integer", minimum: 0, maximum: 100 },
                reason: { type: "string" },
                role: { type: "string" },
                company: { type: "string" },
                tags: { type: "array", items: { type: "string" } },
              },
              required: ["id", "match", "score", "reason", "role", "company", "tags"],
            },
          },
        },
        required: ["results"],
      },
      instructions:
        "Qualify prospect candidates using ONLY the supplied public profile metadata and supplied activity evidence. " +
        "The search mode and criteria are hard requirements. For content searches, require the evidence text to semantically support the requested content/behavior. " +
        "For people searches, require profile/name/bio/evidence to support the identity criteria. " +
        "For audience searches, the relationship has already been verified by the provider; only apply additional identity/content criteria. " +
        "Do not invent jobs, companies, locations, interests, or intent. If evidence is weak, match=false. Keep reason concise and evidence-based.",
      input: JSON.stringify({
        mode: parsed.mode,
        identityCriteria: parsed.identityCriteria,
        contentCriteria: parsed.contentCriteria,
        candidates: batch.map((candidate) => ({
          id: candidate.id,
          platform: candidate.platform,
          name: candidate.name,
          username: candidate.username,
          bio: candidate.bio,
          location: candidate.location,
          followersCount: candidate.followersCount,
          verified: candidate.verified,
          activityEvidence: candidate.activityEvidence,
        })),
      }),
      maxOutputTokens: 2600,
    });

    const byId = new Map((result.results || []).map((item) => [item.id, item]));
    for (const candidate of batch) {
      const decision = byId.get(candidate.id);
      if (!decision?.match || Number(decision.score || 0) < minScore) continue;
      qualified.push({
        ...candidate,
        score: Number(decision.score || 0),
        reason: decision.reason || "Matched the search criteria.",
        role: decision.role || "",
        company: decision.company || "",
        tags: Array.isArray(decision.tags) ? decision.tags : [],
      });
      if (qualified.length >= targetMatches) break;
    }
    if (qualified.length >= targetMatches) break;
  }

  return qualified.sort((a, b) => b.score - a.score).slice(0, targetMatches);
}

function parseCursorToken(value) {
  if (!value) return {};
  try {
    const parsed = JSON.parse(String(value));
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function makeCursorToken(cursors) {
  const compact = Object.fromEntries(
    Object.entries(cursors).filter(([, value]) => typeof value === "string" && value),
  );
  return Object.keys(compact).length ? JSON.stringify(compact) : null;
}

exports.searchSocialAudience = onCall(
  {
    secrets: [HIKER_API_KEY, SCRAPECREATORS_API_KEY, OPENAI_API_KEY],
    timeoutSeconds: 240,
    memory: "512MiB",
  },
  async (request, response) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "Sign in first.");
    }

    const query = String(request.data?.query || "").trim();
    if (!query) throw new HttpsError("invalid-argument", "query is required.");

    const requestedPlatforms = Array.isArray(request.data?.platforms)
      ? request.data.platforms.map((item) => String(item).toLowerCase())
      : ["instagram", "threads", "facebook", "reddit"];

    const platforms = [...new Set(requestedPlatforms)].filter((platform) =>
      SUPPORTED_PLATFORMS.has(platform),
    );
    if (!platforms.length) {
      throw new HttpsError(
        "invalid-argument",
        "Choose at least one of: instagram, threads, facebook, reddit.",
      );
    }

    const targetMatches = clampInt(
      request.data?.targetMatches ?? request.data?.maxMatches,
      1,
      MAX_TARGET_MATCHES,
      DEFAULT_TARGET_MATCHES,
    );
    const minScore = clampInt(request.data?.minScore, 0, 100, DEFAULT_MIN_SCORE);
    const scanLimit = clampInt(
      request.data?.scanLimit,
      10,
      MAX_SCAN_LIMIT,
      DEFAULT_SCAN_LIMIT,
    );
    const cursorMap = parseCursorToken(request.data?.paginationToken);

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "status",
        stage: "understanding",
        message: "Understanding your search…",
        platforms,
      });
    }

    const parsed = await parseSocialQuery(query);
    if (!parsed.targetHandle) parsed.targetHandle = extractAtHandle(query);

    const interpreted = {
      mode: parsed.mode,
      searchText: parsed.searchText,
      targetHandle: parsed.targetHandle,
      identityCriteria: parsed.identityCriteria,
      contentCriteria: parsed.contentCriteria,
      lookbackDays: parsed.lookbackDays,
      platforms,
    };

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "status",
        stage: "searching",
        message: `Searching ${platforms.join(", ")}…`,
        interpreted,
        platforms,
      });
    }

    const adapterPromises = platforms.map(async (platform) => {
      if (platform === "instagram") {
        return searchInstagram(parsed, cursorMap.instagram || null, scanLimit);
      }
      if (platform === "threads") {
        return searchThreads(parsed, cursorMap.threads || null, scanLimit);
      }
      if (platform === "reddit") {
        return searchReddit(parsed, cursorMap.reddit || null, scanLimit);
      }
      return searchFacebook(parsed, cursorMap.facebook || null, scanLimit, query);
    });

    const settled = await Promise.allSettled(adapterPromises);
    const warnings = [];
    const cursors = {};
    const brands = [];
    let scanned = 0;
    let rawCandidates = [];

    settled.forEach((result, index) => {
      const platform = platforms[index];
      if (result.status === "rejected") {
        warnings.push(`${platform}: ${result.reason?.message || String(result.reason)}`);
        return;
      }
      const value = result.value;
      scanned += Number(value.scanned || 0);
      rawCandidates.push(...(value.candidates || []));
      if (value.nextCursor) cursors[platform] = value.nextCursor;
      if (value.brand) brands.push(value.brand);
      if (value.warning) warnings.push(`${platform}: ${value.warning}`);
    });

    rawCandidates = dedupeCandidates(rawCandidates).slice(0, scanLimit);

    if (!rawCandidates.length && warnings.length === platforms.length) {
      throw new HttpsError("failed-precondition", warnings.join("\n"));
    }

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "progress",
        scanned,
        matched: 0,
        scanUnit: parsed.mode === "audience" ? "followers" : parsed.mode === "content" ? "posts" : "people",
        warnings,
      });
    }

    const matches = await qualifyCandidates({
      candidates: rawCandidates,
      parsed,
      minScore,
      targetMatches,
    });

    let emitted = 0;
    for (const match of matches) {
      emitted += 1;
      if (request.acceptsStreaming) {
        response.sendChunk({
          type: "match",
          match,
          scanned,
          matched: emitted,
          scanUnit: parsed.mode === "audience" ? "followers" : parsed.mode === "content" ? "posts" : "people",
        });
      }
    }

    const nextToken = makeCursorToken(cursors);
    const scanUnit =
      parsed.mode === "audience" ? "followers" : parsed.mode === "content" ? "posts" : "people";

    if (request.acceptsStreaming) {
      response.sendChunk({
        type: "done",
        scanned,
        matched: matches.length,
        targetMatches,
        nextToken,
        hasMore: Boolean(nextToken),
        scanUnit,
        warnings,
        interpreted,
      });
    }

    return {
      query,
      interpreted,
      brand: brands[0] || undefined,
      brands,
      scanned,
      matched: matches.length,
      targetMatches,
      matches,
      nextToken,
      hasMore: Boolean(nextToken),
      scanUnit,
      warnings,
    };
  },
);
