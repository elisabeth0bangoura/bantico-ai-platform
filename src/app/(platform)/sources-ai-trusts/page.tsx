"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ExternalLink,
  Search,
  X,
  TrendingUp,
  TrendingDown,
  Minus,
  ArrowRight,
  CheckCircle2,
  Circle,
} from "lucide-react";
import BrandTrustTopSection from "./PresenceVsMarketChart";

type BrandTrustTab = "themes" | "comments";
type DeltaTone = "good" | "bad" | "warn";
type GapStatus = "Strong" | "Mixed" | "Risk";
type SourceType =
  | "Praise"
  | "Positive"
  | "Neutral"
  | "Skeptical"
  | "Negative"
  | "AI slop";
type Velocity = "up" | "down" | "flat";

type ThemeColumnKey =
  | "domain"
  | "type"
  | "citations"
  | "trend"
  | "market"
  | "yours"
  | "gap"
  | "models"
  | "competitors"
  | "action";

type CommentColumnKey =
  | "urlPage"
  | "urlDomain"
  | "citedBy"
  | "prompts"
  | "mentionsBantico"
  | "urlCompetitors"
  | "urlAction";

type BrandTrustResizeState =
  | {
      table: "themes";
      key: ThemeColumnKey;
      startX: number;
      startWidth: number;
    }
  | {
      table: "comments";
      key: CommentColumnKey;
      startX: number;
      startWidth: number;
    };

type HeaderFilterOption = {
  label: string;
  value: string;
  icon?: ReactNode;
  triggerIcon?: ReactNode;
};

type ModelCoverage = {
  model: string;
  domain: string;
  cited: boolean;
};

type FixStep = {
  label: string;
  effort: "easy" | "medium" | "hard";
  done?: boolean;
};

type ThemeRow = {
  id: string;
  domain: string;
  displayName: string;
  type: SourceType;
  citations: number;
  velocityPct: number;
  velocity: Velocity;
  marketPresence: number;
  yourPresence: number;
  gapStatus: GapStatus;
  modelCoverage: ModelCoverage[];
  competitors: string[];
  action: string;
  fixSteps: FixStep[];
};

type CommentRow = {
  id: string;
  title: string;
  path: string;
  domain: string;
  citedBy: string[];
  prompts: number;
  mentionsBantico: boolean;
  competitors: string[];
  action: string;
};

const FILTER_MENU_EASE = [0.22, 1, 0.36, 1] as const;
const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const SOURCE_TYPE_COLORS: Record<SourceType, { bg: string; text: string }> = {
  Praise: { bg: "#D4F7E1", text: "#087D47" },
  Positive: { bg: "#D5F4F6", text: "#0C7E88" },
  Neutral: { bg: "#F1F3F5", text: "#343A40" },
  Skeptical: { bg: "#FFF4B8", text: "#8B6500" },
  Negative: { bg: "#FFE2E3", text: "#A91C24" },
  "AI slop": { bg: "#F1DCFF", text: "#842BB2" },
};

const GAP_TAG_COLORS: Record<GapStatus, { bg: string; text: string }> = {
  Strong: { bg: "#D4F7E1", text: "#087D47" },
  Mixed: { bg: "#FFF4B8", text: "#8B6500" },
  Risk: { bg: "#FFE2E3", text: "#A91C24" },
};


const TOPIC_TAG_COLORS = [
  { bg: "#D9EAFF", text: "#155CBD" },
  { bg: "#FFE7C2", text: "#AD4E0B" },
  { bg: "#F1DCFF", text: "#842BB2" },
  { bg: "#D5F4F6", text: "#0C7E88" },
] as const;

