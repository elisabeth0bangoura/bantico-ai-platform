"use client";

import React, { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  CreditCard,
  KeyRound,
  Plug,
  Settings,
  Settings2,
  Shield,
  UsersRound,
} from "lucide-react";
import { collection, onSnapshot, type DocumentData } from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";

import GeneralSettingsSection from "./GeneralSettingsSection";
import IntegrationsSettingsSection from "./IntegrationsSettingsSection";
import SecuritySettingsSection from "./SecuritySettingsSection";
import BillingPage from "./billing";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";
import ApiSettingsSection from "./ApiSettingsSection";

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
  current?: boolean;
  selected?: boolean;
  default?: boolean;
  isDefault?: boolean;
  isCurrent?: boolean;
  isActive?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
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
    }
  | null
  | undefined;

type SettingsCard = {
  title: string;
  description: string;
  icon: React.ElementType;
  tone: "purple" | "green" | "pink" | "blue" | "api";
  href: string;
  disabled?: boolean;
};

type SettingsSectionGroup = {
  title: string;
  items: SettingsCard[];
};

type BillingHeaderTab = "subscription" | "invoices" | "payment";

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

function cleanString(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";

  const clean = value.trim();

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

function getProjectCanonicalId(project: ProjectRow) {
  return cleanProjectId(project.projectId) || cleanProjectId(project.id);
}

function getProjectDisplayName(project: ProjectRow) {
  return cleanString(project.projectName) || cleanString(project.name);
}

function getProjectDomain(project: ProjectRow) {
  return (
    cleanString(project.domainHost) ||
    cleanString(project.domain) ||
    cleanString(project.websiteUrl) ||
    cleanString(project.business_domain_link)
  );
}

function getMillis(value: unknown): number {
  if (!value) return Number.MAX_SAFE_INTEGER;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime())
      ? Number.MAX_SAFE_INTEGER
      : value.getTime();
  }

  if (typeof value === "object" && value !== null) {
    const maybeTimestamp = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
    };

    if (typeof maybeTimestamp.toMillis === "function") {
      const ms = maybeTimestamp.toMillis();
      return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
    }

    if (typeof maybeTimestamp.toDate === "function") {
      const date = maybeTimestamp.toDate();

      return date instanceof Date && !Number.isNaN(date.getTime())
        ? date.getTime()
        : Number.MAX_SAFE_INTEGER;
    }

    if (typeof maybeTimestamp.seconds === "number") {
      return maybeTimestamp.seconds * 1000;
    }
  }

  if (typeof value === "string" || typeof value === "number") {
    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? Number.MAX_SAFE_INTEGER
      : date.getTime();
  }

  return Number.MAX_SAFE_INTEGER;
}

function getProjectIdFromSearch(search: string) {
  const params = new URLSearchParams(search);

  return cleanProjectId(
    params.get("projectIdForReads") ||
      params.get("projectId") ||
      params.get("project") ||
      params.get("pid") ||
      params.get("project_id") ||
      params.get("activeProjectId") ||
      params.get("selectedProjectId") ||
      params.get("currentProjectId") ||
      ""
  );
}

function getOwnerIdFromSearch(search: string) {
  const params = new URLSearchParams(search);

  return cleanString(
    params.get("ownerUidForReads") ||
      params.get("ownerUid") ||
      params.get("businessId") ||
      params.get("business_id") ||
      params.get("ownerBusinessId") ||
      params.get("owner_business_id") ||
      params.get("workspaceId") ||
      params.get("workspace") ||
      params.get("workspace_id") ||
      params.get("bid") ||
      params.get("wid") ||
      ""
  );
}

