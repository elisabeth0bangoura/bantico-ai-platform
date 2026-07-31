"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, Send, X } from "lucide-react";
import type { User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type WizardStep = "intro" | "setup";
type PickerView = "automation" | "timing" | "tone" | "clients" | null;

type AutomationType =
  | "payment_reminder"
  | "payment_received"
  | "work_ending_soon";

type ClientOption = {
  id: string;
  name: string;
  email: string;
  company: string;
  service: string;
};

type ToneOption = {
  label: string;
  subject: string;
  body: string;
};

type CreateEmailSequenseModalProps = {
  open: boolean;
  hasCampaigns: boolean;
  canEdit: boolean;
  user: User | null;
  ownerUidForReads: string;
  workspaceIdForReads: string;
  currentProjectId: string;
  role: string;
  accessScope: string;
  projectReady: boolean;
  campaignWebsiteBase: string;
  appDomain: string;
  resetKey: number;
  onClose: () => void;
  onCreated: (sequenceId: string) => void;
};

const BRANDFETCH_KEY =
  process.env.NEXT_PUBLIC_BRANDFETCH_KEY || "1idHhyM4UatCQKFblcg";

const BANTICO_BRAND = "#4F3BF4";
const BANTICO_BRAND_HOVER = "#4331D6";
const BANTICO_BRAND_DISABLED = "#D8D3FF";
const BANTICO_BRAND_SOFT = "#E7E4FF";

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const CONTENT_VARIANTS = {
  enter: (direction: number) => ({ opacity: 0, x: direction > 0 ? 8 : -8 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction > 0 ? -8 : 8 }),
};

const CONTENT_TRANSITION = { duration: 0.2, ease: MENU_EASE } as const;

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

const AUTOMATION_OPTIONS: Array<{
  label: string;
  type: AutomationType;
  description: string;
}> = [
  {
    label: "Payment reminder",
    type: "payment_reminder",
    description: "X days before payment is due",
  },
  {
    label: "Payment received",
    type: "payment_received",
    description: "Fires when payment is received",
  },
  {
    label: "Work ending soon",
    type: "work_ending_soon",
    description: "X days before work or renewal ends",
  },
];

const PAYMENT_REMINDER_TIMING_OPTIONS = [
  "14 days before",
  "7 days before",
  "3 days before",
  "1 day before",
  "On due date",
];

const WORK_ENDING_TIMING_OPTIONS = [
  "14 days before",
  "7 days before",
  "3 days before",
  "1 day before",
  "On end date",
];

const TONE_OPTIONS: ToneOption[] = [
  {
    label: "Friendly",
    subject: "Quick payment reminder",
    body: "Hi Sarah, I hope you’re well! Just a quick reminder that your payment is coming up soon.",
  },
  {
    label: "Professional",
    subject: "Payment reminder",
    body: "Hello Sarah, this is a reminder that the payment for the current work is due soon.",
  },
  {
    label: "Short",
    subject: "Payment due soon",
    body: "Quick reminder: your payment is due soon. You can use the payment link when ready.",
  },
  {
    label: "Warm",
    subject: "Small reminder",
    body: "Hope you’re doing well, Sarah just sending a small reminder about the upcoming payment.",
  },
  {
    label: "Direct",
    subject: "Payment due soon",
    body: "Your payment is due soon. Please use the payment link when you’re ready.",
  },
];

function normalizeProjectId(value: unknown): string {
  if (Array.isArray(value)) return normalizeProjectId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeProjectId(record.projectIdForReads) ||
      normalizeProjectId(record.projectId) ||
      normalizeProjectId(record.id) ||
      normalizeProjectId(record.slug) ||
      normalizeProjectId(record.projectSlug)
    );
  }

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

function normalizeWorkspaceId(value: unknown): string {
  if (Array.isArray(value)) return normalizeWorkspaceId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeWorkspaceId(record.ownerUidForReads) ||
      normalizeWorkspaceId(record.businessId) ||
      normalizeWorkspaceId(record.workspaceId) ||
      normalizeWorkspaceId(record.ownerUid) ||
      normalizeWorkspaceId(record.id)
    );
  }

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

function cleanDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function cleanCompanyNameForDomain(companyName = ""): string {
  return companyName
    .toLowerCase()
    .replace(/\s+(inc|llc|ltd|gmbh|co|corp|group|agency|ug)\.?\s*$/i, "")
    .trim();
}

function guessCompanyDomains(companyName = ""): string[] {
  const cleanName = cleanCompanyNameForDomain(companyName);
  const compactName = cleanName.replace(/[^a-z0-9]/g, "");

  if (!compactName) return [];

  const domains: string[] = [];

  const addDomain = (domain: string) => {
    const cleanDomainValue = cleanDomain(domain);

    if (cleanDomainValue && !domains.includes(cleanDomainValue)) {
      domains.push(cleanDomainValue);
    }
  };

  if (/\bai\b/i.test(cleanName)) {
    const withoutAi = cleanName.replace(/\bai\b/gi, "").trim();
    const compactWithoutAi = withoutAi.replace(/[^a-z0-9]/g, "");

    if (compactWithoutAi) {
      addDomain(`${compactWithoutAi}.ai`);
      addDomain(`${compactWithoutAi}.com`);
    }
  }

  addDomain(`${compactName}.com`);

  return domains;
}

