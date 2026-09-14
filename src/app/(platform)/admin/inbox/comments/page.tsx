"use client";

import React, {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { User } from "firebase/auth";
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
  getFunctions,
  httpsCallableFromURL,
} from "firebase/functions";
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

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";
import type {
  RedditCommentItem,
  RedditPostItem,
} from "./RedditCommentPanel";

const SYNC_REDDIT_COMMENTS_URL =
  "https://syncredditcommentsfromzernio-d75swaux4a-ew.a.run.app";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

const ORGANISATION_ID_SESSION_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_SESSION_KEY =
  "bantico.signup.workspaceId";

const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

function cleanWorkspaceId(
  value: unknown,
) {
  const raw =
    String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function persistWorkspaceContext(
  context: BanticoWorkspaceContext,
) {
  if (
    typeof window === "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_SESSION_KEY,
      context.organisationId,
    );

    window.sessionStorage.setItem(
      WORKSPACE_ID_SESSION_KEY,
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
    // Browser storage must never block the comments page.
  }
}

function readStoredWorkspaceContext():
  BanticoWorkspaceContext {
  if (
    typeof window === "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params =
      new URLSearchParams(
        window.location.search,
      );

    organisationId =
      cleanWorkspaceId(
        params.get(
          "organisationId",
        ),
      ) ||
      cleanWorkspaceId(
        params.get(
          "organizationId",
        ),
      ) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          ORGANISATION_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "banticoOrganisationId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "organisationId",
        ),
      );

    workspaceId =
      cleanWorkspaceId(
        params.get(
          "workspaceId",
        ),
      ) ||
      cleanWorkspaceId(
        params.get(
          "workSpaceId",
        ),
      ) ||
      cleanWorkspaceId(
        window.sessionStorage.getItem(
          WORKSPACE_ID_SESSION_KEY,
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "bantico:selectedWorkspaceId",
        ),
      ) ||
      cleanWorkspaceId(
        window.localStorage.getItem(
          "workspaceId",
        ),
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      const rawDraft =
        window.sessionStorage.getItem(
          SIGNUP_STORAGE_KEY,
        );

      if (rawDraft) {
        const draft =
          JSON.parse(
            rawDraft,
          ) as {
            organisationId?: unknown;
            organizationId?: unknown;
            workspaceId?: unknown;
            workSpaceId?: unknown;
          };

        organisationId =
          organisationId ||
          cleanWorkspaceId(
            draft.organisationId,
          ) ||
          cleanWorkspaceId(
            draft.organizationId,
          );

        workspaceId =
          workspaceId ||
          cleanWorkspaceId(
            draft.workspaceId,
          ) ||
          cleanWorkspaceId(
            draft.workSpaceId,
          );
      }
    }
  } catch {
    // Ignore malformed/unavailable browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceContext();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    const workspaceSnapshot =
      await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

    if (
      workspaceSnapshot.exists()
    ) {
      persistWorkspaceContext(
        stored,
      );

      return stored;
    }
  }

  const organisations =
    await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          user.uid,
        ),
        limit(5),
      ),
    );

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data() as
        Record<string, unknown>;

    const currentWorkspaceId =
      cleanWorkspaceId(
        organisationData
          .currentWorkspaceId,
      );

    if (currentWorkspaceId) {
      const currentWorkspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            currentWorkspaceId,
          ),
        );

      if (
        currentWorkspaceSnapshot.exists()
      ) {
        const context = {
          organisationId,
          workspaceId:
            currentWorkspaceId,
        };

        persistWorkspaceContext(
          context,
        );

        return context;
      }
    }

    const workspaces =
      await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            user.uid,
          ),
          limit(5),
        ),
      );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceContext(
        context,
      );

      return context;
    }
  }

  throw new Error(
    "Your Bantico Organisation/WorkSpace could not be resolved.",
  );
}

function getWorkspaceRef(
  context: BanticoWorkspaceContext,
) {
  return doc(
    db,
    "Organisation",
    context.organisationId,
    "WorkSpace",
    context.workspaceId,
  );
}

type PostStatus =
  | "Monitoring"
  | "Resolved"
  | "Draft";

