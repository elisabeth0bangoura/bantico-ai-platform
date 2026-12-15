"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  ImagePlus,
  MessageSquareText,
  Sparkles,
  X,
} from "lucide-react";
import {
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  where,
  writeBatch,
} from "firebase/firestore";
import { httpsCallable } from "firebase/functions";

import { db, functions } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";

export type CustomerBaseStatus = "active" | "setup" | "attention";

export type CustomerBase = {
  id: string;
  organisationId: string;
  workspaceId: string;
  companyName: string;
  ownerEmail: string;
  logoUrl?: string | null;
  country?: string | null;
  status: CustomerBaseStatus;
};

type ProfessionalRole =
  | "FOUNDER_STARTUP_LEADER"
  | "SALES_ONLY"
  | "MARKETING_BRAND"
  | "PARTNERSHIPS_BIZDEV"
  | "PRODUCT_ENGINEERING"
  | "CUSTOMER_SUCCESS"
  | "OPERATIONS"
  | "OTHER";

type OfferingState = {
  websiteUrl: string;
  name: string;
  type: string;
  industry: string;
  description: string;
  targetCustomers: string[];
  problemsSolved: string[];
  buyingSignals: string[];
  targetDetails: string[];
  // Lead targeting (read by LinkedIn lead discovery + "Clean up list").
  countries: string[];
  targetLocations: string[];
  excludedIndustries: string[];
  companySizeMin: string;
  companySizeMax: string;
  sourcePages: string[];
  confidence: number | null;
  provider: string;
  model: string;
  analyzed: boolean;
};

type BillingType = "subscription" | "one_time";

type BillingDraft = {
  billingType: BillingType;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  priceId: string;
  stripePaymentId: string;
  amountPaid: string;
  currency: string;
};

type CustomerConnectionState = {
  ownerUid: string;
  invitedUserUid: string;
  originalOwnerEmail: string;
  redditConnected: boolean;
  redditUsername: string;
  existingOwnerProfile: Record<string, unknown>;
  workspaceOnboarding: Record<string, unknown>;
  organisationOnboarding: Record<string, unknown>;
  existingBilling: Record<string, unknown>;
  linkedinConnected: boolean;
  // The customer's LinkedIn order (an Agents doc). Home shows it under "Your orders".
  existingOrder: { id: string; name: string; goal: string; status: string; active: boolean } | null;
};

type AcquisitionDraft = {
  durationDays: 30;
  autopilot: true;
  startWhenReady: true;
  linkedinDmOutreach: boolean;
  linkedinPosting: boolean;
  redditDmOutreach: boolean;
  redditPosting: boolean;
};

/*
 * LinkedIn's own entries (from Unipile via linkedinSearchParameters), so the
 * order searches exactly what LinkedIn understands, not the customer's words.
 */
type LinkedInPick = { id: string; label: string };

type LinkedInField = "titles" | "excludedTitles" | "industries" | "excludedIndustries" | "locations";

/*
 * A pasted term that isn't settled yet: being matched, several LinkedIn
 * entries fit (a person picks one), or LinkedIn has no entry for it.
 * Matched terms go straight into the field as LinkedInPicks.
 */
type LinkedInReview = {
  field: LinkedInField;
  term: string;
  status: "matching" | "multiple" | "no_match" | "error";
  options: LinkedInPick[];
};

type LinkedInTargeting = {
  titles: LinkedInPick[];
  // Job titles never to contact (checked before every connection request).
  excludedTitles: LinkedInPick[];
  industries: LinkedInPick[];
  excludedIndustries: LinkedInPick[];
  locations: LinkedInPick[];
  // LinkedIn headcount ranges, e.g. "51-200".
  companySizes: string[];
  // Things the customer said that LinkedIn has no entry for.
  unmatched: string[];
  // Terms still to settle (not saved).
  review: LinkedInReview[];
};

type CreateBaseDraft = {
  firstName: string;
  lastName: string;
  ownerEmail: string;
  professionalRole: ProfessionalRole | "";
  businessName: string;
  country: string;
  teamSize: string;
  offering: OfferingState;
  tools: string[];
  workspaceName: string;
  acquisition: AcquisitionDraft;
  billing: BillingDraft;
  linkedinTargeting: LinkedInTargeting;
  // What the customer asked us to do, shown as the order on their Home.
  orderName: string;
  orderGoal: string;
};

type CreatedBaseResult = {
  base: CustomerBase;
  ownerName: string;
};

type Props = {
  open: boolean;
  onClose: () => void;
  onCreated: (base: CustomerBase) => void;
  editBase?: CustomerBase | null;
  onUpdated?: (base: CustomerBase) => void;
};

const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

const FIREBASE_PROJECT_ID = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
const ANALYZE_OFFERING_URL =
  process.env.NEXT_PUBLIC_ANALYZE_OFFERING_URL ||
  (FIREBASE_PROJECT_ID
    ? `https://europe-west1-${FIREBASE_PROJECT_ID}.cloudfunctions.net/analyzeOfferingWebsite`
    : "");

const PROFESSIONAL_ROLE_OPTIONS: Array<{
  value: ProfessionalRole;
  label: string;
}> = [
  { value: "FOUNDER_STARTUP_LEADER", label: "Founder" },
  { value: "SALES_ONLY", label: "Sales & Growth" },
  { value: "MARKETING_BRAND", label: "Marketing & Brand" },
  { value: "PARTNERSHIPS_BIZDEV", label: "Partnerships & BizDev" },
  { value: "PRODUCT_ENGINEERING", label: "Product & Engineering" },
  { value: "CUSTOMER_SUCCESS", label: "Customer Success" },
  { value: "OPERATIONS", label: "Operations" },
  { value: "OTHER", label: "Other" },
];

const TEAM_SIZES = [
  { label: "Just me", value: "1" },
  { label: "2–5", value: "2-5" },
  { label: "6–20", value: "6-20" },
  { label: "20+", value: "20+" },
] as const;

const TOOL_OPTIONS = [
  "Apollo",
  "Instantly",
  "Lemlist",
  "Clay",
  "LinkedIn Sales Nav",
  "HubSpot",
  "Smartlead",
  "I don't use any tools",
] as const;

const BASE_STEPS = [
  { id: "owner", label: "Owner" },
  { id: "business", label: "Business" },
  { id: "team", label: "Team" },
  { id: "offering", label: "Offering" },
  { id: "tools", label: "Tools" },
  { id: "workspace", label: "Workspace" },
  { id: "acquisition", label: "Acquisition" },
] as const;

const CREATE_STEPS = [
  ...BASE_STEPS,
  { id: "review", label: "Review" },
] as const;

const EDIT_STEPS = [
  ...BASE_STEPS,
  { id: "billing", label: "Billing" },
  { id: "review", label: "Review" },
] as const;

type StepId =
  | (typeof BASE_STEPS)[number]["id"]
  | "billing"
  | "review";

function emptyOffering(): OfferingState {
  return {
    websiteUrl: "",
    name: "",
    type: "",
    industry: "",
    description: "",
    targetCustomers: [],
    problemsSolved: [],
    buyingSignals: [],
    targetDetails: [],
    countries: [],
    targetLocations: [],
    excludedIndustries: [],
    companySizeMin: "",
    companySizeMax: "",
    sourcePages: [],
    confidence: null,
    provider: "",
    model: "",
    analyzed: false,
  };
}

function emptyBilling(): BillingDraft {
  return {
    billingType: "subscription",
    stripeCustomerId: "",
    stripeSubscriptionId: "",
    priceId: "",
    stripePaymentId: "",
    amountPaid: "",
    currency: "USD",
  };
}

function emptyConnectionState(): CustomerConnectionState {
  return {
    ownerUid: "",
    invitedUserUid: "",
    originalOwnerEmail: "",
    redditConnected: false,
    redditUsername: "",
    existingOwnerProfile: {},
    workspaceOnboarding: {},
    organisationOnboarding: {},
    existingBilling: {},
    linkedinConnected: false,
    existingOrder: null,
  };
}

function emptyAcquisition(): AcquisitionDraft {
  return {
    durationDays: 30,
    autopilot: true,
    startWhenReady: true,
    linkedinDmOutreach: false,
    linkedinPosting: false,
    redditDmOutreach: false,
    redditPosting: false,
  };
}

function emptyLinkedInTargeting(): LinkedInTargeting {
  return { titles: [], excludedTitles: [], industries: [], excludedIndustries: [], locations: [], companySizes: [], unmatched: [], review: [] };
}

// LinkedIn company headcount ranges (the same buckets Unipile/LinkedIn search uses).
const LINKEDIN_COMPANY_SIZES: Array<{ label: string; min: number; max: number }> = [
  { label: "1-10", min: 1, max: 10 },
  { label: "11-50", min: 11, max: 50 },
  { label: "51-200", min: 51, max: 200 },
  { label: "201-500", min: 201, max: 500 },
  { label: "501-1,000", min: 501, max: 1000 },
  { label: "1,001-5,000", min: 1001, max: 5000 },
  { label: "5,001-10,000", min: 5001, max: 10000 },
  { label: "10,001+", min: 10001, max: Number.POSITIVE_INFINITY },
];

/** "1000 or less" -> every LinkedIn range that overlaps 1..1000. */
function sizeBucketsFor(min: number | null, max: number | null) {
  if (!min && !max) return [];
  const low = min || 1;
  const high = max || Number.POSITIVE_INFINITY;
  return LINKEDIN_COMPANY_SIZES.filter((b) => b.max >= low && b.min <= high).map((b) => b.label);
}

function readPicks(value: unknown): LinkedInPick[] {
  return Array.isArray(value)
    ? value
        .map((item) => readRecord(item))
        .map((item) => ({ id: cleanString(item.id), label: cleanString(item.label) }))
        .filter((item) => item.id && item.label)
    : [];
}

function readLinkedInTargeting(value: unknown): LinkedInTargeting {
  const v = readRecord(value);
  return {
    titles: readPicks(v.titles),
    excludedTitles: readPicks(v.excludedTitles),
    industries: readPicks(v.industries),
    excludedIndustries: readPicks(v.excludedIndustries),
    locations: readPicks(v.locations),
    companySizes: readStringArray(v.companySizes).filter((size) =>
      LINKEDIN_COMPANY_SIZES.some((b) => b.label === size),
    ),
    unmatched: readStringArray(v.unmatched),
    review: [],
  };
}

/** What is saved: the settled LinkedIn entries, never the review list. */
function savedLinkedInTargeting(t: LinkedInTargeting) {
  const { review: _review, ...rest } = t;
  void _review;
  return { ...rest, unmatched: Array.from(new Set([...rest.unmatched,
    ...t.review.filter((r) => r.status !== "matching").map((r) => r.term)])) };
}

function hasLinkedInTargeting(t: LinkedInTargeting) {
  return Boolean(
    t.titles.length || t.excludedTitles.length || t.industries.length || t.excludedIndustries.length ||
    t.locations.length || t.companySizes.length,
  );
}

type LinkedInKind = "JOB_TITLE" | "INDUSTRY" | "LOCATION";

/** "Owner, Founder\nCEO" -> ["Owner", "Founder", "CEO"], duplicates removed. */
function splitTerms(text: string) {
  const seen = new Set<string>();
  return text.split(/[,;\n\r\t]+/).map((term) => term.trim().replace(/\s+/g, " "))
    .filter((term) => term.length >= 2 && term.length <= 80)
    .filter((term) => (seen.has(term.toLowerCase()) ? false : (seen.add(term.toLowerCase()), true)));
}

const FIELD_KIND: Record<LinkedInField, LinkedInKind> = {
  titles: "JOB_TITLE", excludedTitles: "JOB_TITLE", industries: "INDUSTRY",
  excludedIndustries: "INDUSTRY", locations: "LOCATION",
};

/** Saved targeting for lead discovery, taken from the LinkedIn entries when there are any. */
function withLinkedInTargeting(offering: OfferingState, linkedin: LinkedInTargeting): OfferingState {
  const next = { ...offering };
  if (linkedin.locations.length) {
    const labels = linkedin.locations.map((item) => item.label);
    next.countries = labels.filter((label) => !label.includes(","));
    next.targetLocations = labels.filter((label) => label.includes(","));
  }
  if (linkedin.excludedIndustries.length) {
    next.excludedIndustries = linkedin.excludedIndustries.map((item) => item.label);
  }
  if (linkedin.companySizes.length) {
    const picked = LINKEDIN_COMPANY_SIZES.filter((b) => linkedin.companySizes.includes(b.label));
    const min = Math.min(...picked.map((b) => b.min));
    const max = Math.max(...picked.map((b) => b.max));
    next.companySizeMin = min > 1 ? String(min) : "";
    next.companySizeMax = Number.isFinite(max) ? String(max) : "";
  }
  return next;
}

function emptyCreateBaseDraft(): CreateBaseDraft {
  return {
    firstName: "",
    lastName: "",
    ownerEmail: "",
    professionalRole: "",
    businessName: "",
    country: "United States",
    teamSize: "1",
    offering: emptyOffering(),
    tools: [],
    workspaceName: "",
    acquisition: emptyAcquisition(),
    billing: emptyBilling(),
    linkedinTargeting: emptyLinkedInTargeting(),
    orderName: "",
    orderGoal: "",
  };
}

function cleanString(value: unknown) {
  return String(value ?? "").trim();
}

function readRecord(value: unknown): Record<string, unknown> {
  return (
    value &&
    typeof value === "object" &&
    !Array.isArray(value)
  )
    ? value as Record<string, unknown>
    : {};
}

function readStringArray(value: unknown) {
  return Array.isArray(value)
    ? value.map((item) => cleanString(item)).filter(Boolean)
    : [];
}

function looksLikeUrl(value: unknown) {
  const cleaned = cleanString(value);
  return /^https?:\/\//i.test(cleaned) || /^www\./i.test(cleaned);
}

function normalizeOfferingUrl(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const url = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;

  try {
    return new URL(url).toString();
  } catch {
    return trimmed;
  }
}

function isValidUrl(value: string) {
  try {
    const normalized = normalizeOfferingUrl(value);
    if (!normalized) return false;
    new URL(normalized);
    return true;
  } catch {
    return false;
  }
}

function splitList(value: string) {
  return Array.from(
    new Set(
      value
        .split(/[,\n]/g)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  );
}

function sizeToString(value: unknown) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? String(Math.floor(number)) : "";
}

function sizeToNumber(value: string) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : null;
}

/*
 * Targeting lives ONLY in WorkSpace.businessProfile. Lead discovery merges
 * {...businessProfile, ...offering}, so these keys must never be written to
 * the older `offering` object, or a stale copy there would win.
 */
function stripTargeting(offering: OfferingState) {
  const {
    countries: _countries,
    targetLocations: _targetLocations,
    excludedIndustries: _excludedIndustries,
    companySizeMin: _companySizeMin,
    companySizeMax: _companySizeMax,
    ...rest
  } = offering;
  void _countries;
  void _targetLocations;
  void _excludedIndustries;
  void _companySizeMin;
  void _companySizeMax;
  return rest;
}

function targetingFields(offering: OfferingState) {
  return {
    countries: offering.countries,
    targetLocations: offering.targetLocations,
    excludedIndustries: offering.excludedIndustries,
    companySizeMin: sizeToNumber(offering.companySizeMin),
    companySizeMax: sizeToNumber(offering.companySizeMax),
  };
}

function roleLabel(value: ProfessionalRole | "") {
  return (
    PROFESSIONAL_ROLE_OPTIONS.find((option) => option.value === value)?.label ||
    "Not set"
  );
}

function teamSizeLabel(value: string) {
  return TEAM_SIZES.find((item) => item.value === value)?.label || value;
}

function hasAnyBillingValue(billing: BillingDraft) {
  return Boolean(
    billing.stripeCustomerId.trim() ||
    billing.stripeSubscriptionId.trim() ||
    billing.priceId.trim() ||
    billing.stripePaymentId.trim() ||
    billing.amountPaid.trim(),
  );
}

function hasCompleteBilling(billing: BillingDraft) {
  if (billing.billingType === "one_time") {
    const amount = Number(billing.amountPaid);
    return Boolean(
      billing.stripePaymentId.trim() &&
      Number.isFinite(amount) &&
      amount > 0,
    );
  }

  return Boolean(
    billing.stripeCustomerId.trim() &&
    billing.stripeSubscriptionId.trim() &&
    billing.priceId.trim(),
  );
}

/*
 * The customer's Home lists Agents docs as orders: running ones as "Being
 * fulfilled", draft ones as "Setting up". A base created here gets its first
 * LinkedIn order as a draft, so the customer sees it right away; it only
 * starts when you tick "Start the order" after their LinkedIn is connected.
 */
function orderName(offering: OfferingState, customName = "") {
  if (customName.trim()) return customName.trim().slice(0, 90);
  const who = offering.targetCustomers[0];
  return `LinkedIn outreach${who ? ` · ${who}` : ""}`.slice(0, 90);
}

/** Targeting fields of an order, in LinkedIn's own entries (names + Unipile IDs). */
function orderTargetingFields(typedOffering: OfferingState, linkedin: LinkedInTargeting) {
  const offering = withLinkedInTargeting(typedOffering, linkedin);
  const typedLocations = Array.from(new Set([...offering.targetLocations, ...offering.countries]));
  const locations = linkedin.locations.length ? linkedin.locations.map((item) => item.label) : typedLocations;
  const excluded = linkedin.excludedIndustries.length
    ? linkedin.excludedIndustries.map((item) => item.label)
    : offering.excludedIndustries;
  const min = sizeToNumber(offering.companySizeMin);
  const max = sizeToNumber(offering.companySizeMax);
  return {
    ...(linkedin.titles.length ? { titles: linkedin.titles.map((item) => item.label) } : {}),
    // Never contacted: checked against each person's role before a request.
    excludedTitles: linkedin.excludedTitles.map((item) => item.label),
    ...(linkedin.industries.length
      ? {
          industry: linkedin.industries[0].label,
          targetIndustries: linkedin.industries.map((item) => item.label),
          targetIndustryIds: linkedin.industries.map((item) => item.id),
        }
      : {}),
    ...(locations.length ? { locations } : {}),
    ...(linkedin.locations.length ? { locationIds: linkedin.locations.map((item) => item.id) } : {}),
    ...(excluded.length ? { excludedIndustries: excluded } : {}),
    ...(linkedin.excludedIndustries.length
      ? { excludedIndustryIds: linkedin.excludedIndustries.map((item) => item.id) }
      : {}),
    ...(min ? { companySizeMin: min } : {}),
    ...(max ? { companySizeMax: max } : {}),
    ...(linkedin.companySizes.length ? { companySizes: linkedin.companySizes } : {}),
    // Exact Unipile entries, for the LinkedIn search.
    linkedinTargeting: {
      titles: linkedin.titles,
      excludedTitles: linkedin.excludedTitles,
      industries: linkedin.industries,
      excludedIndustries: linkedin.excludedIndustries,
      locations: linkedin.locations,
      companySizes: linkedin.companySizes,
    },
  };
}