function timingLabelToOffset(label: string, type: AutomationType): number {
  const normalized = label.trim().toLowerCase();

  if (type === "payment_received") return 0;
  if (normalized.includes("14")) return 14;
  if (normalized.includes("7")) return 7;
  if (normalized.includes("3")) return 3;
  if (normalized.includes("1")) return 1;
  if (normalized.includes("due") || normalized.includes("end")) return 0;

  return 7;
}

function timingLabelsToOffsets(labels: string[], type: AutomationType): number[] {
  const offsets = labels.map((label) => timingLabelToOffset(label, type));
  return Array.from(new Set(offsets)).sort((a, b) => b - a);
}

function getDefaultTimingLabels(type: AutomationType) {
  if (type === "payment_received") return ["Immediately after payment"];
  return ["7 days before"];
}

function getTimingOptions(type: AutomationType) {
  if (type === "work_ending_soon") return WORK_ENDING_TIMING_OPTIONS;
  return PAYMENT_REMINDER_TIMING_OPTIONS;
}

function getTimingLimit(type: AutomationType) {
  if (type === "payment_received") return 1;
  return 3;
}

function getAutomationLabel(type: AutomationType) {
  return (
    AUTOMATION_OPTIONS.find((option) => option.type === type)?.label ||
    "Email sequence"
  );
}

function getMaxEmails(type: AutomationType) {
  if (type === "payment_received") return 1;
  return 3;
}

function formatTimingLabel(labels: string[]) {
  if (labels.length === 0) return "";
  if (labels.length === 1) return labels[0];
  return labels.join(", ");
}

function getTonePreview({
  option,
  automationType,
  clientName,
}: {
  option: ToneOption;
  automationType: AutomationType;
  clientName: string;
}) {
  const firstName = clientName.trim().split(" ")[0] || "Sarah";

  if (automationType === "payment_received") {
    return {
      subject:
        option.label === "Short"
          ? "Payment received"
          : option.label === "Warm"
            ? "Thanks, payment received"
            : "Payment received",
      body:
        option.label === "Friendly"
          ? `Hi ${firstName}, thanks so much — your payment has been received. I’ll keep everything moving from here.`
          : option.label === "Professional"
            ? `Hello ${firstName}, this confirms that your payment has been received. Thank you.`
            : option.label === "Short"
              ? `Payment received. Thank you.`
              : option.label === "Warm"
                ? `Thanks ${firstName}, I really appreciate it. Your payment has been received.`
                : `Your payment has been received. Thank you.`,
    };
  }

  if (automationType === "work_ending_soon") {
    return {
      subject:
        option.label === "Short"
          ? "Work ending soon"
          : option.label === "Warm"
            ? "Quick renewal reminder"
            : "Work ending soon",
      body:
        option.label === "Friendly"
          ? `Hi ${firstName}, I hope you’re well! Just a quick reminder that our current work is ending soon.`
          : option.label === "Professional"
            ? `Hello ${firstName}, this is a reminder that the current work period is ending soon.`
            : option.label === "Short"
              ? `Quick reminder: the current work is ending soon.`
              : option.label === "Warm"
                ? `Hope you’re doing well, ${firstName} — just a small reminder that the current work is ending soon.`
                : `The current work is ending soon. Please reply if you want to continue or renew.`,
    };
  }

  return {
    subject: option.subject,
    body: option.body.replace(/\bSarah\b/g, firstName),
  };
}

function WizardPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="inline-flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-[11px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-left text-[12px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function SecondaryButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5"
    >
      {children}
    </button>
  );
}

function PrimaryButton({
  label,
  disabled,
  submitting,
  onClick,
}: {
  label: string;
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
      style={{
        backgroundColor: disabled ? BANTICO_BRAND_DISABLED : BANTICO_BRAND,
      }}
      onMouseEnter={(event) => {
        if (!disabled) {
          event.currentTarget.style.backgroundColor = BANTICO_BRAND_HOVER;
        }
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.backgroundColor = disabled
          ? BANTICO_BRAND_DISABLED
          : BANTICO_BRAND;
      }}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full text-white active:scale-99 px-5 disabled:text-white disabled:cursor-not-allowed"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={`${label}-${submitting ? "submitting" : "idle"}`}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? "Creating…" : label}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M6 12L10 8L6 4"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M8 3V13M3 8H13"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-[#4F3BF4]"
    >
      <path
        d="M3.5 8.5L6.5 11.5L12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SearchIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M11.5 11.5L14 14"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <circle cx="7" cy="7" r="4.75" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function SourceFallbackIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
    </svg>
  );
}

