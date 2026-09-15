"use strict";

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { logger } = require("firebase-functions");

const {
  ZERNIO_API_KEY,
  cleanString,
  getRequiredString,
  getOptionalString,
  assertWorkspaceAccess,
  resolveCurrentZernioRedditAccount,
  zernioPost,
  zernioGet,
  nowTimestamp,
} = require("./shared");

const POST_PROVIDER_API_BASE_URL = "https://zernio.com/api/v1";

function composeRedditContent(title, body) {
  const safeTitle = cleanString(title).slice(0, 300);
  const safeBody = cleanString(body).slice(0, 40000);
  return safeBody ? `${safeTitle}\n\n${safeBody}` : safeTitle;
}

function normalizeIsoDate(value) {
  const text = cleanString(value);
  if (!text) return "";
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) {
    throw new HttpsError("invalid-argument", "scheduledFor must be a valid ISO date/time.");
  }
  if (date.getTime() <= Date.now() + 60 * 1000) {
    throw new HttpsError("invalid-argument", "scheduledFor must be in the future.");
  }
  return date.toISOString();
}

function extractZernioPost(payload) {
  return payload?.post || payload?.data?.post || payload?.data || null;
}

function extractZernioPostId(payload) {
  const post = extractZernioPost(payload);
  return cleanString(post?._id || post?.id);
}

function buildRedditPlatformSpecificData(data, subreddit) {
  const platformSpecificData = { subreddit };

  const flairId = getOptionalString(data.flairId, 300);
  const flairText = getOptionalString(data.flairText, 300);
  if (flairId) platformSpecificData.flairId = flairId;
  else if (flairText) platformSpecificData.flairText = flairText;

  if (typeof data.nsfw === "boolean") platformSpecificData.nsfw = data.nsfw;
  if (typeof data.spoiler === "boolean") platformSpecificData.spoiler = data.spoiler;
  if (typeof data.sendReplies === "boolean") platformSpecificData.sendreplies = data.sendReplies;

  const url = getOptionalString(data.url, 3000);
  if (url) platformSpecificData.url = url;

  return platformSpecificData;
}

function providerDeleteErrorMessage(body, raw, status) {
  const candidates = [
    body?.error?.message,
    body?.error,
    body?.message,
    body?.details?.message,
    body?.details?.error,
    raw,
  ];

  for (const candidate of candidates) {
    const value = cleanString(candidate);
    if (value) return value.slice(0, 1000);
  }

  return `Remote cancellation failed with status ${status}.`;
}

