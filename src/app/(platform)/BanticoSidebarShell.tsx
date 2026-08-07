// app/(platform)/components/BanticoSidebarShell.tsx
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
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";


import { auth, db } from "@/lib/firebaseClient";
import CreateOutreachListPage from "./pipeline/CreateOutreachListPage";
import SidebarNotifications from "./SidebarNotifications/page";
import RoadmapPanel from "./RoadmapPanel";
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

const SIDEBAR_SECTIONS: SidebarSection[] = [
  /*{
    label: "Workspace",
    items: [
      {
        label: "Home",
        href: "/dashboard",
        icon: LayoutDashboard,
        exact: true,
      },
    ],
  },*/
  {
    label: "Find",
    items: [],
  },
  {
    label: "Opportunity feed",
    items: [],
  },
  {
    label: "Pipeline",
    items: [
      {
        label: "Opportunities",
        href: "/pipeline",
        icon: LinkSquare,
      },
    ],
  },
  {
    label: "Conversations",
    items: [
      {
        label: "Chats",
        href: "/inbox/chats",
        icon: MessagesSquare,
      },
      {
        label: "Comments",
        href: "/inbox/comments",
        icon: Comment,
      },
      {
        label: "Email",
        href: "/inbox/email",
        icon: Inbox,
      },
    ],
  },
  {
    label: "Relationships",
    items: [
      {
        label: "All relationships",
        href: "/records/All-Realtionships",
        icon: Users,
      },
       {
        label: "Watchlists",
        href: "/watchlists",
        icon: BookmarkPlus,
      },
    
    ],
  },
  {
    label: "Follow-up",
    items: [
      {
        label: "Tasks",
        href: "/tasks",
        icon: ListTodo,
      },
      {
        label: "Notes",
        href: "/notes",
        icon: NotebookPen,
      },
    ],
  },
  {
    label: "Integration",
    items: [
      {
        label: "Integrations",
        href: "/integrations",
        icon: Plug,
      },
    ],
  },
];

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

