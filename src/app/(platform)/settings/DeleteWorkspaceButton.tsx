"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

const BRAND_RED = "#FF3B30";

type BanticoScopeLike =
  | {
      ownerUidForReads?: string | null;
      ownerUid?: string | null;
      businessId?: string | null;
      workspaceId?: string | null;
      selectedWorkspaceId?: string | null;
      currentWorkspaceId?: string | null;
      activeWorkspaceId?: string | null;

      projectIdForReads?: string | null;
      projectId?: string | null;
      selectedProjectId?: string | null;
      currentProjectId?: string | null;
      activeProjectId?: string | null;
      panelProjectId?: string | null;

      selectedProject?: { id?: string | null; projectId?: string | null } | null;
      currentProject?: { id?: string | null; projectId?: string | null } | null;
      activeProject?: { id?: string | null; projectId?: string | null } | null;
      project?: { id?: string | null; projectId?: string | null } | null;
    }
  | null
  | undefined;

type ProjectRow = {
  id: string;
  projectId?: string;
  name?: string;
  projectName?: string;
  domainHost?: string;
  domain?: string;
  websiteUrl?: string;
  business_domain_link?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
};

type DeleteWorkspaceButtonProps = {
  selectedProjectId?: string | null;
  selectedOwnerUidForReads?: string | null;
  projectName?: string | null;

  title?: string;
  description?: string;
  confirmTitle?: string;
  confirmDescription?: string;
  buttonLabel?: string;

  redirectAfterDelete?: string | null;
  className?: string;

  onDelete?: (projectId: string) => Promise<void> | void;
  onDeleted?: () => void;
};

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanId(record.id) ||
      cleanId(record.projectId) ||
      cleanId(record.ownerUidForReads) ||
      cleanId(record.ownerUid) ||
      cleanId(record.businessId) ||
      cleanId(record.workspaceId) ||
      ""
    );
  }

  const raw = String(value ?? "").trim();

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

function routeParamToString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return cleanId(value[0]);
  return cleanId(value);
}

function getFirstSearchValue(
  searchParams: ReturnType<typeof useSearchParams>,
  keys: string[]
) {
  for (const key of keys) {
    const value = cleanId(searchParams.get(key));
    if (value) return value;
  }

  return "";
}

function getStoredValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = cleanId(window.localStorage.getItem(key));
      if (value) return value;
    } catch {}
  }

  return "";
}

function getStoredProjectId(ownerUidForReads?: string | null) {
  const owner = cleanId(ownerUidForReads);

  const keys = [
    ...(owner ? [`bantico:${owner}:selectedProjectId`] : []),
    "bantico:selectedProjectId",
    "projectIdForReads",
    "selectedProjectId",
    "currentProjectId",
    "activeProjectId",
    "projectId",
  ];

  return getStoredValue(keys);
}

function clearStoredProjectId(projectId: string, ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return;

  const owner = cleanId(ownerUidForReads);

  const keys = [
    ...(owner ? [`bantico:${owner}:selectedProjectId`] : []),
    "bantico:selectedProjectId",
    "bantico:selectedProjectName",
    "bantico:selectedProjectDomain",
    "projectIdForReads",
    "selectedProjectId",
    "currentProjectId",
    "activeProjectId",
    "projectId",
  ];

  keys.forEach((key) => {
    try {
      const current = cleanId(window.localStorage.getItem(key));

      if (!current || current === projectId) {
        window.localStorage.removeItem(key);
      }
    } catch {}
  });
}

function getOwnerUidFromScope(scope: BanticoScopeLike) {
  return cleanId(
    scope?.ownerUidForReads ||
      scope?.ownerUid ||
      scope?.businessId ||
      scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      ""
  );
}

function getWorkspaceIdFromScope(scope: BanticoScopeLike) {
  return cleanId(
    scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      scope?.businessId ||
      scope?.ownerUidForReads ||
      scope?.ownerUid ||
      ""
  );
}

function getProjectIdFromScope(scope: BanticoScopeLike) {
  return cleanId(
    scope?.projectIdForReads ||
      scope?.panelProjectId ||
      scope?.selectedProjectId ||
      scope?.currentProjectId ||
      scope?.activeProjectId ||
      scope?.projectId ||
      scope?.selectedProject?.projectId ||
      scope?.selectedProject?.id ||
      scope?.currentProject?.projectId ||
      scope?.currentProject?.id ||
      scope?.activeProject?.projectId ||
      scope?.activeProject?.id ||
      scope?.project?.projectId ||
      scope?.project?.id ||
      ""
  );
}

function getProjectCanonicalId(project: ProjectRow) {
  return cleanId(project.projectId) || cleanId(project.id);
}

function getProjectDisplayName(project: ProjectRow) {
  return (
    cleanId(project.projectName) ||
    cleanId(project.name) ||
    cleanId(project.domainHost) ||
    cleanId(project.domain) ||
    cleanId(project.websiteUrl) ||
    cleanId(project.business_domain_link) ||
    cleanId(project.id) ||
    "Project"
  );
}

