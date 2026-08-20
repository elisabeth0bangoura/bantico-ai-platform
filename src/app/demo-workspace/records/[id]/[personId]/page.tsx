// records/[id]/[personId]/page.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useParams, useRouter, useSearchParams } from "next/navigation";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";
import {
  Activity,
  AtSign,
  Bookmark,
  Building2,
  CalendarDays,
  Check,
  CheckSquare,
  CircleUserRound,
  Copy,
  ExternalLink,
  FileText,
  Globe2,
  Link2,
  ListPlus,
  LoaderCircle,
  Mail,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  UserRound,
  X,
  Zap,
} from "lucide-react";


type Stage =
  | "New"
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Qualified"
  | "Call booked"
  | "Customer"
  | "Unqualified";

type MainTab =
  | "overview"
  | "activity"
  | "messages"
  | "tasks"
  | "notes"
  | "files";

type RelationshipRecord = {
  id: string;
  redditUsername: string;
  displayName: string;
  avatarUrl: string;
  bio: string;
  whoTheyAre: string;
  stage: Stage;
  tags: string[];
  nextStep: string;
  source: string;
  profileUrl: string;
  email: string;
  phone: string;
  company: string;
  location: string;
  listIds: string[];
  createdAtMs: number;
  updatedAtMs: number;
  lastInteractionAtMs: number;
  lastMessage: string;
  matchScore: number;
  intent: string;
  whyTheyMatch: string;
  likelyNeed: string;
  possibleValue: string;
  latestEvidenceTitle: string;
  latestEvidenceUrl: string;
};

type OpportunityAnalysis = {
  opportunitySummary: string;
  whoTheyAre: string;
  personType: string;
  whyTheyMatch: string;
  likelyNeed: string;
  possibleValue: string;
  intent: string;
  matchScore: number;
  signals: string[];
  suggestedApproach: string;
  suggestedFirstMessage: string | null;
  risksOrUnknowns: string[];
  confidence: number;
};

type TimelineItem = {
  id: string;
  kind: "message" | "system";
  direction?: "incoming" | "outgoing";
  actor: string;
  action: string;
  body: string;
  timestampMs: number;
};

type RelationshipTask = {
  id: string;
  title: string;
  completed: boolean;
  createdAtMs: number;
};

type RelationshipNote = {
  id: string;
  body: string;
  createdAtMs: number;
};

type RelationshipList = {
  id: string;
  name: string;
};

type MockMeeting = {
  id: string;
  title: string;
  startsAtMs: number;
  durationMinutes: number;
  attendee: string;
  location: string;
};

type MockFile = {
  id: string;
  name: string;
  type: string;
  size: string;
  addedAtMs: number;
};

const STAGES: Stage[] = [
  "New",
  "Contacted",
  "Replied",
  "Interested",
  "Qualified",
  "Call booked",
  "Customer",
  "Unqualified",
];

function trackAppDemoRelationshipDetail(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "relationship_detail",
    ...properties,
  });
}

const EMPTY_RELATIONSHIP: RelationshipRecord = {
  id: "",
  redditUsername: "Reddit user",
  displayName: "Reddit user",
  avatarUrl: "",
  bio: "",
  whoTheyAre: "Not identified yet",
  stage: "New",
  tags: [],
  nextStep: "Review relationship",
  source: "Reddit",
  profileUrl: "https://www.reddit.com",
  email: "",
  phone: "",
  company: "",
  location: "",
  listIds: [],
  createdAtMs: 0,
  updatedAtMs: 0,
  lastInteractionAtMs: 0,
  lastMessage: "",
  matchScore: 0,
  intent: "Unknown",
  whyTheyMatch: "",
  likelyNeed: "",
  possibleValue: "",
  latestEvidenceTitle: "",
  latestEvidenceUrl: "",
};


type MockOpportunityDetail = {
  id: string;
  searchId: string;
  searchName: string;
  username: string;
  profileUrl: string;
  title: string;
  body: string;
  subreddit: string;
  postUrl: string;
  matchScore: number;
  reason: string;
  index: number;
};

const DEMO_DETAIL_NOW = Date.now();

