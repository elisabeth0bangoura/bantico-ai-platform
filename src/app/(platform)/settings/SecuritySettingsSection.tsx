"use client";

import React, { useEffect, useMemo, useState } from "react";
import {
  Copy,
  KeyRound,
  Lock,
  RefreshCcw,
  Shield,
} from "lucide-react";
import { useParams, useSearchParams } from "next/navigation";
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

type SecuritySettingsSectionProps = {
  selectedProjectId?: string;
  ownerUidForReads?: string | null;
  businessId?: string | null;
  workspaceId?: string | null;
};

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

type BanticoScopeLike =
  | {
      ownerUidForReads?: string | null;
      ownerUid?: string | null;
      businessId?: string | null;
      workspaceId?: string | null;
      selectedWorkspaceId?: string | null;
      currentWorkspaceId?: string | null;
      activeWorkspaceId?: string | null;
      ownerBusinessId?: string | null;
      activeBusinessId?: string | null;
      selectedBusinessId?: string | null;
      panelUserId?: string | null;
      userId?: string | null;
      uid?: string | null;

      business?: { id?: string | null; businessId?: string | null } | null;
      workspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      selectedWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      currentWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;
      activeWorkspace?:
        | {
            id?: string | null;
            businessId?: string | null;
            ownerUidForReads?: string | null;
          }
        | null;

      projectIdForReads?: string | null;
      panelProjectId?: string | null;
      selectedProjectId?: string | null;
      currentProjectId?: string | null;
      activeProjectId?: string | null;
      projectId?: string | null;

      selectedProject?: { id?: string | null; projectId?: string | null } | null;
      currentProject?: { id?: string | null; projectId?: string | null } | null;
      activeProject?: { id?: string | null; projectId?: string | null } | null;
      project?: { id?: string | null; projectId?: string | null } | null;

      setPanelUserId?: (value: string) => void;
      setPanelProjectId?: (value: string) => void;
      setProjectId?: (value: string) => void;
      setSelectedProjectId?: (value: string) => void;
      setCurrentProjectId?: (value: string) => void;
      setActiveProjectId?: (value: string) => void;
    }
  | null
  | undefined;

const PROJECT_STORAGE_KEYS = [
  "bantico:selectedProjectId",
  "selectedProjectId",
  "projectId",
];

const PROJECT_CHANGE_EVENTS = [
  "bantico:project-changed",
  "bantico:selected-project-change",
  "bantico:selectedProjectChanged",
];

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanString(value: unknown) {
  const clean = String(value ?? "").trim();

  if (!clean) return "";
  if (clean === "null") return "";
  if (clean === "undefined") return "";
  if (clean === "[object Object]") return "";

  return clean;
}

function cleanProjectId(value: unknown): string {
  if (Array.isArray(value)) return cleanProjectId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanProjectId(record.projectIdForReads) ||
      cleanProjectId(record.projectId) ||
      cleanProjectId(record.selectedProjectId) ||
      cleanProjectId(record.currentProjectId) ||
      cleanProjectId(record.activeProjectId) ||
      cleanProjectId(record.defaultProjectId) ||
      cleanProjectId(record.id) ||
      cleanProjectId(record.slug) ||
      cleanProjectId(record.projectSlug)
    );
  }

  return cleanString(value);
}

function routeParamToString(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return cleanString(value[0]);
  return cleanString(value);
}

function readSearchParam(
  searchParams: ReturnType<typeof useSearchParams>,
  keys: string[]
) {
  for (const key of keys) {
    const value = cleanString(searchParams.get(key));

    if (value) return value;
  }

  return "";
}

function getOwnerUidForReadsFromScope(scope: BanticoScopeLike) {
  return cleanString(
    scope?.ownerUidForReads ||
      scope?.ownerUid ||
      scope?.businessId ||
      scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      scope?.ownerBusinessId ||
      scope?.activeBusinessId ||
      scope?.selectedBusinessId ||
      scope?.workspace?.ownerUidForReads ||
      scope?.selectedWorkspace?.ownerUidForReads ||
      scope?.currentWorkspace?.ownerUidForReads ||
      scope?.activeWorkspace?.ownerUidForReads ||
      scope?.workspace?.businessId ||
      scope?.selectedWorkspace?.businessId ||
      scope?.currentWorkspace?.businessId ||
      scope?.activeWorkspace?.businessId ||
      scope?.business?.businessId ||
      scope?.business?.id ||
      scope?.workspace?.id ||
      scope?.panelUserId ||
      scope?.userId ||
      scope?.uid ||
      ""
  );
}

