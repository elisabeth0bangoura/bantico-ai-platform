"use strict";

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getAuth,
} = require("firebase-admin/auth");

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
  onRequest,
} = require("firebase-functions/v2/https");

const dns = require("node:dns").promises;
const net = require("node:net");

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
        model: "gpt-5-mini",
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
    throw new Error(
      "OpenAI did not return an opportunity analysis.",
    );
  }

  return JSON.parse(outputText);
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

    try {
      const analysis =
        await analyzeOpportunityWithOpenAI({
          openAiApiKey,
          trackedSearch,
          redditUsername:
            resolvedRedditUsername,
          profile,
          evidence,
        });

      const latestEvidence =
        evidence[0] || null;

      const analysisPayload = {
        provider: "openai",
        model: "gpt-5-mini",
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
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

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
        analysis,
      };
    } catch (error) {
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

      if (error instanceof HttpsError) {
        throw error;
      }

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


// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

async function requireFirebaseUserFromHttpRequest(
  request,
  body,
) {
  const authorization =
    readString(
      (typeof request.get === "function"
        ? request.get("authorization")
        : "") ||
      request.headers?.authorization ||
      request.headers?.Authorization,
    );

  const match =
    authorization.match(
      /^Bearer\s+(.+)$/i,
    );

  const idToken =
    match?.[1] ||
    readString(
      body?.idToken,
    );

  if (!idToken) {
    throw new Error(
      "Authentication is required.",
    );
  }

  try {
    return await getAuth().verifyIdToken(
      idToken,
    );
  } catch {
    throw new Error(
      "Authentication is invalid or expired.",
    );
  }
}

function normalizeFirestoreDocumentId(
  value,
  fieldName,
) {
  const id = getRequiredString(
    value,
    fieldName,
    500,
  );

  if (
    id === "." ||
    id === ".." ||
    id.includes("/")
  ) {
    throw new Error(
      `${fieldName} is invalid.`,
    );
  }

  return id;
}

async function assertUserCanAccessWorkspace({
  uid,
  organisationId,
  workspaceId,
}) {
  const workspaceRef = db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new Error(
      "The workspace could not be found.",
    );
  }

  const workspace =
    workspaceSnapshot.data() || {};

  const ownerUid =
    readString(
      workspace.ownerUid,
    );

  if (ownerUid === uid) {
    return workspaceRef;
  }

  const personSnapshot =
    await workspaceRef
      .collection("People")
      .doc(uid)
      .get();

  if (!personSnapshot.exists) {
    throw new Error(
      "You do not have access to this workspace.",
    );
  }

  const person =
    personSnapshot.data() || {};

  const membershipStatus =
    readString(
      person.status,
    ).toLowerCase();

  if (
    membershipStatus === "removed" ||
    membershipStatus === "disabled"
  ) {
    throw new Error(
      "You do not have access to this workspace.",
    );
  }

  return workspaceRef;
}

