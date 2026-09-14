"use strict";

const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue, Timestamp } = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError } = require("firebase-functions/v2/https");

if (getApps().length === 0) initializeApp();

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const ZERNIO_API_BASE_URL = "https://zernio.com/api/v1";
const OPENAI_API_URL = "https://api.openai.com/v1/responses";
const REDDIT_PUBLIC_API_BASE_URL = "https://www.reddit.com";
const REDDIT_USER_AGENT = "Bantico/1.0 (Post Outreach)";
const REQUEST_TIMEOUT_MS = 90000;

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}


const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const BANTICO_INTERNAL_ADMIN_EMAIL =
  "elisabeth97bangoura@gmail.com";

async function isInternalBanticoAdmin({
  uid,
  authData,
}) {
  const cleanUid =
    cleanString(uid);

  if (!cleanUid) {
    return false;
  }

  const token =
    authData &&
    typeof authData === "object" &&
    authData.token &&
    typeof authData.token === "object"
      ? authData.token
      : {};

  const email =
    cleanString(
      token.email
    ).toLowerCase();

  /*
   * Mirror the actual Firestore admin rule:
   * - authenticated email must be Elisabeth's Bantico account
   * - People/{uid} must exist in Bantico's internal workspace
   * - the People record must not be inactive/disabled/removed
   *
   * No internalAccess field, no collection-group lookup, and no invented
   * workspace metadata are used here.
   */
  if (
    email !==
    BANTICO_INTERNAL_ADMIN_EMAIL
  ) {
    return false;
  }

  const personRef =
    db
      .collection("Organisation")
      .doc(
        BANTICO_INTERNAL_ORGANISATION_ID
      )
      .collection("WorkSpace")
      .doc(
        BANTICO_INTERNAL_WORKSPACE_ID
      )
      .collection("People")
      .doc(cleanUid);

  const personSnapshot =
    await personRef.get();

  if (!personSnapshot.exists) {
    return false;
  }

  const personData =
    personSnapshot.data() || {};

  const status =
    cleanString(
      personData.status
    ).toLowerCase();

  return (
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(status)
  );
}

function normalizeStringArray(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(cleanString).filter(Boolean))];
}

function getRequiredString(value, name, maxLength = 1000) {
  const result = cleanString(value);
  if (!result) {
    throw new HttpsError("invalid-argument", `${name} is required.`);
  }
  if (result.length > maxLength) {
    throw new HttpsError("invalid-argument", `${name} is too long.`);
  }
  return result;
}

function getOptionalString(value, maxLength = 10000) {
  const result = cleanString(value);
  return result.slice(0, maxLength);
}


function getWorkspaceRef(organisationId, workspaceId) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}

async function assertWorkspaceAccess({
  organisationId,
  workspaceId,
  uid,
  authData = null,
}) {
  const cleanOrganisationId =
    cleanString(organisationId);

  const cleanWorkspaceId =
    cleanString(workspaceId);

  const cleanUid =
    cleanString(uid);

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId ||
    !cleanUid
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId, workspaceId, and an authenticated user are required.",
    );
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId);

  const workspaceRef =
    getWorkspaceRef(
      cleanOrganisationId,
      cleanWorkspaceId,
    );

  const personRef =
    workspaceRef
      .collection("People")
      .doc(cleanUid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    personRef.get(),
  ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "The Bantico organisation or workspace could not be found.",
    );
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const personStatus =
    cleanString(
      personData.status
    ).toLowerCase();

  const isOwner =
    cleanString(
      organisationData.ownerUid
    ) === cleanUid ||
    cleanString(
      workspaceData.ownerUid
    ) === cleanUid;

  const isActivePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    ![
      "inactive",
      "disabled",
      "removed",
    ].includes(personStatus);

  let isInternalAdmin = false;

  if (
    !isOwner &&
    !isActivePerson
  ) {
    isInternalAdmin =
      await isInternalBanticoAdmin({
        uid: cleanUid,
        authData,
      });
  }

  if (
    !isOwner &&
    !isActivePerson &&
    !isInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  return {
    workspaceRef,
    workspaceData,
    organisationRef,
    organisationData,
    isInternalAdmin,
  };
}

