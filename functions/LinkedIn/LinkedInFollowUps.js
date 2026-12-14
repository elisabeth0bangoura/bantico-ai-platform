"use strict";
const companyQualification = require("./CompanyResearch");
const { createGuardedFetch, getLinkedInAccountPause } = require("./LinkedInLeadSafety");
// Every Unipile call goes through the per-account LinkedIn guard (LinkedInLeadSafety.js).
const fetch = createGuardedFetch("LinkedInFollowUps");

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

// ── Sending hours (e.g. 7am–5pm New York, Mon–Fri) ──────────────────────────
// Saved on the customer's LinkedIn agents as Agents/{id}.sendingWindow =
// { enabled, timeZone, startHour, endHour, days }. Not enabled = send any time.
// Outside the window nothing is sent; due work waits for the window to open.
const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function intIn(value, min, max, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
}

function readSendingWindow(raw) {
  const w = raw && typeof raw === "object" ? raw : {};
  if (w.enabled !== true) return null;
  const timeZone = typeof w.timeZone === "string" && w.timeZone.trim()
    ? w.timeZone.trim() : "America/New_York";
  try { new Intl.DateTimeFormat("en-US", { timeZone }); } catch { return null; }
  const startHour = intIn(w.startHour, 0, 23, 7);
  const endHour = intIn(w.endHour, 1, 24, 17);
  if (endHour <= startHour) return null;
  const days = Array.isArray(w.days) && w.days.length
    ? [...new Set(w.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))]
    : [1, 2, 3, 4, 5];
  if (!days.length) return null;
  return { timeZone, startHour, endHour, days };
}

function localParts(ms, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(new Date(ms));
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  return { day: DAY_INDEX[get("weekday")], hour: Number(get("hour")) % 24 };
}

function isInsideSendingWindow(window, ms = Date.now()) {
  if (!window) return true;
  const { day, hour } = localParts(ms, window.timeZone);
  return window.days.includes(day) && hour >= window.startHour && hour < window.endHour;
}

/** Next moment the window opens (ms). Returns `ms` when already inside. */
function nextWindowOpenMs(window, ms = Date.now()) {
  if (!window || isInsideSendingWindow(window, ms)) return ms;
  const step = 15 * 60 * 1000;
  let t = Math.ceil(ms / step) * step;
  for (let i = 0; i < 8 * 24 * 4; i += 1, t += step) {
    if (isInsideSendingWindow(window, t)) return t;
  }
  return ms + 60 * 60 * 1000;
}

/**
 * Window for a workspace: the first LinkedIn agent with an enabled window,
 * else the workspace document's own `sendingWindow`.
 */
async function loadSendingWindow(wsRef, workspaceData = null) {
  try {
    const snap = await wsRef.collection("Agents")
      .where("sendingWindow.enabled", "==", true).limit(10).get();
    for (const d of snap.docs) {
      const a = d.data() || {};
      const sources = Array.isArray(a.sources) ? a.sources : [];
      if (sources.length && !sources.includes("linkedin")) continue;
      const w = readSendingWindow(a.sendingWindow);
      if (w) return w;
    }
  } catch (_) { /* fall back to the workspace setting */ }
  const data = workspaceData || (await wsRef.get()).data() || {};
  return readSendingWindow(data.sendingWindow);
}
// ─────────────────────────────────────────────────────────────────────────────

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

  // Agent-managed conversations have their own approved sequence and clock.
  // Never let the legacy campaign follow-up worker message them as well.
  if (clean(chat.agentId) || clean(chat.agentNoReplyStatus))
    return { sent: false, skipped: true, reason: "agent_managed_chat" };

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

// Approval-only workspaces: the customer approves every contact and handles
// all messages. Libby defaults on unless outreachPolicy.approvalOnly === false.
async function workspaceIsApprovalOnly(wsRef) {
  const [ws, libby] = await Promise.all([
    wsRef.get(), wsRef.collection("Agents").doc("9TZos679CewPuptJVKwn").get(),
  ]);
  const flag = ws.data()?.outreachPolicy?.approvalOnly;
  return flag === true || (flag !== false && libby.exists);
}

