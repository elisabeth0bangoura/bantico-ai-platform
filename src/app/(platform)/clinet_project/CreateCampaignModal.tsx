"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlignHorizontalJustifyStart,
  AlertCircle,
  Check,
  Plus,
  Search,
  X,
} from "lucide-react";
import type { DocumentData } from "firebase/firestore";

export type ProjectStatus = "active" | "waiting" | "completed" | "paused";

export type ClientOption = {
  id: string;
  clientId: string;
  name: string;
  companyName: string;
  source: string;
  sourceDomain: string;
  raw: DocumentData;

  companyDomain?: string;
  logoDomain?: string;
  companyLogoDomain?: string;
  website?: string;
  domain?: string;
};

export type CreateProjectPayload = {
  projectName: string;
  description: string;
  client: ClientOption;
  amount: string;
  interval: "one_time" | "month" | "week";
  status: ProjectStatus;
};

type ProjectWizardStep = "intro" | "client" | "project" | "description";

type CreateProjectModalProps = {
  open: boolean;
  clients: ClientOption[];
  saving: boolean;
  onClose: () => void;
  onCreate: (data: CreateProjectPayload) => Promise<void>;
};

const PROJECT_MODAL_BRAND = "#4F3BF4";
const PROJECT_MODAL_BRAND_HOVER = "#4331D6";
const PROJECT_MODAL_BRAND_DISABLED = "#D8D3FF";
const PROJECT_MODAL_BRAND_SOFT = "#E7E4FF";

const PROJECT_MODAL_EASE = [0.22, 1, 0.36, 1] as const;

