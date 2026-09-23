"use strict";

// index.js

// Authentication / onboarding
const {
  requestEmailCode,
} = require("./Onboarding/requestEmailCode");

const {
  getAuthToken,
} = require("./Onboarding/getAuthToken");

const {
  requestLogInEmailCode,
} = require("./Login/requestLogInEmailCode");

const {
  getLoginAuthToken,
} = require("./Login/getLoginAuthToken");

const {
  sendTeamInviteEmail,
} = require("./Onboarding/sendTeamInviteEmail");

const {
  acceptTeamInvite,
} = require("./Onboarding/acceptTeamInvite");

// Website / Offering AI Agent
const {
  analyzeOfferingWebsite,
} = require("./Reddit/Relationship/website_Offering");

// Reddit / Zernio OAuth connection
const {
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,
} = require("./Onboarding/zernioRedditConnect");

// Reddit comments
const {
  syncRedditCommentsFromZernio,
} = require("./Reddit/inbox/comments");

// Reddit notifications
const {
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshMyZernioRedditNotifications,
  refreshZernioRedditNotificationFallback,
  notifyOnLinkedInInboxMessage,
  refreshMyLinkedInNotifications,
} = require("./Reddit/notifications/zernioRedditNotifications");

// Bantico lead discovery
const {
  findLeadsAutomatically,
  refillRedditAutopilotCampaigns,
  setLeadDiscoveryEnabled,
  searchRedditPostsFromZernio,
  enrichRedditProfiles,
} = require("./Reddit/search/searchRedditPosts");

// Reddit tracked-search scheduler
const {
  refreshTrackedRedditSearchesHourly,
} = require("./Reddit/find-opportunity/trackedSearchesHourly");

// Stripe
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

// Dodo
const {
  connectDodo,
} = require("./Integrations/dodo/connectDodo");

const {
  syncDodoHttp,
  syncDodoScheduled,
} = require("./Integrations/dodo/syncDodo");

// Polar
const {
  connectPolar,
} = require("./Integrations/polar/connectPolar");

const {
  syncPolarHttp,
  syncPolarScheduled,
} = require("./Integrations/polar/syncPolar");

// Gmail OAuth onboarding
const {
  startGmailOAuth,
  gmailOAuthCallback,
  getGmailConnection,
  disconnectGmail,
} = require("./Onboarding/gmailOAuth");

// Gmail
const {
  connectGmail,
  syncGmailInbox,
} = require("./Integrations/gmail/connectGmail");

const {
  composeFollowUpEmail,
} = require("./Integrations/gmail/ai/composeFollowUpEmail");

const {
  sendGmail,
} = require("./Integrations/gmail/ai/Sendgmail");

// Slack
const {
  connectSlackV2,
} = require("./Integrations/slack/connectSlack");

const {
  connectSlack,
  sendSlackLeadActivityNotification,
  onTargetVisited,
} = require("./Integrations/slack/sendSlackLeadActivityNotification");

// Lifecycle emails
const {
  checkActivationEmails,
  getNotActivatedMixpanelProfiles,
} = require("./Emails/activationCheckInEmail");

const {
  sendWelcomeEmail,
} = require("./Emails/welcomeEmail");

const {
  checkAtRiskEmails,
  getAtRiskMixpanelProfiles,
} = require("./Emails/atRiskEmail");

const {
  checkNeedsAttentionEmails,
} = require("./Emails/needsAttentionEmail");

const {
  checkInactiveEmails,
  getInactiveMixpanelProfiles,
} = require("./Emails/inactiveEmail");

// Overview
const {
  generateOverviewVisibility,
} = require("./Overview/generateOverviewVisibility");

// Reddit inbox + campaign outreach
const {
  syncRedditChatsFromZernio,
  runRedditCampaignOutreach,
  runRedditCampaignOutreachNow,
} = require("./Reddit/redditOutreach/runCampaignOutreach");

