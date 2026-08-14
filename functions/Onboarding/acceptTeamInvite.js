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
  if (role === "client" || role === "read_only" || role === "viewer") {
    return "client";
  }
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

      const organisationId = clean(
        body.organisationId || body.organizationId,
      );
      const workspaceId = clean(
        body.workspaceId || body.businessId,
      );
      const inviteId = clean(body.inviteId || body.id);
      const inviteToken = clean(body.token || body.inviteToken);

      if (!organisationId || !workspaceId || !inviteId || !inviteToken) {
        res.status(400).json({ error: "Missing invite details." });
        return;
      }

      const acceptedUid = decoded.uid;
      const acceptedEmail = normalizeEmail(decoded.email);

      const workspaceRef = db
        .collection("Organisation")
        .doc(organisationId)
        .collection("WorkSpace")
        .doc(workspaceId);

      const inviteRef = workspaceRef
        .collection("TeamInvites")
        .doc(inviteId);

      const personRef = workspaceRef
        .collection("People")
        .doc(acceptedUid);

      const result = await db.runTransaction(async (tx) => {
        const [workspaceSnap, inviteSnap, existingPersonSnap] =
          await Promise.all([
            tx.get(workspaceRef),
            tx.get(inviteRef),
            tx.get(personRef),
          ]);

        if (!workspaceSnap.exists) {
          throw new Error("Workspace not found.");
        }

        if (!inviteSnap.exists) {
          throw new Error("Invite not found.");
        }

        const workspace = workspaceSnap.data() || {};
        const invite = inviteSnap.data() || {};

        if (clean(invite.inviteToken) !== inviteToken) {
          throw new Error("Invalid invite link.");
        }

        const expiresAtMs = Number(invite.expiresAtMs || 0);
        if (expiresAtMs && Date.now() > expiresAtMs) {
          throw new Error("This invitation has expired.");
        }

        const invitedEmail = normalizeEmail(
          invite.email || invite.invitedEmail,
        );

        if (invitedEmail && acceptedEmail && invitedEmail !== acceptedEmail) {
          throw new Error(
            `This invite was sent to ${invitedEmail}. Please sign in with that email.`,
          );
        }

        const currentStatus = clean(invite.status || "pending");

        if (currentStatus === "active") {
          const acceptedBy = clean(invite.acceptedBy);
          if (acceptedBy && acceptedBy !== acceptedUid) {
            throw new Error(
              "This invite has already been accepted by another user.",
            );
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
        const accessScope = normalizeAccessScope(
          invite.accessScope || "all_projects",
        );
        const projectIds =
          accessScope === "specific_projects"
            ? getProjectIds(invite.projectIds)
            : [];

        const defaultProjectId =
          clean(invite.defaultProjectId) ||
          clean(invite.currentProjectId) ||
          projectIds[0] ||
          clean(workspace.currentProjectId) ||
          "";

        const fullName =
          clean(decoded.name) ||
          clean(invite.fullName) ||
          clean(invite.name) ||
          acceptedEmail ||
          invitedEmail ||
          "Team member";

        const email = acceptedEmail || invitedEmail;
        const nameParts = fullName.split(/\s+/).filter(Boolean);
        const firstName = clean(nameParts[0]);
        const lastName = clean(nameParts.slice(1).join(" "));
        const now = ts();

        tx.set(
          personRef,
          {
            id: acceptedUid,
            personId: acceptedUid,
            uid: acceptedUid,

            organisationId,
            workspaceId,
            workspaceName:
              clean(workspace.name || workspace.workspaceName) || "",

            fullName,
            firstName,
            lastName,
            name: fullName,
            email,

            role,
            isOwner: false,
            status: "active",

            accessScope,
            projectIds,
            defaultProjectId,

            invitedBy: clean(invite.invitedBy),
            inviteId,

            joinedAt:
              existingPersonSnap.exists
                ? existingPersonSnap.data()?.joinedAt || now
                : now,
            createdAt:
              existingPersonSnap.exists
                ? existingPersonSnap.data()?.createdAt || now
                : now,
            updatedAt: now,
          },
          { merge: true },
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
          { merge: true },
        );

        return {
          role,
          accessScope,
          projectIds,
          defaultProjectId,
          alreadyAccepted: currentStatus === "active",
        };
      });

      const redirectUrl = "/";

      res.status(200).json({
        ok: true,
        organisationId,
        workspaceId,
        activeWorkspaceId: workspaceId,
        currentWorkspaceId: workspaceId,
        redirectUrl,
        ...result,
      });
    } catch (error) {
      console.error(`${LOG_PREFIX} failed`, error);

      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : "Could not accept invite.",
      });
    }
  },
);

module.exports = { acceptTeamInvite };
