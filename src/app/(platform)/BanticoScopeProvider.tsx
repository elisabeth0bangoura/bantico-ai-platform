"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  type DocumentData,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";

export type BanticoRole =
  | "owner"
  | "admin"
  | "member"
  | "client"
  | null;

export type BanticoAccessScope =
  | "all_projects"
  | "specific_projects"
  | string
  | null;

export type BanticoScopeSource =
  | "url"
  | "localStorage"
  | "membership"
  | "manual"
  | "none";

export type BanticoScopeState = {
  /**
   * The signed-in Firebase Authentication user.
   * This never changes when switching workspaces.
   */
  authUid: string | null;

  /**
   * The active workspace document ID.
   *
   * Use this for workspace-owned data:
   * workspaces/{workspaceId}/Lists/{listId}
   */
  workspaceId: string | null;

  /**
   * Temporary compatibility aliases for older Bantico code.
   * They now point to workspaceId, not authUid.
   */
  ownerUidForReads: string | null;
  ownerUid: string | null;
  businessId: string | null;

  projectIdForReads: string | null;
  projectId: string | null;

  role: BanticoRole;
  workspaceRole: BanticoRole;
  accessScope: BanticoAccessScope;
  projectIds: string[];

  loading: boolean;
  isReady: boolean;
  source: BanticoScopeSource;

  setScope: (
    patch: Partial<BanticoScopeWritablePatch>,
    options?: ScopeUpdateOptions,
  ) => void;

  switchWorkspace: (
    nextWorkspaceId: string | null | undefined,
    options?: ScopeUpdateOptions,
  ) => Promise<void>;

  switchProject: (
    nextProjectId: string | null | undefined,
    options?: ScopeUpdateOptions,
  ) => void;

  refreshScope: () => void;
};

type BanticoScopeWritablePatch = Omit<
  BanticoScopeState,
  | "loading"
  | "isReady"
  | "setScope"
  | "switchWorkspace"
  | "switchProject"
  | "refreshScope"
>;

type ScopeUpdateOptions = {
  replaceUrl?: boolean;
  persist?: boolean;
};

type WorkspaceMembership = {
  workspaceId: string;
  role: BanticoRole;
  accessScope: BanticoAccessScope;
  projectIds: string[];
  active?: boolean;
  default?: boolean;
  lastOpenedAt?: unknown;
  createdAt?: unknown;
};

const PROJECT_PARAM_KEYS = [
  "projectId",
  "projectIdForReads",
  "project",
  "pid",
  "project_id",
  "activeProjectId",
  "selectedProjectId",
  "currentProjectId",
  "projectSlug",
];

const WORKSPACE_PARAM_KEYS = [
  "workspaceId",
  "workspace",
  "activeWorkspaceId",
  "selectedWorkspaceId",
  "currentWorkspaceId",
  "wid",

  // Legacy URL aliases.
  "ownerUid",
  "ownerUidForReads",
  "businessId",
];

const WORKSPACE_STORAGE_KEY = "bantico:selectedWorkspaceId";
const PROJECT_STORAGE_KEY = "bantico:selectedProjectId";
const WORKSPACE_CHANGE_EVENT = "bantico:workspace-changed";
const PROJECT_CHANGE_EVENT = "bantico:project-changed";

const emptyScopeBase = {
  authUid: null,
  workspaceId: null,
  ownerUidForReads: null,
  ownerUid: null,
  businessId: null,
  projectIdForReads: null,
  projectId: null,
  role: null,
  workspaceRole: null,
  accessScope: null,
  projectIds: [],
  loading: true,
  isReady: false,
  source: "none" as const,
};

const BanticoScopeContext =
  createContext<BanticoScopeState | null>(null);

const defaultProjectCache = new Map<string, string | null>();

