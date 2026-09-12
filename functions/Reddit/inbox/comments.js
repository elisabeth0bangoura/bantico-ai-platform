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
const COMMENT_INBOX_COLLECTION = "redditInboxCommentPosts";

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


function readString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function hasInternalAdminClaim(authContext) {
  const token =
    authContext &&
    typeof authContext === "object" &&
    authContext.token &&
    typeof authContext.token === "object"
      ? authContext.token
      : {};

  return (
    token.internalAdmin === true ||
    token.internalAccess === true ||
    token.admin === true
  );
}

function hasInternalAccessFlag(data) {
  const source =
    data &&
    typeof data === "object"
      ? data
      : {};

  const billing =
    source.billing &&
    typeof source.billing === "object"
      ? source.billing
      : {};

  return (
    source.internalAccess === true ||
    billing.internalAccess === true
  );
}

async function isInternalBanticoAdmin(authContext) {
  const uid =
    readString(
      authContext?.uid
    );

  if (!uid) {
    return false;
  }

  /*
   * Prefer a verified Firebase custom claim when present.
   * Never trust a client request-body flag for internal access.
   */
  if (hasInternalAdminClaim(authContext)) {
    return true;
  }

  /*
   * Owner fallback for Bantico's own internal Organisation.
   */
  const ownedOrganisations =
    await db
      .collection("Organisation")
      .where(
        "ownerUid",
        "==",
        uid
      )
      .limit(10)
      .get();

  for (
    const organisationDocument
    of ownedOrganisations.docs
  ) {
    const organisationData =
      organisationDocument.data() || {};

    if (
      hasInternalAccessFlag(
        organisationData
      )
    ) {
      return true;
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      if (
        hasInternalAccessFlag(
          workspaceDocument.data() || {}
        )
      ) {
        return true;
      }
    }
  }

  /*
   * Membership fallback matching Bantico's internal admin model:
   * active People membership inside an Organisation/WorkSpace carrying
   * internalAccess.
   */
  const memberships =
    await db
      .collectionGroup("People")
      .where(
        "uid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const personDocument
    of memberships.docs
  ) {
    const personData =
      personDocument.data() || {};

    const status =
      readString(
        personData.status
      ).toLowerCase();

    if (
      personData.active === false ||
      [
        "disabled",
        "inactive",
        "removed",
      ].includes(status)
    ) {
      continue;
    }

    const workspaceRef =
      personDocument.ref.parent.parent;

    const organisationRef =
      workspaceRef?.parent.parent;

    if (
      !workspaceRef ||
      !organisationRef ||
      workspaceRef.parent.id !== "WorkSpace" ||
      organisationRef.parent.id !== "Organisation"
    ) {
      continue;
    }

    const [
      workspaceSnapshot,
      organisationSnapshot,
    ] = await Promise.all([
      workspaceRef.get(),
      organisationRef.get(),
    ]);

    if (
      !workspaceSnapshot.exists ||
      !organisationSnapshot.exists
    ) {
      continue;
    }

    if (
      hasInternalAccessFlag(
        workspaceSnapshot.data() || {}
      ) ||
      hasInternalAccessFlag(
        organisationSnapshot.data() || {}
      )
    ) {
      return true;
    }
  }

  return false;
}


