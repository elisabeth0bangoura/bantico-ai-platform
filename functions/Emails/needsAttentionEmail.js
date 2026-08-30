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
 * "Needs attention"
 *
 * Cohort ID shown in Mixpanel:
 * 6157698
 *
 * Rule:
 * - did Meaningful Product Activity >= 1 in last 7 days
 * - did NOT do Value Activity in last 7 days
 */
const MIXPANEL_NEEDS_ATTENTION_COHORT_ID =
  "6157698";


const NEEDS_ATTENTION_LOCK_MS =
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
            MIXPANEL_NEEDS_ATTENTION_COHORT_ID,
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
      `Mixpanel Needs attention cohort query failed (${response.status}): ${text.slice(0, 500)}`,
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

async function getNeedsAttentionMixpanelProfiles() {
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

async function claimNeedsAttentionEmail({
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
       * Send this email once per person.
       *
       * This prevents the hourly scheduler
       * from repeatedly emailing a customer
       * while they remain in the cohort.
       */
      if (
        emails.needsAttentionTriggeredAt
      ) {
        return {
          shouldSend: false,
          reason:
            "already_triggered",
        };
      }

      const sendingAtMs =
        timestampToMillis(
          emails.needsAttentionSendingAt,
        );

      if (
        sendingAtMs &&
        nowMs - sendingAtMs <
          NEEDS_ATTENTION_LOCK_MS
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
          "emails.needsAttentionSendingAt":
            Timestamp.fromMillis(
              nowMs,
            ),

          "emails.needsAttentionLastError":
            FieldValue.delete(),

          "emails.needsAttentionLastErrorAt":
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

const NEEDS_ATTENTION_EMAIL_HTML = String.raw`<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <title>A few small changes could help you get more value from Bantico.</title>
    <style>
      @media (prefers-color-scheme: dark){li::marker{color:#c4c4c4}}
    </style>
  </head>
  <body dir="ltr" lang="en" style="margin:0;padding-top:0;padding-bottom:0;padding-right:0;padding-left:0">
    <div
      style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0"
      data-skip-in-text="true"
    >
      A few small changes could help you get more value from Bantico.
    </div>
    <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation" align="center">
      <tbody>
        <tr>
          <td dir="ltr" lang="en" style="margin:0px;padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
            <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"
              style="max-width:600px;align:left;width:100%;color:#2b2b2d;border-radius:0px">
              <tbody>
                <tr style="width:100%">
                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
                    <table width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"
                      style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;width:100%;border-collapse:collapse;background-color:#ffffff">
                      <tbody>
                        <tr style="margin:0;padding:0">
                          <td align="center" data-id="__react-email-column" style="margin:0;padding:0">
                            <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation"
                              style="max-width:600px;align:left;width:100%;color:#2b2b2d;border-radius:0px;border-collapse:collapse">
                              <tbody>
                                <tr style="width:100%">
                                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px;padding:0">
                                    <p style="margin:0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Hey {{FIRST_NAME}},
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      I wanted to check in because I want to make sure
                                      <span style="color:#4966CE">Bantico</span> is actually helping you find the right
                                      opportunities and move conversations forward.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Usually, when someone isn&#x27;t getting as much value as they should, one of a
                                      few things needs adjusting:
                                    </p>
                                    <div style="margin:0;padding:0;margin-top:21px;font-size:14px;line-height:21px;color:#2b2b2d">
                                      <div style="margin:0;padding:0">
                                        <p style="margin:0;padding:0">- Your tracked searches are too broad or too narrow</p>
                                      </div>
                                      <div style="margin:0;padding:0">
                                        <p style="margin:0;padding:0">
                                          - The opportunities <span style="color:#4966CE">Bantico</span> is finding
                                          don&#x27;t match the customers you actually want
                                        </p>
                                      </div>
                                      <div style="margin:0;padding:0">
                                        <p style="margin:0;padding:0">
                                          - You&#x27;re finding good conversations, but they aren&#x27;t turning into
                                          relationships or follow-ups
                                        </p>
                                      </div>
                                    </div>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      If any of that sounds familiar, reply to this email and tell me what you&#x27;re
                                      trying to achieve. I&#x27;ll take a look at your setup and help you get more value
                                      from <span style="color:#4966CE">Bantico</span>.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Elisabeth
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      PS: You can just reply with what you sell and who your ideal customer is.
                                      That&#x27;s enough for me to help.
                                    </p>
                                    <p style="margin:42px 0 0;padding:24px 0 10px;font-family:Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, &#x27;Segoe UI&#x27;, sans-serif;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left">
                                      You are receiving this email because you have an active
                                      <span style="color:#4966CE">Bantico</span> account. <br />
                                      <span style="color:#4966CE">Bantico LTD</span>, 20 Wenlock Road, London N1 7GU, England
                                      <br /><a href="{{UNSUBSCRIBE_URL}}" rel="noopener noreferrer nofollow"
                                      style="color:#9CA3AF;text-decoration-line:none;text-decoration:none;font-size:12px;line-height:18px;font-weight:600"
                                      target="_blank">Unsubscribe</a>
                                    </p>
                                  </td>
                                </tr>
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </td>
                </tr>
              </tbody>
            </table>
          </td>
        </tr>
      </tbody>
    </table>
  </body>
</html>`;

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderNeedsAttentionEmailHtml({
  firstName,
}) {
  const safeFirstName =
    escapeHtml(firstName || "there");

  const unsubscribeUrl =
    String(
      process.env.RESEND_UNSUBSCRIBE_URL || "",
    ).trim();

  let rendered =
    NEEDS_ATTENTION_EMAIL_HTML
      .replace(
        /{{{FIRST_NAME}}}/g,
        safeFirstName,
      )
      .replace(
        /{{FIRST_NAME}}/g,
        safeFirstName,
      )
      .replace(
        /{{{RESEND_UNSUBSCRIBE_URL}}}/g,
        escapeHtml(unsubscribeUrl),
      )
      .replace(
        /{{RESEND_UNSUBSCRIBE_URL}}/g,
        escapeHtml(unsubscribeUrl),
      )
      .replace(
        /{{{UNSUBSCRIBE_URL}}}/g,
        escapeHtml(unsubscribeUrl),
      )
      .replace(
        /{{UNSUBSCRIBE_URL}}/g,
        escapeHtml(unsubscribeUrl),
      );

  if (!unsubscribeUrl) {
    rendered = rendered.replace(
      /<br \/><a href=""[^>]*>Unsubscribe<\/a>/g,
      "",
    );
  }

  return rendered;
}

function buildNeedsAttentionEmailText({
  firstName,
}) {
  return `Hey ${firstName || "there"},

I wanted to check in because I want to make sure Bantico is actually helping you find the right opportunities and move conversations forward.

Usually, when someone isn't getting as much value as they should, one of a few things needs adjusting:

- Your tracked searches are too broad or too narrow
- The opportunities Bantico is finding don't match the customers you actually want
- You're finding good conversations, but they aren't turning into relationships or follow-ups

If any of that sounds familiar, reply to this email and tell me what you're trying to achieve. I'll take a look at your setup and help you get more value from Bantico.

Elisabeth

PS: You can just reply with what you sell and who your ideal customer is. That's enough for me to help.`;
}

async function triggerResendNeedsAttentionAutomation({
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
  } = await resend.emails.send({
    from:
      String(
        process.env.RESEND_FROM_EMAIL ||
          "Bantico <hello@bantico.com>",
      ).trim(),

    to:
      email,

    subject:
      "Can I help you get more out of Bantico?",

    html:
      renderNeedsAttentionEmailHtml({
        firstName,
      }),

    text:
      buildNeedsAttentionEmailText({
        firstName,
      }),

    reply_to:
      "hello@bantico.com",
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend Needs attention email delivery failed",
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
      "Skipping Mixpanel Needs attention profile with missing Bantico identity",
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
    await claimNeedsAttentionEmail({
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
      await triggerResendNeedsAttentionAutomation({
        organisationId,
        workspaceId,
        personId,

        email:
          claim.email,

        firstName:
          claim.firstName,
      });

    await claim.personRef.update({
      "emails.needsAttentionTriggeredAt":
        FieldValue.serverTimestamp(),

      "emails.needsAttentionSendingAt":
        FieldValue.delete(),

      "emails.needsAttentionResendEventId":
        clean(
          resendEvent?.id,
        ) || null,

      "emails.needsAttentionLastError":
        FieldValue.delete(),

      "emails.needsAttentionLastErrorAt":
        FieldValue.delete(),
    });

    logger.info(
      "Needs attention email sent",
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
      "emails.needsAttentionSendingAt":
        FieldValue.delete(),

      "emails.needsAttentionLastError":
        message.slice(
          0,
          500,
        ),

      "emails.needsAttentionLastErrorAt":
        FieldValue.serverTimestamp(),
    });

    logger.error(
      "Needs attention email failed",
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
 * Mixpanel decides WHO belongs to the
 * "Needs attention" cohort.
 *
 * Firebase:
 * - queries that saved cohort
 * - resolves the Bantico person
 * - prevents duplicate emails
 * - sends the email directly through Resend
 *
 */
const checkNeedsAttentionEmails =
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
        await getNeedsAttentionMixpanelProfiles();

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
        "Needs attention email run complete",
        {
          cohortId:
            MIXPANEL_NEEDS_ATTENTION_COHORT_ID,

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
  checkNeedsAttentionEmails,
  getNeedsAttentionMixpanelProfiles,
};
