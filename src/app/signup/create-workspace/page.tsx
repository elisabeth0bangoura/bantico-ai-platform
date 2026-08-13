"use client";

import React, {
  useEffect,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  doc,
  getDoc,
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
  | "individual"
  | "team";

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
  workspaceName: string;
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
    workspaceName: "",
    selectedPlan: "individual",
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

    if (!stored) {
      return fallback;
    }

    const parsed =
      JSON.parse(stored) as
        Partial<SignupState>;

    const storedPlan =
      (
        parsed as {
          selectedPlan?: string;
        }
      ).selectedPlan;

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
      workspaceName:
        typeof parsed.workspaceName ===
        "string"
          ? parsed.workspaceName
          : "",
      selectedPlan:
        storedPlan === "team" ||
        storedPlan === "agency" ||
        storedPlan === "pro"
          ? "team"
          : "individual",
      billingCycle:
        parsed.billingCycle ===
        "yearly"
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
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();

  return (
    <div className="relative min-h-screen bg-white text-[#414141]">
      <div className="sticky inset-x-0 top-0 z-50">
        <ProgressLine step={9} />
      </div>

      <div className="flex min-h-screen bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-[3px] z-40 shrink-0 bg-white px-8 pb-4 pt-8">
            <BanticoWordmark />
          </div>

          <main className="flex flex-1 items-center justify-center px-8 py-12">
            {children}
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
    </div>
  );
}


