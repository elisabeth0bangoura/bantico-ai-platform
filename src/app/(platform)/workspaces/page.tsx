"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { collection, getFirestore, onSnapshot } from "firebase/firestore";
import type { LucideIcon } from "lucide-react";
import {
  Search,
  UsersRound,
  Eye,
  Clock3,
  ListFilter,
  Building2,
  BadgeCheck,
  Globe,
  RotateCcw,
  ClockFading,
  ChevronRight,
  ChevronLeft,
  Check,
  Map,
  MapPin,
} from "lucide-react";

type LeadEntityType = "person" | "company" | "community";
type LeadSource =
  | "reddit"
  | "linkedin"
  | "crunchbase"
  | "instagram"
  | "x"
  | "glassdoor"
  | "bluesky";

type EntityFilter = "all" | "people" | "companies" | "communities";
type RegionFilter = "all" | "EU" | "US";
type CountryFilter = "all" | "US" | "DE";
type StateFilter = "all" | "California" | "New York" | "Texas" | "Berlin";
type CityFilter =
  | "all"
  | "San Francisco"
  | "New York City"
  | "Austin"
  | "Berlin";
type FilterView = "root" | "region" | "country" | "state" | "city";

type LeadRow = {
  id: string;
  entityType: LeadEntityType;
  name: string;
  lookupText: string;
  personName: string;
  sources: LeadSource[];
  region?: Exclude<RegionFilter, "all">;
  countryCode?: Exclude<CountryFilter, "all">;
  state?: Exclude<StateFilter, "all">;
  city?: Exclude<CityFilter, "all">;
  openedVia: string;
  company?: string;
  companyDomain?: string;
  identified: boolean;
  activity: "Tracking" | "Done" | "Reviewing" | "Follow up";
  intent: "Low" | "Medium" | "High";
  timeAgo: string;
  sortTs: number;
};

type FilterOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
  region?: Exclude<RegionFilter, "all">;
  countryCode?: Exclude<CountryFilter, "all">;
  state?: Exclude<StateFilter, "all">;
};

const ENTITY_FILTER_OPTIONS: FilterOption<Exclude<EntityFilter, "all">>[] = [
  { value: "people", label: "People", icon: UsersRound },
  { value: "companies", label: "Companies", icon: Building2 },
  { value: "communities", label: "Communities", icon: Globe },
];

const REGION_FILTER_OPTIONS: FilterOption<Exclude<RegionFilter, "all">>[] = [
  { value: "EU", label: "EU" },
  { value: "US", label: "US" },
];

const COUNTRY_FILTER_OPTIONS: FilterOption<Exclude<CountryFilter, "all">>[] = [
  { value: "US", label: "United States", region: "US" },
  { value: "DE", label: "Germany", region: "EU" },
];

const STATE_FILTER_OPTIONS: FilterOption<Exclude<StateFilter, "all">>[] = [
  { value: "California", label: "California", region: "US", countryCode: "US" },
  { value: "New York", label: "New York", region: "US", countryCode: "US" },
  { value: "Texas", label: "Texas", region: "US", countryCode: "US" },
  { value: "Berlin", label: "Berlin", region: "EU", countryCode: "DE" },
];

const CITY_FILTER_OPTIONS: FilterOption<Exclude<CityFilter, "all">>[] = [
  {
    value: "San Francisco",
    label: "San Francisco",
    region: "US",
    countryCode: "US",
    state: "California",
  },
  {
    value: "New York City",
    label: "New York City",
    region: "US",
    countryCode: "US",
    state: "New York",
  },
  {
    value: "Austin",
    label: "Austin",
    region: "US",
    countryCode: "US",
    state: "Texas",
  },
  {
    value: "Berlin",
    label: "Berlin",
    region: "EU",
    countryCode: "DE",
    state: "Berlin",
  },
];

const SOURCE_META: Record<
  LeadSource,
  {
    label: string;
    domain: string;
    fallback: string;
  }
> = {
  reddit: {
    label: "Reddit",
    domain: "reddit.com",
    fallback: "R",
  },
  linkedin: {
    label: "LinkedIn",
    domain: "linkedin.com",
    fallback: "in",
  },
  crunchbase: {
    label: "Crunchbase",
    domain: "crunchbase.com",
    fallback: "CB",
  },
  instagram: {
    label: "Instagram",
    domain: "instagram.com",
    fallback: "IG",
  },
  x: {
    label: "X",
    domain: "x.com",
    fallback: "X",
  },
  glassdoor: {
    label: "Glassdoor",
    domain: "glassdoor.com",
    fallback: "G",
  },
  bluesky: {
    label: "Bluesky",
    domain: "bsky.app",
    fallback: "BS",
  },
};

const WORKSPACE_SOURCE_FALLBACKS: LeadSource[][] = [
  ["instagram", "bluesky"],
  ["reddit", "x"],
  ["crunchbase", "linkedin"],
  ["bluesky", "linkedin"],
  ["reddit", "linkedin"],
  ["glassdoor", "crunchbase"],
  ["bluesky", "instagram"],
  ["bluesky", "glassdoor"],
];

const PEOPLE_FALLBACKS = [
  "Ava Carter",
  "Noah Bennett",
  "Mia Foster",
  "Ethan Cole",
  "Sophie Lane",
  "Liam Hart",
  "Emma Reed",
  "Lucas Vale",
];

