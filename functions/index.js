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

// Self-serve onboarding -> creates and auto-starts the customer's agents

const {

  onCustomerOnboardingCompleted,

  onCustomerChannelConnected,

} = require("./Onboarding/CustomerOnboarding");

// Website / Offering AI Agent

const {

  analyzeOfferingWebsite,

} = require("./Reddit/Relationship/website_Offering");

// REDDITAPIS CUTOVER

// The previous Zernio Reddit OAuth endpoints and Zernio Reddit webhook/polling

// functions are intentionally no longer exported. They cannot authenticate a

// Redditapis session, and leaving old Zernio notification workers deployed can

// create duplicate work or incur provider costs.

// Redditapis account sessions are configured server-side using

// REDDITAPIS_SESSIONS_JSON. Before deploying, migrate each authorized account;

// customer-facing Reddit onboarding must be updated separately.

//

// LinkedIn inbox notifications are kept intact. They currently live in a

// historically named combined module; do NOT remove these LinkedIn exports.

const {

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

// Reddit opportunity discovery (no outbound messaging).

const {

  onRedditOpportunityAgentStarted,

  refreshRedditOpportunityAgents,

} = require("./Reddit/RedditOpportunityAgent");

// Redditapis-only account connection (no Zernio Reddit OAuth).

const {

  getMyRedditapisConnection,

  connectMyRedditapisAccount,

  disconnectMyRedditapisAccount,

} = require("./Reddit/redditapisConnection");

// Redditapis tracked-search scheduler (file remains at find-opportunity/)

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

// Redditapis inbox + outreach (legacy Firebase export names remain compatible)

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

} = require("./Acquisition/DailyOutreachAutopilot");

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

// Outbound email approvals, weekly progress reports, and internal-only email previews.

// All three customer email designs are rendered by Emails/OutreachEmailTemplates.js.

// The templates are imported by the modules below; do not export templates as Firebase functions.

// These modules live under functions/Emails (not LinkedIn).

const {

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

  removeLeadFromOutreach,

} = require("./Emails/LeadApprovalBatches");

const { runWeeklyOutreachUpdates } = require("./Emails/WeeklyOutreachUpdates");

const { sendOutreachEmailTest } = require("./Emails/TestOutreachEmails");

// LinkedIn account connection

const {

  connectLinkedInAccount,

  getLinkedInAccountConnection,

  disconnectLinkedInAccount,

  linkedinAccountConnectionWebhook,

  analyzeLinkedInProfileTrust,

  getLinkedInAccountPlan,

  listLinkedInRelations,

  workspaceContacts,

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

  auditLinkedInInternalHr,

} = require("./LinkedIn/LinkedInLeadDiscovery");

// AI quality review of saved LinkedIn leads (optional, admin-triggered).

const { reviewLinkedInLeadQuality } = require("./LinkedIn/reviewLinkedInLeadQuality");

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

// LinkedIn DM campaign outreach: switched off. All LinkedIn outreach runs from

// Agents now. runLinkedInCampaignOutreach.js stays as a file because

// LinkedInConnectionStatusSync.js uses its quota/account helpers.

// Scheduled Follow-up Agent: up to two no-reply follow-ups (followUp.noReply
// after delayDays, then followUp.noReply2 after delayDays2), only while the
// prospect hasn't replied and only for people in the experiment's target.

const { runLinkedInAgentNoReplyFollowUps } = require("./LinkedIn/LinkedInFollowUps");

// LinkedIn connection request status + first message after acceptance.
// Checks each accepted person against the experiment's targeting first:
// in target -> followUp.afterConnectionAccepted, otherwise followUp.offTarget.

const {

  syncLinkedInConnectionStatuses,

  syncLinkedInConnectionStatusesNow,

  sendLinkedInLeadMessage,

  unipileLinkedInNewRelationWebhook,

  sendFirstMessageOnLinkedInAcceptance,

  startLinkedInAgentOnActivation,

} = require("./LinkedIn/LinkedInConnectionStatusSync");

