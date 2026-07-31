"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  orderBy,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import { motion } from "framer-motion";
import { CircleFlag } from "react-circle-flags";
import AddPromptModal, { type AddPromptPayload } from "./AddPromptModal";
import {
  BadgeCheck,
  Bot,
  Check,
  ChevronDown,
  ChevronsUpDown,
  Clock3,
  Eye,
  FileUp,
  Folder,
  ListFilter,
  Plus,
  Search,
  Sparkles,
  X,
  type LucideIcon,
} from "lucide-react";

type PromptStatus = "active" | "suggested" | "inactive";
type PromptFilter = "active" | "suggested" | "inactive";
type SortMode = "recent" | "impact";
type ModelFilter = "all" | "chatgpt" | "gemini" | "claude" | "perplexity";

type ColumnKey =
  | "prompt"
  | "tags"
  | "location"
  | "visibility"
  | "sentiment"
  | "position"
  | "mentions"
  | "action";

type PromptTag = {
  label: string;
  color: string;
};

type PromptLocation = {
  label: string;
  code: string;
};

type PromptRow = {
  id: string;
  prompt: string;
  description: string;
  status: PromptStatus;
  visibility: number;
  sentiment: number;
  position: string;
  mentions: number;
  model: string;
  models: string[];
  topic: string;
  timeAgo: string;
  impact: number;
  tags: PromptTag[];
  location: PromptLocation;
};

type TopicRow = {
  id: string;
  label: string;
  count: number;
};

type FilterOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
};

type StyleVars = React.CSSProperties & Record<string, string>;

type ResizeState = {
  key: ColumnKey;
  startX: number;
  startWidth: number;
};

const PRIMARY_BUTTON = "#8677FF";
const PRIMARY_BUTTON_HOVER = "#7565FF";

const TAG_COLORS = {
  blue: "#C7D1F2",
  orange: "#EFBBA7",
  cyan: "#A7DDEE",
  green: "#B2E4B8",
  mint: "#BDE4DD",
  pink: "#ECAFC6",
  purple: "#CBB0E0",
};

const PROMPT_TAG_COLOR_LIST = [
  TAG_COLORS.orange,
  TAG_COLORS.blue,
  TAG_COLORS.purple,
  TAG_COLORS.green,
  TAG_COLORS.pink,
  TAG_COLORS.cyan,
  TAG_COLORS.mint,
];

const PROMPT_TAG_STYLES: Record<string, { bg: string; text: string }> = {
  informational: {
    bg: "#FFE3C2",
    text: "#EA580C",
  },
  branded: {
    bg: "#DCEBFF",
    text: "#2563EB",
  },
  transactional: {
    bg: "#FFE1E5",
    text: "#E11D48",
  },
  comparison: {
    bg: "#E7D5FF",
    text: "#8A3FFC",
  },
  agency: {
    bg: "#DDF8DF",
    text: "#16A34A",
  },
  startup: {
    bg: "#DDF7F7",
    text: "#0891B2",
  },
  founder: {
    bg: "#E3F7C8",
    text: "#65A30D",
  },

  // Exact modal tag styles used by existing saved prompt tags.
  ai: {
    bg: "#D8FBFF",
    text: "#087F93",
  },
  visibility: {
    bg: "#D8FBFF",
    text: "#087F93",
  },
  ugc: {
    bg: "#D8FBFF",
    text: "#087F93",
  },
  marketing: {
    bg: "#F1E2FF",
    text: "#8A22CF",
  },
  competitor: {
    bg: "#F1E2FF",
    text: "#8A22CF",
  },
  reference: {
    bg: "#F1E2FF",
    text: "#8A22CF",
  },
  analytics: {
    bg: "#EFFFC7",
    text: "#6A9F17",
  },
  growth: {
    bg: "#EFFFC7",
    text: "#6A9F17",
  },
  institutional: {
    bg: "#EFFFC7",
    text: "#6A9F17",
  },
  other: {
    bg: "#F4F5F6",
    text: "#4B5563",
  },
  "non-branded": {
    bg: "#F4F5F6",
    text: "#4B5563",
  },
};

function getPromptTagStyle(label: string, fallbackColor: string) {
  const normalized = label.trim().toLowerCase();

  return (
    PROMPT_TAG_STYLES[normalized] ?? {
      bg: fallbackColor,
      text: "#181925",
    }
  );
}

function getPromptTagColor(label: string) {
  const normalized = label.trim().toLowerCase();

  if (
    normalized.includes("brand") ||
    normalized === "ai" ||
    normalized === "visibility"
  ) {
    return TAG_COLORS.blue;
  }

  if (
    normalized.includes("market") ||
    normalized.includes("info") ||
    normalized.includes("non-branded")
  ) {
    return TAG_COLORS.orange;
  }

  if (
    normalized.includes("comparison") ||
    normalized.includes("competitor")
  ) {
    return TAG_COLORS.purple;
  }

  if (normalized.includes("agency") || normalized.includes("growth")) {
    return TAG_COLORS.green;
  }

  let hash = 0;

  for (let index = 0; index < normalized.length; index += 1) {
    hash = normalized.charCodeAt(index) + ((hash << 5) - hash);
  }

  return PROMPT_TAG_COLOR_LIST[Math.abs(hash) % PROMPT_TAG_COLOR_LIST.length];
}

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  prompt: 460,
  tags: 230,
  location: 150,
  visibility: 120,
  sentiment: 120,
  position: 100,
  mentions: 105,
  action: 110,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  prompt: 280,
  tags: 140,
  location: 120,
  visibility: 88,
  sentiment: 92,
  position: 80,
  mentions: 88,
  action: 90,
};

