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
  const total = 9;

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

      <div className="flex min-h-screen bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-[3px] z-40 shrink-0 border-b border-black/[0.03] bg-white/95 px-8 pb-0 pt-8 backdrop-blur-sm">
            <BanticoWordmark />
          </div>

          <div className="flex-1 px-8">
            <div className="mx-auto flex w-full max-w-[760px] flex-col py-12">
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


type PaywallPlan = {
  id: PlanId;
  name: string;
  description: string;
  foundingMonthlyUsd: number | null;
  regularMonthlyUsd: number | null;
  features: string[];
};

const YEARLY_DISCOUNT_PCT = 20;

const PLANS: PaywallPlan[] = [
  {
    id: "individual",
    name: "Individual",
    description:
      "For founders, freelancers, consultants, and solo operators.",
    foundingMonthlyUsd: 39,
    regularMonthlyUsd: 89,
    features: [
      "Reddit and email conversations",
      "Opportunity discovery and tracking",
      "Relationship history and context",
      "Tasks, notes, and follow-ups",
      "Watchlists and saved searches",
      "AI summaries and useful context",
    ],
  },
  {
    id: "team",
    name: "Team",
    description:
      "For teams sharing opportunities, relationships, and follow-ups.",
    foundingMonthlyUsd: 69,
    regularMonthlyUsd: null,
    features: [
      "Everything in Individual",
      "Multiple team members",
      "Shared relationships and context",
      "Shared tasks and follow-ups",
      "Team workspace access",
      "Centralized social relationship history",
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
  const monthlyEquivalent = Math.round(yearlyTotal / 12);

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
      width="15"
      height="15"
      viewBox="0 0 15 15"
      fill="none"
      className="mt-[1px] shrink-0 text-[#353535]"
    >
      <path
        d="M3 7.8 6 10.5 12 4.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SmallToggle({
  checked,
  onChange,
  disabled = false,
}: {
  checked: boolean;
  onChange: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onChange}
      aria-pressed={checked}
      className={[
        "relative h-[22px] w-[38px] rounded-full transition",
        disabled
          ? "cursor-not-allowed bg-[#EEF0F2] opacity-55"
          : checked
            ? "bg-[#7A74FF]"
            : "bg-[#E5E7EB]",
      ].join(" ")}
    >
      <span
        className={[
          "absolute left-[2px] top-[2px] h-[18px] w-[18px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.16)] transition-transform",
          checked ? "translate-x-[16px]" : "translate-x-0",
        ].join(" ")}
      />
    </button>
  );
}

