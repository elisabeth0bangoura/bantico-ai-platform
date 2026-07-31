"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, ChevronDown, ExternalLink } from "lucide-react";

import {
  VisitorsChartView,
  type BucketConfig,
} from "./Chart_Competitors/VisitorsChartView";
import type { Timeline } from "@/components/Home/Top_Stats/page";
import HeaderLocationSelect, {
  type LocationFilterOption,
} from "../HeaderLocationSelect";

type Tone = "Positive" | "Neutral" | "Mixed";
type CompetitorDetailTab = "topics" | "subreddits";
type TopicActionMode = "theyLead" | "youLead";

type HeaderFilterOption = {
  label: string;
  value: string;
  icon?: ReactNode;
  triggerIcon?: ReactNode;
};

type Competitor = {
  id: string;
  name: string;
  domain: string;
  mentions: number;
  yourMentions: number;
  sentiment: number;
  tone: Tone;
  topicsTheyLead: number;
  competitorTopics: string[];
  yourTopics: string[];
  subredditGaps: {
    title: string;
    domain: string;
  }[];
};

const FILTER_MENU_EASE = [0.22, 1, 0.36, 1] as const;
const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const TAG_COLORS = {
  blue: "#C7D1F2",
  orange: "#EFBBA7",
  cyan: "#A7DDEE",
  green: "#B2E4B8",
  mint: "#BDE4DD",
  pink: "#ECAFC6",
  purple: "#CBB0E0",
};

const REDDIT_COMMUNITIES = [
  { name: "r/SaaS", short: "S" },
  { name: "r/startups", short: "St" },
  { name: "r/Entrepreneur", short: "E" },
  { name: "r/marketing", short: "M" },
];

const BRAND_LOGO_DOMAINS: Record<string, string | null> = {
  GummySearch: "gummysearch.com",
  Syften: "syften.com",
  Bantico: null,
  F5Bot: "f5bot.com",
  Brand24: "brand24.com",
};

const COMPETITOR_TOPIC_NEXT_ACTIONS: Record<string, string> = {
  "Reddit lead generation":
    "Publish a practical Reddit lead-generation workflow with real examples.",
  "Finding customers on Reddit":
    "Create a customer-acquisition guide built around helpful participation.",
  "GummySearch alternatives":
    "Create a clear competitor comparison focused on pipeline and follow-ups.",
  "Reddit audience research":
    "Show how Bantico turns audience research into managed relationships.",
  "Reddit monitoring for agencies":
    "Add agency-specific monitoring, assignment, and reporting examples.",
  "Reddit keyword alerts":
    "Show faster alerts with qualification and next-step workflows.",
  "Tracking competitor mentions on Reddit":
    "Publish a competitor-monitoring workflow with conversation examples.",
  "Reddit social listening tools":
    "Create a Reddit-first social-listening comparison page.",
  "Free Reddit mention alerts":
    "Explain when teams need more than basic mention notifications.",
  "Monitoring Reddit comments":
    "Show comment-level tracking and opportunity qualification.",
  "Brand monitoring on Reddit":
    "Publish brand-trust and mention-analysis examples.",
};

const YOUR_TOPIC_NEXT_ACTIONS: Record<string, string> = {
  "Reddit CRM for sales teams":
    "Keep the Reddit relationship workflow prominent in product messaging.",
  "Turn Reddit conversations into customers":
    "Keep the complete conversation-to-customer workflow visible.",
  "Manage Reddit leads and follow-ups":
    "Keep follow-up dates and next actions central to the product.",
  "Reddit sales pipeline for agencies":
    "Keep agency pipeline examples and team workflows updated.",
  "Track people found on Reddit":
    "Keep contact enrichment connected to the original Reddit conversation.",
  "Reddit relationship management":
    "Keep relationship context as the key product differentiator.",
  "Find high-intent Reddit conversations":
    "Keep intent signals clear in discovery and qualification views.",
  "Save Reddit users as contacts":
    "Keep the save-to-contact workflow fast and visible.",
  "Reddit outreach without spam":
    "Keep helpful, contextual engagement central to the positioning.",
  "From Reddit comment to customer":
    "Keep this end-to-end workflow visible across the landing page and app.",
};

