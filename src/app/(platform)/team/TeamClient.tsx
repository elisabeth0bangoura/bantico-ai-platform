"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  ListFilter,
  LockKeyhole,
  Plus,
  Search,
  ShieldCheck,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  onSnapshot,
  query as firestoreQuery,
  where,
  type DocumentData,
} from "firebase/firestore";
import { useSearchParams } from "next/navigation";

import { auth, db } from "@/lib/firebaseClient";
import { useBanticoBilling } from "@/app/(platform)/BanticoBillingProvider";
import BillingUpgradeModal, {
  type CurrentBillingState,
} from "@/app/(platform)/settings/BillingUpgradeModal";
import DeleteTeamMemberButton from "./DeleteTeamMemberButton";

type FirestoreTimestampLike = {
  toDate?: () => Date;
  seconds?: number;
  nanoseconds?: number;
};

type TeamRole = "admin" | "member" | "client";
type TeamStatus = "pending" | "active";
type AccessScope = "all_projects" | "specific_projects";
type StatusFilter = "all" | "pending" | "active";
type WorkspaceRole = "owner" | "admin" | "member" | "client";
type MembershipSource = "owner" | "user_membership" | "team_member";

type BillingFeatureForInvite = "teamSeats" | "clientViewers";
type BillingLimitValue = number | "unlimited" | "custom";

type ProjectRow = {
  id: string;
  name: string;
  domain: string;
};

type TeamRow = {
  id: string;
  memberUid?: string;
  fullName: string;
  email: string;
  role: TeamRole;
  status: TeamStatus;
  accessScope: AccessScope;
  projectIds: string[];
  inviteUrl?: string;
  createdMs: number;
  timeAgo: string;
};

type WorkspaceMembership = {
  id: string;
  businessId: string;
  ownerUid: string;
  role: WorkspaceRole;
  status: string;
  accessScope: AccessScope;
  projectIds: string[];
  defaultProjectId: string;
  fullName?: string;
  name?: string;
  email?: string;
  source: MembershipSource;
};

const ROLE_OPTIONS: Array<{ value: TeamRole; label: string }> = [
  { value: "admin", label: "Admin" },
  { value: "member", label: "Member" },
  { value: "client", label: "Client / Read-only" },
];

const AVATAR_BASE_COLORS = [
  "#4D96FF",
  "#845EC2",
  "#F9C80E",
  "#F86624",
  "#FFD93D",
  "#6BCB77",
  "#43BCCD",
  "#EA3546",
  "#FF6B6B",
  "#00C2A8",
  "#C34A36",
  "#181925",
] as const;

const AVATAR_ACCENT_COLORS = [
  "#845EC2",
  "#F9C80E",
  "#F86624",
  "#FFD93D",
  "#6BCB77",
  "#4D96FF",
  "#43BCCD",
  "#EA3546",
  "#FF6B6B",
  "#00C2A8",
  "#C34A36",
  "#181925",
] as const;

const SEND_TEAM_INVITE_EMAIL_URL =
  process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_SEND_TEAM_INVITE_EMAIL_URL ||
  process.env.NEXT_PUBLIC_SEND_TEAM_INVITE_EMAIL_URL ||
  "";

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeEmail(value: unknown) {
  return safeString(value).toLowerCase();
}

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanId(record.workspaceId) ||
      cleanId(record.businessId) ||
      cleanId(record.ownerUid) ||
      cleanId(record.projectId) ||
      cleanId(record.selectedProjectId) ||
      cleanId(record.currentProjectId) ||
      cleanId(record.activeProjectId) ||
      cleanId(record.id) ||
      cleanId(record.slug) ||
      cleanId(record.projectSlug)
    );
  }

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function avatarHash(value: string) {
  let hash = 2166136261;

  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  return hash >>> 0;
}

function pickAvatarColor(
  seed: string,
  colors: readonly string[],
  salt: string,
  blocked: string[] = []
) {
  if (colors.length === 0) return "#181925";

  let index = avatarHash(`${seed}:${salt}`) % colors.length;
  let guard = 0;

  while (blocked.includes(colors[index]) && guard < colors.length + 2) {
    index = (index + 1) % colors.length;
    guard += 1;
  }

  return colors[index];
}

