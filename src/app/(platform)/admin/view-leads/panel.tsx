"use client";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Building2, MapPin, RefreshCw, User as UserIcon, X } from "lucide-react";
import { deleteDoc, doc, onSnapshot, serverTimestamp, updateDoc } from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";
import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";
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
  linkedinPublicIdentifier?: string;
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
  reviewRequired?: boolean;
  qualificationReason?: string;
  campaignId?: string;
  matchScore: number;
  whyTheyMatch?: string;
  buyingSignal?: string;
  sourceText?: string;
  sourceTitle?: string;
  sourceUrl?: string;
  outreachMessage?: string;
  linkedinConnectionNoteMode?: "with_note" | "without_note";
  linkedinConnectionNoteSent?: string;
  linkedinConnectionRequestNote?: string;
  linkedinInviteSentAtMs?: number;
  linkedinRequestQueued?: boolean;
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
  inviteMode?: "with_note" | "without_note";
};
const EXIT_MS = 260;

// Floating-sheet animation (OutSales panel style): springs in from the right
// over a blurred white backdrop, slides back out on close. Pure CSS.
const PANEL_CSS = `
@keyframes bnt-panel-in {
  0%   { transform: translateX(104%); opacity: 0; }
  62%  { transform: translateX(-0.9%); opacity: 1; }
  82%  { transform: translateX(0.25%); }
  100% { transform: translateX(0); opacity: 1; }
}
@keyframes bnt-panel-out {
  from { transform: translateX(0); opacity: 1; }
  to   { transform: translateX(104%); opacity: 0; }
}
@keyframes bnt-fade-in  { from { opacity: 0; } to { opacity: 1; } }
@keyframes bnt-fade-out { from { opacity: 1; } to { opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .bnt-lead-sheet, .bnt-lead-backdrop { animation-duration: 1ms !important; }
}
`;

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

