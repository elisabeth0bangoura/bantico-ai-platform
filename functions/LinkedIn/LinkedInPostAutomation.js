"use strict";

const {
  createHash,
} = require("node:crypto");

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
  onSchedule,
} = require("firebase-functions/v2/scheduler");
const {
  isAcquisitionAllowed,
} = require("../Acquisition/AcquisitionRuntime");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN =
  "https://api59.unipile.com:18900";

const UNIPILE_API_KEY =
  defineSecret("UNIPILE_API_KEY");

const OPENAI_API_KEY =
  defineSecret("OPENAI_API_KEY");

const OPENAI_API_URL =
  "https://api.openai.com/v1/responses";

const OPENAI_MODEL =
  "gpt-5-mini";

const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const LINKEDIN_POSTS_COLLECTION =
  "LinkedInPosts";

const SCHEDULE_SCAN_LIMIT = 100;
const PUBLISH_LEASE_MS = 10 * 60 * 1000;
const MAX_POST_LENGTH = 3000;
const MAX_UNIPILE_ATTEMPTS = 3;
const REQUEST_TIMEOUT_MS = 30000;

function clean(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function cleanArray(value, maxItems = 24) {
  const source =
    Array.isArray(value)
      ? value
      : typeof value === "string"
        ? value.split(/[\n,]/g)
        : [];

  return [
    ...new Set(
      source
        .flatMap((item) => {
          if (typeof item === "string") {
            return [item];
          }

          if (
            item &&
            typeof item === "object"
          ) {
            return [
              item.label,
              item.name,
              item.value,
              item.title,
              item.text,
            ];
          }

          return [];
        })
        .map(clean)
        .filter(Boolean),
    ),
  ].slice(0, maxItems);
}

function clampInteger(
  value,
  fallback,
  min,
  max,
) {
  const numeric =
    Number(value);

  if (!Number.isFinite(numeric)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(
      max,
      Math.floor(numeric),
    ),
  );
}

function readWorkspaceIds(
  data = {},
) {
  const organisationId =
    clean(
      data.organisationId ||
        data.organizationId,
    );

  const workspaceId =
    clean(
      data.workspaceId ||
        data.workSpaceId,
    );

  if (
    !organisationId ||
    !workspaceId
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required.",
    );
  }

  return {
    organisationId,
    workspaceId,
  };
}

function workspaceRef({
  organisationId,
  workspaceId,
}) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function organisationRef({
  organisationId,
}) {
  return db.doc(
    `Organisation/${organisationId}`,
  );
}

function linkedinIntegrationRef(ids) {
  return workspaceRef(ids)
    .collection("integrations")
    .doc("linkedin");
}

function linkedinPostsRef(ids) {
  return workspaceRef(ids)
    .collection(
      LINKEDIN_POSTS_COLLECTION,
    );
}

function stableId(
  prefix,
  ...parts
) {
  return `${prefix}_${createHash("sha256")
    .update(
      parts
        .map(
          (part) =>
            String(part ?? ""),
        )
        .join(":"),
    )
    .digest("hex")
    .slice(0, 28)}`;
}

async function isInternalAdmin(uid) {
  const snapshot =
    await db.doc(
      `Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`,
    ).get();

  return (
    snapshot.exists &&
    clean(
      snapshot.data()?.ownerUid,
    ) === uid
  );
}

