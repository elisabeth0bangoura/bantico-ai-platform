"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { onAuthStateChanged } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";
import { getFunctions, httpsCallable } from "firebase/functions";

import { auth, db } from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type IntegrationId = "reddit" | "linkedin" | "x";

type PendingIntegrationConnect = WorkspaceIds & {
  integration: IntegrationId;
  startedAt: number;
};

type StartIntegrationResponse = {
  authUrl?: string;
};

type RedditConnectionResponse = {
  connected?: boolean;
  accountId?: string | null;
  username?: string | null;
  profileId?: string | null;
};

type LinkedInConnectionResponse = {
  connected?: boolean;
  accountId?: string | null;
  name?: string | null;
  status?: string | null;
};

type XConnectionResponse = {
  connected?: boolean;
  accountId?: string | null;
  username?: string | null;
  displayName?: string | null;
  profileId?: string | null;
};

type DisconnectIntegrationResponse = {
  success?: boolean;
  connected?: boolean;
};

const FIREBASE_FUNCTIONS_REGION = "europe-west3";
const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";
const PENDING_CONNECT_KEY = "bantico:pending-integration-connect";
const PENDING_CONNECT_TTL_MS = 30 * 60 * 1000;


function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function persistWorkspaceIds(ids: WorkspaceIds) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      ids.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      ids.workspaceId,
    );

    window.localStorage.setItem(
      "banticoOrganisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      ids.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      ids.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      ids.workspaceId,
    );
  } catch {
    // Storage should never block integrations.
  }
}

function readStoredWorkspaceIds(): WorkspaceIds {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanStoredId(draft.organisationId);

        workspaceId =
          workspaceId ||
          cleanStoredId(draft.workspaceId);
      }
    }
  } catch {
    // Ignore unavailable or malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceIds(
  uid: string,
): Promise<WorkspaceIds | null> {
  const stored = readStoredWorkspaceIds();

  if (stored.organisationId && stored.workspaceId) {
    try {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          stored.organisationId,
          "WorkSpace",
          stored.workspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        return stored;
      }
    } catch {
      // Continue to canonical fallbacks.
    }
  }

  try {
    const userSnapshot = await getDoc(
      doc(db, "users", uid),
    );

    if (userSnapshot.exists()) {
      const userData =
        userSnapshot.data() as Record<string, unknown>;

      const onboarding =
        userData.onboarding &&
        typeof userData.onboarding === "object"
          ? (userData.onboarding as Record<string, unknown>)
          : {};

      const organisationId =
        cleanStoredId(userData.organisationId) ||
        cleanStoredId(onboarding.organisationId);

      const workspaceId =
        cleanStoredId(userData.workspaceId) ||
        cleanStoredId(onboarding.workspaceId);

      if (organisationId && workspaceId) {
        const ids = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(ids);
        return ids;
      }
    }
  } catch {
    // Continue to membership/owner resolution.
  }

  for (const membershipCollection of [
    "workspaceMemberships",
    "WorkspaceMemberships",
  ]) {
    try {
      const membershipSnapshot = await getDocs(
        collection(
          db,
          "users",
          uid,
          membershipCollection,
        ),
      );

      for (const membershipDocument of membershipSnapshot.docs) {
        const data =
          membershipDocument.data() as Record<string, unknown>;

        const active =
          data.active !== false &&
          cleanStoredId(data.status).toLowerCase() !==
            "disabled";

        if (!active) continue;

        const organisationId =
          cleanStoredId(data.organisationId);

        const workspaceId =
          cleanStoredId(data.workspaceId) ||
          membershipDocument.id;

        if (organisationId && workspaceId) {
          const ids = {
            organisationId,
            workspaceId,
          };

          persistWorkspaceIds(ids);
          return ids;
        }
      }
    } catch {
      // Try the next supported membership shape.
    }
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", uid),
      limit(5),
    ),
  );

  const selectedWorkspaceHint =
    typeof window !== "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem("workspaceId") ||
          ""
        ).trim()
      : "";

  for (const organisationDocument of organisations.docs) {
    const organisationId = organisationDocument.id;

    const organisationData =
      organisationDocument.data() as Record<
        string,
        unknown
      >;

    const currentWorkspaceId =
      cleanStoredId(
        organisationData.currentWorkspaceId,
      );

    const candidateWorkspaceIds = Array.from(
      new Set(
        [
          selectedWorkspaceHint,
          currentWorkspaceId,
        ].filter(Boolean),
      ),
    );

    for (const workspaceId of candidateWorkspaceIds) {
      try {
        const workspaceSnapshot = await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

        if (workspaceSnapshot.exists()) {
          const ids = {
            organisationId,
            workspaceId,
          };

          persistWorkspaceIds(ids);
          return ids;
        }
      } catch {
        // Continue to the owned-workspace query.
      }
    }

    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        where("ownerUid", "==", uid),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceIds(ids);
      return ids;
    }
  }

  return null;
}

