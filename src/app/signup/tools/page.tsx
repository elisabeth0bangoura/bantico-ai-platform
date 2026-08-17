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
  description: string;
  targetCustomers: string[];
  problemsSolved: string[];
  sourcePages: string[];
  confidence: number | null;
  provider: string;
  model: string;
  analyzed: boolean;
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
    </div>
  );
}


const TOOL_OPTIONS = [
  {
    label: "Apollo",
    icon: "https://www.google.com/s2/favicons?domain=apollo.io&sz=32",
  },
  {
    label: "Instantly",
    icon: "https://www.google.com/s2/favicons?domain=instantly.ai&sz=32",
  },
  {
    label: "Lemlist",
    icon: "https://www.google.com/s2/favicons?domain=lemlist.com&sz=32",
  },
  {
    label: "Clay",
    icon: "https://www.google.com/s2/favicons?domain=clay.com&sz=32",
  },
  {
    label: "LinkedIn Sales Nav",
    icon: "https://www.google.com/s2/favicons?domain=linkedin.com&sz=32",
  },
  {
    label: "HubSpot",
    icon: "https://www.google.com/s2/favicons?domain=hubspot.com&sz=32",
  },
  {
    label: "Smartlead",
    icon: "https://www.google.com/s2/favicons?domain=smartlead.ai&sz=32",
  },
  {
    label: "I don't use any tools",
    icon: null,
  },
];

export default function ToolsPage() {
  const router = useRouter();
  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  const toolsStepViewedRef =
    useRef(false);

  const savingRef =
    useRef(false);

  useEffect(() => {
    setSignup(readSignupDraft());

    if (
      !toolsStepViewedRef.current
    ) {
      toolsStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "tools",
          stepNumber: 6,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
        },
      );
    }
  }, []);

  function setTools(
    tools: string[],
  ) {
    const next = {
      ...signup,
      tools,
    };
    setSignup(next);
    writeSignupDraft(next);
  }

  function toggle(
    label: string,
  ) {
    if (
      label ===
      "I don't use any tools"
    ) {
      setTools(
        signup.tools.includes(
          label,
        )
          ? []
          : [label],
      );
      return;
    }

    const withoutNone =
      signup.tools.filter(
        (item) =>
          item !==
          "I don't use any tools",
      );

    setTools(
      withoutNone.includes(
        label,
      )
        ? withoutNone.filter(
            (item) =>
              item !== label,
          )
        : [
            ...withoutNone,
            label,
          ],
    );
  }

  async function saveToolsAndContinue() {
    if (
      signup.tools.length ===
        0 ||
      savingRef.current
    ) {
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

    const tools = Array.from(
      new Set(
        signup.tools
          .map((tool) =>
            tool.trim(),
          )
          .filter(Boolean),
      ),
    );

    const usesNoTools =
      tools.length === 1 &&
      tools[0] ===
        "I don't use any tools";

    savingRef.current =
      true;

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

      const personRef =
        doc(
          workspaceRef,
          "People",
          currentUser.uid,
        );

      const batch =
        writeBatch(db);

      batch.set(
        organisationRef,
        {
          tools,
          usesNoTools,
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
          tools,
          usesNoTools,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        personRef,
        {
          onboardingTools:
            tools,
          onboardingUsesNoTools:
            usesNoTools,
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
        tools,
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
        tools,
        usesNoTools,
        organisationId,
        workspaceId,
        onboardingStep:
          "tools",
        onboardingStepNumber:
          6,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "tools",
          stepNumber: 6,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
          tools,
          toolsCount:
            tools.length,
          usesNoTools,
          organisationId,
          workspaceId,
        },
      );

      router.push(
        "/signup/choose-start",
      );
    } catch (error) {
      console.error(
        "Failed to save tools:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not save your tools. Please try again.",
      );
    } finally {
      savingRef.current =
        false;
    }
  }

  return (
    <PageShell step={6}>
      <div className="w-full max-w-[440px]">
        <div className="mb-7">
          <h1 className="text-[21px] font-[500] leading-[1.25] tracking-[-0.025em] text-[#242529]">
            What tools are you already using?
          </h1>

          <p className="mt-2 text-[14px] leading-5 text-[#777980]">
            Select all that apply. We&apos;ll show you how Bantico fits into your stack.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {TOOL_OPTIONS.map(
            (tool) => {
              const selected =
                signup.tools.includes(
                  tool.label,
                );

              return (
                <button
                  key={tool.label}
                  type="button"
                  onClick={() =>
                    toggle(tool.label)
                  }
                  className={`flex h-[40px] items-center gap-2 rounded-[7px] border px-[12px] text-[14px] font-[450] outline-none transition ${
                    selected
                      ? "border-[#AEB0B5] bg-white text-[#242529] shadow-[0_1px_2px_rgba(0,0,0,0.04)]"
                      : "border-[#D8D9DC] bg-transparent text-[#55565C] hover:border-[#BFC0C5] hover:bg-black/[0.015]"
                  }`}
                >
                  {tool.icon ? (
                    <img
                      src={tool.icon}
                      alt=""
                      className="h-[17px] w-[17px] shrink-0 rounded-[3px] object-contain"
                    />
                  ) : null}

                  <span>
                    {tool.label}
                  </span>
                </button>
              );
            },
          )}
        </div>

        <button
          type="button"
          disabled={
            signup.tools.length ===
            0
          }
          onClick={() =>
            void saveToolsAndContinue()
          }
          className="mt-7 flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] disabled:cursor-not-allowed disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:shadow-none"
        >
          Continue
        </button>
      </div>
    </PageShell>
  );
}