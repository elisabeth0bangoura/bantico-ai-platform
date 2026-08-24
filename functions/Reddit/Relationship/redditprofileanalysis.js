"use strict";

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { logger } = require("firebase-functions");
const admin = require("firebase-admin");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();
const FieldValue = admin.firestore.FieldValue;

const ZERNIO_API_KEY = defineSecret("ZERNIO_API_KEY");
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const ZERNIO_BASE_URL = "https://zernio.com/api/v1";
const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";
const PROFILE_ANALYSIS_MODEL = "gpt-5-mini";
const PROFILE_ANALYSIS_PROMPT_VERSION = "2026-08-21-v2";
const PROFILE_ANALYSIS_LOCK_TTL_MS = 11 * 60 * 1000;

const AI_CREDIT_FEATURE = "relationship_enrichment";
const AI_CREDITS_PER_PROFILE_ANALYSIS = 1;
const MAX_PEOPLE = 250;
const PROFILE_CONCURRENCY = 3;
const STORED_COMMENT_POST_CONCURRENCY = 10;
const SEARCH_POST_LIMIT = 35;
const LIVE_COMMENT_POST_LIMIT = 2;
const CHAT_MESSAGE_LIMIT = 50;
const SOURCE_DOCUMENT_CONCURRENCY = 8;

const ALLOWED_ROLES = new Set([
  "Founder",
  "Agency owner",
  "Business owner",
  "Developer",
  "Designer",
  "Freelancer",
  "Marketer",
  "Investor",
  "Sales",
  "Recruiter",
  "Product manager",
  "Consultant",
  "Creator",
  "Student",
  "Potential customer",
  "Customer",
  "Beta tester",
  "Research contact",
  "Potential partner",
  "Community member",
  "Other professional",
  "Unknown",
]);

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}


function getWorkspaceContextFromIntegrationSnapshot(integrationSnapshot) {
  if (!integrationSnapshot?.exists) return null;

  const pathParts = integrationSnapshot.ref.path.split("/");
  if (
    pathParts.length !== 6 ||
    pathParts[0] !== "Organisation" ||
    pathParts[2] !== "WorkSpace" ||
    pathParts[4] !== "Integrations"
  ) {
    return null;
  }

  const integrationData = integrationSnapshot.data() || {};
  const platform = cleanString(integrationData.platform).toLowerCase();
  const provider = cleanString(integrationData.provider).toLowerCase();
  const connectionStatus = cleanString(
    integrationData.connectionStatus,
  ).toLowerCase();

  if (integrationSnapshot.id !== "reddit" && platform !== "reddit") {
    return null;
  }

  if (provider && provider !== "zernio") {
    return null;
  }

  if (
    integrationData.connected === false ||
    ["disconnected", "disabled", "inactive"].includes(connectionStatus)
  ) {
    return null;
  }

  const organisationId = cleanString(pathParts[1]);
  const workspaceId = cleanString(pathParts[3]);
  const connectedByUid =
    cleanString(integrationData.connectedByUid) ||
    cleanString(integrationData.oauthStartedByUid);
  const accountId =
    cleanString(integrationData.zernioAccountId) ||
    cleanString(integrationData.accountId);
  const profileId =
    cleanString(integrationData.zernioProfileId) ||
    cleanString(integrationData.profileId);

  if (!organisationId || !workspaceId || !accountId) {
    return null;
  }

  const organisationRef = db
    .collection("Organisation")
    .doc(organisationId);
  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(workspaceId);

  return {
    organisationId,
    workspaceId,
    connectedByUid,
    accountId,
    profileId,
    organisationRef,
    workspaceRef,
    integrationRef: integrationSnapshot.ref,
    integrationData,
  };
}

async function validateWorkspaceAccess({ uid, context }) {
  const { organisationRef, workspaceRef, connectedByUid } = context;
  const personRef = workspaceRef.collection("People").doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    personRef.get(),
  ]);

  if (!organisationSnapshot.exists || !workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "Bantico Organisation or WorkSpace was not found.",
    );
  }

  const organisationData = organisationSnapshot.data() || {};
  const workspaceData = workspaceSnapshot.data() || {};
  const personData = personSnapshot.exists
    ? personSnapshot.data() || {}
    : {};
  const personStatus = cleanString(personData.status).toLowerCase();

  const isOwner =
    cleanString(organisationData.ownerUid) === uid ||
    cleanString(workspaceData.ownerUid) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    !["disabled", "inactive"].includes(personStatus);

  const isConnectedUser = connectedByUid === uid;

  if (!isOwner && !isActiveWorkspacePerson && !isConnectedUser) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  return context;
}

async function loadWorkspaceRedditIntegration({
  uid,
  organisationId,
  workspaceId,
}) {
  const cleanOrganisationId = cleanString(organisationId);
  const cleanWorkspaceId = cleanString(workspaceId);

  if (!cleanOrganisationId || !cleanWorkspaceId) {
    return null;
  }

  const integrationRef = db
    .collection("Organisation")
    .doc(cleanOrganisationId)
    .collection("WorkSpace")
    .doc(cleanWorkspaceId)
    .collection("Integrations")
    .doc("reddit");

  const integrationSnapshot = await integrationRef.get();

  if (!integrationSnapshot.exists) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration is not connected for this workspace.",
    );
  }

  const context =
    getWorkspaceContextFromIntegrationSnapshot(integrationSnapshot);

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration does not contain a valid Zernio account.",
    );
  }

  return validateWorkspaceAccess({ uid, context });
}

async function findWorkspaceFromConnectedRedditIntegration(uid) {
  const snapshots = await Promise.allSettled([
    db
      .collectionGroup("Integrations")
      .where("connectedByUid", "==", uid)
      .limit(20)
      .get(),
    db
      .collectionGroup("Integrations")
      .where("oauthStartedByUid", "==", uid)
      .limit(20)
      .get(),
  ]);

  const candidates = new Map();

  for (const result of snapshots) {
    if (result.status !== "fulfilled") continue;

    for (const document of result.value.docs) {
      candidates.set(document.ref.path, document);
    }
  }

  for (const document of candidates.values()) {
    const context =
      getWorkspaceContextFromIntegrationSnapshot(document);

    if (!context || context.connectedByUid !== uid) {
      continue;
    }

    return validateWorkspaceAccess({ uid, context });
  }

  return null;
}

async function findWorkspaceFromPeopleMembership(uid) {
  const peopleSnapshot = await db
    .collectionGroup("People")
    .where("uid", "==", uid)
    .limit(20)
    .get();

  for (const personDocument of peopleSnapshot.docs) {
    const personData = personDocument.data() || {};
    const status = cleanString(personData.status).toLowerCase();

    if (
      personData.active === false ||
      ["disabled", "inactive"].includes(status)
    ) {
      continue;
    }

    const workspaceRef = personDocument.ref.parent.parent;
    const organisationRef = workspaceRef?.parent.parent;

    if (
      !workspaceRef ||
      !organisationRef ||
      workspaceRef.parent.id !== "WorkSpace" ||
      organisationRef.parent.id !== "Organisation"
    ) {
      continue;
    }

    const integrationSnapshot = await workspaceRef
      .collection("Integrations")
      .doc("reddit")
      .get();

    const context =
      getWorkspaceContextFromIntegrationSnapshot(integrationSnapshot);

    if (!context) continue;

    return validateWorkspaceAccess({ uid, context });
  }

  return null;
}

async function findWorkspaceFromOrganisationOwnership(uid) {
  const organisationsSnapshot = await db
    .collection("Organisation")
    .where("ownerUid", "==", uid)
    .limit(10)
    .get();

  for (const organisationDocument of organisationsSnapshot.docs) {
    const organisationData = organisationDocument.data() || {};
    const currentWorkspaceId = cleanString(
      organisationData.currentWorkspaceId,
    );

    if (currentWorkspaceId) {
      const integrationSnapshot = await organisationDocument.ref
        .collection("WorkSpace")
        .doc(currentWorkspaceId)
        .collection("Integrations")
        .doc("reddit")
        .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(integrationSnapshot);

      if (context) {
        return validateWorkspaceAccess({ uid, context });
      }
    }

    const workspacesSnapshot = await organisationDocument.ref
      .collection("WorkSpace")
      .limit(20)
      .get();

    for (const workspaceDocument of workspacesSnapshot.docs) {
      const integrationSnapshot = await workspaceDocument.ref
        .collection("Integrations")
        .doc("reddit")
        .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(integrationSnapshot);

      if (!context) continue;

      return validateWorkspaceAccess({ uid, context });
    }
  }

  return null;
}

async function resolveWorkspaceRedditContext({
  uid,
  organisationId,
  workspaceId,
}) {
  const explicitContext = await loadWorkspaceRedditIntegration({
    uid,
    organisationId,
    workspaceId,
  });

  if (explicitContext) return explicitContext;

  const connectedContext =
    await findWorkspaceFromConnectedRedditIntegration(uid);
  if (connectedContext) return connectedContext;

  const membershipContext =
    await findWorkspaceFromPeopleMembership(uid);
  if (membershipContext) return membershipContext;

  const ownerContext =
    await findWorkspaceFromOrganisationOwnership(uid);
  if (ownerContext) return ownerContext;

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit integration was found in your Bantico Organisation/WorkSpace.",
  );
}


function normalizeUsername(value) {
  return cleanString(value).replace(/^u\//i, "").trim();
}

function errorMessage(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
}

class AiCreditsUnavailableError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = "AiCreditsUnavailableError";
    this.reason = reason || "ai_credits_unavailable";
  }
}

function normalizeNonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function createUsageAccumulator() {
  return {
    calls: 0,
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  };
}

