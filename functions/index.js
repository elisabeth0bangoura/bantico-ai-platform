// index.js

const { requestEmailCode } = require("./Onboarding/requestEmailCode");
const { getAuthToken } = require("./Onboarding/getAuthToken");
const { requestLogInEmailCode } = require("./Login/requestLogInEmailCode");
const { getLoginAuthToken } = require("./Login/getLoginAuthToken");

const { connectStripe } = require("./Integrations/stripe/connectStripe");
const { syncStripeHttp, syncStripeScheduled } = require("./Integrations/stripe/syncStripe");
const { createStripeSubscription } = require("./Integrations/stripe/stripeCreateSubscription");

const { connectDodo } = require("./Integrations/dodo/connectDodo");
const { syncDodoHttp, syncDodoScheduled } = require("./Integrations/dodo/syncDodo");

const { connectPolar } = require("./Integrations/polar/connectPolar");
const { syncPolarHttp, syncPolarScheduled } = require("./Integrations/polar/syncPolar");




const { connectSlackV2 } = require("./Integrations/slack/connectSlack");



const { sendPaidWelcomeEmail } = require("./Onboarding/sendPaidWelcomeEmail");
const { sendTeamInviteEmail } = require("./Onboarding/sendTeamInviteEmail");
const { acceptTeamInvite } = require("./Onboarding/acceptTeamInvite");

const {
  connectSlack,
  sendSlackLeadActivityNotification,
  onTargetVisited,
} = require("./Integrations/slack/sendSlackLeadActivityNotification");


const { connectGmail } = require("./Integrations/gmail/connectGmail");
const { composeFollowUpEmail } = require("./Integrations/gmail/ai/composeFollowUpEmail");
const { sendGmail } = require("./Integrations/gmail/ai/Sendgmail");


const {
  createStripeConnectOnboardingLink,
  stripeConnectRefresh,
  syncStripeConnectStatus,
  stripeConnectWebhook,
} = require("./Payments/stripeConnect");

const { createClientWorkPaymentPage } = require("./Payments/createClientWorkPaymentPage");
const { syncStripePaymentLinks } = require("./Payments/syncStripePaymentLinks");


const { deletePaymentLink } = require("./Payments/deletePaymentLink");
const { generateOverviewVisibility } = require("./Overview/generateOverviewVisibility");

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
refreshTrackedRedditSearchesHourly
} = require("./Reddit/find-opportunity/trackedSearchesHourly");






module.exports = {
  refreshTrackedRedditSearchesHourly,
  enrichRedditProfiles,
  searchRedditPostsFromZernio,
syncRedditCommentsFromZernio,
syncRedditChatsFromZernio,
generateOverviewVisibility,
  deletePaymentLink,
  createClientWorkPaymentPage,
  syncStripePaymentLinks,

  requestEmailCode,
  getAuthToken,
  requestLogInEmailCode,
  getLoginAuthToken,

  sendPaidWelcomeEmail,
  sendTeamInviteEmail,
  acceptTeamInvite,

  connectStripe,
  syncStripeHttp,
  syncStripeScheduled,
  createStripeSubscription,

  createStripeConnectOnboardingLink,
  stripeConnectRefresh,
  syncStripeConnectStatus,
  stripeConnectWebhook,

  connectDodo,
  syncDodoHttp,
  syncDodoScheduled,

  connectPolar,
  syncPolarHttp,
  syncPolarScheduled,



  connectGmail,
  composeFollowUpEmail,
  sendGmail,

  connectSlack,
  sendSlackLeadActivityNotification,
  onTargetVisited,





};