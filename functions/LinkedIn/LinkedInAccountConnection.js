const { randomBytes } = require("node:crypto");
const { getApps, initializeApp } = require("firebase-admin/app");
const { getStorage } = require("firebase-admin/storage");
const {
  FieldValue,
  Timestamp,
  getFirestore,
} = require("firebase-admin/firestore");
const { defineSecret } = require("firebase-functions/params");
const {
  HttpsError,
  onCall,
  onRequest,
} = require("firebase-functions/v2/https");

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const REGION = "europe-west3";
const UNIPILE_DSN = "https://api59.unipile.com:18900";
const UNIPILE_API_KEY = defineSecret("UNIPILE_API_KEY");
const CONNECT_TTL_MS = 30 * 60 * 1000;

// Keep this aligned with WorkspaceContext.tsx.
// Firebase verifies request.auth, so this email comes from the verified ID token.
const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function requireUser(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to connect LinkedIn.",
    );
  }

  return uid;
}

function readWorkspaceIds(data = {}) {
  const organisationId = clean(data.organisationId);
  const workspaceId = clean(data.workspaceId);

  if (!organisationId || !workspaceId) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required.",
    );
  }

  return { organisationId, workspaceId };
}

function workspaceRef({ organisationId, workspaceId }) {
  return db.doc(
    `Organisation/${organisationId}/WorkSpace/${workspaceId}`,
  );
}

function integrationRef(ids) {
  return workspaceRef(ids).collection("integrations").doc("linkedin");
}

function isInternalAdminRequest(request) {
  const email = clean(request.auth?.token?.email).toLowerCase();

  return (
    email &&
    email === INTERNAL_ADMIN_EMAIL.toLowerCase()
  );
}

async function checkWorkspaceAccess(request, ids) {
  const uid = requireUser(request);
  const ws = await workspaceRef(ids).get();

  if (!ws.exists) {
    throw new HttpsError("not-found", "Workspace not found.");
  }

  /*
   * Bantico internal admin can operate customer workspaces while using
   * admin customer mode. This is intentionally checked on the backend
   * from the verified Firebase auth token, not from browser storage.
   */
  if (isInternalAdminRequest(request)) {
    return;
  }

  if (clean(ws.data()?.ownerUid) === uid) return;

  const org = await db.doc(`Organisation/${ids.organisationId}`).get();
  if (org.exists && clean(org.data()?.ownerUid) === uid) return;

  const user = await db.doc(`users/${uid}`).get();
  if (user.exists) {
    const data = user.data() || {};
    const onboarding =
      data.onboarding && typeof data.onboarding === "object"
        ? data.onboarding
        : {};

    const userOrganisationId =
      clean(data.organisationId) || clean(onboarding.organisationId);
    const userWorkspaceId =
      clean(data.workspaceId) || clean(onboarding.workspaceId);

    if (
      userOrganisationId === ids.organisationId &&
      userWorkspaceId === ids.workspaceId
    ) {
      return;
    }
  }

  throw new HttpsError(
    "permission-denied",
    "You do not have access to this workspace.",
  );
}

function validateReturnUrl(value) {
  const raw = clean(value);

  if (!raw) {
    throw new HttpsError("invalid-argument", "returnUrl is required.");
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new HttpsError("invalid-argument", "returnUrl is invalid.");
  }

  const localhost =
    url.hostname === "localhost" || url.hostname === "127.0.0.1";

  if (url.protocol !== "https:" && !(localhost && url.protocol === "http:")) {
    throw new HttpsError(
      "invalid-argument",
      "returnUrl must use HTTPS, except on localhost.",
    );
  }

  url.hash = "";
  return url;
}

function webhookUrl() {
  const projectId = process.env.GCLOUD_PROJECT || process.env.GCP_PROJECT;

  if (!projectId) {
    throw new HttpsError(
      "failed-precondition",
      "Firebase project ID is unavailable.",
    );
  }

  return `https://${REGION}-${projectId}.cloudfunctions.net/linkedinAccountConnectionWebhook`;
}

async function unipile(path, options = {}) {
  const response = await fetch(`${UNIPILE_DSN}${path}`, {
    ...options,
    headers: {
      accept: "application/json",
      "X-API-KEY": UNIPILE_API_KEY.value(),
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...(options.headers || {}),
    },
  });

  const text = await response.text();
  let body = null;

  if (text) {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }

  return { response, body };
}

