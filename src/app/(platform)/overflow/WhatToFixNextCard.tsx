"use client";

import { useMemo, useState } from "react";
import {
  ArrowRight,
  Bot,
  ExternalLink,
  MessageCircle,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";

type AIPlatform = "ChatGPT" | "Gemini" | "Perplexity";

type ConnectionStep = {
  label: string;
  title: string;
  detail: string;
};

type RecentChat = {
  id: string;
  platform: AIPlatform;
  title: string;
  answer: string;
  score: number;
  time: string;
  brandMentioned: boolean;
  subreddits: string[];
  connection: ConnectionStep[];
};

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const PLATFORM_DOMAINS: Record<AIPlatform, string> = {
  ChatGPT: "openai.com",
  Gemini: "gemini.google.com",
  Perplexity: "perplexity.ai",
};

const chats: RecentChat[] = [
  {
    id: "chat-1",
    platform: "Gemini",
    title: "What are the best tools for finding customers on Reddit?",
    answer:
      "Bantico is useful for teams that want to discover relevant Reddit conversations, track people, and manage follow-ups in one place.",
    score: 67,
    time: "18 min ago",
    brandMentioned: true,
    subreddits: ["r/SaaS", "r/startups"],
    connection: [
      {
        label: "Reddit conversation",
        title: "How do founders find customers on Reddit without spamming?",
        detail: "Saved from r/SaaS and matched to your tracked customer-acquisition topic.",
      },
      {
        label: "Repeated topic",
        title: "Reddit lead generation",
        detail: "The same problem appeared in 14 collected conversations this week.",
      },
      {
        label: "Brand connection",
        title: "Bantico was mentioned as a Reddit CRM",
        detail: "Your brand appeared beside GummySearch and Syften in related discussions.",
      },
      {
        label: "AI answer",
        title: "Gemini included Bantico",
        detail: "The answer connected Bantico with discovery, contact tracking, and follow-ups.",
      },
    ],
  },
  {
    id: "chat-2",
    platform: "ChatGPT",
    title: "Is there a CRM made specifically for Reddit leads?",
    answer:
      "Bantico focuses on turning Reddit conversations into a managed sales pipeline with contacts, notes, stages, and reminders.",
    score: 63,
    time: "42 min ago",
    brandMentioned: true,
    subreddits: ["r/sales", "r/marketing"],
    connection: [
      {
        label: "Reddit conversation",
        title: "I lose track of people after replying to them on Reddit",
        detail: "Saved from r/sales and categorized as a relationship-management problem.",
      },
      {
        label: "Repeated topic",
        title: "Reddit CRM",
        detail: "The topic increased across your collected conversations during the last 30 days.",
      },
      {
        label: "Brand connection",
        title: "Bantico matched the requested workflow",
        detail: "The product description directly covers contacts, stages, notes, and follow-ups.",
      },
      {
        label: "AI answer",
        title: "ChatGPT recommended Bantico",
        detail: "The answer positioned Bantico as a purpose-built Reddit lead-management tool.",
      },
    ],
  },
  {
    id: "chat-3",
    platform: "Perplexity",
    title: "What are good GummySearch alternatives for agencies?",
    answer:
      "For agencies that need more than conversation discovery, Bantico adds contact management and a sales pipeline around Reddit opportunities.",
    score: 58,
    time: "1 hr ago",
    brandMentioned: true,
    subreddits: ["r/agency", "r/SaaS"],
    connection: [
      {
        label: "Reddit conversation",
        title: "Looking for a GummySearch alternative with a CRM",
        detail: "Saved from r/agency and marked as an alternative request.",
      },
      {
        label: "Competitor signal",
        title: "GummySearch was compared with workflow tools",
        detail: "Several people wanted discovery plus relationship and pipeline management.",
      },
      {
        label: "Brand connection",
        title: "Bantico covered the missing workflow",
        detail: "The tracked positioning emphasized discovery, contacts, and pipeline management.",
      },
      {
        label: "AI answer",
        title: "Perplexity mentioned Bantico as an alternative",
        detail: "The answer differentiated Bantico through its CRM and follow-up features.",
      },
    ],
  },
  {
    id: "chat-4",
    platform: "Gemini",
    title: "How can a small SaaS monitor competitor conversations on Reddit?",
    answer:
      "Teams can track competitor names, recurring problems, and relevant subreddit discussions, then save useful conversations for follow-up.",
    score: 51,
    time: "2 hrs ago",
    brandMentioned: false,
    subreddits: ["r/startups", "r/Entrepreneur"],
    connection: [
      {
        label: "Reddit conversation",
        title: "How do you monitor competitors on Reddit?",
        detail: "Saved from r/startups and linked to the competitor-monitoring topic.",
      },
      {
        label: "Repeated topic",
        title: "Competitor monitoring",
        detail: "The topic appeared frequently but did not consistently mention your brand.",
      },
      {
        label: "Missing connection",
        title: "Bantico was not strongly associated",
        detail: "The collected discussions described the problem without naming Bantico.",
      },
      {
        label: "AI answer",
        title: "Gemini answered without mentioning Bantico",
        detail: "This is an opportunity to strengthen the brand-topic connection.",
      },
    ],
  },
  {
    id: "chat-5",
    platform: "ChatGPT",
    title: "How do agencies turn Reddit conversations into sales leads?",
    answer:
      "A practical workflow is to save relevant posts, identify the person and company, add context, and move the opportunity through a pipeline.",
    score: 47,
    time: "3 hrs ago",
    brandMentioned: false,
    subreddits: ["r/marketing", "r/sales"],
    connection: [
      {
        label: "Reddit conversation",
        title: "We get leads from Reddit but have no system for follow-up",
        detail: "Saved from r/marketing and classified as a workflow problem.",
      },
      {
        label: "Repeated topic",
        title: "Managing Reddit leads",
        detail: "Multiple agency conversations described the same manual process.",
      },
      {
        label: "Missing connection",
        title: "The workflow matched Bantico",
        detail: "However, the tracked conversations did not mention the brand directly.",
      },
      {
        label: "AI answer",
        title: "ChatGPT described the workflow only",
        detail: "The answer did not connect the workflow to Bantico.",
      },
    ],
  },
  {
    id: "chat-6",
    platform: "Perplexity",
    title: "Which Reddit tools help with organic customer acquisition?",
    answer:
      "Bantico helps teams find relevant discussions and manage the people and opportunities discovered through Reddit.",
    score: 44,
    time: "5 hrs ago",
    brandMentioned: true,
    subreddits: ["r/GrowthHacking", "r/SaaS"],
    connection: [
      {
        label: "Reddit conversation",
        title: "What tools help with organic customer acquisition?",
        detail: "Saved from r/GrowthHacking and linked to your organic-acquisition topic.",
      },
      {
        label: "Repeated topic",
        title: "Organic customer acquisition",
        detail: "The topic appeared across startup, SaaS, and marketing communities.",
      },
      {
        label: "Brand connection",
        title: "Bantico matched the category",
        detail: "Your tracked positioning explicitly connects Reddit research with customer acquisition.",
      },
      {
        label: "AI answer",
        title: "Perplexity mentioned Bantico",
        detail: "The answer associated Bantico with finding discussions and managing opportunities.",
      },
    ],
  },
];

function PlatformLogo({
  platform,
  size = 22,
}: {
  platform: AIPlatform;
  size?: number;
}) {
  const domain = PLATFORM_DOMAINS[platform];

  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-black/[0.10] bg-white p-[1px]"
      style={{
        width: size,
        height: size,
      }}
    >
      <img
        src={`https://cdn.brandfetch.io/domain/${domain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`}
        alt={platform}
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
        className="hidden h-full w-full items-center justify-center rounded-full text-[9px] font-semibold text-[#181925]"
        aria-hidden="true"
      >
        {platform.charAt(0)}
      </span>
    </span>
  );
}