function ClientBoringAvatar({
  name,
  size = 24,
}: {
  name: string;
  size?: number;
}) {
  const reactId = useId();
  const hash = [...String(name || "client")].reduce(
    (acc, char) => acc + char.charCodeAt(0),
    0
  );

  const variants = [
    {
      bg: "#43BCCD",
      p1: "#2D3047",
      p2: "#FF6B6B",
      t1: "translate(0 0) rotate(256 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-24 40 40) scale(1.2)",
    },
    {
      bg: "#F86624",
      p1: "#EA3546",
      p2: "#43BCCD",
      t1: "translate(0 0) rotate(352 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(-168 40 40) scale(1.2)",
    },
    {
      bg: "#6BCB77",
      p1: "#4D96FF",
      p2: "#845EC2",
      t1: "translate(0 0) rotate(-304 40 40) scale(1.2)",
      t2: "translate(0 0) rotate(96 40 40) scale(1.2)",
    },
    {
      bg: "#FF6B6B",
      p1: "#FFD93D",
      p2: "#6BCB77",
      t1: "translate(-4 4) rotate(-220 40 40) scale(1.4)",
      t2: "translate(2 -2) rotate(330 40 40) scale(1.4)",
    },
    {
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-6 6) rotate(-166 40 40) scale(1.3)",
      t2: "translate(-5 5) rotate(-69 40 40) scale(1.3)",
    },
    {
      bg: "#845EC2",
      p1: "#F9C80E",
      p2: "#F86624",
      t1: "translate(-4 4) rotate(-348 40 40) scale(1.4)",
      t2: "translate(-2 2) rotate(-162 40 40) scale(1.4)",
    },
    {
      bg: "#181925",
      p1: "#FC00DF",
      p2: "#F9C80E",
      t1: "translate(-3 4) rotate(-128 40 40) scale(1.45)",
      t2: "translate(4 -4) rotate(214 40 40) scale(1.45)",
    },
  ];

  const variant = variants[hash % variants.length];
  const safeId = `${reactId.replace(/[^a-zA-Z0-9_-]/g, "")}-${hash}`;
  const maskId = `client-avatar-mask-${safeId}`;
  const filterId = `client-avatar-filter-${safeId}`;

  return (
    <span
      className="inline-flex shrink-0 overflow-hidden rounded-full"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 80 80"
        fill="none"
        role="img"
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        className="block"
      >
        <mask
          id={maskId}
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="80"
          height="80"
        >
          <rect width="80" height="80" rx="160" fill="#FFFFFF" />
        </mask>

        <g mask={`url(#${maskId})`}>
          <rect width="80" height="80" fill={variant.bg} />
          <path
            filter={`url(#${filterId})`}
            d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
            fill={variant.p1}
            transform={variant.t1}
          />
          <path
            filter={`url(#${filterId})`}
            d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
            fill={variant.p2}
            transform={variant.t2}
            style={{ mixBlendMode: "overlay" }}
          />
        </g>

        <defs>
          <filter
            id={filterId}
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
          </filter>
        </defs>
      </svg>
    </span>
  );
}

function CompanyLogo({
  companyName,
  clientName,
  size = 24,
}: {
  companyName: string;
  clientName: string;
  size?: number;
}) {
  const domains = useMemo(
    () => guessCompanyDomains(companyName || clientName),
    [companyName, clientName]
  );

  const normalizedCompanyName = companyName.trim().toLowerCase();
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [domains.join("|")]);

  if (
    normalizedCompanyName === "apple" ||
    normalizedCompanyName === "apple inc" ||
    normalizedCompanyName.startsWith("apple inc ")
  ) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-transparent"
        style={{ width: size, height: size }}
      >
        <img
          src="https://www.google.com/s2/favicons?domain=apple.com&sz=64"
          alt={companyName}
          width={size}
          height={size}
          className="block h-full w-full object-contain"
          loading="lazy"
          decoding="async"
        />
      </span>
    );
  }

  if (!companyName || domains.length === 0) {
    return <ClientBoringAvatar name={clientName || companyName} size={size} />;
  }

  const totalAttempts = domains.length * 2;

  if (attemptIndex >= totalAttempts) {
    return <ClientBoringAvatar name={clientName || companyName} size={size} />;
  }

  const domainIndex = Math.floor(attemptIndex / 2);
  const providerIndex = attemptIndex % 2;
  const domain = domains[domainIndex];

  const src =
    providerIndex === 0
      ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64`
      : `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=${BRANDFETCH_KEY}`;

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt={companyName}
        width={size}
        height={size}
        className="block h-full w-full object-contain p-[2px]"
        loading="lazy"
        decoding="async"
        onError={() => {
          setAttemptIndex((currentIndex) => currentIndex + 1);
        }}
      />
    </span>
  );
}

function AutomationIcon() {
  return (
    <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
      <SourceFallbackIcon />
    </span>
  );
}

function OptionRow({
  label,
  value,
  onClick,
  disabled,
}: {
  label: string;
  value?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex h-11 w-full items-center gap-2 border-b border-zinc-100 bg-white px-2.5 text-left transition-colors last:border-none ${
        disabled ? "cursor-default" : "hover:bg-zinc-50"
      }`}
    >
      <AutomationIcon />

      <span className="flex-1 text-sm font-medium text-zinc-900">{label}</span>

      {value ? (
        <span className="max-w-[150px] truncate text-xs text-zinc-400">
          {value}
        </span>
      ) : (
        <span className="text-xs text-zinc-300">Add</span>
      )}

      {disabled ? null : <ChevronRightIcon />}
    </button>
  );
}

