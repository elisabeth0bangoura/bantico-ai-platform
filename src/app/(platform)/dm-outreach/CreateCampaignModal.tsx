"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useRouter } from "next/navigation";
import { AlignHorizontalJustifyStart, AlertCircle } from "lucide-react";
import type { User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  writeBatch,
} from "firebase/firestore";
import { getApp } from "firebase/app";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import { db } from "@/lib/firebaseClient";

export type CampaignAudienceType = "open" | "targeted";

export type CampaignWizardStep =
  | "intro"
  | "name"
  | "details";

type MetadataField = "content" | "term" | null;

export type CampaignEventType = "core" | "custom";

export type CampaignEventItem = {
  id: string;
  type: CampaignEventType;
  eventName: string;
  label: string;
  description?: string;
};

type CampaignLeadOption = {
  id: string;
  redditUsername: string;
  displayName: string;
  avatarUrl: string;
  platform: "reddit" | "linkedin" | "x" | "";
  matchScore: number;
  whyTheyMatch: string;
  signal: string;
  campaignId: string;
  outreachStatus: string;
};

type OutreachPlatform = "reddit" | "linkedin" | "x";

type CampaignFlowOption = {
  id: string;
  name: string;
  status: string;
  active: boolean;
  stepsCount: number;
  firstMessageId: string;
};

type CampaignMessageOption = {
  id: string;
  selectionKey: string;
  automationFlowId: string;
  automationFlowName: string;
  name: string;
  body: string;
  type: "outreach" | "conversation";
  context: "post" | "comment" | "reply" | "follow-up";
  platform: OutreachPlatform | "";
  active: boolean;
};

const CAMPAIGN_PLATFORM_LABELS: Record<OutreachPlatform, string> = {
  reddit: "Reddit",
  linkedin: "LinkedIn",
  x: "X",
};

const CAMPAIGN_PLATFORM_LOGOS: Record<OutreachPlatform, string> = {
  reddit: "https://cdn.brandfetch.io/reddit.com/w/64/h/64",
  linkedin: "https://cdn.brandfetch.io/linkedin.com/w/64/h/64",
  x: "https://cdn.brandfetch.io/x.com/w/64/h/64",
};


function readLeadString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readLeadNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}


