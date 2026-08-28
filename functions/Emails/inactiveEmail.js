"use strict";

const { logger } = require("firebase-functions");
const { defineSecret } = require("firebase-functions/params");
const { onSchedule } = require("firebase-functions/v2/scheduler");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");

const { Resend } = require("resend");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const RESEND_API_KEY =
  defineSecret("RESEND_API_KEY");

const MIXPANEL_SERVICE_ACCOUNT_USERNAME =
  defineSecret(
    "MIXPANEL_SERVICE_ACCOUNT_USERNAME",
  );

const MIXPANEL_SERVICE_ACCOUNT_SECRET =
  defineSecret(
    "MIXPANEL_SERVICE_ACCOUNT_SECRET",
  );

const MIXPANEL_QUERY_BASE_URL =
  "https://eu.mixpanel.com";

/*
 * Mixpanel saved cohort:
 * "Inactive customers"
 *
 * Cohort ID:
 * 6157686
 *
 * Rule:
 * - Subscription Started >= 1 since Jun 1, 2026
 * - Meaningful Product Activity = 0 in the last 7 days
 */
const MIXPANEL_INACTIVE_COHORT_ID =
  "6157686";

const RESEND_EVENT_NAME =
  "bantico.inactive";

const INACTIVE_LOCK_MS =
  30 * 60 * 1000;

function clean(value) {
  if (typeof value === "string") {
    return value.trim();
  }

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return String(value);
  }

  return "";
}

function requiredEnv(name) {
  const value =
    clean(process.env[name]);

  if (!value) {
    throw new Error(
      `${name} is missing`,
    );
  }

  return value;
}

