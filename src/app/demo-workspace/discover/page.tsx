"use client";

import type { ComponentType, FormEvent } from "react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";
import {
  ArrowRight,
  BookmarkPlus,
  Check,
  ChevronRight,
  Clock3,
  ExternalLink,
  History,
  Link2,
  LoaderCircle,
  MessageCircle,
  MessageSquareText,
  Paperclip,
  Plus,
  Send,
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";

type DemoResultView = "people" | "posts";

function trackAppDemoDiscover(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "discover",
    source: "discover",
    ...properties,
  });
}

type DemoPost = {
  id: string;
  title: string;
  text: string;
  author: string;
  subreddit: string;
  score: number;
  comments: number;
  time: string;
  relevanceScore: number;
  relevanceReason: string;
  tags: string[];
  profileDescription?: string;
  karma?: number;
  contentType?: "post" | "comment";
};

type AttentionItem = {
  id: string;
  title: string;
  subtitle: string;
  badge?: string;
  tone?: "purple" | "blue" | "green" | "orange" | "neutral";
  initials: string;
  username?: string;
  avatarKind?: "reddit" | "profile";
  avatarIndex?: number;
  relevanceReason?: string;
};

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

const LIGHTFIELD_BUTTON_CLASS =
  "inline-flex h-[30px] items-center justify-center gap-[6px] rounded-[6px] border border-[#DEDEDE] bg-white px-[10px] text-[12px] font-medium leading-none text-[#333333] transition-colors hover:bg-[#F7F7F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-black/10 disabled:pointer-events-none disabled:opacity-50";

const LIGHTFIELD_ICON_BUTTON_CLASS =
  "inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[6px] border border-[#DEDEDE] bg-white text-[#555555] transition-colors hover:bg-[#F7F7F7] hover:text-[#222222] focus:outline-none focus-visible:ring-2 focus-visible:ring-black/10 disabled:pointer-events-none disabled:opacity-50";

const suggestedSearches = [
  "Find SaaS founders actively looking for help with paid acquisition",
  "Find ecommerce brands asking for recommendations for a Meta ads agency",
  "Find founders looking for an SEO or content marketing partner",
  "Find companies asking who can redesign or rebuild their website",
];

const DEMO_POSTS: DemoPost[] = [
  {
    id: "demo-post-1",
    title: "Looking for someone who can actually fix our paid acquisition",
    text:
      "We are a B2B SaaS company spending about $25k/month across Meta and Google. CAC has climbed for three months and our internal experiments are not turning it around. I am open to bringing in outside help if someone has strong SaaS experience. Any recommendations?",
    author: "saasoperator",
    subreddit: "SaaS",
    score: 142,
    comments: 53,
    time: "12m ago",
    relevanceScore: 99,
    relevanceReason:
      "Direct buying intent: the founder has budget, a defined acquisition problem, and is explicitly asking for an outside partner.",
    tags: ["Paid acquisition", "SaaS", "High intent"],
    profileDescription:
      "Founder of a B2B SaaS company. Posts about growth, acquisition, hiring, and product.",
    karma: 22140,
    contentType: "post",
  },
  {
    id: "demo-post-2",
    title: "Any Meta ads agencies that are actually good with ecommerce creative?",
    text:
      "We do around $300k/month and our biggest bottleneck is creative fatigue. Our current freelancer is stretched too thin, so I am looking for a team that can handle both creative strategy and media buying. Would love recommendations from other operators.",
    author: "dtcbrandowner",
    subreddit: "ecommerce",
    score: 118,
    comments: 41,
    time: "27m ago",
    relevanceScore: 98,
    relevanceReason:
      "Strong buyer signal: the brand states its scale, names the exact service needed, and is actively asking for agency recommendations.",
    tags: ["Ecommerce", "Meta ads", "High intent"],
    profileDescription:
      "Runs a growing DTC brand and discusses paid social, retention, creative, and operations.",
    karma: 14780,
    contentType: "post",
  },
  {
    id: "demo-post-3",
    title: "Need an SEO/content partner for our B2B startup — where should I look?",
    text:
      "We have product-market fit and a small sales team, but organic is basically nonexistent. I do not want a giant agency with a junior account manager. Looking for a small team that can own strategy, content, and SEO end to end.",
    author: "b2bfounder",
    subreddit: "startups",
    score: 87,
    comments: 34,
    time: "46m ago",
    relevanceScore: 97,
    relevanceReason:
      "Explicit service demand: the buyer describes the desired agency profile, scope, and current business stage.",
    tags: ["SEO", "Content", "Buyer"],
    profileDescription:
      "B2B startup founder writing about sales, growth, hiring, and go-to-market.",
    karma: 10320,
    contentType: "post",
  },
  {
    id: "demo-post-4",
    title: "Our website gets traffic but barely any demos. Who should we hire?",
    text:
      "We have around 40k monthly visitors but the site converts terribly and the messaging feels dated. I think we need more than a few landing-page tweaks. Has anyone worked with a good conversion-focused design or web team?",
    author: "softwareceo",
    subreddit: "Entrepreneur",
    score: 76,
    comments: 31,
    time: "1h ago",
    relevanceScore: 96,
    relevanceReason:
      "Clear buying intent: the company has a measurable conversion problem and is actively asking who to hire for a redesign.",
    tags: ["Web design", "CRO", "Buyer"],
    profileDescription:
      "Software founder sharing lessons on growth, positioning, and running a small team.",
    karma: 8950,
    contentType: "post",
  },
  {
    id: "demo-post-5",
    title: "Looking for a Google Ads freelancer who understands B2B lead gen",
    text:
      "Our search campaigns used to produce qualified demos but performance has dropped hard this quarter. I need someone who can audit the account and then manage it if the fit is good. Prefer someone with B2B SaaS experience.",
    author: "revopsfounder",
    subreddit: "PPC",
    score: 69,
    comments: 24,
    time: "1h ago",
    relevanceScore: 95,
    relevanceReason:
      "The buyer is actively sourcing a paid search specialist and clearly defines the engagement and ideal experience.",
    tags: ["Google Ads", "B2B", "High intent"],
    profileDescription:
      "Founder working on B2B revenue operations and demand generation.",
    karma: 6320,
    contentType: "post",
  },
  {
    id: "demo-post-6",
    title: "Can anyone recommend a good UGC/creative agency for a DTC brand?",
    text:
      "We need a much higher volume of ad creative every month and our internal team cannot keep up. Looking for a partner that can source creators, produce UGC, and help with testing concepts for paid social.",
    author: "growthmerchant",
    subreddit: "ecommerce",
    score: 83,
    comments: 36,
    time: "2h ago",
    relevanceScore: 94,
    relevanceReason:
      "The brand is actively seeking a creative partner with a defined monthly production need tied directly to paid media.",
    tags: ["UGC", "Creative", "Buyer"],
    profileDescription:
      "Ecommerce operator focused on acquisition, merchandising, and creative testing.",
    karma: 11840,
    contentType: "post",
  },
  {
    id: "demo-post-7",
    title: "We need more qualified leads. Has anyone hired a demand gen agency that worked?",
    text:
      "Outbound has slowed down and paid search is getting expensive. We sell into mid-market HR teams and need a more consistent pipeline. Open to working with an agency if they can show they understand our ICP.",
    author: "hrtechfounder",
    subreddit: "B2Bmarketing",
    score: 101,
    comments: 44,
    time: "2h ago",
    relevanceScore: 94,
    relevanceReason:
      "Strong commercial intent: the company has a specific pipeline problem, a defined ICP, and is considering an agency engagement.",
    tags: ["Demand gen", "Lead gen", "High intent"],
    profileDescription:
      "HR tech founder discussing pipeline, sales, and go-to-market.",
    karma: 15410,
    contentType: "post",
  },
  {
    id: "demo-post-8",
    title: "Who would you hire to run Reddit/community marketing for a developer tool?",
    text:
      "Our buyers are active in several technical subreddits and communities, but our team does not have the bandwidth to participate consistently. Looking for someone who understands community-led growth without turning it into spam.",
    author: "devtoolfounder",
    subreddit: "SaaS",
    score: 72,
    comments: 28,
    time: "3h ago",
    relevanceScore: 93,
    relevanceReason:
      "Direct service demand: the founder is looking for someone to own Reddit and community growth for a technical audience.",
    tags: ["Reddit", "Community", "Buyer"],
    profileDescription:
      "Developer tools founder interested in product-led and community-led growth.",
    karma: 9730,
    contentType: "post",
  },
  {
    id: "demo-post-9",
    title: "Need help fixing our landing pages before we scale ad spend",
    text:
      "Our campaigns are finally getting decent CTRs but the landing pages convert under 1%. Before we increase budget I want someone strong in CRO and copy to rebuild the pages properly. Any specialists you would recommend?",
    author: "fintechmarketer",
    subreddit: "marketing",
    score: 66,
    comments: 22,
    time: "3h ago",
    relevanceScore: 92,
    relevanceReason:
      "The buyer has identified a specific conversion bottleneck and is asking for a CRO/copy specialist before increasing spend.",
    tags: ["CRO", "Landing pages", "Buyer"],
    profileDescription:
      "Growth marketer at a fintech startup focused on paid acquisition and funnel performance.",
    karma: 8120,
    contentType: "post",
  },
  {
    id: "demo-post-10",
    title: "Looking for someone to take over our social media marketing",
    text:
      "We are a small consumer brand and social has become too much for the founder to manage. We need someone who can plan content, post consistently, and help us grow Instagram and TikTok without needing constant direction.",
    author: "consumerbrandceo",
    subreddit: "smallbusiness",
    score: 59,
    comments: 19,
    time: "4h ago",
    relevanceScore: 91,
    relevanceReason:
      "The business owner is explicitly looking to outsource social media management and has described the required scope.",
    tags: ["Social media", "Content", "Buyer"],
    profileDescription:
      "Consumer brand founder sharing marketing and operations challenges.",
    karma: 5190,
    contentType: "post",
  },
];

