"use client";

import React, {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  where,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import {
  Activity,
  AtSign,
  Bookmark,
  Building2,
  Check,
  CircleUserRound,
  ClipboardList,
  Copy,
  EllipsisVertical,
  File,
  FileText,
  Filter,
  FolderOpen,
  Globe2,
  Hash,
  Link2,
  ListPlus,
  LoaderCircle,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  Reply,
  Rows3,
  Search,
  Sparkles,
  Star,
  Tag,
  UserRound,
  Users,
  Workflow,
  X,
} from "lucide-react";
import { Send12 } from "reicon-react";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const SYNC_GMAIL_INBOX_URL =
  process.env.NEXT_PUBLIC_SYNC_GMAIL_INBOX_URL ||
  "https://syncgmailinbox-d75swaux4a-ey.a.run.app";

const SEND_GMAIL_URL =
  process.env.NEXT_PUBLIC_SEND_GMAIL_URL ||
  "https://sendgmail-d75swaux4a-ey.a.run.app";

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";

const SYNCED_USERS_THIS_PAGE_LOAD = new Set<string>();

export type ConversationItem = {
  id: string;
  firestoreId: string;
  username: string;
  subject: string;
  preview: string;
  fullMessage: string;
  date: string;
  avatarUrl?: string;
  lastActivityAt: number;
  messageCount: number;
  participantEmail?: string;
  participantName?: string;
  redditUsername?: string;
  relationshipId?: string;
  sourceRelationshipPlatform?: string;
  needsReply: boolean;
  unread: boolean;
};

export type EmailMessageItem = {
  id: string;
  message: string;
  senderName?: string;
  senderEmail?: string;
  direction?: string;
  subject?: string;
  createdAt: number;
};

type LeadDetails = {
  redditUsername: string;
  fullName?: string;
  email?: string;
  company?: string;
  website?: string;
  role?: string;
  location?: string;
  need?: string;
  source?: string;
  stage: "New lead" | "Replied" | "Qualified" | "Meeting";
};

type RightTab =
  | "activity"
  | "messages"
  | "relationship"
  | "notes"
  | "tasks"
  | "files";

type GmailSyncResult = {
  success?: boolean;
  accountEmail?: string;
  threadsFetched?: number;
  threadsStored?: number;
  relationshipsMatched?: number;
  needsReplyCount?: number;
  unreadCount?: number;
};

type SendGmailResult = {
  success?: boolean;
  id?: string;
  messageId?: string;
  threadId?: string;
};

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type CallableResponse<T> = {
  result?: T;
  error?: {
    message?: string;
    status?: string;
    details?: unknown;
  };
};

type RightTabDefinition = {
  id: RightTab;
  label: string;
  icon: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
  count?: number;
};

const RIGHT_TABS: RightTabDefinition[] = [
  {
    id: "activity",
    label: "Activity",
    icon: Activity,
  },
  {
    id: "messages",
    label: "Messages",
    icon: MessageSquare,
  },
  {
    id: "relationship",
    label: "Relationship",
    icon: Users,
  },
  {
    id: "notes",
    label: "Notes",
    icon: FileText,
    count: 0,
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: Rows3,
    count: 0,
  },
  {
    id: "files",
    label: "Files",
    icon: FolderOpen,
  },
];


type PillTone =
  | "purple"
  | "pink"
  | "cherry"
  | "red"
  | "vermilion"
  | "orange"
  | "amber"
  | "yellow"
  | "lime"
  | "shamrock"
  | "green"
  | "teal"
  | "mint"
  | "turquoise"
  | "sky"
  | "blue"
  | "indigo"
  | "sapphire"
  | "violet"
  | "grape";

const PILL_STYLES: Record<PillTone, { bg: string; text: string }> = {
  purple: { bg: "#F1EAFF", text: "#7A49C6" },
  pink: { bg: "#F9E3F1", text: "#B73E8B" },
  cherry: { bg: "#FBE5EC", text: "#BE3B63" },
  red: { bg: "#FBE5E4", text: "#C84A3D" },
  vermilion: { bg: "#FAE8E0", text: "#C85E33" },
  orange: { bg: "#F8E9DE", text: "#C06B1C" },
  amber: { bg: "#F6EDD9", text: "#A87712" },
  yellow: { bg: "#F2ECC9", text: "#9A8611" },
  lime: { bg: "#E7F3D9", text: "#5E8F18" },
  shamrock: { bg: "#DFF6E3", text: "#269B49" },
  green: { bg: "#DDF7E8", text: "#15995B" },
  teal: { bg: "#D9F6EF", text: "#157E76" },
  mint: { bg: "#DCF6F1", text: "#1C8A7C" },
  turquoise: { bg: "#D8F4F7", text: "#127E96" },
  sky: { bg: "#DDF2FA", text: "#2588B5" },
  blue: { bg: "#DDEEFE", text: "#2974D1" },
  indigo: { bg: "#DFEBFE", text: "#3D68C4" },
  sapphire: { bg: "#DFE8FE", text: "#4566C9" },
  violet: { bg: "#ECE9FD", text: "#6854C8" },
  grape: { bg: "#EEE6FE", text: "#6F4FC8" },
};

function getStageTone(stage: LeadDetails["stage"]): PillTone {
  switch (stage) {
    case "New lead":
      return "amber";
    case "Replied":
      return "sky";
    case "Qualified":
      return "mint";
    case "Meeting":
      return "violet";
    default:
      return "grape";
  }
}

function getSourceTone(source: string): PillTone {
  const value = source.trim().toLowerCase();

  if (value.includes("email") || value.includes("gmail")) return "blue";
  if (value.includes("comment")) return "teal";
  if (value.includes("chat") || value.includes("reddit")) return "grape";
  return "indigo";
}

function PastelPill({
  tone,
  children,
  icon,
  size = "md",
}: {
  tone: PillTone;
  children: React.ReactNode;
  icon?: React.ReactNode;
  size?: "sm" | "md";
}) {
  const style = PILL_STYLES[tone];

  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-[8px] font-[600] ${
        size === "sm"
          ? "h-[22px] px-[8px] text-[11px] leading-none"
          : "h-[24px] px-[9px] text-[11.5px] leading-none"
      }`}
      style={{
        backgroundColor: style.bg,
        color: style.text,
      }}
    >
      {icon ? <span className="grid place-items-center">{icon}</span> : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function readNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  return 0;
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") {
    return "";
  }

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (!current || typeof current !== "object") {
        current = undefined;
        break;
      }

      current = (current as Record<string, unknown>)[key];
    }

    const result = readString(current);

    if (result) {
      return result;
    }
  }

  return "";
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^\/?u\//i, "").trim();
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) {
    return "";
  }

  if (cleaned.startsWith("//")) {
    return `https:${cleaned}`;
  }

  if (/^http:\/\//i.test(cleaned)) {
    return cleaned.replace(/^http:\/\//i, "https://");
  }

  return cleaned;
}

function extractStoredAvatarUrl(data: DocumentData) {
  const avatar = readNestedString(data, [
    ["participantPicture"],
    ["participantAvatar"],
    ["participantAvatarUrl"],
    ["participantImage"],
    ["participantImageUrl"],
    ["participantPhoto"],
    ["participantPhotoUrl"],
    ["participantProfilePicture"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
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
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "imageUrl"],
    ["participant", "profilePicture"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function readMessageText(value: unknown): string {
  if (typeof value === "string") {
    return value.trim();
  }

  if (!value || typeof value !== "object") {
    return "";
  }

  const record = value as Record<string, unknown>;

  return (
    readString(record.message) ||
    readString(record.text) ||
    readString(record.body) ||
    readString(record.content)
  );
}

function toMillis(value: unknown): number {
  if (!value) {
    return 0;
  }

  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (Number.isFinite(numeric) && value.trim()) {
      return numeric < 10_000_000_000 ? numeric * 1000 : numeric;
    }

    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toMillis === "function") {
      return timestamp.toMillis();
    }

    if (typeof timestamp.toDate === "function") {
      return timestamp.toDate().getTime();
    }

    const seconds = timestamp.seconds ?? timestamp._seconds;

    if (typeof seconds === "number") {
      return seconds * 1000;
    }
  }

  return 0;
}

function formatChatDate(timestamp: number) {
  if (!timestamp) {
    return "";
  }

  const date = new Date(timestamp);
  const now = new Date();
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startOfDate = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ).getTime();
  const dayDifference = Math.round(
    (startOfToday - startOfDate) / 86_400_000,
  );

  if (dayDifference === 0) {
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  if (dayDifference === 1) {
    return "Yesterday";
  }

  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
    });
  }

  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatMessageTimestamp(timestamp: number) {
  if (!timestamp) {
    return "";
  }

  return new Date(timestamp).toLocaleString([], {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function mapConversationDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): ConversationItem {
  const data = snapshot.data();

  const participantEmail =
    readString(data.participantEmail) || undefined;

  const participantName =
    readString(data.participantName) || undefined;

  const redditUsername =
    normalizeRedditUsername(
      readString(data.redditUsername),
    ) || undefined;

  const displayName =
    redditUsername
      ? `u/${redditUsername}`
      : participantName ||
        participantEmail ||
        "Unknown sender";

  const lastActivityAt =
    readNumber(data.lastActivityAtMs) ||
    toMillis(data.lastActivityAt) ||
    toMillis(data.updatedAt);

  const preview =
    readString(data.preview) ||
    readString(data.snippet) ||
    "No message preview";

  return {
    id: snapshot.id,
    firestoreId: snapshot.id,
    username: displayName,
    subject:
      readString(data.subject) ||
      "(no subject)",
    preview,
    fullMessage: preview,
    date: formatChatDate(lastActivityAt),
    lastActivityAt,
    messageCount:
      readNumber(data.messageCount),
    participantEmail,
    participantName,
    redditUsername,
    relationshipId:
      readString(data.relationshipId) || undefined,
    sourceRelationshipPlatform:
      readString(data.sourceRelationshipPlatform) || undefined,
    needsReply:
      data.needsReply === true,
    unread:
      data.unread === true,
  };
}

function mapMessageDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): EmailMessageItem {
  const data = snapshot.data();

  return {
    id: snapshot.id,
    message:
      readString(data.textBody) ||
      readString(data.snippet) ||
      readMessageText(data.body) ||
      "No message body",
    senderName:
      readString(data.senderName) ||
      undefined,
    senderEmail:
      readString(data.senderEmail) ||
      undefined,
    direction:
      readString(data.direction) ||
      undefined,
    subject:
      readString(data.subject) ||
      undefined,
    createdAt:
      readNumber(data.internalDateMs) ||
      toMillis(data.createdAt) ||
      toMillis(data.updatedAt),
  };
}

function isOutgoingMessage(direction?: string) {
  return /outgoing|outbound|sent|self/i.test(direction ?? "");
}

async function callGmailInboxSync(
  user: User,
): Promise<GmailSyncResult> {
  const {
    organisationId,
    workspaceId,
  } = await resolveWorkspaceIds(user.uid);

  const idToken =
    await user.getIdToken();

  const response =
    await fetch(
      SYNC_GMAIL_INBOX_URL,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${idToken}`,
          "Content-Type":
            "application/json",
        },
        body:
          JSON.stringify({
            data: {
              organisationId,
              workspaceId,
              maxResults: 50,
            },
          }),
      },
    );

  const payload =
    (await response
      .json()
      .catch(() => ({}))) as
      CallableResponse<GmailSyncResult>;

  if (
    !response.ok ||
    payload.error ||
    !payload.result?.success
  ) {
    throw new Error(
      payload.error?.message ||
        `Gmail sync failed with status ${response.status}.`,
    );
  }

  return payload.result;
}

