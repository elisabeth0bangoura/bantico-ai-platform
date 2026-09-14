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
  doc,
  getDoc,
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
  sourcePages: string[];
  confidence: number | null;
  provider: string;
  model: string;
  analyzed: boolean;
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

const CREATE_STEPS = [
  { id: "owner", label: "Owner" },
  { id: "business", label: "Business" },
  { id: "team", label: "Team" },
  { id: "offering", label: "Offering" },
  { id: "tools", label: "Tools" },
  { id: "workspace", label: "Workspace" },
  { id: "review", label: "Review" },
] as const;

type StepId = (typeof CREATE_STEPS)[number]["id"];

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
    sourcePages: [],
    confidence: null,
    provider: "",
    model: "",
    analyzed: false,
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

function roleLabel(value: ProfessionalRole | "") {
  return (
    PROFESSIONAL_ROLE_OPTIONS.find((option) => option.value === value)?.label ||
    "Not set"
  );
}

function teamSizeLabel(value: string) {
  return TEAM_SIZES.find((item) => item.value === value)?.label || value;
}

const inputClass =
  "mt-1.5 h-10 w-full rounded-[7px] border border-[#DCDDDF] bg-white px-3 text-[13px] text-[#2C2D31] outline-none transition placeholder:text-[#B1B2B6] focus:border-[#A9A9AE] focus:ring-2 focus:ring-black/[0.035]";

