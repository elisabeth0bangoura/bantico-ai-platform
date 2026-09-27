"use client";

import React, { useEffect, useMemo, useState } from "react";
import { collection, doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

import {
  ArrowUpRight,
  BarChart3,
  Bot,
  ChevronDown,
  CircleHelp,
  Globe2,
  Grid2X2,
  MessageCircle,
  Tags,
  TrendingUp,
} from "lucide-react";

type LiveLead = {
  id: string;
  platform: string;
  campaignId: string;
  sourceUrl: string;
  subreddit: string;
  matchScore: number;
  foundAtMs: number;
  outreachSentAtMs: number;
  lastReplyAtMs: number;
  outreachStatus: string;
  replyStatus: string;
  displayName: string;
  username: string;
  companyName: string;
  jobTitle: string;
  sourceTitle: string;
  lastReplyText: string;
};

type LiveCampaign = {
  id: string;
  name: string;
  platform: string;
  leadsFound: number;
  dmsSent: number;
  replies: number;
  interested: number;
  updatedAtMs: number;
};


type VisibilityItem = {
  name: string;
  value: number;
  color: string;
  active: boolean;
};

type RankingRow = {
  rank: number;
  name: string;
  channel: string;
  sent: number;
  replies: number;
  replyRate: string;
};

type DomainRow = {
  domain: string;
  used: string;
  citations: string;
  type: string;
  tone: string;
};

type DomainTypeRow = {
  label: string;
  value: number;
  color: string;
};

type OpportunityItem = {
  id: string;
  platform: string;
  sourceDomain: string;
  sourceUrl: string;
  title: string;
  excerpt: string;
  intent: "High intent" | "Good fit" | "New";
  matchScore: number;
  profileAvatars: string[];
  age: string;
  foundAtMs: number;
};



function cleanString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function stringArray(value: unknown) {
  return Array.isArray(value)
    ? value.map((item) => cleanString(item)).filter(Boolean)
    : [];
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "object") {
    const record = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
      _seconds?: number;
    };
    if (typeof record.toMillis === "function") return record.toMillis();
    if (typeof record.toDate === "function") return record.toDate().getTime();
    const seconds = record.seconds ?? record._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }
  return 0;
}

function normalizedPlatform(value: unknown) {
  const platform = cleanString(value).toLowerCase();
  if (platform === "twitter") return "x";
  if (platform === "x.com") return "x";
  return platform;
}

function hostFromUrl(value: string) {
  const raw = cleanString(value);
  if (!raw) return "";
  try {
    return new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
      .hostname
      .replace(/^www\./i, "");
  } catch {
    return raw.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0] || raw;
  }
}

function isSentStatus(value: string) {
  return [
    "sent",
    "message_sent",
    "dm_sent",
    "requested",
    "request_sent",
    "invite_sent",
    "connection_request_sent",
    "connected",
    "accepted",
    "connection_accepted",
    "messaged",
    "replied",
    "interested",
    "positive",
    "qualified",
    "meeting",
    "booked",
    "completed",
    "delivered",
  ].includes(value);
}

function isInterestedStatus(value: string) {
  return [
    "interested",
    "positive",
    "qualified",
    "hot",
    "meeting",
    "booked",
  ].includes(value);
}

function isReplyStatus(value: string) {
  return [
    "replied",
    "interested",
    "positive",
    "qualified",
    "hot",
    "meeting",
    "booked",
  ].includes(value);
}

function toLiveLead(
  id: string,
  data: Record<string, unknown>,
  fallbackCampaignId = "",
  fallbackPlatform = "",
): LiveLead {
  const outreachStatus = cleanString(
    data.outreachStatus || data.status || data.sendStatus,
  ).toLowerCase();

  const replyStatus = cleanString(
    data.lastReplyStatus ||
      data.replyStatus ||
      data.responseStatus ||
      data.intent ||
      data.intentLevel ||
      data.qualificationStatus ||
      data.status,
  ).toLowerCase();

  return {
    id,
    platform:
      normalizedPlatform(
        data.platform ||
          data.sourcePlatform ||
          data.channel ||
          data.source ||
          data.provider,
      ) || normalizedPlatform(fallbackPlatform),
    campaignId: cleanString(data.campaignId) || fallbackCampaignId,
    sourceUrl: cleanString(
      data.sourceUrl ||
        data.postUrl ||
        data.profileUrl ||
        data.linkedinProfileUrl ||
        data.authorProfileUrl,
    ),
    subreddit: cleanString(data.subreddit),
    matchScore: numberValue(data.matchScore || data.relevanceScore || data.score),
    foundAtMs: toMillis(data.foundAt || data.discoveredAt || data.createdAt || data.updatedAt),
    outreachSentAtMs: toMillis(
      data.outreachSentAt ||
        data.sentAt ||
        data.messageSentAt ||
        data.dmSentAt ||
        data.linkedinInviteSentAt ||
        data.connectionRequestSentAt ||
        data.inviteSentAt ||
        data.firstMessageSentAt,
    ),
    lastReplyAtMs: toMillis(
      data.lastReplyAt ||
        data.repliedAt ||
        data.replyAt ||
        data.responseAt ||
        data.lastResponseAt,
    ),
    outreachStatus,
    replyStatus,
    displayName: cleanString(data.displayName || data.name || data.fullName || data.linkedinName),
    username: cleanString(
      data.redditUsername ||
        data.xUsername ||
        data.twitterUsername ||
        data.username ||
        data.authorUsername ||
        data.linkedinPublicIdentifier ||
        data.publicIdentifier,
    ),
    companyName: cleanString(
      data.companyName ||
        data.company ||
        data.organisationName ||
        data.organizationName ||
        data.facilityName,
    ),
    jobTitle: cleanString(data.jobTitle || data.title || data.headline),
    sourceTitle: cleanString(data.sourceTitle || data.postTitle || data.headline),
    lastReplyText: cleanString(
      data.lastReplyText ||
        data.replyText ||
        data.latestReplyText ||
        data.lastMessageText ||
        data.responseText,
    ),
  };
}

