const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const OpenAI = require("openai");

if (!getApps().length) initializeApp();

const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");

function cleanString(value = "") {
  return String(value ?? "").trim();
}

function pick(...values) {
  for (const value of values) {
    const clean = cleanString(value);
    if (clean) return clean;
  }
  return "";
}

async function canAccessWorkspace({ uid, ownerUidForReads }) {
  if (!uid || !ownerUidForReads) return false;
  if (uid === ownerUidForReads) return true;

  const db = getFirestore();

  const membershipSnap = await db
    .collection("users")
    .doc(uid)
    .collection("WorkspaceMemberships")
    .doc(ownerUidForReads)
    .get();

  if (membershipSnap.exists) {
    const data = membershipSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }

  const teamMemberSnap = await db
    .collection("businesses")
    .doc(ownerUidForReads)
    .collection("TeamMembers")
    .doc(uid)
    .get();

  if (teamMemberSnap.exists) {
    const data = teamMemberSnap.data() || {};
    return data.status !== "revoked" && data.status !== "removed";
  }

  return false;
}

const composeFollowUpEmail = onRequest(
  {
    region: "europe-west3",
    cors: true,
    timeoutSeconds: 30,
    memory: "256MiB",
    secrets: [OPENAI_API_KEY],
  },
  async (req, res) => {
    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed." });
      }

      // ── Auth ──────────────────────────────────────────────────────────────
      const authHeader = req.headers.authorization || "";
      const tokenMatch = authHeader.match(/^Bearer (.+)$/);

      if (!tokenMatch) {
        return res.status(401).json({ error: "Missing Authorization token." });
      }

      let decodedToken;
      try {
        decodedToken = await getAuth().verifyIdToken(tokenMatch[1]);
      } catch {
        return res.status(401).json({ error: "Invalid auth token." });
      }

      const uid = decodedToken.uid;

      // renamed to reqBody to avoid conflict with email body variable below
      const reqBody = req.body && typeof req.body === "object" ? req.body : {};

      const ownerUidForReads = cleanString(reqBody.ownerUidForReads || reqBody.ownerUid || uid);
      const projectId = cleanString(reqBody.projectIdForReads || reqBody.projectId);
      const campaignId = cleanString(reqBody.campaignId);
      const visitorId = cleanString(reqBody.visitorId);
      const targetId = cleanString(reqBody.targetId);
      const kind = cleanString(reqBody.kind) || "campaign";

      if (!ownerUidForReads) return res.status(400).json({ error: "Missing ownerUidForReads." });
      if (!projectId) return res.status(400).json({ error: "Missing projectId." });

      const allowed = await canAccessWorkspace({ uid, ownerUidForReads });
      if (!allowed) return res.status(403).json({ error: "No access to this workspace." });

      const db = getFirestore();

      // ── Load business/sender context ──────────────────────────────────────
      const businessSnap = await db.collection("businesses").doc(ownerUidForReads).get();
      const businessData = businessSnap.exists ? businessSnap.data() : {};
      const senderName = pick(businessData.fullName, businessData.ownerName, businessData.name);
      const senderEmail = pick(businessData.email, businessData.ownerEmail);

      // ── Load campaign data ────────────────────────────────────────────────
      let campaignData = {};
      if (campaignId) {
        const campaignSnap = await db
          .collection("businesses").doc(ownerUidForReads)
          .collection("Projects").doc(projectId)
          .collection("Campaigns").doc(campaignId)
          .get();
        campaignData = campaignSnap.exists ? campaignSnap.data() : {};
      }

      // ── Load visitor/target data ──────────────────────────────────────────
      let parentData = {};

      if (kind === "campaign" && campaignId && (visitorId || targetId)) {
        const parentId = visitorId || targetId;
        const collectionName = visitorId ? "visitors" : "Targets";
        const parentSnap = await db
          .collection("businesses").doc(ownerUidForReads)
          .collection("Projects").doc(projectId)
          .collection("Campaigns").doc(campaignId)
          .collection(collectionName).doc(parentId)
          .get();
        parentData = parentSnap.exists ? parentSnap.data() : {};
      } else if (kind === "website" && visitorId) {
        const visitorSnap = await db
          .collection("businesses").doc(ownerUidForReads)
          .collection("Projects").doc(projectId)
          .collection("visitors").doc(visitorId)
          .get();
        parentData = visitorSnap.exists ? visitorSnap.data() : {};
      }

      // ── Extract lead context ──────────────────────────────────────────────
      const leadName = pick(
        parentData.fullName, parentData.name, parentData.firstName,
        parentData.leadName, parentData.contactName, "there"
      );
      const firstName = leadName.split(" ")[0] || "there";
      const companyName = pick(
        parentData.companyName, parentData.company_name,
        parentData.organizationName, parentData.org
      );
      const leadEmail = pick(parentData.email, parentData.leadEmail, parentData.contactEmail);
      const campaignName = pick(campaignData.name, campaignData.title, parentData.campaignName);
      const source = pick(
        parentData.leadSource, parentData.source,
        campaignData.source, parentData.dataSource, campaignData.dataSource
      );
      const signal = pick(parentData.lastSignal, parentData.signal, "visited your website");
      const location = [parentData.city, parentData.country].filter(Boolean).join(", ");
      const pagesViewed = Array.isArray(parentData.pagesViewed)
        ? parentData.pagesViewed.join(", ")
        : pick(parentData.lastPage, parentData.currentPage);

      // ── Build prompt ──────────────────────────────────────────────────────
      const prompt = `You are a B2B sales assistant writing short, effective follow-up emails.

SENDER:
- Name: ${senderName || "the sender"}
- Email: ${senderEmail || "unknown"}

LEAD:
- Name: ${leadName}
- Company: ${companyName || "their company"}
- Email: ${leadEmail || "unknown"}
- Source: ${source || "outreach campaign"}
- Location: ${location || "unknown"}

SIGNAL:
- They ${signal} after being part of campaign: "${campaignName || "your outreach campaign"}"
${pagesViewed ? `- Pages they viewed: ${pagesViewed}` : ""}

INSTRUCTIONS:
- Write a short, natural follow-up email (3-5 sentences max)
- Reference that they came back to the site — but don't be creepy about it
- Be direct, human, and conversational — no fluff or buzzwords
- End with a simple low-pressure CTA (e.g. "Worth a quick call?")
- Subject line: short and curiosity-driven

Return ONLY valid JSON with keys "subject" (string) and "body" (string, use \\n for line breaks). No markdown, no preamble.`;

      // ── Call OpenAI ───────────────────────────────────────────────────────
      const client = new OpenAI({ apiKey: OPENAI_API_KEY.value() });

      const completion = await client.chat.completions.create({
        model: "gpt-4o-mini",
        temperature: 0.7,
        max_tokens: 400,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content: "You are a concise B2B sales email writer. Always respond with valid JSON only containing 'subject' and 'body' keys.",
          },
          { role: "user", content: prompt },
        ],
      });

      const rawContent = completion.choices?.[0]?.message?.content?.trim() || "{}";

      let emailSubject = "";
      let emailBody = "";

      try {
        const parsed = JSON.parse(rawContent);
        emailSubject = cleanString(parsed.subject);
        emailBody = cleanString(parsed.body);
      } catch {
        emailBody = rawContent;
      }

      // ── Log to Firestore ──────────────────────────────────────────────────
      await db
        .collection("businesses").doc(ownerUidForReads)
        .collection("Projects").doc(projectId)
        .collection("AIDrafts").add({
          ownerUid: ownerUidForReads,
          projectId,
          campaignId: campaignId || null,
          visitorId: visitorId || null,
          targetId: targetId || null,
          kind,
          leadName,
          companyName: companyName || null,
          leadEmail: leadEmail || null,
          subject: emailSubject,
          body: emailBody,
          createdByUid: uid,
          createdAt: FieldValue.serverTimestamp(),
        });

      console.log("[composeFollowUpEmail] composed", { uid: ownerUidForReads, leadName, companyName });

      return res.status(200).json({
        subject: emailSubject,
        body: emailBody,
        leadName,
        firstName,
        companyName,
        leadEmail,
      });
    } catch (error) {
      console.error("[composeFollowUpEmail] error", error?.message);
      return res.status(500).json({ error: error?.message || "Failed to compose email." });
    }
  }
);

module.exports = { composeFollowUpEmail };