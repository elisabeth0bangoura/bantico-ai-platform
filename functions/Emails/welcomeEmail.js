"use strict";

const {
  onRequest,
} = require("firebase-functions/v2/https");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getFirestore,
} = require("firebase-admin/firestore");

const {
  getAuth,
} = require("firebase-admin/auth");

const {
  Resend,
} = require("resend");

const crypto = require("crypto");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();
const auth = getAuth();

const RESEND_API_KEY =
  defineSecret("RESEND_API_KEY");

const WELCOME_EMAIL_INTERNAL_SECRET =
  defineSecret(
    "WELCOME_EMAIL_INTERNAL_SECRET",
  );

function secretsMatch(
  provided,
  expected,
) {
  const a = Buffer.from(
    String(provided || ""),
  );

  const b = Buffer.from(
    String(expected || ""),
  );

  if (
    a.length === 0 ||
    b.length === 0 ||
    a.length !== b.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    a,
    b,
  );
}

/**
 * Sends the Resend "Welcome to Bantico" template
 * to a person stored at:
 *
 * Organisation/{organisationId}
 *   /WorkSpace/{workspaceId}
 *     /People/{personId}
 */
async function sendWelcomeEmailForPerson({
  organisationId,
  workspaceId,
  personId,
}) {
  organisationId = String(
    organisationId || "",
  ).trim();

  workspaceId = String(
    workspaceId || "",
  ).trim();

  personId = String(
    personId || "",
  ).trim();

  if (!organisationId) {
    throw new Error(
      "organisationId is required.",
    );
  }

  if (!workspaceId) {
    throw new Error(
      "workspaceId is required.",
    );
  }

  if (!personId) {
    throw new Error(
      "personId is required.",
    );
  }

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
      "Person not found.",
    );
  }

  const person =
    personSnap.data() || {};

  const email = String(
    person.email || "",
  )
    .trim()
    .toLowerCase();

  const firstName =
    String(
      person.firstName || "",
    ).trim() || "there";

  if (!email) {
    throw new Error(
      "Person does not have an email address.",
    );
  }

  const templateId = String(
    process.env
      .RESEND_WELCOME_TEMPLATE_ID ||
      "",
  ).trim();

  if (!templateId) {
    throw new Error(
      "RESEND_WELCOME_TEMPLATE_ID is missing.",
    );
  }

  const from = String(
    process.env.RESEND_FROM_EMAIL ||
      "",
  ).trim();

  if (!from) {
    throw new Error(
      "RESEND_FROM_EMAIL is missing.",
    );
  }

  const resend = new Resend(
    RESEND_API_KEY.value(),
  );

  const {
    data,
    error,
  } = await resend.emails.send(
    {
      from,
      to: email,
      template: {
        id: templateId,
        variables: {
          FIRST_NAME:
            firstName,
        },
      },
    },
    {
      idempotencyKey:
        `welcome-email/${organisationId}/${workspaceId}/${personId}`,
    },
  );

  if (error) {
    console.error(
      "Resend welcome email error:",
      error,
    );

    throw new Error(
      error.message ||
        "Failed to send welcome email.",
    );
  }

  console.log(
    "Welcome email sent:",
    {
      organisationId,
      workspaceId,
      personId,
      email,
      resendEmailId:
        data?.id || null,
    },
  );

  return {
    ok: true,
    email,
    firstName,
    resendEmailId:
      data?.id || null,
  };
}

/**
 * HTTP endpoint.
 *
 * It supports:
 *
 * 1. Logged-in Bantico users for manual/testing calls
 *    using Authorization: Bearer <Firebase ID token>
 *
 * 2. Bantico's Stripe webhook for trusted server-to-server
 *    calls using x-bantico-internal-secret.
 */
const sendWelcomeEmail = onRequest(
  {
    region:
      "europe-west3",

    maxInstances:
      10,

    invoker:
      "public",

    cors:
      true,

    secrets: [
      RESEND_API_KEY,
      WELCOME_EMAIL_INTERNAL_SECRET,
    ],
  },

  async (req, res) => {
    try {
      if (
        req.method !==
        "POST"
      ) {
        return res
          .status(405)
          .json({
            error:
              "Method not allowed.",
          });
      }

      const providedInternalSecret =
        String(
          req.headers[
            "x-bantico-internal-secret"
          ] || "",
        ).trim();

      const expectedInternalSecret =
        WELCOME_EMAIL_INTERNAL_SECRET.value();

      const isTrustedInternalCall =
        secretsMatch(
          providedInternalSecret,
          expectedInternalSecret,
        );

      let decodedToken = null;

      /*
       * Normal browser/manual calls still require
       * Firebase authentication.
       *
       * Only the Stripe backend can bypass that
       * requirement with the shared internal secret.
       */
      if (!isTrustedInternalCall) {
        const authorization =
          String(
            req.headers
              .authorization ||
              "",
          ).trim();

        if (
          !authorization.startsWith(
            "Bearer ",
          )
        ) {
          return res
            .status(401)
            .json({
              error:
                "Authentication required.",
            });
        }

        const idToken =
          authorization.slice(7);

        try {
          decodedToken =
            await auth.verifyIdToken(
              idToken,
            );
        } catch (error) {
          console.error(
            "verifyIdToken failed:",
            error,
          );

          return res
            .status(401)
            .json({
              error:
                "Invalid authentication token.",
            });
        }
      }

      const body =
        req.body &&
        typeof req.body ===
          "object"
          ? req.body
          : {};

      const organisationId =
        String(
          body.organisationId ||
            "",
        ).trim();

      const workspaceId =
        String(
          body.workspaceId ||
            "",
        ).trim();

      const personId =
        String(
          body.personId ||
            decodedToken?.uid ||
            "",
        ).trim();

      /*
       * A normal authenticated user can only
       * send their own welcome email.
       *
       * The trusted Stripe backend is allowed
       * to send for the paid person supplied
       * in Stripe metadata.
       */
      if (
        !isTrustedInternalCall &&
        personId !==
          decodedToken?.uid
      ) {
        return res
          .status(403)
          .json({
            error:
              "You cannot send a welcome email for another user.",
          });
      }

      const result =
        await sendWelcomeEmailForPerson(
          {
            organisationId,
            workspaceId,
            personId,
          },
        );

      return res
        .status(200)
        .json(result);
    } catch (err) {
      console.error(
        "sendWelcomeEmail error:",
        err,
      );

      return res
        .status(500)
        .json({
          error:
            "Failed to send welcome email.",
          details:
            err.message,
        });
    }
  },
);

module.exports = {
  sendWelcomeEmail,
  sendWelcomeEmailForPerson,
};
