"use client";

import React, {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useSearchParams } from "next/navigation";
import { initFlowbite } from "flowbite";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  Timestamp,
} from "firebase/firestore";
import {
  AlertCircle,
  CalendarDays,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock3,
  CreditCard,
  ExternalLink,
  Plus,
  Search,
  X,
} from "lucide-react";
import { CircleFlag } from "react-circle-flags";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import DeletePaymentButton from "./DeletePaymentButton";

type FirestoreTimestampLike = {
  toDate?: () => Date;
  seconds?: number;
  nanoseconds?: number;
};

type WorkspaceRole = "owner" | "admin" | "member" | "client";
type AccessScope = "all_projects" | "specific_projects" | string;

type StripeConnectDoc = {
  accountId?: string;
  connected?: boolean;
  status?: string;
  chargesEnabled?: boolean;
  payoutsEnabled?: boolean;
  detailsSubmitted?: boolean;
  updatedAt?: FirestoreTimestampLike | Date | string | number | null;
};

type PaymentPageItem = {
  id: string;
  slug: string;
  publicUrl: string;
  stripePaymentLinkUrl?: string;
  stripePaymentLinkId?: string;

  clientId?: string;
  companyName?: string;
  workId?: string;
  clientWorkId?: string;

  clientName: string;
  serviceName: string;
  priceLabel: string;
  amountCents: number;
  currency: string;
  interval?: string;
  paymentStatus: string;
  status: string;

  active?: boolean;
  archived?: boolean;
  deleted?: boolean;

  createdAt?: FirestoreTimestampLike | Date | string | number | null;
  updatedAt?: FirestoreTimestampLike | Date | string | number | null;
  sentAt?: FirestoreTimestampLike | Date | string | number | null;
  dateSent?: FirestoreTimestampLike | Date | string | number | null;
  paidAt?: FirestoreTimestampLike | Date | string | number | null;
  datePaid?: FirestoreTimestampLike | Date | string | number | null;
  dueAt?: FirestoreTimestampLike | Date | string | number | null;
};

type ProjectOption = {
  id: string;
  label: string;
  aliasIds: string[];
  active?: boolean;
  raw: Record<string, unknown>;
};

type ClientWorkOption = {
  id: string;
  workId: string;
  clientId: string;
  clientName: string;
  companyName: string;
  serviceName: string;
  amountCents: number;
  currency: string;
  interval: string;
  priceLabel: string;
  projectIds: string[];
  raw: Record<string, unknown>;
};

type StripeConnectModalProps = {
  open: boolean;
  canEdit: boolean;
  user: User | null;
  resetKey: number;
  status?: StripeConnectDoc | null;
  onClose: () => void;
  onConnected?: () => void;
};

type CreatePaymentLinkModalProps = {
  open: boolean;
  canEdit: boolean;
  user: User | null;
  ownerUidForReads: string;
  currentProjectId: string;
  resetKey: number;
  stripeConnected: boolean;
  onClose: () => void;
  onCreated: (result?: { publicUrl?: string; stripePaymentLinkUrl?: string }) => void;
  onConnectStripe: () => void;
};

type PaymentFilter = "all" | "paid" | "unpaid" | "overdue";
type PaymentBillingInterval = "one_time" | "month" | "year";
type CreatePaymentLinkView =
  | "main"
  | "project"
  | "work"
  | "price"
  | "due"
  | "currency"
  | "note"
  | "interval"
  | "checkout";

const BANTICO_BRAND = "#4F3BF4";
const BANTICO_BRAND_HOVER = "#4331D6";
const BANTICO_BRAND_DISABLED = "#D8D3FF";
const BANTICO_BRAND_SOFT = "#E7E4FF";

const PAYMENT_CURRENCIES = [
  { code: "USD", name: "US Dollar", countryCode: "us" },
  { code: "AUD", name: "Australian Dollar", countryCode: "au" },
  { code: "BRL", name: "Brazilian Real", countryCode: "br" },
  { code: "CAD", name: "Canadian Dollar", countryCode: "ca" },
  { code: "CHF", name: "Swiss Franc", countryCode: "ch" },
  { code: "CNY", name: "Chinese Yuan", countryCode: "cn" },
  { code: "EUR", name: "Euro", countryCode: "eu" },
  { code: "GBP", name: "British Pound", countryCode: "gb" },
  { code: "JPY", name: "Japanese Yen", countryCode: "jp" },
  { code: "SEK", name: "Swedish Krona", countryCode: "se" },
] as const;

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

const CARD_HEIGHT_TRANSITION = {
  duration: 0.28,
  ease: MENU_EASE,
} as const;

const CREATE_STRIPE_CONNECT_ONBOARDING_LINK_URL =
  process.env.NEXT_PUBLIC_CREATE_STRIPE_CONNECT_ONBOARDING_LINK_URL ||
  "https://createstripeconnectonboardinglink-snzoakuexq-ey.a.run.app";

const SYNC_STRIPE_CONNECT_STATUS_URL =
  process.env.NEXT_PUBLIC_SYNC_STRIPE_CONNECT_STATUS_URL ||
  "https://syncstripeconnectstatus-snzoakuexq-ey.a.run.app";

const CREATE_CLIENT_WORK_PAYMENT_PAGE_URL =
  process.env.NEXT_PUBLIC_CREATE_CLIENT_WORK_PAYMENT_PAGE_URL ||
  "https://createclientworkpaymentpage-snzoakuexq-ey.a.run.app";

const SYNC_STRIPE_PAYMENT_LINKS_URL =
  process.env.NEXT_PUBLIC_SYNC_STRIPE_PAYMENT_LINKS_URL ||
  "https://syncstripepaymentlinks-snzoakuexq-ey.a.run.app";

const COMPANY_BRANDFETCH_KEY = "1idHhyM4UatCQKFblcg";

const COMPANY_DOMAIN_OVERRIDES: Array<{ keywords: string[]; domain: string }> = [
  { keywords: ["peec ai", "peec"], domain: "peec.ai" },
  { keywords: ["apple"], domain: "apple.com" },
  { keywords: ["google", "alphabet"], domain: "google.com" },
  { keywords: ["microsoft"], domain: "microsoft.com" },
  { keywords: ["amazon", "aws"], domain: "amazon.com" },
  { keywords: ["meta", "facebook"], domain: "meta.com" },
  { keywords: ["openai"], domain: "openai.com" },
  { keywords: ["anthropic"], domain: "anthropic.com" },
  { keywords: ["stripe"], domain: "stripe.com" },
  { keywords: ["shopify"], domain: "shopify.com" },
  { keywords: ["salesforce"], domain: "salesforce.com" },
  { keywords: ["hubspot"], domain: "hubspot.com" },
  { keywords: ["github"], domain: "github.com" },
  { keywords: ["notion"], domain: "notion.so" },
  { keywords: ["slack"], domain: "slack.com" },
  { keywords: ["figma"], domain: "figma.com" },
  { keywords: ["canva"], domain: "canva.com" },
];

function safeString(value: unknown) {
  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function normalizeDomain(value: unknown): string {
  const raw = safeString(value).toLowerCase();
  if (!raw) return "";

  const maybeEmailDomain = raw.includes("@") ? raw.split("@").pop() || "" : raw;

  const cleaned = maybeEmailDomain
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .split(":")[0]
    .replace(/[^a-z0-9.-]/g, "")
    .trim();

  if (!cleaned.includes(".")) return "";
  if (cleaned.startsWith(".") || cleaned.endsWith(".")) return "";

  return cleaned;
}

function cleanCompanyNameForLogo(companyName: string): string {
  return safeString(companyName)
    .toLowerCase()
    .replace(
      /\b(gmbh|llc|inc|incorporated|ltd|limited|ag|se|sa|plc|corp|corporation|company|co|kg|ug|bv|nv|sarl|sas|oy|ab|as|group|agency)\b\.?/g,
      "",
    )
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function getCompanyDomainOverride(companyName: string): string {
  const normalized = safeString(companyName).toLowerCase();

  if (!normalized) return "";

  for (const item of COMPANY_DOMAIN_OVERRIDES) {
    if (item.keywords.some((keyword) => normalized.includes(keyword))) {
      return item.domain;
    }
  }

  return "";
}

function getCompanyLogoCandidates(companyName: string): string[] {
  const candidates = new Set<string>();
  const directDomain = normalizeDomain(companyName);
  if (directDomain) candidates.add(directDomain);

  const overrideDomain = getCompanyDomainOverride(companyName);
  if (overrideDomain) candidates.add(overrideDomain);

  const cleanedName = cleanCompanyNameForLogo(companyName);
  if (cleanedName) {
    if (/\bai\b/i.test(companyName)) {
      const withoutAi = cleanCompanyNameForLogo(
        companyName.replace(/\bai\b/gi, ""),
      );

      if (withoutAi) {
        candidates.add(`${withoutAi}.ai`);
        candidates.add(`${withoutAi}.com`);
      }
    }

    candidates.add(`${cleanedName}.com`);
    candidates.add(`${cleanedName}.ai`);
    candidates.add(`${cleanedName}.io`);
  }

  return Array.from(candidates).filter(Boolean);
}

function ClientBoringAvatar({
  name,
  size = 20,
}: {
  name: string;
  size?: number;
}) {
  const reactId = useId();
  const hash = [...String(name || "client")].reduce(
    (acc, char) => acc + char.charCodeAt(0),
    0,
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
      bg: "#4D96FF",
      p1: "#845EC2",
      p2: "#F9C80E",
      t1: "translate(-2 2) rotate(-146 40 40) scale(1.5)",
      t2: "translate(7 -7) rotate(39 40 40) scale(1.5)",
    },
    {
      bg: "#EA3546",
      p1: "#43BCCD",
      p2: "#2D3047",
      t1: "translate(2 2) rotate(234 40 40) scale(1.5)",
      t2: "translate(3 -3) rotate(171 40 40) scale(1.5)",
    },
    {
      bg: "#F9C80E",
      p1: "#4D96FF",
      p2: "#EA3546",
      t1: "translate(-5 3) rotate(118 40 40) scale(1.35)",
      t2: "translate(4 -4) rotate(-72 40 40) scale(1.35)",
    },
    {
      bg: "#2D3047",
      p1: "#43BCCD",
      p2: "#F86624",
      t1: "translate(-3 5) rotate(-288 40 40) scale(1.45)",
      t2: "translate(5 -1) rotate(44 40 40) scale(1.45)",
    },
    {
      bg: "#FFD93D",
      p1: "#FF6B6B",
      p2: "#845EC2",
      t1: "translate(3 3) rotate(205 40 40) scale(1.3)",
      t2: "translate(-4 -2) rotate(-115 40 40) scale(1.3)",
    },
    {
      bg: "#00C2A8",
      p1: "#4D96FF",
      p2: "#F9C80E",
      t1: "translate(-6 2) rotate(310 40 40) scale(1.4)",
      t2: "translate(4 4) rotate(128 40 40) scale(1.4)",
    },
    {
      bg: "#C34A36",
      p1: "#F9C80E",
      p2: "#43BCCD",
      t1: "translate(2 -4) rotate(-42 40 40) scale(1.45)",
      t2: "translate(-3 3) rotate(244 40 40) scale(1.45)",
    },
    {
      bg: "#B5B3F9",
      p1: "#FC00DF",
      p2: "#4D96FF",
      t1: "translate(-4 2) rotate(156 40 40) scale(1.35)",
      t2: "translate(3 -5) rotate(-186 40 40) scale(1.35)",
    },
    {
      bg: "#FC00DF",
      p1: "#F5B8FF",
      p2: "#43BCCD",
      t1: "translate(2 2) rotate(88 40 40) scale(1.4)",
      t2: "translate(-4 4) rotate(-256 40 40) scale(1.4)",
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
            <feBlend
              in="SourceGraphic"
              in2="BackgroundImageFix"
              result="shape"
            />
            <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
          </filter>
        </defs>
      </svg>
    </span>
  );
}

function CompanyLogo({
  companyName,
  size = 18,
}: {
  companyName: string;
  size?: number;
}) {
  const candidates = useMemo(
    () => getCompanyLogoCandidates(companyName),
    [companyName],
  );
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [candidates.join("|")]);

  const fallback = (
    <ClientBoringAvatar name={companyName || "Company"} size={size} />
  );

  if (!companyName || !candidates.length) return fallback;

  const totalAttempts = candidates.length * 2;
  if (attemptIndex >= totalAttempts) return fallback;

  const domain = candidates[Math.floor(attemptIndex / 2)];
  const providerIndex = attemptIndex % 2;

  if (!domain) return fallback;

  const src =
    providerIndex === 0
      ? `https://www.google.com/s2/favicons?domain=${domain}&sz=64`
      : `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=${COMPANY_BRANDFETCH_KEY}`;

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-contain p-[2px]"
        loading="lazy"
        decoding="async"
        onError={() => setAttemptIndex((current) => current + 1)}
      />
    </span>
  );
}

function getPaymentCompanyName(page: PaymentPageItem): string {
  return (
    safeString(page.companyName) ||
    safeString(page.serviceName) ||
    safeString(page.clientName) ||
    "Company"
  );
}


function cleanId(value: unknown) {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = safeString(value);

  if (!raw || raw === "." || raw === ".." || raw === "/") return "";

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function cleanFirestoreDocId(value: unknown, fallback = "doc") {
  const raw = cleanId(value)
    .replace(/[\/]/g, "_")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 140);

  return raw || fallback;
}

function normalizeWorkspaceRole(value: unknown): WorkspaceRole {
  const role = safeString(value);

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "member") return "member";
  if (role === "client" || role === "read_only") return "client";

  return "client";
}

function normalizeAccessScope(value: unknown): AccessScope {
  const accessScope = safeString(value);

  if (accessScope === "specific_projects") return "specific_projects";
  if (accessScope === "all_projects") return "all_projects";

  return "all_projects";
}

function prettyNameFromId(value: string) {
  const clean = cleanId(value);

  if (!clean) return "Project";

  return clean
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\.[a-z]{2,}$/i, "")
    .replace(/[-_]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function persistPaymentsScope({
  ownerUidForReads,
  workspaceIdForReads,
  projectIdForReads,
}: {
  ownerUidForReads: string;
  workspaceIdForReads: string;
  projectIdForReads: string;
}) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem("ownerUid", ownerUidForReads);
    window.localStorage.setItem("ownerUidForReads", ownerUidForReads);
    window.localStorage.setItem("workspaceId", workspaceIdForReads);
    window.localStorage.setItem("businessId", ownerUidForReads);
    window.localStorage.setItem("selectedWorkspaceId", workspaceIdForReads);
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      workspaceIdForReads
    );
    window.localStorage.setItem("bantico:workspaceId", workspaceIdForReads);
    window.localStorage.setItem("bantico:ownerUid", ownerUidForReads);

    window.localStorage.setItem("projectId", projectIdForReads);
    window.localStorage.setItem("projectIdForReads", projectIdForReads);
    window.localStorage.setItem("selectedProjectId", projectIdForReads);
    window.localStorage.setItem("currentProjectId", projectIdForReads);
    window.localStorage.setItem("activeProjectId", projectIdForReads);
    window.localStorage.setItem(
      "bantico:selectedProjectId",
      projectIdForReads
    );

    window.localStorage.setItem(
      `bantico:${workspaceIdForReads}:selectedProjectId`,
      projectIdForReads
    );

    window.localStorage.setItem(
      `bantico:${ownerUidForReads}:selectedProjectId`,
      projectIdForReads
    );
  } catch {}
}

