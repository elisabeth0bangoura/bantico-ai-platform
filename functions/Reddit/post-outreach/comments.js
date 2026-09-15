"use strict";

const {
  cleanString,
  zernioGet,
  nowTimestamp,
} = require("./shared");

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
const POST_CONCURRENCY = 4;
const COMMENT_SYNC_MIN_AGE_MS = 30 * 1000;

function toMillis(value) {
  if (!value) return 0;

  if (typeof value?.toMillis === "function") {
    const ms = Number(value.toMillis());
    return Number.isFinite(ms) ? ms : 0;
  }

  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? ms : 0;
  }

  if (
    typeof value === "object" &&
    typeof value.seconds === "number"
  ) {
    return (
      value.seconds * 1000 +
      Math.floor(Number(value.nanoseconds || 0) / 1e6)
    );
  }

  return 0;
}

function nonNegativeNumber(value) {
  const parsed = Number(value);

  return Number.isFinite(parsed) && parsed >= 0
    ? parsed
    : 0;
}

function normalizeSubreddit(value) {
  return cleanString(value)
    .replace(/^\/?r\//i, "")
    .replace(/^\/+|\/+$/g, "");
}

function safeDocumentId(value) {
  const text = cleanString(value);
  if (!text) return "";

  return Buffer.from(text, "utf8")
    .toString("base64url")
    .slice(0, 1200);
}

function extractZernioPost(payload) {
  return (
    payload?.post ||
    payload?.data?.post ||
    payload?.data ||
    null
  );
}

function getRedditPlatform(post) {
  return Array.isArray(post?.platforms)
    ? post.platforms.find(
        (item) =>
          cleanString(item?.platform).toLowerCase() === "reddit",
      ) || null
    : null;
}

function getPagination(payload) {
  return payload?.pagination ||
    payload?.data?.pagination ||
    {};
}

function getNextCursor(payload) {
  const pagination = getPagination(payload);

  const nextCursor = cleanString(
    pagination.nextCursor ||
    pagination.cursor,
  );

  if (!nextCursor || pagination.hasMore === false) {
    return "";
  }

  return nextCursor;
}

function getComments(payload) {
  if (Array.isArray(payload?.comments)) {
    return payload.comments;
  }

  if (Array.isArray(payload?.data?.comments)) {
    return payload.data.comments;
  }

  return [];
}

function getDetailedPost(payload) {
  return payload?.post ||
    payload?.data?.post ||
    null;
}

function flattenComments(
  comments,
  parentId = "",
  depth = 0,
  output = [],
) {
  if (!Array.isArray(comments)) return output;

  for (const comment of comments) {
    if (!comment || typeof comment !== "object") continue;

    const id = cleanString(
      comment.id ||
      comment.commentId,
    );

    if (!id) continue;

    output.push({
      comment,
      id,
      parentId:
        cleanString(comment.parentId) ||
        parentId ||
        null,
      depth,
    });

    if (Array.isArray(comment.replies)) {
      flattenComments(
        comment.replies,
        id,
        depth + 1,
        output,
      );
    }
  }

  return output;
}

async function resolvePublishedPostContext({
  postDocument,
  apiKey,
}) {
  const data = postDocument.data() || {};
  const zernioPostId = cleanString(data.zernioPostId);

  if (!zernioPostId) {
    throw new Error(
      "Published Post Outreach document is missing zernioPostId.",
    );
  }

  const payload = await zernioGet(
    `/posts/${encodeURIComponent(zernioPostId)}`,
    apiKey,
  );

  const providerPost = extractZernioPost(payload);
  const redditPlatform = getRedditPlatform(providerPost);

  const accountId =
    cleanString(data.redditAccountId) ||
    cleanString(redditPlatform?.accountId);

  if (!accountId) {
    throw new Error(
      "Published Reddit post is missing redditAccountId.",
    );
  }

  const platformPostId =
    cleanString(data.redditPlatformPostId) ||
    cleanString(redditPlatform?.platformPostId);

  const redditUrl =
    cleanString(data.redditUrl) ||
    cleanString(redditPlatform?.platformPostUrl);

  const publishedAt =
    data.publishedAt ||
    redditPlatform?.publishedAt ||
    providerPost?.publishedAt ||
    null;

  const enrichment = {
    redditAccountId: accountId,
    provider: "zernio",
    engagementSyncAttemptedAt: nowTimestamp(),
  };

  if (platformPostId) {
    enrichment.redditPlatformPostId = platformPostId;
  }

  if (redditUrl) {
    enrichment.redditUrl = redditUrl;
  }

  if (publishedAt) {
    enrichment.publishedAt = publishedAt;
  }

  await postDocument.ref.set(
    enrichment,
    { merge: true },
  );

  return {
    data,
    zernioPostId,
    accountId,
    platformPostId,
    subreddit: normalizeSubreddit(data.subreddit),
  };
}

async function fetchCommentPages({
  apiKey,
  postId,
  accountId,
  subreddit,
}) {
  const allComments = [];
  const seenIds = new Set();
  const seenCursors = new Set();

  let cursor = "";
  let detailedPost = null;
  let pageCount = 0;

  while (pageCount < MAX_PAGES) {
    const query = new URLSearchParams({
      accountId,
      limit: String(PAGE_SIZE),
    });

    if (subreddit) {
      query.set("subreddit", subreddit);
    }

    if (cursor) {
      query.set("cursor", cursor);
    }

    const payload = await zernioGet(
      `/inbox/comments/${encodeURIComponent(
        postId,
      )}?${query.toString()}`,
      apiKey,
    );

    pageCount += 1;

    if (!detailedPost) {
      detailedPost = getDetailedPost(payload);
    }

    for (
      const entry of flattenComments(
        getComments(payload),
      )
    ) {
      if (seenIds.has(entry.id)) continue;

      seenIds.add(entry.id);
      allComments.push(entry);
    }

    const nextCursor = getNextCursor(payload);

    if (
      !nextCursor ||
      seenCursors.has(nextCursor)
    ) {
      break;
    }

    seenCursors.add(nextCursor);
    cursor = nextCursor;
  }

  return {
    comments: allComments,
    detailedPost,
    pagesFetched: pageCount,
  };
}

async function fetchRedditEngagement({
  apiKey,
  zernioPostId,
  platformPostId,
  accountId,
  subreddit,
}) {
  /*
   * Zernio documents that this endpoint accepts a Zernio post ID or a
   * platform-specific post ID. Prefer the Zernio ID because it is the
   * canonical id Bantico stored when scheduling, then fall back to Reddit's id.
   */
  const candidates = Array.from(
    new Set(
      [
        cleanString(zernioPostId),
        cleanString(platformPostId),
      ].filter(Boolean),
    ),
  );

  let lastError = null;

  for (const postId of candidates) {
    try {
      return {
        sourcePostId: postId,
        ...(await fetchCommentPages({
          apiKey,
          postId,
          accountId,
          subreddit,
        })),
      };
    } catch (error) {
      lastError = error;
    }
  }

  throw lastError ||
    new Error(
      "Could not fetch Reddit engagement from Zernio.",
    );
}

function mapCommentForFirestore(
  entry,
  postOutreachPostId,
) {
  const comment = entry.comment || {};
  const author =
    comment.from &&
    typeof comment.from === "object"
      ? comment.from
      : {};

  const createdTime =
    cleanString(
      comment.createdTime ||
      comment.created_time,
    );

  return {
    id: entry.id,
    postOutreachPostId,
    parentId: entry.parentId || null,
    depth: nonNegativeNumber(entry.depth),
    message: cleanString(comment.message),
    createdTime: createdTime || null,
    createdAtMs:
      createdTime
        ? toMillis(createdTime)
        : 0,
    author: {
      id: cleanString(author.id) || null,
      name: cleanString(author.name) || null,
      username:
        cleanString(author.username) || null,
      picture:
        cleanString(author.picture) || null,
      isOwner: author.isOwner === true,
      verifiedType:
        cleanString(author.verifiedType) || null,
    },
    likeCount:
      nonNegativeNumber(comment.likeCount),
    replyCount:
      nonNegativeNumber(comment.replyCount),
    platform:
      cleanString(comment.platform) ||
      "reddit",
    url: cleanString(comment.url) || null,
    canReply: comment.canReply === true,
    canDelete: comment.canDelete === true,
    canHide: comment.canHide === true,
    canLike: comment.canLike === true,
    isHidden: comment.isHidden === true,
    isLiked: comment.isLiked === true,
    syncedAt: nowTimestamp(),
  };
}

async function replaceStoredComments({
  postRef,
  postOutreachPostId,
  comments,
}) {
  const commentsRef =
    postRef.collection("Comments");

  const writer =
    postRef.firestore.bulkWriter();

  const seenIds = new Set();

  for (const entry of comments) {
    const documentId =
      safeDocumentId(entry.id);

    if (!documentId) continue;

    seenIds.add(documentId);

    writer.set(
      commentsRef.doc(documentId),
      mapCommentForFirestore(
        entry,
        postOutreachPostId,
      ),
      { merge: true },
    );
  }

  const existing =
    await commentsRef.get();

  for (const document of existing.docs) {
    if (!seenIds.has(document.id)) {
      writer.delete(document.ref);
    }
  }

  await writer.close();
}

async function syncOnePublishedPost({
  postDocument,
  apiKey,
  force,
}) {
  const initialData =
    postDocument.data() || {};

  const postId =
    postDocument.id;

  const lastSyncedAt =
    toMillis(initialData.commentsSyncedAt);

  if (
    !force &&
    lastSyncedAt > 0 &&
    Date.now() - lastSyncedAt <
      COMMENT_SYNC_MIN_AGE_MS
  ) {
    return {
      postId,
      success: true,
      skipped: true,
      reason: "recently-synced",
    };
  }

  try {
    const context =
      await resolvePublishedPostContext({
        postDocument,
        apiKey,
      });

    const result =
      await fetchRedditEngagement({
        apiKey,
        zernioPostId:
          context.zernioPostId,
        platformPostId:
          context.platformPostId,
        accountId:
          context.accountId,
        subreddit:
          context.subreddit,
      });

    await replaceStoredComments({
      postRef: postDocument.ref,
      postOutreachPostId: postId,
      comments: result.comments,
    });

    const detailedPost =
      result.detailedPost || {};

    const commentCount =
      nonNegativeNumber(
        detailedPost.numComments ??
        detailedPost.num_comments ??
        result.comments.length,
      );

    const score =
      nonNegativeNumber(
        detailedPost.score,
      );

    await postDocument.ref.set(
      {
        comments: commentCount,
        commentCount,
        upvotes: score,
        redditScore: score,
        metrics: {
          comments: commentCount,
          upvotes: score,
        },
        commentsFetched:
          result.comments.length,
        commentsPagesFetched:
          result.pagesFetched,
        commentsSourcePostId:
          result.sourcePostId,
        commentsSyncedAt:
          nowTimestamp(),
        engagementSyncedAt:
          nowTimestamp(),
        commentsSyncError: null,
        engagementSyncError: null,
        engagementSyncStatus: "success",
      },
      { merge: true },
    );

    return {
      postId,
      success: true,
      comments: commentCount,
      upvotes: score,
      commentsFetched:
        result.comments.length,
    };
  } catch (error) {
    const message =
      cleanString(error?.message) ||
      String(error);

    await postDocument.ref.set(
      {
        commentsSyncError:
          message.slice(0, 1000),
        engagementSyncError:
          message.slice(0, 1000),
        engagementSyncStatus: "failed",
        engagementSyncAttemptedAt:
          nowTimestamp(),
      },
      { merge: true },
    );

    return {
      postId,
      success: false,
      error: message,
    };
  }
}

async function syncPostOutreachCommentsForWorkspace({
  workspaceRef,
  apiKey,
  postId = "",
  force = false,
}) {
  if (!workspaceRef) {
    throw new Error(
      "workspaceRef is required.",
    );
  }

  if (!apiKey) {
    throw new Error(
      "Zernio API key is required.",
    );
  }

  let documents = [];

  if (postId) {
    const document =
      await workspaceRef
        .collection("PostOutreachPosts")
        .doc(postId)
        .get();

    if (
      document.exists &&
      cleanString(
        document.data()?.status,
      ).toLowerCase() === "published"
    ) {
      documents = [document];
    }
  } else {
    const snapshot =
      await workspaceRef
        .collection("PostOutreachPosts")
        .where(
          "status",
          "==",
          "published",
        )
        .get();

    documents =
      snapshot.docs;
  }

  const results = [];

  for (
    let index = 0;
    index < documents.length;
    index += POST_CONCURRENCY
  ) {
    const group =
      documents.slice(
        index,
        index + POST_CONCURRENCY,
      );

    const groupResults =
      await Promise.all(
        group.map((document) =>
          syncOnePublishedPost({
            postDocument: document,
            apiKey,
            force,
          }),
        ),
      );

    results.push(...groupResults);
  }

  return {
    success: results.every(
      (item) =>
        item.success === true ||
        item.skipped === true,
    ),
    postsFound: documents.length,
    postsSynced: results.filter(
      (item) =>
        item.success === true &&
        item.skipped !== true,
    ).length,
    postsSkipped: results.filter(
      (item) => item.skipped === true,
    ).length,
    postsFailed: results.filter(
      (item) =>
        item.success !== true &&
        item.skipped !== true,
    ).length,
    commentsFound: results.reduce(
      (total, item) =>
        total +
        nonNegativeNumber(item.comments),
      0,
    ),
    upvotesFound: results.reduce(
      (total, item) =>
        total +
        nonNegativeNumber(item.upvotes),
      0,
    ),
    results,
  };
}

module.exports = {
  syncPostOutreachCommentsForWorkspace,
};
