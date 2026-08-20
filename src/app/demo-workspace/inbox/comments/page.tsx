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
  Copy,
  EllipsisVertical,
  ExternalLink,
  File,
  FileText,
  Filter,
  FolderOpen,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  MoreHorizontal,
  RefreshCw,
  Reply,
  Rows3,
  Search,
  Sparkles,
  Star,
  Trash2,
  UserRound,
  Workflow,
  X,
} from "lucide-react";

import type {
  RedditCommentItem,
  RedditPostItem,
} from "./RedditCommentPanel";

import { trackMixpanel } from "@/components/analytics/MixpanelAnalytics";

type PostStatus =
  | "Monitoring"
  | "Resolved"
  | "Draft";

type PostRecord = RedditPostItem & {
  createdAtMillis: number;
  authorAvatarUrl?: string;
  preview: string;
  commentCount: number;
  potentialRelationships: number;
  needsReplyCount: number;
  savedRelationships: number;
  status: PostStatus;
};

type LiveCommentItem = RedditCommentItem & {
  depth?: number;
  isTopLevel?: boolean;
};

type MainTab =
  | "activity"
  | "posts"
  | "notes"
  | "tasks"
  | "files"
  | "comments";

function trackAppDemoRedditComments(
  eventName: string,
  properties: Record<string, unknown> = {},
) {
  trackMixpanel(eventName, {
    surface: "demo",
    demo: true,
    demo_location: "app",
    demo_page: "reddit_comments",
    source: "reddit_comments",
    ...properties,
  });
}

type SyncResponse = {
  postsSynced: number;
  commentsSynced: number;
};

type MainTabDefinition = {
  id: MainTab;
  label: string;
  icon: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
  count?: number;
};