function getAccountName(account = {}) {
  const im = account.connection_params?.im || {};

  return (
    clean(account.name) ||
    clean(account.display_name) ||
    clean(account.username) ||
    clean(im.name) ||
    clean(im.username) ||
    clean(im.public_identifier) ||
    "LinkedIn"
  );
}

function getAccountStatus(account = {}) {
  const im = account.connection_params?.im || {};

  return (
    clean(account.status) ||
    clean(account.connection_status) ||
    clean(im.status) ||
    "OK"
  );
}

function isLinkedIn(account = {}) {
  const values = [
    account.type,
    account.provider,
    account.account_type,
  ]
    .map(clean)
    .map((value) => value.toUpperCase());

  return values.includes("LINKEDIN");
}

async function fetchUnipileAccount(accountId) {
  const { response, body } = await unipile(
    `/api/v1/accounts/${encodeURIComponent(accountId)}`,
  );

  if (response.status === 404) return null;

  if (!response.ok) {
    console.error("Unipile account lookup failed", response.status, body);
    throw new HttpsError(
      "unavailable",
      "LinkedIn connection could not be verified.",
    );
  }

  return body;
}

// 1) Frontend calls this to get the Unipile Hosted Auth URL.
exports.connectLinkedInAccount = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const returnUrl = validateReturnUrl(request.data?.returnUrl);

    const successUrl = new URL(returnUrl.toString());
    successUrl.searchParams.set("linkedin", "connected");

    const failureUrl = new URL(returnUrl.toString());
    failureUrl.searchParams.set("linkedin", "failed");

    const token = randomBytes(24).toString("hex");

    await db.doc(`unipileLinkedInConnectAttempts/${token}`).set({
      uid,
      organisationId: ids.organisationId,
      workspaceId: ids.workspaceId,
      createdAt: FieldValue.serverTimestamp(),
      expiresAt: Timestamp.fromMillis(Date.now() + CONNECT_TTL_MS),
    });

    const current = await integrationRef(ids).get();
    const existingAccountId = current.exists
      ? clean(current.data()?.accountId)
      : "";

    const payload = {
      type: existingAccountId ? "reconnect" : "create",
      api_url: UNIPILE_DSN,
      expiresOn: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      success_redirect_url: successUrl.toString(),
      failure_redirect_url: failureUrl.toString(),
      notify_url: webhookUrl(),
      name: token,
    };

    if (existingAccountId) {
      payload.reconnect_account = existingAccountId;
    } else {
      payload.providers = ["LINKEDIN"];
    }

    const { response, body } = await unipile(
      "/api/v1/hosted/accounts/link",
      {
        method: "POST",
        body: JSON.stringify(payload),
      },
    );

    if (!response.ok) {
      await db
        .doc(`unipileLinkedInConnectAttempts/${token}`)
        .delete()
        .catch(() => {});

      console.error("Unipile Hosted Auth failed", response.status, body);

      throw new HttpsError(
        "unavailable",
        "Could not start the LinkedIn connection.",
      );
    }

    const authUrl = clean(body?.url);

    if (!authUrl) {
      throw new HttpsError(
        "internal",
        "Unipile did not return an authentication URL.",
      );
    }

    return { authUrl };
  },
);

