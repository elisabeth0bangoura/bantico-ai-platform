"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Briefcase,
  Building2,
  Calendar,
  Check,
  ChevronLeft,
  DollarSign,
  Globe2,
  Handshake,
  Landmark,
  Mail,
  Megaphone,
  Newspaper,
  PenTool,
  Plus,
  Rocket,
  Search,
  Settings2,
  TrendingUp,
  Users,
  UserRound,
  type LucideIcon,
  X,
} from "lucide-react";
import {
  collection,
  doc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { useRouter, useSearchParams } from "next/navigation";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type PipelineStage = {
  name: string;
  dot: string;
};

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

type ScopedHrefInput = {
  ownerUidForReads?: string | null;
  workspaceId?: string | null;
  businessId?: string | null;
  projectId?: string | null;
};

const TAG_COLORS = [
  "#EFBBA7",
  "#A7DDEE",
  "#B2E4B8",
  "#BDE4DD",
  "#ECAFC6",
  "#CBB0E0",
] as const;

const USE_CASES: { label: string; icon: LucideIcon; color: string }[] = [
  { label: "Sales", icon: Briefcase, color: TAG_COLORS[5] },
  { label: "Investing", icon: TrendingUp, color: TAG_COLORS[0] },
  { label: "Recruiting", icon: Search, color: TAG_COLORS[2] },
  { label: "Marketing", icon: Megaphone, color: TAG_COLORS[1] },
  { label: "Customer Success", icon: Handshake, color: TAG_COLORS[2] },
  { label: "Fundraising", icon: Landmark, color: TAG_COLORS[5] },
  { label: "Finance", icon: DollarSign, color: TAG_COLORS[0] },
  { label: "HR", icon: Users, color: TAG_COLORS[3] },
  { label: "Operations", icon: Settings2, color: TAG_COLORS[1] },
  { label: "PR", icon: Newspaper, color: TAG_COLORS[2] },
  { label: "Startups", icon: Rocket, color: TAG_COLORS[5] },
  { label: "Venture Capital", icon: Building2, color: TAG_COLORS[0] },
  { label: "Content", icon: PenTool, color: TAG_COLORS[4] },
];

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
      { name: "Prospecting", dot: "#D1D5DB" },
      { name: "Qualification", dot: "#8BCB9A" },
      { name: "Meeting", dot: "#E59B5A" },
      { name: "Proposal", dot: "#5BBCE0" },
      { name: "Negotiation", dot: "#8B5CF6" },
    ],
    previewCards: [
      ["OpenAI", "Stripe"],
      ["Dropbox", "Linear"],
      ["Miro", "Klarna"],
      ["Retool"],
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
      { name: "Contacted", dot: "#8BCB9A" },
      { name: "Interested", dot: "#E59B5A" },
      { name: "Drafting", dot: "#5BBCE0" },
      { name: "Published", dot: "#4F3BF4" },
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
      { name: "Intro requested", dot: "#8BCB9A" },
      { name: "First meeting", dot: "#E59B5A" },
      { name: "Follow-up", dot: "#5BBCE0" },
      { name: "Committed", dot: "#4F3BF4" },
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
      { name: "Screening", dot: "#8BCB9A" },
      { name: "Interview", dot: "#E59B5A" },
      { name: "Offer", dot: "#4F3BF4" },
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
      { name: "Healthy", dot: "#8BCB9A" },
      { name: "At risk", dot: "#E59B5A" },
      { name: "Renewal", dot: "#5BBCE0" },
      { name: "Expansion", dot: "#4F3BF4" },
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
      { name: "Outreach", dot: "#8BCB9A" },
      { name: "Scheduled", dot: "#E59B5A" },
      { name: "Drafting", dot: "#5BBCE0" },
      { name: "Review", dot: "#C084FC" },
      { name: "Published", dot: "#4F3BF4" },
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

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function slugifyFirebaseId(value: string) {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return slug || `item_${Date.now()}`;
}

function applyCanonicalScopeParams(
  params: URLSearchParams,
  scope: ScopedHrefInput,
) {
  const ownerUidForReads = cleanId(scope.ownerUidForReads);
  const workspaceId = cleanId(scope.workspaceId) || ownerUidForReads;
  const businessId = cleanId(scope.businessId) || ownerUidForReads;
  const projectId = cleanId(scope.projectId);

  if (ownerUidForReads) {
    params.set("ownerUid", ownerUidForReads);
    params.set("ownerUidForReads", ownerUidForReads);
  }

  if (workspaceId) params.set("workspaceId", workspaceId);
  if (businessId) params.set("businessId", businessId);

  if (projectId) {
    params.set("projectId", projectId);
    params.set("projectIdForReads", projectId);
  }
}

function buildScopedHrefWithParams(
  path: string,
  scope: ScopedHrefInput,
  paramsToSet: Record<string, string | null | undefined> = {},
) {
  const params = new URLSearchParams();

  applyCanonicalScopeParams(params, scope);

  Object.entries(paramsToSet).forEach(([key, value]) => {
    if (!value) params.delete(key);
    else params.set(key, value);
  });

  const queryString = params.toString();

  return queryString ? `${path}?${queryString}` : path;
}

function getTagColor(label: string, index = 0) {
  let hash = index;

  for (let charIndex = 0; charIndex < label.length; charIndex += 1) {
    hash = (hash * 31 + label.charCodeAt(charIndex)) >>> 0;
  }

  return TAG_COLORS[hash % TAG_COLORS.length];
}

function getTagPillStyle(label: string, index = 0): React.CSSProperties {
  return {
    backgroundColor: getTagColor(label, index),
    color: "#3D3935",
  };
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
  priorityColor: string;
  confidence: number;
  note?: string;
};

const SOURCE_TAG_STYLES: Record<string, React.CSSProperties> = {
  LinkedIn: { backgroundColor: TAG_COLORS[5], color: "#3D3935" },
  Email: { backgroundColor: TAG_COLORS[0], color: "#3D3935" },
  Referral: { backgroundColor: TAG_COLORS[4], color: "#3D3935" },
  Website: { backgroundColor: TAG_COLORS[2], color: "#3D3935" },
  Other: { backgroundColor: TAG_COLORS[3], color: "#3D3935" },
};

const PRIORITY_COLORS: Record<string, string> = {
  Low: "#B2E4B8",
  Medium: "#BDE4DD",
  High: "#ECAFC6",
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
      className="rounded-[7px] bg-[#F5F5F5] px-2 py-1 text-[11px] font-semibold text-[#999]"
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
            dot <= confidence ? "bg-[#8677FF]" : "bg-[#D8D8DE]",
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
    priorityColor: PRIORITY_COLORS[priority] || TAG_COLORS[0],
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
              className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold"
              style={SOURCE_TAG_STYLES[lead.source] || SOURCE_TAG_STYLES.Other}
            >
              {lead.source}
            </span>

            <span
              className="inline-flex h-[20px] items-center rounded-[5px] px-2 text-[10.5px] font-semibold text-[#3D3935]"
              style={{ backgroundColor: lead.priorityColor }}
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

function TinyPipelinePreview({ template }: { template: OutreachTemplate }) {
  const [failed, setFailed] = useState(false);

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
      {template.stages.slice(0, 4).map((stage, index) => (
        <div key={stage.name} className="flex w-[66px] shrink-0 flex-col gap-1">
          <div className="flex items-center gap-1">
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: stage.dot }}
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

function FullPipelinePreview({ template }: { template: OutreachTemplate }) {
  return (
    <div className="overflow-hidden rounded-[14px] border border-[#E8E8E8] bg-white">
      <div className="flex items-center justify-between border-b border-[#EFEFEF] px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[15px]">{template.emoji}</span>
          <span className="truncate text-[14px] font-semibold text-[#181925]">
            {template.name}
          </span>
          <span className="rounded-[7px] bg-[#F3F4F6] px-2 py-0.5 text-[11px] font-medium text-[#777]">
            Companies
          </span>
        </div>

        <span className="rounded-[7px] bg-[#8677FF] px-2 py-1 text-[12px] font-normal text-white">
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
            {template.stages.map((stage, index) => {
              const cards = template.previewCards[index] || [];

              return (
                <div key={stage.name} className="min-w-0">
                  <div className="mb-2 flex h-[26px] items-center justify-between">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: stage.dot }}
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
                        key={`${stage.name}-${card}`}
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

export default function CreateOutreachListPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const scope = useBanticoScope() as any;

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
  const [stages, setStages] = useState<PipelineStage[]>(TEMPLATES[0].stages);
  const [newStageName, setNewStageName] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");

  const ownerUidForReads = cleanId(
    scope?.ownerUidForReads ||
      scope?.ownerUid ||
      searchParams.get("ownerUidForReads") ||
      searchParams.get("ownerUid"),
  );

  const workspaceId = cleanId(
    scope?.workspaceId || searchParams.get("workspaceId") || ownerUidForReads,
  );

  const businessId = cleanId(
    scope?.businessId || searchParams.get("businessId") || ownerUidForReads,
  );

  const projectId = cleanId(
    scope?.projectIdForReads ||
      scope?.projectId ||
      searchParams.get("projectIdForReads") ||
      searchParams.get("projectId"),
  );

  const workspaceReadId =
    ownerUidForReads ||
    businessId ||
    workspaceId ||
    cleanId(scope?.uid) ||
    cleanId(searchParams.get("businessId"));

  const currentScopeForLinks = useMemo<ScopedHrefInput>(
    () => ({
      ownerUidForReads: workspaceReadId,
      workspaceId: workspaceId || workspaceReadId,
      businessId: businessId || workspaceReadId,
      projectId,
    }),
    [workspaceReadId, workspaceId, businessId, projectId],
  );

  const filteredTemplates = useMemo(() => {
    const q = query.trim().toLowerCase();
    const activeUseCases = Array.from(selectedUseCases);

    return TEMPLATES.filter((template) => {
      const matchesQuery =
        !q ||
        template.name.toLowerCase().includes(q) ||
        template.description.toLowerCase().includes(q) ||
        template.tags.some((tag) => tag.toLowerCase().includes(q)) ||
        template.useCases.some((tag) => tag.toLowerCase().includes(q));

      const matchesUseCase =
        activeUseCases.length === 0 ||
        activeUseCases.some((useCase) => template.useCases.includes(useCase));

      return matchesQuery && matchesUseCase;
    });
  }, [query, selectedUseCases]);

  function closeModal() {
    const fallbackHref = buildScopedHrefWithParams(
      "/outreach",
      currentScopeForLinks,
      {
        outreachListId: "sales",
        view: "detail",
      },
    );

    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }

    router.push(fallbackHref);
  }

  function startNaming(template: OutreachTemplate) {
    setSelectedTemplate(template);
    setListName(template.name);
    setStages(template.stages);
    setError("");
    setScreen("name");
  }

  function startFromScratch() {
    const scratch: OutreachTemplate = {
      id: "scratch",
      emoji: "🎯",
      name: "New outreach list",
      description: "Start with a clean pipeline and customize the stages.",
      useCases: [],
      tags: ["Custom"],
      previewImage: "/Bantico_Custom_Outreach.svg",
      stages: [
        { name: "Prospecting", dot: "#D1D5DB" },
        { name: "Reached out", dot: "#8BCB9A" },
        { name: "Replied", dot: "#E59B5A" },
        { name: "Booked", dot: "#4F3BF4" },
      ],
      previewCards: [[], [], [], []],
    };

    setSelectedTemplate(scratch);
    setListName("");
    setStages(scratch.stages);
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

  function addStage() {
    const name = newStageName.trim();

    if (!name) return;

    setStages((previous) => [
      ...previous,
      {
        name,
        dot: "#94A3B8",
      },
    ]);

    setNewStageName("");
  }

  async function createList() {
    const name = listName.trim();

    if (!name) {
      setError("Add a list name first.");
      return;
    }

    if (!workspaceReadId) {
      setError("Missing workspace. Refresh and try again.");
      return;
    }

    if (!projectId) {
      setError("Missing project. Select a project and try again.");
      return;
    }

    if (creating) return;

    setCreating(true);
    setError("");

    try {
      const listRef = doc(
        collection(
          db,
          "businesses",
          workspaceReadId,
          "Projects",
          projectId,
          "OutreachLists",
        ),
      );

      const now = serverTimestamp();

      const usedStageIds = new Set<string>();

      const normalizedStages = stages.map((stage, index) => {
        const stageName = stage.name.trim() || `Stage ${index + 1}`;
        const baseId = slugifyFirebaseId(stageName);
        let stageId = baseId;
        let duplicateIndex = 2;

        while (usedStageIds.has(stageId)) {
          stageId = `${baseId}_${duplicateIndex}`;
          duplicateIndex += 1;
        }

        usedStageIds.add(stageId);

        return {
          id: stageId,
          name: stageName,
          label: stageName,
          dot: stage.dot || "#94A3B8",
          color: stage.dot || "#94A3B8",
          order: index,
          active: true,
          deleted: false,
        };
      });

      const batch = writeBatch(db);

      batch.set(listRef, {
        id: listRef.id,

        name,
        title: name,
        listName: name,

        emoji: selectedTemplate.emoji,
        type: "outreach_list",
        listType: "outreach",
        recordType: "companies",

        templateId: selectedTemplate.id,
        templateName: selectedTemplate.name,
        templateDescription: selectedTemplate.description,
        previewImage: selectedTemplate.previewImage,

        useCases: selectedTemplate.useCases || [],
        tags: selectedTemplate.tags || [],

        defaultView: "pipeline",
        stageCount: normalizedStages.length,
        stages: normalizedStages,

        leadCount: 0,
        contactCount: 0,
        totalContacts: 0,

        ownerUid: workspaceReadId,
        ownerUidForReads: workspaceReadId,
        businessId: businessId || workspaceReadId,
        workspaceId: workspaceId || workspaceReadId,
        projectId,

        firestorePath: `businesses/${workspaceReadId}/Projects/${projectId}/OutreachLists/${listRef.id}`,

        active: true,
        archived: false,
        deleted: false,

        createdAt: now,
        updatedAt: now,
      });

      normalizedStages.forEach((stage) => {
        const stageRef = doc(
          db,
          "businesses",
          workspaceReadId,
          "Projects",
          projectId,
          "OutreachLists",
          listRef.id,
          "Stages",
          stage.id,
        );

        batch.set(stageRef, {
          ...stage,
          outreachListId: listRef.id,

          ownerUid: workspaceReadId,
          ownerUidForReads: workspaceReadId,
          businessId: businessId || workspaceReadId,
          workspaceId: workspaceId || workspaceReadId,
          projectId,

          firestorePath: `businesses/${workspaceReadId}/Projects/${projectId}/OutreachLists/${listRef.id}/Stages/${stage.id}`,

          createdAt: now,
          updatedAt: now,
        });
      });

      await batch.commit();

      router.push(
        buildScopedHrefWithParams("/outreach", currentScopeForLinks, {
          outreachListId: listRef.id,
          view: "detail",
        }),
      );
    } catch (err) {
      console.error("Failed to create outreach list:", err);
      setError("Could not create the list. Try again.");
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
                Use cases
              </p>

              <div className="space-y-1">
                {USE_CASES.map((item) => {
                  const active = selectedUseCases.has(item.label);
                  const Icon = item.icon;

                  return (
                    <button
                      key={item.label}
                      type="button"
                      onClick={() => toggleUseCase(item.label)}
                      className="flex h-9 w-full items-center gap-2 rounded-[8px] px-1.5 text-left transition-colors hover:bg-[#FBFBFB]"
                    >
                      <span
                        className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px]"
                        style={{ backgroundColor: item.color }}
                      >
                        <Icon
                          className="h-[13px] w-[13px] text-[#3D3935]"
                          strokeWidth={2.1}
                        />
                      </span>

                      <span className="min-w-0 flex-1 truncate text-[14px] font-medium text-[#2F2F35]">
                        {item.label}
                      </span>

                      <span
                        className={[
                          "flex h-[19px] w-[19px] items-center justify-center rounded-[6px] border text-white transition-colors",
                          active
                            ? "border-[#4F3BF4] bg-[#4F3BF4]"
                            : "border-[#E2E2E2] bg-white",
                        ].join(" ")}
                      >
                        {active ? <Check className="h-3 w-3" /> : null}
                      </span>
                    </button>
                  );
                })}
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
                          <TinyPipelinePreview template={template} />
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
                                className="rounded-[5px] px-2 py-0.5 text-[12px] font-medium"
                                style={getTagPillStyle(tag, tagIndex)}
                              >
                                {tag}
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="hidden items-center gap-1 text-[#999] lg:flex">
                          <StageCountBadge count={template.stages.length} />
                          <span className="rounded-[7px] bg-[#F5F5F5] px-2 py-1 text-[11px] font-semibold">
                            ▦
                          </span>
                          <span className="rounded-[7px] bg-[#F5F5F5] px-2 py-1 text-[11px] font-semibold">
                            ▣
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex h-[48px] items-center justify-between border-t border-[#EDEDED] bg-white px-4">
                <div className="flex items-center gap-2 text-[13px] font-medium text-[#777]">
                  <span className="rounded-[6px] border border-[#E5E5E5] px-1.5 py-0.5">
                    ↑
                  </span>
                  <span className="rounded-[6px] border border-[#E5E5E5] px-1.5 py-0.5">
                    ↓
                  </span>
                  Navigate
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={startFromScratch}
                    className="h-8 rounded-[8px] bg-white px-3 text-[13px] font-semibold text-[#333] shadow-[0_1px_3px_rgba(0,0,0,0.08)] ring-1 ring-[#E6E6E6] hover:bg-[#F7F7F7]"
                  >
                    Start from Scratch ↵
                  </button>

                  <button
                    type="button"
                    onClick={() => setScreen("preview")}
                    className="h-8 rounded-[8px] bg-[#8677FF] px-3 text-[13px] font-semibold text-white shadow-[0_1px_3px_rgba(0,0,0,0.12)] hover:bg-[#5B48F5]"
                  >
                    Preview template ↵
                  </button>
                </div>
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
                  <FullPipelinePreview template={selectedTemplate} />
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
                  className="h-8 rounded-[8px] bg-[#8677FF] px-3 text-[13px] font-semibold text-white hover:bg-[#5B48F5]"
                >
                  Use this template ↵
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
                  <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-[14px] bg-[#F5F3FF] text-[22px]">
                    {selectedTemplate.emoji}
                  </div>

                  <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#111]">
                    Create outreach list
                  </h1>

                  <p className="mt-2 text-[14px] font-medium leading-[1.5] text-[#777]">
                    Name this pipeline and choose the stages users will move
                    leads through.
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
                      className="h-11 w-full rounded-[11px] border border-[#E5E5E5] bg-white px-3 text-[15px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#4F3BF4] focus:ring-2 focus:ring-[#DAD9FC]"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-[12px] font-semibold text-[#777]">
                      Pipeline stages
                    </label>

                    <div className="flex flex-wrap gap-2">
                      {stages.map((stage, index) => (
                        <span
                          key={`${stage.name}-${index}`}
                          className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-[#E5E5E5] bg-white px-3 text-[13px] font-medium text-[#333]"
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{ backgroundColor: stage.dot }}
                          />
                          {stage.name}

                          {stages.length > 1 ? (
                            <button
                              type="button"
                              onClick={() =>
                                setStages((previous) =>
                                  previous.filter((_, i) => i !== index),
                                )
                              }
                              className="ml-1 text-[#B4B4B4] hover:text-[#111]"
                            >
                              ×
                            </button>
                          ) : null}
                        </span>
                      ))}
                    </div>

                    <div className="mt-3 flex gap-2">
                      <input
                        value={newStageName}
                        onChange={(event) =>
                          setNewStageName(event.target.value)
                        }
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            addStage();
                          }
                        }}
                        placeholder="Add stage"
                        className="h-9 flex-1 rounded-[10px] border border-[#E5E5E5] px-3 text-[13px] font-medium text-[#111] outline-none placeholder:text-[#B4B4B4] focus:border-[#4F3BF4]"
                      />

                      <button
                        type="button"
                        onClick={addStage}
                        className="flex h-9 w-9 items-center justify-center rounded-[10px] border border-[#E5E5E5] text-[#777] hover:bg-[#F7F7F7] hover:text-[#111]"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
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
                  className="h-9 rounded-[8px] px-3.5 text-[13px] font-semibold text-[#666] hover:bg-[#F7F7F7]"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  disabled={!listName.trim() || creating}
                  onClick={() => void createList()}
                  className="h-9 rounded-[8px] bg-[#8677FF] px-4 text-[13px] font-semibold text-white hover:bg-[#5B48F5] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {creating ? "Creating…" : "Create list"}
                </button>
              </div>
            </>
          ) : null}
        </main>
      </motion.div>
    </div>
  );
}