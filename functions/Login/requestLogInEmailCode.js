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

const APP_URL = "https://app.bantico.com";

function clean(value) {
  return String(value ?? "").trim();
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function normalizeInternalPath(value) {
  const path = clean(value);

  if (!path) return "";
  if (!path.startsWith("/")) return "";
  if (path.startsWith("//")) return "";

  return path;
}

function buildInviteLoginUrl({
  email,
  code,
  next,
}) {
  const params = new URLSearchParams({
    email,
    code,
    next,
  });

  return `${APP_URL}/login/verify?${params.toString()}`;
}

const requestLogInEmailCode = onRequest(
  {
    region: "europe-west3",
    secrets: [RESEND_API_KEY],
    maxInstances: 10,
    invoker: "public",
    cors: true,
  },
  async (req, res) => {
    applyCors(res);

    if (handleOptions(req, res)) return;

    try {
      if (req.method !== "POST") {
        return res.status(405).json({
          error: "Method not allowed.",
        });
      }

      const body = getBody(req);

      const email = normalizeEmail(body.email || "");

      const authContext = clean(
        body.authContext || "login",
      ).toLowerCase();

      const isTeamInviteLogin =
        authContext === "team_invite";

      const next = normalizeInternalPath(
        body.next || "",
      );

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error: "Please enter a valid email address.",
        });
      }

      /*
       * Normal login:
       * - User must already exist.
       *
       * Team invite login:
       * - User may not exist yet.
       * - We still create a one-time login credential.
       * - getLoginAuthToken can create the Firebase Auth user after
       *   the verification link is opened.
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
          console.error(
            "getUserByEmail error:",
            err,
          );

          return res.status(500).json({
            error: "Failed to check account.",
          });
        }
      }

      /*
       * An invite login must preserve the original invite route so
       * /login/verify can send the user back to the invitation after
       * authentication.
       */
      if (
        isTeamInviteLogin &&
        !next.startsWith("/team/invite/")
      ) {
        return res.status(400).json({
          error: "Invite return path is missing.",
        });
      }

      const now = Date.now();

      const ref = db
        .collection("emailOtp")
        .doc(email);

      const snap = await ref.get();

      const prev = snap.exists
        ? snap.data()
        : null;

      if (
        prev?.lastSentAtMs &&
        now - prev.lastSentAtMs < 30_000
      ) {
        return res.status(429).json({
          error:
            "Please wait before requesting another email.",
        });
      }

      const resendApiKey =
        RESEND_API_KEY.value();

      if (!resendApiKey) {
        console.error(
          "RESEND_API_KEY is missing",
        );

        return res.status(500).json({
          error:
            "Email provider is not configured.",
        });
      }

      const code = generateCode();

      const expiresAtMs =
        now + 10 * 60 * 1000;

      /*
       * Save the one-time credential before sending the email.
       * The same getLoginAuthToken function can validate this code
       * whether the user types it or arrives through the magic link.
       */
      await ref.set(
        {
          email,
          code,
          authContext,
          next:
            isTeamInviteLogin
              ? next
              : "",
          expiresAtMs,
          lastSentAtMs: now,
          updatedAt: ts(),
          used: false,
        },
        {
          merge: true,
        },
      );

      const resend =
        new Resend(resendApiKey);

      /*
       * TEAM INVITE LOGIN
       *
       * This is the second email in the Lightfield-style flow:
       *
       * Workspace invitation
       *   -> Bantico login
       *   -> Check your inbox
       *   -> "Your login link for Bantico"
       *   -> Log in
       *   -> /login/verify
       *   -> original team invitation
       */
      if (isTeamInviteLogin) {
        const loginUrl =
          buildInviteLoginUrl({
            email,
            code,
            next,
          });

        const safeLoginUrl =
          escapeHtml(loginUrl);

        const { data, error } =
          await resend.emails.send({
            from:
              "Bantico <hello@bantico.com>",
            to: [email],
            subject:
              "Your login link for Bantico",
            html: `
              <!doctype html>
              <html>
                <body
                  style="
                    margin:0;
                    padding:0;
                    background:#ffffff;
                    color:#202020;
                    font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;
                  "
                >
                  <table
                    role="presentation"
                    width="100%"
                    cellspacing="0"
                    cellpadding="0"
                    border="0"
                    style="width:100%;background:#ffffff;"
                  >
                    <tr>
                      <td
                        align="center"
                        style="padding:72px 20px 48px;"
                      >
                        <table
                          role="presentation"
                          width="100%"
                          cellspacing="0"
                          cellpadding="0"
                          border="0"
                          style="width:100%;max-width:560px;"
                        >
                          <tr>
                            <td style="padding-bottom:34px;">
                              <img
                                src="https://app.bantico.com/Bantico_Logo.png?v=20260503"
                                width="40"
                                height="40"
                                alt="Bantico"
                                style="
                                  display:block;
                                  width:40px;
                                  height:40px;
                                  border:0;
                                  outline:none;
                                  text-decoration:none;
                                "
                              />
                            </td>
                          </tr>

                          <tr>
                            <td
                              style="
                                padding-bottom:12px;
                                color:#202020;
                                font-size:22px;
                                font-weight:500;
                                line-height:1.35;
                                letter-spacing:-0.02em;
                              "
                            >
                              Log in to Bantico
                            </td>
                          </tr>

                          <tr>
                            <td
                              style="
                                padding-bottom:26px;
                                color:#555555;
                                font-size:14px;
                                line-height:1.6;
                              "
                            >
                              Click the button below to verify your email and log in to Bantico.
                            </td>
                          </tr>

                          <tr>
                            <td style="padding-bottom:14px;">
                              <a
                                href="${safeLoginUrl}"
                                style="
                                  display:inline-block;
                                  min-width:142px;
                                  padding:10px 18px;
                                  border-radius:5px;
                                  background:#111111;
                                  color:#ffffff;
                                  font-size:14px;
                                  font-weight:500;
                                  line-height:20px;
                                  text-align:center;
                                  text-decoration:none;
                                "
                              >
                                Log in
                              </a>
                            </td>
                          </tr>

                          <tr>
                            <td
                              style="
                                padding-bottom:34px;
                                color:#999999;
                                font-size:12px;
                                line-height:1.5;
                              "
                            >
                              You can also copy this URL and paste it directly into your browser:
                              <br />
                              <span
                                style="
                                  color:#777777;
                                  word-break:break-all;
                                "
                              >
                                ${safeLoginUrl}
                              </span>
                            </td>
                          </tr>

                          <tr>
                            <td
                              style="
                                padding-top:22px;
                                border-top:1px solid #e9e9e9;
                                color:#999999;
                                font-size:12px;
                                line-height:1.6;
                              "
                            >
                              This login link expires in 10 minutes.
                            </td>
                          </tr>
                        </table>
                      </td>
                    </tr>
                  </table>
                </body>
              </html>
            `,
            text: `Log in to Bantico

Click the link below to verify your email and log in to Bantico.

${loginUrl}

This login link expires in 10 minutes.`,
          });

        if (error) {
          console.error(
            "Resend team invite login error:",
            error,
          );

          return res.status(500).json({
            error:
              "Failed to send login email.",
            details:
              error.message ||
              JSON.stringify(error),
          });
        }

        await ref.set(
          {
            resendId: data?.id || null,
            updatedAt: ts(),
          },
          {
            merge: true,
          },
        );

        return res.status(200).json({
          ok: true,
          authContext,
          mode: "magic_link",
        });
      }

      /*
       * NORMAL LOGIN
       *
       * Keep the existing 6-digit-code flow unchanged.
       */
      const title =
        "Log in to your account";

      const description =
        "Enter this 6-digit code in the original window to continue logging in.";

      const { data, error } =
        await resend.emails.send({
          from:
            "Bantico <hello@bantico.com>",
          to: [email],
          subject:
            "Your Bantico login code",
          html: `
            <div
              style="
                margin:0;
                padding:0;
                background:#ffffff;
                color:#111111;
                font-family:Arial,sans-serif;
              "
            >
              <div
                style="
                  max-width:560px;
                  margin:0 auto;
                  padding:36px 24px;
                "
              >
                <div style="margin-bottom:28px;">
                  <img
                    src="https://app.bantico.com/Bantico_Logo.png?v=20260503"
                    width="44"
                    height="44"
                    alt="Bantico"
                    style="
                      display:block;
                      width:44px;
                      height:44px;
                      border:0;
                      outline:none;
                      text-decoration:none;
                    "
                  />
                </div>

                <div
                  style="
                    margin-bottom:12px;
                    color:#111111;
                    font-size:26px;
                    font-weight:700;
                    line-height:1.25;
                  "
                >
                  ${title}
                </div>

                <div
                  style="
                    margin-bottom:22px;
                    color:#444444;
                    font-size:15px;
                    line-height:1.7;
                  "
                >
                  ${description}
                </div>

                <div
                  style="
                    margin:22px 0;
                    color:#111111;
                    font-size:42px;
                    font-weight:700;
                    letter-spacing:8px;
                  "
                >
                  ${code}
                </div>

                <div
                  style="
                    color:#777777;
                    font-size:14px;
                    line-height:1.6;
                  "
                >
                  Valid for 10 minutes. Do not share this code.
                </div>

                <p
                  style="
                    margin:28px 0 0;
                    color:#444444;
                    font-size:15px;
                    line-height:1.7;
                  "
                >
                  Elisabeth<br />
                  Bantico
                </p>
              </div>
            </div>
          `,
          text: `${title}

${description}

${code}

Valid for 10 minutes. Do not share this code.

Elisabeth
Bantico`,
        });

      if (error) {
        console.error(
          "Resend login code error:",
          error,
        );

        return res.status(500).json({
          error:
            "Failed to send login code.",
          details:
            error.message ||
            JSON.stringify(error),
        });
      }

      await ref.set(
        {
          resendId: data?.id || null,
          updatedAt: ts(),
        },
        {
          merge: true,
        },
      );

      return res.status(200).json({
        ok: true,
        authContext,
        mode: "code",
      });
    } catch (err) {
      console.error(
        "requestLogInEmailCode error:",
        err,
      );

      return res.status(500).json({
        error:
          "Failed to send login email.",
        details:
          err?.message ||
          String(err),
      });
    }
  },
);

module.exports = {
  requestLogInEmailCode,
};
