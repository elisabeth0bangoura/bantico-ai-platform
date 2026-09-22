"use client";

import React, { useMemo } from "react";
import { MapPin, User as UserIcon, X } from "lucide-react";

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
  currentRole?: Record<string, unknown>;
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


function buildLinkedInOpenerPreview(lead: LeadLike) {
  const firstName =
    cleanText(lead.firstName) ||
    cleanText(lead.displayName).split(/\s+/)[0] ||
    "there";

  const jobTitle = cleanText(lead.jobTitle);
  const companyName =
    cleanText(lead.companyName) ||
    cleanText(lead.sourceFacilityName) ||
    cleanText(lead.facilityName);

  const context = `${jobTitle} ${companyName}`.toLowerCase();

  if (/admissions?|enrollment|enrolment/.test(context)) {
    const roleContext = jobTitle
      ? `you handle ${jobTitle.toLowerCase()}${companyName ? ` at ${companyName}` : ""}`
      : companyName
        ? `you’re with ${companyName}`
        : "you work in admissions";

    return `Hi ${firstName}, noticed ${roleContext}. Quick question: how are you currently scheduling prospective-family tours?`;
  }

  if (/preschool|pre-school|childcare|child care|daycare|day care|montessori|early childhood|early learning|nursery/.test(context)) {
    const roleContext = jobTitle && companyName
      ? `you’re the ${jobTitle} at ${companyName}`
      : companyName
        ? `you’re with ${companyName}`
        : jobTitle
          ? `you’re a ${jobTitle}`
          : "you work with a preschool";

    return `Hi ${firstName}, saw ${roleContext}. Quick question: how are you currently handling prospective-family tour bookings?`;
  }

  if (jobTitle && companyName) {
    return `Hi ${firstName}, saw you’re the ${jobTitle} at ${companyName}. Quick question: how are you currently handling school tour bookings?`;
  }

  if (companyName) {
    return `Hi ${firstName}, came across ${companyName}. Quick question: how are you currently handling prospective-family tour bookings?`;
  }

  return `Hi ${firstName}, quick question: how are you currently handling prospective-family tour bookings?`;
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

  const isImported =
    cleanText(lead?.platform).toLowerCase() === "imported" ||
    lead?.imported === true;

  const displayName = useMemo(() => {
    if (!lead) return "";

    if (isLinkedIn || isImported) {
      return (
        cleanText(lead.displayName) ||
        [cleanText(lead.firstName), cleanText(lead.lastName)]
          .filter(Boolean)
          .join(" ") ||
        cleanText(lead.facilityName) ||
        cleanText(lead.username) ||
        (isImported
          ? "Imported prospect"
          : "LinkedIn prospect")
      );
    }

    const username = cleanText(lead.username).replace(/^u\//i, "");
    return username ? `u/${username}` : "Reddit user";
  }, [lead, isLinkedIn, isImported]);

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

  const experience = Array.isArray(
    lead.workExperience,
  )
    ? lead.workExperience
    : [];

  const currentRole =
    lead.currentRole &&
    typeof lead.currentRole === "object" &&
    !Array.isArray(lead.currentRole)
      ? lead.currentRole
      : experience[0] || {};

  const currentRoleTitle =
    cleanText(lead.jobTitle) ||
    cleanText(currentRole.position) ||
    cleanText(currentRole.title) ||
    cleanText(currentRole.role);

  const currentRoleCompany =
    cleanText(lead.companyName) ||
    cleanText(currentRole.company) ||
    cleanText(currentRole.companyName);

  const roleLine =
    [currentRoleTitle, currentRoleCompany]
      .filter(Boolean)
      .join(" at ");

  const headlineLine =
    cleanText(lead.headline);

  const linkedInMessagePreview = isLinkedIn
    ? (
        cleanText(lead.outreachMessage)
          .replace(/\s*[—–]\s*/g, ", ") ||
        buildLinkedInOpenerPreview(lead)
      )
    : "";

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
              ) : isLinkedIn ? (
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
                  ) : isImported ? (
                    <span className="inline-flex h-[15px] items-center justify-center rounded-[3px] border border-black/[0.10] bg-white px-1 text-[8px] font-[700] leading-none text-black/45">
                      IMP
                    </span>
                  ) : (
                    <RedditMark />
                  )}
                </div>

                {isLinkedIn && roleLine ? (
                  <p className="mt-[3px] line-clamp-2 text-[12px] font-[500] leading-[17px] text-black/55">
                    {roleLine}
                  </p>
                ) : null}

                {isLinkedIn &&
                headlineLine &&
                headlineLine !== roleLine ? (
                  <p className="mt-[2px] line-clamp-2 text-[11px] leading-[16px] text-black/38">
                    {headlineLine}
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
                  {isLinkedIn ? "Open source" : "Open post"}
                </a>
              ) : null}
            </div>
          </section>

          {isLinkedIn && (lead.location || roleLine) ? (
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
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="m-0 text-[13px] font-[600] leading-[18px] text-black/82">
                    Message preview
                  </h3>
                  <p className="mt-1 text-[11px] leading-[16px] text-black/40">
                    First-touch opener only · replies and follow-ups stay manual
                  </p>
                </div>

                <span className="inline-flex shrink-0 items-center rounded-full border border-[#0A66C2]/15 bg-[#0A66C2]/[0.06] px-2 py-1 text-[10px] font-[600] text-[#0A66C2]">
                  Not sent yet
                </span>
              </div>

              <div className="mt-3 rounded-[12px] border border-black/[0.07] bg-[#f7f9fb] p-3.5">
                <div className="mb-2 flex items-center gap-2">
                  <LinkedInMark />
                  <span className="text-[10px] font-[600] uppercase tracking-[0.08em] text-black/32">
                    From connected LinkedIn account
                  </span>
                </div>

                <div className="rounded-[10px] border border-black/[0.06] bg-white px-3.5 py-3 text-[12px] leading-[19px] text-black/70 shadow-[0_1px_2px_rgba(0,0,0,0.02)]">
                  {linkedInMessagePreview}
                </div>

                <div className="mt-2 flex items-center justify-between text-[10px] leading-4 text-black/32">
                  <span>1 message maximum for this lead</span>
                  <span>{linkedInMessagePreview.length} characters</span>
                </div>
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

          {isLinkedIn && about ? (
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

          {!isLinkedIn ? (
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
