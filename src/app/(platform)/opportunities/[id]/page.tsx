"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  BadgeDollarSign,
  Building2,
  Check,
  ChevronDown,
  CircleHelp,
  Download,
  Filter,
  GripVertical,
  Linkedin,
  MessageCircle,
  MoreHorizontal,
  Plus,
  Search,
  Settings2,
  Sparkles,
  UsersRound,
  WalletCards,
  X,
} from "lucide-react";

type OpportunityStatus = "pending" | "approved" | "dismissed";

type Company = {
  id: string;
  name: string;
  domain: string;
  industry: string[];
  lastInteraction: string;
  revenue: string;
  headcount: string;
  lastFunding: string;
  linkedin: string;
  whyFit: string;
  status?: OpportunityStatus;
};

type ColumnKey =
  | "company"
  | "whyFit"
  | "industry"
  | "lastInteraction"
  | "revenue"
  | "headcount"
  | "lastFunding"
  | "linkedin"
  | "website";

type EditingCell = {
  id: string;
  field: Exclude<keyof Company, "id" | "industry"> | "industry";
} | null;

const STORAGE_KEY = "bantico:opportunities:potential-customers:v3";
const COLUMN_WIDTHS_KEY = "bantico:accounts:lightfield:column-widths:v2";
const COLUMN_ORDER_KEY = "bantico:accounts:lightfield:column-order:v2";

const DEFAULT_COLUMN_ORDER: ColumnKey[] = [
  "company",
  "whyFit",
  "industry",
  "lastInteraction",
  "revenue",
  "headcount",
  "lastFunding",
  "linkedin",
  "website",
];

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  company: 250,
  whyFit: 360,
  industry: 320,
  lastInteraction: 175,
  revenue: 170,
  headcount: 160,
  lastFunding: 170,
  linkedin: 190,
  website: 200,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  company: 190,
  whyFit: 260,
  industry: 230,
  lastInteraction: 145,
  revenue: 130,
  headcount: 130,
  lastFunding: 135,
  linkedin: 150,
  website: 150,
};

const INITIAL_COMPANIES: Company[] = [
  {
    id: "company-001",
    name: "Clay",
    domain: "clay.com",
    industry: ["Software", "Sales Intelligence"],
    lastInteraction: "2d ago",
    revenue: "$10M to $50M",
    headcount: "101–250",
    lastFunding: "Series C",
    linkedin: "clay-hq",
    whyFit: "Clay is a strong fit because it sells data enrichment and prospecting software to B2B sales teams—the same teams that need to research companies before adding them to a CRM.",
  },
  {
    id: "company-002",
    name: "Apollo",
    domain: "apollo.io",
    industry: ["Software", "Sales Technology"],
    lastInteraction: "5d ago",
    revenue: "$100M to $500M",
    headcount: "1001–5000",
    lastFunding: "Series D",
    linkedin: "apolloio",
    whyFit: "Apollo is a fit because its customers run outbound sales workflows and repeatedly research, qualify, and prioritize prospects before outreach.",
  },
  {
    id: "company-003",
    name: "Lemlist",
    domain: "lemlist.com",
    industry: ["Software", "Sales Automation"],
    lastInteraction: "1w ago",
    revenue: "$10M to $50M",
    headcount: "101–250",
    lastFunding: "Bootstrapped",
    linkedin: "lemlist",
    whyFit: "Lemlist is a fit because it serves outbound teams that need a reliable list of qualified companies and decision-makers before launching campaigns.",
  },
  {
    id: "company-004",
    name: "Instantly",
    domain: "instantly.ai",
    industry: ["Software", "Email Outreach"],
    lastInteraction: "No interactions",
    revenue: "$10M to $50M",
    headcount: "51–100",
    lastFunding: "Undisclosed",
    linkedin: "instantly-ai",
    whyFit: "Instantly is a fit because its users send high-volume outbound campaigns and need better company research so they do not waste outreach on weak prospects.",
  },
  {
    id: "company-005",
    name: "Close",
    domain: "close.com",
    industry: ["Software", "CRM"],
    lastInteraction: "3d ago",
    revenue: "$10M to $50M",
    headcount: "101–250",
    lastFunding: "Series A",
    linkedin: "close",
    whyFit: "Close is a fit because its customers already use a CRM, but still need a research layer to decide which companies are worth creating as records.",
  },
  {
    id: "company-006",
    name: "Salesforge",
    domain: "salesforge.ai",
    industry: ["Software", "Artificial Intelligence"],
    lastInteraction: "No interactions",
    revenue: "$1M to $10M",
    headcount: "11–50",
    lastFunding: "Seed",
    linkedin: "salesforge-ai",
    whyFit: "Salesforge is a fit because it automates outbound sales, making accurate prospect qualification and company research especially valuable before messages are sent.",
  },
  {
    id: "company-007",
    name: "Smartlead",
    domain: "smartlead.ai",
    industry: ["Software", "Email Outreach"],
    lastInteraction: "No interactions",
    revenue: "$10M to $50M",
    headcount: "51–100",
    lastFunding: "Undisclosed",
    linkedin: "smartlead-ai",
    whyFit: "Smartlead is a fit because its customers need researched and relevant companies before they start cold-email campaigns.",
  },
  {
    id: "company-008",
    name: "Common Room",
    domain: "commonroom.io",
    industry: ["Software", "Customer Intelligence"],
    lastInteraction: "6d ago",
    revenue: "$10M to $50M",
    headcount: "101–250",
    lastFunding: "Series B",
    linkedin: "common-room-hq",
    whyFit: "Common Room is a fit because it helps revenue teams identify high-intent accounts, which closely matches Bantico’s opportunity-discovery workflow.",
  },
  {
    id: "company-009",
    name: "Unify",
    domain: "unifygtm.com",
    industry: ["Software", "Go-to-market"],
    lastInteraction: "No interactions",
    revenue: "$1M to $10M",
    headcount: "51–100",
    lastFunding: "Series A",
    linkedin: "unifygtm",
    whyFit: "Unify is a fit because it uses go-to-market signals to identify accounts before outreach, similar to Bantico’s research-first approach.",
  },
  {
    id: "company-010",
    name: "Warmly",
    domain: "warmly.ai",
    industry: ["Software", "Buyer Intent"],
    lastInteraction: "4d ago",
    revenue: "$1M to $10M",
    headcount: "51–100",
    lastFunding: "Series A",
    linkedin: "warmly",
    whyFit: "Warmly is a fit because it helps sales teams identify active buyers and prioritize who should be contacted first.",
  },
  {
    id: "company-011",
    name: "UserGems",
    domain: "usergems.com",
    industry: ["Software", "Sales Intelligence"],
    lastInteraction: "2d ago",
    revenue: "$10M to $50M",
    headcount: "51–100",
    lastFunding: "Series B",
    linkedin: "usergems",
    whyFit: "UserGems is a fit because it uses account and people signals to surface prospects that are more likely to convert.",
  },
  {
    id: "company-012",
    name: "Amplemarket",
    domain: "amplemarket.com",
    industry: ["Software", "Sales Automation"],
    lastInteraction: "1w ago",
    revenue: "$10M to $50M",
    headcount: "101–250",
    lastFunding: "Series B",
    linkedin: "amplemarket",
    whyFit: "Amplemarket is a fit because it combines prospect discovery, qualification, and outbound execution for B2B sales teams.",
  },
];