const MAIN_TABS: MainTabDefinition[] = [
  {
    id: "activity",
    label: "Activity",
    icon: Activity,
  },
  {
    id: "posts",
    label: "Posts",
    icon: MessageCircle,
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
  {
    id: "comments",
    label: "Comments",
    icon: MessageCircle,
  },
];


function normalizeSubreddit(value: string) {
  const subreddit = value
    .replace(/^\/?r\//i, "")
    .replace(/^r\//i, "")
    .trim();

  return subreddit ? `r/${subreddit}` : "Reddit";
}

function isRedditSystemUser(
  username: string,
) {
  const normalized =
    username.toLowerCase();

  return (
    normalized ===
      "automoderator" ||
    normalized === "reddit" ||
    normalized ===
      "redditadmin" ||
    normalized ===
      "[deleted]" ||
    normalized ===
      "reddit-care-resources"
  );
}

function classifyCommentIntent(
  body: string,
  username: string,
  postAuthor: string,
): {
  intent:
    | "Interested"
    | "Beta tester"
    | "Research feedback"
    | "Question"
    | "Low intent";
  intentScore: number;
} {
  const text =
    body.toLowerCase();

  if (
    !body ||
    isRedditSystemUser(
      username,
    ) ||
    username.toLowerCase() ===
      postAuthor.toLowerCase()
  ) {
    return {
      intent: "Low intent",
      intentScore: 0.2,
    };
  }

  if (
    /beta test|beta tester|test (?:it|this|the app|the product)|try (?:it|this|the app|the product)|early access|happy to help test|would love to test/.test(
      text,
    )
  ) {
    return {
      intent: "Beta tester",
      intentScore: 0.97,
    };
  }

  if (
    /would (?:use|try|buy|pay)|i(?:'|’)m interested|interested in|would love|send me|tell me more|need this|want this|sign me up|book a demo|how much|pricing|price|pay for/.test(
      text,
    )
  ) {
    return {
      intent: "Interested",
      intentScore: 0.94,
    };
  }

  if (
    /\?|how (?:does|would|can)|what (?:does|would|is|are)|why (?:does|would|is)|could (?:this|it|you)|do you/.test(
      text,
    )
  ) {
    return {
      intent: "Question",
      intentScore: 0.88,
    };
  }

  if (
    /feedback|in my experience|we use|i use|our clients|our customers|the problem|pain point|struggle|difficult|mess|issue|works for us|doesn(?:'|’)t work/.test(
      text,
    )
  ) {
    return {
      intent:
        "Research feedback",
      intentScore: 0.84,
    };
  }

  return {
    intent: "Low intent",
    intentScore: 0.48,
  };
}

function isPotentialComment(
  comment: LiveCommentItem,
  postAuthor: string,
) {
  const username =
    comment.username.toLowerCase();

  return (
    username !==
      postAuthor.toLowerCase() &&
    !isRedditSystemUser(
      username,
    ) &&
    comment.intent !==
      "Low intent"
  );
}

function enrichCommentsWithReplyState(
  comments: LiveCommentItem[],
  postAuthor: string,
) {
  const repliedParentIds =
    new Set<string>();

  for (const comment of comments) {
    if (
      comment.parentId &&
      comment.username
        .toLowerCase() ===
        postAuthor.toLowerCase()
    ) {
      repliedParentIds.add(
        comment.parentId,
      );
    }
  }

  return comments.map(
    (comment) => ({
      ...comment,
      needsReply:
        isPotentialComment(
          comment,
          postAuthor,
        ) &&
        !repliedParentIds.has(
          comment.id,
        ),
    }),
  );
}

function getRedditFallbackAvatar(
  username: string,
) {
  let hash = 0;

  for (
    const character
    of username
  ) {
    hash =
      (
        hash * 31 +
        character.charCodeAt(0)
      ) >>>
      0;
  }

  return `https://www.redditstatic.com/avatars/defaults/v2/avatar_default_${hash % 8}.png`;
}

function IconButton({
  children,
  label,
  className = "",
  onClick,
}: {
  children:
    React.ReactNode;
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
  children:
    React.ReactNode;
  icon:
    React.ReactNode;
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

function CountBadge({
  count,
}: {
  count: number;
}) {
  return (
    <span className="ml-[2px] inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-[5px] bg-[#f0f1f2] px-[4px] text-[10px] font-[500] text-[#7a7d82]">
      {count}
    </span>
  );
}

function RedditProfileAvatar({
  username,
  avatarUrl,
}: {
  username: string;
  avatarUrl?: string;
}) {
  const [
    imageFailed,
    setImageFailed,
  ] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [avatarUrl]);

  const resolvedAvatarUrl =
    avatarUrl &&
    !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(
          username,
        );

  return (
    <div className="h-[34px] w-[34px] shrink-0 overflow-hidden rounded-full bg-[#f0f1f2]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedAvatarUrl}
        alt={`u/${username} Reddit profile`}
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() =>
          setImageFailed(true)
        }
      />
    </div>
  );
}

function PostRow({
  post,
  selected,
  onSelect,
}: {
  post: PostRecord;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex min-h-[104px] w-full items-start gap-[11px] border-b border-[#ececee] px-[18px] py-[14px] text-left transition ${
        selected
          ? "bg-[#F4F4F3]"
          : "bg-[#FAFAFA] hover:bg-[#F4F4F3]/55"
      }`}
    >
      <RedditProfileAvatar
        username={post.author}
        avatarUrl={
          post.authorAvatarUrl
        }
      />

      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 items-start justify-between gap-[14px]">
          <div className="min-w-0">
            <p className="line-clamp-2 text-[13px] font-[600] leading-[18px] text-[#2a2b2e]">
              {post.title}
            </p>
            <p className="mt-0.5 truncate text-[11.5px] leading-[17px] text-[#7b7e83]">
              {post.subreddit}
              {" · "}
              u/{post.author}
            </p>
          </div>

          <span className="shrink-0 pt-[1px] text-[11.5px] text-[#94979c]">
            {
              post.createdAtLabel
            }
          </span>
        </div>

        <p className="mt-[4px] line-clamp-1 text-[12.5px] leading-[18px] text-[#56595e]">
          {post.preview}
        </p>

        <div className="mt-[7px] flex flex-wrap items-center gap-[5px]">
          <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#FAFAFA] px-[7px] text-[11px] font-[500] text-[#4f5257] ring-1 ring-inset ring-black/[0.06]">
            <MessageCircle className="h-[12px] w-[12px]" />
            {post.commentCount}
            {" comments"}
          </span>

          {post.potentialRelationships >
          0 ? (
            <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#f0eeff] px-[7px] text-[11px] font-[500] text-[#6046a5]">
              <Sparkles className="h-[11px] w-[11px]" />
              {
                post.potentialRelationships
              }
              {" potential"}
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

type ActivityMenuState = {
  commentId: string;
  top: number;
  right: number;
} | null;

function PersonAvatar({
  username,
  avatarUrl,
  size = 18,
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

  const resolvedAvatarUrl =
    avatarUrl && !imageFailed
      ? avatarUrl
      : getRedditFallbackAvatar(
          username || "reddit",
        );

  return (
    <div
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-[#ececef] text-[9px] font-[500] uppercase text-white"
      style={{
        width: size,
        height: size,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={resolvedAvatarUrl}
        alt={`u/${username} avatar`}
        className="h-full w-full object-cover"
        referrerPolicy="no-referrer"
        loading="lazy"
        decoding="async"
        onError={() =>
          setImageFailed(true)
        }
      />
    </div>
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
      {action ? (
        <div className="shrink-0">
          {action}
        </div>
      ) : null}
    </div>
  );
}

function EmptySection({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <p className="text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/30">
      {children}
    </p>
  );
}

function intentTone(
  intent?: RedditCommentItem["intent"],
) {
  if (intent === "Interested") {
    return "bg-[#edf4b2] text-[#5f691d]";
  }

  if (intent === "Beta tester") {
    return "bg-[#eee7ff] text-[#6046a5]";
  }

  if (
    intent === "Research feedback"
  ) {
    return "bg-[#e8f0ff] text-[#47618d]";
  }

  if (intent === "Question") {
    return "bg-[#fff0b9] text-[#755d16]";
  }

  return "bg-black/[0.04] text-black/55";
}

function activityVerb(
  intent?: RedditCommentItem["intent"],
) {
  if (intent === "Interested") {
    return "showed interest";
  }

  if (intent === "Beta tester") {
    return "offered to test the product";
  }

  if (
    intent === "Research feedback"
  ) {
    return "shared research feedback";
  }

  if (intent === "Question") {
    return "asked a question";
  }

  return "commented on the post";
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

function renderRedditInlineMarkdown(
  value: string,
  keyPrefix: string,
): React.ReactNode[] {
  const tokenPattern = /(\[[^\]\n]+\]\((?:https?:\/\/|\/)[^)\n]+\)|\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|\*[^*\n]+\*|_[^_\n]+_)/g;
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
  onReply: (
    comment: RedditCommentItem,
  ) => void;
}) {
  const isOwnComment =
    /^you$/i.test(
      comment.username,
    ) ||
    comment.username.toLowerCase() ===
      ownUsername.toLowerCase();

  return (
    <article className="mx-1.5 grid grid-cols-[24px_minmax(0,1fr)] gap-1.5">
      <div className="flex flex-col items-center">
        <div className="flex h-7 w-6 items-center justify-center">
          <PersonAvatar
            username={
              isOwnComment
                ? ownUsername
                : comment.username
            }
            avatarUrl={
              isOwnComment
                ? ownAvatarUrl
                : comment.avatarUrl
            }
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
            onClick={() =>
              onReply(comment)
            }
            className="min-w-0 flex-1 pt-[5px] pr-3 pb-[3px] text-left"
          >
            <span className="block min-w-0 text-[13px] font-[425] leading-[1.38] tracking-[0.00015em] text-black/75">
              <span className="font-[500] text-black/[0.85]">
                {isOwnComment
                  ? "You"
                  : `u/${comment.username}`}
              </span>{" "}
              <span>
                {isOwnComment
                  ? "replied"
                  : activityVerb(
                      comment.intent,
                    )}
              </span>{" "}
              <span className="text-black/50">
                · {comment.createdAtLabel}
              </span>
            </span>
          </button>

          <div className="flex h-7 w-6 shrink-0 items-center justify-center opacity-0 transition group-hover/activityparent:opacity-100 focus-within:opacity-100">
            <button
              type="button"
              aria-label="Comment actions"
              onClick={(event) =>
                onOpenMenu(
                  event,
                  comment.id,
                )
              }
              className="grid h-6 w-6 place-items-center rounded-[6px] text-black/60 hover:bg-black/[0.04]"
            >
              <MoreHorizontal className="h-[16px] w-[16px]" />
            </button>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => onReply(comment)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onReply(comment);
            }
          }}
          className="block w-full min-w-0 cursor-pointer pb-[2px] text-left outline-none"
        >
          <RedditMarkdown value={comment.body} />
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {comment.intent &&
          comment.intent !==
            "Low intent" ? (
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

function EmbeddedCommentsPanel({
  post,
  comments,
}: {
  post: PostRecord;
  comments: LiveCommentItem[];
}) {
  const replyInputRef =
    useRef<HTMLTextAreaElement | null>(
      null,
    );

  const [replyText, setReplyText] =
    useState("");

  const [replyTarget, setReplyTarget] =
    useState<RedditCommentItem | null>(
      null,
    );

  const [isSendingReply, setIsSendingReply] =
    useState(false);

  const [replyError, setReplyError] =
    useState("");

  const [replyStatus, setReplyStatus] =
    useState("");

  // Demo replies live only in local UI state.
  const [optimisticReplies, setOptimisticReplies] =
    useState<LiveCommentItem[]>([]);

  const [showAllComments, setShowAllComments] =
    useState(false);

  const [activityMenu, setActivityMenu] =
    useState<ActivityMenuState>(null);

  const [deletingCommentId, setDeletingCommentId] =
    useState("");

  const [commentActionError, setCommentActionError] =
    useState("");

  const [hiddenCommentIds, setHiddenCommentIds] =
    useState<Set<string>>(() => new Set());

  useEffect(() => {
    setReplyText("");
    setReplyTarget(null);
    setIsSendingReply(false);
    setReplyError("");
    setReplyStatus("");
    setOptimisticReplies([]);
    setShowAllComments(false);
    setActivityMenu(null);
    setDeletingCommentId("");
    setCommentActionError("");
    setHiddenCommentIds(new Set());
  }, [post.id]);

  useEffect(() => {
    const handleKeyDown = (
      event: KeyboardEvent,
    ) => {
      if (event.key === "Escape") {
        setActivityMenu(null);
      }
    };

    const handlePointerDown = () =>
      setActivityMenu(null);

    window.addEventListener(
      "keydown",
      handleKeyDown,
    );

    window.addEventListener(
      "pointerdown",
      handlePointerDown,
    );

    return () => {
      window.removeEventListener(
        "keydown",
        handleKeyDown,
      );

      window.removeEventListener(
        "pointerdown",
        handlePointerDown,
      );
    };
  }, []);

  const displayComments = useMemo(() => {
    const visibleBaseComments = comments.filter(
      (comment) => !hiddenCommentIds.has(comment.id),
    );

    if (optimisticReplies.length === 0) {
      return visibleBaseComments;
    }

    const merged = [...visibleBaseComments];

    for (const optimisticReply of optimisticReplies) {
      // Do not render a duplicate local demo reply.
      const alreadySynced = merged.some(
        (comment) =>
          comment.username.toLowerCase() ===
            optimisticReply.username.toLowerCase() &&
          (comment.parentId || "") ===
            (optimisticReply.parentId || "") &&
          comment.body.trim() ===
            optimisticReply.body.trim(),
      );

      if (alreadySynced) {
        continue;
      }

      if (optimisticReply.parentId) {
        const parentIndex = merged.findIndex(
          (comment) =>
            comment.id ===
            optimisticReply.parentId,
        );

        if (parentIndex >= 0) {
          // Put the local reply directly underneath the comment that was
          // replied to instead of appending it somewhere else in Activity.
          let insertAt = parentIndex + 1;

          while (
            insertAt < merged.length &&
            merged[insertAt].parentId ===
              optimisticReply.parentId &&
            merged[insertAt].id.startsWith(
              "optimistic-reply-",
            )
          ) {
            insertAt += 1;
          }

          merged.splice(
            insertAt,
            0,
            optimisticReply,
          );
          continue;
        }
      }

      merged.push(optimisticReply);
    }

    // Recalculate the "Needs reply" state against the locally merged
    // thread so the target immediately stops showing as unanswered.
    return enrichCommentsWithReplyState(
      merged,
      post.author,
    );
  }, [
    comments,
    hiddenCommentIds,
    optimisticReplies,
    post.author,
  ]);

  const potentialComments =
    useMemo(
      () =>
        displayComments.filter(
          (comment) =>
            comment.intent &&
            comment.intent !==
              "Low intent" &&
            !/^automoderator$/i.test(
              comment.username,
            ),
        ),
      [displayComments],
    );

  const needsReplyComments =
    useMemo(
      () =>
        displayComments.filter(
          (comment) =>
            comment.needsReply,
        ),
      [displayComments],
    );

  const visibleActivity = useMemo(() => {
    if (showAllComments) {
      return displayComments;
    }

    const relevant = displayComments.filter(
      (comment) =>
        !/^automoderator$/i.test(
          comment.username,
        ) &&
        (comment.intent !==
          "Low intent" ||
          comment.needsReply ||
          comment.username.toLowerCase() ===
            post.author.toLowerCase()),
    );

    return relevant.length > 0
      ? relevant
      : displayComments.slice(0, 5);
  }, [
    displayComments,
    post.author,
    showAllComments,
  ]);

  const strongestNames = useMemo(
    () =>
      potentialComments
        .slice(0, 3)
        .map(
          (comment) =>
            `u/${comment.username}`,
        ),
    [potentialComments],
  );

  const postSummary = useMemo(() => {
    const opening = `This post received ${displayComments.length} ${
      displayComments.length === 1
        ? "comment"
        : "comments"
    }.`;

    const relationshipSentence =
      potentialComments.length > 0
        ? ` ${potentialComments.length} ${
            potentialComments.length === 1
              ? "commenter shows"
              : "commenters show"
          } potential relationship value${
            strongestNames.length > 0
              ? `, including ${strongestNames.join(
                  ", ",
                )}`
              : ""
          }.`
        : " No clear relationship opportunities have been detected yet.";

    const replySentence =
      needsReplyComments.length > 0
        ? ` ${needsReplyComments.length} ${
            needsReplyComments.length === 1
              ? "comment still needs"
              : "comments still need"
          } a reply.`
        : " There are no outstanding replies.";

    return `${opening}${relationshipSentence}${replySentence}`;
  }, [
    displayComments.length,
    needsReplyComments.length,
    potentialComments.length,
    strongestNames,
  ]);

  const copyFullThread = async () => {
    const transcript = [
      `${post.title}\n${post.body}`,
      ...displayComments.map(
        (comment) =>
          `u/${comment.username} · ${comment.createdAtLabel}\n${comment.body}`,
      ),
    ].join("\n\n");

    await navigator.clipboard.writeText(
      transcript,
    );
  };

  const submitReply = async (
    event: FormEvent<HTMLFormElement>,
  ) => {
    event.preventDefault();

    const cleanedReply = replyText.trim();

    if (!cleanedReply || isSendingReply) {
      return;
    }

    const targetAtSend = replyTarget;
    const optimisticId =
      `demo-reply-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;

    const optimisticReply: LiveCommentItem = {
      id: optimisticId,
      postId: post.id,
      parentId: targetAtSend?.id || undefined,
      username: post.author,
      avatarUrl: post.authorAvatarUrl,
      body: cleanedReply,
      createdAtLabel: "Just now",
      score: 1,
      intent: "Low intent",
      intentScore: 0.2,
      needsReply: false,
      depth: targetAtSend
        ? ((targetAtSend as LiveCommentItem).depth ?? 0) + 1
        : 0,
      isTopLevel: !targetAtSend,
    };

    setIsSendingReply(true);
    setReplyError("");
    setReplyStatus("");

    await new Promise((resolve) =>
      window.setTimeout(resolve, 180),
    );

    setOptimisticReplies((current) => [
      ...current,
      optimisticReply,
    ]);
    setReplyText("");
    setReplyTarget(null);

    trackAppDemoRedditComments("Demo Comment Sent", {
      reply_type: targetAtSend ? "reply" : "top_level",
      target_intent: targetAtSend?.intent || undefined,
      target_needs_reply: targetAtSend?.needsReply === true,
    });

    setReplyStatus("Demo reply added locally.");
    setIsSendingReply(false);
  };

  const copyComment = async (
    comment: RedditCommentItem,
  ) => {
    await navigator.clipboard.writeText(
      comment.body,
    );

    trackAppDemoRedditComments("Demo Reddit Comment Copied", {
      intent: comment.intent || undefined,
      needs_reply: comment.needsReply === true,
      is_reply: Boolean(comment.parentId),
    });

    setActivityMenu(null);
  };


  const deleteCommentFromReddit = async (
    comment: RedditCommentItem,
  ) => {
    const isOwnComment =
      /^you$/i.test(comment.username) ||
      comment.username.toLowerCase() ===
        post.author.toLowerCase();

    if (!isOwnComment) {
      setCommentActionError(
        "You can only remove your own demo comments.",
      );
      setActivityMenu(null);
      return;
    }

    const confirmed = window.confirm(
      "Delete this demo comment? This only changes the local demo.",
    );

    if (!confirmed) {
      return;
    }

    setDeletingCommentId(comment.id);
    setCommentActionError("");
    setActivityMenu(null);

    await new Promise((resolve) =>
      window.setTimeout(resolve, 120),
    );

    setHiddenCommentIds((current) => {
      const next = new Set(current);
      next.add(comment.id);
      return next;
    });

    setOptimisticReplies((current) =>
      current.filter((item) => item.id !== comment.id),
    );

    if (replyTarget?.id === comment.id) {
      setReplyTarget(null);
      setReplyText("");
    }

    trackAppDemoRedditComments("Demo Reddit Comment Deleted", {
      is_reply: Boolean(comment.parentId),
    });

    setDeletingCommentId("");
  };

  const activeMenuComment =
    activityMenu
      ? displayComments.find(
          (comment) =>
            comment.id ===
            activityMenu.commentId,
        )
      : undefined;

  const handleOpenActivityMenu = (
    event: React.MouseEvent<HTMLButtonElement>,
    commentId: string,
  ) => {
    event.stopPropagation();

    const rect =
      event.currentTarget.getBoundingClientRect();

    setActivityMenu({
      commentId,
      top: rect.bottom + 6,
      right: Math.max(
        12,
        window.innerWidth -
          rect.right,
      ),
    });
  };

  const focusReply = (
    comment: RedditCommentItem,
  ) => {
    setReplyTarget(comment);

    window.requestAnimationFrame(
      () =>
        replyInputRef.current?.focus(),
    );
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col overflow-hidden !bg-[#FAFAFA]">

      <div className="h-0 min-h-0 flex-1 overflow-y-auto overscroll-y-none px-4 pb-[132px] pt-6 [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
        <div className="mx-auto flex min-h-0 w-full max-w-[732px] flex-col">
          <div className="mb-6 max-w-full px-1.5">
            <div className="min-w-0 pt-[7px]">
              <h2 className="break-words text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/[0.85]">
                {post.title}
              </h2>

              <p className="mt-1 text-[12px] font-[425] text-black/45">
                {normalizeSubreddit(
                  post.subreddit,
                )}{" "}
                · u/{post.author}
              </p>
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
              <RedditMarkdown
                value={
                  post.body ||
                  "This Reddit post has no text body."
                }
              />
            </section>

            <section>
              <SectionHeader
                title="Potential relationships"
                action={
                  potentialComments.length > 0 ? (
                    <span className="text-[12px] font-[425] text-black/45">
                      {
                        potentialComments.length
                      }{" "}
                      found
                    </span>
                  ) : null
                }
              />

              {potentialComments.length ===
              0 ? (
                <EmptySection>
                  No potential relationships detected
                </EmptySection>
              ) : (
                <div className="space-y-2">
                  {potentialComments
                    .slice(0, 3)
                    .map(
                      (comment) => (
                        <button
                          key={comment.id}
                          type="button"
                          onClick={() =>
                            focusReply(
                              comment,
                            )
                          }
                          className="flex w-full items-center gap-2 rounded-[7px] py-1 text-left hover:bg-black/[0.025]"
                        >
                          <PersonAvatar
                            username={
                              comment.username
                            }
                            avatarUrl={
                              comment.avatarUrl
                            }
                            size={20}
                          />

                          <span className="min-w-0 flex-1 truncate text-[13px] font-[500] text-black/[0.82]">
                            u/
                            {
                              comment.username
                            }
                          </span>

                          <span
                            className={`inline-flex h-[20px] items-center rounded-[6px] px-[7px] text-[10.5px] font-[500] ${intentTone(
                              comment.intent,
                            )}`}
                          >
                            {comment.intent}
                          </span>
                        </button>
                      ),
                    )}
                </div>
              )}
            </section>

            <section>
              <SectionHeader
                title="Open follow-ups"
                action={
                  needsReplyComments.length > 0 ? (
                    <span className="text-[12px] font-[425] text-black/45">
                      {
                        needsReplyComments.length
                      }{" "}
                      open
                    </span>
                  ) : null
                }
              />

              {needsReplyComments.length ===
              0 ? (
                <EmptySection>
                  No open follow-ups
                </EmptySection>
              ) : (
                <div className="space-y-1.5">
                  {needsReplyComments
                    .slice(0, 3)
                    .map(
                      (comment) => (
                        <button
                          key={comment.id}
                          type="button"
                          onClick={() =>
                            focusReply(
                              comment,
                            )
                          }
                          className="flex w-full items-center justify-between gap-3 rounded-[7px] py-1 text-left hover:bg-black/[0.025]"
                        >
                          <span className="truncate text-[13px] font-[425] text-black/[0.78]">
                            Reply to u/
                            {
                              comment.username
                            }
                          </span>

                          <span className="shrink-0 text-[12px] text-black/45">
                            {
                              comment.createdAtLabel
                            }
                          </span>
                        </button>
                      ),
                    )}
                </div>
              )}
            </section>

            <section>
              <SectionHeader
                title="Activity"
                action={
                  <button
                    type="button"
                    onClick={() =>
                      setShowAllComments(
                        (current) =>
                          !current,
                      )
                    }
                    className="text-[12px] font-[425] text-black/55 hover:text-black/80"
                  >
                    {showAllComments
                      ? "Show relevant only"
                      : `View all ${displayComments.length}`}
                  </button>
                }
              />

              <div className="pt-0.5">
                {visibleActivity.length >
                0 ? (
                  visibleActivity.map(
                    (
                      comment,
                      index,
                    ) => (
                      <ActivityItem
                        key={
                          comment.id
                        }
                        comment={
                          comment
                        }
                        isLast={
                          index ===
                          visibleActivity.length -
                            1
                        }
                        ownUsername={
                          post.author
                        }
                        ownAvatarUrl={
                          post.authorAvatarUrl
                        }
                        onOpenMenu={
                          handleOpenActivityMenu
                        }
                        onReply={
                          focusReply
                        }
                      />
                    ),
                  )
                ) : (
                  <EmptySection>
                    No comments yet
                  </EmptySection>
                )}
              </div>

              
            </section>
          </div>
        </div>
      </div>

      {commentActionError ? (
        <div className="absolute inset-x-0 bottom-[104px] z-20 mx-auto w-full max-w-[732px] px-5">
          <div className="rounded-[8px] border border-[#f2c7c3] bg-[#fff7f6] px-3 py-2 text-[11.5px] text-[#9f2d24] shadow-sm">
            {commentActionError}
          </div>
        </div>
      ) : null}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-4 pb-2 pt-8">
        <div className="pointer-events-auto mx-auto w-full max-w-[732px] px-1.5">
          <form
            onSubmit={submitReply}
            className="rounded-[10px] border-[0.5px] border-black/[0.10] bg-[#fff] px-[10px] pb-[8px] pt-[7px] shadow-[0_2px_12px_rgba(0,0,0,0.055)]"
          >
            <div className="mb-1 flex items-center justify-between gap-3">
              <span className="inline-flex max-w-[260px] items-center gap-1 rounded-[5px] bg-black/[0.035] px-[6px] py-[2px] text-[11px] font-[425] text-black/50">
                <MessageCircle className="h-[11px] w-[11px]" />

                <span className="truncate">
                  {replyTarget
                    ? `Replying to u/${replyTarget.username}`
                    : normalizeSubreddit(
                        post.subreddit,
                      )}
                </span>
              </span>

              {replyTarget ? (
                <button
                  type="button"
                  onClick={() => {
                    setReplyTarget(null);
                  }}
                  className="grid h-5 w-5 place-items-center rounded-[5px] text-black/40 hover:bg-black/[0.04] hover:text-black/70"
                  aria-label="Clear reply target"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>

            <textarea
              ref={replyInputRef}
              value={replyText}
              onChange={(event) => {
                setReplyText(
                  event.target.value,
                );

                if (replyError) {
                  setReplyError("");
                }

                if (replyStatus) {
                  setReplyStatus("");
                }
              }}
              onKeyDown={(event) => {
                if (
                  event.key ===
                    "Enter" &&
                  !event.shiftKey
                ) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows={1}
              placeholder="Write a Reddit reply"
              className="block h-[30px] max-h-[120px] w-full resize-none  px-[1px] py-[3px] text-[15px] font-[425] leading-6 text-black/[0.85] outline-none placeholder:text-black/30"
            />

            <div className="flex h-7 items-center justify-between gap-3">
              <span
                className={`truncate text-[11px] font-[425] ${
                  replyError
                    ? "text-red-600"
                    : replyStatus
                      ? "text-[#4d744f]"
                      : "text-black/35"
                }`}
              >
                {replyError ||
                  replyStatus ||
                  (replyTarget
                    ? "This reply is added locally to the selected demo comment."
                    : "This comment is added locally in the demo.")}
              </span>

              <button
                type="submit"
                aria-label="Send Reddit reply"
                disabled={
                  !replyText.trim() ||
                  isSendingReply
                }
                className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[7px] bg-[#6250EE] px-2.5 text-[11.5px] font-[500] text-white transition enabled:hover:bg-[#5745dc] disabled:cursor-default disabled:bg-black/[0.05] disabled:text-black/20"
              >
                {isSendingReply ? (
                  <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                ) : (
                  <Reply className="h-[13px] w-[13px]" />
                )}
                {isSendingReply
                  ? "Sending..."
                  : "Send reply"}
              </button>
            </div>
          </form>
        </div>
      </div>

      {activityMenu &&
      activeMenuComment ? (
        <div
          className="fixed z-[1000001] w-[190px] rounded-[9px] border border-black/[0.10] bg-[#FAFAFA] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
          style={{
            top: activityMenu.top,
            right: activityMenu.right,
          }}
          onPointerDown={(event) =>
            event.stopPropagation()
          }
        >
          <button
            type="button"
            onClick={() => {
              focusReply(
                activeMenuComment,
              );
              setActivityMenu(null);
            }}
            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
          >
            <Reply className="h-[13px] w-[13px]" />
            Reply
          </button>

          <button
            type="button"
            onClick={() =>
              void copyComment(
                activeMenuComment,
              )
            }
            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
          >
            <Copy className="h-[13px] w-[13px]" />
            Copy comment
          </button>

          {(
            /^you$/i.test(
              activeMenuComment.username,
            ) ||
            activeMenuComment.username.toLowerCase() ===
              post.author.toLowerCase()
          ) ? (
            <button
              type="button"
              onClick={() =>
                void deleteCommentFromReddit(
                  activeMenuComment,
                )
              }
              disabled={
                deletingCommentId ===
                activeMenuComment.id
              }
              className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-[#b42318] hover:bg-[#fff1f0] disabled:cursor-wait disabled:opacity-50"
            >
              {deletingCommentId ===
              activeMenuComment.id ? (
                <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
              ) : (
                <Trash2 className="h-[13px] w-[13px]" />
              )}
              Delete demo comment
            </button>
          ) : null}

          <a
            href={post.permalink}
            target="_blank"
            rel="noreferrer"
            onClick={() => {
              trackAppDemoRedditComments("Demo Evidence Opened", {
                evidence_type: "reddit_post",
                location: "comment_menu",
                comment_intent: activeMenuComment.intent || undefined,
              });

              setActivityMenu(null);
            }}
            className="flex h-8 w-full items-center gap-2 rounded-[6px] px-2 text-left text-[12px] font-[425] text-black/[0.78] hover:bg-black/[0.035]"
          >
            <ExternalLink className="h-[13px] w-[13px]" />
            Open Reddit
          </a>
        </div>
      ) : null}
    </div>
  );
}

function EmptyTab({
  label,
}: {
  label: string;
}) {
  return (
    <div className="flex h-full min-h-[500px] items-center justify-center bg-[#FAFAFA]">
      <div className="text-center">
        <div className="mx-auto flex h-[42px] w-[42px] items-center justify-center rounded-[12px] border border-[#e5e6e8] bg-[#FAFAFA] text-[#85888d]">
          <File
            className="h-[18px] w-[18px]"
            strokeWidth={1.6}
          />
        </div>

        <p className="mt-[10px] text-[13px] font-[500] text-[#404247]">
          No{" "}
          {label.toLowerCase()}{" "}
          yet
        </p>
      </div>
    </div>
  );
}

function LoadingPosts() {
  return (
    <div className="flex h-full min-h-[300px] items-center justify-center">
      <div className="flex items-center gap-[8px] text-[12.5px] text-[#777a80]">
        <LoaderCircle className="h-[16px] w-[16px] animate-spin" />
        Loading Reddit posts…
      </div>
    </div>
  );
}


const DEMO_COMMENT_NOW = Date.now();

const DEMO_POST_SEEDS = [
  {
    id: "demo-post-reddit-leads",
    title: "How do you keep track of Reddit leads after the first conversation?",
    body:
      "I keep meeting potential customers in Reddit threads and DMs, but the context disappears fast.\n\nI'm curious how founders and marketers keep track of **who they talked to, what the person needed, and when to follow up** without manually copying everything into a CRM.",
    subreddit: "r/CRM",
    author: "BanticoTeam",
    score: 84,
  },
  {
    id: "demo-post-relationship-workspace",
    title: "I built a workspace for relationships that start on Reddit",
    body:
      "I've been building a workspace that connects Reddit conversations with relationship context, opportunities, and follow-ups.\n\nThe goal is not cold outreach. It's to help teams remember people they already discovered through real conversations and know what matters next.",
    subreddit: "r/SaaS",
    author: "BanticoTeam",
    score: 126,
  },
  {
    id: "demo-post-customer-discovery",
    title: "What is your biggest pain with finding customers on Reddit?",
    body:
      "For teams already using Reddit for customer discovery, what takes the most time?\n\n- Finding relevant conversations\n- Remembering who you already spoke with\n- Following up\n- Keeping context across multiple people\n\nI'm especially interested in workflows used by agencies and SaaS founders.",
    subreddit: "r/marketing",
    author: "BanticoTeam",
    score: 63,
  },
  {
    id: "demo-post-client-acquisition",
    title: "Do you use Reddit for client acquisition?",
    body:
      "I'm researching how service businesses and agencies actually use Reddit to find clients without turning communities into a lead farm.\n\nIf Reddit is part of your acquisition workflow, how do you organize the conversations that turn into real opportunities?",
    subreddit: "r/Entrepreneur",
    author: "BanticoTeam",
    score: 97,
  },
  {
    id: "demo-post-agency-workflow",
    title: "How do agencies organize social conversations that turn into leads?",
    body:
      "Agency teams often have useful conversations spread across Reddit, LinkedIn, email, and other channels.\n\nWhat happens after someone shows interest? Do you move them into a CRM immediately, keep notes somewhere else, or just rely on memory?",
    subreddit: "r/agency",
    author: "BanticoTeam",
    score: 52,
  },
  {
    id: "demo-post-reddit-community",
    title: "Anyone using a Reddit community as a real customer channel?",
    body:
      "I'm seeing more companies maintain their own subreddit or spend time answering questions in communities around their category.\n\nFor teams doing this seriously: how do you keep track of recurring users, buying signals, and follow-ups?",
    subreddit: "r/startups",
    author: "BanticoTeam",
    score: 71,
  },
  {
    id: "demo-post-social-crm",
    title: "What should a social CRM actually remember for you?",
    body:
      "Traditional CRMs are great once a lead is already structured, but social conversations are messy.\n\nIf a CRM understood Reddit conversations automatically, what context would you expect it to remember so you don't have to?",
    subreddit: "r/CRM",
    author: "BanticoTeam",
    score: 109,
  },
  {
    id: "demo-post-recruiting",
    title: "Recruiters: how do you track candidates you first meet on Reddit?",
    body:
      "There are surprisingly good technical and niche communities on Reddit where recruiters meet candidates organically.\n\nHow do you keep the conversation history, candidate context, and follow-up tasks organized after that first interaction?",
    subreddit: "r/recruiting",
    author: "BanticoTeam",
    score: 46,
  },
] as const;

const DEMO_COMMENTER_NAMES = [
  "growthoperator",
  "agencyfounder",
  "saasbuilder",
  "communitymarketer",
  "revopslead",
  "dtcoperator",
  "founder_nyc",
  "b2bgrowth",
  "recruitertech",
  "productperson",
] as const;

function createDemoPostRecord(
  seed: (typeof DEMO_POST_SEEDS)[number],
  index: number,
): PostRecord {
  const createdAtMillis =
    DEMO_COMMENT_NOW - (index * 9 + 2) * 3_600_000;

  return {
    id: seed.id,
    subreddit: seed.subreddit,
    title: seed.title,
    body: seed.body,
    author: seed.author,
    createdAtLabel:
      index === 0
        ? "2h ago"
        : index === 1
          ? "11h ago"
          : index < 4
            ? "1d ago"
            : `${index - 2}d ago`,
    score: seed.score,
    permalink:
      `https://www.reddit.com/${seed.subreddit.replace(/^r\//, "r/")}/comments/${seed.id}/`,
    createdAtMillis,
    authorAvatarUrl: getRedditFallbackAvatar(seed.author),
    preview: seed.body.replace(/\s+/g, " ").trim().slice(0, 240),
    commentCount: 0,
    potentialRelationships: 0,
    needsReplyCount: 0,
    savedRelationships: index % 3,
    status: "Monitoring",
  } as PostRecord;
}

function createDemoCommentsForPost(
  post: PostRecord,
  index: number,
): LiveCommentItem[] {
  const first = DEMO_COMMENTER_NAMES[(index * 2) % DEMO_COMMENTER_NAMES.length];
  const second =
    DEMO_COMMENTER_NAMES[(index * 2 + 1) % DEMO_COMMENTER_NAMES.length];
  const third =
    DEMO_COMMENTER_NAMES[(index * 2 + 3) % DEMO_COMMENTER_NAMES.length];

  const comments: LiveCommentItem[] = [
    {
      id: `${post.id}-comment-1`,
      postId: post.id,
      username: first,
      avatarUrl: getRedditFallbackAvatar(first),
      body:
        index % 2 === 0
          ? "This is exactly the problem we have. I would use something that remembered who we already talked to and surfaced the next follow-up."
          : "Interested in this. We currently keep Reddit prospects in a spreadsheet and it gets messy very quickly.",
      createdAtLabel: "38m ago",
      score: 12,
      intent: "Interested",
      intentScore: 0.96,
      needsReply: true,
      depth: 0,
      isTopLevel: true,
    },
    {
      id: `${post.id}-comment-2`,
      postId: post.id,
      username: second,
      avatarUrl: getRedditFallbackAvatar(second),
      body:
        index % 3 === 0
          ? "Happy to beta test this with our agency. We use Reddit for client research every week."
          : "I'd be interested in testing it. The useful part for me would be seeing previous conversations before I reply again.",
      createdAtLabel: "1h ago",
      score: 9,
      intent: "Beta tester",
      intentScore: 0.97,
      needsReply: true,
      depth: 0,
      isTopLevel: true,
    },
    {
      id: `${post.id}-comment-3`,
      postId: post.id,
      username: third,
      avatarUrl: getRedditFallbackAvatar(third),
      body:
        "How would this handle people who show up in several different threads over time? That context is the part I lose most often.",
      createdAtLabel: "2h ago",
      score: 7,
      intent: "Question",
      intentScore: 0.9,
      needsReply: true,
      depth: 0,
      isTopLevel: true,
    },
    {
      id: `${post.id}-reply-1`,
      postId: post.id,
      parentId: `${post.id}-comment-3`,
      username: post.author,
      avatarUrl: post.authorAvatarUrl,
      body:
        "That's exactly the idea — keep one continuous relationship context even when the conversations happen in different threads.",
      createdAtLabel: "1h ago",
      score: 3,
      intent: "Low intent",
      intentScore: 0.2,
      needsReply: false,
      depth: 1,
      isTopLevel: false,
    },
    {
      id: `${post.id}-comment-4`,
      postId: post.id,
      username:
        DEMO_COMMENTER_NAMES[(index * 2 + 5) % DEMO_COMMENTER_NAMES.length],
      avatarUrl: getRedditFallbackAvatar(
        DEMO_COMMENTER_NAMES[(index * 2 + 5) % DEMO_COMMENTER_NAMES.length],
      ),
      body:
        "We use a normal CRM but the manual copy/paste kills adoption. The conversation context is more useful than another contact row.",
      createdAtLabel: "3h ago",
      score: 5,
      intent: "Research feedback",
      intentScore: 0.86,
      needsReply: true,
      depth: 0,
      isTopLevel: true,
    },
    {
      id: `${post.id}-comment-5`,
      postId: post.id,
      username: "randomobserver",
      avatarUrl: getRedditFallbackAvatar("randomobserver"),
      body: "Interesting idea. Following the discussion.",
      createdAtLabel: "4h ago",
      score: 2,
      intent: "Low intent",
      intentScore: 0.42,
      needsReply: false,
      depth: 0,
      isTopLevel: true,
    },
  ];

  return enrichCommentsWithReplyState(comments, post.author);
}

function buildDemoCommentData() {
  const posts = DEMO_POST_SEEDS.map(createDemoPostRecord);
  const commentsByPost = Object.fromEntries(
    posts.map((post, index) => [
      post.id,
      createDemoCommentsForPost(post, index),
    ]),
  ) as Record<string, LiveCommentItem[]>;

  return {
    posts,
    commentsByPost,
  };
}

function DemoSupplementalTab({
  title,
  icon: Icon,
  items,
}: {
  title: string;
  icon: React.ComponentType<{
    className?: string;
    strokeWidth?: number;
  }>;
  items: Array<{
    title: string;
    meta: string;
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

export default function CommentsRecordPage() {
  const initialDemoData = useMemo(
    () => buildDemoCommentData(),
    [],
  );
  const commentsViewedRef = useRef(false);
  const viewedPostIdsRef = useRef<Set<string>>(new Set());

  const [
    activeTab,
    setActiveTab,
  ] =
    useState<MainTab>(
      "comments",
    );

  const [
    currentUserId,
  ] =
    useState<
      string | null
    >("demo-user");

  const [
    workspaceReady,
  ] = useState(true);

  const [
    authReady,
  ] = useState(true);

  const [
    basePosts,
    setBasePosts,
  ] =
    useState<PostRecord[]>(
      initialDemoData.posts,
    );

  const [
    commentsByPost,
    setCommentsByPost,
  ] =
    useState<
      Record<
        string,
        LiveCommentItem[]
      >
    >(
      initialDemoData.commentsByPost,
    );

  const [
    selectedPostId,
    setSelectedPostId,
  ] = useState(
    initialDemoData.posts[0]?.id || "",
  );

  const [
    starred,
    setStarred,
  ] = useState(false);

  const [
    filtersOpen,
    setFiltersOpen,
  ] = useState(false);

  const [
    searchQuery,
    setSearchQuery,
  ] = useState("");

  const [
    rightPanelWidth,
    setRightPanelWidth,
  ] = useState(1050);

  const [
    syncing,
    setSyncing,
  ] = useState(false);

  const [
    syncError,
    setSyncError,
  ] = useState("");

  const [
    loadError,
    setLoadError,
  ] = useState("");

  const [
    syncResult,
    setSyncResult,
  ] =
    useState<SyncResponse | null>(
      null,
    );

  const posts =
    useMemo<PostRecord[]>(
      () =>
        basePosts.map(
          (post): PostRecord => {
            const hasLoadedComments =
              Object.prototype.hasOwnProperty.call(
                commentsByPost,
                post.id,
              );

            const comments =
              commentsByPost[
                post.id
              ] || [];

            if (!hasLoadedComments) {
              return post;
            }

            const potentialUsernames =
              new Set(
                comments
                  .filter(
                    (comment) =>
                      isPotentialComment(
                        comment,
                        post.author,
                      ),
                  )
                  .map(
                    (comment) =>
                      comment.username.toLowerCase(),
                  ),
              );

            const needsReplyCount =
              comments.filter(
                (comment) =>
                  comment.needsReply,
              ).length;

            const status: PostStatus =
              post.status ===
              "Draft"
                ? "Draft"
                : needsReplyCount >
                    0
                  ? "Monitoring"
                  : "Resolved";

            return {
              ...post,
              commentCount:
                comments.length,
              potentialRelationships:
                potentialUsernames.size,
              needsReplyCount,
              status,
            };
          },
        ),
      [
        basePosts,
        commentsByPost,
      ],
    );

  useEffect(() => {
    if (
      posts.length === 0
    ) {
      setSelectedPostId(
        "",
      );
      return;
    }

    const stillExists =
      posts.some(
        (post) =>
          post.id ===
          selectedPostId,
      );

    if (!stillExists) {
      setSelectedPostId(
        posts[0].id,
      );
    }
  }, [
    posts,
    selectedPostId,
  ]);

  const selectedPost =
    posts.find(
      (post) =>
        post.id ===
        selectedPostId,
    ) ||
    posts[0] ||
    null;

  const selectedComments =
    useMemo(
      () =>
        selectedPost
          ? commentsByPost[
              selectedPost.id
            ] || []
          : [],
      [
        commentsByPost,
        selectedPost,
      ],
    );

  useEffect(() => {
    if (commentsViewedRef.current) return;
    commentsViewedRef.current = true;

    trackAppDemoRedditComments("Demo Reddit Comments Viewed", {
      post_count: posts.length,
      selected_comment_count: selectedComments.length,
      has_selected_post: Boolean(selectedPost),
    });
  }, [
    posts.length,
    selectedComments.length,
    selectedPost,
  ]);

  useEffect(() => {
    if (!selectedPost || viewedPostIdsRef.current.has(selectedPost.id)) return;

    viewedPostIdsRef.current.add(selectedPost.id);

    trackAppDemoRedditComments("Demo Reddit Post Viewed", {
      comment_count: selectedPost.commentCount,
      potential_relationship_count: selectedPost.potentialRelationships,
      needs_reply_count: selectedPost.needsReplyCount,
      status: selectedPost.status,
    });
  }, [selectedPost]);

  const filteredPosts =
    useMemo(() => {
      const query =
        searchQuery
          .trim()
          .toLowerCase();

      if (!query) {
        return posts;
      }

      return posts.filter(
        (post) =>
          [
            post.title,
            post.preview,
            post.subreddit,
            post.author,
          ]
            .join(" ")
            .toLowerCase()
            .includes(query),
      );
    }, [
      posts,
      searchQuery,
    ]);

  const synchronizeComments =
    useCallback(
      async () => {
        setSyncing(true);
        setSyncError("");
        setSyncResult(null);

        await new Promise((resolve) =>
          window.setTimeout(resolve, 320),
        );

        const refreshed =
          buildDemoCommentData();

        setBasePosts(
          refreshed.posts,
        );
        setCommentsByPost(
          refreshed.commentsByPost,
        );

        if (
          !refreshed.posts.some(
            (post) =>
              post.id ===
              selectedPostId,
          )
        ) {
          setSelectedPostId(
            refreshed.posts[0]?.id ||
              "",
          );
        }

        const postsSynced =
          refreshed.posts.length;
        const commentsSynced =
          Object.values(
            refreshed.commentsByPost,
          ).reduce(
            (total, comments) =>
              total + comments.length,
            0,
          );

        setSyncResult({
          postsSynced,
          commentsSynced,
        });

        trackAppDemoRedditComments("Demo Reddit Comments Synced", {
          posts_synced: postsSynced,
          comments_synced: commentsSynced,
        });

        setSyncing(false);
      },
      [
        selectedPostId,
      ],
    );

  const handleRightPanelResize =
    (
      event:
        React.PointerEvent<HTMLDivElement>,
    ) => {
      event.preventDefault();

      const startX =
        event.clientX;

      const startWidth =
        rightPanelWidth;

      const availableWidth =
        event.currentTarget
          .parentElement
          ?.getBoundingClientRect()
          .width ??
        window.innerWidth;

      const handlePointerMove =
        (
          moveEvent:
            PointerEvent,
        ) => {
          const minimumWidth =
            320;

          const maximumWidth =
            Math.max(
              minimumWidth,
              Math.min(
                1220,
                availableWidth -
                  320,
              ),
            );

          const nextWidth =
            startWidth +
            (
              startX -
              moveEvent.clientX
            );

          setRightPanelWidth(
            Math.min(
              maximumWidth,
              Math.max(
                minimumWidth,
                nextWidth,
              ),
            ),
          );
        };

      const stopResizing =
        () => {
          document.body.style.cursor =
            "";

          document.body.style.userSelect =
            "";

          window.removeEventListener(
            "pointermove",
            handlePointerMove,
          );

          window.removeEventListener(
            "pointerup",
            stopResizing,
          );

          window.removeEventListener(
            "pointercancel",
            stopResizing,
          );
        };

      document.body.style.cursor =
        "col-resize";

      document.body.style.userSelect =
        "none";

      window.addEventListener(
        "pointermove",
        handlePointerMove,
      );

      window.addEventListener(
        "pointerup",
        stopResizing,
      );

      window.addEventListener(
        "pointercancel",
        stopResizing,
      );
    };

  const pageTitle =
    selectedPost?.title ||
    "Reddit comments";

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
              <MessageCircle
                className="h-[12px] w-[12px]"
                strokeWidth={2}
              />
            </div>

            <span className="font-[500] text-[#55585d]">
              Comments
            </span>

            <span className="text-[#a0a2a6]">
              /
            </span>

            <span className="max-w-[520px] truncate font-[600] text-[#2c2e32]">
              {pageTitle}
            </span>

            {selectedPost ? (
              <button
                type="button"
                aria-label="Favorite post"
                onClick={() => {
                  const nextStarred = !starred;
                  setStarred(nextStarred);

                  trackAppDemoRedditComments("Demo Reddit Post Favorite Changed", {
                    action: nextStarred ? "favorited" : "unfavorited",
                    status: selectedPost.status,
                    comment_count: selectedPost.commentCount,
                  });
                }}
                className="ml-[1px] flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#8c8f94] hover:bg-black/[0.04]"
              >
                <Star
                  className={`h-[14px] w-[14px] ${
                    starred
                      ? "fill-[#f1bc3f] text-[#f1bc3f]"
                      : ""
                  }`}
                  strokeWidth={1.7}
                />
              </button>
            ) : null}
          </div>

          <IconButton label="More post actions">
            <EllipsisVertical
              className="h-[15px] w-[15px]"
              strokeWidth={1.7}
            />
          </IconButton>
        </header>

        <section className="flex h-[58px] shrink-0 items-center justify-between border-b border-[#ebebed] px-[20px]">
          {selectedPost ? (
            <>
              <div className="flex min-w-0 items-center gap-[12px]">
                <RedditProfileAvatar
                  username={
                    selectedPost.author
                  }
                  avatarUrl={
                    selectedPost.authorAvatarUrl
                  }
                />

                <div className="min-w-0">
                  <h1 className="max-w-[720px] truncate text-[17px] font-[650] tracking-[-0.015em] text-[#24262a]">
                    {
                      selectedPost.title
                    }
                  </h1>

                  <p className="truncate text-[11.5px] text-[#878a8f]">
                    {
                      selectedPost.subreddit
                    }
                    {" · "}
                    u/
                    {
                      selectedPost.author
                    }
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-[8px]">
                <HeaderButton
                  icon={
                    <Workflow
                      className="h-[15px] w-[15px]"
                      strokeWidth={1.7}
                    />
                  }
                >
                  Run workflow
                </HeaderButton>

                <a
                  href={
                    selectedPost.permalink
                  }
                  target="_blank"
                  rel="noreferrer"
                  onClick={() => {
                    trackAppDemoRedditComments("Demo Evidence Opened", {
                      evidence_type: "reddit_post",
                      location: "header",
                      status: selectedPost.status,
                    });
                  }}
                  className="inline-flex h-[36px] items-center gap-[7px] rounded-[9px] border border-[#e4e5e7] bg-[#FAFAFA] px-[12px] text-[13px] font-[500] text-[#303236] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.025]"
                >
                  <ExternalLink
                    className="h-[15px] w-[15px]"
                    strokeWidth={1.7}
                  />
                  Open Reddit
                </a>
              </div>
            </>
          ) : (
            <div className="flex w-full items-center justify-between">
              <div>
                <h1 className="text-[17px] font-[650] tracking-[-0.015em] text-[#24262a]">
                  Reddit comments
                </h1>

                <p className="text-[11.5px] text-[#878a8f]">
                  Explore realistic posts and
                  comments in this
                  demo workspace.
                </p>
              </div>

              <HeaderButton
                onClick={() =>
                  void synchronizeComments()
                }
                disabled={syncing}
                icon={
                  syncing ? (
                    <LoaderCircle
                      className="h-[15px] w-[15px] animate-spin"
                      strokeWidth={1.8}
                    />
                  ) : (
                    <RefreshCw
                      className="h-[15px] w-[15px]"
                      strokeWidth={1.8}
                    />
                  )
                }
              >
                {syncing
                  ? "Refreshing"
                  : "Refresh demo"}
              </HeaderButton>
            </div>
          )}
        </section>

        {selectedPost ? (
          <section className="flex min-h-[44px] shrink-0 items-center gap-[8px] border-b border-[#ebebed] px-[20px]">
            <span className="inline-flex h-[22px] items-center gap-[5px] px-[2px] text-[11px] font-[500] text-[#6f7277]">
              <Sparkles
                className="h-[12px] w-[12px]"
                strokeWidth={2}
              />
              {
                selectedPost.potentialRelationships
              }
              {
                " potential relationships detected"
              }
            </span>

            <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#FAFAFA] px-[7px] ring-1 ring-inset ring-black/[0.055] text-[11px] font-[500] text-[#686b70]">
              <MessageCircle
                className="h-[12px] w-[12px]"
                strokeWidth={1.7}
              />
              {
                selectedPost.commentCount
              }
              {" comments"}
            </span>

            {selectedPost.needsReplyCount >
            0 ? (
              <span className="inline-flex h-[22px] items-center gap-[5px] rounded-[6px] bg-[#fff4e5] px-[7px] text-[11px] font-[500] text-[#8a6124]">
                {
                  selectedPost.needsReplyCount
                }
                {" need replies"}
              </span>
            ) : null}
          </section>
        ) : null}

        {syncError ||
        loadError ||
        syncResult ? (
          <div
            className={`flex min-h-[36px] shrink-0 items-center justify-between border-b px-[20px] text-[11.5px] ${
              syncError ||
              loadError
                ? "border-[#f0d8d8] bg-[#fff7f7] text-[#8d3f3f]"
                : "border-[#dfeadf] bg-[#f6fbf6] text-[#4d744f]"
            }`}
          >
            <span className="truncate">
              {syncError ||
                loadError ||
                `Refreshed ${
                  syncResult?.postsSynced ??
                  0
                } posts and ${
                  syncResult?.commentsSynced ??
                  0
                } comments.`}
            </span>

            <button
              type="button"
              onClick={() => {
                setSyncError("");
                setLoadError("");
                setSyncResult(
                  null,
                );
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
            onPointerDown={
              handleRightPanelResize
            }
            role="separator"
            aria-label="Resize details panel"
            aria-orientation="vertical"
            className="group absolute bottom-0 top-0 z-30 hidden w-[9px] cursor-col-resize touch-none xl:block"
            style={{
              right:
                "calc(var(--right-panel-width) - 4px)",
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
                  onChange={(event) =>
                    setSearchQuery(
                      event.target.value,
                    )
                  }
                  placeholder="Search posts"
                  className="h-[32px] w-full rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] pl-9 pr-3 text-[12px] text-[#33353a] outline-none placeholder:text-[#a0a3a8] focus:border-[#cfd1d5]"
                />
              </div>

              <button
                type="button"
                disabled={syncing}
                onClick={() =>
                  void synchronizeComments()
                }
                className="inline-flex h-[32px] shrink-0 items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {syncing ? (
                  <LoaderCircle
                    className="h-[13px] w-[13px] animate-spin"
                    strokeWidth={1.8}
                  />
                ) : (
                  <RefreshCw
                    className="h-[13px] w-[13px]"
                    strokeWidth={1.8}
                  />
                )}

                {syncing
                  ? "Refreshing"
                  : "Refresh"}
              </button>

              <button
                type="button"
                onClick={() =>
                  setFiltersOpen(
                    (value) => !value,
                  )
                }
                className="inline-flex h-[32px] shrink-0 items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[9px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025]"
              >
                <Filter
                  className="h-[13px] w-[13px]"
                  strokeWidth={1.8}
                />
                Filters
              </button>

              {filtersOpen ? (
                <div className="absolute right-[12px] top-[39px] z-40 w-[230px] rounded-[10px] border border-[#dedfe2] bg-[#FAFAFA] p-[8px] shadow-[0_12px_35px_rgba(0,0,0,0.12)]">
                  <div className="flex items-center justify-between px-[7px] py-[4px]">
                    <span className="text-[12px] font-[600] text-[#34363b]">
                      Filter posts
                    </span>

                    <button
                      type="button"
                      onClick={() =>
                        setFiltersOpen(false)
                      }
                      className="grid h-6 w-6 place-items-center rounded-[6px] hover:bg-black/[0.04]"
                      aria-label="Close filters"
                    >
                      <X className="h-[13px] w-[13px]" />
                    </button>
                  </div>

                  {[
                    "Potential relationships",
                    "Needs reply",
                    "Subreddit",
                    "Date posted",
                  ].map((item) => (
                    <button
                      key={item}
                      type="button"
                      className="flex h-[32px] w-full items-center rounded-[7px] px-[8px] text-left text-[12px] text-[#55585d] hover:bg-[#f6f6f7]"
                    >
                      {item}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>

            <nav className="hidden min-w-0 items-end overflow-x-auto border-l border-[#ebebed] px-[10px] xl:flex">
              {MAIN_TABS.map(
                (tab) => {
                  const TabIcon =
                    tab.icon;

                  const active =
                    activeTab ===
                    tab.id;

                  const count =
                    tab.id ===
                    "posts"
                      ? posts.length
                      : tab.id ===
                          "comments"
                        ? selectedComments.length
                        : tab.count;

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => {
                        if (activeTab !== tab.id) {
                          trackAppDemoRedditComments("Demo Reddit Comments Tab Viewed", {
                            tab: tab.id,
                            has_selected_post: Boolean(selectedPost),
                            selected_comment_count: selectedComments.length,
                          });
                        }

                        setActiveTab(
                          tab.id,
                        );
                      }}
                      className={`relative flex h-[43px] shrink-0 items-center gap-[6px] px-[9px] text-[12.5px] font-[500] transition ${
                        active
                          ? "text-[#2f3135]"
                          : "text-[#777a80] hover:text-[#4a4d52]"
                      }`}
                    >
                      <TabIcon
                        className="h-[14px] w-[14px]"
                        strokeWidth={1.7}
                      />

                      {tab.label}

                      {typeof count ===
                      "number" ? (
                        <CountBadge
                          count={count}
                        />
                      ) : null}

                      {active ? (
                        <span className="absolute inset-x-[6px] bottom-0 h-px bg-black" />
                      ) : null}
                    </button>
                  );
                },
              )}
            </nav>
          </div>

          <div className="grid min-h-0 flex-1 overflow-hidden grid-cols-1 xl:grid-cols-[minmax(0,1fr)_var(--right-panel-width)]">
            <section className="min-h-0 overflow-hidden bg-[#FAFAFA]">
              <div className="flex h-full min-h-0 flex-col">
                  <div className="h-0 min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden">
                    {!authReady ||
                    !workspaceReady ? (
                      <LoadingPosts />
                    ) : !currentUserId ? (
                      <div className="flex h-full min-h-[260px] items-center justify-center px-[30px]">
                        <div className="text-center">
                          <UserRound className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                          <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                            Sign in to
                            load Reddit
                            comments
                          </p>
                        </div>
                      </div>
                    ) : filteredPosts.length ===
                      0 ? (
                      <div className="flex h-full min-h-[260px] items-center justify-center px-[30px]">
                        <div className="text-center">
                          {syncing ? (
                            <LoaderCircle className="mx-auto h-[22px] w-[22px] animate-spin text-[#a2a5aa]" />
                          ) : (
                            <MessageCircle className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                          )}

                          <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                            {syncing
                              ? "Refreshing demo comments"
                              : searchQuery
                                  .trim()
                                ? "No matching Reddit posts"
                                : "No Reddit posts found"}
                          </p>

                          {!syncing &&
                          !searchQuery.trim() ? (
                            <button
                              type="button"
                              onClick={() =>
                                void synchronizeComments()
                              }
                              className="mt-[10px] inline-flex h-[32px] items-center gap-[6px] rounded-[8px] border border-[#e4e5e7] bg-[#FAFAFA] px-[10px] text-[12px] font-[500] text-[#33353a] hover:bg-black/[0.025]"
                            >
                              <RefreshCw className="h-[13px] w-[13px]" />
                              Refresh
                              demo
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : (
                      filteredPosts.map(
                        (
                          post,
                        ) => (
                          <PostRow
                            key={
                              post.id
                            }
                            post={
                              post
                            }
                            selected={
                              selectedPost?.id ===
                              post.id
                            }
                            onSelect={() => {
                              setSelectedPostId(
                                post.id,
                              );
                            }}
                          />
                        ),
                      )
                    )}
                  </div>
                </div>
            </section>

            <aside className="hidden min-h-0 overflow-hidden border-l border-black/[0.07] !bg-[#FAFAFA] xl:block">
              {activeTab === "comments" ? (
                selectedPost ? (
                  <EmbeddedCommentsPanel
                    post={selectedPost}
                    comments={selectedComments}
                  />
                ) : (
                  <div className="flex h-full items-center justify-center px-[28px] text-center">
                    <div>
                      <MessageCircle className="mx-auto h-[22px] w-[22px] text-[#a2a5aa]" />
                      <p className="mt-[9px] text-[12.5px] font-[550] text-[#44474c]">
                        Select a Reddit post
                      </p>
                      <p className="mt-[3px] text-[11.5px] leading-[17px] text-[#92959a]">
                        Its comments and relationship signals will appear here.
                      </p>
                    </div>
                  </div>
                )
              ) : activeTab === "activity" ? (
                <DemoSupplementalTab
                  title="Activity"
                  icon={Activity}
                  items={[
                    {
                      title: `${selectedPost?.potentialRelationships ?? 0} potential relationships detected`,
                      meta: `${selectedPost?.subreddit ?? "Reddit"} · Demo analysis`,
                    },
                    {
                      title: `${selectedPost?.needsReplyCount ?? 0} comments need a reply`,
                      meta: "Follow-up signal · Demo activity",
                    },
                    {
                      title: selectedPost
                        ? `Post reached ${selectedPost.commentCount} comments`
                        : "Post activity",
                      meta: selectedPost?.createdAtLabel ?? "Demo activity",
                    },
                  ]}
                />
              ) : activeTab === "posts" ? (
                <DemoSupplementalTab
                  title="Posts"
                  icon={MessageCircle}
                  items={posts.slice(0, 6).map((post) => ({
                    title: post.title,
                    meta: `${post.subreddit} · ${post.commentCount} comments · ${post.createdAtLabel}`,
                  }))}
                />
              ) : activeTab === "notes" ? (
                <DemoSupplementalTab
                  title="Notes"
                  icon={FileText}
                  items={[
                    {
                      title: "Strongest signal: people want relationship memory, not another lead list",
                      meta: "Demo note · Added 18 minutes ago",
                    },
                    {
                      title: "Agency and SaaS commenters repeatedly mention manual CRM copy/paste",
                      meta: "Demo note · Added 42 minutes ago",
                    },
                    {
                      title: "Follow up with commenters who explicitly offered to beta test",
                      meta: "Demo note · Added 1 hour ago",
                    },
                  ]}
                />
              ) : activeTab === "tasks" ? (
                <DemoSupplementalTab
                  title="Tasks"
                  icon={Rows3}
                  items={[
                    {
                      title: "Reply to high-intent commenters",
                      meta: "Due today · Open",
                    },
                    {
                      title: "Add interested commenters to Relationships",
                      meta: "Due tomorrow · Open",
                    },
                    {
                      title: "Review recurring pain points before the next post",
                      meta: "Due in 2 days · Open",
                    },
                  ]}
                />
              ) : activeTab === "files" ? (
                <DemoSupplementalTab
                  title="Files"
                  icon={FolderOpen}
                  items={[
                    {
                      title: "reddit-comment-research.pdf",
                      meta: "PDF · 428 KB · Added today",
                    },
                    {
                      title: "buyer-signals.csv",
                      meta: "CSV · 96 KB · Added today",
                    },
                    {
                      title: "comment-insights.txt",
                      meta: "TXT · 21 KB · Added yesterday",
                    },
                  ]}
                />
              ) : (
                <EmptyTab label="Items" />
              )}
            </aside>
          </div>
        </div>
      </div>


    </main>
  );
}