const THEME_ROWS: ThemeRow[] = [
  {
    id: "useful-lead-management",
    domain: "r/SaaS",
    displayName: "Useful for managing Reddit leads",
    type: "Praise",
    citations: 24,
    velocity: "up",
    velocityPct: 18,
    marketPresence: 31,
    yourPresence: 92,
    gapStatus: "Strong",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: true },
      { model: "r/marketing", domain: "reddit.com", cited: true },
      { model: "r/sales", domain: "reddit.com", cited: false },
    ],
    competitors: ["Lead management", "Follow-ups"],
    action: "“This is actually useful for agencies finding leads on Reddit.”",
    fixSteps: [
      { label: "Save the strongest praise as proof", effort: "easy" },
      { label: "Ask what part of the workflow is most valuable", effort: "easy" },
      { label: "Use the wording in your product positioning", effort: "medium" },
    ],
  },
  {
    id: "gummysearch-difference",
    domain: "r/Entrepreneur",
    displayName: "Unclear difference from GummySearch",
    type: "Skeptical",
    citations: 17,
    velocity: "up",
    velocityPct: 9,
    marketPresence: 22,
    yourPresence: 28,
    gapStatus: "Risk",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: true },
      { model: "r/marketing", domain: "reddit.com", cited: false },
      { model: "r/sales", domain: "reddit.com", cited: false },
    ],
    competitors: ["GummySearch", "Differentiation"],
    action: "“How is this different from GummySearch with a spreadsheet?”",
    fixSteps: [
      { label: "Answer with the CRM and relationship difference", effort: "easy" },
      { label: "Show discovery → contact → pipeline in one example", effort: "medium" },
      { label: "Add a clear comparison section to the landing page", effort: "medium" },
    ],
  },
  {
    id: "ai-wrapper",
    domain: "r/SaaS",
    displayName: "Another AI wrapper",
    type: "AI slop",
    citations: 12,
    velocity: "up",
    velocityPct: 26,
    marketPresence: 15,
    yourPresence: 8,
    gapStatus: "Risk",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: true },
      { model: "r/marketing", domain: "reddit.com", cited: false },
      { model: "r/sales", domain: "reddit.com", cited: false },
    ],
    competitors: ["Product positioning", "AI slop"],
    action: "“Looks like another AI wrapper with a CRM attached.”",
    fixSteps: [
      { label: "Explain what works without AI", effort: "easy" },
      { label: "Lead with the manual relationship workflow", effort: "medium" },
      { label: "Remove vague AI language from product copy", effort: "medium" },
    ],
  },
  {
    id: "too-promotional",
    domain: "r/marketing",
    displayName: "Feels too promotional",
    type: "Negative",
    citations: 9,
    velocity: "down",
    velocityPct: -4,
    marketPresence: 12,
    yourPresence: 11,
    gapStatus: "Risk",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: false },
      { model: "r/startups", domain: "reddit.com", cited: false },
      { model: "r/marketing", domain: "reddit.com", cited: true },
      { model: "r/sales", domain: "reddit.com", cited: true },
    ],
    competitors: ["Founder promotion", "Community trust"],
    action: "“This feels too promotional for the subreddit.”",
    fixSteps: [
      { label: "Remove the product link from the opening post", effort: "easy" },
      { label: "Answer the problem before mentioning Bantico", effort: "easy" },
      { label: "Use a research question instead of a pitch", effort: "medium" },
    ],
  },
  {
    id: "clean-workflow",
    domain: "r/SideProject",
    displayName: "Clean and easy to understand",
    type: "Positive",
    citations: 8,
    velocity: "up",
    velocityPct: 7,
    marketPresence: 10,
    yourPresence: 88,
    gapStatus: "Strong",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: true },
      { model: "r/marketing", domain: "reddit.com", cited: false },
      { model: "r/sales", domain: "reddit.com", cited: false },
    ],
    competitors: ["Product usability", "Contact workflow"],
    action: "“The UI is clean and I understand the contact workflow.”",
    fixSteps: [
      { label: "Keep the workflow visible in product screenshots", effort: "easy" },
      { label: "Turn this comment into a testimonial request", effort: "medium" },
    ],
  },
  {
    id: "manual-preferred",
    domain: "r/sales",
    displayName: "Manual workflow preferred",
    type: "Neutral",
    citations: 7,
    velocity: "flat",
    velocityPct: 1,
    marketPresence: 9,
    yourPresence: 58,
    gapStatus: "Mixed",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: false },
      { model: "r/marketing", domain: "reddit.com", cited: true },
      { model: "r/sales", domain: "reddit.com", cited: true },
    ],
    competitors: ["Manual outreach", "Reply automation"],
    action: "“Please do not automate replies. That would make it spam.”",
    fixSteps: [
      { label: "State clearly that Bantico does not auto-reply", effort: "easy" },
      { label: "Position automation around organization only", effort: "medium" },
    ],
  },
  {
    id: "lead-quality",
    domain: "r/startups",
    displayName: "Needs proof that leads are better",
    type: "Skeptical",
    citations: 6,
    velocity: "up",
    velocityPct: 11,
    marketPresence: 8,
    yourPresence: 35,
    gapStatus: "Mixed",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: true },
      { model: "r/marketing", domain: "reddit.com", cited: false },
      { model: "r/sales", domain: "reddit.com", cited: false },
    ],
    competitors: ["Lead quality", "Proof"],
    action: "“I need to see whether the leads are actually better.”",
    fixSteps: [
      { label: "Track conversation-to-customer outcomes", effort: "hard" },
      { label: "Publish one concrete acquisition case study", effort: "medium" },
    ],
  },
  {
    id: "relationship-context",
    domain: "r/GrowthHacking",
    displayName: "Values relationship context",
    type: "Praise",
    citations: 5,
    velocity: "up",
    velocityPct: 14,
    marketPresence: 6,
    yourPresence: 94,
    gapStatus: "Strong",
    modelCoverage: [
      { model: "r/SaaS", domain: "reddit.com", cited: true },
      { model: "r/startups", domain: "reddit.com", cited: false },
      { model: "r/marketing", domain: "reddit.com", cited: true },
      { model: "r/sales", domain: "reddit.com", cited: true },
    ],
    competitors: ["Relationship management", "Context"],
    action: "“Finally, a tool that treats Reddit conversations like relationships.”",
    fixSteps: [
      { label: "Make relationship context the primary value proposition", effort: "easy" },
      { label: "Show the saved conversation beside each contact", effort: "medium" },
    ],
  },
];



const COMMENT_ROWS: CommentRow[] = [
  {
    id: "comment-useful",
    title: "This is actually useful for agencies that find leads through Reddit.",
    path: "u/agencyatlas · How are agencies tracking Reddit leads?",
    domain: "r/SaaS",
    citedBy: ["Praise"],
    prompts: 31,
    mentionsBantico: true,
    competitors: ["Lead management"],
    action: "Open comment",
  },
  {
    id: "comment-followup",
    title: "I would use this if it reminds me who I need to follow up with.",
    path: "u/bootstrapped_ben · Missing Reddit lead features",
    domain: "r/startups",
    citedBy: ["Positive"],
    prompts: 24,
    mentionsBantico: true,
    competitors: ["Follow-up reminders"],
    action: "Open comment",
  },
  {
    id: "comment-gummysearch",
    title: "How is this different from GummySearch with a spreadsheet?",
    path: "u/throwawaygrowth · Built a CRM for Reddit",
    domain: "r/Entrepreneur",
    citedBy: ["Skeptical"],
    prompts: 18,
    mentionsBantico: true,
    competitors: ["Competitor comparison"],
    action: "Open comment",
  },
  {
    id: "comment-wrapper",
    title: "Looks like another AI wrapper with a CRM attached.",
    path: "u/saas_raccoon · Feedback on my Reddit sales tool",
    domain: "r/SaaS",
    citedBy: ["AI slop"],
    prompts: 13,
    mentionsBantico: true,
    competitors: ["Product positioning"],
    action: "Open comment",
  },
  {
    id: "comment-promotional",
    title: "This feels too promotional for the subreddit.",
    path: "u/nomorecoldemail · Finding customers on Reddit",
    domain: "r/marketing",
    citedBy: ["Negative"],
    prompts: 9,
    mentionsBantico: true,
    competitors: ["Founder promotion"],
    action: "Open comment",
  },
  {
    id: "comment-clean",
    title: "The UI is clean and I understand the contact workflow.",
    path: "u/cleanpipeline · Roast my Reddit CRM dashboard",
    domain: "r/SideProject",
    citedBy: ["Positive"],
    prompts: 28,
    mentionsBantico: true,
    competitors: ["Product usability"],
    action: "Open comment",
  },
  {
    id: "comment-no-automation",
    title: "Please do not automate replies. That would make this spam software.",
    path: "u/notanotherbot · Should Reddit outreach automate replies?",
    domain: "r/marketing",
    citedBy: ["Negative"],
    prompts: 35,
    mentionsBantico: false,
    competitors: ["Reply automation"],
    action: "Open comment",
  },
  {
    id: "comment-relationship",
    title: "Finally, a tool that treats Reddit conversations like relationships.",
    path: "u/productledpaul · Reddit monitoring misses the workflow",
    domain: "r/GrowthHacking",
    citedBy: ["Praise"],
    prompts: 42,
    mentionsBantico: true,
    competitors: ["Relationship management"],
    action: "Open comment",
  },
];

