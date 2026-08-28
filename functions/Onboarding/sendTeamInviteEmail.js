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
const LOGO_URL = `${APP_URL}/Bantico_Logo.png`;
const INVITE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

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

function normalizeRole(value) {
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

function roleLabel(role) {
  if (role === "admin") return "Admin";
  if (role === "client") return "Viewer";
  return "Member";
}

function normalizeAccessScope(value) {
  return clean(value) === "specific_projects"
    ? "specific_projects"
    : "all_projects";
}

function getProjectIds(value) {
  if (!Array.isArray(value)) return [];

  return value
    .map(String)
    .map(clean)
    .filter(Boolean);
}

function getBearerToken(req) {
  const authorization = clean(
    req.headers.authorization,
  );

  return authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
}

function escapeHtml(value) {
  return clean(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}


function makeInviteId(email) {
  return Buffer.from(
    normalizeEmail(email),
  )
    .toString("base64url")
    .slice(0, 120);
}

function makeInviteToken() {
  return `${Date.now()}-${Math.random()
    .toString(36)
    .slice(2, 14)}`;
}

function generateLoginCode() {
  return String(
    Math.floor(
      100000 +
        Math.random() * 900000,
    ),
  );
}

function buildInviteNextPath({
  organisationId,
  workspaceId,
  inviteId,
  inviteToken,
  inviteeEmail,
}) {
  const inviteParams =
    new URLSearchParams({
      organisationId,
      token: inviteToken,
      login_hint: inviteeEmail,
    });

  return `/team/invite/${encodeURIComponent(
    workspaceId,
  )}/${encodeURIComponent(
    inviteId,
  )}?${inviteParams.toString()}`;
}

function buildInviteUrl({
  inviteeEmail,
  loginCode,
  next,
  role,
}) {
  const signupParams =
    new URLSearchParams({
      email: inviteeEmail,
      code: loginCode,
      team_invite: "1",
      next,
      invite_role:
        normalizeRole(role),
    });

  return `${APP_URL}/team-signup/create-profile?${signupParams.toString()}`;
}

function inviteEmailHtml({
  inviterName,
  workspaceName,
  invitedEmail,
  role,
  inviteUrl,
}) {
  const safeInviter =
    escapeHtml(inviterName);

  const safeWorkspace =
    escapeHtml(workspaceName);

  const safeEmail =
    escapeHtml(invitedEmail);

  const safeRole =
    escapeHtml(roleLabel(role));

  const safeUrl =
    escapeHtml(inviteUrl);

  return `
<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#fff;color:#202020;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
      <tr>
        <td align="center" style="padding:72px 20px 48px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
            <tr>
              <td style="padding-bottom:34px;">
                <img
                  src="${LOGO_URL}"
                  width="32"
                  height="32"
                  alt="Bantico"
                  style="display:block;border:0;outline:none;text-decoration:none;width:32px!important;height:32px!important;min-width:32px!important;min-height:32px!important;max-width:32px!important;max-height:32px!important;"
                />
              </td>
            </tr>

            <tr>
              <td style="padding-bottom:12px;font-size:22px;font-weight:500;line-height:1.4;letter-spacing:-0.02em;">
                ${safeInviter} invited you to join the ${safeWorkspace} workspace in Bantico.
              </td>
            </tr>

            <tr>
              <td style="padding-bottom:26px;color:#555;font-size:14px;line-height:1.65;">
                You’ve been invited as
                <strong style="font-weight:500;color:#303030;">${safeRole}</strong>.
                This invitation was sent to
                <strong style="font-weight:500;color:#303030;">${safeEmail}</strong>.
                To accept your invitation, click the button below.
                This invitation expires in 7 days.
              </td>
            </tr>

            <tr>
              <td style="padding-bottom:38px;">
                <a
                  href="${safeUrl}"
                  style="display:inline-block;min-width:142px;padding:10px 18px;border-radius:5px;background:#111;color:#fff;font-size:14px;font-weight:500;text-align:center;text-decoration:none;"
                >
                  Join Workspace
                </a>
              </td>
            </tr>

            <tr>
              <td style="padding-top:22px;border-top:1px solid #e9e9e9;color:#999;font-size:12px;line-height:1.6;">
                You received this email because ${safeInviter} invited you to a workspace on Bantico.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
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
      : clean(error) ||
        "Unknown error.";

  console.error(
    `[sendTeamInviteEmail] ${stage}`,
    error,
  );

  return res.status(status).json({
    ok: false,
    stage,
    error: message,
  });
}

const sendTeamInviteEmail =
  onRequest(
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
        return res
          .status(204)
          .send("");
      }

      if (req.method !== "POST") {
        return res
          .status(405)
          .json({
            ok: false,
            stage: "method",
            error:
              "Method not allowed.",
          });
      }

      const body =
        req.body &&
        typeof req.body === "object"
          ? req.body
          : {};

      const organisationId =
        clean(
          body.organisationId ||
            body.organizationId,
        );

      const workspaceId =
        clean(
          body.workspaceId ||
            body.workSpaceId,
        );

      const email =
        normalizeEmail(
          body.email ||
            body.invitedEmail,
        );

      if (
        !organisationId ||
        !workspaceId
      ) {
        return res
          .status(400)
          .json({
            ok: false,
            stage:
              "validate_workspace",
            error:
              "organisationId and workspaceId are required.",
          });
      }

      if (!isValidEmail(email)) {
        return res
          .status(400)
          .json({
            ok: false,
            stage:
              "validate_email",
            error:
              "Please enter a valid email address.",
          });
      }

      let decoded;

      try {
        const token =
          getBearerToken(req);

        if (!token) {
          return res
            .status(401)
            .json({
              ok: false,
              stage: "auth",
              error:
                "Missing auth token.",
            });
        }

        decoded =
          await auth.verifyIdToken(
            token,
          );
      } catch (error) {
        return sendError(
          res,
          401,
          "verify_auth_token",
          error,
        );
      }

      const workspaceRef =
        db
          .collection(
            "Organisation",
          )
          .doc(organisationId)
          .collection(
            "WorkSpace",
          )
          .doc(workspaceId);

      let workspaceSnapshot;
      let senderSnapshot;

      try {
        [
          workspaceSnapshot,
          senderSnapshot,
        ] = await Promise.all([
          workspaceRef.get(),
          workspaceRef
            .collection("People")
            .doc(decoded.uid)
            .get(),
        ]);
      } catch (error) {
        return sendError(
          res,
          500,
          "read_workspace",
          error,
        );
      }

      if (
        !workspaceSnapshot.exists
      ) {
        return res
          .status(404)
          .json({
            ok: false,
            stage:
              "workspace_not_found",
            error:
              "Workspace not found.",
          });
      }

      if (!senderSnapshot.exists) {
        return res
          .status(403)
          .json({
            ok: false,
            stage:
              "sender_not_in_people",
            error:
              "Your account is not a member of this workspace.",
          });
      }

      const workspace =
        workspaceSnapshot.data() ||
        {};

      const sender =
        senderSnapshot.data() ||
        {};

      const senderRole =
        clean(
          sender.role,
        ).toLowerCase();

      const canInvite =
        sender.isOwner === true ||
        senderRole === "owner" ||
        senderRole === "admin";

      if (!canInvite) {
        return res
          .status(403)
          .json({
            ok: false,
            stage:
              "invite_permission",
            error:
              "You do not have permission to invite workspace members.",
          });
      }

      try {
        const existingMember =
          await workspaceRef
            .collection("People")
            .where(
              "email",
              "==",
              email,
            )
            .limit(1)
            .get();

        if (
          !existingMember.empty
        ) {
          const member =
            existingMember
              .docs[0]
              .data() || {};

          const status =
            clean(
              member.status ||
                "active",
            ).toLowerCase();

          if (
            ![
              "inactive",
              "removed",
              "deleted",
              "disabled",
            ].includes(status)
          ) {
            return res
              .status(409)
              .json({
                ok: false,
                stage:
                  "already_member",
                error:
                  "This person is already a member of the workspace.",
              });
          }
        }
      } catch (error) {
        return sendError(
          res,
          500,
          "check_existing_member",
          error,
        );
      }

      const role =
        normalizeRole(
          body.role,
        );

      const accessScope =
        normalizeAccessScope(
          body.accessScope,
        );

      const projectIds =
        accessScope ===
        "specific_projects"
          ? getProjectIds(
              body.projectIds,
            )
          : [];

      if (
        accessScope ===
          "specific_projects" &&
        projectIds.length === 0
      ) {
        return res
          .status(400)
          .json({
            ok: false,
            stage:
              "project_access",
            error:
              "Select at least one project.",
          });
      }

      const inviteId =
        clean(body.inviteId) ||
        makeInviteId(email);

      /*
       * Requested token is used for a brand-new invite. If this email already
       * has a pending invite document, we preserve its existing token below so
       * previously delivered invite/login links do not suddenly become stale.
       */
      const requestedInviteToken =
        clean(
          body.inviteToken ||
            body.token,
        ) ||
        makeInviteToken();

      let inviteToken =
        requestedInviteToken;

      let inviteUrl = "";
      let inviteNext = "";
      let inviteLoginCode = "";

      const inviterName =
        clean(sender.fullName) ||
        clean(sender.name) ||
        clean(decoded.name) ||
        normalizeEmail(
          decoded.email,
        ) ||
        "A Bantico teammate";

      const workspaceName =
        clean(
          workspace.workspaceName,
        ) ||
        clean(
          workspace.name,
        ) ||
        clean(
          sender.workspaceName,
        ) ||
        "Bantico";

      const inviteRef =
        workspaceRef
          .collection(
            "TeamInvites",
          )
          .doc(inviteId);

      try {
        const previous =
          await inviteRef.get();

        if (previous.exists) {
          const previousData =
            previous.data() || {};

          const previousStatus =
            clean(
              previousData.status ||
                "pending",
            ).toLowerCase();

          const previousToken =
            clean(
              previousData.inviteToken ||
                previousData.token,
            );

          /*
           * Resending/recreating the same still-pending invitation should NOT
           * rotate the token. Otherwise an invite email can become invalid
           * while the invitee is already completing the login flow.
           */
          if (
            previousToken &&
            [
              "pending",
              "active",
              "accepted",
            ].includes(
              previousStatus,
            )
          ) {
            inviteToken =
              previousToken;
          }
        }

        inviteNext =
          buildInviteNextPath({
            organisationId,
            workspaceId,
            inviteId,
            inviteToken,
            inviteeEmail:
              email,
          });

        const otpRef =
          db
            .collection("emailOtp")
            .doc(email);

        const previousOtpSnapshot =
          await otpRef.get();

        const previousOtp =
          previousOtpSnapshot.exists
            ? previousOtpSnapshot.data() || {}
            : {};

        const previousCode =
          clean(previousOtp.code);

        const canReuseInviteCode =
          previousOtp.authContext ===
            "team_invite" &&
          previousOtp.next ===
            inviteNext &&
          previousOtp.used !== true &&
          /^\d{6}$/.test(
            previousCode,
          ) &&
          Number(
            previousOtp.expiresAtMs ||
              0,
          ) > Date.now();

        inviteLoginCode =
          canReuseInviteCode
            ? previousCode
            : generateLoginCode();

        const inviteExpiresAtMs =
          Date.now() +
          INVITE_EXPIRY_MS;

        await otpRef.set(
          {
            email,
            code:
              inviteLoginCode,
            authContext:
              "team_invite",
            next:
              inviteNext,
            expiresAtMs:
              inviteExpiresAtMs,
            lastSentAtMs:
              Date.now(),
            updatedAt:
              FieldValue
                .serverTimestamp(),
            used: false,
          },
          {
            merge: true,
          },
        );

        inviteUrl =
          buildInviteUrl({
            inviteeEmail:
              email,
            loginCode:
              inviteLoginCode,
            next:
              inviteNext,
            role,
          });

        const payload = {
          id: inviteId,
          organisationId,
          workspaceId,

          email,
          invitedEmail: email,

          fullName:
            clean(
              body.fullName ||
                body.name,
            ) || email,

          name:
            clean(
              body.fullName ||
                body.name,
            ) || email,

          role,
          status: "pending",

          accessScope,
          projectIds,

          inviteToken,
          inviteUrl,

          invitedBy:
            decoded.uid,
          invitedByName:
            inviterName,

          expiresAtMs:
            inviteExpiresAtMs,

          updatedAt:
            FieldValue
              .serverTimestamp(),
        };

        if (!previous.exists) {
          payload.createdAt =
            FieldValue
              .serverTimestamp();
        }

        await inviteRef.set(
          payload,
          {
            merge: true,
          },
        );
      } catch (error) {
        return sendError(
          res,
          500,
          "save_invite",
          error,
        );
      }

      let resendApiKey;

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
        return res
          .status(500)
          .json({
            ok: false,
            stage:
              "resend_secret_missing",
            error:
              "RESEND_API_KEY is missing.",
          });
      }

      let resendResult;

      try {
        const resend =
          new Resend(
            resendApiKey,
          );

        /*
         * The Next.js public folder is NOT bundled into Firebase Functions.
         *
         * So we fetch the deployed public image ourselves:
         *   public/Bantico_Logo.png
         *   -> https://app.bantico.com/Bantico_Logo.png
         *
         * If that fetch succeeds, the PNG is embedded into the email with CID.
         * If it fails for any reason, the email still sends with a text Bantico
         * header. A logo problem must never block a team invitation.
         */
        const emailPayload = {
          from:
            "Bantico <hello@bantico.com>",

          to: [email],

          subject:
            `You've been invited to join the ${workspaceName} workspace on Bantico`,

          html:
            inviteEmailHtml({
              inviterName,
              workspaceName,
              invitedEmail:
                email,
              role,
              inviteUrl,
            }),

          text:
`${inviterName} invited you to join the ${workspaceName} workspace in Bantico.

You have been invited as ${roleLabel(role)}.

Join Workspace:
${inviteUrl}

This invitation expires in 7 days.`,
        };

        resendResult =
          await resend.emails.send(
            emailPayload,
          );
      } catch (error) {
        return sendError(
          res,
          500,
          "resend_request",
          error,
        );
      }

      if (resendResult?.error) {
        return res
          .status(500)
          .json({
            ok: false,
            stage:
              "resend_response",
            error:
              resendResult.error
                .message ||
              JSON.stringify(
                resendResult.error,
              ),
          });
      }

      try {
        await inviteRef.set(
          {
            resendId:
              resendResult?.data
                ?.id ||
              null,

            emailedAt:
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
      } catch (error) {
        // Email was sent. Do not turn success into failure
        // only because metadata persistence failed.
        console.error(
          "[sendTeamInviteEmail] save_email_metadata",
          error,
        );
      }

      console.log(
        "[sendTeamInviteEmail] success",
        {
          organisationId,
          workspaceId,
          inviteId,
          email,
          role,
          invitedBy:
            decoded.uid,
        },
      );

      return res
        .status(200)
        .json({
          ok: true,

          organisationId,
          workspaceId,

          inviteId,
          inviteToken,
          inviteUrl,
          inviteNext,
          inviteFlow:
            "direct_team_signup",

          email,
          role,
        });
    },
  );

module.exports = {
  sendTeamInviteEmail,
};
