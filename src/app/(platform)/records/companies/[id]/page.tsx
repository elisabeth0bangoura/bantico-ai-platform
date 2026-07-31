"use client";

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useParams, useRouter } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BadgeDollarSign,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  CheckSquare2,
  ChevronDown,
  ChevronUp,
  CircleHelp,
  DollarSign,
  FileText,
  Files,
  Folder,
  Globe2,
  HeartHandshake,
  ListPlus,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  Reply,
  Search,
  Sparkles,
  Star,
  Target,
  UserRound,
  Clock3,
  ArrowUpRight,
  Signal,
  ShieldCheck,
  StickyNote,
  Tag,
  Users,
  Workflow,
  X,
} from "lucide-react";

type Company = {
  id: string;
  name: string;
  domain: string;
  description: string;
  country: string;
  foundationDate: string;
  twitterFollowers: number;
  twitter: string;
  linkedin: string;
};

type CompanyEmail = {
  id: string;
  subject: string;
  preview: string;
  label: string;
  time: string;
  senderName: string;
  senderEmail: string;
  unread?: boolean;
};

type TabId =
  | "overview"
  | "activity"
  | "emails"
  | "calls"
  | "team"
  | "notes"
  | "tasks"
  | "files";

type EditableCompanyField =
  | "name"
  | "domain"
  | "description"
  | "country";

const STORAGE_KEY = "bantico:companies:v2";
const LEFT_WIDTH_KEY = "bantico:company-detail-left-width:v2";

const FALLBACK_COMPANIES: Company[] = [
  {
    id: "company-001",
    name: "Gymshark",
    domain: "gymshark.com",
    description:
      "Gymshark is a fitness apparel and accessories brand built around a global community of athletes and creators.",
    country: "United Kingdom",
    foundationDate: "2012",
    twitterFollowers: 377000,
    twitter: "Gymshark",
    linkedin: "gymshark",
  },
  {
    id: "company-002",
    name: "Glossier",
    domain: "glossier.com",
    description:
      "Glossier is a beauty company known for direct customer relationships, community-led product development, and social commerce.",
    country: "United States",
    foundationDate: "2014",
    twitterFollowers: 96500,
    twitter: "glossier",
    linkedin: "glossier",
  },
  {
    id: "company-003",
    name: "Allbirds",
    domain: "allbirds.com",
    description:
      "Allbirds designs footwear and apparel using natural materials with a focus on comfort and lower-impact production.",
    country: "United States",
    foundationDate: "2015",
    twitterFollowers: 31000,
    twitter: "Allbirds",
    linkedin: "allbirds",
  },
  {
    id: "company-004",
    name: "Rhode",
    domain: "rhodeskin.com",
    description:
      "Rhode is a skincare brand focused on simple routines, creator-led marketing, and direct-to-consumer community growth.",
    country: "United States",
    foundationDate: "2022",
    twitterFollowers: 125000,
    twitter: "rhode",
    linkedin: "rhode-skin",
  },
  {
    id: "company-005",
    name: "Fashion Nova",
    domain: "fashionnova.com",
    description:
      "Fashion Nova is a social-first fashion retailer known for fast merchandising, creator partnerships, and high-volume community engagement.",
    country: "United States",
    foundationDate: "2006",
    twitterFollowers: 228000,
    twitter: "FashionNova",
    linkedin: "fashion-nova",
  },
  {
    id: "company-006",
    name: "SKIMS",
    domain: "skims.com",
    description:
      "SKIMS develops shapewear, underwear, and apparel with a strong direct-to-consumer and social commerce presence.",
    country: "United States",
    foundationDate: "2019",
    twitterFollowers: 182000,
    twitter: "skims",
    linkedin: "skimsbody",
  },
  {
    id: "company-007",
    name: "Huel",
    domain: "huel.com",
    description:
      "Huel creates nutritionally complete food products and serves an active online customer community across multiple markets.",
    country: "United Kingdom",
    foundationDate: "2015",
    twitterFollowers: 56000,
    twitter: "huel",
    linkedin: "huel",
  },
  {
    id: "company-008",
    name: "VaynerMedia",
    domain: "vaynermedia.com",
    description:
      "VaynerMedia is a creative and media agency helping brands develop social-first marketing strategies and campaigns.",
    country: "United States",
    foundationDate: "2009",
    twitterFollowers: 138000,
    twitter: "VaynerMedia",
    linkedin: "vaynermedia",
  },
  {
    id: "company-009",
    name: "Lemlist",
    domain: "lemlist.com",
    description:
      "Lemlist provides sales engagement software for personalized multichannel outreach and prospecting workflows.",
    country: "France",
    foundationDate: "2018",
    twitterFollowers: 15000,
    twitter: "lemlist",
    linkedin: "lemlist",
  },
  {
    id: "company-010",
    name: "HubSpot",
    domain: "hubspot.com",
    description:
      "HubSpot provides CRM, marketing, sales, content, commerce, and customer service software for growing businesses.",
    country: "United States",
    foundationDate: "2006",
    twitterFollowers: 829000,
    twitter: "HubSpot",
    linkedin: "hubspot",
  },
  {
    id: "company-011",
    name: "Canva",
    domain: "canva.com",
    description:
      "Canva is a visual communication platform used by individuals and teams to create, collaborate on, and publish designs.",
    country: "Australia",
    foundationDate: "2013",
    twitterFollowers: 309000,
    twitter: "canva",
    linkedin: "canva",
  },
  {
    id: "company-012",
    name: "Notion",
    domain: "notion.so",
    description:
      "Notion provides a connected workspace for documents, projects, knowledge, and lightweight databases.",
    country: "United States",
    foundationDate: "2013",
    twitterFollowers: 527000,
    twitter: "NotionHQ",
    linkedin: "notionhq",
  },
  {
    id: "company-013",
    name: "Intercom",
    domain: "intercom.com",
    description:
      "Intercom develops customer service and messaging software for support, engagement, and automated assistance.",
    country: "United States",
    foundationDate: "2011",
    twitterFollowers: 42300,
    twitter: "intercom",
    linkedin: "intercom",
  },
  {
    id: "company-014",
    name: "Typeform",
    domain: "typeform.com",
    description:
      "Typeform provides interactive forms, surveys, and data collection experiences for businesses and creators.",
    country: "Spain",
    foundationDate: "2012",
    twitterFollowers: 29400,
    twitter: "typeform",
    linkedin: "typeform-com",
  },
  {
    id: "company-015",
    name: "Figma",
    domain: "figma.com",
    description:
      "Figma is a collaborative product development platform for interface design, prototyping, and developer handoff.",
    country: "United States",
    foundationDate: "2012",
    twitterFollowers: 456000,
    twitter: "figma",
    linkedin: "figma",
  },
  {
    id: "company-016",
    name: "Klaviyo",
    domain: "klaviyo.com",
    description:
      "Klaviyo provides marketing automation, customer data, email, and messaging tools for commerce businesses.",
    country: "United States",
    foundationDate: "2012",
    twitterFollowers: 32000,
    twitter: "klaviyo",
    linkedin: "klaviyo",
  },
  {
    id: "company-017",
    name: "MVMT",
    domain: "mvmt.com",
    description:
      "MVMT is a direct-to-consumer accessories brand known for social media marketing and creator partnerships.",
    country: "United States",
    foundationDate: "2013",
    twitterFollowers: 44000,
    twitter: "mvmt",
    linkedin: "mvmtwatches",
  },
  {
    id: "company-018",
    name: "Ritual",
    domain: "ritual.com",
    description:
      "Ritual is a health and wellness company offering subscription products with transparent sourcing and direct customer education.",
    country: "United States",
    foundationDate: "2016",
    twitterFollowers: 17800,
    twitter: "ritual",
    linkedin: "ritual",
  },
  {
    id: "company-019",
    name: "Shopify",
    domain: "shopify.com",
    description:
      "Shopify provides commerce infrastructure for merchants to sell online, in person, and across social channels.",
    country: "Canada",
    foundationDate: "2006",
    twitterFollowers: 431000,
    twitter: "Shopify",
    linkedin: "shopify",
  },
  {
    id: "company-020",
    name: "Reddit",
    domain: "reddit.com",
    description:
      "Reddit is a network of communities where people discuss interests, ask questions, share experiences, and discover information.",
    country: "United States",
    foundationDate: "2005",
    twitterFollowers: 1100000,
    twitter: "Reddit",
    linkedin: "reddit-com",
  },
  {
    id: "company-021",
    name: "Attio",
    domain: "attio.com",
    description:
      "Attio is a flexible customer relationship platform for teams that want configurable records, views, and workflows.",
    country: "United Kingdom",
    foundationDate: "2019",
    twitterFollowers: 21000,
    twitter: "attio",
    linkedin: "attio",
  },
  {
    id: "company-022",
    name: "Lightfield",
    domain: "lightfield.app",
    description:
      "Lightfield develops an AI-native CRM designed to turn communication context into structured customer records and workflows.",
    country: "United States",
    foundationDate: "2024",
    twitterFollowers: 4800,
    twitter: "lightfieldapp",
    linkedin: "lightfield-app",
  },
  {
    id: "company-023",
    name: "Manychat",
    domain: "manychat.com",
    description:
      "Manychat provides messaging automation for social platforms, helping businesses manage conversations and campaign flows.",
    country: "United States",
    foundationDate: "2015",
    twitterFollowers: 9900,
    twitter: "manychat",
    linkedin: "manychat",
  },
  {
    id: "company-024",
    name: "Folk",
    domain: "folk.app",
    description:
      "Folk is a collaborative CRM for organizing contacts, enriching profiles, and managing relationship-based workflows.",
    country: "France",
    foundationDate: "2020",
    twitterFollowers: 7600,
    twitter: "FolkHQ",
    linkedin: "folk-crm",
  },
];

