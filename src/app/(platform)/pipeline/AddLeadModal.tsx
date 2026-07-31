"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Building2,
  Calendar,
  Check,
  ChevronDown,
  CircleDot,
  DollarSign,
  FileText,
  Globe2,
  Loader2,
  Plus,
  Search,
  StickyNote,
  UserRound,
  X,
} from "lucide-react";

type AddLeadSource = "LinkedIn" | "Email" | "Referral" | "Website" | "Other";

type AddLeadPaymentStatus = "Paid" | "Unpaid" | "Draft" | "Overdue" | "—";

export type AddLeadStageOption = {
  id: string;
  label: string;
  dot: string;
  stages?: string[];
  defaultStage: string;
};

export type AddLeadModalData = {
  name: string;
  company: string;
  website?: string;
  email?: string;
  location?: string;
  source: AddLeadSource;
  stage: string;
  lastContacted: string | null;
  notes: string;
  assignedTo: string;
  revenue?: string;
  payment?: AddLeadPaymentStatus;

  companyDomain?: string;
  logoUrl?: string;
  contactName?: string;
  priority?: string;
  priorityColor?: string;
  contractValue?: string;
  projectedCloseDate?: string | null;
  closeConfidence?: number;
  closeLostReason?: string;
};

type AddLeadModalProps = {
  open: boolean;
  stages: AddLeadStageOption[];
  defaultStage?: string;
  title?: string;
  onClose: () => void;
  onSave: (stage: string, data: AddLeadModalData) => Promise<void> | void;
};

type DropdownKind = "stage" | "owner" | "priority" | null;

type DropdownOption = {
  value: string;
  label: string;
  dot?: string;
  color?: string;
};

type TagOption = {
  label: string;
  color: string;
};

type CompanySuggestion = {
  id: string;
  name: string;
  domain: string;
  logoUrl: string;
  icon?: string;
  claimed?: boolean;
  source: "brandfetch";
};

const OWNERS = ["Alex Smith", "Elisabeth Bangoura", "Unassigned"];

const TAG_COLORS = [
  "#EFBBA7",
  "#A7DDEE",
  "#B2E4B8",
  "#BDE4DD",
  "#ECAFC6",
  "#CBB0E0",
] as const;

const DEFAULT_PRIORITY_COLOR_BY_LABEL: Record<string, string> = {
  Low: "#EFBBA7",
  Medium: "#BDE4DD",
  High: "#ECAFC6",
};

const DEFAULT_PRIORITY_OPTIONS: TagOption[] = [
  { label: "Low", color: "#EFBBA7" },
  { label: "Medium", color: "#BDE4DD" },
  { label: "High", color: "#ECAFC6" },
];

function getTodayDateInput() {
  const d = new Date();

  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
    2,
    "0",
  )}-${String(d.getDate()).padStart(2, "0")}`;
}

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function isLikelyDomain(value: string) {
  const domain = normalizeDomain(value);

  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain);
}

function googleFaviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    domain,
  )}&sz=64`;
}

function formatMoneyValue(value: string) {
  const raw = value.trim();

  if (!raw) return "Revenue";

  return raw.toLowerCase().startsWith("usd") ? raw : `USD ${raw}`;
}

function getTagStyle(color?: string): React.CSSProperties {
  return {
    backgroundColor: color || TAG_COLORS[0],
    color: "#3D3935",
  };
}

function cn(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(" ");
}

function normalizeDefaultPriorityColors(options: TagOption[]) {
  return options.map((option) => {
    const defaultColor = DEFAULT_PRIORITY_COLOR_BY_LABEL[option.label];

    if (!defaultColor) return option;

    return {
      ...option,
      color: defaultColor,
    };
  });
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="mb-2 block text-[13px] font-medium text-[#4A4A52]">
      {children}
    </span>
  );
}

function LogoMark({
  logoUrl,
  domain,
  label,
  size = 18,
}: {
  logoUrl?: string;
  domain?: string;
  label: string;
  size?: number;
}) {
  const [failed, setFailed] = useState(false);
  const cleanDomain = normalizeDomain(domain || "");
  const fallbackSrc = cleanDomain ? googleFaviconUrl(cleanDomain) : "";
  const src = !failed && logoUrl ? logoUrl : fallbackSrc;

  if (!src) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-[6px] bg-[#F1F1F1] text-[10px] font-semibold text-black/45 ring-1 ring-black/[0.06]"
        style={{ width: size, height: size }}
      >
        {cleanText(label).slice(0, 1).toUpperCase() || "C"}
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-[6px] bg-white ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

function InputShell({
  icon,
  children,
  focused = false,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  focused?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[40px] items-center gap-2 rounded-[12px] border bg-white px-3 transition",
        focused
          ? "border-[#8677FF] shadow-[0_0_0_3px_rgba(134,119,255,0.10)]"
          : "border-[#E8E8EC]",
      )}
    >
      {icon ? <span className="shrink-0 text-[#A0A0A8]">{icon}</span> : null}
      {children}
    </div>
  );
}

