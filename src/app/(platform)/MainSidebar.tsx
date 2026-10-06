// src/app/(platform)/MainSidebar.tsx
"use client";

import React, { Activity, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import Avatar from "boring-avatars";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Building,
  ChevronDown,
  ChevronsUpDown,
  BarChart3,
  Check,
  CircleHelp,
  Inbox,
  LayoutDashboard,
  Lightbulb,
  ListTodo,
  LogOut,
  MoreHorizontal,
  NotebookPen,
  PanelLeft,
  Plus,
  Plug,
  Search,
  Settings,
  SquarePen,
  Send,
  type LucideIcon,
  Users,
  X,
  Eye,
  ListPlus,
  BookmarkPlus,
  Trash2,
  Store,
  Workflow,
  Newspaper,
} from "lucide-react";
import { signOut } from "firebase/auth";
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
} from "firebase/firestore";


import { auth, db, functions } from "@/lib/firebaseClient";
import { httpsCallable } from "firebase/functions";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import CreateOutreachListPage from "./pipeline/CreateOutreachListPage";
import SidebarNotifications from "./SidebarNotifications/page";
import RoadmapPanel from "./RoadmapPanel";
import CustomerSupportWidget from "./BanticoCostumerSupport/CustomerSupportWidget";
import { useWorkspace } from "./WorkspaceContext";
import { useViewMode } from "./useViewMode";
import { Activity2, Comment, LinkSquare, MusicDashboard2 } from "reicon-react";

const MENU_ANIM_MS = 180;
// Chatbase's sidebar is ~256px wide; ours was 208px (13rem).
const EXPANDED_SIDEBAR_WIDTH = "16rem";
const COLLAPSED_SIDEBAR_WIDTH = "3rem";
const MENU_EASE = "cubic-bezier(0.16, 1, 0.3, 1)";

const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";
const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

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
  description?: string;
  dividerBefore?: boolean;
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

  return `${cleaned.slice(0, 39).trimEnd()}Ã¢â‚¬Â¦`;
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

  return `${displayName.slice(0, 43).trimEnd()}Ã¢â‚¬Â¦`;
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

/*
 * The app's global button styles strip borders and radius from <button>s
 * (that's why other places force border-radius with !important). This ref
 * callback forces a visible border + radius so bordered sidebar controls
 * (workspace card, search) actually render like Chatbase.
 */
function forceBorderedControl(
  node: HTMLElement | null,
  borderColor = "#e4e4e7",
  radius = "8px",
) {
  if (!node) return;
  node.style.setProperty("border", `1px solid ${borderColor}`, "important");
  node.style.setProperty("border-radius", radius, "important");
  node.style.setProperty("background-color", "#ffffff", "important");
}

