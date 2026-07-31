"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  CheckSquare,
  ChevronDown,
  CircleDollarSign,
  CircleHelp,
  Clock3,
  FileText,
  Folder,
  Gauge,
  Globe2,
  Inbox,
  Link2,
  ListPlus,
  Mail,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  Reply,
  Send,
  Sparkles,
  Star,
  StickyNote,
  Target,
  Tag,
  UserRound,
  Users,
  Workflow,
  X,
} from "lucide-react";

type Stage =
  | "Discovered"
  | "Approved"
  | "Contacted"
  | "Replied"
  | "Qualified"
  | "Won"
  | "Lost";

type Source = "Reddit";

type Opportunity = {
  id: string;
  title: string;
  company: string;
  domain: string;
  contact: string;
  contactRole: string;
  stage: Stage | "";
  signal: string;
  source: Source | "";
  value: number;
  score: number;
  lastActivity: string;
  owner: string;
  ownerInitials: string;
  created: string;
};

type EditableField =
  | "title"
  | "company"
  | "contact"
  | "contactRole"
  | "stage"
  | "signal"
  | "source"
  | "value"
  | "score"
  | "lastActivity"
  | "owner"
  | "created";

type TabKey =
  | "overview"
  | "activity"
  | "emails"
  | "calls"
  | "team"
  | "notes"
  | "tasks"
  | "files";

const OPPORTUNITIES_STORAGE_KEY = "bantico:fake-opportunities:v1";
const DETAIL_PANEL_WIDTH_STORAGE_KEY = "bantico:opportunity-detail-panel-width:v1";
const DEFAULT_DETAIL_PANEL_WIDTH = 392;
const MIN_DETAIL_PANEL_WIDTH = 320;
const MAX_DETAIL_PANEL_WIDTH = 640;

const STAGE_OPTIONS: Stage[] = [
  "Discovered",
  "Approved",
  "Contacted",
  "Replied",
  "Qualified",
  "Won",
  "Lost",
];

const SOURCE_OPTIONS: Source[] = ["Reddit"];

const STAGE_STYLES: Record<Stage, string> = {
  Discovered: "bg-[#f1f2f3] text-[#505155]",
  Approved: "bg-[#e5eeff] text-[#215bc4]",
  Contacted: "bg-[#f5f0ff] text-[#6238b5]",
  Replied: "bg-[#ddf7ff] text-[#056c87]",
  Qualified: "bg-[#e0fced] text-[#007d53]",
  Won: "bg-[#cbf7e1] text-[#007d53]",
  Lost: "bg-[#ffebeb] text-[#ba2525]",
};

const SOURCE_STYLES: Record<Source, string> = {
  Reddit: "bg-[#feeee1] text-[#9e3f00]",
};

function brandLogoUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${encodeURIComponent(
    domain,
  )}/w/128/h/128?c=1idHhyM4UatCQKFblcg`;
}

function formatMoney(value: number) {
  return `$${Math.max(0, value || 0).toLocaleString("en-US")}`;
}

function getInitials(value: string) {
  const parts = value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);

  return parts.map((part) => part.charAt(0).toUpperCase()).join("") || "?";
}

function normalizeOpportunitySource(item: Opportunity): Opportunity {
  return { ...item, source: "Reddit" };
}

function SmallIconButton({
  label,
  children,
  onClick,
  disabled = false,
}: {
  label: string;
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      data-attio-radius="button"
      className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] text-[#66686c] transition-colors hover:bg-black/[0.045] disabled:cursor-not-allowed disabled:opacity-30"
    >
      {children}
    </button>
  );
}

function AttioButton({
  children,
  onClick,
  className = "",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      data-attio-radius="button"
      className={`inline-flex h-[28px] min-w-0 items-center justify-center gap-[6px] rounded-[7px] border border-[#dedfe2] bg-white px-[9px] text-[13px] font-[500] text-[#333438] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors hover:bg-[#f8f8f8] ${className}`}
    >
      {children}
    </button>
  );
}

function InlineEditor({
  value,
  type = "text",
  multiline = false,
  options,
  onCommit,
  onCancel,
}: {
  value: string | number;
  type?: "text" | "number";
  multiline?: boolean;
  options?: readonly string[];
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState(String(value ?? ""));
  const finished = useRef(false);

  function commit() {
    if (finished.current) return;
    finished.current = true;
    onCommit(draft);
  }

  function cancel() {
    if (finished.current) return;
    finished.current = true;
    onCancel();
  }

  if (options) {
    return (
      <select
        autoFocus
        value={draft}
        onChange={(event) => {
          finished.current = true;
          onCommit(event.target.value);
        }}
        onBlur={() => {
          if (!finished.current) onCancel();
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
        }}
        data-attio-radius="control"
        className="h-[28px] w-full rounded-[6px] border border-[#80acff] bg-white px-[7px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      >
        <option value="">No value</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    );
  }

  if (multiline) {
    return (
      <textarea
        autoFocus
        value={draft}
        rows={4}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          }
          if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
        data-attio-radius="control"
        className="min-h-[82px] w-full resize-y rounded-[6px] border border-[#80acff] bg-white px-[7px] py-[6px] text-[13px] leading-[18px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      />
    );
  }

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commit();
        }
        if (event.key === "Escape") {
          event.preventDefault();
          cancel();
        }
      }}
      data-attio-radius="control"
      className="h-[28px] w-full rounded-[6px] border border-[#80acff] bg-white px-[7px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
    />
  );
}

