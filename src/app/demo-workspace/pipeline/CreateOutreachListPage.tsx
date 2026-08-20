"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  BadgeCheck,
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  Circle,
  CircleDashed,
  DollarSign,
  Globe2,
  Handshake,
  Heart,
  Landmark,
  Mail,
  Megaphone,
  MessageCircle,
  Newspaper,
  PenTool,
  Plus,
  Rocket,
  Search,
  Send,
  Settings2,
  TrendingUp,
  UserCheck,
  Users,
  UserRound,
  XCircle,
  type LucideIcon,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";


type StageGroup = "progress" | "done";

type StageIconKey =
  | "new"
  | "contacted"
  | "replied"
  | "interested"
  | "qualified"
  | "customer"
  | "unqualified"
  | "circle";

type PipelineStage = {
  id?: string;
  name: string;
  dot: string;
  icon?: StageIconKey;
  description?: string;
  group?: StageGroup;
  locked?: boolean;
};

const DEFAULT_SETTINGS_STAGES: PipelineStage[] = [
  {
    id: "new",
    name: "New",
    dot: "#A8A8A8",
    icon: "new",
    description: "A new relationship or opportunity.",
    group: "progress",
  },
  {
    id: "contacted",
    name: "Contacted",
    dot: "#8D8D8D",
    icon: "contacted",
    description: "You have reached out to this person.",
    group: "progress",
  },
  {
    id: "replied",
    name: "Replied",
    dot: "#4F9BE8",
    icon: "replied",
    description: "The person has replied to your outreach.",
    group: "progress",
  },
  {
    id: "interested",
    name: "Interested",
    dot: "#F0A23A",
    icon: "interested",
    description: "They have shown clear interest.",
    group: "progress",
  },
  {
    id: "qualified",
    name: "Qualified",
    dot: "#43A95F",
    icon: "qualified",
    description: "This relationship is a strong fit.",
    group: "progress",
  },
  {
    id: "customer",
    name: "Customer",
    dot: "#4F9BE8",
    icon: "customer",
    description: "The relationship converted into a customer.",
    group: "done",
    locked: true,
  },
  {
    id: "unqualified",
    name: "Unqualified",
    dot: "#E45745",
    icon: "unqualified",
    description: "This relationship is not a fit right now.",
    group: "done",
    locked: true,
  },
];

const STAGE_ICON_MAP: Record<StageIconKey, LucideIcon> = {
  new: CircleDashed,
  contacted: Send,
  replied: MessageCircle,
  interested: Heart,
  qualified: BadgeCheck,
  customer: UserCheck,
  unqualified: XCircle,
  circle: Circle,
};

function PipelineStageIcon({
  stage,
  className = "h-[14px] w-[14px]",
}: {
  stage: PipelineStage;
  className?: string;
}) {
  const Icon = STAGE_ICON_MAP[stage.icon || "circle"];

  return (
    <Icon
      className={className}
      strokeWidth={1.9}
      style={{ color: stage.dot || "#A8A8A8" }}
    />
  );
}


type OutreachTemplate = {
  id: string;
  emoji: string;
  name: string;
  description: string;
  useCases: string[];
  tags: string[];
  stages: PipelineStage[];
  previewCards: string[][];
  previewImage: string;
};


const LIGHTFIELD_COLORS = {
  purple: {
    backgroundColor: "#F0E8FF",
    borderColor: "transparent",
    color: "#7B3FC3",
  },
  pink: {
    backgroundColor: "#FCE7F3",
    borderColor: "transparent",
    color: "#A33A78",
  },
  cherry: {
    backgroundColor: "#FBE6EB",
    borderColor: "transparent",
    color: "#A33A59",
  },
  red: {
    backgroundColor: "#FDE9E5",
    borderColor: "transparent",
    color: "#B04735",
  },
  vermilion: {
    backgroundColor: "#FCE9DF",
    borderColor: "transparent",
    color: "#B2552A",
  },
  orange: {
    backgroundColor: "#FCECDC",
    borderColor: "transparent",
    color: "#A45A08",
  },
  amber: {
    backgroundColor: "#FFF0D5",
    borderColor: "transparent",
    color: "#9A6200",
  },
  yellow: {
    backgroundColor: "#FFF7C9",
    borderColor: "transparent",
    color: "#7B7100",
  },
  lime: {
    backgroundColor: "#EAF7CF",
    borderColor: "transparent",
    color: "#5F7F16",
  },
  shamrock: {
    backgroundColor: "#DFF6DE",
    borderColor: "transparent",
    color: "#2F7D3A",
  },
  green: {
    backgroundColor: "#DDF7E7",
    borderColor: "transparent",
    color: "#18783A",
  },
  teal: {
    backgroundColor: "#D9F7F2",
    borderColor: "transparent",
    color: "#167A72",
  },
  mint: {
    backgroundColor: "#D9FAED",
    borderColor: "transparent",
    color: "#1E8262",
  },
  turquoise: {
    backgroundColor: "#DDF8FA",
    borderColor: "transparent",
    color: "#147C89",
  },
  sky: {
    backgroundColor: "#E2F4FB",
    borderColor: "transparent",
    color: "#176F91",
  },
  blue: {
    backgroundColor: "#E2F2FB",
    borderColor: "transparent",
    color: "#1768AE",
  },
  indigo: {
    backgroundColor: "#E8F0FB",
    borderColor: "transparent",
    color: "#315FA8",
  },
  sapphire: {
    backgroundColor: "#E9F0FB",
    borderColor: "transparent",
    color: "#425DB7",
  },
  violet: {
    backgroundColor: "#EEEAFF",
    borderColor: "transparent",
    color: "#6652C7",
  },
  grape: {
    backgroundColor: "#F0EAFB",
    borderColor: "transparent",
    color: "#6546A8",
  },
  neutral: {
    backgroundColor: "#F1F1F3",
    borderColor: "transparent",
    color: "#66686C",
  },
} as const;

