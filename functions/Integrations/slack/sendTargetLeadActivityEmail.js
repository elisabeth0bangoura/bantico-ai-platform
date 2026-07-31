// Tracking/sendTargetLeadActivityEmail.js

const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { defineSecret } = require("firebase-functions/params");
const admin = require("firebase-admin");
const { Resend } = require("resend");

if (!admin.apps.length) {
  admin.initializeApp();
}

const db = admin.firestore();
const RESEND_API_KEY = defineSecret("RESEND_API_KEY");

const WEEKLY_PROCESSING_STALE_MS = 20 * 60 * 1000;
const NOTIFY_COOLDOWN_MS = 5 * 60 * 1000;
const DAILY_EMAIL_TIMEZONE = "Europe/Berlin";
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
const SUMMARY_WINDOW_DAYS = 7;
const MAX_LEADS_IN_EMAIL = 12;

const BOT_OR_PREVIEW_RE =
  /bot|crawler|spider|preview|facebookexternalhit|facebot|twitterbot|slackbot|discordbot|telegrambot|linkedinbot|redditbot|whatsapp|curl|python-requests|go-http-client|axios|node-fetch|headless|lighthouse|pagespeed/i;

const HOSTING_OR_PREVIEW_COMPANY_RE =
  /amazon|aws|amazon technologies|google cloud|google llc|microsoft|azure|digitalocean|hetzner|ovh|contabo|linode|akamai|cloudflare|fastly|vercel|netlify|facebook|meta platforms|reddit|discord|slack|twitter|x corp|linkedin|telegram|whatsapp/i;

const ISP_OR_NETWORK_COMPANY_RE =
  /vodafone|telekom|deutsche telekom|t-mobile|telefonica|o2|orange|verizon|at&t|comcast|xfinity|charter|spectrum|bt|broadband|internet|fiber|fibre|cable|wireless|mobile|cellular|network|communications|telecom|isp/i;

const ts = () => admin.firestore.FieldValue.serverTimestamp();

function safeString(value, fallback = "") {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value).trim();
  }
  return fallback;
}

function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function timestampToMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  if (typeof value.toDate === "function") return value.toDate().getTime();
  if (typeof value.seconds === "number") return value.seconds * 1000;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  return 0;
}

function toDateLabel(date) {
  return date.toISOString().slice(0, 10);
}

function getWeeklyWindow() {
  const end = new Date();
  const start = new Date(end.getTime() - SUMMARY_WINDOW_DAYS * ONE_DAY_MS);
  const weekId = `${toDateLabel(start)}_to_${toDateLabel(end)}`;

  return {
    start,
    end,
    weekId,
    startTimestamp: admin.firestore.Timestamp.fromDate(start),
    endTimestamp: admin.firestore.Timestamp.fromDate(end),
  };
}

function getAppBaseUrl() {
  return String(
    process.env.BANTICO_APP_URL ||
      process.env.NEXT_PUBLIC_APP_URL ||
      "https://app.bantico.com"
  ).replace(/\/+$/, "");
}

function buildTargetJourneyUrl({ uid, projectId, campaignId, targetId }) {
  const baseUrl = getAppBaseUrl();
  const url = new URL(
    `${baseUrl}/campaigns/targeted/${encodeURIComponent(
      campaignId
    )}/${encodeURIComponent(targetId)}`
  );

  if (uid) {
    url.searchParams.set("workspaceId", uid);
    url.searchParams.set("businessId", uid);
    url.searchParams.set("ownerUid", uid);
  }

  if (projectId) {
    url.searchParams.set("projectId", projectId);
  }

  return url.toString();
}

function buildTargetedCampaignOverviewUrl({ uid, projectId, campaignId }) {
  const baseUrl = getAppBaseUrl();
  const url = new URL(
    `${baseUrl}/campaigns/targeted/${encodeURIComponent(campaignId)}/overview`
  );

  if (uid) {
    url.searchParams.set("workspaceId", uid);
    url.searchParams.set("businessId", uid);
    url.searchParams.set("ownerUid", uid);
  }

  if (projectId) {
    url.searchParams.set("projectId", projectId);
  }

  return url.toString();
}

function cleanPageLabel(value) {
  const raw = safeString(value);
  if (!raw) return "";

  try {
    const parsed = new URL(raw, "https://bantico.local");
    return parsed.pathname || "/";
  } catch (_) {
    return raw.split("?")[0].trim() || raw;
  }
}

function getPageLabel(data) {
  return (
    cleanPageLabel(data?.lastPage) ||
    cleanPageLabel(data?.lastPagePath) ||
    cleanPageLabel(data?.page) ||
    cleanPageLabel(data?.pagePath) ||
    cleanPageLabel(data?.lastUrl) ||
    cleanPageLabel(data?.url) ||
    "/"
  );
}

function getPageUrl(data) {
  return safeString(data?.lastUrl) || safeString(data?.url) || "";
}

function normalizeEventType(value) {
  const raw = safeString(value);
  if (!raw) return "pageview";

  if (
    raw === "page_view" ||
    raw === "page-view" ||
    raw === "pageView" ||
    raw === "visit"
  ) {
    return "pageview";
  }

  return raw;
}

