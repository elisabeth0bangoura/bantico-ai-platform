// Integrations/gmail/connectGmail.js

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();

const GOOGLE_CLIENT_ID = defineSecret("GOOGLE_CLIENT_ID");
const GOOGLE_CLIENT_SECRET = defineSecret("GOOGLE_CLIENT_SECRET");

const APP_BASE_URL = "https://app.bantico.com";
const REDIRECT_URI = "https://connectgmail-snzoakuexq-ey.a.run.app";
const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

function setCors(res) {
  res.set("Access-Control-Allow-Origin", "*");
  res.set("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  res.set("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

function encodeState(payload) {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function decodeState(rawState) {
  if (!rawState) {
    return {
      uid: "",
      from: "settings",
      returnTo: "",
      errorReturnTo: "",
    };
  }

  const value = String(rawState);

  try {
    const decoded = Buffer.from(value, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded);

    return {
      uid: parsed.uid || "",
      from: parsed.from || "settings",
      returnTo: parsed.returnTo || "",
      errorReturnTo: parsed.errorReturnTo || "",
    };
  } catch {}

  try {
    const parsed = JSON.parse(value);

    return {
      uid: parsed.uid || "",
      from: parsed.from || "settings",
      returnTo: parsed.returnTo || "",
      errorReturnTo: parsed.errorReturnTo || "",
    };
  } catch {}

  return {
    uid: value,
    from: "settings",
    returnTo: "",
    errorReturnTo: "",
  };
}

function isAllowedRedirectUrl(url) {
  if (!url) return false;

  try {
    const parsed = new URL(url);

    return (
      parsed.origin === "https://app.bantico.com" ||
      parsed.origin === "https://bantico.com" ||
      parsed.origin === "http://localhost:3000" ||
      parsed.origin === "http://localhost:3001" ||
      parsed.origin === "http://localhost:3002" ||
      parsed.origin === "http://localhost:3003" ||
      parsed.origin === "http://localhost:3004"
    );
  } catch {
    return false;
  }
}

function appendParams(url, paramsToAdd) {
  const parsed = new URL(url);

  Object.entries(paramsToAdd).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      parsed.searchParams.set(key, String(value));
    }
  });

  return parsed.toString();
}

function buildRedirectUrl({ from, gmail, reason, email, returnTo, errorReturnTo }) {
  const isError = gmail === "error";

  const preferredUrl = isError ? errorReturnTo : returnTo;

  if (isAllowedRedirectUrl(preferredUrl)) {
    return appendParams(preferredUrl, {
      gmail,
      reason,
      email,
    });
  }

  if (from === "onboarding") {
    const params = new URLSearchParams({
      step: isError ? "connectGmail" : "connectSlack",
      gmail,
    });

    if (reason) params.set("reason", reason);
    if (email) params.set("email", email);

    return `${APP_BASE_URL}/signup/add-username?${params.toString()}`;
  }

  const params = new URLSearchParams({
    gmail,
  });

  if (reason) params.set("reason", reason);
  if (email) params.set("email", email);

  return `${APP_BASE_URL}/settings?${params.toString()}`;
}