export function BanticoScopeProvider({
  children,
}: {
  children: ReactNode;
}) {
  const searchParams = useSearchParams();
  const searchParamsKey = searchParams.toString();

  const [authUser, setAuthUser] = useState<User | null>(
    () => auth.currentUser,
  );
  const [authReady, setAuthReady] = useState(
    Boolean(auth.currentUser),
  );
  const [refreshIndex, setRefreshIndex] = useState(0);

  const [scope, setScopeState] = useState<
    Omit<
      BanticoScopeState,
      | "setScope"
      | "switchWorkspace"
      | "switchProject"
      | "refreshScope"
    >
  >({
    ...emptyScopeBase,
  });

  const scopeRef = useRef(scope);
  const resolveRunRef = useRef(0);

  useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  const urlSnapshot = useMemo(() => {
    const params = new URLSearchParams(searchParamsKey);

    return {
      workspaceId: cleanId(
        firstParam(params, WORKSPACE_PARAM_KEYS),
      ),
      projectId: cleanId(
        firstParam(params, PROJECT_PARAM_KEYS),
      ),
    };
  }, [searchParamsKey]);

  const persistScope = useCallback(
    (nextScope: Partial<BanticoScopeState>) => {
      if (typeof window === "undefined") return;

      const workspaceId = cleanId(nextScope.workspaceId);
      const projectId = cleanId(
        nextScope.projectIdForReads ??
          nextScope.projectId,
      );

      try {
        if (workspaceId) {
          window.localStorage.setItem(
            WORKSPACE_STORAGE_KEY,
            workspaceId,
          );

          window.localStorage.setItem(
            "workspaceId",
            workspaceId,
          );

          window.localStorage.setItem(
            "selectedWorkspaceId",
            workspaceId,
          );

          // Legacy compatibility.
          window.localStorage.setItem(
            "ownerUid",
            workspaceId,
          );
          window.localStorage.setItem(
            "ownerUidForReads",
            workspaceId,
          );
          window.localStorage.setItem(
            "businessId",
            workspaceId,
          );
        }

        if (projectId) {
          window.localStorage.setItem(
            PROJECT_STORAGE_KEY,
            projectId,
          );

          window.localStorage.setItem(
            `bantico:${workspaceId}:selectedProjectId`,
            projectId,
          );

          window.localStorage.setItem(
            "projectId",
            projectId,
          );
          window.localStorage.setItem(
            "projectIdForReads",
            projectId,
          );
          window.localStorage.setItem(
            "selectedProjectId",
            projectId,
          );
          window.localStorage.setItem(
            "currentProjectId",
            projectId,
          );
          window.localStorage.setItem(
            "activeProjectId",
            projectId,
          );
        }
      } catch {
        // Ignore browser storage failures.
      }
    },
    [],
  );

  const replaceUrlScope = useCallback(
    (nextScope: Partial<BanticoScopeState>) => {
      if (typeof window === "undefined") return;

      const workspaceId = cleanId(nextScope.workspaceId);
      const projectId = cleanId(
        nextScope.projectIdForReads ??
          nextScope.projectId,
      );

      const currentUrl = new URL(window.location.href);
      const params = new URLSearchParams(
        currentUrl.search,
      );

      for (const key of WORKSPACE_PARAM_KEYS) {
        params.delete(key);
      }

      for (const key of PROJECT_PARAM_KEYS) {
        params.delete(key);
      }

      if (workspaceId) {
        params.set("workspaceId", workspaceId);
      }

      if (projectId) {
        params.set("projectId", projectId);
        params.set(
          "projectIdForReads",
          projectId,
        );
      }

      const nextQuery = params.toString();
      const nextUrl =
        `${currentUrl.pathname}` +
        `${nextQuery ? `?${nextQuery}` : ""}` +
        `${currentUrl.hash || ""}`;

      const currentPathWithQuery =
        `${currentUrl.pathname}` +
        `${currentUrl.search}` +
        `${currentUrl.hash || ""}`;

      if (nextUrl !== currentPathWithQuery) {
        window.history.replaceState(
          window.history.state,
          "",
          nextUrl,
        );
      }
    },
    [],
  );

  const emitWorkspaceChange = useCallback(
    (nextScope: Partial<BanticoScopeState>) => {
      if (typeof window === "undefined") return;

      const workspaceId = cleanId(
        nextScope.workspaceId,
      );

      if (!workspaceId) return;

      window.dispatchEvent(
        new CustomEvent(WORKSPACE_CHANGE_EVENT, {
          detail: {
            source: "BanticoScopeProvider",
            authUid: cleanId(nextScope.authUid),
            workspaceId,
            workspaceRole: nextScope.workspaceRole,
          },
        }),
      );
    },
    [],
  );

  const emitProjectChange = useCallback(
    (nextScope: Partial<BanticoScopeState>) => {
      if (typeof window === "undefined") return;

      const projectId =
        cleanId(nextScope.projectIdForReads) ??
        cleanId(nextScope.projectId);

      if (!projectId) return;

      window.dispatchEvent(
        new CustomEvent(PROJECT_CHANGE_EVENT, {
          detail: {
            source: "BanticoScopeProvider",
            authUid: cleanId(nextScope.authUid),
            workspaceId: cleanId(
              nextScope.workspaceId,
            ),
            projectId,
            projectIdForReads: projectId,
          },
        }),
      );
    },
    [],
  );

  const setScope = useCallback(
    (
      patch: Partial<BanticoScopeWritablePatch>,
      options: ScopeUpdateOptions = {},
    ) => {
      const previous = scopeRef.current;

      const nextWorkspaceId =
        cleanId(patch.workspaceId) ??
        cleanId(patch.businessId) ??
        cleanId(patch.ownerUidForReads) ??
        cleanId(patch.ownerUid) ??
        previous.workspaceId;

      const nextProjectId =
        cleanId(patch.projectIdForReads) ??
        cleanId(patch.projectId) ??
        previous.projectIdForReads;

      const next: Omit<
        BanticoScopeState,
        | "setScope"
        | "switchWorkspace"
        | "switchProject"
        | "refreshScope"
      > = {
        ...previous,
        ...patch,

        authUid:
          previous.authUid ??
          auth.currentUser?.uid ??
          null,

        workspaceId: nextWorkspaceId,

        // Legacy compatibility aliases.
        ownerUidForReads: nextWorkspaceId,
        ownerUid: nextWorkspaceId,
        businessId: nextWorkspaceId,

        projectIdForReads: nextProjectId,
        projectId: nextProjectId,

        role:
          normalizeRole(patch.role) ??
          previous.role ??
          null,

        workspaceRole:
          normalizeRole(patch.workspaceRole) ??
          normalizeRole(patch.role) ??
          previous.workspaceRole ??
          null,

        accessScope:
          patch.accessScope ??
          previous.accessScope ??
          "all_projects",

        projectIds: normalizeProjectIds(
          patch.projectIds ?? previous.projectIds,
        ),

        loading: false,
        isReady: Boolean(nextWorkspaceId),
        source: "manual",
      };

      const workspaceChanged =
        previous.workspaceId !== next.workspaceId;

      const projectChanged =
        previous.projectIdForReads !==
        next.projectIdForReads;

      scopeRef.current = next;

      setScopeState((current) => {
        if (scopeStateEquals(current, next)) {
          return current;
        }

        return next;
      });

      if (options.persist !== false) {
        persistScope(next);
      }

      if (options.replaceUrl === true) {
        replaceUrlScope(next);
      }

      if (workspaceChanged) {
        emitWorkspaceChange(next);
      }

      if (projectChanged) {
        emitProjectChange(next);
      }
    },
    [
      emitProjectChange,
      emitWorkspaceChange,
      persistScope,
      replaceUrlScope,
    ],
  );

  const switchWorkspace = useCallback(
    async (
      nextWorkspaceId: string | null | undefined,
      options: ScopeUpdateOptions = {},
    ) => {
      const workspaceId = cleanId(nextWorkspaceId);
      const authUid = auth.currentUser?.uid;

      if (!workspaceId || !authUid) return;

      const membership =
        await loadWorkspaceMembership(
          authUid,
          workspaceId,
        );

      if (!membership) {
        console.error(
          `[BanticoScopeProvider] No workspace membership for ${workspaceId}.`,
        );
        return;
      }

      const defaultProjectId =
        await loadCachedDefaultProjectId(
          workspaceId,
        );

      setScope(
        {
          workspaceId,
          ownerUidForReads: workspaceId,
          ownerUid: workspaceId,
          businessId: workspaceId,

          projectIdForReads: defaultProjectId,
          projectId: defaultProjectId,

          role: membership.role,
          workspaceRole: membership.role,
          accessScope:
            membership.accessScope ??
            "all_projects",
          projectIds: membership.projectIds,
        },
        {
          persist: options.persist ?? true,
          replaceUrl:
            options.replaceUrl ?? true,
        },
      );
    },
    [setScope],
  );

  const switchProject = useCallback(
    (
      nextProjectId: string | null | undefined,
      options?: ScopeUpdateOptions,
    ) => {
      const projectId = cleanId(nextProjectId);

      if (!projectId) return;

      setScope(
        {
          projectId,
          projectIdForReads: projectId,
        },
        {
          replaceUrl:
            options?.replaceUrl ?? false,
          persist: options?.persist ?? true,
        },
      );
    },
    [setScope],
  );

  const refreshScope = useCallback(() => {
    setRefreshIndex((value) => value + 1);
  }, []);

  useEffect(() => {
    let active = true;

    async function resolveScope() {
      const runId = ++resolveRunRef.current;

      if (!authReady) return;

      if (!authUser) {
        const next = {
          ...emptyScopeBase,
          loading: false,
          isReady: false,
        };

        if (
          !active ||
          runId !== resolveRunRef.current
        ) {
          return;
        }

        scopeRef.current = next;

        setScopeState((current) =>
          scopeStateEquals(current, next)
            ? current
            : next,
        );

        return;
      }

      setScopeState((current) => ({
        ...current,
        authUid: authUser.uid,
        loading: !current.isReady,
      }));

      const memberships =
        await loadWorkspaceMemberships(
          authUser.uid,
        );

      const storedWorkspaceId =
        readFirstLocalStorage([
          WORKSPACE_STORAGE_KEY,
          "selectedWorkspaceId",
          "workspaceId",
        ]);

      const requestedWorkspaceId =
        urlSnapshot.workspaceId ??
        storedWorkspaceId;

      const selectedMembership =
        selectWorkspaceMembership(
          memberships,
          requestedWorkspaceId,
        );

      if (!selectedMembership) {
        const next = {
          ...emptyScopeBase,
          authUid: authUser.uid,
          loading: false,
          isReady: false,
          source: "none" as const,
        };

        if (
          !active ||
          runId !== resolveRunRef.current
        ) {
          return;
        }

        scopeRef.current = next;

        setScopeState((current) =>
          scopeStateEquals(current, next)
            ? current
            : next,
        );

        return;
      }

      const workspaceId =
        selectedMembership.workspaceId;

      const storedProjectId =
        readFirstLocalStorage([
          `bantico:${workspaceId}:selectedProjectId`,
          PROJECT_STORAGE_KEY,
          "projectIdForReads",
          "projectId",
          "selectedProjectId",
          "currentProjectId",
          "activeProjectId",
        ]);

      let projectIdForReads =
        urlSnapshot.projectId ??
        storedProjectId;

      if (!projectIdForReads) {
        projectIdForReads =
          await loadCachedDefaultProjectId(
            workspaceId,
          );
      }

      const source: BanticoScopeSource =
        urlSnapshot.workspaceId ||
        urlSnapshot.projectId
          ? "url"
          : storedWorkspaceId
            ? "localStorage"
            : "membership";

      const next = {
        authUid: authUser.uid,

        workspaceId,

        // Legacy compatibility aliases.
        ownerUidForReads: workspaceId,
        ownerUid: workspaceId,
        businessId: workspaceId,

        projectIdForReads,
        projectId: projectIdForReads,

        role: selectedMembership.role,
        workspaceRole:
          selectedMembership.role,

        accessScope:
          selectedMembership.accessScope ??
          "all_projects",

        projectIds:
          selectedMembership.projectIds,

        loading: false,
        isReady: true,
        source,
      } satisfies Omit<
        BanticoScopeState,
        | "setScope"
        | "switchWorkspace"
        | "switchProject"
        | "refreshScope"
      >;

      if (
        !active ||
        runId !== resolveRunRef.current
      ) {
        return;
      }

      const previous = scopeRef.current;
      scopeRef.current = next;

      setScopeState((current) =>
        scopeStateEquals(current, next)
          ? current
          : next,
      );

      persistScope(next);

      if (
        previous.workspaceId !==
        next.workspaceId
      ) {
        emitWorkspaceChange(next);
      }

      if (
        previous.projectIdForReads !==
        next.projectIdForReads
      ) {
        emitProjectChange(next);
      }
    }

    resolveScope().catch((error) => {
      console.error(
        "[BanticoScopeProvider] Failed to resolve workspace scope:",
        error,
      );

      const fallback = {
        ...scopeRef.current,
        authUid:
          auth.currentUser?.uid ??
          scopeRef.current.authUid,
        loading: false,
        isReady: Boolean(
          scopeRef.current.workspaceId,
        ),
      };

      scopeRef.current = fallback;

      setScopeState((current) =>
        scopeStateEquals(current, fallback)
          ? current
          : fallback,
      );
    });

    return () => {
      active = false;
    };
  }, [
    authReady,
    authUser,
    emitProjectChange,
    emitWorkspaceChange,
    persistScope,
    refreshIndex,
    urlSnapshot,
  ]);

  const value = useMemo<BanticoScopeState>(
    () => ({
      ...scope,
      setScope,
      switchWorkspace,
      switchProject,
      refreshScope,
    }),
    [
      refreshScope,
      scope,
      setScope,
      switchProject,
      switchWorkspace,
    ],
  );

  return (
    <BanticoScopeContext.Provider
      value={value}
    >
      {children}
    </BanticoScopeContext.Provider>
  );
}