const INDUSTRY_OPTIONS = Array.from(
  new Set(INITIAL_COMPANIES.flatMap((company) => company.industry)),
).sort();

function companyLogoUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${encodeURIComponent(
    domain,
  )}/w/128/h/128?c=1idHhyM4UatCQKFblcg`;
}


function getDefaultWhyFit(company: Pick<Company, "name" | "industry">) {
  const industry = company.industry.filter(Boolean).join(" and ").toLowerCase();
  return `Matches the opportunity criteria based on its ${industry || "company"} profile and likely sales workflow.`;
}

function loadCompanies(): Company[] {
  if (typeof window === "undefined") return INITIAL_COMPANIES;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_COMPANIES;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed.length) return INITIAL_COMPANIES;

    return parsed.map((company: Company) => {
      const defaultCompany = INITIAL_COMPANIES.find(
        (item) => item.id === company.id || item.domain === company.domain,
      );

      return {
        ...company,
        whyFit:
          company.whyFit?.trim() ||
          defaultCompany?.whyFit ||
          getDefaultWhyFit(company),
      };
    });
  } catch {
    return INITIAL_COMPANIES;
  }
}

function loadColumnWidths() {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;
  try {
    const raw = window.localStorage.getItem(COLUMN_WIDTHS_KEY);
    return raw
      ? { ...DEFAULT_COLUMN_WIDTHS, ...JSON.parse(raw) }
      : DEFAULT_COLUMN_WIDTHS;
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}

function loadColumnOrder(): ColumnKey[] {
  if (typeof window === "undefined") return DEFAULT_COLUMN_ORDER;
  try {
    const raw = window.localStorage.getItem(COLUMN_ORDER_KEY);
    if (!raw) return DEFAULT_COLUMN_ORDER;
    const parsed = JSON.parse(raw) as ColumnKey[];
    const valid = parsed.filter((key) => DEFAULT_COLUMN_ORDER.includes(key));
    if (
      valid.length !== DEFAULT_COLUMN_ORDER.length ||
      new Set(valid).size !== DEFAULT_COLUMN_ORDER.length
    ) {
      return DEFAULT_COLUMN_ORDER;
    }
    return valid[0] === "company"
      ? valid
      : ["company", ...valid.filter((key) => key !== "company")];
  } catch {
    return DEFAULT_COLUMN_ORDER;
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
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#8677ff] bg-[#8677ff] text-white"
          : "border-[#d9dade] bg-white text-transparent hover:border-[#b7b9bd]",
      ].join(" ")}
      style={{ borderRadius: 4 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[8px] bg-white" />
      ) : (
        <Check className="h-[10px] w-[10px]" strokeWidth={2.6} />
      )}
    </button>
  );
}

function CompanyLogo({ company }: { company: Company }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [company.domain]);

  return (
    <span
      className="flex h-[20px] w-[20px] shrink-0 items-center justify-center overflow-hidden border border-[#e2e3e6] bg-white text-[8px] font-[600] text-[#686a6e]"
      style={{ borderRadius: 5 }}
    >
      {!failed ? (
        <img
          src={companyLogoUrl(company.domain)}
          alt=""
          className="h-full w-full object-contain"
          onError={() => setFailed(true)}
        />
      ) : (
        company.name.slice(0, 2).toUpperCase()
      )}
    </span>
  );
}

function NeutralPill({ children }: { children: React.ReactNode }) {
  return (
    <span
      className="inline-flex h-[24px] max-w-full items-center truncate bg-white px-[8px] text-[12px] font-[400] leading-none text-[#303236]"
      style={{ borderRadius: 6 }}
    >
      {children}
    </span>
  );
}

function IndustryPill({
  label,
  index,
}: {
  label: string;
  index: number;
}) {
  const styles = [
    "bg-[#f3f7fc] text-[#365f89]",
    "bg-[#fbf5ec] text-[#875d28]",
    "bg-[#f1f8f0] text-[#3f7140]",
  ];
  return (
    <span
      className={`inline-flex h-[24px] items-center px-[8px] text-[12px] font-[400] leading-none ${styles[index % styles.length]}`}
      style={{ borderRadius: 6 }}
    >
      {label}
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
  const lastX = useRef(0);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${column} column`}
      className="group/resize absolute inset-y-0 -right-[4px] z-[60] w-[8px] cursor-col-resize touch-none"
      onPointerDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        lastX.current = event.clientX;
        const move = (moveEvent: PointerEvent) => {
          const delta = moveEvent.clientX - lastX.current;
          lastX.current = moveEvent.clientX;
          onResize(column, delta);
        };
        const up = () => {
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          window.removeEventListener("pointermove", move);
          window.removeEventListener("pointerup", up);
        };
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        window.addEventListener("pointermove", move);
        window.addEventListener("pointerup", up);
      }}
      onDoubleClick={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onReset(column);
      }}
    >
      <span className="absolute inset-y-0 left-[3px] w-px bg-transparent group-hover/resize:bg-[#9c91ff]" />
    </div>
  );
}

