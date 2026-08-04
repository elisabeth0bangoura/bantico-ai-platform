"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BadgeCheck,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDot,
  Columns3,
  CornerDownLeft,
  DollarSign,
  Eye,
  FileText,
  Handshake,
  HeartPulse,
  Landmark,
  Megaphone,
  Plus,
  Rocket,
  Search,
  Table2,
  Target,
  Text,
  UserRound,
  UserSearch,
  Users,
  Warehouse,
  X,
} from "lucide-react";

type IconComponent = React.ComponentType<{
  className?: string;
  strokeWidth?: number;
}>;

type UseCase = {
  id: string;
  label: string;
  icon: IconComponent;
  iconBackground: string;
  iconColor: string;
};

export type TemplateTag =
  | "AI"
  | "CRM"
  | "Opportunities"
  | "Sales"
  | "Prospecting"
  | "Founders"
  | "Startups"
  | "Agencies"
  | "B2B"
  | "Research"
  | "Customers"
  | "Relationships"
  | "Partnerships"
  | "Fundraising"
  | "Investors"
  | "Recruiting"
  | "Candidates"
  | "Marketing"
  | "Creators"
  | "PR"
  | "Community"
  | "Customer Success"
  | "Retention"
  | "Revenue"
  | "Operations"
  | "Suppliers"
  | "Companies"
  | "Pipeline";

type AttributeKind =
  "status" | "person" | "money" | "health" | "text" | "date" | "number";

type ViewKind = "table" | "kanban";

type TemplateAttribute = {
  label: string;
  kind: AttributeKind;
};

type TemplateView = {
  label: string;
  kind: ViewKind;
};

export type Template = {
  id: string;
  emoji: string;
  title: string;
  description: string;
  tags: TemplateTag[];
  categories: string[];
  recommended?: boolean;
  recordType: "People" | "Companies";
  image: string;
  previewImage?: string;
  /**
   * The view shown first when this workflow is previewed or created.
   * Use the exact label of one of the views below.
   */
  defaultView: string;
  attributes: TemplateAttribute[];
  views: TemplateView[];
};

type TemplateLibraryModalProps = {
  open?: boolean;
  onClose?: () => void;
  onStartFromScratch?: () => void;
  onUseTemplate?: (template: Template) => void;

  /**
   * Legacy alias. Use onUseTemplate for new code.
   */
  onPreviewTemplate?: (template: Template) => void;
};


function resolveWorkspaceIdWithoutProvider(authUid: string): string {
  if (typeof window === "undefined") return authUid;

  const params = new URLSearchParams(window.location.search);
  const fromUrl =
    params.get("workspaceId") ||
    params.get("workspace") ||
    params.get("businessId") ||
    params.get("ownerUidForReads") ||
    params.get("ownerUid") ||
    "";

  if (fromUrl.trim()) return fromUrl.trim();

  const storageKeys = [
    "bantico:selectedWorkspaceId",
    "bantico:workspaceId",
    "selectedWorkspaceId",
    "workspaceId",
    "businessId",
    "ownerUidForReads",
    "ownerUid",
    "bantico:ownerUid",
  ];

  for (const key of storageKeys) {
    try {
      const value = window.localStorage.getItem(key)?.trim();
      if (value) return value;
    } catch {}
  }

  return authUid;
}

function persistWorkspaceSelection(workspaceId: string, authUid: string) {
  if (typeof window === "undefined") return;

  const values: Record<string, string> = {
    "bantico:selectedWorkspaceId": workspaceId,
    "bantico:workspaceId": workspaceId,
    selectedWorkspaceId: workspaceId,
    workspaceId,
    businessId: workspaceId,
    ownerUidForReads: workspaceId,
    ownerUid: workspaceId,
    "bantico:ownerUid": workspaceId,
  };

  for (const [key, value] of Object.entries(values)) {
    try {
      window.localStorage.setItem(key, value);
    } catch {}
  }

  const detail = {
    workspaceId,
    ownerUidForReads: workspaceId,
    ownerUid: workspaceId,
    businessId: workspaceId,
    authUid,
    role: "owner",
    accessScope: "all_projects",
    projectIds: [] as string[],
  };

  window.dispatchEvent(
    new CustomEvent("bantico:workspace-changed", { detail }),
  );
  window.dispatchEvent(
    new CustomEvent("bantico:selected-workspace-change", { detail }),
  );
}

const USE_CASES: UseCase[] = [
  {
    id: "recommended",
    label: "Recommended",
    icon: BadgeCheck,
    iconBackground: "#f5f0ff",
    iconColor: "#7c5cff",
  },
  {
    id: "sales",
    label: "Sales",
    icon: BriefcaseBusiness,
    iconBackground: "#e5eeff",
    iconColor: "#266df0",
  },
  {
    id: "prospecting",
    label: "Prospecting",
    icon: Search,
    iconBackground: "#ddf7ff",
    iconColor: "#0d99bd",
  },
  {
    id: "startups",
    label: "Startups",
    icon: Rocket,
    iconBackground: "#f5f0ff",
    iconColor: "#864aff",
  },
  {
    id: "agencies",
    label: "Agencies",
    icon: Building2,
    iconBackground: "#fff3cc",
    iconColor: "#cf8300",
  },
  {
    id: "customer-research",
    label: "Customer Research",
    icon: Target,
    iconBackground: "#e0fced",
    iconColor: "#02ad6e",
  },
  {
    id: "partnerships",
    label: "Partnerships",
    icon: Handshake,
    iconBackground: "#feecf3",
    iconColor: "#e0387e",
  },
  {
    id: "fundraising",
    label: "Fundraising",
    icon: Landmark,
    iconBackground: "#fff3cc",
    iconColor: "#cf8300",
  },
  {
    id: "recruiting",
    label: "Recruiting",
    icon: UserSearch,
    iconBackground: "#ffebeb",
    iconColor: "#eb3b3b",
  },
  {
    id: "marketing",
    label: "Marketing & PR",
    icon: Megaphone,
    iconBackground: "#feecf3",
    iconColor: "#e0387e",
  },
  {
    id: "community",
    label: "Community",
    icon: Users,
    iconBackground: "#ddf7ff",
    iconColor: "#0d99bd",
  },
  {
    id: "customer-success",
    label: "Customer Success",
    icon: HeartPulse,
    iconBackground: "#e0fced",
    iconColor: "#02ad6e",
  },
  {
    id: "operations",
    label: "Operations",
    icon: Warehouse,
    iconBackground: "#f5f0ff",
    iconColor: "#864aff",
  },
];