// 2) Unipile calls this after LinkedIn has been connected.
exports.linkedinAccountConnectionWebhook = onRequest(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).send("Method not allowed");
      return;
    }

    const status = clean(request.body?.status).toUpperCase();
    const accountId = clean(request.body?.account_id);
    const token = clean(request.body?.name);

    if (!accountId || !token) {
      response.status(400).send("Missing account_id or name");
      return;
    }

    if (
      status &&
      !["CREATION_SUCCESS", "RECONNECTED", "OK"].includes(status)
    ) {
      response.status(202).send("Ignored");
      return;
    }

    const attemptRef = db.doc(`unipileLinkedInConnectAttempts/${token}`);
    const attemptSnap = await attemptRef.get();

    if (!attemptSnap.exists) {
      response.status(404).send("Unknown connection attempt");
      return;
    }

    const attempt = attemptSnap.data() || {};
    const expiresAt = attempt.expiresAt;

    if (expiresAt?.toMillis && expiresAt.toMillis() < Date.now()) {
      await attemptRef.delete().catch(() => {});
      response.status(410).send("Connection attempt expired");
      return;
    }

    const ids = {
      organisationId: clean(attempt.organisationId),
      workspaceId: clean(attempt.workspaceId),
    };

    if (!ids.organisationId || !ids.workspaceId) {
      response.status(400).send("Invalid connection attempt");
      return;
    }

    const account = await fetchUnipileAccount(accountId);

    if (!account || !isLinkedIn(account)) {
      response.status(400).send("LinkedIn account could not be verified");
      return;
    }

    const linkedRef = integrationRef(ids);
    const previous = await linkedRef.get();
    const previousAccountId = clean(previous.data()?.accountId);
    const accountChanged = Boolean(previousAccountId && previousAccountId !== accountId);

    await linkedRef.set(
      {
        provider: "unipile",
        platform: "linkedin",
        accountId,
        accountName: getAccountName(account),
        status: getAccountStatus(account),
        connected: true,
        connectedByUid: clean(attempt.uid),
        connectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        // Never attribute the old LinkedIn profile, photo, or plan to a new account.
        ...(accountChanged ? {
          profileTrust: FieldValue.delete(),
          profilePictureUrl: FieldValue.delete(),
          profilePictureAccountId: FieldValue.delete(),
          profileTrustAnalyzedAt: FieldValue.delete(),
          accountPlan: FieldValue.delete(),
          accountPlanOverride: FieldValue.delete(),
          accountPlanCheckedAt: FieldValue.delete(),
        } : {}),
      },
      { merge: true },
    );

    await attemptRef.delete().catch(() => {});

    response.status(204).send();
  },
);

// 3) Frontend can call this to show Connected / Connect.
exports.getLinkedInAccountConnection = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const snap = await integrationRef(ids).get();

    if (!snap.exists || !clean(snap.data()?.accountId)) {
      return {
        connected: false,
        accountId: null,
        name: null,
        status: null,
      };
    }

    const saved = snap.data() || {};
    const accountId = clean(saved.accountId);
    const account = await fetchUnipileAccount(accountId);

    if (!account) {
      await integrationRef(ids).set(
        {
          connected: false,
          status: "DELETED",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );

      return {
        connected: false,
        accountId,
        name: clean(saved.accountName) || null,
        status: "DELETED",
      };
    }

    const status = getAccountStatus(account);
    const normalized = status.toUpperCase();
    const connected = ![
      "CREDENTIALS",
      "ERROR",
      "STOPPED",
      "DELETED",
    ].includes(normalized);

    const name = getAccountName(account);

    await integrationRef(ids).set(
      {
        connected,
        status,
        accountName: name,
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    return {
      connected,
      accountId,
      name,
      status,
    };
  },
);

// 4) Frontend can call this to disconnect LinkedIn.
exports.disconnectLinkedInAccount = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY],
  },
  async (request) => {
    const uid = requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const ref = integrationRef(ids);
    const snap = await ref.get();

    if (!snap.exists) {
      return { success: true, connected: false };
    }

    const accountId = clean(snap.data()?.accountId);

    if (accountId) {
      const { response, body } = await unipile(
        `/api/v1/accounts/${encodeURIComponent(accountId)}`,
        { method: "DELETE" },
      );

      if (!response.ok && response.status !== 404) {
        console.error("Unipile disconnect failed", response.status, body);
        throw new HttpsError(
          "unavailable",
          "LinkedIn could not be disconnected.",
        );
      }
    }

    await ref.delete();
    // The photo is copied only for this workspace/account. Clean it up when
    // LinkedIn is disconnected so profile images are not retained indefinitely.
    if (accountId) {
      const prefix = ["account-health", ids.organisationId, ids.workspaceId, accountId]
        .map((part) => encodeURIComponent(part)).join("/") + "/";
      try {
        await getStorage().bucket().deleteFiles({ prefix });
      } catch (error) {
        console.error("[Bantico] Couldn't delete disconnected LinkedIn profile photo:", error);
      }
    }

    return { success: true, connected: false };
  },
);

/* ──────────────────────────────────────────────────────────────────────────
 * Profile trust: how trustworthy the connected LinkedIn profile looks to the
 * people we reach out to (real face vs company logo, headline, About, banner,
 * connections, experience). Read from Unipile, photo/headline judged by AI.
 * Saved on integrations/linkedin.profileTrust for the Account health page.
 * ────────────────────────────────────────────────────────────────────────── */
const OPENAI_API_KEY_TRUST = defineSecret("OPENAI_API_KEY");
const TRUST_MODEL = "gpt-5-mini";

const firstText = (...values) => values.map(clean).find(Boolean) || "";
const toNumber = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

