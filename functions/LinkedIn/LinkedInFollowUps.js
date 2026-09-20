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

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION =
  "europe-west3";

const UNIPILE_DSN =
  "https://api59.unipile.com:18900";

const UNIPILE_API_KEY =
  defineSecret(
    "UNIPILE_API_KEY",
  );

const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

/*
 * Keep the same LinkedIn account-level quota model already used by
 * LinkedinSendMessage.js / runLinkedInCampaignOutreach.js.
 */
const DEFAULT_DAILY_LIMIT = 30;
const DEFAULT_WEEKLY_LIMIT = 150;
const HARD_DAILY_MAX = 50;
const HARD_WEEKLY_MAX = 250;

const FOLLOW_UP_SCHEDULE =
  "every 5 minutes";

const MAX_WORKSPACE_CHATS_PER_RUN =
  100;

const MAX_FOLLOW_UP_SENDS_PER_RUN =
  10;

const MAX_PROVIDER_MESSAGES_TO_CHECK =
  100;

const FOLLOW_UP_LEASE_MS =
  10 * 60 * 1000;

const MIN_FOLLOW_UP_DELAY_HOURS =
  1;

const MAX_FOLLOW_UP_DELAY_HOURS =
  24 * 30;

const MAX_FOLLOW_UP_STEPS =
  5;

const MAX_MESSAGE_LENGTH =
  8000;

const REQUEST_TIMEOUT_MS =
  30000;

function clean(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function firstString(
  ...values
) {
  for (
    const value
    of values
  ) {
    const result =
      clean(value);

    if (result) {
      return result;
    }
  }

  return "";
}

function clampInt(
  value,
  fallback,
  min,
  max,
) {
  const parsed =
    Number(value);

  if (!Number.isFinite(parsed)) {
    return fallback;
  }

  return Math.max(
    min,
    Math.min(
      max,
      Math.floor(parsed),
    ),
  );
}

function valueToMillis(value) {
  if (!value) {
    return 0;
  }

  if (
    typeof value?.toMillis ===
      "function"
  ) {
    const ms =
      Number(
        value.toMillis(),
      );

    return Number.isFinite(ms)
      ? ms
      : 0;
  }

  if (
    value instanceof Date
  ) {
    const ms =
      value.getTime();

    return Number.isFinite(ms)
      ? ms
      : 0;
  }

  if (
    typeof value === "number"
  ) {
    return Number.isFinite(value)
      ? (
          value <
          10_000_000_000
            ? value * 1000
            : value
        )
      : 0;
  }

  if (
    typeof value === "string"
  ) {
    const ms =
      Date.parse(value);

    return Number.isFinite(ms)
      ? ms
      : 0;
  }

  if (
    typeof value === "object" &&
    typeof value.seconds ===
      "number"
  ) {
    return (
      Number(value.seconds) *
        1000 +
      Math.floor(
        Number(
          value.nanoseconds || 0,
        ) /
          1e6,
      )
    );
  }

  return 0;
}

function stableDocId(
  prefix,
  ...parts
) {
  return `${prefix}_${createHash("sha256")
    .update(
      parts
        .map(
          (part) =>
            String(
              part ?? "",
            ),
        )
        .join(":"),
    )
    .digest("hex")
    .slice(0, 32)}`;
}

function workspaceRef(
  organisationId,
  workspaceId,
) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function linkedinIntegrationRef(
  organisationId,
  workspaceId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  )
    .collection(
      "integrations",
    )
    .doc(
      "linkedin",
    );
}

function linkedinChatsRef(
  organisationId,
  workspaceId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  ).collection(
    "linkedinChats",
  );
}

function campaignsRef(
  organisationId,
  workspaceId,
) {
  return workspaceRef(
    organisationId,
    workspaceId,
  ).collection(
    "Campaigns",
  );
}

function accountRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}/LinkedInAccounts/${linkedinAccountId}`,
  );
}

function usageRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
  bucketId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  )
    .collection(
      "MessageUsage",
    )
    .doc(
      bucketId,
    );
}

function reservationsRef(
  organisationId,
  workspaceId,
  linkedinAccountId,
) {
  return accountRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  ).collection(
    "MessageReservations",
  );
}

function utcDateKey(
  date = new Date(),
) {
  return [
    date.getUTCFullYear(),
    String(
      date.getUTCMonth() + 1,
    ).padStart(
      2,
      "0",
    ),
    String(
      date.getUTCDate(),
    ).padStart(
      2,
      "0",
    ),
  ].join("-");
}

function utcWeekKey(
  date = new Date(),
) {
  const copy =
    new Date(
      Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth(),
        date.getUTCDate(),
      ),
    );

  const day =
    copy.getUTCDay() ||
    7;

  copy.setUTCDate(
    copy.getUTCDate() +
      4 -
      day,
  );

  const yearStart =
    new Date(
      Date.UTC(
        copy.getUTCFullYear(),
        0,
        1,
      ),
    );

  const week =
    Math.ceil(
      (
        (
          copy.getTime() -
          yearStart.getTime()
        ) /
          86400000 +
        1
      ) /
        7,
    );

  return `${copy.getUTCFullYear()}-W${String(
    week,
  ).padStart(
    2,
    "0",
  )}`;
}

async function isInternalAdmin(
  uid,
) {
  const snapshot =
    await db.doc(
      `Organisation/${INTERNAL_ADMIN_ORGANISATION_ID}/WorkSpace/${INTERNAL_ADMIN_WORKSPACE_ID}`,
    ).get();

  return (
    snapshot.exists &&
    clean(
      snapshot
        .data()
        ?.ownerUid,
    ) === uid
  );
}

async function assertWorkspaceAccess({
  uid,
  organisationId,
  workspaceId,
}) {
  const wsRef =
    workspaceRef(
      organisationId,
      workspaceId,
    );

  const ws =
    await wsRef.get();

  if (!ws.exists) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  if (
    await isInternalAdmin(
      uid,
    )
  ) {
    return wsRef;
  }

  if (
    clean(
      ws.data()?.ownerUid,
    ) === uid
  ) {
    return wsRef;
  }

  const org =
    await db.doc(
      `Organisation/${organisationId}`,
    ).get();

  if (
    org.exists &&
    clean(
      org.data()?.ownerUid,
    ) === uid
  ) {
    return wsRef;
  }

  const person =
    await wsRef
      .collection(
        "People",
      )
      .doc(
        uid,
      )
      .get();

  if (
    person.exists &&
    person.data()?.active !==
      false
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
      ].includes(
        status,
      )
    ) {
      return wsRef;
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
        onboarding
          .organisationId,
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
        organisationId &&
      userWorkspaceId ===
        workspaceId
    ) {
      return wsRef;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

async function getFollowUpAutomationState({
  organisationId,
  workspaceId,
}) {
  const snapshot =
    await linkedinIntegrationRef(
      organisationId,
      workspaceId,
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

  const accountId =
    clean(
      integration.accountId,
    );

  return {
    connected:
      integration.connected ===
        true &&
      Boolean(accountId),

    accountId,

    automationEnabled:
      integration
        .automationEnabled ===
      true,

    followUpsEnabled:
      capabilities
        .followUps ===
      true,

    enabled:
      integration.connected ===
        true &&
      Boolean(accountId) &&
      integration
        .automationEnabled ===
        true &&
      capabilities.followUps ===
        true,
  };
}

function normalizeFollowUpStep(
  raw,
  index,
) {
  const data =
    raw &&
    typeof raw === "object"
      ? raw
      : {};

  const message =
    firstString(
      data.message,
      data.body,
      data.text,
      data.content,
    );

  if (!message) {
    return null;
  }

  if (
    message.length >
    MAX_MESSAGE_LENGTH
  ) {
    return null;
  }

  let delayHours =
    Number(
      data.delayHours ??
      data.waitHours ??
      data.hours,
    );

  if (
    !Number.isFinite(
      delayHours,
    )
  ) {
    const delayDays =
      Number(
        data.delayDays ??
        data.waitDays ??
        data.days,
      );

    if (
      Number.isFinite(
        delayDays,
      )
    ) {
      delayHours =
        delayDays *
        24;
    }
  }

  delayHours =
    clampInt(
      delayHours,
      72,
      MIN_FOLLOW_UP_DELAY_HOURS,
      MAX_FOLLOW_UP_DELAY_HOURS,
    );

  return {
    id:
      firstString(
        data.id,
        data.key,
      ) ||
      `follow-up-${index + 1}`,

    message,

    delayHours,

    enabled:
      data.enabled !==
      false,
  };
}

function getCampaignFollowUps(
  campaignData,
) {
  const candidates = [
    campaignData?.followUps,
    campaignData?.followupSteps,
    campaignData
      ?.followUpSteps,
    campaignData
      ?.followUpMessages,
    campaignData
      ?.automation
      ?.followUps,
  ];

  let rawSteps =
    [];

  for (
    const candidate
    of candidates
  ) {
    if (
      Array.isArray(
        candidate,
      )
    ) {
      rawSteps =
        candidate;
      break;
    }
  }

  /*
   * Compatibility with a simple one-follow-up campaign shape.
   */
  if (
    rawSteps.length === 0
  ) {
    const singleMessage =
      firstString(
        campaignData
          ?.followUpMessageBody,
        campaignData
          ?.followupMessageBody,
        campaignData
          ?.followUpMessage,
        campaignData
          ?.followupMessage,
      );

    if (singleMessage) {
      rawSteps = [
        {
          id:
            "follow-up-1",

          message:
            singleMessage,

          delayHours:
            campaignData
              ?.followUpDelayHours ??
            campaignData
              ?.followupDelayHours ??
            72,
        },
      ];
    }
  }

  return rawSteps
    .slice(
      0,
      MAX_FOLLOW_UP_STEPS,
    )
    .map(
      normalizeFollowUpStep,
    )
    .filter(
      (step) =>
        step &&
        step.enabled,
    );
}

function renderFollowUpMessage({
  template,
  chat,
}) {
  const replacements = {
    first_name:
      firstString(
        chat.firstName,
        clean(
          chat.participantName,
        ).split(
          /\s+/,
        )[0],
      ),

    firstName:
      firstString(
        chat.firstName,
        clean(
          chat.participantName,
        ).split(
          /\s+/,
        )[0],
      ),

    name:
      firstString(
        chat.participantName,
        chat.name,
      ),

    display_name:
      firstString(
        chat.participantName,
        chat.name,
      ),

    headline:
      clean(
        chat.participantHeadline,
      ),

    company:
      firstString(
        chat.companyName,
        chat.company,
      ),

    linkedin_url:
      firstString(
        chat.linkedinProfileUrl,
        chat.profileUrl,
      ),
  };

  let message =
    clean(
      template,
    );

  for (
    const [
      key,
      value,
    ]
    of Object.entries(
      replacements,
    )
  ) {
    const pattern =
      new RegExp(
        `{{\\s*${key}\\s*}}`,
        "gi",
      );

    message =
      message.replace(
        pattern,
        value || "",
      );
  }

  const unresolved =
    message.match(
      /{{\s*[^}]+\s*}}/g,
    ) ||
    [];

  if (
    unresolved.length >
    0
  ) {
    return {
      message:
        "",

      unresolved,
    };
  }

  return {
    message:
      message.trim(),

    unresolved:
      [],
  };
}

function listItems(
  body,
) {
  if (
    Array.isArray(body)
  ) {
    return body;
  }

  if (
    Array.isArray(
      body?.items,
    )
  ) {
    return body.items;
  }

  if (
    Array.isArray(
      body?.data,
    )
  ) {
    return body.data;
  }

  if (
    Array.isArray(
      body?.messages,
    )
  ) {
    return body.messages;
  }

  return [];
}

function booleanLike(
  value,
) {
  if (
    value === true ||
    value === 1
  ) {
    return true;
  }

  if (
    value === false ||
    value === 0
  ) {
    return false;
  }

  if (
    typeof value ===
      "string"
  ) {
    const normalized =
      value
        .trim()
        .toLowerCase();

    if (
      [
        "true",
        "1",
        "yes",
      ].includes(
        normalized,
      )
    ) {
      return true;
    }

    if (
      [
        "false",
        "0",
        "no",
      ].includes(
        normalized,
      )
    ) {
      return false;
    }
  }

  return null;
}

function messageSenderId(
  message = {},
) {
  return firstString(
    message.sender_id,
    message.sender_attendee_id,
    message.sender_provider_id,
    message
      ?.sender
      ?.attendee_provider_id,
    message
      ?.sender
      ?.provider_id,
    message
      ?.sender
      ?.user_id,
    message
      ?.sender
      ?.id,
  );
}

function messageIsSender(
  message = {},
  selfProviderIds =
    new Set(),
) {
  const explicit =
    booleanLike(
      message.is_sender ??
      message.isSender ??
      message.from_me ??
      message.fromMe,
    );

  if (
    explicit !== null
  ) {
    return explicit;
  }

  const senderId =
    messageSenderId(
      message,
    );

  return Boolean(
    senderId &&
    selfProviderIds.has(
      senderId,
    ),
  );
}

function messageTimestamp(
  message = {},
) {
  return (
    message.timestamp ||
    message.sent_at ||
    message.sentAt ||
    message.created_at ||
    message.createdAt
  );
}

function messageId(
  message = {},
) {
  return firstString(
    message.id,
    message.provider_id,
    message.message_id,
  );
}

function messageText(
  message = {},
) {
  return firstString(
    message.text,
    message.message,
    message.body,
    message.content,
  ) ||
    (
      Array.isArray(
        message.attachments,
      ) &&
      message
        .attachments
        .length >
        0
        ? "[Attachment]"
        : "[Message]"
    );
}

function getSelfProviderIds(
  account = {},
) {
  const ids =
    new Set();

  const add =
    (value) => {
      const id =
        clean(value);

      if (id) {
        ids.add(
          id,
        );
      }
    };

  const im =
    account
      .connection_params
      ?.im &&
    typeof account
      .connection_params
      .im ===
      "object"
      ? account
          .connection_params
          .im
      : {};

  [
    account.provider_id,
    account.user_id,
    account.id_provider,
    account
      ?.profile
      ?.provider_id,
    account
      ?.profile
      ?.user_id,
    account
      ?.user
      ?.provider_id,
    account
      ?.user
      ?.user_id,
    im.id,
    im.provider_id,
    im.user_id,
    im.public_identifier,
    im.profile_id,
  ].forEach(
    add,
  );

  const visit =
    (
      value,
      depth = 0,
    ) => {
      if (
        value == null ||
        depth > 5
      ) {
        return;
      }

      if (
        typeof value ===
          "string"
      ) {
        const candidate =
          value.trim();

        if (
          /^(?:ACo|ACw|AE)[A-Za-z0-9_-]+$/.test(
            candidate,
          )
        ) {
          ids.add(
            candidate,
          );
        }

        return;
      }

      if (
        Array.isArray(
          value,
        )
      ) {
        value.forEach(
          (item) =>
            visit(
              item,
              depth + 1,
            ),
        );

        return;
      }

      if (
        typeof value ===
          "object"
      ) {
        Object.entries(
          value,
        ).forEach(
          ([
            key,
            nested,
          ]) => {
            const normalizedKey =
              key
                .toLowerCase();

            if (
              [
                "provider_id",
                "user_id",
                "sender_id",
                "profile_id",
              ].includes(
                normalizedKey,
              )
            ) {
              add(
                nested,
              );
            }

            visit(
              nested,
              depth + 1,
            );
          },
        );
      }
    };

  visit(
    account,
  );

  return ids;
}

async function unipileRequest(
  path,
  options = {},
) {
  const controller =
    new AbortController();

  const timeout =
    setTimeout(
      () =>
        controller.abort(),
      REQUEST_TIMEOUT_MS,
    );

  try {
    const response =
      await fetch(
        `${UNIPILE_DSN}${path}`,
        {
          ...options,

          headers: {
            accept:
              "application/json",

            "X-API-KEY":
              UNIPILE_API_KEY.value(),

            ...(
              options.headers ||
              {}
            ),
          },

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

    return {
      response,
      body,
    };
  } finally {
    clearTimeout(
      timeout,
    );
  }
}

function providerErrorMessage(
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

  return (
    firstString(
      body?.message,
      body?.detail,
      body?.title,
      body?.error,
      body?.error?.message,
      body?.error?.detail,
    ) ||
    `Unipile returned HTTP ${status}.`
  );
}

async function fetchLinkedInAccount(
  accountId,
) {
  const {
    response,
    body,
  } =
    await unipileRequest(
      `/api/v1/accounts/${encodeURIComponent(
        accountId,
      )}`,
    );

  if (!response.ok) {
    throw new Error(
      providerErrorMessage(
        body,
        response.status,
      ),
    );
  }

  return body || {};
}

async function fetchProviderMessages({
  chatId,
}) {
  const params =
    new URLSearchParams();

  params.set(
    "limit",
    String(
      MAX_PROVIDER_MESSAGES_TO_CHECK,
    ),
  );

  const {
    response,
    body,
  } =
    await unipileRequest(
      `/api/v1/chats/${encodeURIComponent(
        chatId,
      )}/messages?${params.toString()}`,
    );

  if (!response.ok) {
    throw new Error(
      providerErrorMessage(
        body,
        response.status,
      ),
    );
  }

  return listItems(
    body,
  );
}

async function sendProviderMessage({
  chatId,
  accountId,
  message,
}) {
  const form =
    new FormData();

  form.append(
    "text",
    message,
  );

  form.append(
    "account_id",
    accountId,
  );

  const {
    response,
    body,
  } =
    await unipileRequest(
      `/api/v1/chats/${encodeURIComponent(
        chatId,
      )}/messages`,
      {
        method:
          "POST",

        body:
          form,
      },
    );

  if (!response.ok) {
    const error =
      new Error(
        providerErrorMessage(
          body,
          response.status,
        ),
      );

    error.status =
      response.status;

    throw error;
  }

  return {
    body:
      body &&
      typeof body ===
        "object"
        ? body
        : {},

    messageId:
      firstString(
        body?.id,
        body?.message_id,
        body?.messageId,
        body?.provider_id,
      ),
  };
}

async function readQuotaSettings({
  organisationId,
  workspaceId,
  linkedinAccountId,
}) {
  const snapshot =
    await accountRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).get();

  const data =
    snapshot.data() ||
    {};

  return {
    enabled:
      data.enabled !==
      false,

    dailyLimit:
      clampInt(
        data.dailyLimit,
        DEFAULT_DAILY_LIMIT,
        1,
        HARD_DAILY_MAX,
      ),

    weeklyLimit:
      clampInt(
        data.weeklyLimit,
        DEFAULT_WEEKLY_LIMIT,
        1,
        HARD_WEEKLY_MAX,
      ),
  };
}

async function reserveQuota({
  organisationId,
  workspaceId,
  linkedinAccountId,
  campaignId,
}) {
  const settings =
    await readQuotaSettings({
      organisationId,
      workspaceId,
      linkedinAccountId,
    });

  if (!settings.enabled) {
    throw new HttpsError(
      "failed-precondition",
      "LinkedIn outreach is disabled for this account.",
    );
  }

  const now =
    new Date();

  const dayKey =
    utcDateKey(
      now,
    );

  const weekKey =
    utcWeekKey(
      now,
    );

  const dailyRef =
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `day_${dayKey}`,
    );

  const weeklyRef =
    usageRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
      `week_${weekKey}`,
    );

  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc();

  const result =
    await db.runTransaction(
      async (transaction) => {
        const [
          dailySnapshot,
          weeklySnapshot,
        ] =
          await Promise.all([
            transaction.get(
              dailyRef,
            ),

            transaction.get(
              weeklyRef,
            ),
          ]);

        const dailyUsed =
          Number(
            dailySnapshot
              .data()
              ?.count ||
            0,
          );

        const weeklyUsed =
          Number(
            weeklySnapshot
              .data()
              ?.count ||
            0,
          );

        if (
          dailyUsed + 1 >
          settings.dailyLimit
        ) {
          throw new HttpsError(
            "resource-exhausted",
            `Daily LinkedIn message limit reached (${settings.dailyLimit}).`,
          );
        }

        if (
          weeklyUsed + 1 >
          settings.weeklyLimit
        ) {
          throw new HttpsError(
            "resource-exhausted",
            `Weekly LinkedIn message limit reached (${settings.weeklyLimit}).`,
          );
        }

        transaction.set(
          dailyRef,
          {
            bucketType:
              "day",

            bucketKey:
              dayKey,

            linkedinAccountId,

            count:
              dailyUsed + 1,

            limit:
              settings.dailyLimit,

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge:
              true,
          },
        );

        transaction.set(
          weeklyRef,
          {
            bucketType:
              "week",

            bucketKey:
              weekKey,

            linkedinAccountId,

            count:
              weeklyUsed + 1,

            limit:
              settings.weeklyLimit,

            updatedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge:
              true,
          },
        );

        transaction.set(
          reservationRef,
          {
            organisationId,
            workspaceId,
            linkedinAccountId,

            campaignId:
              campaignId ||
              null,

            amount:
              1,

            dayKey,
            weekKey,

            released:
              false,

            source:
              "linkedin_follow_up",

            createdAt:
              FieldValue
                .serverTimestamp(),

            createdBy:
              "scheduler",
          },
        );

        return {
          reservationId:
            reservationRef.id,

          dailyUsed:
            dailyUsed + 1,

          dailyLimit:
            settings.dailyLimit,

          weeklyUsed:
            weeklyUsed + 1,

          weeklyLimit:
            settings.weeklyLimit,
        };
      },
    );

  return result;
}

async function releaseQuota({
  organisationId,
  workspaceId,
  linkedinAccountId,
  reservationId,
}) {
  const reservationRef =
    reservationsRef(
      organisationId,
      workspaceId,
      linkedinAccountId,
    ).doc(
      reservationId,
    );

  return db.runTransaction(
    async (transaction) => {
      const reservationSnapshot =
        await transaction.get(
          reservationRef,
        );

      if (
        !reservationSnapshot.exists
      ) {
        return;
      }

      const reservation =
        reservationSnapshot.data() ||
        {};

      if (
        reservation.released ===
        true
      ) {
        return;
      }

      const dayKey =
        clean(
          reservation.dayKey,
        );

      const weekKey =
        clean(
          reservation.weekKey,
        );

      const amount =
        clampInt(
          reservation.amount,
          1,
          1,
          10,
        );

      const dailyRef =
        usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `day_${dayKey}`,
        );

      const weeklyRef =
        usageRef(
          organisationId,
          workspaceId,
          linkedinAccountId,
          `week_${weekKey}`,
        );

      const [
        dailySnapshot,
        weeklySnapshot,
      ] =
        await Promise.all([
          transaction.get(
            dailyRef,
          ),

          transaction.get(
            weeklyRef,
          ),
        ]);

      const dailyUsed =
        Math.max(
          0,
          Number(
            dailySnapshot
              .data()
              ?.count ||
            0,
          ),
        );

      const weeklyUsed =
        Math.max(
          0,
          Number(
            weeklySnapshot
              .data()
              ?.count ||
            0,
          ),
        );

      transaction.set(
        dailyRef,
        {
          count:
            Math.max(
              0,
              dailyUsed -
                amount,
            ),

          updatedAt:
            FieldValue
              .serverTimestamp(),
        },
        {
          merge:
            true,
        },
      );

      transaction.set(
        weeklyRef,
        {
          count:
            Math.max(
              0,
              weeklyUsed -
                amount,
            ),

          updatedAt:
            FieldValue
              .serverTimestamp(),
        },
        {
          merge:
            true,
        },
      );

      transaction.set(
        reservationRef,
        {
          released:
            true,

          releasedAt:
            FieldValue
              .serverTimestamp(),

          releasedBy:
            "linkedin_follow_up",
        },
        {
          merge:
            true,
        },
      );
    },
  );
}

async function markReservationSent({
  organisationId,
  workspaceId,
  linkedinAccountId,
  reservationId,
  chatId,
  providerMessageId,
}) {
  await reservationsRef(
    organisationId,
    workspaceId,
    linkedinAccountId,
  )
    .doc(
      reservationId,
    )
    .set(
      {
        sent:
          true,

        sentAt:
          FieldValue
            .serverTimestamp(),

        chatId,

        providerMessageId:
          providerMessageId ||
          null,

        source:
          "linkedin_follow_up",
      },
      {
        merge:
          true,
      },
    );
}

async function claimFollowUp({
  chatRef,
  expectedFollowUpIndex,
}) {
  const leaseId =
    stableDocId(
      "linkedin-follow-up-lease",
      chatRef.path,
      expectedFollowUpIndex,
      Date.now(),
      Math.random(),
    );

  return db.runTransaction(
    async (transaction) => {
      const snapshot =
        await transaction.get(
          chatRef,
        );

      if (!snapshot.exists) {
        return {
          claimed:
            false,

          reason:
            "chat_missing",
        };
      }

      const data =
        snapshot.data() ||
        {};

      if (
        data
          .followUpStopped ===
        true
      ) {
        return {
          claimed:
            false,

          reason:
            "follow_up_stopped",
        };
      }

      const currentIndex =
        Math.max(
          0,
          Number(
            data
              .followUpSentCount,
          ) ||
          0,
        );

      if (
        currentIndex !==
        expectedFollowUpIndex
      ) {
        return {
          claimed:
            false,

          reason:
            "follow_up_index_changed",
        };
      }

      const leaseExpiresAtMs =
        Number(
          data
            .followUpLeaseExpiresAtMs,
        ) ||
        0;

      if (
        leaseExpiresAtMs >
        Date.now()
      ) {
        return {
          claimed:
            false,

          reason:
            "follow_up_already_claimed",
        };
      }

      transaction.set(
        chatRef,
        {
          followUpLeaseId:
            leaseId,

          followUpLeaseExpiresAtMs:
            Date.now() +
            FOLLOW_UP_LEASE_MS,

          followUpAttemptStartedAt:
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

      return {
        claimed:
          true,

        leaseId,

        data,
      };
    },
  );
}

async function localMessageHistory({
  chatRef,
}) {
  const snapshot =
    await chatRef
      .collection(
        "messages",
      )
      .orderBy(
        "sentAtMs",
        "desc",
      )
      .limit(
        MAX_PROVIDER_MESSAGES_TO_CHECK,
      )
      .get();

  return snapshot.docs.map(
    (document) => ({
      id:
        document.id,

      ...(
        document.data() ||
        {}
      ),
    }),
  );
}

function latestIncomingMs(
  messages,
) {
  let latest =
    0;

  for (
    const message
    of messages
  ) {
    const direction =
      clean(
        message.direction,
      ).toLowerCase();

    const incoming =
      direction ===
        "incoming" ||
      message.isIncoming ===
        true ||
      message.incoming ===
        true ||
      message.fromMe ===
        false;

    if (!incoming) {
      continue;
    }

    latest =
      Math.max(
        latest,
        Number(
          message.sentAtMs,
        ) ||
        valueToMillis(
          message.sentAt ||
          message.timestamp ||
          message.createdAt,
        ),
      );
  }

  return latest;
}

function latestFollowUpInfo(
  messages,
) {
  let latestIndex =
    -1;

  let latestAtMs =
    0;

  for (
    const message
    of messages
  ) {
    if (
      clean(
        message.source,
      ) !==
      "linkedin_follow_up"
    ) {
      continue;
    }

    const index =
      Number(
        message.followUpIndex,
      );

    if (
      Number.isFinite(
        index,
      )
    ) {
      latestIndex =
        Math.max(
          latestIndex,
          index,
        );
    }

    latestAtMs =
      Math.max(
        latestAtMs,
        Number(
          message.sentAtMs,
        ) ||
        valueToMillis(
          message.sentAt ||
          message.timestamp ||
          message.createdAt,
        ),
      );
  }

  return {
    sentCount:
      latestIndex >= 0
        ? latestIndex + 1
        : 0,

    latestAtMs,
  };
}

function initialOutreachMs({
  messages,
  chat,
}) {
  let earliest =
    0;

  for (
    const message
    of messages
  ) {
    if (
      clean(
        message.source,
      ) !==
      "campaign_outreach"
    ) {
      continue;
    }

    const atMs =
      Number(
        message.sentAtMs,
      ) ||
      valueToMillis(
        message.sentAt ||
        message.timestamp ||
        message.createdAt,
      );

    if (
      atMs > 0 &&
      (
        earliest === 0 ||
        atMs < earliest
      )
    ) {
      earliest =
        atMs;
    }
  }

  return (
    earliest ||
    valueToMillis(
      chat.outreachSentAt ||
      chat.lastOutgoingMessageAt ||
      chat.lastMessageAt,
    )
  );
}

function providerHasIncomingAfter({
  messages,
  selfProviderIds,
  afterMs,
}) {
  return messages.some(
    (message) => {
      if (
        messageIsSender(
          message,
          selfProviderIds,
        )
      ) {
        return false;
      }

      const atMs =
        valueToMillis(
          messageTimestamp(
            message,
          ),
        );

      return (
        atMs > 0 &&
        atMs >
          afterMs
      );
    },
  );
}

async function stopFollowUpsForReply({
  chatRef,
  reason,
}) {
  await chatRef.set(
    {
      followUpStopped:
        true,

      followUpState:
        "stopped",

      followUpStopReason:
        reason,

      followUpStoppedAt:
        FieldValue
          .serverTimestamp(),

      followUpLeaseId:
        FieldValue
          .delete(),

      followUpLeaseExpiresAtMs:
        0,

      updatedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );
}

async function processChatFollowUp({
  organisationId,
  workspaceId,
  accountId,
  selfProviderIds,
  chatDocument,
}) {
  const chatRef =
    chatDocument.ref;

  const chat =
    chatDocument.data() ||
    {};

  const campaignId =
    clean(
      chat.campaignId,
    );

  const leadId =
    clean(
      chat.leadId,
    );

  const providerChatId =
    firstString(
      chat.unipileChatId,
      chat.chatId,
    );

  if (
    !campaignId ||
    !leadId ||
    !providerChatId
  ) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "not_campaign_outreach_chat",
    };
  }

  if (
    chat.followUpStopped ===
    true
  ) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "follow_up_stopped",
    };
  }

  const campaignRef =
    campaignsRef(
      organisationId,
      workspaceId,
    ).doc(
      campaignId,
    );

  const campaignSnapshot =
    await campaignRef.get();

  if (!campaignSnapshot.exists) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "campaign_missing",
    };
  }

  const campaign =
    campaignSnapshot.data() ||
    {};

  const campaignStatus =
    clean(
      campaign.status,
    ).toLowerCase();

  if (
    [
      "paused",
      "archived",
      "deleted",
      "cancelled",
      "canceled",
      "disabled",
    ].includes(
      campaignStatus,
    ) ||
    campaign.followUpsEnabled ===
      false
  ) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "campaign_follow_ups_disabled",
    };
  }

  const steps =
    getCampaignFollowUps(
      campaign,
    );

  if (
    steps.length ===
    0
  ) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "campaign_has_no_follow_up_steps",
    };
  }

  const messages =
    await localMessageHistory({
      chatRef,
    });

  const localIncomingAt =
    latestIncomingMs(
      messages,
    );

  const followUpInfo =
    latestFollowUpInfo(
      messages,
    );

  const persistedSentCount =
    Math.max(
      0,
      Number(
        chat
          .followUpSentCount,
      ) ||
      0,
    );

  const sentCount =
    Math.max(
      persistedSentCount,
      followUpInfo.sentCount,
    );

  if (
    sentCount >=
    steps.length
  ) {
    await chatRef.set(
      {
        followUpState:
          "completed",

        followUpCompletedAt:
          FieldValue
            .serverTimestamp(),

        followUpLeaseId:
          FieldValue
            .delete(),

        followUpLeaseExpiresAtMs:
          0,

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
      sent:
        false,

      skipped:
        true,

      reason:
        "follow_ups_complete",
    };
  }

  const openerAtMs =
    initialOutreachMs({
      messages,
      chat,
    });

  if (!openerAtMs) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "missing_initial_outreach_time",
    };
  }

  /*
   * Any inbound message after the opener permanently stops automatic
   * follow-ups for this conversation.
   */
  if (
    localIncomingAt >
    openerAtMs
  ) {
    await stopFollowUpsForReply({
      chatRef,
      reason:
        "prospect_replied",
    });

    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "prospect_replied",
    };
  }

  const step =
    steps[
      sentCount
    ];

  const previousSendAtMs =
    sentCount > 0
      ? (
          followUpInfo
            .latestAtMs ||
          valueToMillis(
            chat
              .lastFollowUpSentAt,
          ) ||
          openerAtMs
        )
      : openerAtMs;

  const dueAtMs =
    previousSendAtMs +
    step.delayHours *
      60 *
      60 *
      1000;

  if (
    Date.now() <
    dueAtMs
  ) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "not_due_yet",

      dueAtMs,
    };
  }

  /*
   * Provider-level safety check immediately before sending. This prevents
   * a follow-up even if the normal inbox sync has not imported a new reply yet.
   */
  const providerMessages =
    await fetchProviderMessages({
      chatId:
        providerChatId,
    });

  if (
    providerHasIncomingAfter({
      messages:
        providerMessages,

      selfProviderIds,

      afterMs:
        openerAtMs,
    })
  ) {
    await stopFollowUpsForReply({
      chatRef,
      reason:
        "prospect_replied_provider",
    });

    return {
      sent:
        false,

      skipped:
        true,

      reason:
        "prospect_replied_provider",
    };
  }

  const rendered =
    renderFollowUpMessage({
      template:
        step.message,

      chat,
    });

  if (
    !rendered.message
  ) {
    await chatRef.set(
      {
        followUpState:
          "blocked",

        followUpError:
          rendered
            .unresolved
            .length >
          0
            ? `Unresolved variables: ${rendered.unresolved.join(", ")}`
            : "Follow-up rendered to an empty message.",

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
      sent:
        false,

      skipped:
        true,

      reason:
        "invalid_follow_up_message",
    };
  }

  const claim =
    await claimFollowUp({
      chatRef,

      expectedFollowUpIndex:
        sentCount,
    });

  if (!claim.claimed) {
    return {
      sent:
        false,

      skipped:
        true,

      reason:
        claim.reason,
    };
  }

  let reservation =
    null;

  try {
    reservation =
      await reserveQuota({
        organisationId,
        workspaceId,
        linkedinAccountId:
          accountId,
        campaignId,
      });

    /*
     * Check the provider one more time AFTER the lease/quota reservation.
     * A reply arriving between the first safety check and claim must still
     * stop the send.
     */
    const finalProviderMessages =
      await fetchProviderMessages({
        chatId:
          providerChatId,
      });

    if (
      providerHasIncomingAfter({
        messages:
          finalProviderMessages,

        selfProviderIds,

        afterMs:
          openerAtMs,
      })
    ) {
      await releaseQuota({
        organisationId,
        workspaceId,
        linkedinAccountId:
          accountId,
        reservationId:
          reservation
            .reservationId,
      });

      await stopFollowUpsForReply({
        chatRef,
        reason:
          "prospect_replied_before_send",
      });

      return {
        sent:
          false,

        skipped:
          true,

        reason:
          "prospect_replied_before_send",
      };
    }

    const sent =
      await sendProviderMessage({
        chatId:
          providerChatId,

        accountId,

        message:
          rendered.message,
      });

    const now =
      Timestamp.now();

    const providerMessageId =
      sent.messageId;

    const localMessageId =
      providerMessageId
        ? stableDocId(
            "message",
            providerMessageId,
          )
        : stableDocId(
            "message",
            providerChatId,
            "follow-up",
            sentCount,
            now.toMillis(),
          );

    const messageRef =
      chatRef
        .collection(
          "messages",
        )
        .doc(
          localMessageId,
        );

    const outreachRef =
      campaignRef
        .collection(
          "Outreach",
        )
        .doc(
          leadId,
        );

    const nextSentCount =
      sentCount + 1;

    const batch =
      db.batch();

    batch.set(
      messageRef,
      {
        platform:
          "linkedin",

        provider:
          "unipile",

        accountId,

        unipileAccountId:
          accountId,

        chatId:
          providerChatId,

        unipileChatId:
          providerChatId,

        messageId:
          providerMessageId ||
          localMessageId,

        unipileMessageId:
          providerMessageId ||
          null,

        message:
          rendered.message,

        text:
          rendered.message,

        body:
          rendered.message,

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

        sentAt:
          now,

        sentAtMs:
          now.toMillis(),

        timestamp:
          now,

        createdAt:
          now,

        source:
          "linkedin_follow_up",

        campaignId,

        leadId,

        followUpIndex:
          sentCount,

        followUpStepId:
          step.id,

        syncedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );

    batch.set(
      chatRef,
      {
        lastMessage:
          rendered.message,

        lastMessageAt:
          now,

        lastMessageTimestamp:
          now,

        lastMessageDirection:
          "outgoing",

        lastOutgoingMessage:
          rendered.message,

        lastOutgoingMessageAt:
          now,

        followUpSentCount:
          nextSentCount,

        lastFollowUpSentAt:
          now,

        lastFollowUpIndex:
          sentCount,

        lastFollowUpStepId:
          step.id,

        followUpState:
          nextSentCount >=
          steps.length
            ? "completed"
            : "waiting",

        followUpCompletedAt:
          nextSentCount >=
          steps.length
            ? now
            : null,

        followUpLeaseId:
          FieldValue
            .delete(),

        followUpLeaseExpiresAtMs:
          0,

        followUpError:
          null,

        syncedAt:
          FieldValue
            .serverTimestamp(),

        updatedAt:
          now,
      },
      {
        merge:
          true,
      },
    );

    batch.set(
      outreachRef,
      {
        followUpSentCount:
          nextSentCount,

        lastFollowUpSentAt:
          now,

        lastFollowUpIndex:
          sentCount,

        lastFollowUpMessage:
          rendered.message,

        lastFollowUpMessageId:
          providerMessageId ||
          localMessageId,

        followUpState:
          nextSentCount >=
          steps.length
            ? "completed"
            : "waiting",

        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );

    batch.set(
      campaignRef,
      {
        followUpsSent:
          FieldValue
            .increment(
              1,
            ),

        lastFollowUpAt:
          now,

        updatedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );

    await batch.commit();

    await markReservationSent({
      organisationId,
      workspaceId,
      linkedinAccountId:
        accountId,

      reservationId:
        reservation
          .reservationId,

      chatId:
        providerChatId,

      providerMessageId,
    });

    return {
      sent:
        true,

      campaignId,
      leadId,

      followUpIndex:
        sentCount,

      followUpStepId:
        step.id,

      messageId:
        providerMessageId ||
        localMessageId,
    };
  } catch (error) {
    if (reservation) {
      await releaseQuota({
        organisationId,
        workspaceId,
        linkedinAccountId:
          accountId,

        reservationId:
          reservation
            .reservationId,
      }).catch(
        (releaseError) => {
          logger.error(
            "Could not release LinkedIn follow-up quota",
            {
              organisationId,
              workspaceId,
              campaignId,
              leadId,
              error:
                clean(
                  releaseError
                    ?.message,
                ) ||
                String(
                  releaseError,
                ),
            },
          );
        },
      );
    }

    await chatRef.set(
      {
        followUpLeaseId:
          FieldValue
            .delete(),

        followUpLeaseExpiresAtMs:
          0,

        followUpState:
          "error",

        followUpError:
          (
            clean(
              error?.message,
            ) ||
            String(error)
          ).slice(
            0,
            2000,
          ),

        followUpLastFailedAt:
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

    throw error;
  }
}

async function processWorkspaceFollowUps({
  organisationId,
  workspaceId,
  maxSends =
    MAX_FOLLOW_UP_SENDS_PER_RUN,
}) {
  const automation =
    await getFollowUpAutomationState({
      organisationId,
      workspaceId,
    });

  if (!automation.enabled) {
    return {
      organisationId,
      workspaceId,

      sentCount:
        0,

      skipped:
        true,

      reason:
        !automation.connected
          ? "linkedin_not_connected"
          : !automation
              .automationEnabled
            ? "linkedin_automation_disabled"
            : "linkedin_follow_ups_disabled",
    };
  }

  const account =
    await fetchLinkedInAccount(
      automation.accountId,
    );

  const selfProviderIds =
    getSelfProviderIds(
      account,
    );

  const snapshot =
    await linkedinChatsRef(
      organisationId,
      workspaceId,
    )
      .where(
        "platform",
        "==",
        "linkedin",
      )
      .limit(
        MAX_WORKSPACE_CHATS_PER_RUN,
      )
      .get();

  const results =
    [];

  let sentCount =
    0;

  for (
    const document
    of snapshot.docs
  ) {
    if (
      sentCount >=
      maxSends
    ) {
      break;
    }

    try {
      const result =
        await processChatFollowUp({
          organisationId,
          workspaceId,

          accountId:
            automation.accountId,

          selfProviderIds,

          chatDocument:
            document,
        });

      results.push({
        chatDocumentId:
          document.id,

        ...result,
      });

      if (
        result.sent ===
        true
      ) {
        sentCount +=
          1;
      }
    } catch (error) {
      logger.error(
        "LinkedIn follow-up processing failed for chat",
        {
          organisationId,
          workspaceId,

          chatDocumentId:
            document.id,

          error:
            clean(
              error?.message,
            ) ||
            String(error),
        },
      );

      results.push({
        chatDocumentId:
          document.id,

        sent:
          false,

        error:
          clean(
            error?.message,
          ) ||
          String(error),
      });
    }
  }

  return {
    organisationId,
    workspaceId,

    sent:
      sentCount >
      0,

    sentCount,

    checkedCount:
      results.length,

    results,
  };
}

async function loadAllLinkedInWorkspaces() {
  const organisations =
    await db
      .collection(
        "Organisation",
      )
      .get();

  const contexts =
    [];

  for (
    const organisation
    of organisations.docs
  ) {
    const workspaces =
      await organisation.ref
        .collection(
          "WorkSpace",
        )
        .get();

    for (
      const workspace
      of workspaces.docs
    ) {
      contexts.push({
        organisationId:
          organisation.id,

        workspaceId:
          workspace.id,
      });
    }
  }

  return contexts;
}

/*
 * Optional helper callable for the Campaign UI.
 *
 * Stored on:
 * Organisation/{org}/WorkSpace/{workspace}/Campaigns/{campaignId}.followUps
 *
 * Shape:
 * [
 *   { id: "follow-up-1", delayHours: 72, message: "..." },
 *   { id: "follow-up-2", delayHours: 120, message: "..." }
 * ]
 *
 * Each delay is relative to the PREVIOUS outbound campaign message.
 */
const setLinkedInCampaignFollowUps =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        30,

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
          "You must be signed in to configure LinkedIn follow-ups.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        firstString(
          data.organisationId,
          data.organizationId,
        );

      const workspaceId =
        firstString(
          data.workspaceId,
          data.workSpaceId,
        );

      const campaignId =
        clean(
          data.campaignId,
        );

      if (
        !organisationId ||
        !workspaceId ||
        !campaignId
      ) {
        throw new HttpsError(
          "invalid-argument",
          "organisationId, workspaceId, and campaignId are required.",
        );
      }

      await assertWorkspaceAccess({
        uid,
        organisationId,
        workspaceId,
      });

      if (
        !Array.isArray(
          data.followUps,
        )
      ) {
        throw new HttpsError(
          "invalid-argument",
          "followUps must be an array.",
        );
      }

      if (
        data
          .followUps
          .length >
        MAX_FOLLOW_UP_STEPS
      ) {
        throw new HttpsError(
          "invalid-argument",
          `A LinkedIn campaign can have at most ${MAX_FOLLOW_UP_STEPS} follow-ups.`,
        );
      }

      const normalized =
        data.followUps
          .map(
            normalizeFollowUpStep,
          )
          .filter(
            Boolean,
          );

      if (
        normalized.length !==
        data
          .followUps
          .length
      ) {
        throw new HttpsError(
          "invalid-argument",
          "Every follow-up needs a valid message and delay.",
        );
      }

      const campaignRef =
        campaignsRef(
          organisationId,
          workspaceId,
        ).doc(
          campaignId,
        );

      const campaignSnapshot =
        await campaignRef.get();

      if (
        !campaignSnapshot.exists
      ) {
        throw new HttpsError(
          "not-found",
          "Campaign not found.",
        );
      }

      await campaignRef.set(
        {
          followUps:
            normalized,

          followUpsEnabled:
            data.enabled !==
            false,

          followUpsUpdatedAt:
            FieldValue
              .serverTimestamp(),

          followUpsUpdatedBy:
            uid,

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

        campaignId,

        enabled:
          data.enabled !==
          false,

        followUps:
          normalized,
      };
    },
  );

const runLinkedInFollowUpsNow =
  onCall(
    {
      region:
        REGION,

      timeoutSeconds:
        300,

      memory:
        "512MiB",

      maxInstances:
        3,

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
          "You must be signed in to run LinkedIn follow-ups.",
        );
      }

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const organisationId =
        firstString(
          data.organisationId,
          data.organizationId,
        );

      const workspaceId =
        firstString(
          data.workspaceId,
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

      await assertWorkspaceAccess({
        uid,
        organisationId,
        workspaceId,
      });

      const automation =
        await getFollowUpAutomationState({
          organisationId,
          workspaceId,
        });

      if (
        !automation.connected
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Connect LinkedIn before running follow-ups.",
        );
      }

      if (
        !automation
          .automationEnabled
      ) {
        throw new HttpsError(
          "failed-precondition",
          "LinkedIn automation is disabled in Integrations.",
        );
      }

      if (
        !automation
          .followUpsEnabled
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Automate follow-ups is disabled in LinkedIn Integrations.",
        );
      }

      return processWorkspaceFollowUps({
        organisationId,
        workspaceId,

        maxSends:
          clampInt(
            data.maxSends,
            MAX_FOLLOW_UP_SENDS_PER_RUN,
            1,
            MAX_FOLLOW_UP_SENDS_PER_RUN,
          ),
      });
    },
  );

const runLinkedInFollowUps =
  onSchedule(
    {
      region:
        REGION,

      schedule:
        FOLLOW_UP_SCHEDULE,

      timeZone:
        "UTC",

      timeoutSeconds:
        540,

      memory:
        "512MiB",

      maxInstances:
        1,

      secrets: [
        UNIPILE_API_KEY,
      ],
    },

    async () => {
      const contexts =
        await loadAllLinkedInWorkspaces();

      const results =
        [];

      let globalSent =
        0;

      for (
        const context
        of contexts
      ) {
        if (
          globalSent >=
          MAX_FOLLOW_UP_SENDS_PER_RUN
        ) {
          break;
        }

        try {
          const result =
            await processWorkspaceFollowUps({
              ...context,

              maxSends:
                MAX_FOLLOW_UP_SENDS_PER_RUN -
                globalSent,
            });

          globalSent +=
            Number(
              result.sentCount,
            ) ||
            0;

          results.push(
            result,
          );
        } catch (error) {
          logger.error(
            "Scheduled LinkedIn follow-up workspace failed",
            {
              ...context,

              error:
                clean(
                  error?.message,
                ) ||
                String(error),
            },
          );

          results.push({
            ...context,

            sent:
              false,

            sentCount:
              0,

            error:
              clean(
                error?.message,
              ) ||
              String(error),
          });
        }
      }

      logger.info(
        "Finished scheduled LinkedIn follow-ups",
        {
          workspaceCount:
            contexts.length,

          sentCount:
            globalSent,

          results,
        },
      );
    },
  );

module.exports = {
  setLinkedInCampaignFollowUps,
  runLinkedInFollowUpsNow,
  runLinkedInFollowUps,
};
