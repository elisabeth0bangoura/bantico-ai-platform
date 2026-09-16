"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { motion } from "framer-motion";
import Avatar from "boring-avatars";
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronDown,
  Clock3,
  Copy,
  ListFilter,
  LockKeyhole,
  EllipsisVertical,
  Loader2,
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
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  where,
  writeBatch,
  type DocumentData,
} from "firebase/firestore";
import { useSearchParams } from "next/navigation";

import { auth, db } from "@/lib/firebaseClient";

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


type ProjectRow = {
  id: string;
  name: string;
  domain: string;
};

type BoringAvatarConfig = {
  id?: string;
  seed?: string;
  name?: string;
  variant?: string;
  colors?: string[];
};

type CanonicalWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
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
  inviteToken?: string;
  createdMs: number;
  timeAgo: string;
  isOwner?: boolean;
  boringAvatar?: BoringAvatarConfig | null;
  profileImageUrl?: string;
  sourcePath?: string;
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

const ROLE_OPTIONS: Array<{
  value: TeamRole;
  label: string;
  description: string;
}> = [
  {
    value: "admin",
    label: "Admin",
    description: "Full access to features, records, and workspace configuration.",
  },
  {
    value: "member",
    label: "Member",
    description: "Connect mail and calendar, record meetings, chat, and edit records.",
  },
  {
    value: "client",
    label: "Viewer",
    description: "Only chat and record viewing.",
  },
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

const SEND_TEAM_INVITE_EMAIL_URL = "/api/team/invite";

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

const ORGANISATION_ID_STORAGE_KEYS = [
  "bantico.signup.organisationId",
  "banticoOrganisationId",
  "organisationId",
] as const;

const WORKSPACE_ID_STORAGE_KEYS = [
  "bantico.signup.workspaceId",
  "bantico:selectedWorkspaceId",
  "workspaceId",
] as const;

function readCanonicalWorkspaceContext(): CanonicalWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  const readFirst = (
    storage: Storage,
    keys: readonly string[],
  ) => {
    for (const key of keys) {
      const value = cleanId(storage.getItem(key));
      if (value) return value;
    }
    return "";
  };

  try {
    const organisationId =
      readFirst(window.sessionStorage, ORGANISATION_ID_STORAGE_KEYS) ||
      readFirst(window.localStorage, ORGANISATION_ID_STORAGE_KEYS);

    const workspaceId =
      readFirst(window.sessionStorage, WORKSPACE_ID_STORAGE_KEYS) ||
      readFirst(window.localStorage, WORKSPACE_ID_STORAGE_KEYS);

    return { organisationId, workspaceId };
  } catch {
    return { organisationId: "", workspaceId: "" };
  }
}


async function resolveCanonicalWorkspaceForUser(
  user: User,
  preferredWorkspaceId = "",
): Promise<{
  context: CanonicalWorkspaceContext;
  person: DocumentData;
} | null> {
  const stored = readCanonicalWorkspaceContext();

  async function tryContext(
    context: CanonicalWorkspaceContext,
  ): Promise<{
    context: CanonicalWorkspaceContext;
    person: DocumentData;
  } | null> {
    if (!context.organisationId || !context.workspaceId) return null;

    try {
      const personSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          context.organisationId,
          "WorkSpace",
          context.workspaceId,
          "People",
          user.uid,
        ),
      );

      if (!personSnapshot.exists()) return null;

      const person = personSnapshot.data() as DocumentData;

      if (!isEnabledPerson(person)) return null;

      persistCanonicalWorkspaceContext(context);

      return {
        context,
        person,
      };
    } catch (error) {
      console.warn(
        "Could not verify canonical People membership:",
        context,
        error,
      );
      return null;
    }
  }

  // 1. The active workspace IDs established elsewhere in Bantico.
  if (stored.organisationId && stored.workspaceId) {
    const storedResult = await tryContext(stored);
    if (storedResult) return storedResult;
  }

  // 2. Owner lookup through the canonical Organisation structure.
  // This is the same resolution strategy used by the working Tasks / Pipeline pages.
  try {
    const organisations = await getDocs(
      firestoreQuery(
        collection(db, "Organisation"),
        where("ownerUid", "==", user.uid),
        limit(5),
      ),
    );

    for (const organisationDocument of organisations.docs) {
      const organisationId = organisationDocument.id;
      const organisationData =
        organisationDocument.data() as DocumentData;

      const currentWorkspaceId =
        cleanId(organisationData.currentWorkspaceId);

      const candidateWorkspaceIds = Array.from(
        new Set(
          [
            preferredWorkspaceId,
            stored.workspaceId,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

      for (const workspaceId of candidateWorkspaceIds) {
        const result = await tryContext({
          organisationId,
          workspaceId,
        });

        if (result) return result;
      }

      // If there is no stored/current workspace hint, find an owned workspace.
      const workspaces = await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where("ownerUid", "==", user.uid),
          limit(10),
        ),
      );

      for (const workspaceDocument of workspaces.docs) {
        const result = await tryContext({
          organisationId,
          workspaceId: workspaceDocument.id,
        });

        if (result) return result;
      }
    }
  } catch (error) {
    console.warn(
      "Could not resolve owned Organisation / WorkSpace:",
      error,
    );
  }

  // 3. Team-member fallback. This is last because some Firestore rule sets
  // do not allow collectionGroup discovery, while direct People/{uid} reads do.
  try {
    const people = await getDocs(
      firestoreQuery(
        collectionGroup(db, "People"),
        where("uid", "==", user.uid),
        limit(10),
      ),
    );

    for (const personDocument of people.docs) {
      const person = personDocument.data() as DocumentData;

      if (!isEnabledPerson(person)) continue;

      const context =
        getContextFromPeopleDocument(
          personDocument.ref.path,
          person,
        );

      if (!context) continue;

      persistCanonicalWorkspaceContext(context);

      return {
        context,
        person,
      };
    }
  } catch (error) {
    console.warn(
      "People collection-group fallback was unavailable:",
      error,
    );
  }

  return null;
}

