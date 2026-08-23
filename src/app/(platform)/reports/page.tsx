"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  CalendarDays,
  Check,
  CircleHelp,
  Ellipsis,
  Grid2X2,
  Building2,
  ChevronDown,
  CircleUserRound,
  Download,
  Handshake,
  HelpCircle,
  History,
  Lightbulb,
  LineChart,
  List,
  Package,
  Plus,
  Search,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Star,
  TrendingUp,
  Users,
  X,
} from "lucide-react";
import { collection, onSnapshot } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";

type Dashboard = {
  id: string;
  name: string;
  description?: string;
  reportLabel?: string;
  createdAt: string;
  group: "Created today" | "Created this week";
  accent: "mint" | "orange";
  favorite?: boolean;
};

type SavedListSource = {
  id: string;
  label: string;
};

type ReportTypeKey =
  | "Insight"
  | "Historical values"
  | "Funnel"
  | "Time in stage"
  | "Stage changed";

function InsightReportIcon({
  className,
  strokeWidth = 1.7,
}: {
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 3.5V12h8.5" />
    </svg>
  );
}

function HistoricalValuesReportIcon({
  className,
  strokeWidth = 1.7,
}: {
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="5" width="12" height="10" rx="2.2" />
      <path d="M7 5V3.7h9.8A2.2 2.2 0 0 1 19 5.9v6.6" />
      <circle cx="16.8" cy="16.8" r="3.7" />
      <path d="M16.8 14.8v2.2l1.45 1" />
    </svg>
  );
}

function FunnelReportIcon({
  className,
  strokeWidth = 1.7,
}: {
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="m8 9 4 3-4 3V9Z" />
      <path d="m13 9 4 3-4 3" />
    </svg>
  );
}

function TimeInStageReportIcon({
  className,
  strokeWidth = 1.7,
}: {
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="6" width="2.8" height="12" rx="1.4" />
      <rect x="9" y="4" width="2.8" height="16" rx="1.4" />
      <rect x="14" y="7" width="2.8" height="6" rx="1.4" />
      <circle cx="17.6" cy="17.2" r="3.2" />
      <path d="M17.6 15.5v1.9l1.2.8" />
    </svg>
  );
}

function StageChangedReportIcon({
  className,
  strokeWidth = 1.7,
}: {
  className?: string;
  strokeWidth?: number;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="4" y="6" width="2.8" height="12" rx="1.4" />
      <rect x="9" y="4" width="2.8" height="16" rx="1.4" />
      <path d="M14 9h5.5" />
      <path d="m17.5 6.8 2.3 2.2-2.3 2.2" />
      <path d="M14 15h5.5" />
      <path d="m17.5 12.8 2.3 2.2-2.3 2.2" />
    </svg>
  );
}

const REPORT_TYPE_META: Record<
  ReportTypeKey,
  {
    description: string;
    icon: React.ComponentType<{
      className?: string;
      strokeWidth?: number;
    }>;
  }
> = {
  Insight: {
    description: "Report on the current state of your business",
    icon: InsightReportIcon,
  },
  "Historical values": {
    description: "See how your data has changed over time",
    icon: HistoricalValuesReportIcon,
  },
  Funnel: {
    description: "Track progress and conversion through your pipelines",
    icon: FunnelReportIcon,
  },
  "Time in stage": {
    description: "Track how much time is spent in your pipelines",
    icon: TimeInStageReportIcon,
  },
  "Stage changed": {
    description: "See how many records move to specific stages",
    icon: StageChangedReportIcon,
  },
};

const INITIAL_DASHBOARDS: Dashboard[] = [
  {
    id: "new-dashboard",
    name: "New Dashboard",
    createdAt: "Today",
    group: "Created today",
    accent: "mint",
  },
  {
    id: "companies-by-country",
    name: "Companies by Country",
    description:
      "Track the number of companies by their primary location country",
    reportLabel: "Companies by Country Count",
    createdAt: "July 15, 2026",
    group: "Created this week",
    accent: "orange",
  },
];

