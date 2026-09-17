"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CalendarDays, Check, ChevronDown, Save, Sparkles, X } from "lucide-react";
import { getFunctions, httpsCallable } from "firebase/functions";
import { doc, onSnapshot } from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";
import CreateScheduleModal from "./CreateScheduleModal";

type CommunityRule = {
  shortName: string;
  description: string;
  kind: string;
};

export type DraftPost = {
  id: string;
  subreddit: string;
  postType: string;
  postTypeLabel: string;
  title: string;
  body: string;
  angle?: string;
  topic?: string;
  cta?: string;
  disclosure?: string;
  ruleWarnings?: string[];
  communityRules?: CommunityRule[];
  communityRulesAvailable?: boolean;
  communityRulesSource?: string;
  status: string;
  createdAtMs: number;
  updatedAtMs: number;
  scheduledForMs?: number;
  timezone?: string;
  redditUrl?: string;
  zernioPostId?: string;
};

type WorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type DraftPostPanelProps = {
  open: boolean;
  onClose: () => void;
  draft: DraftPost | null;
  workspaceContext: WorkspaceContext | null;
  createMode?: boolean;
  onCreated?: (draft: DraftPost) => void;
};

type CommunityOption = {
  name: string;
  fitScore: number;
  rules: CommunityRule[];
  rulesAvailable: boolean;
  rulesSource: string;
};

type PostType =
  | "story"
  | "guide"
  | "educational"
  | "discussion"
  | "promotional"
  | "hard_promotional"
  | "case_study"
  | "comparison";

const POST_TYPES: Array<{ value: PostType; label: string }> = [
  { value: "story", label: "Story" },
  { value: "guide", label: "Guide" },
  { value: "educational", label: "Educational" },
  { value: "discussion", label: "Discussion" },
  { value: "promotional", label: "Promotional" },
  { value: "hard_promotional", label: "Hard promotional" },
  { value: "case_study", label: "Case study" },
  { value: "comparison", label: "Comparison" },
];


type AppSelectOption = {
  value: string;
  label: string;
};

type AppSelectProps = {
  value: string;
  options: AppSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
};

