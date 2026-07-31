const { onRequest } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { Resend } = require("resend");
const { db, RESEND_API_KEY, ts, escapeHtml } = require("./shared");

const EMAIL_TYPE = "team_invite";
const LOG_PREFIX = "[sendTeamInviteEmail]";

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

function isValidEmail(value) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean(value));
}

function createInviteToken() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 14)}`;
}

function getAppOrigin(req) {
  const origin = req.headers.origin || "";

  if (
    origin === "http://localhost:3000" ||
    origin === "http://localhost:3001" ||
    origin === "https://app.bantico.com" ||
    origin === "https://bantico.com"
  ) {
    return origin;
  }

  return "https://app.bantico.com";
}

function roleLabel(role) {
  if (role === "admin") return "Admin";
  if (role === "client") return "Client / Read-only";
  return "Member";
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

function getProjectName(data, fallbackId) {
  return (
    clean(data?.name) ||
    clean(data?.projectName) ||
    clean(data?.title) ||
    clean(data?.domain) ||
    clean(data?.domainHost) ||
    clean(data?.websiteUrl) ||
    clean(data?.business_domain_link) ||
    fallbackId
  );
}

async function getProjectNames({ businessId, projectIds }) {
  if (!Array.isArray(projectIds) || projectIds.length === 0) {
    return [];
  }

  const cleanProjectIds = projectIds.map(String).map(clean).filter(Boolean);

  if (cleanProjectIds.length === 0) return [];

  const refs = cleanProjectIds.map((projectId) =>
    db.collection("businesses").doc(businessId).collection("Projects").doc(projectId)
  );

  const snaps = await db.getAll(...refs);

  return snaps
    .map((snap, index) => {
      const fallbackId = cleanProjectIds[index];

      if (!snap.exists) return fallbackId;

      return getProjectName(snap.data() || {}, fallbackId);
    })
    .filter(Boolean);
}

function inviteTargetLabel({ accessScope, projectNames, workspaceName }) {
  if (accessScope === "specific_projects") {
    if (projectNames.length === 1) return projectNames[0];
    if (projectNames.length > 1) return `${projectNames.length} projects`;
  }

  return workspaceName || "Bantico workspace";
}

function accessLabel({ accessScope, projectNames }) {
  if (accessScope === "specific_projects") {
    if (projectNames.length === 1) return projectNames[0];
    if (projectNames.length > 1) return projectNames.join(", ");
    return "Selected project";
  }

  return "All projects";
}

function buildInviteEmailHtml({
  fullName,
  inviteTarget,
  inviteUrl,
  role,
  accessText,
}) {
  const logoUrl = "https://app.bantico.com/Bantico_Logo.png?v=20260503";
  const greeting = fullName ? `Hi ${escapeHtml(fullName)},` : "Hi,";

  return `
    <div style="margin:0;padding:0;background:#ffffff;color:#111111;font-family:Arial,sans-serif;">
      <div style="max-width:560px;margin:0 auto;padding:36px 24px;">
        <div style="margin-bottom:32px;">
          <img
            src="${logoUrl}"
            width="44"
            height="44"
            alt="Bantico"
            style="display:block;border:0;outline:none;text-decoration:none;width:44px;height:44px;"
          />
        </div>

        <div style="font-size:26px;font-weight:700;line-height:1.25;margin-bottom:18px;color:#111111;">
          You have been invited to ${escapeHtml(inviteTarget)}
        </div>

        <div style="font-size:15px;line-height:1.7;color:#444444;">
          <p style="margin:0 0 16px;">${greeting}</p>

          <p style="margin:0 0 16px;">
            You have been invited to join <strong>${escapeHtml(inviteTarget)}</strong> on Bantico.
          </p>

          <p style="margin:0 0 16px;">
            Role: <strong>${escapeHtml(roleLabel(role))}</strong><br />
            Access: <strong>${escapeHtml(accessText)}</strong>
          </p>

          <div style="margin:28px 0;">
            <a
              href="${escapeHtml(inviteUrl)}"
              style="display:inline-block;background:#f000c8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;padding:13px 18px;border-radius:14px;"
            >
              Accept invite
            </a>
          </div>

          <p style="margin:0 0 12px;font-size:12px;color:#999999;line-height:1.6;">
            If the button does not work, copy this link:<br />
            <a href="${escapeHtml(inviteUrl)}" style="color:#f000c8;text-decoration:none;">
              ${escapeHtml(inviteUrl)}
            </a>
          </p>

          <p style="margin:24px 0 0;">
            Elisabeth<br />
            Bantico
          </p>
        </div>
      </div>
    </div>
  `;
}

function buildInviteEmailText({
  fullName,
  inviteTarget,
  inviteUrl,
  role,
  accessText,
}) {
  const greeting = fullName ? `Hi ${fullName},` : "Hi,";

  return `${greeting}

