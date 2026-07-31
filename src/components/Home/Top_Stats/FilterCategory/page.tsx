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
import { CircleFlag } from "react-circle-flags";
import BlurEffect from "react-progressive-blur";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  type DocumentData,
  type Unsubscribe,
} from "firebase/firestore";
import { getAuth, onAuthStateChanged } from "firebase/auth";
import { useSearchParams } from "next/navigation";

import { db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

export type FilterOption =
  | "Hostname"
  | "Page"
  | "Referrer"
  | "Country"
  | "Device"
  | "Event";

type AccessScope = "all_projects" | "specific_projects" | string;
type WorkspaceRole = "owner" | "admin" | "member" | "client" | string;

type ProjectAwareProps = {
  workspaceId?: string | null;
  workspaceIdForReads?: string | null;
  businessId?: string | null;
  businessIdForReads?: string | null;
  ownerUid?: string | null;
  ownerUidForReads?: string | null;

  projectId?: string | null;
  projectIdForReads?: string | null;
  selectedProjectId?: string | null;
  currentProjectId?: string | null;
  activeProjectId?: string | null;

  projectIds?: string[];
  accessScope?: AccessScope | null;
  workspaceRole?: WorkspaceRole | null;
  role?: WorkspaceRole | null;
  canAccessProject?: boolean;
};

type BanticoScopeLike = ProjectAwareProps & {
  uid?: string | null;
  userId?: string | null;
  authUid?: string | null;

  selectedWorkspaceId?: string | null;
  currentWorkspaceId?: string | null;
  activeWorkspaceId?: string | null;

  selectedProjectId?: string | null;
  currentProjectId?: string | null;
  activeProjectId?: string | null;

  setRightPanelContext?: (value: Record<string, unknown>) => void;
  setRightPanelScope?: (value: Record<string, unknown>) => void;
  setPanelContext?: (value: Record<string, unknown>) => void;
};

type ResolvedFilterScope = {
  uid: string | null;
  ownerUidForReads: string | null;
  workspaceIdForReads: string | null;
  businessIdForReads: string | null;
  projectIdForReads: string | null;
  projectIds: string[];
  accessScope: AccessScope | null;
  workspaceRole: WorkspaceRole | null;
  canAccessProject: boolean;
  isResolvingProject: boolean;
  rawScope: BanticoScopeLike;
};

type FilterItem = {
  label: FilterOption;
  icon: React.ReactNode;
};

type FilterValueItem = {
  label: string;
  icon?: React.ReactNode;
  countryCode?: string;
};

type DynamicFilterOptions = Partial<Record<FilterOption, FilterValueItem[]>>;

const BRANDFETCH_KEY =
  process.env.NEXT_PUBLIC_BRANDFETCH_KEY || "1idHhyM4UatCQKFblcg";

const REFERRER_BRAND_DOMAINS: Record<string, string> = {
  Google: "google.com",
  ChatGPT: "openai.com",
  Twitter: "x.com",
  X: "x.com",
  Gemini: "google.com",
  Reddit: "reddit.com",
  Bing: "bing.com",
  "toools.design": "toools.design",
  "medium.com": "medium.com",
};

const PROJECT_STORAGE_KEYS = [
  "bantico:selectedProjectId",
  "selectedProjectId",
  "projectId",
  "activeProjectId",
  "currentProjectId",
];

const WORKSPACE_STORAGE_KEYS = [
  "bantico:selectedWorkspaceId",
  "selectedWorkspaceId",
  "workspaceId",
  "businessId",
  "ownerUid",
];

const EVENT_COLLECTIONS: Array<{ label: string; path: string[] }> = [
  { label: "events", path: ["events"] },
  { label: "ApiEvents", path: ["ApiEvents"] },
  { label: "apiEvents", path: ["apiEvents"] },
  { label: "APIEvents", path: ["APIEvents"] },
  { label: "CoreEvents", path: ["CoreEvents"] },
  { label: "coreEvents", path: ["coreEvents"] },
  { label: "api_events", path: ["api_events"] },
  { label: "core_events", path: ["core_events"] },
  { label: "TrackedEvents", path: ["TrackedEvents"] },
  { label: "Tracking/current/events", path: ["Tracking", "current", "events"] },
];

const FILTER_ITEMS: FilterItem[] = [
  {
    label: "Hostname",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="square"
        />
      </svg>
    ),
  },
  {
    label: "Page",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M8 15C4.13793 15 1 13.069 1 13.069V1.96552C1 1.96552 4.62069 2.93103 8 2.93103M8 15V2.93103M8 15C11.8621 15 15 13.069 15 13.069V1.96552M8 2.93103C10.4138 2.93103 12.1034 1 12.1034 1V12.8276C12.1034 12.8276 10.4138 14.7586 8 14.7586"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    label: "Referrer",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M9.82538 10.2703C9.82538 8.91197 10.9265 7.81081 12.2848 7.81081C13.6431 7.81081 14.7443 8.91197 14.7443 10.2703M9.82538 12.5405C9.82538 13.8988 10.9265 15 12.2848 15C13.6431 15 14.7443 13.8988 14.7443 12.5405M12.2848 10.8378V11.973M7.93349 15H3.77133C2.93544 15 2.25781 14.3224 2.25781 13.4865V2.51351C2.25781 1.67762 2.93544 1 3.77133 1H11.7173C12.5532 1 13.2308 1.67762 13.2308 2.51351V5.54054M5.28484 4.02703H10.2038M5.28484 7.05405H7.17673"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
        />
      </svg>
    ),
  },
  {
    label: "Country",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M5.5929 3.31479V12.5741M10.4077 4.42591V13.6852M1.14844 12.514V5.22676C1.14844 4.7485 1.45448 4.32389 1.90819 4.17266L5.2551 3.05702C5.47479 2.98379 5.71188 2.98103 5.93323 3.04913L10.0674 4.32119C10.2888 4.38929 10.5258 4.38654 10.7455 4.31331L13.3897 3.43191C14.1092 3.19209 14.8522 3.72761 14.8522 4.48601V11.7732C14.8522 12.2515 14.5462 12.6761 14.0924 12.8274L10.7455 13.943C10.5258 14.0162 10.2888 14.019 10.0674 13.9509L5.93323 12.6788C5.71188 12.6107 5.47479 12.6134 5.2551 12.6867L2.61092 13.5681C1.89144 13.8079 1.14844 13.2724 1.14844 12.514Z"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="square"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    label: "Device",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M11.6012 11.9429H13.1441M2.34408 10.9143V3.37143C2.34408 2.61401 2.95809 2 3.71551 2H12.2869C13.0444 2 13.6584 2.61401 13.6584 3.37143V5.42857M2.34408 10.9143H0.972656V11.9429C0.972656 12.7003 1.58667 13.3143 2.34408 13.3143H9.54408M2.34408 10.9143H9.54408M13.6584 5.42857H10.9155C10.1581 5.42857 9.54408 6.04258 9.54408 6.8V12.6286C9.54408 13.386 10.1581 14 10.9155 14H13.6584C14.4158 14 15.0298 13.386 15.0298 12.6286V6.8C15.0298 6.04258 14.4158 5.42857 13.6584 5.42857Z"
          stroke="currentColor"
          strokeWidth="1.25"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
  {
    label: "Event",
    icon: (
      <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4 text-fg-2">
        <path
          d="M7.18034 1V2.15881M11.5505 2.81027L10.7311 3.62967M3.62959 10.7311L2.81018 11.5505M2.15881 7.18034H1M3.62959 3.62959L2.81018 2.81018M9.60341 14.7519L6.71743 7.21634C6.59792 6.90423 6.90423 6.59792 7.21634 6.71743L14.7519 9.60341C15.0512 9.71806 15.0887 10.1265 14.8151 10.2937L12.0883 11.9601C12.036 11.992 11.992 12.036 11.9601 12.0883L10.2937 14.8151C10.1265 15.0887 9.71806 15.0512 9.60341 14.7519Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    ),
  },
];

const DEFAULT_OPTIONS: Record<FilterOption, FilterValueItem[]> = {
  Hostname: [
    { label: "app.bantico.com" },
    { label: "bantico.com" },
    { label: "localhost" },
    { label: "preview.bantico.com" },
  ],
  Page: [
    { label: "/" },
    { label: "/pricing" },
    { label: "/signup" },
    { label: "/dashboard" },
    { label: "/blog" },
  ],
  Referrer: [
    { label: "Direct" },
    { label: "Google" },
    { label: "ChatGPT" },
    { label: "Twitter" },
    { label: "Gemini" },
    { label: "Reddit" },
    { label: "Bing" },
    { label: "toools.design" },
    { label: "medium.com" },
  ],
  Country: [
    { label: "Andorra", countryCode: "ad" },
    { label: "United Arab Emirates", countryCode: "ae" },
    { label: "Afghanistan", countryCode: "af" },
    { label: "Antigua and Barbuda", countryCode: "ag" },
    { label: "Anguilla", countryCode: "ai" },
    { label: "Albania", countryCode: "al" },
    { label: "Armenia", countryCode: "am" },
    { label: "Angola", countryCode: "ao" },
    { label: "Antarctica", countryCode: "aq" },
  ],
  Device: [{ label: "Desktop" }, { label: "Mobile" }, { label: "Tablet" }],
  Event: [
    { label: "Page view" },
    { label: "Signup started" },
    { label: "Signup completed" },
    { label: "Checkout started" },
    { label: "Purchase" },
  ],
};

const RESULTS_VIEWPORT_HEIGHT = 300;
const MENU_EASE = [0.22, 1, 0.36, 1] as const;

function useUid(): string | null {
  const [uid, setUid] = useState<string | null>(
    () => getAuth().currentUser?.uid ?? null
  );

  useEffect(() => {
    return onAuthStateChanged(getAuth(), (user) => setUid(user?.uid ?? null));
  }, []);

  return uid;
}

function cn(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanText(value: unknown) {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  return "";
}

function firstCleanString(...values: unknown[]) {
  for (const value of values) {
    const text = cleanText(value);
    if (text) return text;
  }

  return "";
}

function uniqueStrings(values: unknown[]) {
  const seen = new Set<string>();
  const result: string[] = [];

  values.forEach((value) => {
    const text = cleanText(value);

    if (!text || seen.has(text)) return;

    seen.add(text);
    result.push(text);
  });

  return result;
}

function normalizeProjectIds(value: unknown) {
  if (!Array.isArray(value)) return [];

  return uniqueStrings(
    value.map((item) => {
      if (typeof item === "string") return item;

      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;

        return (
          cleanText(record.projectId) ||
          cleanText(record.id) ||
          cleanText(record.slug)
        );
      }

      return "";
    })
  );
}

function readStorageValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = cleanText(window.localStorage.getItem(key));
      if (value) return value;
    } catch {
      // Ignore storage failures.
    }
  }

  return "";
}

