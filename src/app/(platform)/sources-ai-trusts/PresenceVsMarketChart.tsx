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
} from "lucide-react";


type HeaderFilterOption = {
  label: string;
  value: string;
  icon?: ReactNode;
  triggerIcon?: ReactNode;
};

type DeltaTone = "good" | "bad" | "warn";

const FILTER_MENU_EASE = [0.22, 1, 0.36, 1] as const;

const SUBREDDIT_MARKERS = [
  { name: "r/SaaS", domain: "reddit.com" },
  { name: "r/startups", domain: "reddit.com" },
  { name: "r/marketing", domain: "reddit.com" },
  { name: "r/sales", domain: "reddit.com" },
];

const TOPIC_OPTIONS: HeaderFilterOption[] = [
  { label: "All topics", value: "All topics" },
  { label: "Lead management", value: "Lead management" },
  { label: "Competitor comparison", value: "Competitor comparison" },
  { label: "Product positioning", value: "Product positioning" },
  { label: "Founder promotion", value: "Founder promotion" },
  { label: "Reply automation", value: "Reply automation" },
];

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
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
    </span>
  );
}

function SubredditLogoStack() {
  return (
    <span className="flex shrink-0 items-center -space-x-1">
      {SUBREDDIT_MARKERS.map((item) => (
        <BrandfetchLogo
          key={item.name}
          name={item.name}
          domain={item.domain}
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
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClick = (event: MouseEvent) => {
      if (!ref.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <div ref={ref} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={[
          "inline-flex h-8 items-center gap-1.5 rounded-[8px] bg-white px-2.5 text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition-all active:scale-[0.99]",
          open
            ? "shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.10)]"
            : "shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
        ].join(" ")}
      >
        {icon ? (
          <span className="shrink-0 text-[#999999]">
            {icon}
          </span>
        ) : null}

        <span className="text-[#999999]">{label}</span>
        <span>{value}</span>

        <ChevronDown
          size={14}
          className="text-[#999999]"
        />
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key={`${label}-menu`}
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[240px] overflow-hidden rounded-[14px] bg-white p-1.5 shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]"
            initial={{
              opacity: 0,
              y: -6,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
            }}
            exit={{
              opacity: 0,
              y: -5,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={{
              duration: 0.24,
              ease: FILTER_MENU_EASE,
            }}
          >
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
                  className={[
                    "flex w-full items-center justify-between gap-3 rounded-[10px] px-2 py-2 text-left text-[13px] font-medium tracking-[-0.01em] transition-colors",
                    active
                      ? "bg-[#f5f5f5] text-[#181925]"
                      : "text-[#181925] hover:bg-[#f5f5f5]",
                  ].join(" ")}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    {option.icon ? (
                      <span className="shrink-0">
                        {option.icon}
                      </span>
                    ) : null}

                    <span className="truncate">
                      {option.label}
                    </span>
                  </span>

                  {active ? (
                    <Check
                      size={14}
                      className="text-[#666666]"
                    />
                  ) : null}
                </button>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function fmtDeltaPct(value: number) {
  const sign = value >= 0 ? "+" : "";
  return `${sign}${Math.round(value)}%`;
}

function getDeltaPillColors(tone: DeltaTone) {
  if (tone === "good") {
    return { bg: "#effbf2", text: "#33c758" };
  }

  if (tone === "warn") {
    return { bg: "#fff8eb", text: "#ffa600" };
  }

  return { bg: "#fff3f0", text: "#ff2f00" };
}

function StatMini({
  value,
  delta,
  label,
  inlineMeta,
  isPositiveGood = true,
  positiveTone,
  negativeTone,
}: {
  value: string;
  delta: number | string;
  label: string;
  inlineMeta?: string;
  isPositiveGood?: boolean;
  positiveTone?: DeltaTone;
  negativeTone?: DeltaTone;
}) {
  const isPositive =
    typeof delta === "number"
      ? delta >= 0
      : !String(delta).trim().startsWith("-");

  const resolvedTone: DeltaTone = isPositive
    ? (positiveTone ?? (isPositiveGood ? "good" : "bad"))
    : (negativeTone ?? (isPositiveGood ? "bad" : "good"));

  const deltaColors = getDeltaPillColors(resolvedTone);

  const deltaLabel =
    typeof delta === "number"
      ? fmtDeltaPct(delta)
      : String(delta).trim();

  return (
    <div className="min-w-[128px] shrink-0 text-left sm:min-w-[138px]">
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[13px] font-medium leading-4 text-zinc-400 sm:text-sm">
        <span>{label}</span>
      </div>

      <div className="mt-1 flex items-center gap-1.5 whitespace-nowrap">
        <div className="text-[14px] font-medium leading-4 text-zinc-900 sm:text-[15px]">
          {value}
        </div>

        {inlineMeta ? (
          <div className="text-[12px] font-medium leading-4 text-zinc-400">
            {inlineMeta}
          </div>
        ) : null}
      </div>

      <div className="mt-1">
        <span
          className="inline-flex h-4 items-center rounded-[5px] px-1 text-[11px] font-medium leading-none"
          style={{
            backgroundColor: deltaColors.bg,
            color: deltaColors.text,
          }}
        >
          {deltaLabel}
        </span>
      </div>
    </div>
  );
}

function BrandTrustTopStatsHeader() {
  return (
    <div className="mb-5 w-full overflow-x-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <div className="flex w-max min-w-full flex-nowrap items-start gap-8 pb-1">
        <StatMini
          label="Positive mentions"
          value="42"
          inlineMeta="51% share"
          delta="+8"
        />

        <StatMini
          label="Neutral mentions"
          value="9"
          inlineMeta="11% share"
          delta="-1"
          negativeTone="good"
        />

        <StatMini
          label="Skeptical mentions"
          value="18"
          inlineMeta="22% share"
          delta="+2"
          positiveTone="warn"
        />

        <StatMini
          label="Negative mentions"
          value="13"
          inlineMeta="16% share"
          delta="-3"
          negativeTone="good"
        />
      </div>
    </div>
  );
}


type PresenceSourceRow = {
  id: string;
  domain: string;
  displayName: string;
  mentionsAnalyzed: number;
  positive: number;
  neutral: number;
  skeptical: number;
  negative: number;
  overallPerception: "Mostly positive" | "Mixed" | "Mostly negative";
};

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";
const GREEN = "#31C85B";

const BRAND_CHART_ROWS: PresenceSourceRow[] = [
  {
    id: "bantico",
    domain: "bantico.com",
    displayName: "Bantico",
    mentionsAnalyzed: 42,
    positive: 54,
    neutral: 18,
    skeptical: 17,
    negative: 11,
    overallPerception: "Mostly positive",
  },
  {
    id: "peec",
    domain: "peec.ai",
    displayName: "Peec AI",
    mentionsAnalyzed: 61,
    positive: 48,
    neutral: 20,
    skeptical: 22,
    negative: 10,
    overallPerception: "Mixed",
  },
  {
    id: "profound",
    domain: "tryprofound.com",
    displayName: "Profound",
    mentionsAnalyzed: 55,
    positive: 52,
    neutral: 18,
    skeptical: 21,
    negative: 9,
    overallPerception: "Mostly positive",
  },
  {
    id: "athenahq",
    domain: "athenahq.ai",
    displayName: "AthenaHQ",
    mentionsAnalyzed: 33,
    positive: 44,
    neutral: 24,
    skeptical: 20,
    negative: 12,
    overallPerception: "Mixed",
  },
  {
    id: "scrunch",
    domain: "scrunchai.com",
    displayName: "Scrunch AI",
    mentionsAnalyzed: 24,
    positive: 39,
    neutral: 27,
    skeptical: 22,
    negative: 12,
    overallPerception: "Mixed",
  },
  {
    id: "otterly",
    domain: "otterly.ai",
    displayName: "OtterlyAI",
    mentionsAnalyzed: 18,
    positive: 46,
    neutral: 23,
    skeptical: 20,
    negative: 11,
    overallPerception: "Mixed",
  },
  {
    id: "hubspot",
    domain: "hubspot.com",
    displayName: "HubSpot",
    mentionsAnalyzed: 72,
    positive: 64,
    neutral: 18,
    skeptical: 12,
    negative: 6,
    overallPerception: "Mostly positive",
  },
  {
    id: "salesforce",
    domain: "salesforce.com",
    displayName: "Salesforce",
    mentionsAnalyzed: 58,
    positive: 50,
    neutral: 22,
    skeptical: 18,
    negative: 10,
    overallPerception: "Mostly positive",
  },
];


function getBrandfetchLogoSrc(domain: string) {
  const resolvedDomain = domain.startsWith("r/") ? "reddit.com" : domain;

  return `https://cdn.brandfetch.io/domain/${resolvedDomain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`;
}

function domainInitial(domain: string) {
  return domain.startsWith("r/")
    ? "r"
    : domain.trim().charAt(0).toUpperCase() || "•";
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

function SourceLogo({
  domain,
  displayName,
  size = 22,
}: {
  domain: string;
  displayName?: string;
  size?: number;
}) {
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
      {displayName === "Bantico" ? (
        <BanticoMark size={Math.round(size * 0.62)} />
      ) : (
        <>
          <img
            src={getBrandfetchLogoSrc(domain)}
            alt={displayName ?? domain}
            className="block h-full w-full rounded-full object-contain"
            draggable={false}
            onError={(event) => {
              event.currentTarget.style.display = "none";

              const fallback =
                event.currentTarget.nextElementSibling as HTMLElement | null;

              if (fallback) {
                fallback.style.display = "inline-flex";
              }
            }}
          />

          <span
            className="hidden h-full w-full items-center justify-center rounded-full text-[10px] font-semibold leading-none text-[#181925]"
            aria-hidden="true"
          >
            {domainInitial(domain)}
          </span>
        </>
      )}
    </span>
  );
}

function clampPercent(value: number) {
  return Math.max(0, Math.min(100, value));
}

function PresenceTooltip({
  row,
  align,
}: {
  row: PresenceSourceRow;
  align: "left" | "center" | "right";
}) {
  const perceptionTone =
    row.overallPerception === "Mostly positive"
      ? {
          bg: "#D4F7E1",
          text: "#087D47",
        }
      : row.overallPerception === "Mostly negative"
        ? {
            bg: "#FFE2E3",
            text: "#A91C24",
          }
        : {
            bg: "#FFF4B8",
            text: "#8B6500",
          };

  return (
    <div
      className={[
        "pointer-events-none absolute bottom-[calc(100%+14px)] z-[60] w-[218px]",
        align === "left"
          ? "left-0"
          : align === "right"
            ? "right-0"
            : "left-1/2 -translate-x-1/2",
      ].join(" ")}
    >
      <div className="overflow-hidden rounded-[18px] bg-white px-3.5 py-3 shadow-[0_12px_30px_rgba(15,23,42,0.10)]">
        <div className="mb-2.5 flex items-center gap-2">
          <SourceLogo
            domain={row.domain}
            displayName={row.displayName}
            size={20}
          />

          <div className="min-w-0">
            <div className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
              {row.displayName}
            </div>

            <div className="truncate text-[10.5px] font-medium tracking-[-0.01em] text-black/38">
              {row.domain}
            </div>
          </div>
        </div>

        <div className="mb-2.5 flex items-center justify-between gap-3">
          <span className="text-[11px] font-medium text-black/52">
            Overall perception
          </span>

          <span
            className="inline-flex h-[21px] items-center rounded-[6px] px-2 text-[10px] font-semibold"
            style={{
              backgroundColor: perceptionTone.bg,
              color: perceptionTone.text,
            }}
          >
            {row.overallPerception}
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-black/52">
              Positive
            </span>

            <span className="text-[11px] font-semibold text-[#087D47]">
              {row.positive}%
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-black/52">
              Neutral
            </span>

            <span className="text-[11px] font-semibold text-[#343A40]">
              {row.neutral}%
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-black/52">
              Skeptical
            </span>

            <span className="text-[11px] font-semibold text-[#8B6500]">
              {row.skeptical}%
            </span>
          </div>

          <div className="flex items-center justify-between gap-3">
            <span className="text-[11px] font-medium text-black/52">
              Negative
            </span>

            <span className="text-[11px] font-semibold text-[#A91C24]">
              {row.negative}%
            </span>
          </div>

          <div className="mt-2 border-t border-black/[0.06] pt-2">
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-medium text-black/52">
                Mentions analyzed
              </span>

              <span className="text-[11px] font-semibold text-[#181925]">
                {row.mentionsAnalyzed}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function LegendItem({
  marker,
  label,
}: {
  marker: React.ReactNode;
  label: string;
}) {
  return (
    <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
      {marker}
      <span>{label}</span>
    </div>
  );
}

function BrandTrustCompetitorChart() {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const chartRows = useMemo(() => {
    return BRAND_CHART_ROWS;
  }, []);

  const maxMentions = useMemo(() => {
    return Math.max(
      1,
      ...chartRows.map((row) => row.mentionsAnalyzed),
    );
  }, [chartRows]);

  return (
    <section className="w-full bg-transparent">
      <div className="relative h-[470px] w-full overflow-visible bg-transparent">
        <div className="absolute left-[24px] right-[24px] top-[20px] h-[275px]">
          <div className="absolute bottom-0 left-0 right-0 h-px bg-black/[0.035]" />

          {chartRows.map((row, index) => {
            const left =
              chartRows.length <= 1
                ? 0
                : (index / (chartRows.length - 1)) * 100;

            const hasMentions = row.mentionsAnalyzed > 0;

            const totalHeight = hasMentions
              ? Math.max(
                  54,
                  (row.mentionsAnalyzed / maxMentions) * 220,
                )
              : 0;

            const positiveHeight = hasMentions
              ? Math.max(
                  22,
                  totalHeight * (clampPercent(row.positive) / 100),
                )
              : 0;

            const tooltipAlign =
              index === 0
                ? "left"
                : index === chartRows.length - 1
                  ? "right"
                  : "center";

            return (
              <div
                key={row.id}
                className="absolute bottom-0 -translate-x-1/2"
                style={{ left: `${left}%` }}
                onMouseEnter={() => setHoveredIndex(index)}
                onMouseLeave={() => setHoveredIndex(null)}
              >
                {hoveredIndex === index ? (
                  <PresenceTooltip
                    row={row}
                    align={tooltipAlign}
                  />
                ) : null}

                <div className="relative flex flex-col items-center">
                  <div
                    className={[
                      "mb-2 text-[10px] font-bold leading-none",
                      hasMentions ? "text-black/42" : "text-black/24",
                    ].join(" ")}
                  >
                    {hasMentions ? `${row.positive}%` : "0%"}
                  </div>

                  <div className="relative flex items-end justify-center">
                    <div
                      className="absolute bottom-0 left-1/2 w-7 -translate-x-1/2 rounded-full bg-black/[0.035]"
                      style={{ height: totalHeight }}
                    />

                    {hasMentions ? (
                      <div
                        className="relative z-10 w-7 rounded-full transition-transform duration-150 hover:scale-[1.03]"
                        style={{
                          height: positiveHeight,
                          backgroundColor: GREEN,
                        }}
                      />
                    ) : (
                      <div
                        className="relative z-10 h-[22px] w-[22px] rounded-full border-[2px] border-dashed transition-transform duration-150 hover:scale-[1.04]"
                        style={{
                          borderColor: GREEN,
                          backgroundColor: "rgba(49,200,91,0.14)",
                        }}
                      />
                    )}
                  </div>
                </div>

                <div className="absolute left-1/2 top-[calc(100%+12px)] h-1.5 w-1.5 -translate-x-1/2 rounded-full bg-black/[0.12]" />

                <div className="absolute left-1/2 top-[calc(100%+28px)] flex h-12 w-12 -translate-x-1/2 items-center justify-center rounded-full">
                  <SourceLogo
                    domain={row.domain}
                    displayName={row.displayName}
                    size={22}
                  />
                </div>
              </div>
            );
          })}
        </div>

        <div className="pointer-events-none absolute bottom-3 left-0 right-0 z-[28] flex flex-col items-center justify-center px-6">
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 text-[11px] font-medium tracking-[-0.03em] text-[#777]">
            <LegendItem
              label="Discussion volume"
              marker={
                <span className="block h-[3px] w-5 rounded-full bg-black/[0.12]" />
              }
            />

            <LegendItem
              label="Positive sentiment"
              marker={
                <span
                  className="block h-[3px] w-5 rounded-full"
                  style={{ backgroundColor: GREEN }}
                />
              }
            />

            <LegendItem
              label="No mentions"
              marker={
                <span
                  className="h-[12px] w-[12px] rounded-full border-[2px] border-dashed"
                  style={{
                    borderColor: GREEN,
                    backgroundColor: "rgba(49,200,91,0.14)",
                  }}
                />
              }
            />

            <LegendItem
              label="Tracked brand"
              marker={
                <span className="h-1.5 w-1.5 rounded-full bg-black/[0.12]" />
              }
            />
          </div>

          <p className="mt-2.5 max-w-[520px] text-center text-[11px] font-medium leading-4 tracking-[-0.01em] text-black/34">
            Compare overall Reddit perception across your brand and tracked competitors.
          </p>
        </div>
      </div>
    </section>
  );
}



export default function BrandTrustTopSection({
  children,
}: {
  children?: ReactNode;
}) {
  const [period, setPeriod] = useState("30 days");
  const [sentiment, setSentiment] = useState("All");
  const [subreddit, setSubreddit] = useState("All");
  const [topic, setTopic] = useState("All topics");

  const periodOptions: HeaderFilterOption[] = [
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
  ];

  const sentimentOptions: HeaderFilterOption[] = [
    { label: "All sentiment", value: "All" },
    { label: "Positive", value: "Positive" },
    { label: "Neutral", value: "Neutral" },
    { label: "Skeptical", value: "Skeptical" },
    { label: "Negative", value: "Negative" },
  ];

  const subredditOptions: HeaderFilterOption[] = [
    {
      label: "All subreddits",
      value: "All",
      icon: <SubredditLogoStack />,
      triggerIcon: <SubredditLogoStack />,
    },
    { label: "r/SaaS", value: "r/SaaS" },
    { label: "r/startups", value: "r/startups" },
    { label: "r/marketing", value: "r/marketing" },
    { label: "r/Entrepreneur", value: "r/Entrepreneur" },
    { label: "r/sales", value: "r/sales" },
  ];

  const selectedPeriod =
    periodOptions.find((option) => option.value === period) ??
    periodOptions[1];

  const selectedSubreddit =
    subredditOptions.find((option) => option.value === subreddit) ??
    subredditOptions[0];

  const filterBar = (
    <div className="flex flex-wrap items-center gap-2">
      <HeaderFilterSelect
        label="Period"
        value={period}
        icon={selectedPeriod?.triggerIcon}
        options={periodOptions}
        onChange={(option) => setPeriod(option.value)}
      />

      <HeaderFilterSelect
        label="Sentiment"
        value={sentiment}
        options={sentimentOptions}
        onChange={(option) => setSentiment(option.value)}
      />

      <HeaderFilterSelect
        label="Subreddit"
        value={subreddit}
        icon={selectedSubreddit?.triggerIcon}
        options={subredditOptions}
        onChange={(option) => setSubreddit(option.value)}
      />

      <HeaderFilterSelect
        label="Topic"
        value={topic}
        options={TOPIC_OPTIONS}
        onChange={(option) => setTopic(option.value)}
      />
    </div>
  );

  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] px-5">
        <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
          Brand Trust
        </h1>

        <div className="hidden items-center gap-2 xl:flex">
          {filterBar}
        </div>
      </div>

      <div
        data-page-scroll
        className="min-h-0 flex-1 overflow-auto"
      >
        <div className="w-full">
          <div className="mb-5 flex flex-col gap-3 px-6 pt-5 xl:hidden">
            {filterBar}
          </div>

          <div className="mx-auto mt-20 ml-20 w-full max-w-[1380px] px-0 [&>div]:!max-w-none">
            <BrandTrustTopStatsHeader />
          </div>

          <div className="mx-auto mt-4 w-full max-w-[1380px] px-6">
            <BrandTrustCompetitorChart />
          </div>

          <div
            className="hidden"
            data-subreddit-value={subreddit}
            data-sentiment-value={sentiment}
            data-topic-value={topic}
            data-period-value={period}
          />

          {children}
        </div>
      </div>
    </>
  );
}