function sourceTone(domain: string) {
  const normalized = domain.toLowerCase();
  if (normalized.includes("reddit")) return "cyan";
  if (normalized.includes("linkedin")) return "purple";
  if (normalized === "x.com" || normalized.includes("twitter")) return "red";
  if (normalized.includes("medium") || normalized.includes("producthunt")) return "lime";
  return "gray";
}

function sourceType(domain: string) {
  const normalized = domain.toLowerCase();
  if (normalized.includes("reddit")) return "UGC";
  if (normalized.includes("linkedin")) return "Network";
  if (normalized === "x.com" || normalized.includes("twitter")) return "Social";
  return "Other";
}

/*
 * Brandfetch CDN client id already used by Bantico elsewhere in the app.
 * Keep it here so this page can render real brand logos without changing
 * the dashboard layout.
 */
const BRANDFETCH_CLIENT_ID = "1bfwsmEH20zzEfSNTed";

function brandfetchLogoUrl(domain: string) {
  const normalized = hostFromUrl(domain);
  if (!normalized) return "";

  return `https://cdn.brandfetch.io/domain/${normalized}/fallback/lettermark/theme/dark/h/128/w/128/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

function BrandfetchLogo({
  domain,
  size,
  rounded = 4,
}: {
  domain: string;
  size: number;
  rounded?: number;
}) {
  const logoUrl = brandfetchLogoUrl(domain);

  if (!logoUrl) {
    return (
      <span
        aria-hidden="true"
        className="shrink-0"
        style={{ width: size, height: size }}
      />
    );
  }

  return (
    <img
      src={logoUrl}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="shrink-0 border border-[#dedfe2] bg-white object-contain"
      style={{
        width: size,
        height: size,
        borderRadius: rounded,
        display: "block",
      }}
    />
  );
}

function domainForChannel(channel: string) {
  const normalized = normalizedPlatform(channel);

  if (normalized === "linkedin") return "linkedin.com";
  if (normalized === "reddit") return "reddit.com";
  if (normalized === "x") return "x.com";

  return "";
}

function platformLabel(value: string) {
  const normalized = normalizedPlatform(value);
  if (normalized === "linkedin") return "LinkedIn";
  if (normalized === "reddit") return "Reddit";
  if (normalized === "x") return "X";
  return value || "Outreach";
}

function relativeActivityAge(timestamp: number) {
  if (!timestamp) return "";

  const delta = Math.max(0, Date.now() - timestamp);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (delta < minute) return "just now";
  if (delta < hour) {
    const minutes = Math.max(1, Math.floor(delta / minute));
    return `${minutes} min. ago`;
  }
  if (delta < day) {
    const hours = Math.max(1, Math.floor(delta / hour));
    return `${hours} hr. ago`;
  }

  const days = Math.max(1, Math.floor(delta / day));
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

function BanticoIcon({ size = 18 }: { size?: number }) {
  return (
    <div
      className="flex shrink-0 items-center justify-center rounded-full bg-black"
      style={{ width: size, height: size }}
    >
      <div className="h-0 w-0 border-x-[4px] border-b-[7px] border-x-transparent border-b-white" />
    </div>
  );
}

function Filter({
  icon,
  children,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <button
      className="
        flex h-[30px] shrink-0 items-center gap-[6px]
        rounded-[7px] border border-[#dedfe2]
        bg-white px-[10px]
        text-[11px] font-medium text-[#26272a]
        shadow-[0_1px_1px_rgba(0,0,0,.02)]
      "
    >
      {icon}

      {children}

      <ChevronDown className="h-[12px] w-[12px] text-[#92959b]" />
    </button>
  );
}

function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`
        min-w-0 overflow-hidden
        rounded-[11px]
        border border-[#e2e3e5]
        bg-white
        ${className}
      `}
    >
      {children}
    </div>
  );
}

function CardHeader({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex h-[42px] items-center justify-between border-b border-[#ececee] px-[13px]">
      <div className="flex min-w-0 items-center gap-[7px]">
        <span className="shrink-0 text-[12px] font-semibold leading-none text-[#27282a]">
          {title}
        </span>

        {subtitle && (
          <>
            <span className="text-[11px] text-[#aaaeb3]">·</span>

            <span className="truncate text-[11px] font-normal text-[#92959a]">
              {subtitle}
            </span>
          </>
        )}
      </div>

      {action}
    </div>
  );
}

function TypeBadge({
  type,
  tone,
}: {
  type: string;
  tone: string;
}) {
  const tones: Record<string, string> = {
    cyan:
      "border-[#9ee7ef] bg-[#cef7fa] text-[#1399a9]",
    purple:
      "border-[#d4adfb] bg-[#ead5ff] text-[#8122c6]",
    red:
      "border-[#ffb5bb] bg-[#ffdcdf] text-[#df2733]",
    lime:
      "border-[#c5ea91] bg-[#e8ffd0] text-[#659d16]",
    gray:
      "border-[#d5d8dc] bg-[#edf0f2] text-[#61666d]",
  };

  return (
    <span
      className={`
        inline-flex h-[22px] items-center rounded-[6px] border
        px-[8px] text-[10px] font-medium
        ${tones[tone] ?? tones.gray}
      `}
    >
      {type}
    </span>
  );
}

function VisibilityChart({
  visibility,
  companyDomain,
}: {
  visibility: VisibilityItem[];
  companyDomain: string;
}) {
  void companyDomain;
  const visibleItems = visibility.filter((item) => item.active);
  const hasPerformance = visibleItems.some((item) => item.value > 0);

  return (
    <Card className="h-[375px]">
      <CardHeader
        title="Channel Performance"
        subtitle="Reply rate by outreach channel"
        action={
          <button className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] border border-[#e1e2e5]">
            <ArrowUpRight className="h-[12px] w-[12px] text-[#8e9297]" />
          </button>
        }
      />

      <div className="relative h-[286px]">
        {/* Plot */}
        <div className="absolute bottom-[36px] left-[48px] right-[14px] top-[14px]">
          {[100, 66, 33, 0].map((number, index) => {
            const top = ["0%", "34%", "67%", "100%"][index];

            return (
              <div
                key={number}
                className="absolute left-0 right-0 border-t border-[#eceef0]"
                style={{ top }}
              >
                <span className="absolute right-full top-0 mr-[9px] -translate-y-1/2 text-[9px] text-[#a5a8ad]">
                  {number}%
                </span>
              </div>
            );
          })}
        </div>

        <div className="absolute bottom-[36px] left-[57px] right-[18px] top-[15px] flex items-end justify-around">
          {visibleItems.map((item) => (
            <div
              key={item.name}
              className="flex h-full flex-1 items-end justify-center"
            >
              <div className="flex h-full flex-col items-center justify-end">
                <span className="mb-[5px] text-[9px] font-medium text-[#777b81]">
                  {item.value.toFixed(1)}%
                </span>

                <div
                  className="w-[39px] max-w-[55%] rounded-t-[7px]"
                  style={{
                    height: item.value > 0 ? `${item.value}%` : "0px",
                    backgroundColor: item.color,
                  }}
                />
              </div>
            </div>
          ))}
        </div>

        {!hasPerformance ? (
          <div className="pointer-events-none absolute inset-x-[70px] top-[116px] text-center text-[11px] text-[#a0a4aa]">
            No replies recorded yet.
          </div>
        ) : null}

        <div className="absolute bottom-[8px] left-[57px] right-[18px] flex justify-around">
          {visibleItems.map((item) => {
            const itemDomain = domainForChannel(item.name);

            return (
              <div
                key={item.name}
                className="flex flex-1 items-center justify-center"
              >
                <BrandfetchLogo
                  domain={itemDomain}
                  size={17}
                  rounded={5}
                />
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex h-[46px] items-center justify-between border-t border-[#e9eaec] px-[13px]">
        <span className="text-[10px] text-[#979ba1]">
          Showing live workspace data
        </span>

        <div className="flex overflow-hidden rounded-[6px] border border-[#e3e4e6]">
          <button className="flex h-[27px] w-[27px] items-center justify-center bg-[#f7f7f8]">
            <TrendingUp className="h-[12px] w-[12px] text-[#afb2b6]" />
          </button>

          <button className="flex h-[27px] w-[27px] items-center justify-center bg-white">
            <BarChart3 className="h-[12px] w-[12px] text-[#686c72]" />
          </button>
        </div>
      </div>
    </Card>
  );
}

function Rankings({ rankings }: { rankings: RankingRow[] }) {
  return (
    <Card className="h-[375px]">
      <CardHeader
        title="Campaign Performance"
        subtitle="Compare results across your outreach campaigns"
        action={
          <button className="flex shrink-0 items-center gap-[3px] text-[11px] font-medium text-[#343639]">
            Show All
            <ArrowUpRight className="h-[11px] w-[11px]" />
          </button>
        }
      />

      <div className="grid h-[31px] grid-cols-[38px_minmax(120px,1fr)_100px_100px_86px] border-b border-[#e6e8ea] bg-[#fafafa] text-[10px] text-[#92969b]">
        <div className="flex items-center px-[10px]">#</div>
        <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
          Campaign
        </div>
        <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
          Channel
        </div>
        <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
          Sent
        </div>
        <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
          Reply rate
        </div>
      </div>

      {rankings.length > 0 ? (
        rankings.map((row, index) => (
          <div
            key={`${row.rank}-${row.name}`}
            className={`grid h-[37px] grid-cols-[38px_minmax(120px,1fr)_100px_100px_86px] text-[11px] ${
              index < rankings.length - 1
                ? "border-b border-[#ebedef]"
                : ""
            }`}
          >
            <div className="flex items-center px-[10px] text-[#92959a]">
              {row.rank}
            </div>

            <div className="flex items-center gap-[7px] border-l border-[#e6e8ea] px-[10px] font-medium text-[#28292b]">
              {domainForChannel(row.channel) ? (
                <BrandfetchLogo
                  domain={domainForChannel(row.channel)}
                  size={17}
                  rounded={999}
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="h-[17px] w-[17px] shrink-0"
                />
              )}

              <span className="truncate">{row.name}</span>
            </div>

            <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px] font-medium">
              {row.channel}
            </div>

            <div className="flex items-center justify-end gap-[6px] border-l border-[#e6e8ea] px-[10px]">
              {row.sent}
            </div>

            <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px]">
              {row.replyRate}
            </div>
          </div>
        ))
      ) : (
        <div className="flex h-[250px] items-center justify-center text-[11px] text-[#9ba0a6]">
          No campaigns yet.
        </div>
      )}
    </Card>
  );
}

function TopDomains({ domains }: { domains: DomainRow[] }) {
  return (
    <Card className="h-[375px]">
      <CardHeader
        title="Outreach Channels"
        subtitle="Prospects and reply rates by channel"
        action={
          <button className="flex shrink-0 items-center gap-[3px] text-[11px] font-medium">
            Show All
            <ArrowUpRight className="h-[11px] w-[11px]" />
          </button>
        }
      />

      <div className="grid h-[31px] grid-cols-[1.4fr_.75fr_.9fr_.9fr] border-b border-[#e6e8ea] bg-[#fafafa] text-[10px] text-[#92969b]">
        <div className="flex items-center px-[10px]">Channel</div>
        <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px]">
          Prospects
        </div>
        <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px]">
          Reply rate
        </div>
        <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
          Type
        </div>
      </div>

      {domains.map((row, index) => (
        <div
          key={row.domain}
          className="grid h-[37px] grid-cols-[1.4fr_.75fr_.9fr_.9fr] border-b border-[#ebedef] text-[11px]"
        >
          <div className="flex min-w-0 items-center gap-[8px] px-[10px] font-medium">
            <BrandfetchLogo
              domain={row.domain}
              size={16}
              rounded={4}
            />

            <span className="truncate">{row.domain}</span>
          </div>

          <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px] font-medium">
            {row.used}
          </div>

          <div className="flex items-center justify-end border-l border-[#e6e8ea] px-[10px]">
            {row.citations}
          </div>

          <div className="flex items-center border-l border-[#e6e8ea] px-[10px]">
            <TypeBadge type={row.type} tone={row.tone} />
          </div>
        </div>
      ))}
    </Card>
  );
}

function DomainTypes({ domainTypes }: { domainTypes: DomainTypeRow[] }) {
  const max = Math.max(1, ...domainTypes.map((item) => item.value));

  return (
    <Card className="h-[375px]">
      <CardHeader
        title="Outreach Funnel"
        action={
          <CircleHelp className="h-[13px] w-[13px] text-[#a3a6aa]" />
        }
      />

      <div className="space-y-[8px] p-[12px]">
        {domainTypes.map((item) => (
          <div key={item.label} className="flex items-center gap-[10px]">
            <div className="relative h-[35px] flex-1 overflow-hidden rounded-[9px]">
              <div
                className="absolute inset-y-0 left-0 rounded-[9px] bg-[#f3f3f4]"
                style={{
                  width:
                    item.value > 0
                      ? `${(item.value / max) * 100}%`
                      : "0%",
                }}
              />

              <div className="absolute inset-0 flex items-center gap-[7px] px-[10px]">
                <span
                  className="h-[6px] w-[6px] rounded-full"
                  style={{ backgroundColor: item.color }}
                />

                <span className="text-[11px] font-medium text-[#35373a]">
                  {item.label}
                </span>
              </div>
            </div>

            <span className="w-[34px] text-right text-[10px] text-[#777b81]">
              {item.value}%
            </span>
          </div>
        ))}
      </div>
    </Card>
  );
}



function RecentOpportunityCard({
  item,
}: {
  item: OpportunityItem;
}) {
  const card = (
    <div
      className="
        min-h-[108px]
        rounded-[14px] border border-[#e3e4e7] bg-white
        px-[14px] py-[12px]
        shadow-[0_1px_0_rgba(0,0,0,0.02)]
        transition-[border-color,box-shadow] duration-150
        group-hover:border-[#d5d7db]
        group-hover:shadow-[0_3px_12px_rgba(0,0,0,0.05)]
      "
    >
      <div className="flex items-start gap-[9px]">
        <div className="mt-[1px] shrink-0">
          <BrandfetchLogo
            domain={item.sourceDomain}
            size={18}
            rounded={5}
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-semibold leading-[1.25] text-[#222426]">
            {item.title}
          </div>

          <div className="mt-[5px] line-clamp-2 text-[11px] leading-[1.4] text-[#8a8e95]">
            {item.excerpt}
          </div>
        </div>
      </div>

      <div className="mt-[9px] flex items-center justify-between gap-[10px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <span className="text-[10px] text-[#9ba0a6]">
            {platformLabel(item.platform)}
          </span>

          <BanticoIcon size={15} />

          <div className="flex items-center gap-[5px]">
            <span
              className={`h-[6px] w-[6px] rounded-full ${
                item.intent === "High intent"
                  ? "bg-[#84d300]"
                  : item.intent === "Good fit"
                    ? "bg-[#f4a62a]"
                    : "bg-[#b8bcc2]"
              }`}
            />
            <span className="text-[11px] text-[#5d6167]">
              {item.matchScore}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-[8px]">
          {item.profileAvatars.length > 0 && (
            <div className="flex items-center">
              {item.profileAvatars.slice(0, 3).map((avatar, index) => (
                <img
                  key={`${item.id}-profile-${index}`}
                  src={avatar}
                  alt=""
                  aria-hidden="true"
                  className={`h-[18px] w-[18px] rounded-full border border-white bg-[#f1f2f3] object-cover ${
                    index > 0 ? "-ml-[5px]" : ""
                  }`}
                />
              ))}
            </div>
          )}

          <span className="whitespace-nowrap text-[11px] text-[#8e9298]">
            {item.age}
          </span>
        </div>
      </div>
    </div>
  );

  if (!item.sourceUrl) return card;

  return (
    <a
      href={item.sourceUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="group block rounded-[14px] text-inherit no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#242528] focus-visible:ring-offset-2"
      aria-label={`Open opportunity on ${platformLabel(item.platform)}`}
    >
      {card}
    </a>
  );
}


function OpportunityToggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      className="flex h-[24px] items-center gap-[8px]"
      onClick={onChange}
      aria-pressed={checked}
    >
      <div
        className={`relative h-[18px] w-[38px] rounded-full transition-colors ${
          checked
            ? "bg-[#3ECF8E]"
            : "bg-[#e5e5e7]"
        }`}
      >
        <div
          className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.12)] transition-all ${
            checked
              ? "left-[22px]"
              : "left-[2px]"
          }`}
        />
      </div>

      <span className="text-[11px] font-medium text-[#4d4f53]">
        High intent only
      </span>
    </button>
  );
}

