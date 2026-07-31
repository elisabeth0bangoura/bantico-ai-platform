const { onRequest } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { db, ts } = require("./shared");

const LOG_PREFIX = "[acceptTeamInvite]";

function setCors(req, res) {
  const origin = req.headers.origin || "";

  const allowedOrigins = new Set([
    "http://localhost:3000",
    "http://localhost:3001",
    "https://app.bantico.com",
    "https://bantico.com",
  ]);

  if (allowedOrigins.has(origin)) {
    res.set("Access-Control-Allow-Origin", origin);
  }

  res.set("Vary", "Origin");
  res.set("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

function clean(value) {
  return String(value ?? "").trim();
}

function normalizeEmail(value) {
  return clean(value).toLowerCase();
}

function normalizeRole(value) {
  const role = clean(value).toLowerCase();

  if (role === "admin") return "admin";
  if (role === "client" || role === "read_only") return "client";
  return "member";
}

function normalizeAccessScope(value) {
  return clean(value) === "specific_projects"
    ? "specific_projects"
    : "all_projects";
}

function getProjectIds(value) {
  if (!Array.isArray(value)) return [];

  return value.map(String).map(clean).filter(Boolean);
}

const acceptTeamInvite = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    timeoutSeconds: 60,
    invoker: "public",
  },
  async (req, res) => {
    setCors(req, res);

    if (req.method === "OPTIONS") {
      res.status(204).send("");
      return;
    }

    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed." });
      return;
    }

    try {
      const authToken = getBearerToken(req);

      if (!authToken) {
        res.status(401).json({ error: "Missing auth token." });
        return;
      }

      const decoded = await getAuth().verifyIdToken(authToken);

      const body = req.body || {};
      const businessId = clean(body.businessId || body.ownerUid);
      const inviteId = clean(body.inviteId || body.id);
      const inviteToken = clean(body.token || body.inviteToken);

      if (!businessId || !inviteId || !inviteToken) {
        res.status(400).json({ error: "Missing invite details." });
        return;
      }

      const acceptedUid = decoded.uid;
      const acceptedEmail = normalizeEmail(decoded.email);

      if (!acceptedUid) {
        res.status(401).json({ error: "Invalid auth user." });
        return;
      }

      const businessRef = db.collection("businesses").doc(businessId);
      const inviteRef = businessRef.collection("TeamInvites").doc(inviteId);
      const memberRef = businessRef.collection("TeamMembers").doc(acceptedUid);

      const membershipRef = db
        .collection("users")
        .doc(acceptedUid)
        .collection("WorkspaceMemberships")
        .doc(businessId);

      const userRef = db.collection("users").doc(acceptedUid);

      const result = await db.runTransaction(async (tx) => {
        const [businessSnap, inviteSnap, existingMemberSnap] = await Promise.all([
          tx.get(businessRef),
          tx.get(inviteRef),
          tx.get(memberRef),
        ]);

        if (!businessSnap.exists) {
          throw new Error("Workspace not found.");
        }

        if (!inviteSnap.exists) {
          throw new Error("Invite not found.");
        }

        const business = businessSnap.data() || {};
        const invite = inviteSnap.data() || {};

        if (clean(invite.inviteToken) !== inviteToken) {
          throw new Error("Invalid invite link.");
        }

        const invitedEmail = normalizeEmail(invite.email || invite.invitedEmail);

        if (invitedEmail && acceptedEmail && invitedEmail !== acceptedEmail) {
          throw new Error(
            `This invite was sent to ${invitedEmail}. Please sign in with that email.`
          );
        }

        const currentStatus = clean(invite.status || "pending");

        if (currentStatus === "active") {
          const acceptedBy = clean(invite.acceptedBy);

          if (acceptedBy && acceptedBy !== acceptedUid) {
            throw new Error("This invite has already been accepted by another user.");
          }
        }

        if (
          currentStatus !== "pending" &&
          currentStatus !== "active" &&
          currentStatus !== ""
        ) {
          throw new Error("This invite is no longer active.");
        }

        const role = normalizeRole(invite.role || "member");
        const accessScope = normalizeAccessScope(invite.accessScope || "all_projects");
        const projectIds =
          accessScope === "specific_projects"
            ? getProjectIds(invite.projectIds)
            : [];

        if (accessScope === "specific_projects" && projectIds.length === 0) {
          throw new Error("This invite has no project access assigned.");
        }

        const defaultProjectId =
          clean(invite.defaultProjectId) ||
          clean(invite.currentProjectId) ||
          projectIds[0] ||
          clean(business.currentProjectId) ||
          "";

        const fullName =
          clean(invite.fullName) ||
          clean(invite.name) ||
          clean(decoded.name) ||
          acceptedEmail ||
          invitedEmail ||
          "Team member";

        const email = acceptedEmail || invitedEmail;

        const now = ts();

        const memberPayload = {
          uid: acceptedUid,
          memberUid: acceptedUid,

          fullName,
          name: fullName,
          email,

          role,
          status: "active",

          accessScope,
          projectIds,
          defaultProjectId,

          ownerUid: businessId,
          businessId,
          workspaceId: businessId,

          invitedBy: clean(invite.invitedBy),
          inviteId,

          joinedAt: existingMemberSnap.exists
            ? existingMemberSnap.data()?.joinedAt || now
            : now,
          createdAt: existingMemberSnap.exists
            ? existingMemberSnap.data()?.createdAt || now
            : now,
          updatedAt: now,
        };

        const membershipPayload = {
          uid: acceptedUid,
          memberUid: acceptedUid,

          ownerUid: businessId,
          businessId,
          workspaceId: businessId,

          role,
          status: "active",

          accessScope,
          projectIds,
          defaultProjectId,

          inviteId,
          joinedAt: now,
          updatedAt: now,
        };

        tx.set(memberRef, memberPayload, { merge: true });

        tx.set(membershipRef, membershipPayload, { merge: true });

        tx.set(
          userRef,
          {
            uid: acceptedUid,
            email,
            fullName,
            name: fullName,
            lastWorkspaceId: businessId,
            activeWorkspaceId: businessId,
            currentWorkspaceId: businessId,
            lastProjectId: defaultProjectId || null,
            activeProjectId: defaultProjectId || null,
            updatedAt: now,
          },
          { merge: true }
        );

        tx.set(
          inviteRef,
          {
            status: "active",
            acceptedBy: acceptedUid,
            acceptedEmail: email,
            acceptedAt: now,
            updatedAt: now,
          },
          { merge: true }
        );

        return {
          role,
          accessScope,
          projectIds,
          defaultProjectId,
          alreadyAccepted: currentStatus === "active",
        };
      });

      console.log(`${LOG_PREFIX} accepted`, {
        businessId,
        inviteId,
        acceptedUid,
        acceptedEmail,
        role: result.role,
        accessScope: result.accessScope,
        projectIds: result.projectIds,
      });

      const redirectUrl = result.defaultProjectId
        ? `/dashboard?workspaceId=${encodeURIComponent(
            businessId
          )}&projectId=${encodeURIComponent(result.defaultProjectId)}`
        : `/dashboard?workspaceId=${encodeURIComponent(businessId)}`;

      res.status(200).json({
        ok: true,

        businessId,
        workspaceId: businessId,
        ownerUid: businessId,

        activeWorkspaceId: businessId,
        currentWorkspaceId: businessId,

        projectId: result.defaultProjectId,
        activeProjectId: result.defaultProjectId,
        currentProjectId: result.defaultProjectId,

        redirectUrl,

        ...result,
      });
    } catch (error) {
      console.error(`${LOG_PREFIX} failed`, error);

      res.status(400).json({
        error: error instanceof Error ? error.message : "Could not accept invite.",
      });
    }
  }
);

module.exports = { acceptTeamInvite };