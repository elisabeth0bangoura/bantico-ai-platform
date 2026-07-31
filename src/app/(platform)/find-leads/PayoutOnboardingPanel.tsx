"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowDownUp,
  BadgeCheck,
  Check,
  Globe2,
  Mail,
  MoreHorizontal,
  Search,
  UserRound,
  Building2,
  X,
} from "lucide-react";

type Prospect = {
  id: string;
  email: string;
  website: string;
  name: string;
  company: string;
  verified: boolean;
};

type ColumnKey = "email" | "website" | "name" | "company";

type LeadResultsPanelProps = {
  open: boolean;
  onClose: () => void;
  className?: string;
};

const STORAGE_KEY = "bantico:prospects:swokei-columns:v5";

const COLUMN_ORDER: ColumnKey[] = ["email", "website", "name", "company"];

const COLUMN_WIDTHS: Record<ColumnKey, number> = {
  email: 250,
  website: 250,
  name: 150,
  company: 300,
};

const COLUMN_DEFINITIONS: Record<
  ColumnKey,
  { label: string; icon: React.ReactNode }
> = {
  email: {
    label: "Email",
    icon: <Mail className="h-[14px] w-[14px]" />,
  },
  website: {
    label: "Website",
    icon: <Globe2 className="h-[14px] w-[14px]" />,
  },
  name: {
    label: "Name",
    icon: <UserRound className="h-[14px] w-[14px]" />,
  },
  company: {
    label: "Company",
    icon: <Building2 className="h-[14px] w-[14px]" />,
  },
};

const INITIAL_PROSPECTS: Prospect[] = [
  {
    id: "prospect-001",
    email: "info@auto-algarve.de",
    website: "https://auto-algarve.de/",
    name: "—",
    company: "Car Algarve GmbH auto repair",
    verified: false,
  },
  {
    id: "prospect-002",
    email: "info@autowerk-frankfurt.de",
    website: "http://www.autowerk-frankfurt.de/",
    name: "—",
    company: "Autowerk Frankfurt",
    verified: false,
  },
  {
    id: "prospect-003",
    email: "adeg-sv@web.de",
    website: "https://www.autoteam-plus.de/",
    name: "—",
    company: "KUZEY Automobile KFZ-Meisterbetrieb",
    verified: false,
  },
  {
    id: "prospect-004",
    email: "info@fahrzeugtechnik-bockenheim.de",
    website: "https://www.fahrzeugtechnik-bockenheim.de/",
    name: "—",
    company: "Fahrzeugtechnik Bockenheim",
    verified: false,
  },
  {
    id: "prospect-005",
    email: "ddabetic@web.de",
    website: "https://www.autowerkstatt-frankfurt.de/",
    name: "—",
    company: "Autowerkstatt Frankfurt",
    verified: false,
  },
  {
    id: "prospect-006",
    email: "info@carpoint-frankfurt.de",
    website: "https://www.carpoint-frankfurt.de/",
    name: "—",
    company: "carpoint-frankfurt GmbH",
    verified: false,
  },
  {
    id: "prospect-007",
    email: "service@kfz-rheinmain.de",
    website: "https://kfz-rheinmain.de/",
    name: "Tobias Klein",
    company: "KFZ Service Rhein-Main",
    verified: false,
  },
  {
    id: "prospect-008",
    email: "kontakt@autoservice-west.de",
    website: "https://autoservice-west.de/",
    name: "—",
    company: "Autoservice West",
    verified: false,
  },
  {
    id: "prospect-009",
    email: "info@main-auto.de",
    website: "https://main-auto.de/",
    name: "—",
    company: "Main Auto Technik GmbH",
    verified: false,
  },
  {
    id: "prospect-010",
    email: "werkstatt@autohaus-nord.de",
    website: "https://autohaus-nord.de/",
    name: "Daniel Weber",
    company: "Autohaus Nord Frankfurt",
    verified: false,
  },
  {
    id: "prospect-011",
    email: "info@citycarservice.de",
    website: "https://citycarservice.de/",
    name: "—",
    company: "City Car Service Frankfurt",
    verified: false,
  },
];

