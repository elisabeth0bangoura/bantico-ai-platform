"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import {
  ArrowDownUp,
  Linkedin,
  Building2,
  Check,
  ChevronDown,
  CircleHelp,
  Clock3,
  Download,
  Filter,
  ExternalLink,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Settings2,
  Sparkles,
  Star,
  UserRound,
  UsersRound,
  X,
  Zap,
} from "lucide-react";

type BuyerFit =
  | "Weak fit"
  | "Possible fit"
  | "Good fit"
  | "Strong fit"
  | "Best fit";

type Person = {
  id: string;
  redditUsername: string;
  connectionStrength: BuyerFit;
  lastContacted: string;
  lastReply: string;
  email: string;
  company: string;
  linkedin: string;
};

type ColumnKey =
  | "person"
  | "connectionStrength"
  | "lastContacted"
  | "lastReply"
  | "email"
  | "company"
  | "linkedin";

type EditableField =
  | "redditUsername"
  | "lastContacted"
  | "lastReply"
  | "email"
  | "company"
  | "linkedin";

type EditingCell = {
  id: string;
  field: EditableField | "connectionStrength";
} | null;

type PersonHoverCardState = {
  person: Person;
  top: number;
  left: number;
} | null;

type PersonDetailFocus = "notes" | "tasks" | "comments";

const STORAGE_KEY = "bantico:people-contacts:v3";
const COLUMN_STORAGE_KEY = "bantico:people-contacts-column-widths:v4";

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  connectionStrength: 215,
  lastContacted: 255,
  lastReply: 255,
  email: 250,
  company: 220,
  linkedin: 220,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  connectionStrength: 175,
  lastContacted: 180,
  lastReply: 180,
  email: 190,
  company: 170,
  linkedin: 170,
};

const CONNECTION_STRENGTHS: BuyerFit[] = [
  "Weak fit",
  "Possible fit",
  "Good fit",
  "Strong fit",
  "Best fit",
];

const BUYER_FIT_RANK: Record<BuyerFit, number> = {
  "Weak fit": 1,
  "Possible fit": 2,
  "Good fit": 3,
  "Strong fit": 4,
  "Best fit": 5,
};

const BUYER_FIT_PILL_STYLES: Record<BuyerFit, string> = {
  "Weak fit": "bg-[#fff5f5] text-[#9b3a3a]",
  "Possible fit": "bg-[#fff8ef] text-[#9a5a1f]",
  "Good fit": "bg-[#fffbea] text-[#846c16]",
  "Strong fit": "bg-[#f3f7fd] text-[#3e6590]",
  "Best fit": "bg-[#f2f8f4] text-[#3f754e]",
};