function PlanCard({
  plan,
  selected,
  billingCycle,
  checkoutLoading,
  onSelect,
  onCheckout,
  onBillingCycleChange,
}: {
  plan: PaywallPlan;
  selected: boolean;
  billingCycle: BillingCycle;
  checkoutLoading: boolean;
  onSelect: () => void;
  onCheckout: () => void;
  onBillingCycleChange: (cycle: BillingCycle) => void;
}) {
  const yearly =
    plan.foundingMonthlyUsd !== null
      ? getYearlyPricing(plan.foundingMonthlyUsd)
      : null;

  const isAnnual = billingCycle === "yearly";
  const isPricedPlan = plan.foundingMonthlyUsd !== null;

  return (
    <article
      className={[
        "flex min-h-[560px] flex-col overflow-hidden rounded-[14px] border",
        selected
          ? "border-[#7A74FF] bg-white"
          : "border-[#E8E6E1] bg-white",
      ].join(" ")}
    >
      <div className="px-5 pb-5 pt-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[20px] font-semibold tracking-[-0.025em] text-[#202020]">
              {plan.name}
            </h2>

            <p className="mt-2 max-w-[280px] text-[13px] leading-[1.5] text-[#555550]">
              {plan.description}
            </p>
          </div>

          {selected ? (
            <span className="rounded-full border border-[#DDD7CC] bg-white/80 px-2 py-1 text-[10px] font-medium text-[#5E5A52]">
              Selected
            </span>
          ) : null}
        </div>

        <div className="mt-11">
          {isPricedPlan && plan.foundingMonthlyUsd !== null ? (
            isAnnual && yearly ? (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-[32px] font-semibold tracking-[-0.04em] text-[#202020]">
                    {money(yearly.yearlyTotal)}
                  </span>
                  <span className="text-[14px] text-[#61615D]">per year</span>
                </div>

                <p className="mt-2 text-[12px] text-[#6D6C67]">
                  {money(yearly.monthlyEquivalent)}/mo equivalent ·{" "}
                  <span className="line-through">{money(yearly.fullYear)}</span>
                </p>
              </>
            ) : (
              <>
                <div className="flex items-baseline gap-2">
                  <span className="text-[32px] font-semibold tracking-[-0.04em] text-[#202020]">
                    {money(plan.foundingMonthlyUsd)}
                  </span>
                  <span className="text-[14px] text-[#61615D]">per month</span>
                </div>

                <p className="mt-2 text-[12px] text-[#6D6C67]">
                  {plan.id === "individual" ? (
                    <>
                      founding price for the first 50 customers · then{" "}
                      <span className="line-through">
                        {plan.regularMonthlyUsd !== null
                          ? money(plan.regularMonthlyUsd)
                          : ""}
                      </span>
                      /mo
                    </>
                  ) : (
                    <>introductory team price</>
                  )}
                </p>
              </>
            )
          ) : (
            <>
              <div className="text-[32px] font-semibold tracking-[-0.04em] text-[#202020]">
                Custom
              </div>

              <p className="mt-2 text-[12px] text-[#6D6C67]">
                based on workspace size and number of seats
              </p>
            </>
          )}
        </div>
      </div>

      <div className="border-y border-[#E8E6E1] px-5 py-4">
        <div className="flex items-center gap-3">
          <SmallToggle
            checked={isAnnual}
            disabled={!isPricedPlan}
            onChange={() =>
              onBillingCycleChange(isAnnual ? "monthly" : "yearly")
            }
          />

          <span className="text-[13px] text-[#5E5D58]">Annual</span>

          {isPricedPlan ? (
            <span className="ml-auto rounded-full bg-[#EBF7EC] px-2 py-0.5 text-[10px] font-semibold text-[#397443]">
              20% off
            </span>
          ) : null}
        </div>
      </div>

      <div className="px-5 pb-5 pt-4">
        <button
          type="button"
          onClick={selected ? onCheckout : onSelect}
          disabled={selected && checkoutLoading}
          className="flex h-10 w-full items-center justify-center rounded-[6px] bg-[#918DEF] text-[13px] font-semibold text-white transition hover:bg-[#6B64F5] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {selected
            ? checkoutLoading
              ? "Opening secure checkout..."
              : "Continue"
            : "Select"}
        </button>
      </div>

      <div className="border-t border-[#E8E6E1] px-5 pb-6 pt-5">
        <p className="text-[13px] font-medium text-[#30302D]">
          {plan.id === "team"
            ? "Everything in Individual, plus:"
            : "Included:"}
        </p>

        <ul className="mt-4 flex flex-col gap-3.5">
          {plan.features.map((feature) => (
            <li
              key={feature}
              className="flex items-start gap-2.5 text-[13px] leading-[1.4] text-[#3F3F3B]"
            >
              <CheckIcon />
              <span>{feature}</span>
            </li>
          ))}
        </ul>
      </div>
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
    stepNumber: 10,
    totalSteps: 10,
    organisationId,
    workspaceId,
  });

  trackMixpanel("Paywall Viewed", {
    organisationId,
    workspaceId,
    plan: nextSignup.selectedPlan,
    billingCycle: nextSignup.billingCycle,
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

      trackMixpanel("Checkout Started", {
        organisationId,
        workspaceId,
        plan: selectedPlan.id,
        billingCycle: signup.billingCycle,
      });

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

  return (
    <PageShell step={9}>
      <div className="w-full">
        <div className="mb-8 flex items-start justify-between gap-6">
          <div>
            <BackButton
              onClick={() =>
                router.push("/signup/create-workspace")
              }
            />

            <h1 className="text-[30px] font-semibold leading-[1.08] tracking-[-0.04em] text-[#202020]">
              Select a Plan
            </h1>

            <p className="mt-3 text-[14px] text-[#4E4D49]">
              Select a plan for your Bantico workspace.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {PLANS.map((plan) => (
            <PlanCard
              key={plan.id}
              plan={plan}
              selected={signup.selectedPlan === plan.id}
              billingCycle={signup.billingCycle}
              checkoutLoading={checkoutLoading}
              onSelect={() => {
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
                  },
                );

                writeUpdate({
                  selectedPlan: plan.id,
                });
              }}
              onCheckout={handleContinue}
              onBillingCycleChange={(cycle) => {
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
                  },
                );

                writeUpdate({
                  billingCycle: cycle,
                });
              }}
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