const CATEGORY_STYLES = [
  "border-[#ead47f] bg-[#fff5bd] text-[#795f00]",
  "border-[#f0cf7d] bg-[#fff0c9] text-[#874d00]",
  "border-[#a9dce9] bg-[#ddf7ff] text-[#056c87]",
  "border-[#cfc0ff] bg-[#f5f0ff] text-[#6238b5]",
  "border-[#dce887] bg-[#f4fbcb] text-[#536300]",
  "border-[#f1b9d1] bg-[#feecf3] text-[#b81c5d]",
  "border-[#a8e6c8] bg-[#e0fced] text-[#007d53]",
];

const CATEGORIES = [
  "Mobile",
  "Internet",
  "Web Services & Apps",
  "Broadcasting",
  "B2C",
  "Publishing",
  "Technology",
];

const TABS: Array<{
  id: TabId;
  label: string;
  icon: React.ReactNode;
}> = [
  {
    id: "overview",
    label: "Overview",
    icon: <BriefcaseBusiness className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "activity",
    label: "Activity",
    icon: <Activity className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "emails",
    label: "Emails",
    icon: <Mail className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "calls",
    label: "Calls",
    icon: <Phone className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "team",
    label: "Team",
    icon: <Users className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "notes",
    label: "Notes",
    icon: <StickyNote className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: <CheckSquare2 className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
  {
    id: "files",
    label: "Files",
    icon: <Folder className="h-[14px] w-[14px]" strokeWidth={1.7} />,
  },
];

function loadCompanies(): Company[] {
  if (typeof window === "undefined") return FALLBACK_COMPANIES;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return FALLBACK_COMPANIES;
    const parsed = JSON.parse(raw) as Company[];
    return Array.isArray(parsed) && parsed.length > 0
      ? parsed
      : FALLBACK_COMPANIES;
  } catch {
    return FALLBACK_COMPANIES;
  }
}

function saveCompanies(companies: Company[]) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(companies));
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/$/, "");
}

function companyLogoUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${encodeURIComponent(
    normalizeDomain(domain),
  )}/w/128/h/128?c=1idHhyM4UatCQKFblcg`;
}


function companyMetrics(company: Company) {
  const followers = company.twitterFollowers ?? 0;

  if (followers >= 800000) {
    return { arr: "$1B-$10B", employees: "5K-10K", strength: "Very strong" };
  }
  if (followers >= 300000) {
    return { arr: "$100M-$1B", employees: "1K-5K", strength: "Strong" };
  }
  if (followers >= 100000) {
    return { arr: "$50M-$100M", employees: "500-1K", strength: "Moderate" };
  }
  if (followers >= 30000) {
    return { arr: "$10M-$50M", employees: "100-500", strength: "Weak" };
  }
  return { arr: "$1M-$10M", employees: "10-100", strength: "Very weak" };
}


function opportunityIntelligence(company: Company) {
  const followers = Math.max(0, company.twitterFollowers ?? 0);
  const seed = Array.from(`${company.id}:${company.domain}`).reduce(
    (total, character) => total + character.charCodeAt(0),
    0,
  );

  const fit = Math.min(98, 76 + (seed % 22));
  const intent = Math.min(96, 62 + ((seed * 3) % 34));
  const timing = Math.min(94, 58 + ((seed * 5) % 36));
  const reachability = Math.min(97, 68 + ((seed * 7) % 29));

  const estimatedSeats =
    followers >= 300000 ? 40 : followers >= 100000 ? 24 : followers >= 30000 ? 12 : 6;
  const estimatedDealValue = estimatedSeats * 89 * 12;

  const decisionMakers = [
    { name: "Maya Chen", role: "VP of Revenue" },
    { name: "Daniel Weber", role: "Head of Sales" },
    { name: "Amina Diallo", role: "Chief Growth Officer" },
    { name: "Sofia Martinez", role: "Director of Business Development" },
  ];
  const buyer = decisionMakers[seed % decisionMakers.length];

  return {
    fit,
    intent,
    timing,
    reachability,
    estimatedSeats,
    estimatedDealValue,
    buyer,
    whyFit: `${company.name} matches the target profile based on its market, company maturity, and active go-to-market footprint.`,
    whyNow: `${company.name} is showing a timely growth signal that suggests its team may be evaluating new revenue workflows now.`,
    nextAction: `Contact ${buyer.name}, ${buyer.role}, with a concise message referencing the current signal and the specific workflow Bantico can improve.`,
    source: company.domain ? `${company.domain} and public company signals` : "Public company signals",
  };
}

function scoreTone(score: number) {
  if (score >= 85) return "border-[#a8e6c8] bg-[#e0fced] text-[#007d53]";
  if (score >= 70) return "border-[#b9cdf8] bg-[#e5eeff] text-[#215bc4]";
  if (score >= 55) return "border-[#f0cf7d] bg-[#fff3cc] text-[#874d00]";
  return "border-[#efb4b4] bg-[#ffebeb] text-[#ba2525]";
}

function OpportunityScore({
  label,
  score,
}: {
  label: string;
  score: number;
}) {
  return (
    <div
      className="flex min-w-0 items-center  justify-between gap-[8px] border px-[10px] py-[8px]"
      style={{  }}
    >
      <span className="truncate text-[13px] text-[#66686d]">{label}</span>
      <span
        className={`shrink-0 border rounded-[30px] px-[7px] py-[1px] text-[12px] font-[650] ${scoreTone(score)}`}
        style={{borderRadius: 999}}
      >
        {score}
      </span>
    </div>
  );
}

function strengthColor(strength: string) {
  if (strength === "Very strong") return "#02ad6e";
  if (strength === "Strong") return "#4d8ee8";
  if (strength === "Moderate") return "#f5a300";
  if (strength === "Weak") return "#f97514";
  return "#ff5454";
}

function companyEmails(company: Company): CompanyEmail[] {
  const companyAddress = company.domain
    ? `hello@${normalizeDomain(company.domain)}`
    : "contact@company.com";

  return [
    {
      id: `${company.id}-email-1`,
      subject: `Follow-up: ${company.name}`,
      preview: "Checking in about the opportunity and the next steps.",
      label: "Opportunity",
      time: "2 days ago",
      senderName: "Elisabeth Bangoura",
      senderEmail: "elisabeth97bangoura@gmail.com",
      unread: true,
    },
    {
      id: `${company.id}-email-2`,
      subject: `Re: Introduction to ${company.name}`,
      preview: "Sharing the workflow and customer context we discussed.",
      label: "Company",
      time: "5 days ago",
      senderName: company.name,
      senderEmail: companyAddress,
    },
    {
      id: `${company.id}-email-3`,
      subject: `Intro to ${company.name}`,
      preview: "A quick introduction and overview of the opportunity.",
      label: "Company",
      time: "1 week ago",
      senderName: "Elisabeth Bangoura",
      senderEmail: "elisabeth97bangoura@gmail.com",
    },
    {
      id: `${company.id}-email-4`,
      subject: `${company.name} — product questions and next steps`,
      preview: "Here is the summary of the questions, requirements, and follow-up items.",
      label: "Follow-up",
      time: "2 weeks ago",
      senderName: company.name,
      senderEmail: companyAddress,
    },
    {
      id: `${company.id}-email-5`,
      subject: `Meeting recap: ${company.name}`,
      preview: "Thanks again for the conversation. I added the key notes and decisions here.",
      label: "Company",
      time: "3 weeks ago",
      senderName: "Elisabeth Bangoura",
      senderEmail: "elisabeth97bangoura@gmail.com",
    },
  ];
}

function IconButton({
  label,
  children,
  disabled = false,
  onClick,
}: {
  label: string;
  children: React.ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#66686c] transition-colors hover:bg-black/[0.045] disabled:cursor-default disabled:text-[#c5c6c9] disabled:hover:bg-transparent"
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function ActionButton({
  icon,
  children,
  onClick,
  compact = false,
  keepLabel = false,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  onClick?: () => void;
  compact?: boolean;
  keepLabel?: boolean;
}) {
  const iconOnly = compact && !keepLabel;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={iconOnly ? String(children) : undefined}
      title={iconOnly ? String(children) : undefined}
      className={[
        "flex h-[32px] min-w-0 items-center justify-center border border-[#e1e2e5] bg-white text-[14px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.025)] transition-colors hover:bg-[#f8f8f8]",
        iconOnly
          ? "w-[32px] shrink-0 px-0"
          : "flex-1 gap-[7px] px-[10px]",
      ].join(" ")}
      style={{ borderRadius: 8 }}
    >
      <span className="shrink-0 text-[#65676b]">{icon}</span>
      {iconOnly ? null : <span className="truncate">{children}</span>}
    </button>
  );
}

function CompanyLogo({ company }: { company: Company }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => setFailed(false), [company.domain]);

  const initials = company.name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join("")
    .toUpperCase();

  return (
    <span
      className="flex h-[30px] w-[30px] shrink-0 items-center justify-center overflow-hidden border border-[#e2e3e6] bg-white text-[12px] font-[650] text-[#6d6f73]"
      style={{ borderRadius: 8 }}
    >
      {!failed && company.domain ? (
        <img
          src={companyLogoUrl(company.domain)}
          alt=""
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        initials || <Building2 className="h-[17px] w-[17px]" />
      )}
    </span>
  );
}

function EditableTitle({
  value,
  onSave,
}: {
  value: string;
  onSave: (value: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => setDraft(value), [value]);

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          const next = draft.trim();
          if (next) onSave(next);
          else setDraft(value);
          setEditing(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
          if (event.key === "Escape") {
            setDraft(value);
            setEditing(false);
          }
        }}
        className="h-[30px] min-w-0 flex-1 border border-[#80acff] bg-white px-[7px] text-[15px] font-[600] text-[#202124] outline-none ring-2 ring-[#266df01a]"
        style={{ borderRadius: 7 }}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className="min-w-0 truncate text-left text-[15px] font-[600] text-[#222326] hover:underline hover:decoration-[#c7c8cb] hover:underline-offset-[3px]"
      title="Click to edit company name"
    >
      {value}
    </button>
  );
}

function DetailRow({
  icon,
  label,
  value,
  link,
  multiline = false,
  onSave,
  labelWidth = 230,
  compact = false,
  emptyText,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  link?: string;
  multiline?: boolean;
  onSave: (value: string) => void;
  labelWidth?: number;
  compact?: boolean;
  emptyText?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);

  useEffect(() => setDraft(value), [value]);

  function commit() {
    onSave(draft.trim());
    setEditing(false);
  }

  const showMultiline = multiline && !compact;

  return (
    <div
      className={[
        "grid min-h-[32px] items-start gap-[10px] px-[18px]",
        showMultiline ? "py-[5px]" : "py-[2px]",
      ].join(" ")}
      style={{
        gridTemplateColumns: `${labelWidth}px minmax(0, 1fr)`,
      }}
    >
      <div className="flex min-w-0 items-center gap-[8px] pt-[4px] text-[14px] text-[#66686d]">
        <span className="flex h-[15px] w-[15px] shrink-0 items-center justify-center text-[#8a8c90]">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </div>

      {editing ? (
        showMultiline ? (
          <textarea
            autoFocus
            value={draft}
            rows={3}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                setDraft(value);
                setEditing(false);
              }
              if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                event.currentTarget.blur();
              }
            }}
            className="min-h-[62px] w-full resize-none border border-[#80acff] bg-white px-[7px] py-[5px] text-[14px] leading-[1.45] text-[#303236] outline-none ring-2 ring-[#266df01a]"
            style={{ borderRadius: 7 }}
          />
        ) : (
          <input
            autoFocus
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") {
                setDraft(value);
                setEditing(false);
              }
            }}
            className="h-[28px] w-full border border-[#80acff] bg-white px-[7px] text-[14px] text-[#303236] outline-none ring-2 ring-[#266df01a]"
            style={{ borderRadius: 7 }}
          />
        )
      ) : link && value ? (
        <div className="group flex min-w-0 items-center gap-[6px] pt-[3px]">
          <a
            href={link}
            target="_blank"
            rel="noreferrer"
            className="min-w-0 truncate text-[14px] text-[#266df0] underline decoration-[#c7d8fb] underline-offset-[3px]"
          >
            {value}
          </a>
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9a9ca0] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
            style={{ borderRadius: 6 }}
            aria-label={`Edit ${label}`}
          >
            <Pencil className="h-[12px] w-[12px]" strokeWidth={1.7} />
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={[
            "group min-w-0 text-left text-[14px] leading-[1.45]",
            value ? "text-[#303236]" : "text-[#96989c]",
            showMultiline ? "pt-[3px]" : "h-[28px] truncate",
          ].join(" ")}
          title={`Click to edit ${label.toLowerCase()}`}
        >
          {value || emptyText || `Set ${label.toLowerCase()}...`}
        </button>
      )}
    </div>
  );
}

function SectionHeader({
  title,
  right,
  open,
  onToggle,
}: {
  title: string;
  right?: React.ReactNode;
  open?: boolean;
  onToggle?: () => void;
}) {
  return (
    <div className="flex h-[38px] items-center justify-between px-[18px]">
      <button
        type="button"
        onClick={onToggle}
        className="flex items-center gap-[5px] text-[14px] font-[550] text-[#4d4f53]"
      >
        {title}
        {typeof open === "boolean" ? (
          open ? (
            <ChevronUp className="h-[12px] w-[12px] text-[#8c8e92]" />
          ) : (
            <ChevronDown className="h-[12px] w-[12px] text-[#8c8e92]" />
          )
        ) : null}
      </button>
      {right}
    </div>
  );
}

function HighlightCard({
  title,
  icon,
  children,
  accent,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  accent?: string;
}) {
  return (
    <div
      className="relative flex min-h-[78px] min-w-0 flex-col overflow-hidden border border-[#e3e4e7] bg-white"
      style={{ borderRadius: 12 }}
    >
      {accent ? (
        <span
          className="absolute left-0 top-0 h-full w-[3px]"
          style={{ backgroundColor: accent }}
        />
      ) : null}
      <div className="flex min-w-0 items-center justify-between gap-[8px] px-[10px] pb-[4px] pt-[8px] text-[13px] text-[#66686d]">
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-[#9a9ca0]">{icon}</span>
      </div>
      <div className="flex min-h-0 flex-1 items-center px-[10px] pb-[8px] text-[14px] text-[#303236]">
        {children}
      </div>
    </div>
  );
}

function PanelSectionTitle({
  title,
  count,
  action,
}: {
  title: string;
  count?: string | number;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex h-[34px] items-center justify-between px-[8px]">
      <div className="flex min-w-0 items-center gap-[6px]">
        <h2 className="text-[14px] font-[550] text-[#4d4f53]">{title}</h2>
        {typeof count !== "undefined" ? (
          <span
            className="px-[5px] py-[1px] text-[12px] font-[500] text-[#74767a]"
            style={{ borderRadius: 9999, background: "#f1f2f3" }}
          >
            {count}
          </span>
        ) : null}
      </div>
      {action}
    </div>
  );
}

function TimelineItem({
  icon,
  title,
  description,
  time,
  children,
  last = false,
}: {
  icon: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  time: string;
  children?: React.ReactNode;
  last?: boolean;
}) {
  return (
    <div className="relative grid grid-cols-[28px_minmax(0,1fr)] gap-[10px]">
      {!last ? (
        <span
          aria-hidden="true"
          className="absolute left-[13px] top-[28px] bottom-[-12px] w-px bg-[#e4e5e8]"
        />
      ) : null}

      <span className="relative z-[1] flex h-[28px] w-[28px] items-center justify-center rounded-full border border-[#dedfe3] bg-white text-[#77797d] shadow-[0_1px_2px_rgba(16,17,18,0.04)]">
        {icon}
      </span>

      <div className="min-w-0 pb-[12px]">
        <div className="flex min-w-0 items-start justify-between gap-[12px] pt-[3px]">
          <div className="min-w-0 flex-1 text-[13px] leading-[1.45] text-[#3f4145]">
            {title}
          </div>
          <span className="shrink-0 pt-[1px] text-[12px] text-[#96989c]">{time}</span>
        </div>

        {description ? (
          <div className="mt-[2px] text-[12px] leading-[1.45] text-[#85878b]">
            {description}
          </div>
        ) : null}

        {children ? <div className="mt-[7px]">{children}</div> : null}
      </div>
    </div>
  );
}

function CommunicationCard({
  email,
  onOpen,
}: {
  email: CompanyEmail;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="block w-full rounded-[10px] border border-[#e1e2e5] bg-white px-[11px] py-[9px] text-left shadow-[0_1px_2px_rgba(16,17,18,0.025)] transition-colors hover:bg-[#fafafa]"
    >
      <div className="flex min-w-0 items-center gap-[7px]">
        <EmailAvatar email={email} />
        <span className="min-w-0 flex-1 truncate text-[12px] font-[600] text-[#505257]">
          {email.senderName}
        </span>
        <EmailLabel label={email.label} />
      </div>

      <div className="mt-[7px] truncate text-[13px] font-[600] text-[#303236]">
        {email.subject}
      </div>
      <div className="mt-[2px] line-clamp-2 text-[12px] leading-[1.45] text-[#77797d]">
        {email.preview}
      </div>
    </button>
  );
}

function EmailAvatar({ email }: { email: CompanyEmail }) {
  const [failed, setFailed] = useState(false);
  const enrichmentUrl = `https://cdn.attio.com/resources/enrichment/email_address/${encodeURIComponent(
    email.senderEmail,
  )}`;

  return (
    <span
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center overflow-hidden border border-[#e2e3e6] bg-[#f1f2f3] text-[11px] font-[650] text-[#77797d]"
      style={{ borderRadius: 9999 }}
    >
      {!failed ? (
        <img
          src={enrichmentUrl}
          alt=""
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        email.senderName.charAt(0).toUpperCase()
      )}
    </span>
  );
}

function EmailLabel({ label }: { label: string }) {
  const style =
    label === "Opportunity"
      ? "border-[#f1c69d] bg-[#feeee1] text-[#9e3f00]"
      : label === "Follow-up"
        ? "border-[#cfc0ff] bg-[#f5f0ff] text-[#6238b5]"
        : "border-[#b2e7cd] bg-[#e0fced] text-[#007d53]";

  return (
    <span
      className={`shrink-0 border px-[6px] py-[1px] text-[12px] leading-[16px] ${style}`}
      style={{ borderRadius: 6 }}
    >
      {label}
    </span>
  );
}

function EmailRow({
  email,
  onClick,
  roomy = false,
}: {
  email: CompanyEmail;
  onClick?: () => void;
  roomy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "group flex w-full min-w-0 items-center gap-[10px] border-b border-[#ececef] px-[10px] text-left last:border-b-0 hover:bg-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#80acff]",
        roomy ? "min-h-[48px]" : "min-h-[36px]",
      ].join(" ")}
      style={{ borderRadius: 0 }}
    >
      <EmailAvatar email={email} />

      <div className="flex min-w-0 flex-1 items-center gap-[8px]">
        <span
          className={[
            "min-w-0 shrink truncate text-[14px] text-[#303236]",
            email.unread ? "font-[650]" : "font-[550]",
          ].join(" ")}
        >
          {email.subject}
        </span>

        <span className="hidden min-w-0 flex-1 items-center gap-[5px] truncate text-[13px] text-[#7a7c80] md:flex">
          <Reply className="h-[11px] w-[11px] shrink-0 text-[#9a9ca0]" strokeWidth={1.8} />
          <span className="truncate">{email.preview}</span>
        </span>
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-[8px]">
        <EmailLabel label={email.label} />
        <span className="w-[72px] shrink-0 text-right text-[13px] text-[#8b8d91]">
          {email.time}
        </span>
      </div>
    </button>
  );
}

function EmailsTab({
  company,
  onCompose,
  onOpenEmail,
}: {
  company: Company;
  onCompose: () => void;
  onOpenEmail: (email: CompanyEmail) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "company" | "opportunity">("all");
  const emails = useMemo(() => companyEmails(company), [company]);

  const filteredEmails = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();
    return emails.filter((email) => {
      const matchesFilter =
        filter === "all" ||
        (filter === "company" && email.label === "Company") ||
        (filter === "opportunity" && email.label === "Opportunity");

      const matchesQuery =
        !normalizedQuery ||
        email.subject.toLowerCase().includes(normalizedQuery) ||
        email.preview.toLowerCase().includes(normalizedQuery) ||
        email.senderName.toLowerCase().includes(normalizedQuery) ||
        email.senderEmail.toLowerCase().includes(normalizedQuery);

      return matchesFilter && matchesQuery;
    });
  }, [emails, filter, query]);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-white pt-[8px]">
      <div className="flex h-[42px] shrink-0 items-center justify-between gap-[12px] px-[18px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <h2 className="truncate text-[14px] font-[600] text-[#303236]">Emails</h2>
          <span
            className="bg-[#f1f2f3] px-[6px] py-[1px] text-[12px] font-[500] text-[#74767a]"
            style={{ borderRadius: 9999 }}
          >
            {emails.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onCompose}
          className="flex h-[30px] shrink-0 items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[14px] font-[550] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#f8f8f8]"
          style={{ borderRadius: 8 }}
        >
          <Mail className="h-[13px] w-[13px]" strokeWidth={1.8} />
          Compose email
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-[8px] border-y border-[#ececef] bg-[#fbfbfb] px-[18px] py-[8px]">
        <label
          className="flex h-[30px] min-w-0 flex-1 items-center gap-[7px] border border-[#dedfe2] bg-white px-[9px] text-[#77797d] shadow-[0_1px_2px_rgba(16,17,18,0.025)]"
          style={{ borderRadius: 8 }}
        >
          <Search className="h-[13px] w-[13px] shrink-0" strokeWidth={1.8} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search emails..."
            className="min-w-0 flex-1 bg-transparent text-[14px] text-[#303236] outline-none placeholder:text-[#9a9ca0]"
          />
        </label>

        <div
          className="flex h-[30px] shrink-0 items-center border border-[#dedfe2] bg-white p-[2px]"
          style={{ borderRadius: 8 }}
        >
          {([
            ["all", "All"],
            ["company", "Company"],
            ["opportunity", "Opportunity"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              className={[
                "h-[24px] px-[8px] text-[13px] transition-colors",
                filter === value
                  ? "bg-[#f1f2f3] font-[550] text-[#303236]"
                  : "text-[#77797d] hover:text-[#303236]",
              ].join(" ")}
              style={{ borderRadius: 6 }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-[18px] pb-[24px] pt-[12px]">
        <div
          className="overflow-hidden border border-[#e3e4e7] bg-white shadow-[0_1px_2px_rgba(16,17,18,0.02)]"
          style={{ borderRadius: 12 }}
        >
          {filteredEmails.length > 0 ? (
            filteredEmails.map((email) => (
              <EmailRow
                key={email.id}
                email={email}
                roomy
                onClick={() => onOpenEmail(email)}
              />
            ))
          ) : (
            <div className="flex min-h-[180px] flex-col items-center justify-center px-[24px] text-center">
              <span
                className="mb-[10px] flex h-[36px] w-[36px] items-center justify-center bg-[#f3f4f5] text-[#7f8185]"
                style={{ borderRadius: 12 }}
              >
                <Mail className="h-[17px] w-[17px]" strokeWidth={1.8} />
              </span>
              <div className="text-[14px] font-[600] text-[#303236]">No matching emails</div>
              <div className="mt-[4px] text-[13px] text-[#85878b]">
                Try a different search or filter.
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function EmptyTab({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex h-full min-h-[360px] items-center justify-center p-[24px]">
      <div className="flex max-w-[340px] flex-col items-center text-center">
        <span
          className="mb-[12px] flex h-[38px] w-[38px] items-center justify-center bg-[#f3f4f5] text-[#7f8185]"
          style={{ borderRadius: 12 }}
        >
          {icon}
        </span>
        <h2 className="text-[15px] font-[600] text-[#303236]">{title}</h2>
        <p className="mt-[5px] text-[14px] leading-[1.5] text-[#85878b]">
          {description}
        </p>
      </div>
    </div>
  );
}

export default function CompanyDetailPage() {
  const router = useRouter();
  const params = useParams<{ id?: string | string[] }>();
  const routeId = Array.isArray(params?.id) ? params.id[0] : params?.id;

  const rootRef = useRef<HTMLDivElement | null>(null);
  const tabBarRef = useRef<HTMLDivElement | null>(null);
  const [companies, setCompanies] = useState<Company[]>(FALLBACK_COMPANIES);
  const [hydrated, setHydrated] = useState(false);
  const [leftWidth, setLeftWidth] = useState(760);
  const [selectedTab, setSelectedTab] = useState<TabId>("overview");
  const [visibleTabCount, setVisibleTabCount] = useState(TABS.length);
  const [moreOpen, setMoreOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [listsOpen, setListsOpen] = useState(true);
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const [currentList, setCurrentList] = useState<string | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [approved, setApproved] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    const loaded = loadCompanies();
    setCompanies(loaded);
    const savedWidth = Number(window.localStorage.getItem(LEFT_WIDTH_KEY));
    if (Number.isFinite(savedWidth) && savedWidth >= 280 && savedWidth <= 920) {
      setLeftWidth(savedWidth);
    } else if (rootRef.current) {
      setLeftWidth(Math.round(rootRef.current.clientWidth * 0.6));
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveCompanies(companies);
  }, [companies, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(LEFT_WIDTH_KEY, String(Math.round(leftWidth)));
  }, [leftWidth, hydrated]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const observer = new ResizeObserver(() => {
      const maxWidth = Math.max(280, root.clientWidth - 420);
      setLeftWidth((current) => Math.min(current, maxWidth));
    });

    observer.observe(root);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2400);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const currentIndex = useMemo(() => {
    const index = companies.findIndex((company) => company.id === routeId);
    return index >= 0 ? index : 0;
  }, [companies, routeId]);

  const company = companies[currentIndex] ?? FALLBACK_COMPANIES[0];
  const metrics = useMemo(() => companyMetrics(company), [company]);
  const intelligence = useMemo(() => opportunityIntelligence(company), [company]);
  const emails = useMemo(() => companyEmails(company), [company]);

  const updateCompany = useCallback(
    (field: EditableCompanyField, value: string) => {
      setCompanies((current) =>
        current.map((item) =>
          item.id === company.id
            ? {
                ...item,
                [field]: field === "domain" ? normalizeDomain(value) : value,
              }
            : item,
        ),
      );
    },
    [company.id],
  );

  const navigateToIndex = useCallback(
    (index: number) => {
      const target = companies[index];
      if (!target) return;
      router.push(`/records/companies/${encodeURIComponent(target.id)}`);
    },
    [companies, router],
  );

  useEffect(() => {
    const element = tabBarRef.current;
    if (!element) return;

    const measure = () => {
      const width = element.clientWidth;
      const tabWidths = [92, 84, 92, 76, 78, 78, 78, 68];
      const moreWidth = 92;
      let used = 0;
      let count = 0;

      for (let index = 0; index < tabWidths.length; index += 1) {
        const remaining = tabWidths.length - (index + 1);
        const reserve = remaining > 0 ? moreWidth : 0;
        if (used + tabWidths[index] + reserve <= width - 10) {
          used += tabWidths[index];
          count += 1;
        } else {
          break;
        }
      }

      setVisibleTabCount(Math.max(1, count));
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  function startResize(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: leftWidth };

    const move = (moveEvent: PointerEvent) => {
      if (!dragRef.current || !rootRef.current) return;
      const delta = moveEvent.clientX - dragRef.current.startX;
      const rootWidth = rootRef.current.clientWidth;
      const next = Math.max(
        280,
        Math.min(rootWidth - 420, dragRef.current.startWidth + delta),
      );
      setLeftWidth(next);
    };

    const up = () => {
      dragRef.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  }

  const visibleTabs = TABS.slice(0, visibleTabCount);
  const hiddenTabs = TABS.slice(visibleTabCount);
  const selectedHidden = hiddenTabs.some((tab) => tab.id === selectedTab);

  const tabCounts: Partial<Record<TabId, string | number>> = {
    emails: company.domain ? emails.length : "–",
    calls: 0,
    team: 0,
    notes: 0,
    tasks: 0,
  };

  const compactActions = leftWidth < 560;
  const compactDetails = leftWidth < 500;
  const detailLabelWidth =
    leftWidth < 390 ? 86 : leftWidth < 560 ? 118 : leftWidth < 720 ? 170 : 230;
  const visibleCategoryCount =
    leftWidth < 430 ? 2 : leftWidth < 600 ? 4 : CATEGORIES.length;
  const visibleCategories = CATEGORIES.slice(0, visibleCategoryCount);
  const hiddenCategoryCount = CATEGORIES.length - visibleCategories.length;

  function formatNumber(estimatedDealValue: number): string {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      maximumFractionDigits: 0,
    }).format(Number.isFinite(estimatedDealValue) ? estimatedDealValue : 0);
  }

  return (
    <main
      ref={rootRef}
      data-bantico-company-detail=""
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-white text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => {
        setMoreOpen(false);
        setListMenuOpen(false);
      }}
    >
      <style>{`
        /*
         * Bantico has a global !important radius reset. These deliberately
         * high-specificity selectors restore the softer record-detail UI.
         */
        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 6px"] {
          border-radius: 6px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 7px"] {
          border-radius: 7px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 8px"] {
          border-radius: 8px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 9px"] {
          border-radius: 9px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 10px"] {
          border-radius: 10px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 11px"] {
          border-radius: 11px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 12px"] {
          border-radius: 12px !important;
        }

        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 9999px"],
        html body [data-bantico-company-detail][data-bantico-company-detail]
          [style*="border-radius: 50%"] {
          border-radius: 9999px !important;
        }

        /* Safe fallbacks for interactive controls that do not carry inline radii. */
        html body [data-bantico-company-detail][data-bantico-company-detail] button,
        html body [data-bantico-company-detail][data-bantico-company-detail] input,
        html body [data-bantico-company-detail][data-bantico-company-detail] textarea {
          border-radius: 8px !important;
        }

        /* Keep table-like email rows square so connected lists still look clean. */
        html body [data-bantico-company-detail][data-bantico-company-detail]
          button[style*="border-radius: 0"] {
          border-radius: 0 !important;
        }
      `}</style>

      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[10px]">
        <div className="flex min-w-0 items-center gap-[4px]">
          <IconButton label="Close" onClick={() => router.push("/records/companies")}>
            <X className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <span className="mx-[2px] h-[18px] w-px bg-[#e5e6e8]" />
          <IconButton
            label="Previous company"
            disabled={currentIndex <= 0}
            onClick={() => navigateToIndex(currentIndex - 1)}
          >
            <ArrowLeft className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <IconButton
            label="Next company"
            disabled={currentIndex >= companies.length - 1}
            onClick={() => navigateToIndex(currentIndex + 1)}
          >
            <ArrowRight className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <span className="ml-[5px] truncate text-[14px] text-[#66686d]">
            {currentIndex + 1} of {companies.length} in Opportunities
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-[3px]">
          <span
            className="mr-[4px] flex h-[20px] w-[20px] items-center justify-center bg-[#9b69ff] text-[13px] font-[600] text-white"
            style={{ borderRadius: 9999 }}
          >
            E
          </span>
          <span className="mx-[2px] h-[18px] w-px bg-[#e5e6e8]" />
          <IconButton label="Comments">
            <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <IconButton label="Help">
            <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <IconButton label="Record actions">
            <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </IconButton>
          <button
            type="button"
            className="ml-[4px] flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[14px] font-[550] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#f8f8f8]"
            style={{ borderRadius: 8 }}
          >
            <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Ask Bantico
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <section
          className="relative flex min-h-0 shrink-0 flex-col overflow-hidden border-r border-[#ececef] bg-white"
          style={{ width: leftWidth }}
        >
          <div className="shrink-0 border-b border-[#ececef] bg-white px-[12px] pb-[9px] pt-[10px]">
            <div className="flex min-w-0 items-center gap-[10px]">
              <CompanyLogo company={company} />
              <EditableTitle
                value={company.name}
                onSave={(value) => updateCompany("name", value)}
              />
              <div className="ml-auto flex shrink-0 items-center gap-[2px]">
                <IconButton
                  label="Edit record"
                  onClick={() => setToast("Click any field to edit it")}
                >
                  <Pencil className="h-[14px] w-[14px]" strokeWidth={1.7} />
                </IconButton>
                <button
                  type="button"
                  aria-label={favorite ? "Remove from favorites" : "Add to favorites"}
                  onClick={() => setFavorite((current) => !current)}
                  className="flex h-[28px] w-[28px] items-center justify-center transition-colors hover:bg-black/[0.045]"
                  style={{ borderRadius: 7 }}
                >
                  <Star
                    className="h-[15px] w-[15px]"
                    fill={favorite ? "#f5a300" : "none"}
                    color={favorite ? "#cf8300" : "#77797d"}
                    strokeWidth={1.7}
                  />
                </button>
              </div>
            </div>

            <div className="mt-[10px] flex min-w-0 gap-[7px]">
              <ActionButton
                icon={<Mail className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                onClick={() => setSelectedTab("emails")}
                compact={compactActions}
                keepLabel
              >
                Contact buyer
              </ActionButton>
              <ActionButton
                icon={<ShieldCheck className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                onClick={() => {
                  setApproved((current) => !current);
                  setToast(approved ? "Opportunity moved back to Discovered" : "Opportunity approved");
                }}
                compact={compactActions}
              >
                {approved ? "Approved" : "Approve"}
              </ActionButton>
              <ActionButton
                icon={<StickyNote className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                onClick={() => setSelectedTab("notes")}
                compact={compactActions}
              >
                Add note
              </ActionButton>
              <ActionButton
                icon={<CheckSquare2 className="h-[14px] w-[14px]" strokeWidth={1.8} />}
                onClick={() => setSelectedTab("tasks")}
                compact={compactActions}
              >
                Create task
              </ActionButton>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div className="group border-b border-[#ececef] pb-[10px]">
              <SectionHeader
                title="Company details"
                open={detailsOpen}
                onToggle={() => setDetailsOpen((current) => !current)}
              />

              {detailsOpen ? (
                <div>
                  <DetailRow
                    icon={<Globe2 className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    label="Domains"
                    value={company.domain}
                    link={company.domain ? `https://${company.domain}` : undefined}
                    onSave={(value) => updateCompany("domain", value)}
                    labelWidth={detailLabelWidth}
                    compact={compactDetails}
                  />
                  <DetailRow
                    icon={<BriefcaseBusiness className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    label="Name"
                    value={company.name}
                    onSave={(value) => updateCompany("name", value)}
                    labelWidth={detailLabelWidth}
                    compact={compactDetails}
                  />
                  <DetailRow
                    icon={<FileText className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    label="Description"
                    value={company.description}
                    multiline
                    onSave={(value) => updateCompany("description", value)}
                    labelWidth={detailLabelWidth}
                    compact={compactDetails}
                  />
                  <DetailRow
                    icon={<Users className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    label="Team"
                    value=""
                    onSave={() => undefined}
                    labelWidth={detailLabelWidth}
                    compact={compactDetails}
                    emptyText="Set a value..."
                  />

                  <div
                    className="grid min-h-[38px] items-start gap-[10px] px-[18px] py-[4px]"
                    style={{
                      gridTemplateColumns: `${detailLabelWidth}px minmax(0, 1fr)`,
                    }}
                  >
                    <div className="flex min-w-0 items-center gap-[8px] pt-[4px] text-[14px] text-[#66686d]">
                      <Tag className="h-[14px] w-[14px] shrink-0 text-[#8a8c90]" strokeWidth={1.7} />
                      <span className="truncate">Categories</span>
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-[5px] pt-[1px]">
                      {visibleCategories.map((category, index) => (
                        <span
                          key={category}
                          className={`max-w-full truncate border rounded-[10px]  px-[7px] py-[2px] text-[13px] ${CATEGORY_STYLES[index % CATEGORY_STYLES.length]}`}
                          style={{ borderRadius: 7 }}
                        >
                          {category}
                        </span>
                      ))}
                      {hiddenCategoryCount > 0 ? (
                        <button
                          type="button"
                          className="border border-[#d9dade] bg-[#f1f2f3] px-[7px] py-[2px] text-[13px] text-[#66686d] hover:bg-[#e9eaec]"
                          style={{ borderRadius: 7 }}
                          title={CATEGORIES.slice(visibleCategoryCount).join(", ")}
                        >
                          +{hiddenCategoryCount}
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <button
                    type="button"
                    className="ml-[18px] mt-[3px] h-[26px] px-[4px] text-[14px] text-[#66686d] hover:text-[#303236]"
                  >
                    View all values
                  </button>
                </div>
              ) : null}
            </div>

            <div className="border-b border-[#ececef] pb-[12px]">
              <SectionHeader title="Opportunity" />
              <div className="grid gap-[7px] px-[18px]">
                <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-[10px] text-[14px]">
                  <span className="text-[#77797d]">Stage</span>
                  <span className="font-[550] text-[#303236]">
                    {approved ? "Approved" : "Discovered"}
                  </span>
                </div>
                <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-[10px] text-[14px]">
                  <span className="text-[#77797d]">Recommended buyer</span>
                  <span className="truncate text-[#303236]">
                    {intelligence.buyer.name} · {intelligence.buyer.role}
                  </span>
                </div>
                <div className="grid grid-cols-[118px_minmax(0,1fr)] items-center gap-[10px] text-[14px]">
                  <span className="text-[#77797d]">Potential deal</span>
                  <span className="font-[550] text-[#303236]">
                    {formatNumber(intelligence.estimatedDealValue)}
                  </span>
                </div>
              </div>
            </div>

            <div className="relative border-b border-[#ececef] pb-[14px]">
              <SectionHeader
                title={currentList ? "Lists 1" : "Lists"}
                open={listsOpen}
                onToggle={() => setListsOpen((current) => !current)}
                right={
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setListMenuOpen((current) => !current);
                    }}
                    className="h-[26px] px-[4px] text-[14px] text-[#66686d] hover:text-[#303236]"
                  >
                    Add to list
                  </button>
                }
              />

              {listsOpen ? (
                currentList ? (
                  <div
                    className="mx-[14px] border border-[#e3e4e7] bg-white p-[10px]"
                    style={{ borderRadius: 12 }}
                  >
                    <div className="flex items-center gap-[8px] text-[14px] font-[550] text-[#303236]">
                      <span>✎</span>
                      <span>{currentList}</span>
                    </div>
                    <div className="mt-[10px] grid gap-[8px] text-[14px] text-[#787a7e]">
                      <div className="grid grid-cols-[110px_1fr] gap-[8px]">
                        <span>Relationship</span>
                        <span className="text-[#9a9ca0]">Set relationship...</span>
                      </div>
                      <div className="grid grid-cols-[110px_1fr] gap-[8px]">
                        <span>Priority</span>
                        <span className="text-[#9a9ca0]">Set priority...</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="px-[18px] text-[14px] text-[#85878b]">
                    This record has not been added to any lists
                  </div>
                )
              ) : null}

              {listMenuOpen ? (
                <div
                  className="absolute right-[14px] top-[35px] z-50 w-[220px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.17)]"
                  style={{ borderRadius: 12 }}
                  onClick={(event) => event.stopPropagation()}
                >
                  <div className="px-[7px] py-[6px] text-[13px] font-[550] text-[#8a8c90]">
                    Add company to list
                  </div>
                  {["Shopify customer CRM", "Press Outreach", "Outsourcing"].map(
                    (list) => (
                      <button
                        key={list}
                        type="button"
                        onClick={() => {
                          setCurrentList(list);
                          setListMenuOpen(false);
                        }}
                        className="flex h-[34px] w-full items-center gap-[8px] px-[8px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                        style={{ borderRadius: 7 }}
                      >
                        <span className="text-[#8a8c90]">✎</span>
                        {list}
                      </button>
                    ),
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={startResize}
          className="group relative z-30 w-0 shrink-0 cursor-col-resize"
        >
          <span className="absolute -left-[5px] top-0 h-full w-[10px]" />
          <span className="absolute -left-px top-0 h-full w-[2px] bg-transparent transition-colors group-hover:bg-[#80acff]" />
        </div>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white">
          <div
            ref={tabBarRef}
            className="relative flex h-[44px] shrink-0 items-center border-b border-[#ececef] bg-white px-[8px]"
          >
            <div className="flex min-w-0 flex-1 items-center overflow-hidden">
              {visibleTabs.map((tab) => {
                const active = tab.id === selectedTab;
                const count = tabCounts[tab.id];
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setSelectedTab(tab.id)}
                    className={[
                      "relative flex h-[36px] shrink-0 items-center gap-[6px] px-[9px] text-[14px] transition-colors",
                      active
                        ? "font-[550] text-[#303236]"
                        : "font-[450] text-[#66686d] hover:text-[#303236]",
                    ].join(" ")}
                    style={{ borderRadius: 7 }}
                  >
                    <span className="text-[#77797d]">{tab.icon}</span>
                    <span>{tab.label}</span>
                    {typeof count !== "undefined" ? (
                      <span className="text-[12px] text-[#8c8e92]">{count}</span>
                    ) : null}
                    {active ? (
                      <span className="absolute -bottom-[4px] left-[8px] right-[8px] h-[2px] bg-[#303236]" />
                    ) : null}
                  </button>
                );
              })}

              {hiddenTabs.length > 0 ? (
                <div className="relative shrink-0">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      setMoreOpen((current) => !current);
                    }}
                    className={[
                      "relative flex h-[36px] items-center gap-[5px] px-[9px] text-[14px]",
                      selectedHidden
                        ? "font-[550] text-[#303236]"
                        : "text-[#66686d] hover:text-[#303236]",
                    ].join(" ")}
                    style={{ borderRadius: 7 }}
                  >
                    +{hiddenTabs.length} more
                    <ChevronDown className="h-[12px] w-[12px]" strokeWidth={1.8} />
                    {selectedHidden ? (
                      <span className="absolute -bottom-[4px] left-[8px] right-[8px] h-[2px] bg-[#303236]" />
                    ) : null}
                  </button>

                  {moreOpen ? (
                    <div
                      className="absolute right-0 top-[39px] z-50 w-[190px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.17)]"
                      style={{ borderRadius: 12 }}
                      onClick={(event) => event.stopPropagation()}
                    >
                      {hiddenTabs.map((tab) => (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => {
                            setSelectedTab(tab.id);
                            setMoreOpen(false);
                          }}
                          className="flex h-[34px] w-full items-center gap-[8px] px-[8px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                          style={{ borderRadius: 7 }}
                        >
                          <span className="text-[#7d7f83]">{tab.icon}</span>
                          <span className="flex-1">{tab.label}</span>
                          {typeof tabCounts[tab.id] !== "undefined" ? (
                            <span className="text-[13px] text-[#8c8e92]">
                              {tabCounts[tab.id]}
                            </span>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            {selectedTab === "overview" ? (
              <div className="p-[10px] pb-[26px]">
                <div className="flex items-center justify-between px-[8px] pb-[6px]">
                  <PanelSectionTitle title="Opportunity intelligence" />
                  <span
                    className={[
                      "border px-[8px] py-[2px] rounded-[5px] text-[12px] font-[650]",
                      approved
                        ? "border-[#a8e6c8] bg-[#e0fced] text-[#007d53]"
                        : "border-[#cfc0ff] bg-[#f5f0ff] text-[#6238b5]",
                    ].join(" ")}
                    style={{ borderRadius: 8 }}
                  >
                    {approved ? "Approved" : "Discovered"}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-[7px] px-[8px] xl:grid-cols-4">
                  <OpportunityScore label="Fit" score={intelligence.fit} />
                  <OpportunityScore label="Intent" score={intelligence.intent} />
                  <OpportunityScore label="Timing" score={intelligence.timing} />
                  <OpportunityScore label="Reachability" score={intelligence.reachability} />
                </div>

                <div className="mt-[14px] grid gap-[8px] px-[8px] xl:grid-cols-2">
                  <div
                    className="border border-[#e3e4e7] bg-white p-[12px]"
                    style={{ borderRadius: 12 }}
                  >
                    <div className="flex items-center gap-[7px] text-[13px] font-[600] text-[#4d4f53]">
                      <Target className="h-[14px] w-[14px] text-[#7357e8]" strokeWidth={1.8} />
                      Why this company fits
                    </div>
                    <p className="mt-[7px] text-[14px] leading-[1.5] text-[#55575b]">
                      {intelligence.whyFit}
                    </p>
                  </div>

                  <div
                    className="border border-[#e3e4e7] bg-white p-[12px]"
                    style={{ borderRadius: 12 }}
                  >
                    <div className="flex items-center gap-[7px] text-[13px] font-[600] text-[#4d4f53]">
                      <Clock3 className="h-[14px] w-[14px] text-[#cf8300]" strokeWidth={1.8} />
                      Why now
                    </div>
                    <p className="mt-[7px] text-[14px] leading-[1.5] text-[#55575b]">
                      {intelligence.whyNow}
                    </p>
                  </div>
                </div>

                <div className="mt-[14px] grid gap-[8px] px-[8px] xl:grid-cols-3">
                  <HighlightCard
                    title="Recommended buyer"
                    icon={<UserRound className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    accent="#9b69ff"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-[600] text-[#303236]">
                        {intelligence.buyer.name}
                      </div>
                      <div className="truncate text-[13px] text-[#77797d]">
                        {intelligence.buyer.role}
                      </div>
                    </div>
                  </HighlightCard>

                  <HighlightCard
                    title="Estimated deal value"
                    icon={<BadgeDollarSign className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    accent="#02ad6e"
                  >
                    <div>
                      <div className="font-[650] text-[#303236]">
                        {formatNumber(intelligence.estimatedDealValue)}
                      </div>
                      <div className="text-[13px] text-[#77797d]">
                        {intelligence.estimatedSeats} estimated seats · annual
                      </div>
                    </div>
                  </HighlightCard>

                  <HighlightCard
                    title="Evidence source"
                    icon={<Signal className="h-[14px] w-[14px]" strokeWidth={1.7} />}
                    accent="#80acff"
                  >
                    <span className="line-clamp-2 text-[13px] leading-[1.45] text-[#55575b]">
                      {intelligence.source}
                    </span>
                  </HighlightCard>
                </div>

                <div className="mt-[16px] px-[8px]">
                  <PanelSectionTitle title="Recommended next action" />
                  <div
                    className="flex items-start gap-[10px] border border-[#d9cdfb] bg-[#faf8ff] p-[12px]"
                    style={{ borderRadius: 12 }}
                  >
                    <span
                      className="flex h-[28px] w-[28px] shrink-0 items-center justify-center bg-white text-[#7357e8]"
                      style={{ borderRadius: 8 }}
                    >
                      <ArrowUpRight className="h-[15px] w-[15px]" strokeWidth={1.9} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-[14px] leading-[1.5] text-[#45464a]">
                        {intelligence.nextAction}
                      </p>
                      <div className="mt-[10px] flex flex-wrap gap-[7px]">
                        <button
                          type="button"
                          onClick={() => setSelectedTab("emails")}
                          className="flex h-[30px] items-center gap-[6px] bg-[#8677FF] px-[10px] text-[13px] font-[600] text-white hover:bg-[#7768ed]"
                          style={{ borderRadius: 8 }}
                        >
                          <Mail className="h-[13px] w-[13px]" strokeWidth={1.8} />
                          Draft outreach
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setApproved((current) => !current);
                            setToast(approved ? "Opportunity moved back to Discovered" : "Opportunity approved");
                          }}
                          className="flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[10px] text-[13px] font-[550] text-[#303236] hover:bg-[#f8f8f8]"
                          style={{ borderRadius: 8 }}
                        >
                          <ShieldCheck className="h-[13px] w-[13px]" strokeWidth={1.8} />
                          {approved ? "Approved" : "Approve opportunity"}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="mt-[18px] px-[8px]">
                  <PanelSectionTitle
                    title="Activity"
                    action={
                      <button
                        type="button"
                        onClick={() => setSelectedTab("activity")}
                        className="h-[26px] rounded-[6px] px-[6px] text-[12px] text-[#77797d] hover:bg-[#f4f4f5] hover:text-[#303236]"
                      >
                        View all
                      </button>
                    }
                  />

                  <div className="border-t border-[#e6e7e9] pt-[12px]">
                    {emails.length > 0 ? (
                      <TimelineItem
                        icon={<Mail className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                        title={
                          <>
                            <span className="font-[600] text-[#303236]">
                              Communication with {company.name}
                            </span>
                            <span className="text-[#77797d]"> · Email</span>
                          </>
                        }
                        description={`${emails.length} email${emails.length === 1 ? "" : "s"} connected to this opportunity`}
                        time={emails[0]?.time ?? "Recently"}
                      >
                        <CommunicationCard
                          email={emails[0]}
                          onOpen={() => {
                            setSelectedTab("emails");
                            setToast(`Opened: ${emails[0].subject}`);
                          }}
                        />
                      </TimelineItem>
                    ) : null}

                    <TimelineItem
                      icon={<Sparkles className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                      title={
                        <>
                          <span className="font-[600] text-[#303236]">Bantico</span>{" "}
                          qualified this opportunity
                        </>
                      }
                      description={`Identified ${intelligence.buyer.name} as the recommended buyer`}
                      time="Just now"
                    />

                    <TimelineItem
                      icon={<Target className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                      title="Opportunity signals were evaluated"
                      description="Fit, intent, timing, and reachability were scored"
                      time="Today"
                    />

                    <TimelineItem
                      icon={<Globe2 className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                      title="Public evidence was collected"
                      description={company.domain || "Company sources"}
                      time="Today"
                      last
                    />
                  </div>
                </div>
              </div>
            ) : selectedTab === "activity" ? (
              <div className="h-full overflow-y-auto px-[18px] pb-[28px] pt-[16px]">
                <div className="mb-[12px] flex items-center justify-between border-b border-[#e6e7e9] pb-[10px]">
                  <div>
                    <h2 className="text-[14px] font-[600] text-[#303236]">Activity</h2>
                    <p className="mt-[2px] text-[12px] text-[#85878b]">
                      Communication, research, and opportunity changes
                    </p>
                  </div>
                  <span className="rounded-full bg-[#f1f2f3] px-[7px] py-[2px] text-[12px] text-[#74767a]">
                    {emails.length + 3}
                  </span>
                </div>

                {emails.slice(0, 3).map((email) => (
                  <TimelineItem
                    key={email.id}
                    icon={<Mail className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                    title={
                      <>
                        <span className="font-[600] text-[#303236]">
                          {email.senderName}
                        </span>{" "}
                        sent an email
                      </>
                    }
                    description={email.subject}
                    time={email.time}
                  >
                    <CommunicationCard
                      email={email}
                      onOpen={() => {
                        setSelectedTab("emails");
                        setToast(`Opened: ${email.subject}`);
                      }}
                    />
                  </TimelineItem>
                ))}

                <TimelineItem
                  icon={<Sparkles className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                  title={
                    <>
                      <span className="font-[600] text-[#303236]">Bantico</span>{" "}
                      qualified this opportunity
                    </>
                  }
                  description={`Recommended ${intelligence.buyer.name}, ${intelligence.buyer.role}`}
                  time="Today"
                />

                <TimelineItem
                  icon={<Target className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                  title="Opportunity intelligence updated"
                  description="Fit, intent, timing, and reachability were evaluated"
                  time="Today"
                />

                <TimelineItem
                  icon={<Globe2 className="h-[13px] w-[13px]" strokeWidth={1.8} />}
                  title="Evidence source added"
                  description={intelligence.source}
                  time="Today"
                  last
                />
              </div>
            ) : selectedTab === "emails" ? (
              <EmailsTab
                company={company}
                onCompose={() => setToast(`Compose email to ${company.name}`)}
                onOpenEmail={(email) => setToast(`Opened: ${email.subject}`)}
              />
            ) : selectedTab === "calls" ? (
              <EmptyTab
                icon={<Phone className="h-[18px] w-[18px]" />}
                title="No calls yet"
                description="Logged calls and call notes connected to this company will appear here."
              />
            ) : selectedTab === "team" ? (
              <EmptyTab
                icon={<Users className="h-[18px] w-[18px]" />}
                title="No team members"
                description="People associated with this company will appear here."
              />
            ) : selectedTab === "notes" ? (
              <EmptyTab
                icon={<StickyNote className="h-[18px] w-[18px]" />}
                title="No notes yet"
                description="Add internal context, research, and important details for your team."
              />
            ) : selectedTab === "tasks" ? (
              <EmptyTab
                icon={<CheckSquare2 className="h-[18px] w-[18px]" />}
                title="No tasks yet"
                description="Create a task or follow-up connected to this company."
              />
            ) : (
              <EmptyTab
                icon={<Files className="h-[18px] w-[18px]" />}
                title="No files yet"
                description="Documents and files connected to this company will appear here."
              />
            )}
          </div>
        </section>
      </div>

      {toast ? (
        <div
          className="pointer-events-none absolute bottom-[18px] left-1/2 z-[80] -translate-x-1/2 border border-black/[0.08] bg-[#202124] px-[12px] py-[8px] text-[14px] text-white shadow-[0_10px_30px_rgba(0,0,0,0.18)]"
          style={{ borderRadius: 12 }}
        >
          {toast}
        </div>
      ) : null}
    </main>
  );
}