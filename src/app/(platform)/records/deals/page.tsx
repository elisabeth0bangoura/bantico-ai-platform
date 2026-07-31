"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  BadgeDollarSign,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  Filter,
  GripVertical,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Sparkles,
  Target,
  UserRound,
  Workflow,
  X,
} from "lucide-react";

type DealStage =
  | "Discovered"
  | "Approved"
  | "Contacted"
  | "Replied"
  | "Qualified"
  | "Proposal"
  | "Won"
  | "Lost";



type ColumnKey =
  | "deal"
  | "stage"
  | "potentialValue"
  | "recommendation"
  | "decisionMaker"
  | "company"
  | "headcount"
  | "lastFunding";

const COLUMN_STORAGE_KEY = "bantico:deals-column-widths:v4";
const COLUMN_ORDER_STORAGE_KEY = "bantico:deals-column-order:v4";

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "deal",
  "stage",
  "potentialValue",
  "recommendation",
  "decisionMaker",
  "company",
  "headcount",
  "lastFunding",
];

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  deal: 250,
  stage: 165,
  potentialValue: 170,
  recommendation: 430,
  decisionMaker: 310,
  company: 220,
  headcount: 160,
  lastFunding: 165,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  deal: 200,
  stage: 130,
  potentialValue: 145,
  recommendation: 280,
  decisionMaker: 220,
  company: 170,
  headcount: 130,
  lastFunding: 135,
};

function loadColumnWidths(): Record<ColumnKey, number> {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    const raw = window.localStorage.getItem(COLUMN_STORAGE_KEY);
    if (!raw) return DEFAULT_COLUMN_WIDTHS;
    return {
      ...DEFAULT_COLUMN_WIDTHS,
      ...(JSON.parse(raw) as Partial<Record<ColumnKey, number>>),
    };
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}

function loadColumnOrder(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_COLUMN_ORDER;

  try {
    const raw = window.localStorage.getItem(COLUMN_ORDER_STORAGE_KEY);
    if (!raw) return DEFAULT_COLUMN_ORDER;

    const parsed = JSON.parse(raw) as ColumnKey[];
    const valid = parsed.filter((column) => DEFAULT_COLUMN_ORDER.includes(column));
    if (valid.length !== DEFAULT_COLUMN_ORDER.length || new Set(valid).size !== DEFAULT_COLUMN_ORDER.length) {
      return DEFAULT_COLUMN_ORDER;
    }

    return valid[0] === "deal"
      ? valid
      : ["deal", ...valid.filter((column) => column !== "deal")];
  } catch {
    return DEFAULT_COLUMN_ORDER;
  }
}

type SignalType =
  | "Strong ICP fit"
  | "Buying signal"
  | "Expansion signal"
  | "Hiring signal"
  | "Recent funding"
  | "Active evaluation";

type Deal = {
  id: string;
  name: string;
  seats: number;
  stage: DealStage;
  potentialValue: number;
  signal: SignalType;
  recommendation: string;
  decisionMaker: string;
  decisionMakerTitle: string;
  company: string;
  domain: string;
};

const STAGE_ORDER: DealStage[] = [
  "Discovered",
  "Approved",
  "Contacted",
  "Replied",
  "Qualified",
  "Proposal",
  "Won",
  "Lost",
];

const STAGE_META: Record<DealStage, { dot: string; text: string; bg: string }> = {
  Discovered: { dot: "bg-[#9a9ca0]", text: "text-[#55575b]", bg: "bg-[#f5f5f5]" },
  Approved: { dot: "bg-[#16a66a]", text: "text-[#246a4d]", bg: "bg-[#effaf5]" },
  Contacted: { dot: "bg-[#3b82f6]", text: "text-[#2f65b7]", bg: "bg-[#f1f6ff]" },
  Replied: { dot: "bg-[#06a6a6]", text: "text-[#167071]", bg: "bg-[#effafa]" },
  Qualified: { dot: "bg-[#8b5cf6]", text: "text-[#6544b4]", bg: "bg-[#f6f2ff]" },
  Proposal: { dot: "bg-[#f59e0b]", text: "text-[#9a680e]", bg: "bg-[#fff8e9]" },
  Won: { dot: "bg-[#0aa66f]", text: "text-[#17734f]", bg: "bg-[#edf9f4]" },
  Lost: { dot: "bg-[#d46565]", text: "text-[#995050]", bg: "bg-[#fff2f2]" },
};

const SIGNAL_META: Record<SignalType, { dot: string; bg: string; text: string }> = {
  "Strong ICP fit": { dot: "bg-[#16a66a]", bg: "bg-[#effaf5]", text: "text-[#246a4d]" },
  "Buying signal": { dot: "bg-[#f59e0b]", bg: "bg-[#fff8e9]", text: "text-[#8d640f]" },
  "Expansion signal": { dot: "bg-[#3b82f6]", bg: "bg-[#f1f6ff]", text: "text-[#2f65b7]" },
  "Hiring signal": { dot: "bg-[#8b5cf6]", bg: "bg-[#f6f2ff]", text: "text-[#6544b4]" },
  "Recent funding": { dot: "bg-[#ec4899]", bg: "bg-[#fff1f7]", text: "text-[#a93c73]" },
  "Active evaluation": { dot: "bg-[#06a6a6]", bg: "bg-[#effafa]", text: "text-[#167071]" },
};