function toDateMs(value: unknown) {
  if (!value) return 0;

  try {
    if (value instanceof Date) return value.getTime();

    if (typeof value === "object" && value && "toDate" in value) {
      const date = (value as FirestoreTimestampLike).toDate?.();
      return date ? date.getTime() : 0;
    }

    if (typeof value === "object" && value && "seconds" in value) {
      return Number((value as FirestoreTimestampLike).seconds) * 1000;
    }

    if (typeof value === "string" || typeof value === "number") {
      const date = new Date(value);
      return Number.isNaN(date.getTime()) ? 0 : date.getTime();
    }

    return 0;
  } catch {
    return 0;
  }
}

function formatDate(value: unknown) {
  const dateMs = toDateMs(value);

  if (!dateMs) return "—";

  try {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      year: "numeric",
    }).format(new Date(dateMs));
  } catch {
    return "—";
  }
}

function addDaysForDateInput(date: Date, days: number) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}

function formatDateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function getDefaultDueDateInput() {
  // Default to 7 days from now so a “7 days before due date”
  // reminder is ready to test immediately.
  return formatDateInputValue(addDaysForDateInput(new Date(), 7));
}

function dateInputToIso(value: string) {
  const clean = safeString(value);
  if (!clean) return "";

  const date = new Date(`${clean}T12:00:00`);
  if (Number.isNaN(date.getTime())) return "";

  return date.toISOString();
}

function formatDueDateInputLabel(value: string) {
  const iso = dateInputToIso(value);
  if (!iso) return "Set due date";

  const dateMs = new Date(iso).getTime();
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const due = new Date(dateMs);
  due.setHours(0, 0, 0, 0);

  const diffDays = Math.round((due.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
  const formatted = formatDate(iso);

  if (diffDays === 0) return `Today · ${formatted}`;
  if (diffDays === 1) return `Tomorrow · ${formatted}`;
  if (diffDays > 1) return `In ${diffDays} days · ${formatted}`;
  if (diffDays === -1) return `Yesterday · ${formatted}`;

  return `${Math.abs(diffDays)} days ago · ${formatted}`;
}

function parseMoneyToCents(value: unknown) {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return Math.round(value * 100);
  }

  const raw = safeString(value);

  if (!raw) return 0;

  let numeric = raw.replace(/[^\d.,]/g, "").trim();

  if (!numeric) return 0;

  const lastComma = numeric.lastIndexOf(",");
  const lastDot = numeric.lastIndexOf(".");

  if (lastComma >= 0 && lastDot >= 0) {
    // 1.500,50 => 1500.50, 1,500.50 => 1500.50
    if (lastComma > lastDot) {
      numeric = numeric.replace(/\./g, "").replace(",", ".");
    } else {
      numeric = numeric.replace(/,/g, "");
    }
  } else if (lastComma >= 0) {
    const decimals = numeric.length - lastComma - 1;

    if (decimals === 3) {
      numeric = numeric.replace(/,/g, "");
    } else {
      numeric = numeric.replace(",", ".");
    }
  } else if (lastDot >= 0) {
    const decimals = numeric.length - lastDot - 1;

    if (decimals === 3) {
      numeric = numeric.replace(/\./g, "");
    }
  }

  const amount = Number(numeric);

  if (!Number.isFinite(amount) || amount <= 0) return 0;

  return Math.round(amount * 100);
}

function formatCents(amountCents: number, currency = "usd", interval = "") {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return "—";

  let label = "";

  try {
    label = new Intl.NumberFormat("en", {
      style: "currency",
      currency: String(currency || "usd").toUpperCase(),
      maximumFractionDigits: amountCents % 100 === 0 ? 0 : 2,
    }).format(amountCents / 100);
  } catch {
    label = `$${Math.round(amountCents / 100).toLocaleString()}`;
  }

  const normalizedInterval = safeString(interval).toLowerCase();

  if (normalizedInterval === "month" || normalizedInterval === "monthly") {
    return `${label}/mo`;
  }

  if (normalizedInterval === "year" || normalizedInterval === "yearly") {
    return `${label}/yr`;
  }

  return label;
}

function formatBanticoCurrency(
  amountCents: number,
  currency = "usd",
  interval = ""
) {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return "—";

  const normalizedCurrency = safeString(currency || "usd").toUpperCase();
  const normalizedInterval = safeString(interval).toLowerCase();
  const hasDecimals = Math.round(amountCents) % 100 !== 0;

  let label = "";

  try {
    label = new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: normalizedCurrency,
      minimumFractionDigits: hasDecimals ? 2 : 0,
      maximumFractionDigits: hasDecimals ? 2 : 0,
    }).format(amountCents / 100);
  } catch {
    label = `$${Math.round(amountCents / 100).toLocaleString("en-US")}`;
  }

  if (normalizedInterval === "month" || normalizedInterval === "monthly") {
    return `${label}/mo`;
  }

  if (normalizedInterval === "year" || normalizedInterval === "yearly") {
    return `${label}/yr`;
  }

  return label;
}

function formatAmountInputFromCents(amountCents: number) {
  if (!Number.isFinite(amountCents) || amountCents <= 0) return "";

  const amount = amountCents / 100;

  if (Number.isInteger(amount)) return String(amount);

  return amount.toFixed(2).replace(/\.00$/, "");
}

function formatRevenuePriceLabel({
  rawValue,
  amountCents,
  currency,
  interval,
}: {
  rawValue: unknown;
  amountCents: number;
  currency: string;
  interval: string;
}) {
  const raw = safeString(rawValue);
  const centsFromRaw = parseMoneyToCents(rawValue);

  if (centsFromRaw > 0) {
    return formatBanticoCurrency(centsFromRaw, currency, interval);
  }

  if (amountCents > 0) {
    return formatBanticoCurrency(amountCents, currency, interval);
  }

  return raw || formatCents(amountCents, currency, interval);
}

function formatAmount(page: PaymentPageItem) {
  const labelCents = parseMoneyToCents(page.priceLabel);
  const interval = safeString(page.interval || "");

  if (labelCents > 0) {
    return formatBanticoCurrency(labelCents, page.currency, interval || "month");
  }

  if (page.priceLabel) return page.priceLabel;

  return formatCents(page.amountCents, page.currency, interval);
}

function getPaymentDisplayStatus(
  page: PaymentPageItem
): "Draft" | "Paid" | "Unpaid" | "Overdue" {
  const normalized = safeString(page.paymentStatus || page.status)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (normalized === "draft" || normalized === "ready") {
    return "Draft";
  }

  if (
    normalized === "paid" ||
    normalized === "payment_completed" ||
    normalized === "complete" ||
    normalized === "completed" ||
    toDateMs(page.paidAt || page.datePaid) > 0
  ) {
    return "Paid";
  }

  const dueAtMs = toDateMs(page.dueAt);

  if (dueAtMs > 0 && dueAtMs < Date.now()) return "Overdue";

  return "Unpaid";
}

function getStatusClassName(
  status: "Draft" | "Paid" | "Unpaid" | "Overdue"
) {
  if (status === "Draft") {
    return "border-violet-200 bg-violet-50 text-violet-700";
  }

  if (status === "Paid") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }

  if (status === "Overdue") {
    return "border-red-200 bg-red-50 text-red-700";
  }

  return "border-zinc-200 bg-zinc-50 text-zinc-500";
}

function projectActive(data: Record<string, unknown>) {
  const status = safeString(data.status)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  return (
    data.active !== false &&
    data.archived !== true &&
    data.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function normalizeDeletedStatus(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function isDeletedLikeRecord(data: Record<string, unknown>) {
  const status = normalizeDeletedStatus(data.status);
  const state = normalizeDeletedStatus(data.state);
  const workStatus = normalizeDeletedStatus(data.workStatus);
  const paymentStatus = normalizeDeletedStatus(data.paymentStatus);

  return (
    data.deleted === true ||
    data.archived === true ||
    data.active === false ||
    status === "deleted" ||
    status === "archived" ||
    state === "deleted" ||
    state === "archived" ||
    workStatus === "deleted" ||
    workStatus === "archived" ||
    paymentStatus === "deleted" ||
    paymentStatus === "archived"
  );
}

function isDeletedPaymentPage(page: PaymentPageItem) {
  const status = normalizeDeletedStatus(page.status);
  const paymentStatus = normalizeDeletedStatus(page.paymentStatus);

  return (
    page.deleted === true ||
    page.archived === true ||
    page.active === false ||
    status === "deleted" ||
    status === "archived" ||
    paymentStatus === "deleted" ||
    paymentStatus === "archived"
  );
}

function getProjectAliasIdsFromData(
  id: string,
  data: Record<string, unknown>
) {
  return Array.from(
    new Set(
      [
        id,
        data.id,
        data.projectId,
        data.projectIdForReads,
        data.slug,
        data.projectSlug,
        data.domain,
        data.domainHost,
        data.websiteUrl,
      ]
        .map((value) => cleanId(value))
        .filter(Boolean)
    )
  );
}

function normalizeProjectOption(id: string, data: Record<string, unknown>) {
  const label =
    safeString(data.name) ||
    safeString(data.projectName) ||
    safeString(data.businessName) ||
    prettyNameFromId(id);

  return {
    id,
    label,
    aliasIds: getProjectAliasIdsFromData(id, data),
    active: projectActive(data),
    raw: data,
  } satisfies ProjectOption;
}

function findSelectedProject(
  projects: ProjectOption[],
  selectedProjectId: string
) {
  const selected = cleanId(selectedProjectId);

  if (!selected) return null;

  return (
    projects.find((project) => project.aliasIds.includes(selected)) ||
    projects.find((project) => cleanId(project.id) === selected) ||
    null
  );
}

function getWorkProjectIds(data: Record<string, unknown>) {
  return Array.from(
    new Set(
      [
        data.projectId,
        data.projectIdForReads,
        data.currentProjectId,
        data.activeProjectId,
        data.projectSlug,
        data.project,
      ]
        .map((value) => cleanId(value))
        .filter(Boolean)
    )
  );
}

function workMatchesSelectedProject(
  work: ClientWorkOption,
  selectedProject: ProjectOption | null,
  selectedProjectId: string
) {
  const selected = cleanId(selectedProjectId);

  if (!selected || selected === "__all__") return true;

  const projectIds = work.projectIds || [];

  // Important: old ClientWorks rows often do not have projectId saved.
  // They should still be visible instead of disappearing.
  if (projectIds.length === 0) return true;

  const aliases = new Set([
    selected,
    ...(selectedProject?.aliasIds || []),
  ]);

  return projectIds.some((projectId) => aliases.has(cleanId(projectId)));
}

function normalizeColumnKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "");
}

function extractCellValue(value: unknown): unknown {
  if (value == null) return "";

  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const extracted = extractCellValue(item);
      if (safeString(extracted)) return extracted;
    }

    return "";
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;

    const valueKeys = [
      "value",
      "displayValue",
      "rawValue",
      "text",
      "content",
      "amount",
      "price",
      "revenue",
      "selectedValue",
      "cellValue",
      "formatted",
      "formattedValue",
      "label",
      "priceLabel",
    ];

    for (const key of valueKeys) {
      const extracted = record[key];
      if (safeString(extracted)) return extracted;
    }

    return "";
  }

  return "";
}

function getColumnValue(data: Record<string, unknown>, names: string[]) {
  const wanted = new Set(names.map(normalizeColumnKey));

  const labelKeys = [
    "key",
    "id",
    "name",
    "label",
    "title",
    "header",
    "field",
    "column",
    "columnName",
    "accessor",
  ];

  const valueKeys = [
    "value",
    "displayValue",
    "rawValue",
    "text",
    "content",
    "amount",
    "price",
    "revenue",
    "selectedValue",
    "cellValue",
    "formatted",
    "formattedValue",
    "label",
    "priceLabel",
  ];

  const seen = new WeakSet<object>();

  function scan(node: unknown, depth = 0): unknown {
    if (!node || depth > 8) return "";

    if (
      typeof node === "string" ||
      typeof node === "number" ||
      typeof node === "boolean"
    ) {
      return "";
    }

    if (typeof node !== "object") return "";

    if (seen.has(node)) return "";
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = scan(item, depth + 1);
        if (safeString(found)) return found;
      }

      return "";
    }

    const record = node as Record<string, unknown>;

    // Case 1: direct object key, e.g. { Revenue: "$1,500/mo" }
    for (const [key, value] of Object.entries(record)) {
      if (wanted.has(normalizeColumnKey(key))) {
        const extracted = extractCellValue(value);
        if (safeString(extracted)) return extracted;
      }
    }

    // Case 2: cell object, e.g. { label: "Revenue", value: "$1,500/mo" }
    const cellLabel = labelKeys
      .map((key) => record[key])
      .find((value) => wanted.has(normalizeColumnKey(value)));

    if (cellLabel) {
      for (const key of valueKeys) {
        const extracted = extractCellValue(record[key]);
        if (safeString(extracted)) return extracted;
      }
    }

    // Case 3: nested containers where table column values are commonly stored.
    const priorityContainers = [
      record.raw,
      record.row,
      record.columns,
      record.columnValues,
      record.values,
      record.cells,
      record.customFields,
      record.customColumns,
      record.enrichments,
      record.fields,
      record.data,
      record.table,
      record.tableData,
    ];

    for (const container of priorityContainers) {
      const found = scan(container, depth + 1);
      if (safeString(found)) return found;
    }

    // Case 4: fallback deep scan.
    for (const value of Object.values(record)) {
      const found = scan(value, depth + 1);
      if (safeString(found)) return found;
    }

    return "";
  }

  return scan(data);
}

function findMoneyStringInData(data: Record<string, unknown>) {
  const seen = new WeakSet<object>();

  function scan(node: unknown, depth = 0): string {
    if (!node || depth > 8) return "";

    if (typeof node === "string") {
      const value = node.trim();

      if (
        /[$€£]\s*\d/i.test(value) ||
        /\d[\d,.]*\s*\/\s*(mo|month|yr|year)/i.test(value)
      ) {
        return value;
      }

      return "";
    }

    if (typeof node === "number") return "";
    if (typeof node !== "object") return "";

    if (seen.has(node)) return "";
    seen.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        const found = scan(item, depth + 1);
        if (found) return found;
      }

      return "";
    }

    const record = node as Record<string, unknown>;

    for (const [key, value] of Object.entries(record)) {
      const normalizedKey = normalizeColumnKey(key);

      const keyLooksLikeMoney =
        normalizedKey.includes("revenue") ||
        normalizedKey.includes("price") ||
        normalizedKey.includes("amount") ||
        normalizedKey.includes("payment");

      if (keyLooksLikeMoney) {
        const extracted = extractCellValue(value);
        const extractedString = safeString(extracted);

        if (
          /[$€£]\s*\d/i.test(extractedString) ||
          /\d[\d,.]*\s*\/\s*(mo|month|yr|year)/i.test(extractedString)
        ) {
          return extractedString;
        }
      }

      const found = scan(value, depth + 1);
      if (found) return found;
    }

    return "";
  }

  return scan(data);
}