const INITIAL_PEOPLE: Person[] = [
  {
    id: "person-001",
    redditUsername: "Maya Chen",
    connectionStrength: "Best fit",
    lastContacted: "VP of Sales",
    lastReply:
      "Owns revenue tooling and is hiring the company’s first outbound sales team.",
    email: "maya@northstar-ai.com",
    company: "Northstar AI",
    linkedin: "maya-chen-northstar",
  },
  {
    id: "person-002",
    redditUsername: "Daniel Brooks",
    connectionStrength: "Strong fit",
    lastContacted: "Founder & CEO",
    lastReply:
      "Still leads sales directly and controls purchasing for the company’s go-to-market stack.",
    email: "daniel@relaystack.io",
    company: "RelayStack",
    linkedin: "daniel-brooks-relaystack",
  },
  {
    id: "person-003",
    redditUsername: "Priya Shah",
    connectionStrength: "Best fit",
    lastContacted: "Head of Revenue Operations",
    lastReply:
      "Evaluates CRM and prospecting systems and owns sales-process efficiency across the team.",
    email: "priya@signaldesk.io",
    company: "SignalDesk",
    linkedin: "priya-shah-revops",
  },
  {
    id: "person-004",
    redditUsername: "Lucas Weber",
    connectionStrength: "Strong fit",
    lastContacted: "Co-founder",
    lastReply:
      "Runs founder-led sales and is building a repeatable customer-acquisition process.",
    email: "lucas@metricfox.com",
    company: "MetricFox",
    linkedin: "lucas-weber-metricfox",
  },
  {
    id: "person-005",
    redditUsername: "Sofia Martinez",
    connectionStrength: "Good fit",
    lastContacted: "Sales Director",
    lastReply:
      "Leads pipeline generation and can influence the purchase of prospecting and CRM software.",
    email: "sofia@orbitdesk.com",
    company: "OrbitDesk",
    linkedin: "sofia-martinez-sales",
  },
  {
    id: "person-006",
    redditUsername: "Noah Williams",
    connectionStrength: "Best fit",
    lastContacted: "Chief Revenue Officer",
    lastReply:
      "Owns revenue strategy, sales tooling, and the budget for improving account prioritization.",
    email: "noah@revpilot.co",
    company: "RevPilot",
    linkedin: "noah-williams-revenue",
  },
  {
    id: "person-007",
    redditUsername: "Amara Okafor",
    connectionStrength: "Strong fit",
    lastContacted: "Head of Growth",
    lastReply:
      "Responsible for finding scalable acquisition channels and improving target-account quality.",
    email: "amara@growthgrid.io",
    company: "GrowthGrid",
    linkedin: "amara-okafor-growth",
  },
  {
    id: "person-008",
    redditUsername: "Ethan Cole",
    connectionStrength: "Good fit",
    lastContacted: "Agency Owner",
    lastReply:
      "Owns new-business development and decides which tools the agency uses to source clients.",
    email: "ethan@studioos.app",
    company: "StudioOS",
    linkedin: "ethan-cole-agency",
  },
  {
    id: "person-009",
    redditUsername: "Lena Hoffmann",
    connectionStrength: "Strong fit",
    lastContacted: "VP of Marketing",
    lastReply:
      "Works closely with sales on account selection and is expanding the company’s outbound motion.",
    email: "lena@marketnest.co",
    company: "MarketNest",
    linkedin: "lena-hoffmann-marketing",
  },
  {
    id: "person-010",
    redditUsername: "Jonah Reed",
    connectionStrength: "Best fit",
    lastContacted: "Head of Sales",
    lastReply:
      "Owns the sales team’s prospecting workflow and is accountable for pipeline quality.",
    email: "jonah@pipelineos.io",
    company: "PipelineOS",
    linkedin: "jonah-reed-sales",
  },
  {
    id: "person-011",
    redditUsername: "Ana Torres",
    connectionStrength: "Good fit",
    lastContacted: "Revenue Operations Manager",
    lastReply:
      "Manages CRM processes and can champion a better account-research workflow internally.",
    email: "ana@accountflow.io",
    company: "AccountFlow",
    linkedin: "ana-torres-revops",
  },
  {
    id: "person-012",
    redditUsername: "Theo Martin",
    connectionStrength: "Strong fit",
    lastContacted: "Founder",
    lastReply:
      "Personally handles early sales and needs a faster way to identify companies worth contacting.",
    email: "theo@scopebase.io",
    company: "Scopebase",
    linkedin: "theo-martin-scopebase",
  },
  {
    id: "person-013",
    redditUsername: "Sara Kim",
    connectionStrength: "Best fit",
    lastContacted: "VP of Revenue",
    lastReply:
      "Controls revenue systems and is currently standardizing the company’s sales process.",
    email: "sara@leadframe.io",
    company: "Leadframe",
    linkedin: "sara-kim-revenue",
  },
  {
    id: "person-014",
    redditUsername: "Oliver Grant",
    connectionStrength: "Possible fit",
    lastContacted: "Sales Operations Lead",
    lastReply:
      "Influences tooling decisions but may need executive approval for a new platform.",
    email: "oliver@salesdock.app",
    company: "Salesdock",
    linkedin: "oliver-grant-salesops",
  },
  {
    id: "person-015",
    redditUsername: "Nina Patel",
    connectionStrength: "Strong fit",
    lastContacted: "Chief Operating Officer",
    lastReply:
      "Owns operational efficiency and purchasing at a company still building its commercial team.",
    email: "nina@clientflow.app",
    company: "ClientFlow",
    linkedin: "nina-patel-operations",
  },
  {
    id: "person-016",
    redditUsername: "Marcus Lee",
    connectionStrength: "Good fit",
    lastContacted: "Demand Generation Director",
    lastReply:
      "Responsible for target-account programs and can influence prospecting-tool adoption.",
    email: "marcus@intentbase.ai",
    company: "IntentBase",
    linkedin: "marcus-lee-demandgen",
  },
  {
    id: "person-017",
    redditUsername: "Leah Morgan",
    connectionStrength: "Possible fit",
    lastContacted: "Business Development Lead",
    lastReply:
      "Uses prospect data daily, although final budget approval likely sits with the founder.",
    email: "leah@commerceloop.co",
    company: "CommerceLoop",
    linkedin: "leah-morgan-business-development",
  },
  {
    id: "person-018",
    redditUsername: "Alex Fischer",
    connectionStrength: "Best fit",
    lastContacted: "Founder & CEO",
    lastReply:
      "Owns the buying decision and is actively moving the company beyond founder-led prospecting.",
    email: "alex@cloudharbor.io",
    company: "CloudHarbor",
    linkedin: "alex-fischer-cloudharbor",
  },
  {
    id: "person-019",
    redditUsername: "Chloe Bennett",
    connectionStrength: "Good fit",
    lastContacted: "Commercial Director",
    lastReply:
      "Leads new-logo revenue and is responsible for improving sales-team productivity.",
    email: "chloe@worklane.app",
    company: "Worklane",
    linkedin: "chloe-bennett-commercial",
  },
  {
    id: "person-020",
    redditUsername: "Samuel Wright",
    connectionStrength: "Strong fit",
    lastContacted: "Head of Partnerships",
    lastReply:
      "Owns partner-sourced pipeline and needs better company and decision-maker research.",
    email: "samuel@cartpilot.io",
    company: "CartPilot",
    linkedin: "samuel-wright-partnerships",
  },
  {
    id: "person-021",
    redditUsername: "Isabelle Laurent",
    connectionStrength: "Best fit",
    lastContacted: "VP of Go-to-Market",
    lastReply:
      "Owns account selection, sales execution, and the systems used by the go-to-market team.",
    email: "isabelle@brieflyai.com",
    company: "Briefly AI",
    linkedin: "isabelle-laurent-gtm",
  },
  {
    id: "person-022",
    redditUsername: "Ben Carter",
    connectionStrength: "Weak fit",
    lastContacted: "Account Executive",
    lastReply:
      "Uses prospecting tools but does not appear to control the budget or final buying decision.",
    email: "ben@teamwise.app",
    company: "Teamwise",
    linkedin: "ben-carter-account-executive",
  },
  {
    id: "person-023",
    redditUsername: "Emily Novak",
    connectionStrength: "Strong fit",
    lastContacted: "Director of Sales",
    lastReply:
      "Leads a growing sales team and is responsible for prospect quality and rep productivity.",
    email: "emily@beaconcrm.io",
    company: "BeaconCRM",
    linkedin: "emily-novak-sales",
  },
  {
    id: "person-024",
    redditUsername: "David Ross",
    connectionStrength: "Best fit",
    lastContacted: "Chief Commercial Officer",
    lastReply:
      "Owns commercial strategy and has authority over the company’s CRM and prospecting stack.",
    email: "david@revwave.io",
    company: "Revwave",
    linkedin: "david-ross-commercial",
  },
];