async function deleteRemoteScheduledPost(apiKey, providerPostId) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const response = await fetch(
      `${POST_PROVIDER_API_BASE_URL}/posts/${encodeURIComponent(providerPostId)}`,
      {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }

    if (!response.ok) {
      const error = new Error(
        providerDeleteErrorMessage(body, raw, response.status),
      );
      error.status = response.status;
      error.body = body;
      throw error;
    }

    return body;
  } catch (error) {
    if (
      error?.name === "AbortError" ||
      /aborted|aborterror/i.test(error?.message || "")
    ) {
      const timeoutError = new Error(
        "The scheduled post cancellation request timed out.",
      );
      timeoutError.status = 408;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function unpublishRemotePublishedPost(apiKey, providerPostId) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);

  try {
    const response = await fetch(
      `${POST_PROVIDER_API_BASE_URL}/posts/${encodeURIComponent(providerPostId)}/unpublish`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          platform: "reddit",
        }),
        signal: controller.signal,
      },
    );

    const raw = await response.text();

    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = null;
    }

    if (!response.ok) {
      const error = new Error(
        providerDeleteErrorMessage(body, raw, response.status),
      );
      error.status = response.status;
      error.body = body;
      throw error;
    }

    return body;
  } catch (error) {
    if (
      error?.name === "AbortError" ||
      /aborted|aborterror/i.test(error?.message || "")
    ) {
      const timeoutError = new Error(
        "The published Reddit post deletion request timed out.",
      );
      timeoutError.status = 408;
      throw timeoutError;
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function getRedditPlatformResult(providerPost) {
  return Array.isArray(providerPost?.platforms)
    ? providerPost.platforms.find(
        (item) => item?.platform === "reddit",
      ) || null
    : null;
}

async function refreshStoredPostFromProvider({
  ref,
  existing,
  apiKey,
}) {
  const zernioPostId = cleanString(existing.zernioPostId);

  if (!zernioPostId) {
    return {
      success: false,
      skipped: true,
      errorCode: "missing-remote-id",
      error: "This post is missing its Zernio post ID.",
    };
  }

  const payload = await zernioGet(
    `/posts/${encodeURIComponent(zernioPostId)}`,
    apiKey,
  );

  const providerPost = extractZernioPost(payload);
  const platformResult = getRedditPlatformResult(providerPost);

  const update = {
    status:
      cleanString(providerPost?.status) ||
      cleanString(existing.status) ||
      "unknown",
    updatedAt: nowTimestamp(),
    lastError: null,
  };

  if (platformResult?.status) {
    update.redditPlatformStatus = cleanString(
      platformResult.status,
    );
  }

  if (platformResult?.platformPostId) {
    update.redditPlatformPostId = cleanString(
      platformResult.platformPostId,
    );
  }

  if (platformResult?.platformPostUrl) {
    update.redditUrl = platformResult.platformPostUrl;
  }

  if (platformResult?.publishedAt) {
    update.publishedAt = platformResult.publishedAt;
  }

  const providerError =
    cleanString(platformResult?.errorMessage) ||
    cleanString(providerPost?.errorMessage);

  if (providerError) {
    update.lastError = providerError;
  }

  await ref.set(update, { merge: true });

  return {
    success: true,
    zernioPostId,
    ...update,
    providerPost,
  };
}

async function sendPostToZernio({ apiKey, accountId, subreddit, title, body, data, publishNow }) {
  const requestBody = {
    content: composeRedditContent(title, body),
    platforms: [
      {
        platform: "reddit",
        accountId,
        platformSpecificData: buildRedditPlatformSpecificData(data, subreddit),
      },
    ],
  };

  if (publishNow) {
    requestBody.publishNow = true;
  } else {
    requestBody.scheduledFor = normalizeIsoDate(data.scheduledFor);
    requestBody.timezone = getRequiredString(data.timezone, "timezone", 100);
  }

  return zernioPost("/posts", apiKey, requestBody);
}

async function scheduleOrPublish(request, publishNow) {
  if (!request.auth) throw new HttpsError("unauthenticated", "You must be signed in.");

  const data = request.data && typeof request.data === "object" ? request.data : {};
  const organisationId = getRequiredString(data.organisationId ?? data.organizationId, "organisationId", 200);
  const workspaceId = getRequiredString(data.workspaceId, "workspaceId", 200);
  const postId = getRequiredString(data.postId, "postId", 200);

  const { workspaceRef } = await assertWorkspaceAccess({
    organisationId,
    workspaceId,
    uid: request.auth.uid,
    authData: request.auth,
  });

  const postRef = workspaceRef.collection("PostOutreachPosts").doc(postId);
  const snapshot = await postRef.get();
  if (!snapshot.exists) throw new HttpsError("not-found", "Post draft not found.");

  const post = snapshot.data() || {};
  if (post.status === "published") {
    throw new HttpsError("failed-precondition", "This post has already been published.");
  }
  /*
   * Scheduled posts can be rescheduled.
   *
   * Zernio creates a separate remote scheduled post, so changing the time
   * means safely cancelling the old remote schedule first and then creating
   * the replacement schedule below with the new date/time.
   */
  if (post.status === "scheduled" && !publishNow) {
    // Validate the replacement schedule BEFORE touching the existing one.
    normalizeIsoDate(data.scheduledFor);
    getRequiredString(data.timezone, "timezone", 100);

    const existingProviderPostId = cleanString(post.zernioPostId);

    if (!existingProviderPostId) {
      throw new HttpsError(
        "failed-precondition",
        "This scheduled post is missing its remote schedule ID, so Bantico cannot safely change the schedule.",
      );
    }

    const apiKey = ZERNIO_API_KEY.value();
    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post scheduling is temporarily unavailable.",
      );
    }

    let remoteAlreadyGone = false;

    try {
      const remotePayload = await zernioGet(
        `/posts/${encodeURIComponent(existingProviderPostId)}`,
        apiKey,
      );

      const remotePost = extractZernioPost(remotePayload);
      const remoteStatus = cleanString(remotePost?.status).toLowerCase();

      if (
        remoteStatus === "published" ||
        remoteStatus === "publishing"
      ) {
        await postRef.set(
          {
            status: remoteStatus,
            updatedAt: nowTimestamp(),
          },
          { merge: true },
        );

        throw new HttpsError(
          "failed-precondition",
          "This post has already started publishing and can no longer be rescheduled.",
        );
      }

      if (
        remoteStatus === "cancelled" ||
        remoteStatus === "deleted"
      ) {
        remoteAlreadyGone = true;
      }
    } catch (error) {
      if (error instanceof HttpsError) throw error;

      const statusCode = Number(error?.status || 0);

      if (statusCode === 404) {
        remoteAlreadyGone = true;
      } else {
        logger.error(
          "Post Outreach reschedule status check failed",
          {
            organisationId,
            workspaceId,
            postId,
            providerPostId: existingProviderPostId,
            statusCode: statusCode || null,
            error: error?.message || String(error),
          },
        );

        throw new HttpsError(
          "internal",
          "Bantico could not verify the existing scheduled post before changing its schedule.",
          {
            originalError: error?.message || String(error),
          },
        );
      }
    }

    if (!remoteAlreadyGone) {
      try {
        await deleteRemoteScheduledPost(
          apiKey,
          existingProviderPostId,
        );
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode !== 404) {
          logger.error(
            "Post Outreach existing schedule cancellation failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId: existingProviderPostId,
              statusCode: statusCode || null,
              error: error?.message || String(error),
            },
          );

          throw new HttpsError(
            "internal",
            "The existing scheduled post could not be replaced.",
            {
              originalError: error?.message || String(error),
            },
          );
        }
      }
    }
  }

  const subreddit = cleanString(data.subreddit || post.subreddit).replace(/^r\//i, "");
  const title = cleanString(data.title || post.title);
  const body = typeof data.body === "string" ? data.body : post.body || "";

  if (!subreddit || !title) {
    throw new HttpsError("failed-precondition", "The draft needs a subreddit and title before publishing.");
  }

  const apiKey = ZERNIO_API_KEY.value();
  if (!apiKey) throw new HttpsError("failed-precondition", "ZERNIO_API_KEY is missing.");

  const redditAccount = await resolveCurrentZernioRedditAccount({
    workspaceRef,
    requestedAccountId: data.accountId,
  });

  try {
    const providerPayload = await sendPostToZernio({
      apiKey,
      accountId: redditAccount.accountId,
      subreddit,
      title,
      body,
      data,
      publishNow,
    });

    const providerPost = extractZernioPost(providerPayload);
    const providerPostId = extractZernioPostId(providerPayload);
    const status = cleanString(providerPost?.status) || (publishNow ? "publishing" : "scheduled");

    const update = {
      subreddit,
      title,
      body,
      status,
      redditAccountId: redditAccount.accountId,
      redditUsername: redditAccount.username || null,
      zernioPostId: providerPostId || null,
      provider: "zernio",
      lastError: null,
      updatedAt: nowTimestamp(),
      updatedBy: request.auth.uid,
    };

    if (!publishNow) {
      update.scheduledFor = normalizeIsoDate(data.scheduledFor);
      update.timezone = getRequiredString(data.timezone, "timezone", 100);
    } else {
      update.publishRequestedAt = nowTimestamp();
    }

    const platformResult = Array.isArray(providerPost?.platforms)
      ? providerPost.platforms.find((item) => item?.platform === "reddit")
      : null;
    if (platformResult?.platformPostUrl) update.redditUrl = platformResult.platformPostUrl;
    if (platformResult?.publishedAt) update.publishedAt = platformResult.publishedAt;

    await postRef.set(update, { merge: true });

    return {
      success: true,
      postId,
      status,
      zernioPostId: providerPostId || null,
      redditUrl: update.redditUrl || null,
      scheduledFor: update.scheduledFor || null,
      providerPost,
    };
  } catch (error) {
    logger.error(publishNow ? "Post Outreach publish failed" : "Post Outreach scheduling failed", {
      organisationId,
      workspaceId,
      postId,
      subreddit,
      error: error?.message || String(error),
    });

    await postRef.set(
      {
        status: "failed",
        lastError: error?.message || String(error),
        updatedAt: nowTimestamp(),
      },
      { merge: true },
    );

    if (error instanceof HttpsError) throw error;
    throw new HttpsError("internal", publishNow ? "Could not publish Reddit post." : "Could not schedule Reddit post.", {
      originalError: error?.message || String(error),
    });
  }
}

