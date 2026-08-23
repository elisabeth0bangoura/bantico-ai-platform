"use client";

import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query as firestoreQuery,
  serverTimestamp,
  updateDoc,
  where,
  type DocumentData,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type WorkspaceDoc = DocumentData & {
  name?: string;
  businessName?: string;
  companyName?: string;
  domain?: string;
  domains?: string[];
  business_domain_link?: string;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanStoredId(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeDomain(value: unknown) {
  return String(value ?? "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/.*$/, "")
    .replace(/\s+/g, "")
    .toLowerCase();
}

function normalizeDomains(values: string[]) {
  return Array.from(
    new Set(
      values
        .map(normalizeDomain)
        .filter(Boolean),
    ),
  );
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
    // Storage must never block settings.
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
  user: User,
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
        persistWorkspaceIds(stored);
        return stored;
      }
    } catch {
      // Continue to canonical fallbacks.
    }
  }

  try {
    const userSnapshot = await getDoc(
      doc(db, "users", user.uid),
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
    // Continue to owner fallback.
  }

  const organisations = await getDocs(
    firestoreQuery(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(5),
    ),
  );

  for (const organisationDocument of organisations.docs) {
    const workspaces = await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
          organisationDocument.id,
          "WorkSpace",
        ),
        limit(5),
      ),
    );

    if (!workspaces.empty) {
      const ids = {
        organisationId: organisationDocument.id,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceIds(ids);
      return ids;
    }
  }

  return null;
}

function FieldLabel({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <label className="mb-[6px] block text-[13px] font-[425] leading-[1.38] text-black/60">
      {children}
    </label>
  );
}

