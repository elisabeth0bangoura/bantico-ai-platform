"use client";

import { MessageCircle, type LucideIcon } from "lucide-react";

type SentimentType =
  | "Positive"
  | "Mostly positive"
  | "Neutral"
  | "Mixed"
  | "Negative";

type SentimentRow = {
  label: SentimentType;
  conversations: number;
  yours: number;
  competitors: number;
};

const SENTIMENT_COLORS: Record<
  SentimentType,
  {
    bg: string;
    text: string;
  }
> = {
  Positive: {
    bg: "#D4F7E1",
    text: "#087D47",
  },
  "Mostly positive": {
    bg: "#D5F4F6",
    text: "#0C7E88",
  },
  Neutral: {
    bg: "#F1F3F5",
    text: "#343A40",
  },
  Mixed: {
    bg: "#F1DCFF",
    text: "#842BB2",
  },
  Negative: {
    bg: "#FFE2E3",
    text: "#A91C24",
  },
};

const rows: SentimentRow[] = [
  {
    label: "Positive",
    conversations: 46,
    yours: 18,
    competitors: 28,
  },
  {
    label: "Mostly positive",
    conversations: 39,
    yours: 17,
    competitors: 22,
  },
  {
    label: "Neutral",
    conversations: 31,
    yours: 12,
    competitors: 19,
  },
  {
    label: "Mixed",
    conversations: 22,
    yours: 8,
    competitors: 14,
  },
  {
    label: "Negative",
    conversations: 17,
    yours: 4,
    competitors: 13,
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

function SentimentTag({
  sentiment,
}: {
  sentiment: SentimentType;
}) {
  const color = SENTIMENT_COLORS[sentiment];

  return (
    <span
      className="inline-flex max-w-full items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      <span className="truncate">{sentiment}</span>
    </span>
  );
}

export default function DomainTypeBreakdownCard() {
  return (
    <div className="h-full rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <SectionHeader
        title="Conversation sentiment"
        description="How people talk about your brand and competitors."
        action="View sentiment"
        Icon={MessageCircle}
      />

      <div className="-mx-5">
        <div className="grid grid-cols-[minmax(0,1.2fr)_92px_68px_92px] border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
          <div className="border-r border-black/[0.045] px-5 py-2">
            Sentiment
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            Conversations
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            You
          </div>

          <div className="py-2 pl-2 pr-5 text-right">
            Competitors
          </div>
        </div>

        {rows.map((row) => (
          <div
            key={row.label}
            className="grid h-[34px] grid-cols-[minmax(0,1.2fr)_92px_68px_92px] items-center border-b border-black/[0.045] last:border-b-0"
          >
            <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-5">
              <SentimentTag sentiment={row.label} />
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.conversations}
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.yours}
            </div>

            <div className="flex h-full items-center justify-end pl-2 pr-5 text-[12px] font-semibold text-[#181925]">
              {row.competitors}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}