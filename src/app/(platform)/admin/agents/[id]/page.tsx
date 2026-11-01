// FILE: app/admin/agents/[id]/page.tsx  →  Single agent page (Visitors Performance layout)
"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  deleteDoc,
  getDoc,
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  onSnapshot,
  query,
  where,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import {
  ArrowLeft,
  Check,
  Mail,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
  type LucideIcon,
} from "lucide-react";

import { db } from "@/lib/firebaseClient";
import { getFunctions, httpsCallable } from "firebase/functions";
import { useWorkspace } from "../../../WorkspaceContext";
import { useViewMode } from "../../../useViewMode";
import {
  AG_COMPANY_SIZES,
  AG_MODAL_CSS,
  AgUnipileIndustryPicker,
  agSizeRange,
  type AgUnipileIndustry,
} from "../../experiments/NewExperimentModal"





type AgRecord = Record<string, unknown>;
type AgSourceKey = "linkedin" | "reddit" | "x" | "email";

const BRANDFETCH_KEY = "1bfwsmEH20zzEfSNTed";
const brandLogo = (domain: string) =>
  `https://cdn.brandfetch.io/domain/${domain}/fallback/lettermark/theme/dark/h/64/w/64/icon?c=${BRANDFETCH_KEY}`;

const AG_SOURCES: Array<{
  key: AgSourceKey;
  label: string;
  domain: string;
  icon?: LucideIcon;
}> = [
  { key: "linkedin", label: "LinkedIn", domain: "linkedin.com" },
  { key: "reddit", label: "Reddit", domain: "reddit.com" },
  { key: "x", label: "X", domain: "x.com" },
  { key: "email", label: "Email", domain: "", icon: Mail },
];

const AG_TYPE_LABEL: Record<string, string> = {
  signals: "Buying signals",
  competitors: "Competitor watch",
  icp: "Ideal customers",
  keywords: "Keyword watch",
  followups: "Follow-ups",
  outreach: "Outreach Agent",
};





type FoundPerson = {
  id: string; name: string; photo: string; at: number; foundAt: number; sentAt: number; excluded: boolean; queued: boolean; contacted: boolean;
  headline: string; company: string; location: string; email: string; profileUrl: string;
  connectedAt: number; firstMessageAt: number; emailAt: number; status: string;
  // In the LinkedIn request queue right now (not sent yet).
  inQueue: boolean;
  // AI fit check: in_target / unsure / off_target, and its reason.
  fit: string; fitReason: string;
  // Why the person was taken out of outreach (fit check, size, or by hand).
  removedReason: string;
  approval: string;
};

/** Plain-language reason a person was removed. */
function removedReasonOf(v: AgRecord): string {
  const fit = (v.targetFit && typeof v.targetFit === "object" ? v.targetFit : {}) as AgRecord;
  const code = text(v.excludedReason);
  if (text(v.excludedByAgentId) || code === "removed_by_user") return "Removed by hand";
  if (code === "company_size_outside_target") return "Company size outside the target";
  if (text(v.qualityReviewReason)) return text(v.qualityReviewReason);
  if (code.startsWith("wrong_fit")) {
    return text(v.fitDetail) || text(fit.reason) || "Not the right fit for this test";
  }
  if (v.doNotContact === true) return "Asked not to be contacted";
  return code ? code.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : "Removed from outreach";
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function millis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 10_000_000_000 ? value * 1000 : value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof value === "object") {
    const v = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof v.toMillis === "function") return v.toMillis();
    if (typeof v.seconds === "number") return v.seconds * 1000;
    if (typeof v._seconds === "number") return v._seconds * 1000;
  }
  return 0;
}

function ago(ms: number) {
  if (!ms) return "";
  const diff = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)} min ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 7 * day) return `${Math.floor(diff / day)}d ago`;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
  }).format(new Date(ms));
}

/** Every entry below must be confirmed as SENT by the matching Agent. */
type SentActivity = {
  key: string;
  leadId: string;
  name: string;
  photo: string;
  company: string;
  kind: "first" | "followup";
  at: number;
  replied: boolean;
};

