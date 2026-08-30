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

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const MIXPANEL_SERVICE_ACCOUNT_USERNAME = defineSecret(
  "MIXPANEL_SERVICE_ACCOUNT_USERNAME",
);
const MIXPANEL_SERVICE_ACCOUNT_SECRET = defineSecret(
  "MIXPANEL_SERVICE_ACCOUNT_SECRET",
);

const MIXPANEL_QUERY_BASE_URL = "https://eu.mixpanel.com";
const ACTIVATION_LOCK_MS = 30 * 60 * 1000;
const ACTIVATION_DELAY_MS = 24 * 60 * 60 * 1000;

const ACTIVATION_EMAIL_HTML_TEMPLATE = String.raw`<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <title>A few minutes now can help you start getting value from Bantico.</title>
    <style>
      @media (prefers-color-scheme: dark){li::marker{color:#c4c4c4}}
    </style>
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
      A few minutes now can help you start getting value from Bantico.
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
              style="max-width:600px;align:left;width:100%;border-radius:0px"
            >
              <tbody>
                <tr style="width:100%">
                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
                    <div
                      style="margin:0;padding:0;display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0"
                    >
                      <p style="margin:0;padding:0">A few minutes now can help you start getting value from Bantico.</p>
                      <div style="margin:0;padding:0">
                        <p style="margin:0;padding:0">
                           ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿ ‌​‍‎‏﻿
                        </p>
                      </div>
                    </div>
                    <table
                      align="center"
                      width="100%"
                      border="0"
                      cellpadding="0"
                      cellspacing="0"
                      role="presentation"
                      style="margin-top:0;margin-right:auto;margin-bottom:0;margin-left:auto;padding-top:0;padding-right:0;padding-bottom:0;padding-left:0"
                    >
                      <tbody>
                        <tr style="margin:0;padding:0">
                          <td
                            data-id="__react-email-column"
                            style="margin:0px;padding:0;padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px"
                          >
                            <table
                              align="left"
                              width="100%"
                              border="0"
                              cellpadding="0"
                              cellspacing="0"
                              role="presentation"
                              style="max-width:600px;align:left;width:100%;border-radius:0px;color:#2b2b2d"
                            >
                              <tbody>
                                <tr style="width:100%">
                                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
                                    <div
                                      style="margin:0;padding:0;display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;color:#ffffff"
                                    >
                                      <p style="margin:0;padding:0">Let&#x27;s get you set up on Bantico.</p>
                                    </div>
                                    <table
                                      width="100%"
                                      border="0"
                                      cellpadding="0"
                                      cellspacing="0"
                                      role="presentation"
                                      style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;width:100%;border-collapse:collapse"
                                    >
                                      <tbody>
                                        <tr style="margin:0;padding:0">
                                          <td
                                            align="center"
                                            data-id="__react-email-column"
                                            style="margin:0;padding:44px 28px 36px"
                                          >
                                            <table
                                              align="left"
                                              width="100%"
                                              border="0"
                                              cellpadding="0"
                                              cellspacing="0"
                                              role="presentation"
                                              style="margin-top:0;margin-right:0;margin-bottom:0;margin-left:0;padding-top:0;padding-right:0;padding-bottom:0;padding-left:0;max-width:600px;align:left;width:100%;color:#2b2b2d;border-radius:0px;border-collapse:collapse"
                                            >
                                              <tbody>
                                                <tr style="margin:0;padding:0;width:100%">
                                                  <td
                                                    data-id="__react-email-column"
                                                    style="margin:0;padding:0;padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px"
                                                  >
                                                    <p style="margin:0;padding:0">
                                                      Hi
                                                      <!-- -->{{{FIRST_NAME}}}<!-- -->,
                                                    </p>
                                                    <p style="margin:21px 0 0;padding:0">
                                                      I&#x27;m Elisabeth, the founder of
                                                      <span style="color:#4966CE">Bantico</span>. I wanted to make sure
                                                      you get set up properly and can start getting value from the
                                                      product.
                                                    </p>
                                                    <p style="margin:21px 0 0;padding:0">
                                                      The fastest way to get started is to connect Reddit and create
                                                      your first tracked search. That tells
                                                      <span style="color:#4966CE">Bantico</span> what kinds of
                                                      conversations and opportunities matter to you.
                                                    </p>
                                                    <p style="margin:21px 0 0;padding:0">
                                                      In just a few minutes, you&#x27;ll have:
                                                    </p>
                                                    <div style="margin:0;padding:0;margin-top:21px">
                                                      <div style="margin:0;padding:0">
                                                        <p style="margin:0;padding:0">
                                                          - Reddit connected to your workspace
                                                        </p>
                                                      </div>
                                                      <div style="margin:0;padding:0">
                                                        <p style="margin:0;padding:0">
                                                          - A tracked search built around the problems your customers
                                                          are talking about
                                                        </p>
                                                      </div>
                                                      <div style="margin:0;padding:0">
                                                        <p style="margin:0;padding:0">
                                                          - An opportunity feed that starts surfacing relevant
                                                          conversations
                                                        </p>
                                                      </div>
                                                      <div style="margin:0;padding:0">
                                                        <p style="margin:0;padding:0">
                                                          - A simple way to save promising people as relationships and
                                                          follow up later
                                                        </p>
                                                      </div>
                                                    </div>
                                                    <p style="margin:21px 0 0;padding:0">
                                                      That&#x27;s enough to start seeing whether
                                                      <span style="color:#4966CE">Bantico</span> can help you find the
                                                      right conversations and turn them into pipeline.
                                                    </p>
                                                    <p style="margin:21px 0 0;padding:0">Elisabeth</p>
                                                    <p style="margin:21px 0 0;padding:0">
                                                      PS: If you get stuck, reply to this email and tell me what you
                                                      sell and who you&#x27;re trying to reach. I&#x27;ll help you get
                                                      the first search set up.
                                                    </p>
                                                    <p
                                                      style="margin:42px 0 0;padding:0;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,&#x27;Segoe UI&#x27;,sans-serif;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left"
                                                    >
                                                      You are receiving this email because you signed up for
                                                      <span style="color:#4966CE">Bantico</span>. <br /><span
                                                        style="color:#4966CE"
                                                        >Bantico</span
                                                      >, 20 Wenlock Road, London N1 7GU, England <br /><a
                                                        href="{{{RESEND_UNSUBSCRIBE_URL}}}"
                                                        rel="noopener noreferrer nofollow"
                                                        style="color:#9CA3AF;text-decoration-line:none;text-decoration:none;font-weight:600"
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

function clean(value) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function requiredEnv(name) {
  const value = clean(process.env[name]);

  if (!value) {
    throw new Error(`${name} is missing`);
  }

  return value;
}

function timestampToMillis(value) {
  if (!value) return 0;

  if (typeof value.toMillis === "function") {
    return value.toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number" && Number.isFinite(value)) {
    return value < 10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  const seconds = Number(
    value.seconds ?? value._seconds,
  );

  if (Number.isFinite(seconds)) {
    return seconds * 1000;
  }

  return 0;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function mixpanelAuthorizationHeader() {
  const username = MIXPANEL_SERVICE_ACCOUNT_USERNAME.value();
  const secret = MIXPANEL_SERVICE_ACCOUNT_SECRET.value();

  return `Basic ${Buffer.from(`${username}:${secret}`).toString("base64")}`;
}

async function queryMixpanelCohortPage({
  projectId,
  cohortId,
  sessionId = "",
  page = 0,
}) {
  const params = new URLSearchParams({
    project_id: projectId,
  });

  const body = new URLSearchParams({
    filter_by_cohort: JSON.stringify({
      id: Number.isFinite(Number(cohortId))
        ? Number(cohortId)
        : cohortId,
    }),
    output_properties: JSON.stringify([
      "organisationId",
      "workspaceId",
      "$email",
      "$first_name",
    ]),
    include_all_users: "false",
  });

  if (sessionId) {
    body.set("session_id", sessionId);
    body.set("page", String(page));
  }

  const response = await fetch(
    `${MIXPANEL_QUERY_BASE_URL}/api/query/engage?${params.toString()}`,
    {
      method: "POST",
      headers: {
        Authorization: mixpanelAuthorizationHeader(),
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body,
    },
  );

  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `Mixpanel cohort query failed (${response.status}): ${text.slice(0, 500)}`,
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new Error("Mixpanel returned invalid JSON");
  }
}

async function getNotActivatedMixpanelProfiles() {
  const projectId = requiredEnv("MIXPANEL_PROJECT_ID");
  const cohortId = requiredEnv("MIXPANEL_NOT_ACTIVATED_COHORT_ID");

  const profiles = [];
  let page = 0;
  let sessionId = "";

  while (true) {
    const payload = await queryMixpanelCohortPage({
      projectId,
      cohortId,
      sessionId,
      page,
    });

    const results = Array.isArray(payload?.results)
      ? payload.results
      : [];

    profiles.push(...results);

    const pageSize =
      typeof payload?.page_size === "number"
        ? payload.page_size
        : 1000;

    if (results.length < pageSize) {
      break;
    }

    sessionId = clean(payload?.session_id);

    if (!sessionId) {
      break;
    }

    page =
      typeof payload?.page === "number"
        ? payload.page + 1
        : page + 1;
  }

  return profiles;
}

function getActivationEligibleAtMs({
  person,
  workspace,
}) {
  const emails =
    person?.emails &&
    typeof person.emails === "object"
      ? person.emails
      : {};

  // Backward compatibility with the old activation flow.
  const explicitEligibleAt = timestampToMillis(
    emails.activationCheckInEligibleAt,
  );

  if (explicitEligibleAt) {
    return explicitEligibleAt;
  }

  const billing =
    workspace?.billing &&
    typeof workspace.billing === "object"
      ? workspace.billing
      : {};

  // Current flow: welcomeEmail.js writes this after the paid welcome email is sent.
  const welcomeSentAt = timestampToMillis(
    billing.welcomeEmailSentAt,
  );

  if (welcomeSentAt) {
    return welcomeSentAt + ACTIVATION_DELAY_MS;
  }

  // Fallback for a paid workspace if the welcome timestamp is unavailable.
  const stripeStartedAt = timestampToMillis(
    billing.lastStripeEventCreated,
  );

  if (stripeStartedAt) {
    return stripeStartedAt + ACTIVATION_DELAY_MS;
  }

  const workspaceCreatedAt = timestampToMillis(
    workspace?.createdAt,
  );

  return workspaceCreatedAt
    ? workspaceCreatedAt + ACTIVATION_DELAY_MS
    : 0;
}

async function claimActivationCheckIn({
  organisationId,
  workspaceId,
  personId,
}) {
  const workspaceRef = db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
  const personRef = db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}/People/${personId}`,
  );

  const nowMs = Date.now();

  return db.runTransaction(async (transaction) => {
    const [workspaceSnap, personSnap] = await Promise.all([
      transaction.get(workspaceRef),
      transaction.get(personRef),
    ]);

    if (!workspaceSnap.exists) {
      return {
        shouldSend: false,
        reason: "workspace_not_found",
      };
    }

    if (!personSnap.exists) {
      return {
        shouldSend: false,
        reason: "person_not_found",
      };
    }

    const workspace = workspaceSnap.data() || {};
    const person = personSnap.data() || {};
    const emails =
      person.emails && typeof person.emails === "object"
        ? person.emails
        : {};

    if (emails.activationCheckInTriggeredAt) {
      return {
        shouldSend: false,
        reason: "already_triggered",
      };
    }

    const billingStatus = clean(
      workspace?.billing?.status,
    ).toLowerCase();

    if (
      billingStatus &&
      !["active", "trialing"].includes(billingStatus)
    ) {
      return {
        shouldSend: false,
        reason: "billing_not_active",
      };
    }

    const eligibleAtMs = getActivationEligibleAtMs({
      person,
      workspace,
    });

    if (!eligibleAtMs) {
      return {
        shouldSend: false,
        reason: "missing_eligible_at",
      };
    }

    if (eligibleAtMs > nowMs) {
      return {
        shouldSend: false,
        reason: "not_eligible_yet",
      };
    }

    const sendingAtMs = timestampToMillis(
      emails.activationCheckInSendingAt,
    );

    if (
      sendingAtMs &&
      nowMs - sendingAtMs < ACTIVATION_LOCK_MS
    ) {
      return {
        shouldSend: false,
        reason: "already_processing",
      };
    }

    const email = clean(person.email).toLowerCase();
    const firstName =
      clean(person.firstName) ||
      clean(person.fullName).split(/\s+/)[0] ||
      "there";

    if (!email) {
      return {
        shouldSend: false,
        reason: "missing_email",
      };
    }

    transaction.update(personRef, {
      "emails.activationCheckInSendingAt":
        Timestamp.fromMillis(nowMs),
      "emails.activationCheckInLastError":
        FieldValue.delete(),
      "emails.activationCheckInLastErrorAt":
        FieldValue.delete(),
    });

    return {
      shouldSend: true,
      personRef,
      email,
      firstName,
      eligibleAtMs,
    };
  });
}