async function saveOfferingAnalysisToWorkspace({
  workspaceRef,
  uid,
  analysis,
  websiteUrl,
  sourcePages,
}) {
  const businessProfile = {
    offering:
      readString(analysis.name) ||
      readString(
        analysis.description,
      ),
    description:
      readString(
        analysis.description,
      ),
    targetCustomers:
      readStringArray(
        analysis.targetCustomers,
      ),
    customerProblems:
      readStringArray(
        analysis.problemsSolved,
      ),

    buyingSignals:
      readStringArray(
        analysis.buyingSignals,
      ),
    targetDetails:
      readStringArray(
        analysis.targetDetails,
      ),

    websiteUrl:
      websiteUrl.toString(),
    offeringType:
      readString(analysis.type),
    industry:
      readString(analysis.industry),
    sourcePages:
      readStringArray(sourcePages),
    researchConfidence:
      Number.isFinite(
        Number(analysis.confidence),
      )
        ? Number(analysis.confidence)
        : null,
    researchProvider:
      "openai-agents",
    researchModel:
      OFFERING_AGENT_MODEL,
    researchedAt:
      FieldValue.serverTimestamp(),
    updatedAt:
      FieldValue.serverTimestamp(),
    updatedBy:
      uid,
  };

  await workspaceRef.set(
    {
      businessProfile,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  return businessProfile;
}

// Bantico Offering Research Agent
// â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
//
// Frontend:
//   POST { websiteUrl: "https://example.com" }
//
// Returns:
// {
//   name,
//   type,
//   industry,
//   description,
//   targetCustomers,
//   problemsSolved,
//   sourcePages,
//   confidence,
//   websiteUrl,
//   provider,
//   model
// }
//
// This endpoint is intentionally HTTP/onRequest because the current
// onboarding flow is frontend-only and is not using Firebase Auth yet.

const OFFERING_AGENT_MODEL = "gpt-5.4-mini";

const OFFERING_TYPES = [
  "SaaS",
  "AI Tool",
  "Mobile App",
  "Web App",
  "Desktop App",
  "Browser Extension",
  "API",
  "E-commerce",
  "Marketplace",
  "Agency",
  "Consulting",
  "Coaching",
  "Service",
  "Course",
  "Community",
  "Other",
];

const OFFERING_INDUSTRIES = [
  "Software & AI",
  "Marketing & Advertising",
  "E-commerce & Retail",
  "Financial Services & Fintech",
  "Healthcare & Wellness",
  "Education",
  "Media & Creator Economy",
  "Real Estate",
  "Professional Services",
  "Recruiting & HR",
  "Consumer Products",
  "Travel & Hospitality",
  "Other",
];

const MAX_WEBSITE_INPUT_LENGTH = 1000;
const MAX_HOMEPAGE_BYTES = 1_250_000;
const MAX_HOMEPAGE_TEXT = 60_000;
const WEBSITE_FETCH_TIMEOUT_MS = 12_000;
const MAX_REDIRECTS = 4;

let openAIAgentsSdkPromise = null;

async function loadOpenAIAgentsSdk() {
  if (!openAIAgentsSdkPromise) {
    openAIAgentsSdkPromise = Promise.all([
      import("@openai/agents"),
      import("zod"),
    ]).then(([agents, zod]) => ({
      ...agents,
      z: zod.z,
    }));
  }

  return openAIAgentsSdkPromise;
}

function normalizeWebsiteForOffering(value) {
  const raw = getRequiredString(
    value,
    "websiteUrl",
    MAX_WEBSITE_INPUT_LENGTH,
  );

  const withProtocol =
    /^https?:\/\//i.test(raw)
      ? raw
      : `https://${raw}`;

  let parsed;

  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error(
      "Please enter a valid website URL.",
    );
  }

  if (
    parsed.protocol !== "https:" &&
    parsed.protocol !== "http:"
  ) {
    throw new Error(
      "Only HTTP and HTTPS websites are supported.",
    );
  }

  if (parsed.username || parsed.password) {
    throw new Error(
      "Website URLs cannot include credentials.",
    );
  }

  if (
    parsed.port &&
    parsed.port !== "80" &&
    parsed.port !== "443"
  ) {
    throw new Error(
      "This website uses an unsupported port.",
    );
  }

  parsed.hash = "";

  return parsed;
}

function isPrivateIPv4(address) {
  const parts = address
    .split(".")
    .map((part) => Number(part));

  if (
    parts.length !== 4 ||
    parts.some(
      (part) =>
        !Number.isInteger(part) ||
        part < 0 ||
        part > 255,
    )
  ) {
    return true;
  }

  const [a, b] = parts;

  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 &&
      b >= 64 &&
      b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 &&
      b >= 16 &&
      b <= 31) ||
    (a === 192 && b === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 &&
      (b === 18 || b === 19)) ||
    a >= 224
  );
}

function isPrivateIPv6(address) {
  const normalized = address
    .toLowerCase()
    .split("%")[0];

  if (
    normalized === "::" ||
    normalized === "::1"
  ) {
    return true;
  }

  if (
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  ) {
    return true;
  }

  const mapped =
    normalized.match(
      /::ffff:(\d+\.\d+\.\d+\.\d+)$/,
    );

  if (mapped) {
    return isPrivateIPv4(mapped[1]);
  }

  return false;
}

