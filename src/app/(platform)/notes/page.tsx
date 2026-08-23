"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import Avatar from "boring-avatars";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
} from "firebase/firestore";
import {
  ArrowDownUp,
  CalendarDays,
  Check,
  Clock3,
  CornerDownLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Grid2X2,
  List,
  Plus,
  Search,
  Shapes,
  Store,
  Table2,
  Upload,
  UserRound,
  X,
} from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

import NoteTakeComponent from "./[notesDetailId]/page";

type BoringAvatarProfile = {
  id?: string;
  name?: string;
  seed: string;
  variant?: "marble" | "beam" | "pixel" | "sunset" | "ring" | "bauhaus";
  colors: string[];
};

type WorkspaceMemberProfile = {
  id: string;
  name: string;
  email: string;
  profileImageUrl: string;
  boringAvatar?: BoringAvatarProfile;
};

type RecordType = "Company" | "Person";

type RecordItem = {
  id: string;
  name: string;
  domain: string;
  type: RecordType;
  logoUrl?: string;
  source?: string;
  profileUrl?: string;
  firestoreRecordId?: string;
  firestoreRecordCollection?:
    | "relationships"
    | "relationshipWatchlist"
    | "redditChats"
    | "trackedSearches";
  workspaceMemberUid?: string;
  boringAvatar?: BoringAvatarProfile;
};

type NotePreviewTable = {
  headers: string[];
  rows: string[][];
};


type NoteItem = {
  id: string;
  title: string;
  titleHtml?: string;
  body: string;
  bodyHtml?: string;
  htmlPreview?: string;
  textPreview?: string;
  previewTable?: NotePreviewTable;
  record: RecordItem;
  createdLabel: string;
  favorite?: boolean;
  kind?: "notes" | "templates";
  createdAtMs?: number;
  updatedAtMs?: number;
  createdByUid?: string;
  updatedByUid?: string;
  authorName?: string;
  authorSeed?: string;
  firestorePath?: string;
};

type BanticoNotesExport = {
  format: "bantico-notes";
  version: 1;
  exportedAt: string;
  notes: Array<{
    title: string;
    titleHtml?: string;
    body: string;
    bodyHtml?: string;
    htmlPreview?: string;
    textPreview?: string;
    favorite?: boolean;
    record?: Partial<RecordItem>;
  }>;
};

type NotesExportFormat =
  | "json"
  | "docx"
  | "xlsx"
  | "csv"
  | "md";

type NotesViewMode = "cards" | "table";
type NotesTab = "notes" | "templates";
type NotesGroupBy = "creationDate" | "record" | "createdBy";
type NotesSortBy = "creationDate" | "title" | "record" | "createdBy";
type ViewSettingsPanel = "main" | "group";

const MENU_EASE = [0.22, 1, 0.36, 1] as const;
const SIDEBAR_PROFILE_COLOR = "#7B20A2";

const AVATAR_LOOKUPS_ATTEMPTED = new Set<string>();

const TEMPLATE_RECORD: RecordItem = {
  id: "bantico-template",
  name: "Template",
  domain: "",
  type: "Company",
};

function cleanProfileNamePart(value: unknown) {
  return String(value ?? "").trim();
}

function emailNameFallback(email: string) {
  const local = cleanProfileNamePart(email).split("@")[0] || "";

  return local
    .replace(/[._-]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function resolveSignedInUserName(data: DocumentData, user: User | null) {
  const firstName = cleanProfileNamePart(
    data.firstName || data.first_name || data.givenName || data.given_name,
  );
  const lastName = cleanProfileNamePart(
    data.lastName || data.last_name || data.familyName || data.family_name,
  );
  const firstAndLast = [firstName, lastName].filter(Boolean).join(" ");

  const candidates = [
    firstAndLast,
    data.fullName,
    data.full_name,
    data.displayName,
    data.name,
    data.profile?.fullName,
    data.profile?.displayName,
    data.profile?.name,
    user?.displayName,
    emailNameFallback(user?.email || ""),
  ];

  for (const candidate of candidates) {
    const clean = cleanProfileNamePart(candidate);
    if (clean) return clean;
  }

  return "User";
}

function resolveSignedInUserAvatar(data: DocumentData, user: User | null) {
  const candidates = [
    data.photoURL,
    data.photoUrl,
    data.avatar,
    data.avatarUrl,
    data.avatar_url,
    data.profileImage,
    data.profileImageUrl,
    data.profilePicture,
    data.profilePictureUrl,
    data.imageUrl,
    data.profile?.photoURL,
    data.profile?.photoUrl,
    data.profile?.avatar,
    data.profile?.avatarUrl,
    data.profile?.profileImage,
    data.profile?.profileImageUrl,
    data.profile?.profilePicture,
    data.profile?.profilePictureUrl,
    user?.photoURL,
  ];

  for (const candidate of candidates) {
    const clean = normalizeAvatarUrl(candidate);
    if (clean) return clean;
  }

  return "";
}

function normalizeBoringAvatar(value: unknown): BoringAvatarProfile | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

  const data = value as Record<string, unknown>;
  const seed = cleanProfileNamePart(data.seed || data.name);
  const colors = Array.isArray(data.colors)
    ? data.colors.map((color) => cleanProfileNamePart(color)).filter(Boolean)
    : [];
  const rawVariant = cleanProfileNamePart(data.variant).toLowerCase();
  const allowedVariants = new Set([
    "marble",
    "beam",
    "pixel",
    "sunset",
    "ring",
    "bauhaus",
  ]);

  if (!seed || colors.length === 0) return undefined;

  return {
    id: cleanProfileNamePart(data.id) || undefined,
    name: cleanProfileNamePart(data.name) || seed,
    seed,
    variant: allowedVariants.has(rawVariant)
      ? (rawVariant as BoringAvatarProfile["variant"])
      : "sunset",
    colors,
  };
}

function normalizeWorkspaceMemberProfile(
  id: string,
  data: DocumentData,
): WorkspaceMemberProfile {
  const email = cleanProfileNamePart(
    data.email || data.userEmail || data.memberEmail || data.invitedEmail,
  );

  return {
    id:
      cleanProfileNamePart(
        data.uid || data.userId || data.memberUid || data.memberId || id,
      ) || id,
    name: resolveSignedInUserName(data, null),
    email,
    profileImageUrl: resolveSignedInUserAvatar(data, null),
    boringAvatar: normalizeBoringAvatar(data.boringAvatar),
  };
}

function normalizeWorkspaceMemberLookupValue(value: unknown) {
  return cleanProfileNamePart(value)
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function workspaceMemberMatchesRecord(
  member: WorkspaceMemberProfile,
  record: RecordItem,
) {
  const recordName = normalizeWorkspaceMemberLookupValue(record.name);
  if (!recordName || recordName === "you") return true;

  const memberName = normalizeWorkspaceMemberLookupValue(member.name);
  const memberEmail = normalizeWorkspaceMemberLookupValue(member.email);
  const emailLocalPart = memberEmail.split("@")[0] || "";

  return (
    recordName === memberName ||
    recordName === memberEmail ||
    recordName === emailLocalPart
  );
}

function enrichRecordWithWorkspaceMemberAvatar(
  record: RecordItem,
  currentUser: WorkspaceMemberProfile,
  membersByUid: Record<string, WorkspaceMemberProfile>,
): RecordItem {
  if (record.type !== "Person") return record;

  const members = Array.from(
    new Map(
      Object.values(membersByUid).map((candidate) => [candidate.id, candidate]),
    ).values(),
  );

  let member: WorkspaceMemberProfile | undefined;

  // People/{uid} is authoritative. Never require the display name to match
  // when we already have a workspace member UID, because names can be stale.
  const explicitMemberUid = cleanProfileNamePart(record.workspaceMemberUid);
  if (explicitMemberUid) {
    member = membersByUid[explicitMemberUid];
  }

  // Legacy self records are stored as self_{uid}. Resolve that UID directly.
  if (!member) {
    const recordId = cleanProfileNamePart(record.id);
    const selfUid = recordId.startsWith("self_")
      ? recordId.slice("self_".length)
      : "";

    if (selfUid) {
      member = membersByUid[selfUid];
    }
  }

  // Some older records stored the member UID directly as the record id.
  if (!member) {
    const recordId = cleanProfileNamePart(record.id);
    if (recordId && membersByUid[recordId]) {
      member = membersByUid[recordId];
    }
  }

  // Fall back to exact name/email matching only when no UID is available.
  if (!member) {
    const recordName = normalizeWorkspaceMemberLookupValue(record.name);

    if (recordName && recordName !== "you") {
      member = members.find((candidate) => {
        const memberName = normalizeWorkspaceMemberLookupValue(candidate.name);
        const memberEmail = normalizeWorkspaceMemberLookupValue(candidate.email);
        const emailLocalPart = memberEmail.split("@")[0] || "";

        return (
          recordName === memberName ||
          recordName === memberEmail ||
          recordName === emailLocalPart
        );
      });
    }
  }

  // A real current-user record without a stored UID can still resolve to the
  // signed-in People document. This is never used for unrelated people.
  if (!member && record.source === "You") {
    member = currentUser;
  }

  if (!member) return record;

  return {
    ...record,
    workspaceMemberUid: member.id,
    logoUrl: member.profileImageUrl || "",
    boringAvatar: member.boringAvatar,
  };
}

function WorkspaceProfileAvatar({
  name,
  profileImageUrl,
  boringAvatar,
  size = 18,
  round = true,
}: {
  name: string;
  profileImageUrl?: string;
  boringAvatar?: BoringAvatarProfile;
  size?: number;
  round?: boolean;
}) {
  const normalizedAvatar = normalizeAvatarUrl(profileImageUrl || "");
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [normalizedAvatar]);

  if (normalizedAvatar && !imageFailed) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden bg-[#F1F1F1] ring-1 ring-black/[0.08]"
        style={{
          width: size,
          height: size,
          borderRadius: round ? 9999 : Math.max(5, Math.round(size * 0.28)),
        }}
        title={name}
      >
        <img
          src={normalizedAvatar}
          alt={name}
          width={size}
          height={size}
          className="block h-full w-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      </span>
    );
  }

  if (boringAvatar?.seed && boringAvatar.colors.length > 0) {
    return (
      <span
        className="grid shrink-0 place-items-center overflow-hidden"
        style={{
          width: size,
          height: size,
          borderRadius: round ? 9999 : Math.max(5, Math.round(size * 0.28)),
        }}
        title={name}
        aria-label={name}
      >
        <Avatar
          size={size}
          name={boringAvatar.seed}
          colors={boringAvatar.colors}
          variant={boringAvatar.variant || "sunset"}
        />
      </span>
    );
  }

  return <SidebarProfileAvatar name={name} size={size} round={round} />;
}

function resolveNoteAuthorProfile(
  note: NoteItem,
  currentUser: WorkspaceMemberProfile,
  membersByUid: Record<string, WorkspaceMemberProfile>,
): WorkspaceMemberProfile {
  const createdByUid = cleanProfileNamePart(note.createdByUid);
  const legacyMemberUid = createdByUid || cleanProfileNamePart(note.updatedByUid);

  // Best case: every note stores the creator uid, which maps directly to
  // Organisation/{organisationId}/WorkSpace/{workspaceId}/People/{uid}.
  if (legacyMemberUid && membersByUid[legacyMemberUid]) {
    return membersByUid[legacyMemberUid];
  }

  const authorSeed = normalizeWorkspaceMemberLookupValue(note.authorSeed);
  const authorName = normalizeWorkspaceMemberLookupValue(note.authorName);
  const members = Array.from(
    new Map(
      Object.values(membersByUid).map((candidate) => [candidate.id, candidate]),
    ).values(),
  );

  if (authorSeed || authorName) {
    const matchedMember = members.find((member) => {
      const memberEmail = normalizeWorkspaceMemberLookupValue(member.email);
      const memberName = normalizeWorkspaceMemberLookupValue(member.name);
      const memberAvatarSeed = normalizeWorkspaceMemberLookupValue(
        member.boringAvatar?.seed,
      );

      return (
        (authorSeed &&
          (authorSeed === memberEmail ||
            authorSeed === member.id.toLowerCase() ||
            authorSeed === memberAvatarSeed)) ||
        (authorName && authorName === memberName)
      );
    });

    if (matchedMember) return matchedMember;
  }

  // Only fall back to the signed-in profile when the note actually belongs to
  // that user. A named different author must never inherit the current avatar.
  const currentUserName = normalizeWorkspaceMemberLookupValue(currentUser.name);
  const noteNamesCurrentUser = Boolean(authorName && authorName === currentUserName);
  const noteUidIsCurrentUser = Boolean(
    createdByUid && createdByUid === currentUser.id,
  );

  if (noteUidIsCurrentUser || (!createdByUid && (!authorName || noteNamesCurrentUser))) {
    return {
      ...currentUser,
      name: cleanProfileNamePart(note.authorName) || currentUser.name,
    };
  }

  return {
    id: createdByUid || "unknown-user",
    name: cleanProfileNamePart(note.authorName) || "User",
    email: "",
    profileImageUrl: "",
  };
}

function SidebarProfileAvatar({
  name,
  size = 18,
  round = false,
}: {
  name: string;
  size?: number;
  round?: boolean;
}) {
  const initial = cleanProfileNamePart(name).charAt(0).toUpperCase() || "U";
  const radius = round ? 9999 : Math.max(5, Math.round(size * 0.28));

  return (
    <span
      className="grid shrink-0 place-items-center font-medium text-white"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        backgroundColor: SIDEBAR_PROFILE_COLOR,
        fontSize: Math.max(10, Math.round(size * 0.54)),
        lineHeight: 1,
      }}
      title={name}
      aria-label={name}
    >
      {initial}
    </span>
  );
}

function cleanText(value: unknown) {
  return String(value ?? "").trim();
}

function normalizeDomain(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0];
}

function niceNameFromDomain(domain: string) {
  const firstPart = normalizeDomain(domain).split(".")[0] || domain;

  return firstPart
    .split("-")
    .filter(Boolean)
    .map((part) => part.slice(0, 1).toUpperCase() + part.slice(1))
    .join(" ");
}

function faviconUrl(domain: string) {
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(
    normalizeDomain(domain),
  )}&sz=64`;
}

function brandfetchUrl(domain: string) {
  return `https://cdn.brandfetch.io/domain/${normalizeDomain(
    domain,
  )}/w/400/h/400/icon?c=1idHhyM4UatCQKFblcg`;
}

function normalizeRedditUsername(value: unknown) {
  return cleanText(value)
    .replace(/^u\//i, "")
    .replace(/^#+/, "")
    .trim();
}

function normalizeAvatarUrl(value: unknown) {
  const cleaned = cleanText(value)
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) return "";
  if (cleaned.startsWith("//")) return `https:${cleaned}`;
  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function isLookupableRedditUsername(username: string) {
  return /^[A-Za-z0-9_-]{1,30}$/.test(username);
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  const avatarNumber = hash % 8;
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${avatarNumber}.png`;
}

async function fetchRedditAvatar(username: string, signal: AbortSignal) {
  const fallbackAvatar = getRedditFallbackAvatar(username);

  try {
    const response = await fetch(
      `/api/reddit-avatar?username=${encodeURIComponent(username)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "force-cache",
        signal,
      },
    );

    if (!response.ok) return fallbackAvatar;

    const payload = (await response.json()) as { avatarUrl?: string };
    return normalizeAvatarUrl(payload.avatarUrl || "") || fallbackAvatar;
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw error;
    }

    return fallbackAvatar;
  }
}

function readFirstString(data: DocumentData, keys: string[]) {
  for (const key of keys) {
    const value = cleanText(data[key]);
    if (value) return value;
  }

  return "";
}

function readNestedString(data: DocumentData, paths: string[][]) {
  for (const path of paths) {
    let current: unknown = data;

    for (const key of path) {
      if (!current || typeof current !== "object" || Array.isArray(current)) {
        current = undefined;
        break;
      }

      current = (current as Record<string, unknown>)[key];
    }

    const value = cleanText(current);
    if (value) return value;
  }

  return "";
}

function extractPersonAvatarUrl(data: DocumentData) {
  return normalizeAvatarUrl(
    readNestedString(data, [
      ["participantPicture"],
      ["participantAvatar"],
      ["participantAvatarUrl"],
      ["participantImage"],
      ["participantImageUrl"],
      ["participantPhoto"],
      ["participantPhotoUrl"],
      ["participantProfilePicture"],
      ["participantIcon"],
      ["participant_picture"],
      ["participant_avatar"],
      ["participant_avatar_url"],
      ["participant_image_url"],
      ["participant_profile_picture"],
      ["authorAvatarUrl"],
      ["author_avatar_url"],
      ["avatar"],
      ["avatarUrl"],
      ["avatar_url"],
      ["profilePicture"],
      ["profilePictureUrl"],
      ["iconImg"],
      ["icon_img"],
      ["snoovatarImg"],
      ["snoovatar_img"],
      ["participant", "picture"],
      ["participant", "pictureUrl"],
      ["participant", "avatar"],
      ["participant", "avatarUrl"],
      ["participant", "imageUrl"],
      ["participant", "photo"],
      ["user", "avatar"],
      ["user", "avatarUrl"],
      ["user", "profilePicture"],
      ["profile", "avatar"],
      ["profile", "avatarUrl"],
    ]),
  );
}

function chatDocumentToRecord(id: string, data: DocumentData): RecordItem | null {
  const username = normalizeRedditUsername(
    readFirstString(data, [
      "participantName",
      "participantId",
      "redditUsername",
      "username",
      "displayName",
    ]),
  );

  if (!username || /^(reddit|reddit admin|unknown reddit user)$/i.test(username)) {
    return null;
  }

  return {
    id: `chat_${id}`,
    name: username,
    domain: "",
    type: "Person",
    logoUrl: extractPersonAvatarUrl(data),
    source: "Chat",
    firestoreRecordId: id,
    firestoreRecordCollection: "redditChats",
    profileUrl:
      readFirstString(data, ["profileUrl", "participantProfileUrl"]) ||
      `https://www.reddit.com/user/${encodeURIComponent(username)}`,
  };
}

function opportunityDocumentToRecord(
  id: string,
  data: DocumentData,
): RecordItem | null {
  const username = normalizeRedditUsername(
    readFirstString(data, [
      "redditUsername",
      "author",
      "authorName",
      "authorDisplayName",
      "displayName",
      "username",
    ]),
  );

  if (!username || /^(deleted|unknown reddit user|reddit user)$/i.test(username)) {
    return null;
  }

  return {
    id: `opportunity_${cleanText(data.personKey) || id}`,
    name: username,
    domain: "",
    type: "Person",
    logoUrl: extractPersonAvatarUrl(data),
    source: "Opportunity feed",
    firestoreRecordId: id,
    firestoreRecordCollection: "trackedSearches",
    profileUrl:
      readFirstString(data, ["authorProfileUrl", "profileUrl"]) ||
      `https://www.reddit.com/user/${encodeURIComponent(username)}`,
  };
}

function relationshipDocumentToRecord(
  id: string,
  data: DocumentData,
  source: "Relationship" | "Watchlist",
): RecordItem | null {
  const username = normalizeRedditUsername(
    readFirstString(data, [
      "redditUsername",
      "username",
      "personName",
      "displayName",
      "author",
    ]),
  );

  const displayName =
    cleanText(data.displayName) ||
    cleanText(data.personName) ||
    cleanText(data.name) ||
    cleanText(data.companyName) ||
    cleanText(data.company) ||
    username;

  if (!displayName) return null;

  const website =
    cleanText(data.websiteUrl) ||
    cleanText(data.website) ||
    cleanText(data.companyWebsite) ||
    cleanText(data.domain);
  const domain = normalizeDomain(website || "");
  const hasDomain =
    Boolean(domain) &&
    /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain);
  const isPerson = Boolean(username) || !hasDomain;

  return {
    id: `${source.toLowerCase()}_${id}`,
    name: isPerson ? username || displayName : displayName,
    domain: isPerson ? "" : domain,
    type: isPerson ? "Person" : "Company",
    logoUrl: extractPersonAvatarUrl(data),
    source,
    profileUrl:
      readFirstString(data, ["profileUrl", "redditProfileUrl"]) ||
      (username
        ? `https://www.reddit.com/user/${encodeURIComponent(username)}`
        : ""),
    firestoreRecordId: id,
    firestoreRecordCollection:
      source === "Relationship"
        ? "relationships"
        : "relationshipWatchlist",
  };
}

