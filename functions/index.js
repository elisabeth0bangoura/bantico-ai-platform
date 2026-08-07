// index.js

const { requestEmailCode } = require("./Onboarding/requestEmailCode");
const { getAuthToken } = require("./Onboarding/getAuthToken");

const {
  requestLogInEmailCode,
} = require("./Login/requestLogInEmailCode");

const {
  getLoginAuthToken,
} = require("./Login/getLoginAuthToken");

const {
  connectStripe,
} = require("./Integrations/stripe/connectStripe");

const {
  syncStripeHttp,
  syncStripeScheduled,
} = require("./Integrations/stripe/syncStripe");

const {
  createStripeSubscription,
} = require("./Integrations/stripe/stripeCreateSubscription");

const {
  connectDodo,
} = require("./Integrations/dodo/connectDodo");

const {
  syncDodoHttp,
  syncDodoScheduled,
} = require("./Integrations/dodo/syncDodo");

const {
  connectPolar,
} = require("./Integrations/polar/connectPolar");

const {
  syncPolarHttp,
  syncPolarScheduled,
} = require("./Integrations/polar/syncPolar");

const {
  connectSlackV2,
} = require("./Integrations/slack/connectSlack");

const {
  sendPaidWelcomeEmail,
} = require("./Onboarding/sendPaidWelcomeEmail");

const {
  sendTeamInviteEmail,
} = require("./Onboarding/sendTeamInviteEmail");

const {
  acceptTeamInvite,
} = require("./Onboarding/acceptTeamInvite");

const {
  connectSlack,
  sendSlackLeadActivityNotification,
  onTargetVisited,
} = require("./Integrations/slack/sendSlackLeadActivityNotification");

const {
  connectGmail,
} = require("./Integrations/gmail/connectGmail");

const {
  composeFollowUpEmail,
} = require("./Integrations/gmail/ai/composeFollowUpEmail");

const {
  sendGmail,
} = require("./Integrations/gmail/ai/Sendgmail");

const {
  createStripeConnectOnboardingLink,
  stripeConnectRefresh,
  syncStripeConnectStatus,
  stripeConnectWebhook,
} = require("./Payments/stripeConnect");

const {
  createClientWorkPaymentPage,
} = require("./Payments/createClientWorkPaymentPage");

const {
  syncStripePaymentLinks,
} = require("./Payments/syncStripePaymentLinks");

const {
  deletePaymentLink,
} = require("./Payments/deletePaymentLink");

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

const {
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshZernioRedditNotificationFallback,
  refreshMyZernioRedditNotifications,
} = require("./Reddit/notifications/zernioRedditNotifications");

// Keep the analyzer grouped so Firebase exposes:
// redditProfileFunctions-analyzeAllRedditPeopleProfiles
const redditProfileFunctions = require(
  "./Reddit/Relationship/redditprofileanalysis"
);

const {
  monitorRelationshipWatchlistsHourly,
  refreshRelationshipWatchlistUser,
} = require("./Reddit/watchlists/watchListMonitor");


module.exports = {
  // Reddit Watchlists
    monitorRelationshipWatchlistsHourly,
  refreshRelationshipWatchlistUser,
  // Reddit profile analyzer group
  redditProfileFunctions,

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

  // Overview
  generateOverviewVisibility,

  // Payments
  deletePaymentLink,
  createClientWorkPaymentPage,
  syncStripePaymentLinks,
  createStripeConnectOnboardingLink,
  stripeConnectRefresh,
  syncStripeConnectStatus,
  stripeConnectWebhook,

  // Authentication
  requestEmailCode,
  getAuthToken,
  requestLogInEmailCode,
  getLoginAuthToken,

  // Onboarding
  sendPaidWelcomeEmail,
  sendTeamInviteEmail,
  acceptTeamInvite,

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
  composeFollowUpEmail,
  sendGmail,

  // Slack
  connectSlack,
  connectSlackV2,
  sendSlackLeadActivityNotification,
  onTargetVisited,
};