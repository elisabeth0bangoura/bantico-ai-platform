"use strict";

const crypto = require("crypto");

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
  onRequest,
} = require("firebase-functions/v2/https");

if (getApps().length === 0) {
  initializeApp();
}

const db = getFirestore();

const GOOGLE_GMAIL_CLIENT_ID =
  defineSecret("GOOGLE_GMAIL_CLIENT_ID");

const GOOGLE_GMAIL_CLIENT_SECRET =
  defineSecret("GOOGLE_GMAIL_CLIENT_SECRET");

const REGION =
  "europe-west3";

const GMAIL_SCOPE =
  "https://www.googleapis.com/auth/gmail.modify";

const GOOGLE_AUTH_URL =
  "https://accounts.google.com/o/oauth2/v2/auth";

const GOOGLE_TOKEN_URL =
  "https://oauth2.googleapis.com/token";

const GOOGLE_REVOKE_URL =
  "https://oauth2.googleapis.com/revoke";

const GMAIL_PROFILE_URL =
  "https://gmail.googleapis.com/gmail/v1/users/me/profile";

const STATE_TTL_MS =
  10 * 60 * 1000;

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
      "You must be signed in to connect Gmail.",
    );
  }

  return uid;
}

function requireId(value, name) {
  const id =
    cleanString(value);

  if (
    !id ||
    id.length > 300 ||
    id.includes("/")
  ) {
    throw new HttpsError(
      "invalid-argument",
      `${name} is invalid.`,
    );
  }

  return id;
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

  const host =
    url.hostname.toLowerCase();

  const local =
    host === "localhost" ||
    host === "127.0.0.1";

  const bantico =
    host === "bantico.com" ||
    host.endsWith(".bantico.com");

  if (!local && !bantico) {
    throw new HttpsError(
      "invalid-argument",
      "Return URL must be localhost or a Bantico domain.",
    );
  }

  if (
    url.protocol !== "https:" &&
    !(local && url.protocol === "http:")
  ) {
    throw new HttpsError(
      "invalid-argument",
      "Return URL must use HTTPS.",
    );
  }

  return url.toString();
}

function getProjectId() {
  return (
    process.env.GCLOUD_PROJECT ||
    process.env.GCP_PROJECT ||
    process.env.GOOGLE_CLOUD_PROJECT ||
    ""
  );
}

function getCallbackUrl() {
  const projectId =
    getProjectId();

  if (!projectId) {
    throw new Error(
      "Firebase project ID is unavailable.",
    );
  }

  return (
    `https://${REGION}-${projectId}` +
    ".cloudfunctions.net/gmailOAuthCallback"
  );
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
      .doc("gmail");

  /*
   * Keep OAuth tokens OUTSIDE the client-readable workspace tree.
   * Do not add client Firestore rules for this collection.
   */
  const privateTokenRef =
    db
      .collection("PrivateIntegrationTokens")
      .doc(
        `${organisationId}__${workspaceId}__${uid}__gmail`,
      );

  return {
    organisationRef,
    workspaceRef,
    personRef,
    integrationRef,
    privateTokenRef,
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
    organisationSnap,
    workspaceSnap,
    personSnap,
  ] = await Promise.all([
    refs.organisationRef.get(),
    refs.workspaceRef.get(),
    refs.personRef.get(),
  ]);

  if (
    !organisationSnap.exists ||
    !workspaceSnap.exists
  ) {
    throw new HttpsError(
      "not-found",
      "Workspace not found.",
    );
  }

  const organisation =
    organisationSnap.data() || {};

  const workspace =
    workspaceSnap.data() || {};

  const person =
    personSnap.exists
      ? personSnap.data() || {}
      : {};

  const owner =
    organisation.ownerUid === uid ||
    workspace.ownerUid === uid;

  const activePerson =
    personSnap.exists &&
    person.active !== false &&
    person.status !== "disabled";

  if (!owner && !activePerson) {
    throw new HttpsError(
      "permission-denied",
      "You do not have access to this workspace.",
    );
  }

  return refs;
}

async function parseJson(response) {
  const text =
    await response.text();

  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return {
      raw: text,
    };
  }
}

async function exchangeCode({
  code,
  clientId,
  clientSecret,
}) {
  const body =
    new URLSearchParams({
      code,
      client_id:
        clientId,
      client_secret:
        clientSecret,
      redirect_uri:
        getCallbackUrl(),
      grant_type:
        "authorization_code",
    });

  const response =
    await fetch(
      GOOGLE_TOKEN_URL,
      {
        method: "POST",
        headers: {
          "Content-Type":
            "application/x-www-form-urlencoded",
        },
        body:
          body.toString(),
      },
    );

  const data =
    await parseJson(response);

  if (!response.ok) {
    throw new Error(
      cleanString(
        data.error_description,
      ) ||
      cleanString(
        data.error,
      ) ||
      "Google token exchange failed.",
    );
  }

  return data;
}