async function checkWorkspaceAccess(
  uid,
  ids,
) {
  const wsRef =
    workspaceRef(ids);

  const ws =
    await wsRef.get();

  if (!ws.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  if (
    await isInternalAdmin(uid)
  ) {
    return ws;
  }

  if (
    clean(
      ws.data()?.ownerUid,
    ) === uid
  ) {
    return ws;
  }

  const org =
    await organisationRef(ids).get();

  if (
    org.exists &&
    clean(
      org.data()?.ownerUid,
    ) === uid
  ) {
    return ws;
  }

  const person =
    await wsRef
      .collection("People")
      .doc(uid)
      .get();

  if (
    person.exists &&
    person.data()?.active !== false
  ) {
    const status =
      clean(
        person.data()?.status,
      ).toLowerCase();

    if (
      ![
        "disabled",
        "inactive",
        "removed",
      ].includes(status)
    ) {
      return ws;
    }
  }

  const user =
    await db.doc(
      `users/${uid}`,
    ).get();

  if (user.exists) {
    const data =
      user.data() || {};

    const onboarding =
      data.onboarding &&
      typeof data.onboarding ===
        "object"
        ? data.onboarding
        : {};

    const userOrganisationId =
      clean(
        data.organisationId,
      ) ||
      clean(
        onboarding.organisationId,
      );

    const userWorkspaceId =
      clean(
        data.workspaceId,
      ) ||
      clean(
        onboarding.workspaceId,
      );

    if (
      userOrganisationId ===
        ids.organisationId &&
      userWorkspaceId ===
        ids.workspaceId
    ) {
      return ws;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

async function resolveLinkedInAccount(
  ids,
) {
  const snapshot =
    await linkedinIntegrationRef(
      ids,
    ).get();

  const integration =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const accountId =
    clean(
      integration.accountId,
    );

  if (
    !accountId ||
    integration.connected !== true
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn in Settings > Integrations first.",
    );
  }

  return {
    accountId,
    integration,
  };
}

async function getLinkedInPostAutomationState(
  ids,
) {
  const snapshot =
    await linkedinIntegrationRef(
      ids,
    ).get();

  const integration =
    snapshot.exists
      ? snapshot.data() || {}
      : {};

  const capabilities =
    integration
      .automationCapabilities &&
    typeof integration
      .automationCapabilities ===
      "object" &&
    !Array.isArray(
      integration
        .automationCapabilities,
    )
      ? integration
          .automationCapabilities
      : {};

  return {
    connected:
      integration.connected ===
      true,

    accountId:
      clean(
        integration.accountId,
      ),

    platformEnabled:
      integration.connected ===
        true &&
      integration
        .automationEnabled ===
        true,

    postsEnabled:
      capabilities.posts ===
      true,

    integration,
  };
}

async function requireLinkedInPostAutomation(
  ids,
) {
  const state =
    await getLinkedInPostAutomationState(
      ids,
    );

  if (
    !state.connected ||
    !state.accountId
  ) {
    throw new HttpsError(
      "failed-precondition",
      "Connect LinkedIn before enabling automated posts.",
    );
  }

  if (!state.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "LinkedIn automation is disabled in Integrations.",
    );
  }

  if (!state.postsEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "Automate posts is disabled in LinkedIn Integrations.",
    );
  }

  return state;
}

function normalizeBusinessProfile(
  workspaceData,
  organisationData,
) {
  const businessProfile =
    workspaceData
      ?.businessProfile &&
    typeof workspaceData
      .businessProfile ===
      "object"
      ? workspaceData
          .businessProfile
      : {};

  const workspaceOffering =
    workspaceData?.offering &&
    typeof workspaceData
      .offering === "object"
      ? workspaceData
          .offering
      : {};

  const organisationOffering =
    organisationData
      ?.offering &&
    typeof organisationData
      .offering === "object"
      ? organisationData
          .offering
      : {};

  function firstText(
    ...values
  ) {
    for (
      const value
      of values
    ) {
      const normalized =
        clean(value);

      if (normalized) {
        return normalized;
      }
    }

    return "";
  }

  function firstArray(
    ...values
  ) {
    for (
      const value
      of values
    ) {
      const normalized =
        cleanArray(value);

      if (
        normalized.length >
        0
      ) {
        return normalized;
      }
    }

    return [];
  }

  return {
    offering:
      firstText(
        businessProfile.offering,
        workspaceOffering.name,
        organisationOffering.name,
      ),

    description:
      firstText(
        businessProfile.description,
        workspaceOffering.description,
        organisationOffering.description,
      ),

    targetCustomers:
      firstArray(
        businessProfile
          .targetCustomers,
        workspaceOffering
          .targetCustomers,
        organisationOffering
          .targetCustomers,
      ),

    customerProblems:
      firstArray(
        businessProfile
          .customerProblems,
        workspaceOffering
          .problemsSolved,
        organisationOffering
          .problemsSolved,
      ),

    buyingSignals:
      firstArray(
        businessProfile
          .buyingSignals,
        workspaceOffering
          .buyingSignals,
        organisationOffering
          .buyingSignals,
      ),

    targetDetails:
      firstArray(
        businessProfile
          .targetDetails,
        workspaceOffering
          .targetDetails,
        organisationOffering
          .targetDetails,
      ),

    industry:
      firstText(
        businessProfile.industry,
        workspaceOffering.industry,
        organisationOffering.industry,
        workspaceData?.industry,
        organisationData?.industry,
      ),

    websiteUrl:
      firstText(
        businessProfile.websiteUrl,
        workspaceOffering.websiteUrl,
        organisationOffering.websiteUrl,
        workspaceData
          ?.companyWebsite,
      ),
  };
}

function businessProfileHasContext(
  profile,
) {
  return Boolean(
    profile.offering ||
    profile.description ||
    profile.targetCustomers
      .length ||
    profile.customerProblems
      .length ||
    profile.buyingSignals
      .length ||
    profile.targetDetails
      .length,
  );
}

function compactProfileForPrompt(
  profile,
) {
  return {
    offering:
      clean(
        profile.offering,
      ).slice(
        0,
        1200,
      ),

    description:
      clean(
        profile.description,
      ).slice(
        0,
        2200,
      ),

    idealCustomers:
      cleanArray(
        profile.targetCustomers,
        20,
      ).map(
        (item) =>
          item.slice(
            0,
            120,
          ),
      ),

    customerProblems:
      cleanArray(
        profile.customerProblems,
        24,
      ).map(
        (item) =>
          item.slice(
            0,
            140,
          ),
      ),

    buyingSignals:
      cleanArray(
        profile.buyingSignals,
        20,
      ).map(
        (item) =>
          item.slice(
            0,
            140,
          ),
      ),

    targeting:
      cleanArray(
        profile.targetDetails,
        20,
      ).map(
        (item) =>
          item.slice(
            0,
            140,
          ),
      ),

    industry:
      clean(
        profile.industry,
      ).slice(
        0,
        160,
      ),

    websiteUrl:
      clean(
        profile.websiteUrl,
      ).slice(
        0,
        500,
      ),
  };
}

function normalizePostType(
  value,
) {
  const normalized =
    clean(value)
      .toLowerCase();

  const allowed =
    new Set([
      "insight",
      "story",
      "educational",
      "discussion",
      "launch",
      "build_in_public",
      "case_study",
    ]);

  return allowed.has(
    normalized,
  )
    ? normalized
    : "insight";
}

function postTypeInstruction(
  postType,
) {
  const instructions = {
    insight:
      "Share one clear professional observation or lesson and explain why it matters.",

    story:
      "Tell a concise founder or work story with a concrete beginning, tension, and takeaway. Do not invent personal facts.",

    educational:
      "Teach one useful idea in a practical way without turning the post into a generic listicle.",

    discussion:
      "Start from one useful observation and end with one genuine question that invites professional discussion.",

    launch:
      "Explain what was launched, why it exists, and who it is for without sounding like an advertisement.",

    build_in_public:
      "Share a real product or company-building update, what changed, what was learned, and what comes next.",

    case_study:
      "Explain a concrete problem, approach, and outcome only when those facts are supplied. Never invent customer results or metrics.",
  };

  return (
    instructions[postType] ||
    instructions.insight
  );
}

function linkedinPostSchema() {
  return {
    type:
      "object",

    additionalProperties:
      false,

    properties: {
      text: {
        type:
          "string",
        minLength:
          1,
        maxLength:
          MAX_POST_LENGTH,
      },

      hook: {
        type:
          "string",
        maxLength:
          220,
      },

      angle: {
        type:
          "string",
        maxLength:
          300,
      },
    },

    required: [
      "text",
      "hook",
      "angle",
    ],
  };
}

function extractOpenAiOutputText(
  body,
) {
  if (
    typeof body?.output_text ===
      "string"
  ) {
    return body.output_text;
  }

  if (
    !Array.isArray(
      body?.output,
    )
  ) {
    return "";
  }

  for (
    const item
    of body.output
  ) {
    const content =
      Array.isArray(
        item?.content,
      )
        ? item.content
        : [];

    for (
      const part
      of content
    ) {
      if (
        part?.type ===
          "output_text" &&
        typeof part.text ===
          "string"
      ) {
        return part.text;
      }
    }
  }

  return "";
}

async function generatePostText({
  profile,
  postType,
  topic,
  desiredCta,
  extraContext,
  includeProductName,
}) {
  const apiKey =
    OPENAI_API_KEY.value();

  if (!apiKey) {
    throw new HttpsError(
      "failed-precondition",
      "OPENAI_API_KEY is missing.",
    );
  }

  const response =
    await fetch(
      OPENAI_API_URL,
      {
        method:
          "POST",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          "Content-Type":
            "application/json",
        },

        body:
          JSON.stringify({
            model:
              OPENAI_MODEL,

            store:
              false,

            input: [
              {
                role:
                  "system",

                content: [
                  {
                    type:
                      "input_text",

                    text: [
                      "You write natural LinkedIn posts for a founder or business using Bantico.",
                      "Write like a real person with professional context, not a corporate press release and not generic AI copy.",
                      "Keep paragraphs short and readable.",
                      "Do not invent revenue, customer counts, growth metrics, testimonials, personal experiences, partnerships, funding, dates, launches, product capabilities, or results.",
                      "Only use factual claims supported by the supplied business profile or explicit extra context.",
                      "Do not pretend the author personally experienced something unless that experience is explicitly supplied.",
                      "Do not use fake quotations.",
                      "Avoid excessive hashtags, emojis, motivational clichés, and engagement bait.",
                      "Do not use section-heading labels like 'Problem:', 'Solution:', 'Takeaway:' unless the user explicitly asks for them.",
                      "Use at most 3 relevant hashtags and only when they genuinely fit.",
                      "A LinkedIn post should usually be 80 to 280 words unless the supplied topic clearly needs less.",
                      `Post format: ${postType}. ${postTypeInstruction(postType)}`,
                    ].join(
                      " ",
                    ),
                  },
                ],
              },
              {
                role:
                  "user",

                content: [
                  {
                    type:
                      "input_text",

                    text:
                      JSON.stringify({
                        business:
                          compactProfileForPrompt(
                            profile,
                          ),

                        postType,

                        topic:
                          clean(topic),

                        desiredCta:
                          clean(
                            desiredCta,
                          ),

                        extraContext:
                          clean(
                            extraContext,
                          ).slice(
                            0,
                            5000,
                          ),

                        includeProductName:
                          includeProductName !==
                          false,
                      }),
                  },
                ],
              },
            ],

            text: {
              format: {
                type:
                  "json_schema",

                name:
                  "linkedin_post_draft",

                strict:
                  true,

                schema:
                  linkedinPostSchema(),
              },
            },
          }),
      },
    );

  const raw =
    await response.text();

  let body =
    null;

  try {
    body =
      raw
        ? JSON.parse(
            raw,
          )
        : null;
  } catch {
    body =
      null;
  }

  if (!response.ok) {
    logger.error(
      "OpenAI LinkedIn post generation failed",
      {
        status:
          response.status,

        response:
          typeof body ===
          "string"
            ? body.slice(
                0,
                1000,
              )
            : body,
      },
    );

    throw new HttpsError(
      "unavailable",
      "Could not generate the LinkedIn post.",
    );
  }

  const outputText =
    extractOpenAiOutputText(
      body,
    );

  if (!outputText) {
    throw new HttpsError(
      "internal",
      "OpenAI returned no LinkedIn post.",
    );
  }

  let parsed;

  try {
    parsed =
      JSON.parse(
        outputText,
      );
  } catch {
    throw new HttpsError(
      "internal",
      "OpenAI returned an invalid LinkedIn post response.",
    );
  }

  const text =
    clean(parsed?.text);

  if (!text) {
    throw new HttpsError(
      "internal",
      "The generated LinkedIn post was empty.",
    );
  }

  if (
    text.length >
    MAX_POST_LENGTH
  ) {
    throw new HttpsError(
      "internal",
      "The generated LinkedIn post was too long.",
    );
  }

  return {
    text,

    hook:
      clean(
        parsed?.hook,
      ),

    angle:
      clean(
        parsed?.angle,
      ),

    model:
      OPENAI_MODEL,
  };
}