function linkedinOrderDoc(
  offering: OfferingState,
  linkedin: LinkedInTargeting,
  uid: string,
  start: boolean,
  name = "",
  goal = "",
) {
  return {
    type: "icp",
    sources: ["linkedin"],
    platform: "linkedin",
    name: orderName(offering, name),
    ...(goal.trim() ? { goal: goal.trim().slice(0, 400) } : {}),
    ...orderTargetingFields(offering, linkedin),
    active: start,
    status: start ? "active" : "draft",
    createdByUid: uid,
    createdFrom: { kind: "customer_base_panel" },
    createdAt: serverTimestamp(),
    startedAt: start ? serverTimestamp() : null,
    updatedAt: serverTimestamp(),
  };
}

const RUNNING_STATUSES = ["active", "running", "live"];

function linkedInErrorText(cause: unknown) {
  const code = String((cause as { code?: string })?.code || "").replace("functions/", "");
  const message = cause instanceof Error ? cause.message.trim() : "";
  if (code === "not-found" || message.toLowerCase() === "internal") return "The LinkedIn search function isn't reachable.";
  if (code === "failed-precondition") return "No LinkedIn account is connected in Unipile to search with.";
  if (code === "permission-denied") return "No access to search LinkedIn for this workspace.";
  return message || "LinkedIn search isn't available right now.";
}

type ChatImage = { id: string; name: string; dataUrl: string };

type ChatFillResult = { filled: string[]; missing: string[]; notes: string };

const MAX_CHAT_IMAGES = 6;

/*
 * Screenshots are resized in the browser before upload so long chat captures
 * stay readable but small (the callable payload limit is 10 MB).
 */
async function imageToDataUrl(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / bitmap.width, 4000 / bitmap.height);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser can't read images.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, width, height);
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

const inputClass =
  "mt-1.5 h-8 w-full rounded-[6px] border border-[#DFDFDF] bg-white px-2.5 text-[13px] text-[#171717] outline-none transition placeholder:text-[#8F8F8F] focus:border-[#B5A5F2]";

const textareaClass =
  "mt-1.5 w-full resize-none rounded-[6px] border border-[#DFDFDF] bg-white px-2.5 py-2 text-[13px] leading-[20px] text-[#171717] outline-none transition placeholder:text-[#8F8F8F] focus:border-[#B5A5F2]";

