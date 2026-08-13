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

const REGION = "europe-west3";

const GOOGLE_GMAIL_CLIENT_ID =
  defineSecret("GOOGLE_GMAIL_CLIENT_ID");

const GOOGLE_GMAIL_CLIENT_SECRET =
  defineSecret("GOOGLE_GMAIL_CLIENT_SECRET");

const GOOGLE_TOKEN_URL =
  "https://oauth2.googleapis.com/token";

const GMAIL_API_ROOT =
  "https://gmail.googleapis.com/gmail/v1/users/me";

const MAX_THREAD_RESULTS = 100;
const DEFAULT_THREAD_RESULTS = 50;
const MAX_BODY_CHARS = 200_000;
const GOOGLE_REQUEST_CONCURRENCY = 6;

function cleanString(value) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function requireAuth(request) {
  const uid = request.auth?.uid;

  if (!uid) {
    throw new HttpsError(
      "unauthenticated",
      "You must be signed in to sync Gmail.",
    );
  }

  return uid;
}

function requireId(value, name) {
  const id = cleanString(value);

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

function clampThreadLimit(value) {
  const parsed = Number(value);

  if (!Number.isFinite(parsed)) {
    return DEFAULT_THREAD_RESULTS;
  }

  return Math.max(
    1,
    Math.min(
      MAX_THREAD_RESULTS,
      Math.floor(parsed),
    ),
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
   * Keep OAuth tokens outside client-readable Firestore paths.
   * This mirrors the existing Gmail OAuth backend.
   */
  const privateTokenRef =
    db
      .collection("PrivateIntegrationTokens")
      .doc(
        `${organisationId}__${workspaceId}__${uid}__gmail`,
      );

  const userRef =
    db
      .collection("users")
      .doc(uid);

  return {
    organisationRef,
    workspaceRef,
    personRef,
    integrationRef,
    privateTokenRef,
    userRef,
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

  if (!text) {
    return {};
  }

  try {
    return JSON.parse(text);
  } catch {
    return {
      raw: text,
    };
  }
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
        method:
          "POST",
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
    throw new HttpsError(
      "failed-precondition",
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

async function getVerifiedAccess({
  refs,
  clientId,
  clientSecret,
}) {
  const tokenSnap =
    await refs.privateTokenRef.get();

  if (!tokenSnap.exists) {
    throw new HttpsError(
      "failed-precondition",
      "Gmail is not connected.",
    );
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
      throw new HttpsError(
        "failed-precondition",
        "The Gmail connection expired. Reconnect Gmail.",
      );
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
      throw new HttpsError(
        "internal",
        "Google did not return a refreshed Gmail access token.",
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
        merge:
          true,
      },
    );
  }

  const profileResponse =
    await fetch(
      `${GMAIL_API_ROOT}/profile`,
      {
        headers: {
          Authorization:
            `Bearer ${accessToken}`,
          Accept:
            "application/json",
        },
      },
    );

  const profile =
    await parseJson(
      profileResponse,
    );

  if (!profileResponse.ok) {
    throw new HttpsError(
      "failed-precondition",
      cleanString(
        profile.error?.message,
      ) ||
        "Could not verify the Gmail connection.",
    );
  }

  const accountEmail =
    normalizeEmail(
      profile.emailAddress,
    );

  if (!accountEmail) {
    throw new HttpsError(
      "internal",
      "Gmail did not return the connected account email.",
    );
  }

  return {
    accessToken,
    accountEmail,
  };
}

function normalizeEmail(value) {
  const email =
    cleanString(value)
      .replace(/^mailto:/i, "")
      .toLowerCase();

  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(
    email,
  )
    ? email
    : "";
}

function extractEmails(value) {
  const raw =
    cleanString(value);

  if (!raw) {
    return [];
  }

  const matches =
    raw.match(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
    ) || [];

  return Array.from(
    new Set(
      matches
        .map(normalizeEmail)
        .filter(Boolean),
    ),
  );
}

function extractDisplayName(value) {
  const raw =
    cleanString(value);

  if (!raw) {
    return "";
  }

  const bracketIndex =
    raw.indexOf("<");

  const name =
    (
      bracketIndex >= 0
        ? raw.slice(
            0,
            bracketIndex,
          )
        : raw.replace(
            /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,
            "",
          )
    )
      .replace(
        /^["'\s]+|["'\s,;]+$/g,
        "",
      )
      .trim();

  return name;
}

function headerMap(message) {
  const headers =
    message?.payload?.headers;

  if (!Array.isArray(headers)) {
    return {};
  }

  const result = {};

  for (const header of headers) {
    const name =
      cleanString(
        header?.name,
      ).toLowerCase();

    if (
      name &&
      result[name] === undefined
    ) {
      result[name] =
        cleanString(
          header?.value,
        );
    }
  }

  return result;
}

function decodeBase64Url(value) {
  const raw =
    cleanString(value);

  if (!raw) {
    return "";
  }

  try {
    const normalized =
      raw
        .replace(
          /-/g,
          "+",
        )
        .replace(
          /_/g,
          "/",
        );

    const padding =
      normalized.length % 4;

    const padded =
      padding
        ? normalized +
          "=".repeat(
            4 - padding,
          )
        : normalized;

    return Buffer
      .from(
        padded,
        "base64",
      )
      .toString(
        "utf8",
      );
  } catch {
    return "";
  }
}

function collectBodies(part, result) {
  if (
    !part ||
    typeof part !== "object"
  ) {
    return;
  }

  const mimeType =
    cleanString(
      part.mimeType,
    ).toLowerCase();

  const bodyData =
    cleanString(
      part.body?.data,
    );

  if (bodyData) {
    const decoded =
      decodeBase64Url(
        bodyData,
      );

    if (
      decoded &&
      mimeType === "text/plain"
    ) {
      result.text.push(
        decoded,
      );
    } else if (
      decoded &&
      mimeType === "text/html"
    ) {
      result.html.push(
        decoded,
      );
    }
  }

  if (
    cleanString(
      part.filename,
    )
  ) {
    result.attachments.push({
      filename:
        cleanString(
          part.filename,
        ),
      mimeType:
        cleanString(
          part.mimeType,
        ),
      attachmentId:
        cleanString(
          part.body?.attachmentId,
        ),
      size:
        Number(
          part.body?.size,
        ) || 0,
    });
  }

  const parts =
    Array.isArray(
      part.parts,
    )
      ? part.parts
      : [];

  for (const child of parts) {
    collectBodies(
      child,
      result,
    );
  }
}

function stripHtml(value) {
  return cleanString(value)
    .replace(
      /<style[\s\S]*?<\/style>/gi,
      " ",
    )
    .replace(
      /<script[\s\S]*?<\/script>/gi,
      " ",
    )
    .replace(
      /<br\s*\/?>/gi,
      "\n",
    )
    .replace(
      /<\/p>/gi,
      "\n",
    )
    .replace(
      /<[^>]+>/g,
      " ",
    )
    .replace(
      /&nbsp;/gi,
      " ",
    )
    .replace(
      /&amp;/gi,
      "&",
    )
    .replace(
      /&lt;/gi,
      "<",
    )
    .replace(
      /&gt;/gi,
      ">",
    )
    .replace(
      /&quot;/gi,
      '"',
    )
    .replace(
      /&#39;/gi,
      "'",
    )
    .replace(
      /\r/g,
      "",
    )
    .replace(
      /\n{3,}/g,
      "\n\n",
    )
    .replace(
      /[ \t]{2,}/g,
      " ",
    )
    .trim();
}

function truncate(value, max = MAX_BODY_CHARS) {
  const text =
    cleanString(value);

  if (
    text.length <= max
  ) {
    return text;
  }

  return text.slice(
    0,
    max,
  );
}

function parseGmailMessage({
  message,
  accountEmail,
}) {
  const headers =
    headerMap(
      message,
    );

  const from =
    cleanString(
      headers.from,
    );

  const to =
    cleanString(
      headers.to,
    );

  const cc =
    cleanString(
      headers.cc,
    );

  const fromEmails =
    extractEmails(
      from,
    );

  const toEmails =
    extractEmails(
      to,
    );

  const ccEmails =
    extractEmails(
      cc,
    );

  const senderEmail =
    fromEmails[0] || "";

  const senderName =
    extractDisplayName(
      from,
    );

  const bodyParts = {
    text: [],
    html: [],
    attachments: [],
  };

  collectBodies(
    message?.payload,
    bodyParts,
  );

  const htmlBody =
    bodyParts.html.join(
      "\n",
    );

  const plainBody =
    bodyParts.text.join(
      "\n",
    ) ||
    stripHtml(
      htmlBody,
    ) ||
    cleanString(
      message?.snippet,
    );

  const internalDateMs =
    Number(
      message?.internalDate,
    ) || 0;

  const labelIds =
    Array.isArray(
      message?.labelIds,
    )
      ? message.labelIds
          .map(cleanString)
          .filter(Boolean)
      : [];

  const direction =
    senderEmail &&
    senderEmail === accountEmail
      ? "outgoing"
      : "incoming";

  return {
    id:
      cleanString(
        message?.id,
      ),
    threadId:
      cleanString(
        message?.threadId,
      ),
    subject:
      cleanString(
        headers.subject,
      ) ||
      "(no subject)",
    from,
    to,
    cc,
    senderEmail,
    senderName,
    toEmails,
    ccEmails,
    direction,
    snippet:
      cleanString(
        message?.snippet,
      ),
    textBody:
      truncate(
        plainBody,
      ),
    htmlBody:
      truncate(
        htmlBody,
      ),
    internalDateMs,
    dateHeader:
      cleanString(
        headers.date,
      ),
    messageIdHeader:
      cleanString(
        headers["message-id"],
      ),
    inReplyTo:
      cleanString(
        headers["in-reply-to"],
      ),
    references:
      cleanString(
        headers.references,
      ),
    labelIds,
    unread:
      labelIds.includes(
        "UNREAD",
      ),
    inbox:
      labelIds.includes(
        "INBOX",
      ),
    sent:
      labelIds.includes(
        "SENT",
      ),
    draft:
      labelIds.includes(
        "DRAFT",
      ),
    attachments:
      bodyParts.attachments,
    hasAttachments:
      bodyParts.attachments.length > 0,
  };
}

function getRelationshipEmails(data) {
  const result =
    new Set();

  const directValues = [
    data?.email,
    data?.primaryEmail,
    data?.contactEmail,
    data?.workEmail,
  ];

  for (
    const value
    of directValues
  ) {
    const email =
      normalizeEmail(
        value,
      );

    if (email) {
      result.add(
        email,
      );
    }
  }

  const arrays = [
    data?.emails,
    data?.emailAddresses,
  ];

  for (
    const value
    of arrays
  ) {
    if (
      !Array.isArray(
        value,
      )
    ) {
      continue;
    }

    for (
      const item
      of value
    ) {
      const email =
        normalizeEmail(
          typeof item === "string"
            ? item
            : item?.email ||
              item?.value,
        );

      if (email) {
        result.add(
          email,
        );
      }
    }
  }

  return Array.from(
    result,
  );
}

async function loadRelationshipEmailMap(uid) {
  const snapshot =
    await db
      .collection(
        "users",
      )
      .doc(uid)
      .collection(
        "relationships",
      )
      .get();

  const emailMap =
    new Map();

  for (
    const document
    of snapshot.docs
  ) {
    const data =
      document.data() || {};

    const relationship = {
      id:
        document.id,
      redditUsername:
        cleanString(
          data.redditUsername,
        ) ||
        cleanString(
          data.username,
        ),
      displayName:
        cleanString(
          data.displayName,
        ) ||
        cleanString(
          data.fullName,
        ) ||
        cleanString(
          data.name,
        ),
    };

    for (
      const email
      of getRelationshipEmails(
        data,
      )
    ) {
      if (
        !emailMap.has(
          email,
        )
      ) {
        emailMap.set(
          email,
          relationship,
        );
      }
    }
  }

  return emailMap;
}

function chooseParticipant({
  messages,
  accountEmail,
  relationshipEmailMap,
}) {
  const latest =
    messages.at(-1);

  const candidates =
    [];

  if (
    latest?.direction ===
      "incoming" &&
    latest.senderEmail
  ) {
    candidates.push(
      latest.senderEmail,
    );
  }

  for (
    const message
    of messages
  ) {
    const values = [
      message.senderEmail,
      ...message.toEmails,
      ...message.ccEmails,
    ];

    for (
      const email
      of values
    ) {
      if (
        email &&
        email !== accountEmail &&
        !candidates.includes(
          email,
        )
      ) {
        candidates.push(
          email,
        );
      }
    }
  }

  const matchedEmail =
    candidates.find(
      (email) =>
        relationshipEmailMap.has(
          email,
        ),
    );

  const participantEmail =
    matchedEmail ||
    candidates[0] ||
    "";

  const relationship =
    participantEmail
      ? relationshipEmailMap.get(
          participantEmail,
        ) || null
      : null;

  let participantName =
    "";

  if (participantEmail) {
    const matchingIncoming =
      [...messages]
        .reverse()
        .find(
          (message) =>
            message.senderEmail ===
            participantEmail,
        );

    participantName =
      matchingIncoming?.senderName ||
      "";
  }

  return {
    participantEmail,
    participantName:
      relationship?.displayName ||
      participantName,
    relationship,
  };
}

async function gmailFetchJson({
  accessToken,
  url,
}) {
  const response =
    await fetch(
      url,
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
    await parseJson(
      response,
    );

  if (!response.ok) {
    throw new Error(
      cleanString(
        data.error?.message,
      ) ||
        `Gmail API request failed (${response.status}).`,
    );
  }

  return data;
}

async function mapWithConcurrency(
  items,
  concurrency,
  mapper,
) {
  const results =
    new Array(
      items.length,
    );

  let index = 0;

  async function worker() {
    while (true) {
      const current =
        index++;

      if (
        current >=
        items.length
      ) {
        return;
      }

      results[current] =
        await mapper(
          items[current],
          current,
        );
    }
  }

  const workers =
    Array.from(
      {
        length:
          Math.min(
            concurrency,
            items.length,
          ),
      },
      () =>
        worker(),
    );

  await Promise.all(
    workers,
  );

  return results;
}

async function fetchRecentThreads({
  accessToken,
  maxResults,
  searchQuery,
}) {
  const params =
    new URLSearchParams({
      maxResults:
        String(
          maxResults,
        ),
    });

  if (searchQuery) {
    params.set(
      "q",
      searchQuery,
    );
  }

  const list =
    await gmailFetchJson({
      accessToken,
      url:
        `${GMAIL_API_ROOT}/threads?${params.toString()}`,
    });

  const threadRefs =
    Array.isArray(
      list.threads,
    )
      ? list.threads
      : [];

  const threads =
    await mapWithConcurrency(
      threadRefs,
      GOOGLE_REQUEST_CONCURRENCY,
      async (
        threadRef,
      ) => {
        const id =
          cleanString(
            threadRef?.id,
          );

        if (!id) {
          return null;
        }

        const params =
          new URLSearchParams({
            format:
              "full",
          });

        return gmailFetchJson({
          accessToken,
          url:
            `${GMAIL_API_ROOT}/threads/${encodeURIComponent(id)}?${params.toString()}`,
        });
      },
    );

  return {
    threads:
      threads.filter(
        Boolean,
      ),
    nextPageToken:
      cleanString(
        list.nextPageToken,
      ) ||
      null,
    resultSizeEstimate:
      Number(
        list.resultSizeEstimate,
      ) || 0,
  };
}

async function persistThread({
  uid,
  accountEmail,
  rawThread,
  relationshipEmailMap,
}) {
  const threadId =
    cleanString(
      rawThread?.id,
    );

  if (!threadId) {
    return null;
  }

  const messages =
    (
      Array.isArray(
        rawThread.messages,
      )
        ? rawThread.messages
        : []
    )
      .map(
        (message) =>
          parseGmailMessage({
            message,
            accountEmail,
          }),
      )
      .filter(
        (message) =>
          message.id,
      )
      .sort(
        (
          first,
          second,
        ) =>
          first.internalDateMs -
          second.internalDateMs,
      );

  if (
    messages.length === 0
  ) {
    return null;
  }

  const firstMessage =
    messages[0];

  const latestMessage =
    messages.at(-1);

  const {
    participantEmail,
    participantName,
    relationship,
  } =
    chooseParticipant({
      messages,
      accountEmail,
      relationshipEmailMap,
    });

  const unread =
    messages.some(
      (message) =>
        message.unread,
    );

  const latestMessageDirection =
    latestMessage.direction;

  const needsReply =
    latestMessageDirection ===
      "incoming";

  const labels =
    Array.from(
      new Set(
        messages.flatMap(
          (message) =>
            message.labelIds,
        ),
      ),
    );

  const threadRef =
    db
      .collection(
        "users",
      )
      .doc(uid)
      .collection(
        "gmailThreads",
      )
      .doc(threadId);

  const batch =
    db.batch();

  batch.set(
    threadRef,
    {
      gmailThreadId:
        threadId,
      accountEmail,
      subject:
        latestMessage.subject ||
        firstMessage.subject ||
        "(no subject)",
      snippet:
        cleanString(
          rawThread.snippet,
        ) ||
        latestMessage.snippet ||
        "",
      preview:
        latestMessage.textBody ||
        latestMessage.snippet ||
        "",
      participantEmail,
      participantName,
      relationshipId:
        relationship?.id ||
        null,
      redditUsername:
        relationship?.redditUsername ||
        null,
      sourceRelationshipPlatform:
        relationship?.redditUsername
          ? "reddit"
          : null,
      messageCount:
        messages.length,
      latestMessageId:
        latestMessage.id,
      latestMessageDirection,
      lastActivityAtMs:
        latestMessage.internalDateMs,
      lastActivityAt:
        latestMessage.internalDateMs
          ? new Date(
              latestMessage.internalDateMs,
            )
          : null,
      needsReply,
      unread,
      labelIds:
        labels,
      hasAttachments:
        messages.some(
          (message) =>
            message.hasAttachments,
        ),
      provider:
        "google",
      platform:
        "gmail",
      syncedAt:
        FieldValue.serverTimestamp(),
      updatedAt:
        FieldValue.serverTimestamp(),
    },
    {
      merge:
        true,
    },
  );

  for (
    const message
    of messages
  ) {
    const messageRef =
      threadRef
        .collection(
          "messages",
        )
        .doc(
          message.id,
        );

    batch.set(
      messageRef,
      {
        ...message,
        createdAt:
          message.internalDateMs
            ? new Date(
                message.internalDateMs,
              )
            : null,
        syncedAt:
          FieldValue.serverTimestamp(),
        updatedAt:
          FieldValue.serverTimestamp(),
      },
      {
        merge:
          true,
      },
    );
  }

  await batch.commit();

  return {
    threadId,
    relationshipId:
      relationship?.id ||
      null,
    redditUsername:
      relationship?.redditUsername ||
      null,
    participantEmail,
    messageCount:
      messages.length,
    needsReply,
    unread,
  };
}

const syncGmailInbox =
  onCall(
    {
      region:
        REGION,
      timeoutSeconds:
        300,
      memory:
        "512MiB",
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

      const maxResults =
        clampThreadLimit(
          request.data
            ?.maxResults,
        );

      /*
       * Optional Gmail search syntax, e.g.:
       * "newer_than:90d" or "in:inbox".
       *
       * Keep empty by default so the Email category can show recent
       * conversations regardless of Gmail labels.
       */
      const searchQuery =
        cleanString(
          request.data
            ?.query,
        ).slice(
          0,
          500,
        );

      const refs =
        await requireWorkspaceAccess({
          organisationId,
          workspaceId,
          uid,
        });

      const clientId =
        GOOGLE_GMAIL_CLIENT_ID.value();

      const clientSecret =
        GOOGLE_GMAIL_CLIENT_SECRET.value();

      if (
        !clientId ||
        !clientSecret
      ) {
        throw new HttpsError(
          "failed-precondition",
          "Gmail OAuth secrets are missing.",
        );
      }

      const {
        accessToken,
        accountEmail,
      } =
        await getVerifiedAccess({
          refs,
          clientId,
          clientSecret,
        });

      try {
        const relationshipEmailMap =
          await loadRelationshipEmailMap(
            uid,
          );

        const fetched =
          await fetchRecentThreads({
            accessToken,
            maxResults,
            searchQuery,
          });

        const stored =
          [];

        /*
         * Persist one thread at a time. This keeps every Firestore batch
         * comfortably below the 500-write limit even for long inboxes.
         */
        for (
          const rawThread
          of fetched.threads
        ) {
          const result =
            await persistThread({
              uid,
              accountEmail,
              rawThread,
              relationshipEmailMap,
            });

          if (result) {
            stored.push(
              result,
            );
          }
        }

        await refs.integrationRef.set(
          {
            connected:
              true,
            connectionStatus:
              "connected",
            email:
              accountEmail,
            lastInboxSyncAt:
              FieldValue.serverTimestamp(),
            lastInboxSyncThreadCount:
              stored.length,
            updatedAt:
              FieldValue.serverTimestamp(),
          },
          {
            merge:
              true,
          },
        );

        await refs.userRef.set(
          {
            gmail: {
              connected:
                true,
              email:
                accountEmail,
              lastSyncAt:
                FieldValue.serverTimestamp(),
            },
          },
          {
            merge:
              true,
          },
        );

        return {
          success:
            true,
          accountEmail,
          threadsFetched:
            fetched.threads.length,
          threadsStored:
            stored.length,
          relationshipsMatched:
            stored.filter(
              (thread) =>
                Boolean(
                  thread.relationshipId,
                ),
            ).length,
          needsReplyCount:
            stored.filter(
              (thread) =>
                thread.needsReply,
            ).length,
          unreadCount:
            stored.filter(
              (thread) =>
                thread.unread,
            ).length,
          nextPageToken:
            fetched.nextPageToken,
          resultSizeEstimate:
            fetched.resultSizeEstimate,
        };
      } catch (error) {
        console.error(
          "syncGmailInbox failed:",
          error,
        );

        if (
          error instanceof
          HttpsError
        ) {
          throw error;
        }

        throw new HttpsError(
          "internal",
          error instanceof
          Error
            ? error.message
            : "Could not sync Gmail.",
        );
      }
    },
  );

module.exports = {
  syncGmailInbox,
};
