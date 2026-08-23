"use client";

import React, {
  Suspense,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from "firebase/firestore";

import { signOut } from "firebase/auth";

import {
  auth,
  db,
} from "@/lib/firebaseClient";
import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";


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
  selectedPlan: PlanId;
  billingCycle: BillingCycle;
  organisationId?: string;
  workspaceId?: string;
};

const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const CHECKOUT_STARTED_KEY =
  "bantico.checkout.started";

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
      selectedPlan: (() => {
        const storedPlan =
          (parsed as {
            selectedPlan?: string;
          }).selectedPlan;

        return storedPlan === "team" ||
          storedPlan === "agency" ||
          storedPlan === "pro"
          ? "team"
          : "individual";
      })(),
      billingCycle:
        parsed.billingCycle === "yearly"
          ? "yearly"
          : "monthly",
      organisationId:
        typeof parsed.organisationId === "string"
          ? parsed.organisationId
          : undefined,
      workspaceId:
        typeof parsed.workspaceId === "string"
          ? parsed.workspaceId
          : undefined,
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
        <div className="fixed inset-x-0 top-0 z-50">
          <ProgressLine step={step} />
        </div>
      ) : null}

      <div className="fixed inset-x-0 top-[3px] z-40 flex h-[40px] items-center justify-between px-[14px] text-[#9A9BA0]">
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

      <div className="mx-auto min-h-screen w-full max-w-[980px] px-5 pb-12 pt-[92px] sm:px-8">
        {children}
      </div>
    </div>
  );
}


type PaywallPlan = {
  id: PlanId;
  name: string;
  description: string;
  monthlyUsd: number;
  bestFor: string;
  aiCredits?: string;
  features: string[];
};

const YEARLY_DISCOUNT_PCT = 20;

const PLANS: PaywallPlan[] = [
  {
    id: "individual",
    name: "Founding Plan",
    description:
      "For founders, marketers, consultants, recruiters, and solo operators building relationships through social conversations.",
    monthlyUsd: 39,
    bestFor: "Solo operators",
    aiCredits: "2,000 / month",
    features: [
      "Reddit conversations, posts, and replies in one workspace",
      "2,000 AI credits included each month",
      "Find relevant Reddit conversations",
      "Opportunity discovery and tracking",
      "AI opportunity relevance analysis",
      "Tracked searches for new opportunities",
      "Save people as relationships",
      "Relationship history and context",
      "AI conversation summaries",
      "Useful details captured automatically",
      "Watchlists for people you care about",
      "Custom relationship lists",
      "Tasks, notes, and follow-ups",
      "Opportunity feed",
      "Email support",
    ],
  },
  {
    id: "team",
    name: "Team",
    description:
      "For teams that want one shared workspace for social relationships, opportunities, context, and follow-ups.",
    monthlyUsd: 69,
    bestFor: "Teams",
    features: [
      "Everything in Founding Plan",
      "Multiple team members",
      "Shared relationship workspace",
      "Shared opportunity feed and tracked searches",
      "Shared watchlists and relationship lists",
      "Shared tasks, notes, and follow-ups",
      "Team workspace access",
      "Workspace roles and permissions",
      "Centralized relationship context for the team",
      "Email support",
    ],
  },
];

function money(amount: number) {
  return `$${amount.toLocaleString("en-US", {
    maximumFractionDigits: 0,
  })}`;
}