function MiniPill({
  children,
  className = "",
  style,
}: {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-[5px] px-2 py-[3px] text-[12px] font-medium",
        className,
      )}
      style={style}
    >
      {children}
    </span>
  );
}

function RecordTypePill() {
  return (
    <span className="inline-flex h-[22px] items-center gap-1 rounded-[6px] bg-[#F0EEFF] px-2 text-[12px] font-medium text-[#4F3BF4]">
      <Building2 size={12} strokeWidth={2} />
      Company
    </span>
  );
}

function CompanyPickerDropdown({
  open,
  query,
  loading,
  suggestions,
  selectedCompany,
  onSelect,
  onUseTypedCompany,
}: {
  open: boolean;
  query: string;
  loading: boolean;
  suggestions: CompanySuggestion[];
  selectedCompany: CompanySuggestion | null;
  onSelect: (record: CompanySuggestion) => void;
  onUseTypedCompany: () => void;
}) {
  if (!open) return null;

  const typed = query.trim();

  return (
    <motion.div
      initial={{ opacity: 0, y: -4, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -4, scale: 0.985 }}
      transition={{ duration: 0.12 }}
      className="absolute left-0 right-0 top-[calc(100%+6px)] z-[280] overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-2 shadow-[0_14px_40px_rgba(24,25,37,0.14),0_1px_2px_rgba(24,25,37,0.06)]"
    >
      <div className="mb-1 px-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-black/35">
        Records
      </div>

      <div className="max-h-[310px] overflow-y-auto px-2">
        {loading ? (
          <div className="flex h-16 items-center justify-center gap-2 text-[13px] font-medium text-black/45">
            <Loader2 className="h-4 w-4 animate-spin" />
            Searching companies...
          </div>
        ) : null}

        {!loading && suggestions.length > 0
          ? suggestions.map((record) => {
              const selected = selectedCompany?.id === record.id;

              return (
                <button
                  key={`${record.id}-${record.domain}`}
                  type="button"
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onSelect(record);
                  }}
                  className={cn(
                    "flex h-9 w-full items-center gap-2 rounded-[7px] px-2 text-left transition",
                    selected ? "bg-[#F1F2F4]" : "hover:bg-black/[0.035]",
                  )}
                >
                  <LogoMark
                    logoUrl={record.logoUrl}
                    domain={record.domain}
                    label={record.name}
                    size={22}
                  />

                  <span className="min-w-0 flex-1">
                    <span className="text-[15px] font-medium tracking-[-0.01em] text-[#202020]">
                      {record.name}
                    </span>
                    <span className="ml-2 text-[13px] font-medium text-black/35">
                      {record.domain}
                    </span>
                  </span>

                  <RecordTypePill />
                </button>
              );
            })
          : null}

        {!loading && typed && suggestions.length === 0 ? (
          <div className="px-2 py-3">
            <div className="mb-2 text-[13px] font-medium text-black/40">
              No company found.
            </div>

            <button
              type="button"
              onMouseDown={(event) => {
                event.preventDefault();
                onUseTypedCompany();
              }}
              className="flex h-9 w-full items-center gap-2 rounded-[7px] px-2 text-left transition hover:bg-black/[0.035]"
            >
              <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-[6px] bg-[#F1F1F1] text-[10px] font-semibold text-black/45 ring-1 ring-black/[0.06]">
                {typed.slice(0, 1).toUpperCase() || "C"}
              </span>

              <span className="min-w-0 flex-1">
                <span className="text-[15px] font-medium tracking-[-0.01em] text-[#202020]">
                  Use “{typed}”
                </span>
                <span className="ml-2 text-[13px] font-medium text-black/35">
                  no domain yet
                </span>
              </span>
            </button>
          </div>
        ) : null}
      </div>

      <div className="mt-2 flex h-10 items-center border-t border-black/[0.06] px-3">
        <div className="flex items-center gap-1.5 text-[12px] font-medium text-black/45">
          <span className="grid h-5 w-5 place-items-center rounded-md border border-black/[0.08] bg-[#F8F8F8] text-[12px]">
            ↑
          </span>
          <span className="grid h-5 w-5 place-items-center rounded-md border border-black/[0.08] bg-[#F8F8F8] text-[12px]">
            ↓
          </span>
          <span>Navigate</span>
        </div>

        <button
          type="button"
          onMouseDown={(event) => {
            event.preventDefault();

            if (selectedCompany) {
              onSelect(selectedCompany);
              return;
            }

            if (suggestions[0]) {
              onSelect(suggestions[0]);
              return;
            }

            onUseTypedCompany();
          }}
          className="ml-auto inline-flex h-8 items-center gap-1 rounded-[7px] bg-[#8677FF] px-3 text-[14px] font-medium text-white shadow-sm hover:bg-[#5F52EE]"
        >
          Select record
          <span className="text-[13px] opacity-80">↵</span>
        </button>
      </div>
    </motion.div>
  );
}