function isActiveProject(project: ProjectRow) {
  const status = cleanId(project.status).toLowerCase();

  return (
    project.active !== false &&
    project.archived !== true &&
    project.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function buildWorkspaceRedirectHref({
  basePath,
  ownerUidForReads,
  workspaceId,
}: {
  basePath: string;
  ownerUidForReads: string;
  workspaceId: string;
}) {
  if (!basePath) return "";

  const [path, existingQuery = ""] = basePath.split("?");
  const params = new URLSearchParams(existingQuery);

  params.delete("projectId");
  params.delete("projectIdForReads");
  params.delete("selectedProjectId");
  params.delete("currentProjectId");
  params.delete("activeProjectId");
  params.delete("project");
  params.delete("pid");
  params.delete("project_id");

  params.set("ownerUid", ownerUidForReads);
  params.set("ownerUidForReads", ownerUidForReads);
  params.set("businessId", ownerUidForReads);
  params.set("workspaceId", workspaceId || ownerUidForReads);

  const query = params.toString();

  return query ? `${path}?${query}` : path;
}

function SoftButton({
  children,
  onClick,
  disabled = false,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "flex h-11 w-full select-none items-center justify-center gap-2 rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60",
        className
      )}
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const RESET_MS = 1800;
  const REQUIRED_TAPS = 3;

  const resetTimerRef = React.useRef<number | null>(null);
  const completeTimerRef = React.useRef<number | null>(null);

  const [tapCount, setTapCount] = React.useState(1);

  const progress = Math.min((tapCount / REQUIRED_TAPS) * 100, 100);
  const rightClip = `${100 - progress}%`;

  const clearTimers = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    if (completeTimerRef.current) {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  }, []);

  const scheduleReset = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTapCount(1);
      resetTimerRef.current = null;
    }, RESET_MS);
  }, []);

  React.useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  React.useEffect(() => {
    if (!loading) return;
    clearTimers();
  }, [clearTimers, loading]);

  function handleClick() {
    if (disabled || loading) return;

    const nextCount = Math.min(tapCount + 1, REQUIRED_TAPS);

    setTapCount(nextCount);

    if (nextCount >= REQUIRED_TAPS) {
      clearTimers();

      completeTimerRef.current = window.setTimeout(() => {
        onComplete();
      }, 120);

      return;
    }

    scheduleReset();
  }

  const label = loading
    ? "Deleting..."
    : tapCount >= REQUIRED_TAPS - 1
      ? "Delete project"
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={handleClick}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex items-center justify-center text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {label}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {label}
      </span>
    </button>
  );
}