function getYearlyPricing(monthlyUsd: number) {
  const fullYear = monthlyUsd * 12;
  const yearlyTotal = Math.round(
    fullYear * (1 - YEARLY_DISCOUNT_PCT / 100),
  );
  const monthlyEquivalent = Math.round(
    yearlyTotal / 12,
  );

  return {
    fullYear,
    yearlyTotal,
    monthlyEquivalent,
  };
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className="h-4 w-4 shrink-0 text-black/75"
    >
      <path
        d="M13.3337 3.8335L6.00033 11.1668L2.66699 7.8335"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BillingCycleControl({
  value,
  onChange,
}: {
  value: BillingCycle;
  onChange: (
    cycle: BillingCycle,
  ) => void;
}) {
  return (
    <div className="inline-flex rounded-[6px] border border-black/[0.08] bg-black/[0.02] p-[2px]">
      <button
        type="button"
        onClick={() =>
          onChange("monthly")
        }
        className={[
          "h-[30px] rounded-[4px] px-3 text-[12px] font-[450] transition",
          value === "monthly"
            ? "bg-white text-black/85 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
            : "text-black/50 hover:text-black/75",
        ].join(" ")}
      >
        Monthly
      </button>

      <button
        type="button"
        onClick={() =>
          onChange("yearly")
        }
        className={[
          "flex h-[30px] items-center gap-1.5 rounded-[4px] px-3 text-[12px] font-[450] transition",
          value === "yearly"
            ? "bg-white text-black/85 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
            : "text-black/50 hover:text-black/75",
        ].join(" ")}
      >
        Yearly
        <span className="rounded-[4px] bg-[#D9FCE4] px-1.5 py-[2px] text-[10px] font-[500] leading-none text-[#35784C]">
          20% off
        </span>
      </button>
    </div>
  );
}

function PlanCard({
  plan,
  selected,
  billingCycle,
  checkoutLoading,
  onSelect,
  onCheckout,
}: {
  plan: PaywallPlan;
  selected: boolean;
  billingCycle: BillingCycle;
  checkoutLoading: boolean;
  onSelect: () => void;
  onCheckout: () => void;
}) {
  const [
    showAllFeatures,
    setShowAllFeatures,
  ] = useState(false);

  const yearly =
    getYearlyPricing(
      plan.monthlyUsd,
    );

  const isAnnual =
    billingCycle === "yearly";

  const pricePrimary =
    isAnnual
      ? money(
          yearly.yearlyTotal,
        )
      : money(
          plan.monthlyUsd,
        );

  const priceSuffix =
    isAnnual
      ? "/yr"
      : "/mo";

  const visibleFeatures =
    showAllFeatures
      ? plan.features
      : plan.features.slice(0, 5);

  const hiddenFeatureCount =
    Math.max(
      0,
      plan.features.length -
        visibleFeatures.length,
    );

  return (
    <article
      className={[
        "flex min-h-full flex-col rounded-[10px] border-[0.5px] p-4 pt-3 transition",
        selected
          ? "border-black/[0.16] bg-white"
          : "border-black/[0.08] bg-black/[0.01]",
      ].join(" ")}
    >
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[19px] font-[400] leading-[1.3] tracking-[-0.01em] text-black/[0.85]">
              {plan.name}
            </h2>

            <p className="text-[19px] font-[400] leading-[1.3] tracking-[-0.01em] text-black/50">
              {pricePrimary}
              <span className="ml-1 text-[13px] text-black/45">
                {priceSuffix}
              </span>
            </p>
          </div>

          {plan.id ===
          "individual" ? (
            <span className="mt-1 rounded-[5px] bg-[#D9FCE4] px-2 py-[3px] text-[10px] font-[500] leading-none text-[#35784C]">
              Founding price
            </span>
          ) : null}
        </div>

        {isAnnual ? (
          <p className="mt-2 text-[11px] leading-[1.45] text-black/40">
            {money(
              yearly.monthlyEquivalent,
            )}
            /mo equivalent
          </p>
        ) : (
          <p className="mt-2 text-[11px] leading-[1.45] text-black/40">
            Billed monthly
          </p>
        )}
      </div>

      <p className="mt-8 min-h-[40px] text-[13px] leading-[1.5] text-black/60">
        {plan.description}
      </p>

      <div className="mt-3 border-y-[0.5px] border-black/[0.12] text-[12px]">
        <div className="flex min-h-8 items-center justify-between gap-3 border-b-[0.5px] border-black/[0.12]">
          <span className="text-black/50">
            Best for
          </span>

          <span className="text-right text-black/65">
            {plan.bestFor}
          </span>
        </div>

        <div
          className={[
            "flex min-h-8 items-center justify-between gap-3",
            plan.aiCredits
              ? "border-b-[0.5px] border-black/[0.12]"
              : "",
          ].join(" ")}
        >
          <span className="text-black/50">
            Billing
          </span>

          <span className="text-right text-black/65">
            {isAnnual
              ? "Yearly · 20% off"
              : "Monthly"}
          </span>
        </div>

        {plan.aiCredits ? (
          <div className="flex min-h-8 items-center justify-between gap-3">
            <span className="text-black/50">
              AI credits
            </span>

            <span className="text-right text-black/65">
              {plan.aiCredits}
            </span>
          </div>
        ) : null}
      </div>

      <div className="mt-7 flex-1">
        <ul className="flex flex-col gap-3">
          {visibleFeatures.map(
            (feature) => (
              <li
                key={feature}
                className="flex min-w-0 items-start gap-2 text-[13px] leading-[1.5] text-black/[0.78]"
              >
                <CheckIcon />

                <span className="min-w-0">
                  {feature}
                </span>
              </li>
            ),
          )}
        </ul>

        {plan.features.length > 5 ? (
          <button
            type="button"
            onClick={() =>
              setShowAllFeatures(
                (current) =>
                  !current,
              )
            }
            aria-expanded={
              showAllFeatures
            }
            className="mt-4 inline-flex items-center gap-1.5 text-[12px] font-[450] text-black/50 transition hover:text-black/75"
          >
            <span>
              {showAllFeatures
                ? "Show less"
                : `More features (+${hiddenFeatureCount})`}
            </span>

            <svg
              aria-hidden="true"
              width="14"
              height="14"
              viewBox="0 0 16 16"
              fill="none"
              className={[
                "h-[14px] w-[14px] transition-transform duration-200",
                showAllFeatures
                  ? "rotate-180"
                  : "",
              ].join(" ")}
            >
              <path
                d="M4.5 6.25 8 9.75l3.5-3.5"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </button>
        ) : null}
      </div>

      <button
        type="button"
        onClick={
          selected
            ? onCheckout
            : onSelect
        }
        disabled={
          selected &&
          checkoutLoading
        }
        className={[
          "group mt-8 flex h-9 w-full items-center justify-between rounded-[6px] px-3 text-[13px] font-[450] transition-colors disabled:cursor-not-allowed disabled:opacity-55",
          selected
            ? "bg-black text-white hover:bg-black/85"
            : "bg-black/[0.04] text-black/[0.78] hover:bg-black/[0.07]",
        ].join(" ")}
      >
        <span>
          {selected
            ? checkoutLoading
              ? "Opening secure checkout..."
              : "Continue"
            : "Select"}
        </span>

        <svg
          aria-hidden="true"
          width="16"
          height="16"
          viewBox="0 0 16 16"
          fill="none"
          className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5"
        >
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M9.60682 12.1144C9.513 12.2083 9.38571 12.2611 9.25296 12.2611C9.12021 12.2612 8.99286 12.2086 8.89894 12.1147C8.80502 12.0209 8.75222 11.8936 8.75215 11.7609C8.75208 11.6281 8.80475 11.5008 8.89857 11.4069L11.8038 8.50536H3.00232C2.86971 8.50536 2.74253 8.45268 2.64877 8.35891C2.555 8.26514 2.50232 8.13796 2.50232 8.00536C2.50232 7.87275 2.555 7.74557 2.64877 7.6518C2.74253 7.55803 2.86971 7.50536 3.00232 7.50536H11.7953L8.89857 4.61211C8.80475 4.51819 8.75208 4.39084 8.75215 4.25809C8.75222 4.12534 8.80502 3.99805 8.89894 3.90423C8.99286 3.81041 9.12021 3.75774 9.25296 3.75781C9.38571 3.75788 9.513 3.81069 9.60682 3.90461L13.3623 7.65611C13.4088 7.70254 13.4457 7.75769 13.4708 7.81839C13.496 7.87908 13.509 7.94415 13.509 8.00986C13.509 8.07556 13.496 8.14063 13.4708 8.20133C13.4457 8.26203 13.4088 8.31717 13.3623 8.36361L9.60682 12.1144Z"
            fill="currentColor"
          />
        </svg>
      </button>
    </article>
  );
}


async function resolveCanonicalWorkspace(
  uid: string,
): Promise<{
  organisationId: string;
  workspaceId: string;
}> {
  const draft = readSignupDraft();

  const storedOrganisationId =
    window.sessionStorage.getItem(
      ORGANISATION_ID_KEY,
    ) ||
    draft.organisationId ||
    "";

  const storedWorkspaceId =
    window.sessionStorage.getItem(
      WORKSPACE_ID_KEY,
    ) ||
    draft.workspaceId ||
    "";

  async function isValidWorkspace(
    organisationId: string,
    workspaceId: string,
  ) {
    if (!organisationId || !workspaceId) {
      return false;
    }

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
        workspaceRef,
        "People",
        uid,
      );

    const [
      workspaceSnapshot,
      personSnapshot,
    ] =
      await Promise.all([
        getDoc(workspaceRef),
        getDoc(personRef),
      ]);

    if (!workspaceSnapshot.exists()) {
      return false;
    }

    const workspaceData =
      workspaceSnapshot.data();

    return (
      workspaceData.ownerUid === uid ||
      (
        personSnapshot.exists() &&
        personSnapshot.data().status !==
          "inactive"
      )
    );
  }

  if (
    await isValidWorkspace(
      storedOrganisationId,
      storedWorkspaceId,
    )
  ) {
    return {
      organisationId:
        storedOrganisationId,
      workspaceId:
        storedWorkspaceId,
    };
  }

  /*
   * If sessionStorage contains stale IDs, resolve the owner's
   * real canonical Organisation/WorkSpace directly from Firestore.
   */
  const organisationQuery =
    query(
      collection(
        db,
        "Organisation",
      ),
      where(
        "ownerUid",
        "==",
        uid,
      ),
      limit(10),
    );

  const organisationSnapshots =
    await getDocs(
      organisationQuery,
    );

  for (
    const organisationSnapshot
    of organisationSnapshots.docs
  ) {
    const organisationId =
      organisationSnapshot.id;

    const organisationData =
      organisationSnapshot.data();

    const currentWorkspaceId =
      typeof organisationData
        .currentWorkspaceId === "string"
        ? organisationData
            .currentWorkspaceId
        : "";

    if (
      currentWorkspaceId &&
      await isValidWorkspace(
        organisationId,
        currentWorkspaceId,
      )
    ) {
      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        organisationId,
      );

      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        currentWorkspaceId,
      );

      return {
        organisationId,
        workspaceId:
          currentWorkspaceId,
      };
    }

    const workspaceQuery =
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where(
          "ownerUid",
          "==",
          uid,
        ),
        limit(10),
      );

    const workspaceSnapshots =
      await getDocs(
        workspaceQuery,
      );

    for (
      const workspaceSnapshot
      of workspaceSnapshots.docs
    ) {
      if (
        await isValidWorkspace(
          organisationId,
          workspaceSnapshot.id,
        )
      ) {
        window.sessionStorage.setItem(
          ORGANISATION_ID_KEY,
          organisationId,
        );

        window.sessionStorage.setItem(
          WORKSPACE_ID_KEY,
          workspaceSnapshot.id,
        );

        return {
          organisationId,
          workspaceId:
            workspaceSnapshot.id,
        };
      }
    }
  }

  throw new Error(
    "Your Bantico workspace could not be found. Please go back to Create Workspace once and save it again.",
  );
}


