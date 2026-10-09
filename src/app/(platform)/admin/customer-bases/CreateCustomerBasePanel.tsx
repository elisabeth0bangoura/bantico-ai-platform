"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  Sparkles,
  X,
} from "lucide-react";
import {
  collection,
  deleteField,
  doc,
  getDoc,
  runTransaction,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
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

const inputClass =
  "mt-1.5 h-11 w-full rounded-[12px] border border-transparent bg-[#F3F3F3] px-3.5 text-[14px] text-[#000000] outline-none transition placeholder:text-[#8A8A8A] focus:border-[#000000] focus:bg-white";

const textareaClass =
  "mt-1.5 w-full resize-none rounded-[12px] border border-transparent bg-[#F3F3F3] px-3.5 py-3 text-[14px] leading-[22px] text-[#000000] outline-none transition placeholder:text-[#8A8A8A] focus:border-[#000000] focus:bg-white";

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

  const steps = editBase ? EDIT_STEPS : CREATE_STEPS;
  const currentStep = steps[step] ?? steps[0];
  const progress = ((step + 1) / steps.length) * 100;

  const stepCopy = useMemo<Record<StepId, { title: string; description: string }>>(
    () => ({
      owner: {
        title: editBase ? "Customer profile" : "Create the customer profile",
        description: editBase
          ? "Existing Firestore data is loaded automatically. Older customer bases may not have stored a name or role, and you do not need to re-enter those fields just to update billing."
          : "Add the person who will eventually own and claim this Bantico workspace.",
      },
      business: {
        title: "What is their business called?",
        description:
          "This becomes the company identity shown throughout Bantico.",
      },
      team: {
        title: "What is their team size?",
        description:
          "Keep the same onboarding information Bantico normally collects during signup.",
      },
      offering: {
        title: "Business knowledge",
        description:
          "Add the same business knowledge Bantico uses for lead discovery, matching and outreach.",
      },
      tools: {
        title: "What tools are they already using?",
        description:
          "Select the tools they use today so the base matches normal onboarding data.",
      },
      workspace: {
        title: editBase ? "Workspace" : "Create their workspace",
        description:
          "Choose the name that will appear when you or the customer enter this base.",
      },
      acquisition: {
        title: "What should Bantico run?",
        description:
          "Choose the acquisition channels for this customer. Bantico will use this plan for a 30-day autopilot run once the required accounts are ready.",
      },
      billing: {
        title: "Connect customer billing",
        description:
          "Add either a recurring Stripe subscription or a one-time / guest payment. Bantico will rebuild the Firebase billing state and clean up stale onboarding flags automatically.",
      },
      review: {
        title: editBase ? "Review changes" : "Review customer setup",
        description: editBase
          ? "Review the customer information before saving it back to this existing base."
          : "Create the base now. Customer login, invite email and Reddit connection stay pending for later.",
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
        ] = await Promise.all([
          getDoc(organisationRef),
          getDoc(workspaceRef),
        ]);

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

        const existingRedditAcquisition =
          readRecord(existingAcquisition.reddit);

        const existingLinkedInDm =
          readRecord(existingLinkedInAcquisition.dmOutreach);

        const existingLinkedInPosting =
          readRecord(existingLinkedInAcquisition.posting);

        const existingRedditDm =
          readRecord(existingRedditAcquisition.dmOutreach);

        const existingRedditPosting =
          readRecord(existingRedditAcquisition.posting);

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
            linkedinPosting:
              existingLinkedInPosting.enabled === true,
            redditDmOutreach:
              existingRedditDm.enabled === true,
            redditPosting:
              existingRedditPosting.enabled === true,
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
          });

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
    if (creating || analyzing) return;
    setStep(0);
    setDraft(emptyCreateBaseDraft());
    setConnectionState(emptyConnectionState());
    setResetPendingInvitation(false);
    setError("");
    setCreatedResult(null);
    setLoadingExisting(false);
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
        if (!isValidUrl(draft.offering.websiteUrl)) {
          setError("Enter a valid website.");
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
        {
          const min = sizeToNumber(draft.offering.companySizeMin);
          const max = sizeToNumber(draft.offering.companySizeMax);
          if (min && max && min > max) {
            setError("Company size: the minimum can't be bigger than the maximum.");
            return false;
          }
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
      ...targetingFields(offering),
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
        awaitingRedditConnection: true,
        redditConnected: false,
        gmailConnected: false,
        inviteStatus: "not_sent",
        customerAccessStatus: "pending",
        nextStep: "connect_reddit",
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
      ...targetingFields(offering),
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
    const fullyActivated =
      billingConfigured &&
      Boolean(billingUserId) &&
      ownerClaimed &&
      redditConnected;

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
      ...(billingConfigured && redditConnected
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
      ...(billingConfigured && redditConnected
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
        className="fixed inset-0 z-[99990] cursor-default bg-black/[0.08]"
        onClick={resetAndClose}
      />

      <aside
        className="fixed bottom-[5px] right-[8px] top-[5px] z-[99999] w-[min(1080px,calc(100vw-245px))] overflow-hidden rounded-[20px] border border-[#EEEEEE] bg-white text-[#5E5E5E] shadow-[0_20px_80px_rgba(15,23,42,0.14)] max-md:left-[5px] max-md:right-[5px] max-md:w-auto"
        role="dialog"
        aria-modal="true"
        aria-label={editBase ? "Edit customer base" : "Create customer base"}
      >
        <div className="flex h-full flex-col bg-white">
          <header className="flex h-[68px] shrink-0 items-center justify-between border-b border-[#EEEEEE] px-7">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="truncate text-[18px] font-[700] tracking-[-0.015em] text-[#000000]">
                  {createdResult
                    ? "Customer base created"
                    : editBase
                      ? "Edit customer base"
                      : "Create customer base"}
                </h2>
                {!createdResult ? (
                  <span className="rounded-full bg-[#F3F3F3] px-2.5 py-0.5 text-[11.5px] font-[600] text-[#000000]">
                    {step + 1}/{steps.length}
                  </span>
                ) : null}
              </div>
              <p className="mt-0.5 truncate text-[11.5px] text-[#97989C]">
                {createdResult
                  ? "The workspace is ready for internal admin work. Customer access stays pending."
                  : editBase
                    ? "Update the customer information stored in this base."
                    : "Complete the same onboarding data you would normally collect during signup."}
              </p>
            </div>

            <button
              type="button"
              onClick={resetAndClose}
              disabled={creating || analyzing || loadingExisting}
              className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#F3F3F3] text-[#000000] transition hover:bg-[#E8E8E8] disabled:opacity-40"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {!createdResult ? (
            <div className="h-[3px] shrink-0 bg-[#F3F3F3]">
              <div
                className="h-full bg-[#6DCC93] transition-[width] duration-200"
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
              <div className="grid h-full min-h-0 grid-cols-[210px_minmax(0,1fr)] max-md:grid-cols-1">
                <nav className="border-r border-[#EEEEEE] bg-white p-4 max-md:hidden">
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
                          className={`flex h-10 w-full items-center gap-3 rounded-full border-0 px-3 text-left text-[14px] font-[500] shadow-none outline-none ring-0 transition focus:outline-none focus-visible:outline-none ${
                            active
                              ? "bg-[#F3F3F3] !font-[600] text-[#000000]"
                              : editBase
                                ? "text-[#5E5E5E] hover:bg-[#F6F6F6]"
                                : done
                                  ? "text-[#5E5E5E]"
                                  : "text-[#8A8A8A]"
                          } disabled:cursor-default disabled:hover:bg-transparent`}
                        >
                          <span
                            className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-[600] ${
                              done
                                ? "bg-[#6DCC93] text-white"
                                : active
                                  ? "bg-[#000000] text-white"
                                  : "bg-[#F3F3F3] text-[#8A8A8A]"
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

                <section className="min-h-0 overflow-y-auto px-10 py-8 max-md:px-5 max-md:py-6">
                  <div className="max-w-[720px]">
                    <div className="mb-7">
                      <h3 className="text-[28px] font-[700] leading-[1.2] tracking-[-0.02em] text-[#000000]">
                        {copy.title}
                      </h3>
                      <p className="mt-2 max-w-[570px] text-[14.5px] leading-[22px] text-[#5E5E5E]">
                        {copy.description}
                      </p>
                    </div>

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
                      <OfferingStep
                        draft={draft}
                        patchOffering={patchOffering}
                        analyzing={analyzing}
                        onAnalyze={() => void analyzeWebsite()}
                      />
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
                      />
                    ) : null}

                    {error ? (
                      <div className="mt-5 rounded-[8px] bg-[#FFF2F0] px-3 py-2.5 text-[12px] leading-[18px] text-[#B42318]">
                        {error}
                      </div>
                    ) : null}
                  </div>
                </section>
              </div>
            )}
          </div>

          {!createdResult ? (
            <footer className="flex h-[72px] shrink-0 items-center justify-between border-t border-[#EEEEEE] bg-white px-7">
              <button
                type="button"
                onClick={step === 0 ? resetAndClose : goBack}
                disabled={creating || analyzing || loadingExisting}
                className="inline-flex h-10 items-center gap-1.5 rounded-full bg-[#F3F3F3] px-5 text-[13.5px] font-[600] text-[#000000] transition hover:bg-[#E8E8E8] disabled:opacity-45"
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
                  disabled={creating || analyzing || loadingExisting}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#000000] px-5 text-[13.5px] font-[600] text-white transition hover:bg-[#222222] disabled:cursor-not-allowed disabled:bg-[#D8D8DA]"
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
                  disabled={creating || analyzing || loadingExisting}
                  className="inline-flex h-10 items-center gap-2 rounded-full bg-[#000000] px-5 text-[13.5px] font-[600] text-white transition hover:bg-[#222222] disabled:cursor-not-allowed disabled:bg-[#D8D8DA]"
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

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[13px] font-[600] leading-4 text-[#000000]">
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
        className={`flex h-11 w-full items-center justify-between rounded-[12px] border bg-[#F3F3F3] px-3.5 text-left text-[14px] outline-none transition ${
          open
            ? "border-[#000000] bg-white"
            : "border-transparent hover:bg-[#ECECEC]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={selected ? "text-[#000000]" : "text-[#B1B2B6]"}>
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
          className="absolute left-0 right-0 top-[44px] z-[100020] max-h-[240px] overflow-y-auto rounded-[12px] border border-[#EEEEEE] bg-white p-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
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
                className={`flex min-h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-left text-[14px] transition ${
                  active
                    ? "bg-[#F3F3F3] font-[600] text-[#000000]"
                    : "text-[#000000] hover:bg-[#F6F6F6]"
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
        className={`flex min-h-11 w-full items-center justify-between rounded-[12px] border bg-[#F3F3F3] px-3.5 py-2 text-left text-[14px] outline-none transition ${
          open
            ? "border-[#000000] bg-white"
            : "border-transparent hover:bg-[#ECECEC]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={values.length ? "text-[#000000]" : "text-[#B1B2B6]"}>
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
          className="absolute left-0 right-0 top-[44px] z-[100020] max-h-[260px] overflow-y-auto rounded-[12px] border border-[#EEEEEE] bg-white p-1.5 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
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
                className={`flex min-h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-left text-[14px] transition ${
                  active
                    ? "bg-[#F3F3F3] font-[600] text-[#000000]"
                    : "text-[#000000] hover:bg-[#F6F6F6]"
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
        <label className="flex items-start gap-3 rounded-[12px] bg-[#F3F3F3] px-3.5 py-3 text-[13px] leading-[19px] text-[#4B4B4B]">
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

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#FAFAFA] px-3.5 py-3 text-[13px] leading-[19px] text-[#5E5E5E]">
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
        <FieldLabel>Website</FieldLabel>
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
            className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-[#000000] px-5 text-[13.5px] font-[600] text-white transition hover:bg-[#222222] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {analyzing ? "Analyzing…" : "Analyze"}
          </button>
        </div>
        <p className="mt-2 text-[12.5px] leading-[18px] text-[#8A8A8A]">
          Analyze can prefill the knowledge below. Every field remains editable.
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
          <p className="text-[16px] font-[700] text-[#000000]">
            Lead discovery knowledge
          </p>
          <p className="mt-1 text-[13px] leading-[19px] text-[#5E5E5E]">
            These fields are saved to this customer&apos;s WorkSpace businessProfile
            and are the same knowledge used by Bantico when sourcing leads.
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
              These save as businessProfile.customerProblems.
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

      <div className="border-t border-[#EEEEEE] pt-6">
        <div className="mb-5">
          <p className="text-[16px] font-[700] text-[#000000]">
            Lead targeting
          </p>
          <p className="mt-1 text-[13px] leading-[19px] text-[#5E5E5E]">
            Leads outside these settings are skipped by discovery and removed by
            &quot;Clean up list&quot;. Leave a field empty to not filter on it.
          </p>
        </div>

        <div className="flex flex-col gap-5">
          <label>
            <FieldLabel>Countries</FieldLabel>
            <input
              className={inputClass}
              value={offering.countries.join(", ")}
              onChange={(event) =>
                patchOffering({ countries: splitList(event.target.value) })
              }
              placeholder="United States"
            />
          </label>

          <label>
            <FieldLabel>Cities &amp; regions</FieldLabel>
            <input
              className={inputClass}
              value={offering.targetLocations.join(", ")}
              onChange={(event) =>
                patchOffering({ targetLocations: splitList(event.target.value) })
              }
              placeholder="NYC, Westchester, Long Island, New Jersey, Connecticut"
            />
            <span className="mt-1.5 block text-[12.5px] leading-[18px] text-[#8A8A8A]">
              Regions like &quot;Northeast&quot; or &quot;Tri-state&quot; expand to their states.
            </span>
          </label>

          <div>
            <FieldLabel>Company size (employees)</FieldLabel>
            <div className="mt-1.5 grid grid-cols-2 gap-3">
              <input
                className={inputClass.replace("mt-1.5 ", "")}
                inputMode="numeric"
                value={offering.companySizeMin}
                onChange={(event) =>
                  patchOffering({
                    companySizeMin: event.target.value.replace(/[^0-9]/g, ""),
                  })
                }
                placeholder="Min, e.g. 5"
              />
              <input
                className={inputClass.replace("mt-1.5 ", "")}
                inputMode="numeric"
                value={offering.companySizeMax}
                onChange={(event) =>
                  patchOffering({
                    companySizeMax: event.target.value.replace(/[^0-9]/g, ""),
                  })
                }
                placeholder="Max, e.g. 75"
              />
            </div>
          </div>

          <label>
            <FieldLabel>Exclude industries</FieldLabel>
            <textarea
              rows={3}
              className={textareaClass}
              value={offering.excludedIndustries.join(", ")}
              onChange={(event) =>
                patchOffering({
                  excludedIndustries: splitList(event.target.value),
                })
              }
              placeholder="Government, Healthcare, Staffing/recruiting agencies, Consultants & advisors"
            />
            <span className="mt-1.5 block text-[12.5px] leading-[18px] text-[#8A8A8A]">
              Each entry also blocks related words (e.g. Healthcare blocks clinics and hospitals).
            </span>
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
              className="rounded-full bg-[#F3F3F3] px-2.5 py-1 text-[12px] font-[500] text-[#000000]"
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

function AcquisitionStep({
  draft,
  patchAcquisition,
}: {
  draft: CreateBaseDraft;
  patchAcquisition: (patch: Partial<AcquisitionDraft>) => void;
}) {
  const acquisition = draft.acquisition;

  const options: Array<{
    key:
      | "linkedinDmOutreach"
      | "linkedinPosting"
      | "redditDmOutreach"
      | "redditPosting";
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
    {
      key: "linkedinPosting",
      title: "LinkedIn posting",
      description:
        "Keep the customer's LinkedIn content pipeline running automatically during the monthly acquisition period.",
      badge: "Automatic",
    },
    {
      key: "redditDmOutreach",
      title: "Reddit DM outreach",
      description:
        "Send one short opener question at a time from the configured Reddit account. The first DM does not mention or pitch the customer's brand/product. Bantico works existing untouched prospects first, then refills the same 30-day campaign automatically. Product introduction, replies and follow-ups stay manual.",
      badge: "48/day · 30m",
    },
    {
      key: "redditPosting",
      title: "Reddit posting",
      description:
        "Generate and publish or schedule targeted Reddit content for the customer's selected communities.",
      badge: "Automatic",
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#F6F6F6] p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-white text-[#000000] shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
            <Sparkles className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[12.5px] font-[600] text-[#000000]">
              30-day acquisition autopilot
            </p>
            <p className="mt-1 text-[13px] leading-[19px] text-[#5E5E5E]">
              Configure this customer once. LinkedIn and Reddit run as separate
              channel systems for the full month. Each outreach queue can refill
              automatically without resetting the original 30-day run.
            </p>
          </div>
        </div>
      </div>

      <div>
        <FieldLabel>Channels Bantico should run · Optional</FieldLabel>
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
                className={`min-h-[132px] rounded-[16px] border p-4 text-left transition ${
                  selected
                    ? "border-[#000000] bg-[#F6F6F6] shadow-[0_0_0_1px_rgba(0,0,0,0.04)]"
                    : "border-[#E5E5E8] bg-white hover:border-[#D4D4D8] hover:bg-[#FCFCFC]"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span
                    className={`grid h-5 w-5 shrink-0 place-items-center rounded-[5px] border ${
                      selected
                        ? "border-[#6DCC93] bg-[#6DCC93] text-white"
                        : "border-[#D4D4D8] bg-white text-transparent"
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  <span className="rounded-full bg-[#F3F3F3] px-2.5 py-0.5 text-[11px] font-[600] text-[#000000]">
                    {option.badge}
                  </span>
                </div>

                <p className="mt-3 text-[12.5px] font-[600] text-[#36373B]">
                  {option.title}
                </p>
                <p className="mt-1 text-[11.5px] leading-[17px] text-[#5E5E5E]">
                  {option.description}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="rounded-[16px] border border-[#EEEEEE] bg-white p-3.5">
          <p className="text-[10px] font-[650] uppercase tracking-[0.06em] text-[#A0A1A6]">
            Duration
          </p>
          <p className="mt-1.5 text-[12.5px] font-[550] text-[#3A3B40]">
            30 days
          </p>
        </div>

        <div className="rounded-[16px] border border-[#EEEEEE] bg-white p-3.5">
          <p className="text-[10px] font-[650] uppercase tracking-[0.06em] text-[#A0A1A6]">
            Start mode
          </p>
          <p className="mt-1.5 text-[12.5px] font-[550] text-[#3A3B40]">
            Automatically when ready
          </p>
        </div>
      </div>

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#FAFAFA] px-3.5 py-3 text-[13px] leading-[19px] text-[#5E5E5E]">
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
      <div className="rounded-full bg-[#F3F3F3] p-1">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => patchBilling({ billingType: "subscription" })}
            className={`h-9 rounded-full px-3 text-[13.5px] font-[600] transition ${
              !isOneTime
                ? "bg-white text-[#000000] shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.05)]"
                : "text-[#5E5E5E] hover:text-[#55565B]"
            }`}
          >
            Subscription
          </button>
          <button
            type="button"
            onClick={() => patchBilling({ billingType: "one_time" })}
            className={`h-9 rounded-full px-3 text-[13.5px] font-[600] transition ${
              isOneTime
                ? "bg-white text-[#000000] shadow-[0_0_0_1px_rgba(0,0,0,0.06),0_1px_2px_rgba(0,0,0,0.05)]"
                : "text-[#5E5E5E] hover:text-[#55565B]"
            }`}
          >
            One-time payment
          </button>
        </div>
      </div>

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#F6F6F6] p-4">
        <p className="text-[12.5px] font-[600] text-[#000000]">
          {isOneTime
            ? "Use this for guest payments and non-subscribers"
            : "Paste the three Stripe subscription IDs"}
        </p>
        <p className="mt-1 text-[13px] leading-[19px] text-[#5E5E5E]">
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

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#FAFAFA] p-4">
        <p className="text-[11px] font-[650] uppercase tracking-[0.07em] text-[#A0A1A6]">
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
            label="Reddit connection"
            done={connectionState.redditConnected}
            copy={
              connectionState.redditConnected
                ? connectionState.redditUsername || "Connected"
                : "Not connected"
            }
          />
          <StatusRow
            label="Onboarding cleanup"
            done={
              billingConfigured &&
              Boolean(billingUserId) &&
              connectionState.redditConnected
            }
            copy={
              billingConfigured &&
              billingUserId &&
              connectionState.redditConnected
                ? "Will clean stale flags"
                : "Waiting"
            }
          />
        </div>
      </div>

      <div className="rounded-[16px] border border-[#EEEEEE] bg-white px-3.5 py-3 text-[13px] leading-[19px] text-[#5E5E5E]">
        {isOneTime
          ? "One-time customers are treated as paid customers without creating a fake Stripe subscription. Bantico stores the payment reference, amount and currency and can grant access exactly like a subscription customer."
          : "No manual inputs are needed for accessAllowed, billing status, interval, Firebase user ID, customerAccessStatus, awaitingOwnerClaim, awaitingRedditConnection, or workspace status. Those are derived from the customer's existing Bantico state."}
      </div>
    </div>
  );
}

function ReviewStep({
  draft,
  editing,
  connectionState,
}: {
  draft: CreateBaseDraft;
  editing: boolean;
  connectionState: CustomerConnectionState;
}) {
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
            draft.acquisition.linkedinPosting ? "LinkedIn posts" : "",
            draft.acquisition.redditDmOutreach ? "Reddit opener DMs" : "",
            draft.acquisition.redditPosting ? "Reddit posts" : "",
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

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#F6F6F6] p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-white text-[#000000] shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
            <Building2 className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[12.5px] font-[600] text-[#000000]">
              {editing
                ? "Update this existing customer base"
                : "Create the base now, connect the customer later"}
            </p>
            <p className="mt-1 text-[13px] leading-[19px] text-[#5E5E5E]">
              {editing
                ? "Saving changes updates this same Organisation and WorkSpace. It does not create a new customer base."
                : "This creates the real Organisation and WorkSpace with their onboarding data. Reddit, customer login and the invite email stay pending for now. You can still enter the customer dashboard as Bantico admin."}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-[16px] border border-[#EEEEEE] bg-[#FAFAFA] p-4">
        <p className="text-[11px] font-[650] uppercase tracking-[0.07em] text-[#A0A1A6]">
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
            label="Reddit connection"
            done={editing ? connectionState.redditConnected : false}
            copy={
              editing && connectionState.redditConnected
                ? connectionState.redditUsername || "Connected"
                : "Customer action later"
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
    <div className="rounded-[16px] border border-[#EEEEEE] bg-white p-3.5">
      <p className="text-[10px] font-[650] uppercase tracking-[0.06em] text-[#A0A1A6]">
        {label}
      </p>
      <p className="mt-1.5 truncate text-[12.5px] font-[550] text-[#3A3B40]">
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
    <div className="flex items-center justify-between gap-4 rounded-[7px] bg-white px-3 py-2 shadow-[0_0_0_1px_rgba(0,0,0,0.045)]">
      <div className="flex items-center gap-2">
        <span
          className={`grid h-5 w-5 place-items-center rounded-full ${
            done ? "bg-[#EAF8EE] text-[#2BA64E]" : "bg-[#F2F2F3] text-[#A0A1A6]"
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
        <span className="mx-auto grid h-12 w-12 place-items-center rounded-[12px] bg-[#EFFAF2] text-[#2DAA52]">
          <Check className="h-5 w-5" />
        </span>
        <h3 className="mt-5 text-[22px] font-[570] tracking-[-0.035em] text-[#000000]">
          {result.base.companyName} is ready
        </h3>
        <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-5 text-[#5E5E5E]">
          The Organisation and WorkSpace have been created. You can work inside the customer dashboard now. Their login, invite email and Reddit authorization stay pending.
        </p>

        <div className="mt-6 rounded-[16px] border border-[#EEEEEE] bg-[#FAFAFA] p-4 text-left">
          <SummaryCard label="Owner" value={result.ownerName} />
          <div className="mt-2">
            <SummaryCard label="Email" value={result.base.ownerEmail} />
          </div>
        </div>

        <div className="mt-6 flex justify-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-10 rounded-full bg-[#F3F3F3] px-5 text-[13.5px] font-[600] text-[#000000] hover:bg-[#E8E8E8]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex h-10 items-center gap-2 rounded-full bg-[#000000] px-5 text-[13.5px] font-[600] text-white hover:bg-[#222222]"
          >
            Open customer dashboard
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}