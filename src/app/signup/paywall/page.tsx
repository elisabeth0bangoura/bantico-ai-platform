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
  | "starter"
  | "pro"
  | "business"
  | "advanced"
  | "scale";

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
      selectedPlan: (() => {
        const storedPlan =
          (parsed as {
            selectedPlan?: string;
          }).selectedPlan;

        if (
          storedPlan === "starter" ||
          storedPlan === "pro" ||
          storedPlan === "business" ||
          storedPlan === "advanced" ||
          storedPlan === "scale"
        ) {
          return storedPlan;
        }

        // Compatibility with the previous paywall.
        if (
          storedPlan === "team" ||
          storedPlan === "agency"
        ) {
          return "pro";
        }

        if (storedPlan === "individual") {
          return "starter";
        }

        return "starter";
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

      <div className="mx-auto min-h-screen w-full max-w-[1440px] px-5 pb-14 pt-[92px] sm:px-8 lg:px-10">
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
  credits: number;
  highlighted?: boolean;
  eyebrow?: string;
};

const YEARLY_DISCOUNT_PCT = 20;

const PLAN_FEATURES = [
  "Create Campaigns",
  "Find customers on Reddit",
  "Relevant outreach",
  "Flows for conversations",
  "Outreach + AI personalization do not use sourcing credits",
] as const;

const PLANS: PaywallPlan[] = [
  {
    id: "starter",
    name: "Starter",
    description:
      "For founders starting consistent customer acquisition.",
    monthlyUsd: 29,
    credits: 100,
    highlighted: true,
    eyebrow: "MOST POPULAR",
  },
  {
    id: "pro",
    name: "Pro",
    description:
      "For growing teams running more sourcing campaigns.",
    monthlyUsd: 49,
    credits: 300,
  },
  {
    id: "business",
    name: "Business",
    description:
      "For higher-volume customer acquisition.",
    monthlyUsd: 99,
    credits: 1000,
  },
  {
    id: "advanced",
    name: "Advanced",
    description:
      "For teams finding customers at serious volume.",
    monthlyUsd: 199,
    credits: 2500,
  },
  {
    id: "scale",
    name: "Scale",
    description:
      "For high-volume acquisition operations.",
    monthlyUsd: 399,
    credits: 5000,
  },
];

function money(amount: number) {
  return `$${amount.toLocaleString("en-US", {
    maximumFractionDigits: 0,
  })}`;
}

function getYearlyPricing(
  monthlyUsd: number,
) {
  const fullYear =
    monthlyUsd * 12;

  const yearlyTotal =
    Math.round(
      fullYear *
        (
          1 -
          YEARLY_DISCOUNT_PCT /
            100
        ),
    );

  const monthlyEquivalent =
    Math.round(
      yearlyTotal / 12,
    );

  return {
    fullYear,
    yearlyTotal,
    monthlyEquivalent,
  };
}

function CheckCircleIcon() {
  return (
    <svg
      aria-hidden="true"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      className="h-[15px] w-[15px] shrink-0 text-black/25"
    >
      <circle
        cx="8"
        cy="8"
        r="6.25"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <path
        d="M5.4 8.1 7.1 9.8 10.8 6.2"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SparklesIcon() {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      className="h-[13px] w-[13px]"
    >
      <path
        d="M12 3.2c.5 3 2.2 4.7 5.2 5.2-3 .5-4.7 2.2-5.2 5.2-.5-3-2.2-4.7-5.2-5.2 3-.5 4.7-2.2 5.2-5.2Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M18.2 14.2c.3 1.7 1.2 2.7 2.9 2.9-1.7.3-2.7 1.2-2.9 2.9-.3-1.7-1.2-2.7-2.9-2.9 1.7-.3 2.7-1.2 2.9-2.9Z"
        stroke="currentColor"
        strokeWidth="1.5"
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
    <div className="inline-flex rounded-full border border-black/[0.10] bg-white/70 p-[3px] shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
      <button
        type="button"
        onClick={() =>
          onChange("monthly")
        }
        className={[
          "h-[34px] rounded-full px-4 text-[12px] font-[500] transition",
          value === "monthly"
            ? "bg-black text-white"
            : "text-black/55 hover:text-black",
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
          "flex h-[34px] items-center gap-2 rounded-full px-4 text-[12px] font-[500] transition",
          value === "yearly"
            ? "bg-black text-white"
            : "text-black/55 hover:text-black",
        ].join(" ")}
      >
        Yearly
        <span
          className={[
            "rounded-full px-2 py-[3px] text-[9px] font-[600] leading-none",
            value === "yearly"
              ? "bg-[#D6FE51] text-black"
              : "bg-[#D6FE51]/70 text-black/75",
          ].join(" ")}
        >
          20% OFF
        </span>
      </button>
    </div>
  );
}

function RollingLabel({ children }: { children: string }) {
  return (
    <span className="mc-roll-label" aria-hidden="true">
      <span className="mc-roll-current">{children}</span>
      <span className="mc-roll-next">{children}</span>
    </span>
  );
}


function PlanCard({
  plan,
  selected,
  billingCycle,
  checkoutLoadingPlan,
  onSelect,
  onCheckout,
}: {
  plan: PaywallPlan;
  selected: boolean;
  billingCycle: BillingCycle;
  checkoutLoadingPlan: PlanId | null;
  onSelect: () => void;
  onCheckout: (planId: PlanId) => void;
}) {
  const yearly =
    getYearlyPricing(
      plan.monthlyUsd,
    );

  const isAnnual =
    billingCycle === "yearly";

  const displayedMonthly =
    isAnnual
      ? yearly.monthlyEquivalent
      : plan.monthlyUsd;

  return (
    <article
      className={[
        "relative flex min-h-[515px] flex-col rounded-[22px] border bg-white px-[18px] pb-[20px] pt-[26px] text-[#111] transition",
        selected
          ? "border-black/30 shadow-[0_10px_30px_rgba(0,0,0,0.07)]"
          : "border-black/[0.04] hover:border-black/[0.10]",
        plan.highlighted
          ? "mt-[34px] xl:mt-0"
          : "mt-[34px] xl:mt-0",
      ].join(" ")}
      onClick={() => {
        if (!selected) {
          onSelect();
        }
      }}
    >
      {plan.eyebrow ? (
        <div className="absolute -top-[31px] left-1/2 flex h-[31px] w-[82%] -translate-x-1/2 items-center justify-center rounded-t-[20px] bg-[#D6FE51]/55 px-3 font-mono text-[9px] font-[600] tracking-[0.08em] text-black">
          <SparklesIcon />
          <span className="ml-[6px]">
            {plan.eyebrow}
          </span>
        </div>
      ) : null}

      <div className="text-center">
        <h2 className="m-0 text-[17px] font-[750] tracking-[-0.035em]">
          {plan.name}
        </h2>

        <p className="mx-auto mt-[8px] min-h-[52px] max-w-[210px] text-[12px] leading-[1.4] text-black/48">
          {plan.description}
        </p>

        <div className="mt-[18px] flex items-end justify-center">
          <span className="text-[34px] font-[800] leading-none tracking-[-0.055em]">
            {money(
              displayedMonthly,
            )}
          </span>

          <span className="mb-[3px] ml-[2px] text-[13px] font-[700]">
            /mo
          </span>
        </div>

        <div className="mt-[7px] min-h-[17px] text-[10px] text-black/42">
          {isAnnual
            ? `Billed ${money(
                yearly.yearlyTotal,
              )}/year`
            : "Billed monthly"}
        </div>

        <div className="mt-[16px]">
          <div className="text-[19px] font-[800] tracking-[-0.04em]">
            {plan.credits.toLocaleString()}
          </div>

          <div className="mt-[2px] text-[11px] text-black/45">
            sourcing credits
          </div>
        </div>
      </div>

      <button
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          onCheckout(plan.id);
        }}
        disabled={checkoutLoadingPlan !== null}
        className="mt-[26px] flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] disabled:cursor-not-allowed disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:shadow-none"
      >
        {checkoutLoadingPlan === plan.id
          ? "Opening secure checkout..."
          : "Continue"}
      </button>

      <ul className="mt-[26px] space-y-[14px]">
        {PLAN_FEATURES.map(
          (feature) => (
            <li
              key={feature}
              className="flex items-start justify-between gap-3"
            >
              <span className="text-[11px] leading-[1.4] text-black/78">
                {feature}
              </span>

              <CheckCircleIcon />
            </li>
          ),
        )}
      </ul>

      {selected ? (
        <div className="mt-auto pt-4 text-center font-mono text-[9px] font-[600] tracking-[0.08em] text-black/45">
          SELECTED
        </div>
      ) : null}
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

  const [checkoutLoadingPlan, setCheckoutLoadingPlan] =
    useState<PlanId | null>(null);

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

  async function handleContinue(
    planId: PlanId,
  ) {
    if (
      checkoutLoadingPlan !== null ||
      typeof window === "undefined"
    ) {
      return;
    }

    const checkoutPlan =
      PLANS.find(
        (plan) => plan.id === planId,
      );

    if (!checkoutPlan) {
      setCheckoutError(
        "The selected plan is invalid.",
      );
      return;
    }

    setCheckoutLoadingPlan(planId);
    setCheckoutError(null);

    writeUpdate({
      selectedPlan: planId,
    });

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
          plan: checkoutPlan.id,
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
            plan: checkoutPlan.id,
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
            checkoutPlan.id,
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
        plan: checkoutPlan.id,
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
            checkoutPlan.id,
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
      setCheckoutLoadingPlan(null);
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
        <section className="mx-auto max-w-[1320px] pb-4">
          <div className="mx-auto max-w-[900px] text-center">
            <h1 className="m-0 text-[38px] font-[800] leading-[0.98] tracking-[-0.055em] text-black sm:text-[52px] lg:text-[60px]">
              Plans that scale with your
              <br className="hidden sm:block" />
              {" "}
              customer acquisition
            </h1>

            <p className="mx-auto mt-5 max-w-[650px] text-[14px] leading-[1.5] text-black/52 sm:text-[15px]">
              Start with the plan that fits your sourcing volume.
              Move up as Bantico finds more customers and runs more
              sourcing Runs for you.
            </p>

            <div className="mt-6 flex justify-center">
              <BillingCycleControl
                value={
                  signup.billingCycle
                }
                onChange={
                  handleBillingCycleChange
                }
              />
            </div>
          </div>

          <div className="mt-[54px] grid grid-cols-1 gap-[12px] sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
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
                checkoutLoadingPlan={
                  checkoutLoadingPlan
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
                      sourcingCredits:
                        plan.credits,
                      monthlyUsd:
                        plan.monthlyUsd,
                      funnel:
                        "signup_paid_activation",
                    },
                  );

                  writeUpdate({
                    selectedPlan:
                      plan.id,
                  });
                }}
                onCheckout={(planId) => {
                  void handleContinue(
                    planId,
                  );
                }}
              />
            ))}
          </div>

          <p className="mx-auto mt-8 max-w-[720px] text-center text-[11px] leading-[1.5] text-black/42">
            Credits apply to sourcing Runs only. Outreach and AI message
            personalization do not consume sourcing credits.
          </p>

          {checkoutError ? (
            <div className="mx-auto mt-5 max-w-[720px] rounded-[10px] border border-red-200 bg-red-50 px-4 py-3 text-center text-[13px] text-red-700">
              {checkoutError}
            </div>
          ) : null}
        </section>
      </div>

      <style>{`
        .mc-roll-button {
          position: relative;
          overflow: hidden;
          transition:
            transform 300ms cubic-bezier(0.43, 0.195, 0.02, 1),
            background-color 300ms cubic-bezier(0.43, 0.195, 0.02, 1);
        }

        .mc-roll-button:hover:not(:disabled) {
          transform: translateY(-1px);
        }

        .mc-roll-label {
          position: relative;
          display: inline-flex;
          height: 1.3em;
          min-width: max-content;
          overflow: hidden;
          align-items: center;
        }

        .mc-roll-current,
        .mc-roll-next {
          display: block;
          transition: transform 420ms cubic-bezier(0.43, 0.195, 0.02, 1);
        }

        .mc-roll-current {
          transform: translateY(0%);
        }

        .mc-roll-next {
          position: absolute;
          left: 0;
          top: 0;
          transform: translateY(145%);
        }

        .mc-roll-button:hover:not(:disabled) .mc-roll-current {
          transform: translateY(-145%);
        }

        .mc-roll-button:hover:not(:disabled) .mc-roll-next {
          transform: translateY(0%);
        }

        @media (prefers-reduced-motion: reduce) {
          .mc-roll-button,
          .mc-roll-current,
          .mc-roll-next {
            transition: none !important;
          }
        }
      `}</style>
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