const MOCK_OPPORTUNITY_DETAILS: Record<string, MockOpportunityDetail> = {
  "saasoperator": {
    id: "paid-1",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "saasoperator",
    profileUrl: "https://www.reddit.com/user/saasoperator",
    title: "Looking for someone who can actually fix our paid acquisition",
    body: "B2B SaaS doing about $180k MRR. We spend roughly $25k/month across Meta and Google, CAC has climbed for three months, and I am open to bringing in an outside partner with strong SaaS experience.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 99,
    reason: "Budget: ~$25k/month in paid media; Need: lower CAC and rebuild acquisition performance; Buying signal: explicitly open to hiring an outside SaaS growth partner now.",
    index: 0,
  },
  "revopsfounder": {
    id: "paid-2",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "revopsfounder",
    profileUrl: "https://www.reddit.com/user/revopsfounder",
    title: "Need a B2B paid search specialist \u2014 recommendations?",
    body: "Our Google Ads used to generate qualified demos but performance dropped hard this quarter. Looking for someone who can audit the account and take over management if the fit is good.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    matchScore: 98,
    reason: "Service requested: Google Ads audit + ongoing management; Fit: specifically asks for B2B SaaS experience; Buying signal: already sourcing a specialist.",
    index: 1,
  },
  "hrtechfounder": {
    id: "paid-3",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "hrtechfounder",
    profileUrl: "https://www.reddit.com/user/hrtechfounder",
    title: "Has anyone hired a demand gen agency that actually worked?",
    body: "We sell into mid-market HR teams and need a more predictable pipeline. Open to an agency if they understand our ICP and can own paid + landing page testing.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 97,
    reason: "Need: predictable qualified pipeline; Scope: paid acquisition plus landing-page testing; Buying signal: explicitly considering an agency and asking for recommendations.",
    index: 2,
  },
  "cloudfounder_": {
    id: "paid-4",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "cloudfounder_",
    profileUrl: "https://www.reddit.com/user/cloudfounder_",
    title: "Our CAC doubled after scaling \u2014 who would you bring in?",
    body: "We went from $8k to $30k/month in spend and efficiency collapsed. I need somebody senior who can diagnose attribution, creative and campaign structure instead of just making new ads.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 96,
    reason: "Budget: ~$30k/month; Problem: CAC doubled during scale; Buying signal: asks who to bring in and wants senior acquisition expertise.",
    index: 3,
  },
  "fintechbuilder": {
    id: "paid-5",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "fintechbuilder",
    profileUrl: "https://www.reddit.com/user/fintechbuilder",
    title: "Looking for a performance marketer for our fintech SaaS",
    body: "We have PMF and a working sales motion, but paid acquisition is still founder-run. Looking for a hands-on person or small team to own Google, LinkedIn and conversion testing.",
    subreddit: "Entrepreneur",
    postUrl: "https://www.reddit.com/r/Entrepreneur/",
    matchScore: 95,
    reason: "Company stage: has PMF and working sales; Scope: Google, LinkedIn and CRO; Buying signal: wants to hand ownership to a person or small team.",
    index: 4,
  },
  "productledceo": {
    id: "paid-6",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "productledceo",
    profileUrl: "https://www.reddit.com/user/productledceo",
    title: "Need help turning paid traffic into demos",
    body: "Traffic volume is fine but demo conversion is under 1%. I want someone who can look across ads, messaging and landing pages rather than optimize one channel in isolation.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 94,
    reason: "Problem: paid traffic is not converting into demos; Scope: ads + positioning + landing pages; Buying signal: actively wants outside help across the full funnel.",
    index: 5,
  },
  "securitysaas": {
    id: "paid-7",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "securitysaas",
    profileUrl: "https://www.reddit.com/user/securitysaas",
    title: "Agency or fractional growth lead for a security SaaS?",
    body: "We are at $2.4M ARR and need to build a repeatable paid motion before Q4. Trying to decide between a specialist agency and a fractional growth lead. Curious who people recommend.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 93,
    reason: "Company scale: ~$2.4M ARR; Timing: wants a repeatable paid motion before Q4; Buying signal: comparing agency vs fractional options and requesting recommendations.",
    index: 6,
  },
  "analyticsfounder": {
    id: "paid-8",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "analyticsfounder",
    profileUrl: "https://www.reddit.com/user/analyticsfounder",
    title: "Who is good at LinkedIn ads for B2B SaaS?",
    body: "We have a clear ICP and sales team but LinkedIn is too expensive with our current setup. Looking for someone with proven B2B SaaS results to help us rebuild it.",
    subreddit: "marketing",
    postUrl: "https://www.reddit.com/r/marketing/",
    matchScore: 92,
    reason: "Channel: LinkedIn Ads; Fit: clear B2B SaaS ICP and sales team already in place; Buying signal: directly looking for an experienced specialist to rebuild campaigns.",
    index: 7,
  },
  "dtcbrandowner": {
    id: "meta-1",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "dtcbrandowner",
    profileUrl: "https://www.reddit.com/user/dtcbrandowner",
    title: "Any Meta ads agencies actually good with ecommerce creative?",
    body: "We do around $300k/month and creative fatigue is our biggest bottleneck. Looking for a team that can handle both creative strategy and media buying.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 99,
    reason: "Business scale: ~$300k/month revenue; Need: creative strategy + Meta media buying; Buying signal: directly asking for agency recommendations.",
    index: 8,
  },
  "skincareoperator": {
    id: "meta-2",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "skincareoperator",
    profileUrl: "https://www.reddit.com/user/skincareoperator",
    title: "Replacing our Meta agency \u2014 who would you shortlist?",
    body: "Beauty brand at roughly $5M/year. Current agency is slow on creative testing and reporting. We are planning to switch next month and want a performance + creative partner.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 98,
    reason: "Business scale: ~$5M/year; Timing: planning to switch agencies next month; Buying signal: actively shortlisting a replacement Meta + creative partner.",
    index: 9,
  },
  "homegoodsfounder": {
    id: "meta-3",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "homegoodsfounder",
    profileUrl: "https://www.reddit.com/user/homegoodsfounder",
    title: "Need a Meta buyer who can scale from $1k/day to $3k/day",
    body: "Our account is profitable around $1k/day but falls apart when we push budget. Looking for someone who has scaled home or lifestyle brands without destroying MER.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    matchScore: 97,
    reason: "Current spend: ~$1k/day with goal to reach ~$3k/day; Need: scale while protecting MER; Buying signal: actively looking for an experienced Meta buyer.",
    index: 10,
  },
  "petbrandco": {
    id: "meta-4",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "petbrandco",
    profileUrl: "https://www.reddit.com/user/petbrandco",
    title: "Looking for a small paid social agency for our pet brand",
    body: "We need more creative volume and tighter weekly testing. Prefer a smaller agency where senior people actually touch the account. Any recommendations?",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    matchScore: 95,
    reason: "Need: higher creative volume + weekly testing; Preference: small senior-led agency; Buying signal: directly asking for paid social agency recommendations.",
    index: 11,
  },
  "appareloperator": {
    id: "meta-5",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "appareloperator",
    profileUrl: "https://www.reddit.com/user/appareloperator",
    title: "Meta performance dropped after $100k/month \u2014 need outside eyes",
    body: "We crossed $100k/month in Meta spend and performance flattened. Looking for an agency or consultant who has handled larger apparel accounts and can audit our structure.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 94,
    reason: "Spend: $100k+/month on Meta; Problem: performance plateau at scale; Buying signal: looking for an agency or consultant to audit and improve the account.",
    index: 12,
  },
  "b2bfounder": {
    id: "seo-1",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "b2bfounder",
    profileUrl: "https://www.reddit.com/user/b2bfounder",
    title: "Need an SEO/content partner for our B2B startup \u2014 where should I look?",
    body: "We have product-market fit and a small sales team, but organic is basically nonexistent. Looking for a small team that can own strategy, content and SEO end to end.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 99,
    reason: "Company stage: product-market fit with sales already working; Scope: SEO + content strategy end to end; Buying signal: actively searching for a small external partner.",
    index: 13,
  },
  "devtoolfounder": {
    id: "seo-2",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "devtoolfounder",
    profileUrl: "https://www.reddit.com/user/devtoolfounder",
    title: "Looking for a technical content/SEO team for developer audiences",
    body: "We have strong word of mouth but almost no search presence. Need a partner that can interview our engineers and turn that into genuinely technical content, not generic AI posts.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 97,
    reason: "Need: technical SEO/content for developer buyers; Constraint: wants expert-led content, not generic output; Buying signal: explicitly looking for a partner.",
    index: 14,
  },
  "opssoftwareceo": {
    id: "seo-3",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "opssoftwareceo",
    profileUrl: "https://www.reddit.com/user/opssoftwareceo",
    title: "Who is good at building B2B organic growth from zero?",
    body: "We are at about $1.5M ARR and want to invest seriously in organic. Looking for someone who can own keyword strategy, customer-led content and distribution for the next 6-12 months.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 95,
    reason: "Company scale: ~$1.5M ARR; Commitment: wants a 6-12 month organic program; Buying signal: looking for someone to own strategy, content and distribution.",
    index: 15,
  },
  "legaltechceo": {
    id: "paid-9",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "legaltechceo",
    profileUrl: "https://www.reddit.com/user/legaltechceo",
    title: "Need someone senior to rebuild our paid acquisition motion",
    body: "We are around $3M ARR and have relied mostly on outbound. We want to make paid a serious channel this year and need someone who can own the strategy, setup and testing rather than just run campaigns.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 94,
    reason: "Company scale: ~$3M ARR; Need: build paid acquisition from the ground up; Buying signal: wants a senior external owner rather than tactical campaign support.",
    index: 16,
  },
  "workflowfounder": {
    id: "paid-10",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "workflowfounder",
    profileUrl: "https://www.reddit.com/user/workflowfounder",
    title: "Paid acquisition is our weakest channel \u2014 agency recommendations?",
    body: "SEO and outbound both work for us but paid has never really clicked. We have budget to test properly now and would rather work with a team that has already done this for vertical SaaS.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 93,
    reason: "Budget: explicitly available for serious testing; Fit: vertical SaaS experience requested; Buying signal: directly asking for agency recommendations.",
    index: 17,
  },
  "aiopsfounder": {
    id: "paid-11",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "aiopsfounder",
    profileUrl: "https://www.reddit.com/user/aiopsfounder",
    title: "Who would you hire to audit $40k/month in Google Ads?",
    body: "We have an internal marketer but want an experienced outside operator to review structure, attribution and search terms before we scale further. Ideally someone who understands technical B2B.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    matchScore: 92,
    reason: "Spend: ~$40k/month; Scope: audit structure, attribution and search terms; Buying signal: explicitly wants an experienced outside operator.",
    index: 18,
  },
  "procurementceo": {
    id: "paid-12",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "procurementceo",
    profileUrl: "https://www.reddit.com/user/procurementceo",
    title: "Looking for a growth partner before our Series A push",
    body: "We need to prove a more repeatable inbound and paid engine before fundraising. Looking for someone who can work closely with our founder and sales lead for the next 3-6 months.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 91,
    reason: "Timing: pre-Series A growth push; Scope: 3-6 month engagement; Buying signal: actively looking for a hands-on growth partner.",
    index: 19,
  },
  "supplementoperator": {
    id: "meta-6",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "supplementoperator",
    profileUrl: "https://www.reddit.com/user/supplementoperator",
    title: "Need a Meta agency comfortable with $150k+/month spend",
    body: "We are scaling a supplement brand and our current team is maxed out. Looking for a partner that can handle media buying, creative testing and weekly reporting at this spend level.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 96,
    reason: "Spend: $150k+/month; Scope: media buying + creative testing + reporting; Buying signal: actively sourcing a partner that can operate at scale.",
    index: 20,
  },
  "coffeecommerce": {
    id: "meta-7",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "coffeecommerce",
    profileUrl: "https://www.reddit.com/user/coffeecommerce",
    title: "Anyone know a good paid social team for subscription ecommerce?",
    body: "We sell coffee subscriptions and need a team that understands retention economics, not just front-end ROAS. Looking for recommendations from other subscription brands.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    matchScore: 95,
    reason: "Business model: subscription ecommerce; Need: paid social tied to retention economics; Buying signal: directly asking peer operators for team recommendations.",
    index: 21,
  },
  "fashionbrandops": {
    id: "meta-8",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "fashionbrandops",
    profileUrl: "https://www.reddit.com/user/fashionbrandops",
    title: "Firing our Facebook ads agency \u2014 what should I look for next?",
    body: "We are tired of slow reporting and recycled creative. Planning to make a change this month and want a more proactive agency that can own creative strategy as well as buying.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    matchScore: 94,
    reason: "Timing: switching this month; Pain: weak reporting + recycled creative; Buying signal: actively defining requirements for the replacement agency.",
    index: 22,
  },
  "furniturefounder": {
    id: "meta-9",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "furniturefounder",
    profileUrl: "https://www.reddit.com/user/furniturefounder",
    title: "Looking for an agency to help us scale Meta internationally",
    body: "US is working well and we want to expand paid social into the UK and Germany. Looking for a team with experience localizing creative and scaling ecommerce across markets.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 92,
    reason: "Growth goal: international expansion; Need: localized creative + multi-market Meta scaling; Buying signal: actively looking for an experienced agency.",
    index: 23,
  },
  "cybersecurityceo": {
    id: "seo-4",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "cybersecurityceo",
    profileUrl: "https://www.reddit.com/user/cybersecurityceo",
    title: "Need a technical SEO/content partner for cybersecurity",
    body: "Our buyers are security leaders and generic content does not work. Looking for a partner that can interview subject matter experts and build a serious organic program around technical topics.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 96,
    reason: "Audience: security leaders; Need: SME-led technical SEO/content; Buying signal: explicitly looking for a specialized external partner.",
    index: 24,
  },
  "finopsfounder": {
    id: "seo-5",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "finopsfounder",
    profileUrl: "https://www.reddit.com/user/finopsfounder",
    title: "Looking for someone to own SEO after our first funding round",
    body: "We just raised and want to invest in organic properly. Need someone to build the roadmap, publish consistently and report against pipeline, not vanity traffic.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 95,
    reason: "Funding signal: recently raised; Scope: roadmap + execution + pipeline reporting; Buying signal: ready to invest in a long-term organic partner.",
    index: 25,
  },
  "healthtechgrowth": {
    id: "seo-6",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "healthtechgrowth",
    profileUrl: "https://www.reddit.com/user/healthtechgrowth",
    title: "Any B2B content agencies that understand healthcare?",
    body: "We need a partner who can create credible content for operations and finance leaders in healthcare. Most agencies we talk to feel too generic.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 93,
    reason: "Industry fit: healthcare B2B; Need: credible vertical content; Buying signal: already evaluating agencies and asking for recommendations.",
    index: 26,
  },
  "remoteworkceo": {
    id: "seo-7",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "remoteworkceo",
    profileUrl: "https://www.reddit.com/user/remoteworkceo",
    title: "SEO is finally a priority \u2014 looking for the right partner",
    body: "We are doing roughly $120k MRR and have almost no organic acquisition. Looking for a small team that can build topic strategy, write with our experts and own distribution.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 91,
    reason: "Company scale: ~$120k MRR; Need: topic strategy + expert-led writing + distribution; Buying signal: organic is now a funded priority and they want a partner.",
    index: 27,
  },
  "crmfounderhq": {
    id: "paid-13",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "crmfounderhq",
    profileUrl: "https://www.reddit.com/user/crmfounderhq",
    title: "Need a paid growth partner who understands sales-led SaaS",
    body: "We are at $210k MRR and paid has never become a reliable channel. Looking for someone who can work with our sales data, rebuild Google and LinkedIn, and own weekly experimentation.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 95,
    reason: "Company scale: ~$210k MRR; Need: rebuild Google + LinkedIn around sales data; Buying signal: actively looking for an external paid growth partner.",
    index: 28,
  },
  "insurtechbuilder": {
    id: "paid-14",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "insurtechbuilder",
    profileUrl: "https://www.reddit.com/user/insurtechbuilder",
    title: "Who can help us scale Google Ads without wrecking CAC?",
    body: "We have a profitable campaign at about $15k/month but every attempt to scale hurts economics. Looking for someone experienced with high-LTV B2B products.",
    subreddit: "PPC",
    postUrl: "https://www.reddit.com/r/PPC/",
    matchScore: 94,
    reason: "Current spend: ~$15k/month; Goal: scale while protecting CAC; Buying signal: actively looking for a specialist with relevant B2B experience.",
    index: 29,
  },
  "saasfinanceceo": {
    id: "paid-15",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "saasfinanceceo",
    profileUrl: "https://www.reddit.com/user/saasfinanceceo",
    title: "Looking for help before we double our paid budget",
    body: "We are planning to go from $20k to $40k/month next quarter and want an expert to audit creative, attribution and landing pages before we do it.",
    subreddit: "marketing",
    postUrl: "https://www.reddit.com/r/marketing/",
    matchScore: 93,
    reason: "Budget increase: $20k \u2192 $40k/month; Scope: creative + attribution + landing pages; Buying signal: wants an expert before scaling.",
    index: 30,
  },
  "opsplatformfounder": {
    id: "paid-16",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "opsplatformfounder",
    profileUrl: "https://www.reddit.com/user/opsplatformfounder",
    title: "Paid ads are generating leads but not pipeline",
    body: "We can get form fills but almost none turn into real opportunities. Looking for someone who can fix targeting and the conversion path end to end.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 92,
    reason: "Problem: lead quality is poor despite volume; Need: targeting + funnel correction; Buying signal: explicitly looking for outside help.",
    index: 31,
  },
  "edtechoperator": {
    id: "paid-17",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "edtechoperator",
    profileUrl: "https://www.reddit.com/user/edtechoperator",
    title: "Need a performance marketer for our next growth stage",
    body: "We are moving from founder-led growth to a repeatable acquisition engine. Looking for someone who can own paid search, paid social and testing cadence.",
    subreddit: "Entrepreneur",
    postUrl: "https://www.reddit.com/r/Entrepreneur/",
    matchScore: 91,
    reason: "Stage: moving beyond founder-led growth; Scope: paid search + paid social; Buying signal: actively looking for someone to own acquisition.",
    index: 32,
  },
  "workflowai": {
    id: "paid-18",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "workflowai",
    profileUrl: "https://www.reddit.com/user/workflowai",
    title: "Any agency strong at paid acquisition for AI SaaS?",
    body: "We have traction through communities and partnerships but paid is weak. Looking for a team with real AI/B2B experience, not generic ecommerce playbooks.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 90,
    reason: "Need: B2B/AI paid acquisition expertise; Constraint: rejects generic playbooks; Buying signal: directly asking for an agency.",
    index: 33,
  },
  "devopsceo": {
    id: "paid-19",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "devopsceo",
    profileUrl: "https://www.reddit.com/user/devopsceo",
    title: "Looking for someone to audit our whole paid funnel",
    body: "Google and LinkedIn are both underperforming and our landing pages are probably part of the problem. Need someone senior to diagnose the full funnel.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 89,
    reason: "Channels: Google + LinkedIn; Problem: paid funnel underperforming; Buying signal: specifically wants a senior end-to-end audit.",
    index: 34,
  },
  "verticalsaasowner": {
    id: "paid-20",
    searchId: "paid-acquisition",
    searchName: "SaaS founders looking for paid acquisition help",
    username: "verticalsaasowner",
    profileUrl: "https://www.reddit.com/user/verticalsaasowner",
    title: "Need outside help with acquisition before hiring internally",
    body: "We are not ready for a full-time growth hire but need to get paid acquisition working now. Looking for a fractional person or small agency for the next few months.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 88,
    reason: "Timing: needs help now before hiring internally; Engagement: fractional or small agency; Buying signal: clear short-term budgeted need.",
    index: 35,
  },
  "beautybrandgrowth": {
    id: "meta-10",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "beautybrandgrowth",
    profileUrl: "https://www.reddit.com/user/beautybrandgrowth",
    title: "Looking for a Meta agency that can own creative too",
    body: "We are at roughly $400k/month revenue and creative output is our bottleneck. Need a team that can source creators, develop concepts and run the account.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 96,
    reason: "Scale: ~$400k/month revenue; Need: creative production + media buying; Buying signal: actively searching for a full-service Meta partner.",
    index: 36,
  },
  "snackbrandowner": {
    id: "meta-11",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "snackbrandowner",
    profileUrl: "https://www.reddit.com/user/snackbrandowner",
    title: "Any good Meta teams for food & beverage?",
    body: "We are a growing snack brand and want to scale beyond founder-run ads. Looking for a team that understands creative testing and retail + DTC economics.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    matchScore: 95,
    reason: "Category: food & beverage; Need: creative testing + media buying; Buying signal: wants to move beyond founder-run ads.",
    index: 37,
  },
  "travelgearco": {
    id: "meta-12",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "travelgearco",
    profileUrl: "https://www.reddit.com/user/travelgearco",
    title: "Need a Meta audit before holiday scaling",
    body: "We plan to triple spend for Q4 and want outside eyes on account structure, creative fatigue and attribution first. Who would you recommend?",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    matchScore: 94,
    reason: "Timing: pre-Q4 scale; Goal: triple spend; Buying signal: explicitly asking for an outside Meta audit and recommendations.",
    index: 38,
  },
  "wellnesscommerce": {
    id: "meta-13",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "wellnesscommerce",
    profileUrl: "https://www.reddit.com/user/wellnesscommerce",
    title: "Switching agencies after three flat months",
    body: "Performance has plateaued and our current agency is not bringing new ideas. We want a more proactive team that can move fast on creative and testing.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 93,
    reason: "Pain: three months of flat performance; Need: faster creative/testing; Buying signal: explicitly preparing to switch agencies.",
    index: 39,
  },
  "jewelryfounder": {
    id: "meta-14",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "jewelryfounder",
    profileUrl: "https://www.reddit.com/user/jewelryfounder",
    title: "Looking for an agency to get us past $50k/month spend",
    body: "We are profitable at $25k-$30k/month but cannot scale further. Looking for an agency with strong creative strategy for jewelry or fashion.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    matchScore: 92,
    reason: "Current spend: ~$25k-$30k/month; Goal: scale beyond $50k/month; Buying signal: explicitly looking for a category-relevant agency.",
    index: 40,
  },
  "fitnessbrandco": {
    id: "meta-15",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "fitnessbrandco",
    profileUrl: "https://www.reddit.com/user/fitnessbrandco",
    title: "Need more creative testing \u2014 agency recommendations?",
    body: "Our account is decent but we only test a handful of concepts each month. Looking for a team that can produce and test much more aggressively.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 91,
    reason: "Bottleneck: creative testing volume; Need: agency-led production + experimentation; Buying signal: asking directly for agency recommendations.",
    index: 41,
  },
  "homefitnessops": {
    id: "meta-16",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "homefitnessops",
    profileUrl: "https://www.reddit.com/user/homefitnessops",
    title: "Who can help us fix Meta before Black Friday?",
    body: "CPMs are up, creative is stale and our team is stretched. Looking for outside help before the holiday season ramps up.",
    subreddit: "FacebookAds",
    postUrl: "https://www.reddit.com/r/FacebookAds/",
    matchScore: 90,
    reason: "Urgency: pre-Black Friday; Problems: CPM + stale creative + bandwidth; Buying signal: looking for immediate outside help.",
    index: 42,
  },
  "kidsbrandowner": {
    id: "meta-17",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "kidsbrandowner",
    profileUrl: "https://www.reddit.com/user/kidsbrandowner",
    title: "Looking for a senior Meta consultant for a second opinion",
    body: "We spend around $80k/month and want an independent audit before renewing with our current agency. Ideally someone who has worked with parenting brands.",
    subreddit: "ecommerce",
    postUrl: "https://www.reddit.com/r/ecommerce/",
    matchScore: 89,
    reason: "Spend: ~$80k/month; Timing: before agency renewal; Buying signal: actively sourcing an independent senior consultant.",
    index: 43,
  },
  "outdoorbrandops": {
    id: "meta-18",
    searchId: "meta-ads",
    searchName: "Ecommerce brands looking for a Meta ads agency",
    username: "outdoorbrandops",
    profileUrl: "https://www.reddit.com/user/outdoorbrandops",
    title: "Need an agency for Meta + creative localization",
    body: "We are expanding from the US into Europe and need a partner who can localize creative while managing paid social across markets.",
    subreddit: "DTC",
    postUrl: "https://www.reddit.com/r/DTC/",
    matchScore: 88,
    reason: "Growth goal: international expansion; Need: localization + paid social management; Buying signal: looking for a multi-market agency partner.",
    index: 44,
  },
  "paymentsfounder": {
    id: "seo-8",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "paymentsfounder",
    profileUrl: "https://www.reddit.com/user/paymentsfounder",
    title: "Looking for a B2B SEO partner after PMF",
    body: "Sales are working but organic is almost zero. We want a team that can build the strategy, interview customers and publish consistently.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 96,
    reason: "Stage: post-PMF; Need: strategy + customer interviews + publishing; Buying signal: actively looking for an external SEO partner.",
    index: 45,
  },
  "logisticsceo": {
    id: "seo-9",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "logisticsceo",
    profileUrl: "https://www.reddit.com/user/logisticsceo",
    title: "Any content agencies good at complex B2B products?",
    body: "We sell logistics software and need someone who can turn SME interviews into content that actually supports pipeline. Most agencies feel too surface-level.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 95,
    reason: "Industry: complex B2B software; Need: SME-led content tied to pipeline; Buying signal: already evaluating agencies.",
    index: 46,
  },
  "hrsoftwareceo": {
    id: "seo-10",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "hrsoftwareceo",
    profileUrl: "https://www.reddit.com/user/hrsoftwareceo",
    title: "Need someone to own organic demand gen",
    body: "We want one partner to own SEO, content briefs, expert interviews and distribution instead of coordinating multiple freelancers.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 94,
    reason: "Scope: SEO + content + distribution; Preference: single accountable partner; Buying signal: wants to consolidate external work now.",
    index: 47,
  },
  "recruitingtechfounder": {
    id: "seo-11",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "recruitingtechfounder",
    profileUrl: "https://www.reddit.com/user/recruitingtechfounder",
    title: "Looking for SEO help before we expand into the US",
    body: "We have traction in Europe and want to build US organic demand before expanding sales. Need a partner who understands B2B search and category education.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 93,
    reason: "Expansion: entering US market; Need: B2B SEO + category education; Buying signal: looking for a partner before sales expansion.",
    index: 48,
  },
  "devsecopsfounder": {
    id: "seo-12",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "devsecopsfounder",
    profileUrl: "https://www.reddit.com/user/devsecopsfounder",
    title: "Technical content partner recommendations?",
    body: "We need content written for engineers and security teams, not generic marketing copy. Looking for a small specialist team.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 92,
    reason: "Audience: engineers + security; Need: specialist technical content; Buying signal: directly asking for partner recommendations.",
    index: 49,
  },
  "accountingsoftwareceo": {
    id: "seo-13",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "accountingsoftwareceo",
    profileUrl: "https://www.reddit.com/user/accountingsoftwareceo",
    title: "Who can build an SEO moat for vertical SaaS?",
    body: "We have decent branded traffic but almost no non-brand organic. Looking for someone to own keyword strategy and editorial for the next year.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 91,
    reason: "Need: non-brand organic growth; Commitment: year-long strategy; Buying signal: actively looking for an owner of SEO + editorial.",
    index: 50,
  },
  "medtechgrowth": {
    id: "seo-14",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "medtechgrowth",
    profileUrl: "https://www.reddit.com/user/medtechgrowth",
    title: "Need a content team comfortable with regulated industries",
    body: "We sell to healthcare operations teams and need content that can pass internal review while still being useful and search-driven.",
    subreddit: "B2Bmarketing",
    postUrl: "https://www.reddit.com/r/B2Bmarketing/",
    matchScore: 90,
    reason: "Industry: regulated healthcare; Need: review-safe search-driven content; Buying signal: looking for a specialized content team.",
    index: 51,
  },
  "marketplacesaas": {
    id: "seo-15",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "marketplacesaas",
    profileUrl: "https://www.reddit.com/user/marketplacesaas",
    title: "SEO/content is now our top growth priority",
    body: "We have budget approved and want to move quickly. Looking for a partner that can start with research and publish within the first month.",
    subreddit: "startups",
    postUrl: "https://www.reddit.com/r/startups/",
    matchScore: 89,
    reason: "Budget: already approved; Timing: wants to start immediately; Buying signal: SEO/content is explicitly the top growth priority.",
    index: 52,
  },
  "workflowopsceo": {
    id: "seo-16",
    searchId: "seo-content",
    searchName: "Founders looking for SEO or content partners",
    username: "workflowopsceo",
    profileUrl: "https://www.reddit.com/user/workflowopsceo",
    title: "Looking for a small content-led growth team",
    body: "We want someone who can work directly with founders and customers to build content around real problems, then distribute it across search and communities.",
    subreddit: "SaaS",
    postUrl: "https://www.reddit.com/r/SaaS/",
    matchScore: 88,
    reason: "Need: customer-led content + distribution; Preference: small hands-on team; Buying signal: actively looking for an external growth partner.",
    index: 53,
  }
};

const MOCK_RELATIONSHIP_LISTS: RelationshipList[] = [
  { id: "reddit-leads", name: "Reddit leads" },
  { id: "high-intent", name: "High intent" },
  { id: "agency-prospects", name: "Agency prospects" },
];

const MOCK_COMPANIES = [
  "Northstar Labs",
  "Relay Software",
  "Atlas Cloud",
  "Fieldnote",
  "Orbit Systems",
  "Meridian AI",
  "Juniper Commerce",
  "SignalWorks",
  "Pioneer Labs",
  "LayerNine",
];