function readScopedProjectStorage(ownerUidForReads?: string | null) {
  const owner = cleanText(ownerUidForReads);

  const scopedKeys = owner
    ? [
        `bantico:${owner}:selectedProjectId`,
        `bantico:${owner}:projectId`,
        `bantico:${owner}:activeProjectId`,
      ]
    : [];

  return readStorageValue([...scopedKeys, ...PROJECT_STORAGE_KEYS]);
}

function timestampLikeToMs(value: unknown) {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string") {
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
  }

  if (typeof value === "object") {
    const maybe = value as {
      seconds?: number;
      _seconds?: number;
      toDate?: () => Date;
      toMillis?: () => number;
    };

    if (typeof maybe.toMillis === "function") return maybe.toMillis();

    if (typeof maybe.toDate === "function") {
      const ms = maybe.toDate().getTime();
      return Number.isFinite(ms) ? ms : 0;
    }

    if (typeof maybe.seconds === "number") return maybe.seconds * 1000;
    if (typeof maybe._seconds === "number") return maybe._seconds * 1000;
  }

  return 0;
}

function projectSortScore(data: Record<string, unknown>) {
  const updatedAt = timestampLikeToMs(data.updatedAt);
  const createdAt = timestampLikeToMs(data.createdAt);
  const selectedAt = timestampLikeToMs(data.selectedAt);

  let score = Math.max(updatedAt, createdAt, selectedAt);

  if (data.current === true) score += 10_000_000_000_000;
  if (data.active === true) score += 9_000_000_000_000;
  if (data.default === true) score += 8_000_000_000_000;
  if (data.selected === true) score += 7_000_000_000_000;

  return score;
}

function canReadProject({
  projectIdForReads,
  accessScope,
  projectIds,
}: {
  projectIdForReads?: string | null;
  accessScope?: AccessScope | null;
  projectIds?: string[];
}) {
  const cleanProjectId = cleanText(projectIdForReads);

  if (!cleanProjectId) return false;

  if (accessScope === "specific_projects") {
    return Array.isArray(projectIds) && projectIds.includes(cleanProjectId);
  }

  return true;
}

