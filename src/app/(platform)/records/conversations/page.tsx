"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowDownUp,
  AtSign,
  Check,
  CheckSquare2,
  ChevronDown,
  CircleHelp,
  Clock3,
  Download,
  ExternalLink,
  FileText,
  Filter,
  Link2,
  ListPlus,
  Mail,
  MessageCircle,
  MessageSquareText,
  MoreHorizontal,
  Plus,
  Settings2,
  Sparkles,
  Star,
  UserRound,
  X,
} from "lucide-react";

type ConversationStatus =
  | "New"
  | "Reviewing"
  | "Contacted"
  | "Waiting"
  | "Replied"
  | "Closed";

type ConversationType = "Post" | "Comment" | "Chat";

type Conversation = {
  id: string;
  title: string;
  person: string;
  subreddit: string;
  status: ConversationStatus;
  lastCaptured: string;
  type: ConversationType;
  opportunity: string;
  snippet: string;
  redditUrl: string;
};

type ColumnKey =
  | "conversation"
  | "person"
  | "subreddit"
  | "status"
  | "lastCaptured"
  | "type"
  | "opportunity";

type EditableField =
  | "title"
  | "person"
  | "subreddit"
  | "lastCaptured"
  | "opportunity";

type EditingCell = {
  id: string;
  field: EditableField | "status" | "type";
} | null;

type ConnectionStrength =
  | "Very weak"
  | "Weak"
  | "Moderate"
  | "Strong"
  | "Very strong";

type PersonPreview = {
  id: string;
  redditUsername: string;
  connectionStrength: ConnectionStrength;
  email: string;
  company: string;
};

type PersonHoverCardState = {
  person: PersonPreview;
  top: number;
  left: number;
} | null;

type ConversationDetailFocus = "notes" | "tasks" | "comments";
type PersonDetailFocus = "notes" | "tasks" | "comments";

const STORAGE_KEY = "bantico:conversations:v1";
const COLUMN_STORAGE_KEY = "bantico:conversations-column-widths:v1";

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  conversation: 360,
  person: 190,
  subreddit: 170,
  status: 150,
  lastCaptured: 180,
  type: 130,
  opportunity: 240,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  conversation: 250,
  person: 150,
  subreddit: 140,
  status: 125,
  lastCaptured: 150,
  type: 110,
  opportunity: 180,
};

const STATUSES: ConversationStatus[] = [
  "New",
  "Reviewing",
  "Contacted",
  "Waiting",
  "Replied",
  "Closed",
];

const TYPES: ConversationType[] = ["Post", "Comment", "Chat"];

const INITIAL_CONVERSATIONS: Conversation[] = [
  {
    id: "conversation-001",
    title: "Looking for a CRM that does not feel like a spreadsheet",
    person: "u/saasbuilder_",
    subreddit: "r/SaaS",
    status: "New",
    lastCaptured: "6 minutes ago",
    type: "Comment",
    opportunity: "CRM replacement search",
    snippet:
      "I have tried a few CRMs already, but all of them feel heavy and require too much manual upkeep. Is there anything simpler?",
    redditUrl: "https://www.reddit.com/r/SaaS/",
  },
  {
    id: "conversation-002",
    title: "How do you keep track of leads from Reddit?",
    person: "u/shopifyfounder92",
    subreddit: "r/shopify",
    status: "Reviewing",
    lastCaptured: "18 minutes ago",
    type: "Post",
    opportunity: "Reddit lead tracking",
    snippet:
      "We get useful replies and DMs from Reddit, but after a few days everything is scattered. Curious what other founders use.",
    redditUrl: "https://www.reddit.com/r/shopify/",
  },
  {
    id: "conversation-003",
    title: "Need a better way to manage customer conversations",
    person: "u/dtcbrandowner",
    subreddit: "r/ecommerce",
    status: "Contacted",
    lastCaptured: "31 minutes ago",
    type: "Comment",
    opportunity: "Unified customer context",
    snippet:
      "Instagram, email, and Reddit are all separate. I mainly need one place where my team can see the full context.",
    redditUrl: "https://www.reddit.com/r/ecommerce/",
  },
  {
    id: "conversation-004",
    title: "CRM recommendations for a small agency",
    person: "u/agencyops",
    subreddit: "r/agency",
    status: "Waiting",
    lastCaptured: "1 hour ago",
    type: "Post",
    opportunity: "Agency workspace",
    snippet:
      "We need separate client workspaces, simple follow-ups, and something the whole team will actually keep updated.",
    redditUrl: "https://www.reddit.com/r/agency/",
  },
  {
    id: "conversation-005",
    title: "Anyone using Reddit for wholesale lead generation?",
    person: "u/wholesalequestions",
    subreddit: "r/smallbusiness",
    status: "New",
    lastCaptured: "2 hours ago",
    type: "Post",
    opportunity: "Wholesale lead capture",
    snippet:
      "I keep finding potential wholesale buyers in niche communities but do not have a clean process for saving and following up.",
    redditUrl: "https://www.reddit.com/r/smallbusiness/",
  },
  {
    id: "conversation-006",
    title: "Support context gets lost between team members",
    person: "u/supportlead",
    subreddit: "r/CustomerSuccess",
    status: "Replied",
    lastCaptured: "3 hours ago",
    type: "Comment",
    opportunity: "Support relationship history",
    snippet:
      "Our biggest issue is not replying. It is knowing what the person already asked and who on the team handled it before.",
    redditUrl: "https://www.reddit.com/r/CustomerSuccess/",
  },
  {
    id: "conversation-007",
    title: "Follow-up reminders for community conversations",
    person: "u/retentionnerd",
    subreddit: "r/marketing",
    status: "Reviewing",
    lastCaptured: "5 hours ago",
    type: "Comment",
    opportunity: "Community follow-ups",
    snippet:
      "There are conversations I want to revisit later, but bookmarks are not enough. I need reminders and notes attached to the person.",
    redditUrl: "https://www.reddit.com/r/marketing/",
  },
  {
    id: "conversation-008",
    title: "How are social agencies handling multiple inboxes?",
    person: "u/socialagencyowner",
    subreddit: "r/SocialMediaMarketing",
    status: "Contacted",
    lastCaptured: "Yesterday",
    type: "Post",
    opportunity: "Multiple client inboxes",
    snippet:
      "We manage several brands and the handoff between DMs, comments, email, and internal notes is becoming impossible.",
    redditUrl: "https://www.reddit.com/r/SocialMediaMarketing/",
  },
  {
    id: "conversation-009",
    title: "Actively replacing our current CRM",
    person: "u/foundersearching",
    subreddit: "r/startups",
    status: "Replied",
    lastCaptured: "Yesterday",
    type: "Chat",
    opportunity: "High-intent CRM replacement",
    snippet:
      "We are actively evaluating replacements this month. The current CRM is too complicated and nobody wants to use it.",
    redditUrl: "https://www.reddit.com/r/startups/",
  },
  {
    id: "conversation-010",
    title: "What should a modern CRM automate?",
    person: "u/revops_priya",
    subreddit: "r/sales",
    status: "New",
    lastCaptured: "2 days ago",
    type: "Post",
    opportunity: "Revenue workflow automation",
    snippet:
      "The CRM should not just store records. It should help identify opportunities, explain why they matter, and prompt the next action.",
    redditUrl: "https://www.reddit.com/r/sales/",
  },
  {
    id: "conversation-011",
    title: "Community team still tracking relationships in Sheets",
    person: "u/communityethan",
    subreddit: "r/community",
    status: "Reviewing",
    lastCaptured: "2 days ago",
    type: "Comment",
    opportunity: "Community relationship CRM",
    snippet:
      "We have a spreadsheet with members, partners, and creators, but it is always outdated and there is no conversation history.",
    redditUrl: "https://www.reddit.com/r/community/",
  },
  {
    id: "conversation-012",
    title: "Need notes and reminders attached to Reddit users",
    person: "u/leahbuildscommunity",
    subreddit: "r/CommunityManager",
    status: "Contacted",
    lastCaptured: "3 days ago",
    type: "Comment",
    opportunity: "Reddit relationship management",
    snippet:
      "I want to save the user, add context, and remember to follow up without building another spreadsheet.",
    redditUrl: "https://www.reddit.com/r/CommunityManager/",
  },
  {
    id: "conversation-013",
    title: "Routing high-intent conversations to sales",
    person: "u/revenuejonah",
    subreddit: "r/revops",
    status: "Waiting",
    lastCaptured: "3 days ago",
    type: "Post",
    opportunity: "Intent routing",
    snippet:
      "We can find demand signals, but they still need to be qualified and assigned to the correct person quickly.",
    redditUrl: "https://www.reddit.com/r/revops/",
  },
  {
    id: "conversation-014",
    title: "Selected a pilot for social conversation tracking",
    person: "u/anacustomer",
    subreddit: "r/CRM",
    status: "Closed",
    lastCaptured: "4 days ago",
    type: "Chat",
    opportunity: "Bantico pilot",
    snippet:
      "We are ready to test a lightweight workflow that connects public intent, contacts, notes, follow-ups, and email.",
    redditUrl: "https://www.reddit.com/r/CRM/",
  },
  {
    id: "conversation-015",
    title: "Product questions keep repeating across communities",
    person: "u/productquestions",
    subreddit: "r/ProductManagement",
    status: "New",
    lastCaptured: "5 days ago",
    type: "Comment",
    opportunity: "Recurring product intelligence",
    snippet:
      "The same questions appear every week. It would be useful to save them, group them, and know which people raised them.",
    redditUrl: "https://www.reddit.com/r/ProductManagement/",
  },
  {
    id: "conversation-016",
    title: "Can purchase intent be detected from discussions?",
    person: "u/intentdata",
    subreddit: "r/GrowthHacking",
    status: "Replied",
    lastCaptured: "6 days ago",
    type: "Post",
    opportunity: "Purchase-intent scoring",
    snippet:
      "I am interested in scoring discussions by urgency and purchase intent rather than tracking every mention equally.",
    redditUrl: "https://www.reddit.com/r/GrowthHacking/",
  },
  {
    id: "conversation-017",
    title: "Lost a promising lead after forgetting to follow up",
    person: "u/missedfollowups",
    subreddit: "r/Entrepreneur",
    status: "Closed",
    lastCaptured: "1 week ago",
    type: "Comment",
    opportunity: "Follow-up recovery",
    snippet:
      "The person was interested, but I forgot to return to the thread until weeks later. Bookmarks are not a pipeline.",
    redditUrl: "https://www.reddit.com/r/Entrepreneur/",
  },
  {
    id: "conversation-018",
    title: "Customer support needs one person profile",
    person: "u/socialsupportops",
    subreddit: "r/customersuccess",
    status: "Contacted",
    lastCaptured: "1 week ago",
    type: "Post",
    opportunity: "Unified customer profile",
    snippet:
      "Support needs to see the same person across conversations, email, orders, and internal notes.",
    redditUrl: "https://www.reddit.com/r/customersuccess/",
  },
];


