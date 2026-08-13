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
  onAuthStateChanged,
} from "firebase/auth";
import {
  httpsCallable,
} from "firebase/functions";

import {
  auth,
  functions,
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

type GmailOAuthStartResponse = {
  authUrl: string;
};

type GmailConnectionResponse = {
  connected: boolean;
  email?: string | null;
  scope?: string | null;
};

type GmailDisconnectResponse = {
  success: boolean;
  connected: boolean;
};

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


function GmailIcon() {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-[#DFE3EA] bg-white">
     <img src={"/Gmail_New.jpeg"} />
    </div>
  );
}

export default function ConnectGmailPage() {
  const router = useRouter();

  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  /*
   * IMPORTANT:
   * This is the only state allowed to show "Connected".
   * It starts false and becomes true only after
   * getGmailConnection verifies the real Gmail API connection.
   */
  const [
    verifiedConnected,
    setVerifiedConnected,
  ] = useState(false);

  const [
    gmailEmail,
    setGmailEmail,
  ] = useState<string | null>(
    null,
  );

  const [checking, setChecking] =
    useState(true);

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState<string | null>(
      null,
    );

  const viewedRef =
    useRef(false);

  const connectedTrackedRef =
    useRef(false);

  /*
   * Only count a NEW Gmail connection when this page load actually
   * returned from Gmail OAuth and the backend verifies the connection.
   */
  const returnedFromGmailOAuthRef =
    useRef(false);

  const startGmailOAuth =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            returnUrl: string;
          },
          GmailOAuthStartResponse
        >(
          functions,
          "startGmailOAuth",
        ),
      [],
    );

  const getGmailConnection =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          GmailConnectionResponse
        >(
          functions,
          "getGmailConnection",
        ),
      [],
    );

  const disconnectGmail =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          GmailDisconnectResponse
        >(
          functions,
          "disconnectGmail",
        ),
      [],
    );

  function getWorkspaceIds() {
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
        "Your Organisation or Workspace could not be found. Please complete the previous onboarding steps first.",
      );
    }

    return {
      organisationId,
      workspaceId,
    };
  }

  function writeVerifiedConnectionToDraft(
    connected: boolean,
  ) {
    setSignup((current) => {
      const next = {
        ...current,
        gmailConnected:
          connected,
      };

      writeSignupDraft(
        next,
      );

      return next;
    });
  }

  async function refreshGmailConnection() {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setVerifiedConnected(
        false,
      );
      setGmailEmail(
        null,
      );
      return false;
    }

    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    const result =
      await getGmailConnection({
        organisationId,
        workspaceId,
      });

    const connected =
      result.data.connected ===
      true;

    /*
     * Never trust sessionStorage or URL params as proof.
     * Only the Firebase backend result controls this badge.
     */
    setVerifiedConnected(
      connected,
    );

    setGmailEmail(
      connected
        ? result.data.email ||
            null
        : null,
    );

    writeVerifiedConnectionToDraft(
      connected,
    );

    if (connected) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      setMixpanelPeople({
        gmailConnected:
          true,
        gmailEmail:
          result.data.email ||
          null,
        organisationId,
        workspaceId,
      });

      if (
        returnedFromGmailOAuthRef.current &&
        !connectedTrackedRef.current
      ) {
        connectedTrackedRef.current =
          true;

        trackMixpanel(
          "Integration Connected",
          {
            integration:
              "gmail",
            source:
              "onboarding",
            step:
              "connect_gmail",
            stepNumber:
              8,
            organisationId,
            workspaceId,
            gmailEmail:
              result.data.email ||
              null,
          },
        );
      }
    }

    return connected;
  }

  useEffect(() => {
    /*
     * Remove any old fake/local Gmail connection.
     * The backend must verify Google before we display Connected.
     */
    const draft =
      readSignupDraft();

    const cleanDraft = {
      ...draft,
      gmailConnected:
        false,
    };

    setSignup(
      cleanDraft,
    );

    writeSignupDraft(
      cleanDraft,
    );

    setVerifiedConnected(
      false,
    );

    if (
      !viewedRef.current
    ) {
      viewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "connect_gmail",
          stepNumber:
            8,
          totalSteps:
            10,
        },
      );
    }

    let cancelled =
      false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        async (user) => {
          if (cancelled) {
            return;
          }

          if (!user) {
            setChecking(
              false,
            );
            setVerifiedConnected(
              false,
            );
            return;
          }

          setChecking(
            true,
          );
          setError(
            null,
          );

          try {
            const params =
              new URLSearchParams(
                window.location.search,
              );

            returnedFromGmailOAuthRef.current =
              params.get("gmail") ===
              "connected";

            await refreshGmailConnection();

            /*
             * Google callback may return:
             * ?gmail=connected
             * ?gmail=error&reason=...
             *
             * The callback is used for analytics/error messaging only.
             * The Firebase backend verification remains the source of truth.
             */
            if (
              params.get("gmail") ===
              "error"
            ) {
              setError(
                params.get("reason") ||
                  "Gmail could not be connected. Please try again.",
              );
            }

            if (
              window.location.search
            ) {
              window.history.replaceState(
                {},
                "",
                window.location.pathname,
              );
            }
          } catch (err) {
            console.error(
              "Could not verify Gmail connection:",
              err,
            );

            setVerifiedConnected(
              false,
            );

            setGmailEmail(
              null,
            );

            writeVerifiedConnectionToDraft(
              false,
            );

            setError(
              err instanceof Error
                ? err.message
                : "Could not verify your Gmail connection.",
            );
          } finally {
            if (!cancelled) {
              setChecking(
                false,
              );
            }
          }
        },
      );

    return () => {
      cancelled =
        true;
      unsubscribe();
    };
  }, []);

  async function handleConnect() {
    if (
      busy ||
      checking
    ) {
      return;
    }

    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setError(
        "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusy(
      true,
    );

    setError(
      null,
    );

    try {
      const {
        organisationId,
        workspaceId,
      } =
        getWorkspaceIds();

      const returnUrl =
        new URL(
          window.location.href,
        );

      returnUrl.search =
        "";
      returnUrl.hash =
        "";

      const result =
        await startGmailOAuth({
          organisationId,
          workspaceId,
          returnUrl:
            returnUrl.toString(),
        });

      const authUrl =
        result.data.authUrl
          ?.trim();

      if (!authUrl) {
        throw new Error(
          "Google did not return an authorization URL.",
        );
      }

      trackMixpanel(
        "Gmail Connection Started",
        {
          step:
            "connect_gmail",
          stepNumber:
            8,
          organisationId,
          workspaceId,
        },
      );

      /*
       * Real Google OAuth starts here.
       */
      window.location.assign(
        authUrl,
      );
    } catch (err) {
      console.error(
        "Could not start Gmail OAuth:",
        err,
      );

      setBusy(
        false,
      );

      setError(
        err instanceof Error
          ? err.message
          : "Could not start the Gmail connection.",
      );
    }
  }

  async function handleDisconnect() {
    if (
      busy ||
      checking
    ) {
      return;
    }

    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setError(
        "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusy(
      true,
    );

    setError(
      null,
    );

    try {
      const {
        organisationId,
        workspaceId,
      } =
        getWorkspaceIds();

      await disconnectGmail({
        organisationId,
        workspaceId,
      });

      setVerifiedConnected(
        false,
      );

      setGmailEmail(
        null,
      );

      writeVerifiedConnectionToDraft(
        false,
      );

      setMixpanelPeople({
        gmailConnected:
          false,
      });

      trackMixpanel(
        "Integration Disconnected",
        {
          integration:
            "gmail",
          source:
            "onboarding",
          step:
            "connect_gmail",
          stepNumber:
            8,
          organisationId,
          workspaceId,
        },
      );
    } catch (err) {
      console.error(
        "Could not disconnect Gmail:",
        err,
      );

      setError(
        err instanceof Error
          ? err.message
          : "Could not disconnect Gmail.",
      );
    } finally {
      setBusy(
        false,
      );
    }
  }

  function handleContinue() {
    if (!verifiedConnected) {
      return;
    }

    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    trackMixpanel(
      "Onboarding Step Completed",
      {
        step:
          "connect_gmail",
        stepNumber:
          8,
        totalSteps:
          10,
        connected:
          true,
        skipped:
          false,
        gmailEmail,
        organisationId,
        workspaceId,
      },
    );

    router.push(
      "/signup/create-workspace",
    );
  }

  function handleSkip() {
    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    setVerifiedConnected(
      false,
    );

    setGmailEmail(
      null,
    );

    writeVerifiedConnectionToDraft(
      false,
    );

    setMixpanelPeople({
      gmailConnected:
        false,
    });

    trackMixpanel(
      "Onboarding Step Completed",
      {
        step:
          "connect_gmail",
        stepNumber:
          8,
        totalSteps:
          10,
        connected:
          false,
        skipped:
          true,
        organisationId,
        workspaceId,
      },
    );

    router.push(
      "/signup/create-workspace",
    );
  }

  return (
    <PageShell step={8}>
      <div className="w-full">
        <BackButton
          onClick={() =>
            router.push(
              "/signup/connect-reddit",
            )
          }
        />

        <div className="mb-10">
          <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
            Connect Gmail
          </h1>
          <p className="mt-4 text-sm text-[#69707d]">
            Connect your Gmail account so Bantico can bring your email conversations and relationship history into one place.
          </p>
        </div>

        <div className="rounded-lg border border-[#DFE3EA] bg-white px-4 py-4">
          <div className="flex items-start gap-3">
            <GmailIcon />
            <div>
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium text-[#181925]">
                  Gmail
                </p>

                {verifiedConnected ? (
                  <span className="inline-flex items-center gap-0.5 rounded-[6px] border border-[#CED5CD] bg-[#EAF2E9] px-2 py-0.5 text-[10px] font-medium leading-none text-[#2E5626]">
                    ✓ Connected
                  </span>
                ) : null}
              </div>

              <p className="mt-1 text-sm text-[#69707d]">
                {checking
                  ? "Checking your Gmail connection..."
                  : verifiedConnected
                    ? gmailEmail
                      ? `Connected as ${gmailEmail}. Gmail is ready for Bantico.`
                      : "Connected. Gmail is ready for Bantico."
                    : "Connect Gmail to bring your email conversations and relationship context into Bantico."}
              </p>

              {error ? (
                <p className="mt-2 text-[12px] text-red-600">
                  {error}
                </p>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-6 flex items-center gap-2">
          {verifiedConnected ? (
            <>
              <button
                type="button"
                disabled={
                  busy ||
                  checking
                }
                onClick={() =>
                  void handleDisconnect()
                }
                className="inline-flex h-9 items-center rounded-md border border-[#DFE3EA] bg-white px-3.5 text-sm font-medium"
              >
                {busy
                  ? "Disconnecting..."
                  : "Disconnect"}
              </button>

              <button
                type="button"
                disabled={
                  busy ||
                  checking
                }
                onClick={
                  handleContinue
                }
                className="inline-flex h-9 items-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white"
              >
                Continue
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={
                  busy ||
                  checking
                }
                onClick={() =>
                  void handleConnect()
                }
                className="inline-flex h-9 items-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white"
              >
                {busy
                  ? "Connecting..."
                  : checking
                    ? "Checking..."
                    : "Connect Gmail"}
              </button>

              <button
                type="button"
                disabled={
                  busy ||
                  checking
                }
                onClick={
                  handleSkip
                }
                className="inline-flex h-9 items-center rounded-md border border-[#DFE3EA] bg-white px-3.5 text-sm font-medium"
              >
                Skip for now
              </button>
            </>
          )}
        </div>
      </div>
    </PageShell>
  );
}