function addOpenAiUsage(first, second) {
  const left =
    first && typeof first === "object"
      ? first
      : createUsageAccumulator();
  const right =
    second && typeof second === "object"
      ? second
      : createUsageAccumulator();

  return {
    calls:
      normalizeNonNegativeNumber(left.calls) +
      normalizeNonNegativeNumber(right.calls),
    inputTokens:
      normalizeNonNegativeNumber(left.inputTokens) +
      normalizeNonNegativeNumber(right.inputTokens),
    cachedInputTokens:
      normalizeNonNegativeNumber(left.cachedInputTokens) +
      normalizeNonNegativeNumber(right.cachedInputTokens),
    outputTokens:
      normalizeNonNegativeNumber(left.outputTokens) +
      normalizeNonNegativeNumber(right.outputTokens),
    totalTokens:
      normalizeNonNegativeNumber(left.totalTokens) +
      normalizeNonNegativeNumber(right.totalTokens),
  };
}

function getOpenAiUsage(payload) {
  const usage =
    payload &&
    typeof payload === "object" &&
    payload.usage &&
    typeof payload.usage === "object"
      ? payload.usage
      : {};

  const inputDetails =
    usage.input_tokens_details &&
    typeof usage.input_tokens_details === "object"
      ? usage.input_tokens_details
      : {};

  return {
    calls: 1,
    inputTokens:
      normalizeNonNegativeNumber(
        usage.input_tokens ?? usage.prompt_tokens,
      ),
    cachedInputTokens:
      normalizeNonNegativeNumber(inputDetails.cached_tokens),
    outputTokens:
      normalizeNonNegativeNumber(
        usage.output_tokens ?? usage.completion_tokens,
      ),
    totalTokens:
      normalizeNonNegativeNumber(usage.total_tokens),
  };
}

function buildNextOpenAiUsage({
  current,
  addition,
  periodKey,
  model,
  description,
}) {
  const base =
    current && typeof current === "object"
      ? current
      : {};

  const next = {
    calls:
      normalizeNonNegativeNumber(base.calls) +
      normalizeNonNegativeNumber(addition.calls),
    inputTokens:
      normalizeNonNegativeNumber(base.inputTokens) +
      normalizeNonNegativeNumber(addition.inputTokens),
    cachedInputTokens:
      normalizeNonNegativeNumber(base.cachedInputTokens) +
      normalizeNonNegativeNumber(addition.cachedInputTokens),
    outputTokens:
      normalizeNonNegativeNumber(base.outputTokens) +
      normalizeNonNegativeNumber(addition.outputTokens),
    totalTokens:
      normalizeNonNegativeNumber(base.totalTokens) +
      normalizeNonNegativeNumber(addition.totalTokens),
    lastModel: cleanString(model) || null,
    lastDescription: cleanString(description) || null,
    updatedAt: admin.firestore.Timestamp.now(),
  };

  if (periodKey !== undefined) {
    next.periodKey = periodKey || "";
  }

  return next;
}

async function reserveAiCredits({
  workspaceRef,
  amount,
  feature = AI_CREDIT_FEATURE,
}) {
  const normalizedAmount = Math.max(
    0,
    Math.floor(Number(amount) || 0),
  );

  if (!workspaceRef || normalizedAmount <= 0) {
    return null;
  }

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(workspaceRef);

    if (!snapshot.exists) {
      throw new AiCreditsUnavailableError(
        "The Bantico workspace could not be found.",
        "workspace_not_found",
      );
    }

    const data = snapshot.data() || {};
    const billing =
      data.billing && typeof data.billing === "object"
        ? data.billing
        : {};

    if (billing.accessAllowed === false) {
      throw new AiCreditsUnavailableError(
        "This workspace does not currently have billing access.",
        "billing_access_blocked",
      );
    }

    const limit = Number(billing.aiCreditsLimit);

    if (!Number.isFinite(limit) || limit <= 0) {
      throw new AiCreditsUnavailableError(
        "AI credits are not configured for this workspace.",
        "ai_credits_not_configured",
      );
    }

    const used = normalizeNonNegativeNumber(
      billing.aiCreditsUsed,
    );
    const reserved = normalizeNonNegativeNumber(
      billing.aiCreditsReserved,
    );
    const available = Math.max(
      0,
      limit - used - reserved,
    );

    if (available < normalizedAmount) {
      throw new AiCreditsUnavailableError(
        `Not enough AI credits. ${available} available, ${normalizedAmount} required.`,
        "insufficient_ai_credits",
      );
    }

    transaction.update(workspaceRef, {
      "billing.aiCreditsReserved":
        reserved + normalizedAmount,
      "billing.aiCreditsLastActivityAt":
        admin.firestore.Timestamp.now(),
    });

    return {
      workspaceRef,
      amount: normalizedAmount,
      feature,
      periodKey: cleanString(
        billing.aiCreditsPeriodKey,
      ),
    };
  });
}

async function finalizeAiCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (!reservation?.workspaceRef) return;

  const reservedAmount =
    normalizeNonNegativeNumber(reservation.amount);
  const normalizedChargedAmount = Math.min(
    reservedAmount,
    Math.max(
      0,
      Math.floor(Number(chargedAmount) || 0),
    ),
  );
  const usageAddition =
    usage && typeof usage === "object"
      ? usage
      : createUsageAccumulator();

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(
      reservation.workspaceRef,
    );

    if (!snapshot.exists) return;

    const data = snapshot.data() || {};
    const billing =
      data.billing && typeof data.billing === "object"
        ? data.billing
        : {};

    const currentPeriodKey = cleanString(
      billing.aiCreditsPeriodKey,
    );
    const samePeriod =
      currentPeriodKey === cleanString(reservation.periodKey);

    const update = {
      "billing.aiCreditsLastActivityAt":
        admin.firestore.Timestamp.now(),
    };

    if (samePeriod) {
      const currentReserved =
        normalizeNonNegativeNumber(
          billing.aiCreditsReserved,
        );
      const currentUsed =
        normalizeNonNegativeNumber(
          billing.aiCreditsUsed,
        );
      const featureUsage =
        billing.aiCreditUsageByFeature &&
        typeof billing.aiCreditUsageByFeature === "object"
          ? { ...billing.aiCreditUsageByFeature }
          : {};

      update["billing.aiCreditsReserved"] = Math.max(
        0,
        currentReserved - reservedAmount,
      );

      if (normalizedChargedAmount > 0) {
        update["billing.aiCreditsUsed"] =
          currentUsed + normalizedChargedAmount;

        featureUsage[reservation.feature] =
          normalizeNonNegativeNumber(
            featureUsage[reservation.feature],
          ) + normalizedChargedAmount;

        update["billing.aiCreditUsageByFeature"] =
          featureUsage;
      }

      const periodUsage =
        billing.openAiUsagePeriod &&
        typeof billing.openAiUsagePeriod === "object" &&
        cleanString(
          billing.openAiUsagePeriod.periodKey,
        ) === currentPeriodKey
          ? billing.openAiUsagePeriod
          : {};

      update["billing.openAiUsagePeriod"] =
        buildNextOpenAiUsage({
          current: periodUsage,
          addition: usageAddition,
          periodKey: currentPeriodKey,
          model,
          description,
        });
    }

    update["billing.openAiUsageLifetime"] =
      buildNextOpenAiUsage({
        current: billing.openAiUsageLifetime,
        addition: usageAddition,
        model,
        description,
      });

    transaction.update(
      reservation.workspaceRef,
      update,
    );
  });
}

function readMessageText(value, depth = 0) {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object" || depth > 4) return "";

  const directText =
    cleanString(value.message) ||
    cleanString(value.text) ||
    cleanString(value.body) ||
    cleanString(value.value) ||
    cleanString(value.preview) ||
    cleanString(value.caption);

  if (directText) return directText;

  for (const key of [
    "content",
    "payload",
    "data",
    "message",
    "event",
  ]) {
    const nestedText = readMessageText(value[key], depth + 1);
    if (nestedText) return nestedText;
  }

  return "";
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    if (typeof value.toMillis === "function") return value.toMillis();
    const seconds = value.seconds ?? value._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }
  return 0;
}

function isGenericWhoTheyAre(value) {
  const normalized = cleanString(value).replace(/\s+/g, " ").toLowerCase();
  return (
    !normalized ||
    normalized === "unknown" ||
    normalized === "other professional" ||
    normalized === "no public role found" ||
    normalized === "profile not analyzed yet" ||
    normalized === "not identified yet" ||
    normalized === "reddit user" ||
    normalized.startsWith("reddit user ")
  );
}

function profileDocumentId(username) {
  return crypto
    .createHash("sha256")
    .update(normalizeUsername(username).toLowerCase())
    .digest("hex");
}