function AppSelect({
  value,
  options,
  onChange,
  placeholder = "Select…",
  disabled = false,
}: AppSelectProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative w-full">
      <button
        type="button"
        onClick={() => !disabled && setOpen((current) => !current)}
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-10 w-full items-center justify-between rounded-[9px] border-0 bg-white px-3 text-left text-[13px] text-[#181925] outline-none ring-1 ring-inset ring-[#DEDEE2] transition hover:ring-[#CFCFD4] focus:ring-[#BFC0C6] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={selected ? "truncate" : "truncate text-[#A0A0A5]"}>
          {selected?.label || placeholder}
        </span>
        <ChevronDown
          className={`ml-3 h-3.5 w-3.5 shrink-0 text-[#999] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -4, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.985 }}
            transition={{ duration: 0.12, ease: "easeOut" }}
            role="listbox"
            className="absolute left-0 right-0 top-[calc(100%+6px)] z-[100] max-h-64 overflow-y-auto rounded-[10px] border border-[#E6E6E8] bg-white p-1 shadow-[0_10px_30px_rgba(24,25,37,0.10)] [scrollbar-width:thin]"
          >
            {options.map((option) => {
              const active = option.value === value;

              return (
                <button
                  key={option.value}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(option.value);
                    setOpen(false);
                  }}
                  className="flex min-h-9 w-full items-center justify-between rounded-[7px] bg-white px-2.5 py-2 text-left text-[13px] text-[#181925] transition hover:bg-[#F7F7F8]"
                >
                  <span className="truncate">{option.label}</span>
                  {active ? (
                    <Check className="ml-3 h-3.5 w-3.5 shrink-0 text-[#575757]" />
                  ) : null}
                </button>
              );
            })}
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function isPostType(value: string): value is PostType {
  return POST_TYPES.some((type) => type.value === value);
}

function cleanString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function numberValue(value: unknown) {
  const valueNumber = Number(value);
  return Number.isFinite(valueNumber) ? valueNumber : 0;
}

function timestampToMs(value: unknown) {
  if (!value) return Date.now();

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : Date.now();
  }

  if (typeof value === "object" && value !== null) {
    const timestamp = value as {
      toMillis?: () => number;
      seconds?: number;
      _seconds?: number;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }

  return Date.now();
}

function normalizeCommunityRules(value: unknown): CommunityRule[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((rule) => {
      if (!rule || typeof rule !== "object") return null;

      const data = rule as Record<string, unknown>;
      const shortName =
        cleanString(data.shortName) ||
        cleanString(data.short_name) ||
        cleanString(data.title) ||
        "Rule";
      const description =
        cleanString(data.description) ||
        cleanString(data.body);
      const kind = cleanString(data.kind);

      if (!shortName && !description) return null;

      return {
        shortName,
        description,
        kind,
      };
    })
    .filter((rule): rule is CommunityRule => Boolean(rule));
}

function mapCommunityOption(
  value: Record<string, unknown>,
): CommunityOption | null {
  /*
   * Resolve the actual Reddit subreddit from Community Discovery.
   * Do not assume `name` is the subreddit because some discovery records use
   * that field for a recommendation/category label.
   */
  const nestedCommunity =
    value.community && typeof value.community === "object"
      ? (value.community as Record<string, unknown>)
      : null;

  const nestedSubreddit =
    value.subreddit && typeof value.subreddit === "object"
      ? (value.subreddit as Record<string, unknown>)
      : null;

  const name = (
    cleanString(value.subredditName) ||
    cleanString(value.subreddit_name) ||
    cleanString(nestedSubreddit?.displayName) ||
    cleanString(nestedSubreddit?.display_name) ||
    cleanString(nestedSubreddit?.name) ||
    cleanString(nestedCommunity?.displayName) ||
    cleanString(nestedCommunity?.display_name) ||
    cleanString(nestedCommunity?.subreddit) ||
    cleanString(nestedCommunity?.name) ||
    (typeof value.subreddit === "string" ? cleanString(value.subreddit) : "") ||
    cleanString(value.displayName) ||
    cleanString(value.display_name) ||
    cleanString(value.name)
  ).replace(/^r\//i, "");

  if (!name) return null;

  const rules = normalizeCommunityRules(
    value.rules ?? value.communityRules,
  );

  const explicitRulesAvailable =
    value.rulesAvailable === true ||
    value.communityRulesAvailable === true;

  return {
    name,
    fitScore: numberValue(value.fitScore),
    rules,
    rulesAvailable:
      explicitRulesAvailable || rules.length > 0,
    rulesSource:
      cleanString(
        value.rulesSource ?? value.communityRulesSource,
      ) || (rules.length ? "reddit" : "unavailable"),
  };
}

function mapGeneratedDraft(value: unknown): DraftPost | null {
  if (!value || typeof value !== "object") return null;

  const data = value as Record<string, unknown>;
  const id = cleanString(data.id);
  const subreddit = cleanString(data.subreddit).replace(/^r\//i, "");

  if (!id || !subreddit) return null;

  return {
    id,
    subreddit,
    postType: cleanString(data.postType) || "draft",
    postTypeLabel:
      cleanString(data.postTypeLabel) ||
      cleanString(data.postType) ||
      "Draft",
    title: cleanString(data.title),
    body: cleanString(data.body),
    angle: cleanString(data.angle),
    topic: cleanString(data.topic),
    cta: cleanString(data.cta),
    disclosure: cleanString(data.disclosure),
    ruleWarnings: Array.isArray(data.ruleWarnings)
      ? data.ruleWarnings.map(cleanString).filter(Boolean)
      : [],
    communityRules: normalizeCommunityRules(data.communityRules),
    communityRulesAvailable:
      data.communityRulesAvailable === true ||
      normalizeCommunityRules(data.communityRules).length > 0,
    communityRulesSource:
      cleanString(data.communityRulesSource) || "unavailable",
    status: cleanString(data.status) || "draft",
    createdAtMs: timestampToMs(data.createdAt),
    updatedAtMs: timestampToMs(data.updatedAt ?? data.createdAt),
  };
}

export default function DraftPostPanel({
  open,
  onClose,
  draft,
  workspaceContext,
  createMode = false,
  onCreated,
}: DraftPostPanelProps) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [saving, setSaving] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState("");

  const [communities, setCommunities] = useState<CommunityOption[]>([]);
  const [selectedCommunity, setSelectedCommunity] = useState("");
  const [selectedPostType, setSelectedPostType] =
    useState<PostType>("story");
  const [topic, setTopic] = useState("");
  const [generating, setGenerating] = useState(false);
  const titleTextareaRef = useRef<HTMLTextAreaElement>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const element = titleTextareaRef.current;
    if (!element) return;

    element.style.height = "0px";
    element.style.height = `${element.scrollHeight}px`;
  }, [title]);

  useLayoutEffect(() => {
    const element = bodyTextareaRef.current;
    if (!element) return;

    element.style.height = "0px";
    element.style.height = `${Math.max(element.scrollHeight, 560)}px`;
  }, [body]);

  useEffect(() => {
    setTitle(draft?.title || "");
    setBody(draft?.body || "");
    setError("");
    setScheduleOpen(false);

    if (draft) {
      setSelectedCommunity(draft.subreddit);

      const draftPostType = cleanString(draft.postType);
      if (isPostType(draftPostType)) {
        setSelectedPostType(draftPostType);
      }

      setTopic(draft.topic || draft.angle || "");
    } else {
      setTopic("");
    }
  }, [draft?.id]);

  useEffect(() => {
    if (
      !open ||
      !workspaceContext?.organisationId ||
      !workspaceContext?.workspaceId
    ) {
      return;
    }

    const discoveryRef = doc(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
      "PostOutreach",
      "communityDiscovery",
    );

    return onSnapshot(discoveryRef, (snapshot) => {
      const raw = snapshot.exists()
        ? (snapshot.data() as Record<string, unknown>)
        : {};

      /*
       * Read the actual Community Discovery result list. Support both the
       * current subreddit-oriented fields and the older `communities` field.
       */
      const rawCommunityList =
        (Array.isArray(raw.subreddits) && raw.subreddits) ||
        (Array.isArray(raw.discoveredCommunities) && raw.discoveredCommunities) ||
        (Array.isArray(raw.results) && raw.results) ||
        (Array.isArray(raw.communities) && raw.communities) ||
        [];

      const seenSubreddits = new Set<string>();
      const nextCommunities = rawCommunityList
        .map((item) => {
          if (!item || typeof item !== "object") return null;
          return mapCommunityOption(item as Record<string, unknown>);
        })
        .filter((item): item is CommunityOption => {
          if (!item) return false;

          const key = item.name.toLowerCase();
          if (seenSubreddits.has(key)) return false;

          seenSubreddits.add(key);
          return true;
        })
        .sort((a, b) => b.fitScore - a.fitScore);

      setCommunities(nextCommunities);

      setSelectedCommunity((current) =>
        current || draft?.subreddit || nextCommunities[0]?.name || "",
      );
    });
  }, [
    open,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    draft?.subreddit,
  ]);

  const availableCommunities = useMemo(() => {
    if (
      !selectedCommunity ||
      communities.some(
        (community) => community.name === selectedCommunity,
      )
    ) {
      return communities;
    }

    const draftRules =
      draft &&
      cleanString(draft.subreddit).replace(/^r\//i, "") === selectedCommunity
        ? draft.communityRules || []
        : [];

    return [
      {
        name: selectedCommunity,
        fitScore: 0,
        rules: draftRules,
        rulesAvailable:
          draft?.communityRulesAvailable === true ||
          draftRules.length > 0,
        rulesSource:
          draft?.communityRulesSource ||
          (draftRules.length ? "reddit" : "unavailable"),
      },
      ...communities,
    ];
  }, [communities, selectedCommunity, draft]);

  const selectedCommunityData = useMemo(
    () =>
      availableCommunities.find(
        (community) => community.name === selectedCommunity,
      ) || null,
    [availableCommunities, selectedCommunity],
  );

  const selectedCommunityRules = useMemo(() => {
    if (selectedCommunityData?.rules?.length) {
      return selectedCommunityData.rules;
    }

    if (
      draft &&
      cleanString(draft.subreddit).replace(/^r\//i, "") === selectedCommunity
    ) {
      return draft.communityRules || [];
    }

    return [];
  }, [selectedCommunityData, draft, selectedCommunity]);

  const selectedCommunityRulesAvailable =
    selectedCommunityData?.rulesAvailable === true ||
    selectedCommunityRules.length > 0 ||
    (draft &&
      cleanString(draft.subreddit).replace(/^r\//i, "") === selectedCommunity &&
      draft.communityRulesAvailable === true);

  const isScheduledDraft =
    cleanString(draft?.status).toLowerCase() === "scheduled";

  const selectedPostTypeLabel = useMemo(
    () =>
      POST_TYPES.find((type) => type.value === selectedPostType)?.label ||
      selectedPostType,
    [selectedPostType],
  );


  const openScheduleModal = () => {
    setError("");
    setScheduleOpen(true);
  };

  useEffect(() => {
    if (!open) return;

    const previousOverflow =
      document.body.style.overflow;

    const handleKeyDown = (
      event: KeyboardEvent,
    ) => {
      if (event.key === "Escape" && !scheduleOpen) {
        onClose();
      }
    };

    document.body.style.overflow = "hidden";
    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      document.body.style.overflow =
        previousOverflow;

      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open, onClose, scheduleOpen]);

  if (!open || (!createMode && !draft)) {
    return null;
  }

  const generateDraft = async () => {
    if (
      !workspaceContext ||
      !selectedCommunity ||
      generating
    ) {
      return;
    }

    setGenerating(true);
    setError("");

    try {
      const functions = getFunctions(
        auth.app,
        "europe-west1",
      );

      const generate =
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            subreddit: string;
            postType: PostType;
            topic: string;
            includeProductName: boolean;
            includeLink: boolean;
          },
          {
            success?: boolean;
            draft?: Record<string, unknown>;
            community?: Record<string, unknown>;
          }
        >(
          functions,
          "generatePostOutreachDraft",
          { timeout: 240_000 },
        );

      const response = await generate({
        organisationId:
          workspaceContext.organisationId,
        workspaceId:
          workspaceContext.workspaceId,
        subreddit: selectedCommunity,
        postType: selectedPostType,
        topic: topic.trim(),
        includeProductName: true,
        includeLink: false,
      });

      const freshCommunity =
        response.data?.community &&
        typeof response.data.community === "object"
          ? mapCommunityOption(response.data.community)
          : null;

      if (freshCommunity) {
        setCommunities((current) => {
          const existing = current.find(
            (community) =>
              community.name.toLowerCase() ===
              freshCommunity.name.toLowerCase(),
          );

          const mergedCommunity: CommunityOption = {
            ...freshCommunity,
            fitScore:
              freshCommunity.fitScore ||
              existing?.fitScore ||
              0,
          };

          const withoutCurrent = current.filter(
            (community) =>
              community.name.toLowerCase() !==
              freshCommunity.name.toLowerCase(),
          );

          return [mergedCommunity, ...withoutCurrent].sort(
            (a, b) => b.fitScore - a.fitScore,
          );
        });
      }

      const createdDraft = mapGeneratedDraft(
        response.data?.draft,
      );

      if (!createdDraft) {
        throw new Error(
          "Draft was generated but no valid draft was returned.",
        );
      }

      onCreated?.(createdDraft);
    } catch (generationError) {
      console.error(
        "[Bantico Draft Panel] Generate failed:",
        generationError,
      );

      setError(
        generationError instanceof Error
          ? generationError.message
          : "Could not generate draft.",
      );
    } finally {
      setGenerating(false);
    }
  };

  const saveDraft = async () => {
    if (
      !workspaceContext ||
      !draft ||
      !title.trim() ||
      saving
    ) {
      return;
    }

    if (isScheduledDraft) {
      setError(
        "This post is already scheduled. Use Update schedule to save the changes with a new schedule.",
      );
      return;
    }

    setSaving(true);
    setError("");

    try {
      const functions = getFunctions(
        auth.app,
        "europe-west1",
      );

      const save =
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            postId: string;
            title: string;
            body: string;
          },
          {
            success?: boolean;
            postId?: string;
          }
        >(
          functions,
          "savePostOutreachDraft",
        );

      await save({
        organisationId:
          workspaceContext.organisationId,
        workspaceId:
          workspaceContext.workspaceId,
        postId: draft!.id,
        title: title.trim(),
        body,
      });
    } catch (saveError) {
      console.error(
        "[Bantico Draft Panel] Save failed:",
        saveError,
      );

      setError(
        saveError instanceof Error
          ? saveError.message
          : "Could not save draft.",
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Close post panel backdrop"
            onClick={onClose}
            className="fixed inset-0 z-[99999] bg-black/[0.04]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
          />

          <motion.aside
            className="fixed bottom-[5px] right-[8px] top-[5px] z-[999998] w-[min(1120px,calc(100vw-245px))] overflow-hidden rounded-[14px] border border-[#E8E8EA] bg-white text-[#666] shadow-[0_20px_80px_rgba(15,23,42,0.10)]"
            initial={{ x: "100%", opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0 }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 34,
              mass: 0.8,
            }}
          >
            <div className="flex h-full w-full flex-col bg-white">
              {/* Top bar — Intercom-like document header */}
              <header className="flex h-[64px] shrink-0 items-center justify-between border-b border-[#ECECEE] px-6">
                <div className="text-[15px] font-medium text-[#181925]">
                  {createMode ? "Create post" : "Edit post"}
                </div>

                <div className="flex items-center gap-2">
                  {draft ? (
                    <>
                      <button
                        type="button"
                        onClick={generateDraft}
                        disabled={generating || !selectedCommunity}
                        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F5F5F5] px-3.5 text-[13px] font-medium text-[#181925] transition hover:bg-[#ECECEE] disabled:opacity-50"
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        {generating ? "Generating…" : "Regenerate"}
                      </button>

                      {!isScheduledDraft ? (
                        <button
                          type="button"
                          onClick={saveDraft}
                          disabled={saving}
                          className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F5F5F5] px-3.5 text-[13px] font-medium text-[#575757] transition hover:bg-[#ECECEE] disabled:opacity-50"
                        >
                          <Save className="h-3.5 w-3.5" />
                          {saving ? "Saving…" : "Save draft"}
                        </button>
                      ) : null}

                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={generateDraft}
                      disabled={generating || !selectedCommunity}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F5F5F5] px-3.5 text-[13px] font-medium text-[#181925] transition hover:bg-[#ECECEE] disabled:opacity-50"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      {generating ? "Generating…" : "Generate"}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={openScheduleModal}
                    disabled={!draft}
                    className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[#F5F5F5] px-3.5 text-[13px] font-medium text-[#575757] transition hover:bg-[#ECECEE] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <CalendarDays className="h-3.5 w-3.5" />
                    {isScheduledDraft ? "Update schedule" : "Schedule"}
                  </button>

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#F5F5F5] text-[#666] transition hover:bg-[#ECECEE]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </header>

              {/* Main split layout */}
              <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_320px]">
                {/* LEFT — writing canvas */}
                <main className="min-h-0 min-w-0 overflow-y-auto overscroll-contain bg-white [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div className="mx-auto w-full max-w-[720px] px-12 pb-24 pt-14">
                    {error ? (
                      <div className="mb-6 rounded-[10px] bg-red-50 px-3.5 py-3 text-sm text-red-500">
                        {error}
                      </div>
                    ) : null}

                    {createMode ? (
                      <>
                        <textarea
                          ref={titleTextareaRef}
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          placeholder="Untitled Reddit post"
                          rows={1}
                          className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[34px] font-semibold leading-[1.16] tracking-[-0.035em] text-[#181925] outline-none placeholder:text-[#B5B5B8]"
                        />

                        <textarea
                          ref={bodyTextareaRef}
                          value={body}
                          onChange={(event) => setBody(event.target.value)}
                          placeholder="Bantico will generate the post here…"
                          className="mt-9 block min-h-[560px] w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] leading-[1.8] text-[#4F4F55] outline-none placeholder:text-[#B5B5B8]"
                        />
                      </>
                    ) : draft ? (
                      <>
                        <textarea
                          ref={titleTextareaRef}
                          value={title}
                          onChange={(event) => setTitle(event.target.value)}
                          rows={1}
                          placeholder="Untitled Reddit post"
                          className="block w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[34px] font-semibold leading-[1.16] tracking-[-0.035em] text-[#181925] outline-none placeholder:text-[#B5B5B8]"
                        />

                        <div className="mt-4 flex items-center gap-2 text-[13px] text-[#999]">
                          <span>r/{selectedCommunity || draft.subreddit}</span>
                          <span>·</span>
                          <span>{selectedPostTypeLabel}</span>
                        </div>

                        <textarea
                          ref={bodyTextareaRef}
                          value={body}
                          onChange={(event) => setBody(event.target.value)}
                          placeholder="Start writing…"
                          className="mt-9 block min-h-[560px] w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-[16px] leading-[1.8] text-[#4F4F55] outline-none placeholder:text-[#B5B5B8]"
                        />
                      </>
                    ) : null}
                  </div>
                </main>

                {/* RIGHT — settings/details sidebar */}
                <aside className="min-h-0 overflow-y-auto border-l border-[#ECECEE] bg-white [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div className="border-b border-[#ECECEE] px-5 py-5">
                    <div className="text-[14px] font-medium text-[#181925]">
                      Post settings
                    </div>
                  </div>

                  <div className="divide-y divide-[#F0F0F1] bg-white">
                    {/* Community */}
                    <details open className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-between bg-white px-5 py-4">
                        <span className="text-[13px] font-medium text-[#181925]">
                          Community
                        </span>
                        <ChevronDown className="h-4 w-4 text-[#999] transition group-open:rotate-180" />
                      </summary>

                      <div className="bg-white px-5 pb-5">
                        <AppSelect
                          value={selectedCommunity}
                          onChange={setSelectedCommunity}
                          disabled={!availableCommunities.length}
                          placeholder="No communities available"
                          options={availableCommunities.map((community) => ({
                            value: community.name,
                            label: `r/${community.name}${
                              community.fitScore
                                ? ` · ${Math.round(community.fitScore)}% fit`
                                : ""
                            }`,
                          }))}
                        />

                        {!communities.length ? (
                          <p className="mt-2 text-xs leading-5 text-[#999]">
                            No saved communities found. Run community discovery first.
                          </p>
                        ) : null}
                      </div>
                    </details>

                    {/* Community rules */}
                    <details className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-between bg-white px-5 py-4">
                        <span className="text-[13px] font-medium text-[#181925]">
                          Community rules
                        </span>

                        <div className="flex items-center gap-2">
                          {selectedCommunityRulesAvailable ? (
                            <span className="text-[11px] text-[#999]">
                              {selectedCommunityRules.length
                                ? `${selectedCommunityRules.length} ${
                                    selectedCommunityRules.length === 1
                                      ? "rule"
                                      : "rules"
                                  }`
                                : "Checked"}
                            </span>
                          ) : null}
                          <ChevronDown className="h-4 w-4 text-[#999] transition group-open:rotate-180" />
                        </div>
                      </summary>

                      <div className="bg-white px-5 pb-5">
                        {!selectedCommunity ? (
                          <p className="text-[12px] leading-5 text-[#999]">
                            Select a community to see its rules.
                          </p>
                        ) : selectedCommunityRules.length ? (
                          <div className="overflow-hidden rounded-[9px] ring-1 ring-inset ring-[#E6E6E8]">
                            {selectedCommunityRules.map((rule, index) => (
                              <div
                                key={`${rule.shortName}-${index}`}
                                className={`bg-white px-3 py-3 ${
                                  index
                                    ? "border-t border-[#F0F0F1]"
                                    : ""
                                }`}
                              >
                                <div className="text-[12px] font-medium leading-5 text-[#181925]">
                                  {rule.shortName}
                                </div>

                                {rule.description ? (
                                  <p className="mt-1 whitespace-pre-wrap text-[11.5px] leading-[1.55] text-[#777]">
                                    {rule.description}
                                  </p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : selectedCommunityRulesAvailable ? (
                          <p className="text-[12px] leading-5 text-[#777]">
                            Bantico checked r/{selectedCommunity}, but Reddit did not return any written moderator rules.
                          </p>
                        ) : (
                          <p className="text-[12px] leading-5 text-[#999]">
                            Rules have not been loaded for r/{selectedCommunity} yet. Generate a fresh draft or run community discovery again to fetch them.
                          </p>
                        )}
                      </div>
                    </details>

                    {/* Post type */}
                    <details open className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-between bg-white px-5 py-4">
                        <span className="text-[13px] font-medium text-[#181925]">
                          Post type
                        </span>
                        <ChevronDown className="h-4 w-4 text-[#999] transition group-open:rotate-180" />
                      </summary>

                      <div className="bg-white px-5 pb-5">
                        <AppSelect
                          value={selectedPostType}
                          onChange={(value) =>
                            setSelectedPostType(value as PostType)
                          }
                          options={POST_TYPES.map((type) => ({
                            value: type.value,
                            label: type.label,
                          }))}
                        />
                      </div>
                    </details>

                    {/* Topic / angle */}
                    <details open className="group">
                      <summary className="flex cursor-pointer list-none items-center justify-between bg-white px-5 py-4">
                        <span className="text-[13px] font-medium text-[#181925]">
                          Topic or angle
                        </span>
                        <ChevronDown className="h-4 w-4 text-[#999] transition group-open:rotate-180" />
                      </summary>

                      <div className="bg-white px-5 pb-5">
                        <input
                          value={topic}
                          onChange={(event) => setTopic(event.target.value)}
                          placeholder="Optional"
                          className="h-10 w-full rounded-[9px] border border-[#ECECEE] bg-white px-3 text-[13px] text-[#181925] outline-none transition focus:border-[#CFCFD4]"
                        />
                      </div>
                    </details>

                    {draft?.ruleWarnings?.length ? (
                      <details className="group">
                        <summary className="flex cursor-pointer list-none items-center justify-between bg-white px-5 py-4">
                          <span className="text-[13px] font-medium text-[#181925]">
                            Community notes
                          </span>
                          <ChevronDown className="h-4 w-4 text-[#999] transition group-open:rotate-180" />
                        </summary>
                        <p className="whitespace-pre-wrap px-5 pb-5 text-[13px] leading-5 text-[#777]">
                          {draft.ruleWarnings.join("\n")}
                        </p>
                      </details>
                    ) : null}
                  </div>
                </aside>
              </div>
            </div>
          </motion.aside>

          <CreateScheduleModal
            open={scheduleOpen}
            onClose={() => setScheduleOpen(false)}
            onScheduled={onClose}
            draft={draft}
            workspaceContext={workspaceContext}
            subreddit={selectedCommunity || draft?.subreddit || ""}
            title={title}
            body={body}
          />
        </>
      ) : null}
    </AnimatePresence>
  );
}
