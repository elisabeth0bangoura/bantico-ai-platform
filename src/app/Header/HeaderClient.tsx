"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { initFlowbite } from "flowbite";
import {
  getAuth,
  onAuthStateChanged,
  signOut,
  type User,
} from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type DocumentData,
} from "firebase/firestore";
import { app, db } from "@/lib/firebaseClient";
import {
  ChevronsUpDown,
  FolderKanban,
  Globe2,
  LogOut,
  Plus,
  UsersRound,
} from "lucide-react";

const MENU_ANIM_MS = 180;
const MENU_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

type BillingLimitValue = number | "unlimited" | "custom";

type BusinessDoc = {
  id?: string;
  name?: string;
  businessName?: string;
  companyName?: string;
  business_domain_link?: string;
  email?: string;
  ownerEmail?: string;
  ownerUid?: string;

  currency?: string;
  paymentCurrency?: string;
  paymentProcessorCurrency?: string;
  revenueCurrency?: string;
  paymentProcessorId?: string;
  paymentProcessorName?: string;
  primaryRevenueProviderId?: string;
  revenueProviderIds?: string[];

  logo?: {
    storagePath?: string;
    updatedAt?: unknown;
    url?: string;
  };

  logoUrl?: string;

  integrations?: {
    stripe?: {
      connected?: boolean;
      livemode?: boolean;
      stripeAccountId?: string | null;
      updatedAt?: unknown;
    };
  };
};

type ProjectDoc = {
  id: string;
  projectId?: string;
  name?: string;
  projectName?: string;
  domain?: string;
  domainHost?: string;
  websiteUrl?: string;
  business_domain_link?: string;
  slug?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
  logo?: {
    url?: string;
    storagePath?: string;
    updatedAt?: unknown;
  };
  logoUrl?: string;
  logoStoragePath?: string;
  profileImageUrl?: string;
  imageUrl?: string;
  visitors?: number;
  createdAt?: unknown;
};

type CampaignUsageRow = {
  id: string;
  projectId: string;
  status?: string;
  state?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
};

type TeamUsageRow = {
  id: string;
  email: string;
  role: "admin" | "member" | "client";
  status: "active" | "pending";
};

type WorkspaceRole = "owner" | "admin" | "member" | "client";
type AccessScope = "all_projects" | "specific_projects" | string;

type ScopedHrefInput = {
  ownerUidForReads?: string | null;
  workspaceId?: string | null;
  businessId?: string | null;
  projectId?: string | null;
};

function Divider() {
  return <div className="h-px w-full bg-black/[0.06]" />;
}

function MenuRow({
  label,
  icon,
  href,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  href?: string;
  onClick?: () => void;
}) {
  const className =
    "flex items-center justify-between px-3 py-2 text-[14px] text-[#181925] transition-colors duration-150 hover:bg-[#F7F7F7]";

  if (href) {
    return (
      <Link
        href={href}
        onClick={onClick}
        className={className}
        style={{ WebkitFontSmoothing: "antialiased" }}
      >
        <span className="font-medium">{label}</span>
        <span className="text-[#999999]">{icon}</span>
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={`${className} w-full`}
      style={{ WebkitFontSmoothing: "antialiased" }}
    >
      <span className="font-medium">{label}</span>
      <span className="text-[#999999]">{icon}</span>
    </button>
  );
}

function ProjectDropdownRow({
  label,
  icon,
  href,
  active = false,
  onClick,
}: {
  label: string;
  icon: React.ReactNode;
  href?: string;
  active?: boolean;
  onClick?: () => void;
}) {
  const className = [
    "flex h-9 w-full items-center gap-2 rounded-[8px] px-2.5 text-[14px] font-medium text-[#181925] transition-colors duration-150 hover:bg-[#F7F7F7]",
    active ? "bg-[#F7F7F7]" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
    </>
  );

  if (href) {
    return (
      <Link
        href={href}
        onClick={onClick}
        className={className}
        style={{ WebkitFontSmoothing: "antialiased" }}
      >
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className={className}
      style={{ WebkitFontSmoothing: "antialiased" }}
    >
      {content}
    </button>
  );
}

function UsageRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-[13px] leading-none">
      <span className="text-[#999999]">{label}</span>
      <span className="font-medium text-[#181925]">{value}</span>
    </div>
  );
}

function cleanRouteId(value: unknown): string {
  if (Array.isArray(value)) return cleanRouteId(value[0]);

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeEmail(value: unknown) {
  return safeString(value).toLowerCase();
}

function normalizeStatusKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function setArrayStateIfChanged<T>(
  setter: React.Dispatch<React.SetStateAction<T[]>>,
  value: T[],
  getKey: (item: T) => string
) {
  setter((current) => {
    const currentKey = current.map(getKey).join("|");
    const nextKey = value.map(getKey).join("|");

    if (currentKey === nextKey) return current;

    return value;
  });
}

function clamp(n: number, min: number, max: number) {
  return Math.min(Math.max(n, min), max);
}

function titleCaseFromEmail(email?: string | null) {
  if (!email) return "";

  const local = email.split("@")[0] ?? "";

  return local
    .replace(/[._-]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatCount(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(Number(value || 0));
}

function formatUsage(used: number, limit: BillingLimitValue) {
  if (limit === "unlimited") return `${formatCount(used)} / ∞`;
  if (limit === "custom") return `${formatCount(used)} / custom`;
  return `${formatCount(used)} / ${formatCount(limit)}`;
}

function getLimitProgress(used: number, limit: BillingLimitValue) {
  if (limit === "unlimited" || limit === "custom") return null;
  if (limit <= 0) return used > 0 ? 100 : 0;

  return clamp((used / limit) * 100, 0, 100);
}

function billingLimitToNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function readBillingString(
  record: Record<string, unknown>,
  keys: string[],
  fallback = ""
) {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }

    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }

  return fallback;
}

function readBillingNumber(
  record: Record<string, unknown>,
  keys: string[]
): number | null {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === "number" && Number.isFinite(value)) return value;

    if (typeof value === "string" && value.trim()) {
      const parsed = Number(value);
      if (Number.isFinite(parsed)) return parsed;
    }
  }

  return null;
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function domainToWebsiteUrl(domain: string) {
  const host = normalizeDomain(domain);
  return host ? `https://${host}` : "";
}