function getWorkspaceContextFromIntegrationSnapshot(
  integrationSnapshot
) {
  if (!integrationSnapshot?.exists) {
    return null;
  }

  const pathParts =
    integrationSnapshot.ref.path.split("/");

  if (
    pathParts.length !== 6 ||
    pathParts[0] !== "Organisation" ||
    pathParts[2] !== "WorkSpace" ||
    pathParts[4] !== "Integrations"
  ) {
    return null;
  }

  const integrationData =
    integrationSnapshot.data() || {};

  const platform =
    readString(
      integrationData.platform
    ).toLowerCase();

  const provider =
    readString(
      integrationData.provider
    ).toLowerCase();

  const connectionStatus =
    readString(
      integrationData.connectionStatus
    ).toLowerCase();

  if (
    integrationSnapshot.id !== "reddit" &&
    platform !== "reddit"
  ) {
    return null;
  }

  if (
    provider &&
    provider !== "zernio"
  ) {
    return null;
  }

  if (
    integrationData.connected === false ||
    [
      "disconnected",
      "disabled",
      "inactive",
    ].includes(connectionStatus)
  ) {
    return null;
  }

  const organisationId =
    readString(pathParts[1]);

  const workspaceId =
    readString(pathParts[3]);

  const connectedByUid =
    readString(
      integrationData.connectedByUid
    ) ||
    readString(
      integrationData.oauthStartedByUid
    );

  const accountId =
    readString(
      integrationData.zernioAccountId
    ) ||
    readString(
      integrationData.accountId
    );

  const profileId =
    readString(
      integrationData.zernioProfileId
    ) ||
    readString(
      integrationData.profileId
    );

  if (
    !organisationId ||
    !workspaceId ||
    !accountId
  ) {
    return null;
  }

  const organisationRef =
    db
      .collection("Organisation")
      .doc(organisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(workspaceId);

  return {
    organisationId,
    workspaceId,
    connectedByUid,
    accountId,
    profileId,
    organisationRef,
    workspaceRef,
    integrationRef:
      integrationSnapshot.ref,
    integrationData,
  };
}

async function validateWorkspaceAccess({
  uid,
  context,
  allowInternalAdmin = false,
}) {
  const {
    organisationRef,
    workspaceRef,
    connectedByUid,
  } = context;

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
    organisationRef.get(),
    workspaceRef.get(),
    personRef.get(),
  ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Bantico Organisation or WorkSpace was not found."
    );
  }

  const organisationData =
    organisationSnapshot.data() || {};

  const workspaceData =
    workspaceSnapshot.data() || {};

  const personData =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const personStatus =
    readString(
      personData.status
    ).toLowerCase();

  const isOwner =
    readString(
      organisationData.ownerUid
    ) === uid ||
    readString(
      workspaceData.ownerUid
    ) === uid;

  const isActiveWorkspacePerson =
    personSnapshot.exists &&
    personData.active !== false &&
    ![
      "disabled",
      "inactive",
    ].includes(personStatus);

  const isConnectedUser =
    connectedByUid === uid;

  if (
    !isOwner &&
    !isActiveWorkspacePerson &&
    !isConnectedUser &&
    !allowInternalAdmin
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this Bantico workspace."
    );
  }

  return context;
}

async function loadWorkspaceRedditIntegration({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  if (
    !cleanOrganisationId ||
    !cleanWorkspaceId
  ) {
    return null;
  }

  const integrationRef =
    db
      .collection("Organisation")
      .doc(cleanOrganisationId)
      .collection("WorkSpace")
      .doc(cleanWorkspaceId)
      .collection("Integrations")
      .doc("reddit");

  const integrationSnapshot =
    await integrationRef.get();

  if (!integrationSnapshot.exists) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration is not connected for this workspace."
    );
  }

  const context =
    getWorkspaceContextFromIntegrationSnapshot(
      integrationSnapshot
    );

  if (!context) {
    throw new HttpsError(
      "failed-precondition",
      "The Reddit integration does not contain a valid Zernio account."
    );
  }

  return validateWorkspaceAccess({
    uid,
    context,
    allowInternalAdmin,
  });
}