function getUnipileError(
  body,
  status,
) {
  if (
    typeof body ===
      "string" &&
    body.trim()
  ) {
    return body.trim();
  }

  const candidates = [
    body?.message,
    body?.error,
    body?.detail,
    body?.title,
    body?.error?.message,
    body?.error?.detail,
  ];

  for (
    const candidate
    of candidates
  ) {
    const value =
      clean(candidate);

    if (value) {
      return value;
    }
  }

  return (
    `Unipile returned HTTP ${status}.`
  );
}

async function unipileCreateLinkedInPost({
  accountId,
  text,
  attempt = 1,
}) {
  const apiKey =
    UNIPILE_API_KEY.value();

  if (!apiKey) {
    throw new HttpsError(
      "failed-precondition",
      "UNIPILE_API_KEY is missing.",
    );
  }

  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

  try {
    /*
     * Bantico's current LinkedIn backend uses this workspace-specific
     * Unipile DSN and the /api/v1 API. Unipile's create-post endpoint accepts
     * account_id + text for a LinkedIn post.
     */
    const response =
      await fetch(
        `${UNIPILE_DSN}/api/v1/posts`,
        {
          method:
            "POST",

          headers: {
            accept:
              "application/json",

            "content-type":
              "application/json",

            "X-API-KEY":
              apiKey,
          },

          body:
            JSON.stringify({
              account_id:
                accountId,

              text,
            }),

          signal:
            controller.signal,
        },
      );

    const raw =
      await response.text();

    let body =
      null;

    if (raw) {
      try {
        body =
          JSON.parse(
            raw,
          );
      } catch {
        body =
          raw;
      }
    }

    if (!response.ok) {
      if (
        (
          response.status ===
            429 ||
          response.status >=
            500
        ) &&
        attempt <
          MAX_UNIPILE_ATTEMPTS
      ) {
        const retryAfter =
          Number(
            response.headers.get(
              "retry-after",
            ),
          );

        const delayMs =
          Number.isFinite(
            retryAfter,
          ) &&
          retryAfter >
            0
            ? retryAfter *
              1000
            : 1000 *
              2 **
                (
                  attempt -
                  1
                );

        await new Promise(
          (resolve) =>
            setTimeout(
              resolve,
              delayMs,
            ),
        );

        return unipileCreateLinkedInPost({
          accountId,
          text,
          attempt:
            attempt +
            1,
        });
      }

      const message =
        getUnipileError(
          body,
          response.status,
        );

      const error =
        new Error(
          message,
        );

      error.status =
        response.status;

      error.body =
        body;

      throw error;
    }

    return {
      body:
        body &&
        typeof body ===
          "object"
          ? body
          : {},

      status:
        response.status,
    };
  } catch (error) {
    if (
      (
        error?.name ===
          "AbortError" ||
        error instanceof
          TypeError
      ) &&
      attempt <
        MAX_UNIPILE_ATTEMPTS
    ) {
      await new Promise(
        (resolve) =>
          setTimeout(
            resolve,
            1000 *
              2 **
                (
                  attempt -
                  1
                ),
          ),
      );

      return unipileCreateLinkedInPost({
        accountId,
        text,
        attempt:
          attempt +
          1,
      });
    }

    throw error;
  } finally {
    clearTimeout(
      timeout,
    );
  }
}

