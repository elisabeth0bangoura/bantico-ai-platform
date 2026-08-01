"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  getDocs,
  onSnapshot,
  type DocumentData,
  type QueryDocumentSnapshot,
} from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import {
  Building2,
  Check,
  ChevronDown,
  Clock3,
  Download,
  Filter,
  ExternalLink,
  FileText,
  Mail,
  MessageCircle,
  MoreHorizontal,
  PanelLeft,
  Plus,
  Rows3,
  Search,
  Star,
  Tag,
  UserRound,
  UsersRound,
  X,
  Zap,
} from "lucide-react";

type Stage =
  | "Contacted"
  | "Replied"
  | "Interested"
  | "Qualified"
  | "Call booked"
  | "Customer"
  | "Unqualified";

type Person = {
  id: string;
  redditUsername: string;
  avatarUrl?: string;
  whoTheyAre: string;
  stage: Stage;
  tags: string[];
  nextStep: string;
  lastInteraction: string;
  source: string;
  lastMessage: string;
};

type ColumnKey =
  | "person"
  | "whoTheyAre"
  | "stage"
  | "tags"
  | "nextStep"
  | "lastInteraction"
  | "source";

type EditableField =
  | "redditUsername"
  | "whoTheyAre"
  | "nextStep"
  | "lastInteraction"
  | "source";

type EditingCell = {
  id: string;
  field: EditableField | "stage" | "tags";
} | null;

type PersonHoverCardState = {
  person: Person;
  top: number;
  left: number;
} | null;

type PersonDetailFocus = "notes" | "tasks" | "comments";

const COLUMN_STORAGE_KEY = "bantico:relationships-column-widths:v4";

const DEFAULT_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 250,
  whoTheyAre: 210,
  stage: 180,
  tags: 250,
  nextStep: 255,
  lastInteraction: 190,
  source: 170,
};

const MIN_COLUMN_WIDTHS: Record<ColumnKey, number> = {
  person: 190,
  whoTheyAre: 170,
  stage: 150,
  tags: 190,
  nextStep: 180,
  lastInteraction: 160,
  source: 140,
};

const STAGES: Stage[] = [
  "Contacted",
  "Replied",
  "Interested",
  "Qualified",
  "Call booked",
  "Customer",
  "Unqualified",
];

const STAGE_RANK: Record<Stage, number> = {
  Unqualified: 0,
  Contacted: 1,
  Replied: 2,
  Interested: 3,
  Qualified: 4,
  "Call booked": 5,
  Customer: 6,
};

const STAGE_PILL_STYLES: Record<Stage, string> = {
  Contacted: "border-[#d7d8dc] bg-[#f5f5f6] text-[#4f5155]",
  Replied: "border-[#cbdce8] bg-[#eef5fa] text-[#224a73]",
  Interested: "border-[#ead8c6] bg-[#fbf4ec] text-[#80511c]",
  Qualified: "border-[#e7ddba] bg-[#fbf8eb] text-[#806b30]",
  "Call booked": "border-[#d9cdea] bg-[#f4effa] text-[#4a3076]",
  Customer: "border-[#c9dfcb] bg-[#eff7f0] text-[#1d571e]",
  Unqualified: "border-[#e7cbc7] bg-[#fbf1ef] text-[#702617]",
};

const TAG_PILL_STYLES = [
  "border-[#d9cdea] bg-[#f4effa] text-[#4a3076]",
  "border-[#ced4e9] bg-[#f0f2f9] text-[#2a3677]",
  "border-[#cbdce8] bg-[#eef5fa] text-[#224a73]",
  "border-[#c9dfcb] bg-[#eff7f0] text-[#1d571e]",
  "border-[#ddd8bd] bg-[#f7f5ec] text-[#61592e]",
] as const;

const NEUTRAL_TAG_PILL_STYLE =
  "border-[#d7d8dc] bg-[#f5f5f6] text-[#4f5155]";

const INITIAL_PEOPLE: Person[] = [];

function readString(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeRedditUsername(value: string) {
  return value.replace(/^u\//i, "").trim();
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<ReadonlyArray<string>>,
) {
  if (!value || typeof value !== "object") return "";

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
    if (result) return result;
  }

  return "";
}

function normalizeAvatarUrl(value: string) {
  const cleaned = value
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
    ["participantIcon"],
    ["participant_picture"],
    ["participant_avatar"],
    ["participant_avatar_url"],
    ["participant_image_url"],
    ["participant_profile_picture"],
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
    ["participant", "picture_url"],
    ["participant", "avatar"],
    ["participant", "avatarUrl"],
    ["participant", "avatar_url"],
    ["participant", "image"],
    ["participant", "imageUrl"],
    ["participant", "photo"],
    ["participant", "profilePicture"],
    ["participant", "iconImg"],
    ["participant", "icon_img"],
    ["user", "avatar"],
    ["user", "avatarUrl"],
    ["user", "profilePicture"],
    ["user", "iconImg"],
    ["profile", "avatar"],
    ["profile", "avatarUrl"],
    ["profile", "iconImg"],
  ]);

  return normalizeAvatarUrl(avatar) || undefined;
}

function getRedditFallbackAvatar(username: string) {
  let hash = 0;
  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function readMessageText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (!value || typeof value !== "object") return "";
  const record = value as Record<string, unknown>;
  return (
    readString(record.message) ||
    readString(record.text) ||
    readString(record.body) ||
    readString(record.content)
  );
}

function toMillis(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") {
    return value < 10_000_000_000 ? value * 1000 : value;
  }
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toMillis?: () => number;
    };
    if (typeof timestamp.toMillis === "function") return timestamp.toMillis();
    const seconds = timestamp.seconds ?? timestamp._seconds;
    if (typeof seconds === "number") return seconds * 1000;
  }
  return 0;
}

function formatRelativeTime(timestamp: number) {
  if (!timestamp) return "—";
  const difference = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(difference / 60_000);
  const hours = Math.floor(difference / 3_600_000);
  const days = Math.floor(difference / 86_400_000);

  if (minutes < 1) return "Now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return `${Math.floor(days / 7)}w ago`;
}

function isOutgoingDirection(value: string) {
  return /outgoing|outbound|sent|self/i.test(value);
}

function normalizeStage(value: unknown): Stage | undefined {
  const stored = readString(value).toLowerCase();

  const aliases: Record<string, Stage> = {
    contacted: "Contacted",
    replied: "Replied",
    response: "Replied",
    "interested prospect": "Interested",
    interested: "Interested",
    "qualified lead": "Qualified",
    qualified: "Qualified",
    "call booked": "Call booked",
    "meeting booked": "Call booked",
    client: "Customer",
    customer: "Customer",
    unqualified: "Unqualified",
  };

  return aliases[stored];
}

function readTags(data: DocumentData) {
  const candidates = [
    data.tags,
    data.relationshipTags,
    data.labels,
    data.contactTags,
  ];

  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      const tags = candidate
        .map((value) => readString(value))
        .filter(Boolean);
      if (tags.length) return Array.from(new Set(tags));
    }

    const value = readString(candidate);
    if (value) {
      return Array.from(
        new Set(
          value
            .split(/[,|]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        ),
      );
    }
  }

  return [];
}