const INITIAL_DEALS: Deal[] = [
  {
    id: "deal-001",
    name: "RevPilot — 15 seats",
    seats: 15,
    stage: "Proposal",
    potentialValue: 17820,
    signal: "Active evaluation",
    recommendation: "Comparing revenue tools now; estimated 15 revenue seats at $99/month.",
    decisionMaker: "Noah Williams",
    decisionMakerTitle: "Chief Revenue Officer",
    company: "RevPilot",
    domain: "revpilot.com",
  },
  {
    id: "deal-002",
    name: "Leadframe — 12 seats",
    seats: 12,
    stage: "Proposal",
    potentialValue: 14256,
    signal: "Buying signal",
    recommendation: "Publicly evaluating prospecting workflows; estimated 12 revenue seats.",
    decisionMaker: "Sara Kim",
    decisionMakerTitle: "VP of Revenue",
    company: "Leadframe",
    domain: "leadframe.com",
  },
  {
    id: "deal-003",
    name: "CloudHarbor — 20 seats",
    seats: 20,
    stage: "Proposal",
    potentialValue: 23760,
    signal: "Expansion signal",
    recommendation: "Expanding commercial team; estimated 20 commercial seats at $99/month.",
    decisionMaker: "Alex Fischer",
    decisionMakerTitle: "Founder & CEO",
    company: "CloudHarbor",
    domain: "cloudharbor.com",
  },
  {
    id: "deal-004",
    name: "Revwave — 20 seats",
    seats: 20,
    stage: "Replied",
    potentialValue: 23760,
    signal: "Buying signal",
    recommendation: "Positive reply confirms current need for a consolidated prospecting workflow.",
    decisionMaker: "David Ross",
    decisionMakerTitle: "Chief Commercial Officer",
    company: "Revwave",
    domain: "revwave.com",
  },
  {
    id: "deal-005",
    name: "SignalDesk — 12 seats",
    seats: 12,
    stage: "Qualified",
    potentialValue: 14256,
    signal: "Strong ICP fit",
    recommendation: "Revenue-operations team matches the ICP and manages fragmented sales tooling.",
    decisionMaker: "Priya Shah",
    decisionMakerTitle: "Head of Revenue Operations",
    company: "SignalDesk",
    domain: "signaldesk.com",
  },
  {
    id: "deal-006",
    name: "PipelineOS — 15 seats",
    seats: 15,
    stage: "Qualified",
    potentialValue: 17820,
    signal: "Hiring signal",
    recommendation: "Hiring sales roles now; estimated 15 seats and near-term onboarding need.",
    decisionMaker: "Jonah Reed",
    decisionMakerTitle: "Head of Sales",
    company: "PipelineOS",
    domain: "pipelineos.com",
  },
  {
    id: "deal-007",
    name: "IntentBase — 10 seats",
    seats: 10,
    stage: "Qualified",
    potentialValue: 11880,
    signal: "Strong ICP fit",
    recommendation: "Demand-generation team fits the target profile and already uses intent signals.",
    decisionMaker: "Marcus Lee",
    decisionMakerTitle: "Demand Generation Lead",
    company: "IntentBase",
    domain: "intentbase.com",
  },
  {
    id: "deal-008",
    name: "Briefly AI — 8 seats",
    seats: 8,
    stage: "Replied",
    potentialValue: 9504,
    signal: "Active evaluation",
    recommendation: "Reply indicates active interest in reducing prospect research and CRM handoffs.",
    decisionMaker: "Isabelle Laurent",
    decisionMakerTitle: "VP of Go-to-Market",
    company: "Briefly AI",
    domain: "briefly.ai",
  },
  {
    id: "deal-009",
    name: "MetricFox — 7 seats",
    seats: 7,
    stage: "Contacted",
    potentialValue: 8316,
    signal: "Strong ICP fit",
    recommendation: "Lean commercial team with a high manual research burden; estimated 7 seats.",
    decisionMaker: "Lucas Weber",
    decisionMakerTitle: "Co-founder",
    company: "MetricFox",
    domain: "metricfox.com",
  },
  {
    id: "deal-010",
    name: "MarketNest — 5 seats",
    seats: 5,
    stage: "Contacted",
    potentialValue: 5940,
    signal: "Buying signal",
    recommendation: "Searching for a simpler outbound stack and showing immediate workflow pain.",
    decisionMaker: "Lena Hoffmann",
    decisionMakerTitle: "VP of Marketing",
    company: "MarketNest",
    domain: "marketnest.com",
  },
  {
    id: "deal-011",
    name: "Salesdock — 8 seats",
    seats: 8,
    stage: "Contacted",
    potentialValue: 9504,
    signal: "Hiring signal",
    recommendation: "Sales-operations hiring suggests growing process complexity and data handoffs.",
    decisionMaker: "Oliver Grant",
    decisionMakerTitle: "Sales Operations Lead",
    company: "Salesdock",
    domain: "salesdock.com",
  },
  {
    id: "deal-012",
    name: "Worklane — 13 seats",
    seats: 13,
    stage: "Contacted",
    potentialValue: 15444,
    signal: "Expansion signal",
    recommendation: "Commercial team expansion supports an estimated 13-seat opportunity.",
    decisionMaker: "Chloe Bennett",
    decisionMakerTitle: "Commercial Director",
    company: "Worklane",
    domain: "worklane.com",
  },
  {
    id: "deal-013",
    name: "BeaconCRM — 10 seats",
    seats: 10,
    stage: "Approved",
    potentialValue: 11880,
    signal: "Strong ICP fit",
    recommendation: "Sales-led B2B company with 10 likely users and fragmented CRM research work.",
    decisionMaker: "Emily Novak",
    decisionMakerTitle: "Director of Sales",
    company: "BeaconCRM",
    domain: "beaconcrm.com",
  },
  {
    id: "deal-014",
    name: "RelayStack — 8 seats",
    seats: 8,
    stage: "Approved",
    potentialValue: 9504,
    signal: "Recent funding",
    recommendation: "Recently funded and building a go-to-market function; estimated 8 initial seats.",
    decisionMaker: "Daniel Brooks",
    decisionMakerTitle: "Founder & CEO",
    company: "RelayStack",
    domain: "relaystack.com",
  },
  {
    id: "deal-015",
    name: "GrowthGrid — 8 seats",
    seats: 8,
    stage: "Approved",
    potentialValue: 9504,
    signal: "Buying signal",
    recommendation: "Team is discussing account research and qualification inefficiency publicly.",
    decisionMaker: "Amara Okafor",
    decisionMakerTitle: "Head of Growth",
    company: "GrowthGrid",
    domain: "growthgrid.com",
  },
  {
    id: "deal-016",
    name: "AccountFlow — 10 seats",
    seats: 10,
    stage: "Approved",
    potentialValue: 11880,
    signal: "Strong ICP fit",
    recommendation: "Revenue-operations workflow closely matches Bantico's qualification use case.",
    decisionMaker: "Ana Torres",
    decisionMakerTitle: "Revenue Operations Manager",
    company: "AccountFlow",
    domain: "accountflow.com",
  },
  {
    id: "deal-017",
    name: "ClientFlow — 5 seats",
    seats: 5,
    stage: "Approved",
    potentialValue: 5940,
    signal: "Expansion signal",
    recommendation: "Small operations team adding outbound capacity; estimated 5 operational seats.",
    decisionMaker: "Nina Patel",
    decisionMakerTitle: "Chief Operating Officer",
    company: "ClientFlow",
    domain: "clientflow.com",
  },
  {
    id: "deal-018",
    name: "CartPilot — 10 seats",
    seats: 10,
    stage: "Approved",
    potentialValue: 11880,
    signal: "Hiring signal",
    recommendation: "Hiring partnerships and sales roles, creating an immediate process need.",
    decisionMaker: "Samuel Wright",
    decisionMakerTitle: "Head of Partnerships",
    company: "CartPilot",
    domain: "cartpilot.com",
  },
  {
    id: "deal-019",
    name: "Northstar AI — 10 seats",
    seats: 10,
    stage: "Discovered",
    potentialValue: 11880,
    signal: "Strong ICP fit",
    recommendation: "Relevant sales team and software profile; requires buyer-intent confirmation.",
    decisionMaker: "Maya Chen",
    decisionMakerTitle: "VP of Sales",
    company: "Northstar AI",
    domain: "northstar.ai",
  },
  {
    id: "deal-020",
    name: "OrbitDesk — 8 seats",
    seats: 8,
    stage: "Discovered",
    potentialValue: 9504,
    signal: "Expansion signal",
    recommendation: "Sales team appears to be growing; validate tooling pain before approval.",
    decisionMaker: "Sofia Martinez",
    decisionMakerTitle: "Sales Director",
    company: "OrbitDesk",
    domain: "orbitdesk.com",
  },
  {
    id: "deal-021",
    name: "StudioOS — Growth workspace",
    seats: 6,
    stage: "Discovered",
    potentialValue: 7188,
    signal: "Buying signal",
    recommendation: "Agency owner is looking for a more reliable way to find qualified opportunities.",
    decisionMaker: "Ethan Cole",
    decisionMakerTitle: "Agency Owner",
    company: "StudioOS",
    domain: "studioos.com",
  },
  {
    id: "deal-022",
    name: "RevenueKit — 9 seats",
    seats: 9,
    stage: "Won",
    potentialValue: 10692,
    signal: "Active evaluation",
    recommendation: "Converted after validating the manual qualification and CRM-sync workflow.",
    decisionMaker: "Avery Johnson",
    decisionMakerTitle: "VP of Revenue",
    company: "RevenueKit",
    domain: "revenuekit.com",
  },
  {
    id: "deal-023",
    name: "LeadCraft — 6 seats",
    seats: 6,
    stage: "Lost",
    potentialValue: 7128,
    signal: "Strong ICP fit",
    recommendation: "Strong fit, but the team postponed tooling changes until next quarter.",
    decisionMaker: "Grace Miller",
    decisionMakerTitle: "Head of Sales",
    company: "LeadCraft",
    domain: "leadcraft.com",
  },
];