const PERSON_DIRECTORY: Record<string, PersonPreview> = {
  "u/shopifyfounder92": {
    id: "person-001",
    redditUsername: "u/shopifyfounder92",
    connectionStrength: "Strong",
    email: "maya@northstarcommerce.com",
    company: "Northstar Commerce",
  },
  "u/saasbuilder_": {
    id: "person-002",
    redditUsername: "u/saasbuilder_",
    connectionStrength: "Weak",
    email: "",
    company: "Buildflow",
  },
  "u/dtcbrandowner": {
    id: "person-003",
    redditUsername: "u/dtcbrandowner",
    connectionStrength: "Very weak",
    email: "",
    company: "Sunday Form",
  },
  "u/agencyops": {
    id: "person-004",
    redditUsername: "u/agencyops",
    connectionStrength: "Moderate",
    email: "hello@northstreetagency.com",
    company: "North Street",
  },
  "u/wholesalequestions": {
    id: "person-005",
    redditUsername: "u/wholesalequestions",
    connectionStrength: "Very weak",
    email: "",
    company: "",
  },
  "u/supportlead": {
    id: "person-006",
    redditUsername: "u/supportlead",
    connectionStrength: "Strong",
    email: "nina@brightcare.co",
    company: "BrightCare",
  },
  "u/retentionnerd": {
    id: "person-007",
    redditUsername: "u/retentionnerd",
    connectionStrength: "Weak",
    email: "",
    company: "Hearth & Hue",
  },
  "u/socialagencyowner": {
    id: "person-008",
    redditUsername: "u/socialagencyowner",
    connectionStrength: "Weak",
    email: "",
    company: "Current Social",
  },
  "u/foundersearching": {
    id: "person-009",
    redditUsername: "u/foundersearching",
    connectionStrength: "Moderate",
    email: "theo@signalstack.io",
    company: "SignalStack",
  },
  "u/revops_priya": {
    id: "person-010",
    redditUsername: "u/revops_priya",
    connectionStrength: "Very weak",
    email: "",
    company: "",
  },
  "u/communityethan": {
    id: "person-011",
    redditUsername: "u/communityethan",
    connectionStrength: "Weak",
    email: "",
    company: "Canvasly",
  },
  "u/leahbuildscommunity": {
    id: "person-012",
    redditUsername: "u/leahbuildscommunity",
    connectionStrength: "Moderate",
    email: "",
    company: "Noteable",
  },
  "u/revenuejonah": {
    id: "person-013",
    redditUsername: "u/revenuejonah",
    connectionStrength: "Strong",
    email: "jonah@relayops.com",
    company: "RelayOps",
  },
  "u/anacustomer": {
    id: "person-014",
    redditUsername: "u/anacustomer",
    connectionStrength: "Very strong",
    email: "ana@formly.co",
    company: "Formly",
  },
  "u/productquestions": {
    id: "person-015",
    redditUsername: "u/productquestions",
    connectionStrength: "Very weak",
    email: "",
    company: "",
  },
  "u/intentdata": {
    id: "person-016",
    redditUsername: "u/intentdata",
    connectionStrength: "Weak",
    email: "",
    company: "IntentGrid",
  },
  "u/missedfollowups": {
    id: "person-017",
    redditUsername: "u/missedfollowups",
    connectionStrength: "Very weak",
    email: "",
    company: "",
  },
  "u/socialsupportops": {
    id: "person-018",
    redditUsername: "u/socialsupportops",
    connectionStrength: "Moderate",
    email: "noah@ritualsupport.com",
    company: "Ritual Support",
  },
};