const PILL_PALETTE = [
  LIGHTFIELD_COLORS.purple,
  LIGHTFIELD_COLORS.pink,
  LIGHTFIELD_COLORS.cherry,
  LIGHTFIELD_COLORS.red,
  LIGHTFIELD_COLORS.vermilion,
  LIGHTFIELD_COLORS.orange,
  LIGHTFIELD_COLORS.amber,
  LIGHTFIELD_COLORS.yellow,
  LIGHTFIELD_COLORS.lime,
  LIGHTFIELD_COLORS.shamrock,
  LIGHTFIELD_COLORS.green,
  LIGHTFIELD_COLORS.teal,
  LIGHTFIELD_COLORS.mint,
  LIGHTFIELD_COLORS.turquoise,
  LIGHTFIELD_COLORS.sky,
  LIGHTFIELD_COLORS.blue,
  LIGHTFIELD_COLORS.indigo,
  LIGHTFIELD_COLORS.sapphire,
  LIGHTFIELD_COLORS.violet,
  LIGHTFIELD_COLORS.grape,
] as const;

const PILL_STYLES_BY_LABEL: Record<string, React.CSSProperties> = {
  "Professional Services": LIGHTFIELD_COLORS.purple,
  CRM: LIGHTFIELD_COLORS.purple,
  Fundraising: LIGHTFIELD_COLORS.violet,
  Startups: LIGHTFIELD_COLORS.grape,

  "Business Services": LIGHTFIELD_COLORS.indigo,
  Jewelry: LIGHTFIELD_COLORS.sapphire,
  Supplements: LIGHTFIELD_COLORS.teal,
  Packaging: LIGHTFIELD_COLORS.turquoise,
  Advertising: LIGHTFIELD_COLORS.sky,
  HR: LIGHTFIELD_COLORS.blue,
  VC: LIGHTFIELD_COLORS.indigo,
  LinkedIn: LIGHTFIELD_COLORS.blue,
  "Venture Capital": LIGHTFIELD_COLORS.sapphire,

  Software: LIGHTFIELD_COLORS.blue,
  Retail: LIGHTFIELD_COLORS.teal,
  "Consumer Packaged Goods": LIGHTFIELD_COLORS.mint,
  "Aviation Services": LIGHTFIELD_COLORS.sky,
  "Marketing Services": LIGHTFIELD_COLORS.turquoise,
  "Sales Technology": LIGHTFIELD_COLORS.indigo,
  Marketing: LIGHTFIELD_COLORS.blue,
  Operations: LIGHTFIELD_COLORS.teal,
  Other: LIGHTFIELD_COLORS.neutral,

  "Sales Automation": LIGHTFIELD_COLORS.cherry,
  "Personal Care": LIGHTFIELD_COLORS.pink,
  Fashion: LIGHTFIELD_COLORS.cherry,
  Skincare: LIGHTFIELD_COLORS.pink,
  "Food And Beverage": LIGHTFIELD_COLORS.vermilion,
  Hospitality: LIGHTFIELD_COLORS.orange,
  Analytics: LIGHTFIELD_COLORS.red,
  Sales: LIGHTFIELD_COLORS.cherry,
  Recruiting: LIGHTFIELD_COLORS.vermilion,
  Referral: LIGHTFIELD_COLORS.pink,
  High: LIGHTFIELD_COLORS.purple,

  Beauty: LIGHTFIELD_COLORS.green,
  "E-commerce": LIGHTFIELD_COLORS.mint,
  "Customer Success": LIGHTFIELD_COLORS.shamrock,
  Partnerships: LIGHTFIELD_COLORS.green,
  Website: LIGHTFIELD_COLORS.teal,
  Low: LIGHTFIELD_COLORS.green,

  "Artificial Intelligence": LIGHTFIELD_COLORS.orange,
  "Manufacturing (craft/ceramics)": LIGHTFIELD_COLORS.amber,
  "Financial Technology": LIGHTFIELD_COLORS.orange,
  Investing: LIGHTFIELD_COLORS.amber,
  Finance: LIGHTFIELD_COLORS.yellow,
  PR: LIGHTFIELD_COLORS.orange,
  "Cold Outreach": LIGHTFIELD_COLORS.vermilion,
  Email: LIGHTFIELD_COLORS.amber,

  Cosmetics: LIGHTFIELD_COLORS.lime,
  "Luxury Goods": LIGHTFIELD_COLORS.yellow,
  "Handmade Ceramics": LIGHTFIELD_COLORS.amber,
  "Retail (e-commerce)": LIGHTFIELD_COLORS.lime,
  "Health & Wellness": LIGHTFIELD_COLORS.shamrock,
  Catering: LIGHTFIELD_COLORS.yellow,
  Media: LIGHTFIELD_COLORS.lime,
  FinTech: LIGHTFIELD_COLORS.amber,
  "Marketing Technology": LIGHTFIELD_COLORS.lime,
  Medium: LIGHTFIELD_COLORS.amber,

  Agency: LIGHTFIELD_COLORS.mint,
  Content: LIGHTFIELD_COLORS.pink,

  "Apparel And Fashion": LIGHTFIELD_COLORS.neutral,
  "Design Services": LIGHTFIELD_COLORS.neutral,
  "Enterprise Software": LIGHTFIELD_COLORS.neutral,
};

function getTagPaletteIndex(label: string) {
  let hash = 0;

  for (let charIndex = 0; charIndex < label.length; charIndex += 1) {
    hash = (hash * 31 + label.charCodeAt(charIndex)) >>> 0;
  }

  return hash % PILL_PALETTE.length;
}

function getTagPillStyle(
  label: string,
  _index = 0,
): React.CSSProperties {
  return (
    PILL_STYLES_BY_LABEL[label] ||
    PILL_PALETTE[getTagPaletteIndex(label)]
  );
}

const STAGE_PILL_STYLES: Record<string, React.CSSProperties> = {
  New: LIGHTFIELD_COLORS.neutral,
  Contacted: LIGHTFIELD_COLORS.sky,
  Replied: LIGHTFIELD_COLORS.blue,
  Interested: LIGHTFIELD_COLORS.amber,
  Qualified: LIGHTFIELD_COLORS.green,
  Customer: LIGHTFIELD_COLORS.mint,
  Unqualified: LIGHTFIELD_COLORS.red,
};