function getProviderPostInfo(
  body = {},
) {
  return {
    postId:
      clean(
        body.id ||
        body.post_id ||
        body.postId ||
        body.provider_id ||
        body.providerId ||
        body.social_id,
      ) ||
      null,

    socialId:
      clean(
        body.social_id ||
        body.socialId,
      ) ||
      null,

    shareUrl:
      clean(
        body.share_url ||
        body.shareUrl ||
        body.url,
      ) ||
      null,
  };
}

function parseScheduledFor(
  value,
) {
  if (
    value instanceof
    Date
  ) {
    return value;
  }

  if (
    value &&
    typeof value.toDate ===
      "function"
  ) {
    return value.toDate();
  }

  if (
    typeof value ===
      "number"
  ) {
    const ms =
      value <
      10_000_000_000
        ? value *
          1000
        : value;

    const date =
      new Date(ms);

    return Number.isFinite(
      date.getTime(),
    )
      ? date
      : null;
  }

  const raw =
    clean(value);

  if (!raw) {
    return null;
  }

  const ms =
    Date.parse(raw);

  return Number.isFinite(ms)
    ? new Date(ms)
    : null;
}

async function loadPostForWorkspace({
  ids,
  postId,
}) {
  const ref =
    linkedinPostsRef(
      ids,
    ).doc(
      postId,
    );

  const snapshot =
    await ref.get();

  if (!snapshot.exists) {
    throw new HttpsError(
      "not-found",
      "LinkedIn post not found.",
    );
  }

  return {
    ref,
    data:
      snapshot.data() ||
      {},
  };
}

