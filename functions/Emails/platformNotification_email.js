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
  onDocumentCreated,
} = require("firebase-functions/v2/firestore");

const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");

const {
  Resend,
} = require("resend");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const RESEND_API_KEY =
  defineSecret("RESEND_API_KEY");

/*
 * Bantico email-notification layer.
 *
 * This file DOES NOT replace the in-app notification system.
 * It turns important Bantico activity into actual email.
 *
 * Current coverage:
 *
 * 1. Existing Person notification created
 *    -> immediate email
 *    -> covers Reddit comments/replies/DMs and other existing
 *       in-app notification types.
 *
 * 2. New tracked-search result created
 *    -> immediate "new opportunity" email
 *    -> skips the initial result batch created when a tracked
 *       search is first enabled, so a user is not flooded.
 *
 * 3. New Watchlist activity created
 *    -> immediate email for new activity after the person was
 *       added to the Watchlist.
 *
 * 4. Open task due today / overdue
 *    -> one daily task-reminder email per assignee.
 *
 * Email delivery is handled directly through Resend from this file.
 */



const REGION =
  "europe-west3";

const TASK_REMINDER_TIME_ZONE =
  "Europe/Berlin";

const TASK_REMINDER_QUERY_LIMIT =
  2000;

const TASK_REMINDER_PREVIEW_LIMIT =
  5;

const DELIVERY_LOCK_MS =
  30 * 60 * 1000;

const INITIAL_OPPORTUNITY_SEED_WINDOW_MS =
  2 * 60 * 1000;

function clean(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function truncate(
  value,
  maximum = 500,
) {
  const text =
    clean(value);

  if (
    text.length <= maximum
  ) {
    return text;
  }

  return `${text.slice(
    0,
    Math.max(
      0,
      maximum - 1,
    ),
  )}…`;
}

function readNumber(
  value,
  fallback = 0,
) {
  const number =
    Number(value);

  return Number.isFinite(number)
    ? number
    : fallback;
}

function timestampToMillis(
  value,
) {
  if (!value) {
    return 0;
  }

  if (
    typeof value === "number"
  ) {
    return value <
      10_000_000_000
      ? value * 1000
      : value;
  }

  if (
    value instanceof Date
  ) {
    return value.getTime();
  }

  if (
    typeof value.toMillis ===
    "function"
  ) {
    return value.toMillis();
  }

  const seconds =
    Number(
      value.seconds ??
        value._seconds,
    );

  if (
    Number.isFinite(seconds)
  ) {
    return seconds * 1000;
  }

  return 0;
}

function firstNameFromName(
  value,
) {
  const name =
    clean(value);

  if (!name) {
    return "there";
  }

  return (
    name
      .split(/\s+/)
      .filter(Boolean)[0] ||
    "there"
  );
}

function getPersonFirstName(
  person,
  fallbackName = "",
) {
  return (
    clean(person?.firstName) ||
    firstNameFromName(
      person?.fullName ||
        person?.displayName ||
        person?.name ||
        fallbackName,
    )
  );
}

function isInactivePerson(
  person,
) {
  const status =
    clean(
      person?.status,
    ).toLowerCase();

  return [
    "inactive",
    "disabled",
    "removed",
    "deleted",
  ].includes(status);
}

function getEmailNotificationSettings(
  person,
) {
  return (
    person?.emailNotifications &&
    typeof person.emailNotifications ===
      "object"
      ? person.emailNotifications
      : {}
  );
}

function emailNotificationEnabled(
  person,
  key,
) {
  if (
    isInactivePerson(person)
  ) {
    return false;
  }

  const settings =
    getEmailNotificationSettings(
      person,
    );

  if (
    settings.enabled === false ||
    settings.all === false
  ) {
    return false;
  }

  if (
    key &&
    settings[key] === false
  ) {
    return false;
  }

  return true;
}

function getAppBaseUrl() {
  return clean(
    process.env
      .BANTICO_APP_URL,
  ).replace(/\/+$/g, "");
}

function buildActionUrl(
  actionPath,
) {
  const path =
    clean(actionPath);

  if (!path) {
    return "";
  }

  if (
    /^https?:\/\//i.test(
      path,
    )
  ) {
    return path;
  }

  const base =
    getAppBaseUrl();

  if (!base) {
    return "";
  }

  return `${base}${
    path.startsWith("/")
      ? path
      : `/${path}`
  }`;
}

function hashId(
  value,
) {
  return createHash(
    "sha256",
  )
    .update(
      String(value),
    )
    .digest("hex")
    .slice(0, 40);
}

function getWorkspaceRef({
  organisationId,
  workspaceId,
}) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}

function getPersonRef({
  organisationId,
  workspaceId,
  personId,
}) {
  return getWorkspaceRef({
    organisationId,
    workspaceId,
  })
    .collection("People")
    .doc(personId);
}

async function getWorkspaceRecipients({
  organisationId,
  workspaceId,
  preferenceKey,
}) {
  const workspaceRef =
    getWorkspaceRef({
      organisationId,
      workspaceId,
    });

  const [
    workspaceSnapshot,
    peopleSnapshot,
  ] = await Promise.all([
    workspaceRef.get(),
    workspaceRef
      .collection("People")
      .get(),
  ]);

  const workspace =
    workspaceSnapshot.data() ||
    {};

  const ownerUid =
    clean(
      workspace.ownerUid ||
        workspace.ownerId ||
        workspace.userId,
    );

  const people =
    peopleSnapshot.docs
      .map(
        (document) => {
          const person =
            document.data() ||
            {};

          return {
            personRef:
              document.ref,

            personId:
              document.id,

            person,

            email:
              clean(
                person.email ||
                  person.userEmail ||
                  person.memberEmail,
              ).toLowerCase(),

            firstName:
              getPersonFirstName(
                person,
              ),

            uid:
              clean(
                person.uid ||
                  person.userId ||
                  person.memberUid ||
                  document.id,
              ),

            isOwner:
              person.isOwner ===
                true ||
              clean(
                person.role,
              ).toLowerCase() ===
                "owner",
          };
        },
      )
      .filter(
        (item) =>
          item.email &&
          emailNotificationEnabled(
            item.person,
            preferenceKey,
          ),
      );

  if (
    people.length === 0
  ) {
    return [];
  }

  const owners =
    people.filter(
      (item) =>
        item.isOwner ||
        (
          ownerUid &&
          (
            item.personId ===
              ownerUid ||
            item.uid ===
              ownerUid
          )
        ),
    );

  /*
   * Opportunity / Watchlist activity belongs to the whole
   * workspace rather than a single task assignee.
   *
   * Prefer workspace owners. If an older workspace has no
   * owner marker, fall back to active People so the email
   * is not silently lost.
   */
  return owners.length
    ? owners
    : people;
}


function escapeEmailHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function getEmailFooterHtml() {
  const unsubscribeUrl = clean(
    process.env.RESEND_UNSUBSCRIBE_URL,
  );

  const unsubscribeHtml =
    unsubscribeUrl
      ? `<br /><a href="${escapeEmailHtml(unsubscribeUrl)}" rel="noopener noreferrer nofollow" style="color:#9CA3AF;text-decoration:none;font-size:12px;line-height:18px;font-weight:600" target="_blank">Unsubscribe</a>`
      : "";

  return `
    <p style="margin:42px 0 0;padding:24px 0 10px;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left">
      You are receiving this email because you have an active
      <span style="color:#4966CE">Bantico</span> account.
      <br />
      <span style="color:#4966CE">Bantico LTD</span>, 20 Wenlock Road, London N1 7GU, England
      ${unsubscribeHtml}
    </p>
  `;
}

function renderActivityNotificationEmailHtml(
  payload,
) {
  const firstName =
    escapeEmailHtml(
      payload.firstName || "there",
    );

  const title =
    escapeEmailHtml(
      payload.title ||
        "New activity in Bantico",
    );

  const message =
    escapeEmailHtml(
      payload.message ||
        "You have new activity in Bantico.",
    );

  const trackedSearchName =
    escapeEmailHtml(
      payload.trackedSearchName || "",
    );

  const redditUsername =
    escapeEmailHtml(
      payload.redditUsername || "",
    );

  const subreddit =
    escapeEmailHtml(
      payload.subreddit || "",
    );

  const whyThisMatches =
    escapeEmailHtml(
      payload.whyThisMatches || "",
    );

  const matchScore =
    escapeEmailHtml(
      payload.matchScore || "",
    );

  const actionUrl =
    escapeEmailHtml(
      payload.actionUrl || "",
    );

  const opportunity =
    isOpportunityNotificationType(
      payload.notificationType,
    );

  const redditLine =
    [
      redditUsername
        ? `u/${redditUsername.replace(/^u\//i, "")}`
        : "",
      subreddit
        ? `r/${subreddit.replace(/^r\//i, "")}`
        : "",
    ]
      .filter(Boolean)
      .join(" · ");

  const detailSections = [];

  if (
    opportunity &&
    trackedSearchName
  ) {
    detailSections.push(`
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d">Matched search</p>
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">${trackedSearchName}</p>
    `);
  }

  if (redditLine) {
    detailSections.push(`
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d">Reddit</p>
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">${redditLine}</p>
    `);
  }

  if (
    opportunity &&
    whyThisMatches
  ) {
    detailSections.push(`
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d">Why this matches</p>
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">${whyThisMatches}</p>
    `);
  }

  if (
    opportunity &&
    matchScore
  ) {
    detailSections.push(`
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;font-weight:600;color:#2b2b2d">Match score</p>
      <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">${matchScore}</p>
    `);
  }

  const buttonHtml =
    actionUrl
      ? `
        <p style="margin:28px 0 0;padding:0">
          <a href="${actionUrl}" style="display:inline-block;min-width:142px;border-radius:4px;background:#111111;padding:8px 18px;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:18px;font-weight:500;color:#ffffff;text-align:center;text-decoration:none" target="_blank">
            View in Bantico
          </a>
        </p>
      `
      : "";

  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
    <meta name="x-apple-disable-message-reformatting" />
    <meta content="IE=edge" http-equiv="X-UA-Compatible" />
  </head>
  <body dir="ltr" lang="en" style="margin:0;padding:0">
    <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation">
      <tbody>
        <tr>
          <td style="padding:44px 28px 36px">
            <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%">
              <tbody>
                <tr>
                  <td>
                    <p style="margin:0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">Hey ${firstName},</p>
                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                      ${
                        opportunity
                          ? '<span style="color:#4966CE">Bantico</span> found a new opportunity from one of your tracked searches.'
                          : title
                      }
                    </p>
                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">${message}</p>
                    ${detailSections.join("")}
                    ${buttonHtml}
                    ${getEmailFooterHtml()}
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

function buildActivityNotificationEmailText(
  payload,
) {
  const lines = [
    `Hey ${payload.firstName || "there"},`,
    "",
  ];

  if (
    isOpportunityNotificationType(
      payload.notificationType,
    )
  ) {
    lines.push(
      "Bantico found a new opportunity from one of your tracked searches.",
      "",
    );
  }

  lines.push(
    payload.message ||
      payload.title ||
      "You have new activity in Bantico.",
  );

  if (payload.trackedSearchName) {
    lines.push(
      "",
      `Matched search: ${payload.trackedSearchName}`,
    );
  }

  const redditLine =
    [
      payload.redditUsername
        ? `u/${String(payload.redditUsername).replace(/^u\//i, "")}`
        : "",
      payload.subreddit
        ? `r/${String(payload.subreddit).replace(/^r\//i, "")}`
        : "",
    ]
      .filter(Boolean)
      .join(" · ");

  if (redditLine) {
    lines.push(
      "",
      `Reddit: ${redditLine}`,
    );
  }

  if (payload.whyThisMatches) {
    lines.push(
      "",
      `Why this matches: ${payload.whyThisMatches}`,
    );
  }

  if (payload.matchScore) {
    lines.push(
      "",
      `Match score: ${payload.matchScore}`,
    );
  }

  if (payload.actionUrl) {
    lines.push(
      "",
      `View in Bantico: ${payload.actionUrl}`,
    );
  }

  return lines.join("\n");
}

async function triggerResendActivityNotification({
  email,
  payload,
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
      clean(
        process.env.RESEND_FROM_EMAIL,
      ) ||
      "Bantico <hello@bantico.com>",

    to:
      email,

    subject:
      clean(payload.title) ||
      "New activity in Bantico",

    html:
      renderActivityNotificationEmailHtml(
        payload,
      ),

    text:
      buildActivityNotificationEmailText(
        payload,
      ),

    reply_to:
      "hello@bantico.com",
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend activity notification delivery failed.",
    );
  }

  return data || null;
}

function buildActivityPayload({
  firstName,
  notificationType,
  title,
  message,
  source,
  actionPath,
  organisationId,
  workspaceId,
  personId = "",
  notificationId = "",
  trackedSearchId = "",
  trackedSearchName = "",
  resultId = "",
  watchlistId = "",
  activityId = "",
  redditUsername = "",
  subreddit = "",
  matchScore = "",
  whyThisMatches = "",
}) {
  return {
    firstName:
      clean(firstName) ||
      "there",

    notificationType:
      clean(notificationType) ||
      "activity",

    title:
      truncate(
        title ||
          "New activity in Bantico",
        180,
      ),

    message:
      truncate(
        message ||
          "You have new activity in Bantico.",
        900,
      ),

    source:
      clean(source) ||
      "bantico",

    actionPath:
      clean(actionPath),

    actionUrl:
      buildActionUrl(
        actionPath,
      ),

    organisationId:
      clean(organisationId),

    workspaceId:
      clean(workspaceId),

    personId:
      clean(personId),

    notificationId:
      clean(notificationId),

    trackedSearchId:
      clean(trackedSearchId),

    trackedSearchName:
      clean(trackedSearchName),

    resultId:
      clean(resultId),

    watchlistId:
      clean(watchlistId),

    activityId:
      clean(activityId),

    redditUsername:
      clean(redditUsername),

    subreddit:
      clean(subreddit),

    matchScore:
      String(
        matchScore ?? "",
      ),

    whyThisMatches:
      clean(
        whyThisMatches,
      ),
  };
}