function confirmedSentActivity(leadId: string, lead: AgRecord, agentId: string): SentActivity[] {
  const name = text(lead.displayName) || text(lead.fullName) || text(lead.name) ||
    [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
  const photoCandidate = text(lead.avatarUrl) || text(lead.profilePictureUrl) ||
    text(lead.profilePicture) || text(lead.pictureUrl) || text(lead.photoUrl) || text(lead.imageUrl);
  const photo = /^https?:\/\//i.test(photoCandidate) ? photoCandidate.replace(/&amp;/g, "&") : "";
  const company = text(lead.companyName) || text(lead.company) || "";
  const replied = text(lead.agentNoReplyStatus).toLowerCase() === "stopped_replied" ||
    ["replied", "interested"].includes(text(lead.outreachStatus).toLowerCase());
  const base = { leadId, name, photo, company, replied };
  const result: SentActivity[] = [];
  const firstAt = millis(lead.agentFirstMessageSentAt);
  if (text(lead.agentFirstMessageAgentId) === agentId &&
      text(lead.agentFirstMessageStatus).toLowerCase() === "sent" && firstAt > 0) {
    result.push({ ...base, key: `${leadId}:first`, kind: "first", at: firstAt });
  }
  const followUpAt = millis(lead.agentNoReplySentAt);
  if (text(lead.agentNoReplyAgentId) === agentId &&
      text(lead.agentNoReplyStatus).toLowerCase() === "sent" && followUpAt > 0) {
    result.push({ ...base, key: `${leadId}:followup`, kind: "followup", at: followUpAt });
  }
  return result;
}

function RecipientAvatar({ person, size = "regular" }: {
  person: Pick<SentActivity, "name" | "photo">;
  size?: "regular" | "small";
}) {
  const [failed, setFailed] = useState(false);
  const initials = person.name.split(/\s+/).filter(Boolean).slice(0, 2)
    .map((part) => part[0]).join("").toUpperCase() || "?";
  return (
    <span className={`agd-person-avatar agd-person-avatar--${size}`}
      title={person.name} aria-label={person.name}>
      <span>{initials}</span>
      {person.photo && !failed ?
        <img src={person.photo} alt="" referrerPolicy="no-referrer" onError={() => setFailed(true)} /> : null}
    </span>
  );
}


function SourceMark({
  source,
  size = 16,
}: {
  source: AgSourceKey;
  size?: number;
}) {
  const meta = AG_SOURCES.find((item) => item.key === source);

  if (meta?.icon) {
    const Icon = meta.icon;
    return (
      <span className="agd-source-icon is-lucide" style={{ width: size + 14, height: size + 14 }}>
        <Icon size={size} strokeWidth={1.8} aria-hidden="true" />
      </span>
    );
  }

  return (
    <span className="agd-source-icon" style={{ width: size + 14, height: size + 14 }}>
      <img
        src={brandLogo(meta?.domain || "linkedin.com")}
        width={size}
        height={size}
        alt=""
      />
    </span>
  );
}

function StringList({ values }: { values: unknown }) {
  if (!Array.isArray(values) || !values.length) return <span className="agd-muted">Not set</span>;
  return (
    <div className="agd-pills">
      {values.map((value, index) => (
        <span className="agd-pill" key={`${String(value)}-${index}`}>
          {String(value)}
        </span>
      ))}
    </div>
  );
}


// Dropdown with a white menu card (instead of the OS-native select list).
function VdSelect<T extends string | number>({ value, options, onChange, label, className = "" }: {
  value: T;
  options: Array<[T, string]>;
  onChange: (value: T) => void;
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", onKey);
    // Scroll the selected option into view.
    const selected = listRef.current?.querySelector<HTMLElement>("[aria-selected='true']");
    if (selected && listRef.current) listRef.current.scrollTop = selected.offsetTop - 72;
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  const current = options.find(([v]) => v === value)?.[1] ?? String(value);
  return (
    <div className={`vd-dd ${className}`} ref={wrapRef}>
      <button type="button" className="vd-sel" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => setOpen((o) => !o)}>
        {current}
      </button>
      {open ? (
        <div className="vd-ddMenu" role="listbox" aria-label={label} ref={listRef}>
          {options.map(([v, text]) => (
            <button key={String(v)} type="button" role="option" aria-selected={v === value}
              className="vd-ddItem" onClick={() => { setOpen(false); if (v !== value) onChange(v); }}>
              <span>{text}</span>{v === value ? <span className="vd-ddDot" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function AgentDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const pathname = usePathname() || "";
  const isAdmin = pathname.startsWith("/admin");
  const linkTo = (path: string) => (isAdmin ? `/admin${path}` : path);

  const { organisationId, workspaceId, isInternalAdmin } = useWorkspace();
  const { showAdminTools, viewAsCustomer } = useViewMode();
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";
  const agentId = typeof params?.id === "string" ? params.id : "";

  const [agent, setAgent] = useState<AgRecord | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [firstMessageLeads, setFirstMessageLeads] = useState<Record<string, AgRecord>>({});
  const [followUpLeads, setFollowUpLeads] = useState<Record<string, AgRecord>>({});
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState("");
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [acceptedByFlag, setAcceptedByFlag] = useState<Record<string, AgRecord>>({});
  const [acceptedByStatus, setAcceptedByStatus] = useState<Record<string, AgRecord>>({});
  const [acceptedLoading, setAcceptedLoading] = useState(true);
  const [acceptedError, setAcceptedError] = useState("");
  const [showAllAccepted, setShowAllAccepted] = useState(false);
  // Discovery-only agents publish findings here; they do not automatically send DMs.
  // Email Outreach has a persistent EmailQueues/{agentId}/Items queue. Do not
  // count LinkedIn activity as email deliveries or infer sends from Running.
  const [emailQueue, setEmailQueue] = useState<AgRecord[]>([]);
  const [emailQueueLoading, setEmailQueueLoading] = useState(true);
  const [emailQueueError, setEmailQueueError] = useState("");
  const [emailFirstLeads, setEmailFirstLeads] = useState<AgRecord[]>([]);
  const [emailLeadsLoading, setEmailLeadsLoading] = useState(true);
  const [emailLeadsError, setEmailLeadsError] = useState("");
  const [emailAudienceInfo, setEmailAudienceInfo] = useState<{ name: string; count: number } | null>(null);
  const [emailRepairBusy, setEmailRepairBusy] = useState(false);
  const autoAudienceSyncAttempt = useRef("");
  const [confirmEmailStart, setConfirmEmailStart] = useState(false);
  const [emailStartAcknowledged, setEmailStartAcknowledged] = useState(false);
  const [opportunities, setOpportunities] = useState<AgRecord[]>([]);
  const [opportunitiesLoading, setOpportunitiesLoading] = useState(true);
  const [opportunitiesError, setOpportunitiesError] = useState("");

  useEffect(() => {
    setOpportunities([]);
    setOpportunitiesError("");
    setOpportunitiesLoading(true);
    if (!orgId || !wsId || !agentId || agent?.type !== "signals") {
      setOpportunitiesLoading(false);
      return;
    }
    const findings = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId, "Findings");
    return onSnapshot(
      query(findings, orderBy("lastSeenAt", "desc"), limit(40)),
      (snap) => {
        const visibleFindings: AgRecord[] = snap.docs
          .map((item): AgRecord => ({ ...((item.data() as AgRecord)), id: item.id }))
          .filter((item) => item.reviewStatus !== "excluded");
        setOpportunities(visibleFindings);
        setOpportunitiesLoading(false);
      },
      (error) => {
        console.error("[Bantico Agents] Failed to read Reddit findings", error);
        setOpportunitiesError("Can't read discovery results. Check Firestore rules for Agents/{id}/Findings.");
        setOpportunitiesLoading(false);
      },
    );
  }, [orgId, wsId, agentId, agent?.type]);

  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;

    return onSnapshot(
      doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId),
      (snapshot) => {
        setAgent(
          snapshot.exists()
            ? ({ id: snapshot.id, ...(snapshot.data() as AgRecord) } as AgRecord)
            : null,
        );
      },
      () => setAgent(null),
    );
  }, [orgId, wsId, agentId]);

  // Live email queue and attribution. Queue rows are workspace-scoped.
  useEffect(() => {
    if (!orgId || !wsId || !agentId || agent?.type !== "outreach") return;
    setEmailQueueLoading(true);
    setEmailQueueError("");
    const items = collection(db, "Organisation", orgId, "WorkSpace", wsId, "EmailQueues", agentId, "Items");
    return onSnapshot(items,
      snap => { setEmailQueue(snap.docs.map(d => ({ id: d.id, ...d.data() }))); setEmailQueueLoading(false); },
      err => { console.error("[Bantico email] queue read failed", err); setEmailQueueError("Email queue is unavailable. Check permissions or worker setup."); setEmailQueueLoading(false); }
    );
  }, [orgId, wsId, agentId, agent?.type]);

  useEffect(() => {
    if (!orgId || !wsId || !agentId || agent?.type !== "outreach") return;
    setEmailLeadsLoading(true);
    setEmailLeadsError("");
    return onSnapshot(
      query(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads"), where("emailOutreachAgentId", "==", agentId)),
      snap => {
        const sentLeads: AgRecord[] = snap.docs.map((d): AgRecord => ({ id: d.id, ...(d.data() as AgRecord) }));
        setEmailFirstLeads(sentLeads.filter((lead) => millis(lead.emailSentAt) > 0));
        setEmailLeadsLoading(false);
      },
      err => { console.error("[Bantico email] send read failed", err); setEmailLeadsError("Email delivery history is unavailable."); setEmailLeadsLoading(false); }
    );
  }, [orgId, wsId, agentId, agent?.type]);

  useEffect(() => {
    const campaign = agent?.campaign && typeof agent.campaign === "object" ? agent.campaign as AgRecord : {};
    const listId = text(agent?.prospectListId);
    const audienceId = text(campaign.audienceId);
    setEmailAudienceInfo(null);
    if (agent?.type !== "outreach" || !orgId || !wsId || !listId || !audienceId) return;
    let live = true;
    void getDoc(doc(db, "Organisation", orgId, "WorkSpace", wsId, "PeopleLists", listId, "Audiences", audienceId))
      .then(snap => {
        if (live && snap.exists()) setEmailAudienceInfo({ name: text(snap.data().name) || "Saved audience", count: Number(snap.data().count) || 0 });
      }).catch(() => undefined);
    return () => { live = false; };
  }, [agent?.type, agent?.prospectListId, agent?.campaign, orgId, wsId]);

  // People this Ideal customers agent found / queued (live).
  const [foundPeople, setFoundPeople] = useState<FoundPerson[]>([]);
  const agentType = text(agent?.type).toLowerCase();
  useEffect(() => {
    if (!orgId || !wsId || !agentId) return;
    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const parts: Record<string, Map<string, FoundPerson>> = {};
    const publish = () => {
      const merged = new Map<string, FoundPerson>();
      Object.values(parts).forEach((m) => m.forEach((v, k) => {
        const prev = merged.get(k);
        merged.set(k, prev ? { ...v, excluded: prev.excluded || v.excluded, queued: prev.queued || v.queued, contacted: prev.contacted || v.contacted } : v);
      }));
      // Newest found first, same date as the Leads list uses.
      setFoundPeople([...merged.values()].sort((a, b) => (b.foundAt || b.at) - (a.foundAt || a.at)));
    };
    const listen = (field: string, anyTest = false) => onSnapshot(
      anyTest ? query(leadsRef, where(field, "==", "linkedin")) : query(leadsRef, where(field, "==", agentId)),
      (snap) => {
        const m = new Map<string, FoundPerson>();
        snap.docs.forEach((d) => {
          const v = d.data() as AgRecord;
          m.set(d.id, {
            id: d.id,
            name: text(v.displayName) || text(v.fullName) || [text(v.firstName), text(v.lastName)].filter(Boolean).join(" ") ||
              text(v.authorDisplayName) || text(v.redditUsername) || text(v.username) || text(v.name) || "Member",
            // Real profile photo from Unipile (LinkedIn) or Zernio (Reddit). Reddit URLs come HTML-escaped (&amp;).
            photo: (text(v.avatarUrl) || text(v.profilePictureUrl) || text(v.profile_picture_url) || text(v.publicPictureUrl) ||
              text(v.authorAvatarUrl) || text(v.photoUrl) || text(v.pictureUrl)).replace(/&amp;/g, "&"),
            // When this agent picked the person up (approved/queued). This is NOT
            // when the person was found: an older lead can be queued today.
            at: millis(v.prospectingAgentFoundAtMs) || millis(v.approvedByAgentAtMs) || millis(v.prospectingAgentQueuedAtMs) || millis(v.createdAt),
            // When the person was found: the same date the Leads list shows.
            foundAt: millis(v.lastFoundAt) || millis(v.createdAt) || millis(v.updatedAt),
            sentAt: millis(v.linkedinInviteSentAt) || millis(v.manualConnectionRequestSentAt) ||
              millis(v.outreachSentAt) || millis(v.redditDmSentAt) || millis(v.dmSentAt) ||
              millis(v.emailSentAt) || millis(v.agentFirstMessageSentAt),
            // Removed from outreach: hidden in the Leads list, so hidden here too.
            excluded: v.excluded === true || v.excludedFromOutreach === true || v.doNotContact === true || text(v.outreachStatus).toLowerCase() === "excluded",
            queued: Boolean(v.prospectingAgentId),
            headline: text(v.headline) || text(v.title) || text(v.jobTitle) || text(v.position),
            company: text(v.companyName) || text(v.company) || text(v.currentCompany) || text(v.organization),
            location: text(v.location) || [text(v.city), text(v.country)].filter(Boolean).join(", "),
            email: text(v.email) || text(v.workEmail),
            profileUrl: text(v.linkedinUrl) || text(v.linkedinProfileUrl) || text(v.profileUrl) || text(v.publicProfileUrl),
            connectedAt: millis(v.linkedinConnectedAt),
            firstMessageAt: millis(v.agentFirstMessageSentAt),
            emailAt: millis(v.emailSentAt),
            status: text(v.outreachStatus) || text(v.status),
            inQueue: v.linkedinRequestQueued === true,
            fit: text((v.targetFit as AgRecord | undefined)?.verdict),
            fitReason: text((v.targetFit as AgRecord | undefined)?.reason) || text(v.fitDetail),
            removedReason: removedReasonOf(v),
            approval: text(v.approvalStatus).toLowerCase(),
            // Count only real outreach evidence; a discovered or queued lead is not contacted.
            contacted: Boolean(
              millis(v.linkedinInviteSentAt) || millis(v.manualConnectionRequestSentAt) ||
              millis(v.outreachSentAt) || millis(v.redditDmSentAt) || millis(v.dmSentAt) ||
              millis(v.emailSentAt) || millis(v.agentFirstMessageSentAt) ||
              millis(v.agentNoReplySentAt) ||
              ["connection_requested", "connection_request_sent", "invite_sent", "invitation_sent",
                "request_sent", "sent", "message_sent", "dm_sent", "replied", "interested",
                "qualified", "meeting", "booked"].includes(text(v.outreachStatus).toLowerCase())
            ),
          });
        });
        parts[field] = m;
        publish();
      },
      () => undefined,
    );
    // A Follow-up agent works for every LinkedIn test and campaign, so it lists
    // every LinkedIn lead in the workspace (queued, sent or excluded).
    if (agentType === "followups") {
      const all = listen("platform", true);
      return () => { all(); };
    }
    const a = listen("approvedByAgentId");
    const b = listen("prospectingAgentId");
    return () => { a(); b(); };
  }, [orgId, wsId, agentId, agentType]);

  // Real-time agent-attributed SENT message records; never use the decorative
  // chart, all conversations, or the Agent's active status as evidence of sends.
  useEffect(() => {
    setFirstMessageLeads({});
    setFollowUpLeads({});
    setActivityError("");
    setActivityLoading(true);
    setShowAllActivity(false);
    if (!orgId || !wsId || !agentId) return;

    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const loaded = [false, false];
    const onFailure = (error: Error) => {
      console.error("[Bantico Agents] Could not load sent-message activity:", error);
      setActivityError("Couldn't load message activity. Check your Firestore permissions.");
      setActivityLoading(false);
    };
    const firstUnsubscribe = onSnapshot(
      query(leadsRef, where("agentFirstMessageAgentId", "==", agentId)),
      (snapshot) => {
        setFirstMessageLeads(Object.fromEntries(snapshot.docs.map((item) =>
          [item.id, item.data() as AgRecord])));
        loaded[0] = true;
        if (loaded.every(Boolean)) setActivityLoading(false);
      }, onFailure,
    );
    const followupUnsubscribe = onSnapshot(
      query(leadsRef, where("agentNoReplyAgentId", "==", agentId)),
      (snapshot) => {
        setFollowUpLeads(Object.fromEntries(snapshot.docs.map((item) =>
          [item.id, item.data() as AgRecord])));
        loaded[1] = true;
        if (loaded.every(Boolean)) setActivityLoading(false);
      }, onFailure,
    );
    return () => { firstUnsubscribe(); followupUnsubscribe(); };
  }, [orgId, wsId, agentId]);

  // Unipile's webhook writes accepted status into these Firestore leads.
  // The frontend never receives provider webhooks or holds provider credentials.
  // Using both fields covers leads accepted by different existing workers.
  useEffect(() => {
    setAcceptedByFlag({});
    setAcceptedByStatus({});
    setAcceptedError("");
    setAcceptedLoading(true);
    setShowAllAccepted(false);
    if (!orgId || !wsId || !agentId) return;

    const leadsRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "Leads");
    const completed = [false, false];
    const markLoaded = (index: number) => {
      completed[index] = true;
      if (completed.every(Boolean)) setAcceptedLoading(false);
    };
    const onFailure = (error: Error) => {
      console.error("[Bantico Agents] Accepted connections stream failed:", error);
      setAcceptedError("Couldn't load accepted connections. Check Firestore permissions.");
      setAcceptedLoading(false);
    };
    const unsubscribeFlag = onSnapshot(
      query(leadsRef, where("linkedinConnectionAccepted", "==", true)),
      (snapshot) => {
        setAcceptedByFlag(Object.fromEntries(snapshot.docs.map((lead) =>
          [lead.id, lead.data() as AgRecord])));
        markLoaded(0);
      }, onFailure,
    );
    const unsubscribeStatus = onSnapshot(
      query(leadsRef, where("linkedinConnectionRequestStatus", "==", "accepted")),
      (snapshot) => {
        setAcceptedByStatus(Object.fromEntries(snapshot.docs.map((lead) =>
          [lead.id, lead.data() as AgRecord])));
        markLoaded(1);
      }, onFailure,
    );
    return () => { unsubscribeFlag(); unsubscribeStatus(); };
  }, [orgId, wsId, agentId]);

  const activity = useMemo(() => {
    const leads = { ...firstMessageLeads, ...followUpLeads };
    return Object.entries(leads)
      .flatMap(([id, lead]) => confirmedSentActivity(id, lead, agentId))
      .sort((a, b) => b.at - a.at);
  }, [firstMessageLeads, followUpLeads, agentId]);

  const recipients = useMemo(() => {
    const seen = new Set<string>();
    return activity.filter((event) => {
      if (seen.has(event.leadId)) return false;
      seen.add(event.leadId);
      return true;
    });
  }, [activity]);

  const latestSentMs = activity[0]?.at || 0;

  // Live, factual queue diagnostics for accepted LinkedIn invitations.
  // A UI "waiting" label is not proof the backend will send: it must also
  // validate the connection, campaign, quotas and existing conversation.
  const acceptedQueue = useMemo(() => {
    const leads = { ...acceptedByFlag, ...acceptedByStatus };
    return Object.entries(leads).flatMap(([leadId, lead]) => {
      const status = text(lead.agentFirstMessageStatus).toLowerCase();
      const outreach = text(lead.outreachStatus).toLowerCase();
      const sentInvite = Boolean(lead.postAcceptancePending === true ||
        lead.linkedinInviteSentAt || lead.manualConnectionRequestSentAt ||
        lead.linkedinInvitationId || lead.linkedinPreviouslyInvited === true ||
        (lead.outreachSentAt && ["connection_request_sent", "connected", "accepted"].includes(outreach)));
      if (!sentInvite || lead.waitingForConnection === true ||
          lead.excluded === true || lead.excludedFromOutreach === true ||
          lead.doNotContact === true || lead.blocked === true ||
          ["replied", "interested", "excluded", "do_not_contact"].includes(outreach)) return [];
      // Someone already contacted must not be labeled as awaiting an opener.
      if (status === "sent" || lead.agentFirstMessageSentAt ||
          lead.linkedinFirstMessageSentAt || lead.postAcceptanceMessageSentAt ||
          lead.lastOutgoingMessageAt || lead.automatedOpenerSentAt ||
          ["message_sent", "in_conversation"].includes(outreach)) return [];
      const needsAttention = ["blocked", "unknown", "needs_personalization", "failed"].includes(status);
      const processing = status === "sending";
      const displayName = text(lead.displayName) || text(lead.fullName) || text(lead.name) ||
        [text(lead.firstName), text(lead.lastName)].filter(Boolean).join(" ") || "LinkedIn member";
      const photoValue = text(lead.avatarUrl) || text(lead.profilePictureUrl) ||
        text(lead.profilePicture) || text(lead.pictureUrl) || text(lead.photoUrl);
      const photo = /^https?:\/\//i.test(photoValue) ? photoValue : "";
      const state: "attention" | "sending" | "waiting" =
        needsAttention ? "attention" : processing ? "sending" : "waiting";
      return [{
        leadId,
        name: displayName,
        photo,
        company: text(lead.companyName) || text(lead.company),
        at: millis(lead.linkedinConnectionAcceptedAt) || millis(lead.linkedinConnectedAt),
        state,
        error: needsAttention ? text(lead.agentFirstMessageError) : "",
      }];
    }).sort((a, b) => {
      const priority = { attention: 0, sending: 1, waiting: 2 };
      return priority[a.state] - priority[b.state] || b.at - a.at;
    });
  }, [acceptedByFlag, acceptedByStatus]);

  const queueWaiting = acceptedQueue.filter((entry) => entry.state === "waiting").length;
  const queueSending = acceptedQueue.filter((entry) => entry.state === "sending").length;
  const queueAttention = acceptedQueue.filter((entry) => entry.state === "attention").length;


  const status = text(agent?.status).toLowerCase();
  const active =
    agent?.active !== false &&
    (agent?.active === true || ["active", "running", "live"].includes(status)) &&
    !["paused", "stopped", "disabled", "archived"].includes(status);

  const type = text(agent?.type).toLowerCase();
  const typeLabel = AG_TYPE_LABEL[type] || "Agent";
  const isOpportunity = type === "signals";
  const opportunityState = agent?.discovery && typeof agent.discovery === "object" && !Array.isArray(agent.discovery)
    ? agent.discovery as Record<string, unknown> : {};
  const opportunityScanStatus = text(opportunityState.state);
  const opportunityScanError = text(opportunityState.error);
  const opportunityScanCount = Math.max(0, Number(opportunityState.lastMatchedCount || 0));
  const opportunityWarnings = Array.isArray(opportunityState.warnings)
    ? (opportunityState.warnings as unknown[]).map(text).filter(Boolean) : [];

  const sources = useMemo(() => {
    const raw = Array.isArray(agent?.sources) ? (agent?.sources as unknown[]) : [];
    return AG_SOURCES.filter((source) => raw.map(String).includes(source.key));
  }, [agent?.sources]);

  // A visual 300-person goal for outbound work, not an inferred billing limit.
  // Follow-up agents count unique people with a confirmed sent message.
  // ICP agents count only their attributed leads with evidence of outreach.
  const outreachGoal = 300;
  const hasOutreachProgress = type === "icp" || type === "followups";
  const outreachReached = type === "followups"
    ? recipients.length
    : type === "icp"
      ? foundPeople.filter((person) => !person.excluded && person.contacted).length
      : 0;
  const outreachPercent = Math.min(100, Math.round((outreachReached / outreachGoal) * 1000) / 10);

  const followUp =
    agent?.followUp &&
    typeof agent.followUp === "object" &&
    !Array.isArray(agent.followUp)
      ? (agent.followUp as Record<string, unknown>)
      : {};

  const acceptedMessage = text(followUp.afterConnectionAccepted);
  const noReplyMessage = text(followUp.noReply);
  const delayDays = Math.max(0, Number(followUp.delayDays || 0));

  const createdMs = millis(agent?.createdAt);
  const updatedMs = millis(agent?.updatedAt);
  // Ideal customers agent: the backend writes its progress to agent.prospecting.
  // LinkedIn agents write agent.prospecting, Reddit agents agent.redditProspecting.
  const usesLinkedIn = sources.some((source) => source.key === "linkedin");
  const usesReddit = sources.some((source) => source.key === "reddit");
  const asRecord = (value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const linkedInProspecting = asRecord(agent?.prospecting);
  const redditProspecting = asRecord(agent?.redditProspecting);
  const prospecting = usesLinkedIn || !usesReddit ? linkedInProspecting : redditProspecting;
  const prospectingQueuedTotal = Math.max(0, Number(linkedInProspecting.queuedTotal || 0)) +
    (usesReddit ? Math.max(0, Number(redditProspecting.queuedTotal || 0)) : 0);
  const prospectingLastNew = Math.max(0, Number(prospecting.lastNewLeads || 0));
  const prospectingLastQueued = Math.max(0, Number(prospecting.lastQueued || 0));
  const prospectingDetail = text(prospecting.statusDetail);
  const prospectingError = text(prospecting.lastError);
  const prospectingWarnings = Array.isArray(prospecting.lastWarnings)
    ? (prospecting.lastWarnings as unknown[]).map((w) => text(w)).filter(Boolean)
    : [];
  const prospectingStatus = text(prospecting.status);
  const prospectingSearchSummary = text(prospecting.lastSearchSummary);
  const pipelineWaiting = Number((text(linkedInProspecting.statusDetail).match(/^(\d+) LinkedIn requests? waiting/) || [])[1] || 0);
  const redditWaiting = Number((text(redditProspecting.statusDetail).match(/^(\d+) Reddit DMs? waiting/) || [])[1] || 0);
  const prospectingSearchMs = millis(prospecting.lastSearchAtMs);
  const searchChannel = usesLinkedIn || !usesReddit ? "LinkedIn" : "Reddit";
  const queuedLabel = usesLinkedIn && usesReddit ? "Requests & DMs queued" : usesReddit ? "DMs queued" : "Requests queued";
  const lastRunMs = millis(agent?.lastRunAt || agent?.lastScanAt || prospecting.lastRunAtMs);

  // Every email Edit opens the existing two-column review/editor on the Agents
  // page. This is intentional: one canonical editor, no separate stale form.
  const openEditor = () => {
    if (type === "outreach") {
      const detailPath = `/agents/${encodeURIComponent(agentId)}`;
      router.push(`${linkTo("/agents")}?editEmail=${encodeURIComponent(agentId)}&returnTo=${encodeURIComponent(detailPath)}`);
    } else setEditOpen(true);
  };

  const agentRef =
    orgId && wsId && agentId
      ? doc(db, "Organisation", orgId, "WorkSpace", wsId, "Agents", agentId)
      : null;

  const toggleActive = async () => {
    if (!agentRef || busy || !agent) return;
    setActionError("");
    const isLinkedInFollowUp = type === "followups" && sources.some((source) => source.key === "linkedin");
    if (!active && isLinkedInFollowUp && !acceptedMessage) {
      setActionError("Add the first message after a LinkedIn connection is accepted before starting this agent.");
      return;
    }
    setBusy(true);
    try {
      if (!active && isLinkedInFollowUp) {
        const all = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
        const another = all.docs.some((snap) => {
          if (snap.id === agentId) return false;
          const other = snap.data() as AgRecord;
          const otherStatus = text(other.status).toLowerCase();
          return text(other.type).toLowerCase() === "followups" &&
            Array.isArray(other.sources) && other.sources.includes("linkedin") &&
            other.active !== false &&
            (other.active === true || ["active", "running", "live"].includes(otherStatus)) &&
            !["paused", "stopped", "disabled", "archived"].includes(otherStatus);
        });
        if (another) {
          setActionError("Pause the other active LinkedIn Follow-up Agent first. Only one can send first messages for this customer base.");
          return;
        }
      }
       if (type === "outreach") {
         const fn = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
         if (active) {
           await fn({ action:"pause", orgId, wsId, agentId });
         } else {
           // Do not silently start emails through a raw Firestore status toggle.
           if (!confirmEmailStart || !emailStartAcknowledged) { setConfirmEmailStart(true); setEmailStartAcknowledged(false); return; }
           await fn({ action:"start", orgId, wsId, agentId, confirmCopyApproved:true, confirmRecipientsVerified:true, confirmCompliance:true });
           setConfirmEmailStart(false);
           setEmailStartAcknowledged(false);
         }
       } else if (["signals", "competitors", "brandmentions", "keywords"].includes(type)) {
        // Keep the customer Action status and internal Agent status in sync.
        const batch = writeBatch(db);
        const actionRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "actions", agentId);
        const eventRef = doc(collection(actionRef, "events"));
        batch.update(agentRef, {
          active: !active,
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
        });
        batch.set(actionRef, {
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
          lastEventAt: serverTimestamp(),
        }, { merge: true });
        batch.set(eventRef, {
          type: active ? "paused" : "started",
          title: active ? "Work paused" : "Work started",
          message: active ? "This request is paused. No new scans will be started." : "This request is active. Reddit discovery will look for matching conversations where available.",
          visibleToCustomer: true,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        await updateDoc(agentRef, {
          active: !active,
          status: active ? "paused" : "active",
          updatedAt: serverTimestamp(),
        });
      }
    } catch (error) {
      console.error("[Bantico Agents] Could not update agent:", error);
      setActionError("Couldn't change this agent's status. Please check your workspace permissions and try again.");
    } finally {
      setBusy(false);
    }
  };

  const removeAgent = async () => {
    if (!agentRef || busy) return;
    setBusy(true);
    try {
      await deleteDoc(agentRef);
      router.push(linkTo("/agents"));
    } catch (error) {
      console.error("[Bantico Agents] Could not delete agent:", error);
      setBusy(false);
    }
  };

  // Soft-remove a person instead of deleting the shared Leads document. The flags
  // preserve sent/reply history and mark the lead ineligible for future outreach.
  // Sending workers must check these flags immediately before sending.
  const removePersonFromOutreach = async (person: FoundPerson) => {
    if (!orgId || !wsId || !agentId || !person.id) {
      throw new Error("Missing workspace or person ID.");
    }
    const leadRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "Leads", person.id);
    await updateDoc(leadRef, {
      excluded: true,
      excludedFromOutreach: true,
      doNotContact: true,
      outreachStatus: "excluded",
      excludedReason: "removed_by_user",
      // Out of the LinkedIn request queue too; the sender skips excluded people.
      linkedinRequestQueued: false,
      excludedAt: serverTimestamp(),
      excludedByAgentId: agentId,
      updatedAt: serverTimestamp(),
    });
  };

  // Admin diagnostics (raw search numbers, provider errors) are only for the
  // Bantico team with admin tools on. Customers only see plain sentences.
  const showDiagnostics = isAdmin && isInternalAdmin === true && showAdminTools === true && viewAsCustomer !== true;
  // Older agent docs may still hold technical text from before the backend fix.
  const looksTechnical = (value: string) =>
    /unipile|classic|people:|returned|cursor|provider|api\b|status \d{3}|http|\berror code|firestore|quota/i.test(value);
  const customerNote = (() => {
    if (type === "icp") {
      if (prospectingError) return looksTechnical(prospectingError) ? "The last search didn't finish. We're looking into it." : prospectingError;
      if (prospectingSearchSummary && !looksTechnical(prospectingSearchSummary))
        return `Last ${searchChannel} search${prospectingSearchMs ? ` ${ago(prospectingSearchMs)}` : ""}: ${prospectingSearchSummary}`;
      if (prospectingDetail && !looksTechnical(prospectingDetail)) return prospectingDetail;
      return "";
    }
    if (isOpportunity) {
      if (opportunityScanError || opportunitiesError) return "The Reddit search needs attention. We're looking into it.";
      return lastRunMs ? `Last Reddit search ${ago(lastRunMs)}.` : "";
    }
    return "";
  })();

  const isEmailOutreach = type === "outreach";
  const emailFirstCount = emailFirstLeads.length;
  // A completed queue item at step 2 is a confirmed follow-up send by this worker.
  const emailFollowUps = emailQueue.filter(q => Number(q.step) === 2 && text(q.status) === "completed" && millis(q.lastSentAt) > 0);
  const emailSentTotal = emailFirstCount + emailFollowUps.length;
  const emailReplies = emailQueue.filter(q => ["replied", "unsubscribed"].includes(text(q.status))).length;
  const emailWaiting = emailQueue.filter(q => ["pending", "awaiting_reply", "sending"].includes(text(q.status))).length;
  const emailNeedsReview = emailQueue.filter(q => ["needs_review", "blocked"].includes(text(q.status))).length;
  const emailLastSend = Math.max(0, ...emailFirstLeads.map(q => millis(q.emailSentAt)), ...emailFollowUps.map(q => millis(q.lastSentAt)));
  const emailCampaign = asRecord(agent?.campaign);
  const emailLimits = asRecord(emailCampaign.sendingLimits);
  const emailEmailFirst = asRecord(followUp.emailFirst);
  const emailListId = text(agent?.prospectListId);
  const emailAudienceId = text(emailCampaign.audienceId);
  // The historical queue can outlive a list change. Never present those old
  // pending rows as though they belong to the current saved audience.
  const emailQueueMismatch = Boolean(isEmailOutreach && emailAudienceId && emailAudienceInfo &&
    !emailQueueLoading && !emailQueueError && emailQueue.length > 0 &&
    (emailQueue.length > emailAudienceInfo.count || emailQueue.some(item =>
      text(item.audienceId) !== emailAudienceId ||
      text(item.selectionKey) !== `${emailListId}:${emailAudienceId}`)));
  const repairEmailQueue = async () => {
    if (busy || emailRepairBusy || active || !orgId || !wsId || !agentId) return;
    setEmailRepairBusy(true);
    setActionError("");
    try {
      const callable = httpsCallable(getFunctions(db.app, "europe-west3"), "emailOutreachControl");
      await callable({action:"syncQueue",orgId,wsId,agentId});
    } catch (error) {
      console.error("[Bantico email] Queue repair failed", error);
      setActionError(error instanceof Error ? error.message : "Recipient queue could not be verified. Campaign remains paused.");
    } finally { setEmailRepairBusy(false); }
  };

  // Automatic one-shot reconciliation when viewing a legacy paused queue.
  // The backend also does this on Save and in the scheduled worker.  No extra
  // recipient-management button or user confirmation is needed.
  useEffect(() => {
    if (!emailQueueMismatch || active || !emailAudienceId || !orgId || !wsId || !agentId) {
      if (!emailQueueMismatch) autoAudienceSyncAttempt.current = "";
      return;
    }
    const key = `${orgId}/${wsId}/${agentId}:${emailListId}:${emailAudienceId}`;
    if (autoAudienceSyncAttempt.current === key || emailRepairBusy) return;
    autoAudienceSyncAttempt.current = key;
    void repairEmailQueue();
    // The attempted key prevents repeated writes while the queue snapshot updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [emailQueueMismatch, active, orgId, wsId, agentId, emailListId, emailAudienceId]);

  const statusSentence = isOpportunity
    ? (!active ? `Paused. ${opportunities.length} potential matches saved.`
      : opportunityScanStatus === "searching" ? "Searching Reddit for conversations right now."
      : lastRunMs ? `The latest search found ${opportunityScanCount} potential matches. Review them in Actions.`
      : "Started. Waiting for the first Reddit search.")
    : type === "icp"
      ? (!active ? `Paused. ${foundPeople.filter((p) => !p.excluded).length} people found so far.`
        : prospectingStatus === "searching" ? `Searching ${searchChannel} for people that match your filters right now.`
        : usesLinkedIn && usesReddit
          ? `Finding people for you. ${pipelineWaiting} LinkedIn requests and ${redditWaiting} Reddit DMs waiting, one of each every 30 min.`
          : usesReddit
            ? `Finding Reddit posts for you. ${redditWaiting} ${redditWaiting === 1 ? "DM" : "DMs"} waiting, one sent every 30 min.`
            : `Finding people for you. ${pipelineWaiting} connection ${pipelineWaiting === 1 ? "request" : "requests"} waiting, one sent every 30 min.`)
      : isEmailOutreach ? (!active ? `Paused. ${emailSentTotal} confirmed email${emailSentTotal === 1 ? "" : "s"} sent.` : emailSentTotal ? `Running. ${emailFirstCount} first email${emailFirstCount === 1 ? "" : "s"} and ${emailFollowUps.length} follow-up${emailFollowUps.length === 1 ? "" : "s"} sent.` : "Campaign started. No emails have been confirmed sent yet.")
      : (!active ? `Paused. ${activity.length} messages sent so far.`
        : `Follow-ups are running. ${activityLoading ? "…" : activity.length} messages sent${usesLinkedIn ? ", plus a first message to everyone who accepts" : ""}.`);

  const explanation = isOpportunity
    ? "Searches Reddit when started and then every hour, and saves conversations where people ask for a solution like yours. You review the posts before any outreach. It never sends messages."
    : type === "icp"
      ? (usesReddit && !usesLinkedIn
        ? "Searches Reddit for posts that match your filters, checks each person, and sends one DM every 30 minutes with your message."
        : usesReddit
          ? "Searches LinkedIn and Reddit with your filters, checks each person, and sends one LinkedIn request and one Reddit DM every 30 minutes. Your follow-up sends the first LinkedIn message after someone accepts."
          : "Searches LinkedIn with your filters, checks each person, and sends one connection request every 30 minutes. Your follow-up sends the first message after someone accepts.")
      : type === "followups"
        ? (usesLinkedIn
          ? "Watches for newly accepted LinkedIn connections, sends your first message and follows up when there is no reply. Counts only include messages confirmed as sent."
          : "Sends your configured follow-ups when someone is eligible. Counts only include messages confirmed as sent.")
        : isEmailOutreach
          ? "Sends approved email messages to the selected audience during the configured hours. Only confirmed sends are counted; running does not mean an email has already been delivered."
          : "Runs with the configuration saved for this workspace.";

  const progressValue = hasOutreachProgress ? outreachReached : isOpportunity ? opportunities.length : foundPeople.filter((p) => !p.excluded).length;
  const progressPercent = hasOutreachProgress ? outreachPercent : 0;
  const progressNoun = hasOutreachProgress ? `of ${outreachGoal} people reached` : isOpportunity ? "potential matches" : "people found";

  const metrics: Array<{ label: string; value: string; href?: string }> = isEmailOutreach
    ? [
        { label: "Saved audience", value: emailAudienceInfo ? String(emailAudienceInfo.count) : (emailAudienceId ? "…" : "Full list") },
        { label: emailQueueMismatch ? "Old queue (blocked)" : "Queued", value: emailQueueLoading || emailQueueError ? "…" : String(emailQueue.length) },
        { label: "First emails", value: emailLeadsLoading || emailLeadsError ? "…" : String(emailFirstCount) },
        { label: "Follow-ups", value: emailQueueLoading || emailQueueError ? "…" : String(emailFollowUps.length) },
        { label: "Replies", value: emailQueueLoading || emailQueueError ? "…" : String(emailReplies) },
        { label: "Last sent", value: emailLastSend ? ago(emailLastSend) : "Not yet" },
      ]
    : [
        { label: "Status", value: active ? "Running" : "Paused" },
        { label: "Type", value: typeLabel },
        ...(isOpportunity
          ? [{ label: "Potential matches", value: opportunitiesLoading ? "…" : String(opportunities.length), href: `/admin/actions/${encodeURIComponent(agentId)}` }]
          : type === "icp"
            ? [
                { label: "People found", value: String(foundPeople.filter((p) => !p.excluded).length) },
                { label: queuedLabel, value: String(prospectingQueuedTotal) },
              ]
            : [
                { label: "Messages sent", value: activityLoading ? "…" : String(activity.length) },
                ...(usesLinkedIn ? [{ label: "Awaiting first message", value: acceptedLoading || acceptedError ? "…" : String(queueWaiting) }] : []),
              ]),
        { label: "Last run", value: lastRunMs ? ago(lastRunMs) : "Not yet" },
        { label: "Created", value: createdMs ? ago(createdMs) : "–" },
      ];

  const reply = asRecord(agent?.replyAgent);
  const replyMode = ["draft", "auto"].includes(text(reply.mode)) ? text(reply.mode) : "off";
  const setReplyMode = async (next: string) => {
    if (!agentRef || next === replyMode) return;
    try {
      await updateDoc(agentRef, { "replyAgent.mode": next, updatedAt: serverTimestamp() });
    } catch (err) {
      console.error("[Bantico Agents] Could not change reply mode:", err);
      setActionError("Couldn't change the reply mode. Please try again.");
    }
  };

  // Sending hours: LinkedIn invites, first messages and follow-ups only go
  // out inside this window. Saved on every LinkedIn agent of this customer.
  const sendWin = asRecord(agent?.sendingWindow);
  const winOn = sendWin.enabled === true;
  const winZone = text(sendWin.timeZone) || "America/New_York";
  const winStart = Number.isInteger(Number(sendWin.startHour)) ? Number(sendWin.startHour) : 7;
  const winEnd = Number.isInteger(Number(sendWin.endHour)) ? Number(sendWin.endHour) : 17;
  const winZones: [string, string][] = [
    ["America/New_York", "New York (ET)"], ["America/Chicago", "Chicago (CT)"],
    ["America/Denver", "Denver (MT)"], ["America/Los_Angeles", "Los Angeles (PT)"],
    ["Europe/London", "London"], ["Europe/Berlin", "Berlin"],
  ];
  const hourLabel = (h: number) => (h === 0 || h === 24 ? "12am" : h === 12 ? "12pm" : h < 12 ? `${h}am` : `${h - 12}pm`);
  const saveWindow = async (next: Record<string, unknown>) => {
    if (!orgId || !wsId) return;
    const value = { enabled: winOn, timeZone: winZone, startHour: winStart, endHour: winEnd, days: [1, 2, 3, 4, 5], ...next };
    if (Number(value.endHour) <= Number(value.startHour)) {
      setActionError("The end time has to be after the start time.");
      return;
    }
    try {
      const all = await getDocs(collection(db, "Organisation", orgId, "WorkSpace", wsId, "Agents"));
      const targets = all.docs.filter((d) => {
        const src = (d.data() || {}).sources;
        return d.id === agentId || (Array.isArray(src) && src.includes("linkedin"));
      });
      await Promise.all(targets.map((d) => updateDoc(d.ref, { sendingWindow: value, updatedAt: serverTimestamp() })));
    } catch (err) {
      console.error("[Bantico Agents] Could not save sending hours:", err);
      setActionError("Couldn't save the sending hours. Please try again.");
    }
  };

  const diagnostics: Array<[string, string]> = showDiagnostics ? (() => {
    const rows: Array<[string, string]> = [];
    const addFrom = (label: string, p: Record<string, unknown>) => {
      const push = (k: string, v: unknown) => { const t = Array.isArray(v) ? (v as unknown[]).map(text).filter(Boolean).join(" · ") : text(v); if (t) rows.push([`${label} ${k}`, t]); };
      push("debug search", p.debugSearchSummary);
      push("search summary", p.lastSearchSummary);
      push("status", p.status);
      push("status detail", p.statusDetail);
      push("last error", p.lastError);
      push("debug error", p.debugError);
      push("admin warnings", p.adminWarnings);
      push("warnings", p.lastWarnings);
      if (millis(p.lastSearchAtMs)) rows.push([`${label} last search`, ago(millis(p.lastSearchAtMs))]);
    };
    if (usesLinkedIn || !usesReddit) addFrom("LinkedIn", linkedInProspecting);
    if (usesReddit) addFrom("Reddit", redditProspecting);
    if (isOpportunity) {
      if (opportunityScanStatus) rows.push(["Discovery state", opportunityScanStatus]);
      if (opportunityScanError) rows.push(["Discovery error", opportunityScanError]);
      if (opportunityWarnings.length) rows.push(["Discovery warnings", opportunityWarnings.join(" · ")]);
      if (opportunitiesError) rows.push(["Findings read", opportunitiesError]);
    }
    if (type === "followups" && replyMode !== "off") {
      const st = asRecord(agent?.replyAgentStatus);
      (["reddit", "linkedin"] as const).forEach((k) => {
        const s = asRecord(st[k]);
        if (!millis(s.lastRunAtMs)) return;
        const notes = Array.isArray(s.notes) ? (s.notes as unknown[]).map(text).filter(Boolean) : [];
        rows.push([`Replies ${k}`, `checked ${ago(millis(s.lastRunAtMs))} · ${Number(s.leads || 0)} leads with a chat · ${Number(s.checked || 0)} chats looked at · ${Number(s.repliesWritten || 0)} replies written${notes.length ? ` · ${notes.slice(0, 2).join(" · ")}` : ""}`]);
      });
    }
    return rows;
  })() : [];

  const UpDown = () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 6l3-3 3 3M5 10l3 3 3-3" /></svg>
  );
  const FilterIcon = () => (
    <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" aria-hidden="true"><path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" /></svg>
  );

  // Per day, last 30 days (Mixpanel line chart instead of the old running total).
  const trend = (() => {
    const days = 30;
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const first = start.getTime() - (days - 1) * 86_400_000;
    const labels = Array.from({ length: days }, (_, i) =>
      new Date(first + i * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric" }));
    const bucket = (times: number[]) => {
      const out = Array.from({ length: days }, () => 0);
      times.forEach((ms) => {
        const i = Math.floor((ms - first) / 86_400_000);
        if (ms && i >= 0 && i < days) out[i] += 1;
      });
      return out;
    };
    const series: Series[] = isEmailOutreach
      ? [
          { name: "First emails", color: MP.purple, values: bucket(emailFirstLeads.map(l => millis(l.emailSentAt))) },
          { name: "Follow-ups", color: MP.coral, values: bucket(emailFollowUps.map(q => millis(q.lastSentAt))) },
        ]
      : isOpportunity
      ? [{ name: "Matches", color: MP.purple, values: bucket(opportunities.map((o) => millis(o.firstSeenAt) || millis(o.lastSeenAt))) }]
      : type === "icp"
        ? [
            { name: "Found", color: MP.purple, values: bucket(foundPeople.filter((p) => !p.excluded).map((p) => p.foundAt || p.at)) },
            { name: "Contacted", color: MP.coral, values: bucket(foundPeople.filter((p) => !p.excluded && p.contacted).map((p) => p.sentAt)) },
          ]
        : [
            { name: "First messages", color: MP.purple, values: bucket(activity.filter((x) => x.kind === "first").map((x) => x.at)) },
            { name: "Follow-ups", color: MP.coral, values: bucket(activity.filter((x) => x.kind === "followup").map((x) => x.at)) },
          ];
    return { labels, series };
  })();

  if (agent === undefined) {
    return (
      <main className="vd-page">
        <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
        <div className="vd-col">
          <div className="vd-skel" style={{ width: 110, height: 34 }} />
          <div className="vd-hero">
            <div><div className="vd-skel" style={{ width: 86, height: 86, borderRadius: "50%" }} /><div className="vd-skel" style={{ width: 200, height: 22, marginTop: 24 }} /></div>
            <div><div className="vd-skel" style={{ width: "100%", height: 64 }} /></div>
          </div>
        </div>
      </main>
    );
  }

  if (agent === null) {
    return (
      <main className="vd-page">
        <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
        <div className="vd-col">
          <div className="vd-empty">
            <span className="vd-emptyTitle">Agent not found</span>
            <span>It may have been removed.</span>
            <Link className="vd-pill" href={linkTo("/agents")}>Back to agents</Link>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="vd-page">
      <style dangerouslySetInnerHTML={{ __html: CSS + MP_CSS }} />
      <div className="ag2-wrap">
        <Link className="ag2-back" href={linkTo("/agents")}>
          <ArrowLeft size={14} strokeWidth={2} aria-hidden="true" />
          Agents
        </Link>

        <header className="ag2-head">
          <div className="ag2-titleRow">
            <h1 className="ag2-title">{text(agent.name) || "Untitled agent"}</h1>
            <span className={`ag2-status${active ? " is-on" : ""}`}>{active ? "Running" : "Paused"}</span>
            <span className="ag2-type">{typeLabel}</span>
            {sources.map((source) => (
              <span key={source.key} className="ag2-src"><SourceMark source={source.key} size={14} />{source.label}</span>
            ))}
          </div>
          <div className="ag2-actions">
            <button type="button" className="ag2-btn" onClick={openEditor}>
              <Pencil size={14} strokeWidth={2} aria-hidden="true" />
              Edit
            </button>
            <button type="button" className={`ag2-btn${active ? "" : " is-primary"}`} disabled={busy || emailRepairBusy || (!active && emailQueueMismatch)} onClick={() => void toggleActive()}>
              {active ? <Pause size={14} strokeWidth={2} aria-hidden="true" /> : <Play size={14} strokeWidth={2} aria-hidden="true" />}
              {busy ? "Working…" : active ? "Pause" : "Start"}
            </button>
            <div className="vd-menuWrap">
              <button type="button" className={`ag2-btn ag2-icon${menuOpen ? " is-on" : ""}`} aria-label="More" aria-expanded={menuOpen}
                onClick={() => { setMenuOpen((open) => !open); setConfirmDelete(false); }}>
                <MoreHorizontal size={16} strokeWidth={2} />
              </button>
              {menuOpen ? (
                <div className="vd-menu">
                  <a className="vd-menuItem" href="#agent-configuration" onClick={() => setMenuOpen(false)}>Configuration</a>
                  {isOpportunity ? (
                    <Link className="vd-menuItem" href={`/admin/actions/${encodeURIComponent(agentId)}`}>Open findings in Actions</Link>
                  ) : null}
                  {confirmDelete ? (
                    <div className="vd-menuConfirm">
                      <span>Delete this agent?</span>
                      <div>
                        <button type="button" className="vd-pill vd-pillSm" disabled={busy} onClick={() => setConfirmDelete(false)}>Cancel</button>
                        <button type="button" className="vd-pill vd-pillSm vd-danger" disabled={busy} onClick={() => void removeAgent()}>
                          <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" /> Delete
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" className="vd-menuItem vd-danger" onClick={() => setConfirmDelete(true)}>Delete agent</button>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <p className="ag2-sentence">{statusSentence}</p>

        {actionError ? <div role="alert" className="ag2-alert">{actionError}<button type="button" aria-label="Dismiss" onClick={() => setActionError("")}><X size={14} /></button></div> : null}
        {notice ? <div role="status" className="ag2-notice">{notice}<button type="button" aria-label="Dismiss" onClick={() => setNotice("")}><X size={14} /></button></div> : null}

        <div className="ag2-kpis">
          {(isEmailOutreach ? [] : hasOutreachProgress
            ? [{ label: progressNoun.replace(/^of \d+ /, ""), value: String(progressValue) }]
            : [{ label: progressNoun, value: String(progressValue) }]
          ).concat(metrics.filter((m) => m.label !== "Status" && m.label !== "Type")).map((m) => (
            <div key={m.label} className="ag2-kpi">
              <span>{m.label.charAt(0).toUpperCase() + m.label.slice(1)}</span>
              {"href" in m && m.href ? <Link href={m.href as string}>{m.value}</Link> : <strong>{m.value}</strong>}
            </div>
          ))}
        </div>

        {emailQueueMismatch ? <div className="ag2-alert" role="status" style={{display:"flex",alignItems:"center",gap:12,flexWrap:"wrap"}}>
          <span><strong>{emailRepairBusy ? "Updating recipients automatically…" : "Recipient list synchronization required."}</strong> {emailRepairBusy ? "The campaign remains paused while Bantico verifies the saved audience." : "Sending is blocked until the backend confirms the recipients. If an earlier email has an uncertain status, Bantico will pause for review instead of deleting records."}</span>
        </div> : null}
        <p className="ag2-explain">{explanation}{customerNote ? <> <span className="ag2-noteInline">{customerNote}</span></> : null}</p>

        <section className="ag2-chartCard">
          <header className="ag2-chartHead">
            <h2>{type === "icp" ? "Found and contacted" : isOpportunity ? "Matches found" : isEmailOutreach ? "Emails sent" : "Messages sent"}</h2>
            <span>Per day, last 30 days</span>
          </header>
          <div className="ag2-chartBody">
            <div className="mp-legend">
              {trend.series.map((sr) => <span key={sr.name}><i style={{ background: sr.color }} />{sr.name}</span>)}
            </div>
            <TimeChart labels={trend.labels} series={trend.series} height={240} />
          </div>
        </section>
      </div>

      <div className="vd-col">
        <div className="vd-cards">
          {isEmailOutreach ? (
            <>
              <section className="vd-card is-wide">
                <div className="ag2-cardHead"><div><h2 className="vd-cardTitle">Email delivery</h2><p className="vd-cardSub">Actual activity from this campaign's sending queue</p></div></div>
                {(emailQueueError || emailLeadsError) ? <p className="vd-cardEmpty" role="alert">{emailQueueError || emailLeadsError}</p> : null}
                <div className="ag2-email-summary">
                  <div><span>Waiting to send</span><strong>{emailQueueLoading ? "…" : emailWaiting}</strong></div>
                  <div><span>First emails sent</span><strong>{emailLeadsLoading ? "…" : emailFirstCount}</strong></div>
                  <div><span>Follow-ups sent</span><strong>{emailQueueLoading ? "…" : emailFollowUps.length}</strong></div>
                  <div><span>Replies / opt-outs</span><strong>{emailQueueLoading ? "…" : emailReplies}</strong></div>
                  <div><span>Needs review</span><strong>{emailQueueLoading ? "…" : emailNeedsReview}</strong></div>
                </div>
                {emailNeedsReview ? <p className="ag2-email-attention">Some messages need review. Check your email system logs before resuming if sending has stopped.</p> : null}
                {!emailQueueLoading && !emailQueueError && emailQueue.length === 0 ? <p className="vd-cardEmpty">No messages are queued yet. A new campaign can show Running before its first scheduled worker check. Check the queue and worker logs if it remains empty.</p> : null}
                {emailQueue.length > 0 ? <div className="ag2-email-queue-rows">{emailQueue.slice().sort((a,b) => millis(b.lastSentAt || b.createdAt) - millis(a.lastSentAt || a.createdAt)).slice(0,8).map(item => <div className="ag2-email-queue-row" key={String(item.id)}><span>{text(item.email) || "Recipient"}</span><small>{text(item.status).replaceAll("_", " ") || "pending"}</small></div>)}</div> : null}
              </section>
              <section className="vd-card is-wide" id="agent-configuration">
                <div className="ag2-cardHead"><div><h2 className="vd-cardTitle">Campaign settings</h2><p className="vd-cardSub">Saved recipient selection and sending policy</p></div><button type="button" className="ag2-btn" onClick={openEditor}><Pencil size={14} /> Edit &amp; preview</button></div>
                <div className="vd-config">
                  <div className="vd-configRow"><span>Recipients</span><div><strong>{emailAudienceInfo ? `${emailAudienceInfo.name} (${emailAudienceInfo.count})` : emailAudienceId ? "Saved audience" : emailListId ? "Full contact list" : "Not selected"}</strong></div></div>
                  <div className="vd-configRow"><span>Sending caps</span><div><strong>{Number(emailLimits.perMailboxPerDay) || "–"} per inbox/day · {Number(emailLimits.totalPerDay) || "–"} total/day</strong></div></div>
                  <div className="vd-configRow"><span>Min. spacing</span><div><strong>{Number(emailLimits.minGapMinutes) || "–"} minutes</strong></div></div>
                  <div className="vd-configRow"><span>Sending window</span><div><strong>{Array.isArray(sendWin.days) ? sendWin.days.map(x => ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][Number(x)]).join(", ") : "Not specified"} · {hourLabel(winStart)}–{hourLabel(winEnd)} · {winZone}</strong></div></div>
                  <div className="vd-configRow"><span>Email subject</span><div><p className="vd-msg">{text(emailEmailFirst.subject) || "Not set"}</p></div></div>
                  <div className="vd-configRow"><span>Follow-up</span><div><strong>{text(followUp.noReply) ? `After ${Number(followUp.delayDays) || 3} days` : "Disabled"}</strong></div></div>
                </div>
                <p className="vd-cardFoot">To review the full email, signature, follow-up, and audience, choose Edit &amp; preview.</p>
              </section>
            </>
          ) : null}

          {type === "followups" ? (
            <>
              <section className="vd-card" id="agent-deliveries">
                <h2 className="vd-cardTitle">Messages sent</h2>
                <p className="vd-cardSub">{activityLoading ? "Loading…" : `${activity.length} confirmed`}</p>
                <div className="vd-rows">
                  {activityError ? <p className="vd-cardEmpty">{activityError}</p> :
                    !activityLoading && activity.length === 0 ? <p className="vd-cardEmpty">Confirmed sends appear here automatically.</p> :
                    activity.slice(0, showAllActivity ? undefined : 5).map((item) => (
                      <a key={item.key} className="vd-row" href={linkTo(`/connections?lead=${encodeURIComponent(item.leadId)}&channel=linkedin`)}
                        title={new Date(item.at).toLocaleString()}>
                        <RecipientAvatar person={item} size="small" />
                        <span className="vd-rowName">{item.name}</span>
                        <span className="vd-chip">{item.replied ? "Replied" : item.kind === "followup" ? "Follow-up" : "First message"}</span>
                        <span className="vd-rowTime">{ago(item.at)}</span>
                      </a>
                    ))}
                </div>
                {activity.length > 5 ? (
                  <button type="button" className="vd-more" onClick={() => setShowAllActivity((v) => !v)}>
                    {showAllActivity ? "Show fewer" : `Show all ${activity.length}`}
                  </button>
                ) : null}
              </section>
              {usesLinkedIn ? (
                <section className="vd-card">
                  <h2 className="vd-cardTitle">Accepted, waiting</h2>
                  <p className="vd-cardSub">
                    {acceptedLoading || acceptedError ? "…" : `${queueWaiting} waiting · ${queueSending} sending${queueAttention ? ` · ${queueAttention} need review` : ""}`}
                  </p>
                  <div className="vd-rows">
                    {acceptedError ? <p className="vd-cardEmpty">{acceptedError}</p> :
                      !acceptedLoading && acceptedQueue.length === 0 ? <p className="vd-cardEmpty">New accepted connections wait here until their first message is sent.</p> :
                      acceptedQueue.slice(0, showAllAccepted ? undefined : 5).map((item) => (
                        <a key={item.leadId} className="vd-row" href={linkTo(`/connections?lead=${encodeURIComponent(item.leadId)}&channel=status`)}>
                          <RecipientAvatar person={item} size="small" />
                          <span className="vd-rowName">{item.name}</span>
                          <span className="vd-chip">{item.state === "attention" ? "Needs review" : item.state === "sending" ? "Sending" : "Waiting"}</span>
                          <span className="vd-rowTime">{item.at ? ago(item.at) : ""}</span>
                        </a>
                      ))}
                  </div>
                  {acceptedQueue.length > 5 ? (
                    <button type="button" className="vd-more" onClick={() => setShowAllAccepted((v) => !v)}>
                      {showAllAccepted ? "Show fewer" : `Show all ${acceptedQueue.length}`}
                    </button>
                  ) : null}
                </section>
              ) : null}
            </>
          ) : null}

          {isOpportunity ? (
            <section className="vd-card is-wide">
              <h2 className="vd-cardTitle">Potential matches</h2>
              <p className="vd-cardSub">{opportunitiesLoading ? "Loading…" : `${opportunities.length} saved for review`}</p>
              <div className="vd-rows">
                {opportunities.slice(0, 8).map((item) => (
                  <Link key={text(item.id)} className="vd-row" href={`/admin/actions/${encodeURIComponent(agentId)}`}>
                    <SourceMark source="reddit" size={14} />
                    <span className="vd-rowName">{text(item.title) || text(item.postTitle) || text(item.subreddit) || "Reddit post"}</span>
                    <span className="vd-rowTime">{ago(millis(item.lastSeenAt) || millis(item.firstSeenAt))}</span>
                  </Link>
                ))}
                {!opportunitiesLoading && !opportunities.length ? <p className="vd-cardEmpty">Matching conversations appear here after a search.</p> : null}
              </div>
            </section>
          ) : null}

          {type === "followups" ? (
            <section className="vd-card">
              <h2 className="vd-cardTitle">When they reply</h2>
              <p className="vd-cardSub">{replyMode === "off" ? "You handle replies." : replyMode === "draft"
                ? "A draft waits in the Inbox for you to send."
                : "Replies go out on their own after 5–25 min. Tricky questions still come to you."}</p>
              <div className="vd-options">
                {([["off", "I reply myself"], ["draft", "Draft for me"], ["auto", "Send automatically"]] as const).map(([key, label]) => (
                  <button key={key} type="button" className="vd-option" aria-pressed={replyMode === key} onClick={() => void setReplyMode(key)}>
                    <span>{label}</span>{replyMode === key ? <Check size={15} strokeWidth={2} aria-hidden="true" /> : null}
                  </button>
                ))}
              </div>
              {replyMode !== "off" && (text(reply.link) || text(reply.goal)) ? (
                <p className="vd-cardFoot">{text(reply.goal)}{text(reply.goal) && text(reply.link) ? " · " : ""}{text(reply.link)}</p>
              ) : null}
            </section>
          ) : null}

          {usesLinkedIn ? (
            <section className={`vd-card vd-hoursCard ${type === "followups" ? "" : "is-wide"}`}>
              <div className="vd-hoursHead">
                <div>
                  <h2 className="vd-cardTitle">Sending hours</h2>
                  <p className="vd-cardSub">{winOn
                    ? `Weekdays, ${hourLabel(winStart)} to ${hourLabel(winEnd)}`
                    : "Any time of day"}</p>
                </div>
                <button type="button" role="switch" aria-checked={winOn}
                  aria-label="Only send during business hours"
                  className={`vd-switch ${winOn ? "is-on" : ""}`}
                  onClick={() => void saveWindow({ enabled: !winOn })}>
                  <span />
                </button>
              </div>
              {winOn ? (
                <div className="vd-hoursRow">
                  <span className="vd-hoursDays">Mon–Fri</span>
                  <VdSelect label="From" value={winStart}
                    options={Array.from({ length: 24 }, (_, h) => [h, hourLabel(h)] as [number, string])}
                    onChange={(h) => void saveWindow({ startHour: h })} />
                  <span className="vd-hoursDash">–</span>
                  <VdSelect label="Until" value={winEnd}
                    options={Array.from({ length: 24 }, (_, h) => [h + 1, hourLabel(h + 1)] as [number, string])}
                    onChange={(h) => void saveWindow({ endHour: h })} />
                  <VdSelect label="Time zone" value={winZone} options={winZones} className="vd-selZone"
                    onChange={(z) => void saveWindow({ timeZone: z })} />
                </div>
              ) : null}
              <p className="vd-cardFoot">Requests and messages due outside these hours wait until the next window. Applies to all LinkedIn agents.</p>
            </section>
          ) : null}

          {!isEmailOutreach ? <section className="vd-card is-wide" id="agent-configuration">
            <div className="ag2-cardHead">
              <div>
                <h2 className="vd-cardTitle">Configuration</h2>
                <p className="vd-cardSub">What this agent works with</p>
              </div>
              <button type="button" className="ag2-btn" onClick={openEditor}>
                <Pencil size={14} strokeWidth={2} aria-hidden="true" />
                Edit
              </button>
            </div>
            <div className="vd-config">
              {text(agent.description) ? <div className="vd-configRow"><span>Description</span><div><p className="vd-msg">{text(agent.description)}</p></div></div> : null}
              <div className="vd-configRow"><span>Channels</span><div>{sources.length ? <div className="vd-tags">{sources.map((s) => <span key={s.key} className="vd-tag"><SourceMark source={s.key} size={13} />{s.label}</span>)}</div> : <strong>Not set</strong>}</div></div>
              {type === "followups" ? (
                <>
                  <div className="vd-configRow"><span>After connection accepted</span><div><p className="vd-msg">{acceptedMessage || "No message set."}</p></div></div>
                  <div className="vd-configRow"><span>No-reply follow-up</span><div><p className="vd-msg">{noReplyMessage || "No message set."}</p></div></div>
                  {delayDays ? <div className="vd-configRow"><span>Wait between messages</span><div><strong>{delayDays} day{delayDays === 1 ? "" : "s"}</strong></div></div> : null}
                </>
              ) : null}
              {type === "signals" ? (
                <>
                  <div className="vd-configRow"><span>Offer</span><div><strong>{text(agent.offer) || "Not set"}</strong></div></div>
                  <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
                </>
              ) : null}
              {type === "competitors" ? (
                <>
                  <div className="vd-configRow"><span>Domains</span><div><StringList values={agent.domains} /></div></div>
                  <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
                </>
              ) : null}
              {type === "keywords" ? (
                <div className="vd-configRow"><span>Keywords</span><div><StringList values={agent.keywords} /></div></div>
              ) : null}
              {type === "icp" ? (
                <>
                  <div className="vd-configRow"><span>Industries</span><div>
                    {Array.isArray(agent.targetIndustries) && agent.targetIndustries.some((value) => text(value)) ? (
                      <StringList values={agent.targetIndustries} />
                    ) : text(agent.industry) ? (
                      <strong>{text(agent.industry)}</strong>
                    ) : Array.isArray(agent.targetIndustryIds) && agent.targetIndustryIds.length ? (
                      <strong>{agent.targetIndustryIds.length} selected</strong>
                    ) : <strong>Not set</strong>}
                  </div></div>
                  <div className="vd-configRow"><span>Job titles</span><div><StringList values={agent.titles} /></div></div>
                  <div className="vd-configRow"><span>Locations</span><div><StringList values={agent.locations} /></div></div>
                  <div className="vd-configRow"><span>Company size</span><div><strong>{(() => {
                    const min = Number(agent.companySizeMin || 0);
                    const max = Number(agent.companySizeMax || 0);
                    if (!min && !max) return "Any size";
                    if (min && max) return `${min}–${max} employees`;
                    return min ? `${min}+ employees` : `Up to ${max} employees`;
                  })()}</strong></div></div>
                  {usesReddit ? (
                    <>
                      <div className="vd-configRow"><span>Reddit topics</span><div><StringList values={agent.redditKeywords} /></div></div>
                      <div className="vd-configRow"><span>Subreddits</span><div><StringList values={agent.subreddits} /></div></div>
                      <div className="vd-configRow"><span>Skip posts that mention</span><div><StringList values={agent.redditExcludeKeywords} /></div></div>
                    </>
                  ) : null}
                </>
              ) : null}
            </div>
          </section> : null}

          {showDiagnostics && diagnostics.length ? (
            <section className="vd-card is-wide">
              <h2 className="vd-cardTitle">Diagnostics</h2>
              <p className="vd-cardSub">Only visible to the Bantico team</p>
              <div className="vd-config">
                {diagnostics.map(([label, value], i) => (
                  <div key={`${label}-${i}`} className="vd-configRow"><span>{label}</span><div><p className="vd-msg vd-mono">{value}</p></div></div>
                ))}
              </div>
            </section>
          ) : null}

          {/* Everyone found, queued, contacted or removed, with ••• to exclude a person.
              Follow-ups list the people from all LinkedIn tests in this workspace. */}
          {type === "icp" || (type === "followups" && sources.some((source) => source.key === "linkedin")) ? (
            <OutreachList
              people={foundPeople}
              onRemovePerson={removePersonFromOutreach}
            />
          ) : null}
        </div>
      </div>

      {isEmailOutreach && confirmEmailStart ? (
        <div className="ag2-email-confirm-overlay" role="presentation" onMouseDown={e => { if (e.target === e.currentTarget && !busy) { setConfirmEmailStart(false); setEmailStartAcknowledged(false); } }}>
          <section className="ag2-email-confirm" role="alertdialog" aria-modal="true" aria-labelledby="ag2-email-confirm-title">
            <div className="ag2-email-confirm-head"><h2 id="ag2-email-confirm-title">Start email campaign?</h2><button type="button" aria-label="Close" disabled={busy} onClick={() => { setConfirmEmailStart(false); setEmailStartAcknowledged(false); }}><X size={17} /></button></div>
            <p>This enables sending to your saved audience using the campaign's approved messages, schedule, and daily limits.</p>
            <label className="ag2-email-confirm-check"><input type="checkbox" checked={emailStartAcknowledged} disabled={busy} onChange={e => setEmailStartAcknowledged(e.target.checked)}/><span>I confirm that the recipients, approved messages, and opt-out details are correct.</span></label>
            <div className="ag2-email-confirm-actions"><button type="button" onClick={() => { setConfirmEmailStart(false); setEmailStartAcknowledged(false); }} disabled={busy}>Cancel</button><button type="button" disabled={busy || !emailStartAcknowledged} onClick={() => void toggleActive()}>{busy ? "Starting…" : "Start campaign"}</button></div>
          </section>
        </div>
      ) : null}

      {agent && type !== "outreach" ? (
        <EditAgentModal
          open={editOpen}
          agent={agent}
          agentRef={agentRef}
          active={active}
          orgId={orgId}
          wsId={wsId}
          onClose={() => setEditOpen(false)}
          onSaved={(note) => {
            setEditOpen(false);
            setNotice(note);
          }}
        />
      ) : null}
    </main>
  );
}

/* ---------------- Edit agent ---------------- */
/*
 * Change what an agent works with: name, targeting and messages.
 * Targeting changes pause a running Prospect Finder (same rule as before),
 * so the next search starts cleanly with the new filters after Start.
 */

/* People in the queue and people already contacted, as a simple list with ••• to exclude. */
type OlTab = "upcoming" | "sent" | "removed";

function OutreachList({ people, onRemovePerson }: {
  people: FoundPerson[];
  onRemovePerson: (person: FoundPerson) => Promise<void>;
}) {
  const [tab, setTab] = useState<OlTab>("upcoming");
  const [showAll, setShowAll] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!menuFor) return;
    const close = (event: PointerEvent) => {
      if (!(event.target instanceof Element && event.target.closest(".ol-menuWrap"))) setMenuFor(null);
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, [menuFor]);

  // Up next = everyone who will still get something from us: not contacted yet,
  // or accepted and still waiting for the first message.
  const stage = (p: FoundPerson): OlTab => {
    if (ptStage(p) === "removed" || p.approval === "rejected") return "removed";
    if (!p.contacted) return "upcoming";
    if (p.connectedAt && !p.firstMessageAt && !["replied", "interested", "qualified", "meeting", "booked"].includes(p.status.toLowerCase())) return "upcoming";
    return "sent";
  };
  const nextLabel = (p: FoundPerson) => {
    if (p.contacted) return "Next: first message";
    if (p.inQueue) return "In queue";
    if (["pending", "needs_review"].includes(p.approval)) return "Waiting for approval";
    if (p.fit === "unsure") return "Unsure fit";
    return "Found";
  };
  // In queue first, then accepted, then everyone else; oldest first within each.
  const rank = (p: FoundPerson) => (p.inQueue ? 0 : p.contacted ? 1 : 2);
  const lists: Record<OlTab, FoundPerson[]> = {
    upcoming: people.filter((p) => stage(p) === "upcoming").sort((a, b) => rank(a) - rank(b) || (a.at || a.foundAt) - (b.at || b.foundAt)),
    sent: people.filter((p) => stage(p) === "sent").sort((a, b) => (b.sentAt || b.emailAt) - (a.sentAt || a.emailAt)),
    removed: people.filter((p) => stage(p) === "removed").sort((a, b) => (b.foundAt || b.at) - (a.foundAt || a.at)),
  };
  const rows = lists[tab];

  const exclude = async (person: FoundPerson) => {
    setBusy(person.id);
    setError("");
    try {
      await onRemovePerson(person);
      setConfirmFor(null);
    } catch {
      setError("Couldn't exclude this person. Try again.");
    } finally {
      setBusy(null);
    }
  };

  const tabs: { key: OlTab; label: string }[] = [
    { key: "upcoming", label: "Up next" }, { key: "sent", label: "Already contacted" }, { key: "removed", label: "Excluded" },
  ];

  const q = search.trim().toLowerCase();
  const filtered = q ? rows.filter((p) => [p.name, p.headline, p.company, p.location].some((v) => v.toLowerCase().includes(q))) : rows;
  const visible = showAll ? filtered : filtered.slice(0, 25);

  return (
    <section className="ol-card" id="agent-people">
      <div className="ol-top">
        <span className="ol-count">{filtered.length.toLocaleString()} people</span>
        <label className="ol-search">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></svg>
          <input value={search} onChange={(e) => { setSearch(e.target.value); setShowAll(false); }} placeholder="Search name, company, title" />
        </label>
      </div>
      <div className="ol-filters" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} type="button" role="tab" aria-selected={tab === t.key}
            className={`ol-pill${tab === t.key ? " is-on" : ""}`}
            onClick={() => { setTab(t.key); setShowAll(false); setMenuFor(null); setConfirmFor(null); }}>
            {t.label} <span>{lists[t.key].length}</span>
          </button>
        ))}
        <span className="ol-hint">Exclude anyone who isn't a good fit before we reach out.</span>
      </div>
      {error ? <p className="ol-empty" role="alert">{error}</p> : null}
      <div className="ol-table" role="table">
        <div className="ol-tr ol-th" role="row">
          <span>Name</span><span>Company</span><span>Location</span><span>Status</span><span>{tab === "sent" ? "Contacted" : "Found"}</span><span />
        </div>
        {!filtered.length ? (
          <p className="ol-empty">{q ? "No one matches that search." : tab === "upcoming" ? "Nobody is waiting to be contacted right now." : tab === "sent" ? "Nobody has been contacted yet." : "Nobody was excluded."}</p>
        ) : visible.map((p) => {
          const st = ptStatus(p);
          const when = tab === "sent" ? (p.sentAt || p.emailAt) : p.foundAt || p.at;
          const label = tab === "upcoming" ? nextLabel(p) : st.label;
          return (
            <div key={p.id} className="ol-tr" role="row">
              <span className="ol-person">
                <RecipientAvatar person={p} size="small" />
                <span className="ol-who">
                  {p.profileUrl ? <a className="ol-name" href={p.profileUrl} target="_blank" rel="noreferrer">{p.name}</a>
                    : <span className="ol-name">{p.name}</span>}
                  <span className="ol-sub" title={tab === "removed" ? p.removedReason : p.headline}>{tab === "removed" ? p.removedReason : p.headline || "–"}</span>
                </span>
              </span>
              <span className="ol-cell" title={p.company}>{p.company || "–"}</span>
              <span className="ol-cell ol-dim" title={p.location}>{p.location || "–"}</span>
              <span className="ol-cell"><span className="ol-tag">{label}</span></span>
              <span className="ol-cell ol-dim">{when ? ago(when) : "–"}</span>
              <span className="ol-act">
                {confirmFor === p.id ? (
                  <span className="ol-confirm">
                    <button type="button" className="ol-yes" disabled={busy === p.id} onClick={() => void exclude(p)}>{busy === p.id ? "Excluding…" : "Exclude"}</button>
                    <button type="button" disabled={busy === p.id} onClick={() => setConfirmFor(null)}>Cancel</button>
                  </span>
                ) : tab === "removed" ? null : (
                  <span className="ol-menuWrap">
                    <button type="button" className="ol-more" aria-label={`More actions for ${p.name}`} aria-haspopup="menu"
                      aria-expanded={menuFor === p.id} onClick={() => setMenuFor(menuFor === p.id ? null : p.id)}>
                      <MoreHorizontal size={17} strokeWidth={1.9} />
                    </button>
                    {menuFor === p.id ? (
                      <span className="ol-menu" role="menu">
                        <button type="button" role="menuitem" onClick={() => { setMenuFor(null); setConfirmFor(p.id); }}>
                          <Trash2 size={14} strokeWidth={1.8} /> Exclude from outreach
                        </button>
                      </span>
                    ) : null}
                  </span>
                )}
              </span>
            </div>
          );
        })}
      </div>
      {filtered.length > 25 ? (
        <div className="ol-foot">
          <span>Showing {visible.length} of {filtered.length.toLocaleString()}</span>
          <button type="button" className="ol-pill" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : "Show all"}</button>
        </div>
      ) : null}
    </section>
  );
}

type PtTab = "all" | "found" | "queued" | "contacted" | "connected" | "removed";


function ptStatus(p: FoundPerson): { label: string; tone: "grey" | "purple" | "teal" | "coral" } {
  const raw = p.status.toLowerCase();
  if (p.excluded && !p.contacted) return { label: "Removed", tone: "grey" };
  if (["replied", "interested", "qualified", "meeting", "booked"].includes(raw)) return { label: raw === "replied" ? "Replied" : raw[0].toUpperCase() + raw.slice(1), tone: "coral" };
  if (p.connectedAt) return { label: p.firstMessageAt ? "Messaged" : "Connected", tone: "teal" };
  if (p.contacted) return { label: p.emailAt && !p.sentAt ? "Emailed" : "Request sent", tone: "purple" };
  if (p.inQueue) return { label: "In queue", tone: "purple" };
  if (p.fit === "unsure") return { label: "Found · unsure fit", tone: "grey" };
  return { label: "Found", tone: "grey" };
}

/** Which tab a person belongs to (removed people only show under Removed). */
function ptStage(p: FoundPerson): Exclude<PtTab, "all"> {
  if (p.excluded && !p.contacted) return "removed";
  if (p.connectedAt) return "connected";
  if (p.contacted) return "contacted";
  if (p.inQueue) return "queued";
  return "found";
}

function EditListField({ label, values, onChange, placeholder }: { label: string; values: string[]; onChange: (v: string[]) => void; placeholder: string }) {
  const [draft, setDraft] = useState("");
  const add = (raw: string) => {
    const parts = raw.split(/[,;\n]+/).map((v) => v.replace(/\s+/g, " ").trim()).filter(Boolean);
    if (!parts.length) return;
    const merged = [...values];
    parts.forEach((p) => { if (!merged.some((m) => m.toLowerCase() === p.toLowerCase())) merged.push(p); });
    onChange(merged.slice(0, 40));
    setDraft("");
  };
  return (
    <div className="ag-field">
      <span className="ag-field-label">{label}</span>
      <div className="ag-list-row">
        <div className="ag-control">
          <input
            className="ag-input"
            value={draft}
            placeholder={placeholder}
            onChange={(e) => {
              const v = e.target.value;
              if (/[,;]/.test(v)) { add(v); return; }
              setDraft(v);
            }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(draft); } }}
            onBlur={() => draft.trim() && add(draft)}
          />
        </div>
        <button type="button" className="ag-add" aria-label="Add" disabled={!draft.trim()} onClick={() => add(draft)}>
          <Plus size={16} strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
      {values.length ? (
        <div className="ag-chips-wrap">
          {values.map((v) => (
            <span key={v} className="ag-chip-tag">
              {v}
              <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} strokeWidth={2} /></button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function EditAgentModal({ open, agent, agentRef, active, orgId, wsId, onClose, onSaved }: {
  open: boolean;
  agent: AgRecord;
  agentRef: ReturnType<typeof doc> | null;
  active: boolean;
  orgId: string;
  wsId: string;
  onClose: () => void;
  onSaved: (note: string) => void;
}) {
  const type = text(agent.type).toLowerCase();
  const sources = Array.isArray(agent.sources) ? (agent.sources as unknown[]).map(String) : [];
  const fu = (agent.followUp && typeof agent.followUp === "object" ? agent.followUp : {}) as AgRecord;
  const ef = (fu.emailFirst && typeof fu.emailFirst === "object" ? fu.emailFirst : {}) as AgRecord;
  const list = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(text).filter(Boolean) : []);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [titles, setTitles] = useState<string[]>([]);
  const [locations, setLocations] = useState<string[]>([]);
  const [industries, setIndustries] = useState<AgUnipileIndustry[]>([]);
  const [sizes, setSizes] = useState<string[]>([]);
  const [accepted, setAccepted] = useState("");
  const [noReply, setNoReply] = useState("");
  const [delay, setDelay] = useState(3);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setName(text(agent.name));
    setDescription(text(agent.description));
    setTitles(list(agent.titles));
    setLocations(list(agent.locations));
    const names = list(agent.targetIndustries);
    setIndustries(list(agent.targetIndustryIds).map((id, i) => ({ id, name: names[i] || id })));
    setSizes(list(agent.companySizes));
    setAccepted(text(fu.afterConnectionAccepted));
    setNoReply(text(fu.noReply));
    setDelay(Math.max(1, Math.min(30, Number(fu.delayDays) || 3)));
    setSubject(text(ef.subject));
    setBody(text(ef.body));
    setSaving(false);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const isIcp = type === "icp";
  const hasMessages = isIcp || type === "followups";
  const usesLinkedIn = sources.includes("linkedin");
  const usesEmail = sources.includes("email");

  // One thing per step: name, then targeting, then messages (only the steps this agent has).
  const steps: Array<{ key: "name" | "targeting" | "messages"; title: string; sub: string }> = [
    { key: "name", title: "Edit agent", sub: "Name and notes." },
    ...(isIcp ? [{ key: "targeting" as const, title: "Targeting", sub: active ? "Saving new targeting pauses this agent. Press Start afterwards to search with the new filters." : "Who this agent looks for." }] : []),
    ...(hasMessages ? [{ key: "messages" as const, title: "Messages", sub: "What gets sent, and the follow-up if they don’t reply." }] : []),
  ];
  const current = steps[Math.min(step, steps.length - 1)];
  const last = step >= steps.length - 1;
  const next = () => {
    setError("");
    if (current.key === "name" && !name.trim()) { setError("Give this agent a name."); return; }
    if (current.key === "targeting" && usesLinkedIn && !industries.length) { setError("Choose at least one company industry."); return; }
    if (last) void save();
    else setStep(step + 1);
  };

  const save = async () => {
    if (!agentRef || saving) return;
    if (!name.trim()) { setError("Give this agent a name."); return; }
    if (isIcp && usesLinkedIn && !industries.length) { setError("Choose at least one company industry."); return; }
    if (type === "followups" && usesLinkedIn && !accepted.trim()) { setError("A LinkedIn Reply Agent needs the first message after someone connects."); return; }
    setSaving(true);
    setError("");
    const same = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i]);
    const targetingChanged = isIcp && (
      !same(titles, list(agent.titles)) || !same(locations, list(agent.locations)) ||
      !same(industries.map((i) => i.id), list(agent.targetIndustryIds)) || !same(sizes, list(agent.companySizes))
    );
    try {
      // DocumentData so Firestore accepts the dotted "followUp.x" paths in updateDoc.
      const patch: DocumentData = {
        name: name.trim(),
        description: description.trim(),
        updatedAt: serverTimestamp(),
      };
      if (isIcp) {
        Object.assign(patch, {
          titles,
          locations,
          ...(usesLinkedIn ? {
            targetIndustries: industries.map((i) => i.name),
            targetIndustryIds: industries.map((i) => i.id),
            companySizes: sizes,
            companySizeMin: agSizeRange(sizes).min,
            companySizeMax: agSizeRange(sizes).max,
          } : {}),
        });
      }
      if (hasMessages) {
        patch["followUp.afterConnectionAccepted"] = usesLinkedIn ? accepted.trim() : text(fu.afterConnectionAccepted);
        patch["followUp.noReply"] = noReply.trim();
        patch["followUp.delayDays"] = Math.max(1, Math.min(30, Number(delay) || 3));
        if (usesEmail) patch["followUp.emailFirst"] = { subject: subject.trim(), body: body.trim() };
      }
      // New filters only apply to a fresh search: pause, then Start again.
      if (targetingChanged && active) {
        Object.assign(patch, {
          active: false,
          status: "paused",
          "prospecting.status": "paused",
          "prospecting.statusDetail": "Targeting changed. Press Start to search with the new filters.",
        });
      }
      await updateDoc(agentRef, patch);
      onSaved(targetingChanged && active ? "Saved. The agent is paused because the targeting changed; press Start to use the new filters." : "Changes saved.");
    } catch (e) {
      console.error("[Bantico Agents] Could not save agent:", e);
      setError("Couldn't save the changes. Please try again.");
      setSaving(false);
    }
  };

  return (
    <>
      <style>{AG_MODAL_CSS}</style>
      <div className="ag-modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onClose(); }}>
        <div className="ag-modal" role="dialog" aria-modal="true" aria-labelledby="ed-title">
          <div className="ag-modal-body">
            <div className="ag-modal-head">
              <div className="ag-steps" aria-hidden="true">
                {steps.length > 1 ? steps.map((st, i) => <span key={st.key} className={i === step ? "is-active" : i < step ? "is-done" : ""} />) : null}
              </div>
              <button type="button" className="ag-modal-x" aria-label="Close" onClick={onClose} disabled={saving}><X size={20} strokeWidth={1.5} /></button>
            </div>
            <h2 id="ed-title" className="ag-modal-title">{current.title}</h2>
            <p className="ag-modal-sub">{current.sub}</p>

            {current.key === "name" ? (
            <div className="ag-form">
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ed-name">Name<span className="ag-req">*</span></label>
                <div className="ag-control"><input id="ed-name" className="ag-input" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></div>
              </div>
              <div className="ag-field">
                <label className="ag-field-label" htmlFor="ed-desc">Notes (optional)</label>
                <div className="ag-control"><input id="ed-desc" className="ag-input" value={description} maxLength={140} onChange={(e) => setDescription(e.target.value)} /></div>
              </div>
            </div>
            ) : null}

            {current.key === "targeting" ? (
              <>
                <div className="ag-form">
                  <EditListField label="Job titles" values={titles} onChange={setTitles} placeholder="Founder, CEO, Head of People…" />
                  <EditListField label="Locations" values={locations} onChange={setLocations} placeholder="New York, United States…" />
                  {usesLinkedIn ? (
                    <>
                      <div className="ag-field">
                        <span className="ag-field-label">Company industries<span className="ag-req">*</span></span>
                        <AgUnipileIndustryPicker orgId={orgId} wsId={wsId} industries={industries} onChange={setIndustries} />
                      </div>
                      <div className="ag-field">
                        <span className="ag-field-label">Company size</span>
                        <div className="ag-chips-wrap" style={{ marginTop: 4 }}>
                          {AG_COMPANY_SIZES.map((s) => {
                            const on = sizes.includes(s.key);
                            return (
                              <button key={s.key} type="button" aria-pressed={on} className={`ag-chip-tag${on ? " is-on" : ""}`}
                                style={on ? { background: "#171717", color: "#fff" } : undefined}
                                onClick={() => setSizes((cur) => (cur.includes(s.key) ? cur.filter((k) => k !== s.key) : [...cur, s.key]))}>
                                {s.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>
              </>
            ) : null}

            {current.key === "messages" ? (
              <>
                <div className="ag-form">
                  {usesLinkedIn ? (
                    <div className="ag-field">
                      <label className="ag-field-label" htmlFor="ed-acc">First message after they connect{type === "followups" ? <span className="ag-req">*</span> : null}</label>
                      <textarea id="ed-acc" className="ag-input ag-textarea ag-message-textarea" rows={4} value={accepted} onChange={(e) => setAccepted(e.target.value)} placeholder={"Hi {{firstName}}, thanks for connecting!"} />
                    </div>
                  ) : null}
                  {usesEmail ? (
                    <>
                      <div className="ag-field">
                        <label className="ag-field-label" htmlFor="ed-sub">First email: subject</label>
                        <div className="ag-control"><input id="ed-sub" className="ag-input" value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} /></div>
                      </div>
                      <div className="ag-field">
                        <label className="ag-field-label" htmlFor="ed-body">First email</label>
                        <textarea id="ed-body" className="ag-input ag-textarea ag-message-textarea" rows={5} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} />
                      </div>
                    </>
                  ) : null}
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-nr">Follow up if they don’t reply</label>
                    <textarea id="ed-nr" className="ag-input ag-textarea ag-message-textarea" rows={3} value={noReply} onChange={(e) => setNoReply(e.target.value)} placeholder={"Hi {{firstName}}, just following up on my last message."} />
                  </div>
                  <div className="ag-field">
                    <label className="ag-field-label" htmlFor="ed-delay">Follow-up delay</label>
                    <div className="ag-delay-row">
                      <input id="ed-delay" className="ag-input ag-delay-input" type="number" min={1} max={30} value={delay} onChange={(e) => setDelay(Math.max(1, Math.min(30, Number(e.target.value) || 1)))} />
                      <span>days after the previous message</span>
                    </div>
                  </div>
                  <div className="ag-variable-row"><span>Variables</span><code>{"{{firstName}}"}</code><code>{"{{companyName}}"}</code></div>
                </div>
              </>
            ) : null}

            {error ? <p className="ag-modal-error" role="alert">{error}</p> : null}
          </div>
          <div className="ag-modal-foot">
            <button type="button" className="ag-btn ag-btn-lg ag-btn-gray" onClick={() => (step === 0 ? onClose() : (setError(""), setStep(step - 1)))} disabled={saving}>
              {step === 0 ? "Cancel" : "Back"}
            </button>
            <button type="button" className="ag-btn ag-btn-lg ag-btn-black" onClick={next} disabled={saving}>
              {last ? (saving ? "Saving…" : "Save changes") : "Next"}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------- Mixpanel-style charts ---------------- */
const MP = { purple: "#7856FF", coral: "#FF7557", teal: "#80E1D9", amber: "#F8BC3B" };

type Series = { name: string; color: string; values: number[] };

/** Round step so the 4 gridlines land on whole numbers (0, 5, 10, 15 … or 0, 50, 100 …). */
function niceStep(max: number) {
  const raw = Math.max(1, max / 4);
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const n = raw / p;
  return Math.max(1, (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p);
}
const fmtTick = (v: number) => (v >= 1000 ? `${Math.round(v / 100) / 10}K` : `${Math.round(v * 10) / 10}`);

/** Line or stacked-area chart over days, with a hover tooltip. Solid colours only. */
function TimeChart({ labels, series, stacked = false, height = 210 }: { labels: string[]; series: Series[]; stacked?: boolean; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 600;
  const H = 200;
  const n = labels.length;
  const x = (i: number) => (n > 1 ? (i / (n - 1)) * W : W / 2);
  // For stacked areas each layer sits on top of the ones before it.
  const layers = series.map((s, si) =>
    s.values.map((v, i) => (stacked ? series.slice(0, si + 1).reduce((sum, t) => sum + (t.values[i] || 0), 0) : v)),
  );
  const step = niceStep(Math.max(1, ...layers.flat()));
  const top = step * 4;
  const y = (v: number) => H - (v / top) * H;
  const ticks = [0, 1, 2, 3, 4].map((k) => step * k);
  const total = series.reduce((sum, s) => sum + s.values.reduce((a, b) => a + b, 0), 0);
  const xTicks = n > 1 ? [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1] : [0];

  return (
    <div className="mp-chart" style={{ height }}>
      <div className="mp-yAxis">
        {[...ticks].reverse().map((t) => <span key={t}>{fmtTick(t)}</span>)}
      </div>
      <div
        className="mp-plot"
        onMouseLeave={() => setHover(null)}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setHover(Math.max(0, Math.min(n - 1, Math.round(((e.clientX - r.left) / Math.max(1, r.width)) * (n - 1)))));
        }}
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {ticks.map((t) => (
            <line key={t} x1={0} x2={W} y1={y(t)} y2={y(t)} className="mp-grid" vectorEffect="non-scaling-stroke" />
          ))}
          {stacked
            ? [...layers].map((vals, si) => si).reverse().map((si) => {
                const vals = layers[si];
                const below = si > 0 ? layers[si - 1] : vals.map(() => 0);
                const d =
                  vals.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ") +
                  " " +
                  below.map((v, i) => `L${x(vals.length - 1 - i)},${y(below[vals.length - 1 - i])}`).join(" ") +
                  " Z";
                return <path key={series[si].name} d={d} fill={series[si].color} fillOpacity={0.85} stroke="none" />;
              })
            : series.map((s) => (
                <path
                  key={s.name}
                  d={s.values.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ")}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2.75}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
          {hover !== null ? <line x1={x(hover)} x2={x(hover)} y1={0} y2={H} className="mp-cursor" vectorEffect="non-scaling-stroke" /> : null}
        </svg>
        {hover !== null && total > 0 ? (
          <div className={`mp-tip${hover > n * 0.6 ? " is-left" : ""}`} style={{ left: `${(x(hover) / W) * 100}%` }}>
            <strong>{labels[hover]}</strong>
            {series.map((s) => (
              <span key={s.name}><i style={{ background: s.color }} />{s.name}<b>{s.values[hover]}</b></span>
            ))}
          </div>
        ) : null}
        {total === 0 ? <div className="mp-noData">No activity in this period</div> : null}
        <div className="mp-xAxis">
          {xTicks.map((i) => <span key={i} style={{ left: `${(x(i) / W) * 100}%` }}>{labels[i]}</span>)}
        </div>
      </div>
    </div>
  );
}


const MP_CSS = `
.mp-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-top: 16px; }
.mp-card { display: flex; flex-direction: column; min-width: 0; border: 1px solid #e9e9e9; border-radius: 12px; background: #fff; }
.mp-cardHead { display: flex; align-items: flex-start; gap: 10px; padding: 16px 18px 14px; border-bottom: 1px solid #f0f0f0; }
.mp-cardIcon { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; margin-top: 1px; border-radius: 5px; border: 1px solid #d9d4ff; color: #7856FF; flex: none; }
.mp-cardTitle { margin: 0; font-size: 16px; line-height: 22px; font-weight: 600; color: #2a2a2f; }
.mp-cardSub { margin: 2px 0 0; font-size: 13px; color: #8f8f91; }
.mp-cardBody { display: flex; flex-direction: column; gap: 12px; padding: 14px 18px 16px; }
.mp-legend { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px 16px; font-size: 13px; color: #2a2a2f; }
.mp-legend span { display: inline-flex; align-items: center; gap: 6px; }
.mp-legend i { width: 10px; height: 10px; border-radius: 3px; }
.mp-chart { position: relative; display: grid; grid-template-columns: 36px 1fr; grid-template-rows: minmax(0, 1fr); gap: 6px; padding-bottom: 22px; }
.mp-yAxis { display: flex; flex-direction: column; justify-content: space-between; align-items: flex-end; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; transform: translateY(-6px); height: calc(100% + 12px); margin-bottom: -12px; }
.mp-plot { position: relative; min-width: 0; height: 100%; cursor: crosshair; }
.mp-plot svg { display: block; width: 100%; height: 100%; overflow: visible; }
.mp-grid { stroke: #ececec; stroke-width: 1; }
.mp-cursor { stroke: #b5b5b8; stroke-width: 1; stroke-dasharray: 3 3; }
.mp-xAxis { position: absolute; left: 0; right: 0; bottom: -22px; height: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; color: #626266; }
.mp-xAxis span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
.mp-xAxis span:first-child { transform: none; }
.mp-xAxis span:last-child { transform: translateX(-100%); }
.mp-tip { position: absolute; top: 4px; z-index: 2; display: flex; flex-direction: column; gap: 4px; min-width: 150px; margin-left: 10px; padding: 8px 10px; border-radius: 8px; background: #fff; box-shadow: 0 4px 10px rgba(55,56,60,.16), 0 0 2px rgba(55,56,60,.48); font-size: 12px; color: #2a2a2f; pointer-events: none; }
.mp-tip.is-left { transform: translateX(calc(-100% - 20px)); }
.mp-tip strong { font-weight: 600; }
.mp-tip span { display: flex; align-items: center; gap: 6px; }
.mp-tip i { width: 8px; height: 8px; border-radius: 2px; flex: none; }
.mp-tip b { margin-left: auto; padding-left: 12px; font-weight: 600; font-variant-numeric: tabular-nums; }
.mp-noData { position: absolute; inset: 0 0 22px; display: flex; align-items: center; justify-content: center; font-size: 13px; color: #8f8f91; pointer-events: none; }
.mp-noData.is-static { position: static; min-height: 180px; }
.mp-bars { display: flex; flex-direction: column; gap: 10px; padding-top: 4px; }
.mp-barRow { display: grid; grid-template-columns: minmax(80px, 46%) 1fr; align-items: center; gap: 10px; font-size: 13px; }
.mp-barLabel { display: flex; justify-content: flex-end; align-items: baseline; gap: 4px; min-width: 0; color: #2a2a2f; white-space: nowrap; }
.mp-barName { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.mp-barTag { flex: none; font-size: 11px; color: #8f8f91; }
.mp-barTrack { display: flex; align-items: center; gap: 8px; min-width: 0; }
.mp-barFill { display: block; height: 18px; border-radius: 3px; flex: none; max-width: calc(100% - 56px); }
.mp-barValue { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #2a2a2f; white-space: nowrap; }
@media (max-width: 1100px) { .mp-grid3 { grid-template-columns: 1fr 1fr; } }
@media (max-width: 760px) { .mp-grid3 { grid-template-columns: 1fr; } }
`;

const CSS = `
/* Email-specific view, consistent with Bantico's existing neutral cards. */
.ag2-email-summary{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));border-top:1px solid #eee;margin-top:16px}
.ag2-email-summary>div{padding:16px 12px;border-right:1px solid #eee;display:flex;flex-direction:column;gap:7px;min-width:0}
.ag2-email-summary>div:last-child{border-right:0}
.ag2-email-summary span{font-size:12px;color:#777;white-space:normal}
.ag2-email-summary strong{font-size:20px;font-weight:650;color:#242426}
.ag2-email-queue-rows{border-top:1px solid #eee}
.ag2-email-queue-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;border-bottom:1px solid #f1f1f1;font-size:13px}
.ag2-email-queue-row>span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag2-email-queue-row small{font-size:12px;color:#777;white-space:nowrap;text-transform:capitalize}
.ag2-email-attention{font-size:13px;margin:12px 14px;color:#a13e2f}
.ag2-email-confirm-overlay{position:fixed;inset:0;background:#0005;z-index:15000;display:flex;justify-content:center;align-items:center;padding:20px}
.ag2-email-confirm{width:min(100%,460px);background:#fff;border-radius:16px;box-shadow:0 20px 70px #0003;padding:24px;color:#242426}
.ag2-email-confirm-head{display:flex;justify-content:space-between;align-items:center;gap:12px}
.ag2-email-confirm-head h2{font-size:19px;margin:0;font-weight:650}
.ag2-email-confirm-head button{border:0;background:transparent;cursor:pointer;padding:5px}
.ag2-email-confirm p{font-size:13px;line-height:1.65;color:#777;margin:16px 0}
.ag2-email-confirm-check{display:flex;align-items:start;gap:10px;font-size:13px;cursor:pointer}
.ag2-email-confirm-check input{margin-top:4px;accent-color:#252525}
.ag2-email-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}
.ag2-email-confirm-actions button{border:0;border-radius:8px;background:#f3f3f3;padding:10px 15px;font-size:13px;cursor:pointer}
.ag2-email-confirm-actions button:last-child{color:#fff;background:#7153fa}
.ag2-email-confirm-actions button:disabled{opacity:.5;cursor:default}
@media(max-width:900px){.ag2-email-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}

/* Visitors Performance page look: white page, centred column, pills, score ring,
   wide line chart and soft cards. White pills only, no dark buttons, no gradients. */
.vd-page{min-height:100%;background:#fff;color:#181925;font-family:var(--font-inter,"Inter"),ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;font-size:14px;line-height:20px;padding-bottom:96px}
.vd-page *{box-sizing:border-box}
/* Sizes copied from the Attribution page (Top + AttributionChartView):
   toolbar max 768 / px 20, 32px pills with 14px text, 30px filter button,
   hero max 800 / px 40, 80px ring, 20px title, 13px copy, 14px metrics. */
.vd-top{width:100%;max-width:768px;margin:0 auto;padding:40px 20px 0}
.vd-col{width:100%;max-width:800px;margin:0 auto;padding:0 40px}
.vd-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:32px}
.vd-barRight{display:flex;align-items:center;gap:12px;margin-right:6px}
.vd-pill{display:inline-flex;align-items:center;gap:8px;height:32px;padding:0 10px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;text-decoration:none;white-space:nowrap;cursor:pointer;transition:all .15s}
.vd-pill:hover{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vd-pill:active{transform:scale(.985)}
.vd-pill:disabled{opacity:.5;cursor:default}
.vd-pill svg{color:#999;flex-shrink:0}
.vd-pillSm{height:28px;padding:0 10px;font-size:13px}
.vd-iconBtn{width:30px;height:30px;display:grid;place-items:center;flex-shrink:0;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);color:#999;cursor:pointer;transition:all .15s}
.vd-iconBtn:hover,.vd-iconBtn.is-on{box-shadow:0 1px 1px rgba(0,0,0,.12),0 0 0 1px rgba(0,0,0,.1)}
.vd-menuWrap{position:relative}
.vd-menu{position:absolute;top:42px;right:0;z-index:50;width:248px;padding:5px;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);display:flex;flex-direction:column;gap:2px}
.vd-menuItem{display:flex;align-items:center;gap:8px;width:100%;padding:6px 8px;border:0;border-radius:4px;background:none;text-align:left;font:inherit;font-size:14px;line-height:20px;font-weight:500;color:#181925;text-decoration:none;cursor:pointer}
.vd-menuItem:hover{background:rgba(0,0,0,.04)}
.vd-danger{color:#b32100!important}
.vd-danger svg{color:#b32100}
.vd-menuConfirm{display:flex;flex-direction:column;gap:8px;padding:6px 8px;font-size:13px;color:#666}
.vd-menuConfirm>div{display:flex;gap:6px}
.vd-alert{margin-top:16px;padding:8px 12px;border-radius:8px;background:#fff3f0;color:#b32100;font-size:13px}

.vd-hero{display:flex;gap:24px;padding:32px 0}
.vd-heroLeft{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:16px}
.vd-ring{position:relative;width:80px;height:80px;display:grid;place-items:center;flex-shrink:0}
.vd-ring svg{position:absolute;inset:0}
.vd-ringNum{font-size:24px;line-height:32px;font-weight:500;color:#999;font-variant-numeric:tabular-nums}
.vd-titleBlock{display:flex;flex-direction:column;gap:8px}
.vd-title{margin:0;font-size:20px;line-height:28px;font-weight:500;color:#181925}
.vd-desc{margin:0;max-width:288px;font-size:13px;line-height:20px;color:#666}
.vd-legend{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;font-size:13px;line-height:20px;color:#666}
.vd-legend>span:first-child{color:#999}
.vd-legendItem{display:inline-flex;align-items:center;gap:6px}
.vd-heroRight{flex:1;min-width:0;display:flex;flex-direction:column;gap:24px}
.vd-explain{margin:0;font-size:13px;line-height:20px;color:#666}
.vd-metrics{display:grid;grid-template-columns:1fr 1fr;align-content:start;gap:16px 32px}
.vd-metric{display:flex;flex-direction:column;gap:2px;min-width:0}
.vd-metricLabel{align-self:flex-start;font-size:14px;line-height:20px;font-weight:400;color:#666;text-decoration:underline dotted;text-underline-offset:2px}
.vd-metricValue{font-size:14px;line-height:20px;font-weight:500;color:#666;text-decoration:none;font-variant-numeric:tabular-nums}
a.vd-metricValue:hover{text-decoration:underline}
.vd-note{margin:-8px 0 0;font-size:13px;line-height:20px;color:#999}

.vd-chart{position:relative;width:100%;height:400px;touch-action:pan-y;user-select:none}
.vd-chart svg{display:block}
.vd-nowLine,.vd-hoverLine{position:absolute;width:1.5px;transform:translateX(-50%);pointer-events:none}
.vd-nowLine{background:rgba(24,25,37,.18);z-index:18}
.vd-hoverLine{background:#181925;opacity:.8;z-index:25}
.vd-axisPill{position:absolute;display:inline-flex;align-items:center;height:20px;padding:0 8px;transform:translateX(-50%);border-radius:999px;background:#e4e4e7;font-size:12px;font-weight:500;letter-spacing:-.035em;white-space:nowrap;color:#52525b;pointer-events:none}
.vd-tip{position:absolute;z-index:30;display:flex;flex-direction:column;gap:2px;padding:8px 10px;border-radius:8px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font-size:12px;line-height:16px;color:#999;pointer-events:none}
.vd-tip strong{font-size:14px;line-height:20px;font-weight:500;color:#181925}

.vd-cards{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:24px}
.vd-card{display:flex;flex-direction:column;min-width:0;padding:16px 16px 12px;border-radius:12px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05)}
.vd-card.is-wide{grid-column:1/-1}
.vd-cardTitle{margin:0;font-size:14px;line-height:20px;font-weight:500;color:#181925}
.vd-cardSub{margin:0;font-size:13px;line-height:20px;color:#999}
.vd-cardEmpty{margin:4px 0 0;padding:0 8px;font-size:13px;line-height:20px;color:#999}
.vd-cardFoot{margin:8px 0 0;font-size:12px;color:#999}
.vd-rows{display:flex;flex-direction:column;margin:8px -8px 0}
.vd-row{display:flex;align-items:center;gap:8px;height:40px;padding:0 8px;border-radius:8px;color:#181925;text-decoration:none;transition:background-color .15s}
a.vd-row:hover{background:rgba(0,0,0,.03)}
.vd-rowName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:14px;font-weight:500}
.vd-rowTime{flex-shrink:0;font-size:13px;color:#999;font-variant-numeric:tabular-nums}
.vd-chip{display:inline-flex;align-items:center;height:24px;padding:0 10px;flex-shrink:0;border-radius:999px;border:1px solid #1819251a;font-size:12px;color:#999;white-space:nowrap}
.vd-more{align-self:flex-start;margin-top:8px;height:28px;padding:0 10px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 1px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);font:inherit;font-size:13px;font-weight:500;color:#181925;cursor:pointer}

.vd-options{display:flex;flex-direction:column;margin:8px -8px 0}
.vd-option{display:flex;align-items:center;justify-content:space-between;height:36px;padding:0 8px;border:0;border-radius:8px;background:none;font:inherit;font-size:14px;font-weight:500;color:#666;text-align:left;cursor:pointer}
.vd-option:hover{background:rgba(0,0,0,.03)}
.vd-option[aria-pressed="true"]{background:rgba(0,0,0,.06);color:#181925}
.vd-option svg{color:#181925}
.vd-window{margin-top:8px;display:flex;flex-direction:column;gap:8px}
.vd-window>div{display:flex;align-items:center;gap:6px;color:#999;font-size:13px}
.vd-window select{height:32px;flex:1;min-width:0;padding:0 8px;border:0;border-radius:8px;background:#f5f5f5;font:inherit;font-size:13px;color:#181925}

.vd-config{display:flex;flex-direction:column;margin-top:8px}
.vd-configRow{display:grid;grid-template-columns:180px 1fr;gap:16px;padding:8px 0;border-top:1px solid #f0f0f0;font-size:13px;line-height:20px}
.vd-configRow>span{color:#999}
.vd-configRow strong{font-weight:500;color:#181925}
.vd-msg{margin:0;color:#181925;white-space:pre-wrap;word-break:break-word}
.vd-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;color:#666}
.vd-tags,.agd-pills{display:flex;flex-wrap:wrap;gap:6px}
.vd-tag,.agd-pill{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 10px;border-radius:999px;border:1px solid #1819251a;font-size:12px;color:#181925;background:#fff}
.agd-muted{color:#999}

.agd-source-icon{display:inline-grid!important;place-items:center;width:auto!important;height:auto!important;flex-shrink:0}
.agd-source-icon img{border-radius:50%;display:block}
.agd-source-icon.is-lucide{color:#999}
.agd-person-avatar{position:relative;display:inline-grid;place-items:center;flex-shrink:0;width:28px;height:28px;border-radius:50%;overflow:hidden;background:#f0f0f0;color:#999;font-size:10px;font-weight:500}
.agd-person-avatar--small{width:17px;height:17px;font-size:7px}
.agd-person-avatar img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}

.vd-skel{border-radius:999px;background:#f5f5f5}
.vd-empty{display:flex;flex-direction:column;align-items:center;gap:8px;padding:96px 16px;text-align:center;color:#999}
.vd-emptyTitle{color:#181925;font-size:15px}

@media(max-width:767px){
  .vd-col{padding:0 32px}
  .vd-hero{flex-direction:column}
  .vd-cards{grid-template-columns:1fr}
  .vd-configRow{grid-template-columns:1fr;gap:4px}
}
/* Buttons: soft grey, no shadow (same as the other pages). */
.vd-pill,.vd-iconBtn,.vd-more{background:#f5f5f5!important;box-shadow:none!important;border:0!important}
.vd-pill:hover,.vd-iconBtn:hover,.vd-iconBtn.is-on,.vd-more:hover{background:#ececec!important;box-shadow:none!important}
/* Sending hours: one quiet row with a switch, white dropdowns. */
.vd-hoursCard{gap:0}
.vd-hoursHead{display:flex;align-items:flex-start;justify-content:space-between;gap:16px}
.vd-switch{position:relative;width:36px;height:22px;flex:none;margin-top:2px;padding:0;border:0;border-radius:999px;background:#e5e5e5;cursor:pointer;transition:background .15s}
.vd-switch span{position:absolute;top:2px;left:2px;width:18px;height:18px;border-radius:999px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.15);transition:transform .2s cubic-bezier(.16,1,.3,1)}
.vd-switch.is-on{background:#b5a6f3}
.vd-switch.is-on span{transform:translateX(14px)}
.vd-hoursRow{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:14px}
.vd-hoursDays{font-size:14px;color:#181925;margin-right:4px}
.vd-hoursDash{color:#999;font-size:14px}
.vd-sel{height:32px;padding:0 28px 0 12px;border:1px solid #e8e8e8;border-radius:999px;background:#fff url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 16 16' fill='none' stroke='%23999' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E") no-repeat right 10px center;-webkit-appearance:none;appearance:none;font:inherit;font-size:14px;color:#181925;cursor:pointer;outline:none}
.vd-sel:hover{border-color:#dcdcdc}
.vd-sel:focus-visible{border-color:#c8c8c8}
.vd-selZone{margin-left:auto}
.vd-hoursCard .vd-cardFoot{margin-top:14px}
@media(max-width:640px){.vd-selZone{margin-left:0}}
.vd-dd{position:relative}
.vd-sel{display:inline-flex;align-items:center;text-align:left}
.vd-ddMenu{position:absolute;top:calc(100% + 6px);left:0;z-index:60;min-width:100%;width:max-content;max-height:240px;overflow-y:auto;padding:5px;border-radius:10px;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.06),0 10px 30px rgba(0,0,0,.08),0 0 0 1px rgba(0,0,0,.05);scrollbar-width:thin}
.vd-selZone .vd-ddMenu{left:auto;right:0}
.vd-ddItem{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;padding:6px 8px;border:0;border-radius:6px;background:none;font:inherit;font-size:14px;line-height:20px;color:#181925;text-align:left;white-space:nowrap;cursor:pointer}
.vd-ddItem:hover{background:rgba(0,0,0,.04)}
.vd-ddItem[aria-selected="true"]{font-weight:500}
.vd-ddDot{width:7px;height:7px;border-radius:50%;background:#b5a6f3;flex:none}

/* ---- Mixpanel layout (same look as Experiments, Audiences, Channels) ---- */
.vd-page{font-family:inherit;color:#2a2a2f;padding-bottom:64px}
.ag2-wrap{padding:22px 32px 0}
.ag2-back{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:500;color:#626266;text-decoration:none}
.ag2-back:hover{color:#2a2a2f}
.ag2-head{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;margin-top:12px}
.ag2-titleRow{display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-width:0}
.ag2-title{margin:0;font-size:26px;line-height:32px;font-weight:600;letter-spacing:-.3px;color:#2a2a2f}
.ag2-status{display:inline-flex;align-items:center;gap:6px;height:24px;padding:0 9px;border-radius:5px;background:#f6f6f6;color:#626266;font-size:12px;font-weight:500}
.ag2-status::before{content:"";width:7px;height:7px;border-radius:999px;background:#c4c4c6}
.ag2-status.is-on{background:#e7f5ee;color:#217d57}
.ag2-status.is-on::before{background:#219464}
.ag2-type{font-size:13px;color:#8f8f91}
.ag2-src{display:inline-flex;align-items:center;gap:5px;height:24px;padding:0 8px;border-radius:5px;background:#f6f6f6;font-size:12px;color:#2a2a2f}
.ag2-actions{display:flex;align-items:center;gap:8px;flex:none}
.ag2-btn{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 14px;border:0;border-radius:8px;background:#f0f0f0;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:background .12s}
.ag2-btn:hover,.ag2-btn.is-on{background:#e6e6e6}
.ag2-btn.is-primary{background:#7856FF;color:#fff}
.ag2-btn.is-primary:hover{background:#6845f0}
.ag2-btn:disabled{opacity:.6;cursor:default}
.ag2-icon{width:34px;padding:0;justify-content:center}
.ag2-sentence{margin:8px 0 0;font-size:14px;color:#626266}
.ag2-alert,.ag2-notice{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:14px;padding:10px 14px;border-radius:8px;font-size:13px}
.ag2-alert{background:#fdeeea;color:#bc452d}
.ag2-notice{background:#edecfc;color:#322e6f}
.ag2-alert button,.ag2-notice button{display:inline-flex;border:0;background:none;color:inherit;cursor:pointer}
.ag2-kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));margin-top:20px;border:1px solid #e9e9e9;border-radius:10px;overflow:hidden}
.ag2-kpi{display:flex;flex-direction:column;gap:4px;padding:14px 16px;border-left:1px solid #e9e9e9}
.ag2-kpi:first-child{border-left:0}
.ag2-kpi span{font-size:12px;color:#626266}
.ag2-kpi strong,.ag2-kpi a{font-size:22px;line-height:26px;font-weight:600;color:#2a2a2f;text-decoration:none;font-variant-numeric:tabular-nums}
.ag2-kpi a{color:#4f44e0}
.ag2-explain{margin:14px 0 0;max-width:900px;font-size:13px;line-height:20px;color:#8f8f91}
.ag2-noteInline{color:#626266}
.ag2-chartCard{margin-top:20px;border:1px solid #e9e9e9;border-radius:12px}
.ag2-chartHead{display:flex;align-items:baseline;gap:10px;padding:14px 18px;border-bottom:1px solid #f0f0f0}
.ag2-chartHead h2{margin:0;font-size:16px;font-weight:600;color:#2a2a2f}
.ag2-chartHead span{font-size:13px;color:#8f8f91}
.vd-col{max-width:none;padding:0 32px}
.vd-cards{gap:16px;margin-top:16px}
.vd-card{border:1px solid #e9e9e9;border-radius:12px;box-shadow:none;padding:16px 18px 14px}
.vd-cardTitle{font-size:16px;font-weight:600;color:#2a2a2f}
.vd-cardSub{color:#8f8f91}
.ag2-cardHead{display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.vd-chip{border:0;border-radius:4px;background:#f6f6f6;color:#626266;height:22px;padding:0 8px}
.vd-switch.is-on{background:#7856FF}
.ed-h3{margin:28px 0 0;font-size:16px;font-weight:600;color:#171717}
.ed-note{margin:6px 0 0;padding:8px 12px;border-radius:10px;background:#f6f2ff;color:#483e98;font-size:13px}
.ed-form{margin-top:14px}
.ag-modal .ag-btn-black{background:#7856FF!important;color:#fff!important;box-shadow:none!important}
.ag-modal .ag-btn-black:hover{background:#6845f0!important}
@media(max-width:767px){.ag2-wrap{padding:18px 16px 0}.ag2-head{flex-direction:column}.vd-col{padding:0 16px}}

/* Lists: Mixpanel table rows instead of the old pill rows. */
.ag2-chartBody{display:flex;flex-direction:column;gap:12px;padding:14px 18px 16px}
.vd-card{padding:0;overflow:hidden}
.vd-card>.vd-cardTitle,.vd-card>.vd-cardSub{padding:0 18px}
.vd-card>.vd-cardTitle{padding-top:14px}
.vd-card>.vd-cardSub{padding-bottom:12px;border-bottom:1px solid #f0f0f0}
.vd-card>.ag2-cardHead,.vd-card>.vd-hoursHead{padding:14px 18px 12px;border-bottom:1px solid #f0f0f0}
.vd-card>.vd-config,.vd-card>.vd-options,.vd-card>.vd-hoursRow,.vd-card>.vd-cardFoot{padding:0 18px}
.vd-card>.vd-cardFoot{padding-bottom:14px}
.vd-card>.vd-config{padding-bottom:6px}
.vd-card>.vd-hoursRow{margin-top:14px}
.vd-rows{margin:0}
.vd-row{height:46px;padding:0 18px;border-radius:0;border-bottom:1px solid #f4f4f4;color:#2a2a2f}
.vd-row:last-child{border-bottom:0}
a.vd-row:hover,.vd-row:hover{background:#f6f6f6}
.vd-rowName{font-size:14px;font-weight:500;color:#2a2a2f}
.vd-rowTime{font-size:13px;color:#8f8f91}
.agd-person-avatar--small{width:24px;height:24px;font-size:9px}
.vd-cardEmpty{padding:16px 18px;margin:0}
.vd-more{margin:10px 18px 14px;border-radius:6px!important;font-size:13px}
.vd-configRow{grid-template-columns:200px 1fr;padding:10px 0;border-top:1px solid #f4f4f4}
.vd-configRow:first-child{border-top:0}
.vd-configRow>span{color:#626266}
.vd-tag,.agd-pill{border:0;border-radius:4px;background:#f6f6f6;color:#2a2a2f;height:22px;padding:0 8px}
.vd-options{margin:8px 0 12px}
.vd-option{border-radius:6px}


.pt-wrap{grid-column:1/-1;min-width:0}
.pt-top{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:14px}
.pt-title{margin:0;font-size:15px;font-weight:500;color:#2a2a2f}
.pt-title strong{font-weight:600;margin-right:4px}
.pt-actions{display:flex;align-items:center;gap:8px}
.pt-action{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-radius:6px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.pt-action:hover{background:#e9e9e9}
.pt-action:disabled{opacity:.5;cursor:default}
.pt-search{display:flex;align-items:center;gap:8px;height:32px;width:220px;padding:0 10px;border-radius:6px;background:#f6f6f6;color:#8f8f91}
.pt-search input{flex:1;min-width:0;border:0;background:transparent;font:inherit;font-size:14px;color:#2a2a2f;outline:none}
.pt-tabs{display:inline-flex;margin-bottom:12px;border:1px solid #e9e9e9;border-radius:6px;overflow:hidden}
.pt-tab{display:inline-flex;align-items:center;gap:6px;height:32px;padding:0 12px;border:0;border-right:1px solid #e9e9e9;background:#fff;color:#626266;font:inherit;font-size:14px;cursor:pointer}
.pt-tab:last-child{border-right:0}
.pt-tab span{font-size:12px;color:#8f8f91}
.pt-tab.is-on{background:#f6f6f6;color:#2a2a2f;font-weight:500}
.pt-table{border:1px solid #e9e9e9;border-radius:10px;overflow:hidden;background:#fff}
.pt-row{display:grid;grid-template-columns:36px minmax(180px,1.4fr) minmax(140px,1.6fr) minmax(120px,1fr) 130px 110px 110px 40px;align-items:center;column-gap:12px;padding:0 8px}
.pt-head{height:46px;background:#f9f9f9;border-bottom:1px solid #e9e9e9;font-size:14px;font-weight:500;color:#2a2a2f}
.pt-th{font-weight:500}
.pt-sort{display:inline-flex;align-items:center;gap:6px;padding:0;border:0;background:none;font:inherit;font-weight:500;color:#2a2a2f;cursor:pointer;text-align:left}
.pt-body{min-height:58px;font-size:14px;color:#2a2a2f;cursor:pointer;outline:none}
.pt-item{border-bottom:1px solid #f0f0f0}
.pt-item:last-of-type{border-bottom:0}
.pt-body:hover,.pt-body:focus-visible{background:#fafafa}
.pt-chev{display:flex;justify-content:center;color:#8f8f91;transition:transform .15s}
.pt-item.is-open .pt-chev{transform:rotate(90deg)}
.pt-item.is-open .pt-body{background:#fafafa}
.pt-more-cell{display:flex;justify-content:center;align-items:center}
.pt-more-head{min-width:0}
.pt-more-btn{display:inline-flex;align-items:center;justify-content:center;width:30px;height:30px;padding:0;background:transparent;border:0;border-radius:6px;color:#626266;cursor:pointer}
.pt-more-btn:hover,.pt-more-btn[aria-expanded="true"],.pt-more-btn:focus-visible{background:#f0f0f0;color:#2a2a2f}
.pt-person-menu{position:fixed;z-index:1100;width:214px;max-width:calc(100vw - 16px);padding:5px;background:white;border:1px solid #e9e9e9;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.12)}
.pt-person-menu-item{display:flex;align-items:center;gap:9px;width:100%;padding:9px 10px;background:transparent;border:0;border-radius:5px;text-align:left;color:#b73d34;font:inherit;font-size:13px;cursor:pointer}
.pt-person-menu-item:hover,.pt-person-menu-item:focus-visible{background:#fff2f0}
.pt-confirm-backdrop{position:fixed;inset:0;z-index:1200;display:flex;align-items:center;justify-content:center;padding:18px;background:rgba(24,24,27,.42)}
.pt-confirm{width:100%;max-width:430px;padding:22px;background:#fff;border-radius:12px;box-shadow:0 12px 42px rgba(0,0,0,.16);color:#2a2a2f}
.pt-confirm-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
.pt-confirm-head h2{margin:0;font-size:18px;font-weight:600}
.pt-confirm-head button{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;background:transparent;border:0;border-radius:5px;color:#626266;cursor:pointer}
.pt-confirm-head button:hover{background:#f6f6f6}
.pt-confirm>p{font-size:14px;line-height:1.6;color:#626266;margin:14px 0 0}
.pt-confirm>p strong{color:#2a2a2f}
.pt-confirm .pt-confirm-error{color:#b73d34}
.pt-confirm-actions{display:flex;justify-content:flex-end;gap:8px;margin-top:24px}
.pt-confirm-actions button{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:9px 15px;border:1px solid #e9e9e9;border-radius:7px;background:#fff;color:#2a2a2f;font:inherit;font-size:14px;font-weight:500;cursor:pointer}
.pt-confirm-actions button:hover{background:#f6f6f6}
.pt-confirm-actions .pt-confirm-danger{background:#b73d34;color:#fff;border-color:#b73d34}
.pt-confirm-actions .pt-confirm-danger:hover{background:#962f28}
.pt-confirm-actions button:disabled{opacity:.6;cursor:default}
.pt-name{display:flex;align-items:center;gap:10px;min-width:0}
.pt-name>span:last-child,.pt-cell{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-muted{color:#626266}
.ol-card{grid-column:1/-1;margin-top:8px;border:1px solid #e9e9e9;border-radius:12px;background:#fff;overflow:visible}
.ol-top{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 20px;border-bottom:1px solid #f0f0f0}
.ol-count{font-size:15px;color:#2a2a2f}
.ol-search{display:inline-flex;align-items:center;gap:6px;height:34px;width:260px;padding:0 10px;border-radius:8px;background:#f6f6f6;color:#8f8f91}
.ol-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#2a2a2f}
.ol-filters{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:12px 20px;border-bottom:1px solid #f0f0f0}
.ol-pill{display:inline-flex;align-items:center;gap:6px;height:34px;padding:0 12px;border:0;border-radius:8px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:14px;cursor:pointer}
.ol-pill span{color:#8f8f91}
.ol-pill:hover{background:#ececec}
.ol-pill.is-on{background:#edecfc;color:#463dbb;font-weight:500}.ol-pill.is-on span{color:#463dbb}
.ol-hint{margin-left:auto;font-size:13px;color:#8f8f91}
.ol-table{display:flex;flex-direction:column}
.ol-tr{display:grid;grid-template-columns:minmax(220px,2.2fr) minmax(120px,1.3fr) minmax(110px,1.1fr) 170px 110px 72px;gap:16px;align-items:center;min-height:70px;padding:0 20px;border-bottom:1px solid #f0f0f0;font-size:14px}
.ol-tr:last-child{border-bottom:0}
.ol-tr:not(.ol-th):hover{background:#fafafa}
.ol-th{min-height:46px;color:#2a2a2f;font-weight:500}
.ol-person{display:flex;align-items:center;gap:12px;min-width:0}
.ol-who{display:flex;flex-direction:column;gap:2px;min-width:0}
.ol-name{color:#5b3fd6;font-size:15px;font-weight:500;text-decoration:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
a.ol-name:hover{text-decoration:underline}
.ol-sub{font-size:13px;color:#8f8f91;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ol-cell{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#2a2a2f}
.ol-dim{color:#8f8f91}
.ol-tag{display:inline-flex;align-items:center;height:26px;padding:0 9px;border-radius:5px;background:#f2f2f2;color:#626266;font-size:13px}
.ol-act{display:flex;justify-content:flex-end}
.ol-menuWrap{position:relative;display:inline-flex}
.ol-more{display:grid;place-items:center;width:30px;height:30px;border:0;border-radius:6px;background:transparent;color:#8f8f91;cursor:pointer}
.ol-more:hover{background:#efefef;color:#2a2a2f}
.ol-menu{position:absolute;right:0;top:34px;z-index:20;min-width:200px;padding:4px;border:1px solid #e9e9e9;border-radius:8px;background:#fff;box-shadow:0 8px 24px #0000001a}
.ol-menu button{display:flex;align-items:center;gap:8px;width:100%;height:32px;padding:0 8px;border:0;border-radius:6px;background:transparent;color:#bc452d;font:inherit;font-size:13px;cursor:pointer;text-align:left;white-space:nowrap}
.ol-menu button:hover{background:#fdeeea}
.ol-confirm{display:inline-flex;align-items:center;gap:6px}
.ol-confirm button{height:28px;padding:0 9px;border:0;border-radius:6px;background:#f6f6f6;color:#2a2a2f;font:inherit;font-size:12px;cursor:pointer}
.ol-confirm .ol-yes{background:#fdeeea;color:#bc452d;font-weight:500}
.ol-tr:has(.ol-confirm){grid-template-columns:minmax(220px,2.2fr) minmax(120px,1.3fr) minmax(110px,1.1fr) 170px 110px 150px}
.ol-empty{margin:0;padding:24px 20px;font-size:14px;color:#8f8f91}
.ol-foot{display:flex;align-items:center;justify-content:space-between;padding:12px 20px;border-top:1px solid #f0f0f0;font-size:13px;color:#8f8f91}
@media(max-width:980px){.ol-tr{grid-template-columns:minmax(0,1fr) 150px 80px}.ol-tr>:nth-child(2),.ol-tr>:nth-child(3),.ol-tr>:nth-child(5){display:none}.ol-hint{display:none}.ol-search{width:100%}}
.pt-statusCell{display:flex;flex-direction:column;align-items:flex-start;gap:3px;min-width:0}
.pt-reason{max-width:100%;font-size:12px;color:#8f8f91;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pt-titleDim{font-weight:400;color:#8f8f91}
.pt-tag{display:inline-flex;align-items:center;height:22px;padding:0 8px;border-radius:4px;font-size:12px;font-weight:500}
.pt-tag.is-grey{background:#f2f2f2;color:#626266}
.pt-tag.is-purple{background:#efebff;color:#5b3fd6}
.pt-tag.is-teal{background:#e3f7f5;color:#1f7a72}
.pt-tag.is-coral{background:#ffece7;color:#c2452a}
.pt-props{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));column-gap:24px;padding:8px 24px 16px 52px;background:#fff;border-top:1px solid #f0f0f0}
.pt-prop{display:flex;gap:8px;align-items:baseline;min-width:0;padding:11px 0;border-bottom:1px solid #f0f0f0;font-size:13px}
.pt-propKey{flex:none;color:#626266}
.pt-propVal{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500;color:#2a2a2f}
.pt-link{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#4f44e0;text-decoration:none;font-weight:500}
.pt-link:hover{text-decoration:underline}
.pt-empty{margin:0;padding:28px 16px;text-align:center;font-size:14px;color:#8f8f91}
.pt-more{display:flex;align-items:center;justify-content:space-between;margin-top:12px;font-size:13px;color:#8f8f91}
@media (max-width:900px){
  .pt-table{overflow-x:auto}
  .pt-row{min-width:960px}
  .pt-props{min-width:860px;grid-template-columns:repeat(2,minmax(0,1fr))}
  .pt-search{width:100%}
  .pt-top{align-items:stretch}
}
`;