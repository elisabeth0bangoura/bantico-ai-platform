"use client";

import React, {
  type FormEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlignHorizontalJustifyStart,
  Globe2,
  Trophy,
} from "lucide-react";

export type BrandType = "own_brand" | "competitor";

export type CreateTrackedBrandInput = {
  type: BrandType;
  displayName: string;
  primaryDomain: string;
  aliases: string[];
  domains: string[];
  trackedNames: string[];
  logoUrl?: string | null;
  mentions?: number;
};

type TrackBrandModalProps = {
  open: boolean;
  initialType?: BrandType;
  creatingBrand?: boolean;
  onClose: () => void;
  onCreate: (brand: CreateTrackedBrandInput) => void | Promise<void>;
};

type TrackBrandWizardStep = "intro" | "type" | "name" | "domain" | "aliases";

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

const CONTENT_VARIANTS = {
  enter: (direction: number) => ({ opacity: 0, x: direction > 0 ? 8 : -8 }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: direction > 0 ? -8 : 8 }),
};

const CONTENT_TRANSITION = { duration: 0.2, ease: MENU_EASE } as const;

const BUTTON_LABEL_VARIANTS = {
  initial: { opacity: 0, y: 2, filter: "blur(2px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -2, filter: "blur(2px)" },
};

const BUTTON_LABEL_TRANSITION = { duration: 0.08, ease: "linear" } as const;

const LAYOUT_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 42,
  mass: 0.75,
} as const;

const CARD_HEIGHT_TRANSITION = {
  duration: 0.28,
  ease: MENU_EASE,
} as const;

const STEP_ORDER: TrackBrandWizardStep[] = [
  "intro",
  "type",
  "name",
  "domain",
  "aliases",
];

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function splitList(value: string) {
  return value
    .split(/[\n,]/g)
    .map((item) => item.trim())
    .filter(Boolean);
}

function WizardPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="inline-flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-[11px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function StepDots({ activeStep }: { activeStep: TrackBrandWizardStep }) {
  const activeIndex = STEP_ORDER.indexOf(activeStep);

  return (
    <div className="flex items-center gap-1.5">
      {STEP_ORDER.map((step, index) => (
        <span
          key={step}
          className={`h-1.5 rounded-full transition-all ${
            activeIndex === index ? "w-5 bg-[#8677FF]" : "w-1.5 bg-black/[0.10]"
          }`}
        />
      ))}
    </div>
  );
}

function CloseIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M4 4L12 12M12 4L4 12"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
      />
    </svg>
  );
}