const DEMO_PEOPLE: DemoPost[] = [
  {
    id: "demo-person-1",
    title: "Looking for someone who can actually fix our paid acquisition",
    text:
      "We are a B2B SaaS company spending about $25k/month across Meta and Google. CAC has climbed for three months and our internal experiments are not turning it around. I am open to bringing in outside help if someone has strong SaaS experience. Any recommendations?",
    author: "saasoperator",
    subreddit: "SaaS",
    score: 142,
    comments: 53,
    time: "12m ago",
    relevanceScore: 99,
    relevanceReason:
      "Direct buying intent: the founder has budget, a defined acquisition problem, and is explicitly asking for an outside partner.",
    tags: ["Paid acquisition", "SaaS", "High intent"],
    profileDescription:
      "Founder of a B2B SaaS company. Posts about growth, acquisition, hiring, and product.",
    karma: 22140,
    contentType: "post",
  },
  {
    id: "demo-person-2",
    title: "Any Meta ads agencies that are actually good with ecommerce creative?",
    text:
      "We do around $300k/month and our biggest bottleneck is creative fatigue. Our current freelancer is stretched too thin, so I am looking for a team that can handle both creative strategy and media buying. Would love recommendations from other operators.",
    author: "dtcbrandowner",
    subreddit: "ecommerce",
    score: 118,
    comments: 41,
    time: "27m ago",
    relevanceScore: 98,
    relevanceReason:
      "Strong buyer signal: the brand states its scale, names the exact service needed, and is actively asking for agency recommendations.",
    tags: ["Ecommerce", "Meta ads", "High intent"],
    profileDescription:
      "Runs a growing DTC brand and discusses paid social, retention, creative, and operations.",
    karma: 14780,
    contentType: "post",
  },
  {
    id: "demo-person-3",
    title: "Need an SEO/content partner for our B2B startup — where should I look?",
    text:
      "We have product-market fit and a small sales team, but organic is basically nonexistent. I do not want a giant agency with a junior account manager. Looking for a small team that can own strategy, content, and SEO end to end.",
    author: "b2bfounder",
    subreddit: "startups",
    score: 87,
    comments: 34,
    time: "46m ago",
    relevanceScore: 97,
    relevanceReason:
      "Explicit service demand: the buyer describes the desired agency profile, scope, and current business stage.",
    tags: ["SEO", "Content", "Buyer"],
    profileDescription:
      "B2B startup founder writing about sales, growth, hiring, and go-to-market.",
    karma: 10320,
    contentType: "post",
  },
  {
    id: "demo-person-4",
    title: "Our website gets traffic but barely any demos. Who should we hire?",
    text:
      "We have around 40k monthly visitors but the site converts terribly and the messaging feels dated. I think we need more than a few landing-page tweaks. Has anyone worked with a good conversion-focused design or web team?",
    author: "softwareceo",
    subreddit: "Entrepreneur",
    score: 76,
    comments: 31,
    time: "1h ago",
    relevanceScore: 96,
    relevanceReason:
      "Clear buying intent: the company has a measurable conversion problem and is actively asking who to hire for a redesign.",
    tags: ["Web design", "CRO", "Buyer"],
    profileDescription:
      "Software founder sharing lessons on growth, positioning, and running a small team.",
    karma: 8950,
    contentType: "post",
  },
  {
    id: "demo-person-5",
    title: "Looking for a Google Ads freelancer who understands B2B lead gen",
    text:
      "Our search campaigns used to produce qualified demos but performance has dropped hard this quarter. I need someone who can audit the account and then manage it if the fit is good. Prefer someone with B2B SaaS experience.",
    author: "revopsfounder",
    subreddit: "PPC",
    score: 69,
    comments: 24,
    time: "1h ago",
    relevanceScore: 95,
    relevanceReason:
      "The buyer is actively sourcing a paid search specialist and clearly defines the engagement and ideal experience.",
    tags: ["Google Ads", "B2B", "High intent"],
    profileDescription:
      "Founder working on B2B revenue operations and demand generation.",
    karma: 6320,
    contentType: "post",
  },
  {
    id: "demo-person-6",
    title: "Can anyone recommend a good UGC/creative agency for a DTC brand?",
    text:
      "We need a much higher volume of ad creative every month and our internal team cannot keep up. Looking for a partner that can source creators, produce UGC, and help with testing concepts for paid social.",
    author: "growthmerchant",
    subreddit: "ecommerce",
    score: 83,
    comments: 36,
    time: "2h ago",
    relevanceScore: 94,
    relevanceReason:
      "The brand is actively seeking a creative partner with a defined monthly production need tied directly to paid media.",
    tags: ["UGC", "Creative", "Buyer"],
    profileDescription:
      "Ecommerce operator focused on acquisition, merchandising, and creative testing.",
    karma: 11840,
    contentType: "post",
  },
  {
    id: "demo-person-7",
    title: "We need more qualified leads. Has anyone hired a demand gen agency that worked?",
    text:
      "Outbound has slowed down and paid search is getting expensive. We sell into mid-market HR teams and need a more consistent pipeline. Open to working with an agency if they can show they understand our ICP.",
    author: "hrtechfounder",
    subreddit: "B2Bmarketing",
    score: 101,
    comments: 44,
    time: "2h ago",
    relevanceScore: 94,
    relevanceReason:
      "Strong commercial intent: the company has a specific pipeline problem, a defined ICP, and is considering an agency engagement.",
    tags: ["Demand gen", "Lead gen", "High intent"],
    profileDescription:
      "HR tech founder discussing pipeline, sales, and go-to-market.",
    karma: 15410,
    contentType: "post",
  },
  {
    id: "demo-person-8",
    title: "Who would you hire to run Reddit/community marketing for a developer tool?",
    text:
      "Our buyers are active in several technical subreddits and communities, but our team does not have the bandwidth to participate consistently. Looking for someone who understands community-led growth without turning it into spam.",
    author: "devtoolfounder",
    subreddit: "SaaS",
    score: 72,
    comments: 28,
    time: "3h ago",
    relevanceScore: 93,
    relevanceReason:
      "Direct service demand: the founder is looking for someone to own Reddit and community growth for a technical audience.",
    tags: ["Reddit", "Community", "Buyer"],
    profileDescription:
      "Developer tools founder interested in product-led and community-led growth.",
    karma: 9730,
    contentType: "post",
  },
  {
    id: "demo-person-9",
    title: "Need help fixing our landing pages before we scale ad spend",
    text:
      "Our campaigns are finally getting decent CTRs but the landing pages convert under 1%. Before we increase budget I want someone strong in CRO and copy to rebuild the pages properly. Any specialists you would recommend?",
    author: "fintechmarketer",
    subreddit: "marketing",
    score: 66,
    comments: 22,
    time: "3h ago",
    relevanceScore: 92,
    relevanceReason:
      "The buyer has identified a specific conversion bottleneck and is asking for a CRO/copy specialist before increasing spend.",
    tags: ["CRO", "Landing pages", "Buyer"],
    profileDescription:
      "Growth marketer at a fintech startup focused on paid acquisition and funnel performance.",
    karma: 8120,
    contentType: "post",
  },
  {
    id: "demo-person-10",
    title: "Looking for someone to take over our social media marketing",
    text:
      "We are a small consumer brand and social has become too much for the founder to manage. We need someone who can plan content, post consistently, and help us grow Instagram and TikTok without needing constant direction.",
    author: "consumerbrandceo",
    subreddit: "smallbusiness",
    score: 59,
    comments: 19,
    time: "4h ago",
    relevanceScore: 91,
    relevanceReason:
      "The business owner is explicitly looking to outsource social media management and has described the required scope.",
    tags: ["Social media", "Content", "Buyer"],
    profileDescription:
      "Consumer brand founder sharing marketing and operations challenges.",
    karma: 5190,
    contentType: "post",
  },
];