function isPrivateIp(address) {
  const version = net.isIP(address);

  if (version === 4) {
    return isPrivateIPv4(address);
  }

  if (version === 6) {
    return isPrivateIPv6(address);
  }

  return true;
}

async function assertPublicWebsiteHost(url) {
  const hostname = url.hostname
    .toLowerCase()
    .replace(/\.$/, "");

  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error(
      "Please enter a public website.",
    );
  }

  if (net.isIP(hostname)) {
    if (isPrivateIp(hostname)) {
      throw new Error(
        "Private network addresses are not supported.",
      );
    }

    return;
  }

  let addresses;

  try {
    addresses = await dns.lookup(
      hostname,
      {
        all: true,
        verbatim: true,
      },
    );
  } catch {
    throw new Error(
      "We could not resolve that website.",
    );
  }

  if (!addresses.length) {
    throw new Error(
      "We could not resolve that website.",
    );
  }

  if (
    addresses.some((entry) =>
      isPrivateIp(entry.address),
    )
  ) {
    throw new Error(
      "Private network addresses are not supported.",
    );
  }
}

async function readResponseBodyLimited(
  response,
  maxBytes,
) {
  const reader = response.body?.getReader();

  if (!reader) {
    return "";
  }

  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } =
      await reader.read();

    if (done) break;

    const remaining =
      maxBytes - total;

    if (remaining <= 0) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors.
      }

      break;
    }

    if (value.byteLength > remaining) {
      chunks.push(
        Buffer.from(
          value.slice(0, remaining),
        ),
      );

      total += remaining;

      try {
        await reader.cancel();
      } catch {
        // Ignore cancellation errors.
      }

      logger.info(
        "Offering homepage truncated for analysis",
        {
          maxBytes,
        },
      );

      break;
    }

    chunks.push(
      Buffer.from(value),
    );

    total +=
      value.byteLength;
  }

  return Buffer.concat(
    chunks,
  ).toString(
    "utf8",
  );
}

function decodeBasicHtmlEntities(value) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, " ");
}

