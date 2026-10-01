"use client";

import React, { useEffect, useMemo, useState } from "react";
import { MapPin, RefreshCw, User as UserIcon, X } from "lucide-react";
import { doc, onSnapshot } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type LinkedInKeyPerson = {
  leadId: string; displayName?: string; jobTitle?: string; companyName?: string; linkedinProfileUrl?: string; avatarUrl?: string; matchScore?: number; whyTheyMatch?: string;
};

type LeadLike = {
  id: string;
  username: string;
  displayName?: string;
  avatarUrl?: string;
  profileUrl?: string;
  platform?: string;

  headline?: string;
  location?: string;
  linkedinProfileUrl?: string;
  firstName?: string;
  lastName?: string;
  summary?: string;
  about?: string;
  jobTitle?: string;
  companyName?: string;
  workExperience?: Array<Record<string, unknown>>;
  education?: Array<Record<string, unknown>>;

  imported?: boolean;
  importedSource?: string;
  importListName?: string;
  priorContacted?: boolean;
  facilityName?: string;
  address?: string;
  emailAddress?: string;
  website?: string;
  phoneNumber?: string;
  importedData?: Record<string, string>;
  keyPeople?: LinkedInKeyPerson[];
  keyPeopleCount?: number;
  keyPeopleEnrichmentStatus?: string;
  keyPersonForLeadId?: string;
  sourceFacilityName?: string;
  enrichmentType?: string;

  lastActivityAt: number;
  foundAtMs: number;
  messageCount: number;
  stage: string;
  outreachStatus: string;
  campaignId?: string;
  matchScore: number;
  whyTheyMatch?: string;
  buyingSignal?: string;
  sourceText?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  outreachMessage?: string;
  interactionEvents?: Array<{
    atMs: number;
    type: string;
    label: string;
  }>;
};

type Props = {
  open: boolean;
  onClose: () => void;
  lead: LeadLike | null;
  campaignName?: string;
};

function cleanText(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function timeAgo(value: number) {
  if (!value) return "";
  const diff = Math.max(0, Date.now() - value);
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;

  return `${Math.floor(hours / 24)}d`;
}

function initials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join("") || "?"
  );
}


type LinkedInStepState = {
  requestSent: boolean;
  accepted: boolean;
  messageSent: boolean;
};

function linkedInStepState(lead: LeadLike): LinkedInStepState {
  const status = cleanText(lead.outreachStatus).toLowerCase();
  const stage = cleanText(lead.stage).toLowerCase();

  const messageSent =
    ["sent", "message_sent", "dm_sent", "replied", "interested", "qualified", "meeting", "booked"].includes(status) ||
    ["sent", "replied", "qualified", "interested", "meeting"].includes(stage);

  const accepted =
    messageSent ||
    /accepted|connected|connection_accepted|ready_to_message/.test(status);

  const requestSent =
    accepted ||
    /request|invite|invitation|pending|requested/.test(status) ||
    stage === "request sent" ||
    stage === "already contacted";

  return { requestSent, accepted, messageSent };
}

function LinkedInMark() {
  return (
    <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-[2px] bg-[#0A66C2] text-[9px] font-[700] leading-none text-white">
      in
    </span>
  );
}

function RedditMark() {
  return (
    <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-[#FF4500] text-[9px] font-[700] leading-none text-white">
      r
    </span>
  );
}

function XMark() {
  return (
    <span className="inline-flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-black text-[9px] font-[700] leading-none text-white">
      X
    </span>
  );
}

function ArrowIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden="true"
      className="h-[13px] w-[13px]"
      fill="none"
    >
      <path
        d="M3 8h9M8.5 4.5 12 8l-3.5 3.5"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ActivityDots({
  events,
}: {
  events: LeadLike["interactionEvents"];
}) {
  const eventCount = Math.max(0, events?.length || 0);

  return (
    <div className="mt-3 grid grid-cols-[repeat(22,10px)] gap-x-[6px] gap-y-[6px]">
      {Array.from({ length: 88 }).map((_, index) => (
        <span
          key={index}
          title={index < eventCount ? events?.[index]?.label : undefined}
          className={[
            "h-[10px] w-[10px] rounded-full border",
            index < eventCount
              ? "border-[#8bd7b3] bg-[#dff7eb]"
              : "border-black/[0.14] bg-white",
          ].join(" ")}
        />
      ))}
    </div>
  );
}

function DetailSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="mt-7">
      <h3 className="m-0 text-[13px] font-[600] leading-[18px] text-black/82">
        {title}
      </h3>

      <div className="mt-2 text-[12px] leading-[20px] text-black/48">
        {children}
      </div>
    </section>
  );
}