export function useBanticoScope() {
  const context = useContext(
    BanticoScopeContext,
  );

  if (!context) {
    throw new Error(
      "useBanticoScope must be used inside <BanticoScopeProvider />",
    );
  }

  return context;
}

async function loadWorkspaceMemberships(
  authUid: string,
): Promise<WorkspaceMembership[]> {
  const uid = cleanId(authUid);

  if (!uid) return [];

  const snapshot = await getDocs(
    collection(
      db,
      "users",
      uid,
      "workspaceMemberships",
    ),
  );

  return snapshot.docs
    .map((membershipDoc) =>
      mapMembershipDocument(
        membershipDoc.id,
        membershipDoc.data(),
      ),
    )
    .filter(
      (
        membership,
      ): membership is WorkspaceMembership =>
        Boolean(membership),
    );
}

async function loadWorkspaceMembership(
  authUid: string,
  workspaceId: string,
): Promise<WorkspaceMembership | null> {
  const uid = cleanId(authUid);
  const wid = cleanId(workspaceId);

  if (!uid || !wid) return null;

  const snapshot = await getDoc(
    doc(
      db,
      "users",
      uid,
      "workspaceMemberships",
      wid,
    ),
  );

  if (!snapshot.exists()) return null;

  return mapMembershipDocument(
    snapshot.id,
    snapshot.data(),
  );
}