const MAX_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  prompt: 760,
  tags: 420,
  location: 240,
  visibility: 180,
  sentiment: 180,
  position: 150,
  mentions: 160,
  action: 150,
};

const MODEL_FILTER_OPTIONS: FilterOption<ModelFilter>[] = [
  { value: "all", label: "All models" },
  { value: "chatgpt", label: "ChatGPT" },
  { value: "gemini", label: "Gemini" },
  { value: "claude", label: "Claude" },
  { value: "perplexity", label: "Perplexity" },
];

const INITIAL_ROWS: PromptRow[] = [];


function cleanString(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return "";
}

function firstCleanString(...values: unknown[]) {
  for (const value of values) {
    const text = cleanString(value);
    if (text) return text;
  }

  return "";
}

function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "topic";
}

function uniqueCleanStrings(values: unknown[]) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const text = cleanString(value);
    const key = text.toLowerCase();

    if (!text || seen.has(key)) return;

    seen.add(key);
    result.push(text);
  });

  return result;
}

function normalizePromptKeyPart(value: unknown) {
  return cleanString(value).toLowerCase().replace(/\s+/g, " ");
}

function buildPromptUniqueKey({
  prompt,
  topic,
  locationCode,
  models,
}: {
  prompt: string;
  topic: string;
  locationCode: string;
  models: string[];
}) {
  return [
    normalizePromptKeyPart(prompt),
    normalizePromptKeyPart(topic),
    normalizePromptKeyPart(locationCode),
    [...models].map((model) => normalizePromptKeyPart(model)).sort().join("+"),
  ].join("|");
}

function dedupePromptRows(rows: PromptRow[]) {
  const seen = new Set<string>();
  const result: PromptRow[] = [];

  rows.forEach((row) => {
    const key = buildPromptUniqueKey({
      prompt: row.prompt,
      topic: row.topic,
      locationCode: row.location.code,
      models: row.models,
    });

    if (seen.has(key)) return;

    seen.add(key);
    result.push(row);
  });

  return result;
}

function toFiniteNumber(value: unknown, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function normalizePromptStatus(value: unknown): PromptStatus {
  const status = cleanString(value).toLowerCase();

  if (status === "suggested") return "suggested";
  if (status === "inactive" || status === "rejected" || status === "archived") {
    return "inactive";
  }

  return "active";
}

function normalizeModels(value: unknown) {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? [value] : [];
  const models = raw
    .map((item) => cleanString(item).toLowerCase())
    .map((item) => {
      if (item.includes("gpt") || item.includes("openai")) return "chatgpt";
      if (item.includes("claude") || item.includes("anthropic")) return "claude";
      if (item.includes("gemini") || item.includes("google")) return "gemini";
      if (item.includes("perplexity")) return "perplexity";
      return item;
    })
    .filter(Boolean);

  return Array.from(new Set(models.length ? models : ["chatgpt"]));
}

function modelLabel(model: string) {
  switch (model) {
    case "chatgpt":
      return "ChatGPT";
    case "claude":
      return "Claude";
    case "gemini":
      return "Gemini";
    case "perplexity":
      return "Perplexity";
    default:
      return model.charAt(0).toUpperCase() + model.slice(1);
  }
}

function toMillis(value: unknown) {
  if (!value) return 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (typeof value === "object") {
    const record = value as { seconds?: number; toDate?: () => Date };
    if (typeof record.toDate === "function") return record.toDate().getTime();
    if (typeof record.seconds === "number") return record.seconds * 1000;
  }

  return 0;
}

function formatTimeAgo(value: unknown) {
  const ms = toMillis(value);
  if (!ms) return "—";

  const diff = Math.max(0, Date.now() - ms);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.floor(diff / minute)}m`;
  if (diff < day) return `${Math.floor(diff / hour)}h`;
  return `${Math.floor(diff / day)}d`;
}

function getLocationFromPromptData(data: Record<string, unknown>): PromptLocation {
  const location = data.location;

  if (location && typeof location === "object") {
    const record = location as Record<string, unknown>;
    const label = firstCleanString(record.label, record.countryName, record.name, data.locationLabel);
    const code = firstCleanString(record.countryCode, record.code, data.countryCode, "global").toLowerCase();

    return {
      label: label || (code === "global" ? "Global" : code.toUpperCase()),
      code: code || "global",
    };
  }

  const label = firstCleanString(data.locationLabel, location, data.countryName, data.country, "Global");
  const code = firstCleanString(data.countryCode, label === "Global" ? "global" : "").toLowerCase();

  return {
    label,
    code: code || "global",
  };
}

function getPromptTags(data: Record<string, unknown>, topic: string): PromptTag[] {
  const rawTags = Array.isArray(data.tags) ? data.tags : [];
  const labels = uniqueCleanStrings(rawTags);
  const finalLabels = labels.length ? labels : topic ? [topic] : [];

  return finalLabels.map((label) => ({
    label,
    color: getPromptTagColor(label),
  }));
}

function mapPromptDoc(id: string, data: Record<string, unknown>): PromptRow | null {
  const prompt = firstCleanString(data.prompt, data.query, data.title, data.customerSearch, data.search);
  if (!prompt) return null;

  const topic = firstCleanString(data.topic, data.category, "No topic");
  const status = normalizePromptStatus(data.status);
  const models = normalizeModels(data.models ?? data.aiModels ?? data.platforms ?? data.model ?? data.aiPlatform);
  const primaryModel = models[0] || "chatgpt";
  const checkedAcross = models.length === 1 ? modelLabel(primaryModel) : `${modelLabel(primaryModel)} · checked across ${models.length} AI models`;
  const createdOrUpdatedAt = data.updatedAt ?? data.createdAt;
  const rankValue = firstCleanString(data.position, data.rank, data.averageRank);
  const numericRank = Number(rankValue);
  const position = rankValue
    ? rankValue.startsWith("#") || rankValue === "—"
      ? rankValue
      : Number.isFinite(numericRank)
        ? `#${numericRank}`
        : rankValue
    : "—";

  return {
    id,
    prompt,
    description:
      firstCleanString(data.description) ||
      `${checkedAcross} · ${status === "suggested" ? "suggested by AI" : "added manually"}`,
    status,
    visibility: Math.round(toFiniteNumber(data.visibility ?? data.visibilityScore ?? data.ownBrandVisibility, 0)),
    sentiment: Math.round(toFiniteNumber(data.sentiment ?? data.sentimentScore, 0)),
    position,
    mentions: Math.round(toFiniteNumber(data.mentions ?? data.mentionCount ?? data.aiRecommendations, 0)),
    model: primaryModel,
    models,
    topic,
    timeAgo: formatTimeAgo(createdOrUpdatedAt),
    impact: Math.round(toFiniteNumber(data.impact ?? data.score ?? data.visibility, 0)),
    location: getLocationFromPromptData(data),
    tags: getPromptTags(data, topic),
  };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function MiniSegment({
  active,
  onClick,
  children,
  groupId,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  groupId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative z-10 flex h-[30px] min-w-[30px] items-center justify-center rounded-full px-2 text-[13px]",
        active
          ? "text-[var(--fg-4)]"
          : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
      ].join(" ")}
    >
      {active ? (
        <motion.span
          layoutId={`segment-pill-${groupId}`}
          className="absolute inset-0 rounded-full bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
          transition={{
            type: "spring",
            stiffness: 420,
            damping: 34,
            mass: 0.7,
          }}
        />
      ) : null}

      <span className="relative z-10 flex items-center justify-center">
        {children}
      </span>
    </button>
  );
}