type PostRecord = RedditPostItem & {
  firestoreId: string;
  zernioPostId: string;
  accountId: string;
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

type SyncResponse = {
  success?: boolean;
  postsFound?: number;
  postsSynced?: number;
  commentsSynced?: number;
  pagesFetched?: number;
  accountsQueried?: number;
  accountsFailed?: number;
  upstreamComplete?: boolean;
  failedAccounts?: Array<unknown>;
  failedPosts?: Array<{
    postId?: string;
    accountId?: string;
    subreddit?: string | null;
    error?: string;
  }>;
};

type DeleteCommentResponse = {
  success?: boolean;
  action?: string;
  accountId?: string;
  postId?: string;
  commentId?: string;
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
  {
    id: "comments",
    label: "Comments",
    icon: MessageCircle,
  },
];


function readString(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function readNumber(value: unknown) {
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value
      : 0;
  }

  if (
    typeof value === "string" &&
    value.trim()
  ) {
    const parsed = Number(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function readBoolean(value: unknown) {
  if (typeof value === "boolean") {
    return value;
  }

  const normalized =
    readString(value).toLowerCase();

  if (
    normalized === "true" ||
    normalized === "yes" ||
    normalized === "1"
  ) {
    return true;
  }

  if (
    normalized === "false" ||
    normalized === "no" ||
    normalized === "0"
  ) {
    return false;
  }

  return undefined;
}

function readNestedValue(
  value: unknown,
  paths: ReadonlyArray<
    ReadonlyArray<string>
  >,
) {
  if (
    !value ||
    typeof value !== "object"
  ) {
    return undefined;
  }

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (
        !current ||
        typeof current !== "object"
      ) {
        current = undefined;
        break;
      }

      current = (
        current as Record<
          string,
          unknown
        >
      )[key];
    }

    if (
      current !== undefined &&
      current !== null
    ) {
      return current;
    }
  }

  return undefined;
}

function readNestedString(
  value: unknown,
  paths: ReadonlyArray<
    ReadonlyArray<string>
  >,
) {
  if (
    !value ||
    typeof value !== "object"
  ) {
    return "";
  }

  for (const path of paths) {
    let current: unknown = value;

    for (const key of path) {
      if (
        !current ||
        typeof current !== "object"
      ) {
        current = undefined;
        break;
      }

      current = (
        current as Record<
          string,
          unknown
        >
      )[key];
    }

    const result =
      readString(current);

    if (result) {
      return result;
    }
  }

  return "";
}

function readNestedNumber(
  value: unknown,
  paths: ReadonlyArray<
    ReadonlyArray<string>
  >,
) {
  return readNumber(
    readNestedValue(
      value,
      paths,
    ),
  );
}

function toMillis(value: unknown) {
  if (!value) {
    return 0;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  if (typeof value === "number") {
    return value <
      10_000_000_000
      ? value * 1000
      : value;
  }

  if (typeof value === "string") {
    const numeric = Number(value);

    if (
      Number.isFinite(numeric) &&
      value.trim() !== ""
    ) {
      return numeric <
        10_000_000_000
        ? numeric * 1000
        : numeric;
    }

    const parsed =
      Date.parse(value);

    return Number.isNaN(parsed)
      ? 0
      : parsed;
  }

  if (typeof value === "object") {
    const timestamp =
      value as {
        seconds?: number;
        _seconds?: number;
        toMillis?: () => number;
        toDate?: () => Date;
      };

    if (
      typeof timestamp.toMillis ===
      "function"
    ) {
      return timestamp.toMillis();
    }

    if (
      typeof timestamp.toDate ===
      "function"
    ) {
      return timestamp
        .toDate()
        .getTime();
    }

    const seconds =
      timestamp.seconds ??
      timestamp._seconds;

    if (
      typeof seconds === "number"
    ) {
      return seconds * 1000;
    }
  }

  return 0;
}

function formatRelativeTime(
  timestamp: number,
) {
  if (!timestamp) {
    return "Not available";
  }

  const difference =
    Date.now() - timestamp;

  if (difference < 0) {
    return "Just now";
  }

  const minutes =
    Math.floor(
      difference / 60_000,
    );

  const hours =
    Math.floor(
      difference / 3_600_000,
    );

  const days =
    Math.floor(
      difference / 86_400_000,
    );

  if (minutes < 1) {
    return "Just now";
  }

  if (minutes < 60) {
    return `${minutes}m ago`;
  }

  if (hours < 24) {
    return `${hours}h ago`;
  }

  if (days < 7) {
    return `${days}d ago`;
  }

  if (days < 30) {
    return `${Math.floor(
      days / 7,
    )}w ago`;
  }

  if (days < 365) {
    return `${Math.floor(
      days / 30,
    )}mo ago`;
  }

  return `${Math.floor(
    days / 365,
  )}y ago`;
}

function normalizeSubreddit(
  value: string,
) {
  const subreddit = value
    .replace(/^\/?r\//i, "")
    .replace(/^r\//i, "")
    .trim();

  return subreddit
    ? `r/${subreddit}`
    : "Reddit";
}

function normalizeRedditUsername(
  value: string,
) {
  return value
    .replace(/^\/?u\//i, "")
    .replace(/^u\//i, "")
    .trim();
}

function normalizeAvatarUrl(
  value: string,
) {
  const cleaned = value
    .replaceAll("&amp;", "&")
    .replaceAll("\\u0026", "&")
    .trim();

  if (!cleaned) {
    return "";
  }

  if (
    cleaned.startsWith("//")
  ) {
    return `https:${cleaned}`;
  }

  if (
    /^http:\/\//i.test(cleaned)
  ) {
    return cleaned.replace(
      /^http:\/\//i,
      "https://",
    );
  }

  return cleaned;
}

function normalizeRedditPermalink(
  value: string,
  subreddit: string,
  postId: string,
) {
  const permalink =
    value.trim();

  if (
    /^https?:\/\//i.test(
      permalink,
    )
  ) {
    return permalink;
  }

  if (
    permalink.startsWith("/")
  ) {
    return `https://www.reddit.com${permalink}`;
  }

  const cleanSubreddit =
    subreddit.replace(/^r\//i, "");

  if (
    cleanSubreddit &&
    postId
  ) {
    return `https://www.reddit.com/r/${encodeURIComponent(
      cleanSubreddit,
    )}/comments/${encodeURIComponent(
      postId,
    )}/`;
  }

  return "https://www.reddit.com/";
}

function getPostBody(
  data: DocumentData,
) {
  return (
    readNestedString(data, [
      ["body"],
      ["selftext"],
      ["text"],
      ["content"],
      ["message"],
      ["post", "body"],
      ["post", "selftext"],
      ["post", "text"],
      ["post", "content"],
    ]) ||
    ""
  );
}

function getPostTitle(
  data: DocumentData,
  body: string,
) {
  const stored =
    readNestedString(data, [
      ["title"],
      ["postTitle"],
      ["post_title"],
      ["subject"],
      ["post", "title"],
      ["post", "subject"],
    ]);

  if (stored) {
    return stored;
  }

  const firstLine =
    body
      .split(/\r?\n/)
      .map((line) =>
        line.trim(),
      )
      .find(Boolean) || "";

  return (
    firstLine.slice(0, 140) ||
    "Untitled Reddit post"
  );
}

function getPostAuthor(
  data: DocumentData,
) {
  return normalizeRedditUsername(
    readNestedString(data, [
      ["author"],
      ["authorName"],
      ["author_name"],
      ["username"],
      ["userName"],
      ["user_name"],
      ["postAuthor"],
      ["post_author"],
      ["author", "name"],
      ["author", "username"],
      ["user", "name"],
      ["user", "username"],
      ["post", "author"],
      ["post", "authorName"],
      ["post", "author", "name"],
      ["post", "author", "username"],
    ]) ||
      "unknown",
  );
}

function getPostAuthorAvatar(
  data: DocumentData,
) {
  const avatar =
    readNestedString(data, [
      ["authorAvatarUrl"],
      ["authorAvatar"],
      ["author_avatar_url"],
      ["author_avatar"],
      ["avatarUrl"],
      ["avatar"],
      ["author", "avatarUrl"],
      ["author", "avatar"],
      ["author", "iconImg"],
      ["user", "avatarUrl"],
      ["user", "avatar"],
      ["post", "authorAvatarUrl"],
      ["post", "author", "avatarUrl"],
      ["post", "author", "avatar"],
    ]);

  return (
    normalizeAvatarUrl(
      avatar,
    ) || undefined
  );
}

function getPostCreatedAt(
  data: DocumentData,
) {
  return (
    toMillis(
      readNestedValue(data, [
        ["createdAt"],
        ["createdTime"],
        ["created_at"],
        ["createdUtc"],
        ["created_utc"],
        ["publishedAt"],
        ["published_at"],
        ["postedAt"],
        ["posted_at"],
        ["timestamp"],
        ["post", "createdAt"],
        ["post", "createdTime"],
        ["post", "created_utc"],
      ]),
    ) ||
    toMillis(data.syncedAt)
  );
}

function getCommentBody(
  data: DocumentData,
) {
  return (
    readNestedString(data, [
      ["body"],
      ["message"],
      ["text"],
      ["content"],
      ["comment"],
      ["commentBody"],
      ["comment_body"],
    ]) ||
    ""
  );
}

function getCommentAuthor(
  data: DocumentData,
) {
  return normalizeRedditUsername(
    readNestedString(data, [
      ["username"],
      ["from", "username"],
      ["from", "name"],
      ["author", "username"],
      ["author", "name"],
      ["user", "username"],
      ["user", "name"],
      ["authorName"],
      ["author_name"],
      ["fromName"],
      ["from_name"],
      ["author"],
      ["from"],
    ]) ||
      "unknown",
  );
}

function getCommentAvatar(
  data: DocumentData,
) {
  const avatar =
    readNestedString(data, [
      ["authorAvatarUrl"],
      ["authorAvatar"],
      ["author_avatar_url"],
      ["avatarUrl"],
      ["avatar"],
      ["author", "avatarUrl"],
      ["author", "avatar"],
      ["from", "picture"],
      ["from", "avatarUrl"],
      ["from", "avatar"],
      ["user", "avatarUrl"],
      ["user", "avatar"],
    ]);

  return (
    normalizeAvatarUrl(
      avatar,
    ) || undefined
  );
}

function getCommentCreatedAt(
  data: DocumentData,
) {
  return (
    toMillis(
      readNestedValue(data, [
        ["createdAt"],
        ["createdTime"],
        ["created_at"],
        ["createdUtc"],
        ["created_utc"],
        ["publishedAt"],
        ["published_at"],
        ["sentAt"],
        ["sent_at"],
        ["timestamp"],
      ]),
    ) ||
    toMillis(data.syncedAt)
  );
}

function getStoredPostStatus(
  data: DocumentData,
): PostStatus | undefined {
  const status =
    readNestedString(data, [
      ["status"],
      ["monitoringStatus"],
      ["monitoring_status"],
      ["relationshipStatus"],
    ]).toLowerCase();

  if (
    status === "monitoring" ||
    status === "active"
  ) {
    return "Monitoring";
  }

  if (
    status === "resolved" ||
    status === "closed"
  ) {
    return "Resolved";
  }

  if (status === "draft") {
    return "Draft";
  }

  return undefined;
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

function mapPostDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
): PostRecord {
  const data =
    snapshot.data();

  const body =
    getPostBody(data);

  const title =
    getPostTitle(
      data,
      body,
    );

  const zernioPostId =
    readNestedString(data, [
      ["zernioPostId"],
      ["id"],
      ["postId"],
      ["post_id"],
      ["post", "id"],
    ]) ||
    snapshot.id;

  const accountId =
    readNestedString(data, [
      ["zernioAccountId"],
      ["accountId"],
      ["account_id"],
      ["post", "accountId"],
    ]);

  const subreddit =
    normalizeSubreddit(
      readNestedString(data, [
        ["subreddit"],
        ["subredditName"],
        ["subreddit_name"],
        ["community"],
        ["communityName"],
        ["post", "subreddit"],
      ]),
    );

  const permalink =
    normalizeRedditPermalink(
      readNestedString(data, [
        ["permalink"],
        ["url"],
        ["postUrl"],
        ["post_url"],
        ["redditUrl"],
        ["reddit_url"],
        ["post", "permalink"],
        ["post", "url"],
      ]),
      subreddit,
      zernioPostId,
    );

  const commentCount =
    Math.max(
      readNestedNumber(data, [
        ["syncedCommentCount"],
      ]),
      readNestedNumber(data, [
        ["reportedCommentCount"],
      ]),
      readNestedNumber(data, [
        ["commentCount"],
        ["commentsCount"],
        ["numComments"],
        ["num_comments"],
        ["post", "commentCount"],
      ]),
    );

  const storedPotential =
    readNestedNumber(data, [
      ["potentialRelationships"],
      ["potentialRelationshipCount"],
      ["potentialPeople"],
      ["potential_people"],
    ]);

  const storedNeedsReply =
    readNestedNumber(data, [
      ["needsReplyCount"],
      ["needReplyCount"],
      ["unansweredCount"],
      ["unanswered_count"],
    ]);

  const storedSaved =
    readNestedNumber(data, [
      ["savedRelationships"],
      ["savedRelationshipCount"],
      ["savedPeople"],
      ["saved_people"],
    ]);

  const createdAt =
    getPostCreatedAt(data);

  return {
    id: snapshot.id,
    firestoreId:
      snapshot.id,
    zernioPostId,
    accountId,
    createdAtMillis:
      createdAt,
    subreddit,
    title,
    body,
    preview:
      body.replace(/\s+/g, " ")
        .trim()
        .slice(0, 240) ||
      title,
    author:
      getPostAuthor(data),
    authorAvatarUrl:
      getPostAuthorAvatar(data),
    createdAtLabel:
      formatRelativeTime(
        createdAt,
      ),
    score:
      readNestedNumber(data, [
        ["score"],
        ["ups"],
        ["upvotes"],
        ["likeCount"],
        ["like_count"],
        ["post", "score"],
      ]),
    permalink,
    commentCount,
    potentialRelationships:
      storedPotential,
    needsReplyCount:
      storedNeedsReply,
    savedRelationships:
      storedSaved,
    status:
      getStoredPostStatus(
        data,
      ) ||
      (commentCount > 0
        ? "Monitoring"
        : "Draft"),
  };
}

function mapCommentDocument(
  snapshot: QueryDocumentSnapshot<DocumentData>,
  post: PostRecord,
): LiveCommentItem {
  const data =
    snapshot.data();

  const body =
    getCommentBody(data);

  const username =
    getCommentAuthor(data);

  const classification =
    classifyCommentIntent(
      body,
      username,
      post.author,
    );

  const zernioCommentId =
    readNestedString(data, [
      ["zernioCommentId"],
      ["id"],
      ["commentId"],
      ["comment_id"],
    ]) ||
    snapshot.id;

  const parentId =
    readNestedString(data, [
      ["parentId"],
      ["parent_id"],
      ["parentCommentId"],
      ["parent_comment_id"],
    ]);

  return {
    id: zernioCommentId,
    postId: post.id,
    parentId:
      parentId || undefined,
    username,
    avatarUrl:
      getCommentAvatar(data),
    body,
    createdAtLabel:
      formatRelativeTime(
        getCommentCreatedAt(
          data,
        ),
      ),
    score:
      readNestedNumber(data, [
        ["score"],
        ["ups"],
        ["upvotes"],
        ["likeCount"],
        ["like_count"],
      ]),
    intent:
      classification.intent,
    intentScore:
      classification.intentScore,
    needsReply: false,
    depth:
      readNestedNumber(data, [
        ["depth"],
      ]),
    isTopLevel:
      readBoolean(
        readNestedValue(data, [
          ["isTopLevel"],
          ["is_top_level"],
        ]),
      ) ??
      !parentId,
  };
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

const PASTEL_PILL = {
  purple: "bg-[#F0E7FF] text-[#7142B7]",
  pink: "bg-[#F8E4F1] text-[#A12D71]",
  cherry: "bg-[#F9E4EA] text-[#A12A56]",
  red: "bg-[#F9E8E4] text-[#A33B2E]",
  vermilion: "bg-[#FAE9DF] text-[#A74519]",
  orange: "bg-[#F9EAD9] text-[#A25B08]",
  amber: "bg-[#F9EED7] text-[#956A05]",
  yellow: "bg-[#F8F1C7] text-[#7E7200]",
  lime: "bg-[#EAF5D5] text-[#5D7D08]",
  shamrock: "bg-[#DDF5D9] text-[#258438]",
  green: "bg-[#DDF7E7] text-[#18783A]",
  teal: "bg-[#D7F5EC] text-[#187B69]",
  mint: "bg-[#D9F7EC] text-[#1A8369]",
  turquoise: "bg-[#D8F7F5] text-[#137D82]",
  sky: "bg-[#DFF4FA] text-[#176C8A]",
  blue: "bg-[#E2F2FB] text-[#1768AE]",
  indigo: "bg-[#E5F0FB] text-[#2F65AE]",
  sapphire: "bg-[#E6EEF9] text-[#355EAD]",
  violet: "bg-[#ECE9FC] text-[#6650B8]",
  grape: "bg-[#EFEBFA] text-[#674BB0]",
  neutral: "bg-[#F1F1F3] text-[#66686C]",
} as const;

const PASTEL_PILL_BASE =
  "inline-flex h-[20px] shrink-0 items-center justify-center gap-1 rounded-[5px] px-[7px] text-[11px] font-[500] leading-none";

function CountBadge({
  count,
}: {
  count: number;
}) {
  return (
    <span className={`${PASTEL_PILL_BASE} min-w-[20px] ${PASTEL_PILL.neutral}`}>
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
          <span className={`${PASTEL_PILL_BASE} ${PASTEL_PILL.sky}`}>
            <MessageCircle className="h-[12px] w-[12px]" />
            {post.commentCount}
            {" comments"}
          </span>

          {post.potentialRelationships >
          0 ? (
            <span className={`${PASTEL_PILL_BASE} ${PASTEL_PILL.purple}`}>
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
    return PASTEL_PILL.green;
  }

  if (intent === "Beta tester") {
    return PASTEL_PILL.purple;
  }

  if (
    intent === "Research feedback"
  ) {
    return PASTEL_PILL.blue;
  }

  if (intent === "Question") {
    return PASTEL_PILL.amber;
  }

  return PASTEL_PILL.neutral;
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
              className={`${PASTEL_PILL_BASE} ${intentTone(
                comment.intent,
              )}`}
            >
              <Sparkles className="h-[10px] w-[10px]" />
              {comment.intent}
            </span>
          ) : null}

          {comment.needsReply ? (
            <span className={`${PASTEL_PILL_BASE} ${PASTEL_PILL.orange}`}>
              Needs reply
            </span>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function EmbeddedCommentsPanel({
  workspaceContext,
  post,
  comments,
}: {
  workspaceContext: BanticoWorkspaceContext;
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

  // Replies sent from this panel live in local UI state first.
  // We do NOT run a Reddit/Firestore sync after Send. The user can
  // explicitly press Sync Reddit later to refresh the backend copy.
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
    if (optimisticReplies.length === 0) {
      return comments;
    }

    const merged = [...comments];

    for (const optimisticReply of optimisticReplies) {
      // If Firestore already contains this exact reply (for example after
      // the user manually pressed Sync Reddit), do not render a duplicate.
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

    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      trackMixpanel(
        "Reddit Thread Copied",
        {
          source:
            "reddit_comments",
          platform:
            "reddit",
          commentCount:
            displayComments.length,
          potentialRelationshipCount:
            potentialComments.length,
          needsReplyCount:
            needsReplyComments.length,
        },
      );
    }
  };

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

    if (
      !post.accountId ||
      !post.zernioPostId
    ) {
      setReplyError(
        "This Reddit post is missing the IDs required to send a reply.",
      );
      return;
    }

    const targetAtSend = replyTarget;
    const optimisticId =
      `optimistic-reply-${Date.now()}-${Math.random()
        .toString(36)
        .slice(2, 8)}`;

    const optimisticReply: LiveCommentItem = {
      id: optimisticId,
      postId: post.id,
      parentId:
        targetAtSend?.id ||
        undefined,
      username: post.author,
      avatarUrl:
        post.authorAvatarUrl,
      body: cleanedReply,
      createdAtLabel: "Just now",
      score: 0,
      intent: "Low intent",
      intentScore: 0.2,
      needsReply: false,
      depth: targetAtSend
        ? ((targetAtSend as LiveCommentItem)
            .depth ?? 0) + 1
        : 0,
      isTopLevel: !targetAtSend,
    };

    const isDeadlineExceeded = (
      error: unknown,
    ) => {
      if (
        !error ||
        typeof error !== "object"
      ) {
        return false;
      }

      const candidate = error as {
        code?: unknown;
        message?: unknown;
      };

      const code =
        typeof candidate.code === "string"
          ? candidate.code.toLowerCase()
          : "";

      const message =
        typeof candidate.message === "string"
          ? candidate.message.toLowerCase()
          : "";

      return (
        code.includes(
          "deadline-exceeded",
        ) ||
        message.includes(
          "deadline-exceeded",
        )
      );
    };

    // Optimistic UI: render the reply immediately in the exact thread
    // location before waiting for Reddit. Nothing is refetched here.
    setOptimisticReplies(
      (current) => [
        ...current,
        optimisticReply,
      ],
    );
    setReplyText("");
    setReplyTarget(null);
    setReplyError("");
    setReplyStatus("Reply added.");
    setIsSendingReply(true);

    try {
      const functions =
        getFunctions(
          auth.app,
          "europe-west1",
        );

      const sendReply =
        httpsCallableFromURL<
          {
            action: "reply_comment";
            organisationId: string;
            workspaceId: string;
            accountId: string;
            postId: string;
            commentId?: string;
            message: string;
            subreddit?: string;
          },
          {
            success?: boolean;
            action?: string;
            accountId?: string;
            postId?: string;
            commentId?: string | null;
          }
        >(
          functions,
          SYNC_REDDIT_COMMENTS_URL,
          {
            timeout: 15_000,
          },
        );

      const result =
        await sendReply({
          action:
            "reply_comment",
          organisationId:
            workspaceContext
              .organisationId,
          workspaceId:
            workspaceContext
              .workspaceId,
          accountId:
            post.accountId,
          postId:
            post.zernioPostId,
          commentId:
            targetAtSend?.id ||
            undefined,
          message:
            cleanedReply,
          subreddit:
            post.subreddit ||
            undefined,
        });

      if (
        result.data?.success === false
      ) {
        throw new Error(
          "Reddit did not confirm the reply.",
        );
      }

      const currentUser =
        auth.currentUser;

      if (currentUser) {
        identifyMixpanelUser(
          currentUser.uid,
        );

        trackMixpanel(
          "Comment Sent",
          {
            source:
              "reddit_comments",
            platform:
              "reddit",
            replyType:
              targetAtSend
                ? "reply"
                : "top_level",
            messageLength:
              cleanedReply.length,
            targetIntent:
              targetAtSend?.intent ||
              "none",
            targetNeededReply:
              Boolean(
                targetAtSend?.needsReply,
              ),
          },
        );
      }

      // IMPORTANT: Do not call synchronizeComments here.
      // The local reply stays exactly where it was inserted. The user
      // can press Sync Reddit later when they want a backend refresh.
      setReplyStatus("Reply sent.");
    } catch (error) {
      console.error(
        "Reddit comment reply could not be confirmed immediately",
        error,
      );

      if (isDeadlineExceeded(error)) {
        // A timeout is not a confirmed failure. Keep the optimistic reply
        // visible and let the next manual Sync Reddit reconcile the thread.
        setReplyError("");
        setReplyStatus(
          "Reply submitted. Use Sync Reddit later to refresh.",
        );
      } else {
        // A real send failure should not leave a fake local reply behind.
        setOptimisticReplies(
          (current) =>
            current.filter(
              (comment) =>
                comment.id !==
                optimisticId,
            ),
        );
        setReplyError(
          error instanceof Error
            ? error.message
            : "Could not send this Reddit reply.",
        );
        setReplyStatus("");
        // Restore the draft so the user can retry without retyping.
        setReplyText(cleanedReply);
        setReplyTarget(targetAtSend);
      }
    } finally {
      setIsSendingReply(false);
    }
  };

  const copyComment = async (
    comment: RedditCommentItem,
  ) => {
    await navigator.clipboard.writeText(
      comment.body,
    );

    const currentUser =
      auth.currentUser;

    if (currentUser) {
      identifyMixpanelUser(
        currentUser.uid,
      );

      const isOwnComment =
        /^you$/i.test(
          comment.username,
        ) ||
        comment.username.toLowerCase() ===
          post.author.toLowerCase();

      trackMixpanel(
        "Reddit Comment Copied",
        {
          source:
            "reddit_comments",
          platform:
            "reddit",
          isOwnComment,
          intent:
            comment.intent ||
            "none",
          needsReply:
            Boolean(
              comment.needsReply,
            ),
        },
      );
    }

    setActivityMenu(null);
  };


  const deleteCommentFromReddit = async (
    comment: RedditCommentItem,
  ) => {
    const isOwnComment =
      /^you$/i.test(
        comment.username,
      ) ||
      comment.username.toLowerCase() ===
        post.author.toLowerCase();

    if (!isOwnComment) {
      setCommentActionError(
        "You can only delete comments posted by your connected Reddit account.",
      );
      setActivityMenu(null);
      return;
    }

    if (
      !post.accountId ||
      !post.zernioPostId ||
      !comment.id
    ) {
      setCommentActionError(
        "This Reddit comment is missing the IDs required for deletion.",
      );
      setActivityMenu(null);
      return;
    }

    const confirmed = window.confirm(
      "Delete this comment from Reddit? This permanently deletes the actual Reddit comment, not only the Bantico copy.",
    );

    if (!confirmed) {
      return;
    }

    setDeletingCommentId(
      comment.id,
    );
    setCommentActionError("");
    setActivityMenu(null);

    try {
      const functions =
        getFunctions(
          auth.app,
          "europe-west1",
        );

      const deleteComment =
        httpsCallableFromURL<
          {
            action: "delete_comment";
            organisationId: string;
            workspaceId: string;
            accountId: string;
            postId: string;
            commentId: string;
          },
          DeleteCommentResponse
        >(
          functions,
          SYNC_REDDIT_COMMENTS_URL,
          {
            timeout: 120_000,
          },
        );

      const result =
        await deleteComment({
          action:
            "delete_comment",
          organisationId:
            workspaceContext
              .organisationId,
          workspaceId:
            workspaceContext
              .workspaceId,
          accountId:
            post.accountId,
          postId:
            post.zernioPostId,
          commentId:
            comment.id,
        });

      if (
        result.data?.success === false
      ) {
        throw new Error(
          "Reddit did not confirm the comment deletion.",
        );
      }

      const currentUser =
        auth.currentUser;

      if (currentUser) {
        identifyMixpanelUser(
          currentUser.uid,
        );

        trackMixpanel(
          "Reddit Comment Deleted",
          {
            source:
              "reddit_comments",
            platform:
              "reddit",
            wasReply:
              Boolean(
                comment.parentId,
              ),
          },
        );
      }

      if (
        replyTarget?.id ===
        comment.id
      ) {
        setReplyTarget(null);
        setReplyText("");
      }
    } catch (error) {
      console.error(
        "Reddit comment could not be deleted",
        error,
      );

      setCommentActionError(
        error instanceof Error
          ? error.message
          : "Could not delete this comment from Reddit.",
      );
    } finally {
      setDeletingCommentId("");
    }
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
                            className={`${PASTEL_PILL_BASE} ${intentTone(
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
              <span className={`${PASTEL_PILL_BASE} max-w-[260px] ${PASTEL_PILL.indigo}`}>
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
                    ? "This reply will be posted directly to the selected Reddit comment."
                    : "This comment will be posted directly to Reddit.")}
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
              Delete from Reddit
            </button>
          ) : null}

          <a
            href={post.permalink}
            target="_blank"
            rel="noreferrer"
            onClick={() =>
              setActivityMenu(null)
            }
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

export default function CommentsRecordPage() {
  const [
    activeTab,
    setActiveTab,
  ] =
    useState<MainTab>(
      "comments",
    );

  const [
    currentUserId,
    setCurrentUserId,
  ] =
    useState<
      string | null
    >(null);

  const [
    workspaceContext,
    setWorkspaceContext,
  ] =
    useState<
      BanticoWorkspaceContext | null
    >(null);

  const [
    workspaceReady,
    setWorkspaceReady,
  ] = useState(false);

  const [
    authReady,
    setAuthReady,
  ] = useState(false);

  const [
    basePosts,
    setBasePosts,
  ] =
    useState<PostRecord[]>(
      [],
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
    >({});

  const [
    selectedPostId,
    setSelectedPostId,
  ] = useState("");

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

  const autoSyncedUidRef =
    useRef<string | null>(
      null,
    );

  const commentsViewedRef =
    useRef(false);

  useEffect(() => {
    return auth.onAuthStateChanged(
      (user) => {
        setCurrentUserId(
          user?.uid ?? null,
        );

        setWorkspaceContext(
          null,
        );

        setWorkspaceReady(
          false,
        );

        if (!user) {
          setAuthReady(true);
          setWorkspaceReady(true);

          setBasePosts([]);
          setCommentsByPost(
            {},
          );
          setSelectedPostId(
            "",
          );

          return;
        }

        setAuthReady(true);
        setLoadError("");

        void resolveWorkspaceContext(
          user,
        )
          .then((context) => {
            setWorkspaceContext(
              context,
            );

            setWorkspaceReady(
              true,
            );
          })
          .catch((error) => {
            setWorkspaceContext(
              null,
            );

            setWorkspaceReady(
              true,
            );

            setLoadError(
              error instanceof Error
                ? error.message
                : "Could not resolve the Bantico workspace.",
            );
          });
      },
    );
  }, []);

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext
    ) {
      return;
    }

    setLoadError("");

    const postsReference =
      collection(
        getWorkspaceRef(
          workspaceContext,
        ),
        "redditInboxCommentPosts",
      );

    return onSnapshot(
      postsReference,
      (snapshot) => {
        const nextPosts =
          snapshot.docs
            .map(
              mapPostDocument,
            )
            .sort(
              (first, second) =>
                second.createdAtMillis -
                first.createdAtMillis,
            );

        setBasePosts(
          nextPosts,
        );

        if (
          !commentsViewedRef.current
        ) {
          commentsViewedRef.current =
            true;

          identifyMixpanelUser(
            currentUserId,
          );

          trackMixpanel(
            "Reddit Comments Viewed",
            {
              source:
                "reddit_comments",
              platform:
                "reddit",
              postCount:
                nextPosts.length,
            },
          );
        }
      },
      (error) => {
        console.error(
          "Reddit comment posts could not be loaded",
          error,
        );

        setLoadError(
          error.message ||
            "Could not load Reddit posts from Firestore.",
        );
      },
    );
  }, [
    currentUserId,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const postIdsKey =
    useMemo(
      () =>
        basePosts
          .map(
            (post) =>
              post.firestoreId,
          )
          .sort()
          .join("|"),
      [basePosts],
    );

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext ||
      basePosts.length === 0
    ) {
      setCommentsByPost(
        {},
      );
      return;
    }

    const unsubscribes =
      basePosts.map(
        (post) => {
          const commentsReference =
            collection(
              getWorkspaceRef(
                workspaceContext,
              ),
              "redditInboxCommentPosts",
              post.firestoreId,
              "comments",
            );

          return onSnapshot(
            commentsReference,
            (snapshot) => {
              const mapped =
                snapshot.docs.map(
                  (commentSnapshot) =>
                    mapCommentDocument(
                      commentSnapshot,
                      post,
                    ),
                );

              const enriched =
                enrichCommentsWithReplyState(
                  mapped,
                  post.author,
                );

              setCommentsByPost(
                (current) => ({
                  ...current,
                  [post.id]:
                    enriched,
                }),
              );
            },
            (error) => {
              console.error(
                `Comments could not be loaded for ${post.title}`,
                error,
              );
            },
          );
        },
      );

    return () => {
      unsubscribes.forEach(
        (unsubscribe) =>
          unsubscribe(),
      );
    };
    // postIdsKey intentionally tracks only collection membership.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentUserId,
    postIdsKey,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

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

  const openPost =
    useCallback(
      (
        post: PostRecord,
      ) => {
        if (
          post.id ===
          selectedPostId
        ) {
          return;
        }

        const currentUser =
          auth.currentUser;

        if (currentUser) {
          identifyMixpanelUser(
            currentUser.uid,
          );

          trackMixpanel(
            "Reddit Post Opened",
            {
              source:
                "reddit_comments",
              platform:
                "reddit",
              status:
                post.status,
              commentCount:
                post.commentCount,
              potentialRelationshipCount:
                post.potentialRelationships,
              needsReplyCount:
                post.needsReplyCount,
            },
          );
        }

        setSelectedPostId(
          post.id,
        );
      },
      [
        selectedPostId,
      ],
    );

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
      async (
        syncMethod:
          | "manual"
          | "automatic" =
          "manual",
      ) => {
        const user =
          auth.currentUser;

        if (!user) {
          setSyncError(
            "You must be signed in before Reddit comments can be synchronized.",
          );
          return;
        }

        if (!workspaceContext) {
          setSyncError(
            "Bantico workspace is still loading.",
          );
          return;
        }

        setSyncing(true);
        setSyncError("");
        setSyncResult(null);

        try {
          const functions =
            getFunctions(
              auth.app,
              "europe-west1",
            );

          const synchronize =
            httpsCallableFromURL<
              {
                organisationId: string;
                workspaceId: string;
                accountId?: string;
              },
              SyncResponse
            >(
              functions,
              SYNC_REDDIT_COMMENTS_URL,
              {
                timeout:
                  900_000,
              },
            );

          const result =
            await synchronize(
              {
                organisationId:
                  workspaceContext
                    .organisationId,
                workspaceId:
                  workspaceContext
                    .workspaceId,
              },
            );

          setSyncResult(
            result.data,
          );

          identifyMixpanelUser(
            user.uid,
          );

          trackMixpanel(
            "Reddit Comments Synced",
            {
              source:
                "reddit_comments",
              platform:
                "reddit",
              syncMethod,
              postsFound:
                result.data.postsFound ??
                0,
              postsSynced:
                result.data.postsSynced ??
                0,
              commentsSynced:
                result.data.commentsSynced ??
                0,
              accountsQueried:
                result.data.accountsQueried ??
                0,
              accountsFailed:
                result.data.accountsFailed ??
                0,
            },
          );
        } catch (error) {
          console.error(
            "Reddit comments could not be synchronized",
            error,
          );

          const message =
            error instanceof Error
              ? error.message
              : "Could not synchronize Reddit comments.";

          setSyncError(
            message,
          );
        } finally {
          setSyncing(false);
        }
      },
      [
        workspaceContext,
      ],
    );

  useEffect(() => {
    if (
      !currentUserId ||
      !workspaceContext
    ) {
      return;
    }

    const syncKey =
      `${currentUserId}:${workspaceContext.organisationId}:${workspaceContext.workspaceId}`;

    if (
      autoSyncedUidRef.current ===
      syncKey
    ) {
      return;
    }

    autoSyncedUidRef.current =
      syncKey;

    void synchronizeComments(
      "automatic",
    );
  }, [
    currentUserId,
    synchronizeComments,
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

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
                onClick={() =>
                  setStarred(
                    (value) =>
                      !value,
                  )
                }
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
                  Synchronize posts and
                  comments from your
                  connected Reddit
                  account.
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
                  ? "Synchronizing"
                  : "Sync Reddit"}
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

            <span className={`${PASTEL_PILL_BASE} ${PASTEL_PILL.sky}`}>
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
              <span className={`${PASTEL_PILL_BASE} ${PASTEL_PILL.orange}`}>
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
                `Synced ${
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
                  ? "Syncing"
                  : "Sync"}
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
                      onClick={() =>
                        setActiveTab(
                          tab.id,
                        )
                      }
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
                              ? "Synchronizing Reddit comments"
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
                              Sync
                              Reddit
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
                              openPost(
                                post,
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
              {activeTab ===
              "comments" ? (
                selectedPost &&
                workspaceContext ? (
                  <EmbeddedCommentsPanel
                    workspaceContext={
                      workspaceContext
                    }
                    post={selectedPost}
                    comments={selectedComments}
                  />
                ) : selectedPost ? (
                  <div className="flex h-full items-center justify-center text-[12.5px] text-[#777a80]">
                    <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
                    Loading workspace…
                  </div>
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
              ) : (
                <EmptyTab
                  label={
                    MAIN_TABS.find(
                      (
                        tab,
                      ) =>
                        tab.id ===
                        activeTab,
                    )?.label ||
                    "Items"
                  }
                />
              )}
            </aside>
          </div>
        </div>
      </div>


    </main>
  );
}