function deriveWhoTheyAre(
  data: DocumentData,
  message: string,
  outgoing: boolean,
) {
  const stored = readNestedString(data, [
    ["whoTheyAre"],
    ["who_they_are"],
    ["personType"],
    ["person_type"],
    ["contactType"],
    ["contact_type"],
    ["persona"],
    ["role"],
    ["jobTitle"],
    ["job_title"],
    ["occupation"],
    ["participantRole"],
    ["participantJobTitle"],
    ["participant", "role"],
    ["participant", "jobTitle"],
    ["participant", "job_title"],
    ["contact", "role"],
    ["contact", "jobTitle"],
    ["person", "role"],
    ["person", "jobTitle"],
    ["profile", "role"],
    ["profile", "jobTitle"],
    ["user", "role"],
    ["user", "jobTitle"],
    ["capturedDetails", "role"],
    ["capturedDetails", "jobTitle"],
    ["leadDetails", "role"],
    ["leadDetails", "jobTitle"],
    ["details", "role"],
    ["details", "jobTitle"],
  ]);

  if (stored) return stored;

  const profileText = [
    readString(data.bio),
    readString(data.about),
    readString(data.description),
    readString(data.profileDescription),
    readString(data.participantBio),
    readString(data.participantDescription),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  // Only inspect the message when it was written by the other person.
  // Otherwise Bantico would classify the relationship from the user's own
  // outreach copy, which caused almost everyone to become a potential customer.
  const incomingMessage = outgoing ? "" : message.toLowerCase();
  const context = `${profileText} ${incomingMessage}`.trim();

  if (!context) return "Not identified yet";

  if (
    /\bagency owner\b|\b(?:i(?:'m| am)|as) (?:an? )?agency owner\b|\b(?:i|we) (?:own|run|founded|started) (?:an? )?(?:[a-z-]+ )?agency\b/.test(
      context,
    )
  ) {
    return "Agency owner";
  }

  if (
    /\bco[- ]?founder\b|\b(?:i(?:'m| am)|as) (?:a )?founder\b|\b(?:i|we) (?:founded|started|am building|are building) (?:a |our )?(?:startup|company|business|saas|app)\b/.test(
      context,
    )
  ) {
    return "Founder";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?freelancer\b|\bi freelance\b|\bfreelance (?:designer|developer|marketer|writer|consultant)\b/.test(
      context,
    )
  ) {
    return "Freelancer";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:software engineer|software developer|full[- ]?stack developer|front[- ]?end developer|back[- ]?end developer|developer|programmer)\b|\bi (?:work|build) as (?:a )?(?:developer|engineer)\b/.test(
      context,
    )
  ) {
    return "Developer";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:product designer|ux designer|ui designer|graphic designer|designer)\b/.test(
      context,
    )
  ) {
    return "Designer";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:product manager|product lead|head of product)\b/.test(
      context,
    )
  ) {
    return "Product manager";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:consultant|advisor)\b|\bi work in consulting\b/.test(
      context,
    )
  ) {
    return "Consultant";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:marketer|growth marketer|growth lead|growth manager|seo specialist|content strategist|marketing manager)\b|\bi work in marketing\b/.test(
      context,
    )
  ) {
    return "Marketer";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:an? )?(?:sales rep|salesperson|account executive|business development manager|sdr|bdr)\b|\bi work in sales\b/.test(
      context,
    )
  ) {
    return "Sales";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:a )?(?:recruiter|talent partner|hiring manager)\b|\bi work in recruiting\b/.test(
      context,
    )
  ) {
    return "Recruiter";
  }

  if (
    /\b(?:i(?:'m| am)|as) (?:an? )?(?:investor|angel investor|venture capitalist|vc)\b/.test(
      context,
    )
  ) {
    return "Investor";
  }

  return "Not identified yet";
}

function deriveStage(
  data: DocumentData,
  message: string,
  outgoing: boolean,
): Stage {
  const saved =
    normalizeStage(data.stage) ||
    normalizeStage(data.relationshipStage) ||
    normalizeStage(data.salesStage) ||
    normalizeStage(data.leadStage) ||
    normalizeStage(data.relationshipType) ||
    normalizeStage(data.leadType);
  if (saved) return saved;

  const paymentStatus = readString(data.paymentStatus).toLowerCase();
  const confirmedCustomer =
    data.isCustomer === true ||
    data.customer === true ||
    paymentStatus === "paid" ||
    Boolean(data.customerSince) ||
    Boolean(data.convertedAt);

  if (confirmedCustomer) return "Customer";

  // Never infer the lead's intent from a message sent by the current user.
  if (outgoing) return "Contacted";

  const text = message.toLowerCase();

  if (
    /not interested|no thanks|not a fit|please stop|do not contact|remove me/.test(
      text,
    )
  ) {
    return "Unqualified";
  }

  if (
    /call booked|meeting booked|meeting scheduled|calendar invite|scheduled (?:a|the) call|booked (?:a|the) call/.test(
      text,
    )
  ) {
    return "Call booked";
  }

  if (
    /ready to move forward|send (?:the )?(?:contract|proposal|invoice)|let'?s do it|budget approved|we want to proceed|i want to proceed/.test(
      text,
    )
  ) {
    return "Qualified";
  }

  if (
    /\binterested\b|tell me more|would love to (?:try|test|see)|can you send|do you have (?:a )?(?:demo|website|link)|what (?:does|do) (?:it|you) cost|pricing|price|deliverables|case stud|examples/.test(
      text,
    )
  ) {
    return "Interested";
  }

  return "Replied";
}

function deriveTags(
  data: DocumentData,
  message: string,
  outgoing: boolean,
) {
  const stored = readTags(data);
  if (stored.length) return stored;

  // Tags describe signals from the other person. Do not infer them from the
  // user's own outbound message.
  if (outgoing) return [];

  const text = message.toLowerCase();
  const tags: string[] = [];

  if (
    /would love to (?:beta )?test|(?:i(?:'d| would)|we(?:'d| would)) (?:love|like|be happy) to (?:beta )?test|happy to (?:beta )?test|sign me up for (?:the )?beta|i can test (?:it|the product)|let me test/.test(
      text,
    )
  ) {
    tags.push("Beta tester");
  }

  if (
    /happy to (?:share|give|provide) feedback|willing to (?:share|give|provide) feedback|open to (?:sharing|giving|providing) feedback|i can (?:share|give|provide) feedback|user research interview/.test(
      text,
    )
  ) {
    tags.push("Research contact");
  }

  if (
    /would love to partner|open to (?:a )?partnership|interested in (?:a )?partnership|let'?s collaborate|happy to collaborate|potential partnership/.test(
      text,
    )
  ) {
    tags.push("Potential partner");
  }

  if (
    /customer support|support request|technical issue|bug report|i found a bug|not working|doesn'?t work/.test(
      text,
    )
  ) {
    tags.push("Customer support");
  }

  if (/https?:\/\/\S+|\bwww\.\S+|\b[a-z0-9-]+\.(?:com|io|ai|co|net|org)\b/i.test(message)) {
    tags.push("Website shared");
  }

  if (/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i.test(message)) {
    tags.push("Email shared");
  }

  return Array.from(new Set(tags));
}

