// Tracking/sendSlackLeadActivityNotification.js
// Includes:
// - Slack OAuth connect function
// - Lead activity Slack notification function
// - Sends on every new visit with 5 minute cooldown
// - Dynamic Slack headline based on visit count / pricing activity
// - Firestore trigger: onTargetVisited — fires when a Target gets a new pageview

const { onRequest } = require("firebase-functions/v2/https");
const { onDocumentUpdated } = require("firebase-functions/v2/firestore");
const admin = require("firebase-admin");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();

const SLACK_COOLDOWN_MS = 5 * 60 * 1000;

function safeString(value, fallback = "") {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value).trim();
  }
  return fallback;
}

function safeNumber(value, fallback = 0) {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return fallback;
}

function normalizePage(value) {
  const raw = safeString(value);
  if (!raw) return "";

  try {
    const url = new URL(raw);
    return url.pathname || "/";
  } catch {
    return raw.split("?")[0].split("#")[0] || raw;
  }
}

function isPricingPage(value) {
  const page = normalizePage(value).toLowerCase();
  return (
    page.includes("pricing") ||
    page.includes("plans") ||
    page.includes("checkout") ||
    page.includes("demo")
  );
}

function getAppBaseUrl() {
  return String(
    process.env.BANTICO_APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://app.bantico.com"
  ).replace(/\/+$/, "");
}

function buildSettingsRedirect({
  uid,
  projectId,
  channelName,
  ok = true,
  error = "",
}) {
  const url = new URL(`${getAppBaseUrl()}/settings`);

  url.searchParams.set("tab", "integrations");

  if (uid) {
    url.searchParams.set("ownerUid", uid);
    url.searchParams.set("ownerUidForReads", uid);
    url.searchParams.set("businessId", uid);
    url.searchParams.set("workspaceId", uid);
  }

  if (projectId) {
    url.searchParams.set("projectId", projectId);
    url.searchParams.set("projectIdForReads", projectId);
  }

  if (ok) {
    url.searchParams.set("slack", "connected");
    if (channelName) url.searchParams.set("channel", channelName);
  } else {
    url.searchParams.set("slack", "error");
    if (error) url.searchParams.set("error", error);
  }

  return url.toString();
}

function parseSlackState(rawState) {
  const cleanState = safeString(rawState);

  if (!cleanState) {
    return {
      uid: "",
      projectId: "",
    };
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(cleanState, "base64url").toString("utf8")
    );

    return {
      uid: safeString(parsed.uid || parsed.ownerUid || parsed.businessId),
      projectId: safeString(parsed.projectId || parsed.projectIdForReads),
    };
  } catch (_) {
    return {
      uid: cleanState,
      projectId: "",
    };
  }
}

async function exchangeSlackCode(code) {
  const clientId = safeString(process.env.SLACK_CLIENT_ID);
  const clientSecret = safeString(process.env.SLACK_CLIENT_SECRET);

  if (!clientId) {
    throw new Error("Missing SLACK_CLIENT_ID.");
  }

  if (!clientSecret) {
    throw new Error("Missing SLACK_CLIENT_SECRET.");
  }

  const redirectUri =
    safeString(process.env.SLACK_REDIRECT_URI) ||
    "https://connectslack-snzoakuexq-ey.a.run.app";

  const body = new URLSearchParams();
  body.set("client_id", clientId);
  body.set("client_secret", clientSecret);
  body.set("code", code);
  body.set("redirect_uri", redirectUri);

  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });

  const data = await response.json().catch(() => null);

  if (!response.ok || !data?.ok) {
    throw new Error(
      data?.error || `Slack OAuth failed with status ${response.status}.`
    );
  }

  return data;
}

