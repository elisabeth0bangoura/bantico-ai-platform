"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useParams, usePathname, useRouter } from "next/navigation";
import {
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ImageIcon,
  Linkedin,
  Loader2,
  MessageCircle,
  Palette,
} from "lucide-react";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query,
  type DocumentData,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

type CampaignDoc = DocumentData & {
  campaignName?: string;
  campaignSummary?: string;
  campaignGoal?: string;
  startDate?: string;
  timezone?: string;
  schedulingTimezone?: string;
  schedulingStatus?: string;
  socialResearch?: {
    relevantSubreddits?: unknown[];
  };
};

type CampaignPost = DocumentData & {
  id: string;
  day?: number;
  date?: string;
  phase?: string;
  hook?: string;
  linkedinPost?: string;
  redditTitle?: string;
  redditPost?: string;
  imageUrl?: string;
  imageStatus?: string;
  imageHeadline?: string;
  redditSubreddit?: string;
  suggestedSubreddit?: string;
  scheduling?: {
    timezone?: string;
    linkedin?: {
      enabled?: boolean;
      status?: string;
      date?: string;
      time?: string;
    };
    reddit?: {
      enabled?: boolean;
      status?: string;
      date?: string;
      time?: string;
      subreddit?: string;
    };
  };
};

type PostScheduleDraft = {
  linkedinEnabled: boolean;
  linkedinDate: string;
  linkedinTime: string;
  redditEnabled: boolean;
  redditDate: string;
  redditTime: string;
  subreddit: string;
};

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function cleanId(value: unknown) {
  return safeString(value);
}