function getStagePillStyle(stage: PipelineStage): React.CSSProperties {
  return STAGE_PILL_STYLES[stage.name] || getTagPillStyle(stage.name);
}

const TEMPLATES: OutreachTemplate[] = [
  {
    id: "sales",
    emoji: "📌",
    name: "Sales",
    description:
      "Everything a sales team needs to track deals, contact owners, outreach status, and deal stage alongside automatic relationship analytics.",
    useCases: ["Sales", "Startups"],
    tags: ["Sales", "CRM"],
    previewImage: "/Bantico_Sales_Outreach.svg",
    stages: [
      { name: "Lead", dot: "#D4D4D8" },
      { name: "Qualification", dot: "#D4D4D8" },
      { name: "Demo", dot: "#D89A4A" },
      { name: "Trial", dot: "#F2B51D" },
      { name: "Proposal", dot: "#34B75B" },
      { name: "Won", dot: "#4593E6" },
      { name: "Lost", dot: "#E65036" },
    ],
    previewCards: [
      ["OpenAI", "Stripe"],
      ["Dropbox", "Linear"],
      ["Miro"],
      ["Klarna"],
      ["Retool"],
      [],
      [],
    ],
  },
  {
    id: "press-outreach",
    emoji: "🖊️",
    name: "Press outreach",
    description:
      "Manage an entire campaign or a single announcement. Track contacts, outlets, relationship status, notes, and follow-up timing.",
    useCases: ["PR", "Marketing", "Startups"],
    tags: ["PR", "Marketing"],
    previewImage: "/Press_Outreach.svg",
    stages: [
      { name: "Targets", dot: "#D1D5DB" },
      { name: "Contacted", dot: "#79B985" },
      { name: "Interested", dot: "#D89A4A" },
      { name: "Drafting", dot: "#5BA6D6" },
      { name: "Published", dot: "#7C6BFF" },
    ],
    previewCards: [
      ["TechCrunch", "Forbes"],
      ["The Verge", "Wired"],
      ["Sifted"],
      ["Draft angle"],
      ["Newsletter"],
    ],
  },
  {
    id: "investor-search",
    emoji: "💸",
    name: "Investor search",
    description:
      "Track investors, warm intros, outreach stage, partner fit, check size, notes, meetings, and next steps.",
    useCases: ["Investing", "Fundraising", "Venture Capital", "Startups"],
    tags: ["Fundraising", "VC"],
    previewImage: "/Investor_outreach.svg",
    stages: [
      { name: "Researching", dot: "#D1D5DB" },
      { name: "Intro requested", dot: "#79B985" },
      { name: "First meeting", dot: "#D89A4A" },
      { name: "Follow-up", dot: "#5BA6D6" },
      { name: "Committed", dot: "#7C6BFF" },
      { name: "Passed", dot: "#A1A1AA" },
    ],
    previewCards: [
      ["Seedcamp", "Point Nine"],
      ["Creandum"],
      ["LocalGlobe", "Atomico"],
      ["Follow-up email"],
      ["Angel"],
      [],
    ],
  },
  {
    id: "recruiting",
    emoji: "🔎",
    name: "Recruiting",
    description:
      "Track candidates from first sourcing to interview, offer, and hire. Keep notes, role fit, and follow-up stage in one pipeline.",
    useCases: ["Recruiting", "HR", "Operations"],
    tags: ["Recruiting", "HR"],
    previewImage: "/Recruiting_Outreach.svg",
    stages: [
      { name: "Sourced", dot: "#D1D5DB" },
      { name: "Screening", dot: "#79B985" },
      { name: "Interview", dot: "#D89A4A" },
      { name: "Offer", dot: "#7C6BFF" },
      { name: "Hired", dot: "#10B981" },
    ],
    previewCards: [
      ["Mary Smith", "Omar Khan"],
      ["Christy Miller"],
      ["Alex Green"],
      ["Mina Rose"],
      [],
    ],
  },
  {
    id: "customer-success",
    emoji: "📈",
    name: "Customer success",
    description:
      "Drive renewal, onboarding, customer health, support touchpoints, and expansion opportunities from one clear workflow.",
    useCases: ["Customer Success", "Sales"],
    tags: ["Customer Success"],
    previewImage: "/Customer_success_Outreach.svg",
    stages: [
      { name: "Onboarding", dot: "#D1D5DB" },
      { name: "Healthy", dot: "#79B985" },
      { name: "At risk", dot: "#D89A4A" },
      { name: "Renewal", dot: "#5BA6D6" },
      { name: "Expansion", dot: "#7C6BFF" },
      { name: "Churned", dot: "#A1A1AA" },
    ],
    previewCards: [
      ["Steady accounts"],
      ["Figma"],
      ["High risk"],
      ["Renewal call"],
      ["Upgrade"],
      [],
    ],
  },
  {
    id: "content-co-creation",
    emoji: "🪶",
    name: "Content co-creation",
    description:
      "Manage your content pipeline and streamline outreach to co-creators. Organise podcasts, interviews, and published pieces.",
    useCases: ["Content", "Marketing", "PR"],
    tags: ["Content", "PR"],
    previewImage: "/Content_Cocreation_Outreach.svg",
    stages: [
      { name: "Ideas", dot: "#D1D5DB" },
      { name: "Outreach", dot: "#79B985" },
      { name: "Scheduled", dot: "#D89A4A" },
      { name: "Drafting", dot: "#5BA6D6" },
      { name: "Review", dot: "#A78BFA" },
      { name: "Published", dot: "#7C6BFF" },
      { name: "Repurposed", dot: "#10B981" },
    ],
    previewCards: [
      ["Steven Walsh"],
      ["Los Salmon"],
      ["Katherine Perry"],
      ["Script"],
      ["Thumbnail"],
      ["Interview"],
      [],
    ],
  },
];


function makeDemoId(value: string) {
  const slug =
    value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "pipeline";

  return `demo-${slug}-${Date.now()}`;
}


