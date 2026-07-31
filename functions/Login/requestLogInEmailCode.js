const { onRequest } = require("firebase-functions/v2/https");
const { Resend } = require("resend");
const { defineSecret } = require("firebase-functions/params");
const {
  db,
  auth,
  applyCors,
  handleOptions,
  normalizeEmail,
  isValidEmail,
  generateCode,
  getBody,
  ts,
} = require("./shared");

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");

const requestLogInEmailCode = onRequest(
  {
    region: "europe-west3",
    secrets: [RESEND_API_KEY],
    maxInstances: 10,
    invoker: "public",
  },
  async (req, res) => {
    applyCors(req, res);
    if (handleOptions(req, res)) return;

    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed." });
      }

      const body = getBody(req);

      const email = normalizeEmail(body.email || "");
      const authContext = String(body.authContext || "login").trim();

      const isTeamInviteLogin = authContext === "team_invite";

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error: "Please enter a valid email address.",
        });
      }

      /**
       * Normal login:
       * - User must already exist.
       *
       * Team invite login:
       * - User may not exist yet.
       * - We still send the code.
       * - getLoginAuthToken will create the Firebase Auth user after code verification.
       */
      try {
        await auth.getUserByEmail(email);
      } catch (err) {
        if (err?.code === "auth/user-not-found") {
          if (!isTeamInviteLogin) {
            return res.status(404).json({
              error: "No account found for this email.",
            });
          }
        } else {
          console.error("getUserByEmail error:", err);
          return res.status(500).json({
            error: "Failed to check account.",
          });
        }
      }

      const now = Date.now();
      const ref = db.collection("emailOtp").doc(email);
      const snap = await ref.get();
      const prev = snap.exists ? snap.data() : null;

      if (prev?.lastSentAtMs && now - prev.lastSentAtMs < 30_000) {
        return res.status(429).json({
          error: "Please wait before requesting another code.",
        });
      }

      const resendApiKey = RESEND_API_KEY.value();

      if (!resendApiKey) {
        console.error("RESEND_API_KEY is missing");
        return res.status(500).json({
          error: "Email provider is not configured.",
        });
      }

      const code = generateCode();
      const resend = new Resend(resendApiKey);

      const subject = isTeamInviteLogin
        ? "Your Bantico invite login code"
        : "Your Bantico login code";

      const title = isTeamInviteLogin
        ? "Accept your Bantico invite"
        : "Log in to your account";

      const description = isTeamInviteLogin
        ? "Enter this 6-digit code in the original window to accept your invite."
        : "Enter this 6-digit code in the original window to continue logging in.";

      const { data, error } = await resend.emails.send({
        from: "Bantico <hello@bantico.com>",
        to: [email],
        subject,
        html: `
          <div style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:Arial,sans-serif;">
            <div style="max-width:560px;margin:0 auto;padding:36px 24px;">
              <div style="margin-bottom:28px;">
                <img
                  src="https://app.bantico.com/Bantico_Logo.png?v=20260503"
                  width="44"
                  height="44"
                  alt="Bantico"
                  style="display:block;border:0;outline:none;text-decoration:none;width:44px;height:44px;"
                />
              </div>

              <div style="font-size:26px;font-weight:700;line-height:1.25;margin-bottom:12px;color:#111111;">
                ${title}
              </div>

              <div style="font-size:15px;line-height:1.7;color:#444444;margin-bottom:22px;">
                ${description}
              </div>

              <div style="font-size:42px;font-weight:700;letter-spacing:8px;margin:22px 0;color:#111111;">
                ${code}
              </div>

              <div style="font-size:14px;color:#777777;line-height:1.6;">
                Valid for 5 minutes. Do not share this code.
              </div>

              <p style="margin:28px 0 0;font-size:15px;line-height:1.7;color:#444444;">
                Elisabeth<br />
                Bantico
              </p>
            </div>
          </div>
        `,
        text: `${title}

${description}

${code}

Valid for 5 minutes. Do not share this code.

Elisabeth
Bantico`,
      });

      if (error) {
        console.error("Resend error:", error);
        return res.status(500).json({
          error: "Failed to send login code.",
          details: error.message || JSON.stringify(error),
        });
      }

      await ref.set(
        {
          email,
          code,
          authContext,
          resendId: data?.id || null,
          expiresAtMs: now + 5 * 60 * 1000,
          lastSentAtMs: now,
          updatedAt: ts(),
          used: false,
        },
        { merge: true }
      );

      return res.status(200).json({
        ok: true,
        authContext,
      });
    } catch (err) {
      console.error("requestLogInEmailCode error:", err);
      return res.status(500).json({
        error: "Failed to send login code.",
        details: err?.message || String(err),
      });
    }
  }
);

module.exports = { requestLogInEmailCode };