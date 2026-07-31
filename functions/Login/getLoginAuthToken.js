const { onRequest } = require("firebase-functions/v2/https");
const { FieldValue } = require("firebase-admin/firestore");
const { db, auth, applyCors, handleOptions } = require("./shared");

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
}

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

function normalizeRole(value) {
  const role = clean(value).toLowerCase();

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "client" || role === "read_only") return "client";

  return "member";
}

function normalizeAccessScope(value) {
  return clean(value) === "specific_projects"
    ? "specific_projects"
    : "all_projects";
}

function normalizeProjectIds(value) {
  if (!Array.isArray(value)) return [];

  return value.map((item) => clean(item)).filter(Boolean);
}

async function getOrCreateUserForLogin({ email, authContext }) {
  try {
    return await auth.getUserByEmail(email);
  } catch (err) {
    if (err.code !== "auth/user-not-found") {
      throw err;
    }

    /**
     * Normal login should NOT create a new user.
     * Team invite login MAY create a Firebase Auth user.
     */
    if (authContext !== "team_invite") {
      const notFoundError = new Error(
        "No account found for this email. Please sign up first."
      );
      notFoundError.code = "auth/user-not-found";
      throw notFoundError;
    }

    return await auth.createUser({
      email,
      emailVerified: true,
    });
  }
}

async function findInviteByEmail({ email, businessId }) {
  if (!email || !businessId) return null;

  const snap = await db
    .collection("businesses")
    .doc(businessId)
    .collection("TeamInvites")
    .where("email", "==", email)
    .limit(5)
    .get();

  const fallbackSnap = snap.empty
    ? await db
        .collection("businesses")
        .doc(businessId)
        .collection("TeamInvites")
        .where("invitedEmail", "==", email)
        .limit(5)
        .get()
    : null;

  const docs = snap.empty && fallbackSnap ? fallbackSnap.docs : snap.docs;

  const inviteDoc =
    docs.find((docSnap) => {
      const data = docSnap.data() || {};
      const status = clean(data.status).toLowerCase();

      return status !== "active" && status !== "accepted" && status !== "deleted";
    }) || docs[0];

  if (!inviteDoc) return null;

  return {
    ref: inviteDoc.ref,
    id: inviteDoc.id,
    data: inviteDoc.data() || {},
  };
}

async function resolveTeamInvite({ body, otp, email }) {
  const bodyBusinessId =
    clean(body.businessId) || clean(body.ownerUid) || clean(body.workspaceId);

  const otpBusinessId =
    clean(otp.businessId) || clean(otp.ownerUid) || clean(otp.workspaceId);

  const businessId = bodyBusinessId || otpBusinessId;

  const inviteId = clean(body.inviteId) || clean(otp.inviteId);
  const inviteToken = clean(body.inviteToken) || clean(otp.inviteToken);

  if (!businessId) {
    throw new Error("Missing team invite workspace.");
  }

  let invite = null;

  if (inviteId) {
    const inviteRef = db
      .collection("businesses")
      .doc(businessId)
      .collection("TeamInvites")
      .doc(inviteId);

    const inviteSnap = await inviteRef.get();

    if (inviteSnap.exists) {
      invite = {
        ref: inviteRef,
        id: inviteSnap.id,
        data: inviteSnap.data() || {},
      };
    }
  }

  if (!invite) {
    invite = await findInviteByEmail({
      email,
      businessId,
    });
  }

  if (!invite) {
    throw new Error("Team invite not found.");
  }

  const inviteData = invite.data || {};
  const invitedEmail = normalizeEmail(inviteData.email || inviteData.invitedEmail);

  if (invitedEmail && invitedEmail !== email) {
    throw new Error("This invite belongs to a different email address.");
  }

  const savedToken = clean(inviteData.inviteToken || inviteData.token);

  if (savedToken && inviteToken && savedToken !== inviteToken) {
    throw new Error("Invalid invite token.");
  }

  const status = clean(inviteData.status).toLowerCase();

  if (status === "deleted" || status === "revoked" || status === "expired") {
    throw new Error("This invite is no longer valid.");
  }

  const ownerUid =
    clean(inviteData.ownerUid) || clean(inviteData.businessId) || businessId;

  const role = normalizeRole(inviteData.role);
  const accessScope = normalizeAccessScope(inviteData.accessScope);
  const projectIds = normalizeProjectIds(inviteData.projectIds);

  return {
    inviteRef: invite.ref,
    inviteId: invite.id,
    businessId,
    ownerUid,
    role,
    accessScope,
    projectIds,
    fullName: clean(inviteData.fullName || inviteData.name),
    name: clean(inviteData.name || inviteData.fullName),
    email,
  };
}

