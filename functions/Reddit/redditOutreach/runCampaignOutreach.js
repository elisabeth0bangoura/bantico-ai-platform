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

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");


const {
  OPENAI_API_KEY,
  callOpenAiJson,
} = require("../post-outreach/shared");


if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret(
  "ZERNIO_API_KEY"
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const PAGE_SIZE = 100;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;
/*
 * Zernio's API quota is shared by inbox reads and outbound messaging.
 * Keep background inbox sync deliberately conservative so it cannot starve
 * campaign outreach.
 */
const CONVERSATION_CONCURRENCY = 1;
const REDDIT_SYNC_MIN_INTERVAL_MS = 5 * 60 * 1000;
const REDDIT_SYNC_LEASE_MS = 5 * 60 * 1000;
const MAX_CONVERSATION_PAGES_PER_SYNC = 2;
const MAX_MESSAGE_THREADS_PER_SYNC = 3;
const MAX_MESSAGE_PAGES_PER_THREAD_SYNC = 1;
const MESSAGE_HISTORY_FALLBACK_REFRESH_MS = 60 * 60 * 1000;

/*
 * Internal Bantico ceiling, not an official Reddit limit.
 * Applies across campaigns using the same connected Reddit account.
 */
const REDDIT_OUTBOUND_DAILY_LIMIT = 48;
const REDDIT_OUTREACH_SCHEDULE = "every 5 minutes";
const REDDIT_OUTREACH_MIN_SUCCESS_INTERVAL_MS = 30 * 60 * 1000;
const OUTREACH_CANDIDATE_SCAN_LIMIT = 50;
const OUTREACH_LEASE_MS = 10 * 60 * 1000;

/*
 * Pacing guardrails.
 *
 * Send at most ONE successful new Reddit DM per invocation.
 *
 * - Campaign creation calls runRedditCampaignOutreachNow immediately, so
 *   prospect #1 is contacted right away.
 * - The scheduler wakes every 5 minutes so transient provider/generation failures
 *   can retry quickly. A separate success-cadence gate guarantees that successful
 *   DMs remain at least 30 minutes apart.
 * - The 48/day value above remains the hard account-level ceiling.
 */
const REDDIT_OUTREACH_MAX_SENDS_PER_RUN = 1;

/*
 * First-touch copy is generated per Lead from the selected customer's saved
 * business profile + the actual Reddit evidence that caused the match.
 *
 * No industry-specific copy belongs in this sender. The same code must work
 * for every customer base.
 */
const REDDIT_FIRST_TOUCH_MODEL = "gpt-5-mini";
const REDDIT_FIRST_TOUCH_MAX_CHARS = 220;

/*
 * Reddit monthly acquisition autopilot.
 * Queue exhaustion is NOT campaign completion. The same campaign stays active
 * for its original 30-day window and asks discovery for a refill.
 */
const REDDIT_AUTOPILOT_DURATION_DAYS = 30;
const REDDIT_AUTOPILOT_DURATION_MS =
  REDDIT_AUTOPILOT_DURATION_DAYS * 24 * 60 * 60 * 1000;
const REDDIT_REFILL_RETRY_MS = 5 * 60 * 1000;

// One durable Reddit direct-outreach campaign per workspace.
// The sender creates/reopens this automatically when Direct outreach is running
// but the workspace has no active Reddit campaign yet.
const REDDIT_AUTOPILOT_CAMPAIGN_ID = "autopilot_reddit_dm";
const REDDIT_AUTOPILOT_BOOTSTRAP_LEAD_LIMIT = 500;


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

function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}


function readPlainObject(value) {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value
    : {};
}

function normalizeStringList(value) {
  if (Array.isArray(value)) {
    return Array.from(
      new Set(
        value
          .map((item) => readString(item))
          .filter(Boolean)
      )
    ).slice(0, 30);
  }

  const single = readString(value);
  return single ? [single] : [];
}

function firstNonEmptyList(...values) {
  for (const value of values) {
    const normalized =
      normalizeStringList(value);

    if (normalized.length > 0) {
      return normalized;
    }
  }

  return [];
}

function buildRedditFirstTouchBusinessContext({
  workspaceData,
  campaignData,
  leadData,
}) {
  const profile =
    readPlainObject(
      workspaceData?.businessProfile
    );

  const leadContext =
    readPlainObject(
      leadData?.businessContext
    );

  const campaignContext =
    readPlainObject(
      campaignData?.businessContext
    );

  return {
    businessName:
      readString(
        profile.businessName ||
        workspaceData?.businessName ||
        workspaceData?.companyName ||
        workspaceData?.name ||
        campaignData?.businessName
      ),

    offering:
      readString(
        profile.offering ||
        leadContext.offering ||
        campaignContext.offering ||
        campaignData?.offering
      ),

    description:
      readString(
        profile.description ||
        leadContext.description ||
        campaignContext.description ||
        campaignData?.description
      ),

    industry:
      readString(
        profile.industry ||
        leadContext.industry ||
        campaignContext.industry ||
        campaignData?.industry
      ),

    offeringType:
      readString(
        profile.offeringType ||
        leadContext.offeringType ||
        campaignContext.offeringType
      ),

    websiteUrl:
      readString(
        profile.websiteUrl ||
        workspaceData?.website ||
        workspaceData?.websiteUrl ||
        campaignData?.websiteUrl
      ),

    targetCustomers:
      firstNonEmptyList(
        profile.targetCustomers,
        leadContext.targetCustomers,
        campaignContext.targetCustomers,
        campaignData?.targetCustomers
      ),

    customerProblems:
      firstNonEmptyList(
        profile.customerProblems,
        leadContext.customerProblems,
        campaignContext.customerProblems,
        campaignData?.customerProblems
      ),

    buyingSignals:
      firstNonEmptyList(
        profile.buyingSignals,
        leadContext.buyingSignals,
        campaignContext.buyingSignals,
        campaignData?.buyingSignals
      ),

    targeting:
      firstNonEmptyList(
        profile.targetDetails,
        profile.targeting,
        leadContext.targeting,
        campaignContext.targeting,
        campaignData?.targeting
      ),

    targetCountries:
      firstNonEmptyList(
        profile.targetCountries,
        leadContext.targetCountries,
        campaignContext.targetCountries,
        campaignData?.targetCountries
      ),

    campaignName:
      readString(
        campaignData?.name ||
        campaignData?.campaignName
      ),

    campaignMessageGuidance:
      getCampaignMessageBody(
        campaignData
      ),
  };
}

function normalizeGeneratedRedditMessage(value) {
  const message =
    readString(value)
      .replace(/[—–]/g, ",")
      .replace(/\s*,\s*,+/g, ", ")
      .replace(/\s+([,.;!?])/g, "$1")
      .replace(/([,.;!?])(?=\S)/g, "$1 ")
      .replace(/\s+/g, " ")
      .trim();

  if (!message) {
    return "";
  }

  return message
    .slice(
      0,
      REDDIT_FIRST_TOUCH_MAX_CHARS
    )
    .trim();
}

function generatedMessageContainsUnexpectedLink({
  message,
  campaignGuidance,
}) {
  const containsLink =
    /https?:\/\/|www\./i.test(
      readString(message)
    );

  if (!containsLink) {
    return false;
  }

  /*
   * Links are only allowed when the customer/campaign explicitly put a link
   * into the campaign guidance. AI may never invent a first-touch URL.
   */
  return !/https?:\/\/|www\./i.test(
    readString(campaignGuidance)
  );
}

function generatedMessageViolatesOpenerOnlyRule({
  message,
  business,
}) {
  const text =
    readString(message);

  if (!text) return true;

  const lower =
    text.toLowerCase();

  // First touch is an opener, never a sender/product introduction.
  const forbiddenPatterns = [
    /\b(?:i|we)\s+(?:work|worked|build|built|made|created|founded|run|help|sell|offer)\b/i,
    /\b(?:i'm|i’m|i am)\s+(?:the\s+)?(?:founder|builder|creator|owner|with|from|working)\b/i,
    /\b(?:our|my)\s+(?:product|platform|tool|company|startup|service|app|software|solution)\b/i,
    /\bwould you be open to\b/i,
    /\bquick chat\b/i,
    /\b(?:book|schedule)\s+(?:a\s+)?(?:call|demo|meeting)\b/i,
    /\b(?:demo|meeting|call)\b.*\b(?:with us|with me)\b/i,
  ];

  if (
    forbiddenPatterns.some(
      (pattern) => pattern.test(text)
    )
  ) {
    return true;
  }

  const businessName =
    readString(
      business?.businessName
    );

  if (
    businessName.length >= 3 &&
    lower.includes(
      businessName.toLowerCase()
    )
  ) {
    return true;
  }

  return false;
}

async function generateRedditFirstTouchMessage({
  openAiApiKey,
  workspaceData,
  campaignData,
  leadData,
}) {
  const business =
    buildRedditFirstTouchBusinessContext({
      workspaceData,
      campaignData,
      leadData,
    });

  const leadEvidence = {
    redditUsername:
      normalizeRedditUsernameForOutreach(
        leadData?.redditUsername ||
        leadData?.username
      ),

    matchScore:
      Number(
        leadData?.matchScore
      ) || 0,

    leadTier:
      readString(
        leadData?.leadTier
      ),

    whyTheyMatch:
      readString(
        leadData?.whyTheyMatch
      ),

    signal:
      readString(
        leadData?.signal
      ),

    sourceType:
      readString(
        leadData?.bestSourceType
      ) ||
      (
        leadData?.foundFromComments === true
          ? "reddit_comment"
          : leadData?.foundFromPosts === true
            ? "reddit_post"
            : ""
      ),

    sourceTitle:
      readString(
        leadData?.sourceTitle
      ),

    sourceText:
      readString(
        leadData?.sourceText
      ).slice(0, 3500),

    subreddit:
      readString(
        leadData?.subreddit
      ),

    sourceUrl:
      readString(
        leadData?.sourceUrl
      ),
  };

  const result =
    await callOpenAiJson({
      apiKey:
        openAiApiKey,

      model:
        REDDIT_FIRST_TOUCH_MODEL,

      name:
        "reddit_first_touch_message",

      schema: {
        type: "object",
        additionalProperties: false,
        properties: {
          message: {
            type: "string",
            minLength: 1,
            maxLength:
              REDDIT_FIRST_TOUCH_MAX_CHARS,
          },
          evidenceUsed: {
            type: "array",
            maxItems: 4,
            items: {
              type: "string",
              maxLength: 180,
            },
          },
        },
        required: [
          "message",
          "evidenceUsed",
        ],
      },

      system: [
        "You write ONLY a first-touch opener for a one-to-one Reddit DM.",
        "The purpose of this message is to start a natural conversation, NOT to pitch, explain, introduce, or sell the customer's product yet.",
        "Use the customer's saved business profile only as hidden context to understand which problem, workflow, use case, or question is relevant to this prospect.",
        "Use the specific Reddit lead evidence to decide what simple question to ask this person.",
        "CRITICAL: Do not mention the customer's business name, brand name, product name, website, company, or offer in the first message. The prospect does not know the customer yet.",
        "CRITICAL: Do not describe what the customer builds, sells, offers, or helps with. Do not write a product summary or value proposition.",
        "CRITICAL: Do not use first-person selling language. Do not write I work on, I built, I am building, we built, we help, our product, our platform, my company, or similar phrases.",
        "The opener should be about the PROSPECT and their current setup, workflow, need, product, problem, or behavior, based only on the supplied evidence.",
        "Ask one simple concrete question that a normal Reddit user could answer without needing context about the sender.",
        "Prefer a single sentence. Two very short sentences are acceptable only when the first is a tiny greeting such as Hey or Hey, quick question.",
        "Usually write 8-30 words total. Shorter is better when the question is clear.",
        "Natural examples of the SHAPE only: 'Hey, does Lumen already support multi-room playback?' 'How are you handling multi-room audio right now?' 'Do you already have a way to manage that from one place?'",
        "Do not copy those examples unless the supplied evidence actually supports them.",
        "Do not ask for a call, demo, meeting, integration discussion, partnership, introduction, or permission to pitch.",
        "Never write phrases such as would you be open to, quick chat, I'd love to connect, I wanted to reach out, I came across, explore, synergy, touch base, looks interesting, looks neat, love what you're building, or impressive.",
        "Do not compliment the prospect unless there is a genuinely necessary factual reason. Usually skip compliments entirely.",
        "Do not mention a subreddit unless it is necessary to make the question understandable.",
        "Do not say you saw or read their post or comment unless that wording is necessary and the source evidence is actually supplied. Prefer simply asking the question.",
        "Do not use the Reddit username as if it were the person's real name.",
        "Never include a link in this opener.",
        "Never use em dashes or en dashes. Do not use the characters — or – anywhere. Use normal punctuation.",
        "Do not invent a fact about the person, their company, their product, their setup, their job, their intent, or their problem.",
        "If the evidence is weak, ask a broader neutral question connected to the customer's problem space instead of pretending the prospect has a specific pain point.",
        "campaignMessageGuidance is context only. Never copy a sales CTA or product introduction from it into the opener.",
        `Hard maximum: ${REDDIT_FIRST_TOUCH_MAX_CHARS} characters.`,
        "Return only the structured result.",
      ].join(" "),

      input: {
        business,
        leadEvidence,
      },
    });

  const message =
    normalizeGeneratedRedditMessage(
      result?.message
    );

  if (!message) {
    throw new Error(
      "OpenAI returned an empty Reddit first-touch message."
    );
  }

  if (
    generatedMessageContainsUnexpectedLink({
      message,
      campaignGuidance:
        business.campaignMessageGuidance,
    })
  ) {
    throw new Error(
      "OpenAI generated a first-touch link. Reddit openers may not contain links."
    );
  }

  if (
    generatedMessageViolatesOpenerOnlyRule({
      message,
      business,
    })
  ) {
    throw new Error(
      "OpenAI generated a pitch/product introduction instead of an opener-only Reddit message."
    );
  }

  return {
    message,
    source:
      "ai_per_lead",
    model:
      REDDIT_FIRST_TOUCH_MODEL,
    evidenceUsed:
      Array.isArray(
        result?.evidenceUsed
      )
        ? result.evidenceUsed
            .map((item) =>
              readString(item)
            )
            .filter(Boolean)
            .slice(0, 4)
        : [],
    businessContext:
      business,
  };
}

function renderTemplateFallbackMessage({
  campaignData,
  leadData,
}) {
  const template =
    getCampaignMessageBody(
      campaignData
    );

  if (!template) {
    return null;
  }

  const rendered =
    renderCampaignOutreachMessage({
      template,
      leadData,
    });

  if (
    !rendered.message ||
    rendered.unresolvedVariables.length > 0
  ) {
    return null;
  }

  return {
    message:
      normalizeGeneratedRedditMessage(
        rendered.message
      ),
    source:
      "campaign_template_fallback",
    model:
      null,
    evidenceUsed: [],
    businessContext: null,
  };
}

async function resolveRedditFirstTouchMessage({
  openAiApiKey,
  workspaceData,
  campaignData,
  leadData,
}) {
  if (openAiApiKey) {
    try {
      return await generateRedditFirstTouchMessage({
        openAiApiKey,
        workspaceData,
        campaignData,
        leadData,
      });
    } catch (error) {
      logger.warn(
        "Per-lead Reddit AI message generation failed",
        {
          redditUsername:
            normalizeRedditUsernameForOutreach(
              leadData?.redditUsername ||
              leadData?.username
            ),
          error:
            getErrorMessage(error),
          fallbackAvailable:
            Boolean(
              getCampaignMessageBody(
                campaignData
              )
            ),
        }
      );
    }
  }

  /*
   * First touch is opener-only. Do NOT fall back to an old campaign template,
   * because an existing template may contain a pitch, brand introduction, CTA,
   * or sender identity claim. Failing closed is safer than sending the wrong
   * message from the customer's connected Reddit account.
   */
  throw new Error(
    "Could not generate a safe opener-only Reddit first-touch message."
  );
}

function getRedditRuntimeControlFromWorkspaceData(
  workspaceData
) {
  const control =
    readPlainObject(
      workspaceData?.acquisitionControl
    );

  const explicitlyConfigured =
    [
      "redditEngineRunning",
      "redditLeadDiscovery",
      "redditCampaigns",
      "redditDirectOutreach",
      "redditPostOutreach",
      "redditInboxSync",
    ].some((key) =>
      Object.prototype.hasOwnProperty.call(
        control,
        key
      )
    );

  /*
   * Migration behavior:
   * - old workspaces without acquisitionControl.reddit* keep the previous
   *   integrations/reddit automation settings
   * - once the new per-channel fields exist, acquisitionControl is the runtime
   *   source of truth and integrations/reddit is only connection/account data
   */
  return {
    explicitlyConfigured,
    engineRunning:
      explicitlyConfigured
        ? control.redditEngineRunning === true
        : true,
    leadDiscovery:
      explicitlyConfigured
        ? control.redditLeadDiscovery === true
        : true,
    campaigns:
      explicitlyConfigured
        ? control.redditCampaigns === true
        : true,
    directOutreach:
      explicitlyConfigured
        ? control.redditDirectOutreach === true
        : true,
    postOutreach:
      explicitlyConfigured
        ? control.redditPostOutreach === true
        : true,
    inboxSync:
      explicitlyConfigured
        ? control.redditInboxSync === true
        : true,
  };
}

async function loadRedditRuntimeControl(
  workspaceRef
) {
  const snapshot =
    await workspaceRef.get();

  if (!snapshot.exists) {
    return {
      explicitlyConfigured: true,
      engineRunning: false,
      leadDiscovery: false,
      campaigns: false,
      directOutreach: false,
      postOutreach: false,
      inboxSync: false,
    };
  }

  return getRedditRuntimeControlFromWorkspaceData(
    snapshot.data() || {}
  );
}


/*
 * Real integration automation settings:
 * Organisation/{organisationId}/WorkSpace/{workspaceId}/integrations/reddit
 */
function redditAutomationIntegrationRef({
  organisationId,
  workspaceId,
}) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId)
    .collection("integrations")
    .doc("reddit");
}

