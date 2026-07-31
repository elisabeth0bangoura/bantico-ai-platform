// functions/Integrations/dodo/connectDodo.js

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const crypto = require("crypto");

const {
  auth,
  db,
  applyCors,
  handleOptions,
  getBody,
  ts,
} = require("../../Onboarding/shared");

const BANTICO_ENCRYPTION_KEY = defineSecret("BANTICO_ENCRYPTION_KEY");

function getBearerToken(req) {
  const header = req.headers.authorization || "";
  if (!header.startsWith("Bearer ")) return "";
  return header.slice(7).trim();
}

function safeString(value, fallback = "") {
  return typeof value === "string" ? value.trim() : fallback;
}

function normalizeDodoEnvironment(value) {
  const env = safeString(value).toLowerCase();

  if (env === "live" || env === "live_mode" || env === "production") {
    return "live_mode";
  }

  return "test_mode";
}

function getDodoBaseUrl(environment) {
  return environment === "live_mode"
    ? "https://live.dodopayments.com"
    : "https://test.dodopayments.com";
}

function isLikelyDodoApiKey(value = "") {
  const key = String(value || "").trim();

  // Dodo key formats may change, so keep this intentionally loose.
  // Real validation happens through API probes.
  return key.length >= 20 && !/\s/.test(key);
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

async function dodoRequest({ apiKey, environment, path, query = {} }) {
  const baseUrl = getDodoBaseUrl(environment);
  const url = new URL(`${baseUrl}${path}`);

  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && String(value).length > 0) {
      url.searchParams.set(key, String(value));
    }
  });

  const response = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    },
  });

  const text = await response.text();

  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }

  if (!response.ok) {
    const message =
      json?.error?.message ||
      json?.message ||
      json?.error ||
      text ||
      `Dodo API request failed with ${response.status}`;

    const error = new Error(message);
    error.status = response.status;
    error.body = json || text;
    throw error;
  }

  return json;
}

async function probe(name, fn) {
  try {
    const data = await fn();
    return {
      ok: true,
      name,
      count: Array.isArray(data?.items) ? data.items.length : null,
    };
  } catch (err) {
    return {
      ok: false,
      name,
      status: err?.status || null,
      message: err?.message || "Unknown Dodo error",
    };
  }
}

function getDodoConnectErrorMessage(err) {
  const status = Number(err?.status || 0);
  const message = String(err?.message || "").toLowerCase();

  if (status === 401 || status === 403 || message.includes("unauthorized")) {
    return "Invalid Dodo Payments API key. Please check and try again.";
  }

  if (message.includes("permission") || message.includes("forbidden")) {
    return "This Dodo Payments API key does not have enough read permissions.";
  }

  return "Failed to connect Dodo Payments.";
}

const connectDodo = onRequest(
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
        body.apiKey || body.dodoApiKey || body.secretKey || ""
      ).trim();

      if (!isLikelyDodoApiKey(apiKey)) {
        return res.status(400).json({
          error: "Please provide a valid Dodo Payments API key.",
        });
      }

      const environment = normalizeDodoEnvironment(
        body.environment || body.mode || body.dodoEnvironment
      );

      // Dodo read probes. Empty result is fine — we only need auth to succeed.
      const probes = await Promise.all([
        probe("customers", () =>
          dodoRequest({
            apiKey,
            environment,
            path: "/customers",
            query: { page_size: 1, page_number: 0 },
          })
        ),
        probe("subscriptions", () =>
          dodoRequest({
            apiKey,
            environment,
            path: "/subscriptions",
            query: { page_size: 1, page_number: 0 },
          })
        ),
        probe("payments", () =>
          dodoRequest({
            apiKey,
            environment,
            path: "/payments",
            query: { page_size: 1, page_number: 0 },
          })
        ),
        probe("products", () =>
          dodoRequest({
            apiKey,
            environment,
            path: "/products",
            query: { page_size: 1, page_number: 0 },
          })
        ),
      ]);

      const failed = probes.filter((p) => !p.ok);

      const requiredFailures = failed.filter((p) =>
        ["customers", "subscriptions", "payments"].includes(p.name)
      );

      if (requiredFailures.length > 0) {
        console.error("Dodo required read scope check failed:", requiredFailures);

        return res.status(400).json({
          error:
            "This Dodo Payments API key does not have enough read permissions or is invalid.",
          details: requiredFailures
            .map((f) => `${f.name}: ${f.message}`)
            .join(" | "),
          missingPermissions: requiredFailures.map((f) => f.name),
        });
      }

      const encryptedKey = encryptText(apiKey, BANTICO_ENCRYPTION_KEY.value());

      const projectRef = db
        .collection("businesses")
        .doc(uid)
        .collection("Projects")
        .doc(projectId);

      const integrationRef = projectRef.collection("integrations").doc("dodo");

      await integrationRef.set(
        {
          provider: "dodo",
          providerName: "Dodo Payments",
          status: "connected",

          ownerUid: uid,
          businessId: uid,
          projectId,

          environment,
          livemode: environment === "live_mode",

          keyCiphertext: encryptedKey,
          keyPreview: maskKey(apiKey),

          requiredReadsVerified: true,
          verifiedScopes: {
            customers: !failed.find((f) => f.name === "customers"),
            subscriptions: !failed.find((f) => f.name === "subscriptions"),
            payments: !failed.find((f) => f.name === "payments"),
            products: !failed.find((f) => f.name === "products"),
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
            dodo: {
              connected: true,
              environment,
              livemode: environment === "live_mode",
              updatedAt: ts(),
            },
          },
          revenueProviderStatus: "connected",
          revenueProviderIds: ["dodo"],
          primaryRevenueProviderId: "dodo",
          updatedAt: ts(),
        },
        { merge: true }
      );

      await db.collection("businesses").doc(uid).set(
        {
          lastConnectedProjectId: projectId,
          lastDodoProjectId: projectId,
          updatedAt: ts(),
        },
        { merge: true }
      );

      return res.status(200).json({
        ok: true,
        provider: "dodo",
        providerName: "Dodo Payments",
        projectId,
        environment,
        livemode: environment === "live_mode",
        probes: probes.reduce((acc, p) => {
          acc[p.name] = p.ok;
          return acc;
        }, {}),
      });
    } catch (err) {
      console.error("connectDodo error:", err);

      return res.status(500).json({
        error: getDodoConnectErrorMessage(err),
        details: err.message || null,
      });
    }
  }
);

module.exports = {
  connectDodo,
  BANTICO_ENCRYPTION_KEY,
};