"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Bot, Check, ChevronDown, Download, Plus, Upload, X } from "lucide-react";
import { CircleFlag } from "react-circle-flags";

export type AddPromptLocation = {
  countryCode: string;
  countryName: string;
  label: string;
};

export type AddPromptPayload = {
  prompts: string[];
  topic: string;
  location: AddPromptLocation;
  tags?: string[];
  models?: string[];
};

type AddPromptModalProps = {
  open: boolean;
  onClose: () => void;
  onAdd?: (payload: AddPromptPayload) => Promise<void> | void;
};

type SelectOption = {
  value: string;
  label: string;
  countryCode?: string;
};

type AiModelOption = {
  value: string;
  label: string;
  domain: string;
};

const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const CONTENT_VARIANTS = {
  enter: { opacity: 0, x: 4 },
  center: { opacity: 1, x: 0 },
  exit: { opacity: 0, x: -4 },
};

const CONTENT_TRANSITION = { duration: 0.04, ease: "linear" } as const;

const BUTTON_LABEL_VARIANTS = {
  initial: { opacity: 0, y: 2, filter: "blur(2px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -2, filter: "blur(2px)" },
};

const BUTTON_LABEL_TRANSITION = { duration: 0.08, ease: "linear" } as const;

const LAYOUT_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 42,
  mass: 0.75,
} as const;

const LOCATION_OPTIONS: AddPromptLocation[] = [
  { countryCode: "us", countryName: "United States", label: "United States" },
  { countryCode: "de", countryName: "Germany", label: "Germany" },
  { countryCode: "gb", countryName: "United Kingdom", label: "United Kingdom" },
  { countryCode: "ca", countryName: "Canada", label: "Canada" },
  { countryCode: "au", countryName: "Australia", label: "Australia" },
  { countryCode: "fr", countryName: "France", label: "France" },
  { countryCode: "nl", countryName: "Netherlands", label: "Netherlands" },
  { countryCode: "es", countryName: "Spain", label: "Spain" },
  { countryCode: "it", countryName: "Italy", label: "Italy" },
  { countryCode: "br", countryName: "Brazil", label: "Brazil" },
  { countryCode: "in", countryName: "India", label: "India" },
];

const TOPIC_OPTIONS = [
  "Product Design",
  "Marketing",
  "AI Visibility",
  "Competitor Research",
  "SaaS Tools",
  "Analytics",
  "Link Tracking",
  "Customer Attribution",
  "Agency Reporting",
  "Organic Growth",
  "Startup Growth",
  "UI/UX Design",
];

const AI_MODEL_OPTIONS: AiModelOption[] = [
  { value: "chatgpt", label: "ChatGPT", domain: "openai.com" },
  { value: "claude", label: "Claude", domain: "anthropic.com" },
  { value: "gemini", label: "Gemini", domain: "google.com" },
  { value: "perplexity", label: "Perplexity", domain: "perplexity.ai" },
];

const DEFAULT_SELECTED_MODELS = AI_MODEL_OPTIONS.map((model) => model.value);

const DEFAULT_TAGS = ["non-branded", "marketing", "ai", "visibility"];

const TAG_COLOR_CLASSES = [
  "bg-[#d8fbff] text-[#087f93]",
  "bg-[#f1e2ff] text-[#8a22cf]",
  "bg-[#efffc7] text-[#6a9f17]",
  "bg-[#f4f5f6] text-[#4b5563]",
];

function getTagColorClass(tag: string) {
  const normalized = tag.trim().toLowerCase();

  if (
    normalized === "ugc" ||
    normalized === "ai" ||
    normalized === "visibility"
  ) {
    return "bg-[#d8fbff] text-[#087f93]";
  }

  if (
    normalized === "reference" ||
    normalized === "marketing" ||
    normalized === "competitor"
  ) {
    return "bg-[#f1e2ff] text-[#8a22cf]";
  }

  if (
    normalized === "institutional" ||
    normalized === "growth" ||
    normalized === "analytics"
  ) {
    return "bg-[#efffc7] text-[#6a9f17]";
  }

  if (normalized === "other" || normalized === "non-branded") {
    return "bg-[#f4f5f6] text-[#4b5563]";
  }

  let hash = 0;

  for (let i = 0; i < normalized.length; i += 1) {
    hash = normalized.charCodeAt(i) + ((hash << 5) - hash);
  }

  const index = Math.abs(hash) % TAG_COLOR_CLASSES.length;

  return TAG_COLOR_CLASSES[index];
}