async function loadRedditAutomationSettings({
  organisationId,
  workspaceId,
}) {
  const workspaceRef =
    db
      .collection("Organisation")
      .doc(organisationId)
      .collection("WorkSpace")
      .doc(workspaceId);

  const [
    integrationSnapshot,
    workspaceSnapshot,
  ] =
    await Promise.all([
      redditAutomationIntegrationRef({
        organisationId,
        workspaceId,
      }).get(),

      workspaceRef.get(),
    ]);

  const data =
    integrationSnapshot.exists
      ? integrationSnapshot.data() || {}
      : {};

  const workspaceData =
    workspaceSnapshot.exists
      ? workspaceSnapshot.data() || {}
      : {};

  const rawCapabilities =
    data.automationCapabilities &&
    typeof data.automationCapabilities === "object" &&
    !Array.isArray(data.automationCapabilities)
      ? data.automationCapabilities
      : {};

  const runtimeControl =
    getRedditRuntimeControlFromWorkspaceData(
      workspaceData
    );

  const connected =
    integrationSnapshot.exists
      ? data.connected === true
      : workspaceData.redditConnected === true;

  const useRuntime =
    runtimeControl.explicitlyConfigured;

  return {
    connected,

    /*
     * Once acquisitionControl.reddit* exists, it is the runtime source of
     * truth. integrations/reddit remains the canonical connection/account
     * record and its old automation flags are migration fallback only.
     */
    platformEnabled:
      connected &&
      (
        useRuntime
          ? runtimeControl.engineRunning
          : data.automationEnabled === true
      ),

    capabilities: {
      leadDiscovery:
        useRuntime
          ? runtimeControl.leadDiscovery
          : rawCapabilities.leadDiscovery === true,

      dmOutreach:
        useRuntime
          ? runtimeControl.directOutreach
          : rawCapabilities.dmOutreach === true,

      posts:
        useRuntime
          ? runtimeControl.postOutreach
          : rawCapabilities.posts === true,

      comments:
        useRuntime
          ? runtimeControl.postOutreach
          : rawCapabilities.comments === true,

      replyMonitoring:
        useRuntime
          ? runtimeControl.inboxSync
          : rawCapabilities.replyMonitoring === true,
    },

    runtimeControl,
  };
}

async function requireRedditAutomationCapability({
  organisationId,
  workspaceId,
  capability,
}) {
  const settings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  if (!settings.connected) {
    throw new HttpsError(
      "failed-precondition",
      "Connect Reddit before using Reddit automation."
    );
  }

  if (!settings.platformEnabled) {
    throw new HttpsError(
      "failed-precondition",
      "Reddit automation is disabled for this workspace."
    );
  }

  if (
    settings.capabilities[capability] !==
    true
  ) {
    throw new HttpsError(
      "failed-precondition",
      `Reddit ${capability} automation is disabled for this workspace.`
    );
  }

  return settings;
}


function toTimestampMillis(value) {
  if (!value) return 0;

  if (typeof value.toMillis === "function") {
    try {
      return value.toMillis();
    } catch {
      return 0;
    }
  }

  if (typeof value.toDate === "function") {
    try {
      const date = value.toDate();
      return date instanceof Date
        ? date.getTime()
        : 0;
    } catch {
      return 0;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  if (typeof value === "object") {
    const seconds =
      Number(value.seconds ?? value._seconds);

    if (Number.isFinite(seconds) && seconds > 0) {
      return seconds * 1000;
    }
  }

  return 0;
}

function getConversationActivityMs(value) {
  if (!value || typeof value !== "object") {
    return 0;
  }

  return Math.max(
    toTimestampMillis(value.updatedTime),
    toTimestampMillis(value.updatedAt),
    toTimestampMillis(value.lastMessageAt),
    toTimestampMillis(value.lastMessageTimestamp),
    toTimestampMillis(value.lastActivityAt),
    toTimestampMillis(value.latestMessageAt)
  );
}

function getConversationReportedMessageCount(value) {
  if (!value || typeof value !== "object") {
    return -1;
  }

  const candidates = [
    value.messageCount,
    value.messagesCount,
    value.totalMessages,
    value.totalMessageCount,
  ];

  for (const candidate of candidates) {
    const count = Number(candidate);

    if (Number.isFinite(count) && count >= 0) {
      return count;
    }
  }

  return -1;
}

function shouldRefreshConversationMessages(
  conversation,
  storedData,
  nowMs = Date.now()
) {
  if (!storedData) {
    return true;
  }

  const historySyncedAtMs =
    toTimestampMillis(
      storedData.messageHistorySyncedAt
    );

  /*
   * Existing documents created before this optimization do not have the
   * history marker. Backfill them gradually using the per-sync cap below.
   */
  if (!historySyncedAtMs) {
    return true;
  }

  const remoteActivityMs =
    getConversationActivityMs(
      conversation
    );

  const syncedActivityMs =
    Number(
      storedData.messageHistorySyncedActivityMs
    ) || 0;

  if (
    remoteActivityMs > 0 &&
    remoteActivityMs > syncedActivityMs
  ) {
    return true;
  }

  const remoteMessageCount =
    getConversationReportedMessageCount(
      conversation
    );

  const syncedMessageCount =
    Number(
      storedData.messageHistorySyncedMessageCount
    );

  if (
    remoteMessageCount >= 0 &&
    Number.isFinite(syncedMessageCount) &&
    syncedMessageCount >= 0 &&
    remoteMessageCount !== syncedMessageCount
  ) {
    return true;
  }

  /*
   * Some providers omit a reliable conversation-updated timestamp. In that
   * case perform an occasional safety refresh rather than every UI poll.
   */
  if (
    remoteActivityMs === 0 &&
    nowMs - historySyncedAtMs >=
      MESSAGE_HISTORY_FALLBACK_REFRESH_MS
  ) {
    return true;
  }

  return false;
}

async function claimRedditInboxSync({
  syncRef,
  organisationId,
  workspaceId,
  accountId,
  connectedByUid,
}) {
  const nowMs = Date.now();

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          syncRef
        );

      const data =
        snapshot.exists
          ? snapshot.data() || {}
          : {};

      const leaseExpiresAtMs =
        Number(
          data.syncLeaseExpiresAtMs
        ) || 0;

      if (leaseExpiresAtMs > nowMs) {
        return {
          claimed: false,
          reason: "sync_in_progress",
          retryAfterMs:
            leaseExpiresAtMs - nowMs,
        };
      }

      const lastStartedAtMs =
        Number(
          data.lastStartedAtMs
        ) || 0;

      if (
        lastStartedAtMs > 0 &&
        nowMs - lastStartedAtMs <
          REDDIT_SYNC_MIN_INTERVAL_MS
      ) {
        return {
          claimed: false,
          reason: "sync_throttled",
          retryAfterMs:
            REDDIT_SYNC_MIN_INTERVAL_MS -
            (nowMs - lastStartedAtMs),
        };
      }

      transaction.set(
        syncRef,
        {
          provider: "zernio",
          platform: "reddit",
          organisationId,
          workspaceId,
          connectedByUid:
            connectedByUid || null,
          zernioAccountId:
            accountId,
          status: "running",
          lastStartedAtMs: nowMs,
          startedAt:
            FieldValue.serverTimestamp(),
          syncLeaseExpiresAtMs:
            nowMs +
            REDDIT_SYNC_LEASE_MS,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        }
      );

      return {
        claimed: true,
        retryAfterMs: 0,
      };
    }
  );
}

async function loadStoredConversationData(
  workspaceRef,
  conversations
) {
  const stored = new Map();

  for (
    let index = 0;
    index < conversations.length;
    index += 100
  ) {
    const group =
      conversations.slice(
        index,
        index + 100
      );

    const refs = group.map(
      (conversation) =>
        workspaceRef
          .collection("redditChats")
          .doc(
            createDocumentId(
              conversation.accountId,
              conversation.id
            )
          )
    );

    if (!refs.length) {
      continue;
    }

    const snapshots =
      await db.getAll(...refs);

    snapshots.forEach(
      (snapshot, snapshotIndex) => {
        const conversation =
          group[snapshotIndex];

        const key =
          `${conversation.accountId}:${conversation.id}`;

        stored.set(
          key,
          snapshot.exists
            ? snapshot.data() || {}
            : null
        );
      }
    );
  }

  return stored;
}


const BANTICO_INTERNAL_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const BANTICO_INTERNAL_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

const BANTICO_INTERNAL_ADMIN_EMAIL =
  "elisabeth97bangoura@gmail.com";

async function isInternalBanticoAdmin(authData) {
  const uid =
    readString(authData?.uid);

  if (!uid) {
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
    readString(
      token.email
    ).toLowerCase();

  if (
    email !==
    BANTICO_INTERNAL_ADMIN_EMAIL
  ) {
    return false;
  }

  const personSnapshot =
    await db
      .collection("Organisation")
      .doc(
        BANTICO_INTERNAL_ORGANISATION_ID
      )
      .collection("WorkSpace")
      .doc(
        BANTICO_INTERNAL_WORKSPACE_ID
      )
      .collection("People")
      .doc(uid)
      .get();

  if (!personSnapshot.exists) {
    return false;
  }

  const personData =
    personSnapshot.data() || {};

  const status =
    readString(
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


function getWorkspaceRedditContext({
  organisationRef,
  workspaceSnapshot,
}) {
  if (
    !organisationRef ||
    !workspaceSnapshot?.exists
  ) {
    return null;
  }

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    workspaceData.redditConnected !==
    true
  ) {
    return null;
  }

  const accountId =
    readString(
      workspaceData.redditAccountId
    );

  if (!accountId) {
    return null;
  }

  const organisationId =
    readString(
      organisationRef.id
    );

  const workspaceId =
    readString(
      workspaceSnapshot.id
    );

  if (
    !organisationId ||
    !workspaceId
  ) {
    return null;
  }

  return {
    organisationId,
    workspaceId,

    connectedByUid:
      readString(
        workspaceData.ownerUid
      ) || null,

    accountId,

    profileId:
      null,

    redditUsername:
      readString(
        workspaceData.redditUsername
      ) || null,

    organisationRef,

    workspaceRef:
      workspaceSnapshot.ref,

    workspaceData,
  };
}


async function validateWorkspaceAccess({
  uid,
  context,
  allowInternalAdmin = false,
}) {
  const {
    organisationRef,
    workspaceRef,
  } = context;

  const personRef =
    workspaceRef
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
      "Bantico Organisation or WorkSpace was not found."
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
    readString(
      personData.status
    ).toLowerCase();

  const isOwner =
    readString(
      organisationData.ownerUid
    ) === uid ||
    readString(
      workspaceData.ownerUid
    ) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(personStatus);

  if (
    !isOwner &&
    !isActiveWorkspacePerson &&
    !allowInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace."
    );
  }

  return context;
}


async function loadWorkspaceRedditConnection({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId
  ) {
    return null;
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(cleanWorkspaceId);

  const workspaceSnapshot =
    await workspaceRef.get();

  if (!workspaceSnapshot.exists) {
    throw new HttpsError(
      "not-found",
      "The selected customer workspace could not be found."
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
      "Reddit is not connected for this customer base."
    );
  }

  if (
    !readString(
      workspaceData.redditAccountId
    )
  ) {
    throw new HttpsError(
      "failed-precondition",
      "This customer base is marked as Reddit connected but redditAccountId is missing."
    );
  }

  const context =
    getWorkspaceRedditContext({
      organisationRef,
      workspaceSnapshot,
    });

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have a usable Reddit connection."
    );
  }

  return validateWorkspaceAccess({
    uid,
    context,
    allowInternalAdmin,
  });
}


async function findWorkspaceFromPeopleMembership(
  uid
) {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const personSnapshot =
        await workspaceDocument.ref
          .collection("People")
          .doc(uid)
          .get();

      if (!personSnapshot.exists) {
        continue;
      }

      const personData =
        personSnapshot.data() || {};

      const status =
        readString(
          personData.status
        ).toLowerCase();

      if (
        personData.active === false ||
        [
          "disabled",
          "inactive",
          "removed",
        ].includes(status)
      ) {
        continue;
      }

      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function findWorkspaceFromOrganisationOwnership(
  uid
) {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .where(
        "ownerUid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const organisationData =
      organisationDocument.data() || {};

    const currentWorkspaceId =
      readString(
        organisationData.currentWorkspaceId
      );

    if (currentWorkspaceId) {
      const workspaceSnapshot =
        await organisationDocument.ref
          .collection("WorkSpace")
          .doc(currentWorkspaceId)
          .get();

      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot,
        });

      if (context) {
        return validateWorkspaceAccess({
          uid,
          context,
        });
      }
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}


async function resolveWorkspaceRedditContext({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  /*
   * Bantico admin customer mode must always specify the exact customer base.
   * Never silently fall back to Bantico's own Reddit account.
   */
  if (
    allowInternalAdmin &&
    (
      !cleanOrganisationId ||
      !cleanWorkspaceId
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required when Bantico admin operates a customer base."
    );
  }

  const explicitContext =
    await loadWorkspaceRedditConnection({
      uid,
      organisationId:
        cleanOrganisationId,
      workspaceId:
        cleanWorkspaceId,
      allowInternalAdmin,
    });

  if (explicitContext) {
    return explicitContext;
  }

  if (allowInternalAdmin) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer base does not have Reddit connected."
    );
  }

  const membershipContext =
    await findWorkspaceFromPeopleMembership(
      uid
    );

  if (membershipContext) {
    return membershipContext;
  }

  const ownerContext =
    await findWorkspaceFromOrganisationOwnership(
      uid
    );

  if (ownerContext) {
    return ownerContext;
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit account was found for the current Bantico workspace."
  );
}