export default function CreateEmailSequenseModal({
  open,
  hasCampaigns,
  canEdit,
  user,
  ownerUidForReads: ownerUidForReadsProp,
  workspaceIdForReads: workspaceIdForReadsProp,
  currentProjectId: currentProjectIdProp,
  projectReady: projectReadyProp,
  resetKey,
  onClose,
  onCreated,
}: CreateEmailSequenseModalProps) {
  const scope = useBanticoScope();

  const ownerUidForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        user?.uid || scope.ownerUidForReads || ownerUidForReadsProp
      ),
    [user?.uid, scope.ownerUidForReads, ownerUidForReadsProp]
  );

  const workspaceIdForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        scope.workspaceId ||
          scope.businessId ||
          workspaceIdForReadsProp ||
          ownerUidForReads
      ),
    [
      scope.workspaceId,
      scope.businessId,
      workspaceIdForReadsProp,
      ownerUidForReads,
    ]
  );

  const currentProjectId = useMemo(
    () =>
      normalizeProjectId(
        scope.projectIdForReads || scope.projectId || currentProjectIdProp
      ),
    [scope.projectIdForReads, scope.projectId, currentProjectIdProp]
  );

  const projectReady = Boolean(
    ownerUidForReads &&
      currentProjectId &&
      (!scope.loading || Boolean(projectReadyProp))
  );

  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const previousOpenRef = useRef(open);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");
  const [wizardStep, setWizardStep] = useState<WizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);
  const [pickerView, setPickerView] = useState<PickerView>(null);
  const [pickerDirection, setPickerDirection] = useState(1);

  const [automationType, setAutomationType] =
    useState<AutomationType>("payment_reminder");
  const [selectedTimingLabels, setSelectedTimingLabels] = useState<string[]>([
    "7 days before",
  ]);
  const [tone, setTone] = useState("Friendly");

  const [clientOptions, setClientOptions] = useState<ClientOption[]>([]);
  const [loadingClients, setLoadingClients] = useState(false);
  const [selectedClientIds, setSelectedClientIds] = useState<string[]>([]);
  const [clientSearch, setClientSearch] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [wizardError, setWizardError] = useState("");
  const [dismissedForResetKey, setDismissedForResetKey] = useState<
    number | null
  >(null);

  const modalVisible = open && dismissedForResetKey !== resetKey;

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setPickerView(null);
    setPickerDirection(1);
    setAutomationType("payment_reminder");
    setSelectedTimingLabels(["7 days before"]);
    setTone("Friendly");
    setSelectedClientIds([]);
    setClientSearch("");
    setWizardError("");
    setSubmitting(false);
    setModalHeight("auto");
  }, []);

  const requestClose = useCallback(() => {
    setPickerView(null);
    setClientSearch("");
    setDismissedForResetKey(resetKey);
    onClose();
  }, [onClose, resetKey]);

  const measureModalHeight = useCallback(() => {
    const body = bodyContentRef.current;
    const footer = footerRef.current;

    if (!body || !footer) return;

    const maxHeight =
      typeof window !== "undefined"
        ? Math.max(300, window.innerHeight - 28)
        : 760;

    const nextHeight = Math.min(
      maxHeight,
      Math.max(300, Math.ceil(body.scrollHeight + footer.scrollHeight))
    );

    setModalHeight((current) => {
      if (typeof current === "number" && Math.abs(current - nextHeight) < 1) {
        return current;
      }

      return nextHeight;
    });
  }, []);

  useEffect(() => {
    if (!open) setDismissedForResetKey(null);

    if (open && !previousOpenRef.current) {
      setDismissedForResetKey(null);
    }

    previousOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setDismissedForResetKey(null);
  }, [resetKey]);

  useEffect(() => {
    if (!modalVisible) return;
    resetWizard();
  }, [modalVisible, resetKey, resetWizard]);

  useEffect(() => {
    if (!modalVisible) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [modalVisible]);

  useEffect(() => {
    if (!modalVisible) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") requestClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalVisible, requestClose]);

  useEffect(() => {
    if (!ownerUidForReads || !currentProjectId) {
      setClientOptions([]);
      setLoadingClients(false);
      return;
    }

    setLoadingClients(true);

    const clientsRef = collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      currentProjectId,
      "Clients"
    );

    return onSnapshot(
      clientsRef,
      (snapshot) => {
        const nextClients = snapshot.docs.map((clientDoc) => {
          const data = clientDoc.data() as DocumentData;

          const name = String(
            data.clientName ||
              data.name ||
              data.displayName ||
              data.companyName ||
              data.company ||
              data.email ||
              "Unnamed client"
          ).trim();

          const email = String(
            data.clientEmail || data.email || data.customerEmail || ""
          ).trim();

          const company = String(
            data.companyName || data.company || data.clientCompany || ""
          ).trim();

          const service = String(
            data.activeWork ||
              data.service ||
              data.serviceName ||
              data.workTitle ||
              data.projectName ||
              ""
          ).trim();

          return {
            id: clientDoc.id,
            name,
            email,
            company,
            service,
          };
        });

        setClientOptions(nextClients);
        setSelectedClientIds((current) =>
          current.filter((clientId) =>
            nextClients.some((client) => client.id === clientId)
          )
        );
        setLoadingClients(false);
      },
      (error) => {
        console.error("Failed to fetch clients for email sequence:", error);
        setClientOptions([]);
        setLoadingClients(false);
      }
    );
  }, [ownerUidForReads, currentProjectId]);

  const selectedAutomationLabel = getAutomationLabel(automationType);
  const timingOptions = getTimingOptions(automationType);
  const timingLimit = getTimingLimit(automationType);

  const selectedClientOptions = useMemo(() => {
    return clientOptions.filter((client) => selectedClientIds.includes(client.id));
  }, [clientOptions, selectedClientIds]);

  const selectedClientsLabel = useMemo(() => {
    if (selectedClientOptions.length === 0) return "";
    if (selectedClientOptions.length === 1) {
      return selectedClientOptions[0]?.name || "1 client";
    }

    return `${selectedClientOptions.length} clients`;
  }, [selectedClientOptions]);

  const filteredClientOptions = useMemo(() => {
    const query = clientSearch.trim().toLowerCase();

    if (!query) return clientOptions;

    return clientOptions.filter((client) => {
      return [client.name, client.email, client.company, client.service]
        .filter(Boolean)
        .some((value) => value.toLowerCase().includes(query));
    });
  }, [clientOptions, clientSearch]);

  const previewClient =
    selectedClientOptions[0] ||
    ({
      id: "example_client",
      name: "Sarah Chen",
      email: "sarah@example.com",
      company: "Pipeline AI",
      service: "Monthly content work",
    } satisfies ClientOption);

  const canCreate =
    canEdit &&
    projectReady &&
    Boolean(user && ownerUidForReads && currentProjectId) &&
    selectedClientIds.length > 0 &&
    selectedTimingLabels.length > 0 &&
    !submitting;

  useEffect(() => {
    const validTimingOptions =
      automationType === "payment_received"
        ? ["Immediately after payment"]
        : getTimingOptions(automationType);

    setSelectedTimingLabels((current) => {
      const filtered = current.filter((label) => validTimingOptions.includes(label));

      if (filtered.length > 0) {
        return filtered.slice(0, getTimingLimit(automationType));
      }

      return getDefaultTimingLabels(automationType);
    });
  }, [automationType]);

  useEffect(() => {
    if (!modalVisible) return;

    const frame = window.requestAnimationFrame(measureModalHeight);
    const body = bodyContentRef.current;
    const footer = footerRef.current;
    const observers: ResizeObserver[] = [];

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measureModalHeight);

      if (body) observer.observe(body);
      if (footer) observer.observe(footer);

      observers.push(observer);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      observers.forEach((observer) => observer.disconnect());
    };
  }, [
    modalVisible,
    wizardStep,
    wizardDirection,
    pickerView,
    pickerDirection,
    selectedClientIds.length,
    selectedTimingLabels.length,
    filteredClientOptions.length,
    wizardError,
    submitting,
    measureModalHeight,
  ]);

  useEffect(() => {
    if (!modalVisible) return;

    const timers = [0, 60, 140, 240, 360].map((delay) =>
      window.setTimeout(measureModalHeight, delay)
    );

    window.addEventListener("resize", measureModalHeight);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", measureModalHeight);
    };
  }, [
    modalVisible,
    wizardStep,
    pickerView,
    clientSearch,
    selectedClientIds.length,
    selectedTimingLabels.length,
    wizardError,
    measureModalHeight,
  ]);

  function goToSetup() {
    setWizardError("");
    setWizardDirection(1);
    setWizardStep("setup");
  }

  function openPicker(nextPicker: Exclude<PickerView, null>) {
    if (nextPicker === "timing" && automationType === "payment_received") {
      return;
    }

    setWizardError("");
    setPickerDirection(1);
    setPickerView(nextPicker);
    if (nextPicker === "clients") setClientSearch("");
  }

  function closePicker() {
    setPickerDirection(-1);
    setPickerView(null);
    setClientSearch("");
  }

  function selectAutomation(nextType: AutomationType) {
    setAutomationType(nextType);
    setSelectedTimingLabels(getDefaultTimingLabels(nextType));
    closePicker();
  }

  function toggleTiming(option: string) {
    if (automationType === "payment_received") {
      setSelectedTimingLabels(["Immediately after payment"]);
      return;
    }

    setSelectedTimingLabels((current) => {
      if (current.includes(option)) {
        const next = current.filter((label) => label !== option);
        return next.length ? next : current;
      }

      if (current.length >= timingLimit) {
        return current;
      }

      return [...current, option];
    });
  }

  function selectClient(clientId: string) {
    setSelectedClientIds((current) => {
      if (current.includes(clientId)) {
        return current.filter((id) => id !== clientId);
      }

      return [...current, clientId];
    });

    closePicker();
  }

  async function createSequence() {
    setWizardError("");

    if (!canEdit) {
      setWizardError("You can view email sequences, but cannot create or edit.");
      return;
    }

    if (!user) {
      setWizardError("Please sign in first to create an email sequence.");
      return;
    }

    if (!ownerUidForReads || !currentProjectId) {
      setWizardError("No workspace or project selected.");
      return;
    }

    if (selectedClientIds.length === 0) {
      setWizardError("Select at least one client.");
      return;
    }

    if (selectedTimingLabels.length === 0) {
      setWizardError("Choose at least one timing.");
      return;
    }

    setSubmitting(true);

    try {
      const sequenceRef = doc(
        collection(
          db,
          "businesses",
          ownerUidForReads,
          "Projects",
          currentProjectId,
          "EmailSequences"
        )
      );

      const offsets = timingLabelsToOffsets(selectedTimingLabels, automationType);
      const reminderLimit = getMaxEmails(automationType);
      const reminderCount = offsets.length;

      const normalizedTimingLabels = offsets.map((offsetDays, index) => {
        return (
          selectedTimingLabels[index] ||
          (automationType === "payment_received"
            ? "Immediately after payment"
            : offsetDays === 0
              ? automationType === "work_ending_soon"
                ? "On end date"
                : "On due date"
              : `${offsetDays} days before`)
        );
      });

      const scheduleSteps = offsets.map((offsetDays, index) => {
        const previousOffset = index > 0 ? offsets[index - 1] : null;

        return {
          step: index + 1,
          timingLabel:
            normalizedTimingLabels[index] ||
            (automationType === "payment_received"
              ? "Immediately after payment"
              : `${offsetDays} days before`),
          offsetDays,
          waitAfterPreviousDays:
            previousOffset === null
              ? null
              : Math.max(0, previousOffset - offsetDays),
        };
      });

      await setDoc(sequenceRef, {
        id: sequenceRef.id,
        sequenceId: sequenceRef.id,

        type: automationType,
        typeLabel: selectedAutomationLabel,
        enabled: true,

        name: selectedAutomationLabel,
        title: selectedAutomationLabel,

        clientIds: selectedClientIds,
        clients: selectedClientOptions.map((client) => ({
          id: client.id,
          name: client.name,
          email: client.email,
          company: client.company,
          service: client.service,
        })),
        applyToAllClients: false,

        timingLabel: formatTimingLabel(normalizedTimingLabels),
        timingLabels: normalizedTimingLabels,
        offsets,
        scheduleSteps,
        reminderCount,
        reminderLimit,
        maxEmailsPerSequence: reminderCount,
        maxEmailsPerClient: reminderCount,

        tone: tone.toLowerCase(),

        ownerUid: ownerUidForReads,
        ownerUidForReads,
        workspaceId: workspaceIdForReads || ownerUidForReads,
        workspaceIdForReads: workspaceIdForReads || ownerUidForReads,
        projectId: currentProjectId,
        projectIdForReads: currentProjectId,

        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      onCreated(sequenceRef.id);
      requestClose();
    } catch (error: any) {
      console.error("Failed to create email sequence:", error);
      setWizardError(error?.message || "Could not create email sequence.");
      setSubmitting(false);
    }
  }

  function handlePrimaryAction() {
    if (wizardStep === "intro") {
      goToSetup();
      return;
    }

    void createSequence();
  }

  function renderSetupView() {
    return (
      <motion.div
        key="setup"
        custom={wizardDirection}
        variants={CONTENT_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        transition={CONTENT_TRANSITION}
        className="flex w-full flex-col items-center gap-2.5"
      >
        <WizardPill>Email sequence</WizardPill>

        <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
          Sequence setup
        </h2>

        <p className="text-zinc-600 max-w-xs text-center text-balance">
          Choose the automation type and the clients this sequence should apply
          to.
        </p>

        <div className="w-full pt-1">
          <div className="mb-3">
            <FieldLabel>Automation type</FieldLabel>

            <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                <OptionRow
                  label="Automation type"
                  value={selectedAutomationLabel}
                  onClick={() => openPicker("automation")}
                />
              </div>
            </div>
          </div>

          <div className="mb-3">
            <FieldLabel>Select clients</FieldLabel>

            <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                <button
                  type="button"
                  onClick={() => openPicker("clients")}
                  className="flex h-11 w-full items-center gap-4 border-b border-zinc-100 bg-white px-3 text-left transition-colors last:border-none hover:bg-zinc-50"
                >
                  {selectedClientOptions[0] ? (
                    <CompanyLogo
                      companyName={selectedClientOptions[0].company}
                      clientName={selectedClientOptions[0].name}
                      size={24}
                    />
                  ) : (
                    <ClientBoringAvatar name="Clients" size={24} />
                  )}

                  <span className="flex-1 text-sm font-medium text-zinc-900">
                    Select clients
                  </span>

                  {selectedClientsLabel ? (
                    <span className="max-w-[140px] truncate text-xs text-zinc-400">
                      {selectedClientsLabel}
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-300">Add</span>
                  )}

                  <ChevronRightIcon />
                </button>
              </div>
            </div>

            {selectedClientOptions.length > 0 ? (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedClientOptions.slice(0, 5).map((client) => (
                  <span
                    key={client.id}
                    className="inline-flex h-7 max-w-full items-center gap-2 rounded-full bg-zinc-100 px-2 pr-2.5 text-[11px] font-medium text-zinc-500"
                  >
                    <CompanyLogo
                      companyName={client.company}
                      clientName={client.name}
                      size={18}
                    />
                    <span className="truncate">{client.name}</span>
                  </span>
                ))}

                {selectedClientOptions.length > 5 ? (
                  <span className="inline-flex h-7 items-center rounded-full bg-zinc-100 px-2.5 text-[11px] font-medium text-zinc-500">
                    +{selectedClientOptions.length - 5}
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="mb-3">
            <FieldLabel>
              {automationType === "payment_received" ? "Trigger" : "Timing"}{" "}
              {automationType !== "payment_received" ? (
                <span className="font-normal text-zinc-400">
                  ({selectedTimingLabels.length}/{timingLimit})
                </span>
              ) : null}
            </FieldLabel>

            <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                <OptionRow
                  label={
                    automationType === "payment_received" ? "Trigger" : "Timing"
                  }
                  value={formatTimingLabel(selectedTimingLabels)}
                  onClick={
                    automationType === "payment_received"
                      ? undefined
                      : () => openPicker("timing")
                  }
                  disabled={automationType === "payment_received"}
                />
              </div>
            </div>

            {automationType === "payment_received" ? (
              <p className="mt-2 text-left text-[11px] font-medium leading-4 text-zinc-400">
                Payment received emails always send immediately. Change the
                automation type above to use days-before reminders.
              </p>
            ) : null}
          </div>

          <div>
            <FieldLabel>Tone</FieldLabel>

            <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                <OptionRow
                  label="Tone"
                  value={tone}
                  onClick={() => openPicker("tone")}
                />
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  function renderAutomationPicker() {
    return (
      <motion.div
        key="automation-picker"
        custom={pickerDirection}
        variants={CONTENT_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        transition={CONTENT_TRANSITION}
        className="flex w-full flex-col items-center gap-2.5"
      >
        <WizardPill>Choose option</WizardPill>

        <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
          Automation type
        </h2>

        <p className="text-zinc-600 max-w-xs text-center text-balance">
          Choose what Bantico should send automatically.
        </p>

        <div className="w-full pt-1">
          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
            <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
              {AUTOMATION_OPTIONS.map((option, index) => {
                const selected = automationType === option.type;
                const isLast = index === AUTOMATION_OPTIONS.length - 1;

                return (
                  <button
                    key={option.type}
                    type="button"
                    onClick={() => selectAutomation(option.type)}
                    className={`flex min-h-[48px] w-full items-center gap-3 bg-white px-3.5 text-left transition-colors hover:bg-zinc-50 ${
                      isLast ? "" : "border-b border-zinc-100"
                    }`}
                  >
                    <AutomationIcon />

                    <span className="min-w-0 flex-1 py-2.5">
                      <span className="block truncate text-sm font-medium text-zinc-900">
                        {option.label}
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] font-normal text-zinc-400">
                        {option.description}
                      </span>
                    </span>

                    {selected ? <CheckIcon /> : <PlusIcon />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  function renderTimingPicker() {
    return (
      <motion.div
        key="timing-picker"
        custom={pickerDirection}
        variants={CONTENT_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        transition={CONTENT_TRANSITION}
        className="flex w-full flex-col items-center gap-2.5"
      >
        <WizardPill>Choose option</WizardPill>

        <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
          Timing
        </h2>

        <p className="text-zinc-600 max-w-xs text-center text-balance">
          Choose up to 3 times when Bantico should send this email.
        </p>

        <div className="w-full pt-1">
          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
            <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
              {timingOptions.map((option, index) => {
                const selected = selectedTimingLabels.includes(option);
                const isLast = index === timingOptions.length - 1;
                const disabled =
                  !selected && selectedTimingLabels.length >= timingLimit;

                return (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      if (!disabled) toggleTiming(option);
                    }}
                    className={`flex h-11 w-full items-center gap-2 bg-white px-3 text-left transition-colors ${
                      disabled
                        ? "cursor-not-allowed opacity-40"
                        : "hover:bg-zinc-50"
                    } ${isLast ? "" : "border-b border-zinc-100"}`}
                  >
                    <AutomationIcon />

                    <span className="flex-1 truncate text-sm font-medium text-zinc-900">
                      {option}
                    </span>

                    {selected ? <CheckIcon /> : <PlusIcon />}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  function renderTonePicker() {
    return (
      <motion.div
        key="tone-picker"
        custom={pickerDirection}
        variants={CONTENT_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        transition={CONTENT_TRANSITION}
        className="flex w-full flex-col items-center gap-2.5"
      >
        <WizardPill>Choose option</WizardPill>

        <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
          Tone
        </h2>

        <p className="text-zinc-600 max-w-xs text-center text-balance">
          Choose how the automated email should sound.
        </p>

        <div className="w-full pt-1">
          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
            <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
              {TONE_OPTIONS.map((option, index) => {
                const selected = tone === option.label;
                const isLast = index === TONE_OPTIONS.length - 1;
                const preview = getTonePreview({
                  option,
                  automationType,
                  clientName: previewClient.name,
                });

                return (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => {
                      setTone(option.label);
                      closePicker();
                    }}
                    className={`w-full bg-white px-3.5 py-3 text-left transition-colors hover:bg-zinc-50 ${
                      isLast ? "" : "border-b border-zinc-100"
                    }`}
                  >
                    <div className="mb-2 flex items-center gap-3">
                 

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-3">
                          <span className="truncate text-sm font-medium text-zinc-900">
                            {option.label}
                          </span>

                          {selected ? <CheckIcon /> : <PlusIcon />}
                        </div>

                        <span className="mt-0.5 block truncate text-[11px] font-normal text-zinc-400">
                          Example for {previewClient.name}
                        </span>
                      </div>
                    </div>

                    <div className="rounded-[13px] border border-zinc-200 bg-white px-3 py-2.5">
                      <div className="flex items-center justify-between gap-3 border-b border-dashed border-zinc-100 pb-2">
                        <span className="text-[12px] font-medium text-zinc-900">
                          Automated email
                        </span>
                        <span className="text-[12px] font-medium text-zinc-400">
                          Example
                        </span>
                      </div>

                      <div className="pt-2">
                        <p className="truncate text-[12px] font-medium text-zinc-900">
                          {preview.subject}
                        </p>
                        <p className="mt-1 line-clamp-2 text-[12px] font-normal leading-4 text-zinc-500">
                          {preview.body}
                        </p>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  function renderClientPicker() {
    return (
      <motion.div
        key="client-picker"
        custom={pickerDirection}
        variants={CONTENT_VARIANTS}
        initial="enter"
        animate="center"
        exit="exit"
        transition={CONTENT_TRANSITION}
        className="flex w-full flex-col items-center gap-2.5"
      >
        <WizardPill>Choose clients</WizardPill>

        <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
          Select clients
        </h2>

        <p className="text-zinc-600 max-w-xs text-center text-balance">
          Choose the clients who should receive this automated email sequence.
        </p>

        <div className="w-full pt-1">
          <div className="relative">
            <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">
              <SearchIcon />
            </div>

            <input
              value={clientSearch}
              onChange={(event) => setClientSearch(event.target.value)}
              placeholder="Search clients"
              autoFocus
              className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
            />
          </div>

          <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
            <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                {loadingClients ? (
                  <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                    Loading clients…
                  </div>
                ) : filteredClientOptions.length > 0 ? (
                  filteredClientOptions.map((client, index) => {
                    const isSelected = selectedClientIds.includes(client.id);
                    const isLast = index === filteredClientOptions.length - 1;
                    const subtitle = [client.email, client.company, client.service]
                      .filter(Boolean)
                      .join(" · ");

                    return (
                      <button
                        key={client.id}
                        type="button"
                        onClick={() => selectClient(client.id)}
                        className={`flex min-h-[52px] w-full items-center gap-4 bg-white px-4 text-left transition-colors hover:bg-zinc-50 ${
                          isLast ? "" : "border-b border-zinc-100"
                        }`}
                      >
                        <CompanyLogo
                          companyName={client.company}
                          clientName={client.name}
                          size={24}
                        />

                        <span className="min-w-0 flex-1 py-2.5">
                          <span className="block truncate text-sm font-medium text-zinc-900">
                            {client.name}
                          </span>
                          {subtitle ? (
                            <span className="mt-0.5 block truncate text-[11px] font-normal text-zinc-400">
                              {subtitle}
                            </span>
                          ) : null}
                        </span>

                        {isSelected ? <CheckIcon /> : <PlusIcon />}
                      </button>
                    );
                  })
                ) : (
                  <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                    No clients found
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </motion.div>
    );
  }

  function renderBody() {
    if (wizardStep === "intro") {
      return (
        <motion.div
          key="intro"
          custom={wizardDirection}
          variants={CONTENT_VARIANTS}
          initial="enter"
          animate="center"
          exit="exit"
          transition={CONTENT_TRANSITION}
          className="flex flex-col items-center gap-2.5"
        >
          <div
            className="mx-auto flex h-10 w-12 items-center justify-center rounded-full border"
            style={{
              borderColor: BANTICO_BRAND_SOFT,
              color: BANTICO_BRAND,
            }}
          >
            <Send className="h-5 w-5" />
          </div>

          <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
            {hasCampaigns
              ? "Create an email sequence"
              : "Create your first email sequence"}
          </h2>

          <p className="text-[#666666] max-w-xs text-center font-light">
            Choose what Bantico should send: payment reminders, payment received
            confirmations, or work ending reminders.
          </p>
        </motion.div>
      );
    }

    if (pickerView === "automation") return renderAutomationPicker();
    if (pickerView === "timing") return renderTimingPicker();
    if (pickerView === "tone") return renderTonePicker();
    if (pickerView === "clients") return renderClientPicker();

    return renderSetupView();
  }

  const primaryLabel = "Create sequence";
  const primaryDisabled = wizardStep === "intro" ? false : !canCreate;

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {modalVisible ? (
        <motion.div
          key="email-sequence-create-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              requestClose();
            }
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-visible bg-white/18 px-3 py-4 backdrop-blur-[3px] sm:px-4"
        >
          <motion.div
            data-open=""
            tabIndex={-1}
            role="dialog"
            data-slot="dialog-content"
            initial={{
              opacity: 0,
              y: -8,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
              height: modalHeight,
            }}
            exit={{
              opacity: 0,
              y: -6,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={{ duration: 0.28, ease: MENU_EASE }}
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <button
                type="button"
                onClick={requestClose}
                className="absolute right-3 top-3 z-10 grid h-8 w-8 place-items-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>

              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div
                  ref={bodyContentRef}
                  className="flex flex-col items-center gap-2.5 px-5 pt-6 pb-5 text-center sm:px-7 sm:pt-7 sm:pb-6"
                >
                  <AnimatePresence
                    mode="wait"
                    custom={pickerView ? pickerDirection : wizardDirection}
                    initial={false}
                    onExitComplete={measureModalHeight}
                  >
                    {renderBody()}
                  </AnimatePresence>
                </div>
              </div>

              <div
                ref={footerRef}
                className="w-full shrink-0 flex flex-col gap-4 px-5 py-5 items-center border-t border-zinc-100 bg-white sm:px-7"
              >
                {wizardError ? (
                  <div className="w-full flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>{wizardError}</div>
                  </div>
                ) : null}

                <div className="w-full">
                  {pickerView ? (
                    <SecondaryButton onClick={closePicker}>Back</SecondaryButton>
                  ) : (
                    <motion.div
                      layout
                      transition={LAYOUT_TRANSITION}
                      className="flex w-full items-center gap-3"
                    >
                      <AnimatePresence initial={false}>
                        {wizardStep !== "intro" ? (
                          <motion.div
                            key="back-button"
                            layout
                            initial={{ width: 0, opacity: 0 }}
                            animate={{ width: "50%", opacity: 1 }}
                            exit={{ width: 0, opacity: 0 }}
                            transition={{ duration: 0.12, ease: "linear" }}
                            className="overflow-hidden"
                          >
                            <SecondaryButton
                              onClick={() => {
                                setWizardError("");
                                setWizardDirection(-1);
                                setWizardStep("intro");
                              }}
                            >
                              Back
                            </SecondaryButton>
                          </motion.div>
                        ) : null}
                      </AnimatePresence>

                      <motion.div
                        layout
                        transition={LAYOUT_TRANSITION}
                        className="flex-1"
                      >
                        <PrimaryButton
                          label={primaryLabel}
                          submitting={submitting}
                          disabled={primaryDisabled}
                          onClick={handlePrimaryAction}
                        />
                      </motion.div>
                    </motion.div>
                  )}
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}