function loadPeople(): Person[] {
  if (typeof window === "undefined") return INITIAL_PEOPLE;

  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    if (!value) return INITIAL_PEOPLE;

    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : INITIAL_PEOPLE;
  } catch {
    return INITIAL_PEOPLE;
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
          ? "border-[#8677ff] bg-[#8677ff] text-white"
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
        "inline-flex h-[30px] shrink-0 items-center gap-[6px] border px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors",
        active
          ? "border-[#d8d3ff] bg-[#f7f5ff]"
          : "border-[#e2e3e6] bg-white hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function forceRounded(
  node: HTMLElement | null,
  radius = "8px",
) {
  if (!node) return;
  node.style.setProperty("border-radius", radius, "important");
}

function NeutralPersonAvatar() {
  return (
    <span
      className="flex h-[16px] w-[16px] shrink-0 items-center justify-center bg-[#f0f1f2] text-[#8e9094]"
      style={{ borderRadius: "50%" }}
    >
      <UserRound className="h-[11px] w-[11px]" strokeWidth={1.8} />
    </span>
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
          dragging ? "bg-[#8677ff]" : "bg-transparent hover:bg-[#80acff]",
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
    <th className="relative h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[13px] font-[450] text-[#77797d]">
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
  type = "text",
}: {
  value: string;
  onSave: (value: string) => void;
  type?: "text" | "email";
}) {
  const [draft, setDraft] = useState(value);

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSave(draft);
        if (event.key === "Escape") onSave(value);
      }}
      className="h-[28px] w-full border border-[#80acff] bg-white px-[6px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      style={{ borderRadius: 6 }}
    />
  );
}

function PersonHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenDetails,
}: {
  card: NonNullable<PersonHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenDetails: (person: Person, focus?: PersonDetailFocus) => void;
}) {
  const { person } = card;
  const profileUrl = person.linkedin
    ? person.linkedin.startsWith("http")
      ? person.linkedin
      : `https://www.linkedin.com/in/${person.linkedin}`
    : "";
  const profileLabel = person.linkedin
    ? person.linkedin.startsWith("http")
      ? person.linkedin.replace(
          /^https?:\/\/(?:www\.)?linkedin\.com\/in\//i,
          "linkedin.com/in/",
        )
      : `linkedin.com/in/${person.linkedin}`
    : "LinkedIn not captured";

  return (
    <div
      role="dialog"
      aria-label={`${person.redditUsername} quick preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[200] w-[320px] bg-transparent text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        background: "transparent",
        filter:
          "drop-shadow(0 14px 24px rgba(28, 40, 64, 0.18)) drop-shadow(0 2px 5px rgba(28, 40, 64, 0.10))",
        isolation: "isolate",
      }}
    >
      <div
        ref={(node) => {
          if (!node) return;

          // Force the radius with inline !important because the app's global
          // styles can otherwise override normal rounded utilities.
          node.style.setProperty("border-radius", "14px", "important");
          node.style.setProperty("overflow", "hidden", "important");
          node.style.setProperty(
            "clip-path",
            "inset(0 round 14px)",
            "important",
          );
        }}
        className="!overflow-hidden !rounded-[14px] border border-[#e1e2e5] bg-white"
        style={{
          borderRadius: "14px",
          overflow: "hidden",
          clipPath: "inset(0 round 14px)",
          backgroundClip: "padding-box",
          transform: "translateZ(0)",
        }}
      >
      <div className="flex min-h-[62px] items-center gap-[10px] px-[12px] py-[10px]">
        <span
            ref={(node) => {
            node?.style.setProperty("border-radius", "9999px", "important");
            node?.style.setProperty("overflow", "hidden", "important");
            }}
            className="flex h-[32px] w-[32px] shrink-0 items-center justify-center overflow-hidden bg-[#f0f1f2] text-[#85878b]"
            style={{
            borderRadius: "9999px",
            }}
        >
            <UserRound
            className="h-[18px] w-[18px]"
            strokeWidth={1.75}
            />
        </span>


        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-[6px]">
            <button
              type="button"
              onClick={() => onOpenDetails(person)}
              className="min-w-0 truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              {person.redditUsername}
            </button>
            <button
              ref={(node) => forceRounded(node, "6px")}
              type="button"
              aria-label="Favorite person"
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center bg-transparent text-[#8c8e92] transition-colors hover:bg-black/[0.05]"
              style={{ borderRadius: "6px" }}
            >
              <Star className="h-[13px] w-[13px]" strokeWidth={1.7} />
            </button>
          </div>

          <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
            {person.lastContacted}{person.company ? ` at ${person.company}` : ""}
          </div>
        </div>
      </div>

        <div className="border-y border-[#ececef] bg-white px-[12px] py-[9px]">
          <div
            ref={(node) => forceRounded(node, "7px")}
            className={`inline-flex h-[24px] max-w-full items-center px-[8px] text-[12px] font-[500] leading-none shadow-none ring-0 outline-none ${BUYER_FIT_PILL_STYLES[person.connectionStrength]}`}
            style={{ borderRadius: "7px" }}
          >
            
            <span className="truncate">
              {person.connectionStrength} · recommended buyer
            </span>
          </div>
        </div>

        <div className="px-[10px] py-[8px]">
          {profileUrl ? (
            <a
              ref={(node) => forceRounded(node, "8px")}
              href={profileUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-[34px] min-w-0 items-center gap-[8px] px-[8px] text-[13px] text-[#266df0] transition-colors hover:bg-white"
              style={{ borderRadius: "8px" }}
            >
              <Linkedin
                className="h-[14px] w-[14px] shrink-0 text-[#65676b]"
                strokeWidth={1.8}
              />
              <span className="min-w-0 flex-1 truncate">{profileLabel}</span>
              <ExternalLink className="h-[12px] w-[12px] shrink-0 text-[#a0a2a6]" />
            </a>
          ) : (
            <div
              ref={(node) => forceRounded(node, "8px")}
              className="flex h-[34px] min-w-0 items-center gap-[8px] px-[8px] text-[13px] text-[#8a8c90]"
              style={{ borderRadius: "8px" }}
            >
              <Linkedin
                className="h-[14px] w-[14px] shrink-0 text-[#8a8c90]"
                strokeWidth={1.8}
              />
              <span className="min-w-0 flex-1 truncate">{profileLabel}</span>
            </div>
          )}
        </div>

        <div className="flex h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px]">
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open notes"
            title="Open notes"
            onClick={() => onOpenDetails(person, "notes")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-white"
            style={{ borderRadius: "8px" }}
          >
            <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open tasks"
            title="Open tasks"
            onClick={() => onOpenDetails(person, "tasks")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-white"
            style={{ borderRadius: "8px" }}
          >
            <Check className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open comments"
            title="Open comments"
            onClick={() => onOpenDetails(person, "comments")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-white text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-white"
            style={{ borderRadius: "8px" }}
          >
            <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PeoplePage() {
  const router = useRouter();
  const [people, setPeople] = useState<Person[]>(INITIAL_PEOPLE);
  const [hydrated, setHydrated] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sortDescending, setSortDescending] = useState(false);
  const [strengthFilters, setStrengthFilters] = useState<BuyerFit[]>([]);
  const [openMenu, setOpenMenu] = useState<
    "view" | "filter" | "import" | null
  >(null);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [showNewPersonModal, setShowNewPersonModal] = useState(false);
  const [newRedditUsername, setNewRedditUsername] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newCompany, setNewCompany] = useState("");
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const [personHoverCard, setPersonHoverCard] =
    useState<PersonHoverCardState>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setPeople(loadPeople());
    setColumnWidths(loadColumnWidths());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(people));
  }, [hydrated, people]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_STORAGE_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  const rows = useMemo(() => {
    const filtered =
      strengthFilters.length === 0
        ? people
        : people.filter((person) =>
            strengthFilters.includes(person.connectionStrength),
          );

    return [...filtered].sort((a, b) =>
      sortDescending
        ? BUYER_FIT_RANK[a.connectionStrength] -
          BUYER_FIT_RANK[b.connectionStrength]
        : BUYER_FIT_RANK[b.connectionStrength] -
          BUYER_FIT_RANK[a.connectionStrength],
    );
  }, [people, sortDescending, strengthFilters]);

  const allVisibleSelected =
    rows.length > 0 && rows.every((person) => selectedIds.has(person.id));
  const someVisibleSelected =
    !allVisibleSelected && rows.some((person) => selectedIds.has(person.id));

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
    person: Person,
    anchor: HTMLElement,
  ) {
    cancelHoverClose();

    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }

    const rect = anchor.getBoundingClientRect();

    hoverOpenTimerRef.current = setTimeout(() => {
      const cardWidth = 320;
      const estimatedCardHeight = 166;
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
        Math.min(top, window.innerHeight - estimatedCardHeight - viewportPadding),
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

  function openPersonDetails(person: Person, focus?: PersonDetailFocus) {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }

    setPersonHoverCard(null);

    const detailPath = `/records/people/${encodeURIComponent(person.id)}`;
    router.push(focus ? `${detailPath}?focus=${focus}` : detailPath);
  }

  function updatePerson(id: string, patch: Partial<Person>) {
    setPeople((current) =>
      current.map((person) =>
        person.id === id ? { ...person, ...patch } : person,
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
        rows.forEach((person) => next.delete(person.id));
      } else {
        rows.forEach((person) => next.add(person.id));
      }

      return next;
    });
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(650, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function toggleStrengthFilter(strength: BuyerFit) {
    setStrengthFilters((current) =>
      current.includes(strength)
        ? current.filter((item) => item !== strength)
        : [...current, strength],
    );
  }

  function createPerson() {
    const name = newRedditUsername.trim();

    if (!name) return;

    const person: Person = {
      id: `person-${Date.now()}`,
      redditUsername: name,
      connectionStrength: "Possible fit",
      lastContacted: "Role not set",
      lastReply: "Added manually — qualification not available yet",
      email: newEmail.trim(),
      company: newCompany.trim(),
      linkedin: "",
    };

    setPeople((current) => [person, ...current]);
    setNewRedditUsername("");
    setNewEmail("");
    setNewCompany("");
    setShowNewPersonModal(false);
  }

  function renderEditableText(
    person: Person,
    field: EditableField,
    value: string,
    options?: { muted?: boolean; type?: "text" | "email" },
  ) {
    const editing =
      editingCell?.id === person.id && editingCell.field === field;

    if (editing) {
      return (
        <TextEditor
          value={value}
          type={options?.type}
          onSave={(nextValue) => {
            updatePerson(person.id, { [field]: nextValue });
            setEditingCell(null);
          }}
        />
      );
    }

    return (
      <button
        type="button"
        onDoubleClick={() => setEditingCell({ id: person.id, field })}
        className={[
          "w-full truncate text-left text-[13px]",
          options?.muted ? "text-[#929498]" : "text-[#303236]",
        ].join(" ")}
        title={
          field === "redditUsername"
            ? undefined
            : `${value || "Empty"} — double-click to edit`
        }
      >
        {value || (field === "email" ? "Not captured" : "—")}
      </button>
    );
  }

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-white text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => setOpenMenu(null)}
    >
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[12px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <span
            className="flex h-[20px] w-[20px] items-center justify-center bg-[#e5eeff] text-[#266df0]"
            style={{ borderRadius: 6 }}
          >
            <UsersRound className="h-[13px] w-[13px]" strokeWidth={2} />
          </span>
          <h1 className="truncate text-[13px] font-[550] text-[#26272a]">
            People
          </h1>
        </div>

        <div className="flex shrink-0 items-center gap-[5px]">
          <span
            className="mr-[3px] flex h-[20px] w-[20px] items-center justify-center bg-[#9b69ff] text-[11px] font-[600] text-white"
            style={{ borderRadius: "50%" }}
          >
            E
          </span>
          <button
            type="button"
            className="h-[28px] px-[8px] text-[13px] font-[500] text-[#4d4f53] hover:bg-black/[0.04]"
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
            className="ml-[3px] inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[13px] font-[550] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.04)] hover:bg-[#f8f8f8]"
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
              className="flex h-[15px] w-[15px] items-center justify-center bg-[#00d17e] text-white"
              style={{ borderRadius: 4 }}
            >
              <UsersRound className="h-[10px] w-[10px]" strokeWidth={2.2} />
            </span>
            All People
            <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
          </ToolbarButton>

          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton
              active={openMenu === "view"}
              onClick={() =>
                setOpenMenu((current) => (current === "view" ? null : "view"))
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
                <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                  Table settings
                </div>
                <button
                  type="button"
                  onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                  className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-white"
                  style={{ borderRadius: 7 }}
                >
                  Reset column widths
                </button>
                <button
                  type="button"
                  onClick={() => setPeople(INITIAL_PEOPLE)}
                  className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-white"
                  style={{ borderRadius: 7 }}
                >
                  Reset target people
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
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                {["Import CSV", "Export current view", "Download template"].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-white"
                      style={{ borderRadius: 7 }}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setShowNewPersonModal(true)}
            className="inline-flex h-[30px] items-center gap-[6px] bg-[#8677ff] px-[10px] text-[13px] font-[550] text-white shadow-[0_1px_2px_rgba(33,91,196,0.28)] hover:bg-[#7969f2]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={2} />
            New Person
          </button>
        </div>
      </div>

      <div className="relative flex h-[44px] shrink-0 items-center gap-[7px] border-b border-[#ececef] bg-white px-[10px]">
        <button
          type="button"
          onClick={() => setSortDescending((current) => !current)}
          className="inline-flex h-[28px] items-center gap-[5px] border border-[#e2e3e6] bg-white px-[8px] text-[13px] text-[#4e5054] shadow-[0_1px_2px_rgba(16,17,18,0.02)] hover:bg-[#f8f8f8]"
          style={{ borderRadius: 7 }}
        >
          <ArrowDownUp className="h-[13px] w-[13px] text-[#8a8c90]" />
          <span className="text-[#74767a]">Sorted by</span>
          <span className="font-[500] text-[#303236]">Buyer fit</span>
          <span className="text-[11px] text-[#8a8c90]">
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
              "inline-flex h-[28px] items-center gap-[5px] border px-[8px] text-[13px] shadow-[0_1px_2px_rgba(16,17,18,0.02)]",
              strengthFilters.length > 0 || openMenu === "filter"
                ? "border-[#b9cdf8] bg-[#f5f8ff] text-[#215bc4]"
                : "border-[#e2e3e6] bg-white text-[#77797d] hover:bg-[#f8f8f8]",
            ].join(" ")}
            style={{ borderRadius: 7 }}
          >
            <Filter className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Filter
            {strengthFilters.length > 0 ? (
              <span
                className="flex h-[17px] min-w-[17px] items-center justify-center bg-[#8677ff] px-[4px] text-[10px] font-[600] text-white"
                style={{ borderRadius: 5 }}
              >
                {strengthFilters.length}
              </span>
            ) : null}
          </button>

          {openMenu === "filter" ? (
            <div
              className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="flex items-center justify-between px-[7px] py-[5px]">
                <span className="text-[12px] font-[550] text-[#8a8c90]">
                  Buyer fit
                </span>
                {strengthFilters.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setStrengthFilters([])}
                    className="text-[12px] font-[500] text-[#266df0]"
                  >
                    Clear
                  </button>
                ) : null}
              </div>

              {CONNECTION_STRENGTHS.map((strength) => (
                <button
                  key={strength}
                  type="button"
                  onClick={() => toggleStrengthFilter(strength)}
                  className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-white"
                  style={{ borderRadius: 7 }}
                >
                  <span
                    className={[
                      "flex h-[16px] w-[16px] items-center justify-center border",
                      strengthFilters.includes(strength)
                        ? "border-[#8677ff] bg-[#8677ff] text-white"
                        : "border-[#d9dade] bg-white text-transparent",
                    ].join(" ")}
                    style={{ borderRadius: 5 }}
                  >
                    <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                  </span>
                  
                  {strength}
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
          className="table-fixed border-separate border-spacing-0 text-[13px]"
          style={{ width: totalTableWidth, minWidth: "100%" }}
        >
          <colgroup>
            <col style={{ width: columnWidths.person }} />
            <col style={{ width: columnWidths.connectionStrength }} />
            <col style={{ width: columnWidths.lastContacted }} />
            <col style={{ width: columnWidths.lastReply }} />
            <col style={{ width: columnWidths.email }} />
            <col style={{ width: columnWidths.company }} />
            <col style={{ width: columnWidths.linkedin }} />
            <col style={{ width: 340 }} />
          </colgroup>

          <thead className="sticky top-0 z-40 bg-white">
            <tr>
              <th className="sticky left-0 z-50 h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[13px] font-[450] text-[#77797d] shadow-[1px_0_0_#ececef]">
                <div className="flex items-center gap-[9px]">
                  <Checkbox
                    checked={allVisibleSelected}
                    indeterminate={someVisibleSelected}
                    label="Select all people"
                    onChange={toggleAllVisible}
                  />
                  <span className="truncate">Person</span>
                  <button
                    type="button"
                    aria-label="New person"
                    onClick={() => setShowNewPersonModal(true)}
                    className="ml-auto flex h-[22px] w-[22px] items-center justify-center text-[#8b8d91] hover:bg-black/[0.04]"
                    style={{ borderRadius: 6 }}
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                </div>
                <ResizeHandle
                  column="person"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
              </th>

              <HeaderCell
                column="connectionStrength"
                icon={<Zap className="h-[14px] w-[14px]" />}
                label="Buyer fit"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="lastContacted"
                icon={<Clock3 className="h-[14px] w-[14px]" />}
                label="Role"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="lastReply"
                icon={<MessageCircle className="h-[14px] w-[14px]" />}
                label="Why Bantico selected them"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="email"
                icon={<Mail className="h-[14px] w-[14px]" />}
                label="Email"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="company"
                icon={<Building2 className="h-[14px] w-[14px]" />}
                label="Company"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="linkedin"
                icon={<Linkedin className="h-[14px] w-[14px]" />}
                label="LinkedIn"
                onResize={resizeColumn}
                onReset={resetColumn}
              />

              <th className="h-[40px] border-b border-[#ececef] bg-white px-[12px] text-left font-[450] text-[#77797d]">
                <button
                  type="button"
                  className="inline-flex items-center gap-[7px] text-[13px] hover:text-[#303236]"
                >
                  <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Add column
                </button>
              </th>
            </tr>
          </thead>

          <tbody>
            {rows.map((person) => {
              const selected = selectedIds.has(person.id);
              const rowBackground = selected ? "bg-[#f3f1ff]" : "bg-white";


              return (
                <tr
                  key={person.id}
                  className={[
                    "group",
                    selected ? "bg-[#f3f1ff]" : "hover:bg-[#fafafa]",
                  ].join(" ")}
                >
                  <td
                    className={[
                      "sticky left-0 z-20 h-[36px] border-b border-r border-[#ececef] px-[10px] shadow-[1px_0_0_#ececef]",
                      selected
                        ? "bg-[#f3f1ff]"
                        : "bg-white group-hover:bg-[#fafafa]",
                    ].join(" ")}
                  >
                    <div className="flex min-w-0 items-center gap-[9px]">
                      <Checkbox
                        checked={selected}
                        label={`Select ${person.redditUsername}`}
                        onChange={() => toggleRow(person.id)}
                      />
                      <button
                        type="button"
                        onClick={() => openPersonDetails(person)}
                        className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
                        onMouseEnter={(event) =>
                          schedulePersonHoverCard(
                            person,
                            event.currentTarget,
                          )
                        }
                        onMouseLeave={scheduleHoverClose}
                      >
                        <NeutralPersonAvatar />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                          {person.redditUsername}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Open comments for ${person.redditUsername}`}
                        title="Open comments"
                        onClick={() => openPersonDetails(person, "comments")}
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
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {editingCell?.id === person.id &&
                    editingCell.field === "connectionStrength" ? (
                      <select
                        autoFocus
                        value={person.connectionStrength}
                        onChange={(event) => {
                          updatePerson(person.id, {
                            connectionStrength: event.target
                              .value as BuyerFit,
                          });
                          setEditingCell(null);
                        }}
                        onBlur={() => setEditingCell(null)}
                        className="h-[28px] w-full border border-[#80acff] bg-white px-[6px] text-[13px] outline-none ring-2 ring-[#266df01a]"
                        style={{ borderRadius: 6 }}
                      >
                        {CONNECTION_STRENGTHS.map((strength) => (
                          <option key={strength} value={strength}>
                            {strength}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() =>
                          setEditingCell({
                            id: person.id,
                            field: "connectionStrength",
                          })
                        }
                        className="flex w-full items-center truncate border-0 bg-transparent p-0 text-left shadow-none ring-0 outline-none"
                        title="Double-click to edit"
                      >
                        <span
                          className={`inline-flex h-[24px] max-w-full items-center truncate px-[8px] text-[12px] font-[500] leading-none ${BUYER_FIT_PILL_STYLES[person.connectionStrength]}`}
                          style={{ borderRadius: 6 }}
                        >
                          {person.connectionStrength}
                        </span>
                      </button>
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(
                      person,
                      "lastContacted",
                      person.lastContacted,
                      { muted: person.lastContacted === "Role not set" },
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(person, "lastReply", person.lastReply, {
                      muted: person.lastReply === "No reply",
                    })}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(person, "email", person.email, {
                      type: "email",
                      muted: !person.email,
                    })}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(person, "company", person.company, {
                      muted: !person.company,
                    })}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {person.linkedin ? (
                      <a
                        href={
                          person.linkedin.startsWith("http")
                            ? person.linkedin
                            : `https://www.linkedin.com/in/${person.linkedin}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="block w-full truncate text-[13px] text-[#303236] underline decoration-[#b8b9bc] underline-offset-[3px]"
                      >
                        {person.linkedin.replace(
                          /^https?:\/\/(?:www\.)?linkedin\.com\/in\//i,
                          "",
                        )}
                      </a>
                    ) : (
                      <span className="text-[13px] text-[#a1a3a7]">
                        Not captured
                      </span>
                    )}
                  </td>

                  <td
                    className={[
                      "h-[36px] border-b border-[#ececef]",
                      selected ? "bg-[#f3f1ff]" : "bg-white",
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
              gridTemplateColumns: `${columnWidths.person}px ${columnWidths.connectionStrength}px ${columnWidths.lastContacted}px ${columnWidths.lastReply}px ${columnWidths.email}px ${columnWidths.company}px 340px`,
            }}
          >
            <div className="h-[36px] border-r border-[#ececef] bg-white" />

            {[
              "connectionStrength",
              "lastContacted",
              "lastReply",
              "email",
              "company",
            ].map((field) => (
              <div
                key={field}
                className="flex h-[36px] items-center justify-center border-r border-[#ececef] bg-white px-[10px] text-center text-[13px] text-[#8a8c90]"
              >
                + Add calculation
              </div>
            ))}

            <div className="h-[36px] bg-white" />
          </div>

          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-white px-[10px] text-right text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.person }}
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
            className="flex h-[30px] items-center gap-[6px] px-[7px] text-[13px] text-[#55575b] hover:bg-white"
            style={{ borderRadius: 7 }}
          >
            <span
              className="bg-[#8677ff] px-[5px] py-[1px] text-[12px] font-[600] text-white"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />
          {["Add to list", "Prepare outreach", "Run workflow"].map((label) => (
            <button
              key={label}
              type="button"
              className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-white"
              style={{ borderRadius: 7 }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="flex h-[30px] items-center gap-[5px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-white"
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
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenDetails={openPersonDetails}
            />,
            document.body,
          )
        : null}

      {showNewPersonModal ? (
        <div
          role="presentation"
          onMouseDown={() => setShowNewPersonModal(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/[0.20] p-[20px] backdrop-blur-[1px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-person-title"
            onMouseDown={(event) => event.stopPropagation()}
            className="w-full max-w-[480px] overflow-hidden border border-black/[0.08] bg-white shadow-[0_18px_80px_rgba(28,40,64,0.24)]"
            style={{ borderRadius: 12 }}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px]">
                <span
                  className="flex h-[22px] w-[22px] items-center justify-center bg-[#f0f1f2] text-[#77797d]"
                  style={{ borderRadius: 6 }}
                >
                  <UserRound className="h-[14px] w-[14px]" strokeWidth={2} />
                </span>
                <h2
                  id="new-person-title"
                  className="text-[14px] font-[600] text-[#26272a]"
                >
                  New person
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewPersonModal(false)}
                className="flex h-[26px] w-[26px] items-center justify-center text-[#6f7175] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="space-y-[13px] p-[14px]">
              <label className="block">
                <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                  Full name
                </span>
                <input
                  autoFocus
                  value={newRedditUsername}
                  onChange={(event) => setNewRedditUsername(event.target.value)}
                  placeholder="Maya Chen"
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>

              <div className="grid grid-cols-2 gap-[10px]">
                <label className="block">
                  <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                    Work email
                  </span>
                  <input
                    value={newEmail}
                    onChange={(event) => setNewEmail(event.target.value)}
                    placeholder="Optional"
                    className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                    style={{ borderRadius: 7 }}
                  />
                </label>

                <label className="block">
                  <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                    Company
                  </span>
                  <input
                    value={newCompany}
                    onChange={(event) => setNewCompany(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") createPerson();
                    }}
                    placeholder="Optional"
                    className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                    style={{ borderRadius: 7 }}
                  />
                </label>
              </div>
            </div>

            <div className="flex items-center justify-end gap-[7px] border-t border-[#ececef] px-[14px] py-[11px]">
              <button
                type="button"
                onClick={() => setShowNewPersonModal(false)}
                className="h-[30px] border border-[#dfe0e3] bg-white px-[10px] text-[13px] font-[500] text-[#3f4145] hover:bg-[#f8f8f8]"
                style={{ borderRadius: 7 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createPerson}
                disabled={!newRedditUsername.trim()}
                className="h-[30px] bg-[#8677ff] px-[11px] text-[13px] font-[550] text-white hover:bg-[#7969f2] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderRadius: 7 }}
              >
                Create person
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}