const COMPETITORS: Competitor[] = [
  {
    id: "gummysearch",
    name: "GummySearch",
    domain: "gummysearch.com",
    mentions: 68,
    yourMentions: 42,
    sentiment: 74,
    tone: "Positive",
    topicsTheyLead: 8,
    competitorTopics: [
      "Reddit lead generation",
      "Finding customers on Reddit",
      "GummySearch alternatives",
      "Reddit audience research",
    ],
    yourTopics: [
      "Reddit CRM for sales teams",
      "Turn Reddit conversations into customers",
    ],
    subredditGaps: [
      { title: "r/SaaS — lead generation tools", domain: "reddit.com/r/SaaS" },
      {
        title: "r/Entrepreneur — finding first customers",
        domain: "reddit.com/r/Entrepreneur",
      },
      {
        title: "r/marketing — Reddit audience research",
        domain: "reddit.com/r/marketing",
      },
    ],
  },
  {
    id: "syften",
    name: "Syften",
    domain: "syften.com",
    mentions: 61,
    yourMentions: 42,
    sentiment: 71,
    tone: "Positive",
    topicsTheyLead: 6,
    competitorTopics: [
      "Reddit monitoring for agencies",
      "Reddit keyword alerts",
      "Tracking competitor mentions on Reddit",
    ],
    yourTopics: [
      "Manage Reddit leads and follow-ups",
      "Reddit sales pipeline for agencies",
    ],
    subredditGaps: [
      {
        title: "r/startups — competitor mention alerts",
        domain: "reddit.com/r/startups",
      },
      {
        title: "r/SaaS — Reddit monitoring workflows",
        domain: "reddit.com/r/SaaS",
      },
    ],
  },
  {
    id: "f5bot",
    name: "F5Bot",
    domain: "f5bot.com",
    mentions: 34,
    yourMentions: 42,
    sentiment: 63,
    tone: "Neutral",
    topicsTheyLead: 3,
    competitorTopics: [
      "Free Reddit mention alerts",
      "Monitoring Reddit comments",
    ],
    yourTopics: [
      "Track people found on Reddit",
      "Reddit relationship management",
      "Find high-intent Reddit conversations",
    ],
    subredditGaps: [
      {
        title: "r/smallbusiness — simple Reddit alerts",
        domain: "reddit.com/r/smallbusiness",
      },
    ],
  },
  {
    id: "brand24",
    name: "Brand24",
    domain: "brand24.com",
    mentions: 24,
    yourMentions: 42,
    sentiment: 58,
    tone: "Mixed",
    topicsTheyLead: 2,
    competitorTopics: [
      "Reddit social listening tools",
      "Brand monitoring on Reddit",
    ],
    yourTopics: [
      "Save Reddit users as contacts",
      "Reddit outreach without spam",
      "From Reddit comment to customer",
    ],
    subredditGaps: [
      {
        title: "r/marketing — Reddit brand monitoring",
        domain: "reddit.com/r/marketing",
      },
    ],
  },
];

const DEFAULT_COMPETITOR = COMPETITORS[0]!;

function buildLast30DayLabels() {
  const now = new Date();

  return Array.from({ length: 30 }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - (29 - index));

    return date.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  });
}

const CHART_BUCKET_LABELS = buildLast30DayLabels();

const CHART_YOUR_BRAND = [
  23, 24, 27, 30, 29, 30, 29, 28, 29, 32, 37, 38, 40, 39, 38, 41, 42, 44, 45,
  48, 49, 48, 47, 50, 51, 53, 57, 58, 61, 59,
];

const CHART_COMPETITOR_BASE = [
  31, 32, 35, 37, 36, 35, 34, 33, 36, 38, 42, 43, 45, 44, 43, 46, 47, 48, 52,
  53, 55, 54, 53, 56, 57, 60, 65, 66, 69, 68,
];

const CHART_ZEROES = CHART_BUCKET_LABELS.map(() => 0);

function buildSelectedCompetitorSeries(competitor: Competitor) {
  const baseEnd = CHART_COMPETITOR_BASE[CHART_COMPETITOR_BASE.length - 1] || 68;
  const ratio = competitor.mentions / baseEnd;

  return CHART_COMPETITOR_BASE.map((value) => {
    return Math.max(0, Math.round(value * ratio));
  });
}