function getRevenueColumnValue(data: Record<string, unknown>) {
  return (
    getColumnValue(data, [
      "Revenue",
      "Monthly revenue",
      "Price",
      "Amount",
      "Service price",
      "Selected price",
      "Payment",
    ]) || findMoneyStringInData(data)
  );
}

function inferIntervalFromData(data: Record<string, unknown>) {
  const revenueColumnValue = getRevenueColumnValue(data);

  const raw =
    safeString(data.selectedPriceInterval) ||
    safeString(data.selectedPricingPeriod) ||
    safeString(data.paymentInterval) ||
    safeString(data.interval) ||
    safeString(data.billingInterval) ||
    safeString(data.billingPeriod);

  if (raw) return raw;

  const label = safeString(
    revenueColumnValue ||
      data.selectedPriceLabel ||
      data.priceLabel ||
      data.revenueLabel ||
      data.revenue ||
      data.price
  ).toLowerCase();

  if (label.includes("/mo") || label.includes("month")) return "month";
  if (label.includes("/yr") || label.includes("year")) return "year";

  return "month";
}


function getAmountCentsFromWork(data: Record<string, unknown>) {
  const revenueColumnValue = getRevenueColumnValue(data);

  const centsFields = [
    data.selectedPriceCents,
    data.priceCents,
    data.amountCents,
    data.paymentAmountCents,
    data.revenueCents,
    data.monthlyRevenueCents,
    data.selectedAmountCents,
    data.selectedPricingAmountCents,
    data.selectedPricingOptionAmountCents,
  ];

  for (const value of centsFields) {
    const amount = Number(value);

    if (Number.isFinite(amount) && amount > 0) {
      return Math.round(amount);
    }
  }

  const objectCandidates = [
    data.selectedPricingOption,
    data.selectedPriceOption,
    data.pricingOption,
    data.selectedPricing,
    data.priceOption,
  ];

  for (const candidate of objectCandidates) {
    if (candidate && typeof candidate === "object") {
      const record = candidate as Record<string, unknown>;

      const nestedCents = [
        record.amountCents,
        record.priceCents,
        record.selectedPriceCents,
        record.monthlyAmountCents,
      ];

      for (const value of nestedCents) {
        const amount = Number(value);

        if (Number.isFinite(amount) && amount > 0) {
          return Math.round(amount);
        }
      }

      const nestedMoney =
        parseMoneyToCents(record.amount) ||
        parseMoneyToCents(record.price) ||
        parseMoneyToCents(record.value) ||
        parseMoneyToCents(record.label) ||
        parseMoneyToCents(record.priceLabel);

      if (nestedMoney > 0) return nestedMoney;
    }
  }

  return (
    parseMoneyToCents(revenueColumnValue) ||
    parseMoneyToCents(data.selectedPrice) ||
    parseMoneyToCents(data.selectedPricingDisplay) ||
    parseMoneyToCents(data.paymentPriceLabel) ||
    parseMoneyToCents(data.price) ||
    parseMoneyToCents(data.amount) ||
    parseMoneyToCents(data.revenue) ||
    parseMoneyToCents(data.Revenue) ||
    parseMoneyToCents(data.monthlyRevenue) ||
    parseMoneyToCents(data.selectedPriceLabel) ||
    parseMoneyToCents(data.priceLabel) ||
    parseMoneyToCents(data.revenueLabel) ||
    parseMoneyToCents(data.selectedPricingLabel)
  );
}


function normalizeClientWorkOption({
  docId,
  data,
  fallbackClientId = "",
  fallbackClientName = "",
}: {
  docId: string;
  data: Record<string, unknown>;
  fallbackClientId?: string;
  fallbackClientName?: string;
}): ClientWorkOption {
  const clientId =
    cleanId(data.clientId) ||
    cleanId(data.clientDocId) ||
    cleanId(fallbackClientId) ||
    docId;

  const clientName =
    safeString(data.clientName) ||
    safeString(data.name) ||
    safeString(data.companyName) ||
    fallbackClientName ||
    "Client";

  const companyName =
    safeString(data.companyName) ||
    safeString(data.company) ||
    clientName;

  const serviceName =
    safeString(data.serviceName) ||
    safeString(data.service) ||
    safeString(data.activeWork) ||
    safeString(data.workName) ||
    safeString(data.title) ||
    "Client work";

  const amountCents = getAmountCentsFromWork(data);
  const currency =
    safeString(
      data.selectedPriceCurrency ||
        data.selectedPricingCurrency ||
        data.paymentCurrency ||
        data.currency
    ) || "usd";
  const interval = inferIntervalFromData(data);

  const revenueColumnValue = getRevenueColumnValue(data);

  const priceLabel = formatRevenuePriceLabel({
    rawValue:
      revenueColumnValue ||
      data.selectedPriceLabel ||
      data.selectedPricingDisplay ||
      data.paymentPriceLabel ||
      data.priceLabel ||
      data.revenueLabel ||
      data.selectedPricingLabel ||
      (data.selectedPricingOption as any)?.label ||
      (data.selectedPricingOption as any)?.priceLabel ||
      data.revenue ||
      data.Revenue,
    amountCents,
    currency,
    interval,
  });

  return {
    id: safeString(data.id) || safeString(data.workId) || docId,
    workId: safeString(data.workId) || safeString(data.id) || docId,
    clientId,
    clientName,
    companyName,
    serviceName,
    amountCents,
    currency,
    interval,
    priceLabel,
    projectIds: getWorkProjectIds(data),
    raw: data,
  };
}

function makePaymentMergeKey(page: PaymentPageItem) {
  const workId = cleanId(page.workId || page.clientWorkId);
  if (workId) return `work:${workId}`;

  const clientId = cleanId(page.clientId);
  const serviceName = safeString(page.serviceName).toLowerCase();

  if (clientId && serviceName) return `client:${clientId}:${serviceName}`;

  return `page:${page.id}`;
}