const ACTIVITY_FALLBACKS: LeadRow["activity"][] = [
  "Tracking",
  "Reviewing",
  "Done",
  "Follow up",
  "Reviewing",
  "Tracking",
  "Done",
  "Follow up",
];

const INTENT_FALLBACKS: LeadRow["intent"][] = [
  "Low",
  "Medium",
  "Low",
  "Medium",
  "High",
  "High",
  "Low",
  "High",
];

function isLeadSource(value: unknown): value is LeadSource {
  return (
    value === "reddit" ||
    value === "linkedin" ||
    value === "crunchbase" ||
    value === "instagram" ||
    value === "x" ||
    value === "glassdoor" ||
    value === "bluesky"
  );
}

function pickString(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function toDateValue(value: unknown): Date | null {
  if (!value) return null;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }

  if (typeof value === "number") {
    const ms = value < 1e12 ? value * 1000 : value;
    const date = new Date(ms);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  if (typeof value === "object" && value !== null) {
    const maybeTimestamp = value as {
      toDate?: () => Date;
      seconds?: number;
    };

    if (typeof maybeTimestamp.toDate === "function") {
      const date = maybeTimestamp.toDate();
      return Number.isNaN(date.getTime()) ? null : date;
    }

    if (typeof maybeTimestamp.seconds === "number") {
      const date = new Date(maybeTimestamp.seconds * 1000);
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }

  return null;
}

function formatTimeAgo(value: unknown) {
  const date = toDateValue(value);
  if (!date) return "—";

  const diffMs = Math.max(0, Date.now() - date.getTime());
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);

  if (hours < 1) return "now";
  if (hours < 24) return `${hours}h`;
  return `${days}d`;
}

function toMillis(value: unknown) {
  const date = toDateValue(value);
  return date ? date.getTime() : 0;
}

function normalizeSources(value: unknown, index: number): LeadSource[] {
  if (Array.isArray(value)) {
    const cleaned = Array.from(new Set(value.filter(isLeadSource)));
    if (cleaned.length) return cleaned.slice(0, 2);
  }

  return WORKSPACE_SOURCE_FALLBACKS[index % WORKSPACE_SOURCE_FALLBACKS.length];
}

function normalizeActivity(value: unknown, index: number): LeadRow["activity"] {
  const raw = pickString(value).toLowerCase();

  if (raw.includes("track")) return "Tracking";
  if (raw.includes("review")) return "Reviewing";
  if (raw.includes("follow")) return "Follow up";
  if (raw.includes("done") || raw.includes("complete")) return "Done";

  return ACTIVITY_FALLBACKS[index % ACTIVITY_FALLBACKS.length];
}

function normalizeIntent(value: unknown, index: number): LeadRow["intent"] {
  const raw = pickString(value).toLowerCase();

  if (raw === "high") return "High";
  if (raw === "medium") return "Medium";
  if (raw === "low") return "Low";

  return INTENT_FALLBACKS[index % INTENT_FALLBACKS.length];
}

function normalizeEntityType(data: Record<string, unknown>): LeadEntityType {
  const raw = pickString(data.entityType, data.type, data.rowType).toLowerCase();

  if (raw === "company" || raw === "person" || raw === "community") return raw;

  const companyDomain = pickString(
    data.companyDomain,
    data.domain,
    data.websiteDomain
  );

  if (companyDomain) return "company";

  return "person";
}

function asRegion(value: unknown): LeadRow["region"] {
  return value === "EU" || value === "US" ? value : undefined;
}

function asCountry(value: unknown): LeadRow["countryCode"] {
  return value === "US" || value === "DE" ? value : undefined;
}

function asState(value: unknown): LeadRow["state"] {
  return value === "California" ||
    value === "New York" ||
    value === "Texas" ||
    value === "Berlin"
    ? value
    : undefined;
}

function asCity(value: unknown): LeadRow["city"] {
  return value === "San Francisco" ||
    value === "New York City" ||
    value === "Austin" ||
    value === "Berlin"
    ? value
    : undefined;
}

function mapWorkspaceDoc(
  id: string,
  data: Record<string, unknown>,
  index: number
): LeadRow {
  const updatedValue =
    data.updatedAt ??
    data.lastUpdatedAt ??
    data.modifiedAt ??
    data.createdAt ??
    data.created_at ??
    null;

  const companyDomain = pickString(
    data.companyDomain,
    data.domain,
    data.websiteDomain
  );

  const company = pickString(
    data.company,
    data.companyName,
    data.organization,
    data.orgName
  );

  const lookupText = pickString(
    data.rawQuestion,
    data.question,
    data.title,
    data.workspaceName,
    data.label,
    data.name,
    id
  );

  const displayName = pickString(
    data.name,
    data.title,
    data.workspaceName,
    data.label,
    lookupText,
    id
  );

  return {
    id,
    entityType: normalizeEntityType(data),
    name: displayName,
    lookupText,
    personName: pickString(
      data.personName,
      data.ownerName,
      data.createdByName,
      data.userName,
      PEOPLE_FALLBACKS[index % PEOPLE_FALLBACKS.length]
    ),
    sources: normalizeSources(
      data.sources ?? data.platforms ?? data.channels,
      index
    ),
    region: asRegion(data.region),
    countryCode: asCountry(data.countryCode ?? data.country),
    state: asState(data.state),
    city: asCity(data.city),
    openedVia: pickString(
      data.openedVia,
      data.channel,
      data.sourceLabel,
      "Direct link"
    ),
    company: company || undefined,
    companyDomain: companyDomain || undefined,
    identified: Boolean(
      data.identified ?? data.isIdentified ?? data.personIdentified
    ),
    activity: normalizeActivity(
      data.activity ?? data.status ?? data.workspaceStatus,
      index
    ),
    intent: normalizeIntent(data.intent ?? data.priority ?? data.fit, index),
    timeAgo: formatTimeAgo(updatedValue),
    sortTs: toMillis(updatedValue),
  };
}

function ActivityBadge({ activity }: { activity: LeadRow["activity"] }) {
  let Icon = ClockFading;

  if (activity === "Tracking") Icon = ClockFading;
  if (activity === "Reviewing") Icon = Eye;
  if (activity === "Follow up") Icon = RotateCcw;
  if (activity === "Done") Icon = Check;

  return (
    <span className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--fg-4-10)] bg-white px-2.5 pl-1.5 text-xs text-[var(--fg-2)]">
      <span className="shrink-0">
        <Icon size={14} strokeWidth={1.7} />
      </span>
      <span className="truncate">{activity}</span>
    </span>
  );
}