function HeaderCell({
  column,
  icon,
  label,
  onResize,
  onReset,
  dragging,
  dropSide,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
}: {
  column: ColumnKey;
  icon: React.ReactNode;
  label: string;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
  dragging: boolean;
  dropSide: "left" | "right" | null;
  onDragStart: (column: ColumnKey, event: React.DragEvent) => void;
  onDragOver: (column: ColumnKey, event: React.DragEvent) => void;
  onDrop: (column: ColumnKey, event: React.DragEvent) => void;
  onDragEnd: () => void;
}) {
  return (
    <th
      draggable
      onDragStart={(event) => onDragStart(column, event)}
      onDragOver={(event) => onDragOver(column, event)}
      onDrop={(event) => onDrop(column, event)}
      onDragEnd={onDragEnd}
      className={[
        "group/header relative h-[40px] select-none border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[13px] font-[450] text-[#77797d]",
        dragging ? "opacity-45" : "",
      ].join(" ")}
    >
      {dropSide ? (
        <span
          className={`pointer-events-none absolute inset-y-0 z-50 w-[2px] bg-[#8677ff] ${
            dropSide === "left" ? "left-0" : "right-0"
          }`}
        />
      ) : null}
      <div className="flex min-w-0 items-center gap-[7px]">
        <GripVertical className="h-[13px] w-[13px] shrink-0 text-transparent group-hover/header:text-[#aaacb0]" />
        <span className="shrink-0 text-[#929498]">{icon}</span>
        <span className="truncate">{label}</span>
        <MoreHorizontal className="ml-auto h-[13px] w-[13px] text-[#a1a3a7]" />
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

export default function OpportunityPage() {
  const [companies, setCompanies] = useState<Company[]>(INITIAL_COMPANIES);
  const [hydrated, setHydrated] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [sortAscending, setSortAscending] = useState(true);
  const [industryFilters, setIndustryFilters] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState<"view" | "filter" | "import" | null>(
    null,
  );
  const [showNewCompanyModal, setShowNewCompanyModal] = useState(false);
  const [newCompanyName, setNewCompanyName] = useState("");
  const [newWebsite, setNewWebsite] = useState("");
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [columnOrder, setColumnOrder] =
    useState<ColumnKey[]>(DEFAULT_COLUMN_ORDER);
  const [draggedColumn, setDraggedColumn] = useState<ColumnKey | null>(null);
  const [dropTarget, setDropTarget] = useState<{
    column: ColumnKey;
    side: "left" | "right";
  } | null>(null);

  useEffect(() => {
    setCompanies(loadCompanies());
    setColumnWidths(loadColumnWidths());
    setColumnOrder(loadColumnOrder());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(companies));
  }, [companies, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_WIDTHS_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(COLUMN_ORDER_KEY, JSON.stringify(columnOrder));
  }, [columnOrder, hydrated]);

  const rows = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    const filtered = companies.filter((company) => {
      const matchesQuery =
        !normalized ||
        company.name.toLowerCase().includes(normalized) ||
        company.domain.toLowerCase().includes(normalized) ||
        company.industry.some((item) =>
          item.toLowerCase().includes(normalized),
        );
      const matchesIndustry =
        industryFilters.length === 0 ||
        company.industry.some((item) => industryFilters.includes(item));
      return matchesQuery && matchesIndustry;
    });

    return [...filtered].sort((a, b) =>
      sortAscending
        ? a.name.localeCompare(b.name)
        : b.name.localeCompare(a.name),
    );
  }, [companies, query, industryFilters, sortAscending]);

  const allSelected =
    rows.length > 0 && rows.every((company) => selectedIds.has(company.id));
  const someSelected =
    !allSelected && rows.some((company) => selectedIds.has(company.id));

  const ACTION_COLUMN_WIDTH = 72;
  const totalWidth =
    ACTION_COLUMN_WIDTH +
    columnOrder.reduce((sum, key) => sum + columnWidths[key], 0) +
    260;

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (allSelected) rows.forEach((company) => next.delete(company.id));
      else rows.forEach((company) => next.add(company.id));
      return next;
    });
  }

  function setOpportunityStatus(id: string, status: OpportunityStatus) {
    setCompanies((current) =>
      current.map((company) =>
        company.id === id ? { ...company, status } : company,
      ),
    );
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(720, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function handleDragStart(column: ColumnKey, event: React.DragEvent) {
    if (column === "company") {
      event.preventDefault();
      return;
    }
    setDraggedColumn(column);
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", column);
  }

  function handleDragOver(column: ColumnKey, event: React.DragEvent) {
    if (!draggedColumn || column === "company") return;
    event.preventDefault();
    const rect = event.currentTarget.getBoundingClientRect();
    const side =
      event.clientX < rect.left + rect.width / 2 ? "left" : "right";
    setDropTarget({ column, side });
  }

  function handleDrop(column: ColumnKey, event: React.DragEvent) {
    event.preventDefault();
    if (!draggedColumn || column === "company") return;
    const rect = event.currentTarget.getBoundingClientRect();
    const side =
      event.clientX < rect.left + rect.width / 2 ? "left" : "right";

    setColumnOrder((current) => {
      const without = current.filter((key) => key !== draggedColumn);
      const targetIndex = without.indexOf(column);
      const next = [...without];
      next.splice(side === "right" ? targetIndex + 1 : targetIndex, 0, draggedColumn);
      return next;
    });
    setDraggedColumn(null);
    setDropTarget(null);
  }

  function resetColumns() {
    setColumnOrder(DEFAULT_COLUMN_ORDER);
    setColumnWidths(DEFAULT_COLUMN_WIDTHS);
  }

  function createCompany() {
    const name = newCompanyName.trim();
    if (!name) return;
    const domain = newWebsite
      .trim()
      .replace(/^https?:\/\//, "")
      .replace(/\/$/, "");

    setCompanies((current) => [
      {
        id: `company-${Date.now()}`,
        name,
        domain,
        industry: [],
        lastInteraction: "No interactions",
        revenue: "Undisclosed",
        headcount: "Unknown",
        lastFunding: "Undisclosed",
        linkedin: "",
        whyFit: "Manually added opportunity. Add why Bantico thinks this company is a fit.",
      },
      ...current,
    ]);
    setNewCompanyName("");
    setNewWebsite("");
    setShowNewCompanyModal(false);
  }

  const definitions: Record<
    Exclude<ColumnKey, "company">,
    { icon: React.ReactNode; label: string }
  > = {
    whyFit: {
      icon: <Sparkles className="h-[14px] w-[14px]" />,
      label: "Why Bantico thinks they might be a fit",
    },
    industry: {
      icon: <WalletCards className="h-[14px] w-[14px]" />,
      label: "Industry",
    },
    lastInteraction: {
      icon: <MessageCircle className="h-[14px] w-[14px]" />,
      label: "Last interaction",
    },
    revenue: {
      icon: <BadgeDollarSign className="h-[14px] w-[14px]" />,
      label: "Revenue",
    },
    headcount: {
      icon: <UsersRound className="h-[14px] w-[14px]" />,
      label: "Headcount",
    },
    lastFunding: {
      icon: <Building2 className="h-[14px] w-[14px]" />,
      label: "Last funding",
    },
    linkedin: {
      icon: <Linkedin className="h-[14px] w-[14px]" />,
      label: "LinkedIn",
    },
    website: {
      icon: <Building2 className="h-[14px] w-[14px]" />,
      label: "Website",
    },
  };

  function renderCell(company: Company, column: Exclude<ColumnKey, "company">) {
    const base =
      "h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] align-middle";

    if (column === "whyFit") {
      const reason =
        company.whyFit?.trim() ||
        INITIAL_COMPANIES.find(
          (item) => item.id === company.id || item.domain === company.domain,
        )?.whyFit ||
        getDefaultWhyFit(company);

      return (
        <td key={column} className={base}>
          <span
            className="block truncate text-[13px] text-[#4e5054]"
            title={reason}
          >
            {reason}
          </span>
        </td>
      );
    }

    if (column === "industry") {
      return (
        <td key={column} className={base}>
          <div className="flex min-w-0 items-center gap-[5px] overflow-hidden">
            {company.industry.length ? (
              company.industry.map((item, index) => (
                <IndustryPill key={item} label={item} index={index} />
              ))
            ) : (
              <span className="text-[13px] text-[#a1a3a7]">—</span>
            )}
          </div>
        </td>
      );
    }

    if (column === "lastInteraction") {
      const hasInteraction =
        company.lastInteraction &&
        company.lastInteraction !== "No interactions";

      return (
        <td key={column} className={base}>
          <span
            className={`truncate text-[13px] ${
              hasInteraction ? "text-[#303236]" : "text-[#a1a3a7]"
            }`}
          >
            {hasInteraction ? company.lastInteraction : "No interactions"}
          </span>
        </td>
      );
    }

    if (column === "revenue") {
      return (
        <td key={column} className={base}>
          <NeutralPill>{company.revenue || "Undisclosed"}</NeutralPill>
        </td>
      );
    }

    if (column === "headcount") {
      return (
        <td key={column} className={base}>
          <NeutralPill>{company.headcount || "Undisclosed"}</NeutralPill>
        </td>
      );
    }

    if (column === "lastFunding") {
      return (
        <td key={column} className={base}>
          <NeutralPill>{company.lastFunding || "Undisclosed"}</NeutralPill>
        </td>
      );
    }

    if (column === "linkedin") {
      return (
        <td key={column} className={base}>
          {company.linkedin ? (
            <a
              href={`https://www.linkedin.com/company/${company.linkedin}`}
              target="_blank"
              rel="noreferrer"
              className="truncate text-[13px] text-[#303236] underline decoration-[#b8b9bc] underline-offset-[3px]"
            >
              {company.linkedin}
            </a>
          ) : (
            <span className="text-[13px] text-[#a1a3a7]">—</span>
          )}
        </td>
      );
    }

    return (
      <td key={column} className={base}>
        {company.domain ? (
          <a
            href={`https://${company.domain}`}
            target="_blank"
            rel="noreferrer"
            className="truncate text-[13px] text-[#303236]"
          >
            {company.domain}
          </a>
        ) : (
          <span className="text-[13px] text-[#a1a3a7]">—</span>
        )}
      </td>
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
            className="flex h-[20px] w-[20px] items-center justify-center bg-[#e7f8ef] text-[#159765]"
            style={{ borderRadius: 6 }}
          >
            <Building2 className="h-[13px] w-[13px]" />
          </span>
          <h1 className="truncate text-[13px] font-[550] text-[#26272a]">
            Companies
          </h1>
        </div>

        <div className="flex items-center gap-[4px]">
          <span
            className="mr-[4px] flex h-[20px] w-[20px] items-center justify-center bg-[#8677ff] text-[11px] font-[600] text-white"
            style={{ borderRadius: 999 }}
          >
            E
          </span>
          <button className="h-[28px] px-[8px] text-[13px] text-[#4d4f53] hover:bg-black/[0.04]">
            Share
          </button>
          <button className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]">
            <MessageCircle className="h-[14px] w-[14px]" />
          </button>
          <button className="flex h-[28px] w-[28px] items-center justify-center text-[#67696d] hover:bg-black/[0.04]">
            <CircleHelp className="h-[14px] w-[14px]" />
          </button>
          <button
            className="ml-[3px] inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-white px-[9px] text-[13px] font-[550] text-[#26272a] hover:bg-[#f8f8f8]"
            style={{ borderRadius: 8 }}
          >
            <Sparkles className="h-[14px] w-[14px]" />
            Ask Bantico
          </button>
        </div>
      </header>

      <div className="flex h-[52px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[10px]">
        <div className="flex items-center gap-[7px]">
          <button
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#e1e2e5] bg-white px-[9px] text-[13px] font-[500] text-[#3f4145]"
            style={{ borderRadius: 7 }}
          >
            <Building2 className="h-[14px] w-[14px] text-[#7d7f83]" />
            All opportunities
            <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
          </button>

          <div
            className="relative"
            onClick={(event) => event.stopPropagation()}
          >
            <button
              onClick={() =>
                setOpenMenu((current) => (current === "view" ? null : "view"))
              }
              className="inline-flex h-[30px] items-center gap-[6px] border border-[#e1e2e5] bg-white px-[9px] text-[13px] font-[500] text-[#3f4145]"
              style={{ borderRadius: 7 }}
            >
              <Settings2 className="h-[14px] w-[14px]" />
              View settings
              <ChevronDown className="h-[13px] w-[13px]" />
            </button>
            {openMenu === "view" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-white p-[6px] shadow-[0_10px_28px_rgba(28,40,64,0.14)]"
                style={{ borderRadius: 9 }}
              >
                <button
                  onClick={resetColumns}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]"
                  style={{ borderRadius: 7 }}
                >
                  Reset columns
                </button>
                <button
                  onClick={() => {
                    setCompanies(INITIAL_COMPANIES);
                    setSelectedIds(new Set());
                  }}
                  className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]"
                  style={{ borderRadius: 7 }}
                >
                  Reset accounts
                </button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-[7px]">
          <button
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#e1e2e5] bg-white px-[9px] text-[13px] font-[500] text-[#3f4145]"
            style={{ borderRadius: 7 }}
          >
            <Download className="h-[14px] w-[14px]" />
            Import / Export
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
          <button
            onClick={() => setShowNewCompanyModal(true)}
            className="inline-flex h-[30px] items-center gap-[6px] bg-[#8677ff] px-[10px] text-[13px] font-[550] text-white hover:bg-[#7969f2]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" />
            New opportunity
          </button>
        </div>
      </div>

      <div className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[10px]">
        <div className="flex items-center gap-[7px]">
          <button
            onClick={() => setSortAscending((value) => !value)}
            className="inline-flex h-[28px] items-center gap-[5px] border border-[#e2e3e6] bg-white px-[8px] text-[13px] text-[#4e5054]"
            style={{ borderRadius: 7 }}
          >
            <ArrowDownUp className="h-[13px] w-[13px] text-[#8a8c90]" />
            <span className="text-[#74767a]">Sorted by</span>
            <span className="font-[500] text-[#303236]">Account</span>
            <span className="text-[11px] text-[#8a8c90]">
              {sortAscending ? "↑" : "↓"}
            </span>
          </button>

          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              onClick={() =>
                setOpenMenu((current) =>
                  current === "filter" ? null : "filter",
                )
              }
              className="inline-flex h-[28px] items-center gap-[5px] border border-[#e2e3e6] bg-white px-[8px] text-[13px] text-[#77797d]"
              style={{ borderRadius: 7 }}
            >
              <Filter className="h-[13px] w-[13px]" />
              Filter
              {industryFilters.length ? (
                <span
                  className="flex h-[17px] min-w-[17px] items-center justify-center bg-[#8677ff] px-[4px] text-[10px] font-[600] text-white"
                  style={{ borderRadius: 5 }}
                >
                  {industryFilters.length}
                </span>
              ) : null}
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[250px] border border-black/[0.08] bg-white p-[6px] shadow-[0_10px_28px_rgba(28,40,64,0.14)]"
                style={{ borderRadius: 9 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Industry
                  </span>
                  {industryFilters.length ? (
                    <button
                      onClick={() => setIndustryFilters([])}
                      className="text-[12px] font-[500] text-[#7869e8]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
                {INDUSTRY_OPTIONS.map((industry) => (
                  <button
                    key={industry}
                    onClick={() =>
                      setIndustryFilters((current) =>
                        current.includes(industry)
                          ? current.filter((item) => item !== industry)
                          : [...current, industry],
                      )
                    }
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-[#f6f7f7]"
                    style={{ borderRadius: 7 }}
                  >
                    <Checkbox
                      checked={industryFilters.includes(industry)}
                      label={`Filter by ${industry}`}
                      onChange={() => {}}
                    />
                    {industry}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>

        <div
          className="flex h-[28px] w-[240px] items-center gap-[7px] border border-[#e2e3e6] bg-white px-[8px]"
          style={{ borderRadius: 7 }}
        >
          <Search className="h-[13px] w-[13px] text-[#929498]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find in view"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a1a3a7]"
          />
          {query ? (
            <button onClick={() => setQuery("")}>
              <X className="h-[13px] w-[13px] text-[#929498]" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white">
        <div className="h-full w-full overflow-auto bg-white pb-[36px]">
          <table
            className="table-fixed border-separate border-spacing-0 text-[13px]"
            style={{ width: totalWidth, minWidth: "100%" }}
          >
            <colgroup>
              <col style={{ width: ACTION_COLUMN_WIDTH }} />
              {columnOrder.map((column) => (
                <col key={column} style={{ width: columnWidths[column] }} />
              ))}
              <col style={{ width: 260 }} />
            </colgroup>

            <thead className="sticky top-0 z-40 bg-white">
              <tr>
                <th
                  aria-label="Review opportunity"
                  className="sticky left-0 z-[60] h-[40px] border-b border-r border-[#ececef] bg-white"
                />
                {columnOrder.map((column) => {
                  if (column === "company") {
                    return (
                      <th
                        key={column}
                        className="sticky left-[72px] z-50 h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[13px] font-[450] text-[#77797d]"
                      >
                        <div className="flex items-center gap-[9px]">
                          <Checkbox
                            checked={allSelected}
                            indeterminate={someSelected}
                            label="Select all accounts"
                            onChange={toggleAll}
                          />
                          <Building2 className="h-[14px] w-[14px] text-[#929498]" />
                          <span className="truncate">Company</span>
                          <MoreHorizontal className="ml-auto h-[13px] w-[13px] text-[#a1a3a7]" />
                        </div>
                        <ResizeHandle
                          column="company"
                          onResize={resizeColumn}
                          onReset={resetColumn}
                        />
                      </th>
                    );
                  }

                  const definition = definitions[column];
                  return (
                    <HeaderCell
                      key={column}
                      column={column}
                      icon={definition.icon}
                      label={definition.label}
                      onResize={resizeColumn}
                      onReset={resetColumn}
                      dragging={draggedColumn === column}
                      dropSide={
                        dropTarget?.column === column ? dropTarget.side : null
                      }
                      onDragStart={handleDragStart}
                      onDragOver={handleDragOver}
                      onDrop={handleDrop}
                      onDragEnd={() => {
                        setDraggedColumn(null);
                        setDropTarget(null);
                      }}
                    />
                  );
                })}
                <th className="h-[40px] border-b border-[#ececef] bg-white" />
              </tr>
            </thead>

            <tbody>
              {rows.map((company) => {
                const selected = selectedIds.has(company.id);
                return (
                  <tr key={company.id}>
                    <td className="sticky left-0 z-30 h-[40px] border-b border-r border-[#ececef] bg-white px-[7px]">
                      <div className="flex h-full items-center justify-center gap-[5px]">
                        <button
                          type="button"
                          title="Dismiss"
                          aria-label={`Dismiss ${company.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpportunityStatus(company.id, "dismissed");
                          }}
                          className={[
                            "flex h-[24px] w-[24px] items-center justify-center transition-colors",
                            company.status === "dismissed"
                              ? "bg-[#fff0ee] text-[#c64b42]"
                              : "bg-white text-[#8a8c90] hover:bg-[#fff7f6] hover:text-[#c64b42]",
                          ].join(" ")}
                          style={{ borderRadius: 6 }}
                        >
                          <X className="h-[13px] w-[13px]" strokeWidth={2.2} />
                        </button>

                        <button
                          type="button"
                          title="Approve"
                          aria-label={`Approve ${company.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpportunityStatus(company.id, "approved");
                          }}
                          className={[
                            "flex h-[24px] w-[24px] items-center justify-center transition-colors",
                            company.status === "approved"
                              ? "bg-[#edf9f1] text-[#159765]"
                              : "bg-white text-[#8a8c90] hover:bg-[#f4fbf6] hover:text-[#159765]",
                          ].join(" ")}
                          style={{ borderRadius: 6 }}
                        >
                          <Check className="h-[13px] w-[13px]" strokeWidth={2.2} />
                        </button>
                      </div>
                    </td>

                    {columnOrder.map((column) => {
                      if (column !== "company") return renderCell(company, column);
                      return (
                        <td
                          key={column}
                          className={[
                            "sticky left-[72px] z-20 h-[40px] border-b border-r border-[#ececef] px-[10px]",
                            selected ? "bg-[#f3f1ff]" : "bg-white",
                          ].join(" ")}
                        >
                          <div className="flex min-w-0 items-center gap-[9px]">
                            <Checkbox
                              checked={selected}
                              label={`Select account ${company.name}`}
                              onChange={() => toggleRow(company.id)}
                            />
                            <CompanyLogo company={company} />
                            <button
                              className="min-w-0 flex-1 truncate text-left text-[13px] font-[500] text-[#303236] underline decoration-[#d9dade] underline-offset-[3px]"
                              title={company.name}
                            >
                              {company.name}
                            </button>
                          </div>
                        </td>
                      );
                    })}
                    <td className="h-[40px] border-b border-[#ececef] bg-white" />
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-50 flex h-[36px] border-t border-[#ececef] bg-white">
          <div
            className="h-[36px] shrink-0 border-r border-[#ececef] bg-white"
            style={{ width: ACTION_COLUMN_WIDTH }}
          />
          <div
            className="flex h-[36px] items-center justify-end border-r border-[#ececef] px-[10px] text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.company }}
          >
            {rows.length} count
          </div>
          {columnOrder.slice(1).map((column) => (
            <div
              key={column}
              className="flex h-[36px] items-center justify-center border-r border-[#ececef] text-[13px] text-[#a1a3a7]"
              style={{ width: columnWidths[column] }}
            >
              + Add calculation
            </div>
          ))}
        </div>
      </div>

      {selectedIds.size > 0 ? (
        <div
          className="absolute bottom-[54px] left-1/2 z-[70] flex -translate-x-1/2 items-center gap-[6px] border border-black/[0.08] bg-white px-[8px] py-[6px] shadow-[0_10px_30px_rgba(28,40,64,0.15)]"
          style={{ borderRadius: 10 }}
        >
          <span className="px-[4px] text-[13px] font-[550] text-[#303236]">
            {selectedIds.size} selected
          </span>
          <button
            className="h-[28px] border border-[#e2e3e6] bg-white px-[9px] text-[13px] text-[#303236]"
            style={{ borderRadius: 7 }}
          >
            Add to list
          </button>
          <button
            className="h-[28px] border border-[#e2e3e6] bg-white px-[9px] text-[13px] text-[#303236]"
            style={{ borderRadius: 7 }}
          >
            Export
          </button>
          <button
            onClick={() => setSelectedIds(new Set())}
            className="flex h-[28px] w-[28px] items-center justify-center text-[#77797d]"
          >
            <X className="h-[14px] w-[14px]" />
          </button>
        </div>
      ) : null}

      {showNewCompanyModal ? (
        <div
          className="absolute inset-0 z-[100] flex items-center justify-center bg-black/[0.18]"
          onClick={() => setShowNewCompanyModal(false)}
        >
          <div
            className="w-[460px] border border-black/[0.08] bg-white p-[14px] shadow-[0_18px_55px_rgba(28,40,64,0.18)]"
            style={{ borderRadius: 12 }}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-[14px] flex items-center justify-between">
              <div>
                <h2 className="text-[15px] font-[600] text-[#26272a]">
                  New account
                </h2>
                <p className="mt-[2px] text-[12px] text-[#8a8c90]">
                  Create an account record manually.
                </p>
              </div>
              <button
                onClick={() => setShowNewCompanyModal(false)}
                className="flex h-[28px] w-[28px] items-center justify-center text-[#77797d]"
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <label className="mb-[5px] block text-[12px] font-[500] text-[#626468]">
              Account name
            </label>
            <input
              autoFocus
              value={newCompanyName}
              onChange={(event) => setNewCompanyName(event.target.value)}
              className="mb-[12px] h-[36px] w-full border border-[#dfe0e3] px-[10px] text-[13px] outline-none focus:border-[#9c91ff]"
              style={{ borderRadius: 7 }}
              placeholder="Account name"
            />

            <label className="mb-[5px] block text-[12px] font-[500] text-[#626468]">
              Website
            </label>
            <input
              value={newWebsite}
              onChange={(event) => setNewWebsite(event.target.value)}
              className="h-[36px] w-full border border-[#dfe0e3] px-[10px] text-[13px] outline-none focus:border-[#9c91ff]"
              style={{ borderRadius: 7 }}
              placeholder="company.com"
            />

            <div className="mt-[16px] flex justify-end gap-[7px]">
              <button
                onClick={() => setShowNewCompanyModal(false)}
                className="h-[30px] border border-[#e1e2e5] bg-white px-[10px] text-[13px] text-[#4d4f53]"
                style={{ borderRadius: 7 }}
              >
                Cancel
              </button>
              <button
                onClick={createCompany}
                disabled={!newCompanyName.trim()}
                className="h-[30px] bg-[#8677ff] px-[11px] text-[13px] font-[550] text-white disabled:opacity-40"
                style={{ borderRadius: 7 }}
              >
                Create account
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}