function DeleteProjectModal({
  open,
  loading,
  error,
  title,
  confirmTitle,
  confirmDescription,
  projectName,
  onClose,
  onDelete,
}: {
  open: boolean;
  loading: boolean;
  error: string;
  title: string;
  confirmTitle: string;
  confirmDescription: string;
  projectName?: string | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999999]">
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      <div
        className="absolute inset-0 overflow-y-auto"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !loading) {
            onClose();
          }
        }}
      >
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                {title}
              </span>

              <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                {confirmTitle}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                {confirmDescription}
              </p>

              {projectName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {projectName}
                </div>
              ) : null}

              {error ? (
                <p className="mt-1 max-w-xs text-center text-[13px] font-medium text-[#D93025]">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={onDelete}
                disabled={loading}
                loading={loading}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function DeleteWorkspaceButton({
  selectedProjectId,
  selectedOwnerUidForReads,
  projectName,
  title = "Delete project",
  description = "This will permanently delete the project from your workspace.",
  confirmTitle = "You are about to delete this project",
  confirmDescription = "This will remove the project from your workspace.",
  buttonLabel = "Delete",
  redirectAfterDelete = "/projects",
  className,
  onDelete,
  onDeleted,
}: DeleteWorkspaceButtonProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const routeParams = useParams<Record<string, string | string[] | undefined>>();
  const scope = useBanticoScope() as BanticoScopeLike;

  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [user, setUser] = React.useState<User | null>(null);
  const [resolvedProjectId, setResolvedProjectId] = React.useState("");
  const [resolvedProjectName, setResolvedProjectName] = React.useState("");

  React.useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
  }, []);

  const resolvedOwnerUidForReads = React.useMemo(() => {
    return (
      cleanId(selectedOwnerUidForReads) ||
      getOwnerUidFromScope(scope) ||
      getFirstSearchValue(searchParams, [
        "ownerUidForReads",
        "ownerUid",
        "businessId",
        "workspaceId",
        "workspace",
      ]) ||
      cleanId(user?.uid)
    );
  }, [scope, searchParams, selectedOwnerUidForReads, user?.uid]);

  const resolvedWorkspaceId = React.useMemo(() => {
    return (
      getWorkspaceIdFromScope(scope) ||
      getFirstSearchValue(searchParams, [
        "workspaceId",
        "workspace",
        "businessId",
        "ownerUidForReads",
        "ownerUid",
      ]) ||
      resolvedOwnerUidForReads
    );
  }, [resolvedOwnerUidForReads, scope, searchParams]);

  const preferredProjectId = React.useMemo(() => {
    return (
      cleanId(selectedProjectId) ||
      getProjectIdFromScope(scope) ||
      getFirstSearchValue(searchParams, [
        "projectIdForReads",
        "projectId",
        "project",
        "pid",
        "project_id",
        "selectedProjectId",
        "currentProjectId",
        "activeProjectId",
      ]) ||
      routeParamToString(routeParams.projectId) ||
      routeParamToString(routeParams.project) ||
      routeParamToString(routeParams.pid) ||
      routeParamToString(routeParams.id) ||
      getStoredProjectId(resolvedOwnerUidForReads)
    );
  }, [
    resolvedOwnerUidForReads,
    routeParams.id,
    routeParams.pid,
    routeParams.project,
    routeParams.projectId,
    scope,
    searchParams,
    selectedProjectId,
  ]);

  React.useEffect(() => {
    if (!resolvedOwnerUidForReads) {
      setResolvedProjectId("");
      setResolvedProjectName("");
      return;
    }

    const projectsRef = collection(
      db,
      "businesses",
      resolvedOwnerUidForReads,
      "Projects"
    );

    return onSnapshot(
      projectsRef,
      (snapshot) => {
        const projects = snapshot.docs
          .map((projectDoc) => ({
            id: projectDoc.id,
            ...(projectDoc.data() as DocumentData),
          }))
          .filter(isActiveProject) as ProjectRow[];

        const wantedProject = projects.find((project) => {
          const canonicalId = getProjectCanonicalId(project);

          return (
            canonicalId === preferredProjectId ||
            cleanId(project.id) === preferredProjectId
          );
        });

        if (wantedProject) {
          setResolvedProjectId(getProjectCanonicalId(wantedProject));
          setResolvedProjectName(getProjectDisplayName(wantedProject));
          return;
        }

        if (preferredProjectId) {
          setResolvedProjectId(preferredProjectId);
          setResolvedProjectName("");
          return;
        }

        if (projects.length === 1) {
          setResolvedProjectId(getProjectCanonicalId(projects[0]));
          setResolvedProjectName(getProjectDisplayName(projects[0]));
          return;
        }

        setResolvedProjectId("");
        setResolvedProjectName("");
      },
      (snapshotError) => {
        console.error("Failed to resolve project for delete:", snapshotError);

        if (preferredProjectId) {
          setResolvedProjectId(preferredProjectId);
          setResolvedProjectName("");
          return;
        }

        setResolvedProjectId("");
        setResolvedProjectName("");
      }
    );
  }, [preferredProjectId, resolvedOwnerUidForReads]);

  async function handleConfirmDelete() {
    setError("");

    if (!user?.uid) {
      setError("You must be signed in to delete this project.");
      return;
    }

    if (!resolvedOwnerUidForReads) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedProjectId) {
      setError("No project selected.");
      return;
    }

    try {
      setLoading(true);

      if (onDelete) {
        await onDelete(resolvedProjectId);
      } else {
        const projectRef = doc(
          db,
          "businesses",
          resolvedOwnerUidForReads,
          "Projects",
          resolvedProjectId
        );

        await setDoc(
          projectRef,
          {
            active: false,
            archived: true,
            deleted: true,
            status: "deleted",
            deletedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      clearStoredProjectId(resolvedProjectId, resolvedOwnerUidForReads);

      setOpen(false);

      if (onDeleted) {
        onDeleted();
      }

      if (redirectAfterDelete) {
        router.replace(
          buildWorkspaceRedirectHref({
            basePath: redirectAfterDelete,
            ownerUidForReads: resolvedOwnerUidForReads,
            workspaceId: resolvedWorkspaceId || resolvedOwnerUidForReads,
          })
        );
      }

      router.refresh();
    } catch (deleteError) {
      console.error("Failed to delete project:", deleteError);
      setError("Could not delete this project. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  const modalProjectName =
    cleanId(projectName) || resolvedProjectName || resolvedProjectId;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError("");
          setOpen(true);
        }}
        className={clsx(
          "inline-flex h-9 items-center justify-center rounded-full bg-[#FFE9E7] px-4 text-sm font-medium text-[#D93025] transition-all hover:bg-[#FFDAD6] active:scale-[0.99]",
          className
        )}
      >
        {buttonLabel}
      </button>

      <DeleteProjectModal
        open={open}
        loading={loading}
        error={error}
        title={title}
        confirmTitle={confirmTitle}
        confirmDescription={description || confirmDescription}
        projectName={modalProjectName}
        onClose={() => {
          if (loading) return;
          setOpen(false);
        }}
        onDelete={handleConfirmDelete}
      />
    </>
  );
}