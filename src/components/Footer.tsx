"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Settings,
  AlignHorizontalSpaceAround,
  ArrowLeft,
  Globe2,
  AlignHorizontalJustifyStart,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePathname, useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { app, db } from "@/lib/firebaseClient";
import { usePlatformChrome } from "@/app/(platform)/PlatformChromeContext";
import { useBanticoScope } from "@/app/(platform)/BanticoScopeProvider";

type WorkspaceRole = "owner" | "admin" | "member" | "client";
type AccessScope = "all_projects" | "specific_projects" | "";

type PresencePerson = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: WorkspaceRole;
  lastSeenMs: number;
  currentPage: string;
  currentPath: string;
  currentUrl: string;
  workspaceId: string;
  projectId: string;
};

type RosterPerson = {
  uid: string;
  email: string;
  displayName: string;
  photoURL: string;
  role: WorkspaceRole;
  aliases: string[];
  accessScope: AccessScope;
  projectIds: string[];
};

type VisiblePerson = RosterPerson & {
  lastSeenMs: number;
  currentPage: string;
  currentPath: string;
  currentUrl: string;
};

type CurrentMemberMatch = {
  id: string;
  data: Record<string, unknown>;
};

const ONLINE_WINDOW_MS = 2 * 60 * 1000;
const ONLINE_PING_MS = 25 * 1000;
const MAX_VISIBLE_PEOPLE = 3;
const AVATAR_SIZE = 32;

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

const PROJECT_STORAGE_KEYS = [
  "bantico:selectedProjectId",
  "selectedProjectId",
  "projectId",
  "activeProjectId",
  "currentProjectId",
];

function Badge({ children }: { children: React.ReactNode }) {
  return (
    <span className="absolute -right-0.5 -top-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[10px] font-semibold leading-none text-white ring-2 ring-[#1C1C1C]">
      {children}
    </span>
  );
}

