"use strict";

// index.js

const { requestEmailCode } = require("./Onboarding/requestEmailCode");
const { getAuthToken } = require("./Onboarding/getAuthToken");
const { requestLogInEmailCode } = require("./Login/requestLogInEmailCode");
const { getLoginAuthToken } = require("./Login/getLoginAuthToken");

const { connectStripe } = require("./Integrations/stripe/connectStripe");
const {
  syncStripeHttp,
  syncStripeScheduled,
} = require("./Integrations/stripe/syncStripe");
const {
  createStripeSubscription,
} = require("./Integrations/stripe/stripeCreateSubscription");

const { connectDodo } = require("./Integrations/dodo/connectDodo");
const {
  syncDodoHttp,
  syncDodoScheduled,
} = require("./Integrations/dodo/syncDodo");

const { connectPolar } = require("./Integrations/polar/connectPolar");
const {
  syncPolarHttp,
  syncPolarScheduled,
} = require("./Integrations/polar/syncPolar");

const { connectSlackV2 } = require("./Integrations/slack/connectSlack");

const {
  sendPaidWelcomeEmail,
} = require("./Onboarding/sendPaidWelcomeEmail");

const {
  checkActivationEmails,
  getNotActivatedMixpanelProfiles,
} = require("./Emails/activationCheckInEmail");

const {
  sendWelcomeEmail,
  sendWelcomeEmailForPerson,
} = require("./Emails/welcomeEmail");



const {
  checkAtRiskEmails,
  getAtRiskMixpanelProfiles,
} = require("./Emails/atRiskEmail");




const {
  sendTeamInviteEmail,
} = require("./Onboarding/sendTeamInviteEmail");

const {
  acceptTeamInvite,
} = require("./Onboarding/acceptTeamInvite");

// Gmail OAuth onboarding
const {
  startGmailOAuth,
  gmailOAuthCallback,
  getGmailConnection,
  disconnectGmail,
} = require("./Onboarding/gmailOAuth");

const {
  connectSlack,
  sendSlackLeadActivityNotification,
  onTargetVisited,
} = require("./Integrations/slack/sendSlackLeadActivityNotification");

// Gmail
const {
  connectGmail,
  syncGmailInbox,
} = require("./Integrations/gmail/connectGmail");

const {
  composeFollowUpEmail,
} = require("./Integrations/gmail/ai/composeFollowUpEmail");

const { sendGmail } = require("./Integrations/gmail/ai/Sendgmail");

const {
  generateOverviewVisibility,
} = require("./Overview/generateOverviewVisibility");

const {
  syncRedditChatsFromZernio,
} = require("./Reddit/inbox/chats");

const {
  syncRedditCommentsFromZernio,
} = require("./Reddit/inbox/comments");

const {
  searchRedditPostsFromZernio,
  enrichRedditProfiles,
} = require("./Reddit/search/searchRedditPosts");

const {
  refreshTrackedRedditSearchesHourly,
} = require("./Reddit/find-opportunity/trackedSearchesHourly");

const {
  analyzeRedditRelationship,
} = require("./Reddit/Relationship/analyzeRedditRelationship");

const {
  analyzeOpportunityAlert,
} = require("./Reddit/Relationship/analyzeOpportunityAlert");

// Website / Offering AI Agent
const {
  analyzeOfferingWebsite,
} = require("./Reddit/Relationship/website_Offering");

const {
  generateRedditOpportunityReply,
} = require("./Reddit/Relationship/generateRedditOpportunityReply");

const {
  postRedditOpportunityComment,
} = require("./Reddit/Relationship/postRedditOpportunityComment");

const {
  sendRedditOpportunityDm,
} = require("./Reddit/Relationship/sendRedditOpportunityDm");

const {
  generateRedditOpportunityDmDraft,
} = require("./Reddit/Relationship/generateRedditOpportunityDmDraft");

// Reddit / Zernio OAuth connection
const {
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,
} = require("./Onboarding/zernioRedditConnect");

