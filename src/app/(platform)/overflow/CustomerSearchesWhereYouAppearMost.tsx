"use client";

import { Search, type LucideIcon } from "lucide-react";

type TopicMentionRow = {
  topic: string;
  mentions: number;
  people: number;
  change: string;
  direction: "up" | "down";
};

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

function ChangeTag({
  change,
  direction,
}: {
  change: string;
  direction: "up" | "down";
}) {
  const isUp = direction === "up";

  return (
    <span
      className="inline-flex items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: isUp
          ? "#D4F7E1"
          : "#FFE2E3",
        color: isUp
          ? "#087D47"
          : "#A91C24",
      }}
    >
      {change}
    </span>
  );
}

export default function CustomerSearchesWhereYouAppearMost() {
  const rows: TopicMentionRow[] = [
    {
      topic: "Reddit lead generation",
      mentions: 64,
      people: 48,
      change: "+18%",
      direction: "up",
    },
    {
      topic: "Finding customers on Reddit",
      mentions: 57,
      people: 42,
      change: "+12%",
      direction: "up",
    },
    {
      topic: "GummySearch alternatives",
      mentions: 44,
      people: 36,
      change: "+26%",
      direction: "up",
    },
    {
      topic: "Reddit CRM",
      mentions: 39,
      people: 31,
      change: "+21%",
      direction: "up",
    },
    {
      topic: "Competitor monitoring",
      mentions: 32,
      people: 27,
      change: "+9%",
      direction: "up",
    },
    {
      topic: "Organic customer acquisition",
      mentions: 29,
      people: 24,
      change: "+14%",
      direction: "up",
    },
    {
      topic: "Reddit mention tracking",
      mentions: 23,
      people: 19,
      change: "-4%",
      direction: "down",
    },
    {
      topic: "Reddit outreach tools",
      mentions: 18,
      people: 16,
      change: "+6%",
      direction: "up",
    },
  ];

  return (
    <div className="rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <SectionHeader
        title="Tracked topic mentions"
        description="Activity across your tracked Reddit topics."
        action="View tracked topics"
        Icon={Search}
      />

      <div className="-mx-5">
        <div className="grid grid-cols-[minmax(0,1.5fr)_82px_68px_72px] border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
          <div className="border-r border-black/[0.045] px-5 py-2">
            Topic
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            Mentions
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            People
          </div>

          <div className="px-3 py-2 text-right">
            Change
          </div>
        </div>

        {rows.map((row) => (
          <div
            key={row.topic}
            className="grid h-[34px] grid-cols-[minmax(0,1.5fr)_82px_68px_72px] items-center border-b border-black/[0.045] last:border-b-0"
          >
            <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-5">
              <span className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                {row.topic}
              </span>
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.mentions}
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.people}
            </div>

            <div className="flex h-full items-center justify-end px-3">
              <ChangeTag
                change={row.change}
                direction={row.direction}
              />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}