const ATTENTION_CONVERSATIONS: AttentionItem[] = [
  {
    id: "conversation-1",
    title: "Looking for paid acquisition help",
    subtitle: "u/saasoperator · r/SaaS · 12m ago",
    badge: "99%",
    tone: "purple",
    initials: "SO",
    username: "saasoperator",
    avatarKind: "reddit",
    relevanceReason:
      "Strong buying signal: this SaaS founder is spending about $25k/month on ads, says CAC has been rising for three months, and is explicitly asking for outside paid acquisition help.",
  },
  {
    id: "conversation-2",
    title: "Asking for a Meta ads agency",
    subtitle: "u/dtcbrandowner · r/ecommerce · 27m ago",
    badge: "98%",
    tone: "blue",
    initials: "DB",
    username: "dtcbrandowner",
    avatarKind: "reddit",
    relevanceReason:
      "Very high intent: this ecommerce brand is doing around $300k/month, has an active creative bottleneck, and is directly asking for recommendations for a Meta ads and creative agency.",
  },
  {
    id: "conversation-3",
    title: "Looking for an SEO/content partner",
    subtitle: "u/b2bfounder · r/startups · 46m ago",
    badge: "97%",
    tone: "blue",
    initials: "BF",
    username: "b2bfounder",
    avatarKind: "reddit",
    relevanceReason:
      "Clear vendor intent: this B2B founder says they have product-market fit, organic growth is weak, and they are actively looking for a small SEO and content partner to own the work end to end.",
  },
];

const ATTENTION_PEOPLE: AttentionItem[] = [
  {
    id: "person-1",
    title: "u/saasoperator",
    subtitle: "Spending ~$25k/month and looking for outside help",
    badge: "High intent",
    tone: "green",
    initials: "SO",
    username: "saasoperator",
    avatarIndex: 2,
  },
  {
    id: "person-2",
    title: "u/dtcbrandowner",
    subtitle: "Actively searching for a Meta ads + creative team",
    badge: "High intent",
    tone: "green",
    initials: "DB",
    username: "dtcbrandowner",
    avatarIndex: 0,
  },
  {
    id: "person-3",
    title: "u/b2bfounder",
    subtitle: "Looking for an SEO/content partner now",
    badge: "High intent",
    tone: "green",
    initials: "BF",
    username: "b2bfounder",
    avatarIndex: 5,
  },
];

const ATTENTION_FOLLOWUPS: AttentionItem[] = [
  {
    id: "followup-1",
    title: "Reply to u/dtcbrandowner",
    subtitle: "Qualified · last message 1d ago",
    badge: "Due",
    tone: "orange",
    initials: "DB",
    username: "dtcbrandowner",
  },
  {
    id: "followup-2",
    title: "Follow up with u/saasoperator",
    subtitle: "Replied · last message 2d ago",
    badge: "Due",
    tone: "orange",
    initials: "SO",
    username: "saasoperator",
  },
  {
    id: "followup-3",
    title: "Reply to u/b2bfounder",
    subtitle: "New relationship · last message 5h ago",
    badge: "Due",
    tone: "orange",
    initials: "BF",
    username: "b2bfounder",
  },
];


const DEMO_SEARCH_PRESETS: Record<
  string,
  {
    query: string;
    results: DemoPost[];
  }