function normalizeSubreddit(value: unknown) {
  return safeString(value)
    .replace(/^https?:\/\/(?:www\.)?reddit\.com\/r\//i, "")
    .replace(/^r\//i, "")
    .replace(/^\/+|\/+$/g, "")
    .trim();
}

function getCampaignSubreddits(campaign: CampaignDoc | null) {
  const raw = Array.isArray(campaign?.socialResearch?.relevantSubreddits)
    ? campaign?.socialResearch?.relevantSubreddits
    : [];

  return Array.from(
    new Set(
      raw
        .map(normalizeSubreddit)
        .filter(Boolean),
    ),
  );
}

function formatDate(value: unknown) {
  const raw = safeString(value);
  if (!raw) return "";

  const parsed = new Date(`${raw}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return raw;

  return new Intl.DateTimeFormat("en", {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(parsed);
}

function formatLabel(value: unknown) {
  const raw = safeString(value)
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!raw) return "";
  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function getScheduleEndpoint() {
  const explicit = safeString(
    process.env.NEXT_PUBLIC_SCHEDULE_CAMPAIGN_CONTENT_URL,
  );

  if (explicit) return explicit;

  const projectId = safeString(
    process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  );

  if (!projectId) return "";

  return `https://europe-west3-${projectId}.cloudfunctions.net/scheduleCampaignContent`;
}

function addDays(dateString: string, amount: number) {
  const parsed = new Date(`${dateString}T12:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateString;
  parsed.setDate(parsed.getDate() + amount);

  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function ContentSidebar({ basePath }: { basePath: string }) {
  const pathname = usePathname() || basePath;
  const router = useRouter();

  const items = [
    { label: "Campaigns", href: basePath, icon: CalendarDays },
    { label: "Brand", href: `${basePath}/brand`, icon: Palette },
  ];

  return (
    <aside className="hidden h-full min-h-0 w-[256px] shrink-0 flex-col border-r border-[#e5e5e5] bg-white lg:flex">
      <div className="flex h-12 shrink-0 items-center border-b border-[#e5e5e5] px-6">
        <h2 className="min-w-0 truncate text-[14px] font-medium text-[#262626]">
          Content
        </h2>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-4">
        <div className="mx-3 mb-2 px-3 font-mono text-[11px] uppercase tracking-[0.02em] text-[#8b8b8b]">
          Manage
        </div>

        <nav className="mx-3 space-y-px" aria-label="Content navigation">
          {items.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === basePath
                ? pathname === basePath || pathname.startsWith(`${basePath}/`)
                : pathname === item.href || pathname.startsWith(`${item.href}/`);

            return (
              <button
                key={item.href}
                type="button"
                onClick={() => router.push(item.href)}
                className={[
                  "flex min-h-[28px] w-full items-center gap-2 rounded-md px-3 py-[3px] text-left text-[13px] transition-colors",
                  active
                    ? "bg-[#f2f2f2] font-medium text-[#262626]"
                    : "font-[450] text-[#676767] hover:bg-[#f7f7f7] hover:text-[#262626]",
                ].join(" ")}
              >
                <Icon className="h-[15px] w-[15px] shrink-0" strokeWidth={1.65} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </aside>
  );
}

function SkeletonLine({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse rounded bg-[#ededed] ${className}`} />;
}

function SchedulePageSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <SkeletonLine className="h-7 w-[340px]" />
        <SkeletonLine className="h-4 w-[520px] max-w-full" />
      </div>

      <div className="overflow-hidden rounded-lg border border-[#dedede] bg-white p-5">
        <div className="grid gap-4 md:grid-cols-3">
          <SkeletonLine className="h-10" />
          <SkeletonLine className="h-10" />
          <SkeletonLine className="h-10" />
        </div>
      </div>

      {[0, 1, 2].map((item) => (
        <div key={item} className="relative overflow-visible rounded-lg border border-[#dedede] bg-white">
          <div className="border-b border-[#e7e7e7] p-5">
            <SkeletonLine className="h-4 w-[220px]" />
          </div>
          <div className="grid gap-4 p-5 xl:grid-cols-2">
            <SkeletonLine className="h-[190px]" />
            <SkeletonLine className="h-[190px]" />
          </div>
        </div>
      ))}
    </div>
  );
}

function Toggle({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const state = checked ? "checked" : "unchecked";

  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-state={state}
      value="on"
      tabIndex={0}
      aria-label={checked ? "Disable platform" : "Enable platform"}
      onClick={() => onChange(!checked)}
      className="peer inline-flex shrink-0 cursor-pointer items-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#3ecf8e]/30 disabled:cursor-not-allowed disabled:opacity-50"
      style={{
        width: "44px",
        height: "24px",
        minWidth: "44px",
        minHeight: "24px",
        maxWidth: "44px",
        maxHeight: "24px",
        padding: 0,
        margin: 0,
        border: "1px solid transparent",
        borderRadius: "9999px",
        backgroundColor: checked ? "#3ECF8E" : "#E5E5E5",
        boxSizing: "border-box",
        appearance: "none",
        WebkitAppearance: "none",
      }}
    >
      <span
        aria-hidden="true"
        data-state={state}
        className="pointer-events-none block rounded-full ring-0 transition-transform duration-150"
        style={{
          width: "18px",
          height: "18px",
          minWidth: "18px",
          minHeight: "18px",
          borderRadius: "9999px",
          backgroundColor: checked ? "#FFFFFF" : "#8A8A8A",
          boxShadow:
            "0 2px 4px rgba(0, 0, 0, 0.18), 0 1px 1px rgba(0, 0, 0, 0.08)",
          transform: checked
            ? "translateX(22px)"
            : "translateX(3px)",
          flexShrink: 0,
        }}
      />
    </button>
  );
}


function parseIsoDate(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);

  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

function toIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function formatPickerDate(value: string) {
  const date = parseIsoDate(value);
  if (!date) return "Select date";

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function sameCalendarDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function SupabaseDatePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selectedDate = parseIsoDate(value);
  const [open, setOpen] = useState(false);
  const [visibleMonth, setVisibleMonth] = useState(() => {
    const source = selectedDate || new Date();
    return new Date(source.getFullYear(), source.getMonth(), 1, 12);
  });

  useEffect(() => {
    if (!selectedDate) return;
    setVisibleMonth(
      new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1, 12),
    );
  }, [value]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && !rootRef.current?.contains(target)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [open]);

  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const firstDay = new Date(year, month, 1, 12);
  const gridStart = new Date(year, month, 1 - firstDay.getDay(), 12);
  const today = new Date();

  const calendarDays = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(gridStart);
    date.setDate(gridStart.getDate() + index);
    return date;
  });

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={[
          "flex h-9 w-full items-center justify-between gap-3 rounded-md border bg-white px-3 text-left text-[13px] outline-none transition-colors",
          open
            ? "border-[#b7b7b7] ring-1 ring-black/[0.03]"
            : "border-[#d8d8d8] hover:border-[#c6c6c6]",
          disabled
            ? "cursor-not-allowed bg-[#fafafa] text-[#aaa] opacity-60"
            : "text-[#333]",
        ].join(" ")}
      >
        <span>{formatPickerDate(value)}</span>
        <CalendarDays className="h-[14px] w-[14px] shrink-0 text-[#777]" strokeWidth={1.7} />
      </button>

      {open && !disabled ? (
        <div
          role="dialog"
          aria-label="Choose date"
          className="absolute left-0 top-[42px] z-[80] w-[292px] rounded-lg border border-[#dcdcdc] bg-white p-3 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
        >
          <div className="mb-3 flex items-center justify-between">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() =>
                setVisibleMonth(new Date(year, month - 1, 1, 12))
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#666] transition-colors hover:border-[#dedede] hover:bg-[#f7f7f7]"
            >
              <ChevronLeft className="h-4 w-4" strokeWidth={1.7} />
            </button>

            <div className="text-[13px] font-medium text-[#2d2d2d]">
              {new Intl.DateTimeFormat("en-US", {
                month: "long",
                year: "numeric",
              }).format(visibleMonth)}
            </div>

            <button
              type="button"
              aria-label="Next month"
              onClick={() =>
                setVisibleMonth(new Date(year, month + 1, 1, 12))
              }
              className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-transparent text-[#666] transition-colors hover:border-[#dedede] hover:bg-[#f7f7f7]"
            >
              <ChevronRight className="h-4 w-4" strokeWidth={1.7} />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 pb-1">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((day) => (
              <div
                key={day}
                className="flex h-7 items-center justify-center text-[10px] font-medium text-[#9a9a9a]"
              >
                {day}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {calendarDays.map((date) => {
              const iso = toIsoDate(date);
              const selected = selectedDate
                ? sameCalendarDay(date, selectedDate)
                : false;
              const isToday = sameCalendarDay(date, today);
              const outsideMonth = date.getMonth() !== month;

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => {
                    onChange(iso);
                    setOpen(false);
                  }}
                  className={[
                    "relative flex h-8 w-8 items-center justify-center rounded-md text-[12px] transition-colors",
                    selected
                      ? "bg-[#3ecf8e] font-medium text-white hover:bg-[#35c587]"
                      : outsideMonth
                        ? "text-[#c0c0c0] hover:bg-[#f7f7f7] hover:text-[#777]"
                        : "text-[#3d3d3d] hover:bg-[#f3f3f3]",
                    isToday && !selected
                      ? "ring-1 ring-inset ring-[#b8b8b8]"
                      : "",
                  ].join(" ")}
                >
                  {date.getDate()}
                </button>
              );
            })}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[#ededed] pt-3">
            <button
              type="button"
              onClick={() => {
                const now = new Date();
                onChange(toIsoDate(now));
                setOpen(false);
              }}
              className="text-[11.5px] font-medium text-[#555] hover:text-[#222]"
            >
              Today
            </button>
            <span className="text-[10.5px] text-[#aaa]">Local date</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SupabaseTimePicker({
  value,
  onChange,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [open, setOpen] = useState(false);

  const [rawHour, rawMinute] = safeString(value || "09:00").split(":");
  const selectedHour = /^\d{1,2}$/.test(rawHour) ? rawHour.padStart(2, "0") : "09";
  const selectedMinute = /^\d{1,2}$/.test(rawMinute)
    ? rawMinute.padStart(2, "0")
    : "00";

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (target && !rootRef.current?.contains(target)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown);

    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
    };
  }, [open]);

  const hours = Array.from({ length: 24 }, (_, index) =>
    String(index).padStart(2, "0"),
  );

  const minuteValues = Array.from({ length: 12 }, (_, index) =>
    String(index * 5).padStart(2, "0"),
  );

  const minutes = minuteValues.includes(selectedMinute)
    ? minuteValues
    : [...minuteValues, selectedMinute].sort();

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={[
          "flex h-9 w-full items-center gap-2 rounded-md border bg-white px-3 text-left text-[13px] outline-none transition-colors",
          open
            ? "border-[#b7b7b7] ring-1 ring-black/[0.03]"
            : "border-[#d8d8d8] hover:border-[#c6c6c6]",
          disabled
            ? "cursor-not-allowed bg-[#fafafa] text-[#aaa] opacity-60"
            : "text-[#333]",
        ].join(" ")}
      >
        <Clock3 className="h-[14px] w-[14px] shrink-0 text-[#888]" strokeWidth={1.7} />
        <span className="flex-1 tabular-nums">
          {selectedHour}:{selectedMinute}
        </span>
        <ChevronDown
          className={[
            "h-[14px] w-[14px] shrink-0 text-[#888] transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
          strokeWidth={1.7}
        />
      </button>

      {open && !disabled ? (
        <div className="absolute left-0 top-[42px] z-[80] w-[190px] overflow-hidden rounded-lg border border-[#dcdcdc] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
          <div className="grid grid-cols-2 border-b border-[#ededed] bg-[#fafafa] px-2 py-2 text-center text-[10px] font-medium uppercase tracking-[0.04em] text-[#999]">
            <span>Hour</span>
            <span>Minute</span>
          </div>

          <div className="grid grid-cols-2 divide-x divide-[#ededed]">
            <div className="max-h-[220px] overflow-y-auto p-1.5">
              {hours.map((hour) => {
                const selected = hour === selectedHour;
                return (
                  <button
                    key={hour}
                    type="button"
                    onClick={() => onChange(`${hour}:${selectedMinute}`)}
                    className={[
                      "flex h-8 w-full items-center justify-center rounded-md text-[12px] tabular-nums transition-colors",
                      selected
                        ? "bg-[#3ecf8e] font-medium text-white hover:bg-[#35c587]"
                        : "text-[#444] hover:bg-[#f3f3f3]",
                    ].join(" ")}
                  >
                    {hour}
                  </button>
                );
              })}
            </div>

            <div className="max-h-[220px] overflow-y-auto p-1.5">
              {minutes.map((minute) => {
                const selected = minute === selectedMinute;
                return (
                  <button
                    key={minute}
                    type="button"
                    onClick={() => {
                      onChange(`${selectedHour}:${minute}`);
                      setOpen(false);
                    }}
                    className={[
                      "flex h-8 w-full items-center justify-center rounded-md text-[12px] tabular-nums transition-colors",
                      selected
                        ? "bg-[#3ecf8e] font-medium text-white hover:bg-[#35c587]"
                        : "text-[#444] hover:bg-[#f3f3f3]",
                    ].join(" ")}
                  >
                    {minute}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SubredditSelect({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string;
  options: string[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const normalizedValue = normalizeSubreddit(value);

  useEffect(() => {
    function handlePointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, []);

  const cleanOptions = Array.from(
    new Set(
      [
        normalizedValue,
        ...options.map(normalizeSubreddit),
      ].filter(Boolean),
    ),
  );

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((current) => !current);
        }}
        className={[
          "flex h-[34px] w-full items-center justify-between rounded-md border border-[#d8d8d8] bg-white px-3 text-left text-[12px] text-[#2b2b2b] shadow-none outline-none transition-colors",
          "hover:border-[#c7c7c7] focus:border-[#bdbdbd]",
          "disabled:cursor-not-allowed disabled:bg-[#fafafa] disabled:text-[#a3a3a3]",
        ].join(" ")}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 text-[#8a8a8a]">r/</span>
          <span className={normalizedValue ? "truncate" : "truncate text-[#9a9a9a]"}>
            {normalizedValue || "Select subreddit"}
          </span>
        </span>

        <ChevronDown
          className={[
            "h-[13px] w-[13px] shrink-0 text-[#8a8a8a] transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
          strokeWidth={1.7}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[calc(100%+4px)] z-[80] overflow-hidden rounded-md border border-[#d8d8d8] bg-white shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
        >
          <div className="max-h-[220px] overflow-y-auto py-1">
            {cleanOptions.length ? (
              cleanOptions.map((subreddit) => {
                const selected = subreddit === normalizedValue;

                return (
                  <button
                    key={subreddit}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      onChange(subreddit);
                      setOpen(false);
                    }}
                    className={[
                      "flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-[12px] transition-colors",
                      selected
                        ? "bg-[#f3f3f3] text-[#1f1f1f]"
                        : "bg-white text-[#2f2f2f] hover:bg-[#f7f7f7]",
                    ].join(" ")}
                  >
                    <span className="truncate">
                      <span className="mr-0.5 text-[#8a8a8a]">r/</span>
                      {subreddit}
                    </span>

                    {selected ? (
                      <Check
                        className="h-[13px] w-[13px] shrink-0 text-[#3ecf8e]"
                        strokeWidth={2}
                      />
                    ) : null}
                  </button>
                );
              })
            ) : (
              <div className="px-3 py-2 text-[12px] text-[#8a8a8a]">
                No researched subreddits yet.
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <label className="mb-1.5 block text-[11.5px] font-medium text-[#666]">
      {children}
    </label>
  );
}

const inputClass =
  "h-9 w-full rounded-md border border-[#d8d8d8] bg-white px-3 text-[13px] text-[#333] outline-none transition-colors focus:border-[#a9a9a9]";

export default function CampaignSchedulePage() {
  const router = useRouter();
  const pathname = usePathname() || "/content";
  const params = useParams<{ campaignId?: string | string[] }>();

  const basePath = pathname.startsWith("/admin/")
    ? "/admin/content"
    : "/content";

  const campaignId = cleanId(
    Array.isArray(params?.campaignId)
      ? params?.campaignId?.[0]
      : params?.campaignId,
  );

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
  } = useWorkspace();

  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);

  const workspaceRef = useMemo(() => {
    if (!organisationId || !workspaceId) return null;

    return doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );
  }, [organisationId, workspaceId]);

  const campaignRef = useMemo(() => {
    if (!workspaceRef || !campaignId) return null;
    return doc(workspaceRef, "Campaigns", campaignId);
  }, [workspaceRef, campaignId]);

  const [campaign, setCampaign] = useState<CampaignDoc | null>(null);
  const [posts, setPosts] = useState<CampaignPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [timezone, setTimezone] = useState("Europe/Berlin");
  const [defaultLinkedInTime, setDefaultLinkedInTime] = useState("09:00");
  const [defaultRedditTime, setDefaultRedditTime] = useState("11:30");
  const [drafts, setDrafts] = useState<Record<string, PostScheduleDraft>>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const initializedDrafts = useRef(false);

  const campaignSubreddits = useMemo(
    () => getCampaignSubreddits(campaign),
    [campaign],
  );

  useEffect(() => {
    if (!campaignRef || !currentUser?.uid) {
      setCampaign(null);
      setPosts([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setLoadError(null);

    let campaignReady = false;
    let postsReady = false;

    const publishReady = () => {
      if (campaignReady && postsReady) setLoading(false);
    };

    const unsubscribeCampaign = onSnapshot(
      campaignRef,
      (snapshot) => {
        const data = snapshot.exists()
          ? (snapshot.data() as CampaignDoc)
          : null;
        setCampaign(data);

        const savedTimezone =
          safeString(data?.schedulingTimezone) ||
          safeString(data?.timezone);

        if (savedTimezone) setTimezone(savedTimezone);

        campaignReady = true;
        publishReady();
      },
      (error) => {
        console.error("Failed to load campaign:", error);
        setLoadError("Could not load this campaign.");
        campaignReady = true;
        publishReady();
      },
    );

    const unsubscribePosts = onSnapshot(
      query(collection(campaignRef, "Posts"), orderBy("day", "asc")),
      (snapshot) => {
        setPosts(
          snapshot.docs.map((postDocument) => ({
            id: postDocument.id,
            ...(postDocument.data() as DocumentData),
          })) as CampaignPost[],
        );
        postsReady = true;
        publishReady();
      },
      (error) => {
        console.error("Failed to load campaign posts:", error);
        setLoadError("Could not load the campaign posts.");
        postsReady = true;
        publishReady();
      },
    );

    return () => {
      unsubscribeCampaign();
      unsubscribePosts();
    };
  }, [campaignRef, currentUser?.uid]);

  useEffect(() => {
    if (!posts.length || initializedDrafts.current) return;

    const campaignStart =
      safeString(campaign?.startDate) ||
      new Date().toISOString().slice(0, 10);

    const next: Record<string, PostScheduleDraft> = {};

    posts.forEach((post, index) => {
      const savedLinkedIn = post.scheduling?.linkedin;
      const savedReddit = post.scheduling?.reddit;
      const postDate =
        safeString(post.date) || addDays(campaignStart, index);

      next[post.id] = {
        linkedinEnabled: savedLinkedIn?.enabled !== false,
        linkedinDate: safeString(savedLinkedIn?.date) || postDate,
        linkedinTime: safeString(savedLinkedIn?.time) || "09:00",
        redditEnabled: savedReddit?.enabled !== false,
        redditDate: safeString(savedReddit?.date) || postDate,
        redditTime: safeString(savedReddit?.time) || "11:30",
        subreddit:
          normalizeSubreddit(savedReddit?.subreddit) ||
          normalizeSubreddit(post.redditSubreddit) ||
          normalizeSubreddit(post.suggestedSubreddit) ||
          campaignSubreddits[index % Math.max(campaignSubreddits.length, 1)] ||
          "",
      };
    });

    const savedTimezone =
      safeString(campaign?.schedulingTimezone) ||
      safeString(campaign?.timezone) ||
      Intl.DateTimeFormat().resolvedOptions().timeZone ||
      "Europe/Berlin";

    setTimezone(savedTimezone);
    setDrafts(next);
    initializedDrafts.current = true;
  }, [posts, campaign, campaignSubreddits]);

  function patchDraft(postId: string, patch: Partial<PostScheduleDraft>) {
    setDrafts((current) => ({
      ...current,
      [postId]: {
        ...current[postId],
        ...patch,
      },
    }));
  }

  function applyDefaults() {
    setDrafts((current) => {
      const next = { ...current };

      for (const post of posts) {
        const existing = next[post.id];
        if (!existing) continue;

        next[post.id] = {
          ...existing,
          linkedinTime: defaultLinkedInTime,
          redditTime: defaultRedditTime,
        };
      }

      return next;
    });
  }

  const scheduleCount = posts.reduce((count, post) => {
    const draft = drafts[post.id];
    if (!draft) return count;
    return (
      count +
      (draft.linkedinEnabled ? 1 : 0) +
      (draft.redditEnabled ? 1 : 0)
    );
  }, 0);

  const missingSubredditCount = posts.filter((post) => {
    const draft = drafts[post.id];
    return draft?.redditEnabled && !safeString(draft.subreddit);
  }).length;

  const missingLinkedInImageCount = posts.filter((post) => {
    const draft = drafts[post.id];
    return (
      draft?.linkedinEnabled &&
      (post.imageStatus !== "ready" || !safeString(post.imageUrl))
    );
  }).length;

  async function scheduleCampaign() {
    if (!currentUser || !organisationId || !workspaceId || !campaignId) {
      setSaveError("Workspace authentication is not ready yet.");
      return;
    }

    if (!scheduleCount) {
      setSaveError("Enable at least one LinkedIn or Reddit post.");
      return;
    }

    if (missingSubredditCount) {
      setSaveError(
        `Choose a subreddit for ${missingSubredditCount} Reddit post${
          missingSubredditCount === 1 ? "" : "s"
        } before scheduling.`,
      );
      return;
    }

    if (missingLinkedInImageCount) {
      setSaveError(
        `Generate the LinkedIn image for ${missingLinkedInImageCount} post${
          missingLinkedInImageCount === 1 ? "" : "s"
        } before scheduling.`,
      );
      return;
    }

    const endpoint = getScheduleEndpoint();
    if (!endpoint) {
      setSaveError(
        "Missing NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_SCHEDULE_CAMPAIGN_CONTENT_URL.",
      );
      return;
    }

    setSaving(true);
    setSaveError(null);

    try {
      const idToken = await currentUser.getIdToken();

      const payload = {
        organisationId,
        workspaceId,
        campaignId,
        timezone,
        posts: posts.map((post) => {
          const draft = drafts[post.id];

          return {
            postId: post.id,
            linkedin: {
              enabled: draft?.linkedinEnabled === true,
              date: safeString(draft?.linkedinDate),
              time: safeString(draft?.linkedinTime),
            },
            reddit: {
              enabled: draft?.redditEnabled === true,
              date: safeString(draft?.redditDate),
              time: safeString(draft?.redditTime),
              subreddit: safeString(draft?.subreddit).replace(/^r\//i, ""),
            },
          };
        }),
      };

      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${idToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ data: payload }),
      });

      const raw = await response.text();
      let body: Record<string, any> = {};

      if (raw) {
        try {
          body = JSON.parse(raw);
        } catch {
          body = {};
        }
      }

      if (!response.ok || body.error) {
        const callableMessage = safeString(body?.error?.message);
        throw new Error(
          callableMessage ||
            safeString(body?.message) ||
            `Scheduling failed with HTTP ${response.status}.`,
        );
      }

      router.push(`${basePath}/${campaignId}`);
    } catch (error) {
      console.error("Campaign scheduling failed:", error);
      setSaveError(
        error instanceof Error
          ? error.message
          : "Could not schedule this campaign.",
      );
    } finally {
      setSaving(false);
    }
  }

  const timezoneOptions = Array.from(
    new Set([
      timezone,
      "Europe/Berlin",
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
      "Asia/Singapore",
      "UTC",
    ].filter(Boolean)),
  );

  return (
    <div
      className="mt-12 flex h-[calc(100dvh-48px)] min-h-0 w-full overflow-hidden bg-white text-[#262626]"
      data-bantico-campaign-schedule-shell="true"
    >
      <ContentSidebar basePath={basePath} />

      <main className="h-full min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain bg-white">
        <div className="flex min-h-full w-full flex-col items-stretch">
          <header className="w-full pt-12">
            <div className="mx-auto w-full max-w-[1600px] px-6 xl:px-10">
              <button
                type="button"
                onClick={() => router.push(`${basePath}/${campaignId}`)}
                className="mb-5 inline-flex h-[26px] items-center gap-1.5 rounded-md border border-[#d4d4d4] bg-white px-2.5 text-[12px] font-[450] text-[#454545] transition-colors hover:bg-[#f7f7f7]"
              >
                <ArrowLeft className="h-[13px] w-[13px]" strokeWidth={1.7} />
                Back to review
              </button>

              <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#dcdcdc] bg-white px-2 py-[2px] text-[10.5px] font-medium text-[#707070]">
                      Step 2 of 2
                    </span>
                    <span className="rounded-full border border-[#dcdcdc] bg-white px-2 py-[2px] text-[10.5px] font-medium text-[#707070]">
                      {scheduleCount} posts selected
                    </span>
                  </div>

                  <h1 className="text-[28px] font-[500] leading-[34px] tracking-[-0.025em] text-[#202020]">
                    Schedule campaign
                  </h1>
                  <p className="mt-1 max-w-[900px] text-[14px] leading-5 text-[#777]">
                    {safeString(campaign?.campaignName) || "Campaign"} · choose the date, time and Reddit community for each post.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void scheduleCampaign()}
                  disabled={saving || loading || scheduleCount === 0}
                  className="inline-flex h-[32px] shrink-0 items-center gap-1.5 rounded-md border border-[#2fa36b] bg-[#3ecf8e] px-4 text-[12.5px] font-medium text-[#103b2a] transition-colors hover:bg-[#36c484] disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {saving ? (
                    <Loader2 className="h-[14px] w-[14px] animate-spin" />
                  ) : (
                    <CalendarClock className="h-[14px] w-[14px]" strokeWidth={1.65} />
                  )}
                  {saving ? "Scheduling…" : `Schedule ${scheduleCount} posts`}
                </button>
              </div>
            </div>
          </header>

          <div className="mx-auto w-full max-w-[1600px] px-6 pb-16 pt-10 xl:px-10">
            {loading ? (
              <SchedulePageSkeleton />
            ) : loadError ? (
              <div className="rounded-lg border border-[#ead0d0] bg-white px-5 py-4 text-[13px] text-[#a24747]">
                {loadError}
              </div>
            ) : !campaign ? (
              <div className="rounded-lg border border-[#dedede] bg-white px-5 py-8 text-center text-[13px] text-[#808080]">
                Campaign not found.
              </div>
            ) : (
              <div className="space-y-6">
                {saveError ? (
                  <div className="rounded-lg border border-[#ead0d0] bg-white px-4 py-3 text-[12.5px] text-[#a24747]">
                    {saveError}
                  </div>
                ) : null}

                <section className="relative overflow-visible rounded-lg border border-[#dedede] bg-white">
                  <div className="border-b border-[#e7e7e7] px-5 py-4">
                    <h2 className="text-[13px] font-medium text-[#333]">
                      Posting defaults
                    </h2>
                    <p className="mt-0.5 text-[12px] text-[#888]">
                      Apply common posting times to all five days, then adjust individual posts below.
                    </p>
                  </div>

                  <div className="grid gap-4 p-5 md:grid-cols-4">
                    <div>
                      <FieldLabel>Timezone</FieldLabel>
                      <select
                        value={timezone}
                        onChange={(event) => setTimezone(event.target.value)}
                        className={inputClass}
                      >
                        {timezoneOptions.map((option) => (
                          <option key={option} value={option}>
                            {option}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <FieldLabel>LinkedIn default time</FieldLabel>
                      <SupabaseTimePicker
                        value={defaultLinkedInTime}
                        onChange={setDefaultLinkedInTime}
                      />
                    </div>

                    <div>
                      <FieldLabel>Reddit default time</FieldLabel>
                      <SupabaseTimePicker
                        value={defaultRedditTime}
                        onChange={setDefaultRedditTime}
                      />
                    </div>

                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={applyDefaults}
                        className="inline-flex h-9 w-full items-center justify-center rounded-md border border-[#d5d5d5] bg-white px-3 text-[12px] font-[450] text-[#4b4b4b] transition-colors hover:bg-[#f7f7f7]"
                      >
                        Apply times to all posts
                      </button>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  <div className="flex items-end justify-between gap-4">
                    <div>
                      <h2 className="text-[18px] font-[500] leading-7 text-[#262626]">
                        Posting schedule
                      </h2>
                      <p className="mt-0.5 text-[13px] text-[#8a8a8a]">
                        LinkedIn publishes the generated image with the LinkedIn copy. Reddit stays text-only.
                      </p>
                    </div>
                    <span className="text-[12px] text-[#929292]">
                      {posts.length} days
                    </span>
                  </div>

                  <div className="space-y-5">
                    {posts.map((post, index) => {
                      const day = Number(post.day) || index + 1;
                      const draft = drafts[post.id];

                      if (!draft) return null;

                      return (
                        <article
                          key={post.id}
                          className="relative overflow-visible rounded-lg border border-[#dedede] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.018)]"
                        >
                          <div className="border-b border-[#e5e5e5] px-4 py-4 md:px-5">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[10.5px] font-semibold uppercase text-[#777]">
                                Day {day}
                              </span>
                              {post.date ? (
                                <span className="text-[12px] text-[#929292]">
                                  {formatDate(post.date)}
                                </span>
                              ) : null}
                              {post.phase ? (
                                <span className="rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#737373]">
                                  {formatLabel(post.phase)}
                                </span>
                              ) : null}
                            </div>

                            <h3 className="mt-1.5 text-[15px] font-medium leading-5 text-[#2f2f2f]">
                              {safeString(post.hook) || `Day ${day}`}
                            </h3>
                          </div>

                          <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2 md:p-5">
                            <div className="relative overflow-visible rounded-lg border border-[#dedede] bg-white">
                              <div className="flex min-h-[45px] items-center justify-between gap-3 border-b border-[#e7e7e7] px-4 py-2.5">
                                <div className="flex items-center gap-2">
                                  <Linkedin className="h-[15px] w-[15px] text-[#555]" strokeWidth={1.65} />
                                  <span className="text-[13px] font-medium text-[#303030]">
                                    LinkedIn
                                  </span>
                                  {post.imageStatus === "ready" ? (
                                    <span className="rounded-full border border-[#d9e9df] bg-[#f7fcf9] px-2 py-[2px] text-[10px] font-medium text-[#43755a]">
                                      Image ready
                                    </span>
                                  ) : (
                                    <span className="rounded-full border border-[#ead8d8] px-2 py-[2px] text-[10px] font-medium text-[#9b5656]">
                                      Image missing
                                    </span>
                                  )}
                                </div>
                                <Toggle
                                  checked={draft.linkedinEnabled}
                                  onChange={(checked) =>
                                    patchDraft(post.id, { linkedinEnabled: checked })
                                  }
                                />
                              </div>

                              <div className="space-y-4 p-4">
                                {post.imageUrl ? (
                                  <div className="flex items-center gap-3 rounded-md border border-[#e6e6e6] bg-[#fafafa] p-2.5">
                                    <div className="h-14 w-14 shrink-0 overflow-hidden rounded border border-[#e2e2e2] bg-white">
                                      <img
                                        src={post.imageUrl}
                                        alt={safeString(post.imageHeadline) || "LinkedIn visual"}
                                        className="h-full w-full object-cover"
                                      />
                                    </div>
                                    <div className="min-w-0">
                                      <p className="truncate text-[12.5px] font-medium text-[#444]">
                                        {safeString(post.imageHeadline) || "Generated campaign visual"}
                                      </p>
                                      <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-[17px] text-[#888]">
                                        {safeString(post.linkedinPost)}
                                      </p>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2 rounded-md border border-[#ead8d8] px-3 py-2.5 text-[12px] text-[#9b5656]">
                                    <ImageIcon className="h-[14px] w-[14px]" />
                                    Generate this LinkedIn image before scheduling.
                                  </div>
                                )}

                                <div className="grid gap-3 sm:grid-cols-2">
                                  <div>
                                    <FieldLabel>Date</FieldLabel>
                                    <SupabaseDatePicker
                                      value={draft.linkedinDate}
                                      onChange={(value) =>
                                        patchDraft(post.id, {
                                          linkedinDate: value,
                                        })
                                      }
                                      disabled={!draft.linkedinEnabled}
                                    />
                                  </div>

                                  <div>
                                    <FieldLabel>Time</FieldLabel>
                                    <SupabaseTimePicker
                                      value={draft.linkedinTime}
                                      onChange={(value) =>
                                        patchDraft(post.id, {
                                          linkedinTime: value,
                                        })
                                      }
                                      disabled={!draft.linkedinEnabled}
                                    />
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div className="relative overflow-visible rounded-lg border border-[#dedede] bg-white">
                              <div className="flex min-h-[45px] items-center justify-between gap-3 border-b border-[#e7e7e7] px-4 py-2.5">
                                <div className="flex items-center gap-2">
                                  <MessageCircle className="h-[15px] w-[15px] text-[#555]" strokeWidth={1.65} />
                                  <span className="text-[13px] font-medium text-[#303030]">
                                    Reddit
                                  </span>
                                  <span className="rounded-full border border-[#dfdfdf] px-2 py-[2px] text-[10px] font-medium text-[#777]">
                                    Text only
                                  </span>
                                </div>
                                <Toggle
                                  checked={draft.redditEnabled}
                                  onChange={(checked) =>
                                    patchDraft(post.id, { redditEnabled: checked })
                                  }
                                />
                              </div>

                              <div className="space-y-4 p-4">
                                <div className="rounded-md border border-[#e6e6e6] bg-[#fafafa] p-3">
                                  <p className="text-[12.5px] font-medium leading-5 text-[#444]">
                                    {safeString(post.redditTitle) || "Reddit post"}
                                  </p>
                                  <p className="mt-1 line-clamp-3 text-[11.5px] leading-[17px] text-[#888]">
                                    {safeString(post.redditPost)}
                                  </p>
                                </div>

                                <div>
                                  <FieldLabel>Subreddit</FieldLabel>
                                  <SubredditSelect
                                    value={draft.subreddit}
                                    options={campaignSubreddits}
                                    disabled={!draft.redditEnabled}
                                    onChange={(subreddit) =>
                                      patchDraft(post.id, {
                                        subreddit,
                                      })
                                    }
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>

                <section className="sticky bottom-4 overflow-hidden rounded-lg border border-[#d8d8d8] bg-white shadow-[0_10px_35px_rgba(0,0,0,0.08)]">
                  <div className="flex flex-col gap-4 px-5 py-4 md:flex-row md:items-center md:justify-between">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[12px] text-[#6f6f6f]">
                      <span>{posts.filter((post) => drafts[post.id]?.linkedinEnabled).length} LinkedIn posts</span>
                      <span>{posts.filter((post) => drafts[post.id]?.redditEnabled).length} Reddit posts</span>
                      <span>{timezone}</span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => router.push(`${basePath}/${campaignId}`)}
                        className="inline-flex h-[32px] items-center rounded-md border border-[#d5d5d5] bg-white px-3 text-[12px] font-[450] text-[#555] hover:bg-[#f7f7f7]"
                      >
                        Back to review
                      </button>

                      <button
                        type="button"
                        onClick={() => void scheduleCampaign()}
                        disabled={saving || scheduleCount === 0}
                        className="inline-flex h-[32px] items-center gap-1.5 rounded-md border border-[#2fa36b] bg-[#3ecf8e] px-4 text-[12px] font-medium text-[#103b2a] transition-colors hover:bg-[#36c484] disabled:cursor-not-allowed disabled:opacity-55"
                      >
                        {saving ? (
                          <Loader2 className="h-[14px] w-[14px] animate-spin" />
                        ) : (
                          <Check className="h-[14px] w-[14px]" strokeWidth={1.8} />
                        )}
                        {saving ? "Scheduling…" : `Schedule ${scheduleCount} posts`}
                        {!saving ? (
                          <ChevronRight className="h-[13px] w-[13px]" strokeWidth={1.7} />
                        ) : null}
                      </button>
                    </div>
                  </div>
                </section>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
