"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ChevronDown, ListChecks, Plus, Search } from "lucide-react";

import HeaderLocationSelect, {
  type LocationFilterOption,
} from "../HeaderLocationSelect";
import FixListTodoSection from "./ListTodoSection";
import FixListProofDataPanel, {
  type FixListProofRow,
} from "./FixListProofDataPanel";
import FixListSourcesTable from "./ListSourcesTable";

type FixCategory =
  | "recommended"
  | "website"
  | "sources"
  | "competitors"
  | "prompts"
  | "content"
  | "done";

type Priority = "High" | "Medium" | "Low";
type Effort = "Easy" | "Medium" | "Hard";
type Status = "Todo" | "Done" | "Declined";
type SignalSource =
  | "AI Answers"
  | "Sources AI Trusts"
  | "Competitors"
  | "Customer Searches";

type FixListAiPlatform = "All" | "ChatGPT" | "Perplexity" | "Gemini" | "Claude";

type FixListLocation = string;

type HeaderFilterOption = {
  label: string;
  value: string;
  icon?: ReactNode;
  triggerIcon?: ReactNode;
};

type FixTask = {
  id: string;
  category: Exclude<FixCategory, "recommended" | "done">;
  title: string;
  broken: string;
  why: string;
  nextStep: string;
  signal: string;
  signalSource: SignalSource;
  impact: "High impact" | "Medium impact" | "Low impact";
  priority: Priority;
  effort: Effort;
  status: Status;
  tags: string[];
  related?: string;

  aiPlatform: FixListAiPlatform;
  location: FixListLocation;
};

type CategoryConfig = {
  id: FixCategory;
  label: string;
  description: string;
};

const FILTER_MENU_EASE = [0.22, 1, 0.36, 1] as const;
const BRANDFETCH_TOKEN = "1idHhyM4UatCQKFblcg";

const AI_PLATFORM_LOGOS = [
  { name: "ChatGPT", domain: "openai.com" },
  { name: "Perplexity", domain: "perplexity.ai" },
  { name: "Gemini", domain: "gemini.google.com" },
  { name: "Claude", domain: "anthropic.com" },
];

const CATEGORY_CONFIG: CategoryConfig[] = [
  {
    id: "recommended",
    label: "Recommended",
    description: "Highest impact repairs first",
  },
  {
    id: "website",
    label: "Website fixes",
    description: "Pages and copy you control",
  },
  {
    id: "sources",
    label: "Source gaps",
    description: "Trusted places AI cites",
  },
  {
    id: "competitors",
    label: "Competitor gaps",
    description: "Where others beat you",
  },
  {
    id: "prompts",
    label: "Prompt fixes",
    description: "Queries where you are absent",
  },
  {
    id: "content",
    label: "Content to create",
    description: "New pages, posts, and proof",
  },
  {
    id: "done",
    label: "Done",
    description: "Completed repairs",
  },
];