const textareaClass =
  "mt-1.5 w-full resize-none rounded-[7px] border border-[#DCDDDF] bg-white px-3 py-2.5 text-[13px] leading-5 text-[#2C2D31] outline-none transition placeholder:text-[#B1B2B6] focus:border-[#A9A9AE] focus:ring-2 focus:ring-black/[0.035]";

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
  const [creating, setCreating] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [loadingExisting, setLoadingExisting] = useState(false);
  const [error, setError] = useState("");
  const [createdResult, setCreatedResult] = useState<CreatedBaseResult | null>(
    null,
  );

  const currentStep = CREATE_STEPS[step];
  const progress = ((step + 1) / CREATE_STEPS.length) * 100;

  const stepCopy = useMemo<Record<StepId, { title: string; description: string }>>(
    () => ({
      owner: {
        title: "Create the customer profile",
        description:
          "Add the person who will eventually own and claim this Bantico workspace.",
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

        const firstName =
          cleanString(owner.firstName);

        const lastName =
          cleanString(owner.lastName);

        const ownerEmail =
          cleanString(workspaceData.ownerEmail) ||
          cleanString(workspaceData.pendingOwnerEmail) ||
          cleanString(organisationData.ownerEmail) ||
          cleanString(organisationData.pendingOwnerEmail) ||
          cleanString(owner.email);

        const professionalRole =
          cleanString(owner.professionalRole) as ProfessionalRole | "";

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
        };

        if (!cancelled) {
          setDraft(nextDraft);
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
        if (!draft.firstName.trim() || !draft.lastName.trim()) {
          setError("Enter the customer's first and last name.");
          return false;
        }
        const email = draft.ownerEmail.trim().toLowerCase();
        if (!email || !/^\S+@\S+\.\S+$/.test(email)) {
          setError("Enter a valid customer email address.");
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

    setStep((current) => Math.min(current + 1, CREATE_STEPS.length - 1));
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

      const batch = writeBatch(db);

      batch.set(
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
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      batch.set(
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
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      await batch.commit();

      const updatedBase: CustomerBase = {
        ...editBase,
        companyName: safeBusinessName,
        ownerEmail: safeOwnerEmail,
        country: safeCountry,
      };

      onUpdated?.(updatedBase);

      setStep(0);
      setDraft(emptyCreateBaseDraft());
      setError("");
      setCreatedResult(null);
      setCreating(false);
      onClose();
    } catch (cause) {
      console.error("Could not update customer base:", cause);
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not update the customer base.",
      );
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
    router.push("/dashboard");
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
        className="fixed bottom-[5px] right-[8px] top-[5px] z-[99999] w-[min(1080px,calc(100vw-245px))] overflow-hidden rounded-[14px] border border-[#E8E8EA] bg-white text-[#666] shadow-[0_20px_80px_rgba(15,23,42,0.14)] max-md:left-[5px] max-md:right-[5px] max-md:w-auto"
        role="dialog"
        aria-modal="true"
        aria-label={editBase ? "Edit customer base" : "Create customer base"}
      >
        <div className="flex h-full flex-col bg-white">
          <header className="flex h-[64px] shrink-0 items-center justify-between border-b border-[#ECECEE] px-6">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <h2 className="truncate text-[15px] font-[550] tracking-[-0.015em] text-[#202126]">
                  {createdResult
                    ? "Customer base created"
                    : editBase
                      ? "Edit customer base"
                      : "Create customer base"}
                </h2>
                {!createdResult ? (
                  <span className="rounded-[5px] bg-[#F2F2F3] px-2 py-0.5 text-[10.5px] font-[550] text-[#8B8C91]">
                    {step + 1}/{CREATE_STEPS.length}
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
              className="grid h-8 w-8 shrink-0 place-items-center rounded-[7px] text-[#77787D] transition hover:bg-black/[0.045] hover:text-[#2D2E32] disabled:opacity-40"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </header>

          {!createdResult ? (
            <div className="h-[2px] shrink-0 bg-[#F1F1F2]">
              <div
                className="h-full bg-[#7772FF] transition-[width] duration-200"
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
                <nav className="border-r border-[#EEEEF0] bg-[#FCFCFC] p-4 max-md:hidden">
                  <div className="flex flex-col gap-1">
                    {CREATE_STEPS.map((item, index) => {
                      const done = index < step;
                      const active = index === step;

                      return (
                        <div
                          key={item.id}
                          className={`flex h-9 items-center gap-2 rounded-[7px] px-2.5 text-[12px] ${
                            active
                              ? "bg-[#F1F0FF] font-[560] text-[#5C57D6]"
                              : done
                                ? "text-[#66676C]"
                                : "text-[#A0A1A6]"
                          }`}
                        >
                          <span
                            className={`grid h-5 w-5 place-items-center rounded-full text-[10px] ${
                              done
                                ? "bg-[#EAF8EE] text-[#2DAA52]"
                                : active
                                  ? "bg-white text-[#5C57D6] shadow-[0_0_0_1px_rgba(92,87,214,0.16)]"
                                  : "bg-[#F1F1F2] text-[#AAAAB0]"
                            }`}
                          >
                            {done ? <Check className="h-3 w-3" /> : index + 1}
                          </span>
                          {item.label}
                        </div>
                      );
                    })}
                  </div>
                </nav>

                <section className="min-h-0 overflow-y-auto px-8 py-8 max-md:px-5 max-md:py-6">
                  <div className="mx-auto max-w-[680px]">
                    <div className="mb-7">
                      <h3 className="text-[21px] font-[550] leading-[1.25] tracking-[-0.025em] text-[#242529]">
                        {copy.title}
                      </h3>
                      <p className="mt-2 max-w-[570px] text-[13px] leading-5 text-[#818287]">
                        {copy.description}
                      </p>
                    </div>

                    {currentStep.id === "owner" ? (
                      <OwnerStep draft={draft} patchDraft={patchDraft} />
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
                    {currentStep.id === "review" ? (
                      <ReviewStep
                        draft={draft}
                        editing={Boolean(editBase)}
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
            <footer className="flex h-[64px] shrink-0 items-center justify-between border-t border-[#ECECEE] bg-white px-6">
              <button
                type="button"
                onClick={step === 0 ? resetAndClose : goBack}
                disabled={creating || analyzing || loadingExisting}
                className="inline-flex h-9 items-center gap-1.5 rounded-[7px] border border-[#DADADD] bg-white px-3 text-[12.5px] font-[520] text-[#5D5E63] transition hover:bg-[#FAFAFA] disabled:opacity-45"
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
                  className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-[#202126] px-4 text-[12.5px] font-[560] text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-black disabled:cursor-not-allowed disabled:bg-[#D8D8DA]"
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
                  className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-[#202126] px-4 text-[12.5px] font-[560] text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition hover:bg-black disabled:cursor-not-allowed disabled:bg-[#D8D8DA]"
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
    <span className="text-[11.5px] font-[560] leading-4 text-[#6D6E73]">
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
        className={`flex h-10 w-full items-center justify-between rounded-[7px] border bg-white px-3 text-left text-[13px] outline-none transition ${
          open
            ? "border-[#A9A9AE] ring-2 ring-black/[0.035]"
            : "border-[#DCDDDF] hover:border-[#C8C9CC]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={selected ? "text-[#2C2D31]" : "text-[#B1B2B6]"}>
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
          className="absolute left-0 right-0 top-[44px] z-[100020] max-h-[240px] overflow-y-auto rounded-[8px] border border-[#E0E0E2] bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.14)]"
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
                className={`flex min-h-9 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[12.5px] transition ${
                  active
                    ? "bg-[#F3F2FF] font-[550] text-[#5C57D6]"
                    : "text-[#55565B] hover:bg-[#F7F7F8]"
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
        className={`flex min-h-10 w-full items-center justify-between rounded-[7px] border bg-white px-3 py-2 text-left text-[13px] outline-none transition ${
          open
            ? "border-[#A9A9AE] ring-2 ring-black/[0.035]"
            : "border-[#DCDDDF] hover:border-[#C8C9CC]"
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        <span className={values.length ? "text-[#2C2D31]" : "text-[#B1B2B6]"}>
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
          className="absolute left-0 right-0 top-[44px] z-[100020] max-h-[260px] overflow-y-auto rounded-[8px] border border-[#E0E0E2] bg-white p-1.5 shadow-[0_12px_32px_rgba(15,23,42,0.14)]"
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
                className={`flex min-h-9 w-full items-center justify-between rounded-[6px] px-2.5 text-left text-[12.5px] transition ${
                  active
                    ? "bg-[#F3F2FF] font-[550] text-[#5C57D6]"
                    : "text-[#55565B] hover:bg-[#F7F7F8]"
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
}: {
  draft: CreateBaseDraft;
  patchDraft: (patch: Partial<CreateBaseDraft>) => void;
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

      <div className="rounded-[9px] border border-[#ECECEE] bg-[#FAFAFA] px-3.5 py-3 text-[11.5px] leading-[18px] text-[#85868B]">
        This only prepares the customer profile. Their Bantico login and invite email will be connected later.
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
        <div className="mt-1.5 flex gap-2">
          <input
            className={`${inputClass} mt-0`}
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
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-[7px] border border-[#D8D9DC] bg-white px-3 text-[12px] font-[550] text-[#55565B] transition hover:bg-[#F8F8F8] disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {analyzing ? "Analyzing…" : "Analyze"}
          </button>
        </div>
        <p className="mt-1.5 text-[11px] leading-4 text-[#A0A1A6]">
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

      <div className="border-t border-[#ECECEE] pt-6">
        <div className="mb-5">
          <p className="text-[12.5px] font-[600] text-[#3A3B40]">
            Lead discovery knowledge
          </p>
          <p className="mt-1 text-[11.5px] leading-[18px] text-[#929398]">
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
            <span className="mt-1.5 block text-[11px] leading-4 text-[#A0A1A6]">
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
            <span className="mt-1.5 block text-[11px] leading-4 text-[#A0A1A6]">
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
              className="rounded-[6px] bg-[#F3F3F4] px-2 py-1 text-[11px] text-[#66676C]"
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

function ReviewStep({
  draft,
  editing,
}: {
  draft: CreateBaseDraft;
  editing: boolean;
}) {
  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <SummaryCard
          label="Customer"
          value={`${draft.firstName} ${draft.lastName}`.trim()}
        />
        <SummaryCard label="Email" value={draft.ownerEmail} />
        <SummaryCard label="Business" value={draft.businessName} />
        <SummaryCard
          label="Workspace"
          value={draft.workspaceName || draft.businessName}
        />
        <SummaryCard label="Role" value={roleLabel(draft.professionalRole)} />
        <SummaryCard label="Team" value={teamSizeLabel(draft.teamSize)} />
      </div>

      <div className="rounded-[10px] border border-[#DDDDF0] bg-[#F8F8FF] p-4">
        <div className="flex items-start gap-3">
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-[8px] bg-white text-[#625DDF] shadow-[0_0_0_1px_rgba(98,93,223,0.12)]">
            <Building2 className="h-4 w-4" />
          </span>
          <div>
            <p className="text-[12.5px] font-[600] text-[#3D3B78]">
              {editing
                ? "Update this existing customer base"
                : "Create the base now, connect the customer later"}
            </p>
            <p className="mt-1 text-[11.5px] leading-[18px] text-[#74729A]">
              {editing
                ? "Saving changes updates this same Organisation and WorkSpace. It does not create a new customer base."
                : "This creates the real Organisation and WorkSpace with their onboarding data. Reddit, customer login and the invite email stay pending for now. You can still enter the customer dashboard as Bantico admin."}
            </p>
          </div>
        </div>
      </div>

      <div className="rounded-[10px] border border-[#E8E8EA] bg-[#FAFAFA] p-4">
        <p className="text-[11px] font-[650] uppercase tracking-[0.07em] text-[#A0A1A6]">
          {editing ? "Current base setup" : "Status after creation"}
        </p>
        <div className="mt-3 flex flex-col gap-2">
          <StatusRow label="Profile & business data" done />
          <StatusRow label="Workspace created" done />
          <StatusRow label="Customer access" done={false} copy="Add later" />
          <StatusRow
            label="Reddit connection"
            done={false}
            copy="Customer action later"
          />
          <StatusRow label="Invite email" done={false} copy="Build last" />
        </div>
      </div>
    </div>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[9px] border border-[#E7E7E9] bg-white p-3.5">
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
        <h3 className="mt-5 text-[22px] font-[570] tracking-[-0.035em] text-[#242529]">
          {result.base.companyName} is ready
        </h3>
        <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-5 text-[#818287]">
          The Organisation and WorkSpace have been created. You can work inside the customer dashboard now. Their login, invite email and Reddit authorization stay pending.
        </p>

        <div className="mt-6 rounded-[10px] border border-[#E8E8EA] bg-[#FAFAFA] p-4 text-left">
          <SummaryCard label="Owner" value={result.ownerName} />
          <div className="mt-2">
            <SummaryCard label="Email" value={result.base.ownerEmail} />
          </div>
        </div>

        <div className="mt-6 flex justify-center gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="h-9 rounded-[7px] border border-[#DADADD] bg-white px-4 text-[12.5px] font-[520] text-[#5D5E63] hover:bg-[#FAFAFA]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={onOpenDashboard}
            className="inline-flex h-9 items-center gap-2 rounded-[7px] bg-[#202126] px-4 text-[12.5px] font-[560] text-white hover:bg-black"
          >
            Open customer dashboard
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