function getProjectIdFromBanticoScope(scope: BanticoScopeLike) {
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

function getOwnerIdFromBanticoScope(scope: BanticoScopeLike) {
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

function getStoredProjectId(ownerId?: string | null) {
  if (typeof window === "undefined") return "";

  const cleanOwnerId = cleanString(ownerId);

  const keys = cleanOwnerId
    ? [`bantico:${cleanOwnerId}:selectedProjectId`, ...PROJECT_STORAGE_KEYS]
    : PROJECT_STORAGE_KEYS;

  for (const key of keys) {
    const value = cleanProjectId(window.localStorage.getItem(key));

    if (value) return value;
  }

  return "";
}

function persistSelectedProjectId(projectId: string, ownerId?: string | null) {
  if (typeof window === "undefined") return;

  const clean = cleanProjectId(projectId);
  const cleanOwnerId = cleanString(ownerId);

  if (!clean) return;

  PROJECT_STORAGE_KEYS.forEach((key) => {
    if (window.localStorage.getItem(key) !== clean) {
      window.localStorage.setItem(key, clean);
    }
  });

  if (cleanOwnerId) {
    const scopedKey = `bantico:${cleanOwnerId}:selectedProjectId`;

    if (window.localStorage.getItem(scopedKey) !== clean) {
      window.localStorage.setItem(scopedKey, clean);
    }
  }
}

function storeSelectedProject(project: ProjectRow, ownerId?: string | null) {
  if (typeof window === "undefined") return;

  const projectId = getProjectCanonicalId(project);
  const projectName = getProjectDisplayName(project);
  const projectDomain = getProjectDomain(project);

  persistSelectedProjectId(projectId, ownerId);

  if (projectName) {
    window.localStorage.setItem("bantico:selectedProjectName", projectName);
  }

  if (projectDomain) {
    window.localStorage.setItem("bantico:selectedProjectDomain", projectDomain);
  }
}

function isActiveProject(project: ProjectRow) {
  const status = cleanString(project.status).toLowerCase();

  return (
    project.active !== false &&
    project.archived !== true &&
    project.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function isCurrentProject(project: ProjectRow) {
  return (
    project.current === true ||
    project.isCurrent === true ||
    project.selected === true
  );
}

function isDefaultProject(project: ProjectRow) {
  const status = cleanString(project.status).toLowerCase();

  return (
    project.default === true ||
    project.isDefault === true ||
    project.active === true ||
    project.isActive === true ||
    status === "default" ||
    status === "active"
  );
}

function pickFallbackProject(projects: ProjectRow[]) {
  const activeProjects = projects.filter(isActiveProject);
  const candidates = activeProjects.length ? activeProjects : projects;

  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const preferred =
    candidates.find(isCurrentProject) ||
    candidates.find(isDefaultProject) ||
    candidates.find((project) => project.id === "default") ||
    candidates.find((project) => project.id === "bantico");

  if (preferred) return preferred;

  return [...candidates].sort((a, b) => {
    const aTime = Math.min(getMillis(a.updatedAt), getMillis(a.createdAt));
    const bTime = Math.min(getMillis(b.updatedAt), getMillis(b.createdAt));

    if (aTime !== bTime) return aTime - bTime;

    return a.id.localeCompare(b.id);
  })[0];
}

function useStoredProjectId(ownerId?: string | null) {
  const [storedProjectId, setStoredProjectId] = useState("");

  useEffect(() => {
    function readStoredProjectId() {
      setStoredProjectId(getStoredProjectId(ownerId));
    }

    readStoredProjectId();

    window.addEventListener("storage", readStoredProjectId);
    window.addEventListener("focus", readStoredProjectId);

    for (const eventName of PROJECT_CHANGE_EVENTS) {
      window.addEventListener(eventName, readStoredProjectId);
    }

    return () => {
      window.removeEventListener("storage", readStoredProjectId);
      window.removeEventListener("focus", readStoredProjectId);

      for (const eventName of PROJECT_CHANGE_EVENTS) {
        window.removeEventListener(eventName, readStoredProjectId);
      }
    };
  }, [ownerId]);

  return storedProjectId;
}

function useAuthUid() {
  const [authUid, setAuthUid] = useState<string | null>(
    auth.currentUser?.uid ?? null
  );
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setAuthUid(currentUser?.uid ?? null);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  return { authUid, authReady };
}

function useResolvedProjectForSettings({
  searchKey,
  scopeOwnerId,
  scopeProjectId,
}: {
  searchKey: string;
  scopeOwnerId: string;
  scopeProjectId: string;
}) {
  const { authUid, authReady } = useAuthUid();

  const routeOwnerId = useMemo(
    () => getOwnerIdFromSearch(searchKey),
    [searchKey]
  );
  const routeProjectId = useMemo(
    () => getProjectIdFromSearch(searchKey),
    [searchKey]
  );

  const ownerId = useMemo(() => {
    return scopeOwnerId || routeOwnerId || cleanString(authUid);
  }, [authUid, routeOwnerId, scopeOwnerId]);

  const storedProjectId = useStoredProjectId(ownerId);

  const [ready, setReady] = useState(false);
  const [selectedProjectId, setSelectedProjectId] = useState("");

  useEffect(() => {
    if (!authReady) return;

    let unsubscribeProjects: (() => void) | undefined;
    let cancelled = false;

    setReady(false);

    const currentOwnerId = ownerId;

    if (!currentOwnerId) {
      setSelectedProjectId("");
      setReady(true);

      return () => {
        cancelled = true;
      };
    }

    const directProjectId =
      cleanProjectId(scopeProjectId) ||
      cleanProjectId(routeProjectId) ||
      cleanProjectId(storedProjectId);

    if (directProjectId) {
      persistSelectedProjectId(directProjectId, currentOwnerId);
      setSelectedProjectId(directProjectId);
      setReady(true);

      return () => {
        cancelled = true;
      };
    }

    const projectsRef = collection(db, "businesses", currentOwnerId, "Projects");

    unsubscribeProjects = onSnapshot(
      projectsRef,
      (snapshot) => {
        if (cancelled) return;

        const projects = snapshot.docs.map((projectDoc) => ({
          id: projectDoc.id,
          ...(projectDoc.data() as DocumentData),
        })) as ProjectRow[];

        const fallbackProject = pickFallbackProject(projects);

        if (!fallbackProject) {
          setSelectedProjectId("");
          setReady(true);
          return;
        }

        const resolvedProjectId = getProjectCanonicalId(fallbackProject);

        storeSelectedProject(fallbackProject, currentOwnerId);
        setSelectedProjectId(resolvedProjectId);
        setReady(true);
      },
      (error) => {
        console.error("Failed to resolve project for settings:", error);

        if (cancelled) return;

        setSelectedProjectId("");
        setReady(true);
      }
    );

    return () => {
      cancelled = true;
      unsubscribeProjects?.();
    };
  }, [authReady, ownerId, routeProjectId, scopeProjectId, storedProjectId]);

  return {
    ready,
    selectedProjectId,
    ownerId,
  };
}

function SettingsSectionFallback() {
  return (
    <div className="flex min-h-[220px] w-full items-center justify-center rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
      <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
    </div>
  );
}

function NoProjectSelectedCard() {
  return (
    <div className="w-full rounded-[18px] border border-black/[0.07] bg-white px-5 py-5">
      <p className="text-[14px] font-medium text-[#111111]">
        No project selected
      </p>

      <p className="mt-1 text-[14px] leading-5 text-black/45">
        Select a project from the workspace switcher so Bantico knows which
        project to update.
      </p>
    </div>
  );
}

function buildSettingsHref(searchKey: string, section?: string) {
  const params = new URLSearchParams(searchKey);

  if (section) {
    params.set("section", section);
  } else {
    params.delete("section");
  }

  if (section !== "billing") {
    params.delete("billingTab");
  }

  const query = params.toString();

  return query ? `/settings?${query}` : "/settings";
}

function getBillingHeaderTab(searchParams: ReturnType<typeof useSearchParams>) {
  const tab = cleanString(searchParams.get("billingTab")).toLowerCase();

  if (tab === "invoices") return "invoices";
  if (tab === "payment") return "payment";

  return "subscription";
}

function buildBillingHeaderTabHref(searchKey: string, tab: BillingHeaderTab) {
  const params = new URLSearchParams(searchKey);

  params.set("section", "billing");
  params.set("billingTab", tab);

  const query = params.toString();

  return query ? `/settings?${query}` : "/settings?section=billing";
}

function BillingHeaderTabLink({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className="relative flex h-9 items-center pb-0.5 text-[14px] font-medium no-underline"
    >
      <span className={active ? "text-[#191919]" : "text-[#77736c]"}>
        {children}
      </span>

      <span
        className={[
          "absolute bottom-0 left-0 right-0 h-0.5 rounded-full",
          active ? "bg-[#BB95FF]" : "bg-transparent",
        ].join(" ")}
      />
    </Link>
  );
}

function BillingHeaderTabs({
  searchKey,
  activeTab,
}: {
  searchKey: string;
  activeTab: BillingHeaderTab;
}) {
  return (
    <div className="flex flex-row gap-6 px-6">
      <BillingHeaderTabLink
        href={buildBillingHeaderTabHref(searchKey, "subscription")}
        active={activeTab === "subscription"}
      >
        Subscription
      </BillingHeaderTabLink>

      <BillingHeaderTabLink
        href={buildBillingHeaderTabHref(searchKey, "invoices")}
        active={activeTab === "invoices"}
      >
        Invoices
      </BillingHeaderTabLink>

      <BillingHeaderTabLink
        href={buildBillingHeaderTabHref(searchKey, "payment")}
        active={activeTab === "payment"}
      >
        Payment details
      </BillingHeaderTabLink>
    </div>
  );
}

function iconTone(tone: SettingsCard["tone"]) {
  if (tone === "green") return "bg-[#c6f0d1] text-[#143d24]";
  if (tone === "pink") return "bg-[#f6b6d2] text-[#35101f]";
  if (tone === "blue") return "bg-[#d9e7ff] text-[#172f5f]";
  if (tone === "api") return "bg-[#EFBBA7] text-[#3b2116]";

  return "bg-[#d7b9f4] text-[#241431]";
}

function SettingCard({ item }: { item: SettingsCard }) {
  const Icon = item.icon;

  const className = [
    "group flex min-h-[86px] w-full items-center gap-3 rounded-[18px] border border-[#e8e5df] bg-white px-4 py-4 text-left",
    "shadow-[0_1px_0_rgba(0,0,0,0.02)] transition-all duration-150",
    item.disabled
      ? "pointer-events-none cursor-default opacity-45"
      : "hover:border-[#d8d4cc] hover:shadow-[0_8px_24px_rgba(0,0,0,0.06)] active:scale-[0.995]",
  ].join(" ");

  return (
    <Link href={item.href} className={className}>
      <span
        className={[
          "flex h-10 w-10 shrink-0 items-center justify-center rounded-[14px]",
          iconTone(item.tone),
        ].join(" ")}
      >
        <Icon className="h-4 w-4" strokeWidth={2.5} />
      </span>

      <span className="min-w-0">
        <span className="flex items-center gap-2 text-[14px] font-medium leading-5 text-[#191919]">
          {item.title}
        </span>

        <span className="mt-0.5 block max-w-[260px] text-[13px] leading-[18px] text-[#6f6b66]">
          {item.description}
        </span>
      </span>
    </Link>
  );
}

function SettingsHome({ searchKey }: { searchKey: string }) {
  const sections: SettingsSectionGroup[] = [
    {
      title: "Workspace",
      items: [
        {
          title: "General",
          description:
            "Manage your workspace name, project details, tracking token, and basic settings.",
          icon: Settings2,
          tone: "purple",
          href: buildSettingsHref(searchKey, "general"),
        },
        {
          title: "Security",
          description:
            "Manage security settings and workspace protection options.",
          icon: Shield,
          tone: "purple",
          href: buildSettingsHref(searchKey, "security"),
        },
      ],
    },
    {
      title: "Teams",
      items: [
        {
          title: "Team members",
          description:
            "Invite teammates, manage members, and control workspace access.",
          icon: UsersRound,
          tone: "blue",
          href: "/team",
        },
      ],
    },
    {
      title: "Billing",
      items: [
        {
          title: "Billing",
          description:
            "Manage your subscription, invoices, plan, and payment details.",
          icon: CreditCard,
          tone: "green",
          href: buildSettingsHref(searchKey, "billing"),
        },
      ],
    },
    {
      title: "Integrations",
      items: [
        {
          title: "Integrations",
          description:
            "Connect Stripe and other tools Bantico uses for tracking and revenue data.",
          icon: Plug,
          tone: "pink",
          href: buildSettingsHref(searchKey, "integrations"),
        },
        {
          title: "API",
          description: "Manage API keys, webhooks, and developer access.",
          icon: KeyRound,
          tone: "api",
          href: buildSettingsHref(searchKey, "api"),
        },
      ],
    },
  ];

  return (
    <div className="mx-auto w-full max-w-[920px] px-5 pb-24 pt-8 lg:px-0">
      {sections.map((section) => (
        <section key={section.title} className="mb-9 last:mb-0">
          <h3 className="mb-4 text-[16px] font-semibold tracking-[-0.02em] text-[#191919]">
            {section.title}
          </h3>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {section.items.map((item) => (
              <SettingCard key={`${section.title}-${item.title}`} item={item} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}



function ActiveSettingsSection({
  activeSection,
  selectedProjectId,
}: {
  activeSection: string;
  selectedProjectId: string;
}) {
  if (!selectedProjectId) {
    return <NoProjectSelectedCard />;
  }

  if (activeSection === "billing") {
    return (
      <BillingPage
        key={`billing-${selectedProjectId}`}
        selectedProjectId={selectedProjectId}
      />
    );
  }

  if (activeSection === "integrations") {
    return (
      <IntegrationsSettingsSection
        key={`integrations-${selectedProjectId}`}
        selectedProjectId={selectedProjectId}
      />
    );
  }

  if (activeSection === "api") {
    return (
      <ApiSettingsSection
        key={`api-${selectedProjectId}`}
        selectedProjectId={selectedProjectId}
      />
    );
  }

  if (activeSection === "security") {
    return (
      <SecuritySettingsSection
        key={`security-${selectedProjectId}`}
        selectedProjectId={selectedProjectId}
      />
    );
  }

  return (
    <GeneralSettingsSection
      key={`general-${selectedProjectId}`}
      selectedProjectId={selectedProjectId}
    />
  );
}

function getSectionTitle(section: string) {
  if (section === "billing") return "Billing";
  if (section === "integrations") return "Integrations";
  if (section === "api") return "API";
  if (section === "security") return "Security";
  return "General";
}

function BanticoSettingsPageInner() {
  const searchParams = useSearchParams();
  const banticoScope = useBanticoScope() as BanticoScopeLike;

  const searchKey = useMemo(() => {
    return searchParams.toString();
  }, [searchParams]);

  const activeSection = cleanString(searchParams.get("section")).toLowerCase();
  const billingHeaderTab = getBillingHeaderTab(searchParams);

  const scopeOwnerId = useMemo(() => {
    return getOwnerIdFromBanticoScope(banticoScope);
  }, [banticoScope]);

  const scopeProjectId = useMemo(() => {
    return getProjectIdFromBanticoScope(banticoScope);
  }, [banticoScope]);

  const { ready: projectSelectionReady, selectedProjectId } =
    useResolvedProjectForSettings({
      searchKey,
      scopeOwnerId,
      scopeProjectId,
    });

  const isSectionPage = Boolean(activeSection);
  const isBillingPage = activeSection === "billing";
  const homeHref = buildSettingsHref(searchKey);

  return (
    <div className="h-full min-h-0 min-w-0">
      <section className="flex h-full min-w-0 flex-1 overflow-hidden rounded-[18px] bg-white shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="shrink-0 border-b border-[#eeeae4] bg-white">
            <div className="flex flex-row items-center gap-2 px-4 py-4">
              {isSectionPage ? (
                <Link
                  href={homeHref}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#191919] transition-colors hover:bg-[#f5f5f5] active:scale-[0.98]"
                  aria-label="Back to settings"
                >
                  <ArrowLeft className="h-4 w-4" />
                </Link>
              ) : (
                <button
                  type="button"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#191919] transition-colors hover:bg-[#f5f5f5] active:scale-[0.98]"
                  aria-label="Settings"
                >
                  <Settings className="h-4 w-4" />
                </button>
              )}

              <h1 className="text-[20px] font-semibold tracking-[-0.03em] text-[#191919]">
                {isSectionPage ? getSectionTitle(activeSection) : "Settings"}
              </h1>

              {isBillingPage ? (
                <div className="ml-auto">
                  <div className="flex gap-2 pr-2">
                  

                    <Link
                      href="/support"
                      className="inline-flex h-9 items-center justify-center rounded-full bg-[#f5f5f5] px-3 text-[13px] font-semibold text-[#191919] transition hover:bg-[#eeeeee] active:scale-[0.98]"
                    >
                      Leave feedback
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>

            {isBillingPage ? (
              <BillingHeaderTabs
                searchKey={searchKey}
                activeTab={billingHeaderTab}
              />
            ) : null}
          </header>

          <div data-page-scroll className="min-h-0 flex-1 overflow-auto">
            {!isSectionPage ? (
              <SettingsHome searchKey={searchKey} />
            ) : (
              <main
                className={[
                  "w-full pb-24",
                  isBillingPage
                    ? "pt-0"
                    : "mx-auto max-w-[1040px] px-5 pt-8 lg:px-0",
                ].join(" ")}
              >
                {!projectSelectionReady ? (
                  <SettingsSectionFallback />
                ) : (
                  <Suspense fallback={<SettingsSectionFallback />}>
                    <ActiveSettingsSection
                      activeSection={activeSection}
                      selectedProjectId={selectedProjectId}
                    />
                  </Suspense>
                )}
              </main>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}




export default function BanticoSettingsPage() {
  return (
    <Suspense fallback={<SettingsSectionFallback />}>
      <BanticoSettingsPageInner />
    </Suspense>
  );
}