function PaywallPageContent() {
  const router = useRouter();
  const searchParams =
    useSearchParams();

  const paywallViewedRef =
    useRef(false);

  const checkoutCanceledRef =
    useRef(false);

  const [signup, setSignup] =
    useState<SignupState>(createEmptySignupState);

  const [checkoutLoading, setCheckoutLoading] =
    useState(false);

  const [checkoutError, setCheckoutError] =
    useState<string | null>(null);

  useEffect(() => {
    const nextSignup =
      readSignupDraft();

    setSignup(nextSignup);

    const organisationId =
      window.sessionStorage.getItem(
        ORGANISATION_ID_KEY,
      ) ||
      nextSignup.organisationId ||
      "";

    const workspaceId =
      window.sessionStorage.getItem(
        WORKSPACE_ID_KEY,
      ) ||
      nextSignup.workspaceId ||
      "";

if (!paywallViewedRef.current) {
  paywallViewedRef.current = true;

  trackMixpanel("Onboarding Step Viewed", {
    step: "paywall",
    stepNumber: 9,
    totalSteps: 10,
    organisationId,
    workspaceId,
    funnel: "signup_paid_activation",
  });

  trackMixpanel("Pricing Viewed", {
    page: "/signup/paywall",
    step: "paywall",
    stepNumber: 9,
    organisationId,
    workspaceId,
    plan: nextSignup.selectedPlan,
    billingCycle: nextSignup.billingCycle,
    funnel: "signup_paid_activation",
  });

  // Keep the older diagnostic event too so existing Mixpanel reports do not break.
  trackMixpanel("Paywall Viewed", {
    organisationId,
    workspaceId,
    plan: nextSignup.selectedPlan,
    billingCycle: nextSignup.billingCycle,
    funnel: "signup_paid_activation",
  });
}

    /*
     * Count explicit Stripe Checkout cancellations/back-outs.
     * We only count it when:
     * 1) this tab actually started Checkout, and
     * 2) the browser came back from checkout.stripe.com.
     *
     * That avoids counting ordinary paywall refreshes as cancellations.
     */
    const checkoutStartedRaw =
      window.sessionStorage.getItem(
        CHECKOUT_STARTED_KEY,
      );

    const returnedFromStripe =
      document.referrer.includes(
        "checkout.stripe.com",
      );

    if (
      checkoutStartedRaw &&
      returnedFromStripe &&
      !checkoutCanceledRef.current
    ) {
      checkoutCanceledRef.current =
        true;

      try {
        const checkoutStarted =
          JSON.parse(
            checkoutStartedRaw,
          ) as {
            organisationId?: string;
            workspaceId?: string;
            plan?: string;
            billingCycle?: string;
            startedAt?: number;
          };

        trackMixpanel(
          "Checkout Canceled",
          {
            organisationId:
              checkoutStarted
                .organisationId ||
              organisationId,
            workspaceId:
              checkoutStarted
                .workspaceId ||
              workspaceId,
            plan:
              checkoutStarted.plan ||
              nextSignup.selectedPlan,
            billingCycle:
              checkoutStarted
                .billingCycle ||
              nextSignup.billingCycle,
            source:
              "stripe_checkout",
            funnel:
              "signup_paid_activation",
            secondsInCheckout:
              typeof checkoutStarted
                .startedAt ===
                "number"
                ? Math.max(
                    0,
                    Math.round(
                      (
                        Date.now() -
                        checkoutStarted
                          .startedAt
                      ) / 1000,
                    ),
                  )
                : undefined,
          },
        );
      } catch {
        trackMixpanel(
          "Checkout Canceled",
          {
            organisationId,
            workspaceId,
            plan:
              nextSignup.selectedPlan,
            billingCycle:
              nextSignup.billingCycle,
            source:
              "stripe_checkout",
            funnel:
              "signup_paid_activation",
          },
        );
      }

      window.sessionStorage.removeItem(
        CHECKOUT_STARTED_KEY,
      );
    }
  }, [searchParams]);

  function writeUpdate(patch: Partial<SignupState>) {
    setSignup((current) => {
      const next = {
        ...current,
        ...patch,
      };

      writeSignupDraft(next);
      return next;
    });
  }

  const selectedPlan =
    PLANS.find((plan) => plan.id === signup.selectedPlan) || PLANS[0];

  async function handleContinue() {
    if (checkoutLoading || typeof window === "undefined") {
      return;
    }

    setCheckoutLoading(true);
    setCheckoutError(null);

    try {
      const currentUser = auth.currentUser;

      if (!currentUser) {
        throw new Error("You are not signed in. Please sign in again.");
      }

      const {
        organisationId,
        workspaceId,
      } =
        await resolveCanonicalWorkspace(
          currentUser.uid,
        );

      window.sessionStorage.setItem(
        "bantico.paywallSelection",
        JSON.stringify({
          plan: selectedPlan.id,
          billingCycle: signup.billingCycle,
        }),
      );

      const interval =
        signup.billingCycle === "yearly" ? "year" : "month";

      const idToken = await currentUser.getIdToken();
      const response = await fetch(
        "/api/stripe/create-checkout-session",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            organisationId,
            workspaceId,
            plan: selectedPlan.id,
            interval,
          }),
        },
      );

      const data = (await response.json()) as {
        url?: string;
        error?: string;
      };

      if (!response.ok) {
        throw new Error(data.error || "Could not start Stripe Checkout.");
      }

      if (!data.url) {
        throw new Error("Stripe did not return a Checkout URL.");
      }

      window.sessionStorage.setItem(
        CHECKOUT_STARTED_KEY,
        JSON.stringify({
          organisationId,
          workspaceId,
          plan:
            selectedPlan.id,
          billingCycle:
            signup.billingCycle,
          startedAt:
            Date.now(),
        }),
      );

      trackMixpanel("Checkout Started", {
        userId: currentUser.uid,
        source: "paywall",
        platform: "stripe",
        page: "/signup/paywall",
        step: "paywall",
        stepNumber: 9,
        organisationId,
        workspaceId,
        plan: selectedPlan.id,
        billingCycle: signup.billingCycle,
        interval,
        funnel: "signup_paid_activation",
      });

      window.location.assign(data.url);
    } catch (error) {
      console.warn("Could not start Stripe Checkout:", error);

      const organisationId =
        window.sessionStorage.getItem(
          ORGANISATION_ID_KEY,
        ) ||
        signup.organisationId ||
        "";

      const workspaceId =
        window.sessionStorage.getItem(
          WORKSPACE_ID_KEY,
        ) ||
        signup.workspaceId ||
        "";

      trackMixpanel(
        "Checkout Failed",
        {
          organisationId,
          workspaceId,
          plan:
            selectedPlan.id,
          billingCycle:
            signup.billingCycle,
          funnel:
            "signup_paid_activation",
          error:
            error instanceof Error
              ? error.message
              : "Unknown checkout error",
        },
      );

      setCheckoutError(
        error instanceof Error
          ? error.message
          : "Could not start Stripe Checkout. Please try again.",
      );
      setCheckoutLoading(false);
    }
  }

  function handleBillingCycleChange(
    cycle: BillingCycle,
  ) {
    if (
      cycle ===
      signup.billingCycle
    ) {
      return;
    }

    setCheckoutError(null);

    const organisationId =
      window.sessionStorage.getItem(
        ORGANISATION_ID_KEY,
      ) ||
      signup.organisationId ||
      "";

    const workspaceId =
      window.sessionStorage.getItem(
        WORKSPACE_ID_KEY,
      ) ||
      signup.workspaceId ||
      "";

    trackMixpanel(
      "Paywall Billing Cycle Changed",
      {
        organisationId,
        workspaceId,
        plan:
          signup.selectedPlan,
        previousBillingCycle:
          signup.billingCycle,
        billingCycle:
          cycle,
        funnel:
          "signup_paid_activation",
      },
    );

    writeUpdate({
      billingCycle: cycle,
    });
  }

  return (
    <PageShell step={9}>
      <div className="w-full">
        <div className="mb-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[28px] font-[400] leading-[1.2] tracking-[-0.03em] text-black/[0.85]">
              Choose your plan
            </h1>

            <p className="mt-2 max-w-[520px] text-[13px] leading-[1.5] text-black/55">
              Start with the Founding Plan for $39/month, or choose Team for a shared workspace.
            </p>
          </div>

          <BillingCycleControl
            value={
              signup.billingCycle
            }
            onChange={
              handleBillingCycleChange
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {PLANS.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              selected={
                signup.selectedPlan ===
                plan.id
              }
              billingCycle={
                signup.billingCycle
              }
              checkoutLoading={
                checkoutLoading
              }
              onSelect={() => {
                setCheckoutError(
                  null,
                );

                const organisationId =
                  window.sessionStorage.getItem(
                    ORGANISATION_ID_KEY,
                  ) ||
                  signup.organisationId ||
                  "";

                const workspaceId =
                  window.sessionStorage.getItem(
                    WORKSPACE_ID_KEY,
                  ) ||
                  signup.workspaceId ||
                  "";

                trackMixpanel(
                  "Paywall Plan Selected",
                  {
                    organisationId,
                    workspaceId,
                    plan:
                      plan.id,
                    previousPlan:
                      signup.selectedPlan,
                    billingCycle:
                      signup.billingCycle,
                    funnel:
                      "signup_paid_activation",
                  },
                );

                writeUpdate({
                  selectedPlan:
                    plan.id,
                });
              }}
              onCheckout={
                handleContinue
              }
            />
          ))}
        </div>

        {checkoutError ? (
          <p className="mt-4 text-right text-[13px] text-red-600">
            {checkoutError}
          </p>
        ) : null}
      </div>
    </PageShell>
  );
}

export default function PaywallPage() {
  return (
    <Suspense fallback={null}>
      <PaywallPageContent />
    </Suspense>
  );
}