function toMillis(
  value?: FirestoreTimestampLike | Date | string | number | null
): number {
  if (!value) return 0;

  if (value instanceof Date) return value.getTime();

  if (typeof value === "string" || typeof value === "number") {
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (typeof value === "object") {
    if (typeof value.toDate === "function") {
      const date = value.toDate();
      return date instanceof Date ? date.getTime() : 0;
    }

    if (typeof value.seconds === "number") {
      return value.seconds * 1000;
    }
  }

  return 0;
}

function formatRelativeShort(ms: number): string {
  if (!ms) return "—";

  const diff = Date.now() - ms;
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;

  if (diff < minute) return "now";
  if (diff < hour) return `${Math.max(1, Math.floor(diff / minute))}m`;
  if (diff < day) return `${Math.max(1, Math.floor(diff / hour))}h`;
  return `${Math.max(1, Math.floor(diff / day))}d`;
}

function createInviteToken() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function getRoleLabel(role: TeamRole) {
  if (role === "admin") return "Admin";
  if (role === "client") return "Client";
  return "Member";
}

function getRoleDropdownLabel(role: TeamRole) {
  return ROLE_OPTIONS.find((option) => option.value === role)?.label || "Member";
}

function getRoleDescription(role: TeamRole) {
  if (role === "admin") {
    return "Can manage team, settings, campaigns, and projects.";
  }

  if (role === "client") {
    return "Read-only access for selected reports and projects.";
  }

  return "Can create and manage campaigns, links, mentions, and attribution.";
}

function normalizeRole(value: unknown): WorkspaceRole {
  if (value === "owner") return "owner";
  if (value === "admin") return "admin";
  if (value === "client" || value === "read_only") return "client";
  return "member";
}

function normalizeTeamRole(value: unknown): TeamRole {
  if (value === "admin") return "admin";
  if (value === "client" || value === "read_only") return "client";
  return "member";
}

function normalizeStatus(value: unknown): TeamStatus {
  if (value === "active") return "active";
  return "pending";
}

function normalizeAccessScope(value: unknown): AccessScope {
  if (value === "specific_projects") return "specific_projects";
  return "all_projects";
}

function isActiveMembershipStatus(value: unknown) {
  const status = safeString(value || "active").toLowerCase();

  return status !== "inactive" && status !== "deleted" && status !== "removed";
}

function getWorkspaceIdFromSearch(searchParamString: string) {
  const params = new URLSearchParams(searchParamString);

  return (
    cleanId(params.get("workspaceId")) ||
    cleanId(params.get("businessId")) ||
    cleanId(params.get("ownerUid")) ||
    cleanId(params.get("workspace")) ||
    cleanId(params.get("activeWorkspaceId")) ||
    cleanId(params.get("selectedWorkspaceId")) ||
    cleanId(params.get("currentWorkspaceId")) ||
    ""
  );
}

function getProjectIdFromSearch(searchParamString: string) {
  const params = new URLSearchParams(searchParamString);

  return (
    cleanId(params.get("projectId")) ||
    cleanId(params.get("project")) ||
    cleanId(params.get("pid")) ||
    cleanId(params.get("project_id")) ||
    cleanId(params.get("activeProjectId")) ||
    cleanId(params.get("selectedProjectId")) ||
    cleanId(params.get("currentProjectId")) ||
    cleanId(params.get("projectSlug")) ||
    ""
  );
}

function makeOwnerMembershipFromBusinessDoc({
  uid,
  data,
}: {
  uid: string;
  data: DocumentData;
}): WorkspaceMembership {
  const projectIds = Array.isArray(data.projectIds)
    ? data.projectIds.map(String).filter(Boolean)
    : [];

  const defaultProjectId =
    cleanId(data.currentProjectId) ||
    cleanId(data.lastConnectedProjectId) ||
    cleanId(data.lastStripeProjectId) ||
    cleanId(data.lastStripeSyncProjectId) ||
    cleanId(data.onboarding?.currentProjectId) ||
    projectIds[0] ||
    "";

  return {
    id: uid,
    businessId: uid,
    ownerUid: uid,
    role: "owner",
    status: safeString(data.status || "active"),
    accessScope: "all_projects",
    projectIds: [],
    defaultProjectId,
    fullName: cleanId(data.ownerName || data.fullName || data.name),
    name: cleanId(data.ownerName || data.name),
    email: normalizeEmail(data.ownerEmail || data.email),
    source: "owner",
  };
}

function makeMembershipFromData({
  id,
  data,
  fallbackWorkspaceId,
  source,
}: {
  id: string;
  data: DocumentData;
  fallbackWorkspaceId: string;
  source: MembershipSource;
}): WorkspaceMembership | null {
  if (!isActiveMembershipStatus(data.status)) return null;

  const businessId = cleanId(
    data.businessId || data.ownerUid || fallbackWorkspaceId
  );
  const ownerUid = cleanId(
    data.ownerUid || data.businessId || fallbackWorkspaceId
  );

  if (!businessId) return null;

  const projectIds = Array.isArray(data.projectIds)
    ? data.projectIds.map(String).filter(Boolean)
    : [];

  return {
    id: cleanId(id || businessId),
    businessId,
    ownerUid: ownerUid || businessId,
    role: normalizeRole(data.role),
    status: safeString(data.status || "active"),
    accessScope: normalizeAccessScope(data.accessScope),
    projectIds,
    defaultProjectId:
      cleanId(data.defaultProjectId) ||
      cleanId(data.currentProjectId) ||
      cleanId(data.lastConnectedProjectId) ||
      cleanId(data.lastStripeProjectId) ||
      cleanId(data.projectId) ||
      projectIds[0] ||
      "",
    fullName: cleanId(data.fullName),
    name: cleanId(data.name),
    email: normalizeEmail(data.email || data.invitedEmail),
    source,
  };
}

function membershipPriority(source: MembershipSource) {
  if (source === "owner") return 4;
  if (source === "team_member") return 3;
  return 2;
}

function dedupeMemberships(memberships: WorkspaceMembership[]) {
  const map = new Map<string, WorkspaceMembership>();

  memberships.forEach((membership) => {
    if (!membership.businessId) return;
    if (!isActiveMembershipStatus(membership.status)) return;

    const existing = map.get(membership.businessId);

    if (!existing) {
      map.set(membership.businessId, membership);
      return;
    }

    if (
      membershipPriority(membership.source) >
      membershipPriority(existing.source)
    ) {
      map.set(membership.businessId, membership);
    }
  });

  return Array.from(map.values());
}

function getActiveWorkspaceMembership(
  memberships: WorkspaceMembership[],
  workspaceId: string
) {
  if (!workspaceId) return null;

  return (
    memberships.find((membership) => {
      return (
        membership.businessId === workspaceId ||
        membership.ownerUid === workspaceId ||
        membership.id === workspaceId
      );
    }) || null
  );
}

function chooseMembershipFromFirebase({
  ownerMembership,
  memberships,
  urlWorkspaceId,
  urlProjectId,
}: {
  ownerMembership: WorkspaceMembership | null;
  memberships: WorkspaceMembership[];
  urlWorkspaceId: string;
  urlProjectId: string;
}) {
  if (ownerMembership) return ownerMembership;

  const urlWorkspaceMembership = getActiveWorkspaceMembership(
    memberships,
    urlWorkspaceId
  );

  if (urlWorkspaceMembership) return urlWorkspaceMembership;

  if (urlProjectId) {
    const projectMembership = memberships.find((membership) => {
      if (membership.accessScope === "specific_projects") {
        return membership.projectIds.includes(urlProjectId);
      }

      return (
        membership.defaultProjectId === urlProjectId ||
        membership.projectIds.includes(urlProjectId)
      );
    });

    if (projectMembership) return projectMembership;
  }

  return memberships[0] || null;
}

function getProjectIdFromDoc(projectDocId: string, data: DocumentData) {
  return cleanId(data.projectId || data.id || projectDocId) || projectDocId;
}

function getProjectDomain(data: DocumentData) {
  return safeString(data.domain || data.domainHost || data.websiteUrl);
}

function getProjectName(projectId: string, data: DocumentData) {
  return (
    safeString(data.name || data.projectName) ||
    safeString(data.domain || data.domainHost || data.websiteUrl) ||
    projectId
  );
}

function projectIsActive(data: DocumentData) {
  const status = safeString(data.status).toLowerCase();

  return !(
    data.active === false ||
    data.archived === true ||
    data.deleted === true ||
    status === "archived" ||
    status === "deleted"
  );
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

  const cleanOwnerUid = cleanId(ownerUid);
  const cleanOwnerEmail = normalizeEmail(ownerEmail);

  const recordIds = [
    docId,
    data.uid,
    data.memberUid,
    data.userId,
    data.authUid,
    data.acceptedBy,
  ]
    .map(cleanId)
    .filter(Boolean);

  const recordEmails = [data.email, data.invitedEmail, data.ownerEmail]
    .map(normalizeEmail)
    .filter(Boolean);

  if (cleanOwnerUid && recordIds.includes(cleanOwnerUid)) return true;
  if (cleanOwnerEmail && recordEmails.includes(cleanOwnerEmail)) return true;

  return false;
}

function getInviteFeatureForRole(role: TeamRole): BillingFeatureForInvite {
  return role === "client" ? "clientViewers" : "teamSeats";
}

function formatLimitValue(value: unknown) {
  if (value === "unlimited") return "unlimited";
  if (value === "custom") return "custom";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "included" : "not included";
  return "—";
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

function countTeamRowsForFeature(
  rows: TeamRow[],
  feature: BillingFeatureForInvite,
  options: { includeOwnerSeat?: boolean } = {}
) {
  const keys = new Set<string>();

  if (feature === "teamSeats" && options.includeOwnerSeat) {
    keys.add("__workspace_owner__");
  }

  rows.forEach((row) => {
    const matchesFeature =
      feature === "clientViewers"
        ? row.role === "client"
        : row.role !== "client";

    if (!matchesFeature) return;

    const status = row.status;
    if (status !== "active" && status !== "pending") return;

    keys.add(row.email || row.id);
  });

  return keys.size;
}

function MiniSegment({
  active,
  onClick,
  children,
  groupId,
}: {
  active?: boolean;
  onClick?: () => void;
  children: React.ReactNode;
  groupId: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "relative z-10 flex h-[30px] min-w-[30px] items-center justify-center rounded-full px-2 text-[13px]",
        active
          ? "text-[var(--fg-4)]"
          : "text-[var(--fg-2)] transition-colors hover:text-[var(--fg-4)]",
      ].join(" ")}
    >
      {active ? (
        <motion.span
          layoutId={`team-segment-pill-${groupId}`}
          className="absolute inset-0 rounded-full bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
          transition={{
            type: "spring",
            stiffness: 420,
            damping: 34,
            mass: 0.7,
          }}
        />
      ) : null}

      <span className="relative z-10 flex items-center justify-center">
        {children}
      </span>
    </button>
  );
}