function deriveNextStep({
  data,
  stage,
  outgoing,
  lastActivityAt,
}: {
  data: DocumentData;
  stage: Stage;
  outgoing: boolean;
  lastActivityAt: number;
}) {
  const stored =
    readString(data.nextStep) ||
    readString(data.recommendedAction) ||
    readString(data.nextAction);
  if (stored) return stored;

  const ageDays = lastActivityAt
    ? (Date.now() - lastActivityAt) / 86_400_000
    : 0;

  if (stage === "Unqualified") return "No action";
  if (stage === "Customer") return "Maintain relationship";
  if (stage === "Call booked") return "Prepare for the call";

  if (!outgoing) {
    if (stage === "Interested") return "Reply with answers and details";
    if (stage === "Qualified") return "Reply and schedule the next step";
    return "Reply";
  }

  return ageDays >= 3 ? "Follow up" : "Waiting for reply";
}

function isRedditSystemRelationship(person: Person) {
  const username = person.redditUsername.toLowerCase();
  const text = person.lastMessage.toLowerCase();
  return (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]" ||
    /you have been (?:temporarily )?(?:muted|banned)|moderator team|modmail muting/.test(text)
  );
}

function mapConversationDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): Person {
  const data = snapshot.data();
  const username = normalizeRedditUsername(
    readString(data.participantName) ||
      readString(data.participantId) ||
      "Unknown Reddit user",
  );
  const lastMessage =
    readMessageText(data.lastMessage) ||
    readString(data.preview) ||
    "No messages yet";
  const lastMessageRecord =
    data.lastMessage && typeof data.lastMessage === "object"
      ? (data.lastMessage as Record<string, unknown>)
      : undefined;
  const direction =
    readString(lastMessageRecord?.direction) ||
    readString(data.lastMessageDirection) ||
    readString(data.direction);
  const outgoing = isOutgoingDirection(direction);
  const lastActivityAt =
    toMillis(data.lastMessageAt) ||
    toMillis(data.lastMessageTimestamp) ||
    toMillis(lastMessageRecord?.createdAt) ||
    toMillis(lastMessageRecord?.sentAt) ||
    toMillis(lastMessageRecord?.timestamp) ||
    toMillis(data.createdAt);
  const stage = deriveStage(data, lastMessage, outgoing);

  return {
    id: snapshot.id,
    redditUsername: username,
    avatarUrl: extractStoredAvatarUrl(data),
    whoTheyAre: deriveWhoTheyAre(data, lastMessage, outgoing),
    stage,
    tags: deriveTags(data, lastMessage, outgoing),
    nextStep: deriveNextStep({
      data,
      stage,
      outgoing,
      lastActivityAt,
    }),
    lastInteraction: formatRelativeTime(lastActivityAt),
    source: "Reddit",
    lastMessage,
  };
}


function getMessageInteractionTimestamp(data: DocumentData) {
  return (
    toMillis(data.createdAt) ||
    toMillis(data.sentAt) ||
    toMillis(data.timestamp) ||
    toMillis(data.messageCreatedAt) ||
    toMillis(data.zernioCreatedAt) ||
    toMillis(data.created_at) ||
    toMillis(data.sent_at) ||
    toMillis(data.message_created_at)
  );
}

async function fetchLastInteractionFromSyncedZernioMessages(
  userId: string,
  conversationId: string,
) {
  const messagesReference = collection(
    db,
    "users",
    userId,
    "redditChats",
    conversationId,
    "messages",
  );

  const messagesSnapshot = await getDocs(messagesReference);

  return messagesSnapshot.docs.reduce((latestTimestamp, messageSnapshot) => {
    return Math.max(
      latestTimestamp,
      getMessageInteractionTimestamp(messageSnapshot.data()),
    );
  }, 0);
}

function loadColumnWidths(): Record<ColumnKey, number> {
  if (typeof window === "undefined") return DEFAULT_COLUMN_WIDTHS;

  try {
    const value = window.localStorage.getItem(COLUMN_STORAGE_KEY);
    if (!value) return DEFAULT_COLUMN_WIDTHS;

    return {
      ...DEFAULT_COLUMN_WIDTHS,
      ...(JSON.parse(value) as Partial<Record<ColumnKey, number>>),
    };
  } catch {
    return DEFAULT_COLUMN_WIDTHS;
  }
}


function Checkbox({
  checked,
  indeterminate = false,
  label,
  onChange,
}: {
  checked: boolean;
  indeterminate?: boolean;
  label: string;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-label={label}
      aria-checked={indeterminate ? "mixed" : checked}
      onClick={(event) => {
        event.stopPropagation();
        onChange();
      }}
      className={[
        "flex h-[16px] w-[16px] shrink-0 items-center justify-center border transition-colors",
        checked || indeterminate
          ? "border-[#8677ff] bg-[#8677ff] text-white"
          : "border-[#d9dade] bg-[#FAFAFA] text-transparent hover:border-[#a2a4a7]",
      ].join(" ")}
      style={{ borderRadius: 5 }}
    >
      {indeterminate ? (
        <span className="h-[1.5px] w-[7px] rounded-full bg-[#FAFAFA]" />
      ) : (
        <Check className="h-[10px] w-[10px]" strokeWidth={2.6} />
      )}
    </button>
  );
}

function ToolbarButton({
  children,
  active = false,
  onClick,
}: {
  children: React.ReactNode;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        "inline-flex h-[30px] shrink-0 items-center gap-[6px] border px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] transition-colors",
        active
          ? "border-[#d8d3ff] bg-[#f7f5ff]"
          : "border-[#e2e3e6] bg-[#FAFAFA] hover:bg-[#f8f8f8]",
      ].join(" ")}
      style={{ borderRadius: 7 }}
    >
      {children}
    </button>
  );
}

function forceRounded(
  node: HTMLElement | null,
  radius = "8px",
) {
  if (!node) return;
  node.style.setProperty("border-radius", radius, "important");
}

function NeutralPersonAvatar({
  username,
  avatarUrl,
  size = 16,
}: {
  username: string;
  avatarUrl?: string;
  size?: number;
}) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const resolvedAvatarUrl =
    avatarUrl && !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(username || "reddit");

  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden bg-[#f0f1f2] text-[#8e9094]"
      style={{ borderRadius: "50%", width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedAvatarUrl}
        alt={`u/${username} avatar`}
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() => setImageFailed(true)}
      />
    </span>
  );
}