function normalizeStatusKey(value: unknown) {
  return safeString(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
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
  return `/opportunity-feed/alerts?trackedSearchId=${encodeURIComponent(
    cleanId(search.searchId) || cleanId(search.id),
  )}`;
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
  return (
    <span
      className="flex shrink-0 mt-0.5 items-center justify-center"
      style={{ width: size, height: size }}
    >
      <img
        src="/Bantico_Logo.svg"
        alt="Bantico"
        className="block h-full w-full object-contain"
      />
    </span>
  );
}

function ProjectDropdownRow({
  label,
  href,
  active = false,
  onClick,
}: {
  label: string;
  href?: string;
  active?: boolean;
  onClick?: () => void;
}) {
  const className = [
    "flex h-9 w-full items-center rounded-[8px] px-2.5 text-[14px] font-medium text-[#181925] transition-colors duration-150 hover:bg-[#F7F7F7]",
    active ? "bg-[#F7F7F7]" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <span className="min-w-0 flex-1 truncate text-left">{label}</span>
  );

  if (href) {
    return (
      <Link href={href} prefetch onClick={onClick} className={className}>
        {content}
      </Link>
    );
  }

  return (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  );
}

function LightfieldSidebarLink({
  item,
  href,
  active,
  collapsed,
  onClick,
  trackedSearchMenuOpen = false,
  deletingTrackedSearch = false,
  onToggleTrackedSearchMenu,
  onDeleteTrackedSearch,
  discoverSearchMenuOpen = false,
  deletingDiscoverSearch = false,
  renamingDiscoverSearch = false,
  editingDiscoverSearch = false,
  renameDiscoverValue = "",
  renameDiscoverError = null,
  onRenameDiscoverValueChange,
  onCommitDiscoverSearchRename,
  onCancelDiscoverSearchRename,
  onToggleDiscoverSearchMenu,
  onRenameDiscoverSearch,
  onDeleteDiscoverSearch,
  relationshipListMenuOpen = false,
  deletingRelationshipList = false,
  onToggleRelationshipListMenu,
  onDeleteRelationshipList,
}: {
  item: SidebarItem;
  href: string;
  active?: boolean;
  collapsed?: boolean;
  onClick?: () => void;
  trackedSearchMenuOpen?: boolean;
  deletingTrackedSearch?: boolean;
  onToggleTrackedSearchMenu?: () => void;
  onDeleteTrackedSearch?: () => void;
  discoverSearchMenuOpen?: boolean;
  deletingDiscoverSearch?: boolean;
  renamingDiscoverSearch?: boolean;
  editingDiscoverSearch?: boolean;
  renameDiscoverValue?: string;
  renameDiscoverError?: string | null;
  onRenameDiscoverValueChange?: (value: string) => void;
  onCommitDiscoverSearchRename?: () => void;
  onCancelDiscoverSearchRename?: () => void;
  onToggleDiscoverSearchMenu?: () => void;
  onRenameDiscoverSearch?: () => void;
  onDeleteDiscoverSearch?: () => void;
  relationshipListMenuOpen?: boolean;
  deletingRelationshipList?: boolean;
  onToggleRelationshipListMenu?: () => void;
  onDeleteRelationshipList?: () => void;
}) {
  const Icon = item.icon;
  const hasTrackedSearchMenu = Boolean(
    item.trackedSearchDocumentId && !collapsed && onToggleTrackedSearchMenu,
  );
  const hasDiscoverSearchMenu = Boolean(
    item.discoverSearchId && !collapsed && onToggleDiscoverSearchMenu,
  );
  const hasRelationshipListMenu = Boolean(
    item.relationshipListId && !collapsed && onToggleRelationshipListMenu,
  );
  const hasActionMenu =
    hasTrackedSearchMenu || hasDiscoverSearchMenu || hasRelationshipListMenu;

  const className = [
    "group flex h-[30px] w-full items-center rounded-[6px] text-[13px] font-[450] transition-colors duration-100",
    collapsed
      ? "justify-center px-0"
      : hasActionMenu
        ? "justify-between py-0 pl-2 pr-[34px]"
        : "justify-between px-2",
    active
      ? "bg-[#e7e7e5] text-[#272727]"
      : "text-[#404040] hover:bg-black/[0.045]",
  ].join(" ");

  const content = (
    <>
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
        <span
          className={[
            "flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-[#e8f2ff] px-1 text-[11px] font-medium text-[#4b8fe6]",
            hasActionMenu ? "mr-[2px]" : "",
          ].join(" ")}
        >
          {item.count}
        </span>
      ) : null}
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-expanded={active}
        title={collapsed ? item.label : undefined}
        className={className}
      >
        {content}
      </button>
    );
  }

  if (hasDiscoverSearchMenu) {
    if (editingDiscoverSearch) {
      return (
        <div
          className="relative"
          data-discover-search-menu
          data-discover-search-renaming
        >
          <div
            className={[
              "flex h-[30px] w-full items-center gap-2 rounded-[6px] bg-white px-2 shadow-[0_0_0_1px_rgba(0,0,0,0.13),0_1px_2px_rgba(0,0,0,0.04)]",
              renameDiscoverError ? "shadow-[0_0_0_1px_#d92d20]" : "",
            ].join(" ")}
          >
            <Icon
              className="h-[16px] w-[16px] shrink-0 text-[#555555]"
              strokeWidth={1.75}
            />

            <input
              autoFocus
              value={renameDiscoverValue}
              disabled={renamingDiscoverSearch}
              aria-label={`Rename ${item.label}`}
              aria-invalid={Boolean(renameDiscoverError)}
              onFocus={(event) => event.currentTarget.select()}
              onChange={(event) =>
                onRenameDiscoverValueChange?.(event.target.value)
              }
              onClick={(event) => event.stopPropagation()}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  onCommitDiscoverSearchRename?.();
                }

                if (event.key === "Escape") {
                  event.preventDefault();
                  onCancelDiscoverSearchRename?.();
                }
              }}
              onBlur={() => {
                if (!renamingDiscoverSearch) {
                  onCommitDiscoverSearchRename?.();
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-[13px] font-[450] text-[#272727] outline-none placeholder:text-[#9a9a9a] disabled:cursor-wait disabled:opacity-60"
            />
          </div>

          {renameDiscoverError ? (
            <div className="mt-[3px] px-2 text-[10.5px] leading-[14px] text-[#b42318]">
              {renameDiscoverError}
            </div>
          ) : null}
        </div>
      );
    }

    return (
      <div
        className="group/discover-history relative"
        data-discover-search-menu
      >
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={className}
        >
          {content}
        </Link>

        <button
          type="button"
          aria-label={`More options for ${item.label}`}
          aria-expanded={discoverSearchMenuOpen}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleDiscoverSearchMenu?.();
          }}
          className={[
            "absolute right-[4px] top-[3px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#777777] transition-[opacity,background-color,color] hover:bg-black/[0.055] hover:text-[#3f3f3f]",
            discoverSearchMenuOpen
              ? "bg-black/[0.055] opacity-100"
              : "opacity-0 group-hover/discover-history:opacity-100",
          ].join(" ")}
        >
          <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.8} />
        </button>

        {discoverSearchMenuOpen ? (
          <div
            role="menu"
            className="absolute right-[2px] top-[31px] z-[130] w-[184px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
          >
            <button
              type="button"
              role="menuitem"
              disabled={renamingDiscoverSearch}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onRenameDiscoverSearch?.();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-55"
            >
              <SquarePen className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{renamingDiscoverSearch ? "Renaming…" : "Rename"}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={deletingDiscoverSearch}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDeleteDiscoverSearch?.();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
            >
              <Trash2 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{deletingDiscoverSearch ? "Deleting…" : "Delete"}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (hasRelationshipListMenu) {
    return (
      <div
        className="group/relationship-list relative"
        data-relationship-list-menu
      >
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={className}
        >
          {content}
        </Link>

        <button
          type="button"
          aria-label={`More options for ${item.label}`}
          aria-expanded={relationshipListMenuOpen}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleRelationshipListMenu?.();
          }}
          className={[
            "absolute right-[4px] top-[3px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#777777] transition-[background-color,color] hover:bg-black/[0.055] hover:text-[#3f3f3f]",
            relationshipListMenuOpen ? "bg-black/[0.055]" : "",
          ].join(" ")}
        >
          <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.8} />
        </button>

        {relationshipListMenuOpen ? (
          <div
            role="menu"
            className="absolute right-[2px] top-[31px] z-[140] w-[184px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
          >
            <button
              type="button"
              role="menuitem"
              disabled={deletingRelationshipList}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDeleteRelationshipList?.();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
            >
              <Trash2 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{deletingRelationshipList ? "Deleting…" : "Delete list"}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  if (hasTrackedSearchMenu) {
    return (
      <div
        className="group/tracked-search relative"
        data-tracked-search-menu
      >
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={className}
        >
          {content}
        </Link>

        <button
          type="button"
          aria-label={`More options for ${item.label}`}
          aria-expanded={trackedSearchMenuOpen}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleTrackedSearchMenu?.();
          }}
          className={[
            "absolute right-[4px] top-[3px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#777777] transition-[opacity,background-color,color] hover:bg-black/[0.055] hover:text-[#3f3f3f]",
            trackedSearchMenuOpen
              ? "bg-black/[0.055] opacity-100"
              : "opacity-100",
          ].join(" ")}
        >
          <MoreHorizontal className="h-[15px] w-[15px]" strokeWidth={1.8} />
        </button>

        {trackedSearchMenuOpen ? (
          <div
            role="menu"
            className="absolute right-[2px] top-[31px] z-[120] w-[188px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
          >
            <button
              type="button"
              role="menuitem"
              disabled={deletingTrackedSearch}
              onClick={(event) => {
                event.preventDefault();
                event.stopPropagation();
                onDeleteTrackedSearch?.();
              }}
              className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
            >
              <Trash2 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{deletingTrackedSearch ? "Deleting…" : "Delete saved search"}</span>
            </button>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      title={collapsed ? item.label : undefined}
      className={className}
    >
      {content}
    </Link>
  );
}

function LightfieldSidebarGroup({
  item,
  pathname,
  currentDiscoverSearchId,
  currentTrackedSearchId,
  currentPipelineId,
  collapsed,
  open,
  onToggle,
  trackedSearchMenuOpen,
  deletingTrackedSearch,
  onToggleTrackedSearchMenu,
  onDeleteTrackedSearch,
  openDiscoverSearchMenuId,
  deletingDiscoverSearchId,
  renamingDiscoverSearchId,
  editingDiscoverSearchId,
  renameDiscoverValue,
  renameDiscoverError,
  onRenameDiscoverValueChange,
  onCommitDiscoverSearchRename,
  onCancelDiscoverSearchRename,
  onToggleDiscoverSearchMenu,
  onRenameDiscoverSearch,
  onDeleteDiscoverSearch,
  relationshipListMenuOpen,
  deletingRelationshipList,
  onToggleRelationshipListMenu,
  onDeleteRelationshipList,
}: {
  item: SidebarItem;
  pathname: string;
  currentDiscoverSearchId?: string;
  currentTrackedSearchId?: string;
  currentPipelineId?: string;
  collapsed?: boolean;
  open: boolean;
  onToggle: () => void;
  trackedSearchMenuOpen?: boolean;
  deletingTrackedSearch?: boolean;
  onToggleTrackedSearchMenu?: () => void;
  onDeleteTrackedSearch?: () => void;
  openDiscoverSearchMenuId?: string | null;
  deletingDiscoverSearchId?: string | null;
  renamingDiscoverSearchId?: string | null;
  editingDiscoverSearchId?: string | null;
  renameDiscoverValue?: string;
  renameDiscoverError?: string | null;
  onRenameDiscoverValueChange?: (value: string) => void;
  onCommitDiscoverSearchRename?: () => void;
  onCancelDiscoverSearchRename?: () => void;
  onToggleDiscoverSearchMenu?: (child: SidebarSubItem) => void;
  onRenameDiscoverSearch?: (child: SidebarSubItem) => void;
  onDeleteDiscoverSearch?: (child: SidebarSubItem) => void;
  relationshipListMenuOpen?: boolean;
  deletingRelationshipList?: boolean;
  onToggleRelationshipListMenu?: () => void;
  onDeleteRelationshipList?: () => void;
}) {
  const discoverSearchId = cleanId(item.discoverSearchId);
  const trackedSearchDocumentId = cleanId(item.trackedSearchDocumentId);
  const trackedSearchCanonicalId = cleanId(item.trackedSearchCanonicalId);
  const trackedSearchHrefId = getTrackedSearchIdFromHref(item.href);

  const isOpportunityFeedRoute =
    pathname === "/opportunity-feed/alerts" ||
    /^\/opportunity-feed\/[^/]+$/.test(pathname);

  const trackedSearchAliases = new Set(
    [
      trackedSearchDocumentId,
      trackedSearchCanonicalId,
      trackedSearchHrefId,
    ].filter(Boolean),
  );

  const isTrackedSearchActive = Boolean(
    currentTrackedSearchId &&
      isOpportunityFeedRoute &&
      trackedSearchAliases.has(currentTrackedSearchId),
  );

  const isPipelineOverviewItem =
    item.href.split("?")[0] === "/pipeline" &&
    item.label === "Opportunities";

  const itemActive = discoverSearchId
    ? pathname === "/discover" &&
      currentDiscoverSearchId === discoverSearchId
    : trackedSearchAliases.size > 0
      ? isTrackedSearchActive
      : isPipelineOverviewItem
        ? pathname === "/pipeline" &&
          !currentTrackedSearchId &&
          !currentPipelineId
        : isSidebarItemActive(pathname, item);
  const hasChildren = Boolean(item.children?.length);

  if (!hasChildren) {
    return (
      <LightfieldSidebarLink
        item={item}
        href={item.href}
        active={itemActive}
        collapsed={collapsed}
        trackedSearchMenuOpen={trackedSearchMenuOpen}
        deletingTrackedSearch={deletingTrackedSearch}
        onToggleTrackedSearchMenu={onToggleTrackedSearchMenu}
        onDeleteTrackedSearch={onDeleteTrackedSearch}
        discoverSearchMenuOpen={
          Boolean(discoverSearchId) &&
          openDiscoverSearchMenuId === discoverSearchId
        }
        deletingDiscoverSearch={
          Boolean(discoverSearchId) &&
          deletingDiscoverSearchId === discoverSearchId
        }
        renamingDiscoverSearch={
          Boolean(discoverSearchId) &&
          renamingDiscoverSearchId === discoverSearchId
        }
        editingDiscoverSearch={
          Boolean(discoverSearchId) &&
          editingDiscoverSearchId === discoverSearchId
        }
        renameDiscoverValue={renameDiscoverValue}
        renameDiscoverError={
          editingDiscoverSearchId === discoverSearchId
            ? renameDiscoverError
            : null
        }
        onRenameDiscoverValueChange={onRenameDiscoverValueChange}
        onCommitDiscoverSearchRename={onCommitDiscoverSearchRename}
        onCancelDiscoverSearchRename={onCancelDiscoverSearchRename}
        onToggleDiscoverSearchMenu={
          discoverSearchId
            ? () => onToggleDiscoverSearchMenu?.(item)
            : undefined
        }
        onRenameDiscoverSearch={
          discoverSearchId
            ? () => onRenameDiscoverSearch?.(item)
            : undefined
        }
        onDeleteDiscoverSearch={
          discoverSearchId
            ? () => onDeleteDiscoverSearch?.(item)
            : undefined
        }
        relationshipListMenuOpen={relationshipListMenuOpen}
        deletingRelationshipList={deletingRelationshipList}
        onToggleRelationshipListMenu={onToggleRelationshipListMenu}
        onDeleteRelationshipList={onDeleteRelationshipList}
      />
    );
  }

  return (
    <div>
      <div className="relative">
        <LightfieldSidebarLink
          item={item}
          href={item.href}
          active={itemActive}
          collapsed={collapsed}
        />

        {!collapsed ? (
          <button
            type="button"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onToggle();
            }}
            aria-label={`${open ? "Collapse" : "Expand"} ${item.label}`}
            aria-expanded={open}
            className="absolute right-[4px] top-[3px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#8b8b8b] hover:bg-black/[0.045] hover:text-[#555555]"
          >
            <ChevronDown
              className={[
                "h-[12px] w-[12px] transition-transform duration-150",
                open ? "rotate-0" : "-rotate-90",
              ].join(" ")}
              strokeWidth={1.8}
            />
          </button>
        ) : null}
      </div>

      {!collapsed ? (
        <div
          className="grid transition-[grid-template-rows,opacity] duration-150 ease-out"
          style={{
            gridTemplateRows: open ? "1fr" : "0fr",
            opacity: open ? 1 : 0,
          }}
        >
          <div className="min-h-0 overflow-hidden">
            <div className="mt-[2px] space-y-[1px] pb-[3px] pl-0">
              {item.children?.map((child) => {
                const ChildIcon = child.icon;
                const discoverSearchId = cleanId(child.discoverSearchId);
                const pipelineTrackedSearchId = cleanId(
                  child.trackedSearchId,
                );
                const childPipelineId = cleanId(child.pipelineId);
                const hasDiscoverSearchMenu = Boolean(discoverSearchId);
                const discoverSearchMenuOpen =
                  hasDiscoverSearchMenu &&
                  openDiscoverSearchMenuId === discoverSearchId;
                const childActive = discoverSearchId
                  ? pathname === "/discover" &&
                    currentDiscoverSearchId === discoverSearchId
                  : pipelineTrackedSearchId
                    ? pathname === "/pipeline" &&
                      currentTrackedSearchId === pipelineTrackedSearchId
                    : childPipelineId
                      ? pathname === "/pipeline" &&
                        currentPipelineId === childPipelineId
                      : isSidebarHrefActive(
                          pathname,
                          child.href,
                          child.exact,
                        );

                const childLink = (
                  <Link
                    href={child.href}
                    aria-current={childActive ? "page" : undefined}
                    className={[
                      "group flex h-[28px] w-full items-center gap-[7px] rounded-[6px] py-0 pl-[7px] text-[12.5px] font-[430] transition-colors duration-100",
                      hasDiscoverSearchMenu ? "pr-[34px]" : "pr-[7px]",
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

                if (!hasDiscoverSearchMenu) {
                  return (
                    <React.Fragment key={`${child.label}-${child.href}`}>
                      {childLink}
                    </React.Fragment>
                  );
                }

                return (
                  <div
                    key={discoverSearchId}
                    className="group/discover-history relative"
                    data-discover-search-menu
                  >
                    {childLink}

                    <button
                      type="button"
                      aria-label={`More options for ${child.label}`}
                      aria-expanded={discoverSearchMenuOpen}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        onToggleDiscoverSearchMenu?.(child);
                      }}
                      className={[
                        "absolute right-[4px] top-[2px] flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#777777] transition-[opacity,background-color,color] hover:bg-black/[0.055] hover:text-[#3f3f3f]",
                        discoverSearchMenuOpen
                          ? "bg-black/[0.055] opacity-100"
                          : "opacity-0 group-hover/discover-history:opacity-100",
                      ].join(" ")}
                    >
                      <MoreHorizontal
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.8}
                      />
                    </button>

                    {discoverSearchMenuOpen ? (
                      <div
                        role="menu"
                        className="absolute right-[2px] top-[29px] z-[130] w-[184px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]"
                      >
                        <button
                          type="button"
                          role="menuitem"
                          disabled={renamingDiscoverSearchId === discoverSearchId}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            onRenameDiscoverSearch?.(child);
                          }}
                          className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-black/[0.04] disabled:cursor-wait disabled:opacity-55"
                        >
                          <SquarePen
                            className="h-[14px] w-[14px] shrink-0 text-[#67696d]"
                            strokeWidth={1.75}
                          />
                          <span>
                            {renamingDiscoverSearchId === discoverSearchId
                              ? "Renaming…"
                              : "Rename"}
                          </span>
                        </button>

                        <button
                          type="button"
                          role="menuitem"
                          disabled={deletingDiscoverSearchId === discoverSearchId}
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            onDeleteDiscoverSearch?.(child);
                          }}
                          className="flex h-[34px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
                        >
                          <Trash2
                            className="h-[14px] w-[14px] shrink-0"
                            strokeWidth={1.75}
                          />
                          <span>
                            {deletingDiscoverSearchId === discoverSearchId
                              ? "Deleting…"
                              : "Delete"}
                          </span>
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LightfieldSectionHeader({
  label,
  collapsed,
  action,
}: {
  label: string;
  collapsed?: boolean;
  action?: React.ReactNode;
}) {
  if (collapsed) {
    return <div className="h-[10px]" />;
  }

  return (
    <div className="mb-[5px] mt-[16px] flex h-[20px] w-full items-center justify-between px-2 text-left text-[11px] font-medium text-[#777777]">
      <span className="min-w-0 truncate">{label}</span>
      {action ? <span className="ml-2 shrink-0">{action}</span> : null}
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
  const searchParams = useSearchParams();
  const currentDiscoverSearchId =
    cleanId(searchParams.get("searchId"));
  const currentTrackedSearchId =
    cleanId(searchParams.get("trackedSearchId"));
  const currentPipelineId =
    cleanId(searchParams.get("pipelineId"));
  const shellTopPx = useShellTopPx();

  const accountMenuRef = useRef<HTMLDivElement | null>(null);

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
  const [currentUser, setCurrentUser] = useState<User | null>(null);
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

  const workspaceReadId = cleanId(currentUser?.uid);
  const effectiveProjectId = cleanId(selectedProjectId);
  const effectiveWorkspaceId = effectiveProjectId || workspaceReadId;

  const sidebarSections = useMemo<SidebarSection[]>(() => {
    const discoverHistoryItems: SidebarItem[] = discoverHistory.map(
      (savedSearch) => ({
        label: getDiscoverHistoryDisplayName(savedSearch),
        href: `/discover?searchId=${encodeURIComponent(savedSearch.id)}`,
        icon: History,
        discoverSearchId: savedSearch.id,
      }),
    );

    const relationshipListItems: SidebarItem[] = lists.map((list) => ({
      label: getListDisplayName(list),
      href: `/records/${encodeURIComponent(list.id)}`,
      icon: getListIcon(list),
      relationshipListId: cleanId(list.id),
    }));

    const trackedSearchItems: SidebarItem[] = trackedSearches.map(
      (trackedSearch) => {
        const unreadCount = Number(trackedSearch.unreadCount);

        return {
          label: getTrackedSearchDisplayName(trackedSearch),
          href: getTrackedSearchHref(trackedSearch),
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

    const trackedSearchByAlias = new Map<string, TrackedSearchDoc>();

    trackedSearches.forEach((trackedSearch) => {
      const aliases = [
        cleanId(trackedSearch.id),
        cleanId(trackedSearch.searchId),
      ].filter(Boolean);

      aliases.forEach((alias) => {
        trackedSearchByAlias.set(alias, trackedSearch);
      });
    });

    const pipelineResultsByTrackedSearch = new Map<
      string,
      Set<string>
    >();

    pipelinePostings.forEach((posting) => {
      if (normalizeStatusKey(posting.status) !== "posted") {
        return;
      }

      const postingTrackedSearchId =
        cleanId(posting.trackedSearchId);
      const trackedSearch =
        trackedSearchByAlias.get(postingTrackedSearchId);

      if (!trackedSearch) {
        return;
      }

      const canonicalTrackedSearchId =
        cleanId(trackedSearch.searchId) ||
        cleanId(trackedSearch.id);

      if (!canonicalTrackedSearchId) {
        return;
      }

      const resultKey =
        cleanId(posting.resultId) ||
        cleanId(posting.id);

      if (!resultKey) {
        return;
      }

      const currentResults =
        pipelineResultsByTrackedSearch.get(
          canonicalTrackedSearchId,
        ) || new Set<string>();

      currentResults.add(resultKey);

      pipelineResultsByTrackedSearch.set(
        canonicalTrackedSearchId,
        currentResults,
      );
    });

    const pipelineOpportunityChildren: SidebarSubItem[] =
      trackedSearches.flatMap((trackedSearch) => {
        const canonicalTrackedSearchId =
          cleanId(trackedSearch.searchId) ||
          cleanId(trackedSearch.id);
        const trackedSearchDocumentId = cleanId(trackedSearch.id);
        const contactedResults =
          pipelineResultsByTrackedSearch.get(
            canonicalTrackedSearchId,
          );
        const pipelineWasDeleted =
          hiddenTrackedPipelineIds.has(canonicalTrackedSearchId) ||
          hiddenTrackedPipelineIds.has(trackedSearchDocumentId);

        if (
          !canonicalTrackedSearchId ||
          pipelineWasDeleted ||
          !contactedResults ||
          contactedResults.size === 0
        ) {
          return [];
        }

        return [
          {
            label:
              getTrackedSearchDisplayName(trackedSearch),
            href:
              `/pipeline?trackedSearchId=${encodeURIComponent(
                canonicalTrackedSearchId,
              )}`,
            icon: LinkSquare,
            trackedSearchId:
              canonicalTrackedSearchId,
            count:
              contactedResults.size,
          },
        ];
      });

    const workspacePipelineChildren: SidebarSubItem[] = workspacePipelines.map(
      (pipeline) => {
        const leadCount = Math.max(
          Number(pipeline.leadCount) || 0,
          Number(pipeline.contactCount) || 0,
          Number(pipeline.totalContacts) || 0,
        );

        const params = new URLSearchParams();
        params.set("pipelineId", pipeline.id);
        params.set("view", "detail");

        if (effectiveWorkspaceId) {
          params.set("workspaceId", effectiveWorkspaceId);
        }

        return {
          label: getWorkspacePipelineDisplayName(pipeline),
          href: `/pipeline?${params.toString()}`,
          icon: LinkSquare,
          pipelineId: pipeline.id,
          count: leadCount > 0 ? leadCount : undefined,
        };
      },
    );

    const combinedPipelineChildren = Array.from(
      new Map(
        [...workspacePipelineChildren, ...pipelineOpportunityChildren].map(
          (child) => [child.href, child],
        ),
      ).values(),
    );

    const pipelineOpportunityCount =
      combinedPipelineChildren.reduce(
        (total, child) =>
          total + (Number(child.count) || 0),
        0,
      );

    return SIDEBAR_SECTIONS.map((section) => {
      if (section.label === "Find") {
        return {
          ...section,
          items: discoverHistoryItems,
        };
      }

      if (section.label === "Opportunity feed") {
        return {
          ...section,
          items: [...section.items, ...trackedSearchItems],
        };
      }

      if (section.label === "Pipeline") {
        return {
          ...section,
          items: section.items.map((item) =>
            item.label === "Opportunities"
              ? {
                  ...item,
                  count:
                    pipelineOpportunityCount > 0
                      ? pipelineOpportunityCount
                      : undefined,
                  children:
                    combinedPipelineChildren,
                }
              : item,
          ),
        };
      }

      if (section.label === "Relationships") {
        return {
          ...section,
          items: [...section.items, ...relationshipListItems],
        };
      }

      return section;
    });
  }, [
    lists,
    workspacePipelines,
    trackedSearches,
    pipelinePostings,
    hiddenTrackedPipelineIds,
    discoverHistory,
    effectiveWorkspaceId,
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
    const uid = cleanId(currentUser?.uid);
    const workspaceId = cleanId(effectiveWorkspaceId);

    if (!uid || !workspaceId) {
      setWorkspacePipelines([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "users",
          uid,
          "WorkSpace",
          workspaceId,
          "Pipeline",
        ),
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
  }, [currentUser?.uid, effectiveWorkspaceId]);

  useEffect(() => {
    const uid = cleanId(currentUser?.uid);

    if (!uid) {
      setTrackedSearches([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "users",
          uid,
          "trackedSearches",
        ),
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
  }, [currentUser?.uid]);

  useEffect(() => {
    const uid = cleanId(currentUser?.uid);

    if (!uid) {
      setHiddenTrackedPipelineIds(new Set());
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(db, "users", uid, "pipelines"),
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
  }, [currentUser?.uid]);

  useEffect(() => {
    const uid = cleanId(currentUser?.uid);

    if (!uid) {
      setPipelinePostings([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "users",
          uid,
          "redditCommentPosts",
        ),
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
  }, [currentUser?.uid]);

  useEffect(() => {
    const uid = cleanId(currentUser?.uid);

    if (!uid) {
      setDiscoverHistory([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "users",
          uid,
          "redditSearches",
        ),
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
  }, [currentUser?.uid]);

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
    if (!workspaceReadId) {
      setBusiness(null);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, "businesses", workspaceReadId),
      (snap) => {
        setBusiness(snap.exists() ? (snap.data() as BusinessDoc) : null);
      },
      (error) => {
        console.error("Failed to fetch sidebar workspace:", error);
        setBusiness(null);
      },
    );

    return () => unsubscribe();
  }, [workspaceReadId]);

  useEffect(() => {
    if (!workspaceReadId) {
      setProjects([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "businesses",
          workspaceReadId,
          "Projects",
        ),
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
  }, [workspaceReadId]);

  useEffect(() => {
    if (!workspaceReadId) {
      setLists([]);
      return;
    }

    const unsubscribe = onSnapshot(
      firestoreQuery(
        collection(
          db,
          "businesses",
          workspaceReadId,
          "Lists",
        ),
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
  }, [workspaceReadId]);

  const selectedProject = useMemo(() => {
    return findSelectedProject(projects, effectiveProjectId);
  }, [projects, effectiveProjectId]);

  const workspaceName =
    business?.name ||
    business?.businessName ||
    business?.companyName ||
    "Workspace";

  const selectedProjectName = selectedProject
    ? getProjectDisplayName(selectedProject)
    : effectiveProjectId
      ? prettyNameFromId(effectiveProjectId)
      : workspaceName;

  const profileName =
    currentUser?.displayName ||
    (currentUser?.email ? currentUser.email.split("@")[0] : "Profile");

  const profileEmail = currentUser?.email || "Signed in";

  const profileAvatar = currentUser?.photoURL || null;

  const selectedProjectLogo =
    selectedProject?.logo?.url ||
    selectedProject?.logoUrl ||
    selectedProject?.profileImageUrl ||
    selectedProject?.imageUrl ||
    business?.logo?.url ||
    business?.logoUrl ||
    null;

  function renderAvatar(sizeClass = "h-[20px] w-[20px]") {
    if (profileAvatar) {
      return (
        <img
          src={profileAvatar}
          alt=""
          className={`${sizeClass} shrink-0 object-cover`}
          style={{
            borderRadius: "6px",
            clipPath: "inset(0 round 6px)",
          }}
        />
      );
    }

    return (
      <span
        className={`${sizeClass} flex shrink-0 items-center justify-center bg-[#FAFAFA] text-[9px] font-semibold uppercase text-[#858585]`}
        style={{
          borderRadius: "6px",
          clipPath: "inset(0 round 6px)",
        }}
      >
        {profileName.slice(0, 2)}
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

  function goToDiscover() {
    router.push("/discover");
  }

  function createNewDiscover() {
    const href = "/discover";

    setOpenDiscoverSearchMenuId(null);
    setEditingDiscoverSearchId(null);
    setRenameDiscoverValue("");
    setRenameDiscoverError(null);

    // The Discover page already treats /discover without a searchId as the
    // new-search screen. Do not add an unsupported query parameter here.
    router.replace(href, { scroll: false });
  }

  function openRelationshipListCreator() {
    setRelationshipListName("");
    setRelationshipListRecordType("relationships");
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
    const uid = cleanId(currentUser?.uid);
    const name = relationshipListName.trim().replace(/\s+/g, " ");

    if (!uid || creatingRelationshipList) return;

    if (!name) {
      setRelationshipListError("Enter a list name.");
      return;
    }

    setCreatingRelationshipList(true);
    setRelationshipListError(null);

    try {
      const listRef = await addDoc(
        collection(db, "businesses", uid, "Lists"),
        {
          name,
          title: name,
          listName: name,
          type: relationshipListRecordType,
          recordType: relationshipListRecordType,
          view: "list",
          active: true,
          archived: false,
          deleted: false,
          status: "active",
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
      );

      setRelationshipCreateModalOpen(false);
      setRelationshipListName("");
      setRelationshipListRecordType("relationships");
      setRelationshipRecordTypeMenuOpen(false);
      router.push(`/records/${encodeURIComponent(listRef.id)}`);
    } catch (error) {
      console.error("Failed to create relationship list:", error);
      setRelationshipListError("Could not create the list. Try again.");
    } finally {
      setCreatingRelationshipList(false);
    }
  }

  async function deleteRelationshipList(item: SidebarItem) {
    const uid = cleanId(currentUser?.uid);
    const listId = cleanId(item.relationshipListId);

    if (!uid || !listId || deletingRelationshipListId) return;

    setDeletingRelationshipListId(listId);

    try {
      await deleteDoc(doc(db, "businesses", uid, "Lists", listId));
      setOpenRelationshipListMenuId(null);

      const activeListPath = `/records/${encodeURIComponent(listId)}`;
      if (pathname === activeListPath) {
        router.replace("/records/All-Realtionships");
      }
    } catch (error) {
      console.error("Failed to delete relationship list:", error);
    } finally {
      setDeletingRelationshipListId(null);
    }
  }

  function openRenameDiscoverSearch(child: SidebarSubItem) {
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
    const uid = cleanId(currentUser?.uid);
    const discoverSearchId = cleanId(editingDiscoverSearchId);
    const cleanedName = renameDiscoverValue.trim().replace(/\s+/g, " ");
    const currentSearch = discoverHistory.find(
      (savedSearch) => cleanId(savedSearch.id) === discoverSearchId,
    );
    const currentName = currentSearch
      ? getDiscoverHistoryDisplayName(currentSearch)
      : "";

    if (!uid || !discoverSearchId || renamingDiscoverSearchId) {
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
        doc(db, "users", uid, "redditSearches", discoverSearchId),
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

  async function deleteDiscoverSearch(child: SidebarSubItem) {
    const uid = cleanId(currentUser?.uid);
    const discoverSearchId = cleanId(child.discoverSearchId);

    if (!uid || !discoverSearchId || deletingDiscoverSearchId) {
      return;
    }

    const previousDiscoverHistory = discoverHistory;

    // Remove it from the sidebar immediately. Firestore remains the source of
    // truth and the item is restored only if the delete request fails.
    setOpenDiscoverSearchMenuId(null);
    setDeletingDiscoverSearchId(discoverSearchId);
    setDiscoverHistory((current) =>
      current.filter(
        (savedSearch) => cleanId(savedSearch.id) !== discoverSearchId,
      ),
    );

    try {
      const searchRef = doc(
        db,
        "users",
        uid,
        "redditSearches",
        discoverSearchId,
      );

      const postsSnapshot = await getDocs(collection(searchRef, "posts"));
      const postReferences = postsSnapshot.docs.map(
        (postDocument) => postDocument.ref,
      );

      for (let index = 0; index < postReferences.length; index += 400) {
        const batch = writeBatch(db);

        postReferences
          .slice(index, index + 400)
          .forEach((postReference) => batch.delete(postReference));

        await batch.commit();
      }

      await deleteDoc(searchRef);

      if (currentDiscoverSearchId === discoverSearchId) {
        router.replace("/discover", {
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
    const uid = cleanId(currentUser?.uid);
    const trackedSearchDocumentId = cleanId(item.trackedSearchDocumentId);

    if (!uid || !trackedSearchDocumentId || deletingTrackedSearchId) {
      return;
    }

    const previousTrackedSearches = trackedSearches;

    // Keep deletion instant and quiet instead of showing a browser dialog.
    setOpenTrackedSearchMenuId(null);
    setDeletingTrackedSearchId(trackedSearchDocumentId);
    setTrackedSearches((current) =>
      current.filter(
        (trackedSearch) =>
          cleanId(trackedSearch.id) !== trackedSearchDocumentId,
      ),
    );

    try {
      const trackedSearchRef = doc(
        db,
        "users",
        uid,
        "trackedSearches",
        trackedSearchDocumentId,
      );

      const resultsSnapshot = await getDocs(
        collection(trackedSearchRef, "results"),
      );

      const resultReferences = resultsSnapshot.docs.map(
        (resultDocument) => resultDocument.ref,
      );

      for (let index = 0; index < resultReferences.length; index += 400) {
        const batch = writeBatch(db);

        resultReferences
          .slice(index, index + 400)
          .forEach((resultReference) => batch.delete(resultReference));

        await batch.commit();
      }

      await deleteDoc(trackedSearchRef);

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
        router.replace("/discover", {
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

  if (collapsed) {
    return (
      <aside
        style={{
          top: `${shellTopPx}px`,
          bottom: 0,
          width: "48px",
        }}
        className="fixed left-0 z-[60] hidden border-r border-[#f3f3f3] bg-[#F4F4F3] md:block"
      >
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          aria-label="Expand sidebar"
          title="Expand sidebar"
          className="absolute left-[8px] top-[8px] flex h-[28px] w-[28px] items-center justify-center rounded-[6px] text-[#444444] transition-colors hover:bg-black/[0.045]"
        >
          <PanelLeft className="h-[17px] w-[17px]" strokeWidth={1.7} />
        </button>
      </aside>
    );
  }

  return (
    <>
      <aside
        style={{
        top: `${shellTopPx}px`,
        bottom: 0,
        width: "250px",
      }}
      className="fixed left-0 z-[60] hidden flex-col border-r border-[#f3f3f3] bg-[#F4F4F3] transition-[width] duration-150 md:flex"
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
            {projects.length > 0 ? (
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
                href="/projects"
                onClick={() => setAccountMenuOpen(false)}
              />
            )}
          </div>

          <div className="my-1 h-px bg-black/[0.06]" />

          <ProjectDropdownRow
            label="All projects"
            href="/projects"
            onClick={() => setAccountMenuOpen(false)}
          />

          <ProjectDropdownRow
            label="Settings"
            href="/settings"
            onClick={() => setAccountMenuOpen(false)}
          />

          <button
            type="button"
            onClick={handleLogout}
            className="flex h-9 w-full items-center justify-between rounded-[8px] px-2.5 text-[14px] font-medium text-[#181925] transition-colors hover:bg-[#f7f7f7]"
          >
            <span>Log out</span>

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
        {sidebarSections.map((section) => (
          <React.Fragment key={section.label}>
            <LightfieldSectionHeader
              label={section.label}
              collapsed={collapsed}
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
                    title="New list"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openRelationshipListCreator();
                    }}
                    className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                ) : undefined
              }
            />

            <nav className="space-y-[1px]" aria-label={section.label}>
              {section.items.map((item) => {
                const trackedSearchDocumentId = cleanId(
                  item.trackedSearchDocumentId,
                );
                const relationshipListId = cleanId(item.relationshipListId);

                return (
                  <LightfieldSidebarGroup
                    key={`${section.label}-${item.label}`}
                    item={item}
                    pathname={pathname}
                    currentDiscoverSearchId={currentDiscoverSearchId}
                    currentTrackedSearchId={currentTrackedSearchId}
                    currentPipelineId={currentPipelineId}
                    collapsed={collapsed}
                    open={true}
                    onToggle={() => undefined}
                    trackedSearchMenuOpen={
                      Boolean(trackedSearchDocumentId) &&
                      openTrackedSearchMenuId === trackedSearchDocumentId
                    }
                    deletingTrackedSearch={
                      Boolean(trackedSearchDocumentId) &&
                      deletingTrackedSearchId === trackedSearchDocumentId
                    }
                    onToggleTrackedSearchMenu={
                      trackedSearchDocumentId
                        ? () =>
                            setOpenTrackedSearchMenuId((current) =>
                              current === trackedSearchDocumentId
                                ? null
                                : trackedSearchDocumentId,
                            )
                        : undefined
                    }
                    onDeleteTrackedSearch={
                      trackedSearchDocumentId
                        ? () => deleteTrackedSearch(item)
                        : undefined
                    }
                    relationshipListMenuOpen={
                      Boolean(relationshipListId) &&
                      openRelationshipListMenuId === relationshipListId
                    }
                    deletingRelationshipList={
                      Boolean(relationshipListId) &&
                      deletingRelationshipListId === relationshipListId
                    }
                    onToggleRelationshipListMenu={
                      relationshipListId
                        ? () =>
                            setOpenRelationshipListMenuId((current) =>
                              current === relationshipListId
                                ? null
                                : relationshipListId,
                            )
                        : undefined
                    }
                    onDeleteRelationshipList={
                      relationshipListId
                        ? () => void deleteRelationshipList(item)
                        : undefined
                    }
                    openDiscoverSearchMenuId={openDiscoverSearchMenuId}
                    deletingDiscoverSearchId={deletingDiscoverSearchId}
                    renamingDiscoverSearchId={renamingDiscoverSearchId}
                    editingDiscoverSearchId={editingDiscoverSearchId}
                    renameDiscoverValue={renameDiscoverValue}
                    renameDiscoverError={renameDiscoverError}
                    onRenameDiscoverValueChange={(value) => {
                      setRenameDiscoverValue(value);
                      if (renameDiscoverError) setRenameDiscoverError(null);
                    }}
                    onCommitDiscoverSearchRename={() =>
                      void saveDiscoverSearchRename()
                    }
                    onCancelDiscoverSearchRename={cancelDiscoverSearchRename}
                    onToggleDiscoverSearchMenu={(child) => {
                      const discoverSearchId = cleanId(child.discoverSearchId);

                      if (!discoverSearchId) return;

                      setOpenDiscoverSearchMenuId((current) =>
                        current === discoverSearchId
                          ? null
                          : discoverSearchId,
                      );
                    }}
                    onRenameDiscoverSearch={(child) =>
                      openRenameDiscoverSearch(child)
                    }
                    onDeleteDiscoverSearch={(child) =>
                      void deleteDiscoverSearch(child)
                    }
                  />
                );
              })}
            </nav>
          </React.Fragment>
        ))}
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
            className="h-[20px] w-[20px] rounded-[5px] object-cover"
          />
        ) : null}
      </div>

      <RoadmapPanel open={roadmapOpen} onClose={() => setRoadmapOpen(false)} />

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
  return (
    <div className="fixed left-0 right-0 top-0 z-[70] flex h-[48px] items-center justify-between border-b border-[#e5e5e5] bg-[#F4F4F3] px-3 md:hidden">
      <div className="flex items-center gap-2">
        <BanticoLogoMark />

        <span className="text-[13px] font-semibold text-[#303030]">
          Bantico
        </span>
      </div>

      <Link
        href="/discover"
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
      <DesktopSidebar />
      <MobileTopShell />
    </>
  );
}