function BoringAvatar({ name, size = 22 }: { name: string; size?: number }) {
  const reactId = React.useId();

  const ids = useMemo(() => {
    const cleanReactId = reactId.replace(/[^a-zA-Z0-9_-]/g, "");
    return {
      maskId: `team-boring-avatar-mask-${cleanReactId}`,
      filterId: `team-boring-avatar-filter-${cleanReactId}`,
    };
  }, [reactId]);

  const avatar = useMemo(() => {
    const seed = String(name || "Team member");

    const base = pickAvatarColor(seed, AVATAR_BASE_COLORS, "base");
    const accentOne = pickAvatarColor(seed, AVATAR_ACCENT_COLORS, "accent-one", [
      base,
    ]);
    const accentTwo = pickAvatarColor(seed, AVATAR_ACCENT_COLORS, "accent-two", [
      base,
      accentOne,
    ]);

    const hashA = avatarHash(`${seed}:shape-a`);
    const hashB = avatarHash(`${seed}:shape-b`);

    const translateOneX = (hashA % 13) - 6;
    const translateOneY = (Math.floor(hashA / 13) % 13) - 6;
    const translateTwoX = (hashB % 13) - 6;
    const translateTwoY = (Math.floor(hashB / 13) % 13) - 6;

    const rotateOne = (hashA % 720) - 360;
    const rotateTwo = (hashB % 720) - 360;

    const scaleOptions = [1.3, 1.4, 1.5];
    const scaleOne = scaleOptions[hashA % scaleOptions.length];
    const scaleTwo = scaleOptions[hashB % scaleOptions.length];

    return {
      base,
      accentOne,
      accentTwo,
      transformOne: `translate(${translateOneX} ${translateOneY}) rotate(${rotateOne} 40 40) scale(${scaleOne})`,
      transformTwo: `translate(${translateTwoX} ${translateTwoY}) rotate(${rotateTwo} 40 40) scale(${scaleTwo})`,
    };
  }, [name]);

  return (
    <svg
      viewBox="0 0 80 80"
      fill="none"
      role="img"
      aria-label={`${name || "Team member"} avatar`}
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      className="block shrink-0 rounded-full"
    >
      <mask
        id={ids.maskId}
        maskUnits="userSpaceOnUse"
        x="0"
        y="0"
        width="80"
        height="80"
      >
        <rect width="80" height="80" rx="160" fill="#FFFFFF" />
      </mask>

      <g mask={`url(#${ids.maskId})`}>
        <rect width="80" height="80" fill={avatar.base} />

        <path
          filter={`url(#${ids.filterId})`}
          d="M32.414 59.35L50.376 70.5H72.5v-71H33.728L26.5 13.381l19.057 27.08L32.414 59.35z"
          fill={avatar.accentOne}
          transform={avatar.transformOne}
        />

        <path
          filter={`url(#${ids.filterId})`}
          d="M22.216 24L0 46.75l14.108 38.129L78 86l-3.081-59.276-22.378 4.005 12.972 20.186-23.35 27.395L22.215 24z"
          fill={avatar.accentTwo}
          transform={avatar.transformTwo}
          style={{ mixBlendMode: "overlay" }}
        />
      </g>

      <defs>
        <filter
          id={ids.filterId}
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

function AvatarMark({ name, status }: { name: string; status: TeamStatus }) {
  return (
    <div className="relative flex h-[22px] w-[22px] shrink-0 items-center justify-center overflow-visible rounded-full shadow-[0_0_0_1px_rgba(0,0,0,0.06)]">
      <div className="h-[22px] w-[22px] overflow-hidden rounded-full">
        <BoringAvatar name={name || "Team member"} size={22} />
      </div>

      <span
        className={[
          "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border border-white",
          status === "active" ? "bg-[#33C758]" : "bg-[#B3B3B3]",
        ].join(" ")}
      />
    </div>
  );
}

function RoleBadge({ role }: { role: TeamRole }) {
  const Icon =
    role === "admin" ? ShieldCheck : role === "client" ? LockKeyhole : UserRound;

  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-[var(--fg-4-10)] bg-white pl-1.5 pr-2.5 text-xs text-[var(--fg-4)]">
      <span className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--fg-2)]">
        <Icon size={11} strokeWidth={2.2} />
      </span>
      <span className="truncate">{getRoleLabel(role)}</span>
    </span>
  );
}

function StatusBadge({ status }: { status: TeamStatus }) {
  const Icon = status === "active" ? BadgeCheck : Clock3;

  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-[var(--fg-4-10)] bg-white pl-1.5 pr-2.5 text-xs text-[var(--fg-4)]">
      <span className="flex h-4 w-4 items-center justify-center rounded-full text-[var(--fg-2)]">
        <Icon size={11} strokeWidth={2.2} />
      </span>
      <span className="truncate">
        {status === "active" ? "Active" : "Pending"}
      </span>
    </span>
  );
}

function AccessBadge({
  accessScope,
  projectIds,
  projectNameById,
}: {
  accessScope: AccessScope;
  projectIds: string[];
  projectNameById: Map<string, string>;
}) {
  const label =
    accessScope === "all_projects"
      ? "All projects"
      : projectIds.length === 0
        ? "No projects"
        : projectIds.length === 1
          ? projectNameById.get(projectIds[0]) || "1 project"
          : `${projectIds.length} projects`;

  return (
    <span className="inline-flex h-6 max-w-full items-center gap-1.5 rounded-full border border-[var(--fg-4-10)] bg-white pl-2.5 pr-2.5 text-xs text-[var(--fg-4)]">
      <span className="truncate">{label}</span>
    </span>
  );
}

