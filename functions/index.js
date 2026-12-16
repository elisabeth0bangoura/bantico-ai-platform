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

  searchLinkedInIndustries,

} = require("./LinkedIn/LinkedInIndustryOptions");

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

// Billing page: plan, payments, cancel subscription (in the Bantico UI)

  getBillingOverview,

  setBillingCancellation,

  createOrderCheckout,

  confirmOrderPayment,

  cancelUnpaidOrder,

// Onboarding "Pick your plan": opens Stripe Checkout for the chosen plan

  createPlanCheckout,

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

// Billing emails: free week ending, card failed, outreach stopped

  sendBillingEmails,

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

// Invite customer to their base

const {

  sendCustomerBaseInviteEmail,

  claimCustomerBaseInvite,
  bootstrapCustomerBaseInvite,

} = require("./Onboarding/customerBaseInvites");

// Lead list ready notification (separate from customer invitations)

const { sendQualityCheckDoneEmail, respondToLeadListEmail } = require("./Emails/qualityCheckDoneEmail");

// Outbound email approvals, weekly progress reports, and internal-only email previews.

// All three customer email designs are rendered by Emails/OutreachEmailTemplates.js.

// The templates are imported by the modules below; do not export templates as Firebase functions.

// These modules live under functions/Emails (not LinkedIn).

const {

  runAcceptedConnectionsDigest,

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

  getAdminReviewList,

  releaseLeadApprovalBatch,

  respondToLeadApprovalEmail,

  restoreLeadToReview,

  removeLeadFromOutreach,

  setOutreachEmailPreferences,

} = require("./Emails/LeadApprovalBatches");

const { runWeeklyOutreachUpdates, checkCampaignHealthForAdmin, setWeeklyReportPreference } = require("./Emails/WeeklyOutreachUpdates");

// Customer support email agent: customer emails forwarded to Resend inbound,

// answered or turned into approval links; exceptions are emailed to the founder.

const {

  customerSupportInboundEmail,

  getCustomerSupportRequest,

  listCustomerSupportRequests,

  decideCustomerSupportRequest,

  runTestCheckIns,

  onTestStatusChanged,

// Admin: fill a customer base from a pasted chat or screenshots

  extractCustomerFromChat,

} = require("./Emails/CustomerSupportEmailAgent");

const { sendOutreachEmailTest } = require("./Emails/TestOutreachEmails");

// LinkedIn account connection

const {

  connectLinkedInAccount,

  getLinkedInAccountConnection,

  disconnectLinkedInAccount,

  linkedinAccountConnectionWebhook,

  analyzeLinkedInProfileTrust,

  getLinkedInAccountPlan,

  getAccountHealthOverview,

  getAccountHealth,

  listLinkedInRelations,

  workspaceContacts,

// LinkedIn account guard (team only): per-account activity + resume a paused account

  getLinkedInAccountActivity,

  resumeLinkedInAccountAutomation,

// Self-serve: disconnect LinkedIn after 7 days without a campaign (unpaid only)

  disconnectIdleLinkedInAccounts,

} = require("./LinkedIn/LinkedInAccountConnection");

// LinkedIn lead discovery

const {

  discoverLinkedInLeads,

  listUnipileLinkedInSearchParameters,

  enrichLinkedInProfileUrls,

  startLinkedInAcquisitionEngine,

  stopLinkedInAcquisitionEngine,

  setOutreachApprovalOnly,

  setOutreachEmergencyStop,

  runApprovalOnlyLeadDiscovery,

  setCustomerDiscoveryNotes,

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

// Clay connection (Integrations > Clay)

  getClayConnection,

  saveClayConnection,

  clayInboundWebhook,

  pushFoundLeadToClay,

  importClayTable,

  removeClayApiKey,

  saveClayApiKey,

  syncClayTables,

// Lusha (Integrations > Lusha, Import leads > From Lusha)

  saveLushaConnection,

  removeLushaConnection,

  getLushaConnection,

  listLushaTables,

  importLushaTable,

// Apollo (Integrations > Apollo, Import leads > From Apollo)

  saveApolloConnection,

  removeApolloConnection,

  getApolloConnection,

  listApolloLists,

  importApolloList,

  approveWaitingLeadsForOrder,

// Network page: finds where each saved LinkedIn connection lives (once per person)

  syncLinkedInNetworkLocations,

} = require("./LinkedIn/LinkedInLeadDiscovery");

