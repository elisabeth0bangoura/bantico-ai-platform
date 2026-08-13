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

function cleanString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function getErrorMessage(error) {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

async function readResponse(response) {
  const text = await response.text();

  if (!text) return null;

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
    cleanString(payload?.message) ||
    cleanString(payload?.error) ||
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
  const url = new URL(
    `${ZERNIO_BASE_URL}${path}`,
  );

  if (query) {
    for (
      const [key, value] of
      Object.entries(query)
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
  }

  let response;

  try {
    response = await fetch(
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
                JSON.stringify(body),
            }
          : {}),
      },
    );
  } catch (error) {
    throw new HttpsError(
      "unavailable",
      "Bantico could not reach the Reddit connection service.",
      {
        originalError:
          getErrorMessage(error),
      },
    );
  }

  const payload =
    await readResponse(response);

  if (!response.ok) {
    if (response.status === 401) {
      throw new HttpsError(
        "failed-precondition",
        "The Reddit connection service is not configured correctly.",
      );
    }

    if (response.status === 402) {
      throw new HttpsError(
        "resource-exhausted",
        zernioErrorMessage(
          payload,
          "The connected-account limit has been reached.",
        ),
      );
    }

    if (response.status === 403) {
      throw new HttpsError(
        "permission-denied",
        zernioErrorMessage(
          payload,
          "Reddit connection permission was denied.",
        ),
      );
    }

    if (response.status === 404) {
      throw new HttpsError(
        "not-found",
        zernioErrorMessage(
          payload,
          "The Reddit connection could not be found.",
        ),
      );
    }

    if (response.status === 429) {
      throw new HttpsError(
        "resource-exhausted",
        "Too many Reddit connection requests. Please try again shortly.",
      );
    }

    throw new HttpsError(
      "internal",
      zernioErrorMessage(
        payload,
        `The Reddit connection service returned HTTP ${response.status}.`,
      ),
    );
  }

  return payload || {};
}

function requireAuth(request) {
  if (!request.auth?.uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to connect Reddit.",
    );
  }

  return request.auth.uid;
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

  const isLocal =
    url.hostname === "localhost" ||
    url.hostname === "127.0.0.1";

  if (
    url.protocol !== "https:" &&
    !(isLocal && url.protocol === "http:")
  ) {
    throw new HttpsError(
      "invalid-argument",
      "The return URL must use HTTPS.",
    );
  }

  return url.toString();
}

function getSyncRef(uid) {
  return db
    .collection("users")
    .doc(uid)
    .collection("integrationSyncs")
    .doc("zernioReddit");
}