const SOURCE_TYPE_OPTIONS: HeaderFilterOption[] = [
  { label: "All sentiment", value: "All" },
  { label: "Praise", value: "Praise" },
  { label: "Positive", value: "Positive" },
  { label: "Neutral", value: "Neutral" },
  { label: "Skeptical", value: "Skeptical" },
  { label: "Negative", value: "Negative" },
  { label: "AI slop", value: "AI slop" },
];


const THEME_TABLE_COLUMNS: ThemeColumnKey[] = [
  "domain",
  "type",
  "citations",
  "trend",
  "market",
  "yours",
  "gap",
  "models",
  "competitors",
  "action",
];

const COMMENT_TABLE_COLUMNS: CommentColumnKey[] = [
  "urlPage",
  "urlDomain",
  "citedBy",
  "prompts",
  "mentionsBantico",
  "urlCompetitors",
  "urlAction",
];

const DEFAULT_THEME_COLUMN_WIDTHS: Record<ThemeColumnKey, number> = {
  domain: 260,
  type: 120,
  citations: 96,
  trend: 92,
  market: 130,
  yours: 120,
  gap: 100,
  models: 180,
  competitors: 230,
  action: 390,
};

const MIN_THEME_COLUMN_WIDTHS: Record<ThemeColumnKey, number> = {
  domain: 200,
  type: 100,
  citations: 80,
  trend: 78,
  market: 100,
  yours: 100,
  gap: 82,
  models: 140,
  competitors: 160,
  action: 260,
};

const MAX_THEME_COLUMN_WIDTHS: Record<ThemeColumnKey, number> = {
  domain: 420,
  type: 190,
  citations: 150,
  trend: 150,
  market: 210,
  yours: 210,
  gap: 150,
  models: 280,
  competitors: 360,
  action: 620,
};

const DEFAULT_COMMENT_COLUMN_WIDTHS: Record<CommentColumnKey, number> = {
  urlPage: 360,
  urlDomain: 190,
  citedBy: 210,
  prompts: 120,
  mentionsBantico: 160,
  urlCompetitors: 240,
  urlAction: 360,
};

const MIN_COMMENT_COLUMN_WIDTHS: Record<CommentColumnKey, number> = {
  urlPage: 260,
  urlDomain: 150,
  citedBy: 170,
  prompts: 90,
  mentionsBantico: 125,
  urlCompetitors: 170,
  urlAction: 260,
};

const MAX_COMMENT_COLUMN_WIDTHS: Record<CommentColumnKey, number> = {
  urlPage: 620,
  urlDomain: 300,
  citedBy: 340,
  prompts: 180,
  mentionsBantico: 230,
  urlCompetitors: 390,
  urlAction: 620,
};

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function fmtDeltaPct(n: number) {
  const sign = n >= 0 ? "+" : "";
  return `${sign}${Math.round(n)}%`;
}

function getDeltaPillColors(tone: DeltaTone) {
  if (tone === "good") return { bg: "#effbf2", text: "#33c758" };
  if (tone === "warn") return { bg: "#fff8eb", text: "#ffa600" };
  return { bg: "#fff3f0", text: "#ff2f00" };
}

function getBrandfetchLogoSrc(domain: string) {
  const resolvedDomain = domain.startsWith("r/") ? "reddit.com" : domain;
  return `https://cdn.brandfetch.io/domain/${resolvedDomain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`;
}

function domainInitial(domain: string) {
  return domain.startsWith("r/") ? "r" : domain.trim().charAt(0).toUpperCase() || "•";
}

function SourceLogo({ domain, size = 22 }: { domain: string; size?: number }) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.10] bg-white p-[1px]"
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
    >
      <img
        src={getBrandfetchLogoSrc(domain)}
        alt={domain}
        className="block h-full w-full rounded-full object-contain"
        draggable={false}
        onError={(e) => {
          e.currentTarget.style.display = "none";
          const f = e.currentTarget.nextElementSibling as HTMLElement | null;
          if (f) f.style.display = "inline-flex";
        }}
      />
      <span
        className="hidden h-full w-full items-center justify-center rounded-full text-[9px] font-semibold leading-none text-[#181925]"
        aria-hidden="true"
      >
        {domainInitial(domain)}
      </span>
    </span>
  );
}

function BrandfetchLogo({
  name,
  domain,
  size = 18,
}: {
  name: string;
  domain: string;
  size?: number;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
      style={{ width: size, height: size }}
    >
      <img
        src={getBrandfetchLogoSrc(domain)}
        alt={name}
        className="h-full w-full rounded-full object-contain"
        draggable={false}
        onError={(e) => {
          e.currentTarget.style.display = "none";
        }}
      />
    </span>
  );
}