export default function CreateWorkspacePage() {
  const router = useRouter();

  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  const [workspaceName, setWorkspaceName] =
    useState("");

  const [saving, setSaving] =
    useState(false);

  const [error, setError] =
    useState<string | null>(
      null,
    );

  const viewedRef =
    useRef(false);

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

  useEffect(() => {
    const draft =
      readSignupDraft();

    setSignup(draft);

    setWorkspaceName(
      draft.workspaceName ||
        draft.businessName ||
        "",
    );

    if (
      !viewedRef.current
    ) {
      viewedRef.current = true;

      let organisationId:
        string | null = null;

      let workspaceId:
        string | null = null;

      try {
        organisationId =
          window.sessionStorage.getItem(
            ORGANISATION_ID_KEY,
          );

        workspaceId =
          window.sessionStorage.getItem(
            WORKSPACE_ID_KEY,
          );
      } catch {
        // Analytics should never block onboarding.
      }

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "create_workspace",
          stepNumber:
            9,
          totalSteps:
            10,
          organisationId,
          workspaceId,
        },
      );
    }
  }, []);

  const cleanName =
    workspaceName.trim();

  const canContinue =
    cleanName.length > 0 &&
    !saving;

  function saveWorkspaceNameToDraft() {
    if (!cleanName) {
      return;
    }

    const next = {
      ...signup,
      workspaceName:
        cleanName,
    };

    setSignup(next);
    writeSignupDraft(next);
  }

  async function handleContinue() {
    if (!canContinue) {
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const currentUser =
        auth.currentUser;

      if (!currentUser) {
        throw new Error(
          "You are not signed in. Please sign in again.",
        );
      }

      const {
        organisationId,
        workspaceId,
      } =
        getWorkspaceIds();

      /*
       * IMPORTANT:
       * Owner onboarding already created the Organisation + WorkSpace.
       * This step only updates those existing canonical documents.
       */
      const organisationRef =
        doc(
          db,
          "Organisation",
          organisationId,
        );

      const workspaceRef =
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        );

      const personRef =
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
          "People",
          currentUser.uid,
        );

      const [
        organisationSnapshot,
        workspaceSnapshot,
        personSnapshot,
      ] =
        await Promise.all([
          getDoc(
            organisationRef,
          ),
          getDoc(
            workspaceRef,
          ),
          getDoc(
            personRef,
          ),
        ]);

      if (
        !organisationSnapshot.exists() ||
        !workspaceSnapshot.exists()
      ) {
        throw new Error(
          "Your Bantico Organisation or Workspace could not be found. Please complete the Owner step again.",
        );
      }

      if (!personSnapshot.exists()) {
        throw new Error(
          "Your workspace membership could not be found. Please complete the Owner step again.",
        );
      }

      const batch =
        writeBatch(db);

      batch.set(
        workspaceRef,
        {
          name:
            cleanName,
          workspaceName:
            cleanName,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        organisationRef,
        {
          currentWorkspaceId:
            workspaceId,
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
          workspaceName:
            cleanName,
          updatedAt:
            serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      await batch.commit();

      const next = {
        ...signup,
        workspaceName:
          cleanName,
      };

      setSignup(next);
      writeSignupDraft(next);

      identifyMixpanelUser(
        currentUser.uid,
      );

      setMixpanelPeople({
        organisationId,
        workspaceId,
        workspaceName:
          cleanName,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "create_workspace",
          stepNumber:
            9,
          totalSteps:
            10,
          organisationId,
          workspaceId,
          workspaceName:
            cleanName,
        },
      );

      router.push(
        "/signup/paywall",
      );
    } catch (err) {
      console.error(
        "Could not save workspace:",
        err,
      );

      setError(
        err instanceof Error
          ? err.message
          : "Could not save your workspace. Please try again.",
      );
    } finally {
      setSaving(false);
    }
  }

  function handleBack() {
    trackMixpanel(
      "Onboarding Back Clicked",
      {
        step:
          "create_workspace",
        stepNumber:
          9,
        totalSteps:
          10,
      },
    );

    router.push(
      "/signup/connect-gmail",
    );
  }

  return (
    <PageShell>
      <div className="w-full max-w-[390px]">
        <div className="mb-7">
          <BackButton
            onClick={
              handleBack
            }
          />

          <h1 className="text-[30px] font-semibold leading-[1.08] tracking-[-0.04em] text-[#202020]">
            Create a Workspace
          </h1>

          <p className="mt-3 max-w-[360px] text-[15px] leading-[1.45] text-[#4E4D49]">
            Create a new place to manage conversations, opportunities, and relationships.
          </p>
        </div>

        <form
          onSubmit={(event) => {
            event.preventDefault();
            void handleContinue();
          }}
        >
          <label
            htmlFor="workspace-name"
            className="text-[13px] font-semibold text-[#30302D]"
          >
            Workspace name
          </label>

          <input
            id="workspace-name"
            value={workspaceName}
            onChange={(event) => {
              setWorkspaceName(
                event.target.value,
              );

              if (error) {
                setError(null);
              }
            }}
            onBlur={
              saveWorkspaceNameToDraft
            }
            placeholder="Enter workspace name"
            autoComplete="organization"
            autoFocus
            disabled={saving}
            className="mt-2 h-10 w-full rounded-[6px] border border-[#E4E1DB] bg-white px-3 text-[13px] text-[#2D2D2A] outline-none transition placeholder:text-[#8E8D88] focus:border-[#B9B4FF] focus:ring-2 focus:ring-[#7A74FF]/10 disabled:cursor-not-allowed disabled:bg-[#F7F7F7]"
          />

          {error ? (
            <p className="mt-2 text-[12px] leading-5 text-red-600">
              {error}
            </p>
          ) : null}

          <div className="mt-6 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={
                handleBack
              }
              disabled={saving}
              className="flex h-10 items-center justify-center rounded-[6px] border border-[#DFE3EA] bg-[#fff] text-[13px] font-semibold text-[#30302D] transition hover:bg-[#ECECEC] disabled:cursor-not-allowed disabled:opacity-60"
            >
              Go Back
            </button>

            <button
              type="submit"
              disabled={!canContinue}
              className="flex h-10 items-center justify-center rounded-[6px] bg-[#918DEF] text-[13px] font-semibold text-white transition hover:bg-[#7A74FF] disabled:cursor-not-allowed disabled:bg-[#979797] disabled:text-white"
            >
              {saving
                ? "Saving..."
                : "Continue to Plan"}
            </button>
          </div>
        </form>
      </div>
    </PageShell>
  );
}
