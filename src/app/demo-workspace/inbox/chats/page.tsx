"use client";

import React, {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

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
};

export type RedditMessageItem = {
  id: string;
  message: string;
  senderName?: string;
  direction?: string;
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

function trackAppDemoRedditChats(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "reddit_chats",
    source: "reddit_chats",
    ...properties,
  });
}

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
    count: 3,
  },
  {
    id: "tasks",
    label: "Tasks",
    icon: Rows3,
    count: 3,
  },
  {
    id: "files",
    label: "Files",
    icon: FolderOpen,
    count: 3,
  },
];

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

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function isOutgoingMessage(direction?: string) {
  return /outgoing|outbound|sent|self/i.test(direction ?? "");
}

function isRedditSystemConversation(conversation: ConversationItem) {
  const username = conversation.username.toLowerCase();
  const text = `${conversation.subject}\n${conversation.preview}`.toLowerCase();

  if (
    username.startsWith("#") ||
    username === "reddit" ||
    username === "redditadmin" ||
    username === "automoderator" ||
    username === "[deleted]"
  ) {
    return true;
  }

  return /(?:you have been (?:temporarily )?(?:muted|banned)|moderator team|modmail muting|participating in r\/)/i.test(
    text,
  );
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
  messages: RedditMessageItem[],
): LeadDetails {
  const text =
    messages
      .map((message) => message.message)
      .filter(Boolean)
      .join("\n\n") ||
    conversation.fullMessage ||
    conversation.preview;
  const email = cleanExtractedValue(
    text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0],
  );
  const website = extractExternalWebsite(text);
  const nameMatch = text.match(
    /(?:[Mm]y name is|I['’]m|I am)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=[,.\s])/,
  );
  const fullName = cleanExtractedValue(nameMatch?.[1]);
  const companyMatch = text.match(
    /(?:our\s+(?:company|product|startup|app)\s+is\s+called|(?:company|product|startup|app)\s+is\s+called|founder\s+of)\s+([A-Z][A-Za-z0-9&_-]*(?:\s+[A-Z][A-Za-z0-9&_-]*){0,3})(?=[.,!?]|$)/,
  );
  const company = cleanExtractedValue(companyMatch?.[1]);
  const roleMatch = text.match(
    /(?:i'm|i am)\s+(?:the\s+)?(founder|co-founder|ceo|owner|marketing manager|growth lead|developer)/i,
  );
  const role = /founder\s+of/i.test(text)
    ? "Founder"
    : cleanExtractedValue(roleMatch?.[1]);
  const source = cleanExtractedValue(text.match(/r\/[A-Za-z0-9_]+/)?.[0]);

  let need: string | undefined;

  if (/social media campaigns?|social media testing/i.test(text)) {
    need = "Social media campaign validation";
  } else if (/validat(?:e|ing|ion).*(?:launch|app|product)/i.test(text)) {
    need = "Product validation";
  } else if (/website/i.test(text)) {
    need = "Website support";
  } else if (/lead generation|finding clients|client acquisition/i.test(text)) {
    need = "Client acquisition";
  }

  const hasOutgoingMessage = messages.some((message) =>
    isOutgoingMessage(message.direction),
  );

  return {
    redditUsername: conversation.username,
    fullName,
    email,
    company,
    website,
    role,
    location: undefined,
    need,
    source,
    stage: hasOutgoingMessage ? "Replied" : "New lead",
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
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const resolvedAvatarUrl =
    avatarUrl && !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(username || "reddit");

  return (
    <div
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ececef]"
      style={{ width: size, height: size }}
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
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex min-h-[104px] w-full items-start gap-[11px] border-b border-[#ececee] px-[18px] py-[14px] text-left transition ${
        selected ? "bg-[#F4F4F3]" : "bg-[#FAFAFA] hover:bg-[#F4F4F3]/55"
      }`}
    >
      <PersonAvatar
        username={conversation.username}
        avatarUrl={conversation.avatarUrl}
        size={34}
      />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start justify-between gap-[12px]">
          <div className="min-w-0">
            <p className="truncate text-[13px] font-[600] leading-[18px] text-[#2a2b2e]">
              u/{conversation.username}
            </p>
            <p className="mt-0.5 truncate text-[11.5px] leading-[17px] text-[#7b7e83]">
              Reddit chat
            </p>
          </div>

          <span className="shrink-0 pt-[1px] text-[11.5px] text-[#94979c]">
            {conversation.date}
          </span>
        </div>

        <p className="mt-[4px] line-clamp-2 text-[12.5px] leading-[18px] text-[#56595e]">
          {stripRedditMarkdownForPreview(conversation.preview)}
        </p>

        {conversation.messageCount > 0 ? (
          <div className="mt-[7px]">
            <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#FAFAFA] px-[7px] text-[11px] font-[500] text-[#4f5257] ring-1 ring-inset ring-black/[0.06]">
              <MessageSquare className="h-[12px] w-[12px]" />
              {conversation.messageCount} messages
            </span>
          </div>
        ) : null}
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
  message: RedditMessageItem;
  isLast: boolean;
  conversation: ConversationItem;
  onCopy: (message: RedditMessageItem) => void;
}) {
  const outgoing = isOutgoingMessage(message.direction);
  const displayUsername = outgoing
    ? "you"
    : message.senderName || conversation.username;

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
                {outgoing ? "You sent a message" : `u/${displayUsername} sent you a message`}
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
  onSendReply,
}: {
  conversation: ConversationItem;
  messages: RedditMessageItem[];
  leadDetails: LeadDetails;
  relationshipSaved: boolean;
  relationshipResolved: boolean;
  onToggleSaved: () => void;
  onToggleResolved: () => void;
  onSendReply: (message: string) => Promise<void> | void;
}) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [replyText, setReplyText] = useState("");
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
      return "No Reddit messages have been synced for this conversation yet.";
    }

    return `This conversation contains ${messages.length} ${
      messages.length === 1 ? "message" : "messages"
    }. ${incomingMessages.length} ${
      incomingMessages.length === 1 ? "message was" : "messages were"
    } sent by u/${conversation.username}, and ${outgoingMessages.length} ${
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
    conversation.username,
    incomingMessages.length,
    messages.length,
    outgoingMessages.length,
  ]);

  useEffect(() => {
    setReplyText("");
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

  const submitReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cleanedReply = replyText.trim();

    if (!cleanedReply || isSendingReply) {
      return;
    }

    setIsSendingReply(true);
    setReplyNotice("");

    try {
      await onSendReply(cleanedReply);
      setReplyText("");
      setReplyNoticeTone("success");
      setReplyNotice("Sent in demo.");
    } catch (error) {
      console.error("Could not send demo Reddit reply:", error);
      setReplyNoticeTone("error");
      setReplyNotice("Could not send the demo reply.");
    } finally {
      setIsSendingReply(false);
    }
  };

  const copyMessage = async (message: RedditMessageItem) => {
    if (message.message) {
      await navigator.clipboard.writeText(message.message);

      trackAppDemoRedditChats("Demo Reddit Message Copied", {
        direction: isOutgoingMessage(message.direction)
          ? "outgoing"
          : "incoming",
        location: "messages",
      });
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
                Chat with u/{conversation.username}
              </h2>
              <p className="mt-1 text-[12px] font-[425] text-black/45">
                {messages.length} {messages.length === 1 ? "message" : "messages"} · Reddit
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
              <SectionHeader title="Latest message from lead" />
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
                    u/{conversation.username}
                  </span>
                </button>

                <span className="inline-flex h-[20px] shrink-0 items-center rounded-[6px] bg-[#eee7ff] px-[7px] text-[10.5px] font-[500] text-[#6046a5]">
                  {leadDetails.stage}
                </span>

                {relationshipSaved ? (
                  <span className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[6px] bg-[#f0eeff] px-[7px] text-[10.5px] font-[500] text-[#6046a5]">
                    <Check className="h-[10px] w-[10px]" /> Saved
                  </span>
                ) : null}

                {relationshipResolved ? (
                  <span className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[6px] bg-[#edf4b2] px-[7px] text-[10.5px] font-[500] text-[#5f691d]">
                    <Check className="h-[10px] w-[10px]" /> Resolved
                  </span>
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
                      disabled={relationshipSaved}
                      onClick={() => {
                        onToggleSaved();
                        setRelationshipMenuOpen(false);
                      }}
                      className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035] disabled:cursor-default disabled:opacity-55 disabled:hover:bg-transparent"
                    >
                      <ListPlus className="h-[13px] w-[13px]" />
                      {relationshipSaved
                        ? "Relationship saved"
                        : "Save relationship"}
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
                    Reply to u/{conversation.username}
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
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="inline-flex max-w-[280px] items-center gap-1 rounded-[5px] bg-black/[0.035] px-[6px] py-[2px] text-[11px] font-[425] text-black/50">
                <MessageSquare className="h-[11px] w-[11px]" />
                <span className="truncate">
                  Replying to u/{conversation.username}
                </span>
              </span>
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
              placeholder="Write a Reddit reply"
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
                  aria-label="Send Reddit reply"
                  disabled={!replyText.trim() || isSendingReply}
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
  messages: RedditMessageItem[];
}) {
  const copyMessage = async (message: RedditMessageItem) => {
    if (message.message) {
      await navigator.clipboard.writeText(message.message);

      trackAppDemoRedditChats("Demo Reddit Message Copied", {
        direction: isOutgoingMessage(message.direction)
          ? "outgoing"
          : "incoming",
        location: "activity",
      });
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
  messages: RedditMessageItem[];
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
              <p className="mt-1 text-[12px] text-black/45">
                Reddit relationship · {leadDetails.stage}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onToggleSaved}
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-black/[0.08] px-2.5 text-[12px] font-[500] text-black/[0.72] hover:bg-black/[0.03]"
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
              className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-black/[0.08] px-2.5 text-[12px] font-[500] text-black/[0.72] hover:bg-black/[0.03]"
            >
              <Check className="h-[13px] w-[13px]" />
              {relationshipResolved ? "Resolved" : "Mark resolved"}
            </button>
          </div>
        </div>

        <div className="mt-7">
          <DetailSection title="Details">
            <div className="space-y-[1px]">
              <DetailRow
                icon={<Hash className="h-[13px] w-[13px]" />}
                label="Reddit profile"
              >
                u/{conversation.username}
              </DetailRow>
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
                {leadDetails.source || "Reddit chat"}
              </DetailRow>
              <DetailRow
                icon={<Rows3 className="h-[13px] w-[13px]" />}
                label="Stage"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#eadb31]" />
                  {leadDetails.stage}
                </span>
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
        Loading Reddit chats…
      </div>
    </div>
  );
}


const DEMO_CHAT_NOW = Date.now();

const DEMO_CONVERSATION_SEEDS = [
  {
    id: "demo-relay-software",
    username: "saasoperator",
    company: "Relay Software",
    fullName: "Maya Chen",
    role: "Founder",
    subreddit: "r/SaaS",
    website: "relaysoftware.io",
    email: "maya@relaysoftware.io",
    need: "Paid acquisition",
    opening:
      "Hey — I saw your comment about paid acquisition. I'm Maya Chen, founder of Relay Software. We are spending about $25k/month and CAC has been climbing for three months.",
  },
  {
    id: "demo-northstar-ops",
    username: "revopsfounder",
    company: "Northstar Ops",
    fullName: "Daniel Brooks",
    role: "Founder",
    subreddit: "r/PPC",
    website: "northstarops.com",
    email: "daniel@northstarops.com",
    need: "Google Ads audit",
    opening:
      "I'm Daniel Brooks, founder of Northstar Ops. We're looking for someone senior to audit Google Ads and landing-page conversion before we increase spend.",
  },
  {
    id: "demo-people-stack",
    username: "hrtechfounder",
    company: "PeopleStack",
    fullName: "Amara Lewis",
    role: "CEO",
    subreddit: "r/B2Bmarketing",
    website: "peoplestack.co",
    email: "amara@peoplestack.co",
    need: "Demand generation",
    opening:
      "I'm Amara Lewis, CEO of PeopleStack. We have a good product but demand gen is inconsistent. I'm comparing a few outside partners right now.",
  },
  {
    id: "demo-orbit-cloud",
    username: "cloudfounder_",
    company: "Orbit Cloud",
    fullName: "Noah Patel",
    role: "Founder",
    subreddit: "r/startups",
    website: "orbitcloud.dev",
    email: "noah@orbitcloud.dev",
    need: "CAC reduction",
    opening:
      "I'm Noah Patel, founder of Orbit Cloud. Our CAC nearly doubled after scaling. I found you through r/startups and wanted to ask how you would diagnose it.",
  },
  {
    id: "demo-moro-beauty",
    username: "dtcbrandowner",
    company: "Moro Beauty",
    fullName: "Sofia Reyes",
    role: "Owner",
    subreddit: "r/ecommerce",
    website: "morobeauty.com",
    email: "sofia@morobeauty.com",
    need: "Meta ads agency",
    opening:
      "I'm Sofia Reyes, owner of Moro Beauty. We're replacing our Meta ads agency and need someone stronger on creative testing and reporting.",
  },
  {
    id: "demo-aster-skin",
    username: "skincareoperator",
    company: "Aster Skin",
    fullName: "Leah Morgan",
    role: "Growth lead",
    subreddit: "r/ecommerce",
    website: "asterskin.com",
    email: "leah@asterskin.com",
    need: "Paid social scaling",
    opening:
      "I'm Leah Morgan, growth lead at Aster Skin. Meta has been flat for three months and we want an outside audit before Q4.",
  },
  {
    id: "demo-signal-desk",
    username: "b2bfounder",
    company: "SignalDesk",
    fullName: "Evan Cole",
    role: "Founder",
    subreddit: "r/startups",
    website: "signaldesk.io",
    email: "evan@signaldesk.io",
    need: "SEO and content",
    opening:
      "I'm Evan Cole, founder of SignalDesk. We have product-market fit, but organic is basically zero. I'm looking for a small SEO/content partner.",
  },
  {
    id: "demo-dev-relay",
    username: "devtoolfounder",
    company: "DevRelay",
    fullName: "Priya Nair",
    role: "Founder",
    subreddit: "r/SaaS",
    website: "devrelay.dev",
    email: "priya@devrelay.dev",
    need: "Technical content",
    opening:
      "I'm Priya Nair, founder of DevRelay. We need technical content that actually resonates with developers instead of generic SEO articles.",
  },
  {
    id: "demo-care-flow",
    username: "healthtechgrowth",
    company: "CareFlow",
    fullName: "Jordan Kim",
    role: "Marketing manager",
    subreddit: "r/B2Bmarketing",
    website: "careflow.health",
    email: "jordan@careflow.health",
    need: "Healthcare content",
    opening:
      "I'm Jordan Kim, marketing manager at CareFlow. We're looking for a B2B content partner who understands healthcare and compliance.",
  },
  {
    id: "demo-vector-ops",
    username: "aiopsfounder",
    company: "VectorOps",
    fullName: "Marcus Hill",
    role: "Founder",
    subreddit: "r/PPC",
    website: "vectorops.ai",
    email: "marcus@vectorops.ai",
    need: "Paid search audit",
    opening:
      "I'm Marcus Hill, founder of VectorOps. We spend around $40k/month on search and I want a second opinion before changing the account.",
  },
  {
    id: "demo-pawhaus",
    username: "petbrandco",
    company: "Pawhaus",
    fullName: "Nina Foster",
    role: "Owner",
    subreddit: "r/DTC",
    website: "pawhaus.co",
    email: "nina@pawhaus.co",
    need: "Paid social",
    opening:
      "I'm Nina Foster, owner of Pawhaus. We're looking for a small paid social team that can move quickly and help us test more creative.",
  },
  {
    id: "demo-sentinel-grid",
    username: "cybersecurityceo",
    company: "SentinelGrid",
    fullName: "Omar Shah",
    role: "CEO",
    subreddit: "r/SaaS",
    website: "sentinelgrid.io",
    email: "omar@sentinelgrid.io",
    need: "Technical SEO",
    opening:
      "I'm Omar Shah, CEO of SentinelGrid. We want to build a serious technical SEO/content program for cybersecurity buyers.",
  },
] as const;

function buildDemoConversations(): ConversationItem[] {
  return DEMO_CONVERSATION_SEEDS.map((seed, index) => {
    const lastActivityAt =
      DEMO_CHAT_NOW - (index * 47 + 8) * 60_000;

    return {
      id: seed.id,
      firestoreId: seed.id,
      username: seed.username,
      subject: `Chat with u/${seed.username}`,
      preview:
        index % 3 === 0
          ? "That makes sense. Could you send me the audit outline?"
          : index % 3 === 1
            ? "Yes, we're actively comparing options this week."
            : "Happy to take a look — what would the first step be?",
      fullMessage: seed.opening,
      date: formatChatDate(lastActivityAt),
      avatarUrl: getRedditFallbackAvatar(seed.username),
      lastActivityAt,
      messageCount: index % 3 === 2 ? 3 : 4,
    };
  });
}

function buildDemoMessages(
  conversationId: string,
): RedditMessageItem[] {
  const index = Math.max(
    0,
    DEMO_CONVERSATION_SEEDS.findIndex(
      (seed) => seed.id === conversationId,
    ),
  );
  const seed = DEMO_CONVERSATION_SEEDS[index];
  const base =
    DEMO_CHAT_NOW - (index * 47 + 64) * 60_000;

  const messages: RedditMessageItem[] = [
    {
      id: `${seed.id}-1`,
      message:
        `${seed.opening}\n\n` +
        `Our company is called ${seed.company}. You can see us at ${seed.website}. ` +
        `My email is ${seed.email}. I found you through ${seed.subreddit}.`,
      senderName: seed.username,
      direction: "incoming",
      createdAt: base,
    },
    {
      id: `${seed.id}-2`,
      message:
        `Thanks for the context. The first thing I'd do is separate the channel problem from the offer and conversion problem, then prioritize the highest-leverage test.`,
      senderName: "you",
      direction: "outgoing",
      createdAt: base + 14 * 60_000,
    },
    {
      id: `${seed.id}-3`,
      message:
        `That sounds useful. The main thing we need help with right now is ${seed.need.toLowerCase()}.`,
      senderName: seed.username,
      direction: "incoming",
      createdAt: base + 31 * 60_000,
    },
  ];

  if (index % 3 !== 2) {
    messages.push({
      id: `${seed.id}-4`,
      message:
        index % 2 === 0
          ? "That makes sense. Could you send me the audit outline and what you would need from us?"
          : "Yes, we're actively comparing options this week. What would the first step look like?",
      senderName: seed.username,
      direction: "incoming",
      createdAt: base + 49 * 60_000,
    });
  }

  return messages;
}

const DEMO_RELATIONSHIP_IDS = new Set([
  "demo-relay-software",
  "demo-moro-beauty",
  "demo-signal-desk",
]);

function DemoSupplementalTab({
  title,
  items,
  icon: Icon,
}: {
  title: string;
  items: Array<{ title: string; meta: string }>;
  icon: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
}) {
  return (
    <div className="h-full overflow-y-auto bg-[#FAFAFA] px-5 py-5">
      <div className="mx-auto w-full max-w-[732px]">
        <SectionHeader title={title} />
        <div className="divide-y divide-black/[0.07] overflow-hidden rounded-[10px] border border-black/[0.07] bg-[#FAFAFA]">
          {items.map((item, index) => (
            <div
              key={`${title}-${index}`}
              className="flex min-h-[58px] items-start gap-3 px-3 py-3"
            >
              <span className="mt-[1px] grid h-8 w-8 shrink-0 place-items-center rounded-[8px] border border-black/[0.07] text-black/45">
                <Icon className="h-4 w-4" strokeWidth={1.6} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-[500] leading-[18px] text-black/[0.82]">
                  {item.title}
                </div>
                <div className="mt-1 text-[11.5px] leading-[17px] text-black/40">
                  {item.meta}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function ChatsRecordPage() {
  const initialConversations = useMemo(() => buildDemoConversations(), []);
  const chatsViewedRef = useRef(false);
  const viewedConversationIdsRef = useRef<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<RightTab>("messages");
  const [currentUserId] = useState<string | null>("demo-user");
  const [workspaceContext] = useState<BanticoWorkspaceContext | null>({
    organisationId: "demo-organisation",
    workspaceId: "demo-workspace",
  });
  const [workspaceReady] = useState(true);
  const [authReady] = useState(true);
  const [conversations, setConversations] =
    useState<ConversationItem[]>(initialConversations);
  const [selectedConversationId, setSelectedConversationId] = useState(
    initialConversations[0]?.id || "",
  );
  const [selectedMessages, setSelectedMessages] =
    useState<RedditMessageItem[]>(() =>
      initialConversations[0]
        ? buildDemoMessages(initialConversations[0].id)
        : [],
    );
  const [loadingChats] = useState(false);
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
  const [savingRelationship, setSavingRelationship] = useState(false);
  const [savedRelationshipIds, setSavedRelationshipIds] =
    useState<Set<string>>(() => new Set(DEMO_RELATIONSHIP_IDS));

  const runChatSync = useCallback(async (_force = false) => {
    setSyncingChats(true);
    setLoadError("");
    setSyncSummary("");

    await new Promise((resolve) => window.setTimeout(resolve, 320));

    const refreshed = buildDemoConversations();
    const refreshedMessageCount = refreshed.reduce(
      (total, conversation) => total + conversation.messageCount,
      0,
    );

    setConversations(refreshed);
    setSyncSummary(
      `${refreshed.length} demo conversations and ${refreshedMessageCount} messages refreshed`,
    );

    trackAppDemoRedditChats("Demo Reddit Chats Synced", {
      conversation_count: refreshed.length,
      message_count: refreshedMessageCount,
    });

    setSyncingChats(false);
  }, []);

  useEffect(() => {
    if (!chatsViewedRef.current) {
      chatsViewedRef.current = true;

      trackAppDemoRedditChats("Demo Reddit Chats Viewed", {
        conversation_count: conversations.length,
        total_message_count: conversations.reduce(
          (total, conversation) => total + conversation.messageCount,
          0,
        ),
      });
    }

    if (conversations.length === 0) {
      setSelectedConversationId("");
      setSelectedMessages([]);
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
    if (!selectedConversation) {
      setSelectedMessages([]);
      setLoadingMessages(false);
      setRelationshipSaved(false);
      return;
    }

    setLoadingMessages(true);

    const nextMessages = buildDemoMessages(selectedConversation.id);

    setSelectedMessages(nextMessages);
    setRelationshipSaved(savedRelationshipIds.has(selectedConversation.id));
    setRelationshipResolved(false);
    setLoadingMessages(false);

    if (!viewedConversationIdsRef.current.has(selectedConversation.id)) {
      viewedConversationIdsRef.current.add(selectedConversation.id);

      trackAppDemoRedditChats("Demo Reddit Chat Viewed", {
        message_count: nextMessages.length,
        has_saved_relationship: savedRelationshipIds.has(
          selectedConversation.id,
        ),
        needs_reply: Boolean(
          nextMessages.at(-1) &&
            !isOutgoingMessage(nextMessages.at(-1)?.direction),
        ),
      });
    }
  }, [savedRelationshipIds, selectedConversation]);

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

  const saveSelectedRelationship = useCallback(async () => {
    if (
      !selectedConversation ||
      !leadDetails ||
      savingRelationship ||
      relationshipSaved
    ) {
      return;
    }

    setSavingRelationship(true);
    setLoadError("");

    await new Promise((resolve) => window.setTimeout(resolve, 180));

    setSavedRelationshipIds((current) => {
      const next = new Set(current);
      next.add(selectedConversation.id);
      return next;
    });
    setRelationshipSaved(true);

    trackAppDemoRedditChats("Demo Relationship Added", {
      method: "reddit_chat",
      captured_value_count: [
        leadDetails.fullName,
        leadDetails.email,
        leadDetails.company,
        leadDetails.website,
        leadDetails.role,
        leadDetails.location,
        leadDetails.need,
        leadDetails.source,
      ].filter(Boolean).length,
      stage: leadDetails.stage,
    });

    setSavingRelationship(false);
  }, [
    leadDetails,
    relationshipSaved,
    savingRelationship,
    selectedConversation,
  ]);

  const handleDemoReply = useCallback(
    async (message: string) => {
      if (!selectedConversation) return;

      const sentAt = Date.now();
      const nextMessage: RedditMessageItem = {
        id: `demo-reply-${selectedConversation.id}-${sentAt}`,
        message,
        senderName: "you",
        direction: "outgoing",
        createdAt: sentAt,
      };

      await new Promise((resolve) => window.setTimeout(resolve, 180));

      setSelectedMessages((current) => [...current, nextMessage]);
      setConversations((current) =>
        current.map((conversation) =>
          conversation.id === selectedConversation.id
            ? {
                ...conversation,
                preview: message,
                fullMessage: message,
                date: formatChatDate(sentAt),
                lastActivityAt: sentAt,
                messageCount: conversation.messageCount + 1,
              }
            : conversation,
        ),
      );

      trackAppDemoRedditChats("Demo Reddit Message Sent", {
        delivery_type: "dm",
        previous_message_count: selectedMessages.length,
        was_follow_up: Boolean(
          selectedMessages.at(-1) &&
            !isOutgoingMessage(selectedMessages.at(-1)?.direction),
        ),
      });
    },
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

      trackAppDemoRedditChats("Demo Reddit Chat Copied", {
        message_count: selectedMessages.length,
      });
    }
  };

  const toggleSelectedRelationshipResolved = useCallback(() => {
    const nextResolved = !relationshipResolved;

    setRelationshipResolved(nextResolved);

    trackAppDemoRedditChats("Demo Reddit Conversation Resolution Changed", {
      action: nextResolved ? "resolved" : "reopened",
      message_count: selectedMessages.length,
      has_saved_relationship: relationshipSaved,
    });
  }, [
    relationshipResolved,
    relationshipSaved,
    selectedMessages.length,
  ]);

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
              Select a Reddit chat
            </p>
            <p className="mt-[3px] text-[11.5px] leading-[17px] text-[#92959a]">
              Its messages and relationship context will appear here.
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
      if (!workspaceContext) {
        return (
          <div className="flex h-full items-center justify-center text-[12.5px] text-[#777a80]">
            <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
            Loading workspace…
          </div>
        );
      }

      return (
        <ChatMessagesView
          conversation={selectedConversation}
          messages={selectedMessages}
          leadDetails={leadDetails}
          relationshipSaved={relationshipSaved}
          relationshipResolved={relationshipResolved}
          onToggleSaved={() => void saveSelectedRelationship()}
          onToggleResolved={toggleSelectedRelationshipResolved}
          onSendReply={handleDemoReply}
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
          onToggleSaved={() => void saveSelectedRelationship()}
          onToggleResolved={toggleSelectedRelationshipResolved}
        />
      );
    }

    if (activeTab === "notes") {
      return (
        <DemoSupplementalTab
          title="Notes"
          icon={FileText}
          items={[
            {
              title: `High-intent Reddit relationship with u/${selectedConversation.username}`,
              meta: "Added 18 minutes ago · Demo note",
            },
            {
              title: leadDetails.need
                ? `Primary need: ${leadDetails.need}`
                : "Clarify the primary growth need",
              meta: "Added 42 minutes ago · Demo note",
            },
            {
              title: "Follow up with a concrete audit instead of a generic pitch",
              meta: "Added 1 hour ago · Demo note",
            },
          ]}
        />
      );
    }

    if (activeTab === "tasks") {
      return (
        <DemoSupplementalTab
          title="Tasks"
          icon={ClipboardList}
          items={[
            {
              title: "Send a tailored follow-up",
              meta: "Due today · Open",
            },
            {
              title: `Review ${leadDetails.company || "company"} context`,
              meta: "Due tomorrow · Open",
            },
            {
              title: "Prepare questions for a 20-minute intro call",
              meta: "Due in 2 days · Open",
            },
          ]}
        />
      );
    }

    if (activeTab === "files") {
      return (
        <DemoSupplementalTab
          title="Files"
          icon={FolderOpen}
          items={[
            {
              title: "opportunity-brief.pdf",
              meta: "PDF · 284 KB · Added today",
            },
            {
              title: "growth-audit-outline.pdf",
              meta: "PDF · 1.2 MB · Added today",
            },
            {
              title: "qualification-notes.txt",
              meta: "TXT · 18 KB · Added yesterday",
            },
          ]}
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
    ? `Chat with u/${selectedConversation.username}`
    : "Reddit chats";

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
              <MessageSquare className="h-[12px] w-[12px]" strokeWidth={2} />
            </div>
            <span className="font-[500] text-[#55585d]">Chats</span>
            <span className="text-[#a0a2a6]">/</span>
            <span className="max-w-[520px] truncate font-[600] text-[#2c2e32]">
              {pageTitle}
            </span>

            {selectedConversation ? (
              <button
                type="button"
                aria-label="Favorite chat"
                onClick={() => {
                  const nextStarred = !starred;
                  setStarred(nextStarred);

                  trackAppDemoRedditChats("Demo Reddit Chat Favorite Changed", {
                    action: nextStarred ? "favorited" : "unfavorited",
                    message_count: selectedMessages.length,
                  });
                }}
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
                  Reddit chats
                </h1>
                <p className="text-[11.5px] text-[#878a8f]">
                  Explore realistic Reddit conversations in the demo workspace.
                </p>
              </div>

              <HeaderButton
                onClick={() => void runChatSync(true)}
                disabled={syncingChats}
                icon={
                  syncingChats ? (
                    <LoaderCircle className="h-[15px] w-[15px] animate-spin" />
                  ) : (
                    <RefreshCw className="h-[15px] w-[15px]" />
                  )
                }
              >
                {syncingChats ? "Refreshing" : "Refresh demo"}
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
            aria-label="Resize chat workspace"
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
                  placeholder="Search chats"
                  className="h-[32px] w-full rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] pl-9 pr-3 text-[12px] text-[#33353a] outline-none placeholder:text-[#a0a3a8] focus:border-[#cfd1d5]"
                />
              </div>

              <button
                type="button"
                disabled={syncingChats}
                onClick={() => void runChatSync(true)}
                className="inline-flex h-[32px] shrink-0 items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncingChats ? (
                  <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                ) : (
                  <RefreshCw className="h-[13px] w-[13px]" />
                )}
                {syncingChats ? "Refreshing" : "Refresh"}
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
                      Filter chats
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
                    onClick={() => {
                      if (activeTab !== tab.id) {
                        trackAppDemoRedditChats("Demo Reddit Chats Tab Viewed", {
                          tab: tab.id,
                          message_count: selectedMessages.length,
                          has_saved_relationship: relationshipSaved,
                        });
                      }

                      setActiveTab(tab.id);
                    }}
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
                {!authReady || !workspaceReady || loadingChats ? (
                  <LoadingChats />
                ) : !currentUserId ? (
                  <div className="flex h-full min-h-[260px] items-center justify-center px-[30px]">
                    <div className="text-center">
                      <UserRound className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                      <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                        Sign in to load Reddit chats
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
                          ? "Refreshing demo chats"
                          : searchQuery.trim()
                            ? "No matching Reddit chats"
                            : "No Reddit chats found"}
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