function normalizePaymentPageDoc(
  docId: string,
  data: Record<string, unknown>
): PaymentPageItem {
  return {
    id: safeString(data.id) || safeString(data.paymentPageId) || docId,
    slug: safeString(data.slug || data.linkSlug || data.paymentPageId) || docId,
    publicUrl: safeString(data.publicUrl || data.paymentLinkUrl || data.url),
    stripePaymentLinkUrl: safeString(data.stripePaymentLinkUrl),
    stripePaymentLinkId: safeString(data.stripePaymentLinkId || data.paymentLinkId),

    clientId: cleanId(data.clientId),
    companyName: safeString(
      data.companyName ||
        data.company ||
        data.organization ||
        data.businessName ||
        data.targetCompany ||
        data.accountName,
    ),
    workId: cleanId(data.workId || data.clientWorkId),
    clientWorkId: cleanId(data.clientWorkId || data.workId),

    clientName: safeString(data.clientName || data.name) || "Client",
    serviceName:
      safeString(data.serviceName || data.activeWork || data.workName) ||
      "Client work",
    priceLabel: safeString(data.priceLabel || data.paymentPriceLabel),
    amountCents: Number(data.amountCents || data.paymentAmountCents || 0),
    currency: safeString(data.currency || data.paymentCurrency) || "usd",
    interval: safeString(data.interval || data.paymentInterval) || "month",
    paymentStatus:
      safeString(data.paymentStatus || data.status || data.stripeStatus) ||
      "unpaid",
    status: safeString(data.status) || "active",
    active: data.active !== false,
    archived: data.archived === true,
    deleted: isDeletedLikeRecord(data),

    createdAt: (data.createdAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    updatedAt: (data.updatedAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    sentAt: (data.sentAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    dateSent: (data.dateSent ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    paidAt: (data.paidAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    datePaid: (data.datePaid ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    dueAt: (data.dueAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
  };
}

function normalizeClientWorkDraftPaymentPage(
  docId: string,
  data: Record<string, unknown>
): PaymentPageItem | null {
  if (isDeletedLikeRecord(data)) return null;

  const work = normalizeClientWorkOption({ docId, data });
  const amountCents =
    work.amountCents ||
    Number(data.paymentAmountCents || 0) ||
    Number(data.amountCents || 0);

  if (!Number.isFinite(amountCents) || amountCents <= 0) return null;

  const paymentPageId =
    safeString(data.paymentPageId || data.latestPaymentPageId) ||
    `draft_${work.clientId}_${work.workId}`;

  const priceLabel =
    safeString(data.paymentPriceLabel || data.priceLabel) || work.priceLabel;

  return {
    id: paymentPageId,
    slug: paymentPageId,
    publicUrl: safeString(data.publicUrl || data.paymentPublicUrl || data.paymentLinkUrl),
    stripePaymentLinkUrl: safeString(data.stripePaymentLinkUrl),

    clientId: work.clientId,
    companyName: work.companyName,
    workId: work.workId,
    clientWorkId: work.workId,

    clientName: work.clientName,
    serviceName: work.serviceName,
    priceLabel,
    amountCents,
    currency:
      safeString(data.paymentCurrency || data.selectedPricingCurrency || work.currency) ||
      "usd",
    interval:
      safeString(data.paymentInterval || data.selectedPricingPeriod || work.interval) ||
      "month",
    paymentStatus:
      safeString(data.paymentStatus) ||
      (safeString(data.publicUrl || data.paymentLinkUrl) ? "unpaid" : "draft"),
    status: safeString(data.status) || "draft",
    active: data.active !== false,
    archived: data.archived === true,
    deleted: isDeletedLikeRecord(data),

    createdAt: (data.createdAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    updatedAt: (data.updatedAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    sentAt: (data.sentAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    dateSent: (data.dateSent ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    paidAt: (data.paidAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    datePaid: (data.datePaid ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
    dueAt: (data.dueAt ?? null) as
      | FirestoreTimestampLike
      | Date
      | string
      | number
      | null,
  };
}

function mergePaymentPagesWithClientWorkDrafts({
  paymentPages,
  clientWorkDraftPages,
}: {
  paymentPages: PaymentPageItem[];
  clientWorkDraftPages: PaymentPageItem[];
}) {
  const merged = new Map<string, PaymentPageItem>();

  const visiblePaymentPages = paymentPages.filter(
    (page) => !isDeletedPaymentPage(page)
  );

  const visibleClientWorkDraftPages = clientWorkDraftPages.filter(
    (page) => !isDeletedPaymentPage(page)
  );

  for (const page of visiblePaymentPages) {
    merged.set(makePaymentMergeKey(page), page);
  }

  for (const draft of visibleClientWorkDraftPages) {
    const key = makePaymentMergeKey(draft);
    const existing = merged.get(key);

    if (!existing) {
      merged.set(key, draft);
      continue;
    }

    const draftUpdatedAt = toDateMs(draft.updatedAt || draft.createdAt);
    const existingUpdatedAt = toDateMs(existing.updatedAt || existing.createdAt);

    if (draftUpdatedAt >= existingUpdatedAt) {
      merged.set(key, {
        ...existing,
        clientId: draft.clientId || existing.clientId,
        companyName: draft.companyName || existing.companyName,
        workId: draft.workId || existing.workId,
        clientWorkId: draft.clientWorkId || existing.clientWorkId,
        clientName: draft.clientName || existing.clientName,
        serviceName: draft.serviceName || existing.serviceName,
        amountCents: draft.amountCents || existing.amountCents,
        priceLabel: draft.priceLabel || existing.priceLabel,
        currency: draft.currency || existing.currency,
        interval: draft.interval || existing.interval,
        updatedAt: draft.updatedAt || existing.updatedAt,
        active: draft.active !== false && existing.active !== false,
        archived: draft.archived === true || existing.archived === true,
        deleted: draft.deleted === true || existing.deleted === true,
        paymentStatus: existing.publicUrl
          ? existing.paymentStatus || "unpaid"
          : draft.paymentStatus || existing.paymentStatus || "draft",
        status: existing.publicUrl
          ? existing.status || "active"
          : draft.status || existing.status || "draft",
      });
    } else if (!existing.companyName && draft.companyName) {
      merged.set(key, {
        ...existing,
        companyName: draft.companyName,
        clientName: existing.clientName || draft.clientName,
        serviceName: existing.serviceName || draft.serviceName,
      });
    }
  }

  return Array.from(merged.values())
    .filter((page) => !isDeletedPaymentPage(page))
    .sort((a, b) => {
      const bTime = toDateMs(b.updatedAt || b.createdAt || b.sentAt);
      const aTime = toDateMs(a.updatedAt || a.createdAt || a.sentAt);

      if (bTime !== aTime) return bTime - aTime;

      return safeString(a.clientName).localeCompare(safeString(b.clientName));
    });
}


async function postAuthed<TResponse>(
  user: User,
  endpointUrl: string,
  body: Record<string, unknown> = {}
): Promise<TResponse> {
  const idToken = await user.getIdToken();

  const response = await fetch(endpointUrl, {
    method: "POST",
    mode: "cors",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });

  const rawText = await response.text();
  let data: any = null;

  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(
      data?.error || data?.message || rawText || "Request failed."
    );
  }

  return data as TResponse;
}

function IconPlus() {
  return (
    <svg width={14} height={14} fill="none" viewBox="0 0 16 16">
      <path
        d="M8 3v10M3 8h10"
        stroke="currentColor"
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ProjectScopeLoader() {
  return (
    <div className="flex h-full min-h-0 w-full items-center justify-center overflow-hidden rounded-[18px] border border-[#e7e4dc] bg-white shadow-[0_1px_0_rgba(0,0,0,0.04),0_18px_60px_rgba(0,0,0,0.045)]">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-black/10 border-t-black/40" />
    </div>
  );
}

function SecondaryButton({
  children,
  onClick,
  disabled,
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
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function PrimaryButton({
  children,
  disabled,
  submitting,
  onClick,
}: {
  children: React.ReactNode;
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
          key={submitting ? "submitting" : "idle"}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? <>Creating…</> : children}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function ModalIcon({ children }: { children: ReactNode }) {
  return (
    <div
      className="h-10 w-12 rounded-full border flex items-center justify-center mx-auto"
      style={{
        borderColor: BANTICO_BRAND_SOFT,
        color: BANTICO_BRAND,
      }}
    >
      {children}
    </div>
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

function SyncStripeLinksButton({
  onClick,
  disabled,
  loading,
}: {
  onClick: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || loading}
      className="inline-flex h-8 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-white px-3 text-[12px] font-medium text-zinc-700 transition hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {loading ? "Syncing…" : "Sync Stripe links"}
    </button>
  );
}

function PlusButton({
  onClick,
  title = "Create payment link",
}: {
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      style={{
        width: 32,
        height: 32,
        border: "1px solid rgba(0,0,0,0.08)",
        background: "white",
        borderRadius: 9999,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        color: "var(--fg-4)",
        boxShadow:
          "0px 1px 1px rgba(0,0,0,0.08), 0px 0px 0px 1px rgba(0,0,0,0.05)",
        flexShrink: 0,
        padding: 0,
      }}
    >
      <IconPlus />
    </button>
  );
}

function SlidingFilterGroup({
  active,
  onChange,
}: {
  active: PaymentFilter;
  onChange: (value: PaymentFilter) => void;
}) {
  const tabs: { id: PaymentFilter; label: string; icon: ReactNode }[] = [
    {
      id: "all",
      label: "All",
      icon: <CreditCard className="h-3.5 w-3.5" />,
    },
    {
      id: "paid",
      label: "Paid",
      icon: <CheckCircle2 className="h-3.5 w-3.5" />,
    },
    {
      id: "unpaid",
      label: "Unpaid",
      icon: <Clock3 className="h-3.5 w-3.5" />,
    },
    {
      id: "overdue",
      label: "Overdue",
      icon: <AlertCircle className="h-3.5 w-3.5" />,
    },
  ];

  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIdx = tabs.findIndex((tab) => tab.id === active);
  const [pill, setPill] = useState({ width: 32, left: 1 });

  useEffect(() => {
    const el = tabRefs.current[activeIdx];

    if (!el) return;

    setPill({ width: el.offsetWidth, left: el.offsetLeft });
  }, [activeIdx]);

  return (
    <div
      style={{
        position: "relative",
        display: "flex",
        alignItems: "center",
        background: "rgba(0,0,0,0.04)",
        borderRadius: 9999,
        padding: 1,
        gap: 1,
        height: 32,
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 1,
          height: 30,
          width: pill.width,
          left: pill.left,
          background: "white",
          borderRadius: 9999,
          boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
          transition:
            "left 0.2s cubic-bezier(0.4,0,0.2,1), width 0.2s cubic-bezier(0.4,0,0.2,1)",
          pointerEvents: "none",
          zIndex: 0,
        }}
      />

      {tabs.map((tab, index) => (
        <button
          key={tab.id}
          ref={(el) => {
            tabRefs.current[index] = el;
          }}
          type="button"
          title={tab.label}
          onClick={() => onChange(tab.id)}
          style={{
            position: "relative",
            zIndex: 1,
            width: 32,
            height: 30,
            border: "none",
            background: "transparent",
            borderRadius: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            cursor: "pointer",
            color: active === tab.id ? "var(--fg-4)" : "var(--fg-2)",
            transition: "color 0.15s",
            padding: 0,
            flexShrink: 0,
          }}
        >
          {tab.icon}
        </button>
      ))}
    </div>
  );
}

function StripeConnectModal({
  open,
  canEdit,
  user,
  resetKey,
  status,
  onClose,
  onConnected,
}: StripeConnectModalProps) {
  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");
  const [wizardDirection] = useState(1);
  const [submittingStripe, setSubmittingStripe] = useState(false);
  const [syncingStripe, setSyncingStripe] = useState(false);
  const [stripeError, setStripeError] = useState("");
  const [dismissedForResetKey, setDismissedForResetKey] = useState<
    number | null
  >(null);

  const modalVisible = open && dismissedForResetKey !== resetKey;
  const previousOpenRef = useRef(open);

  useEffect(() => {
    if (!open) {
      setDismissedForResetKey(null);
    }

    if (open && !previousOpenRef.current) {
      setDismissedForResetKey(null);
    }

    previousOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setDismissedForResetKey(null);
  }, [resetKey]);

  const requestClose = useCallback(() => {
    setStripeError("");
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

  useLayoutEffect(() => {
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
    stripeError,
    submittingStripe,
    syncingStripe,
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
    stripeError,
    submittingStripe,
    syncingStripe,
    measureModalHeight,
  ]);

  async function handleConnectStripe() {
    setStripeError("");

    if (!canEdit) {
      setStripeError("Only workspace members can connect Stripe.");
      return;
    }

    if (!user) {
      setStripeError("Please sign in first to connect Stripe.");
      return;
    }

    setSubmittingStripe(true);

    try {
      const result = await postAuthed<{ url?: string }>(
        user,
        CREATE_STRIPE_CONNECT_ONBOARDING_LINK_URL,
        {}
      );

      if (!result?.url) {
        throw new Error("Stripe did not return an onboarding URL.");
      }

      window.location.href = result.url;
    } catch (error) {
      console.warn("Failed to start Stripe Connect onboarding:", error);
      setStripeError(
        error instanceof Error ? error.message : "Failed to connect Stripe."
      );
    } finally {
      setSubmittingStripe(false);
    }
  }

  async function handleRefreshStatus() {
    setStripeError("");

    if (!user) {
      setStripeError("Please sign in first to refresh Stripe status.");
      return;
    }

    setSyncingStripe(true);

    try {
      await postAuthed(user, SYNC_STRIPE_CONNECT_STATUS_URL, {});
      onConnected?.();
    } catch (error) {
      console.warn("Failed to refresh Stripe Connect status:", error);
      setStripeError(
        error instanceof Error
          ? error.message
          : "Failed to refresh Stripe status."
      );
    } finally {
      setSyncingStripe(false);
    }
  }

  const hasStartedStripe = Boolean(status?.accountId);

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {modalVisible ? (
        <motion.div
          key="stripe-connect-overlay"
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
            transition={CARD_HEIGHT_TRANSITION}
            style={{ transformOrigin: "center" }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div
                  ref={bodyContentRef}
                  className="flex flex-col items-center gap-2.5 px-5 pt-6 pb-5 text-center sm:px-7 sm:pt-7 sm:pb-6"
                >
                  <AnimatePresence
                    mode="wait"
                    custom={wizardDirection}
                    initial={false}
                    onExitComplete={measureModalHeight}
                  >
                    <motion.div
                      key="stripe-connect-header"
                      custom={wizardDirection}
                      variants={CONTENT_VARIANTS}
                      initial="enter"
                      animate="center"
                      exit="exit"
                      transition={CONTENT_TRANSITION}
                      className="flex flex-col items-center gap-2.5"
                    >
                      <ModalIcon>
                        <CreditCard className="h-4 w-4" />
                      </ModalIcon>

                      <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                        Connect Stripe to create payment pages
                      </h2>

                      <p className="text-[#666666] max-w-xs text-center font-light">
                        Connect your own Stripe account so clients can pay you
                        directly from Bantico payment pages.
                      </p>

                      <div className="w-full pt-1">
                        <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                          <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                            <div className="flex items-center gap-2 w-full px-2.5 h-11 bg-white text-left border-b border-zinc-100 last:border-none">
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full text-zinc-500">
                                <CreditCard className="h-4 w-4" />
                              </span>

                              <span className="flex-1 font-medium text-sm text-zinc-900">
                                Payments go to your Stripe account
                              </span>

                              <span className="text-xs text-zinc-300">
                                Required
                              </span>
                            </div>

                            <div className="px-3.5 py-2.5 text-left text-[12px] leading-[16px] text-zinc-400">
                              Bantico only creates the client payment page. The
                              payment button opens Stripe, and the money goes
                              directly to the connected freelancer account.
                            </div>
                          </div>
                        </div>
                      </div>

                      {hasStartedStripe ? (
                        <button
                          type="button"
                          onClick={() => {
                            void handleRefreshStatus();
                          }}
                          disabled={syncingStripe}
                          className="mt-1 flex h-9 w-full items-center justify-between rounded-[10px] border border-zinc-200 bg-white px-3 text-left text-[12px] text-zinc-500 transition-colors hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          <span className="truncate">
                            {syncingStripe
                              ? "Checking Stripe status…"
                              : "Already connected? Refresh status"}
                          </span>
                          <ExternalLink className="h-3.5 w-3.5 text-zinc-400" />
                        </button>
                      ) : null}
                    </motion.div>
                  </AnimatePresence>
                </div>
              </div>

              <div
                ref={footerRef}
                className="w-full shrink-0 flex flex-col gap-4 px-5 py-5 items-center border-t border-zinc-100 bg-white sm:px-7"
              >
                {stripeError ? (
                  <div className="w-full flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>{stripeError}</div>
                  </div>
                ) : null}

                <div className="w-full">
                  <motion.div
                    layout
                    transition={LAYOUT_TRANSITION}
                    className="flex w-full items-center gap-3"
                  >
                    {hasStartedStripe ? (
                      <motion.div
                        key="later-button"
                        layout
                        initial={{ width: 0, opacity: 0 }}
                        animate={{ width: "50%", opacity: 1 }}
                        exit={{ width: 0, opacity: 0 }}
                        transition={{ duration: 0.12, ease: "linear" }}
                        className="overflow-hidden"
                      >
                        <SecondaryButton onClick={requestClose}>
                          Later
                        </SecondaryButton>
                      </motion.div>
                    ) : null}

                    <motion.div
                      layout
                      transition={LAYOUT_TRANSITION}
                      className="flex-1"
                    >
                      <PrimaryButton
                        submitting={submittingStripe}
                        onClick={() => {
                          void handleConnectStripe();
                        }}
                        disabled={!canEdit || submittingStripe}
                      >
                        <Plus className="h-4 w-4" />
                        Connect Stripe
                      </PrimaryButton>
                    </motion.div>
                  </motion.div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function formatPaymentIntervalLabel(interval: PaymentBillingInterval) {
  if (interval === "month") return "Monthly";
  if (interval === "year") return "Yearly";
  return "One-time";
}

function formatCheckoutOptionsSummary({
  automaticTaxEnabled,
  collectCustomerName,
  collectBusinessName,
  collectBillingAddress,
  requirePhoneNumber,
  limitPaymentsEnabled,
  paymentLimit,
}: {
  automaticTaxEnabled: boolean;
  collectCustomerName: boolean;
  collectBusinessName: boolean;
  collectBillingAddress: boolean;
  requirePhoneNumber: boolean;
  limitPaymentsEnabled: boolean;
  paymentLimit: number;
}) {
  const parts: string[] = [];

  if (automaticTaxEnabled) parts.push("Tax");
  if (collectCustomerName) parts.push("Name");
  if (collectBusinessName) parts.push("Business");
  if (collectBillingAddress) parts.push("Address");
  if (requirePhoneNumber) parts.push("Phone");
  if (limitPaymentsEnabled) {
    parts.push(`Limit ${paymentLimit > 0 ? paymentLimit : 1}`);
  }

  return parts.length > 0 ? parts.join(" · ") : "Default";
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onChange(!checked)}
      className="flex h-11 w-full items-center gap-2 bg-white px-3 text-left transition-colors hover:bg-zinc-50 border-b border-zinc-100 last:border-none"
    >
      <span className="flex-1 text-sm font-medium text-zinc-900">{label}</span>
      <span
        className={[
          "text-xs font-medium",
          checked ? "text-[#4F3BF4]" : "text-zinc-300",
        ].join(" ")}
      >
        {checked ? "On" : "Off"}
      </span>
    </button>
  );
}

function RowButton({
  icon,
  label,
  value,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex items-center gap-2 w-full px-2.5 h-11 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100 last:border-none disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full text-zinc-500">
        {icon}
      </span>

      <span className="flex-1 font-medium text-sm text-zinc-900">{label}</span>

      {value ? (
        <span className="max-w-[150px] truncate text-xs text-zinc-400">
          {value}
        </span>
      ) : (
        <span className="text-xs text-zinc-300">Select</span>
      )}

      <ChevronRight className="size-4 text-zinc-400" />
    </button>
  );
}

function SearchInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <div className="relative">
      <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">
        <SearchIcon />
      </div>

      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
      />
    </div>
  );
}

function PickerRow({
  selected,
  icon,
  title,
  subtitle,
  onClick,
}: {
  selected?: boolean;
  icon: ReactNode;
  title: string;
  subtitle?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-11 w-full items-center gap-2 bg-white px-3 text-left transition-colors hover:bg-zinc-50 border-b border-zinc-100 last:border-none"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full text-zinc-500">
        {icon}
      </span>

      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-zinc-900">
          {title}
        </span>

        {subtitle ? (
          <span className="block truncate text-[11px] font-normal text-zinc-400">
            {subtitle}
          </span>
        ) : null}
      </span>

      {selected ? <CheckIcon /> : <Plus className="size-4 text-zinc-400" />}
    </button>
  );
}

function CreatePaymentLinkModal({
  open,
  canEdit,
  user,
  ownerUidForReads,
  currentProjectId,
  resetKey,
  stripeConnected,
  onClose,
  onCreated,
  onConnectStripe,
}: CreatePaymentLinkModalProps) {
  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");
  const [view, setView] = useState<CreatePaymentLinkView>("main");
  const [direction, setDirection] = useState(1);
  const [dismissedForResetKey, setDismissedForResetKey] = useState<
    number | null
  >(null);

  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [projectSearch, setProjectSearch] = useState("");
  const [selectedProjectId, setSelectedProjectId] = useState("");

  const [clientWorks, setClientWorks] = useState<ClientWorkOption[]>([]);
  const [clientWorksLoaded, setClientWorksLoaded] = useState(false);
  const [workSearch, setWorkSearch] = useState("");
  const [selectedClientWorkId, setSelectedClientWorkId] = useState("");

  const [note, setNote] = useState("We'll start once payment is received.");
  const [billingInterval, setBillingInterval] =
    useState<PaymentBillingInterval>("one_time");
  const [amountInput, setAmountInput] = useState("");
  const [currencyInput, setCurrencyInput] = useState("usd");
  const [currencySearch, setCurrencySearch] = useState("");
  const [dueDateInput, setDueDateInput] = useState("");
  const [lastSyncedWorkIdForPrice, setLastSyncedWorkIdForPrice] =
    useState("");
  const [automaticTaxEnabled, setAutomaticTaxEnabled] = useState(false);
  const [collectCustomerName, setCollectCustomerName] = useState(false);
  const [collectBusinessName, setCollectBusinessName] = useState(false);
  const [collectBillingAddress, setCollectBillingAddress] = useState(false);
  const [requirePhoneNumber, setRequirePhoneNumber] = useState(false);
  const [limitPaymentsEnabled, setLimitPaymentsEnabled] = useState(false);
  const [paymentLimit, setPaymentLimit] = useState("1");
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState("");

  const modalVisible = open && dismissedForResetKey !== resetKey;
  const previousOpenRef = useRef(open);

  useEffect(() => {
    if (!open) {
      setDismissedForResetKey(null);
    }

    if (open && !previousOpenRef.current) {
      setDismissedForResetKey(null);
    }

    previousOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setDismissedForResetKey(null);
  }, [resetKey]);

  const requestClose = useCallback(() => {
    setModalError("");
    setDismissedForResetKey(resetKey);
    onClose();
  }, [onClose, resetKey]);

  const selectedProject = useMemo(() => {
    return findSelectedProject(projects, selectedProjectId);
  }, [projects, selectedProjectId]);

  const visibleProjects = useMemo(() => {
    const search = projectSearch.trim().toLowerCase();

    if (!search) return projects;

    return projects.filter((project) =>
      [project.label, project.id, ...project.aliasIds]
        .filter(Boolean)
        .some((part) => part.toLowerCase().includes(search))
    );
  }, [projectSearch, projects]);

  const visibleClientWorks = useMemo(() => {
    const search = workSearch.trim().toLowerCase();

    if (!search) return clientWorks;

    return clientWorks.filter((work) =>
      [
        work.clientName,
        work.companyName,
        work.serviceName,
        work.priceLabel,
        work.currency,
      ]
        .filter(Boolean)
        .some((part) => part.toLowerCase().includes(search))
    );
  }, [clientWorks, workSearch]);

  const selectedClientWork = useMemo(() => {
    return (
      visibleClientWorks.find((work) => work.id === selectedClientWorkId) ||
      clientWorks.find((work) => work.id === selectedClientWorkId) ||
      null
    );
  }, [clientWorks, selectedClientWorkId, visibleClientWorks]);

  const selectedAmountCents = useMemo(() => parseMoneyToCents(amountInput), [amountInput]);

  const selectedCurrency = useMemo(() => {
    return (
      safeString(currencyInput).toLowerCase() ||
      safeString(selectedClientWork?.currency).toLowerCase() ||
      "usd"
    );
  }, [currencyInput, selectedClientWork?.currency]);

  const selectedCurrencyMeta = useMemo(() => {
    const normalized = selectedCurrency.toUpperCase();

    return (
      PAYMENT_CURRENCIES.find((currency) => currency.code === normalized) ||
      PAYMENT_CURRENCIES[0]
    );
  }, [selectedCurrency]);

  const filteredPaymentCurrencies = useMemo(() => {
    const search = currencySearch.trim().toLowerCase();

    if (!search) return PAYMENT_CURRENCIES;

    return PAYMENT_CURRENCIES.filter(
      (currency) =>
        currency.code.toLowerCase().includes(search) ||
        currency.name.toLowerCase().includes(search)
    );
  }, [currencySearch]);

  const selectedPriceLabel = useMemo(() => {
    if (selectedAmountCents <= 0) return "Set price";
    return formatBanticoCurrency(
      selectedAmountCents,
      selectedCurrency || "usd",
      billingInterval
    );
  }, [billingInterval, selectedAmountCents, selectedCurrency]);

  const selectedDueDateLabel = useMemo(
    () => formatDueDateInputLabel(dueDateInput),
    [dueDateInput]
  );

  const canCreate =
    Boolean(user) &&
    canEdit &&
    stripeConnected &&
    Boolean(selectedClientWork) &&
    selectedAmountCents > 0 &&
    Boolean(dateInputToIso(dueDateInput)) &&
    !submitting;

  const canConnectStripe = Boolean(user) && canEdit && !submitting;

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
    if (!modalVisible) return;

    setView("main");
    setDirection(1);
    setProjectSearch("");
    setWorkSearch("");
    setCurrencySearch("");
    setSelectedProjectId(currentProjectId || "");
    setSelectedClientWorkId("");
    setNote("We'll start once payment is received.");
    setBillingInterval("one_time");
    setAmountInput("");
    setCurrencyInput("usd");
    setDueDateInput(getDefaultDueDateInput());
    setLastSyncedWorkIdForPrice("");
    setAutomaticTaxEnabled(false);
    setCollectCustomerName(false);
    setCollectBusinessName(false);
    setCollectBillingAddress(false);
    setRequirePhoneNumber(false);
    setLimitPaymentsEnabled(false);
    setPaymentLimit("1");
    setModalError("");
    setSubmitting(false);
    setModalHeight("auto");
  }, [currentProjectId, modalVisible, resetKey]);

  useEffect(() => {
    if (!modalVisible || !selectedClientWork) return;
    if (lastSyncedWorkIdForPrice === selectedClientWork.id) return;

    // Do not auto-copy the saved ClientWork price into the Stripe link.
    // The payment link price must be explicitly entered in this modal so
    // old client/project amounts cannot accidentally create the wrong Stripe price.
    setCurrencyInput(selectedClientWork.currency || "usd");
    setLastSyncedWorkIdForPrice(selectedClientWork.id);
  }, [
    lastSyncedWorkIdForPrice,
    modalVisible,
    selectedClientWork,
  ]);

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

  useLayoutEffect(() => {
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
    view,
    modalError,
    submitting,
    projectsLoaded,
    clientWorksLoaded,
    visibleClientWorks.length,
    visibleProjects.length,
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
    view,
    modalError,
    submitting,
    visibleClientWorks.length,
    visibleProjects.length,
    measureModalHeight,
  ]);

  useEffect(() => {
    if (!modalVisible || !ownerUidForReads) {
      setProjects([]);
      setProjectsLoaded(true);
      return;
    }

    setProjectsLoaded(false);

    const projectsRef = collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects"
    );

    const unsubscribe = onSnapshot(
      projectsRef,
      (snapshot) => {
        const rows = snapshot.docs
          .map((projectDoc) => {
            const data = projectDoc.data() as Record<string, unknown>;
            return normalizeProjectOption(projectDoc.id, data);
          })
          .filter((project) => project.active !== false)
          .sort((a, b) => a.label.localeCompare(b.label));

        const hasCurrent = currentProjectId
          ? rows.some((project) =>
              project.aliasIds.includes(cleanId(currentProjectId))
            )
          : true;

        const nextRows =
          currentProjectId && !hasCurrent
            ? [
                normalizeProjectOption(currentProjectId, {
                  id: currentProjectId,
                  projectId: currentProjectId,
                  name: prettyNameFromId(currentProjectId),
                  active: true,
                }),
                ...rows,
              ]
            : rows;

        setProjects(nextRows);
        setProjectsLoaded(true);
      },
      (error) => {
        console.error("[CreatePaymentLinkModal] Projects listener error:", error);

        const fallback = currentProjectId
          ? [
              normalizeProjectOption(currentProjectId, {
                id: currentProjectId,
                projectId: currentProjectId,
                name: prettyNameFromId(currentProjectId),
                active: true,
              }),
            ]
          : [];

        setProjects(fallback);
        setProjectsLoaded(true);
      }
    );

    return () => unsubscribe();
  }, [currentProjectId, modalVisible, ownerUidForReads]);

  useEffect(() => {
    if (!modalVisible || !ownerUidForReads) {
      setClientWorks([]);
      setSelectedClientWorkId("");
      setClientWorksLoaded(true);
      return;
    }

    const projectIdForClients = cleanId(selectedProjectId || currentProjectId);

    if (!projectIdForClients) {
      setClientWorks([]);
      setSelectedClientWorkId("");
      setClientWorksLoaded(true);
      return;
    }

    setClientWorksLoaded(false);

    const clientWorksRef = collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      projectIdForClients,
      "ClientWorks"
    );

    const unsubscribeClientWorks = onSnapshot(
      clientWorksRef,
      (snapshot) => {
        const rows = snapshot.docs
          .map((workDoc) => {
            const data = workDoc.data() as Record<string, unknown>;

            if (isDeletedLikeRecord(data)) return null;

            return normalizeClientWorkOption({
              docId: workDoc.id,
              data,
            });
          })
          .filter((row): row is ClientWorkOption => Boolean(row))
          .filter((row) => {
            return Boolean(
              row.clientName ||
                row.companyName ||
                row.serviceName ||
                row.amountCents > 0
            );
          })
          .sort((a, b) => {
            const nameSort = a.clientName.localeCompare(b.clientName);

            if (nameSort !== 0) return nameSort;

            return a.serviceName.localeCompare(b.serviceName);
          });

        setClientWorks(rows);

        setSelectedClientWorkId((current) => {
          if (current && rows.some((row) => row.id === current)) {
            return current;
          }

          return rows.find((row) => row.amountCents > 0)?.id || rows[0]?.id || "";
        });

        setClientWorksLoaded(true);
      },
      (error) => {
        console.error(
          "[CreatePaymentLinkModal] project ClientWorks listener error:",
          error
        );

        setClientWorks([]);
        setSelectedClientWorkId("");
        setClientWorksLoaded(true);
      }
    );

    return () => unsubscribeClientWorks();
  }, [modalVisible, ownerUidForReads, selectedProjectId, currentProjectId]);

  function goTo(nextView: CreatePaymentLinkView) {
    setModalError("");
    setDirection(nextView === "main" ? -1 : 1);
    setView(nextView);
  }

  async function handleCreatePaymentLink() {
    setModalError("");

    if (!canEdit) {
      setModalError("Clients can view payment links, but cannot create them.");
      return;
    }

    if (!stripeConnected) {
      onConnectStripe();
      return;
    }

    if (!user) {
      setModalError("Please sign in first.");
      return;
    }

    if (!selectedClientWork) {
      setModalError("Choose a client work row first.");
      return;
    }

    if (selectedAmountCents <= 0) {
      setModalError("Set a payment price first.");
      goTo("price");
      return;
    }

    const dueAtIso = dateInputToIso(dueDateInput);

    if (!dueAtIso) {
      setModalError("Set a payment due date first.");
      goTo("due");
      return;
    }

    const finalAmountCents = Math.round(selectedAmountCents);
    const finalCurrency = (selectedCurrency || "usd").toLowerCase();
    const finalPriceLabel = formatBanticoCurrency(
      finalAmountCents,
      finalCurrency,
      billingInterval
    );
    const projectIdForCreate = cleanId(selectedProjectId || currentProjectId);
    const clientIdForCreate = cleanId(selectedClientWork.clientId);
    const workIdForCreate = cleanId(selectedClientWork.workId);

    if (!projectIdForCreate) {
      setModalError("Project row not found.");
      return;
    }

    if (!clientIdForCreate) {
      setModalError("Client row not found.");
      return;
    }

    const rawWork = selectedClientWork.raw || {};
    const clientEmail =
      safeString(rawWork.clientEmail) ||
      safeString(rawWork.email) ||
      safeString(rawWork.customerEmail) ||
      safeString(rawWork.recipientEmail) ||
      safeString(rawWork.toEmail) ||
      safeString(rawWork.leadEmail);

    setSubmitting(true);

    try {
      // Some ClientWorks rows are created without a matching
      // Projects/{projectId}/Clients/{clientId} document. The Stripe function
      // expects that client row to exist, so create/merge a lightweight one first.
      await setDoc(
        doc(
          db,
          "businesses",
          ownerUidForReads,
          "Projects",
          projectIdForCreate,
          "Clients",
          clientIdForCreate
        ),
        {
          id: clientIdForCreate,
          clientId: clientIdForCreate,
          name: selectedClientWork.clientName,
          clientName: selectedClientWork.clientName,
          displayName: selectedClientWork.clientName,
          email: clientEmail,
          clientEmail,
          company: selectedClientWork.companyName,
          companyName: selectedClientWork.companyName,
          activeWork: selectedClientWork.serviceName,
          service: selectedClientWork.serviceName,
          serviceName: selectedClientWork.serviceName,
          ownerUid: ownerUidForReads,
          projectId: projectIdForCreate,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      const result = await postAuthed<{
        id?: string;
        paymentId?: string;
        paymentPageId?: string;
        slug?: string;
        publicUrl?: string;
        stripePaymentLinkUrl?: string;
        stripePaymentLinkId?: string;
        priceLabel?: string;
      }>(user, CREATE_CLIENT_WORK_PAYMENT_PAGE_URL, {
        ownerUid: ownerUidForReads,
        ownerUidForReads,
        workspaceId: ownerUidForReads,
        clientId: clientIdForCreate,
        workId: workIdForCreate,
        clientWorkId: workIdForCreate,
        projectId: projectIdForCreate,

        // Save this as a real unpaid payment so the email automation can find it.
        paymentStatus: "unpaid",
        status: "sent",
        dueAt: dueAtIso,
        dueDate: dueAtIso,
        paymentDueAt: dueAtIso,
        paymentDueDate: dueAtIso,

        // Send the exact manually entered amount in every supported field.
        // This protects the Stripe function from falling back to old saved ClientWork prices.
        amountCents: finalAmountCents,
        paymentAmountCents: finalAmountCents,
        priceCents: finalAmountCents,
        selectedAmountCents: finalAmountCents,
        selectedPriceCents: finalAmountCents,

        currency: finalCurrency,
        paymentCurrency: finalCurrency,
        selectedPriceCurrency: finalCurrency,

        interval: billingInterval,
        billingInterval,
        paymentInterval: billingInterval,

        priceLabel: finalPriceLabel,
        paymentPriceLabel: finalPriceLabel,
        selectedPriceLabel: finalPriceLabel,

        clientName: selectedClientWork.clientName,
        clientEmail,
        email: clientEmail,
        companyName: selectedClientWork.companyName,
        serviceName: selectedClientWork.serviceName,
        service: selectedClientWork.serviceName,
        note,
        automaticTaxEnabled,
        collectCustomerName,
        collectBusinessName,
        collectBillingAddress,
        requirePhoneNumber,
        limitPaymentsEnabled,
        paymentLimit: limitPaymentsEnabled
          ? Math.max(1, Number(paymentLimit || 1))
          : undefined,
      });

      const urlToCopy = result?.stripePaymentLinkUrl || result?.publicUrl;
      const paymentIdForCreate = cleanFirestoreDocId(
        result?.paymentId ||
          result?.paymentPageId ||
          result?.id ||
          result?.slug ||
          `payment_${clientIdForCreate}_${workIdForCreate || Date.now()}`,
        `payment_${Date.now()}`
      );
      const dueAtTimestamp = Timestamp.fromDate(new Date(dueAtIso));

      const paymentPayload = {
        id: paymentIdForCreate,
        paymentId: paymentIdForCreate,
        paymentPageId: paymentIdForCreate,
        ownerUid: ownerUidForReads,
        ownerUidForReads,
        projectId: projectIdForCreate,
        clientId: clientIdForCreate,
        workId: workIdForCreate,
        clientWorkId: workIdForCreate,
        clientName: selectedClientWork.clientName,
        clientEmail,
        email: clientEmail,
        companyName: selectedClientWork.companyName,
        company: selectedClientWork.companyName,
        serviceName: selectedClientWork.serviceName,
        service: selectedClientWork.serviceName,
        amountCents: finalAmountCents,
        paymentAmountCents: finalAmountCents,
        currency: finalCurrency,
        paymentCurrency: finalCurrency,
        interval: billingInterval,
        billingInterval,
        paymentInterval: billingInterval,
        priceLabel: finalPriceLabel,
        paymentPriceLabel: finalPriceLabel,
        paymentStatus: "unpaid",
        status: "sent",
        dueAt: dueAtTimestamp,
        dueDate: dueAtTimestamp,
        paymentDueAt: dueAtTimestamp,
        paymentDueDate: dueAtTimestamp,
        publicUrl: result?.publicUrl || urlToCopy || "",
        paymentUrl: urlToCopy || result?.publicUrl || "",
        checkoutUrl: urlToCopy || result?.publicUrl || "",
        stripePaymentLink: result?.stripePaymentLinkUrl || urlToCopy || "",
        stripePaymentLinkUrl: result?.stripePaymentLinkUrl || urlToCopy || "",
        stripePaymentLinkId: result?.stripePaymentLinkId || "",
        note,
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      };

      // The payments table reads PaymentPages, but the email automation reads
      // real Payments. Mirror the created Stripe link into both paths so the
      // reminder UI and the automation agent can find the same payment.
      await Promise.all([
        setDoc(
          doc(
            db,
            "businesses",
            ownerUidForReads,
            "Projects",
            projectIdForCreate,
            "PaymentPages",
            paymentIdForCreate
          ),
          paymentPayload,
          { merge: true }
        ),
        setDoc(
          doc(
            db,
            "businesses",
            ownerUidForReads,
            "Projects",
            projectIdForCreate,
            "Payments",
            paymentIdForCreate
          ),
          paymentPayload,
          { merge: true }
        ),
        setDoc(
          doc(
            db,
            "businesses",
            ownerUidForReads,
            "Projects",
            projectIdForCreate,
            "Clients",
            clientIdForCreate,
            "Payments",
            paymentIdForCreate
          ),
          paymentPayload,
          { merge: true }
        ),
      ]);

      if (urlToCopy) {
        await navigator.clipboard.writeText(urlToCopy).catch(() => {});
      }

      onCreated(result);
    } catch (error) {
      console.warn("[CreatePaymentLinkModal] create payment link failed:", error);
      setModalError(
        error instanceof Error
          ? error.message
          : "Could not create payment link."
      );
    } finally {
      setSubmitting(false);
    }
  }

  const selectedProjectLabel =
    selectedProject?.label ||
    (selectedProjectId ? prettyNameFromId(selectedProjectId) : "Select project");

  const selectedWorkLabel = selectedClientWork
    ? `${selectedClientWork.clientName} · ${selectedClientWork.serviceName}`
    : "";

  const checkoutOptionsSummary = formatCheckoutOptionsSummary({
    automaticTaxEnabled,
    collectCustomerName,
    collectBusinessName,
    collectBillingAddress,
    requirePhoneNumber,
    limitPaymentsEnabled,
    paymentLimit: Math.max(1, Number(paymentLimit || 1)),
  });

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {modalVisible ? (
        <motion.div
          key="create-payment-overlay"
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
            transition={CARD_HEIGHT_TRANSITION}
            style={{ transformOrigin: "center" }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <button
                type="button"
                onClick={requestClose}
                className="absolute right-5 top-5 z-10 flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition hover:bg-zinc-200"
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
                    custom={direction}
                    initial={false}
                    onExitComplete={measureModalHeight}
                  >
                    {view === "main" ? (
                      <motion.div
                        key="payment-main"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Create payment link
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Select a client work row, set the price, and Bantico
                          creates a clean payment page.
                        </p>

                        <div className="w-full pt-1">
                          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Project"
                                value={selectedProjectLabel}
                                onClick={() => goTo("project")}
                              />

                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Client project"
                                value={selectedWorkLabel}
                                onClick={() => goTo("work")}
                              />

                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Price"
                                value={selectedPriceLabel}
                                onClick={() => goTo("price")}
                                disabled={!selectedClientWork}
                              />

                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Billing"
                                value={formatPaymentIntervalLabel(billingInterval)}
                                onClick={() => goTo("interval")}
                              />

                              <RowButton
                                icon={<CalendarDays className="h-4 w-4" />}
                                label="Due date"
                                value={selectedDueDateLabel}
                                onClick={() => goTo("due")}
                              />

                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Checkout options"
                                value={checkoutOptionsSummary}
                                onClick={() => goTo("checkout")}
                              />

                              <RowButton
                                icon={<CreditCard className="h-4 w-4" />}
                                label="Note"
                                value={note}
                                onClick={() => goTo("note")}
                              />
                            </div>
                          </div>
                        </div>

                        {selectedClientWork ? (
                          <div className="mt-1 w-full rounded-[16px] border border-zinc-200 bg-white px-4 py-3 text-left">
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="truncate text-[13px] font-medium text-zinc-950">
                                  {selectedClientWork.clientName}
                                </div>
                                <div className="mt-0.5 truncate text-[12px] text-zinc-400">
                                  {selectedClientWork.serviceName}
                                </div>
                              </div>

                              <div className="shrink-0 text-right text-[13px] font-medium text-zinc-950">
                                {selectedPriceLabel}
                              </div>
                            </div>
                          </div>
                        ) : null}

                        {!stripeConnected ? (
                          <div className="w-full flex items-start gap-2 rounded-[16px] border border-amber-200 bg-amber-50 px-4 py-3 text-left text-[13px] text-amber-800">
                            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                            <div>
                              Connect Stripe before creating payment links.
                            </div>
                          </div>
                        ) : null}
                      </motion.div>
                    ) : view === "project" ? (
                      <motion.div
                        key="payment-project"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Choose project
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Select the project whose client work rows you want to
                          use.
                        </p>

                        <div className="w-full pt-1">
                          <SearchInput
                            value={projectSearch}
                            onChange={setProjectSearch}
                            placeholder="Search projects"
                          />

                          <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                              <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                                {!projectsLoaded ? (
                                  <div className="flex h-11 items-center gap-2 bg-white px-3 text-sm text-zinc-400">
                                    Loading projects…
                                  </div>
                                ) : visibleProjects.length > 0 ? (
                                  visibleProjects.map((project) => {
                                    const selected =
                                      selectedProject?.id === project.id ||
                                      project.aliasIds.includes(
                                        cleanId(selectedProjectId)
                                      );

                                    return (
                                      <PickerRow
                                        key={project.id}
                                        selected={selected}
                                        icon={<CreditCard className="h-4 w-4" />}
                                        title={project.label}
                                        subtitle={project.id}
                                        onClick={() => {
                                          setSelectedProjectId(project.id);
                                          setSelectedClientWorkId("");
                                          goTo("main");
                                        }}
                                      />
                                    );
                                  })
                                ) : (
                                  <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                                    No project found
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "work" ? (
                      <motion.div
                        key="payment-work"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Choose client project
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Select the client work row. You can edit the payment
                          price before creating the link.
                        </p>

                        <div className="w-full pt-1">
                          <SearchInput
                            value={workSearch}
                            onChange={setWorkSearch}
                            placeholder="Search client projects"
                          />

                          <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                              <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                                {!clientWorksLoaded ? (
                                  <div className="flex h-11 items-center gap-2 bg-white px-3 text-sm text-zinc-400">
                                    Loading client work rows…
                                  </div>
                                ) : visibleClientWorks.length > 0 ? (
                                  visibleClientWorks.map((work) => (
                                    <PickerRow
                                      key={`${work.clientId}-${work.workId}`}
                                      selected={
                                        selectedClientWorkId === work.id
                                      }
                                      icon={<CreditCard className="h-4 w-4" />}
                                      title={work.clientName}
                                      subtitle={`${work.serviceName} · ${
                                        work.priceLabel ||
                                        formatCents(
                                          work.amountCents,
                                          work.currency,
                                          work.interval
                                        )
                                      }`}
                                      onClick={() => {
                                        setSelectedClientWorkId(work.id);
                                        setAmountInput("");
                                        setCurrencyInput(work.currency || "usd");
                                        setLastSyncedWorkIdForPrice(work.id);
                                        goTo("price");
                                      }}
                                    />
                                  ))
                                ) : (
                                  <div className="flex items-center justify-center px-3 py-6 text-center text-sm text-zinc-400">
                                    No client work row found. Add a client work
                                    row first, or choose another project.
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "price" ? (
                      <motion.div
                        key="payment-price"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Set price
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Enter the exact amount your client should pay. Bantico
                          will send this exact price to Stripe.
                        </p>

                        <div className="w-full pt-1">
                          <div className="grid w-full gap-1.5 text-left">
                            <span className="text-sm font-medium text-zinc-500">
                              Amount
                            </span>
                            <input
                              value={amountInput}
                              onChange={(event) =>
                                setAmountInput(event.target.value)
                              }
                              inputMode="decimal"
                              placeholder="150"
                              autoComplete="off"
                              className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => goTo("currency")}
                            className="mt-3 flex h-11 w-full items-center gap-3 rounded-[16px] border border-zinc-200 bg-white px-3 text-left transition hover:bg-zinc-50"
                          >
                            <span className="shrink-0 overflow-hidden rounded-full">
                              <CircleFlag
                                countryCode={selectedCurrencyMeta.countryCode}
                                className="h-[18px] w-[18px]"
                              />
                            </span>

                            <span className="min-w-[34px] text-[13px] font-semibold text-[#3b3b3f]">
                              {selectedCurrencyMeta.code}
                            </span>

                            <span className="flex-1 truncate text-[13px] text-[#98989e]">
                              {selectedCurrencyMeta.name}
                            </span>

                            <ChevronRight className="size-4 shrink-0 text-zinc-400" />
                          </button>

                          <div className="mt-3 rounded-[16px] border border-zinc-200 bg-zinc-50 px-4 py-3 text-left">
                            <div className="text-xs font-medium text-zinc-400">
                              Stripe will charge
                            </div>
                            <div className="mt-1 text-[15px] font-medium text-zinc-950">
                              {selectedPriceLabel}
                            </div>
                            {selectedAmountCents > 0 ? (
                              <div className="mt-1 text-[11px] text-zinc-400">
                                Sent to Stripe as {selectedAmountCents} cents
                              </div>
                            ) : null}
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "currency" ? (
                      <motion.div
                        key="payment-currency"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Choose currency
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Pick the currency Stripe should use for this payment
                          link.
                        </p>

                        <div className="w-full pt-1">
                          <input
                            type="text"
                            value={currencySearch}
                            onChange={(event) =>
                              setCurrencySearch(event.target.value)
                            }
                            placeholder="Search currency"
                            autoComplete="off"
                            autoCorrect="off"
                            spellCheck={false}
                            className="box-border h-9 min-h-[36px] max-h-[36px] w-full appearance-none rounded-[12px] border border-[#4F3BF4] bg-white px-3 py-0 text-[13px] leading-[36px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:bg-[#F5F5F5]"
                          />

                          <div className="mt-3 overflow-hidden rounded-[14px] border-4 border-[#F5F5F5] bg-white">
                            <div className="h-[218px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                              {filteredPaymentCurrencies.length > 0 ? (
                                filteredPaymentCurrencies.map((currency, idx) => {
                                  const isSelected =
                                    selectedCurrency.toUpperCase() === currency.code;

                                  return (
                                    <button
                                      key={currency.code}
                                      type="button"
                                      onClick={() => {
                                        setCurrencyInput(
                                          currency.code.toLowerCase()
                                        );
                                        setCurrencySearch("");
                                        goTo("price");
                                      }}
                                      className={[
                                        "flex w-full items-center gap-3 px-3 py-3 text-left transition hover:bg-[#fafafa]",
                                        idx > 0 ? "border-t border-[#ececef]" : "",
                                      ].join(" ")}
                                    >
                                      <div className="shrink-0 overflow-hidden rounded-full">
                                        <CircleFlag
                                          countryCode={currency.countryCode}
                                          className="h-[18px] w-[18px]"
                                        />
                                      </div>

                                      <span className="min-w-[34px] text-[13px] font-semibold text-[#3b3b3f]">
                                        {currency.code}
                                      </span>

                                      <span className="flex-1 truncate text-[13px] text-[#98989e]">
                                        {currency.name}
                                      </span>

                                      {isSelected ? <CheckIcon /> : null}
                                    </button>
                                  );
                                })
                              ) : (
                                <div className="flex h-full items-center justify-center px-4 text-center text-[13px] text-[#98989e]">
                                  No currencies found
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "due" ? (
                      <motion.div
                        key="payment-due"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CalendarDays className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Payment due date
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Bantico uses this date to decide when reminder emails
                          should send.
                        </p>

                        <div className="w-full pt-1">
                          <label className="grid w-full gap-1.5 text-left">
                            <span className="text-sm font-medium text-zinc-500">
                              Due date
                            </span>
                            <input
                              type="date"
                              value={dueDateInput}
                              onChange={(event) => setDueDateInput(event.target.value)}
                              className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                            />
                          </label>

                          <div className="mt-3 rounded-[16px] border border-zinc-200 bg-zinc-50 px-4 py-3 text-left">
                            <div className="text-xs font-medium text-zinc-400">
                              Reminder test
                            </div>
                            <div className="mt-1 text-[13px] font-medium text-zinc-950">
                              {selectedDueDateLabel}
                            </div>
                            <div className="mt-1 text-[11px] leading-4 text-zinc-400">
                              For a 7 days before due date sequence, this default
                              makes the first reminder ready today.
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "interval" ? (
                      <motion.div
                        key="payment-interval"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Billing interval
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Choose whether this payment link charges once or
                          repeats.
                        </p>

                        <div className="w-full pt-1">
                          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                              {(
                                [
                                  ["one_time", "One-time"],
                                  ["month", "Monthly"],
                                  ["year", "Yearly"],
                                ] as const
                              ).map(([value, label]) => (
                                <PickerRow
                                  key={value}
                                  selected={billingInterval === value}
                                  icon={<CreditCard className="h-4 w-4" />}
                                  title={label}
                                  onClick={() => {
                                    setBillingInterval(value);
                                    goTo("main");
                                  }}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    ) : view === "checkout" ? (
                      <motion.div
                        key="payment-checkout"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Checkout options
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Choose what Stripe should collect on checkout.
                        </p>

                        <div className="w-full pt-1">
                          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                              <ToggleRow
                                label="Automatic tax"
                                checked={automaticTaxEnabled}
                                onChange={setAutomaticTaxEnabled}
                              />
                              <ToggleRow
                                label="Customer name"
                                checked={collectCustomerName}
                                onChange={setCollectCustomerName}
                              />
                              <ToggleRow
                                label="Business name"
                                checked={collectBusinessName}
                                onChange={setCollectBusinessName}
                              />
                              <ToggleRow
                                label="Billing address"
                                checked={collectBillingAddress}
                                onChange={setCollectBillingAddress}
                              />
                              <ToggleRow
                                label="Phone number"
                                checked={requirePhoneNumber}
                                onChange={setRequirePhoneNumber}
                              />
                              <ToggleRow
                                label="Limit completed payments"
                                checked={limitPaymentsEnabled}
                                onChange={setLimitPaymentsEnabled}
                              />
                            </div>
                          </div>

                          {limitPaymentsEnabled ? (
                            <label className="mt-3 grid w-full gap-1.5 text-left">
                              <span className="text-sm font-medium text-zinc-500">
                                Payment limit
                              </span>
                              <input
                                type="number"
                                min={1}
                                value={paymentLimit}
                                onChange={(event) =>
                                  setPaymentLimit(event.target.value)
                                }
                                className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                              />
                            </label>
                          ) : null}
                        </div>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="payment-note"
                        custom={direction}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <ModalIcon>
                          <CreditCard className="h-4 w-4" />
                        </ModalIcon>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Payment note
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          This note appears on the public payment page.
                        </p>

                        <div className="w-full pt-1">
                          <textarea
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            rows={4}
                            className="w-full resize-none rounded-[16px] border border-zinc-200 bg-white px-3.5 py-3 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div
                ref={footerRef}
                className="w-full shrink-0 flex flex-col gap-4 px-5 py-5 items-center border-t border-zinc-100 bg-white sm:px-7"
              >
                {modalError ? (
                  <div className="w-full flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>{modalError}</div>
                  </div>
                ) : null}

                <div className="w-full">
                  <motion.div
                    layout
                    transition={LAYOUT_TRANSITION}
                    className="flex w-full items-center gap-3"
                  >
                    {view !== "main" ? (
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
                          onClick={() => goTo(view === "currency" ? "price" : "main")}
                        >
                          <ArrowLeft className="mr-2 h-4 w-4" />
                          Back
                        </SecondaryButton>
                      </motion.div>
                    ) : (
                      <motion.div
                        key="cancel-button"
                        layout
                        initial={{ width: 0, opacity: 0 }}
                        animate={{ width: "50%", opacity: 1 }}
                        exit={{ width: 0, opacity: 0 }}
                        transition={{ duration: 0.12, ease: "linear" }}
                        className="overflow-hidden"
                      >
                        <SecondaryButton
                          onClick={requestClose}
                          disabled={submitting}
                        >
                          Cancel
                        </SecondaryButton>
                      </motion.div>
                    )}

                    <motion.div
                      layout
                      transition={LAYOUT_TRANSITION}
                      className="flex-1"
                    >
                      {view !== "main" ? (
                        <PrimaryButton
                          onClick={() => goTo("main")}
                          disabled={(view === "price" && selectedAmountCents <= 0) || (view === "due" && !dateInputToIso(dueDateInput))}
                        >
                          {view === "price" ? "Use this price" : "Done"}
                        </PrimaryButton>
                      ) : (
                        <PrimaryButton
                          submitting={submitting}
                          onClick={() => {
                            if (!stripeConnected) {
                              onConnectStripe();
                              return;
                            }

                            void handleCreatePaymentLink();
                          }}
                          disabled={stripeConnected ? !canCreate : !canConnectStripe}
                        >
                          <Plus className="h-4 w-4" />
                          {stripeConnected
                            ? "Create payment link"
                            : "Connect Stripe"}
                        </PrimaryButton>
                      )}
                    </motion.div>
                  </motion.div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function PaymentsEmptyState({
  connected,
  onConnect,
  onCreate,
}: {
  connected: boolean;
  onConnect: () => void;
  onCreate: () => void;
}) {
  return (
    <div className="flex min-h-[280px] items-center justify-center px-6 py-10">
      <div className="flex max-w-[360px] flex-col items-center text-center">
        <ModalIcon>
          <CreditCard className="h-4 w-4" />
        </ModalIcon>

        <h2 className="mt-3 text-xl text-center text-[#181924] leading-tight font-medium text-balance">
          {connected ? "No payment links yet" : "Connect Stripe first"}
        </h2>

        <p className="mt-2 text-[#666666] max-w-xs text-center font-light">
          {connected
            ? "Click the plus button to create a payment link from a client project."
            : "Connect your Stripe account before creating payment pages for client work."}
        </p>

        <button
          type="button"
          onClick={connected ? onCreate : onConnect}
          className="mt-4 select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 bg-[#4F3BF4] text-white active:scale-99 px-5 hover:bg-[#4331D6]"
        >
          {connected ? "Create payment link" : "Connect Stripe"}
        </button>
      </div>
    </div>
  );
}

function PaymentStatusBadge({
  status,
}: {
  status: "Draft" | "Paid" | "Unpaid" | "Overdue";
}) {
  const iconClassName = "h-[11px] w-[11px]";

  return (
    <span
      className={[
        "inline-flex h-6 items-center gap-1.5 rounded-full border border-[var(--fg-4-10)] bg-white pl-1.5 pr-2.5 text-xs font-medium",
        status === "Paid" ? "text-emerald-700" : "",
        status === "Overdue" ? "text-red-600" : "",
        status === "Draft" ? "text-[#4F3BF4]" : "",
        status === "Unpaid" ? "text-[var(--fg-3)]" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <span className="flex h-4 w-4 items-center justify-center rounded-full">
        {status === "Paid" ? (
          <CheckCircle2 className={iconClassName} strokeWidth={2.2} />
        ) : status === "Overdue" ? (
          <AlertCircle className={iconClassName} strokeWidth={2.2} />
        ) : status === "Draft" ? (
          <CreditCard className={iconClassName} strokeWidth={2.2} />
        ) : (
          <Clock3 className={iconClassName} strokeWidth={2.2} />
        )}
      </span>
      <span className="truncate">{status}</span>
    </span>
  );
}

function PaymentLinkRow({
  page,
  index,
  ownerUidForReads,
  currentProjectId,
  canEdit,
}: {
  page: PaymentPageItem;
  index: number;
  ownerUidForReads: string;
  currentProjectId: string;
  canEdit: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const status = getPaymentDisplayStatus(page);
  const dateDue = page.dueAt;
  const dateSent =
    status === "Draft" ? null : page.sentAt || page.dateSent || page.createdAt;
  const datePaid = page.paidAt || page.datePaid;
  const companyDisplayName = getPaymentCompanyName(page);
  const paymentUrl = safeString(page.stripePaymentLinkUrl || page.publicUrl);
  const hasPaymentUrl = Boolean(paymentUrl);

  async function handleCopyPaymentLink() {
    if (!paymentUrl) return;

    try {
      await navigator.clipboard.writeText(paymentUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      window.location.href = `mailto:?subject=${encodeURIComponent(
        `Payment link for ${page.serviceName}`
      )}&body=${encodeURIComponent(paymentUrl)}`;
    }
  }

  return (
    <tr className="client-work-row group h-12 border-b border-zinc-100 text-sm transition-none">
      <td
        className="sticky left-0 z-40 h-12 border-r border-zinc-100 bg-white px-0 text-center text-[12px] font-medium tabular-nums text-zinc-400"
        style={{
          position: "sticky",
          left: 0,
          width: 56,
          minWidth: 56,
          backgroundColor: "#FFFFFF",
        }}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="relative flex h-full w-full items-center justify-center">
          <span className="absolute inset-0 flex items-center justify-center tabular-nums opacity-100 transition-opacity duration-100 group-hover:opacity-0">
            {index + 1}
          </span>

          <div
            className="absolute inset-0 flex items-center justify-center gap-1 opacity-0 transition-opacity duration-100 group-hover:opacity-100"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
          >
            <span className="grid h-4 w-4 place-items-center rounded-[4px] border border-zinc-200 bg-white" aria-hidden="true" />

            <DeletePaymentButton
              ownerUidForReads={ownerUidForReads}
              projectId={currentProjectId}
              clientId={page.clientId || null}
              workId={page.workId || page.clientWorkId || null}
              paymentPageId={page.id || page.slug || null}
              stripePaymentLinkId={page.stripePaymentLinkId || null}
              clientName={page.clientName || null}
              workName={page.serviceName || null}
              disabled={!canEdit}
              className="h-6 w-6 bg-transparent text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            />
          </div>
        </div>
      </td>

      <td className="h-12 border-r border-zinc-100 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <ClientBoringAvatar name={page.clientName || companyDisplayName || "Client"} size={18} />

          <div className="min-w-0">
            <div className="truncate text-[14px] font-medium text-zinc-900">
              {page.clientName || "Client"}
            </div>
          </div>
        </div>
      </td>

      <td className="h-12 border-r border-zinc-100 px-3">
        <div className="flex min-w-0 items-center gap-2">
          <CompanyLogo companyName={companyDisplayName} size={18} />

          <div className="min-w-0">
            <div className="truncate text-[14px] font-medium text-zinc-900">
              {companyDisplayName}
            </div>
          </div>
        </div>
      </td>

      <td className="h-12 truncate border-r border-zinc-100 px-3 text-[13px] font-medium text-zinc-900">
        {formatAmount(page)}
      </td>

      <td className="h-12 border-r border-zinc-100 px-3">
        <PaymentStatusBadge status={status} />
      </td>

      <td className="h-12 border-r border-zinc-100 px-3 text-[13px] text-zinc-500">
        {formatDate(dateDue)}
      </td>

      <td className="h-12 border-r border-zinc-100 px-3 text-[13px] text-zinc-500">
        {formatDate(dateSent)}
      </td>

      <td className="h-12 border-r border-zinc-100 px-3 text-[13px] text-zinc-500">
        {formatDate(datePaid)}
      </td>

      <td className="h-12 border-r border-zinc-100 px-3">
        <div className="flex items-center justify-end gap-2">
          {hasPaymentUrl ? (
            <a
              href={paymentUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                event.stopPropagation();
              }}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500 transition hover:bg-zinc-200"
              aria-label="Open payment page"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          ) : null}

          <button
            type="button"
            disabled={!hasPaymentUrl}
            onClick={(event) => {
              event.stopPropagation();

              if (hasPaymentUrl) {
                void handleCopyPaymentLink();
              }
            }}
            className="inline-flex h-8 items-center justify-center rounded-full bg-zinc-100 px-3 text-[12px] font-medium text-zinc-700 transition hover:bg-zinc-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {hasPaymentUrl ? (copied ? "Copied" : "Copy link") : "No link"}
          </button>
        </div>
      </td>

    </tr>
  );
}

function PaymentLinksTable({
  connected,
  paymentPages,
  filter,
  searchQuery,
  ownerUidForReads,
  currentProjectId,
  canEdit,
  syncingStripeLinks,
  syncStripeLinksError,
  syncStripeLinksMessage,
  onFilterChange,
  onSearchQueryChange,
  onConnect,
  onCreate,
  onSyncStripeLinks,
}: {
  connected: boolean;
  paymentPages: PaymentPageItem[];
  filter: PaymentFilter;
  searchQuery: string;
  ownerUidForReads: string;
  currentProjectId: string;
  canEdit: boolean;
  syncingStripeLinks?: boolean;
  syncStripeLinksError?: string;
  syncStripeLinksMessage?: string;
  onFilterChange: (value: PaymentFilter) => void;
  onSearchQueryChange: (value: string) => void;
  onConnect: () => void;
  onCreate: () => void;
  onSyncStripeLinks: () => void;
}) {
  const tableMinWidth = 1300;

  return (
    <main
      data-page-scroll
      className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-24 pt-4 sm:px-6 lg:px-8 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className="flex w-full flex-1 flex-col gap-0 pb-32 pt-0">
        {syncStripeLinksError ? (
          <div className="mb-3 flex items-start gap-2 rounded-[12px] border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{syncStripeLinksError}</div>
          </div>
        ) : null}

        {syncStripeLinksMessage ? (
          <div className="mb-3 flex items-start gap-2 rounded-[12px] border border-emerald-200 bg-emerald-50 px-3 py-2 text-[13px] text-emerald-700">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div>{syncStripeLinksMessage}</div>
          </div>
        ) : null}

        <div className="mt-0 flex h-12 w-full items-center justify-between gap-4 border-b border-zinc-100">
          <div className="relative w-full md:max-w-[340px]">
            <Search
              size={14}
              className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
            />

            <input
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              placeholder="Search payments..."
              className="h-8 w-full rounded-[8px] bg-[var(--bg-2)] px-3 pl-8 text-sm font-medium text-[var(--fg-4)] outline-none transition-all placeholder:text-[var(--fg-1)] focus:ring-2 focus:ring-[var(--brand-ring)]"
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <SlidingFilterGroup active={filter} onChange={onFilterChange} />
            <SyncStripeLinksButton
              onClick={onSyncStripeLinks}
              loading={syncingStripeLinks}
            />
            <PlusButton onClick={onCreate} />
          </div>
        </div>

        <div className="w-full px-0 pt-0">
          <div className="campaign-table-scroll w-full overflow-x-auto overflow-y-visible bg-white pb-3">
            <table
              className="w-full table-fixed border-collapse text-left"
              style={{ minWidth: tableMinWidth }}
            >
              <colgroup>
                <col style={{ width: 56 }} />
                <col style={{ width: 220 }} />
                <col style={{ width: 220 }} />
                <col style={{ width: 130 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 140 }} />
                <col style={{ width: 155 }} />
              </colgroup>

              <thead>
                <tr className="border-b border-zinc-100 bg-white">
                  <th
                    className="sticky left-0 z-50 h-10 border-r border-zinc-100 bg-white px-0 text-center text-[11px] font-medium text-zinc-400"
                    style={{
                      position: "sticky",
                      left: 0,
                      width: 56,
                      minWidth: 56,
                    }}
                    aria-label="Payment row controls"
                  >
                    <div className="flex h-full w-full items-center justify-center">
                      <span className="grid h-4 w-4 place-items-center rounded-[4px] border border-zinc-200 bg-white" aria-hidden="true" />
                    </div>
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Key person
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Company
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Amount
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Status
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Date due
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Date sent
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-left text-[12px] font-medium text-[var(--fg-2)]">
                    Date paid
                  </th>
                  <th className="h-10 border-r border-zinc-100 px-3 text-right text-[12px] font-medium text-[var(--fg-2)]">
                    Quick action
                  </th>
                </tr>
              </thead>

              <tbody>
                {paymentPages.length > 0 ? (
                  paymentPages.map((page, index) => (
                    <PaymentLinkRow
                      key={page.id}
                      page={page}
                      index={index}
                      ownerUidForReads={ownerUidForReads}
                      currentProjectId={currentProjectId}
                      canEdit={canEdit}
                    />
                  ))
                ) : (
                  <tr>
                    <td colSpan={9} className="h-[280px] border-b border-zinc-100">
                      <PaymentsEmptyState
                        connected={connected}
                        onConnect={onConnect}
                        onCreate={onCreate}
                      />
                    </td>
                  </tr>
                )}
              </tbody>

              {paymentPages.length > 0 ? (
                <tfoot>
                  <tr className="h-10 border-b border-zinc-100 text-sm text-zinc-400">
                    <td
                      className="sticky left-0 z-40 border-r border-zinc-100 bg-white px-0 text-center"
                      style={{
                        position: "sticky",
                        left: 0,
                        width: 56,
                        minWidth: 56,
                        backgroundColor: "#FFFFFF",
                      }}
                    />
                    <td colSpan={8} className="px-3">
                      {paymentPages.length} count
                    </td>
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      </div>
    </main>
  );
}

export default function PaymentsClient() {
  useEffect(() => {
    initFlowbite();
  }, []);

  const searchParams = useSearchParams();
  const stripeReturnKey =
    searchParams.get("stripe") === "return"
      ? searchParams.get("state") || "stripe-return"
      : "";

  const {
    ownerUidForReads: scopeOwnerUidForReads,
    workspaceId: scopeWorkspaceId,
    businessId: scopeBusinessId,
    projectIdForReads: scopeProjectIdForReads,
    projectId: scopeProjectId,
    role: scopeRole,
    accessScope: scopeAccessScope,
    loading: scopeLoading,
    isReady: scopeReady,
  } = useBanticoScope();

  const ownerUidForReads =
    safeString(scopeOwnerUidForReads) ||
    safeString(scopeBusinessId) ||
    safeString(scopeWorkspaceId);

  const workspaceIdForReads =
    safeString(scopeWorkspaceId) ||
    safeString(scopeBusinessId) ||
    ownerUidForReads;

  const currentProjectId =
    safeString(scopeProjectIdForReads) || safeString(scopeProjectId);

  const role = normalizeWorkspaceRole(scopeRole);
  const accessScope = normalizeAccessScope(scopeAccessScope);
  const canEdit = role !== "client";

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [stripeConnect, setStripeConnect] = useState<StripeConnectDoc | null>(
    null
  );
  const [stripeLoaded, setStripeLoaded] = useState(false);

  const [paymentPages, setPaymentPages] = useState<PaymentPageItem[]>([]);
  const [paymentPagesLoaded, setPaymentPagesLoaded] = useState(false);


  const [connectModalOpen, setConnectModalOpen] = useState(false);
  const [connectModalSessionKey, setConnectModalSessionKey] = useState(0);

  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createModalSessionKey, setCreateModalSessionKey] = useState(0);

  const [syncingStripeLinks, setSyncingStripeLinks] = useState(false);
  const [syncStripeLinksError, setSyncStripeLinksError] = useState("");
  const [syncStripeLinksMessage, setSyncStripeLinksMessage] = useState("");

  const [filter, setFilter] = useState<PaymentFilter>("all");
  const [paymentSearchQuery, setPaymentSearchQuery] = useState("");

  const lastReadableScopeRef = useRef("");

  const readableScopeKey = `${ownerUidForReads || "no-owner"}:${
    currentProjectId || "no-project"
  }`;

  const hasReadableScope = Boolean(
    user && scopeReady && ownerUidForReads && currentProjectId
  );

  const hasEverHadReadableScope = Boolean(lastReadableScopeRef.current);

  const stripeConnected = Boolean(
    stripeConnect?.accountId && stripeConnect?.chargesEnabled === true
  );

  const stripeAccountLinked = Boolean(stripeConnect?.accountId);

  const visibleMergedPaymentPages = useMemo(() => {
    return paymentPages.filter((page) => !isDeletedPaymentPage(page));
  }, [paymentPages]);

  const filteredPaymentPages = useMemo(() => {
    const search = paymentSearchQuery.trim().toLowerCase();

    return visibleMergedPaymentPages.filter((page) => {
      const status = getPaymentDisplayStatus(page);

      if (filter === "paid" && status !== "Paid") return false;
      if (filter === "unpaid" && status !== "Unpaid") return false;
      if (filter === "overdue" && status !== "Overdue") return false;

      if (!search) return true;

      return [
        page.clientName,
        page.companyName,
        page.serviceName,
        page.priceLabel,
        page.publicUrl,
        page.stripePaymentLinkUrl,
        formatAmount(page),
        status,
        formatDate(page.dueAt),
      ]
        .map((value) => safeString(value).toLowerCase())
        .some((value) => value.includes(search));
    });
  }, [filter, paymentSearchQuery, visibleMergedPaymentPages]);

  const showConnectModal = Boolean(
    canEdit && hasReadableScope && connectModalOpen
  );

  const showCreateModal = Boolean(canEdit && hasReadableScope && createModalOpen);

  const openConnectModal = useCallback(() => {
    if (!canEdit) return;

    setConnectModalSessionKey((current) => current + 1);
    setConnectModalOpen(true);
  }, [canEdit]);

  const closeConnectModal = useCallback(() => {
    setConnectModalOpen(false);
  }, []);

  const openCreatePaymentModal = useCallback(() => {
    if (!canEdit) return;

    if (!stripeConnected) {
      openConnectModal();
      return;
    }

    setCreateModalSessionKey((current) => current + 1);
    setCreateModalOpen(true);
  }, [canEdit, openConnectModal, stripeConnected]);

  const closeCreatePaymentModal = useCallback(() => {
    setCreateModalOpen(false);
  }, []);

  const handleSyncStripePaymentLinks = useCallback(async () => {
    setSyncStripeLinksError("");
    setSyncStripeLinksMessage("");

    if (!canEdit) {
      setSyncStripeLinksError("Clients can view payment links, but cannot sync them.");
      return;
    }

    if (!stripeAccountLinked) {
      openConnectModal();
      return;
    }

    if (!user) {
      setSyncStripeLinksError("Please sign in first.");
      return;
    }

    if (!ownerUidForReads || !currentProjectId) {
      setSyncStripeLinksError("Select a workspace and project first.");
      return;
    }

    setSyncingStripeLinks(true);

    try {
      const result = await postAuthed<{
        ok?: boolean;
        importedCount?: number;
        updatedCount?: number;
        syncedCount?: number;
        count?: number;
        paymentLinksCount?: number;
        errorCount?: number;
        errors?: Array<{ paymentLinkId?: string; message?: string }>;
      }>(user, SYNC_STRIPE_PAYMENT_LINKS_URL, {
        ownerUidForReads,
        projectId: currentProjectId,
      });

      const importedCount = Number(result?.importedCount || 0);
      const updatedCount = Number(result?.updatedCount || 0);
      const syncedCount = Number(
        result?.syncedCount || result?.count || result?.paymentLinksCount || 0
      );
      const totalTouched = importedCount + updatedCount || syncedCount;
      const errorCount = Number(result?.errorCount || 0);

      if (errorCount > 0) {
        setSyncStripeLinksError(
          `${errorCount} Stripe payment link${errorCount === 1 ? "" : "s"} could not be synced.`
        );
      }

      if (totalTouched > 0) {
        setSyncStripeLinksMessage(
          `Synced ${totalTouched} Stripe payment link${totalTouched === 1 ? "" : "s"}.`
        );
      } else if (!errorCount) {
        setSyncStripeLinksMessage(
          "Stripe sync finished. No payment links were found in this connected account."
        );
      }
    } catch (error) {
      console.warn("[PaymentsClient] sync Stripe payment links failed:", error);
      setSyncStripeLinksMessage("");
      setSyncStripeLinksError(
        error instanceof Error
          ? error.message
          : "Could not sync Stripe payment links."
      );
    } finally {
      setSyncingStripeLinks(false);
    }
  }, [
    canEdit,
    currentProjectId,
    openConnectModal,
    ownerUidForReads,
    stripeAccountLinked,
    user,
  ]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!hasReadableScope) return;

    lastReadableScopeRef.current = readableScopeKey;

    persistPaymentsScope({
      ownerUidForReads,
      workspaceIdForReads,
      projectIdForReads: currentProjectId,
    });
  }, [
    currentProjectId,
    hasReadableScope,
    ownerUidForReads,
    readableScopeKey,
    workspaceIdForReads,
  ]);

  useEffect(() => {
    if (!authReady) return;

    if (!user) {
      setStripeConnect(null);
      setStripeLoaded(true);
      setPaymentPages([]);
      setPaymentPagesLoaded(true);
      setConnectModalOpen(false);
      setCreateModalOpen(false);
    }
  }, [authReady, user]);

  useEffect(() => {
    if (!hasReadableScope) return;

    setStripeLoaded(false);

    const stripeRef = doc(
      db,
      "businesses",
      ownerUidForReads,
      "integrations",
      "stripeConnect"
    );

    const unsubscribe = onSnapshot(
      stripeRef,
      (snap) => {
        setStripeConnect(
          snap.exists() ? (snap.data() as StripeConnectDoc) : null
        );
        setStripeLoaded(true);
      },
      (error) => {
        console.error("[PaymentsClient] Stripe Connect listener error:", error);
        setStripeConnect(null);
        setStripeLoaded(true);
      }
    );

    return () => unsubscribe();
  }, [hasReadableScope, ownerUidForReads]);

  useEffect(() => {
    if (!stripeReturnKey || !user) return;

    let alive = true;

    async function syncAfterReturn() {
      try {
        await postAuthed(user as User, SYNC_STRIPE_CONNECT_STATUS_URL, {});
      } catch (error) {
        console.warn("[PaymentsClient] Stripe return sync failed:", error);
      } finally {
        if (alive) {
          setConnectModalOpen(false);
        }
      }
    }

    void syncAfterReturn();

    return () => {
      alive = false;
    };
  }, [stripeReturnKey, user]);

  useEffect(() => {
    if (!hasReadableScope || !ownerUidForReads || !currentProjectId) {
      setPaymentPages([]);
      setPaymentPagesLoaded(true);
      return;
    }

    setPaymentPagesLoaded(false);

    const projectPaymentPagesRef = collection(
      db,
      "businesses",
      ownerUidForReads,
      "Projects",
      currentProjectId,
      "PaymentPages"
    );

    const unsubscribe = onSnapshot(
      projectPaymentPagesRef,
      (snap) => {
        const rows = snap.docs
          .map((paymentDoc) =>
            normalizePaymentPageDoc(
              paymentDoc.id,
              paymentDoc.data() as Record<string, unknown>
            )
          )
          .filter((page) => !isDeletedPaymentPage(page))
          .sort((a, b) => {
            return (
              toDateMs(b.updatedAt || b.createdAt || b.sentAt) -
              toDateMs(a.updatedAt || a.createdAt || a.sentAt)
            );
          });

        setPaymentPages(rows);
        setPaymentPagesLoaded(true);
      },
      (error) => {
        console.error(
          "[PaymentsClient] project payment pages listener error:",
          error
        );
        setPaymentPages([]);
        setPaymentPagesLoaded(true);
      }
    );

    return () => unsubscribe();
  }, [hasReadableScope, ownerUidForReads, currentProjectId]);

  const shouldShowInitialLoader =
    !hasEverHadReadableScope &&
    (!authReady ||
      scopeLoading ||
      !scopeReady ||
      (Boolean(user) && !hasReadableScope));

  if (shouldShowInitialLoader) {
    return <ProjectScopeLoader />;
  }

  if (!user && authReady) {
    return <ProjectScopeLoader />;
  }

  const pageReady = Boolean(hasReadableScope);

  return (
    <div
      className={[
        "bantico-campaigns-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px]  bg-white text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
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
          ["--brand" as any]: "#4f3bf4",
          ["--brand-soft" as any]: "#e8e5ff",
          ["--brand-ring" as any]: "#c9c2ff",
        } as React.CSSProperties
      }
    >
      <style>{`
        .bantico-campaigns-shell {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-campaigns-shell::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .bantico-campaigns-shell .hide-scrollbar,
        .bantico-campaigns-shell .campaign-table-scroll,
        .bantico-campaigns-shell .campaign-leads-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-campaigns-shell .hide-scrollbar::-webkit-scrollbar,
        .bantico-campaigns-shell .campaign-table-scroll::-webkit-scrollbar,
        .bantico-campaigns-shell .campaign-leads-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .campaign-table-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .campaign-table-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .campaign-table-scroll th.sticky,
        .campaign-table-scroll td.sticky {
          background-clip: padding-box;
        }

        .campaign-table-scroll thead th.sticky {
          background-color: #ffffff;
        }

        .campaign-table-scroll tbody td.sticky {
          background-color: #ffffff;
        }

        .payment-row-action-button {
          height: 22px !important;
          width: 22px !important;
          border-radius: 6px !important;
          background: transparent !important;
          color: #a1a1aa !important;
          box-shadow: none !important;
        }

        .payment-row-action-button:hover,
        .payment-row-action-button[data-open="true"] {
          background: rgba(0, 0, 0, 0.06) !important;
          color: #52525b !important;
        }

        .client-work-row:not(.client-work-row-selected):hover > td {
          background-color: var(--bg-a1);
        }

        .client-work-row:not(.client-work-row-selected):hover > td.sticky {
          background-color: var(--bg-a1) !important;
        }
      `}</style>

      <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
        {pageReady ? (
          <>
            <StripeConnectModal
              key={`stripe-connect-${readableScopeKey}-${connectModalSessionKey}`}
              open={showConnectModal}
              canEdit={canEdit}
              user={user}
              resetKey={connectModalSessionKey}
              status={stripeConnect}
              onClose={closeConnectModal}
              onConnected={() => {
                setConnectModalOpen(false);
                setConnectModalSessionKey((current) => current + 1);
              }}
            />

            <CreatePaymentLinkModal
              key={`create-payment-${readableScopeKey}-${createModalSessionKey}`}
              open={showCreateModal}
              canEdit={canEdit}
              user={user}
              ownerUidForReads={ownerUidForReads}
              currentProjectId={currentProjectId}
              resetKey={createModalSessionKey}
              stripeConnected={stripeConnected}
              onClose={closeCreatePaymentModal}
              onConnectStripe={openConnectModal}
              onCreated={() => {
                setCreateModalOpen(false);
                setCreateModalSessionKey((current) => current + 1);
              }}
            />

            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#F7F7F7] px-5 sm:px-6 lg:px-8">
                <button
                  type="button"
                  className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-[#f5f4f1]"
                >
                  <CreditCard className="h-4 w-4 text-[#202020]" strokeWidth={2.1} />
                </button>

                <div className="min-w-0">
                  <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
                    Payments
                  </h1>
                  <p className="mt-0.5 text-[13px] leading-4 text-[#6f6b66]">
                    {paymentPagesLoaded ? `${filteredPaymentPages.length} payment pages` : " "}
                  </p>
                </div>
              </header>

              {!stripeLoaded || !paymentPagesLoaded ? (
                <ProjectScopeLoader />
              ) : (
                <PaymentLinksTable
                  connected={stripeConnected}
                  paymentPages={filteredPaymentPages}
                  filter={filter}
                  searchQuery={paymentSearchQuery}
                  ownerUidForReads={ownerUidForReads}
                  currentProjectId={currentProjectId}
                  canEdit={canEdit}
                  syncingStripeLinks={syncingStripeLinks}
                  syncStripeLinksError={syncStripeLinksError}
                  syncStripeLinksMessage={syncStripeLinksMessage}
                  onFilterChange={setFilter}
                  onSearchQueryChange={setPaymentSearchQuery}
                  onConnect={openConnectModal}
                  onCreate={openCreatePaymentModal}
                  onSyncStripeLinks={() => {
                    void handleSyncStripePaymentLinks();
                  }}
                />
              )}
            </div>
          </>
        ) : (
          <ProjectScopeLoader />
        )}
      </div>
    </div>
  );
}