const MOCK_LOCATIONS = [
  "San Francisco, CA",
  "New York, NY",
  "Austin, TX",
  "London, UK",
  "Berlin, Germany",
  "Toronto, Canada",
];

function getMockCategoryCopy(searchId: string) {
  if (searchId === "meta-ads") {
    return {
      whoTheyAre:
        "Ecommerce founder or operator responsible for paid social growth, creative performance, and acquisition efficiency.",
      likelyNeed:
        "A Meta ads partner who can scale spend while improving creative testing, account performance, and reporting.",
      possibleValue:
        "Strong agency prospect. They are actively evaluating outside Meta ads support and have a clear performance or scaling trigger.",
      suggestedApproach:
        "Reply with one useful observation about creative velocity or scaling before offering help. Keep it practical and ask one question about their current testing cadence.",
      suggestedReply:
        "At that spend level I’d look at creative velocity and account structure together rather than treating them separately. If you want, I can share the testing cadence I’d use to figure out whether the bottleneck is creative or buying.",
      personType: "Ecommerce founder / operator",
      tag: "Meta ads buyer",
    };
  }

  if (searchId === "seo-content") {
    return {
      whoTheyAre:
        "B2B founder or operator investing in organic acquisition, expert-led content, and search-driven growth.",
      likelyNeed:
        "An SEO and content partner who can own strategy, expert-led content production, and organic distribution.",
      possibleValue:
        "Strong content/SEO prospect. They have a defined organic growth need and are actively looking for an external partner.",
      suggestedApproach:
        "Lead with a useful content or SEO framework tied to the problem they described. Avoid a pitch and ask whether they want a simple first-90-days outline.",
      suggestedReply:
        "I’d start by mapping the topics closest to active customer pain, then build content around expert interviews instead of generic keyword pieces. If useful, I can share a simple way to prioritize the first 10 topics.",
      personType: "B2B founder / operator",
      tag: "SEO/content buyer",
    };
  }

  return {
    whoTheyAre:
      "B2B SaaS founder or operator actively working on acquisition, pipeline efficiency, and paid growth.",
    likelyNeed:
      "A paid acquisition partner who can improve CAC, campaign structure, creative testing, attribution, and conversion.",
    possibleValue:
      "Strong paid-growth prospect. They have an active acquisition problem and are explicitly considering outside expertise.",
    suggestedApproach:
      "Answer the acquisition problem first with a concrete diagnostic idea. Keep the reply non-salesy and ask one question about the biggest current bottleneck.",
    suggestedReply:
      "A good first step is separating whether the CAC increase is coming from targeting, creative fatigue, or the landing page. At your spend level I’d audit those three together before changing budget. Happy to share the framework I’d use if useful.",
    personType: "SaaS founder / operator",
    tag: "Paid acquisition buyer",
  };
}

function getMockDetailByPersonId(personId: string) {
  const username = getRedditUsernameFromPersonId(personId).toLowerCase();
  return MOCK_OPPORTUNITY_DETAILS[username] || null;
}

function buildFallbackMockDetail(usernameValue: string): MockOpportunityDetail | null {
  const username = getRedditUsernameFromPersonId(usernameValue)
    .trim()
    .toLowerCase();

  if (!username) return null;

  let hash = 0;
  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  const categoryIndex = hash % 3;
  const searchId =
    categoryIndex === 0
      ? "paid-acquisition"
      : categoryIndex === 1
        ? "meta-ads"
        : "seo-content";
  const searchName =
    searchId === "paid-acquisition"
      ? "SaaS founders looking for paid acquisition help"
      : searchId === "meta-ads"
        ? "Ecommerce brands looking for a Meta ads agency"
        : "Founders looking for SEO or content partners";
  const subreddit =
    searchId === "paid-acquisition"
      ? "SaaS"
      : searchId === "meta-ads"
        ? "ecommerce"
        : "B2Bmarketing";
  const title =
    searchId === "paid-acquisition"
      ? "Looking for outside help improving acquisition performance"
      : searchId === "meta-ads"
        ? "Looking for a stronger Meta ads and creative partner"
        : "Looking for an SEO and content partner";
  const body =
    searchId === "paid-acquisition"
      ? "We have a working product and sales motion, but acquisition performance is inconsistent. I am looking for an experienced outside partner who can diagnose the funnel and help us improve results."
      : searchId === "meta-ads"
        ? "We are actively evaluating outside help for Meta ads, creative testing and scaling. I want a hands-on partner who can move quickly and improve performance."
        : "Organic growth is now a priority. I am looking for a partner who can own SEO strategy, expert-led content and consistent publishing.";
  const reason =
    searchId === "paid-acquisition"
      ? "Need: improve acquisition efficiency; Fit: active B2B growth problem; Buying signal: explicitly evaluating outside help."
      : searchId === "meta-ads"
        ? "Need: Meta ads + creative testing; Fit: active ecommerce growth problem; Buying signal: explicitly evaluating an outside partner."
        : "Need: SEO + content ownership; Fit: active organic growth priority; Buying signal: explicitly looking for an external partner.";

  return {
    id: `demo-record-${username}`,
    searchId,
    searchName,
    username,
    profileUrl: `https://www.reddit.com/user/${encodeURIComponent(username)}`,
    title,
    body,
    subreddit,
    postUrl: `https://www.reddit.com/user/${encodeURIComponent(username)}/`,
    matchScore: 88 + (hash % 12),
    reason,
    index: hash % 54,
  };
}

function resolveMockDetail(personId: string, explicitUsername = "") {
  return (
    getMockDetailByPersonId(personId) ||
    getMockDetailByPersonId(explicitUsername) ||
    buildFallbackMockDetail(explicitUsername || personId)
  );
}

function buildMockRelationship(mock: MockOpportunityDetail): RelationshipRecord {
  const category = getMockCategoryCopy(mock.searchId);
  const company = MOCK_COMPANIES[mock.index % MOCK_COMPANIES.length];
  const location = MOCK_LOCATIONS[mock.index % MOCK_LOCATIONS.length];
  const discoveredAt = DEMO_DETAIL_NOW - ((mock.index % 14) + 2) * 3_600_000;
  const safeCompany = company.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const mockPhoneSuffix = String(1000 + (mock.index % 8999)).padStart(4, "0");
  const isMeta = mock.searchId === "meta-ads";
  const isSeo = mock.searchId === "seo-content";

  return {
    id: encodeURIComponent(`reddit:${mock.username.toLowerCase()}`),
    redditUsername: mock.username,
    displayName: mock.username,
    avatarUrl: "",
    bio: `${category.personType} discussing ${mock.searchName.toLowerCase()} on Reddit. Active in r/${mock.subreddit} and currently evaluating outside help.`,
    whoTheyAre: category.whoTheyAre,
    stage: mock.index % 3 === 0 ? "Interested" : "Replied",
    tags: [
      `r/${mock.subreddit}`,
      category.tag,
      "High intent",
      isMeta ? "Ecommerce" : isSeo ? "Organic growth" : "B2B SaaS",
    ],
    nextStep:
      mock.index % 2 === 0
        ? "Send tailored follow-up with a short audit"
        : "Book a 20-minute intro call",
    source: "Reddit",
    profileUrl: mock.profileUrl,
    email: `${mock.username}@${safeCompany}.example`,
    phone: `+1 415 555 ${mockPhoneSuffix}`,
    company,
    location,
    listIds: [
      "reddit-leads",
      "high-intent",
      "agency-prospects",
    ],
    createdAtMs: discoveredAt,
    updatedAtMs: DEMO_DETAIL_NOW - 18 * 60_000,
    lastInteractionAtMs: DEMO_DETAIL_NOW - 24 * 60_000,
    lastMessage:
      "Thanks — this is useful. We are comparing a few options now and I’m open to seeing how you would approach it.",
    matchScore: mock.matchScore,
    intent: "High intent",
    whyTheyMatch: mock.reason,
    likelyNeed: category.likelyNeed,
    possibleValue: category.possibleValue,
    latestEvidenceTitle: mock.title,
    latestEvidenceUrl: mock.postUrl,
  };
}

function buildMockAnalysis(mock: MockOpportunityDetail): OpportunityAnalysis {
  const category = getMockCategoryCopy(mock.searchId);
  const signals = mock.reason
    .split(";")
    .map((item) => item.trim())
    .filter(Boolean);

  return {
    opportunitySummary: `High-intent Reddit opportunity. ${mock.title}. ${signals[signals.length - 1] || mock.reason}`,
    whoTheyAre: category.whoTheyAre,
    personType: category.personType,
    whyTheyMatch: mock.reason,
    likelyNeed: category.likelyNeed,
    possibleValue: category.possibleValue,
    intent: "High intent",
    matchScore: mock.matchScore,
    signals,
    suggestedApproach: category.suggestedApproach,
    suggestedFirstMessage: category.suggestedReply,
    risksOrUnknowns: [
      "Exact budget and decision process are not public.",
      "Confirm whether they are still actively evaluating partners before pitching.",
    ],
    confidence: Math.min(0.99, Math.max(0.82, mock.matchScore / 100)),
  };
}

function buildMockTimeline(
  mock: MockOpportunityDetail,
  relationship: RelationshipRecord,
): TimelineItem[] {
  const category = getMockCategoryCopy(mock.searchId);

  return [
    {
      id: `demo-incoming-${mock.id}`,
      kind: "message",
      direction: "incoming",
      actor: `u/${mock.username}`,
      action: "replied to your Reddit message",
      body:
        "Thanks — this is useful. We are comparing a few options now and I’m open to seeing how you would approach it.",
      timestampMs: DEMO_DETAIL_NOW - 24 * 60_000,
    },
    {
      id: `demo-outgoing-${mock.id}`,
      kind: "message",
      direction: "outgoing",
      actor: "You",
      action: "sent a Reddit message",
      body: category.suggestedReply,
      timestampMs: DEMO_DETAIL_NOW - 46 * 60_000,
    },
    {
      id: `demo-stage-${mock.id}`,
      kind: "system",
      actor: "Bantico",
      action: "updated the relationship stage",
      body: "Stage changed from New to Replied after a response was detected.",
      timestampMs: DEMO_DETAIL_NOW - 23 * 60_000,
    },
    {
      id: `demo-match-${mock.id}`,
      kind: "system",
      actor: "Bantico",
      action: "flagged this as a high-intent match",
      body: mock.reason,
      timestampMs: relationship.createdAtMs + 4 * 60_000,
    },
    {
      id: `demo-discovery-${mock.id}`,
      kind: "system",
      actor: "Bantico",
      action: "discovered this person in the opportunity feed",
      body: mock.title,
      timestampMs: relationship.createdAtMs,
    },
  ];
}

function buildMockTasks(mock: MockOpportunityDetail): RelationshipTask[] {
  return [
    {
      id: `demo-task-followup-${mock.id}`,
      title: "Send tailored follow-up with a 3-point audit",
      completed: false,
      createdAtMs: DEMO_DETAIL_NOW - 18 * 60_000,
    },
    {
      id: `demo-task-call-${mock.id}`,
      title: "Prepare questions for the intro call",
      completed: false,
      createdAtMs: DEMO_DETAIL_NOW - 52 * 60_000,
    },
    {
      id: `demo-task-company-${mock.id}`,
      title: "Review company growth context and current channel mix",
      completed: false,
      createdAtMs: DEMO_DETAIL_NOW - 2 * 3_600_000,
    },
    {
      id: `demo-task-done-${mock.id}`,
      title: "Review matched Reddit post and intent signals",
      completed: true,
      createdAtMs: DEMO_DETAIL_NOW - 3 * 3_600_000,
    },
  ];
}

function buildMockNotes(mock: MockOpportunityDetail): RelationshipNote[] {
  const category = getMockCategoryCopy(mock.searchId);

  return [
    {
      id: `demo-note-1-${mock.id}`,
      body: `High-intent opportunity from “${mock.searchName}”. They replied positively, so the next message should be specific and useful rather than a generic pitch.`,
      createdAtMs: DEMO_DETAIL_NOW - 30 * 60_000,
    },
    {
      id: `demo-note-2-${mock.id}`,
      body: `Likely need: ${category.likelyNeed}`,
      createdAtMs: DEMO_DETAIL_NOW - 68 * 60_000,
    },
    {
      id: `demo-note-3-${mock.id}`,
      body: `Qualification note: match score ${mock.matchScore}/100. Public buying signal is strong, but confirm budget, timing, and who owns the final decision on the call.`,
      createdAtMs: DEMO_DETAIL_NOW - 2 * 3_600_000,
    },
  ];
}

function buildMockMeetings(mock: MockOpportunityDetail): MockMeeting[] {
  return [
    {
      id: `demo-meeting-intro-${mock.id}`,
      title: "20-min intro call",
      startsAtMs: DEMO_DETAIL_NOW + 2 * 86_400_000 + 3 * 3_600_000,
      durationMinutes: 20,
      attendee: `u/${mock.username}`,
      location: "Google Meet",
    },
    {
      id: `demo-meeting-followup-${mock.id}`,
      title: "Growth audit follow-up",
      startsAtMs: DEMO_DETAIL_NOW + 6 * 86_400_000 + 2 * 3_600_000,
      durationMinutes: 30,
      attendee: `u/${mock.username}`,
      location: "Google Meet",
    },
  ];
}

function buildMockFiles(mock: MockOpportunityDetail): MockFile[] {
  const categoryLabel =
    mock.searchId === "meta-ads"
      ? "Meta ads"
      : mock.searchId === "seo-content"
        ? "SEO-content"
        : "paid-acquisition";

  return [
    {
      id: `demo-file-brief-${mock.id}`,
      name: `${categoryLabel}-opportunity-brief.pdf`,
      type: "PDF",
      size: "284 KB",
      addedAtMs: DEMO_DETAIL_NOW - 42 * 60_000,
    },
    {
      id: `demo-file-audit-${mock.id}`,
      name: `${mock.username}-mini-audit.pdf`,
      type: "PDF",
      size: "1.2 MB",
      addedAtMs: DEMO_DETAIL_NOW - 74 * 60_000,
    },
    {
      id: `demo-file-notes-${mock.id}`,
      name: "qualification-notes.txt",
      type: "TXT",
      size: "18 KB",
      addedAtMs: DEMO_DETAIL_NOW - 2 * 3_600_000,
    },
  ];
}

function getMockReply(mock: MockOpportunityDetail | null) {
  if (!mock) return "";
  return getMockCategoryCopy(mock.searchId).suggestedReply;
}

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

const PASTEL_PILL_STYLES = [
  "bg-[#F0E8FF] text-[#7B3FC3]", // Purple
  "bg-[#FCE7F3] text-[#A33A78]", // Pink
  "bg-[#FBE6EB] text-[#A33A59]", // Cherry
  "bg-[#FDE9E5] text-[#B04735]", // Red
  "bg-[#FCE9DF] text-[#B2552A]", // Vermilion
  "bg-[#FCECDC] text-[#A45A08]", // Orange
  "bg-[#FFF0D5] text-[#9A6200]", // Amber
  "bg-[#FFF7C9] text-[#7B7100]", // Yellow
  "bg-[#EAF7CF] text-[#5F7F16]", // Lime
  "bg-[#DFF6DE] text-[#2F7D3A]", // Shamrock
  "bg-[#DDF7E7] text-[#18783A]", // Green
  "bg-[#D9F7F2] text-[#167A72]", // Teal
  "bg-[#D9FAED] text-[#1E8262]", // Mint
  "bg-[#DDF8FA] text-[#147C89]", // Turquoise
  "bg-[#E2F4FB] text-[#176F91]", // Sky
  "bg-[#E2F2FB] text-[#1768AE]", // Blue
  "bg-[#E8F0FB] text-[#315FA8]", // Indigo
  "bg-[#E9F0FB] text-[#425DB7]", // Sapphire
  "bg-[#EEEAFF] text-[#6652C7]", // Violet
  "bg-[#F0EAFB] text-[#6546A8]", // Grape
] as const;

function getPastelPillStyle(label: string) {
  const normalized = label.trim().toLowerCase();

  if (normalized.includes("high intent")) {
    return "bg-[#F0E8FF] text-[#7B3FC3]";
  }

  if (normalized.includes("problem aware")) {
    return "bg-[#FFF0D5] text-[#9A6200]";
  }

  if (normalized.includes("relevant")) {
    return "bg-[#E2F2FB] text-[#1768AE]";
  }

  if (normalized.includes("reddit")) {
    return "bg-[#D9F7F2] text-[#167A72]";
  }

  if (normalized.includes("agency")) {
    return "bg-[#D9FAED] text-[#1E8262]";
  }

  let hash = 0;
  for (const character of normalized) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return PASTEL_PILL_STYLES[hash % PASTEL_PILL_STYLES.length];
}

