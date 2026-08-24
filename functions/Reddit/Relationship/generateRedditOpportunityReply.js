"use strict";

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  Timestamp,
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

const {
  createHash,
} = require("node:crypto");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const MODEL = "gpt-5-mini";
const AI_CREDIT_FEATURE = "reddit_reply";
const AI_CREDITS_PER_DRAFT = 2;
const PROMPT_VERSION = "bantico_direct_product_reply_v4";
const MAX_POST_TITLE_LENGTH = 500;
const MAX_POST_BODY_LENGTH = 12000;
const MAX_CONTEXT_LENGTH = 8000;
const MAX_INSTRUCTIONS_LENGTH = 2000;
const MAX_REPLY_LENGTH = 1400;

const BANTICO_PRODUCT_PROFILE = {
  name: "Bantico",
  description:
    "Bantico finds relevant people and conversations, turns them into organized relationships, preserves context automatically, and helps users contact and follow up with people directly from one workspace.",

  capabilities: [
    "Discover relevant social media posts, comments, people, and conversations",
    "Track similar opportunities and future activity",
    "Save people as relationships",
    "Organize relationships into lists",
    "Monitor people through watchlists",
    "Preserve social posts, comments, messages, emails, and relationship context",
    "Send social media messages through connected accounts",
    "Generate and publish user-approved social media replies and comments",
    "Send individual emails directly from Bantico",
    "Send automated emails and follow-up emails",
    "Manage tasks, follow-ups, and next actions",
  ],

  limitations: [
    "Does not replace subscription billing software",
    "Does not publish or send AI-generated communication without the user's approval or configured automation",
  ],

  website: "",
};


const RESTATEMENT_OPENINGS = [
  "it sounds like",
  "sounds like",
  "you are looking for",
  "you're looking for",
  "you seem to be looking for",
  "you need a",
  "you need an",
  "so you need",
  "from what you wrote",
  "based on your post",
  "as you mentioned",
  "you mentioned that",
  "your question about",
];

const SIMILARITY_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for",
  "from", "has", "have", "how", "i", "if", "in", "is", "it", "its",
  "my", "of", "on", "or", "our", "so", "that", "the", "their", "they",
  "this", "to", "was", "we", "what", "when", "where", "which", "who",
  "why", "with", "would", "you", "your", "youre",
]);

function normalizeSimilarityText(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function getContentWords(value) {
  return normalizeSimilarityText(value)
    .split(" ")
    .filter(
      (word) =>
        word.length > 2 &&
        !SIMILARITY_STOP_WORDS.has(word),
    );
}

function hasSharedPhrase(source, reply, phraseLength = 7) {
  const sourceWords = normalizeSimilarityText(source).split(" ").filter(Boolean);
  const normalizedReply = ` ${normalizeSimilarityText(reply)} `;

  if (sourceWords.length < phraseLength) {
    return false;
  }

  for (
    let index = 0;
    index <= sourceWords.length - phraseLength;
    index += 1
  ) {
    const phrase = sourceWords
      .slice(index, index + phraseLength)
      .join(" ");

    if (normalizedReply.includes(` ${phrase} `)) {
      return true;
    }
  }

  return false;
}

function firstSentence(value) {
  return String(value || "")
    .split(/(?<=[.!?])\s+/)[0]
    .trim();
}

function contentWordOverlap(left, right) {
  const leftWords = new Set(getContentWords(left));
  const rightWords = new Set(getContentWords(right));

  if (leftWords.size === 0 || rightWords.size === 0) {
    return 0;
  }

  let shared = 0;

  for (const word of leftWords) {
    if (rightWords.has(word)) {
      shared += 1;
    }
  }

  return shared / Math.min(leftWords.size, rightWords.size);
}

function replyRestatesPost({ reply, postTitle, postBody }) {
  const normalizedReply = normalizeSimilarityText(reply);
  const opening = firstSentence(reply);

  if (
    RESTATEMENT_OPENINGS.some((phrase) =>
      normalizedReply.startsWith(phrase),
    )
  ) {
    return true;
  }

  if (
    hasSharedPhrase(postTitle, reply, 6) ||
    hasSharedPhrase(postBody, reply, 8)
  ) {
    return true;
  }

  if (
    contentWordOverlap(opening, postTitle) >= 0.72
  ) {
    return true;
  }

  return false;
}

function replyMentionsRequiredProduct({
  reply,
  opportunity,
}) {
  if (opportunity.mentionProduct === false) {
    return true;
  }

  const productName =
    opportunity.productProfile?.name;

  if (!productName) {
    return false;
  }

  return normalizeSimilarityText(reply).includes(
    normalizeSimilarityText(productName),
  );
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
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
    return null;
  }

  if (typeof value !== "string") {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a string.`,
    );
  }

  const normalized = value.trim();

  if (!normalized) {
    return null;
  }

  if (normalized.length > maxLength) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} cannot be longer than ${maxLength} characters.`,
    );
  }

  return normalized;
}