const DEMO_PIPELINES_STORAGE_KEY = "bantico:demo-pipelines";

function trackAppDemoPipelineCreate(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "pipeline_create",
    ...properties,
  });
}

function readStoredDemoPipelines(): Array<Record<string, unknown>> {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.sessionStorage.getItem(DEMO_PIPELINES_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object",
        )
      : [];
  } catch {
    return [];
  }
}

function storeDemoPipeline(pipeline: Record<string, unknown>) {
  if (typeof window === "undefined") return;

  const existing = readStoredDemoPipelines();
  const pipelineId = String(pipeline.id || "").trim();

  const next = [
    ...existing.filter(
      (item) => String(item.id || "").trim() !== pipelineId,
    ),
    pipeline,
  ];

  window.sessionStorage.setItem(
    DEMO_PIPELINES_STORAGE_KEY,
    JSON.stringify(next),
  );

  // Backward-compatible single-item key for any older demo code.
  window.sessionStorage.setItem(
    "bantico:demo-created-pipeline",
    JSON.stringify(pipeline),
  );

  // A brand-new list starts empty. This is intentionally separate from
  // the built-in Opportunities mock data.
  window.sessionStorage.setItem(
    `bantico:demo-pipeline-leads:${pipelineId}`,
    "[]",
  );
}

type PreviewLead = {
  name: string;
  website: string;
  email: string;
  revenue: string;
  closeDate: string;
  contactName: string;
  source: string;
  priority: string;
  priorityStyle: React.CSSProperties;
  confidence: number;
  note?: string;
};

const SOURCE_TAG_STYLES: Record<string, React.CSSProperties> = {
  LinkedIn: getTagPillStyle("LinkedIn"),
  Email: getTagPillStyle("Email"),
  Referral: getTagPillStyle("Referral"),
  Website: getTagPillStyle("Website"),
  Other: getTagPillStyle("Other"),
};

const PRIORITY_PILL_STYLES: Record<string, React.CSSProperties> = {
  Low: getTagPillStyle("Low"),
  Medium: getTagPillStyle("Medium"),
  High: getTagPillStyle("High"),
};

const PREVIEW_DOMAINS: Record<string, string> = {
  OpenAI: "openai.com",
  Stripe: "stripe.com",
  Dropbox: "dropbox.com",
  Linear: "linear.app",
  Miro: "miro.com",
  Klarna: "klarna.com",
  Retool: "retool.com",
  TechCrunch: "techcrunch.com",
  Forbes: "forbes.com",
  "The Verge": "theverge.com",
  Wired: "wired.com",
  Sifted: "sifted.eu",
  Newsletter: "substack.com",
  Seedcamp: "seedcamp.com",
  "Point Nine": "pointnine.com",
  Creandum: "creandum.com",
  LocalGlobe: "localglobe.vc",
  Atomico: "atomico.com",
  Angel: "angellist.com",
  Figma: "figma.com",
  Upgrade: "slack.com",
  "Steady accounts": "intercom.com",
  "High risk": "zendesk.com",
  "Renewal call": "calendly.com",
  "Steven Walsh": "youtube.com",
  "Los Salmon": "spotify.com",
  "Katherine Perry": "instagram.com",
  Script: "docs.google.com",
  Thumbnail: "canva.com",
  Interview: "riverside.fm",
  "Mary Smith": "linkedin.com",
  "Omar Khan": "github.com",
  "Christy Miller": "linkedin.com",
  "Alex Green": "dribbble.com",
  "Mina Rose": "behance.net",
  "Follow-up email": "gmail.com",
  "Draft angle": "notion.so",
};

const PREVIEW_PEOPLE = [
  "Nina Torres",
  "Maya Lee",
  "Rahul Mehta",
  "Sofia Khan",
  "Jonas Weber",
  "Claire Martin",
  "Alex Smith",
  "Emma Cole",
];

const PREVIEW_SOURCES = ["Email", "LinkedIn", "Other", "Website", "Referral"];
const PREVIEW_PRIORITIES = ["Low", "Medium", "High", "Medium", "High"];

function StageCountBadge({ count }: { count: number }) {
  return (
    <span
      title={`${count} pipeline ${count === 1 ? "stage" : "stages"}`}
      className="rounded-[7px] border border-[#DCDCDC] bg-[#FAFAFA] px-2 py-1 text-[11px] font-medium text-[#666]"
    >
      +{count}
    </span>
  );
}

function getDomain(website?: string) {
  if (!website) return "";

  return website
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function getInitials(name: string) {
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
}

function slugForDomain(value: string) {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "")
      .replace(/^_+|_+$/g, "") || "company"
  );
}

function PreviewLogo({ name, website }: { name: string; website?: string }) {
  const domain = getDomain(website);

  return (
    <div className="relative flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden rounded-[5px] border border-[#E8E8E8] bg-white">
      {domain ? (
        <img
          src={`https://www.google.com/s2/favicons?domain=${domain}&sz=64`}
          alt=""
          className="h-[14px] w-[14px] object-contain"
          loading="lazy"
          decoding="async"
          onError={(event) => {
            event.currentTarget.style.display = "none";
          }}
        />
      ) : (
        <span className="text-[9px] font-semibold text-[#777]">
          {getInitials(name)}
        </span>
      )}
    </div>
  );
}

function PreviewConfidenceDots({ value }: { value?: number | null }) {
  const confidence = Math.max(0, Math.min(5, Number(value || 0)));

  if (!confidence) return null;

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      title={`Close confidence ${confidence}/5`}
    >
      {[1, 2, 3, 4, 5].map((dot) => (
        <span
          key={dot}
          className={[
            "h-1.5 w-1.5 rounded-full",
            dot <= confidence ? "bg-[#7C6BFF]" : "bg-[#D8D8DE]",
          ].join(" ")}
        />
      ))}
    </div>
  );
}