function getWorkspaceIdFromScope(scope: BanticoScopeLike) {
  return cleanString(
    scope?.workspaceId ||
      scope?.selectedWorkspaceId ||
      scope?.currentWorkspaceId ||
      scope?.activeWorkspaceId ||
      scope?.workspace?.id ||
      scope?.selectedWorkspace?.id ||
      scope?.currentWorkspace?.id ||
      scope?.activeWorkspace?.id ||
      scope?.businessId ||
      scope?.ownerUidForReads ||
      ""
  );
}

function getProjectIdFromScope(scope: BanticoScopeLike) {
  return cleanProjectId(
    scope?.projectIdForReads ||
      scope?.panelProjectId ||
      scope?.selectedProjectId ||
      scope?.currentProjectId ||
      scope?.activeProjectId ||
      scope?.projectId ||
      scope?.selectedProject?.id ||
      scope?.selectedProject?.projectId ||
      scope?.currentProject?.id ||
      scope?.currentProject?.projectId ||
      scope?.activeProject?.id ||
      scope?.activeProject?.projectId ||
      scope?.project?.id ||
      scope?.project?.projectId ||
      ""
  );
}

function getStoredProjectId(ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return "";

  const cleanOwner = cleanString(ownerUidForReads);

  const keys = cleanOwner
    ? [`bantico:${cleanOwner}:selectedProjectId`, ...PROJECT_STORAGE_KEYS]
    : PROJECT_STORAGE_KEYS;

  for (const key of keys) {
    const value = cleanProjectId(window.localStorage.getItem(key));

    if (value) return value;
  }

  return "";
}

function persistSelectedProject(projectId: string, ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return;

  const cleanProject = cleanProjectId(projectId);
  const cleanOwner = cleanString(ownerUidForReads);

  if (!cleanProject) return;

  let changed = false;

  for (const key of PROJECT_STORAGE_KEYS) {
    if (window.localStorage.getItem(key) !== cleanProject) {
      window.localStorage.setItem(key, cleanProject);
      changed = true;
    }
  }

  if (cleanOwner) {
    const scopedKey = `bantico:${cleanOwner}:selectedProjectId`;

    if (window.localStorage.getItem(scopedKey) !== cleanProject) {
      window.localStorage.setItem(scopedKey, cleanProject);
      changed = true;
    }
  }

  if (!changed) return;

  for (const eventName of PROJECT_CHANGE_EVENTS) {
    window.dispatchEvent(
      new CustomEvent(eventName, { detail: { projectId: cleanProject } })
    );
  }
}

function getProjectCanonicalId(project: ProjectRow) {
  return cleanProjectId(project.projectId) || cleanProjectId(project.id);
}

function storeSelectedProject(project: ProjectRow, ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return;

  const projectId = getProjectCanonicalId(project);
  const projectName = project.projectName || project.name || "";
  const projectDomain =
    project.domainHost ||
    project.domain ||
    project.websiteUrl ||
    project.business_domain_link ||
    "";

  persistSelectedProject(projectId, ownerUidForReads);

  if (projectName) {
    window.localStorage.setItem("bantico:selectedProjectName", projectName);
  }

  if (projectDomain) {
    window.localStorage.setItem("bantico:selectedProjectDomain", projectDomain);
  }
}