// AI quality review of saved LinkedIn leads (optional, admin-triggered).

const { reviewLinkedInLeadQuality } = require("./LinkedIn/reviewLinkedInLeadQuality");

// LinkedIn send message

const {

  reserveLinkedInMessageQuota,

  releaseLinkedInMessageQuota,

  getLinkedInMessageQuota,

  sendLinkedInMessage,

// Conversations: "Take over" / "Let Bantico reply"

  setConversationTakeover,

} = require("./LinkedIn/LinkedinSendMessage");

// LinkedIn inbox

const {

  syncLinkedInInbox,

// Every 5 minutes: new LinkedIn replies, then an email alert per reply

  checkLinkedInRepliesScheduled,

  notifyLinkedInReply,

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

  onPlaybookApprovedLaunchOutreach,

  onLinkedInConnectedLaunchOutreach,

} = require("./LinkedIn/LinkedInProspectingAgent");

// Email notification after Libby-approved connection batches.

const { notifyLibbyInvitationBatchComplete } = require("./LinkedIn/LibbyInvitationBatchEmail");

// Async, evidence-based company research for Ideal Customers agents.

const { processCompanyResearchJob } = require("./LinkedIn/CompanyResearchWorker");

// Reply agent: AI drafts (or sends) replies when prospects answer (Reddit + LinkedIn)

const {

  runReplyAgents,

  refreshReplyExamples,

  onReplyAgentChanged,

  draftReplyNow,

// Order form dropdowns: LinkedIn job titles / industries via Unipile

  linkedinSearchParameters,

// Replies to cold emails: playbook + guardrails draft

  onEmailReplyReceived,

// Reply playbook (team console + customer approval email)

  onReplyPlaybookRequest,

  approveReplyPlaybook,

  generateReplyPlaybookNow,

  saveReplyPlaybook,

  getReplyPlaybookConsole,

  saveApprovedReplyAnswer,

  runReplyPlaybookTests,

// Playbook test chat: you write as the prospect, see our reply (nothing sent)

  testReplyChat,

// Team dashboard: every customer, engine health, follow-ups

  getOpsOverview,

// Admin: delete a customer base for good

  deleteCustomerBase,

} = require("./Agents/ReplyAgent");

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

const {
  emailOutreachControl,
  emailPersonalization,
  processEmailOutreach,
  winnrEmailEvents,
  winnrInboxReconcile,
  winnrInboxSyncNow,
  winnrRepairInboxBodies,
  emailManualSend,
  emailDeliveryReport,
  emailHealthOverview,
  verifyQueuedEmails,
} = require("./EmailInfra/emailOutreachRuntime");


// Exports