function getOptionalNumber(
  value,
  fieldName,
  minimum,
  maximum,
) {
  if (
    value === undefined ||
    value === null ||
    value === ""
  ) {
    return null;
  }

  const normalized = Number(value);

  if (!Number.isFinite(normalized)) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be a number.`,
    );
  }

  if (
    normalized < minimum ||
    normalized > maximum
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} must be between ${minimum} and ${maximum}.`,
    );
  }

  return normalized;
}

function getOptionalBoolean(value) {
  return value === true;
}


function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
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

  return Number.isFinite(number) && number >= 0
    ? number
    : 0;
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

function getOpenAiUsage(responseBody) {
  const usage =
    responseBody &&
    typeof responseBody === "object" &&
    responseBody.usage &&
    typeof responseBody.usage === "object"
      ? responseBody.usage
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
        usage.input_tokens,
      ),
    cachedInputTokens:
      normalizeNonNegativeNumber(
        inputDetails.cached_tokens,
      ),
    outputTokens:
      normalizeNonNegativeNumber(
        usage.output_tokens,
      ),
    totalTokens:
      normalizeNonNegativeNumber(
        usage.total_tokens,
      ),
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
      normalizeNonNegativeNumber(
        base.cachedInputTokens,
      ) +
      normalizeNonNegativeNumber(
        addition.cachedInputTokens,
      ),
    outputTokens:
      normalizeNonNegativeNumber(base.outputTokens) +
      normalizeNonNegativeNumber(addition.outputTokens),
    totalTokens:
      normalizeNonNegativeNumber(base.totalTokens) +
      normalizeNonNegativeNumber(addition.totalTokens),
    lastModel: readString(model) || null,
    lastDescription:
      readString(description) || null,
    updatedAt: Timestamp.now(),
  };

  if (periodKey !== undefined) {
    next.periodKey = periodKey || "";
  }

  return next;
}

async function validateCreditWorkspaceAccess({
  uid,
  organisationId,
  workspaceId,
}) {
  const organisationRef = db
    .collection("Organisation")
    .doc(organisationId);

  const workspaceRef = organisationRef
    .collection("WorkSpace")
    .doc(workspaceId);

  const personRef = workspaceRef
    .collection("People")
    .doc(uid);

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
      "Bantico Organisation or WorkSpace was not found.",
    );
  }

  const organisation =
    organisationSnapshot.data() || {};
  const workspace =
    workspaceSnapshot.data() || {};
  const person = personSnapshot.exists
    ? personSnapshot.data() || {}
    : {};

  const personStatus =
    readString(person.status).toLowerCase();

  const isOwner =
    readString(organisation.ownerUid) === uid ||
    readString(workspace.ownerUid) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    person.active !== false &&
    !["disabled", "inactive"].includes(
      personStatus,
    );

  if (!isOwner && !isActiveWorkspacePerson) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace.",
    );
  }

  return workspaceRef;
}