function getNoteFirestorePath(
  context: BanticoWorkspaceContext,
  record: RecordItem,
  noteId: string,
  mode: NotesTab,
) {
  const root =
    `Organisation/${context.organisationId}` +
    `/WorkSpace/${context.workspaceId}`;

  if (
    mode === "notes" &&
    record.firestoreRecordId &&
    record.firestoreRecordCollection === "relationships"
  ) {
    return (
      `${root}/relationships/${record.firestoreRecordId}` +
      `/notes/${noteId}`
    );
  }

  if (
    mode === "notes" &&
    record.firestoreRecordId &&
    record.firestoreRecordCollection === "relationshipWatchlist"
  ) {
    return (
      `${root}/relationshipWatchlist/${record.firestoreRecordId}` +
      `/notes/${noteId}`
    );
  }

  return `${root}/notes/${noteId}`;
}

function mergeRecordSources(first = "", second = "") {
  return Array.from(
    new Set(
      [first, second]
        .flatMap((value) => value.split(" · "))
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ).join(" · ");
}

function mergeRecords(records: RecordItem[]) {
  const merged = new Map<string, RecordItem>();

  for (const record of records) {
    const key =
      record.type === "Person"
        ? `person:${normalizeRedditUsername(record.name).toLowerCase()}`
        : `record:${
            normalizeDomain(record.domain || "") ||
            record.name.trim().toLowerCase() ||
            record.id
          }`;

    if (!key || key.endsWith(":")) continue;

    const existing = merged.get(key);

    if (!existing) {
      merged.set(key, record);
      continue;
    }

    merged.set(key, {
      ...existing,
      ...record,
      id: existing.id || record.id,
      name: existing.name || record.name,
      logoUrl: existing.logoUrl || record.logoUrl,
      profileUrl: existing.profileUrl || record.profileUrl,
      firestoreRecordId:
        existing.firestoreRecordId ||
        record.firestoreRecordId,
      firestoreRecordCollection:
        existing.firestoreRecordCollection ||
        record.firestoreRecordCollection,
      source: mergeRecordSources(existing.source, record.source),
    });
  }

  return Array.from(merged.values()).sort((first, second) =>
    first.name.localeCompare(second.name),
  );
}

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function getSearchParamValue(name: string) {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(name) || "";
}

function getLocalStorageValue(keys: string[]) {
  if (typeof window === "undefined") return "";

  for (const key of keys) {
    try {
      const value = window.localStorage.getItem(key);
      if (value?.trim()) return value.trim();
    } catch {
      // Ignore storage failures.
    }
  }

  return "";
}

function cleanWorkspaceId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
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
    // Storage must not block Notes.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      getSearchParamValue("organisationId").trim() ||
      getSearchParamValue("organizationId").trim() ||
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      getSearchParamValue("workspaceId").trim() ||
      getSearchParamValue("workSpaceId").trim() ||
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceId(draft.organisationId);
        workspaceId =
          workspaceId ||
          cleanWorkspaceId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed storage.
  }

  return { organisationId, workspaceId };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored = readStoredWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const ownedOrganisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem("bantico:selectedWorkspaceId") ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of ownedOrganisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceId(organisationData.currentWorkspaceId);

    for (const workspaceId of Array.from(
      new Set(
        [selectedWorkspaceHint, currentWorkspaceId].filter(Boolean),
      ),
    )) {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        const context = { organisationId, workspaceId };
        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", user.uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };
      persistWorkspaceContext(context);
      return context;
    }
  }

  const organisations = await getDocs(
    query(collection(db, "Organisation"), limit(25)),
  );

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;
    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        limit(25),
      ),
    );

    for (const workspaceDocument of workspaces.docs) {
      const memberSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          workspaceDocument.id,
          "People",
          user.uid,
        ),
      );

      if (!memberSnapshot.exists()) continue;

      const memberData =
        memberSnapshot.data() as Record<string, unknown>;
      const status =
        cleanText(memberData.status).toLowerCase();

      if (
        status === "inactive" ||
        status === "disabled" ||
        status === "removed"
      ) {
        continue;
      }

      const context = {
        organisationId,
        workspaceId: workspaceDocument.id,
      };
      persistWorkspaceContext(context);
      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be found.",
  );
}

function getWorkspaceRef(context: BanticoWorkspaceContext) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

function timestampToMs(value: unknown) {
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
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof maybe.toMillis === "function") return maybe.toMillis();
    if (typeof maybe.toDate === "function") return maybe.toDate().getTime();
    if (typeof maybe.seconds === "number") return maybe.seconds * 1000;
    if (typeof maybe._seconds === "number") return maybe._seconds * 1000;
  }

  return 0;
}