async function saveSlackConnection({ uid, projectId, slackData }) {
  const incomingWebhook = slackData?.incoming_webhook || {};

  const webhookUrl = safeString(incomingWebhook.url);
  const channelName = safeString(incomingWebhook.channel);
  const channelId = safeString(incomingWebhook.channel_id);
  const configurationUrl = safeString(incomingWebhook.configuration_url);

  const teamId = safeString(slackData?.team?.id);
  const teamName = safeString(slackData?.team?.name);

  const appId = safeString(slackData?.app_id);
  const botUserId = safeString(slackData?.bot_user_id);
  const authedUserId = safeString(slackData?.authed_user?.id);

  if (!uid) {
    throw new Error("Missing workspace uid from Slack state.");
  }

  if (!webhookUrl) {
    throw new Error("Slack did not return an incoming webhook URL.");
  }

  const now = admin.firestore.FieldValue.serverTimestamp();

  const slackConnection = {
    connected: true,
    status: "connected",
    provider: "slack",
    authType: "oauth",
    webhookUrl,
    slackWebhookUrl: webhookUrl,
    channelName,
    slackChannelName: channelName,
    channelId,
    slackChannelId: channelId,
    configurationUrl,
    slackConfigurationUrl: configurationUrl,
    teamId,
    slackTeamId: teamId,
    teamName,
    slackTeamName: teamName,
    appId,
    botUserId,
    authedUserId,
    connectedAt: now,
    updatedAt: now,
  };

  const businessRef = db.collection("businesses").doc(uid);

  await businessRef.set(
    {
      slackWebhookUrl: webhookUrl,
      slackChannelName: channelName,
      slackChannelId: channelId,
      slackTeamName: teamName,
      slackTeamId: teamId,
      slackConnected: true,
      slackConnectedAt: now,
      slackUpdatedAt: now,

      integrations: {
        slack: slackConnection,
      },

      updatedAt: now,
    },
    { merge: true }
  );

  await businessRef
    .collection("integrations")
    .doc("slack")
    .set(
      {
        ...slackConnection,
        businessId: uid,
        ownerUid: uid,
        ownerUidForReads: uid,
      },
      { merge: true }
    );

  if (projectId) {
    const projectRef = businessRef.collection("Projects").doc(projectId);

    await projectRef.set(
      {
        integrations: {
          slack: slackConnection,
        },
        slackWebhookUrl: webhookUrl,
        slackChannelName: channelName,
        slackChannelId: channelId,
        slackTeamName: teamName,
        slackTeamId: teamId,
        slackConnected: true,
        slackConnectedAt: now,
        updatedAt: now,
      },
      { merge: true }
    );

    await projectRef
      .collection("integrations")
      .doc("slack")
      .set(
        {
          ...slackConnection,
          businessId: uid,
          ownerUid: uid,
          ownerUidForReads: uid,
          projectId,
          projectIdForReads: projectId,
        },
        { merge: true }
      );
  }

  return {
    webhookUrl,
    channelName,
    channelId,
    teamName,
    teamId,
  };
}

async function getDocData(ref) {
  try {
    const snap = await ref.get();
    return snap.exists ? snap.data() || {} : {};
  } catch (error) {
    console.warn("[slack] failed to read doc", ref.path, error?.message);
    return {};
  }
}

async function resolveSlackConnection({ ownerUid, projectId }) {
  const businessRef = db.collection("businesses").doc(ownerUid);

  const candidates = [];

  if (projectId) {
    const projectRef = businessRef.collection("Projects").doc(projectId);

    candidates.push(projectRef.collection("integrations").doc("slack"));
    candidates.push(projectRef);
  }

  candidates.push(businessRef.collection("integrations").doc("slack"));
  candidates.push(businessRef);

  for (const ref of candidates) {
    const data = await getDocData(ref);

    const integrationSlack =
      data?.integrations && typeof data.integrations === "object"
        ? data.integrations.slack || {}
        : {};

    const webhookUrl =
      safeString(data.webhookUrl) ||
      safeString(data.slackWebhookUrl) ||
      safeString(integrationSlack.webhookUrl) ||
      safeString(integrationSlack.slackWebhookUrl);

    const connected =
      data.connected === true ||
      data.slackConnected === true ||
      integrationSlack.connected === true ||
      Boolean(webhookUrl);

    if (connected && webhookUrl) {
      return {
        webhookUrl,
        channelName:
          safeString(data.channelName) ||
          safeString(data.slackChannelName) ||
          safeString(integrationSlack.channelName) ||
          safeString(integrationSlack.slackChannelName),
        sourcePath: ref.path,
      };
    }
  }

  return {
    webhookUrl: "",
    channelName: "",
    sourcePath: "",
  };
}