async function projectExists(ownerUidForReads: string, projectIdForReads: string) {
  try {
    const snap = await getDoc(
      doc(db, "businesses", ownerUidForReads, "Projects", projectIdForReads)
    );

    return snap.exists();
  } catch {
    return false;
  }
}

async function findFallbackProjectId({
  ownerUidForReads,
  accessScope,
  projectIds,
}: {
  ownerUidForReads: string;
  accessScope: AccessScope | null;
  projectIds: string[];
}) {
  if (accessScope === "specific_projects") {
    for (const allowedProjectId of projectIds) {
      const exists = await projectExists(ownerUidForReads, allowedProjectId);
      if (exists) return allowedProjectId;
    }

    return projectIds[0] || "";
  }

  try {
    const snap = await getDocs(
      collection(db, "businesses", ownerUidForReads, "Projects")
    );

    const projects = snap.docs
      .map((projectDoc) => ({
        id: projectDoc.id,
        data: projectDoc.data() as Record<string, unknown>,
      }))
      .sort((a, b) => projectSortScore(b.data) - projectSortScore(a.data));

    return projects[0]?.id || "";
  } catch {
    return "";
  }
}

function useResolvedFilterScope(input: ProjectAwareProps): ResolvedFilterScope {
  const rawScope = (useBanticoScope() ?? {}) as BanticoScopeLike;
  const uid = useUid();
  const searchParams = useSearchParams();

  const routeProjectId =
    cleanText(searchParams.get("projectId")) ||
    cleanText(searchParams.get("project")) ||
    cleanText(searchParams.get("pid")) ||
    cleanText(searchParams.get("project_id")) ||
    cleanText(searchParams.get("activeProjectId")) ||
    cleanText(searchParams.get("selectedProjectId")) ||
    cleanText(searchParams.get("currentProjectId")) ||
    cleanText(searchParams.get("projectSlug")) ||
    "";

  const routeWorkspaceId =
    cleanText(searchParams.get("workspaceId")) ||
    cleanText(searchParams.get("businessId")) ||
    cleanText(searchParams.get("ownerUid")) ||
    cleanText(searchParams.get("wid")) ||
    cleanText(searchParams.get("workspace")) ||
    cleanText(searchParams.get("activeWorkspaceId")) ||
    cleanText(searchParams.get("selectedWorkspaceId")) ||
    cleanText(searchParams.get("currentWorkspaceId")) ||
    "";

  const ownerUidForReads =
    firstCleanString(
      rawScope.ownerUidForReads,
      rawScope.ownerUid,
      rawScope.businessIdForReads,
      rawScope.businessId,
      rawScope.workspaceIdForReads,
      rawScope.workspaceId,
      rawScope.selectedWorkspaceId,
      rawScope.currentWorkspaceId,
      rawScope.activeWorkspaceId,

      input.ownerUidForReads,
      input.ownerUid,
      input.businessIdForReads,
      input.businessId,
      input.workspaceIdForReads,
      input.workspaceId,

      routeWorkspaceId,
      readStorageValue(WORKSPACE_STORAGE_KEYS),
      uid
    ) || null;

  const workspaceIdForReads =
    firstCleanString(
      rawScope.workspaceIdForReads,
      rawScope.workspaceId,
      rawScope.selectedWorkspaceId,
      rawScope.currentWorkspaceId,
      rawScope.activeWorkspaceId,
      input.workspaceIdForReads,
      input.workspaceId,
      ownerUidForReads
    ) || null;

  const businessIdForReads =
    firstCleanString(
      rawScope.businessIdForReads,
      rawScope.businessId,
      input.businessIdForReads,
      input.businessId,
      ownerUidForReads
    ) || null;

  const projectIds = useMemo(
    () =>
      uniqueStrings([
        ...normalizeProjectIds(rawScope.projectIds),
        ...normalizeProjectIds(input.projectIds),
      ]),
    [rawScope.projectIds, input.projectIds]
  );

  const accessScope =
    (firstCleanString(rawScope.accessScope, input.accessScope) as
      | AccessScope
      | "") || null;

  const workspaceRole =
    firstCleanString(
      rawScope.workspaceRole,
      rawScope.role,
      input.workspaceRole,
      input.role
    ) || null;

  const storageProjectId = readScopedProjectStorage(ownerUidForReads);

  const candidateProjectIds = useMemo(
    () =>
      uniqueStrings([
        rawScope.projectIdForReads,
        rawScope.projectId,
        rawScope.currentProjectId,
        rawScope.selectedProjectId,
        rawScope.activeProjectId,

        input.projectIdForReads,
        input.projectId,
        input.selectedProjectId,
        input.currentProjectId,
        input.activeProjectId,

        routeProjectId,
        storageProjectId,
        projectIds[0],
      ]),
    [
      rawScope.projectIdForReads,
      rawScope.projectId,
      rawScope.currentProjectId,
      rawScope.selectedProjectId,
      rawScope.activeProjectId,
      input.projectIdForReads,
      input.projectId,
      input.selectedProjectId,
      input.currentProjectId,
      input.activeProjectId,
      routeProjectId,
      storageProjectId,
      projectIds,
    ]
  );

  const [projectIdForReads, setProjectIdForReads] = useState<string | null>(
    () => candidateProjectIds[0] || null
  );
  const [isResolvingProject, setIsResolvingProject] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function resolveProject() {
      if (!ownerUidForReads) {
        setProjectIdForReads(null);
        setIsResolvingProject(false);
        return;
      }

      setIsResolvingProject(true);

      for (const candidate of candidateProjectIds) {
        if (
          !canReadProject({
            projectIdForReads: candidate,
            accessScope,
            projectIds,
          })
        ) {
          continue;
        }

        const exists = await projectExists(ownerUidForReads, candidate);

        if (cancelled) return;

        if (exists) {
          setProjectIdForReads(candidate);
          setIsResolvingProject(false);
          return;
        }
      }

      const fallbackProjectId = await findFallbackProjectId({
        ownerUidForReads,
        accessScope,
        projectIds,
      });

      if (cancelled) return;

      if (fallbackProjectId) {
        const allowed = canReadProject({
          projectIdForReads: fallbackProjectId,
          accessScope,
          projectIds,
        });

        setProjectIdForReads(allowed ? fallbackProjectId : null);
        setIsResolvingProject(false);
        return;
      }

      setProjectIdForReads(null);
      setIsResolvingProject(false);
    }

    resolveProject();

    return () => {
      cancelled = true;
    };
  }, [ownerUidForReads, candidateProjectIds, accessScope, projectIds]);

  const canAccessResolvedProject =
    input.canAccessProject === false || rawScope.canAccessProject === false
      ? false
      : Boolean(
          ownerUidForReads &&
            projectIdForReads &&
            canReadProject({
              projectIdForReads,
              accessScope,
              projectIds,
            })
        );

  return {
    uid,
    ownerUidForReads,
    workspaceIdForReads,
    businessIdForReads,
    projectIdForReads,
    projectIds,
    accessScope,
    workspaceRole,
    canAccessProject: canAccessResolvedProject,
    isResolvingProject,
    rawScope,
  };
}