// Reddit Automation
const {
  automationOutreach_runAutomationFlows,
  automationOutreach_runAutomationFlowsNow,
} = require("./Reddit/automation_outreach/automation");

// Bantico monthly acquisition autopilot
const {
  runAcquisitionAutopilot,
  runAcquisitionAutopilotNow,
} = require("./Acquisition/AcquisitionAutopilot");

// Reddit Post Outreach community discovery
// IMPORTANT: communities.js exports findPostOutreachCommunities only.
const {
  findPostOutreachCommunities,
} = require("./Reddit/post-outreach/communities");

// Reddit Post Outreach drafts
const {
  generatePostOutreachDraft,
  savePostOutreachDraft,
} = require("./Reddit/post-outreach/posts");

// Reddit Post Outreach scheduling
const {
  schedulePostOutreachPost,
  publishPostOutreachPostNow,
  refreshPostOutreachStatus,
  retryRateLimitedPostOutreachPosts,
} = require("./Reddit/post-outreach/scheduling");

// Invite customer to their base
const {
  sendCustomerBaseInviteEmail,
  claimCustomerBaseInvite,
} = require("./Onboarding/customerBaseInvites");

// LinkedIn account connection
const {
  connectLinkedInAccount,
  getLinkedInAccountConnection,
  disconnectLinkedInAccount,
  linkedinAccountConnectionWebhook,
} = require("./LinkedIn/LinkedInAccountConnection");

// LinkedIn lead discovery
const {
  discoverLinkedInLeads,
  runLinkedInLeadDiscoveryAutopilot,
} = require("./LinkedIn/LinkedInLeadDiscovery");

// LinkedIn send message
const {
  reserveLinkedInMessageQuota,
  releaseLinkedInMessageQuota,
  getLinkedInMessageQuota,
  sendLinkedInMessage,
  runLinkedInDirectOutreachAutopilot,
} = require("./LinkedIn/LinkedinSendMessage");

// LinkedIn inbox
const {
  syncLinkedInInbox,
} = require("./LinkedIn/LinkedInInboxSync");

// Company knowledge
const {
  analyzeKnowledgeWebsite,
} = require("./company_knowledge/knowledgeWebsiteAnalyzer");

// LinkedIn DM campaign outreach
const {
  runLinkedInCampaignOutreach,
  runLinkedInCampaignOutreachNow,
} = require("./LinkedIn/runLinkedInCampaignOutreach");

// LinkedIn Post Automation
const {
  generateLinkedInPost,
  scheduleLinkedInPost,
  publishLinkedInPostNow,
  runLinkedInScheduledPosts,
} = require("./LinkedIn/LinkedInPostAutomation");

// LinkedIn message/outreach follow-ups
const {
  setLinkedInCampaignFollowUps,
  runLinkedInFollowUpsNow,
  runLinkedInFollowUps,
} = require("./LinkedIn/LinkedInFollowUps");

// IntegrationAutomationSettings
const {
  getIntegrationAutomationSettings,
  updateIntegrationAutomationSettings,
  isIntegrationAutomationAllowed,
} = require("./Integrations/IntegrationAutomationSettings");

// Content generation
// This is the ONLY place the campaign-generation function names are imported.
const {
  analyzeWebsiteBrand,
  createWebsiteMonthlyCampaign,
  createBrandCampaignPreview,
  generateWebsiteCampaignImages,
  generateWebsiteCampaignImage,
} = require("./ContentGeneration/WebsiteCampaignGenerator");

