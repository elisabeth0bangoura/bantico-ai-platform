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

  queueRedditDirectMessages,

  cancelRedditDmQueue,

  refreshRedditLeadOutreachMessages,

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

// Daily outreach autopilot + emergency stop

const {

  runDailyOutreachAutopilot,

  setOutreachAutopilot,

  emergencyStopOutreach,

} = require("./Acquisition/Dailyoutreachautopilot");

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

// Lead list ready notification (separate from customer invitations)
const { sendQualityCheckDoneEmail, respondToLeadListEmail } = require("./Emails/qualityCheckDoneEmail");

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

  enrichLinkedInProfileUrls,

  startLinkedInAcquisitionEngine,

  stopLinkedInAcquisitionEngine,

  runLinkedInLeadDiscoveryAutopilot,

  autoStartLinkedInAcquisitionFromWorkspaceSetup,

  autoStartLinkedInAcquisitionFromLinkedInReady,

  sendLinkedInConnectionRequests,

  queueLinkedInConnectionRequests,

  cancelLinkedInConnectionRequestQueue,

  processLinkedInConnectionRequestQueue,

  getLinkedInRequestQueueMetrics,

  refreshLeadOutreachMessages,

  removeInactiveLinkedInLeads,

  removeOffTargetLinkedInLeads,

  backfillLinkedInLeadAvatars,

  requalifyCachedApifyLeads,

} = require("./LinkedIn/LinkedInLeadDiscovery");



// Customer response to the lead-list-ready email. This never starts outreach.
const { submitLeadListReviewDecision } = require("./LinkedIn/submitLeadListReviewDecision");

// AI quality review of saved LinkedIn leads (optional, admin-triggered).

const { reviewLinkedInLeadQuality } = require("./LinkedIn/reviewLinkedInLeadQuality");

// Customer approval of each new batch of leads

const {

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

} = require("./LinkedIn/LeadApprovalBatches");

// LinkedIn send message

const {

  reserveLinkedInMessageQuota,

  releaseLinkedInMessageQuota,

  getLinkedInMessageQuota,

  sendLinkedInMessage,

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

  saveLinkedInCampaignMessaging,

  saveLinkedInCampaignMessage,

// sendLinkedInConnectionRequests now comes from LinkedInLeadDiscovery (duplicate name)

  runLinkedInCampaignOutreach,

  runLinkedInCampaignOutreachNow,

} = require("./LinkedIn/runLinkedInCampaignOutreach");

// LinkedIn connection request status + manual first message

const {

  syncLinkedInConnectionStatuses,

  syncLinkedInConnectionStatusesNow,

  sendLinkedInLeadMessage,

} = require("./LinkedIn/LinkedInConnectionStatusSync");

// LinkedIn Post Automation

const {

  generateLinkedInPost,

  scheduleLinkedInPost,

  publishLinkedInPostNow,

  runLinkedInScheduledPosts,

} = require("./LinkedIn/LinkedInPostAutomation");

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

//  Opportunity Feed Discovery of all Platform

const {

  discoverOpportunities,

  runOpportunityDiscoveryAutopilot,

} = require("./OpportunityFeedDiscovery");

// Connect X account

const {

  startZernioXConnect,

  getMyZernioXConnection,

  disconnectMyZernioX,

} = require("./X/ConnectAccount");

// discover X Leads

const {

discoverXLeads,

startXLeadDiscovery,

stopXLeadDiscovery,

} = require("./X/XLeadDiscovery");

// X / Zernio DM campaign outreach

const {

  runXCampaignOutreach,

  runXCampaignOutreachNow,

} = require("./X/runXCampaignOutreach");

// SearchXAudiance

const {

  searchXBrandAudience,

  resolveXBrandAccount,

} = require("./X/SearchXAudiance");

// SearchSocialAudience

const {

  searchSocialAudience,

} = require("./X/SearchSocialAudience");

// Exports

module.exports = {
  submitLeadListReviewDecision,

  reviewLinkedInLeadQuality,

// SearchSocialAudience

  searchSocialAudience,

// SearchXAudiance

  searchXBrandAudience,

  resolveXBrandAccount,

// discover X Leads

discoverXLeads,

startXLeadDiscovery,

stopXLeadDiscovery,

// X / Zernio DM campaign outreach

runXCampaignOutreach,

runXCampaignOutreachNow,

// Connect X account

    startZernioXConnect,

  getMyZernioXConnection,

  disconnectMyZernioX,

//  Opportunity Feed Discovery of all Platform

    discoverOpportunities,

  runOpportunityDiscoveryAutopilot,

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

// Daily outreach autopilot + emergency stop

  runDailyOutreachAutopilot,

  setOutreachAutopilot,

  emergencyStopOutreach,

// LinkedIn Post Automation

  generateLinkedInPost,

  scheduleLinkedInPost,

  publishLinkedInPostNow,

  runLinkedInScheduledPosts,

// LinkedIn campaign messaging + outreach

  saveLinkedInCampaignMessaging,

  saveLinkedInCampaignMessage,

  sendLinkedInConnectionRequests,

  runLinkedInCampaignOutreach,

  runLinkedInCampaignOutreachNow,

// LinkedIn connection request status + manual first message

  syncLinkedInConnectionStatuses,

  syncLinkedInConnectionStatusesNow,

  sendLinkedInLeadMessage,

// Company Knowledge

  analyzeKnowledgeWebsite,

// LinkedIn Inbox

  syncLinkedInInbox,

// LinkedIn Send message (manual/callable only; no autonomous opener worker)

  reserveLinkedInMessageQuota,

  releaseLinkedInMessageQuota,

  getLinkedInMessageQuota,

  sendLinkedInMessage,

// LinkedIn Discover + continuous queue-refill worker

  discoverLinkedInLeads,

  enrichLinkedInProfileUrls,

  runLinkedInLeadDiscoveryAutopilot,

  startLinkedInAcquisitionEngine,

  stopLinkedInAcquisitionEngine,

  autoStartLinkedInAcquisitionFromWorkspaceSetup,

  autoStartLinkedInAcquisitionFromLinkedInReady,

  queueLinkedInConnectionRequests,

  cancelLinkedInConnectionRequestQueue,

  processLinkedInConnectionRequestQueue,

  getLinkedInRequestQueueMetrics,

  refreshLeadOutreachMessages,

  removeInactiveLinkedInLeads,

  removeOffTargetLinkedInLeads,

  backfillLinkedInLeadAvatars,

  requalifyCachedApifyLeads,

// Customer approval of each new batch of leads

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

// LinkedIn account

  connectLinkedInAccount,

  getLinkedInAccountConnection,

  disconnectLinkedInAccount,

  linkedinAccountConnectionWebhook,

// Invite customer to their base

  sendCustomerBaseInviteEmail,

  sendQualityCheckDoneEmail,
  respondToLeadListEmail,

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

  queueRedditDirectMessages,

  cancelRedditDmQueue,

  refreshRedditLeadOutreachMessages,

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