function useRightPanelContextBridge(scope: ResolvedFilterScope) {
  const context = useMemo(
    () => ({
      ownerUid: scope.ownerUidForReads,
      ownerUidForReads: scope.ownerUidForReads,

      workspaceId: scope.workspaceIdForReads,
      workspaceIdForReads: scope.workspaceIdForReads,

      businessId: scope.businessIdForReads,
      businessIdForReads: scope.businessIdForReads,

      projectId: scope.projectIdForReads,
      projectIdForReads: scope.projectIdForReads,
      projectIds: scope.projectIds,

      accessScope: scope.accessScope,
      workspaceRole: scope.workspaceRole,
      canAccessProject: scope.canAccessProject,
    }),
    [
      scope.ownerUidForReads,
      scope.workspaceIdForReads,
      scope.businessIdForReads,
      scope.projectIdForReads,
      scope.projectIds,
      scope.accessScope,
      scope.workspaceRole,
      scope.canAccessProject,
    ]
  );

  useEffect(() => {
    const possibleSetters = [
      scope.rawScope.setRightPanelContext,
      scope.rawScope.setRightPanelScope,
      scope.rawScope.setPanelContext,
    ];

    possibleSetters.forEach((setter) => {
      if (typeof setter !== "function") return;

      try {
        setter(context);
      } catch {
        // Ignore optional provider setter failures.
      }
    });

    if (typeof window === "undefined") return;

    try {
      if (scope.ownerUidForReads) {
        window.localStorage.setItem(
          "bantico:selectedWorkspaceId",
          scope.ownerUidForReads
        );
        window.localStorage.setItem("workspaceId", scope.ownerUidForReads);
        window.localStorage.setItem("businessId", scope.ownerUidForReads);
        window.localStorage.setItem("ownerUid", scope.ownerUidForReads);
      }

      if (scope.ownerUidForReads && scope.projectIdForReads) {
        window.localStorage.setItem(
          `bantico:${scope.ownerUidForReads}:selectedProjectId`,
          scope.projectIdForReads
        );
      }

      if (scope.projectIdForReads) {
        window.localStorage.setItem(
          "bantico:selectedProjectId",
          scope.projectIdForReads
        );
        window.localStorage.setItem("selectedProjectId", scope.projectIdForReads);
        window.localStorage.setItem("projectId", scope.projectIdForReads);
      }

      window.dispatchEvent(
        new CustomEvent("bantico:right-panel-context-change", {
          detail: context,
        })
      );

      window.dispatchEvent(
        new CustomEvent("bantico:scope-change", {
          detail: context,
        })
      );

      window.dispatchEvent(
        new CustomEvent("bantico:project-changed", {
          detail: context,
        })
      );

      window.dispatchEvent(
        new CustomEvent("bantico:selected-project-change", {
          detail: context,
        })
      );

      window.dispatchEvent(
        new CustomEvent("bantico:selectedProjectChanged", {
          detail: context,
        })
      );
    } catch {
      // Ignore browser storage/event failures.
    }
  }, [
    scope.rawScope.setRightPanelContext,
    scope.rawScope.setRightPanelScope,
    scope.rawScope.setPanelContext,
    scope.ownerUidForReads,
    scope.projectIdForReads,
    context,
  ]);
}

function cleanDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function hostnameFromMaybeUrl(value: string) {
  const raw = cleanText(value);
  if (!raw) return "";

  try {
    const url = new URL(raw);
    return url.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return raw
      .replace(/^https?:\/\//, "")
      .replace(/^www\./, "")
      .split("/")[0]
      .split("?")[0]
      .toLowerCase()
      .trim();
  }
}

function pathFromMaybeUrl(value: string) {
  const raw = cleanText(value);
  if (!raw) return "";

  if (raw.startsWith("/")) {
    return raw.split("?")[0] || "/";
  }

  try {
    const url = new URL(raw);
    return url.pathname || "/";
  } catch {
    return raw.split("?")[0] || "";
  }
}

function normalizeSourceLabel(value: string) {
  const raw = cleanText(value);
  if (!raw) return "";

  const lower = raw.toLowerCase();
  const host = hostnameFromMaybeUrl(raw);

  if (
    lower === "direct" ||
    lower === "(direct)" ||
    lower === "none" ||
    lower === "unknown" ||
    lower === "null"
  ) {
    return "Direct";
  }

  if (
    lower.includes("localhost") ||
    host.includes("localhost") ||
    host.includes("app.bantico.com") ||
    host === "bantico.com"
  ) {
    return "Bantico";
  }

  if (lower.includes("instagram") || host.includes("instagram.")) return "Instagram";
  if (lower.includes("tiktok") || host.includes("tiktok.")) return "TikTok";
  if (lower.includes("google") || host.includes("google.")) return "Google";
  if (lower.includes("facebook") || host.includes("facebook.")) return "Facebook";
  if (lower.includes("linkedin") || host.includes("linkedin.")) return "LinkedIn";
  if (lower.includes("reddit") || host.includes("reddit.")) return "Reddit";
  if (lower.includes("twitter") || host.includes("twitter.") || lower === "x" || host.includes("x.com") || host.includes("t.co")) return "X";
  if (lower.includes("youtube") || host.includes("youtube.")) return "YouTube";
  if (lower.includes("openai") || lower.includes("chatgpt") || host.includes("openai.")) return "ChatGPT";
  if (lower.includes("perplexity") || host.includes("perplexity.")) return "Perplexity";
  if (lower.includes("claude") || lower.includes("anthropic") || host.includes("anthropic.")) return "Claude";
  if (lower.includes("gemini") || host.includes("gemini.")) return "Gemini";

  if (host && host.includes(".")) return host;

  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function titleCaseWords(value: string) {
  return value
    .replace(/^core_/, "")
    .replace(/^custom_/, "")
    .replace(/[._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function normalizeDevice(value: string) {
  const raw = cleanText(value);
  if (!raw) return "";

  const lower = raw.toLowerCase();

  if (lower.includes("mobile") || lower.includes("phone") || lower.includes("iphone") || lower.includes("android")) {
    return "Mobile";
  }

  if (lower.includes("tablet") || lower.includes("ipad")) return "Tablet";
  if (lower.includes("desktop") || lower.includes("mac") || lower.includes("windows") || lower.includes("linux")) return "Desktop";

  return raw.charAt(0).toUpperCase() + raw.slice(1);
}

function getNestedText(data: DocumentData, key: string, nestedKeys: string[]) {
  const value = data[key];

  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;

  return firstCleanString(...nestedKeys.map((nestedKey) => record[nestedKey]));
}

function readEventName(data: DocumentData) {
  return firstCleanString(
    data.eventName,
    data.name,
    data.eventType,
    data.type,
    data.customEventName,
    data.action,
    data.kind,
    data.event
  );
}

function addCount(map: Map<string, number>, key: string) {
  const cleanKey = cleanText(key);
  if (!cleanKey) return;

  map.set(cleanKey, (map.get(cleanKey) ?? 0) + 1);
}

function addCountry(
  map: Map<string, { label: string; countryCode?: string; count: number }>,
  label: string,
  countryCode?: string
) {
  const cleanLabel = cleanText(label);
  const cleanCountryCode = cleanText(countryCode).toLowerCase();

  if (!cleanLabel && !cleanCountryCode) return;

  const key = cleanCountryCode || cleanLabel.toLowerCase();
  const existing = map.get(key);

  if (existing) {
    existing.count += 1;
    if (!existing.countryCode && cleanCountryCode) {
      existing.countryCode = cleanCountryCode;
    }
    return;
  }

  map.set(key, {
    label: cleanLabel || cleanCountryCode.toUpperCase(),
    countryCode: cleanCountryCode || undefined,
    count: 1,
  });
}

function mapCountToOptions(map: Map<string, number>, max = 60) {
  return Array.from(map.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      return a[0].localeCompare(b[0]);
    })
    .slice(0, max)
    .map(([label]) => ({ label }));
}

function mapCountryToOptions(
  map: Map<string, { label: string; countryCode?: string; count: number }>,
  max = 60
) {
  return Array.from(map.values())
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    })
    .slice(0, max)
    .map((item) => ({
      label: item.label,
      countryCode: item.countryCode,
    }));
}

function buildDynamicOptions(
  visitors: DocumentData[],
  events: DocumentData[]
): DynamicFilterOptions {
  const hostnames = new Map<string, number>();
  const pages = new Map<string, number>();
  const referrers = new Map<string, number>();
  const countries = new Map<
    string,
    { label: string; countryCode?: string; count: number }
  >();
  const devices = new Map<string, number>();
  const eventNames = new Map<string, number>();

  visitors.forEach((data) => {
    const hostname =
      hostnameFromMaybeUrl(
        firstCleanString(
          data.hostname,
          data.host,
          data.domain,
          data.url,
          data.href,
          data.currentUrl,
          data.pageUrl,
          data.page
        )
      ) || "";

    addCount(hostnames, hostname);

    const page = pathFromMaybeUrl(
      firstCleanString(
        data.page,
        data.path,
        data.pathname,
        data.currentPage,
        data.lastPage,
        data.url,
        data.href,
        data.currentUrl,
        data.pageUrl
      )
    );

    addCount(pages, page);

    const source = normalizeSourceLabel(
      firstCleanString(
        data.utmSource,
        data.utm_source,
        data.sourcePlatform,
        data.source,
        data.referrerSource,
        data.referrer,
        getNestedText(data, "utm", ["source", "utmSource"]),
        getNestedText(data, "sourceDetails", ["primarySource", "source"])
      )
    );

    addCount(referrers, source || "Direct");

    addCountry(
      countries,
      firstCleanString(data.country, data.countryName, data.countryLabel),
      firstCleanString(data.countryCode, data.country_code)
    );

    addCount(devices, normalizeDevice(firstCleanString(data.device, data.deviceType)));
  });

  events.forEach((data) => {
    const hostname =
      hostnameFromMaybeUrl(
        firstCleanString(
          data.hostname,
          data.host,
          data.domain,
          data.url,
          data.href,
          data.currentUrl,
          data.pageUrl,
          data.page
        )
      ) || "";

    addCount(hostnames, hostname);

    const page = pathFromMaybeUrl(
      firstCleanString(
        data.page,
        data.path,
        data.pathname,
        data.currentPage,
        data.lastPage,
        data.url,
        data.href,
        data.currentUrl,
        data.pageUrl
      )
    );

    addCount(pages, page);

    const source = normalizeSourceLabel(
      firstCleanString(
        data.utmSource,
        data.utm_source,
        data.sourcePlatform,
        data.source,
        data.referrerSource,
        data.referrer,
        getNestedText(data, "utm", ["source", "utmSource"]),
        getNestedText(data, "sourceDetails", ["primarySource", "source"])
      )
    );

    addCount(referrers, source || "Direct");

    addCountry(
      countries,
      firstCleanString(data.country, data.countryName, data.countryLabel),
      firstCleanString(data.countryCode, data.country_code)
    );

    addCount(devices, normalizeDevice(firstCleanString(data.device, data.deviceType)));

    const eventName = readEventName(data);
    addCount(eventNames, titleCaseWords(eventName || "Event"));
  });

  const result: DynamicFilterOptions = {};

  const hostnameOptions = mapCountToOptions(hostnames);
  const pageOptions = mapCountToOptions(pages);
  const referrerOptions = mapCountToOptions(referrers);
  const countryOptions = mapCountryToOptions(countries);
  const deviceOptions = mapCountToOptions(devices);
  const eventOptions = mapCountToOptions(eventNames);

  if (hostnameOptions.length) result.Hostname = hostnameOptions;
  if (pageOptions.length) result.Page = pageOptions;
  if (referrerOptions.length) result.Referrer = referrerOptions;
  if (countryOptions.length) result.Country = countryOptions;
  if (deviceOptions.length) result.Device = deviceOptions;
  if (eventOptions.length) result.Event = eventOptions;

  return result;
}

function useScopedFilterOptions(scope: ResolvedFilterScope): DynamicFilterOptions {
  const [visitors, setVisitors] = useState<DocumentData[]>([]);
  const [eventGroups, setEventGroups] = useState<Record<string, DocumentData[]>>(
    {}
  );

  useEffect(() => {
    if (
      scope.isResolvingProject ||
      !scope.canAccessProject ||
      !scope.ownerUidForReads ||
      !scope.projectIdForReads
    ) {
      setVisitors([]);
      setEventGroups({});
      return;
    }

    const visitorsRef = collection(
      db,
      "businesses",
      scope.ownerUidForReads,
      "Projects",
      scope.projectIdForReads,
      "visitors"
    );

    const unsubs: Unsubscribe[] = [];

    unsubs.push(
      onSnapshot(
        visitorsRef,
        (snap) => {
          setVisitors(
            snap.docs.map((docSnap) => ({
              id: docSnap.id,
              ...docSnap.data(),
            }))
          );
        },
        () => setVisitors([])
      )
    );

    EVENT_COLLECTIONS.forEach((definition) => {
      const eventsRef = collection(
        db,
        "businesses",
        scope.ownerUidForReads!,
        "Projects",
        scope.projectIdForReads!,
        ...definition.path
      );

      unsubs.push(
        onSnapshot(
          eventsRef,
          (snap) => {
            const rows = snap.docs.map((docSnap) => ({
              id: docSnap.id,
              sourceCollection: definition.label,
              ...docSnap.data(),
            }));

            setEventGroups((prev) => ({
              ...prev,
              [definition.label]: rows,
            }));
          },
          () => {
            setEventGroups((prev) => ({
              ...prev,
              [definition.label]: [],
            }));
          }
        )
      );
    });

    return () => {
      unsubs.forEach((unsub) => unsub());
    };
  }, [
    scope.isResolvingProject,
    scope.canAccessProject,
    scope.ownerUidForReads,
    scope.projectIdForReads,
  ]);

  const events = useMemo(() => Object.values(eventGroups).flat(), [eventGroups]);

  return useMemo(() => buildDynamicOptions(visitors, events), [visitors, events]);
}

function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/${domain}/w/64/h/64?c=${BRANDFETCH_KEY}`;
}

function getBrandDomain(category: FilterOption, label: string) {
  if (category === "Referrer") {
    if (label === "Direct") return null;
    return REFERRER_BRAND_DOMAINS[label] ?? cleanDomain(label);
  }

  if (category === "Hostname") {
    const domain = cleanDomain(label);
    if (!domain || domain === "localhost") return null;
    return domain;
  }

  return null;
}

function BrandfetchIcon({ domain }: { domain: string }) {
  const [failed, setFailed] = useState(false);

  if (failed) return <FallbackValueIcon />;

  return (
    <img
      alt=""
      src={brandfetchUrl(domain)}
      onError={() => setFailed(true)}
      className="h-4 w-4 rounded-full object-contain"
      style={{ width: 16, height: 16 }}
    />
  );
}

function ChevronRightIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="size-4">
      <path d="M6 12L10 8L6 4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}



function SearchIcon() {
  return (
    <svg color="#B3B3B3" width="16" height="16" fill="none" viewBox="0 0 16 16" className="absolute left-4 top-1/2 z-10 shrink-0 -translate-y-1/2 text-fg-1">
      <path
        d="M15 15L11.5013 11.5013M11.5013 11.5013C12.6145 10.3881 13.303 8.85018 13.303 7.15152C13.303 3.75413 10.5489 1 7.15152 1C3.75413 1 1 3.75413 1 7.15152C1 10.5489 3.75413 13.303 7.15152 13.303C8.85018 13.303 10.3881 12.6145 11.5013 11.5013Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FilterTriggerIcon() {
  return (
    <svg width={16} height={16} fill="none" viewBox="0 0 16 16">
      <path d="M1 3H15M3 8H13M5 13H11" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DirectIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16">
      <path d="M9.17647 4L13 8L9.17647 12M3 8H12.1176" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function FallbackValueIcon() {
  return (
    <svg width="16" height="16" fill="none" viewBox="0 0 16 16" className="text-fg-3">
      <path
        d="M8 15C11.866 15 15 11.866 15 8C15 4.13401 11.866 1 8 1M8 15C4.13401 15 1 11.866 1 8C1 4.13401 4.13401 1 8 1M8 15C6.22373 15 4.78378 11.866 4.78378 8C4.78378 4.13401 6.22373 1 8 1M8 15C9.77626 15 11.2162 11.866 11.2162 8C11.2162 4.13401 9.77626 1 8 1M14.8108 8H1.18919"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinecap="square"
      />
    </svg>
  );
}

type BanticoFilterDropdownProps = ProjectAwareProps & {
  value?: FilterOption | null;
  onChange?: (value: FilterOption) => void;
  onValueSelect?: (category: FilterOption, selectedValue: string) => void;
  className?: string;
  options?: Partial<Record<FilterOption, FilterValueItem[]>>;
  selectedValues?: Partial<Record<FilterOption, string>>;
  renderTrigger?: (args: { open: boolean; toggle: () => void }) => React.ReactNode;
};

export default function BanticoFilterDropdown({
  value = null,
  onChange,
  onValueSelect,
  className = "",
  options,
  selectedValues,
  renderTrigger,

  workspaceId,
  workspaceIdForReads,
  businessId,
  businessIdForReads,
  ownerUid,
  ownerUidForReads,
  projectId,
  projectIdForReads,
  selectedProjectId,
  currentProjectId,
  activeProjectId,
  projectIds,
  accessScope,
  workspaceRole,
  role,
  canAccessProject,
}: BanticoFilterDropdownProps) {
  const [open, setOpen] = useState(false);
  const [activeCategory, setActiveCategory] = useState<FilterOption | null>(null);
  const [search, setSearch] = useState("");
  const [internalSelectedValues, setInternalSelectedValues] = useState<
    Partial<Record<FilterOption, string>>
  >({});
  const [contentHeight, setContentHeight] = useState(0);
  const [showTopBlur, setShowTopBlur] = useState(false);
  const [showBottomBlur, setShowBottomBlur] = useState(false);

  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const closedPaneRef = useRef<HTMLDivElement | null>(null);
  const openPaneRef = useRef<HTMLDivElement | null>(null);
  const listViewportRef = useRef<HTMLDivElement | null>(null);

  const resolvedScope = useResolvedFilterScope({
    workspaceId,
    workspaceIdForReads,
    businessId,
    businessIdForReads,
    ownerUid,
    ownerUidForReads,
    projectId,
    projectIdForReads,
    selectedProjectId,
    currentProjectId,
    activeProjectId,
    projectIds,
    accessScope,
    workspaceRole,
    role,
    canAccessProject,
  });

  useRightPanelContextBridge(resolvedScope);

  const scopedOptions = useScopedFilterOptions(resolvedScope);

  const mergedOptions = useMemo(() => {
    const next: Record<FilterOption, FilterValueItem[]> = {
      ...DEFAULT_OPTIONS,
    };

    FILTER_ITEMS.forEach(({ label }) => {
      const dynamicItems = scopedOptions[label];
      const propItems = options?.[label];

      if (dynamicItems && dynamicItems.length > 0) {
        next[label] = dynamicItems;
      }

      if (propItems && propItems.length > 0) {
        next[label] = propItems;
      }
    });

    return next;
  }, [options, scopedOptions]);

  const mergedSelectedValues = selectedValues ?? internalSelectedValues;

  const filteredItems = useMemo(() => {
    if (!activeCategory) return [];

    const items = mergedOptions[activeCategory] ?? [];
    const q = search.trim().toLowerCase();

    if (!q) return items;

    return items.filter((item) => item.label.toLowerCase().includes(q));
  }, [activeCategory, mergedOptions, search]);

  const measureHeight = useCallback(() => {
    const currentPane = activeCategory ? openPaneRef.current : closedPaneRef.current;
    if (!currentPane) return;

    setContentHeight(currentPane.scrollHeight);
  }, [activeCategory]);

  function closeMenu() {
    setOpen(false);
    setShowTopBlur(false);
    setShowBottomBlur(false);
  }

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (!wrapperRef.current?.contains(e.target as Node)) {
        closeMenu();
      }
    }

    function handleEscape(e: KeyboardEvent) {
      if (e.key !== "Escape") return;

      if (activeCategory) {
        setActiveCategory(null);
        setSearch("");
        return;
      }

      closeMenu();
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [activeCategory]);

  useEffect(() => {
    if (!activeCategory) return;

    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 180);

    return () => window.clearTimeout(id);
  }, [activeCategory]);

  useLayoutEffect(() => {
    if (!open) return;

    const frame = window.requestAnimationFrame(measureHeight);
    const currentPane = activeCategory ? openPaneRef.current : closedPaneRef.current;

    if (typeof ResizeObserver === "undefined") {
      return () => window.cancelAnimationFrame(frame);
    }

    const observer = new ResizeObserver(measureHeight);

    if (currentPane) observer.observe(currentPane);

    return () => {
      window.cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [open, activeCategory, filteredItems.length, search, measureHeight]);

  useEffect(() => {
    if (!open) return;

    const timers = [0, 60, 140, 240, 360].map((delay) =>
      window.setTimeout(() => {
        measureHeight();
      }, delay)
    );

    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [open, activeCategory, filteredItems.length, search, measureHeight]);

  useEffect(() => {
    const el = listViewportRef.current;

    if (!open || !activeCategory || !el) {
      setShowTopBlur(false);
      setShowBottomBlur(false);
      return;
    }

    let frame = 0;
    let resizeObserver: ResizeObserver | null = null;

    const update = () => {
      const canScroll = el.scrollHeight > el.clientHeight + 1;
      const atTop = el.scrollTop <= 4;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 4;

      setShowTopBlur(canScroll && !atTop);
      setShowBottomBlur(canScroll && !atBottom);
    };

    const scheduleUpdate = () => {
      cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(update);
    };

    scheduleUpdate();

    el.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate);

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(scheduleUpdate);
      resizeObserver.observe(el);

      const firstChild = el.firstElementChild;
      if (firstChild instanceof HTMLElement) {
        resizeObserver.observe(firstChild);
      }
    }

    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
      resizeObserver?.disconnect();
    };
  }, [open, activeCategory, filteredItems.length, search]);

  function handleOpenCategory(category: FilterOption) {
    setActiveCategory(category);
    setSearch("");
    onChange?.(category);
  }


  function handleSelectValue(category: FilterOption, selectedValue: string) {
    if (!selectedValues) {
      setInternalSelectedValues((prev) => ({
        ...prev,
        [category]: selectedValue,
      }));
    }

    onValueSelect?.(category, selectedValue);
  }

  function renderValueIcon(category: FilterOption, item: FilterValueItem) {
    if (item.icon) return item.icon;

    if (category === "Country" && item.countryCode) {
      return (
        <span className="flex h-4 w-4 items-center justify-center overflow-hidden rounded-full">
          <CircleFlag countryCode={item.countryCode.toLowerCase()} height={16} />
        </span>
      );
    }

    if (category === "Referrer" && item.label === "Direct") {
      return <DirectIcon />;
    }

    const brandDomain = getBrandDomain(category, item.label);

    if (brandDomain) {
      return <BrandfetchIcon domain={brandDomain} />;
    }

    if (category === "Hostname" && item.label.toLowerCase() === "localhost") {
      return (
        <img
          alt=""
          src="/Logo_SendHug.png"
          className="h-4 w-4 rounded-full object-contain"
          style={{ width: 16, height: 16 }}
        />
      );
    }

    return <FallbackValueIcon />;
  }

  const toggle = () => setOpen((prev) => !prev);

  return (
    <div ref={wrapperRef} className={`relative inline-block ${className}`}>
      {renderTrigger ? (
        renderTrigger({ open, toggle })
      ) : (
        <button
          type="button"
          aria-label="Filter"
          onClick={toggle}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-white text-fg-2 shadow-sm transition-colors duration-150 hover:bg-bg-2"
        >
          <FilterTriggerIcon />
        </button>
      )}

      <AnimatePresence
        initial={false}
        onExitComplete={() => {
          if (!open) {
            setSearch("");
            setActiveCategory(null);
            setShowTopBlur(false);
            setShowBottomBlur(false);
            setContentHeight(0);
          }
        }}
      >
        {open ? (
          <motion.div
            key="bantico-filter-menu"
            role="presentation"
            className="absolute right-0 top-[calc(100%+8px)] z-50"
            initial={{
              opacity: 0,
              y: -6,
              scale: 0.965,
              filter: "blur(4px)",
            }}
            animate={{
              opacity: 1,
              y: 0,
              scale: 1,
              filter: "blur(0px)",
            }}
            exit={{
              opacity: 0,
              y: -5,
              scale: 0.97,
              filter: "blur(4px)",
            }}
            transition={{
              duration: 0.24,
              ease: MENU_EASE,
            }}
            style={{
              transformOrigin: "top right",
            }}
          >
            <motion.div
              role="menu"
              aria-orientation="vertical"
              className="w-[256px] min-w-[8rem] overflow-hidden rounded-lg border border-black/[0.04] bg-background text-fg-2 shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
              layout
              transition={{
                duration: 0.28,
                ease: MENU_EASE,
              }}
            >
              <motion.div
                className="overflow-hidden"
                animate={{
                  height: contentHeight || "auto",
                }}
                transition={{
                  duration: 0.28,
                  ease: MENU_EASE,
                }}
                style={{
                  clipPath: "inset(0px)",
                }}
              >
                <AnimatePresence initial={false} mode="wait">
                  {!activeCategory ? (
                    <motion.div
                      key="filter-categories"
                      ref={closedPaneRef}
                      initial={{
                        opacity: 0,
                        x: -8,
                        filter: "blur(3px)",
                      }}
                      animate={{
                        opacity: 1,
                        x: 0,
                        filter: "blur(0px)",
                      }}
                      exit={{
                        opacity: 0,
                        x: -8,
                        filter: "blur(3px)",
                      }}
                      transition={{
                        duration: 0.2,
                        ease: MENU_EASE,
                      }}
                    >
                      <div role="group" className="p-1.25">
                        <div
                          role="presentation"
                          className="px-2 pt-1.5 pb-1 text-sm font-medium text-fg-2"
                        >
                          Filter stats by
                        </div>

                        {FILTER_ITEMS.map((item) => {
                          const selectedCategory = value === item.label;

                          return (
                            <button
                              key={item.label}
                              type="button"
                              role="menuitem"
                              onClick={() => handleOpenCategory(item.label)}
                              className={cn(
                                "relative flex w-full cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm font-medium text-fg-4 outline-hidden transition-colors duration-100 ease-out",
                                "[&_svg:not([class*='text-'])]:text-fg-2 hover:bg-bg-2 hover:text-fg-4",
                                selectedCategory && "bg-bg-2 text-fg-4"
                              )}
                            >
                              <span className="relative z-10 flex w-full items-center gap-2">
                                <span className="flex flex-1 items-center gap-2">
                                  {item.icon}
                                  {item.label}
                                </span>
                                <span className="h-4 w-4 text-fg-2">
                                  <ChevronRightIcon />
                                </span>
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </motion.div>
                  ) : (
                    <motion.div
                      key={`filter-values-${activeCategory}`}
                      ref={openPaneRef}
                      initial={{
                        opacity: 0,
                        x: 8,
                        filter: "blur(3px)",
                      }}
                      animate={{
                        opacity: 1,
                        x: 0,
                        filter: "blur(0px)",
                      }}
                      exit={{
                        opacity: 0,
                        x: 8,
                        filter: "blur(3px)",
                      }}
                      transition={{
                        duration: 0.2,
                        ease: MENU_EASE,
                      }}
                    >
                      <div className="px-2 pb-2 pt-2.5 text-sm font-medium text-[#999999]">
                        {activeCategory}
                      </div>

                      <div className="relative">
                        <div className="flex h-full w-full flex-col overflow-hidden rounded-sm border-none text-fg-4">
                          <label htmlFor="bantico-filter-search" className="sr-only">
                            Search
                          </label>

                          <div className="relative flex items-center gap-2 px-2 py-1">
                            <SearchIcon />
                            <input
                              id="bantico-filter-search"
                              ref={inputRef}
                              value={search}
                              onChange={(e) => setSearch(e.target.value)}
                              autoComplete="off"
                              autoCorrect="off"
                              spellCheck={false}
                              type="text"
                              className="h-8 w-full rounded-[8px] bg-[#F5F5F5] px-3 pl-7.5 text-sm font-medium text-fg-4 outline-2 outline-transparent transition-all placeholder:text-fg-1 focus:outline-brand focus:ring-2 focus:ring-purple-2"
                            />
                          </div>

                          <div className="relative overflow-hidden">
                            <div
                              ref={listViewportRef}
                              className="overflow-y-auto overflow-x-hidden overscroll-contain px-0 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
                              style={{ maxHeight: RESULTS_VIEWPORT_HEIGHT }}
                            >
                              <div role="listbox" className="max-h-none scroll-py-1 overflow-visible">
                                <div className="overflow-hidden p-1.25 pb-2.5 text-foreground">
                                  <div role="group">
                                    {filteredItems.map((item) => {
                                      const isSelected =
                                        activeCategory &&
                                        mergedSelectedValues[activeCategory] === item.label;

                                      return (
                                        <button
                                          key={item.label}
                                          type="button"
                                          role="option"
                                          aria-selected={!!isSelected}
                                          data-selected={isSelected ? "true" : "false"}
                                          onClick={() =>
                                            activeCategory &&
                                            handleSelectValue(activeCategory, item.label)
                                          }
                                          className="relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm font-medium outline-hidden transition-colors duration-100 ease-out hover:bg-bg-2 data-[selected=true]:text-fg-4 data-[disabled=true]:pointer-events-none data-[disabled=true]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-fg-3 *:inline-block *:truncate"
                                        >
                                          <span className="pointer-events-none flex w-full items-center gap-2">
                                            <div className="flex w-full items-center justify-between gap-2">
                                              <span className="flex w-full items-center gap-2 truncate font-normal">
                                                <span
                                                  className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full"
                                                  style={{ width: 16, height: 16 }}
                                                >
                                                  {renderValueIcon(activeCategory, item)}
                                                </span>
                                                {item.label}
                                              </span>
                                            </div>
                                          </span>
                                        </button>
                                      );
                                    })}

                                    {filteredItems.length === 0 && (
                                      <div className="px-2 py-1.5 text-sm text-fg-3">
                                        No results found
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>

                            <div
                              className={cn(
                                "pointer-events-none absolute inset-x-0 top-0 z-[60] transition-opacity duration-200",
                                showTopBlur ? "opacity-100" : "opacity-0"
                              )}
                            >
                              <BlurEffect
                                position="top"
                                intensity={8}
                                className="h-10 w-full bg-gradient-to-b from-white/95 via-white/75 to-transparent"
                              />
                            </div>

                            <div
                              className={cn(
                                "pointer-events-none absolute inset-x-0 bottom-0 z-[60] transition-opacity duration-200",
                                showBottomBlur ? "opacity-100" : "opacity-0"
                              )}
                            >
                              <BlurEffect
                                position="bottom"
                                intensity={12}
                                className="h-12 w-full bg-gradient-to-t from-white/95 via-white/75 to-transparent"
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
              </motion.div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}