async function acceptTeamInviteForUser({ invite, userRecord }) {
  const uid = userRecord.uid;
  const email = normalizeEmail(userRecord.email || invite.email);

  const defaultProjectId =
    invite.accessScope === "specific_projects" ? invite.projectIds[0] || "" : "";

  const memberPayload = {
    uid,
    memberUid: uid,
    authUid: uid,

    businessId: invite.businessId,
    ownerUid: invite.ownerUid,

    role: invite.role,
    status: "active",

    accessScope: invite.accessScope,
    projectIds: invite.projectIds,
    defaultProjectId,

    fullName: invite.fullName || invite.name || email,
    name: invite.name || invite.fullName || email,
    email,

    inviteId: invite.inviteId,
    acceptedAt: FieldValue.serverTimestamp(),
    joinedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const membershipPayload = {
    id: invite.businessId,

    businessId: invite.businessId,
    ownerUid: invite.ownerUid,

    role: invite.role,
    status: "active",

    accessScope: invite.accessScope,
    projectIds: invite.projectIds,
    defaultProjectId,

    fullName: invite.fullName || invite.name || email,
    name: invite.name || invite.fullName || email,
    email,

    source: "team_invite",
    inviteId: invite.inviteId,
    acceptedAt: FieldValue.serverTimestamp(),
    joinedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  };

  const batch = db.batch();

  const teamMemberRef = db
    .collection("businesses")
    .doc(invite.businessId)
    .collection("TeamMembers")
    .doc(uid);

  const userMembershipRef = db
    .collection("users")
    .doc(uid)
    .collection("WorkspaceMemberships")
    .doc(invite.businessId);

  batch.set(teamMemberRef, memberPayload, { merge: true });
  batch.set(userMembershipRef, membershipPayload, { merge: true });

  batch.set(
    invite.inviteRef,
    {
      status: "active",
      acceptedBy: uid,
      acceptedByUid: uid,
      acceptedEmail: email,
      acceptedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  await batch.commit();

  return {
    businessId: invite.businessId,
    ownerUid: invite.ownerUid,
    role: invite.role,
    accessScope: invite.accessScope,
    projectIds: invite.projectIds,
    defaultProjectId,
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
    if (handleOptions(req, res)) return;

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed." });
    }

    try {
      const body = req.body || {};

      const email = normalizeEmail(body.email);
      const code = clean(body.code);
      const authContext = clean(body.authContext || "login");

      if (!email || !code) {
        return res.status(400).json({
          error: "Email and code are required.",
        });
      }

      if (!isValidEmail(email)) {
        return res.status(400).json({
          error: "Invalid email address.",
        });
      }

      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({
          error: "Invalid verification code.",
        });
      }

      const otpRef = db.collection("emailOtp").doc(email);
      const otpSnap = await otpRef.get();

      if (!otpSnap.exists) {
        return res.status(400).json({
          error: "No login code found. Please request a new one.",
        });
      }

      const otp = otpSnap.data() || {};

      if (otp.used === true) {
        return res.status(400).json({
          error: "Code already used. Please request a new one.",
        });
      }

      if (!otp.expiresAtMs || Date.now() > Number(otp.expiresAtMs)) {
        return res.status(400).json({
          error: "Code expired. Please request a new one.",
        });
      }

      if (String(otp.code) !== code) {
        return res.status(400).json({
          error: "Invalid verification code.",
        });
      }

      const otpAuthContext = clean(otp.authContext || authContext);
      const finalAuthContext = authContext || otpAuthContext || "login";

      let invite = null;

      if (finalAuthContext === "team_invite") {
        invite = await resolveTeamInvite({
          body,
          otp,
          email,
        });
      }

      const userRecord = await getOrCreateUserForLogin({
        email,
        authContext: finalAuthContext,
      });

      if (!userRecord.emailVerified) {
        try {
          await auth.updateUser(userRecord.uid, {
            emailVerified: true,
          });
        } catch (updateErr) {
          console.error("getLoginAuthToken updateUser failed:", updateErr);
        }
      }

      let acceptedInvite = null;

      if (finalAuthContext === "team_invite" && invite) {
        acceptedInvite = await acceptTeamInviteForUser({
          invite,
          userRecord,
        });
      }

      await otpRef.set(
        {
          used: true,
          verifiedAtMs: Date.now(),
          updatedAtMs: Date.now(),
        },
        { merge: true }
      );

      const customTokenClaims = acceptedInvite
        ? {
            businessId: acceptedInvite.businessId,
            ownerUid: acceptedInvite.ownerUid,
            role: acceptedInvite.role,
          }
        : undefined;

      const customToken = await auth.createCustomToken(
        userRecord.uid,
        customTokenClaims
      );

      return res.status(200).json({
        ok: true,
        customToken,
        uid: userRecord.uid,
        authContext: finalAuthContext,
        createdForInvite: finalAuthContext === "team_invite",
        workspace: acceptedInvite,
      });
    } catch (err) {
      console.error("getLoginAuthToken error:", err);

      if (err.code === "auth/user-not-found") {
        return res.status(404).json({
          error: "No account found for this email. Please sign up first.",
        });
      }

      return res.status(500).json({
        error: err.message || "Failed to verify login code.",
      });
    }
  }
);

module.exports = { getLoginAuthToken };