async function claimPostForPublishing({
  postRef,
  allowStatuses,
  actor,
}) {
  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          postRef,
        );

      if (!snapshot.exists) {
        return {
          claimed:
            false,
          reason:
            "not_found",
        };
      }

      const data =
        snapshot.data() ||
        {};

      const status =
        clean(
          data.status,
        ).toLowerCase();

      const leaseExpiresAtMs =
        Number(
          data
            .publishLeaseExpiresAtMs,
        ) ||
        0;

      if (
        status ===
          "publishing" &&
        leaseExpiresAtMs >
          Date.now()
      ) {
        return {
          claimed:
            false,
          reason:
            "already_publishing",
        };
      }

      if (
        !allowStatuses.has(
          status,
        ) &&
        status !==
          "publishing"
      ) {
        return {
          claimed:
            false,
          reason:
            `status_${status || "unknown"}`,
        };
      }

      transaction.set(
        postRef,
        {
          status:
            "publishing",

          publishLeaseExpiresAtMs:
            Date.now() +
            PUBLISH_LEASE_MS,

          publishStartedAt:
            FieldValue
              .serverTimestamp(),

          publishStartedBy:
            actor,

          updatedAt:
            FieldValue
              .serverTimestamp(),
        },
        {
          merge:
            true,
        },
      );

      return {
        claimed:
          true,
        data,
      };
    },
  );
}

