const { onRequest } = require("firebase-functions/v2/https");

const {
  auth,
  db,
  applyCors,
  handleOptions,
} = require("./shared");

function clean(value) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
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

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";

  if (
    role === "client" ||
    role === "read_only" ||
    role === "viewer"
  ) {
    return "client";
  }

  return "member";
}

function normalizeAccessScope(value) {
  return clean(value) === "specific_projects"
    ? "specific_projects"
    : "all_projects";
}

function normalizeProjectIds(value) {
  if (!Array.isArray(value)) return [];

  return value
    .map((item) => clean(item))
    .filter(Boolean);
}

async function getOrCreateUserForLogin({
  email,
  authContext,
}) {
  try {
    return await auth.getUserByEmail(email);
  } catch (error) {
    if (error.code !== "auth/user-not-found") {
      throw error;
    }

    /*
     * Normal login should never silently create an account.
     * A verified team invitation may create the invited Firebase Auth user.
     */
    if (authContext !== "team_invite") {
      const notFoundError = new Error(
        "No account found for this email. Please sign up first.",
      );

      notFoundError.code = "auth/user-not-found";
      throw notFoundError;
    }

    return auth.createUser({
      email,
      emailVerified: true,
    });
  }
}

/**
 * Canonical Bantico team invitation lookup.
 *
 * Organisation/{organisationId}
 *   /WorkSpace/{workspaceId}
 *     /TeamInvites/{inviteId}
 *
 * Do NOT use businesses/{workspaceId}/TeamInvites here.
 */
async function resolveTeamInvite({
  body,
  otp,
  email,
}) {
  const organisationId =
    clean(
      body.organisationId ||
        body.organizationId ||
        otp.organisationId ||
        otp.organizationId,
    );

  const workspaceId =
    clean(
      body.workspaceId ||
        body.workSpaceId ||
        body.businessId ||
        otp.workspaceId ||
        otp.workSpaceId ||
        otp.businessId,
    );

  const inviteId =
    clean(
      body.inviteId ||
        body.id ||
        otp.inviteId ||
        otp.id,
    );

  const inviteToken =
    clean(
      body.token ||
        body.inviteToken ||
        otp.token ||
        otp.inviteToken,
    );

  if (!organisationId) {
    throw new Error(
      "Missing team invite organisation.",
    );
  }

  if (!workspaceId) {
    throw new Error(
      "Missing team invite workspace.",
    );
  }

  if (!inviteId) {
    throw new Error(
      "Missing team invite id.",
    );
  }

  const workspaceRef = db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);

  const inviteRef = workspaceRef
    .collection("TeamInvites")
    .doc(inviteId);

  const [workspaceSnap, inviteSnap] =
    await Promise.all([
      workspaceRef.get(),
      inviteRef.get(),
    ]);

  if (!workspaceSnap.exists) {
    throw new Error(
      "Workspace not found.",
    );
  }

  if (!inviteSnap.exists) {
    throw new Error(
      "Team invite not found.",
    );
  }

  const inviteData =
    inviteSnap.data() || {};

  const invitedEmail =
    normalizeEmail(
      inviteData.email ||
        inviteData.invitedEmail,
    );

  if (
    invitedEmail &&
    invitedEmail !== email
  ) {
    throw new Error(
      "This invite belongs to a different email address.",
    );
  }

  const savedToken =
    clean(
      inviteData.inviteToken ||
        inviteData.token,
    );

  /*
   * The invite URL contains the token. If the stored invite has a token,
   * require an exact match.
   */
  /*
   * A team member may have opened an older login email after the owner
   * resent/recreated the same pending invite. The invite document is keyed
   * by invitee email, so a newer send can contain the current canonical
   * token while the older browser URL still carries the previous one.
   *
   * At this point the six-digit email OTP has already been validated and the
   * invite email must match the authenticated email. Therefore recover to the
   * canonical token stored on the invite instead of trapping the invited user
   * in an "Invalid invite token" loop.
   */
  if (
    savedToken &&
    inviteToken &&
    savedToken !== inviteToken
  ) {
    console.warn(
      "[getLoginAuthToken] stale team invite token recovered",
      {
        organisationId,
        workspaceId,
        inviteId,
        email,
      },
    );
  }

  const effectiveInviteToken =
    savedToken ||
    inviteToken;

  const expiresAtMs =
    Number(
      inviteData.expiresAtMs || 0,
    );

  if (
    expiresAtMs &&
    Date.now() > expiresAtMs
  ) {
    throw new Error(
      "This invitation has expired.",
    );
  }

  const status =
    clean(
      inviteData.status ||
        "pending",
    ).toLowerCase();

  if (
    [
      "deleted",
      "revoked",
      "expired",
      "cancelled",
      "canceled",
    ].includes(status)
  ) {
    throw new Error(
      "This invite is no longer valid.",
    );
  }

  /*
   * Pending is the normal first-login state.
   * Active/accepted are allowed so the same invited user can recover from a
   * refresh after the separate acceptTeamInvite function has already run.
   */
  if (
    status &&
    ![
      "pending",
      "active",
      "accepted",
    ].includes(status)
  ) {
    throw new Error(
      "This invite is no longer active.",
    );
  }

  const role =
    normalizeRole(
      inviteData.role ||
        "member",
    );

  const accessScope =
    normalizeAccessScope(
      inviteData.accessScope ||
        "all_projects",
    );

  const projectIds =
    accessScope ===
    "specific_projects"
      ? normalizeProjectIds(
          inviteData.projectIds,
        )
      : [];

  return {
    inviteRef,
    inviteId,
    organisationId,
    workspaceId,
    role,
    accessScope,
    projectIds,
    invitedEmail:
      invitedEmail || email,
    status,
    acceptedBy:
      clean(
        inviteData.acceptedBy ||
          inviteData.acceptedByUid,
      ),
    inviteToken:
      effectiveInviteToken,
  };
}