async function resolveWorkspaceIds(userId: string): Promise<WorkspaceIds> {
  if (typeof window !== "undefined") {
    const sessionOrganisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() || "";
    const sessionWorkspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() || "";

    if (sessionOrganisationId && sessionWorkspaceId) {
      return {
        organisationId: sessionOrganisationId,
        workspaceId: sessionWorkspaceId,
      };
    }
  }

  const userSnapshot = await getDoc(doc(db, "users", userId));
  const userData = userSnapshot.exists() ? userSnapshot.data() : {};

  const userOrganisationId =
    readString(userData.organisationId) ||
    readString(userData.organizationId) ||
    readNestedString(userData, [
      ["onboarding", "organisationId"],
      ["onboarding", "organizationId"],
    ]);

  const userWorkspaceId =
    readString(userData.workspaceId) ||
    readString(userData.currentWorkspaceId) ||
    readNestedString(userData, [
      ["onboarding", "workspaceId"],
      ["onboarding", "currentWorkspaceId"],
    ]);

  if (userOrganisationId && userWorkspaceId) {
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        userOrganisationId,
      );
      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        userWorkspaceId,
      );
    }

    return {
      organisationId: userOrganisationId,
      workspaceId: userWorkspaceId,
    };
  }

  const organisationSnapshot = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", userId),
      limit(1),
    ),
  );

  const organisationDocument = organisationSnapshot.docs[0];

  if (organisationDocument) {
    const organisationId = organisationDocument.id;
    const organisationData = organisationDocument.data();
    let workspaceId =
      readString(organisationData.currentWorkspaceId) ||
      (typeof window !== "undefined"
        ? window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
          window.localStorage.getItem("workspaceId")?.trim() ||
          ""
        : "");

    if (!workspaceId) {
      const workspaceSnapshot = await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where("ownerUid", "==", userId),
          limit(1),
        ),
      );

      workspaceId = workspaceSnapshot.docs[0]?.id || "";
    }

    if (workspaceId) {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          ORGANISATION_ID_KEY,
          organisationId,
        );
        window.sessionStorage.setItem(
          WORKSPACE_ID_KEY,
          workspaceId,
        );
      }

      return {
        organisationId,
        workspaceId,
      };
    }
  }

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
}