function ResizableHeaderCell({
  label,
  columnKey,
  align = "left",
  sticky = false,
  onResizeStart,
}: {
  label: string;
  columnKey: ColumnKey;
  align?: "left" | "center";
  sticky?: boolean;
  onResizeStart: (
    event: React.PointerEvent<HTMLButtonElement>,
    key: ColumnKey
  ) => void;
}) {
  return (
    <div
      className={[
        "relative flex h-full min-w-0 items-center",
        align === "center"
          ? "justify-center text-center"
          : "justify-start text-left",
        sticky
          ? "sticky left-5 z-[1000] bg-[#FAFAFA] pr-5 before:pointer-events-none before:absolute before:inset-y-0 before:-left-5 before:z-0 before:w-5 before:bg-[#FAFAFA] after:pointer-events-none after:absolute after:inset-y-0 after:-right-4 after:z-0 after:w-4 after:bg-[#FAFAFA]"
          : "",
      ].join(" ")}
    >
      <span className="relative z-10 truncate">{label}</span>

      <button
        type="button"
        aria-label={`Resize ${label} column`}
        onPointerDown={(event) => onResizeStart(event, columnKey)}
        className="absolute -right-2 top-1/2 z-[1010] flex h-7 w-4 -translate-y-1/2 cursor-col-resize items-center justify-center rounded-sm opacity-0 transition-opacity hover:opacity-100 group-hover/tableheader:opacity-100"
      >
        <span className="block h-4 w-px rounded-full bg-black/20" />
      </button>
    </div>
  );
}