function MiniSegment({
  active,
  onClick,
  children,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative z-10 flex h-[30px] min-w-[30px] items-center justify-center rounded-full px-2 text-[13px] transition-all",
        active
          ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
          : "text-[var(--fg-2)] hover:text-[var(--fg-4)]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function BoringAvatar({
  name,
  size = 17,
  colors = ["#2D3047", "#43BCCD", "#EA3546", "#F9C80E", "#845EC2", "#FF6B6B"],
}: {
  name: string;
  size?: number;
  colors?: string[];
}) {
  const hash = [...name].reduce((a, c) => a + c.charCodeAt(0), 0);
  const bg = colors[hash % colors.length];
  const c1 = colors[(hash * 3) % colors.length];
  const c2 = colors[(hash * 7) % colors.length];
  const r1 = (hash * 13) % 360;
  const r2 = (hash * 17) % 360;
  const id = `av-${hash}`;

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      role="img"
      aria-hidden="true"
    >
      <defs>
        <filter
          id={`f-${id}`}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity={0} result="b" />
          <feBlend in="SourceGraphic" in2="b" result="s" />
          <feGaussianBlur stdDeviation={7} result="e" />
        </filter>
      </defs>

      <mask
        id={id}
        maskUnits="userSpaceOnUse"
        x={0}
        y={0}
        width={80}
        height={80}
      >
        <rect width={80} height={80} rx={160} fill="#fff" />
      </mask>

      <g mask={`url(#${id})`}>
        <rect width={80} height={80} fill={bg} />
        <path
          filter={`url(#f-${id})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={c1}
          transform={`translate(-4 -4) rotate(${r1} 40 40) scale(1.4)`}
        />
        <path
          filter={`url(#f-${id})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={c2}
          transform={`translate(0 0) rotate(${r2} 40 40) scale(1.3)`}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>
    </svg>
  );
}

function getBrandfetchLogo(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function CompanyLogo({
  domain,
  company,
  size = 18,
}: {
  domain: string;
  company: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        className="flex items-center justify-center rounded-full bg-[var(--bg-2)] text-[10px] font-semibold text-[var(--fg-3)]"
        style={{ width: size, height: size }}
      >
        {company.slice(0, 1).toUpperCase()}
      </div>
    );
  }

  return (
    <div
      className="overflow-hidden rounded-full"
      style={{ width: size, height: size }}
    >
      <img
        src={getBrandfetchLogo(domain)}
        alt={company}
        onError={() => setFailed(true)}
        className="block h-full w-full object-contain"
        style={{
          width: "100%",
          marginLeft: -1,
          marginTop: -1,
          height: "100%",
        }}
      />
    </div>
  );
}

function SourceLogo({
  source,
  size = 17,
}: {
  source: LeadSource;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const meta = SOURCE_META[source];

  if (failed) {
    return (
      <div
        className="flex items-center justify-center rounded-full bg-[var(--bg-2)] text-[8px] font-semibold text-[var(--fg-3)]"
        style={{ width: size, height: size }}
        title={meta.label}
      >
        {meta.fallback}
      </div>
    );
  }

  return (
    <div
      className="overflow-hidden rounded-full"
      style={{ width: size, height: size }}
      title={meta.label}
    >
      <img
        src={getBrandfetchLogo(meta.domain)}
        alt={meta.label}
        onError={() => setFailed(true)}
        className="block h-full w-full object-contain"
        style={{
          width: "100%",
          marginLeft: -1,
          marginTop: -1,
          height: "100%",
        }}
      />
    </div>
  );
}

function SourceStack({
  sources,
  size = 17,
  maxVisible = 2,
  attachToPrevious = true,
}: {
  sources: LeadSource[];
  size?: number;
  maxVisible?: number;
  attachToPrevious?: boolean;
}) {
  const visible = sources.slice(0, maxVisible);

  return (
    <div className="flex items-center">
      {visible.map((source, index) => (
        <div
          key={`${source}-${index}`}
          className="relative shrink-0 overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]"
          style={{
            width: size,
            height: size,
            marginLeft: index === 0 ? (attachToPrevious ? -4 : 0) : -8,
            zIndex: visible.length - index,
          }}
        >
          <SourceLogo source={source} size={size} />
        </div>
      ))}
    </div>
  );
}

function LeadIdentityMark({ lead }: { lead: LeadRow }) {
  if (lead.entityType === "company" && lead.companyDomain && lead.company) {
    return (
      <div className="flex items-center">
        <div className="flex h-[17px] w-[17px] items-center justify-center overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
          <CompanyLogo
            domain={lead.companyDomain}
            company={lead.company}
            size={17}
          />
        </div>
        <SourceStack sources={lead.sources} size={17} attachToPrevious />
      </div>
    );
  }

  return (
    <div className="flex items-center">
      <SourceStack sources={lead.sources} size={17} attachToPrevious={false} />
    </div>
  );
}

function PersonCell({ lead }: { lead: LeadRow }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="flex h-[18px] w-[18px] items-center justify-center overflow-hidden rounded-full">
        <BoringAvatar name={lead.personName || "—"} size={18} />
      </div>
      <span className="truncate text-sm text-[var(--fg-3)]">
        {lead.personName || "—"}
      </span>
    </div>
  );
}

function RootRow({
  label,
  icon: Icon,
  active,
  valueLabel,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  valueLabel?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
        active
          ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
          : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
      ].join(" ")}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon size={16} className="shrink-0 text-[var(--fg-2)]" />
        <span className="truncate">{label}</span>
      </span>

      <span className="ml-3 flex shrink-0 items-center gap-1 text-xs font-medium text-[var(--fg-2)]">
        {valueLabel ? <span className="truncate">{valueLabel}</span> : null}
        {active && !valueLabel ? (
          <Check size={15} className="text-[var(--fg-3)]" />
        ) : (
          <ChevronRight size={14} />
        )}
      </span>
    </button>
  );
}