async function publishStoredPost({
  ids,
  postRef,
  postData,
  accountId,
  actor,
  source,
}) {
  const text =
    clean(
      postData.text,
    );

  if (!text) {
    throw new HttpsError(
      "failed-precondition",
      "The LinkedIn post is empty.",
    );
  }

  if (
    text.length >
    MAX_POST_LENGTH
  ) {
    throw new HttpsError(
      "invalid-argument",
      `LinkedIn post text must be ${MAX_POST_LENGTH} characters or fewer.`,
    );
  }

  try {
    if (source === "scheduled") {
      const gate =
        await isAcquisitionAllowed(
          ids,
          "postOutreach",
          "linkedin",
        );

      if (!gate.allowed) {
        await postRef.set(
          {
            status: "scheduled",
            publishLeaseExpiresAtMs: 0,
            lastSkipReason: gate.reason,
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );

        return {
          success: false,
          skipped: true,
          reason: gate.reason,
          postId: postRef.id,
        };
      }
    }

    const result =
      await unipileCreateLinkedInPost({
        accountId,
        text,
      });

    const provider =
      getProviderPostInfo(
        result.body,
      );

    await postRef.set(
      {
        status:
          "published",

        unipileAccountId:
          accountId,

        unipilePostId:
          provider.postId,

        linkedinSocialId:
          provider.socialId,

        linkedinUrl:
          provider.shareUrl,

        publishedAt:
          FieldValue
            .serverTimestamp(),

        publishedBy:
          actor,

        publishSource:
          source,

        publishLeaseExpiresAtMs:
          0,

        lastError:
          null,

        lastErrorAt:
          null,

        providerResponse:
          result.body,

        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );

    return {
      success:
        true,

      postId:
        postRef.id,

      status:
        "published",

      unipilePostId:
        provider.postId,

      linkedinSocialId:
        provider.socialId,

      linkedinUrl:
        provider.shareUrl,
    };
  } catch (error) {
    const message =
      clean(
        error?.message,
      ) ||
      String(error);

    await postRef.set(
      {
        status:
          "failed",

        publishLeaseExpiresAtMs:
          0,

        lastError:
          message.slice(
            0,
            2000,
          ),

        lastErrorAt:
          FieldValue
            .serverTimestamp(),

        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );

    logger.error(
      "LinkedIn post publish failed",
      {
        organisationId:
          ids.organisationId,

        workspaceId:
          ids.workspaceId,

        postId:
          postRef.id,

        source,

        error:
          message,

        status:
          Number(
            error?.status,
          ) ||
          null,
      },
    );

    throw error;
  }
}

function idsFromLinkedInPostDocument(
  document,
) {
  const postsCollection =
    document.ref.parent;

  const wsRef =
    postsCollection.parent;

  const orgRef =
    wsRef?.parent?.parent;

  if (
    !wsRef ||
    wsRef.parent?.id !==
      "WorkSpace" ||
    !orgRef ||
    orgRef.parent?.id !==
      "Organisation"
  ) {
    return null;
  }

  return {
    organisationId:
      orgRef.id,

    workspaceId:
      wsRef.id,
  };
}

/*
 * Manual draft generation.
 * This does not require the Automate posts switch because it does not publish.
 */
const generateLinkedInPost =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        180,

      memory:
        "512MiB",

      maxInstances:
        20,

      secrets: [
        OPENAI_API_KEY,
      ],
    },

    async (request) => {
      const uid =
        request.auth?.uid;

      if (!uid) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to generate a LinkedIn post.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const ids =
        readWorkspaceIds(
          data,
        );

      const workspaceSnapshot =
        await checkWorkspaceAccess(
          uid,
          ids,
        );

      const organisationSnapshot =
        await organisationRef(
          ids,
        ).get();

      const workspaceData =
        workspaceSnapshot.data() ||
        {};

      const organisationData =
        organisationSnapshot.exists
          ? organisationSnapshot.data() ||
            {}
          : {};

      const profile =
        normalizeBusinessProfile(
          workspaceData,
          organisationData,
        );

      if (
        !businessProfileHasContext(
          profile,
        )
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Complete Business Settings before generating LinkedIn posts.",
        );
      }

      const postType =
        normalizePostType(
          data.postType,
        );

      const generated =
        await generatePostText({
          profile,
          postType,

          topic:
            clean(
              data.topic,
            ),

          desiredCta:
            clean(
              data.desiredCta,
            ),

          extraContext:
            clean(
              data.extraContext,
            ),

          includeProductName:
            data
              .includeProductName !==
            false,
        });

      const ref =
        linkedinPostsRef(
          ids,
        ).doc();

      await ref.set({
        platform:
          "linkedin",

        status:
          "draft",

        text:
          generated.text,

        hook:
          generated.hook,

        angle:
          generated.angle,

        postType,

        topic:
          clean(
            data.topic,
          ) ||
          null,

        desiredCta:
          clean(
            data.desiredCta,
          ) ||
          null,

        extraContext:
          clean(
            data.extraContext,
          ) ||
          null,

        generatedByModel:
          generated.model,

        generated:
          true,

        createdByUid:
          uid,

        createdAt:
          FieldValue
            .serverTimestamp(),

        updatedAt:
          FieldValue
            .serverTimestamp(),
      });

      return {
        success:
          true,

        postId:
          ref.id,

        status:
          "draft",

        text:
          generated.text,

        hook:
          generated.hook,

        angle:
          generated.angle,

        postType,
      };
    },
  );

/*
 * Scheduling is automated future publishing, so this requires:
 * LinkedIn master automation ON + posts capability ON.
 */
