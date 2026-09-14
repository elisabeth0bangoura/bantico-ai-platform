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
  if (post.status === "scheduled" && !publishNow) {
    throw new HttpsError("failed-precondition", "This post is already scheduled.");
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
    const postId = getRequiredString(
      data.postId,
      "postId",
      200,
    );
    const action = cleanString(data.action).toLowerCase();

    const { workspaceRef } = await assertWorkspaceAccess({
      organisationId,
      workspaceId,
      uid: request.auth.uid,
      authData: request.auth,
    });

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

      const apiKey = ZERNIO_API_KEY.value();

      if (!apiKey) {
        return {
          success: false,
          action: "cancel",
          postId,
          errorCode: "scheduler-unavailable",
          error:
            "Post scheduling is temporarily unavailable. The scheduled post was not deleted.",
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

    /* Normal status refresh path. */
    const zernioPostId = getRequiredString(
      existing.zernioPostId,
      "zernioPostId",
      300,
    );
    const apiKey = ZERNIO_API_KEY.value();

    if (!apiKey) {
      throw new HttpsError(
        "failed-precondition",
        "Post scheduling is temporarily unavailable.",
      );
    }

    const payload = await zernioGet(
      `/posts/${encodeURIComponent(zernioPostId)}`,
      apiKey,
    );
    const providerPost = extractZernioPost(payload);
    const platformResult = Array.isArray(providerPost?.platforms)
      ? providerPost.platforms.find(
          (item) => item?.platform === "reddit",
        )
      : null;

    const update = {
      status:
        cleanString(providerPost?.status) ||
        existing.status ||
        "unknown",
      updatedAt: nowTimestamp(),
    };

    if (platformResult?.platformPostUrl) {
      update.redditUrl = platformResult.platformPostUrl;
    }

    if (platformResult?.publishedAt) {
      update.publishedAt = platformResult.publishedAt;
    }

    await ref.set(update, { merge: true });

    return {
      success: true,
      postId,
      ...update,
      providerPost,
    };
  },
);

module.exports = {
  schedulePostOutreachPost,
  publishPostOutreachPostNow,
  refreshPostOutreachStatus,
};
