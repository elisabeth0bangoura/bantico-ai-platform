


"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type StepId = "usage" | "source" | "finish";
type UsageValue = "individual" | "organisation" | "";

type Step = {
  id: StepId;
  title: string;
  description: string;
};

const STEPS: Step[] = [
  {
    id: "usage",
    title: "How will you use Bantico?",
    description: "This helps us set up your workspace correctly from the start.",
  },
  {
    id: "source",
    title: "How did you hear about us?",
    description: "Optional, this helps us understand where people find Bantico.",
  },
  {
    id: "finish",
    title: "Almost done",
    description: "Add a few details so we can prepare your Bantico workspace.",
  },
];

const SOURCE_OPTIONS = [
  "YouTube",
  "Instagram",
  "Reddit",
  "X / Twitter",
  "LinkedIn",
  "TikTok",
  "Google Search",
  "Friend / Colleague",
  "Blog / Article",
  "Podcast",
  "Email",
];

export default function OnboardingPage() {
  const router = useRouter();

  const [activeStep, setActiveStep] = useState(0);
  const [usage, setUsage] = useState<UsageValue>("");
  const [source, setSource] = useState("");
  const [businessName, setBusinessName] = useState("");
  const [website, setWebsite] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const step = STEPS[activeStep];
  const progress = ((activeStep + 1) / STEPS.length) * 100;

  const canContinue = useMemo(() => {
    if (step.id === "usage") return Boolean(usage);
    if (step.id === "source") return true;
    return businessName.trim().length > 1;
  }, [businessName, step.id, usage]);

  function goBack() {
    if (activeStep === 0) {
      router.back();
      return;
    }

    setActiveStep((current) => current - 1);
  }

  async function handleContinue() {
    if (!canContinue || submitting) return;

    if (activeStep < STEPS.length - 1) {
      setActiveStep((current) => current + 1);
      return;
    }

    setSubmitting(true);

    try {
      // Replace this with your onboarding API/database call.
      window.localStorage.setItem(
        "bantico:onboarding",
        JSON.stringify({
          usage,
          source: source || null,
          businessName: businessName.trim(),
          website: website.trim(),
        }),
      );

      router.push("/dashboard");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen bg-white font-sans text-[#161616]">
      <div className="fixed inset-x-0 top-0 z-50 h-1 bg-[#eef0f3]">
        <div
          className="h-full bg-[#8677ff] transition-[width] duration-500 ease-out"
          style={{ width: `${progress}%` }}
        />
      </div>

      <header className="flex h-[74px] items-center px-5 sm:px-8">
        <button
          type="button"
          onClick={() => router.push("/")}
          aria-label="Go to Bantico home"
          className="inline-flex items-center gap-2.5"
        >
          <img
            src="/Bantico_logo.svg"
            alt=""
            className="h-7 w-7 object-contain"
            draggable={false}
          />
          <span className="text-[20px] font-bold tracking-[-0.04em] text-[#181818]">
            Bantico
          </span>
        </button>
      </header>

      <section className="mx-auto w-full max-w-[560px] px-6 pb-20 pt-[72px] sm:pt-[86px]">
        <div key={step.id} className="animate-[clayStepIn_260ms_ease-out]">
          <div className="mb-5 flex h-10 w-10 items-center justify-center">
            <img
              src="/Bantico_logo.svg"
              alt=""
              className="h-9 w-9 object-contain"
              draggable={false}
            />
          </div>

          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={goBack}
              aria-label="Go back"
              className="mt-[7px] flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#272727] transition hover:bg-[#f2f3f5]"
            >
              <svg
                viewBox="0 0 20 20"
                className="h-[15px] w-[15px]"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M12.75 4.75 7.5 10l5.25 5.25"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </button>

            <div className="min-w-0 flex-1">
              <h1 className="text-[31px] font-[750] leading-[1.16] tracking-[-0.045em] text-[#171717]">
                {step.title}
              </h1>

              <p className="mt-2 max-w-[520px] text-[15px] leading-[1.45] text-[#7b818c]">
                {step.description}
              </p>
            </div>
          </div>

          <div className="ml-9 mt-8">
            {step.id === "usage" ? (
              <UsageChoices value={usage} onChange={setUsage} />
            ) : null}

            {step.id === "source" ? (
              <SourceChoices
                options={SOURCE_OPTIONS}
                value={source}
                onChange={setSource}
              />
            ) : null}

            {step.id === "finish" ? (
              <BusinessFields
                businessName={businessName}
                website={website}
                onBusinessNameChange={setBusinessName}
                onWebsiteChange={setWebsite}
                onEnter={() => void handleContinue()}
              />
            ) : null}

            <div className="mt-12 flex items-center gap-4">
              <button
                type="button"
                onClick={() => void handleContinue()}
                disabled={!canContinue || submitting}
                className="flex h-[46px] items-center justify-center rounded-[5px] bg-[#8677ff] px-5 text-[15px] font-semibold text-white shadow-[0_1px_1px_rgba(0,0,0,0.06)] transition hover:bg-[#7565f1] active:translate-y-px disabled:cursor-not-allowed disabled:bg-[#b9b2ff]"
              >
                {submitting
                  ? "Finishing..."
                  : activeStep === STEPS.length - 1
                    ? "Finish setup"
                    : "Continue"}
              </button>

              {step.id === "source" ? (
                <button
                  type="button"
                  onClick={() => {
                    setSource("");
                    setActiveStep((current) => current + 1);
                  }}
                  className="text-[14px] font-medium text-[#8a909a] transition hover:text-[#52565d]"
                >
                  Skip →
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </section>

      <style jsx global>{`
        html,
        body {
          min-height: 100%;
          margin: 0;
          background: #ffffff;
        }

        *,
        *::before,
        *::after {
          box-sizing: border-box;
        }

        @keyframes clayStepIn {
          from {
            opacity: 0;
            transform: translateY(7px);
          }

          to {
            opacity: 1;
            transform: translateY(0);
          }
        }
      `}</style>
    </main>
  );
}

function UsageChoices({
  value,
  onChange,
}: {
  value: UsageValue;
  onChange: (value: UsageValue) => void;
}) {
  const options: Array<{
    value: Exclude<UsageValue, "">;
    title: string;
    description: string;
    icon: "person" | "briefcase";
  }> = [
    {
      value: "individual",
      title: "Individual",
      description: "Find and contact clients for your own freelance business.",
      icon: "person",
    },
    {
      value: "organisation",
      title: "Organisation",
      description: "Agency or company, share prospects and outreach with your team.",
      icon: "briefcase",
    },
  ];

  return (
    <div className="max-w-[500px] space-y-3">
      {options.map((option) => {
        const selected = value === option.value;

        return (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={selected}
            className={`flex w-full items-center gap-4 rounded-[7px] border px-4 py-4 text-left shadow-none transition ${
              selected
                ? "border-[#8677ff] bg-[#fff]"
                : "border-[#e1e3e7] bg-white hover:border-[#cdd0d6] hover:bg-[#fcfcfc]"
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[7px] bg-[#f3f4f7] text-[#7c828d]">
              {option.icon === "person" ? <PersonIcon /> : <BriefcaseIcon />}
            </span>

            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-[#23262b]">
                {option.title}
              </span>
              <span className="mt-0.5 block text-[13px] leading-[1.45] text-[#727985]">
                {option.description}
              </span>
            </span>

            <span
              className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 transition ${
                selected
                  ? "border-[#8677ff] bg-[#8677ff]"
                  : "border-[#ccd1d9] bg-white"
              }`}
            >
              {selected ? <span className="h-1.5 w-1.5 rounded-full bg-white" /> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function SourceChoices({
  options,
  value,
  onChange,
}: {
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex max-w-[510px] flex-wrap gap-2.5">
      {options.map((option) => {
        const selected = value === option;

        return (
          <button
            key={option}
            type="button"
            onClick={() => onChange(selected ? "" : option)}
            aria-pressed={selected}
            className={
              selected
                ? "min-h-[38px] rounded-[5px] border border-[#8677ff] bg-[#fff] px-4 py-2 text-[14px] font-medium text-[#5144c8] shadow-[0_0_0_1px_rgba(134,119,255,0.12)] transition"
                : "min-h-[38px] rounded-[5px] border border-[#dfe2e6] bg-white px-4 py-2 text-[14px] font-medium text-[#2f3338] shadow-[0_1px_1px_rgba(0,0,0,0.03)] transition hover:border-[#c9cdd3] hover:bg-[#fafafa]"
            }
          >
            {option}
          </button>
        );
      })}
    </div>
  );
}

function BusinessFields({
  businessName,
  website,
  onBusinessNameChange,
  onWebsiteChange,
  onEnter,
}: {
  businessName: string;
  website: string;
  onBusinessNameChange: (value: string) => void;
  onWebsiteChange: (value: string) => void;
  onEnter: () => void;
}) {
  return (
    <div className="max-w-[420px] space-y-5">
      <label className="block">
        <span className="mb-2 block text-[13px] font-semibold text-[#30343a]">
          Business name
        </span>
        <input
          autoFocus
          value={businessName}
          onChange={(event) => onBusinessNameChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onEnter();
          }}
          placeholder="Your business"
          className="h-[42px] w-full rounded-[5px] border border-[#dfe2e6] bg-white px-3.5 text-[14px] text-[#202226] outline-none transition placeholder:text-[#a3a8b0] hover:border-[#c9cdd3] focus:border-[#8677ff] focus:ring-2 focus:ring-[#8677ff]/15"
        />
      </label>

      <label className="block">
        <span className="mb-2 block text-[13px] font-semibold text-[#30343a]">
          Website <span className="font-normal text-[#9aa0a8]">(optional)</span>
        </span>
        <input
          value={website}
          onChange={(event) => onWebsiteChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") onEnter();
          }}
          inputMode="url"
          placeholder="https://example.com"
          className="h-[42px] w-full rounded-[5px] border border-[#dfe2e6] bg-white px-3.5 text-[14px] text-[#202226] outline-none transition placeholder:text-[#a3a8b0] hover:border-[#c9cdd3] focus:border-[#8677ff] focus:ring-2 focus:ring-[#8677ff]/15"
        />
      </label>
    </div>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
      <path
        d="M12 12a3.25 3.25 0 1 0 0-6.5A3.25 3.25 0 0 0 12 12Zm-6 6.25c.7-3.08 2.72-4.75 6-4.75s5.3 1.67 6 4.75"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BriefcaseIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-[19px] w-[19px]" fill="none" aria-hidden="true">
      <path
        d="M8.5 7V5.75A1.75 1.75 0 0 1 10.25 4h3.5a1.75 1.75 0 0 1 1.75 1.75V7m-9.25 0h11.5A2.25 2.25 0 0 1 20 9.25v7.5A2.25 2.25 0 0 1 17.75 19H6.25A2.25 2.25 0 0 1 4 16.75v-7.5A2.25 2.25 0 0 1 6.25 7Zm-2.25 4.5c2.95 1.42 5.62 2.13 8 2.13s5.05-.71 8-2.13"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}