const INITIAL_TASKS: FixTask[] = [
  {
    id: "g2-profile",
    category: "sources",
    title: "Create Bantico G2 profile and collect first 5 reviews",
    broken:
      "Bantico is missing from G2, but G2 is one of the most cited sources in this category.",
    why: "Peec AI and Profound are both present there, so AI models use G2 as a trusted comparison source.",
    nextStep:
      "Create a G2 profile, complete all product fields, add screenshots, and request 5 verified reviews.",
    signal:
      "G2 has 18 AI citations, 82% market presence, Bantico presence is 0%.",
    signalSource: "Sources AI Trusts",
    impact: "High impact",
    priority: "High",
    effort: "Medium",
    status: "Todo",
    tags: ["G2", "Review site", "Source gap"],
    related: "g2.com",
    aiPlatform: "ChatGPT",
    location: "Global",
  },
  {
    id: "capterra-profile",
    category: "sources",
    title: "Add Bantico to Capterra with AI visibility positioning",
    broken:
      "Capterra is used as a comparison source, but Bantico has no strong listing there.",
    why: "AI answers often trust software directories when recommending tools for marketing teams.",
    nextStep:
      "Create a Capterra profile, add screenshots, use AI search analytics wording, and add first customer proof.",
    signal:
      "Capterra has 14 AI citations, 71% market presence, Bantico presence is 0%.",
    signalSource: "Sources AI Trusts",
    impact: "High impact",
    priority: "High",
    effort: "Medium",
    status: "Todo",
    tags: ["Capterra", "Directory", "Source gap"],
    related: "capterra.com",
    aiPlatform: "Perplexity",
    location: "United States",
  },
  {
    id: "reddit-threads",
    category: "sources",
    title: "Reply to active Reddit AI search threads with useful examples",
    broken:
      "Reddit is cited by AI models, but Bantico has weak presence there.",
    why: "Community threads can become grounding sources for AI answers, especially for founder and marketer questions.",
    nextStep:
      "Find 5 active threads about AI visibility, answer with useful examples first, and mention Bantico only when relevant.",
    signal:
      "Reddit has 7 AI citations, 38% market presence, Bantico presence is 12%.",
    signalSource: "Sources AI Trusts",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["Reddit", "UGC", "Source gap"],
    related: "reddit.com",
    aiPlatform: "Gemini",
    location: "Global",
  },
  {
    id: "linkedin-source-posts",
    category: "sources",
    title: "Publish LinkedIn proof posts that explain the category clearly",
    broken:
      "LinkedIn appears as a source pattern, but Bantico does not have enough repeated public category language.",
    why: "AI models need consistent external wording to understand Bantico as an AI search analytics platform.",
    nextStep:
      "Publish 3 LinkedIn posts explaining AI visibility analytics, prompt tracking, competitor mentions, and source gaps.",
    signal:
      "LinkedIn appears in source patterns but Bantico has low category repetition.",
    signalSource: "Sources AI Trusts",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Easy",
    status: "Todo",
    tags: ["LinkedIn", "Source gap", "Category proof"],
    related: "linkedin.com",
    aiPlatform: "Claude",
    location: "Germany",
  },

  {
    id: "homepage-language",
    category: "website",
    title: "Update homepage with phrases AI already uses for competitors",
    broken:
      "AI describes competitors with clearer category language than Bantico.",
    why: "Models need repeated, explicit wording to understand where Bantico belongs and when to recommend it.",
    nextStep:
      "Add phrases like “AI visibility analytics”, “AI search analytics”, and “track ChatGPT recommendations” to hero, product sections, and FAQ.",
    signal:
      "AI Answers showed competitor mentions on prompts where Bantico was absent or weakly described.",
    signalSource: "AI Answers",
    impact: "High impact",
    priority: "High",
    effort: "Easy",
    status: "Todo",
    tags: ["Homepage", "Website fix"],
    related: "bantico.com",
    aiPlatform: "Claude",
    location: "United States",
  },
  {
    id: "homepage-faq",
    category: "website",
    title: "Add FAQ answers for AI search analytics buying questions",
    broken:
      "The website does not answer enough buyer-style questions that AI models can reuse.",
    why: "Models often pull direct FAQ-style language when answering what a tool does, who it is for, and when to use it.",
    nextStep:
      "Add FAQ entries for AI visibility tracking, competitor mentions, source analysis, prompt monitoring, and marketing team use cases.",
    signal:
      "Customer Searches show missing answers for practical buying prompts.",
    signalSource: "Customer Searches",
    impact: "High impact",
    priority: "High",
    effort: "Easy",
    status: "Todo",
    tags: ["FAQ", "Website fix", "Buyer intent"],
    related: "bantico.com",
    aiPlatform: "ChatGPT",
    location: "Global",
  },
  {
    id: "product-page-source-gaps",
    category: "website",
    title: "Create a product section for Source Gaps",
    broken:
      "The website does not clearly explain how Bantico finds the sources AI trusts.",
    why: "Source analysis is one of the clearest ways Bantico can feel different from generic analytics tools.",
    nextStep:
      "Add a section showing source usage, source mentions, competitor source presence, and suggested next actions.",
    signal:
      "Sources AI Trusts is a strong workflow but is not explained enough on the public site.",
    signalSource: "Sources AI Trusts",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Easy",
    status: "Todo",
    tags: ["Product page", "Source gaps"],
    related: "bantico.com",
    aiPlatform: "Perplexity",
    location: "Germany",
  },
  {
    id: "website-schema",
    category: "website",
    title: "Add software schema markup to Bantico product pages",
    broken:
      "AI models and search engines may not have enough structured context about Bantico.",
    why: "Structured software metadata helps reinforce category, pricing, product type, and use cases.",
    nextStep:
      "Add SoftwareApplication schema with product category, description, feature list, pricing, and organization data.",
    signal:
      "Competitors have clearer software-category signals across public pages.",
    signalSource: "Competitors",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["Schema", "Website fix", "Technical SEO"],
    related: "bantico.com",
    aiPlatform: "Gemini",
    location: "Global",
  },

  {
    id: "peec-comparison",
    category: "competitors",
    title: "Create a Peec AI comparison page",
    broken:
      "Peec AI wins multiple high-intent comparison prompts where Bantico should appear.",
    why: "AI models need a clear comparison page before they can confidently include Bantico in alternative and competitor answers.",
    nextStep:
      "Publish a page comparing Bantico vs Peec AI around AI Answers, Sources AI Trusts, and Fix List workflows.",
    signal: "Peec AI beats Bantico on 8 tracked prompts.",
    signalSource: "Competitors",
    impact: "High impact",
    priority: "High",
    effort: "Medium",
    status: "Todo",
    tags: ["Peec AI", "Comparison", "Competitor gap"],
    related: "peec.ai",
    aiPlatform: "Perplexity",
    location: "Germany",
  },
  {
    id: "profound-comparison",
    category: "competitors",
    title: "Create a Profound comparison page",
    broken:
      "Profound appears in AI answers for enterprise AI visibility prompts before Bantico.",
    why: "Bantico needs a direct comparison page that explains where it fits for marketing teams.",
    nextStep:
      "Publish a Bantico vs Profound page focused on visibility analytics, source gaps, prompt checks, and team reporting.",
    signal: "Profound appears on 6 tracked competitor prompts.",
    signalSource: "Competitors",
    impact: "High impact",
    priority: "High",
    effort: "Medium",
    status: "Todo",
    tags: ["Profound", "Comparison", "Competitor gap"],
    related: "tryprofound.com",
    aiPlatform: "ChatGPT",
    location: "United States",
  },
  {
    id: "athenahq-comparison",
    category: "competitors",
    title: "Add AthenaHQ alternative positioning",
    broken:
      "AthenaHQ appears in AI visibility tool lists, but Bantico does not have a clear alternative page.",
    why: "Alternative pages help AI models understand when Bantico should be recommended instead.",
    nextStep:
      "Create an AthenaHQ alternative section or page with clear differences around workflows and recommended fixes.",
    signal: "AthenaHQ appears in 3 monitored prompts.",
    signalSource: "Competitors",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["AthenaHQ", "Alternative", "Competitor gap"],
    related: "athenahq.ai",
    aiPlatform: "Claude",
    location: "Global",
  },
  {
    id: "otterly-gap",
    category: "competitors",
    title: "Explain why Bantico is different from Otterly",
    broken:
      "Otterly is grouped with AI monitoring tools, but Bantico has no clear differentiation page.",
    why: "AI models need explicit difference language to recommend Bantico for fix workflows, not just monitoring.",
    nextStep:
      "Add a short comparison page focused on monitoring vs fixing AI visibility gaps.",
    signal: "Otterly appears in 2 alternative prompts.",
    signalSource: "Competitors",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Easy",
    status: "Todo",
    tags: ["Otterly", "Comparison", "Differentiation"],
    related: "otterly.ai",
    aiPlatform: "Gemini",
    location: "Germany",
  },

  {
    id: "agency-prompts",
    category: "prompts",
    title: "Add agency-specific proof to prompts where Bantico is missing",
    broken:
      "Bantico is not appearing enough in agency-focused AI search prompts.",
    why: "Agencies are a high-intent buyer group and AI needs clearer proof that Bantico supports agency reporting workflows.",
    nextStep:
      "Create examples for client AI visibility reports, competitor tracking, and source-gap fixes for agencies.",
    signal:
      "Prompt: “AI mention tracking tools for agencies” shows competitors before Bantico.",
    signalSource: "Customer Searches",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Easy",
    status: "Todo",
    tags: ["Prompt fix", "Agency"],
    aiPlatform: "ChatGPT",
    location: "Germany",
  },
  {
    id: "best-geo-tools",
    category: "prompts",
    title: "Improve visibility for “best GEO tools for startups”",
    broken: "Bantico is weak or missing in startup-focused GEO tool prompts.",
    why: "This is a strong discovery prompt for teams looking for AI search visibility software.",
    nextStep:
      "Add startup-focused copy and examples to the website and comparison content.",
    signal: "Prompt: “best GEO tools for startups” returns competitors first.",
    signalSource: "Customer Searches",
    impact: "High impact",
    priority: "High",
    effort: "Easy",
    status: "Todo",
    tags: ["Prompt fix", "GEO", "Startups"],
    aiPlatform: "Perplexity",
    location: "Global",
  },
  {
    id: "chatgpt-recommendation-prompt",
    category: "prompts",
    title: "Fix prompt: “tools to track ChatGPT recommendations”",
    broken:
      "Bantico does not rank high enough when users ask for tools that track ChatGPT recommendations.",
    why: "This prompt maps directly to the product category and should be a core visibility target.",
    nextStep: "Add exact wording to homepage, FAQ, docs, and comparison pages.",
    signal: "Bantico appears below competitors for this monitored prompt.",
    signalSource: "AI Answers",
    impact: "High impact",
    priority: "High",
    effort: "Easy",
    status: "Todo",
    tags: ["Prompt fix", "ChatGPT", "Recommendation tracking"],
    aiPlatform: "ChatGPT",
    location: "United States",
  },
  {
    id: "regional-marketing-agency-prompt",
    category: "prompts",
    title: "Add regional examples for agency discovery prompts",
    broken: "Bantico has weak visibility in local/regional AI search prompts.",
    why: "Regional prompts are useful for selling to agencies and service companies in cities like Frankfurt.",
    nextStep:
      "Create examples showing how Bantico tracks prompts like “best marketing agencies in Frankfurt”.",
    signal:
      "Regional customer-search prompts show competitors or directories instead of the target brand.",
    signalSource: "Customer Searches",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Easy",
    status: "Todo",
    tags: ["Prompt fix", "Local search", "Germany"],
    aiPlatform: "Claude",
    location: "Germany",
  },

  {
    id: "semrush-alternative",
    category: "content",
    title: "Create an alternative-to-Semrush page for AI search visibility",
    broken:
      "Semrush appears as a trusted market reference, but Bantico has no page targeting that comparison angle.",
    why: "Alternative pages help AI understand when Bantico is a better fit for AI visibility instead of traditional SEO.",
    nextStep:
      "Create a page targeting “Semrush alternative for AI search tracking” and explain the difference between SEO monitoring and AI answer visibility.",
    signal:
      "Semrush has 5 citations and appears with Peec AI, Profound, and AthenaHQ.",
    signalSource: "Sources AI Trusts",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["Content", "Alternative page"],
    related: "semrush.com",
    aiPlatform: "Perplexity",
    location: "United States",
  },
  {
    id: "ai-visibility-guide",
    category: "content",
    title: "Create a beginner guide to AI visibility analytics",
    broken:
      "Bantico does not have a strong educational page that explains the category in plain language.",
    why: "AI models cite clear educational pages when explaining new categories and tools.",
    nextStep:
      "Publish a guide explaining AI visibility, prompts, competitors mentioned, source patterns, and recommended fixes.",
    signal:
      "AI answers explain the category using competitor and third-party wording instead of Bantico wording.",
    signalSource: "AI Answers",
    impact: "High impact",
    priority: "High",
    effort: "Medium",
    status: "Todo",
    tags: ["Guide", "Content", "Category page"],
    aiPlatform: "ChatGPT",
    location: "Global",
  },
  {
    id: "agency-report-template",
    category: "content",
    title: "Publish an AI visibility report template for agencies",
    broken:
      "Agency buyers need a concrete example of what they can show clients.",
    why: "Templates make the use case easier to understand and easier for AI models to describe.",
    nextStep:
      "Create a report template showing prompts checked, models, competitors mentioned, source gaps, and fix recommendations.",
    signal:
      "Agency prompts have buying intent but Bantico lacks a concrete public asset for that workflow.",
    signalSource: "Customer Searches",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["Template", "Agency", "Content"],
    aiPlatform: "Claude",
    location: "Germany",
  },
  {
    id: "source-gap-case-study",
    category: "content",
    title: "Write a source-gap case study using one real example",
    broken:
      "The website explains the product, but lacks a simple before/after proof story.",
    why: "Case studies help AI models and buyers understand what changed and why it matters.",
    nextStep:
      "Create a short case study showing a brand missing from sources, the fixes made, and the visibility change.",
    signal:
      "Sources AI Trusts shows clear gaps, but there is no public proof story yet.",
    signalSource: "Sources AI Trusts",
    impact: "Medium impact",
    priority: "Medium",
    effort: "Medium",
    status: "Todo",
    tags: ["Case study", "Source gaps", "Proof"],
    aiPlatform: "Gemini",
    location: "Global",
  },

  {
    id: "product-pages-proof",
    category: "website",
    title: "Keep product pages updated with prompt examples and proof",
    broken:
      "Bantico product pages are cited, but the examples are not strong enough across models.",
    why: "Models trust pages that explain the workflow clearly and repeat concrete prompt examples.",
    nextStep:
      "Add 6 real prompt examples, one source gap example, and one competitor gap example to product pages.",
    signal:
      "Bantico has 4 citations and 22% presence on its own product pages.",
    signalSource: "Sources AI Trusts",
    impact: "Low impact",
    priority: "Low",
    effort: "Easy",
    status: "Done",
    tags: ["Product page", "Website fix"],
    related: "bantico.com",
    aiPlatform: "Claude",
    location: "Global",
  },
];

