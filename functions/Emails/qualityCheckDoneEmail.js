"use strict";

// Separate lead-research notification. Do not add this to customerBaseInvites.js.
const { getApps, initializeApp } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { randomBytes, createHash, timingSafeEqual } = require("node:crypto");
const { defineSecret } = require("firebase-functions/params");
const { HttpsError, onCall, onRequest } = require("firebase-functions/v2/https");
const { Resend } = require("resend");

if (getApps().length === 0) initializeApp();
const db = getFirestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");
const APP_URL = "https://app.bantico.com";
const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";
const RESPONSE_REGION = "europe-west3";
const RESPONSE_FUNCTION_NAME = "respondToLeadListEmail";
const RESPONSE_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;
const validId = (value) => /^[A-Za-z0-9_-]{1,128}$/.test(cleanString(value));
const tokenHash = (value) => createHash("sha256").update(value).digest("hex");

function responseEndpointUrl() {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT || "outsales-65565";
  return `https://${RESPONSE_REGION}-${projectId}.cloudfunctions.net/${RESPONSE_FUNCTION_NAME}`;
}


function cleanString(value) { return typeof value === "string" ? value.trim() : ""; }
function escapeHtml(value) {
  return cleanString(value).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#039;");
}

function hasInternalAdminClaim(authContext) {
  const token =
    authContext &&
    typeof authContext === "object" &&
    authContext.token &&
    typeof authContext.token === "object"
      ? authContext.token
      : {};

  return (
    token.internalAdmin === true ||
    token.internalAccess === true ||
    token.admin === true
  );
}

function hasInternalAccessFlag(data) {
  const source =
    data &&
    typeof data === "object"
      ? data
      : {};

  const billing =
    source.billing &&
    typeof source.billing === "object"
      ? source.billing
      : {};

  return (
    source.internalAccess === true ||
    billing.internalAccess === true
  );
}

async function isInternalBanticoAdmin(
  authContext
) {
  const uid =
    cleanString(
      authContext?.uid
    );

  if (!uid) {
    return false;
  }

  /*
   * First choice: verified Firebase custom claim.
   */
  if (
    hasInternalAdminClaim(
      authContext
    )
  ) {
    return true;
  }

  /*
   * Canonical internal Bantico workspace check.
   *
   * This is deliberately an exact document lookup rather than a
   * collectionGroup query. It cannot accidentally select a customer
   * workspace and it does not require a Firestore collection-group index.
   */
  const organisationRef =
    db
      .collection("Organisation")
      .doc(
        INTERNAL_ADMIN_ORGANISATION_ID
      );

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(
        INTERNAL_ADMIN_WORKSPACE_ID
      );

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] =
    await Promise.all([
      organisationRef.get(),
      workspaceRef.get(),
      personRef.get(),
    ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    return false;
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  if (
    cleanString(
      organisationData.ownerUid
    ) === uid ||
    cleanString(
      workspaceData.ownerUid
    ) === uid
  ) {
    return true;
  }

  if (!personSnapshot.exists) {
    return false;
  }

  const personData =
    personSnapshot.data() || {};

  const status =
    cleanString(
      personData.status
    ).toLowerCase();

  return (
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
      "removed",
    ].includes(status)
  );
}

function getWorkspaceRef(
  organisationId,
  workspaceId
) {
  return db
    .collection("Organisation")
    .doc(organisationId)
    .collection("WorkSpace")
    .doc(workspaceId);
}