function personPreviewFor(username: string): PersonPreview {
  const known = PERSON_DIRECTORY[username];
  if (known) return known;

  const cleanUsername = username.replace(/^u\//, "").trim() || "unknown";
  return {
    id: `person-${cleanUsername.toLowerCase().replace(/[^a-z0-9_-]/g, "-")}`,
    redditUsername: username.startsWith("u/") ? username : `u/${username}`,
    connectionStrength: "Very weak",
    email: "",
    company: "",
  };
}

function strengthColor(strength: ConnectionStrength) {
  switch (strength) {
    case "Very strong":
      return "#02ad6e";
    case "Strong":
      return "#4d8ee8";
    case "Moderate":
      return "#f5a300";
    case "Weak":
      return "#f97514";
    default:
      return "#ff5454";
  }
}

function loadConversations(): Conversation[] {
  if (typeof window === "undefined") return INITIAL_CONVERSATIONS;

  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (!value) return INITIAL_CONVERSATIONS;

    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : INITIAL_CONVERSATIONS;
  } catch {
    return INITIAL_CONVERSATIONS;
  }
}

function loadColumnWidths(): Record<ColumnKey, number> {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    const value = window.localStorage.getItem(COLUMN_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_WIDTHS;

    return {
      ...DEFAULT_COLUMN_WIDTHS,
      ...(JSON.parse(value) as Partial<Record<ColumnKey, number>>),
    };
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}

function statusStyle(status: ConversationStatus) {
  switch (status) {
    case "New":
      return "border-[#bfd2fb] bg-[#e5eeff] text-[#215bc4]";
    case "Reviewing":
      return "border-[#e7d98a] bg-[#fff3cc] text-[#874d00]";
    case "Contacted":
      return "border-[#d0c1ff] bg-[#f5f0ff] text-[#6238b5]";
    case "Waiting":
      return "border-[#b4dfea] bg-[#ddf7ff] text-[#056c87]";
    case "Replied":
      return "border-[#b1e6cc] bg-[#e0fced] text-[#007d53]";
    default:
      return "border-[#d9dade] bg-[#f1f2f3] text-[#505155]";
  }
}

function typeStyle(type: ConversationType) {
  switch (type) {
    case "Post":
      return "border-[#d5c4ff] bg-[#f5f0ff] text-[#6238b5]";
    case "Comment":
      return "border-[#b5deea] bg-[#ddf7ff] text-[#056c87]";
    default:
      return "border-[#b5e5cc] bg-[#e0fced] text-[#007d53]";
  }
}

function Checkbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#266df0] bg-[#266df0] text-white"
          : "border-[#d9dade] bg-white text-transparent hover:border-[#a2a4a7]",
      ].join(" ")}
      style={{ borderRadius: 5 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[7px] rounded-full bg-white" />
      ) : (
        <Check className="h-[10px] w-[10px]" strokeWidth={2.6} />
      )}
    </button>
  );
}