function getTopicAction(
  topic: string,
  mode: TopicActionMode,
  fallback: string,
) {
  const actions =
    mode === "theyLead"
      ? COMPETITOR_TOPIC_NEXT_ACTIONS
      : YOUR_TOPIC_NEXT_ACTIONS;

  return actions[topic] ?? fallback;
}

function getBrandfetchLogoSrc(domain: string) {
  const cleanDomain = domain
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split("/")[0];

  return `https://cdn.brandfetch.io/domain/${cleanDomain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`;
}

function getBrandLogoSrc(brand: string) {
  const domain = BRAND_LOGO_DOMAINS[brand];
  if (!domain) return null;

  return getBrandfetchLogoSrc(domain);
}

function brandInitial(brand: string) {
  return brand.trim().charAt(0).toUpperCase() || "•";
}

function BanticoMark({ size = 13 }: { size?: number }) {
  const cell = Math.max(3, Math.round(size * 0.42));
  const gap = Math.max(1, Math.round(size * 0.08));

  return (
    <span
      className="relative block shrink-0"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: 0, top: 0, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: cell + gap, top: 0, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{ left: 0, top: cell + gap, width: cell, height: cell }}
      />
      <span
        className="absolute rounded-[3px] bg-[#FC00DF]"
        style={{
          left: cell + gap,
          top: cell + gap,
          width: cell,
          height: cell,
          opacity: 0.78,
        }}
      />
    </span>
  );
}

function BrandLogo({ brand, size = 22 }: { brand: string; size?: number }) {
  const logoSrc = getBrandLogoSrc(brand);
  const isBantico = brand === "Bantico";

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.10] bg-white p-[1px]"
      style={{
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
      }}
    >
      {isBantico ? (
        <BanticoMark size={Math.round(size * 0.6)} />
      ) : logoSrc ? (
        <>
          <img
            src={logoSrc}
            alt={brand}
            className="block h-full w-full rounded-full object-contain"
            draggable={false}
            onError={(event) => {
              event.currentTarget.style.display = "none";

              const fallback = event.currentTarget
                .nextElementSibling as HTMLElement | null;

              if (fallback) fallback.style.display = "inline-flex";
            }}
          />

          <span
            className="hidden h-full w-full items-center justify-center rounded-full text-[9px] font-semibold leading-none text-[#181925]"
            aria-hidden="true"
          >
            {brandInitial(brand)}
          </span>
        </>
      ) : (
        <span className="inline-flex h-full w-full items-center justify-center rounded-full text-[9px] font-semibold leading-none text-[#181925]">
          {brandInitial(brand)}
        </span>
      )}
    </span>
  );
}

function domainInitial(domain: string) {
  return domain.trim().charAt(0).toUpperCase() || "•";
}