function showDemoNotice(message: string) {
  if (typeof window === "undefined") return;

  // Demo-only feedback hook. This intentionally does not call any backend.
  window.dispatchEvent(
    new CustomEvent("bantico:demo-notice", {
      detail: { message },
    }),
  );

  console.info(`[Bantico demo] ${message}`);
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function formatRelativeTime(timestampMs: number) {
  if (!timestampMs) return "—";

  const difference = Math.max(0, Date.now() - timestampMs);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function formatLongDate(timestampMs: number) {
  if (!timestampMs) return "Recently";

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(timestampMs);
}

function formatDateOnly(timestampMs: number) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(timestampMs);
}

function normalizeOpportunityIntent(value: unknown) {
  const normalized = readString(value).toLowerCase();

  if (
    normalized.includes("high") ||
    normalized.includes("buying") ||
    normalized.includes("ready") ||
    normalized.includes("explicit request") ||
    /\blooking for\b/.test(normalized) ||
    /\basking for\b/.test(normalized) ||
    /\basks? for\b/.test(normalized) ||
    /\brecommend(?:ation|ations|ed|ing)?\b/.test(normalized) ||
    /\bseeking\b/.test(normalized)
  ) {
    return "High intent";
  }

  if (
    normalized.includes("problem") ||
    normalized.includes("pain") ||
    normalized.includes("aware") ||
    normalized.includes("struggling") ||
    normalized.includes("frustrated")
  ) {
    return "Problem aware";
  }

  if (normalized) return "Relevant";
  return "Unknown";
}

function isGenericReviewAction(value: string) {
  return /^(?:review(?: this)? opportunity|review relationship|review|check this opportunity)$/i.test(
    value.trim(),
  );
}

function getActionableMatchReason(value: string) {
  const cleaned = cleanOpportunitySentence(value);

  if (!cleaned) return "";

  const parts = cleaned
    .split(/\s+[—–]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);

  const bestPart = parts.length > 1 ? parts[parts.length - 1] : cleaned;

  return bestPart
    .replace(/^explicit request:\s*/i, "")
    .replace(/^strong match:\s*/i, "")
    .trim();
}

function capitalizeSentence(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`;
}

function cleanOpportunitySentence(value: string) {
  return value
    .replace(/\s+/g, " ")
    .replace(/\s*\(exact match[^)]*\)\.?$/i, "")
    .replace(/\s*\(.*?match.*?\)\.?$/i, "")
    .trim();
}

function inferLikelyNeed(
  latestEvidenceTitle: string,
  latestEvidenceText: string,
  whyTheyMatch: string,
) {
  const evidence = cleanOpportunitySentence(
    latestEvidenceTitle || latestEvidenceText,
  );

  if (evidence) {
    const asksFor = evidence.match(
      /(?:what (?:is|are)|best|recommend(?:ation|ations)? for|looking for|need(?:ing)?|asks? for)\s+(.+)/i,
    );

    if (asksFor?.[1]) {
      const need = asksFor[1]
        .replace(/[?.!]+$/, "")
        .replace(/^the\s+/i, "")
        .trim();

      if (need) {
        return need.charAt(0).toUpperCase() + need.slice(1);
      }
    }

    return evidence;
  }

  return cleanOpportunitySentence(whyTheyMatch);
}

function inferOpportunityValue(
  intent: string,
  likelyNeed: string,
) {
  if (intent === "High intent") {
    return likelyNeed
      ? `Potential customer. They are actively evaluating ${likelyNeed.toLowerCase()}.`
      : "Potential customer. They are actively evaluating solutions in this category.";
  }

  if (intent === "Problem aware") {
    return "Research or nurture opportunity. They clearly understand the problem but may still be exploring whether to act.";
  }

  return "Research contact. Their conversation may be useful for understanding the problem before deciding whether outreach makes sense.";
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getAbsoluteRedditUrl(value: string) {
  const url = value.trim();

  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("/")) {
    return `https://www.reddit.com${url}`;
  }

  return `https://www.reddit.com/${url.replace(/^\/+/, "")}`;
}

function decodeRouteValue(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function getRedditUsernameFromPersonId(value: string) {
  return decodeRouteValue(value)
    .replace(/^reddit:/i, "")
    .replace(/^u\//i, "")
    .trim();
}

function getCanonicalRelationshipDocumentId(value: string) {
  const decoded = decodeRouteValue(value).trim();

  if (/^reddit:/i.test(decoded)) {
    const username = getRedditUsernameFromPersonId(decoded).toLowerCase();
    return encodeURIComponent(`reddit:${username}`);
  }

  return decoded;
}

function applyOpportunityAnalysis(
  relationship: RelationshipRecord,
  analysis: OpportunityAnalysis,
): RelationshipRecord {
  const analyzedIntent = normalizeOpportunityIntent(analysis.intent);
  const analyzedApproach = readString(analysis.suggestedApproach);

  return {
    ...relationship,
    whoTheyAre:
      analysis.whoTheyAre ||
      relationship.whoTheyAre,
    nextStep:
      analyzedApproach && !isGenericReviewAction(analyzedApproach)
        ? analyzedApproach
        : relationship.nextStep,
    matchScore:
      Number.isFinite(analysis.matchScore)
        ? analysis.matchScore
        : relationship.matchScore,
    intent:
      analyzedIntent !== "Unknown" && analyzedIntent !== "Relevant"
        ? analyzedIntent
        : relationship.intent,
    whyTheyMatch:
      analysis.whyTheyMatch ||
      relationship.whyTheyMatch,
    likelyNeed:
      analysis.likelyNeed ||
      relationship.likelyNeed,
    possibleValue:
      analysis.possibleValue ||
      relationship.possibleValue,
  };
}

function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex h-[30px] items-center justify-between gap-3">
      <h2 className="text-[13px] font-[450] text-[#777777]">{title}</h2>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function AnalysisTextSkeleton({ lines = 3 }: { lines?: number }) {
  const widths = ["100%", "94%", "72%", "86%"];

  return (
    <div
      role="status"
      aria-label="Bantico is analyzing this section"
      className="space-y-2.5 py-0.5"
    >
      {Array.from({ length: lines }).map((_, index) => (
        <div
          key={index}
          className="h-4 animate-pulse rounded-full bg-[#e9e9e9]"
          style={{ width: widths[index % widths.length] }}
        />
      ))}
    </div>
  );
}

function PersonAvatar({
  relationship,
  size = 48,
}: {
  relationship: RelationshipRecord;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const src = relationship.avatarUrl || getRedditFallbackAvatar(relationship.redditUsername);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (!failed) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={`u/${relationship.redditUsername}`}
        width={size}
        height={size}
        onError={() => setFailed(true)}
        referrerPolicy="no-referrer"
        className="shrink-0 rounded-[10px] border border-black/[0.06] bg-[#f2f2f2] object-cover"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-[10px] border border-black/[0.06] bg-[#f2f2f2] text-[#8b8b8b]"
      style={{ width: size, height: size }}
    >
      <UserRound className="h-5 w-5" strokeWidth={1.7} />
    </span>
  );
}

function EmptyRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="-mx-[6px] flex min-h-[36px] items-center rounded-[6px] px-[6px] text-[13px] text-[#a0a0a0]">
      {children}
    </div>
  );
}

function Timeline({
  items,
  relationship,
  compact = false,
}: {
  items: TimelineItem[];
  relationship: RelationshipRecord;
  compact?: boolean;
}) {
  if (items.length === 0) {
    return <EmptyRow>No activity has been captured yet.</EmptyRow>;
  }

  const visibleItems = compact ? items.slice(0, 3) : items;

  return (
    <div>
      {visibleItems.map((item, index) => (
        <article
          key={item.id}
          className="grid grid-cols-[24px_minmax(0,1fr)] gap-[7px]"
        >
          <div className="flex flex-col items-center">
            <div className="flex h-7 w-6 items-center justify-center">
              {item.kind === "message" && item.direction === "incoming" ? (
                <PersonAvatar relationship={relationship} size={18} />
              ) : (
                <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#727272] text-[8px] font-medium text-white">
                  {item.kind === "system" ? "B" : "E"}
                </span>
              )}
            </div>
            {index < visibleItems.length - 1 ? (
              <span className="w-px flex-1 bg-[#e4e4e4]" />
            ) : null}
          </div>

          <div className="min-w-0 pb-[18px]">
            <div className="flex min-w-0 items-start justify-between gap-3 pt-[4px]">
              <div className="min-w-0 text-[13px] leading-[19px] text-[#777777]">
                <span className="font-medium text-[#303030]">{item.actor}</span>{" "}
                {item.action}
                <span className="ml-1 text-[#9c9c9c]">
                  · {formatRelativeTime(item.timestampMs)}
                </span>
              </div>
              <button
                type="button"
                aria-label="Activity actions"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#999999] opacity-0 hover:bg-black/[0.04] group-hover:opacity-100"
              >
                <MoreHorizontal className="h-3.5 w-3.5" />
              </button>
            </div>

            {item.body ? (
              <div className="mt-[7px] whitespace-pre-wrap text-[14px] leading-[22px] text-[#363636]">
                {item.body}
              </div>
            ) : null}
          </div>
        </article>
      ))}
    </div>
  );
}

function DetailRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[34px] grid-cols-[112px_minmax(0,1fr)] items-center gap-[10px] px-[14px]">
      <div className="flex min-w-0 items-center gap-[7px] text-[12px] text-[#777777]">
        <span className="shrink-0 text-[#929292]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function MatchScoreBars({
  score,
  reason,
}: {
  score: number;
  reason?: string;
}) {
  const normalizedScore = Math.max(
    0,
    Math.min(100, Math.round(score)),
  );
  const activeBars =
    normalizedScore >= 100
      ? 10
      : Math.max(0, Math.floor(normalizedScore / 10));
  const tooltipReason =
    reason?.trim() ||
    "This match is based on how closely the Reddit conversation aligns with the tracked search.";
  const tooltipRows = tooltipReason
    .split(/\n+|\s*[•]\s*|\s*;\s*|\s+[—–]\s+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    <div className="group/match relative inline-flex min-h-[28px] items-center px-[6px]">
      <div
        tabIndex={0}
        aria-label={`${activeBars} of 10 relevance indicators. ${tooltipReason}`}
        className="inline-flex cursor-help items-center gap-[2px] rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
      >
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cn(
              "h-[11px] w-[3px] rounded-full",
              index < activeBars
                ? "bg-[#67C467]"
                : "bg-[#e2e2e2]",
            )}
          />
        ))}
      </div>

      <div
        role="tooltip"
        className="pointer-events-none absolute right-0 top-[calc(100%+7px)] z-[80] w-[300px] translate-y-1 overflow-hidden rounded-[10px] border border-black/[0.08] bg-white text-left opacity-0 shadow-[0_10px_28px_rgba(0,0,0,0.11)] transition-all duration-150 group-hover/match:translate-y-0 group-hover/match:opacity-100 group-focus-within/match:translate-y-0 group-focus-within/match:opacity-100"
      >
        <div className="px-[12px] py-[10px] text-[11px] font-semibold leading-[16px] text-[#303236]">
          Why this may be relevant
        </div>

        <div className="border-t border-black/[0.06]">
          {tooltipRows.map((row, index) => {
            const labelledRow = row.match(/^([^:]{2,34}):\s*(.+)$/);

            return (
              <div
                key={`${row}-${index}`}
                className={cn(
                  "px-[12px] py-[9px]",
                  index > 0 && "border-t border-black/[0.06]",
                )}
              >
                {labelledRow ? (
                  <>
                    <div className="text-[10px] font-semibold uppercase tracking-[0.035em] text-[#8a8c90]">
                      {labelledRow[1]}
                    </div>
                    <div className="mt-[3px] text-[11px] leading-[16px] text-[#56585d]">
                      {labelledRow[2]}
                    </div>
                  </>
                ) : (
                  <div className="text-[11px] leading-[16px] text-[#56585d]">
                    {row}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function SuggestionInfoRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[38px] grid-cols-[122px_minmax(0,1fr)] items-center gap-[12px]">
      <div className="flex min-w-0 items-center gap-[8px] text-[12px] text-[#858585]">
        <span className="shrink-0 text-[#9a9a9a]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 truncate text-[13px] text-[#404040]">
        {children}
      </div>
    </div>
  );
}

function EditableDetailValue({
  value,
  placeholder,
  onSave,
  type = "text",
}: {
  value: string;
  placeholder: string;
  onSave: (value: string) => Promise<void>;
  type?: "text" | "email" | "tel";
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!editing) setDraft(value);
  }, [editing, value]);

  async function commit() {
    const nextValue = draft.trim();
    setSaving(true);

    try {
      await onSave(nextValue);
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className={cn(
          "flex min-h-[28px] w-full min-w-0 items-center rounded-[6px] px-[6px] text-left text-[12px] hover:bg-black/[0.035]",
          value ? "text-[#303030]" : "text-[#a0a0a0]",
        )}
      >
        <span className="min-w-0 flex-1 truncate">{value || placeholder}</span>
      </button>
    );
  }

  return (
    <div className="flex items-center gap-1">
      <input
        autoFocus
        type={type}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditing(false);
          if (event.key === "Enter") void commit();
        }}
        onBlur={() => void commit()}
        className="h-[28px] min-w-0 flex-1 rounded-[6px] border border-[#9cbcff] bg-white px-[7px] text-[12px] text-[#303030] outline-none ring-2 ring-[#4a8cff14]"
      />
      {saving ? (
        <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#777777]" />
      ) : null}
    </div>
  );
}