function normalizeZernioParticipantPicture(value) {
  const picture = readString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!picture) {
    return "";
  }

  if (picture.startsWith("//")) {
    return `https:${picture}`;
  }

  return picture;
}

function buildZernioConversationData(
  conversation,
  messageCount
) {
  // The only accepted contact image is the exact participantPicture returned
  // by Zernio's inbox conversations endpoint.
  const participantPicture =
    normalizeZernioParticipantPicture(
      conversation.participantPicture
    );

  const data = {
    ...conversation,

    provider:
      "zernio",

    platform:
      "reddit",

    zernioAccountId:
      String(
        conversation.accountId
      ),

    zernioConversationId:
      String(
        conversation.id
      ),

    // Overwrite the canonical field on every synchronization. Deleting it
    // when absent prevents an older or incorrect image from remaining.
    participantPicture:
      participantPicture ||
      FieldValue.delete(),

    participantPictureSource:
      participantPicture
        ? "zernio_inbox_conversation"
        : FieldValue.delete(),

    // Remove every legacy/guessed avatar field. The frontend must never use
    // these as substitutes for Zernio participantPicture.
    participantAvatar:
      FieldValue.delete(),

    participantAvatarUrl:
      FieldValue.delete(),

    participantImage:
      FieldValue.delete(),

    participantImageUrl:
      FieldValue.delete(),

    participantPhoto:
      FieldValue.delete(),

    participantPhotoUrl:
      FieldValue.delete(),

    participantProfilePicture:
      FieldValue.delete(),

    participantIcon:
      FieldValue.delete(),

    profileImage:
      FieldValue.delete(),

    profileImageUrl:
      FieldValue.delete(),

    profilePhoto:
      FieldValue.delete(),

    profilePhotoUrl:
      FieldValue.delete(),

    avatar:
      FieldValue.delete(),

    avatarUrl:
      FieldValue.delete(),

    iconImg:
      FieldValue.delete(),

    snoovatarImg:
      FieldValue.delete(),

    syncedAt:
      FieldValue
        .serverTimestamp(),
  };

  // Only overwrite the canonical count after the message history was fetched
  // successfully. This prevents a temporary per-thread API failure from
  // resetting an existing conversation count or hiding a brand-new thread.
  if (
    Number.isFinite(messageCount)
  ) {
    data.messageCount =
      messageCount;
  }

  return data;
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":")
    )
    .digest("hex");
}

function getRetryDelayMs(
  response,
  attempt
) {
  const retryAfter =
    response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000
      );
    }

    const retryAt =
      Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(
  error
) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message = getErrorMessage(
    error
  ).toLowerCase();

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
  attempt = 1
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",
        },

        signal:
          controller.signal,
      }
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      /*
       * Never retry a 429 from background inbox reads. Zernio's quota is
       * shared with outbound campaign messaging, so waiting and retrying here
       * can steal the next available request from outreach. Let this sync fail
       * fast and try again on a later UI/backend sync instead.
       */
      const retryable =
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs =
          getRetryDelayMs(
            response,
            attempt
          );

        logger.warn(
          "Retrying Zernio API request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(
        error
      ) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 *
        2 ** (attempt - 1);

      logger.warn(
        "Retrying Zernio API network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(
              error
            ),
        }
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function zernioPost(
  path,
  apiKey,
  payload
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "POST",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",

          "Content-Type":
            "application/json",
        },

        body:
          JSON.stringify(payload),

        signal:
          controller.signal,
      }
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      const error =
        new Error(
          `Zernio API returned HTTP ${response.status}: ${errorBody}`
        );

      error.status =
        response.status;

      throw error;
    }

    if (
      body &&
      typeof body === "object" &&
      body.success === false
    ) {
      const error =
        new Error(
          readString(body.error) ||
          readString(body.message) ||
          "Zernio did not send the Reddit message."
        );

      error.status =
        response.status;

      throw error;
    }

    return body || {};
  } finally {
    clearTimeout(timeout);
  }
}

function getRequiredRequestString(
  value,
  fieldName,
  maxLength
) {
  const result =
    readString(value);

  if (!result) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is required.`
    );
  }

  if (
    Number.isFinite(maxLength) &&
    result.length > maxLength
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is too long.`
    );
  }

  return result;
}

async function resolveStoredRedditChat({
  workspaceRef,
  conversationId,
  accountId,
}) {
  const chatsRef =
    workspaceRef
      .collection("redditChats");

  const matches =
    await chatsRef
      .where(
        "zernioConversationId",
        "==",
        conversationId
      )
      .limit(5)
      .get();

  const candidate =
    matches.docs.find((document) => {
      const data =
        document.data() || {};

      const storedAccountId =
        readString(
          data.zernioAccountId ||
          data.accountId
        );

      return (
        !storedAccountId ||
        storedAccountId === accountId
      );
    });

  if (!candidate) {
    throw new HttpsError(
      "not-found",
      "This Reddit conversation is not stored in the current Bantico workspace."
    );
  }

  return {
    chatRef:
      candidate.ref,
  };
}