function PrimaryButton({
  step,
  disabled,
  submitting,
}: {
  step: TrackBrandWizardStep;
  disabled?: boolean;
  submitting?: boolean;
}) {
  return (
    <motion.button
      layout
      type="submit"
      disabled={disabled}
      transition={LAYOUT_TRANSITION}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full bg-[#8677FF] text-white hover:bg-[#7869F3] active:scale-[0.99] px-5 disabled:bg-[#DAD9FC] disabled:text-white disabled:cursor-not-allowed"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={`${step}-${submitting ? "submitting" : "idle"}`}
          variants={BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={BUTTON_LABEL_TRANSITION}
          className="inline-flex items-center gap-2"
        >
          {submitting ? (
            <>Creating…</>
          ) : step === "intro" ? (
            <>
              <svg
                width="16"
                height="16"
                fill="none"
                viewBox="0 0 16 16"
                className="size-4"
              >
                <path
                  d="M8 1V8M8 8V15M8 8H1M8 8H15"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </svg>
              Track brand
            </>
          ) : step === "aliases" ? (
            <>Create brand</>
          ) : (
            <>Continue</>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function SecondaryButton({
  children,
  onClick,
  disabled,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="select-none flex h-11 w-full cursor-pointer items-center justify-center whitespace-nowrap rounded-full bg-zinc-100 px-5 font-medium text-zinc-700 transition-all hover:bg-zinc-200 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      {children}
    </button>
  );
}

const ModalInput = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { className?: string }
>(function ModalInput({ className = "", ...rest }, ref) {
  return (
    <input
      ref={ref}
      {...rest}
      className={`h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] font-medium text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#8677FF] focus:ring-1 focus:ring-[#8677FF] ${className}`}
    />
  );
});

const ModalTextarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement> & { className?: string }
>(function ModalTextarea({ className = "", ...rest }, ref) {
  return (
    <textarea
      ref={ref}
      {...rest}
      className={`min-h-[104px] w-full resize-none rounded-[16px] border border-zinc-200 bg-white px-3.5 py-3 text-[14px] font-medium text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#8677FF] focus:ring-1 focus:ring-[#8677FF] ${className}`}
    />
  );
});

function CheckIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-[#8677FF]"
    >
      <path
        d="M3.5 8.5L6.5 11.5L12.5 4.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronRightIcon() {
  return (
    <svg
      width="16"
      height="16"
      fill="none"
      viewBox="0 0 16 16"
      className="size-4 text-zinc-400"
    >
      <path
        d="M6 12L10 8L6 4"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function BrandTypeIcon({ type }: { type: BrandType }) {
  if (type === "own_brand") {
    return <Trophy size={17} strokeWidth={1.45} className="text-zinc-500" />;
  }

  return <Globe2 size={17} strokeWidth={1.45} className="text-zinc-500" />;
}

function BrandTypeRow({
  type,
  title,
  description,
  selected,
  onClick,
}: {
  type: BrandType;
  title: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-[14px] border bg-white px-3 py-3 text-left transition-colors ${
        selected
          ? "border-[#8677FF]/40 ring-1 ring-[#8677FF]/20"
          : "border-zinc-100 hover:bg-zinc-50"
      }`}
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-zinc-100">
        <BrandTypeIcon type={type} />
      </span>

      <span className="flex min-w-0 flex-1 flex-col">
        <span className="text-sm font-medium text-zinc-950">{title}</span>
        <span className="mt-0.5 text-[12px] leading-[16px] text-zinc-500">
          {description}
        </span>
      </span>

      {selected ? <CheckIcon /> : <ChevronRightIcon />}
    </button>
  );
}

function getStepText(step: TrackBrandWizardStep, brandType: BrandType) {
  if (step === "intro") {
    return {
      title: "Track a key brand",
      description:
        "Add your own brand or a competitor so Bantico can detect who appears in AI answers.",
    };
  }

  if (step === "type") {
    return {
      title: "What are you tracking?",
      description:
        "Choose whether this is your own brand or a competitor Bantico should compare against.",
    };
  }

  if (step === "name") {
    return {
      title: "Name the brand",
      description:
        brandType === "own_brand"
          ? "Add the brand name Bantico should show on cards and reports."
          : "Add the competitor name Bantico should track in AI answers.",
    };
  }

  if (step === "domain") {
    return {
      title: "Add the domain",
      description:
        "Bantico uses this domain for logos, source matching, and AI answer matching.",
    };
  }

  return {
    title: "Add aliases",
    description:
      "Add alternate names, misspellings, product names, or domains Bantico should match.",
  };
}

export default function TrackBrandModal({
  open,
  initialType = "competitor",
  creatingBrand = false,
  onClose,
  onCreate,
}: TrackBrandModalProps) {
  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const domainInputRef = useRef<HTMLInputElement | null>(null);
  const aliasesInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");
  const [wizardStep, setWizardStep] = useState<TrackBrandWizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);

  const [brandType, setBrandType] = useState<BrandType>(initialType);
  const [displayName, setDisplayName] = useState("");
  const [domain, setDomain] = useState("");
  const [aliases, setAliases] = useState("");
  const [wizardError, setWizardError] = useState("");

  const measureModalHeight = useCallback(() => {
    const body = bodyContentRef.current;
    const footer = footerRef.current;

    if (!body || !footer) return;

    const maxHeight =
      typeof window !== "undefined"
        ? Math.max(300, window.innerHeight - 28)
        : 760;

    const nextHeight = Math.min(
      maxHeight,
      Math.max(300, Math.ceil(body.scrollHeight + footer.scrollHeight)),
    );

    setModalHeight((current) => {
      if (typeof current === "number" && Math.abs(current - nextHeight) < 1) {
        return current;
      }

      return nextHeight;
    });
  }, []);

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setBrandType(initialType);
    setDisplayName("");
    setDomain("");
    setAliases("");
    setWizardError("");
    setModalHeight("auto");
  }, [initialType]);

  useEffect(() => {
    if (!open) return;
    resetWizard();
  }, [open, resetWizard]);

  useEffect(() => {
    if (!open) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;

    const timeout = window.setTimeout(() => {
      if (wizardStep === "name") nameInputRef.current?.focus();
      if (wizardStep === "domain") domainInputRef.current?.focus();
      if (wizardStep === "aliases") aliasesInputRef.current?.focus();
    }, 120);

    return () => window.clearTimeout(timeout);
  }, [open, wizardStep]);

  useLayoutEffect(() => {
    if (!open) return;

    const frame = window.requestAnimationFrame(measureModalHeight);
    const body = bodyContentRef.current;
    const footer = footerRef.current;
    const observers: ResizeObserver[] = [];

    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(measureModalHeight);

      if (body) observer.observe(body);
      if (footer) observer.observe(footer);

      observers.push(observer);
    }

    return () => {
      window.cancelAnimationFrame(frame);
      observers.forEach((observer) => observer.disconnect());
    };
  }, [open, wizardStep, wizardError, measureModalHeight]);

  useEffect(() => {
    if (!open) return;

    const timers = [0, 60, 140, 240, 360].map((delay) =>
      window.setTimeout(measureModalHeight, delay),
    );

    window.addEventListener("resize", measureModalHeight);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", measureModalHeight);
    };
  }, [open, wizardStep, wizardError, measureModalHeight]);

  const currentStepIndex = STEP_ORDER.indexOf(wizardStep);
  const canGoBack = currentStepIndex > 0;
  const { title, description } = useMemo(
    () => getStepText(wizardStep, brandType),
    [brandType, wizardStep],
  );

  const canContinue = useMemo(() => {
    if (wizardStep === "name") return displayName.trim().length > 0;
    if (wizardStep === "domain") return normalizeDomain(domain).length > 0;
    return true;
  }, [displayName, domain, wizardStep]);

  function closeModal() {
    if (creatingBrand) return;
    onClose();
  }

  function goToStep(nextStep: TrackBrandWizardStep, direction: number) {
    setWizardError("");
    setWizardDirection(direction);
    setWizardStep(nextStep);
  }

  function goNext() {
    if (wizardStep === "name" && !displayName.trim()) {
      setWizardError("Brand name is required.");
      return;
    }

    if (wizardStep === "domain" && !normalizeDomain(domain)) {
      setWizardError("Domain is required.");
      return;
    }

    const nextStep = STEP_ORDER[currentStepIndex + 1];

    if (nextStep) {
      goToStep(nextStep, 1);
    }
  }

  function goBack() {
    const previousStep = STEP_ORDER[currentStepIndex - 1];

    if (previousStep) {
      goToStep(previousStep, -1);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (wizardStep !== "aliases") {
      goNext();
      return;
    }

    const cleanDisplayName = safeString(displayName);
    const primaryDomain = normalizeDomain(domain);
    const inputAliases = splitList(aliases);
    const domains = Array.from(new Set([primaryDomain].filter(Boolean)));
    const trackedNames = Array.from(
      new Set(
        [cleanDisplayName, ...inputAliases, ...domains]
          .map(safeString)
          .filter(Boolean),
      ),
    );

    if (!cleanDisplayName) {
      goToStep("name", -1);
      setWizardError("Brand name is required.");
      return;
    }

    if (!primaryDomain) {
      goToStep("domain", -1);
      setWizardError("Domain is required.");
      return;
    }

    void onCreate({
      type: brandType,
      displayName: cleanDisplayName,
      primaryDomain,
      aliases: inputAliases,
      domains,
      trackedNames,
    });
  }

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {open ? (
        <motion.div
          key="track-brand-create-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeModal();
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-visible bg-white/18 px-3 py-4 backdrop-blur-[3px] sm:px-4"
        >
          <motion.div
            data-open=""
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="track-brand-title"
            data-slot="dialog-content"
            initial={{
              opacity: 0,
              y: -8,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
              height: modalHeight,
            }}
            exit={{
              opacity: 0,
              y: -6,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={CARD_HEIGHT_TRANSITION}
            style={{ transformOrigin: "center" }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <form
              onSubmit={handleSubmit}
              className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white"
            >
              <button
                type="button"
                onClick={closeModal}
                disabled={creatingBrand}
                className="absolute right-4 top-4 z-10 flex size-8 items-center justify-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-900 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Close"
              >
                <CloseIcon />
              </button>

              <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                <div
                  ref={bodyContentRef}
                  className="flex flex-col items-center gap-2.5 px-5 pt-6 pb-5 text-center sm:px-7 sm:pt-7 sm:pb-6"
                >
                  <AnimatePresence
                    mode="wait"
                    custom={wizardDirection}
                    initial={false}
                    onExitComplete={measureModalHeight}
                  >
                    <motion.div
                      key={`track-brand-step-${wizardStep}`}
                      custom={wizardDirection}
                      variants={CONTENT_VARIANTS}
                      initial="enter"
                      animate="center"
                      exit="exit"
                      transition={CONTENT_TRANSITION}
                      className="flex w-full flex-col items-center gap-2.5"
                    >
                      <div className="h-10 w-12 rounded-full border border-[#DAD9FC] text-[#8677FF] flex items-center justify-center mx-auto">
                        <AlignHorizontalJustifyStart
                          size={19}
                          strokeWidth={1.8}
                        />
                      </div>

                      <WizardPill>Track brand</WizardPill>

                      <h2
                        id="track-brand-title"
                        className="text-xl mt-1 text-center text-[#181924] leading-tight font-medium text-balance"
                      >
                        {title}
                      </h2>

                      <p className="text-[#666666] max-w-xs text-center font-light text-balance">
                        {description}
                      </p>

                      <StepDots activeStep={wizardStep} />

                      <div
                        className={[
                          "flex w-full items-center justify-center",
                          wizardStep === "intro" ? "mt-1 min-h-0" : "mt-3 min-h-[144px]",
                        ].join(" ")}
                      >
                        {wizardStep === "intro" ? null : null}

                        {wizardStep === "type" ? (
                          <div className="w-full space-y-2">
                            <BrandTypeRow
                              type="own_brand"
                              title="Your brand"
                              description="Track your company, product name, aliases, and domains."
                              selected={brandType === "own_brand"}
                              onClick={() => setBrandType("own_brand")}
                            />

                            <BrandTypeRow
                              type="competitor"
                              title="Competitor"
                              description="Track another brand so Bantico can measure gaps and wins."
                              selected={brandType === "competitor"}
                              onClick={() => setBrandType("competitor")}
                            />
                          </div>
                        ) : null}

                        {wizardStep === "name" ? (
                          <ModalInput
                            ref={nameInputRef}
                            placeholder={
                              brandType === "own_brand" ? "Bantico" : "Peec AI"
                            }
                            value={displayName}
                            onChange={(event) => {
                              setDisplayName(event.target.value);
                              setWizardError("");
                            }}
                          />
                        ) : null}

                        {wizardStep === "domain" ? (
                          <ModalInput
                            ref={domainInputRef}
                            placeholder={
                              brandType === "own_brand"
                                ? "bantico.com"
                                : "peec.ai"
                            }
                            value={domain}
                            onChange={(event) => {
                              setDomain(event.target.value);
                              setWizardError("");
                            }}
                          />
                        ) : null}

                        {wizardStep === "aliases" ? (
                          <ModalTextarea
                            ref={aliasesInputRef}
                            placeholder={
                              brandType === "own_brand"
                                ? "Bantico AI\nbantico.com"
                                : "Peec\nPeec AI\npeec.ai"
                            }
                            value={aliases}
                            onChange={(event) => {
                              setAliases(event.target.value);
                              setWizardError("");
                            }}
                          />
                        ) : null}
                      </div>
                    </motion.div>
                  </AnimatePresence>

                  {wizardError ? (
                    <div className="flex w-full items-center justify-center rounded-[14px] bg-[#FFF1EC] px-3 py-2 text-center text-[12px] font-medium text-[#FF2F00]">
                      {wizardError}
                    </div>
                  ) : null}
                </div>
              </div>

              <div
                ref={footerRef}
                className="flex w-full gap-2 border-t border-zinc-100 bg-white px-5 pb-5 pt-4 sm:px-7 sm:pb-6"
              >
                {canGoBack ? (
                  <div className="w-[96px] shrink-0">
                    <SecondaryButton onClick={goBack} disabled={creatingBrand}>
                      Back
                    </SecondaryButton>
                  </div>
                ) : null}

                <PrimaryButton
                  step={wizardStep}
                  submitting={creatingBrand}
                  disabled={creatingBrand || !canContinue}
                />
              </div>
            </form>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}