async function zernioGet(path, apiKey) {
  const response = await fetch(`${ZERNIO_BASE_URL}${path}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
  });

  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    payload = text;
  }

  if (!response.ok) {
    const detail =
      cleanString(payload?.error) ||
      cleanString(payload?.message) ||
      cleanString(text) ||
      `HTTP ${response.status}`;
    throw new Error(`Zernio ${response.status}: ${detail}`);
  }

  return payload;
}


async function getConnectedRedditAccount(workspaceContext, apiKey) {
  const accountId = cleanString(workspaceContext?.accountId);

  if (!accountId) {
    throw new HttpsError(
      "failed-precondition",
      "The connected Reddit integration is missing its Zernio account ID.",
    );
  }

  const integrationData = workspaceContext.integrationData || {};
  let username = normalizeUsername(
    integrationData.redditUsername ||
      integrationData.zernioUsername ||
      integrationData.accountUsername ||
      integrationData.username ||
      integrationData.displayName,
  );
  let profileUrl =
    cleanString(integrationData.profileUrl) ||
    cleanString(integrationData.redditProfileUrl) ||
    null;

  if (!username) {
    try {
      const payload = await zernioGet(
        "/accounts?platform=reddit&status=connected&includeOverLimit=true",
        apiKey,
      );

      const accounts = Array.isArray(payload?.accounts)
        ? payload.accounts
        : Array.isArray(payload?.data?.accounts)
          ? payload.data.accounts
          : Array.isArray(payload?.data)
            ? payload.data
            : Array.isArray(payload)
              ? payload
              : [];

      const account = accounts.find((item) => {
        const itemId = cleanString(
          item?._id || item?.id || item?.accountId,
        );
        return (
          itemId === accountId &&
          cleanString(item?.platform).toLowerCase() === "reddit"
        );
      });

      if (account) {
        username = normalizeUsername(
          account.username || account.displayName,
        );
        profileUrl =
          cleanString(account.profileUrl) ||
          profileUrl;
      }
    } catch (error) {
      logger.warn(
        "Could not load connected Reddit account metadata during profile analysis",
        {
          organisationId: workspaceContext.organisationId,
          workspaceId: workspaceContext.workspaceId,
          accountId,
          error: errorMessage(error),
        },
      );
    }
  }

  return {
    accountId,
    username,
    profileUrl,
  };
}


function extractArray(payload, keys) {
  for (const keyPath of keys) {
    let current = payload;
    for (const key of keyPath) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }
      current = current[key];
    }
    if (Array.isArray(current)) return current;
  }
  return [];
}

function normalizePost(raw) {
  if (!raw || typeof raw !== "object") return null;
  const data = raw.data && typeof raw.data === "object" ? raw.data : raw;

  const id = cleanString(
    data.id || data.name || data.fullname || data.postId || data.zernioPostId,
  );
  const rawAuthor =
    data.author && typeof data.author === "object"
      ? data.author.name || data.author.username || data.author.displayName
      : data.author;
  const author = normalizeUsername(
    rawAuthor || data.username || data.userName || data.authorName,
  );
  const title = cleanString(data.title || data.headline);
  const body = cleanString(
    data.selftext || data.body || data.text || data.content || data.message,
  );
  const subreddit = cleanString(data.subreddit || data.community);
  const permalink = cleanString(data.permalink || data.url || data.link);
  const createdUtc =
    Number(data.createdUtc || data.created_utc || data.createdAt || data.timestamp) ||
    null;

  if (!id && !title && !body) return null;

  return {
    id: id || crypto.createHash("sha1").update(`${author}:${title}:${body}`).digest("hex"),
    author,
    title,
    body,
    subreddit,
    permalink,
    createdUtc,
    authorProfile:
      data.authorProfile && typeof data.authorProfile === "object"
        ? data.authorProfile
        : null,
    authorAvatarUrl: cleanString(
      data.authorAvatarUrl || data.authorIconImg || data.authorSnoovatarImg,
    ),
  };
}


async function searchPostsByAuthor({
  apiKey,
  accountId,
  username,
}) {
  const expected =
    normalizeUsername(username).toLowerCase();

  const collectedPosts = new Map();
  const searchQueries = [
    `author:${username}`,
    username,
  ];

  for (const query of searchQueries) {
    try {
      const params = new URLSearchParams({
        accountId,
        q: query,
        restrict_sr: "0",
        sort: "new",
        limit: String(SEARCH_POST_LIMIT),
      });

      const payload = await zernioGet(
        `/reddit/search?${params.toString()}`,
        apiKey,
      );

      const rawPosts = extractArray(payload, [
        ["items"],
        ["posts"],
        ["data"],
        ["data", "items"],
        ["data", "posts"],
        ["results"],
      ]);

      for (const post of rawPosts
        .map(normalizePost)
        .filter(Boolean)) {
        if (
          normalizeUsername(post.author).toLowerCase() !==
          expected
        ) {
          continue;
        }

        collectedPosts.set(post.id, post);
      }

      if (collectedPosts.size >= SEARCH_POST_LIMIT) {
        break;
      }
    } catch (error) {
      logger.warn("Zernio author post search failed", {
        username,
        query,
        error: errorMessage(error),
      });
    }
  }

  return [...collectedPosts.values()]
    .sort(
      (first, second) =>
        Number(second.createdUtc || 0) -
        Number(first.createdUtc || 0),
    )
    .slice(0, SEARCH_POST_LIMIT);
}

function flattenComments(value, output = []) {
  if (Array.isArray(value)) {
    value.forEach((item) => flattenComments(item, output));
    return output;
  }
  if (!value || typeof value !== "object") return output;

  const body = cleanString(
    value.body || value.text || value.content || value.message,
  );
  const author = normalizeUsername(
    value.author || value.username || value.userName || value.name,
  );
  const id = cleanString(
    value.id || value.commentId || value.fullname || value.name,
  );

  if (body && author) {
    output.push({
      id: id || crypto.createHash("sha1").update(`${author}:${body}`).digest("hex"),
      author,
      body,
      subreddit: cleanString(value.subreddit),
      permalink: cleanString(value.permalink || value.url),
      createdUtc:
        Number(value.createdUtc || value.created_utc || value.createdAt || value.timestamp) ||
        null,
    });
  }

  for (const key of ["comments", "items", "children", "replies", "data"]) {
    if (value[key] && value[key] !== value) flattenComments(value[key], output);
  }
  return output;
}

async function fetchLiveCommentsForPosts({ apiKey, accountId, username, posts }) {
  const expected = normalizeUsername(username).toLowerCase();
  const evidence = [];

  for (const post of posts.slice(0, LIVE_COMMENT_POST_LIMIT)) {
    if (!post.id) continue;
    const params = new URLSearchParams({
      accountId,
      limit: "100",
    });
    if (post.subreddit) params.set("subreddit", post.subreddit);

    try {
      const payload = await zernioGet(
        `/inbox/comments/${encodeURIComponent(post.id)}?${params.toString()}`,
        apiKey,
      );
      const comments = flattenComments(payload);
      for (const comment of comments) {
        if (comment.author.toLowerCase() === expected) evidence.push(comment);
      }
    } catch (error) {
      logger.warn("Zernio comment fetch failed during profile analysis", {
        username,
        postId: post.id,
        error: errorMessage(error),
      });
    }
  }

  return evidence;
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let index = 0;

  async function worker() {
    while (true) {
      const current = index++;
      if (current >= values.length) return;
      results[current] = await mapper(values[current], current);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, () => worker()),
  );
  return results;
}


async function loadPeople(workspaceRef) {
  const [chats, relationships] = await Promise.all([
    workspaceRef.collection("redditChats").get(),
    workspaceRef.collection("relationships").get(),
  ]);

  const people = new Map();

  function add(username, source, documentSnapshot) {
    const normalized = normalizeUsername(username);
    if (!normalized || /^\[?deleted\]?$/i.test(normalized)) return;
    if (/^(reddit|redditadmin|automoderator)$/i.test(normalized)) return;

    const key = normalized.toLowerCase();
    const existing = people.get(key) || {
      username: normalized,
      sources: [],
      chatDocuments: [],
      relationshipDocuments: [],
    };

    if (!existing.sources.includes(source)) existing.sources.push(source);

    if (source === "redditChats") {
      existing.chatDocuments.push({
        id: documentSnapshot.id,
        ref: documentSnapshot.ref,
        data: documentSnapshot.data() || {},
      });
    } else if (source === "relationships") {
      existing.relationshipDocuments.push({
        id: documentSnapshot.id,
        ref: documentSnapshot.ref,
        data: documentSnapshot.data() || {},
      });
    }

    people.set(key, existing);
  }

  chats.docs.forEach((document) => {
    const data = document.data() || {};
    add(
      data.participantUsername ||
        data.participantName ||
        data.participantId ||
        data.redditUsername ||
        data.username,
      "redditChats",
      document,
    );
  });

  relationships.docs.forEach((document) => {
    const data = document.data() || {};
    add(
      data.redditUsername ||
        data.username ||
        data.personName ||
        data.displayName,
      "relationships",
      document,
    );
  });

  return [...people.values()];
}


function readStoredPersonContext(data) {
  const contexts = [];
  const candidates = [
    data.aiRelationshipAnalysis?.analysis?.whoTheyAre,
    data.aiRelationshipAnalysis?.analysis?.summary,
    data.aiRelationshipAnalysis?.analysis?.relationshipSummary,
    data.aiRelationshipAnalysis?.whoTheyAre,
    data.relationshipAnalysis?.whoTheyAre,
    data.relationshipAnalysis?.summary,
    data.relationshipSummary,
    data.profileSummary,
    data.whoTheyAre,
    data.personType,
    data.bio,
  ];

  for (const candidate of candidates) {
    const text = cleanString(candidate);
    if (!text) continue;
    if (!contexts.includes(text)) contexts.push(text);
  }

  return contexts.slice(0, 8);
}

function readSenderUsername(data) {
  const candidates = [
    data.senderUsername,
    data.senderName,
    data.authorUsername,
    data.authorName,
    data.fromUsername,
    data.fromName,
    data.sender,
    data.author,
    data.from,
    data.user,
  ];

  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      const username = normalizeUsername(candidate);
      if (username) return username;
      continue;
    }

    if (candidate && typeof candidate === "object") {
      const username = normalizeUsername(
        candidate.username ||
          candidate.name ||
          candidate.displayName ||
          candidate.handle,
      );
      if (username) return username;
    }
  }

  return "";
}

function readMessageDirection(data, username, connectedUsername) {
  const exactDirection = (
    cleanString(data.direction) ||
    cleanString(data.messageDirection)
  ).toLowerCase();

  if (
    ["incoming", "inbound", "received", "receive"].includes(
      exactDirection,
    )
  ) {
    return "incoming";
  }

  if (
    ["outgoing", "outbound", "sent", "send"].includes(
      exactDirection,
    )
  ) {
    return "outgoing";
  }

  if (
    data.isIncoming === true ||
    data.incoming === true ||
    data.isMine === false ||
    data.fromMe === false ||
    data.sentByMe === false
  ) {
    return "incoming";
  }

  if (
    data.isIncoming === false ||
    data.incoming === false ||
    data.isMine === true ||
    data.fromMe === true ||
    data.sentByMe === true ||
    data.isOutgoing === true
  ) {
    return "outgoing";
  }

  const sender = readSenderUsername(data).toLowerCase();
  const contactUsername = normalizeUsername(username).toLowerCase();
  const accountUsername =
    normalizeUsername(connectedUsername).toLowerCase();

  if (sender && contactUsername && sender === contactUsername) {
    return "incoming";
  }

  if (sender && accountUsername && sender === accountUsername) {
    return "outgoing";
  }

  // senderType === "user" is intentionally not treated as outgoing. In many
  // stored message formats it means a normal platform user, including the
  // external Reddit contact.
  return "unknown";
}

async function loadConversationEvidence({ person, connectedUsername }) {
  const messages = [];
  const storedContext = [];

  for (const source of [
    ...(person.chatDocuments || []),
    ...(person.relationshipDocuments || []),
  ]) {
    for (const context of readStoredPersonContext(source.data || {})) {
      if (!storedContext.includes(context)) storedContext.push(context);
    }
  }

  await mapWithConcurrency(
    (person.chatDocuments || []).slice(0, 5),
    Math.min(5, Math.max(1, (person.chatDocuments || []).length)),
    async (chatDocument) => {
      try {
        const snapshot = await chatDocument.ref.collection("messages").get();
        const chatMessages = snapshot.docs
          .map((messageDocument) => {
            const data = messageDocument.data() || {};
            const text =
              readMessageText(data) ||
              readMessageText(data.message) ||
              cleanString(data.preview);
            if (!text) return null;

            return {
              id: messageDocument.id,
              direction: readMessageDirection(
                data,
                person.username,
                connectedUsername,
              ),
              text: text.slice(0, 2400),
              createdAt:
                toMillis(data.createdAt) ||
                toMillis(data.sentAt) ||
                toMillis(data.timestamp) ||
                toMillis(data.messageCreatedAt) ||
                null,
              chatDocumentId: chatDocument.id,
            };
          })
          .filter(Boolean);

        if (chatMessages.length === 0) {
          const fallbackText =
            readMessageText(chatDocument.data?.lastMessage) ||
            cleanString(chatDocument.data?.preview);
          if (fallbackText) {
            chatMessages.push({
              id: `${chatDocument.id}:lastMessage`,
              direction: readMessageDirection(
                chatDocument.data || {},
                person.username,
                connectedUsername,
              ),
              text: fallbackText.slice(0, 2400),
              createdAt:
                toMillis(chatDocument.data?.lastMessageAt) ||
                toMillis(chatDocument.data?.updatedAt) ||
                null,
              chatDocumentId: chatDocument.id,
            });
          }
        }

        messages.push(...chatMessages);
      } catch (error) {
        logger.warn("Reddit chat messages could not be loaded for profile analysis", {
          username: person.username,
          chatDocumentId: chatDocument.id,
          error: errorMessage(error),
        });
      }
    },
  );

  const deduplicatedMessages = new Map();
  for (const message of messages) {
    const key = `${message.direction}:${message.text}`;
    const existing = deduplicatedMessages.get(key);
    if (!existing || Number(message.createdAt || 0) > Number(existing.createdAt || 0)) {
      deduplicatedMessages.set(key, message);
    }
  }

  return {
    messages: [...deduplicatedMessages.values()]
      .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
      .slice(-CHAT_MESSAGE_LIMIT),
    storedContext: storedContext.slice(0, 12),
  };
}


async function loadStoredZernioCommentsByAuthor(workspaceRef) {
  const commentsByAuthor = new Map();
  const collectionNames = [
    "redditInboxCommentPosts",
    "redditCommentPosts",
  ];

  const collectionResults = await Promise.allSettled(
    collectionNames.map((collectionName) =>
      workspaceRef.collection(collectionName).get(),
    ),
  );

  const postDocuments = [];

  collectionResults.forEach((result, index) => {
    if (result.status === "fulfilled") {
      for (const document of result.value.docs) {
        postDocuments.push({
          document,
          collectionName: collectionNames[index],
        });
      }
      return;
    }

    logger.warn(
      "Stored Reddit comment collection could not be loaded for profile analysis",
      {
        workspacePath: workspaceRef.path,
        collectionName: collectionNames[index],
        error: errorMessage(result.reason),
      },
    );
  });

  await mapWithConcurrency(
    postDocuments,
    STORED_COMMENT_POST_CONCURRENCY,
    async ({ document: postDoc, collectionName }) => {
      try {
        const commentsSnapshot = await postDoc.ref
          .collection("comments")
          .get();

        for (const commentDoc of commentsSnapshot.docs) {
          const data = commentDoc.data() || {};
          const author = normalizeUsername(
            typeof data.author === "object"
              ? data.author?.name ||
                  data.author?.username ||
                  data.author?.displayName
              : data.author ||
                  data.username ||
                  data.userName ||
                  data.name,
          );
          const body = readMessageText(data);
          if (!author || !body) continue;

          const key = author.toLowerCase();
          const list = commentsByAuthor.get(key) || [];

          list.push({
            id:
              cleanString(
                data.id ||
                  data.commentId ||
                  data.zernioCommentId,
              ) || commentDoc.id,
            author,
            body,
            subreddit: cleanString(data.subreddit),
            permalink: cleanString(data.permalink || data.url),
            createdUtc:
              Number(
                data.createdUtc ||
                  data.created_utc ||
                  data.createdAt ||
                  data.timestamp,
              ) || null,
            provider: `zernio_firestore_${collectionName}`,
          });

          commentsByAuthor.set(key, list);
        }
      } catch (error) {
        logger.warn(
          "Stored Reddit comment post could not be read for profile analysis",
          {
            workspacePath: workspaceRef.path,
            collectionName,
            postDocumentId: postDoc.id,
            error: errorMessage(error),
          },
        );
      }
    },
  );

  for (const [key, comments] of commentsByAuthor) {
    const deduplicated = new Map();

    for (const comment of comments) {
      const dedupeKey =
        cleanString(comment.id) ||
        crypto
          .createHash("sha1")
          .update(
            `${comment.author}:${cleanString(comment.body)}`,
          )
          .digest("hex");

      const current = deduplicated.get(dedupeKey);

      if (
        !current ||
        Number(comment.createdUtc || 0) >
          Number(current.createdUtc || 0)
      ) {
        deduplicated.set(dedupeKey, comment);
      }
    }

    commentsByAuthor.set(
      key,
      [...deduplicated.values()]
        .sort(
          (a, b) =>
            Number(b.createdUtc || 0) -
            Number(a.createdUtc || 0),
        )
        .slice(0, 25),
    );
  }

  return commentsByAuthor;
}


function buildProfileMetadata(username, posts) {
  const post = posts.find((item) => item.authorProfile || item.authorAvatarUrl);
  const zernioProfile = post?.authorProfile || {};

  return {
    username,
    displayName:
      cleanString(zernioProfile.displayName || zernioProfile.name) ||
      username,
    profileUrl:
      cleanString(zernioProfile.profileUrl || zernioProfile.url) ||
      `https://www.reddit.com/user/${encodeURIComponent(username)}`,
    avatarUrl:
      cleanString(
        zernioProfile.avatarUrl ||
          zernioProfile.iconImg ||
          post?.authorAvatarUrl,
      ) ||
      null,
    publicDescription:
      cleanString(
        zernioProfile.publicDescription ||
          zernioProfile.description ||
          zernioProfile.bio,
      ) ||
      null,
    createdUtc: null,
    totalKarma: null,
    source: "zernio",
  };
}