function getActivityLabel(eventType, customEventName) {
  const clean = normalizeEventType(eventType);
  const custom = safeString(customEventName);

  if (clean === "pageview") return "Website visit";
  if (clean === "custom_event" && custom) {
    return custom
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (clean === "custom_event") return "Custom event";
  if (clean === "signup_started") return "Sign-up started";
  if (clean === "signup_completed") return "Sign-up completed";
  if (clean === "checkout_started") return "Checkout started";
  if (clean === "payment_completed") return "Payment completed";
  if (clean === "pricing_view") return "Pricing viewed";
  if (clean === "button_click") return "Button clicked";

  return "Website activity";
}

function normalizeSourceLabel(value) {
  const raw = safeString(value);
  if (!raw) return "Unknown";

  const lower = raw.toLowerCase();

  if (lower === "email") return "Email";
  if (lower === "reddit") return "Reddit";
  if (lower === "linkedin") return "LinkedIn";
  if (lower === "instagram") return "Instagram";
  if (lower === "x" || lower === "twitter") return "X";
  if (lower === "whatsapp") return "WhatsApp";
  if (lower === "slack") return "Slack";
  if (lower === "discord") return "Discord";
  if (lower === "direct") return "Direct";

  return raw;
}

function isEmailWorthyEventType(eventType) {
  const type = normalizeEventType(eventType);

  if (type === "heartbeat") return false;
  if (type === "exit") return false;
  if (type === "dropoff") return false;

  return true;
}

function getCompanyNetworkHaystack(data = {}) {
  return [
    data.companyName,
    data.companyDomain,
    data.companyType,
    data.networkName,
    data.networkDomain,
    data.networkType,
    data.ipOrg,
    data.ipCompanyKind,
  ]
    .map((v) => safeString(v))
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function getBotPreviewHaystack(data = {}) {
  return [data.userAgent, data.ua, data.browser, data.os]
    .map((v) => safeString(v))
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function isLikelyPreviewOrCrawler(data = {}) {
  const companyHaystack = getCompanyNetworkHaystack(data);
  const botHaystack = getBotPreviewHaystack(data);
  const kind = safeString(data.ipCompanyKind).toLowerCase();

  if (BOT_OR_PREVIEW_RE.test(botHaystack)) return true;
  if (kind === "hosting") return true;
  if (HOSTING_OR_PREVIEW_COMPANY_RE.test(companyHaystack)) return true;

  return false;
}

function isLikelyIspOrCarrier(data = {}) {
  const haystack = getCompanyNetworkHaystack(data);
  const companyName = safeString(data.companyName).toLowerCase();
  const networkName = safeString(data.networkName).toLowerCase();
  const ipOrg = safeString(data.ipOrg).toLowerCase();

  if (ISP_OR_NETWORK_COMPANY_RE.test(haystack)) return true;
  if (ISP_OR_NETWORK_COMPANY_RE.test(companyName)) return true;
  if (ISP_OR_NETWORK_COMPANY_RE.test(networkName)) return true;
  if (ISP_OR_NETWORK_COMPANY_RE.test(ipOrg)) return true;

  return false;
}

function getTargetedLeadDisplayName(target = {}) {
  const explicitDisplayName = safeString(target.displayName);
  const explicitName = safeString(target.name || target.fullName || target.leadName);
  const explicitEmail = safeString(target.email || target.leadEmail);
  const explicitCompany = safeString(target.company || target.organization);
  const ipCompanyName = safeString(target.companyName);

  if (
    explicitDisplayName &&
    !isLikelyIspOrCarrier({ ...target, companyName: explicitDisplayName })
  ) {
    return explicitDisplayName;
  }

  if (
    explicitName &&
    !isLikelyIspOrCarrier({ ...target, companyName: explicitName })
  ) {
    return explicitName;
  }

  if (explicitEmail) return explicitEmail;

  if (
    explicitCompany &&
    !isLikelyIspOrCarrier({ ...target, companyName: explicitCompany })
  ) {
    return explicitCompany;
  }

  if (ipCompanyName && !isLikelyIspOrCarrier(target)) return ipCompanyName;

  return "A lead";
}

function ordinal(n) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;

  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function getVisitContext(sessionsCount, pageviewCount, page) {
  const pageLower = safeString(page).toLowerCase();
  const isPricing = pageLower.includes("pricing");
  const sessions = safeNumber(sessionsCount);

  if (isPricing && sessions >= 2) {
    return {
      emoji: "🔥",
      subjectSuffix: "is back on your pricing page",
      headline: "is back on your pricing page",
      signal: "High intent — pricing page",
    };
  }

  if (isPricing) {
    return {
      emoji: "🔥",
      subjectSuffix: "just visited your pricing page",
      headline: "just visited your pricing page",
      signal: "Pricing page",
    };
  }

  if (sessions >= 3) {
    return {
      emoji: "🔥",
      subjectSuffix: `visited ${sessions} times — high intent`,
      headline: `visited ${ordinal(sessions)} time — high intent`,
      signal: `High intent — ${sessions} visits`,
    };
  }

  if (sessions === 2) {
    return {
      emoji: "👀",
      subjectSuffix: "is back — 2nd visit",
      headline: "is back — 2nd visit",
      signal: "Returning visitor",
    };
  }

  return {
    emoji: "📍",
    subjectSuffix: "just visited your site",
    headline: "just visited your site",
    signal: "First visit",
  };
}

function hasActivity(data) {
  if (!data) return false;

  if (timestampToMillis(data.lastEventAt)) return true;
  if (timestampToMillis(data.lastActivityAt)) return true;
  if (timestampToMillis(data.lastSeenAt)) return true;
  if (timestampToMillis(data.lastVisitedAt)) return true;
  if (timestampToMillis(data.lastClickedAt)) return true;
  if (safeNumber(data.eventsCount) > 0) return true;
  if (safeNumber(data.events) > 0) return true;
  if (safeNumber(data.pageviewCount) > 0) return true;
  if (safeNumber(data.clicks) > 0) return true;
  if (safeNumber(data.sessionsCount) > 0) return true;
  if (safeString(data.lastPage)) return true;

  return false;
}

function didActivityChange(before, after, beforeExists) {
  if (!hasActivity(after)) return false;
  if (!beforeExists) return true;

  const beforeLast =
    timestampToMillis(before.lastEventAt) ||
    timestampToMillis(before.lastActivityAt) ||
    timestampToMillis(before.lastSeenAt) ||
    timestampToMillis(before.lastVisitedAt);

  const afterLast =
    timestampToMillis(after.lastEventAt) ||
    timestampToMillis(after.lastActivityAt) ||
    timestampToMillis(after.lastSeenAt) ||
    timestampToMillis(after.lastVisitedAt);

  if (afterLast && afterLast !== beforeLast) return true;

  for (const field of [
    "eventsCount",
    "events",
    "pageviewCount",
    "clicks",
    "sessionsCount",
  ]) {
    if (safeNumber(after[field]) !== safeNumber(before[field])) return true;
  }

  if (safeString(after.lastPage) !== safeString(before.lastPage)) return true;

  return false;
}

function isInCooldown(target) {
  const lastNotifiedAt = timestampToMillis(target.lastEmailNotifiedAt);

  if (!lastNotifiedAt) return false;

  return Date.now() - lastNotifiedAt < NOTIFY_COOLDOWN_MS;
}

function getTargetedLeadEmailSkipReason(target = {}) {
  const eventType = normalizeEventType(
    target.lastEventType || target.lastActivityType || "pageview"
  );

  if (!isEmailWorthyEventType(eventType)) return "skipped_non_email_event";
  if (isLikelyPreviewOrCrawler(target)) return "skipped_preview_or_crawler";

  const pageviews = safeNumber(target.pageviewCount);
  const events = safeNumber(target.eventsCount || target.events);

  if (eventType === "pageview" && pageviews < 1 && events <= 1) {
    return "skipped_no_real_pageview";
  }

  return "";
}

async function resolveOwnerEmail(uid, business = {}, campaign = {}, targetOrVisitor = {}) {
  const emails = [
    safeString(targetOrVisitor?.emailTo),
    safeString(targetOrVisitor?.notificationEmail),
    safeString(campaign?.notificationEmail),
    safeString(business?.notificationEmail),
    safeString(business?.ownerEmail),
    safeString(business?.email),
  ];

  for (const email of emails) {
    if (email) return email;
  }

  try {
    const userRecord = await admin.auth().getUser(uid);
    return userRecord.email || "";
  } catch (_) {
    return "";
  }
}

function isPaidSubscriptionActive(business = {}) {
  const billing = business.billing || {};
  const plan = billing.plan || business.plan || {};

  const state = safeString(
    plan.state || plan.status || billing.state || billing.status
  ).toLowerCase();

  const planName = safeString(
    plan.planKey ||
      plan.key ||
      plan.tier ||
      plan.name ||
      billing.planKey ||
      billing.key ||
      billing.tier ||
      billing.name ||
      business.planKey ||
      business.planName
  ).toLowerCase();

  const hasStripeSubscription = Boolean(
    safeString(plan.stripeSubscriptionId) ||
      safeString(billing.stripeSubscriptionId) ||
      safeString(plan.stripePriceId) ||
      safeString(billing.stripePriceId)
  );

  const isFreeOrTrial =
    planName.includes("free") ||
    planName.includes("trial") ||
    !planName;

  const isPaidPlan =
    planName.includes("starter") ||
    planName.includes("growth") ||
    planName.includes("agency") ||
    planName.includes("custom") ||
    planName.includes("pro");

  if (hasStripeSubscription && !isFreeOrTrial) return true;

  if ((state === "active" || state === "trialing") && isPaidPlan && !isFreeOrTrial) {
    return true;
  }

  return false;
}

async function createUpgradePrompt({
  promptId,
  uid,
  projectId,
  campaignId,
  targetId,
  source,
  subject,
  followUpUrl,
  displayName,
  campaignName,
  page,
  signal,
}) {
  const cleanPromptId =
    safeString(promptId) || `${campaignId}_${targetId}_${source}_${Date.now()}`;

  const promptRef = db
    .collection("businesses")
    .doc(uid)
    .collection("UpgradePrompts")
    .doc(cleanPromptId);

  await promptRef.set(
    {
      status: "pending",
      reason: "notification_sent_without_active_subscription",
      sources: admin.firestore.FieldValue.arrayUnion(source),
      latestSource: safeString(source),
      ownerUid: uid,
      uid,
      projectId,
      campaignId,
      targetId,
      subject: safeString(subject),
      followUpUrl: safeString(followUpUrl),
      displayName: safeString(displayName),
      campaignName: safeString(campaignName),
      page: safeString(page),
      signal: safeString(signal),
      createdAt: ts(),
      updatedAt: ts(),
    },
    { merge: true }
  );

  console.log("[createUpgradePrompt] created", {
    uid,
    projectId,
    campaignId,
    targetId,
    source,
    promptId: cleanPromptId,
  });

  return cleanPromptId;
}

// ─────────────────────────────────────────────────────────────────────────────
// SLACK
// ─────────────────────────────────────────────────────────────────────────────

async function sendSlackNotification({
  webhookUrl,
  displayName,
  campaignName,
  page,
  source,
  visitContext,
  followUpUrl,
}) {
  const { emoji, headline, signal } = visitContext;

  const message = {
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `${emoji} *${displayName}* ${headline}`,
        },
      },
      {
        type: "section",
        fields: [
          { type: "mrkdwn", text: `*Campaign:*\n${campaignName}` },
          { type: "mrkdwn", text: `*Page:*\n${page}` },
          { type: "mrkdwn", text: `*Source:*\n${source}` },
          { type: "mrkdwn", text: `*Signal:*\n${signal}` },
        ],
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Follow Up →" },
            url: followUpUrl,
            style: "primary",
          },
        ],
      },
    ],
  };

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message),
  });

  if (!response.ok) {
    throw new Error(`Slack webhook failed: ${response.status}`);
  }
}