function SmallButton({
  children,
  className = "",
  onClick,
}: {
  children: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-[30px] items-center gap-[6px] rounded-[7px] border border-[#DADDE1] bg-white px-[10px] text-[12px] font-medium text-[#34363A] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#F7F8F8]",
        className,
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function DashboardIcon({ accent }: { accent: Dashboard["accent"] }) {
  const styles =
    accent === "mint"
      ? "border-[#BFE9D6] bg-[#DDF8EC] text-[#00A46F]"
      : "border-[#F4C9AA] bg-[#FFF0E5] text-[#D96C18]";

  return (
    <span
      className={[
        "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] border",
        styles,
      ].join(" ")}
    >
      <Grid2X2 className="h-[13px] w-[13px]" strokeWidth={1.8} />
    </span>
  );
}

function ReportPill({ label }: { label: string }) {
  return (
    <span className="inline-flex h-[22px] max-w-full items-center gap-[5px] rounded-[6px] border border-[#D9DADC] bg-white px-[7px] text-[11px] text-[#55575B]">
      <BarChart3
        className="h-[12px] w-[12px] shrink-0 text-[#777A7F]"
        strokeWidth={1.7}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

const COUNTRY_REPORT_DATA = [
  { label: "Austria", value: 2 },
  { label: "Bulgaria", value: 1 },
  { label: "Canada", value: 4 },
  { label: "Switzerland", value: 3 },
  { label: "Côte d’Ivoire", value: 1 },
  { label: "Germany", value: 58 },
  { label: "Estonia", value: 2 },
  { label: "Spain", value: 3 },
  { label: "France", value: 6 },
  { label: "United Kingdom", value: 12 },
  { label: "Guinea", value: 1 },
  { label: "India", value: 3 },
  { label: "Latvia", value: 1 },
  { label: "Morocco", value: 1 },
  { label: "Mauritius", value: 1 },
  { label: "Malaysia", value: 1 },
  { label: "Nigeria", value: 4 },
  { label: "Netherlands", value: 4 },
  { label: "Pakistan", value: 1 },
  { label: "Portugal", value: 1 },
  { label: "Sweden", value: 1 },
  { label: "Singapore", value: 3 },
  { label: "Togo", value: 1 },
  { label: "Ukraine", value: 1 },
  { label: "United States", value: 76 },
];

function CompaniesByCountryReportCard({ title }: { title: string }) {
  const chartWidth = 1280;
  const chartHeight = 430;
  const margin = { top: 22, right: 18, bottom: 92, left: 68 };
  const plotWidth = chartWidth - margin.left - margin.right;
  const plotHeight = chartHeight - margin.top - margin.bottom;
  const maxValue = 80;
  const ticks = [0, 20, 40, 60, 80];
  const step = plotWidth / COUNTRY_REPORT_DATA.length;
  const barWidth = Math.min(38, Math.max(16, step - 9));

  return (
    <article className="overflow-hidden rounded-[10px] border border-[#E1E3E6] bg-white">
      <div className="flex h-[43px] items-center justify-between px-[12px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <h2 className="truncate text-[13px] font-semibold text-[#202124]">
            {title}
          </h2>

          <span className="inline-flex h-[20px] items-center gap-[4px] rounded-[5px] bg-[#F1F2F3] px-[6px] text-[10px] text-[#5F6267]">
            <span className="flex h-[12px] w-[12px] items-center justify-center rounded-[3px] bg-[#2F73F1] text-white">
              <Building2 className="h-[8px] w-[8px]" strokeWidth={2} />
            </span>
            Companies
          </span>
        </div>

        <button
          type="button"
          aria-label="Report menu"
          className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#777A7F] hover:bg-[#F5F6F6]"
        >
          <Ellipsis className="h-[15px] w-[15px]" strokeWidth={1.8} />
        </button>
      </div>

      <div className="h-[455px] min-w-0 px-[6px] pb-[6px]">
        <svg
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="block h-full w-full overflow-visible"
          role="img"
          aria-label="Companies by country count bar chart"
        >
          {ticks.map((tick) => {
            const y = margin.top + plotHeight - (tick / maxValue) * plotHeight;

            return (
              <g key={tick}>
                <line
                  x1={margin.left}
                  x2={chartWidth - margin.right}
                  y1={y}
                  y2={y}
                  stroke="#E6E7EA"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <text
                  x={margin.left - 12}
                  y={y + 4}
                  textAnchor="end"
                  fontSize="11"
                  fill="#686B70"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          <line
            x1={margin.left}
            x2={chartWidth - margin.right}
            y1={margin.top + plotHeight}
            y2={margin.top + plotHeight}
            stroke="#D9DADE"
            strokeWidth="1"
          />

          <text
            x="20"
            y={margin.top + plotHeight / 2}
            transform={`rotate(-90 20 ${margin.top + plotHeight / 2})`}
            textAnchor="middle"
            fontSize="12"
            fill="#505155"
          >
            Count
          </text>

          {COUNTRY_REPORT_DATA.map((item, index) => {
            const x = margin.left + index * step + (step - barWidth) / 2;
            const scaledHeight = (item.value / maxValue) * plotHeight;
            const visibleHeight = Math.max(2, scaledHeight);
            const y = margin.top + plotHeight - visibleHeight;
            const label =
              item.label.length > 14
                ? `${item.label.slice(0, 12)}…`
                : item.label;

            return (
              <g key={item.label}>
                <title>{`${item.label}: ${item.value}`}</title>
                <rect
                  x={x}
                  y={y}
                  width={barWidth}
                  height={visibleHeight}
                  rx="5"
                  fill="#2F73F1"
                />
                <text
                  x={x + barWidth / 2}
                  y={margin.top + plotHeight + 16}
                  transform={`rotate(-45 ${x + barWidth / 2} ${
                    margin.top + plotHeight + 16
                  })`}
                  textAnchor="end"
                  fontSize="11"
                  fill="#5F6267"
                >
                  {label}
                </text>
              </g>
            );
          })}

          <g
            transform={`translate(${margin.left + plotWidth / 2 - 80}, ${
              chartHeight - 16
            })`}
          >
            <text x="0" y="0" fontSize="12" fill="#5F6267">
              Primary location
            </text>
            <path
              d="M112 -4 116 0 112 4"
              fill="none"
              stroke="#898A8D"
              strokeWidth="1.3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <text x="124" y="0" fontSize="12" fill="#5F6267">
              Country
            </text>
          </g>
        </svg>
      </div>
    </article>
  );
}

function escapeCsvCell(value: unknown) {
  const text =
    value === null || value === undefined
      ? ""
      : String(value);

  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsvFile(
  fileName: string,
  rows: unknown[][],
) {
  const csv = rows
    .map((row) =>
      row
        .map((value) => escapeCsvCell(value))
        .join(","),
    )
    .join("\r\n");

  const blob = new Blob(
    ["\uFEFF", csv],
    {
      type: "text/csv;charset=utf-8",
    },
  );

  const objectUrl =
    URL.createObjectURL(blob);

  const anchor =
    document.createElement("a");

  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.style.display = "none";

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  window.setTimeout(
    () => URL.revokeObjectURL(objectUrl),
    1000,
  );
}

function toCsvFileName(value: string) {
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return cleaned || "report";
}

function cleanId(value: unknown): string {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function prettyNameFromId(value: string) {
  return value
    .replace(/[-_]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export default function ReportsPage() {
  const [authUid, setAuthUid] = useState(auth.currentUser?.uid ?? "");

  const [dashboards, setDashboards] = useState(INITIAL_DASHBOARDS);
  const [availableLists, setAvailableLists] = useState<SavedListSource[]>([]);
  const [query, setQuery] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [activeDashboardId, setActiveDashboardId] = useState<string | null>(
    null,
  );
  const [dashboardTitle, setDashboardTitle] = useState("New Dashboard");
  const [dashboardDescription, setDashboardDescription] = useState("");
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingDescription, setEditingDescription] = useState(false);
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportTitle, setReportTitle] = useState("New report");
  const [reportDescription, setReportDescription] = useState("");
  const [editingReportTitle, setEditingReportTitle] = useState(false);
  const [editingReportDescription, setEditingReportDescription] =
    useState(false);
  const [selectedReportType, setSelectedReportType] =
    useState<ReportTypeKey | null>(null);
  const [reportTypeMenuOpen, setReportTypeMenuOpen] = useState(false);
  const [selectedDataSource, setSelectedDataSource] = useState<string | null>(
    null,
  );
  const [dataSourceOpen, setDataSourceOpen] = useState(false);
  const [dataSourceQuery, setDataSourceQuery] = useState("");
  const reportTypeMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setAuthUid(currentUser?.uid ?? "");
    });
  }, []);

  const listsWorkspaceId = cleanId(authUid);

  useEffect(() => {
    if (!listsWorkspaceId) {
      setAvailableLists([]);
      return;
    }

    const listsRef = collection(db, "workspaces", listsWorkspaceId, "Lists");

    const unsubscribe = onSnapshot(
      listsRef,
      (snapshot) => {
        const nextLists = snapshot.docs
          .map((listDocument) => {
            const data = listDocument.data() as {
              title?: string;
              name?: string;
              label?: string;
              archived?: boolean;
              deleted?: boolean;
            };

            if (data.archived === true || data.deleted === true) {
              return null;
            }

            const label =
              cleanId(data.title || data.name || data.label) ||
              prettyNameFromId(listDocument.id);

            return {
              id: listDocument.id,
              label,
            } satisfies SavedListSource;
          })
          .filter((list): list is SavedListSource => list !== null)
          .sort((a, b) => a.label.localeCompare(b.label));

        setAvailableLists(nextLists);
      },
      (error) => {
        console.error("Failed to load report data-source lists:", error);
        setAvailableLists([]);
      },
    );

    return () => unsubscribe();
  }, [listsWorkspaceId]);

  useEffect(() => {
    if (!reportTypeMenuOpen) return;

    function closeReportTypeMenu(event: MouseEvent) {
      if (
        reportTypeMenuRef.current &&
        !reportTypeMenuRef.current.contains(event.target as Node)
      ) {
        setReportTypeMenuOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setReportTypeMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", closeReportTypeMenu);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeReportTypeMenu);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [reportTypeMenuOpen]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    if (!normalized) return dashboards;

    return dashboards.filter((dashboard) =>
      [dashboard.name, dashboard.reportLabel, dashboard.createdAt]
        .filter(Boolean)
        .some((value) => value!.toLowerCase().includes(normalized)),
    );
  }, [dashboards, query]);

  const favoriteDashboards = filtered.filter((dashboard) => dashboard.favorite);

  const grouped = useMemo(() => {
    return {
      "Created today": filtered.filter(
        (dashboard) => dashboard.group === "Created today",
      ),
      "Created this week": filtered.filter(
        (dashboard) => dashboard.group === "Created this week",
      ),
    };
  }, [filtered]);

  const activeDashboard = useMemo(
    () => dashboards.find((dashboard) => dashboard.id === activeDashboardId),
    [activeDashboardId, dashboards],
  );

  const hasCreatedReport = Boolean(activeDashboard?.reportLabel);

  function createDashboard() {
    const id = `dashboard-${Date.now()}`;

    setDashboards((current) => [
      {
        id,
        name: "New Dashboard",
        createdAt: "Today",
        group: "Created today",
        accent: "mint",
      },
      ...current,
    ]);

    setActiveDashboardId(id);
    setDashboardTitle("New Dashboard");
    setDashboardDescription("");
  }

  function openDashboard(dashboard: Dashboard) {
    setActiveDashboardId(dashboard.id);
    setDashboardTitle(dashboard.name);
    setDashboardDescription(dashboard.description || "");
  }

  function closeDashboard() {
    setActiveDashboardId(null);
    setEditingTitle(false);
    setEditingDescription(false);
    setReportTypeMenuOpen(false);
    setReportModalOpen(false);
  }

  function saveDashboardTitle() {
    const nextTitle = dashboardTitle.trim() || "Untitled Dashboard";

    setDashboardTitle(nextTitle);
    setDashboards((current) =>
      current.map((dashboard) =>
        dashboard.id === activeDashboardId
          ? { ...dashboard, name: nextTitle }
          : dashboard,
      ),
    );
    setEditingTitle(false);
  }

  function toggleFavorite(id: string) {
    setDashboards((current) =>
      current.map((dashboard) =>
        dashboard.id === id
          ? { ...dashboard, favorite: !dashboard.favorite }
          : dashboard,
      ),
    );
  }

  function exportActiveDashboard() {
    if (!activeDashboard) return;

    const fileBase = toCsvFileName(
      dashboardTitle ||
        activeDashboard.name ||
        "report",
    );

    if (activeDashboard.reportLabel) {
      downloadCsvFile(
        `${fileBase}.csv`,
        [
          [
            "Country",
            "Count",
          ],
          ...COUNTRY_REPORT_DATA.map(
            (item) => [
              item.label,
              item.value,
            ],
          ),
        ],
      );

      return;
    }

    downloadCsvFile(
      `${fileBase}.csv`,
      [
        [
          "Dashboard",
          "Description",
          "Created",
          "Report",
        ],
        [
          dashboardTitle ||
            activeDashboard.name,
          dashboardDescription ||
            activeDashboard.description ||
            "",
          activeDashboard.createdAt,
          activeDashboard.reportLabel ||
            "",
        ],
      ],
    );
  }

  if (activeDashboardId) {
    return (
      <main className="flex min-h-screen flex-col bg-white text-[#202124]">
        <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#E7E8EA] px-[14px]">
          <div className="flex min-w-0 items-center gap-[8px]">
            <button
              type="button"
              onClick={closeDashboard}
              className="inline-flex h-[28px] items-center gap-[6px] rounded-[7px] px-[5px] text-[12px] text-[#34363A] hover:bg-[#F5F6F6]"
            >
              <BarChart3
                className="h-[14px] w-[14px] text-[#5B5D62]"
                strokeWidth={1.7}
              />
              Reports
            </button>

            <span className="h-[18px] w-px bg-[#DCDDDF]" />

            <div className="min-w-0">
              {editingTitle ? (
                <input
                  autoFocus
                  value={dashboardTitle}
                  onChange={(event) => setDashboardTitle(event.target.value)}
                  onBlur={saveDashboardTitle}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") saveDashboardTitle();
                    if (event.key === "Escape") setEditingTitle(false);
                  }}
                  className="h-[28px] min-w-[170px] rounded-[6px] border border-[#D7D9DC] bg-white px-[7px] text-[12px] font-medium outline-none focus:border-[#9FB9EB]"
                />
              ) : (
                <button
                  type="button"
                  onClick={() => setEditingTitle(true)}
                  className="max-w-[320px] truncate rounded-[6px] px-[5px] py-[4px] text-[12px] font-medium text-[#25272A] hover:bg-[#F5F6F6]"
                >
                  {dashboardTitle}
                </button>
              )}
            </div>

            <button
              type="button"
              aria-label="Add to favorites"
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#66686D] hover:bg-[#F5F6F6]"
            >
              <Star className="h-[14px] w-[14px]" strokeWidth={1.7} />
            </button>
          </div>

          <div className="flex items-center gap-[5px]">
            <span className="flex h-[22px] w-[22px] items-center justify-center rounded-full bg-[#9B69FF] text-[11px] font-medium text-white">
              E
            </span>

            <button
              type="button"
              className="inline-flex h-[28px] items-center gap-[6px] rounded-[7px] px-[8px] text-[12px] text-[#34363A] hover:bg-[#F5F6F6]"
            >
              <Share2 className="h-[13px] w-[13px]" strokeWidth={1.7} />
              Share
            </button>

            <button
              type="button"
              onClick={exportActiveDashboard}
              className="inline-flex h-[28px] items-center gap-[6px] rounded-[7px] px-[8px] text-[12px] text-[#34363A] hover:bg-[#F5F6F6]"
              title="Export current dashboard as CSV"
            >
              <Download className="h-[13px] w-[13px]" strokeWidth={1.7} />
              Export
            </button>

            <span className="mx-[2px] h-[18px] w-px bg-[#DCDDDF]" />

            <button
              type="button"
              aria-label="Help"
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#66686D] hover:bg-[#F5F6F6]"
            >
              <HelpCircle className="h-[14px] w-[14px]" strokeWidth={1.7} />
            </button>

            <button
              type="button"
              aria-label="Dashboard menu"
              className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#66686D] hover:bg-[#F5F6F6]"
            >
              <Ellipsis className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>
          </div>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          {hasCreatedReport ? (
            <section className="flex h-[52px] shrink-0 items-center justify-between border-b border-[#E8E9EA] px-[16px]">
              <div className="flex min-w-0 items-center gap-[18px]">
                {editingTitle ? (
                  <input
                    autoFocus
                    value={dashboardTitle}
                    onChange={(event) => setDashboardTitle(event.target.value)}
                    onBlur={saveDashboardTitle}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveDashboardTitle();
                      if (event.key === "Escape") setEditingTitle(false);
                    }}
                    className="h-[30px] min-w-[190px] rounded-[6px] border border-[#D7D9DC] bg-white px-[7px] text-[13px] font-semibold outline-none focus:border-[#9FB9EB]"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingTitle(true)}
                    className="max-w-[280px] truncate rounded-[6px] px-[2px] py-[4px] text-left text-[13px] font-semibold text-[#202124] hover:bg-[#F5F6F6]"
                  >
                    {dashboardTitle}
                  </button>
                )}

                {editingDescription ? (
                  <input
                    autoFocus
                    value={dashboardDescription}
                    onChange={(event) =>
                      setDashboardDescription(event.target.value)
                    }
                    onBlur={() => setEditingDescription(false)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") setEditingDescription(false);
                      if (event.key === "Escape") setEditingDescription(false);
                    }}
                    placeholder="Describe dashboard..."
                    className="h-[30px] min-w-[360px] rounded-[6px] border border-[#D7D9DC] bg-white px-[7px] text-[12px] outline-none focus:border-[#9FB9EB]"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingDescription(true)}
                    className="max-w-[620px] truncate rounded-[6px] px-[2px] py-[4px] text-left text-[12px] text-[#66686D] hover:bg-[#F5F6F6]"
                  >
                    {dashboardDescription || "Describe dashboard..."}
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedReportType(null);
                  setReportTypeMenuOpen(false);
                  setSelectedDataSource(null);
                  setDataSourceOpen(false);
                  setDataSourceQuery("");
                  setReportModalOpen(true);
                }}
                className="inline-flex h-[30px] shrink-0 items-center gap-[6px] rounded-[7px] border border-[#1F5FCF] bg-[#266DF0] px-[11px] text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] hover:bg-[#215BC4]"
              >
                <Plus className="h-[13px] w-[13px]" strokeWidth={1.9} />
                New report
              </button>
            </section>
          ) : (
            <section className="flex items-start justify-between border-b border-[#E8E9EA] px-[20px] py-[18px]">
              <div className="min-w-0">
                {editingTitle ? (
                  <input
                    autoFocus
                    value={dashboardTitle}
                    onChange={(event) => setDashboardTitle(event.target.value)}
                    onBlur={saveDashboardTitle}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") saveDashboardTitle();
                    }}
                    className="h-[35px] min-w-[260px] rounded-[7px] border border-[#D7D9DC] px-[8px] text-[22px] font-semibold tracking-[-0.025em] outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setEditingTitle(true)}
                    className="rounded-[7px] px-[2px] text-left text-[22px] font-semibold tracking-[-0.025em] text-[#202124] hover:bg-[#F5F6F6]"
                  >
                    {dashboardTitle}
                  </button>
                )}

                <div className="mt-[6px]">
                  {editingDescription ? (
                    <input
                      autoFocus
                      value={dashboardDescription}
                      onChange={(event) =>
                        setDashboardDescription(event.target.value)
                      }
                      onBlur={() => setEditingDescription(false)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") setEditingDescription(false);
                      }}
                      placeholder="Describe dashboard..."
                      className="h-[30px] min-w-[280px] rounded-[7px] border border-[#D7D9DC] px-[8px] text-[13px] outline-none"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => setEditingDescription(true)}
                      className="rounded-[6px] px-[2px] py-[2px] text-[13px] text-[#8A8C91] hover:bg-[#F5F6F6]"
                    >
                      {dashboardDescription || "Describe dashboard..."}
                    </button>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedReportType(null);
                  setReportTypeMenuOpen(false);
                  setSelectedDataSource(null);
                  setDataSourceOpen(false);
                  setDataSourceQuery("");
                  setReportModalOpen(true);
                }}
                className="inline-flex h-[30px] items-center gap-[6px] rounded-[7px] border border-[#1F5FCF] bg-[#266DF0] px-[11px] text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] hover:bg-[#215BC4]"
              >
                <Plus className="h-[13px] w-[13px]" strokeWidth={1.9} />
                New report
              </button>
            </section>
          )}

          {hasCreatedReport ? (
            <section className="min-h-0 flex-1 overflow-y-auto bg-white p-[16px]">
              <CompaniesByCountryReportCard
                title={
                  activeDashboard?.reportLabel || "Companies by Country Count"
                }
              />

              <button
                type="button"
                aria-label="Add report"
                onClick={() => {
                  setSelectedReportType(null);
                  setReportTypeMenuOpen(false);
                  setSelectedDataSource(null);
                  setDataSourceOpen(false);
                  setDataSourceQuery("");
                  setReportModalOpen(true);
                }}
                className="mt-[16px] flex h-[44px] w-full items-center justify-center rounded-[10px] border border-[#E1E3E6] bg-white text-[#66686D] transition-colors hover:bg-[#FAFAFA] hover:text-[#34363A]"
              >
                <Plus className="h-[20px] w-[20px]" strokeWidth={1.5} />
              </button>
            </section>
          ) : (
            <section className="relative flex min-h-[560px] flex-1 items-center justify-center overflow-hidden">
              <div
                aria-hidden="true"
                className="absolute inset-0 opacity-[0.18]"
                style={{
                  backgroundImage:
                    "radial-gradient(circle, rgba(16,17,18,0.45) 0.7px, transparent 0.8px)",
                  backgroundSize: "16px 16px",
                }}
              />

              <div className="relative z-10 flex flex-col items-center text-center">
                <div className="flex h-[92px] w-[92px] items-center justify-center rounded-[22px] border border-[#E1E3E5] bg-white shadow-none">
                  <BarChart3
                    className="h-[44px] w-[44px] text-[#B9BCC1]"
                    strokeWidth={1.2}
                  />
                </div>

                <h2 className="mt-[20px] text-[16px] font-semibold text-[#2A2C2F]">
                  Empty dashboard
                </h2>

                <p className="mt-[5px] text-[13px] text-[#777A7F]">
                  No reports in this dashboard yet
                </p>

                <button
                  type="button"
                  onClick={() => {
                    setSelectedReportType(null);
                    setReportTypeMenuOpen(false);
                    setSelectedDataSource(null);
                    setDataSourceOpen(false);
                    setDataSourceQuery("");
                    setReportModalOpen(true);
                  }}
                  className="mt-[16px] inline-flex h-[30px] items-center gap-[6px] rounded-[7px] border border-[#1F5FCF] bg-[#266DF0] px-[11px] text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] hover:bg-[#215BC4]"
                >
                  <Plus className="h-[13px] w-[13px]" strokeWidth={1.9} />
                  New report
                </button>
              </div>
            </section>
          )}
        </div>
        {reportModalOpen ? (
          <div className="fixed bottom-0 right-0 top-0 z-[55] bg-white md:left-[250px]">
            <div className="absolute inset-0 flex overflow-hidden bg-white">
              <button
                type="button"
                aria-label="Close report builder"
                onClick={() => {
                  setReportTypeMenuOpen(false);
                  setDataSourceOpen(false);
                  setReportModalOpen(false);
                }}
                className="absolute left-[10px] top-[10px] z-30 flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#5F6267] hover:bg-[#F2F3F4]"
              >
                <X className="h-[15px] w-[15px]" strokeWidth={1.8} />
              </button>

              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex h-[88px] shrink-0 items-start justify-between border-b border-[#E8E9EA] px-[54px] pt-[16px]">
                  <div className="min-w-0">
                    {editingReportTitle ? (
                      <input
                        autoFocus
                        value={reportTitle}
                        onChange={(event) => setReportTitle(event.target.value)}
                        onBlur={() => setEditingReportTitle(false)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") {
                            setEditingReportTitle(false);
                          }
                        }}
                        placeholder="Enter report title..."
                        className="h-[32px] min-w-[210px] rounded-[7px] border border-[#D7D9DC] px-[8px] text-[18px] font-semibold tracking-[-0.02em] outline-none"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => setEditingReportTitle(true)}
                        className="rounded-[7px] px-[2px] text-left text-[18px] font-semibold tracking-[-0.02em] text-[#202124] hover:bg-[#F5F6F6]"
                      >
                        {reportTitle}
                      </button>
                    )}

                    <div className="mt-[4px]">
                      {editingReportDescription ? (
                        <input
                          autoFocus
                          value={reportDescription}
                          onChange={(event) =>
                            setReportDescription(event.target.value)
                          }
                          onBlur={() => setEditingReportDescription(false)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              setEditingReportDescription(false);
                            }
                          }}
                          placeholder="Describe report..."
                          className="h-[28px] min-w-[250px] rounded-[7px] border border-[#D7D9DC] px-[8px] text-[12px] outline-none"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setEditingReportDescription(true)}
                          className="rounded-[6px] px-[2px] py-[2px] text-[12px] text-[#8A8C91] hover:bg-[#F5F6F6]"
                        >
                          {reportDescription || "Describe report..."}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-[14px] pt-[7px]">
                    <button
                      type="button"
                      onClick={() => {
                        setReportTypeMenuOpen(false);
                        setReportModalOpen(false);
                      }}
                      className="h-[34px] px-[2px] text-[14px] font-medium text-[#6F7176] transition-colors hover:text-[#34363A]"
                    >
                      Discard changes
                    </button>

                    <button
                      type="button"
                      disabled={!selectedReportType}
                      onClick={() => {
                        if (!selectedReportType) return;

                        setDashboards((current) =>
                          current.map((dashboard) =>
                            dashboard.id === activeDashboardId
                              ? {
                                  ...dashboard,
                                  reportLabel:
                                    reportTitle.trim() || selectedReportType,
                                }
                              : dashboard,
                          ),
                        );
                        setReportTypeMenuOpen(false);
                        setReportModalOpen(false);
                      }}
                      className="inline-flex h-[36px] items-center justify-center rounded-[9px] border border-[#1F5FCF] bg-[#2F73F1] px-[15px] text-[14px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] transition-colors hover:bg-[#2867D9] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      Save
                    </button>
                  </div>
                </div>

                <div className="flex min-h-0 flex-1">
                  <section className="relative flex min-w-0 flex-1 items-center justify-center overflow-hidden border-r border-[#E8E9EA] bg-white">
                    <div
                      aria-hidden="true"
                      className="absolute inset-0 opacity-[0.15]"
                      style={{
                        backgroundImage:
                          "radial-gradient(circle, rgba(16,17,18,0.45) 0.7px, transparent 0.8px)",
                        backgroundSize: "16px 16px",
                      }}
                    />

                    <div className="relative z-10 flex flex-col items-center text-center">
                      <div className="flex h-[92px] w-[92px] items-center justify-center rounded-[22px] border border-[#E1E3E5] bg-white ">
                        <BarChart3
                          className="h-[44px] w-[44px] text-[#B9BCC1]"
                          strokeWidth={1.2}
                        />
                      </div>

                      <h2 className="mt-[20px] text-[16px] font-semibold text-[#2A2C2F]">
                        Input needed to display chart
                      </h2>

                      <p className="mt-[5px] text-[13px] text-[#777A7F]">
                        Select a data source
                      </p>
                    </div>
                  </section>

                  <aside className="w-[400px] max-w-[42vw] shrink-0 overflow-y-auto border-l border-[#E4E5E7] bg-white">
                    {selectedReportType ? (
                      <div className="min-h-full">
                        <div className="relative flex h-[48px] items-center border-b border-[#ECEDEE] px-[12px]">
                          <div
                            ref={reportTypeMenuRef}
                            className="relative w-full"
                          >
                            <button
                              type="button"
                              aria-haspopup="menu"
                              aria-expanded={reportTypeMenuOpen}
                              onClick={() => {
                                setReportTypeMenuOpen((current) => !current);
                                setDataSourceOpen(false);
                              }}
                              className="inline-flex h-[34px] items-center gap-[6px] rounded-[7px] bg-[#F4F4F4] px-[10px] text-[13px] font-medium text-[#202124] transition-colors hover:bg-[#ECEDEE]"
                            >
                              {(() => {
                                const SelectedTypeIcon =
                                  REPORT_TYPE_META[selectedReportType].icon;

                                return (
                                  <SelectedTypeIcon
                                    className="h-[14px] w-[14px]"
                                    strokeWidth={1.7}
                                  />
                                );
                              })()}
                              {selectedReportType}
                              <ChevronDown
                                className="h-[13px] w-[13px]"
                                strokeWidth={1.7}
                              />
                            </button>

                            {reportTypeMenuOpen ? (
                              <div
                                role="menu"
                                className="absolute left-0 right-0 top-[40px] z-50 overflow-hidden rounded-[11px] border border-[#DDDFE2] bg-white p-[6px] shadow-[0_12px_30px_rgba(25,29,35,0.13),0_2px_6px_rgba(25,29,35,0.07)]"
                              >
                                <div className="px-[8px] pb-[4px] pt-[2px] text-[11px] font-normal text-[#777A7F]">
                                  Create your own
                                </div>

                                {(
                                  [
                                    "Insight",
                                    "Historical values",
                                  ] as ReportTypeKey[]
                                ).map((reportType) => {
                                  const ReportTypeIcon =
                                    REPORT_TYPE_META[reportType].icon;
                                  const selected =
                                    selectedReportType === reportType;

                                  return (
                                    <button
                                      key={reportType}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={selected}
                                      onClick={() => {
                                        setSelectedReportType(reportType);
                                        setReportTypeMenuOpen(false);
                                        setDataSourceOpen(false);
                                        setSelectedDataSource(null);
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-[9px] rounded-[8px] px-[8px] text-left transition-colors hover:bg-[#F3F4F4]"
                                    >
                                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[7px] border border-[#DDE0E3] bg-white text-[#26282B] shadow-[0_1px_2px_rgba(16,17,18,0.03)]">
                                        <ReportTypeIcon
                                          className="h-[15px] w-[15px]"
                                          strokeWidth={1.7}
                                        />
                                      </span>

                                      <span className="min-w-0 flex-1">
                                        <span className="block text-[13px] font-medium leading-[17px] text-[#202124]">
                                          {reportType}
                                        </span>
                                        <span className="mt-[1px] block text-[11px] leading-[14px] text-[#6F7277]">
                                          {
                                            REPORT_TYPE_META[reportType]
                                              .description
                                          }
                                        </span>
                                      </span>

                                      {selected ? (
                                        <span className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-[#2F73F1] text-white">
                                          <Check
                                            className="h-[9px] w-[9px]"
                                            strokeWidth={2.7}
                                          />
                                        </span>
                                      ) : null}
                                    </button>
                                  );
                                })}

                                <div className="px-[8px] pb-[4px] pt-[6px] text-[11px] font-normal text-[#777A7F]">
                                  Pipeline reports
                                </div>

                                {(
                                  [
                                    "Funnel",
                                    "Time in stage",
                                    "Stage changed",
                                  ] as ReportTypeKey[]
                                ).map((reportType) => {
                                  const ReportTypeIcon =
                                    REPORT_TYPE_META[reportType].icon;
                                  const selected =
                                    selectedReportType === reportType;

                                  return (
                                    <button
                                      key={reportType}
                                      type="button"
                                      role="menuitemradio"
                                      aria-checked={selected}
                                      onClick={() => {
                                        setSelectedReportType(reportType);
                                        setReportTypeMenuOpen(false);
                                        setDataSourceOpen(false);
                                        setSelectedDataSource(null);
                                      }}
                                      className="flex min-h-[44px] w-full items-center gap-[9px] rounded-[8px] px-[8px] text-left transition-colors hover:bg-[#F3F4F4]"
                                    >
                                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[7px] border border-[#DDE0E3] bg-white text-[#26282B] shadow-[0_1px_2px_rgba(16,17,18,0.03)]">
                                        <ReportTypeIcon
                                          className="h-[15px] w-[15px]"
                                          strokeWidth={1.7}
                                        />
                                      </span>

                                      <span className="min-w-0 flex-1">
                                        <span className="block text-[13px] font-medium leading-[17px] text-[#202124]">
                                          {reportType}
                                        </span>
                                        <span className="mt-[1px] block text-[11px] leading-[14px] text-[#6F7277]">
                                          {
                                            REPORT_TYPE_META[reportType]
                                              .description
                                          }
                                        </span>
                                      </span>

                                      {selected ? (
                                        <span className="flex h-[15px] w-[15px] shrink-0 items-center justify-center rounded-full bg-[#2F73F1] text-white">
                                          <Check
                                            className="h-[9px] w-[9px]"
                                            strokeWidth={2.7}
                                          />
                                        </span>
                                      ) : null}
                                    </button>
                                  );
                                })}
                              </div>
                            ) : null}
                          </div>
                        </div>

                        <div className="px-[12px] pb-[24px] pt-[14px]">
                          <div className="text-[11px] font-medium text-[#66686D]">
                            Data source
                          </div>

                          <div className="relative mt-[6px]">
                            <button
                              type="button"
                              onClick={() =>
                                setDataSourceOpen((current) => !current)
                              }
                              className="flex h-[32px] w-full items-center justify-between rounded-[8px] border border-[#D9DADC] bg-white px-[10px] text-left text-[13px] text-[#2A2C2F] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#FBFBFB]"
                            >
                              <span
                                className={
                                  selectedDataSource ? "" : "text-[#55575B]"
                                }
                              >
                                {selectedDataSource || "Choose a source..."}
                              </span>
                              <ChevronDown
                                className="h-[14px] w-[14px] text-[#777A7F]"
                                strokeWidth={1.7}
                              />
                            </button>

                            {dataSourceOpen ? (
                              <div className="absolute left-0 right-0 top-[38px] z-30 overflow-hidden rounded-[10px] border border-[#D9DADC] bg-white shadow-[0_12px_34px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.05)]">
                                <div className="border-b border-[#EEEFF1] p-[8px]">
                                  <label className="flex h-[30px] items-center gap-[7px] rounded-[7px] border border-[#DCDDDF] bg-white px-[8px]">
                                    <Search
                                      className="h-[13px] w-[13px] text-[#8A8C91]"
                                      strokeWidth={1.7}
                                    />
                                    <input
                                      autoFocus
                                      value={dataSourceQuery}
                                      onChange={(event) =>
                                        setDataSourceQuery(event.target.value)
                                      }
                                      placeholder="Search..."
                                      className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-[#9A9CA0]"
                                    />
                                  </label>
                                </div>

                                <div className="max-h-[290px] overflow-y-auto p-[6px]">
                                  <div className="px-[7px] pb-[5px] pt-[2px] text-[10px] font-medium uppercase tracking-[0.03em] text-[#8A8C91]">
                                    Objects
                                  </div>

                                  {[
                                    { label: "Companies", icon: Building2 },
                                    { label: "People", icon: CircleUserRound },
                                    { label: "Customers", icon: Users },
                                    { label: "Conversations", icon: List },
                                    { label: "Orders", icon: Package },
                                    { label: "Opportunities", icon: Handshake },
                                  ]
                                    .filter((item) =>
                                      item.label
                                        .toLowerCase()
                                        .includes(
                                          dataSourceQuery.trim().toLowerCase(),
                                        ),
                                    )
                                    .map((item) => {
                                      const Icon = item.icon;

                                      return (
                                        <button
                                          key={item.label}
                                          type="button"
                                          onClick={() => {
                                            setSelectedDataSource(item.label);
                                            setDataSourceOpen(false);
                                            setDataSourceQuery("");
                                          }}
                                          className="flex h-[34px] w-full items-center gap-[9px] rounded-[7px] px-[8px] text-left text-[13px] text-[#2A2C2F] hover:bg-[#F6F7F7]"
                                        >
                                          <Icon
                                            className="h-[14px] w-[14px] text-[#5F6267]"
                                            strokeWidth={1.7}
                                          />
                                          {item.label}
                                        </button>
                                      );
                                    })}

                                  <div className="mt-[4px] px-[7px] pb-[5px] pt-[8px] text-[10px] font-medium uppercase tracking-[0.03em] text-[#8A8C91]">
                                    Lists
                                  </div>

                                  {availableLists.length > 0 ? (
                                    availableLists
                                      .filter((list) =>
                                        list.label
                                          .toLowerCase()
                                          .includes(
                                            dataSourceQuery
                                              .trim()
                                              .toLowerCase(),
                                          ),
                                      )
                                      .map((list) => (
                                        <button
                                          key={list.id}
                                          type="button"
                                          onClick={() => {
                                            setSelectedDataSource(list.label);
                                            setDataSourceOpen(false);
                                            setDataSourceQuery("");
                                          }}
                                          className="flex h-[34px] w-full items-center gap-[9px] rounded-[7px] px-[8px] text-left text-[13px] text-[#2A2C2F] hover:bg-[#F6F7F7]"
                                        >
                                          <span className="flex h-[16px] w-[16px] items-center justify-center rounded-full bg-[#8677FF] text-[9px] font-semibold uppercase text-white">
                                            {list.label.slice(0, 1)}
                                          </span>

                                          <span className="truncate">
                                            {list.label}
                                          </span>
                                        </button>
                                      ))
                                  ) : (
                                    <div className="px-[8px] py-[9px] text-[12px] text-[#8A8C91]">
                                      No lists available
                                    </div>
                                  )}
                                </div>
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="px-[24px] pb-[28px] pt-[24px]">
                        <h2 className="text-[16px] font-semibold text-[#202124]">
                          What do you want to report on?
                        </h2>

                        <p className="mt-[4px] text-[12px] text-[#777A7F]">
                          Select the type of report you want to build
                        </p>

                        <div className="mt-[22px]">
                          <div className="mb-[8px] text-[11px] font-medium text-[#777A7F]">
                            Create your own
                          </div>

                          <div className="space-y-[8px]">
                            <button
                              type="button"
                              onClick={() => setSelectedReportType("Insight")}
                              className="flex min-h-[66px] w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                            >
                              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                                <Lightbulb
                                  className="h-[15px] w-[15px]"
                                  strokeWidth={1.7}
                                />
                              </span>

                              <span>
                                <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                  Insight
                                </span>
                                <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                  Report on the current state of your business
                                </span>
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setSelectedReportType("Historical values")
                              }
                              className="flex min-h-[66px] w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                            >
                              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                                <History
                                  className="h-[15px] w-[15px]"
                                  strokeWidth={1.7}
                                />
                              </span>

                              <span>
                                <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                  Historical values
                                </span>
                                <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                  See how your data has changed over time
                                </span>
                              </span>
                            </button>
                          </div>
                        </div>

                        <div className="mt-[24px]">
                          <div className="mb-[8px] text-[11px] font-medium text-[#777A7F]">
                            Pipeline reports
                          </div>

                          <div className="space-y-[8px]">
                            <button
                              type="button"
                              onClick={() => setSelectedReportType("Funnel")}
                              className="flex min-h-[66px] w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                            >
                              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                                <TrendingUp
                                  className="h-[15px] w-[15px]"
                                  strokeWidth={1.7}
                                />
                              </span>

                              <span>
                                <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                  Funnel
                                </span>
                                <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                  Track progress and conversion through your
                                  pipelines
                                </span>
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setSelectedReportType("Time in stage")
                              }
                              className="flex min-h-[66px] w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                            >
                              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                                <LineChart
                                  className="h-[15px] w-[15px]"
                                  strokeWidth={1.7}
                                />
                              </span>

                              <span>
                                <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                  Time in stage
                                </span>
                                <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                  Track how much time is spent in your pipelines
                                </span>
                              </span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setSelectedReportType("Stage changed")
                              }
                              className="flex min-h-[66px] w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                            >
                              <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                                <Sparkles
                                  className="h-[15px] w-[15px]"
                                  strokeWidth={1.7}
                                />
                              </span>

                              <span>
                                <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                  Stage changed
                                </span>
                                <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                  See how many records move to specific stages
                                </span>
                              </span>
                            </button>
                          </div>
                        </div>

                        <div className="mt-[24px] border-t border-[#ECEDEE] pt-[18px]">
                          <div className="text-[11px] font-medium text-[#777A7F]">
                            Helpful resources
                          </div>

                          <button
                            type="button"
                            className="mt-[8px] flex w-full items-start gap-[12px] rounded-[10px] border border-[#E2E3E5] bg-white p-[12px] text-left transition-colors hover:bg-[#F8F8F8]"
                          >
                            <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-[8px] border border-[#E3E4E6] bg-[#FAFAFA] text-[#66686D]">
                              <HelpCircle
                                className="h-[15px] w-[15px]"
                                strokeWidth={1.7}
                              />
                            </span>

                            <span>
                              <span className="block text-[13px] font-medium text-[#2A2C2F]">
                                Documentation
                              </span>
                              <span className="mt-[3px] block text-[12px] leading-[17px] text-[#777A7F]">
                                Learn to build powerful reports in Bantico
                              </span>
                            </span>
                          </button>
                        </div>
                      </div>
                    )}
                  </aside>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </main>
    );
  }

  return (
    <main className="flex min-h-screen flex-col bg-white text-[#202124]">
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#E7E8EA] px-[14px]">
        <div className="flex items-center gap-[7px]">
          <BarChart3
            className="h-[14px] w-[14px] text-[#5B5D62]"
            strokeWidth={1.7}
          />
          <h1 className="text-[13px] font-medium text-[#25272A]">Reports</h1>
        </div>

        <button
          type="button"
          className="inline-flex h-[28px] items-center gap-[6px] rounded-[7px] px-[7px] text-[12px] text-[#55575B] hover:bg-[#F5F6F6]"
        >
          <CircleHelp className="h-[14px] w-[14px]" strokeWidth={1.7} />
          Help
        </button>
      </header>

      <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-[#E8E9EA] px-[14px]">
        <SmallButton>
          <SlidersHorizontal className="h-[13px] w-[13px]" strokeWidth={1.8} />
          <span>
            Sorted by{" "}
            <strong className="font-medium text-[#202124]">
              Creation date
            </strong>
          </span>
        </SmallButton>

        <div className="flex items-center gap-[7px]">
          <div
            className={[
              "flex h-[30px] items-center overflow-hidden rounded-[7px] border border-[#DADDE1] bg-white transition-[width] duration-150",
              searchOpen ? "w-[220px]" : "w-[30px]",
            ].join(" ")}
          >
            <button
              type="button"
              aria-label="Search dashboards"
              onClick={() => setSearchOpen((current) => !current)}
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center text-[#55575B] hover:bg-[#F7F8F8]"
            >
              <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
            </button>

            {searchOpen ? (
              <input
                autoFocus
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search dashboards"
                className="min-w-0 flex-1 bg-transparent pr-[8px] text-[12px] outline-none placeholder:text-[#9A9CA0]"
              />
            ) : null}
          </div>

          <SmallButton>
            <Grid2X2 className="h-[13px] w-[13px]" strokeWidth={1.8} />
            View settings
          </SmallButton>

          <button
            type="button"
            onClick={createDashboard}
            className="inline-flex h-[30px] items-center gap-[6px] rounded-[7px] border border-[#1F5FCF] bg-[#266DF0] px-[11px] text-[12px] font-medium text-white shadow-[0_1px_2px_rgba(38,109,240,0.2)] hover:bg-[#215BC4]"
          >
            <Sparkles className="h-[13px] w-[13px]" strokeWidth={1.8} />
            New dashboard
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <section className="px-[14px] pt-[10px]">
          <div className="mb-[7px] text-[11px] text-[#66686D]">Favorites</div>

          <div className="flex h-[135px] items-center justify-center rounded-[14px] border border-dashed border-[#D9DCDF] bg-white">
            {favoriteDashboards.length === 0 ? (
              <div className="text-center">
                <div className="text-[13px] font-medium text-[#55575B]">
                  Favorites
                </div>
                <div className="mt-[5px] text-[11px] text-[#777A7F]">
                  Dashboards that you favorite will appear here
                </div>
              </div>
            ) : (
              <div className="flex w-full gap-[8px] overflow-x-auto px-[16px]">
                {favoriteDashboards.map((dashboard) => (
                  <button
                    key={dashboard.id}
                    type="button"
                    className="flex min-w-[230px] items-center gap-[9px] rounded-[10px] border border-[#E4E5E7] bg-white p-[12px] text-left hover:bg-[#FAFAFA]"
                  >
                    <DashboardIcon accent={dashboard.accent} />
                    <span className="truncate text-[12px] font-medium">
                      {dashboard.name}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="mt-[12px] border-t border-[#E8E9EA]">
          <div className="grid h-[34px] grid-cols-[minmax(340px,1.25fr)_minmax(300px,1fr)_190px_74px] border-b border-[#E8E9EA] bg-[#FBFBFB] text-[11px] text-[#66686D]">
            <div className="flex items-center px-[14px]">Dashboard</div>
            <div className="flex items-center gap-[6px] px-[14px]">
              <BarChart3 className="h-[12px] w-[12px]" strokeWidth={1.7} />
              Reports
            </div>
            <div className="flex items-center gap-[6px] px-[14px]">
              <CalendarDays className="h-[12px] w-[12px]" strokeWidth={1.7} />
              Created at
            </div>
            <div />
          </div>

          {(Object.keys(grouped) as Array<keyof typeof grouped>).map(
            (group) => {
              const items = grouped[group];

              if (items.length === 0) return null;

              return (
                <div key={group}>
                  <div className="flex h-[30px] items-center gap-[6px] border-b border-[#ECEDEE] bg-[#FAFAFA] px-[14px]">
                    <span className="text-[11px] text-[#66686D]">{group}</span>
                    <span className="inline-flex h-[16px] min-w-[16px] items-center justify-center rounded-[5px] bg-[#ECEDEE] px-[4px] text-[10px] text-[#66686D]">
                      {items.length}
                    </span>
                  </div>

                  {items.map((dashboard) => (
                    <div
                      key={dashboard.id}
                      className="group grid min-h-[52px] grid-cols-[minmax(340px,1.25fr)_minmax(300px,1fr)_190px_74px] border-b border-[#ECEDEE] bg-white hover:bg-[#FBFBFB]"
                    >
                      <button
                        type="button"
                        onClick={() => openDashboard(dashboard)}
                        className="flex min-w-0 items-center gap-[9px] px-[14px] text-left"
                      >
                        <DashboardIcon accent={dashboard.accent} />

                        <span className="truncate text-[12px] font-medium text-[#26282B]">
                          {dashboard.name}
                        </span>
                      </button>

                      <div className="flex min-w-0 items-center px-[14px]">
                        {dashboard.reportLabel ? (
                          <ReportPill label={dashboard.reportLabel} />
                        ) : null}
                      </div>

                      <div className="flex items-center px-[14px] text-[11px] text-[#6B6D72]">
                        {dashboard.createdAt}
                      </div>

                      <div className="flex items-center justify-end gap-[4px] pr-[10px]">
                        <button
                          type="button"
                          aria-label={
                            dashboard.favorite
                              ? "Remove from favorites"
                              : "Add to favorites"
                          }
                          onClick={() => toggleFavorite(dashboard.id)}
                          className={[
                            "flex h-[28px] w-[28px] items-center justify-center rounded-[7px] transition-colors hover:bg-[#F0F1F2]",
                            dashboard.favorite
                              ? "text-[#F5A300]"
                              : "text-[#777A7F] opacity-0 group-hover:opacity-100",
                          ].join(" ")}
                        >
                          <Star
                            className="h-[14px] w-[14px]"
                            strokeWidth={1.7}
                            fill={dashboard.favorite ? "currentColor" : "none"}
                          />
                        </button>

                        <button
                          type="button"
                          aria-label="Dashboard menu"
                          className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] text-[#777A7F] opacity-0 transition-opacity hover:bg-[#F0F1F2] group-hover:opacity-100"
                        >
                          <Ellipsis
                            className="h-[14px] w-[14px]"
                            strokeWidth={1.8}
                          />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            },
          )}
        </section>
      </div>
    </main>
  );
}