async function findWorkspaceFromConnectedRedditIntegration(
  uid
) {
  const snapshots =
    await Promise.allSettled([
      db
        .collectionGroup("Integrations")
        .where(
          "connectedByUid",
          "==",
          uid
        )
        .limit(20)
        .get(),

      db
        .collectionGroup("Integrations")
        .where(
          "oauthStartedByUid",
          "==",
          uid
        )
        .limit(20)
        .get(),
    ]);

  const candidates =
    new Map();

  for (const result of snapshots) {
    if (result.status !== "fulfilled") {
      continue;
    }

    for (const document of result.value.docs) {
      candidates.set(
        document.ref.path,
        document
      );
    }
  }

  for (const document of candidates.values()) {
    const context =
      getWorkspaceContextFromIntegrationSnapshot(
        document
      );

    if (
      !context ||
      context.connectedByUid !== uid
    ) {
      continue;
    }

    return validateWorkspaceAccess({
      uid,
      context,
    });
  }

  return null;
}

async function findWorkspaceFromPeopleMembership(
  uid
) {
  const peopleSnapshot =
    await db
      .collectionGroup("People")
      .where(
        "uid",
        "==",
        uid
      )
      .limit(20)
      .get();

  for (
    const personDocument
    of peopleSnapshot.docs
  ) {
    const personData =
      personDocument.data() || {};

    const status =
      readString(
        personData.status
      ).toLowerCase();

    if (
      personData.active === false ||
      [
        "disabled",
        "inactive",
      ].includes(status)
    ) {
      continue;
    }

    const workspaceRef =
      personDocument.ref.parent.parent;

    const organisationRef =
      workspaceRef?.parent.parent;

    if (
      !workspaceRef ||
      !organisationRef ||
      workspaceRef.parent.id !== "WorkSpace" ||
      organisationRef.parent.id !== "Organisation"
    ) {
      continue;
    }

    const integrationSnapshot =
      await workspaceRef
        .collection("Integrations")
        .doc("reddit")
        .get();

    const context =
      getWorkspaceContextFromIntegrationSnapshot(
        integrationSnapshot
      );

    if (!context) {
      continue;
    }

    return validateWorkspaceAccess({
      uid,
      context,
    });
  }

  return null;
}

async function findWorkspaceFromOrganisationOwnership(
  uid
) {
  const organisationsSnapshot =
    await db
      .collection("Organisation")
      .where(
        "ownerUid",
        "==",
        uid
      )
      .limit(10)
      .get();

  for (
    const organisationDocument
    of organisationsSnapshot.docs
  ) {
    const organisationData =
      organisationDocument.data() || {};

    const currentWorkspaceId =
      readString(
        organisationData.currentWorkspaceId
      );

    if (currentWorkspaceId) {
      const integrationSnapshot =
        await organisationDocument.ref
          .collection("WorkSpace")
          .doc(currentWorkspaceId)
          .collection("Integrations")
          .doc("reddit")
          .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(
          integrationSnapshot
        );

      if (context) {
        return validateWorkspaceAccess({
          uid,
          context,
        });
      }
    }

    const workspacesSnapshot =
      await organisationDocument.ref
        .collection("WorkSpace")
        .limit(20)
        .get();

    for (
      const workspaceDocument
      of workspacesSnapshot.docs
    ) {
      const integrationSnapshot =
        await workspaceDocument.ref
          .collection("Integrations")
          .doc("reddit")
          .get();

      const context =
        getWorkspaceContextFromIntegrationSnapshot(
          integrationSnapshot
        );

      if (!context) {
        continue;
      }

      return validateWorkspaceAccess({
        uid,
        context,
      });
    }
  }

  return null;
}