function RecentOpportunitiesSection({
  items,
  highIntentOnly,
  onToggleHighIntentOnly,
}: {
  items: OpportunityItem[];
  highIntentOnly: boolean;
  onToggleHighIntentOnly: () => void;
}) {
  const visibleItems = highIntentOnly
    ? items.filter((item) => item.intent === "High intent")
    : items;

  return (
    <section className="mt-[14px]">
      <div className="mb-[10px] flex items-center justify-between">
        <div className="flex items-center gap-[8px]">
          <MessageCircle className="h-[15px] w-[15px] text-[#777b81]" />
          <h3 className="text-[12px] font-semibold text-[#2a2b2d]">
            Recent Opportunities
          </h3>
        </div>

        <OpportunityToggle
          checked={highIntentOnly}
          onChange={onToggleHighIntentOnly}
        />
      </div>

      {visibleItems.length > 0 ? (
        <div className="grid grid-cols-1 gap-[10px] xl:grid-cols-3">
          {visibleItems.map((item) => (
            <RecentOpportunityCard
              key={item.id}
              item={item}
            />
          ))}
        </div>
      ) : (
        <div className="flex min-h-[108px] items-center justify-center rounded-[14px] border border-dashed border-[#e2e3e5] bg-[#fafafa] px-[18px] text-center text-[11px] text-[#92969b]">
          {highIntentOnly
            ? "No high-intent opportunities found yet."
            : "No opportunities found yet. Run discovery to populate this section."}
        </div>
      )}
    </section>
  );
}