const {
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshZernioRedditNotificationFallback,
  refreshMyZernioRedditNotifications,
} = require("./Reddit/notifications/zernioRedditNotifications");

// Keep the analyzer grouped so Firebase exposes:
// redditProfileFunctions-analyzeAllRedditPeopleProfiles
const redditProfileFunctions = require(
  "./Reddit/Relationship/redditprofileanalysis",
);

const {
  monitorRelationshipWatchlistsHourly,
  refreshRelationshipWatchlistUser,
} = require("./Reddit/watchlists/watchListMonitor");

const {
  TaskAutoSettings,
  runTaskAutoSettings,
} = require("./Settings/TaskAutoSettings");

const {
  createStripePortalSession,
} = require("./Billing/createStripePortalSession");

const {
  stripeBillingWebhook,
} = require("./Billing/stripeWebhook");

const {
  stripeSandboxBillingWebhook,
} = require("./Billing/stripeWebhookTest");

const {
  createStripeSandboxPortalSession,
} = require("./Billing/createStripeSandboxPortalSession");



const {
  checkNeedsAttentionEmails,
  
} = require("./Emails/needsAttentionEmail");



const {
  checkInactiveEmails,
  getInactiveMixpanelProfiles,
} = require("./Emails/inactiveEmail");


const {
  sendActivityNotificationEmail,
  sendNewOpportunityEmail,
  sendWatchlistActivityEmail,
  sendTaskReminderEmails,
} = require("./Emails/platformNotification_email");





module.exports = {

  sendActivityNotificationEmail,
  sendNewOpportunityEmail,
  sendWatchlistActivityEmail,
  sendTaskReminderEmails,

    checkInactiveEmails,
  getInactiveMixpanelProfiles,
  
    checkNeedsAttentionEmails,

  checkAtRiskEmails,
  getAtRiskMixpanelProfiles,

    sendWelcomeEmail,
  sendWelcomeEmailForPerson,

  createStripeSandboxPortalSession,
  stripeSandboxBillingWebhook,
  stripeBillingWebhook,
  createStripePortalSession,

  TaskAutoSettings,
  runTaskAutoSettings,

  // Reddit Watchlists
  monitorRelationshipWatchlistsHourly,
  refreshRelationshipWatchlistUser,

  // Reddit profile analyzer group
  redditProfileFunctions,

  // Reddit / Zernio OAuth connection
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,

  // Reddit
  refreshMyZernioRedditNotifications,
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshZernioRedditNotificationFallback,
  generateRedditOpportunityDmDraft,
  sendRedditOpportunityDm,
  postRedditOpportunityComment,
  generateRedditOpportunityReply,
  analyzeOpportunityAlert,
  analyzeRedditRelationship,
  refreshTrackedRedditSearchesHourly,
  enrichRedditProfiles,
  searchRedditPostsFromZernio,
  syncRedditCommentsFromZernio,
  syncRedditChatsFromZernio,

  // Website / Offering AI Agent
  analyzeOfferingWebsite,

  // Overview
  generateOverviewVisibility,

  // Authentication
  requestEmailCode,
  getAuthToken,
  requestLogInEmailCode,
  getLoginAuthToken,

  // Onboarding
  sendPaidWelcomeEmail,
  checkActivationEmails,
    getNotActivatedMixpanelProfiles,
  sendTeamInviteEmail,
  acceptTeamInvite,

  // Gmail OAuth onboarding
  startGmailOAuth,
  gmailOAuthCallback,
  getGmailConnection,
  disconnectGmail,

  // Stripe
  connectStripe,
  syncStripeHttp,
  syncStripeScheduled,
  createStripeSubscription,

  // Dodo
  connectDodo,
  syncDodoHttp,
  syncDodoScheduled,

  // Polar
  connectPolar,
  syncPolarHttp,
  syncPolarScheduled,

  // Gmail
  connectGmail,
  syncGmailInbox,
  composeFollowUpEmail,
  sendGmail,

  // Slack
  connectSlack,
  connectSlackV2,
  sendSlackLeadActivityNotification,
  onTargetVisited,
};