function persistCanonicalWorkspaceContext(
  context: CanonicalWorkspaceContext,
) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      "bantico.signup.organisationId",
      context.organisationId,
    );
    window.sessionStorage.setItem(
      "bantico.signup.workspaceId",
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
    // Storage is only a convenience. Firebase People remains the source of truth.
  }
}

function getContextFromPeopleDocument(
  path: string,
  data: DocumentData,
): CanonicalWorkspaceContext | null {
  const parts = String(path || "").split("/");

  const organisationIndex = parts.indexOf("Organisation");
  const workspaceIndex = parts.indexOf("WorkSpace");

  const organisationId =
    cleanId(data.organisationId) ||
    (organisationIndex >= 0 ? cleanId(parts[organisationIndex + 1]) : "");

  const workspaceId =
    cleanId(data.workspaceId) ||
    (workspaceIndex >= 0 ? cleanId(parts[workspaceIndex + 1]) : "");

  if (!organisationId || !workspaceId) return null;

  return { organisationId, workspaceId };
}

function normalizeBoringAvatar(
  value: unknown,
): BoringAvatarConfig | null {
  if (!value || typeof value !== "object") return null;

  const record = value as Record<string, unknown>;
  const colors = Array.isArray(record.colors)
    ? record.colors
        .map((color) => safeString(color))
        .filter(Boolean)
    : [];

  const seed =
    safeString(record.seed) ||
    safeString(record.name);

  if (!seed && colors.length === 0) return null;

  return {
    id: safeString(record.id) || undefined,
    seed: seed || undefined,
    name: safeString(record.name) || seed || undefined,
    variant: safeString(record.variant) || "sunset",
    colors:
      colors.length > 0
        ? colors
        : undefined,
  };
}

function isEnabledPerson(data: DocumentData) {
  const status = safeString(data.status).toLowerCase();

  return ![
    "inactive",
    "disabled",
    "removed",
    "deleted",
  ].includes(status);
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
  if (role === "client") return "Viewer";
  return "Member";
}

function getRoleDropdownLabel(role: TeamRole) {
  return ROLE_OPTIONS.find((option) => option.value === role)?.label || "Member";
}

function getRoleDescription(role: TeamRole) {
  return (
    ROLE_OPTIONS.find((option) => option.value === role)?.description ||
    "Connect mail and calendar, record meetings, chat, and edit records."
  );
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

type DeleteButtonTeamStatus = "pending" | "active";
type DeleteButtonTeamRole =
  | "owner"
  | "admin"
  | "member"
  | "client"
  | string;

type DeleteTeamMemberButtonProps = {
  organisationIdForReads?: string | null;
  ownerUidForReads?: string | null;
  workspaceIdForReads?: string | null;

  memberDocId: string;
  memberUid?: string | null;
  memberName?: string | null;
  memberEmail?: string | null;
  memberRole?: DeleteButtonTeamRole | null;
  memberStatus: DeleteButtonTeamStatus;

  currentRole?: DeleteButtonTeamRole | null;
  currentUserUid?: string | null;

  className?: string;
  onDeleted?: () => void;
};

const BRAND_RED = "#FF3B30";

function deleteButtonClsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function deleteButtonCleanId(value: unknown): string {
  if (Array.isArray(value)) return deleteButtonCleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      deleteButtonCleanId(record.ownerUidForReads) ||
      deleteButtonCleanId(record.ownerUid) ||
      deleteButtonCleanId(record.businessId) ||
      deleteButtonCleanId(record.workspaceId) ||
      deleteButtonCleanId(record.uid) ||
      deleteButtonCleanId(record.memberUid) ||
      deleteButtonCleanId(record.id)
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

function normalizeDeleteButtonRole(value: unknown): DeleteButtonTeamRole {
  const role = String(value ?? "")
    .trim()
    .toLowerCase();

  if (role === "owner") return "owner";
  if (role === "admin") return "admin";
  if (role === "member") return "member";
  if (role === "client" || role === "read_only") return "client";

  return role || "client";
}

function getDeleteButtonInitial(name?: string | null, email?: string | null) {
  const raw = (name || email || "T").trim();
  return raw.charAt(0).toUpperCase() || "T";
}

function SoftButton({
  children,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 w-full cursor-pointer select-none items-center justify-center rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] disabled:cursor-not-allowed disabled:opacity-60 active:scale-[0.99]"
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
  label = "Remove",
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
  label?: string;
}) {
  const RESET_MS = 1800;
  const REQUIRED_TAPS = 3;

  const resetTimerRef = React.useRef<number | null>(null);
  const completeTimerRef = React.useRef<number | null>(null);

  const [tapCount, setTapCount] = React.useState(1);

  const progress = Math.min((tapCount / REQUIRED_TAPS) * 100, 100);
  const rightClip = `${100 - progress}%`;

  const clearTimers = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    if (completeTimerRef.current) {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  }, []);

  const scheduleReset = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTapCount(1);
      resetTimerRef.current = null;
    }, RESET_MS);
  }, []);

  React.useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  React.useEffect(() => {
    if (!loading) return;
    clearTimers();
  }, [clearTimers, loading]);

  function handleClick() {
    if (disabled || loading) return;

    const nextCount = Math.min(tapCount + 1, REQUIRED_TAPS);

    setTapCount(nextCount);

    if (nextCount >= REQUIRED_TAPS) {
      clearTimers();

      completeTimerRef.current = window.setTimeout(() => {
        onComplete();
      }, 120);

      return;
    }

    scheduleReset();
  }

  const buttonLabel = loading
    ? "Removing..."
    : tapCount >= REQUIRED_TAPS - 1
      ? label
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={handleClick}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex items-center justify-center text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {buttonLabel}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {buttonLabel}
      </span>
    </button>
  );
}