function buildTargetedLeadEmailHtml({
  displayName,
  campaignName,
  page,
  source,
  visitContext,
  followUpUrl,
}) {
  const { emoji, headline } = visitContext;

  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">
      ${escapeHtml(displayName)} ${escapeHtml(headline)} — ${escapeHtml(campaignName)}
    </div>
    <div style="margin:0;padding:0;background:#ffffff;font-family:Inter,Arial,sans-serif;color:#181925;line-height:1.5;">
      <div style="max-width:620px;margin:0 auto;padding:32px 24px;">
        <div style="margin-bottom:20px;">
          <span style="font-size:11px;color:#777;border:1px solid #f1f1f1;border-radius:999px;padding:4px 10px;">Bantico · Sales Signal</span>
        </div>
        <h1 style="margin:0 0 8px;font-size:24px;line-height:1.25;font-weight:700;color:#181925;">
          ${emoji} ${escapeHtml(displayName)} ${escapeHtml(headline)}
        </h1>
        <p style="margin:0 0 20px;color:#555;font-size:15px;">
          From your <strong>${escapeHtml(campaignName)}</strong> campaign. Now's the time to follow up.
        </p>
        <div style="padding:14px 16px;border:1px solid #eeeeee;border-radius:16px;background:#fafafa;margin-bottom:20px;">
          <p style="margin:0 0 8px;font-size:13px;color:#181925;"><span style="color:#777;">Campaign:</span> &nbsp;${escapeHtml(campaignName)}</p>
          <p style="margin:0 0 8px;font-size:13px;color:#181925;"><span style="color:#777;">Page:</span> &nbsp;${escapeHtml(page)}</p>
          <p style="margin:0 0 8px;font-size:13px;color:#181925;"><span style="color:#777;">Source:</span> &nbsp;${escapeHtml(source)}</p>
          <p style="margin:0;font-size:13px;color:#181925;"><span style="color:#777;">Signal:</span> &nbsp;${escapeHtml(visitContext.signal)}</p>
        </div>
        <a href="${escapeHtml(followUpUrl)}" style="display:inline-block;background:#181925;color:#ffffff;text-decoration:none;border-radius:999px;padding:11px 18px;font-size:14px;font-weight:600;">
          Follow Up →
        </a>
        <p style="margin:20px 0 0;color:#999;font-size:11px;">
          Bantico notifies you every time this lead visits so you know exactly when to reach out.
        </p>
      </div>
    </div>
  `;
}

// ─────────────────────────────────────────────────────────────────────────────
// Targeted campaigns — fires on every new visit (5min cooldown)
// ─────────────────────────────────────────────────────────────────────────────

const sendTargetLeadActivityEmail = onDocumentWritten(
  {
    region: "europe-west3",
    document:
      "businesses/{uid}/Projects/{projectId}/Campaigns/{campaignId}/Targets/{targetId}",
    secrets: [RESEND_API_KEY],
    timeoutSeconds: 30,
    maxInstances: 20,
  },
  async (event) => {
    const change = event.data;
    if (!change) return;

    const beforeExists = !!change.before?.exists;
    const afterExists = !!change.after?.exists;
    if (!afterExists) return;

    const beforeData = beforeExists ? change.before.data() || {} : {};
    const afterData = change.after.data() || {};
    const { uid, projectId, campaignId, targetId } = event.params;

    if (!didActivityChange(beforeData, afterData, beforeExists)) return;

    const eventType = normalizeEventType(
      afterData.lastEventType || afterData.lastActivityType || "pageview"
    );

    if (!isEmailWorthyEventType(eventType)) return;
    if (isInCooldown(afterData)) return;

    const skipReason = getTargetedLeadEmailSkipReason(afterData);
    if (skipReason) return;

    const targetRef = change.after.ref;
    const projectRef = db
      .collection("businesses")
      .doc(uid)
      .collection("Projects")
      .doc(projectId);
    const campaignRef = projectRef.collection("Campaigns").doc(campaignId);
    const businessRef = db.collection("businesses").doc(uid);

    const [campaignSnap, businessSnap] = await Promise.all([
      campaignRef.get(),
      businessRef.get(),
    ]);

    const campaign = campaignSnap.exists ? campaignSnap.data() || {} : {};
    const business = businessSnap.exists ? businessSnap.data() || {} : {};

    const hasActiveSubscription = isPaidSubscriptionActive(business);
    const notificationPromptId = `${campaignId}_${targetId}_${Date.now()}`;

    const displayName = getTargetedLeadDisplayName(afterData);
    const campaignName =
      safeString(campaign.name) ||
      safeString(afterData.campaignName) ||
      "your campaign";
    const page = getPageLabel(afterData);
    const source = normalizeSourceLabel(
      safeString(afterData.sourcePlatform) ||
        safeString(afterData.source) ||
        safeString(campaign.sourcePlatform) ||
        safeString(campaign.source) ||
        "Unknown"
    );
    const sessionsCount = safeNumber(afterData.sessionsCount);
    const pageviewCount = safeNumber(afterData.pageviewCount);
    const visitContext = getVisitContext(sessionsCount, pageviewCount, page);
    const followUpUrl = buildTargetJourneyUrl({
      uid,
      projectId,
      campaignId,
      targetId,
    });

    const to = await resolveOwnerEmail(uid, business, campaign, afterData);
    if (!to) return;

    const resend = new Resend(RESEND_API_KEY.value());
    const subject = `${visitContext.emoji} ${displayName} ${visitContext.subjectSuffix}`;
    const text = `${displayName} ${visitContext.headline}\n\nCampaign: ${campaignName}\nPage: ${page}\nSource: ${source}\nSignal: ${visitContext.signal}\n\nFollow up now:\n${followUpUrl}`;
    const html = buildTargetedLeadEmailHtml({
      displayName,
      campaignName,
      page,
      source,
      visitContext,
      followUpUrl,
    });

    try {
      await resend.emails.send({
        from:
          process.env.BANTICO_FROM_EMAIL ||
          "Bantico <notifications@bantico.com>",
        to,
        subject,
        text,
        html,
      });

      await targetRef.set(
        {
          lastEmailNotifiedAt: ts(),
          lastEmailSubject: subject,
          updatedAt: ts(),
        },
        { merge: true }
      );

      if (!hasActiveSubscription) {
        await createUpgradePrompt({
          promptId: notificationPromptId,
          uid,
          projectId,
          campaignId,
          targetId,
          source: "email",
          subject,
          followUpUrl,
          displayName,
          campaignName,
          page,
          signal: visitContext.signal,
        });
      }

      console.log("[sendTargetLeadActivityEmail] sent", {
        uid,
        campaignId,
        targetId,
        subject,
        to,
      });
    } catch (error) {
      console.error("[sendTargetLeadActivityEmail] failed", {
        uid,
        campaignId,
        targetId,
        error: error?.message,
      });
    }

    // ── Slack notification ──────────────────────────────────────────────────
    const slackWebhookUrl = safeString(business.slackWebhookUrl);

    if (slackWebhookUrl) {
      try {
        await sendSlackNotification({
          webhookUrl: slackWebhookUrl,
          displayName,
          campaignName,
          page,
          source,
          visitContext,
          followUpUrl,
        });

        if (!hasActiveSubscription) {
          await createUpgradePrompt({
            promptId: notificationPromptId,
            uid,
            projectId,
            campaignId,
            targetId,
            source: "slack",
            subject,
            followUpUrl,
            displayName,
            campaignName,
            page,
            signal: visitContext.signal,
          });
        }

        console.log("[sendTargetLeadActivityEmail] slack sent", {
          uid,
          campaignId,
          targetId,
        });
      } catch (error) {
        console.error("[sendTargetLeadActivityEmail] slack failed", {
          uid,
          campaignId,
          targetId,
          error: error?.message,
        });
      }
    }
  }
);

// ─────────────────────────────────────────────────────────────────────────────
// Weekly summary
// ─────────────────────────────────────────────────────────────────────────────

function parseTargetEventPath(path) {
  const parts = String(path || "").split("/");
  if (parts.length < 10) return null;

  const [
    businessesLiteral,
    uid,
    projectsLiteral,
    projectId,
    campaignsLiteral,
    campaignId,
    targetsLiteral,
    targetId,
    eventsLiteral,
    eventId,
  ] = parts;

  if (businessesLiteral !== "businesses") return null;
  if (projectsLiteral !== "Projects") return null;
  if (campaignsLiteral !== "Campaigns") return null;
  if (targetsLiteral !== "Targets") return null;
  if (eventsLiteral !== "events") return null;
  if (!uid || !projectId || !campaignId || !targetId || !eventId) return null;

  return { uid, projectId, campaignId, targetId, eventId };
}

function isSummaryWorthyEvent(eventData) {
  if (!isEmailWorthyEventType(eventData?.eventType || eventData?.type)) {
    return false;
  }

  if (isLikelyPreviewOrCrawler(eventData)) return false;

  return true;
}

function getEventCreatedAtMillis(eventData) {
  return (
    timestampToMillis(eventData?.createdAt) ||
    timestampToMillis(eventData?.timestamp) ||
    Date.now()
  );
}

function getSessionId(eventData, eventId) {
  return (
    safeString(eventData?.sessionId) ||
    safeString(eventData?.session_id) ||
    safeString(eventData?.session) ||
    `event:${eventId}`
  );
}

function addToMapCount(map, key, amount = 1) {
  const cleanKey = safeString(key);
  if (!cleanKey) return;

  map.set(cleanKey, (map.get(cleanKey) || 0) + amount);
}

function getTopMapKey(map, fallback = "") {
  let topKey = fallback;
  let topCount = -1;

  for (const [key, count] of map.entries()) {
    if (count > topCount) {
      topKey = key;
      topCount = count;
    }
  }

  return topKey;
}

function createEmptyTargetStats({ uid, projectId, campaignId, targetId }) {
  return {
    uid,
    projectId,
    campaignId,
    targetId,
    eventCount: 0,
    pageviews: 0,
    uniqueSessions: new Set(),
    uniquePages: new Set(),
    pricingViews: 0,
    signupStarted: 0,
    signupCompleted: 0,
    checkoutStarted: 0,
    paymentCompleted: 0,
    buttonClicks: 0,
    customEvents: 0,
    firstSeenMs: 0,
    lastSeenMs: 0,
    lastPage: "",
    lastSource: "",
    pages: new Map(),
    sources: new Map(),
    target: null,
    campaign: null,
    targetDisplayName: "A lead",
    campaignName: "your campaign",
    source: "Unknown",
    journeyUrl: "",
  };
}

function updateTargetStats(stats, eventData, eventId) {
  const eventType = normalizeEventType(eventData?.eventType || eventData?.type);
  const page = getPageLabel(eventData);
  const sessionId = getSessionId(eventData, eventId);
  const createdAtMs = getEventCreatedAtMillis(eventData);
  const source = normalizeSourceLabel(
    safeString(eventData?.sourcePlatform) || safeString(eventData?.source) || "Unknown"
  );

  stats.eventCount += 1;
  stats.uniqueSessions.add(sessionId);

  if (page) {
    stats.uniquePages.add(page);
    addToMapCount(stats.pages, page, 1);
  }

  addToMapCount(stats.sources, source, 1);

  if (!stats.firstSeenMs || createdAtMs < stats.firstSeenMs) {
    stats.firstSeenMs = createdAtMs;
  }

  if (!stats.lastSeenMs || createdAtMs > stats.lastSeenMs) {
    stats.lastSeenMs = createdAtMs;
    stats.lastPage = page;
    stats.lastSource = source;
  }

  if (eventType === "pageview") stats.pageviews += 1;
  if (eventType === "pricing_view" || page.toLowerCase().includes("pricing")) {
    stats.pricingViews += 1;
  }
  if (eventType === "signup_started") stats.signupStarted += 1;
  if (eventType === "signup_completed") stats.signupCompleted += 1;
  if (eventType === "checkout_started") stats.checkoutStarted += 1;
  if (eventType === "payment_completed") stats.paymentCompleted += 1;
  if (eventType === "button_click") stats.buttonClicks += 1;
  if (eventType === "custom_event") stats.customEvents += 1;
}

function getWarmScore(stats) {
  return (
    stats.uniqueSessions.size * 4 +
    stats.pageviews * 1 +
    stats.pricingViews * 7 +
    stats.signupStarted * 10 +
    stats.checkoutStarted * 14 +
    stats.signupCompleted * 18 +
    stats.paymentCompleted * 30 +
    stats.buttonClicks * 2 +
    stats.customEvents * 2
  );
}

function getLeadInsight(stats) {
  const sessions = stats.uniqueSessions.size;

  if (stats.paymentCompleted > 0) return "Converted to paying customer";
  if (stats.signupCompleted > 0) return "Signed up after outreach";
  if (stats.checkoutStarted > 0) return "Started checkout";
  if (stats.signupStarted > 0) return "Started sign-up";
  if (stats.pricingViews > 0 && sessions >= 2) return "Returned and viewed pricing";
  if (stats.pricingViews > 0) return "Viewed pricing";
  if (sessions >= 3) return "Came back multiple times";
  if (sessions >= 2) return "Returned this week";

  return "Opened your tracked link";
}

function formatDateTime(ms) {
  if (!ms) return "Unknown";

  try {
    return new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: DAILY_EMAIL_TIMEZONE,
    }).format(new Date(ms));
  } catch (_) {
    return new Date(ms).toISOString();
  }
}

function pluralize(count, singular, plural = `${singular}s`) {
  return count === 1 ? `${count} ${singular}` : `${count} ${plural}`;
}

async function hydrateWeeklyStats(projectGroup) {
  const businessRef = db.collection("businesses").doc(projectGroup.uid);
  const projectRef = businessRef.collection("Projects").doc(projectGroup.projectId);

  const businessSnap = await businessRef.get();
  const projectSnap = await projectRef.get();

  const business = businessSnap.exists ? businessSnap.data() || {} : {};
  const project = projectSnap.exists ? projectSnap.data() || {} : {};
  const statsList = Array.from(projectGroup.targets.values());

  await Promise.all(
    statsList.map(async (stats) => {
      const campaignRef = projectRef.collection("Campaigns").doc(stats.campaignId);
      const targetRef = campaignRef.collection("Targets").doc(stats.targetId);

      const [campaignSnap, targetSnap] = await Promise.all([
        campaignRef.get(),
        targetRef.get(),
      ]);

      const campaign = campaignSnap.exists ? campaignSnap.data() || {} : {};
      const target = targetSnap.exists ? targetSnap.data() || {} : {};

      stats.target = target;
      stats.campaign = campaign;
      stats.targetDisplayName = getTargetedLeadDisplayName(target);
      stats.campaignName =
        safeString(campaign.name) || safeString(target.campaignName) || "your campaign";
      stats.source =
        normalizeSourceLabel(
          safeString(target.sourcePlatform) ||
            safeString(target.source) ||
            safeString(campaign.sourcePlatform) ||
            getTopMapKey(stats.sources, "Unknown")
        ) || "Unknown";
      stats.journeyUrl = buildTargetJourneyUrl({
        uid: stats.uid,
        projectId: stats.projectId,
        campaignId: stats.campaignId,
        targetId: stats.targetId,
      });
    })
  );

  return { business, project, statsList };
}

function calculateWeeklyTotals(statsList) {
  return statsList.reduce(
    (acc, stats) => {
      acc.activeLeads += 1;
      acc.sessions += stats.uniqueSessions.size;
      acc.pageviews += stats.pageviews;
      acc.uniquePages += stats.uniquePages.size;
      acc.pricingViews += stats.pricingViews;
      acc.signupStarted += stats.signupStarted;
      acc.signupCompleted += stats.signupCompleted;
      acc.checkoutStarted += stats.checkoutStarted;
      acc.paymentCompleted += stats.paymentCompleted;
      return acc;
    },
    {
      activeLeads: 0,
      sessions: 0,
      pageviews: 0,
      uniquePages: 0,
      pricingViews: 0,
      signupStarted: 0,
      signupCompleted: 0,
      checkoutStarted: 0,
      paymentCompleted: 0,
    }
  );
}

function buildWeeklyEmailHtml({
  ownerUid,
  projectId,
  projectName,
  weekId,
  windowStart,
  windowEnd,
  statsList,
  totals,
}) {
  const rowHtml = statsList
    .slice(0, MAX_LEADS_IN_EMAIL)
    .map((stats) => {
      const sessions = stats.uniqueSessions.size;
      const insight = getLeadInsight(stats);
      const lastSeen = formatDateTime(stats.lastSeenMs);
      const lastPage = stats.lastPage || getTopMapKey(stats.pages, "/");

      return `
      <tr>
        <td style="padding:14px 0;border-bottom:1px solid #eeeeee;vertical-align:top;">
          <div style="font-size:14px;font-weight:700;color:#181925;margin-bottom:3px;">${escapeHtml(stats.targetDisplayName)}</div>
          <div style="font-size:12px;color:#777;">${escapeHtml(stats.campaignName)} · ${escapeHtml(stats.source)}</div>
        </td>
        <td style="padding:14px 0;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:right;">
          <div style="font-size:13px;font-weight:700;color:#181925;">${escapeHtml(pluralize(sessions, "session"))}</div>
          <div style="font-size:12px;color:#777;">${escapeHtml(pluralize(stats.pageviews, "pageview"))}</div>
        </td>
        <td style="padding:14px 0;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:right;">
          <div style="font-size:13px;font-weight:700;color:#181925;">${escapeHtml(insight)}</div>
          <div style="font-size:12px;color:#777;">Last: ${escapeHtml(lastPage)}</div>
        </td>
        <td style="padding:14px 0;border-bottom:1px solid #eeeeee;vertical-align:top;text-align:right;">
          <a href="${escapeHtml(stats.journeyUrl)}" style="display:inline-block;background:#181925;color:#ffffff;text-decoration:none;border-radius:999px;padding:8px 12px;font-size:12px;font-weight:600;">Follow Up →</a>
          <div style="font-size:11px;color:#999;margin-top:6px;">${escapeHtml(lastSeen)}</div>
        </td>
      </tr>`;
    })
    .join("");

  const campaignUrl =
    statsList[0]?.campaignId &&
    buildTargetedCampaignOverviewUrl({
      uid: ownerUid,
      projectId,
      campaignId: statsList[0].campaignId,
    });

  return `
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">Weekly Bantico summary: ${totals.activeLeads} leads came back this week.</div>
    <div style="margin:0;padding:0;background:#ffffff;font-family:Inter,Arial,sans-serif;color:#181925;line-height:1.5;">
      <div style="max-width:720px;margin:0 auto;padding:32px 24px;">
        <div style="margin-bottom:22px;"><div style="display:inline-flex;align-items:center;border:1px solid #f1f1f1;border-radius:999px;padding:6px 10px;color:#777;font-size:12px;">Bantico weekly lead summary</div></div>
        <h1 style="margin:0 0 10px;font-size:25px;font-weight:700;color:#181925;">${totals.activeLeads} leads came back this week</h1>
        <p style="margin:0 0 22px;color:#555;font-size:15px;">From ${escapeHtml(toDateLabel(windowStart))} to ${escapeHtml(toDateLabel(windowEnd))}${projectName ? ` · <strong>${escapeHtml(projectName)}</strong>` : ""}.</p>
        <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:24px;">
          <div style="padding:14px;border:1px solid #eeeeee;border-radius:16px;background:#fafafa;"><div style="font-size:20px;font-weight:700;color:#181925;">${totals.activeLeads}</div><div style="font-size:12px;color:#777;">Active leads</div></div>
          <div style="padding:14px;border:1px solid #eeeeee;border-radius:16px;background:#fafafa;"><div style="font-size:20px;font-weight:700;color:#181925;">${totals.sessions}</div><div style="font-size:12px;color:#777;">Sessions</div></div>
          <div style="padding:14px;border:1px solid #eeeeee;border-radius:16px;background:#fafafa;"><div style="font-size:20px;font-weight:700;color:#181925;">${totals.pageviews}</div><div style="font-size:12px;color:#777;">Pageviews</div></div>
          <div style="padding:14px;border:1px solid #eeeeee;border-radius:16px;background:#fafafa;"><div style="font-size:20px;font-weight:700;color:#181925;">${totals.pricingViews}</div><div style="font-size:12px;color:#777;">Pricing views</div></div>
        </div>
        <div style="border:1px solid #eeeeee;border-radius:18px;background:#ffffff;padding:0 18px;margin-bottom:22px;">
          <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">
            <thead><tr>
              <th align="left" style="padding:14px 0;border-bottom:1px solid #eeeeee;font-size:11px;color:#999;text-transform:uppercase;">Lead</th>
              <th align="right" style="padding:14px 0;border-bottom:1px solid #eeeeee;font-size:11px;color:#999;text-transform:uppercase;">Activity</th>
              <th align="right" style="padding:14px 0;border-bottom:1px solid #eeeeee;font-size:11px;color:#999;text-transform:uppercase;">Signal</th>
              <th align="right" style="padding:14px 0;border-bottom:1px solid #eeeeee;font-size:11px;color:#999;text-transform:uppercase;">Action</th>
            </tr></thead>
            <tbody>${rowHtml}</tbody>
          </table>
        </div>
        ${statsList.length > MAX_LEADS_IN_EMAIL ? `<p style="margin:0 0 18px;color:#777;font-size:13px;">Showing top ${MAX_LEADS_IN_EMAIL} of ${statsList.length} active leads.</p>` : ""}
        ${campaignUrl ? `<a href="${escapeHtml(campaignUrl)}" style="display:inline-block;background:#181925;color:#ffffff;text-decoration:none;border-radius:999px;padding:11px 18px;font-size:14px;font-weight:600;">View all leads →</a>` : ""}
        <p style="margin:22px 0 0;color:#999;font-size:12px;">Summary ID: ${escapeHtml(weekId)}</p>
      </div>
    </div>`;
}

function buildWeeklyEmailText({
  projectName,
  windowStart,
  windowEnd,
  statsList,
  totals,
}) {
  const lines = [
    "Weekly Bantico lead summary",
    "",
    `${totals.activeLeads} active leads, ${totals.sessions} sessions, ${totals.pageviews} pageviews.`,
    `${toDateLabel(windowStart)} to ${toDateLabel(windowEnd)}${projectName ? ` · ${projectName}` : ""}`,
    "",
  ];

  statsList.slice(0, MAX_LEADS_IN_EMAIL).forEach((stats, i) => {
    lines.push(`${i + 1}. ${stats.targetDisplayName}`);
    lines.push(`Campaign: ${stats.campaignName}`);
    lines.push(`Signal: ${getLeadInsight(stats)}`);
    lines.push(
      `Activity: ${pluralize(stats.uniqueSessions.size, "session")}, ${pluralize(stats.pageviews, "pageview")}`
    );
    if (stats.pricingViews > 0) lines.push(`Pricing views: ${stats.pricingViews}`);
    lines.push(`Follow up: ${stats.journeyUrl}`);
    lines.push("");
  });

  return lines.join("\n");
}

async function acquireSummaryLock(summaryRef) {
  return db.runTransaction(async (txn) => {
    const snap = await txn.get(summaryRef);

    if (snap.exists) {
      const data = snap.data() || {};
      const status = safeString(data.status);

      if (status === "sent") return false;

      if (status === "processing") {
        const startedAt =
          timestampToMillis(data.processingStartedAt) ||
          timestampToMillis(data.updatedAt);

        if (startedAt && Date.now() - startedAt < WEEKLY_PROCESSING_STALE_MS) {
          return false;
        }
      }
    }

    txn.set(
      summaryRef,
      {
        status: "processing",
        processingStartedAt: ts(),
        updatedAt: ts(),
        ...(snap.exists ? {} : { createdAt: ts() }),
      },
      { merge: true }
    );

    return true;
  });
}

const sendWeeklyLeadActivitySummary = onSchedule(
  {
    region: "europe-west3",
    schedule: "every monday 09:00",
    timeZone: DAILY_EMAIL_TIMEZONE,
    secrets: [RESEND_API_KEY],
    timeoutSeconds: 540,
    memory: "512MiB",
    maxInstances: 1,
  },
  async () => {
    const { start, end, weekId, startTimestamp, endTimestamp } = getWeeklyWindow();

    console.log("[sendWeeklyLeadActivitySummary] started", { weekId });

    const eventsSnap = await db
      .collectionGroup("events")
      .where("createdAt", ">=", startTimestamp)
      .where("createdAt", "<", endTimestamp)
      .get();

    const projectGroups = new Map();

    eventsSnap.forEach((docSnap) => {
      const pathInfo = parseTargetEventPath(docSnap.ref.path);
      if (!pathInfo) return;

      const eventData = docSnap.data() || {};
      if (!isSummaryWorthyEvent(eventData)) return;

      const { uid, projectId, campaignId, targetId, eventId } = pathInfo;
      const projectKey = `${uid}::${projectId}`;
      const targetKey = `${campaignId}::${targetId}`;

      if (!projectGroups.has(projectKey)) {
        projectGroups.set(projectKey, {
          uid,
          projectId,
          targets: new Map(),
        });
      }

      const projectGroup = projectGroups.get(projectKey);

      if (!projectGroup.targets.has(targetKey)) {
        projectGroup.targets.set(
          targetKey,
          createEmptyTargetStats({ uid, projectId, campaignId, targetId })
        );
      }

      updateTargetStats(projectGroup.targets.get(targetKey), eventData, eventId);
    });

    if (projectGroups.size === 0) {
      console.log("[sendWeeklyLeadActivitySummary] no activity", { weekId });
      return;
    }

    const resend = new Resend(RESEND_API_KEY.value());

    for (const projectGroup of projectGroups.values()) {
      const projectRef = db
        .collection("businesses")
        .doc(projectGroup.uid)
        .collection("Projects")
        .doc(projectGroup.projectId);
      const summaryRef = projectRef.collection("WeeklyLeadSummaries").doc(weekId);

      const shouldProcess = await acquireSummaryLock(summaryRef);
      if (!shouldProcess) continue;

      try {
        const { business, project, statsList } = await hydrateWeeklyStats(
          projectGroup
        );

        const filteredStats = statsList
          .filter((s) => s.eventCount > 0)
          .sort((a, b) => {
            const d = getWarmScore(b) - getWarmScore(a);
            return d !== 0 ? d : b.lastSeenMs - a.lastSeenMs;
          });

        if (filteredStats.length === 0) {
          await summaryRef.set(
            {
              status: "skipped_no_activity",
              weekId,
              skippedAt: ts(),
              updatedAt: ts(),
            },
            { merge: true }
          );
          continue;
        }

        const to = await resolveOwnerEmail(projectGroup.uid, business);

        if (!to) {
          await summaryRef.set(
            {
              status: "skipped_no_email",
              weekId,
              skippedAt: ts(),
              updatedAt: ts(),
            },
            { merge: true }
          );
          continue;
        }

        const totals = calculateWeeklyTotals(filteredStats);
        const projectName =
          safeString(project.name) ||
          safeString(business.businessName) ||
          safeString(business.name) ||
          "";
        const subject = `${totals.activeLeads} lead${
          totals.activeLeads === 1 ? "" : "s"
        } came back this week`;
        const html = buildWeeklyEmailHtml({
          ownerUid: projectGroup.uid,
          projectId: projectGroup.projectId,
          projectName,
          weekId,
          windowStart: start,
          windowEnd: end,
          statsList: filteredStats,
          totals,
        });
        const text = buildWeeklyEmailText({
          projectName,
          windowStart: start,
          windowEnd: end,
          statsList: filteredStats,
          totals,
        });

        const result = await resend.emails.send({
          from:
            process.env.BANTICO_FROM_EMAIL ||
            "Bantico <notifications@bantico.com>",
          to,
          subject,
          text,
          html,
        });

        const resendEmailId = result?.data?.id || result?.id || "";

        await summaryRef.set(
          {
            status: "sent",
            weekId,
            ownerUid: projectGroup.uid,
            projectId: projectGroup.projectId,
            windowStart: admin.firestore.Timestamp.fromDate(start),
            windowEnd: admin.firestore.Timestamp.fromDate(end),
            emailTo: to,
            emailSentAt: ts(),
            resendEmailId,
            totalActiveLeads: totals.activeLeads,
            totalSessions: totals.sessions,
            totalPageviews: totals.pageviews,
            totalPricingViews: totals.pricingViews,
            updatedAt: ts(),
          },
          { merge: true }
        );

        console.log("[sendWeeklyLeadActivitySummary] sent", {
          uid: projectGroup.uid,
          weekId,
          to,
          totalActiveLeads: totals.activeLeads,
        });
      } catch (error) {
        console.error("[sendWeeklyLeadActivitySummary] failed", {
          uid: projectGroup.uid,
          weekId,
          error: error?.message,
        });

        await summaryRef.set(
          {
            status: "failed",
            error: error?.message || String(error),
            failedAt: ts(),
            updatedAt: ts(),
          },
          { merge: true }
        );
      }
    }

    console.log("[sendWeeklyLeadActivitySummary] finished", {
      weekId,
      projectCount: projectGroups.size,
    });
  }
);

module.exports = {
  sendTargetLeadActivityEmail,
  sendWeeklyLeadActivitySummary,
};