async function imageAsDataUrl(url) {
  if (!url) return "";
  try {
    const response = await fetch(url);
    if (!response.ok) return "";
    const type = (response.headers.get("content-type") || "image/jpeg").split(";")[0].trim().toLowerCase();
    if (!type.startsWith("image/")) return "";
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length > 4 * 1024 * 1024) return "";
    return `data:${type};base64,${buffer.toString("base64")}`;
  } catch {
    return "";
  }
}

/**
 * Cache the connected member's LinkedIn photo in Bantico's own Firebase Storage.
 * LinkedIn/Unipile URLs may expire; only a workspace-scoped Storage object is
 * durable. Uses an unguessable Firebase Storage download token for display.
 */
async function persistLinkedInProfilePicture(ids, accountId, photoDataUrl) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(photoDataUrl || "");
  if (!match) return "";
  const [, mime, encoded] = match;
  const bytes = Buffer.from(encoded, "base64");
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) return "";
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  const bucket = getStorage().bucket();
  if (!bucket.name) throw new Error("Firebase Storage default bucket isn't configured");
  const objectName = ["account-health", ids.organisationId, ids.workspaceId, accountId, `linkedin-profile.${ext}`]
    .map((part) => encodeURIComponent(part)).join("/");
  const photoFile = bucket.file(objectName);
  // Reuse the existing download token when replacing the same photo. Otherwise,
  // a check that uploads an image and later fails would invalidate the saved URL.
  let token = "";
  try {
    const [existing] = await photoFile.getMetadata();
    token = clean(existing.metadata?.firebaseStorageDownloadTokens).split(",")[0] || "";
  } catch (error) {
    if (Number(error?.code) !== 404) throw error;
  }
  if (!token) token = randomBytes(24).toString("hex");
  await photoFile.save(bytes, {
    resumable: false,
    metadata: {
      contentType: mime,
      cacheControl: "private, max-age=86400",
      metadata: { firebaseStorageDownloadTokens: token },
    },
  });
  return `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(bucket.name)}/o/${encodeURIComponent(objectName)}?alt=media&token=${token}`;
}

async function judgeProfileWithAi({ apiKey, photoDataUrl, name, headline, about }) {
  const schema = {
    type: "object",
    additionalProperties: false,
    required: ["photo_kind", "photo_note", "headline_ok", "headline_note", "about_ok", "about_note", "tips"],
    properties: {
      photo_kind: { type: "string", enum: ["person", "logo", "illustration", "none", "unclear"] },
      photo_note: { type: "string" },
      headline_ok: { type: "boolean" },
      headline_note: { type: "string" },
      about_ok: { type: "boolean" },
      about_note: { type: "string" },
      tips: { type: "array", items: { type: "string" } },
    },
  };
  const system = [
    "You review a LinkedIn profile the way a stranger does before accepting a connection request.",
    "Judge trust: is there a real, friendly, clearly visible person in the photo (not a company logo, graphic or group)?",
    "Does the headline say who they help and how, in plain words? Is the About section real and specific?",
    "Write every note as one short, plain sentence to the profile owner. Tips: at most 3, concrete, no jargon.",
  ].join(" ");
  const content = [{
    type: "input_text",
    text: `Name: ${name || "(none)"}\nHeadline: ${headline || "(none)"}\nAbout: ${(about || "(none)").slice(0, 1500)}\n` +
      (photoDataUrl ? "The profile photo is attached." : "There is no profile photo."),
  }];
  if (photoDataUrl) content.push({ type: "input_image", image_url: photoDataUrl });
  const response = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: TRUST_MODEL,
      store: false,
      input: [
        { role: "system", content: [{ type: "input_text", text: system }] },
        { role: "user", content },
      ],
      text: { format: { type: "json_schema", name: "profile_trust", strict: true, schema } },
    }),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`OpenAI HTTP ${response.status}: ${raw.slice(0, 200)}`);
  const body = JSON.parse(raw);
  const text = typeof body.output_text === "string" ? body.output_text
    : (body.output || []).flatMap((o) => o?.content || []).find((c) => c?.type === "output_text")?.text;
  return JSON.parse(text || "{}");
}

