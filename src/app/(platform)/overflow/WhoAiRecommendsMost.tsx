"use client";

import {
  ExternalLink,
  Target,
  type LucideIcon,
} from "lucide-react";

type IntentLevel = "High" | "Medium";

type OpportunityRow = {
  id: string;
  title: string;
  username: string;
  subreddit: string;
  intent: IntentLevel;
  client: string;
  time: string;
  url: string;
};

const INTENT_COLORS: Record<
  IntentLevel,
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
    bg: "#FFF1BF",
    text: "#8A6400",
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

function IntentTag({
  intent,
}: {
  intent: IntentLevel;
}) {
  const color = INTENT_COLORS[intent];

  return (
    <span
      className="inline-flex items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold"
      style={{
        backgroundColor: color.bg,
        color: color.text,
      }}
    >
      {intent}
    </span>
  );
}

export default function WhoAiRecommendsMost() {
  const rows: OpportunityRow[] = [
    {
      id: "1",
      title: "Looking for a Reddit CRM for client outreach",
      username: "u/growthoperator",
      subreddit: "r/SaaS",
      intent: "High",
      client: "Bantico",
      time: "8m",
      url: "https://www.reddit.com",
    },
    {
      id: "2",
      title: "What is the best way to find customers on Reddit?",
      username: "u/founderbuilds",
      subreddit: "r/startups",
      intent: "High",
      client: "Bantico",
      time: "24m",
      url: "https://www.reddit.com",
    },
    {
      id: "3",
      title: "Alternatives to LinkedIn for B2B lead generation",
      username: "u/agencyowner",
      subreddit: "r/marketing",
      intent: "High",
      client: "Acme AI",
      time: "42m",
      url: "https://www.reddit.com",
    },
    {
      id: "4",
      title: "How do agencies keep track of Reddit conversations?",
      username: "u/clientgrowth",
      subreddit: "r/agency",
      intent: "High",
      client: "Northstar",
      time: "1h",
      url: "https://www.reddit.com",
    },
    {
      id: "5",
      title: "Need a better system for follow-ups from Reddit",
      username: "u/saasjourney",
      subreddit: "r/Entrepreneur",
      intent: "High",
      client: "Bantico",
      time: "2h",
      url: "https://www.reddit.com",
    },
    {
      id: "6",
      title: "Anyone using Reddit as a serious acquisition channel?",
      username: "u/bootstrappedteam",
      subreddit: "r/smallbusiness",
      intent: "Medium",
      client: "CartPilot",
      time: "3h",
      url: "https://www.reddit.com",
    },
    {
      id: "7",
      title: "How do you avoid messaging the same lead twice?",
      username: "u/demandengine",
      subreddit: "r/sales",
      intent: "High",
      client: "Acme AI",
      time: "4h",
      url: "https://www.reddit.com",
    },
    {
      id: "8",
      title: "Tools for tracking organic customer conversations",
      username: "u/indiefounder",
      subreddit: "r/indiebiz",
      intent: "Medium",
      client: "Bantico",
      time: "5h",
      url: "https://www.reddit.com",
    },
  ];

  return (
    <div className="rounded-[15px] border border-black/[0.06] bg-white p-5">
      <SectionHeader
        title="New high-intent conversations"
        description="Reddit conversations that may contain potential customers."
        action="View all opportunities"
        Icon={Target}
      />

      <div className="-mx-5">
        <div className="grid grid-cols-[minmax(0,1.65fr)_108px_74px_54px] border-y border-black/[0.045] bg-[#FAFAFA] text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34">
          <div className="border-r border-black/[0.045] px-5 py-2">
            Conversation
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2">
            Client
          </div>

          <div className="border-r border-black/[0.045] px-3 py-2 text-right">
            Intent
          </div>

          <div className="px-3 py-2 text-right">
            Age
          </div>
        </div>

        {rows.map((row) => (
          <div
            key={row.id}
            className="group grid min-h-[46px] grid-cols-[minmax(0,1.65fr)_108px_74px_54px] items-center border-b border-black/[0.045] transition last:border-b-0 hover:bg-black/[0.015]"
          >
            <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-5 py-1.5">
              <div className="min-w-0">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="min-w-0 truncate text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
                    {row.title}
                  </span>

                  <a
                    href={row.url}
                    target="_blank"
                    rel="noreferrer"
                    aria-label="Open conversation on Reddit"
                    className="shrink-0 text-black/25 opacity-0 transition hover:text-[#181925] group-hover:opacity-100"
                  >
                    <ExternalLink
                      className="h-[12px] w-[12px]"
                      strokeWidth={1.9}
                    />
                  </a>
                </div>

                <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10px] font-medium text-black/38">
                  <span className="truncate">
                    {row.username}
                  </span>

                  <span aria-hidden="true">·</span>

                  <span className="truncate">
                    {row.subreddit}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex h-full min-w-0 items-center border-r border-black/[0.045] px-3">
              <span className="truncate text-[11px] font-semibold text-[#181925]">
                {row.client}
              </span>
            </div>

            <div className="flex h-full items-center justify-end border-r border-black/[0.045] px-3">
              <IntentTag intent={row.intent} />
            </div>

            <div className="flex h-full items-center justify-end px-3 text-[11px] font-semibold text-black/42">
              {row.time}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}