const scheduleLinkedInPost =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        60,

      memory:
        "256MiB",

      maxInstances:
        20,
    },

    async (request) => {
      const uid =
        request.auth?.uid;

      if (!uid) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to schedule a LinkedIn post.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const ids =
        readWorkspaceIds(
          data,
        );

      await checkWorkspaceAccess(
        uid,
        ids,
      );

      await requireLinkedInPostAutomation(
        ids,
      );

      const scheduledFor =
        parseScheduledFor(
          data.scheduledFor,
        );

      if (
        !scheduledFor ||
        scheduledFor.getTime() <=
          Date.now() +
            15_000
      ) {
        throw new HttpsError(
          "invalid-argument",
          "scheduledFor must be at least 15 seconds in the future.",
        );
      }

      const requestedPostId =
        clean(
          data.postId,
        );

      let ref;
      let existing = {};

      if (requestedPostId) {
        const loaded =
          await loadPostForWorkspace({
            ids,
            postId:
              requestedPostId,
          });

        ref =
          loaded.ref;

        existing =
          loaded.data;
      } else {
        ref =
          linkedinPostsRef(
            ids,
          ).doc();
      }

      const text =
        clean(
          data.text ||
          existing.text,
        );

      if (!text) {
        throw new HttpsError(
          "invalid-argument",
          "A LinkedIn post needs text before it can be scheduled.",
        );
      }

      if (
        text.length >
        MAX_POST_LENGTH
      ) {
        throw new HttpsError(
          "invalid-argument",
          `LinkedIn post text must be ${MAX_POST_LENGTH} characters or fewer.`,
        );
      }

      await ref.set(
        {
          platform:
            "linkedin",

          text,

          status:
            "scheduled",

          scheduledFor:
            Timestamp.fromDate(
              scheduledFor,
            ),

          scheduledByUid:
            uid,

          scheduledAt:
            FieldValue
              .serverTimestamp(),

          publishLeaseExpiresAtMs:
            0,

          lastError:
            null,

          updatedAt:
            FieldValue
              .serverTimestamp(),

          ...(
            requestedPostId
              ? {}
              : {
                  createdByUid:
                    uid,

                  createdAt:
                    FieldValue
                      .serverTimestamp(),
                }
          ),
        },
        {
          merge:
            true,
        },
      );

      return {
        success:
          true,

        postId:
          ref.id,

        status:
          "scheduled",

        scheduledFor:
          scheduledFor
            .toISOString(),

        text,
      };
    },
  );

/*
 * Manual "Publish now" remains usable when automation is disabled.
 * It still requires a real connected LinkedIn account.
 */
const publishLinkedInPostNow =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        120,

      memory:
        "256MiB",

      maxInstances:
        10,

      secrets: [
        UNIPILE_API_KEY,
      ],
    },

    async (request) => {
      const uid =
        request.auth?.uid;

      if (!uid) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to publish a LinkedIn post.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const ids =
        readWorkspaceIds(
          data,
        );

      await checkWorkspaceAccess(
        uid,
        ids,
      );

      const {
        accountId,
      } =
        await resolveLinkedInAccount(
          ids,
        );

      const requestedPostId =
        clean(
          data.postId,
        );

      let postRef;
      let postData;

      if (requestedPostId) {
        const loaded =
          await loadPostForWorkspace({
            ids,
            postId:
              requestedPostId,
          });

        postRef =
          loaded.ref;

        postData = {
          ...loaded.data,

          ...(
            clean(
              data.text,
            )
              ? {
                  text:
                    clean(
                      data.text,
                    ),
                }
              : {}
          ),
        };
      } else {
        const text =
          clean(
            data.text,
          );

        if (!text) {
          throw new HttpsError(
            "invalid-argument",
            "text or postId is required.",
          );
        }

        postRef =
          linkedinPostsRef(
            ids,
          ).doc();

        postData = {
          platform:
            "linkedin",

          status:
            "draft",

          text,

          createdByUid:
            uid,

          createdAt:
            FieldValue
              .serverTimestamp(),

          updatedAt:
            FieldValue
              .serverTimestamp(),
        };

        await postRef.set(
          postData,
        );
      }

      const claim =
        await claimPostForPublishing({
          postRef,

          allowStatuses:
            new Set([
              "draft",
              "scheduled",
              "failed",
            ]),

          actor:
            uid,
        });

      if (!claim.claimed) {
        throw new HttpsError(
          "failed-precondition",
          `This LinkedIn post cannot be published right now (${claim.reason}).`,
        );
      }

      try {
        return await publishStoredPost({
          ids,
          postRef,

          postData: {
            ...claim.data,
            ...postData,
          },

          accountId,

          actor:
            uid,

          source:
            "manual",
        });
      } catch (error) {
        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        const status =
          Number(
            error?.status,
          ) ||
          0;

        if (status === 401) {
          throw new HttpsError(
            "failed-precondition",
            "The Unipile LinkedIn session is no longer authorized.",
          );
        }

        if (status === 403) {
          throw new HttpsError(
            "permission-denied",
            "The connected LinkedIn account cannot publish this post.",
          );
        }

        if (status === 429) {
          throw new HttpsError(
            "resource-exhausted",
            "LinkedIn or Unipile is rate-limiting post publishing. Try again later.",
          );
        }

        throw new HttpsError(
          "internal",
          clean(
            error?.message,
          ) ||
            "Could not publish the LinkedIn post.",
        );
      }
    },
  );

