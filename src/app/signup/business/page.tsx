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
import { ChevronDown } from "lucide-react";
import { CircleFlag } from "react-circle-flags";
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
  companyWebsite: string;
  country: string;
  employeeCount: string;
  heardAbout: string;
  currentCrm: string;
  otherGtmTools: string;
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

type CountryOption = {
  name: string;
  code: string;
};

const COUNTRIES_API_URL =
  "https://countriesnow.space/api/v0.1/countries/iso";

const EMPLOYEE_COUNT_OPTIONS = [
  "1",
  "2-3",
  "4-10",
  "11-25",
  "26-50",
  "51-100",
  "101-250",
  "251-500",
  "501-1000",
  "1000+",
] as const;

const HEARD_ABOUT_OPTIONS = [
  "X (Twitter)",
  "LinkedIn",
  "Reddit",
  "Google",
  "YouTube",
  "Friend or colleague",
  "Podcast",
  "Newsletter",
  "Other",
] as const;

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
    companyWebsite: "",
    country: "United States",
    employeeCount: "4-10",
    heardAbout: "X (Twitter)",
    currentCrm: "",
    otherGtmTools: "",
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

function businessNameFromWebsite(
  value: string,
) {
  try {
    const normalized =
      /^https?:\/\//i.test(value)
        ? value
        : `https://${value}`;

    const hostname =
      new URL(normalized).hostname
        .replace(/^www\./i, "");

    const firstPart =
      hostname.split(".")[0] || "";

    return firstPart
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) =>
        letter.toUpperCase(),
      )
      .trim();
  } catch {
    return "";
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
  children,
}: {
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
      <div className="absolute inset-x-0 top-0 z-50">
        <ProgressLine step={2} />
      </div>

      <div className="absolute top-[3px] z-40 flex h-[40px] w-full items-center justify-between px-[14px] text-[#9A9BA0]">
        <div className="flex flex-1 items-center justify-start">
          <span className="flex h-5 w-5 items-center justify-center">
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



function CountryDropdown({
  value,
  options,
  loading,
  onChange,
}: {
  value: string;
  options: CountryOption[];
  loading: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] =
    useState(false);

  const [
    searchQuery,
    setSearchQuery,
  ] = useState("");

  const rootRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  const searchInputRef =
    useRef<HTMLInputElement | null>(
      null,
    );

  const selectedCountry =
    options.find(
      (country) =>
        country.name === value,
    ) || null;

  const filteredCountries =
    options.filter(
      (country) =>
        country.name
          .toLowerCase()
          .includes(
            searchQuery
              .trim()
              .toLowerCase(),
          ),
    );

  useEffect(() => {
    if (!open) {
      setSearchQuery("");
      return;
    }

    const frame =
      window.requestAnimationFrame(
        () => {
          searchInputRef.current?.focus();
        },
      );

    return () =>
      window.cancelAnimationFrame(
        frame,
      );
  }, [open]);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(
      event: MouseEvent,
    ) {
      if (
        rootRef.current &&
        !rootRef.current.contains(
          event.target as Node,
        )
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(
      event: KeyboardEvent,
    ) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener(
      "mousedown",
      handlePointerDown,
    );
    document.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointerDown,
      );
      document.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
    >
      <button
        type="button"
        role="combobox"
        aria-label="Country"
        aria-expanded={open}
        disabled={loading}
        onClick={() =>
          setOpen(
            (current) => !current,
          )
        }
        className="flex h-[40px] w-full items-center justify-between rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-left text-[14px] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5] disabled:cursor-wait disabled:opacity-60"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          {selectedCountry?.code ? (
            <CircleFlag
              countryCode={
                selectedCountry.code.toLowerCase()
              }
              height={18}
              width={18}
              className="h-[18px] w-[18px] shrink-0"
            />
          ) : null}

          <span className="min-w-0 truncate">
            {loading
              ? "Loading countries..."
              : value}
          </span>
        </span>

        <ChevronDown
          className={`h-[16px] w-[16px] shrink-0 text-[#A7A8AD] transition-transform ${
            open
              ? "rotate-180"
              : ""
          }`}
        />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-md border border-black/[0.08] bg-white shadow-[0_12px_32px_rgba(0,0,0,0.12)]">
          <div className="border-b border-black/[0.06] p-2">
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(event) =>
                setSearchQuery(
                  event.target.value,
                )
              }
              onKeyDown={(event) => {
                if (
                  event.key ===
                  "Escape"
                ) {
                  setOpen(false);
                }
              }}
              placeholder="Search country..."
              aria-label="Search country"
              className="h-[36px] w-full rounded-md border border-[#D8D9DC] bg-transparent px-3 text-[13px] text-[#2E2F33] outline-none transition placeholder:text-[#A7A8AD] hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
            />
          </div>

          <div className="max-h-[240px] overflow-y-auto py-1">
            {filteredCountries.length ? (
              filteredCountries.map(
                (country) => (
                  <button
                    key={
                      `${country.code}-${country.name}`
                    }
                    type="button"
                    onClick={() => {
                      onChange(
                        country.name,
                      );
                      setSearchQuery(
                        "",
                      );
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 px-[14px] py-[9px] text-left text-[14px] transition hover:bg-[#F5F5F5] ${
                      value ===
                      country.name
                        ? "bg-[#F5F5F5] font-[500] text-[#292A2F]"
                        : "text-[#4F5056]"
                    }`}
                  >
                    <CircleFlag
                      countryCode={
                        country.code.toLowerCase()
                      }
                      height={18}
                      width={18}
                      className="h-[18px] w-[18px] shrink-0"
                    />

                    <span className="min-w-0 truncate">
                      {country.name}
                    </span>
                  </button>
                ),
              )
            ) : (
              <div className="px-[14px] py-3 text-[13px] text-[#8B8D92]">
                No country found
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}


function CardDropdown({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: string;
  options: readonly string[];
  onChange: (value: string) => void;
  ariaLabel: string;
}) {
  const [open, setOpen] =
    useState(false);

  const rootRef =
    useRef<HTMLDivElement | null>(
      null,
    );

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(
      event: MouseEvent,
    ) {
      if (
        rootRef.current &&
        !rootRef.current.contains(
          event.target as Node,
        )
      ) {
        setOpen(false);
      }
    }

    function handleKeyDown(
      event: KeyboardEvent,
    ) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener(
      "mousedown",
      handlePointerDown,
    );
    document.addEventListener(
      "keydown",
      handleKeyDown,
    );

    return () => {
      document.removeEventListener(
        "mousedown",
        handlePointerDown,
      );
      document.removeEventListener(
        "keydown",
        handleKeyDown,
      );
    };
  }, [open]);

  return (
    <div
      ref={rootRef}
      className="relative"
    >
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() =>
          setOpen(
            (current) => !current,
          )
        }
        className="flex h-[40px] w-full items-center justify-between rounded-[7px] border border-[#D8D9DC] bg-transparent px-3 text-left text-[14px] text-[#2E2F33] outline-none transition hover:border-[#BFC0C5] focus:border-[#AEB0B5]"
      >
        <span className="min-w-0 truncate">
          {value}
        </span>

        <ChevronDown
          className={`h-[16px] w-[16px] shrink-0 text-[#A7A8AD] transition-transform ${
            open
              ? "rotate-180"
              : ""
          }`}
        />
      </button>

      {open ? (
        <div className="absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-[260px] overflow-y-auto rounded-md border border-black/[0.08] bg-white py-1 shadow-[0_12px_32px_rgba(0,0,0,0.12)]">
          {options.map(
            (option) => (
              <button
                key={option}
                type="button"
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className={`flex w-full items-center px-[14px] py-[9px] text-left text-[14px] transition hover:bg-[#F5F5F5] ${
                  value === option
                    ? "bg-[#F5F5F5] font-[500] text-[#292A2F]"
                    : "text-[#4F5056]"
                }`}
              >
                {option}
              </button>
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

export default function BusinessPage() {
  const router = useRouter();
  const [signup, setSignup] =
    useState<SignupState>(
      createEmptySignupState,
    );

  const [
    countries,
    setCountries,
  ] = useState<CountryOption[]>([]);

  const [
    countriesLoading,
    setCountriesLoading,
  ] = useState(true);

  const businessStepViewedRef =
    useRef(false);

  const savingRef =
    useRef(false);

  useEffect(() => {
    setSignup(readSignupDraft());

    if (
      !businessStepViewedRef.current
    ) {
      businessStepViewedRef.current =
        true;

      trackMixpanel(
        "Onboarding Step Viewed",
        {
          step:
            "business",
          stepNumber: 2,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
        },
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void (async () => {
      setCountriesLoading(true);

      try {
        const response =
          await fetch(
            COUNTRIES_API_URL,
            {
              method: "GET",
              headers: {
                Accept:
                  "application/json",
              },
            },
          );

        if (!response.ok) {
          throw new Error(
            `Countries API returned ${response.status}`,
          );
        }

        const result =
          await response.json();

        const rawCountries =
          Array.isArray(
            result?.data,
          )
            ? result.data
            : [];

        const nextCountries =
          rawCountries
            .map(
              (
                item: {
                  name?: unknown;
                  Iso2?: unknown;
                  iso2?: unknown;
                },
              ) => ({
                name:
                  String(
                    item?.name || "",
                  ).trim(),
                code:
                  String(
                    item?.Iso2 ||
                      item?.iso2 ||
                      "",
                  )
                    .trim()
                    .toUpperCase(),
              }),
            )
            .filter(
              (
                country: CountryOption,
              ) =>
                country.name &&
                /^[A-Z]{2}$/.test(
                  country.code,
                ),
            )
            .sort(
              (
                a: CountryOption,
                b: CountryOption,
              ) =>
                a.name.localeCompare(
                  b.name,
                ),
            );

        if (
          !cancelled &&
          nextCountries.length
        ) {
          setCountries(
            nextCountries,
          );
        }
      } catch (error) {
        console.error(
          "Failed to load countries:",
          error,
        );

        if (!cancelled) {
          setCountries([
            {
              name:
                signup.country ||
                "United States",
              code:
                signup.country ===
                "Germany"
                  ? "DE"
                  : "US",
            },
          ]);
        }
      } finally {
        if (!cancelled) {
          setCountriesLoading(
            false,
          );
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  function updateSignup(
    patch: Partial<SignupState>,
  ) {
    setSignup((current) => {
      const next = {
        ...current,
        ...patch,
      };
      writeSignupDraft(next);
      return next;
    });
  }

  async function saveBusinessAndContinue() {
    const companyWebsite =
      signup.companyWebsite.trim();

    const businessName =
      signup.businessName.trim() ||
      businessNameFromWebsite(
        companyWebsite,
      );

    if (
      !signup.country.trim() ||
      !signup.employeeCount.trim() ||
      !signup.heardAbout.trim() ||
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
        "Your Organisation or Workspace could not be found. Please go back and complete your owner profile again.",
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

      const batch =
        writeBatch(db);

      batch.set(
        organisationRef,
        {
          ...(businessName
            ? {
                name:
                  businessName,
                businessName,
              }
            : {}),
          ...(companyWebsite
            ? {
                companyWebsite,
              }
            : {}),
          country:
            signup.country,
          employeeCount:
            signup.employeeCount,
          heardAbout:
            signup.heardAbout,
          currentCrm:
            signup.currentCrm.trim(),
          otherGtmTools:
            signup.otherGtmTools.trim(),
          ownerUid:
            currentUser.uid,
          organisationId,
          status:
            "onboarding",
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
          ...(businessName
            ? {
                name:
                  businessName,
                businessName,
              }
            : {}),
          ...(companyWebsite
            ? {
                companyWebsite,
              }
            : {}),
          country:
            signup.country,
          employeeCount:
            signup.employeeCount,
          heardAbout:
            signup.heardAbout,
          currentCrm:
            signup.currentCrm.trim(),
          otherGtmTools:
            signup.otherGtmTools.trim(),
          ownerUid:
            currentUser.uid,
          organisationId,
          workspaceId,
          status:
            "onboarding",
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
        businessName,
        companyWebsite,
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
        businessName,
        companyWebsite,
        country:
          signup.country,
        employeeCount:
          signup.employeeCount,
        heardAbout:
          signup.heardAbout,
        currentCrm:
          signup.currentCrm.trim(),
        otherGtmTools:
          signup.otherGtmTools.trim(),
        organisationId,
        workspaceId,
        onboardingStep:
          "business",
        onboardingStepNumber:
          2,
      });

      trackMixpanel(
        "Onboarding Step Completed",
        {
          step:
            "business",
          stepNumber: 2,
          totalSteps: 10,
          funnel:
            "signup_paid_activation",
          businessName,
          companyWebsite,
          country:
            signup.country,
          employeeCount:
            signup.employeeCount,
          heardAbout:
            signup.heardAbout,
          currentCrm:
            signup.currentCrm.trim(),
          otherGtmTools:
            signup.otherGtmTools.trim(),
          organisationId,
          workspaceId,
        },
      );

      router.push(
        "/signup/offering",
      );
    } catch (error) {
      console.error(
        "Failed to save business:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not save your business. Please try again.",
      );
    } finally {
      savingRef.current =
        false;
    }
  }

  const canContinue =
    signup.country.trim().length > 0 &&
    signup.employeeCount.trim().length > 0 &&
    signup.heardAbout.trim().length > 0 &&
    !savingRef.current;


  return (
    <PageShell>
      <div className="w-full max-w-[440px]">
        <h1 className="mb-6 text-[21px] font-[500] leading-[1.25] tracking-[-0.025em] text-[#242529]">
          Tell us about your company
        </h1>

        <form
          className="flex flex-col gap-[14px]"
          onSubmit={(event) => {
            event.preventDefault();
            void saveBusinessAndContinue();
          }}
        >
        
          <label className="block">
            <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
              Country
            </span>

            <CountryDropdown
              value={signup.country}
              options={countries}
              loading={
                countriesLoading
              }
              onChange={(value) =>
                updateSignup({
                  country: value,
                })
              }
            />
          </label>

          <label className="block">
            <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
              Employee count
            </span>

            <CardDropdown
              value={signup.employeeCount}
              options={EMPLOYEE_COUNT_OPTIONS}
              ariaLabel="Employee count"
              onChange={(value) =>
                updateSignup({
                  employeeCount: value,
                })
              }
            />
          </label>

          <label className="block">
            <span className="mb-[7px] block text-[14px] font-[450] text-[#66676C]">
              How did you hear about us?
            </span>

            <CardDropdown
              value={signup.heardAbout}
              options={HEARD_ABOUT_OPTIONS}
              ariaLabel="How did you hear about us?"
              onChange={(value) =>
                updateSignup({
                  heardAbout: value,
                })
              }
            />
          </label>

       
       

       

          <button
            type="submit"
            disabled={
              !canContinue
            }
            className="mt-[6px] flex h-[40px] w-full items-center justify-center rounded-[7px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] disabled:cursor-not-allowed disabled:border-[#D1D2D5] disabled:bg-[#E7E7E9] disabled:text-[#9A9BA0] disabled:shadow-none"
          >
            Continue
          </button>
        </form>
      </div>
    </PageShell>
  );
}