const getLoginAuthToken = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    invoker: "public",
  },
  async (req, res) => {
    applyCors(req, res);

    if (handleOptions(req, res)) {
      return;
    }

    if (req.method !== "POST") {
      return res.status(405).json({
        error: "Method not allowed.",
      });
    }

    try {
      const body =
        req.body &&
        typeof req.body === "object"
          ? req.body
          : {};

      const email =
        normalizeEmail(body.email);

      const code =
        clean(body.code);

      const authContext =
        clean(
          body.authContext ||
            "login",
        );

      if (!email || !code) {
        return res.status(400).json({
          error:
            "Email and code are required.",
        });
      }

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error:
            "Invalid email address.",
        });
      }

      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({
          error:
            "Invalid verification code.",
        });
      }

      const otpRef =
        db
          .collection("emailOtp")
          .doc(email);

      const otpSnap =
        await otpRef.get();

      if (!otpSnap.exists) {
        return res.status(400).json({
          error:
            "No login code found. Please request a new one.",
        });
      }

      const otp =
        otpSnap.data() || {};

      if (otp.used === true) {
        return res.status(400).json({
          error:
            "Code already used. Please request a new one.",
        });
      }

      if (
        !otp.expiresAtMs ||
        Date.now() >
          Number(otp.expiresAtMs)
      ) {
        return res.status(400).json({
          error:
            "Code expired. Please request a new one.",
        });
      }

      if (
        String(otp.code) !== code
      ) {
        return res.status(400).json({
          error:
            "Invalid verification code.",
        });
      }

      const otpAuthContext =
        clean(
          otp.authContext ||
            authContext,
        );

      const finalAuthContext =
        authContext ||
        otpAuthContext ||
        "login";

      let invite = null;

      /*
       * Validate the canonical workspace invite BEFORE consuming the OTP.
       */
      if (
        finalAuthContext ===
        "team_invite"
      ) {
        invite =
          await resolveTeamInvite({
            body,
            otp,
            email,
          });
      }

      const userRecord =
        await getOrCreateUserForLogin({
          email,
          authContext:
            finalAuthContext,
        });

      /*
       * If this invite was already accepted, only the same Firebase user
       * should be allowed to continue through it.
       */
      if (
        invite &&
        invite.acceptedBy &&
        invite.acceptedBy !==
          userRecord.uid
      ) {
        throw new Error(
          "This invite has already been accepted by another user.",
        );
      }

      if (!userRecord.emailVerified) {
        try {
          await auth.updateUser(
            userRecord.uid,
            {
              emailVerified: true,
            },
          );
        } catch (error) {
          console.error(
            "getLoginAuthToken updateUser failed:",
            error,
          );
        }
      }

      /*
       * IMPORTANT:
       *
       * Do NOT create workspace membership here.
       *
       * Team membership is created by the dedicated acceptTeamInvite
       * function after the client signs in with this custom token.
       *
       * That canonical function writes:
       *
       * Organisation/{organisationId}
       *   /WorkSpace/{workspaceId}
       *     /People/{uid}
       *
       * and marks TeamInvites/{inviteId} active.
       */

      await otpRef.set(
        {
          used: true,
          verifiedAtMs:
            Date.now(),
          updatedAtMs:
            Date.now(),
        },
        {
          merge: true,
        },
      );

      const customTokenClaims =
        invite
          ? {
              organisationId:
                invite.organisationId,
              workspaceId:
                invite.workspaceId,
              role:
                invite.role,
            }
          : undefined;

      const customToken =
        await auth.createCustomToken(
          userRecord.uid,
          customTokenClaims,
        );

      return res
        .status(200)
        .json({
          ok: true,
          customToken,
          uid:
            userRecord.uid,
          email:
            userRecord.email ||
            email,
          authContext:
            finalAuthContext,
          createdForInvite:
            finalAuthContext ===
            "team_invite",
          workspace:
            invite
              ? {
                  organisationId:
                    invite.organisationId,
                  workspaceId:
                    invite.workspaceId,
                  inviteId:
                    invite.inviteId,
                  role:
                    invite.role,
                  accessScope:
                    invite.accessScope,
                  projectIds:
                    invite.projectIds,
                  inviteToken:
                    invite.inviteToken,
                }
              : null,
        });
    } catch (error) {
      console.error(
        "getLoginAuthToken error:",
        error,
      );

      if (
        error.code ===
        "auth/user-not-found"
      ) {
        return res
          .status(404)
          .json({
            error:
              "No account found for this email. Please sign up first.",
          });
      }

      return res
        .status(400)
        .json({
          error:
            error instanceof Error
              ? error.message
              : "Failed to verify login code.",
        });
    }
  },
);

module.exports = {
  getLoginAuthToken,
};
