"use strict";

const { createHash } = require("node:crypto");

const {
  getApps,
  initializeApp,
} = require("firebase-admin/app");

const {
  FieldValue,
  getFirestore,
} = require("firebase-admin/firestore");

const {
  defineSecret,
} = require("firebase-functions/params");

const {
  logger,
} = require("firebase-functions");

const {
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY = defineSecret(
  "ZERNIO_API_KEY"
);

const ZERNIO_API_BASE_URL =
  "https://zernio.com/api/v1";

const PAGE_SIZE = 100;
const MAX_ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 30000;
const POST_CONCURRENCY = 4;
const REPLY_CONCURRENCY = 4;

function sleep(milliseconds) {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

function createDocumentId(...parts) {
  return createHash("sha256")
    .update(
      parts
        .map((part) => String(part))
        .join(":")
    )
    .digest("hex");
}

function getRetryDelayMs(
  response,
  attempt
) {
  const retryAfter =
    response.headers.get("retry-after");

  if (retryAfter) {
    const seconds = Number(retryAfter);

    if (Number.isFinite(seconds)) {
      return Math.max(
        seconds * 1000,
        1000
      );
    }

    const retryAt =
      Date.parse(retryAfter);

    if (Number.isFinite(retryAt)) {
      return Math.max(
        retryAt - Date.now(),
        1000
      );
    }
  }

  return 1000 * 2 ** (attempt - 1);
}

function isRetryableNetworkError(
  error
) {
  if (!error) {
    return false;
  }

  if (error.name === "AbortError") {
    return true;
  }

  if (error instanceof TypeError) {
    return true;
  }

  const message =
    getErrorMessage(error)
      .toLowerCase();

  return (
    message.includes("fetch failed") ||
    message.includes("network") ||
    message.includes("socket") ||
    message.includes("timeout")
  );
}

async function zernioGet(
  path,
  apiKey,
  attempt = 1
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "GET",

        headers: {
          Authorization:
            `Bearer ${apiKey}`,

          Accept:
            "application/json",
        },

        signal:
          controller.signal,
      }
    );

    const rawBody =
      await response.text();

    let body = null;

    if (rawBody) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = rawBody;
      }
    }

    if (!response.ok) {
      const retryable =
        response.status === 429 ||
        response.status >= 500;

      if (
        retryable &&
        attempt < MAX_ATTEMPTS
      ) {
        const delayMs =
          getRetryDelayMs(
            response,
            attempt
          );

        logger.warn(
          "Retrying Zernio API request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioGet(
          path,
          apiKey,
          attempt + 1
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      throw new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
    }

    return body || {};
  } catch (error) {
    if (
      isRetryableNetworkError(
        error
      ) &&
      attempt < MAX_ATTEMPTS
    ) {
      const delayMs =
        1000 *
        2 ** (attempt - 1);

      logger.warn(
        "Retrying Zernio API network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(error),
        }
      );

      await sleep(delayMs);

      return zernioGet(
        path,
        apiKey,
        attempt + 1
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function getNextCursor(response) {
  const pagination =
    response &&
    typeof response === "object"
      ? response.pagination
      : undefined;

  if (
    !pagination ||
    pagination.hasMore !== true
  ) {
    return undefined;
  }

  const nextCursor =
    pagination.nextCursor ||
    pagination.cursor;

  return (
    typeof nextCursor === "string" &&
    nextCursor.length > 0
  )
    ? nextCursor
    : undefined;
}

async function fetchAllRedditCommentPosts(
  apiKey,
  accountId
) {
  const posts = [];

  const seenPostKeys =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;

  do {
    pageNumber += 1;

    const query =
      new URLSearchParams({
        platform: "reddit",
        minComments: "1",
        sortBy: "date",
        sortOrder: "desc",
        limit:
          String(PAGE_SIZE),
      });

    if (accountId) {
      query.set(
        "accountId",
        accountId
      );
    }

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const response =
      await zernioGet(
        `/inbox/comments?${query.toString()}`,
        apiKey
      );

    const pagePosts =
      Array.isArray(
        response.data
      )
        ? response.data
        : [];

    for (
      const post
      of pagePosts
    ) {
      if (
        !post ||
        post.platform !== "reddit" ||
        !post.id ||
        !post.accountId
      ) {
        continue;
      }

      const key =
        `${post.accountId}:${post.id}`;

      if (
        seenPostKeys.has(key)
      ) {
        continue;
      }

      seenPostKeys.add(key);
      posts.push(post);
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(nextCursor)
    ) {
      logger.warn(
        "Stopping repeated Zernio comment-post cursor",
        {
          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit commented-post page",
      {
        pageNumber,

        pageSize:
          pagePosts.length,

        postsFound:
          posts.length,

        hasMore:
          Boolean(cursor),

        accountsQueried:
          response.meta
            ?.accountsQueried ??
          null,

        accountsFailed:
          response.meta
            ?.accountsFailed ??
          null,
      }
    );
  } while (cursor);

  return posts;
}

function getEmbeddedReplies(comment) {
  return Array.isArray(
    comment?.replies
  )
    ? comment.replies.filter(Boolean)
    : [];
}

function normalizeComment({
  comment,
  parentId,
  depth,
}) {
  const {
    replies: ignoredReplies,
    ...commentWithoutReplies
  } = comment;

  return {
    ...commentWithoutReplies,

    parentId:
      comment.parentId ||
      parentId ||
      null,

    depth,

    isTopLevel:
      depth === 0,
  };
}

function addCommentTree({
  comments,
  parentId,
  depth,
  storedComments,
  seenCommentIds,
  replyQueue,
}) {
  for (
    const comment
    of comments
  ) {
    if (
      !comment ||
      !comment.id
    ) {
      continue;
    }

    const commentId =
      String(comment.id);

    const embeddedReplies =
      getEmbeddedReplies(comment);

    if (
      !seenCommentIds.has(
        commentId
      )
    ) {
      seenCommentIds.add(
        commentId
      );

      storedComments.push(
        normalizeComment({
          comment,
          parentId,
          depth,
        })
      );
    }

    const declaredReplyCount =
      Number(comment.replyCount) || 0;

    if (
      declaredReplyCount >
      embeddedReplies.length
    ) {
      replyQueue.push({
        commentId,
        depth:
          depth + 1,
      });
    }

    if (
      embeddedReplies.length > 0
    ) {
      addCommentTree({
        comments:
          embeddedReplies,

        parentId:
          commentId,

        depth:
          depth + 1,

        storedComments,
        seenCommentIds,
        replyQueue,
      });
    }
  }
}

async function fetchCommentPages({
  apiKey,
  post,
  commentId,
}) {
  const comments = [];

  const seenCommentIds =
    new Set();

  const seenCursors =
    new Set();

  let cursor;
  let pageNumber = 0;
  let detailedPost = null;
  let meta = null;

  do {
    pageNumber += 1;

    const query =
      new URLSearchParams({
        accountId:
          String(post.accountId),

        limit:
          String(PAGE_SIZE),
      });

    if (post.subreddit) {
      query.set(
        "subreddit",
        String(post.subreddit)
      );
    }

    if (commentId) {
      query.set(
        "commentId",
        String(commentId)
      );
    }

    if (cursor) {
      query.set(
        "cursor",
        cursor
      );
    }

    const postId =
      encodeURIComponent(
        String(post.id)
      );

    const response =
      await zernioGet(
        `/inbox/comments/${postId}?${query.toString()}`,
        apiKey
      );

    if (
      !detailedPost &&
      response.post &&
      typeof response.post === "object"
    ) {
      detailedPost =
        response.post;
    }

    if (
      !meta &&
      response.meta &&
      typeof response.meta === "object"
    ) {
      meta =
        response.meta;
    }

    const pageComments =
      Array.isArray(
        response.comments
      )
        ? response.comments
        : [];

    for (
      const comment
      of pageComments
    ) {
      if (
        !comment ||
        !comment.id
      ) {
        continue;
      }

      const id =
        String(comment.id);

      if (
        seenCommentIds.has(id)
      ) {
        continue;
      }

      seenCommentIds.add(id);
      comments.push(comment);
    }

    const nextCursor =
      getNextCursor(response);

    if (!nextCursor) {
      cursor = undefined;
    } else if (
      seenCursors.has(nextCursor)
    ) {
      logger.warn(
        "Stopping repeated Zernio post-comment cursor",
        {
          postId:
            post.id,

          accountId:
            post.accountId,

          commentId:
            commentId || null,

          nextCursor,
        }
      );

      cursor = undefined;
    } else {
      seenCursors.add(nextCursor);
      cursor = nextCursor;
    }

    logger.info(
      "Fetched Zernio Reddit comment page",
      {
        postId:
          post.id,

        accountId:
          post.accountId,

        commentId:
          commentId || null,

        pageNumber,

        pageSize:
          pageComments.length,

        commentsFound:
          comments.length,

        hasMore:
          Boolean(cursor),
      }
    );
  } while (cursor);

  return {
    comments,
    post:
      detailedPost,
    meta,
  };
}

async function fetchCompleteRedditCommentThread(
  apiKey,
  post
) {
  const firstPageResult =
    await fetchCommentPages({
      apiKey,
      post,
    });

  const storedComments = [];
  const seenCommentIds =
    new Set();
  const fetchedReplyParents =
    new Set();
  const replyQueue = [];

  addCommentTree({
    comments:
      firstPageResult.comments,

    parentId:
      null,

    depth:
      0,

    storedComments,
    seenCommentIds,
    replyQueue,
  });

  while (
    replyQueue.length > 0
  ) {
    const batch = [];

    while (
      replyQueue.length > 0 &&
      batch.length <
        REPLY_CONCURRENCY
    ) {
      const item =
        replyQueue.shift();

      if (
        !item ||
        fetchedReplyParents.has(
          item.commentId
        )
      ) {
        continue;
      }

      fetchedReplyParents.add(
        item.commentId
      );

      batch.push(item);
    }

    if (
      batch.length === 0
    ) {
      continue;
    }

    const results =
      await Promise.allSettled(
        batch.map((item) =>
          fetchCommentPages({
            apiKey,
            post,
            commentId:
              item.commentId,
          })
        )
      );

    results.forEach(
      (
        result,
        index
      ) => {
        const parent =
          batch[index];

        if (
          result.status ===
          "rejected"
        ) {
          logger.warn(
            "Could not fetch Reddit comment replies",
            {
              postId:
                post.id,

              accountId:
                post.accountId,

              commentId:
                parent.commentId,

              error:
                getErrorMessage(
                  result.reason
                ),
            }
          );

          return;
        }

        addCommentTree({
          comments:
            result.value.comments,

          parentId:
            parent.commentId,

          depth:
            parent.depth,

          storedComments,
          seenCommentIds,
          replyQueue,
        });
      }
    );
  }

  return {
    comments:
      storedComments,

    detailedPost:
      firstPageResult.post,

    meta:
      firstPageResult.meta,
  };
}

function savePostAndComments({
  uid,
  post,
  detailedPost,
  meta,
  comments,
  bulkWriter,
}) {
  const postDocumentId =
    createDocumentId(
      post.accountId,
      post.id
    );

  const postRef = db
    .collection("users")
    .doc(uid)
    .collection(
      "redditCommentPosts"
    )
    .doc(postDocumentId);

  const mergedPost = {
    ...post,
    ...(detailedPost || {}),
  };

  bulkWriter.set(
    postRef,
    {
      ...mergedPost,

      provider:
        "zernio",

      platform:
        "reddit",

      zernioAccountId:
        String(post.accountId),

      zernioPostId:
        String(post.id),

      reportedCommentCount:
        Number(
          post.commentCount
        ) || 0,

      syncedCommentCount:
        comments.length,

      zernioMeta:
        meta || null,

      syncedAt:
        FieldValue
          .serverTimestamp(),
    },
    {
      merge: true,
    }
  );

  for (
    const comment
    of comments
  ) {
    const commentDocumentId =
      createDocumentId(
        post.accountId,
        post.id,
        comment.id
      );

    const commentRef =
      postRef
        .collection(
          "comments"
        )
        .doc(
          commentDocumentId
        );

    bulkWriter.set(
      commentRef,
      {
        ...comment,

        provider:
          "zernio",

        platform:
          "reddit",

        zernioAccountId:
          String(post.accountId),

        zernioPostId:
          String(post.id),

        zernioCommentId:
          String(comment.id),

        syncedAt:
          FieldValue
            .serverTimestamp(),
      },
      {
        merge: true,
      }
    );
  }
}

async function processCommentPost({
  uid,
  post,
  apiKey,
  bulkWriter,
}) {
  const {
    comments,
    detailedPost,
    meta,
  } =
    await fetchCompleteRedditCommentThread(
      apiKey,
      post
    );

  savePostAndComments({
    uid,
    post,
    detailedPost,
    meta,
    comments,
    bulkWriter,
  });

  return comments.length;
}

const syncRedditCommentsFromZernio =
  onCall(
    {
      region:
        "europe-west1",

      timeoutSeconds:
        900,

      memory:
        "1GiB",

      maxInstances:
        3,

      secrets: [
        ZERNIO_API_KEY,
      ],
    },

    async (request) => {
      if (!request.auth) {
        throw new HttpsError(
          "unauthenticated",

          "You must be signed in to synchronize Reddit comments."
        );
      }

      const uid =
        request.auth.uid;

      const data =
        request.data &&
        typeof request.data ===
          "object"
          ? request.data
          : {};

      const accountId =
        typeof data.accountId ===
          "string" &&
        data.accountId.trim()
          ? data.accountId.trim()
          : undefined;

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const bulkWriter =
        db.bulkWriter();

      let writerClosed =
        false;

      bulkWriter.onWriteError(
        (error) => {
          logger.error(
            "Firestore BulkWriter write failed",
            {
              documentPath:
                error
                  .documentRef
                  .path,

              code:
                error.code,

              message:
                error.message,

              failedAttempts:
                error
                  .failedAttempts,
            }
          );

          return (
            error
              .failedAttempts <
            3
          );
        }
      );

      try {
        const posts =
          await fetchAllRedditCommentPosts(
            apiKey,
            accountId
          );

        let commentsSynced =
          0;

        const failedPosts = [];

        for (
          let index = 0;
          index <
          posts.length;
          index +=
            POST_CONCURRENCY
        ) {
          const group =
            posts.slice(
              index,

              index +
                POST_CONCURRENCY
            );

          const results =
            await Promise.allSettled(
              group.map((post) =>
                processCommentPost({
                  uid,
                  post,
                  apiKey,
                  bulkWriter,
                })
              )
            );

          results.forEach(
            (
              result,
              resultIndex
            ) => {
              const post =
                group[
                  resultIndex
                ];

              if (
                result.status ===
                "fulfilled"
              ) {
                commentsSynced +=
                  result.value;

                return;
              }

              const failure = {
                postId:
                  String(post.id),

                accountId:
                  String(
                    post.accountId
                  ),

                subreddit:
                  post.subreddit ||
                  null,

                error:
                  getErrorMessage(
                    result.reason
                  ),
              };

              failedPosts.push(
                failure
              );

              logger.error(
                "Failed to synchronize Reddit comments for post",
                failure
              );
            }
          );
        }

        const syncRef = db
          .collection("users")
          .doc(uid)
          .collection(
            "integrationSyncs"
          )
          .doc(
            "zernioRedditComments"
          );

        bulkWriter.set(
          syncRef,
          {
            provider:
              "zernio",

            platform:
              "reddit",

            requestedAccountId:
              accountId ||
              null,

            postsFound:
              posts.length,

            postsSynced:
              posts.length -
              failedPosts.length,

            commentsSynced,

            failedPosts:
              failedPosts
                .slice(0, 100),

            status:
              failedPosts.length === 0
                ? "completed"
                : "completed_with_errors",

            completedAt:
              FieldValue
                .serverTimestamp(),
          },
          {
            merge: true,
          }
        );

        await bulkWriter.close();

        writerClosed =
          true;

        return {
          success:
            failedPosts.length === 0,

          postsFound:
            posts.length,

          postsSynced:
            posts.length -
            failedPosts.length,

          commentsSynced,

          failedPosts:
            failedPosts
              .slice(0, 100),
        };
      } catch (error) {
        logger.error(
          "Zernio Reddit comment synchronization failed",
          {
            uid,

            requestedAccountId:
              accountId ||
              null,

            error:
              getErrorMessage(error),
          }
        );

        if (!writerClosed) {
          try {
            await bulkWriter.close();
          } catch (
            closeError
          ) {
            logger.error(
              "Could not close Firestore BulkWriter",
              {
                error:
                  getErrorMessage(
                    closeError
                  ),
              }
            );
          }
        }

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",

          "Could not synchronize Reddit comments from Zernio.",

          {
            originalError:
              getErrorMessage(error),
          }
        );
      }
    }
  );

module.exports = {
  syncRedditCommentsFromZernio,
};
