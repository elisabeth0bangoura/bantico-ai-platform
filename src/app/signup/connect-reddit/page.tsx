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
  signInWithCustomToken,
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
  linkedinConnected: boolean;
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


const LINKEDIN_BRANDFETCH_LOGO_URL =
  "https://cdn.brandfetch.io/domain/linkedinmobileapp.com/w/400/h/400?c=1idHhyM4UatCQKFblcg";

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


type StartLinkedInConnectResponse = {
  authUrl: string;
};

type LinkedInConnectionStatusResponse = {
  connected: boolean;
  accountId?: string | null;
  name?: string | null;
  status?: string | null;
};

type DisconnectLinkedInResponse = {
  success: boolean;
  connected: boolean;
};

type BootstrapCustomerBaseInviteResponse = {
  customToken: string;
  organisationId: string;
  workspaceId: string;
  email?: string | null;
  businessName?: string | null;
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
    linkedinConnected: false,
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
      linkedinConnected:
        parsed.linkedinConnected === true,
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
        className="h-full bg-[#6DCC93] will-change-[width]"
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
                className="text-[#6DCC93] transition hover:text-[#6DCC93]"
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


function RedditIcon() {
  return (
    <div className="flex h-10 w-10 overflow-hidden shrink-0 items-center justify-center rounded-full">
     <img src={"/reddit.svg"} />
    </div>
  );
}


function LinkedInIcon() {
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white">
      <img
        src={LINKEDIN_BRANDFETCH_LOGO_URL}
        alt="LinkedIn"
        className="h-full w-full rounded-full object-cover"
        loading="eager"
        decoding="async"
        referrerPolicy="no-referrer"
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

export default function ConnectOutreachAccountPage() {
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

  const [
    verifiedLinkedInConnected,
    setVerifiedLinkedInConnected,
  ] = useState(false);

  const [
    linkedinAccountName,
    setLinkedinAccountName,
  ] = useState<string | null>(
    null,
  );

  const [
    linkedinAccountId,
    setLinkedinAccountId,
  ] = useState<string | null>(
    null,
  );

  const [checking, setChecking] =
    useState(true);

  const [busyProvider, setBusyProvider] =
    useState<"reddit" | "linkedin" | null>(
      null,
    );

  const busy =
    busyProvider !== null;

  const [
    connectionError,
    setConnectionError,
  ] = useState<string | null>(
    null,
  );

  const [inviteBootstrapping, setInviteBootstrapping] =
    useState(true);

  const redditStepViewedRef =
    useRef(false);

  const redditConnectedTrackedRef =
    useRef(false);

  /*
   * Prevent "Integration Connected" from firing just because an already
   * connected user revisits this page. We only count a new connection
   * when this page load returned from the external Reddit connection flow.
   */
  const returnedFromRedditConnectRef =
    useRef(false);


  const linkedinConnectedTrackedRef =
    useRef(false);

  const returnedFromLinkedInConnectRef =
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


  const startLinkedInConnect =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
            returnUrl: string;
          },
          StartLinkedInConnectResponse
        >(
          functions,
          "connectLinkedInAccount",
        ),
      [],
    );

  const getLinkedInConnection =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          LinkedInConnectionStatusResponse
        >(
          functions,
          "getLinkedInAccountConnection",
        ),
      [],
    );

  const disconnectLinkedIn =
    useMemo(
      () =>
        httpsCallable<
          {
            organisationId: string;
            workspaceId: string;
          },
          DisconnectLinkedInResponse
        >(
          functions,
          "disconnectLinkedInAccount",
        ),
      [],
    );

  const bootstrapCustomerBaseInvite =
    useMemo(
      () =>
        httpsCallable<
          { inviteToken: string },
          BootstrapCustomerBaseInviteResponse
        >(
          functions,
          "bootstrapCustomerBaseInvite",
        ),
      [],
    );

  function readInviteToken() {
    if (typeof window === "undefined") return null;

    const params = new URLSearchParams(window.location.search);

    return (
      params.get("invite") ||
      params.get("token") ||
      params.get("inviteToken")
    );
  }

  async function ensureInviteSession() {
    const inviteToken = readInviteToken();

    // Normal already-authenticated onboarding can keep using the existing
    // sessionStorage workspace context.
    if (!inviteToken) {
      setInviteBootstrapping(false);
      return auth.currentUser;
    }

    setInviteBootstrapping(true);
    setConnectionError(null);

    try {
      const result = await bootstrapCustomerBaseInvite({
        inviteToken,
      });

      const {
        customToken,
        organisationId,
        workspaceId,
        email,
      } = result.data;

      if (!customToken || !organisationId || !workspaceId) {
        throw new Error(
          "This invitation could not be opened. Please ask for a new invite.",
        );
      }

      // Creates/signs in the Firebase user that owns this invite session.
      // The backend is responsible for attaching that UID to the EXISTING
      // customer workspace; this page never creates another workspace.
      const credential = await signInWithCustomToken(
        auth,
        customToken,
      );

      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        organisationId,
      );
      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        workspaceId,
      );

      setSignup((current) => {
        const next = {
          ...current,
          email: email || current.email,
        };
        writeSignupDraft(next);
        return next;
      });

      return credential.user;
    } catch (error) {
      console.error(
        "Could not bootstrap customer invitation:",
        error,
      );

      setConnectionError(
        error instanceof Error
          ? error.message
          : "This invitation could not be opened. Please ask for a new invite.",
      );

      return null;
    } finally {
      setInviteBootstrapping(false);
    }
  }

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


  function writeVerifiedLinkedInConnectionToDraft(
    connected: boolean,
  ) {
    setSignup((current) => {
      const next = {
        ...current,
        linkedinConnected:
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

        const redditConnectedKey =
          `bantico.mixpanel.reddit-connected.${workspaceId}.${
            result.data.accountId ||
            result.data.username ||
            currentUser.uid
          }`;

        const redditConnectedAlreadyTracked =
          window.localStorage.getItem(
            redditConnectedKey,
          ) === "1";

        if (!redditConnectedAlreadyTracked) {
          trackMixpanel(
            "Reddit Connected",
            {
              userId:
                currentUser.uid,
              source:
                "onboarding",
              platform:
                "reddit",
              step:
                "connect_outreach_account",
              stepNumber:
                10,
              organisationId,
              workspaceId,
              redditUsername:
                result.data.username ||
                null,
              redditAccountId:
                result.data.accountId ||
                null,
              funnel:
                "signup_paid_activation",
            },
          );

          window.localStorage.setItem(
            redditConnectedKey,
            "1",
          );
        }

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
              10,
            organisationId,
            workspaceId,
            redditUsername:
              result.data.username ||
              null,
            redditAccountId:
              result.data.accountId ||
              null,
            funnel:
              "signup_paid_activation",
          },
        );
      }
    }

    return connected;
  }

  async function refreshLinkedInConnection() {
    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setVerifiedLinkedInConnected(
        false,
      );
      setLinkedinAccountName(
        null,
      );
      setLinkedinAccountId(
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
      await getLinkedInConnection({
        organisationId,
        workspaceId,
      });

    const connected =
      result.data.connected ===
      true;

    setVerifiedLinkedInConnected(
      connected,
    );

    setLinkedinAccountName(
      connected
        ? result.data.name ||
          null
        : null,
    );

    setLinkedinAccountId(
      connected
        ? result.data.accountId ||
          null
        : null,
    );

    writeVerifiedLinkedInConnectionToDraft(
      connected,
    );

    if (connected) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      setMixpanelPeople({
        linkedinConnected:
          true,
        linkedinAccountName:
          result.data.name ||
          null,
        linkedinAccountId:
          result.data.accountId ||
          null,
        organisationId,
        workspaceId,
      });

      if (
        returnedFromLinkedInConnectRef.current &&
        !linkedinConnectedTrackedRef.current
      ) {
        linkedinConnectedTrackedRef.current =
          true;

        const linkedinConnectedKey =
          `bantico.mixpanel.linkedin-connected.${workspaceId}.${
            result.data.accountId ||
            currentUser.uid
          }`;

        const alreadyTracked =
          window.localStorage.getItem(
            linkedinConnectedKey,
          ) === "1";

        if (!alreadyTracked) {
          trackMixpanel(
            "LinkedIn Connected",
            {
              userId:
                currentUser.uid,
              source:
                "onboarding",
              platform:
                "linkedin",
              step:
                "connect_outreach_account",
              stepNumber:
                10,
              organisationId,
              workspaceId,
              linkedinAccountName:
                result.data.name ||
                null,
              linkedinAccountId:
                result.data.accountId ||
                null,
              funnel:
                "signup_paid_activation",
            },
          );

          window.localStorage.setItem(
            linkedinConnectedKey,
            "1",
          );
        }

        trackMixpanel(
          "Integration Connected",
          {
            integration:
              "linkedin",
            source:
              "onboarding",
            step:
              "connect_outreach_account",
            stepNumber:
              10,
            organisationId,
            workspaceId,
            linkedinAccountName:
              result.data.name ||
              null,
            linkedinAccountId:
              result.data.accountId ||
              null,
            funnel:
              "signup_paid_activation",
          },
        );
      }
    }

    return connected;
  }

  function completeOnboarding() {
    if (
      !verifiedRedditConnected &&
      !verifiedLinkedInConnected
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
          "connect_outreach_account",
        stepNumber:
          10,
        totalSteps:
          10,
        connected:
          true,
        skipped:
          false,
        redditConnected:
          verifiedRedditConnected,
        linkedinConnected:
          verifiedLinkedInConnected,
        redditUsername,
        redditAccountId,
        linkedinAccountName,
        linkedinAccountId,
        organisationId,
        workspaceId,
        funnel:
          "signup_paid_activation",
      },
    );

    router.replace(
      "/dashboard",
    );
  }

  function completeRedditOnboarding() {
    completeOnboarding();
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
      linkedinConnected:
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
    setVerifiedLinkedInConnected(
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
            10,
          totalSteps:
            10,
          funnel:
            "signup_paid_activation",
        },
      );
    }

    let cancelled =
      false;

    // If this is a customer invite URL, establish the Firebase session and
    // restore the EXISTING workspace context before connection checks run.
    void ensureInviteSession();

    const unsubscribe =
      onAuthStateChanged(
        auth,
        async (user) => {
          if (cancelled) {
            return;
          }

          if (!user) {
            // While an invite is being exchanged for a Firebase custom token,
            // a missing auth user is expected. Do not show a false sign-in error.
            if (readInviteToken()) {
              return;
            }

            setChecking(
              false,
            );
            setVerifiedRedditConnected(
              false,
            );
            setVerifiedLinkedInConnected(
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
            const searchParams =
              typeof window !== "undefined"
                ? new URLSearchParams(
                    window.location.search,
                  )
                : new URLSearchParams();

            const linkedinReturn =
              searchParams.get(
                "linkedin",
              );

            returnedFromLinkedInConnectRef.current =
              linkedinReturn ===
              "connected";

            returnedFromRedditConnectRef.current =
              typeof window !== "undefined" &&
              window.location.search.length > 1 &&
              !searchParams.has(
                "linkedin",
              );

            if (
              linkedinReturn ===
              "failed"
            ) {
              setConnectionError(
                "LinkedIn connection was not completed. Please try again.",
              );
            }

            const [
              redditConnected,
              linkedinConnected,
            ] =
              await Promise.all([
                refreshRedditConnection(),
                refreshLinkedInConnection(),
              ]);

            /*
             * Completing either provider is enough to activate outreach.
             * The customer can connect the other channel later if they want.
             */
            if (
              (
                redditConnected &&
                returnedFromRedditConnectRef.current
              ) ||
              (
                linkedinConnected &&
                returnedFromLinkedInConnectRef.current
              )
            ) {
              const {
                organisationId,
                workspaceId,
              } =
                getWorkspaceIds();

              trackMixpanel(
                "Onboarding Step Completed",
                {
                  step:
                    "connect_outreach_account",
                  stepNumber:
                    10,
                  totalSteps:
                    10,
                  connected:
                    true,
                  skipped:
                    false,
                  redditConnected,
                  linkedinConnected,
                  organisationId,
                  workspaceId,
                  funnel:
                    "signup_paid_activation",
                  completionSource:
                    linkedinConnected &&
                    returnedFromLinkedInConnectRef.current
                      ? "linkedin_oauth_return"
                      : "reddit_oauth_return",
                },
              );

              router.replace(
                "/dashboard",
              );

              return;
            }

            /*
             * Clean any provider/return query parameters after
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
              "Could not verify outreach account connections:",
              error,
            );

            setVerifiedRedditConnected(
              false,
            );
            setVerifiedLinkedInConnected(
              false,
            );

            writeVerifiedConnectionToDraft(
              false,
            );
            writeVerifiedLinkedInConnectionToDraft(
              false,
            );

            setConnectionError(
              error instanceof Error
                ? error.message
                : "Could not verify your Reddit or LinkedIn connection.",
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
      checking ||
      inviteBootstrapping
    ) {
      return;
    }

    let currentUser =
      auth.currentUser;

    if (!currentUser) {
      currentUser = await ensureInviteSession();
    }

    if (!currentUser) {
      setConnectionError(
        readInviteToken()
          ? "We could not activate this invitation. Please reopen the invite link or ask for a new one."
          : "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusyProvider(
      "reddit",
    );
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
          "Reddit connection did not return an authorization URL.",
        );
      }

      trackMixpanel(
        "Reddit Connection Started",
        {
          step:
            "connect_reddit",
          stepNumber:
            10,
          organisationId,
          workspaceId,
          funnel:
            "signup_paid_activation",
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

      setBusyProvider(
        null,
      );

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
      checking ||
      inviteBootstrapping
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

    setBusyProvider(
      "reddit",
    );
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
            10,
          organisationId,
          workspaceId,
          funnel:
            "signup_paid_activation",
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
      setBusyProvider(
        null,
      );
    }
  }

  async function handleLinkedInConnect() {
    if (
      busy ||
      checking ||
      inviteBootstrapping
    ) {
      return;
    }

    let currentUser =
      auth.currentUser;

    if (!currentUser) {
      currentUser = await ensureInviteSession();
    }

    if (!currentUser) {
      setConnectionError(
        readInviteToken()
          ? "We could not activate this invitation. Please reopen the invite link or ask for a new one."
          : "You are not signed in. Please sign in again.",
      );
      return;
    }

    setBusyProvider(
      "linkedin",
    );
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
        await startLinkedInConnect({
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
          "LinkedIn connection did not return an authorization URL.",
        );
      }

      trackMixpanel(
        "LinkedIn Connection Started",
        {
          step:
            "connect_outreach_account",
          stepNumber:
            10,
          organisationId,
          workspaceId,
          funnel:
            "signup_paid_activation",
        },
      );

      window.location.assign(
        authUrl,
      );
    } catch (error) {
      console.error(
        "Could not start LinkedIn connection:",
        error,
      );

      setBusyProvider(
        null,
      );

      setConnectionError(
        error instanceof Error
          ? error.message
          : "Could not start the LinkedIn connection.",
      );
    }
  }

  async function handleLinkedInDisconnect() {
    if (
      busy ||
      checking ||
      inviteBootstrapping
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

    setBusyProvider(
      "linkedin",
    );
    setConnectionError(
      null,
    );

    try {
      const {
        organisationId,
        workspaceId,
      } =
        getWorkspaceIds();

      await disconnectLinkedIn({
        organisationId,
        workspaceId,
      });

      setVerifiedLinkedInConnected(
        false,
      );
      setLinkedinAccountName(
        null,
      );
      setLinkedinAccountId(
        null,
      );

      writeVerifiedLinkedInConnectionToDraft(
        false,
      );

      setMixpanelPeople({
        linkedinConnected:
          false,
      });

      trackMixpanel(
        "Integration Disconnected",
        {
          integration:
            "linkedin",
          source:
            "onboarding",
          step:
            "connect_outreach_account",
          stepNumber:
            10,
          organisationId,
          workspaceId,
          funnel:
            "signup_paid_activation",
        },
      );
    } catch (error) {
      console.error(
        "Could not disconnect LinkedIn:",
        error,
      );

      setConnectionError(
        error instanceof Error
          ? error.message
          : "Could not disconnect LinkedIn.",
      );
    } finally {
      setBusyProvider(
        null,
      );
    }
  }

  function handleContinue() {
    completeOnboarding();
  }



  return (
    <PageShell step={10}>
      <div className="w-full">
        <div className="mb-10">
          <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
            Connect an outreach account
          </h1>

          <p className="mt-4 text-sm text-[#69707d]">
            Choose Reddit or LinkedIn so Bantico can run outreach from the account you want to use.
          </p>
        </div>

        {inviteBootstrapping ? (
          <div className="mb-4 rounded-lg border border-[#DFE3EA] bg-[#FAFBFC] px-4 py-3 text-sm text-[#69707d]">
            Opening your customer workspace…
          </div>
        ) : null}

        <div className="space-y-3">
          <div className="rounded-lg border border-[#DFE3EA] bg-white px-4 py-4">
            <div className="flex items-start gap-3">
              <RedditIcon />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-[#181925]">
                    Reddit
                  </p>

                  {verifiedRedditConnected ? (
                    <span className="inline-flex items-center gap-0.5 rounded-[6px] bg-[#6DCC93] px-2 py-0.5 text-[10px] font-medium leading-none text-[#2E5626]">
                      <CheckIcon />
                      Connected
                    </span>
                  ) : null}
                </div>

                <p className="mt-1 text-sm text-[#69707d]">
                  {checking
                    ? "Checking your Reddit connection..."
                    : verifiedRedditConnected
                      ? redditUsername
                        ? `Connected as u/${redditUsername}.`
                        : "Reddit is connected."
                      : "Connect a Reddit account for Reddit posts, DMs, replies, and campaign outreach."}
                </p>

                <div className="mt-3">
                  {verifiedRedditConnected ? (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        checking ||
                        inviteBootstrapping
                      }
                      onClick={() =>
                        void handleDisconnect()
                      }
                      className="inline-flex h-8 items-center rounded-md border border-[#DFE3EA] bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {busyProvider === "reddit"
                        ? "Disconnecting..."
                        : "Disconnect"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        checking ||
                        inviteBootstrapping
                      }
                      onClick={() =>
                        void handleConnect()
                      }
                      className="inline-flex h-8 items-center rounded-md bg-[#111111] px-3 text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {busyProvider === "reddit"
                        ? "Connecting..."
                        : "Connect Reddit"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-[#DFE3EA] bg-white px-4 py-4">
            <div className="flex items-start gap-3">
              <LinkedInIcon />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-[#181925]">
                    LinkedIn
                  </p>

                  {verifiedLinkedInConnected ? (
                    <span className="inline-flex items-center gap-0.5 rounded-[6px] bg-[#6DCC93] px-2 py-0.5 text-[10px] font-medium leading-none text-[#2E5626]">
                      <CheckIcon />
                      Connected
                    </span>
                  ) : null}
                </div>

                <p className="mt-1 text-sm text-[#69707d]">
                  {checking
                    ? "Checking your LinkedIn connection..."
                    : verifiedLinkedInConnected
                      ? linkedinAccountName
                        ? `Connected as ${linkedinAccountName}.`
                        : "LinkedIn is connected."
                      : "Connect a LinkedIn account for targeted LinkedIn outreach and campaign messaging."}
                </p>

                <div className="mt-3">
                  {verifiedLinkedInConnected ? (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        checking ||
                        inviteBootstrapping
                      }
                      onClick={() =>
                        void handleLinkedInDisconnect()
                      }
                      className="inline-flex h-8 items-center rounded-md border border-[#DFE3EA] bg-white px-3 text-[13px] font-medium disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {busyProvider === "linkedin"
                        ? "Disconnecting..."
                        : "Disconnect"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        busy ||
                        checking ||
                        inviteBootstrapping
                      }
                      onClick={() =>
                        void handleLinkedInConnect()
                      }
                      className="inline-flex h-8 items-center rounded-md bg-[#111111] px-3 text-[13px] font-medium text-white disabled:cursor-not-allowed disabled:opacity-55"
                    >
                      {busyProvider === "linkedin"
                        ? "Connecting..."
                        : "Connect LinkedIn"}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        {connectionError ? (
          <p className="mt-3 text-[12px] text-red-600">
            {connectionError}
          </p>
        ) : null}

        <div className="mt-6 flex items-center justify-between gap-3">
          <p className="text-[12px] text-[#8A8F98]">
            Connect at least one account to continue.
          </p>

          <button
            type="button"
            disabled={
              busy ||
              checking ||
              (
                !verifiedRedditConnected &&
                !verifiedLinkedInConnected
              )
            }
            onClick={
              handleContinue
            }
            className="inline-flex h-9 items-center rounded-md bg-[#6DCC93] px-4 text-sm font-medium text-[#000] disabled:cursor-not-allowed disabled:opacity-55"
          >
            Continue
          </button>
        </div>
      </div>
    </PageShell>
  );
}