> = {
  "paid-acquisition": {
    query: "Find SaaS founders actively looking for help with paid acquisition",
    results: [
      {
        id: "paid-1",
        title: "Looking for someone who can actually fix our paid acquisition",
        text:
          "We are a B2B SaaS company spending about $25k/month across Meta and Google. CAC has climbed for three months and I am open to bringing in outside help if someone has strong SaaS experience.",
        author: "saasoperator",
        subreddit: "SaaS",
        score: 142,
        comments: 53,
        time: "12m ago",
        relevanceScore: 99,
        relevanceReason:
          "Budget: ~$25k/month in paid media; Need: lower CAC and rebuild acquisition performance; Buying signal: explicitly open to hiring an outside SaaS growth partner now.",
        tags: ["Paid acquisition", "SaaS", "High intent"],
        profileDescription:
          "B2B SaaS founder focused on growth, acquisition, and product.",
        karma: 22140,
        contentType: "post",
      },
      {
        id: "paid-2",
        title: "Need a B2B paid search specialist — recommendations?",
        text:
          "Our Google Ads used to generate qualified demos but performance dropped hard this quarter. Looking for someone who can audit the account and take over management if the fit is good.",
        author: "revopsfounder",
        subreddit: "PPC",
        score: 88,
        comments: 29,
        time: "24m ago",
        relevanceScore: 98,
        relevanceReason:
          "Service requested: Google Ads audit + ongoing management; Fit: specifically asks for B2B SaaS experience; Buying signal: already sourcing a specialist.",
        tags: ["Google Ads", "B2B", "High intent"],
        profileDescription:
          "B2B founder working on revenue operations and demand generation.",
        karma: 13220,
        contentType: "post",
      },
      {
        id: "paid-3",
        title: "Has anyone hired a demand gen agency that actually worked?",
        text:
          "We sell into mid-market HR teams and need a more predictable pipeline. Open to an agency if they understand our ICP and can own paid plus landing-page testing.",
        author: "hrtechfounder",
        subreddit: "B2Bmarketing",
        score: 101,
        comments: 44,
        time: "41m ago",
        relevanceScore: 97,
        relevanceReason:
          "Need: predictable qualified pipeline; Scope: paid acquisition plus landing-page testing; Buying signal: explicitly considering an agency.",
        tags: ["Demand gen", "Lead gen", "High intent"],
        profileDescription:
          "HR tech founder discussing pipeline, sales, and go-to-market.",
        karma: 15410,
        contentType: "post",
      },
      {
        id: "paid-4",
        title: "Our CAC doubled after scaling — who would you bring in?",
        text:
          "We went from $8k to $30k/month in spend and efficiency collapsed. I need somebody senior who can diagnose attribution, creative and campaign structure.",
        author: "cloudfounder_",
        subreddit: "startups",
        score: 76,
        comments: 31,
        time: "58m ago",
        relevanceScore: 96,
        relevanceReason:
          "Budget: ~$30k/month; Problem: CAC doubled during scale; Buying signal: asks who to bring in and wants senior acquisition expertise.",
        tags: ["SaaS", "Scaling", "Buyer"],
        profileDescription:
          "Cloud software founder sharing growth and acquisition lessons.",
        karma: 11870,
        contentType: "post",
      },
      {
        id: "paid-5",
        title: "Looking for a performance marketer for our fintech SaaS",
        text:
          "We have PMF and a working sales motion, but paid acquisition is still founder-run. Looking for a hands-on person or small team to own Google, LinkedIn and conversion testing.",
        author: "fintechbuilder",
        subreddit: "Entrepreneur",
        score: 67,
        comments: 26,
        time: "1h ago",
        relevanceScore: 95,
        relevanceReason:
          "Company stage: has PMF and working sales; Scope: Google, LinkedIn and CRO; Buying signal: wants to hand ownership to a person or small team.",
        tags: ["Fintech", "Paid media", "Buyer"],
        profileDescription:
          "Fintech SaaS founder focused on sales, growth, and product.",
        karma: 10440,
        contentType: "post",
      },
      {
        id: "paid-6",
        title: "Need help turning paid traffic into demos",
        text:
          "Traffic volume is fine but demo conversion is under 1%. I want someone who can look across ads, messaging and landing pages rather than optimize one channel in isolation.",
        author: "productledceo",
        subreddit: "SaaS",
        score: 61,
        comments: 22,
        time: "2h ago",
        relevanceScore: 94,
        relevanceReason:
          "Problem: paid traffic is not converting into demos; Scope: ads + positioning + landing pages; Buying signal: actively wants outside full-funnel help.",
        tags: ["CRO", "Paid acquisition", "Buyer"],
        profileDescription:
          "Product-led SaaS founder writing about growth and conversion.",
        karma: 9020,
        contentType: "post",
      },
      {
        id: "paid-7",
        title: "Agency or fractional growth lead for a security SaaS?",
        text:
          "We are at $2.4M ARR and need to build a repeatable paid motion before Q4. Trying to decide between a specialist agency and a fractional growth lead.",
        author: "securitysaas",
        subreddit: "SaaS",
        score: 54,
        comments: 35,
        time: "3h ago",
        relevanceScore: 93,
        relevanceReason:
          "Company scale: ~$2.4M ARR; Timing: wants a repeatable paid motion before Q4; Buying signal: comparing agency vs fractional options.",
        tags: ["Security", "Growth", "Buyer"],
        profileDescription:
          "Security SaaS founder discussing growth and GTM.",
        karma: 8410,
        contentType: "post",
      },
      {
        id: "paid-8",
        title: "Who is good at LinkedIn ads for B2B SaaS?",
        text:
          "We have a clear ICP and sales team but LinkedIn is too expensive with our current setup. Looking for someone with proven B2B SaaS results to help us rebuild it.",
        author: "analyticsfounder",
        subreddit: "marketing",
        score: 49,
        comments: 18,
        time: "4h ago",
        relevanceScore: 92,
        relevanceReason:
          "Channel: LinkedIn Ads; Fit: clear B2B SaaS ICP and sales team already in place; Buying signal: directly looking for an experienced specialist.",
        tags: ["LinkedIn Ads", "B2B", "Buyer"],
        profileDescription:
          "Analytics SaaS founder focused on demand generation.",
        karma: 7650,
        contentType: "post",
      },
    ],
  },

  "meta-ads": {
    query: "Find ecommerce brands asking for recommendations for a Meta ads agency",
    results: [
      {
        id: "meta-1",
        title: "Any Meta ads agencies actually good with ecommerce creative?",
        text:
          "We do around $300k/month and creative fatigue is our biggest bottleneck. Looking for a team that can handle both creative strategy and media buying.",
        author: "dtcbrandowner",
        subreddit: "ecommerce",
        score: 118,
        comments: 41,
        time: "18m ago",
        relevanceScore: 99,
        relevanceReason:
          "Business scale: ~$300k/month revenue; Need: creative strategy + Meta media buying; Buying signal: directly asking for agency recommendations.",
        tags: ["Ecommerce", "Meta ads", "High intent"],
        profileDescription:
          "DTC brand owner focused on acquisition, creative, and retention.",
        karma: 14780,
        contentType: "post",
      },
      {
        id: "meta-2",
        title: "Replacing our Meta agency — who would you shortlist?",
        text:
          "Beauty brand at roughly $5M/year. Current agency is slow on creative testing and reporting. We are planning to switch next month.",
        author: "skincareoperator",
        subreddit: "ecommerce",
        score: 94,
        comments: 38,
        time: "36m ago",
        relevanceScore: 98,
        relevanceReason:
          "Business scale: ~$5M/year; Timing: planning to switch agencies next month; Buying signal: actively shortlisting a replacement Meta + creative partner.",
        tags: ["Beauty", "Agency switch", "High intent"],
        profileDescription:
          "Beauty ecommerce operator discussing paid social and growth.",
        karma: 12340,
        contentType: "post",
      },
      {
        id: "meta-3",
        title: "Need a Meta buyer who can scale from $1k/day to $3k/day",
        text:
          "Our account is profitable around $1k/day but falls apart when we push budget. Looking for someone who has scaled home or lifestyle brands.",
        author: "homegoodsfounder",
        subreddit: "FacebookAds",
        score: 81,
        comments: 27,
        time: "1h ago",
        relevanceScore: 97,
        relevanceReason:
          "Current spend: ~$1k/day with goal to reach ~$3k/day; Need: scale while protecting MER; Buying signal: actively looking for an experienced Meta buyer.",
        tags: ["Meta", "Scaling", "Buyer"],
        profileDescription:
          "Home goods founder focused on ecommerce acquisition.",
        karma: 9340,
        contentType: "post",
      },
      {
        id: "meta-4",
        title: "Looking for a small paid social agency for our pet brand",
        text:
          "We need more creative volume and tighter weekly testing. Prefer a smaller agency where senior people actually touch the account.",
        author: "petbrandco",
        subreddit: "DTC",
        score: 70,
        comments: 21,
        time: "2h ago",
        relevanceScore: 95,
        relevanceReason:
          "Need: higher creative volume + weekly testing; Preference: small senior-led agency; Buying signal: directly asking for paid social agency recommendations.",
        tags: ["DTC", "Paid social", "Buyer"],
        profileDescription:
          "Pet brand operator sharing ecommerce growth challenges.",
        karma: 6820,
        contentType: "post",
      },
      {
        id: "meta-5",
        title: "Meta performance dropped after $100k/month — need outside eyes",
        text:
          "We crossed $100k/month in Meta spend and performance flattened. Looking for an agency or consultant who has handled larger apparel accounts.",
        author: "appareloperator",
        subreddit: "ecommerce",
        score: 64,
        comments: 24,
        time: "5h ago",
        relevanceScore: 94,
        relevanceReason:
          "Spend: $100k+/month on Meta; Problem: performance plateau at scale; Buying signal: looking for an agency or consultant to audit and improve the account.",
        tags: ["Apparel", "Meta", "Buyer"],
        profileDescription:
          "Apparel ecommerce operator focused on paid acquisition.",
        karma: 7920,
        contentType: "post",
      },
    ],
  },

  "seo-content": {
    query: "Find founders looking for an SEO or content marketing partner",
    results: [
      {
        id: "seo-1",
        title: "Need an SEO/content partner for our B2B startup — where should I look?",
        text:
          "We have product-market fit and a small sales team, but organic is basically nonexistent. Looking for a small team that can own strategy, content and SEO end to end.",
        author: "b2bfounder",
        subreddit: "startups",
        score: 87,
        comments: 34,
        time: "31m ago",
        relevanceScore: 99,
        relevanceReason:
          "Company stage: product-market fit with sales already working; Scope: SEO + content strategy end to end; Buying signal: actively searching for a small external partner.",
        tags: ["SEO", "Content", "High intent"],
        profileDescription:
          "B2B startup founder writing about sales, growth, and GTM.",
        karma: 10320,
        contentType: "post",
      },
      {
        id: "seo-2",
        title: "Looking for a technical content/SEO team for developer audiences",
        text:
          "We have strong word of mouth but almost no search presence. Need a partner that can interview our engineers and turn that into genuinely technical content.",
        author: "devtoolfounder",
        subreddit: "SaaS",
        score: 72,
        comments: 28,
        time: "1h ago",
        relevanceScore: 97,
        relevanceReason:
          "Need: technical SEO/content for developer buyers; Constraint: wants expert-led content; Buying signal: explicitly looking for a partner.",
        tags: ["Developer tools", "SEO", "Buyer"],
        profileDescription:
          "Developer tools founder focused on product-led growth.",
        karma: 9730,
        contentType: "post",
      },
      {
        id: "seo-3",
        title: "Who is good at building B2B organic growth from zero?",
        text:
          "We are at about $1.5M ARR and want to invest seriously in organic. Looking for someone who can own keyword strategy, customer-led content and distribution for the next 6-12 months.",
        author: "opssoftwareceo",
        subreddit: "B2Bmarketing",
        score: 58,
        comments: 19,
        time: "3h ago",
        relevanceScore: 95,
        relevanceReason:
          "Company scale: ~$1.5M ARR; Commitment: wants a 6-12 month organic program; Buying signal: looking for someone to own strategy, content and distribution.",
        tags: ["B2B", "Organic growth", "Buyer"],
        profileDescription:
          "Operations software founder focused on GTM and growth.",
        karma: 8560,
        contentType: "post",
      },
    ],
  },
};

