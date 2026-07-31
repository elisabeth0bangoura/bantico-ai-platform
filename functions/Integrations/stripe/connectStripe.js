// functions/Integrations/stripe/connectStripe.js

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const crypto = require("crypto");
const Stripe = require("stripe");

const {
  auth,
  db,
  applyCors,
  handleOptions,
  getBody,
  ts,
} = require("../../Onboarding/shared");

// Import runSync from syncStripe so we populate metrics/stripe immediately
const { runSync } = require("./syncStripe");

const BANTICO_ENCRYPTION_KEY = defineSecret("BANTICO_ENCRYPTION_KEY");

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function safeString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function isLikelyStripeKey(value = "") {
  return /^(rk|sk)_(test|live)_[A-Za-z0-9]+$/.test(String(value).trim());
}

function maskKey(value = "") {
  const key = String(value);
  if (key.length < 12) return "****";
  return `${key.slice(0, 7)}...${key.slice(-4)}`;
}

function buildEncryptionKey(secretValue) {
  return crypto.createHash("sha256").update(String(secretValue)).digest();
}

function encryptText(plainText, secretValue) {
  const key = buildEncryptionKey(secretValue);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const encrypted = Buffer.concat([
    cipher.update(String(plainText), "utf8"),
    cipher.final(),
  ]);

  const tag = cipher.getAuthTag();

  return [
    "v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

function getRequestedProjectId(req, body) {
  return (
    safeString(body?.projectId) ||
    safeString(body?.project_id) ||
    safeString(body?.activeProjectId) ||
    safeString(req.query?.projectId) ||
    safeString(req.query?.project_id)
  );
}

async function resolveProjectId(uid, requestedProjectId) {
  const cleanRequestedProjectId = safeString(requestedProjectId);

  if (cleanRequestedProjectId) {
    const projectSnap = await db
      .collection("businesses")
      .doc(uid)
      .collection("Projects")
      .doc(cleanRequestedProjectId)
      .get();

    if (projectSnap.exists) return cleanRequestedProjectId;

    return "";
  }

  const projectsSnap = await db
    .collection("businesses")
    .doc(uid)
    .collection("Projects")
    .limit(25)
    .get();

  if (projectsSnap.empty) return "";

  const activeProject = projectsSnap.docs.find((projectDoc) => {
    const data = projectDoc.data() || {};
    const status = safeString(data.status).toLowerCase();

    return (
      data.active !== false &&
      data.archived !== true &&
      data.deleted !== true &&
      status !== "archived" &&
      status !== "deleted"
    );
  });

  return activeProject?.id || projectsSnap.docs[0].id || "";
}

function getStripeConnectErrorMessage(err) {
  const code = err && err.code ? String(err.code) : "";
  const message = err && err.message ? String(err.message) : "";

  if (
    code === "api_key_expired" ||
    message.toLowerCase().includes("expired api key")
  ) {
    return "This Stripe API key has expired. Please create a new restricted key.";
  }

  if (
    code === "permission_error" ||
    message.toLowerCase().includes("does not have the required permissions") ||
    message.toLowerCase().includes("permission")
  ) {
    return "This Stripe restricted key does not have enough read permissions.";
  }

  if (
    code === "authentication_error" ||
    message.toLowerCase().includes("invalid api key")
  ) {
    return "Invalid Stripe API key. Please check and try again.";
  }

  return "Failed to connect Stripe.";
}

async function probe(name, fn) {
  try {
    await fn();
    return { ok: true, name };
  } catch (err) {
    return {
      ok: false,
      name,
      code: err?.code || null,
      message: err?.message || "Unknown Stripe error",
    };
  }
}

const connectStripe = onRequest(
  {
    region: "europe-west3",
    maxInstances: 10,
    secrets: [BANTICO_ENCRYPTION_KEY],
    timeoutSeconds: 120,
  },
  async (req, res) => {
    if (handleOptions(req, res)) return;
    applyCors(req, res);

    try {
      if (req.method !== "POST") {
        return res.status(405).json({ error: "Method not allowed." });
      }

      const idToken = getBearerToken(req);
      if (!idToken) {
        return res.status(401).json({ error: "Missing Authorization token." });
      }

      let decoded;
      try {
        decoded = await auth.verifyIdToken(idToken);
      } catch (err) {
        console.error("verifyIdToken failed:", err);
        return res.status(401).json({ error: "Unauthorized." });
      }

      const uid = decoded.uid;
      const body = getBody(req);

      const requestedProjectId = getRequestedProjectId(req, body);
      const projectId = await resolveProjectId(uid, requestedProjectId);

      if (!projectId) {
        return res.status(400).json({
          error: requestedProjectId
            ? "Project not found."
            : "Missing project. Create a project first or pass projectId.",
        });
      }

      const apiKey = String(
        body.apiKey || body.restrictedKey || body.secretKey || ""
      ).trim();

      if (!isLikelyStripeKey(apiKey)) {
        return res.status(400).json({
          error: "Please provide a valid Stripe restricted key or secret key.",
        });
      }

      const stripe = new Stripe(apiKey);

      // -----------------------------
      // 1) Minimal real checks Bantico needs
      // -----------------------------
      const probes = await Promise.all([
        probe("customers", () => stripe.customers.list({ limit: 1 })),
        probe("subscriptions", () =>
          stripe.subscriptions.list({ limit: 1, status: "all" })
        ),
        probe("invoices", () => stripe.invoices.list({ limit: 1 })),
        probe("charges", () => stripe.charges.list({ limit: 1 })),
        probe("products", () => stripe.products.list({ limit: 1 })),
        probe("prices", () => stripe.prices.list({ limit: 1 })),
      ]);

      const failed = probes.filter((p) => !p.ok);

      const requiredFailures = failed.filter((p) =>
        ["customers", "subscriptions", "invoices"].includes(p.name)
      );

      if (requiredFailures.length > 0) {
        console.error(
          "Stripe required read scope check failed:",
          requiredFailures
        );

        return res.status(400).json({
          error:
            "This Stripe restricted key does not have enough read permissions.",
          details: requiredFailures
            .map((f) => `${f.name}: ${f.message}`)
            .join(" | "),
          missingPermissions: requiredFailures.map((f) => f.name),
        });
      }

      // -----------------------------
      // 2) Account lookup is optional
      // -----------------------------
      let account = null;
      try {
        account = await stripe.accounts.retrieve();
      } catch (err) {
        console.warn(
          "Optional stripe.accounts.retrieve failed:",
          err?.message || err
        );
      }

      const encryptedKey = encryptText(apiKey, BANTICO_ENCRYPTION_KEY.value());

      const displayName =
        account?.settings?.dashboard?.display_name ||
        account?.business_profile?.name ||
        account?.email ||
        "Stripe connected";

      const projectRef = db
        .collection("businesses")
        .doc(uid)
        .collection("Projects")
        .doc(projectId);

      const integrationRef = projectRef.collection("integrations").doc("stripe");

      await integrationRef.set(
        {
          provider: "stripe",
          status: "connected",
          authType: apiKey.startsWith("rk_") ? "restricted_key" : "secret_key",

          ownerUid: uid,
          projectId,

          stripeAccountId: account?.id || null,
          stripeAccountName: displayName,
          stripeEmail: account?.email || null,
          country: account?.country || null,
          defaultCurrency: account?.default_currency || null,

          livemode:
            typeof account?.livemode === "boolean"
              ? !!account.livemode
              : apiKey.startsWith("rk_live_") || apiKey.startsWith("sk_live_"),

          keyCiphertext: encryptedKey,
          keyPreview: maskKey(apiKey),

          requiredReadsVerified: true,
          verifiedScopes: {
            customers: true,
            subscriptions: true,
            invoices: true,
            charges: !failed.find((f) => f.name === "charges"),
            products: !failed.find((f) => f.name === "products"),
            prices: !failed.find((f) => f.name === "prices"),
            accountOptional: !!account,
          },

          probeResults: probes.reduce((acc, p) => {
            acc[p.name] = p.ok;
            return acc;
          }, {}),

          connectedAt: ts(),
          lastVerifiedAt: ts(),
          updatedAt: ts(),
        },
        { merge: true }
      );

      await projectRef.set(
        {
          integrations: {
            stripe: {
              connected: true,
              stripeAccountId: account?.id || null,
              livemode:
                typeof account?.livemode === "boolean"
                  ? !!account.livemode
                  : apiKey.startsWith("rk_live_") ||
                    apiKey.startsWith("sk_live_"),
              updatedAt: ts(),
            },
          },
          updatedAt: ts(),
        },
        { merge: true }
      );

      // Keep only a lightweight workspace pointer on the root business doc.
      // Project-specific Stripe data lives under:
      // businesses/{uid}/Projects/{projectId}/integrations/stripe
      await db.collection("businesses").doc(uid).set(
        {
          lastConnectedProjectId: projectId,
          lastStripeProjectId: projectId,
          updatedAt: ts(),
        },
        { merge: true }
      );

      // -----------------------------
      // 3) Kick off first sync immediately so project metrics/stripe is populated
      // -----------------------------
      let syncTriggered = true;

      try {
        await runSync(uid, BANTICO_ENCRYPTION_KEY.value(), projectId);
        console.log(
          `[connectStripe] Initial sync completed for uid=${uid}, projectId=${projectId}`
        );
      } catch (syncErr) {
        syncTriggered = false;

        // Non-fatal — integration is saved, sync will retry on schedule
        console.warn(
          `[connectStripe] Initial sync failed for uid=${uid}, projectId=${projectId}:`,
          syncErr?.message
        );
      }

      return res.status(200).json({
        ok: true,
        provider: "stripe",
        projectId,
        account: {
          id: account?.id || null,
          name: displayName,
          email: account?.email || null,
          country: account?.country || null,
          defaultCurrency: account?.default_currency || null,
          livemode:
            typeof account?.livemode === "boolean"
              ? !!account.livemode
              : apiKey.startsWith("rk_live_") || apiKey.startsWith("sk_live_"),
        },
        probes: probes.reduce((acc, p) => {
          acc[p.name] = p.ok;
          return acc;
        }, {}),
        syncTriggered,
      });
    } catch (err) {
      console.error("connectStripe error:", err);

      return res.status(500).json({
        error: getStripeConnectErrorMessage(err),
        details: err.message || null,
      });
    }
  }
);

module.exports = {
  connectStripe,
  BANTICO_ENCRYPTION_KEY,
};