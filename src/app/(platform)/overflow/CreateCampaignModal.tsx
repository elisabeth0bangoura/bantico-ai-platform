"use client";

import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlignHorizontalJustifyStart, AlertCircle } from "lucide-react";
import type { User } from "firebase/auth";
import { doc, serverTimestamp, writeBatch } from "firebase/firestore";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

export type CampaignWizardStep = "intro" | "name";

type CreateCampaignModalProps = {
  open: boolean;
  hasCampaigns: boolean;
  canEdit: boolean;
  user: User | null;
  ownerUidForReads: string;
  workspaceIdForReads: string;
  currentProjectId: string;
  role: string;
  accessScope: string;
  projectReady: boolean;
  campaignWebsiteBase: string;
  appDomain: string;
  resetKey: number;
  onClose: () => void;
  onCreated: () => void;
};

const BANTICO_BRAND = "#4F3BF4";
const BANTICO_BRAND_HOVER = "#4331D6";
const BANTICO_BRAND_DISABLED = "#D8D3FF";
const BANTICO_BRAND_SOFT = "#E7E4FF";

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

function cleanString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeWorkspaceId(value: unknown): string {
  if (Array.isArray(value)) return normalizeWorkspaceId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      normalizeWorkspaceId(record.ownerUidForReads) ||
      normalizeWorkspaceId(record.businessId) ||
      normalizeWorkspaceId(record.workspaceId) ||
      normalizeWorkspaceId(record.ownerUid) ||
      normalizeWorkspaceId(record.id)
    );
  }

  const raw = cleanString(value);

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/https?:\/\//g, "")
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

function makeProjectId(projectName: string) {
  const base = slugify(projectName) || "project";
  const suffix = Math.random().toString(36).slice(2, 7);

  return `${base}-${suffix}`;
}

function persistProjectScope({
  ownerUid,
  workspaceId,
  businessId,
  projectId,
}: {
  ownerUid: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
}) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem("ownerUid", ownerUid);
    window.localStorage.setItem("ownerUidForReads", ownerUid);
    window.localStorage.setItem("workspaceId", workspaceId);
    window.localStorage.setItem("businessId", businessId);
    window.localStorage.setItem("selectedWorkspaceId", workspaceId);
    window.localStorage.setItem("bantico:selectedWorkspaceId", workspaceId);
    window.localStorage.setItem("bantico:workspaceId", workspaceId);
    window.localStorage.setItem("bantico:ownerUid", ownerUid);

    window.localStorage.setItem("projectId", projectId);
    window.localStorage.setItem("projectIdForReads", projectId);
    window.localStorage.setItem("selectedProjectId", projectId);
    window.localStorage.setItem("currentProjectId", projectId);
    window.localStorage.setItem("activeProjectId", projectId);
    window.localStorage.setItem("bantico:selectedProjectId", projectId);

    window.localStorage.setItem(
      `bantico:${workspaceId}:selectedProjectId`,
      projectId,
    );

    window.localStorage.setItem(
      `bantico:${ownerUid}:selectedProjectId`,
      projectId,
    );

    window.dispatchEvent(
      new CustomEvent("bantico:project-changed", {
        detail: { projectId, ownerUidForReads: ownerUid, workspaceId, businessId },
      }),
    );

    window.dispatchEvent(
      new CustomEvent("bantico:selected-project-change", {
        detail: { projectId, ownerUidForReads: ownerUid, workspaceId, businessId },
      }),
    );

    window.dispatchEvent(
      new CustomEvent("bantico:selectedProjectChanged", {
        detail: { projectId, ownerUidForReads: ownerUid, workspaceId, businessId },
      }),
    );
  } catch {}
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

function PrimaryButton({
  step,
  disabled,
  submitting,
  onClick,
}: {
  step: CampaignWizardStep;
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
      transition={LAYOUT_TRANSITION}
      style={{
        backgroundColor: disabled ? BANTICO_BRAND_DISABLED : BANTICO_BRAND,
      }}
      onMouseEnter={(event) => {
        if (!disabled) {
          event.currentTarget.style.backgroundColor = BANTICO_BRAND_HOVER;
        }
      }}
      onMouseLeave={(event) => {
        event.currentTarget.style.backgroundColor = disabled
          ? BANTICO_BRAND_DISABLED
          : BANTICO_BRAND;
      }}
      className="select-none flex items-center relative cursor-pointer justify-center whitespace-nowrap font-medium transition-all rounded-full h-11 gap-2 w-full text-white active:scale-99 px-5 disabled:text-white disabled:cursor-not-allowed"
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
              Create project
            </>
          ) : (
            <>Create project</>
          )}
        </motion.span>
      </AnimatePresence>
    </motion.button>
  );
}