function inferResultView(value: string): DemoResultView {
  const normalized = value.trim().replace(/\s+/g, " ").toLowerCase();

  if (!normalized) return "posts";

  const explicitlyRequestsContent =
    /\b(?:find|show|give|list|surface|return|search(?:\s+for)?)\s+(?:me\s+)?(?:reddit\s+)?(?:posts?|comments?|threads?|conversations?|discussions?|replies|content|mentions?)\b/i.test(
      normalized,
    ) ||
    /\b(?:posts?|comments?|threads?|conversations?|discussions?|replies)\s+(?:where|that|which|about|from|by|showing|mentioning)\b/i.test(
      normalized,
    );

  if (explicitlyRequestsContent) return "posts";

  const explicitlyRequestsPeople =
    /\b(?:people|persons?|users?|profiles?|accounts?|authors?|freelancers?|founders?|customers?|clients?|leads?|prospects?|candidates?|creators?|professionals?|developers?|designers?|marketers?|consultants?|contractors?|owners?|buyers?|sellers?|agencies?|businesses?|companies?|brands?|startups?|teams?)\b/i.test(
      normalized,
    ) ||
    /^(?:find|show|give|list|surface|return)\s+(?:me\s+)?(?:someone|anyone|who)\b/i.test(
      normalized,
    );

  return explicitlyRequestsPeople ? "people" : "posts";
}

function getRedditDefaultAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function DemoAvatar({
  username,
  size,
}: {
  username: string;
  size: number;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className="flex shrink-0 items-center justify-center rounded-full bg-[#efefef] text-[9px] font-medium text-[#666666]"
        style={{ width: size, height: size }}
      >
        {username.slice(0, 2).toUpperCase()}
      </div>
    );
  }

  return (
    <img
      src={getRedditDefaultAvatar(username)}
      alt={`u/${username} Reddit avatar`}
      width={size}
      height={size}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="shrink-0 rounded-full bg-[#efefef] object-cover"
      style={{ width: size, height: size }}
    />
  );
}