// "Ideal customers" agent: finds LinkedIn leads and queues connection requests

const {

  onIdealCustomersAgentChanged,

  runIdealCustomersAgents,

} = require("./LinkedIn/LinkedInProspectingAgent");

// Reddit: "Ideal customers" agent (finds posts, queues AI DMs) + no-reply follow-ups

const {

  onRedditIdealCustomersAgentChanged,

  runRedditIdealCustomersAgents,

  runRedditAgentNoReplyFollowUps,

} = require("./Reddit/RedditProspectingAgent");

// Reply agent: AI drafts (or sends) replies when prospects answer (Reddit + LinkedIn)

const { runReplyAgents, onReplyAgentChanged, draftReplyNow } = require("./Agents/ReplyAgent");

// Admin-only: hide or restore incorrect leads without deleting their conversations.

const { setWrongLeadVisibility } = require("./LinkedIn/setWrongLeadVisibility");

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

// Market Discovery: Knowledge + campaign based suggestions

const { generateMarketSuggestions } = require("./MarketDiscovery/GenerateMarketSuggestions");

// Winnr: assign already purchased mailboxes to a customer workspace.
const { winnrMailboxAssignment } = require("./EmailInfra/winnrMailboxAssignment");
const { emailOutreachSettings } = require("./EmailInfra/emailOutreachSettings");
const { emailOutreachControl, emailPersonalization, processEmailOutreach, winnrEmailEvents } = require("./EmailInfra/emailOutreachRuntime");

// Exports

module.exports = {
  winnrMailboxAssignment,
  emailOutreachSettings,
  emailOutreachControl,
  emailPersonalization,
  processEmailOutreach,
  winnrEmailEvents,

  generateMarketSuggestions,

// Redditapis-only account connection

  getMyRedditapisConnection,

  connectMyRedditapisAccount,

  disconnectMyRedditapisAccount,

  onRedditOpportunityAgentStarted,

  refreshRedditOpportunityAgents,

  reviewLinkedInLeadQuality,

  auditLinkedInInternalHr,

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

// LinkedIn connection requests (Leads page)

  sendLinkedInConnectionRequests,

// LinkedIn connection request status + manual first message

  syncLinkedInConnectionStatuses,

  syncLinkedInConnectionStatusesNow,

  sendLinkedInLeadMessage,

  unipileLinkedInNewRelationWebhook,

  sendFirstMessageOnLinkedInAcceptance,

  startLinkedInAgentOnActivation,

  runLinkedInAgentNoReplyFollowUps,

// Ideal customers agent (LinkedIn lead discovery + requests)

  onIdealCustomersAgentChanged,

  runIdealCustomersAgents,

// Reddit agents

  onRedditIdealCustomersAgentChanged,

  runRedditIdealCustomersAgents,

  runRedditAgentNoReplyFollowUps,

  runReplyAgents,

  onReplyAgentChanged,

  draftReplyNow,

  setWrongLeadVisibility,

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

// LinkedIn account

  connectLinkedInAccount,

  getLinkedInAccountConnection,

  disconnectLinkedInAccount,

  linkedinAccountConnectionWebhook,

  analyzeLinkedInProfileTrust,

  getLinkedInAccountPlan,

  listLinkedInRelations,

  workspaceContacts,

// Invite customer to their base

  sendCustomerBaseInviteEmail,

  sendQualityCheckDoneEmail,

  respondToLeadListEmail,

// Self-serve prospect approval emails and weekly outreach reporting.

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

  removeLeadFromOutreach,

  runWeeklyOutreachUpdates,

// Only Bantico internal administrators can invoke this callable.

  sendOutreachEmailTest,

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

// Redditapis: no Zernio Reddit connection or webhook exports.

// Important: old deployed Firebase functions will require an explicit,

// reviewed removal during cutover. See README-MIGRATION.md.

// LinkedIn notifications remain functional.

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

  onCustomerOnboardingCompleted,

  onCustomerChannelConnected,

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