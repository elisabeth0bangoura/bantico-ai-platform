"use strict";

const {
  onDocumentWritten,
} = require("firebase-functions/v2/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getFirestore,
  FieldValue,
} = require("firebase-admin/firestore");

const {
  Resend,
} = require("resend");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const RESEND_API_KEY =
  defineSecret("RESEND_API_KEY");

const EMAIL_TYPE =
  "paid_subscription_welcome";

const LOG_PREFIX =
  "[sendWelcomeEmail]";

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

const DASHBOARD_URL =
  String(
    process.env.APP_URL ||
      "https://app.bantico.com",
  ).replace(/\/+$/, "");

const SUNSET_STRIPES = [
  "#5b2140",
  "#C9B6F5",
  "#F49AC1",
  "#FF6F61",
  "#FF8A5B",
  "#FFB35C",
  "#FFD36E",
];

const WELCOME_STEPS = [
  {
    color: "#FFD36E",
    title: "Keep LinkedIn connected",
    text: "Your account stays safe with steady, human-paced activity.",
  },
  {
    color: "#F49AC1",
    title: "Check who you're reaching",
    text: "Adjust titles, industries and locations anytime.",
  },
  {
    color: "#C9B6F5",
    title: "Reply from one inbox",
    text: "Every answer lands in your Bantico inbox, follow-ups included.",
  },
];