const TEMPLATES: Template[] = [
  {
    id: "ai-opportunity-crm",
    emoji: "✨",
    title: "AI opportunity CRM",
    description:
      "Discover people publicly expressing the problems you solve, review the evidence, and move approved opportunities from first signal to customer.",
    tags: ["AI", "CRM", "Opportunities"],
    categories: ["sales", "prospecting", "startups"],
    recommended: true,
    recordType: "People",
    image: "https://app.attio.com/web-assets/customer-success.7e4bb4de41.png",
    defaultView: "Opportunity pipeline",
    attributes: [
      { label: "Opportunity stage", kind: "status" },
      { label: "Source", kind: "text" },
      { label: "Problem expressed", kind: "text" },
      { label: "Intent", kind: "health" },
      { label: "Potential value", kind: "money" },
      { label: "Last activity", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Opportunity pipeline", kind: "kanban" },
      { label: "New signals", kind: "table" },
      { label: "Follow-ups due", kind: "table" },
      { label: "Converted opportunities", kind: "table" },
    ],
  },
  {
    id: "founder-led-sales",
    emoji: "🚀",
    title: "Founder-led sales",
    description:
      "Manage founder relationships from public buying signals and personal outreach through replies, calls, pilots, and paying customers.",
    tags: ["Sales", "Founders", "Startups"],
    categories: ["sales", "prospecting", "startups"],
    recommended: true,
    recordType: "People",
    image: "https://app.attio.com/web-assets/vc-deal-flow.acc0634e99.png",
    defaultView: "Founder pipeline",
    attributes: [
      { label: "Relationship stage", kind: "status" },
      { label: "Company", kind: "text" },
      { label: "Problem expressed", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Follow-up", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Founder pipeline", kind: "kanban" },
      { label: "Recently discovered", kind: "table" },
      { label: "Calls booked", kind: "table" },
      { label: "Customers", kind: "table" },
    ],
  },
  {
    id: "agency-client-prospecting",
    emoji: "🎯",
    title: "Agency client prospecting",
    description:
      "Find and qualify opportunities for agency clients while keeping every signal, conversation, list, and follow-up assigned to the right client.",
    tags: ["Agencies", "Prospecting", "Sales"],
    categories: ["agencies", "sales", "prospecting"],
    recommended: true,
    recordType: "People",
    image: "https://app.attio.com/web-assets/press-outreach.7584a0eab5.png",
    defaultView: "Client opportunities",
    attributes: [
      { label: "Opportunity stage", kind: "status" },
      { label: "Client", kind: "text" },
      { label: "Why relevant", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Intent", kind: "health" },
      { label: "Last activity", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Client opportunities", kind: "kanban" },
      { label: "By client", kind: "table" },
      { label: "High-intent", kind: "table" },
      { label: "Follow-ups due", kind: "table" },
    ],
  },
  {
    id: "multi-client-opportunity-pipeline",
    emoji: "🗂️",
    title: "Multi-client opportunity pipeline",
    description:
      "Run prospecting for several clients in one workspace with clear ownership, campaigns, stages, and next actions.",
    tags: ["Agencies", "Opportunities", "Pipeline"],
    categories: ["agencies", "sales"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/customer-success.7e4bb4de41.png",
    defaultView: "All client pipelines",
    attributes: [
      { label: "Stage", kind: "status" },
      { label: "Client", kind: "text" },
      { label: "Campaign", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Next action", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "All client pipelines", kind: "kanban" },
      { label: "Opportunities by client", kind: "table" },
      { label: "Needs review", kind: "table" },
      { label: "Converted", kind: "table" },
    ],
  },
  {
    id: "b2b-opportunity-pipeline",
    emoji: "💼",
    title: "B2B opportunity pipeline",
    description:
      "Track people and buying signals from discovery through qualification, proposal, negotiation, and closed revenue.",
    tags: ["B2B", "Sales", "Pipeline"],
    categories: ["sales", "prospecting"],
    recommended: true,
    recordType: "People",
    image: "https://app.attio.com/web-assets/vc-deal-flow.acc0634e99.png",
    defaultView: "Sales pipeline",
    attributes: [
      { label: "Sales stage", kind: "status" },
      { label: "Company", kind: "text" },
      { label: "Role", kind: "text" },
      { label: "Buying signal", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Last activity", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Sales pipeline", kind: "kanban" },
      { label: "High-intent opportunities", kind: "table" },
      { label: "Calls booked", kind: "table" },
      { label: "Closed revenue", kind: "table" },
    ],
  },
  {
    id: "account-based-prospecting",
    emoji: "🏢",
    title: "Account-based prospecting",
    description:
      "Research target companies, capture public intent signals, connect the relevant people, and manage account-level outreach.",
    tags: ["Companies", "Prospecting", "Sales"],
    categories: ["sales", "prospecting"],
    recordType: "Companies",
    image: "https://app.attio.com/web-assets/vc-deal-flow.acc0634e99.png",
    defaultView: "Target accounts",
    attributes: [
      { label: "Account stage", kind: "status" },
      { label: "Industry", kind: "text" },
      { label: "Employees", kind: "number" },
      { label: "Buying signal", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Last activity", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Target accounts", kind: "kanban" },
      { label: "Signals detected", kind: "table" },
      { label: "Engaged accounts", kind: "table" },
      { label: "Qualified accounts", kind: "table" },
    ],
  },
  {
    id: "customer-discovery-interviews",
    emoji: "🔎",
    title: "Customer discovery interviews",
    description:
      "Find people discussing a problem, recruit the best research participants, and organize interviews, evidence, and recurring insights.",
    tags: ["Research", "Founders", "Customers"],
    categories: ["customer-research", "startups"],
    recommended: true,
    recordType: "People",
    image:
      "https://app.attio.com/web-assets/content-co-creation.6c055da5ae.png",
    defaultView: "Interview pipeline",
    attributes: [
      { label: "Interview stage", kind: "status" },
      { label: "Research topic", kind: "text" },
      { label: "Segment", kind: "text" },
      { label: "Evidence", kind: "text" },
      { label: "Interview date", kind: "date" },
      { label: "Last activity", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Interview pipeline", kind: "kanban" },
      { label: "Potential participants", kind: "table" },
      { label: "Upcoming interviews", kind: "table" },
      { label: "Insights captured", kind: "table" },
    ],
  },
  {
    id: "market-signal-monitoring",
    emoji: "📡",
    title: "Market signal monitoring",
    description:
      "Monitor public conversations for complaints, recommendations, competitor mentions, buying intent, and emerging customer needs.",
    tags: ["AI", "Research", "Opportunities"],
    categories: ["prospecting", "customer-research", "marketing"],
    recordType: "People",
    image:
      "https://app.attio.com/web-assets/content-co-creation.6c055da5ae.png",
    defaultView: "Signal inbox",
    attributes: [
      { label: "Signal status", kind: "status" },
      { label: "Signal type", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Topic", kind: "text" },
      { label: "Intent", kind: "health" },
      { label: "Detected", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Signal inbox", kind: "kanban" },
      { label: "High-intent signals", kind: "table" },
      { label: "Competitor mentions", kind: "table" },
      { label: "Saved opportunities", kind: "table" },
    ],
  },
  {
    id: "partnership-outreach",
    emoji: "🤝",
    title: "Partnership outreach",
    description:
      "Discover potential partners, preserve the original context, and manage introductions, discussions, agreements, and active relationships.",
    tags: ["Partnerships", "Relationships", "Opportunities"],
    categories: ["partnerships", "sales"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/press-outreach.7584a0eab5.png",
    defaultView: "Partnership pipeline",
    attributes: [
      { label: "Partnership stage", kind: "status" },
      { label: "Organization", kind: "text" },
      { label: "Opportunity", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Last contact", kind: "date" },
      { label: "Next step", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Partnership pipeline", kind: "kanban" },
      { label: "Potential partners", kind: "table" },
      { label: "In discussion", kind: "table" },
      { label: "Active partnerships", kind: "table" },
    ],
  },
  {
    id: "investor-relations",
    emoji: "💸",
    title: "Investor relations",
    description:
      "Research relevant investors, organize warm paths and public signals, and track every relationship through fundraising conversations.",
    tags: ["Fundraising", "Investors", "Relationships"],
    categories: ["fundraising", "startups"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/vc-deal-flow.acc0634e99.png",
    defaultView: "Fundraising pipeline",
    attributes: [
      { label: "Fundraising stage", kind: "status" },
      { label: "Fund", kind: "text" },
      { label: "Check size", kind: "money" },
      { label: "Thesis fit", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Next step", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Fundraising pipeline", kind: "kanban" },
      { label: "Target investors", kind: "table" },
      { label: "Warm introductions", kind: "table" },
      { label: "Meetings", kind: "table" },
    ],
  },
  {
    id: "recruiting-pipeline",
    emoji: "🧑‍💻",
    title: "Recruiting pipeline",
    description:
      "Discover people with relevant experience, retain the context that made them interesting, and manage outreach through offer and hire.",
    tags: ["Recruiting", "Candidates", "Pipeline"],
    categories: ["recruiting", "startups"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/recruiting.e4184c55b5.png",
    defaultView: "Candidate pipeline",
    attributes: [
      { label: "Candidate stage", kind: "status" },
      { label: "Role", kind: "text" },
      { label: "Experience", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Interview date", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Candidate pipeline", kind: "kanban" },
      { label: "Sourced candidates", kind: "table" },
      { label: "Interviews", kind: "table" },
      { label: "Offers", kind: "table" },
    ],
  },
  {
    id: "creator-pr-outreach",
    emoji: "📣",
    title: "Creator and PR outreach",
    description:
      "Find creators, journalists, and media opportunities from public conversations and manage personalized outreach through publication.",
    tags: ["Marketing", "Creators", "PR"],
    categories: ["marketing", "prospecting"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/press-outreach.7584a0eab5.png",
    defaultView: "Outreach pipeline",
    attributes: [
      { label: "Outreach stage", kind: "status" },
      { label: "Platform", kind: "text" },
      { label: "Audience", kind: "number" },
      { label: "Topic", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Campaign", kind: "text" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Outreach pipeline", kind: "kanban" },
      { label: "Potential contacts", kind: "table" },
      { label: "Replies", kind: "table" },
      { label: "Published", kind: "table" },
    ],
  },
  {
    id: "community-opportunity-pipeline",
    emoji: "💬",
    title: "Community opportunity pipeline",
    description:
      "Turn meaningful community conversations into organized relationships without losing the original discussion, context, or next action.",
    tags: ["Community", "Opportunities", "Relationships"],
    categories: ["community", "prospecting"],
    recordType: "People",
    image:
      "https://app.attio.com/web-assets/content-co-creation.6c055da5ae.png",
    defaultView: "Community pipeline",
    attributes: [
      { label: "Relationship stage", kind: "status" },
      { label: "Community", kind: "text" },
      { label: "Topic", kind: "text" },
      { label: "Intent", kind: "health" },
      { label: "Last interaction", kind: "date" },
      { label: "Follow-up", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Community pipeline", kind: "kanban" },
      { label: "New conversations", kind: "table" },
      { label: "Follow-ups due", kind: "table" },
      { label: "Converted relationships", kind: "table" },
    ],
  },
  {
    id: "customer-expansion-opportunities",
    emoji: "📈",
    title: "Customer expansion opportunities",
    description:
      "Detect and manage renewal, upsell, cross-sell, and advocacy signals across existing customer relationships.",
    tags: ["Customer Success", "Revenue", "Customers"],
    categories: ["customer-success", "sales"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/customer-success.7e4bb4de41.png",
    defaultView: "Expansion pipeline",
    attributes: [
      { label: "Expansion stage", kind: "status" },
      { label: "Current plan", kind: "text" },
      { label: "Potential value", kind: "money" },
      { label: "Expansion signal", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Renewal date", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Expansion pipeline", kind: "kanban" },
      { label: "Signals detected", kind: "table" },
      { label: "Renewals", kind: "table" },
      { label: "Expanded customers", kind: "table" },
    ],
  },
  {
    id: "customer-win-back",
    emoji: "🧲",
    title: "Customer win-back",
    description:
      "Prioritize inactive or at-risk customers, preserve churn context, and manage personalized re-engagement through reactivation.",
    tags: ["Customer Success", "Retention", "Customers"],
    categories: ["customer-success", "marketing"],
    recordType: "People",
    image: "https://app.attio.com/web-assets/customer-success.7e4bb4de41.png",
    defaultView: "Win-back pipeline",
    attributes: [
      { label: "Win-back stage", kind: "status" },
      { label: "Previous value", kind: "money" },
      { label: "Churn reason", kind: "text" },
      { label: "Re-engagement signal", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Follow-up", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Win-back pipeline", kind: "kanban" },
      { label: "At-risk customers", kind: "table" },
      { label: "Replied", kind: "table" },
      { label: "Reactivated", kind: "table" },
    ],
  },
  {
    id: "supplier-discovery",
    emoji: "📦",
    title: "Supplier discovery",
    description:
      "Find relevant suppliers and vendors, compare the evidence behind each match, and manage qualification through approval.",
    tags: ["Operations", "Suppliers", "Opportunities"],
    categories: ["operations", "prospecting"],
    recordType: "Companies",
    image:
      "https://app.attio.com/web-assets/employee-onboarding.1e0690307c.png",
    defaultView: "Supplier pipeline",
    attributes: [
      { label: "Supplier stage", kind: "status" },
      { label: "Category", kind: "text" },
      { label: "Region", kind: "text" },
      { label: "MOQ", kind: "number" },
      { label: "Commercial detail", kind: "text" },
      { label: "Last contact", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Supplier pipeline", kind: "kanban" },
      { label: "New suppliers", kind: "table" },
      { label: "Comparisons", kind: "table" },
      { label: "Approved suppliers", kind: "table" },
    ],
  },
  {
    id: "startup-relationship-network",
    emoji: "🌐",
    title: "Startup relationship network",
    description:
      "Keep founders, operators, advisors, partners, and community relationships organized across conversations and channels.",
    tags: ["Startups", "Relationships", "Community"],
    categories: ["startups", "community", "partnerships"],
    recordType: "People",
    image:
      "https://app.attio.com/web-assets/content-co-creation.6c055da5ae.png",
    defaultView: "Relationship network",
    attributes: [
      { label: "Relationship stage", kind: "status" },
      { label: "Company", kind: "text" },
      { label: "Role", kind: "text" },
      { label: "Topic", kind: "text" },
      { label: "Last interaction", kind: "date" },
      { label: "Next step", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Relationship network", kind: "kanban" },
      { label: "Founders", kind: "table" },
      { label: "Partners and advisors", kind: "table" },
      { label: "Follow-ups due", kind: "table" },
    ],
  },
  {
    id: "relationship-crm",
    emoji: "🧭",
    title: "Relationship CRM",
    description:
      "A flexible person-centered CRM for customers, partners, candidates, investors, and any relationship that matters to your team.",
    tags: ["CRM", "Relationships", "Pipeline"],
    categories: ["sales", "partnerships", "community"],
    recommended: true,
    recordType: "People",
    image: "https://app.attio.com/web-assets/customer-success.7e4bb4de41.png",
    defaultView: "Relationship pipeline",
    attributes: [
      { label: "Relationship stage", kind: "status" },
      { label: "Company", kind: "text" },
      { label: "Source", kind: "text" },
      { label: "Relationship type", kind: "text" },
      { label: "Last interaction", kind: "date" },
      { label: "Follow-up", kind: "date" },
      { label: "Owner", kind: "person" },
    ],
    views: [
      { label: "Relationship pipeline", kind: "kanban" },
      { label: "All people", kind: "table" },
      { label: "Follow-ups due", kind: "table" },
      { label: "Recently active", kind: "table" },
    ],
  },
];

const TAG_STYLES: Record<
  TemplateTag,
  { background: string; border: string; color: string }
> = {
  AI: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  CRM: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  Opportunities: { background: "#e5eeff", border: "#d6e5ff", color: "#215bc4" },
  Sales: { background: "#e5eeff", border: "#d6e5ff", color: "#215bc4" },
  Prospecting: { background: "#ddf7ff", border: "#d0eff7", color: "#056c87" },
  Founders: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  Startups: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  Agencies: { background: "#fff3cc", border: "#ffe59e", color: "#874d00" },
  B2B: { background: "#e5eeff", border: "#d6e5ff", color: "#215bc4" },
  Research: { background: "#e0fced", border: "#cbf7e1", color: "#007d53" },
  Customers: { background: "#ddf7ff", border: "#d0eff7", color: "#056c87" },
  Relationships: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  Partnerships: { background: "#feecf3", border: "#fdddea", color: "#b81c5d" },
  Fundraising: { background: "#fff3cc", border: "#ffe59e", color: "#874d00" },
  Investors: { background: "#fff3cc", border: "#ffe59e", color: "#874d00" },
  Recruiting: { background: "#ffebeb", border: "#ffdcdb", color: "#ba2525" },
  Candidates: { background: "#ffebeb", border: "#ffdcdb", color: "#ba2525" },
  Marketing: { background: "#feecf3", border: "#fdddea", color: "#b81c5d" },
  Creators: { background: "#feecf3", border: "#fdddea", color: "#b81c5d" },
  PR: { background: "#feecf3", border: "#fdddea", color: "#b81c5d" },
  Community: { background: "#ddf7ff", border: "#d0eff7", color: "#056c87" },
  "Customer Success": {
    background: "#e0fced",
    border: "#cbf7e1",
    color: "#007d53",
  },
  Retention: { background: "#e0fced", border: "#cbf7e1", color: "#007d53" },
  Revenue: { background: "#e0fced", border: "#cbf7e1", color: "#007d53" },
  Operations: { background: "#f5f0ff", border: "#e8ddfe", color: "#6238b5" },
  Suppliers: { background: "#e0fced", border: "#cbf7e1", color: "#007d53" },
  Companies: { background: "#eeeff1", border: "#e6e7ea", color: "#505155" },
  Pipeline: { background: "#eeeff1", border: "#e6e7ea", color: "#505155" },
};

function Tag({ tag }: { tag: TemplateTag }) {
  const style = TAG_STYLES[tag];

  return (
    <span
      className="inline-flex h-5 shrink-0 items-center rounded-[5px] border px-1.5 text-[12px] font-medium leading-none"
      style={{
        backgroundColor: style.background,
        borderColor: style.border,
        color: style.color,
      }}
    >
      {tag}
    </span>
  );
}

function RecordTypeBadge({ type }: { type: Template["recordType"] }) {
  const Icon = type === "People" ? UserRound : Building2;

  return (
    <span className="inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[5px] border border-[#e6e7ea] bg-white px-1.5 text-[12px] font-medium text-[#505155] shadow-[0_1px_1px_rgba(16,17,18,0.03)]">
      <Icon className="h-3 w-3 text-[#266df0]" strokeWidth={2.2} />
      {type}
    </span>
  );
}

function KeyboardKey({
  children,
  primary = false,
}: {
  children: React.ReactNode;
  primary?: boolean;
}) {
  return (
    <kbd
      className={`inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-[4px] border px-1 text-[12px] font-medium leading-none shadow-[0_1px_1px_rgba(16,17,18,0.04)] ${
        primary
          ? "border-white/25 bg-white/15 text-white"
          : "border-[#d9dade] bg-white text-[#898a8d]"
      }`}
    >
      {children}
    </kbd>
  );
}

function UseCaseRow({
  item,
  checked,
  onToggle,
}: {
  item: UseCase;
  checked: boolean;
  onToggle: () => void;
}) {
  const Icon = item.icon;

  return (
    <button
      type="button"
      onClick={onToggle}
      className="group flex h-[36px] w-full items-center justify-between rounded-[6px] px-1 text-left outline-none transition-colors hover:bg-[#f6f7f7] focus-visible:ring-2 focus-visible:ring-[#266df0]/25"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] border"
          style={{
            backgroundColor: item.iconBackground,
            borderColor: item.iconBackground,
            color: item.iconColor,
          }}
        >
          <Icon className="h-3 w-3" strokeWidth={2} />
        </span>

        <span className="truncate text-[13px] font-medium text-[#101112]">
          {item.label}
        </span>
      </span>

      <span
        aria-hidden="true"
        className={`flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-[6px] border transition-colors ${
          checked
            ? "border-[#266df0] bg-[#266df0]"
            : "border-[#d9dade] bg-white group-hover:border-[#a2a4a7]"
        }`}
      >
        {checked ? (
          <Check className="h-3 w-3 text-white" strokeWidth={2.5} />
        ) : null}
      </span>
    </button>
  );
}

function TemplateCard({
  template,
  selected,
  onSelect,
  onPreview,
}: {
  template: Template;
  selected: boolean;
  onSelect: () => void;
  onPreview: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onSelect}
      onDoubleClick={onPreview}
      className={`group relative flex min-h-[112px] w-full items-stretch rounded-[15px] border bg-white p-[10px] text-left outline-none transition-[border-color,box-shadow,background-color] focus-visible:ring-2 focus-visible:ring-[#266df0]/25 ${
        selected
          ? "border-[#cbdcff] bg-[#fbfdff] shadow-[0_0_0_1px_rgba(38,109,240,0.06)]"
          : "border-[#e6e7ea] hover:border-[#d0d2d5] hover:bg-[#fdfdfd]"
      }`}
    >
      <div className="mr-3 flex w-[120px] shrink-0 items-center justify-center overflow-hidden rounded-[8px] border border-[#e6e7ea] bg-[#fbfbfb]">
        <img
          src={template.image}
          alt=""
          className="h-full w-full object-cover"
          draggable={false}
        />
      </div>

      <div className="flex min-w-0 flex-1 flex-col py-0.5 pr-[106px]">
        <div className="text-[13px] font-medium leading-[18px] text-[#101112]">
          <span aria-hidden="true" className="mr-1">
            {template.emoji}
          </span>
          {template.title}
        </div>

        <p className="mt-0.5 line-clamp-2 max-w-[650px] text-[11.5px] font-normal leading-[16px] text-[#505155]">
          {template.description}
        </p>

        <div className="mt-auto flex min-w-0 items-center gap-1 overflow-hidden pt-2">
          {template.tags.map((tag) => (
            <Tag key={`${template.id}-${tag}`} tag={tag} />
          ))}
        </div>
      </div>

      <div className="absolute right-[12px] top-[12px]">
        <RecordTypeBadge type={template.recordType} />
      </div>
    </button>
  );
}

function AttributeIcon({ kind }: { kind: AttributeKind }) {
  const common = "h-[14px] w-[14px] text-[#505155]";

  switch (kind) {
    case "status":
      return <CircleDot className={common} strokeWidth={1.8} />;
    case "person":
      return <UserRound className={common} strokeWidth={1.8} />;
    case "money":
      return <DollarSign className={common} strokeWidth={1.8} />;
    case "health":
      return <HeartPulse className={common} strokeWidth={1.8} />;
    case "date":
      return <CalendarDays className={common} strokeWidth={1.8} />;
    case "number":
      return <FileText className={common} strokeWidth={1.8} />;
    case "text":
    default:
      return <Text className={common} strokeWidth={1.8} />;
  }
}

function ViewIcon({ kind }: { kind: ViewKind }) {
  return kind === "kanban" ? (
    <Columns3 className="h-[14px] w-[14px] text-[#505155]" strokeWidth={1.8} />
  ) : (
    <Table2 className="h-[14px] w-[14px] text-[#505155]" strokeWidth={1.8} />
  );
}

type PreviewColumn = {
  key: "name" | "status" | "value" | "when";
  label: string;
  align?: "left" | "right";
};

type PreviewRow = {
  name: string;
  status: string;
  value: string;
  when: string;
};

const PREVIEW_NAMES = {
  people: [
    "Maya Collins",
    "Daniel Weber",
    "Sofia Martinez",
    "Noah Brooks",
    "Amelia Ross",
    "Jordan Lee",
    "Priya Shah",
    "Nadia Bell",
    "Emma Clarke",
    "Lucas Meyer",
    "Olivia Hart",
    "Marcus Green",
    "Ava Lewis",
    "Leo Martin",
  ],
  companies: [
    "Passenger",
    "Gymshark",
    "Ridge",
    "HexClad",
    "Allbirds",
    "Magic Spoon",
    "Liquid Death",
    "CeraVe",
    "Northlight Packaging",
    "DHL Supply Chain",
    "BrightWorks Manufacturing",
    "Urban Outfitters",
    "Selfridges",
    "Nordlicht Home",
  ],
};

const STATUS_VALUES: Record<string, string[]> = {
  "ai-opportunity-crm": [
    "Discovered",
    "Approved",
    "Contacted",
    "Replied",
    "Qualified",
    "Call booked",
    "Customer",
  ],
  "founder-led-sales": [
    "Discovered",
    "Contacted",
    "Replied",
    "Qualified",
    "Call booked",
    "Customer",
  ],
  "agency-client-prospecting": [
    "Discovered",
    "Approved",
    "Contacted",
    "Replied",
    "Qualified",
    "Customer",
  ],
  "multi-client-opportunity-pipeline": [
    "Needs review",
    "Approved",
    "Contacted",
    "Replied",
    "Converted",
  ],
  "b2b-opportunity-pipeline": [
    "New",
    "Contacted",
    "Qualified",
    "Proposal",
    "Negotiating",
    "Won",
  ],
  "account-based-prospecting": [
    "Target",
    "Researching",
    "Engaged",
    "Qualified",
    "Customer",
  ],
  "customer-discovery-interviews": [
    "Identified",
    "Invited",
    "Booked",
    "Interviewed",
    "Synthesized",
  ],
  "market-signal-monitoring": [
    "New signal",
    "Reviewed",
    "Saved",
    "Contacted",
    "Archived",
  ],
  "partnership-outreach": [
    "Identified",
    "Contacted",
    "In discussion",
    "Agreement",
    "Active",
  ],
  "investor-relations": [
    "Researching",
    "Warm intro",
    "Contacted",
    "Meeting",
    "Due diligence",
  ],
  "recruiting-pipeline": [
    "Sourced",
    "Contacted",
    "Screening",
    "Interview",
    "Offer",
    "Hired",
  ],
  "creator-pr-outreach": [
    "Identified",
    "Contacted",
    "Replied",
    "Campaign",
    "Published",
  ],
  "community-opportunity-pipeline": [
    "Discovered",
    "Approved",
    "Engaged",
    "Replied",
    "Converted",
  ],
  "customer-expansion-opportunities": [
    "Signal found",
    "Contacted",
    "Qualified",
    "Proposal",
    "Expanded",
  ],
  "customer-win-back": [
    "At risk",
    "Re-engage",
    "Replied",
    "Offer",
    "Reactivated",
  ],
  "supplier-discovery": [
    "Sourced",
    "Reviewing",
    "Contacted",
    "Negotiating",
    "Approved",
  ],
  "startup-relationship-network": [
    "New",
    "Connected",
    "Active",
    "Follow-up",
    "Strong relationship",
  ],
  "relationship-crm": ["New", "Active", "Follow-up", "Dormant", "Closed"],
};

const VALUE_VALUES: Record<string, string[]> = {
  "ai-opportunity-crm": [
    "High intent",
    "Asked for a recommendation",
    "Comparing tools",
    "Using a workaround",
    "Budget signal",
  ],
  "founder-led-sales": [
    "CRM pain",
    "Manual follow-up",
    "Founder-led sales",
    "Call requested",
    "$29/mo fit",
  ],
  "agency-client-prospecting": [
    "Nova AI",
    "Atlas Labs",
    "Northstar",
    "Orbit Studio",
    "Kiteworks",
  ],
  "multi-client-opportunity-pipeline": [
    "Bantico",
    "Nova AI",
    "Atlas Labs",
    "Orbit Studio",
    "Kiteworks",
  ],
  "b2b-opportunity-pipeline": [
    "$5K potential",
    "$12K potential",
    "$24K potential",
    "$48K potential",
    "$72K potential",
  ],
  "account-based-prospecting": [
    "$12K ARR",
    "$24K ARR",
    "$48K ARR",
    "$72K ARR",
    "$120K ARR",
  ],
  "customer-discovery-interviews": [
    "CRM workflows",
    "Founder-led sales",
    "Customer research",
    "Agency operations",
    "Community sales",
  ],
  "market-signal-monitoring": [
    "Asked for an alternative",
    "Competitor complaint",
    "Recommendation request",
    "Budget mentioned",
    "Manual workaround",
  ],
  "partnership-outreach": [
    "Integration",
    "Co-marketing",
    "Referral",
    "Distribution",
    "Community partnership",
  ],
  "investor-relations": [
    "$100K check",
    "$250K check",
    "$500K check",
    "$1M check",
    "$2M check",
  ],
  "recruiting-pipeline": [
    "Founding engineer",
    "Product designer",
    "Growth lead",
    "Account executive",
    "Operations lead",
  ],
  "creator-pr-outreach": [
    "18K followers",
    "42K followers",
    "86K followers",
    "128K followers",
    "310K followers",
  ],
  "community-opportunity-pipeline": [
    "Founder community",
    "SaaS discussion",
    "Agency request",
    "Tool recommendation",
    "Hiring thread",
  ],
  "customer-expansion-opportunities": [
    "$1.2K expansion",
    "$2.4K expansion",
    "$4.8K expansion",
    "$7.2K expansion",
    "$12K expansion",
  ],
  "customer-win-back": [
    "$588 previous",
    "$1.2K previous",
    "$2.4K previous",
    "$4.8K previous",
    "$7.2K previous",
  ],
  "supplier-discovery": [
    "500 MOQ",
    "1,000 MOQ",
    "14-day lead time",
    "30-day lead time",
    "Net 30",
  ],
  "startup-relationship-network": [
    "Founder",
    "Operator",
    "Advisor",
    "Partner",
    "Investor",
  ],
  "relationship-crm": [
    "Customer",
    "Partner",
    "Advisor",
    "Candidate",
    "Investor",
  ],
};

function getPreviewColumns(template: Template): PreviewColumn[] {
  const firstLabel =
    template.recordType === "Companies"
      ? template.tags.includes("Suppliers")
        ? "Supplier"
        : "Company"
      : template.tags.includes("Recruiting")
        ? "Candidate"
        : template.tags.includes("Investors")
          ? "Investor"
          : template.tags.includes("Creators")
            ? "Creator"
            : template.tags.includes("Founders")
              ? "Founder"
              : "Person";

  const statusLabel = template.attributes[0]?.label || "Status";

  const valueIsMoney =
    template.tags.includes("Revenue") ||
    template.tags.includes("Fundraising") ||
    template.id === "b2b-opportunity-pipeline" ||
    template.id === "account-based-prospecting";

  const valueLabel =
    template.id === "customer-discovery-interviews"
      ? "Research focus"
      : template.id === "market-signal-monitoring"
        ? "Signal"
        : template.id === "supplier-discovery"
          ? "Commercial detail"
          : template.tags.includes("Recruiting")
            ? "Role"
            : template.tags.includes("Creators")
              ? "Audience"
              : template.tags.includes("Investors")
                ? "Check size"
                : template.tags.includes("Agencies")
                  ? "Client"
                  : valueIsMoney
                    ? "Value"
                    : template.attributes[1]?.label || "Details";

  return [
    { key: "name", label: firstLabel },
    { key: "status", label: statusLabel },
    {
      key: "value",
      label: valueLabel,
      align: valueIsMoney ? "right" : "left",
    },
    { key: "when", label: "Last activity" },
  ];
}

function getPreviewRows(template: Template): PreviewRow[] {
  const names =
    template.recordType === "Companies"
      ? PREVIEW_NAMES.companies
      : PREVIEW_NAMES.people;

  const statuses = STATUS_VALUES[template.id] || [
    "Active",
    "Pending",
    "Complete",
    "Review",
  ];

  const values = VALUE_VALUES[template.id] || [
    "Primary",
    "Secondary",
    "Standard",
    "Priority",
  ];

  const times = [
    "3 weeks ago",
    "10 days ago",
    "3 days ago",
    "5 hours ago",
    "3 days ago",
    "7 days ago",
    "6 hours ago",
    "8 days ago",
    "2 weeks ago",
    "4 hours ago",
    "Yesterday",
    "Today",
    "1 week ago",
    "2 days ago",
  ];

  return names.map((name, index) => ({
    name,
    status: statuses[index % statuses.length],
    value: values[index % values.length],
    when: times[index % times.length],
  }));
}

function getStatusStyle(status: string) {
  const normalized = status.toLowerCase();

  if (
    [
      "approved",
      "active",
      "customer",
      "converted",
      "won",
      "booked",
      "hired",
      "published",
      "agreement",
      "expanded",
      "reactivated",
      "synthesized",
      "strong relationship",
    ].some((value) => normalized.includes(value))
  ) {
    return {
      background: "#e0fced",
      border: "#cbf7e1",
      color: "#007d53",
    };
  }

  if (
    ["at risk", "archived", "dormant", "closed", "no response"].some((value) =>
      normalized.includes(value),
    )
  ) {
    return {
      background: "#ffebeb",
      border: "#ffdcdb",
      color: "#ba2525",
    };
  }

  if (
    [
      "follow-up",
      "waiting",
      "negotiating",
      "proposal",
      "meeting",
      "interview",
      "offer",
      "reviewing",
      "in discussion",
      "due diligence",
    ].some((value) => normalized.includes(value))
  ) {
    return {
      background: "#fff3cc",
      border: "#ffe59e",
      color: "#874d00",
    };
  }

  return {
    background: "#ddf7ff",
    border: "#d0eff7",
    color: "#056c87",
  };
}

function PreviewWorkspace({
  template,
  selectedViewLabel,
  onSelectedViewLabelChange,
}: {
  template: Template;
  selectedViewLabel: string;
  onSelectedViewLabelChange: (viewLabel: string) => void;
}) {
  const columns = getPreviewColumns(template);
  const rows = getPreviewRows(template);
  const RecordIcon =
    template.recordType === "Companies" ? Building2 : UserRound;

  const [viewMenuOpen, setViewMenuOpen] = useState(false);

  useEffect(() => {
    setViewMenuOpen(false);
  }, [template.id]);

  const selectedView = template.views.find(
    (view) => view.label === selectedViewLabel,
  ) ??
    template.views[0] ?? {
      label: "All records",
      kind: "table" as const,
    };

  const kanbanStatuses = Array.from(new Set(rows.map((row) => row.status)));

  function getInitials(value: string) {
    return value
      .split(/[\s@+._-]+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase();
  }

  function getAccent(index: number) {
    const palette = [
      "#266df0",
      "#00b9eb",
      "#00d17e",
      "#f5a300",
      "#fa4b94",
      "#9b69ff",
      "#ff5454",
      "#f97514",
    ];

    return palette[index % palette.length];
  }

  function getSecondaryValue(rowIndex: number) {
    const values = [
      "Marketing",
      "Sales",
      "Operations",
      "Product",
      "Customer Success",
      "Finance",
      "Partnerships",
      "Community",
    ];

    return values[rowIndex % values.length];
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[15px] border border-[#e6e7ea] bg-white">
      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[15px] leading-none">{template.emoji}</span>

          <span className="truncate text-[13px] font-medium text-[#101112]">
            {template.title}
          </span>

          <span className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border border-[#e6e7ea] bg-[#f6f7f7] px-1.5 text-[12px] font-medium text-[#505155]">
            <RecordIcon
              className="h-[13px] w-[13px] text-[#266df0]"
              strokeWidth={2}
            />
            {template.recordType}
          </span>
        </div>

        <span className="inline-flex h-[24px] items-center gap-1 rounded-[5px] border border-[#d6e5ff] bg-[#e5eeff] px-1.5 text-[12px] font-medium text-[#215bc4]">
          <Eye className="h-[13px] w-[13px]" strokeWidth={2} />
          Preview
        </span>
      </div>

      <div className="relative flex h-[52px] shrink-0 items-center border-b border-[#eeeff1] px-3.5">
        <button
          type="button"
          onClick={() => setViewMenuOpen((current) => !current)}
          aria-haspopup="menu"
          aria-expanded={viewMenuOpen}
          className="inline-flex h-[36px] items-center gap-2 rounded-[7px] border border-[#e6e7ea] bg-white px-3 text-[12px] font-medium text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#fbfbfb]"
        >
          {selectedView.kind === "kanban" ? (
            <Columns3
              className="h-[14px] w-[14px] text-[#f97514]"
              strokeWidth={2}
            />
          ) : (
            <Table2
              className="h-[14px] w-[14px] text-[#02ad6e]"
              strokeWidth={2}
            />
          )}

          {selectedView.label}

          <ChevronDown
            className="h-[13px] w-[13px] text-[#898a8d]"
            strokeWidth={1.8}
          />
        </button>

        {viewMenuOpen ? (
          <div
            role="menu"
            className="absolute left-3 top-[41px] z-20 min-w-[224px] rounded-[10px] border border-[#e6e7ea] bg-white p-1 shadow-[0_10px_28px_rgba(16,17,18,0.12)]"
          >
            {template.views.map((view) => (
              <button
                key={`${template.id}-${view.label}`}
                type="button"
                role="menuitem"
                onClick={() => {
                  onSelectedViewLabelChange(view.label);
                  setViewMenuOpen(false);
                }}
                className={[
                  "flex h-[36px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] text-[#303236] hover:bg-[#f6f7f7]",
                  selectedView.label === view.label
                    ? "bg-[#f6f7f7] font-medium"
                    : "",
                ].join(" ")}
              >
                <span
                  className={[
                    "flex h-[17px] w-[17px] items-center justify-center rounded-[4px]",
                    view.kind === "kanban"
                      ? "bg-[#fff3cc] text-[#cf8300]"
                      : "bg-[#e0fced] text-[#02ad6e]",
                  ].join(" ")}
                >
                  {view.kind === "kanban" ? (
                    <Columns3 className="h-[13px] w-[13px]" strokeWidth={2} />
                  ) : (
                    <Table2 className="h-[13px] w-[13px]" strokeWidth={2} />
                  )}
                </span>

                <span className="min-w-0 flex-1 truncate">{view.label}</span>

                {selectedView.label === view.label ? (
                  <Check
                    className="h-[13px] w-[13px] text-[#266df0]"
                    strokeWidth={2}
                  />
                ) : null}
              </button>
            ))}
          </div>
        ) : null}
      </div>

      {selectedView.kind === "kanban" ? (
        <div className="min-h-0 flex-1 overflow-auto bg-white [scrollbar-color:rgba(16,17,18,0.18)_transparent] [scrollbar-width:thin]">
          <div
            className="grid min-w-max"
            style={{
              gridTemplateColumns: `repeat(${Math.max(
                kanbanStatuses.length,
                1,
              )}, 228px)`,
            }}
          >
            {kanbanStatuses.map((status, statusIndex) => {
              const baseRows = rows.filter((row) => row.status === status);

              const statusRows =
                baseRows.length >= 2
                  ? baseRows
                  : [
                      ...baseRows,
                      ...rows
                        .filter((row) => row.status !== status)
                        .slice(0, 3 - baseRows.length),
                    ];

              return (
                <section
                  key={`${template.id}-${selectedView.label}-${status}`}
                  className="min-h-[545px] border-r border-[#eeeff1] bg-white last:border-r-0"
                >
                  <div className="flex h-[46px] items-center justify-between border-b border-[#eeeff1] px-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-[10px] w-[10px] shrink-0 rounded-full"
                        style={{ background: getAccent(statusIndex + 4) }}
                      />

                      <span className="truncate text-[12px] font-semibold text-[#303236]">
                        {status}
                      </span>

                      <span className="inline-flex h-[20px] min-w-[20px] items-center justify-center rounded-full bg-[#f1f2f3] px-1 text-[10px] font-medium text-[#898a8d]">
                        {statusRows.length}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 text-[#898a8d]">
                      <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                      <span className="text-[13px] leading-none">⋮</span>
                    </div>
                  </div>

                  <div className="space-y-2.5 p-3">
                    {statusRows.map((row, rowIndex) => (
                      <article
                        key={`${template.id}-${status}-${row.name}-${rowIndex}`}
                        className="rounded-[10px] border border-[#e6e7ea] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(16,17,18,0.035)]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full text-[9px] font-semibold text-white"
                            style={{
                              background: getAccent(statusIndex + rowIndex),
                            }}
                          >
                            {getInitials(row.name)}
                          </span>

                          <span className="truncate text-[12px] font-medium text-[#303236]">
                            {row.name}
                          </span>
                        </div>

                        <div className="mt-3 space-y-2.5">
                          <div className="flex items-center gap-2">
                            <UserRound
                              className="h-[13px] w-[13px] shrink-0 text-[#898a8d]"
                              strokeWidth={1.7}
                            />
                            <span
                              className="inline-flex max-w-[164px] items-center rounded-[5px] border px-1.5 py-[1px] text-[10px] font-medium"
                              style={getStatusStyle(row.status)}
                            >
                              <span className="truncate">{row.status}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <Users
                              className="h-[13px] w-[13px] shrink-0 text-[#898a8d]"
                              strokeWidth={1.7}
                            />
                            <span className="inline-flex max-w-[164px] items-center rounded-[5px] border border-[#d6e5ff] bg-[#e5eeff] px-1.5 py-[1px] text-[10px] font-medium text-[#215bc4]">
                              <span className="truncate">
                                {getSecondaryValue(rowIndex + statusIndex)}
                              </span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            <CircleDot
                              className="h-[13px] w-[13px] shrink-0 text-[#898a8d]"
                              strokeWidth={1.7}
                            />
                            <span className="inline-flex max-w-[164px] items-center rounded-[5px] border border-[#e6e7ea] bg-[#f6f7f7] px-1.5 py-[1px] text-[10px] font-medium text-[#505155]">
                              <span className="truncate">{row.value}</span>
                            </span>
                          </div>

                          <div className="flex items-center gap-2 text-[12px] text-[#303236]">
                            <CalendarDays
                              className="h-[13px] w-[13px] shrink-0 text-[#898a8d]"
                              strokeWidth={1.7}
                            />
                            <span>{row.when}</span>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center justify-between border-t border-[#f1f2f3] pt-2.5 text-[10px] text-[#898a8d]">
                          <div className="flex items-center gap-2.5">
                            <span className="flex items-center gap-1">
                              <FileText
                                className="h-[10px] w-[10px]"
                                strokeWidth={1.7}
                              />
                              {rowIndex % 4}
                            </span>

                            <span className="flex items-center gap-1">
                              <Users
                                className="h-[10px] w-[10px]"
                                strokeWidth={1.7}
                              />
                              {(rowIndex + 2) % 7}
                            </span>
                          </div>

                          <span>{rowIndex + 3}d</span>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto [scrollbar-color:rgba(16,17,18,0.18)_transparent] [scrollbar-width:thin]">
          <table className="w-full min-w-[700px] table-fixed border-collapse text-left">
            <thead className="sticky top-0 z-[1] bg-white">
              <tr>
                <th className="h-[38px] w-[38px] border-b border-r border-[#eeeff1] px-2">
                  <span className="block h-[14px] w-[14px] rounded-[5px] border border-[#d9dade] bg-white" />
                </th>

                {columns.map((column) => (
                  <th
                    key={column.key}
                    className={[
                      "h-[38px] border-b border-r border-[#eeeff1] px-2 text-[12px] font-medium text-[#505155] last:border-r-0",
                      column.align === "right" ? "text-right" : "text-left",
                    ].join(" ")}
                  >
                    {column.label}
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {rows.map((row, rowIndex) => (
                <tr
                  key={`${template.id}-${row.name}-${rowIndex}`}
                  className="group hover:bg-[#fbfbfb]"
                >
                  <td className="h-[36px] border-b border-r border-[#eeeff1] px-2">
                    <span className="block h-[14px] w-[14px] rounded-[5px] border border-[#d9dade] bg-white" />
                  </td>

                  {columns.map((column) => {
                    const value = row[column.key];

                    return (
                      <td
                        key={`${row.name}-${column.key}`}
                        className={[
                          "h-[36px] truncate border-b border-r border-[#eeeff1] px-2 text-[12px] text-[#303236] last:border-r-0",
                          column.align === "right"
                            ? "text-right tabular-nums"
                            : "text-left",
                        ].join(" ")}
                      >
                        {column.key === "name" ? (
                          <span className="flex min-w-0 items-center gap-2">
                            <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full bg-[#266df0] text-[9px] font-semibold text-white">
                              {getInitials(value)}
                            </span>
                            <span className="truncate font-medium">
                              {value}
                            </span>
                          </span>
                        ) : column.key === "status" ? (
                          <span
                            className="inline-flex h-[21px] max-w-full items-center rounded-[5px] border px-1.5 text-[12px] font-medium"
                            style={getStatusStyle(value)}
                          >
                            <span className="truncate">{value}</span>
                          </span>
                        ) : (
                          value
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PreviewDetails({ template }: { template: Template }) {
  return (
    <aside className="min-h-0 overflow-y-auto border-l border-[#eeeff1] bg-white px-4 py-4 [scrollbar-color:rgba(16,17,18,0.18)_transparent] [scrollbar-width:thin]">
      <div className="flex items-center gap-2">
        <span className="text-[15px] leading-none">{template.emoji}</span>

        <h3 className="text-[15px] font-semibold text-[#101112]">
          {template.title}
        </h3>
      </div>

      <p className="mt-2 text-[12px] leading-[17px] text-[#505155]">
        {template.description}
      </p>

      <div className="my-5 h-px bg-[#eeeff1]" />

      <div className="text-[12px] font-medium uppercase tracking-[0.03em] text-[#898a8d]">
        Attributes
      </div>

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5">
        {template.attributes.map((attribute) => (
          <div
            key={`${template.id}-${attribute.label}`}
            className="flex min-w-0 items-center gap-1.5"
          >
            <AttributeIcon kind={attribute.kind} />

            <span className="truncate text-[11px] text-[#505155]">
              {attribute.label}
            </span>
          </div>
        ))}
      </div>

      <div className="mt-5 text-[12px] font-medium uppercase tracking-[0.03em] text-[#898a8d]">
        Views
      </div>

      <div className="mt-2 space-y-2">
        {template.views.map((view) => (
          <div
            key={`${template.id}-${view.label}`}
            className="flex min-w-0 items-center gap-2"
          >
            <span
              className={[
                "flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-[3px]",
                view.kind === "kanban"
                  ? "bg-[#fff3cc] text-[#cf8300]"
                  : "bg-[#e0fced] text-[#02ad6e]",
              ].join(" ")}
            >
              <ViewIcon kind={view.kind} />
            </span>

            <span className="truncate text-[11px] text-[#505155]">
              {view.label}
            </span>
          </div>
        ))}
      </div>
    </aside>
  );
}

function PreviewScreen({
  template,
  selectedViewLabel,
  onSelectedViewLabelChange,
}: {
  template: Template;
  selectedViewLabel: string;
  onSelectedViewLabelChange: (viewLabel: string) => void;
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_320px] bg-white max-[850px]:grid-cols-1">
      <div className="min-h-0 bg-[#fbfbfb] p-4 max-[850px]:hidden">
        <PreviewWorkspace
          template={template}
          selectedViewLabel={selectedViewLabel}
          onSelectedViewLabelChange={onSelectedViewLabelChange}
        />
      </div>

      <PreviewDetails template={template} />
    </div>
  );
}

export default function TemplateLibraryModal({
  open = true,
  onClose,
  onStartFromScratch,
  onUseTemplate,
  onPreviewTemplate,
}: TemplateLibraryModalProps) {
  const router = useRouter();
  const [screen, setScreen] = useState<"library" | "preview">("library");
  const [query, setQuery] = useState("");
  const [enabledUseCases, setEnabledUseCases] = useState<Set<string>>(
    () => new Set(USE_CASES.map((item) => item.id)),
  );
  const [selectedId, setSelectedId] = useState("ai-opportunity-crm");
  const [portalReady, setPortalReady] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);

  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    if (!open) {
      setScreen("library");
      setQuery("");
    }
  }, [open]);

  const visibleTemplates = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    const allCategoriesEnabled = enabledUseCases.size === USE_CASES.length;

    return TEMPLATES.filter((template) => {
      const matchesUseCase =
        allCategoriesEnabled ||
        (enabledUseCases.has("recommended") && template.recommended === true) ||
        template.categories.some((category) => enabledUseCases.has(category));

      const haystack = [
        template.title,
        template.description,
        template.recordType,
        ...template.tags,
        ...template.categories,
      ]
        .join(" ")
        .toLowerCase();

      return (
        matchesUseCase &&
        (!normalizedQuery || haystack.includes(normalizedQuery))
      );
    });
  }, [enabledUseCases, query]);

  const selectedTemplate =
    TEMPLATES.find((template) => template.id === selectedId) ??
    visibleTemplates[0] ??
    TEMPLATES[0];

  const [selectedViewLabel, setSelectedViewLabel] = useState(
    selectedTemplate.defaultView ||
      selectedTemplate.views[0]?.label ||
      "All records",
  );

  useEffect(() => {
    setSelectedViewLabel(
      selectedTemplate.defaultView ||
        selectedTemplate.views[0]?.label ||
        "All records",
    );
  }, [selectedTemplate.id]);

  useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const frame = window.requestAnimationFrame(() => {
      if (screen === "library") {
        searchInputRef.current?.focus();
      }
    });

    return () => {
      window.cancelAnimationFrame(frame);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, screen]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();

        if (screen === "preview") {
          setScreen("library");
          return;
        }

        onClose?.();
        return;
      }

      if (screen === "preview") {
        if (event.key === "Enter") {
          event.preventDefault();
          void handleUseTemplate();
        }
        return;
      }

      if (!visibleTemplates.length) return;

      const currentIndex = Math.max(
        0,
        visibleTemplates.findIndex(
          (template) => template.id === selectedTemplate.id,
        ),
      );

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const next =
          visibleTemplates[
            Math.min(currentIndex + 1, visibleTemplates.length - 1)
          ];

        setSelectedId(next.id);

        document
          .getElementById(`template-${next.id}`)
          ?.scrollIntoView({ block: "nearest" });
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        const previous = visibleTemplates[Math.max(currentIndex - 1, 0)];

        setSelectedId(previous.id);

        document
          .getElementById(`template-${previous.id}`)
          ?.scrollIntoView({ block: "nearest" });
      }

      if (
        event.key === "Enter" &&
        document.activeElement === searchInputRef.current
      ) {
        event.preventDefault();
        setScreen("preview");
      }
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    onClose,
    onPreviewTemplate,
    onUseTemplate,
    open,
    screen,
    savingTemplate,
    selectedTemplate,
    selectedViewLabel,
    visibleTemplates,
  ]);

  useEffect(() => {
    if (!visibleTemplates.some((template) => template.id === selectedId)) {
      setSelectedId(visibleTemplates[0]?.id ?? TEMPLATES[0].id);
    }
  }, [selectedId, visibleTemplates]);

  if (!open || !portalReady) return null;

  function toggleUseCase(id: string) {
    setEnabledUseCases((current) => {
      const next = new Set(current);

      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }

      return next;
    });
  }

  async function handleUseTemplate() {
    if (savingTemplate) return;

    const authUid = String(auth.currentUser?.uid || "").trim();

    if (!authUid) {
      console.error("Cannot create list: no authenticated Firebase user.");
      return;
    }

    /*
      Existing users may not have a workspace membership yet.
      Until a workspace is selected, bootstrap a personal workspace
      using the authenticated UID as its stable workspace ID.
    */
    const workspaceId = resolveWorkspaceIdWithoutProvider(authUid);

    const templateToCreate: Template = {
      ...selectedTemplate,
      defaultView: selectedTemplate.views.some(
        (view) => view.label === selectedViewLabel,
      )
        ? selectedViewLabel
        : selectedTemplate.defaultView ||
          selectedTemplate.views[0]?.label ||
          "All records",
    };

    // Always create a genuinely new list instead of overwriting the
    // previous list created from the same template.
    const listId = `${templateToCreate.id}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const statusValues = STATUS_VALUES[templateToCreate.id] || [];

    const workspaceRef = doc(db, "workspaces", workspaceId);

    const workspaceMemberRef = doc(
      db,
      "workspaces",
      workspaceId,
      "members",
      authUid,
    );

    const userMembershipRef = doc(
      db,
      "users",
      authUid,
      "workspaceMemberships",
      workspaceId,
    );

    const listRef = doc(db, "workspaces", workspaceId, "Lists", listId);

    setSavingTemplate(true);

    try {
      const batch = writeBatch(db);

      /*
        merge-style writes are not available on batch.set by default,
        so pass { merge: true } for safe repeated template usage.
      */
      batch.set(
        workspaceRef,
        {
          id: workspaceId,
          name: "Bantico workspace",
          ownerUid: authUid,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(
        workspaceMemberRef,
        {
          userId: authUid,
          role: "owner",
          accessScope: "all_projects",
          projectIds: [],
          active: true,
          updatedAt: serverTimestamp(),
          joinedAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(
        userMembershipRef,
        {
          workspaceId,
          role: "owner",
          accessScope: "all_projects",
          projectIds: [],
          active: true,
          default: true,
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(
        listRef,
        {
          id: listId,
          templateId: templateToCreate.id,
          emoji: templateToCreate.emoji,
          title: templateToCreate.title,
          description: templateToCreate.description,
          tags: templateToCreate.tags,
          categories: templateToCreate.categories,
          recommended: templateToCreate.recommended === true,
          recordType: templateToCreate.recordType,
          image: templateToCreate.image,
          previewImage: templateToCreate.previewImage || null,

          defaultView: templateToCreate.defaultView,
          activeView: templateToCreate.defaultView,
          attributes: templateToCreate.attributes,
          views: templateToCreate.views,
          stages: statusValues,

          workspaceId,
          createdBy: authUid,
          createdFrom: "template-library",
          updatedAt: serverTimestamp(),
          createdAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();

      persistWorkspaceSelection(workspaceId, authUid);

      const callback = onUseTemplate || onPreviewTemplate;

      callback?.(templateToCreate);
      onClose?.();

      router.push(
        `/lists/${encodeURIComponent(listId)}?workspaceId=${encodeURIComponent(
          workspaceId,
        )}`,
      );
    } catch (error) {
      console.error("Failed to create list from template:", error);
    } finally {
      setSavingTemplate(false);
    }
  }
  return createPortal(
    <div
      className="fixed inset-0 z-[10000]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, sans-serif",
      }}
    >
      <button
        type="button"
        aria-label="Close templates"
        onMouseDown={() => onClose?.()}
        className="absolute inset-0 z-0 cursor-default bg-black/[0.08]"
      />

      <div className="pointer-events-none relative z-10 flex h-full w-full items-center justify-center px-[18px] py-[18px]">
        <section
          role="dialog"
          aria-modal="true"
          aria-label={
            screen === "preview" ? selectedTemplate.title : "Templates"
          }
          className="pointer-events-auto relative isolate h-[min(760px,calc(100dvh-36px))] w-[min(1240px,calc(100vw-36px))] overflow-hidden rounded-[18px] border border-[#e2e3e5] bg-white p-[3px] text-[#101112] opacity-100 shadow-[0_18px_88px_-4px_rgba(28,40,64,0.18),0_8px_28px_-6px_rgba(28,40,64,0.12),0_0_1px_rgba(28,40,64,0.16)]"
          style={{
            borderRadius: "18px",
            clipPath: "inset(0 round 18px)",
            overflow: "hidden",
            backgroundColor: "#ffffff",
            opacity: 1,
            filter: "none",
            backdropFilter: "none",
            WebkitBackdropFilter: "none",
          }}
          onMouseDown={(event) => event.stopPropagation()}
        >
          <div
            className="flex h-full min-h-0 w-full flex-col overflow-hidden rounded-[15px] bg-white"
            style={{
              borderRadius: "15px",
              clipPath: "inset(0 round 15px)",
              overflow: "hidden",
            }}
          >
            <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#eeeff1] px-[12px]">
              <div className="flex min-w-0 items-center">
                {screen === "preview" ? (
                  <button
                    type="button"
                    aria-label="Back to templates"
                    onClick={() => setScreen("library")}
                    className="mr-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[#898a8d] outline-none transition-colors hover:bg-[#f1f2f3] hover:text-[#101112] focus-visible:ring-2 focus-visible:ring-[#266df0]/25"
                  >
                    <ArrowLeft
                      className="h-[14px] w-[14px]"
                      strokeWidth={1.8}
                    />
                  </button>
                ) : null}

                <div className="flex min-w-0 items-center text-[13px] font-medium text-[#101112]">
                  <button
                    type="button"
                    onClick={() => setScreen("library")}
                    className={
                      screen === "preview"
                        ? "rounded-[5px] px-1.5 py-1 text-[#505155] hover:bg-[#f1f2f3]"
                        : "px-1.5 py-1"
                    }
                  >
                    Templates
                  </button>

                  {screen === "preview" ? (
                    <>
                      <span
                        aria-hidden="true"
                        className="mx-1 h-4 w-px bg-[#e6e7ea]"
                      />
                      <span className="max-w-[420px] truncate px-1.5 py-1">
                        {selectedTemplate.title}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>

              <button
                type="button"
                aria-label="Close"
                onClick={onClose}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] text-[#898a8d] outline-none transition-colors hover:bg-[#f1f2f3] hover:text-[#101112] focus-visible:ring-2 focus-visible:ring-[#266df0]/25"
              >
                <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
              </button>
            </header>

            {screen === "library" ? (
              <>
                <div className="grid min-h-0 flex-1 grid-cols-[232px_minmax(0,1fr)] max-[760px]:grid-cols-1">
                  <aside className="min-h-0 border-r border-[#eeeff1] bg-white max-[760px]:hidden">
                    <div className="h-full overflow-y-auto px-[14px] py-[12px] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                      <div className="mb-2 text-[12px] font-medium uppercase tracking-[0.02em] text-[#898a8d]">
                        Use cases
                      </div>

                      <div className="space-y-0.5">
                        {USE_CASES.map((item) => (
                          <UseCaseRow
                            key={item.id}
                            item={item}
                            checked={enabledUseCases.has(item.id)}
                            onToggle={() => toggleUseCase(item.id)}
                          />
                        ))}
                      </div>
                    </div>
                  </aside>

                  <main className="relative flex min-h-0 min-w-0 flex-col bg-white">
                    <div className="flex h-[66px] shrink-0 items-center border-b border-[#eeeff1] px-[16px]">
                      <input
                        ref={searchInputRef}
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search templates..."
                        autoComplete="off"
                        spellCheck={false}
                        className="h-10 w-full border-0 bg-transparent px-0 text-[15px] font-normal text-[#101112] outline-none placeholder:text-[#898a8d]"
                      />
                    </div>

                    <div className="min-h-0 flex-1 overflow-y-auto px-[14px] pb-[56px] pt-[14px] [scrollbar-color:rgba(16,17,18,0.2)_transparent] [scrollbar-width:thin]">
                      <div
                        role="listbox"
                        aria-label="Template results"
                        className="space-y-3"
                      >
                        {visibleTemplates.map((template) => (
                          <div id={`template-${template.id}`} key={template.id}>
                            <TemplateCard
                              template={template}
                              selected={template.id === selectedTemplate.id}
                              onSelect={() => setSelectedId(template.id)}
                              onPreview={() => {
                                setSelectedId(template.id);
                                setScreen("preview");
                              }}
                            />
                          </div>
                        ))}

                        {visibleTemplates.length === 0 ? (
                          <div className="flex h-[260px] flex-col items-center justify-center text-center">
                            <div className="text-[13px] font-medium text-[#101112]">
                              No templates found
                            </div>

                            <div className="mt-1 text-[12px] text-[#898a8d]">
                              Try another search or enable more use cases.
                            </div>
                          </div>
                        ) : null}
                      </div>
                    </div>

                    <footer className="absolute inset-x-0 bottom-0 flex h-[46px] items-center justify-between border-t border-[#eeeff1] bg-white/95 px-[12px] backdrop-blur-sm">
                      <div className="flex items-center gap-2 text-[11px] text-[#898a8d]">
                        <span className="flex gap-1">
                          <KeyboardKey>
                            <ArrowUp className="h-3 w-3" strokeWidth={1.8} />
                          </KeyboardKey>

                          <KeyboardKey>
                            <ArrowDown className="h-3 w-3" strokeWidth={1.8} />
                          </KeyboardKey>
                        </span>

                        <span>Navigate</span>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={onStartFromScratch}
                          className="inline-flex h-8 items-center rounded-[6px] border border-[#d9dade] bg-white px-3.5 text-[13px] font-medium text-[#101112] shadow-[0_1px_2px_rgba(16,17,18,0.04)] outline-none transition-colors hover:bg-[#f6f7f7] focus-visible:ring-2 focus-visible:ring-[#266df0]/25"
                        >
                          Start from scratch
                        </button>

                        <button
                          type="button"
                          disabled={!visibleTemplates.length}
                          onClick={() => setScreen("preview")}
                          className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#266df0] bg-[#266df0] px-3.5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] outline-none transition-colors hover:border-[#215bc4] hover:bg-[#215bc4] focus-visible:ring-2 focus-visible:ring-[#266df0]/30 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Preview template
                          <KeyboardKey primary>
                            <CornerDownLeft
                              className="h-3 w-3"
                              strokeWidth={1.8}
                            />
                          </KeyboardKey>
                        </button>
                      </div>
                    </footer>
                  </main>
                </div>
              </>
            ) : (
              <>
                <PreviewScreen
                  template={selectedTemplate}
                  selectedViewLabel={selectedViewLabel}
                  onSelectedViewLabelChange={setSelectedViewLabel}
                />

                <footer className="flex h-[46px] shrink-0 items-center justify-end border-t border-[#eeeff1] bg-white px-[12px]">
                  <button
                    type="button"
                    disabled={savingTemplate}
                    onClick={handleUseTemplate}
                    className="inline-flex h-8 items-center gap-2 rounded-[6px] border border-[#266df0] bg-[#266df0] px-3.5 text-[13px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] outline-none transition-colors hover:border-[#215bc4] hover:bg-[#215bc4] focus-visible:ring-2 focus-visible:ring-[#266df0]/30 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {savingTemplate ? "Creating template..." : "Use template"}

                    <KeyboardKey primary>
                      <CornerDownLeft className="h-3 w-3" strokeWidth={1.8} />
                    </KeyboardKey>
                  </button>
                </footer>
              </>
            )}
          </div>
        </section>
      </div>
    </div>,
    document.body,
  );
}