function stableSerialize(value) {
  if (value === null || value === undefined) return JSON.stringify(value);

  if (Array.isArray(value)) {
    return `[${value.map((item) => stableSerialize(item)).join(",")}]`;
  }

  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return `{${keys
      .map((key) => `${JSON.stringify(key)}:${stableSerialize(value[key])}`)
      .join(",")}}`;
  }

  return JSON.stringify(value);
}

function compactProfileForAnalysis(profile = {}) {
  return {
    username: normalizeUsername(profile.username),
    displayName: cleanString(profile.displayName),
    publicDescription: cleanString(profile.publicDescription) || null,
  };
}

function buildProfileAnalysisInputHash({ username, profile, evidence }) {
  return crypto
    .createHash("sha256")
    .update(
      stableSerialize({
        model: PROFILE_ANALYSIS_MODEL,
        promptVersion: PROFILE_ANALYSIS_PROMPT_VERSION,
        username: normalizeUsername(username).toLowerCase(),
        profile: compactProfileForAnalysis(profile),
        evidence: Array.isArray(evidence) ? evidence : [],
      }),
    )
    .digest("hex");
}

function normalizeAnalysisShape(value) {
  if (!value || typeof value !== "object") return null;

  const normalizeList = (items, maxItems) =>
    Array.isArray(items)
      ? items.map(cleanString).filter(Boolean).slice(0, maxItems)
      : [];

  const normalizeTags = (items) => {
    if (!Array.isArray(items)) return [];

    const tags = [];
    const seen = new Set();

    for (const item of items) {
      const tag = cleanString(item).replace(/\s+/g, " ").slice(0, 60);
      const key = tag.toLowerCase();

      if (!tag || seen.has(key)) continue;

      seen.add(key);
      tags.push(tag);

      if (tags.length === 3) break;
    }

    return tags;
  };

  const rawRole = cleanString(value.whoTheyAre);
  const role = ALLOWED_ROLES.has(rawRole) ? rawRole : "Unknown";

  return {
    whoTheyAre: role,
    personType:
      cleanString(value.personType) || role.toLowerCase().replace(/\s+/g, "_"),
    summary: cleanString(value.summary).slice(0, 900),
    tags: normalizeTags(value.tags),
    currentlyWorkingOn: normalizeList(value.currentlyWorkingOn, 5),
    interests: normalizeList(value.interests, 6),
    currentGoals: normalizeList(value.currentGoals, 5),
    painPoints: normalizeList(value.painPoints, 5),
    potentialReasonToContact: cleanString(value.potentialReasonToContact).slice(0, 500),
    confidence: Math.max(0, Math.min(1, Number(value.confidence) || 0)),
    evidence: normalizeList(value.evidence, 5),
  };
}

