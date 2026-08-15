const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { Resend } = require("resend");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  getAuth,
} = require("firebase-admin/auth");

const {
  getFirestore,
  FieldValue,
} = require("firebase-admin/firestore");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();
const auth = getAuth();

const RESEND_API_KEY = defineSecret("RESEND_API_KEY");

const APP_URL = "https://app.bantico.com";

function clean(value) {
  return String(value ?? "").trim();
}

function normalizeEmail(value) {
  return clean(value).toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    normalizeEmail(value),
  );
}

function generateCode() {
  return String(
    Math.floor(100000 + Math.random() * 900000),
  );
}

function getBody(req) {
  if (
    req.body &&
    typeof req.body === "object" &&
    !Buffer.isBuffer(req.body)
  ) {
    return req.body;
  }

  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }

  return {};
}

function normalizeInternalPath(value) {
  const path = clean(value);

  if (!path) return "";
  if (!path.startsWith("/")) return "";
  if (path.startsWith("//")) return "";

  return path;
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function parseTeamInviteNext(next) {
  try {
    const url = new URL(next, APP_URL);
    const parts = url.pathname
      .split("/")
      .filter(Boolean);

    if (
      parts[0] !== "team" ||
      parts[1] !== "invite"
    ) {
      return null;
    }

    const workspaceId = clean(parts[2]);
    const inviteId = clean(parts[3]);
    const organisationId = clean(
      url.searchParams.get("organisationId"),
    );
    const token = clean(
      url.searchParams.get("token"),
    );

    if (
      !organisationId ||
      !workspaceId ||
      !inviteId ||
      !token
    ) {
      return null;
    }

    return {
      organisationId,
      workspaceId,
      inviteId,
      token,
    };
  } catch {
    return null;
  }
}

function normalizeInviteRole(value) {
  const role = clean(value).toLowerCase();

  if (role === "admin") return "admin";

  if (
    role === "client" ||
    role === "viewer" ||
    role === "read_only"
  ) {
    return "client";
  }

  return "member";
}

function buildTeamSignupUrl({
  email,
  code,
  next,
  inviteRole,
}) {
  const params = new URLSearchParams({
    email,
    code,
    team_invite: "1",
    next,
  });

  if (inviteRole) {
    params.set(
      "invite_role",
      normalizeInviteRole(inviteRole),
    );
  }

  return `${APP_URL}/team-signup/create-profile?${params.toString()}`;
}

function sendError(
  res,
  status,
  stage,
  error,
) {
  const message =
    error instanceof Error
      ? error.message
      : clean(error) || "Unknown error.";

  console.error(
    `[requestLogInEmailCode] ${stage}`,
    error,
  );

  return res.status(status).json({
    ok: false,
    stage,
    error: message,
  });
}

const requestLogInEmailCode = onRequest(
  {
    region: "europe-west3",
    secrets: [RESEND_API_KEY],
    maxInstances: 10,
    timeoutSeconds: 60,
    invoker: "public",
    cors: true,
  },
  async (req, res) => {
    if (req.method === "OPTIONS") {
      return res.status(204).send("");
    }

    if (req.method !== "POST") {
      return res.status(405).json({
        ok: false,
        stage: "method",
        error: "Method not allowed.",
      });
    }

    const body = getBody(req);

    const email = normalizeEmail(
      body.email || "",
    );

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
        ok: false,
        stage: "validate_email",
        error: "Please enter a valid email address.",
      });
    }

    if (
      isTeamInviteLogin &&
      !next.startsWith("/team/invite/")
    ) {
      return res.status(400).json({
        ok: false,
        stage: "validate_invite_return_path",
        error: "Invite return path is missing.",
      });
    }

    try {
      await auth.getUserByEmail(email);
    } catch (error) {
      if (error?.code === "auth/user-not-found") {
        if (!isTeamInviteLogin) {
          return res.status(404).json({
            ok: false,
            stage: "account_not_found",
            error: "No account found for this email.",
          });
        }
      } else {
        return sendError(
          res,
          500,
          "check_firebase_user",
          error,
        );
      }
    }

    const now = Date.now();

    const otpRef = db
      .collection("emailOtp")
      .doc(email);

    let previousOtp = null;

    try {
      const otpSnapshot =
        await otpRef.get();

      previousOtp =
        otpSnapshot.exists
          ? otpSnapshot.data()
          : null;
    } catch (error) {
      return sendError(
        res,
        500,
        "read_email_otp",
        error,
      );
    }

    if (
      previousOtp?.lastSentAtMs &&
      now - Number(previousOtp.lastSentAtMs) < 30_000
    ) {
      return res.status(429).json({
        ok: false,
        stage: "rate_limit",
        error:
          "Please wait before requesting another email.",
      });
    }

    let resendApiKey = "";

    try {
      resendApiKey =
        RESEND_API_KEY.value();
    } catch (error) {
      return sendError(
        res,
        500,
        "read_resend_secret",
        error,
      );
    }

    if (!resendApiKey) {
      return res.status(500).json({
        ok: false,
        stage: "resend_secret_missing",
        error:
          "Email provider is not configured.",
      });
    }

    const code = generateCode();
    const expiresAtMs =
      now + 10 * 60 * 1000;

    try {
      await otpRef.set(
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
          updatedAt:
            FieldValue.serverTimestamp(),
          used: false,
        },
        {
          merge: true,
        },
      );
    } catch (error) {
      return sendError(
        res,
        500,
        "save_email_otp",
        error,
      );
    }

    const resend =
      new Resend(resendApiKey);

    if (isTeamInviteLogin) {
      let inviteRole = "member";

      const inviteContext =
        parseTeamInviteNext(next);

      if (inviteContext) {
        try {
          const inviteRef = db
            .collection("Organisation")
            .doc(inviteContext.organisationId)
            .collection("WorkSpace")
            .doc(inviteContext.workspaceId)
            .collection("TeamInvites")
            .doc(inviteContext.inviteId);

          const inviteSnap =
            await inviteRef.get();

          if (inviteSnap.exists) {
            const inviteData =
              inviteSnap.data() || {};

            const storedToken =
              clean(
                inviteData.inviteToken ||
                inviteData.token,
              );

            const invitedEmail =
              normalizeEmail(
                inviteData.invitedEmail ||
                inviteData.email,
              );

            if (
              (!storedToken ||
                storedToken ===
                  inviteContext.token) &&
              (!invitedEmail ||
                invitedEmail === email)
            ) {
              inviteRole =
                normalizeInviteRole(
                  inviteData.role,
                );
            }
          }
        } catch (error) {
          /*
           * Role is presentation data for the signup page.
           * Email delivery must not fail if this optional lookup fails.
           */
          console.error(
            "[requestLogInEmailCode] read_team_invite_role",
            error,
          );
        }
      }

      const signupUrl =
        buildTeamSignupUrl({
          email,
          code,
          next,
          inviteRole,
        });

      const safeSignupUrl =
        escapeHtml(signupUrl);

      let resendResult;

      try {
        resendResult =
          await resend.emails.send({
            from:
              "Bantico <hello@bantico.com>",
            to: [email],
            subject:
              "Your login link for Bantico",
            html: `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#fff;color:#202020;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;background:#fff;">
      <tr>
        <td align="center" style="padding:72px 20px 48px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;">
            <tr>
              <td style="padding-bottom:34px;color:#181925;font-size:20px;font-weight:600;letter-spacing:-0.02em;">
                Bantico
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:12px;color:#202020;font-size:22px;font-weight:500;line-height:1.35;letter-spacing:-0.02em;">
                Log in to Bantico
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:26px;color:#555;font-size:14px;line-height:1.6;">
                Click the button below to continue setting up your Bantico profile.
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:14px;">
                <a href="${safeSignupUrl}" style="display:inline-block;min-width:142px;padding:10px 18px;border-radius:5px;background:#111;color:#fff;font-size:14px;font-weight:500;line-height:20px;text-align:center;text-decoration:none;">
                  Continue to Bantico
                </a>
              </td>
            </tr>
            <tr>
              <td style="padding-bottom:34px;color:#999;font-size:12px;line-height:1.5;">
                You can also copy this URL and paste it directly into your browser:
                <br />
                <span style="color:#777;word-break:break-all;">
                  ${safeSignupUrl}
                </span>
              </td>
            </tr>
            <tr>
              <td style="padding-top:22px;border-top:1px solid #e9e9e9;color:#999;font-size:12px;line-height:1.6;">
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
            text:
`Log in to Bantico

Click the link below to verify your email and log in to Bantico.

${signupUrl}

This login link expires in 10 minutes.`,
          });
      } catch (error) {
        return sendError(
          res,
          500,
          "resend_invite_login_request",
          error,
        );
      }

      if (resendResult?.error) {
        return res.status(500).json({
          ok: false,
          stage:
            "resend_invite_login_response",
          error:
            resendResult.error.message ||
            JSON.stringify(
              resendResult.error,
            ),
        });
      }

      try {
        await otpRef.set(
          {
            resendId:
              resendResult?.data?.id ||
              null,
            emailedAt:
              FieldValue.serverTimestamp(),
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );
      } catch (error) {
        console.error(
          "[requestLogInEmailCode] save_invite_email_metadata",
          error,
        );
      }

      return res.status(200).json({
        ok: true,
        authContext,
        mode: "magic_link",
      });
    }

    const title =
      "Log in to your account";

    const description =
      "Enter this 6-digit code in the original window to continue logging in.";

    let resendResult;

    try {
      resendResult =
        await resend.emails.send({
          from:
            "Bantico <hello@bantico.com>",
          to: [email],
          subject:
            "Your Bantico login code",
          html: `
<div style="margin:0;padding:0;background:#fff;color:#111;font-family:Arial,sans-serif;">
  <div style="max-width:560px;margin:0 auto;padding:36px 24px;">
    <div style="margin-bottom:28px;color:#181925;font-size:20px;font-weight:600;">
      Bantico
    </div>
    <div style="margin-bottom:12px;color:#111;font-size:26px;font-weight:700;line-height:1.25;">
      ${title}
    </div>
    <div style="margin-bottom:22px;color:#444;font-size:15px;line-height:1.7;">
      ${description}
    </div>
    <div style="margin:22px 0;color:#111;font-size:42px;font-weight:700;letter-spacing:8px;">
      ${code}
    </div>
    <div style="color:#777;font-size:14px;line-height:1.6;">
      Valid for 10 minutes. Do not share this code.
    </div>
    <p style="margin:28px 0 0;color:#444;font-size:15px;line-height:1.7;">
      Elisabeth<br />
      Bantico
    </p>
  </div>
</div>
          `,
          text:
`${title}

${description}

${code}

Valid for 10 minutes. Do not share this code.

Elisabeth
Bantico`,
        });
    } catch (error) {
      return sendError(
        res,
        500,
        "resend_login_code_request",
        error,
      );
    }

    if (resendResult?.error) {
      return res.status(500).json({
        ok: false,
        stage:
          "resend_login_code_response",
        error:
          resendResult.error.message ||
          JSON.stringify(
            resendResult.error,
          ),
      });
    }

    try {
      await otpRef.set(
        {
          resendId:
            resendResult?.data?.id ||
            null,
          emailedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );
    } catch (error) {
      console.error(
        "[requestLogInEmailCode] save_login_email_metadata",
        error,
      );
    }

    return res.status(200).json({
      ok: true,
      authContext,
      mode: "code",
    });
  },
);

module.exports = {
  requestLogInEmailCode,
};