function linkedInPublicIdentifierFromUrl(value?: string) {
  const cleaned = String(value || "").trim();
  if (!cleaned) return "";

  const match = cleaned.match(/linkedin\.com\/in\/([^/?#]+)/i);
  return match ? decodeURIComponent(match[1]).trim() : "";
}

function linkedInAvatarFallback(lead: LeadLike) {
  const identifier =
    cleanText(lead.linkedinPublicIdentifier) ||
    linkedInPublicIdentifierFromUrl(
      lead.linkedinProfileUrl || lead.profileUrl,
    );

  if (!identifier) return "";

  return `https://unavatar.io/linkedin/user:${encodeURIComponent(identifier)}?fallback=false`;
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
    /(?:request_sent|connection_request_sent|invite_sent|invitation_sent|already_pending|connection_pending|request_pending|requested)/.test(status) ||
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
const ACTIVITY_DAYS = 88; // 4 rows × 22 dots, one dot per day, today = last dot

function startOfDay(ms: number) {
  const date = new Date(ms);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function ActivityDots({
  events,
}: {
  events: LeadLike["interactionEvents"];
}) {
  const [hoveredDay, setHoveredDay] = useState<number | null>(null);

  // Bucket events by calendar day (oldest → newest, left → right).
  const days = useMemo(() => {
    const today = startOfDay(Date.now());
    const buckets = Array.from({ length: ACTIVITY_DAYS }, (_, index) => ({
      dayMs: today - (ACTIVITY_DAYS - 1 - index) * 86_400_000,
      events: [] as NonNullable<LeadLike["interactionEvents"]>,
    }));
    const firstDay = buckets[0].dayMs;

    (events || []).forEach((event) => {
      if (!event?.atMs) return;
      const index = Math.round((startOfDay(event.atMs) - firstDay) / 86_400_000);
      if (index >= 0 && index < ACTIVITY_DAYS) buckets[index].events.push(event);
    });

    return buckets;
  }, [events]);

  const totalEvents = days.reduce((sum, day) => sum + day.events.length, 0);
  const hovered = hoveredDay !== null ? days[hoveredDay] : null;

  const summary = hovered
    ? `${new Date(hovered.dayMs).toLocaleDateString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
      })} · ${
        hovered.events.length
          ? hovered.events.map((event) => event.label).join(", ")
          : "No activity"
      }`
    : `${totalEvents} ${totalEvents === 1 ? "event" : "events"} in the last 90 days`;

  return (
    <>
      <div className="mt-[2px] min-h-[16px] truncate text-[11px] leading-[16px] text-black/42">
        {summary}
      </div>

      {/* Same 10px dots, spread across the full width. */}
      <div
        className="mt-3 grid w-full grid-cols-[repeat(22,10px)] justify-between gap-y-[6px]"
        onMouseLeave={() => setHoveredDay(null)}
      >
        {days.map((day, index) => {
          const active = day.events.length > 0;
          const isHovered = hoveredDay === index;

          return (
            <span
              key={day.dayMs}
              onMouseEnter={() => setHoveredDay(index)}
              className={[
                "h-[10px] w-[10px] cursor-default rounded-full border transition-transform duration-100",
                active
                  ? "border-[#8bd7b3] bg-[#dff7eb]"
                  : "border-black/[0.14] bg-white",
                isHovered ? "scale-[1.35] border-black/40" : "",
              ].join(" ")}
            />
          );
        })}
      </div>
    </>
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
    <section className="mt-8 border-t border-[#eeeeee] pt-8">
      <h3 className="m-0 text-[18px] font-[700] leading-[24px] tracking-[-0.01em] text-black">
        {title}
      </h3>
      <div className="mt-3 text-[14px] leading-[22px] text-[#5e5e5e]">
        {children}
      </div>
    </section>
  );
}
export default function LeadDecisionPanel({
  open,
  onClose,
  lead: incomingLead,
  campaignName,
  inviteMode = "without_note",
}: Props) {
  // Keep the last lead so the slide-out animation still has content after
  // the page clears the selection.
  const lastLeadRef = useRef<LeadLike | null>(null);
  if (incomingLead) lastLeadRef.current = incomingLead;
  const lead = incomingLead || lastLeadRef.current;

  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setMounted(true);
      setClosing(false);
      return;
    }

    if (!mounted) return;

    setClosing(true);
    const timer = window.setTimeout(() => {
      setMounted(false);
      setClosing(false);
    }, EXIT_MS);

    return () => window.clearTimeout(timer);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const { showAdminTools } = useViewMode();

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
  const [defaultInviteTemplate, setDefaultInviteTemplate] = useState("");
  useEffect(() => {
    setDefaultInviteTemplate("");
    if (!organisationId || !workspaceId) return;
    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snapshot) => setDefaultInviteTemplate(
        cleanText(snapshot.data()?.linkedinOutreach?.connectionRequestTemplate),
      ),
    );
  }, [organisationId, workspaceId]);
  const [savedInviteNote, setSavedInviteNote] = useState<string | null>(null);
  const [inviteNoteDraft, setInviteNoteDraft] = useState<string | null>(null);
  const [savingInviteNote, setSavingInviteNote] = useState(false);
  const [inviteNoteNotice, setInviteNoteNotice] = useState("");
  // Read the sender's persisted outcome, not the current dropdown selection.
  const [liveInvitation, setLiveInvitation] = useState<{
    leadId: string;
    outreachStatus: string;
    mode: "with_note" | "without_note" | "";
    note: string;
    sentAtMs: number;
    queued: boolean;
  } | null>(null);
const [liveEditedByHand, setLiveEditedByHand] = useState(false);
const [liveCompany, setLiveCompany] = useState<{
    size: string;
    industry: string;
    location: string;
    linkedInUrl: string;
    needsCheck: boolean;
  }>({ size: "", industry: "", location: "", linkedInUrl: "", needsCheck: false });
const [manualApproving, setManualApproving] = useState(false);
// Admin: remove this person from outreach, or delete them completely.
const [liveApprovalStatus, setLiveApprovalStatus] = useState("");
const [liveExcluded, setLiveExcluded] = useState(false);
const [adminActionBusy, setAdminActionBusy] = useState<"" | "exclude" | "restore" | "delete">("");
const [adminActionError, setAdminActionError] = useState("");
const [manualApprovalError, setManualApprovalError] = useState("");
const [regenerating, setRegenerating] = useState(false);
const [regenerateError, setRegenerateError] = useState("");
const leadId = lead?.id || "";
const [profileImageFailed, setProfileImageFailed] = useState(false);
const [profileFallbackFailed, setProfileFallbackFailed] = useState(false);

  useEffect(() => {
    setProfileImageFailed(false);
    setProfileFallbackFailed(false);
  }, [
    leadId,
    lead?.avatarUrl,
    lead?.linkedinProfileUrl,
    lead?.linkedinPublicIdentifier,
  ]);
  useEffect(() => {
    setLiveMessage(null);
    setLiveInvitation(null);
    setSavedInviteNote(null);
    setInviteNoteDraft(null);
    setInviteNoteNotice("");
    setLiveEditedByHand(false);
    setLiveCompany({ size: "", industry: "", location: "", linkedInUrl: "", needsCheck: false });
    setRegenerateError("");
    setLiveApprovalStatus("");
    setLiveExcluded(false);
    setAdminActionError("");
    if (!open || !leadId || !organisationId || !workspaceId) return;
return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId),
      (snapshot) => {
        const leadData = snapshot.data() || {};
        setLiveApprovalStatus(cleanText(leadData.approvalStatus).toLowerCase());
        setLiveExcluded(leadData.excluded === true);
        setSavedInviteNote(cleanText(leadData.linkedinConnectionRequestNote));
        const mode = cleanText(leadData.linkedinConnectionNoteMode);
        setLiveInvitation({
          leadId,
          outreachStatus: cleanText(leadData.outreachStatus),
          mode: mode === "with_note" || mode === "without_note" ? mode : "",
          note: cleanText(leadData.linkedinConnectionNoteSent),
          sentAtMs: typeof leadData.linkedinInviteSentAt?.toMillis === "function"
            ? leadData.linkedinInviteSentAt.toMillis()
            : 0,
          queued: leadData.linkedinRequestQueued === true,
        });
const value = leadData.outreachMessage;
        setLiveMessage(typeof value === "string" ? value.trim() : "");
        setLiveEditedByHand(snapshot.data()?.outreachMessageEditedManually === true);
        const data = snapshot.data() || {};
        const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
        const range =
          data.companyEmployeeRange && typeof data.companyEmployeeRange === "object"
            ? (data.companyEmployeeRange as { from?: number; to?: number | null })
            : null;
        const rangeLabel = range?.from
          ? range.to
            ? range.from === range.to
              ? String(range.from)
              : `${range.from}–${range.to}`
            : `${range.from}+`
          : "";
        setLiveCompany({
          needsCheck: data.needsVerification === true,
          size: (text(data.companySize) || text(data.companySizeText)).replace("-", "–") || rangeLabel,
          industry: text(data.companyIndustry),
          location: text(data.companyLocation),
          linkedInUrl: text(data.companyLinkedInUrl),
        });
      },
      () => {
        setLiveMessage(null);
        setLiveInvitation(null);
        setSavedInviteNote(null);
      },
    );
  }, [open, leadId, organisationId, workspaceId]);
// Manual human approval is the only action needed to release newly sourced leads.
// This does not delete records or call any AI qualification service.
const approveForOutreach = async () => {
  if (!leadId || !organisationId || !workspaceId || manualApproving) return;
  setManualApproving(true);
  setManualApprovalError("");
  try {
    await updateDoc(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId),
      {
        excluded: false,
        excludedFromOutreach: false,
        outreachStatus: "not_started",
        manualApprovedAt: serverTimestamp(),
        manualApprovedBy: auth.currentUser?.uid || null,
        updatedAt: serverTimestamp(),
      },
    );
  } catch (error) {
    setManualApprovalError(error instanceof Error ? error.message : "Could not approve lead.");
  } finally {
    setManualApproving(false);
  }
};
const leadDocRef = () =>
  doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId);

