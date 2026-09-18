"use client";

import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { User as UserIcon, X } from "lucide-react";

export type LeadDecisionPanelLead = {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
  platform?: string;
  headline?: string;
  location?: string;
  linkedinId?: string;
  linkedinProfileUrl?: string;
  linkedinPublicIdentifier?: string;
  firstName?: string;
  lastName?: string;
  summary?: string;
  about?: string;
  jobTitle?: string;
  companyName?: string;
  companyId?: string;
  companyLogoUrl?: string;
  followerCount?: number;
  connectionsCount?: number;
  isOpenProfile?: boolean;
  isPremium?: boolean;
  networkDistance?: string;
  websites?: string[];
  currentRole?: Record<string, unknown>;
  workExperience?: Array<Record<string, unknown>>;
  education?: Array<Record<string, unknown>>;
  stage?: string;
  outreachStatus?: string;
  matchScore?: number;
  signal?: string;
  whyTheyMatch?: string;
  buyingSignal?: string;
  sourceText?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  sourceSubreddit?: string;
  evidence?: Array<{
    sourceType?: string;
    subreddit?: string;
    text?: string;
    title?: string;
    url?: string;
    whyTheyMatch?: string;
    buyingSignal?: string;
    matchScore?: number;
  }>;
  outreachMessage?: string;
  sourceLeadId?: string;
  campaignId?: string;
  lastActivityAt?: number;
  interactionEvents?: Array<{
    atMs: number;
    type:
      | "found"
      | "outreach"
      | "reply"
      | "interested"
      | "meeting";
    label: string;
  }>;
};

type LeadDecisionPanelProps = {
  open: boolean;
  onClose: () => void;
  lead: LeadDecisionPanelLead | null;
  campaignName?: string;
};

function getFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getLeadStatus(
  stage?: string,
  outreachStatus?: string,
) {
  const value =
    `${stage || ""} ${outreachStatus || ""}`
      .trim()
      .toLowerCase();

  if (
    value.includes("meeting") ||
    value.includes("booked")
  ) {
    return "Meeting";
  }

  if (
    value.includes("qualified") ||
    value.includes("interested") ||
    value.includes("positive")
  ) {
    return "Interested";
  }

  if (
    value.includes("replied") ||
    value.includes("reply")
  ) {
    return "Replied";
  }

  if (value.includes("sent")) {
    return "Sent";
  }

  if (value.includes("failed")) {
    return "Failed";
  }

  return "Not sent";
}

function formatAge(timestamp?: number) {
  if (!timestamp) return "—";

  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;

  return `${Math.floor(days / 30)}mo`;
}

function extractBuyingSignalSnippet(text?: string) {
  const value = String(text || "").trim();

  if (!value) return "";

  const sentences = value
    .split(/(?<=[.!?])\s+|\n+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);

  const keywords = [
    "customer",
    "customers",
    "client",
    "clients",
    "lead",
    "leads",
    "user",
    "users",
    "signup",
    "sign up",
    "sales",
    "selling",
    "market",
    "marketing",
    "outbound",
    "prospect",
    "prospects",
    "acquisition",
    "growth",
    "grow",
  ];

  const ranked = sentences
    .map((sentence, index) => {
      const lower = sentence.toLowerCase();
      const score = keywords.reduce(
        (total, keyword) =>
          total + (lower.includes(keyword) ? 1 : 0),
        0,
      );

      return {
        sentence,
        score,
        index,
      };
    })
    .filter((item) => item.score > 0)
    .sort(
      (first, second) =>
        second.score - first.score ||
        first.index - second.index,
    );

  const best = ranked[0]?.sentence || value;

  return best.length > 320
    ? `${best.slice(0, 317).trimEnd()}...`
    : best;
}


function isGenericMatchExplanation(value?: string) {
  const text = String(value || "").trim().toLowerCase();

  if (!text) return false;

  return [
    "matched the reddit search and contains direct help-seeking evidence",
    "matched the reddit search",
    "contains direct help-seeking evidence",
    "matched search criteria",
  ].some((generic) => text.includes(generic));
}