function DeleteMemberModal({
  open,
  loading,
  error,
  title,
  confirmTitle,
  confirmDescription,
  displayName,
  initial,
  deleteLabel,
  onClose,
  onDelete,
}: {
  open: boolean;
  loading: boolean;
  error: string;
  title: string;
  confirmTitle: string;
  confirmDescription: string;
  displayName: string;
  initial: string;
  deleteLabel: string;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999999]">
      <div className="absolute inset-0 bg-black/15 backdrop-blur-[2px]" />

      <div
        className="absolute inset-0 overflow-y-auto"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget && !loading) {
            onClose();
          }
        }}
      >
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            className="grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                {title}
              </span>

              <div className="mt-1 flex h-10 w-10 items-center justify-center rounded-full bg-[#F5F5F5] text-sm font-medium uppercase text-[#777777]">
                {initial}
              </div>

              <h2 className="max-w-[300px] text-center text-xl font-medium leading-tight text-[#181925]">
                {confirmTitle}
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                {confirmDescription}
              </p>

              {displayName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {displayName}
                </div>
              ) : null}

              {error ? (
                <p className="mt-1 max-w-xs text-center text-[13px] font-medium text-[#D93025]">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={onDelete}
                disabled={loading}
                loading={loading}
                label={deleteLabel}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

function DeleteTeamMemberButton({
  organisationIdForReads,
  ownerUidForReads,
  workspaceIdForReads,
  memberDocId,
  memberUid,
  memberName,
  memberEmail,
  memberRole,
  memberStatus,
  currentRole,
  currentUserUid,
  className,
  onDeleted,
}: DeleteTeamMemberButtonProps) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");
  const [user, setUser] = React.useState<User | null>(null);

  React.useEffect(() => {
    return onAuthStateChanged(auth, (currentUser) => {
      setUser(currentUser);
    });
  }, []);

  const resolvedCurrentUserUid =
    deleteButtonCleanId(currentUserUid) ||
    deleteButtonCleanId(user?.uid);
  const resolvedOrganisationId =
    deleteButtonCleanId(organisationIdForReads);
  const resolvedOwnerUidForReads =
    deleteButtonCleanId(ownerUidForReads) ||
    resolvedCurrentUserUid;
  const resolvedWorkspaceId =
    deleteButtonCleanId(workspaceIdForReads) ||
    resolvedOwnerUidForReads;

  const resolvedMemberDocId = deleteButtonCleanId(memberDocId);
  const resolvedMemberUid = deleteButtonCleanId(memberUid) || resolvedMemberDocId;

  const viewerRole = normalizeDeleteButtonRole(
    currentRole ||
      (resolvedCurrentUserUid === resolvedOwnerUidForReads ? "owner" : "client")
  );
  const targetRole = normalizeDeleteButtonRole(memberRole || "member");

  const targetIsOwner =
    targetRole === "owner" ||
    (resolvedOwnerUidForReads && resolvedMemberUid === resolvedOwnerUidForReads);

  const hasCanonicalPeoplePath = Boolean(
    resolvedOrganisationId &&
      resolvedWorkspaceId,
  );

  const canDelete =
    Boolean(
      resolvedCurrentUserUid &&
        resolvedWorkspaceId &&
        resolvedMemberDocId &&
        (hasCanonicalPeoplePath || resolvedOwnerUidForReads)
    ) &&
    !targetIsOwner &&
    (viewerRole === "owner" || viewerRole === "admin");

  const displayName =
    memberName?.trim() || memberEmail?.trim() || "this team member";

  const title = memberStatus === "pending" ? "Delete invite" : "Remove member";
  const confirmTitle =
    memberStatus === "pending"
      ? "Delete this team invite?"
      : "Remove this team member?";
  const confirmDescription =
    memberStatus === "pending"
      ? "This will permanently delete the pending invite from this workspace."
      : "This will remove the member from this workspace and revoke their access.";
  const deleteLabel = memberStatus === "pending" ? "Delete invite" : "Remove member";

  async function handleConfirmDelete() {
    setError("");

    if (!resolvedCurrentUserUid) {
      setError("You must be signed in.");
      return;
    }

    if (!resolvedOwnerUidForReads || !resolvedWorkspaceId) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedMemberDocId) {
      setError("No team member selected.");
      return;
    }

    if (!canDelete) {
      setError("You do not have permission to remove this team member.");
      return;
    }

    try {
      setLoading(true);

      if (
        memberStatus === "pending" &&
        resolvedOrganisationId &&
        resolvedWorkspaceId
      ) {
        await deleteDoc(
          doc(
            db,
            "Organisation",
            resolvedOrganisationId,
            "WorkSpace",
            resolvedWorkspaceId,
            "TeamInvites",
            resolvedMemberDocId,
          ),
        );
      } else if (memberStatus === "pending") {
        // Legacy fallback only for genuinely old business workspaces.
        await deleteDoc(
          doc(
            db,
            "businesses",
            resolvedOwnerUidForReads,
            "TeamInvites",
            resolvedMemberDocId,
          ),
        );
      } else if (
        resolvedOrganisationId &&
        resolvedWorkspaceId
      ) {
        // Canonical team-member source:
        // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{peopleId}
        await deleteDoc(
          doc(
            db,
            "Organisation",
            resolvedOrganisationId,
            "WorkSpace",
            resolvedWorkspaceId,
            "People",
            resolvedMemberDocId,
          ),
        );
      } else {
        // Legacy fallback for old workspaces that have not migrated yet.
        const batch = writeBatch(db);

        batch.delete(
          doc(
            db,
            "businesses",
            resolvedOwnerUidForReads,
            "TeamMembers",
            resolvedMemberDocId
          )
        );

        if (resolvedMemberUid) {
          batch.delete(
            doc(
              db,
              "users",
              resolvedMemberUid,
              "WorkspaceMemberships",
              resolvedWorkspaceId
            )
          );

          if (resolvedWorkspaceId !== resolvedOwnerUidForReads) {
            batch.delete(
              doc(
                db,
                "users",
                resolvedMemberUid,
                "WorkspaceMemberships",
                resolvedOwnerUidForReads
              )
            );
          }
        }

        await batch.commit();
      }

      setOpen(false);

      if (onDeleted) {
        onDeleted();
      }
    } catch (deleteError) {
      console.error("Failed to remove team member/invite:", deleteError);
      setError("Could not remove this item. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={!canDelete}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();

          if (!canDelete) return;

          setError("");
          setOpen(true);
        }}
        title={
          canDelete
            ? memberStatus === "pending"
              ? "Delete invite"
              : "Remove team member"
            : targetIsOwner
              ? "Admins cannot remove the workspace owner"
              : "Only owners and admins can remove team members"
        }
        className={deleteButtonClsx(
          "grid size-7 shrink-0 place-items-center rounded-full text-[#999999] transition-all hover:bg-black/[0.04] hover:text-[#181925] disabled:cursor-not-allowed disabled:opacity-30",
          className
        )}
      >
        <EllipsisVertical size={16} strokeWidth={1.7} />
      </button>

      <DeleteMemberModal
        open={open}
        loading={loading}
        error={error}
        title={title}
        confirmTitle={confirmTitle}
        confirmDescription={confirmDescription}
        displayName={displayName}
        initial={getDeleteButtonInitial(memberName, memberEmail)}
        deleteLabel={deleteLabel}
        onClose={() => {
          if (loading) return;
          setOpen(false);
        }}
        onDelete={handleConfirmDelete}
      />
    </>
  );
}