function writePendingConnect(
  integration: IntegrationId,
  ids: WorkspaceIds,
) {
  if (typeof window === "undefined") return;

  const pending: PendingIntegrationConnect = {
    integration,
    organisationId: ids.organisationId,
    workspaceId: ids.workspaceId,
    startedAt: Date.now(),
  };

  try {
    window.sessionStorage.setItem(
      PENDING_CONNECT_KEY,
      JSON.stringify(pending),
    );
  } catch {
    // Pending state should never block OAuth.
  }
}

function readPendingConnect(): PendingIntegrationConnect | null {
  if (typeof window === "undefined") return null;

  try {
    const raw =
      window.sessionStorage.getItem(
        PENDING_CONNECT_KEY,
      );

    if (!raw) return null;

    const parsed =
      JSON.parse(raw) as Partial<PendingIntegrationConnect>;

    if (
      (parsed.integration !== "reddit" &&
        parsed.integration !== "linkedin" &&
        parsed.integration !== "x") ||
      !cleanStoredId(parsed.organisationId) ||
      !cleanStoredId(parsed.workspaceId) ||
      typeof parsed.startedAt !== "number"
    ) {
      return null;
    }

    if (
      Date.now() - parsed.startedAt >
      PENDING_CONNECT_TTL_MS
    ) {
      window.sessionStorage.removeItem(
        PENDING_CONNECT_KEY,
      );
      return null;
    }

    return {
      integration: parsed.integration,
      organisationId:
        cleanStoredId(parsed.organisationId),
      workspaceId:
        cleanStoredId(parsed.workspaceId),
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

function clearPendingConnect() {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(
      PENDING_CONNECT_KEY,
    );
  } catch {
    // Ignore unavailable browser storage.
  }
}

function buildIntegrationReturnUrl() {
  if (typeof window === "undefined") return "";

  const url = new URL(window.location.href);

  return `${url.origin}${url.pathname}`;
}


function RedditIcon() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border-[0.5px] border-black/[0.10] bg-white">
      <svg
        viewBox="0 0 64 64"
        aria-hidden="true"
        className="h-[22px] w-[22px]"
      >
        <circle cx="32" cy="32" r="30" fill="#FF4500" />
        <path
          d="M46.4 29.4c-1.5 0-2.8.6-3.8 1.6-2.6-1.8-6.1-2.9-10-3.1l2.1-9.7 6.7 1.4a4.2 4.2 0 1 0 .6-2.8l-8.1-1.7a1.4 1.4 0 0 0-1.7 1.1l-2.5 11.6c-3.8.3-7.3 1.4-10 3.2a5.4 5.4 0 1 0-5.8 8.8c-.1.5-.2 1-.2 1.6 0 7.6 8.2 13.8 18.3 13.8s18.3-6.2 18.3-13.8c0-.5-.1-1.1-.2-1.6a5.4 5.4 0 0 0-3.7-10.4Z"
          fill="white"
        />
        <circle cx="25.3" cy="40.3" r="2.8" fill="#FF4500" />
        <circle cx="38.7" cy="40.3" r="2.8" fill="#FF4500" />
        <path
          d="M25.6 46.3c1.8 1.7 4 2.5 6.4 2.5s4.7-.8 6.4-2.5"
          fill="none"
          stroke="#FF4500"
          strokeLinecap="round"
          strokeWidth="2.2"
        />
        <circle cx="45.4" cy="17.8" r="2.1" fill="white" />
      </svg>
    </div>
  );
}