function readOwnerProfile(
  workspaceData,
  organisationData
) {
  const workspaceProfile =
    workspaceData?.pendingOwnerProfile &&
    typeof workspaceData.pendingOwnerProfile === "object"
      ? workspaceData.pendingOwnerProfile
      : {};

  const organisationProfile =
    organisationData?.pendingOwnerProfile &&
    typeof organisationData.pendingOwnerProfile === "object"
      ? organisationData.pendingOwnerProfile
      : {};

  const source = {
    ...organisationProfile,
    ...workspaceProfile,
  };

  const firstName =
    cleanString(source.firstName);

  const lastName =
    cleanString(source.lastName);

  const fullName =
    cleanString(source.fullName) ||
    [firstName, lastName]
      .filter(Boolean)
      .join(" ");

  return {
    firstName,
    lastName,
    fullName,
    professionalRole:
      cleanString(
        source.professionalRole
      ),
    professionalRoleLabel:
      cleanString(
        source.professionalRoleLabel
      ),
  };
}


function buildLeadListReadyEmail({ firstName, organisationId, workspaceId, reviewId, responseToken }) {
  const safeName = escapeHtml(firstName);
  const greeting = safeName ? `Hey ${safeName},` : "Hey,";
  const viewUrl = `${APP_URL}/view-leads`;
  // Approval links go to a small, dedicated response endpoint, NOT to Bantico.
  // The token is in a URL fragment: it isn't sent during GET/email previews.
  // The displayed page performs a same-origin POST to save the response.
  const link = (decision) => {
    const params = new URLSearchParams({ organisationId, workspaceId, reviewId, decision });
    return `${responseEndpointUrl()}?${params.toString()}#token=${encodeURIComponent(responseToken)}`;
  };
  const approveUrl = link("approve");
  const declineUrl = link("decline");
  const action = (url, label, primary = false) => `
    <a href="${escapeHtml(url)}" rel="noopener noreferrer" target="_blank"
      style="display:inline-block;${primary ? 'background:#18181B;color:#FFFFFF;border:1px solid #18181B' : 'background:#FFFFFF;color:#18181B;border:1px solid #D1D5DB'};text-decoration:none;font-size:14px;line-height:20px;font-weight:600;padding:10px 16px;border-radius:8px;margin:0 8px 8px 0">${escapeHtml(label)}</a>`;
  const preheader = "Your lead list is ready for review.";
  const html = `<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN" "http://www.w3.org/TR/xhtml1/DTD/xhtml1-transitional.dtd">
<html dir="ltr" lang="en">
<head>
  <meta content="width=device-width" name="viewport" />
  <meta content="text/html; charset=UTF-8" http-equiv="Content-Type" />
  <meta name="x-apple-disable-message-reformatting" />
  <meta content="IE=edge" http-equiv="X-UA-Compatible" />
  <meta content="telephone=no,address=no,email=no,date=no,url=no" name="format-detection" />
  <title>${preheader}</title>
</head>
<body dir="ltr" lang="en" style="margin:0;padding:0;background:#ffffff;color:#2b2b2d;font-family:Inter,ui-sans-serif,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif">
  <div style="display:none;overflow:hidden;line-height:1px;opacity:0;max-height:0;max-width:0" data-skip-in-text="true">${preheader}</div>
  <table border="0" width="100%" cellpadding="0" cellspacing="0" role="presentation" align="center" style="width:100%;border-collapse:collapse"><tbody><tr>
    <td align="center" style="margin:0;padding:44px 28px 36px">
      <table align="left" width="100%" border="0" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;border-collapse:collapse;color:#2b2b2d"><tbody><tr>
        <td style="margin:0;padding:0;font-size:15px;line-height:24px;font-weight:400">
          <p style="margin:0;padding:0">${greeting}</p>
          <p style="margin:21px 0 0;padding:0">I've finished researching your leads, and your list is ready!</p>
          <p style="margin:21px 0 0;padding:0">You can review all the leads I found for your business. If everything looks good, approve the list so I can move forward with outreach.</p>
          <p style="margin:21px 0 0;padding:0">If there's anything you want changed, you can decline the list and reply to this email with the details.</p>
          <p style="margin:24px 0 0;padding:0">${action(viewUrl, "View leads", true)}${action(approveUrl, "Approve list")}${action(declineUrl, "Decline list")}</p>
          <p style="margin:21px 0 0;padding:0">You can also remove any individual leads you don't want to contact before approving.</p>
          <p style="margin:21px 0 0;padding:0">Elisabeth</p>
          <p style="margin:42px 0 0;padding:0;font-size:12px;line-height:18px;color:#9CA3AF;text-align:left">
            You're receiving this because Bantico is researching prospects for your business.<br />
            <span style="color:#4966CE">Bantico</span>, 20 Wenlock Road, London N1 7GU, England
          </p>
        </td>
      </tr></tbody></table>
    </td>
  </tr></tbody></table>
</body>
</html>`;
  const text = `Hey${firstName ? ` ${firstName}` : ""},

I've finished researching your leads, and your list is ready!

You can review all the leads I found for your business. If everything looks good, approve the list so I can move forward with outreach.

If there's anything you want changed, you can decline the list and reply to this email with the details.

View leads: ${viewUrl}
Approve list: ${approveUrl}
Decline list: ${declineUrl}

You can also remove any individual leads you don't want to contact before approving.

Elisabeth`;
  return {
    subject: "Your lead list is ready!",
    html,
    text,
  };
}