async function callSendGmail({
  user,
  conversation,
  to,
  subject,
  body,
}: {
  user: User;
  conversation: ConversationItem;
  to: string;
  subject: string;
  body: string;
}): Promise<SendGmailResult & WorkspaceIds> {
  const { organisationId, workspaceId } =
    await resolveWorkspaceIds(user.uid);

  const idToken = await user.getIdToken();

  const requestData = {
    organisationId,
    workspaceId,
    ownerUidForReads: user.uid,
    to,
    subject,
    body,
    leadName: conversation.username,
    relationshipId: conversation.firestoreId,
    source: "reddit_chat",
  };

  const response = await fetch(SEND_GMAIL_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json",
    },
    /*
     * Keep the top-level fields for the existing HTTP sendGmail function
     * and include the same payload under `data` for callable-compatible
     * handlers. Extra fields are ignored by either style.
     */
    body: JSON.stringify({
      ...requestData,
      data: requestData,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as
    | (SendGmailResult & { error?: string | { message?: string } })
    | {
        result?: SendGmailResult;
        error?: string | { message?: string };
      };

  const result =
    "result" in payload && payload.result
      ? payload.result
      : (payload as SendGmailResult);

  const errorValue =
    "error" in payload ? payload.error : undefined;
  const errorMessage =
    typeof errorValue === "string"
      ? errorValue
      : errorValue?.message;

  const confirmed =
    result?.success === true ||
    Boolean(result?.messageId || result?.id);

  if (!response.ok || errorMessage || !confirmed) {
    throw new Error(
      errorMessage ||
        `Gmail did not confirm that the email was sent (${response.status}).`,
    );
  }

  return {
    ...result,
    organisationId,
    workspaceId,
  };
}

function cleanExtractedValue(value?: string) {
  return value
    ?.trim()
    .replace(/^["'“”‘’]+|["'“”‘’.,!?;:()]+$/g, "")
    .trim();
}

function toWebsiteHref(value: string) {
  return /^https?:\/\//i.test(value) ? value : `https://${value}`;
}

function isRedditOwnedHostname(hostname: string) {
  const normalized = hostname.toLowerCase().replace(/^www\./, "");

  return [
    "reddit.com",
    "redd.it",
    "reddithelp.com",
    "redditstatic.com",
    "redditmedia.com",
  ].some(
    (domain) => normalized === domain || normalized.endsWith(`.${domain}`),
  );
}

function extractExternalWebsite(text: string) {
  const textWithoutEmails = text.replace(
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    " ",
  );
  const candidates =
    textWithoutEmails.match(
      /(?:https?:\/\/|www\.)[^\s<>()]+|(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>()]*)?/gi,
    ) ?? [];

  for (const candidate of candidates) {
    const cleaned = cleanExtractedValue(candidate)?.replace(/[\]\[}>]+$/g, "");

    if (!cleaned) {
      continue;
    }

    try {
      const hostname = new URL(toWebsiteHref(cleaned)).hostname;

      if (!isRedditOwnedHostname(hostname)) {
        return cleaned;
      }
    } catch {
      // Ignore malformed URL-like values.
    }
  }

  return undefined;
}

function extractLeadDetails(
  conversation: ConversationItem,
  messages: EmailMessageItem[],
): LeadDetails {
  const text =
    messages
      .map((message) => message.message)
      .filter(Boolean)
      .join("\n\n") ||
    conversation.fullMessage ||
    conversation.preview;

  const website =
    extractExternalWebsite(text);

  const nameMatch =
    text.match(
      /(?:[Mm]y name is|I['’]m|I am)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=[,.\s])/,
    );

  const fullName =
    conversation.participantName ||
    cleanExtractedValue(
      nameMatch?.[1],
    );

  const companyMatch =
    text.match(
      /(?:our\s+(?:company|product|startup|app)\s+is\s+called|(?:company|product|startup|app)\s+is\s+called|founder\s+of)\s+([A-Z][A-Za-z0-9&_-]*(?:\s+[A-Z][A-Za-z0-9&_-]*){0,3})(?=[.,!?]|$)/,
    );

  const company =
    cleanExtractedValue(
      companyMatch?.[1],
    );

  const roleMatch =
    text.match(
      /(?:i'm|i am)\s+(?:the\s+)?(founder|co-founder|ceo|owner|marketing manager|growth lead|developer)/i,
    );

  const role =
    /founder\s+of/i.test(text)
      ? "Founder"
      : cleanExtractedValue(
          roleMatch?.[1],
        );

  let need: string | undefined;

  if (
    /social media campaigns?|social media testing/i.test(
      text,
    )
  ) {
    need =
      "Social media campaign validation";
  } else if (
    /validat(?:e|ing|ion).*(?:launch|app|product)/i.test(
      text,
    )
  ) {
    need =
      "Product validation";
  } else if (
    /website/i.test(text)
  ) {
    need =
      "Website support";
  } else if (
    /lead generation|finding clients|client acquisition/i.test(
      text,
    )
  ) {
    need =
      "Client acquisition";
  }

  const hasOutgoingMessage =
    messages.some(
      (message) =>
        isOutgoingMessage(
          message.direction,
        ),
    );

  return {
    redditUsername:
      conversation.redditUsername ||
      "",
    fullName,
    email:
      conversation.participantEmail,
    company,
    website,
    role,
    location: undefined,
    need,
    source:
      conversation.redditUsername
        ? "Reddit → Email"
        : "Email",
    stage:
      hasOutgoingMessage
        ? "Replied"
        : "New lead",
  };
}

function IconButton({
  children,
  label,
  className = "",
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-[#64676c] transition hover:bg-black/[0.045] ${className}`}
    >
      {children}
    </button>
  );
}

function HeaderButton({
  children,
  icon,
  onClick,
  disabled = false,
}: {
  children: React.ReactNode;
  icon: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex h-[36px] items-center gap-[7px] rounded-[9px] border border-[#e4e5e7] bg-[#FAFAFA] px-[12px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.025] disabled:cursor-not-allowed disabled:opacity-50"
    >
      {icon}
      {children}
    </button>
  );
}

function CountBadge({ count }: { count: number }) {
  return (
    <span className="ml-[2px] inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#f0f1f2] px-[4px] text-[10px] font-[500] text-[#7a7d82]">
      {count}
    </span>
  );
}

function PersonAvatar({
  username,
  avatarUrl,
  size = 34,
}: {
  username: string;
  avatarUrl?: string;
  size?: number;
}) {
  const [imageFailed, setImageFailed] =
    useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const initial =
    username
      .replace(/^u\//i, "")
      .trim()
      .charAt(0)
      .toUpperCase() ||
    "@";

  return (
    <div
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#E9E6FF] text-[#6250A8]"
      style={{
        width: size,
        height: size,
      }}
    >
      {avatarUrl &&
      !imageFailed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={avatarUrl}
          alt={`${username} avatar`}
          className="h-full w-full object-cover"
          referrerPolicy="no-referrer"
          loading="lazy"
          decoding="async"
          onError={() =>
            setImageFailed(true)
          }
        />
      ) : (
        <span
          className="font-[650]"
          style={{
            fontSize:
              Math.max(
                10,
                Math.round(
                  size * 0.34,
                ),
              ),
          }}
        >
          {initial}
        </span>
      )}
    </div>
  );
}

function ConversationRow({
  conversation,
  selected,
  onSelect,
}: {
  conversation: ConversationItem;
  selected: boolean;
  onSelect: () => void;
}) {
  const primaryName =
    conversation.redditUsername
      ? `u/${conversation.redditUsername}`
      : conversation.participantName ||
        conversation.participantEmail ||
        "Unknown sender";

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex min-h-[126px] w-full items-start gap-[12px] border-b border-[#ebecef] px-[18px] py-[15px] text-left transition ${
        selected
          ? "bg-[#F4F4F3]"
          : "bg-[#FAFAFA] hover:bg-[#F4F4F3]/55"
      }`}
    >
      <PersonAvatar
        username={primaryName}
        avatarUrl={conversation.avatarUrl}
        size={38}
      />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start justify-between gap-[12px]">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-[650] leading-[18px] text-[#2a2b2e]">
              {primaryName}
            </p>

            {conversation.participantEmail ? (
              <p className="mt-[2px] truncate text-[11.5px] leading-[17px] text-[#7b7e83]">
                {conversation.participantEmail}
              </p>
            ) : null}

            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <PastelPill tone="blue" size="sm">
                Email
              </PastelPill>

              {conversation.redditUsername ? (
                <PastelPill tone="grape" size="sm">
                  From Reddit
                </PastelPill>
              ) : null}
            </div>
          </div>

          <span className="shrink-0 pt-[1px] text-[11.5px] font-[500] text-[#94979c]">
            {conversation.date}
          </span>
        </div>

        <p className="mt-[8px] truncate text-[12px] font-[600] leading-[18px] text-[#3f4247]">
          {conversation.subject}
        </p>

        <p className="mt-[2px] line-clamp-2 text-[12.5px] leading-[18px] text-[#60636a]">
          {conversation.preview}
        </p>

        <div className="mt-[9px] flex flex-wrap items-center gap-1.5">
          {conversation.messageCount > 0 ? (
            <PastelPill
              tone="sky"
              size="sm"
              icon={
                <Mail className="h-[11px] w-[11px]" />
              }
            >
              {conversation.messageCount} emails
            </PastelPill>
          ) : null}

          {conversation.needsReply ? (
            <PastelPill tone="amber" size="sm">
              Needs reply
            </PastelPill>
          ) : null}

          {conversation.unread ? (
            <PastelPill tone="mint" size="sm">
              Unread
            </PastelPill>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function SectionHeader({
  title,
  action,
}: {
  title: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mt-2 flex h-[30px] w-full items-center justify-between gap-1.5">
      <div className="min-w-0 flex-1 text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/50">
        {title}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

function EmptySection({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/30">
      {children}
    </p>
  );
}

function DetailRow({
  icon,
  label,
  children,
}: {
  icon: React.ReactNode;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid min-h-[38px] grid-cols-[150px_minmax(0,1fr)] items-center gap-4">
      <div className="flex min-w-0 items-center gap-2 text-[12.5px] font-[425] text-black/45">
        <span className="grid h-4 w-4 shrink-0 place-items-center text-black/45">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 text-[13px] font-[425] text-black/[0.78]">
        {children}
      </div>
    </div>
  );
}

function DetailSection({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-black/[0.07] py-[20px] last:border-b-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-[500] text-black/[0.82]">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}


function decodeRedditMarkdownEntities(value: string) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'");
}

function stripRedditMarkdownForPreview(value: string) {
  return decodeRedditMarkdownEntities(value || "")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|\/)[^)]+\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s{0,3}(?:[-+*]|\d+[.)])\s+/gm, "")
    .replace(/(?:\*\*|__|~~|`|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function renderRedditInlineMarkdown(
  value: string,
  keyPrefix: string,
): React.ReactNode[] {
  const tokenPattern =
    /(\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\n]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_)/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;

  for (const match of value.matchAll(tokenPattern)) {
    const index = match.index ?? 0;
    const token = match[0];

    if (index > lastIndex) {
      nodes.push(value.slice(lastIndex, index));
    }

    const key = `${keyPrefix}-${tokenIndex}`;

    if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);

      if (linkMatch) {
        const [, label, href] = linkMatch;

        nodes.push(
          <a
            key={key}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
            className="font-[500] text-[#3f6fae] underline decoration-[#3f6fae]/35 underline-offset-[2px] hover:decoration-[#3f6fae]"
          >
            {renderRedditInlineMarkdown(label, `${key}-label`)}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key} className="font-[650] text-black/[0.9]">
          {renderRedditInlineMarkdown(token.slice(2, -2), `${key}-strong`)}
        </strong>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key} className="text-black/55">
          {renderRedditInlineMarkdown(token.slice(2, -2), `${key}-strike`)}
        </del>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key}
          className="rounded-[4px] bg-black/[0.055] px-[4px] py-[1px] font-mono text-[0.88em] text-black/[0.78]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (
      (token.startsWith("*") && token.endsWith("*")) ||
      (token.startsWith("_") && token.endsWith("_"))
    ) {
      nodes.push(
        <em key={key} className="italic">
          {renderRedditInlineMarkdown(token.slice(1, -1), `${key}-em`)}
        </em>,
      );
    } else {
      nodes.push(token);
    }

    lastIndex = index + token.length;
    tokenIndex += 1;
  }

  if (lastIndex < value.length) {
    nodes.push(value.slice(lastIndex));
  }

  return nodes;
}

function renderRedditInlineLines(
  lines: string[],
  keyPrefix: string,
) {
  return lines.map((line, index) => (
    <React.Fragment key={`${keyPrefix}-line-${index}`}>
      {index > 0 ? <br /> : null}
      {renderRedditInlineMarkdown(line, `${keyPrefix}-${index}`)}
    </React.Fragment>
  ));
}

function RedditMarkdown({
  value,
  className = "",
}: {
  value: string;
  className?: string;
}) {
  const source = decodeRedditMarkdownEntities(value || "")
    .replace(/\r\n?/g, "\n")
    .trim();

  if (!source) return null;

  const lines = source.split("\n");
  const blocks: React.ReactNode[] = [];
  let index = 0;
  let blockIndex = 0;

  const isBlockStart = (line: string) =>
    /^\s*$/.test(line) ||
    /^\s{0,3}#{1,6}\s+/.test(line) ||
    /^\s{0,3}>\s?/.test(line) ||
    /^\s{0,3}[-+*]\s+/.test(line) ||
    /^\s{0,3}\d+[.)]\s+/.test(line) ||
    /^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line);

  while (index < lines.length) {
    const current = lines[index];

    if (!current.trim()) {
      index += 1;
      continue;
    }

    const key = `reddit-markdown-${blockIndex}`;
    const heading = current.match(/^\s{0,3}(#{1,6})\s+(.+)$/);

    if (heading) {
      const level = heading[1].length;
      const headingClass =
        level <= 2
          ? "text-[18px] font-[650] leading-[1.35]"
          : "text-[15px] font-[650] leading-[1.45]";

      blocks.push(
        <div
          key={key}
          className={`mb-2 mt-3 first:mt-0 ${headingClass} text-black/[0.9]`}
        >
          {renderRedditInlineMarkdown(heading[2], `${key}-heading`)}
        </div>,
      );
      index += 1;
      blockIndex += 1;
      continue;
    }

    if (/^\s{0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/.test(current)) {
      blocks.push(
        <div key={key} className="my-3 h-px bg-black/[0.09]" />,
      );
      index += 1;
      blockIndex += 1;
      continue;
    }

    if (/^\s{0,3}>\s?/.test(current)) {
      const quoteLines: string[] = [];

      while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^\s{0,3}>\s?/, ""));
        index += 1;
      }

      blocks.push(
        <blockquote
          key={key}
          className="mb-3 border-l-2 border-black/[0.14] pl-3 text-black/65 last:mb-0"
        >
          {renderRedditInlineLines(quoteLines, `${key}-quote`)}
        </blockquote>,
      );
      blockIndex += 1;
      continue;
    }

    if (/^\s{0,3}[-+*]\s+/.test(current)) {
      const items: string[] = [];

      while (index < lines.length && /^\s{0,3}[-+*]\s+/.test(lines[index])) {
        items.push(lines[index].replace(/^\s{0,3}[-+*]\s+/, ""));
        index += 1;
      }

      blocks.push(
        <ul
          key={key}
          className="mb-3 list-disc space-y-1 pl-[22px] marker:text-black/45 last:mb-0"
        >
          {items.map((item, itemIndex) => (
            <li key={`${key}-item-${itemIndex}`} className="pl-1">
              {renderRedditInlineMarkdown(item, `${key}-item-${itemIndex}`)}
            </li>
          ))}
        </ul>,
      );
      blockIndex += 1;
      continue;
    }

    if (/^\s{0,3}\d+[.)]\s+/.test(current)) {
      const items: string[] = [];

      while (
        index < lines.length &&
        /^\s{0,3}\d+[.)]\s+/.test(lines[index])
      ) {
        items.push(lines[index].replace(/^\s{0,3}\d+[.)]\s+/, ""));
        index += 1;
      }

      blocks.push(
        <ol
          key={key}
          className="mb-3 list-decimal space-y-1 pl-[24px] marker:text-black/55 last:mb-0"
        >
          {items.map((item, itemIndex) => (
            <li key={`${key}-item-${itemIndex}`} className="pl-1">
              {renderRedditInlineMarkdown(item, `${key}-item-${itemIndex}`)}
            </li>
          ))}
        </ol>,
      );
      blockIndex += 1;
      continue;
    }

    const paragraphLines = [current];
    index += 1;

    while (
      index < lines.length &&
      lines[index].trim() &&
      !isBlockStart(lines[index])
    ) {
      paragraphLines.push(lines[index]);
      index += 1;
    }

    blocks.push(
      <p key={key} className="mb-3 last:mb-0">
        {renderRedditInlineLines(paragraphLines, `${key}-paragraph`)}
      </p>,
    );
    blockIndex += 1;
  }

  return (
    <div
      className={`select-text break-words text-[15px] font-[425] leading-[1.6] tracking-[0] text-black/[0.85] ${className}`}
    >
      {blocks}
    </div>
  );
}