function DetailValue({
  editing,
  value,
  children,
  type,
  multiline,
  options,
  onStart,
  onCommit,
  onCancel,
}: {
  editing: boolean;
  value: string | number;
  children: React.ReactNode;
  type?: "text" | "number";
  multiline?: boolean;
  options?: readonly string[];
  onStart: () => void;
  onCommit: (value: string) => void;
  onCancel: () => void;
}) {
  if (editing) {
    return (
      <InlineEditor
        value={value}
        type={type}
        multiline={multiline}
        options={options}
        onCommit={onCommit}
        onCancel={onCancel}
      />
    );
  }

  return (
    <button
      type="button"
      onClick={onStart}
      data-attio-radius="control"
      className="group/value flex min-h-[28px] w-full min-w-0 items-center rounded-[6px] px-[6px] text-left text-[13px] text-[#2f3033] hover:bg-black/[0.035]"
    >
      <span className="min-w-0 flex-1 truncate">{children}</span>
      <Pencil className="ml-[6px] h-[11px] w-[11px] shrink-0 text-[#9a9ca0] opacity-0 group-hover/value:opacity-100" />
    </button>
  );
}

function DetailRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[31px] grid-cols-[116px_minmax(0,1fr)] items-start gap-[8px] px-[12px] py-[1px]">
      <div className="flex h-[29px] min-w-0 items-center gap-[7px] text-[13px] text-[#686a6e]">
        <span className="flex h-[16px] w-[16px] shrink-0 items-center justify-center text-[#85878b]">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function HighlightCard({
  title,
  icon,
  children,
}: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div data-attio-radius="highlight-card" className="min-h-[76px] rounded-[11px] border border-[#e6e7ea] bg-white px-[10px] py-[8px] shadow-[0_1px_2px_rgba(16,17,18,0.015)]">
      <div className="flex items-center justify-between gap-[8px] text-[12px] text-[#686a6e]">
        <span className="truncate">{title}</span>
        <span className="shrink-0 text-[#8d8f93]">{icon}</span>
      </div>
      <div className="mt-[10px] min-w-0 text-[13px] text-[#242529]">{children}</div>
    </div>
  );
}

function SectionHeading({
  title,
  count,
  action,
}: {
  title: string;
  count?: number;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-[7px] flex items-center justify-between px-[8px]">
      <div className="flex items-center gap-[5px] text-[13px] font-[500] text-[#5b5d61]">
        <span>{title}</span>
        {typeof count === "number" ? (
          <span data-attio-radius="pill" className="rounded-[5px] bg-[#f1f2f3] px-[4px] py-[1px] text-[11px] font-[500] text-[#77797d]">
            {count}
          </span>
        ) : null}
      </div>
      {action}
    </div>
  );
}