function slugifyProjectName(value: string) {
  return (
    value
      .trim()
      .toLowerCase()
      .replace(/https?:\/\//g, "")
      .replace(/www\./g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project"
  );
}

function createToken() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function isActiveProject(project: ProjectDoc) {
  const status = normalizeStatusKey(project.status);

  return (
    project.active !== false &&
    project.archived !== true &&
    project.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function isActiveCampaignForBilling(campaign: CampaignUsageRow) {
  if (campaign.deleted === true) return false;
  if (campaign.archived === true) return false;
  if (campaign.active === false) return false;

  const status = normalizeStatusKey(campaign.status);
  const state = normalizeStatusKey(campaign.state);

  const inactiveValues = new Set([
    "archived",
    "archive",
    "deleted",
    "disabled",
    "inactive",
    "removed",
    "cancelled",
    "canceled",
    "draft",
  ]);

  if (inactiveValues.has(status)) return false;
  if (inactiveValues.has(state)) return false;

  return true;
}

function normalizeTeamRole(value: unknown): TeamUsageRow["role"] {
  if (value === "admin") return "admin";
  if (value === "client" || value === "read_only") return "client";
  return "member";
}

function normalizeTeamStatus(value: unknown): TeamUsageRow["status"] {
  return normalizeStatusKey(value) === "active" ? "active" : "pending";
}

function getProjectCanonicalId(project: ProjectDoc) {
  return cleanRouteId(project.projectId) || cleanRouteId(project.id);
}

function getProjectAliasIds(project: ProjectDoc) {
  return Array.from(
    new Set(
      [
        cleanRouteId(project.id),
        cleanRouteId(project.projectId),
        cleanRouteId(project.slug),
      ].filter(Boolean)
    )
  );
}

function getProjectDomainHost(project: ProjectDoc) {
  return normalizeDomain(
    project.domainHost ||
      project.websiteUrl ||
      project.domain ||
      project.business_domain_link ||
      project.slug ||
      ""
  );
}

function getProjectLogoUrl(project: ProjectDoc) {
  return (
    project.logo?.url ||
    project.logoUrl ||
    project.profileImageUrl ||
    project.imageUrl ||
    null
  );
}

function prettyNameFromId(value: string) {
  const clean = cleanRouteId(value);

  if (!clean) return "Project";

  return clean
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\.[a-z]{2,}$/i, "")
    .replace(/[-_]+/g, " ")
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function prettyNameFromDomain(domain: string) {
  const clean = normalizeDomain(domain);
  const first = clean.split(".")[0] || "Project";

  return prettyNameFromId(first);
}

function getProjectDisplayName(project: ProjectDoc) {
  const domainHost = getProjectDomainHost(project);

  return (
    project.name ||
    project.projectName ||
    (domainHost ? prettyNameFromDomain(domainHost) : "") ||
    prettyNameFromId(project.id) ||
    "Project"
  );
}

function getProjectAvatarSrc(project: ProjectDoc) {
  const logoUrl = getProjectLogoUrl(project);
  const domainHost = getProjectDomainHost(project);

  if (logoUrl) return logoUrl;

  if (domainHost) {
    return `/api/favicon?referrer=${encodeURIComponent(domainHost)}`;
  }

  return "/Bantico_logo.svg";
}

function normalizeRole(value: unknown): WorkspaceRole {
  if (value === "owner") return "owner";
  if (value === "admin") return "admin";
  if (value === "member") return "member";
  if (value === "client" || value === "read_only") return "client";
  return "client";
}

function getRoleLabel(role: WorkspaceRole) {
  if (role === "owner") return "Owner";
  if (role === "admin") return "Admin";
  if (role === "client") return "Client";
  return "Member";
}

function getAccessLabel({
  accessScope,
  projectCount,
}: {
  accessScope: AccessScope;
  projectCount: number;
}) {
  if (accessScope === "all_projects") return "All projects";
  if (projectCount === 1) return "1 project";
  return `${projectCount} projects`;
}

function findSelectedProject(projects: ProjectDoc[], projectId: string) {
  const safeProjectId = cleanRouteId(projectId);

  if (!safeProjectId) return null;

  const docIdMatch = projects.find(
    (project) => cleanRouteId(project.id) === safeProjectId
  );

  if (docIdMatch) return docIdMatch;

  return (
    projects.find((project) => {
      return getProjectAliasIds(project).includes(safeProjectId);
    }) || null
  );
}

function isProjectSelected(project: ProjectDoc, selectedProjectId: string) {
  const safeSelectedProjectId = cleanRouteId(selectedProjectId);

  if (!safeSelectedProjectId) return false;

  return getProjectAliasIds(project).includes(safeSelectedProjectId);
}

function teamRecordBelongsToOwner({
  docId,
  data,
  ownerUid,
  ownerEmail,
}: {
  docId: string;
  data: DocumentData;
  ownerUid: string;
  ownerEmail: string;
}) {
  if (normalizeRole(data.role) === "owner") return true;

  const cleanOwnerUid = cleanRouteId(ownerUid);
  const cleanOwnerEmail = normalizeEmail(ownerEmail);

  const recordIds = [
    docId,
    data.uid,
    data.memberUid,
    data.userId,
    data.authUid,
    data.acceptedBy,
  ]
    .map(cleanRouteId)
    .filter(Boolean);

  const recordEmails = [data.email, data.invitedEmail, data.ownerEmail]
    .map(normalizeEmail)
    .filter(Boolean);

  if (cleanOwnerUid && recordIds.includes(cleanOwnerUid)) return true;
  if (cleanOwnerEmail && recordEmails.includes(cleanOwnerEmail)) return true;

  return false;
}

function countTeamSeats(rows: TeamUsageRow[]) {
  const keys = new Set<string>();

  for (const row of rows) {
    if (row.role === "client") continue;
    if (row.status !== "active" && row.status !== "pending") continue;

    keys.add(row.email || row.id);
  }

  // Owner counts as the first team seat.
  return 1 + keys.size;
}

function countClientViewers(rows: TeamUsageRow[]) {
  const keys = new Set<string>();

  for (const row of rows) {
    if (row.role !== "client") continue;
    if (row.status !== "active" && row.status !== "pending") continue;

    keys.add(row.email || row.id);
  }

  return keys.size;
}

function applyCanonicalScopeParams(
  params: URLSearchParams,
  scope: ScopedHrefInput
) {
  const ownerUidForReads = cleanRouteId(scope.ownerUidForReads);
  const workspaceId = cleanRouteId(scope.workspaceId) || ownerUidForReads;
  const businessId = cleanRouteId(scope.businessId) || ownerUidForReads;
  const projectId = cleanRouteId(scope.projectId);

  params.delete("workspace");
  params.delete("activeWorkspaceId");
  params.delete("selectedWorkspaceId");
  params.delete("currentWorkspaceId");
  params.delete("wid");

  params.delete("project");
  params.delete("pid");
  params.delete("project_id");
  params.delete("activeProjectId");
  params.delete("selectedProjectId");
  params.delete("currentProjectId");

  if (ownerUidForReads) {
    params.set("ownerUid", ownerUidForReads);
    params.set("ownerUidForReads", ownerUidForReads);
  } else {
    params.delete("ownerUid");
    params.delete("ownerUidForReads");
  }

  if (workspaceId) {
    params.set("workspaceId", workspaceId);
  } else {
    params.delete("workspaceId");
  }

  if (businessId) {
    params.set("businessId", businessId);
  } else {
    params.delete("businessId");
  }

  if (projectId) {
    params.set("projectId", projectId);
    params.set("projectIdForReads", projectId);
  } else {
    params.delete("projectId");
    params.delete("projectIdForReads");
  }
}

function buildScopedHref(path: string, scope: ScopedHrefInput) {
  const params = new URLSearchParams();

  applyCanonicalScopeParams(params, scope);

  const queryString = params.toString();

  return queryString ? `${path}?${queryString}` : path;
}

function persistSelectedProjectNow({
  ownerUidForReads,
  workspaceId,
  businessId,
  projectId,
}: {
  ownerUidForReads: string;
  workspaceId: string;
  businessId: string;
  projectId: string;
}) {
  if (typeof window === "undefined") return;

  try {
    window.localStorage.setItem("ownerUid", ownerUidForReads);
    window.localStorage.setItem("ownerUidForReads", ownerUidForReads);
    window.localStorage.setItem("workspaceId", workspaceId);
    window.localStorage.setItem("selectedWorkspaceId", workspaceId);
    window.localStorage.setItem("businessId", businessId);
    window.localStorage.setItem("bantico:selectedWorkspaceId", workspaceId);
    window.localStorage.setItem("bantico:workspaceId", workspaceId);
    window.localStorage.setItem("bantico:ownerUid", ownerUidForReads);

    window.localStorage.setItem("projectId", projectId);
    window.localStorage.setItem("projectIdForReads", projectId);
    window.localStorage.setItem("selectedProjectId", projectId);
    window.localStorage.setItem("currentProjectId", projectId);
    window.localStorage.setItem("activeProjectId", projectId);
    window.localStorage.setItem("bantico:selectedProjectId", projectId);

    window.localStorage.setItem(
      `bantico:${workspaceId}:selectedProjectId`,
      projectId
    );

    window.localStorage.setItem(
      `bantico:${ownerUidForReads}:selectedProjectId`,
      projectId
    );

    window.dispatchEvent(
      new CustomEvent("bantico:project-changed", {
        detail: { projectId, ownerUidForReads, workspaceId, businessId },
      })
    );

    window.dispatchEvent(
      new CustomEvent("bantico:selected-project-change", {
        detail: { projectId, ownerUidForReads, workspaceId, businessId },
      })
    );

    window.dispatchEvent(
      new CustomEvent("bantico:selectedProjectChanged", {
        detail: { projectId, ownerUidForReads, workspaceId, businessId },
      })
    );
  } catch {}
}


type LocalScopePatch = {
  ownerUidForReads?: string | null;
  ownerUid?: string | null;
  workspaceId?: string | null;
  businessId?: string | null;
  projectIdForReads?: string | null;
  projectId?: string | null;
  role?: WorkspaceRole;
  accessScope?: AccessScope;
  projectIds?: string[];
};

type LocalScopeState = {
  ownerUidForReads: string;
  workspaceId: string;
  businessId: string;
  projectIdForReads: string;
  projectId: string;
  role: WorkspaceRole;
  accessScope: AccessScope;
  projectIds: string[];
  loading: boolean;
  isReady: boolean;
};

const LOCAL_BILLING_FALLBACK = {
  getLimit: (_key: string): BillingLimitValue => "unlimited",
  planName: "Current",
  planKey: "current",
  status: "active",
  loading: false,
  isSubscribed: true,
  isInternal: true,
  cancelAtPeriodEnd: false,
} as const;

function readLocalStorageValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    const value = cleanRouteId(window.localStorage.getItem(key));
    if (value) return value;
  }

  return "";
}

function useLocalBanticoScope() {
  const [scope, setLocalScope] = useState<LocalScopeState>({
    ownerUidForReads: "",
    workspaceId: "",
    businessId: "",
    projectIdForReads: "",
    projectId: "",
    role: "owner",
    accessScope: "all_projects",
    projectIds: [],
    loading: true,
    isReady: false,
  });

  useEffect(() => {
    const auth = getAuth(app);

    const hydrateScope = (firebaseUser: User | null) => {
      const params =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search)
          : new URLSearchParams();

      const ownerUidForReads =
        cleanRouteId(params.get("ownerUidForReads")) ||
        cleanRouteId(params.get("ownerUid")) ||
        readLocalStorageValue([
          "ownerUidForReads",
          "ownerUid",
          "bantico:ownerUid",
        ]) ||
        cleanRouteId(firebaseUser?.uid);

      const workspaceId =
        cleanRouteId(params.get("workspaceId")) ||
        readLocalStorageValue([
          "workspaceId",
          "selectedWorkspaceId",
          "bantico:selectedWorkspaceId",
          "bantico:workspaceId",
        ]) ||
        ownerUidForReads;

      const businessId =
        cleanRouteId(params.get("businessId")) ||
        readLocalStorageValue(["businessId"]) ||
        workspaceId ||
        ownerUidForReads;

      const projectId =
        cleanRouteId(params.get("projectId")) ||
        cleanRouteId(params.get("projectIdForReads")) ||
        readLocalStorageValue([
          "projectId",
          "projectIdForReads",
          "selectedProjectId",
          "currentProjectId",
          "activeProjectId",
          "bantico:selectedProjectId",
        ]);

      const savedRole =
        typeof window !== "undefined"
          ? window.localStorage.getItem("bantico:role") || ""
          : "";

      const savedAccessScope =
        typeof window !== "undefined"
          ? window.localStorage.getItem("bantico:accessScope") || ""
          : "";

      let projectIds: string[] = [];

      if (typeof window !== "undefined") {
        try {
          const parsed = JSON.parse(
            window.localStorage.getItem("bantico:projectIds") || "[]"
          );
          projectIds = Array.isArray(parsed)
            ? parsed.map(cleanRouteId).filter(Boolean)
            : [];
        } catch {
          projectIds = [];
        }
      }

      setLocalScope({
        ownerUidForReads,
        workspaceId,
        businessId,
        projectIdForReads: projectId,
        projectId,
        role: savedRole ? normalizeRole(savedRole) : "owner",
        accessScope: savedAccessScope || "all_projects",
        projectIds,
        loading: false,
        isReady: Boolean(ownerUidForReads),
      });
    };

    hydrateScope(auth.currentUser);
    const unsubscribe = onAuthStateChanged(auth, hydrateScope);

    return () => unsubscribe();
  }, []);

  const setScope = React.useCallback(
    (next: LocalScopePatch, _options?: unknown) => {
      setLocalScope((current) => {
        const ownerUidForReads =
          cleanRouteId(next.ownerUidForReads) ||
          cleanRouteId(next.ownerUid) ||
          current.ownerUidForReads;

        const workspaceId =
          cleanRouteId(next.workspaceId) ||
          current.workspaceId ||
          ownerUidForReads;

        const businessId =
          cleanRouteId(next.businessId) ||
          current.businessId ||
          workspaceId ||
          ownerUidForReads;

        const projectId =
          cleanRouteId(next.projectIdForReads) ||
          cleanRouteId(next.projectId) ||
          current.projectIdForReads ||
          current.projectId;

        const updated: LocalScopeState = {
          ...current,
          ownerUidForReads,
          workspaceId,
          businessId,
          projectIdForReads: projectId,
          projectId,
          role: next.role || current.role,
          accessScope: next.accessScope || current.accessScope,
          projectIds: Array.isArray(next.projectIds)
            ? next.projectIds.map(cleanRouteId).filter(Boolean)
            : current.projectIds,
          loading: false,
          isReady: Boolean(ownerUidForReads),
        };

        if (typeof window !== "undefined") {
          try {
            if (ownerUidForReads) {
              window.localStorage.setItem(
                "ownerUidForReads",
                ownerUidForReads
              );
              window.localStorage.setItem("ownerUid", ownerUidForReads);
              window.localStorage.setItem(
                "bantico:ownerUid",
                ownerUidForReads
              );
            }

            if (workspaceId) {
              window.localStorage.setItem("workspaceId", workspaceId);
              window.localStorage.setItem(
                "selectedWorkspaceId",
                workspaceId
              );
              window.localStorage.setItem(
                "bantico:selectedWorkspaceId",
                workspaceId
              );
            }

            if (businessId) {
              window.localStorage.setItem("businessId", businessId);
            }

            if (projectId) {
              window.localStorage.setItem("projectId", projectId);
              window.localStorage.setItem("projectIdForReads", projectId);
              window.localStorage.setItem("selectedProjectId", projectId);
              window.localStorage.setItem(
                "bantico:selectedProjectId",
                projectId
              );
            }
          } catch {}
        }

        return updated;
      });
    },
    []
  );

  return { ...scope, setScope };
}

function ProjectIcon({ project }: { project: ProjectDoc }) {
  return (
    <img
      src={getProjectAvatarSrc(project)}
      alt=""
      className="h-4 w-4 rounded-full object-cover"
    />
  );
}

export default function HeaderClient() {
  const pathname = usePathname();
  const p = (pathname ?? "").toLowerCase();

  if (p === "/header" || p.startsWith("/header/")) {
    return null;
  }

  return <HeaderClientWithScope pathname={pathname || "/dashboard"} />;
}

function HeaderClientWithScope({ pathname }: { pathname: string }) {
  const router = useRouter();
  const billing = LOCAL_BILLING_FALLBACK;

  const {
    ownerUidForReads,
    workspaceId,
    businessId,
    projectIdForReads,
    projectId,
    role: scopeRole,
    accessScope: scopeAccessScope,
    projectIds,
    setScope,
    loading: scopeLoading,
    isReady: scopeReady,
  } = useLocalBanticoScope();

  const p = pathname.toLowerCase();

  const hideHeader =
    p === "/dashboard/inbox" ||
    p.startsWith("/dashboard/inbox/") ||
    p === "/dashboard/automations" ||
    p.startsWith("/dashboard/automations/");

  const [profileOpen, setProfileOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [createProjectOpen, setCreateProjectOpen] = useState(false);

  const [projectName, setProjectName] = useState("");
  const [projectDomain, setProjectDomain] = useState("");
  const [creatingProject, setCreatingProject] = useState(false);
  const [createProjectError, setCreateProjectError] = useState("");

  const profileRef = useRef<HTMLDivElement | null>(null);
  const projectRef = useRef<HTMLDivElement | null>(null);
  const projectNameInputRef = useRef<HTMLInputElement | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [business, setBusiness] = useState<BusinessDoc | null>(null);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [campaignRowsByProject, setCampaignRowsByProject] = useState<
    Record<string, CampaignUsageRow[]>
  >({});
  const [teamUsageRows, setTeamUsageRows] = useState<TeamUsageRow[]>([]);

  const activeWorkspaceId =
    cleanRouteId(workspaceId) ||
    cleanRouteId(businessId) ||
    cleanRouteId(ownerUidForReads);

  const workspaceReadId =
    cleanRouteId(ownerUidForReads) ||
    cleanRouteId(businessId) ||
    cleanRouteId(workspaceId);

  const effectiveProjectId =
    cleanRouteId(projectIdForReads) || cleanRouteId(projectId);

  const role: WorkspaceRole = normalizeRole(scopeRole);
  const accessScope: AccessScope = scopeAccessScope || "all_projects";
  const allowedProjectIds = Array.isArray(projectIds) ? projectIds : [];
  const allowedProjectKey = allowedProjectIds.map(cleanRouteId).join("|");

  const isOwner = role === "owner";
  const isAdmin = role === "admin";
  const isMember = role === "member";
  const isClient = role === "client";

  const canManageBilling = isOwner;
  const canManageSettings = isOwner || isAdmin;
  const canManageTeam = isOwner || isAdmin;
  const canCreateProject = isOwner || isAdmin;
  const canViewProjectsPage = isOwner || isAdmin || isMember;
  const canShowTierLimits = isOwner || isAdmin;
  const canShowPlanManage = canManageBilling || canManageSettings;

  const currentScopeForLinks = useMemo<ScopedHrefInput>(
    () => ({
      ownerUidForReads,
      workspaceId: activeWorkspaceId,
      businessId: businessId || activeWorkspaceId,
      projectId: effectiveProjectId,
    }),
    [ownerUidForReads, activeWorkspaceId, businessId, effectiveProjectId]
  );

  const selectedDashboardHref = useMemo(
    () => buildScopedHref("/dashboard", currentScopeForLinks),
    [currentScopeForLinks]
  );

  useEffect(() => {
    initFlowbite();
  }, []);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (!workspaceReadId) {
      setBusiness(null);
      return;
    }

    const unsub = onSnapshot(
      doc(db, "businesses", workspaceReadId),
      (snap) => {
        if (snap.exists()) {
          setBusiness(snap.data() as BusinessDoc);
        } else {
          setBusiness(null);
        }
      },
      (error) => {
        console.error("Failed to fetch business header data:", error);
        setBusiness(null);
      }
    );

    return () => unsub();
  }, [workspaceReadId]);

  useEffect(() => {
    if (!workspaceReadId) {
      setProjects([]);
      return;
    }

    const allowedSet = new Set(allowedProjectIds.map(cleanRouteId));

    const unsub = onSnapshot(
      collection(db, "businesses", workspaceReadId, "Projects"),
      (snap) => {
        const activeProjects = snap.docs
          .map((projectDoc): ProjectDoc => {
            return {
              id: projectDoc.id,
              ...(projectDoc.data() as DocumentData),
            } as ProjectDoc;
          })
          .filter(isActiveProject)
          .filter((project) => {
            if (accessScope !== "specific_projects") return true;

            const aliasIds = getProjectAliasIds(project);

            return aliasIds.some((aliasId) => allowedSet.has(aliasId));
          })
          .sort((a, b) =>
            getProjectDisplayName(a).localeCompare(getProjectDisplayName(b))
          );

        setArrayStateIfChanged(
          setProjects,
          activeProjects,
          (project) =>
            `${project.id}:${project.projectId || ""}:${getProjectDisplayName(
              project
            )}:${getProjectAvatarSrc(project)}`
        );
      },
      (error) => {
        console.error("Failed to fetch projects for header:", error);
        setProjects([]);
      }
    );

    return () => unsub();
  }, [workspaceReadId, accessScope, allowedProjectKey]);

  const campaignProjectIdsKey = useMemo(() => {
    return projects.map((project) => cleanRouteId(project.id)).filter(Boolean).join("|");
  }, [projects]);

  useEffect(() => {
    if (!workspaceReadId || projects.length === 0) {
      setCampaignRowsByProject({});
      return;
    }

    const unsubscribes = projects
      .map((project) => cleanRouteId(project.id))
      .filter(Boolean)
      .map((projectDocId) => {
        const campaignsRef = collection(
          db,
          "businesses",
          workspaceReadId,
          "Projects",
          projectDocId,
          "Campaigns"
        );

        return onSnapshot(
          campaignsRef,
          (snap) => {
            const nextRows: CampaignUsageRow[] = snap.docs.map((campaignDoc) => {
              const data = campaignDoc.data() as DocumentData;

              return {
                id: campaignDoc.id,
                projectId: projectDocId,
                status: safeString(data.status),
                state: safeString(data.state),
                active:
                  typeof data.active === "boolean" ? data.active : undefined,
                archived:
                  typeof data.archived === "boolean"
                    ? data.archived
                    : undefined,
                deleted:
                  typeof data.deleted === "boolean" ? data.deleted : undefined,
              };
            });

            setCampaignRowsByProject((current) => ({
              ...current,
              [projectDocId]: nextRows,
            }));
          },
          (error) => {
            console.error("Failed to fetch campaign usage:", error);

            setCampaignRowsByProject((current) => ({
              ...current,
              [projectDocId]: [],
            }));
          }
        );
      });

    return () => {
      unsubscribes.forEach((unsubscribe) => unsubscribe());
    };
  }, [workspaceReadId, campaignProjectIdsKey, projects]);

  useEffect(() => {
    if (!workspaceReadId || !canShowTierLimits) {
      setTeamUsageRows([]);
      return;
    }

    const ownerUidForRows = cleanRouteId(
      business?.ownerUid || workspaceReadId
    );

    const ownerEmailForRows = normalizeEmail(
      business?.ownerEmail || business?.email || user?.email
    );

    let memberRows: TeamUsageRow[] = [];
    let inviteRows: TeamUsageRow[] = [];

    const emit = () => {
      setTeamUsageRows([...memberRows, ...inviteRows]);
    };

    const unsubMembers = onSnapshot(
      collection(db, "businesses", workspaceReadId, "TeamMembers"),
      (snap) => {
        memberRows = snap.docs
          .filter((memberDoc) => {
            const data = memberDoc.data() as DocumentData;

            return !teamRecordBelongsToOwner({
              docId: memberDoc.id,
              data,
              ownerUid: ownerUidForRows,
              ownerEmail: ownerEmailForRows,
            });
          })
          .map((memberDoc) => {
            const data = memberDoc.data() as DocumentData;

            return {
              id: memberDoc.id,
              email: normalizeEmail(data.email),
              role: normalizeTeamRole(data.role),
              status: "active",
            } satisfies TeamUsageRow;
          });

        emit();
      },
      (error) => {
        console.error("Failed to fetch team seat usage:", error);
        memberRows = [];
        emit();
      }
    );

    const unsubInvites = onSnapshot(
      collection(db, "businesses", workspaceReadId, "TeamInvites"),
      (snap) => {
        inviteRows = snap.docs
          .map((inviteDoc) => {
            const data = inviteDoc.data() as DocumentData;
            const status = normalizeTeamStatus(data.status);

            if (status === "active") return null;

            if (
              teamRecordBelongsToOwner({
                docId: inviteDoc.id,
                data,
                ownerUid: ownerUidForRows,
                ownerEmail: ownerEmailForRows,
              })
            ) {
              return null;
            }

            return {
              id: inviteDoc.id,
              email: normalizeEmail(data.email || data.invitedEmail),
              role: normalizeTeamRole(data.role),
              status: "pending",
            } satisfies TeamUsageRow;
          })
          .filter(Boolean) as TeamUsageRow[];

        emit();
      },
      (error) => {
        console.error("Failed to fetch client viewer usage:", error);
        inviteRows = [];
        emit();
      }
    );

    return () => {
      unsubMembers();
      unsubInvites();
    };
  }, [
    workspaceReadId,
    canShowTierLimits,
    business?.ownerUid,
    business?.ownerEmail,
    business?.email,
    user?.email,
  ]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;

      if (profileRef.current && !profileRef.current.contains(target)) {
        setProfileOpen(false);
      }

      if (projectRef.current && !projectRef.current.contains(target)) {
        setProjectOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setProfileOpen(false);
        setProjectOpen(false);
        setCreateProjectOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, []);

  useEffect(() => {
    if (!createProjectOpen) return;

    const id = window.setTimeout(() => {
      projectNameInputRef.current?.focus();
    }, 80);

    return () => window.clearTimeout(id);
  }, [createProjectOpen]);

  const selectedProject = useMemo(() => {
    return findSelectedProject(projects, effectiveProjectId);
  }, [projects, effectiveProjectId]);

  const workspaceName =
    business?.name ||
    business?.businessName ||
    business?.companyName ||
    "Bantico";

  const selectedProjectName = selectedProject
    ? getProjectDisplayName(selectedProject)
    : effectiveProjectId
      ? prettyNameFromId(effectiveProjectId)
      : workspaceName;

  const selectedProjectAvatar = selectedProject
    ? getProjectAvatarSrc(selectedProject)
    : business?.logo?.url ||
      business?.logoUrl ||
      (business?.business_domain_link
        ? `/api/favicon?referrer=${encodeURIComponent(
            normalizeDomain(business.business_domain_link)
          )}`
        : "/Bantico_logo.svg");

  const activeCampaignCount = useMemo(() => {
    const keys = new Set<string>();

    for (const rows of Object.values(campaignRowsByProject)) {
      for (const row of rows) {
        if (!isActiveCampaignForBilling(row)) continue;
        keys.add(`${row.projectId}:${row.id}`);
      }
    }

    return keys.size;
  }, [campaignRowsByProject]);

  const teamSeatsUsed = useMemo(() => countTeamSeats(teamUsageRows), [
    teamUsageRows,
  ]);

  const clientViewersUsed = useMemo(() => countClientViewers(teamUsageRows), [
    teamUsageRows,
  ]);

  const activeCampaignLimit = billing.getLimit(
    "activeCampaigns"
  ) as BillingLimitValue;
  const teamSeatLimit = billing.getLimit("teamSeats") as BillingLimitValue;
  const clientViewerLimit = billing.getLimit(
    "clientViewers"
  ) as BillingLimitValue;

  const tierProgress = useMemo(() => {
    const values = [
      getLimitProgress(activeCampaignCount, activeCampaignLimit),
      getLimitProgress(teamSeatsUsed, teamSeatLimit),
      getLimitProgress(clientViewersUsed, clientViewerLimit),
    ].filter((value): value is number => typeof value === "number");

    if (values.length === 0) return 100;

    return Math.max(...values);
  }, [
    activeCampaignCount,
    activeCampaignLimit,
    teamSeatsUsed,
    teamSeatLimit,
    clientViewersUsed,
    clientViewerLimit,
  ]);


  const derivedProfileName =
    user?.displayName?.trim() ||
    titleCaseFromEmail(user?.email || business?.email) ||
    workspaceName ||
    "Account";

  const profile = {
    initial: (derivedProfileName?.charAt(0) || "A").toUpperCase(),
    name: derivedProfileName,
    email: user?.email || business?.email || "—",
  };

  const roleLabel = getRoleLabel(role);
  const accessLabel = getAccessLabel({
    accessScope,
    projectCount: projects.length,
  });

  function openCreateProjectModal() {
    if (!canCreateProject) return;

    setProjectOpen(false);
    setProfileOpen(false);
    setCreateProjectError("");
    setCreateProjectOpen(true);
  }

  function handleSwitchProject(project: ProjectDoc) {
    const nextProjectId = getProjectCanonicalId(project);

    if (!nextProjectId || !scopeReady || scopeLoading) return;

    const nextOwnerUid =
      cleanRouteId(ownerUidForReads) ||
      cleanRouteId(businessId) ||
      cleanRouteId(workspaceId) ||
      cleanRouteId(workspaceReadId);

    const nextWorkspaceId =
      cleanRouteId(workspaceId) ||
      cleanRouteId(activeWorkspaceId) ||
      nextOwnerUid;

    const nextBusinessId =
      cleanRouteId(businessId) ||
      cleanRouteId(workspaceReadId) ||
      nextOwnerUid;

    if (!nextOwnerUid || !nextWorkspaceId || !nextBusinessId) return;

    setProjectOpen(false);
    setProfileOpen(false);

    persistSelectedProjectNow({
      ownerUidForReads: nextOwnerUid,
      workspaceId: nextWorkspaceId,
      businessId: nextBusinessId,
      projectId: nextProjectId,
    });

    setScope(
      {
        ownerUidForReads: nextOwnerUid,
        ownerUid: nextOwnerUid,
        workspaceId: nextWorkspaceId,
        businessId: nextBusinessId,
        projectIdForReads: nextProjectId,
        projectId: nextProjectId,
      },
      {
        replaceUrl: false,
        persist: true,
      }
    );

    router.replace(
      buildScopedHref(pathname || "/dashboard", {
        ownerUidForReads: nextOwnerUid,
        workspaceId: nextWorkspaceId,
        businessId: nextBusinessId,
        projectId: nextProjectId,
      }),
      { scroll: false }
    );
  }

  async function handleCreateProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (
      !user?.uid ||
      !workspaceReadId ||
      creatingProject ||
      !canCreateProject ||
      !scopeReady
    ) {
      return;
    }

    const cleanName = projectName.trim();
    const newProjectId = slugifyProjectName(cleanName);
    const domainHost = normalizeDomain(projectDomain);
    const websiteUrl = domainToWebsiteUrl(projectDomain);

    if (!cleanName) {
      setCreateProjectError("Project name is required.");
      return;
    }

    if (!domainHost || !websiteUrl) {
      setCreateProjectError("Project domain is required.");
      return;
    }

    setCreatingProject(true);
    setCreateProjectError("");

    try {
      const projectRef = doc(
        db,
        "businesses",
        workspaceReadId,
        "Projects",
        newProjectId
      );

      const existingProject = await getDoc(projectRef);

      if (existingProject.exists()) {
        setCreateProjectError("A project with this name already exists.");
        setCreatingProject(false);
        return;
      }

      const token = createToken();

      const currency =
        business?.currency ||
        business?.paymentCurrency ||
        business?.paymentProcessorCurrency ||
        business?.revenueCurrency ||
        "USD";

      const paymentProcessorId =
        business?.paymentProcessorId ||
        business?.primaryRevenueProviderId ||
        "stripe";

      const paymentProcessorName =
        business?.paymentProcessorName ||
        (paymentProcessorId === "stripe" ? "Stripe" : "Stripe");

      const stripeConnected = business?.integrations?.stripe?.connected ?? false;
      const stripeLivemode = business?.integrations?.stripe?.livemode ?? false;
      const stripeAccountId =
        business?.integrations?.stripe?.stripeAccountId ?? null;

      const createdByName =
        user.displayName?.trim() || user.email?.split("@")[0]?.trim() || "";
      const createdByEmail = user.email || "";

      await setDoc(projectRef, {
        businessId: workspaceReadId,
        workspaceId: activeWorkspaceId || workspaceReadId,
        name: cleanName,
        projectName: cleanName,
        id: newProjectId,
        projectId: newProjectId,
        slug: newProjectId,
        domain: websiteUrl,
        business_domain_link: websiteUrl,
        websiteUrl,
        domainHost,
        ownerUid: workspaceReadId,
        ownerUidForReads: workspaceReadId,
        createdBy: user.uid,
        createdByUid: user.uid,
        createdByEmail,
        createdByName,
        createdFromOnboarding: false,
        currency,
        paymentCurrency: currency,
        paymentProcessorCurrency: currency,
        revenueCurrency: currency,
        current: true,
        active: true,
        archived: false,
        deleted: false,
        status: "active",
        revenueProviderMode: "inherit",
        paymentProcessorId,
        paymentProcessorName,
        primaryRevenueProviderId: paymentProcessorId,
        revenueProviderIds: [paymentProcessorId],
        revenueProviderStatus: "selected",
        integrations: {
          stripe: {
            connected: stripeConnected,
            livemode: stripeLivemode,
            stripeAccountId,
          },
        },
        onboarding: {
          domain: {
            status: "completed",
            websiteUrl,
            domainHost,
            completedAt: serverTimestamp(),
          },
          revenue: {
            status: "selected",
            providerIds: [paymentProcessorId],
            completedAt: serverTimestamp(),
          },
          setup: {
            status: "completed",
            paymentProcessorId,
            paymentProcessorName,
            completedAt: serverTimestamp(),
          },
        },
        projectToken: token,
        trackingToken: token,
        workspaceToken: token,
        trackingBasePath: `/tracking/${workspaceReadId}/${newProjectId}`,
        visitors: 0,
        sessions: 0,
        pageviews: 0,
        signups: 0,
        customers: 0,
        revenue: 0,
        stripeMetrics: {
          churnRatePercent: 0,
          mrr: 0,
          newCustomersThisMonth: 0,
          totalActiveCustomers: 0,
          totalRevenueLast12Months: 0,
          lastSyncedAt: serverTimestamp(),
        },
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setProjectName("");
      setProjectDomain("");
      setCreateProjectOpen(false);

      const nextOwnerUid = workspaceReadId;
      const nextWorkspaceId = activeWorkspaceId || workspaceReadId;
      const nextBusinessId = businessId || workspaceReadId;

      persistSelectedProjectNow({
        ownerUidForReads: nextOwnerUid,
        workspaceId: nextWorkspaceId,
        businessId: nextBusinessId,
        projectId: newProjectId,
      });

      setScope(
        {
          ownerUidForReads: nextOwnerUid,
          ownerUid: nextOwnerUid,
          workspaceId: nextWorkspaceId,
          businessId: nextBusinessId,
          projectIdForReads: newProjectId,
          projectId: newProjectId,
        },
        {
          replaceUrl: false,
          persist: true,
        }
      );

      router.replace(
        buildScopedHref("/dashboard", {
          ownerUidForReads: nextOwnerUid,
          workspaceId: nextWorkspaceId,
          businessId: nextBusinessId,
          projectId: newProjectId,
        }),
        { scroll: false }
      );
    } catch (error) {
      console.error("Failed to create project:", error);
      setCreateProjectError("Could not create project. Please try again.");
    } finally {
      setCreatingProject(false);
    }
  }

  if (hideHeader) return null;

  return (
    <>
      <header
        className="fixed left-0 right-0 z-50 flex flex-col"
        style={{ top: 0 }}
      >
        <div
          className="pointer-events-none absolute left-0 right-0 top-0 z-50 bg-white md:hidden"
          style={{ height: "calc(6px + env(safe-area-inset-top))" }}
        />

        <div
          className="pointer-events-none absolute -bottom-4 left-0 right-0 top-0 bg-white/[0.01] backdrop-blur-lg"
          style={{
            WebkitMask:
              "linear-gradient(to top, rgba(0,0,0,0) 0%, rgb(0,0,0) 50%)",
            mask: "linear-gradient(to top, rgba(0,0,0,0) 0%, rgb(0,0,0) 50%)",
          }}
        />

        <div
          className="relative"
          style={{ paddingTop: "env(safe-area-inset-top)" }}
        >
          <div className="pointer-events-none absolute left-0 right-0 top-0 h-8 bg-gradient-to-b from-white to-transparent md:hidden" />

          <div className="relative mx-auto flex w-full max-w-3xl items-center justify-between px-5 py-4">
            <div className="flex items-center gap-3">
              <Link
                href={selectedDashboardHref}
                className="text-[#EC0DCE] transition-opacity duration-150 hover:opacity-80"
                aria-label="Bantico dashboard"
              >
                <img src="/Bantico_logo.svg" className="h-7 w-7" alt="" />
              </Link>

              <div ref={projectRef} className="relative">
                <button
                  type="button"
                  onClick={() => {
                    setProjectOpen((prev) => !prev);
                    setProfileOpen(false);
                  }}
                  disabled={scopeLoading || !scopeReady}
                  className="group flex h-[32px] cursor-pointer select-none items-center justify-center gap-2 rounded-full bg-transparent py-0 pl-1 pr-2.5 text-sm font-medium text-[#181925] transition-all duration-150 hover:bg-black/[0.04] active:scale-[0.99] disabled:cursor-default disabled:opacity-60"
                  aria-expanded={projectOpen}
                  aria-haspopup="menu"
                >
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#F5F5F5] shadow-[0_0_0_1px_rgba(0,0,0,0.10)] group-hover:bg-white">
                    <div className="relative flex h-4 w-4 shrink-0 overflow-hidden rounded-full text-[8px]">
                      <img
                        src={selectedProjectAvatar}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </div>

                  <span className="max-w-[180px] truncate text-sm font-medium">
                    {selectedProjectName}
                  </span>

                  <ChevronsUpDown
                    size={16}
                    strokeWidth={1.5}
                    className="-ml-0.5 shrink-0 text-[#999999]"
                  />
                </button>

                <div
                  className="absolute left-0 top-[38px] w-[228px] overflow-hidden rounded-[14px] border border-black/[0.06] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.10),0_1px_3px_rgba(0,0,0,0.05)]"
                  style={{
                    opacity: projectOpen ? 1 : 0,
                    transform: projectOpen
                      ? "translateY(0px) scale(1)"
                      : "translateY(-8px) scale(0.985)",
                    transformOrigin: "top left",
                    pointerEvents: projectOpen ? "auto" : "none",
                    transition: `opacity ${MENU_ANIM_MS}ms ${MENU_EASE}, transform ${MENU_ANIM_MS}ms ${MENU_EASE}`,
                    willChange: "opacity, transform",
                  }}
                >
                  <div className="px-2 pb-1 pt-1.5 text-[13px] font-normal text-[#999999]">
                    Projects
                  </div>

                  <div className="max-h-[220px] overflow-y-auto">
                    {projects.length > 0 ? (
                      projects.map((project) => {
                        const isSelected = isProjectSelected(
                          project,
                          effectiveProjectId
                        );

                        return (
                          <ProjectDropdownRow
                            key={project.id}
                            label={getProjectDisplayName(project)}
                            active={isSelected}
                            onClick={() => handleSwitchProject(project)}
                            icon={<ProjectIcon project={project} />}
                          />
                        );
                      })
                    ) : (
                      <ProjectDropdownRow
                        label={selectedProjectName}
                        href={selectedDashboardHref}
                        onClick={() => setProjectOpen(false)}
                        icon={
                          <img
                            src={selectedProjectAvatar}
                            alt=""
                            className="h-4 w-4 rounded-full object-cover"
                          />
                        }
                      />
                    )}
                  </div>

                  {canCreateProject ? (
                    <>
                      <div className="my-1 h-px w-full bg-black/[0.06]" />

                      <ProjectDropdownRow
                        label="Create project"
                        onClick={openCreateProjectModal}
                        icon={<Plus size={18} strokeWidth={1.7} />}
                      />
                    </>
                  ) : null}

                  {canViewProjectsPage ? (
                    <>
                      <div className="my-1 h-px w-full bg-black/[0.06]" />

                      <ProjectDropdownRow
                        label="All projects"
                        href={buildScopedHref("/projects", currentScopeForLinks)}
                        onClick={() => setProjectOpen(false)}
                        icon={<Globe2 size={16} strokeWidth={1.7} />}
                      />
                    </>
                  ) : null}
                </div>
              </div>
            </div>

            <div ref={profileRef} className="relative flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((prev) => !prev);
                  setProjectOpen(false);
                }}
                className="cursor-pointer transition-opacity hover:opacity-80"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
              >
                <div className="relative flex size-[30px] shrink-0 overflow-hidden rounded-full bg-[#E8E8E8] text-sm text-[#999999]">
                  <span className="flex h-full w-full items-center justify-center rounded-full font-medium uppercase">
                    {profile.initial}
                  </span>
                </div>
              </button>

              <div
                className="absolute right-0 top-[42px] w-[272px] overflow-hidden rounded-[18px] border border-black/[0.06] bg-white shadow-[0_10px_30px_rgba(0,0,0,0.10),0_1px_3px_rgba(0,0,0,0.05)]"
                style={{
                  opacity: profileOpen ? 1 : 0,
                  transform: profileOpen
                    ? "translateY(0px) scale(1)"
                    : "translateY(-8px) scale(0.985)",
                  transformOrigin: "top right",
                  pointerEvents: profileOpen ? "auto" : "none",
                  transition: `opacity ${MENU_ANIM_MS}ms ${MENU_EASE}, transform ${MENU_ANIM_MS}ms ${MENU_EASE}`,
                  willChange: "opacity, transform",
                }}
              >
                <div className="px-3 pb-3 pt-3">
                  <div className="flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F1F1F2] text-[16px] font-medium text-[#9C9CA3]">
                      {profile.initial}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-semibold leading-[1.1] text-[#111111]">
                        {profile.name}
                      </div>

                      <div className="mt-0.5 truncate text-[12px] leading-[1.2] text-[#999999]">
                        {profile.email}
                      </div>
                    </div>
                  </div>

                  {canShowTierLimits ? (
                    <>
                      <div className="mt-3 text-[13px] font-medium text-[#181925]">
                       {billing.planName} Tier limit
                      </div>

                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#F0F0F0]">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${tierProgress}%`,
                            background:
                              "linear-gradient(90deg, #EC0DCE 0%, #F7A8E7 100%)",
                          }}
                        />
                      </div>

                      <div className="mt-3">
                        <Divider />
                      </div>

                      <div className="mt-3 space-y-3">
                        <UsageRow
                          label="Active campaigns"
                          value={formatUsage(
                            activeCampaignCount,
                            activeCampaignLimit
                          )}
                        />

                        <UsageRow
                          label="Team seats"
                          value={formatUsage(teamSeatsUsed, teamSeatLimit)}
                        />

                        <UsageRow
                          label="Client viewers"
                          value={formatUsage(
                            clientViewersUsed,
                            clientViewerLimit
                          )}
                        />
                      </div>

                      <div className="mt-4">
                        <p className="text-[12px] leading-[1.35] text-[#999999]">
                          {billing.planName} plan · campaigns, seats, and
                          client viewers included.
                        </p>

                        {canShowPlanManage ? (
                          <Link
                            href={buildScopedHref(
                              "/settings",
                              currentScopeForLinks
                            )}
                            onClick={() => setProfileOpen(false)}
                            className="mt-1 inline-block text-[12px] font-medium text-[#111111] hover:underline"
                          >
                            Manage
                          </Link>
                        ) : null}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-3 text-[13px] font-medium text-[#181925]">
                        Workspace access
                      </div>

                      <div className="mt-3">
                        <Divider />
                      </div>

                      <div className="mt-3 space-y-3">
                        <UsageRow label="Role" value={roleLabel} />
                        <UsageRow label="Access" value={accessLabel} />
                      </div>

                      <p className="mt-4 text-[12px] leading-[1.35] text-[#999999]">
                        {isClient
                          ? "Read-only access to assigned projects."
                          : "Can work inside this workspace without billing access."}
                      </p>
                    </>
                  )}
                </div>

                {canViewProjectsPage || canManageTeam ? (
                  <>
                    <Divider />

                    <div className="py-1">
                      {canViewProjectsPage ? (
                        <MenuRow
                          label="Projects"
                          icon={<FolderKanban size={18} strokeWidth={1.9} />}
                          href={buildScopedHref(
                            "/projects",
                            currentScopeForLinks
                          )}
                          onClick={() => setProfileOpen(false)}
                        />
                      ) : null}

                      {canManageTeam ? (
                        <MenuRow
                          label="Team members"
                          icon={<UsersRound size={18} strokeWidth={1.9} />}
                          href={buildScopedHref("/team", currentScopeForLinks)}
                          onClick={() => setProfileOpen(false)}
                        />
                      ) : null}
                    </div>
                  </>
                ) : null}

                <Divider />

                <div className="py-1">
                  <MenuRow
                    label="Log out"
                    icon={<LogOut size={18} strokeWidth={1.9} />}
                    onClick={() => {
                      setProfileOpen(false);

                      signOut(getAuth(app)).then(() => {
                        window.location.href = "/login";
                      });
                    }}
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </header>

      {createProjectOpen && canCreateProject && (
        <div
          className="fixed inset-0 z-[999] flex items-center justify-center overflow-hidden bg-white/18 backdrop-blur-[3px]"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !creatingProject) {
              setCreateProjectOpen(false);
            }
          }}
        >
          <div
            className="w-full max-w-[360px] rounded-3xl bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-project-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex w-full flex-col items-center justify-center gap-4 p-6">
              <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-0 text-center">
                <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.05] px-2 text-sm font-medium text-[#999999]">
                  Create project
                </span>

                <h2
                  id="create-project-title"
                  className="text-center text-xl font-medium leading-tight text-[#181925]"
                >
                  Add a new project
                </h2>

                <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                  Add a new project to start tracking visitors.
                </p>
              </div>

              <form
                onSubmit={handleCreateProject}
                className="flex w-full flex-col gap-4"
              >
                <input
                  ref={projectNameInputRef}
                  className="h-10 w-full rounded-lg bg-[#F5F5F5] px-4 font-medium text-[#181925] outline-2 outline-transparent transition-all placeholder:text-[#B3B3B3] focus:outline-brand focus:ring-2 focus:ring-[#DAD9FC]"
                  id="name"
                  placeholder="Project name"
                  value={projectName}
                  onChange={(event) => {
                    setProjectName(event.target.value);
                    setCreateProjectError("");
                  }}
                />

                <input
                  className="h-10 w-full rounded-lg bg-[#F5F5F5] px-4 font-medium text-[#181925] outline-2 outline-transparent transition-all placeholder:text-[#B3B3B3] focus:outline-brand focus:ring-2 focus:ring-[#DAD9FC]"
                  id="domain"
                  placeholder="acme.com"
                  value={projectDomain}
                  onChange={(event) => {
                    setProjectDomain(event.target.value);
                    setCreateProjectError("");
                  }}
                />

                {createProjectError ? (
                  <p className="-mt-1 text-center text-[12px] font-medium text-[#FF2F00]">
                    {createProjectError}
                  </p>
                ) : null}

                <button
                  type="submit"
                  disabled={creatingProject}
                  className="mt-2 flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-brand px-5 font-medium text-white transition-all duration-150 hover:opacity-90 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {creatingProject ? "Creating..." : "Create project"}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

    </>
  );
}