export default function WorkspacesPage() {
  const filterMenuRef = useRef<HTMLDivElement | null>(null);

  const [rows, setRows] = useState<LeadRow[]>([]);
  const [query, setQuery] = useState("");
  const [identityFilter, setIdentityFilter] = useState<
    "all" | "anonymous" | "identified"
  >("all");
  const [sortMode, setSortMode] = useState<"recent" | "intent">("recent");

  const [entityFilter, setEntityFilter] = useState<EntityFilter>("all");
  const [regionFilter, setRegionFilter] = useState<RegionFilter>("all");
  const [countryFilter, setCountryFilter] = useState<CountryFilter>("all");
  const [stateFilter, setStateFilter] = useState<StateFilter>("all");
  const [cityFilter, setCityFilter] = useState<CityFilter>("all");

  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [filterView, setFilterView] = useState<FilterView>("root");
  const [filterDirection, setFilterDirection] = useState<1 | -1>(1);
  const [filterSearch, setFilterSearch] = useState("");

  useEffect(() => {
    const auth = getAuth();
    const db = getFirestore();

    let unsubscribeWorkspaces: (() => void) | null = null;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeWorkspaces) {
        unsubscribeWorkspaces();
        unsubscribeWorkspaces = null;
      }

      if (!user) {
        setRows([]);
        return;
      }

      unsubscribeWorkspaces = onSnapshot(
        collection(db, "businesses", user.uid, "Workspaces"),
        (snapshot) => {
          const nextRows = snapshot.docs
            .map((doc, index) =>
              mapWorkspaceDoc(
                doc.id,
                (doc.data() ?? {}) as Record<string, unknown>,
                index
              )
            )
            .sort((a, b) => b.sortTs - a.sortTs);

          setRows(nextRows);
        },
        (error) => {
          console.error("Failed to load workspaces:", error);
          setRows([]);
        }
      );
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeWorkspaces) unsubscribeWorkspaces();
    };
  }, []);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (!filterMenuRef.current) return;
      if (!filterMenuRef.current.contains(event.target as Node)) {
        setIsFilterMenuOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (!isFilterMenuOpen) {
      setFilterView("root");
      setFilterSearch("");
    }
  }, [isFilterMenuOpen]);

  const hasActiveMenuFilter =
    entityFilter !== "all" ||
    regionFilter !== "all" ||
    countryFilter !== "all" ||
    stateFilter !== "all" ||
    cityFilter !== "all";

  const regionLabel = regionFilter === "all" ? "" : regionFilter;

  const countryLabel =
    countryFilter === "all"
      ? ""
      : COUNTRY_FILTER_OPTIONS.find((item) => item.value === countryFilter)
          ?.label ?? "";

  const stateLabel = stateFilter === "all" ? "" : stateFilter;
  const cityLabel = cityFilter === "all" ? "" : cityFilter;

  const filteredRegionOptions = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();

    return REGION_FILTER_OPTIONS.filter((item) =>
      q ? item.label.toLowerCase().includes(q) : true
    );
  }, [filterSearch]);

  const filteredCountryOptions = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();

    return COUNTRY_FILTER_OPTIONS.filter((item) => {
      const matchesRegion =
        regionFilter === "all" ? true : item.region === regionFilter;
      const matchesSearch = q ? item.label.toLowerCase().includes(q) : true;

      return matchesRegion && matchesSearch;
    });
  }, [filterSearch, regionFilter]);

  const filteredStateOptions = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();

    return STATE_FILTER_OPTIONS.filter((item) => {
      const matchesRegion =
        regionFilter === "all" ? true : item.region === regionFilter;
      const matchesCountry =
        countryFilter === "all" ? true : item.countryCode === countryFilter;
      const matchesSearch = q ? item.label.toLowerCase().includes(q) : true;

      return matchesRegion && matchesCountry && matchesSearch;
    });
  }, [countryFilter, filterSearch, regionFilter]);

  const filteredCityOptions = useMemo(() => {
    const q = filterSearch.trim().toLowerCase();

    return CITY_FILTER_OPTIONS.filter((item) => {
      const matchesRegion =
        regionFilter === "all" ? true : item.region === regionFilter;
      const matchesCountry =
        countryFilter === "all" ? true : item.countryCode === countryFilter;
      const matchesState =
        stateFilter === "all" ? true : item.state === stateFilter;
      const matchesSearch = q ? item.label.toLowerCase().includes(q) : true;

      return matchesRegion && matchesCountry && matchesState && matchesSearch;
    });
  }, [countryFilter, filterSearch, regionFilter, stateFilter]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();

    let nextRows = rows.filter((lead) => {
      const matchesQuery =
        !q ||
        lead.name.toLowerCase().includes(q) ||
        lead.lookupText.toLowerCase().includes(q) ||
        lead.personName.toLowerCase().includes(q) ||
        lead.activity.toLowerCase().includes(q) ||
        (lead.company ?? "").toLowerCase().includes(q) ||
        (lead.city ?? "").toLowerCase().includes(q) ||
        (lead.state ?? "").toLowerCase().includes(q);

      const matchesIdentity =
        identityFilter === "all"
          ? true
          : identityFilter === "identified"
            ? lead.identified
            : !lead.identified;

      const matchesEntity =
        entityFilter === "all"
          ? true
          : entityFilter === "people"
            ? lead.entityType === "person"
            : entityFilter === "companies"
              ? lead.entityType === "company"
              : lead.entityType === "community";

      const matchesRegion =
        regionFilter === "all" ? true : lead.region === regionFilter;
      const matchesCountry =
        countryFilter === "all" ? true : lead.countryCode === countryFilter;
      const matchesState =
        stateFilter === "all" ? true : lead.state === stateFilter;
      const matchesCity = cityFilter === "all" ? true : lead.city === cityFilter;

      return (
        matchesQuery &&
        matchesIdentity &&
        matchesEntity &&
        matchesRegion &&
        matchesCountry &&
        matchesState &&
        matchesCity
      );
    });

    if (sortMode === "intent") {
      const weight: Record<LeadRow["intent"], number> = {
        High: 3,
        Medium: 2,
        Low: 1,
      };

      nextRows = [...nextRows].sort(
        (a, b) => weight[b.intent] - weight[a.intent]
      );
    } else {
      nextRows = [...nextRows].sort((a, b) => b.sortTs - a.sortTs);
    }

    return nextRows;
  }, [
    rows,
    cityFilter,
    countryFilter,
    entityFilter,
    identityFilter,
    query,
    regionFilter,
    sortMode,
    stateFilter,
  ]);

  function resetMenuFilters() {
    setEntityFilter("all");
    setRegionFilter("all");
    setCountryFilter("all");
    setStateFilter("all");
    setCityFilter("all");
    setFilterSearch("");
    setFilterView("root");
  }

  function openSubmenu(nextView: Exclude<FilterView, "root">) {
    setFilterDirection(1);
    setFilterSearch("");
    setFilterView(nextView);
  }

  function goBackToRoot() {
    setFilterDirection(-1);
    setFilterSearch("");
    setFilterView("root");
  }

  function toggleEntityFilter(nextValue: Exclude<EntityFilter, "all">) {
    setEntityFilter((current) => (current === nextValue ? "all" : nextValue));
    setIsFilterMenuOpen(false);
  }

  function selectRegion(nextValue: Exclude<RegionFilter, "all">) {
    const next = regionFilter === nextValue ? "all" : nextValue;

    setRegionFilter(next);
    setCountryFilter("all");
    setStateFilter("all");
    setCityFilter("all");
    setIsFilterMenuOpen(false);
  }

  function selectCountry(nextValue: Exclude<CountryFilter, "all">) {
    const next = countryFilter === nextValue ? "all" : nextValue;
    const matchedCountry = COUNTRY_FILTER_OPTIONS.find(
      (item) => item.value === nextValue
    );

    setCountryFilter(next);

    if (next === "all") {
      setStateFilter("all");
      setCityFilter("all");
    } else {
      setRegionFilter(matchedCountry?.region ?? regionFilter);
      setStateFilter("all");
      setCityFilter("all");
    }

    setIsFilterMenuOpen(false);
  }

  function selectState(nextValue: Exclude<StateFilter, "all">) {
    const next = stateFilter === nextValue ? "all" : nextValue;
    const matchedState = STATE_FILTER_OPTIONS.find(
      (item) => item.value === nextValue
    );

    setStateFilter(next);

    if (next === "all") {
      setCityFilter("all");
    } else {
      if (matchedState?.region) setRegionFilter(matchedState.region);
      if (matchedState?.countryCode) setCountryFilter(matchedState.countryCode);
      setCityFilter("all");
    }

    setIsFilterMenuOpen(false);
  }

  function selectCity(nextValue: Exclude<CityFilter, "all">) {
    const next = cityFilter === nextValue ? "all" : nextValue;
    const matchedCity = CITY_FILTER_OPTIONS.find(
      (item) => item.value === nextValue
    );

    setCityFilter(next);

    if (next !== "all") {
      if (matchedCity?.region) setRegionFilter(matchedCity.region);
      if (matchedCity?.countryCode) setCountryFilter(matchedCity.countryCode);
      if (matchedCity?.state) setStateFilter(matchedCity.state);
    }

    setIsFilterMenuOpen(false);
  }

  const submenuTitle =
    filterView === "region"
      ? "Region"
      : filterView === "country"
        ? "Country"
        : filterView === "state"
          ? "State"
          : "City";

  const submenuPlaceholder =
    filterView === "region"
      ? "Search regions..."
      : filterView === "country"
        ? "Search countries..."
        : filterView === "state"
          ? "Search states..."
          : "Search cities...";

  return (
    <div
      className="min-h-screen w-full overflow-x-hidden bg-[var(--background)] text-[var(--fg-3)] antialiased"
      style={
        {
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          ["--background" as any]: "#ffffff",
          ["--background-subtle" as any]: "#fafafa",
          ["--bg-1" as any]: "#ffffff",
          ["--bg-2" as any]: "#f5f5f5",
          ["--bg-3" as any]: "#f0f0f0",
          ["--bg-4" as any]: "#e8e8e8",
          ["--fg-1" as any]: "#b3b3b3",
          ["--fg-2" as any]: "#999999",
          ["--fg-3" as any]: "#666666",
          ["--fg-4" as any]: "#181925",
          ["--bg-a1" as any]: "rgba(0,0,0,0.03)",
          ["--bg-a2" as any]: "rgba(0,0,0,0.05)",
          ["--bg-a3" as any]: "rgba(0,0,0,0.08)",
          ["--fg-4-10" as any]: "rgba(24,25,37,0.10)",
          ["--purple-2" as any]: "#dad9fc",
          ["--purple-4" as any]: "#918df6",
        } as React.CSSProperties
      }
    >
      <div className="relative flex min-h-screen flex-col">
        <main className="flex flex-1 flex-col">
          <div className="flex w-full flex-col items-center justify-center gap-1 pt-20">
            <h1 className="text-2xl font-medium tracking-tight text-[var(--fg-4)]">
              Workspaces
            </h1>

            <p className="text-center text-[15px] text-[var(--fg-3)]">
              <span className="inline-flex items-center gap-1">
                <span>{filteredRows.length}</span>
                <span>created workspaces</span>
              </span>
            </p>
          </div>

          <div className="flex w-full flex-1 flex-col gap-6 pb-32 pt-12">
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-5">
              <div className="flex items-center justify-between gap-4">
                <div className="hidden w-full md:block">
                  <div className="relative">
                    <Search
                      size={14}
                      className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                    />

                    <input
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search workspaces..."
                      className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] pl-8 pr-3 text-sm font-medium text-[var(--fg-4)] outline-none ring-0 transition-all placeholder:text-[var(--fg-1)] focus:outline-2 focus:outline-[var(--purple-4)] focus:ring-2 focus:ring-[var(--purple-2)] md:max-w-72"
                    />
                  </div>
                </div>

                <div className="flex w-full items-center justify-end gap-4">
                  <div className="flex-1 md:flex-none">
                    <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                      <MiniSegment
                        active={identityFilter === "all"}
                        onClick={() => setIdentityFilter("all")}
                      >
                        <UsersRound size={16} />
                      </MiniSegment>

                      <MiniSegment
                        active={identityFilter === "anonymous"}
                        onClick={() => setIdentityFilter("anonymous")}
                      >
                        <Building2 size={16} />
                      </MiniSegment>

                      <MiniSegment
                        active={identityFilter === "identified"}
                        onClick={() => setIdentityFilter("identified")}
                      >
                        <BadgeCheck size={16} />
                      </MiniSegment>
                    </div>
                  </div>

                  <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                    <MiniSegment
                      active={sortMode === "recent"}
                      onClick={() => setSortMode("recent")}
                    >
                      <Clock3 size={16} />
                    </MiniSegment>

                    <MiniSegment
                      active={sortMode === "intent"}
                      onClick={() => setSortMode("intent")}
                    >
                      <Eye size={16} />
                    </MiniSegment>
                  </div>

                  <div className="relative" ref={filterMenuRef}>
                    <button
                      type="button"
                      onClick={() => setIsFilterMenuOpen((prev) => !prev)}
                      className={[
                        "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-all active:scale-[0.99]",
                        isFilterMenuOpen || hasActiveMenuFilter
                          ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                          : "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                      ].join(" ")}
                    >
                      <ListFilter size={16} className="text-[var(--fg-2)]" />
                    </button>

                    <AnimatePresence>
                      {isFilterMenuOpen ? (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.96, y: -6 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.96, y: -6 }}
                          transition={{
                            duration: 0.18,
                            ease: [0.16, 1, 0.3, 1],
                          }}
                          className="absolute right-0 top-[38px] z-50 w-[264px] origin-top-right overflow-hidden rounded-[16px] bg-[var(--background)] text-[var(--fg-2)] shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]"
                        >
                          <motion.div
                            layout
                            transition={{
                              type: "spring",
                              stiffness: 360,
                              damping: 32,
                              mass: 0.7,
                            }}
                            className="overflow-hidden"
                          >
                            <AnimatePresence mode="wait" custom={filterDirection}>
                              {filterView === "root" ? (
                                <motion.div
                                  key="root"
                                  custom={filterDirection}
                                  initial={{ opacity: 0, x: -14 }}
                                  animate={{ opacity: 1, x: 0 }}
                                  exit={{ opacity: 0, x: 14 }}
                                  transition={{
                                    duration: 0.18,
                                    ease: [0.16, 1, 0.3, 1],
                                  }}
                                >
                                  <div className="flex items-center justify-between px-2 pb-2 pt-2.5">
                                    <div className="text-sm font-medium text-[var(--fg-2)]">
                                      Filter leads by
                                    </div>

                                    <button
                                      type="button"
                                      onClick={resetMenuFilters}
                                      className="flex h-5 items-center rounded-md px-1.5 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg-3)]"
                                    >
                                      Reset
                                    </button>
                                  </div>

                                  <div className="p-1.5 pt-0">
                                    <div className="flex flex-col gap-0.5">
                                      {ENTITY_FILTER_OPTIONS.map((item) => {
                                        const Icon = item.icon ?? UsersRound;
                                        const active =
                                          entityFilter === item.value;

                                        return (
                                          <button
                                            key={item.value}
                                            type="button"
                                            onClick={() =>
                                              toggleEntityFilter(item.value)
                                            }
                                            className={[
                                              "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                              active
                                                ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                                : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                            ].join(" ")}
                                          >
                                            <span className="flex min-w-0 items-center gap-2">
                                              <Icon
                                                size={16}
                                                className="shrink-0 text-[var(--fg-2)]"
                                              />
                                              <span className="truncate">
                                                {item.label}
                                              </span>
                                            </span>

                                            <span className="ml-3 shrink-0">
                                              {active ? (
                                                <Check
                                                  size={15}
                                                  className="text-[var(--fg-3)]"
                                                />
                                              ) : null}
                                            </span>
                                          </button>
                                        );
                                      })}

                                      <RootRow
                                        label="Region"
                                        icon={Globe}
                                        active={regionFilter !== "all"}
                                        valueLabel={regionLabel}
                                        onClick={() => openSubmenu("region")}
                                      />

                                      <RootRow
                                        label="Country"
                                        icon={Map}
                                        active={countryFilter !== "all"}
                                        valueLabel={countryLabel}
                                        onClick={() => openSubmenu("country")}
                                      />

                                      <RootRow
                                        label="State"
                                        icon={Building2}
                                        active={stateFilter !== "all"}
                                        valueLabel={stateLabel}
                                        onClick={() => openSubmenu("state")}
                                      />

                                      <RootRow
                                        label="City"
                                        icon={MapPin}
                                        active={cityFilter !== "all"}
                                        valueLabel={cityLabel}
                                        onClick={() => openSubmenu("city")}
                                      />
                                    </div>
                                  </div>
                                </motion.div>
                              ) : (
                                <motion.div
                                  key={filterView}
                                  custom={filterDirection}
                                  initial={{ opacity: 0, x: 14 }}
                                  animate={{ opacity: 1, x: 0 }}
                                  exit={{ opacity: 0, x: -14 }}
                                  transition={{
                                    duration: 0.18,
                                    ease: [0.16, 1, 0.3, 1],
                                  }}
                                >
                                  <div className="flex items-center justify-between px-1.5 pb-2 pt-2.5">
                                    <button
                                      type="button"
                                      onClick={goBackToRoot}
                                      className="flex items-center gap-1 text-sm font-medium text-[var(--fg-2)] transition-colors duration-150 hover:text-[var(--fg-4)]"
                                    >
                                      <ChevronLeft size={16} />
                                      {submenuTitle}
                                    </button>

                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (filterView === "region")
                                          setRegionFilter("all");
                                        if (filterView === "country")
                                          setCountryFilter("all");
                                        if (filterView === "state")
                                          setStateFilter("all");
                                        if (filterView === "city")
                                          setCityFilter("all");
                                      }}
                                      className="flex h-5 items-center rounded-md px-1.5 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg-3)]"
                                    >
                                      Reset
                                    </button>
                                  </div>

                                  <div className="relative px-2 pb-2">
                                    <Search
                                      size={14}
                                      className="pointer-events-none absolute left-5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-1)]"
                                    />

                                    <input
                                      value={filterSearch}
                                      onChange={(e) =>
                                        setFilterSearch(e.target.value)
                                      }
                                      placeholder={submenuPlaceholder}
                                      className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] pl-8 pr-3 text-sm font-medium text-[var(--fg-4)] outline-none ring-0 transition-all placeholder:text-[var(--fg-1)] focus:outline-2 focus:outline-[var(--purple-4)] focus:ring-2 focus:ring-[var(--purple-2)]"
                                    />
                                  </div>

                                  <div className="max-h-[192px] overflow-y-auto px-1.5 pb-1.5 scrollbar-hide">
                                    {filterView === "region"
                                      ? filteredRegionOptions.map((item) => {
                                          const active =
                                            regionFilter === item.value;

                                          return (
                                            <button
                                              key={item.value}
                                              type="button"
                                              onClick={() =>
                                                selectRegion(item.value)
                                              }
                                              className={[
                                                "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                                active
                                                  ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                                  : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                              ].join(" ")}
                                            >
                                              <span className="truncate">
                                                {item.label}
                                              </span>
                                              {active ? (
                                                <Check
                                                  size={15}
                                                  className="text-[var(--fg-3)]"
                                                />
                                              ) : null}
                                            </button>
                                          );
                                        })
                                      : null}

                                    {filterView === "country"
                                      ? filteredCountryOptions.map((item) => {
                                          const active =
                                            countryFilter === item.value;

                                          return (
                                            <button
                                              key={item.value}
                                              type="button"
                                              onClick={() =>
                                                selectCountry(item.value)
                                              }
                                              className={[
                                                "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                                active
                                                  ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                                  : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                              ].join(" ")}
                                            >
                                              <span className="truncate">
                                                {item.label}
                                              </span>
                                              {active ? (
                                                <Check
                                                  size={15}
                                                  className="text-[var(--fg-3)]"
                                                />
                                              ) : null}
                                            </button>
                                          );
                                        })
                                      : null}

                                    {filterView === "state"
                                      ? filteredStateOptions.map((item) => {
                                          const active =
                                            stateFilter === item.value;

                                          return (
                                            <button
                                              key={item.value}
                                              type="button"
                                              onClick={() =>
                                                selectState(item.value)
                                              }
                                              className={[
                                                "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                                active
                                                  ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                                  : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                              ].join(" ")}
                                            >
                                              <span className="truncate">
                                                {item.label}
                                              </span>
                                              {active ? (
                                                <Check
                                                  size={15}
                                                  className="text-[var(--fg-3)]"
                                                />
                                              ) : null}
                                            </button>
                                          );
                                        })
                                      : null}

                                    {filterView === "city"
                                      ? filteredCityOptions.map((item) => {
                                          const active =
                                            cityFilter === item.value;

                                          return (
                                            <button
                                              key={item.value}
                                              type="button"
                                              onClick={() =>
                                                selectCity(item.value)
                                              }
                                              className={[
                                                "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                                active
                                                  ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                                  : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                              ].join(" ")}
                                            >
                                              <span className="truncate">
                                                {item.label}
                                              </span>
                                              {active ? (
                                                <Check
                                                  size={15}
                                                  className="text-[var(--fg-3)]"
                                                />
                                              ) : null}
                                            </button>
                                          );
                                        })
                                      : null}
                                  </div>
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </motion.div>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>
                  </div>
                </div>
              </div>

              <div className="md:hidden">
                <div className="relative">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                  />

                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search workspaces..."
                    className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] pl-8 pr-3 text-sm font-medium text-[var(--fg-4)] outline-none ring-0 transition-all placeholder:text-[var(--fg-1)] focus:outline-2 focus:outline-[var(--purple-4)] focus:ring-2 focus:ring-[var(--purple-2)]"
                  />
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-8">
              <div className="overflow-x-clip">
                <div className="flex flex-col gap-8">
                  <div className="flex flex-col">
                    <div className="-mb-px flex flex-col items-center border-b border-[var(--bg-a1)]">
                      <span className="mx-auto grid w-full max-w-3xl grid-cols-[1.45fr_1.15fr_1fr_minmax(72px,auto)] gap-4 px-5 py-2 text-sm font-medium text-[var(--fg-2)]">
                        <span>Workspace</span>
                        <span className="pl-[52px]">Status</span>
                        <span className="pl-[10px]">People</span>
                        <span className="justify-self-end text-right">
                          Last updated
                        </span>
                      </span>
                    </div>

                    <div className="w-full">
                      {filteredRows.map((lead) => (
                        <div
                          key={lead.id}
                          className="group relative flex h-10 w-full items-center justify-center text-left"
                        >
                          <div
                            className="
                              relative z-10 mx-auto grid h-full w-full max-w-3xl
                              grid-cols-[1.45fr_1.15fr_1fr_minmax(72px,auto)]
                              items-center gap-4 overflow-hidden rounded-[8px] px-5
                              transition-colors group-hover:bg-[rgba(0,0,0,0.03)]
                            "
                          >
                            <div className="flex min-w-0 items-center gap-2 overflow-hidden">
                              <LeadIdentityMark lead={lead} />

                              <div className="min-w-0">
                                <h2 className="truncate text-sm font-medium text-[var(--fg-4)]">
                                  {lead.name}
                                </h2>
                              </div>
                            </div>

                            <div className="ml-10 min-w-0">
                              <ActivityBadge activity={lead.activity} />
                            </div>

                            <div className="min-w-0">
                              <PersonCell lead={lead} />
                            </div>

                            <span className="justify-self-end shrink-0 text-right text-sm text-[var(--fg-2)] md:text-[13px]">
                              {lead.timeAgo}
                            </span>
                          </div>
                        </div>
                      ))}

                      {filteredRows.length === 0 ? (
                        <div className="flex min-h-[160px] items-center justify-center text-sm text-[var(--fg-2)]">
                          No workspaces found.
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}