async function sendRedditConversationMessage({
  uid,
  workspaceRef,
  accountId,
  apiKey,
  conversationId,
  message,
}) {
  const {
    chatRef,
  } = await resolveStoredRedditChat({
    workspaceRef,
    conversationId,
    accountId,
  });

  const encodedConversationId =
    encodeURIComponent(
      conversationId
    );

  const response =
    await zernioPost(
      `/inbox/conversations/${encodedConversationId}/messages`,
      apiKey,
      {
        accountId,
        message,
      }
    );

  const responseData =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : response;

  const zernioMessageId =
    readString(
      responseData?.messageId ||
      responseData?.id
    ) ||
    createDocumentId(
      accountId,
      conversationId,
      message,
      Date.now()
    );

  const sentAt =
    readString(
      responseData?.sentAt ||
      responseData?.createdAt
    ) ||
    new Date().toISOString();

  const messageRef =
    chatRef
      .collection("messages")
      .doc(
        createDocumentId(
          accountId,
          conversationId,
          zernioMessageId
        )
      );

  const batch =
    db.batch();

  batch.set(
    messageRef,
    {
      id:
        zernioMessageId,

      zernioMessageId,

      zernioConversationId:
        conversationId,

      zernioAccountId:
        accountId,

      provider:
        "zernio",

      platform:
        "reddit",

      message,

      text:
        message,

      body:
        message,

      direction:
        "outgoing",

      isIncoming:
        false,

      incoming:
        false,

      isMine:
        true,

      fromMe:
        true,

      sentAt,

      createdAt:
        sentAt,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  batch.set(
    chatRef,
    {
      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      messageCount:
        FieldValue.increment(1),

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      needsReply:
        false,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  await batch.commit();

  logger.info(
    "Sent Zernio Reddit chat message",
    {
      uid,
      workspacePath:
        workspaceRef.path,
      accountId,
      conversationId,
      zernioMessageId,
    }
  );

  return {
    success: true,
    accountId,
    conversationId,
    messageId:
      zernioMessageId,
    sentAt,
  };
}

function getNextCursor(response) {
  const pagination =
    response &&
    typeof response === "object"
      ? response.pagination
      : undefined;

  if (!pagination) {
    return undefined;
  }

  const nextCursor =
    pagination.nextCursor ||
    pagination.cursor;

  const hasValidCursor =
    typeof nextCursor === "string" &&
    nextCursor.trim().length > 0;

  // Match the working Reddit-comments sync: follow a valid cursor unless
  // Zernio explicitly says there are no more pages.
  if (
    !hasValidCursor ||
    pagination.hasMore === false
  ) {
    return undefined;
  }

  return nextCursor.trim();
}


async function fetchAllRedditConversations(
  apiKey,
  accountId
) {
  const conversations = [];

  const seenConversationKeys =
    new Set();

  const seenCursors =
    new Set();

  const failedAccounts = [];
  const skippedAccounts = [];

  let cursor;
  let pageNumber = 0;
  let accountsQueried = 0;
  let accountsFailed = 0;

  do {
    pageNumber += 1;

    // Do NOT split the sweep into status=active/status=archived. The Zernio
    // list endpoint already returns all conversations when status is omitted,
    // and this matches the comments sync that is reliably picking up new data.
    const query =
      new URLSearchParams({
        platform: "reddit",
        sortOrder: "desc",
        limit:
          String(PAGE_SIZE),
      });

    if (accountId) {
      query.set(
        "accountId",
        accountId
      );
    }

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const response =
      await zernioGet(
        `/inbox/conversations?${query.toString()}`,
        apiKey
      );

    const pageConversations =
      Array.isArray(
        response.data
      )
        ? response.data
        : [];

    const pageAccountsQueried =
      Number(
        response.meta
          ?.accountsQueried
      );

    if (
      Number.isFinite(
        pageAccountsQueried
      )
    ) {
      accountsQueried =
        Math.max(
          accountsQueried,
          pageAccountsQueried
        );
    }

    const pageAccountsFailed =
      Number(
        response.meta
          ?.accountsFailed
      );

    if (
      Number.isFinite(
        pageAccountsFailed
      )
    ) {
      accountsFailed =
        Math.max(
          accountsFailed,
          pageAccountsFailed
        );
    }

    if (
      Array.isArray(
        response.meta
          ?.failedAccounts
      )
    ) {
      for (
        const failedAccount
        of response.meta
          .failedAccounts
      ) {
        const failureKey =
          `${failedAccount?.accountId || ""}:${failedAccount?.code || ""}:${failedAccount?.error || ""}`;

        if (
          !failedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.code || ""}:${item?.error || ""}` ===
              failureKey
          )
        ) {
          failedAccounts.push(
            failedAccount
          );
        }
      }
    }

    if (
      Array.isArray(
        response.meta
          ?.accountsSkipped
      )
    ) {
      for (
        const skippedAccount
        of response.meta
          .accountsSkipped
      ) {
        const skippedKey =
          `${skippedAccount?.accountId || ""}:${skippedAccount?.platform || ""}`;

        if (
          !skippedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.platform || ""}` ===
              skippedKey
          )
        ) {
          skippedAccounts.push(
            skippedAccount
          );
        }
      }
    }

    for (
      const conversation
      of pageConversations
    ) {
      if (
        !conversation ||
        String(
          conversation.platform || ""
        ).toLowerCase() !==
          "reddit" ||
        !conversation.id ||
        !conversation.accountId
      ) {
        continue;
      }

      const key =
        `${conversation.accountId}:${conversation.id}`;

      if (
        seenConversationKeys.has(
          key
        )
      ) {
        continue;
      }

      seenConversationKeys.add(
        key
      );

      conversations.push(
        conversation
      );
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio conversation cursor",
        {
          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit conversation page",
      {
        pageNumber,

        pageSize:
          pageConversations.length,

        conversationsFound:
          conversations.length,

        hasMore:
          Boolean(cursor),

        accountsQueried,

        accountsFailed,

        failedAccounts:
          failedAccounts.slice(
            0,
            20
          ),

        skippedAccounts:
          skippedAccounts.slice(
            0,
            20
          ),
      }
    );
  } while (
    cursor &&
    pageNumber <
      MAX_CONVERSATION_PAGES_PER_SYNC
  );

  if (
    cursor &&
    pageNumber >=
      MAX_CONVERSATION_PAGES_PER_SYNC
  ) {
    logger.info(
      "Stopped Zernio Reddit conversation pagination at sync safety cap",
      {
        pageNumber,
        maxPages:
          MAX_CONVERSATION_PAGES_PER_SYNC,
        conversationsFound:
          conversations.length,
      }
    );
  }

  conversations.sort(
    (first, second) => {
      const firstTime =
        Date.parse(
          first.updatedTime ||
          first.lastMessageAt ||
          first.updatedAt ||
          ""
        ) || 0;

      const secondTime =
        Date.parse(
          second.updatedTime ||
          second.lastMessageAt ||
          second.updatedAt ||
          ""
        ) || 0;

      if (
        secondTime !==
        firstTime
      ) {
        return (
          secondTime -
          firstTime
        );
      }

      return String(
        first.id
      ).localeCompare(
        String(
          second.id
        )
      );
    }
  );

  const statusResults = {
    all: {
      conversationsFound:
        conversations.length,
      pageCount:
        pageNumber,
      accountsQueried,
      accountsFailed,
      failedAccounts:
        failedAccounts.slice(
          0,
          20
        ),
      skippedAccounts:
        skippedAccounts.slice(
          0,
          20
        ),
    },
  };

  logger.info(
    "Finished fetching all Zernio Reddit conversations",
    {
      conversationsFound:
        conversations.length,

      statusResults,
    }
  );

  return {
    conversations,
    statusResults,
  };
}


async function fetchAllConversationMessages(
  apiKey,
  conversation
) {
  const messages = [];

  const seenMessageIds =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;

  do {
    pageNumber += 1;

    const query =
      new URLSearchParams({
        accountId:
          String(
            conversation.accountId
          ),

        limit:
          String(PAGE_SIZE),

        // We only need the newest page during background synchronization.
        // Existing Firestore message documents are retained, so fetching the
        // newest page is enough to discover new replies without re-downloading
        // the entire Reddit thread history on every sync.
        sortOrder: "desc",
      });

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const conversationId =
      encodeURIComponent(
        String(
          conversation.id
        )
      );

    const response =
      await zernioGet(
        `/inbox/conversations/${conversationId}/messages?${query.toString()}`,
        apiKey
      );

    const pageMessages =
      Array.isArray(
        response.messages
      )
        ? response.messages
        : [];

    for (
      const message
      of pageMessages
    ) {
      if (
        !message ||
        !message.id ||
        seenMessageIds.has(
          message.id
        )
      ) {
        continue;
      }

      seenMessageIds.add(
        message.id
      );

      messages.push(message);
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(
        nextCursor
      )
    ) {
      logger.warn(
        "Stopping repeated Zernio message cursor",
        {
          conversationId:
            conversation.id,

          accountId:
            conversation.accountId,

          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(
        nextCursor
      );

      cursor =
        nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit message page",
      {
        conversationId:
          conversation.id,

        accountId:
          conversation.accountId,

        pageNumber,

        pageSize:
          pageMessages.length,

        messagesFound:
          messages.length,

        hasMore:
          Boolean(cursor),

        sortOrderApplied:
          response
            .sortOrderApplied ??
          null,
      }
    );
  } while (
    cursor &&
    pageNumber <
      MAX_MESSAGE_PAGES_PER_THREAD_SYNC
  );

  if (
    cursor &&
    pageNumber >=
      MAX_MESSAGE_PAGES_PER_THREAD_SYNC
  ) {
    logger.info(
      "Stopped Zernio Reddit message pagination at sync safety cap",
      {
        conversationId:
          conversation.id,
        accountId:
          conversation.accountId,
        pageNumber,
        maxPages:
          MAX_MESSAGE_PAGES_PER_THREAD_SYNC,
        messagesFetched:
          messages.length,
      }
    );
  }

  return messages;
}

function saveConversationMetadata({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  bulkWriter.set(
    chatRef,
    {
      ...buildZernioConversationData(
        conversation
      ),

      organisationId,

      workspaceId,

      connectedByUid:
        connectedByUid || null,
    },
    {
      merge: true,
    }
  );
}

function saveConversationAndMessages({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  messages,
  bulkWriter,
}) {
  const chatId =
    createDocumentId(
      conversation.accountId,
      conversation.id
    );

  const chatRef =
    workspaceRef
      .collection(
        "redditChats"
      )
      .doc(chatId);

  const reportedMessageCount =
    getConversationReportedMessageCount(
      conversation
    );

  /*
   * Background sync only downloads the newest message page. Never replace the
   * canonical conversation count with that partial page length. If Zernio's
   * conversation-list response reports a total count, use that authoritative
   * total; otherwise preserve the existing Firestore count.
   */
  const chatData = {
    ...buildZernioConversationData(
      conversation,
      reportedMessageCount >= 0
        ? reportedMessageCount
        : undefined
    ),

    messageHistorySyncedAt:
      FieldValue.serverTimestamp(),

    messageHistorySyncedActivityMs:
      getConversationActivityMs(
        conversation
      ),

    organisationId,

    workspaceId,

    connectedByUid:
      connectedByUid || null,
  };

  if (reportedMessageCount >= 0) {
    chatData.messageHistorySyncedMessageCount =
      reportedMessageCount;
  }

  bulkWriter.set(
    chatRef,
    chatData,
    {
      merge: true,
    }
  );

  for (
    const message
    of messages
  ) {
    const messageId =
      createDocumentId(
        conversation.accountId,
        conversation.id,
        message.id
      );

    const messageRef =
      chatRef
        .collection(
          "messages"
        )
        .doc(messageId);

    bulkWriter.set(
      messageRef,
      {
        ...message,

        provider:
          "zernio",

        platform:
          "reddit",

        organisationId,

        workspaceId,

        connectedByUid:
          connectedByUid || null,

        zernioAccountId:
          String(
            conversation.accountId
          ),

        zernioConversationId:
          String(
            conversation.id
          ),

        zernioMessageId:
          String(
            message.id
          ),

        syncedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }
}

async function processConversation({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  conversation,
  apiKey,
  bulkWriter,
  fetchMessages,
}) {
  // Always refresh metadata from the cheap conversation-list response.
  saveConversationMetadata({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    bulkWriter,
  });

  /*
   * Do not re-download every thread on every sync. Only new/changed/stale
   * conversations selected by this run are allowed to consume a per-thread
   * Zernio request.
   */
  if (!fetchMessages) {
    return 0;
  }

  const messages =
    await fetchAllConversationMessages(
      apiKey,
      conversation
    );

  saveConversationAndMessages({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    conversation,
    messages,
    bulkWriter,
  });

  return messages.length;
}

function normalizeRedditUsernameForOutreach(value) {
  return readString(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/user\//i, "")
    .replace(/^\/?u\//i, "")
    .replace(/^@/, "")
    .replace(/\/+$/, "")
    .trim();
}

function getTimestampMillis(value) {
  if (!value) return 0;

  if (typeof value.toMillis === "function") {
    try {
      return value.toMillis();
    } catch {
      return 0;
    }
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  const parsed = Date.parse(readString(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function getUtcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

function getCampaignMessageBody(campaignData) {
  return (
    readString(campaignData?.openerMessageBody) ||
    readString(campaignData?.openerMessage?.body)
  );
}

function readNestedString(value, keys) {
  if (!value || typeof value !== "object") return "";

  for (const key of keys) {
    const result = readString(value[key]);
    if (result) return result;
  }

  return "";
}

function getCampaignSelectionMode(campaignData) {
  const explicit =
    readString(campaignData?.selectionMode).toLowerCase();

  if (explicit === "flow" || explicit === "message") {
    return explicit;
  }

  // Backward compatibility for older campaigns.
  return readString(
    campaignData?.automationFlowId ||
    campaignData?.flowId
  )
    ? "flow"
    : "message";
}

function automationNodeById(steps, nodeId) {
  return (Array.isArray(steps) ? steps : []).find(
    (step) => readString(step?.id) === readString(nodeId)
  ) || null;
}

function automationOutgoingEdges(edges, nodeId) {
  return (Array.isArray(edges) ? edges : []).filter(
    (edge) => readString(edge?.from) === readString(nodeId)
  );
}

function automationNextNodeId(edges, nodeId, branchLabel = "") {
  const outgoing = automationOutgoingEdges(edges, nodeId);

  if (branchLabel) {
    const normalized = readString(branchLabel).toLowerCase();
    const matching = outgoing.find(
      (edge) =>
        readString(edge?.label).toLowerCase() === normalized
    );

    if (matching) {
      return readString(matching.to);
    }
  }

  return readString(outgoing[0]?.to);
}

function automationFirstResumeNode(flowData) {
  const steps = Array.isArray(flowData?.steps)
    ? flowData.steps
    : [];
  const edges = Array.isArray(flowData?.edges)
    ? flowData.edges
    : [];

  if (steps.length === 0) {
    return "";
  }

  const trigger =
    steps.find(
      (step) => readString(step?.id) === "trigger"
    ) ||
    steps.find(
      (step) => readString(step?.icon) === "trigger"
    );

  let firstNodeId = trigger
    ? automationNextNodeId(edges, trigger.id)
    : readString(steps[0]?.id);

  if (!firstNodeId) {
    return "";
  }

  /*
   * The campaign sender already sends the AI-generated first outreach message.
   * Resume AFTER that first message node so the Flow never duplicates it.
   */
  const firstNode = automationNodeById(steps, firstNodeId);
  if (
    firstNode &&
    (
      readString(firstNode.kind).toLowerCase() === "message" ||
      readString(firstNode.icon).toLowerCase() === "message"
    )
  ) {
    const afterFirstMessage =
      automationNextNodeId(edges, firstNodeId);

    if (afterFirstMessage) {
      return afterFirstMessage;
    }
  }

  return firstNodeId;
}

async function resolveCampaignAutomationFlow({
  workspaceRef,
  campaignData,
}) {
  if (getCampaignSelectionMode(campaignData) !== "flow") {
    return null;
  }

  const flowId = readString(
    campaignData?.automationFlowId ||
    campaignData?.flowId ||
    campaignData?.automation?.flowId
  );

  if (!flowId) {
    return null;
  }

  const snapshot =
    await workspaceRef
      .collection("AutomationFlows")
      .doc(flowId)
      .get();

  if (!snapshot.exists) {
    return null;
  }

  const data = snapshot.data() || {};
  const status = readString(data.status).toLowerCase();

  if (
    data.active === false &&
    ["disabled", "archived", "deleted"].includes(status)
  ) {
    return null;
  }

  return {
    ref: snapshot.ref,
    data,
  };
}

async function validateCampaignAutomationSelection({
  workspaceRef,
  campaignData,
}) {
  const mode = getCampaignSelectionMode(campaignData);

  if (mode === "message") {
    /*
     * Standalone Reddit outreach no longer requires a hand-written opener.
     * The first-touch message is generated per Lead from business + Reddit
     * context at send time.
     */
    return {
      ok: true,
      mode,
      reason: "",
    };
  }

  const flow = await resolveCampaignAutomationFlow({
    workspaceRef,
    campaignData,
  });

  if (!flow) {
    return {
      ok: false,
      mode,
      reason: "missing_or_disabled_automation_flow",
    };
  }

  const currentStepId =
    automationFirstResumeNode(flow.data || {});

  if (!currentStepId) {
    return {
      ok: false,
      mode,
      reason: "automation_flow_has_no_resume_step",
    };
  }

  return {
    ok: true,
    mode,
    flow,
    currentStepId,
  };
}

async function buildFlowExecutionForFirstOutreach({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  redditUsername,
  zernioResult,
}) {
  if (
    campaignData?.autoFollowUpsEnabled === false ||
    Number(campaignData?.automatedMessagesPerLead) === 1 ||
    campaignData?.manualFollowUps === true
  ) {
    return null;
  }

  if (getCampaignSelectionMode(campaignData) !== "flow") {
    // Standalone Message campaigns intentionally stop after the one DM.
    return null;
  }

  const flow = await resolveCampaignAutomationFlow({
    workspaceRef,
    campaignData,
  });

  if (!flow) {
    return null;
  }

  const flowData = flow.data || {};
  const currentStepId =
    automationFirstResumeNode(flowData);

  if (!currentStepId) {
    return null;
  }

  const executionId =
    createDocumentId(
      "automation",
      flow.ref.id,
      campaignRef.id,
      campaignLeadRef.id,
      zernioResult.conversationId
    );

  return {
    ref:
      workspaceRef
        .collection("FlowExecutions")
        .doc(executionId),
    data: {
      id: executionId,
      flowId: flow.ref.id,
      flowName:
        readString(flowData.name) ||
        readString(campaignData?.automationFlowName),
      campaignId: campaignRef.id,
      leadId: campaignLeadRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      zernioAccountId: accountId,
      zernioConversationId:
        zernioResult.conversationId,
      firstZernioMessageId:
        zernioResult.messageId || null,

      // Snapshot the Flow at the moment this prospect enters it.
      steps:
        Array.isArray(flowData.steps)
          ? flowData.steps
          : [],
      edges:
        Array.isArray(flowData.edges)
          ? flowData.edges
          : [],
      messageSelections:
        flowData.messageSelections &&
        typeof flowData.messageSelections === "object"
          ? flowData.messageSelections
          : {},

      currentStepId,
      status: "running",
      nextRunAtMs: Date.now(),
      lastOutboundAtMs:
        getTimestampMillis(zernioResult.sentAt) ||
        Date.now(),
      lastIncomingMessageId: null,
      lastIncomingText: null,
      createdAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
  };
}

function renderCampaignOutreachMessage({
  template,
  leadData,
}) {
  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  const businessContext =
    leadData.businessContext &&
    typeof leadData.businessContext === "object"
      ? leadData.businessContext
      : {};

  const variables = {
    username: redditUsername,
    pain_point:
      readString(leadData.signal) ||
      readString(leadData.whyTheyMatch),
    personalized_observation:
      readString(leadData.whyTheyMatch) ||
      readString(leadData.signal),
    offer:
      readNestedString(
        businessContext,
        ["offering", "offer", "description"]
      ),
    post_topic: readString(leadData.sourceTitle),
    post_title: readString(leadData.sourceTitle),
    post_excerpt: readString(leadData.sourceText),
    subreddit: readString(leadData.subreddit),
    comment_topic: readString(leadData.sourceTitle),
    comment_excerpt: readString(leadData.sourceText),
    thread_title: readString(leadData.sourceTitle),
    comment_context: readString(leadData.sourceText),
  };

  let message = readString(template);

  for (const [key, replacement] of Object.entries(variables)) {
    message = message.replace(
      new RegExp(`{{\\s*${key}\\s*}}`, "gi"),
      replacement
    );
  }

  const unresolvedVariables =
    message.match(/{{\s*[a-zA-Z0-9_.-]+\s*}}/g) || [];

  return {
    message: message.trim(),
    unresolvedVariables: Array.from(new Set(unresolvedVariables)),
  };
}

async function startZernioRedditConversation({
  accountId,
  apiKey,
  redditUsername,
  message,
}) {
  const response = await zernioPost(
    "/inbox/conversations",
    apiKey,
    {
      accountId,
      participantUsername: redditUsername,
      message,
    }
  );

  const responseData =
    response &&
    typeof response === "object" &&
    response.data &&
    typeof response.data === "object"
      ? response.data
      : response;

  const conversationId =
    readString(
      responseData?.conversationId ||
      responseData?.id
    );

  const messageId =
    readString(responseData?.messageId);

  if (!conversationId) {
    const error = new Error(
      "Zernio did not return a conversationId for the Reddit outreach send."
    );
    error.status = 502;
    error.sendStatusUnknown = true;
    throw error;
  }

  return {
    conversationId,
    messageId:
      messageId ||
      createDocumentId(
        accountId,
        redditUsername,
        message,
        Date.now()
      ),
    participantId: readString(responseData?.participantId),
    participantName: readString(responseData?.participantName),
    participantUsername:
      readString(responseData?.participantUsername) ||
      redditUsername,
    sentAt:
      readString(
        responseData?.sentAt ||
        responseData?.createdAt ||
        responseData?.updatedAt
      ),
  };
}

function isCampaignRunnable(campaignData) {
  const status =
    readString(campaignData.status).toLowerCase();

  return (
    status === "active" &&
    !campaignData.completedAt &&
    isRedditCampaignMetadata(campaignData) &&
    campaignData.active !== false &&
    campaignData.automationEnabled !== false &&
    campaignData.outreachEnabled !== false
  );
}

async function pauseCampaignForOutreach({
  campaignRef,
  reason,
  details,
}) {
  await campaignRef.set(
    {
      status: "paused",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      outreachPauseReason: reason,
      outreachPauseDetails:
        readString(details).slice(0, 2000),
      outreachPausedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

async function completeCampaignForOutreach({
  campaignRef,
  reason = "no_remaining_sendable_leads",
}) {
  await campaignRef.set(
    {
      status: "completed",
      active: false,
      automationEnabled: false,
      outreachEnabled: false,
      completionReason: reason,
      completedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
    },
    { merge: true }
  );
}


function isRedditAutopilotCampaign(
  campaignData
) {
  return campaignData?.autopilot !== false;
}

function isRedditCampaignMetadata(
  campaignData
) {
  const platform =
    readString(
      campaignData?.sourcePlatform ||
      campaignData?.platform ||
      campaignData?.source
    ).toLowerCase();

  // Legacy Reddit campaigns may not have platform metadata yet.
  return !platform || platform === "reddit";
}

function resolveRedditAutopilotWindow(
  campaignData,
  nowMs = Date.now()
) {
  const rawDurationDays =
    Number(
      campaignData?.durationDays ||
      campaignData?.acquisitionDurationDays ||
      REDDIT_AUTOPILOT_DURATION_DAYS
    );

  const durationDays =
    Math.max(
      1,
      Math.min(
        31,
        Number.isFinite(rawDurationDays)
          ? Math.floor(rawDurationDays)
          : REDDIT_AUTOPILOT_DURATION_DAYS
      )
    );

  const startMs =
    Math.max(
      0,
      Number(campaignData?.autopilotStartedAtMs) ||
      getTimestampMillis(campaignData?.autopilotStartedAt) ||
      getTimestampMillis(campaignData?.startedAt) ||
      getTimestampMillis(campaignData?.createdAt) ||
      nowMs
    );

  const endMs =
    Math.max(
      0,
      Number(campaignData?.autopilotEndsAtMs) ||
      getTimestampMillis(campaignData?.autopilotEndsAt) ||
      (
        startMs +
        durationDays * 24 * 60 * 60 * 1000
      )
    );

  return {
    durationDays,
    startMs,
    endMs,
    expired:
      endMs > 0 && nowMs >= endMs,
  };
}

async function ensureRedditAutopilotWindow({
  campaignRef,
  campaignData,
}) {
  if (!isRedditAutopilotCampaign(campaignData)) {
    return {
      autopilot: false,
      expired: false,
      durationDays: 0,
      startMs: 0,
      endMs: 0,
    };
  }

  const window =
    resolveRedditAutopilotWindow(
      campaignData
    );

  const patch = {
    source: "Reddit",
    sourcePlatform: "reddit",
    autopilot: true,
    durationDays:
      window.durationDays,
    autopilotStartedAtMs:
      window.startMs,
    autopilotEndsAtMs:
      window.endMs,
    automatedMessagesPerLead: 1,
    autoFollowUpsEnabled: false,
    manualFollowUps: true,
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  if (!window.expired) {
    patch.status = "active";
    patch.active = true;
    patch.automationEnabled = true;
    patch.outreachEnabled = true;
    patch.completionReason =
      FieldValue.delete();
    patch.completedAt =
      FieldValue.delete();
  }

  await campaignRef.set(
    patch,
    { merge: true }
  );

  Object.assign(
    campaignData,
    {
      autopilot: true,
      durationDays:
        window.durationDays,
      autopilotStartedAtMs:
        window.startMs,
      autopilotEndsAtMs:
        window.endMs,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      manualFollowUps: true,
      sourcePlatform: "reddit",
    }
  );

  if (window.expired) {
    await completeCampaignForOutreach({
      campaignRef,
      reason:
        "autopilot_window_ended",
    });
  }

  return {
    autopilot: true,
    ...window,
  };
}

async function requestCampaignRefill({
  campaignRef,
  progress,
  reason = "queue_exhausted",
}) {
  const nowMs = Date.now();

  await campaignRef.set(
    {
      source: "Reddit",
      sourcePlatform: "reddit",
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      autopilot: true,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      manualFollowUps: true,
      needsRefill: true,
      refillReason: reason,
      refillRequestedAt:
        FieldValue.serverTimestamp(),
      refillRequestedAtMs:
        nowMs,
      nextRefillEligibleAtMs:
        nowMs,
      nextOutreachAtMs:
        nowMs + REDDIT_REFILL_RETRY_MS,
      refillQueueSnapshot: {
        total:
          Number(progress?.total || 0),
        pending:
          Number(progress?.pending || 0),
        inProgress:
          Number(progress?.inProgress || 0),
        terminal:
          Number(progress?.terminal || 0),
        blocked:
          Number(progress?.blocked || 0),
      },
      completionReason:
        FieldValue.delete(),
      completedAt:
        FieldValue.delete(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
}

function campaignQueueIsExhausted(
  progress
) {
  return (
    Number(progress?.pending || 0) === 0 &&
    Number(progress?.inProgress || 0) === 0 &&
    Number(progress?.blocked || 0) === 0
  );
}

async function handleExhaustedCampaignQueue({
  campaignRef,
  campaignData,
  progress,
}) {
  if (isRedditAutopilotCampaign(campaignData)) {
    await requestCampaignRefill({
      campaignRef,
      progress,
      reason:
        "no_remaining_sendable_leads",
    });

    return {
      completed: false,
      needsRefill: true,
      reason: "refill_requested",
    };
  }

  await completeCampaignForOutreach({
    campaignRef,
  });

  return {
    completed: true,
    needsRefill: false,
    reason: "campaign_completed",
  };
}

async function repairPrematurelyCompletedRedditCampaigns(
  workspaceRef
) {
  let snapshot;

  try {
    snapshot =
      await workspaceRef
        .collection("Campaigns")
        .where(
          "completionReason",
          "==",
          "no_remaining_sendable_leads"
        )
        .limit(10)
        .get();
  } catch (error) {
    logger.warn(
      "Could not scan prematurely completed Reddit campaigns",
      {
        workspacePath:
          workspaceRef.path,
        error:
          getErrorMessage(error),
      }
    );
    return;
  }

  for (const campaignDocument of snapshot.docs) {
    const data =
      campaignDocument.data() || {};

    if (!isRedditCampaignMetadata(data)) {
      continue;
    }

    const oneLead =
      await campaignDocument.ref
        .collection("Leads")
        .limit(1)
        .get();

    const looksReddit =
      oneLead.empty ||
      oneLead.docs.some((document) => {
        const lead = document.data() || {};
        return (
          readString(lead.platform).toLowerCase() === "reddit" ||
          Boolean(
            readString(
              lead.redditUsername ||
              lead.username
            )
          )
        );
      });

    if (!looksReddit) {
      continue;
    }

    const window =
      resolveRedditAutopilotWindow(data);

    if (window.expired) {
      continue;
    }

    await campaignDocument.ref.set(
      {
        source: "Reddit",
        sourcePlatform: "reddit",
        autopilot: true,
        durationDays:
          window.durationDays,
        autopilotStartedAtMs:
          window.startMs,
        autopilotEndsAtMs:
          window.endMs,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        manualFollowUps: true,
        status: "active",
        active: true,
        automationEnabled: true,
        outreachEnabled: true,
        needsRefill: true,
        refillReason:
          "repair_premature_completion",
        refillRequestedAt:
          FieldValue.serverTimestamp(),
        refillRequestedAtMs:
          Date.now(),
        completionReason:
          FieldValue.delete(),
        completedAt:
          FieldValue.delete(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  }
}

async function loadRunnableCampaigns(
  workspaceRef,
  requestedCampaignId = ""
) {
  const campaignId =
    readString(
      requestedCampaignId
    );

  /*
   * A manual "Run" action should target the exact campaign the user resumed.
   * Scheduled runs omit campaignId and keep the normal fair workspace scan.
   */
  if (campaignId) {
    const campaignSnapshot =
      await workspaceRef
        .collection("Campaigns")
        .doc(campaignId)
        .get();

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return [];
    }

    return [
      campaignSnapshot,
    ];
  }

  const snapshot =
    await workspaceRef
      .collection("Campaigns")
      .where("status", "==", "active")
      .limit(25)
      .get();

  return snapshot.docs
    .filter((campaignDocument) =>
      isCampaignRunnable(
        campaignDocument.data() || {}
      )
    )
    .sort((first, second) => {
      const firstLast =
        getTimestampMillis(
          (first.data() || {}).lastOutreachAt
        );
      const secondLast =
        getTimestampMillis(
          (second.data() || {}).lastOutreachAt
        );

      if (firstLast !== secondLast) {
        return firstLast - secondLast;
      }

      return first.id.localeCompare(second.id);
    });
}

function isLeadEligibleForFirstOutreach(data) {
  /*
   * Permanent duplicate-protection first. Even if a frontend or campaign
   * reset accidentally writes outreachStatus back to not_started, any
   * evidence of a previous successful send keeps this Reddit prospect
   * ineligible for another first-contact DM.
   */
  if (
    data?.everContactedAt ||
    data?.outreachSentAt ||
    data?.zernioConversationId ||
    data?.zernioMessageId
  ) {
    return false;
  }

  const outreachStatus =
    readString(data?.outreachStatus).toLowerCase();

  return (
    !outreachStatus ||
    outreachStatus === "not_started"
  );
}

function isWorkspaceRedditLeadEligibleForAutopilot(
  data,
  campaignId = REDDIT_AUTOPILOT_CAMPAIGN_ID
) {
  const platform =
    readString(
      data?.platform ||
      data?.sourcePlatform ||
      data?.source
    ).toLowerCase();

  const redditUsername =
    normalizeRedditUsernameForOutreach(
      data?.redditUsername ||
      data?.username
    );

  const status =
    readString(
      data?.status
    ).toLowerCase();

  const existingCampaignId =
    readString(
      data?.campaignId
    );

  if (
    data?.excluded === true ||
    data?.excludedFromOutreach === true ||
    status === "excluded" ||
    status === "do_not_contact"
  ) {
    return false;
  }

  if (
    platform &&
    platform !== "reddit"
  ) {
    return false;
  }

  if (!redditUsername) {
    return false;
  }

  if (
    existingCampaignId &&
    existingCampaignId !== campaignId
  ) {
    return false;
  }

  return isLeadEligibleForFirstOutreach(
    data
  );
}

async function queueExistingWorkspaceRedditLeads({
  workspaceRef,
  campaignRef,
}) {
  const snapshot =
    await workspaceRef
      .collection("Leads")
      .limit(
        REDDIT_AUTOPILOT_BOOTSTRAP_LEAD_LIMIT
      )
      .get();

  const candidates =
    snapshot.docs
      .filter((document) =>
        isWorkspaceRedditLeadEligibleForAutopilot(
          document.data() || {},
          campaignRef.id
        )
      )
      .sort((first, second) =>
        Number((second.data() || {}).matchScore || 0) -
        Number((first.data() || {}).matchScore || 0)
      );

  if (!candidates.length) {
    return {
      queued: 0,
      totalCampaignLeads: 0,
    };
  }

  const writer = db.bulkWriter();
  let queued = 0;

  writer.onWriteError(
    (error) =>
      error.failedAttempts < 2
  );

  for (const leadDocument of candidates) {
    const leadData =
      leadDocument.data() || {};

    const campaignLeadRef =
      campaignRef
        .collection("Leads")
        .doc(leadDocument.id);

    writer.set(
      campaignLeadRef,
      {
        ...leadData,
        campaignId:
          campaignRef.id,
        sourceLeadId:
          leadDocument.id,
        platform: "reddit",
        sourcePlatform: "reddit",
        outreachStatus: "not_started",
        autopilotQueuedAt:
          FieldValue.serverTimestamp(),
        automatedOpenerOnly: true,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        manualFollowUps: true,
        requiresHumanFollowUp: true,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    writer.set(
      leadDocument.ref,
      {
        campaignId:
          campaignRef.id,
        platform: "reddit",
        sourcePlatform: "reddit",
        automatedOpenerOnly: true,
        automatedMessagesPerLead: 1,
        autoFollowUpsEnabled: false,
        manualFollowUps: true,
        requiresHumanFollowUp: true,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    queued += 1;
  }

  await writer.close();

  const campaignLeadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  return {
    queued,
    totalCampaignLeads:
      campaignLeadsSnapshot.size,
  };
}

function resolveWorkspaceAutopilotStartMs(
  workspaceData,
  existingCampaignData
) {
  const workspaceAutopilot =
    readPlainObject(
      workspaceData?.acquisitionAutopilot
    );

  const existingWindow =
    resolveRedditAutopilotWindow(
      existingCampaignData || {}
    );

  const workspaceStartMs =
    Math.max(
      0,
      Number(workspaceAutopilot.startedAtMs) ||
      getTimestampMillis(workspaceAutopilot.startedAt)
    );

  const workspaceEndMs =
    Math.max(
      0,
      Number(workspaceAutopilot.endsAtMs) ||
      getTimestampMillis(workspaceAutopilot.endsAt)
    );

  const nowMs = Date.now();

  // Reuse a still-live workspace acquisition window when one exists.
  if (
    workspaceStartMs > 0 &&
    workspaceEndMs > nowMs
  ) {
    return {
      startMs: workspaceStartMs,
      endMs: workspaceEndMs,
    };
  }

  // Reuse a still-live Reddit autopilot window if this deterministic campaign
  // already existed and was merely paused/stopped.
  if (
    existingCampaignData &&
    existingWindow.endMs > nowMs
  ) {
    return {
      startMs: existingWindow.startMs,
      endMs: existingWindow.endMs,
    };
  }

  return {
    startMs: nowMs,
    endMs:
      nowMs + REDDIT_AUTOPILOT_DURATION_MS,
  };
}

async function ensureRedditDirectOutreachAutopilotCampaign({
  workspaceRef,
  workspaceData,
}) {
  const campaignRef =
    workspaceRef
      .collection("Campaigns")
      .doc(
        REDDIT_AUTOPILOT_CAMPAIGN_ID
      );

  const existingSnapshot =
    await campaignRef.get();

  const existingCampaignData =
    existingSnapshot.exists
      ? existingSnapshot.data() || {}
      : {};

  const window =
    resolveWorkspaceAutopilotStartMs(
      workspaceData,
      existingSnapshot.exists
        ? existingCampaignData
        : null
    );

  const createPayload =
    existingSnapshot.exists
      ? {}
      : {
          createdAt:
            FieldValue.serverTimestamp(),
          sent: 0,
          dmsSent: 0,
          replies: 0,
          interested: 0,
          positiveReplies: 0,
          meetings: 0,
        };

  await campaignRef.set(
    {
      ...createPayload,
      id:
        campaignRef.id,
      campaignId:
        campaignRef.id,
      name:
        "Bantico Reddit Autopilot",
      description:
        "Automatic first-touch Reddit outreach from qualified workspace leads.",
      source: "Reddit",
      sourcePlatform: "reddit",
      platform: "reddit",
      channel: "reddit",
      campaignType: "outreach",
      campaignMode:
        "reddit_customer_acquisition",
      selectionMode: "message",
      status: "active",
      active: true,
      automationEnabled: true,
      outreachEnabled: true,
      autopilot: true,
      durationDays:
        REDDIT_AUTOPILOT_DURATION_DAYS,
      autopilotStartedAtMs:
        window.startMs,
      autopilotEndsAtMs:
        window.endMs,
      startedAt:
        existingCampaignData.startedAt ||
        FieldValue.serverTimestamp(),
      automatedOpenerOnly: true,
      automatedMessagesPerLead: 1,
      autoFollowUpsEnabled: false,
      manualFollowUps: true,
      needsRefill: false,
      refillInProgress: false,
      completionReason:
        FieldValue.delete(),
      completedAt:
        FieldValue.delete(),
      outreachPauseReason:
        FieldValue.delete(),
      outreachPauseDetails:
        FieldValue.delete(),
      outreachPausedAt:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const queueResult =
    await queueExistingWorkspaceRedditLeads({
      workspaceRef,
      campaignRef,
    });

  const needsRefill =
    queueResult.totalCampaignLeads === 0;

  await campaignRef.set(
    {
      targetedLeads:
        queueResult.totalCampaignLeads,
      leadsFound:
        queueResult.totalCampaignLeads,
      leads:
        queueResult.totalCampaignLeads,
      needsRefill,
      refillReason:
        needsRefill
          ? "autopilot_bootstrap_empty"
          : FieldValue.delete(),
      refillRequestedAt:
        needsRefill
          ? FieldValue.serverTimestamp()
          : FieldValue.delete(),
      refillRequestedAtMs:
        needsRefill
          ? Date.now()
          : FieldValue.delete(),
      nextRefillEligibleAtMs:
        needsRefill
          ? Date.now()
          : FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  const snapshot =
    await campaignRef.get();

  logger.info(
    "Ensured Reddit direct-outreach autopilot campaign",
    {
      workspacePath:
        workspaceRef.path,
      campaignId:
        campaignRef.id,
      queuedExistingLeads:
        queueResult.queued,
      totalCampaignLeads:
        queueResult.totalCampaignLeads,
      needsRefill,
    }
  );

  return {
    campaignRef,
    campaignDocument:
      snapshot,
    queuedExistingLeads:
      queueResult.queued,
    totalCampaignLeads:
      queueResult.totalCampaignLeads,
    needsRefill,
  };
}

function getSelectedCampaignLeadIds(campaignData) {
  const raw = Array.isArray(campaignData?.selectedLeadIds)
    ? campaignData.selectedLeadIds
    : [];

  return Array.from(
    new Set(
      raw
        .map((value) => readString(value))
        .filter(Boolean)
    )
  );
}

function getCampaignLeadOutreachState(
  data,
  nowMs = Date.now()
) {
  const outreachStatus =
    readString(
      data?.outreachStatus
    ).toLowerCase();

  if (
    !outreachStatus ||
    outreachStatus === "not_started" ||
    outreachStatus === "rate_limited"
  ) {
    return "pending";
  }

  /*
   * If a previous function invocation died after claiming a Lead, allow that
   * campaign Lead back into the queue once its lease expires.
   */
  if (outreachStatus === "sending") {
    const leaseExpiresAtMs =
      Math.max(
        0,
        Number(
          data?.outreachLeaseExpiresAtMs
        ) || 0
      );

    return (
      leaseExpiresAtMs > 0 &&
      leaseExpiresAtMs <= nowMs
    )
      ? "pending"
      : "in_progress";
  }

  if (
    [
      "sent",
      "replied",
      "interested",
      "failed",
      "skipped",
    ].includes(outreachStatus)
  ) {
    return "terminal";
  }

  /*
   * send_unknown / rate_limited / send_blocked and any future unknown state
   * are deliberately non-terminal. Those states must not make the campaign
   * look completed.
   */
  return "blocked";
}

function isCampaignLeadEligibleForOutreach(
  data
) {
  return (
    getCampaignLeadOutreachState(
      data
    ) === "pending"
  );
}

async function loadCampaignLeadProgress(
  campaignRef
) {
  const snapshot =
    await campaignRef
      .collection("Leads")
      .get();

  const progress = {
    total: snapshot.size,
    pending: 0,
    inProgress: 0,
    terminal: 0,
    blocked: 0,
  };

  for (const document of snapshot.docs) {
    const state =
      getCampaignLeadOutreachState(
        document.data() || {}
      );

    if (state === "pending") {
      progress.pending += 1;
    } else if (state === "in_progress") {
      progress.inProgress += 1;
    } else if (state === "terminal") {
      progress.terminal += 1;
    } else {
      progress.blocked += 1;
    }
  }

  return progress;
}

function isCampaignOutreachComplete(
  progress
) {
  return (
    progress.total > 0 &&
    progress.pending === 0 &&
    progress.inProgress === 0 &&
    progress.blocked === 0
  );
}

async function loadCampaignLeadCandidates(
  workspaceRef,
  campaignRef
) {
  /*
   * SOURCE OF TRUTH:
   *
   * /Organisation/{organisationId}
   *   /WorkSpace/{workspaceId}
   *     /Campaigns/{campaignId}
   *       /Leads/{leadId}
   *
   * Every campaign-local Lead is inspected. We intentionally do NOT slice
   * selectedLeadIds and do NOT limit this collection to the first 50 docs.
   * A campaign therefore cannot be marked complete while later list members
   * still have outreachStatus="not_started".
   */
  const campaignLeadsSnapshot =
    await campaignRef
      .collection("Leads")
      .get();

  if (!campaignLeadsSnapshot.empty) {
    return campaignLeadsSnapshot.docs
      .filter((document) =>
        isCampaignLeadEligibleForOutreach(
          document.data() || {}
        )
      )
      .map((document) => ({
        ref: document.ref,
        score:
          Number(
            (document.data() || {})
              .matchScore
          ) || 0,
      }))
      .sort(
        (first, second) =>
          second.score - first.score
      )
      .map(
        (candidate) =>
          candidate.ref
      );
  }

  /*
   * Legacy fallback only for old campaigns that pre-date Campaigns/{id}/Leads.
   * New campaigns never use this path.
   */
  const workspaceSnapshot =
    await workspaceRef
      .collection("Leads")
      .where(
        "campaignId",
        "==",
        campaignRef.id
      )
      .get();

  return workspaceSnapshot.docs
    .filter((document) =>
      isLeadEligibleForFirstOutreach(
        document.data() || {}
      )
    )
    .map((document) => ({
      ref:
        campaignRef
          .collection("Leads")
          .doc(document.id),
      score:
        Number(
          (document.data() || {})
            .matchScore
        ) || 0,
    }))
    .sort(
      (first, second) =>
        second.score - first.score
    )
    .map(
      (candidate) =>
        candidate.ref
    );
}

async function claimCampaignLeadForOutreach({
  workspaceRef,
  campaignRef,
  campaignLeadRef,
  accountId,
}) {
  const mainLeadRef =
    workspaceRef
      .collection("Leads")
      .doc(campaignLeadRef.id);

  const dayKey = getUtcDayKey();

  const usageRef =
    workspaceRef
      .collection("outreachUsage")
      .doc(
        createDocumentId(
          "reddit",
          accountId,
          dayKey
        )
      );

  const leaseId =
    createDocumentId(
      "outreach-lease",
      campaignRef.id,
      campaignLeadRef.id,
      Date.now(),
      Math.random()
    );

  const leaseExpiresAtMs =
    Date.now() + OUTREACH_LEASE_MS;

  return db.runTransaction(async (transaction) => {
    const [
      campaignSnapshot,
      mainLeadSnapshot,
      campaignLeadSnapshot,
      usageSnapshot,
    ] = await Promise.all([
      transaction.get(campaignRef),
      transaction.get(mainLeadRef),
      transaction.get(campaignLeadRef),
      transaction.get(usageRef),
    ]);

    if (
      !campaignSnapshot.exists ||
      !isCampaignRunnable(
        campaignSnapshot.data() || {}
      )
    ) {
      return {
        claimed: false,
        reason: "campaign_not_active",
      };
    }

    if (!campaignLeadSnapshot.exists) {
      return {
        claimed: false,
        reason: "campaign_lead_not_found",
      };
    }

    const campaignLeadData =
      campaignLeadSnapshot.data() || {};

    if (
      !isCampaignLeadEligibleForOutreach(
        campaignLeadData
      )
    ) {
      return {
        claimed: false,
        reason: "lead_already_processed",
      };
    }

    /*
     * The campaign-local Lead is the queue item. The workspace Lead is only
     * the canonical mirror. If it is missing, recreate the mirror from the
     * campaign Lead instead of silently dropping this list member.
     */
    const mainLeadData =
      mainLeadSnapshot.exists
        ? mainLeadSnapshot.data() || {}
        : {
            ...campaignLeadData,
            campaignId:
              campaignRef.id,
          };

    if (!mainLeadSnapshot.exists) {
      transaction.set(
        mainLeadRef,
        {
          ...campaignLeadData,
          campaignId:
            campaignRef.id,
          outreachStatus:
            "not_started",
          sourceLeadId:
            campaignLeadRef.id,
          createdAt:
            campaignLeadData.createdAt ||
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } else if (
      readString(
        mainLeadData.campaignId
      ) !== campaignRef.id
    ) {
      transaction.set(
        mainLeadRef,
        {
          campaignId:
            campaignRef.id,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    }

    const usageData =
      usageSnapshot.exists
        ? usageSnapshot.data() || {}
        : {};

    const sentCount =
      Math.max(
        0,
        Number(usageData.sentCount) || 0
      );

    const reservedCount =
      Math.max(
        0,
        Number(usageData.reservedCount) || 0
      );

    if (
      sentCount + reservedCount >=
      REDDIT_OUTBOUND_DAILY_LIMIT
    ) {
      return {
        claimed: false,
        reason: "daily_limit_reached",
        sentCount,
        reservedCount,
      };
    }

    const leasePayload = {
      outreachStatus: "sending",
      outreachLeaseId: leaseId,
      outreachLeaseExpiresAtMs:
        leaseExpiresAtMs,
      outreachStartedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    };

    transaction.set(
      mainLeadRef,
      leasePayload,
      { merge: true }
    );

    transaction.set(
      campaignLeadRef,
      {
        ...(campaignLeadSnapshot.exists
          ? {}
          : {
              ...mainLeadData,
              campaignId: campaignRef.id,
              outreachStatus: "not_started",
            }),
        ...leasePayload,
      },
      { merge: true }
    );

    transaction.set(
      usageRef,
      {
        provider: "zernio",
        platform: "reddit",
        accountId,
        dayKey,
        dailyLimit:
          REDDIT_OUTBOUND_DAILY_LIMIT,
        reservedCount:
          reservedCount + 1,
        sentCount,
        updatedAt:
          FieldValue.serverTimestamp(),
        createdAt:
          usageSnapshot.exists
            ? usageData.createdAt ||
              FieldValue.serverTimestamp()
            : FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      claimed: true,
      leaseId,
      usageRef,
      mainLeadRef,
      mainLeadData,
      campaignLeadData:
        campaignLeadSnapshot.exists
          ? campaignLeadData
          : mainLeadData,
    };
  });
}

async function releaseOutreachReservation({
  usageRef,
  success,
}) {
  if (!usageRef) return;

  await db.runTransaction(async (transaction) => {
    const snapshot =
      await transaction.get(usageRef);

    if (!snapshot.exists) return;

    const data = snapshot.data() || {};

    const reservedCount =
      Math.max(
        0,
        Number(data.reservedCount) || 0
      );

    const sentCount =
      Math.max(
        0,
        Number(data.sentCount) || 0
      );

    const failedCount =
      Math.max(
        0,
        Number(data.failedCount) || 0
      );

    transaction.set(
      usageRef,
      {
        reservedCount:
          Math.max(0, reservedCount - 1),
        sentCount:
          success
            ? sentCount + 1
            : sentCount,
        failedCount:
          success
            ? failedCount
            : failedCount + 1,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

async function markOutreachSuccess({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  accountId,
  redditUsername,
  message,
  messageMeta = null,
  zernioResult,
}) {
  const outreachRef =
    campaignRef
      .collection("Outreach")
      .doc(campaignLeadRef.id);

  /*
   * Store the same successful send in the canonical Inbox structure
   * immediately. The normal Zernio sync later reuses these deterministic
   * IDs and merges the authoritative conversation/message data into them.
   */
  const redditChatId =
    createDocumentId(
      accountId,
      zernioResult.conversationId
    );

  const redditChatRef =
    workspaceRef
      .collection("redditChats")
      .doc(redditChatId);

  const redditMessageId =
    createDocumentId(
      accountId,
      zernioResult.conversationId,
      zernioResult.messageId
    );

  const redditMessageRef =
    redditChatRef
      .collection("messages")
      .doc(redditMessageId);

  const sentAt =
    zernioResult.sentAt ||
    FieldValue.serverTimestamp();

  const batch = db.batch();

  /*
   * FLOW vs MESSAGE:
   * - Flow campaign: first DM starts a FlowExecution and automation continues.
   * - Message campaign: only this standalone DM is sent; no FlowExecution.
   */
  const flowExecution =
    await buildFlowExecutionForFirstOutreach({
      workspaceRef,
      campaignRef,
      campaignData: campaignData || {},
      campaignLeadRef,
      accountId,
      redditUsername,
      zernioResult,
    });

  if (flowExecution) {
    batch.set(
      flowExecution.ref,
      flowExecution.data,
      { merge: true }
    );
  }

  const successPayload = {
    outreachStatus: "sent",
    provider: "zernio",
    platform: "reddit",
    zernioAccountId: accountId,
    zernioConversationId:
      zernioResult.conversationId,
    zernioMessageId:
      zernioResult.messageId,
    outreachMessage: message,
    outreachMessageSource:
      readString(
        messageMeta?.source
      ) || "unknown",
    outreachMessageModel:
      readString(
        messageMeta?.model
      ) || null,
    outreachMessageEvidenceUsed:
      Array.isArray(
        messageMeta?.evidenceUsed
      )
        ? messageMeta.evidenceUsed
            .map((item) =>
              readString(item)
            )
            .filter(Boolean)
            .slice(0, 4)
        : [],
    outreachSentAt:
      FieldValue.serverTimestamp(),
    everContactedAt:
      FieldValue.serverTimestamp(),
    everContactedCampaignId:
      campaignRef.id,
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  // 1. Main workspace Lead.
  batch.set(
    mainLeadRef,
    successPayload,
    { merge: true }
  );

  // 2. Campaign-local Lead snapshot.
  batch.set(
    campaignLeadRef,
    successPayload,
    { merge: true }
  );

  // 3. Campaign audit/outreach record.
  batch.set(
    outreachRef,
    {
      leadId: campaignLeadRef.id,
      campaignId: campaignRef.id,
      redditUsername,
      provider: "zernio",
      platform: "reddit",
      accountId,
      message,
      status: "sent",
      selectionMode:
        getCampaignSelectionMode(campaignData || {}),
      automationFlowId:
        getCampaignSelectionMode(campaignData || {}) === "flow"
          ? readString(campaignData?.automationFlowId)
          : "",
      flowExecutionCreated:
        Boolean(flowExecution),
      zernioConversationId:
        zernioResult.conversationId,
      zernioMessageId:
        zernioResult.messageId,
      participantId:
        zernioResult.participantId || null,
      participantName:
        zernioResult.participantName || null,
      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,
      sentAt,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 4. Canonical Reddit Inbox conversation.
  batch.set(
    redditChatRef,
    {
      provider: "zernio",
      platform: "reddit",

      zernioAccountId:
        accountId,

      zernioConversationId:
        zernioResult.conversationId,

      participantId:
        zernioResult.participantId ||
        null,

      participantName:
        zernioResult.participantName ||
        redditUsername,

      participantUsername:
        zernioResult.participantUsername ||
        redditUsername,

      lastMessage:
        message,

      lastMessageAt:
        sentAt,

      lastMessageTimestamp:
        sentAt,

      lastMessageDirection:
        "outgoing",

      lastOutgoingMessageAt:
        sentAt,

      lastOutgoingMessage:
        message,

      messageCount:
        FieldValue.increment(1),

      needsReply:
        false,

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 5. Canonical Reddit Inbox outgoing message.
  batch.set(
    redditMessageRef,
    {
      id:
        zernioResult.messageId,

      zernioMessageId:
        zernioResult.messageId,

      zernioConversationId:
        zernioResult.conversationId,

      zernioAccountId:
        accountId,

      provider:
        "zernio",

      platform:
        "reddit",

      message,

      text:
        message,

      body:
        message,

      direction:
        "outgoing",

      isIncoming:
        false,

      incoming:
        false,

      isMine:
        true,

      fromMe:
        true,

      sentAt,

      createdAt:
        sentAt,

      source:
        "campaign_outreach",

      campaignId:
        campaignRef.id,

      leadId:
        campaignLeadRef.id,

      syncedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  // 6. Campaign aggregate counters.
  batch.set(
    campaignRef,
    {
      sent:
        FieldValue.increment(1),
      dmsSent:
        FieldValue.increment(1),
      lastOutreachAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: true,
  });
}

async function markOutreachFailure({
  campaignRef,
  campaignLeadRef,
  mainLeadRef,
  usageRef,
  error,
  status,
  pauseCampaign,
}) {
  const errorMessage =
    getErrorMessage(error).slice(0, 2000);

  const payload = {
    outreachStatus: status,
    outreachError: errorMessage,
    outreachFailedAt:
      FieldValue.serverTimestamp(),
    outreachLeaseId:
      FieldValue.delete(),
    outreachLeaseExpiresAtMs:
      FieldValue.delete(),
    updatedAt:
      FieldValue.serverTimestamp(),
  };

  const batch = db.batch();

  batch.set(
    mainLeadRef,
    payload,
    { merge: true }
  );

  batch.set(
    campaignLeadRef,
    payload,
    { merge: true }
  );

  await batch.commit();

  await releaseOutreachReservation({
    usageRef,
    success: false,
  });

  if (pauseCampaign) {
    await pauseCampaignForOutreach({
      campaignRef,
      reason: status,
      details: errorMessage,
    });
  }
}

function classifyZernioOutreachFailure(error) {
  const status =
    Number(error?.status) || 0;

  const message =
    getErrorMessage(error).toLowerCase();

  /*
   * Transient/ambiguous delivery failures belong to the individual Lead.
   * They must NOT switch the entire campaign parent document to "paused".
   *
   * send_unknown stays blocked for that Lead so Bantico never blindly
   * duplicates a message whose delivery result is uncertain.
   */
  if (
    error?.sendStatusUnknown ||
    error?.name === "AbortError" ||
    message.includes("timeout") ||
    message.includes("fetch failed") ||
    message.includes("socket")
  ) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  /*
   * A provider rate limit is temporary. Keep the campaign active and let the
   * same Lead become eligible again on the next 30-minute campaign run.
   */
  if (status === 429) {
    return {
      leadStatus: "rate_limited",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  /*
   * Authentication/authorization failures affect the whole connected Reddit
   * account, so these remain genuine campaign-level pause conditions.
   */
  if (
    status === 401 ||
    status === 403
  ) {
    return {
      leadStatus: "send_blocked",
      pauseCampaign: true,
      stopRun: true,
    };
  }

  if (
    status === 400 ||
    status === 404 ||
    status === 422
  ) {
    return {
      leadStatus: "failed",
      pauseCampaign: false,
      stopRun: false,
    };
  }

  if (status >= 500) {
    return {
      leadStatus: "send_unknown",
      pauseCampaign: false,
      stopRun: true,
    };
  }

  return {
    leadStatus: "failed",
    pauseCampaign: false,
    stopRun: false,
  };
}

async function processCampaignOutreachCandidate({
  workspaceRef,
  campaignRef,
  campaignData,
  campaignLeadRef,
  accountId,
  apiKey,
  openAiApiKey,
  workspaceData,
}) {
  const claimed =
    await claimCampaignLeadForOutreach({
      workspaceRef,
      campaignRef,
      campaignLeadRef,
      accountId,
    });

  if (!claimed.claimed) {
    return {
      sent: false,
      skipped: true,
      reason:
        claimed.reason || "not_claimed",
    };
  }

  const leadData = {
    ...claimed.campaignLeadData,
    ...claimed.mainLeadData,
  };

  const redditUsername =
    normalizeRedditUsernameForOutreach(
      leadData.redditUsername ||
      leadData.username
    );

  if (!redditUsername) {
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error:
        new Error(
          "The Lead does not contain a Reddit username."
        ),
      status: "failed",
      pauseCampaign: false,
    });

    return {
      sent: false,
      skipped: true,
      reason: "missing_reddit_username",
    };
  }

  let messageResult;

  try {
    messageResult =
      await resolveRedditFirstTouchMessage({
        openAiApiKey,
        workspaceData,
        campaignData,
        leadData,
      });
  } catch (error) {
    /*
     * No message has been sent, so return this Lead to not_started instead of
     * permanently burning it. A later scheduler run can retry generation.
     */
    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error,
      status: "not_started",
      pauseCampaign: false,
    });

    return {
      sent: false,
      failed: true,
      retryable: true,
      reason:
        "message_generation_failed",
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      error:
        getErrorMessage(error),
    };
  }

  try {
    const zernioResult =
      await startZernioRedditConversation({
        accountId,
        apiKey,
        redditUsername,
        message:
          messageResult.message,
      });

    await markOutreachSuccess({
      workspaceRef,
      campaignRef,
      campaignData,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      accountId,
      redditUsername,
      message:
        messageResult.message,
      messageMeta:
        messageResult,
      zernioResult,
    });

    logger.info(
      "Bantico sent Reddit campaign outreach",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        conversationId:
          zernioResult.conversationId,
        messageId:
          zernioResult.messageId,
      }
    );

    return {
      sent: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      conversationId:
        zernioResult.conversationId,
      messageId:
        zernioResult.messageId,
    };
  } catch (error) {
    const classification =
      classifyZernioOutreachFailure(error);

    logger.error(
      "Bantico Reddit campaign outreach failed",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        leadId:
          campaignLeadRef.id,
        redditUsername,
        accountId,
        status:
          Number(error?.status) || 0,
        leadStatus:
          classification.leadStatus,
        pauseCampaign:
          classification.pauseCampaign,
        error:
          getErrorMessage(error),
      }
    );

    await markOutreachFailure({
      campaignRef,
      campaignLeadRef,
      mainLeadRef:
        claimed.mainLeadRef,
      usageRef:
        claimed.usageRef,
      error,
      status:
        classification.leadStatus,
      pauseCampaign:
        classification.pauseCampaign,
    });

    return {
      sent: false,
      failed: true,
      campaignId:
        campaignRef.id,
      leadId:
        campaignLeadRef.id,
      redditUsername,
      status:
        classification.leadStatus,
      paused:
        classification.pauseCampaign,
      stopRun:
        classification.stopRun === true,
      error:
        getErrorMessage(error),
    };
  }
}

function getMostRecentCampaignOutreachAtMs(campaigns) {
  return campaigns.reduce((latest, campaignDocument) => {
    const data = campaignDocument?.data?.() || {};
    return Math.max(
      latest,
      getTimestampMillis(data.lastOutreachAt)
    );
  }, 0);
}

function getRedditSuccessfulSendCadenceWaitMs(
  campaigns,
  nowMs = Date.now()
) {
  const lastSuccessAtMs =
    getMostRecentCampaignOutreachAtMs(campaigns);

  if (!lastSuccessAtMs) {
    return 0;
  }

  return Math.max(
    0,
    REDDIT_OUTREACH_MIN_SUCCESS_INTERVAL_MS -
      (nowMs - lastSuccessAtMs)
  );
}

async function processWorkspaceRedditCampaignOutreach({
  context,
  apiKey,
  openAiApiKey,
  campaignId = "",
}) {
  const {
    workspaceRef,
    accountId,
    organisationId,
    workspaceId,
    workspaceData,
  } = context;

  const automationSettings =
    await loadRedditAutomationSettings({
      organisationId,
      workspaceId,
    });

  if (
    !automationSettings.platformEnabled ||
    automationSettings.capabilities
      .dmOutreach !== true
  ) {
    return {
      sent: false,
      sentCount: 0,
      failedCount: 0,
      completedCount: 0,
      skipped: true,
      reason:
        !automationSettings.platformEnabled
          ? "reddit_automation_disabled"
          : "reddit_dm_outreach_disabled",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  const runtimeControl =
    await loadRedditRuntimeControl(
      workspaceRef
    );

  if (
    !runtimeControl.engineRunning ||
    !runtimeControl.campaigns ||
    !runtimeControl.directOutreach
  ) {
    return {
      sent: false,
      sentCount: 0,
      failedCount: 0,
      completedCount: 0,
      skipped: true,
      reason: "reddit_runtime_stopped",
      campaignId:
        campaignId || undefined,
      organisationId,
      workspaceId,
      accountId,
      results: [],
    };
  }

  await repairPrematurelyCompletedRedditCampaigns(
    workspaceRef
  );

  let campaigns =
    await loadRunnableCampaigns(
      workspaceRef,
      campaignId
    );

  let bootstrap = null;

  /*
   * Direct Outreach is an autonomous system. A customer should not need to
   * manually create a Campaign before pressing Play. If the workspace has no
   * active Reddit campaign, create/reopen the durable Reddit autopilot campaign
   * and immediately queue the untouched Reddit Leads already in the workspace.
   *
   * This is the missing bridge that previously produced:
   * Running + 57 prospects + 0 active campaigns + 0 sent.
   */
  if (
    campaigns.length === 0 &&
    !campaignId
  ) {
    bootstrap =
      await ensureRedditDirectOutreachAutopilotCampaign({
        workspaceRef,
        workspaceData,
      });

    campaigns =
      await loadRunnableCampaigns(
        workspaceRef
      );
  }

  if (campaigns.length === 0) {
    return {
      sent: false,
      sentCount: 0,
      reason:
        campaignId
          ? "campaign_not_active"
          : "autopilot_campaign_bootstrap_failed",
      campaignId:
        campaignId ||
        bootstrap?.campaignRef?.id ||
        undefined,
      organisationId,
      workspaceId,
      accountId,
      bootstrap,
      results: [],
    };
  }

  /*
   * The scheduled worker wakes every 5 minutes so temporary provider or AI
   * failures do not cost a full 30-minute cycle. Successful sends are still
   * hard-gated to one per 30 minutes for this workspace. This also prevents
   * repeated Run-now clicks from accidentally accelerating outreach.
   */
  const cadenceWaitMs =
    getRedditSuccessfulSendCadenceWaitMs(
      campaigns
    );

  if (cadenceWaitMs > 0) {
    return {
      sent: false,
      sentCount: 0,
      failedCount: 0,
      completedCount: 0,
      skipped: true,
      reason: "reddit_success_cadence_wait",
      retryAfterMs: cadenceWaitMs,
      nextEligibleAtMs:
        Date.now() + cadenceWaitMs,
      campaignId:
        campaignId ||
        campaigns[0]?.id ||
        undefined,
      organisationId,
      workspaceId,
      accountId,
      bootstrap,
      results: [],
    };
  }

  const results = [];
  let sentCount = 0;
  let failedCount = 0;
  let completedCount = 0;

  for (const campaignDocument of campaigns) {
    const campaignRef =
      campaignDocument.ref;

    const campaignData =
      campaignDocument.data() || {};

    const autopilotWindow =
      await ensureRedditAutopilotWindow({
        campaignRef,
        campaignData,
      });

    if (autopilotWindow.expired) {
      completedCount += 1;
      results.push({
        sent: false,
        completed: true,
        reason:
          "autopilot_window_ended",
        campaignId:
          campaignRef.id,
      });
      continue;
    }

    const automationSelection =
      await validateCampaignAutomationSelection({
        workspaceRef,
        campaignData,
      });

    if (!automationSelection.ok) {
      await pauseCampaignForOutreach({
        campaignRef,
        reason:
          automationSelection.reason ||
          "invalid_campaign_automation_selection",
        details:
          `Campaign selectionMode=${automationSelection.mode || "unknown"} could not be started: ${automationSelection.reason || "invalid selection"}.`,
      });

      results.push({
        sent: false,
        paused: true,
        reason:
          automationSelection.reason ||
          "invalid_campaign_automation_selection",
        campaignId:
          campaignRef.id,
      });

      continue;
    }

    let progress =
      await loadCampaignLeadProgress(
        campaignRef
      );

    const candidates =
      await loadCampaignLeadCandidates(
        workspaceRef,
        campaignRef
      );

    logger.info(
      "Loaded Reddit campaign outreach queue",
      {
        workspacePath:
          workspaceRef.path,
        campaignId:
          campaignRef.id,
        campaignLeadPath:
          `${campaignRef.path}/Leads`,
        candidateCount:
          candidates.length,
        totalLeadCount:
          progress.total,
        pendingLeadCount:
          progress.pending,
        inProgressLeadCount:
          progress.inProgress,
        terminalLeadCount:
          progress.terminal,
        blockedLeadCount:
          progress.blocked,
      }
    );

    /*
     * Completion is decided from EVERY campaign-local Lead document:
     *
     * /Organisation/{organisationId}
     *   /WorkSpace/{workspaceId}
     *     /Campaigns/{campaignId}
     *       /Leads/{leadId}
     *
     * Never mark the campaign completed merely because one query happened
     * to return no next candidate.
     */
    if (candidates.length === 0) {
      if (campaignQueueIsExhausted(progress)) {
        const exhausted =
          await handleExhaustedCampaignQueue({
            campaignRef,
            campaignData,
            progress,
          });

        if (exhausted.completed) {
          completedCount += 1;
        }

        results.push({
          sent: false,
          ...exhausted,
          campaignId:
            campaignRef.id,
          progress,
        });
      } else {
        results.push({
          sent: false,
          completed: false,
          reason:
            progress.inProgress > 0
              ? "campaign_leads_in_progress"
              : progress.blocked > 0
                ? "campaign_leads_blocked"
                : "no_pending_campaign_leads",
          campaignId:
            campaignRef.id,
          progress,
        });
      }

      continue;
    }

    /*
     * Walk candidates only until ONE successful DM is sent.
     *
     * Failed/skipped candidates may be inspected so a bad Lead cannot block
     * the whole list, but once one DM succeeds this invocation stops. That is
     * what gives us:
     *
     *   campaign created -> lead #1 immediately
     *   +30 min          -> lead #2
     *   +30 min          -> lead #3
     *   ...
     */
    for (const campaignLeadRef of candidates) {
      const result =
        await processCampaignOutreachCandidate({
          workspaceRef,
          campaignRef,
          campaignData,
          campaignLeadRef,
          accountId,
          apiKey,
          openAiApiKey,
          workspaceData,
        });

      results.push(result);

      if (result.sent) {
        sentCount += 1;

        progress =
          await loadCampaignLeadProgress(
            campaignRef
          );

        /*
         * If that successful DM was the final unfinished Lead, complete the
         * campaign immediately. Otherwise keep it ACTIVE for the next
         * 30-minute scheduler invocation.
         */
        if (campaignQueueIsExhausted(progress)) {
          const exhausted =
            await handleExhaustedCampaignQueue({
              campaignRef,
              campaignData,
              progress,
            });

          if (exhausted.completed) {
            completedCount += 1;
          }

          results.push({
            sent: false,
            ...exhausted,
            campaignId:
              campaignRef.id,
            progress,
          });

          return {
            sent: true,
            sentCount,
            failedCount,
            completedCount,
            completed:
              exhausted.completed,
            needsRefill:
              exhausted.needsRefill === true,
            reason:
              exhausted.reason,
            campaignId:
              campaignId ||
              campaignRef.id,
            organisationId,
            workspaceId,
            accountId,
            results,
          };
        }

        logger.info(
          "Reached Reddit outreach per-run pacing limit",
          {
            workspacePath:
              workspaceRef.path,
            campaignId:
              campaignRef.id,
            sentCount,
            maxSendsPerRun:
              REDDIT_OUTREACH_MAX_SENDS_PER_RUN,
            remainingPendingCount:
              progress.pending,
          }
        );

        return {
          sent: true,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          reason:
            "run_pacing_limit",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      if (result.failed) {
        failedCount += 1;
      }

      if (
        result.reason ===
        "daily_limit_reached"
      ) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          reason:
            "daily_limit_reached",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      /*
       * A transient/ambiguous provider problem stops THIS invocation, but the
       * parent campaign remains active. The 30-minute scheduler can continue
       * safely later.
       */
      if (
        result.stopRun &&
        !result.paused
      ) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          paused: false,
          reason:
            result.status ||
            "provider_retry_later",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }

      /*
       * Genuine account/configuration failures still pause the campaign.
       */
      if (result.paused) {
        return {
          sent:
            sentCount > 0,
          sentCount,
          failedCount,
          completedCount,
          completed: false,
          paused: true,
          reason:
            result.status ||
            result.reason ||
            "outreach_paused",
          campaignId:
            campaignId ||
            campaignRef.id,
          organisationId,
          workspaceId,
          accountId,
          results,
        };
      }
    }

    /*
     * No successful DM happened in this campaign during this invocation.
     * Re-evaluate all campaign-local statuses. If every Lead is terminal,
     * the campaign is genuinely finished; otherwise keep it active.
     */
    progress =
      await loadCampaignLeadProgress(
        campaignRef
      );

    if (campaignQueueIsExhausted(progress)) {
      const exhausted =
        await handleExhaustedCampaignQueue({
          campaignRef,
          campaignData,
          progress,
        });

      if (exhausted.completed) {
        completedCount += 1;
      }

      results.push({
        sent: false,
        ...exhausted,
        campaignId:
          campaignRef.id,
        progress,
      });
    } else {
      results.push({
        sent: false,
        completed: false,
        reason:
          "campaign_has_remaining_leads",
        campaignId:
          campaignRef.id,
        progress,
      });
    }
  }

  return {
    sent:
      sentCount > 0,
    sentCount,
    failedCount,
    completedCount,
    completed:
      completedCount > 0,
    reason:
      completedCount > 0
        ? "campaign_completed"
        : "no_sendable_lead",
    campaignId:
      campaignId || undefined,
    organisationId,
    workspaceId,
    accountId,
    results,
  };
}


async function loadAllConnectedRedditWorkspaceContexts() {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .get();

  const contexts =
    new Map();

  let workspacesChecked = 0;
  let connectedWorkspaces = 0;

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      workspacesChecked += 1;

      const workspaceData =
        workspaceDocument.data() || {};

      if (
        workspaceData.redditConnected !==
        true
      ) {
        continue;
      }

      if (
        !readString(
          workspaceData.redditAccountId
        )
      ) {
        logger.warn(
          "Skipping Reddit-connected workspace with missing redditAccountId",
          {
            organisationId:
              organisationDocument.id,
            workspaceId:
              workspaceDocument.id,
          }
        );

        continue;
      }

      const context =
        getWorkspaceRedditContext({
          organisationRef:
            organisationDocument.ref,
          workspaceSnapshot:
            workspaceDocument,
        });

      if (!context) {
        continue;
      }

      connectedWorkspaces += 1;

      const key =
        `${context.organisationId}:${context.workspaceId}:${context.accountId}`;

      contexts.set(
        key,
        context
      );
    }
  }

  const result =
    Array.from(
      contexts.values()
    );

  logger.info(
    "Loaded connected Reddit customer-base contexts",
    {
      discoveryMode:
        "workspace_reddit_fields",
      organisationsChecked:
        organisationsSnapshot.size,
      workspacesChecked,
      connectedWorkspaces,
      connectedContexts:
        result.length,
    }
  );

  return result;
}


const runRedditCampaignOutreach =
  onSchedule(
    {
      region: "europe-west1",
      schedule:
        REDDIT_OUTREACH_SCHEDULE,
      timeoutSeconds: 540,
      memory: "512MiB",
      maxInstances: 1,
      secrets: [
        ZERNIO_API_KEY,
        OPENAI_API_KEY,
      ],
    },
    async () => {
      const apiKey =
        ZERNIO_API_KEY.value();

      const openAiApiKey =
        OPENAI_API_KEY.value();

      if (!apiKey) {
        throw new Error(
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const contexts =
        await loadAllConnectedRedditWorkspaceContexts();

      const results = [];

      /*
       * Process workspace/account contexts sequentially.
       * Each workspace run can now advance all currently eligible campaign
       * Leads while the existing transaction, duplicate protection, pause
       * handling, and daily account ceiling remain authoritative.
       */
      for (const context of contexts) {
        try {
          results.push(
            await processWorkspaceRedditCampaignOutreach({
              context,
              apiKey,
              openAiApiKey,
            })
          );
        } catch (error) {
          logger.error(
            "Scheduled Reddit campaign outreach failed for workspace",
            {
              organisationId:
                context.organisationId,
              workspaceId:
                context.workspaceId,
              accountId:
                context.accountId,
              error:
                getErrorMessage(error),
            }
          );

          results.push({
            sent: false,
            organisationId:
              context.organisationId,
            workspaceId:
              context.workspaceId,
            accountId:
              context.accountId,
            error:
              getErrorMessage(error),
          });
        }
      }

      logger.info(
        "Finished Bantico scheduled Reddit campaign outreach",
        {
          workspaceCount:
            contexts.length,
          sentCount:
            results.reduce(
              (total, result) =>
                total +
                (
                  Number(result.sentCount) ||
                  (result.sent ? 1 : 0)
                ),
              0
            ),
          results,
        }
      );
    }
  );

const runRedditCampaignOutreachNow =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 120,
      memory: "256MiB",
      maxInstances: 3,
      secrets: [
        ZERNIO_API_KEY,
        OPENAI_API_KEY,
      ],
    },
    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",
          "You must be signed in to run Reddit campaign outreach."
        );
      }

      const data =
        request.data &&
        typeof request.data === "object"
          ? request.data
          : {};

      const apiKey =
        ZERNIO_API_KEY.value();

      const openAiApiKey =
        OPENAI_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth
        );

      const context =
        await resolveWorkspaceRedditContext({
          uid: request.auth.uid,
          organisationId:
            readString(
              data.organisationId ||
              data.organizationId
            ),
          workspaceId:
            readString(
              data.workspaceId ||
              data.workSpaceId
            ),
          allowInternalAdmin,
        });

      await requireRedditAutomationCapability({
        organisationId:
          context.organisationId,
        workspaceId:
          context.workspaceId,
        capability:
          "dmOutreach",
      });

      const requestedCampaignId =
        readString(
          data.campaignId
        );

      return processWorkspaceRedditCampaignOutreach({
        context,
        apiKey,
        openAiApiKey,
        campaignId:
          requestedCampaignId,
      });
    }
  );


const syncRedditChatsFromZernio =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        900,

      memory:
        "1GiB",

      maxInstances:
        3,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },

    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",

          "You must be signed in to synchronize Reddit chats."
        );
      }

      const uid =
        request.auth.uid;

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const requestedOrganisationId =
        readString(
          data.organisationId ||
          data.organizationId
        );

      const requestedWorkspaceId =
        readString(
          data.workspaceId ||
          data.workSpaceId
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const allowInternalAdmin =
        await isInternalBanticoAdmin(
          request.auth
        );

      const workspaceContext =
        await resolveWorkspaceRedditContext({
          uid,
          organisationId:
            requestedOrganisationId,
          workspaceId:
            requestedWorkspaceId,
          allowInternalAdmin,
        });

      const {
        organisationId,
        workspaceId,
        workspaceRef,
        connectedByUid,
        profileId,
      } = workspaceContext;

      // Source of truth for the selected customer base's Reddit account:
      // WorkSpace.redditConnected / redditAccountId / redditUsername
      const accountId =
        workspaceContext.accountId;

      const action =
        readString(
          data.action
        ).toLowerCase();

      /*
       * Manual inbox replies are not automation and remain available.
       * Normal synchronization is controlled by the Monitor replies switch.
       */
      if (
        action !==
        "send_message"
      ) {
        await requireRedditAutomationCapability({
          organisationId,
          workspaceId,
          capability:
            "replyMonitoring",
        });
      }

      if (
        action ===
        "send_message"
      ) {
        const conversationId =
          getRequiredRequestString(
            data.conversationId,
            "conversationId",
            500
          );

        const message =
          getRequiredRequestString(
            data.message,
            "message",
            10000
          );

        try {
          return await sendRedditConversationMessage({
            uid,
            workspaceRef,
            accountId,
            apiKey,
            conversationId,
            message,
          });
        } catch (error) {
          logger.error(
            "Could not send Zernio Reddit chat message",
            {
              uid,
              conversationId,
              organisationId,
              workspaceId,
              accountId,
              error:
                getErrorMessage(
                  error
                ),
            }
          );

          if (
            error instanceof
            HttpsError
          ) {
            throw error;
          }

          const status =
            Number(
              error?.status
            ) || 0;

          if (
            status === 401
          ) {
            throw new HttpsError(
              "failed-precondition",
              "The Zernio API key is invalid or expired."
            );
          }

          if (
            status === 403
          ) {
            throw new HttpsError(
              "permission-denied",
              "The connected Reddit account cannot send this message."
            );
          }

          if (
            status === 404
          ) {
            throw new HttpsError(
              "not-found",
              "The Reddit conversation could not be found."
            );
          }

          if (
            status === 429
          ) {
            throw new HttpsError(
              "resource-exhausted",
              "Reddit or Zernio is rate-limiting messages. Try again shortly."
            );
          }

          throw new HttpsError(
            "internal",
            "Could not send the Reddit reply.",
            {
              originalError:
                getErrorMessage(
                  error
                ),
            }
          );
        }
      }

      const syncRef =
        workspaceRef
          .collection(
            "integrationSyncs"
          )
          .doc(
            "zernioReddit"
          );

      const syncClaim =
        await claimRedditInboxSync({
          syncRef,
          organisationId,
          workspaceId,
          accountId,
          connectedByUid,
        });

      if (!syncClaim.claimed) {
        return {
          success: true,
          skipped: true,
          reason:
            syncClaim.reason,
          retryAfterMs:
            syncClaim.retryAfterMs,
          organisationId,
          workspaceId,
          accountId,
        };
      }

      const bulkWriter =
        db.bulkWriter();

      let writerClosed =
        false;

      bulkWriter.onWriteError(
        (error) => {
          logger.error(
            "Firestore BulkWriter write failed",
            {
              documentPath:
                error
                  .documentRef
                  .path,

              code:
                error.code,

              message:
                error.message,

              failedAttempts:
                error
                  .failedAttempts,
            }
          );

          return (
            error
              .failedAttempts <
            3
          );
        }
      );

      try {
        const {
          conversations,
          statusResults,
        } =
          await fetchAllRedditConversations(
            apiKey,
            accountId
          );

        let messagesSynced =
          0;

        const storedConversationData =
          await loadStoredConversationData(
            workspaceRef,
            conversations
          );

        const messageThreadCandidates =
          conversations
            .filter(
              (conversation) => {
                const key =
                  `${conversation.accountId}:${conversation.id}`;

                return shouldRefreshConversationMessages(
                  conversation,
                  storedConversationData.get(
                    key
                  ) || null
                );
              }
            )
            .slice(
              0,
              MAX_MESSAGE_THREADS_PER_SYNC
            );

        const messageThreadCandidateKeys =
          new Set(
            messageThreadCandidates.map(
              (conversation) =>
                `${conversation.accountId}:${conversation.id}`
            )
          );

        const conversationsWithParticipantPicture =
          conversations.filter(
            (conversation) =>
              Boolean(
                normalizeZernioParticipantPicture(
                  conversation.participantPicture
                )
              )
          ).length;

        const conversationsWithoutParticipantPicture =
          conversations.length -
          conversationsWithParticipantPicture;

        const failedConversations =
          [];

        for (
          let index = 0;
          index <
          conversations.length;
          index +=
            CONVERSATION_CONCURRENCY
        ) {
          const group =
            conversations.slice(
              index,

              index +
                CONVERSATION_CONCURRENCY
            );

          const results =
            await Promise.allSettled(
              group.map(
                (
                  conversation
                ) =>
                  processConversation(
                    {
                      workspaceRef,
                      organisationId,
                      workspaceId,
                      connectedByUid,
                      conversation,
                      apiKey,
                      bulkWriter,
                      fetchMessages:
                        messageThreadCandidateKeys.has(
                          `${conversation.accountId}:${conversation.id}`
                        ),
                    }
                  )
              )
            );

          results.forEach(
            (
              result,
              resultIndex
            ) => {
              const conversation =
                group[
                  resultIndex
                ];

              if (
                result.status ===
                "fulfilled"
              ) {
                messagesSynced +=
                  result.value;

                return;
              }

              const failure = {
                conversationId:
                  String(
                    conversation.id
                  ),

                accountId:
                  String(
                    conversation
                      .accountId
                  ),

                error:
                  getErrorMessage(
                    result.reason
                  ),
              };

              failedConversations.push(
                failure
              );

              logger.error(
                "Failed to synchronize Reddit conversation",
                failure
              );
            }
          );
        }

        bulkWriter.set(
          syncRef,
          {
            provider:
              "zernio",

            platform:
              "reddit",

            organisationId,

            workspaceId,

            connectedByUid:
              connectedByUid || null,

            zernioAccountId:
              accountId,

            zernioProfileId:
              profileId || null,

            requestedAccountId:
              accountId,

            sourceBreakdown:
              statusResults,

            conversationsFound:
              conversations.length,

            conversationsSynced:
              conversations.length,

            conversationsWithMessageSyncErrors:
              failedConversations
                .length,

            messageThreadsEligible:
              messageThreadCandidates.length,

            messageThreadsFetched:
              messageThreadCandidates.length -
              failedConversations.length,

            messageThreadFetchCap:
              MAX_MESSAGE_THREADS_PER_SYNC,

            messagePagesPerThreadCap:
              MAX_MESSAGE_PAGES_PER_THREAD_SYNC,

            messagesSynced,

            conversationsWithParticipantPicture,

            conversationsWithoutParticipantPicture,

            profileImageField:
              "participantPicture",

            profileImageProvider:
              "zernio",

            failedConversations:
              failedConversations
                .slice(0, 100),

            status:
              failedConversations
                .length === 0
                ? "completed"
                : "completed_with_errors",

            completedAt:
              FieldValue
                .serverTimestamp(),

            lastCompletedAtMs:
              Date.now(),

            syncLeaseExpiresAtMs:
              0,

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          }
        );

        await bulkWriter.close();

        writerClosed =
          true;

        return {
          success:
            failedConversations
              .length === 0,

          organisationId,

          workspaceId,

          accountId,

          sourceBreakdown:
            statusResults,

          conversationsFound:
            conversations.length,

          conversationsSynced:
            conversations.length,

          conversationsWithMessageSyncErrors:
            failedConversations
              .length,

          messageThreadsEligible:
            messageThreadCandidates.length,

          messageThreadsFetched:
            messageThreadCandidates.length -
            failedConversations.length,

          messageThreadFetchCap:
            MAX_MESSAGE_THREADS_PER_SYNC,

          messagePagesPerThreadCap:
            MAX_MESSAGE_PAGES_PER_THREAD_SYNC,

          messagesSynced,

          conversationsWithParticipantPicture,

          conversationsWithoutParticipantPicture,

          profileImageField:
            "participantPicture",

          failedConversations:
            failedConversations
              .slice(0, 100),
        };
      } catch (error) {
        logger.error(
          "Zernio Reddit synchronization failed",
          {
            uid,

            organisationId,
            workspaceId,
            accountId,

            error:
              getErrorMessage(
                error
              ),
          }
        );

        if (!writerClosed) {
          try {
            await bulkWriter.close();
          } catch (
            closeError
          ) {
            logger.error(
              "Could not close Firestore BulkWriter",
              {
                error:
                  getErrorMessage(
                    closeError
                  ),
              }
            );
          }
        }

        try {
          await syncRef.set(
            {
              status: "failed",
              syncLeaseExpiresAtMs: 0,
              lastFailedAtMs: Date.now(),
              lastFailedAt:
                FieldValue.serverTimestamp(),
              lastError:
                getErrorMessage(error)
                  .slice(0, 2000),
              updatedAt:
                FieldValue.serverTimestamp(),
            },
            {
              merge: true,
            }
          );
        } catch (syncStateError) {
          logger.error(
            "Could not release Reddit sync lease after failure",
            {
              error:
                getErrorMessage(
                  syncStateError
                ),
            }
          );
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",

          "Could not synchronize Reddit chats from Zernio.",

          {
            originalError:
              getErrorMessage(
                error
              ),
          }
        );
      }
    }
  );

module.exports = {
  syncRedditChatsFromZernio,
  runRedditCampaignOutreach,
  runRedditCampaignOutreachNow,
};