function normalizeCustomValue(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function slugifyPromptId(input = "") {
  const clean = input
    .toLowerCase()
    .trim()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);

  return clean || "prompt";
}

function parseCsvLine(line: string) {
  const values: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const nextChar = line[index + 1];

    if (char === `"` && inQuotes && nextChar === `"`) {
      current += `"`;
      index += 1;
      continue;
    }

    if (char === `"`) {
      inQuotes = !inQuotes;
      continue;
    }

    if (char === "," && !inQuotes) {
      values.push(current.trim());
      current = "";
      continue;
    }

    current += char;
  }

  values.push(current.trim());

  return values;
}

function parseCsvRows(csvText: string) {
  const lines = csvText
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length < 2) return [];

  const headers = parseCsvLine(lines[0]).map((header) =>
    header.trim().toLowerCase()
  );

  return lines.slice(1).map((line) => {
    const values = parseCsvLine(line);
    const row: Record<string, string> = {};

    headers.forEach((header, index) => {
      row[header] = values[index]?.trim() ?? "";
    });

    return row;
  });
}

function parseMultiValue(value: string) {
  return value
    .split(/[;,|]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeModelValue(value: string) {
  const normalized = value.trim().toLowerCase();

  if (normalized.includes("gpt") || normalized.includes("openai")) {
    return "chatgpt";
  }

  if (normalized.includes("claude") || normalized.includes("anthropic")) {
    return "claude";
  }

  if (normalized.includes("gemini") || normalized.includes("google")) {
    return "gemini";
  }

  if (normalized.includes("perplexity")) {
    return "perplexity";
  }

  return "";
}

function findLocationCode(value: string) {
  const normalized = value.trim().toLowerCase();

  const match = LOCATION_OPTIONS.find(
    (location) =>
      location.countryCode.toLowerCase() === normalized ||
      location.countryName.toLowerCase() === normalized ||
      location.label.toLowerCase() === normalized
  );

  return match?.countryCode ?? "us";
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-left text-[12px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function OptionContent({ option }: { option: SelectOption }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-2 truncate">
      {option.countryCode ? (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
          <CircleFlag countryCode={option.countryCode} height="16" />
        </span>
      ) : null}

      <span className="min-w-0 truncate">{option.label}</span>
    </span>
  );
}

function CustomSelect({
  value,
  options,
  onChange,
  allowCustom = false,
  customPlaceholder = "Search or add",
}: {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  allowCustom?: boolean;
  customPlaceholder?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");

  const selectedOption =
    options.find((option) => option.value === value) ??
    (value
      ? {
          value,
          label: value,
        }
      : options[0]);

  const filteredOptions = useMemo(() => {
    const q = search.trim().toLowerCase();

    if (!q) return options;

    return options.filter((option) => option.label.toLowerCase().includes(q));
  }, [options, search]);

  const cleanCustomValue = normalizeCustomValue(search);

  const canAddCustom =
    allowCustom &&
    cleanCustomValue.length > 0 &&
    !options.some(
      (option) => option.label.toLowerCase() === cleanCustomValue.toLowerCase()
    );

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (!ref.current) return;

      if (!ref.current.contains(event.target as Node)) {
        setOpen(false);
        setSearch("");
      }
    }

    document.addEventListener("mousedown", handleClickOutside);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    const timeout = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);

    return () => window.clearTimeout(timeout);
  }, [open]);

  function handleSelect(nextValue: string) {
    onChange(nextValue);
    setOpen(false);
    setSearch("");
  }

  function handleAddCustom() {
    if (!canAddCustom) return;
    handleSelect(cleanCustomValue);
  }

  return (
    <div
      ref={ref}
      className={["relative w-full", open ? "z-[120]" : "z-30"].join(" ")}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className={[
          "flex h-10 w-full items-center justify-between rounded-[16px] border bg-white",
          "px-3.5 text-left text-[14px] text-zinc-900 outline-none transition",
          open
            ? "border-[#8677FF] ring-1 ring-[#8677FF]"
            : "border-zinc-200 hover:bg-zinc-50 focus:border-[#8677FF] focus:ring-1 focus:ring-[#8677FF]",
        ].join(" ")}
      >
        <OptionContent option={selectedOption} />

        <ChevronDown
          size={16}
          strokeWidth={1.8}
          className={[
            "ml-3 shrink-0 text-zinc-400 transition-transform",
            open ? "rotate-180" : "",
          ].join(" ")}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.1, ease: "linear" }}
            className="
              absolute left-0 right-0 top-[46px] z-[140]
              overflow-hidden rounded-[16px] bg-white p-1
              shadow-[0_18px_48px_rgba(0,0,0,0.16),0_0_0_1px_rgba(0,0,0,0.06)]
            "
          >
            {allowCustom ? (
              <div className="border-b border-zinc-100 p-1">
                <input
                  ref={inputRef}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleAddCustom();
                    }
                  }}
                  placeholder={customPlaceholder}
                  className="h-9 w-full rounded-[12px] bg-zinc-50 px-3 text-[14px] text-zinc-900 outline-none placeholder:text-zinc-400 focus:bg-white"
                />
              </div>
            ) : null}

            <div className="max-h-[150px] overflow-y-auto pr-1 [scrollbar-width:thin] [scrollbar-color:#d4d4d8_transparent]">
              {canAddCustom ? (
                <button
                  type="button"
                  onClick={handleAddCustom}
                  className="flex h-9 w-full items-center justify-between rounded-[12px] px-3 text-left text-[14px] font-medium text-zinc-900 transition-colors hover:bg-zinc-50"
                >
                  <span className="min-w-0 flex-1 truncate">
                    Add “{cleanCustomValue}”
                  </span>

                  <Plus
                    size={15}
                    strokeWidth={2}
                    className="ml-3 shrink-0 text-zinc-500"
                  />
                </button>
              ) : null}

              {filteredOptions.map((option) => {
                const active = option.value === value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => handleSelect(option.value)}
                    className={[
                      "flex h-9 w-full items-center justify-between rounded-[12px] px-3 text-left text-[14px] font-medium transition-colors",
                      active
                        ? "bg-zinc-100 text-zinc-950"
                        : "bg-white text-zinc-700 hover:bg-zinc-50",
                    ].join(" ")}
                  >
                    <OptionContent option={option} />

                    {active ? (
                      <Check
                        size={15}
                        strokeWidth={2}
                        className="ml-3 shrink-0 text-zinc-500"
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function AiModelLogo({ model }: { model: AiModelOption }) {
  const logoSrc = `https://cdn.brandfetch.io/domain/${model.domain}/w/64/h/64/icon?c=${BRANDFETCH_TOKEN}`;

  return (
    <span className="relative flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white">
      <span className="text-[10px] font-semibold text-zinc-400">
        {model.label.charAt(0)}
      </span>

      <img
        src={logoSrc}
        alt=""
        className="absolute inset-0 h-full w-full object-contain"
        onError={(event) => {
          event.currentTarget.remove();
        }}
      />
    </span>
  );
}

function AiModelToggle({
  model,
  checked,
  onToggle,
}: {
  model: AiModelOption;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <label
      className={[
        "flex h-8 cursor-pointer select-none items-center gap-2 rounded-full px-2.5 text-[12px] font-medium transition-all",
        checked
          ? "bg-white text-[#181924] shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]"
          : "bg-white text-zinc-400 hover:text-zinc-700",
      ].join(" ")}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="sr-only"
      />

      <AiModelLogo model={model} />

      <span>{model.label}</span>

      {checked ? (
        <Check size={13} strokeWidth={2.2} className="text-[#8677FF]" />
      ) : null}
    </label>
  );
}

function SecondaryButton({
  children,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5 disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

function PrimaryButton({
  disabled,
  submitting,
  onClick,
}: {
  disabled?: boolean;
  submitting?: boolean;
  onClick?: () => void;
}) {
  return (
    <motion.button
      layout
      type="button"
      onClick={onClick}
      disabled={disabled}
      transition={LAYOUT_TRANSITION}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full bg-[#8677FF] text-white hover:bg-[#7565FF] active:scale-99 px-5 disabled:bg-[#D8D3FF] disabled:text-white disabled:cursor-not-allowed"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={submitting ? "submitting" : disabled ? "disabled" : "active"}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? (
            <>Adding…</>
          ) : (
            <>
              <Plus size={16} strokeWidth={2.2} />
              Add prompt
            </>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

export default function AddPromptModal({
  open,
  onClose,
  onAdd,
}: AddPromptModalProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const tagInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  const [tab, setTab] = useState<"single" | "bulk">("single");
  const [promptText, setPromptText] = useState("");
  const [topic, setTopic] = useState("Product Design");
  const [locationCode, setLocationCode] = useState("us");
  const [selectedModels, setSelectedModels] = useState<string[]>(
    DEFAULT_SELECTED_MODELS
  );
  const [tags, setTags] = useState<string[]>(DEFAULT_TAGS);
  const [isAddingTag, setIsAddingTag] = useState(false);
  const [tagInput, setTagInput] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorText, setErrorText] = useState("");

  const locationFromOptions = LOCATION_OPTIONS.find(
    (item) => item.countryCode === locationCode
  );

  const selectedLocation: AddPromptLocation =
    locationFromOptions ?? {
      countryCode: "custom",
      countryName: locationCode,
      label: locationCode,
    };

  const topicSelectOptions = TOPIC_OPTIONS.map((item) => ({
    value: item,
    label: item,
  }));

  const locationSelectOptions = LOCATION_OPTIONS.map((item) => ({
    value: item.countryCode,
    label: item.label,
    countryCode: item.countryCode,
  }));

  const prompts = useMemo(() => {
    if (tab === "bulk") {
      return promptText
        .split("\n")
        .map((item) => item.trim())
        .filter(Boolean);
    }

    const trimmed = promptText.trim();
    return trimmed ? [trimmed] : [];
  }, [promptText, tab]);

  const longestPromptLength = prompts.reduce(
    (max, item) => Math.max(max, item.length),
    promptText.trim().length
  );

  const promptTooLong = prompts.some((item) => item.length > 200);

  const canAdd =
    prompts.length > 0 &&
    selectedModels.length > 0 &&
    !promptTooLong &&
    !submitting;

  useEffect(() => {
    if (!open) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    const timeout = window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 80);

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape" && !submitting) {
        handleClose();
      }
    }

    window.addEventListener("keydown", handleEscape);

    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener("keydown", handleEscape);
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, submitting]);

  useEffect(() => {
    if (!isAddingTag) return;

    const timeout = window.setTimeout(() => {
      tagInputRef.current?.focus();
    }, 40);

    return () => window.clearTimeout(timeout);
  }, [isAddingTag]);

  function resetForm() {
    setTab("single");
    setPromptText("");
    setTopic("Product Design");
    setLocationCode("us");
    setSelectedModels(DEFAULT_SELECTED_MODELS);
    setTags(DEFAULT_TAGS);
    setIsAddingTag(false);
    setTagInput("");
    setCsvFileName("");
    setSubmitting(false);
    setErrorText("");

    if (csvInputRef.current) {
      csvInputRef.current.value = "";
    }
  }

  function handleClose() {
    if (submitting) return;

    resetForm();
    onClose();
  }

  function toggleModel(modelValue: string) {
    setSelectedModels((prev) => {
      if (prev.includes(modelValue)) {
        return prev.filter((item) => item !== modelValue);
      }

      return [...prev, modelValue];
    });
  }

  function addTag() {
    const cleanTag = normalizeCustomValue(tagInput);

    if (!cleanTag) {
      setIsAddingTag(false);
      setTagInput("");
      return;
    }

    setTags((prev) => {
      const exists = prev.some(
        (tag) => tag.toLowerCase() === cleanTag.toLowerCase()
      );

      if (exists) return prev;

      return [...prev, cleanTag];
    });

    setTagInput("");
    setIsAddingTag(false);
  }

  function removeTag(tagToRemove: string) {
    setTags((prev) => prev.filter((tag) => tag !== tagToRemove));
  }

  function downloadTemplate() {
    const csv = [
      "prompt,topic,location,tags,models",
      '"What are the best AI tools for product design?","Product Design","United States","non-branded;marketing;ai","chatgpt;claude;gemini;perplexity"',
      '"Which tools help founders track AI visibility?","AI Visibility","Germany","visibility;startup","chatgpt;perplexity"',
    ].join("\n");

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = "bantico-ai-prompts-template.csv";
    link.click();

    window.URL.revokeObjectURL(url);
  }

  async function handleCsvFileChange(
    event: React.ChangeEvent<HTMLInputElement>
  ) {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".csv")) {
      setErrorText("Upload a CSV file.");
      return;
    }

    try {
      const csvText = await file.text();
      const rows = parseCsvRows(csvText);
      const nextPrompts = rows
        .map((row) => row.prompt?.trim())
        .filter(Boolean);

      if (nextPrompts.length === 0) {
        setErrorText("No prompts found. Make sure your CSV has a prompt column.");
        return;
      }

      const firstRow = rows[0];

      if (firstRow.topic) {
        setTopic(firstRow.topic);
      }

      if (firstRow.location) {
        setLocationCode(findLocationCode(firstRow.location));
      }

      if (firstRow.tags) {
        const nextTags = parseMultiValue(firstRow.tags);

        if (nextTags.length > 0) {
          setTags(nextTags);
        }
      }

      if (firstRow.models) {
        const nextModels = parseMultiValue(firstRow.models)
          .map(normalizeModelValue)
          .filter(Boolean);

        if (nextModels.length > 0) {
          setSelectedModels(Array.from(new Set(nextModels)));
        }
      }

      setPromptText(nextPrompts.join("\n"));
      setCsvFileName(file.name);
      setErrorText("");
    } catch {
      setErrorText("Could not read this CSV file.");
    }
  }

  async function handleAdd() {
    if (!canAdd) return;

    setSubmitting(true);
    setErrorText("");

    const payload: AddPromptPayload = {
      prompts,
      topic,
      location: selectedLocation,
      tags,
      models: selectedModels,
    };

    try {
      await onAdd?.(payload);

      resetForm();
      onClose();
    } catch (error) {
      setErrorText(
        error instanceof Error ? error.message : "Failed to add prompt."
      );
      setSubmitting(false);
    }
  }

  return (
    <AnimatePresence>
      {open ? (
        <motion.div
          key="add-prompt-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.12, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              handleClose();
            }
          }}
          className="fixed inset-0 z-[99999] flex items-center justify-center overflow-hidden bg-white/18 backdrop-blur-[3px]"
        >
          <motion.div
            role="dialog"
            tabIndex={-1}
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            transition={LAYOUT_TRANSITION}
            className="
              bg-white fixed top-[50%] left-[50%] z-[100000] flex
              h-[790px] w-full max-w-[580px] max-h-[calc(100vh-28px)]
              -translate-x-1/2 -translate-y-1/2 flex-col
              rounded-3xl outline-none overflow-visible
              shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]
            "
          >
            <div className="flex h-full min-h-0 flex-col overflow-visible rounded-3xl bg-white">
              <div className="min-h-0 flex-1 overflow-visible">
                <motion.div
                  variants={CONTENT_VARIANTS}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  transition={CONTENT_TRANSITION}
                  className="flex flex-col items-center gap-2.5 px-7 pt-7 pb-6 text-center"
                >
                  <div className="mx-auto flex h-10 w-12 items-center justify-center rounded-full border border-[#8677FF]/20 text-[#8677FF]">
                    <Bot size={20} strokeWidth={2} />
                  </div>

                  <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                    Add AI prompt
                  </h2>

                  <p className="max-w-sm text-center font-light text-[#666666]">
                    Enter questions your buyers ask AI. Bantico tracks where you
                    appear and who beats you.
                  </p>

                  <div className="mt-4 grid h-9 w-full grid-cols-2 rounded-full bg-zinc-100 p-1">
                    <button
                      type="button"
                      onClick={() => {
                        setTab("single");
                        setErrorText("");
                      }}
                      className={[
                        "rounded-full text-[13px] font-medium transition-all",
                        tab === "single"
                          ? "bg-white text-[#181924] shadow-[0px_1px_1px_rgba(0,0,0,0.06)]"
                          : "text-zinc-400 hover:text-zinc-700",
                      ].join(" ")}
                    >
                      Add prompt
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setTab("bulk");
                        setPromptText("");
                        setCsvFileName("");
                        setErrorText("");
                      }}
                      className={[
                        "rounded-full text-[13px] font-medium transition-all",
                        tab === "bulk"
                          ? "bg-white text-[#181924] shadow-[0px_1px_1px_rgba(0,0,0,0.06)]"
                          : "text-zinc-400 hover:text-zinc-700",
                      ].join(" ")}
                    >
                      Bulk upload
                    </button>
                  </div>

                  {tab === "single" ? (
                    <div className="mt-4 w-full text-left">
                      <div className="mb-2 flex items-start justify-between gap-3">
                        <FieldLabel>Prompt</FieldLabel>

                        <span
                          className={[
                            "pt-[1px] text-[11px] font-medium",
                            promptTooLong ? "text-red-500" : "text-zinc-400",
                          ].join(" ")}
                        >
                          {longestPromptLength}/200
                        </span>
                      </div>

                      <textarea
                        ref={textareaRef}
                        value={promptText}
                        onChange={(event) => {
                          setPromptText(event.target.value);
                          setErrorText("");
                        }}
                        placeholder="What are the best AI tools for product design?"
                        className="min-h-[78px] w-full resize-none rounded-[16px] border border-zinc-200 bg-white px-3.5 py-3 text-[14px] leading-5 text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#8677FF] focus:ring-1 focus:ring-[#8677FF]"
                      />

                      {promptTooLong ? (
                        <p className="mt-1.5 text-[12px] font-medium text-red-500">
                          Keep each prompt under 200 characters.
                        </p>
                      ) : null}
                    </div>
                  ) : (
                    <div className="mt-4 w-full text-left">
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <FieldLabel>CSV file</FieldLabel>

                        <button
                          type="button"
                          onClick={downloadTemplate}
                          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#8677FF] transition hover:text-[#7565FF]"
                        >
                          <Download size={13} strokeWidth={2} />
                          Download template
                        </button>
                      </div>

                      <input
                        ref={csvInputRef}
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleCsvFileChange}
                        className="hidden"
                      />

                      <button
                        type="button"
                        onClick={() => csvInputRef.current?.click()}
                        className="flex h-11 w-full items-center justify-between rounded-[16px] bg-zinc-50 px-3.5 text-left text-[14px] font-medium text-zinc-700 transition hover:bg-zinc-100"
                      >
                        <span className="min-w-0 truncate">
                          {csvFileName || "Choose CSV file"}
                        </span>

                        <Upload
                          size={15}
                          strokeWidth={2}
                          className="ml-3 shrink-0 text-zinc-400"
                        />
                      </button>

                      <p className="mt-2 text-[12px] leading-4 text-zinc-400">
                        Expected columns:{" "}
                        <span className="font-medium text-zinc-500">
                          prompt, topic, location, tags, models
                        </span>
                        . Use semicolons for multiple tags or models.
                      </p>

                      {prompts.length > 0 ? (
                        <p className="mt-1 text-[12px] font-medium text-zinc-500">
                          {prompts.length} prompts ready to import.
                        </p>
                      ) : null}
                    </div>
                  )}

                  <div className="w-full text-left">
                    <FieldLabel>Topic</FieldLabel>

                    <CustomSelect
                      value={topic}
                      options={topicSelectOptions}
                      onChange={setTopic}
                      allowCustom
                      customPlaceholder="Search or add topic"
                    />
                  </div>

                  <div className="w-full text-left">
                    <FieldLabel>Location</FieldLabel>

                    <CustomSelect
                      value={locationCode}
                      options={locationSelectOptions}
                      onChange={setLocationCode}
                      allowCustom
                      customPlaceholder="Search or add country"
                    />
                  </div>

                  <div className="w-full text-left">
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <FieldLabel>AI Models</FieldLabel>

                      {selectedModels.length === 0 ? (
                        <span className="text-[11px] font-medium text-red-500">
                          Select at least one
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {AI_MODEL_OPTIONS.map((model) => (
                        <AiModelToggle
                          key={model.value}
                          model={model}
                          checked={selectedModels.includes(model.value)}
                          onToggle={() => toggleModel(model.value)}
                        />
                      ))}
                    </div>
                  </div>

                  <div className="w-full text-left">
                    <FieldLabel>Tags</FieldLabel>

                    <div className="flex min-h-10 w-full flex-wrap items-center gap-1.5 rounded-[16px] border border-zinc-200 bg-white px-2 py-1.5">
                      {tags.map((tag) => (
                        <span
                          key={tag}
                          className={[
                            "inline-flex h-6 items-center gap-1 rounded-full px-2 text-[11px] font-medium",
                            getTagColorClass(tag),
                          ].join(" ")}
                        >
                          {tag}

                          <button
                            type="button"
                            onClick={() => removeTag(tag)}
                            className="flex h-3.5 w-3.5 items-center justify-center rounded-full opacity-60 transition hover:opacity-100"
                          >
                            <X size={10} strokeWidth={2.4} />
                          </button>
                        </span>
                      ))}

                      {isAddingTag ? (
                        <input
                          ref={tagInputRef}
                          value={tagInput}
                          onChange={(event) => setTagInput(event.target.value)}
                          onBlur={addTag}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              addTag();
                            }

                            if (event.key === "Escape") {
                              setTagInput("");
                              setIsAddingTag(false);
                            }
                          }}
                          placeholder="Add tag"
                          className="h-6 min-w-[82px] flex-1 rounded-full bg-zinc-50 px-2 text-[11px] font-medium text-zinc-700 outline-none placeholder:text-zinc-400"
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => setIsAddingTag(true)}
                          className="flex h-6 w-6 items-center justify-center rounded-full text-zinc-400 transition-colors hover:bg-zinc-100 hover:text-zinc-700"
                        >
                          <Plus size={14} strokeWidth={2.2} />
                        </button>
                      )}
                    </div>
                  </div>

                  {errorText ? (
                    <div className="w-full rounded-[16px] border border-red-100 bg-red-50 px-3 py-2 text-left text-[12px] font-medium text-red-600">
                      {errorText}
                    </div>
                  ) : null}
                </motion.div>
              </div>

              <div className="relative z-20 w-full shrink-0 flex flex-col gap-4 px-7 py-5 items-center border-t border-zinc-100 bg-white rounded-b-3xl">
                <div className="flex w-full items-center gap-3">
                  <div className="w-1/2">
                    <SecondaryButton
                      onClick={handleClose}
                      disabled={submitting}
                    >
                      Cancel
                    </SecondaryButton>
                  </div>

                  <div className="w-1/2">
                    <PrimaryButton
                      disabled={!canAdd}
                      submitting={submitting}
                      onClick={handleAdd}
                    />
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}