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

type IntegrationName = "reddit" | "linkedin";

type PendingIntegrationConnect = WorkspaceIds & {
  integration: IntegrationName;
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
  ids: WorkspaceIds,
  integration: IntegrationName,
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
    // Pending state should never block OAuth/Hosted Auth.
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
        parsed.integration !== "linkedin") ||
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

function clearPendingConnect(
  integration?: IntegrationName,
) {
  if (typeof window === "undefined") return;

  try {
    if (integration) {
      const pending = readPendingConnect();
      if (pending && pending.integration !== integration) {
        return;
      }
    }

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
        viewBox="0 0 32 32"
        aria-hidden="true"
        className="h-[22px] w-[22px]"
      >
        <rect width="32" height="32" rx="5" fill="#0A66C2" />
        <path
          fill="white"
          d="M9.2 11.8H5.8V26h3.4V11.8Zm.2-4.4C9.4 6.2 8.5 5.3 7.5 5.3S5.6 6.2 5.6 7.4s.8 2.1 1.9 2.1 1.9-.9 1.9-2.1ZM26.4 18.1c0-4.3-2.3-6.3-5.4-6.3-2.5 0-3.6 1.4-4.2 2.3v-2h-3.4V26h3.4v-6.9c0-1.8.3-3.6 2.6-3.6 2.2 0 2.3 2.1 2.3 3.7V26h3.4l1.3-7.9Z"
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
  const [redditChecking, setRedditChecking] =
    useState(true);
  const [redditBusy, setRedditBusy] =
    useState(false);

  const [linkedinConnected, setLinkedinConnected] =
    useState(false);
  const [linkedinName, setLinkedinName] =
    useState("");
  const [linkedinStatus, setLinkedinStatus] =
    useState("");
  const [linkedinChecking, setLinkedinChecking] =
    useState(true);
  const [linkedinBusy, setLinkedinBusy] =
    useState(false);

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

  const markLinkedinConnected = useCallback(
    (
      nextConnected: boolean,
      name?: string | null,
      status?: string | null,
    ) => {
      setLinkedinConnected(nextConnected);
      setLinkedinName(
        nextConnected && name ? name.trim() : "",
      );
      setLinkedinStatus(status?.trim() || "");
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
          markLinkedinConnected(false);
          setRedditChecking(false);
          setLinkedinChecking(false);
          setIntegrationError(
            "Sign in to manage integrations.",
          );
        }
      },
      (error) => {
        setAuthReady(true);
        setRedditChecking(false);
        setLinkedinChecking(false);
        setIntegrationError(
          error.message ||
            "Bantico could not read your sign-in state.",
        );
      },
    );
  }, [markLinkedinConnected, markRedditConnected]);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUserId) {
      setRedditChecking(false);
      setLinkedinChecking(false);
      return;
    }

    let cancelled = false;

    async function loadConnections(uid: string) {
      setRedditChecking(true);
      setLinkedinChecking(true);
      setIntegrationError(null);

      try {
        const ids = await resolveWorkspaceIds(uid);

        if (!ids) {
          throw new Error(
            "Bantico could not resolve your Organisation and Workspace.",
          );
        }

        if (cancelled) return;

        setWorkspaceIds(ids);

        const functions = getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

        const getRedditConnection = httpsCallable<
          WorkspaceIds,
          RedditConnectionResponse
        >(
          functions,
          "getMyZernioRedditConnection",
        );

        const getLinkedinConnection = httpsCallable<
          WorkspaceIds,
          LinkedInConnectionResponse
        >(
          functions,
          "getLinkedInAccountConnection",
        );

        const pending = readPendingConnect();
        const pendingMatchesWorkspace =
          pending?.organisationId === ids.organisationId &&
          pending?.workspaceId === ids.workspaceId;

        const loadReddit = async () => {
          const shouldRetry =
            pendingMatchesWorkspace &&
            pending?.integration === "reddit";
          const attempts = shouldRetry ? 4 : 1;

          let result: RedditConnectionResponse | null = null;
          let lastError: unknown = null;

          for (let attempt = 0; attempt < attempts; attempt += 1) {
            try {
              const response = await getRedditConnection(ids);
              result = response.data;

              if (result.connected || attempt === attempts - 1) {
                break;
              }

              await new Promise((resolve) =>
                window.setTimeout(resolve, 900),
              );
            } catch (error) {
              lastError = error;
              break;
            }
          }

          if (cancelled) return;

          const isConnected = result?.connected === true;
          markRedditConnected(
            isConnected,
            result?.username || null,
          );

          if (
            isConnected &&
            pendingMatchesWorkspace &&
            pending?.integration === "reddit"
          ) {
            identifyMixpanelUser(uid);
            trackMixpanel("Integration Connected", {
              userId: uid,
              integration: "reddit",
              source: "integrations",
              organisationId: ids.organisationId,
              workspaceId: ids.workspaceId,
            });
            clearPendingConnect("reddit");
          }

          if (lastError && !result) {
            throw lastError;
          }
        };

        const loadLinkedin = async () => {
          const shouldRetry =
            pendingMatchesWorkspace &&
            pending?.integration === "linkedin";
          const attempts = shouldRetry ? 10 : 1;

          let result: LinkedInConnectionResponse | null = null;
          let lastError: unknown = null;

          for (let attempt = 0; attempt < attempts; attempt += 1) {
            try {
              const response = await getLinkedinConnection(ids);
              result = response.data;

              if (result.connected || attempt === attempts - 1) {
                break;
              }

              await new Promise((resolve) =>
                window.setTimeout(resolve, 1000),
              );
            } catch (error) {
              lastError = error;
              break;
            }
          }

          if (cancelled) return;

          const isConnected = result?.connected === true;
          markLinkedinConnected(
            isConnected,
            result?.name || null,
            result?.status || null,
          );

          if (
            isConnected &&
            pendingMatchesWorkspace &&
            pending?.integration === "linkedin"
          ) {
            identifyMixpanelUser(uid);
            trackMixpanel("Integration Connected", {
              userId: uid,
              integration: "linkedin",
              source: "integrations",
              organisationId: ids.organisationId,
              workspaceId: ids.workspaceId,
            });
            clearPendingConnect("linkedin");
          }

          if (lastError && !result) {
            throw lastError;
          }
        };

        const results = await Promise.allSettled([
          loadReddit(),
          loadLinkedin(),
        ]);

        if (cancelled) return;

        const failures = results.filter(
          (result) => result.status === "rejected",
        ) as PromiseRejectedResult[];

        if (failures.length > 0) {
          const firstReason = failures[0].reason;
          throw firstReason instanceof Error
            ? firstReason
            : new Error("Bantico could not load all integrations.");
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
          setRedditChecking(false);
          setLinkedinChecking(false);
        }
      }
    }

    void loadConnections(currentUserId);

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    currentUserId,
    markLinkedinConnected,
    markRedditConnected,
  ]);

  async function getReadyWorkspaceIds() {
    const currentUser = auth.currentUser;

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

    const ids = await resolveWorkspaceIds(currentUser.uid);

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

  async function handleRedditConnect() {
    if (redditBusy) return;

    setRedditBusy(true);
    setIntegrationError(null);

    try {
      const { ids } = await getReadyWorkspaceIds();
      const functions = getFunctions(
        auth.app,
        FIREBASE_FUNCTIONS_REGION,
      );

      const startRedditConnect = httpsCallable<
        WorkspaceIds & { returnUrl: string },
        StartIntegrationResponse
      >(
        functions,
        "startZernioRedditConnect",
      );

      const returnUrl = buildIntegrationReturnUrl();
      writePendingConnect(ids, "reddit");

      const result = await startRedditConnect({
        ...ids,
        returnUrl,
      });

      const authUrl = cleanStoredId(result.data?.authUrl);

      if (!authUrl) {
        throw new Error(
          "Reddit did not return an authorization URL.",
        );
      }

      window.location.assign(authUrl);
    } catch (error) {
      clearPendingConnect("reddit");
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not connect Reddit.",
      );
      setRedditBusy(false);
    }
  }

  async function handleRedditDisconnect() {
    if (redditBusy) return;

    const confirmed = window.confirm(
      "Disconnect Reddit from Bantico?",
    );

    if (!confirmed) return;

    setRedditBusy(true);
    setIntegrationError(null);

    try {
      const { userId, ids } = await getReadyWorkspaceIds();
      const functions = getFunctions(
        auth.app,
        FIREBASE_FUNCTIONS_REGION,
      );

      const disconnectReddit = httpsCallable<
        WorkspaceIds,
        DisconnectIntegrationResponse
      >(
        functions,
        "disconnectMyZernioReddit",
      );

      const result = await disconnectReddit(ids);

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
      trackMixpanel("Integration Disconnected", {
        userId,
        integration: "reddit",
        source: "integrations",
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
      });
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not disconnect Reddit.",
      );
    } finally {
      setRedditBusy(false);
    }
  }

  async function handleLinkedinConnect() {
    if (linkedinBusy) return;

    setLinkedinBusy(true);
    setIntegrationError(null);

    try {
      const { ids } = await getReadyWorkspaceIds();
      const functions = getFunctions(
        auth.app,
        FIREBASE_FUNCTIONS_REGION,
      );

      const startLinkedinConnect = httpsCallable<
        WorkspaceIds & { returnUrl: string },
        StartIntegrationResponse
      >(
        functions,
        "connectLinkedInAccount",
      );

      const returnUrl = buildIntegrationReturnUrl();
      writePendingConnect(ids, "linkedin");

      const result = await startLinkedinConnect({
        ...ids,
        returnUrl,
      });

      const authUrl = cleanStoredId(result.data?.authUrl);

      if (!authUrl) {
        throw new Error(
          "LinkedIn did not return an authorization URL.",
        );
      }

      window.location.assign(authUrl);
    } catch (error) {
      clearPendingConnect("linkedin");
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not connect LinkedIn.",
      );
      setLinkedinBusy(false);
    }
  }

  async function handleLinkedinDisconnect() {
    if (linkedinBusy) return;

    const confirmed = window.confirm(
      "Disconnect LinkedIn from Bantico?",
    );

    if (!confirmed) return;

    setLinkedinBusy(true);
    setIntegrationError(null);

    try {
      const { userId, ids } = await getReadyWorkspaceIds();
      const functions = getFunctions(
        auth.app,
        FIREBASE_FUNCTIONS_REGION,
      );

      const disconnectLinkedin = httpsCallable<
        WorkspaceIds,
        DisconnectIntegrationResponse
      >(
        functions,
        "disconnectLinkedInAccount",
      );

      const result = await disconnectLinkedin(ids);

      if (
        result.data?.success === false ||
        result.data?.connected === true
      ) {
        throw new Error(
          "LinkedIn did not confirm the disconnect.",
        );
      }

      markLinkedinConnected(false);
      identifyMixpanelUser(userId);
      trackMixpanel("Integration Disconnected", {
        userId,
        integration: "linkedin",
        source: "integrations",
        organisationId: ids.organisationId,
        workspaceId: ids.workspaceId,
      });
    } catch (error) {
      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not disconnect LinkedIn.",
      );
    } finally {
      setLinkedinBusy(false);
    }
  }

  const redditButtonDisabled =
    redditBusy ||
    redditChecking ||
    !authReady ||
    !currentUserId;

  const linkedinButtonDisabled =
    linkedinBusy ||
    linkedinChecking ||
    !authReady ||
    !currentUserId;

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full max-w-[800px] flex-col">
            <header className="mb-6 flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Integrations
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Connect your channels to discover prospects, manage outreach,
                and keep relationship context in sync.
              </p>
            </header>

            {integrationError ? (
              <div className="mb-4 rounded-lg border-[0.5px] border-[#F0CECB] bg-[#FFF8F7] px-4 py-3 text-[12px] leading-5 text-[#9D3B33]">
                {integrationError}
              </div>
            ) : null}

            <div className="flex flex-col gap-2">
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
                          ? `Connected as u/${redditUsername}. Your Reddit account is connected to this workspace.`
                          : "Your Reddit account is connected to this workspace."
                        : "Connect Reddit for community discovery, posts, conversations, and relationship context."}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void (redditConnected
                        ? handleRedditDisconnect()
                        : handleRedditConnect())
                    }
                    disabled={redditButtonDisabled}
                    className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/75 shadow-none outline-none transition hover:bg-[#fafafa] disabled:cursor-default disabled:opacity-50"
                  >
                    {redditBusy || redditChecking ? (
                      <>
                        <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                        <span>
                          {redditChecking
                            ? "Checking…"
                            : redditConnected
                              ? "Disconnecting…"
                              : "Connecting…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {redditConnected ? "Disconnect" : "Connect"}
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
                        ? linkedinName
                          ? `Connected as ${linkedinName}. Use LinkedIn for prospect discovery and outreach from this workspace.`
                          : "Your LinkedIn account is connected to this workspace."
                        : "Connect LinkedIn to find prospects, send connection requests, and manage outreach."}
                      {linkedinConnected && linkedinStatus && linkedinStatus !== "OK"
                        ? ` Status: ${linkedinStatus}.`
                        : ""}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-end">
                  <button
                    type="button"
                    onClick={() =>
                      void (linkedinConnected
                        ? handleLinkedinDisconnect()
                        : handleLinkedinConnect())
                    }
                    disabled={linkedinButtonDisabled}
                    className="inline-flex h-7 min-w-0 items-center justify-center gap-1 rounded-md border-[0.5px] border-black/[0.08] bg-white px-2.5 text-[12px] font-[500] text-black/75 shadow-none outline-none transition hover:bg-[#fafafa] disabled:cursor-default disabled:opacity-50"
                  >
                    {linkedinBusy || linkedinChecking ? (
                      <>
                        <LoaderCircle className="h-[13px] w-[13px] animate-spin" />
                        <span>
                          {linkedinChecking
                            ? "Checking…"
                            : linkedinConnected
                              ? "Disconnecting…"
                              : "Connecting…"}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {linkedinConnected ? "Disconnect" : "Connect"}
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
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