/*
 * Automatic publisher.
 * Only scheduled posts whose workspace has LinkedIn automation + posts ON
 * are allowed to publish.
 */
const runLinkedInScheduledPosts =
  onSchedule(
    {
      region:
        REGION,

      schedule:
        "* * * * *",

      timeZone:
        "UTC",

      timeoutSeconds:
        300,

      memory:
        "512MiB",

      maxInstances:
        1,

      secrets: [
        UNIPILE_API_KEY,
      ],
    },

    async () => {
      const now =
        Timestamp.now();

      let snapshot;

      try {
        snapshot =
          await db
            .collectionGroup(
              LINKEDIN_POSTS_COLLECTION,
            )
            .where(
              "scheduledFor",
              "<=",
              now,
            )
            .limit(
              SCHEDULE_SCAN_LIMIT,
            )
            .get();
      } catch (error) {
        logger.error(
          "Could not scan scheduled LinkedIn posts",
          {
            error:
              clean(
                error?.message,
              ) ||
              String(error),
          },
        );

        return;
      }

      const candidates =
        snapshot.docs.filter(
          (document) => {
            const status =
              clean(
                document
                  .data()
                  ?.status,
              ).toLowerCase();

            return (
              status ===
              "scheduled" ||
              (
                status ===
                  "publishing" &&
                Number(
                  document
                    .data()
                    ?.publishLeaseExpiresAtMs,
                ) <=
                  Date.now()
              )
            );
          },
        );

      const results = [];

      for (
        const document
        of candidates
      ) {
        const ids =
          idsFromLinkedInPostDocument(
            document,
          );

        if (!ids) {
          continue;
        }

        try {
          const acquisitionGate =
            await isAcquisitionAllowed(
              ids,
              "postOutreach",
              "linkedin",
            );

          if (!acquisitionGate.allowed) {
            results.push({
              postId: document.id,
              skipped: true,
              reason: acquisitionGate.reason,
            });
            continue;
          }

          const automation =
            await getLinkedInPostAutomationState(
              ids,
            );

          if (
            !automation.connected ||
            !automation.accountId
          ) {
            results.push({
              postId:
                document.id,

              skipped:
                true,

              reason:
                "linkedin_not_connected",
            });

            continue;
          }

          if (
            !automation.platformEnabled
          ) {
            results.push({
              postId:
                document.id,

              skipped:
                true,

              reason:
                "linkedin_automation_disabled",
            });

            continue;
          }

          if (
            !automation.postsEnabled
          ) {
            results.push({
              postId:
                document.id,

              skipped:
                true,

              reason:
                "linkedin_posts_disabled",
            });

            continue;
          }

          const claim =
            await claimPostForPublishing({
              postRef:
                document.ref,

              allowStatuses:
                new Set([
                  "scheduled",
                ]),

              actor:
                "scheduler",
            });

          if (!claim.claimed) {
            results.push({
              postId:
                document.id,

              skipped:
                true,

              reason:
                claim.reason,
            });

            continue;
          }

          const result =
            await publishStoredPost({
              ids,

              postRef:
                document.ref,

              postData:
                claim.data,

              accountId:
                automation
                  .accountId,

              actor:
                "scheduler",

              source:
                "scheduled",
            });

          results.push(
            result,
          );
        } catch (error) {
          const message =
            clean(
              error?.message,
            ) ||
            String(error);

          logger.error(
            "Scheduled LinkedIn post failed",
            {
              organisationId:
                ids.organisationId,

              workspaceId:
                ids.workspaceId,

              postId:
                document.id,

              error:
                message,
            },
          );

          results.push({
            postId:
              document.id,

            success:
              false,

            error:
              message,
          });
        }
      }

      logger.info(
        "Finished LinkedIn scheduled-post run",
        {
          scanned:
            snapshot.size,

          due:
            candidates.length,

          published:
            results.filter(
              (item) =>
                item?.success ===
                true,
            ).length,

          skipped:
            results.filter(
              (item) =>
                item?.skipped ===
                true,
            ).length,

          failed:
            results.filter(
              (item) =>
                item?.success ===
                false,
            ).length,
        },
      );
    },
  );

module.exports = {
  generateLinkedInPost,
  scheduleLinkedInPost,
  publishLinkedInPostNow,
  runLinkedInScheduledPosts,
};