function ProjectDropdownRow({
  label,
  href,
  active = false,
  onClick,
  icon: Icon,
}: {
  label: string;
  href?: string;
  active?: boolean;
  onClick?: () => void;
  icon?: LucideIcon;
}) {
  const className = [
    "flex h-8 w-full items-center gap-2 overflow-hidden rounded-md px-1.5 text-[13px] font-[450] text-[#5f6368] outline-none transition-colors duration-100 hover:bg-[#f5f5f5] hover:text-[#262626]",
    active ? "bg-[#f1f1f1] font-medium text-[#262626]" : "",
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      {Icon ? (
        <Icon
          className="h-5 w-5 shrink-0 text-[#6b6f76]"
          strokeWidth={1.75}
        />
      ) : null}
      <span className="min-w-0 flex-1 truncate text-left">{label}</span>
    </>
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
  onNavigate,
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
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const hasMenu = Boolean(onToggleMenu);

  const rowClassName = [
    "group flex h-[34px] w-full items-center overflow-hidden rounded-[8px] text-[14px] font-[450] tracking-[-0.005em] outline-none transition-colors duration-100",
    collapsed
      ? "justify-start px-0"
      : hasMenu
        ? "justify-between px-0 pr-[34px]"
        : "justify-between px-0 pr-1.5",
    active
      ? "bg-[#f4f4f5] font-medium text-[#09090b]"
      : "text-[#3f3f46] hover:bg-[#f4f4f5] hover:text-[#09090b]",
  ].join(" ");

  if (editing) {
    return (
      <div className="relative" data-discover-search-renaming>
        <div
          className={[
            "flex h-8 w-full items-center gap-2 rounded-md bg-white px-1.5 shadow-[0_0_0_1px_rgba(0,0,0,0.14),0_1px_2px_rgba(0,0,0,0.04)]",
            renameError ? "shadow-[0_0_0_1px_#d92d20]" : "",
          ].join(" ")}
        >
          <Icon
            className="h-5 w-5 shrink-0 text-[#6b6f76]"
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
            className="min-w-0 flex-1 bg-transparent text-[13px] font-[450] text-[#262626] outline-none placeholder:text-[#9a9a9a] disabled:cursor-wait disabled:opacity-60"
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
        aria-describedby={`sidebar-help-${item.label.replace(/\\s+/g, "-").toLowerCase()}`}
        onClick={() => {
          onNavigate?.();
        }}
        className={rowClassName}
      >
        <span className="flex min-w-0 items-center">
          <span
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <Icon
              className={[
                "h-[16px] w-[16px] shrink-0",
                active ? "text-[#09090b]" : "text-[#52525b]",
              ].join(" ")}
              strokeWidth={1.75}
            />
          </span>

          {!collapsed ? (
            <span className="ml-[3px] min-w-0 truncate">
              {item.label}
            </span>
          ) : null}
        </span>

        {!collapsed && item.count ? (
          <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-[#ececec] px-1 text-[10.5px] font-medium text-[#666a70]">
            {item.count}
          </span>
        ) : null}
      </Link>

      <div
        id={`sidebar-help-${item.label.replace(/\\s+/g, "-").toLowerCase()}`}
        role="tooltip"
        className="
          pointer-events-none absolute left-[calc(100%+8px)] top-1/2 z-[180]
          w-max max-w-[260px] -translate-y-1/2
          rounded-[6px] border border-[#dedede] bg-white px-[9px] py-[7px]
          opacity-0 shadow-[0_6px_20px_rgba(0,0,0,0.12)]
          transition-opacity duration-100 delay-0
          group-hover/sidebar-item:delay-300 group-hover/sidebar-item:opacity-100
        "
      >
        <div className="whitespace-nowrap text-[11.5px] font-medium leading-[15px] text-[#2f3133]">
          Go to {item.label}
        </div>

        {item.description ? (
          <div className="mt-[2px] max-w-[240px] text-[10.5px] font-normal leading-[14px] text-[#777b80]">
            {item.description}
          </div>
        ) : null}
      </div>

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
            "absolute right-[4px] top-[4px] flex h-6 w-6 items-center justify-center rounded-md text-[#86898e] transition-[opacity,background-color,color] hover:bg-[#e9e9e9] hover:text-[#3f3f3f]",
            menuOpen
              ? "bg-[#e9e9e9] opacity-100"
              : "opacity-0 group-hover/sidebar-item:opacity-100",
          ].join(" ")}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </button>
      ) : null}

      {!collapsed && hasMenu && menuOpen ? (
        <div
          role="menu"
          className="absolute right-[2px] top-[34px] z-[140] w-[184px] rounded-lg border border-[#dedede] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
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
              className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-[#f5f5f5] disabled:cursor-wait disabled:opacity-55"
            >
              <SquarePen className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{renaming ? "RenamingÃ¢â‚¬Â¦" : "Rename"}</span>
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
              className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-[450] text-[#b42318] transition-colors hover:bg-[#fff3f2] disabled:cursor-wait disabled:opacity-55"
            >
              <Trash2 className="h-[14px] w-[14px] shrink-0" strokeWidth={1.75} />
              <span>{deleting ? "DeletingÃ¢â‚¬Â¦" : "Delete"}</span>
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
    return (
      <div
        className="mt-2 h-[29px] w-full shrink-0"
        aria-hidden="true"
      />
    );
  }

  return (
    <div className="mt-2 flex h-[29px] w-full items-end justify-between gap-1 border-t border-[#e9e9e9] px-0 pb-[3px] pt-[5px] text-left text-[11px] font-medium text-[#8b8e93]">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={!sectionCollapsed}
        aria-label={`${sectionCollapsed ? "Expand" : "Collapse"} ${label} section`}
        className="flex h-5 min-w-0 flex-1 items-center gap-1 rounded-md px-1.5 text-left transition-colors hover:bg-[#f5f5f5] hover:text-[#55585d]"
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


// Supabase-inspired desktop sidebar styling. Navigation, icons, data, and interactions are unchanged.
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

  const {
    user: currentUser,
    organisationId: activeOrganisationId,
    workspaceId: activeWorkspaceId,
    workspaceName: adminWorkspaceName,
    isInternalAdmin,
    isAdminCustomerMode,
    exitCustomerBase,
    loading: workspaceLoading,
  } = useWorkspace();

  /*
   * Admin-only pages. Customers who open one of these addresses directly
   * (they're hidden from the menu) are sent back to their Dashboard.
   * Real protection still has to come from Firestore rules / backend checks.
   */
  useEffect(() => {
    if (workspaceLoading || !currentUser || isInternalAdmin) return;
    const adminOnly = ADMIN_ONLY_PATH_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    );
    if (adminOnly) {
      router.replace("/admin/dashboard");
    }
  }, [workspaceLoading, currentUser, isInternalAdmin, pathname, router]);

  const {
    canToggle: canToggleViewMode,
    viewAsCustomer,
    showAdminTools,
    setViewAsCustomer,
  } = useViewMode();

  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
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
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [sidebarPinnedOpen, setSidebarPinnedOpen] = useState(true);
  const [supportOpen, setSupportOpen] = useState(false);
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
  const [currentMemberProfile, setCurrentMemberProfile] =
    useState<DocumentData | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    try {
      // Open by default. Only stay collapsed if the user explicitly
      // collapsed it before.
      const collapsedByUser =
        window.localStorage.getItem("bantico:sidebar-collapsed-by-user") === "true";

      if (collapsedByUser) {
        setSidebarPinnedOpen(false);
        setHoverExpanded(false);
        setCollapsed(true);
      }
    } catch {
      // Sidebar preference should never block navigation.
    }
  }, []);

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
  const [openTaskCount, setOpenTaskCount] = useState(0);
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

  const organisationId = cleanId(activeOrganisationId);
  const workspaceId = cleanId(activeWorkspaceId);
  const effectiveProjectId = cleanId(selectedProjectId);
  const effectiveWorkspaceId = workspaceId;

  const workspaceRef = useMemo(() => {
    if (!organisationId || !workspaceId) return null;

    return doc(
      db,
      "Organisation",
      organisationId,
      "WorkSpace",
      workspaceId,
    );
  }, [organisationId, workspaceId]);

  function trackSidebarEvent(
    eventName: string,
    properties: Record<string, unknown> = {},
  ) {
    if (!currentUser?.uid) {
      return;
    }

    identifyMixpanelUser(
      currentUser.uid,
    );

    trackMixpanel(
      eventName,
      {
        source:
          "sidebar",
        ...properties,
      },
    );
  }

  const sidebarSections = useMemo<SidebarSection[]>(() => {
    /*
     * Bantico team routing:
     *
     * - Internal admin => always stay inside /admin/*, including while a customer base is selected
     * - Normal customer => use the normal customer/base routes
     *
     * Customer-base selection can still provide context, but it must not switch
     * an internal Bantico operator onto customer-facing routes.
     */
    /*
     * All app pages live under /admin (the old top-level pages are being
     * removed). Customers use the same pages; useViewMode hides admin tools.
     */
    const useAdminRoutes = true;

    const route = (normalHref: string) =>
      useAdminRoutes
        ? `/admin${normalHref}`
        : normalHref;

    /*
     * Chatbase-style structure:
     *   Dashboard
     *   ─────────
     *   Campaigns / Leads / Inbox / Insights
     *   ─────────
     *   Integrations / Settings
     */
    const baseItems: SidebarItem[] = [
      {
        label: "Dashboard",
        href: route("/dashboard"),
        icon: LayoutDashboard,
        exact: true,
        description: "See workspace performance, activity, and recent opportunities.",
      },
      // Campaigns is operator work. Customers pay Bantico to run outreach,
      // they only come to see who was reached, when and where.
      ...(showAdminTools
        ? [
            {
              label: "Campaigns",
              href: route("/dm-outreach"),
              icon: Send,
              dividerBefore: true,
              description: "Run and review your outreach campaigns.",
            },
          ]
        : []),
      {
        label: "Leads",
        href: route("/view-leads"),
        icon: Users,
        // Leads starts the group when Campaigns is hidden.
        dividerBefore: !showAdminTools,
        description: "See who Bantico reached out to, when, and on which platform.",
      },
          {
        label: "Activity",
        href: route("/activity"),
        icon: Activity2,
        exact: true,
        description: "See workspace performance, activity, and recent opportunities.",
      },
      {
        label: "Inbox",
        href: route("/connections"),
        icon: Inbox,
        description: "Read and reply to conversations from your connected platforms.",
      },
      {
        label: "Insights",
        href: route("/insights"),
        icon: BarChart3,
        description: "See what's working across campaigns and platforms.",
      },
      {
        label: "Integrations",
        href: route("/integrations"),
        icon: Plug,
        exact: true,
        dividerBefore: true,
        description: "Connect LinkedIn, Reddit, and X to Bantico.",
      },
      {
        label: "Settings",
        href: route("/settings/account"),
        icon: Settings,
        description: "Manage your account, workspace, and billing.",
      },
    ];

    /*
     * Customer Bases is an operator-level page. It should only be shown while
     * the Bantico team is in the admin shell, not while viewing a customer base.
     */
    // Hidden while previewing the customer view (customers never see it).
    if (isInternalAdmin && !viewAsCustomer) {
      baseItems.push({
        label: "Customer Bases",
        href: "/admin/customer-bases",
        icon: Store,
        dividerBefore: true,
        description: "Manage customer workspaces and switch the active customer base.",
      });
    }

    return [
      {
        label: isInternalAdmin ? "Admin" : "Base",
        items: baseItems,
      },
    ];
  }, [
    isInternalAdmin,
    viewAsCustomer,
    showAdminTools,
  ]);

  useEffect(() => {
    if (!currentUser || typeof window === "undefined") {
      setSelectedProjectId("");
      return;
    }

    const storedProjectId =
      window.localStorage.getItem("bantico:selectedProjectId") ||
      window.localStorage.getItem("selectedProjectId") ||
      "";

    setSelectedProjectId(cleanId(storedProjectId));
  }, [currentUser?.uid, organisationId, workspaceId]);

  useEffect(() => {
    if (!workspaceRef || !currentUser?.uid) {
      setCurrentMemberProfile(null);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(workspaceRef, "People", currentUser.uid),
      (snapshot) => {
        setCurrentMemberProfile(snapshot.exists() ? snapshot.data() : null);
      },
      (error) => {
        console.error("Failed to load sidebar member profile:", error);
        setCurrentMemberProfile(null);
      },
    );

    return () => unsubscribe();
  }, [workspaceRef, currentUser?.uid]);

  useEffect(() => {
    if (!workspaceRef) {
      setOpenTaskCount(0);
      return;
    }

    /*
     * TASK BADGE = OPEN TASKS ONLY.
     *
     * Use the exact same task locations as the Tasks page:
     * 1. WorkSpace/{workspaceId}/tasks
     * 2. WorkSpace/{workspaceId}/relationships/{relationshipId}/tasks
     * 3. WorkSpace/{workspaceId}/relationshipWatchlist/{watchlistId}/tasks
     *
     * Completed / closed / deleted / archived / cancelled tasks do NOT count.
     */
    const taskBuckets =
      new Map<string, number>();

    const relationshipTaskListeners =
      new Map<string, () => void>();

    const watchlistTaskListeners =
      new Map<string, () => void>();

    const isOpenTask = (
      data: Record<string, unknown>,
    ) => {
      const status =
        normalizeStatusKey(
          data.status,
        );

      if (
        data.done === true ||
        data.completed === true
      ) {
        return false;
      }

      if (
        status === "completed" ||
        status === "done" ||
        status === "closed" ||
        status === "deleted" ||
        status === "archived" ||
        status === "cancelled" ||
        status === "canceled"
      ) {
        return false;
      }

      if (
        data.deleted === true ||
        data.archived === true
      ) {
        return false;
      }

      return true;
    };

    const countOpenTasks = (
      snapshot: {
        docs: Array<{
          data: () => DocumentData;
        }>;
      },
    ) =>
      snapshot.docs.reduce(
        (total, taskDocument) =>
          total +
          (
            isOpenTask(
              taskDocument.data() as Record<
                string,
                unknown
              >,
            )
              ? 1
              : 0
          ),
        0,
      );

    const publishOpenTaskCount =
      () => {
        let total = 0;

        taskBuckets.forEach(
          (count) => {
            total += count;
          },
        );

        setOpenTaskCount(total);
      };

    const removeBucketsByPrefix =
      (prefix: string) => {
        Array.from(
          taskBuckets.keys(),
        ).forEach(
          (key) => {
            if (
              key.startsWith(prefix)
            ) {
              taskBuckets.delete(key);
            }
          },
        );
      };

    const clearNestedListeners = (
      listeners: Map<
        string,
        () => void
      >,
      prefix: string,
    ) => {
      listeners.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );

      listeners.clear();
      removeBucketsByPrefix(prefix);
    };

    // 1. Workspace-level tasks.
    const unsubscribeWorkspaceTasks =
      onSnapshot(
        collection(
          workspaceRef,
          "tasks",
        ),
        (snapshot) => {
          taskBuckets.set(
            "workspace",
            countOpenTasks(
              snapshot,
            ),
          );

          publishOpenTaskCount();
        },
        (error) => {
          console.error(
            "Failed to load open workspace task count:",
            error,
          );

          taskBuckets.set(
            "workspace",
            0,
          );

          publishOpenTaskCount();
        },
      );

    // 2. Tasks nested under relationships.
    const unsubscribeRelationships =
      onSnapshot(
        collection(
          workspaceRef,
          "relationships",
        ),
        (relationshipSnapshot) => {
          clearNestedListeners(
            relationshipTaskListeners,
            "relationship:",
          );

          relationshipSnapshot.docs.forEach(
            (
              relationshipDocument,
            ) => {
              const bucketKey =
                `relationship:${relationshipDocument.id}`;

              const unsubscribe =
                onSnapshot(
                  collection(
                    workspaceRef,
                    "relationships",
                    relationshipDocument.id,
                    "tasks",
                  ),
                  (taskSnapshot) => {
                    taskBuckets.set(
                      bucketKey,
                      countOpenTasks(
                        taskSnapshot,
                      ),
                    );

                    publishOpenTaskCount();
                  },
                  (error) => {
                    console.error(
                      `Failed to load open relationship task count for ${relationshipDocument.id}:`,
                      error,
                    );

                    taskBuckets.set(
                      bucketKey,
                      0,
                    );

                    publishOpenTaskCount();
                  },
                );

              relationshipTaskListeners.set(
                relationshipDocument.id,
                unsubscribe,
              );
            },
          );

          publishOpenTaskCount();
        },
        (error) => {
          console.error(
            "Failed to load relationships for task badge:",
            error,
          );

          clearNestedListeners(
            relationshipTaskListeners,
            "relationship:",
          );

          publishOpenTaskCount();
        },
      );

    // 3. Tasks nested under watchlists.
    const unsubscribeWatchlists =
      onSnapshot(
        collection(
          workspaceRef,
          "relationshipWatchlist",
        ),
        (watchlistSnapshot) => {
          clearNestedListeners(
            watchlistTaskListeners,
            "watchlist:",
          );

          watchlistSnapshot.docs.forEach(
            (
              watchlistDocument,
            ) => {
              const watchlist =
                watchlistDocument.data() as Record<
                  string,
                  unknown
                >;

              const watchlistStatus =
                normalizeStatusKey(
                  watchlist.status,
                );

              const isVisibleWatchlist =
                watchlist.active !== false &&
                watchlist.deleted !== true &&
                watchlist.archived !== true &&
                watchlistStatus !==
                  "deleted" &&
                watchlistStatus !==
                  "archived" &&
                watchlistStatus !==
                  "removed";

              if (!isVisibleWatchlist) {
                return;
              }

              const bucketKey =
                `watchlist:${watchlistDocument.id}`;

              const unsubscribe =
                onSnapshot(
                  collection(
                    workspaceRef,
                    "relationshipWatchlist",
                    watchlistDocument.id,
                    "tasks",
                  ),
                  (taskSnapshot) => {
                    taskBuckets.set(
                      bucketKey,
                      countOpenTasks(
                        taskSnapshot,
                      ),
                    );

                    publishOpenTaskCount();
                  },
                  (error) => {
                    console.error(
                      `Failed to load open watchlist task count for ${watchlistDocument.id}:`,
                      error,
                    );

                    taskBuckets.set(
                      bucketKey,
                      0,
                    );

                    publishOpenTaskCount();
                  },
                );

              watchlistTaskListeners.set(
                watchlistDocument.id,
                unsubscribe,
              );
            },
          );

          publishOpenTaskCount();
        },
        (error) => {
          console.error(
            "Failed to load watchlists for task badge:",
            error,
          );

          clearNestedListeners(
            watchlistTaskListeners,
            "watchlist:",
          );

          publishOpenTaskCount();
        },
      );

    return () => {
      unsubscribeWorkspaceTasks();
      unsubscribeRelationships();
      unsubscribeWatchlists();

      relationshipTaskListeners.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );

      watchlistTaskListeners.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );

      relationshipTaskListeners.clear();
      watchlistTaskListeners.clear();
    };
  }, [workspaceRef]);

  useEffect(() => {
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
  }, [workspaceRef]);

  useEffect(() => {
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
  }, [workspaceRef]);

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

      if (
        workspaceMenuRef.current &&
        !workspaceMenuRef.current.contains(target)
      ) {
        setWorkspaceMenuOpen(false);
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
      if (
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === "k"
      ) {
        event.preventDefault();
        router.push("/discover");
        return;
      }

      if (event.key === "Escape") {
        setAccountMenuOpen(false);
        setWorkspaceMenuOpen(false);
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
  }, [workspaceRef]);

  const selectedProject = useMemo(() => {
    return findSelectedProject(projects, effectiveProjectId);
  }, [projects, effectiveProjectId]);

  const workspaceName =
    business?.name ||
    business?.businessName ||
    business?.companyName ||
    adminWorkspaceName ||
    "Workspace";

  const selectedProjectName = selectedProject
    ? getProjectDisplayName(selectedProject)
    : effectiveProjectId
      ? prettyNameFromId(effectiveProjectId)
      : workspaceName;

  const profileName =
    safeString(currentMemberProfile?.fullName) ||
    [
      safeString(currentMemberProfile?.firstName),
      safeString(currentMemberProfile?.lastName),
    ]
      .filter(Boolean)
      .join(" ") ||
    safeString(currentMemberProfile?.name) ||
    currentUser?.displayName ||
    (currentUser?.email ? currentUser.email.split("@")[0] : "Profile");

  const profileEmail =
    safeString(currentMemberProfile?.email) ||
    currentUser?.email ||
    "Signed in";

  const profileType = normalizeStatusKey(currentMemberProfile?.profileType);

  const profileAvatar =
    safeString(currentMemberProfile?.profileImageUrl) ||
    (!currentMemberProfile ? currentUser?.photoURL || null : null);

  const profileBoringAvatar =
    currentMemberProfile?.boringAvatar &&
    typeof currentMemberProfile.boringAvatar === "object" &&
    !Array.isArray(currentMemberProfile.boringAvatar)
      ? (currentMemberProfile.boringAvatar as Record<string, unknown>)
      : null;

  const profileBoringAvatarSeed =
    safeString(profileBoringAvatar?.seed) ||
    safeString(profileBoringAvatar?.name) ||
    profileName;

  const profileBoringAvatarColors = Array.isArray(profileBoringAvatar?.colors)
    ? profileBoringAvatar.colors
        .map((value) => safeString(value))
        .filter(Boolean)
    : [];

  const selectedProjectLogo =
    selectedProject?.logo?.url ||
    selectedProject?.logoUrl ||
    selectedProject?.profileImageUrl ||
    selectedProject?.imageUrl ||
    business?.logo?.url ||
    business?.logoUrl ||
    null;

  function renderAvatar(sizeClass = "h-[20px] w-[20px]") {
    const avatarSize = sizeClass.includes("30px") ? 30 : 20;

    // The workspace People document is the source of truth.
    // If the member chose a Bantico boring avatar during onboarding, render it
    // before any Firebase Auth photoURL fallback.
    if (
      profileBoringAvatar &&
      profileBoringAvatarSeed &&
      (profileType === "boring_avatar" || !profileAvatar)
    ) {
      return (
        <span
          className={`${sizeClass} block shrink-0 overflow-hidden`}
          style={{
            width: `${avatarSize}px`,
            height: `${avatarSize}px`,
            minWidth: `${avatarSize}px`,
            minHeight: `${avatarSize}px`,
            maxWidth: `${avatarSize}px`,
            maxHeight: `${avatarSize}px`,
            flex: "0 0 auto",
            borderRadius: "4px",
            clipPath: "inset(0 round 4px)",
          }}
        >
          <Avatar
            size={avatarSize}
            name={profileBoringAvatarSeed}
            colors={
              profileBoringAvatarColors.length
                ? profileBoringAvatarColors
                : ["#c4ddd6", "#a970ff", "#ecc9a7", "#d8bee4", "#ececdd"]
            }
            variant="marble"
          />
        </span>
      );
    }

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
            borderRadius: "4px",
            clipPath: "inset(0 round 4px)",
          }}
        />
      );
    }


    return (
      <span
        className={`${sizeClass} flex shrink-0 items-center justify-center bg-[#FAFAFA] text-[9px] font-semibold uppercase text-[#858585]`}
        style={{
          display: "inline-flex",
          width: `${avatarSize}px`,
          height: `${avatarSize}px`,
          minWidth: `${avatarSize}px`,
          minHeight: `${avatarSize}px`,
          maxWidth: `${avatarSize}px`,
          maxHeight: `${avatarSize}px`,
          flex: "0 0 auto",
          borderRadius: "4px",
          clipPath: "inset(0 round 4px)",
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

    if (
      nextProjectId !==
      effectiveProjectId
    ) {
      trackSidebarEvent(
        "Project Switched",
        {
          projectCount:
            projects.length,
        },
      );
    }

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
    setOpenDiscoverSearchMenuId(null);
    setEditingDiscoverSearchId(null);
    setRenameDiscoverValue("");
    setRenameDiscoverError(null);

    // If Discover is already mounted, navigating to the same pathname can be
    // a no-op and its client-side search state stays alive. Ask the mounted
    // Discover page to reset itself explicitly instead.
    if (pathname === "/discover") {
      window.dispatchEvent(
        new CustomEvent(
          "bantico:discover-new-search",
        ),
      );
      return;
    }

    // From every other page a normal navigation mounts Discover in its empty
    // new-search state.
    router.push(
      "/discover",
      { scroll: false },
    );
  }

  function openRelationshipListCreator(
    initialRecordType: "relationships" | "pipeline" | "watchlist" = "relationships",
  ) {
    trackSidebarEvent(
      "Relationship List Create Opened",
      {
        recordType:
          initialRecordType,
      },
    );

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

      trackSidebarEvent(
        "Relationship List Created",
        {
          recordType:
            relationshipListRecordType,
          membershipMode:
            "manual",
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
    const listId = cleanId(item.relationshipListId);

    if (!workspaceRef || !listId || deletingRelationshipListId) return;

    const deletedList =
      lists.find(
        (list) =>
          cleanId(list.id) ===
          listId,
      );
    const deletedListKind =
      normalizeStatusKey(
        deletedList?.type ||
        deletedList?.view,
      );
    const recordType =
      deletedListKind.includes(
        "watchlist",
      )
        ? "watchlist"
        : deletedListKind.includes(
              "pipeline",
            ) ||
            deletedListKind.includes(
              "board",
            )
          ? "pipeline"
          : "relationships";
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

      trackSidebarEvent(
        "Relationship List Deleted",
        {
          recordType,
        },
      );

      const activeListPath = `/records/${encodeURIComponent(listId)}`;

      if (
        pathname === activeListPath ||
        pathname.startsWith(`${activeListPath}/`)
      ) {
        router.replace("/records/All-Relationships");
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

      trackSidebarEvent(
        "Discover Search Renamed",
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

      trackSidebarEvent(
        "Discover Search Deleted",
      );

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

      trackSidebarEvent(
        "Tracked Search Deleted",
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

  /*
   * Reserve space for the sidebar so the page sits NEXT to it, never behind.
   *
   * We set it directly on the platform <main> (data-platform-scroll) with
   * !important, so it works no matter what width the layout file reserves.
   * The layout never sets margin-left inline, so React won't overwrite it.
   * Also published as --bantico-sidebar-width on <html> for anything else.
   */
  useEffect(() => {
    if (typeof window === "undefined") return;

    const width =
      sidebarPinnedOpen && !collapsed
        ? EXPANDED_SIDEBAR_WIDTH
        : COLLAPSED_SIDEBAR_WIDTH;

    const apply = () => {
      const root = document.documentElement;
      root.style.setProperty("--bantico-sidebar-width", width);

      const main = document.querySelector<HTMLElement>(
        "main[data-platform-scroll]",
      );
      if (!main) return;

      if (window.innerWidth < 768) {
        main.style.removeProperty("margin-left");
        main.style.removeProperty("width");
        return;
      }

      main.style.setProperty("margin-left", width, "important");
      main.style.setProperty("width", `calc(100% - ${width})`, "important");
      main.style.setProperty(
        "transition",
        "margin-left 150ms ease, width 150ms ease",
      );
    };

    apply();
    // <main> can mount a frame after the sidebar.
    const frame = window.requestAnimationFrame(apply);
    window.addEventListener("resize", apply, { passive: true });

    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", apply);
      document.documentElement.style.removeProperty("--bantico-sidebar-width");
      const main = document.querySelector<HTMLElement>(
        "main[data-platform-scroll]",
      );
      main?.style.removeProperty("margin-left");
      main?.style.removeProperty("width");
    };
  }, [collapsed, sidebarPinnedOpen]);

  function persistSidebarPinnedOpen(nextPinnedOpen: boolean) {
    if (typeof window === "undefined") return;

    try {
      window.localStorage.setItem(
        "bantico:sidebar-collapsed-by-user",
        nextPinnedOpen ? "false" : "true",
      );
    } catch {
      // Sidebar preference should never block navigation.
    }
  }

  function expandSidebarFromHover() {
    if (sidebarPinnedOpen) return;

    setHoverExpanded(true);
    setCollapsed(false);
  }

  function expandSidebarPinned() {
    setSidebarPinnedOpen(true);
    setHoverExpanded(false);
    setCollapsed(false);
    persistSidebarPinnedOpen(true);
  }

  function collapseSidebar() {
    setSidebarPinnedOpen(false);
    setHoverExpanded(false);
    setAccountMenuOpen(false);
    setWorkspaceMenuOpen(false);
    setCollapsed(true);
    persistSidebarPinnedOpen(false);
  }

  function collapseSidebarAfterHover() {
    if (
      sidebarPinnedOpen ||
      !hoverExpanded ||
      accountMenuOpen ||
      workspaceMenuOpen ||
      roadmapOpen ||
      pipelineCreateModalOpen ||
      relationshipCreateModalOpen
    ) {
      return;
    }

    setHoverExpanded(false);
    setCollapsed(true);
  }

  if (collapsed) {
    return (
      <aside
        style={{
          top: `${shellTopPx}px`,
          bottom: 0,
          width: COLLAPSED_SIDEBAR_WIDTH,
        }}
        className="fixed left-0 z-[60] hidden flex-col border-r border-[#e5e5e5] bg-white md:flex"
        data-bantico-desktop-sidebar="true"
      >
        <div className="flex h-12 shrink-0 items-center justify-center border-b border-[#e5e5e5]">
          <button
            type="button"
            onClick={expandSidebarPinned}
            aria-label="Expand sidebar"
            title="Expand sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-md text-[#6b6e72] transition-colors hover:bg-[#f4f4f4] hover:text-[#252525]"
          >
            <PanelLeft
              className="h-[18px] w-[18px]"
              strokeWidth={1.6}
            />
          </button>
        </div>

        <SidebarNotifications
          collapsed
          shellTopPx={shellTopPx}
          userId={currentUser?.uid}
          onTriggerClick={() => setAccountMenuOpen(false)}
        />

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3 pt-2">
          {sidebarSections.map((section) => {
            const sectionCollapsed =
              collapsedSections.has(section.label);

            return (
              <React.Fragment key={section.label}>
                {section.label !== "Base" && section.label !== "Admin" ? (
                  <LightfieldSectionHeader
                    label={section.label}
                    collapsed
                    sectionCollapsed={sectionCollapsed}
                  />
                ) : null}

                {!sectionCollapsed ? (
                  <nav
                    className="space-y-[2px] px-0"
                    aria-label={section.label}
                  >
                    {section.items.map((item) => {
                      const Icon = item.icon;
                      const active =
                        isSidebarHrefActive(
                          pathname,
                          item.href,
                          item.exact,
                        );

                      return (
                        <React.Fragment
                          key={`${section.label}-${item.label}-${item.href}`}
                        >
                          {item.dividerBefore ? (
                            <div
                              aria-hidden="true"
                              className="my-2.5 h-px w-full bg-[#ececec]"
                            />
                          ) : null}

                          <div className="group/collapsed-item relative">
                            <Link
                              href={item.href}
                              aria-current={active ? "page" : undefined}
                              aria-label={item.label}
                              className={[
                                "flex h-8 w-full items-center overflow-hidden rounded-md transition-colors duration-100",
                                active
                                  ? "bg-[#f1f1f1] text-[#252525]"
                                  : "text-[#6b6e72] hover:bg-[#f5f5f5] hover:text-[#252525]",
                              ].join(" ")}
                            >
                              <span
                                className="flex h-8 w-8 shrink-0 items-center justify-center"
                                aria-hidden="true"
                              >
                                <Icon
                                  className="h-[18px] w-[18px]"
                                  strokeWidth={1.75}
                                />
                              </span>
                            </Link>

                            <div
                              role="tooltip"
                              className="
                                pointer-events-none absolute left-[calc(100%+8px)] top-1/2 z-[180]
                                w-max max-w-[260px] -translate-y-1/2
                                rounded-[6px] border border-[#dedede] bg-white px-[9px] py-[7px]
                                opacity-0 shadow-[0_6px_20px_rgba(0,0,0,0.12)]
                                transition-opacity duration-100 delay-0
                                group-hover/collapsed-item:delay-300 group-hover/collapsed-item:opacity-100
                              "
                            >
                              <div className="whitespace-nowrap text-[11.5px] font-medium leading-[15px] text-[#2f3133]">
                                Go to {item.label}
                              </div>

                              {item.description ? (
                                <div className="mt-[2px] max-w-[240px] text-[10.5px] font-normal leading-[14px] text-[#777b80]">
                                  {item.description}
                                </div>
                              ) : null}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })}
                  </nav>
                ) : null}
              </React.Fragment>
            );
          })}
        </div>

        <div className="shrink-0 border-t border-[#e9e9e9] px-2 py-2">
          <button
            type="button"
            onClick={() => setRoadmapOpen(true)}
            aria-label="Roadmap & ideas"
            title="Roadmap & ideas"
            className="flex h-8 w-full items-center rounded-md text-[#6b6e72] transition-colors hover:bg-[#f5f5f5] hover:text-[#252525]"
          >
            <span
              className="flex h-8 w-8 shrink-0 items-center justify-center"
              aria-hidden="true"
            >
              <Lightbulb
                className="h-[18px] w-[18px]"
                strokeWidth={1.8}
              />
            </span>
          </button>
        </div>

        <div className="h-10 shrink-0 border-t border-[#efefef]" />
      </aside>
    );
  }
  return (
    <>
      <aside
        style={{
        top: `${shellTopPx}px`,
        bottom: 0,
        width: EXPANDED_SIDEBAR_WIDTH,
      }}
      onMouseDownCapture={() => {
        if (hoverExpanded && !sidebarPinnedOpen) {
          expandSidebarPinned();
        }
      }}
      onMouseLeave={collapseSidebarAfterHover}
      className="fixed left-0 z-[60] hidden flex-col overflow-x-hidden border-r border-[#e5e5e5] bg-white transition-[width] duration-150 md:flex"
    >
      {/* Brand row — Chatbase style: logo + name on the left, collapse on the right */}
      <div className="flex h-14 shrink-0 items-center justify-between pl-4 pr-3">
        <div className="flex min-w-0 items-center gap-2">
          <BanticoLogoMark size={24} />
          <span className="truncate text-[20px] font-bold tracking-[-0.02em] text-[#09090b]">
            Bantico
          </span>
        </div>

        <button
          type="button"
          onClick={collapseSidebar}
          aria-label="Collapse sidebar"
          title="Collapse sidebar"
          className="flex h-8 w-8 items-center justify-center rounded-md text-[#71717a] transition-colors hover:bg-[#f4f4f5] hover:text-[#09090b]"
        >
          <PanelLeft className="h-[17px] w-[17px]" strokeWidth={1.6} />
        </button>
      </div>

      {/* Workspace / customer switcher card */}
      <div ref={workspaceMenuRef} className="relative shrink-0 px-2.5">
        <button
          type="button"
          ref={(node) =>
            forceBorderedControl(
              node,
              workspaceMenuOpen ? "#d4d4d8" : "#e4e4e7",
              "10px",
            )
          }
          onClick={() => {
            setAccountMenuOpen(false);
            setWorkspaceMenuOpen((current) => !current);
          }}
          aria-expanded={workspaceMenuOpen}
          aria-haspopup="menu"
          className="flex w-full items-center gap-2 px-3 py-2.5 text-left transition-colors hover:bg-[#fafafa]"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[14px] font-medium leading-[20px] text-[#09090b]">
              {workspaceName}
            </span>
            <span className="mt-[1px] flex min-w-0 items-center gap-1.5">
              <span className="truncate text-[12px] leading-[17px] text-[#52525b]">
                {isAdminCustomerMode
                  ? "Customer base"
                  : selectedProject
                    ? selectedProjectName
                    : profileEmail}
              </span>
              {isAdminCustomerMode || isInternalAdmin ? (
                <span className="shrink-0 rounded-[5px] border border-[#e4e4e7] bg-[#fafafa] px-1.5 text-[11px] leading-[17px] text-[#52525b]">
                  Admin
                </span>
              ) : null}
            </span>
          </span>

          <ChevronsUpDown
            className="h-[18px] w-[18px] shrink-0 text-[#3f3f46]"
            strokeWidth={1.7}
          />
        </button>

        <div
          role="menu"
          aria-label="Workspace menu"
          className="absolute left-2 right-2 top-[calc(100%+4px)] z-[100] overflow-hidden rounded-lg border border-[#e4e4e7] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
          style={{
            opacity: workspaceMenuOpen ? 1 : 0,
            transform: workspaceMenuOpen
              ? "translateY(0px) scale(1)"
              : "translateY(-5px) scale(0.985)",
            transformOrigin: "top left",
            pointerEvents: workspaceMenuOpen ? "auto" : "none",
            transition: `opacity ${MENU_ANIM_MS}ms ${MENU_EASE}, transform ${MENU_ANIM_MS}ms ${MENU_EASE}`,
          }}
        >
          {projects.length ? (
            <>
              <div className="px-2 pb-1 pt-1.5 text-[11px] font-medium text-[#a1a1aa]">
                Projects
              </div>
              {projects.map((project) => {
                const selected = isProjectSelected(project, effectiveProjectId);

                return (
                  <button
                    key={project.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setWorkspaceMenuOpen(false);
                      handleSwitchProject(project);
                    }}
                    className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] text-[#3f3f46] transition-colors hover:bg-[#f4f4f5]"
                  >
                    <span className="min-w-0 flex-1 truncate">
                      {getProjectDisplayName(project)}
                    </span>
                    {selected ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#52525b]" strokeWidth={2} />
                    ) : null}
                  </button>
                );
              })}
            </>
          ) : null}

          {isInternalAdmin ? (
            <>
              {projects.length ? (
                <div className="my-1 h-px bg-black/[0.07]" />
              ) : null}
              <ProjectDropdownRow
                label="All customer bases"
                href="/admin/customer-bases"
                icon={Store}
                onClick={() => setWorkspaceMenuOpen(false)}
              />
              {isAdminCustomerMode ? (
                <ProjectDropdownRow
                  label="Exit customer base"
                  icon={X}
                  onClick={() => {
                    setWorkspaceMenuOpen(false);
                    exitCustomerBase();
                    router.push("/admin/customer-bases");
                  }}
                />
              ) : null}
            </>
          ) : null}

          {!projects.length && !isInternalAdmin ? (
            <ProjectDropdownRow
              label="Workspace settings"
              href="/admin/settings"
              icon={Settings}
              onClick={() => setWorkspaceMenuOpen(false)}
            />
          ) : null}
        </div>
      </div>

      {/* Admin / Customer view toggle — Bantico admins only */}
      {canToggleViewMode ? (
        <div className="shrink-0 px-2.5 pt-3">
          <div
            role="group"
            aria-label="View as"
            className="flex h-9 w-full items-center gap-[2px] rounded-[10px] bg-[#f4f4f5] p-[3px]"
          >
            {[
              { label: "Admin", customer: false },
              { label: "Customer", customer: true },
            ].map((option) => {
              const selected = viewAsCustomer === option.customer;

              return (
                <button
                  key={option.label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setViewAsCustomer(option.customer)}
                  ref={(node) => {
                    node?.style.setProperty("border-radius", "7px", "important");
                  }}
                  className={[
                    "flex h-full flex-1 items-center justify-center gap-1.5 text-[13px] font-medium transition-colors",
                    selected
                      ? "bg-white text-[#09090b] shadow-[0_1px_2px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.04)]"
                      : "text-[#71717a] hover:text-[#09090b]",
                  ].join(" ")}
                >
                  {option.customer ? (
                    <Eye className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  ) : (
                    <Settings className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  )}
                  {option.label}
                </button>
              );
            })}
          </div>

          {viewAsCustomer ? (
            <div className="mt-1.5 px-1 text-[11.5px] leading-[16px] text-[#a16207]">
              Previewing what the customer sees
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Search */}
      <div className="shrink-0 px-2.5 pb-2 pt-3">
        <button
          type="button"
          ref={(node) => forceBorderedControl(node, "#e4e4e7", "10px")}
          onClick={() => router.push("/discover")}
          className="flex h-9 w-full items-center gap-2 px-2.5 text-left text-[14px] text-[#71717a] transition-colors hover:bg-[#fafafa]"
        >
          <Search className="h-[16px] w-[16px] shrink-0 text-[#52525b]" strokeWidth={1.8} />
          <span className="min-w-0 flex-1 truncate">Search...</span>
          <kbd className="shrink-0 rounded-[5px] border border-[#e4e4e7] bg-[#fafafa] px-1.5 font-sans text-[11px] leading-[18px] text-[#71717a]">
            ⌘K
          </kbd>
        </button>
      </div>

      <SidebarNotifications
        collapsed={collapsed}
        shellTopPx={shellTopPx}
        userId={currentUser?.uid}
        onTriggerClick={() => {
          setAccountMenuOpen(false);
          setWorkspaceMenuOpen(false);
        }}
      />

      <div className="mt-1 h-px shrink-0 bg-[#e4e4e7]" />

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-2.5 pb-3 pt-3">
        {sidebarSections.map((section) => {
          const sectionCollapsed = collapsedSections.has(section.label);

          return (
          <React.Fragment key={section.label}>
            {section.label !== "Base" && section.label !== "Admin" ? (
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
                    className="flex h-5 w-5 items-center justify-center rounded-md text-[#8a8d92] transition-colors hover:bg-[#f1f1f1] hover:text-[#4f5257]"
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
                    className="flex h-5 w-5 items-center justify-center rounded-md text-[#8a8d92] transition-colors hover:bg-[#f1f1f1] hover:text-[#4f5257]"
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
                    className="flex h-5 w-5 items-center justify-center rounded-md text-[#8a8d92] transition-colors hover:bg-[#f1f1f1] hover:text-[#4f5257]"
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
                    className="flex h-5 w-5 items-center justify-center rounded-md text-[#8a8d92] transition-colors hover:bg-[#f1f1f1] hover:text-[#4f5257]"
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                ) : undefined
                }
              />
            ) : null}

            {!sectionCollapsed ? (
            <nav className="space-y-[2px] px-0" aria-label={section.label}>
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
                  item.href === "/pipeline" && item.label === "Opportunities";

                const active = discoverSearchId
                  ? pathname === "/discover" &&
                    currentDiscoverSearchId === discoverSearchId
                  : trackedSearchAliases.size > 0
                    ? pathname === "/opportunity-feed/alerts" &&
                      Boolean(currentTrackedSearchId) &&
                      trackedSearchAliases.has(currentTrackedSearchId)
                    : isPipelineOverview
                      ? pathname === "/pipeline" &&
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
                    {item.dividerBefore ? (
                      <div
                        aria-hidden="true"
                        className="my-2 h-px w-full bg-[#e5e5e5]"
                      />
                    ) : null}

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
                      <div className="mt-1 space-y-1">
                        {item.children.map((child) => {
                          const ChildIcon = child.icon;
                          const childTrackedSearchId = cleanId(
                            child.trackedSearchId,
                          );
                          const childPipelineId = cleanId(child.pipelineId);

                          const childActive = childTrackedSearchId
                            ? pathname === "/pipeline" &&
                              currentTrackedSearchId === childTrackedSearchId
                            : childPipelineId
                              ? pathname === "/pipeline" &&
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
                                "flex h-8 w-full items-center rounded-md pr-1.5 text-[12.5px] font-[430] transition-colors duration-100",
                                childActive
                                  ? "bg-[#f1f1f1] font-medium text-[#303236]"
                                  : "text-[#73767b] hover:bg-[#f5f5f5] hover:text-[#3f4247]",
                              ].join(" ")}
                            >
                              <span
                                className="flex h-8 w-8 shrink-0 items-center justify-center"
                                aria-hidden="true"
                              >
                                {ChildIcon ? (
                                  <ChildIcon
                                    className="h-[18px] w-[18px] shrink-0 text-[#777b81]"
                                    strokeWidth={1.7}
                                  />
                                ) : (
                                  <span className="h-[5px] w-[5px] shrink-0 rounded-full bg-[#a8a8a8]" />
                                )}
                              </span>

                              <span className="ml-1 min-w-0 flex-1 truncate">
                                {child.label}
                              </span>

                              {child.count ? (
                                <span className="flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#ececec] px-1 text-[10px] font-medium text-[#666a70]">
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

      <div className="shrink-0 border-t border-[#e4e4e7] px-2.5 py-2">
        <button
          type="button"
          onClick={() => {
            if (!roadmapOpen) {
              trackSidebarEvent(
                "Roadmap Viewed",
              );
            }

            setRoadmapOpen(true);
          }}
          aria-label="Roadmap and ideas"
          title={collapsed ? "Roadmap & ideas" : undefined}
          className={[
            "flex h-[34px] w-full items-center rounded-[8px] text-[14px] font-[450] text-[#52525b] transition-colors hover:bg-[#f4f4f5] hover:text-[#09090b]",
            collapsed ? "justify-start px-0" : "justify-start px-0",
            roadmapOpen ? "bg-[#f1f1f1] font-medium text-[#303236]" : "",
          ].join(" ")}
        >
          <span
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <Lightbulb
              className="h-[16px] w-[16px] shrink-0 text-[#52525b]"
              strokeWidth={1.8}
            />
          </span>
          {!collapsed ? (
            <span className="ml-[3px]">Roadmap & ideas</span>
          ) : null}
        </button>

        <button
          type="button"
          onClick={() => setSupportOpen((current) => !current)}
          aria-label="Help and support"
          aria-expanded={supportOpen}
          className={[
            "flex h-[34px] w-full items-center justify-start rounded-[8px] px-0 text-[14px] font-[450] text-[#52525b] transition-colors hover:bg-[#f4f4f5] hover:text-[#09090b]",
            supportOpen ? "bg-[#f1f1f1] font-medium text-[#303236]" : "",
          ].join(" ")}
        >
          <span
            className="flex h-[34px] w-[34px] shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <CircleHelp
              className="h-[16px] w-[16px] shrink-0 text-[#52525b]"
              strokeWidth={1.8}
            />
          </span>
          <span className="ml-[3px]">Help & support</span>
        </button>
      </div>

      <CustomerSupportWidget
        open={supportOpen}
        onOpenChange={setSupportOpen}
        hideLauncher
      />

      {/* Getting started — Chatbase-style dark progress card */}
      {!collapsed ? (
        <GettingStartedBox
          organisationId={organisationId}
          workspaceId={workspaceId}
          hrefFor={(path) => `/admin${path}`}
          refreshKey={pathname || ""}
        />
      ) : null}

      {/* Profile — bottom, Chatbase style (avatar + name + "…") */}
      <div
        ref={accountMenuRef}
        className="relative shrink-0 border-t border-[#e4e4e7] px-2 py-2"
      >
        <button
          type="button"
          onClick={() => {
            setWorkspaceMenuOpen(false);
            setAccountMenuOpen((previous) => !previous);
          }}
          aria-expanded={accountMenuOpen}
          aria-haspopup="menu"
          className="flex h-9 w-full min-w-0 items-center gap-2 rounded-lg px-1.5 text-left transition-colors hover:bg-[#f4f4f5]"
        >
          <span className="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full">
            {renderAvatar()}
          </span>
          <span className="min-w-0 flex-1 truncate text-[13.5px] font-medium text-[#3f3f46]">
            {profileName}
          </span>
          <MoreHorizontal
            className="h-4 w-4 shrink-0 text-[#71717a]"
            strokeWidth={1.7}
          />
        </button>

        <div
          role="menu"
          aria-label="Account menu"
          className="absolute bottom-[calc(100%-4px)] left-2 right-2 z-[100] overflow-hidden rounded-lg border border-[#e4e4e7] bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.12)]"
          style={{
            opacity: accountMenuOpen ? 1 : 0,
            transform: accountMenuOpen
              ? "translateY(0px) scale(1)"
              : "translateY(5px) scale(0.985)",
            transformOrigin: "bottom left",
            pointerEvents: accountMenuOpen ? "auto" : "none",
            transition: `opacity ${MENU_ANIM_MS}ms ${MENU_EASE}, transform ${MENU_ANIM_MS}ms ${MENU_EASE}`,
            willChange: "opacity, transform",
          }}
        >
          <div className="px-[8px] pb-[8px] pt-[7px]">
            <div className="truncate text-[13px] font-[600] leading-[17px] text-[#09090b]">
              {profileName}
            </div>
            <div className="mt-[1px] truncate text-[11px] leading-[15px] text-[#71717a]">
              {profileEmail}
            </div>
          </div>

          <div className="my-[3px] h-px bg-black/[0.07]" />

          <ProjectDropdownRow
            label="Account settings"
            href={
              isInternalAdmin
                ? "/admin/settings/account"
                : "/settings/account"
            }
            icon={Settings}
            onClick={() => setAccountMenuOpen(false)}
          />

          <a
            href="mailto:hello@bantico.com?subject=Bantico%20feedback"
            role="menuitem"
            onClick={() => setAccountMenuOpen(false)}
            className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-[#f5f5f5]"
          >
            <Comment className="h-5 w-5 shrink-0 text-[#6b6f76]" />
            <span className="min-w-0 flex-1">Send feedback</span>
          </a>

          <button
            type="button"
            role="menuitem"
            onClick={handleLogout}
            className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-[450] text-[#303236] transition-colors hover:bg-[#f5f5f5]"
          >
            <LogOut
              className="h-5 w-5 shrink-0 text-[#6b6f76]"
              strokeWidth={1.75}
            />
            <span className="min-w-0 flex-1">Log out</span>
          </button>
        </div>
      </div>

      <RoadmapPanel open={roadmapOpen} onClose={() => setRoadmapOpen(false)} />

      </aside>

      {relationshipCreateModalOpen ? (
        <div
          className="fixed inset-0 z-[150] flex items-center justify-center bg-white/18 backdrop-blur-[3px]  px-4"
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
            className="grid w-full max-w-[540px] -translate-y-[1px] rounded-[10px] border border-black/[0.06] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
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
                                Ã¢Å“â€œ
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
                  {creatingRelationshipList ? "CreatingÃ¢â‚¬Â¦" : "Create"}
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
    <div className="fixed left-0 right-0 top-0 z-[70] flex h-[48px] items-center justify-between border-b border-[#e5e5e5] bg-white px-3 md:hidden">
      <div className="flex items-center gap-2">
        <BanticoLogoMark />

        <span className="text-[13px] font-semibold text-[#303030]">
          Bantico
        </span>
      </div>

      <Link
        href="/discover"
        className="flex h-[28px] items-center gap-1.5 rounded-[6px] border border-[#d8d8d8] bg-white px-2.5 text-[12px] font-medium text-[#303030]"
      >
        <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
        Discover
      </Link>
    </div>
  );
}

type GettingStartedStep = {
  id: string;
  label: string;
  hint: string;
  href: string;
  done: boolean;
};

/*
 * Dark "Getting started" card (Chatbase style). It only tracks the channel
 * connections (LinkedIn, Reddit, X), using the same status checks as the
 * Integrations page. Everything else (website etc.) is set up during onboarding.
 */
function GettingStartedBox({
  organisationId,
  workspaceId,
  hrefFor,
  refreshKey,
}: {
  organisationId: string;
  workspaceId: string;
  hrefFor: (path: string) => string;
  refreshKey: string;
}) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [connected, setConnected] = useState({
    linkedin: false,
    reddit: false,
    x: false,
  });

  useEffect(() => {
    if (!organisationId || !workspaceId) return;
    let cancelled = false;

    const check = (name: string) =>
      httpsCallable<
        { organisationId: string; workspaceId: string },
        { connected?: boolean }
      >(functions, name)({ organisationId, workspaceId })
        .then((result) => result.data?.connected === true)
        .catch(() => false);

    void Promise.all([
      check("getLinkedInAccountConnection"),
      check("getMyZernioRedditConnection"),
      check("getMyZernioXConnection"),
    ]).then(([linkedin, reddit, x]) => {
      if (cancelled) return;
      setConnected({ linkedin, reddit, x });
      setLoaded(true);
    });

    return () => {
      cancelled = true;
    };
  }, [organisationId, workspaceId, refreshKey]);

  const steps: GettingStartedStep[] = [
    {
      id: "linkedin",
      label: "Connect LinkedIn",
      hint: "So we can reach out from your account",
      href: hrefFor("/integrations/linkedin"),
      done: connected.linkedin,
    },
    {
      id: "reddit",
      label: "Connect Reddit",
      hint: "Reach people already asking for help",
      href: hrefFor("/integrations/reddit"),
      done: connected.reddit,
    },
    {
      id: "x",
      label: "Connect X",
      hint: "Find buyers talking about your space",
      href: hrefFor("/integrations/x"),
      done: connected.x,
    },
  ];

  const completed = steps.filter((step) => step.done).length;
  if (!organisationId || !loaded || completed === steps.length) return null;

  return (
    <div className="shrink-0 px-2.5 pb-2 pt-1">
      <div className="overflow-hidden rounded-[10px] bg-[#18181b] text-white shadow-[0_1px_2px_rgba(0,0,0,0.12),0_4px_12px_rgba(0,0,0,0.10)]">
        {open ? (
          <div className="border-b border-white/10 px-1.5 py-1.5">
            {steps.map((step) => (
              <Link
                key={step.id}
                href={step.href}
                className="flex items-start gap-2.5 rounded-[7px] px-2 py-[7px] transition-colors hover:bg-white/[0.07]"
              >
                <span
                  className={[
                    "mt-[1px] flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full",
                    step.done
                      ? "bg-[#6DCC93] text-[#0b3b22]"
                      : "border border-white/30",
                  ].join(" ")}
                  aria-hidden="true"
                >
                  {step.done ? <Check className="h-[10px] w-[10px]" strokeWidth={3} /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className={[
                      "block text-[13px] font-medium leading-[17px]",
                      step.done ? "text-white/50 line-through decoration-white/30" : "text-white",
                    ].join(" ")}
                  >
                    {step.label}
                  </span>
                  {!step.done ? (
                    <span className="mt-[1px] block text-[11.5px] leading-[15px] text-white/50">
                      {step.hint}
                    </span>
                  ) : null}
                </span>
              </Link>
            ))}
          </div>
        ) : null}

        <button
          type="button"
          onClick={() => setOpen((current) => !current)}
          aria-expanded={open}
          className="block w-full px-3.5 pb-3.5 pt-3 text-left"
        >
          <span className="flex items-center justify-between gap-2">
            <span className="text-[14px] font-medium leading-[20px] text-white">
              Getting started
            </span>
            <ChevronDown
              className={[
                "h-[14px] w-[14px] text-white/50 transition-transform duration-150",
                open ? "" : "rotate-180",
              ].join(" ")}
              strokeWidth={2}
            />
          </span>
          <span className="mt-[2px] block text-[12px] leading-[16px] text-white/55">
            {completed} / {steps.length} completed
          </span>
          <span className="mt-3 flex gap-1" aria-hidden="true">
            {steps.map((step) => (
              <span
                key={step.id}
                className={[
                  "h-[4px] flex-1 rounded-full transition-colors duration-300",
                  step.done ? "bg-[#6DCC93]" : "bg-white/15",
                ].join(" ")}
              />
            ))}
          </span>
        </button>
      </div>
    </div>
  );
}

/* Pages only Bantico admins may open. */
const ADMIN_ONLY_PATH_PREFIXES = [
  "/admin/customer-bases",
  "/admin/dm-outreach",
  "/admin/campaigns",
];

export default function MainSidebar() {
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