function LinkedInMark() {
  return (
    <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[2px] bg-[#0A66C2] text-[9px] font-semibold leading-none text-white">
      in
    </span>
  );
}

function SourceArrow() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      aria-hidden="true"
    >
      <path
        d="M9.17647 4L13 8L9.17647 12M3 8H12.1176"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ContentSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="w-full flex flex-col gap-2">
      <h6 className="text-sm font-medium text-[#181925]">
        {title}
      </h6>

      <p className="text-sm leading-[1.625] text-[#999] whitespace-pre-wrap">
        {children}
      </p>
    </div>
  );
}

export default function LeadDecisionPanel({
  open,
  onClose,
  lead,
  campaignName,
}: LeadDecisionPanelProps) {
  const [hoveredActivityKey, setHoveredActivityKey] =
    useState<string | null>(null);

  useEffect(() => {
    if (!open) return;

    const previousOverflow =
      document.body.style.overflow;

    const handleKeyDown = (
      event: KeyboardEvent,
    ) => {
      if (event.key === "Escape") {
        onClose();
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      document.body.style.overflow =
        previousOverflow;

      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open, onClose]);

  useEffect(() => {
    setHoveredActivityKey(null);
  }, [open, lead?.id]);

  if (!open || !lead) {
    return null;
  }

  const isLinkedIn =
    String(lead.platform || "")
      .trim()
      .toLowerCase() === "linkedin";

  const username =
    lead.username ||
    lead.displayName ||
    (isLinkedIn ? "LinkedIn prospect" : "Reddit user");

  const displayName =
    isLinkedIn
      ? (
          lead.displayName ||
          [lead.firstName, lead.lastName]
            .filter(Boolean)
            .join(" ") ||
          username
        ).trim()
      : lead.displayName &&
          lead.displayName.trim() &&
          lead.displayName.trim().toLowerCase() !== username.trim().toLowerCase()
        ? lead.displayName.trim()
        : "";

  const profileUrl =
    isLinkedIn
      ? lead.linkedinProfileUrl ||
        lead.profileUrl ||
        ""
      : lead.profileUrl ||
        (username && username !== "Reddit user"
          ? `https://www.reddit.com/user/${encodeURIComponent(username)}`
          : "");

  const avatarUrl =
    lead.avatarUrl ||
    (isLinkedIn ? "" : getFallbackAvatar(username));

  const status =
    getLeadStatus(
      lead.stage,
      lead.outreachStatus,
    );

  const score =
    Math.max(
      0,
      Math.min(
        100,
        Math.round(
          Number(lead.matchScore) || 0,
        ),
      ),
    );

  const bestEvidence =
    [...(lead.evidence || [])].sort(
      (first, second) =>
        (second.matchScore || 0) -
        (first.matchScore || 0),
    )[0];

  const sourceText =
    bestEvidence?.text ||
    lead.sourceText ||
    "";

  const sourceTitle =
    bestEvidence?.title ||
    lead.sourceTitle ||
    (isLinkedIn
      ? lead.headline ||
        [lead.jobTitle, lead.companyName]
          .filter(Boolean)
          .join(" · ")
      : "");

  const sourceUrl =
    bestEvidence?.url ||
    lead.sourceUrl ||
    (isLinkedIn ? profileUrl : "");

  const sourceSubreddit =
    bestEvidence?.subreddit ||
    lead.sourceSubreddit ||
    "";

  const explicitBuyingSignal =
    bestEvidence?.buyingSignal ||
    lead.buyingSignal ||
    "";

  const sourceBuyingSignal =
    isLinkedIn
      ? ""
      : extractBuyingSignalSnippet(sourceText);

  const storedWhy =
    bestEvidence?.whyTheyMatch ||
    lead.whyTheyMatch ||
    lead.signal ||
    "";

  const whyTheyMatch =
    storedWhy && !isGenericMatchExplanation(storedWhy)
      ? storedWhy
      : isLinkedIn
        ? "This LinkedIn profile matches the saved target customer or decision-maker criteria."
        : sourceBuyingSignal
          ? `Bantico selected this person because their Reddit post shows a relevant customer-acquisition need: “${sourceBuyingSignal}”`
          : storedWhy ||
            "No specific match explanation was stored for this lead.";

  const nonDuplicateSignal =
    lead.signal &&
    !isGenericMatchExplanation(lead.signal) &&
    lead.signal.trim() !== whyTheyMatch.trim()
      ? lead.signal
      : "";

  const buyingSignal =
    explicitBuyingSignal ||
    sourceBuyingSignal ||
    nonDuplicateSignal ||
    (isLinkedIn
      ? "No additional LinkedIn buying signal was stored for this lead."
      : "No specific Reddit buying signal was stored for this lead.");

  const outreachMessage =
    lead.outreachMessage ||
    "No outreach message stored yet.";

  const linkedInRoleLine =
    [lead.jobTitle, lead.companyName]
      .filter(Boolean)
      .join(" at ") ||
    lead.headline ||
    "";

  const linkedInAbout =
    lead.about ||
    lead.summary ||
    "";

  const linkedInExperience =
    Array.isArray(lead.workExperience)
      ? lead.workExperience
      : [];

  const linkedInEducation =
    Array.isArray(lead.education)
      ? lead.education
      : [];

  const activityDays = 90;
  const now = new Date();
  now.setHours(23, 59, 59, 999);

  const activityStart = new Date(now);
  activityStart.setDate(
    activityStart.getDate() -
      (activityDays - 1),
  );
  activityStart.setHours(0, 0, 0, 0);

  const activityEvents =
    (lead.interactionEvents || [])
      .filter(
        (event) =>
          event.atMs >=
            activityStart.getTime() &&
          event.atMs <= now.getTime(),
      )
      .sort(
        (first, second) =>
          first.atMs -
          second.atMs,
      );

  const dayKey = (date: Date) =>
    [
      date.getFullYear(),
      String(
        date.getMonth() + 1,
      ).padStart(2, "0"),
      String(
        date.getDate(),
      ).padStart(2, "0"),
    ].join("-");

  const eventsByDay = new Map<
    string,
    typeof activityEvents
  >();

  activityEvents.forEach(
    (event) => {
      const date = new Date(
        event.atMs,
      );
      const key = dayKey(date);
      const current =
        eventsByDay.get(key) || [];

      eventsByDay.set(
        key,
        [...current, event],
      );
    },
  );

  const activityDayItems =
    Array.from({
      length: activityDays,
    }).map((_, index) => {
      const date =
        new Date(activityStart);

      date.setDate(
        activityStart.getDate() +
          index,
      );

      const key = dayKey(date);
      const events =
        eventsByDay.get(key) || [];

      const eventRank = {
        found: 1,
        outreach: 2,
        reply: 3,
        interested: 4,
        meeting: 5,
      } as const;

      const strongestEvent =
        [...events].sort(
          (first, second) =>
            eventRank[second.type] -
            eventRank[first.type],
        )[0];

      return {
        key,
        date,
        events,
        strongestEvent,
      };
    });

  const formatActivityDate = (
    date: Date,
  ) =>
    date.toLocaleDateString(
      "en-US",
      {
        month: "short",
        day: "numeric",
      },
    );

  const hoveredActivityDay =
    hoveredActivityKey === null
      ? null
      : activityDayItems.find(
          (item) =>
            item.key ===
            hoveredActivityKey,
        ) ?? null;

  const hoveredActivityText =
    hoveredActivityDay === null
      ? null
      : hoveredActivityDay.events.length > 0
        ? (() => {
            const replyCount =
              hoveredActivityDay.events.filter(
                (event) =>
                  event.type === "reply",
              ).length;

            const nonReplyLabels =
              hoveredActivityDay.events
                .filter(
                  (event) =>
                    event.type !== "reply",
                )
                .map(
                  (event) =>
                    event.label,
                );

            const labels = [
              ...nonReplyLabels,
              ...(replyCount > 0
                ? [
                    `${replyCount} ${
                      replyCount === 1
                        ? "reply"
                        : "replies"
                    }`,
                  ]
                : []),
            ];

            return `${formatActivityDate(
              hoveredActivityDay.date,
            )} · ${labels.join(", ")}`;
          })()
        : `${formatActivityDate(
            hoveredActivityDay.date,
          )} · No activity`;

  const activityDotClass = (
    type:
      | "found"
      | "outreach"
      | "reply"
      | "interested"
      | "meeting"
      | undefined,
  ) => {
    if (type === "meeting") {
      return "bg-[#181925]";
    }

    if (type === "interested") {
      return "bg-[#D6FE51]";
    }

    if (type === "reply") {
      return "bg-[#D6FE51]";
    }

    if (type === "outreach") {
      return "bg-[#F6FFD8]";
    }

    if (type === "found") {
      return "bg-[#f0f0f0]";
    }

    return "bg-white";
  };

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Close lead details backdrop"
            onClick={onClose}
            className="fixed inset-0 z-[99999]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{
              duration: 0.18,
              ease: "easeOut",
            }}
          />

          {/* KEEP THE EXISTING PANEL SHELL / WIDTH / POSITION */}
          <motion.aside
            className="fixed inset-y-0 right-0 z-[999998] mr-[8px] mt-[5px] h-[98.8%] w-full max-w-[460px] overflow-hidden rounded-[12px] border-l border-[#E6E6E8] bg-white text-[#666] shadow-[0_20px_80px_rgba(15,23,42,0.10)]"
            initial={{
              x: "100%",
              opacity: 0,
            }}
            animate={{
              x: 0,
              opacity: 1,
            }}
            exit={{
              x: "100%",
              opacity: 0,
            }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 34,
              mass: 0.8,
            }}
          >
            <div className="relative flex h-full w-full flex-col overflow-hidden">
              {/* KEEP PANEL HEADER */}
              <div className="absolute inset-x-0 top-0 z-10 flex h-[73px] items-center justify-between border-b border-[#ECECEE] bg-white px-6">
                <h2 className="text-base font-medium text-[#575757]">
                  Lead details
                </h2>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onClose}
                    className="relative inline-flex items-center justify-center whitespace-nowrap rounded-[8px] bg-white px-3.5 py-2 text-sm font-medium text-gray-600 shadow-[0_1px_2px_rgba(24,39,75,0.04)] ring-1 ring-inset ring-gray-200 transition duration-200 ease-out hover:bg-gray-50 hover:text-gray-900 hover:shadow-none"
                  >
                    Close
                  </button>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#575757] opacity-70 transition hover:bg-gray-50 hover:opacity-100"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {/* VISITORS.NOW UI — ONE COLUMN ONLY */}
              <div className="h-full w-full overflow-y-auto px-6 pb-10 pt-[97px] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div className="w-full max-w-[430px] mx-auto flex flex-col items-start justify-start gap-8">
                  {/* AVATAR + NAME */}
                  <div className="w-full flex flex-col gap-4">
                    <div
                      style={{
                        width: 60,
                        height: 60,
                      }}
                    >
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={
                            isLinkedIn
                              ? displayName || username
                              : `u/${username}`
                          }
                          className="h-[60px] w-[60px] rounded-full object-cover"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="flex h-[60px] w-[60px] items-center justify-center rounded-full bg-[#f0f0f0] text-[#999]">
                          <UserIcon
                            className="h-6 w-6"
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col gap-1">
                      {!isLinkedIn && displayName ? (
                        <p className="text-sm font-medium text-[#575757]">
                          {displayName}
                        </p>
                      ) : null}

                      <div className="flex items-center gap-1.5">
                        <h1 className="font-medium text-[#181925]">
                          {isLinkedIn
                            ? displayName || username
                            : `u/${username}`}
                        </h1>
                        {isLinkedIn ? <LinkedInMark /> : null}
                      </div>

                      {isLinkedIn && lead.headline ? (
                        <p className="max-w-full text-sm leading-[1.45] text-[#999]">
                          {lead.headline}
                        </p>
                      ) : null}

                      <div className="flex items-center gap-1.5">
                        <div className="h-2.5 w-2.5 rounded-full bg-[#f0f0f0] shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)]" />

                        <p className="text-xs text-[#999]">
                          {formatAge(
                            lead.lastActivityAt,
                          )}
                        </p>
                      </div>
                    </div>
                  </div>

                  {/* QUICK REDDIT LINKS */}
                  <div className="w-full flex flex-wrap items-center gap-2">
                    {profileUrl ? (
                      <a
                        href={profileUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="max-w-full text-xs inline-flex h-7 px-2.5 gap-1.5 transition-colors rounded-full items-center bg-white border border-[#1819251a] bg-clip-padding text-[#666] hover:text-[#181925] hover:bg-[#fafafa]"
                      >
                        <SourceArrow />
                        <span className="truncate">{isLinkedIn ? "Open LinkedIn" : "Open profile"}</span>
                      </a>
                    ) : null}

                    {sourceUrl ? (
                      <a
                        href={sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="max-w-full text-xs inline-flex h-7 px-2.5 gap-1.5 transition-colors rounded-full items-center bg-white border border-[#1819251a] bg-clip-padding text-[#666] hover:text-[#181925] hover:bg-[#fafafa]"
                      >
                        <SourceArrow />
                        <span className="truncate">{isLinkedIn ? "Open source" : "Open post"}</span>
                      </a>
                    ) : null}
                  </div>

                  {/* VISITORS 3-COLUMN STATS ROW */}
                  <div className="w-full flex flex-col">
                    <div className="flex gap-4">
                      <div className="flex-1 flex flex-col">
                        <h4 className="flex-1 text-sm font-medium text-[#181925]">
                          Match score
                        </h4>

                        <span className="flex-1 text-sm text-[#999]">
                          {score}/100
                        </span>
                      </div>

                      <div className="flex-1 flex flex-col">
                        <h4 className="flex-1 text-sm font-medium text-[#181925]">
                          Status
                        </h4>

                        <span className="flex-1 text-sm text-[#999]">
                          {status}
                        </span>
                      </div>

                      <div className="flex-1 flex flex-col min-w-0">
                        <h4 className="flex-1 text-sm font-medium text-[#181925]">
                          Campaign
                        </h4>

                        <span className="flex-1 truncate text-sm text-[#999]">
                          {campaignName ||
                            lead.campaignId ||
                            "—"}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* VISITORS ACTIVITY-STYLE HISTORY GRID */}
                  <div className="w-full flex flex-col gap-6">
                    <div className="w-full flex flex-col gap-3">
                      <div className="flex flex-col gap-0.5">
                        <h6 className="text-sm font-medium text-[#181925]">
                          Activity
                        </h6>

                        <p className="text-xs text-[#666]">
                          {hoveredActivityText !== null ? (
                            hoveredActivityText
                          ) : (
                            <>
                              {activityEvents.length}{" "}
                              {activityEvents.length === 1
                                ? "event"
                                : "events"}{" "}
                              <span className="text-[#999]">
                                in the last 90 days
                              </span>
                            </>
                          )}
                        </p>
                      </div>

                      <div className="-mx-[3px] grid grid-cols-24 sm:grid-cols-48 md:grid-cols-22">
                        {activityDayItems.map(
                          (item) => {
                            const tooltip =
                              item.events.length
                                ? `${formatActivityDate(
                                    item.date,
                                  )} — ${item.events
                                    .map(
                                      (event) =>
                                        event.label,
                                    )
                                    .join(", ")}`
                                : formatActivityDate(
                                    item.date,
                                  );

                            return (
                              <div
                                key={item.key}
                                className="group p-[3px] cursor-pointer"
                                title={tooltip}
                                onPointerEnter={() => {
                                  setHoveredActivityKey(
                                    item.key,
                                  );
                                }}
                                onPointerLeave={() => {
                                  setHoveredActivityKey(
                                    null,
                                  );
                                }}
                              >
                                <div
                                  className={`w-full shrink-0 aspect-square max-w-4 max-h-4 rounded-full transition-colors duration-150 ease-out shadow-[inset_0_0_0_1px_rgba(0,0,0,0.15)] group-hover:shadow-[inset_0_0_0_1px_rgba(0,0,0,0.3)] ${activityDotClass(
                                    item
                                      .strongestEvent
                                      ?.type,
                                  )}`}
                                />
                              </div>
                            );
                          },
                        )}
                      </div>
                    </div>

                    {/* ALL CONTENT CONTINUES IN SAME ONE COLUMN */}
                    <ContentSection title="Why Bantico selected this person">
                      {whyTheyMatch}
                    </ContentSection>

                    <ContentSection title="Buying signal">
                      {buyingSignal}
                    </ContentSection>

                    {isLinkedIn && linkedInRoleLine ? (
                      <ContentSection title="Current role">
                        {linkedInRoleLine}
                      </ContentSection>
                    ) : null}

                    {isLinkedIn && lead.location ? (
                      <ContentSection title="Location">
                        {lead.location}
                      </ContentSection>
                    ) : null}

                    {isLinkedIn && linkedInAbout ? (
                      <ContentSection title="About">
                        {linkedInAbout}
                      </ContentSection>
                    ) : null}

                    {isLinkedIn && linkedInExperience.length ? (
                      <div className="w-full flex flex-col gap-2">
                        <h6 className="text-sm font-medium text-[#181925]">
                          Experience
                        </h6>

                        <div className="w-full flex flex-col gap-4">
                          {linkedInExperience.slice(0, 4).map(
                            (item, index) => {
                              const position =
                                String(
                                  item.position ||
                                    item.title ||
                                    item.role ||
                                    "",
                                ).trim();

                              const company =
                                String(
                                  item.company ||
                                    item.companyName ||
                                    "",
                                ).trim();

                              const location =
                                String(
                                  item.location ||
                                    "",
                                ).trim();

                              if (!position && !company && !location) {
                                return null;
                              }

                              return (
                                <div
                                  key={`${company}-${position}-${index}`}
                                  className="flex flex-col gap-0.5"
                                >
                                  {position ? (
                                    <p className="text-sm font-medium text-[#575757]">
                                      {position}
                                    </p>
                                  ) : null}

                                  {company ? (
                                    <p className="text-sm leading-[1.5] text-[#999]">
                                      {company}
                                    </p>
                                  ) : null}

                                  {location ? (
                                    <p className="text-xs leading-[1.5] text-[#b0b0b0]">
                                      {location}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            },
                          )}
                        </div>
                      </div>
                    ) : null}

                    {isLinkedIn && linkedInEducation.length ? (
                      <div className="w-full flex flex-col gap-2">
                        <h6 className="text-sm font-medium text-[#181925]">
                          Education
                        </h6>

                        <div className="w-full flex flex-col gap-4">
                          {linkedInEducation.slice(0, 3).map(
                            (item, index) => {
                              const school =
                                String(
                                  item.school ||
                                    item.schoolName ||
                                    "",
                                ).trim();

                              const degree =
                                String(
                                  item.degree ||
                                    item.degreeName ||
                                    "",
                                ).trim();

                              const field =
                                String(
                                  item.fieldOfStudy ||
                                    item.field ||
                                    "",
                                ).trim();

                              if (!school && !degree && !field) {
                                return null;
                              }

                              return (
                                <div
                                  key={`${school}-${index}`}
                                  className="flex flex-col gap-0.5"
                                >
                                  {school ? (
                                    <p className="text-sm font-medium text-[#575757]">
                                      {school}
                                    </p>
                                  ) : null}

                                  {degree || field ? (
                                    <p className="text-sm leading-[1.5] text-[#999]">
                                      {[degree, field]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </p>
                                  ) : null}
                                </div>
                              );
                            },
                          )}
                        </div>
                      </div>
                    ) : null}

                    {sourceTitle || sourceUrl ? (
                      <div className="w-full flex flex-col gap-2">
                        <h6 className="text-sm font-medium text-[#181925]">
                          Source
                        </h6>

                        {sourceUrl ? (
                          <a
                            href={sourceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="group flex items-start gap-2 text-sm leading-[1.625] text-[#999] transition-colors hover:text-[#181925]"
                          >
                            <span className="min-w-0 flex-1">
                              {sourceTitle ||
                                (isLinkedIn
                                  ? "View LinkedIn source"
                                  : "View Reddit source")}
                              {!isLinkedIn && sourceSubreddit
                                ? ` · r/${sourceSubreddit}`
                                : ""}
                            </span>
                            <span className="mt-1 shrink-0 transition-transform group-hover:translate-x-0.5">
                              <SourceArrow />
                            </span>
                          </a>
                        ) : (
                          <p className="text-sm leading-[1.625] text-[#999]">
                            {sourceTitle}
                            {!isLinkedIn && sourceSubreddit
                              ? ` · r/${sourceSubreddit}`
                              : ""}
                          </p>
                        )}
                      </div>
                    ) : null}

                    <ContentSection title="Outreach message">
                      {outreachMessage}
                    </ContentSection>
                  </div>
                </div>
              </div>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}