async function getOrCreateZernioProfile({
  uid,
  apiKey,
}) {
  const syncRef =
    getSyncRef(uid);

  const snapshot =
    await syncRef.get();

  if (snapshot.exists) {
    const existing =
      snapshot.data() || {};

    const profileId =
      cleanString(
        existing.zernioProfileId ||
        existing.profileId,
      );

    if (profileId) {
      return {
        profileId,
        syncRef,
      };
    }
  }

  const profileResponse =
    await zernioRequest({
      apiKey,
      method: "POST",
      path: "/profiles",
      body: {
        name:
          `Bantico ${uid.slice(0, 8)}`,
        description:
          "Bantico customer social integrations",
        color:
          "#7A74FF",
      },
    });

  const profile =
    profileResponse?.profile ||
    profileResponse?.data?.profile ||
    profileResponse?.data ||
    {};

  const profileId =
    cleanString(
      profile?._id ||
      profile?.id ||
      profileResponse?.profileId,
    );

  if (!profileId) {
    throw new HttpsError(
      "internal",
      "The Reddit connection service did not return a profile ID.",
    );
  }

  await syncRef.set(
    {
      provider: "zernio",
      platform: "reddit",
      zernioProfileId:
        profileId,
      profileId,
      connectionStatus:
        "profile_ready",
      updatedAt:
        FieldValue.serverTimestamp(),
      createdAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  return {
    profileId,
    syncRef,
  };
}

function extractAccounts(payload) {
  if (
    Array.isArray(payload?.accounts)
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
    Array.isArray(payload?.data)
  ) {
    return payload.data;
  }

  if (Array.isArray(payload)) {
    return payload;
  }

  return [];
}

function normalizeRedditAccount(account) {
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
    ).replace(/^u\//i, "");

  const platform =
    cleanString(
      account?.platform,
    ).toLowerCase();

  const profileId =
    cleanString(
      account?.profileId ||
      account?.profile?._id ||
      account?.profile?.id,
    );

  return {
    accountId,
    username,
    platform,
    profileId,
  };
}

async function listConnectedRedditAccounts({
  apiKey,
  profileId,
}) {
  const response =
    await zernioRequest({
      apiKey,
      method: "GET",
      path: "/accounts",
      query: {
        profileId,
        platform: "reddit",
        status: "connected",
        includeOverLimit: "true",
      },
    });

  return extractAccounts(response)
    .map(normalizeRedditAccount)
    .filter(
      (account) =>
        account.accountId &&
        (!account.platform ||
          account.platform ===
            "reddit"),
    );
}

const startZernioRedditConnect =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(request);

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Reddit connection service is not configured.",
        );
      }

      const returnUrl =
        validateReturnUrl(
          request.data?.returnUrl,
        );

      const {
        profileId,
        syncRef,
      } =
        await getOrCreateZernioProfile({
          uid,
          apiKey,
        });

      const connectResponse =
        await zernioRequest({
          apiKey,
          method: "GET",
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
          connectResponse?.authUrl ||
          connectResponse?.url ||
          connectResponse?.data?.authUrl ||
          connectResponse?.data?.url,
        );

      if (!authUrl) {
        throw new HttpsError(
          "internal",
          "The Reddit connection service did not return an authorization URL.",
        );
      }

      await syncRef.set(
        {
          provider: "zernio",
          platform: "reddit",
          zernioProfileId:
            profileId,
          profileId,
          connectionStatus:
            "oauth_started",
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
      region: "europe-west1",
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(request);

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Reddit connection service is not configured.",
        );
      }

      const syncRef =
        getSyncRef(uid);

      const snapshot =
        await syncRef.get();

      if (!snapshot.exists) {
        return {
          connected: false,
          accountId: null,
          username: null,
          profileId: null,
        };
      }

      const syncData =
        snapshot.data() || {};

      const profileId =
        cleanString(
          syncData.zernioProfileId ||
          syncData.profileId,
        );

      if (!profileId) {
        return {
          connected: false,
          accountId: null,
          username: null,
          profileId: null,
        };
      }

      const accounts =
        await listConnectedRedditAccounts({
          apiKey,
          profileId,
        });

      const account =
        accounts[0];

      if (!account) {
        await syncRef.set(
          {
            connected: false,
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
          connected: false,
          accountId: null,
          username: null,
          profileId,
        };
      }

      await syncRef.set(
        {
          provider: "zernio",
          platform: "reddit",
          zernioProfileId:
            profileId,
          profileId,

          // Existing Bantico Reddit code already reads requestedAccountId.
          requestedAccountId:
            account.accountId,
          accountId:
            account.accountId,
          zernioAccountId:
            account.accountId,

          redditUsername:
            account.username || null,
          username:
            account.username || null,

          connected: true,
          connectionStatus:
            "connected",
          connectedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      return {
        connected: true,
        accountId:
          account.accountId,
        username:
          account.username || null,
        profileId,
      };
    },
  );

const disconnectMyZernioReddit =
  onCall(
    {
      region: "europe-west1",
      timeoutSeconds: 60,
      memory: "256MiB",
      secrets: [
        ZERNIO_API_KEY,
      ],
    },
    async (request) => {
      const uid =
        requireAuth(request);

      const apiKey =
        ZERNIO_API_KEY.value();

      if (!apiKey) {
        throw new HttpsError(
          "failed-precondition",
          "The Reddit connection service is not configured.",
        );
      }

      const syncRef =
        getSyncRef(uid);

      const snapshot =
        await syncRef.get();

      if (!snapshot.exists) {
        return {
          success: true,
          connected: false,
        };
      }

      const syncData =
        snapshot.data() || {};

      const profileId =
        cleanString(
          syncData.zernioProfileId ||
          syncData.profileId,
        );

      if (!profileId) {
        return {
          success: true,
          connected: false,
        };
      }

      const accounts =
        await listConnectedRedditAccounts({
          apiKey,
          profileId,
        });

      const storedAccountId =
        cleanString(
          syncData.requestedAccountId ||
          syncData.accountId ||
          syncData.zernioAccountId,
        );

      const account =
        accounts.find(
          (candidate) =>
            candidate.accountId ===
            storedAccountId,
        ) ||
        accounts[0];

      if (account?.accountId) {
        await zernioRequest({
          apiKey,
          method: "DELETE",
          path:
            `/accounts/${encodeURIComponent(
              account.accountId,
            )}`,
        });
      }

      await syncRef.set(
        {
          connected: false,
          connectionStatus:
            "disconnected",

          requestedAccountId:
            FieldValue.delete(),
          accountId:
            FieldValue.delete(),
          zernioAccountId:
            FieldValue.delete(),
          redditUsername:
            FieldValue.delete(),
          username:
            FieldValue.delete(),

          disconnectedAt:
            FieldValue.serverTimestamp(),
          updatedAt:
            FieldValue.serverTimestamp(),
        },
        {
          merge: true,
        },
      );

      return {
        success: true,
        connected: false,
      };
    },
  );

module.exports = {
  startZernioRedditConnect,
  getMyZernioRedditConnection,
  disconnectMyZernioReddit,
};