function MessageActivityItem({
  message,
  isLast,
  conversation,
  onCopy,
}: {
  message: EmailMessageItem;
  isLast: boolean;
  conversation: ConversationItem;
  onCopy: (message: EmailMessageItem) => void;
}) {
  const outgoing = isOutgoingMessage(message.direction);
  const displayUsername = outgoing
    ? "you"
    : message.senderName ||
      message.senderEmail ||
      conversation.participantName ||
      conversation.participantEmail ||
      conversation.username;

  return (
    <article className="mx-1.5 grid grid-cols-[24px_minmax(0,1fr)] gap-1.5">
      <div className="flex flex-col items-center">
        <div className="flex h-7 w-6 items-center justify-center">
          <PersonAvatar
            username={displayUsername}
            avatarUrl={outgoing ? undefined : conversation.avatarUrl}
            size={18}
          />
        </div>
        {!isLast ? (
          <div className="w-px flex-1 origin-center scale-x-50 rounded-full bg-black/25" />
        ) : null}
      </div>

      <div className="group/activityparent min-w-0 pb-[13px]">
        <div className="flex w-full items-start justify-between">
          <div className="min-w-0 flex-1 pb-[3px] pr-3 pt-[5px] text-left">
            <span className="block min-w-0 text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/75">
              <span className="font-[500] text-black/[0.85]">
                {outgoing
                  ? "You sent an email"
                  : `${displayUsername} sent you an email`}
              </span>{" "}
              {message.createdAt ? (
                <span className="text-black/50">
                  · {formatMessageTimestamp(message.createdAt)}
                </span>
              ) : null}
            </span>
          </div>

          <div className="flex h-7 w-6 shrink-0 items-center justify-center opacity-0 transition group-hover/activityparent:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              aria-label="Copy message"
              onClick={() => onCopy(message)}
              className="grid h-6 w-6 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
            >
              <Copy className="h-[13px] w-[13px]" />
            </button>
          </div>
        </div>

        <RedditMarkdown value={message.message} />

      </div>
    </article>
  );
}

function EmptyTab({
  label,
  icon: TabIcon = File,
}: {
  label: string;
  icon?: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
}) {
  return (
    <div className="flex h-full min-h-[500px] items-center justify-center bg-[#FAFAFA]">
      <div className="text-center">
        <div className="mx-auto flex h-[42px] w-[42px] items-center justify-center rounded-[12px] border border-[#e5e6e8] bg-[#FAFAFA] text-[#85888d]">
          <TabIcon className="h-[18px] w-[18px]" strokeWidth={1.6} />
        </div>
        <p className="mt-[10px] text-[13px] font-[500] text-[#404247]">
          No {label.toLowerCase()} yet
        </p>
      </div>
    </div>
  );
}