function HeaderFilterSelect({
  label,
  value,
  icon,
  options,
  onChange,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  options: HeaderFilterOption[];
  onChange: (o: HeaderFilterOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };

    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleEsc);

    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, []);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className={[
          "inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition-all active:scale-[0.99]",
          open
            ? "shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.10)]"
            : "shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
        ].join(" ")}
      >
        {icon ? <span className="shrink-0 text-[#999999]">{icon}</span> : null}
        <span className="text-[#999999]">{label}</span>
        <span>{value}</span>
        <ChevronDown size={14} className="text-[#999999]" />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key={`${label}-menu`}
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[240px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]"
            initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
            transition={{ duration: 0.24, ease: FILTER_MENU_EASE }}
          >
            {options.map((opt) => {
              const active = opt.value === value;

              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    onChange(opt);
                    setOpen(false);
                  }}
                  className={[
                    "flex w-full items-center justify-between gap-3 rounded-[10px] px-2 py-2 text-left text-[13px] font-medium tracking-[-0.01em] transition-colors",
                    active
                      ? "bg-[#f5f5f5] text-[#181925]"
                      : "text-[#181925] hover:bg-[#f5f5f5]",
                  ].join(" ")}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {opt.icon ? (
                      <span className="shrink-0">{opt.icon}</span>
                    ) : null}
                    <span className="truncate">{opt.label}</span>
                  </span>

                  {active ? (
                    <Check size={14} className="text-[#666666]" />
                  ) : null}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function ResizableSourceHeaderCell({
  label,
  columnKey,
  first = false,
  align = "left",
  onResizeStart,
}: {
  label: string;
  columnKey: ThemeColumnKey | CommentColumnKey;
  first?: boolean;
  align?: "left" | "center" | "right";
  onResizeStart: (
    event: React.PointerEvent<HTMLButtonElement>,
    key: ThemeColumnKey | CommentColumnKey,
  ) => void;
}) {
  return (
    <div
      className={[
        "group/headercell relative flex h-full min-w-0 items-center overflow-hidden py-2 pr-6",
        first ? "pl-5" : "pl-3",
        align === "right"
          ? "justify-end text-right"
          : align === "center"
            ? "justify-center text-center"
            : "justify-start text-left",
      ].join(" ")}
    >
      <span className="min-w-0 truncate">{label}</span>

      <button
        type="button"
        aria-label={`Resize ${label} column`}
        onPointerDown={(event) => onResizeStart(event, columnKey)}
        className="absolute right-0 top-0 z-20 flex h-full w-4 cursor-col-resize items-center justify-center opacity-0 transition-opacity hover:opacity-100 group-hover/headercell:opacity-100"
      >
        <span className="block h-5 w-px rounded-full bg-black/25" />
      </button>
    </div>
  );
}

// ── Per-row subreddit coverage dots ──────────────────────────────────────────
function SubredditCoverageRow({ coverage }: { coverage: ModelCoverage[] }) {
  const citedModels = coverage.filter((model) => model.cited);
  const missingModels = coverage.filter((model) => !model.cited);

  return (
    <div className="group/modelcoverage relative inline-flex items-center gap-1.5">
      {coverage.map((model) => (
        <span
          key={model.model}
          className="relative inline-flex shrink-0"
          title={`${model.model}: ${
            model.cited ? "contains this theme" : "does not contain this theme"
          }`}
        >
          <BrandfetchLogo name={model.model} domain={model.domain} size={19} />

          <span
            className={[
              "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white",
              model.cited ? "bg-[#22c55e]" : "bg-[#e5e7eb]",
            ].join(" ")}
          />
        </span>
      ))}

      <div className="pointer-events-none absolute left-0 top-[calc(100%+8px)] z-[80] hidden w-[235px] rounded-[12px] border border-black/[0.07] bg-white p-3 text-left shadow-[0_18px_45px_rgba(0,0,0,0.14)] group-hover/modelcoverage:block">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-black/34">
          Subreddit coverage
        </div>

        <div className="space-y-2">
          <div>
            <div className="mb-1 text-[11px] font-semibold tracking-[-0.01em] text-[#181925]">
              Theme appears here
            </div>

            <div className="flex flex-wrap gap-1.5">
              {citedModels.length > 0 ? (
                citedModels.map((model) => (
                  <span
                    key={model.model}
                    className="inline-flex h-[23px] items-center gap-1.5 rounded-[6px] bg-[#effbf2] px-2 text-[11px] font-semibold text-[#181925]"
                  >
                    <BrandfetchLogo
                      name={model.model}
                      domain={model.domain}
                      size={14}
                    />
                    {model.model}
                  </span>
                ))
              ) : (
                <span className="text-[11px] font-medium text-black/34">
                  No subreddits
                </span>
              )}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-semibold tracking-[-0.01em] text-[#181925]">
              Not seen here
            </div>

            <div className="flex flex-wrap gap-1.5">
              {missingModels.length > 0 ? (
                missingModels.map((model) => (
                  <span
                    key={model.model}
                    className="inline-flex h-[23px] items-center gap-1.5 rounded-[6px] bg-[#F4F4F4] px-2 text-[11px] font-semibold text-black/50"
                  >
                    <BrandfetchLogo
                      name={model.model}
                      domain={model.domain}
                      size={14}
                    />
                    {model.model}
                  </span>
                ))
              ) : (
                <span className="text-[11px] font-medium text-black/34">
                  Seen across all subreddits
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Theme trend indicator ───────────────────────────────────────────────────
function VelocityBadge({ velocity, pct }: { velocity: Velocity; pct: number }) {
  if (velocity === "up") {
    return (
      <span className="inline-flex h-[23px] items-center gap-1 rounded-[6px] bg-[#DCFCE7] px-2 text-[11px] font-semibold text-[#16A34A]">
        <TrendingUp size={11} strokeWidth={2.2} />+{Math.abs(pct)}%
      </span>
    );
  }

  if (velocity === "down") {
    return (
      <span className="inline-flex h-[23px] items-center gap-1 rounded-[6px] bg-[#FFE1E5] px-2 text-[11px] font-semibold text-[#E11D48]">
        <TrendingDown size={11} strokeWidth={2.2} />
        {pct}%
      </span>
    );
  }

  return (
    <span className="inline-flex h-[23px] items-center gap-1 rounded-[6px] bg-[#ECEFF1] px-2 text-[11px] font-semibold text-[#64748B]">
      <Minus size={11} strokeWidth={2.2} />
      Flat
    </span>
  );
}

function TypePill({ type }: { type: SourceType }) {
  const color = SOURCE_TYPE_COLORS[type];

  return (
    <span
      className="inline-flex h-[23px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
      style={{ backgroundColor: color.bg, color: color.text }}
    >
      {type}
    </span>
  );
}

function GapPill({ status }: { status: GapStatus }) {
  const color = GAP_TAG_COLORS[status];

  return (
    <span
      className="inline-flex h-[23px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
      style={{ backgroundColor: color.bg, color: color.text }}
    >
      {status}
    </span>
  );
}

function MentionPill({ mentionsBantico }: { mentionsBantico: boolean }) {
  const color = mentionsBantico
    ? { bg: "#DCFCE7", text: "#16A34A" }
    : { bg: "#FFE1E5", text: "#E11D48" };

  return (
    <span
      className="inline-flex h-[23px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
      style={{ backgroundColor: color.bg, color: color.text }}
    >
      {mentionsBantico ? "Yes" : "No"}
    </span>
  );
}

function PresenceValue({
  value,
  muted = false,
}: {
  value: number;
  muted?: boolean;
}) {
  return (
    <div
      className={[
        "w-full text-center text-[12px] font-semibold tracking-[-0.01em]",
        muted ? "text-black/42" : "text-[#181925]",
      ].join(" ")}
    >
      {value}%
    </div>
  );
}

function TopicPills({ competitors }: { competitors: string[] }) {
  if (!competitors.length) {
    return (
      <span className="text-[12px] font-medium tracking-[-0.01em] text-black/34">
        None
      </span>
    );
  }

  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {competitors.map((topic, index) => {
        const color = TOPIC_TAG_COLORS[index % TOPIC_TAG_COLORS.length];

        return (
          <span
            key={topic}
            className="inline-flex h-[23px] max-w-[150px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
            style={{ backgroundColor: color.bg, color: color.text }}
          >
            <span className="truncate">{topic}</span>
          </span>
        );
      })}
    </div>
  );
}

function SentimentStack({ models }: { models: string[] }) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      {models.map((sentiment) => (
        <TypePill key={sentiment} type={sentiment as SourceType} />
      ))}
    </div>
  );
}

function BrandTrustTabs({
  value,
  onChange,
}: {
  value: BrandTrustTab;
  onChange: (t: BrandTrustTab) => void;
}) {
  return (
    <div className="inline-flex rounded-[9px] bg-[#F6F6F6] p-1">
      {(
        [
          { label: "Themes", value: "themes" },
          { label: "Comments", value: "comments" },
        ] as const
      ).map((tab) => (
        <button
          key={tab.value}
          type="button"
          onClick={() => onChange(tab.value)}
          className={[
            "h-7 rounded-[7px] px-3 text-[12px] font-semibold tracking-[-0.01em] transition",
            value === tab.value
              ? "bg-white text-[#181925] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
              : "text-black/42 hover:text-[#181925]",
          ].join(" ")}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

// ── Theme response drawer ───────────────────────────────────────────────────────────
function ThemeDrawer({
  row,
  onClose,
}: {
  row: ThemeRow;
  onClose: () => void;
}) {
  const [done, setDone] = useState<Record<number, boolean>>({});
  const completedCount = Object.values(done).filter(Boolean).length;

  return (
    <motion.div
      key="theme-drawer"
      initial={{ x: "100%" }}
      animate={{ x: 0 }}
      exit={{ x: "100%" }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="fixed right-0 top-0 z-50 flex h-full w-[420px] flex-col border-l border-black/[0.07] bg-white shadow-[-12px_0_40px_rgba(0,0,0,0.08)]"
    >
      {/* header */}
      <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-4">
        <div className="flex items-center gap-2.5">
          <SourceLogo domain={row.domain} size={26} />
          <div>
            <div className="text-[14px] font-semibold tracking-[-0.02em] text-[#181925]">
              {row.displayName}
            </div>
            <div className="text-[11px] font-medium text-black/38">
              {row.domain}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-[8px] p-1.5 text-black/40 transition hover:bg-[#F4F4F4] hover:text-[#181925]"
        >
          <X size={16} strokeWidth={2} />
        </button>
      </div>

      {/* stats bar */}
      <div className="flex items-center gap-4 border-b border-black/[0.06] bg-[#FAFAFA] px-5 py-3">
        <div className="text-center">
          <div className="text-[18px] font-semibold tracking-[-0.03em] text-[#181925]">
            {row.citations}
          </div>
          <div className="text-[10px] font-medium uppercase tracking-[0.05em] text-black/38">
            Comments
          </div>
        </div>
        <div className="h-8 w-px bg-black/[0.06]" />
        <div className="text-center">
          <div className="text-[18px] font-semibold tracking-[-0.03em] text-[#181925]">
            {row.marketPresence}%
          </div>
          <div className="text-[10px] font-medium uppercase tracking-[0.05em] text-black/38">
            Comment share
          </div>
        </div>
        <div className="h-8 w-px bg-black/[0.06]" />
        <div className="text-center">
          <div className="text-[18px] font-semibold tracking-[-0.03em] text-[#181925]">
            {row.yourPresence}%
          </div>
          <div className="text-[10px] font-medium uppercase tracking-[0.05em] text-black/38">
            Positive share
          </div>
        </div>
        <div className="ml-auto">
          <GapPill status={row.gapStatus} />
        </div>
      </div>

      {/* subreddit coverage */}
      <div className="border-b border-black/[0.06] px-5 py-3">
        <div className="mb-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-black/38">
          Where this theme appears
        </div>
        <div className="flex items-center gap-3">
          {row.modelCoverage.map((m) => (
            <div key={m.model} className="flex flex-col items-center gap-1">
              <span className="relative inline-flex">
                <BrandfetchLogo name={m.model} domain={m.domain} size={24} />
                <span
                  className={[
                    "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white",
                    m.cited ? "bg-[#22c55e]" : "bg-[#e5e7eb]",
                  ].join(" ")}
                />
              </span>
              <span
                className={[
                  "text-[10px] font-semibold",
                  m.cited ? "text-[#181925]" : "text-black/28",
                ].join(" ")}
              >
                {m.model}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* response steps */}
      <div className="flex-1 overflow-y-auto px-5 py-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="text-[13px] font-semibold tracking-[-0.01em] text-[#181925]">
            How to respond
          </div>
          <span className="text-[11px] font-medium text-black/38">
            {completedCount}/{row.fixSteps.length} done
          </span>
        </div>

        {/* progress bar */}
        <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-black/[0.06]">
          <div
            className="h-full rounded-full bg-[#FC00DF] transition-all duration-300"
            style={{
              width: `${row.fixSteps.length > 0 ? (completedCount / row.fixSteps.length) * 100 : 0}%`,
            }}
          />
        </div>

        <div className="flex flex-col gap-2">
          {row.fixSteps.map((step, i) => {
            const isDone = !!done[i];
            const effortColor =
              step.effort === "easy"
                ? "#16a34a"
                : step.effort === "medium"
                  ? "#d97706"
                  : "#dc2626";
            const effortBg =
              step.effort === "easy"
                ? "#effbf2"
                : step.effort === "medium"
                  ? "#fffbeb"
                  : "#fff3f0";
            return (
              <button
                key={i}
                type="button"
                onClick={() => setDone((p) => ({ ...p, [i]: !p[i] }))}
                className={[
                  "flex w-full items-start gap-3 rounded-[10px] border px-3 py-2.5 text-left transition",
                  isDone
                    ? "border-black/[0.04] bg-[#FAFAFA] opacity-60"
                    : "border-black/[0.06] bg-white hover:border-black/[0.10] hover:bg-[#FAFAFA]",
                ].join(" ")}
              >
                <span className="mt-0.5 shrink-0 text-black/30">
                  {isDone ? (
                    <CheckCircle2
                      size={15}
                      strokeWidth={2}
                      className="text-[#22c55e]"
                    />
                  ) : (
                    <Circle size={15} strokeWidth={1.5} />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={[
                      "text-[12px] font-semibold tracking-[-0.01em]",
                      isDone ? "line-through text-black/38" : "text-[#181925]",
                    ].join(" ")}
                  >
                    {step.label}
                  </div>
                </div>
                <span
                  className="shrink-0 rounded-[5px] px-1.5 py-0.5 text-[10px] font-semibold"
                  style={{ background: effortBg, color: effortColor }}
                >
                  {step.effort}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* footer CTA */}
      <div className="border-t border-black/[0.06] px-5 py-4">
        <button
          type="button"
          className="flex w-full items-center justify-center gap-2 rounded-[10px] bg-[#181925] py-2.5 text-[13px] font-semibold text-white transition hover:bg-[#2d2f3e]"
        >
          Add to action list <ArrowRight size={14} strokeWidth={2.2} />
        </button>
      </div>
    </motion.div>
  );
}

// ── Stat mini ─────────────────────────────────────────────────────────────────

// ── Brand trust table panel ──────────────────────────────────────────────────────────
function BrandTrustPanel({
  onRowClick,
}: {
  onRowClick: (row: ThemeRow) => void;
}) {
  const domainTableViewportRef = useRef<HTMLDivElement | null>(null);
  const urlTableViewportRef = useRef<HTMLDivElement | null>(null);
  const resizeStateRef = useRef<BrandTrustResizeState | null>(null);

  const [activeTab, setActiveTab] = useState<BrandTrustTab>("themes");
  const [query, setQuery] = useState("");
  const [sentimentFilter, setSentimentFilter] = useState("All");
  const [domainViewportWidth, setDomainViewportWidth] = useState(0);
  const [urlViewportWidth, setUrlViewportWidth] = useState(0);
  const [domainColumnWidths, setDomainColumnWidths] = useState<
    Record<ThemeColumnKey, number>
  >(DEFAULT_THEME_COLUMN_WIDTHS);
  const [urlColumnWidths, setUrlColumnWidths] = useState<
    Record<CommentColumnKey, number>
  >(DEFAULT_COMMENT_COLUMN_WIDTHS);

  useEffect(() => {
    const updateWidths = () => {
      setDomainViewportWidth(domainTableViewportRef.current?.clientWidth ?? 0);
      setUrlViewportWidth(urlTableViewportRef.current?.clientWidth ?? 0);
    };

    updateWidths();

    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(updateWidths)
        : null;

    if (domainTableViewportRef.current) {
      resizeObserver?.observe(domainTableViewportRef.current);
    }

    if (urlTableViewportRef.current) {
      resizeObserver?.observe(urlTableViewportRef.current);
    }

    window.addEventListener("resize", updateWidths);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", updateWidths);
    };
  }, [activeTab]);

  useEffect(() => {
    function handlePointerMove(event: PointerEvent) {
      const resizeState = resizeStateRef.current;
      if (!resizeState) return;

      const delta = event.clientX - resizeState.startX;

      if (resizeState.table === "themes") {
        const nextWidth = clamp(
          resizeState.startWidth + delta,
          MIN_THEME_COLUMN_WIDTHS[resizeState.key],
          MAX_THEME_COLUMN_WIDTHS[resizeState.key],
        );

        setDomainColumnWidths((currentWidths) => ({
          ...currentWidths,
          [resizeState.key]: nextWidth,
        }));
      } else {
        const nextWidth = clamp(
          resizeState.startWidth + delta,
          MIN_COMMENT_COLUMN_WIDTHS[resizeState.key],
          MAX_COMMENT_COLUMN_WIDTHS[resizeState.key],
        );

        setUrlColumnWidths((currentWidths) => ({
          ...currentWidths,
          [resizeState.key]: nextWidth,
        }));
      }
    }

    function handlePointerUp() {
      if (!resizeStateRef.current) return;

      resizeStateRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  function startDomainColumnResize(
    event: React.PointerEvent<HTMLButtonElement>,
    key: ThemeColumnKey | CommentColumnKey,
  ) {
    event.preventDefault();
    event.stopPropagation();

    const domainKey = key as ThemeColumnKey;

    resizeStateRef.current = {
      table: "themes",
      key: domainKey,
      startX: event.clientX,
      startWidth: domainColumnWidths[domainKey],
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function startUrlColumnResize(
    event: React.PointerEvent<HTMLButtonElement>,
    key: ThemeColumnKey | CommentColumnKey,
  ) {
    event.preventDefault();
    event.stopPropagation();

    const urlKey = key as CommentColumnKey;

    resizeStateRef.current = {
      table: "comments",
      key: urlKey,
      startX: event.clientX,
      startWidth: urlColumnWidths[urlKey],
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  const rawDomainTableWidth = THEME_TABLE_COLUMNS.reduce(
    (total, key) => total + domainColumnWidths[key],
    0,
  );

  const domainTableWidth = Math.max(rawDomainTableWidth, domainViewportWidth);
  const domainExtraWidth = Math.max(0, domainTableWidth - rawDomainTableWidth);

  const displayedDomainColumnWidths = useMemo<Record<ThemeColumnKey, number>>(
    () => ({
      ...domainColumnWidths,
      domain: domainColumnWidths.domain + domainExtraWidth,
    }),
    [domainColumnWidths, domainExtraWidth],
  );

  const domainTableGridStyle: React.CSSProperties = {
    width: `${domainTableWidth}px`,
    minWidth: `${domainTableWidth}px`,
    gridTemplateColumns: THEME_TABLE_COLUMNS.map(
      (key) => `${displayedDomainColumnWidths[key]}px`,
    ).join(" "),
  };

  const rawUrlTableWidth = COMMENT_TABLE_COLUMNS.reduce(
    (total, key) => total + urlColumnWidths[key],
    0,
  );

  const urlTableWidth = Math.max(rawUrlTableWidth, urlViewportWidth);
  const urlExtraWidth = Math.max(0, urlTableWidth - rawUrlTableWidth);

  const displayedUrlColumnWidths = useMemo<Record<CommentColumnKey, number>>(
    () => ({
      ...urlColumnWidths,
      urlPage: urlColumnWidths.urlPage + urlExtraWidth,
    }),
    [urlColumnWidths, urlExtraWidth],
  );

  const urlTableGridStyle: React.CSSProperties = {
    width: `${urlTableWidth}px`,
    minWidth: `${urlTableWidth}px`,
    gridTemplateColumns: COMMENT_TABLE_COLUMNS.map(
      (key) => `${displayedUrlColumnWidths[key]}px`,
    ).join(" "),
  };

  const filteredDomains = useMemo(() => {
    const q = query.trim().toLowerCase();
    return THEME_ROWS.filter((row) => {
      const matchesType = sentimentFilter === "All" || row.type === sentimentFilter;
      const matchesQuery =
        !q ||
        row.domain.toLowerCase().includes(q) ||
        row.displayName.toLowerCase().includes(q) ||
        row.type.toLowerCase().includes(q) ||
        row.action.toLowerCase().includes(q) ||
        row.modelCoverage.some((item) =>
          item.model.toLowerCase().includes(q),
        ) ||
        row.competitors.some((c) => c.toLowerCase().includes(q));
      return matchesType && matchesQuery;
    });
  }, [query, sentimentFilter]);

  const filteredUrls = useMemo(() => {
    const q = query.trim().toLowerCase();
    return COMMENT_ROWS.filter(
      (row) =>
        !q ||
        row.title.toLowerCase().includes(q) ||
        row.path.toLowerCase().includes(q) ||
        row.domain.toLowerCase().includes(q) ||
        row.action.toLowerCase().includes(q) ||
        row.citedBy.some((s) => s.toLowerCase().includes(q)) ||
        row.competitors.some((c) => c.toLowerCase().includes(q)),
    );
  }, [query]);

  return (
    <section className="w-full overflow-hidden rounded-[15px] bg-white">
      <div className="flex flex-col gap-3 border-b border-black/[0.055] px-5 py-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h2 className="text-[16px] font-semibold tracking-[-0.025em] text-[#181925]">
            What Reddit says about you
          </h2>
          <p className="mt-1 max-w-[720px] text-[13px] font-medium leading-5 tracking-[-0.01em] text-black/42">
            Recurring themes and real comments describing your brand across tracked Reddit conversations. Click any theme to open the response guide.
          </p>
        </div>

      </div>

      <div className="flex items-center justify-between gap-3 border-b border-black/[0.055] px-5 py-3">
        <BrandTrustTabs value={activeTab} onChange={setActiveTab} />
        <div className="flex min-w-0 shrink-0 items-center gap-2">
          <div className="relative w-[340px] max-w-[42vw]">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[#999999]"
            />

            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={activeTab === "themes" ? "Search themes" : "Search comments"}
              className="h-8 w-full rounded-[8px] bg-[#f5f5f5] pl-8 pr-3 text-sm font-medium text-[#181925] outline-none ring-0 transition-all placeholder:text-[#b3b3b3] focus:outline-2 focus:outline-[#8677FF] focus:ring-2 focus:ring-[#D8D3FF]"
            />
          </div>

          <HeaderFilterSelect
            label="Sentiment"
            value={sentimentFilter}
            options={SOURCE_TYPE_OPTIONS}
            onChange={(o) => setSentimentFilter(o.value)}
          />
        </div>
      </div>

      {activeTab === "themes" ? (
        <div
          ref={domainTableViewportRef}
          className="w-full max-w-full overflow-x-auto overflow-y-hidden pb-0 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          <div style={{ width: domainTableWidth, minWidth: domainTableWidth }}>
            <div
              className="grid border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34"
              style={domainTableGridStyle}
            >
              <ResizableSourceHeaderCell
                label="Theme"
                columnKey="domain"
                first
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Sentiment"
                columnKey="type"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Comments"
                columnKey="citations"
                align="center"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Trend"
                columnKey="trend"
                align="center"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Share"
                columnKey="market"
                align="center"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Positive"
                columnKey="yours"
                align="center"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Signal"
                columnKey="gap"
                align="center"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Subreddits"
                columnKey="models"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Topics"
                columnKey="competitors"
                onResizeStart={startDomainColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Example"
                columnKey="action"
                onResizeStart={startDomainColumnResize}
              />
            </div>

            {filteredDomains.map((row) => (
              <button
                key={row.id}
                type="button"
                onClick={() => onRowClick(row)}
                className="group grid min-h-[58px] w-full cursor-pointer items-center border-b border-black/[0.045] py-2 text-left transition hover:bg-[#FAFAFA] last:border-b-0"
                style={domainTableGridStyle}
              >
                <div className="flex min-w-0 items-center gap-2.5 overflow-hidden pl-5 pr-6">
                  <SourceLogo domain={row.domain} size={22} />
                  <div className="min-w-0">
                    <div className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                      {row.displayName}
                    </div>
                    <div className="truncate text-[11px] font-medium tracking-[-0.01em] text-black/38">
                      {row.domain}
                    </div>
                  </div>
                </div>

                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <TypePill type={row.type} />
                </div>
                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6 text-center text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                  {row.citations}
                </div>

                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6">
                  <VelocityBadge velocity={row.velocity} pct={row.velocityPct} />
                </div>

                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6">
                  <PresenceValue value={row.marketPresence} />
                </div>

                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6">
                  <PresenceValue value={row.yourPresence} muted />
                </div>

                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6">
                  <GapPill status={row.gapStatus} />
                </div>
                <div className="min-w-0 overflow-visible px-3 pr-6">
                  <SubredditCoverageRow coverage={row.modelCoverage} />
                </div>
                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <TopicPills competitors={row.competitors} />
                </div>

                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <div className="flex min-w-0 flex-col gap-1">
                    <div className="line-clamp-1 text-[12px] font-semibold leading-4 tracking-[-0.01em] text-[#181925]">
                      {row.action}
                    </div>

                    <span className="inline-flex w-fit items-center gap-1 text-[11px] font-semibold tracking-[-0.01em] text-[#5F50D8] transition group-hover:opacity-75">
                      View response guide
                      <ArrowRight size={12} strokeWidth={2.2} />
                    </span>
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div
          ref={urlTableViewportRef}
          className="w-full max-w-full overflow-x-auto overflow-y-hidden pb-0 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          <div style={{ width: urlTableWidth, minWidth: urlTableWidth }}>
            <div
              className="grid border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34"
              style={urlTableGridStyle}
            >
              <ResizableSourceHeaderCell
                label="Comment"
                columnKey="urlPage"
                first
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Subreddit"
                columnKey="urlDomain"
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Sentiment"
                columnKey="citedBy"
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Score"
                columnKey="prompts"
                align="center"
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Mentions Bantico"
                columnKey="mentionsBantico"
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Topic"
                columnKey="urlCompetitors"
                onResizeStart={startUrlColumnResize}
              />

              <ResizableSourceHeaderCell
                label="Action"
                columnKey="urlAction"
                onResizeStart={startUrlColumnResize}
              />
            </div>

            {filteredUrls.map((row) => (
              <div
                key={row.id}
                className="grid min-h-[56px] items-center border-b border-black/[0.045] py-2 last:border-b-0"
                style={urlTableGridStyle}
              >
                <div className="min-w-0 overflow-hidden pl-5 pr-6">
                  <div className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                    {row.title}
                  </div>
                  <div className="truncate text-[11px] font-medium tracking-[-0.01em] text-black/38">
                    {row.path}
                  </div>
                </div>

                <div className="flex min-w-0 items-center gap-2 overflow-hidden px-3 pr-6">
                  <SourceLogo domain={row.domain} size={20} />
                  <span className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                    {row.domain}
                  </span>
                </div>

                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <SentimentStack models={row.citedBy} />
                </div>
                <div className="flex min-w-0 items-center justify-center overflow-hidden px-3 pr-6 text-center text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                  {row.prompts}
                </div>
                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <MentionPill mentionsBantico={row.mentionsBantico} />
                </div>
                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <TopicPills competitors={row.competitors} />
                </div>

                <div className="min-w-0 overflow-hidden px-3 pr-6">
                  <button
                    type="button"
                    className="inline-flex max-w-full items-center gap-1 text-left text-[12px] font-semibold tracking-[-0.01em] text-[#5F50D8]"
                  >
                    <span className="truncate">{row.action}</span>
                    <ExternalLink
                      size={13}
                      strokeWidth={2}
                      className="shrink-0"
                    />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────
export default function BrandTrustPage() {
  const [activeThemeRow, setActiveThemeRow] =
    useState<ThemeRow | null>(null);

  return (
    <div className="flex h-full min-h-0 bg-[#F7F7F7] text-[#181925]">
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]"
        style={{
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
        }}
      >
        <BrandTrustTopSection>
          <div className="mt-4 w-full px-0">
            <BrandTrustPanel onRowClick={setActiveThemeRow} />
            <div className="h-8" />
          </div>
        </BrandTrustTopSection>
      </div>

      <AnimatePresence>
        {activeThemeRow ? (
          <ThemeDrawer
            row={activeThemeRow}
            onClose={() => setActiveThemeRow(null)}
          />
        ) : null}
      </AnimatePresence>
    </div>
  );
}