// Never contact this person. They disappear from the list and every queue.
const removeFromOutreach = async () => {
  if (!leadId || !organisationId || !workspaceId || adminActionBusy) return;
  if (!window.confirm("Remove this person from outreach? They won't be contacted, even if they're already queued. Requests already sent stay sent.")) return;
  setAdminActionBusy("exclude");
  setAdminActionError("");
  try {
    await updateDoc(leadDocRef(), {
      excluded: true,
      excludedFromOutreach: true,
      outreachStatus: "excluded",
      linkedinRequestQueued: false,
      excludedAt: serverTimestamp(),
      excludedBy: auth.currentUser?.uid || null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    setAdminActionError(error instanceof Error ? error.message : "Could not remove this person.");
  } finally {
    setAdminActionBusy("");
  }
};

// Undo a removal: back in the list as unsent. They still need customer approval
// (or an existing approval) before the automatic queue picks them up.
const restoreToOutreach = async () => {
  if (!leadId || !organisationId || !workspaceId || adminActionBusy) return;
  setAdminActionBusy("restore");
  setAdminActionError("");
  try {
    await updateDoc(leadDocRef(), {
      excluded: false,
      excludedFromOutreach: false,
      outreachStatus: "not_started",
      restoredAt: serverTimestamp(),
      restoredBy: auth.currentUser?.uid || null,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    setAdminActionError(error instanceof Error ? error.message : "Could not restore this person.");
  } finally {
    setAdminActionBusy("");
  }
};

// Delete the lead record completely (e.g. wrong person, test data).
const deleteLeadPermanently = async () => {
  if (!leadId || !organisationId || !workspaceId || adminActionBusy) return;
  if (!window.confirm(`Delete ${displayName || "this lead"} permanently? This can't be undone. They won't be contacted.`)) return;
  setAdminActionBusy("delete");
  setAdminActionError("");
  try {
    await deleteDoc(leadDocRef());
    onClose();
  } catch (error) {
    setAdminActionError(
      error instanceof Error
        ? `${error.message} (If this says permission denied, use Remove instead: it has the same effect on outreach.)`
        : "Could not delete this lead.",
    );
  } finally {
    setAdminActionBusy("");
  }
};

const regenerateMessage = async () => {
    if (!leadId || !organisationId || !workspaceId || regenerating) return;
    setRegenerating(true);
    setRegenerateError("");
    setDraft(null);
    setDraftNotice("");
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
// Admin: edit the draft by hand. `draft` is null while untouched, so live
// updates (e.g. Regenerate) keep flowing into the box.
const [draft, setDraft] = useState<string | null>(null);
const [savingDraft, setSavingDraft] = useState(false);
const [draftNotice, setDraftNotice] = useState("");
  useEffect(() => {
    setDraft(null);
    setDraftNotice("");
  }, [leadId]);
const saveDraft = async () => {
    if (draft === null || !leadId || !organisationId || !workspaceId || savingDraft) return;
    const text = draft.trim();
    if (!text) {
      setDraftNotice("Message can't be empty.");
      return;
    }
    setSavingDraft(true);
    setDraftNotice("");
    try {
      await updateDoc(
        doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId),
        {
          outreachMessage: text,
          outreachMessageEditedManually: true,
          outreachMessageEditedAt: serverTimestamp(),
          outreachMessageSource: "manual_edit",
        },
      );
      setDraft(null);
      setDraftNotice("Saved");
    } catch (error) {
      setDraftNotice(error instanceof Error ? error.message : "Could not save the message.");
    } finally {
      setSavingDraft(false);
    }
  };
  const saveInvitationNote = async () => {
    if (!leadId || !organisationId || !workspaceId || savingInviteNote) return;
    const value = (inviteNoteDraft ?? savedInviteNote ?? "").trim();
    if (!value) {
      setInviteNoteNotice("Write a connection request message first.");
      return;
    }
    if (Array.from(value).length > 120) {
      setInviteNoteNotice("LinkedIn invitation messages must be 120 characters or less.");
      return;
    }
    setSavingInviteNote(true);
    setInviteNoteNotice("");
    try {
      await updateDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId, "Leads", leadId), {
        linkedinConnectionRequestNote: value,
        linkedinConnectionRequestNoteEditedAt: serverTimestamp(),
        linkedinConnectionRequestNoteEditedBy: auth.currentUser?.uid || null,
      });
      setSavedInviteNote(value);
      setInviteNoteDraft(null);
      setInviteNoteNotice("Saved for this lead");
    } catch (error) {
      setInviteNoteNotice(error instanceof Error ? error.message : "Could not save invitation message.");
    } finally {
      setSavingInviteNote(false);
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
  if (!mounted || !lead) return null;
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
const confirmedInvitation = liveInvitation?.leadId === lead.id ? liveInvitation : null;
const invitationMode = confirmedInvitation?.mode || lead.linkedinConnectionNoteMode || "";
const invitationNote = confirmedInvitation ? confirmedInvitation.note : cleanText(lead.linkedinConnectionNoteSent);
const savedPersonalNote = savedInviteNote ?? cleanText(lead.linkedinConnectionRequestNote);
const editingPersonalNote = inviteNoteDraft !== null ? inviteNoteDraft : (savedPersonalNote || defaultInviteTemplate);
const inviteNoteDirty = inviteNoteDraft !== null && inviteNoteDraft.trim() !== (savedPersonalNote || defaultInviteTemplate);
const invitationSentAtMs = confirmedInvitation?.sentAtMs || lead.linkedinInviteSentAtMs || 0;
const invitationQueued = confirmedInvitation?.queued ?? lead.linkedinRequestQueued === true;
const linkedInSteps = isLinkedIn
    ? linkedInStepState({
        ...lead,
        outreachStatus: confirmedInvitation?.outreachStatus || lead.outreachStatus,
        ...(invitationSentAtMs && cleanText(lead.stage).toLowerCase() === "not sent"
          ? { stage: "Request sent" } : {}),
      })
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
        className="inline-flex h-[32px] items-center gap-1.5 rounded-full bg-white px-3.5 text-[13px] font-[600] text-black transition hover:bg-[#ececec] disabled:opacity-50"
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
const draftDirty = draft !== null && draft.trim() !== currentMessage;
const renderMessageBox = (preview: string, editable: boolean) => {
    if (!editable) {
      return (
        <>
          <div className="whitespace-pre-line rounded-[10px] bg-white px-3.5 py-3 text-[14px] leading-[22px] text-black">
            {preview || (
              <span className="text-black/40">No message yet.</span>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[10px] leading-4 text-black/32">
            <span>1 message maximum for this lead</span>
            <span>{preview.length} characters</span>
          </div>
        </>
      );
    }
    const value = draft !== null ? draft : preview;
    return (
      <>
        <textarea
          value={value}
          onChange={(event) => {
            setDraft(event.target.value);
            setDraftNotice("");
          }}
          placeholder="No message yet. Write one or click Regenerate."
          rows={Math.min(14, Math.max(5, value.split("\n").length + 1))}
          className="block w-full resize-y rounded-[10px] border border-transparent bg-white px-3.5 py-3 text-[14px] leading-[22px] text-black outline-none transition focus:border-black/[0.2]"
        />
        <div className="mt-2 flex items-center justify-between text-[10px] leading-4 text-black/32">
          <span>
            {liveEditedByHand && !draftDirty
              ? "Edited by hand · Regenerate overwrites it"
              : "1 message maximum for this lead"}
          </span>
          <span>{value.length} characters</span>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void saveDraft()}
              disabled={!draftDirty || savingDraft}
              className="inline-flex h-[32px] items-center rounded-full bg-black px-4 text-[13px] font-[600] text-white transition hover:bg-black/85 disabled:opacity-30"
            >
              {savingDraft ? "Saving…" : "Save"}
            </button>
            {draftDirty ? (
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setDraftNotice("");
                }}
                className="inline-flex h-[26px] items-center rounded-[6px] px-2 text-[11px] font-[500] text-black/50 transition hover:text-black/80"
              >
                Cancel
              </button>
            ) : null}
            {draftNotice ? (
              <span
                className={`text-[10px] ${draftNotice === "Saved" ? "text-[#15803D]" : "text-[#c84a4a]"}`}
              >
                {draftNotice}
              </span>
            ) : null}
          </div>
        </div>
        {regenerateControls}
      </>
    );
  };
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

const linkedInFallbackImage =
    isLinkedIn ? linkedInAvatarFallback(lead) : "";

const profileImageUrl =
    lead.avatarUrl && !profileImageFailed
      ? lead.avatarUrl
      : linkedInFallbackImage && !profileFallbackFailed
        ? linkedInFallbackImage
        : "";

return (
    <div className="fixed inset-0 z-[100]">
      <style>{PANEL_CSS}</style>

      <aside
        role="dialog"
        aria-modal="true"
        aria-label={`Lead details for ${displayName}`}
        className="bnt-lead-sheet absolute bottom-[6px] right-[8px] top-[5px] flex w-[calc(100%-16px)] max-w-[660px] flex-col overflow-hidden rounded-[12px] border border-[#E6E6E8] bg-white text-[#575757] shadow-[0_20px_80px_rgba(15,23,42,0.10)]"
        style={{
          animation: closing
            ? `bnt-panel-out ${EXIT_MS}ms cubic-bezier(0.4, 0, 1, 1) both`
            : "bnt-panel-in 560ms cubic-bezier(0.22, 1, 0.36, 1) both",
        }}
      >
        <header className="flex h-[73px] shrink-0 items-center justify-between border-b border-[#ECECEE] bg-white px-6">
          <h2 className="text-[18px] font-[700] tracking-[-0.01em] text-black">
            Lead details
          </h2>
          <div className="flex items-center gap-2">
            {showAdminTools ? (
              <>
                {liveExcluded ? (
                  <button
                    type="button"
                    onClick={() => void restoreToOutreach()}
                    disabled={Boolean(adminActionBusy)}
                    className="inline-flex h-[36px] items-center whitespace-nowrap rounded-full bg-[#f3f3f3] px-4 text-[14px] font-[600] text-black transition hover:bg-[#e8e8e8] disabled:opacity-50"
                  >
                    {adminActionBusy === "restore" ? "Restoring…" : "Restore"}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void removeFromOutreach()}
                    disabled={Boolean(adminActionBusy)}
                    className="inline-flex h-[36px] items-center whitespace-nowrap rounded-full bg-[#f3f3f3] px-4 text-[14px] font-[600] text-black transition hover:bg-[#e8e8e8] disabled:opacity-50"
                  >
                    {adminActionBusy === "exclude" ? "Removing…" : "Remove from outreach"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void deleteLeadPermanently()}
                  disabled={Boolean(adminActionBusy)}
                  className="inline-flex h-[36px] items-center whitespace-nowrap rounded-full border border-[rgba(200,74,74,.35)] bg-white px-4 text-[14px] font-[600] text-[#c84a4a] transition hover:bg-[#fdf2f2] disabled:opacity-50"
                >
                  {adminActionBusy === "delete" ? "Deleting…" : "Delete"}
                </button>
              </>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              className="relative inline-flex h-[36px] items-center justify-center whitespace-nowrap rounded-full bg-[#f3f3f3] px-4 text-[14px] font-[600] text-black transition hover:bg-[#e8e8e8]"
            >
              Close
            </button>
          
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-12 pt-8">
             <div className="mx-auto w-full max-w-[560px]">
            {adminActionError ? (
              <div className="mb-5 rounded-[10px] border border-[#f3c7c7] bg-[#fdf2f2] px-4 py-3 text-[13px] text-[#a33a3a]">
                {adminActionError}
              </div>
            ) : null}
            {liveExcluded ? (
              <div className="mb-5 rounded-[10px] border border-black/[0.08] bg-[#f6f6f6] px-4 py-3 text-[13px] text-[#555]">
                <div className="font-[700]">Removed from outreach</div>
                <div className="mt-1">This person won&apos;t be contacted.{showAdminTools ? " Press Restore to put them back in the list." : ""}</div>
              </div>
            ) : liveApprovalStatus === "pending" ? (
              <div className="mb-5 rounded-[10px] border border-[#cfd9f7] bg-[#f3f6fe] px-4 py-3 text-[13px] text-[#34449a]">
                <div className="font-[700]">Waiting for customer approval</div>
                <div className="mt-1">Part of the new list the customer was emailed. Nothing is sent until they approve it on their dashboard.</div>
              </div>
            ) : liveApprovalStatus === "rejected" ? (
              <div className="mb-5 rounded-[10px] border border-black/[0.08] bg-[#f6f6f6] px-4 py-3 text-[13px] text-[#555]">
                <div className="font-[700]">Removed by the customer</div>
                <div className="mt-1">The customer took this person off their approval list.</div>
              </div>
            ) : null}
            {!isLinkedIn && lead.outreachStatus === "needs_manual_approval" ? (
              <div className="mb-5 rounded-[10px] border border-[#f0dca5] bg-[#fffaf0] px-4 py-3 text-[13px] text-[#76551b]">
                <div className="font-[700]">New prospect · Manual approval</div>
                <div className="mt-1">Found through public web search. Review the profile yourself. Bantico has not qualified this lead, and outreach is paused.</div>
                <button
                  type="button"
                  disabled={manualApproving}
                  onClick={() => void approveForOutreach()}
                  className="mt-3 rounded-full bg-black px-4 py-2 text-[12px] font-[600] text-white disabled:opacity-50"
                >
                  {manualApproving ? "Approving..." : "Approve for outreach"}
                </button>
                {manualApprovalError ? <div className="mt-2">{manualApprovalError}</div> : null}
              </div>
            ) : !isLinkedIn && (lead.reviewRequired || lead.outreachStatus === "needs_review") ? (
              <div className="mb-5 rounded-[10px] border border-[#f0dca5] bg-[#fffaf0] px-4 py-3 text-[13px] text-[#76551b]">
                <div className="font-[700]">Needs review · Outreach paused</div>
                <div className="mt-1">{lead.qualificationReason || "This lead is awaiting review. No outreach will be sent until the hold is cleared."}</div>
              </div>
            ) : null}
          <section>
            <div className="flex items-start gap-4">
              {profileImageUrl ? (
                <img
                  src={profileImageUrl}
                  alt={displayName}
                  className="h-[64px] w-[64px] shrink-0 rounded-full border border-black/[0.06] object-cover"
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (lead.avatarUrl && !profileImageFailed) {
                      setProfileImageFailed(true);
                    } else {
                      setProfileFallbackFailed(true);
                    }
                  }}
                />
              ) : (
                <div className="flex h-[64px] w-[64px] shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-[#EEF5FC] text-[15px] font-[600] text-[#0A66C2]">
                  {initials(displayName)}
                </div>
              )}
              <div className="min-w-0 flex-1 pt-[1px]">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h2 className="m-0 truncate text-[22px] font-[700] leading-[28px] tracking-[-0.02em] text-black">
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
                  <p className="mt-[4px] line-clamp-2 text-[14px] leading-[20px] text-[#5e5e5e]">
                    {lead.headline || roleLine}
                  </p>
                ) : null}
                <div className="mt-[8px] flex items-center gap-1.5 text-[12px] leading-4 text-[#8a8a8a]">
                  <span className="h-[8px] w-[8px] rounded-full border border-black/[0.17] bg-white" />
                  <span>{timeAgo(activityTime)}</span>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  {profileUrl ? (
                    <a
                      href={profileUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex h-[34px] items-center gap-2 rounded-full bg-[#f3f3f3] px-3.5 text-[13px] font-[600] text-black transition hover:bg-[#e8e8e8]"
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
                      className="inline-flex h-[34px] items-center gap-2 rounded-full bg-[#f3f3f3] px-3.5 text-[13px] font-[600] text-black transition hover:bg-[#e8e8e8]"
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
              </div>
            </div>
          </section>
          {(isLinkedIn || isX) && (lead.location || (isLinkedIn && cleanText(lead.companyName))) ? (
            <section className="mt-8 flex flex-col gap-4 border-t border-[#eeeeee] pt-8">
              {lead.location ? (
                <div className="flex items-center gap-3 text-[15px] leading-[22px] text-black">
                  <MapPin className="h-[18px] w-[18px] shrink-0" strokeWidth={2} />
                  <span>{lead.location}</span>
                </div>
              ) : null}
              {isLinkedIn && cleanText(lead.companyName) ? (
                <div className="flex items-start gap-3 text-[15px] leading-[22px] text-black">
                  <Building2 className="mt-[2px] h-[18px] w-[18px] shrink-0" strokeWidth={2} />
                  <span>
                    {[
                      cleanText(lead.companyName),
                      liveCompany.industry,
                      liveCompany.location,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    {liveCompany.linkedInUrl ? (
                      <>
                        {" · "}
                        <a
                          href={liveCompany.linkedInUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="underline underline-offset-2 hover:text-black/60"
                        >
                          Company page
                        </a>
                      </>
                    ) : null}
                  </span>
                </div>
              ) : null}
            </section>
          ) : null}
          <section className={`mt-8 grid gap-4 border-t border-[#eeeeee] pt-8 ${isLinkedIn ? "grid-cols-4" : "grid-cols-3"}`}>
            {isLinkedIn ? (
              <div>
                <div className="text-[13px] font-[500] leading-[18px] text-[#5e5e5e]">
                  Employees
                </div>
                <div
                  className="mt-[4px] text-[17px] font-[600] leading-[22px] text-black"
                  title={
                    !liveCompany.size && liveCompany.needsCheck
                      ? "Bantico checks the company size before sending the request"
                      : undefined
                  }
                >
                  {liveCompany.size ||
                    (liveCompany.needsCheck ? (
                      <span className="text-[14px] font-[500] text-[#8a8a8a]">Checked before sending</span>
                    ) : (
                      <span className="text-[14px] font-[500] text-[#8a8a8a]">Unknown</span>
                    ))}
                </div>
              </div>
            ) : null}
            <div>
              <div className="text-[13px] font-[500] leading-[18px] text-[#5e5e5e]">
                Match score
              </div>
              <div className="mt-[4px] text-[17px] font-[600] leading-[22px] text-black">
                {Math.round(lead.matchScore || 0)}/100
              </div>
            </div>
            <div>
              <div className="text-[13px] font-[500] leading-[18px] text-[#5e5e5e]">
                Status
              </div>
              <div className="mt-[4px] text-[17px] font-[600] leading-[22px] text-black">
                {isLinkedIn && (invitationSentAtMs || linkedInSteps.requestSent) &&
                  ["", "not sent", "queued", "request sent"].includes(cleanText(lead.stage).toLowerCase())
                  ? linkedInSteps.accepted ? "Accepted" : "Request sent"
                  : isLinkedIn && invitationQueued && ["", "not sent"].includes(cleanText(lead.stage).toLowerCase())
                    ? "Queued"
                    : lead.stage || "Not sent"}
              </div>
            </div>
            <div>
              <div className="text-[13px] font-[500] leading-[18px] text-[#5e5e5e]">
                Campaign
              </div>
              <div className="mt-[4px] truncate text-[17px] font-[600] leading-[22px] text-black">
                {campaignName || "—"}
              </div>
            </div>
          </section>
          {isLinkedIn ? (
            <section className="mt-8 border-t border-[#eeeeee] pt-8">
              <div>
                <h3 className="m-0 text-[18px] font-[700] leading-[24px] tracking-[-0.01em] text-black">
                  Outreach
                </h3>
                <p className="mt-1 text-[14px] leading-[20px] text-[#5e5e5e]">
                  {inviteMode === "with_note" && !linkedInSteps.requestSent
                    ? "Your invitation note goes with the request. The next message waits for acceptance."
                    : "Connection request first · the follow-up message waits for acceptance"}
                </p>
              </div>
              <div className="mt-3 rounded-[14px] bg-[#f6f6f6] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black text-[11px] font-[700] text-white">
                      1
                    </span>
                    <span className="text-[15px] font-[600] text-black">
                      Connection request
                    </span>
                  </div>
                  <span
                    className={[
                      "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-[600]",
                      linkedInSteps.accepted
                        ? "bg-[#F1FFF7] text-[#15803D]"
                        : linkedInSteps.requestSent
                          ? "bg-[#FFF2E5] text-[#C45A12]"
                          : "bg-[#F4F4F5] text-[#52525B]",
                    ].join(" ")}
                  >
                    {linkedInSteps.accepted
                      ? "Accepted"
                      : linkedInSteps.requestSent
                        ? "Pending"
                        : invitationQueued || cleanText(lead.stage).toLowerCase() === "queued"
                          ? "Queued"
                          : "Not sent yet"}
                  </span>
                </div>
                {linkedInSteps.requestSent || invitationSentAtMs ? (
                  invitationMode === "with_note" ? (
                    <>
                      <p className="mt-2 text-[13px] leading-[18px] text-[#5e5e5e]">
                        Connection request sent with a message.
                      </p>
                      {invitationNote ? (
                        <div className="mt-2 whitespace-pre-wrap rounded-[10px] border border-black/[0.05] bg-white px-3.5 py-3 text-[13px] leading-[20px] text-black">
                          {invitationNote}
                        </div>
                      ) : null}
                    </>
                  ) : invitationMode === "without_note" ? (
                    <p className="mt-2 text-[13px] leading-[18px] text-[#5e5e5e]">
                      Connection request sent without a message.
                    </p>
                  ) : (
                    <p className="mt-2 text-[13px] leading-[18px] text-[#5e5e5e]">
                      Connection request recorded. The invitation note type was not saved for this lead.
                    </p>
                  )
                ) : (
                  <>
                    <p className="mt-2 text-[13px] leading-[18px] text-[#5e5e5e]">
                      {invitationQueued || cleanText(lead.stage).toLowerCase() === "queued"
                        ? "Connection request queued. The invitation type will appear here after it is sent."
                        : inviteMode === "with_note"
                          ? "Request with message selected. Write and save your own note below."
                          : "Request without message selected. No invitation note will be sent."}
                    </p>
                    {inviteMode === "with_note" && !invitationQueued ? (
                      <div className="mt-3">
                        <label htmlFor="linkedin-custom-invite-note" className="mb-2 block text-[12px] font-[600] text-black">
                          Connection request message
                        </label>
                        <textarea
                          id="linkedin-custom-invite-note"
                          value={editingPersonalNote}
                          onChange={(event) => {
                            setInviteNoteDraft(event.target.value);
                            setInviteNoteNotice("");
                          }}
                          disabled={!showAdminTools || savingInviteNote}
                          placeholder="Write your invitation message for this person..."
                          rows={3}
                          maxLength={120}
                          className="block w-full resize-y rounded-[10px] border border-transparent bg-white px-3.5 py-3 text-[14px] leading-[21px] text-black outline-none transition focus:border-black/[0.2] disabled:opacity-70"
                        />
                        <div className="mt-1.5 flex items-center justify-between gap-3 text-[11px] text-black/40">
                          <span>{savedPersonalNote ? "Custom message for this lead" : defaultInviteTemplate ? "Using customer template. Edit and save to override." : "Saved separately from the message after acceptance"}</span>
                          <span>{Array.from(editingPersonalNote).length}/120</span>
                        </div>
                        {showAdminTools ? (
                          <div className="mt-3 flex items-center gap-2">
                            <button
                              type="button"
                              disabled={!inviteNoteDirty || savingInviteNote || !editingPersonalNote.trim()}
                              onClick={() => void saveInvitationNote()}
                              className="inline-flex h-[32px] items-center rounded-full bg-black px-4 text-[13px] font-[600] text-white transition hover:bg-black/85 disabled:opacity-30"
                            >
                              {savingInviteNote ? "Saving…" : "Save"}
                            </button>
                            {inviteNoteDirty ? (
                              <button type="button" onClick={() => { setInviteNoteDraft(null); setInviteNoteNotice(""); }} className="rounded-full px-3 py-1.5 text-[12px] text-black/50 hover:text-black">
                                Cancel
                              </button>
                            ) : null}
                            {inviteNoteNotice ? (
                              <span className={`text-[11px] ${inviteNoteNotice === "Saved for this lead" ? "text-[#15803D]" : "text-[#c84a4a]"}`}>{inviteNoteNotice}</span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                    {showAdminTools && inviteMode === "with_note" && !invitationQueued ? (
                      <p className="mt-3 text-[11px] leading-[17px] text-black/45">
                        Save your message here, then close this panel and click Send request on this person's row in the Leads page. The request uses the saved note.
                      </p>
                    ) : null}
                  </>
                )}
              </div>
              <div className="mt-2 rounded-[14px] bg-[#f6f6f6] p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-[22px] w-[22px] items-center justify-center rounded-full bg-black text-[11px] font-[700] text-white">
                      2
                    </span>
                    <span className="text-[15px] font-[600] text-black">
                      Message after they accept
                    </span>
                  </div>
                  <span
                    className={[
                      "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-[600]",
                      linkedInSteps.messageSent
                        ? "bg-[#F1FFF7] text-[#15803D]"
                        : linkedInSteps.accepted
                          ? "bg-[#F4F4F5] text-[#52525B]"
                          : "bg-[#F4F4F5] text-[#71717A]",
                    ].join(" ")}
                  >
                    {linkedInSteps.messageSent
                      ? "Sent"
                      : linkedInSteps.accepted
                        ? "Ready to send"
                        : "Waits for acceptance"}
                  </span>
                </div>
                {renderMessageBox(
                  linkedInMessagePreview,
                  showAdminTools && !linkedInSteps.messageSent,
                )}
              </div>
            </section>
          ) : null}
          {!isLinkedIn && !isImported ? (
            <section className="mt-8 border-t border-[#eeeeee] pt-8">
              <div>
                <h3 className="m-0 text-[18px] font-[700] leading-[24px] tracking-[-0.01em] text-black">
                  Outreach
                </h3>
                <p className="mt-1 text-[14px] leading-[20px] text-[#5e5e5e]">
                  Direct message on {isX ? "X" : "Reddit"} · no connection request needed
                </p>
              </div>
              <div className="mt-3 rounded-[14px] bg-[#f6f6f6] p-4">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {isX ? <XMark /> : <RedditMark />}
                    <span className="text-[15px] font-[600] text-black">
                      First message
                    </span>
                  </div>
                  <span
                    className={[
                      "inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-[600]",
                      dmSent
                        ? "bg-[#F1FFF7] text-[#15803D]"
                        : "bg-[#F4F4F5] text-[#71717A]",
                    ].join(" ")}
                  >
                    {dmSent ? "Sent" : "Not sent yet"}
                  </span>
                </div>
                {renderMessageBox(dmPreview, showAdminTools && !dmSent)}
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
          <section className="mt-8 border-t border-[#eeeeee] pt-8">
            <h3 className="m-0 text-[18px] font-[700] leading-[24px] tracking-[-0.01em] text-black">
              Activity
            </h3>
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
                        <div className="text-[15px] font-[600] leading-[22px] text-black">
                          {position}
                        </div>
                      ) : null}
                      {company ? (
                        <div className="mt-[1px] text-[14px] leading-[20px] text-[#5e5e5e]">
                          {company}
                        </div>
                      ) : null}
                      {location ? (
                        <div className="mt-[1px] text-[13px] leading-[18px] text-[#8a8a8a]">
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
                        <div className="text-[15px] font-[600] leading-[22px] text-black">
                          {school}
                        </div>
                      ) : null}
                      {[degree, field].filter(Boolean).length ? (
                        <div className="mt-[1px] text-[14px] leading-[20px] text-[#5e5e5e]">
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
        </div>
      </aside>
    </div>
  );
}