module.exports = {

  winnrMailboxAssignment,

  emailOutreachSettings,

  emailOutreachControl,

  emailPersonalization,

  processEmailOutreach,

  // Own email verifier: checks queued addresses before the first email.
  verifyQueuedEmails,

  winnrEmailEvents,

  // Winnr: inbox reconciliation and admin-only manual sync.
  winnrInboxReconcile,
  winnrInboxSyncNow,
  winnrRepairInboxBodies,

  // Conversations → Compose: one hand-written email from an assigned inbox.
  emailManualSend,

  // Bad addresses and "left the company" replies per workspace (no inbox reading needed).
  emailDeliveryReport,

  // Team dashboard: inboxes, warmup, sends, bounce rate and replies per customer.
  emailHealthOverview,

  generateMarketSuggestions,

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

searchLinkedInIndustries,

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

// Async Company Research worker.

  processCompanyResearchJob,

// Auto-launch outreach after playbook approval / LinkedIn connect

  onPlaybookApprovedLaunchOutreach,

  onLinkedInConnectedLaunchOutreach,

  runReplyAgents,

  refreshReplyExamples,

  onReplyAgentChanged,

  draftReplyNow,

  linkedinSearchParameters,

  onEmailReplyReceived,

// Reply playbook (team console + customer approval email)

  onReplyPlaybookRequest,

  approveReplyPlaybook,

  generateReplyPlaybookNow,

  saveReplyPlaybook,

  getReplyPlaybookConsole,

  saveApprovedReplyAnswer,

  runReplyPlaybookTests,

  testReplyChat,

  getOpsOverview,

  deleteCustomerBase,

  setWrongLeadVisibility,

// Company Knowledge

  analyzeKnowledgeWebsite,

// LinkedIn Inbox

  syncLinkedInInbox,

// LinkedIn reply alerts (email when a lead replies)

  checkLinkedInRepliesScheduled,

  notifyLinkedInReply,

// LinkedIn Send message (manual/callable only; no autonomous opener worker)

  reserveLinkedInMessageQuota,

  releaseLinkedInMessageQuota,

  getLinkedInMessageQuota,

  sendLinkedInMessage,

  setConversationTakeover,

// Notification after a completed fixed Libby invitation batch

  notifyLibbyInvitationBatchComplete,

// Clay connection (Integrations > Clay)

  getClayConnection,

  saveClayConnection,

  clayInboundWebhook,

  pushFoundLeadToClay,

  importClayTable,

  removeClayApiKey,

  saveClayApiKey,

  syncClayTables,

// Lusha (Integrations > Lusha, Import leads > From Lusha)

  saveLushaConnection,

  removeLushaConnection,

  getLushaConnection,

  listLushaTables,

  importLushaTable,

// Apollo (Integrations > Apollo, Import leads > From Apollo)

  saveApolloConnection,

  removeApolloConnection,

  getApolloConnection,

  listApolloLists,

  importApolloList,

  approveWaitingLeadsForOrder,

// LinkedIn Discover + continuous queue-refill worker

  discoverLinkedInLeads,

// Network page: finds where each saved LinkedIn connection lives (once per person)

  syncLinkedInNetworkLocations,

  listUnipileLinkedInSearchParameters,

  enrichLinkedInProfileUrls,

  runLinkedInLeadDiscoveryAutopilot,

  startLinkedInAcquisitionEngine,

  stopLinkedInAcquisitionEngine,

  setOutreachApprovalOnly,

  setOutreachEmergencyStop,

  runApprovalOnlyLeadDiscovery,

  setCustomerDiscoveryNotes,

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

  getAccountHealthOverview,

  getAccountHealth,

  listLinkedInRelations,

  workspaceContacts,

// LinkedIn account guard (team only)

  getLinkedInAccountActivity,

  resumeLinkedInAccountAutomation,

  disconnectIdleLinkedInAccounts,

// Invite customer to their base

  sendCustomerBaseInviteEmail,

  sendQualityCheckDoneEmail,

  respondToLeadListEmail,

// Self-serve prospect approval emails and weekly outreach reporting.

  runLeadApprovalBatches,

  approveLeadApprovalBatch,

  getAdminReviewList,

  releaseLeadApprovalBatch,

  respondToLeadApprovalEmail,

  restoreLeadToReview,

  removeLeadFromOutreach,

// Daily "accepted your request" email for connection-requests-only customers

  runAcceptedConnectionsDigest,

// Settings → Notifications: approve every list on/off

  setOutreachEmailPreferences,

  runWeeklyOutreachUpdates,

// Weekdays: admin alert when a campaign is inactive >2 business days or gets no replies

  checkCampaignHealthForAdmin,

// Settings → Notifications: weekly report on/off

  setWeeklyReportPreference,

// Customer support email agent

  customerSupportInboundEmail,

  getCustomerSupportRequest,

  listCustomerSupportRequests,

  decideCustomerSupportRequest,

  runTestCheckIns,

  onTestStatusChanged,

  extractCustomerFromChat,

// Only Bantico internal administrators can invoke this callable.

  sendOutreachEmailTest,

  claimCustomerBaseInvite,
  bootstrapCustomerBaseInvite,

// Website / offering analysis

  analyzeOfferingWebsite,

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

  sendBillingEmails,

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

  getBillingOverview,

  setBillingCancellation,

  createOrderCheckout,

  confirmOrderPayment,

  cancelUnpaidOrder,

  createPlanCheckout,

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