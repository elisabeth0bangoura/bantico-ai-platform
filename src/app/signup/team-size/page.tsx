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

  return (
    <div className="relative h-screen overflow-hidden bg-white text-[#414141]">
      {step !== null ? (
        <div className="absolute inset-x-0 top-0 z-50">
          <ProgressLine step={step} />
        </div>
      ) : null}

    
      <div className="flex min-h-screen bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-[3px] z-40 shrink-0 border-b border-black/[0.03] bg-white/95 px-8 pb-0 pt-8 backdrop-blur-sm">
            <BanticoWordmark />
          </div>


          <div className="signup-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-8">
            <div className="mx-auto flex min-h-full w-full max-w-sm flex-col items-center justify-center py-8">
              {children}
            </div>
          </div>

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
      `}</style>
    </div>
  );
}


const TEAM_SIZES = [
  { label: "Just me", value: "1" },
  { label: "2–5", value: "2-5" },
  { label: "6–20", value: "6-20" },
  { label: "20+", value: "20+" },
];

function clamp(
  value: number,
  min: number,
  max: number,
) {
  return Math.max(
    min,
    Math.min(max, value),
  );
}

export default function TeamSizePage() {
  const router = useRouter();

  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  const [idx, setIdx] =
    useState(0);

  const [dragP, setDragP] =
    useState<number | null>(null);

  const [railWidth, setRailWidth] =
    useState(0);

  const railRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const draggingRef =
    useRef(false);

  const lastPRef =
    useRef(0);

  const lockedStepRef =
    useRef<number | null>(
      null,
    );

  const teamSizeStepViewedRef =
    useRef(false);

  const savingRef =
    useRef(false);

  useEffect(() => {
    const draft =
      readSignupDraft();

    setSignup(draft);

    const found =
      TEAM_SIZES.findIndex(
        (item) =>
          item.value ===
          draft.teamSize,
      );

    setIdx(
      found >= 0
        ? found
        : 0,
    );

    if (
      !teamSizeStepViewedRef.current
    ) {
      teamSizeStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "team_size",
          stepNumber: 4,
          totalSteps: 10,
        },
      );
    }
  }, []);

  useEffect(() => {
    const element =
      railRef.current;

    if (!element) {
      return;
    }

    const update = () => {
      setRailWidth(
        element
          .getBoundingClientRect()
          .width,
      );
    };

    update();

    const observer =
      typeof ResizeObserver !==
      "undefined"
        ? new ResizeObserver(
            update,
          )
        : null;

    observer?.observe(element);

    window.addEventListener(
      "resize",
      update,
    );

    return () => {
      observer?.disconnect();

      window.removeEventListener(
        "resize",
        update,
      );
    };
  }, []);

  const KNOB = 40;
  const GAP = 8;
  const DOT = 8;
  const MAGNET_PX = 18;
  const RELEASE_PX = 26;

  const railW =
    Math.max(
      railWidth || 384,
      240,
    );

  const START_X =
    KNOB + GAP;

  const END_X =
    Math.max(
      START_X,
      railW - KNOB,
    );

  const TRAVEL =
    Math.max(
      1,
      END_X - START_X,
    );

  const safeIdx =
    clamp(
      idx,
      0,
      TEAM_SIZES.length - 1,
    );

  const snappedP =
    safeIdx /
    (TEAM_SIZES.length - 1);

  const previewIdx =
    useMemo(() => {
      if (dragP == null) {
        return safeIdx;
      }

      return clamp(
        Math.round(
          dragP *
            (TEAM_SIZES.length -
              1),
        ),
        0,
        TEAM_SIZES.length -
          1,
      );
    }, [
      dragP,
      safeIdx,
    ]);

  const displayIdx =
    dragP == null
      ? safeIdx
      : previewIdx;

  const selectedSize =
    TEAM_SIZES[
      displayIdx
    ];

  const visualP =
    dragP ?? snappedP;

  const knobLeft =
    START_X +
    visualP * TRAVEL;

  const fillWidth =
    clamp(
      knobLeft - GAP,
      KNOB,
      railW,
    );

  function knobLeftForIndex(
    index: number,
  ) {
    const progress =
      index /
      (TEAM_SIZES.length - 1);

    return (
      START_X +
      progress * TRAVEL
    );
  }

  function saveTeamSize(
    value: string,
  ) {
    setSignup((current) => {
      const next = {
        ...current,
        teamSize: value,
      };

      writeSignupDraft(next);

      return next;
    });
  }

  function selectIndex(
    index: number,
  ) {
    const nextIndex =
      clamp(
        index,
        0,
        TEAM_SIZES.length - 1,
      );

    setIdx(nextIndex);
    setDragP(null);

    saveTeamSize(
      TEAM_SIZES[
        nextIndex
      ].value,
    );
  }

  function pFromClientX(
    clientX: number,
  ) {
    const element =
      railRef.current;

    if (!element) {
      return 0;
    }

    const rect =
      element
        .getBoundingClientRect();

    const x =
      clamp(
        clientX -
          rect.left,
        0,
        railW,
      );

    return clamp(
      (x - START_X) /
        TRAVEL,
      0,
      1,
    );
  }

  function updateFromClientX(
    clientX: number,
  ) {
    const rawP =
      pFromClientX(
        clientX,
      );

    const nearestIndex =
      Math.round(
        rawP *
          (TEAM_SIZES.length -
            1),
      );

    const stepP =
      nearestIndex /
      (TEAM_SIZES.length - 1);

    const rawKnobLeft =
      START_X +
      rawP * TRAVEL;

    const stepKnobLeft =
      START_X +
      stepP * TRAVEL;

    const distance =
      Math.abs(
        rawKnobLeft -
          stepKnobLeft,
      );

    let nextP =
      rawP;

    if (
      lockedStepRef.current !=
      null
    ) {
      const lockedP =
        lockedStepRef.current /
        (TEAM_SIZES.length -
          1);

      const lockedLeft =
        START_X +
        lockedP * TRAVEL;

      if (
        Math.abs(
          rawKnobLeft -
            lockedLeft,
        ) <= RELEASE_PX
      ) {
        nextP =
          lockedP;
      } else {
        lockedStepRef.current =
          null;
      }
    }

    if (
      lockedStepRef.current ==
        null &&
      distance <= MAGNET_PX
    ) {
      lockedStepRef.current =
        nearestIndex;

      nextP =
        stepP;
    }

    lastPRef.current =
      nextP;

    setDragP(nextP);
  }

  function onPointerDown(
    event: PointerEvent<HTMLDivElement>,
  ) {
    draggingRef.current =
      true;

    lockedStepRef.current =
      null;

    event.currentTarget
      .setPointerCapture(
        event.pointerId,
      );

    updateFromClientX(
      event.clientX,
    );
  }

  function onPointerMove(
    event: PointerEvent<HTMLDivElement>,
  ) {
    if (
      !draggingRef.current
    ) {
      return;
    }

    updateFromClientX(
      event.clientX,
    );
  }

  function onPointerUp() {
    if (
      !draggingRef.current
    ) {
      return;
    }

    draggingRef.current =
      false;

    const nextIndex =
      Math.round(
        lastPRef.current *
          (TEAM_SIZES.length -
            1),
      );

    lockedStepRef.current =
      null;

    selectIndex(
      nextIndex,
    );
  }

  async function handleContinue() {
    if (savingRef.current) {
      return;
    }

    const selectedIndex =
      clamp(
        safeIdx,
        0,
        TEAM_SIZES.length - 1,
      );

    const teamSize =
      signup.teamSize ||
      TEAM_SIZES[
        selectedIndex
      ].value;

    const teamSizeOption =
      TEAM_SIZES.find(
        (item) =>
          item.value ===
          teamSize,
      ) ||
      TEAM_SIZES[
        selectedIndex
      ];

    const teamSizeLabel =
      teamSizeOption.label;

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
          teamSize,
          teamSizeLabel,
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
          teamSize,
          teamSizeLabel,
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
          organisationTeamSize:
            teamSize,
          organisationTeamSizeLabel:
            teamSizeLabel,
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
        teamSize,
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
        teamSize,
        teamSizeLabel,
        organisationId,
        workspaceId,
        onboardingStep:
          "team_size",
        onboardingStepNumber:
          4,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "team_size",
          stepNumber: 4,
          totalSteps: 10,
          teamSize,
          teamSizeLabel,
          organisationId,
          workspaceId,
        },
      );

      router.push(
        "/signup/offering",
      );
    } catch (error) {
      console.error(
        "Failed to save team size:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not save your team size. Please try again.",
      );
    } finally {
      savingRef.current =
        false;
    }
  }

  return (
    <PageShell step={4}>
      <div className="w-full">
        <BackButton
          onClick={() =>
            router.push(
              "/signup/role",
            )
          }
        />

        <div className="mb-10">
          <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
            What's your team size?
          </h1>

          <p className="mt-4 max-w-[420px] text-sm font-normal leading-[1.45] text-[#69707d]">
            We'll tailor Bantico to the way your team works.
          </p>
        </div>

        <form
          className="flex flex-col gap-10"
          onSubmit={(event) => {
            event.preventDefault();
            void handleContinue();
          }}
        >
          <div className="flex flex-col gap-6">
            <div>
              <p className="text-[48px] font-semibold leading-none tracking-[-0.055em] text-[#7A74FF]">
                {selectedSize.label}
              </p>

              <p className="mt-2 text-sm text-[#69707d]">
                {displayIdx === 0
                  ? "Solo, just you"
                  : displayIdx ===
                      TEAM_SIZES.length -
                        1
                    ? "A larger team working together"
                    : "A small team sharing conversations and opportunities"}
              </p>
            </div>

            <div>
              <div
                ref={railRef}
                className="relative h-10 w-full cursor-pointer select-none active:cursor-grabbing"
                style={{
                  touchAction:
                    "none",
                }}
                role="slider"
                aria-label="Team size"
                aria-valuemin={0}
                aria-valuemax={
                  TEAM_SIZES.length -
                  1
                }
                aria-valuenow={
                  safeIdx
                }
                aria-valuetext={
                  selectedSize.label
                }
                tabIndex={0}
                onPointerDown={
                  onPointerDown
                }
                onPointerMove={
                  onPointerMove
                }
                onPointerUp={
                  onPointerUp
                }
                onPointerCancel={
                  onPointerUp
                }
                onPointerLeave={
                  onPointerUp
                }
                onKeyDown={(
                  event,
                ) => {
                  if (
                    event.key ===
                    "ArrowLeft"
                  ) {
                    event.preventDefault();

                    selectIndex(
                      safeIdx - 1,
                    );
                  }

                  if (
                    event.key ===
                    "ArrowRight"
                  ) {
                    event.preventDefault();

                    selectIndex(
                      safeIdx + 1,
                    );
                  }
                }}
              >
                <div className="absolute left-0 top-0 h-10 w-full rounded-full bg-[#E7E9EE]" />

                <div
                  className={[
                    "absolute left-0 top-0 h-10 rounded-full bg-gradient-to-r from-[#C9C2FF] via-[#8E84FF] to-[#7A74FF]",
                    dragP !== null
                      ? ""
                      : "transition-[width] duration-150 ease-out",
                  ].join(" ")}
                  style={{
                    width:
                      fillWidth,
                  }}
                />

                <div
                  className={[
                    "pointer-events-none absolute top-0 h-10 w-10 rounded-full bg-white shadow-[0_4px_16px_rgba(17,24,39,0.12)] ring-1 ring-black/[0.06]",
                    dragP !== null
                      ? ""
                      : "transition-transform duration-150 ease-out",
                  ].join(" ")}
                  style={{
                    transform:
                      `translateX(${knobLeft}px)`,
                  }}
                  aria-hidden="true"
                />

                {TEAM_SIZES.map(
                  (
                    size,
                    index,
                  ) => {
                    const dotCenter =
                      knobLeftForIndex(
                        index,
                      ) +
                      KNOB / 2;

                    const dotLeft =
                      dotCenter -
                      DOT / 2;

                    const active =
                      index <=
                      displayIdx;

                    return (
                      <button
                        key={
                          size.value
                        }
                        type="button"
                        className={[
                          "absolute top-1/2 h-2 w-2 -translate-y-1/2 rounded-full transition",
                          active
                            ? "bg-white"
                            : "bg-[#C4CAD4] hover:bg-[#A0A7B3]",
                        ].join(" ")}
                        style={{
                          left:
                            dotLeft,
                        }}
                        onPointerDown={(
                          event,
                        ) =>
                          event.stopPropagation()
                        }
                        onClick={(
                          event,
                        ) => {
                          event.preventDefault();
                          event.stopPropagation();

                          selectIndex(
                            index,
                          );
                        }}
                        aria-label={`Select ${size.label}`}
                      />
                    );
                  },
                )}
              </div>

              <div className="relative mt-3 h-5 w-full text-xs font-medium text-[#69707d]">
                {TEAM_SIZES.map(
                  (
                    size,
                    index,
                  ) => {
                    const labelCenter =
                      knobLeftForIndex(
                        index,
                      ) +
                      KNOB / 2;

                    return (
                      <span
                        key={
                          size.value
                        }
                        className="absolute top-0 whitespace-nowrap"
                        style={{
                          left:
                            labelCenter,
                          transform:
                            "translateX(-50%)",
                        }}
                      >
                        {size.label}
                      </span>
                    );
                  },
                )}
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="inline-flex h-9 w-fit items-center justify-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white transition hover:bg-[#6B64F5]"
          >
            Continue
          </button>
        </form>
      </div>
    </PageShell>
  );
}