function CustomDropdown({
  label,
  icon,
  value,
  placeholder,
  options,
  open,
  searchable = false,
  creatable = false,
  variant = "plain",
  onOpenChange,
  onChange,
  onCreateOption,
  onUpdateOptionColor,
}: {
  label: string;
  icon?: React.ReactNode;
  value: string;
  placeholder: string;
  options: DropdownOption[];
  open: boolean;
  searchable?: boolean;
  creatable?: boolean;
  variant?: "plain" | "stage" | "tag";
  onOpenChange: (open: boolean) => void;
  onChange: (value: string) => void;
  onCreateOption?: (label: string, color: string) => void;
  onUpdateOptionColor?: (value: string, color: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [createColor, setCreateColor] = useState<string>(TAG_COLORS[0]);

  const selectedOption = options.find((item) => item.value === value);
  const selectedLabel = selectedOption?.label || value;
  const selectedColor = selectedOption?.color || TAG_COLORS[0];

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase();

    if (!q) return options;

    return options.filter((item) => item.label.toLowerCase().includes(q));
  }, [options, query]);

  const canCreate =
    creatable &&
    query.trim() &&
    !options.some(
      (item) => item.label.toLowerCase() === query.trim().toLowerCase(),
    );

  useEffect(() => {
    if (!open) {
      setQuery("");
      setCreateColor(TAG_COLORS[0]);
    }
  }, [open]);

  function handleCreate() {
    const next = query.trim();

    if (!next) return;

    onCreateOption?.(next, createColor);
    setQuery("");
    setCreateColor(TAG_COLORS[0]);
    onOpenChange(false);
  }

  function handleSelect(valueToSelect: string) {
    onChange(valueToSelect);
    onOpenChange(false);
  }

  function renderSelectedValue() {
    if (!selectedLabel) {
      return (
        <span className="truncate text-[15px] text-[#A8A8B0]">
          {placeholder}
        </span>
      );
    }

    if (variant === "stage") {
      return (
        <>
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor: selectedOption?.dot || "#C7C7CF",
            }}
          />
          <span className="truncate text-[15px] text-[#1E1E24]">
            {selectedLabel}
          </span>
        </>
      );
    }

    if (variant === "tag") {
      return (
        <span
          className="inline-flex items-center gap-1 rounded-[5px] px-2 py-[3px] text-[12px] font-medium"
          style={getTagStyle(selectedColor)}
        >
          <span>{selectedLabel}</span>

          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onChange("");
              onOpenChange(false);
            }}
            className="ml-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-[4px] text-[#3D3935]/60 transition hover:bg-black/10 hover:text-[#3D3935]"
            aria-label={`Remove ${selectedLabel}`}
          >
            ×
          </button>
        </span>
      );
    }

    return (
      <span className="truncate text-[15px] text-[#1E1E24]">
        {selectedLabel}
      </span>
    );
  }

  return (
    <div className="relative" data-custom-dropdown-root="true">
      <FieldLabel>{label}</FieldLabel>

      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpenChange(!open)}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            onOpenChange(!open);
          }
        }}
        className={cn(
          "flex min-h-[40px] w-full cursor-pointer items-center gap-2 rounded-[12px] border bg-white px-3 text-left transition",
          open
            ? "border-[#8677FF] shadow-[0_0_0_3px_rgba(134,119,255,0.10)]"
            : "border-[#E8E8EC]",
        )}
      >
        {icon ? (
          <span className="shrink-0 text-[#A0A0A8]">{icon}</span>
        ) : null}

        <div className="flex min-w-0 flex-1 items-center gap-2">
          {renderSelectedValue()}
        </div>

        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-[#9B9BA3] transition",
            open ? "rotate-180" : "",
          )}
        />
      </div>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.12 }}
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[260] overflow-hidden rounded-[12px] border border-[#E8E8E8] bg-white py-1 shadow-[0_14px_40px_rgba(24,25,37,0.14),0_1px_2px_rgba(24,25,37,0.06)]"
          >
            {searchable ? (
              <div className="flex h-10 items-center gap-2 border-b border-[#EFEFEF] px-3">
                <Search className="h-4 w-4 shrink-0 text-[#A1A1AA]" />
                <input
                  autoFocus
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && canCreate) {
                      event.preventDefault();
                      handleCreate();
                    }

                    if (event.key === "Escape") {
                      event.preventDefault();
                      onOpenChange(false);
                    }
                  }}
                  placeholder="Search..."
                  className="h-full min-w-0 flex-1 bg-transparent text-[14px] text-[#181925] outline-none placeholder:text-[#A8A8B0]"
                />
              </div>
            ) : null}

            <div className="max-h-[220px] overflow-y-auto py-1">
              {filteredOptions.map((item) => {
                const active = item.value === value;

                return (
                  <div
                    key={item.value}
                    role="button"
                    tabIndex={0}
                    onClick={() => handleSelect(item.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        handleSelect(item.value);
                      }
                    }}
                    className={cn(
                      "flex min-h-9 w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-[14px] font-medium text-[#2F2F35] transition hover:bg-[#F7F7F7]",
                      active ? "bg-[#F5F3FF]" : "",
                    )}
                  >
                    {variant === "stage" ? (
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: item.dot || "#C7C7CF" }}
                      />
                    ) : null}

                    {variant === "tag" ? (
                      <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                        <MiniPill style={getTagStyle(item.color)}>
                          {item.label}
                        </MiniPill>

                        {onUpdateOptionColor ? (
                          <div
                            className="flex shrink-0 items-center gap-1"
                            onClick={(event) => event.stopPropagation()}
                          >
                            {TAG_COLORS.map((color) => {
                              const colorActive = item.color === color;

                              return (
                                <button
                                  key={`${item.value}-${color}`}
                                  type="button"
                                  onClick={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    onUpdateOptionColor(item.value, color);
                                  }}
                                  className={cn(
                                    "h-4 w-4 rounded-[5px] transition hover:scale-[1.08]",
                                    colorActive
                                      ? "ring-2 ring-[#8677FF] ring-offset-1"
                                      : "ring-1 ring-black/5",
                                  )}
                                  style={{ backgroundColor: color }}
                                  aria-label={`Set ${item.label} color`}
                                />
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <span className="min-w-0 flex-1 truncate">
                        {item.label}
                      </span>
                    )}

                    {active ? (
                      <Check className="ml-auto h-4 w-4 shrink-0 text-[#8677FF]" />
                    ) : null}
                  </div>
                );
              })}

              {filteredOptions.length === 0 ? (
                <div className="px-3 py-2 text-[13px] font-medium text-[#999]">
                  No options found
                </div>
              ) : null}
            </div>

            {canCreate ? (
              <div className="border-t border-[#EFEFEF]">
                <div className="px-3 py-2">
                  <div className="mb-2 text-[12px] font-medium text-[#8A8A8F]">
                    New option color
                  </div>

                  <div className="flex items-center gap-2">
                    {TAG_COLORS.map((color) => {
                      const active = createColor === color;

                      return (
                        <button
                          key={color}
                          type="button"
                          onClick={() => setCreateColor(color)}
                          className={cn(
                            "flex h-6 w-6 items-center justify-center rounded-[7px] transition hover:scale-[1.04]",
                            active ? "ring-2 ring-[#8677FF] ring-offset-2" : "",
                          )}
                          style={{ backgroundColor: color }}
                          aria-label={`Use color ${color}`}
                        >
                          {active ? (
                            <Check className="h-3.5 w-3.5 text-[#3D3935]" />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleCreate}
                  className="flex h-10 w-full items-center gap-2 border-t border-[#EFEFEF] px-3 text-left text-[14px] font-medium text-[#181925] transition hover:bg-[#F7F7F7]"
                >
                  <Plus className="h-4 w-4 text-[#777]" />
                  <span>Create new option</span>

                  <MiniPill className="ml-auto" style={getTagStyle(createColor)}>
                    {query.trim()}
                  </MiniPill>
                </button>
              </div>
            ) : creatable ? (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setCreateColor(TAG_COLORS[0]);
                }}
                className="flex h-10 w-full items-center gap-2 border-t border-[#EFEFEF] px-3 text-left text-[14px] font-medium text-[#181925] transition hover:bg-[#F7F7F7]"
              >
                <Plus className="h-4 w-4 text-[#777]" />
                Create new option
              </button>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

export default function AddLeadModal({
  open,
  stages,
  defaultStage,
  title = "Add lead",
  onClose,
  onSave,
}: AddLeadModalProps) {
  const companyRef = useRef<HTMLInputElement>(null);
  const companyFieldRef = useRef<HTMLLabelElement>(null);

  const firstStage =
    stages[0]?.defaultStage || stages[0]?.label || "Prospecting";

  const [company, setCompany] = useState("");
  const [selectedCompany, setSelectedCompany] =
    useState<CompanySuggestion | null>(null);
  const [companyPickerOpen, setCompanyPickerOpen] = useState(false);
  const [companySuggestions, setCompanySuggestions] = useState<
    CompanySuggestion[]
  >([]);
  const [companySearchLoading, setCompanySearchLoading] = useState(false);

  const [stage, setStage] = useState(defaultStage || firstStage);
  const [contactName, setContactName] = useState("");
  const [assignedTo, setAssignedTo] = useState(OWNERS[0]);
  const [priority, setPriority] = useState("");
  const [priorityOptions, setPriorityOptions] = useState<TagOption[]>(() =>
    normalizeDefaultPriorityColors(DEFAULT_PRIORITY_OPTIONS),
  );
  const [contractValue, setContractValue] = useState("");
  const [projectedCloseDate, setProjectedCloseDate] = useState("");
  const [closeConfidence, setCloseConfidence] = useState(0);
  const [closeLostReason, setCloseLostReason] = useState("");
  const [notes, setNotes] = useState("");
  const [focusedField, setFocusedField] = useState("");
  const [openDropdown, setOpenDropdown] = useState<DropdownKind>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const stageOptions = useMemo<DropdownOption[]>(() => {
    return stages.map((item) => ({
      value: item.defaultStage || item.label,
      label: item.label,
      dot: item.dot,
    }));
  }, [stages]);

  const ownerOptions = useMemo<DropdownOption[]>(() => {
    return OWNERS.map((owner) => ({
      value: owner,
      label: owner,
    }));
  }, []);

  const priorityDropdownOptions = useMemo<DropdownOption[]>(() => {
    return priorityOptions.map((item) => ({
      value: item.label,
      label: item.label,
      color: item.color,
    }));
  }, [priorityOptions]);

  const activeStage = useMemo(() => {
    return (
      stages.find(
        (item) =>
          item.defaultStage === stage ||
          item.label === stage ||
          item.stages?.includes(stage),
      ) || stages[0]
    );
  }, [stage, stages]);

  const selectedPriorityOption = useMemo(() => {
    return priorityOptions.find((item) => item.label === priority);
  }, [priority, priorityOptions]);

  const activeCompanyDomain = selectedCompany?.domain || "";

  useEffect(() => {
    setPriorityOptions((previous) => normalizeDefaultPriorityColors(previous));
  }, []);

  useEffect(() => {
    if (!open) return;

    setCompany("");
    setSelectedCompany(null);
    setCompanyPickerOpen(false);
    setCompanySuggestions([]);
    setCompanySearchLoading(false);
    setStage(defaultStage || firstStage);
    setContactName("");
    setAssignedTo(OWNERS[0]);
    setPriority("");
    setContractValue("");
    setProjectedCloseDate("");
    setCloseConfidence(0);
    setCloseLostReason("");
    setNotes("");
    setFocusedField("");
    setOpenDropdown(null);
    setSaving(false);
    setError("");

    window.setTimeout(() => companyRef.current?.focus(), 80);
  }, [open, defaultStage, firstStage]);

  useEffect(() => {
    if (!open) return;

    const query = company.trim();

    if (!companyPickerOpen || selectedCompany?.name === query) return;

    if (query.length < 2) {
      setCompanySuggestions([]);
      setCompanySearchLoading(false);
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(async () => {
      setCompanySearchLoading(true);

      try {
        const response = await fetch(
          `/api/company-search?q=${encodeURIComponent(query)}`,
        );
        const json = (await response.json()) as {
          results?: CompanySuggestion[];
        };

        if (cancelled) return;

        setCompanySuggestions(Array.isArray(json.results) ? json.results : []);
      } catch (error) {
        if (!cancelled) {
          console.error("Company search failed:", error);
          setCompanySuggestions([]);
        }
      } finally {
        if (!cancelled) {
          setCompanySearchLoading(false);
        }
      }
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [company, companyPickerOpen, open, selectedCompany?.name]);

  useEffect(() => {
    if (!open) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();

      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void handleSave();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  });

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: PointerEvent) {
      const target = event.target as HTMLElement | null;

      if (!target?.closest("[data-custom-dropdown-root='true']")) {
        setOpenDropdown(null);
      }

      if (
        companyFieldRef.current &&
        target &&
        !companyFieldRef.current.contains(target)
      ) {
        setCompanyPickerOpen(false);
      }
    }

    document.addEventListener("pointerdown", handlePointerDown, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
    };
  }, [open]);

  function addPriorityOption(label: string, color: string) {
    const next = label.trim();

    if (!next) return;

    setPriorityOptions((previous) => {
      const exists = previous.some(
        (item) => item.label.toLowerCase() === next.toLowerCase(),
      );

      if (exists) return previous;

      return [...previous, { label: next, color }];
    });

    setPriority(next);
  }

  function updatePriorityColor(value: string, color: string) {
    if (!value) return;

    setPriorityOptions((previous) =>
      previous.map((item) =>
        item.label === value ? { ...item, color } : item,
      ),
    );
  }

  function selectCompanySuggestion(record: CompanySuggestion) {
    setSelectedCompany(record);
    setCompany(record.name);
    setCompanyPickerOpen(false);
    setFocusedField("");
    setError("");
  }

  function useTypedCompany() {
    const trimmed = company.trim();

    if (!trimmed) return;

    const domain = isLikelyDomain(trimmed) ? normalizeDomain(trimmed) : "";

    if (domain) {
      setSelectedCompany({
        id: domain,
        name: domain,
        domain,
        logoUrl: googleFaviconUrl(domain),
        source: "brandfetch",
      });
    } else {
      setSelectedCompany(null);
    }

    setCompanyPickerOpen(false);
  }

  async function handleSave() {
    const trimmedCompany = company.trim();

    if (!trimmedCompany) {
      setError("Add a company first.");
      return;
    }

    if (saving) return;

    const selectedStage = stage || firstStage;
    const chosenCompany = selectedCompany;
    const domain =
      chosenCompany?.domain ||
      (isLikelyDomain(trimmedCompany) ? normalizeDomain(trimmedCompany) : "");

    const cleanCompanyName = chosenCompany?.name || trimmedCompany;
    const logoUrl =
      chosenCompany?.logoUrl || (domain ? googleFaviconUrl(domain) : "");

    setSaving(true);
    setError("");

    try {
      await onSave(selectedStage, {
        name: cleanCompanyName,
        company: cleanCompanyName,
        website: domain,
        companyDomain: domain,
        logoUrl,
        email: "",
        location: "",
        source: "Other",
        stage: selectedStage,
        lastContacted: getTodayDateInput(),
        notes: notes.trim(),
        assignedTo: assignedTo.trim(),
        revenue: formatMoneyValue(contractValue),
        payment: "Unpaid",

        contactName: contactName.trim(),
        priority,
        priorityColor: selectedPriorityOption?.color || "",
        contractValue: contractValue.trim(),
        projectedCloseDate: projectedCloseDate || null,
        closeConfidence,
        closeLostReason: closeLostReason.trim(),
      });

      onClose();
    } catch (err) {
      console.error("Failed to add lead:", err);
      setError("Could not add this lead. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-[220] flex items-center justify-center bg-[rgba(15,15,20,0.08)] p-6 backdrop-blur-[2px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.99 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="flex h-[min(82vh,720px)] w-[min(790px,calc(100vw-32px))] flex-col overflow-hidden rounded-[18px] border border-[#E8E8EC] bg-white shadow-[0_10px_35px_rgba(0,0,0,0.08)]"
          >
            <div className="flex h-12 items-center justify-between border-b border-[#ECECEF] px-5">
              <div className="flex min-w-0 items-center gap-2">
                <span className="text-[14px] font-semibold text-[#1E1E24]">
                  {title}
                </span>

                <MiniPill className="bg-[#F3F3F6] text-[#666]">
                  📌 Sales
                </MiniPill>
              </div>

              <button
                type="button"
                onClick={onClose}
                className="flex h-7 w-7 items-center justify-center rounded-full text-[#999] transition hover:bg-[#F6F6F8] hover:text-[#111]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <div className="space-y-4">
                <label ref={companyFieldRef} className="relative block">
                  <FieldLabel>Company</FieldLabel>

                  <InputShell
                    focused={focusedField === "company" || companyPickerOpen}
                    icon={
                      selectedCompany ? (
                        <LogoMark
                          logoUrl={selectedCompany.logoUrl}
                          domain={selectedCompany.domain}
                          label={selectedCompany.name}
                          size={18}
                        />
                      ) : (
                        <Building2 className="h-4 w-4" />
                      )
                    }
                  >
                    <input
                      ref={companyRef}
                      value={company}
                      onChange={(event) => {
                        setCompany(event.target.value);
                        setSelectedCompany(null);
                        setCompanyPickerOpen(true);
                        setOpenDropdown(null);
                        setError("");
                      }}
                      onFocus={() => {
                        setFocusedField("company");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(true);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && companyPickerOpen) {
                          event.preventDefault();

                          if (selectedCompany) {
                            selectCompanySuggestion(selectedCompany);
                            return;
                          }

                          if (companySuggestions[0]) {
                            selectCompanySuggestion(companySuggestions[0]);
                            return;
                          }

                          useTypedCompany();
                        }

                        if (event.key === "Escape") {
                          setCompanyPickerOpen(false);
                        }
                      }}
                      placeholder="Find or add a company..."
                      className="h-9 w-full bg-transparent text-[15px] text-[#1E1E24] outline-none placeholder:text-[#A8A8B0]"
                    />

                    {activeCompanyDomain ? (
                      <span className="ml-auto hidden shrink-0 items-center gap-1 rounded-[6px] bg-[#F4F4F5] px-2 py-1 text-[12px] font-medium text-[#777] sm:inline-flex">
                        <Globe2 className="h-3 w-3" />
                        {activeCompanyDomain}
                      </span>
                    ) : null}
                  </InputShell>

                  <AnimatePresence>
                    <CompanyPickerDropdown
                      open={companyPickerOpen}
                      query={company}
                      loading={companySearchLoading}
                      suggestions={companySuggestions}
                      selectedCompany={selectedCompany}
                      onSelect={selectCompanySuggestion}
                      onUseTypedCompany={useTypedCompany}
                    />
                  </AnimatePresence>
                </label>

                <div className="h-px bg-[#F0F0F2]" />

                <CustomDropdown
                  label="Stage"
                  icon={
                    <CircleDot
                      className="h-4 w-4"
                      style={{ color: activeStage?.dot || "#C7C7CF" }}
                    />
                  }
                  value={stage}
                  placeholder="Select stage..."
                  options={stageOptions}
                  variant="stage"
                  open={openDropdown === "stage"}
                  onOpenChange={(nextOpen) => {
                    setCompanyPickerOpen(false);
                    setOpenDropdown(nextOpen ? "stage" : null);
                  }}
                  onChange={setStage}
                />

                <label className="block">
                  <FieldLabel>Main point of contact</FieldLabel>

                  <InputShell
                    focused={focusedField === "contact"}
                    icon={<UserRound className="h-4 w-4" />}
                  >
                    <input
                      value={contactName}
                      onChange={(event) => setContactName(event.target.value)}
                      onFocus={() => {
                        setFocusedField("contact");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(false);
                      }}
                      onBlur={() => setFocusedField("")}
                      placeholder="Set Main point of contact"
                      className="h-9 w-full bg-transparent text-[15px] text-[#1E1E24] outline-none placeholder:text-[#A8A8B0]"
                    />
                  </InputShell>
                </label>

                <CustomDropdown
                  label="Owner"
                  icon={<UserRound className="h-4 w-4" />}
                  value={assignedTo}
                  placeholder="Select owner..."
                  options={ownerOptions}
                  open={openDropdown === "owner"}
                  onOpenChange={(nextOpen) => {
                    setCompanyPickerOpen(false);
                    setOpenDropdown(nextOpen ? "owner" : null);
                  }}
                  onChange={setAssignedTo}
                />

                <CustomDropdown
                  label="Priority"
                  icon={<StickyNote className="h-4 w-4" />}
                  value={priority}
                  placeholder="Set Priority..."
                  options={priorityDropdownOptions}
                  variant="tag"
                  searchable
                  creatable
                  open={openDropdown === "priority"}
                  onOpenChange={(nextOpen) => {
                    setCompanyPickerOpen(false);
                    setOpenDropdown(nextOpen ? "priority" : null);
                  }}
                  onChange={setPriority}
                  onCreateOption={addPriorityOption}
                  onUpdateOptionColor={updatePriorityColor}
                />

                <label className="block">
                  <FieldLabel>Estimated contract value</FieldLabel>

                  <InputShell
                    focused={focusedField === "value"}
                    icon={<DollarSign className="h-4 w-4" />}
                  >
                    <span className="text-[14px] text-[#80808A]">USD</span>

                    <input
                      value={contractValue}
                      onChange={(event) => setContractValue(event.target.value)}
                      onFocus={() => {
                        setFocusedField("value");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(false);
                      }}
                      onBlur={() => setFocusedField("")}
                      placeholder="Set Estimated contract value..."
                      className="h-9 w-full bg-transparent text-[15px] text-[#1E1E24] outline-none placeholder:text-[#A8A8B0]"
                    />
                  </InputShell>
                </label>

                <label className="block">
                  <FieldLabel>Projected close date</FieldLabel>

                  <InputShell
                    focused={focusedField === "date"}
                    icon={<Calendar className="h-4 w-4" />}
                  >
                    <input
                      type="date"
                      value={projectedCloseDate}
                      onChange={(event) =>
                        setProjectedCloseDate(event.target.value)
                      }
                      onFocus={() => {
                        setFocusedField("date");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(false);
                      }}
                      onBlur={() => setFocusedField("")}
                      className="h-9 w-full bg-transparent text-[15px] text-[#1E1E24] outline-none"
                    />
                  </InputShell>
                </label>

                <label className="block">
                  <FieldLabel>Close confidence</FieldLabel>

                  <InputShell icon={<CircleDot className="h-4 w-4" />}>
                    <div className="flex h-9 items-center gap-2">
                      {[1, 2, 3, 4, 5].map((value) => {
                        const active = value <= closeConfidence;

                        return (
                          <button
                            key={value}
                            type="button"
                            onClick={() => {
                              setCloseConfidence(value);
                              setOpenDropdown(null);
                              setCompanyPickerOpen(false);
                            }}
                            className="flex h-5 w-5 items-center justify-center rounded-[6px] transition hover:bg-[#F5F3FF]"
                            aria-label={`Set close confidence ${value}`}
                          >
                            <span
                              className={cn(
                                "h-2.5 w-2.5 rounded-full transition",
                                active ? "bg-[#8677FF]" : "bg-[#D8D8DE]",
                              )}
                            />
                          </button>
                        );
                      })}

                      {closeConfidence > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setCloseConfidence(0);
                            setOpenDropdown(null);
                            setCompanyPickerOpen(false);
                          }}
                          className="ml-1 text-[12px] font-medium text-[#999] transition hover:text-[#181925]"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </InputShell>
                </label>

                <label className="block">
                  <FieldLabel>Close-lost reason</FieldLabel>

                  <InputShell
                    focused={focusedField === "lost"}
                    icon={<FileText className="h-4 w-4" />}
                  >
                    <input
                      value={closeLostReason}
                      onChange={(event) =>
                        setCloseLostReason(event.target.value)
                      }
                      onFocus={() => {
                        setFocusedField("lost");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(false);
                      }}
                      onBlur={() => setFocusedField("")}
                      placeholder="Set Close-lost reason..."
                      className="h-9 w-full bg-transparent text-[15px] text-[#1E1E24] outline-none placeholder:text-[#A8A8B0]"
                    />
                  </InputShell>
                </label>

                <label className="block pb-1">
                  <FieldLabel>Notes</FieldLabel>

                  <div
                    className={cn(
                      "rounded-[12px] border bg-white px-3 py-2 transition",
                      focusedField === "notes"
                        ? "border-[#8677FF] shadow-[0_0_0_3px_rgba(134,119,255,0.10)]"
                        : "border-[#E8E8EC]",
                    )}
                  >
                    <textarea
                      value={notes}
                      onChange={(event) => setNotes(event.target.value)}
                      onFocus={() => {
                        setFocusedField("notes");
                        setOpenDropdown(null);
                        setCompanyPickerOpen(false);
                      }}
                      onBlur={() => setFocusedField("")}
                      placeholder="Set Notes..."
                      rows={3}
                      className="w-full resize-none bg-transparent text-[15px] text-[#1E1E24] outline-none placeholder:text-[#A8A8B0]"
                    />
                  </div>
                </label>

                {error ? (
                  <p className="text-[13px] font-medium text-[#B42318]">
                    {error}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-[#ECECEF] bg-white px-5 py-3">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-[10px] border border-[#E5E7EB] bg-white px-3.5 text-[14px] font-medium text-[#2D2D33] transition hover:bg-[#F7F7F9]"
              >
                Cancel
                <span className="ml-2 rounded-[6px] border border-[#E6E6EA] px-1.5 py-[1px] text-[11px] text-[#8D8D95]">
                  ESC
                </span>
              </button>

              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSave()}
                className="inline-flex h-9 items-center rounded-[10px] bg-[#8677FF] px-3.5 text-[14px] font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition hover:brightness-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {saving ? "Adding..." : "Add to list"}
                <span className="ml-2 rounded-[6px] bg-white/20 px-1.5 py-[1px] text-[11px] font-medium text-white/90">
                  ⌘↵
                </span>
              </button>
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}