function SourceLogo({ domain, size = 18 }: { domain: string; size?: number }) {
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
        onError={(event) => {
          event.currentTarget.style.display = "none";

          const fallback = event.currentTarget
            .nextElementSibling as HTMLElement | null;

          if (fallback) fallback.style.display = "inline-flex";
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
        src={`https://cdn.brandfetch.io/domain/${domain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`}
        alt={name}
        className="h-full w-full rounded-full object-contain"
        draggable={false}
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
    </span>
  );
}

function RedditCommunityBadge({
  label,
  size = 18,
}: {
  label: string;
  size?: number;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-full border border-white bg-[#F4F4F4] text-[7px] font-semibold text-[#555] shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {label}
    </span>
  );
}

function SubredditLogoStack() {
  return (
    <span className="flex shrink-0 items-center -space-x-1">
      {REDDIT_COMMUNITIES.map((community) => (
        <RedditCommunityBadge
          key={community.name}
          label={community.short}
          size={18}
        />
      ))}
    </span>
  );
}

function PeriodIcon() {
  return (
    <CalendarDays
      className="h-3.5 w-3.5 shrink-0 text-black/45"
      strokeWidth={1.8}
    />
  );
}

function CompetitorStatsHeader() {
  const aheadOfYou = COMPETITORS.filter(
    (competitor) => competitor.mentions > competitor.yourMentions,
  ).length;
  const topicsYouLead = new Set(
    COMPETITORS.flatMap((competitor) => competitor.yourTopics),
  ).size;
  const biggestGapCompetitor = [...COMPETITORS].sort(
    (a, b) =>
      b.mentions - b.yourMentions - (a.mentions - a.yourMentions),
  )[0];
  const biggestGap = biggestGapCompetitor
    ? biggestGapCompetitor.mentions - biggestGapCompetitor.yourMentions
    : 0;

  const stats = [
    {
      label: "Tracked competitors",
      value: String(COMPETITORS.length),
      detail: "monitored",
      change: "+1",
    },
    {
      label: "Ahead of you",
      value: String(aheadOfYou),
      detail: "competitors",
      change: "-1",
    },
    {
      label: "You lead",
      value: String(topicsYouLead),
      detail: "topics",
      change: "+3",
    },
    {
      label: "Biggest gap",
      value: `${Math.max(0, biggestGap)}% behind`,
      detail: biggestGapCompetitor ? `vs ${biggestGapCompetitor.name}` : "",
      change: "-3%",
    },
  ];

  return (
    <div className="flex flex-wrap items-start gap-x-12 gap-y-5">
      {stats.map((stat) => (
        <div key={stat.label} className="min-w-[130px]">
          <div className="text-[13px] font-medium tracking-[-0.01em] text-black/42">
            {stat.label}
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-[17px] font-semibold tracking-[-0.025em] text-[#181925]">
              {stat.value}
            </span>
            <span className="text-[12px] font-medium text-black/38">
              {stat.detail}
            </span>
          </div>
          <div className="mt-1 text-[11px] font-semibold text-[#22C55E]">
            {stat.change}
          </div>
        </div>
      ))}
    </div>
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
  onChange: (option: HeaderFilterOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-black/[0.07] bg-white px-3 text-[13px] font-medium tracking-[-0.01em] text-[#2B2B2B] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA]"
      >
        {icon ? <span className="shrink-0 text-black/35">{icon}</span> : null}

        <span className="text-black/36">{label}</span>
        <span>{value}</span>

        <ChevronDown className="h-3.5 w-3.5 text-black/35" strokeWidth={2} />
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key={`${label}-menu`}
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[220px] overflow-hidden rounded-[14px] border border-black/[0.07] bg-white p-1 shadow-[0_18px_55px_rgba(0,0,0,0.13)]"
            initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
            exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
            transition={{ duration: 0.24, ease: FILTER_MENU_EASE }}
          >
            <div className="px-3 pb-1 pt-2 text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
              {label}
            </div>

            <div className="py-1">
              {options.map((option) => {
                const active = option.value === value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      onChange(option);
                      setOpen(false);
                    }}
                    className="flex h-9 w-full items-center justify-between gap-3 rounded-[10px] px-3 text-left text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition hover:bg-[#F6F6F6]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {option.icon ? (
                        <span className="shrink-0">{option.icon}</span>
                      ) : null}
                      <span className="truncate">{option.label}</span>
                    </span>

                    {active ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#181925]" />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function HorizontalTableScroller({
  children,
}: {
  children: ReactNode;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);

  function handleWheel(event: React.WheelEvent<HTMLDivElement>) {
    const element = event.currentTarget;
    const maxScrollLeft = element.scrollWidth - element.clientWidth;

    if (maxScrollLeft <= 0) return;

    const delta =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.deltaY;

    if (!delta) return;

    const nextScrollLeft = Math.max(
      0,
      Math.min(maxScrollLeft, element.scrollLeft + delta),
    );

    if (nextScrollLeft === element.scrollLeft) return;

    event.preventDefault();
    element.scrollLeft = nextScrollLeft;
  }

  return (
    <div
      ref={scrollRef}
      tabIndex={0}
      onWheel={handleWheel}
      className="block w-full min-w-0 max-w-full overflow-x-auto overflow-y-hidden pb-2 outline-none [scrollbar-color:rgba(24,25,37,0.30)_transparent] [scrollbar-width:auto] focus-visible:ring-1 focus-visible:ring-black/10 [&::-webkit-scrollbar]:h-[10px] [&::-webkit-scrollbar-track]:bg-[#F4F4F4] [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:border-2 [&::-webkit-scrollbar-thumb]:border-[#F4F4F4] [&::-webkit-scrollbar-thumb]:bg-black/25"
      style={{
        WebkitOverflowScrolling: "touch",
        overscrollBehaviorX: "contain",
        touchAction: "pan-x pan-y",
      }}
    >
      {children}
    </div>
  );
}

function ToneTag({ tone }: { tone: Tone }) {
  const color =
    tone === "Positive"
      ? { bg: "#DDF8DF", text: "#16A34A" }
      : tone === "Neutral"
        ? { bg: "#DCEBFF", text: "#2563EB" }
        : { bg: "#FFE3C2", text: "#EA580C" };

  return (
    <span
      className="inline-flex h-[22px] items-center rounded-[6px] px-2 text-[11px] font-semibold tracking-[-0.01em]"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      {tone}
    </span>
  );
}

function WinnerPill({ winner }: { winner: string }) {
  const isYou = winner === "Bantico";

  return (
    <span
      className="inline-flex h-[23px] max-w-[130px] items-center gap-1.5 rounded-[6px] px-2 text-[11px] font-semibold"
      style={{
        backgroundColor: isYou ? "#DDF8DF" : "#F4F4F4",
        color: isYou ? "#16A34A" : "#181925",
      }}
    >
      <BrandLogo brand={winner} size={14} />
      <span className="truncate">{winner}</span>
    </span>
  );
}

function TopicStatusTag({ status }: { status: string }) {
  const isYouWin = status === "You lead";

  return (
    <span
      className="inline-flex h-[23px] items-center rounded-[6px] px-2 text-[11px] font-semibold"
      style={{
        backgroundColor: isYouWin ? "#DDF8DF" : "#FFE1E5",
        color: isYouWin ? "#16A34A" : "#E11D48",
      }}
    >
      {status}
    </span>
  );
}

function SourceDomainPill({ domain }: { domain: string }) {
  return (
    <span className="inline-flex h-[23px] max-w-[160px] items-center gap-1.5 rounded-[6px] bg-[#F4F4F4] px-2 text-[11px] font-semibold text-[#181925]">
      <SourceLogo domain={domain} size={14} />
      <span className="truncate">{domain}</span>
    </span>
  );
}

function SubredditGapTag() {
  return (
    <span className="inline-flex h-[23px] items-center rounded-[6px] bg-[#FFE3C2] px-2 text-[11px] font-semibold text-[#EA580C]">
      Opportunity gap
    </span>
  );
}

function buildCompetitorBucketConfig(): BucketConfig {
  const dayMs = 24 * 60 * 60 * 1000;
  const base = new Date();

  base.setHours(0, 0, 0, 0);
  base.setDate(base.getDate() - (CHART_BUCKET_LABELS.length - 1));

  return {
    count: CHART_BUCKET_LABELS.length,
    bucketStart: (i: number) => new Date(base.getTime() + i * dayMs),
    bucketEnd: (i: number) => new Date(base.getTime() + (i + 1) * dayMs),
    labelFor: (i: number) => CHART_BUCKET_LABELS[i] ?? "",
    pillIndices: [0, 7, 14, 21, CHART_BUCKET_LABELS.length - 1],
  };
}

function CompetitorMentionsChart({
  period,
  selectedCompetitor,
}: {
  period: Timeline;
  selectedCompetitor: Competitor;
}) {
  const bucketConfig = useMemo(() => buildCompetitorBucketConfig(), []);

  const competitorSeries = useMemo(
    () => buildSelectedCompetitorSeries(selectedCompetitor),
    [selectedCompetitor],
  );

  const legendItems = useMemo(
    () => [
      { label: "Bantico", color: "#FC00DF" },
      {
        label: selectedCompetitor.name,
        color: "#432CFF",
        domain: selectedCompetitor.domain,
      },
    ],
    [selectedCompetitor.domain, selectedCompetitor.name],
  );

  const emptyTopSources = useMemo(
    () => CHART_BUCKET_LABELS.map(() => null),
    [],
  );
  const emptyBuckets = useMemo(() => CHART_BUCKET_LABELS.map(() => []), []);

  return (
    <VisitorsChartView
      key={selectedCompetitor.id}
      height={430}
      bucketConfig={bucketConfig}
      seriesGray={competitorSeries}
      seriesPurple={CHART_YOUR_BRAND}
      peopleByBucket={CHART_YOUR_BRAND}
      viewsByBucket={competitorSeries}
      bucketLabels={CHART_BUCKET_LABELS}
      buyersByBucket={CHART_ZEROES}
      topSourceByBucket={emptyTopSources}
      paymentsByBucket={emptyBuckets}
      apiEventsByBucket={emptyBuckets}
      visitorsByBucket={emptyBuckets}
      periodLabel={period}
      yMin={0}
      yMax={80}
      yMaxGray={80}
      yMaxPurple={80}
      horizontalGuides={[
        { value: 20 },
        { value: 40 },
        { value: 60 },
        { value: 80 },
      ]}
      legendItems={legendItems}
    />
  );
}

function CompetitorDetailPanel({
  selectedCompetitor,
}: {
  selectedCompetitor: Competitor;
}) {
  const [activeTab, setActiveTab] = useState<CompetitorDetailTab>("topics");

  const topicRows = useMemo(
    () => [
      ...selectedCompetitor.competitorTopics.map((topic) => ({
        id: `${selectedCompetitor.id}-competitor-${topic}`,
        topic,
        winner: selectedCompetitor.name,
        status: "They lead",
        action: getTopicAction(
          topic,
          "theyLead",
          "Create stronger Reddit coverage for this topic.",
        ),
        color: TAG_COLORS.pink,
      })),
      ...selectedCompetitor.yourTopics.map((topic) => ({
        id: `${selectedCompetitor.id}-you-${topic}`,
        topic,
        winner: "Bantico",
        status: "You lead",
        action: getTopicAction(
          topic,
          "youLead",
          "Keep strengthening this Reddit workflow.",
        ),
        color: TAG_COLORS.green,
      })),
    ],
    [selectedCompetitor],
  );

  return (
    <section className="block min-w-0 max-w-full overflow-hidden rounded-[15px] bg-white">
      <div className="flex items-start justify-between gap-4 border-b border-black/[0.055] px-4 py-3">
        <div className="min-w-0">
          <div className="flex min-w-0 items-center gap-2.5">
            <BrandLogo brand="Bantico" size={26} />

            <span className="text-[13px] font-semibold tracking-[-0.01em] text-black/42">
              vs
            </span>

            <BrandLogo brand={selectedCompetitor.name} size={26} />

            <h2 className="truncate text-[15px] font-semibold tracking-[-0.025em] text-[#181925]">
              Bantico vs {selectedCompetitor.name}
            </h2>

            <ToneTag tone={selectedCompetitor.tone} />
          </div>

          <p className="mt-1 text-[13px] font-medium leading-5 tracking-[-0.01em] text-black/42">
            Topic leadership and subreddit gaps against this selected competitor.
          </p>
        </div>

        <div className="hidden shrink-0 text-[12px] font-medium text-black/38 md:block">
          Showing {selectedCompetitor.name}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 border-b border-black/[0.055] px-4 py-3">
        <div className="inline-flex rounded-[9px] bg-[#F6F6F6] p-1">
          {[
            { label: "Topics", value: "topics" as const },
            { label: "Subreddits", value: "subreddits" as const },
          ].map((tab) => {
            const active = activeTab === tab.value;

            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setActiveTab(tab.value)}
                className={[
                  "h-7 rounded-[7px] px-3 text-[12px] font-semibold tracking-[-0.01em] transition",
                  active
                    ? "bg-white text-[#181925] shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                    : "text-black/42 hover:text-[#181925]",
                ].join(" ")}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTab === "topics" ? (
        <HorizontalTableScroller>
          <div className="w-full min-w-[940px]">
            <div className="grid grid-cols-[minmax(360px,1.5fr)_150px_150px_minmax(260px,1fr)] border-b border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
              <div className="px-4 py-2">Topic</div>
              <div className="px-3 py-2">Leader</div>
              <div className="px-3 py-2">Position</div>
              <div className="px-3 py-2">Next action</div>
            </div>

            {topicRows.map((row) => (
              <div
                key={row.id}
                className="grid min-h-[46px] grid-cols-[minmax(360px,1.5fr)_150px_150px_minmax(260px,1fr)] items-center border-b border-black/[0.045] last:border-b-0"
              >
                <div className="px-4 py-2 text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                  {row.topic}
                </div>

                <div className="min-w-0 px-3 py-2">
                  <WinnerPill winner={row.winner} />
                </div>

                <div className="px-3 py-2">
                  <TopicStatusTag status={row.status} />
                </div>

                <div className="px-3 py-2 text-[12px] font-medium tracking-[-0.01em] text-black/48">
                  {row.action}
                </div>
              </div>
            ))}
          </div>
        </HorizontalTableScroller>
      ) : (
        <HorizontalTableScroller>
          <div className="w-full min-w-[820px]">
            <div className="grid grid-cols-[minmax(320px,1.4fr)_180px_180px_130px] border-b border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
              <div className="px-4 py-2">Subreddit gap</div>
              <div className="px-3 py-2">Reddit URL</div>
              <div className="px-3 py-2">Status</div>
              <div className="px-3 py-2 text-right">Action</div>
            </div>

            {selectedCompetitor.subredditGaps.map((source) => (
              <div
                key={`${source.title}-${source.domain}`}
                className="grid h-[46px] grid-cols-[minmax(320px,1.4fr)_180px_180px_130px] items-center border-b border-black/[0.045] last:border-b-0"
              >
                <div className="px-4 text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                  {source.title}
                </div>

                <div className="min-w-0 px-3">
                  <SourceDomainPill domain={source.domain} />
                </div>

                <div className="px-3">
                  <SubredditGapTag />
                </div>

                <div className="flex justify-end px-3">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-[12px] font-semibold tracking-[-0.01em] text-[#5F50D8]"
                  >
                    Open
                    <ExternalLink size={13} strokeWidth={2} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </HorizontalTableScroller>
      )}
    </section>
  );
}

export default function CompetitorsPage() {
  const [timeline, setTimeline] = useState<Timeline>("30 days");
  const [period, setPeriod] = useState<Timeline>("30 days");
  const [competitorFilter, setCompetitorFilter] = useState(
    DEFAULT_COMPETITOR.name,
  );
  const [subreddit, setSubreddit] = useState("All");
  const [location, setLocation] = useState("Global");
  const [locationScope, setLocationScope] =
    useState<LocationFilterOption | null>(null);
  const [selectedId, setSelectedId] = useState(DEFAULT_COMPETITOR.id);

  const selectedCompetitor =
    COMPETITORS.find((competitor) => competitor.id === selectedId) ??
    DEFAULT_COMPETITOR;

  const competitorOptions = useMemo<HeaderFilterOption[]>(
    () =>
      COMPETITORS.map((competitor) => ({
        label: competitor.name,
        value: competitor.name,
        icon: <BrandLogo brand={competitor.name} size={18} />,
        triggerIcon: <BrandLogo brand={competitor.name} size={18} />,
      })),
    [],
  );

  const periodOptions = useMemo<HeaderFilterOption[]>(
    () => [
      {
        label: "7 days",
        value: "7 days",
        icon: <PeriodIcon />,
        triggerIcon: <PeriodIcon />,
      },
      {
        label: "30 days",
        value: "30 days",
        icon: <PeriodIcon />,
        triggerIcon: <PeriodIcon />,
      },
      {
        label: "90 days",
        value: "90 days",
        icon: <PeriodIcon />,
        triggerIcon: <PeriodIcon />,
      },
    ],
    [],
  );

  const subredditOptions = useMemo<HeaderFilterOption[]>(
    () => [
      {
        label: "All subreddits",
        value: "All",
        icon: <SubredditLogoStack />,
        triggerIcon: <SubredditLogoStack />,
      },
      {
        label: "r/SaaS",
        value: "r/SaaS",
        icon: <RedditCommunityBadge label="S" />,
        triggerIcon: <RedditCommunityBadge label="S" />,
      },
      {
        label: "r/startups",
        value: "r/startups",
        icon: <RedditCommunityBadge label="St" />,
        triggerIcon: <RedditCommunityBadge label="St" />,
      },
      {
        label: "r/Entrepreneur",
        value: "r/Entrepreneur",
        icon: <RedditCommunityBadge label="E" />,
        triggerIcon: <RedditCommunityBadge label="E" />,
      },
      {
        label: "r/marketing",
        value: "r/marketing",
        icon: <RedditCommunityBadge label="M" />,
        triggerIcon: <RedditCommunityBadge label="M" />,
      },
      {
        label: "r/sales",
        value: "r/sales",
        icon: <RedditCommunityBadge label="Sa" />,
        triggerIcon: <RedditCommunityBadge label="Sa" />,
      },
    ],
    [],
  );

  const selectedCompetitorFilter =
    competitorOptions.find((option) => option.value === competitorFilter) ??
    competitorOptions[0];

  const selectedPeriod =
    periodOptions.find((option) => option.value === period) ?? periodOptions[1];

  const selectedSubreddit =
    subredditOptions.find((option) => option.value === subreddit) ??
    subredditOptions[0];

  function handlePeriodChange(option: HeaderFilterOption) {
    setPeriod(option.value as Timeline);
    setTimeline(option.value as Timeline);
  }

  function handleCompetitorChange(option: HeaderFilterOption) {
    setCompetitorFilter(option.value);

    const competitor = COMPETITORS.find((item) => item.name === option.value);

    if (competitor) {
      setSelectedId(competitor.id);
    }
  }

  function handleLocationChange(option: LocationFilterOption) {
    setLocation(option.value);
    setLocationScope(option);
  }

  return (
    <div className="flex h-full min-h-0 bg-[#F7F7F7] text-[#181925]">
      <div
        className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]"
        style={{
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
        }}
      >
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] px-5">
          <div className="min-w-0">
            <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
              Competitors
            </h1>
          </div>

          <div className="hidden items-center gap-2 xl:flex">
            <HeaderFilterSelect
              label="Period"
              value={period}
              icon={selectedPeriod.triggerIcon}
              options={periodOptions}
              onChange={handlePeriodChange}
            />

            <HeaderFilterSelect
              label="Subreddit"
              value={subreddit}
              icon={selectedSubreddit.triggerIcon}
              options={subredditOptions}
              onChange={(option) => setSubreddit(option.value)}
            />

            <HeaderLocationSelect
              label="Location"
              value={location}
              onChange={handleLocationChange}
            />

            <HeaderFilterSelect
              label="Competitor"
              value={competitorFilter}
              icon={selectedCompetitorFilter?.triggerIcon}
              options={competitorOptions}
              onChange={handleCompetitorChange}
            />
          </div>
        </div>

        <div data-page-scroll className="min-h-0 min-w-0 flex-1 overflow-auto">
          <div className="min-w-0 w-full">
            <div className="mb-5 flex flex-col gap-3 px-6 pt-5 xl:hidden">
              <div className="flex flex-wrap gap-2">
                <HeaderFilterSelect
                  label="Period"
                  value={period}
                  icon={selectedPeriod.triggerIcon}
                  options={periodOptions}
                  onChange={handlePeriodChange}
                />

                <HeaderFilterSelect
                  label="Subreddit"
                  value={subreddit}
                  icon={selectedSubreddit.triggerIcon}
                  options={subredditOptions}
                  onChange={(option) => setSubreddit(option.value)}
                />

                <HeaderLocationSelect
                  label="Location"
                  value={location}
                  onChange={handleLocationChange}
                />

                <HeaderFilterSelect
                  label="Competitor"
                  value={competitorFilter}
                  icon={selectedCompetitorFilter?.triggerIcon}
                  options={competitorOptions}
                  onChange={handleCompetitorChange}
                />
              </div>
            </div>

            <div className="mx-auto mt-20 ml-20 w-full max-w-[1380px] px-0 [&>div]:!max-w-none">
              <CompetitorStatsHeader />
            </div>

            <div className="mb-20 mt-8 w-full">
              <CompetitorMentionsChart
                period={timeline}
                selectedCompetitor={selectedCompetitor}
              />
            </div>

            <div className="mt-7 min-w-0 max-w-full px-0">
              <CompetitorDetailPanel selectedCompetitor={selectedCompetitor} />

              <div
                className="hidden"
                data-location-value={location}
                data-location-label={locationScope?.label ?? "Global"}
                data-location-level={locationScope?.level ?? "global"}
                data-location-country={locationScope?.country ?? ""}
                data-location-country-code={locationScope?.countryCode ?? ""}
                data-location-state={locationScope?.state ?? ""}
                data-location-city={locationScope?.city ?? ""}
                data-location-postal-code={locationScope?.postalCode ?? ""}
              />

              <div className="h-8" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}