function createdLabelFromMs(ms: number) {
  if (!ms) return "Today";

  const date = new Date(ms);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const startThatDay = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  );
  const diffDays = Math.round(
    (startToday.getTime() - startThatDay.getTime()) / 86_400_000,
  );

  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays} days ago`;

  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date);
}

function normalizeRecordFromFirestore(data: DocumentData): RecordItem {
  const rawRecord =
    data.record && typeof data.record === "object"
      ? (data.record as Record<string, unknown>)
      : null;

  const domain = normalizeDomain(
    cleanText(rawRecord?.domain) ||
      cleanText(data.companyDomain) ||
      cleanText(data.recordDomain),
  );

  const storedName =
    cleanText(rawRecord?.name) ||
    cleanText(data.recordName) ||
    cleanText(data.companyName) ||
    cleanText(data.company) ||
    (domain ? niceNameFromDomain(domain) : "No record");

  const relatedPersonName = normalizeRedditUsername(
    cleanText(data.redditUsername) ||
      cleanText(data.relatedTo) ||
      cleanText(data.clientName),
  );

  const storedType =
    cleanText(rawRecord?.type) || cleanText(data.recordType) || cleanText(data.type);
  const looksLikeLegacyHashtag = /^#+/.test(storedName);
  const isPerson =
    storedType === "Person" ||
    storedType === "person" ||
    Boolean(looksLikeLegacyHashtag && relatedPersonName);

  const name = isPerson
    ? normalizeRedditUsername(
        looksLikeLegacyHashtag && relatedPersonName ? relatedPersonName : storedName,
      ) || relatedPersonName || "Unknown Reddit user"
    : storedName;

  return {
    id:
      cleanText(rawRecord?.id) ||
      cleanText(data.recordId) ||
      safeNoteIdPart(domain || name),
    name,
    domain: isPerson ? "" : domain,
    type: isPerson ? "Person" : "Company",
    logoUrl:
      cleanText(rawRecord?.logoUrl) ||
      cleanText(data.logoUrl) ||
      cleanText(data.companyLogoUrl) ||
      "",
    source:
      cleanText(rawRecord?.source) ||
      cleanText(data.recordSource),
    profileUrl:
      cleanText(rawRecord?.profileUrl) ||
      cleanText(data.recordProfileUrl),
    firestoreRecordId:
      cleanText(rawRecord?.firestoreRecordId) ||
      cleanText(data.firestoreRecordId) ||
      cleanText(data.relationshipId) ||
      cleanText(data.watchlistId),
    firestoreRecordCollection:
      (
        cleanText(rawRecord?.firestoreRecordCollection) ||
        cleanText(data.firestoreRecordCollection)
      ) as RecordItem["firestoreRecordCollection"],
    workspaceMemberUid:
      cleanText(rawRecord?.workspaceMemberUid) ||
      cleanText(rawRecord?.memberUid) ||
      cleanText(rawRecord?.uid) ||
      cleanText(rawRecord?.personId) ||
      cleanText(data.workspaceMemberUid) ||
      cleanText(data.memberUid) ||
      cleanText(data.personUid) ||
      "",
  };
}


function sortIndexedObjectKeys(value: Record<string, unknown>, prefix: string) {
  return Object.keys(value).sort((a, b) => {
    const aNumber = Number(a.replace(prefix, ""));
    const bNumber = Number(b.replace(prefix, ""));

    if (Number.isFinite(aNumber) && Number.isFinite(bNumber)) {
      return aNumber - bNumber;
    }

    return a.localeCompare(b);
  });
}

function normalizePreviewTable(value: unknown): NotePreviewTable | undefined {
  if (!value || typeof value !== "object") return undefined;

  const data = value as Record<string, unknown>;
  let headers: string[] = [];

  if (Array.isArray(data.headers)) {
    headers = data.headers.map((item) => String(item ?? "").trim()).filter(Boolean);
  } else if (data.columns && typeof data.columns === "object" && !Array.isArray(data.columns)) {
    const columns = data.columns as Record<string, unknown>;
    headers = sortIndexedObjectKeys(columns, "c")
      .map((key) => String(columns[key] ?? "").trim())
      .filter(Boolean);
  }

  if (!headers.length) return undefined;

  let rows: string[][] = [];

  if (Array.isArray(data.rows)) {
    rows = data.rows
      .map((row) => {
        if (Array.isArray(row)) {
          return headers.map((_, index) => String(row[index] ?? ""));
        }

        if (row && typeof row === "object") {
          const rowData = row as Record<string, unknown>;
          const cells =
            rowData.cells && typeof rowData.cells === "object" && !Array.isArray(rowData.cells)
              ? (rowData.cells as Record<string, unknown>)
              : rowData;

          return headers.map((_, index) => String(cells[`c${index}`] ?? ""));
        }

        return headers.map(() => "");
      })
      .filter((row) => row.some((cell) => cell.trim().length > 0));
  } else if (data.rows && typeof data.rows === "object") {
    const rowMap = data.rows as Record<string, unknown>;

    rows = sortIndexedObjectKeys(rowMap, "r")
      .map((rowKey) => {
        const row = rowMap[rowKey];

        if (!row || typeof row !== "object" || Array.isArray(row)) {
          return headers.map(() => "");
        }

        const rowData = row as Record<string, unknown>;
        const cells =
          rowData.cells && typeof rowData.cells === "object" && !Array.isArray(rowData.cells)
            ? (rowData.cells as Record<string, unknown>)
            : rowData;

        return headers.map((_, index) => String(cells[`c${index}`] ?? ""));
      })
      .filter((row) => row.some((cell) => cell.trim().length > 0));
  }

  if (!rows.length) return undefined;

  return { headers, rows };
}

function getFirstPreviewTableFromBlocks(value: unknown): NotePreviewTable | undefined {
  if (!Array.isArray(value)) return undefined;

  for (const block of value) {
    if (!block || typeof block !== "object") continue;

    const data = block as Record<string, unknown>;

    if (data.type !== "table") continue;

    const table = normalizePreviewTable(data.table);
    if (table) return table;
  }

  return undefined;
}

function normalizeNoteFromFirestore(
  id: string,
  data: DocumentData,
  options?: {
    firestorePath?: string;
    fallbackRecord?: RecordItem;
  },
): NoteItem {
  const rawKind = cleanText(data.kind) || cleanText(data.noteKind);
  const isTemplate =
    rawKind === "templates" ||
    rawKind === "template" ||
    data.templateMode === true ||
    data.type === "template";
  const createdAtMs =
    timestampToMs(data.createdAt) || timestampToMs(data.createdAtMs);
  const updatedAtMs =
    timestampToMs(data.updatedAt) || timestampToMs(data.updatedAtMs);
  const storedRecord = normalizeRecordFromFirestore(data);
  const record =
    isTemplate
      ? TEMPLATE_RECORD
      : storedRecord.name !== "No record"
        ? storedRecord
        : options?.fallbackRecord || storedRecord;
  const defaultTitle = isTemplate ? "Untitled template" : "Untitled note";

  return {
    id,
    title: cleanText(data.title) || defaultTitle,
    titleHtml: cleanText(data.titleHtml),
    body:
      cleanText(data.body) ||
      cleanText(data.textPreview) ||
      cleanText(data.preview) ||
      "",
    bodyHtml:
      cleanText(data.bodyHtml) ||
      cleanText(data.htmlPreview) ||
      cleanText(data.previewHtml) ||
      "",
    htmlPreview:
      cleanText(data.htmlPreview) ||
      cleanText(data.bodyHtml) ||
      cleanText(data.previewHtml) ||
      "",
    textPreview:
      cleanText(data.textPreview) ||
      cleanText(data.preview) ||
      "",
    previewTable: getFirstPreviewTableFromBlocks(data.blocks),
    record,
    createdLabel:
      cleanText(data.createdLabel) || createdLabelFromMs(createdAtMs || updatedAtMs),
    favorite: data.favorite === true,
    kind: isTemplate ? "templates" : "notes",
    createdAtMs,
    updatedAtMs,
    createdByUid: cleanText(data.createdByUid),
    updatedByUid: cleanText(data.updatedByUid),
    authorName: cleanText(data.authorName),
    authorSeed: cleanText(data.authorSeed),
    firestorePath: options?.firestorePath,
  };
}

function cleanRecordForFirestore(record: RecordItem) {
  const isPerson = record.type === "Person";
  const cleanName = isPerson
    ? normalizeRedditUsername(record.name)
    : cleanText(record.name);

  return {
    id: cleanText(record.id),
    name: cleanName,
    domain: isPerson ? "" : normalizeDomain(record.domain || ""),
    type: isPerson ? "Person" : "Company",
    logoUrl: cleanText(record.logoUrl),
    source: cleanText(record.source),
    profileUrl: cleanText(record.profileUrl),
    firestoreRecordId: cleanText(record.firestoreRecordId),
    firestoreRecordCollection:
      record.firestoreRecordCollection || "",
    workspaceMemberUid: cleanText(record.workspaceMemberUid),
  };
}

function safeNoteIdPart(value: string) {
  return (
    normalizeDomain(value)
      .replace(/[^a-z0-9_-]/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "") || "note"
  );
}

function stripHtml(value: string) {
  if (typeof document === "undefined") {
    return value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }

  const el = document.createElement("div");
  el.innerHTML = value;
  return (el.textContent || "").replace(/\s+/g, " ").trim();
}

function escapePreviewText(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function isSafeInlineStyleValue(value: string) {
  const clean = value.trim();

  if (!clean) return false;
  if (/url\s*\(|expression\s*\(|javascript:/i.test(clean)) return false;

  return true;
}

function sanitizePreviewHtml(value: string) {
  const raw = String(value || "").trim();

  if (!raw) return "";

  if (typeof document === "undefined") {
    return escapePreviewText(stripHtml(raw));
  }

  const source = document.createElement("div");
  const output = document.createElement("div");
  source.innerHTML = raw;

  const allowedTags = new Set(["SPAN", "STRONG", "B", "EM", "I", "U", "S", "BR"]);

  function copyNode(node: Node, parent: HTMLElement) {
    if (node.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(node.textContent || ""));
      return;
    }

    if (!(node instanceof HTMLElement)) return;

    const tagName = node.tagName.toUpperCase();

    if (!allowedTags.has(tagName)) {
      Array.from(node.childNodes).forEach((child) => copyNode(child, parent));
      return;
    }

    if (tagName === "BR") {
      parent.appendChild(document.createElement("br"));
      return;
    }

    const next = document.createElement(tagName.toLowerCase());
    const allowedStyles: Partial<CSSStyleDeclaration> = {};

    if (node.style.color && isSafeInlineStyleValue(node.style.color)) {
      allowedStyles.color = node.style.color;
    }

    if (
      node.style.backgroundColor &&
      isSafeInlineStyleValue(node.style.backgroundColor)
    ) {
      allowedStyles.backgroundColor = node.style.backgroundColor;
    }

    if (node.style.fontWeight && /^([1-9]00|bold|normal)$/i.test(node.style.fontWeight)) {
      allowedStyles.fontWeight = node.style.fontWeight;
    }

    if (node.style.fontStyle && /^(italic|normal)$/i.test(node.style.fontStyle)) {
      allowedStyles.fontStyle = node.style.fontStyle;
    }

    if (
      node.style.textDecoration &&
      /^(underline|line-through|none)$/i.test(node.style.textDecoration)
    ) {
      allowedStyles.textDecoration = node.style.textDecoration;
    }

    Object.assign(next.style, allowedStyles);
    Array.from(node.childNodes).forEach((child) => copyNode(child, next));
    parent.appendChild(next);
  }

  Array.from(source.childNodes).forEach((child) => copyNode(child, output));

  return output.innerHTML.replace(/\s+/g, " ").trim();
}

function buildNotePreview(note: NoteItem) {
  const cleaned =
    stripHtml(note.htmlPreview || "") ||
    stripHtml(note.bodyHtml || "") ||
    cleanText(note.textPreview) ||
    stripHtml(note.body || "") ||
    stripHtml(note.titleHtml || "");

  if (cleaned) return cleaned;

  return "No content yet";
}

function getRenderedTitleHtml(note: NoteItem) {
  return sanitizePreviewHtml(note.titleHtml || escapePreviewText(note.title || ""));
}

function getRenderedBodyHtml(note: NoteItem) {
  return sanitizePreviewHtml(
    note.htmlPreview ||
      note.bodyHtml ||
      (note.textPreview ? escapePreviewText(note.textPreview) : "") ||
      note.body ||
      "",
  );
}

function buildNoteTakeItem(
  record: RecordItem,
  noteId: string,
  mode: NotesTab = "notes",
  context?: BanticoWorkspaceContext | null,
  firestorePath = "",
) {
  const organisationId =
    context?.organisationId ||
    getSearchParamValue("organisationId") ||
    getSearchParamValue("organizationId") ||
    getLocalStorageValue([
      "banticoOrganisationId",
      "organisationId",
    ]);

  const workspaceId =
    context?.workspaceId ||
    getSearchParamValue("workspaceId") ||
    getLocalStorageValue([
      "bantico:selectedWorkspaceId",
      "workspaceId",
    ]);

  const isTemplate = mode === "templates";
  const defaultTitle =
    isTemplate ? "Untitled template" : "Untitled note";

  return {
    id: noteId,
    workId: noteId,
    clientWorkId: noteId,
    clientId: record.id,
    organisationId,
    workspaceId,
    firestorePath:
      firestorePath ||
      (organisationId && workspaceId
        ? `Organisation/${organisationId}/WorkSpace/${workspaceId}/notes/${noteId}`
        : ""),

    // Compatibility fields for the existing editor UI.
    projectId: workspaceId,
    ownerUid: auth.currentUser?.uid || "",
    businessId: auth.currentUser?.uid || "",

    activeWork: defaultTitle,
    workName: defaultTitle,
    serviceName: defaultTitle,
    projectName: defaultTitle,
    name: defaultTitle,
    clientName:
      record.type === "Person"
        ? normalizeRedditUsername(record.name)
        : "",
    companyName: record.type === "Company" ? record.name : "",
    companyDomain: record.type === "Company" ? record.domain : "",
    logoUrl: record.logoUrl || "",
    recordId: record.firestoreRecordId || record.id,
    recordName:
      record.type === "Person"
        ? normalizeRedditUsername(record.name)
        : record.name,
    recordType: record.type,
    recordLogoUrl: record.logoUrl || "",
    recordSource: record.source || "",
    recordProfileUrl: record.profileUrl || "",
    workspaceMemberUid: record.workspaceMemberUid || "",
    paymentStatus: "",
    serviceStatus: "",
    workStatus: "",
    status: "",
    state: "",
    templateMode: isTemplate,
    templateKind: isTemplate ? "template" : "note",
  };
}

function LogoMark({
  domain,
  label,
  logoUrl,
  size = 18,
}: {
  domain: string;
  label: string;
  logoUrl?: string;
  size?: number;
}) {
  const [attempt, setAttempt] = useState(0);
  const cleanDomain = normalizeDomain(domain || "");

  const sources = [
    logoUrl || "",
    cleanDomain ? brandfetchUrl(cleanDomain) : "",
    cleanDomain ? faviconUrl(cleanDomain) : "",
  ].filter(Boolean);

  const src = sources[attempt];

  if (!src) {
    return (
      <span
        className="grid shrink-0 place-items-center rounded-[6px] bg-[#f1f1f1] text-[10px] font-semibold text-black/45 ring-1 ring-black/[0.06]"
        style={{ width: size, height: size }}
      >
        {label.slice(0, 1).toUpperCase()}
      </span>
    );
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-[6px] bg-white ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
    >
      <img
        src={src}
        alt=""
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setAttempt((current) => current + 1)}
      />
    </span>
  );
}

function UserProfileAvatar({
  name,
  avatarUrl,
  size = 22,
}: {
  name: string;
  avatarUrl?: string;
  size?: number;
}) {
  const normalizedAvatar = normalizeAvatarUrl(avatarUrl || "");
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [normalizedAvatar]);

  if (!normalizedAvatar || imageFailed) {
    return <SidebarProfileAvatar name={name} size={size} />;
  }

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#F1F1F1] ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
      title={name}
    >
      <img
        src={normalizedAvatar}
        alt={name}
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => setImageFailed(true)}
      />
    </span>
  );
}

function PersonAvatar({
  name,
  avatarUrl,
  size = 22,
}: {
  name: string;
  avatarUrl?: string;
  size?: number;
}) {
  const fallback = getRedditFallbackAvatar(name);
  const [src, setSrc] = useState(normalizeAvatarUrl(avatarUrl || "") || fallback);

  useEffect(() => {
    setSrc(normalizeAvatarUrl(avatarUrl || "") || fallback);
  }, [avatarUrl, fallback]);

  return (
    <span
      className="grid shrink-0 place-items-center overflow-hidden rounded-full bg-[#F1F1F1] ring-1 ring-black/[0.08]"
      style={{ width: size, height: size }}
      title={`u/${name}`}
    >
      <img
        src={src}
        alt={`u/${name}`}
        width={size}
        height={size}
        className="block h-full w-full object-cover"
        loading="lazy"
        decoding="async"
        onError={() => {
          if (src !== fallback) setSrc(fallback);
        }}
      />
    </span>
  );
}

function RecordAvatar({ record, size = 18 }: { record: RecordItem; size?: number }) {
  if (record.type === "Person" && record.source === "You") {
    return (
      <WorkspaceProfileAvatar
        name={record.name}
        profileImageUrl={record.logoUrl}
        boringAvatar={record.boringAvatar}
        size={size}
        round
      />
    );
  }

  if (record.type === "Person") {
    return (
      <PersonAvatar
        name={record.name}
        avatarUrl={record.logoUrl}
        size={size}
      />
    );
  }

  return (
    <LogoMark
      domain={record.domain}
      label={record.name}
      logoUrl={record.logoUrl}
      size={size}
    />
  );
}

function EmptyNotesIcon() {
  return (
    <div className="flex h-[104px] w-[104px] items-center justify-center rounded-[28px] text-[#E5E5E5]">
      <Shapes size={60} strokeWidth={0.8} />
    </div>
  );
}

function TopTab({
  active,
  icon,
  label,
  count,
  onClick,
}: {
  active?: boolean;
  icon: ReactNode;
  label: string;
  count: number;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[13px] font-medium tracking-[-0.005em] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        active
          ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
          : "border-black/[0.09] bg-white text-black/55 hover:border-black/[0.13] hover:bg-[#FAFAFA] hover:text-[#202020]",
      ].join(" ")}
    >
      <span className={active ? "text-[#1f1f1f]" : "text-black/35"}>
        {icon}
      </span>
      <span>{label}</span>
      <span className="ml-0.5 text-[11px] font-semibold text-black/30">
        {count}
      </span>
    </button>
  );
}

function ToolbarButton({
  children,
  active,
  onClick,
}: {
  children: ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium tracking-[-0.005em] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        active
          ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
          : "border-black/[0.09] bg-white text-[#333333] hover:border-black/[0.13] hover:bg-[#FAFAFA]",
      ].join(" ")}
    >
      {children}
    </button>
  );
}

function RecordSourcePill({ source }: { source?: string }) {
  return (
    <span className="inline-flex h-[22px] shrink-0 items-center rounded-[6px] bg-[#F3F3F3] px-2 text-[11px] font-medium text-black/50">
      {source || "Person"}
    </span>
  );
}

function RecordPickerModal({
  open,
  onClose,
  onSelect,
  records,
  isLoading,
  loadError,
}: {
  open: boolean;
  onClose: () => void;
  onSelect: (record: RecordItem) => void;
  records: RecordItem[];
  isLoading: boolean;
  loadError?: string;
}) {
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState("");

  const filteredRecords = useMemo(() => {
    const search = query.trim().toLowerCase();

    if (!search) return records;

    return records.filter((record) =>
      [record.name, record.source, record.domain]
        .join(" ")
        .toLowerCase()
        .includes(search),
    );
  }, [query, records]);

  useEffect(() => {
    if (!open) return;

    if (filteredRecords.length === 0) {
      setSelectedId("");
      return;
    }

    if (!filteredRecords.some((record) => record.id === selectedId)) {
      setSelectedId(filteredRecords[0].id);
    }
  }, [filteredRecords, open, selectedId]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedId("");
    }
  }, [open]);

  const selectedRecord =
    filteredRecords.find((record) => record.id === selectedId) || null;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center bg-white/18 pt-[118px] backdrop-blur-[3px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="w-[760px] max-w-[calc(100vw-48px)] overflow-hidden rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="flex h-10 items-center border-b border-black/[0.06] px-4">
          <span className="text-[13px] font-medium text-[#1f1f1f]">
            Choose person
          </span>

          <button
            type="button"
            onClick={onClose}
            className="ml-auto grid h-7 w-7 place-items-center rounded-md text-black/35 hover:bg-black/[0.04] hover:text-black/60"
            aria-label="Close"
          >
            <X size={14} />
          </button>
        </div>

        <div className="border-b border-black/[0.06] px-4 py-2">
          <div className="relative">
            <Search
              size={15}
              className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 text-black/25"
            />
            <input
              autoFocus
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search yourself or people from chats and opportunity feed..."
              className="h-9 w-full border-0 bg-transparent pl-6 pr-2 text-[17px] font-medium tracking-[-0.02em] text-[#202020] outline-none placeholder:text-black/28"
            />
          </div>
        </div>

        <div className="max-h-[420px] min-h-[220px] overflow-auto px-3 py-2">
          <div className="mb-1 flex items-center justify-between px-1.5">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-black/35">
              You, Chats and Opportunity feed
            </span>
            {!isLoading ? (
              <span className="text-[11px] font-medium text-black/30">
                {records.length}
              </span>
            ) : null}
          </div>

          {isLoading ? (
            <div className="space-y-1 py-1">
              {Array.from({ length: 6 }).map((_, index) => (
                <div
                  key={index}
                  className="flex h-10 items-center gap-2 rounded-[7px] px-2"
                >
                  <div className="h-[22px] w-[22px] animate-pulse rounded-full bg-black/[0.06]" />
                  <div className="h-3 w-36 animate-pulse rounded bg-black/[0.06]" />
                  <div className="ml-auto h-5 w-24 animate-pulse rounded bg-black/[0.05]" />
                </div>
              ))}
            </div>
          ) : null}

          {!isLoading && loadError ? (
            <div className="mx-1.5 mb-2 rounded-[8px] border border-[#F0D4D0] bg-[#FFF8F7] px-3 py-2 text-[12px] font-medium text-[#A95349]">
              {loadError}
            </div>
          ) : null}

          {!isLoading &&
            filteredRecords.map((record) => {
              const selected = record.id === selectedRecord?.id;

              return (
                <button
                  key={record.id}
                  type="button"
                  onClick={() => setSelectedId(record.id)}
                  onDoubleClick={() => onSelect(record)}
                  onMouseEnter={() => setSelectedId(record.id)}
                  className={[
                    "flex h-10 w-full items-center gap-2.5 rounded-[7px] px-2 text-left transition",
                    selected ? "bg-[#F1F2F4]" : "hover:bg-black/[0.035]",
                  ].join(" ")}
                >
                  <RecordAvatar record={record} size={24} />

                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium tracking-[-0.01em] text-[#202020]">
                      {record.source === "You" ? record.name : `u/${record.name}`}
                    </span>
                    <span className="block truncate text-[11px] font-medium text-black/35">
                      {record.source || "Reddit"}
                    </span>
                  </span>

                  <RecordSourcePill source={record.source} />
                </button>
              );
            })}

          {!isLoading && filteredRecords.length === 0 ? (
            <div className="flex h-40 flex-col items-center justify-center px-6 text-center">
              <UserRound size={24} strokeWidth={1.5} className="mb-2 text-black/20" />
              <div className="text-[13px] font-medium text-[#343434]">
                {query.trim() ? "No matching people found" : "No people found yet"}
              </div>
              <div className="mt-1 max-w-[360px] text-[12px] font-medium leading-5 text-black/35">
                People appear here automatically when they are in your Reddit chats or Opportunity feed.
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex h-11 items-center border-t border-black/[0.06] bg-white px-3">
          <button
            type="button"
            disabled={!selectedRecord || isLoading}
            onClick={() => selectedRecord && onSelect(selectedRecord)}
            className="ml-auto inline-flex h-8 min-w-[132px] items-center rounded-[7px] border border-black/[0.1] bg-white px-2.5 text-[13px] font-medium text-[#181925] shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#F7F7F7] disabled:cursor-not-allowed disabled:bg-[#F7F7F7] disabled:text-black/30 disabled:shadow-none"
          >
            <span>Select person</span>
            <span className="ml-auto grid h-[20px] w-[20px] shrink-0 place-items-center rounded-[5px] bg-black/[0.04] text-black/40 ring-1 ring-black/[0.05]">
              <CornerDownLeft size={12} strokeWidth={2} />
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

function NoteEditorModal({
  record,
  note,
  noteId,
  mode,
  open,
  onClose,
  onNoteChange,
  workspaceContext,
}: {
  record: RecordItem | null;
  note?: NoteItem | null;
  noteId: string;
  mode: NotesTab;
  open: boolean;
  onClose: () => void;
  onNoteChange?: (noteId: string, patch: Partial<NoteItem>, kind: NotesTab) => void;
  workspaceContext?: BanticoWorkspaceContext | null;
}) {
  if (!open || !record) return null;

  const editorItem = buildNoteTakeItem(
    record,
    noteId,
    mode,
    workspaceContext,
    note?.firestorePath || "",
  );

  const hasTable =
    Boolean(
      note?.previewTable?.headers?.length &&
        note?.previewTable?.rows?.length,
    );

  return (
    <div
      className={[
        "fixed inset-0 z-[90] flex items-start justify-center bg-black/[0.08] backdrop-blur-[2px]",
        hasTable ? "pt-6" : "pt-[125px]",
      ].join(" ")}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={[
          "overflow-visible rounded-[12px] border border-black/[0.08] bg-white shadow-[0px_1px_1px_rgba(0,0,0,0.04),0px_8px_24px_rgba(0,0,0,0.04)]",
          hasTable
            ? "h-[calc(100vh-48px)] w-[calc(100vw-48px)] max-w-none"
            : "h-[660px] w-[920px] max-w-[calc(100vw-64px)]",
        ].join(" ")}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <NoteTakeComponent
          item={editorItem}
          onClose={onClose}
          onSavedChange={(savedNoteId, patch) => {
            onNoteChange?.(savedNoteId, patch as Partial<NoteItem>, mode);
          }}
        />
      </div>
    </div>
  );
}


function NoteCardTablePreview({ table }: { table: NotePreviewTable }) {
  const visibleHeaders = table.headers.slice(0, 4);
  const visibleRows = table.rows.slice(0, 2);

  return (
    <div className="mt-2 overflow-hidden rounded-[8px] border border-black/[0.06] bg-white">
      <div
        className="grid h-[24px] border-b border-black/[0.045] bg-[#fafafa]"
        style={{ gridTemplateColumns: `repeat(${visibleHeaders.length}, minmax(0, 1fr))` }}
      >
        {visibleHeaders.map((header, index) => (
          <div
            key={`preview-header-${index}`}
            className="truncate px-2 py-1 text-[10px] font-semibold tracking-[-0.01em] text-black/45"
            title={header}
          >
            {header}
          </div>
        ))}
      </div>

      {visibleRows.map((row, rowIndex) => (
        <div
          key={`preview-row-${rowIndex}`}
          className="grid h-[24px] border-b border-black/[0.035] last:border-b-0"
          style={{ gridTemplateColumns: `repeat(${visibleHeaders.length}, minmax(0, 1fr))` }}
        >
          {visibleHeaders.map((_, cellIndex) => (
            <div
              key={`preview-cell-${rowIndex}-${cellIndex}`}
              className="truncate px-2 py-1 text-[11px] font-medium tracking-[-0.01em] text-[#343434]"
              title={row[cellIndex] || ""}
            >
              {row[cellIndex] || "—"}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function NoteCard({
  note,
  onOpen,
  currentUserProfile,
  workspaceMembersByUid,
  compact = false,
  favoriteStyle = false,
}: {
  note: NoteItem;
  onOpen: (note: NoteItem) => void;
  currentUserProfile: WorkspaceMemberProfile;
  workspaceMembersByUid: Record<string, WorkspaceMemberProfile>;
  compact?: boolean;
  favoriteStyle?: boolean;
}) {
  const preview = buildNotePreview(note);
  const authorProfile = resolveNoteAuthorProfile(
    note,
    currentUserProfile,
    workspaceMembersByUid,
  );
  const authorName = authorProfile.name || note.authorName || "User";

  return (
    <button
      type="button"
      onClick={() => onOpen(note)}
      className={[
        "group relative isolate flex flex-col overflow-hidden rounded-[10px] border border-black/[0.08] bg-[#FFFFFF] text-left shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
        "before:absolute before:inset-0 before:-z-10 before:bg-[#FFFFFF]",
        "hover:border-black/[0.12] hover:bg-[#FFFFFF] hover:shadow-[0_2px_8px_rgba(0,0,0,0.035)]",
        favoriteStyle
          ? "h-[194px] w-[304px] shrink-0"
          : compact
            ? "h-[174px] w-full"
            : "h-[190px] w-full",
      ].join(" ")}
    >
      <div
        className={[
          "flex min-h-0 flex-1 flex-col",
          favoriteStyle ? "px-[18px] pb-3 pt-4" : "px-4 pb-3 pt-3",
        ].join(" ")}
      >
        <div className={favoriteStyle ? "mb-2.5 flex items-center gap-1.5" : "mb-2 flex items-center gap-1.5"}>
          <RecordAvatar record={note.record} size={favoriteStyle ? 18 : 17} />
          <span
            className={[
              "min-w-0 flex-1 truncate font-semibold tracking-[-0.01em] text-[#343434]",
              favoriteStyle ? "text-[14px]" : "text-[13px]",
            ].join(" ")}
          >
            {note.record.name}
          </span>

          {favoriteStyle ? (
            <WorkspaceProfileAvatar
              name={authorName}
              profileImageUrl={authorProfile.profileImageUrl}
              boringAvatar={authorProfile.boringAvatar}
              size={18}
            />
          ) : null}
        </div>

        <div className="min-h-0 flex-1">
          <h3
            className={[
              "font-semibold tracking-[-0.02em] text-[#1f1f1f]",
              favoriteStyle
                ? "line-clamp-2 text-[16px] leading-[20px]"
                : "line-clamp-1 text-[16px]",
            ].join(" ")}
          >
            {getRenderedTitleHtml(note) ? (
              <span
                dangerouslySetInnerHTML={{ __html: getRenderedTitleHtml(note) }}
              />
            ) : (
              note.title || "Untitled note"
            )}
          </h3>

          {note.previewTable ? (
            <NoteCardTablePreview table={note.previewTable} />
          ) : (
            <p
              className={[
                favoriteStyle
                  ? "mt-1 whitespace-pre-line text-[14px] font-medium leading-[19px] text-[#343434]"
                  : "mt-1 whitespace-pre-line text-[13px] font-medium leading-[18px] text-[#343434]",
                preview === "No content yet" ? "text-black/30" : "",
                favoriteStyle
                  ? "line-clamp-4"
                  : compact
                    ? "line-clamp-4"
                    : "line-clamp-5",
              ].join(" ")}
            >
              {getRenderedBodyHtml(note) && preview !== "No content yet" ? (
                <span
                  dangerouslySetInnerHTML={{ __html: getRenderedBodyHtml(note) }}
                />
              ) : (
                preview
              )}
            </p>
          )}
        </div>
      </div>

      <div
        className={[
          "flex items-center border-t border-black/[0.045] bg-[#FFFFFF]",
          favoriteStyle ? "h-[46px] px-[18px]" : "h-[42px] px-4",
        ].join(" ")}
      >
        <WorkspaceProfileAvatar
          name={authorName}
          profileImageUrl={authorProfile.profileImageUrl}
          boringAvatar={authorProfile.boringAvatar}
          size={18}
        />

        <span
          className={[
            "ml-2 truncate font-medium text-black/50",
            favoriteStyle ? "text-[14px]" : "text-[13px]",
          ].join(" ")}
        >
          {authorName}
        </span>

        <span
          className={[
            "ml-auto font-medium text-black/45",
            favoriteStyle ? "text-[14px]" : "text-[13px]",
          ].join(" ")}
        >
          {note.createdLabel === "Just now" ? "Today" : note.createdLabel}
        </span>
      </div>
    </button>
  );
}


function tabEmptyTitle(tab: NotesTab) {
  return tab === "templates" ? "No templates" : "No notes";
}

function tabEmptyBody(tab: NotesTab) {
  return tab === "templates"
    ? "Create your first reusable note template using the button below."
    : "Create your first note using the button below.";
}

function tabCreateLabel(tab: NotesTab) {
  return tab === "templates" ? "Create template" : "Create note";
}

function tabColumnLabel(tab: NotesTab) {
  return tab === "templates" ? "Template" : "Note";
}


function sortByLabel(value: NotesSortBy) {
  if (value === "title") return "Note title";
  if (value === "record") return "Record";
  if (value === "createdBy") return "Created by";
  return "Creation date";
}

function sortNotes(notes: NoteItem[], sortBy: NotesSortBy) {
  const sorted = [...notes];

  if (sortBy === "title") {
    return sorted.sort((a, b) =>
      (a.title || "Untitled note").localeCompare(b.title || "Untitled note"),
    );
  }

  if (sortBy === "record") {
    return sorted.sort((a, b) => {
      const recordCompare = (a.record.name || "").localeCompare(
        b.record.name || "",
      );

      if (recordCompare !== 0) return recordCompare;

      return (a.title || "Untitled note").localeCompare(
        b.title || "Untitled note",
      );
    });
  }

  if (sortBy === "createdBy") {
    return sorted.sort((a, b) => {
      const authorCompare = (a.authorName || "").localeCompare(
        b.authorName || "",
      );

      if (authorCompare !== 0) return authorCompare;

      return (a.title || "Untitled note").localeCompare(
        b.title || "Untitled note",
      );
    });
  }

  return sorted.sort((a, b) => {
    const aTime = a.createdAtMs || Number(a.id.replace(/\D/g, "")) || 0;
    const bTime = b.createdAtMs || Number(b.id.replace(/\D/g, "")) || 0;
    return bTime - aTime;
  });
}

function groupByLabel(value: NotesGroupBy) {
  if (value === "record") return "Record";
  if (value === "createdBy") return "Created by";
  return "Creation date";
}

function getNoteGroupKey(note: NoteItem, groupBy: NotesGroupBy) {
  if (groupBy === "record") return `record:${note.record.id || note.record.name}`;
  if (groupBy === "createdBy") return `createdBy:${note.authorName || "current-user"}`;
  return "created:today";
}

function getNoteGroupLabel(note: NoteItem, groupBy: NotesGroupBy) {
  if (groupBy === "record") return note.record.name || "No record";
  if (groupBy === "createdBy") return note.authorName || "Created by you";
  return "Created today";
}

function buildNoteGroups(notes: NoteItem[], groupBy: NotesGroupBy) {
  const map = new Map<string, { key: string; label: string; notes: NoteItem[] }>();

  notes.forEach((note) => {
    const key = getNoteGroupKey(note, groupBy);
    const label = getNoteGroupLabel(note, groupBy);
    const existing = map.get(key);

    if (existing) {
      existing.notes.push(note);
      return;
    }

    map.set(key, { key, label, notes: [note] });
  });

  return Array.from(map.values());
}

function GroupLabel({
  label,
  count,
  groupBy,
  record,
  authorProfile,
  compact = false,
}: {
  label: string;
  count: number;
  groupBy: NotesGroupBy;
  record?: RecordItem;
  authorProfile?: WorkspaceMemberProfile;
  compact?: boolean;
}) {
  return (
    <div className="flex items-center gap-2">
      {groupBy === "record" && record ? (
        <RecordAvatar record={record} size={17} />
      ) : null}

      {groupBy === "createdBy" ? (
        <WorkspaceProfileAvatar
          name={authorProfile?.name || label || "User"}
          profileImageUrl={authorProfile?.profileImageUrl}
          boringAvatar={authorProfile?.boringAvatar}
          size={16}
        />
      ) : null}

      <span
        className={[
          "font-medium tracking-[-0.01em] text-black/55",
          compact ? "text-[13px]" : "text-[13px]",
        ].join(" ")}
      >
        {label}
      </span>

      <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[5px] bg-black/[0.04] px-1.5 text-[11px] font-semibold text-black/35">
        {count}
      </span>
    </div>
  );
}

function ToggleSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "relative h-[18px] w-[32px] rounded-full border transition",
        checked
          ? "border-[#7A74FF] bg-[#7A74FF]"
          : "border-black/[0.14] bg-white",
      ].join(" ")}
      aria-pressed={checked}
    >
      <span
        className={[
          "absolute top-1/2 h-[14px] w-[14px] -translate-y-1/2 rounded-full bg-white shadow-[0_1px_2px_rgba(0,0,0,0.18)] transition",
          checked ? "left-[15px]" : "left-[2px]",
        ].join(" ")}
      />
    </button>
  );
}


function SortMenu({
  open,
  sortBy,
  onSortByChange,
}: {
  open: boolean;
  sortBy: NotesSortBy;
  onSortByChange: (sortBy: NotesSortBy) => void;
}) {
  const sortOptions: Array<{
    value: NotesSortBy;
    label: string;
    icon: ReactNode;
  }> = [
    {
      value: "creationDate",
      label: "Creation date",
      icon: <CalendarDays size={14} strokeWidth={2} />,
    },
    {
      value: "title",
      label: "Note title",
      icon: <FileText size={14} strokeWidth={2} />,
    },
    {
      value: "record",
      label: "Record",
      icon: <Store size={14} strokeWidth={2} />,
    },
    {
      value: "createdBy",
      label: "Created by",
      icon: <UserRound size={14} strokeWidth={2} />,
    },
  ];

  return (
    <AnimatePresence initial={false}>
      {open ? (
        <motion.div
          key="notes-sort-menu"
          role="presentation"
          className="absolute left-0 top-[calc(100%+8px)] z-[90]"
          initial={{ opacity: 0, y: -6, scale: 0.965, filter: "blur(4px)" }}
          animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
          exit={{ opacity: 0, y: -5, scale: 0.97, filter: "blur(4px)" }}
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{ transformOrigin: "top left" }}
        >
          <motion.div
            role="menu"
            aria-orientation="vertical"
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="w-[220px] min-w-[8rem] overflow-hidden rounded-lg border border-[#f5f5f5] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
          >
            <motion.div
              key="notes-sort-options"
              initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
              animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
              transition={{ duration: 0.2, ease: MENU_EASE }}
            >
              <div className="p-[5px]">
                <div className="px-2 pb-1 pt-1.5 text-sm font-medium text-[#999999]">
                  Sort notes by
                </div>

                {sortOptions.map((option) => {
                  const selected = sortBy === option.value;

                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="menuitem"
                      onClick={() => onSortByChange(option.value)}
                      className={[
                        "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                        selected
                          ? "bg-[#F5F5F5] text-[#181925]"
                          : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
                      ].join(" ")}
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        {option.icon}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        {option.label}
                      </span>
                      {selected ? (
                        <Check
                          size={14}
                          strokeWidth={2.2}
                          className="text-[#7A74FF]"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function ViewSettingsMenu({
  open,
  panel,
  groupBy,
  showFavoritesSection,
  onPanelChange,
  onGroupByChange,
  onShowFavoritesSectionChange,
}: {
  open: boolean;
  panel: ViewSettingsPanel;
  groupBy: NotesGroupBy;
  showFavoritesSection: boolean;
  onPanelChange: (panel: ViewSettingsPanel) => void;
  onGroupByChange: (groupBy: NotesGroupBy) => void;
  onShowFavoritesSectionChange: (next: boolean) => void;
}) {
  const groupOptions: Array<{
    value: NotesGroupBy;
    label: string;
    icon: ReactNode;
  }> = [
    {
      value: "creationDate",
      label: "Creation date",
      icon: <CalendarDays size={14} strokeWidth={2} />,
    },
    {
      value: "record",
      label: "Record",
      icon: <Store size={14} strokeWidth={2} />,
    },
    {
      value: "createdBy",
      label: "Created by",
      icon: <UserRound size={14} strokeWidth={2} />,
    },
  ];

  return (
    <AnimatePresence
      initial={false}
      onExitComplete={() => {
        if (!open) {
          onPanelChange("main");
        }
      }}
    >
      {open ? (
        <motion.div
          key="notes-view-settings-menu"
          role="presentation"
          className="absolute right-0 top-[calc(100%+8px)] z-[90]"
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
          transition={{ duration: 0.24, ease: MENU_EASE }}
          style={{ transformOrigin: "top right" }}
        >
          <motion.div
            role="menu"
            aria-orientation="vertical"
            layout
            transition={{ duration: 0.28, ease: MENU_EASE }}
            className="w-[256px] min-w-[8rem] overflow-hidden rounded-lg border border-[#f5f5f5] bg-white text-[#999999] shadow-[0px_1px_2px_rgba(0,0,0,0.03),0px_8px_24px_rgba(0,0,0,0.04)]"
          >
            <AnimatePresence initial={false} mode="wait">
              {panel === "group" ? (
                <motion.div
                  key="notes-view-settings-group"
                  initial={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: 8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                >
                  <div className="p-[5px]">
                    <button
                      type="button"
                      onClick={() => onPanelChange("main")}
                      className="flex h-8 w-full cursor-pointer items-center gap-1 rounded-sm px-2 text-left text-sm font-medium text-[#999999] transition-colors duration-150 hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <ChevronLeft size={16} strokeWidth={1.5} />
                      Group by
                    </button>

                    {groupOptions.map((option) => {
                      const selected = groupBy === option.value;

                      return (
                        <button
                          key={option.value}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onGroupByChange(option.value);
                            onPanelChange("main");
                          }}
                          className={[
                            "relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium outline-none transition-colors duration-100 ease-out",
                            selected
                              ? "bg-[#F5F5F5] text-[#181925]"
                              : "text-[#181925] hover:bg-[#F5F5F5] hover:text-[#181925]",
                          ].join(" ")}
                        >
                          <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                            {option.icon}
                          </span>
                          <span className="min-w-0 flex-1 truncate">
                            {option.label}
                          </span>
                          {selected ? (
                            <Check
                              size={14}
                              strokeWidth={2.2}
                              className="text-[#7A74FF]"
                            />
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              ) : (
                <motion.div
                  key="notes-view-settings-main"
                  initial={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  animate={{ opacity: 1, x: 0, filter: "blur(0px)" }}
                  exit={{ opacity: 0, x: -8, filter: "blur(3px)" }}
                  transition={{ duration: 0.2, ease: MENU_EASE }}
                >
                  <div className="p-[5px]">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => onPanelChange("group")}
                      className="relative flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        <Table2 size={14} strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        Grouped by{" "}
                        <span className="font-medium text-[#666666]">
                          {groupByLabel(groupBy)}
                        </span>
                      </span>
                      <ChevronRight
                        size={16}
                        strokeWidth={1.5}
                        className="text-[#999999]"
                      />
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        onShowFavoritesSectionChange(!showFavoritesSection)
                      }
                      className="relative mt-1 flex h-8 w-full cursor-default select-none items-center gap-2 rounded-sm px-2 text-left text-sm font-medium text-[#181925] outline-none transition-colors duration-100 ease-out hover:bg-[#F5F5F5] hover:text-[#181925]"
                    >
                      <span className="flex h-4 w-4 shrink-0 items-center justify-center text-[#999999]">
                        <Check size={14} strokeWidth={2} />
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        Show favorites section
                      </span>
                      <ToggleSwitch
                        checked={showFavoritesSection}
                        onChange={() =>
                          onShowFavoritesSectionChange(!showFavoritesSection)
                        }
                      />
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

function RecordPill({ record }: { record: RecordItem }) {
  return (
    <span className="inline-flex h-[24px] max-w-[180px] items-center gap-1.5 rounded-full border border-[#f5f5f5] bg-white px-2 pr-2.5 text-[13px] font-medium text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)]">
      <RecordAvatar record={record} size={18} />
      <span className="truncate">{record.name}</span>
    </span>
  );
}

function NoteTable({
  notes,
  tab,
  groupBy,
  currentUserProfile,
  workspaceMembersByUid,
  onOpenNote,
}: {
  notes: NoteItem[];
  tab: NotesTab;
  groupBy: NotesGroupBy;
  currentUserProfile: WorkspaceMemberProfile;
  workspaceMembersByUid: Record<string, WorkspaceMemberProfile>;
  onOpenNote: (note: NoteItem) => void;
}) {
  const groups = buildNoteGroups(notes, groupBy);
  const tableColumns =
    "minmax(400px, 505px) 190px 195px 185px 200px minmax(48px, 1fr)";

  return (
    <section className="pb-10">
      <div
        className="grid h-9 items-center bg-[#FAFAFA] border-b border-[#f5f5f5] px-4 text-[12px] font-medium tracking-[-0.01em] text-black/50"
        style={{ gridTemplateColumns: tableColumns }}
      >
        <div>{tabColumnLabel(tab)}</div>
        <div className="flex items-center gap-1.5">
          <UserRound size={12} strokeWidth={1.7} className="text-black/40" />
          <span>Created by</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Store size={12} strokeWidth={1.7} className="text-black/40" />
          <span>Record</span>
        </div>
        <div className="flex items-center gap-1.5">
          <CalendarDays size={12} strokeWidth={1.7} className="text-black/40" />
          <span>Event</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Clock3 size={12} strokeWidth={1.7} className="text-black/40" />
          <span>Created at</span>
        </div>
        <div />
      </div>

      {groups.map((group) => {
        const firstNote = group.notes[0];
        const firstAuthorProfile = firstNote
          ? resolveNoteAuthorProfile(
              firstNote,
              currentUserProfile,
              workspaceMembersByUid,
            )
          : undefined;

        return (
          <div key={group.key}>
            <div
              className="grid h-8 items-center border-b border-black/[0.045] px-4 text-[13px] font-medium tracking-[-0.01em] text-black/55"
              style={{ gridTemplateColumns: tableColumns }}
            >
              <GroupLabel
                label={group.label}
                count={group.notes.length}
                groupBy={groupBy}
                record={groupBy === "record" ? firstNote?.record : undefined}
                authorProfile={
                  groupBy === "createdBy" ? firstAuthorProfile : undefined
                }
                compact
              />
              <div />
              <div />
              <div />
              <div />
              <div />
            </div>

            <div>
              {group.notes.map((note) => {
                const preview = buildNotePreview(note);
                const authorProfile = resolveNoteAuthorProfile(
                  note,
                  currentUserProfile,
                  workspaceMembersByUid,
                );
                const authorName = authorProfile.name || note.authorName || "User";

                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenNote(note)}
                    className="grid h-[58px] w-full items-center border-b border-black/[0.045] px-4 text-left transition hover:bg-black/[0.018]"
                    style={{ gridTemplateColumns: tableColumns }}
                  >
                    <div className="min-w-0 pr-6">
                      <div className="truncate text-[15px] font-medium tracking-[-0.02em] text-[#202020]">
                        {getRenderedTitleHtml(note) ? (
                          <span
                            dangerouslySetInnerHTML={{ __html: getRenderedTitleHtml(note) }}
                          />
                        ) : (
                          note.title || "Untitled note"
                        )}
                      </div>

                      <div
                        className={[
                          "mt-0.5 truncate text-[13px] font-medium tracking-[-0.01em]",
                          preview === "No content yet"
                            ? "text-black/30"
                            : "text-black/48",
                        ].join(" ")}
                        title={preview}
                      >
                        {preview}
                      </div>
                    </div>

                    <div className="flex min-w-0 items-center gap-2 pr-4">
                      <WorkspaceProfileAvatar
                        name={authorName}
                        profileImageUrl={authorProfile.profileImageUrl}
                        boringAvatar={authorProfile.boringAvatar}
                        size={18}
                      />
                      <span className="truncate text-[13px] font-medium text-[#343434]">
                        {authorName}
                      </span>
                    </div>

                    <div className="min-w-0 pr-4">
                      <RecordPill record={note.record} />
                    </div>

                    <div className="truncate pr-4 text-[13px] font-medium text-black/28">
                      —
                    </div>

                    <div className="truncate text-[13px] font-medium text-black/55">
                      {note.createdLabel === "Just now" ? "Today" : note.createdLabel}
                    </div>

                    <div className="flex justify-end pr-1 text-[18px] leading-none text-[#E2B93B]">
                      {note.favorite ? "★" : ""}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function NotesContent({
  notes,
  tab,
  viewMode,
  groupBy,
  currentUserProfile,
  workspaceMembersByUid,
  onCreateNote,
  onOpenNote,
}: {
  notes: NoteItem[];
  tab: NotesTab;
  viewMode: NotesViewMode;
  groupBy: NotesGroupBy;
  currentUserProfile: WorkspaceMemberProfile;
  workspaceMembersByUid: Record<string, WorkspaceMemberProfile>;
  onCreateNote: () => void;
  onOpenNote: (note: NoteItem) => void;
}) {
  const groups = buildNoteGroups(notes, groupBy);

  if (notes.length === 0) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center">
        <EmptyNotesIcon />

        <h2 className="mt-3 text-[20px] font-semibold tracking-[-0.03em] text-[#202020]">
          {tabEmptyTitle(tab)}
        </h2>

        <p className="mt-2 max-w-[240px] text-center text-[15px] font-medium leading-5 text-black/55">
          {tabEmptyBody(tab)}
        </p>

        <button
          type="button"
          onClick={onCreateNote}
          className="mt-3 inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-white px-2.5 text-[12px] font-medium tracking-[-0.005em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:border-black/[0.13] hover:bg-[#FAFAFA]"
        >
          <Plus size={14} />
          {tabCreateLabel(tab)}
        </button>
      </div>
    );
  }

  if (viewMode === "table") {
    return (
      <NoteTable
        notes={notes}
        tab={tab}
        groupBy={groupBy}
        currentUserProfile={currentUserProfile}
        workspaceMembersByUid={workspaceMembersByUid}
        onOpenNote={onOpenNote}
      />
    );
  }

  return (
    <section className="px-4 pb-10 pt-4">
      <div className="space-y-5">
        {groups.map((group) => {
          const firstNote = group.notes[0];
          const firstAuthorProfile = firstNote
            ? resolveNoteAuthorProfile(
                firstNote,
                currentUserProfile,
                workspaceMembersByUid,
              )
            : undefined;

          return (
            <div key={group.key}>
              <div className="mb-3">
                <GroupLabel
                  label={group.label}
                  count={group.notes.length}
                  groupBy={groupBy}
                  record={groupBy === "record" ? firstNote?.record : undefined}
                  authorProfile={
                    groupBy === "createdBy" ? firstAuthorProfile : undefined
                  }
                />
              </div>

              <div className="grid max-w-[1320px] grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                {group.notes.map((note) => (
                  <NoteCard
                    key={note.id}
                    note={note}
                    onOpen={onOpenNote}
                    currentUserProfile={currentUserProfile}
                    workspaceMembersByUid={workspaceMembersByUid}
                    compact
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function NotesPage() {
  const [notes, setNotes] = useState<NoteItem[]>([]);
  const [templates, setTemplates] = useState<NoteItem[]>([]);
  const [activeTab, setActiveTab] = useState<NotesTab>("notes");
  const [recordPickerOpen, setRecordPickerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<RecordItem | null>(null);
  const [activeNoteId, setActiveNoteId] = useState("");
  const [editorMode, setEditorMode] = useState<NotesTab>("notes");
  const [viewMode, setViewMode] = useState<NotesViewMode>("cards");
  const [groupBy, setGroupBy] = useState<NotesGroupBy>("creationDate");
  const [sortBy, setSortBy] = useState<NotesSortBy>("creationDate");
  const [showFavoritesSection, setShowFavoritesSection] = useState(true);
  const [showViewSettings, setShowViewSettings] = useState(false);
  const [viewSettingsPanel, setViewSettingsPanel] =
    useState<ViewSettingsPanel>("main");
  const viewSettingsRef = useRef<HTMLDivElement | null>(null);
  const sortRef = useRef<HTMLDivElement | null>(null);
  const importNotesInputRef = useRef<HTMLInputElement | null>(null);
  const importInFlightRef = useRef(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const notesViewedRef = useRef(false);
  const [showSortMenu, setShowSortMenu] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [importingNotes, setImportingNotes] = useState(false);
  const [exportingFormat, setExportingFormat] =
    useState<NotesExportFormat | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [workspaceContext, setWorkspaceContext] =
    useState<BanticoWorkspaceContext | null>(null);
  const [workspaceError, setWorkspaceError] = useState("");
  const [signedInUserName, setSignedInUserName] = useState(
    resolveSignedInUserName({}, auth.currentUser),
  );
  const [signedInUserAvatar, setSignedInUserAvatar] = useState(
    resolveSignedInUserAvatar({}, auth.currentUser),
  );
  const [signedInUserBoringAvatar, setSignedInUserBoringAvatar] =
    useState<BoringAvatarProfile | undefined>(undefined);
  const [workspaceMembersByUid, setWorkspaceMembersByUid] = useState<
    Record<string, WorkspaceMemberProfile>
  >({});
  const [chatPeople, setChatPeople] = useState<RecordItem[]>([]);
  const [opportunityPeople, setOpportunityPeople] = useState<RecordItem[]>([]);
  const [relationshipPeople, setRelationshipPeople] =
    useState<RecordItem[]>([]);
  const [watchlistPeople, setWatchlistPeople] =
    useState<RecordItem[]>([]);
  const [chatPeopleLoading, setChatPeopleLoading] = useState(true);
  const [opportunityPeopleLoading, setOpportunityPeopleLoading] = useState(true);
  const [chatPeopleError, setChatPeopleError] = useState("");
  const [opportunityPeopleError, setOpportunityPeopleError] = useState("");
  const [redditAvatarOverrides, setRedditAvatarOverrides] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    if (
      notesViewedRef.current ||
      !authUser?.uid ||
      !workspaceContext
    ) {
      return;
    }

    notesViewedRef.current = true;

    identifyMixpanelUser(
      authUser.uid,
    );

    trackMixpanel(
      "Notes Viewed",
      {
        source: "notes",
      },
    );
  }, [
    authUser?.uid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const currentUserName =
    signedInUserName || resolveSignedInUserName({}, authUser);
  const currentUserSeed =
    authUser?.email || authUser?.uid || currentUserName;
  const currentUserProfile = useMemo<WorkspaceMemberProfile>(() => {
    const uid = authUser?.uid || "current-user";
    const workspaceMember = authUser?.uid
      ? workspaceMembersByUid[authUser.uid]
      : undefined;

    if (workspaceMember) return workspaceMember;

    return {
      id: uid,
      name: currentUserName || "User",
      email: authUser?.email || "",
      profileImageUrl: signedInUserAvatar,
      boringAvatar: signedInUserBoringAvatar,
    };
  }, [
    authUser?.email,
    authUser?.uid,
    currentUserName,
    signedInUserAvatar,
    signedInUserBoringAvatar,
    workspaceMembersByUid,
  ]);

  const selfRecord = useMemo<RecordItem | null>(() => {
    if (!authUser?.uid) return null;

    return {
      id: `self_${authUser.uid}`,
      name: currentUserName || "You",
      domain: "",
      type: "Person",
      logoUrl: currentUserProfile.profileImageUrl,
      boringAvatar: currentUserProfile.boringAvatar,
      workspaceMemberUid: authUser.uid,
      source: "You",
      profileUrl: "",
    };
  }, [
    authUser?.uid,
    currentUserName,
    currentUserProfile.boringAvatar,
    currentUserProfile.profileImageUrl,
  ]);
  const baseAvailableRecords = useMemo(
    () =>
      mergeRecords([
        ...relationshipPeople,
        ...watchlistPeople,
        ...chatPeople,
        ...opportunityPeople,
      ]),
    [
      chatPeople,
      opportunityPeople,
      relationshipPeople,
      watchlistPeople,
    ],
  );
  const availableRecords = useMemo(() => {
    const people = baseAvailableRecords.map((record) => ({
      ...record,
      logoUrl:
        record.logoUrl ||
        redditAvatarOverrides[normalizeRedditUsername(record.name).toLowerCase()] ||
        "",
    }));

    return selfRecord
      ? [
          selfRecord,
          ...people.filter(
            (record) =>
              record.id !== selfRecord.id &&
              normalizeRedditUsername(record.name).toLowerCase() !==
                normalizeRedditUsername(selfRecord.name).toLowerCase(),
          ),
        ]
      : people;
  }, [baseAvailableRecords, redditAvatarOverrides, selfRecord]);
  const usernamesMissingAvatars = useMemo(
    () =>
      Array.from(
        new Set<string>(
          baseAvailableRecords
            .filter((record) => {
              const username = normalizeRedditUsername(record.name);
              return (
                record.type === "Person" &&
                record.source !== "You" &&
                !record.logoUrl &&
                !redditAvatarOverrides[username.toLowerCase()] &&
                !AVATAR_LOOKUPS_ATTEMPTED.has(username.toLowerCase()) &&
                isLookupableRedditUsername(username)
              );
            })
            .map((record) => normalizeRedditUsername(record.name)),
        ),
      ).sort((first, second) => first.localeCompare(second)),
    [baseAvailableRecords, redditAvatarOverrides],
  );
  const recordsLoading =
    !authReady ||
    !workspaceContext ||
    chatPeopleLoading ||
    opportunityPeopleLoading;
  const recordsLoadError = [
    workspaceError,
    chatPeopleError,
    opportunityPeopleError,
  ]
    .filter(Boolean)
    .join(" ");

  const activeItems = activeTab === "templates" ? templates : notes;

  const sortedItems = useMemo(
    () =>
      sortNotes(
        activeItems.map((note) => ({
          ...note,
          record: enrichRecordWithWorkspaceMemberAvatar(
            note.record,
            currentUserProfile,
            workspaceMembersByUid,
          ),
        })),
        sortBy,
      ),
    [activeItems, currentUserProfile, sortBy, workspaceMembersByUid],
  );

  const favoriteItems = useMemo(
    () => sortedItems.filter((note) => note.favorite),
    [sortedItems],
  );

  const activeEditorNote = useMemo(() => {
    const source = editorMode === "templates" ? templates : notes;
    return source.find((item) => item.id === activeNoteId) || null;
  }, [activeNoteId, editorMode, notes, templates]);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setAuthUser(nextUser);
      setWorkspaceContext(null);
      setWorkspaceError("");

      if (!nextUser) {
        setAuthReady(true);
        setNotes([]);
        setTemplates([]);
        setChatPeople([]);
        setOpportunityPeople([]);
        setRelationshipPeople([]);
        setWatchlistPeople([]);
        setWorkspaceMembersByUid({});
        setSignedInUserBoringAvatar(undefined);
        setChatPeopleLoading(false);
        setOpportunityPeopleLoading(false);
        return;
      }

      setAuthReady(false);

      void resolveWorkspaceContext(nextUser)
        .then((context) => {
          setWorkspaceContext(context);
          setWorkspaceError("");
          setAuthReady(true);
        })
        .catch((error) => {
          console.error(
            "Notes Organisation / WorkSpace could not be resolved:",
            error,
          );
          setWorkspaceContext(null);
          setWorkspaceError(
            error instanceof Error
              ? error.message
              : "Your Bantico Organisation / WorkSpace could not be found.",
          );
          setChatPeopleLoading(false);
          setOpportunityPeopleLoading(false);
          setAuthReady(true);
        });
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    const uid = authUser?.uid;

    if (!uid || !workspaceContext) {
      setSignedInUserName(resolveSignedInUserName({}, authUser));
      setSignedInUserAvatar(resolveSignedInUserAvatar({}, authUser));
      setSignedInUserBoringAvatar(undefined);
      return;
    }

    const unsubscribe = onSnapshot(
      doc(getWorkspaceRef(workspaceContext), "People", uid),
      (snapshot) => {
        const profileData = snapshot.exists() ? snapshot.data() : {};

        setSignedInUserName(
          resolveSignedInUserName(profileData, authUser),
        );
        setSignedInUserAvatar(
          resolveSignedInUserAvatar(profileData, authUser),
        );
        setSignedInUserBoringAvatar(
          normalizeBoringAvatar(profileData.boringAvatar),
        );
      },
      (error) => {
        console.warn(
          "Organisation profile could not be loaded for Notes.",
          error,
        );
        setSignedInUserName(resolveSignedInUserName({}, authUser));
        setSignedInUserAvatar(resolveSignedInUserAvatar({}, authUser));
        setSignedInUserBoringAvatar(undefined);
      },
    );

    return () => unsubscribe();
  }, [
    authUser?.displayName,
    authUser?.email,
    authUser?.photoURL,
    authUser?.uid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) {
      setWorkspaceMembersByUid({});
      return;
    }

    const unsubscribe = onSnapshot(
      collection(getWorkspaceRef(workspaceContext), "People"),
      (snapshot) => {
        const nextMembers: Record<string, WorkspaceMemberProfile> = {};

        snapshot.docs.forEach((memberDocument) => {
          const member = normalizeWorkspaceMemberProfile(
            memberDocument.id,
            memberDocument.data(),
          );

          if (!member.id) return;

          // Keep both keys. The document path is People/{uid}, while older
          // documents may also carry uid/personId fields internally.
          nextMembers[memberDocument.id] = member;
          nextMembers[member.id] = member;
        });

        setWorkspaceMembersByUid(nextMembers);
      },
      (error) => {
        console.warn(
          "Organisation People could not be loaded for Notes avatars.",
          error,
        );
        setWorkspaceMembersByUid({});
      },
    );

    return () => unsubscribe();
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);


  useEffect(() => {
    if (usernamesMissingAvatars.length === 0) return;

    const abortController = new AbortController();
    const usernames = usernamesMissingAvatars.slice(0, 60);

    usernames.forEach((username) => {
      AVATAR_LOOKUPS_ATTEMPTED.add(username.toLowerCase());
    });

    const loadAvatars = async () => {
      const loadedAvatars: Record<string, string> = {};
      const concurrency = 4;

      for (let index = 0; index < usernames.length; index += concurrency) {
        const batch = usernames.slice(index, index + concurrency);
        const results = await Promise.allSettled(
          batch.map(async (username) => ({
            username,
            avatarUrl: await fetchRedditAvatar(
              username,
              abortController.signal,
            ),
          })),
        );

        for (const result of results) {
          if (result.status === "fulfilled") {
            loadedAvatars[result.value.username.toLowerCase()] =
              result.value.avatarUrl;
          }
        }

        if (abortController.signal.aborted) return;
      }

      setRedditAvatarOverrides((current) => ({
        ...current,
        ...loadedAvatars,
      }));
    };

    void loadAvatars().catch((error: unknown) => {
      if (error instanceof DOMException && error.name === "AbortError") return;
      console.warn("Reddit profile images could not be loaded.", error);
    });

    return () => abortController.abort();
  }, [usernamesMissingAvatars]);

  useEffect(() => {
    if (!authReady) return;

    if (!authUser?.uid || !workspaceContext) {
      setChatPeople([]);
      setChatPeopleLoading(false);

      if (!authUser?.uid) {
        setChatPeopleError("Sign in to load people from your chats.");
      }

      return;
    }

    setChatPeopleLoading(true);
    setChatPeopleError("");

    return onSnapshot(
      collection(getWorkspaceRef(workspaceContext), "redditChats"),
      (snapshot) => {
        setChatPeople(
          snapshot.docs
            .map((conversation) =>
              chatDocumentToRecord(
                conversation.id,
                conversation.data(),
              ),
            )
            .filter(
              (record): record is RecordItem => Boolean(record),
            ),
        );
        setChatPeopleLoading(false);
      },
      (error) => {
        console.error(
          "People could not be loaded from Organisation chats:",
          error,
        );
        setChatPeople([]);
        setChatPeopleLoading(false);
        setChatPeopleError("People from Chats could not be loaded.");
      },
    );
  }, [
    authReady,
    authUser?.uid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!authReady) return;

    if (!authUser?.uid || !workspaceContext) {
      setOpportunityPeople([]);
      setOpportunityPeopleLoading(false);

      if (!authUser?.uid) {
        setOpportunityPeopleError(
          "Sign in to load people from your Opportunity feed.",
        );
      }

      return;
    }

    setOpportunityPeopleLoading(true);
    setOpportunityPeopleError("");

    const workspaceRef = getWorkspaceRef(workspaceContext);
    let resultUnsubscribers: Array<() => void> = [];
    const resultBuckets = new Map<string, RecordItem[]>();
    const loadedSearches = new Set<string>();

    const publish = (searchCount: number) => {
      setOpportunityPeople(
        mergeRecords(Array.from(resultBuckets.values()).flat()),
      );

      if (loadedSearches.size >= searchCount) {
        setOpportunityPeopleLoading(false);
      }
    };

    const trackedSearchesUnsubscribe = onSnapshot(
      collection(workspaceRef, "trackedSearches"),
      (snapshot) => {
        resultUnsubscribers.forEach((unsubscribe) => unsubscribe());
        resultUnsubscribers = [];
        resultBuckets.clear();
        loadedSearches.clear();

        const visibleSearches = snapshot.docs.filter((trackedSearch) => {
          const status =
            cleanText(trackedSearch.data().status).toLowerCase();

          return status !== "deleted" && status !== "archived";
        });

        if (visibleSearches.length === 0) {
          setOpportunityPeople([]);
          setOpportunityPeopleLoading(false);
          return;
        }

        resultUnsubscribers = visibleSearches.map((trackedSearch) =>
          onSnapshot(
            collection(
              workspaceRef,
              "trackedSearches",
              trackedSearch.id,
              "results",
            ),
            (resultsSnapshot) => {
              resultBuckets.set(
                trackedSearch.id,
                resultsSnapshot.docs
                  .map((result) =>
                    opportunityDocumentToRecord(
                      result.id,
                      result.data(),
                    ),
                  )
                  .filter(
                    (record): record is RecordItem => Boolean(record),
                  ),
              );
              loadedSearches.add(trackedSearch.id);
              publish(visibleSearches.length);
            },
            (error) => {
              console.error(
                `People could not be loaded from tracked search ${trackedSearch.id}:`,
                error,
              );
              resultBuckets.set(trackedSearch.id, []);
              loadedSearches.add(trackedSearch.id);
              setOpportunityPeopleError(
                "Some people from Opportunity feed could not be loaded.",
              );
              publish(visibleSearches.length);
            },
          ),
        );
      },
      (error) => {
        console.error(
          "Organisation tracked searches could not be loaded:",
          error,
        );
        setOpportunityPeople([]);
        setOpportunityPeopleLoading(false);
        setOpportunityPeopleError(
          "People from Opportunity feed could not be loaded.",
        );
      },
    );

    return () => {
      trackedSearchesUnsubscribe();
      resultUnsubscribers.forEach((unsubscribe) => unsubscribe());
    };
  }, [
    authReady,
    authUser?.uid,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!workspaceContext) {
      setRelationshipPeople([]);
      setWatchlistPeople([]);
      return;
    }

    const workspaceRef = getWorkspaceRef(workspaceContext);

    const unsubscribeRelationships = onSnapshot(
      collection(workspaceRef, "relationships"),
      (snapshot) => {
        setRelationshipPeople(
          snapshot.docs
            .map((item) =>
              relationshipDocumentToRecord(
                item.id,
                item.data(),
                "Relationship",
              ),
            )
            .filter(
              (record): record is RecordItem => Boolean(record),
            ),
        );
      },
      (error) => {
        console.error(
          "Organisation relationships could not be loaded for Notes:",
          error,
        );
        setRelationshipPeople([]);
      },
    );

    const unsubscribeWatchlist = onSnapshot(
      collection(workspaceRef, "relationshipWatchlist"),
      (snapshot) => {
        setWatchlistPeople(
          snapshot.docs
            .filter((item) => {
              const data = item.data();
              const status = cleanText(data.status).toLowerCase();

              return (
                data.active !== false &&
                status !== "paused" &&
                status !== "removed" &&
                status !== "deleted"
              );
            })
            .map((item) =>
              relationshipDocumentToRecord(
                item.id,
                item.data(),
                "Watchlist",
              ),
            )
            .filter(
              (record): record is RecordItem => Boolean(record),
            ),
        );
      },
      (error) => {
        console.error(
          "Organisation Watchlist could not be loaded for Notes:",
          error,
        );
        setWatchlistPeople([]);
      },
    );

    return () => {
      unsubscribeRelationships();
      unsubscribeWatchlist();
    };
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  useEffect(() => {
    if (!authReady) return;

    if (!workspaceContext) {
      setNotes([]);
      setTemplates([]);
      return;
    }

    const workspaceRef = getWorkspaceRef(workspaceContext);
    const noteBuckets = new Map<string, NoteItem[]>();
    const relationshipNoteListeners =
      new Map<string, () => void>();
    const watchlistNoteListeners =
      new Map<string, () => void>();

    const publishNotes = () => {
      const deduped = new Map<string, NoteItem>();

      for (const item of Array.from(noteBuckets.values()).flat()) {
        const key =
          item.firestorePath ||
          `${item.kind || "notes"}:${item.id}`;
        deduped.set(key, item);
      }

      const all = Array.from(deduped.values()).sort(
        (first, second) =>
          (second.updatedAtMs || second.createdAtMs || 0) -
          (first.updatedAtMs || first.createdAtMs || 0),
      );

      setNotes(all.filter((item) => item.kind !== "templates"));
      setTemplates(all.filter((item) => item.kind === "templates"));
    };

    const clearNested = (
      listeners: Map<string, () => void>,
      prefix: string,
    ) => {
      listeners.forEach((unsubscribe) => unsubscribe());
      listeners.clear();

      Array.from(noteBuckets.keys()).forEach((key) => {
        if (key.startsWith(prefix)) {
          noteBuckets.delete(key);
        }
      });
    };

    const unsubscribeWorkspaceNotes = onSnapshot(
      collection(workspaceRef, "notes"),
      (snapshot) => {
        noteBuckets.set(
          "workspace",
          snapshot.docs.map((item) =>
            normalizeNoteFromFirestore(
              item.id,
              item.data(),
              {
                firestorePath:
                  item.ref.path,
                fallbackRecord:
                  selfRecord ||
                  undefined,
              },
            ),
          ),
        );
        publishNotes();
      },
      (error) => {
        console.error(
          "Organisation workspace notes could not be loaded:",
          error,
        );
        noteBuckets.set("workspace", []);
        publishNotes();
      },
    );

    const unsubscribeRelationships = onSnapshot(
      collection(workspaceRef, "relationships"),
      (snapshot) => {
        clearNested(
          relationshipNoteListeners,
          "relationship:",
        );

        snapshot.docs.forEach((relationshipDocument) => {
          const fallbackRecord =
            relationshipDocumentToRecord(
              relationshipDocument.id,
              relationshipDocument.data(),
              "Relationship",
            ) || undefined;

          const bucketKey =
            `relationship:${relationshipDocument.id}`;

          const unsubscribe = onSnapshot(
            collection(
              workspaceRef,
              "relationships",
              relationshipDocument.id,
              "notes",
            ),
            (notesSnapshot) => {
              noteBuckets.set(
                bucketKey,
                notesSnapshot.docs.map((item) =>
                  normalizeNoteFromFirestore(
                    item.id,
                    item.data(),
                    {
                      firestorePath: item.ref.path,
                      fallbackRecord,
                    },
                  ),
                ),
              );
              publishNotes();
            },
            (error) => {
              console.error(
                `Relationship notes could not be loaded for ${relationshipDocument.id}:`,
                error,
              );
              noteBuckets.set(bucketKey, []);
              publishNotes();
            },
          );

          relationshipNoteListeners.set(
            relationshipDocument.id,
            unsubscribe,
          );
        });

        publishNotes();
      },
    );

    const unsubscribeWatchlist = onSnapshot(
      collection(workspaceRef, "relationshipWatchlist"),
      (snapshot) => {
        clearNested(
          watchlistNoteListeners,
          "watchlist:",
        );

        snapshot.docs.forEach((watchlistDocument) => {
          const fallbackRecord =
            relationshipDocumentToRecord(
              watchlistDocument.id,
              watchlistDocument.data(),
              "Watchlist",
            ) || undefined;

          const bucketKey =
            `watchlist:${watchlistDocument.id}`;

          const unsubscribe = onSnapshot(
            collection(
              workspaceRef,
              "relationshipWatchlist",
              watchlistDocument.id,
              "notes",
            ),
            (notesSnapshot) => {
              noteBuckets.set(
                bucketKey,
                notesSnapshot.docs.map((item) =>
                  normalizeNoteFromFirestore(
                    item.id,
                    item.data(),
                    {
                      firestorePath: item.ref.path,
                      fallbackRecord,
                    },
                  ),
                ),
              );
              publishNotes();
            },
            (error) => {
              console.error(
                `Watchlist notes could not be loaded for ${watchlistDocument.id}:`,
                error,
              );
              noteBuckets.set(bucketKey, []);
              publishNotes();
            },
          );

          watchlistNoteListeners.set(
            watchlistDocument.id,
            unsubscribe,
          );
        });

        publishNotes();
      },
    );

    return () => {
      unsubscribeWorkspaceNotes();
      unsubscribeRelationships();
      unsubscribeWatchlist();
      relationshipNoteListeners.forEach(
        (unsubscribe) => unsubscribe(),
      );
      watchlistNoteListeners.forEach(
        (unsubscribe) => unsubscribe(),
      );
    };
  }, [
    authReady,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
    selfRecord,
  ]);

  useEffect(() => {
    function closeFloatingMenus(event: MouseEvent) {
      const target = event.target as Node;

      if (viewSettingsRef.current?.contains(target)) return;
      if (sortRef.current?.contains(target)) return;
      if (exportMenuRef.current?.contains(target)) return;

      setShowViewSettings(false);
      setViewSettingsPanel("main");
      setShowSortMenu(false);
      setShowExportMenu(false);
    }

    function closeFloatingMenusOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;

      setShowViewSettings(false);
      setViewSettingsPanel("main");
      setShowSortMenu(false);
      setShowExportMenu(false);
    }

    document.addEventListener("mousedown", closeFloatingMenus);
    document.addEventListener("keydown", closeFloatingMenusOnEscape);

    return () => {
      document.removeEventListener("mousedown", closeFloatingMenus);
      document.removeEventListener("keydown", closeFloatingMenusOnEscape);
    };
  }, []);

  async function saveNoteToFirebase(
    note: NoteItem,
    kind: NotesTab,
    options: { isNew?: boolean } = {},
  ) {
    if (!workspaceContext || !note.id) {
      return false;
    }

    const isTemplate = kind === "templates";
    const activeUserUid = authUser?.uid || "";
    const cleanRecord = cleanRecordForFirestore(note.record);
    const isSelfRecord =
      cleanRecord.source === "You" ||
      cleanRecord.id.startsWith("self_");

    const firestorePath =
      note.firestorePath ||
      getNoteFirestorePath(
        workspaceContext,
        note.record,
        note.id,
        kind,
      );

    const noteRef = doc(db, firestorePath);

    const payload: Record<string, unknown> = {
      id: note.id,
      noteId: note.id,
      kind,
      noteKind: isTemplate ? "template" : "note",
      type: isTemplate ? "template" : "client_note",
      templateMode: isTemplate,
      title:
        note.title ||
        (isTemplate ? "Untitled template" : "Untitled note"),
      titleHtml: note.titleHtml || "",
      body: note.body || "",
      bodyHtml: note.bodyHtml || note.htmlPreview || "",
      htmlPreview: note.htmlPreview || note.bodyHtml || "",
      textPreview:
        note.textPreview ||
        stripHtml(
          note.htmlPreview ||
            note.bodyHtml ||
            note.body ||
            "",
        ),
      ...(note.previewTable
        ? {
            blocks: [
              {
                type: "table",
                table: {
                  columns: Object.fromEntries(
                    note.previewTable.headers.map((header, index) => [
                      `c${index}`,
                      header,
                    ]),
                  ),
                  rows: Object.fromEntries(
                    note.previewTable.rows.map((row, rowIndex) => [
                      `r${rowIndex}`,
                      {
                        cells: Object.fromEntries(
                          note.previewTable!.headers.map((_, columnIndex) => [
                            `c${columnIndex}`,
                            row[columnIndex] || "",
                          ]),
                        ),
                      },
                    ]),
                  ),
                },
              },
            ],
          }
        : {}),
      favorite: note.favorite === true,
      record: cleanRecord,
      recordId: cleanRecord.id,
      recordName: cleanRecord.name,
      recordType: cleanRecord.type,
      recordDomain: cleanRecord.domain,
      firestoreRecordId: cleanRecord.firestoreRecordId,
      firestoreRecordCollection:
        cleanRecord.firestoreRecordCollection,
      relationshipId:
        cleanRecord.firestoreRecordCollection === "relationships"
          ? cleanRecord.firestoreRecordId
          : "",
      watchlistId:
        cleanRecord.firestoreRecordCollection ===
        "relationshipWatchlist"
          ? cleanRecord.firestoreRecordId
          : "",
      relatedTo:
        cleanRecord.type === "Person"
          ? cleanRecord.name
          : "Unassigned",
      redditUsername:
        cleanRecord.type === "Person" && !isSelfRecord
          ? cleanRecord.name
          : "",
      company:
        cleanRecord.type === "Company"
          ? cleanRecord.name
          : "No company",
      companyName:
        cleanRecord.type === "Company"
          ? cleanRecord.name
          : "",
      companyDomain:
        cleanRecord.type === "Company"
          ? cleanRecord.domain
          : "",
      logoUrl: cleanRecord.logoUrl,
      recordSource: cleanRecord.source,
      recordProfileUrl: cleanRecord.profileUrl,
      createdLabel: note.createdLabel || "Today",
      authorName: currentUserName,
      authorSeed: currentUserSeed,
      organisationId: workspaceContext.organisationId,
      workspaceId: workspaceContext.workspaceId,
      updatedAt: serverTimestamp(),
      updatedByUid: activeUserUid,
    };

    if (options.isNew) {
      payload.createdAt = serverTimestamp();
      payload.createdByUid = activeUserUid;
    }

    try {
      await setDoc(noteRef, payload, { merge: true });
      return true;
    } catch (error) {
      console.error(
        "Failed to save Organisation note to Firebase:",
        error,
      );
      return false;
    }
  }

  function normalizeImportedRecord(value: unknown): RecordItem {
    const data =
      value && typeof value === "object" && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {};

    const importedName = cleanText(data.name);
    const importedId = cleanText(data.id);
    const normalizedImportedName = importedName.toLowerCase();

    const hasRealImportedRecord =
      Boolean(importedName) &&
      ![
        "no record",
        "unassigned",
        "none",
      ].includes(normalizedImportedName);

    // Imported files are personal notes by default.
    // Only keep another relation when the imported data explicitly names one.
    if (!hasRealImportedRecord) {
      const currentAuthUser =
        authUser || auth.currentUser;
      const currentUid =
        currentAuthUser?.uid || "";
      const currentName =
        currentUserName ||
        currentAuthUser?.displayName ||
        currentAuthUser?.email ||
        "You";

      return selfRecord
        ? {
            ...selfRecord,
            name: currentName,
            source: "You",
          }
        : {
            id: currentUid
              ? `self_${currentUid}`
              : "self_current_user",
            name: currentName,
            domain: "",
            type: "Person",
            logoUrl:
              currentUserProfile.profileImageUrl,
            boringAvatar:
              currentUserProfile.boringAvatar,
            workspaceMemberUid:
              currentUid,
            source: "You",
            profileUrl: "",
          };
    }

    const type =
      cleanText(data.type).toLowerCase() === "person"
        ? "Person"
        : "Company";

    const name =
      importedName ||
      (type === "Person" ? "Imported person" : "No record");

    const domain =
      type === "Company"
        ? normalizeDomain(cleanText(data.domain))
        : "";

    return {
      id:
        importedId ||
        `imported_${safeNoteIdPart(domain || name)}`,
      name:
        type === "Person"
          ? normalizeRedditUsername(name) || "Imported person"
          : name,
      domain,
      type,
      logoUrl: normalizeAvatarUrl(data.logoUrl),
      source: "Imported",
      profileUrl: cleanText(data.profileUrl),
      // Imported notes live in the workspace-level notes collection.
      // We intentionally do not reuse relationship/watchlist Firestore IDs
      // from another workspace.
      firestoreRecordId: "",
      firestoreRecordCollection: undefined,
      workspaceMemberUid: "",
    };
  }

  function buildImportedNote(
    value: unknown,
    index: number,
    fallbackTitle = "Imported note",
  ): NoteItem | null {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return null;
    }

    const data = value as Record<string, unknown>;
    const now = Date.now();
    const noteId =
      `note_import_${now}_${index}_${Math.random()
        .toString(36)
        .slice(2, 8)}`;

    const title =
      cleanText(data.title) ||
      fallbackTitle ||
      "Imported note";

    const body =
      cleanText(data.body) ||
      cleanText(data.textPreview) ||
      "";

    const bodyHtml =
      cleanText(data.bodyHtml) ||
      cleanText(data.htmlPreview) ||
      "";

    const record = normalizeImportedRecord(data.record);
    const previewTable =
      normalizePreviewTable(data.previewTable);

    return {
      id: noteId,
      title,
      titleHtml: cleanText(data.titleHtml),
      body,
      bodyHtml,
      htmlPreview:
        cleanText(data.htmlPreview) ||
        bodyHtml,
      textPreview:
        cleanText(data.textPreview) ||
        stripHtml(bodyHtml || body),
      previewTable,
      record,
      createdLabel: "Just now",
      favorite: data.favorite === true,
      kind: "notes",
      createdAtMs: now,
      updatedAtMs: now,
      authorName: currentUserName,
      authorSeed: currentUserSeed,
      firestorePath:
        workspaceContext
          ? getNoteFirestorePath(
              workspaceContext,
              record,
              noteId,
              "notes",
            )
          : "",
    };
  }

  function downloadNotesFile(
    blob: Blob,
    filename: string,
  ) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");

    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();

    window.setTimeout(
      () => URL.revokeObjectURL(url),
      0,
    );
  }

  function notePlainText(note: NoteItem) {
    return (
      cleanText(note.textPreview) ||
      stripHtml(
        note.bodyHtml ||
          note.htmlPreview ||
          note.body ||
          "",
      ) ||
      ""
    );
  }

  function notesAsRows() {
    return notes.map((note) => ({
      Title:
        note.title ||
        "Untitled note",
      Body: notePlainText(note),
      "Body HTML":
        note.bodyHtml ||
        note.htmlPreview ||
        "",
      "Record Name":
        note.record.name ||
        "",
      "Record Type":
        note.record.type ||
        "",
      "Record Domain":
        note.record.domain ||
        "",
      Favorite:
        note.favorite === true
          ? "Yes"
          : "No",
      "Created At":
        note.createdAtMs
          ? new Date(
              note.createdAtMs,
            ).toISOString()
          : "",
      "Updated At":
        note.updatedAtMs
          ? new Date(
              note.updatedAtMs,
            ).toISOString()
          : "",
    }));
  }

  function markNotesExported(
    format: NotesExportFormat,
  ) {
    const currentUser =
      auth.currentUser;

    if (!currentUser) return;

    identifyMixpanelUser(
      currentUser.uid,
    );

    trackMixpanel(
      "Notes Exported",
      {
        source: "notes",
        count: notes.length,
        format,
      },
    );
  }

  async function exportNotes(
    format: NotesExportFormat,
  ) {
    if (
      !notes.length ||
      exportingFormat
    ) {
      return;
    }

    setExportingFormat(format);
    setShowExportMenu(false);

    const date =
      new Date()
        .toISOString()
        .slice(0, 10);

    try {
      if (format === "json") {
        const payload: BanticoNotesExport = {
          format: "bantico-notes",
          version: 1,
          exportedAt:
            new Date().toISOString(),
          notes: notes.map(
            (note) => ({
              title:
                note.title ||
                "Untitled note",
              titleHtml:
                note.titleHtml ||
                "",
              body:
                note.body ||
                "",
              bodyHtml:
                note.bodyHtml ||
                "",
              htmlPreview:
                note.htmlPreview ||
                "",
              textPreview:
                note.textPreview ||
                buildNotePreview(
                  note,
                ),
              favorite:
                note.favorite ===
                true,
              record: {
                id: note.record.id,
                name: note.record.name,
                domain: note.record.domain,
                type: note.record.type,
                logoUrl: note.record.logoUrl,
                source: note.record.source,
                profileUrl: note.record.profileUrl,
                firestoreRecordId:
                  note.record.firestoreRecordId,
                firestoreRecordCollection:
                  note.record.firestoreRecordCollection,
                workspaceMemberUid:
                  note.record.workspaceMemberUid,
              },
            }),
          ),
        };

        downloadNotesFile(
          new Blob(
            [
              JSON.stringify(
                payload,
                null,
                2,
              ),
            ],
            {
              type:
                "application/json;charset=utf-8",
            },
          ),
          `bantico-notes-${date}.json`,
        );

        markNotesExported(
          format,
        );
        return;
      }

      if (format === "md") {
        const markdown =
          notes
            .map(
              (
                note,
                index,
              ) => {
                const recordName =
                  cleanText(
                    note.record.name,
                  );
                const body =
                  notePlainText(
                    note,
                  );

                return [
                  `# ${
                    note.title ||
                    `Note ${
                      index + 1
                    }`
                  }`,
                  recordName
                    ? `Record: ${recordName}`
                    : "",
                  "",
                  body,
                ]
                  .filter(
                    (
                      line,
                      lineIndex,
                    ) =>
                      lineIndex > 1 ||
                      Boolean(line),
                  )
                  .join("\n");
              },
            )
            .join(
              "\n\n---\n\n",
            );

        downloadNotesFile(
          new Blob(
            [markdown],
            {
              type:
                "text/markdown;charset=utf-8",
            },
          ),
          `bantico-notes-${date}.md`,
        );

        markNotesExported(
          format,
        );
        return;
      }

      if (
        format === "csv" ||
        format === "xlsx"
      ) {
        const XLSX =
          await import("xlsx");

        const worksheet =
          XLSX.utils.json_to_sheet(
            notesAsRows(),
          );

        const workbook =
          XLSX.utils.book_new();

        XLSX.utils.book_append_sheet(
          workbook,
          worksheet,
          "Notes",
        );

        if (format === "csv") {
          const csv =
            XLSX.utils.sheet_to_csv(
              worksheet,
            );

          downloadNotesFile(
            new Blob(
              [csv],
              {
                type:
                  "text/csv;charset=utf-8",
              },
            ),
            `bantico-notes-${date}.csv`,
          );
        } else {
          const workbookBytes =
            XLSX.write(
              workbook,
              {
                bookType: "xlsx",
                type: "array",
              },
            );

          downloadNotesFile(
            new Blob(
              [workbookBytes],
              {
                type:
                  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
              },
            ),
            `bantico-notes-${date}.xlsx`,
          );
        }

        markNotesExported(
          format,
        );
        return;
      }

      if (format === "docx") {
        const docx =
          await import("docx");

        const children: Array<
          InstanceType<
            typeof docx.Paragraph
          >
        > = [];

        notes.forEach(
          (
            note,
            noteIndex,
          ) => {
            children.push(
              new docx.Paragraph({
                text:
                  note.title ||
                  `Note ${
                    noteIndex + 1
                  }`,
                heading:
                  docx.HeadingLevel
                    .HEADING_1,
              }),
            );

            const recordName =
              cleanText(
                note.record.name,
              );

            if (recordName) {
              children.push(
                new docx.Paragraph({
                  children: [
                    new docx.TextRun({
                      text:
                        "Record: ",
                      bold: true,
                    }),
                    new docx.TextRun(
                      recordName,
                    ),
                  ],
                }),
              );
            }

            const body =
              notePlainText(
                note,
              );

            const paragraphs =
              body
                .split(
                  /\n{2,}/,
                )
                .map(
                  (
                    paragraph,
                  ) =>
                    paragraph.trim(),
                )
                .filter(Boolean);

            (
              paragraphs.length
                ? paragraphs
                : [""]
            ).forEach(
              (
                paragraph,
              ) => {
                children.push(
                  new docx.Paragraph({
                    text:
                      paragraph,
                  }),
                );
              },
            );

            if (
              noteIndex <
              notes.length - 1
            ) {
              children.push(
                new docx.Paragraph({
                  children: [
                    new docx.TextRun(
                      "",
                    ),
                  ],
                  pageBreakBefore:
                    true,
                }),
              );
            }
          },
        );

        const wordDocument =
          new docx.Document({
            sections: [
              {
                properties: {},
                children,
              },
            ],
          });

        const blob =
          await docx.Packer.toBlob(
            wordDocument,
          );

        downloadNotesFile(
          blob,
          `bantico-notes-${date}.docx`,
        );

        markNotesExported(
          format,
        );
      }
    } catch (error) {
      console.error(
        "Could not export notes:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not export notes.",
      );
    } finally {
      setExportingFormat(
        null,
      );
    }
  }

  function normalizeImportedRow(
    value: unknown,
  ) {
    if (
      !value ||
      typeof value !==
        "object" ||
      Array.isArray(value)
    ) {
      return null;
    }

    const row =
      value as Record<
        string,
        unknown
      >;

    const normalized =
      new Map<
        string,
        unknown
      >();

    Object.entries(
      row,
    ).forEach(
      ([key, cell]) => {
        normalized.set(
          key
            .trim()
            .toLowerCase()
            .replace(
              /[\s_-]+/g,
              "",
            ),
          cell,
        );
      },
    );

    const readCell = (
      keys: string[],
    ) => {
      for (
        const key of keys
      ) {
        const cell =
          normalized.get(
            key.replace(
              /[\s_-]+/g,
              "",
            ),
          );

        const clean =
          cleanText(cell);

        if (clean) {
          return clean;
        }
      }

      return "";
    };

    const title =
      readCell([
        "title",
        "notetitle",
        "name",
        "subject",
        "heading",
      ]);

    const body =
      readCell([
        "body",
        "content",
        "note",
        "notes",
        "text",
        "description",
        "message",
      ]);

    const bodyHtml =
      readCell([
        "bodyhtml",
        "html",
        "contenthtml",
      ]);

    const recordName =
      readCell([
        "recordname",
        "record",
        "person",
        "company",
        "contact",
      ]);

    const recordTypeRaw =
      readCell([
        "recordtype",
        "type",
      ])
        .toLowerCase();

    const recordType:
      RecordType =
      recordTypeRaw ===
        "person"
        ? "Person"
        : "Company";

    const recordDomain =
      readCell([
        "recorddomain",
        "domain",
        "website",
      ]);

    const favoriteRaw =
      readCell([
        "favorite",
        "favourite",
        "starred",
      ])
        .toLowerCase();

    const fallbackBody =
      Object.entries(
        row,
      )
        .filter(
          ([, cell]) =>
            cleanText(cell),
        )
        .map(
          ([key, cell]) =>
            `${key}: ${cleanText(
              cell,
            )}`,
        )
        .join("\n");

    return {
      title:
        title ||
        "Imported note",
      body:
        body ||
        stripHtml(
          bodyHtml,
        ) ||
        fallbackBody,
      bodyHtml,
      textPreview:
        body ||
        stripHtml(
          bodyHtml,
        ) ||
        fallbackBody,
      favorite:
        [
          "yes",
          "true",
          "1",
          "starred",
        ].includes(
          favoriteRaw,
        ),
      record: {
        id:
          `imported_${
            safeNoteIdPart(
              recordDomain ||
                recordName ||
                "notes",
            )
          }`,
        name:
          recordName ||
          "No record",
        type:
          recordType,
        domain:
          recordType ===
          "Company"
            ? normalizeDomain(
                recordDomain,
              )
            : "",
        source:
          "Imported",
      },
    };
  }

  function parseImportedSpreadsheetNumber(
    value: string,
  ) {
    const raw =
      cleanText(value);

    if (!raw) return null;

    const withoutCurrency =
      raw
        .replace(
          /[$€£¥%]/g,
          "",
        )
        .replace(/\s+/g, "");

    let normalized =
      withoutCurrency;

    // 1,234.56 -> 1234.56
    if (
      /^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(
        normalized,
      )
    ) {
      normalized =
        normalized.replace(
          /,/g,
          "",
        );
    }
    // 1.234,56 -> 1234.56
    else if (
      /^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(
        normalized,
      )
    ) {
      normalized =
        normalized
          .replace(
            /\./g,
            "",
          )
          .replace(
            ",",
            ".",
          );
    }
    // 1234,56 -> 1234.56
    else if (
      /^-?\d+,\d+$/.test(
        normalized,
      )
    ) {
      normalized =
        normalized.replace(
          ",",
          ".",
        );
    }

    if (
      !/^-?\d+(\.\d+)?$/.test(
        normalized,
      )
    ) {
      return null;
    }

    const number =
      Number(normalized);

    return Number.isFinite(
      number,
    )
      ? number
      : null;
  }

  function formatImportedSpreadsheetCell(
    value: string,
    header: string,
  ) {
    const raw =
      cleanText(value);

    if (!raw) return "";

    const number =
      parseImportedSpreadsheetNumber(
        raw,
      );

    if (number === null) {
      return raw;
    }

    const headerText =
      cleanText(header)
        .toLowerCase();

    const isPercent =
      raw.includes("%") ||
      headerText.includes("%") ||
      headerText.includes(
        "percent",
      ) ||
      headerText.includes(
        "margin",
      );

    if (isPercent) {
      const percentValue =
        raw.includes("%")
          ? number
          : Math.abs(number) <= 1
            ? number * 100
            : number;

      return new Intl.NumberFormat(
        "en-US",
        {
          minimumFractionDigits:
            Number.isInteger(
              percentValue,
            )
              ? 0
              : 2,
          maximumFractionDigits:
            2,
        },
      ).format(percentValue) + "%";
    }

    const currency =
      header.includes("$") ||
      /\busd\b/i.test(header)
        ? "USD"
        : header.includes("€") ||
            /\beur\b/i.test(
              header,
            )
          ? "EUR"
          : header.includes("£") ||
              /\bgbp\b/i.test(
                header,
              )
            ? "GBP"
            : null;

    if (currency) {
      return new Intl.NumberFormat(
        "en-US",
        {
          style: "currency",
          currency,
          minimumFractionDigits:
            0,
          maximumFractionDigits:
            2,
        },
      ).format(number);
    }

    return new Intl.NumberFormat(
      "en-US",
      {
        minimumFractionDigits:
          Number.isInteger(number)
            ? 0
            : 2,
        maximumFractionDigits:
          2,
      },
    ).format(number);
  }

  async function readSpreadsheetSheets(
    file: File,
  ) {
    const XLSX =
      await import("xlsx");

    const workbook =
      XLSX.read(
        await file.arrayBuffer(),
        {
          type: "array",
          cellDates: true,
        },
      );

    const sheets: Array<{
      sheetName: string;
      headers: string[];
      rows: string[][];
    }> = [];

    workbook.SheetNames.forEach(
      (sheetName) => {
        const worksheet =
          workbook.Sheets[
            sheetName
          ];

        if (!worksheet) return;

        const matrix =
          XLSX.utils.sheet_to_json<
            unknown[]
          >(
            worksheet,
            {
              header: 1,
              defval: "",
              raw: false,
            },
          );

        const nonEmptyRows =
          matrix
            .map((row) =>
              Array.isArray(row)
                ? row.map((cell) =>
                    cleanText(cell),
                  )
                : [],
            )
            .filter((row) =>
              row.some(Boolean),
            );

        if (!nonEmptyRows.length) {
          return;
        }

        const width =
          Math.max(
            ...nonEmptyRows.map(
              (row) =>
                row.length,
            ),
          );

        const firstRow =
          nonEmptyRows[0] ||
          [];

        const headers =
          Array.from(
            {
              length: width,
            },
            (_, index) => {
              const value =
                cleanText(
                  firstRow[index],
                );

              return (
                value ||
                `Column ${index + 1}`
              );
            },
          );

        const dataRows =
          nonEmptyRows
            .slice(1)
            .map((row) =>
              headers.map(
                (header, index) =>
                  formatImportedSpreadsheetCell(
                    cleanText(
                      row[index],
                    ),
                    header,
                  ),
              ),
            )
            .filter((row) =>
              row.some(Boolean),
            );

        sheets.push({
          sheetName,
          headers,
          rows: dataRows,
        });
      },
    );

    return sheets;
  }

  function spreadsheetTableToText(
    table: NotePreviewTable,
  ) {
    const escapeCell = (
      value: string,
    ) =>
      value
        .replace(/\r?\n/g, " ")
        .trim();

    const lines = [
      table.headers
        .map(escapeCell)
        .join(" | "),
      table.headers
        .map(() => "---")
        .join(" | "),
      ...table.rows.map(
        (row) =>
          table.headers
            .map(
              (_, index) =>
                escapeCell(
                  row[index] ||
                    "",
                ),
            )
            .join(" | "),
      ),
    ];

    return lines.join("\n");
  }

  async function readDocxNote(
    file: File,
  ) {
    const mammoth =
      await import("mammoth");

    const arrayBuffer =
      await file.arrayBuffer();

    const [
      htmlResult,
      textResult,
    ] =
      await Promise.all([
        mammoth.convertToHtml({
          arrayBuffer,
        }),
        mammoth.extractRawText({
          arrayBuffer,
        }),
      ]);

    return {
      title:
        file.name.replace(
          /\.docx$/i,
          "",
        ) ||
        "Imported Word document",
      body:
        cleanText(
          textResult.value,
        ),
      bodyHtml:
        cleanText(
          htmlResult.value,
        ),
      htmlPreview:
        cleanText(
          htmlResult.value,
        ),
      textPreview:
        cleanText(
          textResult.value,
        ),
      record: {
        id:
          "imported-docx",
        name:
          "No record",
        type:
          "Company",
        source:
          "Imported",
      },
    };
  }

  async function importNotesFromFiles(
    event: ChangeEvent<HTMLInputElement>,
  ) {
    const files =
      Array.from(
        event.target.files ||
          [],
      );

    event.target.value =
      "";

    if (
      !files.length ||
      !workspaceContext ||
      importingNotes ||
      importInFlightRef.current
    ) {
      return;
    }

    importInFlightRef.current =
      true;

    setImportingNotes(
      true,
    );

    try {
      const imported:
        NoteItem[] = [];

      for (
        const file of files
      ) {
        const lowerName =
          file.name.toLowerCase();

        if (
          lowerName.endsWith(
            ".json",
          )
        ) {
          const parsed =
            JSON.parse(
              await file.text(),
            ) as unknown;

          const rawNotes =
            Array.isArray(
              parsed,
            )
              ? parsed
              : parsed &&
                  typeof parsed ===
                    "object" &&
                  Array.isArray(
                    (
                      parsed as {
                        notes?: unknown;
                      }
                    ).notes,
                  )
                ? (
                    parsed as {
                      notes:
                        unknown[];
                    }
                  ).notes
                : [];

          if (
            !rawNotes.length
          ) {
            throw new Error(
              `${file.name} does not contain any notes.`,
            );
          }

          rawNotes.forEach(
            (
              rawNote,
              index,
            ) => {
              const note =
                buildImportedNote(
                  rawNote,
                  imported.length +
                    index,
                );

              if (note) {
                imported.push(
                  note,
                );
              }
            },
          );

          continue;
        }

        if (
          lowerName.endsWith(
            ".docx",
          )
        ) {
          const rawNote =
            await readDocxNote(
              file,
            );

          const note =
            buildImportedNote(
              rawNote,
              imported.length,
              rawNote.title,
            );

          if (note) {
            imported.push(
              note,
            );
          }

          continue;
        }

        if (
          lowerName.endsWith(
            ".csv",
          ) ||
          lowerName.endsWith(
            ".xlsx",
          ) ||
          lowerName.endsWith(
            ".xls",
          ) ||
          lowerName.endsWith(
            ".ods",
          )
        ) {
          const sheets =
            await readSpreadsheetSheets(
              file,
            );

          if (
            !sheets.length
          ) {
            throw new Error(
              `${file.name} does not contain any spreadsheet data.`,
            );
          }

          const baseTitle =
            file.name.replace(
              /\.(csv|xlsx|xls|ods)$/i,
              "",
            ) ||
            "Imported spreadsheet";

          sheets.forEach(
            (
              sheet,
              sheetIndex,
            ) => {
              const previewTable: NotePreviewTable = {
                headers:
                  sheet.headers,
                rows:
                  sheet.rows,
              };

              const title =
                sheets.length > 1
                  ? `${baseTitle} — ${sheet.sheetName}`
                  : baseTitle;

              const note =
                buildImportedNote(
                  {
                    title,
                    body:
                      spreadsheetTableToText(
                        previewTable,
                      ),
                    textPreview:
                      spreadsheetTableToText(
                        previewTable,
                      ),
                    previewTable,
                    record: {
                      id:
                        "imported-spreadsheet",
                      name:
                        "No record",
                      type:
                        "Company",
                      source:
                        "Imported",
                    },
                  },
                  imported.length +
                    sheetIndex,
                  title,
                );

              if (note) {
                imported.push(
                  note,
                );
              }
            },
          );

          continue;
        }

        if (
          lowerName.endsWith(
            ".md",
          ) ||
          lowerName.endsWith(
            ".markdown",
          ) ||
          lowerName.endsWith(
            ".txt",
          )
        ) {
          const content =
            await file.text();

          const title =
            file.name.replace(
              /\.(md|markdown|txt)$/i,
              "",
            ) ||
            "Imported note";

          const note =
            buildImportedNote(
              {
                title,
                body: content,
                textPreview:
                  content,
                record: {
                  id:
                    "imported-notes",
                  name:
                    "No record",
                  type:
                    "Company",
                  source:
                    "Imported",
                },
              },
              imported.length,
              title,
            );

          if (note) {
            imported.push(
              note,
            );
          }

          continue;
        }

        if (
          lowerName.endsWith(
            ".doc",
          )
        ) {
          throw new Error(
            `${file.name} is an old .doc Word file. Save it as .docx first, then import it.`,
          );
        }

        throw new Error(
          `Unsupported file type: ${file.name}`,
        );
      }

      if (
        !imported.length
      ) {
        throw new Error(
          "No notes could be imported.",
        );
      }

      const savedNotes:
        NoteItem[] = [];

      for (
        const note of imported
      ) {
        const saved =
          await saveNoteToFirebase(
            note,
            "notes",
            {
              isNew: true,
            },
          );

        if (saved) {
          savedNotes.push(
            note,
          );
        }
      }

      if (
        !savedNotes.length
      ) {
        throw new Error(
          "The notes were read, but none could be saved.",
        );
      }

      setNotes(
        (current) => {
          const existingIds =
            new Set(
              current.map(
                (item) =>
                  item.id,
              ),
            );

          return [
            ...savedNotes.filter(
              (item) =>
                !existingIds.has(
                  item.id,
                ),
            ),
            ...current,
          ];
        },
      );

      setActiveTab(
        "notes",
      );

      const currentUser =
        auth.currentUser;

      if (currentUser) {
        identifyMixpanelUser(
          currentUser.uid,
        );

        trackMixpanel(
          "Notes Imported",
          {
            source: "notes",
            count:
              savedNotes.length,
            fileCount:
              files.length,
          },
        );
      }

      if (
        savedNotes.length !==
        imported.length
      ) {
        window.alert(
          `Imported ${savedNotes.length} of ${imported.length} notes. Some notes could not be saved.`,
        );
      }
    } catch (error) {
      console.error(
        "Could not import notes:",
        error,
      );

      window.alert(
        error instanceof Error
          ? error.message
          : "Could not import notes.",
      );
    } finally {
      importInFlightRef.current =
        false;

      setImportingNotes(
        false,
      );
    }
  }

  function createNote() {
    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Note Create Opened",
        {
          source: "notes",
        },
      );
    }

    setEditorOpen(false);
    setEditorMode("notes");
    setSelectedRecord(null);
    setActiveNoteId("");
    setActiveTab("notes");

    window.setTimeout(() => {
      setRecordPickerOpen(true);
    }, 0);
  }

  function createTemplate() {
    const templateId = `template_${Date.now()}`;
    const nextTemplate: NoteItem = {
      id: templateId,
      title: "Untitled template",
      titleHtml: "",
      body: "",
      bodyHtml: "",
      htmlPreview: "",
      textPreview: "",
      record: TEMPLATE_RECORD,
      createdLabel: "Just now",
      kind: "templates",
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      authorName: currentUserName,
      authorSeed: currentUserSeed,
      firestorePath:
        workspaceContext
          ? getNoteFirestorePath(
              workspaceContext,
              TEMPLATE_RECORD,
              templateId,
              "templates",
            )
          : "",
    };

    setRecordPickerOpen(false);
    setEditorMode("templates");
    setSelectedRecord(TEMPLATE_RECORD);
    setActiveNoteId(templateId);
    setActiveTab("templates");
    setEditorOpen(true);

    setTemplates((current) => [nextTemplate, ...current]);

    void saveNoteToFirebase(
      nextTemplate,
      "templates",
      { isNew: true },
    ).then((saved) => {
      const currentUser =
        auth.currentUser;

      if (
        !saved ||
        !currentUser
      ) {
        return;
      }

      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Template Created",
        {
          source: "notes",
        },
      );
    });
  }

  function selectRecord(record: RecordItem) {
    const idPart = safeNoteIdPart(record.domain || record.id || record.name);
    const noteId = `note_${idPart}_${Date.now()}`;
    const nextNote: NoteItem = {
      id: noteId,
      title: "Untitled note",
      titleHtml: "",
      body: "",
      bodyHtml: "",
      htmlPreview: "",
      textPreview: "",
      record,
      createdLabel: "Just now",
      kind: "notes",
      createdAtMs: Date.now(),
      updatedAtMs: Date.now(),
      authorName: currentUserName,
      authorSeed: currentUserSeed,
      firestorePath:
        workspaceContext
          ? getNoteFirestorePath(
              workspaceContext,
              record,
              noteId,
              "notes",
            )
          : "",
    };

    setSelectedRecord(record);
    setActiveNoteId(noteId);
    setEditorMode("notes");
    setRecordPickerOpen(false);
    setEditorOpen(true);

    setNotes((current) => [nextNote, ...current]);

    void saveNoteToFirebase(
      nextNote,
      "notes",
      { isNew: true },
    ).then((saved) => {
      const currentUser =
        auth.currentUser;

      if (
        !saved ||
        !currentUser
      ) {
        return;
      }

      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Note Created",
        {
          source: "notes",
          recordType:
            record.type.toLowerCase(),
          recordSource:
            record.source ||
            "unknown",
        },
      );
    });
  }

  function openExistingNote(note: NoteItem) {
    const currentUser =
      auth.currentUser;
    const kind =
      note.kind === "templates"
        ? "template"
        : "note";

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Note Opened",
        {
          source: "notes",
          kind,
          recordType:
            note.record.type.toLowerCase(),
          recordSource:
            note.record.source ||
            "unknown",
          favorite:
            note.favorite === true,
          hasContent:
            Boolean(
              buildNotePreview(note) !==
                "No content yet",
            ),
        },
      );
    }

    setSelectedRecord(note.record);
    setActiveNoteId(note.id);
    setEditorMode(
      note.kind === "templates"
        ? "templates"
        : "notes",
    );
    setEditorOpen(true);
  }

  function changeNotesTab(
    nextTab: NotesTab,
  ) {
    if (nextTab === activeTab) {
      return;
    }

    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Notes Tab Viewed",
        {
          source: "notes",
          tab:
            nextTab === "templates"
              ? "templates"
              : "notes",
        },
      );
    }

    setActiveTab(nextTab);
  }

  function updateOpenNotePreview(
    noteId: string,
    patch: Partial<NoteItem>,
    kind: NotesTab,
  ) {
    const source = kind === "templates" ? templates : notes;
    const existingNote = source.find((item) => item.id === noteId);

    if (!existingNote) return;

    const updatedNote: NoteItem = {
      ...existingNote,
      ...patch,
      record: patch.record || existingNote.record,
      kind,
      updatedAtMs: Date.now(),
    };

    if (kind === "templates") {
      setTemplates((current) =>
        current.map((item) => (item.id === noteId ? updatedNote : item)),
      );
    } else {
      setNotes((current) =>
        current.map((item) => (item.id === noteId ? updatedNote : item)),
      );
    }

    // The detail editor may also save, but this parent-level write guarantees
    // every confirmed editor change is persisted to the same Firestore document.
    void saveNoteToFirebase(updatedNote, kind);
  }

  return (
    <div
      className={[
        "bantico-notes-shell relative h-full min-h-0 w-full overflow-hidden rounded-[18px] border border-[#F7F7F7] bg-[#F5F5F5] text-[var(--fg-3)] antialiased shadow-[0px_1px_4px_0px_rgba(20,20,20,0.15)]",
        "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
      ].join(" ")}
      style={
        {
          fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
          letterSpacing: "-0.02em",
          "--background": "#fff",
          "--background-subtle": "#fafafa",
          "--bg-1": "#fff",
          "--bg-2": "#f5f5f5",
          "--bg-3": "#f0f0f0",
          "--bg-4": "#e8e8e8",
          "--fg-1": "#b3b3b3",
          "--fg-2": "#999999",
          "--fg-3": "#666666",
          "--fg-4": "#181925",
          "--bg-a1": "rgba(0,0,0,0.03)",
          "--bg-a2": "rgba(0,0,0,0.05)",
          "--bg-a3": "rgba(0,0,0,0.08)",
          "--purple-2": "#dad9fc",
          "--purple-4": "#918df6",
        } as CSSProperties & Record<string, string>
      }
    >
      <style>{`
        .bantico-notes-shell {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-notes-shell::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }

        .bantico-notes-shell .hide-scrollbar,
        .bantico-notes-shell .notes-page-scroll {
          -ms-overflow-style: none;
          scrollbar-width: none;
        }

        .bantico-notes-shell .hide-scrollbar::-webkit-scrollbar,
        .bantico-notes-shell .notes-page-scroll::-webkit-scrollbar {
          width: 0px;
          height: 0px;
          display: none;
        }
      `}</style>

      <div className="flex h-full min-h-0 flex-col overflow-hidden bg-[#FAFAFA]">
        <header className="flex h-[48px] shrink-0 items-center gap-2 border-b border-black/[0.06] px-4">
          <TopTab
            active={activeTab === "notes"}
            onClick={() => changeNotesTab("notes")}
            icon={<FileText size={15} strokeWidth={2} />}
            label="Notes"
            count={notes.length}
          />

          <TopTab
            active={activeTab === "templates"}
            onClick={() => changeNotesTab("templates")}
            icon={<FileText size={15} strokeWidth={2} />}
            label="Templates"
            count={templates.length}
          />

          <div className="ml-auto flex items-center gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode("table")}
                className={[
                  "grid h-7 w-7 place-items-center rounded-[6px] border shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
                  viewMode === "table"
                    ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
                    : "border-black/[0.09] bg-white text-black/55 hover:border-black/[0.13] hover:bg-[#FAFAFA] hover:text-[#202020]",
                ].join(" ")}
                aria-label="Table view"
                title="Table view"
              >
                <List size={16} />
              </button>

              <button
                type="button"
                onClick={() => setViewMode("cards")}
                className={[
                  "grid h-7 w-7 place-items-center rounded-[6px] border shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition",
                  viewMode === "cards"
                    ? "border-black/[0.13] bg-[#F7F7F7] text-[#202020]"
                    : "border-black/[0.09] bg-white text-black/55 hover:border-black/[0.13] hover:bg-[#FAFAFA] hover:text-[#202020]",
                ].join(" ")}
                aria-label="Card view"
                title="Card view"
              >
                <Grid2X2 size={15} />
              </button>
            </div>

            <div ref={viewSettingsRef} className="relative">
              <ToolbarButton
                active={showViewSettings}
                onClick={() => {
                  setShowViewSettings((current) => !current);
                  setViewSettingsPanel("main");
                  setShowSortMenu(false);
                }}
              >
                <Table2 size={14} />
                Display
              </ToolbarButton>

              <ViewSettingsMenu
                open={showViewSettings}
                panel={viewSettingsPanel}
                groupBy={groupBy}
                showFavoritesSection={showFavoritesSection}
                onPanelChange={setViewSettingsPanel}
                onGroupByChange={setGroupBy}
                onShowFavoritesSectionChange={setShowFavoritesSection}
              />
            </div>

            {activeTab === "notes" ? (
              <>
                <input
                  ref={importNotesInputRef}
                  type="file"
                  accept=".json,.md,.markdown,.txt,.csv,.xlsx,.xls,.ods,.docx,application/json,text/plain,text/markdown,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/vnd.oasis.opendocument.spreadsheet,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  multiple
                  className="hidden"
                  onChange={(event) =>
                    void importNotesFromFiles(event)
                  }
                />

                <button
                  type="button"
                  onClick={() =>
                    importNotesInputRef.current?.click()
                  }
                  disabled={importingNotes || !workspaceContext}
                  className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-[#fff] px-2.5 text-[12px] font-medium tracking-[-0.005em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:border-black/[0.13] hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-45"
                  title="Import Word, Excel, CSV, JSON, Markdown, or text notes"
                >
                  <Upload size={14} />
                  {importingNotes ? "Importing..." : "Import"}
                </button>

                <div
                  ref={exportMenuRef}
                  className="relative"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setShowExportMenu((current) => !current);
                      setShowViewSettings(false);
                      setViewSettingsPanel("main");
                      setShowSortMenu(false);
                    }}
                    disabled={!notes.length || exportingFormat !== null}
                    className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-[#fff] px-2.5 text-[12px] font-medium tracking-[-0.005em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:border-black/[0.13] hover:bg-[#FAFAFA] disabled:cursor-not-allowed disabled:opacity-45"
                    title="Export all notes"
                  >
                    <Download size={14} />
                    {exportingFormat ? "Exporting..." : "Export"}
                    <ChevronDown size={13} />
                  </button>

                  <AnimatePresence>
                    {showExportMenu ? (
                      <motion.div
                        key="notes-export-menu"
                        role="menu"
                        initial={{
                          opacity: 0,
                          y: -5,
                          scale: 0.97,
                          filter: "blur(3px)",
                        }}
                        animate={{
                          opacity: 1,
                          y: 0,
                          scale: 1,
                          filter: "blur(0px)",
                        }}
                        exit={{
                          opacity: 0,
                          y: -4,
                          scale: 0.98,
                          filter: "blur(2px)",
                        }}
                        transition={{
                          duration: 0.18,
                          ease: MENU_EASE,
                        }}
                        className="absolute right-0 top-[calc(100%+7px)] z-[100] w-[190px] overflow-hidden rounded-lg border border-[#f0f0f0] bg-white p-1 shadow-[0px_1px_2px_rgba(0,0,0,0.04),0px_10px_30px_rgba(0,0,0,0.08)]"
                      >
                        {[
                          ["docx", "Word (.docx)"],
                          ["xlsx", "Excel (.xlsx)"],
                          ["csv", "CSV (.csv)"],
                          ["json", "Bantico backup (.json)"],
                          ["md", "Markdown (.md)"],
                        ].map(([format, label]) => (
                          <button
                            key={format}
                            type="button"
                            role="menuitem"
                            onClick={() =>
                              void exportNotes(
                                format as NotesExportFormat,
                              )
                            }
                            className="flex h-8 w-full items-center rounded-[6px] px-2 text-left text-[12px] font-medium text-black/65 transition hover:bg-[#F5F5F5] hover:text-[#202020]"
                          >
                            {label}
                          </button>
                        ))}
                      </motion.div>
                    ) : null}
                  </AnimatePresence>
                </div>
              </>
            ) : null}

            <button
              type="button"
              onClick={activeTab === "templates" ? createTemplate : createNote}
              className="inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-black/[0.09] bg-[#fff] px-2.5 text-[12px] font-medium tracking-[-0.005em] text-[#202020] shadow-[0_1px_1px_rgba(0,0,0,0.025)] transition hover:border-black/[0.13] hover:bg-[#FAFAFA]"
            >
              <Plus size={15} />
              {activeTab === "templates" ? "Create template" : "Create note"}
            </button>
          </div>
        </header>

        <div className="flex h-[50px] shrink-0 items-center justify-between border-b border-[#f5f5f5] px-4">
          <div ref={sortRef} className="relative">
            <ToolbarButton
              active={showSortMenu}
              onClick={() => {
                setShowSortMenu((current) => !current);
                setShowViewSettings(false);
                setViewSettingsPanel("main");
              }}
            >
              <ArrowDownUp size={14} />
              Sorted by
              <span className="text-[#202020]">{sortByLabel(sortBy)}</span>
            </ToolbarButton>

            <SortMenu
              open={showSortMenu}
              sortBy={sortBy}
              onSortByChange={(nextSortBy) => {
                setSortBy(nextSortBy);
                setShowSortMenu(false);
              }}
            />
          </div>

          <div />
        </div>

        <main className="notes-page-scroll min-h-0 flex-1 overflow-auto">
          {showFavoritesSection ? (
            <section className="border-b border-black/[0.06] bg-white px-4 pb-[12px] pt-[13px]">
              <div className="mb-[12px] text-[13px] font-medium text-black/60">
                Favorites
              </div>

              {favoriteItems.length === 0 ? (
                <div className="flex min-h-[174px] items-center justify-center text-center">
                  <div>
                    <div className="text-[13px] font-medium text-black/40">
                      No favorites yet
                    </div>
                    <div className="mt-1 text-[12px] font-medium leading-[17px] text-black/30">
                      Favorite a note to keep it here.
                    </div>
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <div className="flex min-w-max gap-3 pr-2">
                    {favoriteItems.map((note) => (
                      <NoteCard
                        key={note.id}
                        note={note}
                        onOpen={openExistingNote}
                        currentUserProfile={currentUserProfile}
                        workspaceMembersByUid={workspaceMembersByUid}
                        compact
                        favoriteStyle
                      />
                    ))}
                  </div>
                </div>
              )}
            </section>
          ) : null}

          <div className="min-h-full bg-white">
            <NotesContent
              notes={sortedItems}
              tab={activeTab}
              viewMode={viewMode}
              groupBy={groupBy}
              currentUserProfile={currentUserProfile}
              workspaceMembersByUid={workspaceMembersByUid}
              onCreateNote={activeTab === "templates" ? createTemplate : createNote}
              onOpenNote={openExistingNote}
            />
          </div>
        </main>
      </div>

      <RecordPickerModal
        open={recordPickerOpen}
        onClose={() => setRecordPickerOpen(false)}
        onSelect={selectRecord}
        records={availableRecords}
        isLoading={recordsLoading}
        loadError={recordsLoadError}
      />

      <NoteEditorModal
        record={selectedRecord}
        note={activeEditorNote}
        noteId={activeNoteId}
        mode={editorMode}
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        onNoteChange={updateOpenNotePreview}
        workspaceContext={workspaceContext}
      />
    </div>
  );
}