function BoringProfileAvatar({
  variant,
  size = AVATAR_SIZE,
}: {
  variant: number;
  size?: number;
}) {
  const rawId = React.useId();
  const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, "");
  const maskId = `mask_${safeId}`;
  const filterId = `filter_${safeId}`;

  const selected = variant % 3;

  const variants = [
    {
      bg: "#4D96FF",
      firstFill: "#845EC2",
      firstTransform: "translate(-2 2) rotate(-226 40 40) scale(1.5)",
      secondFill: "#F9C80E",
      secondTransform: "translate(3 3) rotate(339 40 40) scale(1.5)",
    },
    {
      bg: "#845EC2",
      firstFill: "#F9C80E",
      firstTransform: "translate(0 0) rotate(-88 40 40) scale(1.2)",
      secondFill: "#F86624",
      secondTransform: "translate(4 -4) rotate(132 40 40) scale(1.2)",
    },
    {
      bg: "#4D96FF",
      firstFill: "#845EC2",
      firstTransform: "translate(-2 -2) rotate(-306 40 40) scale(1.5)",
      secondFill: "#F9C80E",
      secondTransform: "translate(3 -3) rotate(99 40 40) scale(1.5)",
    },
  ];

  const avatar = variants[selected];

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      role="img"
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      className="block h-full w-full"
    >
      <mask
        id={maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="80"
        height="80"
      >
        <rect width="80" height="80" rx="160" fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${maskId})`}>
        <rect width="80" height="80" fill={avatar.bg} />

        <path
          filter={`url(#${filterId})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={avatar.firstFill}
          transform={avatar.firstTransform}
        />

        <path
          filter={`url(#${filterId})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={avatar.secondFill}
          transform={avatar.secondTransform}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>

      <defs>
        <filter
          id={filterId}
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feFlood floodOpacity="0" result="BackgroundImageFix" />
          <feBlend
            in="SourceGraphic"
            in2="BackgroundImageFix"
            result="shape"
          />
          <feGaussianBlur stdDeviation="7" result="effect1_foregroundBlur" />
        </filter>
      </defs>
    </svg>
  );
}

function FooterShell({
  children,
  isExiting = false,
  hideShadow = false,
}: {
  children: React.ReactNode;
  isExiting?: boolean;
  hideShadow?: boolean;
}) {
  return (
    <div
      className="pointer-events-none fixed bottom-6 left-1/2 z-[999999] -translate-x-1/2"
      style={
        isExiting
          ? {
              opacity: 0,
              transition: "opacity 160ms cubic-bezier(0.55,0,1,0.45)",
              pointerEvents: "none",
            }
          : {
              opacity: 1,
              transition: "opacity 220ms cubic-bezier(0.22,1,0.36,1)",
            }
      }
    >
      <div
        className="pointer-events-auto relative flex items-center gap-2 rounded-full px-3 py-2 backdrop-blur-md"
        style={{
          background: "#fff",
          boxShadow: hideShadow
            ? "none"
            : "0 8px 30px rgba(17, 17, 17, 0.08), 0 2px 10px rgba(17, 17, 17, 0.05)",
        }}
      >
        {children}
      </div>
    </div>
  );
}

function GlobeFooter({
  onBack,
  onReopenGlobe,
  isExiting,
}: {
  onBack: () => void;
  onReopenGlobe: () => void;
  isExiting: boolean;
}) {
  return (
    <FooterShell isExiting={isExiting} hideShadow>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Go back"
        onClick={onBack}
        className="relative flex h-8 w-8 items-center justify-center rounded-full bg-transparent hover:bg-[#f6f6f6]"
      >
        <ArrowLeft className="h-5 w-5 text-[#000]" />
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label="Globe"
        aria-current="page"
        onClick={onReopenGlobe}
        className="relative flex h-8 w-8 items-center justify-center rounded-full bg-[#f6f6f6] hover:bg-[#f6f6f6]"
      >
        <Globe2 className="h-5 w-5 text-brand" />
      </Button>
    </FooterShell>
  );
}

function MainFooter({
  nav,
  pathname,
  scopeQuery,
}: {
  nav: ReadonlyArray<{
    href: string;
    Icon: React.ComponentType<{ className?: string }>;
    label: string;
    badge?: number;
  }>;
  pathname: string;
  scopeQuery: string;
}) {
  const router = useRouter();

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + "/");

  const buildHref = (href: string) => {
    if (!scopeQuery) return href;
    return `${href}?${scopeQuery}`;
  };

  return (
    <FooterShell>
      {nav.map(({ href, Icon, label, badge }) => {
        const active = isActive(href);

        return (
          <Button
            key={href}
            type="button"
            variant="ghost"
            size="icon"
            aria-label={label}
            aria-current={active ? "page" : undefined}
            onClick={() => router.push(buildHref(href))}
            className={[
              "relative flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-300",
              active
                ? "bg-[#f6f6f6] hover:bg-[#f6f6f6]"
                : "bg-transparent hover:bg-[#f6f6f6]",
            ].join(" ")}
          >
            <Icon
              className={[
                "size-5 transition-colors duration-300",
                active ? "text-[#000]" : "text-[#b7b7b7]",
              ].join(" ")}
            />

            {typeof badge === "number" && badge > 0 ? (
              <Badge>{badge > 9 ? "9+" : badge}</Badge>
            ) : null}
          </Button>
        );
      })}
    </FooterShell>
  );
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function uniqueStrings(values: string[]) {
  return Array.from(
    new Set(values.map((value) => value.trim()).filter(Boolean))
  );
}

function normalizeId(value: unknown) {
  return safeString(value).toLowerCase();
}

function normalizeRoleOrEmpty(value: unknown): WorkspaceRole | "" {
  const role = safeString(value).toLowerCase();

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "member") return "member";
  if (role === "client" || role === "read_only" || role === "readonly") {
    return "client";
  }

  return "";
}

function normalizeRole(value: unknown): WorkspaceRole {
  return normalizeRoleOrEmpty(value) || "member";
}

function normalizeAccessScope(value: unknown): AccessScope {
  const scope = safeString(value).toLowerCase();

  if (
    scope === "all" ||
    scope === "all_projects" ||
    scope === "all-projects" ||
    scope === "workspace" ||
    scope === "workspace_all"
  ) {
    return "all_projects";
  }

  if (
    scope === "specific" ||
    scope === "specific_projects" ||
    scope === "specific-projects" ||
    scope === "selected_projects" ||
    scope === "selected-projects" ||
    scope === "project" ||
    scope === "project_only"
  ) {
    return "specific_projects";
  }

  return "";
}

function isAgencyRole(role: WorkspaceRole) {
  return role === "owner" || role === "admin" || role === "member";
}

function roleRank(role: WorkspaceRole) {
  if (role === "owner") return 4;
  if (role === "admin") return 3;
  if (role === "member") return 2;
  return 1;
}

function isPersonOnline(person: VisiblePerson, now: number) {
  return person.lastSeenMs > 0 && now - person.lastSeenMs <= ONLINE_WINDOW_MS;
}

function getWorkspaceIdFromBrowser() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  return (
    params.get("workspaceId")?.trim() ||
    params.get("businessId")?.trim() ||
    params.get("ownerUidForReads")?.trim() ||
    params.get("ownerUid")?.trim() ||
    params.get("businessid")?.trim() ||
    params.get("owner")?.trim() ||
    window.localStorage.getItem("ownerUidForReads")?.trim() ||
    window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
    window.localStorage.getItem("workspaceId")?.trim() ||
    window.localStorage.getItem("businessId")?.trim() ||
    ""
  );
}

function getProjectIdFromBrowser() {
  if (typeof window === "undefined") return "";

  const params = new URLSearchParams(window.location.search);

  for (const key of PROJECT_PARAM_KEYS) {
    const value = params.get(key)?.trim();
    if (value) return value;
  }

  const workspaceId =
    params.get("workspaceId")?.trim() ||
    params.get("businessId")?.trim() ||
    window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
    window.localStorage.getItem("workspaceId")?.trim() ||
    window.localStorage.getItem("businessId")?.trim() ||
    "";

  if (workspaceId) {
    const scopedProject =
      window.localStorage.getItem(`bantico:${workspaceId}:selectedProjectId`) ||
      window.localStorage.getItem(`bantico:${workspaceId}:projectId`);

    if (scopedProject?.trim()) return scopedProject.trim();
  }

  for (const key of PROJECT_STORAGE_KEYS) {
    const value = window.localStorage.getItem(key)?.trim();
    if (value) return value;
  }

  return "";
}

function getWorkspaceIdFromRecord(value: unknown) {
  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;

  return (
    safeString(record.ownerUidForReads) ||
    safeString(record.ownerUid) ||
    safeString(record.workspaceId) ||
    safeString(record.businessId) ||
    safeString(record.selectedWorkspaceId) ||
    safeString(record.currentWorkspaceId) ||
    safeString(record.activeWorkspaceId)
  );
}

function getProjectIdFromRecord(value: unknown) {
  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;

  return (
    safeString(record.projectIdForReads) ||
    safeString(record.projectId) ||
    safeString(record.selectedProjectId) ||
    safeString(record.currentProjectId) ||
    safeString(record.activeProjectId) ||
    safeString(record.projectSlug)
  );
}

function getRoleFromRecord(value: unknown): WorkspaceRole | "" {
  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;

  return normalizeRoleOrEmpty(
    safeString(record.workspaceRole) ||
      safeString(record.role) ||
      safeString(record.currentRole)
  );
}

function collectProjectIdsFromValue(value: unknown): string[] {
  if (!value) return [];

  if (typeof value === "string") {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (typeof item === "string") return [item];

      if (item && typeof item === "object") {
        const record = item as Record<string, unknown>;

        return [
          safeString(record.projectId),
          safeString(record.id),
          safeString(record.slug),
          safeString(record.value),
        ].filter(Boolean);
      }

      return [];
    });
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;

    return [
      safeString(record.projectId),
      safeString(record.id),
      safeString(record.slug),
      safeString(record.value),
    ].filter(Boolean);
  }

  return [];
}

function getProjectIdsFromMemberData(data: Record<string, unknown>) {
  return uniqueStrings([
    ...collectProjectIdsFromValue(data.projectIds),
    ...collectProjectIdsFromValue(data.projects),
    ...collectProjectIdsFromValue(data.assignedProjectIds),
    ...collectProjectIdsFromValue(data.allowedProjectIds),
    ...collectProjectIdsFromValue(data.clientProjectIds),
    ...collectProjectIdsFromValue(data.projectAccess),
    safeString(data.projectId),
    safeString(data.defaultProjectId),
    safeString(data.currentProjectId),
    safeString(data.selectedProjectId),
    safeString(data.activeProjectId),
    safeString(data.projectSlug),
  ]);
}

function humanizeSlug(value: string) {
  return value
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean)
    .pop()
    ?.replace(/[-_]/g, " ")
    .replace(/\b\w/g, (char) => char.toUpperCase())
    .trim();
}

function getCurrentPageLabelFromPath(pathname: string) {
  const path = pathname.toLowerCase();

  if (path === "/dashboard" || path.startsWith("/dashboard/")) {
    if (path.includes("/inbox")) return "Inbox";
    if (path.includes("/pages")) return "Pages";
    if (path.includes("/referers") || path.includes("/referrers")) {
      return "Referrers";
    }
    if (path.includes("/locations")) return "Locations";
    if (path.includes("/countries")) return "Countries";
    if (path.includes("/devices")) return "Devices";

    return "Dashboard";
  }

  if (path === "/campaigns" || path.startsWith("/campaigns/")) {
    if (path.includes("/targeted")) return "Targeted campaign";
    return "Campaigns";
  }

  if (path === "/settings" || path.startsWith("/settings/")) {
    return "Settings";
  }

  if (
    path === "/globe" ||
    path.startsWith("/globe/") ||
    path.includes("live-globe")
  ) {
    return "Live globe";
  }

  return humanizeSlug(pathname) || "Bantico";
}

function getProfileLabel(user: VisiblePerson) {
  return (
    safeString(user.displayName) ||
    safeString(user.email?.split("@")[0]) ||
    "User"
  );
}

function OnlineAvatar({
  user,
  index,
  active,
}: {
  user: VisiblePerson;
  index: number;
  active: boolean;
}) {
  const label = getProfileLabel(user);
  const statusLabel = active ? "Online" : "Offline";
  const currentPage = safeString(user.currentPage);

  return (
    <span className="group relative flex h-8 w-8 items-center justify-center">
      <span className="pointer-events-none absolute right-full top-1/2 mr-3 flex min-w-[150px] -translate-y-1/2 translate-x-2 flex-col rounded-2xl bg-white px-3.5 py-2 text-left opacity-0 shadow-[0_14px_34px_rgba(17,17,17,0.12),0_4px_12px_rgba(17,17,17,0.06)] transition-all duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100">
        <span className="whitespace-nowrap text-xs font-semibold leading-4 text-zinc-950">
          {label}
        </span>
        <span className="mt-0.5 whitespace-nowrap text-[11px] font-medium leading-4 text-zinc-500">
          {statusLabel}
          {currentPage ? ` · ${currentPage}` : ""}
        </span>
      </span>

      <span
        className={[
          "flex h-8 w-8 items-center justify-center overflow-hidden rounded-full ring-2 ring-white shadow-sm transition-all duration-200 ease-out group-hover:-translate-x-1 group-hover:scale-[1.12] group-hover:shadow-[0_12px_26px_rgba(17,17,17,0.14)]",
          active ? "opacity-100" : "opacity-80",
        ].join(" ")}
      >
        {user.photoURL ? (
          <img
            src={user.photoURL}
            alt=""
            className="h-full w-full object-cover"
            referrerPolicy="no-referrer"
          />
        ) : (
          <BoringProfileAvatar variant={index} size={AVATAR_SIZE} />
        )}
      </span>

      <span
        className={[
          "absolute bottom-0 right-0 h-2 w-2 rounded-full ring-2 ring-white transition-transform duration-200 ease-out group-hover:scale-110",
          active ? "bg-[#35c759]" : "bg-[#d4d4d8]",
        ].join(" ")}
      />
    </span>
  );
}

function MorePeopleCircle({
  count,
  label,
}: {
  count: number;
  label: string;
}) {
  return (
    <span className="group relative flex h-8 w-8 items-center justify-center">
      <span className="pointer-events-none absolute right-full top-1/2 mr-3 -translate-y-1/2 translate-x-2 whitespace-nowrap rounded-full border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-900 opacity-0 shadow-[0_10px_30px_rgba(17,17,17,0.08)] transition-all duration-200 ease-out group-hover:translate-x-0 group-hover:opacity-100">
        {count} more {label}
      </span>

      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#f6f6f6] text-[10px] font-semibold text-zinc-700 ring-2 ring-white shadow-sm transition-all duration-200 ease-out group-hover:-translate-x-1 group-hover:scale-[1.1] group-hover:shadow-[0_12px_26px_rgba(17,17,17,0.12)]">
        +{count > 99 ? "99" : count}
      </span>
    </span>
  );
}

function parseOwnerRoster(workspaceId: string, data: Record<string, unknown>) {
  const email =
    safeString(data.ownerEmail) ||
    safeString(data.email) ||
    safeString(data.userEmail) ||
    safeString(data.createdByEmail);

  const displayName =
    safeString(data.ownerName) ||
    safeString(data.fullName) ||
    safeString(data.displayName) ||
    safeString(data.name) ||
    safeString(data.createdByName) ||
    safeString(email.split("@")[0]) ||
    "Owner";

  return {
    uid:
      safeString(data.ownerUid) ||
      safeString(data.createdBy) ||
      safeString(data.uid) ||
      workspaceId,
    displayName,
    email,
    photoURL: safeString(data.ownerPhotoURL) || safeString(data.photoURL),
    role: "owner",
    accessScope: "all_projects",
    projectIds: [],
    aliases: uniqueStrings([
      workspaceId,
      safeString(data.ownerUid),
      safeString(data.createdBy),
      safeString(data.uid),
      safeString(data.userId),
      email.toLowerCase(),
    ]),
  } satisfies RosterPerson;
}

function parseTeamRoster(memberId: string, data: Record<string, unknown>) {
  const uid =
    safeString(data.authUid) ||
    safeString(data.memberUid) ||
    safeString(data.uid) ||
    safeString(data.userId) ||
    memberId;

  const email = safeString(data.email);

  const displayName =
    safeString(data.fullName) ||
    safeString(data.name) ||
    safeString(data.displayName) ||
    safeString(email.split("@")[0]) ||
    "User";

  const role = normalizeRole(data.role);
  const projectIds = getProjectIdsFromMemberData(data);
  const accessScope =
    normalizeAccessScope(data.accessScope) ||
    normalizeAccessScope(data.projectAccessScope) ||
    normalizeAccessScope(data.scope) ||
    (projectIds.length > 0 ? "specific_projects" : "");

  return {
    uid,
    displayName,
    email,
    photoURL: safeString(data.photoURL) || safeString(data.avatarUrl),
    role,
    accessScope,
    projectIds,
    aliases: uniqueStrings([
      memberId,
      uid,
      safeString(data.authUid),
      safeString(data.memberUid),
      safeString(data.uid),
      safeString(data.userId),
      email.toLowerCase(),
    ]),
  } satisfies RosterPerson;
}

function parsePresence(presenceId: string, data: Record<string, unknown>) {
  const uid =
    safeString(data.authUid) ||
    safeString(data.memberUid) ||
    safeString(data.uid) ||
    presenceId;

  const email = safeString(data.email);

  return {
    uid,
    email,
    displayName: safeString(data.displayName) || safeString(email.split("@")[0]),
    photoURL: safeString(data.photoURL),
    role: normalizeRole(data.role),
    lastSeenMs: Number(data.lastSeenMs || 0),
    currentPage: safeString(data.currentPage),
    currentPath: safeString(data.currentPath),
    currentUrl: safeString(data.currentUrl),
    workspaceId:
      safeString(data.workspaceId) ||
      safeString(data.businessId) ||
      safeString(data.ownerUid),
    projectId:
      safeString(data.projectIdForReads) ||
      safeString(data.projectId) ||
      safeString(data.currentProjectId) ||
      safeString(data.selectedProjectId) ||
      safeString(data.activeProjectId),
  } satisfies PresencePerson;
}

function shouldIncludeTeamMember(data: Record<string, unknown>) {
  const status = safeString(data.status).toLowerCase();

  if (!status) return true;

  return (
    status === "active" ||
    status === "accepted" ||
    status === "joined" ||
    status === "enabled"
  );
}

function personKeys(person: { uid: string; email: string; aliases?: string[] }) {
  return uniqueStrings([
    safeString(person.uid),
    safeString(person.email).toLowerCase(),
    ...(person.aliases || []),
  ]).map((key) => key.toLowerCase());
}

function peopleMatch(
  a: { uid: string; email: string; aliases?: string[] },
  b: { uid: string; email: string; aliases?: string[] }
) {
  const aKeys = new Set(personKeys(a));
  return personKeys(b).some((key) => aKeys.has(key));
}

function personBelongsToProject(person: RosterPerson, projectId: string) {
  const selectedProjectId = normalizeId(projectId);

  if (!selectedProjectId) return true;
  if (person.role === "owner") return true;
  if (person.accessScope === "all_projects") return true;

  const allowedProjectIds = new Set(
    person.projectIds.map((id) => normalizeId(id)).filter(Boolean)
  );

  if (allowedProjectIds.size > 0) {
    return allowedProjectIds.has(selectedProjectId);
  }

  if (person.accessScope === "specific_projects") return false;

  return person.role === "admin" || person.role === "member";
}

function presenceBelongsToProject(presence: PresencePerson, projectId: string) {
  const selectedProjectId = normalizeId(projectId);

  if (!selectedProjectId) return true;

  return normalizeId(presence.projectId) === selectedProjectId;
}

function mergeRosterPerson(a: RosterPerson, b: RosterPerson): RosterPerson {
  const winner = roleRank(b.role) > roleRank(a.role) ? b : a;
  const fallback = winner === a ? b : a;

  return {
    uid: safeString(winner.uid) || safeString(fallback.uid),
    displayName:
      safeString(winner.displayName) || safeString(fallback.displayName),
    email: safeString(winner.email) || safeString(fallback.email),
    photoURL: safeString(winner.photoURL) || safeString(fallback.photoURL),
    role: winner.role,
    accessScope: winner.accessScope || fallback.accessScope,
    projectIds: uniqueStrings([
      ...(winner.projectIds || []),
      ...(fallback.projectIds || []),
    ]),
    aliases: uniqueStrings([
      ...(a.aliases || []),
      ...(b.aliases || []),
      safeString(a.uid),
      safeString(b.uid),
      safeString(a.email).toLowerCase(),
      safeString(b.email).toLowerCase(),
    ]),
  };
}

function dedupeRoster(people: RosterPerson[]) {
  const result: RosterPerson[] = [];

  for (const person of people) {
    const existingIndex = result.findIndex((existing) =>
      peopleMatch(existing, person)
    );

    if (existingIndex >= 0) {
      result[existingIndex] = mergeRosterPerson(result[existingIndex], person);
      continue;
    }

    result.push(person);
  }

  return result;
}

function mergeRosterWithPresence(
  person: RosterPerson,
  presencePeople: PresencePerson[]
): VisiblePerson {
  const presence = presencePeople.find((presencePerson) =>
    peopleMatch(person, {
      uid: presencePerson.uid,
      email: presencePerson.email,
      aliases: [presencePerson.uid, presencePerson.email],
    })
  );

  return {
    ...person,
    displayName:
      safeString(presence?.displayName) || safeString(person.displayName),
    email: safeString(presence?.email) || safeString(person.email),
    photoURL: safeString(presence?.photoURL) || safeString(person.photoURL),
    lastSeenMs: presence?.lastSeenMs || 0,
    currentPage: safeString(presence?.currentPage),
    currentPath: safeString(presence?.currentPath),
    currentUrl: safeString(presence?.currentUrl),
  };
}

function dedupeVisiblePeople(people: VisiblePerson[]) {
  const result: VisiblePerson[] = [];

  for (const person of people) {
    const existingIndex = result.findIndex((existing) =>
      peopleMatch(existing, person)
    );

    if (existingIndex < 0) {
      result.push(person);
      continue;
    }

    const existing = result[existingIndex];
    const winner =
      person.lastSeenMs > existing.lastSeenMs ||
      roleRank(person.role) > roleRank(existing.role)
        ? person
        : existing;

    const fallback = winner === person ? existing : person;

    result[existingIndex] = {
      ...winner,
      displayName:
        safeString(winner.displayName) || safeString(fallback.displayName),
      email: safeString(winner.email) || safeString(fallback.email),
      photoURL: safeString(winner.photoURL) || safeString(fallback.photoURL),
      projectIds: uniqueStrings([
        ...(winner.projectIds || []),
        ...(fallback.projectIds || []),
      ]),
      aliases: uniqueStrings([
        ...(winner.aliases || []),
        ...(fallback.aliases || []),
        safeString(winner.uid),
        safeString(fallback.uid),
        safeString(winner.email).toLowerCase(),
        safeString(fallback.email).toLowerCase(),
      ]),
    };
  }

  return result;
}

function matchesCurrentUser(
  data: Record<string, unknown>,
  memberId: string,
  user: User
) {
  const currentUid = safeString(user.uid);
  const currentEmail = safeString(user.email).toLowerCase();

  const memberUid =
    safeString(data.authUid) ||
    safeString(data.memberUid) ||
    safeString(data.uid) ||
    safeString(data.userId) ||
    memberId;

  const memberEmail = safeString(data.email).toLowerCase();

  return Boolean(
    (currentUid && memberUid && currentUid === memberUid) ||
      (currentEmail && memberEmail && currentEmail === memberEmail)
  );
}

function buildScopeQueryFromScope(scope: Record<string, unknown> | null) {
  const owner =
    safeString(scope?.ownerUidForReads) ||
    safeString(scope?.ownerUid) ||
    safeString(scope?.businessId) ||
    safeString(scope?.workspaceId);

  const workspace = safeString(scope?.workspaceId) || owner;
  const business = safeString(scope?.businessId) || owner;

  const project =
    safeString(scope?.projectIdForReads) ||
    safeString(scope?.projectId) ||
    safeString(scope?.selectedProjectId) ||
    safeString(scope?.currentProjectId) ||
    safeString(scope?.activeProjectId);

  const params = new URLSearchParams();

  if (owner) {
    params.set("workspaceId", workspace || owner);
    params.set("businessId", business || owner);
    params.set("ownerUid", owner);
    params.set("ownerUidForReads", owner);
  }

  if (project) {
    params.set("projectId", project);
    params.set("projectIdForReads", project);
  }

  return params.toString();
}

function OnlinePeopleVerticalDock() {
  const platformChrome = usePlatformChrome() as Record<string, unknown> | null;
  const banticoScope = useBanticoScope() as Record<string, unknown>;
  const currentPathname = usePathname() ?? "";

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [browserWorkspaceId, setBrowserWorkspaceId] = useState("");
  const [browserProjectId, setBrowserProjectId] = useState("");
  const [currentRole, setCurrentRole] = useState<WorkspaceRole>("client");
  const [currentTeamMemberDocId, setCurrentTeamMemberDocId] = useState("");
  const [ownerRoster, setOwnerRoster] = useState<RosterPerson | null>(null);
  const [teamRoster, setTeamRoster] = useState<RosterPerson[]>([]);
  const [presencePeople, setPresencePeople] = useState<PresencePerson[]>([]);
  const [presencePageOverride, setPresencePageOverride] = useState("");
  const [now, setNow] = useState(() => Date.now());
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  const scopeWorkspaceId = getWorkspaceIdFromRecord(banticoScope);
  const chromeWorkspaceId = getWorkspaceIdFromRecord(platformChrome);

  const workspaceId =
    scopeWorkspaceId || chromeWorkspaceId || browserWorkspaceId;

  const scopeProjectId = getProjectIdFromRecord(banticoScope);
  const chromeProjectId = getProjectIdFromRecord(platformChrome);

  const currentProjectId = scopeProjectId || chromeProjectId || browserProjectId;

  const chromeRole = getRoleFromRecord(platformChrome);
  const scopeRole = getRoleFromRecord(banticoScope);

  const currentPageLabel =
    safeString(presencePageOverride) ||
    getCurrentPageLabelFromPath(currentPathname);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    const update = () => {
      setBrowserWorkspaceId(getWorkspaceIdFromBrowser());
      setBrowserProjectId(getProjectIdFromBrowser());
    };

    update();

    window.addEventListener("popstate", update);
    window.addEventListener("storage", update);
    window.addEventListener("bantico:scope-changed", update);
    window.addEventListener("bantico:project-changed", update);
    window.addEventListener("bantico:selected-project-change", update);
    window.addEventListener("bantico:selectedProjectChanged", update);

    return () => {
      window.removeEventListener("popstate", update);
      window.removeEventListener("storage", update);
      window.removeEventListener("bantico:scope-changed", update);
      window.removeEventListener("bantico:project-changed", update);
      window.removeEventListener("bantico:selected-project-change", update);
      window.removeEventListener("bantico:selectedProjectChanged", update);
    };
  }, []);

  useEffect(() => {
    setPresencePageOverride("");
  }, [currentPathname, currentProjectId]);

  useEffect(() => {
    const onPresencePage = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, unknown>>).detail;

      if (!detail || typeof detail !== "object") return;

      const nextLabel =
        safeString(detail.label) ||
        safeString(detail.currentPage) ||
        safeString(detail.component) ||
        safeString(detail.title);

      if (nextLabel) {
        setPresencePageOverride(nextLabel);
      }
    };

    window.addEventListener("bantico:presence-page", onPresencePage);

    return () => {
      window.removeEventListener("bantico:presence-page", onPresencePage);
    };
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 10_000);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!workspaceId) {
      setOwnerRoster(null);
      return;
    }

    const ownerRef = doc(db, "businesses", workspaceId);

    const unsub = onSnapshot(
      ownerRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setOwnerRoster(null);
          return;
        }

        const data = snapshot.data() as Record<string, unknown>;
        setOwnerRoster(parseOwnerRoster(workspaceId, data));
      },
      (error) => {
        console.warn("[Footer presence] owner read failed", error);
        setOwnerRoster(null);
      }
    );

    return () => unsub();
  }, [workspaceId]);

  useEffect(() => {
    if (!workspaceId) {
      setTeamRoster([]);
      setCurrentRole(scopeRole || chromeRole || "client");
      setCurrentTeamMemberDocId("");
      return;
    }

    const teamRef = collection(db, "businesses", workspaceId, "TeamMembers");

    const unsub = onSnapshot(
      teamRef,
      (snapshot) => {
        const nextRoster: RosterPerson[] = [];
        let matchedCurrentMember: CurrentMemberMatch | null = null;

        for (const memberDoc of snapshot.docs) {
          const data = memberDoc.data() as Record<string, unknown>;

          if (!shouldIncludeTeamMember(data)) continue;

          nextRoster.push(parseTeamRoster(memberDoc.id, data));

          if (
            currentUser &&
            matchesCurrentUser(data, memberDoc.id, currentUser)
          ) {
            matchedCurrentMember = {
              id: memberDoc.id,
              data,
            };
          }
        }

        setTeamRoster(nextRoster);

        if (currentUser?.uid && currentUser.uid === workspaceId) {
          setCurrentRole("owner");
          setCurrentTeamMemberDocId("");
          return;
        }

        if (matchedCurrentMember !== null) {
          const matchedRole = normalizeRole(matchedCurrentMember.data.role);
          setCurrentRole(matchedRole);
          setCurrentTeamMemberDocId(matchedCurrentMember.id);
          return;
        }

        setCurrentRole(scopeRole || chromeRole || "client");
        setCurrentTeamMemberDocId("");
      },
      (error) => {
        console.warn("[Footer presence] TeamMembers read failed", error);
        setTeamRoster([]);

        if (currentUser?.uid && currentUser.uid === workspaceId) {
          setCurrentRole("owner");
          setCurrentTeamMemberDocId("");
          return;
        }

        setCurrentRole(scopeRole || chromeRole || "client");
        setCurrentTeamMemberDocId("");
      }
    );

    return () => unsub();
  }, [workspaceId, currentUser, chromeRole, scopeRole]);

  useEffect(() => {
    if (!workspaceId) {
      setPresencePeople([]);
      return;
    }

    const presenceRef = collection(db, "businesses", workspaceId, "OnlineUsers");

    const unsub = onSnapshot(
      presenceRef,
      (snapshot) => {
        const next = snapshot.docs.map((presenceDoc) => {
          const data = presenceDoc.data() as Record<string, unknown>;
          return parsePresence(presenceDoc.id, data);
        });

        setPresencePeople(next);
      },
      (error) => {
        console.warn("[Footer presence] OnlineUsers read failed", error);
        setPresencePeople([]);
      }
    );

    return () => unsub();
  }, [workspaceId]);

  useEffect(() => {
    if (!currentUser?.uid || !workspaceId) return;

    const presenceRef = doc(
      db,
      "businesses",
      workspaceId,
      "OnlineUsers",
      currentUser.uid
    );

    const writePresence = () => {
      const nowMs = Date.now();

      const displayName =
        safeString(currentUser.displayName) ||
        safeString(currentUser.email?.split("@")[0]) ||
        "User";

      const currentUrl =
        typeof window === "undefined" ? currentPathname : window.location.href;

      void setDoc(
        presenceRef,
        {
          uid: currentUser.uid,
          authUid: currentUser.uid,
          memberUid: currentUser.uid,

          workspaceId,
          businessId: workspaceId,
          ownerUid: workspaceId,

          projectId: currentProjectId || "",
          projectIdForReads: currentProjectId || "",
          currentProjectId: currentProjectId || "",
          selectedProjectId: currentProjectId || "",

          role: currentRole,
          displayName,
          email: currentUser.email || "",
          photoURL: currentUser.photoURL || "",
          online: true,
          lastSeenMs: nowMs,
          lastSeenAt: serverTimestamp(),
          currentPage: currentPageLabel,
          currentPath: currentPathname,
          currentUrl,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ).catch((error) => {
        console.warn("[Footer presence] OnlineUsers write failed", error);
      });

      if (currentTeamMemberDocId) {
        const teamPresenceRef = doc(
          db,
          "businesses",
          workspaceId,
          "TeamMembers",
          currentTeamMemberDocId
        );

        void setDoc(
          teamPresenceRef,
          {
            lastSeenMs: nowMs,
            lastSeenAt: serverTimestamp(),
            currentPage: currentPageLabel,
            currentPath: currentPathname,
            currentUrl,
            currentProjectId: currentProjectId || "",
            selectedProjectId: currentProjectId || "",
            presence: {
              online: true,
              lastSeenMs: nowMs,
              currentPage: currentPageLabel,
              currentPath: currentPathname,
              currentUrl,
              projectId: currentProjectId || "",
              projectIdForReads: currentProjectId || "",
              updatedAt: serverTimestamp(),
            },
            presenceUpdatedAt: serverTimestamp(),
          },
          { merge: true }
        ).catch(() => {});
      }
    };

    writePresence();

    const interval = window.setInterval(writePresence, ONLINE_PING_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") writePresence();
    };

    window.addEventListener("focus", writePresence);
    document.addEventListener("visibilitychange", onVisibilityChange);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener("focus", writePresence);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [
    currentUser,
    workspaceId,
    currentProjectId,
    currentRole,
    currentPathname,
    currentPageLabel,
    currentTeamMemberDocId,
  ]);

  const rosterForCurrentProject = useMemo(() => {
    const ownerAndTeam = dedupeRoster([
      ...(ownerRoster ? [ownerRoster] : []),
      ...teamRoster,
    ]);

    return ownerAndTeam.filter((person) =>
      personBelongsToProject(person, currentProjectId)
    );
  }, [ownerRoster, teamRoster, currentProjectId]);

  const rosterForCurrentUser = useMemo(() => {
    const currentIdentity = {
      uid: currentUser?.uid || "",
      email: currentUser?.email || "",
      aliases: [currentUser?.uid || "", currentUser?.email || ""],
    };

    return rosterForCurrentProject
      .filter((person) => !peopleMatch(person, currentIdentity))
      .filter((person) => {
        if (currentRole === "client") return isAgencyRole(person.role);
        return person.role === "client";
      });
  }, [
    rosterForCurrentProject,
    currentUser?.uid,
    currentUser?.email,
    currentRole,
  ]);

  const projectPresencePeople = useMemo(() => {
    return presencePeople.filter((person) =>
      presenceBelongsToProject(person, currentProjectId)
    );
  }, [presencePeople, currentProjectId]);

  const visiblePeople = useMemo(() => {
    return dedupeVisiblePeople(
      rosterForCurrentUser.map((person) =>
        mergeRosterWithPresence(person, projectPresencePeople)
      )
    ).sort((a, b) => {
      const aOnline = isPersonOnline(a, now);
      const bOnline = isPersonOnline(b, now);

      if (aOnline !== bOnline) return bOnline ? 1 : -1;
      if (a.lastSeenMs !== b.lastSeenMs) return b.lastSeenMs - a.lastSeenMs;

      return getProfileLabel(a).localeCompare(getProfileLabel(b));
    });
  }, [rosterForCurrentUser, projectPresencePeople, now]);

  const visibleLimited = visiblePeople.slice(0, MAX_VISIBLE_PEOPLE);
  const extraCount = Math.max(visiblePeople.length - visibleLimited.length, 0);
  const dockLabelPlural = currentRole === "client" ? "team members" : "clients";

  if (!workspaceId || visiblePeople.length === 0) {
    return null;
  }

  return (
    <div
      key={`${workspaceId}:${currentProjectId || "no-project"}`}
      className="pointer-events-none fixed right-6 top-1/2 z-[60] hidden -translate-y-1/2 md:block"
      aria-label={`Visible ${dockLabelPlural}`}
    >
      <div
        className="pointer-events-auto flex flex-col items-center rounded-[999px] bg-white px-1.5 py-2 shadow-[0_14px_34px_rgba(17,17,17,0.11),0_4px_12px_rgba(17,17,17,0.05)]"
        style={{ gap: 0 }}
      >
        {visibleLimited.map((person, index) => {
          const active = isPersonOnline(person, now);

          return (
            <span
              key={person.uid || person.email || index}
              className="relative -mt-2 block first:mt-0"
              style={{ zIndex: hoveredIndex === index ? 80 : 40 - index }}
              onMouseEnter={() => setHoveredIndex(index)}
              onMouseLeave={() => setHoveredIndex(null)}
            >
              <OnlineAvatar user={person} index={index} active={active} />
            </span>
          );
        })}

        {extraCount > 0 ? (
          <span
            className="relative -mt-2 block"
            style={{
              zIndex:
                hoveredIndex === MAX_VISIBLE_PEOPLE + 1
                  ? 80
                  : 40 - (MAX_VISIBLE_PEOPLE + 1),
            }}
            onMouseEnter={() => setHoveredIndex(MAX_VISIBLE_PEOPLE + 1)}
            onMouseLeave={() => setHoveredIndex(null)}
          >
            <MorePeopleCircle count={extraCount} label={dockLabelPlural} />
          </span>
        ) : null}
      </div>
    </div>
  );
}

export default function Footer() {
  const router = useRouter();
  const pathname = usePathname() ?? "";
  const banticoScope = useBanticoScope() as Record<string, unknown>;

  const [isFooterExiting, setIsFooterExiting] = useState(false);
  const [isGlobeOpen, setIsGlobeOpen] = useState(false);
  const exitTimerRef = useRef<number | null>(null);

  const scopeQuery = useMemo(
    () => buildScopeQueryFromScope(banticoScope),
    [banticoScope]
  );

  useEffect(() => {
    const clearExitTimer = () => {
      if (exitTimerRef.current) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };

    const onGlobeOpen = () => {
      clearExitTimer();
      setIsFooterExiting(false);
      setIsGlobeOpen(true);
    };

    const onGlobeClose = () => {
      clearExitTimer();
      setIsFooterExiting(false);
      setIsGlobeOpen(false);
    };

    const onGlobeExit = () => {
      clearExitTimer();
      setIsFooterExiting(true);

      exitTimerRef.current = window.setTimeout(() => {
        setIsFooterExiting(false);
        setIsGlobeOpen(false);
        exitTimerRef.current = null;
      }, 260);
    };

    window.addEventListener("globe:open", onGlobeOpen);
    window.addEventListener("globe:close", onGlobeClose);
    window.addEventListener("globe:exit", onGlobeExit);

    return () => {
      clearExitTimer();
      window.removeEventListener("globe:open", onGlobeOpen);
      window.removeEventListener("globe:close", onGlobeClose);
      window.removeEventListener("globe:exit", onGlobeExit);
    };
  }, []);

  if (
    pathname === "/dashboard/Inbox" ||
    pathname.startsWith("/dashboard/Inbox/")
  ) {
    return null;
  }

  const normalizedPath = pathname.toLowerCase();

  const isGlobePath =
    normalizedPath === "/globe" ||
    normalizedPath.startsWith("/globe/") ||
    normalizedPath.includes("live-globe");

  const showGlobeFooter = isGlobeOpen || isGlobePath;

  const nav = [
    {
      href: "/dashboard",
      Icon: AlignHorizontalSpaceAround,
      label: "Overview",
      badge: undefined,
    },
    {
      href: "/campaigns",
      Icon: AlignHorizontalJustifyStart,
      label: "Campaigns",
      badge: undefined,
    },
    {
      href: "/settings",
      Icon: Settings,
      label: "Settings",
      badge: undefined,
    },
  ] as const;

  const handleReopenGlobe = () => {
    window.dispatchEvent(new Event("globe:open"));
  };

  const handleGoBack = () => {
    if (showGlobeFooter) {
      window.dispatchEvent(new Event("globe:exit"));
      return;
    }

    if (typeof window !== "undefined" && window.history.length > 1) {
      router.back();
      return;
    }

    router.push(scopeQuery ? `/dashboard?${scopeQuery}` : "/dashboard");
  };

  if (showGlobeFooter) {
    return (
      <>
        <GlobeFooter
          onBack={handleGoBack}
          onReopenGlobe={handleReopenGlobe}
          isExiting={isFooterExiting}
        />
        <OnlinePeopleVerticalDock />
      </>
    );
  }

  return (
    <>
      <MainFooter nav={nav} pathname={pathname} scopeQuery={scopeQuery} />
      <OnlinePeopleVerticalDock />
    </>
  );
}