function TeamMembersPageContent() {
  const searchParams = useSearchParams();
  const searchParamString = searchParams.toString();
  const billing = useBanticoBilling();

  const settingsHref = useMemo(() => {
    const params = new URLSearchParams(searchParamString);
    params.delete("section");

    const query = params.toString();
    return query ? `/settings?${query}` : "/settings";
  }, [searchParamString]);

  const filterMenuRef = useRef<HTMLDivElement | null>(null);
  const fullNameInputRef = useRef<HTMLInputElement | null>(null);
  const roleMenuRef = useRef<HTMLDivElement | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [ownerChecked, setOwnerChecked] = useState(false);

  const [ownerMembership, setOwnerMembership] =
    useState<WorkspaceMembership | null>(null);
  const [workspaceOwnerEmail, setWorkspaceOwnerEmail] = useState("");

  const [userMemberships, setUserMemberships] = useState<WorkspaceMembership[]>(
    []
  );
  const [directTeamMemberships, setDirectTeamMemberships] = useState<
    WorkspaceMembership[]
  >([]);
  const [groupTeamMemberships, setGroupTeamMemberships] = useState<
    WorkspaceMembership[]
  >([]);

  const [, setActiveWorkspaceId] = useState("");
  const [activeProjectId, setActiveProjectId] = useState("");

  const [rows, setRows] = useState<TeamRow[]>([]);
  const [projects, setProjects] = useState<ProjectRow[]>([]);

  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [isFilterMenuOpen, setIsFilterMenuOpen] = useState(false);

  const [inviteOpen, setInviteOpen] = useState(false);
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<TeamRole>("member");
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);
  const [accessScope, setAccessScope] = useState<AccessScope>("all_projects");
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteError, setInviteError] = useState("");
  const [createdInviteUrl, setCreatedInviteUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [upgradeModalOpen, setUpgradeModalOpen] = useState(false);
  const [upgradeFeature, setUpgradeFeature] =
    useState<BillingFeatureForInvite>("teamSeats");

  const urlWorkspaceId = useMemo(
    () => getWorkspaceIdFromSearch(searchParamString),
    [searchParamString]
  );

  const urlProjectId = useMemo(
    () => getProjectIdFromSearch(searchParamString),
    [searchParamString]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setOwnerMembership(null);
      setOwnerChecked(true);
      return;
    }

    setOwnerChecked(false);

    const unsubscribe = onSnapshot(
      doc(db, "businesses", user.uid),
      (snap) => {
        if (!snap.exists()) {
          setOwnerMembership(null);
          setOwnerChecked(true);
          return;
        }

        setOwnerMembership(
          makeOwnerMembershipFromBusinessDoc({
            uid: user.uid,
            data: snap.data() as DocumentData,
          })
        );
        setOwnerChecked(true);
      },
      (error) => {
        console.error("Failed to read owner workspace:", error);
        setOwnerMembership(null);
        setOwnerChecked(true);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid) {
      setUserMemberships([]);
      return;
    }

    const unsubscribe = onSnapshot(
      collection(db, "users", user.uid, "WorkspaceMemberships"),
      (snap) => {
        const nextMemberships = snap.docs
          .map((membershipDoc) =>
            makeMembershipFromData({
              id: membershipDoc.id,
              fallbackWorkspaceId: membershipDoc.id,
              source: "user_membership",
              data: membershipDoc.data() as DocumentData,
            })
          )
          .filter(Boolean) as WorkspaceMembership[];

        setUserMemberships(nextMemberships);
      },
      (error) => {
        console.error("Failed to fetch workspace memberships:", error);
        setUserMemberships([]);
      }
    );

    return () => unsubscribe();
  }, [user?.uid]);

  useEffect(() => {
    if (!user?.uid || !urlWorkspaceId) {
      setDirectTeamMemberships([]);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, "businesses", urlWorkspaceId, "TeamMembers", user.uid),
      (snap) => {
        if (!snap.exists()) {
          setDirectTeamMemberships([]);
          return;
        }

        const membership = makeMembershipFromData({
          id: urlWorkspaceId,
          fallbackWorkspaceId: urlWorkspaceId,
          source: "team_member",
          data: snap.data() as DocumentData,
        });

        setDirectTeamMemberships(membership ? [membership] : []);
      },
      (error) => {
        console.error("Failed to fetch direct team membership:", error);
        setDirectTeamMemberships([]);
      }
    );

    return () => unsubscribe();
  }, [user?.uid, urlWorkspaceId]);

  useEffect(() => {
    if (!user?.uid) {
      setGroupTeamMemberships([]);
      return;
    }

    const cache = new Map<string, WorkspaceMembership>();
    const unsubs: Array<() => void> = [];

    function saveMembershipFromDoc(teamMemberDoc: {
      id: string;
      ref: { parent: { parent: { id: string } | null } };
      data: () => DocumentData;
    }) {
      const workspaceId = teamMemberDoc.ref.parent.parent?.id || "";
      if (!workspaceId) return;

      const membership = makeMembershipFromData({
        id: workspaceId,
        fallbackWorkspaceId: workspaceId,
        source: "team_member",
        data: teamMemberDoc.data(),
      });

      if (!membership) return;

      cache.set(`${workspaceId}:${teamMemberDoc.id}`, membership);
    }

    const uidQuery = firestoreQuery(
      collectionGroup(db, "TeamMembers"),
      where("uid", "==", user.uid)
    );

    unsubs.push(
      onSnapshot(
        uidQuery,
        (snap) => {
          Array.from(cache.keys()).forEach((key) => {
            if (key.endsWith(`:${user.uid}`)) cache.delete(key);
          });

          snap.docs.forEach(saveMembershipFromDoc);
          setGroupTeamMemberships(Array.from(cache.values()));
        },
        (error) => {
          console.error("Failed to fetch team memberships by uid:", error);
        }
      )
    );

    const memberUidQuery = firestoreQuery(
      collectionGroup(db, "TeamMembers"),
      where("memberUid", "==", user.uid)
    );

    unsubs.push(
      onSnapshot(
        memberUidQuery,
        (snap) => {
          snap.docs.forEach(saveMembershipFromDoc);
          setGroupTeamMemberships(Array.from(cache.values()));
        },
        (error) => {
          console.error("Failed to fetch team memberships by memberUid:", error);
        }
      )
    );

    const cleanEmail = normalizeEmail(user.email);

    if (cleanEmail) {
      const emailQuery = firestoreQuery(
        collectionGroup(db, "TeamMembers"),
        where("email", "==", cleanEmail)
      );

      unsubs.push(
        onSnapshot(
          emailQuery,
          (snap) => {
            snap.docs.forEach(saveMembershipFromDoc);
            setGroupTeamMemberships(Array.from(cache.values()));
          },
          (error) => {
            console.error("Failed to fetch team memberships by email:", error);
          }
        )
      );
    }

    return () => {
      unsubs.forEach((unsubscribe) => unsubscribe());
    };
  }, [user?.uid, user?.email]);

  const memberships = useMemo(() => {
    return dedupeMemberships([
      ...(ownerMembership ? [ownerMembership] : []),
      ...userMemberships,
      ...directTeamMemberships,
      ...groupTeamMemberships,
    ]);
  }, [
    ownerMembership,
    userMemberships,
    directTeamMemberships,
    groupTeamMemberships,
  ]);

  const activeMembership = useMemo(() => {
    return chooseMembershipFromFirebase({
      ownerMembership,
      memberships,
      urlWorkspaceId,
      urlProjectId,
    });
  }, [ownerMembership, memberships, urlWorkspaceId, urlProjectId]);

  useEffect(() => {
    if (!authReady || !ownerChecked) return;

    setActiveWorkspaceId(activeMembership?.businessId || "");
  }, [authReady, ownerChecked, activeMembership?.businessId]);

  const workspaceIdForReads = activeMembership?.businessId || "";
  const workspaceRole: WorkspaceRole = activeMembership?.role || "client";
  const canManageTeam = workspaceRole === "owner" || workspaceRole === "admin";

  useEffect(() => {
    if (!workspaceIdForReads) {
      setWorkspaceOwnerEmail("");
      return;
    }

    const unsubscribe = onSnapshot(
      doc(db, "businesses", workspaceIdForReads),
      (snap) => {
        const data = snap.exists() ? (snap.data() as DocumentData) : null;

        setWorkspaceOwnerEmail(
          normalizeEmail(data?.ownerEmail || data?.email || ownerMembership?.email)
        );
      },
      (error) => {
        console.error("Failed to read workspace owner email:", error);
        setWorkspaceOwnerEmail(normalizeEmail(ownerMembership?.email));
      }
    );

    return () => unsubscribe();
  }, [workspaceIdForReads, ownerMembership?.email]);

  useEffect(() => {
    if (!workspaceIdForReads) {
      setProjects([]);
      return;
    }

    const unsubscribe = onSnapshot(
      collection(db, "businesses", workspaceIdForReads, "Projects"),
      (snap) => {
        const allowedSet = new Set(activeMembership?.projectIds || []);

        const nextProjects = snap.docs
          .map((projectDoc) => {
            const data = projectDoc.data() as DocumentData;

            if (!projectIsActive(data)) return null;

            const projectId = getProjectIdFromDoc(projectDoc.id, data);

            if (
              activeMembership?.accessScope === "specific_projects" &&
              workspaceRole !== "owner" &&
              !allowedSet.has(projectId) &&
              !allowedSet.has(projectDoc.id)
            ) {
              return null;
            }

            return {
              id: projectId,
              name: getProjectName(projectId, data),
              domain: getProjectDomain(data),
            } satisfies ProjectRow;
          })
          .filter(Boolean) as ProjectRow[];

        setProjects(nextProjects);
      },
      (error) => {
        console.error("Failed to fetch projects:", error);
        setProjects([]);
      }
    );

    return () => unsubscribe();
  }, [
    workspaceIdForReads,
    activeMembership?.accessScope,
    activeMembership?.projectIds,
    workspaceRole,
  ]);

  useEffect(() => {
    if (!workspaceIdForReads || !activeMembership) {
      setActiveProjectId("");
      return;
    }

    const allowedProjectIds = new Set(projects.map((project) => project.id));

    const urlAllowed = urlProjectId && allowedProjectIds.has(urlProjectId);
    const defaultAllowed =
      activeMembership.defaultProjectId &&
      allowedProjectIds.has(activeMembership.defaultProjectId);

    const specificAllowed =
      activeMembership.projectIds.find((projectId) =>
        allowedProjectIds.has(projectId)
      ) || "";

    const nextProjectId =
      (urlAllowed ? urlProjectId : "") ||
      (defaultAllowed ? activeMembership.defaultProjectId : "") ||
      specificAllowed ||
      projects[0]?.id ||
      "";

    setActiveProjectId(nextProjectId);
  }, [workspaceIdForReads, activeMembership, projects, urlProjectId]);

  useEffect(() => {
    if (!workspaceIdForReads || !canManageTeam) {
      setRows([]);
      return;
    }

    const ownerUidForRows = cleanId(
      activeMembership?.ownerUid || workspaceIdForReads
    );

    const ownerEmailForRows = normalizeEmail(
      workspaceOwnerEmail ||
        ownerMembership?.email ||
        (workspaceRole === "owner" ? user?.email : "")
    );

    const unsubMembers = onSnapshot(
      collection(db, "businesses", workspaceIdForReads, "TeamMembers"),
      (snap) => {
        const memberRows: TeamRow[] = snap.docs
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
            const createdMs =
              toMillis(data.joinedAt as FirestoreTimestampLike) ||
              toMillis(data.createdAt as FirestoreTimestampLike) ||
              toMillis(data.updatedAt as FirestoreTimestampLike);

            const email = normalizeEmail(data.email || data.invitedEmail);
            const fullName =
              safeString(data.fullName || data.name) || email || memberDoc.id;

            return {
              id: memberDoc.id,
              memberUid:
                cleanId(
                  data.uid ||
                    data.memberUid ||
                    data.userId ||
                    data.authUid ||
                    data.acceptedBy
                ) || memberDoc.id,
              fullName,
              email,
              role: normalizeTeamRole(data.role),
              status: "active",
              accessScope: normalizeAccessScope(data.accessScope),
              projectIds: Array.isArray(data.projectIds)
                ? data.projectIds.map(String)
                : [],
              createdMs,
              timeAgo: formatRelativeShort(createdMs),
            };
          });

        setRows((current) => {
          const pendingRows = current.filter((row) => row.status === "pending");
          return [...memberRows, ...pendingRows].sort(
            (a, b) => b.createdMs - a.createdMs
          );
        });
      },
      (error) => {
        console.error("Failed to fetch team members:", error);
      }
    );

    const unsubInvites = onSnapshot(
      collection(db, "businesses", workspaceIdForReads, "TeamInvites"),
      (snap) => {
        const inviteRows: TeamRow[] = snap.docs
          .map((inviteDoc) => {
            const data = inviteDoc.data() as DocumentData;
            const status = normalizeStatus(data.status);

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

            const createdMs =
              toMillis(data.createdAt as FirestoreTimestampLike) ||
              toMillis(data.updatedAt as FirestoreTimestampLike) ||
              toMillis(data.invitedAt as FirestoreTimestampLike);

            const email = normalizeEmail(data.email || data.invitedEmail);
            const fullName =
              safeString(data.fullName || data.name) || email || inviteDoc.id;

            return {
              id: inviteDoc.id,
              memberUid: cleanId(data.uid || data.memberUid || data.userId),
              fullName,
              email,
              role: normalizeTeamRole(data.role),
              status: "pending",
              accessScope: normalizeAccessScope(data.accessScope),
              projectIds: Array.isArray(data.projectIds)
                ? data.projectIds.map(String)
                : [],
              inviteUrl: safeString(data.inviteUrl),
              createdMs,
              timeAgo: formatRelativeShort(createdMs),
            } satisfies TeamRow;
          })
          .filter(Boolean) as TeamRow[];

        setRows((current) => {
          const activeRows = current.filter((row) => row.status === "active");
          return [...activeRows, ...inviteRows].sort(
            (a, b) => b.createdMs - a.createdMs
          );
        });
      },
      (error) => {
        console.error("Failed to fetch team invites:", error);
      }
    );

    return () => {
      unsubMembers();
      unsubInvites();
    };
  }, [
    workspaceIdForReads,
    canManageTeam,
    activeMembership?.ownerUid,
    ownerMembership?.email,
    workspaceOwnerEmail,
    workspaceRole,
    user?.email,
  ]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node;

      if (filterMenuRef.current && !filterMenuRef.current.contains(target)) {
        setIsFilterMenuOpen(false);
      }

      if (roleMenuRef.current && !roleMenuRef.current.contains(target)) {
        setRoleMenuOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsFilterMenuOpen(false);
        setRoleMenuOpen(false);
        setInviteOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleEscape as EventListener);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleEscape as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!inviteOpen) return;

    const id = window.setTimeout(() => {
      fullNameInputRef.current?.focus();
    }, 80);

    return () => window.clearTimeout(id);
  }, [inviteOpen]);

  const projectNameById = useMemo(() => {
    return new Map(projects.map((project) => [project.id, project.name]));
  }, [projects]);

  const filteredRows = useMemo(() => {
    const q = query.trim().toLowerCase();

    return rows.filter((row) => {
      const matchesQuery =
        !q ||
        row.fullName.toLowerCase().includes(q) ||
        row.email.toLowerCase().includes(q) ||
        getRoleLabel(row.role).toLowerCase().includes(q) ||
        row.status.toLowerCase().includes(q);

      const matchesStatus =
        statusFilter === "all" ? true : row.status === statusFilter;

      return matchesQuery && matchesStatus;
    });
  }, [query, rows, statusFilter]);

  const teamSeatCount = useMemo(
    () =>
      countTeamRowsForFeature(rows, "teamSeats", {
        includeOwnerSeat: true,
      }),
    [rows]
  );

  const clientViewerCount = useMemo(
    () => countTeamRowsForFeature(rows, "clientViewers"),
    [rows]
  );

  const teamSeatLimit = billing.getLimit("teamSeats") as BillingLimitValue;
  const clientViewerLimit = billing.getLimit("clientViewers") as BillingLimitValue;

  const canInviteTeamSeat =
    canManageTeam &&
    !billing.loading &&
    billing.canUse("teamSeats", teamSeatCount);

  const canOpenInviteFromPlus = canInviteTeamSeat;

  const selectedInviteFeature = getInviteFeatureForRole(role);
  const selectedInviteUsage =
    selectedInviteFeature === "clientViewers" ? clientViewerCount : teamSeatCount;

  const selectedInviteAllowed =
    !billing.loading &&
    billing.canUse(selectedInviteFeature, selectedInviteUsage);

  const selectedInviteUpgradeMessage = billing.getUpgradeMessage(
    selectedInviteFeature,
    selectedInviteUsage
  );

  const billingUsageLabel = useMemo(() => {
    if (billing.loading) return "checking plan limits";

    const teamLimitLabel = formatLimitValue(teamSeatLimit);
    const clientLimitLabel = formatLimitValue(clientViewerLimit);

    const teamLabel =
      teamLimitLabel === "unlimited" || teamLimitLabel === "custom"
        ? `${teamLimitLabel} team seats`
        : `${teamSeatCount}/${teamLimitLabel} team seats`;

    const clientLabel =
      clientLimitLabel === "unlimited" || clientLimitLabel === "custom"
        ? `${clientLimitLabel} client viewers`
        : `${clientViewerCount}/${clientLimitLabel} client viewers`;

    return `${billing.planName} · ${teamLabel} · ${clientLabel}`;
  }, [
    billing.loading,
    billing.planName,
    teamSeatLimit,
    clientViewerLimit,
    teamSeatCount,
    clientViewerCount,
  ]);

  const billingModalState = useMemo<CurrentBillingState>(() => {
    const billingRecord = billing as unknown as Record<string, unknown>;

    const modalUsage =
      upgradeFeature === "clientViewers" ? clientViewerCount : teamSeatCount;

    const modalLimit =
      upgradeFeature === "clientViewers" ? clientViewerLimit : teamSeatLimit;

    const modalMessage = billing.getUpgradeMessage(upgradeFeature, modalUsage);

    const planName =
      readBillingString(billingRecord, ["planName", "name", "tierName"], "") ||
      "Starter";

    const planKey =
      readBillingString(billingRecord, ["planKey", "key", "tier", "plan"], "") ||
      planName;

    const status =
      readBillingString(
        billingRecord,
        ["status", "subscriptionStatus", "state"],
        ""
      ) || "active";

    const billingCycle = readBillingString(
      billingRecord,
      ["billingCycle", "cycle", "interval"],
      "monthly"
    );

    const monthlyUsd = readBillingNumber(billingRecord, [
      "monthlyUsd",
      "monthlyPrice",
      "priceMonthly",
      "price",
    ]);

    const yearlyMonthlyUsd = readBillingNumber(billingRecord, [
      "yearlyMonthlyUsd",
      "yearlyMonthlyPrice",
      "annualMonthlyUsd",
    ]);

    return {
      loading: Boolean(billing.loading),
      planKey,
      planName,
      statusLabel: status.replace(/_/g, " "),
      status,
      billingCycle,
      monthlyUsd,
      yearlyMonthlyUsd,
      eventsUsed: modalUsage,
      eventLimit: billingLimitToNumber(modalLimit),
      periodLine: modalMessage || "Upgrade to add more seats.",
      projectLabel:
        upgradeFeature === "clientViewers" ? "Client viewers" : "Team seats",
      cancelAtPeriodEnd: false,
    };
  }, [
    billing,
    upgradeFeature,
    teamSeatCount,
    clientViewerCount,
    teamSeatLimit,
    clientViewerLimit,
  ]);

  function openUpgradeModalFromTeamPage(
    feature: BillingFeatureForInvite = "teamSeats"
  ) {
    setUpgradeFeature(feature);
    setRoleMenuOpen(false);
    setInviteOpen(false);

    window.setTimeout(() => {
      setUpgradeModalOpen(true);
    }, 80);
  }

  function openInviteModal() {
    if (!canManageTeam) return;
    if (billing.loading) return;

    const freshCanInviteTeamSeat = billing.canUse("teamSeats", teamSeatCount);

    if (!freshCanInviteTeamSeat) {
      setRole("member");
      openUpgradeModalFromTeamPage("teamSeats");
      return;
    }

    setInviteOpen(true);
    setFullName("");
    setEmail("");
    setRole("member");
    setRoleMenuOpen(false);
    setAccessScope("all_projects");
    setSelectedProjectIds(activeProjectId ? [activeProjectId] : []);
    setInviteError("");
    setCreatedInviteUrl("");
    setCopied(false);
  }

  function closeInviteModal() {
    if (creatingInvite) return;
    setRoleMenuOpen(false);
    setInviteOpen(false);
  }

  function handleRoleChange(nextRole: TeamRole) {
    setRole(nextRole);
    setRoleMenuOpen(false);
    setInviteError("");

    if (nextRole === "client") {
      setAccessScope("specific_projects");
    }

    if (nextRole !== "client" && accessScope === "specific_projects") {
      setSelectedProjectIds([]);
    }
  }

  function toggleProject(projectId: string) {
    setSelectedProjectIds((current) => {
      if (current.includes(projectId)) {
        return current.filter((id) => id !== projectId);
      }

      return [...current, projectId];
    });
  }

  async function copyInviteLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  async function handleCreateInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!user?.uid || !workspaceIdForReads || !canManageTeam || creatingInvite) {
      return;
    }

    if (billing.loading) {
      setInviteError("Checking your plan limits. Try again in a moment.");
      return;
    }

    const inviteFeature = getInviteFeatureForRole(role);
    const inviteUsage =
      inviteFeature === "clientViewers" ? clientViewerCount : teamSeatCount;

    if (!billing.canUse(inviteFeature, inviteUsage)) {
      const message = billing.getUpgradeMessage(inviteFeature, inviteUsage);
      setInviteError(message);
      openUpgradeModalFromTeamPage(inviteFeature);
      return;
    }

    if (!SEND_TEAM_INVITE_EMAIL_URL) {
      setInviteError("Invite email function URL is missing.");
      return;
    }

    const cleanName = fullName.trim();
    const cleanEmail = normalizeEmail(email);
    const inviteProjectIds =
      accessScope === "all_projects" ? [] : selectedProjectIds;

    if (!cleanName) {
      setInviteError("Full name is required.");
      return;
    }

    if (!cleanEmail) {
      setInviteError("Email is required.");
      return;
    }

    if (!isValidEmail(cleanEmail)) {
      setInviteError("Enter a valid email address.");
      return;
    }

    if (accessScope === "specific_projects" && inviteProjectIds.length === 0) {
      setInviteError("Select at least one project.");
      return;
    }

    setCreatingInvite(true);
    setInviteError("");
    setCreatedInviteUrl("");
    setCopied(false);

    try {
      const idToken = await user.getIdToken(true);
      const inviteToken = createInviteToken();

      const response = await fetch(SEND_TEAM_INVITE_EMAIL_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          businessId: workspaceIdForReads,
          ownerUid: workspaceIdForReads,

          fullName: cleanName,
          name: cleanName,

          email: cleanEmail,
          invitedEmail: cleanEmail,

          role,
          status: "pending",

          accessScope,
          projectIds: inviteProjectIds,

          invitedBy: user.uid,
          inviteToken,
        }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.error ||
            result?.message ||
            "Could not create invite link. Please try again."
        );
      }

      const returnedInviteUrl = safeString(result?.inviteUrl);

      if (!returnedInviteUrl) {
        throw new Error("Invite link was not returned by the server.");
      }

      setCreatedInviteUrl(returnedInviteUrl);
    } catch (error) {
      console.error("Failed to create team invite:", error);
      setInviteError(
        error instanceof Error
          ? error.message
          : "Could not create invite link. Please try again."
      );
    } finally {
      setCreatingInvite(false);
    }
  }

  const hasActiveFilter = statusFilter !== "all";
  const accessLoading = !authReady || !ownerChecked;

  const gridColumns =
    "grid-cols-[minmax(320px,1.2fr)_minmax(320px,1.1fr)_minmax(220px,0.7fr)_minmax(240px,0.75fr)_minmax(190px,0.6fr)_minmax(160px,0.45fr)]";

  return (
    <>
      <style jsx global>{`
        .campaign-targeted-page,
        .team-members-scroll,
        .team-members-scroll * {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .campaign-targeted-page::-webkit-scrollbar,
        .team-members-scroll::-webkit-scrollbar,
        .team-members-scroll *::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div
        className="campaign-targeted-page relative h-[calc(100vh-15px)] w-full overflow-y-auto overflow-x-hidden rounded-[15px] bg-white text-zinc-700 antialiased shadow-sm [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        style={
          {
            fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
            letterSpacing: "-0.02em",
            "--background": "#ffffff",
            "--bg-2": "#f5f5f5",
            "--bg-a1": "rgba(0,0,0,0.03)",
            "--fg-1": "#b3b3b3",
            "--fg-2": "#999999",
            "--fg-3": "#666666",
            "--fg-4": "#181925",
            "--fg-4-10": "rgba(24,25,37,0.10)",
            "--purple-2": "#dad9fc",
            "--purple-4": "#4F3BF4",
          } as React.CSSProperties
        }
      >
        <main className="flex min-h-full w-full flex-col bg-white pb-24">
          <header className="flex h-[64px] shrink-0 items-center gap-3 border-b border-[#eeeae4] px-5">
            <Link
              href={settingsHref}
              className="flex h-8 w-8 items-center justify-center rounded-md text-[#202020] transition hover:bg-[#f5f4f1]"
              aria-label="Back to settings"
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>

            <h1 className="text-[18px] font-semibold tracking-[-0.02em] text-[#191919]">
              Team members
            </h1>
          </header>

          <div className="flex w-full flex-col px-4 pt-14 sm:px-6 lg:px-8">
            <div className="flex w-full flex-col items-center justify-center gap-1">
              <h1 className="text-2xl font-medium tracking-tight text-[var(--fg-4)]">
                Team members
              </h1>

              <p className="text-center text-[15px] text-[#181924]">
                <span className="inline-flex flex-col items-center gap-0.5 text-[#666666]">
                  <span>
                    <span>{filteredRows.length}</span>
                    <span> members and invites</span>
                  </span>

                  {canManageTeam ? (
                    <span className="text-xs text-[var(--fg-2)]">
                      {billingUsageLabel}
                    </span>
                  ) : null}
                </span>
              </p>
            </div>

          {accessLoading ? (
            <div className="mx-auto mt-12 w-full max-w-md px-5 text-center">
              <div className="rounded-3xl bg-white p-6 shadow-[0px_1px_3px_rgba(0,0,0,0.06),0px_8px_16px_rgba(0,0,0,0.06),0px_0px_0px_1px_rgba(0,0,0,0.04)]">
                <div className="mx-auto mb-4 h-12 w-12 animate-pulse rounded-full bg-[#F5F5F5]" />
                <div className="mx-auto h-5 w-32 animate-pulse rounded-full bg-[#F5F5F5]" />
                <div className="mx-auto mt-3 h-4 w-48 animate-pulse rounded-full bg-[#F5F5F5]" />
              </div>
            </div>
          ) : (
            <>
              <div className="mt-12 flex w-full items-center justify-between gap-4 pb-4">
                <div className="relative w-full max-w-[340px]">
                  <Search
                    size={14}
                    className="pointer-events-none absolute left-2.5 top-1/2 z-10 -translate-y-1/2 text-[var(--fg-2)]"
                  />

                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search team..."
                    className="h-8 w-full rounded-lg bg-[#F5F5F5] px-3 pl-8 text-sm font-medium text-zinc-900 outline-none ring-1 ring-transparent transition placeholder:text-zinc-400 focus:bg-white focus:ring-zinc-200"
                  />
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <div className="inline-flex h-8 items-center gap-0.5 rounded-full bg-[var(--bg-a1)] p-px">
                    <MiniSegment
                      groupId="team-status"
                      active={statusFilter === "all"}
                      onClick={() => setStatusFilter("all")}
                    >
                      <UsersRound size={16} />
                    </MiniSegment>

                    <MiniSegment
                      groupId="team-status"
                      active={statusFilter === "pending"}
                      onClick={() => setStatusFilter("pending")}
                    >
                      <Clock3 size={16} />
                    </MiniSegment>

                    <MiniSegment
                      groupId="team-status"
                      active={statusFilter === "active"}
                      onClick={() => setStatusFilter("active")}
                    >
                      <BadgeCheck size={16} />
                    </MiniSegment>
                  </div>

                  <div className="relative" ref={filterMenuRef}>
                    <button
                      type="button"
                      onClick={() => setIsFilterMenuOpen((prev) => !prev)}
                      className={[
                        "flex h-[30px] w-[30px] items-center justify-center rounded-full transition-all active:scale-[0.99]",
                        isFilterMenuOpen || hasActiveFilter
                          ? "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.10),0px_0px_0px_1px_rgba(0,0,0,0.08)]"
                          : "bg-white text-[var(--fg-4)] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)] hover:shadow-[0px_1px_1px_rgba(0,0,0,0.12),0px_0px_0px_1px_rgba(0,0,0,0.10)]",
                      ].join(" ")}
                    >
                      <ListFilter size={16} className="text-[var(--fg-2)]" />
                    </button>

                    {isFilterMenuOpen ? (
                      <div className="absolute right-0 top-[38px] z-50 w-[180px] overflow-hidden rounded-[16px] bg-white shadow-[0_10px_40px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.06)]">
                        <div className="flex items-center justify-between px-2 pb-2 pt-2.5">
                          <div className="text-sm font-medium text-[var(--fg-2)]">
                            Status
                          </div>

                          <button
                            type="button"
                            onClick={() => setStatusFilter("all")}
                            className="flex h-5 items-center rounded-md px-1.5 text-xs font-medium text-[var(--fg-2)] transition-colors hover:bg-[var(--bg-2)] hover:text-[var(--fg-3)]"
                          >
                            Reset
                          </button>
                        </div>

                        <div className="px-1.5 pb-1.5">
                          {[
                            { value: "all", label: "All" },
                            { value: "pending", label: "Pending" },
                            { value: "active", label: "Active" },
                          ].map((option) => {
                            const active = statusFilter === option.value;

                            return (
                              <button
                                key={option.value}
                                type="button"
                                onClick={() => {
                                  setStatusFilter(option.value as StatusFilter);
                                  setIsFilterMenuOpen(false);
                                }}
                                className={[
                                  "flex w-full items-center justify-between rounded-[10px] px-2 py-2 text-left text-sm font-medium transition-colors",
                                  active
                                    ? "bg-[var(--bg-2)] text-[var(--fg-4)]"
                                    : "text-[var(--fg-4)] hover:bg-[var(--bg-2)]",
                                ].join(" ")}
                              >
                                <span>{option.label}</span>
                                {active ? <Check size={15} /> : null}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {canManageTeam ? (
                    <button
                      type="button"
                      onClick={openInviteModal}
                      disabled={billing.loading}
                      className={[
                        "flex h-[30px] items-center justify-center rounded-full shadow-[0px_1px_1px_rgba(0,0,0,0.10)] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60",
                        canOpenInviteFromPlus || billing.loading
                          ? "w-[30px] bg-white text-[#999999] hover:opacity-90"
                          : "w-auto bg-[#4F3BF4] px-3 text-xs font-medium text-white hover:bg-[#4430E7]",
                      ].join(" ")}
                      aria-label={
                        canOpenInviteFromPlus || billing.loading
                          ? "Add team member"
                          : "Upgrade to add more team members"
                      }
                      title={
                        canOpenInviteFromPlus || billing.loading
                          ? "Add team member"
                          : "Upgrade to add more team seats"
                      }
                    >
                      {canOpenInviteFromPlus || billing.loading ? (
                        <Plus size={16} strokeWidth={2.2} />
                      ) : (
                        "Upgrade"
                      )}
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="team-members-scroll mt-1 w-full max-w-full overflow-x-auto overflow-y-visible rounded-[14px] border border-zinc-100 bg-white">
                <div className="w-full min-w-[1380px]">
                  <div
                    className={`grid h-9 ${gridColumns} border-b border-zinc-100 bg-[#FAFAFA] text-xs font-medium text-zinc-500`}
                  >
                    <div className="flex items-center border-r border-zinc-100 px-3">
                      Member
                    </div>
                    <div className="flex items-center border-r border-zinc-100 px-3">
                      Email
                    </div>
                    <div className="flex items-center border-r border-zinc-100 px-3">
                      Role
                    </div>
                    <div className="flex items-center border-r border-zinc-100 px-3">
                      Access
                    </div>
                    <div className="flex items-center border-r border-zinc-100 px-3">
                      Status
                    </div>
                    <div className="flex items-center px-3">Added</div>
                  </div>

                  {filteredRows.length > 0 ? (
                    filteredRows.map((row) => (
                      <div
                        key={`${row.status}-${row.id}`}
                        className={`grid min-h-10 ${gridColumns} border-b border-zinc-100 text-sm transition hover:bg-zinc-50/70`}
                      >
                        <div className="flex min-w-0 items-center gap-2 border-r border-zinc-100 px-3">
                          {canManageTeam ? (
                            <DeleteTeamMemberButton
                              ownerUidForReads={workspaceIdForReads}
                              workspaceIdForReads={workspaceIdForReads}
                              memberDocId={row.id}
                              memberUid={row.memberUid || row.id}
                              memberName={row.fullName}
                              memberEmail={row.email}
                              memberRole={row.role}
                              memberStatus={row.status}
                              currentRole={workspaceRole}
                              currentUserUid={user?.uid}
                              className="-ml-1"
                            />
                          ) : null}

                          <AvatarMark
                            name={row.fullName || row.email || row.id}
                            status={row.status}
                          />

                          <span className="truncate font-medium text-zinc-900">
                            {row.fullName || row.email || row.id}
                          </span>
                        </div>

                        <div className="flex min-w-0 items-center border-r border-zinc-100 px-3">
                          <span className="truncate text-zinc-600">
                            {row.email || "—"}
                          </span>
                        </div>

                        <div className="flex items-center border-r border-zinc-100 px-3">
                          <RoleBadge role={row.role} />
                        </div>

                        <div className="flex items-center border-r border-zinc-100 px-3">
                          <AccessBadge
                            accessScope={row.accessScope}
                            projectIds={row.projectIds}
                            projectNameById={projectNameById}
                          />
                        </div>

                        <div className="flex items-center border-r border-zinc-100 px-3">
                          <StatusBadge status={row.status} />
                        </div>

                        <div className="flex items-center px-3 text-zinc-500">
                          {row.timeAgo}
                        </div>
                      </div>
                    ))
                  ) : (
                    <div className="flex min-h-[180px] items-center justify-center text-center text-sm text-zinc-500">
                      No team members found.
                    </div>
                  )}

                  {filteredRows.length > 0 ? (
                    <div
                      className={`grid h-10 ${gridColumns} border-b border-zinc-100 text-sm text-zinc-400`}
                    >
                      <div className="flex items-center border-r border-zinc-100 px-3">
                        {filteredRows.length} count
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>
            </>
          )}
          </div>
        </main>

        {inviteOpen ? (
          <div className="fixed inset-0 z-[999] flex items-center justify-center overflow-hidden bg-[#181925]/18 backdrop-blur-[3px]">
            <button
              type="button"
              className="absolute inset-0 cursor-default"
              onClick={closeInviteModal}
              aria-label="Close invite modal"
            />

            <div
              className="relative z-10 w-full max-w-[380px] overflow-visible rounded-3xl bg-white shadow-[0px_1px_3px_rgba(0,0,0,0.06),0px_8px_16px_rgba(0,0,0,0.06),0px_0px_0px_1px_rgba(0,0,0,0.03)]"
              role="dialog"
              aria-modal="true"
            >
              <button
                type="button"
                onClick={closeInviteModal}
                className="absolute right-4 top-4 z-20 flex h-8 w-8 items-center justify-center rounded-full text-[#999999] transition-colors hover:bg-black/[0.04]"
                aria-label="Close"
              >
                <X size={16} />
              </button>

              <div className="flex w-full flex-col items-center justify-center gap-4 p-6">
                <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-0 text-center">
                  <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.05] px-2 text-sm font-medium text-[#999999]">
                    Team invite
                  </span>

                  <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                    Add team member
                  </h2>

                  <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                    Create an invite link and send it by Slack, WhatsApp, email, or anywhere else.
                  </p>
                </div>

                <form onSubmit={handleCreateInvite} className="flex w-full flex-col gap-4">
                  <input
                    ref={fullNameInputRef}
                    value={fullName}
                    onChange={(event) => {
                      setFullName(event.target.value);
                      setInviteError("");
                    }}
                    placeholder="Full name"
                    className="h-10 w-full rounded-lg bg-[#F5F5F5] px-4 font-medium text-[#181925] outline-2 outline-transparent transition-all placeholder:text-[#B3B3B3] focus:outline-[#4F3BF4] focus:ring-2 focus:ring-[#4F3BF4]/20"
                  />

                  <input
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setInviteError("");
                    }}
                    placeholder="Email address"
                    inputMode="email"
                    className="h-10 w-full rounded-lg bg-[#F5F5F5] px-4 font-medium text-[#181925] outline-2 outline-transparent transition-all placeholder:text-[#B3B3B3] focus:outline-[#4F3BF4] focus:ring-2 focus:ring-[#4F3BF4]/20"
                  />

                  <div ref={roleMenuRef} className="relative z-30">
                    <button
                      type="button"
                      onClick={() => setRoleMenuOpen((prev) => !prev)}
                      className={[
                        "flex h-10 w-full items-center justify-between rounded-lg bg-[#F5F5F5] px-4 pr-3 font-medium text-[#181925] outline-2 outline-transparent transition-all",
                        roleMenuOpen
                          ? "outline-[#4F3BF4] ring-2 ring-[#4F3BF4]/20"
                          : "hover:bg-[#F0F0F0]",
                      ].join(" ")}
                      aria-haspopup="menu"
                      aria-expanded={roleMenuOpen}
                    >
                      <span>{getRoleDropdownLabel(role)}</span>

                      <ChevronDown
                        size={16}
                        className={[
                          "text-[#999999] transition-transform duration-150",
                          roleMenuOpen ? "rotate-180" : "",
                        ].join(" ")}
                      />
                    </button>

                    {roleMenuOpen ? (
                      <div className="absolute left-0 right-0 top-[46px] z-50 overflow-hidden rounded-[14px] bg-white p-1 shadow-[0_10px_40px_rgba(0,0,0,0.10),0_0_0_1px_rgba(0,0,0,0.06)]">
                        {ROLE_OPTIONS.map((option) => {
                          const selected = role === option.value;

                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => handleRoleChange(option.value)}
                              className={[
                                "flex h-10 w-full items-center justify-between rounded-[10px] px-3 text-left text-sm font-medium transition-colors",
                                selected
                                  ? "bg-[#F5F5F5] text-[#181925]"
                                  : "text-[#181925] hover:bg-[#F7F7F7]",
                              ].join(" ")}
                            >
                              <span>{option.label}</span>

                              {selected ? (
                                <Check size={15} className="text-[#666666]" />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}

                    <p className="mt-2 px-1 text-[12px] leading-[16px] text-[#999999]">
                      {getRoleDescription(role)}
                    </p>
                  </div>

                  <div className="rounded-full bg-[#F5F5F5] p-1">
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setAccessScope("all_projects")}
                        className={[
                          "h-9 rounded-full px-3 text-sm font-medium transition-all",
                          accessScope === "all_projects"
                            ? "bg-white text-[#181925] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                            : "text-[#999999] hover:text-[#181925]",
                        ].join(" ")}
                      >
                        All projects
                      </button>

                      <button
                        type="button"
                        onClick={() => setAccessScope("specific_projects")}
                        className={[
                          "h-9 rounded-full px-3 text-sm font-medium transition-all",
                          accessScope === "specific_projects"
                            ? "bg-white text-[#181925] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                            : "text-[#999999] hover:text-[#181925]",
                        ].join(" ")}
                      >
                        Specific projects
                      </button>
                    </div>
                  </div>

                  {accessScope === "specific_projects" ? (
                    <div className="overflow-hidden rounded-xl bg-[#F5F5F5] p-1">
                      <div className="max-h-[176px] overflow-y-auto rounded-lg bg-white [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                        {projects.map((project) => {
                          const checked = selectedProjectIds.includes(project.id);

                          return (
                            <button
                              key={project.id}
                              type="button"
                              onClick={() => toggleProject(project.id)}
                              className="flex h-11 w-full items-center justify-between border-b border-black/[0.04] px-3 text-left last:border-b-0 hover:bg-[#F7F7F7]"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-medium text-[#181925]">
                                  {project.name}
                                </span>

                                {project.domain ? (
                                  <span className="block truncate text-[11px] text-[#999999]">
                                    {project.domain}
                                  </span>
                                ) : null}
                              </span>

                              <span
                                className={[
                                  "flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-all",
                                  checked
                                    ? "border-[#181925] bg-[#181925] text-white"
                                    : "border-black/[0.10] bg-white text-transparent",
                                ].join(" ")}
                              >
                                <Check size={12} strokeWidth={2.5} />
                              </span>
                            </button>
                          );
                        })}

                        {projects.length === 0 ? (
                          <div className="px-3 py-5 text-center text-sm text-[#999999]">
                            No projects found yet.
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  {!billing.loading && !selectedInviteAllowed ? (
                    <div className="rounded-xl bg-[#4F3BF4]/10 px-3 py-2 text-center text-[12px] font-medium leading-5 text-[#4F3BF4]">
                      {selectedInviteUpgradeMessage}
                    </div>
                  ) : null}

                  {createdInviteUrl ? (
                    <div className="rounded-xl bg-[#F5F5F5] p-2">
                      <div className="mb-2 px-1 text-[12px] font-medium text-[#999999]">
                        Invite link
                      </div>

                      <div className="flex items-center gap-2">
                        <div className="min-w-0 flex-1 truncate rounded-lg bg-white px-3 py-2 text-[12px] text-[#666666]">
                          {createdInviteUrl}
                        </div>

                        <button
                          type="button"
                          onClick={() => void copyInviteLink(createdInviteUrl)}
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white text-[#181925] shadow-[0px_1px_1px_rgba(0,0,0,0.08),0px_0px_0px_1px_rgba(0,0,0,0.05)]"
                        >
                          {copied ? <Check size={15} /> : <Copy size={15} />}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {inviteError ? (
                    <p className="-mt-1 text-center text-[12px] font-medium text-[#FF2F00]">
                      {inviteError}
                    </p>
                  ) : null}

                  <button
                    type={selectedInviteAllowed ? "submit" : "button"}
                    onClick={
                      selectedInviteAllowed
                        ? undefined
                        : () => openUpgradeModalFromTeamPage(selectedInviteFeature)
                    }
                    disabled={creatingInvite || billing.loading}
                    className="mt-2 flex h-11 w-full cursor-pointer items-center justify-center rounded-full bg-[#4F3BF4] px-5 font-medium text-white transition-all duration-150 hover:bg-[#4430E7] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {creatingInvite
                      ? "Creating..."
                      : billing.loading
                        ? "Checking plan..."
                        : selectedInviteAllowed
                          ? createdInviteUrl
                            ? "Create another invite"
                            : "Create invite link"
                          : "Upgrade to add more"}
                  </button>
                </form>
              </div>
            </div>
          </div>
        ) : null}

        <BillingUpgradeModal
          open={upgradeModalOpen}
          currentBilling={billingModalState}
          resolvedProjectId={activeProjectId || workspaceIdForReads}
          onClose={() => setUpgradeModalOpen(false)}
          onSubscribed={() => {
            if (typeof window !== "undefined") {
              window.location.reload();
            }
          }}
        />
      </div>
    </>
  );
}

export default function TeamClient() {
  return <TeamMembersPageContent />;
}