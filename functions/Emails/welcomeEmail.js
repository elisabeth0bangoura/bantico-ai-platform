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

function renderWelcomeEmailHtml({
  firstName,
  unsubscribeUrl,
}) {
  const safeFirstName =
    escapeHtml(firstName);

  const safeUnsubscribeUrl =
    escapeHtml(unsubscribeUrl);

  const unsubscribeMarkup =
    safeUnsubscribeUrl
      ? `<br /><a
          href="${safeUnsubscribeUrl}"
          rel="noopener noreferrer nofollow"
          style="color:#9CA3AF;text-decoration-line:none;text-decoration:none;font-weight:600"
          target="_blank"
        >Unsubscribe</a>`
      : "";

  return `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
    <style>
      @media (prefers-color-scheme: dark){li::marker{color:#c4c4c4}}
    </style>
  </head>
  <body dir="ltr" lang="en" style="margin:0;padding-top:0;padding-bottom:0;padding-right:0;padding-left:0">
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
                    <div
                      style="margin:0;padding:0;display:none;max-height:0;overflow:hidden;opacity:0;color:transparent"
                    >
                      <p style="margin:0;padding:0">Welcome to Bantico — here’s how to get started.</p>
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
                          <td align="center" data-id="__react-email-column" style="margin:0;padding:40px 20px">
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
                                  <td style="padding-top:0px;padding-right:0px;padding-bottom:0px;padding-left:0px">
                                    <p style="margin:0 0 21px;padding:0">
                                      Hi ${safeFirstName},
                                    </p>
                                    <p style="margin:0 0 21px;padding:0">
                                      Welcome to <strong>Bantico</strong>. I’m Elisabeth, the founder of
                                      <span style="color:#4966CE">Bantico</span>.
                                    </p>
                                    <p style="margin:0 0 21px;padding:0">
                                      <span style="color:#4966CE">Bantico</span> helps you find high-intent
                                      conversations, turn the right people into relationships, and stay on top of the
                                      follow-ups that matter.
                                    </p>
                                    <p style="margin:0 0 21px;padding:0">A good place to start:</p>
                                    <p style="margin:0 0 21px;padding:0">
                                      - Connect Reddit<br />- Create your first tracked search<br />- Review your
                                      opportunity feed<br />- Save promising people as relationships<br />- Create
                                      follow-ups for conversations you want to pursue
                                    </p>
                                    <p style="margin:0 0 21px;padding:0">
                                      If you get stuck or want help setting things up, just reply to this email. I’m
                                      happy to help.
                                    </p>
                                    <p style="margin:0;padding:0">Elisabeth</p>
                                    <p style="margin:42px 0 0;padding:0;font-size:12px;line-height:18px;color:#9CA3AF">
                                      You are receiving this email because you signed up for
                                      <span style="color:#4966CE">Bantico</span>.<br /><span style="color:#4966CE"
                                        >Bantico</span
                                      >, 20 Wenlock Road, London N1 7GU, England${unsubscribeMarkup}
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
}

function buildWelcomeEmailText({
  firstName,
}) {
  const greeting =
    firstName
      ? `Hi ${firstName},`
      : "Hi,";

  return `${greeting}

Welcome to Bantico. I’m Elisabeth, the founder of Bantico.

Bantico helps you find high-intent conversations, turn the right people into relationships, and stay on top of the follow-ups that matter.

A good place to start:

- Connect Reddit
- Create your first tracked search
- Review your opportunity feed
- Save promising people as relationships
- Create follow-ups for conversations you want to pursue

If you get stuck or want help setting things up, just reply to this email. I’m happy to help.

Elisabeth`;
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
          firstName:
            firstName || "there",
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

module.exports = {
  sendWelcomeEmail,
  sendWelcomeEmailForPerson,
};
