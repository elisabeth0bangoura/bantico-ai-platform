// src/app/(platform)/BanticoSidebarShell.tsx
"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Building,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  CircleHelp,
  Inbox,
  History,
  LayoutDashboard,
  Lightbulb,
  ListTodo,
  LogOut,
  MessagesSquare,
  MoreHorizontal,
  NotebookPen,
  PanelLeft,
  Plus,
  Plug,
  Search,
  SquarePen,
  Send,
  type LucideIcon,
  Users,
  X,
  Eye,
  ListPlus,
  BookmarkPlus,
  Trash2,
} from "lucide-react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  addDoc,
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
} from "firebase/firestore";


import { auth, db } from "@/lib/firebaseClient";
import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";
import CreateOutreachListPage from "./pipeline/CreateOutreachListPage";
import SidebarNotifications from "./SidebarNotifications/page";

import { Comment, LinkSquare } from "reicon-react";

const MENU_ANIM_MS = 180;
const MENU_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";


type SidebarSubItem = {
  label: string;
  href: string;
  icon?: LucideIcon;
  exact?: boolean;
  count?: number;
  discoverSearchId?: string;
  trackedSearchId?: string;
  pipelineId?: string;
};

type SidebarItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  exact?: boolean;
  count?: number;
  children?: SidebarSubItem[];
  trackedSearchDocumentId?: string;
  trackedSearchCanonicalId?: string;
  discoverSearchId?: string;
  relationshipListId?: string;
};

type SidebarSection = {
  label: string;
  items: SidebarItem[];
};

const MOCK_FIND_ITEMS: SidebarItem[] = [
  {
    label: "Find SaaS founders looking for paid acquisition help",
    href: "/demo-workspace/discover?demoSearch=paid-acquisition",
    icon: History,
  },
  {
    label: "Find ecommerce brands looking for a Meta ads agency",
    href: "/demo-workspace/discover?demoSearch=meta-ads",
    icon: History,
  },
  {
    label: "Find founders looking for SEO or content partners",
    href: "/demo-workspace/discover?demoSearch=seo-content",
    icon: History,
  },
];

const MOCK_OPPORTUNITY_FEED_ITEMS: SidebarItem[] = [
  {
    label: "SaaS founders looking for paid acquisition help",
    href: "/demo-workspace/opportunity-feed/alerts?demoOpportunity=paid-acquisition",
    icon: BookmarkPlus,
    count: 20,
  },
  {
    label: "Ecommerce brands looking for a Meta ads agency",
    href: "/demo-workspace/opportunity-feed/alerts?demoOpportunity=meta-ads",
    icon: BookmarkPlus,
    count: 18,
  },
  {
    label: "Founders looking for SEO or content partners",
    href: "/demo-workspace/opportunity-feed/alerts?demoOpportunity=seo-content",
    icon: BookmarkPlus,
    count: 16,
  },
];

type BusinessDoc = {
  id?: string;
  name?: string;
  businessName?: string;
  companyName?: string;
  business_domain_link?: string;
  logoUrl?: string;
  logo?: {
    url?: string;
    storagePath?: string;
    updatedAt?: unknown;
  };
};

type ProjectDoc = {
  id: string;
  projectId?: string;
  name?: string;
  projectName?: string;
  prompt?: string;
  description?: string;
  query?: string;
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
};

type ListDoc = {
  id: string;
  name?: string;
  title?: string;
  listName?: string;
  slug?: string;
  type?: string;
  view?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
};

type WorkspacePipelineDoc = {
  id: string;
  name?: string;
  title?: string;
  listName?: string;
  emoji?: string;
  categories?: string[];
  selectedCategories?: string[];
  useCases?: string[];
  tags?: string[];
  leadCount?: number;
  contactCount?: number;
  totalContacts?: number;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};


const DEMO_PIPELINES_STORAGE_KEY = "bantico:demo-pipelines";
const DEMO_RELATIONSHIP_LISTS_STORAGE_KEY = "bantico:demo-relationship-lists";

function makeDemoRelationshipListId(name: string) {
  const slug =
    name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "relationship-list";

  return `demo-${slug}-${Date.now()}`;
}

function readDemoRelationshipLists(): ListDoc[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.sessionStorage.getItem(
      DEMO_RELATIONSHIP_LISTS_STORAGE_KEY,
    );

    if (!raw) return [];

    const parsed = JSON.parse(raw);

    if (!Array.isArray(parsed)) return [];

    return parsed
      .flatMap((item) => {
        if (!item || typeof item !== "object") return [];

        const list = item as Record<string, unknown>;
        const id = cleanId(list.id);
        const name =
          safeString(list.name) ||
          safeString(list.title) ||
          safeString(list.listName);

        if (!id || !name) return [];

        return [
          {
            id,
            name,
            title: safeString(list.title) || name,
            listName: safeString(list.listName) || name,
            slug: safeString(list.slug),
            type: safeString(list.type) || "relationships",
            view: safeString(list.view) || "table",
            active: list.active !== false,
            archived: list.archived === true,
            deleted: list.deleted === true,
            status: safeString(list.status) || "active",
          } satisfies ListDoc,
        ];
      })
      .filter(isActiveList)
      .sort((first, second) =>
        getListDisplayName(first).localeCompare(
          getListDisplayName(second),
        ),
      );
  } catch {
    return [];
  }
}

function writeDemoRelationshipLists(lists: ListDoc[]) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      DEMO_RELATIONSHIP_LISTS_STORAGE_KEY,
      JSON.stringify(lists),
    );
  } catch {
    // Demo storage is optional and must never block the sidebar.
  }
}

function upsertDemoRelationshipList(list: ListDoc) {
  const existing = readDemoRelationshipLists();
  const listId = cleanId(list.id);

  const next = [
    ...existing.filter(
      (item) => cleanId(item.id) !== listId,
    ),
    list,
  ].sort((first, second) =>
    getListDisplayName(first).localeCompare(
      getListDisplayName(second),
    ),
  );

  writeDemoRelationshipLists(next);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("bantico:demo-relationship-list-changed"),
    );
  }

  return next;
}

function removeDemoRelationshipList(listId: string) {
  const normalizedId = cleanId(listId);

  const next = readDemoRelationshipLists().filter(
    (item) => cleanId(item.id) !== normalizedId,
  );

  writeDemoRelationshipLists(next);

  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("bantico:demo-relationship-list-changed"),
    );
  }

  return next;
}

function readDemoWorkspacePipelines(): WorkspacePipelineDoc[] {
  if (typeof window === "undefined") return [];

  try {
    const raw = window.sessionStorage.getItem(DEMO_PIPELINES_STORAGE_KEY);
    if (!raw) return [];

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .flatMap((item) => {
        if (!item || typeof item !== "object") return [];

        const pipeline = item as Record<string, unknown>;
        const id = cleanId(pipeline.id);
        const name =
          safeString(pipeline.name) ||
          safeString(pipeline.title) ||
          safeString(pipeline.listName);

        if (!id || !name) return [];

        return [
          {
            id,
            name,
            title: safeString(pipeline.title) || name,
            listName: safeString(pipeline.listName) || name,
            emoji: safeString(pipeline.emoji) || "📌",
            categories: Array.isArray(pipeline.categories)
              ? pipeline.categories.map(safeString).filter(Boolean)
              : [],
            selectedCategories: Array.isArray(pipeline.selectedCategories)
              ? pipeline.selectedCategories.map(safeString).filter(Boolean)
              : [],
            useCases: Array.isArray(pipeline.useCases)
              ? pipeline.useCases.map(safeString).filter(Boolean)
              : [],
            tags: Array.isArray(pipeline.tags)
              ? pipeline.tags.map(safeString).filter(Boolean)
              : [],
            leadCount: Number(pipeline.leadCount) || 0,
            contactCount: Number(pipeline.contactCount) || 0,
            totalContacts: Number(pipeline.totalContacts) || 0,
            active: pipeline.active !== false,
            archived: pipeline.archived === true,
            deleted: pipeline.deleted === true,
            status: safeString(pipeline.status),
            createdAt: pipeline.createdAt,
            updatedAt: pipeline.updatedAt,
          } satisfies WorkspacePipelineDoc,
        ];
      })
      .filter(isVisibleWorkspacePipeline)
      .sort((first, second) => {
        const firstTimestamp =
          getTimestampMilliseconds(first.updatedAt) ||
          getTimestampMilliseconds(first.createdAt);
        const secondTimestamp =
          getTimestampMilliseconds(second.updatedAt) ||
          getTimestampMilliseconds(second.createdAt);

        return secondTimestamp - firstTimestamp;
      });
  } catch {
    return [];
  }
}

function getWorkspacePipelineDisplayName(pipeline: WorkspacePipelineDoc) {
  return (
    safeString(pipeline.name) ||
    safeString(pipeline.title) ||
    safeString(pipeline.listName) ||
    "Untitled pipeline"
  );
}

function isVisibleWorkspacePipeline(pipeline: WorkspacePipelineDoc) {
  const status = normalizeStatusKey(pipeline.status);

  return (
    pipeline.active !== false &&
    pipeline.archived !== true &&
    pipeline.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

type TrackedSearchDoc = {
  id: string;
  searchId?: string;
  name?: string;
  sidebarLabel?: string;
  title?: string;
  label?: string;
  query?: string;
  route?: string;
  type?: string;
  sidebarSection?: string;
  showInSidebar?: boolean;
  isActive?: boolean;
  status?: string;
  unreadCount?: number;
  resultCount?: number;
  peopleCount?: number;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type DiscoverHistoryDoc = {
  id: string;
  name?: string;
  sidebarLabel?: string;
  title?: string;
  label?: string;
  query?: string;
  status?: string;
  resultCount?: number;
  searchedAt?: unknown;
  requestedAt?: unknown;
  updatedAt?: unknown;
};

type PipelinePostingDoc = {
  id: string;
  trackedSearchId?: string;
  resultId?: string;
  status?: string;
  platform?: string;
  postedAt?: unknown;
  startedAt?: unknown;
  updatedAt?: unknown;
};

type TrackedPipelineStateDoc = {
  id: string;
  pipelineId?: string;
  trackedSearchId?: string;
  trackedSearchDocumentId?: string;
  sourceTrackedSearchId?: string;
  active?: boolean;
  archived?: boolean;
  deleted?: boolean;
  status?: string;
};

function isDeletedTrackedPipeline(pipeline: TrackedPipelineStateDoc) {
  const status = normalizeStatusKey(pipeline.status);

  return (
    pipeline.active === false ||
    pipeline.archived === true ||
    pipeline.deleted === true ||
    status === "archived" ||
    status === "deleted"
  );
}

function getTrackedPipelineAliases(pipeline: TrackedPipelineStateDoc) {
  return [
    cleanId(pipeline.id),
    cleanId(pipeline.pipelineId),
    cleanId(pipeline.trackedSearchId),
    cleanId(pipeline.trackedSearchDocumentId),
    cleanId(pipeline.sourceTrackedSearchId),
  ].filter(Boolean);
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

const DEMO_WORKSPACE_PREFIX = "/demo-workspace";

function getDemoPageName(pathname: string) {
  const normalizedPath = pathname.startsWith(DEMO_WORKSPACE_PREFIX)
    ? pathname.slice(DEMO_WORKSPACE_PREFIX.length) || "/"
    : pathname;

  if (normalizedPath === "/" || normalizedPath.startsWith("/discover")) {
    return "discover";
  }

  if (normalizedPath.startsWith("/opportunity-feed")) {
    return "opportunity_feed";
  }

  if (normalizedPath.startsWith("/pipeline")) {
    return "pipeline";
  }

  if (normalizedPath.startsWith("/inbox/chats")) {
    return "reddit_chats";
  }

  if (normalizedPath.startsWith("/inbox/comments")) {
    return "reddit_comments";
  }

  if (normalizedPath.startsWith("/records")) {
    return "relationships";
  }

  if (normalizedPath.startsWith("/watchlists")) {
    return "watchlists";
  }

  if (normalizedPath.startsWith("/tasks")) {
    return "tasks";
  }

  if (normalizedPath.startsWith("/notes")) {
    return "notes";
  }

  return "other";
}

function demoWorkspaceHref(href: string) {
  const value = href.trim();

  if (!value) return DEMO_WORKSPACE_PREFIX;
  if (
    value.startsWith("http://") ||
    value.startsWith("https://") ||
    value.startsWith("mailto:") ||
    value.startsWith("tel:") ||
    value.startsWith("#")
  ) {
    return value;
  }

  if (
    value === DEMO_WORKSPACE_PREFIX ||
    value.startsWith(`${DEMO_WORKSPACE_PREFIX}/`) ||
    value.startsWith(`${DEMO_WORKSPACE_PREFIX}?`)
  ) {
    return value;
  }

  if (value.startsWith("/")) {
    return `${DEMO_WORKSPACE_PREFIX}${value}`;
  }

  return `${DEMO_WORKSPACE_PREFIX}/${value.replace(/^\/+/, "")}`;
}

function normalizeStatusKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function readWorkspaceContextFromBrowser(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params = new URLSearchParams(window.location.search);

    organisationId =
      cleanId(params.get("organisationId")) ||
      cleanId(params.get("organizationId")) ||
      cleanId(window.sessionStorage.getItem(ORGANISATION_ID_KEY)) ||
      cleanId(window.localStorage.getItem("banticoOrganisationId")) ||
      cleanId(window.localStorage.getItem("organisationId"));

    workspaceId =
      cleanId(params.get("workspaceId")) ||
      cleanId(params.get("workSpaceId")) ||
      cleanId(window.sessionStorage.getItem(WORKSPACE_ID_KEY)) ||
      cleanId(window.localStorage.getItem("bantico:selectedWorkspaceId")) ||
      cleanId(window.localStorage.getItem("workspaceId"));

    if (!organisationId || !workspaceId) {
      const rawDraft = window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          organizationId?: unknown;
          workspaceId?: unknown;
          workSpaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanId(draft.organisationId) ||
          cleanId(draft.organizationId);

        workspaceId =
          workspaceId ||
          cleanId(draft.workspaceId) ||
          cleanId(draft.workSpaceId);
      }
    }
  } catch {
    // Browser storage should never prevent the sidebar from loading.
  }

  return { organisationId, workspaceId };
}

function persistWorkspaceContext(context: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      context.workspaceId,
    );

    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Browser storage should never prevent the sidebar from loading.
  }
}