function renderActivationEmailHtml({
  firstName,
}) {
  const safeFirstName = escapeHtml(
    firstName || "there",
  );
  const unsubscribeUrl = clean(
    process.env.RESEND_UNSUBSCRIBE_URL,
  );

  let html = ACTIVATION_EMAIL_HTML_TEMPLATE
    .replaceAll(
      "{{{FIRST_NAME}}}",
      safeFirstName,
    );

  if (unsubscribeUrl) {
    html = html.replaceAll(
      "{{{RESEND_UNSUBSCRIBE_URL}}}",
      escapeHtml(unsubscribeUrl),
    );
  } else {
    // Do not leave a broken unsubscribe URL in the email.
    html = html.replace(
      /\s*<br\s*\/>\s*<a\s+href="\{\{\{RESEND_UNSUBSCRIBE_URL\}\}\}"[\s\S]*?<\/a\s*>/i,
      "",
    );
    html = html.replaceAll(
      "{{{RESEND_UNSUBSCRIBE_URL}}}",
      "",
    );
  }

  return html;
}

function buildActivationEmailText({
  firstName,
}) {
  return `Hi ${firstName || "there"},

I'm Elisabeth, the founder of Bantico. I wanted to make sure you get set up properly and can start getting value from the product.

The fastest way to get started is to connect Reddit and create your first tracked search. That tells Bantico what kinds of conversations and opportunities matter to you.

In just a few minutes, you'll have:

- Reddit connected to your workspace
- A tracked search built around the problems your customers are talking about
- An opportunity feed that starts surfacing relevant conversations
- A simple way to save promising people as relationships and follow up later

That's enough to start seeing whether Bantico can help you find the right conversations and turn them into pipeline.

Elisabeth

PS: If you get stuck, reply to this email and tell me what you sell and who you're trying to reach. I'll help you get the first search set up.`;
}

