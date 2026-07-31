"use client";

import React, { useMemo, useState } from "react";
import {
  Plus,
  Check,
  CircleDot,
  MessageCircle,
  MessagesSquare,
  Search,
  Users,
} from "lucide-react";

type IntegrationCategory = "Social" | "Messaging" | "Email";

type IntegrationStatus = "connected" | "available" | "coming_soon";

type Capability = "Messages" | "Comments" | "Contacts";

type Integration = {
  id: string;
  name: string;
  description: string;
  category: IntegrationCategory;
  status: IntegrationStatus;
  logoUrl: string;
  capabilities: Capability[];
};

const BRANDFETCH_CLIENT_ID = "1idHhyM4UatCQKFblcg";

function getBrandfetchLogo(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/128/h/128/type/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

const CATEGORY_OPTIONS = ["All", "Social", "Messaging", "Email"] as const;

const INTEGRATIONS: Integration[] = [
  {
    id: "reddit",
    name: "Reddit",
    description:
      "Sync Reddit chats, posts, comments, profile context, and follow-ups into Bantico.",
    category: "Social",
    status: "available",
    logoUrl: getBrandfetchLogo("reddit.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "instagram",
    name: "Instagram",
    description:
      "Bring Instagram DMs, comments, profile context, and follow-ups into Bantico.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("instagram.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "facebook-messenger",
    name: "Facebook Messenger",
    description:
      "Bring Messenger conversations and Facebook page comments into one relationship timeline.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("messenger.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    description:
      "Connect WhatsApp Business conversations to the right relationship record.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("whatsapp.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    description:
      "Sync LinkedIn conversations, profile context, and professional relationship activity.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("linkedin.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "x",
    name: "X",
    description:
      "Bring X direct messages, replies, mentions, and profile context into Bantico.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("x.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "tiktok",
    name: "TikTok",
    description:
      "Connect TikTok messages, comments, and creator or lead profile context.",
    category: "Social",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("tiktok.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
  {
    id: "gmail",
    name: "Gmail",
    description:
      "Add email threads to the same relationship timeline as social conversations.",
    category: "Email",
    status: "available",
    logoUrl: getBrandfetchLogo("gmail.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "outlook",
    name: "Microsoft Outlook",
    description:
      "Sync Outlook email conversations and keep follow-ups visible across relationship records.",
    category: "Email",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("outlook.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "slack",
    name: "Slack",
    description:
      "Connect Slack conversations and preserve relationship context across channels and teams.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("slack.com"),
    capabilities: ["Messages", "Contacts"],
  },
  {
    id: "discord",
    name: "Discord",
    description:
      "Bring Discord direct messages and community conversations into Bantico.",
    category: "Messaging",
    status: "coming_soon",
    logoUrl: getBrandfetchLogo("discord.com"),
    capabilities: ["Messages", "Comments", "Contacts"],
  },
];

function BrandLogo({ integration }: { integration: Integration }) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-[7px]">
      {!failed && (
        <img
          src={integration.logoUrl}
          alt={`${integration.name} logo`}
          className="block h-full w-full rounded-[5px] object-contain"
          loading="lazy"
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}

function CapabilityIcon({ capability }: { capability: Capability }) {
  const Icon =
    capability === "Messages"
      ? MessagesSquare
      : capability === "Comments"
        ? MessageCircle
        : Users;

  return (
    <span
      title={capability}
      className="flex h-7 w-7 items-center justify-center rounded-[8px] border border-[#E7E7E7] bg-white text-[#626262]"
    >
      <Icon className="h-[14px] w-[14px]" strokeWidth={1.75} />
    </span>
  );
}

function StatusBadge({ status }: { status: IntegrationStatus }) {
  if (status === "connected") {
    return (
      <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#CBE9D3] bg-[#F2FBF5] px-2.5 text-[12px] font-medium text-[#2E7543]">
        <Check className="h-[13px] w-[13px]" strokeWidth={2} />
        Connected
      </span>
    );
  }

  if (status === "coming_soon") {
    return (
      <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#E3E3E3] bg-[#FAFAFA] px-2.5 text-[12px] font-medium text-[#777777]">
        <CircleDot className="h-[12px] w-[12px]" strokeWidth={1.8} />
        Coming soon
      </span>
    );
  }

  return (
    <span className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[8px] border border-[#DADADA] bg-white px-2.5 text-[12px] font-medium text-[#555555]">
      <CircleDot className="h-[12px] w-[12px]" strokeWidth={1.8} />
      Available
    </span>
  );
}

function IntegrationCard({
  integration,
  connected,
  onConnect,
}: {
  integration: Integration;
  connected: boolean;
  onConnect: (integration: Integration) => void;
}) {
  const comingSoon = integration.status === "coming_soon";

  const effectiveStatus: IntegrationStatus = connected
    ? "connected"
    : integration.status;

  return (
    <article
      aria-disabled={comingSoon}
      className={[
        "group flex min-h-[230px] flex-col rounded-[14px] border border-[#E7E7E7] bg-white p-4 transition-[border-color,box-shadow,transform,opacity] duration-150",
        comingSoon
          ? "cursor-not-allowed opacity-60"
          : "hover:-translate-y-[1px] hover:border-[#D8D8D8] hover:shadow-[0_8px_24px_rgba(0,0,0,0.045)]",
      ].join(" ")}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandLogo integration={integration} />

          <div className="min-w-0">
            <h2 className="truncate text-[15px] font-semibold tracking-[-0.01em] text-[#202020]">
              {integration.name}
            </h2>

            <p className="mt-0.5 text-[12px] text-[#8A8A8A]">
              {integration.category}
            </p>
          </div>
        </div>

        <StatusBadge status={effectiveStatus} />
      </div>

      <p className="mt-4 min-h-[60px] text-[13px] leading-[1.55] text-[#666666]">
        {integration.description}
      </p>

      <div className="mt-auto flex items-end justify-between gap-3 pt-5">
        <div className="flex items-center gap-1.5">
          {integration.capabilities.map((capability) => (
            <CapabilityIcon key={capability} capability={capability} />
          ))}
        </div>

        {connected ? (
          <button
            type="button"
            className="inline-flex h-[34px] items-center justify-center rounded-[8px] border border-[#E4E5E7] bg-white px-[11px] text-[12.5px] font-[500] text-[#33353A] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA]"
          >
            Manage
          </button>
        ) : comingSoon ? (
          <button
            type="button"
            disabled
            className="inline-flex h-[34px] cursor-not-allowed items-center justify-center rounded-[8px] border border-[#E4E5E7] bg-[#F7F7F7] px-[11px] text-[12.5px] font-[500] text-[#A0A3A8]"
          >
            Coming soon
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onConnect(integration)}
            className="inline-flex h-[34px] items-center justify-center gap-[6px] rounded-[8px] border border-[#E4E5E7] bg-white px-[11px] text-[12.5px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA]"
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Connect
          </button>
        )}
      </div>
    </article>
  );
}

export default function IntegrationsPage() {
  const [query, setQuery] = useState("");

  const [category, setCategory] =
    useState<(typeof CATEGORY_OPTIONS)[number]>("All");

  const [connectedIds, setConnectedIds] = useState<string[]>([]);

  const filteredIntegrations = useMemo(() => {
    const normalizedQuery = query.trim().toLowerCase();

    return INTEGRATIONS.filter((integration) => {
      const matchesCategory =
        category === "All" || integration.category === category;

      const matchesQuery =
        !normalizedQuery ||
        integration.name.toLowerCase().includes(normalizedQuery) ||
        integration.description.toLowerCase().includes(normalizedQuery) ||
        integration.category.toLowerCase().includes(normalizedQuery);

      return matchesCategory && matchesQuery;
    });
  }, [category, query]);

  function handleConnect(integration: Integration) {
    setConnectedIds((current) =>
      current.includes(integration.id)
        ? current
        : [...current, integration.id],
    );
  }


  return (
    <main className="min-h-screen bg-[#fff] px-5 pb-16 pt-7 sm:px-7 lg:px-10">
      <div className="mx-auto w-full max-w-[1280px]">
        <div className="flex flex-col gap-5 border-b border-[#E7E7E7] pb-6 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-[24px] font-semibold tracking-[-0.025em] text-[#1F1F1F]">
              Integrations
            </h1>

            <p className="mt-1.5 max-w-[680px] text-[14px] leading-6 text-[#6F6F6F]">
              Connect Reddit and Gmail now. Instagram, Facebook Messenger,
              WhatsApp, LinkedIn, X, TikTok, Outlook, Slack, and Discord are
              coming soon.
            </p>
          </div>

          <label className="flex h-9 w-full max-w-[310px] items-center gap-2 rounded-[9px] border border-[#DEDEDE] bg-white px-3 shadow-[0_1px_1px_rgba(0,0,0,0.02)] focus-within:border-[#BDBDBD]">
            <Search
              className="h-[15px] w-[15px] shrink-0 text-[#8B8B8B]"
              strokeWidth={1.8}
            />

            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search integrations"
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[#2B2B2B] outline-none placeholder:text-[#9B9B9B]"
            />
          </label>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          {CATEGORY_OPTIONS.map((option) => {
            const selected = option === category;

            return (
              <button
                key={option}
                type="button"
                onClick={() => setCategory(option)}
                className={[
                  "inline-flex h-[34px] items-center justify-center rounded-[8px] border px-[11px] text-[12.5px] font-[500] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition",
                  selected
                    ? "border-[#D8DADD] bg-[#F7F7F7] text-[#303236]"
                    : "border-[#E4E5E7] bg-white text-[#606368] hover:bg-[#FAFAFA]",
                ].join(" ")}
              >
                {option}
              </button>
            );
          })}
        </div>

        {filteredIntegrations.length > 0 ? (
          <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {filteredIntegrations.map((integration) => (
              <IntegrationCard
                key={integration.id}
                integration={integration}
                connected={connectedIds.includes(integration.id)}
                onConnect={handleConnect}
              />
            ))}
          </section>
        ) : (
          <div className="mt-5 rounded-[14px] border border-dashed border-[#D9D9D9] bg-white px-6 py-14 text-center">
            <p className="text-[14px] font-medium text-[#404040]">
              No integrations found
            </p>

            <p className="mt-1 text-[13px] text-[#858585]">
              Try another search term or category.
            </p>
          </div>
        )}
      </div>
    </main>
  );
}