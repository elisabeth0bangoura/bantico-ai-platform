const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");

if (!getApps().length) initializeApp();

const GOOGLE_CLIENT_ID = defineSecret("GOOGLE_CLIENT_ID");
const GOOGLE_CLIENT_SECRET = defineSecret("GOOGLE_CLIENT_SECRET");

function cleanString(value = "") {
  return String(value ?? "").trim();
}

async function canAccessWorkspace({ uid, ownerUidForReads }) {
  if (!uid || !ownerUidForReads) return false;
  if (uid === ownerUidForReads) return true;
  const db = getFirestore();
  const membershipSnap = await db.collection("users").doc(uid).collection("WorkspaceMemberships").doc(ownerUidForReads).get();
  if (membershipSnap.exists) {
    const data = membershipSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }
  const teamMemberSnap = await db.collection("businesses").doc(ownerUidForReads).collection("TeamMembers").doc(uid).get();
  if (teamMemberSnap.exists) {
    const data = teamMemberSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }
  return false;
}

async function refreshAccessToken(refreshToken) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID.value(),
      client_secret: GOOGLE_CLIENT_SECRET.value(),
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await res.json();
  if (data.error) throw new Error(`Token refresh failed: ${data.error}`);
  return data.access_token;
}

function buildRawEmail({ from, to, subject, body }) {
  const lines = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=UTF-8`,
    ``,
    body,
  ];
  const raw = lines.join("\r\n");
  // Base64url encode
  return Buffer.from(raw).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const sendGmail = onRequest(
  {
    region: "europe-west3",
    cors: true,
    timeoutSeconds: 30,
    memory: "256MiB",
    secrets: [GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET],
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed." });
      }

      // ── Auth ──────────────────────────────────────────────────────────────
      const authHeader = req.headers.authorization || "";
      const tokenMatch = authHeader.match(/^Bearer (.+)$/);
      if (!tokenMatch) return res.status(401).json({ error: "Missing Authorization token." });

      let decodedToken;
      try {
        decodedToken = await getAuth().verifyIdToken(tokenMatch[1]);
      } catch {
        return res.status(401).json({ error: "Invalid auth token." });
      }

      const uid = decodedToken.uid;
      const reqBody = req.body && typeof req.body === "object" ? req.body : {};

      const ownerUidForReads = cleanString(reqBody.ownerUidForReads || reqBody.ownerUid || uid);
      const toEmail = cleanString(reqBody.to);
      const subject = cleanString(reqBody.subject);
      const emailBody = cleanString(reqBody.body);
      const visitorId = cleanString(reqBody.visitorId);
      const targetId = cleanString(reqBody.targetId);
      const campaignId = cleanString(reqBody.campaignId);
      const projectId = cleanString(reqBody.projectId);
      const leadName = cleanString(reqBody.leadName);
      const kind = cleanString(reqBody.kind) || "website";

      if (!ownerUidForReads) return res.status(400).json({ error: "Missing ownerUidForReads." });
      if (!toEmail) return res.status(400).json({ error: "Missing recipient email." });
      if (!emailBody) return res.status(400).json({ error: "Missing email body." });

      const allowed = await canAccessWorkspace({ uid, ownerUidForReads });
      if (!allowed) return res.status(403).json({ error: "No access to this workspace." });

      const db = getFirestore();

      // ── Load Gmail credentials from Firestore ─────────────────────────────
      const businessSnap = await db.collection("businesses").doc(ownerUidForReads).get();
      if (!businessSnap.exists) return res.status(404).json({ error: "Business not found." });

      const businessData = businessSnap.data();
      const gmail = businessData?.integrations?.gmail;
      const refreshToken = gmail?.refreshToken;
      const fromEmail = gmail?.email || businessData?.gmailEmail;

      if (!refreshToken) return res.status(400).json({ error: "Gmail not connected. Connect Gmail in Settings first." });
      if (!fromEmail) return res.status(400).json({ error: "Gmail email address not found." });

      // ── Refresh access token ──────────────────────────────────────────────
      const accessToken = await refreshAccessToken(refreshToken);

      // ── Send via Gmail API ────────────────────────────────────────────────
      const rawEmail = buildRawEmail({
        from: fromEmail,
        to: toEmail,
        subject: subject || "Following up",
        body: emailBody,
      });

      const gmailRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ raw: rawEmail }),
      });

      const gmailData = await gmailRes.json();

      if (gmailData.error) {
        console.error("[sendGmail] Gmail API error", gmailData.error);
        return res.status(500).json({ error: gmailData.error.message || "Failed to send email." });
      }

      // ── Log to Firestore ──────────────────────────────────────────────────
      await db.collection("businesses").doc(ownerUidForReads).collection("SentEmails").add({
        ownerUid: ownerUidForReads,
        from: fromEmail,
        to: toEmail,
        subject: subject || "Following up",
        body: emailBody,
        gmailMessageId: gmailData.id || null,
        visitorId: visitorId || null,
        targetId: targetId || null,
        campaignId: campaignId || null,
        leadName: leadName || null,
        kind,
        createdByUid: uid,
        sentAt: FieldValue.serverTimestamp(),
      });

      console.log("[sendGmail] sent", { from: fromEmail, to: toEmail, messageId: gmailData.id });

      // ── Update lead follow-up status ──────────────────────────────────────
      if (projectId) {
        try {
          let leadRef = null;

          if (kind === "campaign" && campaignId && visitorId) {
            leadRef = db.collection("businesses").doc(ownerUidForReads)
              .collection("Projects").doc(projectId)
              .collection("Campaigns").doc(campaignId)
              .collection("visitors").doc(visitorId);
          } else if (kind === "campaign" && campaignId && targetId) {
            leadRef = db.collection("businesses").doc(ownerUidForReads)
              .collection("Projects").doc(projectId)
              .collection("Campaigns").doc(campaignId)
              .collection("Targets").doc(targetId);
          } else if (kind === "website" && visitorId) {
            leadRef = db.collection("businesses").doc(ownerUidForReads)
              .collection("Projects").doc(projectId)
              .collection("visitors").doc(visitorId);
          }

          if (leadRef) {
            await leadRef.set({
              followUpStatus: "followed_up",
              lastFollowUpAt: FieldValue.serverTimestamp(),
              lastFollowUpEmail: toEmail || null,
            }, { merge: true });
          }
        } catch (err) {
          console.error("[sendGmail] Failed to update lead follow-up status", err?.message);
        }
      }

      return res.status(200).json({ success: true, messageId: gmailData.id });
    } catch (error) {
      console.error("[sendGmail] error", error?.message);
      return res.status(500).json({ error: error?.message || "Failed to send email." });
    }
  }
);

module.exports = { sendGmail };