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
  Archive,
  ClipboardList,
  Copy,
  ExternalLink,
  FileText,
  Hash,
  Link2,
  MessageCircle,
  MoreHorizontal,
  NotebookPen,
  Reply,
  Rows3,
  Sparkles,
  Tag,
  ThumbsUp,
  UserRound,
  Users,
  X,
} from "lucide-react";

export type RedditPostItem = {
  id: string;
  subreddit: string;
  title: string;
  body: string;
  author: string;
  authorAvatarUrl?: string;
  createdAtLabel: string;
  score: number;
  permalink: string;
};

export type RedditCommentItem = {
  id: string;
  postId: string;
  parentId?: string;
  username: string;
  body: string;
  createdAtLabel: string;
  score: number;
  avatarUrl?: string;
  intent?:
    | "Interested"
    | "Beta tester"
    | "Research feedback"
    | "Question"
    | "Low intent";
  intentScore?: number;
  needsReply?: boolean;
};

type RedditCommentsPanelProps = {
  open: boolean;
  onClose: () => void;
  post: RedditPostItem;
  comments: RedditCommentItem[];
};

type ActivityMenuState = {
  commentId: string;
  top: number;
  right: number;
} | null;


function normalizeSubreddit(value: string) {
  return value.startsWith("r/") ? value : `r/${value}`;
}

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
    <div className="flex h-[30px] w-full mt-2 items-center justify-between gap-1.5">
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

function intentTone(intent?: RedditCommentItem["intent"]) {
  if (intent === "Interested") {
    return "bg-[#edf4b2] text-[#5f691d]";
  }
  if (intent === "Beta tester") {
    return "bg-[#eee7ff] text-[#6046a5]";
  }
  if (intent === "Research feedback") {
    return "bg-[#e8f0ff] text-[#47618d]";
  }
  if (intent === "Question") {
    return "bg-[#fff0b9] text-[#755d16]";
  }
  return "bg-black/[0.04] text-black/55";
}