const PROOF_BY_CATEGORY: Record<FixCategory, FixListProofRow[]> = {
  recommended: [
    { label: "G2 source gap", value: "18 citations", width: 92 },
    { label: "Homepage wording", value: "High", width: 74 },
    { label: "Peec prompts won", value: "8", width: 68 },
    { label: "Reddit weak presence", value: "12%", width: 58 },
  ],
  website: [
    { label: "AI visibility analytics", value: "3", width: 88 },
    { label: "AI search analytics", value: "2", width: 64 },
    { label: "Track ChatGPT recommendations", value: "2", width: 62 },
    { label: "AI answer monitoring", value: "1", width: 42 },
    { label: "Source gap repair", value: "1", width: 38 },
  ],
  sources: [
    { label: "g2.com", value: "18", width: 96 },
    { label: "capterra.com", value: "14", width: 78 },
    { label: "growthmemo.com", value: "9", width: 58 },
    { label: "reddit.com", value: "7", width: 48 },
    { label: "linkedin.com", value: "6", width: 42 },
  ],
  competitors: [
    { label: "Peec AI", value: "8 prompts", width: 92 },
    { label: "Profound", value: "6 prompts", width: 74 },
    { label: "AthenaHQ", value: "3 prompts", width: 46 },
    { label: "Otterly", value: "2 prompts", width: 38 },
  ],
  prompts: [
    {
      label: "AI mention tracking tools for agencies",
      value: "Missing",
      width: 88,
    },
    { label: "Best GEO tools for startups", value: "Weak", width: 68 },
    { label: "Track ChatGPT recommendations", value: "#7", width: 52 },
  ],
  content: [
    { label: "Comparison page", value: "High", width: 84 },
    { label: "Alternative page", value: "Medium", width: 66 },
    { label: "Agency case study", value: "Medium", width: 58 },
    { label: "Reddit answer", value: "Low", width: 42 },
  ],
  done: [
    { label: "Product page proof", value: "Done", width: 72 },
    { label: "Prompt examples", value: "Done", width: 54 },
  ],
};