async function refreshAccessToken({
  refreshToken,
  clientId,
  clientSecret,
}) {
  const body =
    new URLSearchParams({
      refresh_token:
        refreshToken,
      client_id:
        clientId,
      client_secret:
        clientSecret,
      grant_type:
        "refresh_token",
    });

  const response =
    await fetch(
      GOOGLE_TOKEN_URL,
      {
        method: "POST",
        headers: {
          "Content-Type":
            "application/x-www-form-urlencoded",
        },
        body:
          body.toString(),
      },
    );

  const data =
    await parseJson(response);

  if (!response.ok) {
    throw new Error(
      cleanString(
        data.error_description,
      ) ||
      cleanString(
        data.error,
      ) ||
      "Could not refresh Gmail access.",
    );
  }

  return data;
}

async function fetchGmailProfile(
  accessToken,
) {
  const response =
    await fetch(
      GMAIL_PROFILE_URL,
      {
        headers: {
          Authorization:
            `Bearer ${accessToken}`,
          Accept:
            "application/json",
        },
      },
    );

  const data =
    await parseJson(response);

  if (!response.ok) {
    throw new Error(
      cleanString(
        data.error?.message,
      ) ||
      "Could not verify the Gmail account.",
    );
  }

  const email =
    cleanString(
      data.emailAddress,
    );

  if (!email) {
    throw new Error(
      "Gmail did not return an email address.",
    );
  }

  return {
    email,
    messagesTotal:
      Number(
        data.messagesTotal,
      ) || 0,
    threadsTotal:
      Number(
        data.threadsTotal,
      ) || 0,
    historyId:
      cleanString(
        data.historyId,
      ) || null,
  };
}

