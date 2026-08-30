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


const AT_RISK_LOCK_MS =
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
  cohortId,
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
          id: Number.isFinite(
            Number(cohortId),
          )
            ? Number(cohortId)
            : cohortId,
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
      `Mixpanel cohort query failed (${response.status}): ${text.slice(0, 500)}`,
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

async function getAtRiskMixpanelProfiles() {
  const projectId =
    requiredEnv(
      "MIXPANEL_PROJECT_ID",
    );

  const cohortId =
    requiredEnv(
      "MIXPANEL_AT_RISK_COHORT_ID",
    );

  const profiles = [];

  let page = 0;
  let sessionId = "";

  while (true) {
    const payload =
      await queryMixpanelCohortPage({
        projectId,
        cohortId,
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

async function claimAtRiskEmail({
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

      if (
        emails.atRiskTriggeredAt
      ) {
        return {
          shouldSend: false,
          reason:
            "already_triggered",
        };
      }

      const sendingAtMs =
        timestampToMillis(
          emails.atRiskSendingAt,
        );

      if (
        sendingAtMs &&
        nowMs - sendingAtMs <
          AT_RISK_LOCK_MS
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
          "emails.atRiskSendingAt":
            Timestamp.fromMillis(
              nowMs,
            ),

          "emails.atRiskLastError":
            FieldValue.delete(),

          "emails.atRiskLastErrorAt":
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

const AT_RISK_EMAIL_HTML = String.raw`<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <title>5 ways to find better opportunities and turn them into pipeline.</title>
    <style>
      @media (prefers-color-scheme: dark){li::marker{color:#c4c4c4}}
    </style>
  </head>
  <body dir="ltr" lang="en" style="margin:0;padding-top:0;padding-bottom:0;padding-right:0;padding-left:0">
    <!--$--><!--html--><!--head-->
    <div
      style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0"
      data-skip-in-text="true"
    >
      5 ways to find better opportunities and turn them into pipeline.
      <div>
         ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿
      </div>
    </div>
    <!--body-->
    <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation" align="center">
      <tbody>
        <tr>
          <td
            dir="ltr"
            lang="en"
            style="margin:0px;padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px"
          >
            <table
              align="left"
              width="100%"
              border="0"
              cellpadding="0"
              cellspacing="0"
              role="presentation"
              style="max-width:600px;align:left;width:100%;color:#2b2b2d;border-radius:0px"
            >
              <tbody>
                <tr style="width:100%">
                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
                    <table
                      width="100%"
                      border="0"
                      cellpadding="0"
                      cellspacing="0"
                      role="presentation"
                      style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;width:100%;border-collapse:collapse;background-color:#ffffff"
                    >
                      <tbody>
                        <tr style="margin:0;padding:0">
                          <td align="center" data-id="__react-email-column" style="margin:0;padding:0">
                            <table
                              align="left"
                              width="100%"
                              border="0"
                              cellpadding="0"
                              cellspacing="0"
                              role="presentation"
                              style="max-width:600px;align:left;width:100%;color:#2b2b2d;border-radius:0px;border-collapse:collapse"
                            >
                              <tbody>
                                <tr style="width:100%">
                                  <td
                                    style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px;padding:0"
                                  >
                                    <p style="margin:0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Hey {{FIRST_NAME}},
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      There are people on Reddit right now talking about problems your product can
                                      solve.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      The hard part is finding the right conversations, knowing which ones are worth
                                      your time, and actually turning those conversations into pipeline.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Here are 5 things you can try in <span style="color:#4966CE">Bantico</span> this
                                      week:
                                    </p>
                                    <p
                                      style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d"
                                    >
                                      1. &quot;Find people actively looking for a solution like mine.&quot;
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Create a tracked search around the problem your customers are trying to solve.
                                      <span style="color:#4966CE">Bantico</span> monitors Reddit and surfaces
                                      conversations where people are already talking about that problem, asking for
                                      recommendations, or looking for a solution.
                                    </p>
                                    <p
                                      style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d"
                                    >
                                      2. &quot;Which opportunities should I focus on first?&quot;
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      You don&#x27;t need to respond to every conversation. Open your Opportunity feed
                                      and start with the opportunities that are most relevant to your business and show
                                      the strongest intent.
                                    </p>
                                    <p
                                      style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d"
                                    >
                                      3. &quot;What should I say to this person?&quot;
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Open an opportunity and let <span style="color:#4966CE">Bantico</span> use the
                                      context of the actual Reddit conversation to generate a relevant reply or DM. That
                                      gives you a much better starting point than generic cold outreach.
                                    </p>
                                    <p
                                      style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d"
                                    >
                                      4. &quot;Which conversations should I turn into relationships?&quot;
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      When someone looks like a real potential customer, save them as a relationship.
                                      <span style="color:#4966CE">Bantico</span> keeps their conversations, context,
                                      previous interactions, and next steps together so you don&#x27;t lose them after
                                      the first interaction.
                                    </p>
                                    <p
                                      style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d"
                                    >
                                      5. &quot;Who do I need to follow up with?&quot;
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Good opportunities don&#x27;t always convert after one message. Use your
                                      relationships and follow-ups to keep track of who needs a response and what should
                                      happen next.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Try one this week. Let me know what you find.
                                    </p>
                                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                                      Elisabeth
                                    </p>
                                    <p
                                      style="margin:42px 0 0;padding:24px 0 10px;font-family:Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, &#x27;Segoe UI&#x27;, sans-serif;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left"
                                    >
                                      You are receiving this email because you have an active
                                      <span style="color:#4966CE">Bantico</span> account. <br /><span
                                        style="color:#4966CE"
                                      >
                                        Bantico LTD </span
                                      >, 20 Wenlock Road, London N1 7GU, England <br /><a
                                        href="{{UNSUBSCRIBE_URL}}"
                                        rel="noopener noreferrer nofollow"
                                        style="color:#9CA3AF;text-decoration-line:none;text-decoration:none;font-size:12px;line-height:18px;font-weight:600"
                                        target="_blank"
                                      >
                                        Unsubscribe</a
                                      >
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
    <!--/$-->
  </body>
</html>`;

function renderAtRiskEmailHtml({
  firstName,
}) {
  const safeFirstName = String(
    firstName || "there",
  )
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");

  const unsubscribeUrl = String(
    process.env.RESEND_UNSUBSCRIBE_URL || "",
  ).trim();

  return AT_RISK_EMAIL_HTML
    .replace(
      /{{FIRST_NAME}}/g,
      safeFirstName,
    )
    .replace(
      /{{{FIRST_NAME}}}/g,
      safeFirstName,
    )
    .replace(
      /{{UNSUBSCRIBE_URL}}/g,
      unsubscribeUrl,
    )
    .replace(
      /{{{UNSUBSCRIBE_URL}}}/g,
      unsubscribeUrl,
    );
}

function buildAtRiskEmailText({
  firstName,
}) {
  return `Hey ${firstName || "there"},

There are people on Reddit right now talking about problems your product can solve.

The hard part is finding the right conversations, knowing which ones are worth your time, and actually turning those conversations into pipeline.

Here are 5 things you can try in Bantico this week:

1. "Find people actively looking for a solution like mine."

Create a tracked search around the problem your customers are trying to solve. Bantico monitors Reddit and surfaces conversations where people are already talking about that problem, asking for recommendations, or looking for a solution.

2. "Which opportunities should I focus on first?"

You don't need to respond to every conversation. Open your Opportunity feed and start with the opportunities that are most relevant to your business and show the strongest intent.

3. "What should I say to this person?"

Open an opportunity and let Bantico use the context of the actual Reddit conversation to generate a relevant reply or DM. That gives you a much better starting point than generic cold outreach.

4. "Which conversations should I turn into relationships?"

When someone looks like a real potential customer, save them as a relationship. Bantico keeps their conversations, context, previous interactions, and next steps together so you don't lose them after the first interaction.

5. "Who do I need to follow up with?"

Good opportunities don't always convert after one message. Use your relationships and follow-ups to keep track of who needs a response and what should happen next.

Try one this week. Let me know what you find.

Elisabeth`;
}

async function triggerResendAtRiskAutomation({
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
      "5 ways to get more out of Bantico",

    html:
      renderAtRiskEmailHtml({
        firstName,
      }),

    text:
      buildAtRiskEmailText({
        firstName,
      }),

    reply_to:
      "hello@bantico.com",
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend At Risk email delivery failed",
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
      "Skipping Mixpanel At risk profile with missing Bantico identity",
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
    await claimAtRiskEmail({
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
      await triggerResendAtRiskAutomation({
        organisationId,
        workspaceId,
        personId,

        email:
          claim.email,

        firstName:
          claim.firstName,
      });

    await claim.personRef.update({
      "emails.atRiskTriggeredAt":
        FieldValue.serverTimestamp(),

      "emails.atRiskSendingAt":
        FieldValue.delete(),

      "emails.atRiskResendEventId":
        clean(
          resendEvent?.id,
        ) || null,

      "emails.atRiskLastError":
        FieldValue.delete(),

      "emails.atRiskLastErrorAt":
        FieldValue.delete(),
    });

    logger.info(
      "At Risk email sent",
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
      "emails.atRiskSendingAt":
        FieldValue.delete(),

      "emails.atRiskLastError":
        message.slice(
          0,
          500,
        ),

      "emails.atRiskLastErrorAt":
        FieldValue.serverTimestamp(),
    });

    logger.error(
      "At Risk email failed",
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

const checkAtRiskEmails =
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
        await getAtRiskMixpanelProfiles();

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
        "At Risk email run complete",
        {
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
  checkAtRiskEmails,
  getAtRiskMixpanelProfiles,
};