export default function LeadDecisionPanel({
  open,
  onClose,
  lead,
  campaignName,
}: Props) {
  const isLinkedIn =
    cleanText(lead?.platform).toLowerCase() === "linkedin";

  const isX =
    cleanText(lead?.platform).toLowerCase() === "x";

  const isImported =
    cleanText(lead?.platform).toLowerCase() === "imported" ||
    lead?.imported === true;

  const { organisationId, workspaceId } = useWorkspace();

  // Read this lead's message live from Firestore, so a freshly generated
  // message shows up immediately (the list itself only refreshes every 30s).
  const [liveMessage, setLiveMessage] = useState<string | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [regenerateError, setRegenerateError] = useState("");

  const leadId = lead?.id || "";

  useEffect(() => {
    setLiveMessage(null);
    setRegenerateError("");

    if (!open || !leadId || !organisationId || !workspaceId) return;

    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId),
      (snapshot) => {
        const value = snapshot.data()?.outreachMessage;
        setLiveMessage(typeof value === "string" ? value.trim() : "");
      },
      () => setLiveMessage(null),
    );
  }, [open, leadId, organisationId, workspaceId]);

  const regenerateMessage = async () => {
    if (!leadId || !organisationId || !workspaceId || regenerating) return;

    setRegenerating(true);
    setRegenerateError("");

    try {
      const isRedditLead =
        !isLinkedIn && !isX && !isImported;

      // Reddit openers are written by the Reddit backend (same rules as the
      // sender). LinkedIn / X stay on the LinkedIn message writer.
      const refresh = httpsCallable<
        { organisationId: string; workspaceId: string; leadIds: string[]; force: boolean },
        { warnings?: string[] }
      >(
        getFunctions(auth.app, isRedditLead ? "europe-west1" : "europe-west3"),
        isRedditLead ? "refreshRedditLeadOutreachMessages" : "refreshLeadOutreachMessages",
        { timeout: 130_000 },
      );

      const { data } = await refresh({
        organisationId,
        workspaceId,
        leadIds: [leadId],
        force: true,
      });

      if (data?.warnings?.length) {
        setRegenerateError(data.warnings.join(" · "));
      }
    } catch (error) {
      setRegenerateError(
        error instanceof Error ? error.message : "Could not regenerate the message.",
      );
    } finally {
      setRegenerating(false);
    }
  };

  const displayName = useMemo(() => {
    if (!lead) return "";

    if (isLinkedIn || isX || isImported) {
      return (
        cleanText(lead.displayName) ||
        [cleanText(lead.firstName), cleanText(lead.lastName)]
          .filter(Boolean)
          .join(" ") ||
        cleanText(lead.facilityName) ||
        cleanText(lead.username) ||
        (isImported
          ? "Imported prospect"
          : isX
            ? "X prospect"
            : "LinkedIn prospect")
      );
    }

    const username = cleanText(lead.username).replace(/^u\//i, "");
    return username ? `u/${username}` : "Reddit user";
  }, [lead, isLinkedIn, isX, isImported]);

  if (!open || !lead) return null;

  const profileUrl = isLinkedIn
    ? lead.linkedinProfileUrl || lead.profileUrl
    : isImported
      ? lead.website || lead.profileUrl
      : lead.profileUrl;

  const activityTime = lead.lastActivityAt || lead.foundAtMs;

  const about =
    cleanText(lead.about) ||
    cleanText(lead.summary);

  const roleLine =
    [cleanText(lead.jobTitle), cleanText(lead.companyName)]
      .filter(Boolean)
      .join(" at ") ||
    cleanText(lead.headline);

  const linkedInSteps = isLinkedIn
    ? linkedInStepState(lead)
    : { requestSent: false, accepted: false, messageSent: false };

  // Step-2 text is generated per customer in the backend (workspace template
  // or Knowledge) and stored on the lead as outreachMessage.
  const currentMessage =
    liveMessage !== null ? liveMessage : cleanText(lead.outreachMessage);

  const linkedInMessagePreview = isLinkedIn ? currentMessage : "";

  const dmPreview = !isLinkedIn && !isImported ? currentMessage : "";

  const regenerateControls = (
    <div className="mt-2 flex items-center justify-between gap-3">
      <button
        type="button"
        onClick={() => void regenerateMessage()}
        disabled={regenerating}
        className="inline-flex h-[26px] items-center gap-1.5 rounded-[6px] border border-black/[0.10] bg-white px-2.5 text-[11px] font-[500] text-black/60 transition hover:bg-black/[0.025] disabled:opacity-50"
      >
        <RefreshCw
          className={`h-[12px] w-[12px] ${regenerating ? "animate-spin" : ""}`}
          strokeWidth={1.7}
        />
        {regenerating ? "Writing…" : "Regenerate"}
      </button>
      {regenerateError ? (
        <span className="min-w-0 truncate text-[10px] text-[#c84a4a]" title={regenerateError}>
          {regenerateError}
        </span>
      ) : null}
    </div>
  );

  const dmSent = (() => {
    const status = cleanText(lead.outreachStatus).toLowerCase();
    const stage = cleanText(lead.stage).toLowerCase();
    return (
      (!/^not[_ ]/.test(status) &&
        /sent|delivered|success|completed|replied|interested|qualified|meeting|booked/.test(status)) ||
      ["sent", "replied", "qualified", "interested", "meeting"].includes(stage)
    );
  })();

  const experience = Array.isArray(lead.workExperience)
    ? lead.workExperience
    : [];

  const education = Array.isArray(lead.education)
    ? lead.education
    : [];

  return (
    <div className="fixed inset-0 z-[100] pointer-events-none">
      <div
        className="absolute inset-0 bg-black/[0.02] pointer-events-auto"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside className="pointer-events-auto absolute right-0 top-0 flex h-full w-full max-w-[416px] flex-col border-l border-black/[0.08] bg-white shadow-[-18px_0_40px_rgba(0,0,0,0.04)]">
        <header className="flex h-[64px] shrink-0 items-center justify-between border-b border-black/[0.07] px-5">
          <div className="text-[15px] font-[500] leading-5 text-black/80">
            Lead details
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-[36px] items-center justify-center rounded-[9px] border border-black/[0.10] bg-white px-4 text-[13px] font-[500] text-black/65 transition hover:bg-black/[0.025]"
            >
              Close
            </button>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-transparent text-black/38 transition hover:bg-black/[0.035] hover:text-black/65"
              aria-label="Close lead details"
            >
              <X className="h-[15px] w-[15px]" strokeWidth={1.55} />
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-10 pt-5">
          <section>
            <div className="flex items-start gap-3">
              {lead.avatarUrl ? (
                <img
                  src={lead.avatarUrl}
                  alt={displayName}
                  className="h-[54px] w-[54px] shrink-0 rounded-full border border-black/[0.06] object-cover"
                  referrerPolicy="no-referrer"
                />
              ) : isLinkedIn || isX ? (
                <div className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-black/[0.035] text-black/40">
                  <UserIcon
                    className="h-5 w-5"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </div>
              ) : (
                <div className="flex h-[54px] w-[54px] shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[#EEF5FC] text-[15px] font-[600] text-[#0A66C2]">
                  {initials(displayName)}
                </div>
              )}

              <div className="min-w-0 flex-1 pt-[1px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h2 className="m-0 truncate text-[15px] font-[600] leading-[20px] text-black/85">
                    {displayName}
                  </h2>

                  {isLinkedIn ? (
                    <LinkedInMark />
                  ) : isX ? (
                    <XMark />
                  ) : isImported ? (
                    <span className="inline-flex h-[15px] items-center justify-center rounded-[3px] border border-black/[0.10] bg-white px-1 text-[8px] font-[700] leading-none text-black/45">
                      IMP
                    </span>
                  ) : (
                    <RedditMark />
                  )}
                </div>

                {(isLinkedIn || isX) && (lead.headline || roleLine) ? (
                  <p className="mt-[3px] line-clamp-2 text-[12px] leading-[17px] text-black/50">
                    {lead.headline || roleLine}
                  </p>
                ) : null}

                <div className="mt-[7px] flex items-center gap-1.5 text-[11px] leading-4 text-black/38">
                  <span className="h-[8px] w-[8px] rounded-full border border-black/[0.17] bg-white" />
                  <span>{timeAgo(activityTime)}</span>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-2">
              {profileUrl ? (
                <a
                  href={profileUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-black/[0.10] bg-white px-3 text-[12px] font-[500] text-black/60 transition hover:bg-black/[0.025]"
                >
                  <ArrowIcon />
                  {isLinkedIn
                    ? "Open LinkedIn"
                    : isX
                      ? "Open X"
                      : isImported
                        ? "Open website"
                        : "Open profile"}
                </a>
              ) : null}

              {lead.sourceUrl && lead.sourceUrl !== profileUrl ? (
                <a
                  href={lead.sourceUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-[30px] items-center gap-1.5 rounded-full border border-black/[0.10] bg-white px-3 text-[12px] font-[500] text-black/60 transition hover:bg-black/[0.025]"
                >
                  <ArrowIcon />
                  {isLinkedIn
                    ? "Open source"
                    : isX
                      ? "Open X post"
                      : "Open post"}
                </a>
              ) : null}
            </div>
          </section>

          {(isLinkedIn || isX) && (lead.location || roleLine) ? (
            <section className="mt-5 border-t border-black/[0.06] pt-5">
              {roleLine ? (
                <div className="text-[12px] leading-[19px] text-black/55">
                  {roleLine}
                </div>
              ) : null}

              {lead.location ? (
                <div className="mt-3 flex items-center gap-2 text-[12px] leading-[18px] text-black/42">
                  <MapPin className="h-[14px] w-[14px]" strokeWidth={1.5} />
                  <span>{lead.location}</span>
                </div>
              ) : null}
            </section>
          ) : null}

          <section className="mt-5 grid grid-cols-3 gap-4 border-t border-black/[0.06] pt-5">
            <div>
              <div className="text-[12px] font-[600] leading-[17px] text-black/78">
                Match score
              </div>
              <div className="mt-[2px] text-[12px] leading-[17px] text-black/48">
                {Math.round(lead.matchScore || 0)}/100
              </div>
            </div>

            <div>
              <div className="text-[12px] font-[600] leading-[17px] text-black/78">
                Status
              </div>
              <div className="mt-[2px] text-[12px] leading-[17px] text-black/48">
                {lead.stage || "Not sent"}
              </div>
            </div>

            <div>
              <div className="text-[12px] font-[600] leading-[17px] text-black/78">
                Campaign
              </div>
              <div className="mt-[2px] truncate text-[12px] leading-[17px] text-black/48">
                {campaignName || "—"}
              </div>
            </div>
          </section>

          {isLinkedIn ? (
            <section className="mt-5 border-t border-black/[0.06] pt-5">
              <div>
                <h3 className="m-0 text-[13px] font-[600] leading-[18px] text-black/82">
                  Outreach
                </h3>
                <p className="mt-1 text-[11px] leading-[16px] text-black/40">
                  Connection request first · the message only goes out after they accept
                </p>
              </div>

              <div className="mt-3 rounded-[12px] border border-black/[0.07] bg-[#f7f9fb] p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-black/[0.06] text-[10px] font-[700] text-black/55">
                      1
                    </span>
                    <span className="text-[12px] font-[600] text-black/72">
                      Connection request
                    </span>
                  </div>

                  <span
                    className={[
                      "inline-flex shrink-0 items-center rounded-full border px-2 py-1 text-[10px] font-[600]",
                      linkedInSteps.accepted
                        ? "border-[#1f9d63]/20 bg-[#1f9d63]/[0.08] text-[#1f9d63]"
                        : linkedInSteps.requestSent
                          ? "border-[#b7791f]/20 bg-[#b7791f]/[0.08] text-[#b7791f]"
                          : "border-[#0A66C2]/15 bg-[#0A66C2]/[0.06] text-[#0A66C2]",
                    ].join(" ")}
                  >
                    {linkedInSteps.accepted
                      ? "Accepted"
                      : linkedInSteps.requestSent
                        ? "Pending"
                        : cleanText(lead.stage).toLowerCase() === "queued"
                          ? "Queued"
                          : "Not sent yet"}
                  </span>
                </div>

                <p className="mt-2 text-[11px] leading-[16px] text-black/45">
                  Sent without a note from the connected LinkedIn account.
                </p>
              </div>

              <div className="mt-2 rounded-[12px] border border-black/[0.07] bg-[#f7f9fb] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-black/[0.06] text-[10px] font-[700] text-black/55">
                      2
                    </span>
                    <span className="text-[12px] font-[600] text-black/72">
                      Message after they accept
                    </span>
                  </div>

                  <span
                    className={[
                      "inline-flex shrink-0 items-center rounded-full border px-2 py-1 text-[10px] font-[600]",
                      linkedInSteps.messageSent
                        ? "border-[#1f9d63]/20 bg-[#1f9d63]/[0.08] text-[#1f9d63]"
                        : linkedInSteps.accepted
                          ? "border-[#0A66C2]/15 bg-[#0A66C2]/[0.06] text-[#0A66C2]"
                          : "border-black/[0.10] bg-white text-black/40",
                    ].join(" ")}
                  >
                    {linkedInSteps.messageSent
                      ? "Sent"
                      : linkedInSteps.accepted
                        ? "Ready to send"
                        : "Waits for acceptance"}
                  </span>
                </div>

                <div className="whitespace-pre-line rounded-[10px] border border-black/[0.06] bg-white px-3.5 py-3 text-[12px] leading-[19px] text-black/70 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {linkedInMessagePreview || (
                    <span className="text-black/40">
                      No message yet. Click Regenerate.
                    </span>
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between text-[10px] leading-4 text-black/32">
                  <span>1 message maximum for this lead</span>
                  <span>{linkedInMessagePreview.length} characters</span>
                </div>

                {!linkedInSteps.messageSent ? regenerateControls : null}
              </div>
            </section>
          ) : null}

          {!isLinkedIn && !isImported ? (
            <section className="mt-5 border-t border-black/[0.06] pt-5">
              <div>
                <h3 className="m-0 text-[13px] font-[600] leading-[18px] text-black/82">
                  Outreach
                </h3>
                <p className="mt-1 text-[11px] leading-[16px] text-black/40">
                  Direct message on {isX ? "X" : "Reddit"} · no connection request needed
                </p>
              </div>

              <div className="mt-3 rounded-[12px] border border-black/[0.07] bg-[#f7f9fb] p-3.5">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {isX ? <XMark /> : <RedditMark />}
                    <span className="text-[12px] font-[600] text-black/72">
                      First message
                    </span>
                  </div>

                  <span
                    className={[
                      "inline-flex shrink-0 items-center rounded-full border px-2 py-1 text-[10px] font-[600]",
                      dmSent
                        ? "border-[#1f9d63]/20 bg-[#1f9d63]/[0.08] text-[#1f9d63]"
                        : "border-black/[0.10] bg-white text-black/40",
                    ].join(" ")}
                  >
                    {dmSent ? "Sent" : "Not sent yet"}
                  </span>
                </div>

                <div className="whitespace-pre-line rounded-[10px] border border-black/[0.06] bg-white px-3.5 py-3 text-[12px] leading-[19px] text-black/70 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {dmPreview || (
                    <span className="text-black/40">
                      No message yet. Click Regenerate.
                    </span>
                  )}
                </div>

                <div className="mt-2 flex items-center justify-between text-[10px] leading-4 text-black/32">
                  <span>1 message maximum for this lead</span>
                  <span>{dmPreview.length} characters</span>
                </div>

                {!dmSent ? regenerateControls : null}
              </div>
            </section>
          ) : null}

          {isImported ? (
            <DetailSection title="Imported prospect data">
              <div className="overflow-hidden rounded-[8px] border border-black/[0.07] bg-white">
                {[
                  ["Facility", lead.facilityName || lead.companyName],
                  ["Address", lead.address || lead.location],
                  ["Email", lead.emailAddress],
                  ["Website", lead.website],
                  ["Phone", lead.phoneNumber],
                  ["List", lead.importListName],
                  [
                    "Previously contacted",
                    lead.priorContacted === true
                      ? "Yes"
                      : lead.priorContacted === false
                        ? "No"
                        : "",
                  ],
                  ["Imported from", lead.importedSource],
                ]
                  .filter((entry) => cleanText(entry[1]))
                  .map(([label, value], index) => (
                    <div
                      key={`${label}-${index}`}
                      className="grid grid-cols-[128px_minmax(0,1fr)] gap-3 border-b border-black/[0.06] px-3 py-2.5 last:border-b-0"
                    >
                      <div className="text-[11px] font-[600] leading-[17px] text-black/45">
                        {label}
                      </div>

                      <div className="min-w-0 break-words text-[12px] leading-[17px] text-black/68">
                        {String(value)}
                      </div>
                    </div>
                  ))}
              </div>

              {lead.importedData &&
              Object.keys(lead.importedData).length ? (
                <div className="mt-4">
                  <div className="mb-2 text-[11px] font-[600] leading-[16px] text-black/45">
                    Original row
                  </div>

                  <div className="overflow-hidden rounded-[8px] border border-black/[0.07] bg-[#fafafa]">
                    {Object.entries(
                      lead.importedData,
                    ).map(([label, value]) => (
                      <div
                        key={label}
                        className="grid grid-cols-[128px_minmax(0,1fr)] gap-3 border-b border-black/[0.06] px-3 py-2 last:border-b-0"
                      >
                        <div className="break-words text-[10px] font-[600] leading-[15px] text-black/40">
                          {label}
                        </div>

                        <div className="min-w-0 break-words text-[11px] leading-[16px] text-black/60">
                          {value || "—"}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </DetailSection>
          ) : null}

          {isImported ? (
            <DetailSection title={`Key people${lead.keyPeopleCount ? ` · ${lead.keyPeopleCount}` : ""}`}>
              {lead.keyPeople?.length ? (
                <div className="space-y-2">
                  {lead.keyPeople.map((person) => (
                    <a key={person.leadId} href={person.linkedinProfileUrl || undefined} target={person.linkedinProfileUrl ? "_blank" : undefined} rel={person.linkedinProfileUrl ? "noreferrer" : undefined} className="flex items-center gap-3 rounded-[8px] border border-black/[0.06] bg-white px-3 py-2.5 no-underline transition hover:bg-black/[0.018]">
                      {person.avatarUrl ? <img src={person.avatarUrl} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" /> : <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-black/[0.045] text-[10px] font-[600] text-black/45">{initials(person.displayName || "LinkedIn")}</span>}
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5"><span className="truncate text-[12px] font-[600] leading-[17px] text-black/72">{person.displayName || "LinkedIn contact"}</span><LinkedInMark /></span>
                        <span className="mt-[1px] block truncate text-[11px] leading-[16px] text-black/42">{[person.jobTitle, person.companyName].filter(Boolean).join(" · ") || "Decision maker"}</span>
                      </span>
                      {typeof person.matchScore === "number" ? <span className="text-[10px] font-[600] text-black/34">{Math.round(person.matchScore)}</span> : null}
                    </a>
                  ))}
                </div>
              ) : <div className="text-[12px] leading-[18px] text-black/42">{lead.keyPeopleEnrichmentStatus === "no_match" ? "LinkedIn was searched, but no matching decision maker was found yet." : "Run LinkedIn lead discovery to find the best people to message at this organisation."}</div>}
            </DetailSection>
          ) : null}

          {isLinkedIn && lead.sourceFacilityName ? (
            <DetailSection title="Enriched from imported lead">
              <div className="text-[12px] leading-[19px] text-black/55">Key person for <span className="font-[600] text-black/70">{lead.sourceFacilityName}</span>.</div>
            </DetailSection>
          ) : null}

          <section className="mt-7">
            <h3 className="m-0 text-[13px] font-[600] leading-[18px] text-black/82">
              Activity
            </h3>

            <div className="mt-[2px] text-[11px] leading-[16px] text-black/42">
              {lead.interactionEvents?.length || 0}{" "}
              {(lead.interactionEvents?.length || 0) === 1 ? "event" : "events"} in the last 90 days
            </div>

            <ActivityDots events={lead.interactionEvents} />
          </section>

          {lead.whyTheyMatch ? (
            <DetailSection title="Why Bantico selected this person">
              {lead.whyTheyMatch}
            </DetailSection>
          ) : null}

          {lead.buyingSignal ? (
            <DetailSection title="Buying signal">
              {lead.buyingSignal}
            </DetailSection>
          ) : null}

          {(isLinkedIn || isX) && about ? (
            <DetailSection title="About">
              <p className="m-0 whitespace-pre-line">{about}</p>
            </DetailSection>
          ) : null}

          {isLinkedIn && experience.length ? (
            <DetailSection title="Experience">
              <div className="space-y-4">
                {experience.slice(0, 4).map((item, index) => {
                  const position =
                    cleanText(item.position) ||
                    cleanText(item.title) ||
                    cleanText(item.role);

                  const company =
                    cleanText(item.company) ||
                    cleanText(item.companyName);

                  const location =
                    cleanText(item.location);

                  if (!position && !company && !location) {
                    return null;
                  }

                  return (
                    <div key={`${company}-${position}-${index}`}>
                      {position ? (
                        <div className="text-[12px] font-[600] leading-[18px] text-black/68">
                          {position}
                        </div>
                      ) : null}

                      {company ? (
                        <div className="mt-[1px] text-[12px] leading-[18px] text-black/50">
                          {company}
                        </div>
                      ) : null}

                      {location ? (
                        <div className="mt-[1px] text-[11px] leading-[17px] text-black/38">
                          {location}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </DetailSection>
          ) : null}

          {isLinkedIn && education.length ? (
            <DetailSection title="Education">
              <div className="space-y-4">
                {education.slice(0, 3).map((item, index) => {
                  const school =
                    cleanText(item.school) ||
                    cleanText(item.schoolName);

                  const degree =
                    cleanText(item.degree) ||
                    cleanText(item.degreeName);

                  const field =
                    cleanText(item.fieldOfStudy) ||
                    cleanText(item.field);

                  if (!school && !degree && !field) {
                    return null;
                  }

                  return (
                    <div key={`${school}-${index}`}>
                      {school ? (
                        <div className="text-[12px] font-[600] leading-[18px] text-black/68">
                          {school}
                        </div>
                      ) : null}

                      {[degree, field].filter(Boolean).length ? (
                        <div className="mt-[1px] text-[12px] leading-[18px] text-black/50">
                          {[degree, field].filter(Boolean).join(" · ")}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </DetailSection>
          ) : null}

          {lead.sourceText || lead.sourceTitle ? (
            <DetailSection title="Source">
              <div className="flex items-start justify-between gap-3">
                <span>{lead.sourceText || lead.sourceTitle}</span>

                {lead.sourceUrl ? (
                  <a
                    href={lead.sourceUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="mt-[3px] shrink-0 text-black/50 transition hover:text-black/75"
                    aria-label="Open source"
                  >
                    <ArrowIcon />
                  </a>
                ) : null}
              </div>
            </DetailSection>
          ) : null}

          {isImported ? (
            <DetailSection title="Outreach message">
              <p className="m-0 whitespace-pre-line">
                {lead.outreachMessage || "No outreach message stored yet."}
              </p>
            </DetailSection>
          ) : null}
        </div>
      </aside>
    </div>
  );
}