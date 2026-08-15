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
  signOut,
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

type StartRedditConnectResponse = {
  authUrl: string;
  profileId: string;
};

type RedditConnectionStatusResponse = {
  connected: boolean;
  accountId?: string | null;
  username?: string | null;
  profileId?: string | null;
};

type DisconnectRedditResponse = {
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


function RedditIcon() {
  return (
    <div className="flex h-10 w-10 overflow-hidden shrink-0 items-center justify-center rounded-full">
     <img src={"/reddit.svg"} />
    </div>
  );
}

function DemoWorkspaceIcon() {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-[10px] border border-black/[0.08] bg-white">
      <img
        src="/Bantico_logo.svg"
        alt=""
        width={22}
        height={22}
        className="h-[22px] w-[22px] object-contain"
        draggable={false}
      />
    </div>
  );
}


function CheckIcon() {
  return (
    <span className="text-[10px]">
      ✓
    </span>
  );
}

export default function ConnectRedditPage() {
  const router = useRouter();

  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  /*
   * IMPORTANT:
   * This is the ONLY value the UI uses for "Connected".
   * It starts false and is set true ONLY from the backend response.
   */
  const [
    verifiedRedditConnected,
    setVerifiedRedditConnected,
  ] = useState(false);

  const [
    redditUsername,
    setRedditUsername,
  ] = useState<string | null>(
    null,
  );

  const [
    redditAccountId,
    setRedditAccountId,
  ] = useState<string | null>(
    null,
  );

  const [checking, setChecking] =
    useState(true);

  const [busy, setBusy] =
    useState(false);

  const [
    connectionError,
    setConnectionError,
  ] = useState<string | null>(
    null,
  );

  const redditStepViewedRef =
    useRef(false);

  const redditConnectedTrackedRef =
    useRef(false);

  /*
   * Prevent "Integration Connected" from firing just because an already
   * connected user revisits this page. We only count a new connection
   * when this page load returned from the external Reddit/Zernio flow.
   */
  const returnedFromRedditConnectRef =
    useRef(false);

  const startRedditConnect =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            returnUrl: string;
          },
          StartRedditConnectResponse
        >(
          functions,
          "startZernioRedditConnect",
        ),
      [],
    );

  const getRedditConnection =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          RedditConnectionStatusResponse
        >(
          functions,
          "getMyZernioRedditConnection",
        ),
      [],
    );

  const disconnectReddit =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          DisconnectRedditResponse
        >(
          functions,
          "disconnectMyZernioReddit",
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
        redditConnected:
          connected,
      };

      writeSignupDraft(
        next,
      );

      return next;
    });
  }

  async function refreshRedditConnection() {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setVerifiedRedditConnected(
        false,
      );
      setRedditUsername(
        null,
      );
      setRedditAccountId(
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
      await getRedditConnection({
        organisationId,
        workspaceId,
      });

    const connected =
      result.data.connected ===
      true;

    /*
     * Do not trust sessionStorage.
     * Only this server response is allowed to mark Reddit connected.
     */
    setVerifiedRedditConnected(
      connected,
    );

    setRedditUsername(
      connected
        ? result.data.username ||
            null
        : null,
    );

    setRedditAccountId(
      connected
        ? result.data.accountId ||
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
        redditConnected:
          true,
        redditUsername:
          result.data.username ||
          null,
        redditAccountId:
          result.data.accountId ||
          null,
        organisationId,
        workspaceId,
      });

      if (
        returnedFromRedditConnectRef.current &&
        !redditConnectedTrackedRef.current
      ) {
        redditConnectedTrackedRef.current =
          true;

        trackMixpanel(
          "Integration Connected",
          {
            integration:
              "reddit",
            source:
              "onboarding",
            step:
              "connect_reddit",
            stepNumber:
              7,
            organisationId,
            workspaceId,
            redditUsername:
              result.data.username ||
              null,
            redditAccountId:
              result.data.accountId ||
              null,
          },
        );
      }
    }

    return connected;
  }

  useEffect(() => {
    /*
     * Hydrate the rest of signup data, but explicitly throw away
     * any old/local redditConnected=true value.
     */
    const draft =
      readSignupDraft();

    const cleanDraft = {
      ...draft,
      redditConnected:
        false,
    };

    setSignup(
      cleanDraft,
    );

    writeSignupDraft(
      cleanDraft,
    );

    setVerifiedRedditConnected(
      false,
    );

    if (
      !redditStepViewedRef.current
    ) {
      redditStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "connect_reddit",
          stepNumber:
            7,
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
            setVerifiedRedditConnected(
              false,
            );
            return;
          }

          setChecking(
            true,
          );
          setConnectionError(
            null,
          );

          try {
            returnedFromRedditConnectRef.current =
              typeof window !== "undefined" &&
              window.location.search.length > 1;

            await refreshRedditConnection();

            /*
             * Clean any Zernio/return query parameters after
             * the backend has independently verified the account.
             * We never use these query params as proof of connection.
             */
            if (
              typeof window !==
              "undefined" &&
              window.location.search
            ) {
              window.history.replaceState(
                {},
                "",
                window.location.pathname,
              );
            }
          } catch (error) {
            console.error(
              "Could not verify Reddit connection:",
              error,
            );

            setVerifiedRedditConnected(
              false,
            );

            writeVerifiedConnectionToDraft(
              false,
            );

            setConnectionError(
              error instanceof Error
                ? error.message
                : "Could not verify your Reddit connection.",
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
      setConnectionError(
        "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusy(true);
    setConnectionError(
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
        await startRedditConnect({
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
          "Reddit did not return an authorization URL. Please try again.",
        );
      }

      trackMixpanel(
        "Reddit Connection Started",
        {
          step:
            "connect_reddit",
          stepNumber:
            7,
          organisationId,
          workspaceId,
        },
      );

      window.location.assign(
        authUrl,
      );
    } catch (error) {
      console.error(
        "Could not start Reddit OAuth:",
        error,
      );

      setBusy(false);

      setConnectionError(
        error instanceof Error
          ? error.message
          : "Could not start the Reddit connection.",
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
      setConnectionError(
        "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusy(true);
    setConnectionError(
      null,
    );

    try {
      const {
        organisationId,
        workspaceId,
      } =
        getWorkspaceIds();

      await disconnectReddit({
        organisationId,
        workspaceId,
      });

      setVerifiedRedditConnected(
        false,
      );
      setRedditUsername(
        null,
      );
      setRedditAccountId(
        null,
      );

      writeVerifiedConnectionToDraft(
        false,
      );

      setMixpanelPeople({
        redditConnected:
          false,
      });

      trackMixpanel(
        "Integration Disconnected",
        {
          integration:
            "reddit",
          source:
            "onboarding",
          step:
            "connect_reddit",
          stepNumber:
            7,
          organisationId,
          workspaceId,
        },
      );
    } catch (error) {
      console.error(
        "Could not disconnect Reddit:",
        error,
      );

      setConnectionError(
        error instanceof Error
          ? error.message
          : "Could not disconnect Reddit.",
      );
    } finally {
      setBusy(false);
    }
  }

  function handleChooseReddit() {
    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    try {
      window.sessionStorage.setItem(
        "bantico.onboarding.startPath",
        "reddit",
      );
      window.sessionStorage.removeItem(
        "bantico.demoMode",
      );
    } catch {
      // Storage is convenience only.
    }

    trackMixpanel(
      "Onboarding Path Selected",
      {
        path:
          "connect_reddit",
        step:
          "connect_reddit",
        stepNumber:
          7,
        organisationId,
        workspaceId,
        redditAlreadyConnected:
          verifiedRedditConnected,
      },
    );

    router.push(
      "/signup/paywall",
    );
  }

  function handleChooseDemoWorkspace() {
    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    /*
     * Demo mode never marks Reddit as connected and never calls
     * the paid Reddit connection provider. The workspace itself
     * can use hardcoded demo data when ?demo=1 / demoMode is set.
     */
    setVerifiedRedditConnected(
      false,
    );

    writeVerifiedConnectionToDraft(
      false,
    );

    try {
      window.sessionStorage.setItem(
        "bantico.onboarding.startPath",
        "demo",
      );
      window.sessionStorage.setItem(
        "bantico.demoMode",
        "true",
      );
    } catch {
      // Storage is convenience only.
    }

    setMixpanelPeople({
      redditConnected:
        false,
    });

    trackMixpanel(
      "Onboarding Path Selected",
      {
        path:
          "demo_workspace",
        step:
          "connect_reddit",
        stepNumber:
          7,
        organisationId,
        workspaceId,
      },
    );

    trackMixpanel(
      "Onboarding Step Completed",
      {
        step:
          "connect_reddit",
        stepNumber:
          7,
        totalSteps:
          10,
        connected:
          false,
        skipped:
          true,
        demoWorkspace:
          true,
        organisationId,
        workspaceId,
      },
    );

    router.push(
      "/demo-workspace/discover",
    );
  }

  function handleContinue() {
    if (
      !verifiedRedditConnected
    ) {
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
          "connect_reddit",
        stepNumber:
          7,
        totalSteps:
          10,
        connected:
          true,
        skipped:
          false,
        redditUsername,
        redditAccountId,
        organisationId,
        workspaceId,
      },
    );

    router.push(
      "/signup/connect-gmail",
    );
  }

  function handleSkip() {
    const {
      organisationId,
      workspaceId,
    } =
      getWorkspaceIds();

    /*
     * Skip means "not connected".
     * Never carry stale local connection state forward.
     */
    setVerifiedRedditConnected(
      false,
    );

    writeVerifiedConnectionToDraft(
      false,
    );

    setMixpanelPeople({
      redditConnected:
        false,
    });

    trackMixpanel(
      "Onboarding Step Completed",
      {
        step:
          "connect_reddit",
        stepNumber:
          7,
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
      "/signup/connect-gmail",
    );
  }

  return (
    <PageShell step={7}>
      <div className="w-full max-w-[520px]">
        <div className="mb-7">
          <h1 className="text-[21px] font-[500] leading-[1.25] tracking-[-0.025em] text-[#242529]">
            How do you want to start?
          </h1>

          <p className="mt-2 max-w-[470px] text-[14px] leading-5 text-[#777980]">
            Connect Reddit to use Bantico with your own conversations, or explore a demo workspace first to see how everything works.
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <div className="rounded-[10px] border border-[#D8D9DC] bg-transparent p-4">
            <div className="flex items-start gap-3">
              <RedditIcon />

              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[15px] font-[500] text-[#292A2F]">
                    Connect your Reddit account
                  </h2>

                  {verifiedRedditConnected ? (
                    <span className="inline-flex items-center gap-1 rounded-[5px] bg-[#D9FCE4] px-2 py-[3px] text-[10px] font-[500] leading-none text-[#35784C]">
                      <CheckIcon />
                      Connected
                    </span>
                  ) : null}
                </div>

                <p className="mt-1 text-[13px] leading-5 text-[#777980]">
                  Use Bantico with your real Reddit conversations, replies, relationships, and opportunities. Connecting your account requires an active plan.
                </p>

                {verifiedRedditConnected &&
                redditUsername ? (
                  <p className="mt-1.5 text-[12px] text-[#8A8B90]">
                    Connected as u/{redditUsername}
                  </p>
                ) : null}

                {connectionError ? (
                  <p className="mt-2 text-[12px] text-red-600">
                    {connectionError}
                  </p>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              disabled={checking}
              onClick={
                handleChooseReddit
              }
              className="mt-4 flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] disabled:cursor-wait disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:shadow-none"
            >
              {checking
                ? "Checking Reddit..."
                : "Connect Reddit"}
            </button>
          </div>

          <div className="rounded-[10px] border border-[#D8D9DC] bg-transparent p-4">
            <div className="flex items-start gap-3">
              <DemoWorkspaceIcon />

              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-[500] text-[#292A2F]">
                  Explore a demo workspace
                </h2>

                <p className="mt-1 text-[13px] leading-5 text-[#777980]">
                  See example opportunities, relationships, conversations, and follow-ups with ready-made demo data. No Reddit connection or payment is needed to explore.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={
                handleChooseDemoWorkspace
              }
              className="mt-4 flex h-[40px] w-full items-center justify-center rounded-[7px] border border-[#D8D9DC] bg-transparent px-[14px] text-[14px] font-[500] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] hover:bg-black/[0.015]"
            >
              Go to demo workspace
            </button>
          </div>
        </div>

        <p className="mt-4 text-[12px] leading-5 text-[#9A9BA0]">
          You can connect your Reddit account later from the demo workspace.
        </p>
      </div>
    </PageShell>
  );
}