function normalizeWorkspaceBusinessProfile(
  workspaceData,
  organisationData = {},
) {
  const businessProfile =
    workspaceData?.businessProfile &&
    typeof workspaceData.businessProfile ===
      "object" &&
    !Array.isArray(
      workspaceData.businessProfile
    )
      ? workspaceData.businessProfile
      : {};

  const workspaceOffering =
    workspaceData?.offering &&
    typeof workspaceData.offering ===
      "object" &&
    !Array.isArray(
      workspaceData.offering
    )
      ? workspaceData.offering
      : {};

  const organisationOffering =
    organisationData?.offering &&
    typeof organisationData.offering ===
      "object" &&
    !Array.isArray(
      organisationData.offering
    )
      ? organisationData.offering
      : {};

  const firstArray = (...values) => {
    for (const value of values) {
      const normalized =
        normalizeStringArray(value);

      if (normalized.length > 0) {
        return normalized;
      }
    }

    return [];
  };

  return {
    offering:
      cleanString(
        businessProfile.offering
      ) ||
      cleanString(
        workspaceOffering.name
      ) ||
      cleanString(
        organisationOffering.name
      ),

    description:
      cleanString(
        businessProfile.description
      ) ||
      cleanString(
        workspaceOffering.description
      ) ||
      cleanString(
        organisationOffering.description
      ),

    targetCustomers:
      firstArray(
        businessProfile.targetCustomers,
        workspaceOffering.targetCustomers,
        organisationOffering.targetCustomers,
      ),

    customerProblems:
      firstArray(
        businessProfile.customerProblems,
        workspaceOffering.problemsSolved,
        organisationOffering.problemsSolved,
      ),

    buyingSignals:
      firstArray(
        businessProfile.buyingSignals,
        workspaceOffering.buyingSignals,
        organisationOffering.buyingSignals,
      ),

    targetDetails:
      firstArray(
        businessProfile.targetDetails,
        workspaceOffering.targetDetails,
        organisationOffering.targetDetails,
      ),

    industry:
      cleanString(
        businessProfile.industry
      ) ||
      cleanString(
        workspaceOffering.industry
      ) ||
      cleanString(
        organisationOffering.industry
      ) ||
      cleanString(
        workspaceData?.industry
      ) ||
      cleanString(
        organisationData?.industry
      ),

    offeringType:
      cleanString(
        businessProfile.offeringType
      ) ||
      cleanString(
        workspaceOffering.type
      ) ||
      cleanString(
        organisationOffering.type
      ) ||
      cleanString(
        workspaceData?.companyType
      ) ||
      cleanString(
        organisationData?.companyType
      ),

    websiteUrl:
      cleanString(
        businessProfile.websiteUrl
      ) ||
      cleanString(
        workspaceOffering.websiteUrl
      ) ||
      cleanString(
        organisationOffering.websiteUrl
      ) ||
      cleanString(
        workspaceData?.companyWebsite
      ),
  };
}

function businessProfileHasContext(profile) {
  return Boolean(
    profile.offering ||
      profile.description ||
      profile.targetCustomers.length ||
      profile.customerProblems.length ||
      profile.buyingSignals.length ||
      profile.targetDetails.length,
  );
}

function compactPromptArray(value, maxItems = 24, maxItemLength = 120) {
  return normalizeStringArray(value)
    .map((item) => item.slice(0, maxItemLength))
    .slice(0, maxItems);
}

function businessProfileToPrompt(profile) {
  /*
   * Business Settings can contain hundreds of keywords.
   * Do NOT send the entire Firestore profile to OpenAI.
   *
   * The model only needs a representative set to understand the ICP.
   * This keeps Post Outreach safely below the model context window.
   */
  return {
    offering: cleanString(profile.offering).slice(0, 1200),
    description: cleanString(profile.description).slice(0, 2200),

    idealCustomers: compactPromptArray(
      profile.targetCustomers,
      24,
      100,
    ),

    customerProblems: compactPromptArray(
      profile.customerProblems,
      28,
      120,
    ),

    buyingSignals: compactPromptArray(
      profile.buyingSignals,
      32,
      140,
    ),

    targeting: compactPromptArray(
      profile.targetDetails,
      24,
      100,
    ),

    industry: cleanString(profile.industry).slice(0, 300),
    offeringType: cleanString(profile.offeringType).slice(0, 300),
    websiteUrl: cleanString(profile.websiteUrl).slice(0, 1000),
  };
}