export default function DashboardPage() {
  const {
    organisationId,
    workspaceId,
  } = useWorkspace();

  const [companyName, setCompanyName] = useState("");
  const [companyDomain, setCompanyDomain] = useState("");
  const [leads, setLeads] = useState<LiveLead[]>([]);
  const [campaigns, setCampaigns] = useState<LiveCampaign[]>([]);
  const [campaignLeadsByCampaign, setCampaignLeadsByCampaign] = useState<
    Record<string, LiveLead[]>
  >({});
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [highIntentOnly, setHighIntentOnly] = useState(false);

  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setCompanyName("");
      setCompanyDomain("");
      return;
    }

    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const data = snapshot.data() as Record<string, unknown>;
        const offering =
          data.offering && typeof data.offering === "object"
            ? (data.offering as Record<string, unknown>)
            : {};
        const businessProfile =
          data.businessProfile && typeof data.businessProfile === "object"
            ? (data.businessProfile as Record<string, unknown>)
            : {};

        setCompanyName(
          cleanString(data.companyName) ||
            cleanString(data.businessName) ||
            cleanString(data.name) ||
            cleanString(offering.name) ||
            cleanString(businessProfile.companyName) ||
            cleanString(businessProfile.businessName) ||
            "Workspace",
        );

        const workspaceWebsite =
          cleanString(offering.websiteUrl) ||
          cleanString(offering.website) ||
          cleanString(businessProfile.websiteUrl) ||
          cleanString(businessProfile.website) ||
          cleanString(data.websiteUrl) ||
          cleanString(data.website);

        setCompanyDomain(
          hostFromUrl(workspaceWebsite),
        );
      },
      (error) => {
        console.error("[Bantico dashboard] Workspace subscription failed:", error);
      },
    );
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setLeads([]);
      return;
    }

    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads"),
      (snapshot) => {
        setLeads(
          snapshot.docs.map((leadDoc) =>
            toLiveLead(
              leadDoc.id,
              leadDoc.data() as Record<string, unknown>,
            ),
          ),
        );
      },
      (error) => {
        console.error("[Bantico dashboard] Leads subscription failed:", error);
        setLeads([]);
      },
    );
  }, [organisationId, workspaceId]);

  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setCampaigns([]);
      return;
    }

    return onSnapshot(
      collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Campaigns"),
      (snapshot) => {
        setCampaigns(
          snapshot.docs.map((campaignDoc) => {
            const data = campaignDoc.data() as Record<string, unknown>;
            return {
              id: campaignDoc.id,
              name: cleanString(data.name || data.title) || "Untitled campaign",
              platform: normalizedPlatform(data.sourcePlatform || data.platform || data.channel),
              leadsFound: numberValue(data.leadsFound || data.prospectsFound || data.totalLeads),
              dmsSent: numberValue(data.dmsSent || data.messagesSent || data.outreachSent || data.requestsSent),
              replies: numberValue(data.replies || data.replyCount || data.responses),
              interested: numberValue(data.interested || data.interestedCount || data.positiveReplies),
              updatedAtMs: toMillis(data.updatedAt || data.lastOutreachAt || data.createdAt),
            };
          }),
        );
      },
      (error) => {
        console.error("[Bantico dashboard] Campaigns subscription failed:", error);
        setCampaigns([]);
      },
    );
  }, [organisationId, workspaceId]);



  useEffect(() => {
    if (!organisationId || !workspaceId || campaigns.length === 0) {
      setCampaignLeadsByCampaign({});
      return;
    }

    setCampaignLeadsByCampaign((current) => {
      const next: Record<string, LiveLead[]> = {};

      campaigns.forEach((campaign) => {
        if (current[campaign.id]) {
          next[campaign.id] = current[campaign.id];
        }
      });

      return next;
    });

    const unsubscribers = campaigns.map((campaign) =>
      onSnapshot(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "Campaigns",
          campaign.id,
          "Leads",
        ),
        (snapshot) => {
          const campaignLeads = snapshot.docs.map((leadDoc) =>
            toLiveLead(
              leadDoc.id,
              leadDoc.data() as Record<string, unknown>,
              campaign.id,
              campaign.platform,
            ),
          );

          setCampaignLeadsByCampaign((current) => ({
            ...current,
            [campaign.id]: campaignLeads,
          }));
        },
        (error) => {
          console.error(
            `[Bantico dashboard] Campaign Leads subscription failed for ${campaign.id}:`,
            error,
          );

          setCampaignLeadsByCampaign((current) => ({
            ...current,
            [campaign.id]: [],
          }));
        },
      ),
    );

    return () => {
      unsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [organisationId, workspaceId, campaigns]);


  useEffect(() => {
    if (!organisationId || !workspaceId) {
      setOpportunities([]);
      return;
    }

    return onSnapshot(
      collection(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Opportunities",
      ),
      (snapshot) => {
        const next = snapshot.docs
          .map((opportunityDoc) => {
            const data = opportunityDoc.data() as Record<string, unknown>;

            const platform = normalizedPlatform(
              data.platform ||
                data.sourcePlatform ||
                data.channel,
            );

            const sourceUrl = cleanString(
              data.sourceUrl ||
                data.url ||
                data.postUrl,
            );

            const sourceDomain =
              hostFromUrl(sourceUrl) ||
              domainForChannel(platform);

            const matchScore = Math.round(
              numberValue(
                data.matchScore ||
                  data.relevanceScore ||
                  data.score,
              ),
            );

            const highIntent =
              data.highIntent === true ||
              cleanString(data.intentLevel).toLowerCase() === "high";

            const intent: OpportunityItem["intent"] =
              highIntent || matchScore >= 82
                ? "High intent"
                : matchScore >= 72
                  ? "Good fit"
                  : "New";

            const foundAtMs =
              toMillis(
                data.lastFoundAt ||
                  data.foundAt ||
                  data.createdAt ||
                  data.updatedAt,
              );

            const profileAvatars = Array.from(
              new Set(
                [
                  cleanString(data.authorAvatarUrl),
                  ...stringArray(data.profileAvatars),
                ].filter(Boolean),
              ),
            ).slice(0, 3);

            return {
              id: opportunityDoc.id,
              platform,
              sourceDomain,
              sourceUrl,
              title:
                cleanString(data.title) ||
                cleanString(data.author) ||
                "Opportunity",
              excerpt:
                cleanString(
                  data.text ||
                    data.excerpt ||
                    data.description ||
                    data.relevanceReason ||
                    data.whyTheyMatch,
                ),
              intent,
              matchScore,
              profileAvatars,
              age: relativeActivityAge(foundAtMs),
              foundAtMs,
            } satisfies OpportunityItem;
          })
          .sort(
            (first, second) =>
              second.foundAtMs - first.foundAtMs ||
              second.matchScore - first.matchScore,
          )
          .slice(0, 9);

        setOpportunities(next);
      },
      (error) => {
        console.error(
          "[Bantico dashboard] Opportunities subscription failed:",
          error,
        );
        setOpportunities([]);
      },
    );
  }, [organisationId, workspaceId]);

  const liveData = useMemo(() => {
    const campaignById = new Map(
      campaigns.map((campaign) => [campaign.id, campaign]),
    );

    const platformForLead = (lead: LiveLead) =>
      normalizedPlatform(lead.platform) ||
      normalizedPlatform(
        campaignById.get(lead.campaignId)?.platform,
      );

    /*
     * Discovery metrics come from the workspace Leads collection.
     * Outreach-performance metrics come from the selected audience copied
     * into Campaigns/{campaignId}/Leads, because those are the exact
     * documents the Reddit / LinkedIn / X workers update while sending.
     */
    const selectedCampaignLeads = campaigns.flatMap((campaign) => {
      const liveCampaignLeads =
        campaignLeadsByCampaign[campaign.id];

      if (liveCampaignLeads) {
        return liveCampaignLeads;
      }

      return leads.filter(
        (lead) => lead.campaignId === campaign.id,
      );
    });

    const contactedCampaignLeads = selectedCampaignLeads.filter(
      (lead) =>
        lead.outreachSentAtMs > 0 ||
        isSentStatus(lead.outreachStatus),
    );

    const repliedCampaignLeads = selectedCampaignLeads.filter(
      (lead) =>
        lead.lastReplyAtMs > 0 ||
        isReplyStatus(lead.replyStatus) ||
        isReplyStatus(lead.outreachStatus),
    );

    const interestedCampaignLeads = selectedCampaignLeads.filter(
      (lead) =>
        isInterestedStatus(lead.replyStatus) ||
        isInterestedStatus(lead.outreachStatus),
    );

    const prospects = leads.length;
    const contacted = contactedCampaignLeads.length;
    const replies = repliedCampaignLeads.length;
    const interested = interestedCampaignLeads.length;

    const channelProspects = {
      linkedin: leads.filter(
        (lead) => platformForLead(lead) === "linkedin",
      ).length,
      reddit: leads.filter(
        (lead) => platformForLead(lead) === "reddit",
      ).length,
      x: leads.filter(
        (lead) => platformForLead(lead) === "x",
      ).length,
    };

    const channelSent = {
      linkedin: contactedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "linkedin",
      ).length,
      reddit: contactedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "reddit",
      ).length,
      x: contactedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "x",
      ).length,
    };

    const channelReplies = {
      linkedin: repliedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "linkedin",
      ).length,
      reddit: repliedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "reddit",
      ).length,
      x: repliedCampaignLeads.filter(
        (lead) => platformForLead(lead) === "x",
      ).length,
    };

    const replyRateForChannel = (
      sent: number,
      channelRepliesCount: number,
    ) =>
      sent > 0
        ? Math.min(
            100,
            Number(
              ((channelRepliesCount / sent) * 100).toFixed(1),
            ),
          )
        : 0;

    const visibility: VisibilityItem[] = [
      {
        name: "LinkedIn",
        value: replyRateForChannel(
          channelSent.linkedin,
          channelReplies.linkedin,
        ),
        color: "#00C853",
        active: true,
      },
      {
        name: "Reddit",
        value: replyRateForChannel(
          channelSent.reddit,
          channelReplies.reddit,
        ),
        color: "#00C853",
        active: true,
      },
      {
        name: "X",
        value: replyRateForChannel(
          channelSent.x,
          channelReplies.x,
        ),
        color: "#00C853",
        active: true,
      },
    ];

    const campaignRows = campaigns
      .map((campaign) => {
        const liveCampaignLeads =
          campaignLeadsByCampaign[campaign.id];

        const campaignLeads =
          liveCampaignLeads ??
          leads.filter(
            (lead) => lead.campaignId === campaign.id,
          );

        const sentFromLeads = campaignLeads.filter(
          (lead) =>
            lead.outreachSentAtMs > 0 ||
            isSentStatus(lead.outreachStatus),
        ).length;

        const repliesFromLeads = campaignLeads.filter(
          (lead) =>
            lead.lastReplyAtMs > 0 ||
            isReplyStatus(lead.replyStatus) ||
            isReplyStatus(lead.outreachStatus),
        ).length;

        const hasCampaignAudience =
          Array.isArray(liveCampaignLeads);

        const sent = hasCampaignAudience
          ? sentFromLeads
          : Math.max(campaign.dmsSent, sentFromLeads);

        const campaignReplies = hasCampaignAudience
          ? repliesFromLeads
          : Math.max(campaign.replies, repliesFromLeads);

        return {
          id: campaign.id,
          name: campaign.name,
          channel: normalizedPlatform(campaign.platform) || "—",
          sent,
          replies: campaignReplies,
          replyRate:
            sent > 0
              ? (campaignReplies / sent) * 100
              : 0,
          updatedAtMs: campaign.updatedAtMs,
        };
      })
      .sort(
        (first, second) =>
          second.replyRate - first.replyRate ||
          second.replies - first.replies ||
          second.sent - first.sent ||
          second.updatedAtMs - first.updatedAtMs,
      )
      .slice(0, 8);

    const rankings: RankingRow[] = campaignRows.map((row, index) => ({
      rank: index + 1,
      name: row.name,
      channel:
        row.channel === "x"
          ? "X"
          : row.channel !== "—"
            ? row.channel.charAt(0).toUpperCase() + row.channel.slice(1)
            : "—",
      sent: row.sent,
      replies: row.replies,
      replyRate: `${row.replyRate.toFixed(1)}%`,
    }));

    const domains: DomainRow[] = [
      ["linkedin", "linkedin.com"],
      ["reddit", "reddit.com"],
      ["x", "x.com"],
    ].map(([platform, domain]) => {
      const channel = platform as "linkedin" | "reddit" | "x";

      return {
        domain,
        used: String(channelProspects[channel]),
        citations: `${replyRateForChannel(
          channelSent[channel],
          channelReplies[channel],
        )}%`,
        type: sourceType(domain),
        tone: sourceTone(domain),
      };
    });

    const funnelPercent = (value: number) =>
      prospects > 0
        ? Math.min(100, Math.round((value / prospects) * 100))
        : 0;

    const domainTypes: DomainTypeRow[] = [
      {
        label: "Prospects found",
        value: prospects > 0 ? 100 : 0,
        color: "#FF6A00",
      },
      {
        label: "Prospects contacted",
        value: funnelPercent(contacted),
        color: "#9747FF",
      },
      {
        label: "Replies",
        value: funnelPercent(replies),
        color: "#FF2638",
      },
      {
        label: "Interested",
        value: funnelPercent(interested),
        color: "#77D300",
      },
    ];

    return {
      visibility,
      rankings,
      domains,
      domainTypes,
    };
  }, [campaigns, campaignLeadsByCampaign, leads]);



  return (
    /*
      IMPORTANT:
      No max-w-7xl
      No container
      No mx-auto

      This page should consume the FULL width remaining
      after your existing Bantico sidebar.
    */
    <div className="min-h-full w-full min-w-0 bg-white text-[#252628]">
      {/* FILTER BAR */}
      <div className="flex h-[45px] w-full items-center border-b border-[#e3e4e6] px-[12px]">
        <div className="flex min-w-0 items-center gap-[7px] overflow-x-auto">
          <Filter>
            <div className="flex items-center gap-[7px]">
              <BrandfetchLogo
                domain={companyDomain}
                size={17}
                rounded={999}
              />
              <span>{companyName || "Workspace"}</span>
            </div>
          </Filter>

          <Filter>Live data</Filter>

          <Filter icon={<Tags className="h-[12px] w-[12px]" />}>
            All Channels
          </Filter>

          <Filter icon={<Bot className="h-[12px] w-[12px]" />}>
            All Campaigns
          </Filter>

          <Filter icon={<Globe2 className="h-[12px] w-[12px]" />}>
            All Countries
          </Filter>

          <Filter icon={<Grid2X2 className="h-[12px] w-[12px]" />}>
            All Statuses
          </Filter>
        </div>
      </div>

      {/* CONTENT */}
      <div className="w-full px-[12px] pb-[12px] pt-[8px]">
        {/* GUIDANCE BANNER */}
        <div className="mb-[10px] flex h-[39px] w-full items-center justify-between rounded-[8px] bg-[#f4f4f4] px-[12px]">
          <div className="flex min-w-0 items-center gap-[7px]">
            <div className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#55585c] text-[8px] font-semibold text-white">
              i
            </div>

            <span className="whitespace-nowrap text-[11px] font-medium text-[#46484b]">
              Outreach performance
            </span>

            <span className="truncate text-[11px] text-[#9a9da2]">
              See how LinkedIn, Reddit and X are performing across your campaigns.
            </span>
          </div>

          <div className="ml-4 flex shrink-0 items-center gap-[6px]">
            <button className="h-[27px] rounded-[6px] bg-[#e8e8e9] px-[11px] text-[10px]">
              Dismiss
            </button>

            <button className="h-[27px] rounded-[6px] bg-[#202022] px-[11px] text-[10px] font-medium text-white">
              Open inbox
            </button>
          </div>
        </div>

        {/* FULL WIDTH GRID */}
        <div className="grid w-full grid-cols-1 gap-[10px] xl:grid-cols-2">
          <VisibilityChart visibility={liveData.visibility} companyDomain={companyDomain} />
          <Rankings rankings={liveData.rankings} />
          <TopDomains domains={liveData.domains} />
          <DomainTypes domainTypes={liveData.domainTypes} />
        </div>

        <RecentOpportunitiesSection
          items={opportunities}
          highIntentOnly={highIntentOnly}
          onToggleHighIntentOnly={() =>
            setHighIntentOnly((current) => !current)
          }
        />
      </div>

      {/* CHAT */}
      <button
        className="
          fixed bottom-[18px] right-[18px] z-50
          flex h-[44px] w-[44px] items-center justify-center
          rounded-full bg-black shadow-lg
        "
      >
        <MessageCircle className="h-[18px] w-[18px] text-white" />
      </button>
    </div>
  );
}