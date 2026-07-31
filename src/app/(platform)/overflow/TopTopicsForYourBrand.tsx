"use client";

import { Hash, type LucideIcon } from "lucide-react";

type TopicType =
  | "Reddit lead generation"
  | "Finding customers on Reddit"
  | "Reddit CRM"
  | "Competitor monitoring"
  | "Organic customer acquisition";

type TopicRow = {
  topic: TopicType;
  yourMentions: number;
  competitorMentions: number;
};

const TOPIC_COLORS: Record<TopicType, { bg: string; text: string }> = {
  "Reddit lead generation": {
    bg: "#D4F7E1",
    text: "#087D47",
  },
  "Finding customers on Reddit": {
    bg: "#FFE7C2",
    text: "#AD4E0B",
  },
  "Reddit CRM": {
    bg: "#FFE2E3",
    text: "#A91C24",
  },
  "Competitor monitoring": {
    bg: "#D5F4F6",
    text: "#0C7E88",
  },
  "Organic customer acquisition": {
    bg: "#D9EAFF",
    text: "#155CBD",
  },
};

const GAP_COLORS = {
  ahead: {
    bg: "#D4F7E1",
    text: "#087D47",
  },
  farBehind: {
    bg: "#FFE7C2",
    text: "#AD4E0B",
  },
  behind: {
    bg: "#FFE2E3",
    text: "#A91C24",
  },
  even: {
    bg: "#F1F3F5",
    text: "#343A40",
  },
};

const rows: TopicRow[] = [
  {
    topic: "Reddit lead generation",
    yourMentions: 28,
    competitorMentions: 41,
  },
  {
    topic: "Finding customers on Reddit",
    yourMentions: 34,
    competitorMentions: 29,
  },
  {
    topic: "Reddit CRM",
    yourMentions: 22,
    competitorMentions: 38,
  },
  {
    topic: "Competitor monitoring",
    yourMentions: 19,
    competitorMentions: 33,
  },
  {
    topic: "Organic customer acquisition",
    yourMentions: 31,
    competitorMentions: 27,
  },
];

function SectionHeader({
  title,
  description,
  action,
  Icon,
}: {
  title: string;
  description?: string;
  action?: string;
  Icon?: LucideIcon;
}) {
  return (
    <div className="mb-3 flex items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-2">
        {Icon ? (
          <Icon
            className="mt-[2px] h-4 w-4 shrink-0 text-black/38"
            strokeWidth={1.8}
          />
        ) : null}

        <div className="min-w-0">
          <h2 className="text-[15px] font-semibold tracking-[-0.025em] text-[#181925]">
            {title}
          </h2>

          {description ? (
            <p className="mt-1 text-[13px] font-medium leading-5 tracking-[-0.01em] text-black/42">
              {description}
            </p>
          ) : null}
        </div>
      </div>

      {action ? (
        <button
          type="button"
          className="shrink-0 text-[12px] font-semibold tracking-[-0.01em] text-black/38 transition hover:text-[#181925]"
        >
          {action}
        </button>
      ) : null}
    </div>
  );
}

function getDelta(row: TopicRow) {
  return row.yourMentions - row.competitorMentions;
}

function formatDelta(value: number) {
  if (value > 0) return `+${value}`;
  if (value < 0) return `${value}`;
  return "0";
}

function getDeltaColor(value: number) {
  if (value > 0) return GAP_COLORS.ahead;
  if (value <= -15) return GAP_COLORS.farBehind;
  if (value < 0) return GAP_COLORS.behind;

  return GAP_COLORS.even;
}

function TopicTag({
  topic,
}: {
  topic: TopicType;
}) {
  const color = TOPIC_COLORS[topic];

  return (
    <span
      className="inline-flex max-w-full items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      <span className="truncate">{topic}</span>
    </span>
  );
}

function GapTag({
  value,
}: {
  value: number;
}) {
  const color = getDeltaColor(value);

  return (
    <span
      className="inline-flex min-w-[42px] justify-center rounded-[6px] px-1.5 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      {formatDelta(value)}
    </span>
  );
}

export default function TopTopicsForYourBrand() {
  return (
    <div className="h-full rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <SectionHeader
        title="Brand topic mentions"
        description="Topics mentioning your brand and competitors."
        action="View topics"
        Icon={Hash}
      />

      <div className="-mx-5">
        <div className="grid grid-cols-[minmax(0,1.35fr)_82px_94px_78px] border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
          <div className="border-r border-black/[0.045] px-5 py-2">
            Topic
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            You
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            Competitors
          </div>

          <div className="py-2 pl-2 pr-5 text-right">
            Gap
          </div>
        </div>

        {rows.map((row) => {
          const delta = getDelta(row);

          return (
            <div
              key={row.topic}
              className="grid h-[38px] grid-cols-[minmax(0,1.35fr)_82px_94px_78px] items-center border-b border-black/[0.045] last:border-b-0"
            >
              <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-5">
                <TopicTag topic={row.topic} />
              </div>

              <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
                {row.yourMentions}
              </div>

              <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
                {row.competitorMentions}
              </div>

              <div className="flex h-full items-center justify-end pl-2 pr-5">
                <GapTag value={delta} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}