function extractLeadIdentity(body = {}) {
  const ownerUid = safeString(
    body.ownerUid ||
      body.ownerId ||
      body.ownerUidForReads ||
      body.businessId ||
      body.workspaceId
  );

  const projectId = safeString(
    body.projectId || body.projectIdForReads || body.currentProjectId
  );

  const campaignId = safeString(body.campaignId || body.campaign);
  const leadId = safeString(body.leadId || body.targetId || body.target);

  return {
    ownerUid,
    projectId,
    campaignId,
    leadId,
  };
}

async function readLeadContext({ ownerUid, projectId, campaignId, leadId }) {
  const empty = {
    lead: {},
    campaign: {},
    leadRef: null,
    campaignRef: null,
  };

  if (!ownerUid || !projectId) return empty;

  const projectRef = db
    .collection("businesses")
    .doc(ownerUid)
    .collection("Projects")
    .doc(projectId);

  const campaignRef = campaignId
    ? projectRef.collection("Campaigns").doc(campaignId)
    : null;

  const leadRefs = [];

  if (campaignId && leadId) {
    leadRefs.push(
      projectRef
        .collection("Campaigns")
        .doc(campaignId)
        .collection("Leads")
        .doc(leadId)
    );
    leadRefs.push(
      projectRef
        .collection("Campaigns")
        .doc(campaignId)
        .collection("Targets")
        .doc(leadId)
    );
  }

  if (leadId) {
    leadRefs.push(projectRef.collection("Leads").doc(leadId));
  }

  let lead = {};
  let leadRef = null;

  for (const ref of leadRefs) {
    const data = await getDocData(ref);
    if (Object.keys(data).length > 0) {
      lead = data;
      leadRef = ref;
      break;
    }
  }

  const campaign = campaignRef ? await getDocData(campaignRef) : {};

  return {
    lead,
    campaign,
    leadRef,
    campaignRef,
  };
}