You have been invited to join ${inviteTarget} on Bantico.

Role: ${roleLabel(role)}
Access: ${accessText}

Accept invite:
${inviteUrl}

Elisabeth
Bantico`;
}

const sendTeamInviteEmail = onRequest(
  {
    region: "europe-west3",
    secrets: [RESEND_API_KEY],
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
      const token = getBearerToken(req);

      if (!token) {
        res.status(401).json({ error: "Missing auth token." });
        return;
      }

      const decoded = await getAuth().verifyIdToken(token);
      const body = req.body || {};

      const businessId = clean(body.businessId || body.ownerUid);
      const requestedInviteId = clean(body.inviteId || body.id);

      const email = normalizeEmail(body.email || body.invitedEmail);
      const fullName = clean(body.fullName || body.name);
      const role = normalizeRole(body.role || "member");
      const accessScope = normalizeAccessScope(body.accessScope || "all_projects");
      const inviteToken = clean(body.inviteToken) || createInviteToken();

      const projectIds =
        accessScope === "specific_projects" && Array.isArray(body.projectIds)
          ? body.projectIds.map(String).map(clean).filter(Boolean)
          : [];

      if (!businessId) {
        res.status(400).json({ error: "Missing businessId." });
        return;
      }

      if (!email || !isValidEmail(email)) {
        res.status(400).json({ error: "Missing or invalid invited email." });
        return;
      }

      if (accessScope === "specific_projects" && projectIds.length === 0) {
        res.status(400).json({ error: "Select at least one project." });
        return;
      }

      const businessRef = db.collection("businesses").doc(businessId);
      const businessSnap = await businessRef.get();

      if (!businessSnap.exists) {
        res.status(404).json({ error: "Workspace not found." });
        return;
      }

      const business = businessSnap.data() || {};
      const isOwner = decoded.uid === businessId;

      let isAdminMember = false;

      if (!isOwner) {
        const memberSnap = await businessRef
          .collection("TeamMembers")
          .doc(decoded.uid)
          .get();

        const member = memberSnap.data() || {};

        isAdminMember =
          memberSnap.exists &&
          member.status === "active" &&
          member.role === "admin";
      }

      if (!isOwner && !isAdminMember) {
        res.status(403).json({ error: "Not allowed to send team invites." });
        return;
      }

      const inviteRef = requestedInviteId
        ? businessRef.collection("TeamInvites").doc(requestedInviteId)
        : businessRef.collection("TeamInvites").doc();

      const inviteId = inviteRef.id;

      const appOrigin = getAppOrigin(req);
      const inviteUrl =
        clean(body.inviteUrl) ||
        `${appOrigin}/team/invite/${businessId}/${inviteId}?token=${encodeURIComponent(
          inviteToken
        )}`;

      const existingInviteSnap = await inviteRef.get();
      const existingInvite = existingInviteSnap.exists
        ? existingInviteSnap.data() || {}
        : {};

      if (
        existingInviteSnap.exists &&
        existingInvite.status &&
        existingInvite.status !== "pending"
      ) {
        res.status(400).json({ error: "Invite is not pending." });
        return;
      }

      await inviteRef.set(
        {
          id: inviteId,
          inviteId,
          inviteToken,
          inviteUrl,

          fullName,
          name: fullName,

          email,
          invitedEmail: email,

          role,
          status: "pending",

          accessScope,
          projectIds,

          invitedBy: decoded.uid,
          ownerUid: businessId,
          businessId,

          acceptedBy: existingInvite.acceptedBy || null,
          acceptedAt: existingInvite.acceptedAt || null,

          createdAt: existingInvite.createdAt || ts(),
          updatedAt: ts(),
        },
        { merge: true }
      );

      const projectNames = await getProjectNames({
        businessId,
        projectIds,
      });

      const workspaceName =
        clean(business.name) ||
        clean(business.businessName) ||
        clean(business.companyName) ||
        "Bantico workspace";

      const inviteTarget = inviteTargetLabel({
        accessScope,
        projectNames,
        workspaceName,
      });

      const accessText = accessLabel({
        accessScope,
        projectNames,
      });

      const lockRef = inviteRef.collection("_emailLocks").doc(EMAIL_TYPE);

      const lockCreated = await db.runTransaction(async (tx) => {
        const latestInviteSnap = await tx.get(inviteRef);
        const lockSnap = await tx.get(lockRef);

        if (!latestInviteSnap.exists) return false;

        const latestInvite = latestInviteSnap.data() || {};

        if (latestInvite.emailSentAt || latestInvite.inviteEmailSentAt) {
          return false;
        }

        if (latestInvite.inviteEmailStatus === "sent") {
          return false;
        }

        if (lockSnap.exists) {
          const lock = lockSnap.data() || {};

          if (lock.status === "sending" || lock.status === "sent") {
            return false;
          }
        }

        tx.set(
          lockRef,
          {
            type: EMAIL_TYPE,
            status: "sending",
            email,
            triggeredBy: decoded.uid,
            createdAt: ts(),
            updatedAt: ts(),
          },
          { merge: true }
        );

        tx.set(
          inviteRef,
          {
            inviteEmailStatus: "sending",
            inviteEmailQueuedAt: ts(),
            inviteEmailError: null,
            inviteEmailProjectNames: projectNames,
            inviteEmailTarget: inviteTarget,
            updatedAt: ts(),
          },
          { merge: true }
        );

        return true;
      });

      if (!lockCreated) {
        console.log(`${LOG_PREFIX} skipped duplicate`, {
          businessId,
          inviteId,
        });

        res.status(200).json({
          ok: true,
          skipped: true,
          reason: "already_sending_or_sent",
          inviteId,
          inviteUrl,
          inviteTarget,
          projectNames,
        });
        return;
      }

      const resendApiKey = RESEND_API_KEY.value();

      if (!resendApiKey) {
        const errorMessage = "RESEND_API_KEY is missing.";

        await Promise.all([
          lockRef.set(
            {
              status: "failed",
              error: errorMessage,
              failedAt: ts(),
              updatedAt: ts(),
            },
            { merge: true }
          ),
          inviteRef.set(
            {
              inviteEmailStatus: "failed",
              inviteEmailError: errorMessage,
              inviteEmailFailedAt: ts(),
              inviteEmailQueuedAt: null,
              updatedAt: ts(),
            },
            { merge: true }
          ),
        ]);

        res.status(500).json({ error: errorMessage });
        return;
      }

      const resend = new Resend(resendApiKey);

      const result = await resend.emails.send({
        from: "Bantico <hello@bantico.com>",
        to: [email],
        subject: `You have been invited to ${inviteTarget}`,
        html: buildInviteEmailHtml({
          fullName,
          inviteTarget,
          inviteUrl,
          role,
          accessText,
        }),
        text: buildInviteEmailText({
          fullName,
          inviteTarget,
          inviteUrl,
          role,
          accessText,
        }),
        reply_to: "hello@bantico.com",
      });

      if (result?.error) {
        console.error(`${LOG_PREFIX} Resend error`, result.error);

        const errorMessage = String(result.error.message || result.error);

        await Promise.all([
          lockRef.set(
            {
              status: "failed",
              error: errorMessage,
              failedAt: ts(),
              updatedAt: ts(),
            },
            { merge: true }
          ),
          inviteRef.set(
            {
              inviteEmailStatus: "failed",
              inviteEmailError: errorMessage,
              inviteEmailFailedAt: ts(),
              inviteEmailQueuedAt: null,
              updatedAt: ts(),
            },
            { merge: true }
          ),
        ]);

        res.status(500).json({ error: errorMessage });
        return;
      }

      const resendId = result?.data?.id || null;

      await Promise.all([
        lockRef.set(
          {
            status: "sent",
            resendId,
            sentAt: ts(),
            updatedAt: ts(),
          },
          { merge: true }
        ),
        inviteRef.set(
          {
            inviteEmailStatus: "sent",
            inviteEmailSentAt: ts(),
            inviteEmailQueuedAt: null,
            inviteEmailError: null,
            inviteEmailResendId: resendId,
            inviteEmailProjectNames: projectNames,
            inviteEmailTarget: inviteTarget,
            updatedAt: ts(),
          },
          { merge: true }
        ),
      ]);

      console.log(`${LOG_PREFIX} sent`, {
        businessId,
        inviteId,
        email,
        resendId,
        inviteTarget,
        projectIds,
        projectNames,
      });

      res.status(200).json({
        ok: true,
        inviteId,
        inviteUrl,
        resendId,
        inviteTarget,
        projectNames,
      });
    } catch (error) {
      console.error(`${LOG_PREFIX} failed`, error);

      res.status(500).json({
        error: "Could not send team invite email.",
        details: error?.message || String(error),
      });
    }
  }
);

module.exports = { sendTeamInviteEmail };