exports.analyzeLinkedInProfileTrust = onCall(
  {
    region: REGION,
    secrets: [UNIPILE_API_KEY, OPENAI_API_KEY_TRUST],
    timeoutSeconds: 120,
    memory: "512MiB",
  },
  async (request) => {
    requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);

    const snap = await integrationRef(ids).get();
    const accountId = clean(snap.data()?.accountId);
    if (!accountId) {
      throw new HttpsError("failed-precondition", "No LinkedIn account is connected for this customer.");
    }

    // 1) Own profile (who is this account?), 2) full profile with sections.
    const me = await unipile(`/api/v1/users/me?account_id=${encodeURIComponent(accountId)}`);
    if (!me.response.ok || !me.body || typeof me.body !== "object") {
      throw new HttpsError("unavailable", "LinkedIn didn't return the profile. Try again in a minute.");
    }
    const identifier = firstText(me.body.public_identifier, me.body.provider_id);
    let full = {};
    if (identifier) {
      const res = await unipile(
        `/api/v1/users/${encodeURIComponent(identifier)}?account_id=${encodeURIComponent(accountId)}&linkedin_sections=*`,
      );
      if (res.response.ok && res.body && typeof res.body === "object") full = res.body;
    }
    const p = { ...me.body, ...full };

    const name = firstText(p.name, [clean(p.first_name), clean(p.last_name)].filter(Boolean).join(" "));
    const headline = firstText(p.headline, p.occupation);
    const about = firstText(p.summary, p.about);
    const picture = firstText(p.profile_picture_url_large, p.profile_picture_url);
    const banner = firstText(p.background_picture_url, p.background_image_url, p.cover_picture_url);
    const connections = toNumber(p.connections_count ?? p.connection_count);
    const followers = toNumber(p.follower_count ?? p.followers_count);
    const experience = Array.isArray(p.work_experience) ? p.work_experience.length
      : Array.isArray(p.experience) ? p.experience.length : 0;
    const premium = p.is_premium === true || p.premium === true;

    const photoDataUrl = await imageAsDataUrl(picture);
    // The profile photo is saved alongside the analysis so it survives refreshes
    // and expired LinkedIn image URLs. A failed upload is surfaced in the UI.
    let stablePicture = "";
    let photoStorageError = picture && !photoDataUrl
      ? "LinkedIn's profile photo could not be downloaded, so it isn't saved permanently yet."
      : "";
    if (photoDataUrl) {
      try {
        stablePicture = await persistLinkedInProfilePicture(ids, accountId, photoDataUrl);
        if (!stablePicture) {
          photoStorageError = "LinkedIn's profile photo format couldn't be stored in Firebase Storage.";
        }
      } catch (error) {
        console.error("[Bantico] Couldn't cache LinkedIn profile photo:", error);
        photoStorageError = "Couldn't save the LinkedIn photo in Firebase Storage. Check the Storage bucket configuration.";
      }
    }
    const ai = await judgeProfileWithAi({
      apiKey: OPENAI_API_KEY_TRUST.value(),
      photoDataUrl,
      name, headline, about,
    });
    const photoKind = ["person", "logo", "illustration", "none", "unclear"].includes(ai.photo_kind)
      ? ai.photo_kind : (picture ? "unclear" : "none");

    // Points (max 100). The photo matters most: people accept people, not logos.
    const photoPoints = { person: 35, unclear: 15, illustration: 8, logo: 5, none: 0 }[photoKind];
    const connectionPoints = connections >= 500 ? 15 : connections >= 200 ? 10 : connections >= 50 ? 5 : 0;
    const checks = [
      { key: "photo", label: "Real face in the photo", ok: photoKind === "person", points: photoPoints, max: 35,
        note: clean(ai.photo_note) || (photoKind === "none" ? "There's no profile photo." : "") },
      { key: "headline", label: "Clear headline", ok: Boolean(ai.headline_ok), points: ai.headline_ok ? 15 : headline ? 5 : 0, max: 15,
        note: clean(ai.headline_note) || (headline ? "" : "There's no headline.") },
      { key: "connections", label: "Enough connections", ok: connections >= 200, points: connectionPoints, max: 15,
        note: connections ? `${connections >= 500 ? "500+" : connections} connections.` : "Couldn't read the number of connections." },
      { key: "about", label: "About section", ok: Boolean(ai.about_ok), points: ai.about_ok ? 10 : about ? 4 : 0, max: 10,
        note: clean(ai.about_note) || (about ? "" : "The About section is empty.") },
      { key: "banner", label: "Banner image", ok: Boolean(banner), points: banner ? 10 : 0, max: 10,
        note: banner ? "Has a banner image." : "Still uses the default banner." },
      { key: "experience", label: "Work experience", ok: experience > 0, points: experience > 0 ? 10 : 0, max: 10,
        note: experience > 0 ? `${experience} role${experience === 1 ? "" : "s"} listed.` : "No work experience listed." },
      { key: "premium", label: "LinkedIn Premium", ok: premium, points: premium ? 5 : 0, max: 5,
        note: premium ? "Premium badge shows." : "No Premium badge (optional)." },
    ];
    const score = Math.max(0, Math.min(100, checks.reduce((sum, c) => sum + c.points, 0)));
    const result = {
      accountId,
      score,
      photoKind,
      checks,
      tips: (Array.isArray(ai.tips) ? ai.tips : []).map(clean).filter(Boolean).slice(0, 3),
      profilePhotoStored: Boolean(stablePicture),
      photoStorageError,
      profile: { name, headline, picture: stablePicture || picture, sourcePicture: picture, connections, followers },
      analyzedAtMs: Date.now(),
    };
    // A slow analysis must not overwrite another LinkedIn account's saved state.
    const currentAccountSnap = await integrationRef(ids).get();
    if (clean(currentAccountSnap.data()?.accountId) !== accountId) {
      throw new HttpsError("failed-precondition", "The connected LinkedIn account changed during the check.");
    }
    await integrationRef(ids).set({
      profileTrust: result,
      profilePictureUrl: stablePicture || picture,
      profilePictureAccountId: accountId,
      profileTrustAnalyzedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return result;
  },
);

/* ──────────────────────────────────────────────────────────────────────────
 * Account plan: Free / Premium / Sales Navigator / Recruiter.
 * Read from the Unipile account (premium features), can be set by hand.
 * Saved on integrations/linkedin: accountPlan (detected), accountPlanOverride.
 * The Account health page uses it for daily/weekly limits.
 * ────────────────────────────────────────────────────────────────────────── */
const ACCOUNT_PLANS = ["free", "premium", "sales_navigator", "recruiter"];

function detectAccountPlan(account = {}, me = {}) {
  const im = account.connection_params?.im || {};
  const lists = [im.premiumFeatures, im.premium_features, account.premiumFeatures, account.premium_features,
    me.premium_features, me.premiumFeatures].filter(Array.isArray);
  const text = [...lists.flat(), im.premiumId, im.premium_id, me.premium_type, me.subscription]
    .map((v) => String(v || "").toLowerCase()).join(" ");
  if (/sales[_\s-]?nav/.test(text)) return "sales_navigator";
  if (/recruit/.test(text)) return "recruiter";
  if (/premium|business|career/.test(text) || me.is_premium === true || me.premium === true) return "premium";
  if (lists.length || me.is_premium === false || me.premium === false) return "free";
  return null;
}

exports.getLinkedInAccountPlan = onCall(
  { region: REGION, secrets: [UNIPILE_API_KEY] },
  async (request) => {
    requireUser(request);
    const ids = readWorkspaceIds(request.data);
    await checkWorkspaceAccess(request, ids);
    const ref = integrationRef(ids);

    // Optional manual choice: "auto" clears it, otherwise one of ACCOUNT_PLANS.
    const wanted = clean(request.data?.plan).toLowerCase();
    if (wanted === "auto") {
      await ref.set({ accountPlanOverride: FieldValue.delete() }, { merge: true });
    } else if (wanted) {
      if (!ACCOUNT_PLANS.includes(wanted)) throw new HttpsError("invalid-argument", "Unknown plan.");
      await ref.set({ accountPlanOverride: wanted }, { merge: true });
    }

    const snap = await ref.get();
    const saved = snap.data() || {};
    const accountId = clean(saved.accountId);
    let detected = clean(saved.accountPlan) || null;
    if (accountId) {
      try {
        const account = await fetchUnipileAccount(accountId);
        const me = await unipile(`/api/v1/users/me?account_id=${encodeURIComponent(accountId)}`);
        const found = detectAccountPlan(account || {}, me.response.ok && me.body && typeof me.body === "object" ? me.body : {});
        if (found) detected = found;
        await ref.set({ accountPlan: detected || FieldValue.delete(), accountPlanCheckedAt: FieldValue.serverTimestamp() }, { merge: true });
      } catch (error) {
        console.error("LinkedIn plan check failed", error);
      }
    }
    const override = wanted && wanted !== "auto" ? wanted : wanted === "auto" ? "" : clean(saved.accountPlanOverride);
    return { plan: override || detected || null, detected: detected || null, override: override || null };
  },
);