function getPreviewLead(
  card: string,
  stageIndex: number,
  itemIndex: number,
): PreviewLead {
  const domain = PREVIEW_DOMAINS[card] || `${slugForDomain(card)}.com`;
  const source =
    PREVIEW_SOURCES[(stageIndex + itemIndex) % PREVIEW_SOURCES.length];
  const priority =
    PREVIEW_PRIORITIES[(stageIndex + itemIndex) % PREVIEW_PRIORITIES.length];
  const closeDate = new Date(2026, 5, 3 + stageIndex * 4 + itemIndex)
    .toISOString()
    .split("T")[0];

  return {
    name: card,
    website: domain,
    email: `${source === "Email" ? "hello" : "team"}@${domain}`,
    revenue:
      card.includes("email") || card.includes("angle")
        ? "USD 1,800"
        : `USD ${(stageIndex + 2) * 900 + itemIndex * 700}`,
    closeDate,
    contactName:
      PREVIEW_PEOPLE[(stageIndex + itemIndex) % PREVIEW_PEOPLE.length],
    source,
    priority,
    priorityStyle:
      PRIORITY_PILL_STYLES[priority] ||
      getTagPillStyle(priority, stageIndex + itemIndex),
    confidence: Math.min(5, Math.max(1, stageIndex + itemIndex + 1)),
    note:
      card === "High risk"
        ? "Renewal risk"
        : card === "Draft angle"
          ? "Waiting for internal sign-off"
          : undefined,
  };
}