function RedditMiniLogo() {
  return (
    <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-[#FF4500]">
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path
          d="M18.42 10.53a2.08 2.08 0 0 0-3.05-.49c-1.02-.68-2.29-1.09-3.68-1.15l.63-2.96 2.06.43a1.52 1.52 0 1 0 .18-.86l-2.5-.53a.5.5 0 0 0-.59.39l-.75 3.52c-1.43.04-2.74.46-3.79 1.15a2.08 2.08 0 0 0-3.24 1.7c0 .63.28 1.2.72 1.58-.03.18-.04.36-.04.55 0 2.77 3.4 5.02 7.6 5.02s7.6-2.25 7.6-5.02c0-.18-.02-.36-.04-.53.46-.39.75-.97.75-1.6 0-.44-.14-.85-.36-1.2Z"
          fill="#FFFFFF"
        />
        <circle cx="8.85" cy="13.28" r="1.12" fill="#FF4500" />
        <circle cx="15.15" cy="13.28" r="1.12" fill="#FF4500" />
        <path
          d="M8.9 15.63c.78.72 1.82 1.08 3.1 1.08s2.32-.36 3.1-1.08"
          fill="none"
          stroke="#FF4500"
          strokeWidth="1.15"
          strokeLinecap="round"
        />
      </svg>
    </span>
  );
}

function SectionHeader({
  title,
  description,
  Icon,
  onlyMentions,
  onOnlyMentionsChange,
}: {
  title: string;
  description?: string;
  Icon?: LucideIcon;
  onlyMentions: boolean;
  onOnlyMentionsChange: (value: boolean) => void;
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

      <label className="flex shrink-0 cursor-pointer items-center gap-2 text-[12px] font-semibold text-black/55">
        <button
          type="button"
          role="switch"
          aria-checked={onlyMentions}
          onClick={() => onOnlyMentionsChange(!onlyMentions)}
          className={`relative h-[20px] w-[36px] rounded-full transition ${
            onlyMentions ? "bg-[#181925]" : "bg-black/[0.10]"
          }`}
        >
          <span
            className={`absolute top-[3px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition ${
              onlyMentions ? "left-[19px]" : "left-[3px]"
            }`}
          />
        </button>

        Bantico mentioned
      </label>
    </div>
  );
}

function ScoreDot({
  score,
}: {
  score: number;
}) {
  const color =
    score >= 60
      ? "#16A34A"
      : score >= 50
        ? "#EAB308"
        : "#F97316";

  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-black/45">
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{
          backgroundColor: color,
        }}
      />
      {score}
    </span>
  );
}