function getOrdinal(value) {
  const n = Math.max(1, Math.floor(value));

  if (n % 100 >= 11 && n % 100 <= 13) return `${n}th`;

  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

function buildLeadName(lead = {}, body = {}) {
  return (
    safeString(body.targetName) ||
    safeString(body.leadName) ||
    safeString(body.name) ||
    safeString(lead.targetName) ||
    safeString(lead.displayName) ||
    safeString(lead.name) ||
    safeString(lead.email) ||
    safeString(lead.targetEmail) ||
    safeString(lead.company) ||
    safeString(lead.targetCompany) ||
    "A lead"
  );
}

function buildCompanyName(lead = {}, body = {}) {
  return (
    safeString(body.targetCompany) ||
    safeString(body.company) ||
    safeString(lead.targetCompany) ||
    safeString(lead.company)
  );
}

function buildCampaignName(campaign = {}, body = {}) {
  return (
    safeString(body.campaignName) ||
    safeString(campaign.name) ||
    safeString(campaign.campaignName) ||
    "Campaign"
  );
}

function buildDashboardUrl({ ownerUid, projectId, campaignId, leadId }) {
  const url = new URL(`${getAppBaseUrl()}/campaigns/targeted/${campaignId}`);

  url.searchParams.set("ownerUid", ownerUid);
  url.searchParams.set("ownerUidForReads", ownerUid);
  url.searchParams.set("businessId", ownerUid);
  url.searchParams.set("workspaceId", ownerUid);
  url.searchParams.set("projectId", projectId);
  url.searchParams.set("projectIdForReads", projectId);

  if (leadId) url.searchParams.set("leadId", leadId);

  // Triggers BillingUpgradeModal on click-through if no active subscription
  url.searchParams.set("from", "slack");
  url.searchParams.set("notificationId", leadId || campaignId);

  return url.toString();
}

function buildSlackMessage({
  lead,
  campaign,
  body,
  ownerUid,
  projectId,
  campaignId,
  leadId,
  visitCount,
}) {
  const leadName = buildLeadName(lead, body);
  const companyName = buildCompanyName(lead, body);
  const campaignName = buildCampaignName(campaign, body);

  const page =
    safeString(body.page) ||
    normalizePage(body.url) ||
    normalizePage(body.href) ||
    safeString(body.path) ||
    "/";

  const href = safeString(body.href || body.url || body.currentUrl);
  const referrer = safeString(body.referrer || body.referer);
  const eventName = safeString(body.eventName || body.type || "page_view");

  const pricing = isPricingPage(page) || isPricingPage(href);
  const count = Math.max(1, visitCount);

  let headline = `📍 ${leadName} just visited your site`;

  if (pricing) {
    headline = `🔥 ${leadName} just visited your pricing page`;
  } else if (count === 2) {
    headline = `👀 ${leadName} is back — 2nd visit`;
  } else if (count >= 3) {
    headline = `🔥 ${leadName} visited ${count} times — high intent`;
  }

  const context = [
    companyName ? `Company: ${companyName}` : "",
    `Campaign: ${campaignName}`,
    page ? `Page: ${page}` : "",
    eventName ? `Event: ${eventName}` : "",
    referrer ? `Referrer: ${referrer}` : "",
  ].filter(Boolean);

  const dashboardUrl = buildDashboardUrl({
    ownerUid,
    projectId,
    campaignId,
    leadId,
  });

  return {
    text: headline,
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*${headline}*`,
        },
      },
      {
        type: "section",
        fields: context.slice(0, 10).map((line) => ({
          type: "mrkdwn",
          text: line,
        })),
      },
      ...(href
        ? [
            {
              type: "context",
              elements: [
                {
                  type: "mrkdwn",
                  text: `<${href}|Visited URL>`,
                },
              ],
            },
          ]
        : []),
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: {
              type: "plain_text",
              text: "Open in Bantico",
            },
            url: dashboardUrl,
          },
        ],
      },
    ],
  };
}

async function shouldSendNotification({ ownerUid, projectId, campaignId, leadId }) {
  const cooldownRef = db
    .collection("businesses")
    .doc(ownerUid)
    .collection("Projects")
    .doc(projectId)
    .collection("Campaigns")
    .doc(campaignId)
    .collection("NotificationState")
    .doc(`slack_${leadId || "unknown"}`);

  const nowMs = Date.now();

  const result = await db.runTransaction(async (tx) => {
    const snap = await tx.get(cooldownRef);
    const data = snap.exists ? snap.data() || {} : {};

    const lastSentMs =
      safeNumber(data.lastSentMs) ||
      (data.lastSentAt?.toMillis ? data.lastSentAt.toMillis() : 0);

    if (lastSentMs && nowMs - lastSentMs < SLACK_COOLDOWN_MS) {
      return {
        send: false,
        reason: "cooldown",
        lastSentMs,
      };
    }

    tx.set(
      cooldownRef,
      {
        lastSentMs: nowMs,
        lastSentAt: admin.firestore.FieldValue.serverTimestamp(),
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      },
      { merge: true }
    );

    return {
      send: true,
      reason: "ok",
      lastSentMs,
    };
  });

  return result;
}

async function incrementVisitCounters({ leadRef, campaignRef, body }) {
  const eventName = safeString(body.eventName || body.type || "page_view");
  const page = safeString(body.page) || normalizePage(body.url || body.href);
  const pricing = isPricingPage(page) || isPricingPage(body.url || body.href);

  const updates = {
    visitCount: admin.firestore.FieldValue.increment(1),
    visitsCount: admin.firestore.FieldValue.increment(1),
    pageviewCount: admin.firestore.FieldValue.increment(1),
    lastVisitedAt: admin.firestore.FieldValue.serverTimestamp(),
    lastActivityAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSeenAt: admin.firestore.FieldValue.serverTimestamp(),
    lastSeenPage: page || null,
    lastEventName: eventName || null,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };

  if (pricing) {
    updates.pricingViewCount = admin.firestore.FieldValue.increment(1);
    updates.lastPricingViewedAt = admin.firestore.FieldValue.serverTimestamp();
  }

  if (leadRef) {
    await leadRef.set(updates, { merge: true });
  }

  if (campaignRef) {
    const campaignUpdates = {
      visitorsCount: admin.firestore.FieldValue.increment(1),
      eventsCount: admin.firestore.FieldValue.increment(1),
      lastVisitedAt: admin.firestore.FieldValue.serverTimestamp(),
      lastActivityAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    if (pricing) {
      campaignUpdates.pricingViewCount =
        admin.firestore.FieldValue.increment(1);
    }

    await campaignRef.set(campaignUpdates, { merge: true });
  }
}

async function postToSlack(webhookUrl, message) {
  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(message),
  });

  const text = await response.text().catch(() => "");

  if (!response.ok) {
    throw new Error(
      `Slack webhook failed with status ${response.status}: ${text}`
    );
  }

  return text;
}

const connectSlack = onRequest(
  {
    region: "europe-west3",
    timeoutSeconds: 60,
    maxInstances: 10,
    cors: true,
    secrets: ["SLACK_CLIENT_SECRET"],
  },
  async (req, res) => {
    try {
      const code = safeString(req.query.code);
      const state = safeString(req.query.state);
      const slackError = safeString(req.query.error);

      const { uid, projectId } = parseSlackState(state);

      if (slackError) {
        return res.redirect(
          buildSettingsRedirect({
            uid,
            projectId,
            ok: false,
            error: slackError,
          })
        );
      }

      if (!code) {
        return res.redirect(
          buildSettingsRedirect({
            uid,
            projectId,
            ok: false,
            error: "missing_code",
          })
        );
      }

      if (!uid) {
        return res.redirect(
          buildSettingsRedirect({
            uid: "",
            projectId,
            ok: false,
            error: "missing_workspace",
          })
        );
      }

      const slackData = await exchangeSlackCode(code);

      const saved = await saveSlackConnection({
        uid,
        projectId,
        slackData,
      });

      return res.redirect(
        buildSettingsRedirect({
          uid,
          projectId,
          channelName: saved.channelName,
          ok: true,
        })
      );
    } catch (error) {
      console.error("[connectSlack] failed", {
        message: error?.message,
        stack: error?.stack,
      });

      const { uid, projectId } = parseSlackState(req.query.state);

      return res.redirect(
        buildSettingsRedirect({
          uid,
          projectId,
          ok: false,
          error: error?.message || "slack_connect_failed",
        })
      );
    }
  }
);

const sendSlackLeadActivityNotification = onRequest(
  {
    region: "europe-west3",
    timeoutSeconds: 60,
    maxInstances: 20,
    cors: true,
  },
  async (req, res) => {
    try {
      if (req.method === "OPTIONS") {
        return res.status(204).send("");
      }

      if (req.method !== "POST") {
        return res.status(405).json({
          ok: false,
          error: "Method not allowed.",
        });
      }

      const body = req.body && typeof req.body === "object" ? req.body : {};
      const { ownerUid, projectId, campaignId, leadId } =
        extractLeadIdentity(body);

      if (!ownerUid || !projectId || !campaignId) {
        return res.status(400).json({
          ok: false,
          error: "Missing ownerUid, projectId, or campaignId.",
          received: { ownerUid, projectId, campaignId, leadId },
        });
      }

      const slack = await resolveSlackConnection({ ownerUid, projectId });

      if (!slack.webhookUrl) {
        console.warn("[sendSlackLeadActivityNotification] no Slack webhook", {
          ownerUid,
          projectId,
          campaignId,
          leadId,
        });

        return res.status(200).json({
          ok: true,
          sent: false,
          reason: "no_slack_webhook",
        });
      }

      const { lead, campaign, leadRef, campaignRef } = await readLeadContext({
        ownerUid,
        projectId,
        campaignId,
        leadId,
      });

      const cooldown = await shouldSendNotification({
        ownerUid,
        projectId,
        campaignId,
        leadId,
      });

      if (!cooldown.send) {
        return res.status(200).json({
          ok: true,
          sent: false,
          reason: cooldown.reason,
        });
      }

      await incrementVisitCounters({
        leadRef,
        campaignRef,
        body,
      });

      const currentVisitCount =
        safeNumber(lead.visitCount) ||
        safeNumber(lead.visitsCount) ||
        safeNumber(lead.pageviewCount) ||
        0;

      const message = buildSlackMessage({
        lead,
        campaign,
        body,
        ownerUid,
        projectId,
        campaignId,
        leadId,
        visitCount: currentVisitCount + 1,
      });

      await postToSlack(slack.webhookUrl, message);

      return res.status(200).json({
        ok: true,
        sent: true,
        channelName: slack.channelName || null,
        sourcePath: slack.sourcePath || null,
      });
    } catch (error) {
      console.error("[sendSlackLeadActivityNotification] failed", {
        message: error?.message,
        stack: error?.stack,
      });

      return res.status(500).json({
        ok: false,
        error: error?.message || "Failed to send Slack notification.",
      });
    }
  }
);

// ── Firestore trigger ─────────────────────────────────────────────────────────
// Fires when a Target doc is updated and pageviewCount increases.
// Calls the existing Slack logic directly.

const onTargetVisited = onDocumentUpdated(
  {
    document:
      "businesses/{uid}/Projects/{projectId}/Campaigns/{campaignId}/Targets/{targetId}",
    region: "europe-west3",
  },
  async (event) => {
    try {
      const before = event.data.before.data() || {};
      const after = event.data.after.data() || {};

      const prevCount = safeNumber(before.pageviewCount);
      const nextCount = safeNumber(after.pageviewCount);

      // Only fire when a new pageview is counted
      if (nextCount <= prevCount) return null;

      const { uid, projectId, campaignId, targetId } = event.params;

      const slack = await resolveSlackConnection({
        ownerUid: uid,
        projectId,
      });

      if (!slack.webhookUrl) return null;

      const cooldown = await shouldSendNotification({
        ownerUid: uid,
        projectId,
        campaignId,
        leadId: targetId,
      });

      if (!cooldown.send) return null;

      const visitCount = nextCount;
      const page = safeString(after.lastPage) || "/";
      const url = safeString(after.lastUrl) || "";

      const body = {
        page,
        url,
        href: url,
        eventName: "pageview",
        campaignName: safeString(after.campaignName),
      };

      const lead = after;
      const campaign = {};

      const message = buildSlackMessage({
        lead,
        campaign,
        body,
        ownerUid: uid,
        projectId,
        campaignId,
        leadId: targetId,
        visitCount,
      });

      await postToSlack(slack.webhookUrl, message);

      console.log("[onTargetVisited] Slack sent", {
        uid,
        projectId,
        campaignId,
        targetId,
        page,
        visitCount,
      });
    } catch (err) {
      console.error("[onTargetVisited] failed", err?.message);
    }

    return null;
  }
);

const sendOpenCampaignVisitorSlackNotification =
  sendSlackLeadActivityNotification;

module.exports = {
  connectSlack,
  sendSlackLeadActivityNotification,
  sendOpenCampaignVisitorSlackNotification,
  onTargetVisited,
};