function TeamMembersPageContent() {
  const searchParams = useSearchParams();
  const searchParamString = searchParams.toString();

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

  const [canonicalWorkspaceContext, setCanonicalWorkspaceContext] =
    useState<CanonicalWorkspaceContext | null>(null);
  const [canonicalCurrentPerson, setCanonicalCurrentPerson] =
    useState<DocumentData | null>(null);
  const [canonicalContextReady, setCanonicalContextReady] =
    useState(false);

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
  const [pendingInvites, setPendingInvites] = useState<TeamRow[]>([]);
  const [inviteActionId, setInviteActionId] = useState("");
  const [inviteToast, setInviteToast] = useState("");
  const inviteToastTimerRef = useRef<number | null>(null);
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

  const urlWorkspaceId = useMemo(
    () => getWorkspaceIdFromSearch(searchParamString),
    [searchParamString]
  );

  const urlProjectId = useMemo(
    () => getProjectIdFromSearch(searchParamString),
    [searchParamString]
  );

  useEffect(() => {
    if (!user?.uid) {
      setCanonicalWorkspaceContext(null);
      setCanonicalCurrentPerson(null);
      setCanonicalContextReady(authReady);
      return;
    }

    let cancelled = false;
    let unsubscribePerson: (() => void) | null = null;

    setCanonicalContextReady(false);

    void resolveCanonicalWorkspaceForUser(
      user,
      urlWorkspaceId,
    )
      .then((resolved) => {
        if (cancelled) return;

        if (!resolved) {
          console.error(
            "Could not resolve Organisation / WorkSpace / People for user:",
            user.uid,
          );
          setCanonicalWorkspaceContext(null);
          setCanonicalCurrentPerson(null);
          setCanonicalContextReady(true);
          return;
        }

        setCanonicalWorkspaceContext(resolved.context);
        setCanonicalCurrentPerson(resolved.person);
        setCanonicalContextReady(true);

        // Keep the signed-in person's role/profile live from the exact canonical path:
        // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{auth.uid}
        unsubscribePerson = onSnapshot(
          doc(
            db,
            "Organisation",
            resolved.context.organisationId,
            "WorkSpace",
            resolved.context.workspaceId,
            "People",
            user.uid,
          ),
          (snapshot) => {
            if (cancelled) return;

            if (!snapshot.exists()) {
              setCanonicalCurrentPerson(null);
              return;
            }

            setCanonicalCurrentPerson(
              snapshot.data() as DocumentData,
            );
          },
          (error) => {
            console.error(
              "Failed to listen to current People document:",
              error,
            );
          },
        );
      })
      .catch((error) => {
        if (cancelled) return;

        console.error(
          "Failed to resolve canonical workspace:",
          error,
        );
        setCanonicalWorkspaceContext(null);
        setCanonicalCurrentPerson(null);
        setCanonicalContextReady(true);
      });

    return () => {
      cancelled = true;
      unsubscribePerson?.();
    };
  }, [authReady, user?.uid, urlWorkspaceId]);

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
    // Canonical workspace membership is resolved from
    // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}.
    // Do not query legacy businesses/*/TeamMembers here.
    setDirectTeamMemberships([]);
  }, [user?.uid, urlWorkspaceId]);

  useEffect(() => {
    // No legacy collectionGroup("TeamMembers") queries.
    // Firebase People is the only team-member source.
    setGroupTeamMemberships([]);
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

  const organisationIdForReads =
    canonicalWorkspaceContext?.organisationId || "";

  const workspaceIdForReads =
    canonicalWorkspaceContext?.workspaceId || "";

  const workspaceRole: WorkspaceRole =
    canonicalCurrentPerson
      ? (
          canonicalCurrentPerson.isOwner === true
            ? "owner"
            : normalizeRole(canonicalCurrentPerson.role)
        )
      : activeMembership?.role || "client";

  const canManageTeam =
    workspaceRole === "owner" ||
    workspaceRole === "admin";

  useEffect(() => {
    // Canonical People already contains the owner profile/email.
    setWorkspaceOwnerEmail(
      normalizeEmail(
        canonicalCurrentPerson?.isOwner === true
          ? canonicalCurrentPerson?.email || canonicalCurrentPerson?.gmailEmail
          : "",
      ),
    );
  }, [
    canonicalCurrentPerson?.isOwner,
    canonicalCurrentPerson?.email,
    canonicalCurrentPerson?.gmailEmail,
  ]);

  useEffect(() => {
    if (!organisationIdForReads || !workspaceIdForReads) {
      setProjects([]);
      return;
    }

    const unsubscribe = onSnapshot(
      collection(
        db,
        "Organisation",
        organisationIdForReads,
        "WorkSpace",
        workspaceIdForReads,
        "Projects",
      ),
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
    organisationIdForReads,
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
    if (
      !organisationIdForReads ||
      !workspaceIdForReads
    ) {
      setRows([]);
      return;
    }

    const peopleRef = collection(
      db,
      "Organisation",
      organisationIdForReads,
      "WorkSpace",
      workspaceIdForReads,
      "People",
    );

    const unsubscribe = onSnapshot(
      peopleRef,
      (snapshot) => {
        const memberRows: TeamRow[] = snapshot.docs
          .map((personDocument) => {
            const data = personDocument.data() as DocumentData;

            if (!isEnabledPerson(data)) return null;

            const createdMs =
              toMillis(data.createdAt as FirestoreTimestampLike) ||
              toMillis(data.joinedAt as FirestoreTimestampLike) ||
              toMillis(data.updatedAt as FirestoreTimestampLike);

            const email = normalizeEmail(
              data.email ||
                data.gmailEmail ||
                data.invitedEmail,
            );

            const composedName = [
              safeString(data.firstName),
              safeString(data.lastName),
            ]
              .filter(Boolean)
              .join(" ")
              .trim();

            const fullName =
              safeString(data.fullName) ||
              composedName ||
              safeString(data.name) ||
              email ||
              personDocument.id;

            const rawRole =
              data.isOwner === true
                ? "owner"
                : safeString(data.role).toLowerCase();

            const isOwner =
              data.isOwner === true ||
              rawRole === "owner";

            return {
              id: personDocument.id,
              memberUid:
                cleanId(
                  data.uid ||
                    data.personId ||
                    data.id,
                ) || personDocument.id,
              fullName,
              email,
              role:
                isOwner
                  ? "admin"
                  : normalizeTeamRole(rawRole),
              status:
                safeString(data.status).toLowerCase() === "active"
                  ? "active"
                  : normalizeStatus(data.status),
              accessScope: normalizeAccessScope(data.accessScope),
              projectIds: Array.isArray(data.projectIds)
                ? data.projectIds.map(String)
                : [],
              createdMs,
              timeAgo: formatRelativeShort(createdMs),
              isOwner,
              boringAvatar: normalizeBoringAvatar(data.boringAvatar),
              profileImageUrl:
                safeString(
                  data.profileImageUrl ||
                    data.photoURL ||
                    data.photoUrl ||
                    data.avatarUrl,
                ) || undefined,
              sourcePath: personDocument.ref.path,
            } satisfies TeamRow;
          })
          .filter(Boolean) as TeamRow[];

        memberRows.sort((first, second) => {
          if (first.isOwner !== second.isOwner) {
            return first.isOwner ? -1 : 1;
          }

          return first.fullName.localeCompare(
            second.fullName,
            undefined,
            { sensitivity: "base" },
          );
        });

        setRows(memberRows);
      },
      (error) => {
        console.error(
          "Failed to fetch Organisation/WorkSpace/People members:",
          error,
        );
        setRows([]);
      },
    );

    return () => unsubscribe();
  }, [
    organisationIdForReads,
    workspaceIdForReads,
  ]);

  useEffect(() => {
    if (
      !user?.uid ||
      !organisationIdForReads ||
      !workspaceIdForReads ||
      !canManageTeam
    ) {
      setPendingInvites([]);
      return;
    }

    /*
     * Canonical pending-invite source:
     *
     * Organisation/{organisationId}/WorkSpace/{workspaceId}/TeamInvites/{inviteId}
     *
     * Do NOT read businesses/{workspaceId}/TeamInvites here. The current
     * Firestore rules intentionally only allow businesses/{uid} to the same
     * authenticated uid, so using a canonical workspace id there triggers
     * "Missing or insufficient permissions".
     */
    const invitesRef = collection(
      db,
      "Organisation",
      organisationIdForReads,
      "WorkSpace",
      workspaceIdForReads,
      "TeamInvites",
    );

    const unsubscribe = onSnapshot(
      invitesRef,
      (snapshot) => {
        const inviteRows: TeamRow[] = snapshot.docs
          .map((inviteDocument) => {
            const data =
              inviteDocument.data() as DocumentData;

            const rawStatus = safeString(
              data.status || "pending",
            ).toLowerCase();

            // Accepted/revoked/expired invites should not remain in Pending.
            if (
              rawStatus === "active" ||
              rawStatus === "accepted" ||
              rawStatus === "revoked" ||
              rawStatus === "deleted"
            ) {
              return null;
            }

            const createdMs =
              toMillis(
                data.createdAt as FirestoreTimestampLike,
              ) ||
              toMillis(
                data.updatedAt as FirestoreTimestampLike,
              ) ||
              toMillis(
                data.invitedAt as FirestoreTimestampLike,
              );

            const email = normalizeEmail(
              data.email ||
                data.invitedEmail,
            );

            const fullName =
              safeString(
                data.fullName ||
                  data.name,
              ) ||
              email ||
              inviteDocument.id;

            return {
              id: inviteDocument.id,

              memberUid: cleanId(
                data.uid ||
                  data.memberUid ||
                  data.userId,
              ),

              fullName,
              email,

              role: normalizeTeamRole(
                data.role,
              ),

              status: "pending",

              accessScope:
                normalizeAccessScope(
                  data.accessScope,
                ),

              projectIds:
                Array.isArray(data.projectIds)
                  ? data.projectIds.map(String)
                  : [],

              inviteUrl:
                safeString(data.inviteUrl),

              inviteToken:
                safeString(data.inviteToken),

              createdMs,
              timeAgo:
                formatRelativeShort(createdMs),

              isOwner: false,

              // Revoke uses this exact canonical Firestore path.
              sourcePath:
                inviteDocument.ref.path,
            } satisfies TeamRow;
          })
          .filter(Boolean) as TeamRow[];

        inviteRows.sort(
          (first, second) =>
            second.createdMs -
            first.createdMs,
        );

        setPendingInvites(
          inviteRows,
        );
      },
      (error) => {
        console.error(
          "Failed to fetch canonical workspace TeamInvites:",
          {
            organisationId:
              organisationIdForReads,
            workspaceId:
              workspaceIdForReads,
            error,
          },
        );

        setPendingInvites([]);
      },
    );

    return () => unsubscribe();
  }, [
    user?.uid,
    organisationIdForReads,
    workspaceIdForReads,
    canManageTeam,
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

  function openInviteModal() {
    if (!canManageTeam) return;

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

  function showInviteToast(message: string) {
    setInviteToast(message);

    if (inviteToastTimerRef.current) {
      window.clearTimeout(inviteToastTimerRef.current);
    }

    inviteToastTimerRef.current = window.setTimeout(() => {
      setInviteToast("");
      inviteToastTimerRef.current = null;
    }, 3500);
  }

  useEffect(() => {
    return () => {
      if (inviteToastTimerRef.current) {
        window.clearTimeout(inviteToastTimerRef.current);
      }
    };
  }, []);

  async function copyInviteLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1200);
    } catch {
      setCopied(false);
    }
  }

  async function handleResendInvite(invite: TeamRow) {
    if (
      !user?.uid ||
      !workspaceIdForReads ||
      !canManageTeam ||
      !SEND_TEAM_INVITE_EMAIL_URL ||
      inviteActionId
    ) {
      return;
    }

    const cleanEmail = normalizeEmail(invite.email);
    if (!cleanEmail) return;

    setInviteActionId(`resend:${invite.id}`);
    setInviteError("");

    try {
      const idToken = await user.getIdToken(true);

      const response = await fetch(SEND_TEAM_INVITE_EMAIL_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          organisationId: organisationIdForReads,
          workspaceId: workspaceIdForReads,

          fullName: invite.fullName || cleanEmail,
          name: invite.fullName || cleanEmail,

          email: cleanEmail,
          invitedEmail: cleanEmail,

          role: invite.role,
          status: "pending",

          accessScope: invite.accessScope,
          projectIds: invite.projectIds,

          invitedBy: user.uid,
          inviteToken:
            invite.inviteToken ||
            createInviteToken(),
        }),
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          result?.error ||
            result?.message ||
            "Could not resend invite.",
        );
      }

      showInviteToast("Invitation resent");
    } catch (error) {
      console.error("Failed to resend team invite:", error);
      setInviteError(
        error instanceof Error
          ? error.message
          : "Could not resend invite.",
      );
    } finally {
      setInviteActionId("");
    }
  }

  async function handleRevokeInvite(invite: TeamRow) {
    if (!canManageTeam || !invite.sourcePath || inviteActionId) {
      return;
    }

    setInviteActionId(`revoke:${invite.id}`);
    setInviteError("");

    try {
      await deleteDoc(doc(db, invite.sourcePath));
      showInviteToast("Invitation revoked");
    } catch (error) {
      console.error("Failed to revoke team invite:", error);
      setInviteError("Could not revoke invite. Please try again.");
    } finally {
      setInviteActionId("");
    }
  }

  async function handleCreateInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!user?.uid || !workspaceIdForReads || !canManageTeam || creatingInvite) {
      return;
    }

    if (!SEND_TEAM_INVITE_EMAIL_URL) {
      setInviteError("Invite email function URL is missing.");
      return;
    }

    const cleanEmail = normalizeEmail(email);
    const emailLocalPart = cleanEmail.split("@")[0] || "";
    const cleanName =
      fullName.trim() ||
      emailLocalPart
        .replace(/[._-]+/g, " ")
        .replace(/\b\w/g, (letter) => letter.toUpperCase()) ||
      cleanEmail;

    const inviteProjectIds =
      accessScope === "all_projects" ? [] : selectedProjectIds;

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
          // Canonical Bantico workspace identifiers.
          organisationId: organisationIdForReads,
          workspaceId: workspaceIdForReads,

          // Backward-compatible fields for the existing invite function.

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
      setEmail("");
      setFullName("");
      setInviteError("");
      showInviteToast("1 user invited");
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

  const lightfieldRows = useMemo(
    () => [...rows],
    [rows],
  );

  const lightfieldActiveMemberCount = lightfieldRows.filter(
    (row) => row.status === "active"
  ).length;

  const accessLoading =
    !authReady ||
    !canonicalContextReady;

  return (
    <div
      className="min-h-screen w-full bg-[#fff] text-[#18181b] antialiased"
      style={{
        fontFamily:
          '"Inter","OpenRunde",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        letterSpacing: "-0.02em",
      }}
    >
      <div className="w-full pt-20">
        <div className="flex w-full flex-col items-center justify-center gap-1 px-5">
          <h1 className="text-2xl font-medium tracking-tight text-[#18181b]">
            Team members
          </h1>

          <p className="max-w-sm text-center text-sm text-black/45">
            Manage who has access to your workspace
          </p>
        </div>

        <div className="mx-auto w-full max-w-[520px] px-5 pb-32 pt-12">
          {accessLoading ? (
            <div className="text-center text-sm text-black/40">
              Loading members…
            </div>
          ) : !canonicalWorkspaceContext ? (
            <div className="rounded-2xl bg-white px-4 py-4 text-sm text-black/45 shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
              Could not resolve this workspace from Firebase People.
            </div>
          ) : (
            <div className="flex w-full flex-col gap-6">
              <section className="w-full overflow-visible rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Invite member
                  </h2>

                  <p className="text-sm leading-[1.45] text-black/45">
                    Invite someone to join your Bantico workspace.
                  </p>
                </div>

                <form onSubmit={handleCreateInvite}>
                  <div className="flex flex-col gap-3 px-4 pb-4">
                    <label className="flex flex-col gap-2 text-sm font-medium text-black/75">
                      Email address

                      <div className="flex h-10 w-full items-center rounded-lg bg-[#f5f5f5] px-3 outline-2 outline-transparent transition hover:bg-[#f1f1f1] focus-within:outline-[#7A74FF]/45 focus-within:ring-2 focus-within:ring-[#7A74FF]/10">
                        {isValidEmail(normalizeEmail(email)) ? (
                          <span className="inline-flex h-7 max-w-full shrink-0 items-center gap-1.5 rounded-full bg-white pl-2.5 pr-1.5 text-[12px] font-medium text-black/65 shadow-[0_1px_2px_rgba(0,0,0,0.05),0_0_0_1px_rgba(0,0,0,0.04)]">
                            <span className="max-w-[320px] truncate">
                              {normalizeEmail(email)}
                            </span>

                            <button
                              type="button"
                              aria-label={`Remove ${normalizeEmail(email)}`}
                              disabled={!canManageTeam || creatingInvite}
                              onClick={() => {
                                setEmail("");
                                setInviteError("");
                                setCreatedInviteUrl("");

                                window.requestAnimationFrame(() => {
                                  const input =
                                    document.querySelector<HTMLInputElement>(
                                      '[data-members-invite-email-input="true"]',
                                    );
                                  input?.focus();
                                });
                              }}
                              className="grid h-5 w-5 shrink-0 place-items-center rounded-full text-black/25 transition hover:bg-black/[0.05] hover:text-black/55 disabled:cursor-default disabled:opacity-50"
                            >
                              <X size={11} strokeWidth={1.8} />
                            </button>
                          </span>
                        ) : null}

                        <input
                          data-members-invite-email-input="true"
                          value={
                            isValidEmail(normalizeEmail(email))
                              ? ""
                              : email
                          }
                          onChange={(event) => {
                            setEmail(event.target.value);
                            setInviteError("");
                            setCreatedInviteUrl("");
                          }}
                          placeholder={
                            isValidEmail(normalizeEmail(email))
                              ? ""
                              : "name@company.com"
                          }
                          inputMode="email"
                          disabled={
                            !canManageTeam ||
                            creatingInvite ||
                            isValidEmail(normalizeEmail(email))
                          }
                          className={[
                            "h-full min-w-0 bg-transparent text-sm font-medium text-black/75 outline-none placeholder:text-black/30 disabled:cursor-default",
                            isValidEmail(normalizeEmail(email))
                              ? "w-0 flex-none p-0 opacity-0"
                              : "flex-1 px-1",
                          ].join(" ")}
                        />
                      </div>
                    </label>

                    <div className="flex flex-col gap-2">
                      <span className="text-sm font-medium text-black/75">
                        Role
                      </span>

                      <div ref={roleMenuRef} className="relative">
                        <button
                          type="button"
                          onClick={() =>
                            canManageTeam &&
                            !creatingInvite &&
                            setRoleMenuOpen((current) => !current)
                          }
                          disabled={!canManageTeam || creatingInvite}
                          className={[
                            "flex h-10 w-full items-center justify-between rounded-lg bg-[#f5f5f5] px-4 text-left text-sm font-medium text-black/70 outline-2 outline-transparent transition",
                            "hover:bg-[#f1f1f1]",
                            roleMenuOpen
                              ? "outline-[#7A74FF]/45 ring-2 ring-[#7A74FF]/10"
                              : "",
                            "disabled:cursor-default disabled:text-black/30",
                          ].join(" ")}
                          aria-haspopup="menu"
                          aria-expanded={roleMenuOpen}
                        >
                          <span className="truncate">
                            {getRoleDropdownLabel(role)}
                          </span>

                          <ChevronDown
                            size={14}
                            strokeWidth={1.8}
                            className={[
                              "shrink-0 text-black/40 transition-transform duration-150",
                              roleMenuOpen ? "rotate-180" : "",
                            ].join(" ")}
                          />
                        </button>

                        {roleMenuOpen ? (
                          <div
                            role="menu"
                            className="absolute left-0 right-0 top-[44px] z-[100] overflow-hidden rounded-xl border border-black/[0.07] bg-white p-1 shadow-[0_10px_30px_rgba(0,0,0,0.10),0_2px_8px_rgba(0,0,0,0.05)]"
                          >
                            {ROLE_OPTIONS.map((option) => {
                              const selected =
                                role === option.value;

                              return (
                                <button
                                  key={option.value}
                                  type="button"
                                  role="menuitem"
                                  onClick={() =>
                                    handleRoleChange(option.value)
                                  }
                                  className={[
                                    "flex w-full items-start justify-between rounded-lg px-3 py-2.5 text-left transition",
                                    selected
                                      ? "bg-black/[0.045]"
                                      : "hover:bg-black/[0.03]",
                                  ].join(" ")}
                                >
                                  <span className="min-w-0 pr-3">
                                    <span className="block text-[13px] font-medium leading-[17px] text-black/80">
                                      {option.label}
                                    </span>

                                    <span className="mt-0.5 block text-[12px] leading-[16px] text-black/45">
                                      {option.description}
                                    </span>
                                  </span>

                                  {selected ? (
                                    <Check
                                      size={14}
                                      strokeWidth={1.8}
                                      className="mt-0.5 shrink-0 text-black/45"
                                    />
                                  ) : null}
                                </button>
                              );
                            })}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {inviteError ? (
                      <p className="text-xs font-medium text-[#b42318]">
                        {inviteError}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex min-h-12 items-center justify-between gap-4 border-t border-black/[0.06] px-4 py-2">
                    <p className="text-xs text-black/40">
                      An invitation will be sent by email.
                    </p>

                    <button
                      type="submit"
                      disabled={
                        !canManageTeam ||
                        creatingInvite ||
                        !isValidEmail(normalizeEmail(email))
                      }
                      className="inline-flex h-8 shrink-0 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-black/[0.08] disabled:text-black/30 disabled:shadow-none"
                    >
                      {creatingInvite ? "Inviting…" : "Invite"}
                    </button>
                  </div>
                </form>
              </section>

              <section className="w-full overflow-visible rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Members
                  </h2>

                  <p className="text-sm text-black/45">
                    {lightfieldActiveMemberCount}{" "}
                    {lightfieldActiveMemberCount === 1
                      ? "member has"
                      : "members have"}{" "}
                    access to this workspace.
                  </p>
                </div>

                <div className="border-t border-black/[0.06]">
                  {lightfieldRows.length > 0 ? (
                    lightfieldRows.map((row, index) => {
                      const label =
                        row.fullName || row.email || "Member";

                      const parts = label
                        .trim()
                        .split(/\s+/)
                        .filter(Boolean);

                      const initials =
                        parts.length >= 2
                          ? `${parts[0]?.[0] || ""}${
                              parts[1]?.[0] || ""
                            }`.toUpperCase()
                          : (
                              parts[0]?.slice(0, 2) || "M"
                            ).toUpperCase();

                      const isOwner = Boolean(row.isOwner);

                      const boringAvatarSeed =
                        row.boringAvatar?.seed ||
                        row.boringAvatar?.name ||
                        label;

                      const boringAvatarColors =
                        row.boringAvatar?.colors &&
                        row.boringAvatar.colors.length > 0
                          ? row.boringAvatar.colors
                          : [
                              "#c4ddd6",
                              "#a970ff",
                              "#ecc9a7",
                              "#d8bee4",
                              "#ececdd",
                            ];

                      return (
                        <div
                          key={`${row.status}-${row.id}`}
                          className={[
                            "group flex min-h-[58px] items-center gap-3 px-4 py-3",
                            index !== lightfieldRows.length - 1
                              ? "border-b border-black/[0.06]"
                              : "",
                          ].join(" ")}
                        >
                          <span className="flex h-8 w-8 shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-[#c8c8c8] text-[13px] font-medium leading-none text-white">
                            {row.boringAvatar ? (
                              <Avatar
                                size={32}
                                name={boringAvatarSeed}
                                variant="sunset"
                                colors={boringAvatarColors}
                              />
                            ) : row.profileImageUrl ? (
                              <img
                                src={row.profileImageUrl}
                                alt=""
                                className="h-8 w-8 rounded-full object-cover"
                                draggable={false}
                              />
                            ) : (
                              initials
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate text-[13px] font-medium text-black/80">
                                {label}
                              </span>

                              {isOwner ? (
                                <span className="shrink-0 rounded bg-black/[0.04] px-1.5 py-0.5 text-[10px] font-medium text-black/40">
                                  Owner
                                </span>
                              ) : null}
                            </div>

                            <div className="mt-0.5 truncate text-[12px] text-black/40">
                              {row.email ||
                                (row.status === "pending"
                                  ? "Pending invite"
                                  : "")}
                            </div>
                          </div>

                          {row.status === "pending" ? (
                            <span className="shrink-0 text-xs text-black/35">
                              Pending
                            </span>
                          ) : null}

                          <span className="shrink-0 rounded-full bg-black/[0.035] px-2.5 py-1 text-[11px] font-medium text-black/50">
                            {getRoleLabel(row.role)}
                          </span>

                          {!isOwner && canManageTeam ? (
                            <DeleteTeamMemberButton
                              organisationIdForReads={
                                organisationIdForReads
                              }
                              ownerUidForReads={cleanId(
                                canonicalCurrentPerson?.isOwner === true
                                  ? user?.uid
                                  : activeMembership?.ownerUid,
                              )}
                              workspaceIdForReads={workspaceIdForReads}
                              memberDocId={row.id}
                              memberUid={row.memberUid || row.id}
                              memberName={row.fullName}
                              memberEmail={row.email}
                              memberRole={
                                row.isOwner ? "owner" : row.role
                              }
                              memberStatus={row.status}
                              currentRole={workspaceRole}
                              currentUserUid={user?.uid}
                              className="opacity-50 transition-opacity hover:opacity-100"
                            />
                          ) : null}
                        </div>
                      );
                    })
                  ) : (
                    <div className="px-4 py-8 text-center text-sm text-black/35">
                      No members yet.
                    </div>
                  )}
                </div>
              </section>

              {pendingInvites.length > 0 ? (
                <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                  <div className="flex flex-col gap-1.5 px-4 py-4">
                    <h2 className="text-[15px] font-medium leading-none text-black/85">
                      Pending invites
                    </h2>

                    <p className="text-sm text-black/45">
                      {pendingInvites.length}{" "}
                      {pendingInvites.length === 1
                        ? "invitation is"
                        : "invitations are"}{" "}
                      waiting to be accepted.
                    </p>
                  </div>

                  <div className="border-t border-black/[0.06]">
                    {pendingInvites.map((invite, index) => {
                      const resendBusy =
                        inviteActionId === `resend:${invite.id}`;

                      const revokeBusy =
                        inviteActionId === `revoke:${invite.id}`;

                      return (
                        <div
                          key={`pending-${
                            invite.sourcePath || invite.id
                          }`}
                          className={[
                            "flex min-h-[58px] items-center gap-3 px-4 py-3",
                            index !== pendingInvites.length - 1
                              ? "border-b border-black/[0.06]"
                              : "",
                          ].join(" ")}
                        >
                          <span className="relative flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08]">
                            <UserRound
                              size={17}
                              strokeWidth={1.8}
                              className="text-black/35"
                            />
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[13px] font-medium text-black/80">
                              {invite.email || invite.fullName}
                            </div>

                            <div className="mt-0.5 truncate text-[12px] text-black/40">
                              Invited as {getRoleLabel(invite.role)}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(inviteActionId)}
                              onClick={() =>
                                void handleResendInvite(invite)
                              }
                              className="inline-flex h-8 items-center justify-center rounded-full bg-black/[0.04] px-3 text-xs font-medium text-black/55 transition hover:bg-black/[0.07] disabled:cursor-default disabled:opacity-40"
                            >
                              {resendBusy ? "Sending…" : "Resend"}
                            </button>

                            <button
                              type="button"
                              disabled={Boolean(inviteActionId)}
                              onClick={() =>
                                void handleRevokeInvite(invite)
                              }
                              className="inline-flex h-8 items-center justify-center rounded-full bg-black/[0.04] px-3 text-xs font-medium text-black/55 transition hover:bg-black/[0.07] disabled:cursor-default disabled:opacity-40"
                            >
                              {revokeBusy ? "Revoking…" : "Revoke"}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {inviteToast ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-7 right-7 z-[99999] flex min-h-10 items-center gap-2 rounded-xl border border-black/[0.06] bg-white px-3.5 text-xs font-medium text-black/65 shadow-[0_10px_30px_rgba(0,0,0,0.10),0_2px_8px_rgba(0,0,0,0.05)]"
        >
          <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-black/[0.05] text-[10px] font-semibold text-black/45">
            i
          </span>

          <span>{inviteToast}</span>
        </div>
      ) : null}
    </div>
  );

}

export default function TeamClient() {
  return (
    <React.Suspense fallback={null}>
      <TeamMembersPageContent />
    </React.Suspense>
  );
}