function normalizeLeadAvatarUrl(value: unknown) {
  const raw = readLeadString(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&");

  if (!raw) return "";
  if (raw.startsWith("//")) return `https:${raw}`;
  if (/^http:\/\//i.test(raw)) return raw.replace(/^http:\/\//i, "https://");
  return raw;
}

function readLeadAvatarUrl(data: Record<string, unknown>) {
  const author =
    data.author &&
    typeof data.author === "object" &&
    !Array.isArray(data.author)
      ? (data.author as Record<string, unknown>)
      : {};

  const directCandidates = [
    data.avatarUrl,
    data.authorAvatarUrl,
    data.avatar,
    data.profileImage,
    data.profileImageUrl,
    data.profile_image_url,
    data.profilePicture,
    data.profilePictureUrl,
    data.profile_picture_url,
    data.publicPictureUrl,
    data.public_picture_url,
    data.authorPicture,
    data.authorPictureUrl,
    data.iconImg,
    data.icon_img,
    data.snoovatarImg,
    data.snoovatar_img,

    author.avatarUrl,
    author.avatar_url,
    author.profileImageUrl,
    author.profile_image_url,
    author.profilePictureUrl,
    author.profile_picture_url,
    author.picture,
    author.image,
  ];

  for (const candidate of directCandidates) {
    const url = normalizeLeadAvatarUrl(candidate);
    if (url) return url;
  }

  return "";
}

function readLeadPlatform(
  data: Record<string, unknown>
): "reddit" | "linkedin" | "x" | "" {
  const raw = readLeadString(
    data.platform ||
      data.sourcePlatform ||
      data.channel ||
      data.source ||
      data.provider
  ).toLowerCase();

  const sourceUrl = readLeadString(
    data.sourceUrl ||
      data.url ||
      data.profileUrl ||
      data.authorProfileUrl
  ).toLowerCase();

  if (
    raw === "x" ||
    raw === "twitter" ||
    raw.includes("twitter") ||
    raw.includes("x.com") ||
    sourceUrl.includes("x.com/") ||
    sourceUrl.includes("twitter.com/")
  ) {
    return "x";
  }

  if (
    raw === "linkedin" ||
    raw.includes("linkedin") ||
    sourceUrl.includes("linkedin.com/")
  ) {
    return "linkedin";
  }

  if (
    raw === "reddit" ||
    raw.includes("reddit") ||
    sourceUrl.includes("reddit.com/")
  ) {
    return "reddit";
  }

  return "";
}

function normalizeLeadUsername(value: unknown) {
  return readLeadString(value)
    .replace(/^@+/, "")
    .replace(/^u\//i, "")
    .trim();
}

function getXFallbackAvatar(username: string) {
  const normalized = normalizeLeadUsername(username);

  if (!normalized) return "";

  return `https://unavatar.io/x/${encodeURIComponent(
    normalized
  )}?fallback=false`;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function getCampaignLeadAvatar(lead: CampaignLeadOption) {
  if (lead.avatarUrl) return lead.avatarUrl;

  if (lead.platform === "x") {
    return getXFallbackAvatar(lead.redditUsername);
  }

  return getRedditFallbackAvatar(lead.redditUsername);
}

function getCampaignLeadHandle(lead: CampaignLeadOption) {
  if (lead.platform === "x") {
    return `@${normalizeLeadUsername(lead.redditUsername)}`;
  }

  if (lead.platform === "reddit") {
    return `u/${normalizeLeadUsername(lead.redditUsername)}`;
  }

  return lead.displayName || lead.redditUsername;
}

function isLeadAvailableForCampaign(lead: CampaignLeadOption) {
  if (lead.campaignId) return false;

  const status = lead.outreachStatus.toLowerCase();
  return !["sent", "replied", "interested"].includes(status);
}

export type CampaignBaseOption = {
  organisationId: string;
  workspaceId: string;
  name: string;
  email?: string;
  country?: string;
};

type CreateCampaignModalProps = {
  open: boolean;
  hasCampaigns: boolean;
  canEdit: boolean;
  user: User | null;

  organisationId?: string;
  workspaceId?: string;
  workspaceReady?: boolean;

  /**
   * Admin-only base selector.
   * Normal customer mode keeps using organisationId + workspaceId directly.
   */
  allowBaseSelection?: boolean;
  baseOptions?: CampaignBaseOption[];
  initialBaseKey?: string;

  ownerUidForReads?: string;
  workspaceIdForReads?: string;
  currentProjectId?: string;
  role?: string;
  accessScope?: string;
  projectReady?: boolean;
  campaignWebsiteBase?: string;
  appDomain?: string;

  resetKey: number;
  onClose: () => void;
  onCreated: () => void;
};

export const CORE_EVENTS: CampaignEventItem[] = [
  {
    id: "core_pricing_viewed",
    type: "core",
    eventName: "pricing_viewed",
    label: "Pricing viewed",
    description: "Visitor reached your pricing page.",
  },
  {
    id: "core_signup_started",
    type: "core",
    eventName: "signup_started",
    label: "Sign-up started",
    description: "Visitor started creating an account.",
  },
  {
    id: "core_signup_completed",
    type: "core",
    eventName: "signup_completed",
    label: "Sign-up completed",
    description: "Visitor completed sign-up.",
  },
  {
    id: "core_checkout_started",
    type: "core",
    eventName: "checkout_started",
    label: "Checkout started",
    description: "Visitor started checkout.",
  },
  {
    id: "core_payment_completed",
    type: "core",
    eventName: "payment_completed",
    label: "Payment completed",
    description: "Visitor became a paying user.",
  },
  {
    id: "core_demo_booked",
    type: "core",
    eventName: "demo_booked",
    label: "Demo booked",
    description: "Visitor booked a demo or call.",
  },
];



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



const CONTENT_OPTIONS = [
  "founder-post-v1",
  "launch-post",
  "comment-reply",
  "comparison-post",
  "follow-up",
  "dm-script-v1",
  "community-answer",
] as const;

const TERM_OPTIONS = [
  "onboarding",
  "launch-week",
  "first-customers",
  "beta-users",
  "product-feedback",
  "founders",
  "saas-growth",
] as const;

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/https?:\/\//g, "")
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}




function getCampaignAutomationFlowsRef(
  organisationId: string,
  workspaceId: string,
) {
  return collection(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
    "AutomationFlows",
  );
}

function getCampaignAutomationFlowMessagesRef(
  organisationId: string,
  workspaceId: string,
  flowId: string,
) {
  return collection(
    db,
    "Organisation",
    organisationId,
    "WorkSpace",
    workspaceId,
    "AutomationFlows",
    flowId,
    "Messages",
  );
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

export function normalizeEventName(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/https?:\/\//g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_+/g, "_")
    .slice(0, 80);
}

export function eventNameToLabel(value: string) {
  const normalized = normalizeEventName(value);
  if (!normalized) return "";

  return normalized
    .split("_")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function mapCampaignSourceToPlatform(source: string) {
  const normalized = source.trim().toLowerCase();

  if (normalized === "reddit") return "reddit";
  if (normalized === "instagram") return "instagram";
  if (normalized === "linkedin") return "linkedin";
  if (normalized === "tiktok") return "tiktok";
  if (normalized === "youtube") return "youtube";
  if (normalized === "facebook") return "facebook";
  if (normalized === "x") return "twitter";
  if (normalized === "twitter") return "twitter";
  if (normalized === "email") return "email";
  if (normalized === "whatsapp") return "whatsapp";
  if (normalized === "discord") return "discord";
  if (normalized === "slack") return "slack";
  if (normalized === "direct outreach") return "direct_outreach";
  if (normalized === "direct") return "direct";

  return slugify(source) || "other";
}

export function parseCampaignAudienceType(value: unknown): CampaignAudienceType {
  return value === "targeted" || value === "specific_people"
    ? "targeted"
    : "open";
}

export function parseCampaignEvents(value: unknown): CampaignEventItem[] {
  if (!Array.isArray(value)) return [];

  return value
    .map((event: any) => {
      const rawEventName = normalizeEventName(String(event?.eventName || ""));

      if (!rawEventName) return null;

      const rawType = String(event?.type || "").trim();
      const type: CampaignEventType = rawType === "custom" ? "custom" : "core";

      return {
        id: String(event?.id || `${type}_${rawEventName}`),
        type,
        eventName: rawEventName,
        label: String(event?.label || eventNameToLabel(rawEventName)),
        description: String(event?.description || ""),
      } satisfies CampaignEventItem;
    })
    .filter(Boolean) as CampaignEventItem[];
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

function ModalInput(
  props: React.InputHTMLAttributes<HTMLInputElement> & { className?: string }
) {
  const { className = "", ...rest } = props;

  return (
    <input
      {...rest}
      className={`h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-brand focus:ring-1 focus:ring-brand ${className}`}
    />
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
  step,
  disabled,
  submitting,
  onClick,
}: {
  step: CampaignWizardStep;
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
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full bg-brand text-[#000] hover:opacity-90 active:scale-99 px-5 disabled:bg-brand disabled:text-[#000]"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={`${step}-${submitting ? "submitting" : "idle"}`}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? (
            <>Creating…</>
          ) : step === "intro" ? (
            <>
              <svg
                width="16"
                height="16"
                fill="none"
                viewBox="0 0 16 16"
                className="size-4"
              >
                <path
                  d="M8 1V8M8 8V15M8 8H1M8 8H15"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              Create campaign
            </>
          ) : step === "details" ? (
            <>Create</>
          ) : (
            <>Continue</>
          )}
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
      className="size-4 text-brand"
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

function CloseIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M4 4L12 12M12 4L4 12"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MetadataIcon({
  field,
}: {
  field: Exclude<MetadataField, null>;
}) {
  if (field === "content") {
    return (
      <svg
        width="16"
        height="16"
        fill="none"
        viewBox="0 0 16 16"
        className="text-zinc-500"
      >
        <path
          d="M4 3.5H12M4 6.5H12M4 9.5H9.5M3 2H13V14H3V2Z"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M3 4H13M5 8H11M6.5 12H9.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function MetadataLeadingIcon({
  field,
}: {
  field: Exclude<MetadataField, null>;
  value?: string;
}) {
  return <MetadataIcon field={field} />;
}

function MetadataPickerIcon({
  field,
}: {
  field: Exclude<MetadataField, null>;
  value: string;
}) {
  return <MetadataIcon field={field} />;
}

function MetadataRow({
  field,
  label,
  value,
  onClick,
}: {
  field: Exclude<MetadataField, null>;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 w-full px-2.5 h-11 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100 last:border-none"
    >
      <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
        <MetadataLeadingIcon field={field} value={value} />
      </span>

      <span className="flex-1 font-medium text-sm text-zinc-900">{label}</span>

      {value ? (
        <span className="max-w-[120px] truncate text-xs text-zinc-400">
          {value}
        </span>
      ) : (
        <span className="text-xs text-zinc-300">Add</span>
      )}

      <ChevronRightIcon />
    </button>
  );
}

function EventIcon({ type }: { type: CampaignEventType }) {
  if (type === "custom") {
    return (
      <svg
        width="16"
        height="16"
        fill="none"
        viewBox="0 0 16 16"
        className="text-zinc-500"
      >
        <path
          d="M3 4.25C3 3.55964 3.55964 3 4.25 3H11.75C12.4404 3 13 3.55964 13 4.25V11.75C13 12.4404 12.4404 13 11.75 13H4.25C3.55964 13 3 12.4404 3 11.75V4.25Z"
          stroke="currentColor"
          strokeWidth="1.35"
        />
        <path
          d="M5.5 8H10.5M8 5.5V10.5"
          stroke="currentColor"
          strokeWidth="1.35"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="text-zinc-500"
    >
      <path
        d="M8 1.5L9.768 5.732L14.34 6.098L10.858 9.082L11.922 13.542L8 11.15L4.078 13.542L5.142 9.082L1.66 6.098L6.232 5.732L8 1.5Z"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SelectedEventRow({
  event,
  onRemove,
}: {
  event: CampaignEventItem;
  onRemove: () => void;
}) {
  return (
    <div className="flex items-center gap-2 w-full px-2.5 h-11 bg-white border-b border-zinc-100 last:border-none">
      <EventIcon type={event.type} />

      <span className="flex-1 truncate text-sm font-medium text-zinc-900">
        {event.label}
      </span>

      <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] font-medium text-zinc-500">
        {event.type === "core" ? "Core" : "Custom"}
      </span>

      <button
        type="button"
        onClick={onRemove}
        className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-zinc-100 transition-colors"
      >
        <CloseIcon />
      </button>
    </div>
  );
}

function EventOptionRow({
  event,
  selected,
  onClick,
}: {
  event: CampaignEventItem;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex items-center gap-2 w-full px-3 h-12 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100 last:border-none"
    >
      <EventIcon type={event.type} />

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-zinc-900">
          {event.label}
        </span>

        {event.description ? (
          <span className="truncate text-[11px] text-zinc-400">
            {event.description}
          </span>
        ) : (
          <span className="truncate text-[11px] text-zinc-400">
            {event.eventName}
          </span>
        )}
      </span>

      {selected ? <CheckIcon /> : <PlusIcon />}
    </button>
  );
}

export default function CreateCampaignModal({
  open,
  hasCampaigns,
  canEdit,
  user,
  organisationId: organisationIdProp = "",
  workspaceId: workspaceIdProp = "",
  workspaceReady: workspaceReadyProp,
  allowBaseSelection = false,
  baseOptions = [],
  initialBaseKey = "",
  ownerUidForReads: ownerUidForReadsProp = "",
  workspaceIdForReads: workspaceIdForReadsProp = "",
  role: roleProp = "",
  accessScope: accessScopeProp = "",
  projectReady: projectReadyProp,
  campaignWebsiteBase: _campaignWebsiteBaseProp = "",
  appDomain: _appDomainProp = "",
  resetKey,
  onClose,
  onCreated,
}: CreateCampaignModalProps) {
  const router = useRouter();

  const defaultOrganisationId = useMemo(
    () => normalizeWorkspaceId(organisationIdProp),
    [organisationIdProp]
  );

  const defaultWorkspaceId = useMemo(
    () => normalizeWorkspaceId(workspaceIdProp),
    [workspaceIdProp]
  );

  const normalizedBaseOptions = useMemo(
    () =>
      baseOptions
        .map((base) => ({
          ...base,
          organisationId: normalizeWorkspaceId(base.organisationId),
          workspaceId: normalizeWorkspaceId(base.workspaceId),
          name: String(base.name || "").trim() || "Untitled base",
          email: String(base.email || "").trim(),
          country: String(base.country || "").trim(),
        }))
        .filter((base) => base.organisationId && base.workspaceId),
    [baseOptions]
  );

  const defaultBaseKey = useMemo(() => {
    if (initialBaseKey) {
      return initialBaseKey;
    }

    if (defaultOrganisationId && defaultWorkspaceId) {
      return `${defaultOrganisationId}:${defaultWorkspaceId}`;
    }

    return "";
  }, [
    defaultOrganisationId,
    defaultWorkspaceId,
    initialBaseKey,
  ]);

  const [selectedBaseKey, setSelectedBaseKey] =
    useState(defaultBaseKey);
  const [baseSearch, setBaseSearch] =
    useState("");

  useEffect(() => {
    if (!open) return;

    setBaseSearch("");
    setSelectedBaseKey(
      defaultBaseKey
    );
  }, [
    allowBaseSelection,
    defaultBaseKey,
    open,
    resetKey,
  ]);

  const selectedBase = useMemo(
    () =>
      normalizedBaseOptions.find(
        (base) =>
          `${base.organisationId}:${base.workspaceId}` === selectedBaseKey
      ) ?? null,
    [
      normalizedBaseOptions,
      selectedBaseKey,
    ]
  );

  const filteredBaseOptions = useMemo(() => {
    const normalized =
      baseSearch.trim().toLowerCase();

    if (!normalized) {
      return normalizedBaseOptions;
    }

    return normalizedBaseOptions.filter(
      (base) =>
        base.name.toLowerCase().includes(normalized) ||
        String(base.email || "").toLowerCase().includes(normalized) ||
        String(base.country || "").toLowerCase().includes(normalized)
    );
  }, [
    baseSearch,
    normalizedBaseOptions,
  ]);

  const organisationId =
    allowBaseSelection
      ? selectedBase?.organisationId || ""
      : defaultOrganisationId;

  const workspaceId =
    allowBaseSelection
      ? selectedBase?.workspaceId || ""
      : defaultWorkspaceId;

  const role = String(roleProp || "");
  const accessScope = String(accessScopeProp || "workspace");
  const projectReady = Boolean(
    (workspaceReadyProp ?? projectReadyProp ?? true) &&
      user &&
      organisationId &&
      workspaceId
  );

  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");

  const [wizardStep, setWizardStep] = useState<CampaignWizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);

  const [campaignAudienceType] =
    useState<CampaignAudienceType>("targeted");
  const [campaignName, setCampaignName] = useState("");
  const [selectedOutreachPlatform, setSelectedOutreachPlatform] =
    useState<OutreachPlatform>("reddit");
  const campaignSource = CAMPAIGN_PLATFORM_LABELS[selectedOutreachPlatform];
  const campaignMedium = "";
  const [campaignContent, setCampaignContent] = useState("");
  const [campaignTerm, setCampaignTerm] = useState("");
  const [prospects, setProspects] = useState<CampaignLeadOption[]>([]);
  const [selectedLeadIds, setSelectedLeadIds] = useState<Set<string>>(
    () => new Set()
  );
  const [leadSearch, setLeadSearch] = useState("");
  const [leadsLoading, setLeadsLoading] = useState(false);
  const [leadsError, setLeadsError] = useState("");
  const leadSelectionInitializedRef = useRef(false);

  const [campaignFlows, setCampaignFlows] = useState<
    CampaignFlowOption[]
  >([]);
  const [selectedCampaignFlowId, setSelectedCampaignFlowId] =
    useState("");
  const [campaignFlowsLoading, setCampaignFlowsLoading] =
    useState(false);
  const [campaignFlowsError, setCampaignFlowsError] = useState("");

  const [campaignMessages, setCampaignMessages] = useState<
    CampaignMessageOption[]
  >([]);
  const [selectedCampaignMessageId, setSelectedCampaignMessageId] =
    useState("");
  const [campaignMessagesLoading, setCampaignMessagesLoading] =
    useState(false);
  const [campaignMessagesError, setCampaignMessagesError] = useState("");

  // Standalone Message picker = the actual Messaging page/component data.
  // This is intentionally separate from AutomationFlows/*/Messages.
  const [messagingComponentMessages, setMessagingComponentMessages] =
    useState<CampaignMessageOption[]>([]);
  const [
    messagingComponentMessagesLoading,
    setMessagingComponentMessagesLoading,
  ] = useState(false);
  const [
    messagingComponentMessagesError,
    setMessagingComponentMessagesError,
  ] = useState("");

  const [activeMetadataField, setActiveMetadataField] =
    useState<MetadataField>(null);
  const [metadataSearch, setMetadataSearch] = useState("");
  const [metadataDirection, setMetadataDirection] = useState(1);

  const [selectedCampaignEvents, setSelectedCampaignEvents] = useState<
    CampaignEventItem[]
  >([]);
  const [eventSearch, setEventSearch] = useState("");
  const [savingCustomEvent, setSavingCustomEvent] = useState(false);
  const [submittingCampaign, setSubmittingCampaign] = useState(false);
  const [wizardError, setWizardError] = useState("");

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setCampaignName("");
    setSelectedOutreachPlatform("reddit");
    setCampaignContent("");
    setCampaignTerm("");
    setProspects([]);
    setSelectedLeadIds(new Set());
    setLeadSearch("");
    setBaseSearch("");
    setLeadsLoading(false);
    setLeadsError("");
    leadSelectionInitializedRef.current = false;
    setSelectedCampaignFlowId("");
    setSelectedCampaignMessageId("");
    setActiveMetadataField(null);
    setMetadataSearch("");
    setMetadataDirection(1);
    setSelectedCampaignEvents([]);
    setEventSearch("");
    setWizardError("");
    setSubmittingCampaign(false);
    setSavingCustomEvent(false);
    setModalHeight("auto");
  }, []);

  const measureModalHeight = useCallback(() => {
    const body = bodyContentRef.current;
    const footer = footerRef.current;

    if (!body || !footer) return;

    const viewportMaxHeight =
      typeof window !== "undefined"
        ? Math.max(300, window.innerHeight - 28)
        : 760;

    // Keep Campaign setup intentionally shorter so the content
    // starts scrolling around the Message section instead of
    // expanding almost to the full viewport height.
    const detailsMaxHeight =
      typeof window !== "undefined"
        ? Math.max(
            520,
            Math.min(690, window.innerHeight - 72)
          )
        : 690;

    const maxHeight =
      wizardStep === "details"
        ? Math.min(viewportMaxHeight, detailsMaxHeight)
        : viewportMaxHeight;

    const nextHeight = Math.min(
      maxHeight,
      Math.max(
        300,
        Math.ceil(body.scrollHeight + footer.scrollHeight)
      )
    );

    setModalHeight((current) => {
      if (
        typeof current === "number" &&
        Math.abs(current - nextHeight) < 1
      ) {
        return current;
      }

      return nextHeight;
    });
  }, [wizardStep]);

  useEffect(() => {
    if (!open) return;
    resetWizard();
  }, [open, resetKey, resetWizard]);

  useEffect(() => {
    if (!open) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !hasCampaigns) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, hasCampaigns, onClose]);


  useEffect(() => {
    if (!open || !organisationId || !workspaceId) {
      setProspects([]);
      setSelectedLeadIds(new Set());
      setLeadsLoading(false);
      return;
    }

    setLeadsLoading(true);
    setLeadsError("");

    const leadsRef = collection(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "Leads"
    );

    console.debug(
      "[Bantico Campaigns] Loading Leads from:",
      `/Organisation/${organisationId}/WorkSpace/${workspaceId}/Leads`
    );

    return onSnapshot(
      leadsRef,
      (snapshot) => {
        const nextProspects = snapshot.docs
          .map((leadDocument) => {
            const data =
              leadDocument.data() as Record<string, unknown>;

            const platform =
              readLeadPlatform(data);

            const redditUsername =
              normalizeLeadUsername(
                platform === "x"
                  ? data.xUsername ||
                      data.twitterUsername ||
                      data.authorUsername ||
                      data.username ||
                      data.handle ||
                      data.author ||
                      data.redditUsername
                  : data.redditUsername ||
                      data.username ||
                      data.authorUsername ||
                      data.xUsername ||
                      data.twitterUsername
              );

            const displayName =
              readLeadString(data.displayName) ||
              readLeadString(data.name) ||
              readLeadString(data.fullName) ||
              (redditUsername
                ? platform === "x"
                  ? `@${redditUsername}`
                  : platform === "reddit"
                    ? `u/${redditUsername}`
                    : redditUsername
                : platform === "x"
                  ? "X prospect"
                  : "Prospect");

            return {
              id: leadDocument.id,
              redditUsername,
              displayName,
              avatarUrl: readLeadAvatarUrl(data),
              platform,
              matchScore: readLeadNumber(data.matchScore),
              whyTheyMatch: readLeadString(data.whyTheyMatch),
              signal: readLeadString(data.signal),
              campaignId: readLeadString(data.campaignId),
              outreachStatus:
                readLeadString(data.outreachStatus) ||
                "not_started",
            } satisfies CampaignLeadOption;
          })
          .filter((lead) => Boolean(lead.redditUsername))
          .sort(
            (first, second) =>
              second.matchScore - first.matchScore ||
              first.displayName.localeCompare(second.displayName)
          );

        setProspects(nextProspects);
        setLeadsLoading(false);

        if (!leadSelectionInitializedRef.current) {
          setSelectedLeadIds(
            new Set(
              nextProspects
                .filter(
                  (lead) =>
                    lead.platform === selectedOutreachPlatform &&
                    isLeadAvailableForCampaign(lead)
                )
                .map((lead) => lead.id)
            )
          );
          leadSelectionInitializedRef.current = true;
        }
      },
      (error) => {
        console.error("Could not load Leads for campaign:", error);
        setLeadsLoading(false);
        setLeadsError(
          error instanceof Error ? error.message : "Could not load prospects."
        );
      }
    );
  }, [
    open,
    resetKey,
    organisationId,
    workspaceId,
    selectedOutreachPlatform,
  ]);

  useEffect(() => {
    if (!open || !organisationId || !workspaceId) {
      setCampaignFlows([]);
      setSelectedCampaignFlowId("");
      setCampaignFlowsLoading(false);
      setCampaignFlowsError("");
      setCampaignMessages([]);
      setSelectedCampaignMessageId("");
      setCampaignMessagesLoading(false);
      setCampaignMessagesError("");
      return;
    }

    setCampaignFlowsLoading(true);
    setCampaignFlowsError("");
    setCampaignMessagesLoading(true);
    setCampaignMessagesError("");

    const automationFlowsRef =
      getCampaignAutomationFlowsRef(
        organisationId,
        workspaceId,
      );

    console.debug(
      "[Bantico Campaigns] Loading Flows from:",
      `/Organisation/${organisationId}/WorkSpace/${workspaceId}/AutomationFlows`,
    );

    const messageBuckets = new Map<string, CampaignMessageOption[]>();
    const messageUnsubscribes = new Map<string, () => void>();

    const MESSAGE_LIBRARY_FLOW_ID = "message-library";
    const MESSAGE_LIBRARY_LISTENER_KEY = "__message_library__";

    let disposed = false;
    let pendingMessageSnapshots = 0;

    const publishMessages = () => {
      if (disposed) return;

      const nextMessages = Array.from(messageBuckets.values())
        .flat()
        .filter(
          (message) =>
            message.active &&
            Boolean(message.body) &&
            message.type === "outreach"
        )
        .sort((first, second) =>
          first.name.localeCompare(second.name)
        );

      setCampaignMessages(nextMessages);
      setCampaignMessagesLoading(false);
      setCampaignMessagesError("");

      setSelectedCampaignMessageId((current) => {
        if (
          current &&
          nextMessages.some(
            (message) => message.selectionKey === current
          )
        ) {
          return current;
        }

        return "";
      });
    };

    const settleMessageLoading = () => {
      if (disposed) return;

      if (pendingMessageSnapshots <= 0) {
        publishMessages();
      }
    };

    const clearFlowMessageListeners = () => {
      messageUnsubscribes.forEach((unsubscribe, key) => {
        if (key === MESSAGE_LIBRARY_LISTENER_KEY) return;
        unsubscribe();
        messageUnsubscribes.delete(key);
      });

      Array.from(messageBuckets.keys()).forEach((key) => {
        if (key !== MESSAGE_LIBRARY_LISTENER_KEY) {
          messageBuckets.delete(key);
        }
      });
    };

    const clearAllMessageListeners = () => {
      messageUnsubscribes.forEach((unsubscribe) => unsubscribe());
      messageUnsubscribes.clear();
      messageBuckets.clear();
    };

    const mapCampaignMessage = (
      messageDocument: {
        id: string;
        data: () => Record<string, unknown>;
      },
      automationFlowId: string,
      automationFlowName: string,
    ): CampaignMessageOption => {
      const data = messageDocument.data();

      const name =
        readLeadString(data.name) ||
        readLeadString(data.title) ||
        messageDocument.id;

      const body =
        readLeadString(data.body) ||
        readLeadString(data.message) ||
        readLeadString(data.text) ||
        readLeadString(data.content);

      const rawContext =
        readLeadString(data.context).toLowerCase();

      const context:
        | "post"
        | "comment"
        | "reply"
        | "follow-up" =
        rawContext === "comment" ||
        rawContext === "reply" ||
        rawContext === "follow-up"
          ? rawContext
          : "post";

      const rawType =
        readLeadString(data.type).toLowerCase();

      const type: "outreach" | "conversation" =
        rawType === "conversation" ||
        context === "reply" ||
        context === "follow-up"
          ? "conversation"
          : "outreach";

      const status =
        readLeadString(data.status).toLowerCase();

      const rawPlatform =
        readLeadString(
          data.platform ||
            data.channel ||
            data.sourcePlatform
        ).toLowerCase();

      const platform: OutreachPlatform | "" =
        rawPlatform === "x" ||
        rawPlatform === "twitter" ||
        rawPlatform.includes("x.com") ||
        rawPlatform.includes("twitter")
          ? "x"
          : rawPlatform.includes("linkedin")
            ? "linkedin"
            : rawPlatform.includes("reddit")
              ? "reddit"
              : "";

      return {
        id: messageDocument.id,
        selectionKey:
          `${automationFlowId}:${messageDocument.id}`,
        automationFlowId,
        automationFlowName,
        name,
        body,
        type,
        context,
        platform,
        active:
          data.active !== false &&
          status !== "disabled" &&
          status !== "archived" &&
          status !== "deleted",
      } satisfies CampaignMessageOption;
    };

    console.debug(
      "[Bantico Campaigns] Loading messages from:",
      `/Organisation/${organisationId}/WorkSpace/${workspaceId}/AutomationFlows/*/Messages`
    );

    const messageLibraryRef =
      getCampaignAutomationFlowMessagesRef(
        organisationId,
        workspaceId,
        MESSAGE_LIBRARY_FLOW_ID,
      );

    const unsubscribeMessageLibrary = onSnapshot(
      messageLibraryRef,
      (messagesSnapshot) => {
        const libraryMessages =
          messagesSnapshot.docs.map((messageDocument) =>
            mapCampaignMessage(
              messageDocument,
              MESSAGE_LIBRARY_FLOW_ID,
              "Messaging library",
            ),
          );

        messageBuckets.set(
          MESSAGE_LIBRARY_LISTENER_KEY,
          libraryMessages,
        );

        publishMessages();
      },
      (error) => {
        console.error(
          "Could not load reusable Messaging library:",
          error,
        );

        messageBuckets.set(
          MESSAGE_LIBRARY_LISTENER_KEY,
          [],
        );

        publishMessages();
      },
    );

    messageUnsubscribes.set(
      MESSAGE_LIBRARY_LISTENER_KEY,
      unsubscribeMessageLibrary,
    );

    const unsubscribeFlows = onSnapshot(
      automationFlowsRef,
      (flowsSnapshot) => {
        clearFlowMessageListeners();
        pendingMessageSnapshots = flowsSnapshot.docs.length;

        const nextFlows = flowsSnapshot.docs
          .map((flowDocument) => {
            const flowData =
              flowDocument.data() as Record<string, unknown>;

            const status =
              readLeadString(flowData.status).toLowerCase() ||
              (flowData.active === true ? "active" : "draft");

            const selections =
              flowData.messageSelections &&
              typeof flowData.messageSelections === "object" &&
              !Array.isArray(flowData.messageSelections)
                ? (flowData.messageSelections as Record<string, unknown>)
                : {};

            const stepsCount =
              Array.isArray(flowData.steps)
                ? flowData.steps.length
                : 0;

            const legacyOrSeeded =
              flowData.migratedFromLocalStorage === true ||
              flowData.seededStarterFlow === true;

            const hasRealCreatedAt =
              Boolean(flowData.createdAt);

            return {
              id: flowDocument.id,
              name:
                readLeadString(flowData.name) ||
                readLeadString(flowData.title) ||
                flowDocument.id,
              status,
              active:
                flowData.active === true ||
                status === "active",
              stepsCount,
              firstMessageId:
                readLeadString(selections["first-message"]),
              legacyOrSeeded,
              hasRealCreatedAt,
            };
          })
          .filter(
            (flow) =>
              flow.stepsCount > 0 &&
              flow.legacyOrSeeded !== true &&
              flow.hasRealCreatedAt
          )
          .map(
            ({
              legacyOrSeeded: _legacyOrSeeded,
              hasRealCreatedAt: _hasRealCreatedAt,
              ...flow
            }) =>
              flow satisfies CampaignFlowOption
          )
          .sort((first, second) => {
            if (first.active !== second.active) {
              return first.active ? -1 : 1;
            }

            return first.name.localeCompare(second.name);
          });

        console.debug(
          "[Bantico Campaigns] Usable Firebase Flows:",
          nextFlows.map((flow) => ({
            id: flow.id,
            name: flow.name,
            steps: flow.stepsCount,
          })),
        );

        setCampaignFlows(nextFlows);
        setCampaignFlowsLoading(false);
        setCampaignFlowsError("");

        setSelectedCampaignFlowId((current) => {
          if (
            current &&
            nextFlows.some((flow) => flow.id === current)
          ) {
            return current;
          }

          return "";
        });

        if (flowsSnapshot.empty) {
          pendingMessageSnapshots = 0;
          settleMessageLoading();
          return;
        }

        /*
         * IMPORTANT:
         * Messages are stored under each AutomationFlow document:
         *
         * /Organisation/{organisationId}/WorkSpace/{workspaceId}
         * /AutomationFlows/{flowId}/Messages/{messageId}
         *
         * A parent Flow can be hidden from the Flow picker while its
         * Messages remain valid standalone campaign Messages.
         * Therefore Message loading must NOT be gated by nextFlows.
         */
        flowsSnapshot.docs.forEach((flowDocument) => {
          const flowData =
            flowDocument.data() as Record<string, unknown>;

          const automationFlowId = flowDocument.id;

          if (automationFlowId === MESSAGE_LIBRARY_FLOW_ID) {
            pendingMessageSnapshots = Math.max(
              0,
              pendingMessageSnapshots - 1,
            );
            settleMessageLoading();
            return;
          }

          let firstMessageSnapshotPending = true;
          const automationFlowName =
            readLeadString(flowData.name) ||
            readLeadString(flowData.title) ||
            flowDocument.id;

          const messagesRef =
            getCampaignAutomationFlowMessagesRef(
              organisationId,
              workspaceId,
              automationFlowId,
            );

          const unsubscribeMessages = onSnapshot(
            messagesRef,
            (messagesSnapshot) => {
              const nextFlowMessages =
                messagesSnapshot.docs.map((messageDocument) =>
                  mapCampaignMessage(
                    messageDocument,
                    automationFlowId,
                    automationFlowName,
                  ),
                );

              messageBuckets.set(
                automationFlowId,
                nextFlowMessages
              );

              if (firstMessageSnapshotPending) {
                firstMessageSnapshotPending = false;
                pendingMessageSnapshots = Math.max(
                  0,
                  pendingMessageSnapshots - 1,
                );
              }

              settleMessageLoading();
            },
            (error) => {
              console.error(
                `Could not load Messages for AutomationFlow ${automationFlowId}:`,
                error
              );

              messageBuckets.set(automationFlowId, []);

              if (firstMessageSnapshotPending) {
                firstMessageSnapshotPending = false;
                pendingMessageSnapshots = Math.max(
                  0,
                  pendingMessageSnapshots - 1,
                );
              }

              settleMessageLoading();

              setCampaignMessagesError(
                error instanceof Error
                  ? error.message
                  : "Could not load messages."
              );
            }
          );

          messageUnsubscribes.set(
            automationFlowId,
            unsubscribeMessages
          );
        });
      },
      (error) => {
        console.error(
          "Could not load AutomationFlows for campaign Messages:",
          error
        );

        clearAllMessageListeners();
        setCampaignFlows([]);
        setSelectedCampaignFlowId("");
        setCampaignFlowsLoading(false);
        setCampaignFlowsError(
          error instanceof Error
            ? error.message
            : "Could not load flows."
        );
        setCampaignMessages([]);
        setSelectedCampaignMessageId("");
        setCampaignMessagesLoading(false);
        setCampaignMessagesError(
          error instanceof Error
            ? error.message
            : "Could not load messages."
        );
      }
    );

    return () => {
      disposed = true;
      unsubscribeFlows();
      clearAllMessageListeners();
    };
  }, [open, resetKey, organisationId, workspaceId]);

  useEffect(() => {
    if (!open || !organisationId || !workspaceId) {
      setMessagingComponentMessages([]);
      setMessagingComponentMessagesLoading(false);
      setMessagingComponentMessagesError("");
      return;
    }

    setMessagingComponentMessagesLoading(true);
    setMessagingComponentMessagesError("");

    type MessagingCampaignSnapshot = {
      id: string;
      name: string;
      platform: OutreachPlatform | "";
      connectionRequestMessage: string;
      postAcceptanceMessage: string;
    };

    type MessagingLeadSnapshot = {
      id: string;
      campaignId: string;
      platform: OutreachPlatform | "";
      outreachMessage: string;
      connectionRequestMessageSent: string;
      postAcceptanceMessageSent: string;
    };

    type MessagingLibrarySnapshot = {
      id: string;
      name: string;
      body: string;
      platform: OutreachPlatform | "";
      messageKind: string;
      active: boolean;
    };

    let campaignsSnapshot: MessagingCampaignSnapshot[] = [];
    let leadsSnapshot: MessagingLeadSnapshot[] = [];
    let librarySnapshot: MessagingLibrarySnapshot[] = [];

    let campaignsReady = false;
    let leadsReady = false;
    let libraryReady = false;
    let disposed = false;

    const normalizeMessageBody = (value: string) =>
      value.replace(/\s+/g, " ").trim();

    const publishMessagingComponentMessages = () => {
      if (disposed) return;

      const campaignById = new Map(
        campaignsSnapshot.map((campaign) => [
          campaign.id,
          campaign,
        ]),
      );

      const rows = new Map<
        string,
        CampaignMessageOption & {
          sourcePriority: number;
          sentCount: number;
        }
      >();

      const addRow = ({
        id,
        selectionKey,
        name,
        body,
        platform,
        kind,
        sourcePriority,
        sentCount = 0,
      }: {
        id: string;
        selectionKey: string;
        name: string;
        body: string;
        platform: OutreachPlatform | "";
        kind: "request" | "dm" | "outreach";
        sourcePriority: number;
        sentCount?: number;
      }) => {
        const normalizedBody = normalizeMessageBody(body);

        if (!normalizedBody || !platform) return;

        const dedupeKey = [
          platform,
          kind,
          normalizedBody.toLowerCase(),
        ].join("|");

        const context:
          | "post"
          | "comment"
          | "reply"
          | "follow-up" = "post";

        const next = {
          id,
          selectionKey,
          automationFlowId: "messaging-component",
          automationFlowName: "Messaging",
          name: name || "Saved message",
          body: normalizedBody,
          type: "outreach" as const,
          context,
          platform,
          active: true,
          sourcePriority,
          sentCount,
        };

        const current = rows.get(dedupeKey);

        if (
          !current ||
          next.sourcePriority > current.sourcePriority ||
          (
            next.sourcePriority === current.sourcePriority &&
            next.sentCount > current.sentCount
          )
        ) {
          rows.set(dedupeKey, next);
        }
      };

      // 1. Reusable messages explicitly created from Messaging -> Add custom message.
      // Highest priority so the user's chosen message name is preserved.
      librarySnapshot.forEach((message) => {
        if (!message.active) return;

        const rawKind = message.messageKind.toLowerCase();
        const kind:
          | "request"
          | "dm"
          | "outreach" =
          rawKind === "connection_request"
            ? "request"
            : rawKind === "post_acceptance"
              ? "dm"
              : "outreach";

        addRow({
          id: message.id,
          selectionKey: `messaging-library:${message.id}`,
          name: message.name,
          body: message.body,
          platform: message.platform,
          kind,
          sourcePriority: 30,
        });
      });

      // 2. Configured campaign messages that the Messaging component also shows.
      campaignsSnapshot.forEach((campaign) => {
        if (!campaign.platform) return;

        if (campaign.connectionRequestMessage) {
          addRow({
            id: `${campaign.id}:request`,
            selectionKey: `messaging-campaign:${campaign.id}:request`,
            name: campaign.name,
            body: campaign.connectionRequestMessage,
            platform: campaign.platform,
            kind: "request",
            sourcePriority: 20,
          });
        }

        if (campaign.postAcceptanceMessage) {
          addRow({
            id: `${campaign.id}:dm`,
            selectionKey: `messaging-campaign:${campaign.id}:dm`,
            name: campaign.name,
            body: campaign.postAcceptanceMessage,
            platform: campaign.platform,
            kind: "dm",
            sourcePriority: 20,
          });
        }
      });

      // 3. Message bodies already used on leads. This is how Messaging surfaces
      // messages such as an existing Reddit DM opener even when it did not come
      // from the reusable message-library.
      const leadMessageCounts = new Map<string, number>();

      const countLeadMessage = (
        lead: MessagingLeadSnapshot,
        body: string,
        kind: "request" | "dm" | "outreach",
      ) => {
        const campaign = campaignById.get(lead.campaignId);
        const platform =
          lead.platform ||
          campaign?.platform ||
          "";

        const normalizedBody = normalizeMessageBody(body);
        if (!platform || !normalizedBody) return;

        const key = [
          platform,
          kind,
          normalizedBody.toLowerCase(),
        ].join("|");

        leadMessageCounts.set(
          key,
          (leadMessageCounts.get(key) || 0) + 1,
        );

        addRow({
          id: `${lead.id}:${kind}`,
          selectionKey: `messaging-lead:${lead.id}:${kind}`,
          name:
            campaign?.name ||
            "Campaign message",
          body: normalizedBody,
          platform,
          kind,
          sourcePriority: 10,
          sentCount: leadMessageCounts.get(key) || 1,
        });
      };

      leadsSnapshot.forEach((lead) => {
        if (lead.connectionRequestMessageSent) {
          countLeadMessage(
            lead,
            lead.connectionRequestMessageSent,
            "request",
          );
        }

        if (lead.postAcceptanceMessageSent) {
          countLeadMessage(
            lead,
            lead.postAcceptanceMessageSent,
            "dm",
          );
        }

        if (lead.outreachMessage) {
          countLeadMessage(
            lead,
            lead.outreachMessage,
            lead.platform === "linkedin"
              ? "outreach"
              : "dm",
          );
        }
      });

      const nextMessages = Array.from(rows.values())
        .sort(
          (first, second) =>
            second.sentCount - first.sentCount ||
            second.sourcePriority - first.sourcePriority ||
            first.name.localeCompare(second.name),
        )
        .map(
          ({
            sourcePriority: _sourcePriority,
            sentCount: _sentCount,
            ...message
          }) => message,
        );

      setMessagingComponentMessages(nextMessages);

      if (
        campaignsReady &&
        leadsReady &&
        libraryReady
      ) {
        setMessagingComponentMessagesLoading(false);
      }
    };

    const workspaceRef = doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );

    const unsubscribeCampaigns = onSnapshot(
      collection(workspaceRef, "Campaigns"),
      (snapshot) => {
        campaignsSnapshot = snapshot.docs.map((campaignDocument) => {
          const data =
            campaignDocument.data() as Record<string, unknown>;

          return {
            id: campaignDocument.id,
            name:
              readLeadString(
                data.name ||
                  data.campaignName ||
                  data.title,
              ) || "Campaign",
            platform: readLeadPlatform(data),
            connectionRequestMessage:
              readLeadString(
                data.connectionRequestMessage,
              ),
            postAcceptanceMessage:
              readLeadString(
                data.postAcceptanceMessage,
              ),
          };
        });

        campaignsReady = true;
        publishMessagingComponentMessages();
      },
      (error) => {
        console.error(
          "[Bantico Campaigns] Could not load Messaging campaign messages:",
          error,
        );
        campaignsSnapshot = [];
        campaignsReady = true;
        setMessagingComponentMessagesError(
          "Could not load saved Messaging.",
        );
        publishMessagingComponentMessages();
      },
    );

    const unsubscribeLeads = onSnapshot(
      collection(workspaceRef, "Leads"),
      (snapshot) => {
        leadsSnapshot = snapshot.docs.map((leadDocument) => {
          const data =
            leadDocument.data() as Record<string, unknown>;

          return {
            id: leadDocument.id,
            campaignId:
              readLeadString(data.campaignId),
            platform: readLeadPlatform(data),
            outreachMessage:
              readLeadString(data.outreachMessage),
            connectionRequestMessageSent:
              readLeadString(
                data.connectionRequestMessageSent ||
                  data.connectionRequestMessage,
              ),
            postAcceptanceMessageSent:
              readLeadString(
                data.postAcceptanceMessageSent,
              ),
          };
        });

        leadsReady = true;
        publishMessagingComponentMessages();
      },
      (error) => {
        console.error(
          "[Bantico Campaigns] Could not load Messaging lead messages:",
          error,
        );
        leadsSnapshot = [];
        leadsReady = true;
        setMessagingComponentMessagesError(
          "Could not load saved Messaging.",
        );
        publishMessagingComponentMessages();
      },
    );

    const messageLibraryRef = collection(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
      "AutomationFlows",
      "message-library",
      "Messages",
    );

    const unsubscribeLibrary = onSnapshot(
      messageLibraryRef,
      (snapshot) => {
        librarySnapshot = snapshot.docs.map((messageDocument) => {
          const data =
            messageDocument.data() as Record<string, unknown>;

          const status =
            readLeadString(
              data.status,
            ).toLowerCase();

          return {
            id: messageDocument.id,
            name:
              readLeadString(
                data.name ||
                  data.title,
              ) || "Saved message",
            body:
              readLeadString(
                data.body ||
                  data.message ||
                  data.text ||
                  data.content,
              ),
            platform: readLeadPlatform(data),
            messageKind:
              readLeadString(
                data.messageKind,
              ),
            active:
              data.active !== false &&
              status !== "disabled" &&
              status !== "archived" &&
              status !== "deleted",
          };
        });

        libraryReady = true;
        publishMessagingComponentMessages();
      },
      (error) => {
        console.error(
          "[Bantico Campaigns] Could not load Messaging library:",
          error,
        );
        librarySnapshot = [];
        libraryReady = true;
        setMessagingComponentMessagesError(
          "Could not load saved Messaging.",
        );
        publishMessagingComponentMessages();
      },
    );

    return () => {
      disposed = true;
      unsubscribeCampaigns();
      unsubscribeLeads();
      unsubscribeLibrary();
    };
  }, [
    open,
    organisationId,
    workspaceId,
  ]);

  const selectedCampaignFlow = useMemo(
    () =>
      campaignFlows.find(
        (flow) => flow.id === selectedCampaignFlowId
      ) ?? null,
    [campaignFlows, selectedCampaignFlowId]
  );

  // The Message picker shows the same messages the Messaging page shows.
  // We intentionally do NOT hide other-platform templates here. Clicking one
  // switches the campaign channel to that message's platform automatically.
  const visibleCampaignMessages = messagingComponentMessages;

  /*
   * Flow and Message are mutually exclusive campaign choices.
   * A selected Flow owns its own message sequence, while a standalone
   * Message comes directly from the Messaging component/page.
   */
  const selectedCampaignMessage = useMemo(
    () =>
      visibleCampaignMessages.find(
        (message) =>
          message.selectionKey === selectedCampaignMessageId
      ) ?? null,
    [visibleCampaignMessages, selectedCampaignMessageId]
  );

  const selectedFlowFirstMessage = useMemo(() => {
    if (!selectedCampaignFlow) return null;

    const flowMessages = campaignMessages.filter(
      (message) =>
        message.automationFlowId === selectedCampaignFlow.id &&
        (!message.platform || message.platform === selectedOutreachPlatform)
    );

    if (selectedCampaignFlow.firstMessageId) {
      const configured = flowMessages.find(
        (message) =>
          message.id === selectedCampaignFlow.firstMessageId
      );

      if (configured) return configured;
    }

    return flowMessages[0] ?? null;
  }, [
    campaignMessages,
    selectedCampaignFlow,
    selectedOutreachPlatform,
  ]);

  const createFlow = () => {
    router.push("/automation");
  };

  const createMessage = () => {
    router.push("/admin/messaging");
  };

  const effectiveTargetedLeadsValue = selectedLeadIds.size;

  const selectOutreachPlatform = (platform: OutreachPlatform) => {
    if (platform === selectedOutreachPlatform) return;

    setSelectedOutreachPlatform(platform);
    setLeadSearch("");
    setSelectedCampaignFlowId("");
    setSelectedCampaignMessageId("");
    setWizardError("");

    setSelectedLeadIds(
      new Set(
        prospects
          .filter(
            (lead) =>
              lead.platform === platform &&
              isLeadAvailableForCampaign(lead)
          )
          .map((lead) => lead.id)
      )
    );

    leadSelectionInitializedRef.current = true;
  };

  const selectedProspects = useMemo(
    () =>
      prospects.filter(
        (lead) =>
          lead.platform === selectedOutreachPlatform &&
          selectedLeadIds.has(lead.id)
      ),
    [prospects, selectedLeadIds, selectedOutreachPlatform]
  );

  const filteredProspects = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    const platformProspects = prospects.filter(
      (lead) => lead.platform === selectedOutreachPlatform
    );

    if (!q) return platformProspects;

    return platformProspects.filter((lead) =>
      [
        lead.redditUsername,
        lead.displayName,
        lead.whyTheyMatch,
        lead.signal,
      ]
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }, [prospects, leadSearch, selectedOutreachPlatform]);

  const toggleLeadSelection = (lead: CampaignLeadOption) => {
    if (!isLeadAvailableForCampaign(lead)) return;

    setSelectedLeadIds((current) => {
      const next = new Set(current);
      if (next.has(lead.id)) next.delete(lead.id);
      else next.add(lead.id);
      return next;
    });
  };



  const selectedEventNames = useMemo(
    () => new Set(selectedCampaignEvents.map((e) => e.eventName)),
    [selectedCampaignEvents]
  );

  const normalizedEventSearch = useMemo(
    () => normalizeEventName(eventSearch),
    [eventSearch]
  );

  const coreEventNames = useMemo(
    () => new Set(CORE_EVENTS.map((e) => e.eventName)),
    []
  );

  const filteredCoreEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();

    if (!q) return CORE_EVENTS;

    return CORE_EVENTS.filter(
      (e) =>
        e.label.toLowerCase().includes(q) ||
        e.eventName.toLowerCase().includes(q) ||
        String(e.description || "").toLowerCase().includes(q)
    );
  }, [eventSearch]);

  const showCustomEventRow =
    normalizedEventSearch.length > 0 &&
    !coreEventNames.has(normalizedEventSearch);

  const customEventCandidate: CampaignEventItem | null = showCustomEventRow
    ? {
        id: `custom_${normalizedEventSearch}`,
        type: "custom",
        eventName: normalizedEventSearch,
        label: eventNameToLabel(normalizedEventSearch),
        description: normalizedEventSearch,
      }
    : null;

  const canContinueFromIntro =
    !allowBaseSelection ||
    Boolean(selectedBase);

  const canContinueFromName = campaignName.trim().length > 0;

  const canContinueFromDetails = selectedLeadIds.size > 0;

  const canContinueFromEvents = campaignName.trim().length > 0;

  const canCreateCampaign =
    canEdit &&
    canContinueFromEvents &&
    selectedLeadIds.size > 0 &&
    Boolean(selectedCampaignFlow || selectedCampaignMessage) &&
    Boolean(user && organisationId && workspaceId) &&
    projectReady &&
    !submittingCampaign;

  const goToStep = (nextStep: CampaignWizardStep, direction: number) => {
    setWizardError("");
    setWizardDirection(direction);
    setWizardStep(nextStep);
  };

  const getMetadataValue = (field: Exclude<MetadataField, null>) => {
    if (field === "content") return campaignContent;
    return campaignTerm;
  };

  const setMetadataValue = (
    field: Exclude<MetadataField, null>,
    value: string
  ) => {
    if (field === "content") {
      setCampaignContent(value);
      return;
    }

    setCampaignTerm(value);
  };

  const openMetadataField = (field: Exclude<MetadataField, null>) => {
    setMetadataDirection(1);
    setActiveMetadataField(field);
    setMetadataSearch(getMetadataValue(field));
  };

  const closeMetadataField = () => {
    setMetadataDirection(-1);
    setActiveMetadataField(null);
    setMetadataSearch("");
  };


  const toggleCoreEvent = (event: CampaignEventItem) => {
    setSelectedCampaignEvents((prev) => {
      const exists = prev.some((item) => item.eventName === event.eventName);

      if (exists) {
        return prev.filter((item) => item.eventName !== event.eventName);
      }

      return [...prev, event];
    });
  };

  const removeCampaignEvent = (eventName: string) => {
    setSelectedCampaignEvents((prev) =>
      prev.filter((item) => item.eventName !== eventName)
    );
  };

  const addCustomEvent = async () => {
    if (!customEventCandidate || !user) {
      setWizardError("Please sign in first to add a custom event.");
      return;
    }

    if (!canEdit) {
      setWizardError("Clients can view campaign data, but cannot create or edit.");
      return;
    }

    if (!organisationId || !workspaceId) {
      setWizardError("The current Bantico workspace is not available.");
      return;
    }

    const actorUid = user.uid;

    setSavingCustomEvent(true);
    setWizardError("");

    try {
      await setDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "TrackedEvents",
          customEventCandidate.eventName
        ),
        {
          id: customEventCandidate.eventName,
          type: "custom",
          eventName: customEventCandidate.eventName,
          label: customEventCandidate.label,
          description: "",
          source: "campaign_wizard",
          organisationId,
          workspaceId,
          createdByUid: actorUid,
          updatedByUid: actorUid,
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setSelectedCampaignEvents((prev) => {
        const exists = prev.some(
          (item) => item.eventName === customEventCandidate.eventName
        );

        if (exists) return prev;

        return [...prev, customEventCandidate];
      });

      setEventSearch("");
    } catch (error) {
      setWizardError(
        error instanceof Error ? error.message : "Failed to save custom event."
      );
    } finally {
      setSavingCustomEvent(false);
    }
  };

  const effectiveOpenerMessage =
    selectedCampaignFlow
      ? selectedFlowFirstMessage
      : selectedCampaignMessage;

  const handlePrimaryAction = async () => {
    setWizardError("");

    if (!canEdit) {
      setWizardError("Clients can view campaign data, but cannot create or edit.");
      return;
    }

    if (wizardStep === "intro") {
      if (!canContinueFromIntro) {
        setWizardError(
          "Select a customer base before creating the campaign."
        );
        return;
      }

      goToStep("name", 1);
      return;
    }

    if (wizardStep === "name") {
      if (!canContinueFromName) return;
      goToStep("details", 1);
      return;
    }

    if (wizardStep === "details") {
      if (!canContinueFromDetails || !canCreateCampaign) return;
    }

    if (!canCreateCampaign) return;

    if (!user) {
      setWizardError("Please sign in first to create a campaign.");
      return;
    }

    if (!organisationId || !workspaceId) {
      setWizardError("The current Bantico workspace is not available.");
      return;
    }

    if (!selectedCampaignFlow && !selectedCampaignMessage) {
      setWizardError(
        "Select either a flow or a message for this campaign."
      );
      return;
    }

    if (selectedCampaignFlow && !selectedFlowFirstMessage) {
      setWizardError(
        "This flow does not have a first outreach message configured yet."
      );
      return;
    }

    const selectedAudienceType: CampaignAudienceType = "targeted";
    const isTargetedCampaign = true;
    const chosenProspects = selectedProspects;

    if (isTargetedCampaign && chosenProspects.length === 0) {
      setWizardError("Select at least one prospect for this campaign.");
      return;
    }

    setSubmittingCampaign(true);

    try {
      const campaignId = crypto.randomUUID();
      const platform = mapCampaignSourceToPlatform(
        campaignSource.trim() || "Reddit"
      );

      const selectedEventsPayload: CampaignEventItem[] = [];
      const eventNames: string[] = [];

      const campaignRef = doc(
        db,
        "Organisation",
        organisationId,
        "WorkSpace",
        workspaceId,
        "Campaigns",
        campaignId
      );

      await setDoc(
        campaignRef,
        {
          id: campaignId,
          campaignId,
          organisationId,
          workspaceId,
          name: campaignName.trim(),
          description:
            campaignTerm.trim() ||
            campaignContent.trim() ||
            campaignMedium.trim() ||
            `${CAMPAIGN_PLATFORM_LABELS[selectedOutreachPlatform]} customer acquisition campaign`,

          campaignAudienceType: selectedAudienceType,
          campaignScope: isTargetedCampaign ? "specific_people" : "open",
          campaignType: isTargetedCampaign
            ? "targeted_people_campaign"
            : "open_campaign",
          targetingMode: isTargetedCampaign ? "selected_leads" : "open",

          source: campaignSource.trim(),
          sourcePlatform: platform,
          medium: campaignMedium.trim(),
          content: campaignContent.trim(),
          term: campaignTerm.trim(),

          selectionMode:
            selectedCampaignFlow ? "flow" : "message",

          automationFlowId:
            selectedCampaignFlow?.id ||
            effectiveOpenerMessage?.automationFlowId ||
            "",
          automationFlowName:
            selectedCampaignFlow?.name ||
            effectiveOpenerMessage?.automationFlowName ||
            "",
          automationFlowStatus:
            selectedCampaignFlow?.status || "",
          automationFlowStepsCount:
            selectedCampaignFlow?.stepsCount || 0,

          openerMessageId:
            effectiveOpenerMessage?.id || "",
          openerMessageName:
            effectiveOpenerMessage?.name || "",
          openerMessageBody:
            effectiveOpenerMessage?.body || "",
          openerMessageType:
            effectiveOpenerMessage?.type || "outreach",
          openerMessageContext:
            effectiveOpenerMessage?.context || "post",
          openerMessage: effectiveOpenerMessage
            ? {
                id: effectiveOpenerMessage.id,
                automationFlowId:
                  selectedCampaignFlow?.id ||
                  effectiveOpenerMessage.automationFlowId,
                automationFlowName:
                  selectedCampaignFlow?.name ||
                  effectiveOpenerMessage.automationFlowName,
                name: effectiveOpenerMessage.name,
                body: effectiveOpenerMessage.body,
                type: effectiveOpenerMessage.type,
                context: effectiveOpenerMessage.context,
              }
            : null,

          events: selectedEventsPayload,
          eventNames,
          coreEventNames: selectedEventsPayload
            .filter((event) => event.type === "core")
            .map((event) => event.eventName),
          customEventNames: selectedEventsPayload
            .filter((event) => event.type === "custom")
            .map((event) => event.eventName),

          selectedLeadIds: chosenProspects.map((lead) => lead.id),
          targetedLeads: chosenProspects.length,
          leadsFound: chosenProspects.length,
          leads: chosenProspects.length,
          targetsCount: chosenProspects.length,

          sent: 0,
          dmsSent: 0,
          replies: 0,
          interested: 0,
          positiveReplies: 0,
          meetings: 0,

          // Campaign starts immediately. Lead #1 is contacted right after all
          // campaign Lead documents have been written; the scheduler continues
          // with one remaining Lead every 30 minutes.
          status: "active",
          active: true,
          automationEnabled: true,
          outreachEnabled: true,
          dailyOutreachLimit: 48,
          startedAt: serverTimestamp(),

          createdByUid: user.uid,
          createdByRole: role,
          accessScope,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      for (let index = 0; index < chosenProspects.length; index += 400) {
        const batch = writeBatch(db);
        const chunk = chosenProspects.slice(index, index + 400);

        chunk.forEach((lead) => {
          const leadRef = doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
            "Leads",
            lead.id
          );

          batch.update(leadRef, {
            campaignId,
            outreachStatus: "not_started",
            updatedAt: serverTimestamp(),
          });

          const campaignLeadRef = doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
            "Campaigns",
            campaignId,
            "Leads",
            lead.id
          );

          batch.set(
            campaignLeadRef,
            {
              ...lead,
              campaignId,

              /*
               * New campaign = new campaign-specific outreach state.
               * Clear fields that may have been copied from an older campaign.
               */
              outreachStatus: "not_started",
              outreachSentAt: null,
              everContactedAt: null,
              everContactedCampaignId: "",
              zernioConversationId: "",
              zernioMessageId: "",
              outreachMessage: "",
              outreachLeaseId: "",
              outreachLeaseExpiresAtMs: 0,
              outreachStartedAt: null,

              sourceLeadId: lead.id,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );
        });

        await batch.commit();
      }

      /*
       * Start outreach NOW for the first pending campaign Lead.
       *
       * The backend reads:
       * /Organisation/{organisationId}/WorkSpace/{workspaceId}
       *   /Campaigns/{campaignId}/Leads/{leadId}
       *
       * Campaign creation sends Lead #1 immediately. The scheduled worker then
       * continues with one remaining pending Lead every 30 minutes until all
       * campaign-local Lead statuses are finished.
       */
      const functions = getFunctions(
        getApp(),
        "europe-west1"
      );

      if (selectedOutreachPlatform === "reddit") {
        const runCampaignOutreachNow =
          httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
              campaignId: string;
            },
            {
              sent?: boolean;
              sentCount?: number;
              reason?: string;
              campaignId?: string;
            }
          >(
            functions,
            "runRedditCampaignOutreachNow"
          );

        const immediateResult =
          await runCampaignOutreachNow({
            organisationId,
            workspaceId,
            campaignId,
          });

        console.info(
          "[Bantico Campaigns] Immediate first Reddit outreach result:",
          immediateResult.data
        );
      } else if (selectedOutreachPlatform === "x") {
        const xFunctions = getFunctions(
          getApp(),
          "europe-west3"
        );

        const runXCampaignOutreachNow =
          httpsCallable<
            {
              organisationId: string;
              workspaceId: string;
              campaignId: string;
            },
            {
              sent?: boolean;
              sentCount?: number;
              reason?: string;
              campaignId?: string;
              leadId?: string;
              xUsername?: string;
              retryAfterMs?: number;
              nextOutreachInMs?: number;
            }
          >(
            xFunctions,
            "runXCampaignOutreachNow"
          );

        const immediateResult =
          await runXCampaignOutreachNow({
            organisationId,
            workspaceId,
            campaignId,
          });

        console.info(
          "[Bantico Campaigns] Immediate first X outreach result:",
          immediateResult.data
        );
      } else {
        console.info(
          `[Bantico Campaigns] ${CAMPAIGN_PLATFORM_LABELS[selectedOutreachPlatform]} campaign created. Immediate sender is not wired here yet.`
        );
      }

      resetWizard();
      onCreated();
    } catch (error) {
      console.error("Failed to create campaign:", error);
      setWizardError(
        error instanceof Error ? error.message : "Failed to create campaign."
      );
    } finally {
      setSubmittingCampaign(false);
    }

  };

  const metadataConfig = {
    content: {
      title: "Content",
      description:
        "Optional. Add a label for the exact post, reply, or message variant.",
      placeholder: "Search content labels",
      options: [...CONTENT_OPTIONS],
    },
    term: {
      title: "Term",
      description: "Optional. Add a theme, audience, or keyword for this campaign.",
      placeholder: "Search terms",
      options: [...TERM_OPTIONS],
    },
  } as const;

  const currentMetadataConfig = activeMetadataField
    ? metadataConfig[activeMetadataField]
    : null;

  const filteredOptions = useMemo(() => {
    if (!activeMetadataField) return [];

    const options = currentMetadataConfig?.options ?? [];
    const q = metadataSearch.trim().toLowerCase();

    if (!q) return options;

    return options.filter((o) => o.toLowerCase().includes(q));
  }, [activeMetadataField, currentMetadataConfig, metadataSearch]);

  const currentMetadataValue = activeMetadataField
    ? getMetadataValue(activeMetadataField)
    : "";

  const normalizedOptions = (currentMetadataConfig?.options ?? []).map((i) =>
    i.toLowerCase()
  );

  const trimmedSearch = metadataSearch.trim();

  const showCustomValueRow =
    !!activeMetadataField &&
    trimmedSearch.length > 0 &&
    !normalizedOptions.includes(trimmedSearch.toLowerCase());

  useLayoutEffect(() => {
    if (!open) return;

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
    open,
    wizardStep,
    wizardDirection,
    activeMetadataField,
    metadataDirection,
    filteredOptions.length,
    filteredCoreEvents.length,
    selectedCampaignEvents.length,
    wizardError,
    campaignAudienceType,
    selectedLeadIds.size,
    filteredProspects.length,
    campaignFlows.length,
    selectedCampaignFlowId,
    campaignMessages.length,
    selectedCampaignMessageId,
    showCustomValueRow,
    showCustomEventRow,
    measureModalHeight,
  ]);

  useEffect(() => {
    if (!open) return;

    const timers = [0, 60, 140, 240, 360].map((delay) =>
      window.setTimeout(measureModalHeight, delay)
    );

    window.addEventListener("resize", measureModalHeight);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", measureModalHeight);
    };
  }, [
    open,
    wizardStep,
    activeMetadataField,
    metadataSearch,
    eventSearch,
    selectedCampaignEvents.length,
    wizardError,
    campaignAudienceType,
    selectedLeadIds.size,
    filteredProspects.length,
    campaignFlows.length,
    selectedCampaignFlowId,
    campaignMessages.length,
    selectedCampaignMessageId,
    filteredOptions.length,
    filteredCoreEvents.length,
    showCustomValueRow,
    showCustomEventRow,
    measureModalHeight,
  ]);

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {open ? (
        <motion.div
          key="campaign-create-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              onClose();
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
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[min(690px,calc(100vh-72px))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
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
                    {wizardStep === "intro" && (
                      <motion.div
                        key="intro-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex flex-col items-center gap-2.5"
                      >
                        <div className="h-10 w-12 rounded-full border border-brand text-brand flex items-center justify-center mx-auto">
                          <AlignHorizontalJustifyStart />
                        </div>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          {hasCampaigns
                            ? "Create a new campaign"
                            : "Create your first campaign"}
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Campaigns in Bantico are tracked links for outreach,
                          posts, replies, email, DMs, and shared links. Measure
                          what happened after the click.
                        </p>

                        {allowBaseSelection ? (
                          <div className="mt-2 w-full max-w-sm text-left">
                            <FieldLabel>Customer base</FieldLabel>

                            <div className="relative">
                              <span
                                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400"
                                aria-hidden="true"
                              >
                                <SearchIcon />
                              </span>

                              <input
                                type="text"
                                value={baseSearch}
                                onChange={(event) =>
                                  setBaseSearch(event.target.value)
                                }
                                placeholder="Search customer bases..."
                                className="h-10 w-full rounded-[14px] border border-zinc-200 bg-white pl-9 pr-3 text-[13px] text-zinc-900 outline-none transition focus:border-zinc-300"
                                aria-label="Search customer bases"
                              />
                            </div>

                            <div className="mt-2 max-h-[190px] space-y-1.5 overflow-y-auto pr-1 [scrollbar-width:thin]">
                              {normalizedBaseOptions.length === 0 ? (
                                <div className="rounded-[14px] border border-zinc-200 bg-white px-3.5 py-4 text-center text-[12px] text-zinc-400">
                                  No customer bases available.
                                </div>
                              ) : filteredBaseOptions.length === 0 ? (
                                <div className="rounded-[14px] border border-zinc-200 bg-white px-3.5 py-4 text-center text-[12px] text-zinc-400">
                                  No matching customer bases.
                                </div>
                              ) : (
                                filteredBaseOptions.map((base) => {
                                  const key =
                                    `${base.organisationId}:${base.workspaceId}`;
                                  const selected =
                                    key === selectedBaseKey;

                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      onClick={() => {
                                        setSelectedBaseKey(key);
                                        setWizardError("");
                                        setProspects([]);
                                        setSelectedLeadIds(new Set());
                                        leadSelectionInitializedRef.current = false;
                                        setSelectedCampaignFlowId("");
                                        setSelectedCampaignMessageId("");
                                      }}
                                      className={`flex w-full items-center justify-between gap-3 rounded-[14px] border bg-white px-3 py-2.5 text-left transition ${
                                        selected
                                          ? "border-zinc-400 shadow-[0_0_0_1px_rgba(0,0,0,0.02)]"
                                          : "border-zinc-200 hover:border-zinc-300 hover:bg-zinc-50"
                                      }`}
                                      aria-pressed={selected}
                                    >
                                      <span className="min-w-0 flex-1">
                                        <span className="block truncate text-[13px] font-medium text-zinc-900">
                                          {base.name}
                                        </span>

                                        <span className="mt-0.5 block truncate text-[11px] text-zinc-400">
                                          {[base.email, base.country]
                                            .filter(Boolean)
                                            .join(" · ") ||
                                            "Customer base"}
                                        </span>
                                      </span>

                                      <span
                                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                                          selected
                                            ? "border-zinc-400 bg-zinc-50 text-zinc-700"
                                            : "border-zinc-200 text-transparent"
                                        }`}
                                        aria-hidden="true"
                                      >
                                        {selected ? (
                                          <CheckIcon />
                                        ) : null}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>
                          </div>
                        ) : null}
                      </motion.div>
                    )}

                    {wizardStep === "name" && (
                      <motion.div
                        key="name-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>
                          {allowBaseSelection && selectedBase
                            ? `Create for ${selectedBase.name}`
                            : "Create campaign"}
                        </WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Name your campaign
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          {campaignAudienceType === "targeted"
                            ? "Give this targeted outreach campaign a clear name."
                            : "Give this outreach or shared-link campaign a clear name."}
                        </p>

                        <div className="w-full pt-1">
                          <ModalInput
                            value={campaignName}
                            onChange={(e) => setCampaignName(e.target.value)}
                            placeholder={
                              campaignAudienceType === "targeted"
                                ? "e.g. Investor pitch outreach"
                                : "e.g. Reddit founder outreach"
                            }
                            autoFocus
                          />
                        </div>
                      </motion.div>
                    )}

                    {wizardStep === "details" && (
                      <motion.div
                        key="details-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <AnimatePresence
                          mode="wait"
                          custom={metadataDirection}
                          initial={false}
                          onExitComplete={measureModalHeight}
                        >
                          {!activeMetadataField ? (
                            <motion.div
                              key="metadata-menu"
                              custom={metadataDirection}
                              variants={CONTENT_VARIANTS}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={CONTENT_TRANSITION}
                              className="flex w-full flex-col items-center gap-2.5"
                            >
                              <WizardPill>
                                {allowBaseSelection && selectedBase
                                  ? `Create for ${selectedBase.name}`
                                  : "Create campaign"}
                              </WizardPill>

                              <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
                                Campaign setup
                              </h2>

                              <p className="text-zinc-600 max-w-xs text-center text-balance">
                                Choose the channel and which {CAMPAIGN_PLATFORM_LABELS[selectedOutreachPlatform]} prospects Bantico should
                                include in this outreach campaign.
                              </p>

                              <div className="w-full pt-1">
                                <div className="mb-3 flex items-center justify-between gap-3">
                                  <div className="text-left text-[12px] font-medium text-zinc-500">
                                    Channel
                                  </div>

                                  <div
                                    className="relative inline-flex h-8 shrink-0 items-center rounded-full bg-black/[0.04] p-[2px]"
                                    role="group"
                                    aria-label="Outreach channel"
                                  >
                                    <span
                                      className="pointer-events-none absolute left-[2px] top-[2px] h-7 w-7 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.10),0_0_0_1px_rgba(0,0,0,0.04)] transition-transform duration-200"
                                      style={{
                                        transform: `translateX(${
                                          selectedOutreachPlatform === "reddit"
                                            ? 0
                                            : selectedOutreachPlatform === "linkedin"
                                              ? 28
                                              : 56
                                        }px)`,
                                      }}
                                      aria-hidden="true"
                                    />

                                    {(
                                      ["reddit", "linkedin", "x"] as OutreachPlatform[]
                                    ).map((platform) => (
                                      <button
                                        key={platform}
                                        type="button"
                                        title={CAMPAIGN_PLATFORM_LABELS[platform]}
                                        aria-label={`${CAMPAIGN_PLATFORM_LABELS[platform]} outreach`}
                                        aria-pressed={
                                          selectedOutreachPlatform === platform
                                        }
                                        onClick={() =>
                                          selectOutreachPlatform(platform)
                                        }
                                        className="relative z-10 flex h-7 w-7 items-center justify-center rounded-full"
                                      >
                                        <img
                                          src={CAMPAIGN_PLATFORM_LOGOS[platform]}
                                          alt={`${CAMPAIGN_PLATFORM_LABELS[platform]} logo`}
                                          className="h-[15px] w-[15px] rounded-full object-cover"
                                          referrerPolicy="no-referrer"
                                          loading="eager"
                                        />
                                      </button>
                                    ))}
                                  </div>
                                </div>

                                {campaignAudienceType === "targeted" ? (
                                  <div className="mb-3">
                                    <div className="mb-2 flex items-center justify-between gap-3">
                                      <FieldLabel>Prospects</FieldLabel>
                                      <span className="text-[11px] text-zinc-400">
                                        {selectedLeadIds.size} selected
                                      </span>
                                    </div>

                                    <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                      <div className="overflow-hidden rounded-[8px] bg-white">
                                        <div className="flex items-center gap-2 border-b border-zinc-100 px-3 py-2">
                                          <SearchIcon />

                                          <input
                                            value={leadSearch}
                                            onChange={(event) =>
                                              setLeadSearch(event.target.value)
                                            }
                                            placeholder="Search prospects"
                                            className="h-7 min-w-0 flex-1 bg-transparent text-[13px] text-zinc-900 outline-none placeholder:text-zinc-400"
                                          />

                                        </div>

                                        <div className="max-h-[220px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                          {leadsLoading ? (
                                            <div className="px-3.5 py-5 text-center text-[12px] text-zinc-400">
                                              Loading prospects…
                                            </div>
                                          ) : leadsError ? (
                                            <div className="px-3.5 py-5 text-center text-[12px] text-red-500">
                                              {leadsError}
                                            </div>
                                          ) : filteredProspects.length === 0 ? (
                                            <div className="px-3.5 py-5 text-center text-[12px] text-zinc-400">
                                              No {CAMPAIGN_PLATFORM_LABELS[selectedOutreachPlatform]} prospects found in Leads.
                                            </div>
                                          ) : (
                                            filteredProspects.map((lead) => {
                                              const selected =
                                                selectedLeadIds.has(lead.id);
                                              const available =
                                                isLeadAvailableForCampaign(lead);

                                              return (
                                                <button
                                                  key={lead.id}
                                                  type="button"
                                                  disabled={!available}
                                                  onClick={() =>
                                                    toggleLeadSelection(lead)
                                                  }
                                                  className={`flex w-full items-center gap-3 border-b border-zinc-100 bg-white px-3 py-2.5 text-left transition-colors last:border-none ${
                                                    available
                                                      ? "hover:bg-white"
                                                      : "cursor-not-allowed opacity-45"
                                                  }`}
                                                >
                                                  <img
                                                    src={getCampaignLeadAvatar(
                                                      lead
                                                    )}
                                                    alt={getCampaignLeadHandle(
                                                      lead
                                                    )}
                                                    title={getCampaignLeadHandle(
                                                      lead
                                                    )}
                                                    className="h-7 w-7 shrink-0 rounded-full bg-zinc-100 object-cover"
                                                    referrerPolicy="no-referrer"
                                                    loading="lazy"
                                                    decoding="async"
                                                    onError={(event) => {
                                                      const image =
                                                        event.currentTarget;

                                                      image.onerror = null;

                                                      if (
                                                        lead.platform ===
                                                        "x"
                                                      ) {
                                                        const fallback =
                                                          getXFallbackAvatar(
                                                            lead.redditUsername
                                                          );

                                                        if (
                                                          fallback &&
                                                          image.src !==
                                                            fallback
                                                        ) {
                                                          image.src =
                                                            fallback;
                                                          return;
                                                        }
                                                      }

                                                      image.src =
                                                        getRedditFallbackAvatar(
                                                          lead.redditUsername
                                                        );
                                                    }}
                                                  />

                                                  <span className="min-w-0 flex-1">
                                                    <span className="flex items-center gap-2">
                                                      <span className="truncate text-[13px] font-medium text-zinc-900">
                                                        {lead.displayName}
                                                      </span>


                                                    </span>

                                                   
                                                  </span>

                                                  {available ? (
                                                    <span className="ml-auto flex shrink-0 items-center gap-2">
                                                      {lead.matchScore > 0 ? (
                                                        <span className="inline-flex h-5 shrink-0 items-center rounded-[5px] bg-[#EFFBF2] px-[7px] text-[11px] font-medium text-[#33C758]">
                                                          {Math.round(
                                                            lead.matchScore
                                                          )}
                                                          %
                                                        </span>
                                                      ) : null}

                                                      <span className="flex h-7 w-7 items-center justify-center rounded-full text-[#33C758]">
                                                        {selected ? (
                                                          <svg
                                                            width="16"
                                                            height="16"
                                                            fill="none"
                                                            viewBox="0 0 16 16"
                                                            aria-hidden="true"
                                                          >
                                                            <path
                                                              d="M3.5 8.5L6.5 11.5L12.5 4.5"
                                                              stroke="currentColor"
                                                              strokeWidth="1.7"
                                                              strokeLinecap="round"
                                                              strokeLinejoin="round"
                                                            />
                                                          </svg>
                                                        ) : (
                                                          <PlusIcon />
                                                        )}
                                                      </span>
                                                    </span>
                                                  ) : (
                                                    <span className="ml-auto shrink-0 text-[10px] font-medium text-zinc-400">
                                                      {lead.campaignId
                                                        ? "In campaign"
                                                        : "Contacted"}
                                                    </span>
                                                  )}
                                                </button>
                                              );
                                            })
                                          )}
                                        </div>

                                        <div className="border-t border-zinc-100 px-3.5 py-2.5 text-left text-[12px] leading-[16px] text-zinc-400">
                                          All available Leads are selected by
                                          default. Remove anyone you do not want
                                          in this campaign, or add them back
                                          before continuing.
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                ) : null}

                                <div className="mb-3">
                                  <div className="mb-2 flex items-center justify-between gap-3">
                                    <FieldLabel>Flow</FieldLabel>
                                    {campaignFlows.length > 0 ? (
                                      <span className="text-[11px] text-zinc-400">
                                        {campaignFlows.length}{" "}
                                        {campaignFlows.length === 1
                                          ? "flow"
                                          : "flows"}
                                      </span>
                                    ) : null}
                                  </div>

                                  <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                    <div className="overflow-hidden rounded-[8px] bg-white">
                                      {campaignFlowsLoading ? (
                                        <div className="px-3.5 py-4 text-center text-[12px] text-zinc-400">
                                          Loading flows…
                                        </div>
                                      ) : campaignFlowsError ? (
                                        <div className="px-3.5 py-4 text-center text-[12px] text-red-500">
                                          {campaignFlowsError}
                                        </div>
                                      ) : campaignFlows.length > 0 ? (
                                        <div className="max-h-[180px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                          {campaignFlows.map((flow) => {
                                            const selected =
                                              selectedCampaignFlowId === flow.id;

                                            return (
                                              <button
                                                key={flow.id}
                                                type="button"
                                                onClick={() => {
                                                  setSelectedCampaignFlowId(flow.id);
                                                  setSelectedCampaignMessageId("");
                                                }}
                                                className="flex w-full items-center gap-3 border-b border-zinc-100 bg-white px-3 py-2.5 text-left transition-colors last:border-none hover:bg-white"
                                              >
                                                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
                                                  <svg
                                                    width="14"
                                                    height="14"
                                                    viewBox="0 0 16 16"
                                                    fill="none"
                                                    aria-hidden="true"
                                                  >
                                                    <path
                                                      d="M4 3.5V12.5M4 5.5H8.5C10.433 5.5 12 7.067 12 9V12.5M9.5 10L12 12.5L14.5 10"
                                                      stroke="currentColor"
                                                      strokeWidth="1.3"
                                                      strokeLinecap="round"
                                                      strokeLinejoin="round"
                                                    />
                                                  </svg>
                                                </span>

                                                <span className="min-w-0 flex-1">
                                                  <span className="block truncate text-[13px] font-medium text-zinc-900">
                                                    {flow.name}
                                                  </span>
                                                  <span className="block truncate text-[11px] text-zinc-400">
                                                    {flow.stepsCount}{" "}
                                                    {flow.stepsCount === 1
                                                      ? "step"
                                                      : "steps"}{" "}
                                                    ·{" "}
                                                    {flow.active
                                                      ? "Active"
                                                      : "Draft"}
                                                  </span>
                                                </span>

                                                <span
                                                  className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                                                    selected
                                                      ? "text-[#33C758]"
                                                      : "text-zinc-300"
                                                  }`}
                                                >
                                                  {selected ? (
                                                    <svg
                                                      width="16"
                                                      height="16"
                                                      fill="none"
                                                      viewBox="0 0 16 16"
                                                      aria-hidden="true"
                                                    >
                                                      <path
                                                        d="M3.5 8.5L6.5 11.5L12.5 4.5"
                                                        stroke="currentColor"
                                                        strokeWidth="1.7"
                                                        strokeLinecap="round"
                                                        strokeLinejoin="round"
                                                      />
                                                    </svg>
                                                  ) : (
                                                    <PlusIcon />
                                                  )}
                                                </span>
                                              </button>
                                            );
                                          })}
                                        </div>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={createFlow}
                                          className="flex w-full items-center gap-3 bg-white px-3 py-3 text-left transition-colors hover:bg-zinc-50"
                                        >
                                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100">
                                            <PlusIcon />
                                          </span>
                                          <span className="min-w-0 flex-1">
                                            <span className="block text-[13px] font-medium text-zinc-900">
                                              Create flow
                                            </span>
                                            <span className="block text-[11px] text-zinc-400">
                                              Create the automation Bantico should run for this campaign.
                                            </span>
                                          </span>
                                          <ChevronRightIcon />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center gap-3 py-1">
                                  <div className="h-px flex-1 bg-zinc-100" />
                                  <span className="text-[11px] font-medium text-zinc-400">
                                    or
                                  </span>
                                  <div className="h-px flex-1 bg-zinc-100" />
                                </div>

                                <div>
                                  <div className="mb-2 flex items-center justify-between gap-3">
                                    <FieldLabel>Message</FieldLabel>
                                    {visibleCampaignMessages.length > 0 ? (
                                      <span className="text-[11px] text-zinc-400">
                                        {visibleCampaignMessages.length}{" "}
                                        {visibleCampaignMessages.length === 1
                                          ? "message"
                                          : "messages"}
                                      </span>
                                    ) : null}
                                  </div>

                                  <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                    <div className="overflow-hidden rounded-[8px] bg-white">
                                      {messagingComponentMessagesLoading ? (
                                        <div className="px-3.5 py-4 text-center text-[12px] text-zinc-400">
                                          Loading messages…
                                        </div>
                                      ) : messagingComponentMessagesError ? (
                                        <div className="px-3.5 py-4 text-center text-[12px] text-red-500">
                                          {messagingComponentMessagesError}
                                        </div>
                                      ) : visibleCampaignMessages.length > 0 ? (
                                        <>
                                          <div className="max-h-[180px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                            {visibleCampaignMessages.map((message) => {
                                              const selected =
                                                selectedCampaignMessageId ===
                                                message.selectionKey;

                                              return (
                                                <button
                                                  key={message.selectionKey}
                                                  type="button"
                                                  onClick={() => {
                                                    if (
                                                      message.platform &&
                                                      message.platform !==
                                                        selectedOutreachPlatform
                                                    ) {
                                                      selectOutreachPlatform(
                                                        message.platform
                                                      );
                                                    }

                                                    setSelectedCampaignMessageId(
                                                      message.selectionKey
                                                    );
                                                    setSelectedCampaignFlowId("");
                                                  }}
                                                  className="flex w-full items-center gap-3 border-b border-zinc-100 bg-white px-3 py-2.5 text-left transition-colors last:border-none hover:bg-white"
                                                >
                                                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100 text-zinc-500">
                                                    {message.platform ? (
                                                      <img
                                                        src={
                                                          CAMPAIGN_PLATFORM_LOGOS[
                                                            message.platform
                                                          ]
                                                        }
                                                        alt={`${CAMPAIGN_PLATFORM_LABELS[message.platform]} logo`}
                                                        className="h-[15px] w-[15px] rounded-full object-cover"
                                                        referrerPolicy="no-referrer"
                                                        loading="eager"
                                                      />
                                                    ) : (
                                                      <svg
                                                        width="14"
                                                        height="14"
                                                        viewBox="0 0 16 16"
                                                        fill="none"
                                                        aria-hidden="true"
                                                      >
                                                        <path
                                                          d="M3 4.25C3 3.55964 3.55964 3 4.25 3H11.75C12.4404 3 13 3.55964 13 4.25V9.75C13 10.4404 12.4404 11 11.75 11H7L4 13V11H4.25C3.55964 11 3 10.4404 3 9.75V4.25Z"
                                                          stroke="currentColor"
                                                          strokeWidth="1.3"
                                                          strokeLinejoin="round"
                                                        />
                                                      </svg>
                                                    )}
                                                  </span>

                                                  <span className="min-w-0 flex-1">
                                                    <span className="block truncate text-[13px] font-medium text-zinc-900">
                                                      {message.name}
                                                    </span>
                                                    <span className="block truncate text-[11px] text-zinc-400">
                                                      {message.body}
                                                    </span>
                                                  </span>

                                                  <span
                                                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${
                                                      selected
                                                        ? "text-[#33C758]"
                                                        : "text-zinc-300"
                                                    }`}
                                                  >
                                                    {selected ? (
                                                      <svg
                                                        width="16"
                                                        height="16"
                                                        fill="none"
                                                        viewBox="0 0 16 16"
                                                        aria-hidden="true"
                                                      >
                                                        <path
                                                          d="M3.5 8.5L6.5 11.5L12.5 4.5"
                                                          stroke="currentColor"
                                                          strokeWidth="1.7"
                                                          strokeLinecap="round"
                                                          strokeLinejoin="round"
                                                        />
                                                      </svg>
                                                    ) : (
                                                      <PlusIcon />
                                                    )}
                                                  </span>
                                                </button>
                                              );
                                            })}
                                          </div>
                                        </>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={createMessage}
                                          className="flex w-full items-center gap-3 bg-white px-3 py-3 text-left transition-colors hover:bg-zinc-50"
                                        >
                                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-zinc-100">
                                            <PlusIcon />
                                          </span>
                                          <span className="min-w-0 flex-1">
                                            <span className="block text-[13px] font-medium text-zinc-900">
                                              Add message in Messaging
                                            </span>
                                            <span className="block text-[11px] text-zinc-400">
                                              Save a reusable message, then use it in a campaign.
                                            </span>
                                          </span>
                                          <ChevronRightIcon />
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          ) : (
                            <motion.div
                              key={`metadata-picker-${activeMetadataField}`}
                              custom={metadataDirection}
                              variants={CONTENT_VARIANTS}
                              initial="enter"
                              animate="center"
                              exit="exit"
                              transition={CONTENT_TRANSITION}
                              className="flex w-full flex-col items-center gap-2.5"
                            >
                              <WizardPill>Add metadata</WizardPill>

                              <h2 className="text-xl text-center text-zinc-950 leading-tight font-medium text-balance">
                                {currentMetadataConfig?.title}
                              </h2>

                              <p className="text-zinc-600 max-w-xs text-center text-balance">
                                {currentMetadataConfig?.description}
                              </p>

                              <div className="w-full pt-1">
                                <div className="relative">
                                  <div className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2">
                                    <SearchIcon />
                                  </div>

                                  <input
                                    value={metadataSearch}
                                    onChange={(e) =>
                                      setMetadataSearch(e.target.value)
                                    }
                                    placeholder={
                                      currentMetadataConfig?.placeholder
                                    }
                                    autoFocus
                                    className="h-10 w-full rounded-[16px] border border-zinc-200 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-brand focus:ring-1 focus:ring-brand"
                                  />
                                </div>

                                <div className="mt-3 flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                                  <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                                    <div className="flex flex-col bg-white rounded-[8px] overflow-hidden">
                                      {showCustomValueRow ? (
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (!activeMetadataField) return;

                                            setMetadataValue(
                                              activeMetadataField,
                                              trimmedSearch
                                            );
                                            closeMetadataField();
                                          }}
                                          className="flex items-center gap-2 w-full px-3 h-11 bg-white hover:bg-zinc-50 transition-colors text-left border-b border-zinc-100"
                                        >
                                          <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                                            <MetadataPickerIcon
                                              field={activeMetadataField}
                                              value={trimmedSearch}
                                            />
                                          </span>

                                          <span className="flex-1 font-medium text-sm text-zinc-900 truncate">
                                            {trimmedSearch}
                                          </span>
                                          <PlusIcon />
                                        </button>
                                      ) : null}

                                      {filteredOptions.map((option, index) => {
                                        const isSelected =
                                          currentMetadataValue
                                            .trim()
                                            .toLowerCase() ===
                                          option.trim().toLowerCase();

                                        const isLast =
                                          index ===
                                            filteredOptions.length - 1 &&
                                          !showCustomValueRow;

                                        return (
                                          <button
                                            key={option}
                                            type="button"
                                            onClick={() => {
                                              if (!activeMetadataField) return;

                                              setMetadataValue(
                                                activeMetadataField,
                                                option
                                              );
                                              closeMetadataField();
                                            }}
                                            className={`flex items-center gap-2 w-full px-3 h-11 bg-white hover:bg-zinc-50 transition-colors text-left ${
                                              isLast
                                                ? ""
                                                : "border-b border-zinc-100"
                                            }`}
                                          >
                                            <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full">
                                              <MetadataPickerIcon
                                                field={activeMetadataField}
                                                value={option}
                                              />
                                            </span>

                                            <span className="flex-1 font-medium text-sm text-zinc-900 truncate">
                                              {option}
                                            </span>
                                            {isSelected ? (
                                              <CheckIcon />
                                            ) : (
                                              <PlusIcon />
                                            )}
                                          </button>
                                        );
                                      })}

                                      {!showCustomValueRow &&
                                      filteredOptions.length === 0 ? (
                                        <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                                          No results
                                        </div>
                                      ) : null}
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </motion.div>
                          )}
                        </AnimatePresence>
                      </motion.div>
                    )}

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
                  {wizardStep === "details" && activeMetadataField ? (
                    <div className="w-full">
                      <SecondaryButton onClick={closeMetadataField}>
                        Back
                      </SecondaryButton>
                    </div>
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
                                if (wizardStep === "name") {
                                  goToStep("intro", -1);
                                  return;
                                }

                                if (wizardStep === "details") {
                                  goToStep("name", -1);
                                  return;
                                }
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
                          step={wizardStep}
                          submitting={submittingCampaign}
                          onClick={() => {
                            void handlePrimaryAction();
                          }}
                          disabled={
                            wizardStep === "intro"
                              ? !canContinueFromIntro
                              : wizardStep === "name"
                                ? !canContinueFromName
                                : wizardStep === "details"
                                  ? !canCreateCampaign
                                  : false
                          }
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