export default function GeneralSettingsPage() {
  const [currentUser, setCurrentUser] =
    useState<User | null>(
      auth.currentUser,
    );

  const [authReady, setAuthReady] =
    useState(Boolean(auth.currentUser));

  const [workspaceIds, setWorkspaceIds] =
    useState<WorkspaceIds | null>(null);

  const [workspace, setWorkspace] =
    useState<WorkspaceDoc | null>(null);

  const [workspaceName, setWorkspaceName] =
    useState("");

  const [savedWorkspaceName, setSavedWorkspaceName] =
    useState("");

  const [domains, setDomains] =
    useState("");

  const [savedDomains, setSavedDomains] =
    useState("");

  const [loading, setLoading] =
    useState(true);

  const [savingName, setSavingName] =
    useState(false);

  const [savingDomains, setSavingDomains] =
    useState(false);

  const [error, setError] =
    useState<string | null>(null);

  const [toast, setToast] =
    useState("");

  useEffect(() => {
    return onAuthStateChanged(
      auth,
      (user) => {
        setCurrentUser(user);
        setAuthReady(true);
      },
      (authError) => {
        setAuthReady(true);
        setLoading(false);
        setError(
          authError.message ||
            "Bantico could not read your sign-in state.",
        );
      },
    );
  }, []);

  useEffect(() => {
    if (!authReady) return;

    if (!currentUser) {
      setLoading(false);
      setError(
        "Sign in to manage workspace settings.",
      );
      return;
    }

    let cancelled = false;

    setLoading(true);
    setError(null);

    void resolveWorkspaceIds(currentUser)
      .then((ids) => {
        if (cancelled) return;

        if (!ids) {
          throw new Error(
            "Bantico could not resolve your Organisation and Workspace.",
          );
        }

        setWorkspaceIds(ids);
      })
      .catch((resolveError) => {
        if (cancelled) return;

        setError(
          resolveError instanceof Error
            ? resolveError.message
            : "Could not load workspace settings.",
        );

        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    currentUser?.uid,
  ]);

  useEffect(() => {
    if (!workspaceIds) return;

    const workspaceRef = doc(
      db,
      "Organisation",
      workspaceIds.organisationId,
      "WorkSpace",
      workspaceIds.workspaceId,
    );

    return onSnapshot(
      workspaceRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setWorkspace(null);
          setError(
            "This workspace no longer exists.",
          );
          setLoading(false);
          return;
        }

        const data =
          snapshot.data() as WorkspaceDoc;

        const nextName =
          String(
            data.name ||
              data.businessName ||
              data.companyName ||
              "Workspace",
          ).trim() || "Workspace";

        const nextDomains =
          normalizeDomains([
            ...(Array.isArray(data.domains)
              ? data.domains
              : []),
            data.domain || "",
            data.business_domain_link || "",
          ]).join(", ");

        setWorkspace(data);
        setWorkspaceName(nextName);
        setSavedWorkspaceName(nextName);
        setDomains(nextDomains);
        setSavedDomains(nextDomains);
        setError(null);
        setLoading(false);
      },
      (snapshotError) => {
        console.error(
          "Could not load workspace settings:",
          snapshotError,
        );

        setError(
          "Could not load workspace settings.",
        );

        setLoading(false);
      },
    );
  }, [
    workspaceIds?.organisationId,
    workspaceIds?.workspaceId,
  ]);

  useEffect(() => {
    if (!toast) return;

    const timeout =
      window.setTimeout(
        () => setToast(""),
        2200,
      );

    return () =>
      window.clearTimeout(timeout);
  }, [toast]);

  const workspaceRef = useMemo(() => {
    if (!workspaceIds) return null;

    return doc(
      db,
      "Organisation",
      workspaceIds.organisationId,
      "WorkSpace",
      workspaceIds.workspaceId,
    );
  }, [
    workspaceIds?.organisationId,
    workspaceIds?.workspaceId,
  ]);

  const workspaceUrl = useMemo(() => {
    if (!workspaceIds?.workspaceId) {
      return "";
    }

    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "https://app.bantico.com";

    return `${origin}/?workspaceId=${encodeURIComponent(
      workspaceIds.workspaceId,
    )}`;
  }, [
    workspaceIds?.workspaceId,
  ]);

  const nameChanged =
    workspaceName.trim() !==
    savedWorkspaceName.trim();

  const normalizedDomains =
    normalizeDomains(
      domains
        .split(/[,\n;]/)
        .map((value) =>
          value.trim(),
        ),
    ).join(", ");

  const normalizedSavedDomains =
    normalizeDomains(
      savedDomains
        .split(/[,\n;]/)
        .map((value) =>
          value.trim(),
        ),
    ).join(", ");

  const domainsChanged =
    normalizedDomains !==
    normalizedSavedDomains;

  async function handleUpdateName() {
    if (
      !workspaceRef ||
      savingName ||
      !nameChanged
    ) {
      return;
    }

    const nextName =
      workspaceName.trim();

    if (!nextName) {
      setError(
        "Workspace name cannot be empty.",
      );
      return;
    }

    setSavingName(true);
    setError(null);

    try {
      await updateDoc(
        workspaceRef,
        {
          name: nextName,
          businessName: nextName,
          updatedAt:
            serverTimestamp(),
        },
      );

      setSavedWorkspaceName(
        nextName,
      );

      setToast(
        "Workspace name updated",
      );
    } catch (updateError) {
      console.error(
        "Could not update workspace name:",
        updateError,
      );

      setError(
        "Could not update workspace name.",
      );
    } finally {
      setSavingName(false);
    }
  }

  async function handleUpdateDomains() {
    if (
      !workspaceRef ||
      savingDomains ||
      !domainsChanged
    ) {
      return;
    }

    const nextDomains =
      normalizeDomains(
        domains
          .split(/[,\n;]/)
          .map((value) =>
            value.trim(),
          ),
      );

    setSavingDomains(true);
    setError(null);

    try {
      await updateDoc(
        workspaceRef,
        {
          domains: nextDomains,
          domain:
            nextDomains[0] || "",
          business_domain_link:
            nextDomains[0] || "",
          updatedAt:
            serverTimestamp(),
        },
      );

      const nextValue =
        nextDomains.join(", ");

      setDomains(nextValue);
      setSavedDomains(nextValue);

      setToast(
        "Workspace domains updated",
      );
    } catch (updateError) {
      console.error(
        "Could not update workspace domains:",
        updateError,
      );

      setError(
        "Could not update workspace domains.",
      );
    } finally {
      setSavingDomains(false);
    }
  }

  return (
    <div className="relative min-h-screen w-full bg-[#f6f6f6]">
      <div className="min-h-screen w-full overflow-y-auto bg-[#f6f6f6]">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="mx-auto flex h-full w-full max-w-[800px] flex-col">
            <header className="mb-[40px] flex flex-col gap-1 px-1.5">
              <h2 className="m-0 text-[24px] font-[500] leading-[1.29] tracking-[-0.0125em] text-black/85">
                Workspace settings
              </h2>

              <p className="m-0 text-[13px] font-[425] leading-[1.38] text-black/50">
                Manage settings for your entire workspace.
              </p>
            </header>

            {error ? (
              <div className="mb-5 rounded-lg border-[0.5px] border-[#F0CECB] bg-[#FFF8F7] px-4 py-3 text-[12px] leading-5 text-[#9D3B33]">
                {error}
              </div>
            ) : null}

            {loading ? (
              <div className="px-1.5 text-[13px] font-[425] text-black/45">
                Loading workspace settings…
              </div>
            ) : (
              <div className="flex flex-col gap-[14px] px-1.5">
                <div>
                  <FieldLabel>
                    Workspace name
                  </FieldLabel>

                  <div className="flex items-center gap-2">
                    <input
                      value={workspaceName}
                      disabled={
                        !workspaceRef ||
                        savingName
                      }
                      onChange={(event) =>
                        setWorkspaceName(
                          event.target.value,
                        )
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key ===
                          "Enter"
                        ) {
                          event.preventDefault();
                          void handleUpdateName();
                        }
                      }}
                      className="h-[32px] min-w-0 flex-1 rounded-md border-[0.5px] border-black/[0.08] bg-black/[0.045] px-3 text-[13px] font-[425] text-black/80 outline-none transition focus:border-black/[0.16] focus:bg-white disabled:cursor-default disabled:opacity-60"
                    />

                    <button
                      type="button"
                      disabled={
                        !workspaceRef ||
                        !nameChanged ||
                        savingName ||
                        !workspaceName.trim()
                      }
                      onClick={() =>
                        void handleUpdateName()
                      }
                      className="inline-flex h-[32px] shrink-0 items-center justify-center rounded-md border-[0.5px] border-black/[0.08] bg-white px-3 text-[12px] font-[500] text-black/70 transition hover:bg-[#fafafa] disabled:cursor-default disabled:bg-black/[0.02] disabled:text-black/20 disabled:opacity-100"
                    >
                      {savingName
                        ? "Updating…"
                        : "Update"}
                    </button>
                  </div>
                </div>

                <div>
                  <FieldLabel>
                    Workspace URL
                  </FieldLabel>

                  <input
                    value={workspaceUrl}
                    readOnly
                    aria-readonly="true"
                    className="h-[32px] w-full rounded-md border-[0.5px] border-black/[0.06] bg-black/[0.055] px-3 text-[13px] font-[425] text-black/30 outline-none"
                  />
                </div>

                <div className="pt-[10px]">
                  <FieldLabel>
                    Domains
                  </FieldLabel>

                  <p className="mb-[8px] mt-[-3px] text-[12px] font-[425] leading-[1.45] text-black/50">
                    These domains will be associated with your company. No new accounts will be created for companies with these domains.
                  </p>

                  <div className="flex items-center gap-2">
                    <input
                      value={domains}
                      disabled={
                        !workspaceRef ||
                        savingDomains
                      }
                      placeholder="Enter email domains"
                      onChange={(event) =>
                        setDomains(
                          event.target.value,
                        )
                      }
                      onKeyDown={(event) => {
                        if (
                          event.key ===
                          "Enter"
                        ) {
                          event.preventDefault();
                          void handleUpdateDomains();
                        }
                      }}
                      className="h-[32px] min-w-0 flex-1 rounded-md border-[0.5px] border-black/[0.08] bg-black/[0.045] px-3 text-[13px] font-[425] text-black/80 outline-none transition placeholder:text-black/30 focus:border-black/[0.16] focus:bg-white disabled:cursor-default disabled:opacity-60"
                    />

                    <button
                      type="button"
                      disabled={
                        !workspaceRef ||
                        !domainsChanged ||
                        savingDomains
                      }
                      onClick={() =>
                        void handleUpdateDomains()
                      }
                      className="inline-flex h-[32px] shrink-0 items-center justify-center rounded-md border-[0.5px] border-black/[0.08] bg-white px-3 text-[12px] font-[500] text-black/70 transition hover:bg-[#fafafa] disabled:cursor-default disabled:bg-black/[0.02] disabled:text-black/20 disabled:opacity-100"
                    >
                      {savingDomains
                        ? "Updating…"
                        : "Update"}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {toast ? (
        <div className="fixed bottom-5 right-5 z-[200] min-w-[260px] rounded-lg border-[0.5px] border-black/[0.10] bg-white px-4 py-3 text-[12px] font-[425] text-black/60 shadow-[0_8px_24px_rgba(0,0,0,0.10)]">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