function loadProspects(): Prospect[] {
  if (typeof window === "undefined") return INITIAL_PROSPECTS;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return INITIAL_PROSPECTS;

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return INITIAL_PROSPECTS;

    const valid = parsed.filter(
      (item): item is Prospect =>
        item &&
        typeof item.id === "string" &&
        typeof item.email === "string" &&
        typeof item.website === "string" &&
        typeof item.name === "string" &&
        typeof item.company === "string" &&
        typeof item.verified === "boolean",
    );

    return valid.length ? valid : INITIAL_PROSPECTS;
  } catch {
    return INITIAL_PROSPECTS;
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

export default function LeadResultsPanel({
  open,
  onClose,
  className = "",
}: LeadResultsPanelProps) {
  const [prospects, setProspects] = useState<Prospect[]>(INITIAL_PROSPECTS);
  const [hydrated, setHydrated] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [sortAscending, setSortAscending] = useState(true);

  useEffect(() => {
    setProspects(loadProspects());
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prospects));
  }, [hydrated, prospects]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const rows = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    const filtered = prospects.filter((prospect) => {
      if (!normalized) return true;

      return [
        prospect.email,
        prospect.website,
        prospect.name,
        prospect.company,
      ].some((value) => value.toLowerCase().includes(normalized));
    });

    return [...filtered].sort((a, b) => {
      const result = a.company.localeCompare(b.company);
      return sortAscending ? result : -result;
    });
  }, [prospects, query, sortAscending]);

  const allSelected =
    rows.length > 0 && rows.every((prospect) => selectedIds.has(prospect.id));
  const someSelected =
    !allSelected && rows.some((prospect) => selectedIds.has(prospect.id));

  const totalWidth = COLUMN_ORDER.reduce(
    (total, column) => total + COLUMN_WIDTHS[column],
    0,
  );

  const totalLeads = prospects.length;
  const noEmail = prospects.filter((prospect) => !prospect.email.trim()).length;
  const noWebsite = prospects.filter((prospect) => !prospect.website.trim()).length;
  const emailChecks = prospects.filter((prospect) => prospect.email.trim()).length;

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

      if (allSelected) rows.forEach((prospect) => next.delete(prospect.id));
      else rows.forEach((prospect) => next.add(prospect.id));

      return next;
    });
  }

  function verifyEmails() {
    const idsToVerify = selectedIds.size
      ? selectedIds
      : new Set(rows.map((prospect) => prospect.id));

    setProspects((current) =>
      current.map((prospect) =>
        idsToVerify.has(prospect.id)
          ? { ...prospect, verified: true }
          : prospect,
      ),
    );
  }

  function renderCell(prospect: Prospect, column: ColumnKey) {
    const base =
      "h-[40px] border-b border-r border-[#ececef] bg-white px-[10px] align-middle";

    if (column === "email") {
      return (
        <td
          key={column}
          className={`${base} sticky left-0 z-20 bg-white`}
        >
          <div className="flex min-w-0 items-center gap-[9px]">
            <Checkbox
              checked={selectedIds.has(prospect.id)}
              label={`Select ${prospect.email || prospect.company}`}
              onChange={() => toggleRow(prospect.id)}
            />
            <span className="min-w-0 truncate text-[13px] text-[#303236]">
              {prospect.email || "—"}
            </span>
            {prospect.verified ? (
              <BadgeCheck className="ml-auto h-[14px] w-[14px] shrink-0 text-[#55b83f]" />
            ) : null}
          </div>
        </td>
      );
    }

    if (column === "website") {
      return (
        <td key={column} className={base}>
          {prospect.website ? (
            <a
              href={prospect.website}
              target="_blank"
              rel="noreferrer"
              className="block truncate text-[13px] text-[#303236] underline decoration-[#d5d6d9] underline-offset-[3px]"
              title={prospect.website}
            >
              {prospect.website}
            </a>
          ) : (
            <span className="text-[13px] text-[#a1a3a7]">—</span>
          )}
        </td>
      );
    }

    if (column === "name") {
      return (
        <td key={column} className={base}>
          <span className="block truncate text-[13px] text-[#303236]">
            {prospect.name || "—"}
          </span>
        </td>
      );
    }

    return (
      <td key={column} className={base}>
        <span className="block truncate text-[13px] text-[#303236]">
          {prospect.company || "—"}
        </span>
      </td>
    );
  }

  if (!open) return null;

  return (
    <main
      className={[
        "relative isolate flex h-full max-h-full min-h-0 w-full max-w-full min-w-0 flex-col overflow-hidden border-l border-[#ececef] bg-white text-[#101112]",
        className,
      ].join(" ")}
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-[#ececef] bg-white px-[12px]">
        <div className="flex min-w-0 items-center gap-[7px]">
          <span className="flex h-[20px] w-[20px] items-center justify-center rounded-[6px] bg-[#e7f8ef] text-[#159765]">
            <Building2 className="h-[13px] w-[13px]" />
          </span>
          <h1 className="truncate text-[13px] font-[550] text-[#26272a]">
            Prospects
          </h1>
        </div>

        <button
          type="button"
          aria-label="Close results panel"
          onClick={onClose}
          className="flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#77797d] hover:bg-black/[0.05]"
        >
          <X className="h-[15px] w-[15px]" />
        </button>
      </header>

      <div className="grid shrink-0 grid-cols-2 gap-[8px] border-b border-[#ececef] bg-white p-[10px] xl:grid-cols-4">
        {[
          [String(totalLeads), "Total leads"],
          [String(noEmail), "No email"],
          [String(noWebsite), "No website"],
          [String(emailChecks), "Email checks"],
        ].map(([value, label]) => (
          <div
            key={label}
            className="min-w-0 rounded-[10px] border border-[#e5e6e8] bg-white px-[12px] py-[10px]"
          >
            <div className="text-[23px] font-[600] leading-none tracking-[-0.04em] text-[#17181a]">
              {value}
            </div>
            <div className="mt-[5px] truncate text-[11px] text-[#888a8e]">
              {label}
            </div>
          </div>
        ))}
      </div>

      <div className="flex h-[44px] min-w-0 shrink-0 items-center gap-[8px] overflow-x-auto border-b border-[#ececef] bg-white px-[10px]">
        <button
          type="button"
          onClick={() => setSortAscending((value) => !value)}
          className="inline-flex h-[28px] shrink-0 items-center gap-[5px] rounded-[7px] border border-[#e2e3e6] bg-white px-[8px] text-[13px] text-[#4e5054]"
        >
          <ArrowDownUp className="h-[13px] w-[13px] text-[#8a8c90]" />
          <span className="text-[#74767a]">Sorted by</span>
          <span className="font-[500] text-[#303236]">Company</span>
          <span className="text-[11px] text-[#8a8c90]">
            {sortAscending ? "↑" : "↓"}
          </span>
        </button>

        <div className="ml-auto flex h-[28px] w-[220px] min-w-[150px] shrink-0 items-center gap-[7px] rounded-[7px] border border-[#e2e3e6] bg-white px-[8px]">
          <Search className="h-[13px] w-[13px] text-[#929498]" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find in view"
            className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a1a3a7]"
          />
          {query ? (
            <button type="button" onClick={() => setQuery("")}>
              <X className="h-[13px] w-[13px] text-[#929498]" />
            </button>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-white">
        <div className="h-full w-full overflow-auto overscroll-contain bg-white">
          <table
            className="table-fixed border-separate border-spacing-0 text-[13px]"
            style={{ width: totalWidth, minWidth: "100%" }}
          >
            <colgroup>
              {COLUMN_ORDER.map((column) => (
                <col key={column} style={{ width: COLUMN_WIDTHS[column] }} />
              ))}
            </colgroup>

            <thead className="sticky top-0 z-40 bg-white">
              <tr>
                {COLUMN_ORDER.map((column) => {
                  const definition = COLUMN_DEFINITIONS[column];

                  return (
                    <th
                      key={column}
                      className={[
                        "relative h-[40px] select-none border-b border-r border-[#ececef] bg-white px-[10px] text-left text-[13px] font-[450] text-[#77797d]",
                        column === "email" ? "sticky left-0 z-50" : "",
                      ].join(" ")}
                    >
                      <div className="flex min-w-0 items-center gap-[7px]">
                        {column === "email" ? (
                          <Checkbox
                            checked={allSelected}
                            indeterminate={someSelected}
                            label="Select all prospects"
                            onChange={toggleAll}
                          />
                        ) : null}
                        <span className="shrink-0 text-[#929498]">
                          {definition.icon}
                        </span>
                        <span className="truncate">{definition.label}</span>
                        <MoreHorizontal className="ml-auto h-[13px] w-[13px] text-[#a1a3a7]" />
                      </div>
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {rows.map((prospect) => (
                <tr key={prospect.id}>
                  {COLUMN_ORDER.map((column) => renderCell(prospect, column))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex h-[52px] shrink-0 items-center border-t border-[#ececef] bg-white px-[10px]">
        <button
          type="button"
          onClick={verifyEmails}
          className="inline-flex h-[32px] items-center gap-[6px] rounded-[7px] bg-[#72d84c] px-[12px] text-[13px] font-[600] text-white hover:brightness-95"
        >
          <BadgeCheck className="h-[14px] w-[14px]" />
          Verify emails
          <span className="font-[400] text-white/85">· 1 credit per email</span>
        </button>
      </div>
    </main>
  );
}