function renderWelcomeEmailHtml({
  firstName,
  unsubscribeUrl,
}) {
  const safeFirstName =
    escapeHtml(firstName);

  const headline =
    safeFirstName
      ? `Welcome to Bantico, ${safeFirstName}.`
      : "Welcome to Bantico.";

  const safeUnsubscribeUrl =
    escapeHtml(unsubscribeUrl);

  const safeDashboardUrl =
    escapeHtml(DASHBOARD_URL);

  const unsubscribeMarkup =
    safeUnsubscribeUrl
      ? ` &middot; <a href="${safeUnsubscribeUrl}" target="_blank" rel="noopener noreferrer nofollow" style="color:#C9B6F5;text-decoration:underline">Unsubscribe</a>`
      : "";

  const stripeCells =
    SUNSET_STRIPES.map(
      (color) =>
        `<td height="10" style="height:10px;line-height:10px;font-size:0;background-color:${color}">&nbsp;</td>`,
    ).join("");

  const stepRows =
    WELCOME_STEPS.map(
      (step, index) => `
              <tr>
                <td style="padding:14px 0;border-top:1px solid #eeece6;${index === WELCOME_STEPS.length - 1 ? "border-bottom:1px solid #eeece6;" : ""}">
                  <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">
                    <tr>
                      <td width="40" valign="top" style="width:40px">
                        <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                          <tr>
                            <td width="26" height="26" align="center" valign="middle" style="width:26px;height:26px;border-radius:6px;background-color:${step.color};color:#5b2140;font-size:13px;font-weight:600;line-height:26px">${index + 1}</td>
                          </tr>
                        </table>
                      </td>
                      <td valign="top">
                        <p style="margin:0;font-size:14px;line-height:20px;font-weight:600;color:#21201c">${step.title}</p>
                        <p style="margin:2px 0 0;font-size:13px;line-height:20px;color:#77746c">${step.text}</p>
                      </td>
                    </tr>
                  </table>
                </td>
              </tr>`,
    ).join("");

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width, initial-scale=1" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <title>Welcome to Bantico</title>
    <style>
      @media only screen and (max-width:600px){
        .bx-pad{padding-left:24px !important;padding-right:24px !important}
        .bx-h1{font-size:23px !important;line-height:29px !important}
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f2ee;-webkit-text-size-adjust:100%">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">Your plan is active. Here's how to get the most out of Bantico.</div>
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f4f2ee">
      <tr>
        <td align="center" style="padding:32px 12px">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e6e3dc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#21201c">
            <tr>
              <td style="padding:0">
                <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="table-layout:fixed">
                  <tr>${stripeCells}</tr>
                </table>
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:32px 36px 8px">
                <p style="margin:0 0 28px;font-size:17px;line-height:22px;font-weight:600;letter-spacing:-0.2px;color:#21201c">bantico</p>
                <p style="margin:0 0 6px;font-size:13px;line-height:18px;font-weight:600;color:#5b2140">Your plan is active</p>
                <h1 class="bx-h1" style="margin:0 0 16px;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-0.5px;color:#21201c">${headline}</h1>
                <p style="margin:0 0 24px;font-size:15px;line-height:25px;color:#55534d">Your LinkedIn outreach now runs every day on its own, with safe daily limits on your own account. Here's how to get the most out of it.</p>
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:0 36px">
                <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">${stepRows}
                </table>
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:28px 36px 32px">
                <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="border-radius:6px;background-color:#21201c">
                      <a href="${safeDashboardUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px">Open your dashboard</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:28px 0 0;font-size:14px;line-height:23px;color:#55534d">If you get stuck, just reply to this email. I'm happy to help.</p>
                <p style="margin:14px 0 0;font-size:14px;line-height:21px;color:#21201c">Alicia<br /><span style="color:#77746c">Customer success, Bantico</span></p>
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:22px 36px;background-color:#5b2140">
                <p style="margin:0;font-size:12px;line-height:19px;color:#F49AC1">You're receiving this because you signed up for Bantico.</p>
                <p style="margin:4px 0 0;font-size:12px;line-height:19px;color:#C9B6F5">Bantico, 20 Wenlock Road, London N1 7GU, England${unsubscribeMarkup}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function buildWelcomeEmailText({
  firstName,
}) {
  const headline =
    firstName
      ? `Welcome to Bantico, ${firstName}.`
      : "Welcome to Bantico.";

  return `Your plan is active

${headline}

Your LinkedIn outreach now runs every day on its own, with safe daily limits on your own account. Here's how to get the most out of it.

1. Keep LinkedIn connected
   Your account stays safe with steady, human-paced activity.

2. Check who you're reaching
   Adjust titles, industries and locations anytime.

3. Reply from one inbox
   Every answer lands in your Bantico inbox, follow-ups included.

Open your dashboard: ${DASHBOARD_URL}

If you get stuck, just reply to this email. I'm happy to help.

Alicia
Customer success, Bantico`;
}

async function sendWelcomeEmailForPerson({
  organisationId,
  workspaceId,
  personId,
}) {
  const personRef = db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId)
    .collection("People")
    .doc(personId);

  const personSnap =
    await personRef.get();

  if (!personSnap.exists) {
    throw new Error(
      `Person not found: Organisation/${organisationId}/WorkSpace/${workspaceId}/People/${personId}`,
    );
  }

  const person =
    personSnap.data() || {};

  const email =
    String(
      person.email || "",
    )
      .trim()
      .toLowerCase();

  const firstName =
    String(
      person.firstName || "",
    ).trim();

  if (!email) {
    throw new Error(
      `Person does not have an email address: ${personId}`,
    );
  }

  const from =
    String(
      process.env.RESEND_FROM_EMAIL ||
        "Bantico <hello@bantico.com>",
    ).trim();

  const unsubscribeUrl =
    String(
      process.env.RESEND_UNSUBSCRIBE_URL ||
        "",
    ).trim();

  const resend =
    new Resend(
      RESEND_API_KEY.value(),
    );

  const result =
    await resend.emails.send({
      from,
      to: email,
      subject:
        "Welcome to Bantico",
      html:
        renderWelcomeEmailHtml({
          firstName,
          unsubscribeUrl,
        }),
      text:
        buildWelcomeEmailText({
          firstName,
        }),
      reply_to:
        "hello@bantico.com",
    });

  if (result?.error) {
    throw new Error(
      result.error.message ||
        String(result.error),
    );
  }

  return {
    email,
    firstName,
    resendEmailId:
      result?.data?.id || null,
  };
}

/**
 * Automatic paid welcome email.
 *
 * Stripe only needs to update:
 * Organisation/{organisationId}/WorkSpace/{workspaceId}
 * billing.status -> active
 *
 * This Firestore trigger notices the active workspace and sends
 * the welcome email exactly once.
 */
const sendWelcomeEmail =
  onDocumentWritten(
    {
      region:
        "europe-west3",

      document:
        "Organisation/{organisationId}/WorkSpace/{workspaceId}",

      secrets: [
        RESEND_API_KEY,
      ],

      maxInstances:
        10,
    },

    async (event) => {
      const afterSnap =
        event.data?.after;

      if (!afterSnap?.exists) {
        return;
      }

      const organisationId =
        event.params.organisationId;

      const workspaceId =
        event.params.workspaceId;

      const workspace =
        afterSnap.data() || {};

      const billing =
        workspace.billing &&
        typeof workspace.billing ===
          "object"
          ? workspace.billing
          : {};

      const status =
        String(
          billing.status || "",
        )
          .trim()
          .toLowerCase();

      const isActive =
        status === "active" ||
        status === "trialing";

      if (!isActive) {
        return;
      }

      const personId =
        String(
          billing.userId ||
            workspace.ownerUid ||
            "",
        ).trim();

      if (!personId) {
        console.warn(
          `${LOG_PREFIX} missing personId`,
          {
            organisationId,
            workspaceId,
          },
        );

        return;
      }

      const workspaceRef =
        afterSnap.ref;

      const lockRef =
        workspaceRef
          .collection("_emailLocks")
          .doc(EMAIL_TYPE);

      const lockCreated =
        await db.runTransaction(
          async (tx) => {
            const [
              latestWorkspaceSnap,
              lockSnap,
            ] =
              await Promise.all([
                tx.get(workspaceRef),
                tx.get(lockRef),
              ]);

            if (
              !latestWorkspaceSnap.exists
            ) {
              return false;
            }

            const latestWorkspace =
              latestWorkspaceSnap.data() ||
              {};

            const latestBilling =
              latestWorkspace.billing &&
              typeof latestWorkspace
                .billing === "object"
                ? latestWorkspace.billing
                : {};

            const latestStatus =
              String(
                latestBilling.status ||
                  "",
              )
                .trim()
                .toLowerCase();

            const latestIsActive =
              latestStatus === "active" ||
              latestStatus ===
                "trialing";

            if (!latestIsActive) {
              return false;
            }

            if (
              latestBilling
                .welcomeEmailSentAt
            ) {
              return false;
            }

            if (lockSnap.exists) {
              const lock =
                lockSnap.data() || {};

              if (
                lock.status ===
                  "sending" ||
                lock.status === "sent"
              ) {
                return false;
              }
            }

            tx.set(
              lockRef,
              {
                type:
                  EMAIL_TYPE,

                status:
                  "sending",

                personId,

                createdAt:
                  FieldValue
                    .serverTimestamp(),

                updatedAt:
                  FieldValue
                    .serverTimestamp(),
              },
              {
                merge: true,
              },
            );

            tx.set(
              workspaceRef,
              {
                billing: {
                  welcomeEmailStatus:
                    "sending",

                  welcomeEmailQueuedAt:
                    FieldValue
                      .serverTimestamp(),

                  welcomeEmailType:
                    EMAIL_TYPE,
                },
              },
              {
                merge: true,
              },
            );

            return true;
          },
        );

      if (!lockCreated) {
        console.log(
          `${LOG_PREFIX} skipped duplicate`,
          {
            organisationId,
            workspaceId,
            personId,
          },
        );

        return;
      }

      try {
        const result =
          await sendWelcomeEmailForPerson(
            {
              organisationId,
              workspaceId,
              personId,
            },
          );

        await Promise.all([
          lockRef.set(
            {
              status:
                "sent",

              email:
                result.email,

              resendId:
                result.resendEmailId,

              sentAt:
                FieldValue
                  .serverTimestamp(),

              updatedAt:
                FieldValue
                  .serverTimestamp(),
            },
            {
              merge: true,
            },
          ),

          workspaceRef.set(
            {
              billing: {
                welcomeEmailStatus:
                  "sent",

                welcomeEmailSentAt:
                  FieldValue
                    .serverTimestamp(),

                welcomeEmailQueuedAt:
                  null,

                welcomeEmailError:
                  null,

                welcomeEmailType:
                  EMAIL_TYPE,

                welcomeEmailResendId:
                  result
                    .resendEmailId ||
                  null,
              },
            },
            {
              merge: true,
            },
          ),
        ]);

        console.log(
          `${LOG_PREFIX} sent`,
          {
            organisationId,
            workspaceId,
            personId,
            email:
              result.email,
            resendId:
              result.resendEmailId,
          },
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : String(error);

        console.error(
          `${LOG_PREFIX} failed`,
          {
            organisationId,
            workspaceId,
            personId,
            error:
              message,
          },
        );

        await Promise.all([
          lockRef.set(
            {
              status:
                "failed",

              error:
                message,

              failedAt:
                FieldValue
                  .serverTimestamp(),

              updatedAt:
                FieldValue
                  .serverTimestamp(),
            },
            {
              merge: true,
            },
          ),

          workspaceRef.set(
            {
              billing: {
                welcomeEmailStatus:
                  "failed",

                welcomeEmailError:
                  message,

                welcomeEmailFailedAt:
                  FieldValue
                    .serverTimestamp(),

                welcomeEmailQueuedAt:
                  null,

                welcomeEmailType:
                  EMAIL_TYPE,
              },
            },
            {
              merge: true,
            },
          ),
        ]);
      }
    },
  );


/* ------------------------------------------------------------------ */
/* Billing emails: free week ending, card failed, outreach paused.     */
/* Same Sunset design as the welcome email. Triggered by the billing   */
/* map that stripeBillingWebhook keeps in sync on the workspace.       */
/* ------------------------------------------------------------------ */

const BILLING_URL = `${DASHBOARD_URL.replace(/\/dashboard$/, "")}/billing`;

function renderSunsetEmail({
  preheader,
  label,
  headline,
  paragraphs,
  ctaText,
  ctaUrl,
  unsubscribeUrl,
}) {
  const safeUnsubscribeUrl = escapeHtml(unsubscribeUrl);
  const unsubscribeMarkup = safeUnsubscribeUrl
    ? ` &middot; <a href="${safeUnsubscribeUrl}" target="_blank" rel="noopener noreferrer nofollow" style="color:#C9B6F5;text-decoration:underline">Unsubscribe</a>`
    : "";
  const stripeCells = SUNSET_STRIPES.map(
    (color) => `<td height="10" style="height:10px;line-height:10px;font-size:0;background-color:${color}">&nbsp;</td>`,
  ).join("");
  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:25px;color:#55534d">${escapeHtml(p)}</p>`)
    .join("");

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width, initial-scale=1" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta name="color-scheme" content="light only" />
    <meta name="supported-color-schemes" content="light only" />
    <title>${escapeHtml(headline)}</title>
    <style>
      @media only screen and (max-width:600px){
        .bx-pad{padding-left:24px !important;padding-right:24px !important}
        .bx-h1{font-size:23px !important;line-height:29px !important}
      }
    </style>
  </head>
  <body style="margin:0;padding:0;background-color:#f4f2ee;-webkit-text-size-adjust:100%">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
    <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="background-color:#f4f2ee">
      <tr>
        <td align="center" style="padding:32px 12px">
          <table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;background-color:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e6e3dc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#21201c">
            <tr><td style="padding:0"><table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" style="table-layout:fixed"><tr>${stripeCells}</tr></table></td></tr>
            <tr>
              <td class="bx-pad" style="padding:32px 36px 8px">
                <p style="margin:0 0 28px;font-size:17px;line-height:22px;font-weight:600;letter-spacing:-0.2px;color:#21201c">bantico</p>
                <p style="margin:0 0 6px;font-size:13px;line-height:18px;font-weight:600;color:#5b2140">${escapeHtml(label)}</p>
                <h1 class="bx-h1" style="margin:0 0 16px;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-0.5px;color:#21201c">${escapeHtml(headline)}</h1>
                ${body}
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:12px 36px 32px">
                <table role="presentation" border="0" cellpadding="0" cellspacing="0">
                  <tr>
                    <td style="border-radius:6px;background-color:#21201c">
                      <a href="${escapeHtml(ctaUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(ctaText)}</a>
                    </td>
                  </tr>
                </table>
                <p style="margin:28px 0 0;font-size:14px;line-height:23px;color:#55534d">Questions? Just reply to this email.</p>
                <p style="margin:14px 0 0;font-size:14px;line-height:21px;color:#21201c">Alicia<br /><span style="color:#77746c">Customer success, Bantico</span></p>
              </td>
            </tr>
            <tr>
              <td class="bx-pad" style="padding:22px 36px;background-color:#5b2140">
                <p style="margin:0;font-size:12px;line-height:19px;color:#F49AC1">You're receiving this because you signed up for Bantico.</p>
                <p style="margin:4px 0 0;font-size:12px;line-height:19px;color:#C9B6F5">Bantico, 20 Wenlock Road, London N1 7GU, England${unsubscribeMarkup}</p>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function toMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value === "number") return value < 1e12 ? value * 1000 : value;
  if (typeof value.seconds === "number") return value.seconds * 1000;
  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatDay(ms) {
  return ms
    ? new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(ms))
    : "";
}

function priceText(billing) {
  return String(billing.interval || "").toLowerCase() === "year" ? "$182.40 a year" : "$19 a month";
}

/** Which billing email (if any) this workspace change calls for. */
function pickBillingEmail(before, after) {
  const eventId = String(after.lastStripeEventId || "");
  const newEvent = eventId && eventId !== String(before.lastStripeEventId || "");
  const type = String(after.lastStripeEventType || "");
  const statusBefore = String(before.status || "").toLowerCase();
  const statusAfter = String(after.status || "").toLowerCase();
  const price = priceText(after);

  if (newEvent && type === "customer.subscription.trial_will_end" && statusAfter === "trialing") {
    const day = formatDay(toMillis(after.trialEnd));
    return {
      key: `trial_ending_${eventId}`,
      subject: "Your free week ends soon",
      label: "Free week",
      headline: "Your free week ends soon",
      preheader: `Then ${price}. Your outreach keeps running.`,
      paragraphs: [
        `Your free week ends${day ? ` on ${day}` : " in a few days"}. After that we charge ${price} to your card and your LinkedIn outreach keeps running every day.`,
        "There's nothing you need to do. If you don't want to continue, cancel in Billing before then and you won't be charged.",
      ],
      ctaText: "Open Billing",
      ctaUrl: BILLING_URL,
    };
  }

  if (newEvent && type === "invoice.payment_failed") {
    return {
      key: `payment_failed_${eventId}`,
      subject: "We couldn't charge your card",
      label: "Action needed",
      headline: "We couldn't charge your card",
      preheader: "Update your card to keep your outreach running.",
      paragraphs: [
        `We tried to charge ${price} for your LinkedIn outreach, but the payment didn't go through.`,
        "Update your card to keep your outreach running. If we can't charge it in the next few days, we stop your outreach and deactivate your account.",
      ],
      ctaText: "Update card",
      ctaUrl: BILLING_URL,
    };
  }

  if (statusAfter === "canceled" && statusBefore && statusBefore !== "canceled") {
    const wasTrial = statusBefore === "trialing";
    return {
      key: `outreach_stopped_${String(after.stripeSubscriptionId || "sub")}`,
      subject: "Your outreach has stopped",
      label: "Outreach stopped",
      headline: "Your outreach has stopped",
      preheader: "Subscribe to keep finding customers on LinkedIn.",
      paragraphs: [
        wasTrial
          ? "Your free week has ended without a subscription, so we stopped your LinkedIn outreach and deactivated your account."
          : "Your subscription has ended, so we stopped your LinkedIn outreach and deactivated your account.",
        `Want to keep it going? Subscribe for ${price} and your campaigns pick up where they left off.`,
      ],
      ctaText: "Subscribe",
      ctaUrl: BILLING_URL,
    };
  }

  return null;
}

async function findRecipient(organisationId, workspaceId, workspace, billing) {
  const personId = String(billing.userId || workspace.ownerUid || "").trim();
  if (personId) {
    const snap = await db
      .collection("Organisation").doc(organisationId)
      .collection("WorkSpace").doc(workspaceId)
      .collection("People").doc(personId).get();
    const person = snap.exists ? snap.data() || {} : {};
    const email = String(person.email || "").trim().toLowerCase();
    if (email) return { email, firstName: String(person.firstName || "").trim() };
  }
  const owner = workspace.ownerProfile && typeof workspace.ownerProfile === "object" ? workspace.ownerProfile : {};
  const email = String(workspace.ownerEmail || owner.email || "").trim().toLowerCase();
  return email ? { email, firstName: String(workspace.ownerFirstName || owner.firstName || "").trim() } : null;
}

const sendBillingEmails =
  onDocumentWritten(
    {
      region: "europe-west3",
      document: "Organisation/{organisationId}/WorkSpace/{workspaceId}",
      secrets: [RESEND_API_KEY],
      maxInstances: 10,
    },
    async (event) => {
      const beforeSnap = event.data?.before;
      const afterSnap = event.data?.after;
      if (!afterSnap?.exists) return;

      const { organisationId, workspaceId } = event.params;
      const workspace = afterSnap.data() || {};
      const before = (beforeSnap?.exists && beforeSnap.data()?.billing) || {};
      const after = workspace.billing && typeof workspace.billing === "object" ? workspace.billing : {};

      const email = pickBillingEmail(before, after);
      if (!email) return;

      // One email per event: the lock document can only be created once.
      const lockRef = afterSnap.ref.collection("_emailLocks").doc(email.key);
      try {
        await lockRef.create({ type: email.key, status: "sending", createdAt: FieldValue.serverTimestamp() });
      } catch {
        console.log("[sendBillingEmails] skipped duplicate", { organisationId, workspaceId, key: email.key });
        return;
      }

      try {
        const recipient = await findRecipient(organisationId, workspaceId, workspace, after);
        if (!recipient) throw new Error("No email address for this workspace");

        const from = String(process.env.RESEND_FROM_EMAIL || "Bantico <hello@bantico.com>").trim();
        const unsubscribeUrl = String(process.env.RESEND_UNSUBSCRIBE_URL || "").trim();
        const greeting = recipient.firstName ? `Hi ${recipient.firstName},` : "Hi,";
        const resend = new Resend(RESEND_API_KEY.value());
        const result = await resend.emails.send({
          from,
          to: recipient.email,
          subject: email.subject,
          html: renderSunsetEmail({ ...email, paragraphs: [greeting, ...email.paragraphs], unsubscribeUrl }),
          text: [greeting, ...email.paragraphs, `${email.ctaText}: ${email.ctaUrl}`, "Alicia\nCustomer success, Bantico"].join("\n\n"),
          reply_to: "hello@bantico.com",
        });
        if (result?.error) throw new Error(result.error.message || String(result.error));

        await lockRef.set({ status: "sent", email: recipient.email, resendId: result?.data?.id || null, sentAt: FieldValue.serverTimestamp() }, { merge: true });
        console.log("[sendBillingEmails] sent", { organisationId, workspaceId, key: email.key });
      } catch (error) {
        console.error("[sendBillingEmails] failed", { organisationId, workspaceId, key: email.key, message: error?.message });
        await lockRef.set({ status: "failed", error: String(error?.message || error), failedAt: FieldValue.serverTimestamp() }, { merge: true });
      }
    },
  );

module.exports = {
  sendWelcomeEmail,
  sendWelcomeEmailForPerson,
  sendBillingEmails,
};