function isOpportunityNotificationType(
  type,
) {
  return [
    "new_opportunity",
    "opportunity",
    "opportunity_found",
    "opportunity_match",
    "tracked_search_result",
    "lead_found",
  ].includes(
    clean(type)
      .toLowerCase()
      .replace(
        /[\s-]+/g,
        "_",
      ),
  );
}

/*
 * ---------------------------------------------------------
 * 1. EXISTING PERSON NOTIFICATION -> EMAIL
 * ---------------------------------------------------------
 *
 * This is the bridge from the existing Bantico in-app
 * notification system into actual email.
 *
 * Reddit notifications are already written under:
 *
 * Organisation/{organisationId}
 * /WorkSpace/{workspaceId}
 * /People/{personId}
 * /notifications/{notificationId}
 */
const sendActivityNotificationEmail =
  onDocumentCreated(
    {
      document:
        "Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{personId}/notifications/{notificationId}",

      region:
        REGION,

      secrets: [
        RESEND_API_KEY,
      ],
    },

    async (event) => {
      const snapshot =
        event.data;

      if (!snapshot) {
        return;
      }

      const data =
        snapshot.data() ||
        {};

      const {
        organisationId,
        workspaceId,
        personId,
        notificationId,
      } = event.params;

      /*
       * Opportunities have their own direct tracked-search
       * result trigger below. Ignore an opportunity-type
       * in-app notification so the user never receives
       * two emails for the same opportunity.
       */
      const notificationType =
        clean(
          data.type ||
            data.kind ||
            data.category,
        ) ||
        "activity";

      if (
        isOpportunityNotificationType(
          notificationType,
        )
      ) {
        logger.info(
          "Skipping opportunity in-app notification email because opportunity result email handles it",
          {
            organisationId,
            workspaceId,
            personId,
            notificationId,
            notificationType,
          },
        );

        return;
      }

      const extra =
        data.extra &&
        typeof data.extra ===
          "object"
          ? data.extra
          : {};

      /*
       * Existing Reddit fallback code can intentionally
       * backfill older notification history. Do not turn
       * that historical repair into a burst of emails.
       */
      if (
        data.initialBackfill ===
          true ||
        extra.initialBackfill ===
          true
      ) {
        await snapshot.ref.set(
          {
            emailNotification: {
              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "initial_backfill",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const claim =
        await db.runTransaction(
          async (
            transaction,
          ) => {
            const current =
              await transaction.get(
                snapshot.ref,
              );

            if (
              !current.exists
            ) {
              return {
                shouldSend:
                  false,

                reason:
                  "notification_not_found",
              };
            }

            const currentData =
              current.data() ||
              {};

            const emailState =
              currentData
                .emailNotification &&
              typeof currentData
                .emailNotification ===
                "object"
                ? currentData
                    .emailNotification
                : {};

            if (
              emailState.sentAt
            ) {
              return {
                shouldSend:
                  false,

                reason:
                  "already_sent",
              };
            }

            const sendingAtMs =
              timestampToMillis(
                emailState.sendingAt,
              );

            if (
              sendingAtMs &&
              Date.now() -
                sendingAtMs <
                DELIVERY_LOCK_MS
            ) {
              return {
                shouldSend:
                  false,

                reason:
                  "already_processing",
              };
            }

            transaction.set(
              snapshot.ref,
              {
                emailNotification: {
                  sendingAt:
                    FieldValue.serverTimestamp(),

                  lastError:
                    FieldValue.delete(),

                  lastErrorAt:
                    FieldValue.delete(),
                },
              },
              {
                merge: true,
              },
            );

            return {
              shouldSend: true,
            };
          },
        );

      if (
        !claim.shouldSend
      ) {
        return;
      }

      const personRef =
        getPersonRef({
          organisationId,
          workspaceId,
          personId,
        });

      const personSnapshot =
        await personRef.get();

      if (
        !personSnapshot.exists
      ) {
        await snapshot.ref.set(
          {
            emailNotification: {
              sendingAt:
                FieldValue.delete(),

              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "person_not_found",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const person =
        personSnapshot.data() ||
        {};

      if (
        !emailNotificationEnabled(
          person,
          "activity",
        )
      ) {
        await snapshot.ref.set(
          {
            emailNotification: {
              sendingAt:
                FieldValue.delete(),

              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "email_disabled",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const email =
        clean(
          person.email ||
            data.email,
        ).toLowerCase();

      if (!email) {
        await snapshot.ref.set(
          {
            emailNotification: {
              sendingAt:
                FieldValue.delete(),

              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "missing_email",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const firstName =
        getPersonFirstName(
          person,
        );

      const title =
        clean(
          data.title ||
            data.subject,
        ) ||
        "New activity in Bantico";

      const message =
        clean(
          data.message ||
            data.body ||
            data.preview,
        ) ||
        title;

      const actionPath =
        clean(
          data.href ||
            data.url ||
            data.route,
        );

      const redditUsername =
        clean(
          data.redditUsername ||
            data.username ||
            data.senderUsername ||
            extra.redditUsername,
        );

      const payload =
        buildActivityPayload({
          firstName,

          notificationType,

          title,

          message,

          source:
            clean(
              data.platform ||
                data.category,
            ) ||
            "bantico",

          actionPath,

          organisationId,

          workspaceId,

          personId,

          notificationId,

          redditUsername,

          subreddit:
            clean(
              data.subreddit ||
                extra.subreddit,
            ),
        });

      try {
        const resendEvent =
          await triggerResendActivityNotification({
            email,
            payload,
          });

        await snapshot.ref.set(
          {
            emailNotification: {
              sentAt:
                FieldValue.serverTimestamp(),

              sendingAt:
                FieldValue.delete(),

              resendEventId:
                clean(
                  resendEvent?.id,
                ) || null,

              lastError:
                FieldValue.delete(),

              lastErrorAt:
                FieldValue.delete(),
            },
          },
          {
            merge: true,
          },
        );

        logger.info(
          "Activity notification email sent",
          {
            organisationId,
            workspaceId,
            personId,
            notificationId,
            notificationType,
          },
        );
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : String(error);

        await snapshot.ref.set(
          {
            emailNotification: {
              sendingAt:
                FieldValue.delete(),

              lastError:
                truncate(
                  message,
                  500,
                ),

              lastErrorAt:
                FieldValue.serverTimestamp(),
            },
          },
          {
            merge: true,
          },
        );

        logger.error(
          "Activity notification email failed",
          {
            organisationId,
            workspaceId,
            personId,
            notificationId,
            error:
              message,
          },
        );

        throw error;
      }
    },
  );

/*
 * ---------------------------------------------------------
 * Workspace-level email delivery de-duplication
 * ---------------------------------------------------------
 */

async function claimWorkspaceEmailDelivery({
  workspaceRef,
  rawKey,
  metadata,
}) {
  const deliveryId =
    hashId(rawKey);

  const deliveryRef =
    workspaceRef
      .collection(
        "emailNotificationDedupe",
      )
      .doc(deliveryId);

  return db.runTransaction(
    async (
      transaction,
    ) => {
      const current =
        await transaction.get(
          deliveryRef,
        );

      if (
        current.exists
      ) {
        const data =
          current.data() ||
          {};

        if (
          data.sentAt ||
          data.status ===
            "sent"
        ) {
          return {
            shouldSend:
              false,

            reason:
              "already_sent",

            deliveryRef,
          };
        }

        const sendingAtMs =
          timestampToMillis(
            data.sendingAt,
          );

        if (
          sendingAtMs &&
          Date.now() -
            sendingAtMs <
            DELIVERY_LOCK_MS
        ) {
          return {
            shouldSend:
              false,

            reason:
              "already_processing",

            deliveryRef,
          };
        }
      }

      transaction.set(
        deliveryRef,
        {
          ...metadata,

          status:
            "sending",

          sendingAt:
            FieldValue.serverTimestamp(),

          updatedAt:
            FieldValue.serverTimestamp(),

          lastError:
            FieldValue.delete(),

          lastErrorAt:
            FieldValue.delete(),
        },
        {
          merge: true,
        },
      );

      return {
        shouldSend:
          true,

        deliveryRef,
      };
    },
  );
}

async function markWorkspaceEmailDeliverySent({
  deliveryRef,
  resendEventId,
}) {
  await deliveryRef.set(
    {
      status:
        "sent",

      sentAt:
        FieldValue.serverTimestamp(),

      sendingAt:
        FieldValue.delete(),

      resendEventId:
        clean(
          resendEventId,
        ) || null,

      updatedAt:
        FieldValue.serverTimestamp(),

      lastError:
        FieldValue.delete(),

      lastErrorAt:
        FieldValue.delete(),
    },
    {
      merge: true,
    },
  );
}

async function releaseWorkspaceEmailDelivery({
  deliveryRef,
  error,
}) {
  await deliveryRef.set(
    {
      status:
        "failed",

      sendingAt:
        FieldValue.delete(),

      updatedAt:
        FieldValue.serverTimestamp(),

      lastError:
        truncate(
          error instanceof Error
            ? error.message
            : String(error),
          500,
        ),

      lastErrorAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

/*
 * ---------------------------------------------------------
 * 2. NEW TRACKED-SEARCH RESULT -> OPPORTUNITY EMAIL
 * ---------------------------------------------------------
 *
 * Canonical result location from the Opportunity Feed:
 *
 * Organisation/{organisationId}
 * /WorkSpace/{workspaceId}
 * /trackedSearches/{trackedSearchId}
 * /results/{resultId}
 */
const sendNewOpportunityEmail =
  onDocumentCreated(
    {
      document:
        "Organisation/{organisationId}/WorkSpace/{workspaceId}/trackedSearches/{trackedSearchId}/results/{resultId}",

      region:
        REGION,

      secrets: [
        RESEND_API_KEY,
      ],
    },

    async (event) => {
      const snapshot =
        event.data;

      if (!snapshot) {
        return;
      }

      const {
        organisationId,
        workspaceId,
        trackedSearchId,
        resultId,
      } = event.params;

      const result =
        snapshot.data() ||
        {};

      const workspaceRef =
        getWorkspaceRef({
          organisationId,
          workspaceId,
        });

      const trackedSearchRef =
        workspaceRef
          .collection(
            "trackedSearches",
          )
          .doc(
            trackedSearchId,
          );

      const trackedSearchSnapshot =
        await trackedSearchRef.get();

      if (
        !trackedSearchSnapshot.exists
      ) {
        logger.warn(
          "Skipping opportunity email because tracked search does not exist",
          {
            organisationId,
            workspaceId,
            trackedSearchId,
            resultId,
          },
        );

        return;
      }

      const trackedSearch =
        trackedSearchSnapshot.data() ||
        {};

      const trackedSearchStatus =
        clean(
          trackedSearch.status,
        ).toLowerCase();

      if (
        trackedSearch.isActive ===
          false ||
        [
          "paused",
          "deleted",
          "archived",
        ].includes(
          trackedSearchStatus,
        )
      ) {
        return;
      }

      const resultStatus =
        clean(
          result.status,
        ).toLowerCase();

      if (
        [
          "dismissed",
          "ignored",
          "deleted",
        ].includes(
          resultStatus,
        )
      ) {
        return;
      }

      /*
       * When a user first enables tracking, Discover stores
       * the results already visible on screen into the new
       * tracked-search results collection.
       *
       * Those are the starting baseline, not newly discovered
       * opportunities. Skip that first batch so tracking a
       * search cannot instantly send 20+ emails.
       */
      const trackedCreatedAtMs =
        timestampToMillis(
          trackedSearch.createdAt,
        );

      const resultSavedAtMs =
        timestampToMillis(
          result.savedAt,
        ) ||
        timestampToMillis(
          result.updatedAt,
        );

      const looksLikeInitialSeed =
        Boolean(
          trackedCreatedAtMs &&
          resultSavedAtMs &&
          Math.abs(
            resultSavedAtMs -
              trackedCreatedAtMs,
          ) <=
            INITIAL_OPPORTUNITY_SEED_WINDOW_MS,
        );

      if (
        looksLikeInitialSeed
      ) {
        await snapshot.ref.set(
          {
            emailNotification: {
              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "initial_tracked_search_seed",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const recipients =
        await getWorkspaceRecipients({
          organisationId,
          workspaceId,
          preferenceKey:
            "opportunities",
        });

      if (
        recipients.length === 0
      ) {
        logger.warn(
          "No email recipient found for new opportunity",
          {
            organisationId,
            workspaceId,
            trackedSearchId,
            resultId,
          },
        );

        return;
      }

      const redditUsername =
        clean(
          result.redditUsername ||
            result.author ||
            result.authorUsername,
        ).replace(
          /^u\//i,
          "",
        );

      const subreddit =
        clean(
          result.subreddit,
        ).replace(
          /^r\//i,
          "",
        );

      const trackedSearchName =
        clean(
          trackedSearch.sidebarLabel ||
            trackedSearch.name ||
            trackedSearch.title ||
            trackedSearch.label ||
            trackedSearch.query,
        ) ||
        "Tracked search";

      const evidence =
        clean(
          result.title ||
            result.text ||
            result.relevanceReason,
        ) ||
        "A new Reddit conversation matched your tracked search.";

      const relevanceReason =
        clean(
          result.relevanceReason,
        );

      const matchScore =
        readNumber(
          result.relevanceScore,
          0,
        );

      const title =
        redditUsername
          ? `New opportunity: u/${redditUsername}`
          : "New opportunity found";

      const message =
        relevanceReason
          ? `${evidence} — ${relevanceReason}`
          : evidence;

      const actionPath =
        `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
          clean(
            result.searchId,
          ) ||
            trackedSearchId,
        )}`;

      /*
       * Older backend versions can store the same result under
       * both the Firestore tracked-search document ID and the
       * tracked search's searchId. Build the de-dupe key from
       * the actual opportunity evidence rather than only the
       * parent document path.
       */
      const evidenceKey =
        clean(
          result.postId ||
            result.fullname ||
            result.postUrl ||
            result.url ||
            resultId,
        );

      const personKey =
        clean(
          result.personKey,
        ) ||
        redditUsername.toLowerCase() ||
        "unknown";

      const canonicalSearchId =
        clean(
          result.searchId ||
            trackedSearch.searchId,
        ) ||
        trackedSearchId;

      for (
        const recipient
        of recipients
      ) {
        const rawDeliveryKey =
          [
            "new_opportunity",
            organisationId,
            workspaceId,
            canonicalSearchId,
            personKey,
            evidenceKey,
            recipient.personId ||
              recipient.email,
          ].join("|");

        const claim =
          await claimWorkspaceEmailDelivery({
            workspaceRef,

            rawKey:
              rawDeliveryKey,

            metadata: {
              type:
                "new_opportunity",

              organisationId,
              workspaceId,
              trackedSearchId:
                canonicalSearchId,

              resultId,

              recipientPersonId:
                recipient.personId,

              recipientEmail:
                recipient.email,
            },
          });

        if (
          !claim.shouldSend
        ) {
          continue;
        }

        const payload =
          buildActivityPayload({
            firstName:
              recipient.firstName,

            notificationType:
              "new_opportunity",

            title,

            message,

            source:
              "reddit",

            actionPath,

            organisationId,

            workspaceId,

            personId:
              recipient.personId,

            trackedSearchId:
              canonicalSearchId,

            trackedSearchName,

            resultId,

            redditUsername,

            subreddit,

            matchScore:
              matchScore
                ? String(
                    Math.round(
                      matchScore,
                    ),
                  )
                : "",

            whyThisMatches:
              relevanceReason ||
              "This conversation matches the intent of your tracked search.",
          });

        try {
          const resendEvent =
            await triggerResendActivityNotification({
              email:
                recipient.email,

              payload,
            });

          await markWorkspaceEmailDeliverySent({
            deliveryRef:
              claim.deliveryRef,

            resendEventId:
              resendEvent?.id,
          });
        } catch (error) {
          await releaseWorkspaceEmailDelivery({
            deliveryRef:
              claim.deliveryRef,

            error,
          });

          throw error;
        }
      }

      await snapshot.ref.set(
        {
          emailNotification: {
            processedAt:
              FieldValue.serverTimestamp(),
          },
        },
        {
          merge: true,
        },
      );

      logger.info(
        "New opportunity email processing completed",
        {
          organisationId,
          workspaceId,
          trackedSearchId,
          resultId,
          recipientCount:
            recipients.length,
        },
      );
    },
  );

/*
 * ---------------------------------------------------------
 * 3. NEW WATCHLIST ACTIVITY -> EMAIL
 * ---------------------------------------------------------
 *
 * Watchlist activity source of truth:
 *
 * Organisation/{organisationId}
 * /WorkSpace/{workspaceId}
 * /relationshipWatchlist/{watchlistId}
 * /activities/{activityId}
 */
function readWatchlistActivityTime(
  activity,
) {
  const timestampFields = [
    activity.createdAt,
    activity.createdAtMs,
    activity.redditCreatedAt,
    activity.fetchedAt,
  ];

  for (
    const value
    of timestampFields
  ) {
    const milliseconds =
      timestampToMillis(
        value,
      );

    if (milliseconds) {
      return milliseconds;
    }
  }

  const createdUtc =
    readNumber(
      activity.createdUtc,
      0,
    );

  if (
    createdUtc
  ) {
    return createdUtc <
      10_000_000_000
      ? createdUtc * 1000
      : createdUtc;
  }

  return 0;
}

const sendWatchlistActivityEmail =
  onDocumentCreated(
    {
      document:
        "Organisation/{organisationId}/WorkSpace/{workspaceId}/relationshipWatchlist/{watchlistId}/activities/{activityId}",

      region:
        REGION,

      secrets: [
        RESEND_API_KEY,
      ],
    },

    async (event) => {
      const snapshot =
        event.data;

      if (!snapshot) {
        return;
      }

      const {
        organisationId,
        workspaceId,
        watchlistId,
        activityId,
      } = event.params;

      const activity =
        snapshot.data() ||
        {};

      /*
       * The Watchlist UI treats dismissed/read/viewed activity
       * as no longer new.
       */
      if (
        activity.dismissed ===
          true ||
        activity.read ===
          true ||
        activity.viewed ===
          true
      ) {
        return;
      }

      /*
       * If AI explicitly classified an activity as irrelevant,
       * do not email it. Undefined means the backend has not
       * explicitly rejected it, so it remains eligible.
       */
      if (
        activity.isRelevant ===
        false
      ) {
        return;
      }

      const workspaceRef =
        getWorkspaceRef({
          organisationId,
          workspaceId,
        });

      const watchlistRef =
        workspaceRef
          .collection(
            "relationshipWatchlist",
          )
          .doc(
            watchlistId,
          );

      const watchlistSnapshot =
        await watchlistRef.get();

      if (
        !watchlistSnapshot.exists
      ) {
        return;
      }

      const watchlist =
        watchlistSnapshot.data() ||
        {};

      const watchlistStatus =
        clean(
          watchlist.status,
        ).toLowerCase();

      if (
        watchlist.active ===
          false ||
        [
          "paused",
          "removed",
          "deleted",
        ].includes(
          watchlistStatus,
        )
      ) {
        return;
      }

      const watchingSinceMs =
        timestampToMillis(
          watchlist.watchingSince,
        ) ||
        timestampToMillis(
          watchlist.createdAt,
        ) ||
        readNumber(
          watchlist.watchingSinceMs,
          0,
        );

      const activityAtMs =
        readWatchlistActivityTime(
          activity,
        );

      /*
       * Backend Watchlist sync can import Reddit history.
       * The UI only counts activity since the person started
       * being watched. Apply the same rule to email.
       */
      if (
        watchingSinceMs &&
        activityAtMs &&
        activityAtMs <
          watchingSinceMs
      ) {
        await snapshot.ref.set(
          {
            emailNotification: {
              skippedAt:
                FieldValue.serverTimestamp(),

              skippedReason:
                "before_watch_started",
            },
          },
          {
            merge: true,
          },
        );

        return;
      }

      const recipients =
        await getWorkspaceRecipients({
          organisationId,
          workspaceId,
          preferenceKey:
            "watchlistActivity",
        });

      if (
        recipients.length === 0
      ) {
        return;
      }

      const rawType =
        clean(
          activity.type ||
            activity.kind ||
            activity.activityType,
        ).toLowerCase();

      const activityType =
        rawType === "comment"
          ? "comment"
          : rawType === "post"
            ? "post"
            : "activity";

      const redditUsername =
        clean(
          watchlist.redditUsername ||
            watchlist.username ||
            watchlist.authorUsername,
        ).replace(
          /^u\//i,
          "",
        );

      const subreddit =
        clean(
          activity.subreddit,
        ).replace(
          /^r\//i,
          "",
        );

      const activityTitle =
        clean(
          activity.title ||
            activity.postTitle ||
            activity.activityTitle,
        );

      const activityBody =
        clean(
          activity.body ||
            activity.selftext ||
            activity.text ||
            activity.content,
        );

      const evidence =
        activityTitle ||
        activityBody ||
        (
          activityType ===
          "comment"
            ? "New Reddit comment"
            : activityType ===
                "post"
              ? "New Reddit post"
              : "New Reddit activity"
        );

      const title =
        redditUsername
          ? `New Watchlist activity from u/${redditUsername}`
          : "New Watchlist activity";

      const message =
        truncate(
          evidence,
          900,
        );

      const actionPath =
        `/watchlists/${encodeURIComponent(
          watchlistId,
        )}`;

      for (
        const recipient
        of recipients
      ) {
        const rawDeliveryKey =
          [
            "watchlist_activity",
            organisationId,
            workspaceId,
            watchlistId,
            activityId,
            recipient.personId ||
              recipient.email,
          ].join("|");

        const claim =
          await claimWorkspaceEmailDelivery({
            workspaceRef,

            rawKey:
              rawDeliveryKey,

            metadata: {
              type:
                "watchlist_activity",

              organisationId,
              workspaceId,
              watchlistId,
              activityId,

              recipientPersonId:
                recipient.personId,

              recipientEmail:
                recipient.email,
            },
          });

        if (
          !claim.shouldSend
        ) {
          continue;
        }

        const payload =
          buildActivityPayload({
            firstName:
              recipient.firstName,

            notificationType:
              `watchlist_${activityType}`,

            title,

            message,

            source:
              "reddit_watchlist",

            actionPath,

            organisationId,

            workspaceId,

            personId:
              recipient.personId,

            watchlistId,

            activityId,

            redditUsername,

            subreddit,
          });

        try {
          const resendEvent =
            await triggerResendActivityNotification({
              email:
                recipient.email,

              payload,
            });

          await markWorkspaceEmailDeliverySent({
            deliveryRef:
              claim.deliveryRef,

            resendEventId:
              resendEvent?.id,
          });
        } catch (error) {
          await releaseWorkspaceEmailDelivery({
            deliveryRef:
              claim.deliveryRef,

            error,
          });

          throw error;
        }
      }

      await snapshot.ref.set(
        {
          emailNotification: {
            processedAt:
              FieldValue.serverTimestamp(),
          },
        },
        {
          merge: true,
        },
      );

      logger.info(
        "Watchlist activity email processing completed",
        {
          organisationId,
          workspaceId,
          watchlistId,
          activityId,
          recipientCount:
            recipients.length,
        },
      );
    },
  );

/*
 * ---------------------------------------------------------
 * 4. OPEN TASKS -> DAILY REMINDER EMAIL
 * ---------------------------------------------------------
 */

function getDateInTimeZone(
  date = new Date(),
  timeZone =
    TASK_REMINDER_TIME_ZONE,
) {
  const formatter =
    new Intl.DateTimeFormat(
      "en-CA",
      {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      },
    );

  const parts =
    formatter.formatToParts(
      date,
    );

  const year =
    parts.find(
      (part) =>
        part.type === "year",
    )?.value;

  const month =
    parts.find(
      (part) =>
        part.type === "month",
    )?.value;

  const day =
    parts.find(
      (part) =>
        part.type === "day",
    )?.value;

  if (
    !year ||
    !month ||
    !day
  ) {
    throw new Error(
      "Could not resolve task reminder date.",
    );
  }

  return `${year}-${month}-${day}`;
}

function isISODate(
  value,
) {
  return /^\d{4}-\d{2}-\d{2}$/.test(
    clean(value),
  );
}

function isTaskOpen(
  task,
) {
  if (
    !task ||
    typeof task !==
      "object"
  ) {
    return false;
  }

  if (
    task.done === true ||
    task.completed ===
      true
  ) {
    return false;
  }

  const status =
    clean(
      task.status,
    ).toLowerCase();

  if (
    [
      "completed",
      "done",
      "closed",
      "cancelled",
      "canceled",
      "deleted",
    ].includes(
      status,
    )
  ) {
    return false;
  }

  return true;
}

function getTaskIdentityFromPath(
  document,
) {
  const parts =
    String(
      document?.ref?.path ||
        "",
    ).split("/");

  if (
    parts.length >= 4 &&
    parts[0] ===
      "Organisation" &&
    parts[2] ===
      "WorkSpace"
  ) {
    return {
      organisationId:
        clean(
          parts[1],
        ),

      workspaceId:
        clean(
          parts[3],
        ),
    };
  }

  return {
    organisationId: "",
    workspaceId: "",
  };
}

function normalizeDueTask(
  document,
) {
  const data =
    document.data() ||
    {};

  const pathIdentity =
    getTaskIdentityFromPath(
      document,
    );

  const organisationId =
    clean(
      data.organisationId,
    ) ||
    pathIdentity.organisationId;

  const workspaceId =
    clean(
      data.workspaceId,
    ) ||
    pathIdentity.workspaceId;

  return {
    id:
      document.id,

    firestorePath:
      document.ref.path,

    organisationId,
    workspaceId,

    title:
      clean(
        data.title,
      ) ||
      "Untitled task",

    dueDate:
      clean(
        data.dueDate,
      ),

    assignedTo:
      clean(
        data.assignedTo ||
          data.assigneeName,
      ),

    assignedToId:
      clean(
        data.assignedToId ||
          data.assigneeId,
      ),

    assignedToEmail:
      clean(
        data.assignedToEmail ||
          data.assigneeEmail,
      ).toLowerCase(),

    recordName:
      clean(
        data.recordName ||
          data.leadName,
      ),

    recordId:
      clean(
        data.recordId,
      ),

    recordSource:
      clean(
        data.recordSource,
      ),

    open:
      isTaskOpen(
        data,
      ),
  };
}

async function getDueOpenTasksForReminder(
  reminderDate,
) {
  /*
   * The current Tasks UI stores task documents in:
   *
   * WorkSpace/{workspaceId}/tasks
   * WorkSpace/{workspaceId}/relationships/{id}/tasks
   * WorkSpace/{workspaceId}/relationshipWatchlist/{id}/tasks
   *
   * collectionGroup("tasks") covers all three.
   */
  const snapshot =
    await db
      .collectionGroup(
        "tasks",
      )
      .where(
        "dueDate",
        ">=",
        "0001-01-01",
      )
      .where(
        "dueDate",
        "<=",
        reminderDate,
      )
      .limit(
        TASK_REMINDER_QUERY_LIMIT,
      )
      .get();

  return snapshot.docs
    .map(
      normalizeDueTask,
    )
    .filter(
      (task) =>
        task.open &&
        isISODate(
          task.dueDate,
        ) &&
        task.dueDate <=
          reminderDate &&
        task.organisationId &&
        task.workspaceId &&
        (
          task.assignedToId ||
          task.assignedToEmail
        ),
    );
}

function groupTasksByRecipient(
  tasks,
) {
  const groups =
    new Map();

  for (
    const task
    of tasks
  ) {
    const recipientKey =
      task.assignedToId ||
      task.assignedToEmail;

    const key =
      [
        task.organisationId,
        task.workspaceId,
        recipientKey,
      ].join("::");

    const current =
      groups.get(key);

    if (current) {
      current.tasks.push(
        task,
      );

      continue;
    }

    groups.set(
      key,
      {
        organisationId:
          task.organisationId,

        workspaceId:
          task.workspaceId,

        personId:
          task.assignedToId,

        emailHint:
          task.assignedToEmail,

        nameHint:
          task.assignedTo,

        tasks: [
          task,
        ],
      },
    );
  }

  return Array.from(
    groups.values(),
  );
}

async function resolvePersonForTaskGroup(
  group,
) {
  const peopleRef =
    getWorkspaceRef({
      organisationId:
        group.organisationId,

      workspaceId:
        group.workspaceId,
    }).collection(
      "People",
    );

  if (
    group.personId
  ) {
    const directRef =
      peopleRef.doc(
        group.personId,
      );

    const directSnapshot =
      await directRef.get();

    if (
      directSnapshot.exists
    ) {
      return {
        personRef:
          directRef,

        personId:
          directSnapshot.id,

        person:
          directSnapshot.data() ||
          {},
      };
    }
  }

  /*
   * Fall back to a small People scan instead of exact
   * Firestore email equality so casing differences cannot
   * silently break task reminders.
   */
  if (
    group.emailHint
  ) {
    const peopleSnapshot =
      await peopleRef.get();

    const matching =
      peopleSnapshot.docs.find(
        (document) =>
          clean(
            document.data()?.email,
          ).toLowerCase() ===
          group.emailHint,
      );

    if (matching) {
      return {
        personRef:
          matching.ref,

        personId:
          matching.id,

        person:
          matching.data() ||
          {},
      };
    }
  }

  return null;
}

async function claimTaskReminder({
  personRef,
  emailHint,
  nameHint,
  reminderDate,
}) {
  return db.runTransaction(
    async (
      transaction,
    ) => {
      const snapshot =
        await transaction.get(
          personRef,
        );

      if (
        !snapshot.exists
      ) {
        return {
          shouldSend:
            false,

          reason:
            "person_not_found",
        };
      }

      const person =
        snapshot.data() ||
        {};

      if (
        !emailNotificationEnabled(
          person,
          "taskReminders",
        )
      ) {
        return {
          shouldSend:
            false,

          reason:
            "task_email_disabled",
        };
      }

      const email =
        (
          clean(
            person.email,
          ) ||
          clean(
            emailHint,
          )
        ).toLowerCase();

      if (!email) {
        return {
          shouldSend:
            false,

          reason:
            "missing_email",
        };
      }

      const emails =
        person.emails &&
        typeof person.emails ===
          "object"
          ? person.emails
          : {};

      if (
        clean(
          emails
            .taskReminderLastSentDate,
        ) ===
          reminderDate
      ) {
        return {
          shouldSend:
            false,

          reason:
            "already_sent_today",
        };
      }

      if (
        clean(
          emails
            .taskReminderSendingDate,
        ) ===
          reminderDate
      ) {
        return {
          shouldSend:
            false,

          reason:
            "already_processing",
        };
      }

      const firstName =
        getPersonFirstName(
          person,
          nameHint,
        );

      transaction.update(
        personRef,
        {
          "emails.taskReminderSendingDate":
            reminderDate,

          "emails.taskReminderSendingAt":
            FieldValue.serverTimestamp(),

          "emails.taskReminderLastError":
            FieldValue.delete(),

          "emails.taskReminderLastErrorAt":
            FieldValue.delete(),
        },
      );

      return {
        shouldSend:
          true,

        email,
        firstName,
      };
    },
  );
}

function buildTaskReminderPayload({
  group,
  personId,
  firstName,
  reminderDate,
}) {
  const sortedTasks =
    [
      ...group.tasks,
    ].sort(
      (
        first,
        second,
      ) =>
        first.dueDate.localeCompare(
          second.dueDate,
        ),
    );

  const dueToday =
    sortedTasks.filter(
      (task) =>
        task.dueDate ===
        reminderDate,
    );

  const overdue =
    sortedTasks.filter(
      (task) =>
        task.dueDate <
        reminderDate,
    );

  const previewTasks =
    sortedTasks.slice(
      0,
      TASK_REMINDER_PREVIEW_LIMIT,
    );

  const taskTitles =
    previewTasks
      .map(
        (task) => {
          const dueLabel =
            task.dueDate ===
            reminderDate
              ? "due today"
              : `overdue since ${task.dueDate}`;

          return `${task.title} (${dueLabel})`;
        },
      )
      .join(" • ");

  const firstTask =
    previewTasks[0] ||
    null;

  return {
    firstName,

    organisationId:
      group.organisationId,

    workspaceId:
      group.workspaceId,

    personId,

    reminderDate,

    openTaskCount:
      String(
        sortedTasks.length,
      ),

    dueTodayCount:
      String(
        dueToday.length,
      ),

    overdueCount:
      String(
        overdue.length,
      ),

    firstTaskTitle:
      firstTask?.title ||
      "",

    firstTaskDueDate:
      firstTask?.dueDate ||
      "",

    taskTitles,

    moreTaskCount:
      String(
        Math.max(
          0,
          sortedTasks.length -
            previewTasks.length,
        ),
      ),

    tasksPath:
      "/tasks",

    tasksUrl:
      buildActionUrl(
        "/tasks",
      ),
  };
}


function renderTaskReminderEmailHtml(
  payload,
) {
  const firstName =
    escapeEmailHtml(
      payload.firstName || "there",
    );

  const openTaskCount =
    escapeEmailHtml(
      payload.openTaskCount || "0",
    );

  const dueTodayCount =
    escapeEmailHtml(
      payload.dueTodayCount || "0",
    );

  const overdueCount =
    escapeEmailHtml(
      payload.overdueCount || "0",
    );

  const tasks =
    clean(payload.taskTitles)
      .split(" • ")
      .filter(Boolean);

  const taskListHtml =
    tasks.length
      ? `
        <div style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
          ${tasks
            .map(
              (task) =>
                `<div style="margin:0;padding:0">- ${escapeEmailHtml(task)}</div>`,
            )
            .join("")}
        </div>
      `
      : "";

  const tasksUrl =
    escapeEmailHtml(
      payload.tasksUrl || "",
    );

  const buttonHtml =
    tasksUrl
      ? `
        <p style="margin:28px 0 0;padding:0">
          <a href="${tasksUrl}" style="display:inline-block;min-width:142px;border-radius:4px;background:#111111;padding:8px 18px;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;font-size:13px;line-height:18px;font-weight:500;color:#ffffff;text-align:center;text-decoration:none" target="_blank">
            View tasks
          </a>
        </p>
      `
      : "";

  return `<!DOCTYPE html>
<html dir="ltr" lang="en">
  <head>
    <meta content="width=device-width" name="viewport" />
    <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
  </head>
  <body dir="ltr" lang="en" style="margin:0;padding:0">
    <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation">
      <tbody>
        <tr>
          <td style="padding:44px 28px 36px">
            <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%">
              <tbody>
                <tr>
                  <td>
                    <p style="margin:0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">Hey ${firstName},</p>
                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                      You still have ${openTaskCount} tasks that need your attention.
                    </p>
                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">
                      ${dueTodayCount} due today and ${overdueCount} overdue.
                    </p>
                    ${taskListHtml}
                    ${buttonHtml}
                    <p style="margin:21px 0 0;padding:0;font-size:14px;line-height:21px;color:#2b2b2d">Elisabeth</p>
                    ${getEmailFooterHtml()}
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

function buildTaskReminderEmailText(
  payload,
) {
  const tasks =
    clean(payload.taskTitles)
      .split(" • ")
      .filter(Boolean);

  const lines = [
    `Hey ${payload.firstName || "there"},`,
    "",
    `You still have ${payload.openTaskCount || "0"} tasks that need your attention.`,
    "",
    `${payload.dueTodayCount || "0"} due today and ${payload.overdueCount || "0"} overdue.`,
  ];

  if (tasks.length) {
    lines.push(
      "",
      ...tasks.map(
        (task) => `- ${task}`,
      ),
    );
  }

  if (payload.tasksUrl) {
    lines.push(
      "",
      `View tasks: ${payload.tasksUrl}`,
    );
  }

  lines.push(
    "",
    "Elisabeth",
  );

  return lines.join("\n");
}

async function triggerResendTaskReminder({
  email,
  payload,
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
      clean(
        process.env.RESEND_FROM_EMAIL,
      ) ||
      "Bantico <hello@bantico.com>",

    to:
      email,

    subject:
      `You have ${payload.openTaskCount || "0"} open tasks`,

    html:
      renderTaskReminderEmailHtml(
        payload,
      ),

    text:
      buildTaskReminderEmailText(
        payload,
      ),

    reply_to:
      "hello@bantico.com",
  });

  if (error) {
    throw new Error(
      error.message ||
        "Resend task reminder delivery failed.",
    );
  }

  return data || null;
}

async function processTaskReminderGroup({
  group,
  reminderDate,
}) {
  const resolvedPerson =
    await resolvePersonForTaskGroup(
      group,
    );

  if (
    !resolvedPerson
  ) {
    logger.warn(
      "Skipping task reminder because assignee could not be resolved to People",
      {
        organisationId:
          group.organisationId,

        workspaceId:
          group.workspaceId,

        assignedToId:
          group.personId ||
          null,

        assignedToEmail:
          group.emailHint ||
          null,
      },
    );

    return {
      status:
        "skipped",

      reason:
        "person_not_resolved",
    };
  }

  const claim =
    await claimTaskReminder({
      personRef:
        resolvedPerson.personRef,

      emailHint:
        group.emailHint,

      nameHint:
        group.nameHint,

      reminderDate,
    });

  if (
    !claim.shouldSend
  ) {
    return {
      status:
        "skipped",

      reason:
        claim.reason,
    };
  }

  const payload =
    buildTaskReminderPayload({
      group,

      personId:
        resolvedPerson.personId,

      firstName:
        claim.firstName,

      reminderDate,
    });

  try {
    const resendEvent =
      await triggerResendTaskReminder({
        email:
          claim.email,

        payload,
      });

    await resolvedPerson
      .personRef
      .update(
        {
          "emails.taskReminderLastSentDate":
            reminderDate,

          "emails.taskReminderLastSentAt":
            FieldValue.serverTimestamp(),

          "emails.taskReminderSendingDate":
            FieldValue.delete(),

          "emails.taskReminderSendingAt":
            FieldValue.delete(),

          "emails.taskReminderResendEventId":
            clean(
              resendEvent?.id,
            ) || null,

          "emails.taskReminderLastTaskCount":
            group.tasks.length,

          "emails.taskReminderLastError":
            FieldValue.delete(),

          "emails.taskReminderLastErrorAt":
            FieldValue.delete(),
        },
      );

    logger.info(
      "Task reminder email sent",
      {
        organisationId:
          group.organisationId,

        workspaceId:
          group.workspaceId,

        personId:
          resolvedPerson.personId,

        taskCount:
          group.tasks.length,

        reminderDate,
      },
    );

    return {
      status:
        "triggered",
    };
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : String(error);

    await resolvedPerson
      .personRef
      .update(
        {
          "emails.taskReminderSendingDate":
            FieldValue.delete(),

          "emails.taskReminderSendingAt":
            FieldValue.delete(),

          "emails.taskReminderLastError":
            truncate(
              message,
              500,
            ),

          "emails.taskReminderLastErrorAt":
            FieldValue.serverTimestamp(),
        },
      );

    logger.error(
      "Task reminder email failed",
      {
        organisationId:
          group.organisationId,

        workspaceId:
          group.workspaceId,

        personId:
          resolvedPerson.personId,

        error:
          message,
      },
    );

    return {
      status:
        "failed",

      reason:
        message,
    };
  }
}

/*
 * One daily reminder per user. The email aggregates all
 * open tasks due today and overdue tasks instead of sending
 * one separate email for every task.
 */
const sendTaskReminderEmails =
  onSchedule(
    {
      schedule:
        "0 9 * * *",

      timeZone:
        TASK_REMINDER_TIME_ZONE,

      region:
        REGION,

      maxInstances:
        1,

      secrets: [
        RESEND_API_KEY,
      ],
    },

    async () => {
      const reminderDate =
        getDateInTimeZone();

      const tasks =
        await getDueOpenTasksForReminder(
          reminderDate,
        );

      const groups =
        groupTasksByRecipient(
          tasks,
        );

      let triggered = 0;
      let skipped = 0;
      let failed = 0;

      for (
        const group
        of groups
      ) {
        const result =
          await processTaskReminderGroup({
            group,
            reminderDate,
          });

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
        "Task reminder email run completed",
        {
          reminderDate,

          dueOpenTasks:
            tasks.length,

          recipients:
            groups.length,

          triggered,
          skipped,
          failed,
        },
      );

      return {
        reminderDate,

        dueOpenTasks:
          tasks.length,

        recipients:
          groups.length,

        triggered,
        skipped,
        failed,
      };
    },
  );

module.exports = {
  sendActivityNotificationEmail,
  sendNewOpportunityEmail,
  sendWatchlistActivityEmail,
  sendTaskReminderEmails,

  // Reusable helpers for future activity email types.
  getDueOpenTasksForReminder,
  processTaskReminderGroup,
  triggerResendActivityNotification,
};