async function sendActivationCheckInEmail({
  email,
  firstName,
}) {
  const resend = new Resend(
    RESEND_API_KEY.value(),
  );

  const { data, error } = await resend.emails.send({
    from:
      clean(process.env.RESEND_FROM_EMAIL) ||
      "Bantico <hello@bantico.com>",
    to: email,
    subject: "Let's get you set up on Bantico",
    html: renderActivationEmailHtml({
      firstName,
    }),
    text: buildActivationEmailText({
      firstName,
    }),
    reply_to: "hello@bantico.com",
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend activation check-in delivery failed",
    );
  }

  return data || null;
}

async function processMixpanelProfile(profile) {
  const personId = clean(profile?.$distinct_id);
  const properties =
    profile?.$properties &&
    typeof profile.$properties === "object"
      ? profile.$properties
      : {};

  const organisationId = clean(
    properties.organisationId,
  );
  const workspaceId = clean(
    properties.workspaceId,
  );

  if (
    !personId ||
    !organisationId ||
    !workspaceId
  ) {
    logger.warn(
      "Skipping Mixpanel Not activated profile with missing Bantico identity",
      {
        personId: personId || null,
        organisationId:
          organisationId || null,
        workspaceId:
          workspaceId || null,
      },
    );

    return {
      status: "skipped",
      reason: "missing_identity",
    };
  }

  const claim = await claimActivationCheckIn({
    organisationId,
    workspaceId,
    personId,
  });

  if (!claim.shouldSend) {
    return {
      status: "skipped",
      reason: claim.reason,
    };
  }

  try {
    const resendEmail =
      await sendActivationCheckInEmail({
        email: claim.email,
        firstName: claim.firstName,
      });

    await claim.personRef.update({
      "emails.activationCheckInTriggeredAt":
        FieldValue.serverTimestamp(),
      "emails.activationCheckInSentAt":
        FieldValue.serverTimestamp(),
      "emails.activationCheckInSendingAt":
        FieldValue.delete(),
      "emails.activationCheckInResendEmailId":
        clean(resendEmail?.id) || null,
      // Keep the legacy field populated so older admin/debug code still works.
      "emails.activationCheckInResendEventId":
        clean(resendEmail?.id) || null,
      "emails.activationCheckInLastError":
        FieldValue.delete(),
      "emails.activationCheckInLastErrorAt":
        FieldValue.delete(),
    });

    logger.info(
      "Activation check-in email sent",
      {
        organisationId,
        workspaceId,
        personId,
        email: claim.email,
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
      "emails.activationCheckInSendingAt":
        FieldValue.delete(),
      "emails.activationCheckInLastError":
        message.slice(0, 500),
      "emails.activationCheckInLastErrorAt":
        FieldValue.serverTimestamp(),
    });

    logger.error(
      "Activation check-in failed",
      {
        organisationId,
        workspaceId,
        personId,
        error: message,
      },
    );

    return {
      status: "failed",
      reason: message,
    };
  }
}

