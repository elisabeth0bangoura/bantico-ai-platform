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
  ContactRound,
  Inbox,
  History,
  LayoutDashboard,
  Lightbulb,
  ListTodo,
  LogOut,
  Map as MapIcon,
  MessagesSquare,
  MoreHorizontal,
  NotebookPen,
  PanelLeft,
  Plus,
  Plug,
  Search,
  SquarePen,
  Send,
  ThumbsUp,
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
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";


import { auth, db } from "@/lib/firebaseClient";
import CreateOutreachListPage from "./pipeline/CreateOutreachListPage";
import SidebarNotifications from "./SidebarNotifications";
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
        href: "/people",
        icon: Users,
      },
       {
        label: "Watchlists",
        href: "/watchlists",
        icon: BookmarkPlus,
      },
      
      {
        label: "Companies",
        href: "/companies",
        icon: Building,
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
      <Link href={href} onClick={onClick} className={className}>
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
}) {
  const Icon = item.icon;
  const hasTrackedSearchMenu = Boolean(
    item.trackedSearchDocumentId && !collapsed && onToggleTrackedSearchMenu,
  );
  const hasDiscoverSearchMenu = Boolean(
    item.discoverSearchId && !collapsed && onToggleDiscoverSearchMenu,
  );
  const hasActionMenu = hasTrackedSearchMenu || hasDiscoverSearchMenu;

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
              : "opacity-0 group-hover/tracked-search:opacity-100",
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
}: {
  item: SidebarItem;
  pathname: string;
  currentDiscoverSearchId?: string;
  currentTrackedSearchId?: string;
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

  const itemActive = discoverSearchId
    ? pathname === "/discover" &&
      currentDiscoverSearchId === discoverSearchId
    : trackedSearchAliases.size > 0
      ? isTrackedSearchActive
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
                const hasDiscoverSearchMenu = Boolean(discoverSearchId);
                const discoverSearchMenuOpen =
                  hasDiscoverSearchMenu &&
                  openDiscoverSearchMenuId === discoverSearchId;
                const childActive = discoverSearchId
                  ? pathname === "/discover" &&
                    currentDiscoverSearchId === discoverSearchId
                  : pipelineTrackedSearchId
                    ? pathname === "/pipeline/opportunities" &&
                      currentTrackedSearchId === pipelineTrackedSearchId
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

type RoadmapStatus = "Considering" | "Planned" | "In development" | "Released";

type RoadmapComment = {
  id: string;
  author: string;
  body: string;
  date: string;
};

type RoadmapIdea = {
  id: string;
  title: string;
  description: string;
  votes: number;
  comments: number;
  status: RoadmapStatus;
  author: string;
  date: string;
  commentItems: RoadmapComment[];
  voted?: boolean;
};

const INITIAL_ROADMAP_IDEAS: RoadmapIdea[] = [
  {
    id: "idea-high-intent-opportunities",
    title: "High-intent Reddit opportunities",
    description:
      "Detect posts and comments where someone is actively looking for a product, service, beta tool, partner, or recommendation, then explain why the conversation is relevant.",
    votes: 34,
    comments: 1,
    status: "In development",
    author: "Bantico team",
    date: "Today",
    commentItems: [
      {
        id: "comment-opportunities-1",
        author: "Customer research",
        body: "Show me the conversations I should actually join, not every keyword mention.",
        date: "Validated request",
      },
    ],
  },
  {
    id: "idea-unified-relationship-history",
    title: "Unified relationship history",
    description:
      "Combine chats, comments, replies, saved posts, notes, tasks, captured details, and stage changes into one timeline for every relationship.",
    votes: 29,
    comments: 1,
    status: "Planned",
    author: "Bantico team",
    date: "Today",
    commentItems: [
      {
        id: "comment-history-1",
        author: "Customer research",
        body: "I need to remember why this person mattered and everything that happened afterward.",
        date: "Validated request",
      },
    ],
  },
  {
    id: "idea-automatic-detail-capture",
    title: "Automatic contact detail capture",
    description:
      "Extract names, emails, companies, websites, roles, locations, and stated needs from conversations, then update the relationship automatically.",
    votes: 27,
    comments: 1,
    status: "In development",
    author: "Bantico team",
    date: "2 days ago",
    commentItems: [
      {
        id: "comment-capture-1",
        author: "Customer research",
        body: "The CRM should maintain itself from the conversations I am already having.",
        date: "Validated request",
      },
    ],
  },
  {
    id: "idea-follow-up-reminders",
    title: "Follow-up reminders",
    description:
      "Show who needs a reply, the recommended next step, the last interaction, and overdue follow-ups, with one-click tasks from chats and comments.",
    votes: 24,
    comments: 0,
    status: "Planned",
    author: "Bantico team",
    date: "3 days ago",
    commentItems: [],
  },
  {
    id: "idea-guided-onboarding",
    title: "Simple guided onboarding",
    description:
      "Help new users define who they want to find, connect Reddit, and immediately surface useful conversations instead of opening an empty CRM.",
    votes: 18,
    comments: 1,
    status: "Considering",
    author: "Bantico team",
    date: "4 days ago",
    commentItems: [
      {
        id: "comment-onboarding-1",
        author: "Customer research",
        body: "Most CRMs feel inaccessible to set up. I want something simple and beautiful.",
        date: "Validated request",
      },
    ],
  },
];

function RoadmapPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [ideas, setIdeas] = useState<RoadmapIdea[]>(INITIAL_ROADMAP_IDEAS);
  const [activeTab, setActiveTab] = useState<"ideas" | "announcements">(
    "ideas",
  );
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"Trending" | "Latest" | "Most votes">(
    "Trending",
  );
  const [showComposer, setShowComposer] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(null);
  const [commentBody, setCommentBody] = useState("");

  const visibleIdeas = useMemo(() => {
    const normalized = query.trim().toLowerCase();

    const filtered = ideas.filter(
      (idea) =>
        !normalized ||
        idea.title.toLowerCase().includes(normalized) ||
        idea.description.toLowerCase().includes(normalized),
    );

    return [...filtered].sort((a, b) => {
      if (sort === "Latest") return b.id.localeCompare(a.id);
      return b.votes - a.votes;
    });
  }, [ideas, query, sort]);

  const selectedIdea = ideas.find((idea) => idea.id === selectedIdeaId) || null;

  function toggleVote(id: string) {
    setIdeas((current) =>
      current.map((idea) =>
        idea.id === id
          ? {
              ...idea,
              voted: !idea.voted,
              votes: Math.max(0, idea.votes + (idea.voted ? -1 : 1)),
            }
          : idea,
      ),
    );
  }

  function submitIdea() {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;

    setIdeas((current) => [
      {
        id: `idea-${Date.now()}`,
        title: cleanTitle,
        description:
          description.trim() ||
          "Tell us more about the workflow you want Bantico to support.",
        votes: 1,
        comments: 0,
        voted: true,
        status: "Considering",
        author: "You",
        date: "Just now",
        commentItems: [],
      },
      ...current,
    ]);

    setTitle("");
    setDescription("");
    setShowComposer(false);
  }

  function submitComment() {
    const body = commentBody.trim();
    if (!selectedIdeaId || !body) return;

    setIdeas((current) =>
      current.map((idea) =>
        idea.id === selectedIdeaId
          ? {
              ...idea,
              comments: idea.comments + 1,
              commentItems: [
                ...idea.commentItems,
                {
                  id: `comment-${Date.now()}`,
                  author: "You",
                  body,
                  date: "Just now",
                },
              ],
            }
          : idea,
      ),
    );

    setCommentBody("");
  }

  if (!open) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Close roadmap"
        onClick={onClose}
        className="fixed inset-0 z-[74] hidden bg-black/[0.08] md:block"
      />

      <section
        aria-label="Roadmap and ideas"
        className="fixed bottom-[10px] right-[10px] top-[10px] z-[75] hidden min-w-[520px] max-w-[760px] flex-col overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0_18px_55px_rgba(28,40,64,0.16)] md:flex"
        style={{
          width: "max(520px, min(760px, calc((100vw - 250px) * 0.5)))",
          fontFamily:
            "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
        }}
      >
        {selectedIdea ? (
          <>
            <header className="flex h-[44px] shrink-0 items-center justify-between px-[10px]">
              <div className="flex min-w-0 flex-1 items-center gap-[4px]">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedIdeaId(null);
                    setCommentBody("");
                  }}
                  aria-label="Back to ideas"
                  className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px] text-[#65686d] hover:bg-black/[0.045]"
                >
                  <ChevronLeft
                    className="h-[15px] w-[15px]"
                    strokeWidth={1.8}
                  />
                </button>

                <div className="flex h-[26px] min-w-0 items-center gap-[7px] rounded-[6px] px-[3px]">
                  <BanticoLogoMark size={20} />
                  <span className="max-w-[260px] truncate text-[13px] font-[500] text-[#303236]">
                    {selectedIdea.title}
                  </span>
                </div>

                <button
                  type="button"
                  aria-label="More actions"
                  className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-[6px] text-[#65686d] hover:bg-black/[0.045]"
                >
                  <MoreHorizontal className="h-[15px] w-[15px]" />
                </button>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close roadmap panel"
                className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[6px] text-[#65686d] hover:bg-black/[0.045]"
              >
                <X className="h-[16px] w-[16px]" strokeWidth={1.8} />
              </button>
            </header>

            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
              <div className="px-[32px] pb-[34px] pt-[24px]">
                <div className="flex items-start gap-[14px]">
                  <button
                    type="button"
                    onClick={() => toggleVote(selectedIdea.id)}
                    aria-pressed={selectedIdea.voted}
                    className={[
                      "flex h-[44px] w-[44px] shrink-0 flex-col items-center justify-center rounded-[9px] border-[0.5px] transition-colors",
                      selectedIdea.voted
                        ? "border-[#cfc7ff] bg-[#f3f0ff] text-[#7357e8]"
                        : "border-[#dedfe3] bg-white text-[#8a8d92] hover:bg-[#f7f7f8]",
                    ].join(" ")}
                  >
                    <span className="text-[10px] leading-none">▲</span>
                    <strong className="mt-[3px] text-[13px] font-[600] leading-none">
                      {selectedIdea.votes}
                    </strong>
                  </button>

                  <div className="min-w-0 flex-1 pt-[4px]">
                    <h2 className="text-[24px] font-[500] leading-[30px] tracking-[-0.02em] text-[#202124]">
                      {selectedIdea.title}
                    </h2>
                  </div>
                </div>

                <div className="mt-[26px] space-y-[8px]">
                  <div className="flex min-h-[28px] items-start">
                    <div className="flex h-[28px] w-[128px] shrink-0 items-center gap-[7px] text-[12px] font-[450] text-[#8a8d92]">
                      <LinkSquare className="h-[15px] w-[15px]" strokeWidth={1.7} />
                      Status
                    </div>
                    <div className="flex min-h-[28px] min-w-0 flex-1 items-center text-[13px] text-[#303236]">
                      <span className="rounded-[6px] bg-[#f3f3f5] px-[7px] py-[3px] text-[12px] font-[500] text-[#55585d]">
                        {selectedIdea.status}
                      </span>
                    </div>
                  </div>

                  <div className="flex min-h-[28px] items-start">
                    <div className="flex h-[28px] w-[128px] shrink-0 items-center gap-[7px] text-[12px] font-[450] text-[#8a8d92]">
                      <ThumbsUp
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.7}
                      />
                      Votes
                    </div>
                    <div className="flex min-h-[28px] min-w-0 flex-1 items-center text-[13px] text-[#303236]">
                      {selectedIdea.votes}
                    </div>
                  </div>

                  <div className="flex min-h-[28px] items-start">
                    <div className="flex h-[28px] w-[128px] shrink-0 items-center gap-[7px] text-[12px] font-[450] text-[#8a8d92]">
                      <ContactRound
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.7}
                      />
                      Submitted by
                    </div>
                    <div className="flex min-h-[28px] min-w-0 flex-1 items-center gap-[7px] text-[13px] text-[#303236]">
                      <span className="flex h-[18px] w-[18px] items-center justify-center rounded-full bg-[#ececef] text-[8px] font-[600] text-[#77797d]">
                        {selectedIdea.author.slice(0, 2).toUpperCase()}
                      </span>
                      {selectedIdea.author}
                    </div>
                  </div>

                  <div className="flex min-h-[28px] items-start">
                    <div className="flex h-[28px] w-[128px] shrink-0 items-center gap-[7px] text-[12px] font-[450] text-[#8a8d92]">
                      <ListTodo
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.7}
                      />
                      Submitted
                    </div>
                    <div className="flex min-h-[28px] min-w-0 flex-1 items-center text-[13px] text-[#303236]">
                      {selectedIdea.date}
                    </div>
                  </div>

                  <div className="flex min-h-[28px] items-start">
                    <div className="flex h-[28px] w-[128px] shrink-0 items-center gap-[7px] text-[12px] font-[450] text-[#8a8d92]">
                      <MapIcon
                        className="h-[15px] w-[15px]"
                        strokeWidth={1.7}
                      />
                      Topic
                    </div>
                    <div className="flex min-h-[28px] min-w-0 flex-1 items-center text-[13px] text-[#303236]">
                      Improvement
                    </div>
                  </div>
                </div>

                <div className="mt-[28px] border-t border-[#ececef] pt-[24px]">
                  <p className="text-[12px] font-[450] text-[#8a8d92]">
                    Description
                  </p>
                  <p className="mt-[8px] whitespace-pre-wrap text-[14px] leading-[21px] text-[#303236]">
                    {selectedIdea.description}
                  </p>
                </div>

                <div className="mt-[28px]">
                  <div className="mb-[10px] flex items-center justify-between">
                    <p className="text-[12px] font-[450] text-[#8a8d92]">
                      Comments
                    </p>
                    <span className="text-[12px] text-[#8a8d92]">
                      {selectedIdea.comments}
                    </span>
                  </div>

                  <div className="rounded-[9px] border-[0.5px] border-[#dedfe3] bg-[#fafafa] p-[10px]">
                    <textarea
                      value={commentBody}
                      onChange={(event) => setCommentBody(event.target.value)}
                      placeholder="Add a comment..."
                      rows={4}
                      className="w-full resize-none border-0 bg-transparent px-[2px] py-[2px] text-[13px] leading-[20px] text-[#303236] outline-none placeholder:text-[#a0a3a8]"
                    />

                    <div className="mt-[8px] flex justify-end">
                      <button
                        type="button"
                        onClick={submitComment}
                        disabled={!commentBody.trim()}
                        className="h-[30px] rounded-[7px] bg-[#8677ff] px-[11px] text-[12px] font-[550] text-white disabled:opacity-40"
                      >
                        Add comment
                      </button>
                    </div>
                  </div>

                  {selectedIdea.commentItems.length ? (
                    <div className="mt-[18px] space-y-[18px]">
                      {selectedIdea.commentItems.map((comment) => (
                        <article key={comment.id} className="flex gap-[10px]">
                          <span className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full bg-[#f1edff] text-[10px] font-[600] text-[#7357e8]">
                            {comment.author.slice(0, 1).toUpperCase()}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-[6px]">
                              <p className="truncate text-[13px] font-[500] text-[#303236]">
                                {comment.author}
                              </p>
                              <span className="h-[3px] w-[3px] rounded-full bg-[#a2a4a9]" />
                              <p className="text-[11px] text-[#92959a]">
                                {comment.date}
                              </p>
                            </div>
                            <p className="mt-[5px] whitespace-pre-wrap text-[13px] leading-[20px] text-[#55585d]">
                              {comment.body}
                            </p>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <div className="flex h-[150px] flex-col items-center justify-center text-center">
                      <MessagesSquare
                        className="h-[24px] w-[24px] text-[#b5b7bc]"
                        strokeWidth={1.6}
                      />
                      <p className="mt-[8px] text-[13px] text-[#8a8d92]">
                        Be the first to comment on this idea
                      </p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            <header className="shrink-0 border-b border-[#ececef] bg-white px-[18px] pt-[16px]">
              <div className="flex items-start justify-between gap-[12px]">
                <div className="flex min-w-0  items-start gap-[10px]">
                  <BanticoLogoMark size={20} />

                  <div className="min-w-0">
                    <h2 className="text-[16px] font-[600] text-[#1f2023]">
                      Bantico roadmap
                    </h2>
                    <p className="mt-[2px] text-[13px] leading-[18px] text-[#77797d]">
                      Suggest a feature and vote on what Bantico should build
                      next.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close roadmap panel"
                  className="flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-[7px] text-[#77797d] hover:bg-black/[0.045]"
                >
                  <X className="h-[15px] w-[15px]" strokeWidth={1.8} />
                </button>
              </div>

              <nav className="mt-[13px] flex gap-[4px]">
                {(["ideas", "announcements"] as const).map((tab) => {
                  const active = activeTab === tab;

                  return (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setActiveTab(tab)}
                      className={[
                        "relative px-[10px] pb-[9px] pt-[3px] text-[13px] font-[500] capitalize",
                        active
                          ? "text-[#242529]"
                          : "text-[#8a8c90] hover:text-[#4f5155]",
                      ].join(" ")}
                    >
                      {tab}
                      {active ? (
                        <span className="absolute inset-x-[7px] bottom-0 h-[2px] bg-[#8677ff]" />
                      ) : null}
                    </button>
                  );
                })}
              </nav>
            </header>

            {activeTab === "ideas" ? (
              <>
                <div className="flex shrink-0 items-center gap-[8px] border-b border-[#ececef] px-[14px] py-[10px]">
                  <div className="flex h-[32px] min-w-0 flex-1 items-center gap-[7px] rounded-[7px] border border-[#e1e2e5] bg-white px-[8px]">
                    <Search
                      className="h-[14px] w-[14px] shrink-0 text-[#929498]"
                      strokeWidth={1.8}
                    />
                    <input
                      value={query}
                      onChange={(event) => setQuery(event.target.value)}
                      placeholder="Search ideas"
                      className="min-w-0 flex-1 bg-transparent text-[13px] text-[#303236] outline-none placeholder:text-[#a1a3a7]"
                    />
                  </div>

                  <label className="relative inline-flex h-[32px] shrink-0 items-center rounded-[7px] px-[8px] text-[13px] font-[500] text-[#55575b] hover:bg-[#f6f6f7]">
                    <select
                      value={sort}
                      onChange={(event) =>
                        setSort(event.target.value as typeof sort)
                      }
                      className="absolute inset-0 cursor-pointer opacity-0"
                    >
                      <option>Trending</option>
                      <option>Latest</option>
                      <option>Most votes</option>
                    </select>
                    {sort}
                    <ChevronDown className="ml-[4px] h-[14px] w-[14px]" />
                  </label>

                  <button
                    type="button"
                    onClick={() => setShowComposer(true)}
                    className="inline-flex h-[32px] shrink-0 items-center gap-[5px] rounded-[7px] border border-[#e1e2e5] bg-white px-[9px] text-[13px] font-[550] text-[#303236] hover:bg-[#fafafa]"
                  >
                    <Plus className="h-[14px] w-[14px]" strokeWidth={2} />
                    Add idea
                  </button>
                </div>

                {showComposer ? (
                  <div className="shrink-0 border-b border-[#ececef] bg-[#fafafa] p-[12px]">
                    <input
                      autoFocus
                      value={title}
                      onChange={(event) => setTitle(event.target.value)}
                      placeholder="Idea title"
                      className="h-[36px] w-full rounded-[7px] border border-[#dfe0e3] bg-white px-[10px] text-[13px] text-[#303236] outline-none placeholder:text-[#a1a3a7] focus:border-[#9c91ff]"
                    />

                    <textarea
                      value={description}
                      onChange={(event) => setDescription(event.target.value)}
                      placeholder="Describe the workflow and why it matters..."
                      rows={3}
                      className="mt-[7px] w-full resize-none rounded-[7px] border border-[#dfe0e3] bg-white px-[10px] py-[8px] text-[13px] leading-[19px] text-[#303236] outline-none placeholder:text-[#a1a3a7] focus:border-[#9c91ff]"
                    />

                    <div className="mt-[7px] flex justify-end gap-[6px]">
                      <button
                        type="button"
                        onClick={() => setShowComposer(false)}
                        className="h-[30px] rounded-[7px] px-[9px] text-[13px] text-[#67696d] hover:bg-black/[0.04]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={submitIdea}
                        disabled={!title.trim()}
                        className="h-[30px] rounded-[7px] bg-[#8677ff] px-[10px] text-[13px] font-[550] text-white disabled:opacity-40"
                      >
                        Submit
                      </button>
                    </div>
                  </div>
                ) : null}

                <ol className="min-h-0 flex-1 overflow-y-auto">
                  {visibleIdeas.map((idea) => (
                    <li
                      key={idea.id}
                      onClick={() => setSelectedIdeaId(idea.id)}
                      className="flex cursor-pointer gap-[12px] border-b border-[#eeeeF1] px-[16px] py-[16px] hover:bg-[#fafafa]"
                    >
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          toggleVote(idea.id);
                        }}
                        aria-pressed={idea.voted}
                        className={[
                          "flex h-[54px] w-[44px] shrink-0 flex-col items-center justify-center rounded-[7px] border-[0.5px] bg-white transition-colors",
                          idea.voted
                            ? "border-[#cfc7ff] bg-[#f3f0ff] text-[#7357e8]"
                            : "border-[#dedfe3] text-[#8a8d92] hover:bg-[#f7f7f8]",
                        ].join(" ")}
                      >
                        <span className="text-[10px] leading-none">▲</span>
                        <strong className="mt-[4px] text-[14px] font-[600] leading-none">
                          {idea.votes}
                        </strong>
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-[10px]">
                          <h3 className="text-[14px] font-[600] leading-[20px] text-[#242529]">
                            {idea.title}
                          </h3>
                          <span className="shrink-0 rounded-[5px] bg-[#f3f3f5] px-[6px] py-[3px] text-[11px] font-[500] text-[#77797d]">
                            {idea.status}
                          </span>
                        </div>

                        <p className="mt-[4px] line-clamp-2 text-[13px] leading-[19px] text-[#686a6e]">
                          {idea.description}
                        </p>

                        <div className="mt-[9px] flex items-center justify-between">
                          <span className="text-[12px] font-[500] text-[#8a8c90]">
                            #Improvement
                          </span>

                          <span className="flex items-center gap-[4px] text-[#9a9ca1]">
                            <MessagesSquare
                              className="h-[14px] w-[14px]"
                              strokeWidth={1.7}
                            />
                            <span className="text-[12px]">{idea.comments}</span>
                          </span>
                        </div>
                      </div>
                    </li>
                  ))}
                </ol>
              </>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-[28px] text-center">
                <MapIcon
                  className="h-[28px] w-[28px] text-[#b4b6bb]"
                  strokeWidth={1.6}
                />
                <h3 className="mt-[10px] text-[14px] font-[600] text-[#303236]">
                  Announcements are coming soon
                </h3>
                <p className="mt-[4px] max-w-[320px] text-[13px] leading-[19px] text-[#77797d]">
                  Shipped features and product updates will appear here.
                </p>
              </div>
            )}
          </>
        )}
      </section>
    </>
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
  const shellTopPx = useShellTopPx();

  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const relationshipCreateMenuRef = useRef<HTMLDivElement | null>(null);

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [pipelineCreateModalOpen, setPipelineCreateModalOpen] =
    useState(false);
  const [relationshipCreateMenuOpen, setRelationshipCreateMenuOpen] =
    useState(false);
  const [roadmapOpen, setRoadmapOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [selectedProjectId, setSelectedProjectId] = useState("");
  const [business, setBusiness] = useState<BusinessDoc | null>(null);
  const [projects, setProjects] = useState<ProjectDoc[]>([]);
  const [lists, setLists] = useState<ListDoc[]>([]);
  const [trackedSearches, setTrackedSearches] = useState<TrackedSearchDoc[]>([]);
  const [pipelinePostings, setPipelinePostings] = useState<PipelinePostingDoc[]>([]);
  const [discoverHistory, setDiscoverHistory] = useState<DiscoverHistoryDoc[]>([]);
  const [openTrackedSearchMenuId, setOpenTrackedSearchMenuId] = useState<string | null>(null);
  const [deletingTrackedSearchId, setDeletingTrackedSearchId] = useState<string | null>(null);
  const [openDiscoverSearchMenuId, setOpenDiscoverSearchMenuId] = useState<string | null>(null);
  const [deletingDiscoverSearchId, setDeletingDiscoverSearchId] = useState<string | null>(null);
  const [renamingDiscoverSearchId, setRenamingDiscoverSearchId] = useState<string | null>(null);
  const [editingDiscoverSearchId, setEditingDiscoverSearchId] = useState<string | null>(null);
  const [renameDiscoverValue, setRenameDiscoverValue] = useState("");
  const [renameDiscoverError, setRenameDiscoverError] = useState<string | null>(null);

  const workspaceReadId = cleanId(currentUser?.uid);
  const effectiveProjectId = cleanId(selectedProjectId);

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
      href: `/lists/${encodeURIComponent(list.id)}`,
      icon: getListIcon(list),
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
        const contactedResults =
          pipelineResultsByTrackedSearch.get(
            canonicalTrackedSearchId,
          );

        if (
          !canonicalTrackedSearchId ||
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
              `/pipeline/opportunities?trackedSearchId=${encodeURIComponent(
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

    const pipelineOpportunityCount =
      pipelineOpportunityChildren.reduce(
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
                    pipelineOpportunityChildren,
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
    trackedSearches,
    pipelinePostings,
    discoverHistory,
  ]);

  const createListHref = "/lists/new";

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

      if (
        relationshipCreateMenuRef.current &&
        !relationshipCreateMenuRef.current.contains(target)
      ) {
        setRelationshipCreateMenuOpen(false);
      }

      const element = event.target as Element | null;

      if (!element?.closest("[data-tracked-search-menu]")) {
        setOpenTrackedSearchMenuId(null);
      }

      if (!element?.closest("[data-discover-search-menu]")) {
        setOpenDiscoverSearchMenuId(null);
      }

    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        setPipelineCreateModalOpen(false);
        setRelationshipCreateMenuOpen(false);
        setRoadmapOpen(false);
        setOpenTrackedSearchMenuId(null);
        setOpenDiscoverSearchMenuId(null);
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

    // A full navigation resets the Discover page's local search state,
    // even when the user is already on /discover.
    if (typeof window !== "undefined") {
      window.location.assign(href);
      return;
    }

    router.push(href);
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
                  <div
                    ref={relationshipCreateMenuRef}
                    className="relative"
                  >
                    <button
                      type="button"
                      aria-label="Create relationship list"
                      aria-expanded={relationshipCreateMenuOpen}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setRelationshipCreateMenuOpen((open) => !open);
                      }}
                      className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] text-[#8a8a8a] transition-colors hover:bg-black/[0.045] hover:text-[#4f4f4f]"
                    >
                      <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                    </button>

                    {relationshipCreateMenuOpen ? (
                      <div className="absolute right-0 top-[24px] z-[80] w-[174px] rounded-[9px] border border-black/[0.08] bg-white p-[5px] shadow-[0_12px_30px_rgba(28,40,64,0.16)]">
                        <Link
                          href={createListHref}
                          onClick={() => setRelationshipCreateMenuOpen(false)}
                          className="flex h-[32px] w-full items-center gap-[8px] rounded-[6px] px-[8px] text-[13px] font-[450] text-[#303236] hover:bg-black/[0.04]"
                        >
                          <NotebookPen
                            className="h-[14px] w-[14px] text-[#6f7175]"
                            strokeWidth={1.75}
                          />
                          Create list
                        </Link>

                      </div>
                    ) : null}
                  </div>
                ) : undefined
              }
            />

            <nav className="space-y-[1px]" aria-label={section.label}>
              {section.items.map((item) => {
                const trackedSearchDocumentId = cleanId(
                  item.trackedSearchDocumentId,
                );

                return (
                  <LightfieldSidebarGroup
                    key={`${section.label}-${item.label}`}
                    item={item}
                    pathname={pathname}
                    currentDiscoverSearchId={currentDiscoverSearchId}
                    currentTrackedSearchId={currentTrackedSearchId}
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