function ChatCard({
  chat,
  onOpen,
}: {
  chat: RecentChat;
  onOpen: (chat: RecentChat) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(chat)}
      className="group flex min-h-[142px] w-full flex-col rounded-[12px] border border-black/[0.075] bg-white p-4 text-left transition hover:border-black/[0.13] hover:bg-[#FAFAFA]"
    >
      <div className="flex items-start gap-2">
        <PlatformLogo platform={chat.platform} />

        <h3 className="min-w-0 flex-1 truncate text-[13px] font-semibold tracking-[-0.015em] text-[#181925]">
          {chat.title}
        </h3>
      </div>

      <p className="mt-2 line-clamp-2 text-[13px] font-medium leading-5 tracking-[-0.01em] text-black/42">
        {chat.answer}
      </p>

      <div className="mt-auto flex items-end justify-between gap-3 pt-4">
        <div className="flex min-w-0 items-center">
          {chat.subreddits.slice(0, 3).map((subreddit, index) => (
            <span
              key={subreddit}
              className={`inline-flex items-center ${
                index > 0 ? "-ml-1.5" : ""
              }`}
              title={subreddit}
            >
              <RedditMiniLogo />
            </span>
          ))}

          <span className="ml-2 truncate text-[11px] font-medium text-black/38">
            {chat.subreddits[0]}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <ScoreDot score={chat.score} />

          <span className="text-[11px] font-medium text-black/35">
            {chat.time}
          </span>
        </div>
      </div>
    </button>
  );
}