function timestampToMillis(value) {
  if (!value) {
    return 0;
  }

  if (
    typeof value.toMillis ===
    "function"
  ) {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (
    typeof value === "number" &&
    Number.isFinite(value)
  ) {
    return value;
  }

  if (typeof value === "string") {
    const parsed =
      Date.parse(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function mixpanelAuthorizationHeader() {
  const username =
    MIXPANEL_SERVICE_ACCOUNT_USERNAME.value();

  const secret =
    MIXPANEL_SERVICE_ACCOUNT_SECRET.value();

  return `Basic ${Buffer.from(
    `${username}:${secret}`,
  ).toString("base64")}`;
}

async function queryMixpanelCohortPage({
  projectId,
  sessionId = "",
  page = 0,
}) {
  const params =
    new URLSearchParams({
      project_id: projectId,
    });

  const body =
    new URLSearchParams({
      filter_by_cohort:
        JSON.stringify({
          id: Number(
            MIXPANEL_INACTIVE_COHORT_ID,
          ),
        }),

      output_properties:
        JSON.stringify([
          "organisationId",
          "workspaceId",
          "$email",
          "$first_name",
        ]),

      include_all_users:
        "false",
    });

  if (sessionId) {
    body.set(
      "session_id",
      sessionId,
    );

    body.set(
      "page",
      String(page),
    );
  }

  const response =
    await fetch(
      `${MIXPANEL_QUERY_BASE_URL}/api/query/engage?${params.toString()}`,
      {
        method: "POST",

        headers: {
          Authorization:
            mixpanelAuthorizationHeader(),

          "Content-Type":
            "application/x-www-form-urlencoded",

          Accept:
            "application/json",
        },

        body,
      },
    );

  const text =
    await response.text();

  if (!response.ok) {
    throw new Error(
      `Mixpanel Inactive customers cohort query failed (${response.status}): ${text.slice(0, 500)}`,
    );
  }

  let payload;

  try {
    payload =
      JSON.parse(text);
  } catch {
    throw new Error(
      "Mixpanel returned invalid JSON",
    );
  }

  return payload;
}

async function getInactiveMixpanelProfiles() {
  const projectId =
    requiredEnv(
      "MIXPANEL_PROJECT_ID",
    );

  const profiles = [];

  let page = 0;
  let sessionId = "";

  while (true) {
    const payload =
      await queryMixpanelCohortPage({
        projectId,
        sessionId,
        page,
      });

    const results =
      Array.isArray(
        payload?.results,
      )
        ? payload.results
        : [];

    profiles.push(...results);

    const pageSize =
      typeof payload?.page_size ===
      "number"
        ? payload.page_size
        : 1000;

    if (
      results.length <
      pageSize
    ) {
      break;
    }

    sessionId =
      clean(
        payload?.session_id,
      );

    if (!sessionId) {
      break;
    }

    page =
      typeof payload?.page ===
      "number"
        ? payload.page + 1
        : page + 1;
  }

  return profiles;
}

async function claimInactiveEmail({
  organisationId,
  workspaceId,
  personId,
}) {
  const personRef =
    db.doc(
      `Organisation/${organisationId}/WorkSpace/${workspaceId}/People/${personId}`,
    );

  const nowMs =
    Date.now();

  return db.runTransaction(
    async (transaction) => {
      const snap =
        await transaction.get(
          personRef,
        );

      if (!snap.exists) {
        return {
          shouldSend: false,
          reason:
            "person_not_found",
        };
      }

      const person =
        snap.data() || {};

      const emails =
        person.emails &&
        typeof person.emails ===
          "object"
          ? person.emails
          : {};

      /*
       * Send the inactive email once per person.
       * This prevents the hourly scheduler from
       * repeatedly emailing someone while they
       * remain inside the inactive cohort.
       */
      if (
        emails.inactiveTriggeredAt
      ) {
        return {
          shouldSend: false,
          reason:
            "already_triggered",
        };
      }

      const sendingAtMs =
        timestampToMillis(
          emails.inactiveSendingAt,
        );

      if (
        sendingAtMs &&
        nowMs - sendingAtMs <
          INACTIVE_LOCK_MS
      ) {
        return {
          shouldSend: false,
          reason:
            "already_processing",
        };
      }

      const email =
        clean(
          person.email,
        ).toLowerCase();

      const firstName =
        clean(
          person.firstName,
        ) || "there";

      if (!email) {
        return {
          shouldSend: false,
          reason:
            "missing_email",
        };
      }

      transaction.update(
        personRef,
        {
          "emails.inactiveSendingAt":
            Timestamp.fromMillis(
              nowMs,
            ),

          "emails.inactiveLastError":
            FieldValue.delete(),

          "emails.inactiveLastErrorAt":
            FieldValue.delete(),
        },
      );

      return {
        shouldSend: true,
        personRef,
        email,
        firstName,
      };
    },
  );
}

async function triggerResendInactiveAutomation({
  organisationId,
  workspaceId,
  personId,
  email,
  firstName,
}) {
  const resend =
    new Resend(
      RESEND_API_KEY.value(),
    );

  const {
    data,
    error,
  } = await resend.events.send({
    event:
      RESEND_EVENT_NAME,

    email,

    payload: {
      firstName,
      organisationId,
      workspaceId,
      personId,
    },
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend inactive automation event failed",
    );
  }

  return data || null;
}

async function processMixpanelProfile(
  profile,
) {
  const personId =
    clean(
      profile?.$distinct_id,
    );

  const properties =
    profile?.$properties &&
    typeof profile.$properties ===
      "object"
      ? profile.$properties
      : {};

  const organisationId =
    clean(
      properties.organisationId,
    );

  const workspaceId =
    clean(
      properties.workspaceId,
    );

  if (
    !personId ||
    !organisationId ||
    !workspaceId
  ) {
    logger.warn(
      "Skipping Mixpanel inactive profile with missing Bantico identity",
      {
        personId:
          personId || null,

        organisationId:
          organisationId ||
          null,

        workspaceId:
          workspaceId ||
          null,
      },
    );

    return {
      status: "skipped",
      reason:
        "missing_identity",
    };
  }

  const claim =
    await claimInactiveEmail({
      organisationId,
      workspaceId,
      personId,
    });

  if (!claim.shouldSend) {
    return {
      status: "skipped",
      reason:
        claim.reason,
    };
  }

  try {
    const resendEvent =
      await triggerResendInactiveAutomation({
        organisationId,
        workspaceId,
        personId,

        email:
          claim.email,

        firstName:
          claim.firstName,
      });

    await claim.personRef.update({
      "emails.inactiveTriggeredAt":
        FieldValue.serverTimestamp(),

      "emails.inactiveSendingAt":
        FieldValue.delete(),

      "emails.inactiveResendEventId":
        clean(
          resendEvent?.id,
        ) || null,

      "emails.inactiveLastError":
        FieldValue.delete(),

      "emails.inactiveLastErrorAt":
        FieldValue.delete(),
    });

    logger.info(
      "Inactive automation triggered",
      {
        organisationId,
        workspaceId,
        personId,
      },
    );

    return {
      status: "triggered",
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : String(error);

    await claim.personRef.update({
      "emails.inactiveSendingAt":
        FieldValue.delete(),

      "emails.inactiveLastError":
        message.slice(
          0,
          500,
        ),

      "emails.inactiveLastErrorAt":
        FieldValue.serverTimestamp(),
    });

    logger.error(
      "Inactive email failed",
      {
        organisationId,
        workspaceId,
        personId,
        error:
          message,
      },
    );

    return {
      status: "failed",
      reason:
        message,
    };
  }
}

/*
 * Runs hourly.
 *
 * Mixpanel decides WHO belongs to
 * "Inactive customers".
 *
 * Firebase:
 * - queries that saved cohort
 * - resolves the Bantico person
 * - prevents duplicate emails
 * - fires the Resend event
 *
 * Resend:
 * bantico.inactive
 *      -> Inactive Email
 */
const checkInactiveEmails =
  onSchedule(
    {
      schedule:
        "every 60 minutes",

      region:
        "europe-west3",

      timeZone:
        "Europe/Berlin",

      maxInstances:
        1,

      secrets: [
        RESEND_API_KEY,
        MIXPANEL_SERVICE_ACCOUNT_USERNAME,
        MIXPANEL_SERVICE_ACCOUNT_SECRET,
      ],
    },

    async () => {
      const profiles =
        await getInactiveMixpanelProfiles();

      let triggered = 0;
      let skipped = 0;
      let failed = 0;

      for (
        const profile
        of profiles
      ) {
        const result =
          await processMixpanelProfile(
            profile,
          );

        if (
          result.status ===
          "triggered"
        ) {
          triggered += 1;
        } else if (
          result.status ===
          "failed"
        ) {
          failed += 1;
        } else {
          skipped += 1;
        }
      }

      logger.info(
        "Inactive email run complete",
        {
          cohortId:
            MIXPANEL_INACTIVE_COHORT_ID,

          cohortProfiles:
            profiles.length,

          triggered,
          skipped,
          failed,
        },
      );
    },
  );

module.exports = {
  checkInactiveEmails,
  getInactiveMixpanelProfiles,
};