export default function CreateCampaignModal(props: CreateCampaignModalProps) {
  const {
    open,
    canEdit,
    user,
    ownerUidForReads: ownerUidForReadsProp,
    workspaceIdForReads: workspaceIdForReadsProp,
    role: roleProp,
    accessScope: accessScopeProp,
    resetKey,
    onClose,
  } = props;

  const scope = useBanticoScope();

  const ownerUidForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        scope.ownerUidForReads ||
          scope.ownerUid ||
          ownerUidForReadsProp ||
          user?.uid,
      ),
    [scope.ownerUidForReads, scope.ownerUid, ownerUidForReadsProp, user?.uid],
  );

  const workspaceIdForReads = useMemo(
    () =>
      normalizeWorkspaceId(
        scope.workspaceId ||
          scope.businessId ||
          workspaceIdForReadsProp ||
          ownerUidForReads,
      ),
    [
      scope.workspaceId,
      scope.businessId,
      workspaceIdForReadsProp,
      ownerUidForReads,
    ],
  );

  const role = String(scope.role || scope.workspaceRole || roleProp || "");
  const accessScope = String(scope.accessScope || accessScopeProp || "");

  const bodyContentRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLDivElement | null>(null);

  const [modalHeight, setModalHeight] = useState<number | "auto">("auto");
  const [wizardStep, setWizardStep] = useState<CampaignWizardStep>("intro");
  const [wizardDirection, setWizardDirection] = useState(1);
  const [projectName, setProjectName] = useState("");
  const [submittingProject, setSubmittingProject] = useState(false);
  const [wizardError, setWizardError] = useState("");
  const [dismissedForResetKey, setDismissedForResetKey] = useState<
    number | null
  >(null);

  const modalVisible = open && dismissedForResetKey !== resetKey;
  const previousOpenRef = useRef(open);

  const workspaceId = workspaceIdForReads || ownerUidForReads;
  const businessId = workspaceIdForReads || ownerUidForReads;
  const canContinueFromName = projectName.trim().length > 0;
  const canCreateProject =
    canEdit &&
    Boolean(user && ownerUidForReads && workspaceId) &&
    canContinueFromName &&
    !submittingProject;

  useEffect(() => {
    if (!open) {
      setDismissedForResetKey(null);
    }

    if (open && !previousOpenRef.current) {
      setDismissedForResetKey(null);
    }

    previousOpenRef.current = open;
  }, [open]);

  useEffect(() => {
    setDismissedForResetKey(null);
  }, [resetKey]);

  const resetWizard = useCallback(() => {
    setWizardStep("intro");
    setWizardDirection(1);
    setProjectName("");
    setWizardError("");
    setSubmittingProject(false);
    setModalHeight("auto");
  }, []);

  const requestClose = useCallback(() => {
    setDismissedForResetKey(resetKey);
    onClose();
  }, [onClose, resetKey]);

  const closeAfterProjectCreated = useCallback(() => {
    setDismissedForResetKey(resetKey);
  }, [resetKey]);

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

  const goToStep = (nextStep: CampaignWizardStep, direction: number) => {
    setWizardError("");
    setWizardDirection(direction);
    setWizardStep(nextStep);
  };

  const handlePrimaryAction = async () => {
    setWizardError("");

    if (!canEdit) {
      setWizardError("Clients can view projects, but cannot create or edit.");
      return;
    }

    if (wizardStep === "intro") {
      goToStep("name", 1);
      return;
    }

    if (!canCreateProject) return;

    if (!user) {
      setWizardError("Please sign in first to create a project.");
      return;
    }

    if (!ownerUidForReads) {
      setWizardError("No workspace selected.");
      return;
    }

    setSubmittingProject(true);

    try {
      const ownerUid = ownerUidForReads;
      const actorUid = user.uid;
      const projectId = makeProjectId(projectName);
      const projectPath = `businesses/${ownerUid}/Projects/${projectId}`;
      const now = serverTimestamp();

      const projectRef = doc(db, "businesses", ownerUid, "Projects", projectId);
      const batch = writeBatch(db);

      batch.set(projectRef, {
        id: projectId,
        projectId,
        name: projectName.trim(),
        projectName: projectName.trim(),

        projectType: "ai_crm_workspace",
        projectMode: "project_workspace",
        defaultTable: "leads",

        status: "active",
        active: true,
        archived: false,
        deleted: false,

        ownerUid,
        ownerId: ownerUid,
        businessId,
        workspaceId,
        createdByUid: actorUid,
        updatedByUid: actorUid,
        createdByRole: role,
        accessScope,

        leadsCount: 0,
        clientsCount: 0,
        tasksCount: 0,
        emailsCount: 0,
        notesCount: 0,
        paymentLinksCount: 0,

        projectPath,
        leadsPath: `${projectPath}/Leads`,
        clientsPath: `${projectPath}/Clients`,
        tasksPath: `${projectPath}/Tasks`,
        notesPath: `${projectPath}/Notes`,
        emailsPath: `${projectPath}/Emails`,
        paymentLinksPath: `${projectPath}/PaymentPages`,

        aiToolsEnabled: true,
        leadSearchEnabled: true,
        outreachEnabled: true,
        followUpTrackingEnabled: true,

        createdAt: now,
        updatedAt: now,
      });

      await batch.commit();

      persistProjectScope({
        ownerUid,
        workspaceId,
        businessId,
        projectId,
      });

      resetWizard();
      closeAfterProjectCreated();
    } catch (error) {
      console.error("Failed to create project:", error);

      setWizardError(
        error instanceof Error
          ? error.message
          : "Could not create this project.",
      );
    } finally {
      setSubmittingProject(false);
    }
  };

  useEffect(() => {
    if (!modalVisible) return;
    resetWizard();
  }, [modalVisible, resetKey, resetWizard]);

  useEffect(() => {
    if (!modalVisible) return;

    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;

    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [modalVisible]);

  useEffect(() => {
    if (!modalVisible) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
      }
    };

    window.addEventListener("keydown", handleKeyDown);

    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modalVisible]);

  useLayoutEffect(() => {
    if (!modalVisible) return;

    const frame = window.requestAnimationFrame(measureModalHeight);
    const body = bodyContentRef.current;
    const footer = footerRef.current;

    const observers = [body, footer]
      .filter(Boolean)
      .map((node) => {
        const observer = new ResizeObserver(measureModalHeight);
        observer.observe(node as Element);
        return observer;
      });

    return () => {
      window.cancelAnimationFrame(frame);
      observers.forEach((observer) => observer.disconnect());
    };
  }, [
    modalVisible,
    wizardStep,
    wizardDirection,
    wizardError,
    projectName,
    measureModalHeight,
  ]);

  useEffect(() => {
    if (!open) return;

    const timers = [
      window.setTimeout(measureModalHeight, 0),
      window.setTimeout(measureModalHeight, 40),
      window.setTimeout(measureModalHeight, 180),
    ];

    window.addEventListener("resize", measureModalHeight);

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
      window.removeEventListener("resize", measureModalHeight);
    };
  }, [open, wizardStep, wizardError, measureModalHeight]);

  return (
    <AnimatePresence>
      {modalVisible ? (
        <motion.div
          key="create-project-modal"
          className="fixed inset-0 z-[9998]"
          aria-modal="true"
          role="dialog"
          initial="closed"
          animate="open"
          exit="closed"
        >
          <motion.div
            aria-hidden="true"
            className="absolute inset-0 h-full w-full cursor-default bg-white/18 backdrop-blur-[3px]"
            initial={{ opacity: 0, backdropFilter: "blur(0px)" }}
            animate={{ opacity: 1, backdropFilter: "blur(7px)" }}
            exit={{ opacity: 0, backdropFilter: "blur(0px)" }}
            transition={{ duration: 0.18, ease: MENU_EASE }}
          />

          <motion.div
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
            style={{
              transformOrigin: "center",
            }}
            className="fixed left-1/2 top-1/2 z-40 flex w-[calc(100vw-24px)] max-w-[430px] max-h-[calc(100vh-28px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-3xl bg-transparent outline-none overflow-visible shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)] sm:w-full"
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-3xl bg-white">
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
                        key="intro-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex flex-col items-center gap-2.5"
                      >
                        <div
                          className="h-10 w-12 rounded-full border flex items-center justify-center mx-auto"
                          style={{
                            borderColor: BANTICO_BRAND_SOFT,
                            color: BANTICO_BRAND,
                          }}
                        >
                          <AlignHorizontalJustifyStart />
                        </div>

                        <h2 className="text-xl text-center text-[#181924] leading-tight font-medium text-balance">
                          Create a new project
                        </h2>

                        <p className="text-[#666666] max-w-xs text-center font-light">
                          Set up the project first. After that, use the big
                          search input to describe who Bantico should find.
                        </p>
                      </motion.div>
                    )}

                    {wizardStep === "name" && (
                      <motion.div
                        key="name-header"
                        custom={wizardDirection}
                        variants={CONTENT_VARIANTS}
                        initial="enter"
                        animate="center"
                        exit="exit"
                        transition={CONTENT_TRANSITION}
                        className="flex w-full flex-col items-center gap-2.5"
                      >
                        <WizardPill>Project setup</WizardPill>

                        <h2 className="text-xl mt-1 text-center text-zinc-950 leading-tight font-normal text-balance">
                          Name your project
                        </h2>

                        <p className="text-zinc-600 max-w-xs text-center text-balance">
                          This only creates the project workspace. Lead search
                          happens from the main input behind this modal.
                        </p>

                        <div className="w-full pt-1">
                          <FieldLabel>Project name</FieldLabel>
                          <ModalInput
                            value={projectName}
                            onChange={(e) => setProjectName(e.target.value)}
                            placeholder="e.g. Barry — London tradespeople"
                            autoFocus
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
                    transition={LAYOUT_TRANSITION}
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
                          <SecondaryButton
                            onClick={() => {
                              if (wizardStep === "name") {
                                goToStep("intro", -1);
                              }
                            }}
                          >
                            Back
                          </SecondaryButton>
                        </motion.div>
                      ) : null}
                    </AnimatePresence>

                    <motion.div
                      layout
                      transition={LAYOUT_TRANSITION}
                      className="flex-1"
                    >
                      <PrimaryButton
                        step={wizardStep}
                        submitting={submittingProject}
                        onClick={() => {
                          void handlePrimaryAction();
                        }}
                        disabled={
                          wizardStep === "name" ? !canCreateProject : false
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
    </AnimatePresence>
  );
}
