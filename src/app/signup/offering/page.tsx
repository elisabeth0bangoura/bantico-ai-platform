"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { useRouter } from "next/navigation";
import { signOut } from "firebase/auth";
import {
  doc,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";

import {
  auth,
  db,
} from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";


type OfferingState = {
  websiteUrl: string;
  name: string;
  type: string;
  industry: string;
  description: string;
  targetCustomers: string[];
  problemsSolved: string[];
  sourcePages: string[];
  confidence: number | null;
  provider: string;
  model: string;
  analyzed: boolean;
};

type OfferingAgentResponse = {
  name: string;
  type: string;
  industry: string;
  description: string;
  targetCustomers: string[];
  problemsSolved: string[];
  sourcePages?: string[];
  confidence?: number;
  websiteUrl?: string;
  provider?: string;
  model?: string;
};

type PlanId =
  | "starter"
  | "agency"
  | "pro";

type BillingCycle =
  | "monthly"
  | "yearly";

type SignupState = {
  email: string;
  authMethod: "email" | "google" | "";
  businessName: string;
  team: string;
  teamSize: string;
  offering: OfferingState;
  tools: string[];
  redditConnected: boolean;
  gmailConnected: boolean;
  selectedPlan: PlanId;
  billingCycle: BillingCycle;
};

const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;

const ANALYZE_OFFERING_URL =
  process.env.NEXT_PUBLIC_ANALYZE_OFFERING_URL ||
  (FIREBASE_PROJECT_ID
    ? `https://europe-west1-${FIREBASE_PROJECT_ID}.cloudfunctions.net/analyzeOfferingWebsite`
    : "");

function createEmptyOffering(): OfferingState {
  return {
    websiteUrl: "",
    name: "",
    type: "",
    industry: "",
    description: "",
    targetCustomers: [],
    problemsSolved: [],
    sourcePages: [],
    confidence: null,
    provider: "",
    model: "",
    analyzed: false,
  };
}

function createEmptySignupState(): SignupState {
  return {
    email: "",
    authMethod: "",
    businessName: "",
    team: "",
    teamSize: "1",
    offering: createEmptyOffering(),
    tools: [],
    redditConnected: false,
    gmailConnected: false,
    selectedPlan: "starter",
    billingCycle: "monthly",
  };
}

function readSignupDraft(): SignupState {
  const fallback =
    createEmptySignupState();

  if (typeof window === "undefined") {
    return fallback;
  }

  try {
    const stored =
      window.sessionStorage.getItem(
        SIGNUP_STORAGE_KEY,
      );

    if (!stored) return fallback;

    const parsed =
      JSON.parse(stored) as
        Partial<SignupState>;

    return {
      ...fallback,
      ...parsed,
      offering: {
        ...fallback.offering,
        ...(parsed.offering || {}),
      },
      tools: Array.isArray(
        parsed.tools,
      )
        ? parsed.tools
        : [],
      redditConnected:
        parsed.redditConnected === true,
      gmailConnected:
        parsed.gmailConnected === true,
      selectedPlan:
        parsed.selectedPlan === "agency" ||
        parsed.selectedPlan === "pro"
          ? parsed.selectedPlan
          : "starter",
      billingCycle:
        parsed.billingCycle === "yearly"
          ? "yearly"
          : "monthly",
    };
  } catch {
    return fallback;
  }
}

function writeSignupDraft(
  value: SignupState,
) {
  if (typeof window === "undefined") {
    return;
  }

  window.sessionStorage.setItem(
    SIGNUP_STORAGE_KEY,
    JSON.stringify(value),
  );
}


const SHOWCASES = [
  {
    title:
      "Find businesses that need your services",
    description:
      "Search by location and industry. Bantico finds companies with outdated websites, poor SEO, and clear opportunities to improve.",
  },
  {
    title:
      "See exactly why they are a good prospect",
    description:
      "Each opportunity includes website and SEO evidence you can use to explain the problem and show how your service can help.",
  },
  {
    title:
      "Turn opportunities into new clients",
    description:
      "Bantico personalizes and sends the outreach for you, then notifies you when a business wants to learn more.",
  },
];

function BanticoWordmark() {
  return (
    <button
      type="button"
      aria-label="Bantico home"
      className="inline-flex items-center gap-2.5"
    >
      <img
        src="/Bantico_logo.svg"
        alt=""
        className="h-7 w-7 object-contain"
        draggable={false}
      />

    </button>
  );
}

function ShowcasePanel() {
  const [active, setActive] =
    useState(0);

  const [paused, setPaused] =
    useState(false);

  useEffect(() => {
    if (paused) return;

    const interval =
      window.setInterval(() => {
        setActive(
          (current) =>
            (current + 1) %
            SHOWCASES.length,
        );
      }, 7000);

    return () =>
      window.clearInterval(interval);
  }, [paused]);

  return (
    <aside className="hidden h-screen shrink-0 items-center justify-end p-8 lg:flex">
      <div
        className="relative h-full w-[450px] overflow-hidden rounded-xl bg-black"
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <video
          className="absolute inset-0 h-full w-full object-cover"
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden="true"
        >
          <source
            src="/vecteezy_abstract-ethereal-liquid-fluid-gradient-soft-waves_80847932 (1).mp4"
            type="video/mp4"
          />
        </video>

        <div className="absolute inset-0 bg-gradient-to-t from-black via-black/15 to-transparent" />

        <div className="absolute inset-x-0 top-8 z-10 flex justify-center">
          <span className="text-[7px] font-semibold tracking-[0.42em] text-white/85">
            CLIENT ACQUISITION
          </span>
        </div>

        <div className="absolute bottom-12 left-8 right-8 z-10 text-white">
          <div
            key={SHOWCASES[active].title}
            className="animate-[signupSlideText_500ms_ease-out]"
          >
            <h2 className="text-[18px] font-semibold leading-6 tracking-[-0.015em]">
              {SHOWCASES[active].title}
            </h2>

            <p className="mt-2 max-w-[350px] text-[13px] leading-[1.45] text-white/80">
              {SHOWCASES[active].description}
            </p>
          </div>
        </div>

        <div className="absolute bottom-4 left-0 right-0 z-10 flex justify-center gap-2">
          {SHOWCASES.map(
            (item, index) => (
              <button
                key={item.title}
                type="button"
                aria-label={`Show slide ${index + 1}`}
                onClick={() =>
                  setActive(index)
                }
                className={`h-2 rounded-full transition-all duration-300 ${
                  index === active
                    ? "w-9 bg-white"
                    : "w-3 bg-neutral-400 hover:bg-neutral-300"
                }`}
              />
            ),
          )}
        </div>
      </div>
    </aside>
  );
}

function ArrowLeftIcon() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M15 18L9 12L15 6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BackButton({
  onClick,
}: {
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mb-8 inline-flex w-fit items-center gap-1.5 text-[13px] font-medium text-[#69707d] transition hover:text-[#111111]"
    >
      <ArrowLeftIcon />
      Back
    </button>
  );
}

function ProgressLine({
  step,
}: {
  step: number;
}) {
  const total = 10;

  const targetProgress =
    (step / total) * 100;

  const fallbackProgress =
    Math.max(
      0,
      ((step - 1) / total) * 100,
    );

  const [progress, setProgress] =
    useState(
      fallbackProgress,
    );

  useEffect(() => {
    let previousProgress =
      fallbackProgress;

    if (
      typeof window !==
      "undefined"
    ) {
      const stored =
        window.sessionStorage.getItem(
          "bantico_signup_progress",
        );

      const parsed =
        stored !== null
          ? Number(stored)
          : NaN;

      if (
        Number.isFinite(parsed)
      ) {
        previousProgress =
          Math.max(
            0,
            Math.min(
              100,
              parsed,
            ),
          );
      }
    }

    setProgress(
      previousProgress,
    );

    let secondFrame = 0;

    const firstFrame =
      window.requestAnimationFrame(
        () => {
          secondFrame =
            window.requestAnimationFrame(
              () => {
                setProgress(
                  targetProgress,
                );
              },
            );
        },
      );

    window.sessionStorage.setItem(
      "bantico_signup_progress",
      String(
        targetProgress,
      ),
    );

    return () => {
      window.cancelAnimationFrame(
        firstFrame,
      );

      if (secondFrame) {
        window.cancelAnimationFrame(
          secondFrame,
        );
      }
    };
  }, [
    fallbackProgress,
    targetProgress,
  ]);

  return (
    <div
      className="h-[3px] w-full overflow-hidden bg-[#ECECEF]"
      aria-label={`Onboarding step ${step} of ${total}`}
    >
      <div
        className="h-full bg-[#7A74FF] will-change-[width]"
        style={{
          width:
            `${progress}%`,
          transition:
            "width 650ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      />
    </div>
  );
}

function PageShell({
  step,
  children,
}: {
  step: number | null;
  children: React.ReactNode;
}) {
  const router = useRouter();

  async function handleLogout() {
    try {
      await signOut(auth);
    } finally {
      router.replace("/login");
    }
  }

  const currentEmail =
    auth.currentUser?.email || "";

  return (
    <div
      className="relative min-h-screen bg-[#F5F5F5] text-[#303136]"
      style={{
        fontFamily:
          'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      {step !== null ? (
        <div className="absolute inset-x-0 top-0 z-50">
          <ProgressLine step={step} />
        </div>
      ) : null}

      <div className="absolute top-[3px] z-40 flex h-[40px] w-full items-center justify-between px-[14px] text-[#9A9BA0]">
        <div className="flex flex-1 items-center justify-start">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center overflow-hidden">
            <img
              src="/Bantico_logo.svg"
              alt="Bantico"
              width={18}
              height={18}
              className="block h-[18px] w-[18px] object-contain"
              draggable={false}
            />
          </span>
        </div>

        <div className="flex flex-1 items-center justify-center" />

        <div className="flex flex-1 items-center justify-end gap-3 text-[12px] font-[450]">
          <span className="hidden sm:inline">
            {currentEmail}
          </span>

          <button
            type="button"
            onClick={() =>
              void handleLogout()
            }
            className="text-[#313238] transition hover:text-black"
          >
            Log out
          </button>
        </div>
      </div>

      <div className="flex min-h-screen items-center justify-center overflow-auto px-6 py-20">
        {children}
      </div>

      <style jsx global>{`
        .hide-textarea-scrollbar {
          scrollbar-width: none;
          -ms-overflow-style: none;
        }

        .hide-textarea-scrollbar::-webkit-scrollbar {
          display: none;
          width: 0;
          height: 0;
        }
      `}</style>
    </div>
  );
}


function normalizeOfferingUrl(
  value: string,
) {
  const trimmed =
    value.trim();
  if (!trimmed) return "";
  const url =
    /^https?:\/\//i.test(
      trimmed,
    )
      ? trimmed
      : `https://${trimmed}`;
  try {
    return new URL(
      url,
    ).toString();
  } catch {
    return trimmed;
  }
}


function isValidOfferingUrl(
  value: string,
) {
  try {
    const normalized =
      normalizeOfferingUrl(
        value,
      );

    if (!normalized) {
      return false;
    }

    new URL(normalized);

    return true;
  } catch {
    return false;
  }
}

async function requestOfferingAnalysis(
  websiteUrl: string,
): Promise<OfferingAgentResponse> {
  if (!ANALYZE_OFFERING_URL) {
    throw new Error(
      "Offering AI endpoint is missing. Set NEXT_PUBLIC_FIREBASE_PROJECT_ID or NEXT_PUBLIC_ANALYZE_OFFERING_URL.",
    );
  }

  const controller =
    new AbortController();

  const timeout =
    window.setTimeout(
      () =>
        controller.abort(),
      120_000,
    );

  try {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      throw new Error(
        "Authentication is required. Please sign in again.",
      );
    }

    const organisationId =
      window.sessionStorage.getItem(
        ORGANISATION_ID_KEY,
      );

    const workspaceId =
      window.sessionStorage.getItem(
        WORKSPACE_ID_KEY,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      throw new Error(
        "Your Organisation or Workspace could not be found. Please go back and complete the previous onboarding steps.",
      );
    }

    const idToken =
      await currentUser.getIdToken();

    const response =
      await fetch(
        ANALYZE_OFFERING_URL,
        {
          method:
            "POST",
          headers: {
            "Content-Type":
              "application/json",
            Authorization:
              `Bearer ${idToken}`,
          },
          body:
            JSON.stringify({
              websiteUrl,
              organisationId,
              workspaceId,
              idToken,
            }),
          signal:
            controller.signal,
        },
      );

    const rawBody =
      await response.text();

    let data:
      | Record<
          string,
          unknown
        >
      | null = null;

    try {
      data = rawBody
        ? (JSON.parse(
            rawBody,
          ) as Record<
            string,
            unknown
          >)
        : null;
    } catch {
      data = null;
    }

    if (!response.ok) {
      const message =
        typeof data?.message ===
        "string"
          ? data.message
          : typeof data?.error ===
              "string"
            ? data.error
            : `Website analysis failed (${response.status}).`;

      throw new Error(
        message,
      );
    }

    if (!data) {
      throw new Error(
        "The offering agent returned an invalid response.",
      );
    }

    const name =
      typeof data.name ===
      "string"
        ? data.name.trim()
        : "";

    const type =
      typeof data.type ===
      "string"
        ? data.type.trim()
        : "";

    const industry =
      typeof data.industry ===
      "string"
        ? data.industry.trim()
        : "";

    const description =
      typeof data.description ===
      "string"
        ? data.description.trim()
        : "";

    if (
      !name ||
      !description
    ) {
      throw new Error(
        "The offering agent could not determine enough information from this website.",
      );
    }

    return {
      name,
      type,
      industry,
      description,

      targetCustomers:
        Array.isArray(
          data.targetCustomers,
        )
          ? data.targetCustomers
              .map(String)
              .map((value) =>
                value.trim(),
              )
              .filter(Boolean)
          : [],

      problemsSolved:
        Array.isArray(
          data.problemsSolved,
        )
          ? data.problemsSolved
              .map(String)
              .map((value) =>
                value.trim(),
              )
              .filter(Boolean)
          : [],

      sourcePages:
        Array.isArray(
          data.sourcePages,
        )
          ? data.sourcePages
              .map(String)
              .map((value) =>
                value.trim(),
              )
              .filter(Boolean)
          : [],

      confidence:
        typeof data.confidence ===
        "number"
          ? data.confidence
          : undefined,

      websiteUrl:
        typeof data.websiteUrl ===
        "string"
          ? data.websiteUrl
          : websiteUrl,

      provider:
        typeof data.provider ===
        "string"
          ? data.provider
          : undefined,

      model:
        typeof data.model ===
        "string"
          ? data.model
          : undefined,
    };
  } catch (error) {
    if (
      error instanceof
        DOMException &&
      error.name ===
        "AbortError"
    ) {
      throw new Error(
        "Website analysis took too long. Please try again.",
      );
    }

    throw error;
  } finally {
    window.clearTimeout(
      timeout,
    );
  }
}

export default function OfferingPage() {
  const router = useRouter();
  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );
  const [analyzing, setAnalyzing] =
    useState(false);
  const [err, setErr] =
    useState<string | null>(
      null,
    );

  const offeringStepViewedRef =
    useRef(false);

  const savingRef =
    useRef(false);

  useEffect(() => {
    const draft =
      readSignupDraft();

    const isOldWrangleDemo =
      draft.offering.name
        .trim()
        .toLowerCase() ===
        "wrangle" &&
      draft.offering.type
        .trim()
        .toLowerCase() ===
        "saas" &&
      draft.offering.description
        .toLowerCase()
        .includes(
          "recruiting",
        );

    const hasRealAnalysis =
      draft.offering.analyzed ===
        true &&
      draft.offering.name
        .trim()
        .length > 0 &&
      draft.offering.description
        .trim()
        .length > 0;

    if (isOldWrangleDemo) {
      const cleanedDraft = {
        ...draft,
        offering:
          createEmptyOffering(),
      };

      writeSignupDraft(
        cleanedDraft,
      );

      setSignup(
        cleanedDraft,
      );
    } else if (
      draft.offering.analyzed &&
      !hasRealAnalysis
    ) {
      const cleanedDraft = {
        ...draft,
        offering: {
          ...createEmptyOffering(),
          websiteUrl:
            draft.offering.websiteUrl,
        },
      };

      writeSignupDraft(
        cleanedDraft,
      );

      setSignup(
        cleanedDraft,
      );
    } else {
      setSignup(draft);
    }

    if (
      !offeringStepViewedRef.current
    ) {
      offeringStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "offering",
          stepNumber: 5,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
        },
      );
    }
  }, []);

  function setOffering(
    patch:
      Partial<OfferingState>,
  ) {
    setSignup((current) => {
      const next = {
        ...current,
        offering: {
          ...current.offering,
          ...patch,
        },
      };
      writeSignupDraft(next);
      return next;
    });
  }

  async function analyze() {
    const websiteUrl =
      normalizeOfferingUrl(
        signup.offering.websiteUrl,
      );

    if (
      !websiteUrl ||
      !isValidOfferingUrl(
        websiteUrl,
      )
    ) {
      setErr(
        "Please enter a valid website.",
      );
      return;
    }

    if (analyzing) {
      return;
    }

    setAnalyzing(true);
    setErr(null);

    if (
      process.env.NODE_ENV ===
      "development"
    ) {
      console.log(
        "[Offering] Sending website to AI agent:",
        {
          endpoint:
            ANALYZE_OFFERING_URL,
          websiteUrl,
        },
      );
    }

    trackMixpanel(
      "Website Analysis Started",
      {
        step:
          "offering",
        stepNumber: 5,
        websiteUrl,
        funnel:
          "signup_paid_activation",
      },
    );

    try {
      const analysis =
        await requestOfferingAnalysis(
          websiteUrl,
        );

      setOffering({
        websiteUrl:
          analysis.websiteUrl ||
          websiteUrl,
        name:
          analysis.name,
        type:
          analysis.type,
        industry:
          analysis.industry,
        description:
          analysis.description,
        targetCustomers:
          analysis.targetCustomers,
        problemsSolved:
          analysis.problemsSolved,
        sourcePages:
          analysis.sourcePages ||
          [],
        confidence:
          typeof analysis.confidence ===
          "number"
            ? analysis.confidence
            : null,
        provider:
          analysis.provider ||
          "",
        model:
          analysis.model ||
          "",
        analyzed: true,
      });

      trackMixpanel(
        "Website Analysis Completed",
        {
          step:
            "offering",
          stepNumber: 5,
          funnel:
            "signup_paid_activation",
          websiteUrl:
            analysis.websiteUrl ||
            websiteUrl,
          offeringName:
            analysis.name,
          offeringType:
            analysis.type,
          offeringIndustry:
            analysis.industry,
          targetCustomerCount:
            analysis.targetCustomers
              .length,
          problemsSolvedCount:
            analysis.problemsSolved
              .length,
          confidence:
            analysis.confidence ??
            null,
          provider:
            analysis.provider ||
            null,
          model:
            analysis.model ||
            null,
        },
      );
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : "Could not analyze this website.";

      console.error(
        "Offering website analysis failed:",
        error,
      );

      setErr(
        message,
      );

      trackMixpanel(
        "Website Analysis Failed",
        {
          step:
            "offering",
          stepNumber: 5,
          funnel:
            "signup_paid_activation",
          websiteUrl,
          error:
            message,
        },
      );
    } finally {
      setAnalyzing(false);
    }
  }

  async function saveOfferingAndContinue() {
    if (savingRef.current) {
      return;
    }

    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      window.alert(
        "You are not signed in. Please sign in again.",
      );
      return;
    }

    const organisationId =
      window.sessionStorage.getItem(
        ORGANISATION_ID_KEY,
      );

    const workspaceId =
      window.sessionStorage.getItem(
        WORKSPACE_ID_KEY,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      window.alert(
        "Your Organisation or Workspace could not be found. Please go back and complete the previous onboarding steps.",
      );
      return;
    }

    const offering = {
      websiteUrl:
        normalizeOfferingUrl(
          signup.offering.websiteUrl,
        ),
      name:
        signup.offering.name.trim(),
      type:
        signup.offering.type.trim(),
      industry:
        signup.offering.industry.trim(),
      description:
        signup.offering.description.trim(),
      targetCustomers:
        signup.offering.targetCustomers,
      problemsSolved:
        signup.offering.problemsSolved,
      sourcePages:
        signup.offering.sourcePages,
      confidence:
        signup.offering.confidence,
      provider:
        signup.offering.provider,
      model:
        signup.offering.model,
      analyzed:
        signup.offering.analyzed,
    };

    if (!offering.websiteUrl) {
      setErr(
        "Please enter a valid website.",
      );
      return;
    }

    savingRef.current =
      true;

    setErr(null);

    try {
      const organisationRef =
        doc(
          db,
          "Organisation",
          organisationId,
        );

      const workspaceRef =
        doc(
          organisationRef,
          "WorkSpace",
          workspaceId,
        );

      const batch =
        writeBatch(db);

      batch.set(
        organisationRef,
        {
          offering,
          companyType:
            offering.type || null,
          industry:
            offering.industry || null,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        workspaceRef,
        {
          offering,
          companyType:
            offering.type || null,
          industry:
            offering.industry || null,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      await batch.commit();

      const nextSignup = {
        ...signup,
        offering,
      };

      setSignup(
        nextSignup,
      );

      writeSignupDraft(
        nextSignup,
      );

      identifyMixpanelUser(
        currentUser.uid,
      );

      setMixpanelPeople({
        offeringWebsite:
          offering.websiteUrl,
        offeringName:
          offering.name ||
          null,
        offeringType:
          offering.type ||
          null,
        offeringIndustry:
          offering.industry ||
          null,
        organisationId,
        workspaceId,
        onboardingStep:
          "offering",
        onboardingStepNumber:
          5,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "offering",
          stepNumber: 5,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
          organisationId,
          workspaceId,
          offeringWebsite:
            offering.websiteUrl,
          offeringName:
            offering.name ||
            null,
          offeringType:
            offering.type ||
            null,
          offeringIndustry:
            offering.industry ||
            null,
          hasDescription:
            offering.description.length >
            0,
          targetCustomerCount:
            offering.targetCustomers.length,
          problemsSolvedCount:
            offering.problemsSolved.length,
          analyzed:
            offering.analyzed,
        },
      );

      router.push(
        "/signup/tools",
      );
    } catch (error) {
      console.error(
        "Failed to save offering:",
        error,
      );

      setErr(
        error instanceof Error
          ? error.message
          : "Could not save your offering. Please try again.",
      );
    } finally {
      savingRef.current =
        false;
    }
  }

  const o =
    signup.offering;

  const hasAnalysisResults =
    o.analyzed === true &&
    o.name.trim().length >
      0 &&
    o.description.trim()
      .length > 0;

  return (
    <PageShell step={5}>
      <div className="w-full max-w-[440px]">
        <div className="mb-7">
          <h1 className="text-[21px] font-[500] leading-[1.25] tracking-[-0.025em] text-[#242529]">
            What are you offering?
          </h1>

          <p className="mt-2 text-[14px] leading-5 text-[#777980]">
            Add your website and Bantico will analyze what you sell, who it is for, and which problems you solve.
          </p>
        </div>

        {!hasAnalysisResults ? (
          <div>
            <label
              htmlFor="offering-website"
              className="mb-[7px] block text-[14px] font-[450] text-[#66676C]"
            >
              Website
            </label>

            <input
              id="offering-website"
              value={
                o.websiteUrl
              }
              onChange={(event) =>
                setOffering({
                  websiteUrl:
                    event.target.value,
                  name: "",
                  type: "",
                  industry: "",
                  description: "",
                  targetCustomers: [],
                  problemsSolved: [],
                  sourcePages: [],
                  confidence: null,
                  provider: "",
                  model: "",
                  analyzed: false,
                })
              }
              placeholder="https://yourcompany.com"
              className="h-[40px] w-full rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-[14px] text-[#2E2F33] outline-none transition placeholder:text-[#AAAAB0] hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
            />

            <button
              type="button"
              onClick={() =>
                void analyze()
              }
              disabled={
                analyzing
              }
              className="mt-5 flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] disabled:cursor-not-allowed disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:shadow-none"
            >
              {analyzing
                ? "Analyzing website..."
                : "Analyze website"}
            </button>
          </div>
        ) : (
          <div className="flex flex-col gap-[14px]">
            <label className="block">
              <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
                Offering
              </span>

              <input
                value={o.name}
                onChange={(event) =>
                  setOffering({
                    name:
                      event.target.value,
                  })
                }
                className="h-[40px] w-full rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-[14px] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
              />
            </label>

            <label className="block">
              <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
                Type
              </span>

              <input
                value={o.type}
                onChange={(event) =>
                  setOffering({
                    type:
                      event.target.value,
                  })
                }
                className="h-[40px] w-full rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-[14px] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
              />
            </label>

            <label className="block">
              <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
                Industry
              </span>

              <input
                value={o.industry}
                onChange={(event) =>
                  setOffering({
                    industry:
                      event.target.value,
                  })
                }
                className="h-[40px] w-full rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-[14px] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
              />
            </label>

            <label className="block">
              <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
                What you sell
              </span>

              <textarea
                rows={4}
                value={
                  o.description
                }
                onChange={(event) =>
                  setOffering({
                    description:
                      event.target.value,
                  })
                }
                className="hide-textarea-scrollbar w-full resize-none overflow-y-auto rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 py-2.5 text-[14px] leading-5 text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5] focus:outline-none focus:ring-0"
              />
            </label>

            {o.targetCustomers.length >
            0 ? (
              <div>
                <p className="mb-[7px] text-[14px] font-[450] text-[#66676C]">
                  Best for
                </p>

                <div className="flex flex-wrap gap-2">
                  {o.targetCustomers.map(
                    (item) => (
                      <span
                        key={item}
                        className="rounded-[7px] border border-[#D8D9DC] bg-transparent px-2.5 py-1.5 text-[12px] text-[#55565C]"
                      >
                        {item}
                      </span>
                    ),
                  )}
                </div>
              </div>
            ) : null}

            {o.problemsSolved.length >
            0 ? (
              <div>
                <p className="mb-[7px] text-[14px] font-[450] text-[#66676C]">
                  Problems you solve
                </p>

                <div className="flex flex-col gap-2">
                  {o.problemsSolved.map(
                    (item) => (
                      <div
                        key={item}
                        className="flex gap-2.5 text-[13px] leading-5 text-[#55565C]"
                      >
                        <span className="mt-[8px] h-1 w-1 shrink-0 rounded-full bg-[#929398]" />
                        <span>
                          {item}
                        </span>
                      </div>
                    ),
                  )}
                </div>
              </div>
            ) : null}

            <button
              type="button"
              onClick={() =>
                void saveOfferingAndContinue()
              }
              className="mt-1 flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F]"
            >
              Continue
            </button>
          </div>
        )}

        {err ? (
          <p className="mt-4 text-[13px] leading-5 text-rose-600">
            {err}
          </p>
        ) : null}
      </div>
    </PageShell>
  );
}