function getProfileRef(workspaceRef, username) {
  return workspaceRef
    .collection("redditProfiles")
    .doc(profileDocumentId(username));
}

async function loadCachedProfileAnalysis({
  workspaceRef,
  username,
  analysisInputHash,
  allowLegacyCache,
}) {
  const ref = getProfileRef(workspaceRef, username);
  const snapshot = await ref.get();

  if (!snapshot.exists) return null;

  const data = snapshot.data() || {};
  if (cleanString(data.analysisStatus) !== "analyzed") return null;

  const storedAnalysis =
    data.aiProfileAnalysis?.analysis &&
    typeof data.aiProfileAnalysis.analysis === "object"
      ? data.aiProfileAnalysis.analysis
      : null;

  const analysis = normalizeAnalysisShape(storedAnalysis);
  if (!analysis) return null;

  const storedHash =
    cleanString(data.analysisInputHash) ||
    cleanString(data.aiProfileAnalysis?.inputHash);

  if (storedHash && storedHash === analysisInputHash) {
    return {
      analysis,
      cacheType: "exact",
    };
  }

  // Older profile documents were created before input hashes existed.
  // Reuse the already-paid-for analysis once and adopt the current evidence
  // as the cache baseline. A future evidence change will produce a new hash
  // and trigger a fresh OpenAI request. Pass force=true to bypass this.
  if (!storedHash && allowLegacyCache) {
    await ref.update({
      analysisInputHash,
      analysisModel: PROFILE_ANALYSIS_MODEL,
      analysisPromptVersion: PROFILE_ANALYSIS_PROMPT_VERSION,
      "aiProfileAnalysis.inputHash": analysisInputHash,
      "aiProfileAnalysis.model": PROFILE_ANALYSIS_MODEL,
      "aiProfileAnalysis.promptVersion": PROFILE_ANALYSIS_PROMPT_VERSION,
      cacheAdoptedAt: FieldValue.serverTimestamp(),
    });

    return {
      analysis,
      cacheType: "legacy_adopted",
    };
  }

  return null;
}

async function acquireProfileAnalysisLock({
  syncRef,
  runId,
  uid,
  organisationId,
  workspaceId,
  requestedUsername,
}) {
  const now = Date.now();
  const leaseExpiresAt = admin.firestore.Timestamp.fromMillis(
    now + PROFILE_ANALYSIS_LOCK_TTL_MS,
  );

  return db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(syncRef);
    const data = snapshot.exists ? snapshot.data() || {} : {};
    const existingLeaseMs = toMillis(data.leaseExpiresAt);

    if (
      data.status === "running" &&
      existingLeaseMs > now &&
      cleanString(data.runId) !== runId
    ) {
      return {
        acquired: false,
        existingRunId: cleanString(data.runId) || null,
        existingMode: cleanString(data.mode) || null,
        existingRequestedUsername:
          normalizeUsername(data.requestedUsername) || null,
      };
    }

    transaction.set(
      syncRef,
      {
        status: "running",
        provider: "zernio",
        platform: "reddit",
        organisationId,
        workspaceId,
        runId,
        requestedByUid: uid,
        mode: requestedUsername ? "single_person" : "all_people",
        requestedUsername: requestedUsername || null,
        startedAt: FieldValue.serverTimestamp(),
        completedAt: null,
        leaseExpiresAt,
        processedCount: 0,
        analyzedCount: 0,
        cacheHitCount: 0,
        legacyCacheAdoptedCount: 0,
        tagGenerationCount: 0,
        noPublicEvidenceCount: 0,
        failedCount: 0,
        failures: [],
      },
      { merge: true },
    );

    return {
      acquired: true,
    };
  });
}

async function renewProfileAnalysisLock(syncRef, runId) {
  const leaseExpiresAt = admin.firestore.Timestamp.fromMillis(
    Date.now() + PROFILE_ANALYSIS_LOCK_TTL_MS,
  );

  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(syncRef);
    if (!snapshot.exists) return;

    const data = snapshot.data() || {};
    if (cleanString(data.runId) !== runId) return;

    transaction.set(
      syncRef,
      {
        leaseExpiresAt,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
  });
}

async function releaseProfileAnalysisLock(syncRef, runId) {
  try {
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(syncRef);
      if (!snapshot.exists) return;

      const data = snapshot.data() || {};
      if (cleanString(data.runId) !== runId) return;

      transaction.set(
        syncRef,
        {
          leaseExpiresAt: null,
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
    });
  } catch (error) {
    logger.warn("Could not release Reddit profile analysis lock", {
      runId,
      error: errorMessage(error),
    });
  }
}

function logOpenAIUsage({ operation, username, payload }) {
  const usage = payload?.usage || {};

  logger.info("OpenAI usage", {
    operation,
    username: normalizeUsername(username) || null,
    model: PROFILE_ANALYSIS_MODEL,
    promptVersion: PROFILE_ANALYSIS_PROMPT_VERSION,
    inputTokens:
      Number(usage.input_tokens ?? usage.prompt_tokens ?? 0) || 0,
    cachedInputTokens:
      Number(usage.input_tokens_details?.cached_tokens ?? 0) || 0,
    outputTokens:
      Number(usage.output_tokens ?? usage.completion_tokens ?? 0) || 0,
    totalTokens: Number(usage.total_tokens ?? 0) || 0,
  });
}

function compactEvidence(posts, comments, conversation = {}) {
  const evidence = [];

  for (const post of posts.slice(0, 20)) {
    const title = cleanString(post.title);
    const body = cleanString(post.body);
    const text = [title, body].filter(Boolean).join("\n\n").slice(0, 2200);
    if (!text) continue;

    evidence.push({
      type: "public_post",
      postId: post.id || null,
      title: title || null,
      text,
      subreddit: post.subreddit || null,
      permalink: post.permalink || null,
      createdUtc: post.createdUtc || null,
    });
  }

  for (const comment of comments.slice(0, 25)) {
    const body = cleanString(comment.body);
    if (!body) continue;

    evidence.push({
      type: "public_comment",
      commentId: comment.id || null,
      text: body.slice(0, 1800),
      subreddit: comment.subreddit || null,
      permalink: comment.permalink || null,
      createdUtc: comment.createdUtc || null,
    });
  }

  for (const message of (conversation.messages || []).slice(-CHAT_MESSAGE_LIMIT)) {
    if (!cleanString(message.text)) continue;
    evidence.push({
      type: "chat_message",
      direction: message.direction || "unknown",
      text: cleanString(message.text).slice(0, 2400),
      createdAt: message.createdAt || null,
      chatDocumentId: message.chatDocumentId || null,
    });
  }

  for (const context of (conversation.storedContext || []).slice(0, 10)) {
    const text = cleanString(context);
    if (!text) continue;
    evidence.push({
      type: "existing_crm_context",
      text: text.slice(0, 1800),
    });
  }

  return evidence.slice(0, 55);
}

function extractOpenAIText(payload) {
  if (typeof payload?.output_text === "string") return payload.output_text;
  const parts = [];
  for (const item of Array.isArray(payload?.output) ? payload.output : []) {
    for (const content of Array.isArray(item?.content) ? item.content : []) {
      if (typeof content?.text === "string") parts.push(content.text);
    }
  }
  return parts.join("\n");
}

function parseJsonObject(text) {
  const cleaned = cleanString(text)
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();
  return JSON.parse(cleaned);
}