function PromptStatusTabs({
  value,
  counts,
  onChange,
}: {
  value: PromptFilter;
  counts: Record<PromptFilter, number>;
  onChange: (value: PromptFilter) => void;
}) {
  const tabs: Array<{
    value: PromptFilter;
    label: string;
    icon: LucideIcon;
  }> = [
    { value: "active", label: "Active", icon: BadgeCheck },
    { value: "suggested", label: "Suggested", icon: Sparkles },
    { value: "inactive", label: "Inactive", icon: Eye },
  ];

  return (
    <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
      {tabs.map((tab) => {
        const active = value === tab.value;
        const Icon = tab.icon;

        return (
          <button
            key={tab.value}
            type="button"
            onClick={() => onChange(tab.value)}
            className={[
              "relative z-10 flex h-[30px] items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-medium tracking-[-0.01em]",
              active
                ? "text-[var(--fg-4)]"
                : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
            ].join(" ")}
          >
            {active ? (
              <motion.span
                layoutId="prompt-status-tab-pill"
                className="absolute inset-0 rounded-full bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                transition={{
                  type: "spring",
                  stiffness: 420,
                  damping: 34,
                  mass: 0.7,
                }}
              />
            ) : null}

            <span className="relative z-10 flex items-center gap-1.5">
              <Icon size={14} strokeWidth={2} />
              <span>{tab.label}</span>

              {tab.value === "suggested" ? (
                <span
                  className={[
                    "flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold",
                    active
                      ? "bg-[#181925] text-white"
                      : "bg-[var(--bg-3)] text-[var(--fg-3)]",
                  ].join(" ")}
                >
                  {counts.suggested}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function PromptTags({ tags }: { tags: PromptTag[] }) {
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-hidden">
      {tags.map((tag) => {
        const color = getPromptTagStyle(tag.label, tag.color);

        return (
          <span
            key={tag.label}
            className="inline-flex h-[20px] shrink-0 items-center rounded-[5px] px-1.5 text-[11px] font-medium leading-none"
            style={{
              backgroundColor: color.bg,
              color: color.text,
            }}
          >
            {tag.label}
          </span>
        );
      })}
    </div>
  );
}

function GlobalFlagStack() {
  return (
    <span className="relative flex h-5 w-10 shrink-0 items-center">
      <span className="absolute left-0 z-30 flex h-5 w-5 overflow-hidden rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
        <CircleFlag countryCode="eu" height={20} width={20} />
      </span>

      <span className="absolute left-[10px] z-20 flex h-5 w-5 overflow-hidden rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
        <CircleFlag countryCode="us" height={20} width={20} />
      </span>

      <span className="absolute left-[20px] z-10 flex h-5 w-5 overflow-hidden rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
        <CircleFlag countryCode="cn" height={20} width={20} />
      </span>
    </span>
  );
}

function LocationCell({ location }: { location: PromptLocation }) {
  const isGlobal = location.code === "global";

  return (
    <div className="relative z-0 flex min-w-0 items-center justify-start gap-2">
      {isGlobal ? (
        <GlobalFlagStack />
      ) : (
        <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-[var(--bg-2)] shadow-[0_0_0_1px_rgba(0,0,0,0.04)]">
          <CircleFlag countryCode={location.code} height={20} width={20} />
        </span>
      )}

      <span className="truncate text-[13px] font-medium text-[var(--fg-4)]">
        {location.label}
      </span>
    </div>
  );
}

function TopicButton({
  topic,
  active,
  onClick,
}: {
  topic: TopicRow;
  active?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "flex h-8 w-full items-center justify-between rounded-[8px] px-2.5 text-left text-[13px] font-medium tracking-[-0.01em] transition-colors",
        active
          ? "bg-[#F4F4F4] text-[#111111]"
          : "text-[#181925] hover:bg-[#F7F7F7]",
      ].join(" ")}
    >
      <span className="min-w-0 truncate">{topic.label}</span>
      <span className="ml-3 shrink-0 text-[12px] font-medium text-[#8f8f8f]">
        {topic.count}
      </span>
    </button>
  );
}

function HeaderActionButton({
  children,
  icon,
  primary = false,
  onClick,
}: {
  children: React.ReactNode;
  icon?: React.ReactNode;
  primary?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={
        primary
          ? {
              backgroundColor: PRIMARY_BUTTON,
            }
          : undefined
      }
      onMouseEnter={(event) => {
        if (!primary) return;
        event.currentTarget.style.backgroundColor = PRIMARY_BUTTON_HOVER;
      }}
      onMouseLeave={(event) => {
        if (!primary) return;
        event.currentTarget.style.backgroundColor = PRIMARY_BUTTON;
      }}
      className={[
        "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium tracking-[-0.01em] transition-all active:scale-[0.99]",
        primary
          ? "text-white shadow-[0px_1px_1px_rgba(0,0,0,0.10)]"
          : "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
      ].join(" ")}
    >
      {icon ? <span className="shrink-0">{icon}</span> : null}
      {children}
    </button>
  );
}

function VisibilityValue({ value }: { value: number }) {
  const isEmpty = value <= 0;

  return (
    <span
      className={[
        "text-sm font-medium md:text-[13px]",
        isEmpty ? "text-[var(--fg-2)]" : "text-[var(--fg-4)]",
      ].join(" ")}
    >
      {isEmpty ? "—" : `${value}%`}
    </span>
  );
}

function SentimentValue({ value }: { value: number }) {
  const isEmpty = value <= 0;

  if (isEmpty) {
    return (
      <span className="text-sm font-medium text-[var(--fg-2)] md:text-[13px]">
        —
      </span>
    );
  }

  return (
    <span className="inline-flex items-center justify-center gap-1.5 text-sm font-medium text-[var(--fg-4)] md:text-[13px]">
      <span className="h-1.5 w-1.5 rounded-full bg-[#8ccf15]" />
      {value}
    </span>
  );
}

function PositionValue({ value }: { value: string }) {
  const isEmpty = value === "—";

  return (
    <span
      className={[
        "text-sm font-medium md:text-[13px]",
        isEmpty ? "text-[var(--fg-2)]" : "text-[var(--fg-4)]",
      ].join(" ")}
    >
      {value}
    </span>
  );
}

function MentionsValue({ value }: { value: number }) {
  const isEmpty = value <= 0;

  return (
    <span
      className={[
        "inline-flex items-center justify-center gap-1.5 text-sm font-medium md:text-[13px]",
        isEmpty ? "text-[var(--fg-2)]" : "text-[var(--fg-4)]",
      ].join(" ")}
    >
      <Bot size={10} strokeWidth={2.2} className="text-[var(--fg-2)]" />
      {value}
    </span>
  );
}

function SuggestedRowActions({
  onApprove,
  onReject,
}: {
  onApprove: () => void;
  onReject: () => void;
}) {
  return (
    <div className="flex items-center justify-center gap-1.5">
      <button
        type="button"
        aria-label="Reject prompt"
        onClick={onReject}
        className="flex h-[26px] w-[26px] items-center justify-center rounded-[8px] bg-[var(--bg-2)] text-[var(--fg-3)] transition-colors hover:bg-[var(--bg-3)] hover:text-[var(--fg-4)]"
      >
        <X size={14} strokeWidth={2.1} />
      </button>

      <button
        type="button"
        aria-label="Track prompt"
        onClick={onApprove}
        className="flex h-[26px] w-[26px] items-center justify-center rounded-[8px] bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] transition-all hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]"
      >
        <Check size={14} strokeWidth={2.1} />
      </button>
    </div>
  );
}

export default function NewPageTwoPanels() {
  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const resizeStateRef = useRef<ResizeState | null>(null);

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isLoadingPrompts, setIsLoadingPrompts] = useState(true);
  const [promptRows, setPromptRows] = useState<PromptRow[]>(INITIAL_ROWS);
  const [query, setQuery] = useState("");
  const [promptFilter, setPromptFilter] = useState<PromptFilter>("suggested");
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const [modelFilter, setModelFilter] = useState<ModelFilter>("all");
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState("all");
  const [isAddPromptModalOpen, setIsAddPromptModalOpen] = useState(false);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);

  useEffect(() => {
    return onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });
  }, []);

  useEffect(() => {
    if (!currentUser?.uid) {
      setPromptRows([]);
      setIsLoadingPrompts(false);
      return;
    }

    setIsLoadingPrompts(true);

    const promptsRef = collection(db, "businesses", currentUser.uid, "Prompts");
    const promptsQuery = firestoreQuery(promptsRef, orderBy("createdAt", "desc"));

    return onSnapshot(
      promptsQuery,
      (snapshot) => {
        const rows = snapshot.docs
          .map((promptDoc) => mapPromptDoc(promptDoc.id, promptDoc.data() as Record<string, unknown>))
          .filter((row): row is PromptRow => Boolean(row));

        setPromptRows(dedupePromptRows(rows));
        setIsLoadingPrompts(false);
      },
      () => {
        setPromptRows([]);
        setIsLoadingPrompts(false);
      },
    );
  }, [currentUser?.uid]);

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
    function handlePointerMove(event: PointerEvent) {
      const resizeState = resizeStateRef.current;
      if (!resizeState) return;

      const delta = event.clientX - resizeState.startX;
      const nextWidth = clamp(
        resizeState.startWidth + delta,
        MIN_COLUMN_WIDTHS[resizeState.key],
        MAX_COLUMN_WIDTHS[resizeState.key]
      );

      setColumnWidths((currentWidths) => ({
        ...currentWidths,
        [resizeState.key]: nextWidth,
      }));
    }

    function handlePointerUp() {
      if (!resizeStateRef.current) return;

      resizeStateRef.current = null;
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    }

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, []);

  const promptCounts = useMemo(() => {
    return promptRows.reduce<Record<PromptFilter, number>>(
      (acc, row) => {
        acc[row.status] += 1;
        return acc;
      },
      {
        active: 0,
        suggested: 0,
        inactive: 0,
      }
    );
  }, [promptRows]);

  const topics = useMemo<TopicRow[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    promptRows.forEach((row) => {
      const label = row.topic || "No topic";
      const id = slugify(label);
      const current = counts.get(id);

      counts.set(id, {
        label,
        count: (current?.count ?? 0) + 1,
      });
    });

    return [
      { id: "all", label: "All prompts", count: promptRows.length },
      ...Array.from(counts.entries())
        .map(([id, value]) => ({ id, ...value }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    ];
  }, [promptRows]);

  const suggestedTopics = useMemo<TopicRow[]>(() => {
    const counts = new Map<string, { label: string; count: number }>();

    promptRows
      .filter((row) => row.status === "suggested")
      .forEach((row) => {
        const label = row.topic || "No topic";
        const id = slugify(label);
        const current = counts.get(id);

        counts.set(id, {
          label,
          count: (current?.count ?? 0) + 1,
        });
      });

    return Array.from(counts.entries())
      .map(([id, value]) => ({ id, ...value }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [promptRows]);

  useEffect(() => {
    if (selectedTopicId === "all") return;
    if (topics.some((topic) => topic.id === selectedTopicId)) return;
    setSelectedTopicId("all");
  }, [selectedTopicId, topics]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();

    let nextRows = promptRows.filter((row) => {
      const matchesQuery =
        !q ||
        row.prompt.toLowerCase().includes(q) ||
        row.description.toLowerCase().includes(q) ||
        row.model.toLowerCase().includes(q) ||
        row.location.label.toLowerCase().includes(q) ||
        row.location.code.toLowerCase().includes(q) ||
        row.tags.some((tag) => tag.label.toLowerCase().includes(q));

      const matchesPromptStatus = row.status === promptFilter;

      const matchesModel =
        modelFilter === "all"
          ? true
          : row.model === modelFilter || row.models.includes(modelFilter);

      const matchesTopic =
        selectedTopicId === "all" ? true : slugify(row.topic) === selectedTopicId;

      return matchesQuery && matchesPromptStatus && matchesModel && matchesTopic;
    });

    if (sortMode === "impact") {
      nextRows = [...nextRows].sort((a, b) => b.impact - a.impact);
    }

    return nextRows;
  }, [modelFilter, promptFilter, promptRows, query, selectedTopicId, sortMode]);

  const hasActiveMenuFilter = modelFilter !== "all";
  const isSuggestedView = promptFilter === "suggested";

  const visibleColumnKeys: ColumnKey[] = isSuggestedView
    ? [
        "prompt",
        "tags",
        "location",
        "visibility",
        "sentiment",
        "position",
        "mentions",
        "action",
      ]
    : [
        "prompt",
        "tags",
        "location",
        "visibility",
        "sentiment",
        "position",
        "mentions",
      ];

  const tableMinWidth =
    visibleColumnKeys.reduce((total, key) => total + columnWidths[key], 0) +
    (visibleColumnKeys.length - 1) * 16 +
    40;

  const promptGridStyle: React.CSSProperties = {
    minWidth: `${tableMinWidth}px`,
    gridTemplateColumns: visibleColumnKeys
      .map((key) => `${columnWidths[key]}px`)
      .join(" "),
  };

  function startColumnResize(
    event: React.PointerEvent<HTMLButtonElement>,
    key: ColumnKey
  ) {
    event.preventDefault();
    event.stopPropagation();

    resizeStateRef.current = {
      key,
      startX: event.clientX,
      startWidth: columnWidths[key],
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  async function updatePromptStatus(promptId: string, status: PromptStatus) {
    if (!currentUser?.uid) return;

    const promptRef = doc(db, "businesses", currentUser.uid, "Prompts", promptId);

    await updateDoc(promptRef, {
      status,
      updatedAt: serverTimestamp(),
    });
  }

  function approvePrompt(promptId: string) {
    void updatePromptStatus(promptId, "active");
  }

  function rejectPrompt(promptId: string) {
    void updatePromptStatus(promptId, "inactive");
  }

  async function updateAllSuggested(status: PromptStatus) {
    if (!currentUser?.uid) return;

    const suggestedRows = promptRows.filter((row) => row.status === "suggested");
    if (!suggestedRows.length) return;

    const batch = writeBatch(db);

    suggestedRows.forEach((row) => {
      batch.update(doc(db, "businesses", currentUser.uid, "Prompts", row.id), {
        status,
        updatedAt: serverTimestamp(),
      });
    });

    await batch.commit();
  }

  function trackAllSuggested() {
    void updateAllSuggested("active");
  }

  function rejectAllSuggested() {
    void updateAllSuggested("inactive");
  }

  async function handleAddPrompt(payload: AddPromptPayload) {
    if (!currentUser?.uid) {
      throw new Error("You need to be signed in to save prompts.");
    }

    const cleanPrompts = payload.prompts
      .map((prompt) => prompt.trim())
      .filter(Boolean);

    if (!cleanPrompts.length) return;

    const batch = writeBatch(db);
    const promptsRef = collection(db, "businesses", currentUser.uid, "Prompts");
    const cleanTags = uniqueCleanStrings(payload.tags ?? []);
    const cleanModels = normalizeModels(payload.models ?? ["chatgpt"]);
    const topic = payload.topic || "No topic";
    const locationCode = payload.location.countryCode.toLowerCase();
    const existingKeys = new Set(
      promptRows.map((row) =>
        buildPromptUniqueKey({
          prompt: row.prompt,
          topic: row.topic,
          locationCode: row.location.code,
          models: row.models,
        }),
      ),
    );
    let addedCount = 0;

    cleanPrompts.forEach((prompt) => {
      const key = buildPromptUniqueKey({
        prompt,
        topic,
        locationCode,
        models: cleanModels,
      });

      if (existingKeys.has(key)) return;

      existingKeys.add(key);
      addedCount += 1;

      const promptRef = doc(promptsRef);

      batch.set(promptRef, {
        prompt,
        query: prompt,
        title: prompt,

        topic,
        location: payload.location,
        countryCode: payload.location.countryCode,
        countryName: payload.location.countryName,
        locationLabel: payload.location.label,

        tags: cleanTags.length ? cleanTags : [topic],
        models: cleanModels,
        aiModels: cleanModels,

        status: "active",
        source: "manual",

        visibility: 0,
        sentiment: 0,
        position: "—",
        mentions: 0,
        impact: 0,

        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });

    if (addedCount === 0) {
      setPromptFilter("active");
      setSelectedTopicId("all");
      return;
    }

    await batch.commit();

    setPromptFilter("active");
    setSelectedTopicId("all");
  }

  return (
    <div className="h-full min-h-0 w-full text-[#181925]">
      <div className="flex h-full min-h-0 w-full flex-col gap-2 md:flex-row">
        <section className="flex h-[320px] min-h-0 shrink-0 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)] md:h-full md:w-[300px]">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] px-4">
            <button
              type="button"
              className="flex min-w-0 items-center gap-2 text-left"
            >
              <Folder
                size={16}
                strokeWidth={1.8}
                className="shrink-0 text-[#8f8f8f]"
              />
              <span className="truncate text-[14px] font-semibold tracking-[-0.02em] text-[#191919]">
                Topics
              </span>
              <ChevronDown
                size={14}
                strokeWidth={1.8}
                className="shrink-0 text-[#9b9b9b]"
              />
            </button>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="border-b border-black/[0.06] px-3 py-3">
              <button
                type="button"
                className="flex h-8 w-full items-center justify-between rounded-[8px] px-2.5 text-left text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition-colors hover:bg-[#F7F7F7]"
              >
                <span>Add topic</span>
                <Plus size={15} strokeWidth={2} className="text-[#181925]" />
              </button>
            </div>

            <div className="px-3 py-3">
              <div className="mb-2 px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#9b9b9b]">
                Topics
              </div>

              <div className="space-y-0.5">
                {topics.map((topic) => (
                  <TopicButton
                    key={topic.id}
                    topic={topic}
                    active={selectedTopicId === topic.id}
                    onClick={() => setSelectedTopicId(topic.id)}
                  />
                ))}
              </div>

              {suggestedTopics.length > 0 ? (
                <>
                  <div className="mb-2 mt-6 px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#9b9b9b]">
                    Suggested Topics
                  </div>

                  <div className="space-y-0.5">
                    {suggestedTopics.map((topic) => (
                      <TopicButton
                        key={topic.id}
                        topic={topic}
                        active={selectedTopicId === topic.id}
                        onClick={() => setSelectedTopicId(topic.id)}
                      />
                    ))}
                  </div>
                </>
              ) : null}
            </div>
          </div>
        </section>

        <section
          className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]"
          style={
            {
              fontFamily:
                '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
              letterSpacing: "-0.02em",
              "--background": "#ffffff",
              "--background-subtle": "#fafafa",
              "--bg-1": "#ffffff",
              "--bg-2": "#f5f5f5",
              "--bg-3": "#f0f0f0",
              "--bg-4": "#e8e8e8",
              "--fg-1": "#b3b3b3",
              "--fg-2": "#999999",
              "--fg-3": "#666666",
              "--fg-4": "#181925",
              "--bg-a1": "rgba(0,0,0,0.03)",
              "--bg-a2": "rgba(0,0,0,0.05)",
              "--bg-a3": "rgba(0,0,0,0.08)",
              "--purple-2": "#dad9fc",
              "--purple-4": "#8677FF",
            } as StyleVars
          }
        >
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 overflow-visible border-b border-black/[0.06] px-5">
            <div className="min-w-0">
              <h1 className="truncate text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                AI Prompts
              </h1>
            </div>

            <div className="flex shrink-0 items-center gap-2 overflow-visible py-1 pr-1">
              <HeaderActionButton icon={<FileUp size={14} strokeWidth={2} />}>
                Import keywords
              </HeaderActionButton>

              <HeaderActionButton
                icon={<Plus size={14} strokeWidth={2} />}
                onClick={() => setIsAddPromptModalOpen(true)}
              >
                Add prompt
              </HeaderActionButton>

              <HeaderActionButton
                primary
                icon={<Sparkles size={14} strokeWidth={2} />}
              >
                AI Suggest
              </HeaderActionButton>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col bg-[var(--background)] text-[var(--fg-3)] antialiased">
            <main className="flex min-h-0 flex-1 flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="flex w-full flex-1 flex-col gap-6 pb-16 pt-5">
                  <div className="flex w-full flex-col gap-5 px-5">
                    <div className="flex items-center justify-between gap-4">
                      <PromptStatusTabs
                        value={promptFilter}
                        counts={promptCounts}
                        onChange={setPromptFilter}
                      />

                      <div className="flex items-center justify-end gap-4">
                        <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                          <MiniSegment
                            groupId="sort"
                            active={sortMode === "recent"}
                            onClick={() => setSortMode("recent")}
                          >
                            <Clock3 size={16} />
                          </MiniSegment>

                          <MiniSegment
                            groupId="sort"
                            active={sortMode === "impact"}
                            onClick={() => setSortMode("impact")}
                          >
                            <ChevronsUpDown size={16} />
                          </MiniSegment>
                        </div>

                        <div className="relative" ref={filterMenuRef}>
                          <button
                            type="button"
                            onClick={() =>
                              setIsFilterMenuOpen((prev) => !prev)
                            }
                            className={[
                              "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-all active:scale-[0.99]",
                              isFilterMenuOpen || hasActiveMenuFilter
                                ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                                : "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                            ].join(" ")}
                          >
                            <ListFilter
                              size={16}
                              className="text-[var(--fg-2)]"
                            />
                          </button>

                          {isFilterMenuOpen ? (
                            <div className="absolute right-0 top-[38px] z-50 w-[220px] overflow-hidden rounded-[16px] bg-[var(--background)] shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                              <div className="flex items-center justify-between px-2 pb-2 pt-2.5">
                                <div className="text-sm font-medium text-[var(--fg-2)]">
                                  Model
                                </div>

                                <button
                                  type="button"
                                  onClick={() => setModelFilter("all")}
                                  className="flex h-5 items-center rounded-md px-1.5 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg-3)]"
                                >
                                  Reset
                                </button>
                              </div>

                              <div className="px-1.5 pb-1.5">
                                {MODEL_FILTER_OPTIONS.map((option) => {
                                  const active =
                                    modelFilter === option.value;

                                  return (
                                    <button
                                      key={option.value}
                                      type="button"
                                      onClick={() => {
                                        setModelFilter(option.value);
                                        setIsFilterMenuOpen(false);
                                      }}
                                      className={[
                                        "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                        active
                                          ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                          : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                      ].join(" ")}
                                    >
                                      <span className="truncate">
                                        {option.label}
                                      </span>

                                      {active ? (
                                        <Check
                                          size={15}
                                          className="text-[var(--fg-3)]"
                                        />
                                      ) : null}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="relative">
                      <Search
                        size={14}
                        className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                      />

                      <input
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                        placeholder="Search prompts"
                        className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] pl-8 pr-3 text-sm font-medium text-[var(--fg-4)] outline-none ring-0 transition-all placeholder:text-[var(--fg-1)] focus:outline-2 focus:outline-[var(--purple-4)] focus:ring-2 focus:ring-[#D8D3FF] md:max-w-72"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-8">
                    <div className="w-full overflow-x-auto overflow-y-hidden pb-2 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                      <div
                        className="flex flex-col"
                        style={{ minWidth: `${tableMinWidth}px` }}
                      >
                        <div className="flex flex-col">
                          <div className="-mb-px flex flex-col items-start border-y border-black/[0.045] bg-[#FAFAFA]">
                            <div
                              className="group/tableheader grid w-full items-center gap-4 px-5 py-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-black/34"
                              style={promptGridStyle}
                            >
                              <ResizableHeaderCell
                                label="Prompt"
                                columnKey="prompt"
                                sticky
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Tags"
                                columnKey="tags"
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Location"
                                columnKey="location"
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Visibility"
                                columnKey="visibility"
                                align="center"
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Sentiment"
                                columnKey="sentiment"
                                align="center"
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Position"
                                columnKey="position"
                                align="center"
                                onResizeStart={startColumnResize}
                              />

                              <ResizableHeaderCell
                                label="Mentions"
                                columnKey="mentions"
                                align="center"
                                onResizeStart={startColumnResize}
                              />

                              {isSuggestedView ? (
                                <ResizableHeaderCell
                                  label="Action"
                                  columnKey="action"
                                  align="center"
                                  onResizeStart={startColumnResize}
                                />
                              ) : null}
                            </div>
                          </div>

                          <div className="w-full">
                            {filteredRows.map((row) => (
                              <div
                                key={row.id}
                                className="group relative flex min-h-[56px] w-full items-center justify-start text-left"
                              >
                                <div
                                  className="relative grid min-h-[56px] w-full items-center gap-4 rounded-[8px] px-5 py-1.5 transition-colors group-hover:bg-[rgba(0,0,0,0.03)]"
                                  style={promptGridStyle}
                                >
                                  <div className="sticky left-5 z-[1000] flex h-full min-w-0 items-center bg-white pr-5 before:pointer-events-none before:absolute before:inset-y-0 before:-left-5 before:z-0 before:w-5 before:bg-white after:pointer-events-none after:absolute after:inset-y-0 after:-right-4 after:z-0 after:w-4 after:bg-white group-hover:bg-[#fafafa] group-hover:before:bg-[#fafafa] group-hover:after:bg-[#fafafa]">
                                    <div className="relative z-10 min-w-0 flex-1 overflow-hidden">
                                      <h2 className="truncate text-sm font-medium text-[var(--fg-4)]">
                                        {row.prompt}
                                      </h2>

                                      <p className="mt-0.5 truncate text-[11px] font-medium text-[var(--fg-2)]">
                                        {row.description}
                                      </p>
                                    </div>
                                  </div>

                                  <div className="relative z-0 min-w-0">
                                    <PromptTags tags={row.tags} />
                                  </div>

                                  <div className="relative z-0 min-w-0">
                                    <LocationCell location={row.location} />
                                  </div>

                                  <div className="relative z-0 min-w-0 text-center">
                                    <VisibilityValue value={row.visibility} />
                                  </div>

                                  <div className="relative z-0 min-w-0 text-center">
                                    <SentimentValue value={row.sentiment} />
                                  </div>

                                  <div className="relative z-0 min-w-0 text-center">
                                    <PositionValue value={row.position} />
                                  </div>

                                  <div className="relative z-0 min-w-0 text-center">
                                    <MentionsValue value={row.mentions} />
                                  </div>

                                  {isSuggestedView ? (
                                    <div className="relative z-0 flex items-center justify-center">
                                      <SuggestedRowActions
                                        onApprove={() => approvePrompt(row.id)}
                                        onReject={() => rejectPrompt(row.id)}
                                      />
                                    </div>
                                  ) : null}
                                </div>
                              </div>
                            ))}

                            {filteredRows.length === 0 ? (
                              <div className="w-full px-5 py-8 text-sm text-[var(--fg-2)]">
                                {isLoadingPrompts ? "Loading prompts…" : "No prompts found."}
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {isSuggestedView ? (
                <div className="flex h-12 shrink-0 items-center justify-between gap-3 border-t border-[var(--bg-a1)] bg-[var(--background)] px-5">
                  <div className="min-w-0 truncate text-[13px] font-medium text-[var(--fg-2)]">
                    {promptCounts.suggested} suggested prompts
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={rejectAllSuggested}
                      disabled={promptCounts.suggested === 0}
                      className="flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] bg-[var(--bg-2)] px-3 text-[13px] font-medium text-[var(--fg-4)] transition-colors hover:bg-[var(--bg-3)] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <X size={14} strokeWidth={2.1} />
                      Reject all
                    </button>

                    <button
                      type="button"
                      onClick={trackAllSuggested}
                      disabled={promptCounts.suggested === 0}
                      style={{
                        backgroundColor: PRIMARY_BUTTON,
                      }}
                      onMouseEnter={(event) => {
                        event.currentTarget.style.backgroundColor =
                          PRIMARY_BUTTON_HOVER;
                      }}
                      onMouseLeave={(event) => {
                        event.currentTarget.style.backgroundColor =
                          PRIMARY_BUTTON;
                      }}
                      className="flex h-8 shrink-0 items-center gap-1.5 rounded-[8px] px-3 text-[13px] font-medium text-white shadow-[0px_1px_1px_rgba(0,0,0,0.10)] transition-all disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      <Check size={14} strokeWidth={2.1} />
                      Track all
                    </button>
                  </div>
                </div>
              ) : null}
            </main>
          </div>
        </section>
      </div>

      <AddPromptModal
        open={isAddPromptModalOpen}
        onClose={() => setIsAddPromptModalOpen(false)}
        onAdd={handleAddPrompt}
      />
    </div>
  );
}