"use client";

import React, {
  type FormEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AtSign,
  Bookmark,
  Building2,
  Check,
  CircleUserRound,
  ClipboardList,
  Copy,
  FileText,
  Globe2,
  Hash,
  Link2,
  ListPlus,
  Mail,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  NotebookPen,
  Paperclip,
  Reply,
  Rows3,
  Sparkles,
  Tag,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Send12 } from "reicon-react";

export type ConversationItem = {
  id: string;
  username: string;
  subject: string;
  preview: string;
  fullMessage: string;
  date: string;
  attachment?: string;
  avatarUrl?: string;
  lastActivityAt: number;
  zernioConversationId?: string;
  zernioAccountId?: string;
};

export type RedditMessageItem = {
  id: string;
  message: string;
  senderName?: string;
  direction?: string;
  createdAt: number;
};

type RedditChatPanelProps = {
  open: boolean;
  onClose: () => void;
  conversation: ConversationItem;
  messages: RedditMessageItem[];
  onAddToList?: () => void;
  ownUsername?: string;
  ownAvatarUrl?: string;
};

type CapturedLeadDetails = {
  fullName?: string;
  email?: string;
  company?: string;
  website?: string;
  role?: string;
  location?: string;
  need?: string;
  source?: string;
};

type RelationshipMenuState = {
  top: number;
  right: number;
} | null;

function getRedditFallbackAvatar(username: string) {
  let hash = 0;

  for (const character of username) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }

  const avatarNumber = hash % 8;
  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${avatarNumber}.png`;
}

function PersonAvatar({
  username,
  avatarUrl,
  size = 18,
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
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ececef] text-[9px] font-[500] uppercase text-white"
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

function PanelIcon({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-[#6250EE] text-white">
      {children}
    </div>
  );
}

function TopTab({
  children,
  active = false,
}: {
  children: React.ReactNode;
  active?: boolean;
}) {
  return (
    <button
      type="button"
      className={`inline-flex h-6 shrink-0 items-center justify-center gap-1 rounded-[6px] border-[0.5px] px-[7px] text-[12px] font-[500] leading-5 transition ${
        active
          ? "border-black/[0.12] bg-black/[0.04] text-black/[0.85]"
          : "border-transparent bg-transparent text-black/45 hover:bg-black/[0.025] hover:text-black/70"
      }`}
    >
      {children}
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
    <div className="grid min-h-[34px] grid-cols-[112px_minmax(0,1fr)] items-center gap-3">
      <div className="flex min-w-0 items-center gap-2 text-[12px] font-[425] text-black/45">
        <span className="grid h-4 w-4 shrink-0 place-items-center text-black/45">
          {icon}
        </span>
        <span className="truncate">{label}</span>
      </div>
      <div className="min-w-0 text-[12.5px] font-[425] text-black/[0.78]">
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
    <section className="border-b border-black/[0.07] px-4 py-[18px] last:border-b-0">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h3 className="text-[13px] font-[500] text-black/[0.82]">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function isOutgoingMessage(direction?: string) {
  return /outgoing|outbound|sent|self/i.test(direction ?? "");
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

    if (!cleaned) continue;

    try {
      const hostname = new URL(toWebsiteHref(cleaned)).hostname;
      if (!isRedditOwnedHostname(hostname)) return cleaned;
    } catch {
      // Ignore malformed URL-like text.
    }
  }

  return undefined;
}

function extractLeadDetails(text: string): CapturedLeadDetails {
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

  return {
    fullName,
    email,
    company,
    website,
    role,
    location: undefined,
    need,
    source,
  };
}

function MessageActivityItem({
  message,
  isLast,
  conversation,
  ownUsername,
  ownAvatarUrl,
  onCopy,
}: {
  message: RedditMessageItem;
  isLast: boolean;
  conversation: ConversationItem;
  ownUsername: string;
  ownAvatarUrl?: string;
  onCopy: (message: RedditMessageItem) => void;
}) {
  const outgoing = isOutgoingMessage(message.direction);
  const displayUsername = outgoing
    ? ownUsername
    : message.senderName || conversation.username;
  const displayAvatar = outgoing ? ownAvatarUrl : conversation.avatarUrl;

  return (
    <article className="mx-1.5 grid grid-cols-[24px_minmax(0,1fr)] gap-1.5">
      <div className="flex flex-col items-center">
        <div className="flex h-7 w-6 items-center justify-center">
          <PersonAvatar
            username={displayUsername}
            avatarUrl={displayAvatar}
            size={18}
          />
        </div>
        {!isLast ? (
          <div className="w-px flex-1 origin-center scale-x-50 rounded-full bg-black/25" />
        ) : null}
      </div>

      <div className="group/activityparent min-w-0 pb-[13px]">
        <div className="flex w-full items-start justify-between">
          <div className="words-wrap min-w-0 flex-1 pb-[3px] pr-3 pt-[5px] text-left">
            <span className="block min-w-0 text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/75">
              <span className="font-[500] text-black/[0.85]">
                {outgoing ? "You" : `u/${displayUsername}`}
              </span>{" "}
              <span>{outgoing ? "replied" : "sent a message"}</span>{" "}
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

        <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[1.6] tracking-[0] text-black/[0.85]">
          {message.message}
        </p>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex h-[20px] items-center rounded-[6px] px-[7px] text-[10.5px] font-[500] ${
              outgoing
                ? "bg-[#eee7ff] text-[#6046a5]"
                : "bg-black/[0.04] text-black/55"
            }`}
          >
            {outgoing ? "Sent" : "Incoming"}
          </span>
        </div>
      </div>
    </article>
  );
}