function TimelineRow({
  icon,
  children,
  time,
}: {
  icon: React.ReactNode;
  children: React.ReactNode;
  time: string;
}) {
  return (
    <div className="flex min-h-[28px] items-center gap-[7px] px-[9px] text-[13px] text-[#4b4d51]">
      <span data-attio-radius="icon" className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-[5px] border border-[#e5e6e8] bg-white text-[#77797d]">
        {icon}
      </span>
      <div className="min-w-0 flex-1 truncate">{children}</div>
      <span className="shrink-0 text-[12px] text-[#85878b]">{time}</span>
    </div>
  );
}

function EmailRow({
  subject,
  preview,
  label,
  time,
  onClick,
}: {
  subject: string;
  preview: string;
  label: string;
  time: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-h-[32px] w-full min-w-0 items-center gap-[7px] border-b border-[#ececef] px-[9px] text-left text-[13px] last:border-b-0 hover:bg-[#fafafa] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#80acff]"
      style={{ borderRadius: 0 }}
    >
      <span
        data-attio-radius="circle"
        className="flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full border border-[#e3e4e7] bg-[#eeeff1] text-[#77797d]"
      >
        <UserRound className="h-[10px] w-[10px]" strokeWidth={1.8} />
      </span>

      <span className="max-w-[38%] shrink truncate font-[550] text-[#303236]">
        {subject}
      </span>

      <Reply
        className="h-[11px] w-[11px] shrink-0 text-[#9a9ca0]"
        strokeWidth={1.8}
      />

      <span className="min-w-0 flex-1 truncate text-[#686a6e]">
        {preview}
      </span>

      <span
        data-attio-radius="pill"
        className="shrink-0 rounded-[5px] border border-[#b2e7cd] bg-[#e0fced] px-[5px] py-[1px] text-[11px] leading-[16px] text-[#007d53]"
      >
        {label}
      </span>

      <span className="w-[74px] shrink-0 text-right text-[12px] text-[#85878b]">
        {time}
      </span>
    </button>
  );
}

export default function OpportunityDetailPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const opportunityId = decodeURIComponent(String(params.id ?? ""));

  const [opportunity, setOpportunity] = useState<Opportunity | null>(null);
  const [allOpportunities, setAllOpportunities] = useState<Opportunity[]>([]);
  const [editingField, setEditingField] = useState<EditableField | null>(null);
  const [favorite, setFavorite] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>("overview");
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [leftPanelWidth, setLeftPanelWidth] = useState(DEFAULT_DETAIL_PANEL_WIDTH);
  const [isResizingLeftPanel, setIsResizingLeftPanel] = useState(false);
  const leftPanelResizeCleanupRef = useRef<(() => void) | null>(null);

  const query = searchParams.toString();
  const listHref = `/records/opportunities${query ? `?${query}` : ""}`;

  useEffect(() => {
    let selected: Opportunity | null = null;
    let storedRows: Opportunity[] = [];

    try {
      const stored = window.localStorage.getItem(OPPORTUNITIES_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as Opportunity[];
        if (Array.isArray(parsed)) {
          storedRows = parsed.map(normalizeOpportunitySource);
          selected = storedRows.find((item) => item.id === opportunityId) ?? null;
        }
      }
    } catch (error) {
      console.error("Failed to load opportunities:", error);
    }

    if (!selected) {
      try {
        const cached = window.sessionStorage.getItem(
          `bantico:selected-opportunity:${opportunityId}`,
        );
        if (cached) {
          selected = normalizeOpportunitySource(JSON.parse(cached) as Opportunity);
        }
      } catch (error) {
        console.error("Failed to load selected opportunity:", error);
      }
    }

    if (selected) {
      setOpportunity(selected);
      setAllOpportunities(storedRows.length > 0 ? storedRows : [selected]);
    }

    setLoading(false);
  }, [opportunityId]);

  useEffect(() => {
    try {
      const storedValue = window.localStorage.getItem(
        DETAIL_PANEL_WIDTH_STORAGE_KEY,
      );
      const storedWidth = storedValue === null ? Number.NaN : Number(storedValue);

      if (Number.isFinite(storedWidth)) {
        setLeftPanelWidth(
          Math.min(
            MAX_DETAIL_PANEL_WIDTH,
            Math.max(MIN_DETAIL_PANEL_WIDTH, storedWidth),
          ),
        );
      }
    } catch (error) {
      console.error("Failed to load detail panel width:", error);
    }

    return () => {
      leftPanelResizeCleanupRef.current?.();
    };
  }, []);

  const currentIndex = useMemo(
    () => allOpportunities.findIndex((item) => item.id === opportunity?.id),
    [allOpportunities, opportunity?.id],
  );

  const previousOpportunity =
    currentIndex > 0 ? allOpportunities[currentIndex - 1] : null;
  const nextOpportunity =
    currentIndex >= 0 && currentIndex < allOpportunities.length - 1
      ? allOpportunities[currentIndex + 1]
      : null;

  function navigateTo(item: Opportunity | null) {
    if (!item) return;

    try {
      window.sessionStorage.setItem(
        `bantico:selected-opportunity:${item.id}`,
        JSON.stringify(item),
      );
    } catch (error) {
      console.error("Failed to cache selected opportunity:", error);
    }

    router.replace(
      `/records/opportunities/${encodeURIComponent(item.id)}${
        query ? `?${query}` : ""
      }`,
    );
  }

  function persistOpportunity(nextOpportunity: Opportunity) {
    setOpportunity(nextOpportunity);
    setAllOpportunities((current) =>
      current.map((item) =>
        item.id === nextOpportunity.id ? nextOpportunity : item,
      ),
    );

    try {
      const stored = window.localStorage.getItem(OPPORTUNITIES_STORAGE_KEY);
      const parsed = stored ? (JSON.parse(stored) as Opportunity[]) : [];
      const rows = Array.isArray(parsed) ? parsed : [];
      const exists = rows.some((item) => item.id === nextOpportunity.id);
      const nextRows = exists
        ? rows.map((item) =>
            item.id === nextOpportunity.id ? nextOpportunity : item,
          )
        : [nextOpportunity, ...rows];

      window.localStorage.setItem(
        OPPORTUNITIES_STORAGE_KEY,
        JSON.stringify(nextRows),
      );
      window.sessionStorage.setItem(
        `bantico:selected-opportunity:${nextOpportunity.id}`,
        JSON.stringify(nextOpportunity),
      );
    } catch (error) {
      console.error("Failed to save opportunity:", error);
    }
  }

  function updateField(field: EditableField, rawValue: string) {
    if (!opportunity) return;

    let next: Opportunity = { ...opportunity };

    if (field === "value") {
      const parsed = Number(rawValue.replace(/[^0-9.-]/g, ""));
      next.value = Number.isFinite(parsed) ? parsed : 0;
    } else if (field === "score") {
      const parsed = Number(rawValue.replace(/[^0-9.-]/g, ""));
      next.score = Number.isFinite(parsed)
        ? Math.min(100, Math.max(0, parsed))
        : 0;
    } else if (field === "stage") {
      next.stage = STAGE_OPTIONS.includes(rawValue as Stage)
        ? (rawValue as Stage)
        : "";
    } else if (field === "source") {
      next.source = "Reddit";
    } else if (field === "owner") {
      next.owner = rawValue;
      next.ownerInitials = getInitials(rawValue);
    } else if (field === "company") {
      next.company = rawValue;
      if (rawValue.trim() !== opportunity.company.trim()) next.domain = "";
    } else {
      next = { ...next, [field]: rawValue };
    }

    persistOpportunity(next);
    setEditingField(null);
  }

  function resetLeftPanelWidth() {
    setLeftPanelWidth(DEFAULT_DETAIL_PANEL_WIDTH);

    try {
      window.localStorage.setItem(
        DETAIL_PANEL_WIDTH_STORAGE_KEY,
        String(DEFAULT_DETAIL_PANEL_WIDTH),
      );
    } catch (error) {
      console.error("Failed to reset detail panel width:", error);
    }
  }

  function startLeftPanelResize(event: React.PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    leftPanelResizeCleanupRef.current?.();

    const startX = event.clientX;
    const startWidth = leftPanelWidth;
    const previousUserSelect = document.body.style.userSelect;
    const previousCursor = document.body.style.cursor;

    setIsResizingLeftPanel(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const viewportMaximum = Math.max(
        MIN_DETAIL_PANEL_WIDTH,
        Math.min(MAX_DETAIL_PANEL_WIDTH, window.innerWidth - 480),
      );
      const nextWidth = Math.min(
        viewportMaximum,
        Math.max(
          MIN_DETAIL_PANEL_WIDTH,
          startWidth + moveEvent.clientX - startX,
        ),
      );

      setLeftPanelWidth(nextWidth);
    };

    const handlePointerUp = () => {
      cleanup();
    };

    const cleanup = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
      document.body.style.userSelect = previousUserSelect;
      document.body.style.cursor = previousCursor;
      setIsResizingLeftPanel(false);
      leftPanelResizeCleanupRef.current = null;

      setLeftPanelWidth((currentWidth) => {
        try {
          window.localStorage.setItem(
            DETAIL_PANEL_WIDTH_STORAGE_KEY,
            String(currentWidth),
          );
        } catch (error) {
          console.error("Failed to save detail panel width:", error);
        }

        return currentWidth;
      });
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    leftPanelResizeCleanupRef.current = cleanup;
  }

  if (loading) {
    return (
      <main className="flex h-[100dvh] items-center justify-center bg-white text-[13px] text-[#77797d]">
        Loading opportunity…
      </main>
    );
  }

  if (!opportunity) {
    return (
      <main className="flex h-[100dvh] flex-col items-center justify-center gap-[10px] bg-white">
        <Target className="h-[24px] w-[24px] text-[#7357e8]" />
        <div className="text-[15px] font-[600] text-[#303236]">
          Opportunity not found
        </div>
        <AttioButton onClick={() => router.push(listHref)}>
          Back to opportunities
        </AttioButton>
      </main>
    );
  }

  const recordPosition = currentIndex >= 0 ? currentIndex + 1 : 1;
  const recordCount = Math.max(allOpportunities.length, 1);

  const tabs: Array<{
    key: TabKey;
    label: string;
    icon: React.ReactNode;
    count?: number;
  }> = [
    { key: "overview", label: "Overview", icon: <BriefcaseBusiness className="h-[13px] w-[13px]" /> },
    { key: "activity", label: "Activity", icon: <Activity className="h-[13px] w-[13px]" /> },
    { key: "emails", label: "Emails", icon: <Mail className="h-[13px] w-[13px]" />, count: 3 },
    { key: "calls", label: "Calls", icon: <Phone className="h-[13px] w-[13px]" />, count: 0 },
    { key: "team", label: "Team", icon: <Users className="h-[13px] w-[13px]" />, count: opportunity.contact ? 1 : 0 },
    { key: "notes", label: "Notes", icon: <StickyNote className="h-[13px] w-[13px]" />, count: 0 },
    { key: "tasks", label: "Tasks", icon: <CheckSquare className="h-[13px] w-[13px]" />, count: 0 },
    { key: "files", label: "Files", icon: <Folder className="h-[13px] w-[13px]" /> },
  ];

  const overview = (
    <div className="px-[18px] py-[18px]">
      <SectionHeading title="Highlights" />

      <div className="grid grid-cols-3 gap-[8px]">
        <HighlightCard
          title="Connection strength"
          icon={<Link2 className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          <div className="flex items-center gap-[6px] font-[500]">
            <span data-attio-radius="dot" className="h-[7px] w-[7px] rounded-[2px] bg-[#00c875]" />
            Very strong
          </div>
          <div className="mt-[2px] truncate text-[12px] text-[#77797d]">
            {opportunity.owner || "No owner"}
          </div>
        </HighlightCard>

        <HighlightCard
          title="Next follow-up"
          icon={<CalendarDays className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          <div className="truncate font-[500]">
            {opportunity.lastActivity || "No interaction"}
          </div>
        </HighlightCard>

        <HighlightCard
          title="Contact"
          icon={<Users className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          <div className="flex min-w-0 items-center gap-[7px]">
            <span data-attio-radius="circle" className="flex h-[17px] w-[17px] shrink-0 items-center justify-center rounded-full bg-[#f1edff] text-[9px] font-[650] text-[#7357e8]">
              {getInitials(opportunity.contact)}
            </span>
            <span className="truncate font-[500]">
              {opportunity.contact || "No contact"}
            </span>
          </div>
        </HighlightCard>

        <HighlightCard
          title="Pipeline value"
          icon={<CircleDollarSign className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          <div className="font-[550] tabular-nums">
            {formatMoney(opportunity.value)}
          </div>
        </HighlightCard>

        <HighlightCard
          title="Opportunity score"
          icon={<Gauge className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          <div className="flex items-center gap-[8px]">
            <div data-attio-radius="bar" className="h-[5px] min-w-0 flex-1 overflow-hidden rounded-full bg-[#eceef1]">
              <div
                data-attio-radius="bar"
                className="h-full rounded-full bg-[#864aff]"
                style={{ width: `${opportunity.score}%` }}
              />
            </div>
            <span className="font-[550] tabular-nums">{opportunity.score}</span>
          </div>
        </HighlightCard>

        <HighlightCard
          title="Stage"
          icon={<Target className="h-[13px] w-[13px]" strokeWidth={1.7} />}
        >
          {opportunity.stage ? (
            <span
              data-attio-radius="pill"
              className={`inline-flex rounded-[5px] px-[6px] py-[2px] text-[12px] font-[550] ${STAGE_STYLES[opportunity.stage]}`}
            >
              {opportunity.stage}
            </span>
          ) : (
            <span className="text-[#85878b]">No stage</span>
          )}
        </HighlightCard>
      </div>

      <div className="mt-[30px]">
        <SectionHeading
          title="Activity"
          action={
            <button type="button" onClick={() => setActiveTab("activity")} className="text-[12px] text-[#686a6e] hover:text-[#303236]">
              View all
            </button>
          }
        />
        <div data-attio-radius="card" className="overflow-hidden rounded-[10px] border border-[#e5e6e8] bg-white py-[3px]">
          <TimelineRow
            icon={<Sparkles className="h-[10px] w-[10px]" strokeWidth={1.8} />}
            time={opportunity.lastActivity || "Recently"}
          >
            <span className="font-[500]">Bantico</span> discovered this opportunity from{" "}
            <span className="text-[#266df0]">{opportunity.source || "a public signal"}</span>
          </TimelineRow>
          <TimelineRow
            icon={<Target className="h-[10px] w-[10px]" strokeWidth={1.8} />}
            time={opportunity.created || "Recently"}
          >
            Stage changed to{" "}
            <span className="font-[500]">{opportunity.stage || "No stage"}</span>
          </TimelineRow>
          <TimelineRow
            icon={<UserRound className="h-[10px] w-[10px]" strokeWidth={1.8} />}
            time={opportunity.created || "Recently"}
          >
            <span className="font-[500]">{opportunity.owner || "Bantico"}</span> assigned{" "}
            {opportunity.contact || "a contact"}
          </TimelineRow>
        </div>
      </div>

      <div className="mt-[28px]">
        <SectionHeading
          title="Emails"
          count={3}
          action={
            <div className="flex items-center gap-[8px]">
              <button type="button" onClick={() => setActiveTab("emails")} className="text-[12px] text-[#686a6e] hover:text-[#303236]">
                View all
              </button>
              <button type="button" onClick={() => setActiveTab("emails")} className="flex h-[22px] w-[22px] items-center justify-center rounded-[6px] text-[#686a6e] hover:bg-black/[0.04] hover:text-[#303236]">
                <Plus className="h-[13px] w-[13px]" />
              </button>
            </div>
          }
        />
        <div
          data-attio-radius="card"
          className="overflow-hidden rounded-[10px] border border-[#e5e6e8] bg-white shadow-[0_1px_2px_rgba(16,17,18,0.02)]"
        >
          <EmailRow
            subject={`Follow-up: ${opportunity.company || "Opportunity"}`}
            preview={`Checking in about ${opportunity.title.toLowerCase()} and the next steps.`}
            label="Follow-up"
            time="2 days ago"
            onClick={() => setActiveTab("emails")}
          />
          <EmailRow
            subject={`Re: ${opportunity.title}`}
            preview="Sharing the workflow and customer context we discussed."
            label="Opportunity"
            time="5 days ago"
            onClick={() => setActiveTab("emails")}
          />
          <EmailRow
            subject={`Intro to ${opportunity.company || "the team"}`}
            preview="A quick introduction and overview of the opportunity."
            label="Introduction"
            time="1 week ago"
            onClick={() => setActiveTab("emails")}
          />
        </div>
      </div>
    </div>
  );

  const simpleTabContent: Record<Exclude<TabKey, "overview">, React.ReactNode> = {
    activity: (
      <div className="p-[18px]">
        <SectionHeading title="Activity" />
        <div data-attio-radius="card" className="overflow-hidden rounded-[10px] border border-[#e5e6e8] py-[4px]">
          <TimelineRow icon={<Sparkles className="h-[10px] w-[10px]" />} time={opportunity.lastActivity || "Recently"}>Opportunity discovered from {opportunity.source || "a public signal"}</TimelineRow>
          <TimelineRow icon={<Target className="h-[10px] w-[10px]" />} time={opportunity.created || "Recently"}>Stage set to {opportunity.stage || "No stage"}</TimelineRow>
          <TimelineRow icon={<UserRound className="h-[10px] w-[10px]" />} time={opportunity.created || "Recently"}>{opportunity.owner || "Bantico"} became the owner</TimelineRow>
        </div>
      </div>
    ),
    emails: (
      <div className="p-[18px]">
        <SectionHeading title="Emails" count={3} />
        <div
          data-attio-radius="card"
          className="overflow-hidden rounded-[10px] border border-[#e5e6e8] bg-white shadow-[0_1px_2px_rgba(16,17,18,0.02)]"
        >
          <EmailRow
            subject={`Follow-up: ${opportunity.company || "Opportunity"}`}
            preview={`Checking in about ${opportunity.title.toLowerCase()}.`}
            label="Follow-up"
            time="2 days ago"
          />
          <EmailRow
            subject={`Re: ${opportunity.title}`}
            preview="Sharing the workflow and customer context we discussed."
            label="Opportunity"
            time="5 days ago"
          />
          <EmailRow
            subject={`Intro to ${opportunity.company || "the team"}`}
            preview="A quick introduction and overview."
            label="Introduction"
            time="1 week ago"
          />
        </div>
      </div>
    ),
    calls: <EmptyState icon={<Phone className="h-[18px] w-[18px]" />} title="No calls yet" description="Calls connected to this opportunity will appear here." />,
    team: <EmptyState icon={<Users className="h-[18px] w-[18px]" />} title={opportunity.contact || "No team members"} description={opportunity.contactRole || "Add people connected to this opportunity."} />,
    notes: <EmptyState icon={<StickyNote className="h-[18px] w-[18px]" />} title="No notes yet" description="Add notes to keep important context with the opportunity." />,
    tasks: <EmptyState icon={<CheckSquare className="h-[18px] w-[18px]" />} title="No tasks yet" description="Create a task to follow up on this opportunity." />,
    files: <EmptyState icon={<Folder className="h-[18px] w-[18px]" />} title="No files yet" description="Files attached to this opportunity will appear here." />,
  };

  return (
    <main
      className="flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-white text-[13px] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <style>{`
        [data-attio-radius="button"] {
          border-radius: 7px !important;
          overflow: hidden;
        }
        [data-attio-radius="control"] {
          border-radius: 6px !important;
        }
        [data-attio-radius="pill"] {
          border-radius: 6px !important;
          overflow: hidden;
          clip-path: inset(0 round 6px);
        }
        [data-attio-radius="icon"] {
          border-radius: 6px !important;
          overflow: hidden;
          clip-path: inset(0 round 6px);
        }
        [data-attio-radius="card"] {
          border-radius: 10px !important;
          overflow: hidden;
        }
        [data-attio-radius="highlight-card"] {
          border-radius: 11px !important;
          overflow: hidden;
        }
        [data-attio-radius="logo"] {
          border-radius: 9px !important;
          overflow: hidden;
          clip-path: inset(0 round 9px);
        }
        [data-attio-radius="circle"] {
          border-radius: 9999px !important;
          overflow: hidden;
          clip-path: circle(50%);
        }
        [data-attio-radius="tab"] {
          border-radius: 7px 7px 0 0 !important;
        }
        [data-attio-radius="bar"] {
          border-radius: 9999px !important;
          overflow: hidden;
        }
        [data-attio-radius="dot"] {
          border-radius: 2px !important;
        }
      `}</style>
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[9px]">
        <div className="flex min-w-0 items-center gap-[4px]">
          <SmallIconButton label="Close" onClick={() => router.push(listHref)}>
            <X className="h-[13px] w-[13px]" strokeWidth={1.8} />
          </SmallIconButton>

          <SmallIconButton label="Previous opportunity" onClick={() => navigateTo(previousOpportunity)} disabled={!previousOpportunity}>
            <ArrowLeft className="h-[13px] w-[13px]" strokeWidth={1.8} />
          </SmallIconButton>

          <SmallIconButton label="Next opportunity" onClick={() => navigateTo(nextOpportunity)} disabled={!nextOpportunity}>
            <ArrowRight className="h-[13px] w-[13px]" strokeWidth={1.8} />
          </SmallIconButton>

          <span className="ml-[5px] truncate text-[13px] text-[#66686c]">
            <span className="font-[500] text-[#44464a]">{recordPosition} of {recordCount}</span> in All Opportunities
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-[3px]">
          <span data-attio-radius="circle" className="mr-[4px] flex h-[20px] w-[20px] items-center justify-center rounded-full bg-[#9b69ff] text-[11px] font-[650] text-white">E</span>
          <span className="mx-[2px] h-[18px] w-px bg-[#e5e6e8]" />
          <SmallIconButton label="Comments"><MessageCircle className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
          <SmallIconButton label="Help"><CircleHelp className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
          <SmallIconButton label="Record actions"><MoreHorizontal className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
          <AttioButton className="ml-[4px]"><Sparkles className="h-[13px] w-[13px]" strokeWidth={1.8} />Ask Bantico</AttioButton>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside
          className="relative flex shrink-0 flex-col overflow-visible border-r border-[#ececef] bg-white"
          style={{ width: `${leftPanelWidth}px` }}
        >
          <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
            <div className="flex items-center justify-between gap-[10px] px-[12px] pb-[8px] pt-[12px]">
              <div className="flex min-w-0 items-center gap-[9px]">
                <span data-attio-radius="logo" className="flex h-[32px] w-[32px] shrink-0 items-center justify-center overflow-hidden rounded-[9px] border border-black/[0.05] bg-white">
                  {opportunity.domain ? (
                    <img src={brandLogoUrl(opportunity.domain)} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <Target className="h-[17px] w-[17px] text-[#7357e8]" strokeWidth={1.9} />
                  )}
                </span>

                <div className="min-w-0">
                  {editingField === "title" ? (
                    <InlineEditor value={opportunity.title} onCommit={(value) => updateField("title", value)} onCancel={() => setEditingField(null)} />
                  ) : (
                    <button type="button" onClick={() => setEditingField("title")} className="max-w-full truncate text-left text-[15px] font-[600] text-[#26272a]">
                      {opportunity.title || "Untitled opportunity"}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-[2px]">
                <SmallIconButton label="Edit opportunity" onClick={() => setEditingField("title")}><Pencil className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
                <SmallIconButton label={favorite ? "Remove from favorites" : "Add to favorites"} onClick={() => setFavorite((current) => !current)}>
                  <Star className={`h-[14px] w-[14px] ${favorite ? "fill-[#f5a300] text-[#cf8300]" : "text-[#66686c]"}`} strokeWidth={1.7} />
                </SmallIconButton>
              </div>
            </div>

            <div className="flex items-center gap-[6px] px-[10px] pb-[12px]">
              <AttioButton className="flex-1"><Mail className="h-[13px] w-[13px]" strokeWidth={1.8} />Compose email</AttioButton>
              <AttioButton className="flex-1"><ListPlus className="h-[13px] w-[13px]" strokeWidth={1.8} />Add to list</AttioButton>
              <SmallIconButton label="Create note"><FileText className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
              <SmallIconButton label="Run workflow"><Workflow className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
              <SmallIconButton label="Create task"><CheckSquare className="h-[13px] w-[13px]" strokeWidth={1.8} /></SmallIconButton>
            </div>

            <section className="border-t border-[#ececef]">
              <button type="button" onClick={() => setDetailsOpen((current) => !current)} className="flex h-[42px] w-full items-center gap-[4px] px-[14px] text-left text-[13px] font-[500] text-[#5d5f63]">
                Record Details
                <ChevronDown className={`h-[12px] w-[12px] transition-transform ${detailsOpen ? "rotate-180" : ""}`} strokeWidth={1.8} />
              </button>

              {detailsOpen ? (
                <div className="pb-[8px]">
                  <DetailRow icon={<BriefcaseBusiness className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Company">
                    <DetailValue editing={editingField === "company"} value={opportunity.company} onStart={() => setEditingField("company")} onCommit={(value) => updateField("company", value)} onCancel={() => setEditingField(null)}>
                      {opportunity.company || <span className="text-[#9a9ca0]">Add company</span>}
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<Target className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Stage">
                    <DetailValue editing={editingField === "stage"} value={opportunity.stage} options={STAGE_OPTIONS} onStart={() => setEditingField("stage")} onCommit={(value) => updateField("stage", value)} onCancel={() => setEditingField(null)}>
                      {opportunity.stage ? <span data-attio-radius="pill" className={`inline-flex rounded-[5px] px-[6px] py-[2px] text-[12px] font-[550] ${STAGE_STYLES[opportunity.stage]}`}>{opportunity.stage}</span> : <span className="text-[#9a9ca0]">Add stage</span>}
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<CircleDollarSign className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Value">
                    <DetailValue editing={editingField === "value"} value={opportunity.value} type="number" onStart={() => setEditingField("value")} onCommit={(value) => updateField("value", value)} onCancel={() => setEditingField(null)}>
                      <span className="tabular-nums">{formatMoney(opportunity.value)}</span>
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<Gauge className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Score">
                    <DetailValue editing={editingField === "score"} value={opportunity.score} type="number" onStart={() => setEditingField("score")} onCommit={(value) => updateField("score", value)} onCancel={() => setEditingField(null)}>
                      <div className="flex items-center gap-[7px]"><div data-attio-radius="bar" className="h-[4px] w-[72px] overflow-hidden rounded-full bg-[#eceef1]"><div data-attio-radius="bar" className="h-full rounded-full bg-[#864aff]" style={{ width: `${opportunity.score}%` }} /></div><span className="tabular-nums">{opportunity.score}</span></div>
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<Globe2 className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Source">
                    <DetailValue editing={editingField === "source"} value={opportunity.source} options={SOURCE_OPTIONS} onStart={() => setEditingField("source")} onCommit={(value) => updateField("source", value)} onCancel={() => setEditingField(null)}>
                      {opportunity.source ? <span data-attio-radius="pill" className={`inline-flex rounded-[5px] px-[6px] py-[2px] text-[12px] font-[500] ${SOURCE_STYLES[opportunity.source]}`}>{opportunity.source}</span> : <span className="text-[#9a9ca0]">Add source</span>}
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<UserRound className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Contact">
                    <DetailValue editing={editingField === "contact"} value={opportunity.contact} onStart={() => setEditingField("contact")} onCommit={(value) => updateField("contact", value)} onCancel={() => setEditingField(null)}>
                      <div className="flex min-w-0 items-center gap-[6px]"><span data-attio-radius="circle" className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#f1edff] text-[9px] font-[650] text-[#7357e8]">{getInitials(opportunity.contact)}</span><span className="truncate">{opportunity.contact || "Add contact"}</span></div>
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<BriefcaseBusiness className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Role">
                    <DetailValue editing={editingField === "contactRole"} value={opportunity.contactRole} onStart={() => setEditingField("contactRole")} onCommit={(value) => updateField("contactRole", value)} onCancel={() => setEditingField(null)}>
                      {opportunity.contactRole || <span className="text-[#9a9ca0]">Add role</span>}
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<UserRound className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Owner">
                    <DetailValue editing={editingField === "owner"} value={opportunity.owner} onStart={() => setEditingField("owner")} onCommit={(value) => updateField("owner", value)} onCancel={() => setEditingField(null)}>
                      <div className="flex min-w-0 items-center gap-[6px]"><span data-attio-radius="circle" className="flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full bg-[#9b69ff] text-[9px] font-[650] text-white">{opportunity.ownerInitials}</span><span className="truncate">{opportunity.owner || "Add owner"}</span></div>
                    </DetailValue>
                  </DetailRow>

                  <DetailRow icon={<FileText className="h-[13px] w-[13px]" strokeWidth={1.8} />} label="Intent signal">
                    <DetailValue editing={editingField === "signal"} value={opportunity.signal} multiline onStart={() => setEditingField("signal")} onCommit={(value) => updateField("signal", value)} onCancel={() => setEditingField(null)}>
                      {opportunity.signal || <span className="text-[#9a9ca0]">Add intent signal</span>}
                    </DetailValue>
                  </DetailRow>

                  <button type="button" className="ml-[12px] mt-[4px] text-[12px] text-[#77797d] hover:text-[#303236]">View all values</button>
                </div>
              ) : null}
            </section>

            <section className="border-t border-[#ececef] px-[13px] pb-[14px] pt-[11px]">
              <div className="flex items-center justify-between text-[13px] text-[#5d5f63]"><span className="font-[500]">Lists⌄</span><button type="button" className="text-[12px] text-[#77797d] hover:text-[#303236]">Add to list</button></div>
              <div className="mt-[8px] text-[13px] text-[#77797d]">This record has not been added to any lists</div>
            </section>
          </div>

          <div
            role="separator"
            aria-label="Resize opportunity details panel"
            aria-orientation="vertical"
            title="Drag to resize · Double-click to reset"
            onPointerDown={startLeftPanelResize}
            onDoubleClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              resetLeftPanelWidth();
            }}
            className="group/detail-resize absolute -right-[5px] top-0 z-50 flex h-full w-[10px] cursor-col-resize touch-none select-none justify-center"
          >
            <span
              className={[
                "h-full transition-[width,background-color] duration-75",
                isResizingLeftPanel
                  ? "w-[2px] bg-[#266df0]"
                  : "w-px bg-transparent group-hover/detail-resize:bg-[#a2a4a7]",
              ].join(" ")}
            />
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col overflow-hidden bg-white">
          <nav className="flex h-[42px] shrink-0 items-end gap-[2px] overflow-x-auto border-b border-[#ececef] px-[10px]">
            {tabs.map((tab) => (
              <button data-attio-radius="tab" key={tab.key} type="button" onClick={() => setActiveTab(tab.key)} className={`relative flex h-[34px] shrink-0 items-center gap-[6px] rounded-t-[7px] px-[9px] text-[13px] transition-colors ${activeTab === tab.key ? "bg-white font-[500] text-[#303236] shadow-[inset_0_0_0_1px_#e6e7ea]" : "text-[#686a6e] hover:bg-black/[0.03]"}`}>
                {tab.icon}<span>{tab.label}</span>{typeof tab.count === "number" ? <span data-attio-radius="pill" className="rounded-[5px] bg-[#f1f2f3] px-[4px] py-[1px] text-[11px] text-[#77797d]">{tab.count}</span> : null}
                {activeTab === tab.key ? <span data-attio-radius="bar" className="absolute bottom-[-1px] left-[9px] right-[9px] h-[2px] rounded-t-full bg-[#101112]" /> : null}
              </button>
            ))}
          </nav>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {activeTab === "overview" ? overview : simpleTabContent[activeTab]}
          </div>
        </section>
      </div>
    </main>
  );
}

function EmptyState({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="flex h-full min-h-[360px] flex-col items-center justify-center px-[24px] text-center">
      <div data-attio-radius="highlight-card" className="flex h-[38px] w-[38px] items-center justify-center rounded-[11px] border border-[#e5e6e8] bg-white text-[#77797d] shadow-[0_1px_2px_rgba(16,17,18,0.03)]">{icon}</div>
      <div className="mt-[10px] text-[13px] font-[600] text-[#303236]">{title}</div>
      <div className="mt-[4px] max-w-[340px] text-[13px] leading-[18px] text-[#85878b]">{description}</div>
    </div>
  );
}