// Live customer-recipient delivery. Only the Bantico internal admin may trigger the notification.
const sendQualityCheckDoneEmail = onCall({
  region: "europe-west3",
  timeoutSeconds: 60,
  memory: "256MiB",
  maxInstances: 20,
  secrets: [RESEND_API_KEY],
}, async (request) => {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");
  let isAdmin = false;
  try { isAdmin = await isInternalBanticoAdmin(request.auth); }
  catch (error) {
    console.error("[sendQualityCheckDoneEmail] Admin verification failed:", error);
    throw new HttpsError("internal", "Could not verify internal admin access.");
  }
  if (!isAdmin) throw new HttpsError("permission-denied", "Bantico internal admin access required.");
  const data = request.data && typeof request.data === "object" ? request.data : {};
  // The Activity page may still send its former internalOnly flag.
  // Ignore that flag: the email always goes to this selected customer base's ownerEmail.
  // Never send a test copy or fall back to the Bantico admin address.
  const organisationId = cleanString(data.organisationId);
  const workspaceId = cleanString(data.workspaceId);
  if (!organisationId || !workspaceId || /[\/]/.test(organisationId) || /[\/]/.test(workspaceId)) {
    throw new HttpsError("invalid-argument", "A valid organisationId and workspaceId are required.");
  }
  const organisationSnap = await db.collection("Organisation").doc(organisationId).get();
  const workspaceRef = getWorkspaceRef(organisationId, workspaceId);
  const workspaceSnap = await workspaceRef.get();
  if (!organisationSnap.exists || !workspaceSnap.exists) {
    throw new HttpsError("not-found", "Customer base was not found.");
  }
  const organisation = organisationSnap.data() || {};
  const workspace = workspaceSnap.data() || {};
  // Use the verified owner address on this specific customer workspace.
  // Never silently fall back to the Bantico admin or organisation owner's email.
  const recipient = cleanString(workspace.ownerEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
    throw new HttpsError("failed-precondition", "This customer base has no valid ownerEmail. Email was not sent.");
  }
  const ownerProfile = readOwnerProfile(workspace, organisation);
  let firstName = ownerProfile.firstName || cleanString(ownerProfile.fullName).split(" ")[0];
  if (!firstName) {
    const ownerUid = cleanString(workspace.pendingOwnerUid || organisation.pendingOwnerUid || workspace.ownerUid || organisation.ownerUid);
    if (ownerUid) {
      const personSnap = await workspaceRef.collection("People").doc(ownerUid).get();
      if (personSnap.exists) {
        const person = personSnap.data() || {};
        firstName = cleanString(person.firstName) || cleanString(person.fullName).split(" ")[0];
      }
    }
  }
  const reviewId = randomBytes(18).toString("base64url");
  const responseToken = randomBytes(32).toString("base64url");
  const email = buildLeadListReadyEmail({ firstName, organisationId, workspaceId, reviewId, responseToken });
  const apiKey = RESEND_API_KEY.value();
  if (!apiKey) throw new HttpsError("failed-precondition", "RESEND_API_KEY is not configured.");
  let result;
  try {
    result = await new Resend(apiKey).emails.send({
      from: "Bantico <hello@bantico.com>",
      to: [recipient],
      subject: email.subject,
      html: email.html,
      text: email.text,
    });
  } catch (error) {
    console.error("[sendQualityCheckDoneEmail] Resend failed:", error);
    throw new HttpsError("internal", "Could not send the lead-list email.");
  }
  if (result?.error || !result?.data?.id) {
    console.error("[sendQualityCheckDoneEmail] Resend did not accept email:", result?.error);
    throw new HttpsError("internal", "Resend did not confirm the lead-list email.");
  }
  // Only expose a fresh pending review after Resend confirms it accepted the notification.
  // This does not approve leads, change message approval, or start outreach.
  await workspaceRef.update({
    leadListReview: {
      reviewId, status: "pending", internalOnly: false,
      responseTokenHash: tokenHash(responseToken),
      responseExpiresAtMs: Date.now() + RESPONSE_EXPIRY_MS,
      recipient, requestedAt: FieldValue.serverTimestamp(),
      requestedByUid: request.auth.uid, actorType: "",
      decidedByUid: null, decidedByName: "", decidedAt: null, declineReason: "",
    },
  });
  return { success: true, internalOnly: false, email: recipient, reviewId };
});


