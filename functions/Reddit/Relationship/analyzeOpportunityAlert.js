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

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const MAX_EVIDENCE_ITEMS = 30;
const MAX_EVIDENCE_TEXT_LENGTH = 8000;
const MAX_TOTAL_EVIDENCE_CHARACTERS = 90000;

const OPENAI_MODEL = "gpt-5-mini";
const AI_CREDIT_FEATURE = "opportunity_analysis";
const AI_CREDITS_PER_ANALYSIS = 1;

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

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function readStringArray(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return Array.from(
    new Set(
      value
        .map((item) => readString(item))
        .filter(Boolean),
    ),
  );
}

function normalizeRedditUsername(value) {
  const username = getRequiredString(
    value,
    "redditUsername",
    100,
  )
    .replace(/^u\//i, "")
    .trim();

  if (
    !username ||
    username === "[deleted]" ||
    username === "AutoModerator"
  ) {
    throw new HttpsError(
      "invalid-argument",
      "redditUsername is invalid.",
    );
  }

  return username;
}

function normalizeTimestamp(value) {
  if (!value) {
    return null;
  }

  if (
    typeof value?.toDate === "function"
  ) {
    return value.toDate().toISOString();
  }

  if (
    typeof value === "string" ||
    typeof value === "number"
  ) {
    const date = new Date(value);

    if (!Number.isNaN(date.getTime())) {
      return date.toISOString();
    }
  }

  if (
    typeof value === "object" &&
    Number.isFinite(Number(value.seconds))
  ) {
    return new Date(
      Number(value.seconds) * 1000,
    ).toISOString();
  }

  return null;
}

function normalizeUrl(value) {
  const raw = readString(value);

  if (!raw) {
    return null;
  }

  if (raw.startsWith("/")) {
    return `https://www.reddit.com${raw}`;
  }

  return raw;
}

function getResultUsername(data) {
  return (
    readString(data.redditUsername) ||
    readString(data.author) ||
    readString(data.username) ||
    readString(data.personUsername)
  ).replace(/^u\//i, "");
}

function getPersonKey(redditUsername) {
  return `reddit:${redditUsername.toLowerCase()}`;
}

function getResultText(data) {
  return (
    readString(data.text) ||
    readString(data.selftext) ||
    readString(data.body) ||
    readString(data.content) ||
    readString(data.commentBody) ||
    readString(data.title)
  );
}

function normalizeEvidence(
  document,
  index,
) {
  const data = document.data();
  const title =
    readString(data.title) ||
    readString(data.postTitle) ||
    readString(data.latestEvidenceTitle);

  const text = getResultText(data)
    .slice(0, MAX_EVIDENCE_TEXT_LENGTH);

  if (!title && !text) {
    return null;
  }

  const subreddit = (
    readString(data.subreddit) ||
    readString(data.community)
  ).replace(/^r\//i, "");

  return {
    id: document.id || `evidence_${index}`,
    type:
      readString(data.type) ||
      readString(data.contentType) ||
      (data.isComment === true
        ? "comment"
        : "post"),
    title,
    text,
    subreddit,
    url: normalizeUrl(
      data.url ||
      data.permalink ||
      data.redditUrl,
    ),
    createdAt:
      normalizeTimestamp(
        data.createdAt ||
        data.createdUtc ||
        data.created_utc ||
        data.savedAt ||
        data.fetchedAt ||
        data.updatedAt,
      ),
    score:
      Number(data.postScore) ||
      Number(data.score) ||
      Number(data.upvotes) ||
      0,
    comments:
      Number(data.numComments) ||
      Number(data.commentsCount) ||
      0,
    existingWhyTheyMatch:
      readString(data.whyTheyMatch) ||
      readString(data.relevanceReason) ||
      readString(data.matchReason),
    existingIntent:
      readString(data.intent) ||
      readString(data.intentLabel) ||
      readString(data.intentType),
    existingMatchScore:
      Number(data.matchScore) ||
      Number(data.relevanceScore) ||
      Number(data.fitScore) ||
      null,
  };
}

function limitEvidenceSize(items) {
  const limited = [];
  let totalCharacters = 0;

  for (const item of items) {
    const nextSize =
      totalCharacters +
      item.title.length +
      item.text.length;

    if (
      nextSize >
      MAX_TOTAL_EVIDENCE_CHARACTERS
    ) {
      break;
    }

    limited.push(item);
    totalCharacters = nextSize;

    if (
      limited.length >=
      MAX_EVIDENCE_ITEMS
    ) {
      break;
    }
  }

  return limited;
}

async function resolveTrackedSearch({
  uid,
  trackedSearchId,
}) {
  const trackedSearchesRef = db
    .collection("users")
    .doc(uid)
    .collection("trackedSearches");

  const directSnapshot =
    await trackedSearchesRef
      .doc(trackedSearchId)
      .get();

  if (directSnapshot.exists) {
    return directSnapshot;
  }

  const matchingSnapshot =
    await trackedSearchesRef
      .where(
        "searchId",
        "==",
        trackedSearchId,
      )
      .limit(1)
      .get();

  if (!matchingSnapshot.empty) {
    return matchingSnapshot.docs[0];
  }

  throw new HttpsError(
    "not-found",
    "The tracked search could not be found.",
  );
}

async function resolvePrimaryResult({
  trackedSearchRef,
  resultId,
  redditUsername,
}) {
  const resultsRef =
    trackedSearchRef.collection("results");

  if (resultId) {
    const directSnapshot =
      await resultsRef
        .doc(resultId)
        .get();

    if (directSnapshot.exists) {
      return directSnapshot;
    }
  }

  const usernameCandidates = [
    redditUsername,
    `u/${redditUsername}`,
  ];

  const lookupFields = [
    "redditUsername",
    "author",
    "username",
  ];

  for (const field of lookupFields) {
    for (
      const username of
      usernameCandidates
    ) {
      const snapshot =
        await resultsRef
          .where(field, "==", username)
          .limit(1)
          .get();

      if (!snapshot.empty) {
        return snapshot.docs[0];
      }
    }
  }

  const personKeySnapshot =
    await resultsRef
      .where(
        "personKey",
        "==",
        getPersonKey(redditUsername),
      )
      .limit(1)
      .get();

  if (!personKeySnapshot.empty) {
    return personKeySnapshot.docs[0];
  }

  throw new HttpsError(
    "not-found",
    `No tracked opportunity was found for u/${redditUsername}.`,
  );
}

async function loadOpportunityEvidence({
  uid,
  trackedSearchId,
  resultId,
  redditUsername,
}) {
  const trackedSearchSnapshot =
    await resolveTrackedSearch({
      uid,
      trackedSearchId,
    });

  const trackedSearch =
    trackedSearchSnapshot.data() || {};

  const primaryResultSnapshot =
    await resolvePrimaryResult({
      trackedSearchRef:
        trackedSearchSnapshot.ref,
      resultId,
      redditUsername,
    });

  const primaryResult =
    primaryResultSnapshot.data() || {};

  const resolvedUsername =
    getResultUsername(primaryResult) ||
    redditUsername;

  const resultsRef =
    trackedSearchSnapshot.ref
      .collection("results");

  const evidenceDocuments = new Map();

  evidenceDocuments.set(
    primaryResultSnapshot.id,
    primaryResultSnapshot,
  );

  const lookups = await Promise.allSettled([
    resultsRef
      .where(
        "personKey",
        "==",
        getPersonKey(resolvedUsername),
      )
      .limit(MAX_EVIDENCE_ITEMS)
      .get(),
    resultsRef
      .where(
        "redditUsername",
        "==",
        resolvedUsername,
      )
      .limit(MAX_EVIDENCE_ITEMS)
      .get(),
    resultsRef
      .where(
        "author",
        "==",
        resolvedUsername,
      )
      .limit(MAX_EVIDENCE_ITEMS)
      .get(),
  ]);

  for (const lookup of lookups) {
    if (
      lookup.status !== "fulfilled"
    ) {
      continue;
    }

    for (
      const document of
      lookup.value.docs
    ) {
      evidenceDocuments.set(
        document.id,
        document,
      );
    }
  }

  const evidence = limitEvidenceSize(
    Array.from(
      evidenceDocuments.values(),
    )
      .map(normalizeEvidence)
      .filter(Boolean)
      .sort((first, second) => {
        const firstTime = first.createdAt
          ? Date.parse(first.createdAt)
          : 0;

        const secondTime = second.createdAt
          ? Date.parse(second.createdAt)
          : 0;

        return secondTime - firstTime;
      }),
  );

  const profile =
    primaryResult.authorProfile &&
    typeof primaryResult.authorProfile ===
      "object"
      ? primaryResult.authorProfile
      : {};

  return {
    trackedSearchRef:
      trackedSearchSnapshot.ref,
    trackedSearchId:
      trackedSearchSnapshot.id,
    trackedSearch: {
      title:
        readString(trackedSearch.title) ||
        readString(trackedSearch.name) ||
        readString(trackedSearch.label),
      query:
        readString(trackedSearch.query) ||
        readString(trackedSearch.searchQuery) ||
        readString(trackedSearch.prompt) ||
        readString(trackedSearch.description),
      criteria:
        readString(trackedSearch.criteria) ||
        readString(trackedSearch.instructions),
    },
    primaryResultRef:
      primaryResultSnapshot.ref,
    primaryResultId:
      primaryResultSnapshot.id,
    primaryResult,
    redditUsername:
      resolvedUsername,
    profile: {
      displayName:
        readString(
          primaryResult.authorDisplayName,
        ) ||
        readString(profile.displayName) ||
        readString(profile.title) ||
        resolvedUsername,
      bio:
        readString(
          primaryResult.publicDescription,
        ) ||
        readString(
          profile.publicDescription,
        ) ||
        readString(profile.bio),
      profileUrl:
        normalizeUrl(
          primaryResult.authorProfileUrl ||
          profile.profileUrl,
        ) ||
        `https://www.reddit.com/user/${encodeURIComponent(
          resolvedUsername,
        )}`,
      avatarUrl:
        readString(
          primaryResult.authorAvatarUrl,
        ) ||
        readString(profile.avatarUrl) ||
        readString(profile.snoovatarImg),
    },
    evidence,
  };
}

async function analyzeOpportunityWithOpenAI({
  openAiApiKey,
  trackedSearch,
  redditUsername,
  profile,
  evidence,
}) {
  const response = await fetch(
    OPENAI_API_URL,
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${openAiApiKey}`,
        "Content-Type":
          "application/json",
      },
      body: JSON.stringify({
        model: OPENAI_MODEL,
        store: false,
        input: [
          {
            role: "system",
            content: [
              {
                type: "input_text",
                text: [
                  "You analyze public Reddit activity for Bantico's Opportunity Feed.",
                  "This is not a relationship or DM analysis.",
                  "The goal is to explain who the person appears to be, why their public activity matches the tracked search, what need or problem is visible, and what useful business opportunity may exist.",
                  "Use only the supplied tracked-search context, public profile information, and public evidence.",
                  "Do not invent identity, employer, company, budget, purchase intent, authority, location, or private facts.",
                  "Do not repeat the same sentence across fields.",
                  "Each field must serve a distinct purpose:",
                  "opportunitySummary gives a concise overall explanation;",
                  "whoTheyAre describes the person cautiously from public evidence;",
                  "whyTheyMatch ties evidence directly to the tracked-search goal;",
                  "likelyNeed explains the visible problem or goal;",
                  "possibleValue explains what kind of useful opportunity this may represent for the Bantico user;",
                  "suggestedApproach recommends a respectful next action;",
                  "suggestedFirstMessage is optional and must not sound spammy.",
                  "Intent must reflect the public evidence only.",
                  "High intent requires a direct request, active evaluation, explicit recommendation request, vendor search, or clear desire to act.",
                  "Problem aware means the person clearly describes a relevant problem but is not yet actively seeking a solution.",
                  "Relevant means the activity is related but does not establish a need.",
                  "Unknown means the evidence is too weak.",
                  "Match score measures fit with the tracked search, not certainty about identity.",
                  "Return short, useful prose suitable for a premium CRM interface.",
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
                  trackedSearch,
                  redditUsername,
                  profile,
                  publicEvidence:
                    evidence,
                }),
              },
            ],
          },
        ],
        text: {
          format: {
            type: "json_schema",
            name:
              "opportunity_alert_analysis",
            strict: true,
            schema: {
              type: "object",
              additionalProperties: false,
              properties: {
                opportunitySummary: {
                  type: "string",
                },
                whoTheyAre: {
                  type: "string",
                },
                personType: {
                  type: "string",
                },
                whyTheyMatch: {
                  type: "string",
                },
                likelyNeed: {
                  type: "string",
                },
                possibleValue: {
                  type: "string",
                },
                intent: {
                  type: "string",
                  enum: [
                    "High intent",
                    "Problem aware",
                    "Relevant",
                    "Unknown",
                  ],
                },
                matchScore: {
                  type: "integer",
                  minimum: 0,
                  maximum: 100,
                },
                signals: {
                  type: "array",
                  maxItems: 6,
                  items: {
                    type: "string",
                  },
                },
                suggestedApproach: {
                  type: "string",
                },
                suggestedFirstMessage: {
                  anyOf: [
                    {
                      type: "string",
                    },
                    {
                      type: "null",
                    },
                  ],
                },
                risksOrUnknowns: {
                  type: "array",
                  maxItems: 5,
                  items: {
                    type: "string",
                  },
                },
                confidence: {
                  type: "integer",
                  minimum: 0,
                  maximum: 100,
                },
                evidence: {
                  type: "array",
                  maxItems: 10,
                  items: {
                    type: "object",
                    additionalProperties: false,
                    properties: {
                      claim: {
                        type: "string",
                      },
                      evidenceId: {
                        type: "string",
                      },
                      sourceText: {
                        type: "string",
                      },
                    },
                    required: [
                      "claim",
                      "evidenceId",
                      "sourceText",
                    ],
                  },
                },
              },
              required: [
                "opportunitySummary",
                "whoTheyAre",
                "personType",
                "whyTheyMatch",
                "likelyNeed",
                "possibleValue",
                "intent",
                "matchScore",
                "signals",
                "suggestedApproach",
                "suggestedFirstMessage",
                "risksOrUnknowns",
                "confidence",
                "evidence",
              ],
            },
          },
        },
      }),
    },
  );

  const rawBody =
    await response.text();

  let body = null;

  try {
    body = rawBody
      ? JSON.parse(rawBody)
      : null;
  } catch {
    body = null;
  }

  if (!response.ok) {
    throw new Error(
      `OpenAI API returned HTTP ${response.status}: ${rawBody}`,
    );
  }

  const usage = getOpenAiUsage(body);

  const outputText =
    typeof body?.output_text === "string"
      ? body.output_text
      : body?.output
          ?.flatMap(
            (item) =>
              item?.content || [],
          )
          ?.find(
            (item) =>
              item?.type ===
              "output_text",
          )
          ?.text;

  if (!outputText) {
    const error = new Error(
      "OpenAI did not return an opportunity analysis.",
    );
    error.openAiUsage = usage;
    throw error;
  }

  try {
    return {
      analysis: JSON.parse(outputText),
      usage,
    };
  } catch (error) {
    error.openAiUsage = usage;
    throw error;
  }
}

async function syncOpportunityAnalysisToRelationship({
  uid,
  relationshipId,
  trackedSearchId,
  resultId,
  analysis,
  latestEvidence,
}) {
  if (!relationshipId) {
    return;
  }

  const relationshipRef = db
    .collection("users")
    .doc(uid)
    .collection("relationships")
    .doc(relationshipId);

  const relationshipSnapshot =
    await relationshipRef.get();

  if (!relationshipSnapshot.exists) {
    return;
  }

  const relationship =
    relationshipSnapshot.data() || {};
  const currentWhoTheyAre =
    readString(relationship.whoTheyAre);
  const currentNextStep =
    readString(relationship.nextStep) ||
    readString(relationship.nextAction);

  await relationshipRef.set(
    {
      trackedSearchId,
      opportunityFeedId: trackedSearchId,
      opportunityResultId: resultId,
      resultId,
      opportunitySummary:
        analysis.opportunitySummary,
      whyTheyMatch:
        analysis.whyTheyMatch,
      likelyNeed:
        analysis.likelyNeed,
      possibleValue:
        analysis.possibleValue,
      intent:
        analysis.intent,
      intentLabel:
        analysis.intent,
      matchScore:
        analysis.matchScore,
      signals:
        analysis.signals,
      suggestedApproach:
        analysis.suggestedApproach,
      suggestedFirstMessage:
        analysis.suggestedFirstMessage,
      risksOrUnknowns:
        analysis.risksOrUnknowns,
      analysisConfidence:
        analysis.confidence,
      latestEvidenceTitle:
        latestEvidence?.title || "",
      latestEvidenceText:
        latestEvidence?.text || "",
      latestEvidenceUrl:
        latestEvidence?.url || "",
      ...(!currentWhoTheyAre ||
      currentWhoTheyAre === "Not identified yet"
        ? { whoTheyAre: analysis.whoTheyAre }
        : {}),
      ...(!currentNextStep ||
      currentNextStep === "Review relationship" ||
      currentNextStep === "Review this opportunity"
        ? {
            nextStep: analysis.suggestedApproach,
            nextAction: analysis.suggestedApproach,
          }
        : {}),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

const analyzeOpportunityAlert = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 180,
    memory: "1GiB",
    maxInstances: 10,
    secrets: [OPENAI_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in to analyze an opportunity.",
      );
    }

    const uid = request.auth.uid;

    const data =
      request.data &&
      typeof request.data === "object"
        ? request.data
        : {};

    const trackedSearchId =
      getRequiredString(
        data.trackedSearchId,
        "trackedSearchId",
        300,
      );

    const resultId =
      getOptionalString(
        data.resultId,
        "resultId",
        300,
      );

    const relationshipId =
      getOptionalString(
        data.relationshipId,
        "relationshipId",
        500,
      );

    const organisationId =
      getOptionalString(
        data.organisationId ||
          data.organizationId,
        "organisationId",
        500,
      );

    const workspaceId =
      getOptionalString(
        data.workspaceId ||
          data.workSpaceId,
        "workspaceId",
        500,
      );

    const redditUsername =
      normalizeRedditUsername(
        data.redditUsername,
      );

    const forceRefresh =
      data.forceRefresh === true;

    const openAiApiKey =
      OPENAI_API_KEY.value();

    if (!openAiApiKey) {
      throw new HttpsError(
        "failed-precondition",
        "The OPENAI_API_KEY Firebase secret is missing.",
      );
    }

    const {
      trackedSearchId:
        resolvedTrackedSearchId,
      trackedSearch,
      primaryResultRef,
      primaryResultId,
      primaryResult,
      redditUsername:
        resolvedRedditUsername,
      profile,
      evidence,
    } = await loadOpportunityEvidence({
      uid,
      trackedSearchId,
      resultId,
      redditUsername,
    });

    if (evidence.length === 0) {
      throw new HttpsError(
        "failed-precondition",
        "No public Reddit evidence was found for this opportunity.",
      );
    }

    const existingAnalysis =
      primaryResult.aiOpportunityAnalysis;

    if (
      !forceRefresh &&
      existingAnalysis &&
      existingAnalysis.evidenceCount ===
        evidence.length &&
      existingAnalysis.analysis
    ) {
      await syncOpportunityAnalysisToRelationship({
        uid,
        relationshipId,
        trackedSearchId:
          resolvedTrackedSearchId,
        resultId:
          primaryResultId,
        analysis:
          existingAnalysis.analysis,
        latestEvidence:
          evidence[0] || null,
      });

      return {
        success: true,
        cached: true,
        trackedSearchId:
          resolvedTrackedSearchId,
        resultId:
          primaryResultId,
        redditUsername:
          resolvedRedditUsername,
        evidenceCount:
          evidence.length,
        analysis:
          existingAnalysis.analysis,
      };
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
          amount: AI_CREDITS_PER_ANALYSIS,
          feature: AI_CREDIT_FEATURE,
        });

      const openAiResult =
        await analyzeOpportunityWithOpenAI({
          openAiApiKey,
          trackedSearch,
          redditUsername:
            resolvedRedditUsername,
          profile,
          evidence,
        });

      const analysis =
        openAiResult.analysis;
      openAiUsage =
        openAiResult.usage ||
        createUsageAccumulator();

      const latestEvidence =
        evidence[0] || null;

      const analysisPayload = {
        provider: "openai",
        model: OPENAI_MODEL,
        platform: "reddit",
        trackedSearchId:
          resolvedTrackedSearchId,
        resultId:
          primaryResultId,
        redditUsername:
          resolvedRedditUsername,
        evidenceCount:
          evidence.length,
        analysis,
        openAiUsage,
        aiCreditFeature:
          AI_CREDIT_FEATURE,
        aiCreditsCharged:
          AI_CREDITS_PER_ANALYSIS,
        analyzedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      };

      await primaryResultRef.set(
        {
          opportunitySummary:
            analysis.opportunitySummary,
          whoTheyAre:
            analysis.whoTheyAre,
          personType:
            analysis.personType,
          whyTheyMatch:
            analysis.whyTheyMatch,
          likelyNeed:
            analysis.likelyNeed,
          possibleValue:
            analysis.possibleValue,
          intent:
            analysis.intent,
          intentLabel:
            analysis.intent,
          matchScore:
            analysis.matchScore,
          signals:
            analysis.signals,
          suggestedApproach:
            analysis.suggestedApproach,
          suggestedFirstMessage:
            analysis.suggestedFirstMessage,
          risksOrUnknowns:
            analysis.risksOrUnknowns,
          analysisConfidence:
            analysis.confidence,
          latestEvidenceTitle:
            latestEvidence?.title || "",
          latestEvidenceText:
            latestEvidence?.text || "",
          latestEvidenceUrl:
            latestEvidence?.url || "",
          aiOpportunityAnalysis:
            analysisPayload,
          aiOpportunityAnalysisError:
            FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      await syncOpportunityAnalysisToRelationship({
        uid,
        relationshipId,
        trackedSearchId:
          resolvedTrackedSearchId,
        resultId:
          primaryResultId,
        analysis,
        latestEvidence,
      });

      await finalizeAiCredits({
        reservation: creditReservation,
        chargedAmount:
          AI_CREDITS_PER_ANALYSIS,
        usage: openAiUsage,
        model: OPENAI_MODEL,
        description:
          "Opportunity alert analysis",
      });
      creditReservation = null;

      logger.info(
        "Opportunity alert analysis completed",
        {
          uid,
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            primaryResultId,
          redditUsername:
            resolvedRedditUsername,
          evidenceCount:
            evidence.length,
          intent:
            analysis.intent,
          matchScore:
            analysis.matchScore,
          confidence:
            analysis.confidence,
          aiCreditsCharged:
            AI_CREDITS_PER_ANALYSIS,
          openAiUsage,
        },
      );

      return {
        success: true,
        cached: false,
        trackedSearchId:
          resolvedTrackedSearchId,
        resultId:
          primaryResultId,
        redditUsername:
          resolvedRedditUsername,
        evidenceCount:
          evidence.length,
        aiCreditsCharged:
          AI_CREDITS_PER_ANALYSIS,
        analysis,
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
            model: OPENAI_MODEL,
            description:
              "Opportunity alert analysis failed",
          });
        } catch (releaseError) {
          logger.error(
            "Could not release reserved AI credits after opportunity analysis failure",
            {
              uid,
              trackedSearchId:
                resolvedTrackedSearchId,
              resultId:
                primaryResultId,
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

      if (error instanceof HttpsError) {
        throw error;
      }

      logger.error(
        "Opportunity alert analysis failed",
        {
          uid,
          trackedSearchId:
            resolvedTrackedSearchId,
          resultId:
            primaryResultId,
          redditUsername:
            resolvedRedditUsername,
          evidenceCount:
            evidence.length,
          openAiUsage,
          error:
            getErrorMessage(error),
        },
      );

      await primaryResultRef.set(
        {
          aiOpportunityAnalysisError: {
            message:
              getErrorMessage(error),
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

      throw new HttpsError(
        "internal",
        "Could not analyze this opportunity.",
        {
          originalError:
            getErrorMessage(error),
        },
      );
    }
  },
);

module.exports = {
  analyzeOpportunityAlert,
};