export default function PersonDetailPage() {
  const params = useParams<{ id?: string; personId?: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();

  const rawListId = Array.isArray(params?.id) ? params.id[0] : params?.id;
  const listId = decodeRouteValue(rawListId || "All-Relationships").trim();

  const rawPersonId = Array.isArray(params?.personId)
    ? params.personId[0]
    : params?.personId;

  const recordsRedditUsername =
    searchParams.get("redditUsername")?.trim() || "";

  const routeRedditUsername =
    (
      recordsRedditUsername ||
      getRedditUsernameFromPersonId(rawPersonId || "")
    )
      .trim()
      .toLowerCase();

  const personId = routeRedditUsername
    ? `reddit:${routeRedditUsername}`
    : decodeRouteValue(rawPersonId || "");

  const selectedTrackedSearchId =
    searchParams.get("demoOpportunity")?.trim() ||
    searchParams.get("trackedSearchId")?.trim() ||
    "";

  const backToListPath = `/demo-workspace/records/${encodeURIComponent(
    listId || "All-Relationships",
  )}`;

  const defaultRelationshipDocumentId =
    getCanonicalRelationshipDocumentId(personId);

  const [userId] = useState<string | null>("demo-user");
  const [relationship, setRelationship] = useState<RelationshipRecord>(
    EMPTY_RELATIONSHIP,
  );
  const [relationshipDocumentId, setRelationshipDocumentId] = useState(
    defaultRelationshipDocumentId,
  );
  const [relationshipSaved, setRelationshipSaved] = useState(false);
  const [timeline, setTimeline] = useState<TimelineItem[]>([]);
  const [tasks, setTasks] = useState<RelationshipTask[]>([]);
  const [notes, setNotes] = useState<RelationshipNote[]>([]);
  const [meetings, setMeetings] = useState<MockMeeting[]>([]);
  const [files, setFiles] = useState<MockFile[]>([]);
  const [allLists, setAllLists] = useState<RelationshipList[]>([]);
  const [selectedListIds, setSelectedListIds] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<MainTab>("overview");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [opportunityAnalysis, setOpportunityAnalysis] =
    useState<OpportunityAnalysis | null>(null);
  const [analysisLoading, setAnalysisLoading] =
    useState(false);
  const [analysisError, setAnalysisError] =
    useState<string | null>(null);
  const [analysisNotice, setAnalysisNotice] =
    useState<string | null>(null);
  const analysisNoticeTimerRef = useRef<number | null>(null);
  const [opportunityResultId, setOpportunityResultId] =
    useState("");
  const [resolvedTrackedSearchId, setResolvedTrackedSearchId] =
    useState("");
  const [showCreateMenu, setShowCreateMenu] = useState(false);
  const [showListMenu, setShowListMenu] = useState(false);
  const [showTaskExplanation, setShowTaskExplanation] = useState(false);
  const [taskExplanationPosition, setTaskExplanationPosition] = useState({
    top: 0,
    left: 0,
  });
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [taskDraft, setTaskDraft] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [replyDraftId, setReplyDraftId] = useState("");
  const [replyLoading, setReplyLoading] = useState(false);
  const [replyCanCancel, setReplyCanCancel] = useState(false);
  const [replyTyping, setReplyTyping] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replyCopied, setReplyCopied] = useState(false);
  const [replyPosting, setReplyPosting] = useState(false);
  const [replyPosted, setReplyPosted] = useState(false);
  const [replyPostError, setReplyPostError] = useState<string | null>(null);
  const [postedCommentId, setPostedCommentId] = useState("");
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const replyRequestKeyRef = useRef("");
  const replyCopiedTimerRef = useRef<number | null>(null);
  const replyTypingTimerRef = useRef<number | null>(null);
  const replyCancelTimerRef = useRef<number | null>(null);
  const replyAbortControllerRef = useRef<AbortController | null>(null);
  const replyTypingRunRef = useRef(0);
  const suggestedTaskRowRef = useRef<HTMLDivElement | null>(null);
  const taskExplanationCloseTimerRef = useRef<number | null>(null);
  const opportunityViewedKeysRef = useRef<Set<string>>(new Set());
  const lastTrackedTabRef = useRef<MainTab>("overview");

  useEffect(() => {
    return () => {
      if (analysisNoticeTimerRef.current !== null) {
        window.clearTimeout(analysisNoticeTimerRef.current);
      }

      if (replyCopiedTimerRef.current !== null) {
        window.clearTimeout(replyCopiedTimerRef.current);
      }

      if (replyTypingTimerRef.current !== null) {
        window.clearTimeout(replyTypingTimerRef.current);
      }

      if (replyCancelTimerRef.current !== null) {
        window.clearTimeout(replyCancelTimerRef.current);
      }

      replyAbortControllerRef.current?.abort();
      replyAbortControllerRef.current = null;
      replyTypingRunRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (!personId) {
      setLoadError("This demo relationship could not be resolved.");
      setLoading(false);
      return;
    }

    const mock = resolveMockDetail(personId, recordsRedditUsername);

    if (!mock) {
      setLoadError("This demo relationship could not be resolved.");
      setLoading(false);
      return;
    }

    const mockRelationship = buildMockRelationship(mock);
    const mockAnalysis = buildMockAnalysis(mock);
    const relationshipId = getCanonicalRelationshipDocumentId(personId);
    const detailViewKey = `${listId}:${relationshipId}`;

    if (!opportunityViewedKeysRef.current.has(detailViewKey)) {
      opportunityViewedKeysRef.current.add(detailViewKey);

      trackAppDemoRelationshipDetail("Demo Relationship Detail Viewed", {
        relationship_id: relationshipId,
        source: "custom_relationship_list",
        intent: mockRelationship.intent,
        match_score: mockRelationship.matchScore,
      });
    }

    setLoading(true);
    setLoadError(null);
    setRelationshipDocumentId(relationshipId);
    setRelationshipSaved(true);
    setOpportunityResultId(mock.id);
    setResolvedTrackedSearchId(selectedTrackedSearchId || mock.searchId);
    setOpportunityAnalysis(mockAnalysis);
    setAnalysisLoading(false);
    setAnalysisError(null);
    setRelationship({
      ...mockRelationship,
      id: relationshipId,
    });
    setTimeline(buildMockTimeline(mock, mockRelationship));
    setTasks(buildMockTasks(mock));
    setNotes(buildMockNotes(mock));
    setMeetings(buildMockMeetings(mock));
    setFiles(buildMockFiles(mock));
    const currentList =
      listId && !/^all-relationships$/i.test(listId)
        ? {
            id: listId,
            name: decodeRouteValue(listId)
              .replace(/^demo[-_:]*/i, "")
              .replace(/[-_]+/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .replace(/\b\w/g, (character) => character.toUpperCase()) ||
              "Relationship list",
          }
        : null;

    const nextLists = currentList
      ? [
          currentList,
          ...MOCK_RELATIONSHIP_LISTS.filter(
            (list) => list.id !== currentList.id,
          ),
        ]
      : MOCK_RELATIONSHIP_LISTS;

    setAllLists(nextLists);
    setSelectedListIds(
      currentList
        ? Array.from(
            new Set([currentList.id, ...mockRelationship.listIds]),
          )
        : mockRelationship.listIds,
    );
    setSuggestionDismissed(false);
    setReplyDraft("");
    setReplyDraftId("");
    setReplyPosted(false);
    setReplyPosting(false);
    setReplyPostError(null);
    setPostedCommentId("");
    replyRequestKeyRef.current = "";
    setLoading(false);
  }, [listId, personId, recordsRedditUsername, selectedTrackedSearchId]);

  useEffect(() => {
    if (loading || activeTab === lastTrackedTabRef.current) return;

    lastTrackedTabRef.current = activeTab;

    trackAppDemoRelationshipDetail("Demo Relationship Tab Viewed", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      tab: activeTab,
      source: "custom_relationship_list",
    });
  }, [
    activeTab,
    loading,
    personId,
    relationship.id,
    relationshipDocumentId,
  ]);

  const selectedLists = useMemo(
    () => allLists.filter((list) => selectedListIds.includes(list.id)),
    [allLists, selectedListIds],
  );

  const openTasks = useMemo(
    () => tasks.filter((task) => !task.completed),
    [tasks],
  );

  const latestConversationItem = useMemo(
    () => timeline.find((item) => item.kind === "message"),
    [timeline],
  );

  const latestOutgoingConversationItem = useMemo(
    () =>
      timeline.find(
        (item) =>
          item.kind === "message" &&
          item.direction === "outgoing",
      ),
    [timeline],
  );

  const shouldReplyToPublicPost = useMemo(() => {
    const context = [
      relationship.intent,
      relationship.whyTheyMatch,
      relationship.latestEvidenceTitle,
      relationship.lastMessage,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return Boolean(
      relationship.latestEvidenceUrl &&
        (
          relationship.intent === "High intent" ||
          /explicit request|looking for|asking for|asks for|recommend|seeking/.test(
            context,
          )
        ),
    );
  }, [relationship]);

  const suggestedTaskTitle = useMemo(() => {
    if (shouldReplyToPublicPost) {
      return "Send tailored follow-up with a 3-point audit";
    }

    const savedNextStep = relationship.nextStep.trim();

    if (savedNextStep && !isGenericReviewAction(savedNextStep)) {
      return savedNextStep;
    }

    return relationship.latestEvidenceUrl
      ? "Review this opportunity"
      : "Review relationship";
  }, [
    relationship.latestEvidenceUrl,
    relationship.nextStep,
    shouldReplyToPublicPost,
  ]);

  const suggestedTaskAlreadyExists = useMemo(() => {
    const normalizedNextStep = suggestedTaskTitle.trim().toLowerCase();

    if (!normalizedNextStep) return false;

    return tasks.some(
      (task) => task.title.trim().toLowerCase() === normalizedNextStep,
    );
  }, [suggestedTaskTitle, tasks]);

  const suggestionReason = useMemo(() => {
    const personName = `u/${relationship.redditUsername}`;
    const latestContext = latestConversationItem?.body.trim();

    if (latestContext) {
      const shortenedContext =
        latestContext.length > 180
          ? `${latestContext.slice(0, 177).trimEnd()}...`
          : latestContext;

      return `${personName}'s latest conversation indicates that this relationship still needs attention. ${shortenedContext}`;
    }

    if (shouldReplyToPublicPost) {
      return `${personName} is actively asking for help in a public Reddit conversation that strongly matches this tracked search. A helpful reply is the clearest next action.`;
    }

    return `${personName} is currently in the ${relationship.stage} stage and no completed follow-up has been recorded. The suggested next step is “${suggestedTaskTitle}”.`;
  }, [
    latestConversationItem,
    relationship.redditUsername,
    relationship.stage,
    shouldReplyToPublicPost,
    suggestedTaskTitle,
  ]);

  const suggestedDateMs =
    relationship.updatedAtMs ||
    relationship.createdAtMs ||
    Date.now();
  const suggestedDueDateMs = Date.now() + 3 * 86_400_000;

  const opportunityNeed = useMemo(
    () =>
      relationship.likelyNeed ||
      inferLikelyNeed(
        relationship.latestEvidenceTitle,
        relationship.lastMessage,
        relationship.whyTheyMatch,
      ),
    [relationship],
  );

  const effectiveIntent = useMemo(() => {
    const analyzedIntent = normalizeOpportunityIntent(
      opportunityAnalysis?.intent,
    );

    if (
      analyzedIntent !== "Unknown" &&
      analyzedIntent !== "Relevant"
    ) {
      return analyzedIntent;
    }

    if (
      relationship.intent !== "Unknown" &&
      relationship.intent !== "Relevant"
    ) {
      return relationship.intent;
    }

    return normalizeOpportunityIntent(
      [
        relationship.whyTheyMatch,
        relationship.latestEvidenceTitle,
        relationship.lastMessage,
      ]
        .filter(Boolean)
        .join(" "),
    );
  }, [opportunityAnalysis?.intent, relationship]);

  const opportunityValue = useMemo(() => {
    const storedValue = readString(relationship.possibleValue);

    if (
      storedValue &&
      !/potential customer or useful research contact|worth reviewing before outreach|useful research contact/i.test(
        storedValue,
      )
    ) {
      return storedValue;
    }

    return inferOpportunityValue(
      effectiveIntent,
      opportunityNeed,
    );
  }, [effectiveIntent, opportunityNeed, relationship.possibleValue]);

  const opportunityValueText = useMemo(() => {
    const analyzedValue = readString(
      opportunityAnalysis?.possibleValue,
    );

    if (
      analyzedValue &&
      !/potential customer or useful research contact|worth reviewing before outreach|useful research contact/i.test(
        analyzedValue,
      )
    ) {
      return analyzedValue;
    }

    return opportunityValue;
  }, [opportunityAnalysis?.possibleValue, opportunityValue]);

  const summary = useMemo(() => {
    const need = opportunityNeed.trim();
    const reason = getActionableMatchReason(
      opportunityAnalysis?.whyTheyMatch ||
        relationship.whyTheyMatch,
    );
    const normalizedReason = capitalizeSentence(reason);
    const lead =
      effectiveIntent === "High intent"
        ? need
          ? `Actively looking for ${need.toLowerCase()}.`
          : "Actively looking for a solution in this category."
        : need
          ? `This conversation points to a need for ${need.toLowerCase()}.`
          : "This Reddit conversation appears relevant to the tracked search.";

    if (
      normalizedReason &&
      !lead.toLowerCase().includes(normalizedReason.toLowerCase())
    ) {
      return `${lead} ${normalizedReason}`;
    }

    const analyzedSummary = readString(
      opportunityAnalysis?.opportunitySummary,
    );

    if (
      analyzedSummary &&
      !/\bis (?:a )?(?:potential|possible) opportunity\b/i.test(
        analyzedSummary,
      )
    ) {
      return analyzedSummary;
    }

    return lead;
  }, [
    effectiveIntent,
    opportunityAnalysis?.opportunitySummary,
    opportunityAnalysis?.whyTheyMatch,
    opportunityNeed,
    relationship.whyTheyMatch,
  ]);

  const identitySummary = useMemo(() => {
    const analyzedIdentity = readString(
      opportunityAnalysis?.whoTheyAre,
    );
    const storedIdentity = readString(relationship.whoTheyAre);
    const candidate = analyzedIdentity || storedIdentity;
    const generic =
      !candidate ||
      /^(?:reddit user|reddit user active in r\/|not identified yet)/i.test(
        candidate,
      );

    return {
      meaningful: generic ? "" : candidate,
      subreddit:
        relationship.tags
          .find((tag) => /^r\//i.test(tag))
          ?.replace(/^r\//i, "") || "",
    };
  }, [
    opportunityAnalysis?.whoTheyAre,
    relationship.tags,
    relationship.whoTheyAre,
  ]);

  const suggestedApproachText = useMemo(() => {
    const analyzedApproach = readString(
      opportunityAnalysis?.suggestedApproach,
    );

    if (
      analyzedApproach &&
      !isGenericReviewAction(analyzedApproach)
    ) {
      return analyzedApproach;
    }

    if (shouldReplyToPublicPost) {
      return "Reply to their Reddit post with a helpful, non-salesy answer that addresses the question first. Mention your product only if it genuinely fits the conversation.";
    }

    const savedNextStep = relationship.nextStep.trim();

    if (savedNextStep && !isGenericReviewAction(savedNextStep)) {
      return savedNextStep;
    }

    return "Review the public evidence before deciding whether to engage.";
  }, [
    opportunityAnalysis?.suggestedApproach,
    relationship.nextStep,
    shouldReplyToPublicPost,
  ]);

  const previousInteractionLabel = latestConversationItem
    ? `Reddit conversation · ${formatRelativeTime(
        latestConversationItem.timestampMs,
      )}`
    : "No previous interaction";

  const lastContactedLabel = latestOutgoingConversationItem
    ? formatRelativeTime(latestOutgoingConversationItem.timestampMs)
    : "—";

  const replySourceTitle = useMemo(
    () =>
      (
        relationship.latestEvidenceTitle ||
        relationship.lastMessage ||
        relationship.whyTheyMatch
      )
        .trim()
        .slice(0, 500),
    [
      relationship.lastMessage,
      relationship.latestEvidenceTitle,
      relationship.whyTheyMatch,
    ],
  );

  const replySourceBody = useMemo(() => {
    const body = relationship.lastMessage.trim();

    if (!body || body === replySourceTitle.trim()) {
      return "";
    }

    return body.slice(0, 12_000);
  }, [relationship.lastMessage, replySourceTitle]);

  const replySubreddit = useMemo(
    () =>
      relationship.tags
        .find((tag) => /^r\//i.test(tag))
        ?.replace(/^r\//i, "") || "",
    [relationship.tags],
  );

  useEffect(() => {
    if (
      loading ||
      !userId ||
      !resolvedTrackedSearchId ||
      !opportunityResultId ||
      !relationship.redditUsername ||
      !replySourceTitle
    ) {
      return;
    }

    const requestKey = [
      userId,
      resolvedTrackedSearchId,
      opportunityResultId,
      relationship.redditUsername,
      replySourceTitle,
      effectiveIntent,
      suggestedApproachText,
    ].join(":");

    if (replyRequestKeyRef.current === requestKey) {
      return;
    }

    replyRequestKeyRef.current = requestKey;
    setReplyPosted(false);
    setReplyPosting(false);
    setReplyPostError(null);
    setPostedCommentId("");
    void generateOpportunityReply(true);
  }, [
    loading,
    effectiveIntent,
    opportunityResultId,
    relationship.redditUsername,
    replySourceTitle,
    resolvedTrackedSearchId,
    suggestedApproachText,
    userId,
  ]);

  const tabs: Array<{ id: MainTab; label: string; icon: React.ReactNode }> = [
    {
      id: "overview",
      label: "Overview",
      icon: <Activity className="h-[14px] w-[14px]" />,
    },
    {
      id: "activity",
      label: "Activity",
      icon: <Zap className="h-[14px] w-[14px]" />,
    },
    {
      id: "messages",
      label: "Messages",
      icon: <MessageCircle className="h-[14px] w-[14px]" />,
    },
    {
      id: "tasks",
      label: "Tasks",
      icon: <CheckSquare className="h-[14px] w-[14px]" />,
    },
    {
      id: "notes",
      label: "Notes",
      icon: <FileText className="h-[14px] w-[14px]" />,
    },
    {
      id: "files",
      label: "Files",
      icon: <FileText className="h-[14px] w-[14px]" />,
    },
  ];

  function cancelTaskExplanationClose() {
    if (taskExplanationCloseTimerRef.current !== null) {
      window.clearTimeout(taskExplanationCloseTimerRef.current);
      taskExplanationCloseTimerRef.current = null;
    }
  }

  function updateTaskExplanationPosition() {
    const row = suggestedTaskRowRef.current;
    if (!row) return;

    const rectangle = row.getBoundingClientRect();
    const cardWidth = 390;
    const viewportPadding = 10;
    const preferredLeft = rectangle.left - cardWidth - 10;
    const fallbackLeft = rectangle.right + 10;

    setTaskExplanationPosition({
      top: Math.max(viewportPadding, rectangle.top - 16),
      left:
        preferredLeft >= viewportPadding
          ? preferredLeft
          : Math.min(
              fallbackLeft,
              window.innerWidth - cardWidth - viewportPadding,
            ),
    });
  }

  function openTaskExplanation() {
    cancelTaskExplanationClose();
    updateTaskExplanationPosition();
    setShowTaskExplanation(true);
  }

  function scheduleTaskExplanationClose() {
    cancelTaskExplanationClose();

    taskExplanationCloseTimerRef.current = window.setTimeout(() => {
      setShowTaskExplanation(false);
      taskExplanationCloseTimerRef.current = null;
    }, 160);
  }

  useEffect(() => {
    if (!showTaskExplanation) return;

    const reposition = () => updateTaskExplanationPosition();

    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);

    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [showTaskExplanation]);

  function showAnalysisNotice(message: string) {
    if (analysisNoticeTimerRef.current !== null) {
      window.clearTimeout(analysisNoticeTimerRef.current);
    }

    setAnalysisNotice(message);

    analysisNoticeTimerRef.current = window.setTimeout(() => {
      setAnalysisNotice(null);
      analysisNoticeTimerRef.current = null;
    }, 4200);
  }

  async function refreshOpportunityAnalysis() {
    const mock = resolveMockDetail(personId, recordsRedditUsername);

    if (!mock) {
      showAnalysisNotice("This demo opportunity could not be resolved.");
      return;
    }

    setAnalysisLoading(true);
    setAnalysisError(null);

    await new Promise((resolve) => window.setTimeout(resolve, 320));

    const nextAnalysis = buildMockAnalysis(mock);
    setOpportunityAnalysis(nextAnalysis);
    setRelationship((current) =>
      applyOpportunityAnalysis(current, nextAnalysis),
    );
    setAnalysisLoading(false);

    trackAppDemoRelationshipDetail("Demo Analysis Refreshed", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      search_id: resolvedTrackedSearchId || mock.searchId,
      source: "custom_relationship_list",
    });

    showAnalysisNotice("Demo opportunity analysis refreshed.");
  }

  function stopReplyTyping() {
    replyTypingRunRef.current += 1;

    if (replyTypingTimerRef.current !== null) {
      window.clearTimeout(replyTypingTimerRef.current);
      replyTypingTimerRef.current = null;
    }

    setReplyTyping(false);
  }

  function typeReplyIntoComposer(value: string) {
    const reply = value.trim();

    stopReplyTyping();

    if (!reply) {
      setReplyDraft("");
      return;
    }

    const runId = replyTypingRunRef.current;
    const tokens = reply.match(/\S+\s*/g) || [reply];
    const tokensPerTick =
      tokens.length > 170 ? 3 : tokens.length > 90 ? 2 : 1;
    let tokenIndex = 0;
    let visibleReply = "";

    setReplyDraft("");
    setReplyTyping(true);

    window.requestAnimationFrame(() => {
      replyInputRef.current?.focus({ preventScroll: true });
    });

    const typeNextTokens = () => {
      if (replyTypingRunRef.current !== runId) return;

      for (let index = 0; index < tokensPerTick; index += 1) {
        const token = tokens[tokenIndex];
        if (!token) break;

        visibleReply += token;
        tokenIndex += 1;
      }

      setReplyDraft(visibleReply);

      window.requestAnimationFrame(() => {
        const input = replyInputRef.current;
        if (!input) return;

        const end = input.value.length;
        input.setSelectionRange(end, end);
      });

      if (tokenIndex >= tokens.length) {
        replyTypingTimerRef.current = null;
        setReplyTyping(false);
        return;
      }

      replyTypingTimerRef.current = window.setTimeout(
        typeNextTokens,
        24,
      );
    };

    replyTypingTimerRef.current = window.setTimeout(
      typeNextTokens,
      140,
    );
  }

  function cancelReplyGeneration() {
    if (!replyLoading) return;

    stopReplyTyping();
    setReplyCanCancel(false);
    setReplyLoading(false);
    setReplyError("Demo reply generation was cancelled.");
  }

  async function generateOpportunityReply(forceRefresh: boolean) {
    const mock = resolveMockDetail(personId, recordsRedditUsername);

    if (!mock || !relationship.redditUsername || !replySourceTitle) {
      setReplyError("The demo Reddit post context could not be resolved.");
      return;
    }

    stopReplyTyping();
    setReplyLoading(true);
    setReplyCanCancel(false);
    setReplyError(null);
    setReplyPostError(null);
    setReplyCopied(false);

    await new Promise((resolve) =>
      window.setTimeout(resolve, forceRefresh ? 420 : 260),
    );

    const reply = getMockReply(mock);
    setReplyDraftId(`demo-draft-${mock.id}-${Date.now()}`);
    setReplyLoading(false);
    typeReplyIntoComposer(reply);
  }

  async function copyReplyDraft() {
    const reply = replyDraft.trim();
    if (!reply) return;

    try {
      await navigator.clipboard.writeText(reply);
      setReplyCopied(true);

      trackAppDemoRelationshipDetail("Demo Reply Copied", {
        relationship_id:
          relationshipDocumentId ||
          relationship.id ||
          getCanonicalRelationshipDocumentId(personId),
        source: "custom_relationship_list",
      });

      if (replyCopiedTimerRef.current !== null) {
        window.clearTimeout(replyCopiedTimerRef.current);
      }

      replyCopiedTimerRef.current = window.setTimeout(() => {
        setReplyCopied(false);
        replyCopiedTimerRef.current = null;
      }, 1800);
    } catch {
      setReplyError(
        "The reply could not be copied. Select the text and copy it manually.",
      );
    }
  }

  async function postReplyDraft() {
    const message = replyDraft.trim();

    if (!message || !relationship.redditUsername) {
      setReplyPostError("Add a demo reply before sending it.");
      return;
    }

    setReplyPosting(true);
    setReplyPostError(null);
    setReplyError(null);
    setReplyCopied(false);

    await new Promise((resolve) => window.setTimeout(resolve, 360));

    const postedAt = Date.now();
    const demoCommentId = `demo-${postedAt.toString(36)}`;

    setReplyPosted(true);
    setPostedCommentId(demoCommentId);
    setRelationshipSaved(true);
    setRelationship((current) => ({
      ...current,
      stage: "Contacted",
      nextStep: "Wait for a response",
      lastInteractionAtMs: postedAt,
      updatedAtMs: postedAt,
    }));
    setTimeline((current) => [
      {
        id: `demo-reddit-comment-${postedAt}`,
        kind: "message",
        direction: "outgoing",
        actor: "You",
        action: "added a demo Reddit comment",
        body: message,
        timestampMs: postedAt,
      },
      ...current,
    ]);

    setReplyPosting(false);

    trackAppDemoRelationshipDetail("Demo Comment Sent", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      opportunity_id: opportunityResultId || undefined,
      source: "custom_relationship_list",
    });

    showAnalysisNotice("Demo comment added locally. Nothing was posted to Reddit.");
  }

  function openOpportunityOnReddit() {
    const redditUrl = getAbsoluteRedditUrl(
      relationship.latestEvidenceUrl,
    );

    if (!redditUrl) return;

    trackAppDemoRelationshipDetail("Demo Evidence Opened", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      evidence_type: "reddit_post",
      source: "custom_relationship_list",
    });

    window.open(
      redditUrl,
      "_blank",
      "noopener,noreferrer",
    );
  }

  async function saveRelationshipField(
    field: keyof Pick<
      RelationshipRecord,
      "displayName" | "whoTheyAre" | "nextStep" | "email" | "phone" | "company" | "location"
    >,
    value: string,
  ) {
    setRelationshipSaved(true);
    setRelationship((current) => ({
      ...current,
      [field]: value,
      updatedAtMs: Date.now(),
    }));
  }

  async function saveStage(stage: Stage) {
    const previousStage = relationship.stage;

    setRelationshipSaved(true);
    setRelationship((current) => ({
      ...current,
      stage,
      updatedAtMs: Date.now(),
    }));

    if (previousStage !== stage) {
      trackAppDemoRelationshipDetail("Demo Relationship Stage Changed", {
        relationship_id:
          relationshipDocumentId ||
          relationship.id ||
          getCanonicalRelationshipDocumentId(personId),
        from_stage: previousStage,
        to_stage: stage,
        method: "detail",
        source: "custom_relationship_list",
      });
    }
  }

  async function toggleList(list: RelationshipList) {
    const wasSelected = selectedListIds.includes(list.id);
    const nextListIds = wasSelected
      ? selectedListIds.filter((listId) => listId !== list.id)
      : [...selectedListIds, list.id];

    setRelationshipSaved(true);
    setSelectedListIds(nextListIds);
    setRelationship((current) => ({
      ...current,
      listIds: nextListIds,
      updatedAtMs: Date.now(),
    }));

    trackAppDemoRelationshipDetail("Demo Relationship List Updated", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      action: wasSelected ? "removed" : "added",
      source: "custom_relationship_list",
    });
  }

  async function acceptSuggestedTask() {
    const title = suggestedTaskTitle.trim();

    if (!title || suggestedTaskAlreadyExists) {
      setShowTaskExplanation(false);
      setSuggestionDismissed(true);
      return;
    }

    setRelationshipSaved(true);
    setTasks((current) => [
      {
        id: `demo-task-${Date.now()}`,
        title,
        completed: false,
        createdAtMs: Date.now(),
      },
      ...current,
    ]);

    trackAppDemoRelationshipDetail("Demo Task Created", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      method: "suggested",
      source: "custom_relationship_list",
    });

    setShowTaskExplanation(false);
    setSuggestionDismissed(true);
  }

  async function createTask() {
    const title = taskDraft.trim();
    if (!title) return;

    setRelationshipSaved(true);
    setTasks((current) => [
      {
        id: `demo-task-${Date.now()}`,
        title,
        completed: false,
        createdAtMs: Date.now(),
      },
      ...current,
    ]);

    trackAppDemoRelationshipDetail("Demo Task Created", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      method: "manual",
      source: "custom_relationship_list",
    });

    setTaskDraft("");
  }

  async function toggleTask(task: RelationshipTask) {
    const completed = !task.completed;

    setTasks((current) =>
      current.map((item) =>
        item.id === task.id ? { ...item, completed } : item,
      ),
    );

    trackAppDemoRelationshipDetail("Demo Task Updated", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      action: completed ? "completed" : "reopened",
      source: "custom_relationship_list",
    });
  }

  async function createNote() {
    const body = noteDraft.trim();
    if (!body) return;

    setRelationshipSaved(true);
    setNotes((current) => [
      {
        id: `demo-note-${Date.now()}`,
        body,
        createdAtMs: Date.now(),
      },
      ...current,
    ]);

    trackAppDemoRelationshipDetail("Demo Note Created", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      source: "custom_relationship_list",
    });

    setNoteDraft("");
  }

  async function deleteNote(noteId: string) {
    setNotes((current) => current.filter((note) => note.id !== noteId));

    trackAppDemoRelationshipDetail("Demo Note Deleted", {
      relationship_id:
        relationshipDocumentId ||
        relationship.id ||
        getCanonicalRelationshipDocumentId(personId),
      source: "custom_relationship_list",
    });
  }

  if (loading) {
    return (
      <main
        className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030]"
        style={{
          fontFamily:
            "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        <section className="flex min-w-0 flex-1 flex-col border-r border-[#e8e8e8] bg-[#FAFAFA]">
          <header className="flex h-[44px] shrink-0 items-center justify-between px-[14px]">
            <div className="flex items-center gap-2">
              <div className="h-4 w-4 animate-pulse rounded-[5px] bg-[#e9e9e9]" />
              <div className="h-3 w-[128px] animate-pulse rounded-full bg-[#e9e9e9]" />
              <div className="h-5 w-5 animate-pulse rounded-[6px] bg-[#ededed]" />
            </div>

            <div className="flex items-center gap-2">
              <div className="h-6 w-6 animate-pulse rounded-[6px] bg-[#ededed]" />
              <div className="h-6 w-[68px] animate-pulse rounded-[6px] bg-[#ededed]" />
            </div>
          </header>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="mx-auto w-full max-w-[732px] px-[18px] pb-[130px] pt-[36px]">
              <div className="mb-[18px] flex items-start gap-4 px-[6px]">
                <div className="h-12 w-12 shrink-0 animate-pulse rounded-[10px] bg-[#e8e8e8]" />

                <div className="min-w-0 flex-1 pt-[4px]">
                  <div className="h-7 w-[240px] animate-pulse rounded-[7px] bg-[#e8e8e8]" />
                </div>
              </div>

              <div className="flex flex-col gap-[18px] px-[6px]">
                <section className="overflow-hidden rounded-[8px] border border-[#e4e4e4] bg-[#f7f7f7]">
                  <div className="flex h-[39px] items-center px-[13px]">
                    <div className="h-3 w-[94px] animate-pulse rounded-full bg-[#e4e4e4]" />
                  </div>
                  <div className="flex h-[40px] items-center gap-2 px-[13px]">
                    <div className="h-4 w-4 animate-pulse rounded-[4px] bg-[#e1e1e1]" />
                    <div className="h-3 w-[280px] animate-pulse rounded-full bg-[#e1e1e1]" />
                  </div>
                </section>

                {Array.from({ length: 5 }).map((_, sectionIndex) => (
                  <section key={sectionIndex}>
                    <div className="mb-3 h-3 w-[145px] animate-pulse rounded-full bg-[#e7e7e7]" />
                    <div className="space-y-2.5">
                      <div className="h-4 w-full animate-pulse rounded-full bg-[#e9e9e9]" />
                      <div className="h-4 w-[94%] animate-pulse rounded-full bg-[#e9e9e9]" />
                      <div className="h-4 w-[72%] animate-pulse rounded-full bg-[#e9e9e9]" />
                    </div>
                  </section>
                ))}
              </div>
            </div>

            <div className="absolute bottom-0 left-1/2 w-full max-w-[732px] -translate-x-1/2 bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-[12px] pb-[8px] pt-6">
              <div className="rounded-[9px] border border-[#e2e2e2] bg-white p-[7px]">
                <div className="mb-2 flex items-center gap-2">
                  <div className="h-3 w-3 animate-pulse rounded-full bg-[#e6e6e6]" />
                  <div className="h-2.5 w-[100px] animate-pulse rounded-full bg-[#e6e6e6]" />
                </div>
                <div className="h-10 animate-pulse rounded-[6px] bg-[#f0f0f0]" />
              </div>
            </div>
          </div>
        </section>

        <aside className="flex w-[360px] shrink-0 flex-col bg-[#FAFAFA]">
          <div className="flex h-[44px] items-center justify-between px-[14px]">
            <div className="h-3 w-[112px] animate-pulse rounded-full bg-[#e7e7e7]" />
            <div className="h-5 w-5 animate-pulse rounded-[6px] bg-[#ededed]" />
          </div>

          <div className="border-t border-[#eeeeee] py-[10px]">
            {Array.from({ length: 8 }).map((_, index) => (
              <div
                key={index}
                className="grid min-h-[34px] grid-cols-[112px_minmax(0,1fr)] items-center gap-[10px] px-[14px]"
              >
                <div className="flex items-center gap-2">
                  <div className="h-3.5 w-3.5 animate-pulse rounded-[4px] bg-[#e5e5e5]" />
                  <div className="h-2.5 w-[62px] animate-pulse rounded-full bg-[#e8e8e8]" />
                </div>
                <div className="h-3 w-[110px] animate-pulse rounded-full bg-[#e8e8e8]" />
              </div>
            ))}
          </div>

          {Array.from({ length: 4 }).map((_, index) => (
            <section
              key={index}
              className="border-t border-[#eeeeee] px-[14px] py-[14px]"
            >
              <div className="h-3 w-[88px] animate-pulse rounded-full bg-[#e7e7e7]" />
              <div className="mt-3 h-3 w-[130px] animate-pulse rounded-full bg-[#ececec]" />
            </section>
          ))}
        </aside>
      </main>
    );
  }

  if (loadError) {
    return (
      <div className="flex h-full min-h-[620px] items-center justify-center bg-[#FAFAFA] p-6">
        <div className="max-w-[420px] text-center">
          <CircleUserRound className="mx-auto h-7 w-7 text-[#a0a0a0]" />
          <h1 className="mt-3 text-[16px] font-medium text-[#303030]">
            Relationship unavailable
          </h1>
          <p className="mt-1 text-[13px] leading-5 text-[#777777]">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() =>
                router.push(backToListPath)}
            className="mt-4 h-[30px] rounded-[7px] border border-[#dedede] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5]"
          >
            Back to relationships
          </button>
        </div>
      </div>
    );
  }

  const renderMainContent = () => {
    if (activeTab === "overview") {
      const summaryIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.opportunitySummary &&
        !relationship.whyTheyMatch;
      const identityIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.whoTheyAre &&
        (!relationship.whoTheyAre ||
          /^(reddit user|reddit user active in r\/)/i.test(
            relationship.whoTheyAre,
          ));
      const needIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.likelyNeed &&
        !relationship.likelyNeed;
      const valueIsLoading =
        analysisLoading &&
        !opportunityAnalysis?.possibleValue &&
        !relationship.possibleValue;
      const approachIsLoading =
        analysisLoading &&
        !shouldReplyToPublicPost &&
        !opportunityAnalysis?.suggestedApproach &&
        (!relationship.nextStep ||
          isGenericReviewAction(relationship.nextStep));

      return (
        <div className="flex flex-col gap-[18px] px-[6px]">
          {suggestedTaskTitle &&
          !approachIsLoading &&
          !suggestionDismissed &&
          !suggestedTaskAlreadyExists &&
          !/no action|maintain relationship/i.test(suggestedTaskTitle) ? (
            <section className="group/suggested relative overflow-visible rounded-[8px] border-[0.5px] border-[#dedede] bg-[#f7f7f7]">
              <div className="flex h-[39px] items-center justify-between px-[13px]">
                <span className="text-[12px] font-[425] text-[#777777]">
                  Suggested tasks
                </span>

                <div className="invisible flex items-center gap-1 group-hover/suggested:visible">
                  <button
                    type="button"
                    onClick={() => {
                      setShowTaskExplanation(false);
                      setSuggestionDismissed(true);
                    }}
                    className="h-6 rounded-[6px] px-2 text-[11px] text-[#777777] hover:bg-black/[0.04]"
                  >
                    Dismiss all
                  </button>

                  <button
                    type="button"
                    onClick={() => void acceptSuggestedTask()}
                    className="h-6 rounded-[6px] px-2 text-[11px] text-[#777777] hover:bg-black/[0.04]"
                  >
                    Accept all
                  </button>
                </div>
              </div>

              <div
                ref={suggestedTaskRowRef}
                className="group/task relative"
                onMouseEnter={openTaskExplanation}
                onMouseLeave={scheduleTaskExplanationClose}
              >
                <div className="flex h-[40px] w-full items-center rounded-b-[8px] px-[7px] hover:bg-black/[0.025]">
                  <button
                    type="button"
                    onFocus={openTaskExplanation}
                    onBlur={scheduleTaskExplanationClose}
                    onClick={() => setActiveTab("tasks")}
                    className="flex h-full min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center text-[#8a8a8a]">
                      <CheckSquare
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.55}
                      />
                    </span>

                    <span className="min-w-0 flex-1 truncate text-[13px] font-[425] text-[#363636]">
                      {suggestedTaskTitle}
                    </span>
                  </button>

                  <div className="invisible flex shrink-0 items-center gap-1 group-hover/task:visible">
                    <button
                      type="button"
                      aria-label="Dismiss suggested task"
                      onClick={() => {
                        setShowTaskExplanation(false);
                        setSuggestionDismissed(true);
                      }}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8a8a8a] hover:bg-black/[0.045]"
                    >
                      <X className="h-3.5 w-3.5" strokeWidth={1.7} />
                    </button>

                    <button
                      type="button"
                      aria-label="Accept suggested task"
                      onClick={() => void acceptSuggestedTask()}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#8a8a8a] hover:bg-black/[0.045]"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.7} />
                    </button>
                  </div>
                </div>

                {showTaskExplanation &&
                typeof document !== "undefined"
                  ? createPortal(
                      <div
                        role="dialog"
                        aria-label="Suggested task details"
                        onMouseEnter={cancelTaskExplanationClose}
                        onMouseLeave={scheduleTaskExplanationClose}
                        className="fixed z-[9999] w-[390px] overflow-hidden rounded-[11px] border border-black/[0.09] bg-white shadow-[0_16px_46px_rgba(0,0,0,0.18)]"
                        style={{
                          top: taskExplanationPosition.top,
                          left: taskExplanationPosition.left,
                        }}
                      >
                    <div className="px-[18px] pb-[16px] pt-[16px]">
                      <div className="text-[13px] font-medium text-[#4a4a4a]">
                        Why this was suggested
                      </div>

                      <p className="mt-[9px] text-[13px] leading-[20px] text-[#4f4f4f]">
                        {suggestionReason}
                      </p>
                    </div>

                    <div className="border-t border-[#ececec] px-[18px] py-[12px]">
                      <div className="flex min-h-[36px] items-center gap-[10px]">
                        <span className="flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-[5px] border border-[#cfcfcf] text-transparent">
                          <Check className="h-2.5 w-2.5" />
                        </span>

                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[#404040]">
                          {suggestedTaskTitle}
                        </span>
                      </div>
                    </div>

                    <div className="border-t border-[#ececec] px-[18px] py-[11px]">
                      <SuggestionInfoRow
                        icon={<UserRound className="h-3.5 w-3.5" />}
                        label="Assignee"
                      >
                        <span className="inline-flex min-w-0 items-center gap-[8px]">
                          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#8d8d8d] text-[8px] font-medium text-white">
                            E
                          </span>
                          <span className="truncate">Elisabeth Bangoura</span>
                        </span>
                      </SuggestionInfoRow>

                      <SuggestionInfoRow
                        icon={<CircleUserRound className="h-3.5 w-3.5" />}
                        label="Related records"
                      >
                        <span className="inline-flex min-w-0 items-center gap-[8px]">
                          <PersonAvatar
                            relationship={relationship}
                            size={16}
                          />
                          <span className="truncate">
                            {relationship.displayName}
                          </span>
                        </span>
                      </SuggestionInfoRow>

                      <SuggestionInfoRow
                        icon={<CalendarDays className="h-3.5 w-3.5" />}
                        label="Due date"
                      >
                        {formatDateOnly(suggestedDueDateMs)}
                      </SuggestionInfoRow>

                      <SuggestionInfoRow
                        icon={<MessageCircle className="h-3.5 w-3.5" />}
                        label="Source"
                      >
                        {latestConversationItem
                          ? "Latest Reddit conversation"
                          : relationship.source}
                      </SuggestionInfoRow>

                      <SuggestionInfoRow
                        icon={<Sparkles className="h-3.5 w-3.5" />}
                        label="Date suggested"
                      >
                        {formatDateOnly(suggestedDateMs)}
                      </SuggestionInfoRow>
                    </div>
                      </div>,
                      document.body,
                    )
                  : null}
              </div>
            </section>
          ) : null}

          <section>
            <SectionHeader
              title="Opportunity summary"
              action={
                opportunityResultId ? (
                  <button
                    type="button"
                    onClick={() =>
                      void refreshOpportunityAnalysis()
                    }
                    disabled={analysisLoading}
                    className="inline-flex h-6 items-center gap-1 rounded-[6px] px-1.5 text-[11px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030] disabled:opacity-50"
                  >
                    {analysisLoading ? (
                      <LoaderCircle className="h-3 w-3 animate-spin" />
                    ) : (
                      <Sparkles className="h-3 w-3" />
                    )}
                    {analysisLoading
                      ? "Analyzing"
                      : "Refresh analysis"}
                  </button>
                ) : null
              }
            />
            {analysisError &&
            !opportunityAnalysis &&
            !relationship.whyTheyMatch &&
            !relationship.likelyNeed &&
            !relationship.possibleValue ? (
              <div className="mb-3 rounded-[7px] border border-[#ead6d6] bg-[#fff8f8] px-3 py-2 text-[12px] leading-5 text-[#a05252]">
                {analysisError}
              </div>
            ) : null}
            {summaryIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {summary}
              </p>
            )}
          </section>

          <section>
            <SectionHeader title="Relationship context" />
            <div className="overflow-hidden rounded-[8px] border border-[#f5f5f5] bg-white">
              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Previous interaction
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {previousInteractionLabel}
                </span>
              </div>

              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-t border-[#f5f5f5] px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Relationship
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {relationshipSaved ? relationship.stage : "Not saved"}
                </span>
              </div>

              <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-3 border-t border-[#f5f5f5] px-[12px]">
                <span className="text-[12px] text-[#858585]">
                  Last contacted
                </span>
                <span className="truncate text-[13px] font-[450] text-[#404040]">
                  {lastContactedLabel}
                </span>
              </div>
            </div>
          </section>

          <section>
            <SectionHeader title="Who this person appears to be" />
            {identityIsLoading ? (
              <AnalysisTextSkeleton lines={2} />
            ) : identitySummary.meaningful ? (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {identitySummary.meaningful}
              </p>
            ) : (
              <div>
                <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                  Not enough profile context yet.
                </p>
                {identitySummary.subreddit ? (
                  <p className="mt-1 text-[12px] leading-[18px] text-[#858585]">
                    Active in r/{identitySummary.subreddit}
                  </p>
                ) : null}
              </div>
            )}
          </section>

          <section>
            <SectionHeader title="What this person may need" />
            {needIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityAnalysis?.likelyNeed ||
                  opportunityNeed ||
                  "Bantico has not captured enough public context yet to explain what this person may need."}
              </p>
            )}
          </section>

          {relationship.latestEvidenceTitle || relationship.lastMessage ? (
            <section>
              <SectionHeader title="Latest evidence" />
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {relationship.latestEvidenceTitle || relationship.lastMessage}
              </p>
              {relationship.latestEvidenceUrl ? (
                <a
                  href={
                    relationship.latestEvidenceUrl.startsWith("/")
                      ? `https://www.reddit.com${relationship.latestEvidenceUrl}`
                      : relationship.latestEvidenceUrl
                  }
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    trackAppDemoRelationshipDetail("Demo Evidence Opened", {
                      relationship_id:
                        relationshipDocumentId ||
                        relationship.id ||
                        getCanonicalRelationshipDocumentId(personId),
                      evidence_type: "reddit_post",
                      source: "custom_relationship_list",
                    });
                  }}
                  className="mt-2 inline-flex items-center gap-1 text-[12px] text-[#4b70a5] hover:underline"
                >
                  Open on Reddit
                  <ExternalLink className="h-3 w-3" />
                </a>
              ) : null}
            </section>
          ) : null}

          <section>
            <SectionHeader title="What this opportunity could become" />
            {valueIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {opportunityValueText}
              </p>
            )}
          </section>

          <section>
            <SectionHeader title="Suggested approach" />
            {approachIsLoading ? (
              <AnalysisTextSkeleton lines={3} />
            ) : (
              <p className="select-text whitespace-normal text-[15px] font-[425] leading-[24px] text-[#303030]">
                {suggestedApproachText}
              </p>
            )}
          </section>

          <section>
            <SectionHeader
              title="Upcoming meetings"
              action={
                <button
                  type="button"
                  className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                >
                  See all
                </button>
              }
            />
            <div className="-mx-[6px] space-y-1">
              {meetings.slice(0, 2).map((meeting) => (
                <div
                  key={meeting.id}
                  className="flex min-h-[52px] items-start gap-3 rounded-[7px] px-[6px] py-[5px] hover:bg-black/[0.02]"
                >
                  <span className="mt-[1px] flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-[#e7e7e7] bg-white text-[#777777]">
                    <CalendarDays className="h-4 w-4" strokeWidth={1.7} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-[500] text-[#404040]">
                      {meeting.title}
                    </div>
                    <div className="mt-0.5 truncate text-[11px] text-[#969696]">
                      {formatLongDate(meeting.startsAtMs)} · {meeting.durationMinutes} min · {meeting.location}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section>
            <SectionHeader
              title="Open tasks"
              action={
                <button
                  type="button"
                  onClick={() => setActiveTab("tasks")}
                  className="h-6 rounded-[6px] px-1 text-[12px] text-[#777777] hover:bg-black/[0.03] hover:text-[#303030]"
                >
                  See all
                </button>
              }
            />
            {openTasks.length ? (
              <div className="-mx-[6px]">
                {openTasks.slice(0, 3).map((task) => (
                  <button
                    key={task.id}
                    type="button"
                    onClick={() => void toggleTask(task)}
                    className="flex h-9 w-full items-center gap-2 rounded-[6px] px-[6px] text-left hover:bg-black/[0.025]"
                  >
                    <span className="h-[14px] w-[14px] rounded-[4px] border border-[#cfcfcf]" />
                    <span className="min-w-0 flex-1 truncate text-[13px] text-[#505050]">
                      {task.title}
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyRow>No open tasks</EmptyRow>
            )}
          </section>

          <section>
            <SectionHeader title="Activity" />
            <Timeline items={timeline} relationship={relationship} compact />
          </section>
        </div>
      );
    }

    if (activeTab === "activity") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Activity" />
          <Timeline items={timeline} relationship={relationship} />
        </div>
      );
    }

    if (activeTab === "messages") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Conversations" />
          <Timeline
            items={timeline.filter((item) => item.kind === "message")}
            relationship={relationship}
          />
        </div>
      );
    }

    if (activeTab === "tasks") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Tasks" />
          <div className="mb-4 flex gap-2">
            <input
              value={taskDraft}
              onChange={(event) => setTaskDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void createTask();
              }}
              placeholder="Create a task..."
              className="h-9 min-w-0 flex-1 rounded-[8px] border border-[#dddddd] bg-white px-3 text-[13px] outline-none focus:border-[#a9bfff] focus:ring-2 focus:ring-[#4a8cff12]"
            />
            <button
              type="button"
              disabled={!taskDraft.trim()}
              onClick={() => void createTask()}
              className="h-9 rounded-[8px] border border-[#dddddd] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5] disabled:opacity-50"
            >
              Add task
            </button>
          </div>

          <div className="divide-y divide-[#eeeeee] rounded-[9px] border border-[#e8e8e8] bg-white">
            {tasks.length ? (
              tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  onClick={() => void toggleTask(task)}
                  className="flex min-h-[46px] w-full items-center gap-3 px-3 text-left hover:bg-[#f8f8f8]"
                >
                  <span
                    className={cn(
                      "flex h-4 w-4 items-center justify-center rounded-[4px] border",
                      task.completed
                        ? "border-[#777777] bg-[#777777] text-white"
                        : "border-[#cfcfcf] bg-white text-transparent",
                    )}
                  >
                    <Check className="h-2.5 w-2.5" />
                  </span>
                  <span
                    className={cn(
                      "min-w-0 flex-1 truncate text-[13px]",
                      task.completed
                        ? "text-[#999999] line-through"
                        : "text-[#404040]",
                    )}
                  >
                    {task.title}
                  </span>
                  <span className="text-[11px] text-[#999999]">
                    {formatRelativeTime(task.createdAtMs)}
                  </span>
                </button>
              ))
            ) : (
              <EmptyRow>No tasks yet</EmptyRow>
            )}
          </div>
        </div>
      );
    }

    if (activeTab === "notes") {
      return (
        <div className="px-[6px]">
          <SectionHeader title="Notes" />
          <div className="mb-4 overflow-hidden rounded-[9px] border border-[#dddddd] bg-white focus-within:border-[#a9bfff] focus-within:ring-2 focus-within:ring-[#4a8cff12]">
            <textarea
              value={noteDraft}
              onChange={(event) => setNoteDraft(event.target.value)}
              rows={4}
              placeholder="Write a note..."
              className="w-full resize-none px-3 py-3 text-[13px] leading-5 outline-none"
            />
            <div className="flex h-10 items-center justify-end border-t border-[#eeeeee] px-2">
              <button
                type="button"
                disabled={!noteDraft.trim()}
                onClick={() => void createNote()}
                className="h-7 rounded-[7px] border border-[#dddddd] bg-white px-3 text-[12px] font-medium text-[#404040] hover:bg-[#f5f5f5] disabled:opacity-50"
              >
                Add note
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {notes.length ? (
              notes.map((note) => (
                <div
                  key={note.id}
                  className="group rounded-[9px] border border-[#e8e8e8] bg-white p-3"
                >
                  <div className="flex items-start gap-3">
                    <p className="min-w-0 flex-1 whitespace-pre-wrap text-[13px] leading-5 text-[#444444]">
                      {note.body}
                    </p>
                    <button
                      type="button"
                      onClick={() => void deleteNote(note.id)}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#999999] opacity-0 hover:bg-black/[0.04] group-hover:opacity-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="mt-2 text-[11px] text-[#999999]">
                    {formatLongDate(note.createdAtMs)}
                  </div>
                </div>
              ))
            ) : (
              <EmptyRow>No notes yet</EmptyRow>
            )}
          </div>
        </div>
      );
    }

    return (
      <div className="px-[6px]">
        <SectionHeader title="Files" />
        <div className="divide-y divide-[#eeeeee] overflow-hidden rounded-[9px] border border-[#e8e8e8] bg-white">
          {files.map((file) => (
            <button
              key={file.id}
              type="button"
              onClick={() => showDemoNotice(`${file.name} opened in the demo.`)}
              className="flex min-h-[54px] w-full items-center gap-3 px-3 text-left hover:bg-[#f8f8f8]"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[7px] border border-[#e8e8e8] bg-[#fafafa] text-[#777777]">
                <FileText className="h-4 w-4" strokeWidth={1.7} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-[500] text-[#404040]">
                  {file.name}
                </div>
                <div className="mt-0.5 text-[11px] text-[#969696]">
                  {file.type} · {file.size} · Added {formatRelativeTime(file.addedAtMs)}
                </div>
              </div>
              <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#aaaaaa]" />
            </button>
          ))}
        </div>
      </div>
    );
  };

  return (
    <main
      className="flex h-full min-h-[680px] w-full min-w-0 overflow-hidden bg-[#FAFAFA] text-[#303030]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <section className="flex min-w-0 flex-1 flex-col border-r border-[#e8e8e8] bg-[#FAFAFA]">
        <header className="flex h-[44px] shrink-0 items-center justify-between bg-[#FAFAFA] px-[10px] xl:px-[14px]">
          <div className="flex min-w-0 flex-1 items-center gap-[6px]">
            <button
              type="button"
              onClick={() =>
                router.push(backToListPath)}
              className="flex h-6 min-w-0 items-center gap-1.5 rounded-[6px] px-[2px] text-[12px] font-medium text-[#505050] hover:bg-black/[0.035]"
            >
              <PersonAvatar relationship={relationship} size={14} />
              <span className="max-w-[170px] truncate">
                {relationship.displayName}
              </span>
            </button>

            <button
              type="button"
              aria-label="Relationship actions"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>

            <nav className="ml-1 hidden min-w-0 flex-1 items-center gap-[5px] overflow-hidden sm:flex">
              {tabs.map((tab) => {
                const active = activeTab === tab.id;
                const label = tab.id === "messages" ? "Conversations" : tab.label;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center gap-1 rounded-[6px] border px-[7px] text-[12px] font-medium transition-colors",
                      active
                        ? "border-[#d9d9d9] bg-[#eeeeee] text-[#303030]"
                        : "border-transparent text-[#777777] hover:bg-black/[0.035] hover:text-[#404040]",
                    )}
                  >
                    {tab.icon}
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-[6px] bg-[#FAFAFA]">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(window.location.href);
              }}
              aria-label="Copy page link"
              className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#666666] hover:bg-black/[0.035]"
            >
              <Link2 className="h-4 w-4" />
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => setShowCreateMenu((current) => !current)}
                className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#d8d8d8] bg-white px-[7px] text-[12px] font-medium text-[#404040] shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:bg-[#f5f5f5]"
              >
                <Plus className="h-3.5 w-3.5" />
                Create
              </button>

              {showCreateMenu ? (
                <div className="absolute right-0 top-[30px] z-50 w-[180px] rounded-[9px] border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("tasks");
                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <CheckSquare className="h-3.5 w-3.5" />
                    Create task
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab("notes");
                      setShowCreateMenu(false);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Add note
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <div className="relative min-h-0 flex-1 overflow-y-auto overscroll-y-none [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
          <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col px-[18px] pb-[130px] pt-[36px]">
            <div className="mb-[18px] flex items-start gap-4 px-[6px]">
              <PersonAvatar relationship={relationship} size={48} />
              <div className="min-w-0 flex-1 pt-[4px]">
                <h1 className="truncate text-[24px] font-medium leading-[31px] tracking-[-0.0125em] text-[#242424]">
                  {relationship.displayName}
                </h1>
              </div>
            </div>

            {renderMainContent()}
          </div>

          <div className="sticky bottom-0 z-20 mx-auto w-full max-w-[732px] bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-[12px] pb-[8px] pt-6">
            <div className="rounded-[10px] border-[0.5px] border-[#dedede] bg-white p-[7px] shadow-[0_2px_10px_rgba(0,0,0,0.05)]">
              <div className="mb-1.5 flex items-center justify-between gap-3 px-1">
                <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-[#777777]">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#8172f4]" />
                  <span className="truncate">
                    Reply to u/{relationship.redditUsername}
                  </span>
                </div>

                {replyPosted ? (
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[#DDF7E7] px-2 py-0.5 text-[10px] font-medium text-[#18783A]">
                    <Check className="h-3 w-3" />
                    Posted
                  </span>
                ) : replyLoading ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[#777777]">
                    <LoaderCircle className="h-3 w-3 animate-spin text-[#8172f4]" />
                    Generating reply…
                  </span>
                ) : replyTyping ? (
                  <span className="inline-flex shrink-0 items-center gap-1.5 text-[10px] text-[#777777]">
                    <Sparkles className="h-3 w-3 text-[#8172f4]" />
                    Writing draft…
                  </span>
                ) : replyDraftId ? (
                  <span className="shrink-0 text-[10px] text-[#aaaaaa]">
                    AI draft
                  </span>
                ) : null}
              </div>

              <div className="relative min-h-[84px]">
                <textarea
                  ref={replyInputRef}
                  value={replyDraft}
                  onChange={(event) => {
                    setReplyDraft(event.target.value);
                    setReplyCopied(false);
                  }}
                  rows={4}
                  readOnly={replyLoading || replyTyping || replyPosting || replyPosted}
                  aria-busy={replyLoading || replyTyping || replyPosting}
                  placeholder={
                    replyError
                      ? "Bantico could not create a reply yet."
                      : "Bantico will write a personalized reply here…"
                  }
                  className={cn(
                    "min-h-[84px] w-full resize-none bg-transparent px-1 text-[14px] leading-[21px] text-[#333333] outline-none placeholder:text-[#a7a7a7]",
                    replyLoading && "opacity-0",
                  )}
                />

                {replyLoading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="absolute inset-0 flex flex-col justify-center gap-2 px-1"
                  >
                    <div className="flex items-center gap-2 text-[12px] text-[#777777]">
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin text-[#8172f4]" />
                      <span>Bantico is reviewing the post and writing a helpful reply…</span>
                    </div>
                    <div className="space-y-2 pt-1" aria-hidden="true">
                      <div className="h-2.5 w-[94%] animate-pulse rounded-full bg-[#eeeeee]" />
                      <div className="h-2.5 w-[86%] animate-pulse rounded-full bg-[#eeeeee]" />
                      <div className="h-2.5 w-[68%] animate-pulse rounded-full bg-[#eeeeee]" />
                    </div>
                  </div>
                ) : null}
              </div>

              {replyError || replyPostError ? (
                <div className="mb-1 flex items-center justify-between gap-3 px-1 text-[11px] leading-4 text-[#b45454]">
                  <span>{replyPostError || replyError}</span>
                  {replyError && !replyPosting && !replyPosted ? (
                    <button
                      type="button"
                      onClick={() => {
                        trackAppDemoRelationshipDetail("Demo Relationship Reply Regenerated", {
                          relationship_id:
                            relationshipDocumentId ||
                            relationship.id ||
                            getCanonicalRelationshipDocumentId(personId),
                          source: "custom_relationship_list",
                          location: "retry",
                        });
                        void generateOpportunityReply(true);
                      }}
                      disabled={!replySourceTitle}
                      className="shrink-0 rounded-[6px] px-2 py-1 font-medium text-[#6f60df] hover:bg-[#f2f0ff] disabled:opacity-40"
                    >
                      Try again
                    </button>
                  ) : null}
                </div>
              ) : null}

              <div className="flex min-h-8 items-center justify-between gap-3">
                <div className="min-w-0 px-1 text-[10px] leading-4 text-[#999999]">
                  {replyPosted
                    ? postedCommentId
                      ? `Demo comment · ${postedCommentId}`
                      : "Demo comment added locally."
                    : replyPosting
                      ? "Adding this demo comment…"
                      : replyLoading
                        ? "This can take a few seconds while Bantico checks the opportunity context."
                        : replyTyping
                          ? "Bantico is adding the draft to the composer."
                          : "Review the draft before adding it in the demo."}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  {replyLoading && replyCanCancel ? (
                    <button
                      type="button"
                      onClick={cancelReplyGeneration}
                      className="inline-flex h-7 items-center gap-1 rounded-[7px] px-2 text-[11px] font-medium text-[#777777] hover:bg-black/[0.04]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Cancel
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      trackAppDemoRelationshipDetail("Demo Relationship Reply Regenerated", {
                        relationship_id:
                          relationshipDocumentId ||
                          relationship.id ||
                          getCanonicalRelationshipDocumentId(personId),
                        source: "custom_relationship_list",
                        location: "composer",
                      });
                      void generateOpportunityReply(true);
                    }}
                    disabled={
                      replyLoading ||
                      replyTyping ||
                      replyPosting ||
                      replyPosted ||
                      !replySourceTitle
                    }
                    aria-label="Regenerate demo Reddit reply"
                    title="Regenerate demo reply"
                    className="flex h-7 w-7 items-center justify-center rounded-[7px] text-[#777777] hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-40"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyReplyDraft()}
                    disabled={
                      !replyDraft.trim() ||
                      replyLoading ||
                      replyTyping ||
                      replyPosting
                    }
                    className="inline-flex h-7 items-center gap-1.5 rounded-[7px] border border-[#dddddd] bg-white px-2 text-[11px] font-medium text-[#555555] hover:bg-[#f6f6f6] disabled:cursor-default disabled:opacity-40"
                  >
                    {replyCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {replyCopied ? "Copied" : "Copy"}
                  </button>

                  <button
                    type="button"
                    onClick={openOpportunityOnReddit}
                    disabled={!relationship.latestEvidenceUrl}
                    aria-label="Open the original post on Reddit"
                    title="Open on Reddit"
                    className="flex h-7 w-7 items-center justify-center rounded-[7px] border border-[#dddddd] bg-white text-[#666666] hover:bg-[#f6f6f6] disabled:cursor-default disabled:opacity-40"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => void postReplyDraft()}
                    disabled={
                      !replyDraft.trim() ||
                      replyLoading ||
                      replyTyping ||
                      replyPosting ||
                      replyPosted ||
                      !resolvedTrackedSearchId ||
                      !opportunityResultId
                    }
                    className={cn(
                      "inline-flex h-7 items-center gap-1.5 rounded-[7px] px-2.5 text-[11px] font-medium transition-colors disabled:cursor-default",
                      replyPosted
                        ? "bg-[#DDF7E7] text-[#18783A]"
                        : "bg-[#8172f4] text-white hover:bg-[#7566ea] disabled:bg-[#e9e7f7]",
                    )}
                  >
                    {replyPosting ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : replyPosted ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Send className="h-3.5 w-3.5" />
                    )}
                    {replyPosting
                      ? "Posting…"
                      : replyPosted
                        ? "Posted"
                        : "Send demo comment"}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <aside className="flex w-[360px] shrink-0 flex-col bg-[#FAFAFA]">
        <div className="flex h-[44px] shrink-0 items-center justify-between px-[14px]">
          <span className="text-[13px] font-medium text-[#404040]">
            Opportunity details
          </span>
          <button
            type="button"
            aria-label="Collapse relationship details"
            className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
          >
            <Bookmark className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pb-8">
          <div className="py-[9px]">
            <DetailRow icon={<UserRound className="h-3.5 w-3.5" />} label="Name">
              <EditableDetailValue
                value={relationship.displayName}
                placeholder="Set name"
                onSave={(value) => saveRelationshipField("displayName", value)}
              />
            </DetailRow>

            <DetailRow icon={<Zap className="h-3.5 w-3.5" />} label="Intent">
              <div className="px-[6px]">
                <span
                  className={cn(
                    "inline-flex h-[20px] items-center rounded-[5px] px-[6px] text-[11px] font-medium leading-[16px]",
                    getPastelPillStyle(effectiveIntent),
                  )}
                >
                  {effectiveIntent}
                </span>
              </div>
            </DetailRow>

            <DetailRow
              icon={<CircleUserRound className="h-3.5 w-3.5" />}
              label="Match score"
            >
              <MatchScoreBars
                score={relationship.matchScore}
                reason={
                  opportunityAnalysis?.whyTheyMatch ||
                  relationship.whyTheyMatch
                }
              />
            </DetailRow>

            <DetailRow icon={<Globe2 className="h-3.5 w-3.5" />} label="Source">
              <div className="px-[6px] text-[12px] text-[#303030]">
                {relationship.source}
              </div>
            </DetailRow>

            <DetailRow icon={<ExternalLink className="h-3.5 w-3.5" />} label="Reddit">
              <a
                href={relationship.profileUrl}
                target="_blank"
                rel="noreferrer"
                className="flex min-h-[28px] items-center gap-1 rounded-[6px] px-[6px] text-[12px] text-[#4b70a5] hover:bg-black/[0.035]"
              >
                <span className="min-w-0 flex-1 truncate">
                  u/{relationship.redditUsername}
                </span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </DetailRow>

            <DetailRow icon={<Activity className="h-3.5 w-3.5" />} label="Discovered">
              <div className="px-[6px] text-[12px] text-[#505050]">
                {formatRelativeTime(relationship.createdAtMs)}
              </div>
            </DetailRow>

            <DetailRow icon={<CalendarDays className="h-3.5 w-3.5" />} label="Next step">
              <EditableDetailValue
                value={suggestedTaskTitle}
                placeholder="Set next step"
                onSave={(value) => saveRelationshipField("nextStep", value)}
              />
            </DetailRow>

            <DetailRow icon={<MapPin className="h-3.5 w-3.5" />} label="Location">
              <EditableDetailValue
                value={relationship.location}
                placeholder="Set location"
                onSave={(value) => saveRelationshipField("location", value)}
              />
            </DetailRow>
          </div>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Lists</span>
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowListMenu((current) => !current)}
                  className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] hover:bg-black/[0.035]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>

                {showListMenu ? (
                  <div className="absolute right-0 top-[30px] z-50 w-[230px] rounded-[9px] border border-black/[0.08] bg-white p-1 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                    <div className="px-2 py-1.5 text-[11px] font-medium text-[#888888]">
                      Add to list
                    </div>
                    {allLists.length ? (
                      allLists.map((list) => {
                        const selected = selectedListIds.includes(list.id);

                        return (
                          <button
                            key={list.id}
                            type="button"
                            onClick={() => void toggleList(list)}
                            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#404040] hover:bg-[#f5f5f5]"
                          >
                            <span
                              className={cn(
                                "flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border",
                                selected
                                  ? "border-[#8172f4] bg-[#8172f4] text-white"
                                  : "border-[#d5d5d5] bg-white text-transparent",
                              )}
                            >
                              <Check className="h-2.5 w-2.5" />
                            </span>
                            <span className="min-w-0 flex-1 truncate">
                              {list.name}
                            </span>
                          </button>
                        );
                      })
                    ) : (
                      <div className="px-2 py-3 text-[11px] leading-4 text-[#999999]">
                        No custom relationship lists yet.
                      </div>
                    )}
                  </div>
                ) : null}
              </div>
            </div>

            <div className="px-[14px]">
              {selectedLists.length ? (
                <div className="flex flex-wrap gap-1.5">
                  {selectedLists.map((list) => (
                    <button
                      key={list.id}
                      type="button"
                      onClick={() => void toggleList(list)}
                      className="inline-flex h-6 items-center gap-1 rounded-[6px] border border-[#dddddd] bg-white px-2 text-[11px] font-medium text-[#505050] hover:bg-[#f5f5f5]"
                    >
                      <ListPlus className="h-3 w-3 text-[#777777]" />
                      {list.name}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-[#aaaaaa]">No lists</div>
              )}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Contact details</span>
            </div>

            <DetailRow icon={<AtSign className="h-3.5 w-3.5" />} label="Email">
              <EditableDetailValue
                value={relationship.email}
                placeholder="Add email"
                type="email"
                onSave={(value) => saveRelationshipField("email", value)}
              />
            </DetailRow>

            <DetailRow icon={<Mail className="h-3.5 w-3.5" />} label="Phone">
              <EditableDetailValue
                value={relationship.phone}
                placeholder="Add phone"
                type="tel"
                onSave={(value) => saveRelationshipField("phone", value)}
              />
            </DetailRow>

            <DetailRow icon={<Building2 className="h-3.5 w-3.5" />} label="Company">
              <EditableDetailValue
                value={relationship.company}
                placeholder="Add company"
                onSave={(value) => saveRelationshipField("company", value)}
              />
            </DetailRow>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Meetings</span>
              <button type="button" className="text-[11px] text-[#777777] hover:text-[#303030]">See all</button>
            </div>
            <div className="space-y-1 px-[10px]">
              {meetings.slice(0, 2).map((meeting) => (
                <button
                  key={meeting.id}
                  type="button"
                  onClick={() => showDemoNotice(`${meeting.title} opened in the demo.`)}
                  className="flex min-h-[44px] w-full items-start gap-[9px] rounded-[7px] px-1 py-[3px] text-left hover:bg-black/[0.025]"
                >
                  <span className="mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[#8c8c8c]">
                    <CalendarDays className="h-3.5 w-3.5" strokeWidth={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12px] font-[500] text-[#505050]">
                      {meeting.title}
                    </span>
                    <span className="block truncate text-[10.5px] text-[#999999]">
                      {formatLongDate(meeting.startsAtMs)} · {meeting.location}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className="border-t border-[#eeeeee] py-[14px]">
            <div className="mb-2 flex items-center justify-between px-[14px]">
              <span className="text-[13px] font-medium text-[#404040]">Tasks</span>
              <button
                type="button"
                onClick={() => setActiveTab("tasks")}
                className="text-[11px] text-[#777777] hover:text-[#303030]"
              >
                See all
              </button>
            </div>
            <div className="px-[14px]">
              {openTasks[0] ? (
                <button
                  type="button"
                  onClick={() => void toggleTask(openTasks[0])}
                  className="flex min-h-8 w-full items-center gap-2 rounded-[6px] px-1 text-left hover:bg-black/[0.025]"
                >
                  <span className="h-3.5 w-3.5 rounded-[4px] border border-[#cccccc]" />
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[#505050]">
                    {openTasks[0].title}
                  </span>
                </button>
              ) : (
                <span className="text-[12px] text-[#aaaaaa]">No tasks</span>
              )}
            </div>
          </section>
        </div>
      </aside>

      {analysisNotice ? (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-[10000] max-w-[350px] rounded-[9px] border border-black/[0.09] bg-[#303030] px-3.5 py-2.5 text-[12px] leading-[18px] text-white shadow-[0_12px_34px_rgba(0,0,0,0.2)]"
        >
          {analysisNotice}
        </div>
      ) : null}
    </main>
  );
}