export default function CreateCustomerBasePanel({
  open,
  onClose,
  onCreated,
  editBase = null,
  onUpdated,
}: Props) {
  const router = useRouter();
  const { user, isInternalAdmin, enterCustomerBase } = useWorkspace();

  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<CreateBaseDraft>(emptyCreateBaseDraft);
  const [connectionState, setConnectionState] =
    useState<CustomerConnectionState>(emptyConnectionState);
  // An admin can explicitly reset an old unclaimed invite even if they have
  // already saved the new email on a previous edit.
  const [resetPendingInvitation, setResetPendingInvitation] = useState(false);
  const [creating, setCreating] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [error, setError] = useState("");
  const [createdResult, setCreatedResult] = useState<CreatedBaseResult | null>(
    null,
  );
  // "Fill from chat": what the customer told the founder in a chat.
  const [chatText, setChatText] = useState("");
  const [chatImages, setChatImages] = useState<ChatImage[]>([]);
  const [fillingFromChat, setFillingFromChat] = useState(false);
  const [chatFillResult, setChatFillResult] = useState<ChatFillResult | null>(null);
  // Shown inside the "Fill from chat" box (the step's error sits far below it).
  const [chatError, setChatError] = useState("");
  const [startOrderNow, setStartOrderNow] = useState(false);
  const [matchingLinkedIn, setMatchingLinkedIn] = useState(false);

  const steps = editBase ? EDIT_STEPS : CREATE_STEPS;
  const currentStep = steps[step] ?? steps[0];
  const progress = ((step + 1) / steps.length) * 100;

  const stepCopy = useMemo<Record<StepId, { title: string; description: string }>>(
    () => ({
      owner: {
        title: editBase ? "Customer profile" : "Create the customer profile",
        description: editBase
          ? "Who owns this workspace. Older bases may have no name or role saved, that's fine."
          : "The person who will own this workspace and log in later.",
      },
      business: {
        title: "What is their business called?",
        description:
          "Shown everywhere in Bantico.",
      },
      team: {
        title: "What is their team size?",
        description:
          "Same question as in signup.",
      },
      offering: {
        title: "Business knowledge",
        description:
          "What they sell and who they want to reach. Used to find leads and write messages.",
      },
      tools: {
        title: "What tools are they already using?",
        description:
          "What they use today.",
      },
      workspace: {
        title: editBase ? "Workspace" : "Create their workspace",
        description:
          "Shown when you or the customer open this base.",
      },
      acquisition: {
        title: "What should Bantico run?",
        description:
          "Pick the channels. They start on their own once the accounts are connected.",
      },
      billing: {
        title: "Connect customer billing",
        description:
          "Link a Stripe subscription or a one-time payment.",
      },
      review: {
        title: editBase ? "Review changes" : "Review customer setup",
        description: editBase
          ? "Check everything before saving."
          : "Create the base now. Login and invite come later.",
      },
    }),
    [editBase],
  );

  useEffect(() => {
    let cancelled = false;

    if (!open || !editBase) {
      return () => {
        cancelled = true;
      };
    }

    const loadExistingBase = async () => {
      setLoadingExisting(true);
      setError("");
      setCreatedResult(null);
      setResetPendingInvitation(false);
      setStep(0);

      try {
        const organisationRef = doc(
          db,
          "Organisation",
          editBase.organisationId,
        );

        const workspaceRef = doc(
          db,
          "Organisation",
          editBase.organisationId,
          "WorkSpace",
          editBase.workspaceId,
        );

        const [
          organisationSnapshot,
          workspaceSnapshot,
          linkedinSnapshot,
          ordersSnapshot,
        ] = await Promise.all([
          getDoc(organisationRef),
          getDoc(workspaceRef),
          getDoc(doc(workspaceRef, "integrations", "linkedin")).catch(() => null),
          getDocs(query(collection(workspaceRef, "Agents"), where("type", "==", "icp"))).catch(() => null),
        ]);

        const linkedinData = linkedinSnapshot?.exists()
          ? linkedinSnapshot.data() as Record<string, unknown>
          : {};
        const linkedinConnected =
          Boolean(cleanString(linkedinData.accountId)) && linkedinData.connected !== false;

        // Newest LinkedIn order that isn't deleted or archived.
        const linkedinOrders = (ordersSnapshot?.docs || [])
          .map((item) => ({ id: item.id, data: item.data() as Record<string, unknown> }))
          .filter(({ data }) =>
            data.deleted !== true &&
            data.archived !== true &&
            !readStringArray(data.sources).map((v) => v.toLowerCase()).includes("email"),
          )
          .sort((a, b) => {
            const at = (value: unknown) => {
              const v = value as { toMillis?: () => number } | null;
              return typeof v?.toMillis === "function" ? v.toMillis() : 0;
            };
            return at(b.data.createdAt) - at(a.data.createdAt);
          });
        const latestOrder = linkedinOrders[0];
        const existingOrder = latestOrder
          ? {
              id: latestOrder.id,
              name: cleanString(latestOrder.data.name) || "LinkedIn outreach",
              goal: cleanString(latestOrder.data.goal),
              status: cleanString(latestOrder.data.status).toLowerCase(),
              active: latestOrder.data.active === true,
            }
          : null;

        if (!workspaceSnapshot.exists()) {
          throw new Error("Customer workspace does not exist.");
        }

        const organisationData =
          organisationSnapshot.exists()
            ? organisationSnapshot.data() as Record<string, unknown>
            : {};

        const workspaceData =
          workspaceSnapshot.data() as Record<string, unknown>;

        const workspaceOwner =
          readRecord(workspaceData.pendingOwnerProfile);

        const organisationOwner =
          readRecord(organisationData.pendingOwnerProfile);

        const owner =
          Object.keys(workspaceOwner).length > 0
            ? workspaceOwner
            : organisationOwner;

        const workspaceOffering =
          readRecord(workspaceData.offering);

        const organisationOffering =
          readRecord(organisationData.offering);

        const businessProfile =
          readRecord(workspaceData.businessProfile);

        const workspaceOnboarding =
          readRecord(workspaceData.customerOnboarding);

        const organisationOnboarding =
          readRecord(organisationData.customerOnboarding);

        const existingBilling =
          readRecord(workspaceData.billing);

        const existingBillingType: BillingType =
          cleanString(existingBilling.billingType) === "one_time" ||
          cleanString(existingBilling.paymentType) === "one_time" ||
          cleanString(existingBilling.interval) === "one_time" ||
          Boolean(
            cleanString(existingBilling.stripePaymentId) ||
            cleanString(existingBilling.stripePaymentIntentId) ||
            cleanString(existingBilling.stripeChargeId),
          )
            ? "one_time"
            : "subscription";

        const workspaceAcquisition =
          readRecord(workspaceData.acquisitionPlan);

        const organisationAcquisition =
          readRecord(organisationData.acquisitionPlan);

        const existingAcquisition =
          Object.keys(workspaceAcquisition).length > 0
            ? workspaceAcquisition
            : organisationAcquisition;

        const existingLinkedInAcquisition =
          readRecord(existingAcquisition.linkedin);


        const existingLinkedInDm =
          readRecord(existingLinkedInAcquisition.dmOutreach);



        const rawOffering =
          Object.keys(workspaceOffering).length > 0
            ? workspaceOffering
            : organisationOffering;

        /*
         * Lead discovery reads the customer knowledge from:
         * Organisation/{organisationId}/WorkSpace/{workspaceId}.businessProfile
         *
         * Keep that as the source of truth when editing a base. The older
         * workspace.offering object is only a fallback for existing bases that
         * have not yet populated businessProfile.
         */
        const profileTargetCustomers =
          readStringArray(businessProfile.targetCustomers);
        const profileCustomerProblems =
          readStringArray(businessProfile.customerProblems);
        const profileBuyingSignals =
          readStringArray(businessProfile.buyingSignals);
        const profileTargetDetails =
          readStringArray(businessProfile.targetDetails);
        const profileSourcePages =
          readStringArray(businessProfile.sourcePages);

        const nextOffering: OfferingState = {
          websiteUrl:
            cleanString(businessProfile.websiteUrl) ||
            cleanString(rawOffering.websiteUrl) ||
            cleanString(workspaceData.companyWebsite),
          name:
            cleanString(businessProfile.offering) ||
            cleanString(rawOffering.name),
          type:
            cleanString(businessProfile.offeringType) ||
            cleanString(rawOffering.type) ||
            cleanString(workspaceData.companyType) ||
            cleanString(organisationData.companyType),
          industry:
            cleanString(businessProfile.industry) ||
            cleanString(rawOffering.industry) ||
            cleanString(workspaceData.industry) ||
            cleanString(organisationData.industry),
          description:
            cleanString(businessProfile.description) ||
            cleanString(rawOffering.description),
          targetCustomers:
            profileTargetCustomers.length > 0
              ? profileTargetCustomers
              : readStringArray(rawOffering.targetCustomers),
          problemsSolved:
            profileCustomerProblems.length > 0
              ? profileCustomerProblems
              : readStringArray(rawOffering.problemsSolved),
          buyingSignals:
            profileBuyingSignals.length > 0
              ? profileBuyingSignals
              : readStringArray(rawOffering.buyingSignals),
          targetDetails:
            profileTargetDetails.length > 0
              ? profileTargetDetails
              : readStringArray(rawOffering.targetDetails),
          countries: readStringArray(businessProfile.countries),
          targetLocations: readStringArray(businessProfile.targetLocations),
          excludedIndustries: readStringArray(businessProfile.excludedIndustries),
          companySizeMin: sizeToString(businessProfile.companySizeMin),
          companySizeMax: sizeToString(businessProfile.companySizeMax),
          sourcePages:
            profileSourcePages.length > 0
              ? profileSourcePages
              : readStringArray(rawOffering.sourcePages),
          confidence:
            typeof businessProfile.researchConfidence === "number"
              ? businessProfile.researchConfidence
              : typeof rawOffering.confidence === "number"
                ? rawOffering.confidence
                : null,
          provider:
            cleanString(businessProfile.researchProvider) ||
            cleanString(rawOffering.provider),
          model:
            cleanString(businessProfile.researchModel) ||
            cleanString(rawOffering.model),
          analyzed:
            Boolean(
              cleanString(businessProfile.description) ||
              cleanString(businessProfile.offering),
            ) ||
            rawOffering.analyzed === true,
        };

        const storedFullName =
          cleanString(owner.fullName) ||
          cleanString(owner.name) ||
          cleanString(workspaceData.ownerName) ||
          cleanString(organisationData.ownerName);

        const fullNameParts = storedFullName
          ? storedFullName.split(/\s+/).filter(Boolean)
          : [];

        const firstName =
          cleanString(owner.firstName) ||
          cleanString(workspaceData.ownerFirstName) ||
          cleanString(organisationData.ownerFirstName) ||
          fullNameParts[0] ||
          "";

        const lastName =
          cleanString(owner.lastName) ||
          cleanString(workspaceData.ownerLastName) ||
          cleanString(organisationData.ownerLastName) ||
          (fullNameParts.length > 1 ? fullNameParts.slice(1).join(" ") : "");

        const ownerEmail =
          cleanString(workspaceData.ownerEmail) ||
          cleanString(workspaceData.pendingOwnerEmail) ||
          cleanString(organisationData.ownerEmail) ||
          cleanString(organisationData.pendingOwnerEmail) ||
          cleanString(owner.email);

        const professionalRole =
          (cleanString(owner.professionalRole) ||
            cleanString(workspaceData.professionalRole) ||
            cleanString(organisationData.professionalRole)) as ProfessionalRole | "";

        const businessName =
          cleanString(workspaceData.businessName) ||
          cleanString(workspaceData.companyName) ||
          cleanString(organisationData.businessName) ||
          cleanString(organisationData.companyName) ||
          editBase.companyName;

        const nextDraft: CreateBaseDraft = {
          firstName,
          lastName,
          ownerEmail,
          professionalRole,
          businessName,
          country:
            cleanString(workspaceData.country) ||
            cleanString(organisationData.country) ||
            editBase.country ||
            "United States",
          teamSize:
            cleanString(workspaceData.teamSize) ||
            cleanString(organisationData.teamSize) ||
            "1",
          offering: nextOffering,
          linkedinTargeting: readLinkedInTargeting(businessProfile.linkedinTargeting),
          orderName: existingOrder?.name || "",
          orderGoal: existingOrder?.goal || "",
          tools:
            readStringArray(workspaceData.tools).length > 0
              ? readStringArray(workspaceData.tools)
              : readStringArray(organisationData.tools),
          workspaceName: (() => {
            const storedWorkspaceName =
              cleanString(workspaceData.workspaceName) ||
              cleanString(workspaceData.name);

            return storedWorkspaceName && !looksLikeUrl(storedWorkspaceName)
              ? storedWorkspaceName
              : businessName;
          })(),
          acquisition: {
            durationDays: 30,
            autopilot: true,
            startWhenReady: true,
            linkedinDmOutreach:
              existingLinkedInDm.enabled === true,
            // LinkedIn posting is no longer offered: saving switches it off.
            linkedinPosting: false,
            // Reddit is no longer offered: saving an old base switches it off.
            redditDmOutreach: false,
            redditPosting: false,
          },
          billing: {
            billingType: existingBillingType,
            stripeCustomerId:
              cleanString(existingBilling.stripeCustomerId),
            stripeSubscriptionId:
              cleanString(existingBilling.stripeSubscriptionId),
            priceId:
              cleanString(existingBilling.priceId),
            stripePaymentId:
              cleanString(existingBilling.stripePaymentId) ||
              cleanString(existingBilling.stripePaymentIntentId) ||
              cleanString(existingBilling.stripeChargeId),
            amountPaid:
              existingBilling.amountPaid !== undefined &&
              existingBilling.amountPaid !== null
                ? String(existingBilling.amountPaid)
                : "",
            currency:
              cleanString(existingBilling.currency).toUpperCase() || "USD",
          },
        };

        if (!cancelled) {
          setDraft(nextDraft);
          setConnectionState({
            originalOwnerEmail: ownerEmail.trim().toLowerCase(),
            ownerUid:
              cleanString(workspaceData.ownerUid) ||
              cleanString(organisationData.ownerUid),
            invitedUserUid:
              cleanString(workspaceOnboarding.invitedUserUid) ||
              cleanString(organisationOnboarding.invitedUserUid),
            redditConnected:
              workspaceData.redditConnected === true,
            redditUsername:
              cleanString(workspaceData.redditUsername),
            existingOwnerProfile: owner,
            workspaceOnboarding,
            organisationOnboarding,
            existingBilling,
            linkedinConnected,
            existingOrder,
          });
          // LinkedIn connected = ready to run: start the order on save by default.
          setStartOrderNow(linkedinConnected);

          // Acquisition is now the primary admin control for an existing base.
          // Open here so the admin can immediately start/stop the selected channels.
          setStep(EDIT_STEPS.findIndex((item) => item.id === "acquisition"));
        }
      } catch (cause) {
        if (!cancelled) {
          setError(
            cause instanceof Error
              ? cause.message
              : "Could not load this customer base.",
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingExisting(false);
        }
      }
    };

    void loadExistingBase();

    return () => {
      cancelled = true;
    };
  }, [open, editBase]);

  if (!open) return null;

  function resetAndClose() {
    if (creating || analyzing || fillingFromChat) return;
    setStep(0);
    setDraft(emptyCreateBaseDraft());
    setConnectionState(emptyConnectionState());
    setResetPendingInvitation(false);
    setError("");
    setCreatedResult(null);
    setLoadingExisting(false);
    setChatText("");
    setChatImages([]);
    setChatFillResult(null);
    setChatError("");
    setStartOrderNow(false);
    onClose();
  }

  function patchDraft(patch: Partial<CreateBaseDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    if (error) setError("");
  }

  function patchOffering(patch: Partial<OfferingState>) {
    setDraft((current) => ({
      ...current,
      offering: { ...current.offering, ...patch },
    }));
    if (error) setError("");
  }

  function patchAcquisition(patch: Partial<AcquisitionDraft>) {
    setDraft((current) => ({
      ...current,
      acquisition: { ...current.acquisition, ...patch },
    }));
    if (error) setError("");
  }

  function patchBilling(patch: Partial<BillingDraft>) {
    setDraft((current) => ({
      ...current,
      billing: { ...current.billing, ...patch },
    }));
    if (error) setError("");
  }

  function toggleTool(tool: string) {
    setDraft((current) => {
      if (tool === "I don't use any tools") {
        return {
          ...current,
          tools: current.tools.includes(tool) ? [] : [tool],
        };
      }

      const withoutNone = current.tools.filter(
        (item) => item !== "I don't use any tools",
      );

      return {
        ...current,
        tools: withoutNone.includes(tool)
          ? withoutNone.filter((item) => item !== tool)
          : [...withoutNone, tool],
      };
    });
    if (error) setError("");
  }

  function validateCurrentStep() {
    setError("");

    switch (currentStep.id) {
      case "owner": {
        const email = draft.ownerEmail.trim().toLowerCase();

        if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
          setError("Enter a valid customer email address.");
          return false;
        }

        // Existing customer bases can pre-date the owner-profile fields. Do
        // not force the admin to recreate missing legacy name/role data just
        // to maintain billing or connection state.
        if (editBase) {
          return true;
        }

        if (!draft.firstName.trim() || !draft.lastName.trim()) {
          setError("Enter the customer's first and last name.");
          return false;
        }
        if (!draft.professionalRole) {
          setError("Choose the customer's role.");
          return false;
        }
        return true;
      }

      case "business":
        if (draft.businessName.trim().length < 2) {
          setError("Enter the business name.");
          return false;
        }
        if (!draft.country.trim()) {
          setError("Enter the business country.");
          return false;
        }
        return true;

      case "team":
        if (!draft.teamSize) {
          setError("Choose the team size.");
          return false;
        }
        return true;

      case "offering":
        // Website is optional: stealth companies often don't have one.
        if (draft.offering.websiteUrl.trim() && !isValidUrl(draft.offering.websiteUrl)) {
          setError("Enter a valid website, or leave it empty.");
          return false;
        }
        if (!draft.offering.name.trim()) {
          setError("Enter what the customer is offering.");
          return false;
        }
        if (!draft.offering.description.trim()) {
          setError("Add a short description of what they sell.");
          return false;
        }
        return true;

      case "tools":
        if (draft.tools.length === 0) {
          setError("Choose at least one option.");
          return false;
        }
        return true;

      case "workspace":
        if (!draft.workspaceName.trim()) {
          setError("Enter a workspace name.");
          return false;
        }
        return true;

      case "acquisition": {
        // Acquisition channels are optional during customer-base setup.
        // If none are selected, the saved acquisition plan/control remains disabled
        // and the admin can configure channels later.
        return true;
      }

      case "billing": {
        if (!hasAnyBillingValue(draft.billing)) {
          return true;
        }

        if (draft.billing.billingType === "one_time") {
          const stripeCustomerId = draft.billing.stripeCustomerId.trim();
          const stripePaymentId = draft.billing.stripePaymentId.trim();
          const amountPaid = Number(draft.billing.amountPaid);
          const currency = draft.billing.currency.trim().toUpperCase();

          if (stripeCustomerId && !stripeCustomerId.startsWith("cus_")) {
            setError("Stripe customer ID must start with cus_.");
            return false;
          }

          if (!stripePaymentId || !/^(pi_|ch_)/.test(stripePaymentId)) {
            setError("Stripe payment / charge ID must start with pi_ or ch_.");
            return false;
          }

          if (!Number.isFinite(amountPaid) || amountPaid <= 0) {
            setError("Enter the amount paid for this one-time payment.");
            return false;
          }

          if (!/^[A-Z]{3}$/.test(currency)) {
            setError("Currency must be a 3-letter code such as USD.");
            return false;
          }

          return true;
        }

        if (!hasCompleteBilling(draft.billing)) {
          setError(
            "Add the Stripe customer ID, subscription ID and price ID together.",
          );
          return false;
        }

        if (!draft.billing.stripeCustomerId.trim().startsWith("cus_")) {
          setError("Stripe customer ID must start with cus_.");
          return false;
        }

        if (!draft.billing.stripeSubscriptionId.trim().startsWith("sub_")) {
          setError("Stripe subscription ID must start with sub_.");
          return false;
        }

        if (!draft.billing.priceId.trim().startsWith("price_")) {
          setError("Stripe price ID must start with price_.");
          return false;
        }

        return true;
      }

      default:
        return true;
    }
  }

  function continueFlow() {
    if (!validateCurrentStep()) return;

    if (currentStep.id === "business" && !draft.workspaceName.trim()) {
      setDraft((current) => ({
        ...current,
        workspaceName: current.businessName.trim(),
      }));
    }

    setStep((current) => Math.min(current + 1, steps.length - 1));
  }

  function goBack() {
    setError("");
    setStep((current) => Math.max(0, current - 1));
  }

  async function analyzeWebsite() {
    if (analyzing) return;

    const websiteUrl = normalizeOfferingUrl(draft.offering.websiteUrl);

    if (!websiteUrl || !isValidUrl(websiteUrl)) {
      setError("Enter a valid website first.");
      return;
    }

    if (!ANALYZE_OFFERING_URL) {
      setError(
        "Offering AI endpoint is missing. Set NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_ANALYZE_OFFERING_URL.",
      );
      return;
    }

    if (!user) {
      setError("Your internal admin session is missing.");
      return;
    }

    setAnalyzing(true);
    setError("");

    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120_000);

    try {
      const idToken = await user.getIdToken();
      const response = await fetch(ANALYZE_OFFERING_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          websiteUrl,
          organisationId: INTERNAL_ADMIN_ORGANISATION_ID,
          workspaceId: INTERNAL_ADMIN_WORKSPACE_ID,
          idToken,
          // Don't overwrite Bantico's own Knowledge with the customer's site.
          saveToWorkspace: false,
        }),
        signal: controller.signal,
      });

      const rawBody = await response.text();
      let data: Record<string, unknown> | null = null;

      try {
        data = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : null;
      } catch {
        data = null;
      }

      if (!response.ok) {
        const message =
          typeof data?.message === "string"
            ? data.message
            : typeof data?.error === "string"
              ? data.error
              : `Website analysis failed (${response.status}).`;
        throw new Error(message);
      }

      if (!data) {
        throw new Error("The offering agent returned an invalid response.");
      }

      const asStringArray = (value: unknown) =>
        Array.isArray(value)
          ? value.map((item) => cleanString(item)).filter(Boolean)
          : [];

      patchOffering({
        websiteUrl:
          typeof data.websiteUrl === "string" && data.websiteUrl.trim()
            ? data.websiteUrl.trim()
            : websiteUrl,
        name: cleanString(data.name),
        type: cleanString(data.type),
        industry: cleanString(data.industry),
        description: cleanString(data.description),
        targetCustomers: asStringArray(data.targetCustomers),
        problemsSolved:
          asStringArray(data.problemsSolved).length > 0
            ? asStringArray(data.problemsSolved)
            : asStringArray(data.customerProblems),
        buyingSignals: asStringArray(data.buyingSignals),
        targetDetails: asStringArray(data.targetDetails),
        sourcePages: asStringArray(data.sourcePages),
        confidence: typeof data.confidence === "number" ? data.confidence : null,
        provider: cleanString(data.provider),
        model: cleanString(data.model),
        analyzed: true,
      });
    } catch (cause) {
      console.error("Offering website analysis failed:", cause);
      setError(
        cause instanceof Error ? cause.message : "Could not analyze this website.",
      );
    } finally {
      window.clearTimeout(timeout);
      setAnalyzing(false);
    }
  }

  async function addChatImages(files: File[]) {
    const images = files.filter((file) => file.type.startsWith("image/"));
    if (!images.length) return;
    const room = MAX_CHAT_IMAGES - chatImages.length;
    if (room <= 0) {
      setChatError(`Add at most ${MAX_CHAT_IMAGES} screenshots.`);
      return;
    }
    setChatError("");
    try {
      const added = await Promise.all(
        images.slice(0, room).map(async (file) => ({
          id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
          name: file.name || "Screenshot",
          dataUrl: await imageToDataUrl(file),
        })),
      );
      setChatImages((current) => [...current, ...added].slice(0, MAX_CHAT_IMAGES));
      setChatFillResult(null);
      if (images.length > room) setChatError(`Only the first ${MAX_CHAT_IMAGES} screenshots were added.`);
    } catch (cause) {
      setChatError(cause instanceof Error ? cause.message : "Couldn't read that image.");
    }
  }

  type TermResult = {
    term: string;
    status: "matched" | "multiple" | "no_match" | "error";
    matches: Array<{ id: string; title: string }>;
  };

  /*
   * Bulk LinkedIn matching through the same callable as "Request outreach" on
   * Home (linkedinSearchParameters, with `terms`). The backend removes
   * duplicates, asks Unipile live (cached for a day, 3 terms at a time) and
   * returns per term: matched, multiple or no_match. Nothing is made up here.
   * The customer's own workspace is used when it has LinkedIn; otherwise
   * Bantico's own workspace (a new base has none yet).
   */
  async function matchTermsOnLinkedIn(kind: LinkedInKind, terms: string[]): Promise<TermResult[]> {
    if (!terms.length) return [];
    const call = httpsCallable<
      { organisationId: string; workspaceId: string; type: string; terms: string[] },
      { results?: TermResult[] }
    >(functions, "linkedinSearchParameters", { timeout: 120_000 });
    const targets = [
      ...(editBase && connectionState.linkedinConnected
        ? [{ organisationId: editBase.organisationId, workspaceId: editBase.workspaceId }]
        : []),
      { organisationId: INTERNAL_ADMIN_ORGANISATION_ID, workspaceId: INTERNAL_ADMIN_WORKSPACE_ID },
    ];
    const out: TermResult[] = [];
    for (let i = 0; i < terms.length; i += 40) {
      const chunk = terms.slice(i, i + 40);
      let lastError: unknown = null;
      let done = false;
      for (const target of targets) {
        try {
          const response = await call({ ...target, type: kind, terms: chunk });
          out.push(...(response.data.results || []));
          done = true;
          break;
        } catch (cause) {
          lastError = cause;
        }
      }
      if (!done) throw lastError || new Error("LinkedIn search isn't available.");
    }
    return out;
  }

  /** Matched terms go into the field; everything else into the review list. */
  function applyTermResults(t: LinkedInTargeting, field: LinkedInField, results: TermResult[]): LinkedInTargeting {
    const picks = [...t[field]];
    const settled = new Set(results.map((r) => r.term.toLowerCase()));
    const review = t.review.filter((r) => !(r.field === field && settled.has(r.term.toLowerCase())));
    for (const r of results) {
      const options = (r.matches || []).map((m) => ({ id: String(m.id), label: String(m.title || "") })).filter((m) => m.id && m.label);
      if (r.status === "matched" && options[0]) {
        if (!picks.some((p) => p.id === options[0].id)) picks.push(options[0]);
      } else {
        review.push({ field, term: r.term, status: r.status === "matched" ? "no_match" : r.status, options });
      }
    }
    return { ...t, [field]: picks, review };
  }

  /** Pasted or typed terms for one field ("Owner, Founder, CEO" or one per line). */
  async function addLinkedInTerms(field: LinkedInField, text: string) {
    const current = draft.linkedinTargeting;
    const known = new Set([
      ...current[field].map((p) => p.label.toLowerCase()),
      ...current.review.filter((r) => r.field === field).map((r) => r.term.toLowerCase()),
    ]);
    const terms = splitTerms(text).filter((term) => !known.has(term.toLowerCase()));
    if (!terms.length) return;
    setDraft((c) => ({
      ...c,
      linkedinTargeting: {
        ...c.linkedinTargeting,
        review: [...c.linkedinTargeting.review, ...terms.map((term) => ({ field, term, status: "matching" as const, options: [] }))],
      },
    }));
    try {
      const results = await matchTermsOnLinkedIn(FIELD_KIND[field], terms);
      setDraft((c) => ({ ...c, linkedinTargeting: applyTermResults(c.linkedinTargeting, field, results) }));
    } catch (cause) {
      setDraft((c) => ({
        ...c,
        linkedinTargeting: {
          ...c.linkedinTargeting,
          review: c.linkedinTargeting.review.map((r) =>
            r.field === field && r.status === "matching" && terms.includes(r.term) ? { ...r, status: "error" as const } : r),
        },
      }));
      throw new Error(linkedInErrorText(cause));
    }
  }

  /** "Multiple matches": the entry a person picked. */
  function chooseLinkedInOption(field: LinkedInField, term: string, pick: LinkedInPick) {
    setDraft((c) => {
      const t = c.linkedinTargeting;
      return {
        ...c,
        linkedinTargeting: {
          ...t,
          [field]: t[field].some((p) => p.id === pick.id) ? t[field] : [...t[field], pick],
          review: t.review.filter((r) => !(r.field === field && r.term === term)),
        },
      };
    });
  }

  function dismissLinkedInReview(field: LinkedInField, term: string) {
    setDraft((c) => ({
      ...c,
      linkedinTargeting: {
        ...c.linkedinTargeting,
        review: c.linkedinTargeting.review.filter((r) => !(r.field === field && r.term === term)),
      },
    }));
  }

  /** Translate what the customer said into LinkedIn's own entries. */
  async function matchOnLinkedIn(terms: {
    titles: string[];
    excludedTitles?: string[];
    industries: string[];
    excludedIndustries: string[];
    locations: string[];
    companySizeMin: number | null;
    companySizeMax: number | null;
  }): Promise<LinkedInTargeting> {
    const fields: Array<[LinkedInField, string[]]> = [
      ["titles", terms.titles], ["excludedTitles", terms.excludedTitles || []],
      ["industries", terms.industries], ["excludedIndustries", terms.excludedIndustries],
      ["locations", terms.locations],
    ];
    const results = await Promise.all(fields.map(([field, list]) =>
      matchTermsOnLinkedIn(FIELD_KIND[field], splitTerms(list.join("\n")))));
    let next: LinkedInTargeting = {
      ...emptyLinkedInTargeting(),
      companySizes: sizeBucketsFor(terms.companySizeMin, terms.companySizeMax),
    };
    fields.forEach(([field], i) => { next = applyTermResults(next, field, results[i]); });
    return next;
  }

  /** "Match on LinkedIn" button: match every entry in the form again. */
  async function rematchFromForm() {
    if (matchingLinkedIn) return;
    setMatchingLinkedIn(true);
    setError("");
    try {
      const o = draft.offering;
      const t = draft.linkedinTargeting;
      const terms = (field: LinkedInField, extra: string[] = []) => [
        ...t[field].map((item) => item.label),
        ...t.review.filter((r) => r.field === field).map((r) => r.term),
        ...extra,
      ];
      const next = await matchOnLinkedIn({
        titles: terms("titles"),
        excludedTitles: terms("excludedTitles"),
        industries: terms("industries"),
        excludedIndustries: terms("excludedIndustries", t.excludedIndustries.length ? [] : o.excludedIndustries),
        locations: terms("locations", t.locations.length ? [] : [...o.targetLocations, ...o.countries]),
        companySizeMin: sizeToNumber(o.companySizeMin),
        companySizeMax: sizeToNumber(o.companySizeMax),
      });
      setDraft((current) => ({
        ...current,
        linkedinTargeting: {
          ...next,
          companySizes: current.linkedinTargeting.companySizes.length
            ? current.linkedinTargeting.companySizes
            : next.companySizes,
        },
      }));
    } catch (cause) {
      setError(linkedInErrorText(cause));
    } finally {
      setMatchingLinkedIn(false);
    }
  }

  function patchLinkedInTargeting(patch: Partial<LinkedInTargeting>) {
    setDraft((current) => ({ ...current, linkedinTargeting: { ...current.linkedinTargeting, ...patch } }));
  }

  async function fillFromChat() {
    if (fillingFromChat) return;
    if (!chatText.trim() && chatImages.length === 0) {
      setChatError("Paste the chat or add a screenshot first.");
      return;
    }

    setFillingFromChat(true);
    setError("");
    setChatError("");
    setChatFillResult(null);

    try {
      const call = httpsCallable(functions, "extractCustomerFromChat", { timeout: 120_000 });
      const response = await call({
        text: chatText.trim(),
        images: chatImages.map((image) => image.dataUrl),
      });
      const data = readRecord(response.data);
      const customer = readRecord(data.customer);
      const found = readRecord(customer.offering);
      const channels = readRecord(customer.channels);

      // Only fields the customer actually mentioned are filled; everything
      // else keeps what is already in the form.
      const filled: string[] = [];
      const next: CreateBaseDraft = {
        ...draft,
        offering: { ...draft.offering },
        acquisition: { ...draft.acquisition },
      };
      const text = (label: string, value: unknown, apply: (value: string) => void) => {
        const cleaned = cleanString(value);
        if (!cleaned) return;
        apply(cleaned);
        filled.push(label);
      };
      const list = (label: string, value: unknown, apply: (value: string[]) => void) => {
        const items = readStringArray(value);
        if (!items.length) return;
        apply(items);
        filled.push(label);
      };

      text("First name", customer.firstName, (v) => { next.firstName = v; });
      text("Last name", customer.lastName, (v) => { next.lastName = v; });
      // Never change the email of an existing base from here (invites hang on it).
      if (!editBase && !draft.ownerEmail.trim()) {
        text("Email", customer.email, (v) => { next.ownerEmail = v; });
      }
      const role = cleanString(customer.professionalRole);
      if (PROFESSIONAL_ROLE_OPTIONS.some((option) => option.value === role)) {
        next.professionalRole = role as ProfessionalRole;
        filled.push("Role");
      }
      text("Business name", customer.businessName, (v) => {
        next.businessName = v;
        if (!draft.workspaceName.trim()) next.workspaceName = v;
      });
      text("Country", customer.country, (v) => { next.country = v; });
      const teamSize = cleanString(customer.teamSize);
      if (TEAM_SIZES.some((item) => item.value === teamSize)) {
        next.teamSize = teamSize;
        filled.push("Team size");
      }

      text("What they sell", found.name, (v) => { next.offering.name = v; });
      text("About the business", found.description, (v) => { next.offering.description = v; });
      text("Type", found.type, (v) => { next.offering.type = v; });
      text("Industry", found.industry, (v) => { next.offering.industry = v; });
      text("Website", found.websiteUrl, (v) => { next.offering.websiteUrl = v; });
      list("Ideal customers", found.targetCustomers, (v) => { next.offering.targetCustomers = v; });
      list("Customer problems", found.problemsSolved, (v) => { next.offering.problemsSolved = v; });
      list("Buying signals", found.buyingSignals, (v) => { next.offering.buyingSignals = v; });
      list("Targeting", found.targetDetails, (v) => { next.offering.targetDetails = v; });
      list("Countries", found.countries, (v) => { next.offering.countries = v; });
      list("Cities & regions", found.targetLocations, (v) => { next.offering.targetLocations = v; });
      list("Excluded industries", found.excludedIndustries, (v) => { next.offering.excludedIndustries = v; });
      const sizeMin = sizeToString(found.companySizeMin);
      const sizeMax = sizeToString(found.companySizeMax);
      if (sizeMin || sizeMax) {
        if (sizeMin) next.offering.companySizeMin = sizeMin;
        if (sizeMax) next.offering.companySizeMax = sizeMax;
        filled.push("Company size");
      }

      const foundOrder = readRecord(customer.order);
      text("Order title", foundOrder.name, (v) => { next.orderName = v; });
      text("Order goal", foundOrder.goal, (v) => { next.orderGoal = v; });

      // Channels are only switched on, never off.
      const channelLabels: Array<[keyof AcquisitionDraft, string]> = [
        ["linkedinDmOutreach", "LinkedIn outreach"],
      ];
      for (const [key, label] of channelLabels) {
        if (channels[key] === true && next.acquisition[key] !== true) {
          (next.acquisition as Record<string, unknown>)[key] = true;
          filled.push(label);
        }
      }

      // Translate into LinkedIn's own entries (Unipile), so the order searches
      // exactly what LinkedIn understands.
      let linkedinNote = "";
      try {
        const targeting = await matchOnLinkedIn({
          titles: readStringArray(found.titles),
          excludedTitles: readStringArray(found.excludedTitles),
          industries: readStringArray(found.industries),
          excludedIndustries: next.offering.excludedIndustries,
          locations: [...next.offering.targetLocations, ...next.offering.countries],
          companySizeMin: sizeToNumber(next.offering.companySizeMin),
          companySizeMax: sizeToNumber(next.offering.companySizeMax),
        });
        if (hasLinkedInTargeting(targeting) || targeting.review.length) {
          next.linkedinTargeting = targeting;
          filled.push("LinkedIn targeting");
        }
      } catch (cause) {
        linkedinNote = `Fields are filled, but LinkedIn matching failed: ${linkedInErrorText(cause)}`;
      }

      setDraft(next);
      setChatFillResult({
        filled,
        missing: readStringArray(data.missing),
        notes: cleanString(data.notes),
      });
      if (linkedinNote) setChatError(linkedinNote);
      if (!filled.length) {
        setChatError("Nothing about the customer was found in this chat.");
      }
    } catch (cause) {
      console.error("Fill from chat failed:", cause);
      const code = String((cause as { code?: string })?.code || "").replace("functions/", "");
      const message = cause instanceof Error ? cause.message.trim() : "";
      setChatError(
        code === "not-found" || message.toLowerCase() === "internal"
          ? "The backend function extractCustomerFromChat isn't deployed yet (or isn't exported in functions/index.js)."
          : code === "permission-denied"
            ? "Only the Bantico admin account can use this."
            : code === "unauthenticated"
              ? "Your session expired. Reload the page and sign in again."
              : code === "deadline-exceeded"
                ? "Reading the chat took too long. Try fewer screenshots."
                : message || "Couldn't read the chat. Try again.",
      );
    } finally {
      setFillingFromChat(false);
    }
  }

  async function createCustomerBase() {
    if (!isInternalAdmin || !user || creating) return;
    if (!validateCurrentStep()) return;

    const safeOwnerEmail = draft.ownerEmail.trim().toLowerCase();
    const safeFirstName = draft.firstName.trim();
    const safeLastName = draft.lastName.trim();
    const safeBusinessName = draft.businessName.trim().replace(/\s+/g, " ");
    const safeWorkspaceName =
      draft.workspaceName.trim().replace(/\s+/g, " ") || safeBusinessName;
    const safeCountry = draft.country.trim() || "United States";
    const safeWebsiteUrl = normalizeOfferingUrl(draft.offering.websiteUrl);
    const selectedRole = PROFESSIONAL_ROLE_OPTIONS.find(
      (option) => option.value === draft.professionalRole,
    );
    const selectedTeamSize = TEAM_SIZES.find(
      (item) => item.value === draft.teamSize,
    );
    const usesNoTools =
      draft.tools.length === 1 && draft.tools[0] === "I don't use any tools";

    const offering: OfferingState = {
      ...draft.offering,
      websiteUrl: safeWebsiteUrl,
      name: draft.offering.name.trim(),
      type: draft.offering.type.trim(),
      industry: draft.offering.industry.trim(),
      description: draft.offering.description.trim(),
      targetCustomers: draft.offering.targetCustomers,
      problemsSolved: draft.offering.problemsSolved,
      buyingSignals: draft.offering.buyingSignals,
      targetDetails: draft.offering.targetDetails,
    };

    /*
     * Canonical lead-discovery knowledge:
     * Organisation/{organisationId}/WorkSpace/{workspaceId}.businessProfile
     *
     * Do not create a second knowledge schema. The customer Business settings
     * page reads and writes these exact same fields.
     */
    const businessProfile = {
      offering: offering.name,
      description: offering.description,
      targetCustomers: offering.targetCustomers,
      customerProblems: offering.problemsSolved,
      buyingSignals: offering.buyingSignals,
      targetDetails: offering.targetDetails,
      ...targetingFields(withLinkedInTargeting(offering, draft.linkedinTargeting)),
      linkedinTargeting: savedLinkedInTargeting(draft.linkedinTargeting),
      industry: offering.industry,
      offeringType: offering.type,
      websiteUrl: offering.websiteUrl,
      sourcePages: offering.sourcePages,
      researchConfidence: offering.confidence,
      researchProvider: offering.provider,
      researchModel: offering.model,
      researchedAt: offering.analyzed ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const acquisitionEnabled =
      draft.acquisition.linkedinDmOutreach ||
      draft.acquisition.linkedinPosting ||
      draft.acquisition.redditDmOutreach ||
      draft.acquisition.redditPosting;

    const acquisitionPlan = {
      enabled: acquisitionEnabled,
      autopilot: true,
      controllerMode: "monthly_autopilot",
      durationDays: 30,
      startMode: "when_ready",
      startWhenReady: true,
      linkedin: {
        dmOutreach: {
          enabled: draft.acquisition.linkedinDmOutreach,

          // LinkedIn first touch = connection request + personalized note.
          // The first untouched lead is attempted immediately when outreach
          // starts; the campaign worker continues with one new lead every
          // 30 minutes, up to 28 outreach actions per day.
          firstTouchMode: "connection_request_with_note",
          immediateFirstTouch: true,
          cadenceMinutes: 30,
          dailyLimit: 28,

          // Existing untouched leads are always worked before the autopilot
          // discovers/refills additional prospects.
          existingLeadsFirst: true,
          refillWhenQueueLow: true,
          refillThreshold: 28,
          discoveryBatchSize: 30,

          // One automated opener only. Once the invite + note is sent, Bantico
          // records that person as contacted and leaves replies/follow-up manual.
          automatedMessagesPerLead: 1,
          autoFollowUpsEnabled: false,
          manualFollowUps: true,
          connectionNoteMaxChars: 120,
        },
        posting: {
          enabled: draft.acquisition.linkedinPosting,
        },
      },
      reddit: {
        dmOutreach: {
          enabled: draft.acquisition.redditDmOutreach,

          // Reddit first touch = opener ONLY.
          // The customer product/business is hidden context for deciding what
          // relevant question to ask. The first DM must not pitch, explain, or
          // introduce the customer's brand/product to the prospect.
          //
          // Keep firstTouchMode="reddit_dm" for compatibility with existing
          // dashboard/backend readers. firstTouchStyle carries the new behavior.
          firstTouchMode: "reddit_dm",
          firstTouchStyle: "opener_only",
          firstTouchGoal: "start_conversation",
          mentionCustomerBrandInFirstTouch: false,
          describeCustomerProductInFirstTouch: false,
          pitchCustomerProductInFirstTouch: false,
          allowLinkInFirstTouch: false,
          allowCallOrDemoCtaInFirstTouch: false,
          firstTouchQuestionOnly: true,
          firstTouchMaxWords: 30,
          productIntroductionStage: "after_reply_manual",

          // The worker attempts the first untouched lead immediately, then sends
          // at most one successful new opener per 30-minute run with a hard
          // account-level ceiling of 48 successful DMs/day.
          immediateFirstTouch: true,
          cadenceMinutes: 30,
          dailyLimit: 48,

          // Work the existing untouched queue first. When the queue is
          // exhausted, the Reddit autopilot refills this SAME monthly campaign
          // with newly discovered prospects instead of completing it.
          existingLeadsFirst: true,
          refillWhenQueueLow: true,
          refillThreshold: 10,
          discoveryBatchSize: 10,

          // Only the opener is automated. Product introduction, replies and all
          // follow-up stay manual after the prospect answers.
          automatedMessagesPerLead: 1,
          automatedOpenerOnly: true,
          autoFollowUpsEnabled: false,
          manualFollowUps: true,
        },
        posting: {
          enabled: draft.acquisition.redditPosting,
        },
      },
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const linkedinAcquisitionEnabled =
      draft.acquisition.linkedinDmOutreach ||
      draft.acquisition.linkedinPosting;

    const redditAcquisitionEnabled =
      draft.acquisition.redditDmOutreach ||
      draft.acquisition.redditPosting;

    const acquisitionControl = {
      /*
       * Existing generic fields are the LinkedIn runtime controls.
       * Keep these names for compatibility with the LinkedIn backend/dashboard.
       */
      engineRunning: linkedinAcquisitionEnabled,
      leadDiscovery: draft.acquisition.linkedinDmOutreach,
      campaigns: draft.acquisition.linkedinDmOutreach,
      directOutreach: draft.acquisition.linkedinDmOutreach,
      postOutreach: draft.acquisition.linkedinPosting,
      inboxSync: draft.acquisition.linkedinDmOutreach,

      /*
       * Reddit runs independently from LinkedIn.
       * The dashboard and Reddit backend read these channel-specific flags.
       */
      redditEngineRunning: redditAcquisitionEnabled,
      redditLeadDiscovery: draft.acquisition.redditDmOutreach,
      redditCampaigns: draft.acquisition.redditDmOutreach,
      redditDirectOutreach: draft.acquisition.redditDmOutreach,
      redditPostOutreach: draft.acquisition.redditPosting,
      redditInboxSync: draft.acquisition.redditDmOutreach,

      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    setCreating(true);
    setError("");

    try {
      const organisationRef = doc(collection(db, "Organisation"));
      const workspaceRef = doc(
        collection(db, "Organisation", organisationRef.id, "WorkSpace"),
      );

      const ownerProfile = {
        firstName: safeFirstName,
        lastName: safeLastName,
        fullName: `${safeFirstName} ${safeLastName}`.trim(),
        email: safeOwnerEmail,
        role: "owner",
        professionalRole: draft.professionalRole,
        professionalRoleLabel: selectedRole?.label || "",
        status: "pending_claim",
      };

      const onboarding = {
        source: "admin_manual_customer",
        adminCompleted: true,
        awaitingOwnerClaim: true,
        awaitingRedditConnection: false,
        awaitingLinkedinConnection: true,
        redditConnected: false,
        gmailConnected: false,
        inviteStatus: "not_sent",
        customerAccessStatus: "pending",
        nextStep: "connect_linkedin",
      };

      const batch = writeBatch(db);

      batch.set(organisationRef, {
        id: organisationRef.id,
        organisationId: organisationRef.id,
        currentWorkspaceId: workspaceRef.id,
        defaultWorkspaceId: workspaceRef.id,
        name: safeBusinessName,
        businessName: safeBusinessName,
        companyName: safeBusinessName,
        ownerEmail: safeOwnerEmail,
        pendingOwnerEmail: safeOwnerEmail,
        pendingOwnerProfile: ownerProfile,
        country: safeCountry,
        teamSize: draft.teamSize,
        teamSizeLabel: selectedTeamSize?.label || draft.teamSize,
        offering,
        companyType: offering.type || null,
        industry: offering.industry || null,
        tools: draft.tools,
        usesNoTools,
        status: "onboarding",
        managedByBantico: true,
        createdByInternalAdmin: true,
        createdByUid: user.uid,
        customerOnboarding: onboarding,
        acquisitionPlan,
        acquisitionControl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      batch.set(workspaceRef, {
        id: workspaceRef.id,
        workspaceId: workspaceRef.id,
        organisationId: organisationRef.id,
        name: safeWorkspaceName,
        workspaceName: safeWorkspaceName,
        businessName: safeBusinessName,
        companyName: safeBusinessName,
        ownerEmail: safeOwnerEmail,
        pendingOwnerEmail: safeOwnerEmail,
        pendingOwnerProfile: ownerProfile,
        country: safeCountry,
        teamSize: draft.teamSize,
        teamSizeLabel: selectedTeamSize?.label || draft.teamSize,
        offering,
        businessProfile,
        companyWebsite: safeWebsiteUrl,
        companyType: offering.type || null,
        industry: offering.industry || null,
        tools: draft.tools,
        usesNoTools,
        redditConnected: false,
        gmailConnected: false,
        status: "awaiting_customer_connection",
        active: true,
        configured: false,
        profileConfigured: false,
        managedByBantico: true,
        createdByInternalAdmin: true,
        createdByUid: user.uid,
        customerOnboarding: onboarding,
        acquisitionPlan,
        acquisitionControl,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // First order, so the customer's Home shows it ("Setting up") right away.
      // A brand-new base has no LinkedIn yet, so it always starts as a draft.
      if (draft.acquisition.linkedinDmOutreach) {
        batch.set(
          doc(collection(workspaceRef, "Agents")),
          linkedinOrderDoc(offering, draft.linkedinTargeting, user.uid, false, draft.orderName, draft.orderGoal),
        );
      }

      await batch.commit();

      const createdBase: CustomerBase = {
        id: `${organisationRef.id}:${workspaceRef.id}`,
        organisationId: organisationRef.id,
        workspaceId: workspaceRef.id,
        companyName: safeBusinessName,
        ownerEmail: safeOwnerEmail,
        country: safeCountry,
        logoUrl: null,
        status: "setup",
      };

      setUpRepliesFromChat(organisationRef.id, workspaceRef.id);
      onCreated(createdBase);
      setCreatedResult({
        base: createdBase,
        ownerName: `${safeFirstName} ${safeLastName}`.trim(),
      });
    } catch (cause) {
      console.error("Could not create customer base:", cause);
      setError(
        cause instanceof Error ? cause.message : "Could not create the customer base.",
      );
    } finally {
      setCreating(false);
    }
  }

  // The customer's chat becomes the reply rules (voice, what to say, what never
  // to say). The team approves them right away, which starts the follow-ups and
  // automatic replies on the backend (no "Quick check" email to the customer).
  function setUpRepliesFromChat(organisationId: string, workspaceId: string) {
    const text = chatText.trim();
    if (!text) return;
    const call = httpsCallable(functions, "generateReplyPlaybookNow", { timeout: 300_000 });
    call({ organisationId, workspaceId, text, approve: true }).catch((cause) =>
      console.error("Could not set up replies from the chat:", cause),
    );
  }

  async function updateCustomerBase() {
    if (!editBase || !isInternalAdmin || !user || creating) return;
    if (!validateCurrentStep()) return;

    const safeOwnerEmail = draft.ownerEmail.trim().toLowerCase();
    const safeFirstName = draft.firstName.trim();
    const safeLastName = draft.lastName.trim();
    const safeBusinessName = draft.businessName.trim().replace(/\s+/g, " ");
    const safeWorkspaceName =
      draft.workspaceName.trim().replace(/\s+/g, " ") || safeBusinessName;
    const safeCountry = draft.country.trim() || "United States";
    const safeWebsiteUrl = normalizeOfferingUrl(draft.offering.websiteUrl);

    const selectedRole = PROFESSIONAL_ROLE_OPTIONS.find(
      (option) => option.value === draft.professionalRole,
    );

    const selectedTeamSize = TEAM_SIZES.find(
      (item) => item.value === draft.teamSize,
    );

    const usesNoTools =
      draft.tools.length === 1 &&
      draft.tools[0] === "I don't use any tools";

    const offering: OfferingState = {
      ...draft.offering,
      websiteUrl: safeWebsiteUrl,
      name: draft.offering.name.trim(),
      type: draft.offering.type.trim(),
      industry: draft.offering.industry.trim(),
      description: draft.offering.description.trim(),
      targetCustomers: draft.offering.targetCustomers,
      problemsSolved: draft.offering.problemsSolved,
      buyingSignals: draft.offering.buyingSignals,
      targetDetails: draft.offering.targetDetails,
    };

    /*
     * Save edits back to the exact same WorkSpace.businessProfile path used by
     * the customer's Business settings and lead discovery.
     */
    const businessProfile = {
      offering: offering.name,
      description: offering.description,
      targetCustomers: offering.targetCustomers,
      customerProblems: offering.problemsSolved,
      buyingSignals: offering.buyingSignals,
      targetDetails: offering.targetDetails,
      ...targetingFields(withLinkedInTargeting(offering, draft.linkedinTargeting)),
      linkedinTargeting: savedLinkedInTargeting(draft.linkedinTargeting),
      industry: offering.industry,
      offeringType: offering.type,
      websiteUrl: offering.websiteUrl,
      sourcePages: offering.sourcePages,
      researchConfidence: offering.confidence,
      researchProvider: offering.provider,
      researchModel: offering.model,
      researchedAt: offering.analyzed ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const acquisitionEnabled =
      draft.acquisition.linkedinDmOutreach ||
      draft.acquisition.linkedinPosting ||
      draft.acquisition.redditDmOutreach ||
      draft.acquisition.redditPosting;

    const acquisitionPlan = {
      enabled: acquisitionEnabled,
      autopilot: true,
      controllerMode: "monthly_autopilot",
      durationDays: 30,
      startMode: "when_ready",
      startWhenReady: true,
      linkedin: {
        dmOutreach: {
          enabled: draft.acquisition.linkedinDmOutreach,

          // LinkedIn first touch = connection request + personalized note.
          // The first untouched lead is attempted immediately when outreach
          // starts; the campaign worker continues with one new lead every
          // 30 minutes, up to 28 outreach actions per day.
          firstTouchMode: "connection_request_with_note",
          immediateFirstTouch: true,
          cadenceMinutes: 30,
          dailyLimit: 28,

          // Existing untouched leads are always worked before the autopilot
          // discovers/refills additional prospects.
          existingLeadsFirst: true,
          refillWhenQueueLow: true,
          refillThreshold: 28,
          discoveryBatchSize: 30,

          // One automated opener only. Once the invite + note is sent, Bantico
          // records that person as contacted and leaves replies/follow-up manual.
          automatedMessagesPerLead: 1,
          autoFollowUpsEnabled: false,
          manualFollowUps: true,
          connectionNoteMaxChars: 120,
        },
        posting: {
          enabled: draft.acquisition.linkedinPosting,
        },
      },
      reddit: {
        dmOutreach: {
          enabled: draft.acquisition.redditDmOutreach,

          // Reddit first touch = opener ONLY.
          // The customer product/business is hidden context for deciding what
          // relevant question to ask. The first DM must not pitch, explain, or
          // introduce the customer's brand/product to the prospect.
          //
          // Keep firstTouchMode="reddit_dm" for compatibility with existing
          // dashboard/backend readers. firstTouchStyle carries the new behavior.
          firstTouchMode: "reddit_dm",
          firstTouchStyle: "opener_only",
          firstTouchGoal: "start_conversation",
          mentionCustomerBrandInFirstTouch: false,
          describeCustomerProductInFirstTouch: false,
          pitchCustomerProductInFirstTouch: false,
          allowLinkInFirstTouch: false,
          allowCallOrDemoCtaInFirstTouch: false,
          firstTouchQuestionOnly: true,
          firstTouchMaxWords: 30,
          productIntroductionStage: "after_reply_manual",

          // The worker attempts the first untouched lead immediately, then sends
          // at most one successful new opener per 30-minute run with a hard
          // account-level ceiling of 48 successful DMs/day.
          immediateFirstTouch: true,
          cadenceMinutes: 30,
          dailyLimit: 48,

          // Work the existing untouched queue first. When the queue is
          // exhausted, the Reddit autopilot refills this SAME monthly campaign
          // with newly discovered prospects instead of completing it.
          existingLeadsFirst: true,
          refillWhenQueueLow: true,
          refillThreshold: 10,
          discoveryBatchSize: 10,

          // Only the opener is automated. Product introduction, replies and all
          // follow-up stay manual after the prospect answers.
          automatedMessagesPerLead: 1,
          automatedOpenerOnly: true,
          autoFollowUpsEnabled: false,
          manualFollowUps: true,
        },
        posting: {
          enabled: draft.acquisition.redditPosting,
        },
      },
      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const linkedinAcquisitionEnabled =
      draft.acquisition.linkedinDmOutreach ||
      draft.acquisition.linkedinPosting;

    const redditAcquisitionEnabled =
      draft.acquisition.redditDmOutreach ||
      draft.acquisition.redditPosting;

    const acquisitionControl = {
      /*
       * Existing generic fields are the LinkedIn runtime controls.
       * Keep these names for compatibility with the LinkedIn backend/dashboard.
       */
      engineRunning: linkedinAcquisitionEnabled,
      leadDiscovery: draft.acquisition.linkedinDmOutreach,
      campaigns: draft.acquisition.linkedinDmOutreach,
      directOutreach: draft.acquisition.linkedinDmOutreach,
      postOutreach: draft.acquisition.linkedinPosting,
      inboxSync: draft.acquisition.linkedinDmOutreach,

      /*
       * Reddit runs independently from LinkedIn.
       * The dashboard and Reddit backend read these channel-specific flags.
       */
      redditEngineRunning: redditAcquisitionEnabled,
      redditLeadDiscovery: draft.acquisition.redditDmOutreach,
      redditCampaigns: draft.acquisition.redditDmOutreach,
      redditDirectOutreach: draft.acquisition.redditDmOutreach,
      redditPostOutreach: draft.acquisition.redditPosting,
      redditInboxSync: draft.acquisition.redditDmOutreach,

      updatedAt: serverTimestamp(),
      updatedBy: user.uid,
    };

    const ownerEmailChanged = Boolean(
      connectionState.originalOwnerEmail &&
      safeOwnerEmail !== connectionState.originalOwnerEmail,
    );
    const wantsInviteReset = ownerEmailChanged || resetPendingInvitation;

    // Never detach an actual claimed user by changing a Firestore email.
    // Changing the login address of a claimed account requires a separate
    // authenticated migration of Firebase Auth and workspace membership.
    if (wantsInviteReset && connectionState.ownerUid) {
      setError(
        "This workspace already has a claimed owner. Update their login email through the account migration flow instead.",
      );
      return;
    }

    const resetUnclaimedInvite = wantsInviteReset && !connectionState.ownerUid;
    // An invitation is not a claimed customer account. Only ownerUid is
    // assigned when the customer actually activates the workspace.
    const ownerClaimed = Boolean(connectionState.ownerUid);

    const existingOwnerProfile = connectionState.existingOwnerProfile;
    const effectiveFirstName =
      safeFirstName || cleanString(existingOwnerProfile.firstName);
    const effectiveLastName =
      safeLastName || cleanString(existingOwnerProfile.lastName);
    const effectiveProfessionalRole =
      draft.professionalRole ||
      (cleanString(existingOwnerProfile.professionalRole) as ProfessionalRole | "");
    const effectiveRoleOption = PROFESSIONAL_ROLE_OPTIONS.find(
      (option) => option.value === effectiveProfessionalRole,
    );

    const ownerProfile = {
      ...existingOwnerProfile,
      ...(effectiveFirstName ? { firstName: effectiveFirstName } : {}),
      ...(effectiveLastName ? { lastName: effectiveLastName } : {}),
      ...(effectiveFirstName || effectiveLastName
        ? {
            fullName: [effectiveFirstName, effectiveLastName]
              .filter(Boolean)
              .join(" "),
          }
        : {}),
      ...(safeOwnerEmail ? { email: safeOwnerEmail } : {}),
      role: cleanString(existingOwnerProfile.role) || "owner",
      ...(effectiveProfessionalRole
        ? {
            professionalRole: effectiveProfessionalRole,
            professionalRoleLabel: effectiveRoleOption?.label || "",
          }
        : {}),
      status: ownerClaimed ? "claimed" : "pending_claim",
    };

    const billingConfigured = hasCompleteBilling(draft.billing);
    const billingUserId = resetUnclaimedInvite
      ? ""
      : connectionState.ownerUid ||
        cleanString(connectionState.existingBilling.userId);

    const redditConnected = connectionState.redditConnected;
    const linkedinConnected = connectionState.linkedinConnected;
    const fullyActivated =
      billingConfigured &&
      Boolean(billingUserId) &&
      ownerClaimed &&
      linkedinConnected;

    // Clear the stale invitation on BOTH organisation and workspace. Setting
    // ownerEmail alone previously left invitedUserUid pointing at the old user.
    const invitationResetFields = resetUnclaimedInvite
      ? {
          awaitingOwnerClaim: true,
          inviteStatus: "not_sent",
          customerAccessStatus: "pending",
          invitedUserUid: deleteField(),
          pendingOwnerUid: deleteField(),
          invitedEmail: deleteField(),
          inviteId: deleteField(),
          inviteSentAt: deleteField(),
          invitationSentAt: deleteField(),
        }
      : {};

    const nextWorkspaceOnboarding = {
      ...connectionState.workspaceOnboarding,
      ...(billingConfigured
        ? {
            adminCompleted: true,
            customerAccessStatus: "active",
          }
        : {}),
      ...(ownerClaimed
        ? {
            awaitingOwnerClaim: false,
            inviteStatus: "claimed",
            invitedUserUid: billingUserId,
          }
        : {}),
      ...(redditConnected
        ? {
            awaitingRedditConnection: false,
            redditConnected: true,
          }
        : {}),
      ...(linkedinConnected
        ? { awaitingLinkedinConnection: false }
        : {}),
      ...(billingConfigured && linkedinConnected
        ? { nextStep: deleteField() }
        : {}),
      ...invitationResetFields,
    } as Record<string, unknown>;

    const nextOrganisationOnboarding = {
      ...connectionState.organisationOnboarding,
      ...(billingConfigured
        ? {
            adminCompleted: true,
            customerAccessStatus: "active",
          }
        : {}),
      ...(ownerClaimed
        ? {
            awaitingOwnerClaim: false,
            inviteStatus: "claimed",
            invitedUserUid: billingUserId,
          }
        : {}),
      ...(redditConnected
        ? {
            awaitingRedditConnection: false,
            redditConnected: true,
          }
        : {}),
      ...(linkedinConnected
        ? { awaitingLinkedinConnection: false }
        : {}),
      ...(billingConfigured && linkedinConnected
        ? { nextStep: deleteField() }
        : {}),
      ...invitationResetFields,
    } as Record<string, unknown>;

    const nextBilling = billingConfigured
      ? draft.billing.billingType === "one_time"
        ? {
            ...connectionState.existingBilling,
            billingType: "one_time",
            paymentType: "one_time",
            accessAllowed: true,
            status: "active",
            interval: "one_time",
            stripeCustomerId: draft.billing.stripeCustomerId.trim(),
            stripeSubscriptionId: "",
            priceId: "",
            stripePaymentId: draft.billing.stripePaymentId.trim(),
            stripePaymentIntentId: draft.billing.stripePaymentId
              .trim()
              .startsWith("pi_")
              ? draft.billing.stripePaymentId.trim()
              : "",
            stripeChargeId: draft.billing.stripePaymentId
              .trim()
              .startsWith("ch_")
              ? draft.billing.stripePaymentId.trim()
              : "",
            amountPaid: Number(draft.billing.amountPaid),
            currency: draft.billing.currency.trim().toLowerCase(),
            userId: billingUserId || null,
            cancelAt: null,
            cancelAtPeriodEnd: false,
            canceledAt: null,
            cancellationScheduled: false,
            endedAt: null,
            updatedAt: serverTimestamp(),
          }
        : {
            ...connectionState.existingBilling,
            billingType: "subscription",
            paymentType: "subscription",
            accessAllowed: true,
            status: "active",
            interval:
              cleanString(connectionState.existingBilling.interval) === "one_time"
                ? "month"
                : cleanString(connectionState.existingBilling.interval) || "month",
            stripeCustomerId: draft.billing.stripeCustomerId.trim(),
            stripeSubscriptionId: draft.billing.stripeSubscriptionId.trim(),
            priceId: draft.billing.priceId.trim(),
            stripePaymentId: "",
            stripePaymentIntentId: "",
            stripeChargeId: "",
            amountPaid: null,
            currency: null,
            userId: billingUserId || null,
            cancelAt: null,
            cancelAtPeriodEnd: false,
            canceledAt: null,
            cancellationScheduled: false,
            endedAt: null,
            updatedAt: serverTimestamp(),
          }
      : null;

    setCreating(true);
    setError("");

    try {
      const organisationRef = doc(
        db,
        "Organisation",
        editBase.organisationId,
      );

      const workspaceRef = doc(
        db,
        "Organisation",
        editBase.organisationId,
        "WorkSpace",
        editBase.workspaceId,
      );

      // Verify the live owner state atomically with the update. An old tab must
      // never be allowed to change the email after someone claims the invite.
      await runTransaction(db, async (transaction) => {
        const [liveOrganisationSnapshot, liveWorkspaceSnapshot] = await Promise.all([
          transaction.get(organisationRef),
          transaction.get(workspaceRef),
        ]);
        if (!liveOrganisationSnapshot.exists() || !liveWorkspaceSnapshot.exists()) {
          throw new Error("This customer workspace no longer exists.");
        }
        const liveOrganisation = liveOrganisationSnapshot.data();
        const liveWorkspace = liveWorkspaceSnapshot.data();
        const liveOwnerUid = cleanString(liveWorkspace.ownerUid) ||
          cleanString(liveOrganisation.ownerUid);
        const liveEmail = (cleanString(liveWorkspace.ownerEmail) ||
          cleanString(liveOrganisation.ownerEmail)).toLowerCase();
        if (liveOwnerUid && (resetUnclaimedInvite || liveEmail !== safeOwnerEmail)) {
          throw new Error(
            "This customer already claimed their workspace. Their login email cannot be replaced through an invitation.",
          );
        }
        if (liveOwnerUid !== connectionState.ownerUid) {
          throw new Error("The owner status changed while you were editing. Reopen the customer base and try again.");
        }

        transaction.set(
          organisationRef,
          {
            name: safeBusinessName,
            businessName: safeBusinessName,
            companyName: safeBusinessName,
            ownerEmail: safeOwnerEmail,
            pendingOwnerEmail: safeOwnerEmail,
            pendingOwnerProfile: ownerProfile,
            country: safeCountry,
            teamSize: draft.teamSize,
            teamSizeLabel: selectedTeamSize?.label || draft.teamSize,
            offering,
            companyType: offering.type || null,
            industry: offering.industry || null,
            tools: draft.tools,
            usesNoTools,
            acquisitionPlan,
            acquisitionControl,
            ...(billingConfigured || resetUnclaimedInvite
              ? {
                  customerOnboarding:
                    nextOrganisationOnboarding,
                }
              : {}),
            ...(fullyActivated
              ? { status: "active" }
              : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        transaction.set(
          workspaceRef,
          {
            name: safeWorkspaceName,
            workspaceName: safeWorkspaceName,
            businessName: safeBusinessName,
            companyName: safeBusinessName,
            ownerEmail: safeOwnerEmail,
            pendingOwnerEmail: safeOwnerEmail,
            pendingOwnerProfile: ownerProfile,
            country: safeCountry,
            teamSize: draft.teamSize,
            teamSizeLabel: selectedTeamSize?.label || draft.teamSize,
            offering,
            businessProfile,
            companyWebsite: safeWebsiteUrl,
            companyType: offering.type || null,
            industry: offering.industry || null,
            tools: draft.tools,
            usesNoTools,
            acquisitionPlan,
            acquisitionControl,
            ...(billingConfigured ? { billing: nextBilling, active: true } : {}),
            ...(billingConfigured || resetUnclaimedInvite
              ? { customerOnboarding: nextWorkspaceOnboarding }
              : {}),
            ...(fullyActivated
              ? { status: "active" }
              : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        // LinkedIn order: create it if there is none yet, and start it only
        // when you ticked "Start the order" and their LinkedIn is connected.
        const canStart = startOrderNow && connectionState.linkedinConnected;
        const order = connectionState.existingOrder;
        if (draft.acquisition.linkedinDmOutreach && !order) {
          transaction.set(
            doc(collection(workspaceRef, "Agents")),
            linkedinOrderDoc(offering, draft.linkedinTargeting, user.uid, canStart, draft.orderName, draft.orderGoal),
          );
        }
        // Title and goal can always be updated; they're what the customer sees.
        if (order && (draft.orderName.trim() || draft.orderGoal.trim())) {
          transaction.set(
            doc(workspaceRef, "Agents", order.id),
            {
              ...(draft.orderName.trim() ? { name: draft.orderName.trim().slice(0, 90) } : {}),
              ...(draft.orderGoal.trim() ? { goal: draft.orderGoal.trim().slice(0, 400) } : {}),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        }
        if (order && !(order.active && RUNNING_STATUSES.includes(order.status))) {
          // An order that isn't running yet always follows the latest targeting.
          transaction.set(
            doc(workspaceRef, "Agents", order.id),
            {
              ...orderTargetingFields(offering, draft.linkedinTargeting),
              ...(canStart
                ? { active: true, status: "active", startedAt: serverTimestamp() }
                : {}),
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
        }
      });

      const updatedBase: CustomerBase = {
        ...editBase,
        companyName: safeBusinessName,
        ownerEmail: safeOwnerEmail,
        country: safeCountry,
        status: fullyActivated ? "active" : editBase.status,
      };

      // Close the panel after Firestore succeeds even if the parent refresh
      // callback throws. Previously an exception in onUpdated could leave the
      // modal visibly stuck after the data had already been saved.
      setUpRepliesFromChat(editBase.organisationId, editBase.workspaceId);

      try {
        onUpdated?.(updatedBase);
      } catch (callbackError) {
        console.error("Customer base saved, but parent refresh failed:", callbackError);
      } finally {
        setStep(0);
        setDraft(emptyCreateBaseDraft());
        setConnectionState(emptyConnectionState());
        setResetPendingInvitation(false);
        setError("");
        setCreatedResult(null);
        onClose();
      }
    } catch (cause) {
      console.error("Could not update customer base:", cause);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not update the customer base.",
      );
    } finally {
      setCreating(false);
    }
  }

  function openCreatedBase() {
    if (!createdResult) return;
    const entered = enterCustomerBase({
      organisationId: createdResult.base.organisationId,
      workspaceId: createdResult.base.workspaceId,
      companyName: createdResult.base.companyName,
    });
    if (!entered) return;
    router.push("/admin/dashboard");
  }

  const copy = stepCopy[currentStep.id];

  return (
    <>
      <button
        type="button"
        aria-label="Close create customer base panel"
        className="fixed inset-0 z-[99990] cursor-default bg-black/[0.16]"
        onClick={resetAndClose}
      />

      <aside
        className="fixed bottom-[8px] right-[8px] top-[8px] z-[99999] w-[min(1000px,calc(100vw-245px))] overflow-hidden rounded-[10px] border border-[#E4E4E4] bg-white text-[13px] text-[#4D4D4D] shadow-[0_16px_48px_rgba(0,0,0,0.12)] max-md:left-[8px] max-md:right-[8px] max-md:w-auto"
        role="dialog"
        aria-modal="true"
        aria-label={editBase ? "Edit customer base" : "Create customer base"}
      >
        <div className="flex h-full flex-col bg-white">
          <header className="flex h-[56px] shrink-0 items-center justify-between border-b border-[#EDEDED] px-5">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="truncate text-[14px] font-[500] text-[#171717]">
                  {createdResult
                    ? "Customer base created"
                    : editBase
                      ? "Edit customer base"
                      : "Create customer base"}
                </h2>
                {!createdResult ? (
                  <span className="rounded-[5px] border border-[#EDEDED] px-1.5 py-0 font-mono text-[11px] text-[#707070]">
                    {step + 1}/{steps.length}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[12px] text-[#8F8F8F]">
                {createdResult
                  ? "The workspace is ready for internal admin work. Customer access stays pending."
                  : editBase
                    ? "Change what's saved for this customer."
                    : "Set up a customer workspace."}
              </p>
            </div>

            <button
              type="button"
              onClick={resetAndClose}
              disabled={creating || analyzing || loadingExisting || fillingFromChat || matchingLinkedIn}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] text-[#707070] transition hover:bg-[#F4F4F4] hover:text-[#171717] disabled:opacity-40"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {!createdResult ? (
            <div className="h-[2px] shrink-0 bg-[#F2F2F2]">
              <div
                className="h-full bg-[#3ECF8E] transition-[width] duration-200"
                style={{ width: `${progress}%` }}
              />
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-hidden">
            {loadingExisting ? (
              <div className="flex h-full items-center justify-center text-[12.5px] text-[#8A8B90]">
                Loading customer base…
              </div>
            ) : createdResult ? (
              <CreatedState
                result={createdResult}
                onOpenDashboard={openCreatedBase}
                onClose={resetAndClose}
              />
            ) : (
              <div className="grid h-full min-h-0 grid-cols-[200px_minmax(0,1fr)] max-md:grid-cols-1">
                <nav className="border-r border-[#EDEDED] bg-white p-3 max-md:hidden">
                  <div className="flex flex-col gap-1">
                    {steps.map((item, index) => {
                      const done = index < step;
                      const active = index === step;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          disabled={!editBase || creating || analyzing || loadingExisting}
                          onClick={() => {
                            if (!editBase) return;
                            setError("");
                            setStep(index);
                          }}
                          className={`flex h-8 w-full items-center gap-2.5 rounded-[6px] border-0 px-2.5 text-left text-[13px] font-[400] shadow-none outline-none ring-0 transition focus:outline-none focus-visible:outline-none ${
                            active
                              ? "bg-[#F4F4F4] !font-[500] text-[#171717]"
                              : editBase
                                ? "text-[#707070] hover:bg-[#F6F6F6]"
                                : done
                                  ? "text-[#707070]"
                                  : "text-[#8A8A8A]"
                          } disabled:cursor-default disabled:hover:bg-transparent`}
                        >
                          <span
                            className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[10.5px] font-[500] ${
                              done
                                ? "bg-[#3ECF8E] text-white"
                                : active
                                  ? "border border-[#171717] bg-white text-[#171717]"
                                  : "border border-[#DFDFDF] bg-white text-[#8F8F8F]"
                            }`}
                          >
                            {done ? <Check className="h-3.5 w-3.5" strokeWidth={2.5} /> : index + 1}
                          </span>
                          {item.label}
                        </button>
                      );
                    })}
                  </div>
                </nav>

                <section className="min-h-0 overflow-y-auto px-8 py-6 max-md:px-5 max-md:py-5">
                  <div className="max-w-[720px]">
                    <div className="mb-6">
                      <h3 className="text-[18px] font-[500] leading-[26px] text-[#171717]">
                        {copy.title}
                      </h3>
                      <p className="mt-1 max-w-[570px] text-[13px] leading-[20px] text-[#707070]">
                        {copy.description}
                      </p>
                    </div>

                    {(currentStep.id === "owner" && !editBase) || currentStep.id === "offering" ? (
                      <ChatFillBox
                        text={chatText}
                        onTextChange={(value) => {
                          setChatText(value);
                          setChatFillResult(null);
                        }}
                        images={chatImages}
                        onAddImages={(files) => void addChatImages(files)}
                        onRemoveImage={(id) => {
                          setChatImages((current) => current.filter((image) => image.id !== id));
                          setChatFillResult(null);
                        }}
                        filling={fillingFromChat}
                        onFill={() => void fillFromChat()}
                        result={chatFillResult}
                        error={chatError}
                      />
                    ) : null}
                    {currentStep.id === "owner" ? (
                      <OwnerStep
                        draft={draft}
                        patchDraft={patchDraft}
                        editing={Boolean(editBase)}
                        hasClaimedOwner={Boolean(connectionState.ownerUid)}
                        resetPendingInvitation={resetPendingInvitation}
                        onResetPendingInvitationChange={setResetPendingInvitation}
                      />
                    ) : null}
                    {currentStep.id === "business" ? (
                      <BusinessStep draft={draft} patchDraft={patchDraft} />
                    ) : null}
                    {currentStep.id === "team" ? (
                      <TeamStep draft={draft} patchDraft={patchDraft} />
                    ) : null}
                    {currentStep.id === "offering" ? (
                      <>
                        <OfferingStep
                          draft={draft}
                          patchOffering={patchOffering}
                          analyzing={analyzing}
                          onAnalyze={() => void analyzeWebsite()}
                        />
                        <LinkedInTargetingSection
                          value={draft.linkedinTargeting}
                          onChange={patchLinkedInTargeting}
                          onAdd={addLinkedInTerms}
                          onChoose={chooseLinkedInOption}
                          onDismiss={dismissLinkedInReview}
                          onRematch={() => void rematchFromForm()}
                          matching={matchingLinkedIn || fillingFromChat}
                        />
                      </>
                    ) : null}
                    {currentStep.id === "tools" ? (
                      <ToolsStep draft={draft} toggleTool={toggleTool} />
                    ) : null}
                    {currentStep.id === "workspace" ? (
                      <WorkspaceStep draft={draft} patchDraft={patchDraft} />
                    ) : null}
                    {currentStep.id === "acquisition" ? (
                      <AcquisitionStep
                        draft={draft}
                        patchAcquisition={patchAcquisition}
                        editing={Boolean(editBase)}
                        connectionState={connectionState}
                        startOrderNow={startOrderNow}
                        onStartOrderNowChange={setStartOrderNow}
                        patchDraft={patchDraft}
                      />
                    ) : null}
                    {currentStep.id === "billing" ? (
                      <BillingStep
                        draft={draft}
                        patchBilling={patchBilling}
                        connectionState={connectionState}
                      />
                    ) : null}
                    {currentStep.id === "review" ? (
                      <ReviewStep
                        draft={draft}
                        editing={Boolean(editBase)}
                        connectionState={connectionState}
                        startOrderNow={startOrderNow}
                      />
                    ) : null}

                    {error ? (
                      <div className="mt-5 rounded-[6px] border border-[#F3C8C8] bg-white px-3 py-2 text-[12.5px] leading-[18px] text-[#CE2C31]">
                        {error}
                      </div>
                    ) : null}
                  </div>
                </section>
              </div>
            )}
          </div>

          {!createdResult ? (
            <footer className="flex h-[56px] shrink-0 items-center justify-between border-t border-[#EDEDED] bg-white px-5">
              <button
                type="button"
                onClick={step === 0 ? resetAndClose : goBack}
                disabled={creating || analyzing || loadingExisting || fillingFromChat || matchingLinkedIn}
                className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:opacity-45"
              >
                {step > 0 ? <ArrowLeft className="h-3.5 w-3.5" /> : null}
                {step === 0 ? "Cancel" : "Back"}
              </button>

              {currentStep.id === "review" ? (
                <button
                  type="button"
                  onClick={() =>
                    void (
                      editBase
                        ? updateCustomerBase()
                        : createCustomerBase()
                    )
                  }
                  disabled={creating || analyzing || loadingExisting || fillingFromChat || matchingLinkedIn}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#A593EA] bg-[#B5A5F2] px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#A996EE] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {creating
                    ? editBase
                      ? "Saving changes…"
                      : "Creating base…"
                    : editBase
                      ? "Save changes"
                      : "Create customer base"}
                  {!creating ? <ChevronRight className="h-3.5 w-3.5" /> : null}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={continueFlow}
                  disabled={creating || analyzing || loadingExisting || fillingFromChat || matchingLinkedIn}
                  className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#A593EA] bg-[#B5A5F2] px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#A996EE] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Continue
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              )}
            </footer>
          ) : null}
        </div>
      </aside>
    </>
  );
}

function ChatFillBox({
  text,
  onTextChange,
  images,
  onAddImages,
  onRemoveImage,
  filling,
  onFill,
  result,
  error,
}: {
  text: string;
  onTextChange: (value: string) => void;
  images: ChatImage[];
  onAddImages: (files: File[]) => void;
  onRemoveImage: (id: string) => void;
  filling: boolean;
  onFill: () => void;
  result: ChatFillResult | null;
  error: string;
}) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);

  return (
    <div
      className={`mb-6 rounded-[8px] border bg-white p-4 transition ${
        dragging ? "border-[#3ECF8E]" : "border-[#EDEDED]"
      }`}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        onAddImages(Array.from(event.dataTransfer.files));
      }}
    >
      <div className="flex items-start gap-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] border border-[#EDEDED] bg-white text-[#707070]">
          <MessageSquareText className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-[500] text-[#171717]">Fill from chat</p>
          <p className="mt-0.5 text-[12.5px] leading-[18px] text-[#707070]">
            Paste what the customer told you, or drop screenshots of the chat. Only what
            they actually said is filled in. Check the fields before saving.
          </p>
        </div>
      </div>

      <textarea
        rows={5}
        className={textareaClass}
        value={text}
        onChange={(event) => onTextChange(event.target.value)}
        onPaste={(event) => {
          const files = Array.from(event.clipboardData.files).filter((file) =>
            file.type.startsWith("image/"),
          );
          if (files.length) {
            event.preventDefault();
            onAddImages(files);
          }
        }}
        placeholder="Paste the Reddit / LinkedIn / WhatsApp chat here, or paste a screenshot (⌘V)"
        disabled={filling}
      />

      {images.length ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {images.map((image) => (
            <div
              key={image.id}
              className="relative h-16 w-16 overflow-hidden rounded-[6px] border border-[#EDEDED] bg-white"
              title={image.name}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={image.dataUrl} alt="" className="h-full w-full object-cover object-top" />
              <button
                type="button"
                onClick={() => onRemoveImage(image.id)}
                disabled={filling}
                className="absolute right-0.5 top-0.5 grid h-5 w-5 place-items-center rounded-[4px] border border-[#DFDFDF] bg-white text-[#707070] hover:text-[#171717]"
                aria-label="Remove screenshot"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-3 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={filling || images.length >= MAX_CHAT_IMAGES}
          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ImagePlus className="h-3.5 w-3.5" />
          Add screenshots
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(event) => {
            onAddImages(Array.from(event.target.files || []));
            event.target.value = "";
          }}
        />
        <button
          type="button"
          onClick={onFill}
          disabled={filling || (!text.trim() && images.length === 0)}
          className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {filling ? "Reading chat…" : "Fill fields"}
        </button>
      </div>

      {error ? (
        <div className="mt-3 rounded-[6px] border border-[#F3C8C8] bg-white px-3 py-2 text-[12.5px] leading-[18px] text-[#CE2C31]">
          {error}
        </div>
      ) : null}

      {result && result.filled.length ? (
        <div className="mt-3 flex flex-col gap-1.5 border-t border-[#EEEEEE] pt-3 text-[12.5px] leading-[18px]">
          <p className="text-[#18794E]">
            <Check className="mr-1 inline h-3.5 w-3.5" />
            Filled {result.filled.length} {result.filled.length === 1 ? "field" : "fields"}: {result.filled.join(", ")}
          </p>
          {result.missing.length ? (
            <p className="text-[#707070]">
              <span className="font-[500] text-[#171717]">Not in the chat:</span> {result.missing.join(", ")}
            </p>
          ) : null}
          {result.notes ? (
            <p className="text-[#707070]">
              <span className="font-[500] text-[#171717]">Also said:</span> {result.notes}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LinkedInTargetingSection({
  value,
  onChange,
  onAdd,
  onChoose,
  onDismiss,
  onRematch,
  matching,
}: {
  value: LinkedInTargeting;
  onChange: (patch: Partial<LinkedInTargeting>) => void;
  onAdd: (field: LinkedInField, text: string) => Promise<void>;
  onChoose: (field: LinkedInField, term: string, pick: LinkedInPick) => void;
  onDismiss: (field: LinkedInField, term: string) => void;
  onRematch: () => void;
  matching: boolean;
}) {
  const rows: Array<{ field: LinkedInField; label: string; empty: string; placeholder: string }> = [
    { field: "titles", label: "Job titles", empty: "Any job title", placeholder: "Add or paste job titles, e.g. Owner, Founder, CEO" },
    { field: "excludedTitles", label: "Exclude job titles", empty: "None excluded", placeholder: "Add or paste job titles to skip" },
    { field: "industries", label: "Industries", empty: "Any industry", placeholder: "Add or paste industries" },
    { field: "excludedIndustries", label: "Exclude industries", empty: "None excluded", placeholder: "Add or paste industries to exclude" },
    { field: "locations", label: "Locations", empty: "Anywhere", placeholder: "Add or paste countries or cities" },
  ];

  return (
    <div className="mt-6 border-t border-[#EEEEEE] pt-6">
      <div className="mb-4 flex items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-[500] text-[#171717]">LinkedIn targeting</p>
          <p className="mt-1 text-[13px] leading-[19px] text-[#707070]">
            LinkedIn&apos;s own entries, matched through Unipile. This is exactly what the order
            searches for. Paste a whole list, separated by commas or one per line.
          </p>
        </div>
        <button
          type="button"
          onClick={onRematch}
          disabled={matching}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Sparkles className="h-3.5 w-3.5" />
          {matching ? "Matching…" : "Match on LinkedIn"}
        </button>
      </div>

      <div className="flex flex-col gap-4">
        {rows.map((row) => (
          <PickRow
            key={row.field}
            label={row.label}
            empty={row.empty}
            placeholder={row.placeholder}
            items={value[row.field]}
            review={value.review.filter((r) => r.field === row.field)}
            disabled={matching}
            onRemove={(id) => onChange({ [row.field]: value[row.field].filter((item) => item.id !== id) } as Partial<LinkedInTargeting>)}
            onAdd={(text) => onAdd(row.field, text)}
            onChoose={(term, pick) => onChoose(row.field, term, pick)}
            onDismiss={(term) => onDismiss(row.field, term)}
          />
        ))}

        <div>
          <FieldLabel>Company size (LinkedIn ranges)</FieldLabel>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {LINKEDIN_COMPANY_SIZES.map((bucket) => {
              const on = value.companySizes.includes(bucket.label);
              return (
                <button
                  key={bucket.label}
                  type="button"
                  disabled={matching}
                  aria-pressed={on}
                  onClick={() =>
                    onChange({
                      companySizes: on
                        ? value.companySizes.filter((size) => size !== bucket.label)
                        : LINKEDIN_COMPANY_SIZES.map((b) => b.label).filter(
                            (label) => label === bucket.label || value.companySizes.includes(label),
                          ),
                    })
                  }
                  className={`inline-flex h-7 items-center gap-1 rounded-[6px] border px-2 text-[12.5px] transition ${
                    on
                      ? "border-[#3ECF8E] bg-white text-[#171717]"
                      : "border-[#DFDFDF] bg-white text-[#8F8F8F] hover:border-[#CFCFCF]"
                  }`}
                >
                  {on ? <Check className="h-3 w-3 text-[#18794E]" /> : null}
                  {bucket.label}
                </button>
              );
            })}
          </div>
          <span className="mt-1.5 block text-[12.5px] leading-[18px] text-[#8A8A8A]">
            {value.companySizes.length ? `${value.companySizes.length} ranges selected` : "Any company size"}
          </span>
        </div>

        {value.unmatched.length ? (
          <div className="rounded-[6px] border border-[#EDEDED] bg-white px-3 py-2 text-[12.5px] leading-[18px] text-[#707070]">
            <span className="font-[500] text-[#171717]">Not on LinkedIn&apos;s lists:</span>{" "}
            {value.unmatched.join(", ")}. These aren&apos;t used in the LinkedIn search.
          </div>
        ) : null}
      </div>
    </div>
  );
}

const REVIEW_STATUS: Record<LinkedInReview["status"], { label: string; color: string }> = {
  matching: { label: "Matching", color: "#8F8F8F" },
  multiple: { label: "Multiple matches", color: "#AD5700" },
  no_match: { label: "No match", color: "#CE2C31" },
  error: { label: "Couldn't check", color: "#CE2C31" },
};

function PickRow({
  label,
  empty,
  placeholder,
  items,
  review,
  disabled,
  onRemove,
  onAdd,
  onChoose,
  onDismiss,
}: {
  label: string;
  empty: string;
  placeholder: string;
  items: LinkedInPick[];
  review: LinkedInReview[];
  disabled: boolean;
  onRemove: (id: string) => void;
  onAdd: (text: string) => Promise<void>;
  onChoose: (term: string, pick: LinkedInPick) => void;
  onDismiss: (term: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");

  const add = async (text = term) => {
    if (busy || splitTerms(text).length === 0) return;
    setBusy(true);
    setNote("");
    setTerm("");
    try {
      await onAdd(text);
    } catch (cause) {
      setNote(cause instanceof Error ? cause.message : "LinkedIn search isn't available right now.");
    } finally {
      setBusy(false);
    }
  };

  const open = review.filter((r) => r.status !== "matching");
  const pending = review.filter((r) => r.status === "matching");

  return (
    <div>
      <FieldLabel>{label}</FieldLabel>
      <div className="mt-1.5 flex min-h-8 flex-wrap items-center gap-1.5">
        {items.length || review.length ? (
          <>
            {items.map((item) => (
              <span
                key={item.id}
                className="inline-flex h-6 items-center gap-1 rounded-[5px] bg-[#F2F2F2] pl-2 pr-1 text-[12.5px] text-[#171717]"
                title="Matched on LinkedIn"
              >
                <Check className="h-3 w-3 text-[#18794E]" />
                {item.label}
                <button
                  type="button"
                  onClick={() => onRemove(item.id)}
                  disabled={disabled}
                  className="grid h-4 w-4 place-items-center rounded-[4px] text-[#707070] hover:bg-[#E4E4E4] hover:text-[#171717]"
                  aria-label={`Remove ${item.label}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            {pending.map((r) => (
              <span key={`p-${r.term}`} className="inline-flex h-6 items-center gap-1.5 rounded-[5px] border border-[#EDEDED] bg-white px-2 text-[12.5px] text-[#707070]">
                {r.term}
                <span style={{ color: REVIEW_STATUS.matching.color }}>· Matching…</span>
              </span>
            ))}
          </>
        ) : (
          <span className="text-[12.5px] text-[#8F8F8F]">{empty}</span>
        )}
      </div>

      {open.length ? (
        <div className="mt-2 flex flex-col gap-1.5">
          {open.map((r) => (
            <div key={`r-${r.term}`} className="rounded-[6px] border border-[#EDEDED] bg-white px-2.5 py-2 text-[12.5px] leading-[18px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[#171717]">
                  {r.term} <span style={{ color: REVIEW_STATUS[r.status].color }}>· {REVIEW_STATUS[r.status].label}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onDismiss(r.term)}
                  disabled={disabled}
                  className="grid h-5 w-5 shrink-0 place-items-center rounded-[4px] text-[#707070] hover:bg-[#F2F2F2] hover:text-[#171717]"
                  aria-label={`Remove ${r.term}`}
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
              {r.status === "multiple" && r.options.length ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {r.options.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      disabled={disabled}
                      onClick={() => onChoose(r.term, option)}
                      className="inline-flex h-6 items-center rounded-[5px] border border-[#DFDFDF] bg-white px-2 text-[12.5px] text-[#171717] transition hover:bg-[#FAFAFA] disabled:opacity-50"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              ) : null}
              {r.status === "no_match" ? (
                <span className="mt-0.5 block text-[12px] text-[#8A8A8A]">LinkedIn has no entry for this. It isn&apos;t used in the search.</span>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-1.5 flex items-center gap-2">
        <input
          className={inputClass.replace("mt-1.5 ", "")}
          value={term}
          disabled={disabled}
          onChange={(event) => setTerm(event.target.value)}
          onPaste={(event) => {
            const text = event.clipboardData.getData("text");
            // A pasted list is matched right away; a single word just lands in the box.
            if (/[,;\n\r\t]/.test(text)) {
              event.preventDefault();
              void add(`${term}\n${text}`);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void add();
            }
          }}
          placeholder={placeholder}
        />
        <button
          type="button"
          onClick={() => void add()}
          disabled={disabled || busy || splitTerms(term).length === 0}
          className="inline-flex h-8 shrink-0 items-center rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Matching…" : "Add"}
        </button>
      </div>
      {note ? <span className="mt-1 block text-[12px] text-[#8A8A8A]">{note}</span> : null}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[12.5px] font-[500] leading-4 text-[#171717]">
      {children}
    </span>
  );
}

type DropdownOption = {
  value: string;
  label: string;
};

function SelectDropdown({
  value,
  options,
  placeholder,
  onChange,
}: {
  value: string;
  options: readonly DropdownOption[];
  placeholder: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((option) => option.value === value);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  return (
    <div ref={rootRef} className="relative mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={`flex h-8 w-full items-center justify-between rounded-[6px] border bg-white px-2.5 text-left text-[13px] outline-none transition ${
          open
            ? "border-[#B5A5F2]"
            : "border-[#DFDFDF] hover:border-[#CFCFCF]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={selected ? "text-[#171717]" : "text-[#B1B2B6]"}>
          {selected?.label || placeholder}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#8D8E93] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-[36px] z-[100020] max-h-[240px] overflow-y-auto rounded-[8px] border border-[#E4E4E4] bg-white p-1 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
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
                className={`flex min-h-8 w-full items-center justify-between rounded-[5px] px-2 text-left text-[13px] transition ${
                  active
                    ? "bg-[#F4F4F4] font-[500] text-[#171717]"
                    : "text-[#171717] hover:bg-[#F6F6F6]"
                }`}
              >
                <span>{option.label}</span>
                {active ? <Check className="h-3.5 w-3.5" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function MultiSelectDropdown({
  values,
  options,
  placeholder,
  onToggle,
}: {
  values: string[];
  options: readonly string[];
  placeholder: string;
  onToggle: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const summary =
    values.length === 0
      ? placeholder
      : values.length === 1
        ? values[0]
        : `${values.length} selected`;

  return (
    <div ref={rootRef} className="relative mt-1.5">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className={`flex min-h-8 w-full items-center justify-between rounded-[6px] border bg-white px-2.5 py-1.5 text-left text-[13px] outline-none transition ${
          open
            ? "border-[#B5A5F2]"
            : "border-[#DFDFDF] hover:border-[#CFCFCF]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={values.length ? "text-[#171717]" : "text-[#B1B2B6]"}>
          {summary}
        </span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-[#8D8E93] transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open ? (
        <div
          role="listbox"
          aria-multiselectable="true"
          className="absolute left-0 right-0 top-[36px] z-[100020] max-h-[260px] overflow-y-auto rounded-[8px] border border-[#E4E4E4] bg-white p-1 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
        >
          {options.map((option) => {
            const active = values.includes(option);
            return (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => onToggle(option)}
                className={`flex min-h-8 w-full items-center justify-between rounded-[5px] px-2 text-left text-[13px] transition ${
                  active
                    ? "bg-[#F4F4F4] font-[500] text-[#171717]"
                    : "text-[#171717] hover:bg-[#F6F6F6]"
                }`}
              >
                <span>{option}</span>
                {active ? <Check className="h-3.5 w-3.5" /> : null}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

function OwnerStep({
  draft,
  patchDraft,
  editing,
  hasClaimedOwner,
  resetPendingInvitation,
  onResetPendingInvitationChange,
}: {
  draft: CreateBaseDraft;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
  editing: boolean;
  hasClaimedOwner: boolean;
  resetPendingInvitation: boolean;
  onResetPendingInvitationChange: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label>
          <FieldLabel>First name</FieldLabel>
          <input
            className={inputClass}
            value={draft.firstName}
            onChange={(event) => patchDraft({ firstName: event.target.value })}
            placeholder="Kevin"
          />
        </label>
        <label>
          <FieldLabel>Last name</FieldLabel>
          <input
            className={inputClass}
            value={draft.lastName}
            onChange={(event) => patchDraft({ lastName: event.target.value })}
            placeholder="Founder"
          />
        </label>
      </div>

      <label>
        <FieldLabel>Owner email</FieldLabel>
        <input
          type="email"
          className={inputClass}
          value={draft.ownerEmail}
          onChange={(event) => patchDraft({ ownerEmail: event.target.value })}
          placeholder="founder@company.com"
        />
      </label>

      {editing && !hasClaimedOwner ? (
        <label className="flex items-start gap-3 rounded-[8px] border border-[#EDEDED] bg-white px-3 py-2.5 text-[13px] leading-[19px] text-[#4D4D4D]">
          <input
            type="checkbox"
            className="mt-1"
            checked={resetPendingInvitation}
            onChange={(event) => onResetPendingInvitationChange(event.target.checked)}
          />
          <span>
            <strong className="block text-black">Reset previous pending invite</strong>
            Use this when an invite was previously sent to a different email.
            Save the changes, then send the new invitation from Customer bases.
          </span>
        </label>
      ) : null}

      <div>
        <FieldLabel>Role</FieldLabel>
        <SelectDropdown
          value={draft.professionalRole}
          options={PROFESSIONAL_ROLE_OPTIONS}
          placeholder="Select role"
          onChange={(value) =>
            patchDraft({ professionalRole: value as ProfessionalRole })
          }
        />
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white px-3.5 py-3 text-[13px] leading-[19px] text-[#707070]">
        {editing
          ? "This page only shows customer profile data already stored in Firestore. If an older base never stored a name or role, leave it blank — you do not need to recreate it to update Billing."
          : "This only prepares the customer profile. Their Bantico login and invite email will be connected later."}
      </div>
    </div>
  );
}

function BusinessStep({
  draft,
  patchDraft,
}: {
  draft: CreateBaseDraft;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
}) {
  return (
    <div className="flex flex-col gap-5">
      <label>
        <FieldLabel>Business name</FieldLabel>
        <input
          className={inputClass}
          value={draft.businessName}
          onChange={(event) => patchDraft({ businessName: event.target.value })}
          placeholder="OddsRabbit"
        />
      </label>
      <label>
        <FieldLabel>Country</FieldLabel>
        <input
          className={inputClass}
          value={draft.country}
          onChange={(event) => patchDraft({ country: event.target.value })}
          placeholder="United States"
        />
      </label>
    </div>
  );
}

function TeamStep({
  draft,
  patchDraft,
}: {
  draft: CreateBaseDraft;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
}) {
  return (
    <div>
      <FieldLabel>Team size</FieldLabel>
      <SelectDropdown
        value={draft.teamSize}
        options={TEAM_SIZES}
        placeholder="Select team size"
        onChange={(value) => patchDraft({ teamSize: value })}
      />
    </div>
  );
}

function OfferingStep({
  draft,
  patchOffering,
  analyzing,
  onAnalyze,
}: {
  draft: CreateBaseDraft;
  patchOffering: (patch: Partial<OfferingState>) => void;
  analyzing: boolean;
  onAnalyze: () => void;
}) {
  const offering = draft.offering;

  return (
    <div className="flex flex-col gap-6">
      <div>
        <FieldLabel>Website (optional)</FieldLabel>
        <div className="mt-1.5 flex items-center gap-2">
          <input
            className={inputClass.replace("mt-1.5 ", "")}
            value={offering.websiteUrl}
            onChange={(event) =>
              patchOffering({ websiteUrl: event.target.value, analyzed: false })
            }
            placeholder="https://company.com"
          />
          <button
            type="button"
            onClick={onAnalyze}
            disabled={analyzing || !offering.websiteUrl.trim()}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {analyzing ? "Analyzing…" : "Analyze"}
          </button>
        </div>
        <p className="mt-2 text-[12.5px] leading-[18px] text-[#8A8A8A]">
          Analyze can prefill the knowledge below. No website (stealth)? Leave it empty and fill from the chat instead.
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label>
          <FieldLabel>Type</FieldLabel>
          <input
            className={inputClass}
            value={offering.type}
            onChange={(event) => patchOffering({ type: event.target.value })}
            placeholder="SaaS"
          />
        </label>

        <label>
          <FieldLabel>Industry</FieldLabel>
          <input
            className={inputClass}
            value={offering.industry}
            onChange={(event) => patchOffering({ industry: event.target.value })}
            placeholder="Software"
          />
        </label>
      </div>

      <div className="border-t border-[#EEEEEE] pt-6">
        <div className="mb-5">
          <p className="text-[14px] font-[500] text-[#171717]">
            Business knowledge
          </p>
          <p className="mt-1 text-[13px] leading-[19px] text-[#707070]">
            Used to find leads and write messages. The customer sees the same fields under Knowledge.
          </p>
        </div>

        <div className="flex flex-col gap-5">
          <label>
            <FieldLabel>What you sell</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.name}
              onChange={(event) => patchOffering({ name: event.target.value })}
              placeholder="Example: AI recruiting platform for sourcing, outreach and candidate tracking."
            />
          </label>

          <label>
            <FieldLabel>About your business</FieldLabel>
            <textarea
              rows={4}
              className={textareaClass}
              value={offering.description}
              onChange={(event) =>
                patchOffering({ description: event.target.value })
              }
              placeholder="Explain what the product does, how it works, and what makes it useful."
            />
          </label>

          <label>
            <FieldLabel>Ideal customers</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.targetCustomers.join(", ")}
              onChange={(event) =>
                patchOffering({
                  targetCustomers: splitList(event.target.value),
                })
              }
              placeholder="startup founders, recruiters, agencies, B2B SaaS teams"
            />
            <span className="mt-1.5 block text-[12.5px] leading-[18px] text-[#8A8A8A]">
              Separate multiple values with commas or new lines.
            </span>
          </label>

          <label>
            <FieldLabel>Customer problems</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.problemsSolved.join(", ")}
              onChange={(event) =>
                patchOffering({
                  problemsSolved: splitList(event.target.value),
                })
              }
              placeholder="manual prospecting, finding qualified buyers, slow outreach"
            />
            <span className="mt-1.5 block text-[12.5px] leading-[18px] text-[#8A8A8A]">
              What they help their customers with.
            </span>
          </label>

          <label>
            <FieldLabel>Buying signals</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.buyingSignals.join(", ")}
              onChange={(event) =>
                patchOffering({
                  buyingSignals: splitList(event.target.value),
                })
              }
              placeholder="asking for recommendations, looking for an alternative, unhappy with a current tool"
            />
          </label>

          <label>
            <FieldLabel>Targeting</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.targetDetails.join(", ")}
              onChange={(event) =>
                patchOffering({
                  targetDetails: splitList(event.target.value),
                })
              }
              placeholder="Singapore, SME, bookkeeping, payroll, CRM"
            />
          </label>
        </div>
      </div>

    </div>
  );
}

function ToolsStep({
  draft,
  toggleTool,
}: {
  draft: CreateBaseDraft;
  toggleTool: (tool: string) => void;
}) {
  return (
    <div>
      <FieldLabel>Tools</FieldLabel>
      <MultiSelectDropdown
        values={draft.tools}
        options={TOOL_OPTIONS}
        placeholder="Select tools"
        onToggle={toggleTool}
      />
      {draft.tools.length ? (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {draft.tools.map((tool) => (
            <span
              key={tool}
              className="rounded-[5px] bg-[#F2F2F2] px-2 py-0.5 text-[12px] font-[500] text-[#4D4D4D]"
            >
              {tool}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function WorkspaceStep({
  draft,
  patchDraft,
}: {
  draft: CreateBaseDraft;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
}) {
  return (
    <label className="block">
      <FieldLabel>Workspace name</FieldLabel>
      <input
        className={inputClass}
        value={draft.workspaceName}
        onChange={(event) => patchDraft({ workspaceName: event.target.value })}
        placeholder={draft.businessName || "Customer workspace"}
      />
      <span className="mt-1.5 block text-[11px] leading-[16px] text-[#A0A1A6]">
        This is the name shown in Bantico when you switch into the customer base.
      </span>
    </label>
  );
}

function orderState(
  editing: boolean,
  connectionState: CustomerConnectionState,
  linkedinOutreach: boolean,
  startOrderNow: boolean,
) {
  const order = editing ? connectionState.existingOrder : null;
  const running = Boolean(order && order.active && RUNNING_STATUSES.includes(order.status));
  if (running) return { label: "Being fulfilled", done: true };
  if (!order && !linkedinOutreach) return { label: "No order", done: false };
  if (startOrderNow && connectionState.linkedinConnected) return { label: "Starts on save", done: true };
  return { label: order ? "Setting up" : "Created as Setting up", done: false };
}

function AcquisitionStep({
  draft,
  patchAcquisition,
  editing,
  connectionState,
  startOrderNow,
  onStartOrderNowChange,
  patchDraft,
}: {
  draft: CreateBaseDraft;
  patchAcquisition: (patch: Partial<AcquisitionDraft>) => void;
  editing: boolean;
  connectionState: CustomerConnectionState;
  startOrderNow: boolean;
  onStartOrderNowChange: (value: boolean) => void;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
}) {
  const acquisition = draft.acquisition;
  const order = editing ? connectionState.existingOrder : null;
  const orderRunning = Boolean(order && order.active && RUNNING_STATUSES.includes(order.status));
  const showOrder = acquisition.linkedinDmOutreach || Boolean(order);
  const state = orderState(editing, connectionState, acquisition.linkedinDmOutreach, startOrderNow);

  const options: Array<{
    key: "linkedinDmOutreach";
    title: string;
    description: string;
    badge: string;
  }> = [
    {
      key: "linkedinDmOutreach",
      title: "LinkedIn connection outreach",
      description:
        "Send a LinkedIn connection request with a personalized first-touch note. The first lead is attempted immediately, then one new lead every 30 minutes. Replies and follow-ups stay manual.",
      badge: "28/day · 30m",
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] border border-[#EDEDED] bg-white text-[#707070]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[13px] font-[500] text-[#171717]">
              30-day acquisition autopilot
            </p>
            <p className="mt-1 text-[13px] leading-[19px] text-[#707070]">
              Configure this customer once. LinkedIn outreach runs for the full
              month, and the queue refills automatically without resetting the
              original 30-day run.
            </p>
          </div>
        </div>
      </div>

      <div>
        <FieldLabel>What Bantico should run · Optional</FieldLabel>
        <p className="mt-1 text-[12.5px] leading-[18px] text-[#8A8A8A]">
          You can continue without selecting a channel and configure this later.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-3 max-sm:grid-cols-1">
          {options.map((option) => {
            const selected = acquisition[option.key];

            return (
              <button
                key={option.key}
                type="button"
                aria-pressed={selected}
                onClick={() =>
                  patchAcquisition({
                    [option.key]: !selected,
                  } as Partial<AcquisitionDraft>)
                }
                className={`min-h-[120px] rounded-[8px] border p-3.5 text-left transition ${
                  selected
                    ? "border-[#3ECF8E] bg-white"
                    : "border-[#EDEDED] bg-white hover:border-[#DCDCDC]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border ${
                      selected
                        ? "border-[#3ECF8E] bg-[#3ECF8E] text-white"
                        : "border-[#D4D4D8] bg-white text-transparent"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span className="rounded-[5px] bg-[#F2F2F2] px-1.5 py-0.5 font-mono text-[11px] text-[#707070]">
                    {option.badge}
                  </span>
                </div>

                <p className="mt-3 text-[13px] font-[500] text-[#171717]">
                  {option.title}
                </p>
                <p className="mt-1 text-[12px] leading-[18px] text-[#707070]">
                  {option.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {showOrder ? (
        <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
                Customer&apos;s order
              </p>
              <p className="mt-1 truncate text-[13px] font-[500] text-[#171717]">
                {orderName(draft.offering, draft.orderName) || order?.name}
              </p>
              <p className="mt-0.5 text-[12.5px] leading-[18px] text-[#707070]">
                Shown on their Home under &quot;Your orders&quot;.{" "}
                {orderRunning
                  ? "It's running."
                  : connectionState.linkedinConnected
                    ? "Their LinkedIn is connected."
                    : "It waits until their LinkedIn is connected."}
              </p>
            </div>
            <span
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-[500] ${
                state.done
                  ? "border-[#3ECF8E]/60 text-[#1F7A52]"
                  : "border-[#E0961A]/60 text-[#A35D00]"
              }`}
            >
              {state.label}
            </span>
          </div>
          <div className="mt-3 flex flex-col gap-3">
            <label>
              <FieldLabel>Order title</FieldLabel>
              <input
                className={inputClass}
                value={draft.orderName}
                maxLength={90}
                onChange={(event) => patchDraft({ orderName: event.target.value })}
                placeholder={orderName(draft.offering)}
              />
            </label>
            <label>
              <FieldLabel>What it&apos;s for</FieldLabel>
              <textarea
                rows={2}
                className={textareaClass}
                value={draft.orderGoal}
                maxLength={400}
                onChange={(event) => patchDraft({ orderGoal: event.target.value })}
                placeholder="e.g. Find the first 10 design partners: 3 months free in exchange for biweekly feedback calls."
              />
            </label>
          </div>
          {editing && !orderRunning ? (
            <label
              className={`mt-3 flex items-start gap-2.5 text-[13px] leading-[19px] ${
                connectionState.linkedinConnected ? "text-[#4D4D4D]" : "text-[#A0A1A6]"
              }`}
            >
              <input
                type="checkbox"
                className="mt-1"
                checked={startOrderNow}
                disabled={!connectionState.linkedinConnected}
                onChange={(event) => onStartOrderNowChange(event.target.checked)}
              />
              <span>
                <strong className="block font-[500] text-[#171717]">Start the order</strong>
                {connectionState.linkedinConnected
                  ? "On by default because their LinkedIn is connected. Outreach starts when you save, and their Home shows it as being fulfilled. Untick to hold it."
                  : "Available once their LinkedIn is connected."}
              </span>
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="rounded-[8px] border border-[#EDEDED] bg-white p-3.5">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
            Duration
          </p>
          <p className="mt-1 text-[13px] font-[500] text-[#171717]">
            30 days
          </p>
        </div>

        <div className="rounded-[8px] border border-[#EDEDED] bg-white p-3.5">
          <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
            Start mode
          </p>
          <p className="mt-1 text-[13px] font-[500] text-[#171717]">
            Automatically when ready
          </p>
        </div>
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white px-3.5 py-3 text-[13px] leading-[19px] text-[#707070]">
        This step stores the monthly acquisition plan on the customer Organisation
        and WorkSpace. For LinkedIn connection outreach, Bantico uses existing
        untouched leads first, sends the first connection request + note immediately
        when outreach starts, then continues at the configured 30-minute cadence.
        The backend controller refills the queue only when needed.
      </div>
    </div>
  );
}

function BillingStep({
  draft,
  patchBilling,
  connectionState,
}: {
  draft: CreateBaseDraft;
  patchBilling: (patch: Partial<BillingDraft>) => void;
  connectionState: CustomerConnectionState;
}) {
  const billingConfigured = hasCompleteBilling(draft.billing);
  const billingUserId =
    connectionState.ownerUid ||
    connectionState.invitedUserUid ||
    cleanString(connectionState.existingBilling.userId);
  const isOneTime = draft.billing.billingType === "one_time";

  return (
    <div className="flex flex-col gap-6">
      <div className="rounded-[6px] border border-[#DFDFDF] bg-white p-0.5">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => patchBilling({ billingType: "subscription" })}
            className={`h-7 rounded-[5px] px-3 text-[13px] font-[500] transition ${
              !isOneTime
                ? "bg-[#F2F2F2] text-[#171717]"
                : "text-[#707070] hover:text-[#55565B]"
            }`}
          >
            Subscription
          </button>
          <button
            type="button"
            onClick={() => patchBilling({ billingType: "one_time" })}
            className={`h-7 rounded-[5px] px-3 text-[13px] font-[500] transition ${
              isOneTime
                ? "bg-[#F2F2F2] text-[#171717]"
                : "text-[#707070] hover:text-[#55565B]"
            }`}
          >
            One-time payment
          </button>
        </div>
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
        <p className="text-[13px] font-[500] text-[#171717]">
          {isOneTime
            ? "Use this for guest payments and non-subscribers"
            : "Paste the three Stripe subscription IDs"}
        </p>
        <p className="mt-1 text-[13px] leading-[19px] text-[#707070]">
          {isOneTime
            ? "No subscription or price ID is required. Add the Stripe payment / charge ID and the amount paid. A Stripe customer ID is optional for guest payments."
            : "Bantico will save the recurring Stripe billing now. If the customer has already claimed the workspace, their Firebase user ID is attached automatically; otherwise it can be attached after they claim."}
        </p>
      </div>

      {isOneTime ? (
        <div className="grid grid-cols-1 gap-5">
          <label>
            <FieldLabel>Stripe customer ID (optional)</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              value={draft.billing.stripeCustomerId}
              onChange={(event) =>
                patchBilling({
                  stripeCustomerId: event.target.value,
                })
              }
              placeholder="cus_..."
              autoComplete="off"
            />
          </label>

          <label>
            <FieldLabel>Stripe payment / charge ID</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              value={draft.billing.stripePaymentId}
              onChange={(event) =>
                patchBilling({
                  stripePaymentId: event.target.value,
                })
              }
              placeholder="pi_... or ch_..."
              autoComplete="off"
            />
          </label>

          <div className="grid grid-cols-[1fr_150px] gap-3 max-sm:grid-cols-1">
            <label>
              <FieldLabel>Amount paid</FieldLabel>
              <input
                className={inputClass}
                value={draft.billing.amountPaid}
                onChange={(event) =>
                  patchBilling({
                    amountPaid: event.target.value,
                  })
                }
                inputMode="decimal"
                placeholder="49"
                autoComplete="off"
              />
            </label>

            <label>
              <FieldLabel>Currency</FieldLabel>
              <input
                className={`${inputClass} uppercase`}
                value={draft.billing.currency}
                onChange={(event) =>
                  patchBilling({
                    currency: event.target.value.toUpperCase(),
                  })
                }
                maxLength={3}
                placeholder="USD"
                autoComplete="off"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5">
          <label>
            <FieldLabel>Stripe customer ID</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              value={draft.billing.stripeCustomerId}
              onChange={(event) =>
                patchBilling({
                  stripeCustomerId: event.target.value,
                })
              }
              placeholder="cus_..."
              autoComplete="off"
            />
          </label>

          <label>
            <FieldLabel>Stripe subscription ID</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              value={draft.billing.stripeSubscriptionId}
              onChange={(event) =>
                patchBilling({
                  stripeSubscriptionId: event.target.value,
                })
              }
              placeholder="sub_..."
              autoComplete="off"
            />
          </label>

          <label>
            <FieldLabel>Stripe price ID</FieldLabel>
            <input
              className={`${inputClass} font-mono`}
              value={draft.billing.priceId}
              onChange={(event) =>
                patchBilling({
                  priceId: event.target.value,
                })
              }
              placeholder="price_..."
              autoComplete="off"
            />
          </label>
        </div>
      )}

      <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
          Bantico will update automatically
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <StatusRow
            label={isOneTime ? "Stripe payment" : "Stripe billing"}
            done={billingConfigured}
            copy={
              billingConfigured
                ? isOneTime
                  ? "Payment recorded"
                  : "Ready"
                : isOneTime
                  ? "Add payment details"
                  : "Add Stripe IDs"
            }
          />
          <StatusRow
            label="Firebase user"
            done={Boolean(billingUserId)}
            copy={
              billingUserId
                ? "Detected automatically"
                : "Customer must claim first"
            }
          />
          <StatusRow
            label="Customer access"
            done={billingConfigured && Boolean(billingUserId)}
            copy={
              billingConfigured && billingUserId
                ? "Will activate"
                : "Waiting"
            }
          />
          <StatusRow
            label="LinkedIn connection"
            done={connectionState.linkedinConnected}
            copy={connectionState.linkedinConnected ? "Connected" : "Not connected"}
          />
          <StatusRow
            label="Onboarding cleanup"
            done={
              billingConfigured &&
              Boolean(billingUserId) &&
              connectionState.linkedinConnected
            }
            copy={
              billingConfigured &&
              billingUserId &&
              connectionState.linkedinConnected
                ? "Will clean stale flags"
                : "Waiting"
            }
          />
        </div>
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white px-3.5 py-3 text-[13px] leading-[19px] text-[#707070]">
        {isOneTime
          ? "One-time customers are treated as paid customers without creating a fake Stripe subscription. Bantico stores the payment reference, amount and currency and can grant access exactly like a subscription customer."
          : "No manual inputs are needed for accessAllowed, billing status, interval, Firebase user ID, customerAccessStatus, awaitingOwnerClaim, LinkedIn connection, or workspace status. Those are derived from the customer's existing Bantico state."}
      </div>
    </div>
  );
}

function ReviewStep({
  draft,
  editing,
  connectionState,
  startOrderNow,
}: {
  draft: CreateBaseDraft;
  editing: boolean;
  connectionState: CustomerConnectionState;
  startOrderNow: boolean;
}) {
  const order = orderState(editing, connectionState, draft.acquisition.linkedinDmOutreach, startOrderNow);
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <SummaryCard
          label="Customer"
          value={
            `${draft.firstName} ${draft.lastName}`.trim() ||
            draft.ownerEmail ||
            "Existing customer"
          }
        />
        <SummaryCard label="Email" value={draft.ownerEmail} />
        <SummaryCard label="Business" value={draft.businessName} />
        <SummaryCard
          label="Workspace"
          value={draft.workspaceName || draft.businessName}
        />
        <SummaryCard label="Role" value={roleLabel(draft.professionalRole)} />
        <SummaryCard label="Team" value={teamSizeLabel(draft.teamSize)} />
        <SummaryCard
          label="Acquisition"
          value={[
            draft.acquisition.linkedinDmOutreach ? "LinkedIn outreach" : "",
          ].filter(Boolean).join(", ")}
        />
        <SummaryCard label="Autopilot" value="30 days" />
        {editing && hasAnyBillingValue(draft.billing) ? (
          <>
            <SummaryCard
              label="Billing type"
              value={
                draft.billing.billingType === "one_time"
                  ? "One-time payment"
                  : "Subscription"
              }
            />
            {draft.billing.stripeCustomerId ? (
              <SummaryCard
                label="Stripe customer"
                value={draft.billing.stripeCustomerId}
              />
            ) : null}
            {draft.billing.billingType === "one_time" ? (
              <>
                <SummaryCard
                  label="Stripe payment"
                  value={draft.billing.stripePaymentId}
                />
                <SummaryCard
                  label="Amount paid"
                  value={
                    draft.billing.amountPaid
                      ? `${draft.billing.amountPaid} ${draft.billing.currency || "USD"}`
                      : ""
                  }
                />
              </>
            ) : (
              <SummaryCard
                label="Stripe subscription"
                value={draft.billing.stripeSubscriptionId}
              />
            )}
          </>
        ) : null}
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-[6px] border border-[#EDEDED] bg-white text-[#707070]">
            <Building2 className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[13px] font-[500] text-[#171717]">
              {editing
                ? "Update this existing customer base"
                : "Create the base now, connect the customer later"}
            </p>
            <p className="mt-1 text-[13px] leading-[19px] text-[#707070]">
              {editing
                ? "Saving changes updates this same Organisation and WorkSpace. It does not create a new customer base."
                : "This creates the real Organisation and WorkSpace with their onboarding data. LinkedIn, customer login and the invite email stay pending for now. You can still enter the customer dashboard as Bantico admin."}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-[8px] border border-[#EDEDED] bg-white p-4">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
          {editing ? "Current base setup" : "Status after creation"}
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <StatusRow label="Profile & business data" done />
          <StatusRow label="Workspace created" done />
          <StatusRow
            label="30-day acquisition autopilot"
            done
            copy="Starts when required accounts are ready"
          />
          <StatusRow label="Customer's LinkedIn order" done={order.done} copy={order.label} />
          <StatusRow
            label="LinkedIn connection"
            done={editing ? connectionState.linkedinConnected : false}
            copy={editing && connectionState.linkedinConnected ? "Connected" : "Customer action later"}
          />
          <StatusRow
            label="Customer access"
            done={
              editing
                ? hasCompleteBilling(draft.billing) &&
                  Boolean(
                    connectionState.ownerUid ||
                    connectionState.invitedUserUid ||
                    cleanString(connectionState.existingBilling.userId),
                  )
                : false
            }
            copy={
              editing && hasCompleteBilling(draft.billing)
                ? connectionState.ownerUid ||
                  connectionState.invitedUserUid ||
                  cleanString(connectionState.existingBilling.userId)
                  ? "Will be active"
                  : "Billing saved — owner claim pending"
                : "Add later"
            }
          />
          <StatusRow
            label="Owner claim"
            done={
              editing
                ? Boolean(
                    connectionState.ownerUid ||
                    connectionState.invitedUserUid,
                  )
                : false
            }
            copy={
              editing &&
              (connectionState.ownerUid ||
                connectionState.invitedUserUid)
                ? "Claimed"
                : "Pending"
            }
          />
        </div>
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[8px] border border-[#EDEDED] bg-white p-3.5">
      <p className="font-mono text-[10.5px] uppercase tracking-[0.04em] text-[#8F8F8F]">
        {label}
      </p>
      <p className="mt-1 truncate text-[13px] font-[500] text-[#171717]">
        {value || "Not set"}
      </p>
    </div>
  );
}

function StatusRow({
  label,
  done,
  copy,
}: {
  label: string;
  done: boolean;
  copy?: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-[6px] border border-[#EDEDED] bg-white px-3 py-1.5">
      <div className="flex items-center gap-2">
        <span
          className={`grid h-5 w-5 place-items-center rounded-full ${
            done ? "bg-[#E6F7EE] text-[#18794E]" : "bg-[#F2F2F3] text-[#A0A1A6]"
          }`}
        >
          {done ? <Check className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
        </span>
        <span className="text-[12px] font-[530] text-[#55565B]">{label}</span>
      </div>
      <span className="text-[11px] text-[#9A9BA0]">{copy || "Done"}</span>
    </div>
  );
}

function CreatedState({
  result,
  onOpenDashboard,
  onClose,
}: {
  result: CreatedBaseResult;
  onOpenDashboard: () => void;
  onClose: () => void;
}) {
  return (
    <div className="grid h-full place-items-center overflow-y-auto px-6 py-10">
      <div className="w-full max-w-[540px] text-center">
        <span className="mx-auto grid h-10 w-10 place-items-center rounded-[8px] border border-[#BFE8D3] bg-white text-[#18794E]">
          <Check className="h-5 w-5" />
        </span>
        <h3 className="mt-4 text-[18px] font-[500] text-[#171717]">
          {result.base.companyName} is ready
        </h3>
        <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-5 text-[#707070]">
          The Organisation and WorkSpace have been created. You can work inside the customer dashboard now. Their login, invite email and LinkedIn connection stay pending.
        </p>

        <div className="mt-6 rounded-[8px] border border-[#EDEDED] bg-white p-4 text-left">
          <SummaryCard label="Owner" value={result.ownerName} />
          <div className="mt-2">
            <SummaryCard label="Email" value={result.base.ownerEmail} />
          </div>
        </div>

        <div className="mt-6 flex justify-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-[6px] border border-[#DFDFDF] bg-white px-3 text-[13px] font-[500] text-[#171717] shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:bg-[#FAFAFA]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex h-8 items-center gap-1.5 rounded-[6px] border border-[#A593EA] bg-[#B5A5F2] px-3 text-[13px] font-[500] text-[#171717] hover:bg-[#A996EE]"
          >
            Open customer dashboard
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}