const schedulePostOutreachPost = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "512MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  (request) => scheduleOrPublish(request, false),
);

const publishPostOutreachPostNow = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 120,
    memory: "512MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  (request) => scheduleOrPublish(request, true),
);

const refreshPostOutreachStatus = onCall(
  {
    region: "europe-west1",
    timeoutSeconds: 90,
    memory: "256MiB",
    maxInstances: 20,
    secrets: [ZERNIO_API_KEY],
  },
  async (request) => {
    if (!request.auth) {
      throw new HttpsError(
        "unauthenticated",
        "You must be signed in.",
      );
    }

    const data =
      request.data && typeof request.data === "object"
        ? request.data
        : {};

    const organisationId = getRequiredString(
      data.organisationId ?? data.organizationId,
      "organisationId",
      200,
    );
    const workspaceId = getRequiredString(
      data.workspaceId,
      "workspaceId",
      200,
    );
    const action = cleanString(data.action).toLowerCase();

    const { workspaceRef } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
      authData: request.auth,
    });

    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post scheduling is temporarily unavailable.",
      );
    }

    /*
     * Bulk status sync for the dashboard.
     *
     * Every scheduled/publishing Bantico post is re-read from Zernio so rows
     * cannot stay stuck on "Scheduled" after the provider has already moved
     * them to published or failed.
     */
    if (action === "refresh_all") {
      const candidatesSnapshot = await workspaceRef
        .collection("PostOutreachPosts")
        .where(
          "status",
          "in",
          ["scheduled", "publishing"],
        )
        .get();

      const results = [];

      // Keep provider traffic controlled instead of firing an unlimited burst.
      const documents = candidatesSnapshot.docs;
      const concurrency = 5;

      for (let index = 0; index < documents.length; index += concurrency) {
        const batch = documents.slice(index, index + concurrency);

        const settled = await Promise.allSettled(
          batch.map(async (document) => {
            const existingPost = document.data() || {};

            try {
              const result = await refreshStoredPostFromProvider({
                ref: document.ref,
                existing: existingPost,
                apiKey,
              });

              return {
                postId: document.id,
                ...result,
              };
            } catch (error) {
              const message = cleanString(error?.message);

              logger.warn(
                "Post Outreach status refresh failed for one post",
                {
                  organisationId,
                  workspaceId,
                  postId: document.id,
                  zernioPostId:
                    cleanString(existingPost.zernioPostId) || null,
                  error: message || String(error),
                },
              );

              return {
                postId: document.id,
                success: false,
                error:
                  message ||
                  "Could not refresh this post status.",
              };
            }
          }),
        );

        results.push(
          ...settled.map((item) =>
            item.status === "fulfilled"
              ? item.value
              : {
                  success: false,
                  error:
                    item.reason?.message ||
                    String(item.reason),
                },
          ),
        );
      }

      return {
        success: true,
        action: "refresh_all",
        checked: results.length,
        updated: results.filter(
          (item) => item?.success === true,
        ).length,
        failed: results.filter(
          (item) => item?.success !== true,
        ).length,
        results,
      };
    }

    const postId = getRequiredString(
      data.postId,
      "postId",
      200,
    );

    const ref = workspaceRef
      .collection("PostOutreachPosts")
      .doc(postId);

    const snapshot = await ref.get();

    if (!snapshot.exists) {
      throw new HttpsError(
        "not-found",
        "Post not found.",
      );
    }

    const existing = snapshot.data() || {};

    /*
     * Delete a post that is already live on Reddit.
     *
     * Zernio's normal DELETE endpoint is only for drafts/scheduled posts.
     * Published Reddit posts use POST /posts/{postId}/unpublish.
     */
    if (action === "delete_published") {
      const providerPostId = cleanString(
        existing.zernioPostId,
      );

      if (!providerPostId) {
        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "missing-remote-id",
          error:
            "This published post is missing its remote post ID, so Bantico cannot safely delete it from Reddit.",
        };
      }

      let remoteStatus = "";

      try {
        const remotePayload = await zernioGet(
          `/posts/${encodeURIComponent(providerPostId)}`,
          apiKey,
        );
        const remotePost = extractZernioPost(remotePayload);
        remoteStatus = cleanString(
          remotePost?.status,
        ).toLowerCase();

        if (
          remoteStatus === "scheduled" ||
          remoteStatus === "publishing"
        ) {
          await ref.set(
            {
              status: remoteStatus,
              updatedAt: nowTimestamp(),
            },
            { merge: true },
          );

          return {
            success: false,
            action: "delete_published",
            postId,
            errorCode: "not-yet-published",
            error:
              "This post has not finished publishing yet. Refresh its status and try again.",
          };
        }
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode === 404) {
          await ref.delete();

          return {
            success: true,
            action: "delete_published",
            postId,
            deletedRemotePost: false,
            remoteAlreadyGone: true,
            deleted: true,
          };
        }

        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "remote-status-check-failed",
          error:
            cleanString(error?.message) ||
            "Bantico could not verify the published Reddit post before deleting it.",
          providerStatus: statusCode || null,
        };
      }

      if (remoteStatus !== "published") {
        return {
          success: false,
          action: "delete_published",
          postId,
          errorCode: "not-published",
          error:
            `This post is currently ${remoteStatus || "in an unknown state"} and cannot be deleted as a published Reddit post.`,
        };
      }

      try {
        await unpublishRemotePublishedPost(
          apiKey,
          providerPostId,
        );
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode !== 404) {
          logger.error(
            "Post Outreach published Reddit deletion failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId,
              statusCode: statusCode || null,
              error: error?.message || String(error),
            },
          );

          return {
            success: false,
            action: "delete_published",
            postId,
            errorCode: "remote-unpublish-failed",
            error:
              cleanString(error?.message) ||
              "The published Reddit post could not be deleted.",
            providerStatus: statusCode || null,
          };
        }
      }

      await ref.delete();

      return {
        success: true,
        action: "delete_published",
        postId,
        deletedRemotePost: true,
        deleted: true,
      };
    }

    /*
     * IMPORTANT: cancellation uses this already-existing callable instead of
     * introducing a brand-new Firebase function name. That means an existing
     * functions/index.js export for refreshPostOutreachStatus keeps working.
     */
    if (action === "cancel") {
      const localStatus = cleanString(
        existing.status,
      ).toLowerCase();

      const providerPostId = cleanString(
        existing.zernioPostId,
      );

      if (
        localStatus === "published" ||
        localStatus === "publishing"
      ) {
        return {
          success: false,
          action: "cancel",
          postId,
          errorCode: "already-publishing",
          error:
            "This post has already started publishing and can no longer be cancelled from Drafts.",
        };
      }

      /*
       * Pure Bantico drafts have never been sent to the scheduler, so they can
       * be removed locally without making a remote request.
       */
      if (!providerPostId) {
        if (localStatus === "draft" || localStatus === "failed") {
          await ref.delete();

          return {
            success: true,
            action: "cancel",
            postId,
            cancelledRemoteSchedule: false,
            deleted: true,
          };
        }

        return {
          success: false,
          action: "cancel",
          postId,
          errorCode: "missing-remote-id",
          error:
            "This scheduled post is missing its remote schedule ID, so Bantico will not remove it while it may still publish.",
        };
      }

      let remoteAlreadyGone = false;

      /*
       * First read the current remote state. This protects against a stale
       * Firestore status and also makes a 404 safe to clean up locally.
       */
      try {
        const remotePayload = await zernioGet(
          `/posts/${encodeURIComponent(providerPostId)}`,
          apiKey,
        );
        const remotePost = extractZernioPost(remotePayload);
        const remoteStatus = cleanString(
          remotePost?.status,
        ).toLowerCase();

        if (
          remoteStatus === "published" ||
          remoteStatus === "publishing"
        ) {
          await ref.set(
            {
              status: remoteStatus,
              updatedAt: nowTimestamp(),
            },
            { merge: true },
          );

          return {
            success: false,
            action: "cancel",
            postId,
            errorCode: "already-publishing",
            error:
              "This post has already started publishing and can no longer be cancelled from Drafts.",
          };
        }

        if (
          remoteStatus === "cancelled" ||
          remoteStatus === "deleted"
        ) {
          remoteAlreadyGone = true;
        }
      } catch (error) {
        const statusCode = Number(error?.status || 0);

        if (statusCode === 404) {
          remoteAlreadyGone = true;
        } else {
          const message = cleanString(error?.message);

          logger.error(
            "Post Outreach cancellation status check failed",
            {
              organisationId,
              workspaceId,
              postId,
              providerPostId,
              statusCode: statusCode || null,
              error: message || String(error),
            },
          );

          return {
            success: false,
            action: "cancel",
            postId,
            errorCode: "remote-status-check-failed",
            error:
              message ||
              "Bantico could not verify the scheduled post before cancelling it.",
            providerStatus: statusCode || null,
          };
        }
      }

      if (!remoteAlreadyGone) {
        try {
          await deleteRemoteScheduledPost(
            apiKey,
            providerPostId,
          );
        } catch (error) {
          const statusCode = Number(error?.status || 0);

          if (statusCode !== 404) {
            const message = cleanString(error?.message);

            logger.error(
              "Post Outreach cancellation failed",
              {
                organisationId,
                workspaceId,
                postId,
                providerPostId,
                statusCode: statusCode || null,
                error: message || String(error),
              },
            );

            return {
              success: false,
              action: "cancel",
              postId,
              errorCode: "remote-cancel-failed",
              error:
                message ||
                "The scheduled post could not be cancelled. It was not deleted from Bantico.",
              providerStatus: statusCode || null,
            };
          }
        }
      }

      /*
       * Only remove the local Firestore record after the remote schedule is
       * confirmed cancelled or confirmed already absent.
       */
      await ref.delete();

      return {
        success: true,
        action: "cancel",
        postId,
        cancelledRemoteSchedule: true,
        deleted: true,
      };
    }

    /* Normal single-post status refresh path. */
    const refreshed = await refreshStoredPostFromProvider({
      ref,
      existing,
      apiKey,
    });

    return {
      postId,
      ...refreshed,
    };
  },
);

module.exports = {
  schedulePostOutreachPost,
  publishPostOutreachPostNow,
  refreshPostOutreachStatus,
};
