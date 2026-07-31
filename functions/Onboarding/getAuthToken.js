const { onRequest } = require("firebase-functions/v2/https");
const {
  auth,
  db,
  applyCors,
  handleOptions,
  normalizeEmail,
  isValidEmail,
  getBody,
  ts,
} = require("./shared");

async function ensureOwnerBusinessMembership({ user, email }) {
  const uid = user.uid;
  const cleanEmail = normalizeEmail(email || user.email || "");
  const now = ts();

  const businessRef = db.collection("businesses").doc(uid);
  const teamMemberRef = businessRef.collection("TeamMembers").doc(uid);
  const userMembershipRef = db
    .collection("users")
    .doc(uid)
    .collection("businessMemberships")
    .doc(uid);

  const batch = db.batch();

  batch.set(
    businessRef,
    {
      id: uid,
      businessId: uid,
      ownerUid: uid,
      createdBy: uid,

      name: "My business",
      status: "active",

      createdAt: now,
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(
    teamMemberRef,
    {
      id: uid,
      uid,
      memberUid: uid,

      businessId: uid,
      ownerUid: uid,

      fullName: user.displayName || "",
      email: cleanEmail,

      role: "owner",
      status: "active",

      accessScope: "all_projects",
      projectIds: [],

      joinedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    { merge: true }
  );

  batch.set(
    userMembershipRef,
    {
      id: uid,
      uid,

      businessId: uid,
      ownerUid: uid,

      role: "owner",
      status: "active",

      accessScope: "all_projects",
      projectIds: [],

      createdAt: now,
      updatedAt: now,
    },
    { merge: true }
  );

  await batch.commit();
}

const getAuthToken = onRequest(
  {
    region: "europe-west3",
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
      const code = String(body.code || "").trim();

      /**
       * Later, for team invite accepting, pass:
       * authContext: "team_invite"
       *
       * That prevents invited clients/team members from automatically getting
       * their own owner business unless they sign up normally.
       */
      const authContext = String(body.authContext || "public_signup").trim();
      const shouldCreateOwnerBusiness = authContext !== "team_invite";

      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "Invalid email." });
      }

      if (!/^\d{6}$/.test(code)) {
        return res.status(400).json({ error: "Invalid code." });
      }

      const now = Date.now();
      const ref = db.collection("emailOtp").doc(email);
      const snap = await ref.get();

      if (!snap.exists) {
        return res.status(404).json({
          error: "No verification request found. Please request a new code.",
        });
      }

      const data = snap.data() || {};

      if (data.used) {
        return res.status(400).json({
          error: "Code already used. Please request a new one.",
        });
      }

      if (!data.expiresAtMs || now > data.expiresAtMs) {
        return res.status(400).json({
          error: "Code expired. Please request a new one.",
        });
      }

      if (data.code !== code) {
        return res.status(400).json({
          error: "Incorrect code. Please try again.",
        });
      }

      await ref.set(
        {
          used: true,
          verifiedAtMs: now,
          updatedAt: ts(),
        },
        { merge: true }
      );

      let user = null;

      try {
        user = await auth.getUserByEmail(email);
      } catch (getUserErr) {
        if (getUserErr.code === "auth/user-not-found") {
          try {
            user = await auth.createUser({
              email,
              emailVerified: true,
            });
          } catch (createErr) {
            console.error("createUser failed:", createErr);
            return res.status(500).json({
              error: "Failed to create user account.",
              details: createErr.message,
            });
          }
        } else {
          console.error("getUserByEmail failed:", getUserErr);
          return res.status(500).json({
            error: "Failed to load user.",
            details: getUserErr.message,
          });
        }
      }

      if (!user) {
        return res.status(500).json({ error: "User not found." });
      }

      if (!user.emailVerified) {
        try {
          user = await auth.updateUser(user.uid, { emailVerified: true });
        } catch (e) {
          console.error("updateUser failed:", e);
        }
      }

      if (shouldCreateOwnerBusiness) {
        try {
          await ensureOwnerBusinessMembership({ user, email });
        } catch (membershipErr) {
          console.error("ensureOwnerBusinessMembership failed:", membershipErr);
          return res.status(500).json({
            error: "Failed to create business membership.",
            details: membershipErr.message,
          });
        }
      }

      let customToken = "";

      try {
        customToken = await auth.createCustomToken(user.uid);
      } catch (tokenErr) {
        console.error("createCustomToken failed:", tokenErr);
        return res.status(500).json({
          error: "Failed to create auth token.",
          details: tokenErr.message,
        });
      }

      return res.status(200).json({
        ok: true,
        customToken,
        uid: user.uid,
        businessId: shouldCreateOwnerBusiness ? user.uid : null,
      });
    } catch (err) {
      console.error("getAuthToken error:", err);
      return res.status(500).json({
        error: "Failed to authenticate.",
        details: err.message,
      });
    }
  }
);

module.exports = { getAuthToken };