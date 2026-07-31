"use client";

import { Target, type LucideIcon } from "lucide-react";

type IntentStrength = "High" | "Medium" | "Low";

type IntentRow = {
  intent: string;
  conversations: number;
  people: number;
  strength: IntentStrength;
};

const STRENGTH_COLORS: Record<
  IntentStrength,
  {
    bg: string;
    text: string;
  }
> = {
  High: {
    bg: "#D4F7E1",
    text: "#087D47",
  },
  Medium: {
    bg: "#FFF4B8",
    text: "#8B6500",
  },
  Low: {
    bg: "#F1F3F5",
    text: "#343A40",
  },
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

function StrengthTag({
  strength,
}: {
  strength: IntentStrength;
}) {
  const color = STRENGTH_COLORS[strength];

  return (
    <span
      className="inline-flex max-w-full items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      <span className="truncate">{strength}</span>
    </span>
  );
}

export default function TopSourcesCard() {
  const rows: IntentRow[] = [
    {
      intent: "Looking for recommendations",
      conversations: 38,
      people: 31,
      strength: "High",
    },
    {
      intent: "Searching for alternatives",
      conversations: 34,
      people: 27,
      strength: "High",
    },
    {
      intent: "Comparing products",
      conversations: 29,
      people: 24,
      strength: "High",
    },
    {
      intent: "Trying to solve a problem",
      conversations: 26,
      people: 22,
      strength: "Medium",
    },
    {
      intent: "Complaining about a tool",
      conversations: 21,
      people: 18,
      strength: "Medium",
    },
    {
      intent: "Asking about pricing",
      conversations: 17,
      people: 15,
      strength: "High",
    },
    {
      intent: "Ready to buy",
      conversations: 14,
      people: 12,
      strength: "High",
    },
    {
      intent: "General discussion",
      conversations: 11,
      people: 10,
      strength: "Low",
    },
  ];

  return (
    <div className="rounded-[15px] border border-black/[0.06] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
      <SectionHeader
        title="Conversation intent"
        description="What people want in tracked Reddit conversations."
        action="View conversations"
        Icon={Target}
      />

      <div className="-mx-5">
        <div className="grid grid-cols-[minmax(0,1.35fr)_92px_70px_minmax(82px,0.65fr)] border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
          <div className="border-r border-black/[0.045] px-5 py-2">
            Intent
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            Conversations
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            People
          </div>

          <div className="px-3 py-2 text-right">
            Signal
          </div>
        </div>

        {rows.map((row) => (
          <div
            key={row.intent}
            className="grid h-[34px] grid-cols-[minmax(0,1.35fr)_92px_70px_minmax(82px,0.65fr)] items-center border-b border-black/[0.045] last:border-b-0"
          >
            <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-5">
              <span className="truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                {row.intent}
              </span>
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.conversations}
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3 text-[12px] font-semibold text-[#181925]">
              {row.people}
            </div>

            <div className="flex h-full min-w-0 items-center justify-end px-3">
              <StrengthTag strength={row.strength} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}