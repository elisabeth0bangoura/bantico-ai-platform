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

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : String(error);
}

function requireAuth(request) {
  const uid =
    request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to connect Reddit.",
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
      .doc("reddit");

  return {
    organisationRef,
    workspaceRef,
    personRef,
    integrationRef,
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
    person.status !== "disabled";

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
      "The Reddit return URL must be a Bantico URL.",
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

function getZernioErrorMessage(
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
  } catch (error) {
    throw new HttpsError(
      "unavailable",
      "Bantico could not reach Zernio.",
      {
        originalError:
          getErrorMessage(
            error,
          ),
      },
    );
  }

  const payload =
    await readResponse(
      response,
    );

  if (!response.ok) {
    const fallback =
      `Zernio returned HTTP ${response.status}.`;

    const message =
      getZernioErrorMessage(
        payload,
        fallback,
      );

    if (
      response.status === 401
    ) {
      throw new HttpsError(
        "failed-precondition",
        "The Zernio API key is invalid or missing.",
      );
    }

    if (
      response.status === 402
    ) {
      throw new HttpsError(
        "resource-exhausted",
        message,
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

function extractProfileId(
  payload,
) {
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

function extractAccounts(
  payload,
) {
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

function normalizeRedditAccount(
  account,
) {
  const accountId =
    cleanString(
      account?._id ||
      account?.id ||
      account?.accountId,
    );

  const username =
    cleanString(
      account?.username ||
      account?.displayName ||
      account?.name,
    ).replace(
      /^u\//i,
      "",
    );

  const platform =
    cleanString(
      account?.platform,
    ).toLowerCase();

  let profileId = "";

  if (
    typeof account?.profileId ===
    "string"
  ) {
    profileId =
      cleanString(
        account.profileId,
      );
  } else if (
    account?.profileId &&
    typeof account.profileId ===
    "object"
  ) {
    profileId =
      cleanString(
        account.profileId._id ||
        account.profileId.id,
      );
  }

  return {
    accountId,
    username,
    platform,
    profileId,
    profileUrl:
      cleanString(
        account?.profileUrl,
      ) || null,
    displayName:
      cleanString(
        account?.displayName,
      ) || null,
  };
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

  if (Array.isArray(payload)) {
    return payload;
  }

  return [];
}

async function findExistingZernioProfile({
  apiKey,
  profileNames,
}) {
  const wantedNames =
    new Set(
      profileNames
        .map(cleanString)
        .filter(Boolean),
    );

  if (wantedNames.size === 0) {
    return null;
  }

  const response =
    await zernioRequest({
      apiKey,
      method: "GET",
      path: "/profiles",
      query: {
        includeOverLimit: true,
      },
    });

  const profile =
    extractProfiles(response)
      .find((item) => {
        const id =
          cleanString(
            item?._id ||
            item?.id,
          );

        const name =
          cleanString(
            item?.name,
          );

        return Boolean(
          id &&
          name &&
          wantedNames.has(name),
        );
      });

  if (!profile) {
    return null;
  }

  const profileId =
    cleanString(
      profile?._id ||
      profile?.id,
    );

  if (!profileId) {
    return null;
  }

  return {
    profileId,
    profileName:
      cleanString(
        profile?.name,
      ),
  };
}

async function saveProfileReady({
  integrationRef,
  profileId,
  profileName,
  reused,
}) {
  await integrationRef.set(
    {
      provider:
        "zernio",
      platform:
        "reddit",
      zernioProfileId:
        profileId,
      profileId,
      zernioProfileName:
        profileName || null,
      connected:
        false,
      connectionStatus:
        "profile_ready",
      profileReused:
        reused === true,
      profileResolvedAt:
        FieldValue.serverTimestamp(),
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
  integrationRef,
  workspace,
  workspaceId,
}) {
  const snapshot =
    await integrationRef.get();

  if (snapshot.exists) {
    const existing =
      snapshot.data() || {};

    const existingProfileId =
      cleanString(
        existing.zernioProfileId ||
        existing.profileId,
      );

    if (existingProfileId) {
      return existingProfileId;
    }
  }

  const workspaceName =
    cleanString(
      workspace.name ||
      workspace.businessName,
    );

  /*
   * OLD versions used only the workspace name, for example:
   *   Bantico — Acme
   *
   * That can collide when onboarding is restarted or a new workspace
   * has the same name. Keep the legacy name so we can recover an
   * already-created Zernio profile, but use a stable workspace-id suffix
   * for all new profiles.
   */
  const legacyProfileName =
    workspaceName
      ? `Bantico — ${workspaceName}`
      : `Bantico ${workspaceId.slice(0, 8)}`;

  const stableProfileName =
    workspaceName
      ? `Bantico — ${workspaceName} — ${workspaceId.slice(0, 8)}`
      : `Bantico ${workspaceId.slice(0, 8)}`;

  /*
   * Firestore may have lost/not yet stored the Zernio profile id while
   * Zernio already has the profile. Reuse it instead of blindly POSTing
   * /profiles and getting "A profile with this name already exists".
   */
  const existingProfile =
    await findExistingZernioProfile({
      apiKey,
      profileNames: [
        stableProfileName,
        legacyProfileName,
      ],
    });

  if (existingProfile) {
    await saveProfileReady({
      integrationRef,
      profileId:
        existingProfile.profileId,
      profileName:
        existingProfile.profileName,
      reused: true,
    });

    return existingProfile.profileId;
  }

  let response;

  try {
    response =
      await zernioRequest({
        apiKey,
        method: "POST",
        path: "/profiles",
        body: {
          name:
            stableProfileName,
          description:
            "Bantico Reddit integration",
          color:
            "#7A74FF",
        },
      });
  } catch (error) {
    /*
     * Handles a race/retry where another request created the profile
     * between our GET /profiles and POST /profiles.
     */
    const message =
      getErrorMessage(error);

    if (
      /profile.*already exists|already exists.*profile/i.test(
        message,
      )
    ) {
      const racedProfile =
        await findExistingZernioProfile({
          apiKey,
          profileNames: [
            stableProfileName,
            legacyProfileName,
          ],
        });

      if (racedProfile) {
        await saveProfileReady({
          integrationRef,
          profileId:
            racedProfile.profileId,
          profileName:
            racedProfile.profileName,
          reused: true,
        });

        return racedProfile.profileId;
      }
    }

    throw error;
  }

  const profileId =
    extractProfileId(
      response,
    );

  if (!profileId) {
    throw new HttpsError(
      "internal",
      "Zernio did not return a profile ID.",
    );
  }

  await saveProfileReady({
    integrationRef,
    profileId,
    profileName:
      stableProfileName,
    reused: false,
  });

  return profileId;
}

async function listConnectedRedditAccounts({
  apiKey,
  profileId,
}) {
  const response =
    await zernioRequest({
      apiKey,
      method:
        "GET",
      path:
        "/accounts",
      query: {
        profileId,
        platform:
          "reddit",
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
      normalizeRedditAccount,
    )
    .filter(
      (account) =>
        account.accountId &&
        (
          !account.platform ||
          account.platform ===
            "reddit"
        ),
    );
}

async function saveConnectedState({
  organisationRef,
  workspaceRef,
  personRef,
  integrationRef,
  uid,
  profileId,
  account,
}) {
  const batch =
    db.batch();

  batch.set(
    integrationRef,
    {
      provider:
        "zernio",
      platform:
        "reddit",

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
      redditUsername:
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
    workspaceRef,
    {
      redditConnected:
        true,
      redditAccountId:
        account.accountId,
      redditUsername:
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
    organisationRef,
    {
      redditConnected:
        true,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    personRef,
    {
      redditConnected:
        true,
      redditAccountId:
        account.accountId,
      redditUsername:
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

const startZernioRedditConnect =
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

      const {
        integrationRef,
        workspace,
      } =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const profileId =
        await getOrCreateZernioProfile({
          apiKey,
          integrationRef,
          workspace,
          workspaceId,
        });

      const connectResponse =
        await zernioRequest({
          apiKey,
          method:
            "GET",
          path:
            "/connect/reddit",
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
          "Zernio did not return a Reddit authorization URL.",
        );
      }

      await integrationRef.set(
        {
          provider:
            "zernio",
          platform:
            "reddit",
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

const getMyZernioRedditConnection =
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

      const {
        organisationRef,
        workspaceRef,
        personRef,
        integrationRef,
      } =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const integrationSnapshot =
        await integrationRef.get();

      if (
        !integrationSnapshot.exists
      ) {
        return {
          connected:
            false,
          accountId:
            null,
          username:
            null,
          profileId:
            null,
        };
      }

      const integration =
        integrationSnapshot.data() ||
        {};

      const profileId =
        cleanString(
          integration
            .zernioProfileId ||
          integration
            .profileId,
        );

      if (!profileId) {
        return {
          connected:
            false,
          accountId:
            null,
          username:
            null,
          profileId:
            null,
        };
      }

      const accounts =
        await listConnectedRedditAccounts({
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
            item.accountId ===
            storedAccountId,
        ) ||
        accounts[0];

      if (!account) {
        const batch =
          db.batch();

        batch.set(
          integrationRef,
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

        batch.set(
          workspaceRef,
          {
            redditConnected:
              false,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        batch.set(
          personRef,
          {
            redditConnected:
              false,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge: true,
          },
        );

        await batch.commit();

        return {
          connected:
            false,
          accountId:
            null,
          username:
            null,
          profileId,
        };
      }

      await saveConnectedState({
        organisationRef,
        workspaceRef,
        personRef,
        integrationRef,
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
        profileId,
      };
    },
  );

const disconnectMyZernioReddit =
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

      const {
        organisationRef,
        workspaceRef,
        personRef,
        integrationRef,
      } =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const integrationSnapshot =
        await integrationRef.get();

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
        );

      const storedAccountId =
        cleanString(
          integration
            .zernioAccountId ||
          integration
            .accountId,
        );

      let accountId =
        storedAccountId;

      if (
        !accountId &&
        profileId
      ) {
        const accounts =
          await listConnectedRedditAccounts({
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
        integrationRef,
        {
          connected:
            false,
          connectionStatus:
            "disconnected",

          zernioAccountId:
            FieldValue.delete(),
          accountId:
            FieldValue.delete(),

          redditUsername:
            FieldValue.delete(),
          username:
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
        workspaceRef,
        {
          redditConnected:
            false,
          redditAccountId:
            FieldValue.delete(),
          redditUsername:
            FieldValue.delete(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        organisationRef,
        {
          redditConnected:
            false,
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      batch.set(
        personRef,
        {
          redditConnected:
            false,
          redditAccountId:
            FieldValue.delete(),
          redditUsername:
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
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,
};