async function resolveBanticoWorkspaceContext(
  currentUser: User,
): Promise<BanticoWorkspaceContext> {
  const stored = readWorkspaceContextFromBrowser();

  // Prefer the workspace selected by the app/router when both IDs are known.
  if (stored.organisationId && stored.workspaceId) {
    persistWorkspaceContext(stored);
    return stored;
  }

  // Team/member resolution stays entirely inside the canonical Organisation tree:
  // /Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{personId}
  try {
    const peopleSnapshot = await getDocs(
      firestoreQuery(
        collectionGroup(db, "People"),
        where("uid", "==", currentUser.uid),
        limit(20),
      ),
    );

    for (const personDocument of peopleSnapshot.docs) {
      const person = personDocument.data() as Record<string, unknown>;
      const status = normalizeStatusKey(person.status);

      if (
        person.active === false ||
        status === "disabled" ||
        status === "inactive" ||
        status === "deleted"
      ) {
        continue;
      }

      const workspaceDocument = personDocument.ref.parent.parent;
      const organisationDocument = workspaceDocument?.parent.parent;

      if (
        workspaceDocument &&
        organisationDocument &&
        workspaceDocument.parent.id === "WorkSpace" &&
        organisationDocument.parent.id === "Organisation"
      ) {
        const context = {
          organisationId: organisationDocument.id,
          workspaceId: workspaceDocument.id,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }
  } catch (error) {
    console.warn(
      "Could not resolve workspace membership from Organisation/WorkSpace/People:",
      error,
    );
  }

  // Owner fallback also stays inside Organisation.
  const organisationsSnapshot = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", currentUser.uid),
      limit(10),
    ),
  );

  for (const organisationDocument of organisationsSnapshot.docs) {
    const workspacesSnapshot = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationDocument.id,
          "WorkSpace",
        ),
        limit(20),
      ),
    );

    if (workspacesSnapshot.empty) continue;

    const preferredWorkspace = stored.workspaceId
      ? workspacesSnapshot.docs.find(
          (workspaceDocument) =>
            workspaceDocument.id === stored.workspaceId,
        )
      : null;

    const workspaceDocument =
      preferredWorkspace || workspacesSnapshot.docs[0];

    const context = {
      organisationId: organisationDocument.id,
      workspaceId: workspaceDocument.id,
    };

    persistWorkspaceContext(context);
    return context;
  }

  throw new Error(
    "Your Bantico Organisation or WorkSpace could not be found.",
  );
}

function normalizeDomain(domain: string) {
  return domain
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/g, "")
    .toLowerCase();
}