function activityVerb(intent?: RedditCommentItem["intent"]) {
  if (intent === "Interested") return "showed interest";
  if (intent === "Beta tester") return "offered to test the product";
  if (intent === "Research feedback") return "shared research feedback";
  if (intent === "Question") return "asked a question";
  return "commented on the post";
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

function ActivityItem({
  comment,
  isLast,
  ownUsername,
  ownAvatarUrl,
  onOpenMenu,
  onReply,
}: {
  comment: RedditCommentItem;
  isLast: boolean;
  ownUsername: string;
  ownAvatarUrl?: string;
  onOpenMenu: (
    event: React.MouseEvent<HTMLButtonElement>,
    commentId: string,
  ) => void;
  onReply: (comment: RedditCommentItem) => void;
}) {
  const isOwnComment =
    /^you$/i.test(comment.username) ||
    comment.username.toLowerCase() === ownUsername.toLowerCase();

  return (
    <article className="grid grid-cols-[24px_minmax(0,1fr)] gap-1.5 mx-1.5">
      <div className="flex flex-col items-center">
        <div className="flex h-7 w-6 items-center justify-center">
          <PersonAvatar
            username={isOwnComment ? ownUsername : comment.username}
            avatarUrl={isOwnComment ? ownAvatarUrl : comment.avatarUrl}
            size={18}
          />
        </div>
        {!isLast ? (
          <div className="w-px flex-1 origin-center scale-x-50 rounded-full bg-black/25" />
        ) : null}
      </div>

      <div className="group/activityparent min-w-0 pb-[13px]">
        <div className="flex w-full items-start justify-between">
          <button
            type="button"
            onClick={() => onReply(comment)}
            className="words-wrap min-w-0 flex-1 pt-[5px] pr-3 pb-[3px] text-left"
          >
            <span className="block min-w-0 text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/75">
              <span className="font-[500] text-black/[0.85]">
                {isOwnComment ? "You" : `u/${comment.username}`}
              </span>{" "}
              <span>{isOwnComment ? "replied" : activityVerb(comment.intent)}</span>{" "}
              <span className="text-black/50">· {comment.createdAtLabel}</span>
            </span>
          </button>

          <div className="flex h-7 w-6 shrink-0 items-center justify-center opacity-0 transition group-hover/activityparent:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              aria-label="Comment actions"
              onClick={(event) => onOpenMenu(event, comment.id)}
              className="grid h-6 w-6 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
            >
              <MoreHorizontal className="h-[16px] w-[16px]" />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onReply(comment)}
          className="block w-full min-w-0 pb-[2px] text-left"
        >
          <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[1.6] tracking-[0] text-black/[0.85]">
            {comment.body}
          </p>
        </button>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {comment.intent && comment.intent !== "Low intent" ? (
            <span
              className={`inline-flex h-[20px] items-center gap-1 rounded-[6px] px-[7px] text-[10.5px] font-[500] ${intentTone(
                comment.intent,
              )}`}
            >
              <Sparkles className="h-[10px] w-[10px]" />
              {comment.intent}
            </span>
          ) : null}
          {comment.needsReply ? (
            <span className="inline-flex h-[20px] items-center rounded-[6px] bg-[#fff4e5] px-[7px] text-[10.5px] font-[500] text-[#8a6124]">
              Needs reply
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export default function RedditCommentsPanel({
  open,
  onClose,
  post,
  comments,
}: RedditCommentsPanelProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const replyInputRef = useRef<HTMLTextAreaElement | null>(null);
  const [replyText, setReplyText] = useState("");
  const [replyTarget, setReplyTarget] = useState<RedditCommentItem | null>(null);
  const [replyCopied, setReplyCopied] = useState(false);
  const [showAllComments, setShowAllComments] = useState(false);
  const [activityMenu, setActivityMenu] = useState<ActivityMenuState>(null);

  useEffect(() => {
    setReplyText("");
    setReplyTarget(null);
    setReplyCopied(false);
    setShowAllComments(false);
    setActivityMenu(null);
  }, [post.id]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (activityMenu) setActivityMenu(null);
        else onClose();
      }
    };

    const handlePointerDown = () => setActivityMenu(null);

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerdown", handlePointerDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [activityMenu, onClose, open]);

  const potentialComments = useMemo(
    () =>
      comments.filter(
        (comment) =>
          comment.intent &&
          comment.intent !== "Low intent" &&
          !/^automoderator$/i.test(comment.username),
      ),
    [comments],
  );

  const needsReplyComments = useMemo(
    () =>
      comments.filter((comment) => comment.needsReply),
    [comments],
  );

  const visibleActivity = useMemo(() => {
    if (showAllComments) return comments;

    const relevant = comments.filter(
      (comment) =>
        !/^automoderator$/i.test(comment.username) &&
        (comment.intent !== "Low intent" ||
          comment.needsReply ||
          /^(you|elisabethbuilds)$/i.test(comment.username)),
    );

    return relevant.length > 0 ? relevant : comments.slice(0, 5);
  }, [comments, showAllComments]);

  const strongestNames = useMemo(
    () => potentialComments.slice(0, 3).map((comment) => `u/${comment.username}`),
    [potentialComments],
  );

  const postSummary = useMemo(() => {
    const opening = `This post received ${comments.length} ${
      comments.length === 1 ? "comment" : "comments"
    }.`;

    const relationshipSentence =
      potentialComments.length > 0
        ? ` ${potentialComments.length} ${
            potentialComments.length === 1 ? "commenter shows" : "commenters show"
          } potential relationship value${
            strongestNames.length > 0
              ? `, including ${strongestNames.join(", ")}`
              : ""
          }.`
        : " No clear relationship opportunities have been detected yet.";

    const replySentence =
      needsReplyComments.length > 0
        ? ` ${needsReplyComments.length} ${
            needsReplyComments.length === 1 ? "comment still needs" : "comments still need"
          } a reply.`
        : " There are no outstanding replies.";

    return `${opening}${relationshipSentence}${replySentence}`;
  }, [comments.length, needsReplyComments.length, potentialComments.length, strongestNames]);

  const copyFullThread = async () => {
    const transcript = [
      `${post.title}\n${post.body}`,
      ...comments.map(
        (comment) =>
          `u/${comment.username} · ${comment.createdAtLabel}\n${comment.body}`,
      ),
    ].join("\n\n");

    await navigator.clipboard.writeText(transcript);
  };

  const submitReply = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const cleanedReply = replyText.trim();
    if (!cleanedReply) return;

    await navigator.clipboard.writeText(cleanedReply);
    setReplyCopied(true);

    window.open(post.permalink, "_blank", "noopener,noreferrer");
  };

  const copyComment = async (comment: RedditCommentItem) => {
    await navigator.clipboard.writeText(comment.body);
    setActivityMenu(null);
  };

  const activeMenuComment = activityMenu
    ? comments.find((comment) => comment.id === activityMenu.commentId)
    : undefined;

  const handleOpenActivityMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    commentId: string,
  ) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    setActivityMenu({
      commentId,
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
            aria-label="Close Reddit comments backdrop"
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
            aria-labelledby="reddit-comments-panel-title"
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
                      <MessageCircle className="h-[14px] w-[14px]" strokeWidth={1.8} />
                    </PanelIcon>
                    <span className="max-w-[240px] truncate text-[13px] font-[500] text-black/[0.85]">
                      {post.title}
                    </span>
                  </div>

                  <button
                    type="button"
                    aria-label="More post actions"
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
                  >
                    <MoreHorizontal className="h-[16px] w-[16px]" />
                  </button>

                  <nav className="ml-1 hidden min-w-0 items-center gap-1.5 md:flex">
                    <TopTab active>
                      <Rows3 className="h-[13px] w-[13px]" /> Overview
                    </TopTab>
                    <TopTab>
                      <Users className="h-[13px] w-[13px]" /> Relationships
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
                  <a
                    href={post.permalink}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] px-[7px] text-[12px] font-[500] text-black/[0.78] hover:bg-black/[0.04]"
                  >
                    <ExternalLink className="h-[13px] w-[13px]" />
                    <span className="hidden lg:inline">Open Reddit</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => void copyFullThread()}
                    className="inline-flex h-6 items-center justify-center gap-1 rounded-[6px] px-[7px] text-[12px] font-[500] text-black/[0.78] hover:bg-black/[0.04]"
                  >
                    <Copy className="h-[13px] w-[13px]" />
                    <span className="hidden lg:inline">Copy thread</span>
                  </button>


                  <button
                    type="button"
                    aria-label="Close Reddit comments"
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
                        

                          <div className="min-w-0 pt-[7px]">
                            <h2
                              id="reddit-comments-panel-title"
                              className="break-words text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/[0.85]"
                            >
                              {post.title}
                            </h2>
                            <p className="mt-1 text-[12px] font-[425] text-black/45">
                              {normalizeSubreddit(post.subreddit)} · u/{post.author}
                            </p>
                          </div>
                        </div>
                      </div>

                      <div className="flex grow flex-col gap-[18px] px-1.5 pb-2">
                        <section>
                          <SectionHeader title="Post summary" />
                          <p className="select-text text-[15px] font-[425] leading-[1.6] text-black/[0.85]">
                            {postSummary}
                          </p>
                        </section>

                        <section>
                          <SectionHeader title="Original post" />
                          <p className="select-text whitespace-pre-wrap text-[15px] font-[425] leading-[1.6] text-black/[0.85]">
                            {post.body}
                          </p>
                        </section>

                        <section>
                          <SectionHeader
                            title="Potential relationships"
                            action={
                              potentialComments.length > 0 ? (
                                <button
                                  type="button"
                                  className="text-[12px] font-[425] text-black/55 hover:text-black/80"
                                >
                                  See all
                                </button>
                              ) : null
                            }
                          />

                          {potentialComments.length === 0 ? (
                            <EmptySection>No potential relationships detected</EmptySection>
                          ) : (
                            <div className="space-y-2">
                              {potentialComments.slice(0, 3).map((comment) => (
                                <button
                                  key={comment.id}
                                  type="button"
                                  onClick={() => {
                                    setReplyTarget(comment);
                                    window.requestAnimationFrame(() =>
                                      replyInputRef.current?.focus(),
                                    );
                                  }}
                                  className="flex w-full items-center gap-2 rounded-[7px] py-1 text-left hover:bg-black/[0.025]"
                                >
                                  <PersonAvatar
                                    username={comment.username}
                                    avatarUrl={comment.avatarUrl}
                                    size={20}
                                  />
                                  <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-black/[0.82]">
                                    u/{comment.username}
                                  </span>
                                  <span
                                    className={`inline-flex h-[20px] items-center rounded-[6px] px-[7px] text-[10.5px] font-[500] ${intentTone(
                                      comment.intent,
                                    )}`}
                                  >
                                    {comment.intent}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </section>

                        <section>
                          <SectionHeader
                            title="Open follow-ups"
                            action={
                              needsReplyComments.length > 0 ? (
                                <button
                                  type="button"
                                  className="text-[12px] font-[425] text-black/55 hover:text-black/80"
                                >
                                  See all
                                </button>
                              ) : null
                            }
                          />
                          {needsReplyComments.length === 0 ? (
                            <EmptySection>No open follow-ups</EmptySection>
                          ) : (
                            <div className="space-y-1.5">
                              {needsReplyComments.slice(0, 3).map((comment) => (
                                <button
                                  key={comment.id}
                                  type="button"
                                  onClick={() => {
                                    setReplyTarget(comment);
                                    window.requestAnimationFrame(() =>
                                      replyInputRef.current?.focus(),
                                    );
                                  }}
                                  className="flex w-full items-center justify-between gap-3 rounded-[7px] py-1 text-left hover:bg-black/[0.025]"
                                >
                                  <span className="truncate text-[13px] font-[425] text-black/[0.78]">
                                    Reply to u/{comment.username}
                                  </span>
                                  <span className="shrink-0 text-[12px] text-black/45">
                                    {comment.createdAtLabel}
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </section>

                        <section>
                          <SectionHeader
                            title="Activity"
                            action={
                              <button
                                type="button"
                                onClick={() => setShowAllComments((current) => !current)}
                                className="text-[12px] font-[425] text-black/55 hover:text-black/80"
                              >
                                {showAllComments
                                  ? "Show relevant only"
                                  : `View all ${comments.length}`}
                              </button>
                            }
                          />

                          <div className="pt-0.5">
                            {visibleActivity.map((comment, index) => (
                              <ActivityItem
                                key={comment.id}
                                comment={comment}
                                isLast={index === visibleActivity.length - 1}
                                ownUsername={post.author}
                                ownAvatarUrl={post.authorAvatarUrl}
                                onOpenMenu={handleOpenActivityMenu}
                                onReply={(selectedComment) => {
                                  setReplyTarget(selectedComment);
                                  setReplyCopied(false);
                                  window.requestAnimationFrame(() =>
                                    replyInputRef.current?.focus(),
                                  );
                                }}
                              />
                            ))}
                          </div>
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
                            <MessageCircle className="h-[11px] w-[11px]" />
                            <span className="truncate">
                              {replyCopied
                                ? "Copied — paste it on Reddit"
                                : replyTarget
                                  ? `Replying to u/${replyTarget.username}`
                                  : normalizeSubreddit(post.subreddit)}
                            </span>
                          </span>

                          {replyTarget ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReplyTarget(null);
                                setReplyCopied(false);
                              }}
                              className="grid h-5 w-5 place-items-center rounded-[5px] text-black/40 hover:bg-black/[0.04] hover:text-black/70"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          ) : null}
                        </div>

                        <textarea
                          ref={replyInputRef}
                          value={replyText}
                          onChange={(event) => {
                            setReplyText(event.target.value);
                            setReplyCopied(false);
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
                          <span className="text-[11px] font-[425] text-black/35">
                            The reply is copied and Reddit opens in a new tab.
                          </span>

                          <button
                            type="submit"
                            aria-label="Copy reply and open Reddit"
                            disabled={!replyText.trim()}
                            className="inline-flex h-7 items-center gap-1.5 rounded-[7px] bg-[#6250EE] px-2.5 text-[11.5px] font-[500] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
                          >
                            <Copy className="h-[13px] w-[13px]" />
                            Copy & open Reddit
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                </section>

                <aside className="hidden min-h-0 overflow-y-auto border-l border-black/[0.07] bg-[#fff] xl:block [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                  <div className="flex h-[44px] items-center justify-between border-b border-black/[0.07] px-4">
                    <h2 className="text-[13px] font-[500] text-black/[0.82]">
                      Post details
                    </h2>
                    <button
                      type="button"
                      aria-label="Collapse details"
                      className="grid h-6 w-6 place-items-center rounded-[6px] text-black/55 hover:bg-black/[0.04]"
                    >
                      <Archive className="h-[14px] w-[14px]" />
                    </button>
                  </div>

                  <DetailSection title="Details">
                    <div className="space-y-[1px]">
                      <DetailRow
                        icon={<Hash className="h-[13px] w-[13px]" />}
                        label="Subreddit"
                      >
                        <span className="truncate">{normalizeSubreddit(post.subreddit)}</span>
                      </DetailRow>
                      <DetailRow
                        icon={<UserRound className="h-[13px] w-[13px]" />}
                        label="Author"
                      >
                        <span className="truncate">u/{post.author}</span>
                      </DetailRow>
                      <DetailRow
                        icon={<ThumbsUp className="h-[13px] w-[13px]" />}
                        label="Score"
                      >
                        {post.score}
                      </DetailRow>
                      <DetailRow
                        icon={<MessageCircle className="h-[13px] w-[13px]" />}
                        label="Comments"
                      >
                        {comments.length}
                      </DetailRow>
                      <DetailRow
                        icon={<Sparkles className="h-[13px] w-[13px]" />}
                        label="Potential"
                      >
                        <span className="inline-flex rounded-[5px] bg-[#eee7ff] px-[6px] py-[2px] text-[11px] font-[500] text-[#6046a5]">
                          {potentialComments.length} relationships
                        </span>
                      </DetailRow>
                      <DetailRow
                        icon={<Reply className="h-[13px] w-[13px]" />}
                        label="Need replies"
                      >
                        <span className="inline-flex rounded-[5px] bg-[#fff4e5] px-[6px] py-[2px] text-[11px] font-[500] text-[#8a6124]">
                          {needsReplyComments.length}
                        </span>
                      </DetailRow>
                      <DetailRow
                        icon={<Tag className="h-[13px] w-[13px]" />}
                        label="Status"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <span className="h-1.5 w-1.5 rounded-full bg-[#74a82f]" /> Active
                        </span>
                      </DetailRow>
                    </div>
                  </DetailSection>

                  <DetailSection title="Saved relationships">
                    <EmptySection>
                      No relationships have been saved from this post yet
                    </EmptySection>
                  </DetailSection>

                  <DetailSection
                    title="Follow-ups"
                    action={
                      <button
                        type="button"
                        className="text-[12px] font-[425] text-black/45 hover:text-black/70"
                      >
                        See all
                      </button>
                    }
                  >
                    {needsReplyComments.length === 0 ? (
                      <EmptySection>No follow-ups</EmptySection>
                    ) : (
                      <div className="space-y-2">
                        {needsReplyComments.slice(0, 3).map((comment) => (
                          <button
                            key={comment.id}
                            type="button"
                            onClick={() => {
                              setReplyTarget(comment);
                              window.requestAnimationFrame(() =>
                                replyInputRef.current?.focus(),
                              );
                            }}
                            className="flex w-full items-center gap-2 text-left"
                          >
                            <Rows3 className="h-[13px] w-[13px] shrink-0 text-black/40" />
                            <span className="min-w-0 flex-1 truncate text-[12.5px] font-[425] text-black/[0.78]">
                              Reply to u/{comment.username}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </DetailSection>

                  <DetailSection title="Source">
                    <div className="space-y-[1px]">
                      <DetailRow
                        icon={<Link2 className="h-[13px] w-[13px]" />}
                        label="Platform"
                      >
                        Reddit
                      </DetailRow>
                      <DetailRow
                        icon={<FileText className="h-[13px] w-[13px]" />}
                        label="Created"
                      >
                        {post.createdAtLabel}
                      </DetailRow>
                    </div>
                  </DetailSection>
                </aside>
              </div>
            </div>

            {activityMenu && activeMenuComment ? (
              <div
                className="fixed z-[1000001] w-[190px] rounded-[9px] border border-black/[0.10] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                style={{ top: activityMenu.top, right: activityMenu.right }}
                onPointerDown={(event) => event.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={() => {
                    setReplyTarget(activeMenuComment);
                    setReplyCopied(false);
                    setActivityMenu(null);
                    window.requestAnimationFrame(() => replyInputRef.current?.focus());
                  }}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Reply className="h-[13px] w-[13px]" /> Reply
                </button>
                <button
                  type="button"
                  onClick={() => void copyComment(activeMenuComment)}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <Copy className="h-[13px] w-[13px]" /> Copy comment
                </button>

                <a
                  href={post.permalink}
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => setActivityMenu(null)}
                  className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
                >
                  <ExternalLink className="h-[13px] w-[13px]" /> Open Reddit
                </a>
              </div>
            ) : null}
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>
  );
}