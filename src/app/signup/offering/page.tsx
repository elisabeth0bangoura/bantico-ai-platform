"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import { useRouter } from "next/navigation";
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

  return (
    <div className="relative min-h-screen bg-white text-[#414141]">
      {step !== null ? (
        <div className="sticky inset-x-0 top-0 z-50">
          <ProgressLine step={step} />
        </div>
      ) : null}

      <div className="flex min-h-[calc(100vh-3px)] bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-[3px] z-40 shrink-0 border-b border-black/[0.03] bg-white/95 px-8 pb-0 pt-8 backdrop-blur-sm">
            <BanticoWordmark />
          </div>

          <main className="flex flex-1 px-8">
            <div className="mx-auto flex w-full max-w-sm flex-col justify-center py-12">
              {children}
            </div>
          </main>

          <footer className="flex w-full shrink-0 flex-col items-center justify-between gap-5 px-8 pb-8 pt-4 text-[12px] text-[#777b79] lg:flex-row">
            <div>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() =>
                  router.push("/login")
                }
                className="text-[#7A74FF] transition hover:text-[#6B64F5]"
              >
                Log In
              </button>
            </div>

            <div className="flex items-center gap-5">
              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Privacy
              </button>
              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Terms
              </button>
              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Learn
              </button>
            </div>
          </footer>
        </div>
      </div>

      <style jsx global>{`
        @keyframes signupSlideText {
          from {
            opacity: 0;
            transform: translateY(8px);
          }
          to {
            opacity: 1;
            transform: translateY(0);
          }
        }

        .signup-scroll-area {
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }

        .signup-scroll-area::-webkit-scrollbar {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }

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
    const response =
      await fetch(
        ANALYZE_OFFERING_URL,
        {
          method:
            "POST",
          headers: {
            "Content-Type":
              "application/json",
          },
          body:
            JSON.stringify({
              websiteUrl,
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
          websiteUrl:
            analysis.websiteUrl ||
            websiteUrl,
          offeringName:
            analysis.name,
          offeringType:
            analysis.type,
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
      <div className="w-full">
        <BackButton
          onClick={() =>
            router.push(
              "/signup/team-size",
            )
          }
        />

        <div className="mb-8">
          <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
            What are you offering?
          </h1>
          <p className="mt-4 text-sm text-[#69707d]">
            Add your website and Bantico will analyze what you sell, who it is for, and which problems you solve.
          </p>
        </div>

        {!hasAnalysisResults ? (
          <>
            <label className="mb-2 block text-[13px] text-[#666A68]">
              Website
            </label>
            <input
              value={
                o.websiteUrl
              }
              onChange={(event) =>
                setOffering({
                  websiteUrl:
                    event.target.value,
                  name: "",
                  type: "",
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
              className="h-[38px] w-full rounded-md border border-[#D9DDDB] bg-white px-3 text-[13px] outline-none"
            />
            <button
              type="button"
              onClick={() =>
                void analyze()
              }
              disabled={
                analyzing
              }
              className="mt-5 flex h-9 w-full items-center justify-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white disabled:bg-[#C2C0F9]"
            >
              {analyzing
                ? "Analyzing website..."
                : "Analyze website"}
            </button>
          </>
        ) : (
          <div className="flex flex-col gap-6">
            <div>
              <label className="mb-2 block text-[13px] text-[#666A68]">
                Offering
              </label>
              <input
                value={o.name}
                onChange={(event) =>
                  setOffering({
                    name:
                      event.target
                        .value,
                  })
                }
                className="h-[38px] w-full rounded-md border border-[#D9DDDB] bg-white px-3 text-[13px]"
              />
            </div>

            <div>
              <label className="mb-2 block text-[13px] text-[#666A68]">
                Type
              </label>
              <input
                value={o.type}
                onChange={(event) =>
                  setOffering({
                    type:
                      event.target
                        .value,
                  })
                }
                className="h-[38px] w-full rounded-md border border-[#D9DDDB] bg-white px-3 text-[13px]"
              />
            </div>

            <div>
              <label className="mb-2 block text-[13px] text-[#666A68]">
                What you sell
              </label>
              <textarea
                rows={4}
                value={
                  o.description
                }
                onChange={(event) =>
                  setOffering({
                    description:
                      event.target
                        .value,
                  })
                }
                className="hide-textarea-scrollbar w-full resize-none overflow-y-auto rounded-md border border-[#D9DDDB] bg-white px-3 py-2.5 text-[13px] outline-none focus:border-[#D9DDDB] focus:outline-none focus:ring-0"
              />
            </div>

            {o.targetCustomers
              .length > 0 ? (
              <div>
                <p className="mb-2 text-[13px] text-[#666A68]">
                  Best for
                </p>
                <div className="flex flex-wrap gap-2">
                  {o.targetCustomers.map(
                    (item) => (
                      <span
                        key={
                          item
                        }
                        className="rounded-md border border-[#DFE3EA] bg-white px-2.5 py-1.5 text-[12px]"
                      >
                        {item}
                      </span>
                    ),
                  )}
                </div>
              </div>
            ) : null}

            {o.problemsSolved
              .length > 0 ? (
              <div>
                <p className="mb-2 text-[13px] text-[#666A68]">
                  Problems you solve
                </p>
                <div className="flex flex-col gap-1.5">
                  {o.problemsSolved.map(
                    (item) => (
                      <div
                        key={
                          item
                        }
                        className="flex gap-2 text-[12px] text-[#4E545F]"
                      >
                        <span className="mt-[7px] h-1 w-1 rounded-full bg-[#7A74FF]" />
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
              className="inline-flex h-9 w-fit items-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white"
            >
              Continue
            </button>
          </div>
        )}

        {err ? (
          <p className="mt-4 text-sm text-rose-600">
            {err}
          </p>
        ) : null}
      </div>
    </PageShell>
  );
}