async function resolveWorkspaceRedditContext({
  uid,
  organisationId,
  workspaceId,
  allowInternalAdmin = false,
}) {
  const cleanOrganisationId =
    readString(organisationId);

  const cleanWorkspaceId =
    readString(workspaceId);

  if (
    allowInternalAdmin &&
    (
      !cleanOrganisationId ||
      !cleanWorkspaceId
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "organisationId and workspaceId are required when an internal admin operates a customer workspace."
    );
  }

  const explicitContext =
    await loadWorkspaceRedditIntegration({
      uid,
      organisationId:
        cleanOrganisationId,
      workspaceId:
        cleanWorkspaceId,
      allowInternalAdmin,
    });

  if (explicitContext) {
    return explicitContext;
  }

  /*
   * Internal-admin customer mode is explicit-only.
   * Never fall back to the admin user's own Reddit connection, People
   * membership, or Organisation ownership.
   */
  if (allowInternalAdmin) {
    throw new HttpsError(
      "failed-precondition",
      "The selected customer workspace does not have a valid connected Reddit integration."
    );
  }

  const connectedContext =
    await findWorkspaceFromConnectedRedditIntegration(
      uid
    );

  if (connectedContext) {
    return connectedContext;
  }

  const membershipContext =
    await findWorkspaceFromPeopleMembership(
      uid
    );

  if (membershipContext) {
    return membershipContext;
  }

  const ownerContext =
    await findWorkspaceFromOrganisationOwnership(
      uid
    );

  if (ownerContext) {
    return ownerContext;
  }

  throw new HttpsError(
    "failed-precondition",
    "No connected Reddit integration was found in your Bantico Organisation/WorkSpace."
  );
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


async function zernioDelete(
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
        method: "DELETE",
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
          "Retrying Zernio DELETE request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioDelete(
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

      const error = new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
      error.status = response.status;
      throw error;
    }

    return body || {
      success: true,
    };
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
        "Retrying Zernio DELETE network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(error),
        }
      );

      await sleep(delayMs);

      return zernioDelete(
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


async function zernioPost(
  path,
  apiKey,
  payload,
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
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${apiKey}`,
          Accept:
            "application/json",
          "Content-Type":
            "application/json",
        },
        body:
          JSON.stringify(payload),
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
          "Retrying Zernio POST request",
          {
            path,
            status:
              response.status,
            attempt,
            delayMs,
          }
        );

        await sleep(delayMs);

        return zernioPost(
          path,
          apiKey,
          payload,
          attempt + 1
        );
      }

      const errorBody =
        typeof body === "string"
          ? body
          : JSON.stringify(
              body || {}
            );

      const error = new Error(
        `Zernio API returned HTTP ${response.status}: ${errorBody}`
      );
      error.status = response.status;
      throw error;
    }

    return body || {
      success: true,
    };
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
        "Retrying Zernio POST network request",
        {
          path,
          attempt,
          delayMs,
          error:
            getErrorMessage(error),
        }
      );

      await sleep(delayMs);

      return zernioPost(
        path,
        apiKey,
        payload,
        attempt + 1
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}


async function zernioPostStatusOnly(
  path,
  apiKey,
  payload,
  attempt = 1
) {
  const controller =
    new AbortController();

  const timeout = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const response = await fetch(
      `${ZERNIO_API_BASE_URL}${path}`,
      {
        method: "POST",
        headers: {
          Authorization:
            `Bearer ${apiKey}`,
          Accept:
            "application/json",
          "Content-Type":
            "application/json",
        },
        body:
          JSON.stringify(payload),
        signal:
          controller.signal,
      }
    );

    if (response.ok) {
      try {
        await response.body?.cancel();
      } catch {
        // Intentionally ignore the response body.
      }

      return {
        success: true,
        status:
          response.status,
      };
    }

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

      try {
        await response.body?.cancel();
      } catch {
        // Ignore cancellation failure.
      }

      await sleep(delayMs);

      return zernioPostStatusOnly(
        path,
        apiKey,
        payload,
        attempt + 1
      );
    }

    try {
      await response.body?.cancel();
    } catch {
      // Ignore cancellation failure.
    }

    const error = new Error(
      `Zernio API returned HTTP ${response.status}.`
    );

    error.status =
      response.status;

    throw error;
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

      await sleep(delayMs);

      return zernioPostStatusOnly(
        path,
        apiKey,
        payload,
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

  if (!pagination) {
    return undefined;
  }

  const nextCursor =
    pagination.nextCursor ||
    pagination.cursor;

  const hasValidCursor =
    typeof nextCursor === "string" &&
    nextCursor.trim().length > 0;

  // Some Zernio responses include a valid nextCursor without explicitly
  // returning hasMore: true. Continue whenever a cursor exists unless the
  // API explicitly tells us there are no more pages.
  if (
    !hasValidCursor ||
    pagination.hasMore === false
  ) {
    return undefined;
  }

  return nextCursor.trim();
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

  const failedAccounts = [];

  let cursor;
  let pageNumber = 0;
  let accountsQueried = 0;
  let accountsFailed = 0;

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

    const pageAccountsQueried =
      Number(
        response.meta
          ?.accountsQueried
      );

    if (
      Number.isFinite(
        pageAccountsQueried
      )
    ) {
      accountsQueried =
        Math.max(
          accountsQueried,
          pageAccountsQueried
        );
    }

    const pageAccountsFailed =
      Number(
        response.meta
          ?.accountsFailed
      );

    if (
      Number.isFinite(
        pageAccountsFailed
      )
    ) {
      accountsFailed =
        Math.max(
          accountsFailed,
          pageAccountsFailed
        );
    }

    if (
      Array.isArray(
        response.meta
          ?.failedAccounts
      )
    ) {
      for (
        const failedAccount
        of response.meta
          .failedAccounts
      ) {
        const failureKey =
          `${failedAccount?.accountId || ""}:${failedAccount?.code || ""}:${failedAccount?.error || ""}`;

        if (
          !failedAccounts.some(
            (item) =>
              `${item?.accountId || ""}:${item?.code || ""}:${item?.error || ""}` ===
              failureKey
          )
        ) {
          failedAccounts.push(
            failedAccount
          );
        }
      }
    }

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

        accountsQueried,

        accountsFailed,

        failedAccounts:
          failedAccounts.slice(
            0,
            20
          ),
      }
    );
  } while (cursor);

  return {
    posts,
    pageCount:
      pageNumber,
    accountsQueried,
    accountsFailed,
    failedAccounts,
    complete:
      accountsFailed === 0,
  };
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

function getCommentInboxPostDocumentId(post) {
  return createDocumentId(
    post.accountId,
    post.id
  );
}

function getStoredPostAccountId(data) {
  const value =
    data?.zernioAccountId ??
    data?.accountId ??
    data?.account_id;

  return value === undefined || value === null
    ? ""
    : String(value).trim();
}

async function removeStaleCommentInboxPosts({
  workspaceRef,
  posts,
  requestedAccountId,
}) {
  const inboxRef =
    workspaceRef
      .collection(
        COMMENT_INBOX_COLLECTION
      );

  const snapshot = await inboxRef.get();

  const expectedIds = new Set(
    posts.map((post) =>
      getCommentInboxPostDocumentId(post)
    )
  );

  const deletions = [];

  for (const document of snapshot.docs) {
    if (expectedIds.has(document.id)) {
      continue;
    }

    const storedAccountId =
      getStoredPostAccountId(
        document.data() || {}
      );

    if (
      requestedAccountId &&
      storedAccountId &&
      storedAccountId !== requestedAccountId
    ) {
      continue;
    }

    if (
      requestedAccountId &&
      !storedAccountId
    ) {
      continue;
    }

    deletions.push(
      db.recursiveDelete(document.ref)
    );
  }

  await Promise.all(deletions);

  return deletions.length;
}

async function clearStoredCommentInboxPost({
  workspaceRef,
  post,
}) {
  const postRef =
    workspaceRef
      .collection(
        COMMENT_INBOX_COLLECTION
      )
      .doc(
        getCommentInboxPostDocumentId(post)
      );

  // The Comments inbox mirrors Zernio exactly. Clear the previous snapshot
  // so deleted/old comments cannot survive in Firestore after a fresh sync.
  await db.recursiveDelete(postRef);
}

function savePostAndComments({
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
  post,
  detailedPost,
  meta,
  comments,
  bulkWriter,
}) {
  const postDocumentId =
    getCommentInboxPostDocumentId(
      post
    );

  const postRef =
    workspaceRef
      .collection(
        COMMENT_INBOX_COLLECTION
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

      source:
        "zernio_inbox_comments",

      isInboxCommentPost:
        true,

      organisationId,

      workspaceId,

      connectedByUid:
        connectedByUid || null,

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

        source:
          "zernio_inbox_comments",

        isInboxComment:
          true,

        organisationId,

        workspaceId,

        connectedByUid:
          connectedByUid || null,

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
  workspaceRef,
  organisationId,
  workspaceId,
  connectedByUid,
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

  await clearStoredCommentInboxPost({
    workspaceRef,
    post,
  });

  savePostAndComments({
    workspaceRef,
    organisationId,
    workspaceId,
    connectedByUid,
    post,
    detailedPost,
    meta,
    comments,
    bulkWriter,
  });

  return comments.length;
}


async function markTrackedCommentDeleted({
  uid,
  workspaceRef,
  accountId,
  postId,
  commentId,
}) {
  const trackingRef =
    workspaceRef
      .collection(
        "redditCommentPosts"
      );

  let snapshot;

  try {
    snapshot = await trackingRef
      .where(
        "response.commentId",
        "==",
        commentId
      )
      .limit(25)
      .get();
  } catch (error) {
    logger.warn(
      "Could not query Reddit comment tracking records during delete",
      {
        uid,
        workspacePath:
          workspaceRef.path,
        accountId,
        postId,
        commentId,
        error:
          getErrorMessage(error),
      }
    );
    return 0;
  }

  if (snapshot.empty) {
    return 0;
  }

  const batch = db.batch();
  let updated = 0;

  for (const document of snapshot.docs) {
    const data = document.data() || {};

    const response =
      data.response &&
      typeof data.response === "object"
        ? data.response
        : {};

    const storedAccountId =
      response.accountId === undefined ||
      response.accountId === null
        ? ""
        : String(response.accountId);

    const storedPostId =
      response.postId === undefined ||
      response.postId === null
        ? ""
        : String(response.postId);

    if (
      storedAccountId &&
      storedAccountId !== accountId
    ) {
      continue;
    }

    if (
      storedPostId &&
      storedPostId !== postId
    ) {
      continue;
    }

    batch.set(
      document.ref,
      {
        status: "deleted",
        deletedFromReddit: true,
        deletedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      }
    );

    updated += 1;
  }

  if (updated > 0) {
    await batch.commit();
  }

  return updated;
}

async function deleteRedditComment({
  uid,
  workspaceRef,
  apiKey,
  accountId,
  postId,
  commentId,
}) {
  const query =
    new URLSearchParams({
      accountId,
      commentId,
    });

  const response =
    await zernioDelete(
      `/inbox/comments/${encodeURIComponent(postId)}?${query.toString()}`,
      apiKey
    );

  if (
    response &&
    typeof response === "object" &&
    response.success === false
  ) {
    throw new Error(
      typeof response.error === "string"
        ? response.error
        : "Zernio did not confirm the Reddit comment deletion."
    );
  }

  const postDocumentId =
    createDocumentId(
      accountId,
      postId
    );

  const commentDocumentId =
    createDocumentId(
      accountId,
      postId,
      commentId
    );

  const commentRef =
    workspaceRef
      .collection(
        COMMENT_INBOX_COLLECTION
      )
      .doc(postDocumentId)
      .collection("comments")
      .doc(commentDocumentId);

  await commentRef.delete();

  const trackingRecordsUpdated =
    await markTrackedCommentDeleted({
      uid,
      workspaceRef,
      accountId,
      postId,
      commentId,
    });

  logger.info(
    "Reddit comment deleted from Bantico",
    {
      uid,
      workspacePath:
        workspaceRef.path,
      accountId,
      postId,
      commentId,
      trackingRecordsUpdated,
    }
  );

  return {
    success: true,
    action:
      "delete_comment",
    accountId,
    postId,
    commentId,
    trackingRecordsUpdated,
    zernio:
      response,
  };
}


async function replyToRedditComment({
  uid,
  apiKey,
  accountId,
  postId,
  commentId,
  message,
  subreddit,
}) {
  const payload = {
    accountId,
    message,
  };

  if (commentId) {
    payload.commentId =
      commentId;
  }

  const response =
    await zernioPostStatusOnly(
      `/inbox/comments/${encodeURIComponent(postId)}`,
      apiKey,
      payload
    );

  if (
    response &&
    typeof response === "object" &&
    response.success === false
  ) {
    throw new Error(
      typeof response.error === "string"
        ? response.error
        : "Zernio did not confirm the Reddit comment reply."
    );
  }

  // IMPORTANT:
  // Reddit has already accepted the reply at this point.
  // Return immediately instead of re-fetching the whole thread here.
  // A slow/failed sync must never make Bantico report "send failed"
  // after the comment was actually posted on Reddit.
  logger.info(
    "Reddit comment reply sent from Bantico",
    {
      uid,
      accountId,
      postId,
      commentId:
        commentId || null,
    }
  );

  return {
    success: true,
    action:
      "reply_comment",
    accountId,
    postId,
    commentId:
      commentId || null,
    zernio:
      response,
  };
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

      const requestedOrganisationId =
        readString(
          data.organisationId ||
          data.organizationId
        );

      const requestedWorkspaceId =
        readString(
          data.workspaceId ||
          data.workSpaceId
        );

      const requestedAccountId =
        readString(
          data.accountId
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",

          "The ZERNIO_API_KEY Firebase secret is missing."
        );
      }

      const workspaceContext =
        await resolveWorkspaceRedditContext({
          uid,
          organisationId:
            requestedOrganisationId,
          workspaceId:
            requestedWorkspaceId,
          allowInternalAdmin:
            await isInternalBanticoAdmin(
              request.auth
            ),
        });

      const {
        organisationId,
        workspaceId,
        workspaceRef,
        connectedByUid,
      } = workspaceContext;

      // Canonical source of truth for the Reddit account. Never let a caller
      // select a different Zernio account than the one connected to this
      // Organisation/WorkSpace.
      const accountId =
        workspaceContext.accountId;

      if (
        requestedAccountId &&
        requestedAccountId !== accountId
      ) {
        logger.warn(
          "Ignoring mismatched requested Reddit account for comments",
          {
            uid,
            organisationId,
            workspaceId,
            requestedAccountId,
            connectedAccountId:
              accountId,
          }
        );
      }

      const action =
        readString(
          data.action
        ) || "sync";

      if (action === "delete_comment") {
        const deletePostId =
          readString(
            data.postId
          );

        const deleteCommentId =
          readString(
            data.commentId
          );

        if (
          !deletePostId ||
          !deleteCommentId
        ) {
          throw new HttpsError(
            "invalid-argument",
            "postId and commentId are required to delete a Reddit comment."
          );
        }

        try {
          return await deleteRedditComment({
            uid,
            workspaceRef,
            apiKey,
            accountId,
            postId:
              deletePostId,
            commentId:
              deleteCommentId,
          });
        } catch (error) {
          logger.error(
            "Could not delete Reddit comment",
            {
              uid,
              organisationId,
              workspaceId,
              accountId,
              postId:
                deletePostId,
              commentId:
                deleteCommentId,
              error:
                getErrorMessage(error),
            }
          );

          throw new HttpsError(
            "failed-precondition",
            "Reddit did not delete this comment. Nothing was removed from Bantico.",
            {
              originalError:
                getErrorMessage(error),
            }
          );
        }
      }

      if (action === "reply_comment") {
        const replyPostId =
          readString(
            data.postId
          );

        const replyCommentId =
          readString(
            data.commentId
          );

        const replyMessage =
          readString(
            data.message
          );

        const replySubreddit =
          readString(
            data.subreddit
          );

        if (
          !replyPostId ||
          !replyMessage
        ) {
          throw new HttpsError(
            "invalid-argument",
            "postId and message are required to send a Reddit comment."
          );
        }

        try {
          return await replyToRedditComment({
            uid,
            apiKey,
            accountId,
            postId:
              replyPostId,
            commentId:
              replyCommentId ||
              undefined,
            message:
              replyMessage,
            subreddit:
              replySubreddit ||
              undefined,
          });
        } catch (error) {
          logger.error(
            "Could not send Reddit comment reply",
            {
              uid,
              organisationId,
              workspaceId,
              accountId,
              postId:
                replyPostId,
              commentId:
                replyCommentId ||
                null,
              error:
                getErrorMessage(error),
            }
          );

          throw new HttpsError(
            "failed-precondition",
            "Reddit did not send this comment.",
            {
              originalError:
                getErrorMessage(error),
            }
          );
        }
      }

      if (action !== "sync") {
        throw new HttpsError(
          "invalid-argument",
          `Unsupported Reddit comments action: ${action}`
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
        const commentPostFetch =
          await fetchAllRedditCommentPosts(
            apiKey,
            accountId
          );

        const posts =
          commentPostFetch.posts;

        // Never prune the workspace mirror from a partial upstream result.
        // If Zernio reports an account failure, keep the existing Firestore
        // posts and let the next successful sync reconcile them safely.
        const stalePostsRemoved =
          commentPostFetch.complete
            ? await removeStaleCommentInboxPosts({
                workspaceRef,
                posts,
                requestedAccountId:
                  accountId,
              })
            : 0;

        if (!commentPostFetch.complete) {
          logger.warn(
            "Skipping stale Reddit comment cleanup because Zernio returned a partial result",
            {
              uid,
              organisationId,
              workspaceId,
              accountId,
              accountsQueried:
                commentPostFetch.accountsQueried,
              accountsFailed:
                commentPostFetch.accountsFailed,
              failedAccounts:
                commentPostFetch.failedAccounts.slice(
                  0,
                  20
                ),
            }
          );
        }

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
                  workspaceRef,
                  organisationId,
                  workspaceId,
                  connectedByUid,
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
                {
                  ...failure,
                  organisationId,
                  workspaceId,
                }
              );
            }
          );
        }

        const syncRef =
          workspaceRef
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

            organisationId,

            workspaceId,

            connectedByUid:
              connectedByUid || null,

            zernioAccountId:
              accountId,

            requestedAccountId:
              requestedAccountId ||
              accountId,

            postsFound:
              posts.length,

            pagesFetched:
              commentPostFetch.pageCount,

            accountsQueried:
              commentPostFetch.accountsQueried,

            accountsFailed:
              commentPostFetch.accountsFailed,

            upstreamComplete:
              commentPostFetch.complete,

            failedAccounts:
              commentPostFetch.failedAccounts
                .slice(0, 20),

            postsSynced:
              posts.length -
              failedPosts.length,

            commentsSynced,

            stalePostsRemoved,

            sourceCollection:
              COMMENT_INBOX_COLLECTION,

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

          organisationId,

          workspaceId,

          accountId,

          postsFound:
            posts.length,

          pagesFetched:
            commentPostFetch.pageCount,

          accountsQueried:
            commentPostFetch.accountsQueried,

          accountsFailed:
            commentPostFetch.accountsFailed,

          upstreamComplete:
            commentPostFetch.complete,

          failedAccounts:
            commentPostFetch.failedAccounts
              .slice(0, 20),

          postsSynced:
            posts.length -
            failedPosts.length,

          commentsSynced,

          stalePostsRemoved,

          sourceCollection:
            COMMENT_INBOX_COLLECTION,

          failedPosts:
            failedPosts
              .slice(0, 100),
        };
      } catch (error) {
        logger.error(
          "Zernio Reddit comment synchronization failed",
          {
            uid,
            organisationId,
            workspaceId,
            accountId,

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