async function resolveCurrentZernioRedditAccount({
  workspaceRef,
  requestedAccountId,
}) {
  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The customer workspace could not be found.",
    );
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit is not connected for this customer base. Connect Reddit first, then try again.",
    );
  }

  const accountId =
    cleanString(
      workspaceData.redditAccountId
    );

  if (!accountId) {
    throw new HttpsError(
      "failed-precondition",
      "This customer base is marked as Reddit connected but redditAccountId is missing.",
    );
  }

  /*
   * The selected customer WorkSpace is the source of truth.
   * Never let an admin/browser supplied accountId switch the Reddit account
   * used for another customer base.
   */
  void requestedAccountId;

  return {
    accountId,

    username:
      cleanString(
        workspaceData.redditUsername
      ) || null,

    profileId:
      null,
  };
}

async function requestJson(
  url,
  options = {},
  timeoutMs = REQUEST_TIMEOUT_MS,
  retries = 1,
) {
  let lastError = null;

  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal,
      });

      const raw = await response.text();
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }

      if (!response.ok) {
        const error = new Error(
          `HTTP ${response.status}: ${raw || "Unknown error"}`,
        );
        error.status = response.status;
        error.body = body;

        // Retry temporary provider failures once.
        if (
          attempt < retries &&
          (response.status === 408 ||
            response.status === 429 ||
            response.status >= 500)
        ) {
          lastError = error;
          await new Promise((resolve) =>
            setTimeout(resolve, 600 * (attempt + 1)),
          );
          continue;
        }

        throw error;
      }

      return body;
    } catch (error) {
      const aborted =
        error?.name === "AbortError" ||
        /aborted|aborterror/i.test(error?.message || "");

      if (aborted) {
        lastError = new Error(
          `Provider request timed out after ${Math.round(timeoutMs / 1000)} seconds.`,
        );

        if (attempt < retries) {
          await new Promise((resolve) =>
            setTimeout(resolve, 600 * (attempt + 1)),
          );
          continue;
        }

        throw lastError;
      }

      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError || new Error("Provider request failed.");
}

async function zernioGet(path, apiKey) {
  return requestJson(
    `${ZERNIO_API_BASE_URL}${path}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    },
    60000,
    1,
  );
}

async function zernioPost(path, apiKey, body) {
  return requestJson(
    `${ZERNIO_API_BASE_URL}${path}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
    60000,
    1,
  );
}

async function zernioDelete(path, apiKey) {
  return requestJson(
    `${ZERNIO_API_BASE_URL}${path}`,
    {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    },
    60000,
    1,
  );
}

function extractOpenAiOutputText(body) {
  if (typeof body?.output_text === "string") return body.output_text;

  const output = Array.isArray(body?.output) ? body.output : [];
  for (const item of output) {
    const content = Array.isArray(item?.content) ? item.content : [];
    for (const part of content) {
      if (part?.type === "output_text" && typeof part.text === "string") {
        return part.text;
      }
    }
  }

  return "";
}

async function callOpenAiJson({ apiKey, model = "gpt-5-mini", name, schema, system, input }) {
  const body = await requestJson(OPENAI_API_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      store: false,
      input: [
        {
          role: "system",
          content: [{ type: "input_text", text: system }],
        },
        {
          role: "user",
          content: [{ type: "input_text", text: JSON.stringify(input) }],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name,
          strict: true,
          schema,
        },
      },
    }),
  }, 120000, 1);

  const outputText = extractOpenAiOutputText(body);
  if (!outputText) throw new Error("OpenAI returned no structured output.");

  try {
    return JSON.parse(outputText);
  } catch (error) {
    throw new Error(`Could not parse OpenAI JSON output: ${error.message}`);
  }
}

async function searchZernioPosts({ apiKey, accountId, query, subreddit = "", limit = 25, sort = "relevance" }) {
  const params = new URLSearchParams({
    accountId,
    q: query,
    sort,
    limit: String(Math.max(1, Math.min(100, Number(limit) || 25))),
  });

  if (subreddit) {
    params.set("subreddit", subreddit.replace(/^r\//i, ""));
    params.set("restrict_sr", "1");
  }

  return zernioGet(`/reddit/search?${params.toString()}`, apiKey);
}

function extractZernioSearchItems(payload) {
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.data?.items)) return payload.data.items;
  if (Array.isArray(payload?.posts)) return payload.posts;
  return [];
}