function ChatMessagesView({
  conversation,
  messages,
  leadDetails,
  relationshipSaved,
  relationshipResolved,
  onToggleSaved,
  onToggleResolved,
}: {
  conversation: ConversationItem;
  messages: EmailMessageItem[];
  leadDetails: LeadDetails;
  relationshipSaved: boolean;
  relationshipResolved: boolean;
  onToggleSaved: () => void;
  onToggleResolved: () => void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [replyText, setReplyText] = useState("");
  const [emailSubject, setEmailSubject] = useState(
    conversation.subject.toLowerCase().startsWith("re:")
      ? conversation.subject
      : `Re: ${conversation.subject}`,
  );
  const [replyNotice, setReplyNotice] = useState("");
  const [replyNoticeTone, setReplyNoticeTone] = useState<"success" | "error">(
    "success",
  );
  const [isSendingReply, setIsSendingReply] = useState(false);
  const [relationshipMenuOpen, setRelationshipMenuOpen] = useState(false);

  const incomingMessages = useMemo(
    () => messages.filter((message) => !isOutgoingMessage(message.direction)),
    [messages],
  );
  const outgoingMessages = useMemo(
    () => messages.filter((message) => isOutgoingMessage(message.direction)),
    [messages],
  );
  const latestMessage = messages.at(-1);
  const latestIncomingMessage = incomingMessages.at(-1);
  const needsReply = Boolean(
    latestMessage && !isOutgoingMessage(latestMessage.direction),
  );
  const capturedValues = [
    leadDetails.fullName,
    leadDetails.email,
    leadDetails.company,
    leadDetails.website,
    leadDetails.role,
    leadDetails.location,
    leadDetails.need,
    leadDetails.source,
  ].filter(Boolean).length;
  const conversationSummary = useMemo(() => {
    if (messages.length === 0) {
      return "No Gmail messages have been synced for this conversation yet.";
    }

    const sender =
      conversation.redditUsername
        ? `u/${conversation.redditUsername}`
        : conversation.participantName ||
          conversation.participantEmail ||
          "this contact";

    return `This email thread contains ${messages.length} ${
      messages.length === 1 ? "message" : "messages"
    }. ${incomingMessages.length} ${
      incomingMessages.length === 1 ? "message was" : "messages were"
    } sent by ${sender}, and ${outgoingMessages.length} ${
      outgoingMessages.length === 1 ? "reply was" : "replies were"
    } sent by you. ${
      capturedValues > 0
        ? `${capturedValues} useful ${
            capturedValues === 1 ? "detail was" : "details were"
          } captured from the conversation.`
        : "No additional contact or company details have been captured yet."
    }`;
  }, [
    capturedValues,
    conversation.participantEmail,
    conversation.participantName,
    conversation.redditUsername,
    incomingMessages.length,
    messages.length,
    outgoingMessages.length,
  ]);

  useEffect(() => {
    setReplyText("");
    setEmailSubject(
      conversation.subject.toLowerCase().startsWith("re:")
        ? conversation.subject
        : `Re: ${conversation.subject}`,
    );
    setReplyNotice("");
    setReplyNoticeTone("success");
    setIsSendingReply(false);
    setRelationshipMenuOpen(false);

    const frame = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [conversation.id]);

  const submitReply = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();

    const cleanedReply =
      replyText.trim();

    if (
      !cleanedReply ||
      isSendingReply
    ) {
      return;
    }

    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      setReplyNoticeTone(
        "error",
      );
      setReplyNotice(
        "You must be signed in to send an email.",
      );
      return;
    }

    const recipient =
      conversation.participantEmail ||
      leadDetails.email ||
      "";

    if (!recipient) {
      setReplyNoticeTone(
        "error",
      );
      setReplyNotice(
        "This Gmail thread does not have a recipient email address.",
      );
      return;
    }

    setIsSendingReply(true);
    setReplyNotice("");

    try {
      const cleanedSubject =
        emailSubject.trim() ||
        conversation.subject ||
        "Following up";

      const sendResult =
        await callSendGmail({
          user:
            currentUser,
          conversation,
          to:
            recipient,
          subject:
            cleanedSubject,
          body:
            cleanedReply,
        });

      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Email Sent",
        {
          userId:
            currentUser.uid,
          source:
            "email_inbox",
          platform:
            "gmail",
          relationshipId:
            conversation.relationshipId ||
            "",
          sourceConversationId:
            conversation.firestoreId,
          redditUsername:
            conversation.redditUsername ||
            "",
          gmailMessageId:
            sendResult.messageId ||
            sendResult.id ||
            "",
          gmailThreadId:
            sendResult.threadId ||
            conversation.firestoreId,
          organisationId:
            sendResult.organisationId,
          workspaceId:
            sendResult.workspaceId,
          messageLength:
            cleanedReply.length,
          subjectLength:
            cleanedSubject.length,
          hasRecipient:
            true,
        },
      );

      setReplyText("");
      setReplyNoticeTone(
        "success",
      );
      setReplyNotice(
        "Email sent.",
      );

      void callGmailInboxSync(
        currentUser,
      ).catch((error) => {
        console.warn(
          "Email sent, but Gmail refresh failed:",
          error,
        );
      });
    } catch (error) {
      console.error(
        "Could not send Gmail email:",
        error,
      );

      setReplyNoticeTone(
        "error",
      );

      setReplyNotice(
        error instanceof Error
          ? error.message
          : "Could not send the email.",
      );
    } finally {
      setIsSendingReply(false);
    }
  };

  const copyMessage = async (message: EmailMessageItem) => {
    if (message.message) {
      await navigator.clipboard.writeText(message.message);
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden !bg-[#FAFAFA]">
      <div
        ref={scrollContainerRef}
        className="h-0 min-h-0 flex-1 overflow-y-auto overscroll-y-none !bg-[#FAFAFA] px-4 pb-[132px] pt-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col !bg-[#FAFAFA]">
          <div className="mb-6 flex items-start gap-4 px-1.5">
            <PersonAvatar
              username={conversation.username}
              avatarUrl={conversation.avatarUrl}
              size={42}
            />
            <div className="min-w-0 pt-[3px]">
              <h2 className="break-words text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/[0.85]">
                {conversation.subject}
              </h2>
              <p className="mt-1 text-[12px] font-[425] text-black/45">
                {messages.length} {messages.length === 1 ? "message" : "messages"} · Email
              </p>
            </div>
          </div>

          <div className="flex grow flex-col gap-[18px] px-1.5 pb-2">
            <section>
              <SectionHeader title="Conversation summary" />
              <p className="select-text text-[15px] font-[425] leading-[1.6] text-black/[0.85]">
                {conversationSummary}
              </p>
            </section>

            <section>
              <SectionHeader title="Latest email from contact" />
              {latestIncomingMessage ? (
                <RedditMarkdown value={latestIncomingMessage.message} />
              ) : (
                <EmptySection>No incoming message found</EmptySection>
              )}
            </section>

            <section>
              <SectionHeader title="Relationship" />
              <div className="relative flex w-full items-center gap-2 rounded-[7px] py-1 hover:bg-black/[0.025]">
                <button
                  type="button"
                  onClick={() => replyInputRef.current?.focus()}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                >
                  <PersonAvatar
                    username={conversation.username}
                    avatarUrl={conversation.avatarUrl}
                    size={20}
                  />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-black/[0.82]">
                    {conversation.redditUsername
                      ? `u/${conversation.redditUsername}`
                      : conversation.participantName ||
                        conversation.participantEmail ||
                        conversation.username}
                  </span>
                </button>

                <PastelPill tone={getStageTone(leadDetails.stage)} size="sm">
                  {leadDetails.stage}
                </PastelPill>

                {conversation.redditUsername ? (
                  <PastelPill tone="grape" size="sm">
                    From Reddit
                  </PastelPill>
                ) : null}

                {relationshipSaved ? (
                  <PastelPill
                    tone="grape"
                    size="sm"
                    icon={<Check className="h-[10px] w-[10px]" />}
                  >
                    Saved
                  </PastelPill>
                ) : null}

                {relationshipResolved ? (
                  <PastelPill
                    tone="mint"
                    size="sm"
                    icon={<Check className="h-[10px] w-[10px]" />}
                  >
                    Resolved
                  </PastelPill>
                ) : null}

                <button
                  type="button"
                  aria-label="Relationship actions"
                  onClick={() => setRelationshipMenuOpen((current) => !current)}
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-black/45 hover:bg-black/[0.04] hover:text-black/75"
                >
                  <MoreHorizontal className="h-[16px] w-[16px]" />
                </button>

                {relationshipMenuOpen ? (
                  <div className="absolute right-0 top-8 z-20 w-[190px] rounded-[9px] border border-black/[0.10] bg-[#FAFAFA] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                    <button
                      type="button"
                      onClick={() => {
                        setRelationshipMenuOpen(false);
                        replyInputRef.current?.focus();
                      }}
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                    >
                      <Reply className="h-[13px] w-[13px]" /> Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleSaved();
                        setRelationshipMenuOpen(false);
                      }}
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                    >
                      <ListPlus className="h-[13px] w-[13px]" />
                      {relationshipSaved ? "Remove relationship" : "Save relationship"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onToggleResolved();
                        setRelationshipMenuOpen(false);
                      }}
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                    >
                      <Check className="h-[13px] w-[13px]" />
                      {relationshipResolved ? "Mark unresolved" : "Mark resolved"}
                    </button>
                  </div>
                ) : null}
              </div>
            </section>

            <section>
              <SectionHeader title="Open follow-up" />
              {needsReply ? (
                <button
                  type="button"
                  onClick={() => replyInputRef.current?.focus()}
                  className="flex w-full items-center justify-between gap-3 rounded-[7px] py-1 text-left hover:bg-black/[0.025]"
                >
                  <span className="truncate text-[13px] font-[425] text-black/[0.78]">
                    Reply to {conversation.participantEmail || conversation.username}
                  </span>
                  <span className="shrink-0 text-[12px] text-black/45">
                    {conversation.date || "Now"}
                  </span>
                </button>
              ) : (
                <EmptySection>No open follow-up</EmptySection>
              )}
            </section>

            <section>
              <SectionHeader
                title="Activity"
                action={
                  messages.length > 0 ? (
                    <span className="text-[12px] font-[425] text-black/45">
                      {messages.length} {messages.length === 1 ? "message" : "messages"}
                    </span>
                  ) : null
                }
              />

              {messages.length === 0 ? (
                <EmptySection>No messages found</EmptySection>
              ) : (
                <div className="pt-0.5">
                  {messages.map((message, index) => (
                    <MessageActivityItem
                      key={message.id}
                      message={message}
                      isLast={index === messages.length - 1}
                      conversation={conversation}
                      onCopy={(selectedMessage) => void copyMessage(selectedMessage)}
                    />
                  ))}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-5 pb-2 pt-8">
        <div className="pointer-events-auto mx-auto w-full max-w-[732px] px-1.5">
          <form
            onSubmit={submitReply}
            className="rounded-[10px] border-[0.5px] border-black/[0.10] bg-[#fff] px-[10px] pb-[8px] pt-[7px] shadow-[0_2px_12px_rgba(0,0,0,0.055)]"
          >
            <div className="mb-1.5 flex items-center justify-between gap-3">
              <PastelPill
                tone="blue"
                size="sm"
                icon={
                  <Mail className="h-[11px] w-[11px]" />
                }
              >
                Email
              </PastelPill>

              <span className="max-w-[360px] truncate text-[11px] font-[425] text-black/40">
                To: {conversation.participantEmail || "Unknown recipient"}
              </span>
            </div>

            <div className="mb-1 border-b border-black/[0.07] pb-1">
              <input
                type="text"
                value={emailSubject}
                onChange={(event) =>
                  setEmailSubject(event.target.value)
                }
                placeholder="Subject"
                disabled={isSendingReply}
                className="h-[28px] w-full bg-transparent px-[1px] text-[12.5px] font-[425] text-black/[0.72] outline-none placeholder:text-black/30"
              />
            </div>

            <textarea
              ref={replyInputRef}
              value={replyText}
              onChange={(event) => {
                setReplyText(event.target.value);
                if (replyNotice) {
                  setReplyNotice("");
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows={1}
              placeholder="Write an email"
              disabled={isSendingReply}
              className="block h-[30px] max-h-[120px] w-full resize-none bg-transparent px-[1px] py-[3px] text-[15px] font-[425] leading-6 text-black/[0.85] outline-none placeholder:text-black/30 disabled:cursor-wait"
            />

            <div className="flex h-7 items-center justify-between">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Draft reply with AI"
                  className="grid h-7 w-7 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
                >
                  <Sparkles className="h-[15px] w-[15px]" />
                </button>
                <button
                  type="button"
                  aria-label="Saved replies"
                  className="grid h-7 w-7 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
                >
                  <Bookmark className="h-[15px] w-[15px]" />
                </button>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Attach file"
                  className="grid h-7 w-7 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
                >
                  <Paperclip className="h-[15px] w-[15px]" />
                </button>
                <button
                  type="submit"
                  aria-label="Send email"
                  disabled={
                    !replyText.trim() ||
                    isSendingReply ||
                    !conversation.participantEmail
                  }
                  className="grid h-7 w-7 place-items-center rounded-[7px] bg-[#6250EE] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
                >
                  {isSendingReply ? (
                    <LoaderCircle className="h-[14px] w-[14px] animate-spin" />
                  ) : (
                    <Send12 className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  )}
                </button>
              </div>
            </div>
          </form>

          {replyNotice ? (
            <p
              className={`mt-1.5 px-1 text-[11px] ${
                replyNoticeTone === "error"
                  ? "text-[#A94442]"
                  : "text-[#4D744F]"
              }`}
            >
              {replyNotice}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function ActivityView({
  conversation,
  messages,
}: {
  conversation: ConversationItem;
  messages: EmailMessageItem[];
}) {
  const copyMessage = async (message: EmailMessageItem) => {
    if (message.message) {
      await navigator.clipboard.writeText(message.message);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] px-4 py-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto w-full max-w-[732px] px-1.5">
        <h2 className="text-[24px] font-[500] tracking-[-0.0125em] text-black/[0.85]">
          Activity with u/{conversation.username}
        </h2>
        <p className="mt-1 text-[12px] text-black/45">
          Complete Reddit conversation history
        </p>

        <div className="mt-7">
          {messages.length === 0 ? (
            <EmptySection>No messages found</EmptySection>
          ) : (
            messages.map((message, index) => (
              <MessageActivityItem
                key={message.id}
                message={message}
                isLast={index === messages.length - 1}
                conversation={conversation}
                onCopy={(selectedMessage) => void copyMessage(selectedMessage)}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function RelationshipView({
  conversation,
  messages,
  leadDetails,
  relationshipSaved,
  relationshipResolved,
  onToggleSaved,
  onToggleResolved,
}: {
  conversation: ConversationItem;
  messages: EmailMessageItem[];
  leadDetails: LeadDetails;
  relationshipSaved: boolean;
  relationshipResolved: boolean;
  onToggleSaved: () => void;
  onToggleResolved: () => void;
}) {
  const latestMessage = messages.at(-1);
  const needsReply = Boolean(
    latestMessage && !isOutgoingMessage(latestMessage.direction),
  );
  const capturedValues = [
    leadDetails.fullName,
    leadDetails.email,
    leadDetails.company,
    leadDetails.website,
    leadDetails.role,
    leadDetails.location,
    leadDetails.need,
    leadDetails.source,
  ].filter(Boolean).length;

  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] px-4 py-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
      <div className="mx-auto w-full max-w-[732px] px-1.5">
        <div className="flex items-start justify-between gap-5">
          <div className="flex min-w-0 items-start gap-4">
            <PersonAvatar
              username={conversation.username}
              avatarUrl={conversation.avatarUrl}
              size={42}
            />
            <div className="min-w-0 pt-[3px]">
              <h2 className="break-words text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/[0.85]">
                u/{conversation.username}
              </h2>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <PastelPill tone={getSourceTone("Reddit chat")} size="sm">
                  Email relationship
                </PastelPill>
                <PastelPill tone={getStageTone(leadDetails.stage)} size="sm">
                  {leadDetails.stage}
                </PastelPill>
                {leadDetails.email ? (
                  <PastelPill tone="blue" size="sm" icon={<Mail className="h-[10px] w-[10px]" />}>
                    Email captured
                  </PastelPill>
                ) : null}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onToggleSaved}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/[0.72] hover:bg-black/[0.03]"
            >
              {relationshipSaved ? (
                <Check className="h-[13px] w-[13px]" />
              ) : (
                <ListPlus className="h-[13px] w-[13px]" />
              )}
              {relationshipSaved ? "Saved" : "Save relationship"}
            </button>
            <button
              type="button"
              onClick={onToggleResolved}
              className="inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/[0.72] hover:bg-black/[0.03]"
            >
              <Check className="h-[13px] w-[13px]" />
              {relationshipResolved ? "Resolved" : "Mark resolved"}
            </button>
          </div>
        </div>

        <div className="mt-7">
          <DetailSection title="Details">
            <div className="space-y-[1px]">
              {conversation.redditUsername ? (
                <DetailRow
                  icon={<Hash className="h-[13px] w-[13px]" />}
                  label="Reddit profile"
                >
                  u/{conversation.redditUsername}
                </DetailRow>
              ) : null}
              <DetailRow
                icon={<UserRound className="h-[13px] w-[13px]" />}
                label="Full name"
              >
                {leadDetails.fullName || (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
              <DetailRow
                icon={<AtSign className="h-[13px] w-[13px]" />}
                label="Email"
              >
                {leadDetails.email ? (
                  <a href={`mailto:${leadDetails.email}`} className="hover:underline">
                    {leadDetails.email}
                  </a>
                ) : (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
              <DetailRow
                icon={<MapPin className="h-[13px] w-[13px]" />}
                label="Location"
              >
                {leadDetails.location || (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
            </div>
          </DetailSection>

          <DetailSection title="Company">
            <div className="space-y-[1px]">
              <DetailRow
                icon={<Building2 className="h-[13px] w-[13px]" />}
                label="Company name"
              >
                {leadDetails.company || (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
              <DetailRow
                icon={<Globe2 className="h-[13px] w-[13px]" />}
                label="Website"
              >
                {leadDetails.website ? (
                  <a
                    href={toWebsiteHref(leadDetails.website)}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:underline"
                  >
                    {leadDetails.website}
                  </a>
                ) : (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
              <DetailRow
                icon={<CircleUserRound className="h-[13px] w-[13px]" />}
                label="Role"
              >
                {leadDetails.role || (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
            </div>
          </DetailSection>

          <DetailSection title="Opportunity">
            <div className="space-y-[1px]">
              <DetailRow
                icon={<Tag className="h-[13px] w-[13px]" />}
                label="What they need"
              >
                {leadDetails.need || (
                  <span className="text-black/30">Not provided yet</span>
                )}
              </DetailRow>
              <DetailRow
                icon={<Link2 className="h-[13px] w-[13px]" />}
                label="Source"
              >
                <PastelPill tone={getSourceTone(leadDetails.source || "Email")} size="sm">
                  {leadDetails.source || "Email"}
                </PastelPill>
              </DetailRow>
              <DetailRow
                icon={<Rows3 className="h-[13px] w-[13px]" />}
                label="Stage"
              >
                <PastelPill tone={getStageTone(leadDetails.stage)} size="sm">
                  {leadDetails.stage}
                </PastelPill>
              </DetailRow>
            </div>
          </DetailSection>

          <DetailSection title="Conversation">
            <div className="space-y-[1px]">
              <DetailRow
                icon={<MessageSquare className="h-[13px] w-[13px]" />}
                label="Messages"
              >
                {messages.length}
              </DetailRow>
              <DetailRow
                icon={<Reply className="h-[13px] w-[13px]" />}
                label="Need reply"
              >
                <span
                  className={`inline-flex rounded-[5px] px-[6px] py-[2px] text-[11px] font-[500] ${
                    needsReply
                      ? "bg-[#fff4e5] text-[#8a6124]"
                      : "bg-[#edf4b2] text-[#5f691d]"
                  }`}
                >
                  {needsReply ? "Yes" : "No"}
                </span>
              </DetailRow>
              <DetailRow
                icon={<Sparkles className="h-[13px] w-[13px]" />}
                label="Captured"
              >
                {capturedValues} {capturedValues === 1 ? "value" : "values"}
              </DetailRow>
              <DetailRow
                icon={<FileText className="h-[13px] w-[13px]" />}
                label="Updated"
              >
                {conversation.date || "Not available"}
              </DetailRow>
            </div>
          </DetailSection>

          <DetailSection title="Contact actions">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onToggleSaved}
                className="inline-flex h-8 items-center gap-2 rounded-[7px] border border-black/[0.08] px-2.5 text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
              >
                <ListPlus className="h-[13px] w-[13px]" /> Add to list
              </button>
              <button
                type="button"
                className="inline-flex h-8 items-center gap-2 rounded-[7px] border border-black/[0.08] px-2.5 text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
              >
                <ClipboardList className="h-[13px] w-[13px]" /> Create task
              </button>
              {leadDetails.email ? (
                <a
                  href={`mailto:${leadDetails.email}`}
                  className="inline-flex h-8 items-center gap-2 rounded-[7px] border border-black/[0.08] px-2.5 text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Mail className="h-[13px] w-[13px]" /> Compose email
                </a>
              ) : null}
            </div>
          </DetailSection>
        </div>
      </div>
    </div>
  );
}

function LoadingChats() {
  return (
    <div className="flex h-full min-h-[300px] items-center justify-center">
      <div className="flex items-center gap-[8px] text-[12.5px] text-[#777a80]">
        <LoaderCircle className="h-[16px] w-[16px] animate-spin" />
        Loading email…
      </div>
    </div>
  );
}

export default function EmailInboxPage() {
  const [activeTab, setActiveTab] = useState<RightTab>("messages");
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [selectedConversationId, setSelectedConversationId] = useState("");
  const [selectedMessages, setSelectedMessages] = useState<EmailMessageItem[]>([]);
  const [loadingChats, setLoadingChats] = useState(true);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [syncingChats, setSyncingChats] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [syncSummary, setSyncSummary] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [starred, setStarred] = useState(false);
  const [rightPanelWidth, setRightPanelWidth] = useState(1050);
  const [relationshipSaved, setRelationshipSaved] = useState(false);
  const [relationshipResolved, setRelationshipResolved] = useState(false);

  const autoSyncedUidRef = useRef<string | null>(null);

  const runEmailSync = useCallback(async (force = false) => {
    const user = auth.currentUser;

    if (!user) {
      setLoadError("You must be signed in before Gmail can be loaded.");
      return;
    }

    if (!force && SYNCED_USERS_THIS_PAGE_LOAD.has(user.uid)) {
      return;
    }

    SYNCED_USERS_THIS_PAGE_LOAD.add(user.uid);
    setSyncingChats(true);
    setLoadError("");
    setSyncSummary("");

    try {
      const result = await callGmailInboxSync(user);
      const syncedThreads =
        result.threadsStored ?? 0;
      const matchedRelationships =
        result.relationshipsMatched ?? 0;

      setSyncSummary(
        `${syncedThreads} email threads synced${
          matchedRelationships > 0
            ? ` · ${matchedRelationships} matched to relationships`
            : ""
        }`,
      );
    } catch (error) {
      SYNCED_USERS_THIS_PAGE_LOAD.delete(user.uid);
      setLoadError(
        error instanceof Error
          ? error.message
          : "Gmail could not be synced.",
      );
    } finally {
      setSyncingChats(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(
      auth,
      (user) => {
        setCurrentUserId(user?.uid ?? null);
        setAuthReady(true);

        if (!user) {
          setConversations([]);
          setSelectedConversationId("");
          setSelectedMessages([]);
          setLoadingChats(false);
          setLoadError("Sign in to load your email.");
        }
      },
      (error) => {
        setAuthReady(true);
        setLoadingChats(false);
        setLoadError(`Could not read Firebase authentication: ${error.message}`);
      },
    );

    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!currentUserId) {
      return;
    }

    setLoadingChats(true);
    setLoadError("");

    const chatsReference = collection(
      db,
      "users",
      currentUserId,
      "gmailThreads",
    );

    return onSnapshot(
      chatsReference,
      (snapshot) => {
        const nextConversations = snapshot.docs
          .map(mapConversationDocument)
          .sort(
            (first, second) =>
              second.lastActivityAt - first.lastActivityAt ||
              first.id.localeCompare(second.id),
          );

        setConversations(nextConversations);
        setLoadingChats(false);
        setLoadError("");
      },
      (error) => {
        setLoadingChats(false);
        setLoadError(`Could not load Gmail threads: ${error.message}`);
      },
    );
  }, [currentUserId]);

  useEffect(() => {
    if (conversations.length === 0) {
      setSelectedConversationId("");
      return;
    }

    const selectedStillExists = conversations.some(
      (conversation) => conversation.id === selectedConversationId,
    );

    if (!selectedStillExists) {
      setSelectedConversationId(conversations[0].id);
    }
  }, [conversations, selectedConversationId]);

  const selectedConversation = useMemo(
    () =>
      conversations.find(
        (conversation) => conversation.id === selectedConversationId,
      ) ?? null,
    [conversations, selectedConversationId],
  );

  useEffect(() => {
    if (!currentUserId || !selectedConversation?.firestoreId) {
      setSelectedMessages([]);
      setLoadingMessages(false);
      return;
    }

    setLoadingMessages(true);

    const messagesReference = collection(
      db,
      "users",
      currentUserId,
      "gmailThreads",
      selectedConversation.firestoreId,
      "messages",
    );
    let hasTrackedConversationOpen = false;

    return onSnapshot(
      messagesReference,
      (snapshot) => {
        const messages = snapshot.docs
          .map(mapMessageDocument)
          .filter((message) => message.message)
          .sort((first, second) => first.createdAt - second.createdAt);

        if (!hasTrackedConversationOpen) {
          hasTrackedConversationOpen = true;

          identifyMixpanelUser(currentUserId);
          trackMixpanel("Conversation Opened", {
            userId: currentUserId,
            source: "email_inbox",
            platform: "gmail",
            conversationId: selectedConversation.firestoreId,
            gmailThreadId: selectedConversation.firestoreId,
            relationshipId: selectedConversation.relationshipId || "",
            redditUsername: selectedConversation.redditUsername || "",
            messageCount: messages.length,
          });
        }

        setSelectedMessages(messages);
        setLoadingMessages(false);
      },
      (error) => {
        setSelectedMessages([]);
        setLoadingMessages(false);
        setLoadError(`Could not load Gmail messages: ${error.message}`);
      },
    );
  }, [currentUserId, selectedConversation?.firestoreId]);

  useEffect(() => {
    if (!currentUserId || autoSyncedUidRef.current === currentUserId) {
      return;
    }

    autoSyncedUidRef.current = currentUserId;
    void runEmailSync();
  }, [currentUserId, runEmailSync]);

  useEffect(() => {
    setRelationshipSaved(false);
    setRelationshipResolved(false);
  }, [selectedConversationId]);

  const filteredConversations = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    if (!query) {
      return conversations;
    }

    return conversations.filter((conversation) =>
      [
        conversation.username,
        conversation.subject,
        conversation.preview,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query),
    );
  }, [conversations, searchQuery]);

  const leadDetails = useMemo(
    () =>
      selectedConversation
        ? extractLeadDetails(selectedConversation, selectedMessages)
        : null,
    [selectedConversation, selectedMessages],
  );

  const latestMessage = selectedMessages.at(-1);
  const needsReply = Boolean(
    latestMessage && !isOutgoingMessage(latestMessage.direction),
  );
  const capturedValues = leadDetails
    ? [
        leadDetails.fullName,
        leadDetails.email,
        leadDetails.company,
        leadDetails.website,
        leadDetails.role,
        leadDetails.location,
        leadDetails.need,
        leadDetails.source,
      ].filter(Boolean).length
    : 0;

  const copyFullConversation = async () => {
    if (!selectedConversation) {
      return;
    }

    const transcript = selectedMessages
      .map((message) => {
        const sender = isOutgoingMessage(message.direction)
          ? "You"
          : message.senderName || `u/${selectedConversation.username}`;
        const timestamp = formatMessageTimestamp(message.createdAt);
        return `${sender}${timestamp ? ` · ${timestamp}` : ""}\n${message.message}`;
      })
      .join("\n\n");

    if (transcript) {
      await navigator.clipboard.writeText(transcript);
    }
  };

  const handleRightPanelResize = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = rightPanelWidth;
    const availableWidth =
      event.currentTarget.parentElement?.getBoundingClientRect().width ??
      window.innerWidth;

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const minimumWidth = 320;
      const maximumWidth = Math.max(
        minimumWidth,
        Math.min(1220, availableWidth - 320),
      );
      const nextWidth = startWidth + (startX - moveEvent.clientX);

      setRightPanelWidth(
        Math.min(maximumWidth, Math.max(minimumWidth, nextWidth)),
      );
    };

    const stopResizing = () => {
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", stopResizing);
      window.removeEventListener("pointercancel", stopResizing);
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", stopResizing);
    window.addEventListener("pointercancel", stopResizing);
  };

  const renderRightContent = () => {
    if (!selectedConversation || !leadDetails) {
      return (
        <div className="flex h-full items-center justify-center px-[28px] text-center">
          <div>
            <MessageSquare className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
            <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
              Select an email thread
            </p>
            <p className="mt-[3px] text-[11.5px] leading-[17px] text-[#92959a]">
              Its emails and relationship context will appear here.
            </p>
          </div>
        </div>
      );
    }

    if (loadingMessages) {
      return (
        <div className="flex h-full items-center justify-center text-[12.5px] text-[#777a80]">
          <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
          Loading messages…
        </div>
      );
    }

    if (activeTab === "messages") {
      return (
        <ChatMessagesView
          conversation={selectedConversation}
          messages={selectedMessages}
          leadDetails={leadDetails}
          relationshipSaved={relationshipSaved}
          relationshipResolved={relationshipResolved}
          onToggleSaved={() => setRelationshipSaved((current) => !current)}
          onToggleResolved={() =>
            setRelationshipResolved((current) => !current)
          }
        />
      );
    }

    if (activeTab === "activity") {
      return (
        <ActivityView
          conversation={selectedConversation}
          messages={selectedMessages}
        />
      );
    }

    if (activeTab === "relationship") {
      return (
        <RelationshipView
          conversation={selectedConversation}
          messages={selectedMessages}
          leadDetails={leadDetails}
          relationshipSaved={relationshipSaved}
          relationshipResolved={relationshipResolved}
          onToggleSaved={() => setRelationshipSaved((current) => !current)}
          onToggleResolved={() =>
            setRelationshipResolved((current) => !current)
          }
        />
      );
    }

    const selectedTab = RIGHT_TABS.find((tab) => tab.id === activeTab);

    return (
      <EmptyTab
        label={selectedTab?.label || "Items"}
        icon={selectedTab?.icon}
      />
    );
  };

  const pageTitle = selectedConversation
    ? selectedConversation.subject
    : "Email";

  return (
    <main
      className="h-[100dvh] overflow-hidden bg-[#FAFAFA] text-[#282a2e]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
    >
      <div className="flex h-full min-h-0 flex-col overflow-hidden pt-[48px] md:pt-0">
        <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#ebebed] px-[20px]">
          <div className="flex min-w-0 items-center gap-[9px] text-[12.5px]">
            <div className="flex h-[20px] w-[20px] items-center justify-center rounded-[5px] bg-[#6250EE] text-white">
              <Mail className="h-[12px] w-[12px]" strokeWidth={2} />
            </div>
            <span className="font-[500] text-[#55585d]">Email</span>
            <span className="text-[#a0a2a6]">/</span>
            <span className="max-w-[520px] truncate font-[600] text-[#2c2e32]">
              {pageTitle}
            </span>

            {selectedConversation ? (
              <button
                type="button"
                aria-label="Favorite email thread"
                onClick={() => setStarred((current) => !current)}
                className="ml-[1px] flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#8c8f94] hover:bg-black/[0.04]"
              >
                <Star
                  className={`h-[14px] w-[14px] ${
                    starred ? "fill-[#f1bc3f] text-[#f1bc3f]" : ""
                  }`}
                  strokeWidth={1.7}
                />
              </button>
            ) : null}
          </div>

          <IconButton label="More chat actions">
            <EllipsisVertical className="h-[15px] w-[15px]" strokeWidth={1.7} />
          </IconButton>
        </header>

        <section className="flex h-[58px] shrink-0 items-center justify-between border-b border-[#ebebed] px-[20px]">
          {selectedConversation ? (
            <>
              <div className="flex min-w-0 items-center gap-[12px]">
                <PersonAvatar
                  username={selectedConversation.username}
                  avatarUrl={selectedConversation.avatarUrl}
                  size={34}
                />
                <div className="min-w-0">
                  <h1 className="max-w-[720px] truncate text-[17px] font-[650] tracking-[-0.015em] text-[#24262a]">
                    Chat with u/{selectedConversation.username}
                  </h1>
                  <p className="truncate text-[11.5px] text-[#878a8f]">
                    Reddit · {selectedConversation.date || "No recent activity"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-[8px]">
                <HeaderButton
                  icon={<Workflow className="h-[15px] w-[15px]" strokeWidth={1.7} />}
                >
                  Run workflow
                </HeaderButton>
                <HeaderButton
                  onClick={() => void copyFullConversation()}
                  disabled={selectedMessages.length === 0}
                  icon={<Copy className="h-[15px] w-[15px]" strokeWidth={1.7} />}
                >
                  Copy chat
                </HeaderButton>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between">
              <div>
                <h1 className="text-[17px] font-[650] tracking-[-0.015em] text-[#24262a]">
                  Email
                </h1>
                <p className="text-[11.5px] text-[#878a8f]">
                  Synchronize conversations from your connected Gmail account.
                </p>
              </div>

              <HeaderButton
                onClick={() => void runEmailSync(true)}
                disabled={syncingChats}
                icon={
                  syncingChats ? (
                    <LoaderCircle className="h-[15px] w-[15px] animate-spin" />
                  ) : (
                    <RefreshCw className="h-[15px] w-[15px]" />
                  )
                }
              >
                {syncingChats ? "Synchronizing" : "Sync Gmail"}
              </HeaderButton>
            </div>
          )}
        </section>

        {selectedConversation ? (
          <section className="flex min-h-[44px] shrink-0 items-center gap-[8px] border-b border-[#ebebed] px-[20px]">
            <span className="inline-flex h-[22px] items-center gap-[5px] px-[2px] text-[11px] font-[500] text-[#6f7277]">
              <Sparkles className="h-[12px] w-[12px]" strokeWidth={2} />
              {capturedValues} captured {capturedValues === 1 ? "value" : "values"}
            </span>
            <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#f6f7f7] px-[7px] text-[11px] font-[500] text-[#686b70]">
              <MessageSquare className="h-[12px] w-[12px]" strokeWidth={1.7} />
              {selectedMessages.length} messages
            </span>
            {needsReply ? (
              <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#fff4e5] px-[7px] text-[11px] font-[500] text-[#8a6124]">
                1 needs reply
              </span>
            ) : null}
          </section>
        ) : null}

        {loadError || syncSummary ? (
          <div
            className={`flex min-h-[36px] shrink-0 items-center justify-between border-b px-[20px] text-[11.5px] ${
              loadError
                ? "border-[#f0d8d8] bg-[#fff7f7] text-[#8d3f3f]"
                : "border-[#dfeadf] bg-[#f6fbf6] text-[#4d744f]"
            }`}
          >
            <span className="truncate">{loadError || syncSummary}</span>
            <button
              type="button"
              onClick={() => {
                setLoadError("");
                setSyncSummary("");
              }}
              className="ml-[10px] flex h-[24px] w-[24px] shrink-0 items-center justify-center rounded-[6px] hover:bg-black/[0.04]"
              aria-label="Dismiss status"
            >
              <X className="h-[13px] w-[13px]" />
            </button>
          </div>
        ) : null}

        <div
          className="relative flex min-h-0 flex-1 flex-col"
          style={
            {
              "--right-panel-width": `${rightPanelWidth}px`,
            } as React.CSSProperties
          }
        >
          <div
            onPointerDown={handleRightPanelResize}
            role="separator"
            aria-label="Resize email workspace"
            aria-orientation="vertical"
            className="group absolute bottom-0 top-0 z-30 hidden w-[9px] cursor-col-resize touch-none xl:block"
            style={{
              right: "calc(var(--right-panel-width) - 4px)",
            }}
          >
            <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition group-hover:bg-[#b9bbc0]" />
          </div>

          <div className="grid h-[44px] shrink-0 grid-cols-1 border-b border-[#ebebed] xl:grid-cols-[minmax(0,1fr)_var(--right-panel-width)]">
            <div className="relative flex min-w-0 items-center gap-[8px] overflow-visible px-[12px]">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-[13px] w-[13px] -translate-y-1/2 text-[#9a9da2]" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search email"
                  className="h-[32px] w-full rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] pl-9 pr-3 text-[12px] text-[#33353a] outline-none placeholder:text-[#a0a3a8] focus:border-[#cfd1d5]"
                />
              </div>

              <button
                type="button"
                disabled={syncingChats}
                onClick={() => void runEmailSync(true)}
                className="inline-flex h-[32px] shrink-0 items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncingChats ? (
                  <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                ) : (
                  <RefreshCw className="h-[13px] w-[13px]" />
                )}
                {syncingChats ? "Syncing" : "Sync"}
              </button>

              <button
                type="button"
                onClick={() => setFiltersOpen((current) => !current)}
                className="inline-flex h-[32px] shrink-0 items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025]"
              >
                <Filter className="h-[13px] w-[13px]" /> Filters
              </button>

              {filtersOpen ? (
                <div className="absolute right-[12px] top-[39px] z-40 w-[230px] rounded-[10px] border border-[#dedfe2] bg-[#FAFAFA] p-[8px] shadow-[0_12px_35px_rgba(0,0,0,0.12)]">
                  <div className="flex items-center justify-between px-[7px] py-[4px]">
                    <span className="text-[12px] font-[600] text-[#34363b]">
                      Filter email
                    </span>
                    <button
                      type="button"
                      onClick={() => setFiltersOpen(false)}
                      className="grid h-6 w-6 place-items-center rounded-[6px] hover:bg-black/[0.04]"
                      aria-label="Close filters"
                    >
                      <X className="h-[13px] w-[13px]" />
                    </button>
                  </div>

                  {["Needs reply", "Has email", "Has company", "Date updated"].map(
                    (item) => (
                      <button
                        key={item}
                        type="button"
                        className="flex h-[32px] w-full items-center rounded-[7px] px-[8px] text-left text-[12px] text-[#55585d] hover:bg-[#f6f6f7]"
                      >
                        {item}
                      </button>
                    ),
                  )}
                </div>
              ) : null}
            </div>

            <nav className="hidden min-w-0 items-end overflow-x-auto border-l border-[#ebebed] px-[10px] xl:flex">
              {RIGHT_TABS.map((tab) => {
                const TabIcon = tab.icon;
                const active = activeTab === tab.id;
                const count =
                  tab.id === "messages"
                    ? selectedMessages.length
                    : tab.id === "relationship"
                      ? capturedValues
                      : tab.count;

                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`relative flex h-[43px] shrink-0 items-center gap-[6px] px-[9px] text-[12.5px] font-[500] transition ${
                      active
                        ? "text-[#2f3135]"
                        : "text-[#777a80] hover:text-[#4a4d52]"
                    }`}
                  >
                    <TabIcon className="h-[14px] w-[14px]" strokeWidth={1.7} />
                    {tab.label}
                    {typeof count === "number" ? <CountBadge count={count} /> : null}
                    {active ? (
                      <span className="absolute inset-x-[6px] bottom-0 h-px bg-black" />
                    ) : null}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="grid min-h-0 flex-1 overflow-hidden grid-cols-1 xl:grid-cols-[minmax(0,1fr)_var(--right-panel-width)]">
            <section className="min-h-0 overflow-hidden bg-[#FAFAFA]">
              <div className="h-full min-h-0 overflow-y-auto overscroll-contain touch-pan-y">
                {!authReady || loadingChats ? (
                  <LoadingChats />
                ) : !currentUserId ? (
                  <div className="flex h-full min-h-[260px] items-center justify-center px-[30px]">
                    <div className="text-center">
                      <UserRound className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                      <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                        Sign in to load Email
                      </p>
                    </div>
                  </div>
                ) : filteredConversations.length === 0 ? (
                  <div className="flex h-full min-h-[260px] items-center justify-center px-[30px]">
                    <div className="text-center">
                      {syncingChats ? (
                        <LoaderCircle className="mx-auto h-[22px] w-[22px] animate-spin text-[#a2a5aa]" />
                      ) : (
                        <MessageSquare className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                      )}
                      <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                        {syncingChats
                          ? "Synchronizing Email"
                          : searchQuery.trim()
                            ? "No matching Email"
                            : "No Email found"}
                      </p>
                    </div>
                  </div>
                ) : (
                  filteredConversations.map((conversation) => (
                    <ConversationRow
                      key={conversation.id}
                      conversation={conversation}
                      selected={selectedConversation?.id === conversation.id}
                      onSelect={() => setSelectedConversationId(conversation.id)}
                    />
                  ))
                )}
              </div>
            </section>

            <aside className="hidden min-h-0 overflow-hidden border-l border-black/[0.07] !bg-[#FAFAFA] xl:block">
              {renderRightContent()}
            </aside>
          </div>
        </div>
      </div>
    </main>
  );
}