// Exports
module.exports = {
  // Content generation
  analyzeWebsiteBrand,
  createWebsiteMonthlyCampaign,
  createBrandCampaignPreview,
  generateWebsiteCampaignImages,
  generateWebsiteCampaignImage,

  // Integration automation settings
  getIntegrationAutomationSettings,
  updateIntegrationAutomationSettings,
  isIntegrationAutomationAllowed,

  // Bantico monthly acquisition autopilot
  runAcquisitionAutopilot,
  runAcquisitionAutopilotNow,

  // LinkedIn message/outreach follow-ups
  setLinkedInCampaignFollowUps,
  runLinkedInFollowUpsNow,
  runLinkedInFollowUps,

  // LinkedIn Post Automation
  generateLinkedInPost,
  scheduleLinkedInPost,
  publishLinkedInPostNow,
  runLinkedInScheduledPosts,

  // LinkedIn DM campaigns
  runLinkedInCampaignOutreach,
  runLinkedInCampaignOutreachNow,

  // Company Knowledge
  analyzeKnowledgeWebsite,

  // LinkedIn Inbox
  syncLinkedInInbox,

  // LinkedIn Send message + continuous direct-outreach worker
  reserveLinkedInMessageQuota,
  releaseLinkedInMessageQuota,
  getLinkedInMessageQuota,
  sendLinkedInMessage,
  runLinkedInDirectOutreachAutopilot,

  // LinkedIn Discover + continuous queue-refill worker
  discoverLinkedInLeads,
  runLinkedInLeadDiscoveryAutopilot,

  // LinkedIn account
  connectLinkedInAccount,
  getLinkedInAccountConnection,
  disconnectLinkedInAccount,
  linkedinAccountConnectionWebhook,

  // Invite customer to their base
  sendCustomerBaseInviteEmail,
  claimCustomerBaseInvite,

  // Reddit community discovery
  findPostOutreachCommunities,

  // Reddit Post Outreach
  generatePostOutreachDraft,
  savePostOutreachDraft,
  schedulePostOutreachPost,
  publishPostOutreachPostNow,
  refreshPostOutreachStatus,
  retryRateLimitedPostOutreachPosts,

  // Reddit inbox / campaign outreach
  syncRedditChatsFromZernio,
  runRedditCampaignOutreach,
  runRedditCampaignOutreachNow,

  // Reddit Automation
  automationOutreach_runAutomationFlows,
  automationOutreach_runAutomationFlowsNow,

  // Reddit tracked-search scheduler
  refreshTrackedRedditSearchesHourly,

  // Bantico
  analyzeOfferingWebsite,
  findLeadsAutomatically,
  refillRedditAutopilotCampaigns,
  setLeadDiscoveryEnabled,
  searchRedditPostsFromZernio,
  enrichRedditProfiles,

  // Reddit connection
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,

  // Reddit inbox / comments
  syncRedditCommentsFromZernio,

  // Reddit notifications
  refreshMyZernioRedditNotifications,
  zernioInboxWebhook,
  processZernioInboxWebhookEvent,
  refreshZernioRedditNotificationFallback,
  notifyOnLinkedInInboxMessage,
  refreshMyLinkedInNotifications,

  // Authentication
  requestEmailCode,
  getAuthToken,
  requestLogInEmailCode,
  getLoginAuthToken,

  // Onboarding
  sendTeamInviteEmail,
  acceptTeamInvite,

  // Lifecycle emails
  checkActivationEmails,
  getNotActivatedMixpanelProfiles,
  sendWelcomeEmail,
  checkAtRiskEmails,
  getAtRiskMixpanelProfiles,
  checkNeedsAttentionEmails,
  checkInactiveEmails,
  getInactiveMixpanelProfiles,

  // Overview
  generateOverviewVisibility,

  // Stripe
  connectStripe,
  syncStripeHttp,
  syncStripeScheduled,
  createStripeSubscription,
  createStripePortalSession,
  stripeBillingWebhook,
  stripeSandboxBillingWebhook,
  createStripeSandboxPortalSession,

  // Dodo
  connectDodo,
  syncDodoHttp,
  syncDodoScheduled,

  // Polar
  connectPolar,
  syncPolarHttp,
  syncPolarScheduled,

  // Gmail OAuth onboarding
  startGmailOAuth,
  gmailOAuthCallback,
  getGmailConnection,
  disconnectGmail,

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