async function analyzeWithOpenAI({ apiKey, username, profile, evidence }) {
  const response = await fetch(OPENAI_RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: PROFILE_ANALYSIS_MODEL,
      metadata: {
        bantico_operation: "reddit_profile_analysis",
        bantico_prompt_version: PROFILE_ANALYSIS_PROMPT_VERSION,
      },
      input: [
        {
          role: "system",
          content: [
            {
              type: "input_text",
              text: [
                "Analyze the Reddit contact from the supplied public posts, direct chat messages, and existing CRM context.",
                "The goal is to help a CRM user quickly understand who this person is in a useful relationship context, what they appear to do professionally, what they are working on, what they care about, what goals or problems they mention, and why the relationship may matter.",
                "Treat incoming chat messages as statements made by the contact.",
                "Outgoing messages must never be used to infer the contact's profession, company, identity, occupation, or personal facts.",
                "However, outgoing messages may be used together with the contact's replies to identify the business, product, service, market, or professional topics actively discussed in the relationship.",
                "When the chat only shows that the person is evaluating an offer, asking for pricing, deliverables, examples, or a demo, classify them as Potential customer rather than inventing a professional role.",
                "When they explicitly agree to test a product, Beta tester may be the best label. When they offer research feedback, Research contact may be best. When they discuss collaboration, Potential partner may be best.",
                "Do not infer private identity, protected traits, location, employer, income, health, politics, religion, or other sensitive facts unless the user states them directly and they are clearly relevant to their professional context.",
                "Do not present guesses as facts. When evidence is weak, use Unknown, empty arrays, an empty potentialReasonToContact, and a low confidence score.",
                "whoTheyAre must be exactly one of: Founder, Agency owner, Business owner, Developer, Designer, Freelancer, Marketer, Investor, Sales, Recruiter, Product manager, Consultant, Creator, Student, Potential customer, Customer, Beta tester, Research contact, Potential partner, Community member, Other professional, Unknown.",
                "summary must be concise, evidence-based, and written as a useful CRM profile summary.",
                "Generate zero to three concise business-category tags.",
                "Tags may describe either: (a) the contact's own professional domain, company, product, market, or area of work; or (b) the business, product, service, or market topics actively discussed in the relationship.",
                "For relationship-topic tags, outgoing messages may establish the offered product or service only when the contact's incoming reply clearly engages with that topic, such as asking for deliverables, pricing, examples, a demo, implementation details, or next steps.",
                "Do not use outgoing messages to claim that the contact works in that field. Keep whoTheyAre and the profile summary evidence-based.",
                "Do not use a fixed taxonomy. Choose the most natural reusable business labels supported by the complete conversation and public evidence.",
                "Tags must not repeat whoTheyAre and must not describe relationship status, buying intent, conversation actions, or CRM workflow. Do not use tags such as Potential Customer, Replied, Asked About Pricing, Follow Up, Interested, or Website Shared.",
                "Example: if the CRM user offers UGC-style TikTok and Instagram campaign services and the contact asks for exact deliverables and examples, valid topical tags include Social Media Marketing, UGC Content, and TikTok Marketing, while whoTheyAre remains Potential customer.",
                "Use public posts and public comments as strong evidence for contact-domain tags. Use the complete direct-message exchange for relationship-topic tags.",
                "Do not return an empty tags array when the conversation clearly contains a business, product, service, or market topic that the contact actively engaged with.",
                "Keep every tag short, reusable across contacts, and written in Title Case. Return an empty tags array when the evidence does not support an industry or business category.",
                "Return JSON only and follow the schema exactly.",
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
                username,
                profile: compactProfileForAnalysis(profile),
                evidence,
              }),
            },
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "reddit_profile_analysis",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              whoTheyAre: { type: "string" },
              personType: { type: "string" },
              summary: { type: "string" },
              tags: {
                type: "array",
                maxItems: 3,
                items: { type: "string" },
              },
              currentlyWorkingOn: {
                type: "array",
                maxItems: 5,
                items: { type: "string" },
              },
              interests: {
                type: "array",
                maxItems: 6,
                items: { type: "string" },
              },
              currentGoals: {
                type: "array",
                maxItems: 5,
                items: { type: "string" },
              },
              painPoints: {
                type: "array",
                maxItems: 5,
                items: { type: "string" },
              },
              potentialReasonToContact: { type: "string" },
              confidence: { type: "number", minimum: 0, maximum: 1 },
              evidence: {
                type: "array",
                maxItems: 5,
                items: { type: "string" },
              },
            },
            required: [
              "whoTheyAre",
              "personType",
              "summary",
              "tags",
              "currentlyWorkingOn",
              "interests",
              "currentGoals",
              "painPoints",
              "potentialReasonToContact",
              "confidence",
              "evidence",
            ],
          },
        },
      },
    }),
  });

  const body = await response.text();
  let payload;
  try {
    payload = body ? JSON.parse(body) : {};
  } catch {
    payload = {};
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI ${response.status}: ${cleanString(payload?.error?.message) || body || "Request failed"}`,
    );
  }

  logOpenAIUsage({
    operation: "reddit_profile_analysis",
    username,
    payload,
  });

  const result = parseJsonObject(extractOpenAIText(payload));

  return {
    analysis: normalizeAnalysisShape(result),
    usage: getOpenAiUsage(payload),
  };
}

async function generateConversationTopicTags({
  apiKey,
  username,
  evidence,
}) {
  const conversationEvidence = evidence.filter(
    (item) =>
      item?.type === "chat_message" ||
      item?.type === "existing_crm_context",
  );

  if (conversationEvidence.length === 0) {
    return {
      tags: [],
      usage: createUsageAccumulator(),
    };
  }

  const response = await fetch(OPENAI_RESPONSES_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model: PROFILE_ANALYSIS_MODEL,
      metadata: {
        bantico_operation: "reddit_conversation_topic_tags",
        bantico_prompt_version: PROFILE_ANALYSIS_PROMPT_VERSION,
      },
      input: [
        {
          role: "system",
          content: [
            {
              type: "input_text",
              text: [
                "Generate zero to three concise Title Case business-category tags for a CRM relationship.",
                "Use the complete direct-message exchange and existing CRM context, including saved relationship summaries and prior conversation analysis.",
                "A saved relationship summary may be used to recover the business or service topic when the raw message subcollection is unavailable.",
                "Outgoing messages may identify the product, service, market, or business topic being offered only when the contact's reply or saved relationship context clearly shows engagement with it.",
                "Do not infer that the contact works in the discussed field.",
                "Do not create role, stage, intent, action, or workflow tags.",
                "Do not use tags such as Potential Customer, Interested, Replied, Asked About Pricing, Follow Up, or Website Shared.",
                "Return an empty array only when no business, product, service, market, or professional topic is present.",
                "Return JSON only.",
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
                username,
                evidence: conversationEvidence,
              }),
            },
          ],
        },
      ],
      text: {
        format: {
          type: "json_schema",
          name: "conversation_topic_tags",
          strict: true,
          schema: {
            type: "object",
            additionalProperties: false,
            properties: {
              tags: {
                type: "array",
                maxItems: 3,
                items: {
                  type: "string",
                },
              },
            },
            required: ["tags"],
          },
        },
      },
    }),
  });

  const body = await response.text();
  let payload = {};

  try {
    payload = body ? JSON.parse(body) : {};
  } catch {
    payload = {};
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI ${response.status}: ${
        cleanString(payload?.error?.message) ||
        body ||
        "Conversation tag request failed"
      }`,
    );
  }

  logOpenAIUsage({
    operation: "reddit_conversation_topic_tags",
    username,
    payload,
  });

  const result = parseJsonObject(
    extractOpenAIText(payload),
  );

  const tags = [];
  const seen = new Set();

  for (const item of Array.isArray(result.tags) ? result.tags : []) {
    const tag = cleanString(item)
      .replace(/\s+/g, " ")
      .slice(0, 60);

    const key = tag.toLowerCase();

    if (!tag || seen.has(key)) {
      continue;
    }

    seen.add(key);
    tags.push(tag);

    if (tags.length === 3) {
      break;
    }
  }

  return {
    tags,
    usage: getOpenAiUsage(payload),
  };
}

async function saveProfileResult({
  workspaceRef,
  organisationId,
  workspaceId,
  username,
  profile,
  posts,
  comments,
  conversation,
  analysis,
  analysisInputHash,
  status,
  error,
}) {
  const ref = workspaceRef
    .collection("redditProfiles")
    .doc(profileDocumentId(username));

  const analysisTags =
    Array.isArray(analysis?.tags)
      ? analysis.tags
          .map(cleanString)
          .filter(Boolean)
          .slice(0, 3)
      : [];

  const profilePatch = {
    platform: "reddit",
    provider: "zernio",
    organisationId,
    workspaceId,
    username,
    profile,
    recentPosts:
      posts.slice(0, 20),
    recentComments:
      comments.slice(0, 25),
    recentChatMessages:
      (
        conversation?.messages ||
        []
      ).slice(
        -CHAT_MESSAGE_LIMIT,
      ),
    recentPostCount:
      posts.length,
    recentCommentCount:
      comments.length,
    recentChatMessageCount:
      (
        conversation?.messages ||
        []
      ).length,
    storedContextCount:
      (
        conversation?.storedContext ||
        []
      ).length,
    whoTheyAre:
      analysis?.whoTheyAre ||
      "No public role found",
    personType:
      analysis?.personType ||
      "unknown",
    profileSummary:
      analysis?.summary || "",
    currentlyWorkingOn:
      analysis
        ?.currentlyWorkingOn ||
      [],
    interests:
      analysis?.interests || [],
    currentGoals:
      analysis?.currentGoals || [],
    painPoints:
      analysis?.painPoints || [],
    potentialReasonToContact:
      analysis
        ?.potentialReasonToContact ||
      "",
    profileEvidence:
      analysis?.evidence || [],
    profileConfidence:
      analysis?.confidence || 0,
    analysisInputHash:
      cleanString(analysisInputHash) || null,
    analysisModel: PROFILE_ANALYSIS_MODEL,
    analysisPromptVersion: PROFILE_ANALYSIS_PROMPT_VERSION,
    analysisStatus: status,
    analysisError:
      error || null,
    updatedAt:
      FieldValue
        .serverTimestamp(),
  };

  if (analysis) {
    const {
      tags: ignoredTags,
      ...analysisWithoutTags
    } = analysis;

    void ignoredTags;

    profilePatch.aiProfileAnalysis = {
      provider: "openai",
      model: PROFILE_ANALYSIS_MODEL,
      promptVersion: PROFILE_ANALYSIS_PROMPT_VERSION,
      inputHash: cleanString(analysisInputHash) || null,
      evidenceProvider:
        "zernio_posts_and_reddit_chat",
      analysis:
        analysisTags.length > 0
          ? {
              ...analysisWithoutTags,
              tags: analysisTags,
            }
          : analysisWithoutTags,
      analyzedAt:
        FieldValue
          .serverTimestamp(),
    };
  }

  // Critical: an empty profile result must never erase tags generated from
  // the actual relationship conversation.
  if (analysisTags.length > 0) {
    profilePatch.tags =
      analysisTags;
    profilePatch.industryTags =
      analysisTags;
  }

  await ref.set(
    profilePatch,
    {
      merge: true,
    },
  );
}