function isActiveProject(project: ProjectRow) {
  const status = (project.status || "").toLowerCase();

  return (
    project.active !== false &&
    project.archived !== true &&
    project.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function resolveOwnerUidFromInputs(params: {
  ownerUidForReads?: string | null;
  businessId?: string | null;
  workspaceId?: string | null;
  searchParams: ReturnType<typeof useSearchParams>;
  routeParams: Record<string, string | string[] | undefined>;
  scope: BanticoScopeLike;
  currentUser: User | null;
}) {
  const {
    ownerUidForReads,
    businessId,
    workspaceId,
    searchParams,
    routeParams,
    scope,
    currentUser,
  } = params;

  return (
    cleanString(ownerUidForReads) ||
    cleanString(businessId) ||
    cleanString(workspaceId) ||
    readSearchParam(searchParams, [
      "ownerUidForReads",
      "ownerUid",
      "businessId",
      "business_id",
      "ownerBusinessId",
      "owner_business_id",
      "workspaceId",
      "workspace",
      "workspace_id",
      "bid",
      "wid",
    ]) ||
    routeParamToString(routeParams.ownerUidForReads) ||
    routeParamToString(routeParams.ownerUid) ||
    routeParamToString(routeParams.businessId) ||
    routeParamToString(routeParams.business) ||
    routeParamToString(routeParams.workspaceId) ||
    routeParamToString(routeParams.workspace) ||
    getOwnerUidForReadsFromScope(scope) ||
    cleanString(currentUser?.uid) ||
    ""
  );
}

function resolveWorkspaceIdFromInputs(params: {
  workspaceId?: string | null;
  businessId?: string | null;
  ownerUidForReads: string;
  searchParams: ReturnType<typeof useSearchParams>;
  routeParams: Record<string, string | string[] | undefined>;
  scope: BanticoScopeLike;
}) {
  const { workspaceId, businessId, ownerUidForReads, searchParams, routeParams, scope } =
    params;

  return (
    cleanString(workspaceId) ||
    cleanString(businessId) ||
    readSearchParam(searchParams, [
      "workspaceId",
      "workspace",
      "workspace_id",
      "wid",
    ]) ||
    routeParamToString(routeParams.workspaceId) ||
    routeParamToString(routeParams.workspace) ||
    getWorkspaceIdFromScope(scope) ||
    ownerUidForReads
  );
}

function resolveProjectIdFromInputs(params: {
  selectedProjectId?: string;
  searchParams: ReturnType<typeof useSearchParams>;
  routeParams: Record<string, string | string[] | undefined>;
  scope: BanticoScopeLike;
  ownerUidForReads: string;
}) {
  const { selectedProjectId, searchParams, routeParams, scope, ownerUidForReads } =
    params;

  return (
    cleanProjectId(selectedProjectId) ||
    cleanProjectId(
      readSearchParam(searchParams, [
        "projectIdForReads",
        "projectId",
        "project",
        "pid",
        "project_id",
        "activeProjectId",
        "selectedProjectId",
        "currentProjectId",
      ])
    ) ||
    cleanProjectId(routeParamToString(routeParams.projectId)) ||
    cleanProjectId(routeParamToString(routeParams.project)) ||
    cleanProjectId(routeParamToString(routeParams.pid)) ||
    cleanProjectId(routeParamToString(routeParams.id)) ||
    getProjectIdFromScope(scope) ||
    getStoredProjectId(ownerUidForReads) ||
    ""
  );
}

function createToken() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function getTokenFromProjectData(data: Record<string, unknown>) {
  return cleanString(
    data.projectToken || data.workspaceToken || data.trackingToken || ""
  );
}

function SoftButton({
  children,
  onClick,
  variant = "default",
  disabled = false,
  className = "",
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "default" | "danger" | "purple";
  disabled?: boolean;
  className?: string;
}) {
  const purpleStyle =
    variant === "purple"
      ? {
          backgroundColor: "#FC00DF",
          borderColor: "rgba(145,141,239,0.2)",
          boxShadow: "0 6px 18px rgba(252,0,223,0.26)",
        }
      : undefined;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      style={purpleStyle}
      className={clsx(
        "inline-flex h-10 w-full select-none items-center justify-center whitespace-nowrap rounded-full border px-4 text-sm font-medium transition active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto",
        variant === "danger"
          ? "border-[#ff4d1f]/15 bg-[#ff4d1f] text-white shadow-[0_6px_18px_rgba(255,77,31,0.18)] hover:brightness-[0.98]"
          : variant === "purple"
            ? "text-white hover:brightness-[0.97]"
            : "border-black/[0.08] bg-white text-[#111111] shadow-[0_1px_0_rgba(0,0,0,0.02)] hover:bg-black/[0.02]",
        className
      )}
    >
      {children}
    </button>
  );
}

function SectionCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description?: string;
  children?: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="w-full overflow-hidden rounded-2xl border border-black/[0.06] bg-white shadow-sm">
      <div className="px-4 py-5 sm:px-6">
        <h3 className="text-[15px] font-semibold tracking-[-0.02em] text-[#121212]">
          {title}
        </h3>

        {description ? (
          <p className="mt-1 max-w-full text-[13px] leading-5 text-black/40 sm:max-w-[560px]">
            {description}
          </p>
        ) : null}

        {children ? <div className="mt-4">{children}</div> : null}
      </div>

      {footer ? (
        <div className="flex flex-col items-stretch gap-3 border-t border-black/[0.05] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

function StatusPill({
  children,
  tone = "neutral",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "good";
}) {
  return (
    <div
      className={clsx(
        "inline-flex h-7 shrink-0 items-center justify-center rounded-full px-2.5 text-[11px] font-medium",
        tone === "good"
          ? "bg-[#ecfff2] text-[#109c52]"
          : "bg-black/[0.04] text-black/45"
      )}
    >
      {children}
    </div>
  );
}

function SecurityRow({
  icon,
  title,
  description,
  right,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex w-full flex-col gap-3 rounded-[20px] bg-[#fcfcfc] px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 items-start gap-3 sm:items-center">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/[0.05]">
          {icon}
        </div>

        <div className="min-w-0 flex-1">
          <div className="text-[14px] font-medium leading-5 text-[#111111]">
            {title}
          </div>

          <div className="mt-0.5 text-[12px] leading-5 text-black/40">
            {description}
          </div>
        </div>
      </div>

      {right ? <div className="shrink-0 pl-[52px] sm:pl-0">{right}</div> : null}
    </div>
  );
}

function ReadonlyField({ value }: { value: string }) {
  return (
    <div className="flex min-h-[52px] w-full items-center break-all rounded-2xl bg-[#f6f6f7] px-4 py-3 text-[13px] leading-5 text-black/58 shadow-inner shadow-black/[0.02] sm:text-[14px]">
      {value}
    </div>
  );
}

export default function SecuritySettingsSection({
  selectedProjectId,
  ownerUidForReads: ownerUidForReadsProp,
  businessId: businessIdProp,
  workspaceId: workspaceIdProp,
}: SecuritySettingsSectionProps) {
  const searchParams = useSearchParams();
  const routeParams = useParams() as Record<string, string | string[] | undefined>;
  const banticoScope = useBanticoScope() as BanticoScopeLike;

  const [user, setUser] = useState<User | null>(auth.currentUser ?? null);
  const [authReady, setAuthReady] = useState(false);

  const ownerUidForReads = useMemo(() => {
    return resolveOwnerUidFromInputs({
      ownerUidForReads: ownerUidForReadsProp,
      businessId: businessIdProp,
      workspaceId: workspaceIdProp,
      searchParams,
      routeParams,
      scope: banticoScope,
      currentUser: user,
    });
  }, [
    ownerUidForReadsProp,
    businessIdProp,
    workspaceIdProp,
    searchParams,
    routeParams,
    banticoScope,
    user,
  ]);

  const workspaceId = useMemo(() => {
    return resolveWorkspaceIdFromInputs({
      workspaceId: workspaceIdProp,
      businessId: businessIdProp,
      ownerUidForReads,
      searchParams,
      routeParams,
      scope: banticoScope,
    });
  }, [
    workspaceIdProp,
    businessIdProp,
    ownerUidForReads,
    searchParams,
    routeParams,
    banticoScope,
  ]);

  const preferredProjectId = useMemo(() => {
    return resolveProjectIdFromInputs({
      selectedProjectId,
      searchParams,
      routeParams,
      scope: banticoScope,
      ownerUidForReads,
    });
  }, [selectedProjectId, searchParams, routeParams, banticoScope, ownerUidForReads]);

  const [projectSelectionReady, setProjectSelectionReady] = useState(false);
  const [tokenReady, setTokenReady] = useState(false);
  const [resolvedProjectId, setResolvedProjectId] = useState("");
  const [projectToken, setProjectToken] = useState("");
  const [rotating, setRotating] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser ?? null);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    setProjectSelectionReady(false);
    setResolvedProjectId("");

    if (!authReady) return;

    const readOwnerUid = ownerUidForReads || user?.uid || "";

    if (!readOwnerUid) {
      setProjectSelectionReady(true);
      return;
    }

    let cancelled = false;

    const projectsRef = collection(db, "businesses", readOwnerUid, "Projects");

    const unsubscribe = onSnapshot(
      projectsRef,
      (snapshot) => {
        if (cancelled) return;

        const projects = snapshot.docs
          .map((projectDoc) => ({
            id: projectDoc.id,
            ...(projectDoc.data() as DocumentData),
          }))
          .filter(isActiveProject) as ProjectRow[];

        const wantedProject = preferredProjectId
          ? projects.find((project) => {
              const canonicalId = getProjectCanonicalId(project);

              return (
                canonicalId === preferredProjectId ||
                project.id === preferredProjectId
              );
            })
          : null;

        if (wantedProject) {
          const projectId = getProjectCanonicalId(wantedProject);

          storeSelectedProject(wantedProject, readOwnerUid);
          setResolvedProjectId(projectId);
          setProjectSelectionReady(true);

          banticoScope?.setPanelUserId?.(readOwnerUid);
          banticoScope?.setPanelProjectId?.(projectId);
          banticoScope?.setProjectId?.(projectId);
          banticoScope?.setSelectedProjectId?.(projectId);
          banticoScope?.setCurrentProjectId?.(projectId);
          banticoScope?.setActiveProjectId?.(projectId);

          return;
        }

        if (preferredProjectId) {
          persistSelectedProject(preferredProjectId, readOwnerUid);
          setResolvedProjectId(preferredProjectId);
          setProjectSelectionReady(true);

          banticoScope?.setPanelUserId?.(readOwnerUid);
          banticoScope?.setPanelProjectId?.(preferredProjectId);
          banticoScope?.setProjectId?.(preferredProjectId);
          banticoScope?.setSelectedProjectId?.(preferredProjectId);
          banticoScope?.setCurrentProjectId?.(preferredProjectId);
          banticoScope?.setActiveProjectId?.(preferredProjectId);

          return;
        }

        const storedProjectId = getStoredProjectId(readOwnerUid);

        const storedProject = storedProjectId
          ? projects.find((project) => {
              const canonicalId = getProjectCanonicalId(project);

              return (
                canonicalId === storedProjectId || project.id === storedProjectId
              );
            })
          : null;

        if (storedProject) {
          const projectId = getProjectCanonicalId(storedProject);

          storeSelectedProject(storedProject, readOwnerUid);
          setResolvedProjectId(projectId);
          setProjectSelectionReady(true);

          banticoScope?.setPanelUserId?.(readOwnerUid);
          banticoScope?.setPanelProjectId?.(projectId);
          banticoScope?.setProjectId?.(projectId);
          banticoScope?.setSelectedProjectId?.(projectId);
          banticoScope?.setCurrentProjectId?.(projectId);
          banticoScope?.setActiveProjectId?.(projectId);

          return;
        }

        if (projects.length === 1) {
          const onlyProject = projects[0];
          const projectId = getProjectCanonicalId(onlyProject);

          storeSelectedProject(onlyProject, readOwnerUid);
          setResolvedProjectId(projectId);
          setProjectSelectionReady(true);

          banticoScope?.setPanelUserId?.(readOwnerUid);
          banticoScope?.setPanelProjectId?.(projectId);
          banticoScope?.setProjectId?.(projectId);
          banticoScope?.setSelectedProjectId?.(projectId);
          banticoScope?.setCurrentProjectId?.(projectId);
          banticoScope?.setActiveProjectId?.(projectId);

          return;
        }

        setResolvedProjectId("");
        setProjectSelectionReady(true);
      },
      (error) => {
        console.error("Failed to resolve project for security:", error);

        if (!cancelled) {
          if (preferredProjectId) {
            setResolvedProjectId(preferredProjectId);
          } else {
            setResolvedProjectId("");
          }

          setProjectSelectionReady(true);
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    authReady,
    user?.uid,
    ownerUidForReads,
    preferredProjectId,
    banticoScope,
  ]);

  useEffect(() => {
    setTokenReady(false);
    setProjectToken("");

    const readOwnerUid = ownerUidForReads || user?.uid || "";

    if (!readOwnerUid || !resolvedProjectId || !projectSelectionReady) {
      setTokenReady(true);
      return;
    }

    let creatingToken = false;
    let cancelled = false;

    const projectRef = doc(
      db,
      "businesses",
      readOwnerUid,
      "Projects",
      resolvedProjectId
    );

    const unsubscribe = onSnapshot(
      projectRef,
      async (snapshot) => {
        if (cancelled) return;

        if (!snapshot.exists()) {
          setProjectToken("");
          setTokenReady(true);
          return;
        }

        const projectData = snapshot.data() as Record<string, unknown>;
        const existingToken = getTokenFromProjectData(projectData);

        if (existingToken) {
          setProjectToken(existingToken);
          setTokenReady(true);
          return;
        }

        if (creatingToken) {
          setTokenReady(true);
          return;
        }

        creatingToken = true;

        try {
          const token = createToken();

          await setDoc(
            projectRef,
            {
              projectToken: token,
              workspaceToken: token,
              trackingToken: token,
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );

          if (!cancelled) {
            setProjectToken(token);
            setTokenReady(true);
          }
        } catch (error) {
          console.error("Failed to create project security token:", error);

          if (!cancelled) {
            setProjectToken("");
            setTokenReady(true);
          }
        }
      },
      (error) => {
        console.error("Failed to load project security token:", error);

        if (!cancelled) {
          setProjectToken("");
          setTokenReady(true);
        }
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [
    user?.uid,
    ownerUidForReads,
    projectSelectionReady,
    resolvedProjectId,
  ]);

  async function handleCopy(value: string) {
    if (!value) return;

    try {
      await navigator.clipboard.writeText(value);
    } catch {}
  }

  async function handleRotateToken() {
    const readOwnerUid = ownerUidForReads || user?.uid || "";

    if (!readOwnerUid || !resolvedProjectId || rotating) return;

    try {
      setRotating(true);

      const token = createToken();

      const projectRef = doc(
        db,
        "businesses",
        readOwnerUid,
        "Projects",
        resolvedProjectId
      );

      await setDoc(
        projectRef,
        {
          projectToken: token,
          workspaceToken: token,
          trackingToken: token,
          tokenRotatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setProjectToken(token);
    } finally {
      setRotating(false);
    }
  }

  const ready = projectSelectionReady && tokenReady;
  const canRotate = ready && Boolean(ownerUidForReads || user?.uid) && Boolean(resolvedProjectId);

  return (
    <div className="flex w-full flex-col gap-4">
   {/*   <SectionCard
        title="Credential security"
        description="Bantico should protect provider credentials and keep connected access as minimal as possible."
      >
        <div className="space-y-3">
          <SecurityRow
            icon={<Lock className="h-4 w-4 text-black/50" />}
            title="Encrypted integration credentials"
            description="API keys and provider credentials are stored server-side only and encrypted at rest."
            right={<StatusPill tone="good">Enabled</StatusPill>}
          />

          <SecurityRow
            icon={<Shield className="h-4 w-4 text-black/50" />}
            title="Read-only provider access"
            description="Use least-privilege or read-only access whenever Stripe and RevenueCat support it."
            right={<StatusPill tone="good">Required</StatusPill>}
          />
        </div>
      </SectionCard>*/}

      <SectionCard
        title="Project token"
        description="This token identifies your project when sending events from your site or app. Treat it as a sensitive workspace identifier."
        footer={
          <>
            <span className="text-[13px] leading-5 text-black/35">
              Rotate if you think it has been exposed
            </span>

            <div className="flex w-full flex-col items-stretch gap-2 sm:w-auto sm:flex-row sm:items-center">
              <SoftButton
                onClick={() => handleCopy(projectToken)}
                disabled={!projectToken}
              >
                <span className="inline-flex items-center gap-2">
                  <Copy className="h-4 w-4" />
                  Copy
                </span>
              </SoftButton>

              <SoftButton
                onClick={handleRotateToken}
                disabled={rotating || !canRotate}
              >
                <span className="inline-flex items-center gap-2">
                  <RefreshCcw
                    className={clsx("h-4 w-4", rotating && "animate-spin")}
                  />
                  {rotating ? "Rotating..." : "Rotate"}
                </span>
              </SoftButton>
            </div>
          </>
        }
      >
        <div className="space-y-4">
          <ReadonlyField
            value={
              !ready
                ? "Loading project token…"
                : projectToken ||
                  (resolvedProjectId
                    ? "No project token found"
                    : "No project selected")
            }
          />

          <div className="rounded-[20px] bg-[#fcfcfc] px-4 py-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/[0.05]">
                <KeyRound className="h-4 w-4 text-black/50" />
              </div>

              <div className="min-w-0 flex-1">
                <div className="text-[14px] font-medium leading-5 text-[#111111]">
                  Token safety
                </div>

                <div className="mt-0.5 text-[12px] leading-5 text-black/40">
                  If this token is exposed publicly in the wrong place, rotate it
                  and update your tracking setup.
                </div>
              </div>
            </div>
          </div>
        </div>
      </SectionCard>
    </div>
  );
}