function BrandfetchLogo({
  name,
  domain,
  size = 18,
}: {
  name: string;
  domain: string;
  size?: number;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full border border-white bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.08)]"
      style={{ width: size, height: size }}
    >
      <img
        src={`https://cdn.brandfetch.io/domain/${domain}/w/80/h/80/icon?c=${BRANDFETCH_TOKEN}`}
        alt={name}
        className="h-full w-full rounded-full object-contain"
        draggable={false}
        onError={(event) => {
          event.currentTarget.style.display = "none";
        }}
      />
    </span>
  );
}

function AiPlatformLogoStack() {
  return (
    <span className="flex shrink-0 items-center -space-x-1">
      {AI_PLATFORM_LOGOS.map((platform) => (
        <BrandfetchLogo
          key={platform.name}
          name={platform.name}
          domain={platform.domain}
          size={18}
        />
      ))}
    </span>
  );
}

function HeaderFilterSelect({
  label,
  value,
  icon,
  options,
  onChange,
}: {
  label: string;
  value: string;
  icon?: ReactNode;
  options: HeaderFilterOption[];
  onChange: (option: HeaderFilterOption) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  return (
    <div ref={wrapperRef} className="relative inline-block">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-8 items-center gap-2 rounded-[8px] border border-black/[0.07] bg-white px-3 text-[13px] font-medium tracking-[-0.01em] text-[#2B2B2B] shadow-[0_1px_1px_rgba(0,0,0,0.02)] transition hover:bg-[#FAFAFA]"
      >
        {icon ? <span className="shrink-0 text-black/35">{icon}</span> : null}

        <span className="text-black/36">{label}</span>
        <span>{value}</span>

        <ChevronDown className="h-3.5 w-3.5 text-black/35" strokeWidth={2} />
      </button>

      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            key={`${label}-menu`}
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50 w-[220px] overflow-hidden rounded-[14px] border border-black/[0.07] bg-white p-1 shadow-[0_18px_55px_rgba(0,0,0,0.13)]"
            initial={{
              opacity: 0,
              y: -6,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
            }}
            exit={{
              opacity: 0,
              y: -5,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={{
              duration: 0.24,
              ease: FILTER_MENU_EASE,
            }}
          >
            <div className="px-3 pb-1 pt-2 text-[12px] font-semibold tracking-[-0.01em] text-[#181925]">
              {label}
            </div>

            <div className="py-1">
              {options.map((option) => {
                const active = option.value === value;

                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => {
                      onChange(option);
                      setOpen(false);
                    }}
                    className="flex h-9 w-full items-center justify-between gap-3 rounded-[10px] px-3 text-left text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition hover:bg-[#F6F6F6]"
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {option.icon ? (
                        <span className="shrink-0">{option.icon}</span>
                      ) : null}

                      <span className="truncate">{option.label}</span>
                    </span>

                    {active ? (
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#181925]" />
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

function FixListHeaderFilters({
  aiPlatform,
  location,
  onAiPlatformChange,
  onLocationChange,
}: {
  aiPlatform: FixListAiPlatform;
  location: FixListLocation;
  onAiPlatformChange: (value: FixListAiPlatform) => void;
  onLocationChange: (option: LocationFilterOption) => void;
}) {
  const aiPlatformOptions = useMemo<HeaderFilterOption[]>(
    () => [
      {
        label: "All platforms",
        value: "All",
        icon: <AiPlatformLogoStack />,
        triggerIcon: <AiPlatformLogoStack />,
      },
      {
        label: "ChatGPT",
        value: "ChatGPT",
        icon: <BrandfetchLogo name="ChatGPT" domain="openai.com" />,
        triggerIcon: <BrandfetchLogo name="ChatGPT" domain="openai.com" />,
      },
      {
        label: "Perplexity",
        value: "Perplexity",
        icon: <BrandfetchLogo name="Perplexity" domain="perplexity.ai" />,
        triggerIcon: (
          <BrandfetchLogo name="Perplexity" domain="perplexity.ai" />
        ),
      },
      {
        label: "Gemini",
        value: "Gemini",
        icon: <BrandfetchLogo name="Gemini" domain="gemini.google.com" />,
        triggerIcon: (
          <BrandfetchLogo name="Gemini" domain="gemini.google.com" />
        ),
      },
      {
        label: "Claude",
        value: "Claude",
        icon: <BrandfetchLogo name="Claude" domain="anthropic.com" />,
        triggerIcon: <BrandfetchLogo name="Claude" domain="anthropic.com" />,
      },
    ],
    [],
  );

  const selectedAiPlatform =
    aiPlatformOptions.find((option) => option.value === aiPlatform) ??
    aiPlatformOptions[0];

  return (
    <div className="hidden items-center gap-2 xl:flex">
      <HeaderFilterSelect
        label="AI platform"
        value={aiPlatform}
        icon={selectedAiPlatform.triggerIcon}
        options={aiPlatformOptions}
        onChange={(option) =>
          onAiPlatformChange(option.value as FixListAiPlatform)
        }
      />

      <HeaderLocationSelect
        label="Location"
        value={location}
        onChange={onLocationChange}
      />
    </div>
  );
}

function getCategoryLabel(category: FixCategory) {
  return (
    CATEGORY_CONFIG.find((item) => item.id === category)?.label ?? category
  );
}

function getVisibleTasks(tasks: FixTask[], category: FixCategory) {
  if (category === "recommended") {
    return tasks.filter((task) => task.status === "Todo").slice(0, 6);
  }

  if (category === "done") {
    return tasks.filter((task) => task.status === "Done");
  }

  return tasks.filter(
    (task) => task.category === category && task.status === "Todo",
  );
}

function CategoryButton({
  config,
  active,
  count,
  onClick,
}: {
  config: CategoryConfig;
  active: boolean;
  count: number;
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
      <span className="min-w-0 truncate">{config.label}</span>

      <span className="ml-3 shrink-0 text-[12px] font-medium text-[#8f8f8f]">
        {count}
      </span>
    </button>
  );
}

export default function FixListPage() {
  const [activeCategory, setActiveCategory] =
    useState<FixCategory>("recommended");
  const [query, setQuery] = useState("");
  const [tasks, setTasks] = useState<FixTask[]>(INITIAL_TASKS);
  const [selectedTaskId, setSelectedTaskId] = useState<string>("g2-profile");

  const [aiPlatform, setAiPlatform] = useState<FixListAiPlatform>("All");
  const [location, setLocation] = useState<FixListLocation>("Global");
  const [locationScope, setLocationScope] =
    useState<LocationFilterOption | null>(null);

  const categoryCounts = useMemo(() => {
    const counts = CATEGORY_CONFIG.reduce<Record<FixCategory, number>>(
      (acc, item) => {
        acc[item.id] = 0;
        return acc;
      },
      {} as Record<FixCategory, number>,
    );

    counts.recommended = tasks.filter((task) => task.status === "Todo").length;
    counts.done = tasks.filter((task) => task.status === "Done").length;

    tasks.forEach((task) => {
      if (task.status === "Todo") counts[task.category] += 1;
    });

    return counts;
  }, [tasks]);

  const visibleTasks = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = getVisibleTasks(tasks, activeCategory);

    return base.filter((task) => {
      const matchesQuery =
        !q ||
        task.title.toLowerCase().includes(q) ||
        task.broken.toLowerCase().includes(q) ||
        task.why.toLowerCase().includes(q) ||
        tapk.REPLACE_WITH_PUBLIC_MAPBOX_TOKEN().includes(q) ||
        task.signal.toLowerCase().includes(q) ||
        task.tags.some((tag) => tag.toLowerCase().includes(q));

      const matchesAiPlatform =
        aiPlatform === "All" ||
        task.aiPlatform === "All" ||
        task.aiPlatform === aiPlatform;

      const selectedCountry = locationScope?.country;
      const selectedCountryCode = locationScope?.countryCode;
      const selectedState = locationScope?.state;
      const selectedCity = locationScope?.city;

      const matchesLocation =
        location === "Global" ||
        task.location === "Global" ||
        task.location === location ||
        task.location === selectedCountry ||
        task.location === selectedCountryCode ||
        task.location === selectedState ||
        task.location === selectedCity;

      return matchesQuery && matchesAiPlatform && matchesLocation;
    });
  }, [activeCategory, aiPlatform, location, locationScope, query, tasks]);

  const selectedTask =
    visibleTasks.find((task) => task.id === selectedTaskId) ??
    visibleTasks[0] ??
    null;

  const cardTasks = visibleTasks.slice(0, 3);

  function updateTaskStatus(taskId: string, status: Status) {
    setTasks((current) =>
      current.map((task) => (task.id === taskId ? { ...task, status } : task)),
    );
  }

  function handleLocationChange(option: LocationFilterOption) {
    setLocation(option.value);
    setLocationScope(option);
  }

  return (
    <div className="h-full min-h-0 w-full overflow-hidden bg-[#F7F7F7] text-[#181925]">
      <div className="flex h-full min-h-0 w-full flex-col gap-2 md:flex-row">
        <section className="flex h-[320px] min-h-0 shrink-0 flex-col overflow-hidden rounded-[18px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.035)] md:h-full md:w-[300px]">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-black/[0.06] px-4">
            <button
              type="button"
              className="flex min-w-0 items-center gap-2 text-left"
            >
              <ListChecks
                size={16}
                strokeWidth={1.8}
                className="shrink-0 text-[#8f8f8f]"
              />

              <span className="truncate text-[14px] font-semibold tracking-[-0.02em] text-[#191919]">
                Fix List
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
                <span>Add fix</span>
                <Plus size={15} strokeWidth={2} className="text-[#181925]" />
              </button>
            </div>

            <div className="px-3 py-3">
              <div className="mb-2 px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#9b9b9b]">
                Fix List
              </div>

              <div className="space-y-0.5">
                {CATEGORY_CONFIG.map((config) => (
                  <CategoryButton
                    key={config.id}
                    config={config}
                    active={activeCategory === config.id}
                    count={categoryCounts[config.id]}
                    onClick={() => {
                      setActiveCategory(config.id);

                      const nextTask = getVisibleTasks(tasks, config.id)[0];

                      if (nextTask) setSelectedTaskId(nextTask.id);
                    }}
                  />
                ))}
              </div>

              <div className="mb-2 mt-6 px-2.5 text-[12px] font-medium tracking-[-0.01em] text-[#9b9b9b]">
                System
              </div>

              <button
                type="button"
                className="flex h-8 w-full items-center justify-between rounded-[8px] px-2.5 text-left text-[13px] font-medium tracking-[-0.01em] text-[#181925] transition-colors hover:bg-[#F7F7F7]"
              >
                <span className="min-w-0 truncate">Add from any page</span>

                <span className="ml-3 shrink-0 text-[12px] font-medium text-[#8f8f8f]">
                  4
                </span>
              </button>
            </div>
          </div>
        </section>

        <section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[18px] border border-black/[0.06] bg-white shadow-[0_1px_2px_rgba(0,0,0,0.035)]">
          <div className="flex h-12 shrink-0 items-center justify-between gap-3 overflow-visible border-b border-black/[0.06] px-5">
            <div className="min-w-0">
              <div className="flex min-w-0 items-center gap-2 text-[14px] font-semibold tracking-[-0.02em] text-[#191919]">
                <span>Fix List</span>

                <span className="text-black/24">›</span>

                <span className="truncate text-black/48">
                  {getCategoryLabel(activeCategory)}
                </span>
              </div>
            </div>

            <FixListHeaderFilters
              aiPlatform={aiPlatform}
              location={location}
              onAiPlatformChange={setAiPlatform}
              onLocationChange={handleLocationChange}
            />
          </div>

          <div className="flex min-h-0 flex-1 flex-col bg-white">
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-black/[0.045] px-5 py-3">
              <div className="min-w-0">
                <h1 className="truncate text-[18px] font-semibold tracking-[-0.03em] text-[#181925]">
                  {getCategoryLabel(activeCategory)}
                </h1>

                <p className="mt-0.5 truncate text-[12px] font-medium tracking-[-0.01em] text-black/38">
                  AI visibility repairs ranked by impact.
                </p>
              </div>

              <div className="relative w-[320px] max-w-[42vw] shrink-0">
                <Search
                  size={14}
                  className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[#999999]"
                />

                <input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search fixes"
                  className="h-8 w-full rounded-[8px] bg-[#f5f5f5] pl-8 pr-3 text-sm font-medium text-[#181925] outline-none ring-0 transition-all placeholder:text-[#b3b3b3] focus:outline-2 focus:outline-[#8677FF] focus:ring-2 focus:ring-[#D8D3FF]"
                />
              </div>
            </div>

            <main className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
              <FixListTodoSection
                tasks={cardTasks}
                selectedTaskId={selectedTask?.id ?? null}
                onSelectTask={setSelectedTaskId}
                onStatusChange={updateTaskStatus}
              />

              <div className="mt-4">
                <FixListProofDataPanel
                  rows={PROOF_BY_CATEGORY[activeCategory]}
                />
              </div>

              <div className="mt-4">
                <FixListSourcesTable />
              </div>
            </main>
          </div>
        </section>
      </div>
    </div>
  );
}