async function saveAnalysisToPersonSources(
  person,
  analysis,
) {
  if (!analysis) return;

  const hasUsefulRole =
    analysis.whoTheyAre !==
    "Unknown";

  const tags =
    Array.isArray(analysis.tags)
      ? analysis.tags
          .map(cleanString)
          .filter(Boolean)
          .slice(0, 3)
      : [];

  if (
    !hasUsefulRole &&
    tags.length === 0
  ) {
    return;
  }

  const sourceDocuments = [
    ...(
      person.chatDocuments ||
      []
    ),
    ...(
      person.relationshipDocuments ||
      []
    ),
  ];

  await mapWithConcurrency(
    sourceDocuments,
    SOURCE_DOCUMENT_CONCURRENCY,
    async (sourceDocument) => {
      try {
        const currentData =
          sourceDocument.data ||
          {};

        const currentAiRelationship =
          currentData
            .aiRelationshipAnalysis &&
          typeof currentData
            .aiRelationshipAnalysis ===
            "object"
            ? currentData
                .aiRelationshipAnalysis
            : {};

        const currentRelationshipAnalysis =
          currentAiRelationship
            .analysis &&
          typeof currentAiRelationship
            .analysis === "object"
            ? currentAiRelationship
                .analysis
            : {};

        const currentProfileAnalysis =
          currentData
            .profileAnalysis &&
          typeof currentData
            .profileAnalysis ===
            "object"
            ? currentData
                .profileAnalysis
            : {};

        const profileAnalysisPatch = {
          ...currentProfileAnalysis,
          ...(hasUsefulRole
            ? {
                whoTheyAre:
                  analysis.whoTheyAre,
                personType:
                  analysis.personType,
              }
            : {}),
          summary:
            analysis.summary,
          confidence:
            analysis.confidence,
          evidence:
            analysis.evidence,
          analyzedAt:
            FieldValue
              .serverTimestamp(),
        };

        const relationshipAnalysisPatch = {
          ...currentRelationshipAnalysis,
          ...(hasUsefulRole &&
          isGenericWhoTheyAre(
            currentRelationshipAnalysis
              .whoTheyAre,
          )
            ? {
                whoTheyAre:
                  analysis.whoTheyAre,
                personType:
                  analysis.personType,
              }
            : {}),
        };

        const patch = {
          profileAnalysis:
            profileAnalysisPatch,
          profileAnalysisUpdatedAt:
            FieldValue
              .serverTimestamp(),
        };

        if (hasUsefulRole) {
          patch.whoTheyAre =
            analysis.whoTheyAre;
          patch.personType =
            analysis.personType;
        }

        // Critical: only non-empty new tags are allowed to replace existing
        // conversation-derived tags.
        if (tags.length > 0) {
          patch.tags = tags;
          patch.industryTags =
            tags;
          profileAnalysisPatch.tags =
            tags;
          relationshipAnalysisPatch.tags =
            tags;
        }

        patch.aiRelationshipAnalysis = {
          ...currentAiRelationship,
          analysis:
            relationshipAnalysisPatch,
        };

        await sourceDocument.ref.set(
          patch,
          {
            merge: true,
          },
        );
      } catch (error) {
        logger.warn(
          "Profile analysis could not be copied to relationship source",
          {
            username:
              person.username,
            documentId:
              sourceDocument.id,
            error:
              errorMessage(error),
          },
        );
      }
    },
  );
}