function prettyNameFromId(value: string) {
  const clean = cleanId(value);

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

function getProjectCanonicalId(project: ProjectDoc) {
  return cleanId(project.projectId) || cleanId(project.id);
}

function getProjectAliasIds(project: ProjectDoc) {
  return Array.from(
    new Set(
      [
        cleanId(project.id),
        cleanId(project.projectId),
        cleanId(project.slug),
      ].filter(Boolean),
    ),
  );
}

function getProjectDomainHost(project: ProjectDoc) {
  return normalizeDomain(
    project.domainHost ||
      project.websiteUrl ||
      project.domain ||
      project.business_domain_link ||
      project.slug ||
      "",
  );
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

function isActiveList(list: ListDoc) {
  const status = normalizeStatusKey(list.status);

  return (
    list.active !== false &&
    list.archived !== true &&
    list.deleted !== true &&
    status !== "archived" &&
    status !== "deleted"
  );
}

function getListDisplayName(list: ListDoc) {
  return (
    safeString(list.name) ||
    safeString(list.title) ||
    safeString(list.listName) ||
    prettyNameFromId(list.slug || list.id) ||
    "Untitled list"
  );
}

function getListIcon(list: ListDoc): LucideIcon {
  const kind = normalizeStatusKey(list.type || list.view);

  return kind.includes("pipeline") || kind.includes("board")
    ? Send
    : NotebookPen;
}

function getTimestampMilliseconds(value: unknown) {
  if (!value) return 0;

  if (
    typeof value === "object" &&
    value !== null &&
    "toMillis" in value &&
    typeof (value as { toMillis?: unknown }).toMillis === "function"
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  const parsed = Date.parse(String(value));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isVisibleTrackedSearch(search: TrackedSearchDoc) {
  const status = normalizeStatusKey(search.status);

  return (
    search.showInSidebar !== false &&
    status !== "deleted" &&
    status !== "archived"
  );
}

function createTrackedSearchFallbackLabel(query: string) {
  const cleaned = safeString(query)
    .replace(/^find\s+(?:me\s+)?/i, "")
    .replace(
      /^(?:reddit\s+)?(?:posts|people|users|conversations)\s+(?:where|who|showing|about|for)?\s*/i,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "Tracked search";
  if (cleaned.length <= 42) return cleaned;

  return `${cleaned.slice(0, 39).trimEnd()}…`;
}

function getTrackedSearchDisplayName(search: TrackedSearchDoc) {
  return (
    safeString(search.sidebarLabel) ||
    safeString(search.name) ||
    safeString(search.title) ||
    safeString(search.label) ||
    createTrackedSearchFallbackLabel(search.query || "")
  );
}

function getDiscoverHistoryDisplayName(search: DiscoverHistoryDoc) {
  const displayName =
    safeString(search.name) ||
    safeString(search.sidebarLabel) ||
    safeString(search.title) ||
    safeString(search.label) ||
    safeString(search.query);

  if (!displayName) return "Untitled search";
  if (displayName.length <= 46) return displayName;

  return `${displayName.slice(0, 43).trimEnd()}…`;
}

function getTrackedSearchHref(search: TrackedSearchDoc) {
  return demoWorkspaceHref(
    `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
      cleanId(search.searchId) || cleanId(search.id),
    )}`,
  );
}

function getTrackedSearchIdFromHref(href: string) {
  const [, queryString = ""] = href.split("?");
  return cleanId(new URLSearchParams(queryString).get("trackedSearchId"));
}

function findSelectedProject(projects: ProjectDoc[], projectId: string) {
  const safeProjectId = cleanId(projectId);

  if (!safeProjectId) return null;

  const docIdMatch = projects.find(
    (project) => cleanId(project.id) === safeProjectId,
  );

  if (docIdMatch) return docIdMatch;

  return (
    projects.find((project) =>
      getProjectAliasIds(project).includes(safeProjectId),
    ) || null
  );
}

function isProjectSelected(project: ProjectDoc, selectedProjectId: string) {
  const safeSelectedProjectId = cleanId(selectedProjectId);

  if (!safeSelectedProjectId) return false;

  return getProjectAliasIds(project).includes(safeSelectedProjectId);
}

function getShellTopPx() {
  if (typeof window === "undefined") return 0;

  const banner = document.querySelector(
    ".top-level-banners",
  ) as HTMLElement | null;

  if (!banner) return 0;

  const style = window.getComputedStyle(banner);
  const rect = banner.getBoundingClientRect();

  const isVisible =
    style.display !== "none" &&
    style.visibility !== "hidden" &&
    rect.height > 0 &&
    rect.bottom > 0;

  if (!isVisible) return 0;

  return Math.max(0, Math.ceil(rect.bottom));
}

function useShellTopPx() {
  const [topPx, setTopPx] = useState(0);

  useEffect(() => {
    let frame = 0;
    const banner = document.querySelector(
      ".top-level-banners",
    );

    const measure = () => {
      window.cancelAnimationFrame(frame);

      frame = window.requestAnimationFrame(() => {
        const nextTopPx = getShellTopPx();

        setTopPx((currentTopPx) =>
          currentTopPx === nextTopPx
            ? currentTopPx
            : nextTopPx,
        );
      });
    };

    measure();

    window.addEventListener("resize", measure);
    window.addEventListener(
      "orientationchange",
      measure,
    );

    const bannerResizeObserver =
      banner instanceof HTMLElement
        ? new ResizeObserver(measure)
        : null;

    bannerResizeObserver?.observe(banner as HTMLElement);

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
      window.removeEventListener(
        "orientationchange",
        measure,
      );
      bannerResizeObserver?.disconnect();
    };
  }, []);

  return topPx;
}

function BanticoLogoMark({ size = 28 }: { size?: number }) {
  const fixedSize = Math.max(1, Number(size) || 28);

  return (
    <span
      className="flex shrink-0 mt-0.5 items-center justify-center"
      style={{
        display: "inline-flex",
        width: `${fixedSize}px`,
        height: `${fixedSize}px`,
        minWidth: `${fixedSize}px`,
        minHeight: `${fixedSize}px`,
        maxWidth: `${fixedSize}px`,
        maxHeight: `${fixedSize}px`,
        flex: "0 0 auto",
        overflow: "hidden",
      }}
    >
      <img
        src="/Bantico_Logo.svg"
        alt="Bantico"
        width={fixedSize}
        height={fixedSize}
        draggable={false}
        className="block h-full w-full object-contain"
        style={{
          display: "block",
          width: `${fixedSize}px`,
          height: `${fixedSize}px`,
          minWidth: `${fixedSize}px`,
          minHeight: `${fixedSize}px`,
          maxWidth: `${fixedSize}px`,
          maxHeight: `${fixedSize}px`,
          objectFit: "contain",
        }}
      />
    </span>
  );
}

function ProjectDropdownRow({
  label,
  href,
  active = false,
  disabled = false,
  onClick,
}: {
  label: string;
  href?: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const className = [
    "flex h-9 w-full items-center rounded-[8px] px-2.5 text-[14px] font-medium transition-colors duration-150",
    disabled
      ? "cursor-default text-[#A0A0A0]"
      : "text-[#181925] hover:bg-[#F7F7F7]",
    active ? "bg-[#F7F7F7]" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <span className="min-w-0 flex-1 truncate text-left">{label}</span>
  );

  if (href && !disabled) {
    return (
      <Link href={href} prefetch onClick={onClick} className={className}>
        {content}
      </Link>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className={className}
    >
      {content}
    </button>
  );
}

function SimpleSidebarItem({
  item,
  active,
  collapsed,
  menuOpen = false,
  deleting = false,
  renaming = false,
  editing = false,
  renameValue = "",
  renameError = null,
  onRenameValueChange,
  onCommitRename,
  onCancelRename,
  onToggleMenu,
  onRename,
  onDelete,
}: {
  item: SidebarItem;
  active: boolean;
  collapsed?: boolean;
  menuOpen?: boolean;
  deleting?: boolean;
  renaming?: boolean;
  editing?: boolean;
  renameValue?: string;
  renameError?: string | null;
  onRenameValueChange?: (value: string) => void;
  onCommitRename?: () => void;
  onCancelRename?: () => void;
  onToggleMenu?: () => void;
  onRename?: () => void;
  onDelete?: () => void;
}) {
  const Icon = item.icon;
  const hasMenu = Boolean(onToggleMenu);

  const rowClassName = [
    "group flex h-[30px] w-full items-center rounded-[6px] text-[13px] font-[450] transition-colors duration-100",
    collapsed
      ? "justify-center px-0"
      : hasMenu
        ? "justify-between py-0 pl-2 pr-[34px]"
        : "justify-between px-2",
    active
      ? "bg-[#e7e7e5] text-[#272727]"
      : "text-[#404040] hover:bg-black/[0.045]",
  ].join(" ");

  if (editing) {
    return (
      <div className="relative" data-discover-search-renaming>
        <div
          className={[
            "flex h-[30px] w-full items-center gap-2 rounded-[6px] bg-white px-2 shadow-[0_0_0_1px_rgba(0,0,0,0.13),0_1px_2px_rgba(0,0,0,0.04)]",
            renameError ? "shadow-[0_0_0_1px_#d92d20]" : "",
          ].join(" ")}
        >
          <Icon
            className="h-[16px] w-[16px] shrink-0 text-[#555555]"
            strokeWidth={1.75}
          />

          <input
            autoFocus
            value={renameValue}
            disabled={renaming}
            aria-label={`Rename ${item.label}`}
            aria-invalid={Boolean(renameError)}
            onFocus={(event) => event.currentTarget.select()}
            onChange={(event) => onRenameValueChange?.(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                onCommitRename?.();
              }

              if (event.key === "Escape") {
                event.preventDefault();
                onCancelRename?.();
              }
            }}
            onBlur={() => {
              if (!renaming) onCommitRename?.();
            }}
            className="min-w-0 flex-1 bg-transparent text-[13px] font-[450] text-[#272727] outline-none placeholder:text-[#9a9a9a] disabled:cursor-wait disabled:opacity-60"
          />
        </div>

        {renameError ? (
          <div className="mt-[3px] px-2 text-[10.5px] leading-[14px] text-[#b42318]">
            {renameError}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div
      className="group/sidebar-item relative"
      data-discover-search-menu={item.discoverSearchId ? "true" : undefined}
      data-tracked-search-menu={
        item.trackedSearchDocumentId ? "true" : undefined
      }
      data-relationship-list-menu={item.relationshipListId ? "true" : undefined}
    >
      <Link
        href={item.href}
        aria-current={active ? "page" : undefined}
        title={collapsed ? item.label : undefined}
        className={rowClassName}
      >
        <span
          className={[
            "flex min-w-0 items-center",
            collapsed ? "justify-center" : "gap-2",
          ].join(" ")}
        >
          <Icon
            className={[
              "h-[16px] w-[16px] shrink-0",
              active ? "text-[#303030]" : "text-[#555555]",
            ].join(" ")}
            strokeWidth={1.75}
          />

          {!collapsed ? <span className="truncate">{item.label}</span> : null}
        </span>

        {!collapsed && item.count ? (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-[#e8f2ff] px-1 text-[11px] font-medium text-[#4b8fe6]">
            {item.count}
          </span>
        ) : null}
      </Link>

      {!collapsed && hasMenu ? (
        <button
          type="button"
          aria-label={`More options for ${item.label}`}
          aria-expanded={menuOpen}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleMenu?.();
          }}
          className={[
            "absolute right-[4px] top-[3px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#777777] transition-[opacity,background-color,color] hover:bg-black/[0.055] hover:text-[#3f3f3f]",
            menuOpen
              ? "bg-black/[0.055] opacity-100"
              : "opacity-0 group-hover/sidebar-item:opacity-100",
          ].join(" ")}
        >
          <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.8} />
        </button>
      ) : null}

      {!collapsed && hasMenu && menuOpen ? (
        <div
          role="menu"
          className="absolute right-[2px] top-[31px] z-[140] w-[184px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
        >
          {onRename ? (
            <button
              type="button"
              role="menuitem"
              disabled={renaming}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onRename();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-55"
            >
              <SquarePen className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{renaming ? "Renaming…" : "Rename"}</span>
            </button>
          ) : null}

          {onDelete ? (
            <button
              type="button"
              role="menuitem"
              disabled={deleting}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDelete();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
            >
              <Trash2 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{deleting ? "Deleting…" : "Delete"}</span>
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function LightfieldSectionHeader({
  label,
  collapsed,
  sectionCollapsed = false,
  onToggle,
  action,
}: {
  label: string;
  collapsed?: boolean;
  sectionCollapsed?: boolean;
  onToggle?: () => void;
  action?: React.ReactNode;
}) {
  if (collapsed) {
    return <div className="h-[10px]" />;
  }

  return (
    <div className="mb-[5px] mt-[16px] flex h-[20px] w-full items-center justify-between gap-1 px-1 text-left text-[11px] font-medium text-[#777777]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!sectionCollapsed}
        aria-label={`${sectionCollapsed ? "Expand" : "Collapse"} ${label} section`}
        className="flex h-[20px] min-w-0 flex-1 items-center gap-[4px] rounded-[5px] px-1 text-left transition-colors hover:bg-black/[0.035] hover:text-[#555555]"
      >
        <ChevronDown
          className={[
            "h-[12px] w-[12px] shrink-0 transition-transform duration-150",
            sectionCollapsed ? "-rotate-90" : "rotate-0",
          ].join(" ")}
          strokeWidth={1.8}
        />
        <span className="min-w-0 truncate">{label}</span>
      </button>

      {action ? <span className="shrink-0">{action}</span> : null}
    </div>
  );
}

function isSidebarHrefActive(
  pathname: string,
  href: string,
  exact = false,
) {
  if (exact) {
    return pathname === href;
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

function isSidebarItemActive(pathname: string, item: SidebarItem) {
  if (isSidebarHrefActive(pathname, item.href, item.exact)) {
    return true;
  }

  return Boolean(
    item.children?.some((child) =>
      isSidebarHrefActive(pathname, child.href, child.exact),
    ),
  );
}


function DesktopSidebar() {
  const router = useRouter();
  const pathname = usePathname() || "/overflow";
  const isDemoWorkspace = pathname.startsWith("/demo-workspace");
  const searchParams = useSearchParams();
  const currentDiscoverSearchId =
    cleanId(searchParams.get("searchId"));
  const currentTrackedSearchId =
    cleanId(searchParams.get("trackedSearchId"));
  const currentPipelineId =
    cleanId(searchParams.get("pipelineId"));
  const shellTopPx = useShellTopPx();

  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const demoStartedRef = useRef(false);
  const demoPageViewedKeyRef = useRef<string | null>(null);

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [pipelineCreateModalOpen, setPipelineCreateModalOpen] =
    useState(false);
  const [relationshipCreateModalOpen, setRelationshipCreateModalOpen] =
    useState(false);
  const [relationshipListName, setRelationshipListName] = useState("");
  const [relationshipListRecordType, setRelationshipListRecordType] =
    useState<"relationships" | "pipeline" | "watchlist">("relationships");
  const [relationshipRecordTypeMenuOpen, setRelationshipRecordTypeMenuOpen] =
    useState(false);
  const [creatingRelationshipList, setCreatingRelationshipList] =
    useState(false);
  const [relationshipListError, setRelationshipListError] =
    useState<string | null>(null);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();

    try {
      const stored = window.localStorage.getItem("bantico:sidebar-collapsed-sections");
      const values = stored ? JSON.parse(stored) : [];
      return new Set(Array.isArray(values) ? values.filter((value) => typeof value === "string") : []);
    } catch {
      return new Set();
    }
  });
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  const demoSearchParamsKey = searchParams.toString();

  useEffect(() => {
    if (!isDemoWorkspace || typeof window === "undefined") return;

    if (!demoStartedRef.current) {
      demoStartedRef.current = true;

      const storageKey = "bantico:mixpanel-app-demo-started";
      let alreadyStarted = false;

      try {
        alreadyStarted = window.sessionStorage.getItem(storageKey) === "1";

        if (!alreadyStarted) {
          window.sessionStorage.setItem(storageKey, "1");
        }
      } catch {
        // Session-level dedupe is optional.
      }

      if (!alreadyStarted) {
        trackMixpanel("Demo Started", {
          surface: "demo",
          demo: true,
          demo_location: "app",
          demo_page: getDemoPageName(pathname),
          entry_path: pathname,
        });
      }
    }

    const pageViewKey = `${pathname}?${demoSearchParamsKey}`;

    if (demoPageViewedKeyRef.current === pageViewKey) return;
    demoPageViewedKeyRef.current = pageViewKey;

    trackMixpanel("Demo Page Viewed", {
      surface: "demo",
      demo: true,
      demo_location: "app",
      demo_page: getDemoPageName(pathname),
      path: pathname,
    });
  }, [
    demoSearchParamsKey,
    isDemoWorkspace,
    pathname,
  ]);

  // Records and custom Watchlist pages should never arrive with only
  // the 48px collapsed rail.
  useEffect(() => {
    const inRecords = pathname.startsWith(demoWorkspaceHref("/records"));
    const inCustomWatchlist = pathname.startsWith(
      demoWorkspaceHref("/watchlists/records"),
    );

    if (!inRecords && !inCustomWatchlist) return;

    setCollapsed(false);
    setCollapsedSections((current) => {
      const section = inCustomWatchlist ? "Watchlists" : "Relationships";
      if (!current.has(section)) return current;

      const next = new Set(current);
      next.delete(section);
      return next;
    });
  }, [pathname]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        "bantico:sidebar-collapsed-sections",
        JSON.stringify(Array.from(collapsedSections)),
      );
    } catch {
      // Sidebar preferences should never block navigation.
    }
  }, [collapsedSections]);

  function toggleSidebarSection(sectionLabel: string) {
    setCollapsedSections((current) => {
      const next = new Set(current);

      if (next.has(sectionLabel)) {
        next.delete(sectionLabel);
      } else {
        next.add(sectionLabel);
      }

      return next;
    });
  }
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [business, setBusiness] = useState<BusinessDoc | null>(null);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [lists, setLists] = useState<ListDoc[]>([]);
  const [workspacePipelines, setWorkspacePipelines] =
    useState<WorkspacePipelineDoc[]>([]);
  const [trackedSearches, setTrackedSearches] = useState<TrackedSearchDoc[]>([]);
  const [pipelinePostings, setPipelinePostings] = useState<PipelinePostingDoc[]>([]);
  const [hiddenTrackedPipelineIds, setHiddenTrackedPipelineIds] =
    useState<Set<string>>(() => new Set());
  const [discoverHistory, setDiscoverHistory] = useState<DiscoverHistoryDoc[]>([]);
  const [openTrackedSearchMenuId, setOpenTrackedSearchMenuId] = useState<string | null>(null);
  const [deletingTrackedSearchId, setDeletingTrackedSearchId] = useState<string | null>(null);
  const [openDiscoverSearchMenuId, setOpenDiscoverSearchMenuId] = useState<string | null>(null);
  const [openRelationshipListMenuId, setOpenRelationshipListMenuId] = useState<string | null>(null);
  const [deletingRelationshipListId, setDeletingRelationshipListId] = useState<string | null>(null);
  const [deletingDiscoverSearchId, setDeletingDiscoverSearchId] = useState<string | null>(null);
  const [renamingDiscoverSearchId, setRenamingDiscoverSearchId] = useState<string | null>(null);
  const [editingDiscoverSearchId, setEditingDiscoverSearchId] = useState<string | null>(null);
  const [renameDiscoverValue, setRenameDiscoverValue] = useState("");
  const [renameDiscoverError, setRenameDiscoverError] = useState<string | null>(null);

  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);

  const organisationId = cleanId(workspaceContext?.organisationId);
  const workspaceId = cleanId(workspaceContext?.workspaceId);
  const effectiveProjectId = cleanId(selectedProjectId);
  const effectiveWorkspaceId = workspaceId;

  const workspaceRef = useMemo(() => {
    // Demo workspace is completely detached from Firestore data.
    if (isDemoWorkspace || !organisationId || !workspaceId) return null;

    return doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );
  }, [organisationId, workspaceId, isDemoWorkspace]);

  const sidebarSections = useMemo<SidebarSection[]>(() => {
    // Every sidebar destination is a normal object with a literal href.
    // Only user-created records use their Firestore document ID in the URL.

    const realDiscoverItems: SidebarItem[] = discoverHistory.map((savedSearch) => ({
      label: getDiscoverHistoryDisplayName(savedSearch),
      href: demoWorkspaceHref(
        `/discover?searchId=${encodeURIComponent(savedSearch.id)}`,
      ),
      icon: History,
      discoverSearchId: savedSearch.id,
    }));

    const discoverItems: SidebarItem[] =
      isDemoWorkspace ? MOCK_FIND_ITEMS : realDiscoverItems;

    const realOpportunityFeedItems: SidebarItem[] = trackedSearches.map(
      (trackedSearch) => {
        const unreadCount = Number(trackedSearch.unreadCount);

        return {
          label: getTrackedSearchDisplayName(trackedSearch),
          href: demoWorkspaceHref(
            `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
              cleanId(trackedSearch.searchId) || cleanId(trackedSearch.id),
            )}`,
          ),
          icon: BookmarkPlus,
          trackedSearchDocumentId: cleanId(trackedSearch.id),
          trackedSearchCanonicalId:
            cleanId(trackedSearch.searchId) || cleanId(trackedSearch.id),
          count:
            Number.isFinite(unreadCount) && unreadCount > 0
              ? unreadCount
              : undefined,
        };
      },
    );

    // Demo-only local UI data. Nothing here reads, writes, changes,
    // or deletes the user's Firestore tracked-search data.
    // The real app keeps using actual Firestore data outside /demo-workspace.
    const opportunityFeedItems: SidebarItem[] =
      isDemoWorkspace
        ? MOCK_OPPORTUNITY_FEED_ITEMS
        : realOpportunityFeedItems;

    const customRelationshipItems: SidebarItem[] = lists
      .filter((list) => {
        const id = cleanId(list.id).toLowerCase();
        const name = getListDisplayName(list)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "");
        const kind = normalizeStatusKey(list.type || list.view);

        return (
          id !== "all-relationships" &&
          name !== "allrelationships" &&
          !kind.includes("watchlist")
        );
      })
      .map((list) => {
        const id = cleanId(list.id);

        return {
          label: getListDisplayName(list),
          href: demoWorkspaceHref(`/records/${encodeURIComponent(id)}`),
          icon: getListIcon(list),
          relationshipListId: id,
        };
      })
      .filter((item) => Boolean(item.href));

    const customWatchlistItems: SidebarItem[] = lists
      .filter((list) => {
        const kind = normalizeStatusKey(list.type || list.view);
        return kind.includes("watchlist");
      })
      .map((list) => {
        const id = cleanId(list.id);

        return {
          label: getListDisplayName(list),
          href: demoWorkspaceHref(
            `/watchlists/records/${encodeURIComponent(id)}`,
          ),
          icon: BookmarkPlus,
          relationshipListId: id,
        };
      })
      .filter((item) => Boolean(item.href));

    const trackedSearchByAlias = new Map<string, TrackedSearchDoc>();

    trackedSearches.forEach((trackedSearch) => {
      [cleanId(trackedSearch.id), cleanId(trackedSearch.searchId)]
        .filter(Boolean)
        .forEach((alias) => trackedSearchByAlias.set(alias, trackedSearch));
    });

    const pipelineResultsByTrackedSearch = new Map<string, Set<string>>();

    pipelinePostings.forEach((posting) => {
      if (normalizeStatusKey(posting.status) !== "posted") return;

      const trackedSearch = trackedSearchByAlias.get(
        cleanId(posting.trackedSearchId),
      );
      if (!trackedSearch) return;

      const trackedSearchId =
        cleanId(trackedSearch.searchId) || cleanId(trackedSearch.id);
      const resultId = cleanId(posting.resultId) || cleanId(posting.id);

      if (!trackedSearchId || !resultId) return;

      const resultIds =
        pipelineResultsByTrackedSearch.get(trackedSearchId) || new Set<string>();
      resultIds.add(resultId);
      pipelineResultsByTrackedSearch.set(trackedSearchId, resultIds);
    });

    const trackedPipelineItems: SidebarSubItem[] = trackedSearches.flatMap(
      (trackedSearch) => {
        const trackedSearchId =
          cleanId(trackedSearch.searchId) || cleanId(trackedSearch.id);
        const trackedSearchDocumentId = cleanId(trackedSearch.id);
        const resultIds = pipelineResultsByTrackedSearch.get(trackedSearchId);

        if (
          !trackedSearchId ||
          hiddenTrackedPipelineIds.has(trackedSearchId) ||
          hiddenTrackedPipelineIds.has(trackedSearchDocumentId) ||
          !resultIds?.size
        ) {
          return [];
        }

        return [
          {
            label: getTrackedSearchDisplayName(trackedSearch),
            href: demoWorkspaceHref(
              `/pipeline?trackedSearchId=${encodeURIComponent(
                trackedSearchId,
              )}`,
            ),
            icon: LinkSquare,
            trackedSearchId,
            count: resultIds.size,
          },
        ];
      },
    );

    const workspacePipelineItems: SidebarSubItem[] = workspacePipelines.map(
      (pipeline) => {
        const params = new URLSearchParams();
        params.set("pipelineId", pipeline.id);
        params.set("view", "detail");

        if (!isDemoWorkspace && effectiveWorkspaceId) {
          params.set("workspaceId", effectiveWorkspaceId);
        }

        const leadCount = Math.max(
          Number(pipeline.leadCount) || 0,
          Number(pipeline.contactCount) || 0,
          Number(pipeline.totalContacts) || 0,
        );

        return {
          label: getWorkspacePipelineDisplayName(pipeline),
          href: demoWorkspaceHref(`/pipeline?${params.toString()}`),
          icon: LinkSquare,
          pipelineId: pipeline.id,
          count: leadCount > 0 ? leadCount : undefined,
        };
      },
    );

    const pipelineChildren = Array.from(
      new Map(
        [...workspacePipelineItems, ...trackedPipelineItems].map((item) => [
          item.href,
          item,
        ]),
      ).values(),
    );

    const pipelineCount = pipelineChildren.reduce(
      (total, item) => total + (Number(item.count) || 0),
      0,
    );

    return [
      {
        label: "Find",
        items: discoverItems,
      },
      {
        label: "Opportunity feed",
        items: opportunityFeedItems,
      },
      {
        label: "Pipeline",
        items: [
          {
            label: "Opportunities",
            href: demoWorkspaceHref("/pipeline"),
            icon: LinkSquare,
            count: pipelineCount > 0 ? pipelineCount : undefined,
            children: pipelineChildren,
          },
        ],
      },
      {
        label: "Conversations",
        items: [
          {
            label: "Chats",
            href: demoWorkspaceHref("/inbox/chats"),
            icon: MessagesSquare,
          },
          {
            label: "Comments",
            href: demoWorkspaceHref("/inbox/comments"),
            icon: Comment,
          },
        ],
      },
      {
        label: "Relationships",
        items: [
          {
            label: "All relationships",
            href: demoWorkspaceHref("/records/All-Relationships"),
            icon: Users,
          },
          ...customRelationshipItems,
        ],
      },
      {
        label: "Watchlists",
        items: [
          {
            label: "All watchlists",
            href: demoWorkspaceHref("/watchlists"),
            icon: BookmarkPlus,
          },
          ...customWatchlistItems,
        ],
      },
      {
        label: "Follow-up",
        items: [
          {
            label: "Tasks",
            href: demoWorkspaceHref("/tasks"),
            icon: ListTodo,
          },
          {
            label: "Notes",
            href: demoWorkspaceHref("/notes"),
            icon: NotebookPen,
          },
        ],
      },
  
    ];
  }, [
    lists,
    workspacePipelines,
    trackedSearches,
    pipelinePostings,
    hiddenTrackedPipelineIds,
    discoverHistory,
    effectiveWorkspaceId,
    isDemoWorkspace,
  ]);


  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);

      if (!user || typeof window === "undefined") {
        setSelectedProjectId("");
        return;
      }

      const storedProjectId =
        window.localStorage.getItem(
          "bantico:selectedProjectId",
        ) ||
        window.localStorage.getItem(
          "selectedProjectId",
        ) ||
        "";

      setSelectedProjectId(cleanId(storedProjectId));
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    let cancelled = false;

    if (isDemoWorkspace) {
      // Never resolve or read a real Bantico workspace in demo mode.
      // User-created demo pipelines come only from sessionStorage.
      setWorkspaceContext(null);
      setBusiness(null);
      setProjects([]);
      setLists(readDemoRelationshipLists());
      setWorkspacePipelines(readDemoWorkspacePipelines());
      setTrackedSearches([]);
      setPipelinePostings([]);
      setHiddenTrackedPipelineIds(new Set());
      setDiscoverHistory([]);
      return;
    }

    if (!currentUser) {
      setWorkspaceContext(null);
      return;
    }

    setWorkspaceContext(null);

    void resolveBanticoWorkspaceContext(currentUser)
      .then((context) => {
        if (!cancelled) {
          setWorkspaceContext(context);
        }
      })
      .catch((error) => {
        console.error(
          "Failed to resolve Organisation WorkSpace for sidebar:",
          error,
        );

        if (!cancelled) {
          setWorkspaceContext(null);
          setBusiness(null);
          setProjects([]);
          setLists([]);
          setWorkspacePipelines([]);
          setTrackedSearches([]);
          setPipelinePostings([]);
          setHiddenTrackedPipelineIds(new Set());
          setDiscoverHistory([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [currentUser?.uid, isDemoWorkspace]);

  useEffect(() => {
    if (isDemoWorkspace) {
      const syncDemoPipelines = () => {
        setWorkspacePipelines(readDemoWorkspacePipelines());
      };

      syncDemoPipelines();

      window.addEventListener(
        "bantico:demo-pipeline-created",
        syncDemoPipelines,
      );
      window.addEventListener("storage", syncDemoPipelines);

      return () => {
        window.removeEventListener(
          "bantico:demo-pipeline-created",
          syncDemoPipelines,
        );
        window.removeEventListener("storage", syncDemoPipelines);
      };
    }

    if (!workspaceRef) {
      setWorkspacePipelines([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "Pipeline"),
        limit(100),
      ),
      (snapshot) => {
        const nextPipelines = snapshot.docs
          .map(
            (pipelineDocument) =>
              ({
                id: pipelineDocument.id,
                ...(pipelineDocument.data() as DocumentData),
              }) as WorkspacePipelineDoc,
          )
          .filter(isVisibleWorkspacePipeline)
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.updatedAt) ||
              getTimestampMilliseconds(first.createdAt);
            const secondTimestamp =
              getTimestampMilliseconds(second.updatedAt) ||
              getTimestampMilliseconds(second.createdAt);

            if (firstTimestamp !== secondTimestamp) {
              return secondTimestamp - firstTimestamp;
            }

            return getWorkspacePipelineDisplayName(first).localeCompare(
              getWorkspacePipelineDisplayName(second),
            );
          });

        setWorkspacePipelines(nextPipelines);
      },
      (error) => {
        console.error("Failed to fetch workspace pipelines for sidebar:", error);
        setWorkspacePipelines([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, isDemoWorkspace]);

  useEffect(() => {
    // Demo workspace must never read the real Opportunity Feed.
    // The demo sidebar uses MOCK_OPPORTUNITY_FEED_ITEMS instead.
    if (isDemoWorkspace) {
      setTrackedSearches([]);
      return;
    }

    if (!workspaceRef) {
      setTrackedSearches([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "trackedSearches"),
        limit(100),
      ),
      (snapshot) => {
        const nextTrackedSearches = snapshot.docs
          .map(
            (trackedSearchDoc) =>
              ({
                ...(trackedSearchDoc.data() as DocumentData),
                id: trackedSearchDoc.id,
              }) as TrackedSearchDoc,
          )
          .filter(isVisibleTrackedSearch)
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.updatedAt) ||
              getTimestampMilliseconds(first.createdAt);
            const secondTimestamp =
              getTimestampMilliseconds(second.updatedAt) ||
              getTimestampMilliseconds(second.createdAt);

            return secondTimestamp - firstTimestamp;
          });

        setTrackedSearches(nextTrackedSearches);
      },
      (error) => {
        console.error("Failed to fetch tracked searches for sidebar:", error);
        setTrackedSearches([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, isDemoWorkspace]);

  useEffect(() => {
    if (!workspaceRef) {
      setHiddenTrackedPipelineIds(new Set());
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "pipelines"),
        limit(250),
      ),
      (snapshot) => {
        const hiddenIds = new Set<string>();

        snapshot.docs.forEach((pipelineDocument) => {
          const pipeline = {
            id: pipelineDocument.id,
            ...(pipelineDocument.data() as DocumentData),
          } as TrackedPipelineStateDoc;

          if (!isDeletedTrackedPipeline(pipeline)) return;

          getTrackedPipelineAliases(pipeline).forEach((alias) => {
            hiddenIds.add(alias);
          });
        });

        setHiddenTrackedPipelineIds(hiddenIds);
      },
      (error) => {
        console.error(
          "Failed to fetch deleted tracked pipelines for sidebar:",
          error,
        );
        setHiddenTrackedPipelineIds(new Set());
      },
    );

    return () => unsubscribe();
  }, [workspaceRef]);

  useEffect(() => {
    if (!workspaceRef) {
      setPipelinePostings([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "redditCommentPosts"),
        where("status", "==", "posted"),
        limit(250),
      ),
      (snapshot) => {
        const nextPipelinePostings = snapshot.docs
          .map(
            (postingDocument) =>
              ({
                id: postingDocument.id,
                ...(postingDocument.data() as DocumentData),
              }) as PipelinePostingDoc,
          )
          .filter(
            (posting) =>
              normalizeStatusKey(posting.status) ===
                "posted" &&
              Boolean(cleanId(posting.trackedSearchId)),
          )
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.postedAt) ||
              getTimestampMilliseconds(first.updatedAt) ||
              getTimestampMilliseconds(first.startedAt);
            const secondTimestamp =
              getTimestampMilliseconds(second.postedAt) ||
              getTimestampMilliseconds(second.updatedAt) ||
              getTimestampMilliseconds(second.startedAt);

            return secondTimestamp - firstTimestamp;
          });

        setPipelinePostings(nextPipelinePostings);
      },
      (error) => {
        console.error(
          "Failed to fetch contacted opportunities for sidebar:",
          error,
        );
        setPipelinePostings([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef]);

  useEffect(() => {
    if (!workspaceRef) {
      setDiscoverHistory([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "redditSearches"),
        where("status", "==", "completed"),
        limit(25),
      ),
      (snapshot) => {
        const nextHistory = snapshot.docs
          .map(
            (searchDocument) =>
              ({
                id: searchDocument.id,
                ...(searchDocument.data() as DocumentData),
              }) as DiscoverHistoryDoc,
          )
          .filter((savedSearch) => {
            const status = normalizeStatusKey(savedSearch.status);

            return (
              safeString(savedSearch.query).length > 0 &&
              status === "completed"
            );
          })
          .sort((first, second) => {
            const firstTimestamp =
              getTimestampMilliseconds(first.updatedAt) ||
              getTimestampMilliseconds(first.searchedAt) ||
              getTimestampMilliseconds(first.requestedAt);
            const secondTimestamp =
              getTimestampMilliseconds(second.updatedAt) ||
              getTimestampMilliseconds(second.searchedAt) ||
              getTimestampMilliseconds(second.requestedAt);

            return secondTimestamp - firstTimestamp;
          })
          .slice(0, 5);

        setDiscoverHistory(nextHistory);
      },
      (error) => {
        console.error("Failed to fetch Discover history:", error);
        setDiscoverHistory([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;

      if (accountMenuRef.current && !accountMenuRef.current.contains(target)) {
        setAccountMenuOpen(false);
      }


      const element = event.target as Element | null;

      if (!element?.closest("[data-tracked-search-menu]")) {
        setOpenTrackedSearchMenuId(null);
      }

      if (!element?.closest("[data-discover-search-menu]")) {
        setOpenDiscoverSearchMenuId(null);
      }

      if (!element?.closest("[data-relationship-list-menu]")) {
        setOpenRelationshipListMenuId(null);
      }

    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        setPipelineCreateModalOpen(false);
        setRelationshipCreateModalOpen(false);
        setRoadmapOpen(false);
        setOpenTrackedSearchMenuId(null);
        setOpenDiscoverSearchMenuId(null);
        setOpenRelationshipListMenuId(null);
        cancelDiscoverSearchRename();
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
    if (!workspaceRef) {
      setBusiness(null);
      return;
    }

    const unsubscribe = onSnapshot(
      workspaceRef,
      (snap) => {
        setBusiness(snap.exists() ? (snap.data() as BusinessDoc) : null);
      },
      (error) => {
        console.error("Failed to fetch sidebar workspace:", error);
        setBusiness(null);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef]);

  useEffect(() => {
    if (!workspaceRef) {
      setProjects([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "Projects"),
        limit(100),
      ),
      (snap) => {
        const nextProjects = snap.docs
          .map((projectDoc) => {
            return {
              id: projectDoc.id,
              ...(projectDoc.data() as DocumentData),
            } as ProjectDoc;
          })
          .filter(isActiveProject)
          .sort((a, b) =>
            getProjectDisplayName(a).localeCompare(getProjectDisplayName(b)),
          );

        setProjects(nextProjects);
      },
      (error) => {
        console.error("Failed to fetch sidebar projects:", error);
        setProjects([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef]);

  useEffect(() => {
    if (isDemoWorkspace) {
      const syncDemoRelationshipLists = () => {
        setLists(readDemoRelationshipLists());
      };

      syncDemoRelationshipLists();

      window.addEventListener(
        "bantico:demo-relationship-list-changed",
        syncDemoRelationshipLists,
      );
      window.addEventListener("storage", syncDemoRelationshipLists);

      return () => {
        window.removeEventListener(
          "bantico:demo-relationship-list-changed",
          syncDemoRelationshipLists,
        );
        window.removeEventListener("storage", syncDemoRelationshipLists);
      };
    }

    if (!workspaceRef) {
      setLists([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(workspaceRef, "Lists"),
        limit(100),
      ),
      (snap) => {
        const nextLists = snap.docs
          .map((listDoc) => ({
            id: listDoc.id,
            ...(listDoc.data() as DocumentData),
          }) as ListDoc)
          .filter(isActiveList)
          .sort((a, b) =>
            getListDisplayName(a).localeCompare(getListDisplayName(b)),
          );

        setLists(nextLists);
      },
      (error) => {
        console.error("Failed to fetch sidebar lists:", error);
        setLists([]);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, isDemoWorkspace]);

  const selectedProject = useMemo(() => {
    return findSelectedProject(projects, effectiveProjectId);
  }, [projects, effectiveProjectId]);

  const workspaceName =
    business?.name ||
    business?.businessName ||
    business?.companyName ||
    "Workspace";

  const selectedProjectName = isDemoWorkspace
    ? "Demo Project"
    : selectedProject
      ? getProjectDisplayName(selectedProject)
      : effectiveProjectId
        ? prettyNameFromId(effectiveProjectId)
        : workspaceName;

  const profileName = isDemoWorkspace
    ? "Nora Klein"
    : currentUser?.displayName ||
      (currentUser?.email ? currentUser.email.split("@")[0] : "Profile");

  const profileEmail = isDemoWorkspace
    ? "nora.klein@demo.example"
    : currentUser?.email || "Signed in";

  // Demo workspace must never expose the signed-in user's real profile image.
  // Nora uses the existing initials fallback avatar in the sidebar.
  const profileAvatar = isDemoWorkspace
    ? null
    : currentUser?.photoURL || null;

  const selectedProjectLogo =
    selectedProject?.logo?.url ||
    selectedProject?.logoUrl ||
    selectedProject?.profileImageUrl ||
    selectedProject?.imageUrl ||
    business?.logo?.url ||
    business?.logoUrl ||
    null;

  const profileInitials =
    profileName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0))
      .join("")
      .toUpperCase() || "PR";

  function renderAvatar(sizeClass = "h-[20px] w-[20px]") {
    const avatarSize = sizeClass.includes("30px") ? 30 : 20;

    if (profileAvatar) {
      return (
        <img
          src={profileAvatar}
          alt=""
          width={avatarSize}
          height={avatarSize}
          draggable={false}
          className={`${sizeClass} shrink-0 object-cover`}
          style={{
            display: "block",
            width: `${avatarSize}px`,
            height: `${avatarSize}px`,
            minWidth: `${avatarSize}px`,
            minHeight: `${avatarSize}px`,
            maxWidth: `${avatarSize}px`,
            maxHeight: `${avatarSize}px`,
            flex: "0 0 auto",
            objectFit: "cover",
            borderRadius: "6px",
            clipPath: "inset(0 round 6px)",
          }}
        />
      );
    }

    const isDemoProfile =
      isDemoWorkspace && profileName === "Nora Klein";

    return (
      <span
        className={`${sizeClass} flex shrink-0 items-center justify-center text-[9px] font-semibold uppercase ${
          isDemoProfile
            ? "bg-[#7A74FF] text-white"
            : "bg-[#FAFAFA] text-[#858585]"
        }`}
        style={{
          display: "inline-flex",
          width: `${avatarSize}px`,
          height: `${avatarSize}px`,
          minWidth: `${avatarSize}px`,
          minHeight: `${avatarSize}px`,
          maxWidth: `${avatarSize}px`,
          maxHeight: `${avatarSize}px`,
          flex: "0 0 auto",
          borderRadius: "6px",
          clipPath: "inset(0 round 6px)",
        }}
      >
        {profileInitials}
      </span>
    );
  }


  async function handleLogout() {
    setAccountMenuOpen(false);

    try {
      await signOut(auth);
      router.replace("/login");
    } catch (error) {
      console.error("Failed to log out:", error);
    }
  }

  function handleSwitchProject(project: ProjectDoc) {
    const nextProjectId = getProjectCanonicalId(project);

    if (!nextProjectId) return;

    setAccountMenuOpen(false);
    setSelectedProjectId(nextProjectId);

    if (typeof window !== "undefined") {
      window.localStorage.setItem(
        "bantico:selectedProjectId",
        nextProjectId,
      );
      window.localStorage.setItem(
        "selectedProjectId",
        nextProjectId,
      );
    }
  }

  function handleDemoSidebarLinkCapture(
    event: React.MouseEvent<HTMLElement>,
  ) {
    const target = event.target as Element | null;
    const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
    const rawHref = anchor?.getAttribute("href")?.trim() || "";

    if (!rawHref) return;

    const isExternalHref =
      rawHref.startsWith("http://") ||
      rawHref.startsWith("https://") ||
      rawHref.startsWith("mailto:") ||
      rawHref.startsWith("tel:") ||
      rawHref.startsWith("#");

    if (isExternalHref) return;

    const demoHref = rawHref.startsWith(DEMO_WORKSPACE_PREFIX)
      ? rawHref
      : rawHref.startsWith("/")
        ? demoWorkspaceHref(rawHref)
        : "";

    if (isDemoWorkspace && demoHref) {
      const destinationPath = demoHref.split("?")[0];

      trackMixpanel("Demo Navigation Clicked", {
        surface: "demo",
        demo: true,
        demo_location: "app",
        demo_page: getDemoPageName(pathname),
        destination: getDemoPageName(destinationPath),
        location: "sidebar",
      });
    }

    if (rawHref.startsWith(DEMO_WORKSPACE_PREFIX)) {
      return;
    }

    if (rawHref.startsWith("/")) {
      event.preventDefault();
      event.stopPropagation();
      router.push(demoWorkspaceHref(rawHref));
    }
  }

  function goToDiscover() {
    if (isDemoWorkspace) {
      trackMixpanel("Demo Navigation Clicked", {
        surface: "demo",
        demo: true,
        demo_location: "app",
        demo_page: getDemoPageName(pathname),
        destination: "discover",
        location: "sidebar_search",
      });
    }

    router.push(demoWorkspaceHref("/discover"));
  }

  function createNewDiscover() {
    const href = demoWorkspaceHref("/discover");

    setOpenDiscoverSearchMenuId(null);
    setEditingDiscoverSearchId(null);
    setRenameDiscoverValue("");
    setRenameDiscoverError(null);

    // The Discover page already treats /discover without a searchId as the
    // new-search screen. Do not add an unsupported query parameter here.
    if (isDemoWorkspace) {
      trackMixpanel("Demo Navigation Clicked", {
        surface: "demo",
        demo: true,
        demo_location: "app",
        demo_page: getDemoPageName(pathname),
        destination: "discover",
        location: "sidebar_new_search",
      });
    }

    router.replace(href, { scroll: false });
  }

  function openRelationshipListCreator(
    initialRecordType: "relationships" | "pipeline" | "watchlist" = "relationships",
  ) {
    setRelationshipListName("");
    setRelationshipListRecordType(initialRecordType);
    setRelationshipRecordTypeMenuOpen(false);
    setRelationshipListError(null);
    setRelationshipCreateModalOpen(true);
  }

  function closeRelationshipListCreator() {
    if (creatingRelationshipList) return;

    setRelationshipCreateModalOpen(false);
    setRelationshipListName("");
    setRelationshipListRecordType("relationships");
    setRelationshipRecordTypeMenuOpen(false);
    setRelationshipListError(null);
  }

  async function createRelationshipList() {
    const name = relationshipListName.trim().replace(/\s+/g, " ");

    if (isDemoWorkspace) {
      if (creatingRelationshipList) return;

      if (!name) {
        setRelationshipListError("Enter a list name.");
        return;
      }

      setCreatingRelationshipList(true);
      setRelationshipListError(null);

      try {
        const listId = makeDemoRelationshipListId(name);
        const view =
          relationshipListRecordType === "pipeline"
            ? "pipeline"
            : relationshipListRecordType === "watchlist"
              ? "watchlist"
              : "table";

        const demoList: ListDoc = {
          id: listId,
          name,
          title: name,
          listName: name,
          slug: listId,
          type: relationshipListRecordType,
          view,
          active: true,
          archived: false,
          deleted: false,
          status: "active",
        };

        const nextLists = upsertDemoRelationshipList(demoList);
        setLists(nextLists);

        // Custom Watchlists are manual lists: they start with ZERO members.
        // Only people explicitly added by the user should appear.
        try {
          if (relationshipListRecordType === "watchlist") {
            window.sessionStorage.setItem(
              `bantico:demo-custom-watchlist-members:v5:${listId}`,
              JSON.stringify([]),
            );
          } else {
            window.sessionStorage.removeItem(
              `bantico:demo-relationship-list:${listId}`,
            );
          }
        } catch {
          // Optional demo storage only.
        }

        const createdRecordType = relationshipListRecordType;

        setRelationshipCreateModalOpen(false);
        setRelationshipListName("");
        setRelationshipListRecordType("relationships");
        setRelationshipRecordTypeMenuOpen(false);

        router.push(
          demoWorkspaceHref(
            createdRecordType === "watchlist"
              ? `/watchlists/records/${encodeURIComponent(listId)}`
              : `/records/${encodeURIComponent(listId)}`,
          ),
        );
      } finally {
        setCreatingRelationshipList(false);
      }

      return;
    }

    if (!currentUser || !workspaceRef || creatingRelationshipList) return;

    if (!name) {
      setRelationshipListError("Enter a list name.");
      return;
    }

    setCreatingRelationshipList(true);
    setRelationshipListError(null);

    try {
      const listRef = await addDoc(
        collection(workspaceRef, "Lists"),
        {
          name,
          title: name,
          listName: name,
          type: relationshipListRecordType,
          recordType: relationshipListRecordType,
          view:
            relationshipListRecordType === "pipeline"
              ? "pipeline"
              : relationshipListRecordType === "watchlist"
                ? "watchlist"
                : "table",
          membershipMode: "manual",
          autoPopulate: false,
          memberCount: 0,
          active: true,
          organisationId,
          workspaceId,
          createdByUid: currentUser.uid,
          archived: false,
          deleted: false,
          status: "active",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      const createdRecordType = relationshipListRecordType;

      setRelationshipCreateModalOpen(false);
      setRelationshipListName("");
      setRelationshipListRecordType("relationships");
      setRelationshipRecordTypeMenuOpen(false);

      router.push(
        demoWorkspaceHref(
          createdRecordType === "watchlist"
            ? `/watchlists/records/${encodeURIComponent(listRef.id)}`
            : `/records/${encodeURIComponent(listRef.id)}`,
        ),
      );
    } catch (error) {
      console.error("Failed to create relationship list:", error);
      setRelationshipListError("Could not create the list. Try again.");
    } finally {
      setCreatingRelationshipList(false);
    }
  }

  async function deleteRelationshipList(item: SidebarItem) {
    const listId = cleanId(item.relationshipListId);

    if (!listId || deletingRelationshipListId) return;

    const listBeingDeleted = lists.find(
      (list) => cleanId(list.id) === listId,
    );
    const deletingWatchlist = normalizeStatusKey(
      listBeingDeleted?.type || listBeingDeleted?.view,
    ).includes("watchlist");

    if (isDemoWorkspace) {
      setOpenRelationshipListMenuId(null);
      setDeletingRelationshipListId(listId);

      const nextLists = removeDemoRelationshipList(listId);
      setLists(nextLists);

      try {
        if (deletingWatchlist) {
          window.sessionStorage.removeItem(
            `bantico:demo-custom-watchlist-members:v5:${listId}`,
          );
        } else {
          window.sessionStorage.removeItem(
            `bantico:demo-relationship-list:${listId}`,
          );
        }
      } catch {
        // Optional demo storage only.
      }

      const activeListPath = demoWorkspaceHref(
        deletingWatchlist
          ? `/watchlists/records/${encodeURIComponent(listId)}`
          : `/records/${encodeURIComponent(listId)}`,
      );

      if (
        pathname === activeListPath ||
        pathname.startsWith(`${activeListPath}/`)
      ) {
        router.replace(
          deletingWatchlist
            ? demoWorkspaceHref("/watchlists")
            : demoWorkspaceHref("/records/All-Relationships"),
        );
      }

      setDeletingRelationshipListId(null);
      return;
    }

    if (!workspaceRef) return;

    const previousLists = lists;

    setOpenRelationshipListMenuId(null);
    setDeletingRelationshipListId(listId);
    setLists((current) =>
      current.filter((list) => cleanId(list.id) !== listId),
    );

    try {
      await updateDoc(doc(workspaceRef, "Lists", listId), {
        active: false,
        archived: true,
        deleted: true,
        status: "deleted",
        updatedAt: serverTimestamp(),
      });

      const activeListPath = demoWorkspaceHref(
        deletingWatchlist
          ? `/watchlists/records/${encodeURIComponent(listId)}`
          : `/records/${encodeURIComponent(listId)}`,
      );

      if (
        pathname === activeListPath ||
        pathname.startsWith(`${activeListPath}/`)
      ) {
        router.replace(
          deletingWatchlist
            ? demoWorkspaceHref("/watchlists")
            : demoWorkspaceHref("/records/All-Relationships"),
        );
      }
    } catch (error) {
      console.error("Failed to delete relationship list:", error);
      setLists(previousLists);
    } finally {
      setDeletingRelationshipListId(null);
    }
  }

  function openRenameDiscoverSearch(child: SidebarSubItem | SidebarItem) {
    const discoverSearchId = cleanId(child.discoverSearchId);

    if (!discoverSearchId || renamingDiscoverSearchId) {
      return;
    }

    setOpenDiscoverSearchMenuId(null);
    setRenameDiscoverError(null);
    setRenameDiscoverValue(child.label);
    setEditingDiscoverSearchId(discoverSearchId);
  }

  function cancelDiscoverSearchRename() {
    if (renamingDiscoverSearchId) return;

    setEditingDiscoverSearchId(null);
    setRenameDiscoverValue("");
    setRenameDiscoverError(null);
  }

  async function saveDiscoverSearchRename() {
    const discoverSearchId = cleanId(editingDiscoverSearchId);
    const cleanedName = renameDiscoverValue.trim().replace(/\s+/g, " ");
    const currentSearch = discoverHistory.find(
      (savedSearch) => cleanId(savedSearch.id) === discoverSearchId,
    );
    const currentName = currentSearch
      ? getDiscoverHistoryDisplayName(currentSearch)
      : "";

    if (!workspaceRef || !discoverSearchId || renamingDiscoverSearchId) {
      return;
    }

    if (!cleanedName) {
      setRenameDiscoverError("Enter a name for this search.");
      return;
    }

    if (cleanedName === currentName.trim()) {
      cancelDiscoverSearchRename();
      return;
    }

    setRenamingDiscoverSearchId(discoverSearchId);
    setRenameDiscoverError(null);

    try {
      await updateDoc(
        doc(workspaceRef, "redditSearches", discoverSearchId),
        { name: cleanedName },
      );

      setEditingDiscoverSearchId(null);
      setRenameDiscoverValue("");
      setOpenDiscoverSearchMenuId(null);
    } catch (error) {
      console.error("Failed to rename Discover search:", error);
      setRenameDiscoverError(
        "The search could not be renamed. Please try again.",
      );
    } finally {
      setRenamingDiscoverSearchId(null);
    }
  }

  async function deleteDiscoverSearch(child: SidebarSubItem | SidebarItem) {
    const discoverSearchId = cleanId(child.discoverSearchId);

    if (!workspaceRef || !discoverSearchId || deletingDiscoverSearchId) {
      return;
    }

    const previousDiscoverHistory = discoverHistory;

    setOpenDiscoverSearchMenuId(null);
    setDeletingDiscoverSearchId(discoverSearchId);
    setDiscoverHistory((current) =>
      current.filter(
        (savedSearch) => cleanId(savedSearch.id) !== discoverSearchId,
      ),
    );

    try {
      await updateDoc(
        doc(workspaceRef, "redditSearches", discoverSearchId),
        {
          status: "deleted",
          deleted: true,
          archived: true,
          showInSidebar: false,
          updatedAt: serverTimestamp(),
        },
      );

      if (currentDiscoverSearchId === discoverSearchId) {
        router.replace(demoWorkspaceHref("/discover"), {
          scroll: false,
        });
      }
    } catch (error) {
      console.error("Failed to delete Discover search:", error);
      setDiscoverHistory(previousDiscoverHistory);
    } finally {
      setDeletingDiscoverSearchId(null);
    }
  }

  async function deleteTrackedSearch(item: SidebarItem) {
    const trackedSearchDocumentId = cleanId(item.trackedSearchDocumentId);

    if (!workspaceRef || !trackedSearchDocumentId || deletingTrackedSearchId) {
      return;
    }

    const previousTrackedSearches = trackedSearches;

    setOpenTrackedSearchMenuId(null);
    setDeletingTrackedSearchId(trackedSearchDocumentId);
    setTrackedSearches((current) =>
      current.filter(
        (trackedSearch) =>
          cleanId(trackedSearch.id) !== trackedSearchDocumentId,
      ),
    );

    try {
      await updateDoc(
        doc(workspaceRef, "trackedSearches", trackedSearchDocumentId),
        {
          isActive: false,
          showInSidebar: false,
          status: "deleted",
          deleted: true,
          archived: true,
          updatedAt: serverTimestamp(),
        },
      );

      const selectedTrackedSearchId =
        typeof window !== "undefined"
          ? new URLSearchParams(window.location.search).get("trackedSearchId")
          : null;

      const canonicalId = cleanId(item.trackedSearchCanonicalId);

      if (
        selectedTrackedSearchId &&
        (selectedTrackedSearchId === trackedSearchDocumentId ||
          selectedTrackedSearchId === canonicalId)
      ) {
        router.replace(demoWorkspaceHref("/discover"), {
          scroll: false,
        });
      }
    } catch (error) {
      console.error("Failed to delete tracked search:", error);
      setTrackedSearches(previousTrackedSearches);
    } finally {
      setDeletingTrackedSearchId(null);
    }
  }

  return (
    <>
      <aside
        data-bantico-desktop-sidebar="true"
        onClickCapture={handleDemoSidebarLinkCapture}
        style={{
          top: `${shellTopPx}px`,
          bottom: 0,
          width: collapsed ? "48px" : "250px",
        }}
        className="fixed left-0 z-[60] hidden flex-col overflow-visible border-r border-[#f3f3f3] bg-[#F4F4F3] transition-[width] duration-150 md:flex"
      >
      <div
        ref={accountMenuRef}
        className={[
          "relative flex h-[44px] mt-1 shrink-0 items-center",
          collapsed ? "justify-center px-[6px]" : "gap-[7px] px-[7px]",
        ].join(" ")}
      >
        <button
          ref={(node) => {
            node?.style.setProperty("border-radius", "30px", "important");
          }}
          type="button"
          onClick={() => setAccountMenuOpen((previous) => !previous)}
          title={collapsed ? profileName : undefined}
          className={[
            "flex h-[26px] min-w-0 items-center transition-colors hover:bg-black/[0.045]",
            collapsed
              ? "w-[28px] justify-center"
              : "flex-1 gap-[6px] px-[3px] pr-[6px]",
          ].join(" ")}
          aria-expanded={accountMenuOpen}
          aria-haspopup="menu"
        >
          <span
            ref={(node) => {
              node?.style.setProperty("border-radius", "6px", "important");
              node?.style.setProperty("overflow", "hidden", "important");
            }}
            className="flex h-[20px] w-[20px] shrink-0 items-center justify-center overflow-hidden"
            style={{
              borderRadius: "6px",
            }}
          >
            {renderAvatar()}
          </span>

          {!collapsed ? (
            <>
              <span className="min-w-0 flex-1 truncate text-left text-[12px] font-medium text-[#444444]">
                {profileName}
              </span>

              <ChevronsUpDown
                className="h-[13px] w-[13px] shrink-0 text-[#8b8b8b]"
                strokeWidth={1.6}
              />
            </>
          ) : null}
        </button>

        {!collapsed ? (
          <div className="ml-auto flex shrink-0 items-center gap-[2px]">
            <button
              type="button"
              onClick={goToDiscover}
              aria-label="Search"
              title="Search"
              className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] text-[#3f3f3f] hover:bg-black/[0.05]"
            >
              <Search className="h-[15px] w-[15px]" strokeWidth={1.8} />
            </button>

            <button
              type="button"
              onClick={() => {
                setAccountMenuOpen(false);
                setCollapsed(true);
              }}
              aria-label="Collapse sidebar"
              title="Collapse sidebar"
              className="flex h-[26px] w-[26px] items-center justify-center rounded-[6px] text-[#3f3f3f] hover:bg-black/[0.05]"
            >
              <ChevronLeft className="h-[16px] w-[16px]" strokeWidth={1.8} />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setCollapsed(false)}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="absolute -right-[13px] top-[9px] flex h-[26px] w-[26px] items-center justify-center rounded-full border border-[#dedede] bg-[#f5f5f5] text-[#555555] shadow-[0_1px_2px_rgba(0,0,0,0.05)] hover:bg-white"
          >
            <ChevronRight className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
        )}

        <div
          ref={(node) => {
            node?.style.setProperty("border-radius", "12px", "important");
            node?.style.setProperty("overflow", "hidden", "important");
          }}
          role="menu"
          className={[
            "absolute top-[38px] z-[100] w-[250px] overflow-hidden !rounded-[12px] border border-black/[0.07] bg-white p-1 shadow-[0_12px_34px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.05)]",
            collapsed ? "left-[48px]" : "left-[7px]",
          ].join(" ")}
          style={{
            borderRadius: "12px",
            opacity: accountMenuOpen ? 1 : 0,
            transform: accountMenuOpen
              ? "translateY(0px) scale(1)"
              : "translateY(-7px) scale(0.985)",
            transformOrigin: "top left",
            pointerEvents: accountMenuOpen ? "auto" : "none",
            transition: `opacity ${MENU_ANIM_MS}ms ${MENU_EASE}, transform ${MENU_ANIM_MS}ms ${MENU_EASE}`,
            willChange: "opacity, transform",
          }}
        >
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            {renderAvatar("h-[30px] w-[30px]")}

            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-semibold text-[#252525]">
                {profileName}
              </div>

              <div className="truncate text-[11px] text-[#8a8a8a]">
                {profileEmail}
              </div>
            </div>
          </div>

          <div className="h-px bg-black/[0.06]" />

          <div className="px-2 pb-1 pt-2 text-[11px] font-medium text-[#898989]">
            Projects
          </div>

          <div className="max-h-[200px] overflow-y-auto">
            {isDemoWorkspace ? (
              <ProjectDropdownRow
                label="Demo Project"
                active
              />
            ) : projects.length > 0 ? (
              projects.map((project) => (
                <ProjectDropdownRow
                  key={project.id}
                  label={getProjectDisplayName(project)}
                  active={isProjectSelected(project, effectiveProjectId)}
                  onClick={() => handleSwitchProject(project)}
                />
              ))
            ) : (
              <ProjectDropdownRow
                label={selectedProjectName}
                active
                href={demoWorkspaceHref("/projects")}
                onClick={() => setAccountMenuOpen(false)}
              />
            )}
          </div>

          <div className="my-1 h-px bg-black/[0.06]" />

          <ProjectDropdownRow
            label="All projects"
            disabled={isDemoWorkspace}
            href={demoWorkspaceHref("/projects")}
            onClick={() => setAccountMenuOpen(false)}
          />

          <ProjectDropdownRow
            label="Settings"
            disabled={isDemoWorkspace}
            href={demoWorkspaceHref("/settings")}
            onClick={() => setAccountMenuOpen(false)}
          />

          <button
            type="button"
            onClick={
              isDemoWorkspace
                ? () => {
                    setAccountMenuOpen(false);

                    trackMixpanel("Demo Exit Clicked", {
                      surface: "demo",
                      demo: true,
                      demo_location: "app",
                      demo_page: getDemoPageName(pathname),
                      destination: "signup_choose_start",
                      location: "account_menu",
                    });

                    try {
                      // Exit demo mode before returning to the onboarding choice page.
                      // Keep organisation/workspace IDs intact because choose-start
                      // needs them if the user decides to activate Bantico.
                      window.sessionStorage.removeItem("bantico.demoMode");
                      window.sessionStorage.removeItem(
                        "bantico.onboarding.startPath",
                      );
                      window.sessionStorage.removeItem(
                        "bantico.onboarding.afterPayment",
                      );
                    } catch {
                      // Storage cleanup must never block navigation.
                    }

                    // Use a full navigation so the demo workspace shell is fully
                    // unmounted and the signup layout starts cleanly.
                    window.location.assign("/signup/choose-start");
                  }
                : handleLogout
            }
            className="flex h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-[14px] font-medium text-[#181925] transition-colors hover:bg-[#f7f7f7]"
          >
            <span>{isDemoWorkspace ? "Go Back" : "Log out"}</span>

            <LogOut
              className="h-[16px] w-[16px] text-[#888888]"
              strokeWidth={1.8}
            />
          </button>
        </div>
      </div>

      <SidebarNotifications
        collapsed={collapsed}
        shellTopPx={shellTopPx}
        userId={currentUser?.uid}
        onTriggerClick={() => setAccountMenuOpen(false)}
      />

      <div className="min-h-0 flex-1 overflow-y-auto px-[8px] pb-4">
        {sidebarSections.map((section) => {
          const sectionCollapsed = collapsedSections.has(section.label);

          return (
          <React.Fragment key={section.label}>
            <LightfieldSectionHeader
              label={section.label}
              collapsed={collapsed}
              sectionCollapsed={sectionCollapsed}
              onToggle={() => toggleSidebarSection(section.label)}
              action={
                section.label === "Find" ? (
                  <button
                    type="button"
                    onClick={createNewDiscover}
                    aria-label="Create new Discover search"
                    title="New Discover"
                    className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                  >
                    <SquarePen
                      className="h-[13px] w-[13px]"
                      strokeWidth={1.8}
                    />
                  </button>
                ) : section.label === "Pipeline" ? (
                  <button
                    type="button"
                    aria-label="Create pipeline"
                    title="New pipeline"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setPipelineCreateModalOpen(true);
                    }}
                    className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                  >
                    <Plus
                      className="h-[13px] w-[13px]"
                      strokeWidth={1.8}
                    />
                  </button>
                ) : section.label === "Relationships" ? (
                  <button
                    type="button"
                    aria-label="Create relationship list"
                    title="New relationship list"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openRelationshipListCreator("relationships");
                    }}
                    className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                ) : section.label === "Watchlists" ? (
                  <button
                    type="button"
                    aria-label="Create watchlist"
                    title="New watchlist"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openRelationshipListCreator("watchlist");
                    }}
                    className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                ) : undefined
              }
            />

            {!sectionCollapsed ? (
            <nav className="space-y-[1px]" aria-label={section.label}>
              {section.items.map((item) => {
                const discoverSearchId = cleanId(item.discoverSearchId);
                const trackedSearchDocumentId = cleanId(
                  item.trackedSearchDocumentId,
                );
                const trackedSearchCanonicalId = cleanId(
                  item.trackedSearchCanonicalId,
                );
                const relationshipListId = cleanId(item.relationshipListId);

                const trackedSearchHrefId = getTrackedSearchIdFromHref(item.href);
                const trackedSearchAliases = new Set(
                  [
                    trackedSearchDocumentId,
                    trackedSearchCanonicalId,
                    trackedSearchHrefId,
                  ].filter(Boolean),
                );

                const isPipelineOverview =
                  item.href === demoWorkspaceHref("/pipeline") && item.label === "Opportunities";

                const active = discoverSearchId
                  ? pathname === demoWorkspaceHref("/discover") &&
                    currentDiscoverSearchId === discoverSearchId
                  : trackedSearchAliases.size > 0
                    ? pathname === demoWorkspaceHref("/opportunity-feed/alerts") &&
                      Boolean(currentTrackedSearchId) &&
                      trackedSearchAliases.has(currentTrackedSearchId)
                    : isPipelineOverview
                      ? pathname === demoWorkspaceHref("/pipeline") &&
                        !currentTrackedSearchId &&
                        !currentPipelineId
                      : isSidebarHrefActive(pathname, item.href, item.exact);

                const discoverMenuOpen =
                  Boolean(discoverSearchId) &&
                  openDiscoverSearchMenuId === discoverSearchId;
                const trackedMenuOpen =
                  Boolean(trackedSearchDocumentId) &&
                  openTrackedSearchMenuId === trackedSearchDocumentId;
                const relationshipMenuOpen =
                  Boolean(relationshipListId) &&
                  openRelationshipListMenuId === relationshipListId;

                const menuOpen =
                  discoverMenuOpen || trackedMenuOpen || relationshipMenuOpen;

                const editing =
                  Boolean(discoverSearchId) &&
                  editingDiscoverSearchId === discoverSearchId;

                const deleting = trackedSearchDocumentId
                  ? deletingTrackedSearchId === trackedSearchDocumentId
                  : relationshipListId
                    ? deletingRelationshipListId === relationshipListId
                    : discoverSearchId
                      ? deletingDiscoverSearchId === discoverSearchId
                      : false;

                const renaming =
                  Boolean(discoverSearchId) &&
                  renamingDiscoverSearchId === discoverSearchId;

                return (
                  <React.Fragment key={`${section.label}-${item.label}-${item.href}`}>
                    <SimpleSidebarItem
                      item={item}
                      active={active}
                      collapsed={collapsed}
                      menuOpen={menuOpen}
                      deleting={deleting}
                      renaming={renaming}
                      editing={editing}
                      renameValue={renameDiscoverValue}
                      renameError={
                        editing ? renameDiscoverError : null
                      }
                      onRenameValueChange={
                        discoverSearchId
                          ? (value) => {
                              setRenameDiscoverValue(value);
                              if (renameDiscoverError) {
                                setRenameDiscoverError(null);
                              }
                            }
                          : undefined
                      }
                      onCommitRename={
                        discoverSearchId
                          ? () => void saveDiscoverSearchRename()
                          : undefined
                      }
                      onCancelRename={
                        discoverSearchId ? cancelDiscoverSearchRename : undefined
                      }
                      onToggleMenu={
                        discoverSearchId
                          ? () =>
                              setOpenDiscoverSearchMenuId((current) =>
                                current === discoverSearchId
                                  ? null
                                  : discoverSearchId,
                              )
                          : trackedSearchDocumentId
                            ? () =>
                                setOpenTrackedSearchMenuId((current) =>
                                  current === trackedSearchDocumentId
                                    ? null
                                    : trackedSearchDocumentId,
                                )
                            : relationshipListId
                              ? () =>
                                  setOpenRelationshipListMenuId((current) =>
                                    current === relationshipListId
                                      ? null
                                      : relationshipListId,
                                  )
                              : undefined
                      }
                      onRename={
                        discoverSearchId
                          ? () => openRenameDiscoverSearch(item)
                          : undefined
                      }
                      onDelete={
                        discoverSearchId
                          ? () => void deleteDiscoverSearch(item)
                          : trackedSearchDocumentId
                            ? () => void deleteTrackedSearch(item)
                            : relationshipListId
                              ? () => void deleteRelationshipList(item)
                              : undefined
                      }
                    />

                    {!collapsed && item.children?.length ? (
                      <div className="mt-[1px] space-y-[1px]">
                        {item.children.map((child) => {
                          const ChildIcon = child.icon;
                          const childTrackedSearchId = cleanId(
                            child.trackedSearchId,
                          );
                          const childPipelineId = cleanId(child.pipelineId);

                          const childActive = childTrackedSearchId
                            ? pathname === demoWorkspaceHref("/pipeline") &&
                              currentTrackedSearchId === childTrackedSearchId
                            : childPipelineId
                              ? pathname === demoWorkspaceHref("/pipeline") &&
                                currentPipelineId === childPipelineId
                              : isSidebarHrefActive(
                                  pathname,
                                  child.href,
                                  child.exact,
                                );

                          return (
                            <Link
                              key={`${child.label}-${child.href}`}
                              href={child.href}
                              aria-current={childActive ? "page" : undefined}
                              className={[
                                "flex h-[28px] w-full items-center gap-[7px] rounded-[6px] py-0 pl-[7px] pr-[7px] text-[12.5px] font-[430] transition-colors duration-100",
                                childActive
                                  ? "bg-black/[0.05] text-[#303030]"
                                  : "text-[#686868] hover:bg-black/[0.04] hover:text-[#3f3f3f]",
                              ].join(" ")}
                            >
                              {ChildIcon ? (
                                <ChildIcon
                                  className="h-[14px] w-[14px] shrink-0 text-[#777777]"
                                  strokeWidth={1.7}
                                />
                              ) : (
                                <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#a8a8a8]" />
                              )}

                              <span className="min-w-0 flex-1 truncate">
                                {child.label}
                              </span>

                              {child.count ? (
                                <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#e8f2ff] px-1 text-[10px] font-medium text-[#4b8fe6]">
                                  {child.count}
                                </span>
                              ) : null}
                            </Link>
                          );
                        })}
                      </div>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </nav>
            ) : null}
          </React.Fragment>
          );
        })}
      </div>

      <div className="shrink-0 border-t border-[#e8e8e8] px-[7px] pt-[6px]">
        <button
          type="button"
          onClick={() => setRoadmapOpen(true)}
          aria-label="Roadmap and ideas"
          title={collapsed ? "Roadmap & ideas" : undefined}
          className={[
            "flex h-[32px] w-full items-center rounded-[7px] text-[13px] font-[450] text-[#55575b] transition-colors hover:bg-black/[0.045]",
            collapsed ? "justify-center px-0" : "gap-[8px] px-[7px]",
            roadmapOpen ? "bg-black/[0.045] text-[#303236]" : "",
          ].join(" ")}
        >
          <Lightbulb
            className="h-[15px] w-[15px] shrink-0 text-[#77797d]"
            strokeWidth={1.8}
          />
          {!collapsed ? <span>Roadmap & ideas</span> : null}
        </button>
      </div>

      <div
        className={[
          "flex h-[43px] shrink-0 items-center",
          collapsed ? "justify-center px-0" : "justify-between px-[13px]",
        ].join(" ")}
      >
        <button
          type="button"
          aria-label="Help"
          title="Help"
          className="flex h-[22px] w-[22px] items-center justify-center rounded-full border border-[#d5d5d5] bg-white text-[#555555] hover:bg-[#fafafa]"
        >
          <CircleHelp className="h-[13px] w-[13px]" strokeWidth={1.8} />
        </button>

        {!collapsed && selectedProjectLogo ? (
          <img
            src={selectedProjectLogo}
            alt={selectedProjectName}
            title={selectedProjectName}
            width={20}
            height={20}
            draggable={false}
            className="h-[20px] w-[20px] rounded-[5px] object-cover"
            style={{
              display: "block",
              width: "20px",
              height: "20px",
              minWidth: "20px",
              minHeight: "20px",
              maxWidth: "20px",
              maxHeight: "20px",
              objectFit: "cover",
              borderRadius: "5px",
              flex: "0 0 auto",
            }}
          />
        ) : null}
      </div>


      </aside>

      {relationshipCreateModalOpen ? (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-black/[0.16] px-4"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              closeRelationshipListCreator();
            }
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="create-relationship-list-title"
            className="grid w-full max-w-[540px] -translate-y-[1px] rounded-[10px] border border-black/[0.06] bg-white shadow-[0_24px_70px_rgba(22,28,45,0.20),0_2px_8px_rgba(22,28,45,0.08)]"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex items-center gap-1 p-3">
              <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[#4a4a4a]">
                <svg
                  viewBox="0 0 64 64"
                  className="h-[18px] w-[18px] fill-current"
                  aria-hidden="true"
                >
                  <path d="M14 16C12.8954 16 12 16.8954 12 18V46C12 47.1046 12.8954 48 14 48C15.1046 48 16 47.1046 16 46V18C16 16.8954 15.1046 16 14 16Z" />
                  <path d="M26 18C24.8954 18 24 18.8954 24 20C24 21.1046 24.8954 22 26 22H50C51.1046 22 52 21.1046 52 20C52 18.8954 51.1046 18 50 18H26Z" />
                  <path d="M26 30C24.8954 30 24 30.8954 24 32C24 33.1046 24.8954 34 26 34H50C51.1046 34 52 33.1046 52 32C52 30.8954 51.1046 30 50 30H26Z" />
                  <path d="M24 44C24 42.8954 24.8954 42 26 42H40C41.1046 42 42 42.8954 42 44C42 45.1046 41.1046 46 40 46H26C24.8954 46 24 45.1046 24 44Z" />
                </svg>
              </span>

              <h2
                id="create-relationship-list-title"
                className="m-0 flex-1 text-[14px] font-medium leading-5 text-[#262626]"
              >
                Create list
              </h2>

              <button
                type="button"
                aria-label="Close create list dialog"
                disabled={creatingRelationshipList}
                onClick={closeRelationshipListCreator}
                className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#777777] transition-colors hover:bg-black/[0.045] hover:text-[#343434] disabled:cursor-default disabled:opacity-45"
              >
                <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>
            </div>

            <form
              className="flex min-h-0 flex-1 flex-col gap-3 px-3 pb-3"
              onSubmit={(event) => {
                event.preventDefault();
                void createRelationshipList();
              }}
            >
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="relationship-list-name"
                  className="text-[12px] font-[450] leading-4 text-[#777777]"
                >
                  Name
                </label>
                <input
                  id="relationship-list-name"
                  autoFocus
                  autoComplete="off"
                  value={relationshipListName}
                  disabled={creatingRelationshipList}
                  onChange={(event) => {
                    setRelationshipListName(event.target.value);
                    if (relationshipListError) setRelationshipListError(null);
                  }}
                  placeholder="List name"
                  className={[
                    "min-h-7 w-full rounded-[6px] border-[0.5px] bg-transparent px-2 text-[14px] font-[450] text-[#252525] outline-none transition-all placeholder:text-[#a6a6a6] hover:border-[#a9a9a9] focus:border-[#8d87ff] focus:ring-1 focus:ring-[#8d87ff]/25 disabled:cursor-not-allowed disabled:text-[#a8a8a8]",
                    relationshipListError
                      ? "border-[#d92d20] focus:border-[#d92d20] focus:ring-[#d92d20]/15"
                      : "border-[#cfcfcf]",
                  ].join(" ")}
                />
                {relationshipListError ? (
                  <p className="m-0 text-[11px] leading-4 text-[#b42318]">
                    {relationshipListError}
                  </p>
                ) : null}
              </div>

              <div className="flex flex-col gap-1">
                <label
                  htmlFor="relationship-list-record-type"
                  className="text-[12px] font-[450] leading-4 text-[#777777]"
                >
                  Record type
                </label>

                <div className="relative">
                  <button
                    id="relationship-list-record-type"
                    type="button"
                    role="combobox"
                    aria-expanded={relationshipRecordTypeMenuOpen}
                    aria-haspopup="listbox"
                    disabled={creatingRelationshipList}
                    onClick={() =>
                      setRelationshipRecordTypeMenuOpen((current) => !current)
                    }
                    className={[
                      "flex min-h-7 w-full items-center justify-between rounded-[6px] border-[0.5px] bg-white px-[7px] py-[4.5px] text-[14px] font-[450] text-[#252525] outline-none transition-all hover:bg-[#fafafa] focus:border-[#8d87ff] focus:ring-1 focus:ring-[#8d87ff]/20 disabled:cursor-not-allowed disabled:text-[#a8a8a8]",
                      relationshipRecordTypeMenuOpen
                        ? "border-[#8d87ff]"
                        : "border-[#cfcfcf]",
                    ].join(" ")}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      {relationshipListRecordType === "pipeline" ? (
                        <LinkSquare
                          className="h-4 w-4 shrink-0 text-[#555555]"
                        />
                      ) : relationshipListRecordType === "watchlist" ? (
                        <BookmarkPlus
                          className="h-4 w-4 shrink-0 text-[#555555]"
                          strokeWidth={1.7}
                        />
                      ) : (
                        <Users
                          className="h-4 w-4 shrink-0 text-[#555555]"
                          strokeWidth={1.7}
                        />
                      )}

                      <span>
                        {relationshipListRecordType === "pipeline"
                          ? "Pipeline"
                          : relationshipListRecordType === "watchlist"
                            ? "Watchlist"
                            : "Relationships"}
                      </span>
                    </span>

                    <ChevronDown
                      className={[
                        "h-3 w-3 shrink-0 text-[#9a9a9a] transition-transform duration-150",
                        relationshipRecordTypeMenuOpen ? "rotate-180" : "",
                      ].join(" ")}
                      strokeWidth={1.8}
                    />
                  </button>

                  {relationshipRecordTypeMenuOpen ? (
                    <div
                      role="listbox"
                      aria-label="Record type"
                      className="absolute left-0 right-0 top-[calc(100%+4px)] z-[175] overflow-hidden rounded-[8px] border border-black/[0.08] bg-white p-[4px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
                    >
                      {[
                        {
                          value: "relationships" as const,
                          label: "Relationships",
                          icon: Users,
                        },
                        {
                          value: "pipeline" as const,
                          label: "Pipeline",
                          icon: LinkSquare,
                        },
                        {
                          value: "watchlist" as const,
                          label: "Watchlist",
                          icon: BookmarkPlus,
                        },
                      ].map((option) => {
                        const OptionIcon = option.icon;
                        const selected =
                          relationshipListRecordType === option.value;

                        return (
                          <button
                            key={option.value}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              setRelationshipListRecordType(option.value);
                              setRelationshipRecordTypeMenuOpen(false);
                            }}
                            className="flex h-[34px] w-full items-center gap-2 rounded-[6px] px-2 text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-black/[0.045]"
                          >
                            <OptionIcon
                              className="h-4 w-4 shrink-0 text-[#666666]"
                              strokeWidth={1.7}
                            />
                            <span className="min-w-0 flex-1 truncate">
                              {option.label}
                            </span>
                            {selected ? (
                              <span
                                aria-hidden="true"
                                className="text-[13px] font-[600] text-[#666666]"
                              >
                                ✓
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mt-3 flex items-center justify-end gap-1.5">
                <button
                  type="button"
                  disabled={creatingRelationshipList}
                  onClick={closeRelationshipListCreator}
                  className="flex h-6 items-center justify-center rounded-[6px] border-[0.5px] border-transparent bg-transparent px-[7px] py-0.5 text-[12px] font-medium text-[#303030] transition-colors hover:bg-black/[0.045] disabled:cursor-default disabled:text-[#a8a8a8]"
                >
                  Discard
                </button>
                <button
                  type="submit"
                  disabled={!relationshipListName.trim() || creatingRelationshipList}
                  className="flex h-6 items-center justify-center rounded-[6px] border-[0.5px] border-[#cfcfcf] bg-white px-[7px] py-0.5 text-[12px] font-medium text-[#303030] shadow-[0_1px_2px_rgba(0,0,0,0.05)] transition-colors hover:bg-[#f7f7f7] disabled:cursor-default disabled:border-[#e4e4e4] disabled:bg-[#fafafa] disabled:text-[#bdbdbd] disabled:shadow-none"
                >
                  {creatingRelationshipList ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {pipelineCreateModalOpen ? (
        <CreateOutreachListPage
          onClose={() => setPipelineCreateModalOpen(false)}
        />
      ) : null}
    </>
  );
}

function MobileTopShell() {
  const pathname = usePathname() || "/overflow";
  const isDemoWorkspace = pathname.startsWith(DEMO_WORKSPACE_PREFIX);

  return (
    <div className="fixed left-0 right-0 top-0 z-[70] flex h-[48px] items-center justify-between border-b border-[#e5e5e5] bg-[#F4F4F3] px-3 md:hidden">
      <div className="flex items-center gap-2">
        <BanticoLogoMark />

        <span className="text-[13px] font-semibold text-[#303030]">
          Bantico
        </span>
      </div>

      <Link
        href={demoWorkspaceHref("/discover")}
        onClick={() => {
          if (!isDemoWorkspace) return;

          trackMixpanel("Demo Navigation Clicked", {
            surface: "demo",
            demo: true,
            demo_location: "app",
            demo_page: getDemoPageName(pathname),
            destination: "discover",
            location: "mobile_header",
          });
        }}
        className="flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#d8d8d8] bg-[#F4F4F3] px-2.5 text-[12px] font-medium text-[#303030]"
      >
        <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
        Discover
      </Link>
    </div>
  );
}

export default function BanticoSidebarShell() {
  return (
    <>
      <style>{`
        .bantico-sidebar-shell-safe img {
          max-width: 100%;
        }
      `}</style>
      <div className="bantico-sidebar-shell-safe contents">
        <DesktopSidebar />
        <MobileTopShell />
      </div>
    </>
  );
}