function formatPreviewDate(date: string) {
  const parsed = new Date(date);

  if (Number.isNaN(parsed.getTime())) return date;

  return parsed.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function PreviewLeadCard({ lead }: { lead: PreviewLead }) {
  return (
    <div className="rounded-[10px] border border-[#E9E9E9] bg-white p-[10px] shadow-[0_1px_2px_rgba(24,25,37,0.04)] transition-[border-color,box-shadow] hover:border-[#D9D9D9] hover:shadow-[0_3px_10px_rgba(24,25,37,0.07)]">
      <div className="flex min-w-0 items-center gap-2">
        <PreviewLogo name={lead.name} website={lead.website} />
        <span className="min-w-0 truncate text-[13px] font-medium leading-5 text-[#2F2F35] underline decoration-[#D8D8D8] underline-offset-[3px]">
          {lead.name}
        </span>
      </div>

      <div className="mt-3 space-y-2 text-[12px] font-medium text-[#4B4B55]">
        <div className="flex items-center gap-2">
          <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full border border-[#DADADA] text-[9px] text-[#777]">
            $
          </span>
          <span className="truncate">{lead.revenue}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Calendar className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{formatPreviewDate(lead.closeDate)}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <UserRound className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.contactName}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Globe2 className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.website}</span>
        </div>

        <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#666]">
          <Mail className="h-3.5 w-3.5 shrink-0 text-[#A1A1AA]" />
          <span className="truncate">{lead.email}</span>
        </div>

        {lead.note ? (
          <div className="flex min-w-0 items-center gap-2 rounded-[6px] text-[#777]">
            <span className="flex h-3.5 w-3.5 shrink-0 items-center justify-center text-[13px] text-[#A1A1AA]">
              ▧
            </span>
            <span className="truncate">{lead.note}</span>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-2 pt-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className="inline-flex h-[22px] items-center rounded-[6px] px-2 text-[11px] font-medium"
              style={SOURCE_TAG_STYLES[lead.source] || SOURCE_TAG_STYLES.Other}
            >
              {lead.source}
            </span>

            <span
              className="inline-flex h-[22px] items-center rounded-[6px] px-2 text-[11px] font-medium"
              style={lead.priorityStyle}
            >
              {lead.priority}
            </span>
          </div>

          <PreviewConfidenceDots value={lead.confidence} />
        </div>
      </div>
    </div>
  );
}

function TinyPipelinePreview({
  template,
  stages,
}: {
  template: OutreachTemplate;
  stages: PipelineStage[];
}) {
  const [failed, setFailed] = useState(false);
  const previewStages =
    stages.length > 0 ? stages : DEFAULT_SETTINGS_STAGES;

  if (template.previewImage && !failed) {
    return (
      <div className="flex h-[82px] w-full items-center justify-center overflow-hidden rounded-[8px] border border-[#F5F5F5] bg-[#FAFAFA]">
        <img
          src={template.previewImage}
          alt=""
          className="ml-[0px] h-[500px] w-[500px] object-cover pt-[210px]"
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div className="flex h-[82px] gap-2 overflow-hidden rounded-[8px] border border-[#F5F5F5] bg-[#FAFAFA] p-2">
      {previewStages.slice(0, 4).map((stage, index) => (
        <div
          key={stage.id || stage.name}
          className="flex w-[66px] shrink-0 flex-col gap-1"
        >
          <div className="flex items-center gap-1">
            <PipelineStageIcon
              stage={stage}
              className="h-[10px] w-[10px] shrink-0"
            />
            <span className="truncate text-[8px] font-medium text-[#888]">
              {stage.name}
            </span>
          </div>

          <div className="space-y-1">
            {(template.previewCards[index] || []).slice(0, 2).map((card) => (
              <div
                key={card}
                className="h-5 rounded-[4px] border border-[#E6E6E6] bg-white px-1 text-left text-[7px] font-medium leading-5 text-[#777]"
              >
                <span className="block truncate">{card}</span>
              </div>
            ))}

            {(!template.previewCards[index] ||
              template.previewCards[index].length === 0) && (
              <div className="h-5 rounded-[4px] border border-dashed border-[#DDD] bg-white" />
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

function FullPipelinePreview({
  template,
  stages,
}: {
  template: OutreachTemplate;
  stages: PipelineStage[];
}) {
  const previewStages =
    stages.length > 0 ? stages : DEFAULT_SETTINGS_STAGES;

  return (
    <div className="overflow-hidden rounded-[14px] border border-[#E8E8E8] bg-white">
      <div className="flex items-center justify-between border-b border-[#EFEFEF] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[15px]">{template.emoji}</span>
          <span className="truncate text-[14px] font-semibold text-[#181925]">
            {template.name}
          </span>
          <span className="rounded-[6px] bg-[#E2F2FB] px-2 py-0.5 text-[11px] font-medium text-[#1768AE]">
            Companies
          </span>
        </div>

        <span className="rounded-[6px] bg-[#F0E8FF] px-2 py-1 text-[12px] font-medium text-[#7B3FC3]">
          Preview
        </span>
      </div>

      <div className="px-4 py-4">
        <div className="mb-4 inline-flex items-center gap-2 rounded-[8px] border border-[#E8E8E8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#333]">
          <span className="text-[14px]">▣</span>
          {template.name} Pipeline
          <span className="text-[#999]">⌄</span>
        </div>

        <div className="bantico-template-scroll overflow-x-auto pb-3">
          <div
            className="grid grid-flow-col gap-3"
            style={{ gridAutoColumns: "minmax(210px, 1fr)" }}
          >
            {previewStages.map((stage, index) => {
              const cards = template.previewCards[index] || [];

              return (
                <div
                  key={stage.id || stage.name}
                  className="min-w-0"
                >
                  <div className="mb-2 flex h-[26px] items-center justify-between">
                    <div className="flex min-w-0 items-center gap-2">
                      <PipelineStageIcon
                        stage={stage}
                        className="h-[14px] w-[14px] shrink-0"
                      />
                      <span className="truncate text-[13px] font-semibold text-[#2F2F35]">
                        {stage.name}
                      </span>
                      <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-[#F2F2F2] px-1 text-[10px] font-semibold text-[#8A8A8F]">
                        {cards.length}
                      </span>
                    </div>

                    <span className="text-[15px] leading-none text-[#B1B1B7]">
                      +
                    </span>
                  </div>

                  <button
                    type="button"
                    className="mb-3 flex h-[30px] items-center gap-2 rounded-[8px] px-1 text-left text-[13px] font-medium text-[#777]"
                  >
                    <span className="text-[15px] text-[#9A9AA3]">+</span>
                    Add to List
                  </button>

                  <div className="space-y-2">
                    {cards.map((card, cardIndex) => (
                      <PreviewLeadCard
                        key={`${stage.id || stage.name}-${card}`}
                        lead={getPreviewLead(card, index, cardIndex)}
                      />
                    ))}

                    {cards.length === 0 ? (
                      <div className="h-[112px] rounded-[10px] border border-dashed border-[#E2E2E2] bg-[#FAFAFA]" />
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function CreateOutreachListPage({
  onClose,
}: {
  onClose?: () => void;
}) {
  const router = useRouter();

  // Demo workspace: everything on this page is local mock state.
  // No auth, Firestore, workspace resolution, or backend listeners.
  // Only non-sensitive demo analytics are emitted.
  const [screen, setScreen] = useState<"templates" | "preview" | "name">(
    "templates",
  );
  const [query, setQuery] = useState("");
  const [selectedUseCases, setSelectedUseCases] = useState<Set<string>>(
    new Set(),
  );
  const [selectedTemplate, setSelectedTemplate] = useState<OutreachTemplate>(
    TEMPLATES[0],
  );
  const [listName, setListName] = useState("");
  const [settingsStages] = useState<PipelineStage[]>(DEFAULT_SETTINGS_STAGES);
  const settingsStagesLoaded = true;
  const [stages, setStages] =
    useState<PipelineStage[]>(DEFAULT_SETTINGS_STAGES);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();

    return TEMPLATES.filter((template) =>
      !q ||
      template.name.toLowerCase().includes(q) ||
      template.description.toLowerCase().includes(q) ||
      template.tags.some((tag) => tag.toLowerCase().includes(q)) ||
      template.useCases.some((tag) => tag.toLowerCase().includes(q)),
    );
  }, [query]);

  function closeModal() {
    if (onClose) {
      onClose();
      return;
    }

    router.push("/demo-workspace/pipeline");
  }

  function startNaming(template: OutreachTemplate) {
    trackAppDemoPipelineCreate("Demo Pipeline Template Chosen", {
      template_id: template.id,
      stage_count:
        settingsStages.length > 0
          ? settingsStages.length
          : DEFAULT_SETTINGS_STAGES.length,
    });

    setSelectedTemplate(template);
    setListName(template.name);
    setStages(
      settingsStages.length > 0
        ? settingsStages
        : DEFAULT_SETTINGS_STAGES,
    );
    setError("");
    setScreen("name");
  }

  function toggleUseCase(label: string) {
    setSelectedUseCases((previous) => {
      const next = new Set(previous);

      if (next.has(label)) next.delete(label);
      else next.add(label);

      return next;
    });
  }

  async function createList() {
    const name = listName.trim();

    if (!name) {
      setError("Add a list name first.");
      return;
    }

    if (creating) return;

    setCreating(true);
    setError("");

    try {
      const normalizedStages = stages.map((stage, index) => ({
        ...stage,
        id: stage.id || `${selectedTemplate.id}-stage-${index + 1}`,
        name: stage.name.trim() || `Stage ${index + 1}`,
        group: stage.group || "progress",
      }));

      const selectedCategories = Array.from(
        new Set(
          [
            ...Array.from(selectedUseCases),
            ...(selectedTemplate.useCases || []),
            ...(selectedTemplate.tags || []),
          ]
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      );

      const demoPipelineId = makeDemoId(name);
      const demoPipeline = {
        id: demoPipelineId,
        pipelineId: demoPipelineId,
        name,
        title: name,
        listName: name,
        emoji: selectedTemplate.emoji,
        type: "pipeline",
        listType: "pipeline",
        recordType: "people",
        templateId: selectedTemplate.id,
        templateName: selectedTemplate.name,
        templateDescription: selectedTemplate.description,
        previewImage: selectedTemplate.previewImage,
        categories: selectedCategories,
        selectedCategories,
        useCases: Array.from(
          new Set([
            ...Array.from(selectedUseCases),
            ...(selectedTemplate.useCases || []),
          ]),
        ),
        tags: selectedTemplate.tags || [],
        defaultView: "pipeline",
        stageCount: normalizedStages.length,
        stages: normalizedStages,
        leadCount: 0,
        contactCount: 0,
        active: true,
        archived: false,
        deleted: false,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        demoOnly: true,
      };

      if (typeof window !== "undefined") {
        storeDemoPipeline(demoPipeline);

        window.dispatchEvent(
          new CustomEvent("bantico:demo-pipeline-created", {
            detail: demoPipeline,
          }),
        );
      }

      await new Promise((resolve) => setTimeout(resolve, 250));

      trackAppDemoPipelineCreate("Demo Pipeline Created", {
        template_id: selectedTemplate.id,
        stage_count: normalizedStages.length,
        selected_category_count: selectedCategories.length,
      });

      onClose?.();

      const nextParams = new URLSearchParams();
      nextParams.set("pipelineId", demoPipelineId);
      nextParams.set("demoList", "1");
      nextParams.set("view", "detail");
      nextParams.set("template", selectedTemplate.id);

      router.push(`/demo-workspace/pipeline?${nextParams.toString()}`);
    } catch (err) {
      console.error("Failed to create demo pipeline:", err);
      setError("Could not create the demo pipeline. Try again.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[200] flex items-center justify-center bg-black/[0.12] px-6 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          closeModal();
        }
      }}
    >
      <style jsx global>{`
        .bantico-template-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-template-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 10, scale: 0.985 }}
        transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
        className="flex h-[calc(100vh-92px)] max-h-[760px] overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
        style={{ width: "min(1180px, calc(100vw - 120px))" }}
      >
        {screen !== "preview" ? (
          <aside className="flex w-[230px] shrink-0 flex-col border-r border-[#EDEDED] bg-white">
            <div className="flex h-[58px] items-center justify-between border-b border-[#EDEDED] px-4">
              <span className="text-[15px] font-semibold tracking-[-0.01em] text-[#181925]">
                Templates
              </span>

              <button
                type="button"
                onClick={closeModal}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="bantico-template-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
              <p className="mb-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                Categories
              </p>

              <div className="space-y-1">
                {!settingsStagesLoaded ? (
                  <div className="px-1.5 py-2 text-[12px] font-medium text-[#999]">
                    Loading stages…
                  </div>
                ) : (
                  settingsStages.map((stage, index) => {
                    const active = selectedUseCases.has(stage.name);

                    return (
                      <button
                        key={stage.id || `${stage.name}-${index}`}
                        type="button"
                        onClick={() => toggleUseCase(stage.name)}
                        className="flex h-9 w-full items-center gap-2 rounded-[8px] px-1.5 text-left transition-colors hover:bg-[#FBFBFB]"
                      >
                        <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center">
                          <PipelineStageIcon
                            stage={stage}
                            className="h-[15px] w-[15px]"
                          />
                        </span>

                        <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#2F2F35]">
                          {stage.name}
                        </span>

                        <span
                          className={[
                            "flex h-[19px] w-[19px] items-center justify-center rounded-[6px] border text-white transition-colors",
                            active
                              ? "border-[#7C6BFF] bg-[#7C6BFF]"
                              : "border-[#E2E2E2] bg-white",
                          ].join(" ")}
                        >
                          {active ? <Check className="h-3 w-3" /> : null}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </aside>
        ) : null}

        <main className="flex min-w-0 flex-1 flex-col bg-white">
          {screen === "templates" ? (
            <>
              <div className="flex h-[58px] items-center border-b border-[#EDEDED] px-4">
                <Search className="mr-2 h-4 w-4 text-[#999]" />
                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search for templates, topics, goals..."
                  className="h-full flex-1 bg-transparent text-[16px] font-medium text-[#181925] outline-none placeholder:text-[#999]"
                />
              </div>

              <div className="bantico-template-scroll min-h-0 flex-1 overflow-y-auto px-4 py-4">
                <div className="space-y-3">
                  {filteredTemplates.map((template) => {
                    const selected = selectedTemplate.id === template.id;

                    return (
                      <button
                        key={template.id}
                        type="button"
                        aria-selected={selected}
                        onClick={() => setSelectedTemplate(template)}
                        onDoubleClick={() => startNaming(template)}
                        className={[
                          "flex w-full items-center gap-4 rounded-[14px] p-3 text-left transition-all ring-1",
                          selected
                            ? "bg-white ring-[#CFCFCF]"
                            : "bg-white ring-black/[0.045] hover:bg-[#FBFBFB] hover:ring-black/[0.07]",
                        ].join(" ")}
                      >
                        <div className="w-[150px] shrink-0">
                          <TinyPipelinePreview template={template} stages={settingsStages} />
                        </div>

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-[15px]">
                              {template.emoji}
                            </span>
                            <h3 className="truncate text-[15px] font-semibold text-[#181925]">
                              {template.name}
                            </h3>
                          </div>

                          <p className="mt-1 max-w-[640px] text-[13px] font-medium leading-[1.45] text-[#666]">
                            {template.description}
                          </p>

                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {template.tags.map((tag, tagIndex) => (
                              <span
                                key={tag}
                                className="inline-flex h-[24px] items-center rounded-[7px] px-2.5 text-[12px] font-medium"
                                style={getTagPillStyle(tag, tagIndex)}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="hidden items-center gap-1 text-[#999] lg:flex">
                          <StageCountBadge count={template.stages.length} />
                          <span className="rounded-[7px] border border-[#DCDCDC] bg-[#FAFAFA] px-2 py-1 text-[11px] font-medium text-[#666]">
                            ▦
                          </span>
                          <span className="rounded-[7px] border border-[#DCDCDC] bg-[#FAFAFA] px-2 py-1 text-[11px] font-medium text-[#666]">
                            ▣
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex h-[48px] items-center justify-end border-t border-[#EDEDED] bg-white px-4">
                <button
                  type="button"
                  onClick={() => {
                    trackAppDemoPipelineCreate("Demo Pipeline Template Previewed", {
                      template_id: selectedTemplate.id,
                      stage_count:
                        settingsStages.length > 0
                          ? settingsStages.length
                          : DEFAULT_SETTINGS_STAGES.length,
                    });

                    setScreen("preview");
                  }}
                  className="inline-flex h-9 items-center rounded-[10px] border border-[#E7E7EC] bg-white px-3.5 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Preview template
                </button>
              </div>
            </>
          ) : null}

          {screen === "preview" ? (
            <>
              <div className="flex h-[48px] items-center justify-between border-b border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={() => setScreen("templates")}
                  className="flex items-center gap-2 rounded-[7px] px-2 py-1 text-[13px] font-medium text-[#555] hover:bg-[#F7F7F7]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Templates
                  <span className="text-[#B0B0B0]">/</span>
                  <span className="text-[#181925]">
                    {selectedTemplate.name}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={closeModal}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid min-h-0 flex-1 grid-cols-[1fr_330px] overflow-hidden">
                <div className="bantico-template-scroll min-w-0 overflow-y-auto p-5">
                  <FullPipelinePreview template={selectedTemplate} stages={settingsStages} />
                </div>

                <aside className="border-l border-[#EDEDED] bg-white p-5">
                  <div className="flex items-center gap-2">
                    <span className="text-[18px]">
                      {selectedTemplate.emoji}
                    </span>
                    <h2 className="text-[16px] font-semibold text-[#181925]">
                      {selectedTemplate.name}
                    </h2>
                  </div>

                  <p className="mt-3 text-[14px] font-medium leading-[1.45] text-[#666]">
                    {selectedTemplate.description}
                  </p>

                  <div className="mt-6 border-t border-[#EFEFEF] pt-5">
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                      Attributes
                    </p>

                    <div className="grid grid-cols-2 gap-x-5 gap-y-3 text-[13px] font-medium text-[#666]">
                      {[
                        "Stage",
                        "Owner",
                        "Estimated value",
                        "Close confidence",
                        "Notes",
                        "Main point of contact",
                        "Priority",
                        "Projected close date",
                      ].map((item) => (
                        <div key={item} className="flex items-center gap-2">
                          <span className="text-[#999]">▧</span>
                          <span className="truncate">{item}</span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="mt-6 border-t border-[#EFEFEF] pt-5">
                    <p className="mb-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-[#B4B4B4]">
                      Views
                    </p>

                    <div className="space-y-2 text-[13px] font-medium text-[#666]">
                      <div>▣ Pipeline</div>
                      <div>▦ Deals</div>
                      <div>▦ High Value Opportunities</div>
                    </div>
                  </div>
                </aside>
              </div>

              <div className="flex h-[48px] items-center justify-end border-t border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={() => startNaming(selectedTemplate)}
                  className="h-8 rounded-[8px] border border-[#E7E7EC] bg-white px-3 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-colors hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Use this template
                </button>
              </div>
            </>
          ) : null}

          {screen === "name" ? (
            <>
              <div className="flex h-[58px] items-center justify-between border-b border-[#EDEDED] px-5">
                <button
                  type="button"
                  onClick={() => setScreen("templates")}
                  className="flex items-center gap-2 rounded-[7px] px-2 py-1 text-[13px] font-medium text-[#555] hover:bg-[#F7F7F7]"
                >
                  <ChevronLeft className="h-4 w-4" />
                  Back to templates
                </button>

                <button
                  type="button"
                  onClick={closeModal}
                  className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] hover:bg-[#F7F7F7] hover:text-[#111]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="mx-auto flex w-full max-w-[620px] flex-1 flex-col justify-center px-8 py-10">
                <div className="mb-7">
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#F0EAF8] text-[22px]">
                    {selectedTemplate.emoji}
                  </div>

                  <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#111]">
                    Create outreach list
                  </h1>

                  <p className="mt-2 text-[14px] font-medium leading-[1.5] text-[#777]">
                    Name this demo pipeline. The stages below are mock stages used only
                    inside the demo workspace.
                  </p>
                </div>

                <div className="space-y-5">
                  <div>
                    <label className="mb-1.5 block text-[12px] font-semibold text-[#777]">
                      List name
                    </label>
                    <input
                      autoFocus
                      value={listName}
                      onChange={(event) => setListName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") void createList();
                      }}
                      placeholder="Investor search"
                      className="h-11 w-full rounded-[11px] border border-[#E5E5E5] bg-white px-3 text-[15px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#7C6BFF] focus:ring-2 focus:ring-[#E7E2F4]"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                      Pipeline stages
                    </label>

                    <div className="flex flex-wrap gap-2">
                      {!settingsStagesLoaded ? (
                        <span className="inline-flex h-8 items-center rounded-[8px] border border-[#E5E5E5] bg-[#FAFAFA] px-3 text-[13px] font-medium text-[#999]">
                          Loading demo stages…
                        </span>
                      ) : (
                        stages.map((stage, index) => (
                          <span
                            key={stage.id || `${stage.name}-${index}`}
                            className="inline-flex h-8 items-center gap-2 rounded-[7px] px-3 text-[13px] font-medium"
                            style={getStagePillStyle(stage)}
                          >
                            <PipelineStageIcon stage={stage} />
                            {stage.name}
                          </span>
                        ))
                      )}
                    </div>

                    <p className="mt-2 text-[11px] font-medium text-[#999]">
                      These stages are mock data for the demo workspace and do not change your real settings.
                    </p>
                  </div>

                  {error ? (
                    <p className="rounded-[10px] bg-red-50 px-3 py-2 text-[13px] font-medium text-red-600">
                      {error}
                    </p>
                  ) : null}
                </div>
              </div>

              <div className="flex h-[56px] items-center justify-end gap-2 border-t border-[#EDEDED] px-4">
                <button
                  type="button"
                  onClick={closeModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E7E7EC] bg-white px-3.5 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD]"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  disabled={!listName.trim() || creating || !settingsStagesLoaded}
                  onClick={() => void createList()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-[10px] border border-[#E7E7EC] bg-white px-4 text-[13px] font-semibold text-[#27272A] shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-all hover:border-[#D9D9E3] hover:bg-[#FCFCFD] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <span>{creating ? "Creating…" : "Create list"}</span>
                </button>
              </div>
            </>
          ) : null}
        </main>
      </motion.div>
    </div>
  );
}