function extractHomepageSnapshot(
  html,
  finalUrl,
) {
  const titleMatch = html.match(
    /<title[^>]*>([\s\S]*?)<\/title>/i,
  );

  const descriptionMatch =
    html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["'][^>]*>/i,
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["'][^>]*>/i,
    );

  const ogDescriptionMatch =
    html.match(
      /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)["'][^>]*>/i,
    ) ||
    html.match(
      /<meta[^>]+content=["']([^"']*)["'][^>]+property=["']og:description["'][^>]*>/i,
    );

  const cleanedText =
    decodeBasicHtmlEntities(
      html
        .replace(
          /<script\b[^>]*>[\s\S]*?<\/script>/gi,
          " ",
        )
        .replace(
          /<style\b[^>]*>[\s\S]*?<\/style>/gi,
          " ",
        )
        .replace(
          /<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi,
          " ",
        )
        .replace(
          /<!--[\s\S]*?-->/g,
          " ",
        )
        .replace(
          /<[^>]+>/g,
          " ",
        ),
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_HOMEPAGE_TEXT);

  return {
    url: finalUrl,
    title: readString(
      titleMatch?.[1],
    ),
    metaDescription:
      readString(
        descriptionMatch?.[1],
      ) ||
      readString(
        ogDescriptionMatch?.[1],
      ),
    text: cleanedText,
  };
}

async function fetchPublicHomepage(
  initialUrl,
) {
  let currentUrl =
    new URL(initialUrl.toString());

  for (
    let redirectCount = 0;
    redirectCount <= MAX_REDIRECTS;
    redirectCount += 1
  ) {
    await assertPublicWebsiteHost(
      currentUrl,
    );

    const controller =
      new AbortController();

    const timeout = setTimeout(
      () => controller.abort(),
      WEBSITE_FETCH_TIMEOUT_MS,
    );

    let response;

    try {
      response = await fetch(
        currentUrl.toString(),
        {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {
            "User-Agent":
              "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/152.0.0.0 Safari/537.36",
            Accept:
              "text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.7",
            "Accept-Language":
              "en-US,en;q=0.9",
            "Cache-Control":
              "no-cache",
          },
        },
      );
    } finally {
      clearTimeout(timeout);
    }

    if (
      response.status >= 300 &&
      response.status < 400
    ) {
      const location =
        response.headers.get(
          "location",
        );

      if (!location) {
        throw new Error(
          "The website returned an invalid redirect.",
        );
      }

      if (
        redirectCount === MAX_REDIRECTS
      ) {
        throw new Error(
          "The website redirected too many times.",
        );
      }

      currentUrl =
        new URL(location, currentUrl);

      continue;
    }

    if (!response.ok) {
      throw new Error(
        `The website returned HTTP ${response.status}.`,
      );
    }

    const contentType =
      readString(
        response.headers.get(
          "content-type",
        ),
      ).toLowerCase();

    if (
      contentType &&
      !contentType.includes(
        "text/html",
      ) &&
      !contentType.includes(
        "text/plain",
      ) &&
      !contentType.includes(
        "application/xhtml+xml",
      )
    ) {
      throw new Error(
        "The website did not return an HTML page.",
      );
    }

    const contentLength =
      Number(
        response.headers.get(
          "content-length",
        ),
      ) || 0;

    if (
      contentLength >
      MAX_HOMEPAGE_BYTES
    ) {
      logger.info(
        "Offering homepage exceeds snapshot limit; using truncated content",
        {
          contentLength,
          maxBytes:
            MAX_HOMEPAGE_BYTES,
          url:
            currentUrl.toString(),
        },
      );
    }

    const html =
      await readResponseBodyLimited(
        response,
        MAX_HOMEPAGE_BYTES,
      );

    return extractHomepageSnapshot(
      html,
      currentUrl.toString(),
    );
  }

  throw new Error(
    "Could not fetch the website.",
  );
}

// A homepage with less text than this is treated as empty (JS-rendered or
// blocked). Then a few common same-site pages are fetched as well.
const MIN_USEFUL_HOMEPAGE_TEXT = 400;
const EXTRA_OFFERING_PATHS = [
  "/about",
  "/features",
  "/pricing",
  "/solutions",
  "/product",
];

async function fetchExtraOfferingPages(baseUrl) {
  const pages = [];

  for (const path of EXTRA_OFFERING_PATHS) {
    if (pages.length >= 3) break;

    try {
      const page = await fetchPublicHomepage(
        new URL(path, baseUrl),
      );

      if (readString(page.text).length >= 150) {
        pages.push({
          url: page.url,
          title: page.title,
          text: page.text.slice(0, 12_000),
        });
      }
    } catch {
      // Missing / blocked pages are fine.
    }
  }

  return pages;
}

// Phrases the agent writes when it could not find real information.
const UNREADABLE_SITE_PATTERN =
  /\b(unclear|not confirmable|unverified|unavailable|could not (be )?(confirm|determine|verify)|cannot (be )?(confirm|determine|verify)|insufficient (information|content)|no (first-party )?content)\b/i;

function analysisLooksUnreadable(analysis) {
  const values = [
    analysis.name,
    analysis.description,
    ...(analysis.targetCustomers || []),
    ...(analysis.problemsSolved || []),
    ...(analysis.buyingSignals || []),
    ...(analysis.targetDetails || []),
  ].map((value) => readString(value));

  const vague = values.filter((value) => UNREADABLE_SITE_PATTERN.test(value)).length;

  return (
    Number(analysis.confidence) < 35 ||
    vague >= 2
  );
}

function getOfferingAllowedDomains(
  websiteUrl,
) {
  const hostname =
    websiteUrl.hostname
      .toLowerCase()
      .replace(/\.$/, "");

  const withoutWww =
    hostname.replace(
      /^www\./,
      "",
    );

  return Array.from(
    new Set(
      [
        hostname,
        withoutWww,
        `www.${withoutWww}`,
      ].filter(Boolean),
    ),
  );
}

async function analyzeOfferingWithAgent({
  openAiApiKey,
  websiteUrl,
  homepage,
}) {
  const {
    Agent,
    run,
    setDefaultOpenAIKey,
    webSearchTool,
    z,
  } = await loadOpenAIAgentsSdk();

  setDefaultOpenAIKey(
    openAiApiKey,
  );

  const OfferingAnalysis =
    z.object({
      name: z
        .string()
        .min(1)
        .max(120),
      type: z.enum(
        OFFERING_TYPES,
      ),
      industry: z.enum(
        OFFERING_INDUSTRIES,
      ),
      description: z
        .string()
        .min(1)
        .max(700),
      targetCustomers: z
        .array(
          z
            .string()
            .min(1)
            .max(120),
        )
        .max(8),
      problemsSolved: z
        .array(
          z
            .string()
            .min(1)
            .max(180),
        )
        .max(8),
      buyingSignals: z
        .array(
          z
            .string()
            .min(1)
            .max(180),
        )
        .max(15),
      targetDetails: z
        .array(
          z
            .string()
            .min(1)
            .max(120),
        )
        .max(15),
      sourcePages: z
        .array(
          z
            .string()
            .min(1)
            .max(1000),
        )
        .max(10),
      confidence: z
        .number()
        .int()
        .min(0)
        .max(100),
    });

  const allowedDomains =
    getOfferingAllowedDomains(
      websiteUrl,
    );

  const offeringAgent =
    new Agent({
      name:
        "Bantico Offering Research Agent",
      model:
        OFFERING_AGENT_MODEL,
      instructions: [
        "You research a company's own website for Bantico onboarding.",
        "Your job is to understand what the company actually sells, who it is for, and the core problems it solves.",
        "The user has supplied their own website, so prioritize first-party evidence.",
        "You may receive a backend-fetched homepage snapshot. Read it first when content is available.",
        "If the homepage snapshot is empty or says the direct fetch was blocked, continue the research using web search on the same allowed domain instead of failing the analysis.",
        "Use web search when useful to inspect additional pages on the same allowed domain, especially product, features, solutions, services, about, pricing, use-cases, and customer pages.",
        "Do not use unrelated domains to infer the offering.",
        "Do not invent features, customers, industries, pricing, capabilities, or claims that are not supported by the website.",
        "If the website offers multiple products or services, summarize the primary commercial offering at the company level.",
        "name should be the clearest product, service, or company offering name.",
        `type must be exactly one of: ${OFFERING_TYPES.join(", ")}.`,
        `industry must be the primary customer market and exactly one of: ${OFFERING_INDUSTRIES.join(", ")}.`,
        "description should be concise and useful in a CRM: normally 1 to 3 sentences.",
        "targetCustomers should contain concise customer categories, not fabricated company names.",
        "problemsSolved should describe customer problems/outcomes supported by the website.",
        "buyingSignals should contain concise phrases or situations that indicate a person may actively need this offering. Write them in natural language similar to what the target customer might post or ask online, for example 'struggling to find customers', 'looking for an alternative', or 'how do I solve X'. Keep every signal specific to this business and supported by the offering context.",
        "targetDetails should contain concise targeting keywords/tags that describe the market, customer type, business model, role, use case, industry, or other useful audience context supported by the website. Examples of the format are 'B2B', 'SaaS', 'Founders', 'Agencies', or 'Customer acquisition'. Do not add unsupported geography or demographics.",
        "sourcePages should contain first-party URLs that materially informed the result.",
        "confidence is 0-100 and should be lower when the site is sparse, ambiguous, blocked, or mostly generic.",
        "If you truly cannot find what the company sells, set confidence below 30 and keep the other fields short. Never write placeholder phrases like 'unclear' or 'not confirmable' as values.",
        "Return only the structured output required by the schema.",
      ].join(" "),
      tools: [
        webSearchTool({
          searchContextSize:
            "medium",
          filters: {
            allowedDomains,
          },
        }),
      ],
      outputType:
        OfferingAnalysis,
    });

  const result = await run(
    offeringAgent,
    [
      "Analyze this website for Bantico onboarding.",
      "",
      `Website: ${websiteUrl.toString()}`,
      "",
      "Backend-fetched homepage snapshot (this may be empty when the website blocks direct server-side fetching; if so, use the allowed same-domain web search tool):",
      JSON.stringify(
        homepage,
      ),
    ].join("\n"),
  );

  if (!result.finalOutput) {
    throw new Error(
      "The offering agent did not return an analysis.",
    );
  }

  return result.finalOutput;
}


function readOfferingRequestBody(request) {
  const body = request.body;

  if (
    body &&
    typeof body === "object" &&
    !Buffer.isBuffer(body)
  ) {
    // Also accept a Firebase-callable-like envelope if we ever switch later.
    if (
      body.data &&
      typeof body.data === "object"
    ) {
      return body.data;
    }

    return body;
  }

  if (
    typeof body === "string" &&
    body.trim()
  ) {
    try {
      return JSON.parse(body);
    } catch {
      throw new Error(
        "The request body must be valid JSON.",
      );
    }
  }

  if (Buffer.isBuffer(body)) {
    try {
      return JSON.parse(
        body.toString("utf8"),
      );
    } catch {
      throw new Error(
        "The request body must be valid JSON.",
      );
    }
  }

  return {};
}

const analyzeOfferingWebsite =
  onRequest(
    {
      region: "europe-west1",
      timeoutSeconds: 180,
      memory: "1GiB",
      maxInstances: 10,
      secrets: [
        OPENAI_API_KEY,
      ],

      // Signup is frontend-only for now,
      // so this is a normal HTTP endpoint.
      // We can tighten this with App Check/auth
      // once authentication is connected.
      cors: true,
    },
    async (request, response) => {
      response.set(
        "Cache-Control",
        "no-store",
      );

      // Browser fetch() may preflight this endpoint.
      // Firebase's cors:true handles CORS, and this keeps OPTIONS harmless
      // if it reaches the handler.
      if (
        request.method === "OPTIONS"
      ) {
        response
          .status(204)
          .send("");

        return;
      }

      if (
        request.method !== "POST"
      ) {
        response
          .status(405)
          .json({
            error:
              "Method not allowed.",
          });

        return;
      }

      let body;

      try {
        body =
          readOfferingRequestBody(
            request,
          );
      } catch (error) {
        response
          .status(400)
          .json({
            error:
              getErrorMessage(error),
          });

        return;
      }

      let decodedToken;
      let organisationId;
      let workspaceId;
      let workspaceRef;

      try {
        decodedToken =
          await requireFirebaseUserFromHttpRequest(
            request,
            body,
          );

        organisationId =
          normalizeFirestoreDocumentId(
            body.organisationId,
            "organisationId",
          );

        workspaceId =
          normalizeFirestoreDocumentId(
            body.workspaceId,
            "workspaceId",
          );

        workspaceRef =
          await assertUserCanAccessWorkspace({
            uid: decodedToken.uid,
            organisationId,
            workspaceId,
          });
      } catch (error) {
        response
          .status(401)
          .json({
            error:
              getErrorMessage(error),
          });

        return;
      }

      let websiteUrl;

      try {
        websiteUrl =
          normalizeWebsiteForOffering(
            body.websiteUrl,
          );

        await assertPublicWebsiteHost(
          websiteUrl,
        );
      } catch (error) {
        response
          .status(400)
          .json({
            error:
              getErrorMessage(error),
          });

        return;
      }

      const openAiApiKey =
        OPENAI_API_KEY.value();

      if (!openAiApiKey) {
        logger.error(
          "Offering agent OpenAI secret missing.",
        );

        response
          .status(500)
          .json({
            error:
              "The offering analyzer is not configured.",
          });

        return;
      }

      try {
        let homepage;

        try {
          homepage =
            await fetchPublicHomepage(
              websiteUrl,
            );
        } catch (homepageError) {
          /*
           * Some perfectly valid public websites return 401/403/429 to
           * server-side fetches or cloud-provider IPs. That should not stop
           * Bantico's research agent, because the agent already has a
           * same-domain web-search tool.
           *
           * Keep the direct fetch as the preferred source, but fall back to
           * domain-restricted web research when the site blocks it.
           */
          logger.warn(
            "Direct offering homepage fetch failed; continuing with same-domain web research",
            {
              hostname:
                websiteUrl.hostname,
              error:
                getErrorMessage(
                  homepageError,
                ),
            },
          );

          homepage = {
            url:
              websiteUrl.toString(),
            title: "",
            metaDescription: "",
            text: "",
            fetchError:
              getErrorMessage(
                homepageError,
              ),
          };
        }

        // JS-rendered sites return almost no text on the homepage. Pull a few
        // more same-site pages so the agent has real content to read.
        if (readString(homepage.text).length < MIN_USEFUL_HOMEPAGE_TEXT) {
          const extraPages = await fetchExtraOfferingPages(
            homepage.url || websiteUrl.toString(),
          );

          if (extraPages.length) {
            homepage = {
              ...homepage,
              extraPages,
            };
          }
        }

        // Use the final URL after redirects when the direct fetch succeeded.
        // When it was blocked, homepage.url remains the original public URL.
        const resolvedWebsiteUrl =
          normalizeWebsiteForOffering(
            homepage.url,
          );

        await assertPublicWebsiteHost(
          resolvedWebsiteUrl,
        );

        const analysis =
          await analyzeOfferingWithAgent({
            openAiApiKey,
            websiteUrl:
              resolvedWebsiteUrl,
            homepage,
          });

        if (analysisLooksUnreadable(analysis)) {
          logger.warn(
            "Offering analysis too vague; not saving",
            {
              hostname: resolvedWebsiteUrl.hostname,
              confidence: analysis.confidence,
              homepageTextLength: readString(homepage.text).length,
              fetchError: homepage.fetchError || null,
            },
          );

          response
            .status(422)
            .json({
              error:
                "Couldn't read enough from this website to fill the Knowledge. Please fill it in by hand.",
              message:
                "Couldn't read enough from this website to fill the Knowledge. Please fill it in by hand.",
              reason: "website_unreadable",
            });

          return;
        }

        const sourcePages =
          Array.from(
            new Set(
              [
                homepage.url,
                ...analysis.sourcePages,
              ].filter(Boolean),
            ),
          ).slice(0, 10);

        // The admin "Create customer base" panel analyses a CUSTOMER's site
        // while authenticating with the Bantico admin workspace. It sends
        // saveToWorkspace:false so Bantico's own Knowledge isn't overwritten.
        const saveToWorkspace = body.saveToWorkspace !== false;

        if (saveToWorkspace) await saveOfferingAnalysisToWorkspace({
          workspaceRef,
          uid:
            decodedToken.uid,
          analysis,
          websiteUrl:
            resolvedWebsiteUrl,
          sourcePages,
        });

        logger.info(
          "Offering website analysis completed",
          {
            hostname:
              resolvedWebsiteUrl.hostname,
            model:
              OFFERING_AGENT_MODEL,
            type:
              analysis.type,
            industry:
              analysis.industry,
            confidence:
              analysis.confidence,
            sourcePageCount:
              sourcePages.length,
            organisationId,
            workspaceId,
            savedBusinessProfile:
              saveToWorkspace,
          },
        );

        // Keep these fields at the response root
        // because SignupFlow already reads them directly.
        response
          .status(200)
          .json({
            name:
              analysis.name,
            type:
              analysis.type,
            industry:
              analysis.industry,
            description:
              analysis.description,
            targetCustomers:
              analysis.targetCustomers,
            problemsSolved:
              analysis.problemsSolved,
            buyingSignals:
              analysis.buyingSignals,
            targetDetails:
              analysis.targetDetails,
            sourcePages,
            confidence:
              analysis.confidence,

            websiteUrl:
              resolvedWebsiteUrl.toString(),
            provider:
              "openai-agents",
            model:
              OFFERING_AGENT_MODEL,

            saved:
              saveToWorkspace,
            organisationId,
            workspaceId,
          });
      } catch (error) {
        logger.error(
          "Offering website analysis failed",
          {
            hostname:
              websiteUrl.hostname,
            error:
              getErrorMessage(error),
          },
        );

        response
          .status(500)
          .json({
            error:
              "Could not analyze this website.",
            message:
              getErrorMessage(error),
          });
      }
    },
  );

module.exports = {
  analyzeOpportunityAlert,
  analyzeOfferingWebsite,
};