/*
 * FIREBASE TRIGGER
 *
 * This function is deployed as a Cloud Scheduler function.
 * Firebase runs it every 60 minutes.
 *
 * 1. Mixpanel returns users in the "Not activated" cohort.
 * 2. Firestore checks that the user is paid and at least 24h past welcome/payment.
 * 3. Firestore prevents duplicates.
 * 4. This file renders the Activation Check-in HTML template directly.
 * 5. Resend only delivers the finished email.
 */
const checkActivationEmails = onSchedule(
  {
    schedule: "every 60 minutes",
    region: "europe-west3",
    timeZone: "Europe/Berlin",
    maxInstances: 1,
    secrets: [
      RESEND_API_KEY,
      MIXPANEL_SERVICE_ACCOUNT_USERNAME,
      MIXPANEL_SERVICE_ACCOUNT_SECRET,
    ],
  },
  async () => {
    const profiles =
      await getNotActivatedMixpanelProfiles();

    let triggered = 0;
    let skipped = 0;
    let failed = 0;

    for (const profile of profiles) {
      const result =
        await processMixpanelProfile(profile);

      if (result.status === "triggered") {
        triggered += 1;
      } else if (result.status === "failed") {
        failed += 1;
      } else {
        skipped += 1;
      }
    }

    logger.info(
      "Activation check-in run complete",
      {
        cohortProfiles: profiles.length,
        triggered,
        skipped,
        failed,
      },
    );
  },
);

module.exports = {
  checkActivationEmails,
  getNotActivatedMixpanelProfiles,
};