function LinkedInIcon() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border-[0.5px] border-black/[0.10] bg-white">
      <svg
        viewBox="0 0 48 48"
        aria-hidden="true"
        className="h-[23px] w-[23px]"
      >
        <rect
          x="4"
          y="4"
          width="40"
          height="40"
          rx="7"
          fill="#0A66C2"
        />
        <path
          d="M15.4 20.1H10.8V35h4.6V20.1Zm.3-4.6c0-1.5-1.2-2.7-2.7-2.7s-2.7 1.2-2.7 2.7 1.2 2.7 2.7 2.7 2.7-1.2 2.7-2.7ZM23 20.1h-4.4V35H23v-7.4c0-2 .4-3.9 2.8-3.9 2.4 0 2.4 2.2 2.4 4V35h4.5v-8.2c0-4-0.9-7.1-5.6-7.1-2.2 0-3.7 1.2-4.3 2.3H23v-1.9Z"
          fill="white"
        />
      </svg>
    </div>
  );
}

function XIcon() {
  return (
    <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border-[0.5px] border-black/[0.10] bg-white">
      <svg
        viewBox="0 0 24 24"
        aria-hidden="true"
        className="h-[15px] w-[15px]"
      >
        <path
          d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24h-6.657l-5.214-6.817-5.967 6.817H1.68l7.73-8.835L1.254 2.25h6.826l4.713 6.231 5.451-6.231Zm-1.161 17.52h1.833L7.084 4.126H5.117L17.083 19.77Z"
          fill="black"
        />
      </svg>
    </div>
  );
}