const PROJECT_CONTENT_VARIANTS = {
  enter: (direction: number) => ({
    opacity: 0,
    x: direction > 0 ? 8 : -8,
  }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({
    opacity: 0,
    x: direction > 0 ? -8 : 8,
  }),
};

const PROJECT_CONTENT_TRANSITION = {
  duration: 0.2,
  ease: PROJECT_MODAL_EASE,
} as const;

const PROJECT_BUTTON_LABEL_VARIANTS = {
  initial: { opacity: 0, y: 2, filter: "blur(2px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -2, filter: "blur(2px)" },
};

const PROJECT_BUTTON_LABEL_TRANSITION = {
  duration: 0.08,
  ease: "linear",
} as const;

const PROJECT_LAYOUT_TRANSITION = {
  type: "spring",
  stiffness: 520,
  damping: 42,
  mass: 0.75,
} as const;

const PROJECT_CARD_HEIGHT_TRANSITION = {
  duration: 0.28,
  ease: PROJECT_MODAL_EASE,
} as const;

const BRANDFETCH_KEY =
  process.env.NEXT_PUBLIC_BRANDFETCH_KEY || "1idHhyM4UatCQKFblcg";

function cleanText(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";

  const clean = value.trim();

  if (!clean) return "";
  if (clean === "null" || clean === "undefined") return "";
  if (clean === "[object Object]") return "";

  return clean;
}

function cleanDomain(value: unknown): string {
  const raw = cleanText(value);

  if (!raw) return "";

  const clean = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split("?")[0]
    .split("#")[0]
    .trim();

  if (!clean) return "";
  if (clean === "localhost") return "";
  if (!clean.includes(".")) return "";
  if (clean.includes(" ")) return "";

  return clean;
}

function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/400/h/400/icon?c=${BRANDFETCH_KEY}`;
}

function googleFaviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${domain}&sz=128`;
}

function getRawString(raw: DocumentData | undefined, ...keys: string[]) {
  if (!raw) return "";

  for (const key of keys) {
    const value = cleanText(raw[key]);

    if (value) return value;
  }

  return "";
}

function cleanCompanyNameForDomain(companyName = "") {
  return companyName
    .toLowerCase()
    .replace(
      /\s+(inc|llc|ltd|gmbh|co|corp|corporation|company|group|agency|ug|limited)\.?\s*$/i,
      "",
    )
    .trim();
}

function guessCompanyDomains(companyName = ""): string[] {
  const cleanName = cleanCompanyNameForDomain(companyName);
  const compactName = cleanName.replace(/[^a-z0-9]/g, "");

  if (!compactName) return [];

  const domains: string[] = [];

  const addDomain = (domain: string) => {
    const clean = cleanDomain(domain);

    if (clean && !domains.includes(clean)) {
      domains.push(clean);
    }
  };

  if (/\bai\b/i.test(cleanName)) {
    const withoutAi = cleanName.replace(/\bai\b/gi, "").trim();
    const compactWithoutAi = withoutAi.replace(/[^a-z0-9]/g, "");

    if (compactWithoutAi) {
      addDomain(`${compactWithoutAi}.ai`);
      addDomain(`${compactWithoutAi}.com`);
    }
  }

  addDomain(`${compactName}.com`);
  addDomain(`${compactName}.io`);
  addDomain(`${compactName}.ai`);

  return domains;
}

function getClientLogoDomains(client: ClientOption): string[] {
  const raw = client.raw || {};
  const domains: string[] = [];

  const addDomain = (value: unknown) => {
    const domain = cleanDomain(value);

    if (domain && !domains.includes(domain)) {
      domains.push(domain);
    }
  };

  addDomain(client.companyLogoDomain);
  addDomain(client.companyDomain);
  addDomain(client.logoDomain);
  addDomain(client.domain);
  addDomain(client.website);

  addDomain(
    getRawString(
      raw,
      "companyLogoDomain",
      "clientLogoDomain",
      "brandLogoDomain",
      "logoDomainForCompany",
      "companyDomain",
      "domain",
      "websiteDomain",
      "website",
      "companyWebsite",
      "url",
      "companyUrl",
      "homepage",
    ),
  );

  const rawCompany = raw.company;

  if (rawCompany && typeof rawCompany === "object") {
    const companyRecord = rawCompany as Record<string, unknown>;

    addDomain(companyRecord.logoDomain);
    addDomain(companyRecord.companyLogoDomain);
    addDomain(companyRecord.domain);
    addDomain(companyRecord.website);
    addDomain(companyRecord.url);
  }

  const companyName =
    client.companyName ||
    getRawString(raw, "companyName", "businessName", "organization", "company");

  guessCompanyDomains(companyName).forEach(addDomain);

  return domains;
}

function WizardPill({ children }: { children: React.ReactNode }) {
  return (
    <div className="inline-flex h-6 items-center rounded-full bg-zinc-100 px-2.5 text-[11px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="mb-2 text-left text-[12px] font-medium text-zinc-500">
      {children}
    </div>
  );
}

function ModalInput(
  props: React.InputHTMLAttributes<HTMLInputElement> & { className?: string },
) {
  const { className = "", ...rest } = props;

  return (
    <input
      {...rest}
      className={`h-10 w-full rounded-[16px] border border-zinc-200 bg-white px-3.5 text-[14px] text-zinc-900 outline-none transition focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4] ${className}`}
    />
  );
}

function SecondaryButton({
  children,
  onClick,
}: {
  children: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 w-full bg-zinc-100 text-zinc-700 hover:bg-zinc-200 active:scale-99 px-5"
    >
      {children}
    </button>
  );
}

function ProjectPrimaryButton({
  step,
  disabled,
  submitting,
  onClick,
}: {
  step: ProjectWizardStep;
  disabled?: boolean;
  submitting?: boolean;
  onClick?: () => void;
}) {
  return (
    <motion.button
      layout
      type="button"
      onClick={onClick}
      disabled={disabled}
      transition={PROJECT_LAYOUT_TRANSITION}
      style={{
        backgroundColor: disabled
          ? PROJECT_MODAL_BRAND_DISABLED
          : PROJECT_MODAL_BRAND,
      }}
      onMouseEnter={(event) => {
        if (!disabled) {
          event.currentTarget.style.backgroundColor = PROJECT_MODAL_BRAND_HOVER;
        }
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.backgroundColor = disabled
          ? PROJECT_MODAL_BRAND_DISABLED
          : PROJECT_MODAL_BRAND;
      }}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full text-white active:scale-99 px-5 disabled:text-white disabled:cursor-not-allowed"
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.span
          key={`${step}-${submitting ? "submitting" : "idle"}`}
          variants={PROJECT_BUTTON_LABEL_VARIANTS}
          initial="initial"
          animate="animate"
          exit="exit"
          transition={PROJECT_BUTTON_LABEL_TRANSITION}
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
              Create project
            </>
          ) : step === "description" ? (
            <>Create project</>
          ) : (
            <>Continue</>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

function ClientLogo({
  client,
  size = 24,
}: {
  client: ClientOption;
  size?: number;
}) {
  const domains = useMemo(() => getClientLogoDomains(client), [client]);
  const [attemptIndex, setAttemptIndex] = useState(0);

  useEffect(() => {
    setAttemptIndex(0);
  }, [domains.join("|"), client.clientId, client.companyName, client.name]);

  const fallbackLetter = (client.companyName || client.name || "C")
    .slice(0, 1)
    .toUpperCase();

  if (domains.length === 0) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full bg-[#F1EFFF] text-[12px] font-semibold text-[#4F3BF4] ring-1 ring-black/10"
        style={{ width: size, height: size }}
      >
        {fallbackLetter}
      </span>
    );
  }

  const totalAttempts = domains.length * 2;

  if (attemptIndex >= totalAttempts) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-full bg-[#F1EFFF] text-[12px] font-semibold text-[#4F3BF4] ring-1 ring-black/10"
        style={{ width: size, height: size }}
      >
        {fallbackLetter}
      </span>
    );
  }

  const domainIndex = Math.floor(attemptIndex / 2);
  const providerIndex = attemptIndex % 2;
  const domain = domains[domainIndex];

  const src =
    providerIndex === 0 ? googleFaviconUrl(domain) : brandfetchUrl(domain);

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-white ring-1 ring-black/10"
      style={{ width: size, height: size }}
      title={domain}
    >
      <img
        alt=""
        src={src}
        onError={() => setAttemptIndex((current) => current + 1)}
        className="block h-full w-full rounded-full object-cover"
        style={{ width: size, height: size }}
        loading="lazy"
        decoding="async"
      />
    </span>
  );
}