function mapMembershipDocument(
  workspaceId: string,
  data: DocumentData,
): WorkspaceMembership | null {
  const id = cleanId(
    data.workspaceId ?? workspaceId,
  );

  if (!id) return null;

  return {
    workspaceId: id,
    role:
      normalizeRole(data.role) ?? "member",
    accessScope:
      cleanId(data.accessScope) ??
      "all_projects",
    projectIds: normalizeProjectIds(
      data.projectIds,
    ),
    active: Boolean(data.active),
    default: Boolean(data.default),
    lastOpenedAt: data.lastOpenedAt,
    createdAt: data.createdAt,
  };
}

function selectWorkspaceMembership(
  memberships: WorkspaceMembership[],
  requestedWorkspaceId: string | null,
) {
  if (!memberships.length) return null;

  if (requestedWorkspaceId) {
    const requested = memberships.find(
      (membership) =>
        membership.workspaceId ===
        requestedWorkspaceId,
    );

    if (requested) return requested;
  }

  return (
    memberships.find(
      (membership) => membership.active,
    ) ??
    memberships.find(
      (membership) => membership.default,
    ) ??
    [...memberships].sort((a, b) => {
      const aTime = timestampLikeToMs(
        a.lastOpenedAt ?? a.createdAt,
      );
      const bTime = timestampLikeToMs(
        b.lastOpenedAt ?? b.createdAt,
      );

      return bTime - aTime;
    })[0]
  );
}