async function resolveCreditWorkspace({
  uid,
  organisationId,
  workspaceId,
}) {
  const cleanOrganisationId =
    readString(organisationId);
  const cleanWorkspaceId =
    readString(workspaceId);

  if (cleanOrganisationId || cleanWorkspaceId) {
    if (!cleanOrganisationId || !cleanWorkspaceId) {
      throw new HttpsError(
        "invalid-argument",
        "organisationId and workspaceId must be provided together.",
      );
    }

    return validateCreditWorkspaceAccess({
      uid,
      organisationId: cleanOrganisationId,
      workspaceId: cleanWorkspaceId,
    });
  }

  const peopleSnapshot = await db
    .collectionGroup("People")
    .where("uid", "==", uid)
    .limit(20)
    .get();

  for (const personDocument of peopleSnapshot.docs) {
    const workspaceRef =
      personDocument.ref.parent.parent;
    const organisationRef =
      workspaceRef?.parent?.parent;

    if (
      !workspaceRef ||
      workspaceRef.parent?.id !== "WorkSpace" ||
      !organisationRef ||
      organisationRef.parent?.id !== "Organisation"
    ) {
      continue;
    }

    try {
      return await validateCreditWorkspaceAccess({
        uid,
        organisationId: organisationRef.id,
        workspaceId: workspaceRef.id,
      });
    } catch (error) {
      if (
        error instanceof HttpsError &&
        ["not-found", "permission-denied"].includes(
          error.code,
        )
      ) {
        continue;
      }

      throw error;
    }
  }

  const organisationsSnapshot = await db
    .collection("Organisation")
    .where("ownerUid", "==", uid)
    .limit(10)
    .get();

  for (const organisationDocument of
    organisationsSnapshot.docs) {
    const organisation =
      organisationDocument.data() || {};
    const currentWorkspaceId =
      readString(organisation.currentWorkspaceId);

    if (currentWorkspaceId) {
      try {
        return await validateCreditWorkspaceAccess({
          uid,
          organisationId: organisationDocument.id,
          workspaceId: currentWorkspaceId,
        });
      } catch (error) {
        if (
          !(
            error instanceof HttpsError &&
            error.code === "not-found"
          )
        ) {
          throw error;
        }
      }
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .limit(20)
        .get();

    for (const workspaceDocument of
      workspacesSnapshot.docs) {
      try {
        return await validateCreditWorkspaceAccess({
          uid,
          organisationId: organisationDocument.id,
          workspaceId: workspaceDocument.id,
        });
      } catch (error) {
        if (
          error instanceof HttpsError &&
          ["not-found", "permission-denied"].includes(
            error.code,
          )
        ) {
          continue;
        }

        throw error;
      }
    }
  }

  throw new HttpsError(
    "failed-precondition",
    "Bantico could not resolve a workspace for AI credit usage.",
  );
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

  return db.runTransaction(
    async (transaction) => {
      const snapshot = await transaction.get(
        workspaceRef,
      );

      if (!snapshot.exists) {
        throw new AiCreditsUnavailableError(
          "The Bantico workspace could not be found.",
          "workspace_not_found",
        );
      }

      const data = snapshot.data() || {};
      const billing =
        data.billing &&
        typeof data.billing === "object"
          ? data.billing
          : {};

      if (billing.accessAllowed === false) {
        throw new AiCreditsUnavailableError(
          "This workspace does not currently have billing access.",
          "billing_access_blocked",
        );
      }

      const limit = Number(
        billing.aiCreditsLimit,
      );

      if (!Number.isFinite(limit) || limit <= 0) {
        throw new AiCreditsUnavailableError(
          "AI credits are not configured for this workspace.",
          "ai_credits_not_configured",
        );
      }

      const used =
        normalizeNonNegativeNumber(
          billing.aiCreditsUsed,
        );
      const reserved =
        normalizeNonNegativeNumber(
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

      transaction.update(
        workspaceRef,
        {
          "billing.aiCreditsReserved":
            reserved + normalizedAmount,
          "billing.aiCreditsLastActivityAt":
            Timestamp.now(),
        },
      );

      return {
        workspaceRef,
        amount: normalizedAmount,
        feature,
        periodKey:
          readString(
            billing.aiCreditsPeriodKey,
          ),
      };
    },
  );
}

async function finalizeAiCredits({
  reservation,
  chargedAmount,
  usage,
  model,
  description,
}) {
  if (!reservation?.workspaceRef) {
    return;
  }

  const reservedAmount =
    normalizeNonNegativeNumber(
      reservation.amount,
    );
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

  await db.runTransaction(
    async (transaction) => {
      const snapshot = await transaction.get(
        reservation.workspaceRef,
      );

      if (!snapshot.exists) {
        return;
      }

      const data = snapshot.data() || {};
      const billing =
        data.billing &&
        typeof data.billing === "object"
          ? data.billing
          : {};

      const currentPeriodKey =
        readString(
          billing.aiCreditsPeriodKey,
        );
      const samePeriod =
        currentPeriodKey ===
        readString(reservation.periodKey);

      const update = {
        "billing.aiCreditsLastActivityAt":
          Timestamp.now(),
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
          typeof billing.aiCreditUsageByFeature ===
            "object"
            ? {
                ...billing.aiCreditUsageByFeature,
              }
            : {};

        update[
          "billing.aiCreditsReserved"
        ] = Math.max(
          0,
          currentReserved - reservedAmount,
        );

        if (normalizedChargedAmount > 0) {
          update[
            "billing.aiCreditsUsed"
          ] =
            currentUsed + normalizedChargedAmount;

          featureUsage[reservation.feature] =
            normalizeNonNegativeNumber(
              featureUsage[reservation.feature],
            ) + normalizedChargedAmount;

          update[
            "billing.aiCreditUsageByFeature"
          ] = featureUsage;
        }

        const periodUsage =
          billing.openAiUsagePeriod &&
          typeof billing.openAiUsagePeriod ===
            "object" &&
          readString(
            billing.openAiUsagePeriod.periodKey,
          ) === currentPeriodKey
            ? billing.openAiUsagePeriod
            : {};

        update[
          "billing.openAiUsagePeriod"
        ] = buildNextOpenAiUsage({
          current: periodUsage,
          addition: usageAddition,
          periodKey: currentPeriodKey,
          model,
          description,
        });
      }

      update[
        "billing.openAiUsageLifetime"
      ] = buildNextOpenAiUsage({
        current:
          billing.openAiUsageLifetime,
        addition: usageAddition,
        model,
        description,
      });

      transaction.update(
        reservation.workspaceRef,
        update,
      );
    },
  );
}

function normalizeRedditUsername(value) {
  const username = getOptionalString(
    value,
    "redditUsername",
    100,
  );

  if (!username) {
    return null;
  }

  const normalized = username
    .replace(/^u\//i, "")
    .trim();

  if (
    !normalized ||
    normalized === "[deleted]" ||
    normalized === "AutoModerator"
  ) {
    return null;
  }

  return normalized;
}

function normalizeSubreddit(value) {
  const subreddit = getOptionalString(
    value,
    "subreddit",
    120,
  );

  if (!subreddit) {
    return null;
  }

  return subreddit
    .replace(/^r\//i, "")
    .trim();
}

function normalizeTone(value) {
  const tone = getOptionalString(
    value,
    "tone",
    80,
  );

  if (!tone) {
    return "helpful_not_salesy";
  }

  const allowedTones = new Set([
    "helpful_not_salesy",
    "friendly",
    "concise",
    "curious",
    "professional",
    "direct",
  ]);

  if (!allowedTones.has(tone)) {
    throw new HttpsError(
      "invalid-argument",
      "tone is invalid.",
    );
  }

  return tone;
}

function buildStableHash(value) {
  return createHash("sha256")
    .update(JSON.stringify(value))
    .digest("hex");
}

function extractOpenAIOutputText(body) {
  if (typeof body?.output_text === "string") {
    return body.output_text;
  }

  return body?.output
    ?.flatMap((item) => item?.content || [])
    ?.find((item) => item?.type === "output_text")
    ?.text || null;
}

async function loadSignedInUserContext(uid) {
  const userSnapshot = await db
    .collection("users")
    .doc(uid)
    .get();

  if (!userSnapshot.exists) {
    return {};
  }

  const user = userSnapshot.data() || {};

  return {
    displayName:
      user.displayName ||
      user.name ||
      user.fullName ||
      null,
    companyName:
      user.companyName ||
      user.workspaceName ||
      user.businessName ||
      null,
    companyDescription:
      user.companyDescription ||
      user.businessDescription ||
      user.productDescription ||
      user.bio ||
      null,
    website:
      user.website ||
      user.companyWebsite ||
      null,
  };
}

function buildOpportunityPayload({
  data,
  signedInUserName,
  storedUserContext,
}) {
  const postTitle = getRequiredString(
    data.postTitle,
    "postTitle",
    MAX_POST_TITLE_LENGTH,
  );

  const postBody = getOptionalString(
    data.postBody,
    "postBody",
    MAX_POST_BODY_LENGTH,
  );

  const redditUsername =
    normalizeRedditUsername(data.redditUsername);

  const subreddit =
    normalizeSubreddit(data.subreddit);

  const opportunityId = getOptionalString(
    data.opportunityId,
    "opportunityId",
    500,
  );

  const trackedSearchId = getOptionalString(
    data.trackedSearchId,
    "trackedSearchId",
    500,
  );

  const senderContext = getOptionalString(
    data.senderContext,
    "senderContext",
    MAX_CONTEXT_LENGTH,
  );

  const additionalInstructions = getOptionalString(
    data.additionalInstructions ?? data.replyInstructions,
    "additionalInstructions",
    MAX_INSTRUCTIONS_LENGTH,
  );

  const companyName = getOptionalString(
    data.companyName,
    "companyName",
    300,
  ) || storedUserContext.companyName;

  const companyDescription = getOptionalString(
    data.companyDescription,
    "companyDescription",
    MAX_CONTEXT_LENGTH,
  ) || storedUserContext.companyDescription;

  const companyWebsite = getOptionalString(
    data.companyWebsite,
    "companyWebsite",
    1000,
  ) || storedUserContext.website;

  return {
    opportunityId,
    trackedSearchId,
    redditUsername,
    subreddit,
    postUrl: getOptionalString(
      data.postUrl,
      "postUrl",
      2000,
    ),
    postTitle,
    postBody,
    searchQuery: getOptionalString(
      data.searchQuery,
      "searchQuery",
      2000,
    ),
    whyMatch: getOptionalString(
      data.whyMatch,
      "whyMatch",
      MAX_CONTEXT_LENGTH,
    ),
    intent: getOptionalString(
      data.intent,
      "intent",
      100,
    ),
    matchScore: getOptionalNumber(
      data.matchScore,
      "matchScore",
      0,
      100,
    ),
    opportunitySummary: getOptionalString(
      data.opportunitySummary,
      "opportunitySummary",
      MAX_CONTEXT_LENGTH,
    ),
    whatTheyMayNeed: getOptionalString(
      data.whatTheyMayNeed,
      "whatTheyMayNeed",
      MAX_CONTEXT_LENGTH,
    ),
    suggestedApproach: getOptionalString(
      data.suggestedApproach,
      "suggestedApproach",
      MAX_CONTEXT_LENGTH,
    ),
    latestEvidence: getOptionalString(
      data.latestEvidence,
      "latestEvidence",
      MAX_CONTEXT_LENGTH,
    ),
    signedInUserName,
    senderContext,
    companyName,
    companyDescription,
    companyWebsite,
    tone: normalizeTone(data.tone),
    productProfile: BANTICO_PRODUCT_PROFILE,
    mentionProduct:
      data.mentionProduct === false
        ? false
        : true,
    additionalInstructions,
  };
}

async function generateReplyWithOpenAI({
  openAiApiKey,
  opportunity,
  revisionInstruction = null,
}) {
  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${openAiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: MODEL,
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You create one concise public Reddit comment for a Bantico user responding to a discovered opportunity.",
                  "Return exactly one finished comment that can be reviewed and pasted into Reddit.",
                  "This is not an analysis, summary, comparison article, or explanation of what the user should write.",

                  "The supplied productProfile is the only source of truth about the product being recommended.",
                  "When mentionProduct is true, recommend productProfile.name clearly and early when it addresses the visible need.",
                  "For a direct product-fit opportunity, begin with a direct recommendation such as 'Use [product name]' or '[product name] is built for this.'",
                  "Do not say 'I am building', 'I'm building', 'I created', 'we are building', 'you may want to consider', or give founder backstory.",
                  "Do not recommend, compare, or list competing products when productProfile fits the need.",
                  "Do not turn the reply into generic advice that could have been written without productProfile.",

                  "Explain the recommendation using only productProfile.description, productProfile.capabilities, productProfile.limitations, and productProfile.website.",
                  "Never invent integrations, billing features, pricing, customers, results, guarantees, or capabilities.",
                  "Mention an important limitation only when it prevents a misleading impression.",

                  "Do not repeat, summarize, quote, mirror, or closely paraphrase the Reddit post, title, or question.",
                  "Do not open with 'It sounds like', 'Based on your post', 'You mentioned', 'You're looking for', or any recap of what the author already wrote.",
                  "Go straight to the recommendation, state the relevant benefit, and optionally ask one useful qualifying question.",
                  "Keep the Reddit author's business, product, workflow, or problem as the reason for the recommendation.",

                  "Never mention tracking, scraping, lead generation, scoring, AI analysis, Opportunity Feed, or how the post was discovered.",
                  "Avoid fake familiarity, flattery, exaggerated claims, buzzwords, emojis, hashtags, headings, and a hard sales pitch.",
                  "Prefer two to four concise sentences and 40 to 110 words. Never exceed 1,400 characters.",
                  "If mentionProduct is false, do not mention the sender's product or company.",
                  "Output only the final Reddit comment inside the required JSON response.",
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
                  ...opportunity,
                  revisionInstruction,
                }),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name: "reddit_opportunity_reply",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                reply: {
                  type: "string",
                  minLength: 1,
                  maxLength: MAX_REPLY_LENGTH,
                },
                approach: {
                  type: "string",
                },
                whyItFits: {
                  type: "string",
                },
                mentionsProduct: {
                  type: "boolean",
                },
                followUpQuestion: {
                  anyOf: [
                    { type: "string" },
                    { type: "null" },
                  ],
                },
                confidence: {
                  type: "integer",
                  minimum: 0,
                  maximum: 100,
                },
              },
              required: [
                "reply",
                "approach",
                "whyItFits",
                "mentionsProduct",
                "followUpQuestion",
                "confidence",
              ],
            },
          },
        },
      }),
    },
  );

  const rawBody = await response.text();

  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  const openAiUsage = getOpenAiUsage(body);

  if (!response.ok) {
    const error = new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  const outputText =
    extractOpenAIOutputText(body);

  if (!outputText) {
    const error = new Error(
      "OpenAI did not return a Reddit reply.",
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  let result;

  try {
    result = JSON.parse(outputText);
  } catch (error) {
    error.openAiUsage = openAiUsage;
    throw error;
  }

  if (
    typeof result.reply !== "string" ||
    !result.reply.trim()
  ) {
    const error = new Error(
      "OpenAI returned an empty Reddit reply.",
    );
    error.openAiUsage = openAiUsage;
    throw error;
  }

  return {
    result: {
      ...result,
      reply: result.reply.trim(),
    },
    usage: openAiUsage,
  };
}

const generateRedditOpportunityReply = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "1GiB",
    maxInstances: 20,
    secrets: [OPENAI_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to generate a reply.",
      );
    }

    const uid = request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const forceRefresh =
      getOptionalBoolean(data.forceRefresh);

    const organisationId =
      getOptionalString(
        data.organisationId || data.organizationId,
        "organisationId",
        300,
      );

    const workspaceId =
      getOptionalString(
        data.workspaceId || data.workSpaceId,
        "workspaceId",
        300,
      );

    const storedUserContext =
      await loadSignedInUserContext(uid);

    const signedInUserName =
      getOptionalString(
        data.signedInUserName,
        "signedInUserName",
        160,
      ) ||
      storedUserContext.displayName ||
      request.auth.token.name ||
      request.auth.token.email ||
      "You";

    const opportunity =
      buildOpportunityPayload({
        data,
        signedInUserName,
        storedUserContext,
      });

    const sourceFingerprint = buildStableHash({
      promptVersion: PROMPT_VERSION,
      productProfile: opportunity.productProfile,
      postTitle: opportunity.postTitle,
      postBody: opportunity.postBody,
      redditUsername: opportunity.redditUsername,
      subreddit: opportunity.subreddit,
      searchQuery: opportunity.searchQuery,
      whyMatch: opportunity.whyMatch,
      intent: opportunity.intent,
      matchScore: opportunity.matchScore,
      opportunitySummary:
        opportunity.opportunitySummary,
      whatTheyMayNeed:
        opportunity.whatTheyMayNeed,
      suggestedApproach:
        opportunity.suggestedApproach,
      latestEvidence:
        opportunity.latestEvidence,
      senderContext:
        opportunity.senderContext,
      companyName:
        opportunity.companyName,
      companyDescription:
        opportunity.companyDescription,
      companyWebsite:
        opportunity.companyWebsite,
      tone: opportunity.tone,
      mentionProduct:
        opportunity.mentionProduct,
      additionalInstructions:
        opportunity.additionalInstructions,
    });

    const stableOpportunityKey =
      opportunity.opportunityId ||
      opportunity.postUrl ||
      `${opportunity.redditUsername || "unknown"}:${opportunity.postTitle}`;

    const draftId = buildStableHash({
      trackedSearchId:
        opportunity.trackedSearchId,
      stableOpportunityKey,
    }).slice(0, 40);

    const draftRef = db
      .collection("users")
      .doc(uid)
      .collection("opportunityReplyDrafts")
      .doc(draftId);

    const existingDraftSnapshot =
      await draftRef.get();

    if (
      !forceRefresh &&
      existingDraftSnapshot.exists
    ) {
      const existingDraft =
        existingDraftSnapshot.data() || {};

      if (
        existingDraft.promptVersion ===
          PROMPT_VERSION &&
        existingDraft.sourceFingerprint ===
          sourceFingerprint &&
        existingDraft.result?.reply
      ) {
        return {
          success: true,
          cached: true,
          draftId,
          result: existingDraft.result,
        };
      }
    }

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    let creditReservation = null;
    let openAiUsage = createUsageAccumulator();

    try {
      const workspaceRef =
        await resolveCreditWorkspace({
          uid,
          organisationId,
          workspaceId,
        });

      creditReservation =
        await reserveAiCredits({
          workspaceRef,
          amount: AI_CREDITS_PER_DRAFT,
          feature: AI_CREDIT_FEATURE,
        });

      const firstOpenAiResult =
        await generateReplyWithOpenAI({
          openAiApiKey,
          opportunity,
        });

      let result = firstOpenAiResult.result;
      openAiUsage = addOpenAiUsage(
        openAiUsage,
        firstOpenAiResult.usage,
      );

      const repeatedPost =
        replyRestatesPost({
          reply: result.reply,
          postTitle: opportunity.postTitle,
          postBody: opportunity.postBody,
        });

      const missingRequiredProduct =
        !replyMentionsRequiredProduct({
          reply: result.reply,
          opportunity,
        });

      if (repeatedPost || missingRequiredProduct) {
        try {
          const revisionOpenAiResult =
            await generateReplyWithOpenAI({
              openAiApiKey,
              opportunity,
              revisionInstruction: [
                "Rewrite the comment from scratch.",
                repeatedPost
                  ? "The previous draft repeated or paraphrased the Reddit author's post. Do not restate their question."
                  : "Do not repeat the Reddit post.",
                missingRequiredProduct
                  ? `Recommend ${opportunity.productProfile.name} by name in the first sentence and explain the relevant supported benefit.`
                  : `Keep ${opportunity.productProfile.name} as the direct recommendation.`,
                "Do not recommend competing products.",
                "Do not say 'I am building' or provide founder backstory.",
                `Previous draft to avoid: ${result.reply}`,
              ].join(" "),
            });

          result = revisionOpenAiResult.result;
          openAiUsage = addOpenAiUsage(
            openAiUsage,
            revisionOpenAiResult.usage,
          );
        } catch (error) {
          error.openAiUsage = addOpenAiUsage(
            openAiUsage,
            error?.openAiUsage,
          );
          throw error;
        }
      }

      if (
        replyRestatesPost({
          reply: result.reply,
          postTitle: opportunity.postTitle,
          postBody: opportunity.postBody,
        }) ||
        !replyMentionsRequiredProduct({
          reply: result.reply,
          opportunity,
        })
      ) {
        throw new Error(
          "OpenAI did not return a compliant product-first Reddit reply.",
        );
      }

      await draftRef.set(
        {
          draftId,
          provider: "openai",
          model: MODEL,
          promptVersion: PROMPT_VERSION,
          productProfile:
            opportunity.productProfile,
          platform: "reddit",
          status: "draft",
          sourceFingerprint,
          trackedSearchId:
            opportunity.trackedSearchId,
          opportunityId:
            opportunity.opportunityId,
          redditUsername:
            opportunity.redditUsername,
          subreddit:
            opportunity.subreddit,
          postUrl:
            opportunity.postUrl,
          postTitle:
            opportunity.postTitle,
          searchQuery:
            opportunity.searchQuery,
          result,
          openAiUsage,
          aiCreditFeature:
            AI_CREDIT_FEATURE,
          aiCreditsCharged:
            AI_CREDITS_PER_DRAFT,
          generatedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      await finalizeAiCredits({
        reservation: creditReservation,
        chargedAmount:
          AI_CREDITS_PER_DRAFT,
        usage: openAiUsage,
        model: MODEL,
        description:
          "Reddit opportunity public reply draft",
      });
      creditReservation = null;

      logger.info(
        "Reddit opportunity reply generated",
        {
          uid,
          draftId,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          mentionsProduct:
            result.mentionsProduct,
          confidence:
            result.confidence,
          aiCreditsCharged:
            AI_CREDITS_PER_DRAFT,
          openAiUsage,
        },
      );

      return {
        success: true,
        cached: false,
        draftId,
        aiCreditsCharged:
          AI_CREDITS_PER_DRAFT,
        result,
      };
    } catch (error) {
      if (
        error?.openAiUsage &&
        typeof error.openAiUsage === "object"
      ) {
        openAiUsage = error.openAiUsage;
      }

      if (creditReservation) {
        try {
          await finalizeAiCredits({
            reservation: creditReservation,
            chargedAmount: 0,
            usage: openAiUsage,
            model: MODEL,
            description:
              "Reddit opportunity public reply draft failed",
          });
        } catch (releaseError) {
          logger.error(
            "Could not release reserved AI credits after Reddit reply generation failure",
            {
              uid,
              draftId,
              error:
                getErrorMessage(releaseError),
            },
          );
        }

        creditReservation = null;
      }

      if (error instanceof AiCreditsUnavailableError) {
        throw new HttpsError(
          "resource-exhausted",
          error.message,
          {
            reason: error.reason,
          },
        );
      }

      logger.error(
        "Reddit opportunity reply generation failed",
        {
          uid,
          draftId,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          error: getErrorMessage(error),
          openAiUsage,
        },
      );

      await draftRef.set(
        {
          draftId,
          status: "failed",
          sourceFingerprint,
          opportunityId:
            opportunity.opportunityId,
          trackedSearchId:
            opportunity.trackedSearchId,
          redditUsername:
            opportunity.redditUsername,
          openAiUsage,
          aiCreditFeature:
            AI_CREDIT_FEATURE,
          aiCreditsCharged: 0,
          error: {
            message: getErrorMessage(error),
            failedAt:
              FieldValue.serverTimestamp(),
          },
          updatedAt:
            FieldValue.serverTimestamp(),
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
        "Could not generate a Reddit reply for this opportunity.",
        {
          originalError:
            getErrorMessage(error),
        },
      );
    }
  },
);

module.exports = {
  generateRedditOpportunityReply,
};