export default function IntegrationsPage() {
  const [currentUserId, setCurrentUserId] =
    useState<string | null>(
      auth.currentUser?.uid || null,
    );

  const [authReady, setAuthReady] =
    useState(Boolean(auth.currentUser));

  const [workspaceIds, setWorkspaceIds] =
    useState<WorkspaceIds | null>(null);

  const [redditConnected, setRedditConnected] =
    useState(false);

  const [redditUsername, setRedditUsername] =
    useState("");

  // Credentials exist only in component memory during the connect request.
  const [redditLoginOpen, setRedditLoginOpen] = useState(false);
  const [redditLoginUsername, setRedditLoginUsername] = useState("");
  const [redditLoginPassword, setRedditLoginPassword] = useState("");
  const [redditLoginTotpSecret, setRedditLoginTotpSecret] = useState("");
  const [redditLoginConsent, setRedditLoginConsent] = useState(false);
  const [redditLoginError, setRedditLoginError] = useState("");

  const [linkedinConnected, setLinkedinConnected] =
    useState(false);

  const [linkedinAccountName, setLinkedinAccountName] =
    useState("");

  const [xConnected, setXConnected] =
    useState(false);

  const [xUsername, setXUsername] =
    useState("");

  const [checkingConnections, setCheckingConnections] =
    useState(true);

  const [busyProvider, setBusyProvider] =
    useState<IntegrationId | null>(null);

  const [integrationError, setIntegrationError] =
    useState<string | null>(null);

  const markRedditConnected = useCallback(
    (
      nextConnected: boolean,
      username?: string | null,
    ) => {
      setRedditConnected(nextConnected);
      setRedditUsername(
        nextConnected && username
          ? username.replace(/^u\//i, "")
          : "",
      );
    },
    [],
  );

  const markLinkedInConnected = useCallback(
    (
      nextConnected: boolean,
      name?: string | null,
    ) => {
      setLinkedinConnected(nextConnected);
      setLinkedinAccountName(
        nextConnected && name
          ? name.trim()
          : "",
      );
    },
    [],
  );

  const markXConnected = useCallback(
    (
      nextConnected: boolean,
      username?: string | null,
    ) => {
      setXConnected(nextConnected);
      setXUsername(
        nextConnected && username
          ? username.replace(/^@/, "").trim()
          : "",
      );
    },
    [],
  );

  useEffect(() => {
    return onAuthStateChanged(
      auth,
      (user) => {
        setCurrentUserId(user?.uid || null);
        setAuthReady(true);

        if (!user) {
          setWorkspaceIds(null);
          markRedditConnected(false);
          markLinkedInConnected(false);
          markXConnected(false);
          setCheckingConnections(false);
          setIntegrationError(
            "Sign in to manage integrations.",
          );
        }
      },
      (error) => {
        setAuthReady(true);
        setCheckingConnections(false);
        setIntegrationError(
          error.message ||
            "Bantico could not read your sign-in state.",
        );
      },
    );
  }, [
    markRedditConnected,
    markLinkedInConnected,
    markXConnected,
  ]);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUserId) {
      setCheckingConnections(false);
      return;
    }

    let cancelled = false;

    async function loadConnections(
      uid: string,
    ) {
      setCheckingConnections(true);
      setIntegrationError(null);

      try {
        const ids =
          await resolveWorkspaceIds(uid);

        if (!ids) {
          throw new Error(
            "Bantico could not resolve your Organisation and Workspace.",
          );
        }

        if (cancelled) return;

        setWorkspaceIds(ids);

        const functions =
          getFunctions(
            auth.app,
            FIREBASE_FUNCTIONS_REGION,
          );

        const getRedditConnection =
          httpsCallable<
            WorkspaceIds,
            RedditConnectionResponse
          >(
            functions,
            "getMyRedditapisConnection",
          );

        const getLinkedInConnection =
          httpsCallable<
            WorkspaceIds,
            LinkedInConnectionResponse
          >(
            functions,
            "getLinkedInAccountConnection",
          );

        const getXConnection =
          httpsCallable<
            WorkspaceIds & {
              accountId?: string;
            },
            XConnectionResponse
          >(
            functions,
            "getMyZernioXConnection",
          );

        const pending =
          readPendingConnect();

        const callbackParams =
          typeof window !== "undefined"
            ? new URLSearchParams(window.location.search)
            : null;

        const xCallbackAccountId =
          callbackParams?.get("connected") === "twitter"
            ? cleanStoredId(callbackParams.get("accountId"))
            : "";

        // Each provider resolves separately. An unavailable Reddit function
        // must not hide healthy LinkedIn / X connections.
        const [redditResult, linkedinResult, xResult] =
          await Promise.allSettled([
            getRedditConnection(ids),
            getLinkedInConnection(ids),
            getXConnection({
              ...ids,
              ...(xCallbackAccountId
                ? { accountId: xCallbackAccountId }
                : {}),
            }),
          ]);

        if (cancelled) return;

        const redditData = redditResult.status === "fulfilled"
          ? redditResult.value.data : null;
        const linkedinData = linkedinResult.status === "fulfilled"
          ? linkedinResult.value.data : null;
        const xData = xResult.status === "fulfilled"
          ? xResult.value.data : null;

        const nextRedditConnected = redditData?.connected === true;
        const nextLinkedInConnected = linkedinData?.connected === true;
        const nextXConnected = xData?.connected === true;

        markRedditConnected(nextRedditConnected, redditData?.username || null);
        markLinkedInConnected(nextLinkedInConnected, linkedinData?.name || null);
        markXConnected(nextXConnected, xData?.username || xData?.displayName || null);

        const failures = [
          redditResult.status === "rejected" ? "Redditapis connection check failed" : "",
          linkedinResult.status === "rejected" ? "LinkedIn connection check failed" : "",
          xResult.status === "rejected" ? "X connection check failed" : "",
        ].filter(Boolean);
        if (failures.length) setIntegrationError(failures.join(". ") + ".");

        const pendingMatchesWorkspace =
          pending?.organisationId ===
            ids.organisationId &&
          pending?.workspaceId ===
            ids.workspaceId;


        if (
          pendingMatchesWorkspace &&
          pending?.integration === "linkedin" &&
          nextLinkedInConnected
        ) {
          identifyMixpanelUser(uid);

          trackMixpanel(
            "Integration Connected",
            {
              userId: uid,
              integration: "linkedin",
              source: "integrations",
              organisationId:
                ids.organisationId,
              workspaceId:
                ids.workspaceId,
            },
          );

          clearPendingConnect();
        }

        if (
          pendingMatchesWorkspace &&
          pending?.integration === "x" &&
          nextXConnected
        ) {
          identifyMixpanelUser(uid);

          trackMixpanel(
            "Integration Connected",
            {
              userId: uid,
              integration: "x",
              source: "integrations",
              organisationId:
                ids.organisationId,
              workspaceId:
                ids.workspaceId,
            },
          );

          clearPendingConnect();
        }
      } catch (error) {
        if (!cancelled) {
          setIntegrationError(
            error instanceof Error
              ? error.message
              : "Bantico could not load your integrations.",
          );
        }
      } finally {
        if (!cancelled) {
          setCheckingConnections(false);
        }
      }
    }

    void loadConnections(
      currentUserId,
    );

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    currentUserId,
    markRedditConnected,
    markLinkedInConnected,
    markXConnected,
  ]);

  async function getReadyWorkspaceIds() {
    await auth.authStateReady();

    const currentUser =
      auth.currentUser;

    if (!currentUser) {
      throw new Error(
        "You must be signed in to manage integrations.",
      );
    }

    if (workspaceIds) {
      return {
        userId: currentUser.uid,
        ids: workspaceIds,
      };
    }

    const ids =
      await resolveWorkspaceIds(
        currentUser.uid,
      );

    if (!ids) {
      throw new Error(
        "Bantico could not resolve your Organisation and Workspace.",
      );
    }

    setWorkspaceIds(ids);

    return {
      userId: currentUser.uid,
      ids,
    };
  }

  function clearRedditLogin() {
    setRedditLoginPassword("");
    setRedditLoginTotpSecret("");
    setRedditLoginConsent(false);
    setRedditLoginError("");
  }

  function handleRedditConnect() {
    if (busyProvider) return;
    setRedditLoginUsername("");
    clearRedditLogin();
    setIntegrationError(null);
    setRedditLoginOpen(true);
  }

  async function submitRedditLogin(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busyProvider) return;
    if (!redditLoginConsent) {
      setRedditLoginError("Please confirm that you agree to Redditapis processing the login.");
      return;
    }
    setBusyProvider("reddit");
    setRedditLoginError("");
    try {
      const { userId, ids } = await getReadyWorkspaceIds();
      const functions = getFunctions(auth.app, FIREBASE_FUNCTIONS_REGION);
      const connectReddit = httpsCallable<
        WorkspaceIds & {
          username: string;
          password: string;
          totpSecret?: string;
          consentToThirdPartyLogin: boolean;
        },
        RedditConnectionResponse
      >(functions, "connectMyRedditapisAccount");
      const result = await connectReddit({
        ...ids,
        username: redditLoginUsername.trim().replace(/^u\//i, ""),
        password: redditLoginPassword,
        ...(redditLoginTotpSecret.trim() ? { totpSecret: redditLoginTotpSecret.trim() } : {}),
        consentToThirdPartyLogin: true,
      });
      if (result.data?.connected !== true) throw new Error("Redditapis did not confirm the login.");
      markRedditConnected(true, result.data.username || redditLoginUsername);
      identifyMixpanelUser(userId);
      trackMixpanel("Integration Connected", {
        userId,
        integration: "reddit",
        provider: "redditapis",
        source: "integrations",
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
      });
      clearRedditLogin();
      setRedditLoginOpen(false);
    } catch (error) {
      setRedditLoginError(
        error instanceof Error ? error.message : "Could not connect Reddit through Redditapis.",
      );
    } finally {
      setRedditLoginPassword("");
      setRedditLoginTotpSecret("");
      setBusyProvider(null);
    }
  }

  async function handleXConnect() {
    if (busyProvider) return;

    setBusyProvider("x");
    setIntegrationError(null);

    try {
      const { ids } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const startXConnect =
        httpsCallable<
          WorkspaceIds & {
            returnUrl: string;
          },
          StartIntegrationResponse
        >(
          functions,
          "startZernioXConnect",
        );

      const returnUrl =
        buildIntegrationReturnUrl();

      writePendingConnect(
        "x",
        ids,
      );

      const result =
        await startXConnect({
          ...ids,
          returnUrl,
        });

      const authUrl =
        cleanStoredId(
          result.data?.authUrl,
        );

      if (!authUrl) {
        throw new Error(
          "X did not return an authorization URL.",
        );
      }

      window.location.assign(authUrl);
    } catch (error) {
      clearPendingConnect();

      const details =
        error &&
        typeof error === "object" &&
        "details" in error
          ? (
              error as {
                details?: {
                  dashboardUrl?: unknown;
                  reason?: unknown;
                };
              }
            ).details
          : undefined;

      const dashboardUrl =
        cleanStoredId(
          details?.dashboardUrl,
        );

      if (
        cleanStoredId(details?.reason) ===
          "twitter_passthrough" &&
        dashboardUrl
      ) {
        setIntegrationError(
          `X requires a payment method in Zernio before it can be connected. Add one here: ${dashboardUrl}`,
        );
      } else {
        setIntegrationError(
          error instanceof Error
            ? error.message
            : "Could not connect X.",
        );
      }

      setBusyProvider(null);
    }
  }

  async function handleLinkedInConnect() {
    if (busyProvider) return;

    setBusyProvider("linkedin");
    setIntegrationError(null);

    try {
      const { ids } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const connectLinkedInAccount =
        httpsCallable<
          WorkspaceIds & {
            returnUrl: string;
          },
          StartIntegrationResponse
        >(
          functions,
          "connectLinkedInAccount",
        );

      const returnUrl =
        buildIntegrationReturnUrl();

      writePendingConnect(
        "linkedin",
        ids,
      );

      const result =
        await connectLinkedInAccount({
          ...ids,
          returnUrl,
        });

      const authUrl =
        cleanStoredId(
          result.data?.authUrl,
        );

      if (!authUrl) {
        throw new Error(
          "LinkedIn did not return an authorization URL.",
        );
      }

      window.location.assign(authUrl);
    } catch (error) {
      clearPendingConnect();

      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not connect LinkedIn.",
      );

      setBusyProvider(null);
    }
  }

  async function handleRedditDisconnect() {
    if (busyProvider) return;

    const confirmed =
      window.confirm(
        "Disconnect Reddit from Bantico?",
      );

    if (!confirmed) return;

    setBusyProvider("reddit");
    setIntegrationError(null);

    try {
      const {
        userId,
        ids,
      } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const disconnectReddit =
        httpsCallable<
          WorkspaceIds,
          DisconnectIntegrationResponse
        >(
          functions,
          "disconnectMyRedditapisAccount",
        );

      const result =
        await disconnectReddit(ids);

      if (
        result.data?.success === false ||
        result.data?.connected === true
      ) {
        throw new Error(
          "Reddit did not confirm the disconnect.",
        );
      }

      markRedditConnected(false);

      identifyMixpanelUser(userId);

      trackMixpanel(
        "Integration Disconnected",
        {
          userId,
          integration: "reddit",
          source: "integrations",
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
        },
      );
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not disconnect Reddit.",
      );
    } finally {
      setBusyProvider(null);
    }
  }

  async function handleXDisconnect() {
    if (busyProvider) return;

    const confirmed =
      window.confirm(
        "Disconnect X from Bantico?",
      );

    if (!confirmed) return;

    setBusyProvider("x");
    setIntegrationError(null);

    try {
      const {
        userId,
        ids,
      } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const disconnectX =
        httpsCallable<
          WorkspaceIds,
          DisconnectIntegrationResponse
        >(
          functions,
          "disconnectMyZernioX",
        );

      const result =
        await disconnectX(ids);

      if (
        result.data?.success === false ||
        result.data?.connected === true
      ) {
        throw new Error(
          "X did not confirm the disconnect.",
        );
      }

      markXConnected(false);

      identifyMixpanelUser(userId);

      trackMixpanel(
        "Integration Disconnected",
        {
          userId,
          integration: "x",
          source: "integrations",
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
        },
      );
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not disconnect X.",
      );
    } finally {
      setBusyProvider(null);
    }
  }

  async function handleLinkedInDisconnect() {
    if (busyProvider) return;

    const confirmed =
      window.confirm(
        "Disconnect LinkedIn from Bantico?",
      );

    if (!confirmed) return;

    setBusyProvider("linkedin");
    setIntegrationError(null);

    try {
      const {
        userId,
        ids,
      } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const disconnectLinkedIn =
        httpsCallable<
          WorkspaceIds,
          DisconnectIntegrationResponse
        >(
          functions,
          "disconnectLinkedInAccount",
        );

      const result =
        await disconnectLinkedIn(ids);

      if (
        result.data?.success === false ||
        result.data?.connected === true
      ) {
        throw new Error(
          "LinkedIn did not confirm the disconnect.",
        );
      }

      markLinkedInConnected(false);

      identifyMixpanelUser(userId);

      trackMixpanel(
        "Integration Disconnected",
        {
          userId,
          integration: "linkedin",
          source: "integrations",
          organisationId:
            ids.organisationId,
          workspaceId:
            ids.workspaceId,
        },
      );
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not disconnect LinkedIn.",
      );
    } finally {
      setBusyProvider(null);
    }
  }

  const buttonsDisabled =
    checkingConnections ||
    !authReady ||
    !currentUserId;

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      {redditLoginOpen ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/45 px-4 py-8" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget && busyProvider !== "reddit") {
            clearRedditLogin();
            setRedditLoginOpen(false);
          }
        }}>
          <div role="dialog" aria-modal="true" aria-labelledby="reddit-login-title" className="w-full max-w-[430px] rounded-2xl border border-black/[0.08] bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h3 id="reddit-login-title" className="text-[19px] font-semibold text-black/90">Connect Reddit</h3>
                <p className="mt-1 text-[12px] leading-5 text-black/55">Sign in to your Reddit account through Redditapis.</p>
              </div>
              <button type="button" aria-label="Close" disabled={busyProvider === "reddit"} onClick={() => {
                clearRedditLogin();
                setRedditLoginOpen(false);
              }} className="rounded-md p-1 text-black/45 hover:bg-black/5 disabled:opacity-50">✕</button>
            </div>
            <form onSubmit={(event) => void submitRedditLogin(event)} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-[12px] font-medium text-black/75">
                Reddit username
                <input required autoComplete="username" name="reddit-login-username" value={redditLoginUsername} onChange={(event) => setRedditLoginUsername(event.target.value)} placeholder="Your Reddit username" maxLength={22} className="h-10 rounded-lg border border-black/15 bg-white px-3 text-[13px] outline-none focus:border-[#8a7de4]" />
              </label>
              <label className="flex flex-col gap-1 text-[12px] font-medium text-black/75">
                Reddit password
                <input required type="password" autoComplete="current-password" name="reddit-login-password" value={redditLoginPassword} onChange={(event) => setRedditLoginPassword(event.target.value)} placeholder="Your Reddit password" className="h-10 rounded-lg border border-black/15 bg-white px-3 text-[13px] outline-none focus:border-[#8a7de4]" />
              </label>
              <label className="flex flex-col gap-1 text-[12px] font-medium text-black/75">
                TOTP setup secret <span className="font-normal text-black/45">(only if your account has 2FA)</span>
                <input type="password" autoComplete="off" name="reddit-login-totp" value={redditLoginTotpSecret} onChange={(event) => setRedditLoginTotpSecret(event.target.value)} placeholder="Optional Base32 secret" className="h-10 rounded-lg border border-black/15 bg-white px-3 text-[13px] outline-none focus:border-[#8a7de4]" />
              </label>
              <p className="text-[11px] leading-[1.5] text-amber-800">2FA note: Redditapis requires the permanent TOTP setup secret, not the six-digit code. This grants ongoing 2FA access. Leave this blank if 2FA is disabled; do not share this value with anyone.</p>
              <label className="flex items-start gap-2 text-[11px] leading-[1.55] text-black/65">
                <input type="checkbox" className="mt-0.5 accent-[#7763D8]" checked={redditLoginConsent} onChange={(event) => setRedditLoginConsent(event.target.checked)} />
                <span>I understand Bantico will send my Reddit login credentials to the third-party Redditapis service to authenticate, then store only encrypted session cookies.</span>
              </label>
              {redditLoginError ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-[12px] text-red-800">{redditLoginError}</p> : null}
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={busyProvider === "reddit"} onClick={() => { clearRedditLogin(); setRedditLoginOpen(false); }} className="h-10 flex-1 rounded-lg bg-black/5 text-[13px] text-black/80 disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={busyProvider === "reddit" || !redditLoginUsername.trim() || !redditLoginPassword || !redditLoginConsent} className="h-10 flex-1 rounded-lg bg-black text-[13px] font-medium text-white disabled:opacity-50">{busyProvider === "reddit" ? "Connecting…" : "Connect Reddit"}</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-6 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Integrations
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Connect Reddit, LinkedIn and X so Bantico can discover opportunities and run outreach from the accounts you want to use.
              </p>
            </header>

            {integrationError ? (
              <div className="mb-4 rounded-lg border-[0.5px] border-[#F0CECB] bg-[#FFF8F7] px-4 py-3 text-[12px] leading-5 text-[#9D3B33]">
                {integrationError}
              </div>
            ) : null}

            <div className="flex flex-col gap-3">
              <div className="flex min-h-[58px] flex-col gap-3 rounded-lg border-[0.5px] border-black/[0.12] bg-white/[0.44] px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <RedditIcon />

                  <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-[500] leading-[1.38] text-black/85">
                        Reddit
                      </span>

                      {redditConnected ? (
                        <span className="rounded-full bg-[#918DEF]/10 px-2 py-[2px] text-[11px] font-[500] text-[#726DDE]">
                          Connected
                        </span>
                      ) : null}
                    </div>

                    <div className="text-[12px] font-[425] leading-[1.4] text-black/50">
                      {redditConnected
                        ? redditUsername
                          ? `Connected as u/${redditUsername} via Redditapis.`
                          : "Your Redditapis account is connected to this workspace."
                        : "Connect Reddit through Redditapis for posts, DMs, replies, and campaign outreach."}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void (
                        redditConnected
                          ? handleRedditDisconnect()
                          : handleRedditConnect()
                      )
                    }
                    disabled={
                      buttonsDisabled ||
                      busyProvider !== null
                    }
                    className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/75 shadow-none outline-none transition hover:bg-[#fafafa] disabled:cursor-default disabled:opacity-50"
                  >
                    {checkingConnections ||
                    busyProvider === "reddit" ? (
                      <>
                        <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                        <span>
                          {checkingConnections
                            ? "Checking…"
                            : redditConnected
                              ? "Disconnecting…"
                              : "Connecting…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {redditConnected
                            ? "Disconnect"
                            : "Connect"}
                        </span>

                        {!redditConnected ? (
                          <ExternalLink
                            aria-hidden="true"
                            className="h-[13px] w-[13px]"
                            strokeWidth={1.8}
                          />
                        ) : null}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex min-h-[58px] flex-col gap-3 rounded-lg border-[0.5px] border-black/[0.12] bg-white/[0.44] px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <LinkedInIcon />

                  <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-[500] leading-[1.38] text-black/85">
                        LinkedIn
                      </span>

                      {linkedinConnected ? (
                        <span className="rounded-full bg-[#918DEF]/10 px-2 py-[2px] text-[11px] font-[500] text-[#726DDE]">
                          Connected
                        </span>
                      ) : null}
                    </div>

                    <div className="text-[12px] font-[425] leading-[1.4] text-black/50">
                      {linkedinConnected
                        ? linkedinAccountName
                          ? `Connected as ${linkedinAccountName}. Your LinkedIn account is connected to this workspace.`
                          : "Your LinkedIn account is connected to this workspace."
                        : "Connect LinkedIn for targeted outreach, messaging, and content distribution."}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void (
                        linkedinConnected
                          ? handleLinkedInDisconnect()
                          : handleLinkedInConnect()
                      )
                    }
                    disabled={
                      buttonsDisabled ||
                      busyProvider !== null
                    }
                    className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/75 shadow-none outline-none transition hover:bg-[#fafafa] disabled:cursor-default disabled:opacity-50"
                  >
                    {checkingConnections ||
                    busyProvider === "linkedin" ? (
                      <>
                        <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                        <span>
                          {checkingConnections
                            ? "Checking…"
                            : linkedinConnected
                              ? "Disconnecting…"
                              : "Connecting…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {linkedinConnected
                            ? "Disconnect"
                            : "Connect"}
                        </span>

                        {!linkedinConnected ? (
                          <ExternalLink
                            aria-hidden="true"
                            className="h-[13px] w-[13px]"
                            strokeWidth={1.8}
                          />
                        ) : null}
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="flex min-h-[58px] flex-col gap-3 rounded-lg border-[0.5px] border-black/[0.12] bg-white/[0.44] px-4 py-3 md:flex-row md:items-center md:justify-between md:gap-4">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <XIcon />

                  <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                    <div className="flex items-center gap-2">
                      <span className="text-[13px] font-[500] leading-[1.38] text-black/85">
                        X
                      </span>

                      {xConnected ? (
                        <span className="rounded-full bg-[#918DEF]/10 px-2 py-[2px] text-[11px] font-[500] text-[#726DDE]">
                          Connected
                        </span>
                      ) : null}
                    </div>

                    <div className="text-[12px] font-[425] leading-[1.4] text-black/50">
                      {xConnected
                        ? xUsername
                          ? `Connected as @${xUsername}. Your X account is connected to this workspace.`
                          : "Your X account is connected to this workspace."
                        : "Connect X so Bantico can search X opportunities and use this account for X activity."}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void (
                        xConnected
                          ? handleXDisconnect()
                          : handleXConnect()
                      )
                    }
                    disabled={
                      buttonsDisabled ||
                      busyProvider !== null
                    }
                    className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/75 shadow-none outline-none transition hover:bg-[#fafafa] disabled:cursor-default disabled:opacity-50"
                  >
                    {checkingConnections ||
                    busyProvider === "x" ? (
                      <>
                        <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                        <span>
                          {checkingConnections
                            ? "Checking…"
                            : xConnected
                              ? "Disconnecting…"
                              : "Connecting…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {xConnected
                            ? "Disconnect"
                            : "Connect"}
                        </span>

                        {!xConnected ? (
                          <ExternalLink
                            aria-hidden="true"
                            className="h-[13px] w-[13px]"
                            strokeWidth={1.8}
                          />
                        ) : null}
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