function RelevanceScoreLines({
  score,
  reason,
}: {
  score?: number | null;
  reason?: string | null;
}) {
  const numericScore = Number(score);

  if (!Number.isFinite(numericScore)) return null;

  const normalizedScore = Math.max(0, Math.min(100, Math.round(numericScore)));

  const activeLineCount =
    normalizedScore === 100
      ? 10
      : Math.max(0, Math.min(9, Math.floor(normalizedScore / 10)));

  const tooltipReason =
    reason?.trim() ||
    "This match is based on how closely the conversation aligns with your search.";

  const tooltipRows = tooltipReason
    .split(/\n+|\s*[•]\s*|\s*;\s*|\s+[—–]\s+/)
    .map((item) => item.trim())
    .filter(Boolean);

  return (
    <div className="group/match relative inline-flex shrink-0">
      <div
        tabIndex={0}
        aria-label={`${activeLineCount} of 10 relevance indicators. ${tooltipReason}`}
        className="inline-flex cursor-help items-center gap-[2px] rounded-[5px] outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
      >
        {Array.from({ length: 10 }).map((_, index) => (
          <span
            key={index}
            aria-hidden="true"
            className={cn(
              "h-[13px] w-[2px] rounded-full",
              index < activeLineCount ? "bg-[#67C467]" : "bg-[#D9D9DC]",
            )}
          />
        ))}
      </div>

      <div
        role="tooltip"
        className="pointer-events-none absolute right-0 top-[calc(100%+7px)] z-50 w-[300px] translate-y-1 overflow-hidden rounded-[10px] border border-black/[0.08] bg-white text-left opacity-0 shadow-[0_10px_28px_rgba(0,0,0,0.11)] transition-all duration-150 group-hover/match:translate-y-0 group-hover/match:opacity-100 group-focus-within/match:translate-y-0 group-focus-within/match:opacity-100"
      >
        <div className="px-[12px] py-[10px] text-[11px] font-semibold leading-[16px] text-[#303236]">
          Why this may be relevant
        </div>

        <div className="border-t border-black/[0.06]">
          {tooltipRows.map((row, index) => (
            <div
              key={`${row}-${index}`}
              className={cn(
                "px-[12px] py-[9px]",
                index > 0 && "border-t border-black/[0.06]",
              )}
            >
              <div className="text-[11px] leading-[16px] text-[#56585d]">
                {row}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function DemoPersonResultCard({ post }: { post: DemoPost }) {
  const username = `u/${post.author}`;
  const profileUrl = `https://www.reddit.com/user/${encodeURIComponent(post.author)}`;
  const postUrl = `https://www.reddit.com/r/${encodeURIComponent(post.subreddit)}`;

  return (
    <article className="mx-[6px] mb-[14px] rounded-[14px] p-[15px]">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-[11px]">
          <button
            type="button"
            className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/50"
          >
            <DemoAvatar username={post.author} size={42} />
          </button>

          <div className="min-w-0 pt-[1px]">
            <button
              type="button"
              className="block max-w-full truncate rounded-[3px] text-left text-[15px] font-semibold leading-[20px] text-[#202124] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
            >
              {username}
            </button>

            <div className="mt-[3px] flex flex-wrap items-center gap-x-[7px] text-[11px] leading-[16px] text-[#999999]">
              <span>Reddit profile</span>
              <span>·</span>
              <span>1 matching conversation</span>
              {post.karma ? (
                <>
                  <span>·</span>
                  <span>{post.karma.toLocaleString()} karma</span>
                </>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-[10px]">
          <RelevanceScoreLines
            score={post.relevanceScore}
            reason={post.relevanceReason}
          />

          <a
            href={profileUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${username} on Reddit`}
            onClick={() => {
              trackAppDemoDiscover("Demo Search Result Opened", {
                result_type: "person",
                location: "profile",
                match_score: post.relevanceScore,
              });
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#303030]"
          >
            <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.7} />
          </a>
        </div>
      </div>

      {post.profileDescription ? (
        <p className="mt-[11px] line-clamp-2 text-[12px] leading-[18px] text-[#5f6165]">
          {post.profileDescription}
        </p>
      ) : null}

      <div className="mt-[12px] rounded-[10px] bg-[#fcfcfc] px-[12px] py-[10px]">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[10.5px] font-semibold uppercase tracking-[0.045em] text-[#969696]">
            Matching post
          </span>
          <span className="text-[11px] text-[#9a9a9a]">
            r/{post.subreddit} · {post.time}
          </span>
        </div>

        <a
          href={postUrl}
          target="_blank"
          rel="noreferrer"
          onClick={() => {
            trackAppDemoDiscover("Demo Evidence Opened", {
              context: "search_result",
              result_type: "person",
              evidence_type: post.contentType || "post",
              location: "person_card",
              match_score: post.relevanceScore,
            });
          }}
          className="mt-[5px] block text-[13px] font-semibold leading-[18px] text-[#2c2d30] hover:underline"
        >
          {post.title}
        </a>

        <p className="mt-[5px] line-clamp-3 text-[12px] leading-[18px] text-[#66686c]">
          {post.text}
        </p>
      </div>
    </article>
  );
}

function RedditContentTypeBadge({
  contentType,
}: {
  contentType: "post" | "comment";
}) {
  const isComment = contentType === "comment";

  return (
    <span
      className={cn(
        "mx-[5px] inline-flex h-[19px] translate-y-[-1px] items-center rounded-[5px] border-[0.5px] px-[6px] text-[10.5px] font-[600] leading-none",
        isComment
          ? "border-[#cfe6d2] bg-[#eef8ef] text-[#2f6f3a]"
          : "border-[#d5e3f1] bg-[#f1f7fd] text-[#3e6590]",
      )}
    >
      {isComment ? "Comment" : "Post"}
    </span>
  );
}

function DemoTimelinePost({ post }: { post: DemoPost }) {
  const author = `u/${post.author}`;
  const subreddit = `r/${post.subreddit}`;
  const contentType = post.contentType || "post";
  const isComment = contentType === "comment";
  const postUrl = `https://www.reddit.com/r/${encodeURIComponent(post.subreddit)}`;

  return (
    <article className="mx-[6px] mb-[22px] grid grid-cols-[24px_minmax(0,1fr)] gap-[6px] last:mb-0">
      <div className="relative flex h-7 w-6 items-center justify-center">
        <button
          type="button"
          className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[#9a8cff]/50"
        >
          <DemoAvatar username={post.author} size={18} />
        </button>
      </div>

      <div className="min-w-0 pb-[13px]">
        <div className="group flex min-h-7 items-start justify-between gap-3">
          <p className="min-w-0 flex-1 pb-[13px] pt-[4px] pr-3 text-[15px] font-normal leading-[22px] tracking-[-0.005em] text-[#575757]">
            <button
              type="button"
              className="rounded-[3px] font-semibold text-[#1f1f1f] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-[#9a8cff]/40"
            >
              {author}
            </button>

            <RedditContentTypeBadge contentType={contentType} />

            <span>{isComment ? "commented on" : "posted"}</span>{" "}
            <a
              href={postUrl}
              target="_blank"
              rel="noreferrer"
              onClick={() => {
                trackAppDemoDiscover("Demo Evidence Opened", {
                  context: "search_result",
                  result_type: "content",
                  evidence_type: contentType,
                  location: "timeline_title",
                  match_score: post.relevanceScore,
                });
              }}
              className="font-medium text-[#282828] hover:text-[#111111] hover:underline"
            >
              {post.title}
            </a>{" "}
            <span className="text-[14px] text-[#8a8a8a]">
              in {subreddit} · {post.time}
            </span>
          </p>

          <div className="flex shrink-0 items-center gap-[9px] pt-[1px]">
            <RelevanceScoreLines
              score={post.relevanceScore}
              reason={post.relevanceReason}
            />

            <a
              href={postUrl}
              target="_blank"
              rel="noreferrer"
              aria-label="Open Reddit post"
              onClick={() => {
                trackAppDemoDiscover("Demo Evidence Opened", {
                  context: "search_result",
                  result_type: "content",
                  evidence_type: contentType,
                  location: "timeline_icon",
                  match_score: post.relevanceScore,
                });
              }}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[#8a8a8a] opacity-0 transition-opacity hover:bg-black/[0.045] hover:text-[#303030] group-hover:opacity-100"
            >
              <ExternalLink className="h-[14px] w-[14px]" strokeWidth={1.7} />
            </a>
          </div>
        </div>

        <div className="min-w-0 pb-[13px]">
          <div className="select-text text-[15px] font-normal leading-[24px] tracking-[0em] text-[#303030]">
            {post.text}
          </div>
        </div>

        <div className="flex items-center gap-4 pb-[6px] text-[12px] leading-[16px] text-[#858585]">
          <span>↑ {post.score}</span>
          <span className="flex items-center gap-1">
            <MessageSquareText className="h-[13px] w-[13px]" strokeWidth={1.7} />
            {post.comments} {post.comments === 1 ? "comment" : "comments"}
          </span>
          <span className="text-[#a5a5a5]">Reddit</span>
        </div>
      </div>
    </article>
  );
}

function AttentionAvatar({ item }: { item: AttentionItem }) {
  const [imageFailed, setImageFailed] = useState(false);
  const username = item.username?.replace(/^u\//i, "").trim() || "";

  const source =
    item.avatarKind === "reddit"
      ? "https://www.redditstatic.com/desktop2x/img/favicon/android-icon-192x192.png"
      : typeof item.avatarIndex === "number"
        ? `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${Math.max(
            0,
            Math.min(7, item.avatarIndex),
          )}.png`
        : username
          ? getRedditDefaultAvatar(username)
          : "";

  if (!source || imageFailed) {
    return (
      <div className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[#f1f1f1] text-[8px] font-semibold text-[#6c6c6c]">
        {item.initials}
      </div>
    );
  }

  return (
    <img
      src={source}
      alt={
        item.avatarKind === "reddit"
          ? "Reddit"
          : `u/${username} Reddit avatar`
      }
      width={26}
      height={26}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setImageFailed(true)}
      className={cn(
        "h-[26px] w-[26px] shrink-0 rounded-full object-cover",
        item.avatarKind === "reddit"
          ? "bg-white p-[1px]"
          : "border border-black/[0.06] bg-white",
      )}
    />
  );
}

function getAttentionMatchScore(label?: string) {
  if (!label) return null;

  const match = label.trim().match(/^(\d{1,3})%$/);

  if (!match) return null;

  const score = Number(match[1]);

  if (!Number.isFinite(score)) return null;

  return Math.max(0, Math.min(100, score));
}

function AttentionBadge({
  label,
  tone = "neutral",
}: {
  label: string;
  tone?: AttentionItem["tone"];
}) {
  const toneClass =
    tone === "purple"
      ? "border-transparent bg-[#F1E6FF] text-[#7B3FC3]"
      : tone === "blue"
        ? "border-transparent bg-[#E2F2FB] text-[#1768AE]"
        : tone === "green"
          ? "border-transparent bg-[#DDF7E7] text-[#18783A]"
          : tone === "orange"
            ? "border-transparent bg-[#FCEBDD] text-[#A45A08]"
            : "border-transparent bg-[#F1F1F3] text-[#66686C]";

  return (
    <span
      className={cn(
        "inline-flex h-[22px] max-w-[88px] shrink-0 items-center truncate rounded-[6px] border-[0.5px] px-[7px] text-[11px] font-[500]",
        toneClass,
      )}
    >
      {label}
    </span>
  );
}

function AttentionMiniCard({
  title,
  icon: Icon,
  items,
}: {
  title: string;
  icon: ComponentType<{ size?: number; className?: string }>;
  items: AttentionItem[];
}) {
  return (
    <div className="flex min-h-[238px] flex-col rounded-[18px] border border-[#e8e8e8] bg-[#FFFFFF] p-[14px]">
      <div className="mb-[10px] flex items-center gap-[8px] px-[2px]">
        <div className="flex h-[20px] w-[20px] items-center justify-center text-[#77797d]">
          <Icon size={14} />
        </div>

        <span className="text-[14px] font-[550] text-[#181925]">{title}</span>
      </div>

      <div className="flex flex-col gap-[3px]">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="group flex min-h-[58px] w-full items-center gap-[9px] rounded-[10px] px-[8px] text-left transition-colors hover:bg-[#f8f8f8]"
          >
            <AttentionAvatar item={item} />

            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-[500] leading-[18px] text-[#292a2d]">
                {item.title}
              </span>
              <span className="mt-[1px] block truncate text-[11.5px] leading-[16px] text-[#85878b]">
                {item.subtitle}
              </span>
            </span>

            {getAttentionMatchScore(item.badge) !== null ? (
              <RelevanceScoreLines
                score={getAttentionMatchScore(item.badge)}
                reason={
                  item.relevanceReason ||
                  "This conversation closely matches the buying intent in your tracked search."
                }
              />
            ) : item.badge ? (
              <AttentionBadge label={item.badge} tone={item.tone} />
            ) : (
              <span className="flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-full bg-[#f4f4f4] text-[#a0a0a0] transition-colors group-hover:text-[#555555]">
                <ArrowRight size={12} />
              </span>
            )}
          </button>
        ))}
      </div>
    </div>
  );
}

function DemoDiscoverPageContent() {
  const searchParams = useSearchParams();
  const demoSearchKey = searchParams.get("demoSearch")?.trim() || "";

  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState<string[]>([]);
  const [posts, setPosts] = useState<DemoPost[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchTracked, setIsSearchTracked] = useState(false);
  const [currentSearchQuery, setCurrentSearchQuery] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastPresetViewedKeyRef = useRef<string | null>(null);

  const currentResultView = useMemo(
    () => inferResultView(currentSearchQuery || messages[messages.length - 1] || ""),
    [currentSearchQuery, messages],
  );

  const canSubmit = query.trim().length > 0 && !isSearching;
  const isChatEmpty = messages.length === 0 && posts.length === 0;

  useEffect(() => {
    // Keep the demo page state in sync with the sidebar URL.
    //
    // Important:
    // /demo-workspace/discover?demoSearch=... = load that mock search
    // /demo-workspace/discover               = reset to New Discover
    //
    // Without this reset branch, Next.js correctly changed the URL but this
    // client component kept the previous results in React state until a full
    // browser refresh.
    if (!demoSearchKey) {
      lastPresetViewedKeyRef.current = null;
      setQuery("");
      setMessages([]);
      setCurrentSearchQuery("");
      setPosts([]);
      setIsSearchTracked(false);
      setIsSearching(false);
      return;
    }

    const preset = DEMO_SEARCH_PRESETS[demoSearchKey];

    if (!preset) {
      lastPresetViewedKeyRef.current = null;
      setQuery("");
      setMessages([]);
      setCurrentSearchQuery("");
      setPosts([]);
      setIsSearchTracked(false);
      setIsSearching(false);
      return;
    }

    setQuery("");
    setMessages([preset.query]);
    setCurrentSearchQuery(preset.query);
    setPosts(preset.results);
    setIsSearchTracked(false);
    setIsSearching(false);

    if (lastPresetViewedKeyRef.current !== demoSearchKey) {
      lastPresetViewedKeyRef.current = demoSearchKey;

      trackAppDemoDiscover("Demo Search Viewed", {
        search_source: "preset",
        preset_id: demoSearchKey,
        result_view: inferResultView(preset.query),
        result_count: preset.results.length,
      });
    }
  }, [demoSearchKey]);

  function createNewSearch() {
    setQuery("");
    setMessages([]);
    setPosts([]);
    setCurrentSearchQuery("");
    setIsSearchTracked(false);

    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  function selectSuggestedSearch(suggestion: string) {
    setQuery(suggestion);
    window.requestAnimationFrame(() => inputRef.current?.focus());
  }

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const cleanedQuery = query.trim();

    if (!cleanedQuery || isSearching) return;

    const view = inferResultView(cleanedQuery);

    setMessages([cleanedQuery]);
    setCurrentSearchQuery(cleanedQuery);
    setQuery("");
    setPosts([]);
    setIsSearchTracked(false);
    setIsSearching(true);

    window.setTimeout(() => {
      const nextResults = view === "people" ? DEMO_PEOPLE : DEMO_POSTS;

      setPosts(nextResults);
      setIsSearching(false);

      trackAppDemoDiscover("Demo Search Performed", {
        result_view: view,
        result_count: nextResults.length,
        search_source: suggestedSearches.includes(cleanedQuery)
          ? "suggested"
          : "manual",
      });
    }, 650);
  }

  const composer = (
    <form
      onSubmit={submitSearch}
      className="rounded-[12px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] p-[8px] shadow-[0_2px_10px_rgba(0,0,0,0.055)]"
    >
      <textarea
        ref={inputRef}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        rows={3}
        placeholder="Describe who or what you want Bantico to find..."
        className="block min-h-[92px] max-h-[180px] w-full resize-none overflow-y-auto bg-transparent px-[6px] py-[6px] pr-[10px] text-[17px] leading-[25px] text-[#303030] outline-none placeholder:whitespace-normal placeholder:text-[#999999]"
      />

      <div className="flex h-[28px] items-center justify-between">
        <div className="flex items-center gap-[2px]">
          <button
            type="button"
            aria-label="Search history"
            className={LIGHTFIELD_ICON_BUTTON_CLASS}
          >
            <History className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            type="button"
            aria-label="Search settings"
            className={LIGHTFIELD_ICON_BUTTON_CLASS}
          >
            <SlidersHorizontal
              className="h-[16px] w-[16px]"
              strokeWidth={1.7}
            />
          </button>
        </div>

        <div className="flex items-center gap-[4px]">
          <button
            type="button"
            aria-label="Attach file"
            className={LIGHTFIELD_ICON_BUTTON_CLASS}
          >
            <Paperclip className="h-[16px] w-[16px]" strokeWidth={1.7} />
          </button>

          <button
            type="submit"
            aria-label="Search for opportunities"
            disabled={!canSubmit}
            className={cn(
              LIGHTFIELD_ICON_BUTTON_CLASS,
              "!border-[#918DEF] !bg-[#918DEF] !text-white hover:!bg-[#918DEF] hover:!text-white disabled:!border-[#E1DDF6] disabled:!bg-[#E1DDF6] disabled:!text-white disabled:!opacity-100",
            )}
          >
            {isSearching ? (
              <LoaderCircle
                className="h-[15px] w-[15px] animate-spin"
                strokeWidth={1.8}
              />
            ) : (
              <Send className="h-[15px] w-[15px]" strokeWidth={1.9} />
            )}
          </button>
        </div>
      </div>
    </form>
  );

  return (
    <div className="relative h-full min-h-[680px] w-full overflow-hidden bg-[#FAFAFA] font-[Inter,ui-sans-serif,system-ui,sans-serif] text-[#252525] antialiased">
      <header className="flex h-[44px] w-full shrink-0 items-center justify-end px-[14px]">
        <div className="flex shrink-0 items-center gap-[6px]">
          <button
            type="button"
            aria-label="Copy page link"
            className={LIGHTFIELD_ICON_BUTTON_CLASS}
          >
            <Link2 className="h-[16px] w-[16px]" strokeWidth={1.75} />
          </button>

          {!isChatEmpty && currentSearchQuery ? (
            <button
              type="button"
              onClick={() => {
                const nextTracked = !isSearchTracked;

                setIsSearchTracked(nextTracked);

                trackAppDemoDiscover("Demo Search Tracking Changed", {
                  action: nextTracked ? "tracked" : "untracked",
                  result_view: currentResultView,
                  result_count: posts.length,
                  preset_id: demoSearchKey || undefined,
                });
              }}
              className={cn(
                LIGHTFIELD_BUTTON_CLASS,
                "shrink-0",
                isSearchTracked &&
                  "border-[#D8C44A] bg-[#EAD54B] text-[#111111] hover:bg-[#E4CF45]",
              )}
            >
              {isSearchTracked ? (
                <Check className="h-[14px] w-[14px]" strokeWidth={2} />
              ) : (
                <BookmarkPlus
                  className="h-[14px] w-[14px]"
                  strokeWidth={1.8}
                />
              )}

              <span className="hidden sm:inline">
                {isSearchTracked ? "Tracking" : "Track this search"}
              </span>
            </button>
          ) : null}

          <button
            type="button"
            onClick={createNewSearch}
            className={LIGHTFIELD_BUTTON_CLASS}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
            <span className="hidden sm:inline">New search</span>
          </button>
        </div>
      </header>

      <div className="absolute inset-x-0 bottom-0 top-[44px] overflow-y-auto">
        {isChatEmpty ? (
          <div className="flex min-h-full w-full flex-col items-center px-5 pb-[52px] pt-[96px] sm:px-8">
            <div className="w-full max-w-[660px]">{composer}</div>

            <div className="mt-[30px] w-full max-w-[660px]">
              <div className="mb-[11px] px-[2px] text-[14px] font-medium text-[#666666]">
                Try a search
              </div>

              <div className="grid grid-cols-1 gap-[8px] sm:grid-cols-2">
                {suggestedSearches.map((suggestion) => (
                  <button
                    key={suggestion}
                    type="button"
                    onClick={() => selectSuggestedSearch(suggestion)}
                    className="group flex min-h-[50px] w-full items-center justify-between gap-[12px] rounded-[9px] border-[0.5px] border-[#dedede] bg-[#FFFFFF] px-[14px] py-[11px] text-left transition-colors hover:bg-black/[0.025]"
                  >
                    <span className="text-[14px] leading-[20px] text-[#4f4f4f]">
                      {suggestion}
                    </span>

                    <ChevronRight
                      className="h-[14px] w-[14px] shrink-0 text-[#a0a0a0] transition-transform group-hover:translate-x-[1px]"
                      strokeWidth={1.7}
                    />
                  </button>
                ))}
              </div>
            </div>

            <section className="mt-[72px] w-full max-w-[1010px] pb-[46px]">
              <div className="flex w-full flex-col items-center justify-center gap-1">
                <h2 className="text-[28px] font-medium tracking-[-0.025em] text-[#181925]">
                  What needs your attention
                </h2>

                <p className="text-center text-[15px] text-[#666666]">
                  Based on your tracked searches and relationships
                </p>
              </div>

              <div className="mt-8 grid gap-4 md:grid-cols-3">
                <AttentionMiniCard
                  title="New conversations to join"
                  icon={MessageCircle}
                  items={ATTENTION_CONVERSATIONS}
                />

                <AttentionMiniCard
                  title="People showing buying intent"
                  icon={UsersRound}
                  items={ATTENTION_PEOPLE}
                />

                <AttentionMiniCard
                  title="Follow-ups due"
                  icon={Clock3}
                  items={ATTENTION_FOLLOWUPS}
                />
              </div>
            </section>
          </div>
        ) : (
          <div className="relative flex min-h-full w-full flex-col items-center px-5 sm:px-8">
            <div className="w-full max-w-[732px] flex-1 py-[36px]">
              <div className="flex flex-col">
                {messages.map((message, index) => (
                  <div
                    key={`${message}-${index}`}
                    className="ml-auto max-w-[82%] rounded-[12px] bg-[#eeeeee] px-[12px] py-[9px] text-[14px] leading-[20px] text-[#303030]"
                  >
                    {message}
                  </div>
                ))}

                {isSearching ? (
                  <div className="flex items-center gap-2 py-3 text-[14px] text-[#777777]">
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    {currentResultView === "people"
                      ? "Finding matching people on Reddit…"
                      : "Searching Reddit posts and comments…"}
                  </div>
                ) : null}

                {!isSearching && posts.length > 0 ? (
                  <div className="mt-[14px]">
                    <div className="mb-[12px] flex min-h-[30px] items-center justify-between gap-3 px-[6px]">
                      <div className="text-[13px] font-normal leading-[18px] text-[#777777]">
                        {currentResultView === "people"
                          ? `${posts.length} ${posts.length === 1 ? "person" : "people"} found`
                          : `${posts.length} ${posts.length === 1 ? "result" : "results"} found`}
                      </div>
                    </div>

                    <div>
                      {currentResultView === "people"
                        ? posts.map((post) => (
                            <DemoPersonResultCard key={post.id} post={post} />
                          ))
                        : posts.map((post) => (
                            <DemoTimelinePost key={post.id} post={post} />
                          ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>

            <div className="sticky bottom-0 z-20 w-full bg-gradient-to-t from-[#FAFAFA] via-[#FAFAFA] to-transparent px-0 pb-[10px] pt-6">
              <div className="mx-auto w-full max-w-[740px]">{composer}</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function DemoDiscoverPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-full w-full bg-[#FAFAFA]" />
      }
    >
      <DemoDiscoverPageContent />
    </Suspense>
  );
}