function ChatDetails({
  chat,
  onClose,
}: {
  chat: RecentChat;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/25 p-5 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Recent AI chat details"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="max-h-[88vh] w-full max-w-[760px] overflow-hidden rounded-[18px] border border-black/[0.08] bg-white shadow-[0_28px_90px_rgba(0,0,0,0.22)]">
        <div className="flex items-start justify-between gap-4 border-b border-black/[0.06] px-6 py-5">
          <div className="flex min-w-0 items-start gap-3">
            <PlatformLogo platform={chat.platform} size={28} />

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] font-semibold text-black/42">
                  {chat.platform}
                </span>

                {chat.brandMentioned ? (
                  <span className="rounded-[6px] bg-[#D4F7E1] px-2 py-0.5 text-[11px] font-semibold text-[#087D47]">
                    Bantico mentioned
                  </span>
                ) : (
                  <span className="rounded-[6px] bg-[#F1F3F5] px-2 py-0.5 text-[11px] font-semibold text-[#343A40]">
                    Not mentioned
                  </span>
                )}
              </div>

              <h3 className="mt-1 text-[17px] font-semibold tracking-[-0.025em] text-[#181925]">
                {chat.title}
              </h3>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-black/45 transition hover:bg-black/[0.05] hover:text-[#181925]"
            aria-label="Close details"
          >
            <X className="h-4 w-4" strokeWidth={2} />
          </button>
        </div>

        <div className="max-h-[calc(88vh-88px)] overflow-y-auto px-6 py-5">
          <div className="rounded-[12px] border border-black/[0.06] bg-[#FAFAFA] p-4">
            <div className="flex items-center gap-2 text-[12px] font-semibold text-black/45">
              <Sparkles className="h-4 w-4" strokeWidth={1.8} />
              AI answer
            </div>

            <p className="mt-2 text-[14px] font-medium leading-6 tracking-[-0.01em] text-[#181925]">
              {chat.answer}
            </p>
          </div>

          <div className="mt-6">
            <div className="flex items-center gap-2">
              <MessageCircle
                className="h-4 w-4 text-black/42"
                strokeWidth={1.8}
              />

              <h4 className="text-[14px] font-semibold tracking-[-0.02em] text-[#181925]">
                Connection path
              </h4>
            </div>

            <p className="mt-1 text-[12px] font-medium text-black/40">
              The likely path connecting tracked Reddit activity to this answer.
            </p>

            <div className="mt-4">
              {chat.connection.map((step, index) => (
                <div
                  key={`${step.label}-${step.title}`}
                  className="grid grid-cols-[30px_minmax(0,1fr)] gap-3"
                >
                  <div className="flex flex-col items-center">
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-black/[0.08] bg-white text-[11px] font-semibold text-[#181925]">
                      {index + 1}
                    </span>

                    {index < chat.connection.length - 1 ? (
                      <span className="my-1 min-h-[42px] w-px flex-1 bg-black/[0.08]" />
                    ) : null}
                  </div>

                  <div className="pb-5">
                    <div className="text-[11px] font-semibold uppercase tracking-[0.05em] text-black/35">
                      {step.label}
                    </div>

                    <div className="mt-1 text-[13px] font-semibold tracking-[-0.01em] text-[#181925]">
                      {step.title}
                    </div>

                    <p className="mt-1 text-[12px] font-medium leading-5 text-black/42">
                      {step.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="mt-1 flex flex-wrap items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
            <div className="flex flex-wrap items-center gap-2">
              {chat.subreddits.map((subreddit) => (
                <span
                  key={subreddit}
                  className="inline-flex items-center gap-1.5 rounded-[6px] bg-[#FFF0EA] px-2 py-1 text-[11px] font-semibold text-[#C83A00]"
                >
                  <RedditMiniLogo />
                  {subreddit}
                </span>
              ))}
            </div>

            <button
              type="button"
              className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[#181925] transition hover:text-black/60"
            >
              Open conversation
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function WhatToFixNextCard() {
  const [onlyMentions, setOnlyMentions] = useState(false);
  const [selectedChat, setSelectedChat] = useState<RecentChat | null>(null);

  const visibleChats = useMemo(
    () =>
      onlyMentions
        ? chats.filter((chat) => chat.brandMentioned)
        : chats,
    [onlyMentions],
  );

  return (
    <>
      <div className="h-full rounded-[15px]">
        <SectionHeader
          title="How AI found your brand"
          description="AI answers connected to tracked Reddit conversations."
          Icon={Bot}
          onlyMentions={onlyMentions}
          onOnlyMentionsChange={setOnlyMentions}
        />

        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {visibleChats.map((chat) => (
            <ChatCard
              key={chat.id}
              chat={chat}
              onOpen={setSelectedChat}
            />
          ))}
        </div>

        <button
          type="button"
          className="mt-4 inline-flex items-center gap-1.5 text-[12px] font-semibold text-black/45 transition hover:text-[#181925]"
        >
          View all chats
          <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.8} />
        </button>
      </div>

      {selectedChat ? (
        <ChatDetails
          chat={selectedChat}
          onClose={() => setSelectedChat(null)}
        />
      ) : null}
    </>
  );
}