/**
 * Email clients cannot execute JS or Firestore writes inside an email.
 * This standalone receipt page performs exactly one same-origin POST after a
 * user opens the email action. GET *never* changes Firestore, preventing plain
 * email link previews from approving/declining.
 * No Bantico sign-in, navigation to Leads, or second confirmation is needed.
 * This is a possession-of-email-link capability: treat the token as a secret.
 */
const respondToLeadListEmail = onRequest({
  region: RESPONSE_REGION,
  timeoutSeconds: 30,
  memory: "256MiB",
  maxInstances: 20,
}, async (req, res) => {
  res.set("Cache-Control", "no-store, max-age=0");
  res.set("Referrer-Policy", "no-referrer");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "DENY");

  if (req.method === "GET") {
    const nonce = randomBytes(16).toString("base64");
    res.set("Content-Security-Policy", `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src https://app.bantico.com; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`);
    res.status(200).type("html").send(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Lead list response · Bantico</title>
<style nonce="${nonce}">body{margin:0;background:#fff;color:#191919;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}main{max-width:480px;margin:15vh auto;padding:36px 24px}h1{font-size:24px;line-height:1.25}p{color:#555}.brand-logo{display:block;width:38px;height:38px;object-fit:contain;margin:0 0 18px}small{color:#888}</style>
</head><body><main><img class="brand-logo" src="https://app.bantico.com/Bantico_Logo.svg" alt="Bantico" width="38" height="38"><h1 id="heading">Saving your response…</h1><p id="message">Please keep this page open for a moment.</p><small>Bantico · Lead list review</small></main>
<script nonce="${nonce}">
(async function () {
  const heading = document.getElementById('heading');
  const message = document.getElementById('message');
  const params = new URLSearchParams(location.search);
  const token = new URLSearchParams(location.hash.substring(1)).get('token');
  // Remove the one-time secret from the browser address bar/history.
  history.replaceState(null, '', location.pathname + location.search);
  const body = {
    organisationId: params.get('organisationId'),
    workspaceId: params.get('workspaceId'),
    reviewId: params.get('reviewId'),
    decision: params.get('decision'), token
  };
  if (!token) {
    heading.textContent = 'Link unavailable';
    message.textContent = 'This email link is missing its security token. Please request a new email.';
    return;
  }
  try {
    const response = await fetch(location.pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
    });
    const result = await response.json();
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not save the response.');
    heading.textContent = result.status === 'approved' ? 'Lead list approved' : 'Lead list declined';
    message.textContent = result.internalPreview
      ? 'Internal preview saved. Your Bantico admin banner will update automatically.'
      : 'Your response has been saved. You can close this tab.';
  } catch (error) {
    heading.textContent = 'Response not saved';
    message.textContent = error.message || 'Please ask for a new lead-list email.';
  }
})();
</script></body></html>`);
    return;
  }

  if (req.method !== "POST") {
    res.set("Allow", "GET, POST").status(405).json({ success: false, error: "Method not allowed." });
    return;
  }

  const body = req.body && typeof req.body === "object" && !Array.isArray(req.body) ? req.body : {};
  const organisationId = cleanString(body.organisationId);
  const workspaceId = cleanString(body.workspaceId);
  const reviewId = cleanString(body.reviewId);
  const decision = cleanString(body.decision);
  const token = cleanString(body.token);
  if (!validId(organisationId) || !validId(workspaceId) || !validId(reviewId) ||
      !["approve", "decline"].includes(decision) || !/^[A-Za-z0-9_-]{40,100}$/.test(token)) {
    res.status(400).json({ success: false, error: "Invalid email action link." });
    return;
  }

  try {
    const workspaceRef = getWorkspaceRef(organisationId, workspaceId);
    const result = await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(workspaceRef);
      const review = snapshot.exists ? snapshot.data()?.leadListReview || {} : {};
      if (!snapshot.exists || cleanString(review.reviewId) !== reviewId ||
          !/^[a-f0-9]{64}$/.test(cleanString(review.responseTokenHash))) {
        return { statusCode: 410, error: "This email link is outdated. Request a new email." };
      }
      const suppliedHash = Buffer.from(tokenHash(token), "hex");
      const savedHash = Buffer.from(review.responseTokenHash, "hex");
      if (suppliedHash.length !== savedHash.length || !timingSafeEqual(suppliedHash, savedHash)) {
        return { statusCode: 403, error: "This email link is not authorized." };
      }
      const currentStatus = cleanString(review.status);
      if (currentStatus !== "pending") {
        if (currentStatus === (decision === "approve" ? "approved" : "declined")) {
          return { statusCode: 200, status: currentStatus, internalPreview: review.internalOnly === true, alreadyDone: true };
        }
        return { statusCode: 409, error: "A response has already been recorded for this list." };
      }
      if (!Number.isFinite(Number(review.responseExpiresAtMs)) || Date.now() > Number(review.responseExpiresAtMs)) {
        return { statusCode: 410, error: "This email link has expired. Request a new email." };
      }
      const status = decision === "approve" ? "approved" : "declined";
      const internalPreview = review.internalOnly === true;
      transaction.update(workspaceRef, {
        "leadListReview.status": status,
        "leadListReview.actorType": internalPreview ? "internal_preview" : "customer",
        "leadListReview.decidedByUid": null,
        "leadListReview.decidedByName": internalPreview ? "Internal email preview" : "Email recipient",
        "leadListReview.decidedAt": FieldValue.serverTimestamp(),
        "leadListReview.declineReason": "",
        "leadListReview.decisionSource": "email_action_link",
      });
      return { statusCode: 200, status, internalPreview };
    });
    if (result.error) {
      res.status(result.statusCode).json({ success: false, error: result.error });
    } else {
      res.status(200).json({ success: true, status: result.status, internalPreview: result.internalPreview, alreadyDone: result.alreadyDone === true });
    }
  } catch (error) {
    console.error("[respondToLeadListEmail] Could not save response:", error);
    res.status(500).json({ success: false, error: "We couldn't save your response. Please try again." });
  }
});

module.exports = { sendQualityCheckDoneEmail, respondToLeadListEmail };