function normalizeRedditPost(post) {
  const subreddit = cleanString(post?.subreddit || post?.subreddit_name_prefixed)
    .replace(/^r\//i, "");

  if (!subreddit) return null;

  return {
    id: cleanString(post?.id || post?.fullname || post?.name || post?.permalink),
    subreddit,
    title: cleanString(post?.title),
    selftext: cleanString(post?.selftext || post?.body),
    author: cleanString(post?.author),
    permalink: cleanString(post?.permalink),
    url: cleanString(post?.url),
    score: Number(post?.score || 0),
    numComments: Number(post?.num_comments || post?.numComments || 0),
    createdUtc: Number(post?.created_utc || post?.createdUtc || 0),
  };
}

async function validateZernioSubreddit({ apiKey, accountId = "", name }) {
  const subredditName = cleanString(name).replace(/^r\//i, "");
  if (!subredditName) {
    throw new Error("A subreddit name is required for validation.");
  }

  const params = new URLSearchParams({ name: subredditName });
  if (accountId) params.set("accountId", cleanString(accountId));

  return zernioGet(`/tools/validate/subreddit?${params.toString()}`, apiKey);
}

function normalizeRedditRule(rule) {
  if (typeof rule === "string") {
    const description = cleanString(rule).slice(0, 1200);
    return description
      ? { shortName: description.slice(0, 180), description, kind: "" }
      : null;
  }

  if (!rule || typeof rule !== "object") return null;

  const shortName = cleanString(
    rule.short_name ||
      rule.shortName ||
      rule.title ||
      rule.name,
  ).slice(0, 180);

  const description = cleanString(
    rule.description ||
      rule.body ||
      rule.violation_reason ||
      rule.violationReason,
  ).slice(0, 1200);

  const kind = cleanString(rule.kind || rule.type).slice(0, 80);

  if (!shortName && !description) return null;

  return { shortName, description, kind };
}

async function fetchPublicRedditCommunityRules(name) {
  const headers = {
    "User-Agent": REDDIT_USER_AGENT,
    Accept: "application/json",
  };

  const payload = await requestJson(
    `${REDDIT_PUBLIC_API_BASE_URL}/r/${encodeURIComponent(name)}/about/rules.json`,
    { method: "GET", headers },
    10000,
    0,
  );

  const rawRules = Array.isArray(payload?.rules)
    ? payload.rules
    : Array.isArray(payload?.data?.rules)
      ? payload.data.rules
      : [];

  return rawRules
    .map(normalizeRedditRule)
    .filter(Boolean)
    .slice(0, 20);
}

async function fetchPublicRedditCommunityMetadata(name) {
  const headers = {
    "User-Agent": REDDIT_USER_AGENT,
    Accept: "application/json",
  };

  const payload = await requestJson(
    `${REDDIT_PUBLIC_API_BASE_URL}/r/${encodeURIComponent(name)}/about.json`,
    { method: "GET", headers },
    10000,
    0,
  );

  const data = payload?.data && typeof payload.data === "object"
    ? payload.data
    : {};

  return {
    name: cleanString(data.display_name || data.name),
    title: cleanString(data.title),
    description: cleanString(
      data.public_description ||
        data.description,
    ).slice(0, 2500),
    subscribers: Number(
      data.subscribers ||
        data.subscriber_count ||
        0,
    ),
    over18:
      data.over18 === true ||
      data.over_18 === true,
    submissionType: cleanString(
      data.submission_type,
    ),
    allowImages:
      data.allow_images !== false,
    allowVideos:
      data.allow_videos !== false,
  };
}

async function fetchRedditCommunityContext(subreddit, options = {}) {
  const name = cleanString(subreddit).replace(/^r\//i, "");
  if (!name) return null;

  const { apiKey = "", accountId = "" } = options;

  /*
   * Zernio remains the authenticated Reddit integration for Bantico.
   * Its subreddit validation endpoint gives us canonical subreddit metadata
   * and posting capabilities, but it does not expose the full moderator rule
   * text. The rules are public Reddit data, so we fetch only the public
   * /about/rules.json document and combine it with the Zernio metadata.
   */
  let validationPayload = null;
  let validationError = null;

  if (apiKey) {
    try {
      validationPayload = await validateZernioSubreddit({
        apiKey,
        accountId,
        name,
      });
    } catch (error) {
      validationError = error;
    }
  }

  if (validationPayload?.exists === false) {
    return {
      name,
      exists: false,
      title: "",
      description: "",
      subscribers: 0,
      over18: false,
      submissionType: "",
      allowImages: true,
      allowVideos: true,
      rules: [],
      rulesAvailable: false,
      rulesSource: "unavailable",
      rulesFetchedAt: null,
      metadataSource: "zernio",
    };
  }

  const data =
    validationPayload?.subreddit ||
    validationPayload?.data?.subreddit ||
    validationPayload?.data ||
    null;

  let rules = [];
  let rulesError = null;
  let publicMetadata = null;
  let publicMetadataError = null;

  const providerRules = Array.isArray(data?.rules)
    ? data.rules
        .map(normalizeRedditRule)
        .filter(Boolean)
        .slice(0, 20)
    : [];

  const [rulesResult, metadataResult] = await Promise.allSettled([
    fetchPublicRedditCommunityRules(name),
    fetchPublicRedditCommunityMetadata(name),
  ]);

  const publicRulesRequestSucceeded = rulesResult.status === "fulfilled";

  if (publicRulesRequestSucceeded) {
    rules = rulesResult.value;
  } else {
    rulesError = rulesResult.reason;
    rules = providerRules;
  }

  if (metadataResult.status === "fulfilled") {
    publicMetadata = metadataResult.value;
  } else {
    publicMetadataError = metadataResult.reason;
  }

  /*
   * "rulesAvailable" means we successfully reached a source that can tell us
   * about subreddit rules. An empty rules array after a successful public
   * request is a real zero. If the public request failed and the integration
   * did not return rules either, the UI should say "Unavailable", not "0".
   */
  const rulesAvailable =
    publicRulesRequestSucceeded ||
    providerRules.length > 0;

  const rulesSource = publicRulesRequestSucceeded
    ? "reddit_public_rules"
    : providerRules.length > 0
      ? "integration_metadata"
      : "unavailable";

  const subscribers = Number(
    data?.subscribers ||
      data?.subscriberCount ||
      data?.subscriber_count ||
      data?.members ||
      data?.memberCount ||
      data?.member_count ||
      publicMetadata?.subscribers ||
      0,
  );

  return {
    name:
      cleanString(data?.name) ||
      cleanString(publicMetadata?.name) ||
      name,
    exists:
      data || publicMetadata
        ? true
        : validationPayload?.exists !== false,
    title:
      cleanString(data?.title) ||
      cleanString(publicMetadata?.title),
    description: cleanString(
      data?.description ||
        data?.publicDescription ||
        data?.public_description ||
        publicMetadata?.description,
    ).slice(0, 2500),
    subscribers,
    over18:
      data?.isNSFW === true ||
      data?.over18 === true ||
      data?.over_18 === true ||
      publicMetadata?.over18 === true,
    submissionType: cleanString(
      data?.type ||
        data?.submissionType ||
        data?.submission_type ||
        publicMetadata?.submissionType,
    ),
    allowImages:
      data?.allowImages !== false &&
      publicMetadata?.allowImages !== false,
    allowVideos:
      data?.allowVideos !== false &&
      publicMetadata?.allowVideos !== false,
    rules,
    rulesAvailable,
    rulesSource,
    rulesFetchedAt: rulesAvailable ? new Date().toISOString() : null,
    metadataSource:
      subscribers > 0 && publicMetadata?.subscribers > 0
        ? "reddit_public_about"
        : data
          ? "provider"
          : publicMetadata
            ? "reddit_public_about"
            : "fallback",
    contextWarnings: [
      validationError
        ? `Subreddit validation failed: ${cleanString(validationError?.message || validationError)}`
        : "",
      publicMetadataError
        ? `Subreddit metadata could not be loaded: ${cleanString(publicMetadataError?.message || publicMetadataError)}`
        : "",
      rulesError && providerRules.length === 0
        ? `Subreddit rules could not be loaded: ${cleanString(rulesError?.message || rulesError)}`
        : "",
    ].filter(Boolean),
  };
}

function nowTimestamp() {
  return Timestamp.now();
}

module.exports = {
  db,
  FieldValue,
  Timestamp,
  ZERNIO_API_KEY,
  OPENAI_API_KEY,
  cleanString,
  normalizeStringArray,
  getRequiredString,
  getOptionalString,
  getWorkspaceRef,
  assertWorkspaceAccess,
  isInternalBanticoAdmin,
  normalizeWorkspaceBusinessProfile,
  businessProfileHasContext,
  compactPromptArray,
  businessProfileToPrompt,
  resolveCurrentZernioRedditAccount,
  zernioGet,
  zernioPost,
  zernioDelete,
  callOpenAiJson,
  searchZernioPosts,
  extractZernioSearchItems,
  normalizeRedditPost,
  validateZernioSubreddit,
  fetchRedditCommunityContext,
  nowTimestamp,
};