async function loadCachedDefaultProjectId(
  workspaceId: string,
) {
  const workspace = cleanId(workspaceId);

  if (!workspace) return null;

  if (defaultProjectCache.has(workspace)) {
    return (
      defaultProjectCache.get(workspace) ??
      null
    );
  }

  try {
    const snapshot = await getDocs(
      collection(
        db,
        "workspaces",
        workspace,
        "Projects",
      ),
    );

    const projects = snapshot.docs.map(
      (projectDoc) => ({
        id: projectDoc.id,
        data: projectDoc.data(),
      }),
    );

    if (!projects.length) {
      defaultProjectCache.set(
        workspace,
        null,
      );

      return null;
    }

    const preferred =
      projects.find((project) =>
        Boolean(project.data.default),
      ) ??
      projects.find((project) =>
        Boolean(project.data.isDefault),
      ) ??
      projects.find((project) =>
        Boolean(project.data.active),
      ) ??
      projects.find((project) =>
        Boolean(project.data.current),
      ) ??
      [...projects].sort((a, b) => {
        const aTime = timestampLikeToMs(
          a.data.updatedAt ??
            a.data.createdAt,
        );

        const bTime = timestampLikeToMs(
          b.data.updatedAt ??
            b.data.createdAt,
        );

        return bTime - aTime;
      })[0];

    const projectId = cleanId(preferred?.id);

    defaultProjectCache.set(
      workspace,
      projectId,
    );

    return projectId;
  } catch (error) {
    console.warn(
      "[BanticoScopeProvider] Default project lookup failed:",
      error,
    );

    defaultProjectCache.set(
      workspace,
      null,
    );

    return null;
  }
}

