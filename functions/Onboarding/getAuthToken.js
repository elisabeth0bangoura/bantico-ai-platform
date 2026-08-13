const { onRequest } = require("firebase-functions/v2/https");

const {
  auth,
  db,
  normalizeEmail,
  isValidEmail,
  getBody,
  ts,
} = require("./shared");

const getAuthToken = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    invoker: "public",
    cors: true,
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({
          error: "Method not allowed.",
        });
      }

      const body = getBody(req);

      const email = normalizeEmail(
        body.email || "",
      );

      const code = String(
        body.code || "",
      ).trim();

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error: "Invalid email.",
        });
      }

      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({
          error: "Invalid code.",
        });
      }

      const now = Date.now();

      const ref = db
        .collection("emailOtp")
        .doc(email);

      const snap = await ref.get();

      if (!snap.exists) {
        return res.status(404).json({
          error:
            "No verification request found. Please request a new code.",
        });
      }

      const data =
        snap.data() || {};

      if (data.used) {
        return res.status(400).json({
          error:
            "Code already used. Please request a new one.",
        });
      }

      if (
        !data.expiresAtMs ||
        now > data.expiresAtMs
      ) {
        return res.status(400).json({
          error:
            "Code expired. Please request a new one.",
        });
      }

      if (data.code !== code) {
        return res.status(400).json({
          error:
            "Incorrect code. Please try again.",
        });
      }

      await ref.set(
        {
          used: true,
          verifiedAtMs: now,
          updatedAt: ts(),
        },
        {
          merge: true,
        },
      );

      let user = null;

      try {
        user =
          await auth.getUserByEmail(
            email,
          );
      } catch (getUserErr) {
        if (
          getUserErr.code ===
          "auth/user-not-found"
        ) {
          try {
            user =
              await auth.createUser({
                email,
                emailVerified: true,
              });
          } catch (createErr) {
            console.error(
              "createUser failed:",
              createErr,
            );

            return res
              .status(500)
              .json({
                error:
                  "Failed to create user account.",
                details:
                  createErr.message,
              });
          }
        } else {
          console.error(
            "getUserByEmail failed:",
            getUserErr,
          );

          return res
            .status(500)
            .json({
              error:
                "Failed to load user.",
              details:
                getUserErr.message,
            });
        }
      }

      if (!user) {
        return res.status(500).json({
          error: "User not found.",
        });
      }

      if (!user.emailVerified) {
        try {
          user =
            await auth.updateUser(
              user.uid,
              {
                emailVerified: true,
              },
            );
        } catch (error) {
          console.error(
            "updateUser failed:",
            error,
          );
        }
      }

      let customToken = "";

      try {
        customToken =
          await auth.createCustomToken(
            user.uid,
          );
      } catch (tokenErr) {
        console.error(
          "createCustomToken failed:",
          tokenErr,
        );

        return res
          .status(500)
          .json({
            error:
              "Failed to create auth token.",
            details:
              tokenErr.message,
          });
      }

      /**
       * IMPORTANT:
       *
       * Do NOT create Organisation / WorkSpace / People here.
       *
       * At this point the user has only verified their email.
       * OrganisationId and WorkSpaceId are created later during
       * the Create Workspace onboarding step.
       *
       * Final Bantico structure:
       *
       * Organisation/{OrganisationId}
       *   /WorkSpace/{WorkSpaceId}
       *     /People/{personId}
       *
       * The owner person document should normally use:
       * personId = user.uid
       */

      return res.status(200).json({
        ok: true,
        customToken,
        uid: user.uid,
        email:
          user.email || email,
      });
    } catch (err) {
      console.error(
        "getAuthToken error:",
        err,
      );

      return res.status(500).json({
        error:
          "Failed to authenticate.",
        details: err.message,
      });
    }
  },
);

module.exports = {
  getAuthToken,
};