async function writeConnected({
  refs,
  uid,
  email,
  accessToken,
  refreshToken,
  expiresIn,
  scope,
  tokenType,
}) {
  const batch =
    db.batch();

  batch.set(
    refs.privateTokenRef,
    {
      provider:
        "google",
      platform:
        "gmail",
      uid,
      accessToken,

      ...(refreshToken
        ? {
            refreshToken,
          }
        : {}),

      expiresAtMs:
        Date.now() +
        (
          Number(
            expiresIn,
          ) || 3600
        ) *
          1000,

      scope:
        cleanString(scope) ||
        GMAIL_SCOPE,

      tokenType:
        cleanString(tokenType) ||
        "Bearer",

      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  batch.set(
    refs.integrationRef,
    {
      provider:
        "google",
      platform:
        "gmail",
      connected:
        true,
      connectionStatus:
        "connected",
      email,
      scope:
        GMAIL_SCOPE,

      /*
       * gmail.modify covers reading, composing/sending,
       * drafts, replies, and label/message modification.
       */
      capabilities: {
        read: true,
        compose: true,
        drafts: true,
        send: true,
        reply: true,
        modify: true,
      },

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
      gmailConnected:
        true,
      gmailEmail:
        email,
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
      gmailConnected:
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
      gmailConnected:
        true,
      gmailEmail:
        email,
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  await batch.commit();
}

async function clearConnected({
  refs,
  uid,
}) {
  const batch =
    db.batch();

  batch.delete(
    refs.privateTokenRef,
  );

  batch.set(
    refs.integrationRef,
    {
      connected:
        false,
      connectionStatus:
        "disconnected",
      email:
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
      gmailConnected:
        false,
      gmailEmail:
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
      gmailConnected:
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
      gmailConnected:
        false,
      gmailEmail:
        FieldValue.delete(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge: true,
    },
  );

  await batch.commit();
}

async function verifyConnection({
  organisationId,
  workspaceId,
  uid,
  clientId,
  clientSecret,
}) {
  const refs =
    await requireWorkspaceAccess({
      organisationId,
      workspaceId,
      uid,
    });

  const tokenSnap =
    await refs.privateTokenRef.get();

  if (!tokenSnap.exists) {
    return {
      connected:
        false,
      email:
        null,
      refs,
    };
  }

  const tokenData =
    tokenSnap.data() || {};

  let accessToken =
    cleanString(
      tokenData.accessToken,
    );

  const refreshToken =
    cleanString(
      tokenData.refreshToken,
    );

  const expiresAtMs =
    Number(
      tokenData.expiresAtMs,
    ) || 0;

  if (
    !accessToken ||
    expiresAtMs <
      Date.now() + 60_000
  ) {
    if (!refreshToken) {
      await clearConnected({
        refs,
        uid,
      });

      return {
        connected:
          false,
        email:
          null,
        refs,
      };
    }

    const refreshed =
      await refreshAccessToken({
        refreshToken,
        clientId,
        clientSecret,
      });

    accessToken =
      cleanString(
        refreshed.access_token,
      );

    if (!accessToken) {
      throw new Error(
        "Google did not return a refreshed access token.",
      );
    }

    await refs.privateTokenRef.set(
      {
        accessToken,
        expiresAtMs:
          Date.now() +
          (
            Number(
              refreshed.expires_in,
            ) || 3600
          ) *
            1000,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    );
  }

  const profile =
    await fetchGmailProfile(
      accessToken,
    );

  await Promise.all([
    refs.integrationRef.set(
      {
        connected: true,
        connectionStatus:
          "connected",
        email:
          profile.email,
        provider:
          "google",
        platform:
          "gmail",
        scope:
          GMAIL_SCOPE,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    ),

    refs.workspaceRef.set(
      {
        gmailConnected:
          true,
        gmailEmail:
          profile.email,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    ),

    refs.personRef.set(
      {
        gmailConnected:
          true,
        gmailEmail:
          profile.email,
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge: true,
      },
    ),
  ]);

  return {
    connected:
      true,
    email:
      profile.email,
    refs,
  };
}

const startGmailOAuth =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        GOOGLE_GMAIL_CLIENT_ID,
        GOOGLE_GMAIL_CLIENT_SECRET,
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

      await requireWorkspaceAccess({
        organisationId,
        workspaceId,
        uid,
      });

      const clientId =
        GOOGLE_GMAIL_CLIENT_ID.value();

      if (!clientId) {
        throw new HttpsError(
          "failed-precondition",
          "GOOGLE_GMAIL_CLIENT_ID is missing.",
        );
      }

      const state =
        crypto
          .randomBytes(32)
          .toString("hex");

      await db
        .collection("OAuthStates")
        .doc(state)
        .set({
          provider:
            "google",
          platform:
            "gmail",
          uid,
          organisationId,
          workspaceId,
          returnUrl,
          expiresAtMs:
            Date.now() +
            STATE_TTL_MS,
          createdAt:
            FieldValue.serverTimestamp(),
        });

      const params =
        new URLSearchParams({
          client_id:
            clientId,
          redirect_uri:
            getCallbackUrl(),
          response_type:
            "code",
          scope:
            GMAIL_SCOPE,

          // Required so Bantico gets a refresh token for background sync.
          access_type:
            "offline",

          // Helps reconnects return a refresh token.
          prompt:
            "consent",

          include_granted_scopes:
            "true",

          state,
        });

      return {
        authUrl:
          `${GOOGLE_AUTH_URL}?${params.toString()}`,
      };
    },
  );

const gmailOAuthCallback =
  onRequest(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        GOOGLE_GMAIL_CLIENT_ID,
        GOOGLE_GMAIL_CLIENT_SECRET,
      ],
    },
    async (req, res) => {
      const state =
        cleanString(
          req.query.state,
        );

      const code =
        cleanString(
          req.query.code,
        );

      const googleError =
        cleanString(
          req.query.error,
        );

      if (!state) {
        res
          .status(400)
          .send(
            "Missing OAuth state.",
          );
        return;
      }

      const stateRef =
        db
          .collection("OAuthStates")
          .doc(state);

      const stateSnap =
        await stateRef.get();

      if (!stateSnap.exists) {
        res
          .status(400)
          .send(
            "Invalid or expired OAuth state.",
          );
        return;
      }

      const stateData =
        stateSnap.data() || {};

      // One-time use.
      await stateRef.delete();

      const returnUrl =
        cleanString(
          stateData.returnUrl,
        );

      if (
        !returnUrl ||
        Number(
          stateData.expiresAtMs,
        ) < Date.now()
      ) {
        res
          .status(400)
          .send(
            "OAuth state expired.",
          );
        return;
      }

      const redirect =
        new URL(
          returnUrl,
        );

      if (googleError) {
        redirect.searchParams.set(
          "gmail",
          "error",
        );
        redirect.searchParams.set(
          "reason",
          googleError,
        );

        res.redirect(
          302,
          redirect.toString(),
        );
        return;
      }

      if (!code) {
        redirect.searchParams.set(
          "gmail",
          "error",
        );
        redirect.searchParams.set(
          "reason",
          "missing_code",
        );

        res.redirect(
          302,
          redirect.toString(),
        );
        return;
      }

      try {
        const uid =
          requireId(
            stateData.uid,
            "uid",
          );

        const organisationId =
          requireId(
            stateData.organisationId,
            "organisationId",
          );

        const workspaceId =
          requireId(
            stateData.workspaceId,
            "workspaceId",
          );

        const refs =
          await requireWorkspaceAccess({
            organisationId,
            workspaceId,
            uid,
          });

        const tokenData =
          await exchangeCode({
            code,
            clientId:
              GOOGLE_GMAIL_CLIENT_ID.value(),
            clientSecret:
              GOOGLE_GMAIL_CLIENT_SECRET.value(),
          });

        const accessToken =
          cleanString(
            tokenData.access_token,
          );

        const refreshToken =
          cleanString(
            tokenData.refresh_token,
          );

        if (!accessToken) {
          throw new Error(
            "Google did not return an access token.",
          );
        }

        /*
         * On a brand-new connection we require a refresh token,
         * because Bantico needs Gmail when the user is offline.
         */
        if (!refreshToken) {
          const existing =
            await refs.privateTokenRef.get();

          if (
            !existing.exists ||
            !cleanString(
              existing.data()
                ?.refreshToken,
            )
          ) {
            throw new Error(
              "Google did not return a refresh token. Disconnect Bantico from your Google Account permissions and connect again.",
            );
          }
        }

        const profile =
          await fetchGmailProfile(
            accessToken,
          );

        await writeConnected({
          refs,
          uid,
          email:
            profile.email,
          accessToken,
          refreshToken,
          expiresIn:
            tokenData.expires_in,
          scope:
            tokenData.scope,
          tokenType:
            tokenData.token_type,
        });

        redirect.searchParams.set(
          "gmail",
          "connected",
        );

        redirect.searchParams.set(
          "email",
          profile.email,
        );

        res.redirect(
          302,
          redirect.toString(),
        );
      } catch (error) {
        console.error(
          "Gmail OAuth callback failed:",
          error,
        );

        redirect.searchParams.set(
          "gmail",
          "error",
        );

        redirect.searchParams.set(
          "reason",
          error instanceof Error
            ? error.message
            : "oauth_failed",
        );

        res.redirect(
          302,
          redirect.toString(),
        );
      }
    },
  );

const getGmailConnection =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        GOOGLE_GMAIL_CLIENT_ID,
        GOOGLE_GMAIL_CLIENT_SECRET,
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

      try {
        const result =
          await verifyConnection({
            organisationId,
            workspaceId,
            uid,
            clientId:
              GOOGLE_GMAIL_CLIENT_ID.value(),
            clientSecret:
              GOOGLE_GMAIL_CLIENT_SECRET.value(),
          });

        return {
          connected:
            result.connected,
          email:
            result.email,
          scope:
            result.connected
              ? GMAIL_SCOPE
              : null,
        };
      } catch (error) {
        console.error(
          "Gmail verification failed:",
          error,
        );

        return {
          connected:
            false,
          email:
            null,
          scope:
            null,
        };
      }
    },
  );

const disconnectGmail =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        60,
      memory:
        "256MiB",
      secrets: [
        GOOGLE_GMAIL_CLIENT_ID,
        GOOGLE_GMAIL_CLIENT_SECRET,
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

      const refs =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const tokenSnap =
        await refs.privateTokenRef.get();

      if (tokenSnap.exists) {
        const tokenData =
          tokenSnap.data() || {};

        const token =
          cleanString(
            tokenData.refreshToken,
          ) ||
          cleanString(
            tokenData.accessToken,
          );

        if (token) {
          try {
            await fetch(
              GOOGLE_REVOKE_URL,
              {
                method:
                  "POST",
                headers: {
                  "Content-Type":
                    "application/x-www-form-urlencoded",
                },
                body:
                  new URLSearchParams({
                    token,
                  }).toString(),
              },
            );
          } catch (error) {
            console.warn(
              "Google token revocation failed; clearing Bantico state anyway.",
              error,
            );
          }
        }
      }

      await clearConnected({
        refs,
        uid,
      });

      return {
        success: true,
        connected: false,
      };
    },
  );

module.exports = {
  startGmailOAuth,
  gmailOAuthCallback,
  getGmailConnection,
  disconnectGmail,
};