function buildGoogleOAuthUrl({ uid, from, returnTo, errorReturnTo }) {
  const state = encodeState({
    uid,
    from,
    returnTo,
    errorReturnTo,
  });

  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID.value(),
    redirect_uri: REDIRECT_URI,
    response_type: "code",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    scope: GMAIL_SEND_SCOPE,
    state,
  });

  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function getGmailEmail(accessToken) {
  try {
    const profileRes = await fetch(
      "https://gmail.googleapis.com/gmail/v1/users/me/profile",
      {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );

    const profileData = await profileRes.json();

    if (profileRes.ok && profileData?.emailAddress) {
      return profileData.emailAddress;
    }

    console.error("[connectGmail] Gmail profile failed", profileData);
  } catch (error) {
    console.error("[connectGmail] Gmail profile error", error?.message || error);
  }

  return "";
}

exports.connectGmail = onRequest(
  {
    region: "europe-west3",
    timeoutSeconds: 60,
    secrets: [GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET],
  },
  async (req, res) => {
    setCors(res);

    if (req.method === "OPTIONS") {
      return res.status(204).send("");
    }

    try {
      if (req.method === "GET" && !req.query.code) {
        const uid = String(req.query.uid || "");
        const from = String(req.query.from || "settings");
        const returnTo = String(req.query.returnTo || "");
        const errorReturnTo = String(req.query.errorReturnTo || "");

        if (!uid) {
          return res.status(400).send("Missing uid");
        }

        const authUrl = buildGoogleOAuthUrl({
          uid,
          from,
          returnTo,
          errorReturnTo,
        });

        return res.redirect(authUrl);
      }

      if (
        req.method === "POST" &&
        (req.body?.action === "start_gmail_oauth" ||
          req.body?.action === "start_oauth")
      ) {
        const uid = String(req.body.uid || "");
        const from = String(req.body.from || "settings");
        const returnTo = String(req.body.returnTo || "");
        const errorReturnTo = String(req.body.errorReturnTo || "");

        if (!uid) {
          return res.status(400).json({
            error: "Missing uid.",
          });
        }

        const authUrl = buildGoogleOAuthUrl({
          uid,
          from,
          returnTo,
          errorReturnTo,
        });

        return res.status(200).json({
          authUrl,
        });
      }

      if (req.method === "GET" && req.query.code) {
        const code = String(req.query.code || "");
        const state = decodeState(req.query.state);

        const uid = state.uid;
        const from = state.from || "settings";
        const returnTo = state.returnTo || "";
        const errorReturnTo = state.errorReturnTo || "";

        if (!uid) {
          return res.redirect(
            buildRedirectUrl({
              from,
              gmail: "error",
              reason: "missing_uid",
              returnTo,
              errorReturnTo,
            })
          );
        }

        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams({
            code,
            client_id: GOOGLE_CLIENT_ID.value(),
            client_secret: GOOGLE_CLIENT_SECRET.value(),
            redirect_uri: REDIRECT_URI,
            grant_type: "authorization_code",
          }),
        });

        const tokenData = await tokenRes.json();

        if (!tokenRes.ok || tokenData.error) {
          console.error("[connectGmail] token exchange failed", tokenData);

          return res.redirect(
            buildRedirectUrl({
              from,
              gmail: "error",
              reason: tokenData.error || "token_exchange_failed",
              returnTo,
              errorReturnTo,
            })
          );
        }

        const accessToken = tokenData.access_token || "";
        const refreshToken = tokenData.refresh_token || "";
        const expiresIn = Number(tokenData.expires_in || 3600);
        const scope = tokenData.scope || GMAIL_SEND_SCOPE;

        if (!accessToken) {
          return res.redirect(
            buildRedirectUrl({
              from,
              gmail: "error",
              reason: "missing_access_token",
              returnTo,
              errorReturnTo,
            })
          );
        }

        const gmailEmail = await getGmailEmail(accessToken);

        const expiresAt = admin.firestore.Timestamp.fromMillis(
          Date.now() + expiresIn * 1000
        );

        const integrationPayload = {
          provider: "gmail",
          connected: true,
          email: gmailEmail,
          scope,
          accessToken,
          expiresAt,
          connectedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        };

        if (refreshToken) {
          integrationPayload.refreshToken = refreshToken;
        }

        await Promise.all([
          db.collection("businesses").doc(uid).set(
            {
              gmailConnected: true,
              gmailEmail,
              gmailConnectedAt: admin.firestore.FieldValue.serverTimestamp(),

              integrations: {
                gmail: {
                  connected: true,
                  email: gmailEmail,
                  accessToken,
                  ...(refreshToken ? { refreshToken } : {}),
                  scope,
                  expiresAt,
                  connectedAt: admin.firestore.FieldValue.serverTimestamp(),
                  updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                },
              },

              onboarding: {
                step: "connect-gmail",
                gmailConnected: true,
                connectGmailConnectedAt:
                  admin.firestore.FieldValue.serverTimestamp(),
              },

              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          ),

          db
            .collection("businesses")
            .doc(uid)
            .collection("integrations")
            .doc("gmail")
            .set(integrationPayload, { merge: true }),

          db.collection("users").doc(uid).set(
            {
              gmailConnected: true,
              gmailEmail,
              onboarding: {
                step: "connect-gmail",
                gmailConnected: true,
                connectGmailConnectedAt:
                  admin.firestore.FieldValue.serverTimestamp(),
              },
              updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            },
            { merge: true }
          ),
        ]);

        console.log("[connectGmail] connected", {
          uid,
          gmailEmail,
          from,
        });

        return res.redirect(
          buildRedirectUrl({
            from,
            gmail: "connected",
            email: gmailEmail,
            returnTo,
            errorReturnTo,
          })
        );
      }

      return res.status(405).json({
        error: "Method not allowed.",
      });
    } catch (error) {
      console.error("[connectGmail] error", error?.message || error);

      return res.redirect(
        buildRedirectUrl({
          from: "onboarding",
          gmail: "error",
          reason: "server_error",
          errorReturnTo: "",
          returnTo: "",
        })
      );
    }
  }
);