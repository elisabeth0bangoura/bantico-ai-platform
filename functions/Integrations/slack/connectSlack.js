// Integrations/slack/connectSlack.js

const { onRequest } = require("firebase-functions/v2/https");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();

const SLACK_CLIENT_ID = defineSecret("SLACK_CLIENT_ID");
const SLACK_CLIENT_SECRET = defineSecret("SLACK_CLIENT_SECRET");

const APP_URL = "https://app.bantico.com";
const SLACK_REDIRECT_URI = "https://connectslackv2-snzoakuexq-ey.a.run.app";
const DEFAULT_PROJECT_ID = "bantico";

function parseSlackState(rawState) {
  if (!rawState) {
    return {
      uid: "",
      from: "settings",
    };
  }

  const stateString = Array.isArray(rawState) ? rawState[0] : String(rawState);

  try {
    const decoded = decodeURIComponent(stateString);
    const parsed = JSON.parse(decoded);

    return {
      uid: typeof parsed?.uid === "string" ? parsed.uid : "",
      from: parsed?.from === "onboarding" ? "onboarding" : "settings",
    };
  } catch {
    return {
      uid: stateString,
      from: "settings",
    };
  }
}

function addScopeParams(url, uid) {
  url.searchParams.set("ownerUid", uid);
  url.searchParams.set("ownerUidForReads", uid);
  url.searchParams.set("businessId", uid);
  url.searchParams.set("workspaceId", uid);
  url.searchParams.set("projectId", DEFAULT_PROJECT_ID);
  url.searchParams.set("projectIdForReads", DEFAULT_PROJECT_ID);
}

function redirectToError(res, from, uid, reason) {
  if (from === "onboarding") {
    const url = new URL(`${APP_URL}/signup/add-username`);

    url.searchParams.set("step", "connectSlack");
    url.searchParams.set("slack", "error");
    url.searchParams.set("reason", reason || "unknown_error");

    if (uid) {
      addScopeParams(url, uid);
    }

    return res.redirect(302, url.toString());
  }

  const url = new URL(`${APP_URL}/settings`);

  url.searchParams.set("tab", "integrations");
  url.searchParams.set("slack", "error");
  url.searchParams.set("reason", reason || "unknown_error");

  if (uid) {
    addScopeParams(url, uid);
  }

  return res.redirect(302, url.toString());
}

function buildPostSlackOnboardingUrl(uid, channelName) {
  const url = new URL(`${APP_URL}/signup/add-username`);

  url.searchParams.set("step", "connectSlack");
  url.searchParams.set("slack", "connected");

  addScopeParams(url, uid);

  if (channelName) {
    url.searchParams.set("channel", channelName);
  }

  return url.toString();
}

function buildSettingsSuccessUrl(uid, channelName) {
  const url = new URL(`${APP_URL}/settings`);

  url.searchParams.set("tab", "integrations");
  url.searchParams.set("slack", "connected");

  addScopeParams(url, uid);

  if (channelName) {
    url.searchParams.set("channel", channelName);
  }

  return url.toString();
}

exports.connectSlackV2 = onRequest(
  {
    region: "europe-west3",
    timeoutSeconds: 30,
    secrets: [SLACK_CLIENT_ID, SLACK_CLIENT_SECRET],
  },
  async (req, res) => {
    const code = Array.isArray(req.query.code)
      ? req.query.code[0]
      : req.query.code;

    const rawState = Array.isArray(req.query.state)
      ? req.query.state[0]
      : req.query.state;

    const { uid, from } = parseSlackState(rawState);

    console.log("[connectSlackV2] callback received", {
      hasCode: !!code,
      hasState: !!rawState,
      uid,
      from,
      redirectUri: SLACK_REDIRECT_URI,
    });

    if (!code) {
      return redirectToError(res, from, uid, "missing_code");
    }

    if (!rawState) {
      return redirectToError(res, from, uid, "missing_state");
    }

    if (!uid) {
      return redirectToError(res, from, uid, "missing_uid");
    }

    try {
      const params = new URLSearchParams({
        client_id: SLACK_CLIENT_ID.value(),
        client_secret: SLACK_CLIENT_SECRET.value(),
        code,
        redirect_uri: SLACK_REDIRECT_URI,
      });

      const response = await fetch("https://slack.com/api/oauth.v2.access", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: params.toString(),
      });

      const data = await response.json();

      if (!data.ok) {
        console.error("[connectSlackV2] Slack OAuth failed", {
          uid,
          from,
          error: data.error,
          redirectUri: SLACK_REDIRECT_URI,
        });

        return redirectToError(
          res,
          from,
          uid,
          data.error || "slack_oauth_failed"
        );
      }

      const webhookUrl = data.incoming_webhook?.url || "";
      const channelName = data.incoming_webhook?.channel || "";
      const teamName = data.team?.name || "";
      const teamId = data.team?.id || "";
      const appId = data.app_id || "";

      if (!webhookUrl) {
        console.error("[connectSlackV2] Missing incoming webhook", {
          uid,
          from,
          teamName,
          teamId,
        });

        return redirectToError(res, from, uid, "no_webhook");
      }

      await db.collection("businesses").doc(uid).set(
        {
          slackWebhookUrl: webhookUrl,
          slackChannelName: channelName,
          slackTeamName: teamName,
          slackTeamId: teamId,
          slackAppId: appId,
          slackConnected: true,
          slackConnectedAt: admin.firestore.FieldValue.serverTimestamp(),
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );

      console.log("[connectSlackV2] connected", {
        uid,
        from,
        channelName,
        teamName,
        teamId,
      });

      if (from === "onboarding") {
        return res.redirect(
          302,
          buildPostSlackOnboardingUrl(uid, channelName)
        );
      }

      return res.redirect(302, buildSettingsSuccessUrl(uid, channelName));
    } catch (error) {
      console.error("[connectSlackV2] error", {
        uid,
        from,
        message: error?.message,
      });

      return redirectToError(res, from, uid, "server_error");
    }
  }
);