async function processWorkspaceFollowUps({
  organisationId,
  workspaceId,
  maxSends =
    MAX_FOLLOW_UP_SENDS_PER_RUN,
}) {
  if (await workspaceIsApprovalOnly(workspaceRef(organisationId, workspaceId))) {
    return { organisationId, workspaceId, sentCount: 0, skipped: true, reason: "libby_manual_messages" };
  }
  // Customer's sending hours apply here too (this path ignored them, so
  // campaign follow-ups could go out on a Sunday). Due messages wait.
  if (!isInsideSendingWindow(await loadSendingWindow(workspaceRef(organisationId, workspaceId)))) {
    return { organisationId, workspaceId, sentCount: 0, skipped: true, reason: "outside_sending_window" };
  }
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

// LinkedIn account guard: a paused account (throttling, restriction, logged
// out) gets no follow-ups until the pause ends. Nothing is marked failed.
async function workspaceLinkedInAccountPaused({ organisationId, workspaceId }) {
  const integration = await db
    .doc(`Organisation/${organisationId}/WorkSpace/${workspaceId}/integrations/linkedin`)
    .get().catch(() => null);
  const accountId = String(integration?.data()?.accountId || "").trim();
  if (!accountId) return false;
  return Boolean(await getLinkedInAccountPause(accountId).catch(() => null));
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

        if (await workspaceLinkedInAccountPaused(context)) {
          continue;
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


/*
 * LinkedIn Follow-up Agent: up to TWO no-reply follow-ups after the
 * accepted-connection first message (sent by LinkedInConnectionStatusSync.js).
 *
 * Agent: Organisation/{org}/WorkSpace/{ws}/Agents/{agentId}
 *   type: "followups", sources: ["linkedin"], status: "active", active: true
 *   followUp: {
 *     afterConnectionAccepted,   first message (in-target people)
 *     offTarget,                 plain note for people outside the target
 *     noReply,   delayDays       follow-up 1, N days after the first message
 *     noReply2,  delayDays2      follow-up 2 (optional), N days after follow-up 1
 *     noReply3,  delayDays3      follow-up 3 (optional, needs follow-up 2),
 *                                N days after follow-up 2. Maximum: 3.
 *   }                            (delayDays2/3 missing -> delayDays)
 *
 * People who got the off-target note (lead.postAcceptFit === "off_target")
 * never get follow-ups.
 *
 * Only previously accepted leads with a recorded Bantico first message are
 * eligible. Any reply or later manual message stops the automation. An
 * ambiguous provider send is NEVER retried automatically (at-most-once).
 */
const AGENT_NO_REPLY_SCAN_LIMIT = 250;
// Checked every 15 minutes (was 5) with 9 sends per run instead of 3: the same
// maximum pace (36 per hour), a third of the Firestore reads. Follow-ups wait
// days, so 15 minutes later makes no difference to the prospect. Each LinkedIn
// account's own daily/weekly limits still apply.
const AGENT_NO_REPLY_MAX_SENDS_PER_RUN = 9;
const AGENT_NO_REPLY_SCHEDULE = "every 15 minutes";
const AGENT_NO_REPLY_AGE_MAX_MS = 45 * 24 * 60 * 60 * 1000;

// A Follow-ups agent, or (workspace without one) a running campaign with its
// own messages: same rule as campaignMessagesRunning in LinkedInConnectionStatusSync.js.
const CAMPAIGN_AGENT_TYPES = ["icp", "prospecting", "ideal_customers"];
function isRunningLinkedInFollowUpAgent(agent = {}) {
  const status = clean(agent.status).toLowerCase();
  const type = clean(agent.type).toLowerCase();
  return (type === "followups" || CAMPAIGN_AGENT_TYPES.includes(type)) &&
    Array.isArray(agent.sources) && agent.sources.includes("linkedin") &&
    agent.active !== false &&
    (agent.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status) &&
    Boolean(clean(agent.followUp?.afterConnectionAccepted)) &&
    Boolean(clean(agent.followUp?.noReply));
}

// The campaign's own sending hours win (as for the first message).
function agentSendingWindowOrNull(agent = {}) {
  const raw = agent.sendingWindow;
  return raw && typeof raw === "object" ? { defined: true, window: readSendingWindow(raw) } : { defined: false };
}

const NO_REPLY_STEPS = {
  1: {
    templateKey: "noReply", statusKey: "agentNoReplyStatus", sentKey: "agentNoReplySentAt",
    errorKey: "agentNoReplyError", messageKey: "agentNoReplyMessage",
    providerIdKey: "agentNoReplyProviderMessageId", agentIdKey: "agentNoReplyAgentId",
    claimedKey: "agentNoReplyClaimedAt", source: "linkedin_agent_no_reply_follow_up",
  },
  2: {
    templateKey: "noReply2", statusKey: "agentNoReply2Status", sentKey: "agentNoReply2SentAt",
    errorKey: "agentNoReply2Error", messageKey: "agentNoReply2Message",
    providerIdKey: "agentNoReply2ProviderMessageId", agentIdKey: "agentNoReply2AgentId",
    claimedKey: "agentNoReply2ClaimedAt", source: "linkedin_agent_no_reply_follow_up_2",
  },
  3: {
    templateKey: "noReply3", statusKey: "agentNoReply3Status", sentKey: "agentNoReply3SentAt",
    errorKey: "agentNoReply3Error", messageKey: "agentNoReply3Message",
    providerIdKey: "agentNoReply3ProviderMessageId", agentIdKey: "agentNoReply3AgentId",
    claimedKey: "agentNoReply3ClaimedAt", source: "linkedin_agent_no_reply_follow_up_3",
  },
};
// LinkedIn: at most 3 no-reply follow-ups. More gets reported as spam.
const MAX_NO_REPLY_STEPS = 3;
const NO_REPLY_HANDLED_STATES = ["sending", "sent", "unknown", "blocked", "stopped_replied",
  "stopped_manual", "stopped_paused", "blocked_provider_verification"];

function agentHasSecondFollowUp(agent = {}) {
  return Boolean(clean(agent.followUp?.noReply2));
}

// Step N exists only when every earlier step is configured too.
function agentHasStep(agent = {}, step = 1) {
  if (step < 1 || step > MAX_NO_REPLY_STEPS) return false;
  for (let i = 1; i <= step; i += 1) {
    if (!clean(agent.followUp?.[NO_REPLY_STEPS[i].templateKey])) return false;
  }
  return true;
}

function agentStepDelayMs(agent = {}, step = 1) {
  if (step >= 2) {
    const value = Number(agent.followUp?.[`delayDays${step}`]);
    if (Number.isFinite(value) && value >= 1 && value <= 30) return value * 24 * 60 * 60 * 1000;
    // No separate delay saved: the customer's own follow-up delay, not a guess.
    return agentNoReplyDelayMs(agent);
  }
  return agentNoReplyDelayMs(agent);
}

function agentStepHandled(step, chat = {}, lead = {}) {
  const keys = NO_REPLY_STEPS[step];
  return Boolean(chat.followUpStopped || chat[keys.sentKey] || lead[keys.sentKey] ||
    NO_REPLY_HANDLED_STATES.includes(clean(chat[keys.statusKey]).toLowerCase()) ||
    NO_REPLY_HANDLED_STATES.includes(clean(lead[keys.statusKey]).toLowerCase()) ||
    Math.max(Number(chat.followUpSentCount || 0), Number(lead.followUpSentCount || 0)) >= step);
}

function stepOneSent(chat = {}, lead = {}) {
  return stepSent(1, chat, lead);
}

function stepSent(step, chat = {}, lead = {}) {
  const keys = NO_REPLY_STEPS[step];
  if (!keys) return false;
  return Boolean(chat[keys.sentKey] || lead[keys.sentKey]) ||
    clean(chat[keys.statusKey]).toLowerCase() === "sent" ||
    clean(lead[keys.statusKey]).toLowerCase() === "sent";
}

// Next step for this chat: after follow-up N was sent, N + 1.
function nextNoReplyStep(chat = {}) {
  for (let step = MAX_NO_REPLY_STEPS; step >= 1; step -= 1) {
    if (stepSent(step, chat)) return step + 1;
  }
  return 1;
}

function agentNoReplyDelayMs(agent = {}) {
  const value = Number(agent.followUp?.delayDays);
  // No imaginary delay: an invalid/missing value blocks rather than silently
  // sending after a guessed number of days.
  if (!Number.isFinite(value) || value < 1 || value > 30) return 0;
  return value * 24 * 60 * 60 * 1000;
}

function renderAgentNoReplyMessage(template, lead = {}, chat = {}) {
  const firstName = firstString(lead.firstName,
    firstString(lead.displayName, lead.fullName, lead.name, chat.participantName).split(/\s+/)[0]);
  const companyName = firstString(lead.companyName, lead.company,
    lead.currentRole?.company, chat.companyName, chat.company);
  let message = clean(template);
  const variables = { firstName, companyName };
  for (const [key, value] of Object.entries(variables)) {
    const re = new RegExp(`{{\\s*${key}\\s*}}`, "gi");
    if (re.test(message) && !value) {
      return { message: "", error: `Missing value for {{${key}}}` };
    }
    message = message.replace(re, value);
  }
  const unresolved = message.match(/{{\s*[^}]+\s*}}/g) || [];
  if (unresolved.length || !message || message.length > MAX_MESSAGE_LENGTH) {
    return { message: "", error: unresolved.length
      ? `Unresolved variables: ${unresolved.join(", ")}` : "Invalid or empty follow-up message." };
  }
  return { message };
}

function isIneligibleLeadForNoReply(lead = {}) {
  const approval = clean(lead.approvalStatus).toLowerCase();
  const status = clean(lead.outreachStatus).toLowerCase();
  return lead.linkedinConnectionAccepted !== true ||
    ["rejected", "removed", "declined"].includes(approval) ||
    lead.excluded === true ||
    lead.doNotContact === true || lead.blocked === true ||
    // Got the plain "thanks for connecting" note: not part of the sequence.
    clean(lead.postAcceptFit).toLowerCase() === "off_target" ||
    // Paused (not stopped) until the company is verified for the current
    // targeting: people Bantico found itself never get an automated follow-up
    // on an unverified company. Earlier messages and the chat stay as they are.
    Boolean(companyQualification.outreachBlockReason(lead)) ||
    ["excluded", "do_not_contact", "replied", "interested", "failed"].includes(status);
}

function agentNoReplyAlreadyHandled(chat = {}, lead = {}) {
  return agentStepHandled(1, chat, lead);
}

function latestOutgoingAfterFirst(messages, firstAtMs) {
  return messages.some((message) => {
    const direction = clean(message.direction).toLowerCase();
    const outgoing = direction === "outgoing" || message.fromMe === true || message.isMine === true;
    const ms = Number(message.sentAtMs) || valueToMillis(message.sentAt || message.timestamp || message.createdAt);
    return outgoing && ms > firstAtMs + 90_000;
  });
}

async function findNoReplyLead(wsRef, chatDoc) {
  const chat = chatDoc.data() || {};
  const leadId = firstString(chat.leadId, chat.linkedinLeadId);
  if (leadId) {
    const snapshot = await wsRef.collection("Leads").doc(leadId).get();
    return snapshot.exists ? snapshot : null;
  }
  // Older MANUAL first messages created by sendLinkedInLeadMessage don't put
  // leadId on the chat, but save linkedinChatDocumentId on the original lead.
  const matched = await wsRef.collection("Leads")
    .where("linkedinChatDocumentId", "==", chatDoc.id).limit(2).get();
  return matched.size === 1 ? matched.docs[0] : null;
}

async function agentNoReplyStop(chatRef, leadRef, reason, step = 1) {
  const statusKey = NO_REPLY_STEPS[step].statusKey;
  const batch = db.batch();
  batch.set(chatRef, {
    [statusKey]: reason, followUpStopped: true,
    followUpState: "stopped", followUpStopReason: reason,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  batch.set(leadRef, {
    [statusKey]: reason, updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  await batch.commit();
}

/*
 * Per-campaign messages (Nov 2026, see LinkedInConnectionStatusSync.js).
 * The follow-ups come from the SAME place as the first message: the campaign
 * saved on the chat (messagesAgentId) or lead (agentFirstMessageMessagesFrom).
 * Nothing saved (older conversations) = the Follow-ups agent, as before.
 * A campaign whose messages were removed sends nothing more: never mix a
 * campaign's first message with another audience's follow-ups.
 */
async function resolveFollowUpMessages({ wsRef, chat = {}, lead = {}, agentRef, agent }) {
  const id = firstString(chat.messagesAgentId, lead.agentFirstMessageMessagesFrom);
  if (!id || id === agentRef.id) return { ref: agentRef, data: agent, own: false };
  if (id.includes("/")) return { missing: true };
  const snap = await wsRef.collection("Agents").doc(id).get().catch(() => null);
  const data = snap?.exists ? snap.data() || {} : {};
  if (data.type === "followups" || !clean(data.followUp?.afterConnectionAccepted)) return { missing: true };
  return { ref: snap.ref, data, own: true };
}

async function processAgentNoReplyChat({ wsRef, chatDoc, agentRef, agent,
  accountId, selfProviderIds, organisationId, workspaceId, strictAgent = false }) {
  const chat = chatDoc.data() || {};
  if (clean(chat.platform).toLowerCase() !== "linkedin" || chat.followUpStopped) {
    return { reason: "already_handled" };
  }
  if (clean(chat.postAcceptFit).toLowerCase() === "off_target") return { reason: "off_target" };
  // Follow-up N sent -> this chat is waiting for follow-up N + 1 (if configured).
  const step = nextNoReplyStep(chat);
  if (step > MAX_NO_REPLY_STEPS) return { reason: "sequence_complete" };
  const keys = NO_REPLY_STEPS[step];
  if (agentStepHandled(step, chat)) return { reason: "already_handled" };
  const providerChatId = firstString(chat.unipileChatId, chat.chatId);
  if (!providerChatId || (chat.unipileAccountId || chat.accountId) !== accountId) {
    return { reason: "different_account_or_missing_chat" };
  }
  // An explicitly assigned agent must match; otherwise older Bantico manual
  // first messages may use the one running agent for this customer base.
  if (clean(chat.agentId) && chat.agentId !== agentRef.id) return { reason: "different_agent" };
  // Campaign as the switch: only conversations that campaign started.
  if (strictAgent && clean(chat.agentId) !== agentRef.id) return { reason: "different_agent" };
  const leadSnap = await findNoReplyLead(wsRef, chatDoc);
  if (!leadSnap) return { reason: "lead_not_found" };
  const lead = leadSnap.data() || {};
  if (isIneligibleLeadForNoReply(lead) || agentStepHandled(step, chat, lead)) {
    return { reason: "lead_not_eligible" };
  }
  // Whose follow-ups: the campaign's own, or the Follow-ups agent's.
  const source = await resolveFollowUpMessages({ wsRef, chat, lead, agentRef, agent });
  if (source.missing) return { reason: "campaign_messages_missing" };
  const msgRef = source.ref;
  const msgAgent = source.data;
  if (!agentHasStep(msgAgent, step)) return { reason: "sequence_complete" };
  if (step > 1 && !stepSent(step - 1, chat, lead)) return { reason: "lead_not_eligible" };
  if (clean(chat.leadId) && clean(chat.leadId) !== leadSnap.id) return { reason: "lead_mismatch" };
  if (clean(lead.linkedinChatDocumentId) && clean(lead.linkedinChatDocumentId) !== chatDoc.id) {
    return { reason: "chat_mismatch" };
  }
  // Never infer first-message time from latest chat activity (could be a reply).
  const firstMs = valueToMillis(lead.linkedinFirstMessageSentAt ||
    lead.postAcceptanceMessageSentAt || lead.agentFirstMessageSentAt);
  // The message this step follows: the first message (step 1) or the
  // previous follow-up. Delay and "manual message since" use this anchor.
  const previousSentKey = step > 1 ? NO_REPLY_STEPS[step - 1].sentKey : "";
  const anchorMs = step === 1 ? firstMs
    : valueToMillis(lead[previousSentKey] || chat[previousSentKey]);
  const delayMs = agentStepDelayMs(msgAgent, step);
  if (!firstMs || !anchorMs || !delayMs || anchorMs > Date.now() ||
      Date.now() - anchorMs > AGENT_NO_REPLY_AGE_MAX_MS ||
      Date.now() < anchorMs + delayMs) return { reason: "not_due" };

  const local = await localMessageHistory({ chatRef: chatDoc.ref });
  if (latestIncomingMs(local) > firstMs) {
    await agentNoReplyStop(chatDoc.ref, leadSnap.ref, "stopped_replied", step);
    return { reason: "replied" };
  }
  if (latestOutgoingAfterFirst(local, anchorMs)) {
    await agentNoReplyStop(chatDoc.ref, leadSnap.ref, "stopped_manual", step);
    return { reason: "already_followed_up_manually" };
  }
  // Fail closed when the provider inbox is unreachable or cannot be verified.
  const checkProvider = async () => {
    const messages = await fetchProviderMessages({ chatId: providerChatId });
    if (!messages.length) return "provider_history_empty";
    // A message with unknown sender/timestamp is not proof of "no reply".
    if (messages.some(m => (messageTimestamp(m) == null ||
          !valueToMillis(messageTimestamp(m))) ||
          (booleanLike(m.is_sender ?? m.isSender ?? m.from_me ?? m.fromMe) === null &&
            !messageSenderId(m)))) return "unverifiable_provider_history";
    // Any incoming message means this isn't a genuine no-reply conversation.
    // This is intentionally stricter than looking only after the first send.
    if (messages.some(m => !messageIsSender(m, selfProviderIds))) return "stopped_replied";
    // Any later outgoing message means someone already continued the thread.
    if (messages.some((m) => messageIsSender(m, selfProviderIds) &&
        valueToMillis(messageTimestamp(m)) > anchorMs + 90_000)) return "stopped_manual";
    // The message this step follows must be verified at the provider, not
    // just a conversation ID (first message for step 1, follow-up 1 for step 2).
    const anchorFound = messages.some((m) => messageIsSender(m, selfProviderIds) &&
      Math.abs(valueToMillis(messageTimestamp(m)) - anchorMs) < 5 * 60_000);
    return anchorFound ? "ok" : "first_message_not_confirmed";
  };
  const checked = await checkProvider();
  if (["stopped_replied", "stopped_manual"].includes(checked)) {
    await agentNoReplyStop(chatDoc.ref, leadSnap.ref, checked, step);
    return { reason: checked };
  }
  if (checked !== "ok") return { reason: checked };
  const template = clean(msgAgent.followUp?.[keys.templateKey]);
  const rendered = renderAgentNoReplyMessage(template, lead, chat);
  if (!rendered.message) {
    await chatDoc.ref.set({ [keys.errorKey]: rendered.error,
      [keys.statusKey]: "blocked", updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return { reason: "invalid_template" };
  }

  // Reserve quota before claiming a permanent at-most-once send. Limit errors
  // can be retried on later schedules without creating duplicate risk.
  const reservation = await reserveQuota({ organisationId, workspaceId,
    linkedinAccountId: accountId, campaignId: clean(chat.campaignId) });
  let claimed = false;
  let providerAttempted = false;
  try {
    claimed = await db.runTransaction(async (tx) => {
      const [freshChat, freshLead, freshAgent, freshMsg] = await Promise.all([
        tx.get(chatDoc.ref), tx.get(leadSnap.ref), tx.get(agentRef),
        source.own ? tx.get(msgRef) : Promise.resolve(null),
      ]);
      if (!freshChat.exists || !freshLead.exists || !freshAgent.exists) return false;
      if (source.own && !freshMsg?.exists) return false;
      const latestChat = freshChat.data() || {};
      const latestLead = freshLead.data() || {};
      const latestMsg = source.own ? freshMsg.data() || {} : freshAgent.data() || {};
      if (!isRunningLinkedInFollowUpAgent(freshAgent.data() || {}) ||
          !agentStepDelayMs(latestMsg, step) ||
          clean(latestMsg.followUp?.[keys.templateKey]) !== template ||
          agentStepHandled(step, latestChat, latestLead) ||
          (step > 1 && !stepSent(step - 1, latestChat, latestLead)) ||
          !agentHasStep(latestMsg, step) ||
          isIneligibleLeadForNoReply(latestLead) ||
          (clean(latestChat.agentId) && latestChat.agentId !== agentRef.id) ||
          valueToMillis(latestLead.linkedinFirstMessageSentAt || latestLead.postAcceptanceMessageSentAt || latestLead.agentFirstMessageSentAt) !== firstMs ||
          Date.now() < anchorMs + agentStepDelayMs(latestMsg, step)) return false;
      tx.set(chatDoc.ref, { [keys.statusKey]: "sending", [keys.agentIdKey]: agentRef.id,
        [keys.claimedKey]: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      tx.set(leadSnap.ref, { [keys.statusKey]: "sending", [keys.agentIdKey]: agentRef.id,
        updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      return true;
    });
    if (!claimed) return { reason: "claim_rejected" };

    // Pause/reply can occur between claim and POST. Recheck before contacting.
    const [freshAgent, freshLead, freshMsgSnap] = await Promise.all([agentRef.get(), leadSnap.ref.get(),
      source.own ? msgRef.get() : Promise.resolve(null)]);
    const freshMsgData = source.own ? (freshMsgSnap?.exists ? freshMsgSnap.data() || {} : {}) : freshAgent.data() || {};
    if (!freshAgent.exists || !isRunningLinkedInFollowUpAgent(freshAgent.data()) ||
        clean(freshMsgData.followUp?.[keys.templateKey]) !== template ||
        agentStepDelayMs(freshMsgData, step) !== delayMs ||
        isIneligibleLeadForNoReply(freshLead.data() || {})) {
      await agentNoReplyStop(chatDoc.ref, leadSnap.ref, "stopped_paused", step);
      return { reason: "agent_paused" };
    }
    const finalCheck = await checkProvider();
    if (finalCheck !== "ok") {
      if (["stopped_replied", "stopped_manual"].includes(finalCheck))
        await agentNoReplyStop(chatDoc.ref, leadSnap.ref, finalCheck, step);
      else await agentNoReplyStop(chatDoc.ref, leadSnap.ref, "blocked_provider_verification", step);
      return { reason: finalCheck };
    }
    providerAttempted = true;
    const delivered = await sendProviderMessage({ chatId: providerChatId,
      accountId, message: rendered.message });
    const now = Timestamp.now();
    const messageId = delivered.messageId ||
      stableDocId(step === 1 ? "agent-no-reply" : `agent-no-reply-${step}`, providerChatId, agentRef.id);
    // More to come only when the next follow-up is configured.
    const sequenceDone = step >= MAX_NO_REPLY_STEPS || !agentHasStep(freshMsgData, step + 1);
    const msgRef = chatDoc.ref.collection("messages").doc(stableDocId("message", messageId));
    const batch = db.batch();
    batch.set(msgRef, { platform: "linkedin", provider: "unipile", accountId,
      unipileAccountId: accountId, chatId: providerChatId, unipileChatId: providerChatId,
      providerMessageId: delivered.messageId || null, messageId,
      message: rendered.message, text: rendered.message, body: rendered.message,
      direction: "outgoing", isIncoming: false, incoming: false, isMine: true, fromMe: true,
      sentAt: now, sentAtMs: now.toMillis(), timestamp: now, createdAt: now,
      source: keys.source, automated: true, followUpStep: step,
      automatedFollowUp: true, agentId: agentRef.id, leadId: leadSnap.id,
      syncedAt: FieldValue.serverTimestamp() }, { merge: true });
    batch.set(chatDoc.ref, { [keys.statusKey]: "sent", [keys.sentKey]: now,
      [keys.messageKey]: rendered.message, [keys.providerIdKey]: delivered.messageId || null,
      followUpState: sequenceDone ? "completed" : `waiting_follow_up_${step + 1}`,
      followUpSentCount: step, lastFollowUpSentAt: now,
      lastMessage: rendered.message, lastMessageAt: now, lastMessageTimestamp: now,
      lastOutgoingMessage: rendered.message, lastOutgoingMessageAt: now,
      updatedAt: now, agentId: agentRef.id }, { merge: true });
    batch.set(leadSnap.ref, { [keys.statusKey]: "sent", [keys.sentKey]: now,
      followUpSentCount: step, lastFollowUpSentAt: now,
      lastOutgoingMessageAt: now, updatedAt: now }, { merge: true });
    batch.set(agentRef, { lastRunAt: now, lastFollowUpAt: now,
      followUpMessagesSent: FieldValue.increment(1), updatedAt: now }, { merge: true });
    await batch.commit();
    // The message and sent marker have already been committed. A reservation
    // bookkeeping error must not overwrite a confirmed send as "unknown".
    await markReservationSent({ organisationId, workspaceId,
      linkedinAccountId: accountId, reservationId: reservation.reservationId,
      chatId: providerChatId, providerMessageId: delivered.messageId }).catch(error => {
        logger.warn("Agent follow-up was sent but reservation log update failed", {
          organisationId, workspaceId, leadId: leadSnap.id, error: String(error?.message || error),
        });
      });
    logger.info("Follow-up Agent sent configured no-reply message", {
      organisationId, workspaceId, leadId: leadSnap.id, agentId: agentRef.id, step,
      delayDays: delayMs / (24*60*60*1000) });
    return { sent: true, leadId: leadSnap.id, step };
  } catch (error) {
    // A provider timeout or Firestore commit failure after POST is ambiguous:
    // never retry automatically. A confirmed 4xx rejection is also blocked.
    if (claimed) {
      await chatDoc.ref.set({ [keys.statusKey]: providerAttempted ? "unknown" : "blocked",
        [keys.errorKey]: String(error?.message || error).slice(0, 600),
        updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
      await leadSnap.ref.set({ [keys.statusKey]: providerAttempted ? "unknown" : "blocked",
        updatedAt: FieldValue.serverTimestamp() }, { merge: true }).catch(() => {});
    }
    throw error;
  } finally {
    // Never roll back quota after a POST: delivery might have succeeded.
    if (!providerAttempted) await releaseQuota({ organisationId, workspaceId,
      linkedinAccountId: accountId, reservationId: reservation.reservationId }).catch(() => {});
  }
}

async function processWorkspaceAgentNoReplyFollowUps({ organisationId, workspaceId,
  maxSends = AGENT_NO_REPLY_MAX_SENDS_PER_RUN }) {
  const wsRef = workspaceRef(organisationId, workspaceId);
  if (await workspaceIsApprovalOnly(wsRef)) {
    return { sentCount: 0, reason: "libby_handles_messages_manually" };
  }
  const agents = await wsRef.collection("Agents").where("type", "==", "followups").limit(40).get();
  // Count all active LinkedIn follow-up agents, including those with incomplete
  // no-reply templates: never pick an arbitrary agent when configuration clashes.
  const running = agents.docs.filter(d => {
    const a = d.data() || {};
    const status = clean(a.status).toLowerCase();
    return Array.isArray(a.sources) && a.sources.includes("linkedin") &&
      a.active !== false && (a.active === true || ["active", "running", "live"].includes(status)) &&
      !["paused", "stopped", "disabled", "archived"].includes(status);
  });
  if (running.length > 1) return { sentCount: 0, reason: "multiple_active_agents" };
  if (running.length === 0) {
    // No Follow-ups agent: every running campaign with its own messages runs
    // the follow-ups of the conversations it started.
    const all = await wsRef.collection("Agents").limit(100).get();
    const campaigns = all.docs.filter((d) => clean(d.data()?.type).toLowerCase() !== "followups" &&
      isRunningLinkedInFollowUpAgent(d.data() || {}) && agentNoReplyDelayMs(d.data() || {}));
    if (!campaigns.length) return { sentCount: 0, reason: "no_active_follow_up_agent" };
    const workspaceWindow = await loadSendingWindow(wsRef);
    let sentCount = 0; const reasons = {}; const agentIds = [];
    for (const doc of campaigns) {
      if (sentCount >= maxSends) break;
      const own = agentSendingWindowOrNull(doc.data() || {});
      if (!isInsideSendingWindow(own.defined ? own.window : workspaceWindow)) {
        reasons.outside_sending_window = (reasons.outside_sending_window || 0) + 1;
        continue;
      }
      const result = await scanAgentNoReplyChats({ wsRef, agentRef: doc.ref, agent: doc.data() || {},
        organisationId, workspaceId, maxSends: maxSends - sentCount, strictAgent: true });
      if (result.reason) { reasons[result.reason] = (reasons[result.reason] || 0) + 1; continue; }
      sentCount += result.sentCount || 0;
      agentIds.push(doc.id);
      for (const [k, v] of Object.entries(result.reasons || {})) reasons[k] = (reasons[k] || 0) + v;
    }
    return { sentCount, reasons, campaignMode: true, agentIds };
  }
  const agentRef = running[0].ref;
  const agent = running[0].data();
  if (!isRunningLinkedInFollowUpAgent(agent))
    return { sentCount: 0, reason: "follow_up_templates_missing" };
  if (!agentNoReplyDelayMs(agent)) return { sentCount: 0, reason: "invalid_follow_up_delay" };
  // Customer's sending hours: follow-ups that are due wait until the window opens.
  if (!isInsideSendingWindow(await loadSendingWindow(wsRef)))
    return { sentCount: 0, reason: "outside_sending_window" };
  return scanAgentNoReplyChats({ wsRef, agentRef, agent, organisationId, workspaceId, maxSends });
}

// One agent's scan over the workspace's LinkedIn conversations.
async function scanAgentNoReplyChats({ wsRef, agentRef, agent, organisationId, workspaceId, maxSends,
  strictAgent = false }) {
  const automation = await getFollowUpAutomationState({ organisationId, workspaceId });
  // The customer explicitly activates this Agent with Start. The per-channel
  // followUps capability flag is for legacy campaign sequences, not this Agent.
  // Still respect the global LinkedIn automation off switch.
  if (!automation.connected || !automation.automationEnabled)
    return { sentCount: 0, reason: automation.connected
      ? "linkedin_global_automation_disabled" : "linkedin_not_connected" };
  const linkedInAccount = await fetchLinkedInAccount(automation.accountId);
  const selfProviderIds = getSelfProviderIds(linkedInAccount);
  const chats = await wsRef.collection("linkedinChats").where("platform", "==", "linkedin")
    .limit(AGENT_NO_REPLY_SCAN_LIMIT).get();
  let sentCount = 0; const reasons = {};
  for (const doc of chats.docs) {
    if (sentCount >= maxSends) break;
    try {
      const result = await processAgentNoReplyChat({ wsRef, chatDoc: doc, agentRef, agent,
        accountId: automation.accountId, selfProviderIds, organisationId, workspaceId, strictAgent });
      if (result.sent) sentCount += 1;
      else reasons[result.reason || "skipped"] = (reasons[result.reason || "skipped"] || 0) + 1;
    } catch (error) {
      reasons.failed = (reasons.failed || 0) + 1;
      logger.error("Agent no-reply follow-up failed", { organisationId, workspaceId,
        chatId: doc.id, error: String(error?.message || error) });
    }
  }
  // A campaign keeps its own run status (lastRunAtMs etc.): don't overwrite it.
  if (!strictAgent) await agentRef.set({ lastRunAt: FieldValue.serverTimestamp(),
    lastCheckedConversations: chats.size, updatedAt: FieldValue.serverTimestamp() },
    { merge: true }).catch(error => logger.warn("Could not save agent scan activity", {
      organisationId, workspaceId, agentId: agentRef.id, error: String(error?.message || error),
    }));
  return { sentCount, checkedCount: chats.size, reasons, agentId: agentRef.id };
}

const runLinkedInAgentNoReplyFollowUps = onSchedule({
  region: REGION, schedule: AGENT_NO_REPLY_SCHEDULE, timeZone: "UTC",
  timeoutSeconds: 540, memory: "512MiB", maxInstances: 1,
  secrets: [UNIPILE_API_KEY],
}, async () => {
  const contexts = await loadAllLinkedInWorkspaces();
  let globalSent = 0;
  for (const context of contexts) {
    if (globalSent >= AGENT_NO_REPLY_MAX_SENDS_PER_RUN) break;
    if (await workspaceLinkedInAccountPaused(context)) continue;
    try {
      const result = await processWorkspaceAgentNoReplyFollowUps({ ...context,
        maxSends: AGENT_NO_REPLY_MAX_SENDS_PER_RUN - globalSent });
      globalSent += result.sentCount || 0;
      if (result.sentCount || (result.reason && result.reason !== "no_active_follow_up_agent"))
        logger.info("Agent no-reply follow-up check", { ...context, ...result });
    } catch (error) {
      logger.error("Agent no-reply follow-up workspace failed", { ...context,
        error: String(error?.message || error) });
    }
  }
  logger.info("Agent no-reply follow-ups finished", { sentCount: globalSent });
});

module.exports = {
  setLinkedInCampaignFollowUps,
  runLinkedInFollowUpsNow,
  runLinkedInFollowUps,
  runLinkedInAgentNoReplyFollowUps,
  // Not a Firebase function: the follow-up gate, for tests.
  qualificationInternals: { isIneligibleLeadForNoReply, isRunningLinkedInFollowUpAgent,
    processWorkspaceAgentNoReplyFollowUps },
};