function ToolbarButton({
  children,
  active = false,
  onClick,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-[30px] shrink-0 items-center gap-[6px] border px-[9px] text-[14px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors",
        active
          ? "border-[#b9cdf8] bg-[#f5f8ff]"
          : "border-[#e2e3e6] bg-white hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function ResizeHandle({
  column,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const appliedDeltaRef = useRef(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: MouseEvent) => {
      const totalDelta = event.clientX - startXRef.current;
      const incrementalDelta = totalDelta - appliedDeltaRef.current;
      appliedDeltaRef.current = totalDelta;
      onResize(column, incrementalDelta);
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [column, dragging, onResize]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onDoubleClick={() => onReset(column)}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        startXRef.current = event.clientX;
        appliedDeltaRef.current = 0;
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      className="absolute -right-[5px] top-0 z-30 h-full w-[10px] cursor-col-resize"
    >
      <span
        className={[
          "absolute bottom-0 left-[4px] top-0 w-px transition-colors",
          dragging ? "bg-[#266df0]" : "bg-transparent hover:bg-[#80acff]",
        ].join(" ")}
      />
    </div>
  );
}

function HeaderCell({
  column,
  icon,
  label,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  icon: React.ReactNode;
  label: string;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  return (
    <th className="relative h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[14px] font-[500] text-[#313236]">
      <div className="flex min-w-0 items-center gap-[7px]">
        <span className="shrink-0 text-[#8b8d91]">{icon}</span>
        <span className="truncate">{label}</span>
        <MoreHorizontal className="ml-auto h-[13px] w-[13px] shrink-0 text-[#a2a4a7]" />
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function TextEditor({
  value,
  onSave,
}: {
  value: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);

  return (
    <input
      autoFocus
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSave(draft);
        if (event.key === "Escape") onSave(value);
      }}
      className="h-[28px] w-full border border-[#80acff] bg-white px-[6px] text-[14px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      style={{ borderRadius: 6 }}
    />
  );
}

function ConversationIcon({ type }: { type: ConversationType }) {
  return (
    <span
      className="flex h-[18px] w-[18px] shrink-0 items-center justify-center border border-[#e1e2e5] bg-white text-[#85878b]"
      style={{ borderRadius: 6 }}
    >
      {type === "Post" ? (
        <FileText className="h-[11px] w-[11px]" strokeWidth={1.8} />
      ) : type === "Comment" ? (
        <MessageSquareText className="h-[11px] w-[11px]" strokeWidth={1.8} />
      ) : (
        <MessageCircle className="h-[11px] w-[11px]" strokeWidth={1.8} />
      )}
    </span>
  );
}

function PersonHoverCard({
  card,
  favorite,
  onToggleFavorite,
  onMouseEnter,
  onMouseLeave,
  onOpenDetails,
}: {
  card: NonNullable<PersonHoverCardState>;
  favorite: boolean;
  onToggleFavorite: () => void;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenDetails: (person: PersonPreview, focus?: PersonDetailFocus) => void;
}) {
  const { person } = card;
  const profileName = person.redditUsername.replace(/^u\//, "");
  const redditProfileUrl = `https://www.reddit.com/user/${encodeURIComponent(
    profileName,
  )}`;
  const primaryContact = person.email || `reddit.com/user/${profileName}`;
  const primaryContactHref = person.email
    ? `mailto:${person.email}`
    : redditProfileUrl;

  return (
    <div
      data-bantico-rounded-portal=""
      role="dialog"
      aria-label={`${person.redditUsername} quick preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[2147483646] flex w-[360px] max-w-[calc(100vw-24px)] select-text flex-col overflow-hidden border border-black/[0.04] bg-white text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        borderRadius: 12,
        boxShadow:
          "inset 0 0 0 1px transparent, 0 0 0 1px rgba(28,40,64,0.04), 0 4px 8px -4px rgba(28,40,64,0.12), 0 4px 12px -2px rgba(24,41,75,0.16)",
        animation: "banticoPersonHoverIn 80ms ease forwards",
        transformOrigin: "top left",
      }}
    >
      <div className="flex min-h-[66px] items-center gap-[10px] px-[12px] py-[10px]">
        <span
          className="flex h-[34px] w-[34px] shrink-0 items-center justify-center bg-[#f1f2f3] text-[#898a8d]"
          style={{ borderRadius: 9999 }}
        >
          <UserRound className="h-[19px] w-[19px]" strokeWidth={1.65} />
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-[4px]">
            <button
              type="button"
              onClick={() => onOpenDetails(person)}
              className="min-w-0 truncate text-left text-[15px] font-[600] leading-[18px] text-[#242528] hover:underline hover:decoration-[#bfc1c5] hover:underline-offset-[3px]"
            >
              {person.redditUsername}
            </button>
            <button
              type="button"
              aria-label={favorite ? "Remove from favorites" : "Add to favorites"}
              title={favorite ? "Remove from favorites" : "Add to favorites"}
              onClick={onToggleFavorite}
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#77797d] transition-colors hover:bg-black/[0.04]"
              style={{ borderRadius: 6 }}
            >
              <Star
                className="h-[14px] w-[14px]"
                fill={favorite ? "currentColor" : "none"}
                strokeWidth={1.65}
              />
            </button>
          </div>
          <div className="mt-[2px] truncate text-[13px] leading-[16px] text-[#85878b]">
            {person.email || "Email not captured"}
          </div>
        </div>
      </div>

      <div className="flex min-h-[40px] items-center border-t border-[#ececef] px-[12px] py-[8px]">
        <div className="flex min-w-0 items-center gap-[8px] text-[13px] leading-[16px] text-[#55575b]">
          <span
            className="h-[8px] w-[8px] shrink-0"
            style={{
              borderRadius: 9999,
              backgroundColor: strengthColor(person.connectionStrength),
            }}
          />
          <span className="truncate">
            {person.connectionStrength} connection with Elisabeth Bangoura
          </span>
        </div>
      </div>

      <div className="border-t border-[#ececef] px-[10px] py-[8px]">
        <a
          href={primaryContactHref}
          target={person.email ? undefined : "_blank"}
          rel={person.email ? undefined : "noreferrer"}
          className="flex h-[34px] min-w-0 items-center gap-[9px] px-[4px] text-[14px] text-[#266df0] transition-colors hover:bg-[#f6f7f7]"
          style={{ borderRadius: 7 }}
        >
          {person.email ? (
            <Mail
              className="h-[15px] w-[15px] shrink-0 text-[#65676b]"
              strokeWidth={1.7}
            />
          ) : (
            <AtSign
              className="h-[15px] w-[15px] shrink-0 text-[#65676b]"
              strokeWidth={1.8}
            />
          )}
          <span className="min-w-0 flex-1 truncate">{primaryContact}</span>
          {!person.email ? (
            <ExternalLink className="h-[12px] w-[12px] shrink-0 text-[#a0a2a6]" />
          ) : null}
        </a>
      </div>

      <div className="flex h-[46px] items-center gap-[6px] border-t border-[#ececef] px-[10px]">
        <button
          type="button"
          aria-label="Open notes"
          title="Open notes"
          onClick={() => onOpenDetails(person, "notes")}
          className="flex h-[28px] w-[28px] items-center justify-center border border-[#e1e2e5] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors hover:bg-[#f6f7f7]"
          style={{ borderRadius: 7 }}
        >
          <FileText className="h-[14px] w-[14px]" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Open tasks"
          title="Open tasks"
          onClick={() => onOpenDetails(person, "tasks")}
          className="flex h-[28px] w-[28px] items-center justify-center border border-[#e1e2e5] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors hover:bg-[#f6f7f7]"
          style={{ borderRadius: 7 }}
        >
          <CheckSquare2 className="h-[14px] w-[14px]" strokeWidth={1.75} />
        </button>
        <button
          type="button"
          aria-label="Open comments"
          title="Open comments"
          onClick={() => onOpenDetails(person, "comments")}
          className="flex h-[28px] w-[28px] items-center justify-center border border-[#e1e2e5] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors hover:bg-[#f6f7f7]"
          style={{ borderRadius: 7 }}
        >
          <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.75} />
        </button>
      </div>
    </div>
  );
}

export default function ConversationsPage() {
  const router = useRouter();
  const [conversations, setConversations] = useState<Conversation[]>(
    INITIAL_CONVERSATIONS,
  );
  const [hydrated, setHydrated] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sortDescending, setSortDescending] = useState(false);
  const [statusFilters, setStatusFilters] = useState<ConversationStatus[]>([]);
  const [openMenu, setOpenMenu] = useState<
    "view" | "filter" | "import" | null
  >(null);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [showNewConversationModal, setShowNewConversationModal] =
    useState(false);

  const [newTitle, setNewTitle] = useState("");
  const [newPerson, setNewPerson] = useState("");
  const [newSubreddit, setNewSubreddit] = useState("");
  const [newType, setNewType] = useState<ConversationType>("Post");
  const [newSnippet, setNewSnippet] = useState("");
  const [newRedditUrl, setNewRedditUrl] = useState("");

  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const [personHoverCard, setPersonHoverCard] =
    useState<PersonHoverCardState>(null);
  const [favoritePersonIds, setFavoritePersonIds] = useState<Set<string>>(
    new Set(),
  );
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setConversations(loadConversations());
    setColumnWidths(loadColumnWidths());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
  }, [conversations, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_STORAGE_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  const rows = useMemo(() => {
    const filtered =
      statusFilters.length === 0
        ? conversations
        : conversations.filter((conversation) =>
            statusFilters.includes(conversation.status),
          );

    if (!sortDescending) return filtered;
    return [...filtered].reverse();
  }, [conversations, sortDescending, statusFilters]);

  const allVisibleSelected =
    rows.length > 0 &&
    rows.every((conversation) => selectedIds.has(conversation.id));

  const someVisibleSelected =
    !allVisibleSelected &&
    rows.some((conversation) => selectedIds.has(conversation.id));

  const totalTableWidth =
    Object.values(columnWidths).reduce((sum, width) => sum + width, 0) + 340;

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;

    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function schedulePersonHoverCard(
    person: PersonPreview,
    anchor: HTMLElement,
  ) {
    cancelHoverClose();

    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }

    const rect = anchor.getBoundingClientRect();

    hoverOpenTimerRef.current = setTimeout(() => {
      const cardWidth = 360;
      const estimatedCardHeight = 198;
      const viewportPadding = 12;
      const gap = 4;

      let left = rect.left - 6;
      left = Math.max(
        viewportPadding,
        Math.min(left, window.innerWidth - cardWidth - viewportPadding),
      );

      let top = rect.bottom + gap;
      if (top + estimatedCardHeight > window.innerHeight - viewportPadding) {
        top = rect.top - estimatedCardHeight - gap;
      }

      top = Math.max(
        viewportPadding,
        Math.min(
          top,
          window.innerHeight - estimatedCardHeight - viewportPadding,
        ),
      );

      setPersonHoverCard({ person, top, left });
    }, 230);
  }

  function scheduleHoverClose() {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
    }

    hoverCloseTimerRef.current = setTimeout(() => {
      setPersonHoverCard(null);
    }, 150);
  }

  function clearHoverTimers() {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function openConversationDetails(
    conversation: Conversation,
    focus?: ConversationDetailFocus,
  ) {
    clearHoverTimers();
    setPersonHoverCard(null);

    const detailPath = `/records/conversations/${encodeURIComponent(
      conversation.id,
    )}`;

    router.push(focus ? `${detailPath}?focus=${focus}` : detailPath);
  }

  function openPersonDetails(person: PersonPreview, focus?: PersonDetailFocus) {
    clearHoverTimers();
    setPersonHoverCard(null);

    const detailPath = `/records/people/${encodeURIComponent(person.id)}`;
    router.push(focus ? `${detailPath}?focus=${focus}` : detailPath);
  }

  function toggleFavoritePerson(personId: string) {
    setFavoritePersonIds((current) => {
      const next = new Set(current);
      if (next.has(personId)) next.delete(personId);
      else next.add(personId);
      return next;
    });
  }

  function updateConversation(id: string, patch: Partial<Conversation>) {
    setConversations((current) =>
      current.map((conversation) =>
        conversation.id === id
          ? { ...conversation, ...patch }
          : conversation,
      ),
    );
  }

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (allVisibleSelected) {
        rows.forEach((conversation) => next.delete(conversation.id));
      } else {
        rows.forEach((conversation) => next.add(conversation.id));
      }

      return next;
    });
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(700, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function toggleStatusFilter(status: ConversationStatus) {
    setStatusFilters((current) =>
      current.includes(status)
        ? current.filter((item) => item !== status)
        : [...current, status],
    );
  }

  function createConversation() {
    const title = newTitle.trim();
    if (!title) return;

    const subreddit = newSubreddit.trim()
      ? newSubreddit.trim().startsWith("r/")
        ? newSubreddit.trim()
        : `r/${newSubreddit.trim()}`
      : "r/unknown";

    const person = newPerson.trim()
      ? newPerson.trim().startsWith("u/")
        ? newPerson.trim()
        : `u/${newPerson.trim()}`
      : "u/unknown";

    const conversation: Conversation = {
      id: `conversation-${Date.now()}`,
      title,
      person,
      subreddit,
      status: "New",
      lastCaptured: "Just now",
      type: newType,
      opportunity: "",
      snippet: newSnippet.trim() || "No captured excerpt yet.",
      redditUrl: newRedditUrl.trim() || "https://www.reddit.com/",
    };

    setConversations((current) => [conversation, ...current]);
    setNewTitle("");
    setNewPerson("");
    setNewSubreddit("");
    setNewType("Post");
    setNewSnippet("");
    setNewRedditUrl("");
    setShowNewConversationModal(false);
  }

  function renderEditableText(
    conversation: Conversation,
    field: EditableField,
    value: string,
    options?: { muted?: boolean },
  ) {
    const editing =
      editingCell?.id === conversation.id && editingCell.field === field;

    if (editing) {
      return (
        <TextEditor
          value={value}
          onSave={(nextValue) => {
            updateConversation(conversation.id, { [field]: nextValue });
            setEditingCell(null);
          }}
        />
      );
    }

    return (
      <button
        type="button"
        onDoubleClick={() =>
          setEditingCell({ id: conversation.id, field })
        }
        className={[
          "w-full truncate text-left text-[14px]",
          options?.muted ? "text-[#929498]" : "text-[#303236]",
        ].join(" ")}
        title={`${value || "Empty"} — double-click to edit`}
      >
        {value || "—"}
      </button>
    );
  }

  return (
    <main
      data-bantico-conversations=""
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-white text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => setOpenMenu(null)}
    >
      <style>{`
        @keyframes banticoPersonHoverIn {
          from { opacity: 0; transform: scale(0.985) translateY(-2px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 4px"] {
          border-radius: 4px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 5px"] {
          border-radius: 5px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 6px"] {
          border-radius: 6px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 7px"] {
          border-radius: 7px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 8px"] {
          border-radius: 8px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 10px"] {
          border-radius: 10px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 12px"] {
          border-radius: 12px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 14px"] {
          border-radius: 14px !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 50%"],
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) [style*="border-radius: 9999px"] {
          border-radius: 9999px !important;
        }
        [data-bantico-rounded-portal] {
          border-radius: 12px !important;
          overflow: hidden !important;
        }
        :is([data-bantico-conversations], [data-bantico-rounded-portal]) .rounded-full {
          border-radius: 9999px !important;
        }
      `}</style>

      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[12px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <span
            className="flex h-[20px] w-[20px] items-center justify-center bg-[#ddf7ff] text-[#0d99bd]"
            style={{ borderRadius: 6 }}
          >
            <MessageCircle className="h-[13px] w-[13px]" strokeWidth={2} />
          </span>
          <h1 className="truncate text-[14px] font-[550] text-[#26272a]">
            Conversations
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-[5px]">
          <span
            className="mr-[3px] flex h-[20px] w-[20px] items-center justify-center bg-[#9b69ff] text-[12px] font-[600] text-white"
            style={{ borderRadius: "50%" }}
          >
            E
          </span>
          <button
            type="button"
            className="h-[28px] px-[8px] text-[14px] font-[500] text-[#4d4f53] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            Share
          </button>
          <span className="mx-[2px] h-[18px] w-px bg-[#e4e5e7]" />
          <button
            type="button"
            aria-label="Comments"
            className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            aria-label="Help"
            className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            aria-label="More options"
            className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="ml-[3px] inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[14px] font-[550] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#f8f8f8]"
            style={{ borderRadius: 8 }}
          >
            <Sparkles className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Ask Bantico
          </button>
        </div>
      </header>

      <div className="relative flex h-[52px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[10px]">
        <div className="flex items-center gap-[7px]">
          <ToolbarButton>
            <span
              className="flex h-[15px] w-[15px] items-center justify-center bg-[#00b9eb] text-white"
              style={{ borderRadius: 4 }}
            >
              <MessageCircle className="h-[10px] w-[10px]" strokeWidth={2.2} />
            </span>
            All Conversations
            <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
          </ToolbarButton>

          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton
              active={openMenu === "view"}
              onClick={() =>
                setOpenMenu((current) =>
                  current === "view" ? null : "view",
                )
              }
            >
              <Settings2 className="h-[14px] w-[14px]" strokeWidth={1.8} />
              View settings
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </ToolbarButton>

            {openMenu === "view" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[230px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                <div className="px-[7px] py-[6px] text-[13px] font-[550] text-[#8a8c90]">
                  Table settings
                </div>
                <button
                  type="button"
                  onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                  className="flex h-[34px] w-full items-center px-[7px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                  style={{ borderRadius: 7 }}
                >
                  Reset column widths
                </button>
                <button
                  type="button"
                  onClick={() => setConversations(INITIAL_CONVERSATIONS)}
                  className="flex h-[34px] w-full items-center px-[7px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                  style={{ borderRadius: 7 }}
                >
                  Reset sample conversations
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-[7px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton
              active={openMenu === "import"}
              onClick={() =>
                setOpenMenu((current) =>
                  current === "import" ? null : "import",
                )
              }
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </ToolbarButton>

            {openMenu === "import" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[210px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                {[
                  "Import captured conversations",
                  "Export current view",
                  "Download template",
                ].map((label) => (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setOpenMenu(null)}
                    className="flex h-[34px] w-full items-center px-[8px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                    style={{ borderRadius: 7 }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setShowNewConversationModal(true)}
            className="inline-flex h-[30px] items-center gap-[6px] bg-[#266df0] px-[10px] text-[14px] font-[550] text-white shadow-[0_1px_2px_rgba(33,91,196,0.28)] hover:bg-[#215bc4]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={2} />
            New Conversation
          </button>
        </div>
      </div>

      <div className="relative flex h-[44px] shrink-0 items-center gap-[7px] border-b border-[#ececef] bg-white px-[10px]">
        <button
          type="button"
          onClick={() => setSortDescending((current) => !current)}
          className="inline-flex h-[28px] items-center gap-[5px] border border-[#e2e3e6] bg-white px-[8px] text-[14px] text-[#4e5054] shadow-[0_1px_2px_rgba(16,17,18,0.02)] hover:bg-[#f8f8f8]"
          style={{ borderRadius: 7 }}
        >
          <ArrowDownUp className="h-[13px] w-[13px] text-[#8a8c90]" />
          <span className="text-[#74767a]">Sorted by</span>
          <span className="font-[500] text-[#303236]">Last captured</span>
          <span className="text-[12px] text-[#8a8c90]">
            {sortDescending ? "↑" : "↓"}
          </span>
        </button>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() =>
              setOpenMenu((current) =>
                current === "filter" ? null : "filter",
              )
            }
            className={[
              "inline-flex h-[28px] items-center gap-[5px] border px-[8px] text-[14px] shadow-[0_1px_2px_rgba(16,17,18,0.02)]",
              statusFilters.length > 0 || openMenu === "filter"
                ? "border-[#b9cdf8] bg-[#f5f8ff] text-[#215bc4]"
                : "border-[#e2e3e6] bg-white text-[#77797d] hover:bg-[#f8f8f8]",
            ].join(" ")}
            style={{ borderRadius: 7 }}
          >
            <Filter className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Filter
            {statusFilters.length > 0 ? (
              <span
                className="flex h-[17px] min-w-[17px] items-center justify-center bg-[#266df0] px-[4px] text-[11px] font-[600] text-white"
                style={{ borderRadius: 5 }}
              >
                {statusFilters.length}
              </span>
            ) : null}
          </button>

          {openMenu === "filter" ? (
            <div
              className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="flex items-center justify-between px-[7px] py-[5px]">
                <span className="text-[13px] font-[550] text-[#8a8c90]">
                  Conversation status
                </span>
                {statusFilters.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStatusFilters([])}
                    className="text-[13px] font-[500] text-[#266df0]"
                  >
                    Clear
                  </button>
                ) : null}
              </div>

              {STATUSES.map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => toggleStatusFilter(status)}
                  className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[14px] text-[#303236] hover:bg-[#f6f7f7]"
                  style={{ borderRadius: 7 }}
                >
                  <span
                    className={[
                      "flex h-[16px] w-[16px] items-center justify-center border",
                      statusFilters.includes(status)
                        ? "border-[#266df0] bg-[#266df0] text-white"
                        : "border-[#d9dade] bg-white text-transparent",
                    ].join(" ")}
                    style={{ borderRadius: 5 }}
                  >
                    <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                  </span>
                  <span
                    className={`border px-[6px] py-[1px] text-[11px] ${statusStyle(
                      status,
                    )}`}
                    style={{ borderRadius: 6 }}
                  >
                    {status}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white">
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setPersonHoverCard(null);
          }}
          className="h-full w-full overflow-auto bg-white"
          style={{ paddingBottom: 36 }}
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-[14px]"
            style={{ width: totalTableWidth, minWidth: "100%" }}
          >
            <colgroup>
              <col style={{ width: columnWidths.conversation }} />
              <col style={{ width: columnWidths.person }} />
              <col style={{ width: columnWidths.subreddit }} />
              <col style={{ width: columnWidths.status }} />
              <col style={{ width: columnWidths.lastCaptured }} />
              <col style={{ width: columnWidths.type }} />
              <col style={{ width: columnWidths.opportunity }} />
              <col style={{ width: 340 }} />
            </colgroup>

            <thead className="sticky top-0 z-40 bg-white">
              <tr>
                <th className="sticky left-0 z-50 h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[14px] font-[500] text-[#313236] shadow-[1px_0_0_#ececef]">
                  <div className="flex items-center gap-[9px]">
                    <Checkbox
                      checked={allVisibleSelected}
                      indeterminate={someVisibleSelected}
                      label="Select all conversations"
                      onChange={toggleAllVisible}
                    />
                    <MessageCircle className="h-[14px] w-[14px] shrink-0 text-[#8b8d91]" />
                    <span className="truncate">Conversation</span>
                    <button
                      type="button"
                      aria-label="New conversation"
                      onClick={() => setShowNewConversationModal(true)}
                      className="ml-auto flex h-[22px] w-[22px] items-center justify-center text-[#8b8d91] hover:bg-black/[0.04]"
                      style={{ borderRadius: 6 }}
                    >
                      <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                    </button>
                  </div>
                  <ResizeHandle
                    column="conversation"
                    onResize={resizeColumn}
                    onReset={resetColumn}
                  />
                </th>

                <HeaderCell
                  column="person"
                  icon={<UserRound className="h-[14px] w-[14px]" />}
                  label="Person"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="subreddit"
                  icon={<AtSign className="h-[14px] w-[14px]" />}
                  label="Subreddit"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="status"
                  icon={<CheckSquare2 className="h-[14px] w-[14px]" />}
                  label="Status"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="lastCaptured"
                  icon={<Clock3 className="h-[14px] w-[14px]" />}
                  label="Last captured"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="type"
                  icon={<MessageSquareText className="h-[14px] w-[14px]" />}
                  label="Type"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
                <HeaderCell
                  column="opportunity"
                  icon={<Link2 className="h-[14px] w-[14px]" />}
                  label="Opportunity"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />

                <th className="h-[40px] border-b border-[#ececef] bg-white px-[12px] text-left font-[450] text-[#77797d]">
                  <button
                    type="button"
                    className="inline-flex items-center gap-[7px] text-[14px] hover:text-[#303236]"
                  >
                    <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                    Add column
                  </button>
                </th>
              </tr>
            </thead>

            <tbody>
              {rows.map((conversation) => {
                const selected = selectedIds.has(conversation.id);
                const rowBackground = selected
                  ? "bg-[#f0f5ff]"
                  : "bg-[#fcfbff]";

                return (
                  <tr
                    key={conversation.id}
                    className={[
                      "group",
                      selected ? "bg-[#f0f5ff]" : "hover:bg-[#fafafa]",
                    ].join(" ")}
                  >
                    <td
                      className={[
                        "sticky left-0 z-20 h-[38px] border-b border-r border-[#ececef] px-[10px] shadow-[1px_0_0_#ececef]",
                        selected
                          ? "bg-[#f0f5ff]"
                          : "bg-white group-hover:bg-[#fafafa]",
                      ].join(" ")}
                    >
                      <div className="flex min-w-0 items-center gap-[9px]">
                        <Checkbox
                          checked={selected}
                          label={`Select ${conversation.title}`}
                          onChange={() => toggleRow(conversation.id)}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            openConversationDetails(conversation)
                          }
                          className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
                        >
                          <ConversationIcon type={conversation.type} />
                          <span className="min-w-0 flex-1 truncate text-[14px] font-[500] text-[#303236] hover:underline">
                            {conversation.title}
                          </span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Open comments for ${conversation.title}`}
                          title="Open comments"
                          onClick={() =>
                            openConversationDetails(conversation, "comments")
                          }
                          className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
                          style={{ borderRadius: 6 }}
                        >
                          <MessageCircle
                            className="h-[12px] w-[12px]"
                            strokeWidth={1.8}
                          />
                        </button>
                      </div>
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                      onDoubleClick={(event) => {
                        if ((event.target as HTMLElement).closest("button")) return;
                        setEditingCell({ id: conversation.id, field: "person" });
                      }}
                    >
                      {editingCell?.id === conversation.id &&
                      editingCell.field === "person" ? (
                        <TextEditor
                          value={conversation.person}
                          onSave={(value) => {
                            updateConversation(conversation.id, { person: value });
                            setEditingCell(null);
                          }}
                        />
                      ) : (
                        (() => {
                          const person = personPreviewFor(conversation.person);
                          return (
                            <div
                              className="flex min-w-0 items-center gap-[7px]"
                              onMouseEnter={(event) =>
                                schedulePersonHoverCard(
                                  person,
                                  event.currentTarget,
                                )
                              }
                              onMouseLeave={scheduleHoverClose}
                            >
                              <span
                                className="flex h-[20px] w-[20px] shrink-0 items-center justify-center bg-[#f1f2f3] text-[#8b8d91]"
                                style={{ borderRadius: 9999 }}
                              >
                                <UserRound
                                  className="h-[12px] w-[12px]"
                                  strokeWidth={1.7}
                                />
                              </span>
                              <button
                                type="button"
                                onClick={() => openPersonDetails(person)}
                                className="min-w-0 flex-1 truncate text-left text-[14px] text-[#303236] hover:underline hover:decoration-[#c7c8cb] hover:underline-offset-[3px]"
                              >
                                {conversation.person}
                              </button>
                            </div>
                          );
                        })()
                      )}
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                    >
                      {editingCell?.id === conversation.id &&
                      editingCell.field === "subreddit" ? (
                        <TextEditor
                          value={conversation.subreddit}
                          onSave={(value) => {
                            updateConversation(conversation.id, {
                              subreddit: value,
                            });
                            setEditingCell(null);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={() =>
                            setEditingCell({
                              id: conversation.id,
                              field: "subreddit",
                            })
                          }
                          className="w-full truncate text-left"
                          title="Double-click to edit"
                        >
                          <span
                            className="inline-flex max-w-full items-center border border-[#f0c59f] bg-[#feeee1] px-[7px] py-[2px] text-[12px] font-[500] text-[#9e3f00]"
                            style={{ borderRadius: 7 }}
                          >
                            <span className="truncate">
                              {conversation.subreddit}
                            </span>
                          </span>
                        </button>
                      )}
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                    >
                      {editingCell?.id === conversation.id &&
                      editingCell.field === "status" ? (
                        <select
                          autoFocus
                          value={conversation.status}
                          onChange={(event) => {
                            updateConversation(conversation.id, {
                              status: event.target.value as ConversationStatus,
                            });
                            setEditingCell(null);
                          }}
                          onBlur={() => setEditingCell(null)}
                          className="h-[28px] w-full border border-[#80acff] bg-white px-[6px] text-[14px] outline-none ring-2 ring-[#266df01a]"
                          style={{ borderRadius: 6 }}
                        >
                          {STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={() =>
                            setEditingCell({
                              id: conversation.id,
                              field: "status",
                            })
                          }
                          className="w-full truncate text-left"
                          title="Double-click to edit"
                        >
                          <span
                            className={`inline-flex border px-[7px] py-[2px] text-[12px] font-[550] ${statusStyle(
                              conversation.status,
                            )}`}
                            style={{ borderRadius: 7 }}
                          >
                            {conversation.status}
                          </span>
                        </button>
                      )}
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                    >
                      {renderEditableText(
                        conversation,
                        "lastCaptured",
                        conversation.lastCaptured,
                      )}
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                    >
                      {editingCell?.id === conversation.id &&
                      editingCell.field === "type" ? (
                        <select
                          autoFocus
                          value={conversation.type}
                          onChange={(event) => {
                            updateConversation(conversation.id, {
                              type: event.target.value as ConversationType,
                            });
                            setEditingCell(null);
                          }}
                          onBlur={() => setEditingCell(null)}
                          className="h-[28px] w-full border border-[#80acff] bg-white px-[6px] text-[14px] outline-none ring-2 ring-[#266df01a]"
                          style={{ borderRadius: 6 }}
                        >
                          {TYPES.map((type) => (
                            <option key={type} value={type}>
                              {type}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <button
                          type="button"
                          onDoubleClick={() =>
                            setEditingCell({
                              id: conversation.id,
                              field: "type",
                            })
                          }
                          className="w-full truncate text-left"
                          title="Double-click to edit"
                        >
                          <span
                            className={`inline-flex border px-[7px] py-[2px] text-[12px] font-[550] ${typeStyle(
                              conversation.type,
                            )}`}
                            style={{ borderRadius: 7 }}
                          >
                            {conversation.type}
                          </span>
                        </button>
                      )}
                    </td>

                    <td
                      className={`h-[38px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                    >
                      {renderEditableText(
                        conversation,
                        "opportunity",
                        conversation.opportunity,
                        { muted: !conversation.opportunity },
                      )}
                    </td>

                    <td
                      className={[
                        "h-[38px] border-b border-[#ececef]",
                        selected ? "bg-[#f0f5ff]" : "bg-white",
                      ].join(" ")}
                    />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-white"
          aria-label="Table calculations"
        >
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${columnWidths.conversation}px ${columnWidths.person}px ${columnWidths.subreddit}px ${columnWidths.status}px ${columnWidths.lastCaptured}px ${columnWidths.type}px ${columnWidths.opportunity}px 340px`,
            }}
          >
            <div className="h-[36px] border-r border-[#ececef] bg-white" />

            {[
              "person",
              "subreddit",
              "status",
              "lastCaptured",
              "type",
              "opportunity",
            ].map((field) => (
              <div
                key={field}
                className="flex h-[36px] items-center justify-center border-r border-[#ececef] bg-white px-[10px] text-center text-[14px] text-[#8a8c90]"
              >
                + Add calculation
              </div>
            ))}

            <div className="h-[36px] bg-white" />
          </div>

          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-white px-[10px] text-right text-[14px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.conversation }}
          >
            {rows.length} count
          </div>
        </div>
      </div>

      {selectedIds.size > 0 ? (
        <div
          className="pointer-events-auto absolute bottom-[62px] left-1/2 z-50 flex -translate-x-1/2 items-center border border-black/[0.08] bg-white p-[5px] shadow-[0_4px_12px_-2px_rgba(24,41,75,0.16),0_4px_8px_-4px_rgba(28,40,64,0.12)]"
          style={{ borderRadius: 14 }}
        >
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="flex h-[30px] items-center gap-[6px] px-[7px] text-[14px] text-[#55575b] hover:bg-[#f6f7f7]"
            style={{ borderRadius: 7 }}
          >
            <span
              className="bg-[#266df0] px-[5px] py-[1px] text-[13px] font-[600] text-white"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />

          <button
            type="button"
            className="flex h-[30px] items-center gap-[6px] px-[9px] text-[14px] font-[500] text-[#303236] hover:bg-[#f6f7f7]"
            style={{ borderRadius: 7 }}
          >
            <ListPlus className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Add to list
          </button>
          <button
            type="button"
            className="flex h-[30px] items-center gap-[6px] px-[9px] text-[14px] font-[500] text-[#303236] hover:bg-[#f6f7f7]"
            style={{ borderRadius: 7 }}
          >
            <Link2 className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Link opportunity
          </button>
          <button
            type="button"
            className="flex h-[30px] items-center gap-[6px] px-[9px] text-[14px] font-[500] text-[#303236] hover:bg-[#f6f7f7]"
            style={{ borderRadius: 7 }}
          >
            <CheckSquare2 className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Create task
          </button>
          <button
            type="button"
            className="flex h-[30px] items-center gap-[5px] px-[9px] text-[14px] font-[500] text-[#303236] hover:bg-[#f6f7f7]"
            style={{ borderRadius: 7 }}
          >
            More
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
        </div>
      ) : null}

      {personHoverCard && typeof document !== "undefined"
        ? createPortal(
            <PersonHoverCard
              card={personHoverCard}
              favorite={favoritePersonIds.has(personHoverCard.person.id)}
              onToggleFavorite={() =>
                toggleFavoritePerson(personHoverCard.person.id)
              }
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenDetails={openPersonDetails}
            />,
            document.body,
          )
        : null}

      {showNewConversationModal ? (
        <div
          role="presentation"
          onMouseDown={() => setShowNewConversationModal(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/[0.20] p-[20px] backdrop-blur-[1px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-conversation-title"
            onMouseDown={(event) => event.stopPropagation()}
            className="w-full max-w-[560px] overflow-hidden border border-black/[0.08] bg-white shadow-[0_18px_80px_rgba(28,40,64,0.24)]"
            style={{ borderRadius: 12 }}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px]">
                <span
                  className="flex h-[22px] w-[22px] items-center justify-center bg-[#ddf7ff] text-[#0d99bd]"
                  style={{ borderRadius: 6 }}
                >
                  <MessageCircle className="h-[14px] w-[14px]" strokeWidth={2} />
                </span>
                <h2
                  id="new-conversation-title"
                  className="text-[15px] font-[600] text-[#26272a]"
                >
                  New conversation
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewConversationModal(false)}
                className="flex h-[26px] w-[26px] items-center justify-center text-[#6f7175] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="space-y-[13px] p-[14px]">
              <label className="block">
                <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                  Conversation title
                </span>
                <input
                  autoFocus
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  placeholder="What is this conversation about?"
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[14px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>

              <div className="grid grid-cols-3 gap-[10px]">
                <label className="block">
                  <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                    Reddit user
                  </span>
                  <input
                    value={newPerson}
                    onChange={(event) => setNewPerson(event.target.value)}
                    placeholder="u/username"
                    className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[14px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                    style={{ borderRadius: 7 }}
                  />
                </label>

                <label className="block">
                  <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                    Subreddit
                  </span>
                  <input
                    value={newSubreddit}
                    onChange={(event) => setNewSubreddit(event.target.value)}
                    placeholder="r/SaaS"
                    className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[14px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                    style={{ borderRadius: 7 }}
                  />
                </label>

                <label className="block">
                  <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                    Type
                  </span>
                  <select
                    value={newType}
                    onChange={(event) =>
                      setNewType(event.target.value as ConversationType)
                    }
                    className="h-[36px] w-full border border-[#dfe0e3] bg-white px-[9px] text-[14px] text-[#26272a] outline-none focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                    style={{ borderRadius: 7 }}
                  >
                    {TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block">
                <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                  Captured excerpt
                </span>
                <textarea
                  value={newSnippet}
                  onChange={(event) => setNewSnippet(event.target.value)}
                  placeholder="Paste the relevant post, comment, or message excerpt"
                  rows={4}
                  className="w-full resize-none border border-[#dfe0e3] px-[9px] py-[8px] text-[14px] leading-[1.5] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>

              <label className="block">
                <span className="mb-[5px] block text-[13px] font-[550] text-[#67696d]">
                  Reddit URL
                </span>
                <input
                  value={newRedditUrl}
                  onChange={(event) => setNewRedditUrl(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") createConversation();
                  }}
                  placeholder="https://www.reddit.com/r/..."
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[14px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-[7px] border-t border-[#ececef] px-[14px] py-[11px]">
              <button
                type="button"
                onClick={() => setShowNewConversationModal(false)}
                className="h-[30px] border border-[#dfe0e3] bg-white px-[10px] text-[14px] font-[500] text-[#3f4145] hover:bg-[#f8f8f8]"
                style={{ borderRadius: 7 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createConversation}
                disabled={!newTitle.trim()}
                className="h-[30px] bg-[#266df0] px-[11px] text-[14px] font-[550] text-white hover:bg-[#215bc4] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderRadius: 7 }}
              >
                Create conversation
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}