function formatArr(value: number) {
  return `${new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value)} ARR`;
}

function companyLogoUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${encodeURIComponent(
    domain,
  )}/w/128/h/128?c=1idHhyM4UatCQKFblcg`;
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
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#266df0] bg-[#266df0] text-white"
          : "border-[#d9dade] bg-white text-transparent hover:border-[#b7b9bd]",
      ].join(" ")}
      style={{ borderRadius: 5 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[8px] bg-white" />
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
        "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500] transition-colors",
        active
          ? "border-[#c9bfff] bg-[#f7f5ff] text-[#6557c9]"
          : "border-[#e1e2e5] bg-white text-[#3f4145] hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function StagePill({ stage }: { stage: DealStage }) {
  const meta = STAGE_META[stage];
  return (
    <span
      className={`inline-flex h-[24px] items-center px-[8px] text-[12px] font-[500] ${meta.bg} ${meta.text}`}
      style={{ borderRadius: 6 }}
    >
      {stage}
    </span>
  );
}

function SignalBadge({ signal }: { signal: SignalType }) {
  const meta = SIGNAL_META[signal];
  return (
    <span
      className={`inline-flex h-[24px] shrink-0 items-center px-[8px] text-[12px] font-[500] ${meta.bg} ${meta.text}`}
      style={{ borderRadius: 6 }}
    >
      {signal}
    </span>
  );
}

function headcountForDeal(deal: Deal) {
  if (deal.seats >= 18) return "101–250";
  if (deal.seats >= 10) return "51–100";
  return "11–50";
}

function fundingForDeal(deal: Deal) {
  if (deal.signal === "Recent funding") return "Series B";
  if (deal.signal === "Expansion signal") return "Series A";
  if (deal.signal === "Hiring signal") return "Seed";
  return "Undisclosed";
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
  const lastXRef = useRef(0);

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(true);
    lastXRef.current = event.clientX;
    event.currentTarget.setPointerCapture(event.pointerId);

    const move = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - lastXRef.current;
      lastXRef.current = moveEvent.clientX;
      onResize(column, delta);
    };

    const up = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${column} column`}
      title="Drag to resize · double-click to reset"
      onPointerDown={onPointerDown}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReset(column);
      }}
      className="group/resize absolute inset-y-0 -right-[4px] z-[60] w-[8px] cursor-col-resize touch-none"
    >
      <span
        className={[
          "absolute inset-y-0 left-[3px] w-px transition-colors",
          dragging ? "bg-[#8677ff]" : "bg-transparent group-hover/resize:bg-[#a99fff]",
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
  dragging = false,
  dragOverSide = null,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDrop,
}: {
  column: ColumnKey;
  icon: React.ReactNode;
  label: React.ReactNode;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
  dragging?: boolean;
  dragOverSide?: "left" | "right" | null;
  onDragStart?: (column: ColumnKey, event: React.DragEvent) => void;
  onDragEnd?: () => void;
  onDragOver?: (column: ColumnKey, event: React.DragEvent) => void;
  onDrop?: (column: ColumnKey, event: React.DragEvent) => void;
}) {
  const draggable = column !== "deal";

  return (
    <th
      draggable={draggable}
      onDragStart={(event) => onDragStart?.(column, event)}
      onDragEnd={onDragEnd}
      onDragOver={(event) => onDragOver?.(column, event)}
      onDrop={(event) => onDrop?.(column, event)}
      className={[
        "group/header relative h-[40px] select-none border-b border-r border-[#ececef] bg-white px-[10px] text-left font-[500] text-[#35363a]",
        draggable ? "cursor-grab active:cursor-grabbing" : "",
        dragging ? "z-50 opacity-45" : "",
        column === "deal" ? "sticky left-0 z-50 shadow-[1px_0_0_#ececef]" : "",
      ].join(" ")}
    >
      {dragOverSide === "left" ? <span className="pointer-events-none absolute inset-y-0 left-0 z-50 w-[2px] bg-[#8677ff]" /> : null}
      {dragOverSide === "right" ? <span className="pointer-events-none absolute inset-y-0 right-0 z-50 w-[2px] bg-[#8677ff]" /> : null}
      <div className="flex min-w-0 items-center gap-[7px]">
        {draggable ? (
          <GripVertical className="h-[13px] w-[13px] shrink-0 text-transparent transition-colors group-hover/header:text-[#a1a3a7]" strokeWidth={1.8} />
        ) : null}
        {icon}
        <span className="min-w-0 truncate">{label}</span>
        <MoreHorizontal className="ml-auto h-[13px] w-[13px] shrink-0 text-[#a1a3a7]" />
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

export default function DealsPage() {
  const [deals, setDeals] = useState<Deal[]>(INITIAL_DEALS);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [stageFilters, setStageFilters] = useState<DealStage[]>([]);
  const [sortAscending, setSortAscending] = useState(false);
  const [openMenu, setOpenMenu] = useState<"view" | "filter" | "import" | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const [columnWidths, setColumnWidths] = useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] = useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [draggedColumn, setDraggedColumn] = useState<ColumnKey | null>(null);
  const [columnDropTarget, setColumnDropTarget] = useState<{ column: ColumnKey; side: "left" | "right" } | null>(null);
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify(columnWidths));
  }, [columnWidths, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(COLUMN_ORDER_STORAGE_KEY, JSON.stringify(columnOrder));
  }, [columnOrder, hydrated]);

  const visibleDeals = useMemo(() => {
    const normalized = searchQuery.trim().toLowerCase();
    const filtered = deals.filter((deal) => {
      const matchesStage = stageFilters.length === 0 || stageFilters.includes(deal.stage);
      const matchesSearch =
        !normalized ||
        [
          deal.name,
          deal.company,
          deal.decisionMaker,
          deal.decisionMakerTitle,
          deal.recommendation,
          deal.signal,
        ].some((value) => value.toLowerCase().includes(normalized));
      return matchesStage && matchesSearch;
    });

    return [...filtered].sort((a, b) => {
      const stageDifference = STAGE_ORDER.indexOf(a.stage) - STAGE_ORDER.indexOf(b.stage);
      return sortAscending ? stageDifference : -stageDifference;
    });
  }, [deals, searchQuery, sortAscending, stageFilters]);

  const allVisibleSelected =
    visibleDeals.length > 0 && visibleDeals.every((deal) => selectedIds.has(deal.id));
  const someVisibleSelected =
    !allVisibleSelected && visibleDeals.some((deal) => selectedIds.has(deal.id));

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
      if (allVisibleSelected) visibleDeals.forEach((deal) => next.delete(deal.id));
      else visibleDeals.forEach((deal) => next.add(deal.id));
      return next;
    });
  }

  function toggleStageFilter(stage: DealStage) {
    setStageFilters((current) =>
      current.includes(stage)
        ? current.filter((item) => item !== stage)
        : [...current, stage],
    );
  }

  const totalTableWidth = columnOrder.reduce((sum, column) => sum + columnWidths[column], 0) + 320;

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;
    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths, columnOrder]);

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(MIN_COLUMN_WIDTHS[column], Math.min(760, current[column] + delta)),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({ ...current, [column]: DEFAULT_COLUMN_WIDTHS[column] }));
  }

  function resetColumns() {
    setColumnWidths(DEFAULT_COLUMN_WIDTHS);
    setColumnOrder(DEFAULT_COLUMN_ORDER);
    setDraggedColumn(null);
    setColumnDropTarget(null);
  }

  function handleColumnDragStart(column: ColumnKey, event: React.DragEvent) {
    if (column === "deal") {
      event.preventDefault();
      return;
    }
    setDraggedColumn(column);
    setColumnDropTarget(null);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", column);

    const transparentDragImage = document.createElement("div");
    transparentDragImage.style.width = "1px";
    transparentDragImage.style.height = "1px";
    transparentDragImage.style.opacity = "0";
    document.body.appendChild(transparentDragImage);
    event.dataTransfer.setDragImage(transparentDragImage, 0, 0);
    requestAnimationFrame(() => transparentDragImage.remove());
  }

  function handleColumnDragOver(targetColumn: ColumnKey, event: React.DragEvent) {
    if (!draggedColumn || targetColumn === "deal") return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const rect = event.currentTarget.getBoundingClientRect();
    setColumnDropTarget({
      column: targetColumn,
      side: event.clientX < rect.left + rect.width / 2 ? "left" : "right",
    });
  }

  function handleColumnDrop(targetColumn: ColumnKey, event: React.DragEvent) {
    event.preventDefault();
    if (!draggedColumn || draggedColumn === "deal" || targetColumn === "deal") {
      setDraggedColumn(null);
      setColumnDropTarget(null);
      return;
    }

    const rect = event.currentTarget.getBoundingClientRect();
    const side = event.clientX < rect.left + rect.width / 2 ? "left" : "right";
    setColumnOrder((current) => {
      const withoutDragged = current.filter((column) => column !== draggedColumn);
      const targetIndex = withoutDragged.indexOf(targetColumn);
      const insertAt = side === "right" ? targetIndex + 1 : targetIndex;
      const next = [...withoutDragged];
      next.splice(Math.max(1, insertAt), 0, draggedColumn);
      return next;
    });
    setDraggedColumn(null);
    setColumnDropTarget(null);
  }

  const columnDefinitions: Record<ColumnKey, { icon: React.ReactNode; label: string }> = {
    deal: { icon: <Target className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Deal" },
    stage: { icon: <Workflow className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Stage" },
    potentialValue: { icon: <BadgeDollarSign className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Potential value" },
    recommendation: { icon: <Sparkles className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Why Bantico recommends it" },
    decisionMaker: { icon: <UserRound className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Decision-maker" },
    company: { icon: <Building2 className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Company" },
    headcount: { icon: <UserRound className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Headcount" },
    lastFunding: { icon: <CalendarDays className="h-[14px] w-[14px] text-[#8a8c90]" />, label: "Last funding" },
  };

  function renderDealCell(deal: Deal, column: ColumnKey, selected: boolean) {
    const baseClass = `h-[44px] border-b border-r border-[#ececef] px-[10px] ${selected ? "bg-[#f2f0ff]" : "bg-white"}`;

    if (column === "deal") {
      return (
        <td key={column} className={`sticky left-0 z-20 ${baseClass} shadow-[1px_0_0_#ececef]`}>
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox checked={selected} label={`Select ${deal.name}`} onChange={() => toggleRow(deal.id)} />
            <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center border border-[#e2e3e6] bg-white text-[#8a8c90]" style={{ borderRadius: 6 }}>
              <Target className="h-[11px] w-[11px]" strokeWidth={1.9} />
            </span>
            <button type="button" className="min-w-0 flex-1 truncate text-left font-[500] text-[#292a2e] underline decoration-[#d9dade] underline-offset-[3px] hover:text-[#6557c9]" title={deal.name}>
              {deal.name}
            </button>
          </div>
        </td>
      );
    }

    if (column === "stage") return <td key={column} className={baseClass}><StagePill stage={deal.stage} /></td>;
    if (column === "potentialValue") return <td key={column} className={`${baseClass} font-[500] text-[#303236]`}>{formatArr(deal.potentialValue)}</td>;
    if (column === "recommendation") {
      return (
        <td key={column} className={baseClass}>
          <div className="flex min-w-0 items-center gap-[7px]">
            <SignalBadge signal={deal.signal} />
            <span className="min-w-0 truncate text-[#3d3f43]" title={deal.recommendation}>{deal.recommendation}</span>
          </div>
        </td>
      );
    }
    if (column === "decisionMaker") {
      return (
        <td key={column} className={baseClass}>
          <div className="min-w-0 truncate text-[#303236]" title={`${deal.decisionMaker} · ${deal.decisionMakerTitle}`}>
            <span className="font-[500]">{deal.decisionMaker}</span>
            <span className="text-[#77797d]"> · {deal.decisionMakerTitle}</span>
          </div>
        </td>
      );
    }
    if (column === "company") {
      return (
        <td key={column} className={baseClass}>
          <div className="flex min-w-0 items-center gap-[8px]">
            <span className="flex h-[20px] w-[20px] shrink-0 items-center justify-center overflow-hidden border border-[#e2e3e6] bg-white" style={{ borderRadius: 6 }}>
              <img src={companyLogoUrl(deal.domain)} alt="" className="h-full w-full object-contain" />
            </span>
            <span className="truncate font-[500] text-[#303236]">{deal.company}</span>
          </div>
        </td>
      );
    }
    if (column === "headcount") {
      return (
        <td key={column} className={baseClass}>
          <span
            className="inline-flex h-[24px] items-center border border-[#e2e3e6] bg-white px-[8px] text-[12px] font-[400] leading-none text-[#303236]"
            style={{ borderRadius: 6 }}
          >
            {headcountForDeal(deal)}
          </span>
        </td>
      );
    }

    if (column === "lastFunding") {
      return (
        <td key={column} className={baseClass}>
          <span
            className="inline-flex h-[24px] items-center border border-[#e2e3e6] bg-white px-[8px] text-[12px] font-[400] leading-none text-[#303236]"
            style={{ borderRadius: 6 }}
          >
            {fundingForDeal(deal)}
          </span>
        </td>
      );
    }

    return null;
  }

  function createDeal() {
    const deal: Deal = {
      id: `deal-${Date.now()}`,
      name: "New opportunity — 1 seat",
      seats: 1,
      stage: "Discovered",
      potentialValue: 1188,
      signal: "Strong ICP fit",
      recommendation: "Newly added opportunity. Research fit, timing, and buyer before approval.",
      decisionMaker: "Unassigned",
      decisionMakerTitle: "Decision-maker",
      company: "New company",
      domain: "example.com",
    };
    setDeals((current) => [deal, ...current]);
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
            className="flex h-[20px] w-[20px] items-center justify-center bg-[#eeeaff] text-[#7464df]"
            style={{ borderRadius: 6 }}
          >
            <BadgeDollarSign className="h-[13px] w-[13px]" strokeWidth={2} />
          </span>
          <h1 className="truncate text-[13px] font-[550] text-[#26272a]">Deals</h1>
        </div>

        <div className="flex shrink-0 items-center gap-[5px]">
          <span
            className="mr-[3px] flex h-[20px] w-[20px] items-center justify-center bg-[#8677ff] text-[11px] font-[600] text-white"
            style={{ borderRadius: 9999 }}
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
          <button type="button" aria-label="Comments" className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]" style={{ borderRadius: 7 }}>
            <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button type="button" aria-label="Help" className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]" style={{ borderRadius: 7 }}>
            <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button type="button" aria-label="More options" className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]" style={{ borderRadius: 7 }}>
            <MoreHorizontal className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            type="button"
            className="ml-[3px] inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[13px] font-[550] text-[#26272a] hover:bg-[#f8f8f8]"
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
            <span className="flex h-[15px] w-[15px] items-center justify-center bg-[#10b981] text-white" style={{ borderRadius: 4 }}>
              <BadgeDollarSign className="h-[10px] w-[10px]" strokeWidth={2.2} />
            </span>
            All Deals
            <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
          </ToolbarButton>

          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton active={openMenu === "view"} onClick={() => setOpenMenu((current) => (current === "view" ? null : "view"))}>
              <Settings2 className="h-[14px] w-[14px]" strokeWidth={1.8} />
              View settings
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </ToolbarButton>
            {openMenu === "view" ? (
              <div className="absolute left-0 top-[35px] z-50 w-[240px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]" style={{ borderRadius: 10 }}>
                <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">Deal view</div>
                <button type="button" onClick={resetColumns} className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
                  Reset columns
                </button>
                <button type="button" onClick={() => { setDeals(INITIAL_DEALS); setSelectedIds(new Set()); }} className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
                  Reset sample deals
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-[7px]">
          <div className="relative hidden items-center md:flex">
            <Search className="pointer-events-none absolute left-[9px] h-[13px] w-[13px] text-[#9a9ca0]" />
            <input
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder="Search deals"
              className="h-[30px] w-[190px] border border-[#e1e2e5] bg-white pl-[28px] pr-[8px] text-[13px] text-[#303236] outline-none placeholder:text-[#a0a2a6] focus:border-[#b8adff]"
              style={{ borderRadius: 7 }}
            />
          </div>

          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <ToolbarButton active={openMenu === "import"} onClick={() => setOpenMenu((current) => (current === "import" ? null : "import"))}>
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </ToolbarButton>
            {openMenu === "import" ? (
              <div className="absolute right-0 top-[35px] z-50 w-[190px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]" style={{ borderRadius: 10 }}>
                {["Import CSV", "Export current view", "Download template"].map((label) => (
                  <button key={label} type="button" onClick={() => setOpenMenu(null)} className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
                    {label}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button type="button" onClick={createDeal} className="inline-flex h-[30px] items-center gap-[6px] bg-[#266df0] px-[10px] text-[13px] font-[550] text-white hover:bg-[#215bc4]" style={{ borderRadius: 7 }}>
            <Plus className="h-[14px] w-[14px]" strokeWidth={2} />
            New Deal
          </button>
        </div>
      </div>

      <div className="relative flex h-[44px] shrink-0 items-center gap-[7px] border-b border-[#ececef] bg-white px-[10px]">
        <button type="button" onClick={() => setSortAscending((current) => !current)} className="inline-flex h-[28px] items-center gap-[5px] border border-[#e2e3e6] bg-white px-[8px] text-[13px] text-[#4e5054] hover:bg-[#f8f8f8]" style={{ borderRadius: 7 }}>
          <ArrowDownUp className="h-[13px] w-[13px] text-[#8a8c90]" />
          <span className="text-[#74767a]">Sorted by</span>
          <span className="font-[500] text-[#303236]">Stage</span>
          <span className="text-[11px] text-[#8a8c90]">{sortAscending ? "↑" : "↓"}</span>
        </button>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button type="button" onClick={() => setOpenMenu((current) => (current === "filter" ? null : "filter"))} className={[
            "inline-flex h-[28px] items-center gap-[5px] border px-[8px] text-[13px]",
            stageFilters.length > 0 || openMenu === "filter"
              ? "border-[#c9bfff] bg-[#f7f5ff] text-[#6557c9]"
              : "border-[#e2e3e6] bg-white text-[#77797d] hover:bg-[#f8f8f8]",
          ].join(" ")} style={{ borderRadius: 7 }}>
            <Filter className="h-[13px] w-[13px]" strokeWidth={1.8} />
            Filter
            {stageFilters.length > 0 ? (
              <span className="flex h-[17px] min-w-[17px] items-center justify-center bg-[#8677ff] px-[4px] text-[10px] font-[600] text-white" style={{ borderRadius: 5 }}>
                {stageFilters.length}
              </span>
            ) : null}
          </button>

          {openMenu === "filter" ? (
            <div className="absolute left-0 top-[35px] z-50 w-[235px] border border-black/[0.08] bg-white p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]" style={{ borderRadius: 10 }}>
              <div className="flex items-center justify-between px-[7px] py-[5px]">
                <span className="text-[12px] font-[550] text-[#8a8c90]">Stage</span>
                {stageFilters.length > 0 ? <button type="button" onClick={() => setStageFilters([])} className="text-[12px] font-[500] text-[#7464df]">Clear</button> : null}
              </div>
              {STAGE_ORDER.map((stage) => (
                <button key={stage} type="button" onClick={() => toggleStageFilter(stage)} className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
                  <span className={[
                    "flex h-[16px] w-[16px] items-center justify-center border",
                    stageFilters.includes(stage)
                      ? "border-[#8677ff] bg-[#8677ff] text-white"
                      : "border-[#d9dade] bg-white text-transparent",
                  ].join(" ")} style={{ borderRadius: 5 }}>
                    <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                  </span>
                  {stage}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white">
        <div
          ref={tableScrollRef}
          onScroll={syncStickyFooter}
          className="h-full w-full overflow-auto bg-white"
          style={{ paddingBottom: 36 }}
        >
          <table
            className="table-fixed border-separate border-spacing-0 text-[13px]"
            style={{ width: totalTableWidth, minWidth: "100%" }}
          >
            <colgroup>
              {columnOrder.map((column) => (
                <col key={column} style={{ width: columnWidths[column] }} />
              ))}
              <col style={{ width: 320 }} />
            </colgroup>
            <thead className="sticky top-0 z-40 bg-white">
              <tr>
                {columnOrder.map((column) => (
                  <HeaderCell
                    key={column}
                    column={column}
                    icon={column === "deal" ? (
                      <Checkbox checked={allVisibleSelected} indeterminate={someVisibleSelected} label="Select all deals" onChange={toggleAllVisible} />
                    ) : columnDefinitions[column].icon}
                    label={columnDefinitions[column].label}
                    dragging={draggedColumn === column}
                    dragOverSide={columnDropTarget?.column === column ? columnDropTarget.side : null}
                    onDragStart={handleColumnDragStart}
                    onDragEnd={() => { setDraggedColumn(null); setColumnDropTarget(null); }}
                    onDragOver={handleColumnDragOver}
                    onDrop={handleColumnDrop}
                    onResize={resizeColumn}
                    onReset={resetColumn}
                  />
                ))}
                <th className="h-[40px] border-b border-[#ececef] bg-white" />
              </tr>
            </thead>
            <tbody>
              {visibleDeals.map((deal) => {
                const selected = selectedIds.has(deal.id);
                return (
                  <tr key={deal.id} className="group">
                    {columnOrder.map((column) => renderDealCell(deal, column, selected))}
                    <td className={`h-[44px] border-b border-[#ececef] ${selected ? "bg-[#f2f0ff]" : "bg-white"}`} />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-white" aria-label="Table calculations">
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${columnOrder.map((column) => `${columnWidths[column]}px`).join(" ")} 320px`,
            }}
          >
            {columnOrder.map((column) => (
              <div
                key={column}
                className={[
                  "h-[36px] border-r border-[#ececef] bg-white",
                  column === "deal" ? "" : "flex items-center justify-center px-[10px] text-center text-[13px] text-[#8a8c90]",
                ].join(" ")}
              >
                {column === "deal" ? null : "+ Add calculation"}
              </div>
            ))}
            <div className="h-[36px] bg-white" />
          </div>
          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-white px-[10px] text-right text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.deal }}
          >
            {visibleDeals.length} count
          </div>
        </div>
      </div>

      {selectedIds.size > 0 ? (
        <div className="absolute bottom-[54px] left-1/2 z-50 flex -translate-x-1/2 items-center gap-[8px] border border-black/[0.08] bg-white px-[10px] py-[7px] shadow-[0_12px_34px_rgba(28,40,64,0.18)]" style={{ borderRadius: 10 }}>
          <span className="text-[13px] font-[550] text-[#303236]">{selectedIds.size} selected</span>
          <span className="h-[18px] w-px bg-[#e4e5e7]" />
          <button type="button" className="inline-flex h-[28px] items-center gap-[5px] px-[8px] text-[13px] text-[#4e5054] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
            <Workflow className="h-[13px] w-[13px]" /> Change stage
          </button>
          <button type="button" onClick={() => setSelectedIds(new Set())} aria-label="Clear selection" className="flex h-[28px] w-[28px] items-center justify-center text-[#77797d] hover:bg-[#f6f7f7]" style={{ borderRadius: 7 }}>
            <X className="h-[14px] w-[14px]" />
          </button>
        </div>
      ) : null}
    </main>
  );
}