function firstParam(
  searchParams: URLSearchParams,
  keys: string[],
) {
  for (const key of keys) {
    const value = cleanId(
      searchParams.get(key),
    );

    if (value) return value;
  }

  return null;
}

function cleanId(
  value: unknown,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const clean = value.trim();

  if (
    !clean ||
    clean === "undefined" ||
    clean === "null" ||
    clean === "false" ||
    clean === "[object Object]"
  ) {
    return null;
  }

  return clean;
}

function normalizeRole(
  value: unknown,
): BanticoRole {
  const role = cleanId(value);

  if (
    role === "owner" ||
    role === "admin" ||
    role === "member" ||
    role === "client"
  ) {
    return role;
  }

  return null;
}

function normalizeProjectIds(
  value: unknown,
): string[] {
  if (!Array.isArray(value)) return [];

  return Array.from(
    new Set(
      value
        .map((item) => cleanId(item))
        .filter(Boolean) as string[],
    ),
  );
}

function readFirstLocalStorage(
  keys: string[],
) {
  if (typeof window === "undefined") {
    return null;
  }

  for (const key of keys) {
    const value = cleanId(
      window.localStorage.getItem(key),
    );

    if (value) return value;
  }

  return null;
}

function timestampLikeToMs(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Date.parse(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  if (typeof value === "object") {
    const maybeTimestamp = value as {
      toDate?: () => Date;
      toMillis?: () => number;
      seconds?: number;
    };

    if (
      typeof maybeTimestamp.toMillis ===
      "function"
    ) {
      return maybeTimestamp.toMillis();
    }

    if (
      typeof maybeTimestamp.toDate ===
      "function"
    ) {
      return maybeTimestamp
        .toDate()
        .getTime();
    }

    if (
      typeof maybeTimestamp.seconds ===
      "number"
    ) {
      return (
        maybeTimestamp.seconds * 1000
      );
    }
  }

  return 0;
}

function scopeStateEquals(
  a: Omit<
    BanticoScopeState,
    | "setScope"
    | "switchWorkspace"
    | "switchProject"
    | "refreshScope"
  >,
  b: Omit<
    BanticoScopeState,
    | "setScope"
    | "switchWorkspace"
    | "switchProject"
    | "refreshScope"
  >,
) {
  return (
    a.authUid === b.authUid &&
    a.workspaceId === b.workspaceId &&
    a.ownerUidForReads ===
      b.ownerUidForReads &&
    a.ownerUid === b.ownerUid &&
    a.businessId === b.businessId &&
    a.projectIdForReads ===
      b.projectIdForReads &&
    a.projectId === b.projectId &&
    a.role === b.role &&
    a.workspaceRole ===
      b.workspaceRole &&
    a.accessScope === b.accessScope &&
    a.loading === b.loading &&
    a.isReady === b.isReady &&
    a.source === b.source &&
    a.projectIds.join("|") ===
      b.projectIds.join("|")
  );
}