function ResizeHandle({
  column,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const appliedDeltaRef = useRef(0);

  useEffect(() => {
    if (!dragging) return;

    const handleMove = (event: MouseEvent) => {
      const totalDelta = event.clientX - startXRef.current;
      const incrementalDelta = totalDelta - appliedDeltaRef.current;
      appliedDeltaRef.current = totalDelta;
      onResize(column, incrementalDelta);
    };

    const handleUp = () => {
      setDragging(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);

    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
  }, [column, dragging, onResize]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      onDoubleClick={() => onReset(column)}
      onMouseDown={(event) => {
        event.preventDefault();
        event.stopPropagation();
        startXRef.current = event.clientX;
        appliedDeltaRef.current = 0;
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      className="absolute -right-[5px] top-0 z-30 h-full w-[10px] cursor-col-resize"
    >
      <span
        className={[
          "absolute bottom-0 left-[4px] top-0 w-px transition-colors",
          dragging ? "bg-[#8677ff]" : "bg-transparent hover:bg-[#80acff]",
        ].join(" ")}
      />
    </div>
  );
}

function HeaderCell({
  column,
  icon,
  label,
  onResize,
  onReset,
}: {
  column: ColumnKey;
  icon: React.ReactNode;
  label: string;
  onResize: (column: ColumnKey, delta: number) => void;
  onReset: (column: ColumnKey) => void;
}) {
  return (
    <th className="relative h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d]">
      <div className="flex min-w-0 items-center gap-[7px]">
        <span className="shrink-0 text-[#8b8d91]">{icon}</span>
        <span className="truncate">{label}</span>
        <MoreHorizontal className="ml-auto h-[13px] w-[13px] shrink-0 text-[#a2a4a7]" />
      </div>
      <ResizeHandle column={column} onResize={onResize} onReset={onReset} />
    </th>
  );
}

function getTagPillStyle(tag: string) {
  let hash = 0;

  for (const character of tag) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return TAG_PILL_STYLES[hash % TAG_PILL_STYLES.length];
}

function StagePill({ stage }: { stage: Stage }) {
  return (
    <span
      className={[
        "inline-flex h-6 max-w-full min-w-0 items-center justify-center gap-[4px] truncate border-[0.5px] px-[7px] py-[2px] text-[12px] font-[500] leading-5 outline-none",
        STAGE_PILL_STYLES[stage],
      ].join(" ")}
      style={{ borderRadius: 6 }}
      title={stage}
    >
      <span className="min-w-0 truncate leading-5">{stage}</span>
    </span>
  );
}

function TagPill({
  tag,
  neutral = false,
}: {
  tag: string;
  neutral?: boolean;
}) {
  return (
    <span
      className={[
        "inline-flex h-6 max-w-[132px] min-w-0 shrink-0 items-center justify-center gap-[4px] truncate border-[0.5px] px-[7px] py-[2px] text-[12px] font-[500] leading-5 outline-none",
        neutral ? NEUTRAL_TAG_PILL_STYLE : getTagPillStyle(tag),
      ].join(" ")}
      style={{ borderRadius: 6 }}
      title={tag}
    >
      <span className="min-w-0 truncate leading-5">{tag}</span>
    </span>
  );
}

function TextEditor({
  value,
  onSave,
  type = "text",
}: {
  value: string;
  onSave: (value: string) => void;
  type?: "text";
}) {
  const [draft, setDraft] = useState(value);

  return (
    <input
      autoFocus
      type={type}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onSave(draft)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSave(draft);
        if (event.key === "Escape") onSave(value);
      }}
      className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] text-[#26272a] outline-none ring-2 ring-[#266df01a]"
      style={{ borderRadius: 6 }}
    />
  );
}

function PersonHoverCard({
  card,
  onMouseEnter,
  onMouseLeave,
  onOpenDetails,
}: {
  card: NonNullable<PersonHoverCardState>;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onOpenDetails: (person: Person, focus?: PersonDetailFocus) => void;
}) {
  const { person } = card;
  const profileUrl = `https://www.reddit.com/user/${encodeURIComponent(person.redditUsername)}`;
  const profileLabel = `reddit.com/u/${person.redditUsername}`;

  return (
    <div
      role="dialog"
      aria-label={`${person.redditUsername} quick preview`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="fixed z-[200] w-[320px] bg-transparent text-[#303236]"
      style={{
        top: card.top,
        left: card.left,
        background: "transparent",
        filter:
          "drop-shadow(0 14px 24px rgba(28, 40, 64, 0.18)) drop-shadow(0 2px 5px rgba(28, 40, 64, 0.10))",
        isolation: "isolate",
      }}
    >
      <div
        ref={(node) => {
          if (!node) return;

          // Force the radius with inline !important because the app's global
          // styles can otherwise override normal rounded utilities.
          node.style.setProperty("border-radius", "14px", "important");
          node.style.setProperty("overflow", "hidden", "important");
          node.style.setProperty(
            "clip-path",
            "inset(0 round 14px)",
            "important",
          );
        }}
        className="!overflow-hidden !rounded-[14px] border border-[#e1e2e5] bg-[#FAFAFA]"
        style={{
          borderRadius: "14px",
          overflow: "hidden",
          clipPath: "inset(0 round 14px)",
          backgroundClip: "padding-box",
          transform: "translateZ(0)",
        }}
      >
      <div className="flex min-h-[62px] items-center gap-[10px] px-[12px] py-[10px]">
        <span
            ref={(node) => {
            node?.style.setProperty("border-radius", "9999px", "important");
            node?.style.setProperty("overflow", "hidden", "important");
            }}
            className="flex h-[32px] w-[32px] shrink-0 items-center justify-center overflow-hidden bg-[#f0f1f2] text-[#85878b]"
            style={{
            borderRadius: "9999px",
            }}
        >
            <UserRound
            className="h-[18px] w-[18px]"
            strokeWidth={1.75}
            />
        </span>


        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-[6px]">
            <button
              type="button"
              onClick={() => onOpenDetails(person)}
              className="min-w-0 truncate text-left text-[14px] font-[600] leading-[18px] text-[#242528] hover:underline"
            >
              {person.redditUsername}
            </button>
            <button
              ref={(node) => forceRounded(node, "6px")}
              type="button"
              aria-label="Favorite person"
              className="flex h-[22px] w-[22px] shrink-0 items-center justify-center bg-transparent text-[#8c8e92] transition-colors hover:bg-black/[0.05]"
              style={{ borderRadius: "6px" }}
            >
              <Star className="h-[13px] w-[13px]" strokeWidth={1.7} />
            </button>
          </div>

          <div className="mt-[2px] truncate text-[12px] leading-[16px] text-[#85878b]">
            {person.whoTheyAre}
          </div>
        </div>
      </div>

        <div className="border-y border-[#ececef] bg-[#FAFAFA] px-[12px] py-[9px]">
          <div className="flex min-w-0 flex-wrap items-center gap-[6px]">
            <StagePill stage={person.stage} />

            {person.tags.slice(0, 2).map((tag) => (
              <TagPill key={tag} tag={tag} />
            ))}

            {person.tags.length > 2 ? (
              <TagPill tag={`+${person.tags.length - 2}`} neutral />
            ) : null}
          </div>
        </div>

        <div className="px-[10px] py-[8px]">
          {profileUrl ? (
            <a
              ref={(node) => forceRounded(node, "8px")}
              href={profileUrl}
              target="_blank"
              rel="noreferrer"
              className="flex h-[34px] min-w-0 items-center gap-[8px] px-[8px] text-[13px] text-[#266df0] transition-colors hover:bg-[#FAFAFA]"
              style={{ borderRadius: "8px" }}
            >
              <ExternalLink
                className="h-[14px] w-[14px] shrink-0 text-[#65676b]"
                strokeWidth={1.8}
              />
              <span className="min-w-0 flex-1 truncate">{profileLabel}</span>
              <ExternalLink className="h-[12px] w-[12px] shrink-0 text-[#a0a2a6]" />
            </a>
          ) : (
            <div
              ref={(node) => forceRounded(node, "8px")}
              className="flex h-[34px] min-w-0 items-center gap-[8px] px-[8px] text-[13px] text-[#8a8c90]"
              style={{ borderRadius: "8px" }}
            >
              <ExternalLink
                className="h-[14px] w-[14px] shrink-0 text-[#8a8c90]"
                strokeWidth={1.8}
              />
              <span className="min-w-0 flex-1 truncate">{profileLabel}</span>
            </div>
          )}
        </div>

        <div className="flex h-[48px] items-center gap-[7px] border-t border-[#ececef] px-[10px]">
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open notes"
            title="Open notes"
            onClick={() => onOpenDetails(person, "notes")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-[#FAFAFA] text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#FAFAFA]"
            style={{ borderRadius: "8px" }}
          >
            <FileText className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open tasks"
            title="Open tasks"
            onClick={() => onOpenDetails(person, "tasks")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-[#FAFAFA] text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#FAFAFA]"
            style={{ borderRadius: "8px" }}
          >
            <Check className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
          <button
            ref={(node) => forceRounded(node, "8px")}
            type="button"
            aria-label="Open comments"
            title="Open comments"
            onClick={() => onOpenDetails(person, "comments")}
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dfe0e3] bg-[#FAFAFA] text-[#626469] shadow-[0_1px_2px_rgba(16,17,18,0.04)] transition-colors hover:bg-[#FAFAFA]"
            style={{ borderRadius: "8px" }}
          >
            <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function PeoplePage() {
  const router = useRouter();
  const [people, setPeople] = useState<Person[]>(INITIAL_PEOPLE);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [stageFilters, setStageFilters] = useState<Stage[]>([]);
  const [openMenu, setOpenMenu] = useState<
    "view" | "filter" | "import" | null
  >(null);
  const [columnWidths, setColumnWidths] =
    useState<Record<ColumnKey, number>>(DEFAULT_COLUMN_WIDTHS);
  const [editingCell, setEditingCell] = useState<EditingCell>(null);
  const [showNewPersonModal, setShowNewPersonModal] = useState(false);
  const [newRedditUsername, setNewRedditUsername] = useState("");
  const [newWhoTheyAre, setNewWhoTheyAre] = useState("");
  const [newNextStep, setNewNextStep] = useState("");
  const tableScrollRef = useRef<HTMLDivElement | null>(null);
  const footerTrackRef = useRef<HTMLDivElement | null>(null);
  const [personHoverCard, setPersonHoverCard] =
    useState<PersonHoverCardState>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setColumnWidths(loadColumnWidths());
    setHydrated(true);

    return onAuthStateChanged(auth, (user) => {
      setCurrentUserId(user?.uid ?? null);
      if (!user) setPeople([]);
    });
  }, []);

  useEffect(() => {
    if (!currentUserId) return;

    let cancelled = false;
    let snapshotVersion = 0;

    const relationshipsReference = collection(
      db,
      "users",
      currentUserId,
      "redditChats",
    );

    const unsubscribe = onSnapshot(
      relationshipsReference,
      (snapshot) => {
        const version = ++snapshotVersion;
        const basePeople = snapshot.docs
          .map(mapConversationDocument)
          .filter((person) => !isRedditSystemRelationship(person))
          .sort((first, second) => {
            const firstRank = STAGE_RANK[first.stage];
            const secondRank = STAGE_RANK[second.stage];
            return secondRank - firstRank;
          });

        setPeople(basePeople);

        void Promise.all(
          basePeople.map(async (person) => {
            if (person.lastInteraction !== "—") return person;

            try {
              const timestamp =
                await fetchLastInteractionFromSyncedZernioMessages(
                  currentUserId,
                  person.id,
                );

              return timestamp
                ? {
                    ...person,
                    lastInteraction: formatRelativeTime(timestamp),
                  }
                : person;
            } catch (error) {
              console.error(
                `Last interaction could not be loaded for ${person.redditUsername}`,
                error,
              );
              return person;
            }
          }),
        ).then((peopleWithLastInteraction) => {
          if (cancelled || version !== snapshotVersion) return;
          setPeople(peopleWithLastInteraction);
        });
      },
      (error) => {
        console.error("Relationships could not be loaded", error);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      COLUMN_STORAGE_KEY,
      JSON.stringify(columnWidths),
    );
  }, [columnWidths, hydrated]);

  const rows = useMemo(() => {
    const filtered =
      stageFilters.length === 0
        ? people
        : people.filter((person) =>
            stageFilters.includes(person.stage),
          );

    return [...filtered].sort(
      (a, b) =>
        STAGE_RANK[b.stage] -
        STAGE_RANK[a.stage],
    );
  }, [people, stageFilters]);

  const allVisibleSelected =
    rows.length > 0 && rows.every((person) => selectedIds.has(person.id));
  const someVisibleSelected =
    !allVisibleSelected && rows.some((person) => selectedIds.has(person.id));

  const totalTableWidth =
    Object.values(columnWidths).reduce<number>((sum, width) => sum + width, 0) + 340;

  function syncStickyFooter() {
    const scrollLeft = tableScrollRef.current?.scrollLeft ?? 0;

    if (footerTrackRef.current) {
      footerTrackRef.current.style.transform = `translate3d(${-scrollLeft}px, 0, 0)`;
    }
  }

  useEffect(() => {
    syncStickyFooter();
  }, [columnWidths]);

  useEffect(() => {
    return () => {
      if (hoverOpenTimerRef.current) clearTimeout(hoverOpenTimerRef.current);
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
    };
  }, []);

  function cancelHoverClose() {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }

  function schedulePersonHoverCard(
    person: Person,
    anchor: HTMLElement,
  ) {
    cancelHoverClose();

    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
    }

    const rect = anchor.getBoundingClientRect();

    hoverOpenTimerRef.current = setTimeout(() => {
      const cardWidth = 320;
      const estimatedCardHeight = 166;
      const viewportPadding = 12;
      const gap = 4;

      let left = rect.left - 6;
      left = Math.max(
        viewportPadding,
        Math.min(left, window.innerWidth - cardWidth - viewportPadding),
      );

      let top = rect.bottom + gap;
      if (top + estimatedCardHeight > window.innerHeight - viewportPadding) {
        top = rect.top - estimatedCardHeight - gap;
      }

      top = Math.max(
        viewportPadding,
        Math.min(top, window.innerHeight - estimatedCardHeight - viewportPadding),
      );

      setPersonHoverCard({ person, top, left });
    }, 230);
  }

  function scheduleHoverClose() {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
    }

    hoverCloseTimerRef.current = setTimeout(() => {
      setPersonHoverCard(null);
    }, 150);
  }

  function openPersonDetails(person: Person, focus?: PersonDetailFocus) {
    if (hoverOpenTimerRef.current) {
      clearTimeout(hoverOpenTimerRef.current);
      hoverOpenTimerRef.current = null;
    }

    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }

    setPersonHoverCard(null);

    const detailPath = `/records/people/${encodeURIComponent(person.id)}`;
    router.push(focus ? `${detailPath}?focus=${focus}` : detailPath);
  }

  function updatePerson(id: string, patch: Partial<Person>) {
    setPeople((current) =>
      current.map((person) =>
        person.id === id ? { ...person, ...patch } : person,
      ),
    );
  }

  function toggleRow(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllVisible() {
    setSelectedIds((current) => {
      const next = new Set(current);

      if (allVisibleSelected) {
        rows.forEach((person) => next.delete(person.id));
      } else {
        rows.forEach((person) => next.add(person.id));
      }

      return next;
    });
  }

  function resizeColumn(column: ColumnKey, delta: number) {
    setColumnWidths((current) => ({
      ...current,
      [column]: Math.max(
        MIN_COLUMN_WIDTHS[column],
        Math.min(650, current[column] + delta),
      ),
    }));
  }

  function resetColumn(column: ColumnKey) {
    setColumnWidths((current) => ({
      ...current,
      [column]: DEFAULT_COLUMN_WIDTHS[column],
    }));
  }

  function toggleStageFilter(stage: Stage) {
    setStageFilters((current) =>
      current.includes(stage)
        ? current.filter((item) => item !== stage)
        : [...current, stage],
    );
  }

  function createPerson() {
    const name = newRedditUsername.trim();

    if (!name) return;

    const person: Person = {
      id: `person-${Date.now()}`,
      redditUsername: name,
      whoTheyAre: newWhoTheyAre.trim() || "Not identified yet",
      stage: "Contacted",
      tags: [],
      nextStep: newNextStep.trim() || "Review relationship",
      lastInteraction: "Now",
      source: "Reddit",
      lastMessage: "Added manually",
    };

    setPeople((current) => [person, ...current]);
    setNewRedditUsername("");
    setNewWhoTheyAre("");
    setNewNextStep("");
    setShowNewPersonModal(false);
  }

  function renderEditableText(
    person: Person,
    field: EditableField,
    value: string,
    options?: { muted?: boolean },
  ) {
    const editing =
      editingCell?.id === person.id && editingCell.field === field;

    if (editing) {
      return (
        <TextEditor
          value={value}
          onSave={(nextValue) => {
            updatePerson(person.id, { [field]: nextValue });
            setEditingCell(null);
          }}
        />
      );
    }

    return (
      <button
        type="button"
        onDoubleClick={() => setEditingCell({ id: person.id, field })}
        className={[
          "w-full truncate text-left text-[13px]",
          options?.muted ? "text-[#929498]" : "text-[#303236]",
        ].join(" ")}
        title={
          field === "redditUsername"
            ? undefined
            : `${value || "Empty"} — double-click to edit`
        }
      >
        {value || "—"}
      </button>
    );
  }

  return (
    <main
      className="relative flex h-[100dvh] min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[#FAFAFA] text-[#101112]"
      style={{
        fontFamily:
          "Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
      }}
      onClick={() => setOpenMenu(null)}
    >
      <header className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex min-w-0 items-center gap-[8px]">
          <button
            type="button"
            aria-label="Toggle sidebar"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#4f5155] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <PanelLeft className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>

          <div className="flex min-w-0 items-center gap-[7px]">
            <UsersRound className="h-[15px] w-[15px] shrink-0 text-[#55575b]" strokeWidth={1.8} />
            <h1 className="truncate text-[14px] font-[500] text-[#26272a]">
              Relationships
            </h1>
          </div>

          <button
            type="button"
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#f1f1f1] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#ececec]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            All
          </button>

          <button
            type="button"
            aria-label="Add view"
            className="flex h-[28px] w-[28px] shrink-0 items-center justify-center text-[#77797d] hover:bg-black/[0.04]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[15px] w-[15px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "import" ? null : "import",
                )
              }
              className="inline-flex h-[30px] items-center gap-[6px] bg-transparent px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-black/[0.04]"
              style={{ borderRadius: 7 }}
            >
              <Download className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Import / Export
              <ChevronDown className="h-[13px] w-[13px] text-[#7b7d81]" />
            </button>

            {openMenu === "import" ? (
              <div
                className="absolute right-0 top-[35px] z-50 w-[190px] border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                {["Import CSV", "Export current view", "Download template"].map(
                  (label) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => setOpenMenu(null)}
                      className="flex h-[34px] w-full items-center px-[8px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                      style={{ borderRadius: 7 }}
                    >
                      {label}
                    </button>
                  ),
                )}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setShowNewPersonModal(true)}
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[10px] text-[13px] font-[500] text-[#26272a] shadow-[0_1px_2px_rgba(16,17,18,0.05)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Create relationship
          </button>
        </div>
      </header>

      <div className="relative flex h-[48px] shrink-0 items-center justify-between border-b border-[#ececef] bg-[#FAFAFA] px-[12px]">
        <div className="flex items-center gap-[8px]">
          <div className="relative" onClick={(event) => event.stopPropagation()}>
            <button
              type="button"
              onClick={() =>
                setOpenMenu((current) =>
                  current === "filter" ? null : "filter",
                )
              }
              className={[
                "inline-flex h-[30px] items-center gap-[6px] border px-[9px] text-[13px] font-[500] shadow-[0_1px_2px_rgba(16,17,18,0.03)]",
                stageFilters.length > 0 || openMenu === "filter"
                  ? "border-[#b9cdf8] bg-[#f5f8ff] text-[#215bc4]"
                  : "border-[#dedfe2] bg-[#FAFAFA] text-[#303236] hover:bg-[#f5f5f5]",
              ].join(" ")}
              style={{ borderRadius: 7 }}
            >
              <Filter className="h-[14px] w-[14px]" strokeWidth={1.8} />
              Filter
            </button>

            {openMenu === "filter" ? (
              <div
                className="absolute left-0 top-[35px] z-50 w-[220px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
                style={{ borderRadius: 10 }}
              >
                <div className="flex items-center justify-between px-[7px] py-[5px]">
                  <span className="text-[12px] font-[550] text-[#8a8c90]">
                    Stage
                  </span>
                  {stageFilters.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => setStageFilters([])}
                      className="text-[12px] font-[500] text-[#266df0]"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {STAGES.map((stage) => (
                  <button
                    key={stage}
                    type="button"
                    onClick={() => toggleStageFilter(stage)}
                    className="flex h-[34px] w-full items-center gap-[8px] px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                    style={{ borderRadius: 7 }}
                  >
                    <span
                      className={[
                        "flex h-[16px] w-[16px] items-center justify-center border",
                        stageFilters.includes(stage)
                          ? "border-[#8677ff] bg-[#8677ff] text-white"
                          : "border-[#d9dade] bg-[#FAFAFA] text-transparent",
                      ].join(" ")}
                      style={{ borderRadius: 5 }}
                    >
                      <Check className="h-[10px] w-[10px]" strokeWidth={2.5} />
                    </span>
                    {stage}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <button
            type="button"
            aria-label="Search relationships"
            className="flex h-[30px] w-[30px] items-center justify-center border border-[#dedfe2] bg-[#FAFAFA] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Search className="h-[14px] w-[14px]" strokeWidth={1.8} />
          </button>
        </div>

        <div className="relative" onClick={(event) => event.stopPropagation()}>
          <button
            type="button"
            onClick={() =>
              setOpenMenu((current) => (current === "view" ? null : "view"))
            }
            className="inline-flex h-[30px] items-center gap-[6px] border border-[#dedfe2] bg-[#FAFAFA] px-[9px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(16,17,18,0.03)] hover:bg-[#f5f5f5]"
            style={{ borderRadius: 7 }}
          >
            <Rows3 className="h-[14px] w-[14px]" strokeWidth={1.8} />
            Display
          </button>

          {openMenu === "view" ? (
            <div
              className="absolute right-0 top-[35px] z-50 w-[230px] border border-black/[0.08] bg-[#FAFAFA] p-[6px] shadow-[0_12px_34px_rgba(28,40,64,0.16)]"
              style={{ borderRadius: 10 }}
            >
              <div className="px-[7px] py-[6px] text-[12px] font-[550] text-[#8a8c90]">
                Table settings
              </div>
              <button
                type="button"
                onClick={() => setColumnWidths(DEFAULT_COLUMN_WIDTHS)}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Reset column widths
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="flex h-[34px] w-full items-center px-[7px] text-left text-[13px] text-[#303236] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                Refresh relationships
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-[#FAFAFA]">
        <div
          ref={tableScrollRef}
          onScroll={() => {
            syncStickyFooter();
            setPersonHoverCard(null);
          }}
          className="h-full w-full overflow-auto bg-[#FAFAFA]"
          style={{ paddingBottom: 36 }}
        >
          <table
          className="table-fixed border-separate border-spacing-0 text-[13px]"
          style={{ width: totalTableWidth, minWidth: "100%" }}
        >
          <colgroup>
            <col style={{ width: columnWidths.person }} />
            <col style={{ width: columnWidths.whoTheyAre }} />
            <col style={{ width: columnWidths.stage }} />
            <col style={{ width: columnWidths.tags }} />
            <col style={{ width: columnWidths.nextStep }} />
            <col style={{ width: columnWidths.lastInteraction }} />
            <col style={{ width: columnWidths.source }} />
            <col style={{ width: 340 }} />
          </colgroup>

          <thead className="sticky top-0 z-40 bg-[#FAFAFA]">
            <tr>
              <th className="sticky left-0 z-50 h-[40px] border-b border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-left text-[13px] font-[450] text-[#77797d] shadow-[1px_0_0_#ececef]">
                <div className="flex items-center gap-[9px]">
                  <Checkbox
                    checked={allVisibleSelected}
                    indeterminate={someVisibleSelected}
                    label="Select all relationships"
                    onChange={toggleAllVisible}
                  />
                  <span className="truncate">Person</span>
                  <button
                    type="button"
                    aria-label="New relationship"
                    onClick={() => setShowNewPersonModal(true)}
                    className="ml-auto flex h-[22px] w-[22px] items-center justify-center text-[#8b8d91] hover:bg-black/[0.04]"
                    style={{ borderRadius: 6 }}
                  >
                    <Plus className="h-[13px] w-[13px]" strokeWidth={1.8} />
                  </button>
                </div>
                <ResizeHandle
                  column="person"
                  onResize={resizeColumn}
                  onReset={resetColumn}
                />
              </th>

              <HeaderCell
                column="whoTheyAre"
                icon={<UserRound className="h-[14px] w-[14px]" />}
                label="Who they are"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="stage"
                icon={<Zap className="h-[14px] w-[14px]" />}
                label="Stage"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="tags"
                icon={<Tag className="h-[14px] w-[14px]" />}
                label="Tags"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="nextStep"
                icon={<Clock3 className="h-[14px] w-[14px]" />}
                label="Next step"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="lastInteraction"
                icon={<Mail className="h-[14px] w-[14px]" />}
                label="Last interaction"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <HeaderCell
                column="source"
                icon={<Building2 className="h-[14px] w-[14px]" />}
                label="Source"
                onResize={resizeColumn}
                onReset={resetColumn}
              />
              <th className="h-[40px] border-b border-[#ececef] bg-[#FAFAFA] px-[12px] text-left font-[450] text-[#77797d]">
                <button
                  type="button"
                  className="inline-flex items-center gap-[7px] text-[13px] hover:text-[#303236]"
                >
                  <Plus className="h-[14px] w-[14px]" strokeWidth={1.8} />
                  Add column
                </button>
              </th>
            </tr>
          </thead>

          <tbody>
            {rows.map((person) => {
              const selected = selectedIds.has(person.id);
              const rowBackground = selected ? "bg-[#f3f1ff]" : "bg-[#FAFAFA]";


              return (
                <tr
                  key={person.id}
                  className={[
                    "group",
                    selected ? "bg-[#f3f1ff]" : "hover:bg-[#FAFAFA]",
                  ].join(" ")}
                >
                  <td
                    className={[
                      "sticky left-0 z-20 h-[36px] border-b border-r border-[#ececef] px-[10px] shadow-[1px_0_0_#ececef]",
                      selected
                        ? "bg-[#f3f1ff]"
                        : "bg-[#FAFAFA] group-hover:bg-[#FAFAFA]",
                    ].join(" ")}
                  >
                    <div className="flex min-w-0 items-center gap-[9px]">
                      <Checkbox
                        checked={selected}
                        label={`Select ${person.redditUsername}`}
                        onChange={() => toggleRow(person.id)}
                      />
                      <button
                        type="button"
                        onClick={() => openPersonDetails(person)}
                        className="flex min-w-0 flex-1 items-center gap-[9px] text-left"
                        onMouseEnter={(event) =>
                          schedulePersonHoverCard(
                            person,
                            event.currentTarget,
                          )
                        }
                        onMouseLeave={scheduleHoverClose}
                      >
                        <NeutralPersonAvatar
                          username={person.redditUsername}
                          avatarUrl={person.avatarUrl}
                        />
                        <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-[#303236] hover:underline">
                          {person.redditUsername}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`Open comments for ${person.redditUsername}`}
                        title="Open comments"
                        onClick={() => openPersonDetails(person, "comments")}
                        className="flex h-[22px] w-[22px] shrink-0 items-center justify-center text-[#9da0a5] opacity-0 transition-opacity hover:bg-black/[0.04] group-hover:opacity-100"
                        style={{ borderRadius: 6 }}
                      >
                        <MessageCircle
                          className="h-[12px] w-[12px]"
                          strokeWidth={1.8}
                        />
                      </button>
                    </div>
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(
                      person,
                      "whoTheyAre",
                      person.whoTheyAre,
                      { muted: person.whoTheyAre === "Not identified yet" },
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {editingCell?.id === person.id &&
                    editingCell.field === "stage" ? (
                      <select
                        autoFocus
                        value={person.stage}
                        onChange={(event) => {
                          updatePerson(person.id, {
                            stage: event.target.value as Stage,
                          });
                          setEditingCell(null);
                        }}
                        onBlur={() => setEditingCell(null)}
                        className="h-[28px] w-full border border-[#80acff] bg-[#FAFAFA] px-[6px] text-[13px] outline-none ring-2 ring-[#266df01a]"
                        style={{ borderRadius: 6 }}
                      >
                        {STAGES.map((stage) => (
                          <option key={stage} value={stage}>
                            {stage}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() =>
                          setEditingCell({
                            id: person.id,
                            field: "stage",
                          })
                        }
                        className="flex w-full items-center truncate border-0 bg-transparent p-0 text-left shadow-none ring-0 outline-none"
                        title="Double-click to edit"
                      >
                        <StagePill stage={person.stage} />
                      </button>
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {editingCell?.id === person.id &&
                    editingCell.field === "tags" ? (
                      <TextEditor
                        value={person.tags.join(", ")}
                        onSave={(value) => {
                          updatePerson(person.id, {
                            tags: Array.from(
                              new Set(
                                value
                                  .split(",")
                                  .map((tag) => tag.trim())
                                  .filter(Boolean),
                              ),
                            ),
                          });
                          setEditingCell(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        onDoubleClick={() =>
                          setEditingCell({ id: person.id, field: "tags" })
                        }
                        className="flex w-full min-w-0 items-center gap-[5px] overflow-hidden text-left"
                        title="Double-click to edit tags"
                      >
                        {person.tags.length ? (
                          person.tags
                            .slice(0, 2)
                            .map((tag) => <TagPill key={tag} tag={tag} />)
                        ) : (
                          <span className="text-[13px] text-[#9a9ca0]">—</span>
                        )}
                        {person.tags.length > 2 ? (
                          <TagPill tag={`+${person.tags.length - 2}`} neutral />
                        ) : null}
                      </button>
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(
                      person,
                      "nextStep",
                      person.nextStep,
                      { muted: person.nextStep === "Review relationship" },
                    )}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(person, "lastInteraction", person.lastInteraction, {
                      muted: !person.lastInteraction,
                    })}
                  </td>

                  <td
                    className={`h-[36px] border-b border-r border-[#ececef] px-[10px] ${rowBackground}`}
                  >
                    {renderEditableText(person, "source", person.source, {
                      muted: !person.source,
                    })}
                  </td>

                  <td
                    className={[
                      "h-[36px] border-b border-[#ececef]",
                      selected ? "bg-[#f3f1ff]" : "bg-[#FAFAFA]",
                    ].join(" ")}
                  />
                </tr>
              );
            })}
          </tbody>

        </table>

        </div>

        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 z-50 h-[36px] overflow-hidden border-t border-[#ececef] bg-[#FAFAFA]"
          aria-label="Table calculations"
        >
          <div
            ref={footerTrackRef}
            className="grid h-[36px] will-change-transform"
            style={{
              width: totalTableWidth,
              gridTemplateColumns: `${columnWidths.person}px ${columnWidths.whoTheyAre}px ${columnWidths.stage}px ${columnWidths.tags}px ${columnWidths.nextStep}px ${columnWidths.lastInteraction}px ${columnWidths.source}px 340px`,
            }}
          >
            <div className="h-[36px] border-r border-[#ececef] bg-[#FAFAFA]" />

            {[
              "whoTheyAre",
              "stage",
              "tags",
              "nextStep",
              "lastInteraction",
              "source",
            ].map((field) => (
              <div
                key={field}
                className="flex h-[36px] items-center justify-center border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-center text-[13px] text-[#8a8c90]"
              >
                + Add calculation
              </div>
            ))}

            <div className="h-[36px] bg-[#FAFAFA]" />
          </div>

          <div
            className="absolute left-0 top-0 z-10 flex h-[36px] items-center justify-end border-r border-[#ececef] bg-[#FAFAFA] px-[10px] text-right text-[13px] font-[500] text-[#4e5054]"
            style={{ width: columnWidths.person }}
          >
            {rows.length} count
          </div>
        </div>
      </div>

      {selectedIds.size > 0 ? (
        <div
          className="pointer-events-auto absolute bottom-[62px] left-1/2 z-50 flex -translate-x-1/2 items-center border border-black/[0.08] bg-[#FAFAFA] p-[5px] shadow-[0_4px_12px_-2px_rgba(24,41,75,0.16),0_4px_8px_-4px_rgba(28,40,64,0.12)]"
          style={{ borderRadius: 14 }}
        >
          <button
            type="button"
            onClick={() => setSelectedIds(new Set())}
            className="flex h-[30px] items-center gap-[6px] px-[7px] text-[13px] text-[#55575b] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            <span
              className="bg-[#8677ff] px-[5px] py-[1px] text-[12px] font-[600] text-white"
              style={{ borderRadius: 5 }}
            >
              {selectedIds.size}
            </span>
            Selected
            <X className="h-[13px] w-[13px]" />
          </button>
          <span className="mx-[3px] h-[18px] w-px bg-[#e4e5e7]" />
          {["Add to list", "Prepare outreach", "Run workflow"].map((label) => (
            <button
              key={label}
              type="button"
              className="h-[30px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
              style={{ borderRadius: 7 }}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            className="flex h-[30px] items-center gap-[5px] px-[9px] text-[13px] font-[500] text-[#303236] hover:bg-[#FAFAFA]"
            style={{ borderRadius: 7 }}
          >
            More
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
        </div>
      ) : null}

      {personHoverCard && typeof document !== "undefined"
        ? createPortal(
            <PersonHoverCard
              card={personHoverCard}
              onMouseEnter={cancelHoverClose}
              onMouseLeave={scheduleHoverClose}
              onOpenDetails={openPersonDetails}
            />,
            document.body,
          )
        : null}

      {showNewPersonModal ? (
        <div
          role="presentation"
          onMouseDown={() => setShowNewPersonModal(false)}
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/[0.20] p-[20px] backdrop-blur-[1px]"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="new-person-title"
            onMouseDown={(event) => event.stopPropagation()}
            className="w-full max-w-[480px] overflow-hidden border border-black/[0.08] bg-[#FAFAFA] shadow-[0_18px_80px_rgba(28,40,64,0.24)]"
            style={{ borderRadius: 12 }}
          >
            <div className="flex h-[48px] items-center justify-between border-b border-[#ececef] px-[14px]">
              <div className="flex items-center gap-[8px]">
                <span
                  className="flex h-[22px] w-[22px] items-center justify-center bg-[#f0f1f2] text-[#77797d]"
                  style={{ borderRadius: 6 }}
                >
                  <UserRound className="h-[14px] w-[14px]" strokeWidth={2} />
                </span>
                <h2
                  id="new-person-title"
                  className="text-[14px] font-[600] text-[#26272a]"
                >
                  New relationship
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowNewPersonModal(false)}
                className="flex h-[26px] w-[26px] items-center justify-center text-[#6f7175] hover:bg-black/[0.04]"
                style={{ borderRadius: 7 }}
              >
                <X className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="space-y-[13px] p-[14px]">
              <label className="block">
                <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                  Reddit username
                </span>
                <input
                  autoFocus
                  value={newRedditUsername}
                  onChange={(event) => setNewRedditUsername(event.target.value)}
                  placeholder="u/username"
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>

              <label className="block">
                <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                  Who they are
                </span>
                <input
                  value={newWhoTheyAre}
                  onChange={(event) => setNewWhoTheyAre(event.target.value)}
                  placeholder="Founder, agency owner, beta tester..."
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>

              <label className="block">
                <span className="mb-[5px] block text-[12px] font-[550] text-[#67696d]">
                  Next step
                </span>
                <input
                  value={newNextStep}
                  onChange={(event) => setNewNextStep(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") createPerson();
                  }}
                  placeholder="Optional"
                  className="h-[36px] w-full border border-[#dfe0e3] px-[9px] text-[13px] text-[#26272a] outline-none placeholder:text-[#a2a4a7] focus:border-[#80acff] focus:ring-2 focus:ring-[#266df01a]"
                  style={{ borderRadius: 7 }}
                />
              </label>
            </div>

            <div className="flex items-center justify-end gap-[7px] border-t border-[#ececef] px-[14px] py-[11px]">
              <button
                type="button"
                onClick={() => setShowNewPersonModal(false)}
                className="h-[30px] border border-[#dfe0e3] bg-[#FAFAFA] px-[10px] text-[13px] font-[500] text-[#3f4145] hover:bg-[#f8f8f8]"
                style={{ borderRadius: 7 }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createPerson}
                disabled={!newRedditUsername.trim()}
                className="h-[30px] bg-[#8677ff] px-[11px] text-[13px] font-[550] text-white hover:bg-[#7969f2] disabled:cursor-not-allowed disabled:opacity-50"
                style={{ borderRadius: 7 }}
              >
                Create relationship
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}