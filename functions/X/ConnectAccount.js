"use strict";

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
  HttpsError,
  onCall,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const ZERNIO_API_KEY =
  defineSecret("ZERNIO_API_KEY");

const ZERNIO_BASE_URL =
  "https://zernio.com/api/v1";

const REGION =
  "europe-west3";

function cleanString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function requireAuth(request) {
  const uid =
    request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to connect X.",
    );
  }

  return uid;
}

function requireId(
  value,
  fieldName,
) {
  const id =
    cleanString(value);

  if (
    !id ||
    id.length > 300 ||
    id.includes("/")
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${fieldName} is invalid.`,
    );
  }

  return id;
}

function getRefs({
  organisationId,
  workspaceId,
  uid,
}) {
  const organisationRef =
    db
      .collection("Organisation")
      .doc(organisationId);

  const workspaceRef =
    organisationRef
      .collection("WorkSpace")
      .doc(workspaceId);

  const personRef =
    workspaceRef
      .collection("People")
      .doc(uid);

  const integrationRef =
    workspaceRef
      .collection("Integrations")
      .doc("x");

  const legacyTwitterIntegrationRef =
    workspaceRef
      .collection("Integrations")
      .doc("twitter");

  const redditIntegrationRef =
    workspaceRef
      .collection("Integrations")
      .doc("reddit");

  return {
    organisationRef,
    workspaceRef,
    personRef,
    integrationRef,
    legacyTwitterIntegrationRef,
    redditIntegrationRef,
  };
}

async function requireWorkspaceAccess({
  organisationId,
  workspaceId,
  uid,
}) {
  const refs =
    getRefs({
      organisationId,
      workspaceId,
      uid,
    });

  const [
    organisationSnapshot,
    workspaceSnapshot,
    personSnapshot,
  ] = await Promise.all([
    refs.organisationRef.get(),
    refs.workspaceRef.get(),
    refs.personRef.get(),
  ]);

  if (
    !organisationSnapshot.exists ||
    !workspaceSnapshot.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Your Bantico workspace could not be found.",
    );
  }

  const organisation =
    organisationSnapshot.data() || {};

  const workspace =
    workspaceSnapshot.data() || {};

  const person =
    personSnapshot.exists
      ? personSnapshot.data() || {}
      : {};

  const isOwner =
    organisation.ownerUid === uid ||
    workspace.ownerUid === uid;

  const isActivePerson =
    personSnapshot.exists &&
    person.active !== false &&
    cleanString(
      person.status,
    ).toLowerCase() !==
      "disabled";

  if (
    !isOwner &&
    !isActivePerson
  ) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this workspace.",
    );
  }

  return {
    ...refs,
    organisation,
    workspace,
    person,
  };
}

function validateReturnUrl(value) {
  const raw =
    cleanString(value);

  if (!raw) {
    throw new HttpsError(
      "invalid-argument",
      "Missing return URL.",
    );
  }

  let url;

  try {
    url = new URL(raw);
  } catch {
    throw new HttpsError(
      "invalid-argument",
      "Invalid return URL.",
    );
  }

  const hostname =
    url.hostname.toLowerCase();

  const isLocal =
    hostname === "localhost" ||
    hostname === "127.0.0.1";

  const isBantico =
    hostname === "bantico.com" ||
    hostname.endsWith(
      ".bantico.com",
    );

  if (
    !isLocal &&
    !isBantico
  ) {
    throw new HttpsError(
      "invalid-argument",
      "The X return URL must be a Bantico URL.",
    );
  }

  if (
    url.protocol !== "https:" &&
    !(
      isLocal &&
      url.protocol === "http:"
    )
  ) {
    throw new HttpsError(
      "invalid-argument",
      "The return URL must use HTTPS.",
    );
  }

  return url.toString();
}

async function readResponse(
  response,
) {
  const text =
    await response.text();

  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      message: text,
    };
  }
}

function zernioErrorMessage(
  payload,
  fallback,
) {
  return (
    cleanString(
      payload?.message,
    ) ||
    cleanString(
      payload?.error,
    ) ||
    fallback
  );
}

async function zernioRequest({
  apiKey,
  method = "GET",
  path,
  query,
  body,
}) {
  const url =
    new URL(
      `${ZERNIO_BASE_URL}${path}`,
    );

  for (
    const [key, value]
    of Object.entries(
      query || {},
    )
  ) {
    if (
      value === undefined ||
      value === null ||
      value === ""
    ) {
      continue;
    }

    url.searchParams.set(
      key,
      String(value),
    );
  }

  let response;

  try {
    response =
      await fetch(
        url.toString(),
        {
          method,
          headers: {
            Authorization:
              `Bearer ${apiKey}`,
            Accept:
              "application/json",
            ...(body
              ? {
                  "Content-Type":
                    "application/json",
                }
              : {}),
          },
          ...(body
            ? {
                body:
                  JSON.stringify(
                    body,
                  ),
              }
            : {}),
        },
      );
  } catch {
    throw new HttpsError(
      "unavailable",
      "Bantico could not reach Zernio.",
    );
  }

  const payload =
    await readResponse(
      response,
    );

  if (!response.ok) {
    const message =
      zernioErrorMessage(
        payload,
        `Zernio returned HTTP ${response.status}.`,
      );

    if (
      response.status === 402
    ) {
      throw new HttpsError(
        "resource-exhausted",
        message,
        {
          reason:
            cleanString(
              payload?.reason,
            ) ||
            null,
          dashboardUrl:
            cleanString(
              payload?.dashboard_url ||
              payload?.dashboardUrl,
            ) ||
            null,
        },
      );
    }

    if (
      response.status === 401
    ) {
      throw new HttpsError(
        "failed-precondition",
        "The Zernio API key is invalid or missing.",
      );
    }

    if (
      response.status === 403
    ) {
      throw new HttpsError(
        "permission-denied",
        message,
      );
    }

    if (
      response.status === 404
    ) {
      throw new HttpsError(
        "not-found",
        message,
      );
    }

    if (
      response.status === 429
    ) {
      throw new HttpsError(
        "resource-exhausted",
        "Too many Zernio requests. Please try again shortly.",
      );
    }

    throw new HttpsError(
      "internal",
      message,
    );
  }

  return payload || {};
}

function extractProfiles(payload) {
  if (
    Array.isArray(
      payload?.profiles,
    )
  ) {
    return payload.profiles;
  }

  if (
    Array.isArray(
      payload?.data?.profiles,
    )
  ) {
    return payload.data.profiles;
  }

  if (
    Array.isArray(
      payload?.data,
    )
  ) {
    return payload.data;
  }

  if (
    Array.isArray(payload)
  ) {
    return payload;
  }

  return [];
}

function extractAccounts(payload) {
  if (
    Array.isArray(
      payload?.accounts,
    )
  ) {
    return payload.accounts;
  }

  if (
    Array.isArray(
      payload?.data?.accounts,
    )
  ) {
    return payload.data.accounts;
  }

  if (
    Array.isArray(
      payload?.data,
    )
  ) {
    return payload.data;
  }

  if (
    Array.isArray(payload)
  ) {
    return payload;
  }

  return [];
}

function extractProfileId(payload) {
  const profile =
    payload?.profile ||
    payload?.data?.profile ||
    payload?.data ||
    {};

  return cleanString(
    profile?._id ||
    profile?.id ||
    payload?.profileId,
  );
}

function profileIdFromAccount(
  account,
) {
  if (
    typeof account?.profileId ===
    "string"
  ) {
    return cleanString(
      account.profileId,
    );
  }

  if (
    account?.profileId &&
    typeof account.profileId ===
      "object"
  ) {
    return cleanString(
      account.profileId._id ||
      account.profileId.id,
    );
  }

  return "";
}

function normalizeXAccount(
  account,
) {
  return {
    accountId:
      cleanString(
        account?._id ||
        account?.id ||
        account?.accountId,
      ),
    platform:
      cleanString(
        account?.platform,
      ).toLowerCase(),
    username:
      cleanString(
        account?.username ||
        account?.handle ||
        account?.screenName,
      ).replace(
        /^@/,
        "",
      ),
    displayName:
      cleanString(
        account?.displayName ||
        account?.name,
      ),
    profileUrl:
      cleanString(
        account?.profileUrl,
      ) ||
      null,
    profileId:
      profileIdFromAccount(
        account,
      ),
    isActive:
      account?.isActive !== false,
  };
}

async function readStoredProfileId(
  refs,
) {
  const snapshots =
    await Promise.all([
      refs.integrationRef.get(),
      refs.legacyTwitterIntegrationRef.get(),
      refs.redditIntegrationRef.get(),
    ]);

  for (
    const snapshot
    of snapshots
  ) {
    if (!snapshot.exists) {
      continue;
    }

    const data =
      snapshot.data() || {};

    const profileId =
      cleanString(
        data.zernioProfileId ||
        data.profileId,
      );

    if (profileId) {
      return profileId;
    }
  }

  return "";
}

async function findExistingProfile({
  apiKey,
  profileNames,
}) {
  const wanted =
    new Set(
      profileNames
        .map(cleanString)
        .filter(Boolean),
    );

  if (!wanted.size) {
    return null;
  }

  const response =
    await zernioRequest({
      apiKey,
      path:
        "/profiles",
      query: {
        includeOverLimit:
          true,
      },
    });

  const matched =
    extractProfiles(
      response,
    ).find(
      (profile) => {
        const name =
          cleanString(
            profile?.name,
          );

        const id =
          cleanString(
            profile?._id ||
            profile?.id,
          );

        return Boolean(
          id &&
          wanted.has(name),
        );
      },
    );

  if (!matched) {
    return null;
  }

  return {
    profileId:
      cleanString(
        matched?._id ||
        matched?.id,
      ),
    profileName:
      cleanString(
        matched?.name,
      ),
  };
}

async function saveProfileReady({
  integrationRef,
  profileId,
  profileName,
}) {
  await integrationRef.set(
    {
      provider:
        "zernio",
      platform:
        "twitter",
      banticoPlatform:
        "x",
      zernioProfileId:
        profileId,
      profileId,
      zernioProfileName:
        profileName ||
        null,
      connected:
        false,
      connectionStatus:
        "profile_ready",
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );
}

async function getOrCreateZernioProfile({
  apiKey,
  refs,
  workspace,
  workspaceId,
}) {
  const storedProfileId =
    await readStoredProfileId(
      refs,
    );

  if (storedProfileId) {
    await saveProfileReady({
      integrationRef:
        refs.integrationRef,
      profileId:
        storedProfileId,
      profileName:
        null,
    });

    return storedProfileId;
  }

  const workspaceName =
    cleanString(
      workspace.name ||
      workspace.businessName ||
      workspace.companyName,
    );

  const legacyProfileName =
    workspaceName
      ? `Bantico — ${workspaceName}`
      : `Bantico ${workspaceId.slice(0, 8)}`;

  const stableProfileName =
    workspaceName
      ? `Bantico — ${workspaceName} — ${workspaceId.slice(0, 8)}`
      : `Bantico ${workspaceId.slice(0, 8)}`;

  const existing =
    await findExistingProfile({
      apiKey,
      profileNames: [
        stableProfileName,
        legacyProfileName,
      ],
    });

  if (existing?.profileId) {
    await saveProfileReady({
      integrationRef:
        refs.integrationRef,
      profileId:
        existing.profileId,
      profileName:
        existing.profileName,
    });

    return existing.profileId;
  }

  const created =
    await zernioRequest({
      apiKey,
      method:
        "POST",
      path:
        "/profiles",
      body: {
        name:
          stableProfileName,
        description:
          "Bantico social integrations",
        color:
          "#7A74FF",
      },
    });

  const profileId =
    extractProfileId(
      created,
    );

  if (!profileId) {
    throw new HttpsError(
      "internal",
      "Zernio did not return a profile ID.",
    );
  }

  await saveProfileReady({
    integrationRef:
      refs.integrationRef,
    profileId,
    profileName:
      stableProfileName,
  });

  return profileId;
}

async function listConnectedXAccounts({
  apiKey,
  profileId,
}) {
  const response =
    await zernioRequest({
      apiKey,
      path:
        "/accounts",
      query: {
        profileId,
        platform:
          "twitter",
        status:
          "connected",
        includeOverLimit:
          true,
      },
    });

  return extractAccounts(
    response,
  )
    .map(
      normalizeXAccount,
    )
    .filter(
      (account) =>
        account.accountId &&
        account.isActive &&
        (
          account.platform ===
            "twitter" ||
          account.platform ===
            "x"
        ),
    );
}

async function saveConnectedState({
  refs,
  uid,
  profileId,
  account,
}) {
  const batch =
    db.batch();

  batch.set(
    refs.integrationRef,
    {
      provider:
        "zernio",
      platform:
        "twitter",
      banticoPlatform:
        "x",

      zernioProfileId:
        profileId,
      profileId,

      zernioAccountId:
        account.accountId,
      accountId:
        account.accountId,

      username:
        account.username ||
        null,
      xUsername:
        account.username ||
        null,
      displayName:
        account.displayName ||
        null,
      profileUrl:
        account.profileUrl ||
        null,

      connected:
        true,
      connectionStatus:
        "connected",

      connectedByUid:
        uid,
      connectedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    refs.workspaceRef,
    {
      xConnected:
        true,
      twitterConnected:
        true,
      xAccountId:
        account.accountId,
      twitterAccountId:
        account.accountId,
      xUsername:
        account.username ||
        null,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    refs.organisationRef,
    {
      xConnected:
        true,
      twitterConnected:
        true,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    refs.personRef,
    {
      xConnected:
        true,
      twitterConnected:
        true,
      xAccountId:
        account.accountId,
      xUsername:
        account.username ||
        null,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  await batch.commit();
}

const startZernioXConnect =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(
          request,
        );

      const organisationId =
        requireId(
          request.data
            ?.organisationId,
          "organisationId",
        );

      const workspaceId =
        requireId(
          request.data
            ?.workspaceId,
          "workspaceId",
        );

      const returnUrl =
        validateReturnUrl(
          request.data
            ?.returnUrl,
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Zernio API key is missing.",
        );
      }

      const refs =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const profileId =
        await getOrCreateZernioProfile({
          apiKey,
          refs,
          workspace:
            refs.workspace,
          workspaceId,
        });

      const connectResponse =
        await zernioRequest({
          apiKey,
          method:
            "GET",
          path:
            "/connect/twitter",
          query: {
            profileId,
            redirect_url:
              returnUrl,
          },
        });

      const authUrl =
        cleanString(
          connectResponse
            ?.authUrl ||
          connectResponse
            ?.url ||
          connectResponse
            ?.data
            ?.authUrl ||
          connectResponse
            ?.data
            ?.url,
        );

      if (!authUrl) {
        throw new HttpsError(
          "internal",
          "Zernio did not return an X authorization URL.",
        );
      }

      await refs.integrationRef.set(
        {
          provider:
            "zernio",
          platform:
            "twitter",
          banticoPlatform:
            "x",
          zernioProfileId:
            profileId,
          profileId,
          connected:
            false,
          connectionStatus:
            "oauth_started",
          oauthStartedByUid:
            uid,
          oauthStartedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      return {
        authUrl,
        profileId,
      };
    },
  );

const getMyZernioXConnection =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(
          request,
        );

      const organisationId =
        requireId(
          request.data
            ?.organisationId,
          "organisationId",
        );

      const workspaceId =
        requireId(
          request.data
            ?.workspaceId,
          "workspaceId",
        );

      const accountIdHint =
        cleanString(
          request.data
            ?.accountId,
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Zernio API key is missing.",
        );
      }

      const refs =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const integrationSnapshot =
        await refs.integrationRef.get();

      const integration =
        integrationSnapshot.exists
          ? integrationSnapshot.data() ||
            {}
          : {};

      const profileId =
        cleanString(
          integration
            .zernioProfileId ||
          integration
            .profileId,
        ) ||
        await readStoredProfileId(
          refs,
        );

      if (!profileId) {
        return {
          connected:
            false,
          accountId:
            null,
          username:
            null,
          displayName:
            null,
          profileId:
            null,
        };
      }

      const accounts =
        await listConnectedXAccounts({
          apiKey,
          profileId,
        });

      const storedAccountId =
        cleanString(
          integration
            .zernioAccountId ||
          integration
            .accountId,
        );

      const account =
        accounts.find(
          (item) =>
            accountIdHint &&
            item.accountId ===
              accountIdHint,
        ) ||
        accounts.find(
          (item) =>
            storedAccountId &&
            item.accountId ===
              storedAccountId,
        ) ||
        accounts[0];

      if (!account) {
        await refs.integrationRef.set(
          {
            connected:
              false,
            connectionStatus:
              "not_connected",
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        return {
          connected:
            false,
          accountId:
            null,
          username:
            null,
          displayName:
            null,
          profileId,
        };
      }

      await saveConnectedState({
        refs,
        uid,
        profileId,
        account,
      });

      return {
        connected:
          true,
        accountId:
          account.accountId,
        username:
          account.username ||
          null,
        displayName:
          account.displayName ||
          null,
        profileId,
      };
    },
  );

const disconnectMyZernioX =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(
          request,
        );

      const organisationId =
        requireId(
          request.data
            ?.organisationId,
          "organisationId",
        );

      const workspaceId =
        requireId(
          request.data
            ?.workspaceId,
          "workspaceId",
        );

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Zernio API key is missing.",
        );
      }

      const refs =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const integrationSnapshot =
        await refs.integrationRef.get();

      const integration =
        integrationSnapshot.exists
          ? integrationSnapshot.data() ||
            {}
          : {};

      const profileId =
        cleanString(
          integration
            .zernioProfileId ||
          integration
            .profileId,
        ) ||
        await readStoredProfileId(
          refs,
        );

      let accountId =
        cleanString(
          integration
            .zernioAccountId ||
          integration
            .accountId,
        );

      if (
        !accountId &&
        profileId
      ) {
        const accounts =
          await listConnectedXAccounts({
            apiKey,
            profileId,
          });

        accountId =
          accounts[0]
            ?.accountId ||
          "";
      }

      if (accountId) {
        await zernioRequest({
          apiKey,
          method:
            "DELETE",
          path:
            `/accounts/${encodeURIComponent(
              accountId,
            )}`,
        });
      }

      const batch =
        db.batch();

      batch.set(
        refs.integrationRef,
        {
          connected:
            false,
          connectionStatus:
            "disconnected",

          zernioAccountId:
            FieldValue.delete(),
          accountId:
            FieldValue.delete(),

          username:
            FieldValue.delete(),
          xUsername:
            FieldValue.delete(),
          displayName:
            FieldValue.delete(),
          profileUrl:
            FieldValue.delete(),

          disconnectedByUid:
            uid,
          disconnectedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        refs.workspaceRef,
        {
          xConnected:
            false,
          twitterConnected:
            false,
          xAccountId:
            FieldValue.delete(),
          twitterAccountId:
            FieldValue.delete(),
          xUsername:
            FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        refs.organisationRef,
        {
          xConnected:
            false,
          twitterConnected:
            false,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        refs.personRef,
        {
          xConnected:
            false,
          twitterConnected:
            false,
          xAccountId:
            FieldValue.delete(),
          xUsername:
            FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      await batch.commit();

      return {
        success:
          true,
        connected:
          false,
      };
    },
  );

module.exports = {
  startZernioXConnect,
  getMyZernioXConnection,
  disconnectMyZernioX,
};