const analyzeAllRedditPeopleProfiles = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 540,
    memory: "2GiB",
    maxInstances: 5,
    secrets: [ZERNIO_API_KEY, OPENAI_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError("unauthenticated", "You must be signed in.");
    }

    const uid = request.auth.uid;
    const zernioApiKey = ZERNIO_API_KEY.value();
    const openAiApiKey = OPENAI_API_KEY.value();

    if (!zernioApiKey) {
      throw new HttpsError("failed-precondition", "ZERNIO_API_KEY is missing.");
    }

    if (!openAiApiKey) {
      throw new HttpsError("failed-precondition", "OPENAI_API_KEY is missing.");
    }

    const requestedOrganisationId = cleanString(
      request.data?.organisationId ||
        request.data?.organizationId,
    );
    const requestedWorkspaceId = cleanString(
      request.data?.workspaceId ||
        request.data?.workSpaceId,
    );

    const workspaceContext =
      await resolveWorkspaceRedditContext({
        uid,
        organisationId: requestedOrganisationId,
        workspaceId: requestedWorkspaceId,
      });

    const {
      organisationId,
      workspaceId,
      workspaceRef,
    } = workspaceContext;

    const requestedLimit = Number(request.data?.limit);
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(MAX_PEOPLE, Math.floor(requestedLimit)))
      : MAX_PEOPLE;

    // Passing a username analyzes only that person. Omitting it preserves the
    // analyze-all behavior, but unchanged people are now served from cache.
    const requestedUsername = normalizeUsername(request.data?.username);
    const force = request.data?.force === true;
    const allowLegacyCache = request.data?.allowLegacyCache !== false;
    const runId = crypto.randomUUID();

    const syncRef = workspaceRef
      .collection("integrationSyncs")
      .doc("redditProfileAnalysis");

    const lock = await acquireProfileAnalysisLock({
      syncRef,
      runId,
      uid,
      organisationId,
      workspaceId,
      requestedUsername,
    });

    if (!lock.acquired) {
      logger.info("Skipped duplicate Reddit profile analysis run", {
        organisationId,
        workspaceId,
        requestedUsername: requestedUsername || null,
        existingRunId: lock.existingRunId,
        existingMode: lock.existingMode,
        existingRequestedUsername: lock.existingRequestedUsername,
      });

      return {
        success: true,
        skipped: true,
        reason: "already_running",
        organisationId,
        workspaceId,
        mode: requestedUsername ? "single_person" : "all_people",
        requestedUsername: requestedUsername || null,
        existingRunId: lock.existingRunId,
      };
    }

    try {
      const account = await getConnectedRedditAccount(
        workspaceContext,
        zernioApiKey,
      );

      const allPeople = await loadPeople(workspaceRef);
      const requestedPerson = requestedUsername
        ? allPeople.find(
            (person) =>
              normalizeUsername(person.username).toLowerCase() ===
              requestedUsername.toLowerCase(),
          )
        : null;

      const people = requestedUsername
        ? [
            requestedPerson || {
              username: requestedUsername,
              sources: ["request"],
              chatDocuments: [],
              relationshipDocuments: [],
            },
          ]
        : allPeople.slice(0, limit);

      const storedCommentsByAuthor =
        await loadStoredZernioCommentsByAuthor(workspaceRef);

      let processedCount = 0;
      let analyzedCount = 0;
      let openAiAnalysisCount = 0;
      let cacheHitCount = 0;
      let legacyCacheAdoptedCount = 0;
      let tagGenerationCount = 0;
      let noPublicEvidenceCount = 0;
      let creditBlockedCount = 0;
      let creditBlockedReason = null;
      let failedCount = 0;
      const failures = [];

      const profiles = await mapWithConcurrency(
        people,
        PROFILE_CONCURRENCY,
        async (person) => {
          const username = normalizeUsername(person.username);

          let creditReservation = null;
          let openAiUsage = createUsageAccumulator();

          try {
            if (creditBlockedReason) {
              creditBlockedCount += 1;

              return {
                username,
                status: "credit_blocked",
                cacheHit: false,
                openAiCalled: false,
                creditReason: creditBlockedReason,
              };
            }

            const [posts, conversation] = await Promise.all([
              searchPostsByAuthor({
                apiKey: zernioApiKey,
                accountId: account.accountId,
                username,
              }),
              loadConversationEvidence({
                person,
                connectedUsername: account.username,
              }),
            ]);

            const storedComments =
              storedCommentsByAuthor.get(
                username.toLowerCase(),
              ) || [];

            const liveComments =
              posts.length > 0
                ? await fetchLiveCommentsForPosts({
                    apiKey: zernioApiKey,
                    accountId: account.accountId,
                    username,
                    posts,
                  })
                : [];

            const commentsById = new Map();

            for (const comment of [
              ...storedComments,
              ...liveComments,
            ]) {
              const key =
                cleanString(comment.id) ||
                crypto
                  .createHash("sha1")
                  .update(
                    `${username}:${cleanString(comment.body)}`,
                  )
                  .digest("hex");

              if (!commentsById.has(key)) {
                commentsById.set(key, comment);
              }
            }

            const comments = [...commentsById.values()]
              .sort(
                (first, second) =>
                  Number(second.createdUtc || 0) -
                  Number(first.createdUtc || 0),
              )
              .slice(0, 25);

            const profile =
              buildProfileMetadata(username, posts);

            const evidence =
              compactEvidence(
                posts,
                comments,
                conversation,
              );

            const analysisInputHash =
              buildProfileAnalysisInputHash({
                username,
                profile,
                evidence,
              });

            if (evidence.length === 0) {
              await saveProfileResult({
                workspaceRef,
                organisationId,
                workspaceId,
                username,
                profile,
                posts,
                comments,
                conversation,
                analysis: null,
                analysisInputHash,
                status: "no_public_evidence",
                error: null,
              });

              noPublicEvidenceCount += 1;

              return {
                username,
                status: "no_public_evidence",
                cacheHit: false,
                openAiCalled: false,
                whoTheyAre: "No public role found",
                personType: "unknown",
                summary: "",
                tags: [],
                currentlyWorkingOn: [],
                interests: [],
                currentGoals: [],
                painPoints: [],
                potentialReasonToContact: "",
                confidence: 0,
                recentPostCount: posts.length,
                recentCommentCount: comments.length,
                recentChatMessageCount: conversation.messages.length,
              };
            }

            if (!force) {
              const cached = await loadCachedProfileAnalysis({
                workspaceRef,
                username,
                analysisInputHash,
                allowLegacyCache,
              });

              if (cached) {
                cacheHitCount += 1;

                if (cached.cacheType === "legacy_adopted") {
                  legacyCacheAdoptedCount += 1;
                }

                const cachedStatus =
                  cached.analysis.summary
                    ? "analyzed"
                    : "no_public_evidence";

                if (cachedStatus === "analyzed") {
                  analyzedCount += 1;
                } else {
                  noPublicEvidenceCount += 1;
                }

                return {
                  username,
                  status: cachedStatus,
                  cacheHit: true,
                  cacheType: cached.cacheType,
                  openAiCalled: false,
                  whoTheyAre:
                    cachedStatus === "analyzed"
                      ? cached.analysis.whoTheyAre
                      : "No public role found",
                  personType: cached.analysis.personType,
                  summary: cached.analysis.summary,
                  tags: cached.analysis.tags,
                  currentlyWorkingOn:
                    cached.analysis.currentlyWorkingOn,
                  interests: cached.analysis.interests,
                  currentGoals: cached.analysis.currentGoals,
                  painPoints: cached.analysis.painPoints,
                  potentialReasonToContact:
                    cached.analysis.potentialReasonToContact,
                  evidence: cached.analysis.evidence,
                  confidence: cached.analysis.confidence,
                  recentPostCount: posts.length,
                  recentCommentCount: comments.length,
                  recentChatMessageCount:
                    conversation.messages.length,
                  storedContextCount:
                    conversation.storedContext.length,
                  conversationEvidenceCount:
                    conversation.messages.length +
                    conversation.storedContext.length,
                  tagGenerationAttempted: false,
                  tagCount: cached.analysis.tags.length,
                  tagSource:
                    cached.analysis.tags.length > 0
                      ? "cached"
                      : "none",
                };
              }
            }

            creditReservation = await reserveAiCredits({
              workspaceRef,
              amount: AI_CREDITS_PER_PROFILE_ANALYSIS,
              feature: AI_CREDIT_FEATURE,
            });

            const analysisResponse =
              await analyzeWithOpenAI({
                apiKey: openAiApiKey,
                username,
                profile,
                evidence,
              });

            const analysis = analysisResponse.analysis;
            openAiUsage = addOpenAiUsage(
              openAiUsage,
              analysisResponse.usage,
            );

            openAiAnalysisCount += 1;

            const hasConversationEvidence =
              conversation.messages.length > 0 ||
              conversation.storedContext.length > 0;

            if (
              analysis.tags.length === 0 &&
              hasConversationEvidence
            ) {
              try {
                const tagResponse =
                  await generateConversationTopicTags({
                    apiKey: openAiApiKey,
                    username,
                    evidence,
                  });

                openAiUsage = addOpenAiUsage(
                  openAiUsage,
                  tagResponse.usage,
                );

                tagGenerationCount += 1;

                if (tagResponse.tags.length > 0) {
                  analysis.tags = tagResponse.tags;
                }
              } catch (error) {
                logger.warn(
                  "Conversation topic tag generation failed",
                  {
                    username,
                    chatMessageCount:
                      conversation.messages.length,
                    storedContextCount:
                      conversation.storedContext.length,
                    error: errorMessage(error),
                  },
                );
              }
            }

            // A useful summary can still exist when the exact professional role
            // is Unknown, so do not discard the full analysis solely because of role.
            const status =
              analysis.summary
                ? "analyzed"
                : "no_public_evidence";

            await saveProfileResult({
              workspaceRef,
              organisationId,
              workspaceId,
              username,
              profile,
              posts,
              comments,
              conversation,
              analysis,
              analysisInputHash,
              status,
              error: null,
            });

            if (status === "analyzed") {
              await saveAnalysisToPersonSources(person, analysis);
              analyzedCount += 1;
            } else {
              noPublicEvidenceCount += 1;
            }

            await finalizeAiCredits({
              reservation: creditReservation,
              chargedAmount:
                AI_CREDITS_PER_PROFILE_ANALYSIS,
              usage: openAiUsage,
              model: PROFILE_ANALYSIS_MODEL,
              description:
                `reddit_profile_analysis:${username}`,
            });
            creditReservation = null;

            return {
              username,
              status,
              cacheHit: false,
              openAiCalled: true,
              whoTheyAre:
                status === "analyzed"
                  ? analysis.whoTheyAre
                  : "No public role found",
              personType: analysis.personType,
              summary: analysis.summary,
              tags: analysis.tags,
              currentlyWorkingOn: analysis.currentlyWorkingOn,
              interests: analysis.interests,
              currentGoals: analysis.currentGoals,
              painPoints: analysis.painPoints,
              potentialReasonToContact:
                analysis.potentialReasonToContact,
              evidence: analysis.evidence,
              confidence: analysis.confidence,
              recentPostCount: posts.length,
              recentCommentCount: comments.length,
              recentChatMessageCount:
                conversation.messages.length,
              storedContextCount:
                conversation.storedContext.length,
              conversationEvidenceCount:
                conversation.messages.length +
                conversation.storedContext.length,
              tagGenerationAttempted:
                hasConversationEvidence,
              tagCount: analysis.tags.length,
              tagSource:
                analysis.tags.length > 0
                  ? posts.length > 0 || comments.length > 0
                    ? "public_and_conversation_evidence"
                    : "conversation_evidence"
                  : "none",
            };
          } catch (error) {
            const message = errorMessage(error);

            if (creditReservation) {
              try {
                await finalizeAiCredits({
                  reservation: creditReservation,
                  chargedAmount: 0,
                  usage: openAiUsage,
                  model: PROFILE_ANALYSIS_MODEL,
                  description:
                    `reddit_profile_analysis_failed:${username}`,
                });
              } catch (releaseError) {
                logger.error(
                  "Could not release Reddit profile AI credit reservation",
                  {
                    uid,
                    username,
                    error: errorMessage(releaseError),
                  },
                );
              }

              creditReservation = null;
            }

            if (error instanceof AiCreditsUnavailableError) {
              creditBlockedReason = error.reason;
              creditBlockedCount += 1;

              logger.warn(
                "Reddit profile analysis paused because AI credits are unavailable",
                {
                  uid,
                  organisationId,
                  workspaceId,
                  username,
                  reason: error.reason,
                  error: message,
                },
              );

              return {
                username,
                status: "credit_blocked",
                cacheHit: false,
                openAiCalled: false,
                creditReason: error.reason,
              };
            }

            failedCount += 1;
            failures.push({
              username,
              error: message,
            });

            await saveProfileResult({
              workspaceRef,
              organisationId,
              workspaceId,
              username,
              profile: {
                username,
                displayName: username,
                profileUrl:
                  `https://www.reddit.com/user/${encodeURIComponent(username)}`,
                avatarUrl: null,
                publicDescription: null,
                source: "zernio",
              },
              posts: [],
              comments: [],
              conversation: {
                messages: [],
                storedContext: [],
              },
              analysis: null,
              analysisInputHash: null,
              status: "failed",
              error: message,
            });

            logger.error("Reddit profile analysis failed", {
              uid,
              username,
              error: message,
            });

            return {
              username,
              status: "failed",
              cacheHit: false,
              openAiCalled: false,
              whoTheyAre: "No public role found",
              personType: "unknown",
              summary: "",
              tags: [],
              confidence: 0,
              recentPostCount: 0,
              error: message,
            };
          } finally {
            processedCount += 1;

            if (
              processedCount % 5 === 0 ||
              processedCount === people.length
            ) {
              await syncRef.set(
                {
                  organisationId,
                  workspaceId,
                  accountId: account.accountId,
                  runId,
                  processedCount,
                  analyzedCount,
                  openAiAnalysisCount,
                  cacheHitCount,
                  legacyCacheAdoptedCount,
                  tagGenerationCount,
                  noPublicEvidenceCount,
                  creditBlockedCount,
                  creditBlockedReason,
                  failedCount,
                  failures: failures.slice(0, 100),
                  leaseExpiresAt:
                    admin.firestore.Timestamp.fromMillis(
                      Date.now() + PROFILE_ANALYSIS_LOCK_TTL_MS,
                    ),
                  updatedAt:
                    FieldValue.serverTimestamp(),
                },
                { merge: true },
              );
            }
          }
        },
      );

      await syncRef.set(
        {
          status:
            failedCount > 0
              ? "completed_with_errors"
              : creditBlockedCount > 0
                ? "completed_credit_limited"
                : "completed",
          organisationId,
          workspaceId,
          accountId: account.accountId,
          connectedRedditUsername:
            account.username || null,
          runId,
          force,
          allowLegacyCache,
          totalPeopleFound: people.length,
          processedCount,
          analyzedCount,
          openAiAnalysisCount,
          cacheHitCount,
          legacyCacheAdoptedCount,
          tagGenerationCount,
          noPublicEvidenceCount,
          creditBlockedCount,
          creditBlockedReason,
          failedCount,
          failures: failures.slice(0, 100),
          completedAt:
            FieldValue.serverTimestamp(),
          leaseExpiresAt: null,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return {
        success: true,
        skipped: false,
        organisationId,
        workspaceId,
        mode:
          requestedUsername
            ? "single_person"
            : "all_people",
        requestedUsername:
          requestedUsername || null,
        runId,
        force,
        allowLegacyCache,
        totalPeopleFound: people.length,
        processedCount,
        analyzedCount,
        openAiAnalysisCount,
        cacheHitCount,
        legacyCacheAdoptedCount,
        tagGenerationCount,
        noPublicEvidenceCount,
        creditBlockedCount,
        creditBlockedReason,
        failedCount,
        truncated:
          !requestedUsername &&
          people.length >= limit,
        profiles,
      };
    } catch (error) {
      const message = errorMessage(error);

      logger.error("Reddit profile analysis run failed", {
        uid,
        organisationId,
        workspaceId,
        requestedUsername:
          requestedUsername || null,
        runId,
        error: message,
      });

      try {
        await syncRef.set(
          {
            status: "failed",
            organisationId,
            workspaceId,
            runId,
            error: message,
            completedAt:
              FieldValue.serverTimestamp(),
            leaseExpiresAt: null,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
      } catch (syncError) {
        logger.warn(
          "Could not persist failed Reddit profile analysis run",
          {
            runId,
            error: errorMessage(syncError),
          },
        );
      }

      throw error;
    } finally {
      await releaseProfileAnalysisLock(
        syncRef,
        runId,
      );
    }
  },
);

module.exports = {
  analyzeAllRedditPeopleProfiles,
};