export default function RedditChatPanel({
  open,
  onClose,
  conversation,
  messages,
  onAddToList,
  ownUsername = "you",
  ownAvatarUrl,
}: RedditChatPanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyNotice, setReplyNotice] = useState("");
  const [relationshipMenu, setRelationshipMenu] =
    useState<RelationshipMenuState>(null);
  const [relationshipSaved, setRelationshipSaved] = useState(false);
  const [relationshipResolved, setRelationshipResolved] = useState(false);

  const visibleMessages = useMemo<RedditMessageItem[]>(() => {
    const source =
      messages.length > 0
        ? messages
        : conversation.preview
          ? [
              {
                id: `${conversation.id}-preview`,
                message: conversation.preview,
                senderName: conversation.username,
                direction: "incoming",
                createdAt: conversation.lastActivityAt,
              },
            ]
          : [];

    return [...source].sort(
      (first, second) => first.createdAt - second.createdAt,
    );
  }, [conversation, messages]);

  const conversationText = useMemo(
    () =>
      visibleMessages
        .map((message) => message.message)
        .filter(Boolean)
        .join("\n\n") || conversation.fullMessage || conversation.preview,
    [conversation.fullMessage, conversation.preview, visibleMessages],
  );

  const leadDetails = useMemo(
    () => extractLeadDetails(conversationText),
    [conversationText],
  );

  const incomingMessages = useMemo(
    () =>
      visibleMessages.filter(
        (message) => !isOutgoingMessage(message.direction),
      ),
    [visibleMessages],
  );

  const outgoingMessages = useMemo(
    () =>
      visibleMessages.filter((message) =>
        isOutgoingMessage(message.direction),
      ),
    [visibleMessages],
  );

  const latestMessage = visibleMessages.at(-1);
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
    if (visibleMessages.length === 0) {
      return "No Reddit messages have been synced for this conversation yet.";
    }

    const incomingLabel = `${incomingMessages.length} ${
      incomingMessages.length === 1 ? "message was" : "messages were"
    } sent by u/${conversation.username || "this Reddit user"}`;
    const outgoingLabel = `${outgoingMessages.length} ${
      outgoingMessages.length === 1 ? "reply was" : "replies were"
    } sent by you`;
    const capturedLabel =
      capturedValues > 0
        ? `${capturedValues} useful ${capturedValues === 1 ? "detail was" : "details were"} captured from the conversation.`
        : "No additional contact or company details have been captured yet.";

    return `This conversation contains ${visibleMessages.length} ${
      visibleMessages.length === 1 ? "message" : "messages"
    }. ${incomingLabel}, and ${outgoingLabel}. ${capturedLabel}`;
  }, [
    capturedValues,
    conversation.username,
    incomingMessages.length,
    outgoingMessages.length,
    visibleMessages.length,
  ]);

  useEffect(() => {
    setReplyText("");
    setReplyNotice("");
    setRelationshipMenu(null);
    setRelationshipSaved(false);
    setRelationshipResolved(false);
  }, [conversation.id]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;

      if (relationshipMenu) {
        setRelationshipMenu(null);
        return;
      }

      onClose();
    };

    const handlePointerDown = () => setRelationshipMenu(null);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [onClose, open, relationshipMenu]);

  useEffect(() => {
    if (!open) return;

    const frame = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
    });

    return () => window.cancelAnimationFrame(frame);
  }, [conversation.id, open]);

  const submitReply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanedReply = replyText.trim();

    if (!cleanedReply) return;

    console.log("Reddit reply ready to send:", {
      conversationId: conversation.zernioConversationId || conversation.id,
      accountId: conversation.zernioAccountId,
      message: cleanedReply,
    });

    setReplyNotice("Reply sending is not connected yet. Your draft was kept.");
  };

  const copyFullConversation = async () => {
    const transcript = visibleMessages
      .map((message) => {
        const sender = isOutgoingMessage(message.direction)
          ? "You"
          : message.senderName || `u/${conversation.username}`;
        const timestamp = formatMessageTimestamp(message.createdAt);
        return `${sender}${timestamp ? ` · ${timestamp}` : ""}\n${message.message}`;
      })
      .join("\n\n");

    if (transcript) await navigator.clipboard.writeText(transcript);
  };

  const copyMessage = async (message: RedditMessageItem) => {
    if (message.message) await navigator.clipboard.writeText(message.message);
  };

  const openRelationshipMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();

    const rect = event.currentTarget.getBoundingClientRect();

    setRelationshipMenu({
      top: rect.bottom + 6,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  };

  return (
    <AnimatePresence>
      {open ? (
        <>
          <motion.button
            type="button"
            aria-label="Close Reddit chat backdrop"
            onClick={onClose}
            className="fixed inset-0 z-[99999] bg-transparent"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="reddit-chat-panel-title"
            className="fixed inset-y-0 right-0 z-[999998] mr-[8px] mt-[5px] h-[98.8%] w-full max-w-[1260px] overflow-hidden rounded-[12px] border-l border-black/[0.08] bg-[#fff] text-[#2d2d2d] shadow-[0_20px_80px_rgba(15,23,42,0.10)]"
            initial={{ x: "100%", opacity: 0 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: "100%", opacity: 0 }}
            transition={{
              type: "spring",
              stiffness: 360,
              damping: 34,
              mass: 0.8,
            }}
            style={{
              fontFamily:
                'Inter, ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
            }}
          >
            <div className="flex h-full min-h-0 flex-col overflow-hidden">
              <header className="flex h-[44px] shrink-0 items-center justify-between border-b border-black/[0.07] bg-[#fff] px-[10px]">
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <PanelIcon>
                      <MessageSquare
                        className="h-[14px] w-[14px]"
                        strokeWidth={1.8}
                      />
                    </PanelIcon>
                    <span className="max-w-[240px] truncate text-[13px] font-[500] text-black/[0.85]">
                      {conversation.subject ||
                        `Chat with u/${conversation.username || "Reddit user"}`}
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label="More chat actions"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
                  >
                    <MoreHorizontal className="h-[16px] w-[16px]" />
                  </button>

                  <nav className="ml-1 hidden min-w-0 items-center gap-1.5 md:flex">
                    <TopTab active>
                      <Rows3 className="h-[13px] w-[13px]" /> Overview
                    </TopTab>
                    <TopTab>
                      <Users className="h-[13px] w-[13px]" /> Relationship
                    </TopTab>
                    <TopTab>
                      <ClipboardList className="h-[13px] w-[13px]" /> Tasks
                    </TopTab>
                    <TopTab>
                      <NotebookPen className="h-[13px] w-[13px]" /> Notes
                    </TopTab>
                  </nav>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 bg-[#fff]">
                  <button
                    type="button"
                    onClick={onAddToList}
                    disabled={!conversation.id || !onAddToList}
                    className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] px-[7px] text-[12px] font-[500] text-black/[0.78] hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-40"
                  >
                    <ListPlus className="h-[13px] w-[13px]" />
                    <span className="hidden lg:inline">Add to list</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void copyFullConversation()}
                    disabled={visibleMessages.length === 0}
                    className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] px-[7px] text-[12px] font-[500] text-black/[0.78] hover:bg-black/[0.04] disabled:cursor-default disabled:opacity-40"
                  >
                    <Copy className="h-[13px] w-[13px]" />
                    <span className="hidden lg:inline">Copy chat</span>
                  </button>

                  <button
                    type="button"
                    aria-label="Close Reddit chat"
                    onClick={onClose}
                    className="grid h-6 w-6 place-items-center rounded-[6px] text-black/20 hover:bg-black/[0.04] hover:text-black/75"
                  >
                    <X className="h-[14px] w-[14px]" />
                  </button>
                </div>
              </header>

              <div className="grid min-h-0 flex-1 grid-cols-1 overflow-hidden xl:grid-cols-[minmax(0,1fr)_360px]">
                <section className="relative min-h-0 overflow-hidden bg-[#fff]">
                  <div
                    ref={scrollContainerRef}
                    className="h-full overflow-y-auto overscroll-y-none px-4 pb-[126px] pt-9 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden sm:px-8"
                  >
                    <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col">
                      <div className="mb-6 max-w-full px-1.5">
                        <div className="flex items-start gap-4">
                          <PersonAvatar
                            username={conversation.username || "reddit"}
                            avatarUrl={conversation.avatarUrl}
                            size={42}
                          />

                          <div className="min-w-0 pt-[3px]">
                            <h2
                              id="reddit-chat-panel-title"
                              className="break-words text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/[0.85]"
                            >
                              Chat with u/{conversation.username || "Reddit user"}
                            </h2>
                            <p className="mt-1 text-[12px] font-[425] text-black/45">
                              {visibleMessages.length}{" "}
                              {visibleMessages.length === 1
                                ? "message"
                                : "messages"}{" "}
                              · Reddit
                            </p>
                          </div>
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
                            <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[1.6] text-black/[0.85]">
                              {latestIncomingMessage.message}
                            </p>
                          ) : (
                            <EmptySection>No incoming message found</EmptySection>
                          )}
                        </section>

                        <section>
                          <SectionHeader title="Relationship" />
                          <div className="group/relationship flex w-full items-center gap-2 rounded-[7px] py-1 hover:bg-black/[0.025]">
                            <button
                              type="button"
                              onClick={() => replyInputRef.current?.focus()}
                              className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            >
                              <PersonAvatar
                                username={conversation.username || "reddit"}
                                avatarUrl={conversation.avatarUrl}
                                size={20}
                              />
                              <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-black/[0.82]">
                                u/{conversation.username || "Reddit user"}
                              </span>
                            </button>

                            <span className="inline-flex h-[20px] shrink-0 items-center rounded-[6px] bg-[#eee7ff] px-[7px] text-[10.5px] font-[500] text-[#6046a5]">
                              {visibleMessages.length > 0 ? "Replied" : "New lead"}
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
                              onClick={openRelationshipMenu}
                              className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-black/45 hover:bg-black/[0.04] hover:text-black/75"
                            >
                              <MoreHorizontal className="h-[16px] w-[16px]" />
                            </button>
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
                              visibleMessages.length > 0 ? (
                                <span className="text-[12px] font-[425] text-black/45">
                                  {visibleMessages.length}{" "}
                                  {visibleMessages.length === 1
                                    ? "message"
                                    : "messages"}
                                </span>
                              ) : null
                            }
                          />

                          {visibleMessages.length === 0 ? (
                            <EmptySection>No messages found</EmptySection>
                          ) : (
                            <div className="pt-0.5">
                              {visibleMessages.map((message, index) => (
                                <MessageActivityItem
                                  key={message.id}
                                  message={message}
                                  isLast={index === visibleMessages.length - 1}
                                  conversation={conversation}
                                  ownUsername={ownUsername}
                                  ownAvatarUrl={ownAvatarUrl}
                                  onCopy={(selectedMessage) =>
                                    void copyMessage(selectedMessage)
                                  }
                                />
                              ))}
                            </div>
                          )}
                        </section>
                      </div>
                    </div>
                  </div>

                  <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-4 pb-2 pt-8 sm:px-8">
                    <div className="pointer-events-auto mx-auto w-full max-w-[732px] px-1.5">
                      <form
                        onSubmit={submitReply}
                        className="rounded-[10px] border-[0.5px] border-black/[0.10] bg-white px-[10px] pb-[8px] pt-[7px] shadow-[0_2px_12px_rgba(0,0,0,0.055)]"
                      >
                        <div className="mb-1 flex items-center justify-between gap-3">
                          <span className="inline-flex max-w-[260px] items-center gap-1 rounded-[5px] bg-black/[0.035] px-[6px] py-[2px] text-[11px] font-[425] text-black/50">
                            <MessageSquare className="h-[11px] w-[11px]" />
                            <span className="truncate">
                              Replying to u/{conversation.username || "Reddit user"}
                            </span>
                          </span>
                        </div>

                        <textarea
                          ref={replyInputRef}
                          value={replyText}
                          onChange={(event) => {
                            setReplyText(event.target.value);
                            if (replyNotice) setReplyNotice("");
                          }}
                          onKeyDown={(event) => {
                            if (event.key === "Enter" && !event.shiftKey) {
                              event.preventDefault();
                              event.currentTarget.form?.requestSubmit();
                            }
                          }}
                          rows={1}
                          placeholder="Write a Reddit reply"
                          className="block h-[30px] max-h-[120px] w-full resize-none bg-transparent px-[1px] py-[3px] text-[15px] font-[425] leading-6 text-black/[0.85] outline-none placeholder:text-black/30"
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
                              disabled={!replyText.trim()}
                              className="grid h-7 w-7 place-items-center rounded-[7px] bg-[#6250EE] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
                            >
                              <Send12
                                className="h-[14px] w-[14px]"
                                strokeWidth={1.8}
                              />
                            </button>
                          </div>
                        </div>
                      </form>

                      {replyNotice ? (
                        <p className="mt-1.5 px-1 text-[11px] text-[#9A6B35]">
                          {replyNotice}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </section>

                <aside className="hidden min-h-0 overflow-y-auto border-l border-black/[0.07] bg-[#fff] xl:block [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  <div className="flex h-[44px] items-center justify-between border-b border-black/[0.07] px-4">
                    <h2 className="text-[13px] font-[500] text-black/[0.82]">
                      Lead details
                    </h2>
                    <button
                      type="button"
                      aria-label="More lead details actions"
                      className="grid h-6 w-6 place-items-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
                    >
                      <MoreHorizontal className="h-[14px] w-[14px]" />
                    </button>
                  </div>

                  <DetailSection title="Details">
                    <div className="space-y-[1px]">
                      <DetailRow
                        icon={<Hash className="h-[13px] w-[13px]" />}
                        label="Reddit profile"
                      >
                        <span className="truncate">
                          u/{conversation.username || "Reddit user"}
                        </span>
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
                          <a
                            href={`mailto:${leadDetails.email}`}
                            className="truncate hover:underline"
                          >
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
                            className="truncate hover:underline"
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
                          {visibleMessages.length > 0 ? "Replied" : "New lead"}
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
                        {visibleMessages.length}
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
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={onAddToList}
                        disabled={!conversation.id || !onAddToList}
                        className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2 text-left text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035] disabled:cursor-default disabled:opacity-40"
                      >
                        <ListPlus className="h-[13px] w-[13px]" /> Add to list
                      </button>
                      <button
                        type="button"
                        className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2 text-left text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                      >
                        <ClipboardList className="h-[13px] w-[13px]" /> Create task
                      </button>
                      {leadDetails.email ? (
                        <a
                          href={`mailto:${leadDetails.email}`}
                          className="flex h-8 w-full items-center gap-2 rounded-[7px] px-2 text-left text-[12.5px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                        >
                          <Mail className="h-[13px] w-[13px]" /> Compose email
                        </a>
                      ) : null}
                    </div>
                  </DetailSection>
                </aside>
              </div>
            </div>

            {relationshipMenu ? (
              <div
                className="fixed z-[1000001] w-[190px] rounded-[9px] border border-black/[0.10] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                style={{
                  top: relationshipMenu.top,
                  right: relationshipMenu.right,
                }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => {
                    setRelationshipMenu(null);
                    window.requestAnimationFrame(() =>
                      replyInputRef.current?.focus(),
                    );
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Reply className="h-[13px] w-[13px]" /> Reply
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRelationshipSaved((current) => !current);
                    setRelationshipMenu(null);
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <ListPlus className="h-[13px] w-[13px]" />
                  {relationshipSaved
                    ? "Remove relationship"
                    : "Save relationship"}
                </button>

                {relationshipSaved ? (
                  <button
                    type="button"
                    onClick={() => {
                      setRelationshipMenu(null);
                      onAddToList?.();
                    }}
                    disabled={!onAddToList}
                    className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035] disabled:cursor-default disabled:opacity-40"
                  >
                    <ListPlus className="h-[13px] w-[13px]" /> Add to list
                  </button>
                ) : null}

                <button
                  type="button"
                  onClick={() => setRelationshipMenu(null)}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Rows3 className="h-[13px] w-[13px]" /> Create task
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setRelationshipResolved((current) => !current);
                    setRelationshipMenu(null);
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Check className="h-[13px] w-[13px]" />
                  {relationshipResolved
                    ? "Mark unresolved"
                    : "Mark resolved"}
                </button>
              </div>
            ) : null}
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}