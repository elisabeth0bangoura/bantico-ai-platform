"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, LoaderCircle } from "lucide-react";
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

type PendingRedditConnect = WorkspaceIds & {
  integration: "reddit";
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

const BRANDFETCH_CLIENT_ID = "1idHhyM4UatCQKFblcg";

function getBrandfetchLogo(domain: string) {
  return `https://cdn.brandfetch.io/domain/${domain}/w/128/h/128/type/icon?c=${BRANDFETCH_CLIENT_ID}`;
}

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

function writePendingConnect(ids: WorkspaceIds) {
  if (typeof window === "undefined") return;

  const pending: PendingRedditConnect = {
    integration: "reddit",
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

function readPendingConnect(): PendingRedditConnect | null {
  if (typeof window === "undefined") return null;

  try {
    const raw =
      window.sessionStorage.getItem(
        PENDING_CONNECT_KEY,
      );

    if (!raw) return null;

    const parsed =
      JSON.parse(raw) as Partial<PendingRedditConnect>;

    if (
      parsed.integration !== "reddit" ||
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
      integration: "reddit",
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

export default function IntegrationsPage() {
  const [currentUserId, setCurrentUserId] =
    useState<string | null>(
      auth.currentUser?.uid || null,
    );

  const [authReady, setAuthReady] =
    useState(Boolean(auth.currentUser));

  const [workspaceIds, setWorkspaceIds] =
    useState<WorkspaceIds | null>(null);

  const [connected, setConnected] =
    useState(false);

  const [redditUsername, setRedditUsername] =
    useState("");

  const [checkingConnection, setCheckingConnection] =
    useState(true);

  const [busy, setBusy] = useState(false);

  const [integrationError, setIntegrationError] =
    useState<string | null>(null);

  const markConnected = useCallback(
    (
      nextConnected: boolean,
      username?: string | null,
    ) => {
      setConnected(nextConnected);
      setRedditUsername(
        nextConnected && username
          ? username.replace(/^u\//i, "")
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
          markConnected(false);
          setCheckingConnection(false);
          setIntegrationError(
            "Sign in to manage integrations.",
          );
        }
      },
      (error) => {
        setAuthReady(true);
        setCheckingConnection(false);
        setIntegrationError(
          error.message ||
            "Bantico could not read your sign-in state.",
        );
      },
    );
  }, [markConnected]);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUserId) {
      setCheckingConnection(false);
      return;
    }

    let cancelled = false;

    async function loadRedditConnection(
      uid: string,
    ) {
      setCheckingConnection(true);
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
            "getMyZernioRedditConnection",
          );

        const pending =
          readPendingConnect();

        const shouldRetry =
          pending?.organisationId ===
            ids.organisationId &&
          pending?.workspaceId ===
            ids.workspaceId;

        const attempts =
          shouldRetry ? 4 : 1;

        let result:
          | RedditConnectionResponse
          | null = null;

        let lastError:
          | unknown = null;

        for (
          let attempt = 0;
          attempt < attempts;
          attempt += 1
        ) {
          try {
            const response =
              await getRedditConnection(ids);

            result = response.data;

            if (
              result.connected ||
              attempt === attempts - 1
            ) {
              break;
            }

            await new Promise((resolve) =>
              window.setTimeout(
                resolve,
                900,
              ),
            );
          } catch (error) {
            lastError = error;
            break;
          }
        }

        if (cancelled) return;

        const isConnected =
          result?.connected === true;

        markConnected(
          isConnected,
          result?.username || null,
        );

        if (
          pending &&
          pending.organisationId ===
            ids.organisationId &&
          pending.workspaceId ===
            ids.workspaceId &&
          isConnected
        ) {
          identifyMixpanelUser(uid);

          trackMixpanel(
            "Integration Connected",
            {
              userId: uid,
              integration: "reddit",
              source: "integrations",
              organisationId:
                ids.organisationId,
              workspaceId:
                ids.workspaceId,
            },
          );

          clearPendingConnect();
        }

        if (lastError && !result) {
          throw lastError;
        }
      } catch (error) {
        if (!cancelled) {
          setIntegrationError(
            error instanceof Error
              ? error.message
              : "Bantico could not load your Reddit integration.",
          );
        }
      } finally {
        if (!cancelled) {
          setCheckingConnection(false);
        }
      }
    }

    void loadRedditConnection(
      currentUserId,
    );

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    currentUserId,
    markConnected,
  ]);

  async function getReadyWorkspaceIds() {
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

  async function handleConnect() {
    if (busy) return;

    setBusy(true);
    setIntegrationError(null);

    try {
      const { ids } =
        await getReadyWorkspaceIds();

      const functions =
        getFunctions(
          auth.app,
          FIREBASE_FUNCTIONS_REGION,
        );

      const startRedditConnect =
        httpsCallable<
          WorkspaceIds & {
            returnUrl: string;
          },
          StartIntegrationResponse
        >(
          functions,
          "startZernioRedditConnect",
        );

      const returnUrl =
        buildIntegrationReturnUrl();

      writePendingConnect(ids);

      const result =
        await startRedditConnect({
          ...ids,
          returnUrl,
        });

      const authUrl =
        cleanStoredId(
          result.data?.authUrl,
        );

      if (!authUrl) {
        throw new Error(
          "Reddit did not return an authorization URL.",
        );
      }

      window.location.assign(authUrl);
    } catch (error) {
      clearPendingConnect();

      setIntegrationError(
        error instanceof Error
          ? error.message
          : "Could not connect Reddit.",
      );

      setBusy(false);
    }
  }

  async function handleDisconnect() {
    if (busy) return;

    const confirmed =
      window.confirm(
        "Disconnect Reddit from Bantico?",
      );

    if (!confirmed) return;

    setBusy(true);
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
          "disconnectMyZernioReddit",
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

      markConnected(false);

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
      setBusy(false);
    }
  }

  const buttonDisabled =
    busy ||
    checkingConnection ||
    !authReady ||
    !currentUserId;

  return (
    <main className="min-h-screen bg-[#FAFAFA]">
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="mx-auto flex w-full max-w-[800px] flex-col gap-6">
            <header className="flex flex-col gap-1 px-1.5">
              <h1 className="m-0 text-[22px] font-medium leading-[28px] tracking-[-0.02em] text-[#252525]">
                Integrations
              </h1>

              <p className="m-0 text-[13px] font-normal leading-5 text-[#8A8A8A]">
                Connect external apps and services for your workspace.
              </p>
            </header>

            {integrationError ? (
              <div className="rounded-[8px] border border-[#F0CECB] bg-[#FFF8F7] px-4 py-3 text-[12px] leading-5 text-[#9D3B33]">
                {integrationError}
              </div>
            ) : null}

            <div className="flex flex-col gap-3 rounded-[8px] border border-[#E3E3E3] bg-white px-4 py-3 text-left md:flex-row md:items-center md:justify-between md:gap-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-[6px] border border-[#E3E3E3] bg-white">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={getBrandfetchLogo("reddit.com")}
                    alt="Reddit logo"
                    width={32}
                    height={32}
                    className="block h-8 w-8 object-contain"
                  />
                </div>

                <div className="flex min-w-0 flex-1 flex-col space-y-[2px]">
                  <div className="text-[13px] font-medium leading-5 text-[#252525]">
                    Reddit
                  </div>

                  <div className="text-[12px] font-normal leading-[18px] text-[#858585]">
                    {connected && redditUsername
                      ? `Connected as u/${redditUsername}. Sync Reddit chats, posts, comments, profile context, and follow-ups into Bantico.`
                      : "Sync Reddit chats, posts, comments, profile context, and follow-ups into Bantico."}
                  </div>
                </div>
              </div>

              <div className="flex shrink-0 items-center justify-end">
                {connected ? (
                  <button
                    type="button"
                    disabled={buttonDisabled}
                    onClick={() => void handleDisconnect()}
                    className="inline-flex h-6 min-w-0 items-center justify-center gap-1 rounded-[6px] border border-[#D9D9D9] bg-transparent px-[7px] py-[2px] text-[12px] font-medium leading-5 text-[#303030] transition-colors hover:bg-[#F5F5F5] disabled:pointer-events-none disabled:text-[#A4A4A4]"
                  >
                    {busy ? (
                      <>
                        <LoaderCircle className="h-[14px] w-[14px] animate-spin" />
                        <span>Disconnecting…</span>
                      </>
                    ) : (
                      <span>Disconnect</span>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={buttonDisabled}
                    onClick={() => void handleConnect()}
                    className="inline-flex h-6 min-w-0 items-center justify-center gap-1 rounded-[6px] border border-[#D9D9D9] bg-transparent px-[7px] py-[2px] text-[12px] font-medium leading-5 text-[#303030] transition-colors hover:bg-[#F5F5F5] disabled:pointer-events-none disabled:text-[#A4A4A4]"
                  >
                    {busy || checkingConnection ? (
                      <>
                        <LoaderCircle className="h-[14px] w-[14px] animate-spin" />
                        <span>{checkingConnection ? "Checking…" : "Connecting…"}</span>
                      </>
                    ) : (
                      <>
                        <span>Connect</span>
                        <ArrowUpRight
                          className="h-[14px] w-[14px]"
                          strokeWidth={1.7}
                        />
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