export default function CreateCampaignModal({
  open,
  clients,
  saving,
  onClose,
  onCreate,
}: CreateProjectModalProps) {
  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const [mounted, setMounted] = useState(false);
  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");

  const [wizardStep, setWizardStep] = useState<ProjectWizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);

  const [clientSearch, setClientSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [projectName, setProjectName] = useState("");
  const [description, setDescription] = useState("");
  const [wizardError, setWizardError] = useState("");

  const modalVisible = open;

  useEffect(() => {
    setMounted(true);
  }, []);

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setClientSearch("");
    setSelectedClientId(clients[0]?.clientId || "");
    setProjectName("");
    setDescription("");
    setWizardError("");
    setModalHeight("auto");
  }, [clients]);

  const requestClose = useCallback(() => {
    if (saving) return;
    onClose();
  }, [onClose, saving]);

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

  useEffect(() => {
    if (!modalVisible) return;
    resetWizard();
  }, [modalVisible, resetWizard]);

  useEffect(() => {
    if (!modalVisible) return;

    const previousBodyOverflow = document.body.style.overflow;
    const previousHtmlOverflow = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = previousBodyOverflow;
      document.documentElement.style.overflow = previousHtmlOverflow;
    };
  }, [modalVisible]);

  useEffect(() => {
    if (!modalVisible) return;

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") requestClose();
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalVisible, requestClose]);

  useLayoutEffect(() => {
    if (!modalVisible) return;

    measureModalHeight();

    const body = bodyContentRef.current;
    const footer = footerRef.current;

    if (!body || !footer || typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => {
      measureModalHeight();
    });

    observer.observe(body);
    observer.observe(footer);

    return () => {
      observer.disconnect();
    };
  }, [
    modalVisible,
    wizardStep,
    clientSearch,
    selectedClientId,
    projectName,
    description,
    clients.length,
    wizardError,
    measureModalHeight,
  ]);

  const filteredClients = useMemo(() => {
    const query = clientSearch.trim().toLowerCase();

    if (!query) return clients;

    return clients.filter((client) => {
      return [client.name, client.companyName, client.source]
        .filter(Boolean)
        .some((part) => part.toLowerCase().includes(query));
    });
  }, [clientSearch, clients]);

  const selectedClient =
    clients.find((client) => client.clientId === selectedClientId) ||
    clients.find((client) => client.id === selectedClientId) ||
    null;

  const canContinueFromClient = Boolean(selectedClient);
  const canContinueFromProject = projectName.trim().length > 0;
  const canCreateProject =
    Boolean(selectedClient) && projectName.trim().length > 0 && !saving;

  function goToStep(nextStep: ProjectWizardStep, direction: number) {
    setWizardError("");
    setWizardDirection(direction);
    setWizardStep(nextStep);
  }

  async function handlePrimaryAction() {
    setWizardError("");

    if (wizardStep === "intro") {
      goToStep("client", 1);
      return;
    }

    if (wizardStep === "client") {
      if (!selectedClient) {
        setWizardError("Choose a client first.");
        return;
      }

      goToStep("project", 1);
      return;
    }

    if (wizardStep === "project") {
      if (!projectName.trim()) {
        setWizardError("Project name is required.");
        return;
      }

      goToStep("description", 1);
      return;
    }

    if (!selectedClient || !projectName.trim() || saving) return;

    await onCreate({
      projectName: projectName.trim(),
      description: description.trim(),
      client: selectedClient,
      amount: "",
      interval: "one_time",
      status: "active",
    });
  }

  function goBack() {
    if (wizardStep === "client") {
      goToStep("intro", -1);
      return;
    }

    if (wizardStep === "project") {
      goToStep("client", -1);
      return;
    }

    if (wizardStep === "description") {
      goToStep("project", -1);
    }
  }

  if (!mounted) return null;

  return createPortal(
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        setModalHeight("auto");
      }}
    >
      {modalVisible ? (
        <motion.div
          key="project-create-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16, ease: "linear" }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              requestClose();
            }
          }}
          className="fixed inset-0 z-[80] flex items-center justify-center overflow-visible bg-white/18 px-3 py-4 backdrop-blur-[3px] sm:px-4"
        >
          <motion.div
            data-open=""
            tabIndex={-1}
            role="dialog"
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
            transition={PROJECT_CARD_HEIGHT_TRANSITION}
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
              <button
                type="button"
                onClick={requestClose}
                disabled={saving}
                className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full text-zinc-400 transition hover:bg-zinc-100 hover:text-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Close"
              >
                <X size={16} />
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
                    {wizardStep === "intro" && (
                      <motion.div
                        key="project-intro"
                        custom={wizardDirection}
                        variants={PROJECT_CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={PROJECT_CONTENT_TRANSITION}
                        className="flex flex-col items-center gap-2.5"
                      >
                        <div
                          className="h-10 w-12 rounded-full border flex items-center justify-center mx-auto"
                          style={{
                            borderColor: PROJECT_MODAL_BRAND_SOFT,
                            color: PROJECT_MODAL_BRAND,
                          }}
                        >
                          <AlignHorizontalJustifyStart />
                        </div>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Create a client project
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Choose an existing client, then add the project name
                          and description for the work you are doing.
                        </p>
                      </motion.div>
                    )}

                    {wizardStep === "client" && (
                      <motion.div
                        key="project-client"
                        custom={wizardDirection}
                        variants={PROJECT_CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={PROJECT_CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Client project</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Choose client
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          Select the client this project belongs to.
                        </p>

                        <div className="w-full pt-1">
                          <FieldLabel>Client</FieldLabel>

                          <div className="flex flex-col rounded-lg bg-zinc-100 p-1 gap-1">
                            <div className="relative">
                              <Search
                                size={14}
                                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400"
                              />

                              <input
                                value={clientSearch}
                                onChange={(event) =>
                                  setClientSearch(event.target.value)
                                }
                                placeholder="Search clients"
                                autoFocus
                                className="h-10 w-full rounded-[8px] border-0 bg-white pl-10 pr-3.5 text-[14px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:bg-white"
                              />
                            </div>

                            <div className="max-h-[280px] overflow-y-auto [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                              <div className="flex flex-col overflow-hidden rounded-[8px] bg-white">
                                {filteredClients.length > 0 ? (
                                  filteredClients.map((client, index) => {
                                    const selected =
                                      client.clientId === selectedClientId;
                                    const isLast =
                                      index === filteredClients.length - 1;

                                    return (
                                      <button
                                        key={`${client.clientId}-${client.id}`}
                                        type="button"
                                        onClick={() => {
                                          setSelectedClientId(client.clientId);

                                          if (!projectName.trim()) {
                                            setProjectName(
                                              client.companyName
                                                ? `${client.companyName} project`
                                                : `${client.name} project`,
                                            );
                                          }
                                        }}
                                        className={`flex items-center gap-3 w-full px-3 h-12 bg-white hover:bg-zinc-50 transition-colors text-left ${
                                          isLast
                                            ? ""
                                            : "border-b border-zinc-100"
                                        }`}
                                      >
                                        <ClientLogo
                                          client={client}
                                          size={24}
                                        />

                                        <span className="min-w-0 flex-1">
                                          <span className="block truncate text-sm font-medium text-zinc-900">
                                            {client.name}
                                          </span>
                                          <span className="block truncate text-[11px] font-normal text-zinc-400">
                                            {client.companyName ||
                                              client.source ||
                                              "Client"}
                                          </span>
                                        </span>

                                        {selected ? (
                                          <Check
                                            size={16}
                                            className="shrink-0 text-[#4F3BF4]"
                                          />
                                        ) : (
                                          <Plus
                                            size={16}
                                            className="shrink-0 text-zinc-400"
                                          />
                                        )}
                                      </button>
                                    );
                                  })
                                ) : (
                                  <div className="flex items-center justify-center px-3 py-6 text-sm text-zinc-400">
                                    No clients found
                                  </div>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}

                    {wizardStep === "project" && (
                      <motion.div
                        key="project-name"
                        custom={wizardDirection}
                        variants={PROJECT_CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={PROJECT_CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Client project</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Project name
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          Name the work you are doing for this client.
                        </p>

                        <div className="w-full pt-1">
                          <FieldLabel>Project name</FieldLabel>

                          <ModalInput
                            value={projectName}
                            onChange={(event) =>
                              setProjectName(event.target.value)
                            }
                            placeholder="e.g. Website redesign"
                            autoFocus
                          />

                          {selectedClient ? (
                            <div className="mt-3 flex h-12 w-full items-center gap-3 rounded-[10px] bg-zinc-50 px-3 text-left">
                              <ClientLogo client={selectedClient} size={24} />
                              <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-zinc-700">
                                {selectedClient.name}
                              </span>
                              <span className="truncate text-[11px] text-zinc-400">
                                {selectedClient.companyName || "Client"}
                              </span>
                            </div>
                          ) : null}
                        </div>
                      </motion.div>
                    )}

                    {wizardStep === "description" && (
                      <motion.div
                        key="project-description"
                        custom={wizardDirection}
                        variants={PROJECT_CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={PROJECT_CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Client project</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Project description
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          Add a simple summary of what needs to be done.
                        </p>

                        <div className="w-full pt-1">
                          <FieldLabel>Description</FieldLabel>

                          <textarea
                            value={description}
                            onChange={(event) =>
                              setDescription(event.target.value)
                            }
                            placeholder="e.g. Redesign the landing page, update copy, and prepare the payment page."
                            autoFocus
                            className="min-h-[112px] w-full resize-none rounded-[16px] border border-zinc-200 bg-white px-3.5 py-2.5 text-[14px] text-zinc-900 outline-none transition placeholder:text-zinc-400 focus:border-[#4F3BF4] focus:ring-1 focus:ring-[#4F3BF4]"
                          />
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>

              <div
                ref={footerRef}
                className="w-full shrink-0 flex flex-col gap-4 px-5 py-5 items-center border-t border-zinc-100 bg-white sm:px-7"
              >
                {wizardError ? (
                  <div className="w-full flex items-start gap-2 rounded-[16px] border border-red-200 bg-red-50 px-4 py-3 text-[13px] text-red-700">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>{wizardError}</div>
                  </div>
                ) : null}

                <div className="w-full">
                  <motion.div
                    layout
                    transition={PROJECT_LAYOUT_TRANSITION}
                    className="flex w-full items-center gap-3"
                  >
                    <AnimatePresence initial={false}>
                      {wizardStep !== "intro" ? (
                        <motion.div
                          key="back-button"
                          layout
                          initial={{ width: 0, opacity: 0 }}
                          animate={{ width: "50%", opacity: 1 }}
                          exit={{ width: 0, opacity: 0 }}
                          transition={{ duration: 0.12, ease: "linear" }}
                          className="overflow-hidden"
                        >
                          <SecondaryButton onClick={goBack}>
                            Back
                          </SecondaryButton>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>

                    <motion.div
                      layout
                      transition={PROJECT_LAYOUT_TRANSITION}
                      className="flex-1"
                    >
                      <ProjectPrimaryButton
                        step={wizardStep}
                        submitting={saving}
                        onClick={() => {
                          void handlePrimaryAction();
                        }}
                        disabled={
                          wizardStep === "client"
                            ? !canContinueFromClient
                            : wizardStep === "project"
                              ? !canContinueFromProject
                              : wizardStep === "description"
                                ? !canCreateProject
                                : false
                        }
                      />
                    </motion.div>
                  </motion.div>
                </div>
              </div>
            </div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}