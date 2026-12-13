"use client";

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  where,
} from "firebase/firestore";

import { auth, db } from "@/lib/firebaseClient";

export const INTERNAL_ADMIN_EMAIL = "elisabeth97bangoura@gmail.com";
export const INTERNAL_ADMIN_ORGANISATION_ID = "LuUuaL9YM31ZVwrbyWpj";
export const INTERNAL_ADMIN_WORKSPACE_ID = "SqHlkmTgPE0LHIvFOgeB";

export const ADMIN_MODE_KEY = "bantico:adminMode";
export const ADMIN_ORGANISATION_ID_KEY = "bantico:adminOrganisationId";
export const ADMIN_WORKSPACE_ID_KEY = "bantico:adminWorkspaceId";
export const ADMIN_COMPANY_NAME_KEY = "bantico:adminCompanyName";
export const WORKSPACE_CHANGE_EVENT = "bantico:workspace-context-changed";

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

type WorkspaceMode = "normal" | "admin_customer";

type WorkspaceSelection = {
  organisationId: string;
  workspaceId: string;
};

type EnterCustomerBaseInput = {
  organisationId: string;
  workspaceId: string;
  companyName?: string;
};

type WorkspaceContextValue = {
  user: User | null;
  loading: boolean;
  organisationId: string;
  workspaceId: string;
  workspaceName: string;
  mode: WorkspaceMode;
  isInternalAdmin: boolean;
  isAdminCustomerMode: boolean;
  enterCustomerBase: (input: EnterCustomerBaseInput) => boolean;
  exitCustomerBase: () => void;
  refreshWorkspace: () => Promise<void>;
};

const WorkspaceContext = createContext<WorkspaceContextValue | undefined>(
  undefined,
);

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "." ||
    raw === ".." ||
    raw === "/" ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "false" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function normalizeStatusKey(value: unknown) {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function readFirst(storage: Storage, keys: readonly string[]) {
  for (const key of keys) {
    const value = cleanId(storage.getItem(key));
    if (value) return value;
  }

  return "";
}

export function isInternalAdminUser(user: User | null) {
  return (
    user?.email?.trim().toLowerCase() === INTERNAL_ADMIN_EMAIL.toLowerCase()
  );
}

function readNormalWorkspaceFromBrowser(): WorkspaceSelection {
  if (typeof window === "undefined") {
    return { organisationId: "", workspaceId: "" };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    const params = new URLSearchParams(window.location.search);

    organisationId =
      cleanId(params.get("organisationId")) ||
      cleanId(params.get("organizationId")) ||
      cleanId(window.sessionStorage.getItem(ORGANISATION_ID_KEY)) ||
      cleanId(window.localStorage.getItem("banticoOrganisationId")) ||
      cleanId(window.localStorage.getItem("organisationId"));

    workspaceId =
      cleanId(params.get("workspaceId")) ||
      cleanId(params.get("workSpaceId")) ||
      cleanId(window.sessionStorage.getItem(WORKSPACE_ID_KEY)) ||
      cleanId(window.localStorage.getItem("bantico:selectedWorkspaceId")) ||
      cleanId(window.localStorage.getItem("workspaceId"));

    if (!organisationId || !workspaceId) {
      const rawDraft = window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          organizationId?: unknown;
          workspaceId?: unknown;
          workSpaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanId(draft.organisationId) ||
          cleanId(draft.organizationId);

        workspaceId =
          workspaceId ||
          cleanId(draft.workspaceId) ||
          cleanId(draft.workSpaceId);
      }
    }
  } catch {
    // Browser storage should never prevent the platform from loading.
  }

  return { organisationId, workspaceId };
}

function persistNormalWorkspace(context: WorkspaceSelection) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(WORKSPACE_ID_KEY, context.workspaceId);

    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem("organisationId", context.organisationId);
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem("workspaceId", context.workspaceId);
  } catch {
    // Browser storage should never prevent the platform from loading.
  }
}

function clearNormalWorkspace() {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.removeItem(ORGANISATION_ID_KEY);
    window.sessionStorage.removeItem(WORKSPACE_ID_KEY);
    window.sessionStorage.removeItem(SIGNUP_STORAGE_KEY);
    window.localStorage.removeItem("banticoOrganisationId");
    window.localStorage.removeItem("organisationId");
    window.localStorage.removeItem("bantico:selectedWorkspaceId");
    window.localStorage.removeItem("workspaceId");
  } catch {
    // Browser storage should never prevent the platform from loading.
  }
}

function isInactivePerson(person: Record<string, unknown>) {
  const status = normalizeStatusKey(person.status);

  return (
    person.active === false ||
    status === "disabled" ||
    status === "inactive" ||
    status === "deleted"
  );
}

/*
 * IDs from the URL or browser storage are only a hint.
 * The user must actually own the workspace or be an active member of it.
 * Otherwise an old ID (e.g. from a self-serve signup) keeps the customer
 * stuck in an empty workspace.
 */
async function userCanAccessWorkspace(
  user: User,
  selection: WorkspaceSelection,
): Promise<boolean> {
  try {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        selection.organisationId,
        "WorkSpace",
        selection.workspaceId,
      ),
    );

    if (!workspaceSnapshot.exists()) return false;

    if (cleanId(workspaceSnapshot.data()?.ownerUid) === user.uid) return true;

    const personSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        selection.organisationId,
        "WorkSpace",
        selection.workspaceId,
        "People",
        user.uid,
      ),
    );

    return (
      personSnapshot.exists() &&
      !isInactivePerson(personSnapshot.data() as Record<string, unknown>)
    );
  } catch {
    // No read permission means no access.
    return false;
  }
}

/*
 * When a user has several workspaces, a base Bantico set up for them
 * (claimed invite) wins over an empty self-serve workspace.
 */
async function workspaceScore(selection: WorkspaceSelection) {
  try {
    const snapshot = await getDoc(
      doc(
        db,
        "Organisation",
        selection.organisationId,
        "WorkSpace",
        selection.workspaceId,
      ),
    );
    const data = (snapshot.data() || {}) as Record<string, unknown>;
    const onboarding = (data.customerOnboarding || {}) as Record<
      string,
      unknown
    >;

    let score = 0;
    if (data.managedByBantico === true) score += 2;
    if (data.createdByInternalAdmin === true) score += 2;
    if (normalizeStatusKey(onboarding.inviteStatus) === "claimed") score += 3;
    return score;
  } catch {
    return 0;
  }
}

async function resolveNormalWorkspace(user: User): Promise<WorkspaceSelection> {
  /*
   * Elisabeth has one permanent Bantico home workspace.
   * Never rediscover or overwrite it from another Organisation/WorkSpace.
   * Customer-base mode uses separate admin override keys instead.
   */
  if (isInternalAdminUser(user)) {
    const internalHomeWorkspace: WorkspaceSelection = {
      organisationId: INTERNAL_ADMIN_ORGANISATION_ID,
      workspaceId: INTERNAL_ADMIN_WORKSPACE_ID,
    };

    persistNormalWorkspace(internalHomeWorkspace);
    return internalHomeWorkspace;
  }

  const stored = readNormalWorkspaceFromBrowser();

  // 1. Stored / URL IDs — only if the user really belongs there.
  if (stored.organisationId && stored.workspaceId) {
    if (await userCanAccessWorkspace(user, stored)) {
      persistNormalWorkspace(stored);
      return stored;
    }

    console.warn(
      "Ignoring stored workspace the user does not belong to:",
      stored,
    );
    clearNormalWorkspace();
  }

  // 2. Collect every workspace the user is an active member or owner of.
  const candidates: WorkspaceSelection[] = [];
  const seen = new Set<string>();

  const addCandidate = (selection: WorkspaceSelection) => {
    const key = `${selection.organisationId}/${selection.workspaceId}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(selection);
  };

  try {
    const peopleSnapshot = await getDocs(
      query(
        collectionGroup(db, "People"),
        where("uid", "==", user.uid),
        limit(20),
      ),
    );

    for (const personDocument of peopleSnapshot.docs) {
      const person = personDocument.data() as Record<string, unknown>;
      if (isInactivePerson(person)) continue;

      const workspaceDocument = personDocument.ref.parent.parent;
      const organisationDocument = workspaceDocument?.parent.parent;

      if (
        workspaceDocument &&
        organisationDocument &&
        workspaceDocument.parent.id === "WorkSpace" &&
        organisationDocument.parent.id === "Organisation"
      ) {
        addCandidate({
          organisationId: organisationDocument.id,
          workspaceId: workspaceDocument.id,
        });
      }
    }
  } catch (error) {
    console.warn(
      "Could not resolve workspace membership from Organisation/WorkSpace/People:",
      error,
    );
  }

  try {
    const organisationsSnapshot = await getDocs(
      query(
        collection(db, "Organisation"),
        where("ownerUid", "==", user.uid),
        limit(10),
      ),
    );

    for (const organisationDocument of organisationsSnapshot.docs) {
      const workspacesSnapshot = await getDocs(
        query(
          collection(db, "Organisation", organisationDocument.id, "WorkSpace"),
          limit(20),
        ),
      );

      for (const workspaceDocument of workspacesSnapshot.docs) {
        addCandidate({
          organisationId: organisationDocument.id,
          workspaceId: workspaceDocument.id,
        });
      }
    }
  } catch (error) {
    console.warn("Could not resolve owned organisations:", error);
  }

  if (candidates.length === 0) {
    return { organisationId: "", workspaceId: "" };
  }

  // 3. Prefer the base Bantico set up for them over an empty self-serve one.
  let best = candidates[0];

  if (candidates.length > 1) {
    let bestScore = -1;

    for (const candidate of candidates) {
      const score = await workspaceScore(candidate);
      if (score > bestScore) {
        best = candidate;
        bestScore = score;
      }
    }
  }

  persistNormalWorkspace(best);
  return best;
}

export function WorkspaceProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [organisationId, setOrganisationId] = useState("");
  const [workspaceId, setWorkspaceId] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [mode, setMode] = useState<WorkspaceMode>("normal");

  const isInternalAdmin = isInternalAdminUser(user);

  const resolveWorkspaceForUser = useCallback(
    async (currentUser: User | null) => {
      if (!currentUser || typeof window === "undefined") {
        setOrganisationId("");
        setWorkspaceId("");
        setWorkspaceName("");
        setMode("normal");
        setLoading(false);
        return;
      }

      setLoading(true);

      try {
        const adminAllowed = isInternalAdminUser(currentUser);
        const adminMode =
          adminAllowed &&
          window.sessionStorage.getItem(ADMIN_MODE_KEY) === "true";

        const adminOrganisationId = cleanId(
          window.sessionStorage.getItem(ADMIN_ORGANISATION_ID_KEY),
        );
        const adminWorkspaceId = cleanId(
          window.sessionStorage.getItem(ADMIN_WORKSPACE_ID_KEY),
        );

        if (adminMode && adminOrganisationId && adminWorkspaceId) {
          setOrganisationId(adminOrganisationId);
          setWorkspaceId(adminWorkspaceId);
          setWorkspaceName(
            cleanId(window.sessionStorage.getItem(ADMIN_COMPANY_NAME_KEY)),
          );
          setMode("admin_customer");
          return;
        }

        if (!adminAllowed) {
          window.sessionStorage.removeItem(ADMIN_MODE_KEY);
          window.sessionStorage.removeItem(ADMIN_ORGANISATION_ID_KEY);
          window.sessionStorage.removeItem(ADMIN_WORKSPACE_ID_KEY);
          window.sessionStorage.removeItem(ADMIN_COMPANY_NAME_KEY);
        }

        const normalWorkspace = await resolveNormalWorkspace(currentUser);

        setOrganisationId(normalWorkspace.organisationId);
        setWorkspaceId(normalWorkspace.workspaceId);
        setWorkspaceName(adminAllowed ? "Bantico" : "");
        setMode("normal");
      } catch (error) {
        console.error("Could not resolve active Bantico workspace:", error);

        if (isInternalAdminUser(currentUser)) {
          const internalHomeWorkspace: WorkspaceSelection = {
            organisationId: INTERNAL_ADMIN_ORGANISATION_ID,
            workspaceId: INTERNAL_ADMIN_WORKSPACE_ID,
          };

          persistNormalWorkspace(internalHomeWorkspace);
          setOrganisationId(internalHomeWorkspace.organisationId);
          setWorkspaceId(internalHomeWorkspace.workspaceId);
          setWorkspaceName("Bantico");
        } else {
          setOrganisationId("");
          setWorkspaceId("");
          setWorkspaceName("");
        }

        setMode("normal");
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (authenticatedUser) => {
      setUser(authenticatedUser);
      void resolveWorkspaceForUser(authenticatedUser);
    });

    return () => unsubscribe();
  }, [resolveWorkspaceForUser]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleWorkspaceChange = () => {
      void resolveWorkspaceForUser(auth.currentUser);
    };

    window.addEventListener(WORKSPACE_CHANGE_EVENT, handleWorkspaceChange);

    return () => {
      window.removeEventListener(WORKSPACE_CHANGE_EVENT, handleWorkspaceChange);
    };
  }, [resolveWorkspaceForUser]);

  const enterCustomerBase = useCallback(
    ({
      organisationId: nextOrganisationId,
      workspaceId: nextWorkspaceId,
      companyName,
    }: EnterCustomerBaseInput) => {
      if (typeof window === "undefined") return false;

      if (!isInternalAdminUser(auth.currentUser)) {
        console.error(
          "Only the internal Bantico admin can enter customer bases.",
        );
        return false;
      }

      const safeOrganisationId = cleanId(nextOrganisationId);
      const safeWorkspaceId = cleanId(nextWorkspaceId);

      if (!safeOrganisationId || !safeWorkspaceId) {
        console.error(
          "Customer base is missing organisationId or workspaceId.",
        );
        return false;
      }

      window.sessionStorage.setItem(ADMIN_MODE_KEY, "true");
      window.sessionStorage.setItem(
        ADMIN_ORGANISATION_ID_KEY,
        safeOrganisationId,
      );
      window.sessionStorage.setItem(
        ADMIN_WORKSPACE_ID_KEY,
        safeWorkspaceId,
      );

      if (cleanId(companyName)) {
        window.sessionStorage.setItem(
          ADMIN_COMPANY_NAME_KEY,
          cleanId(companyName),
        );
      } else {
        window.sessionStorage.removeItem(ADMIN_COMPANY_NAME_KEY);
      }

      window.localStorage.removeItem("bantico:selectedProjectId");
      window.localStorage.removeItem("selectedProjectId");

      window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGE_EVENT));
      return true;
    },
    [],
  );

  const exitCustomerBase = useCallback(() => {
    if (typeof window === "undefined") return;

    window.sessionStorage.removeItem(ADMIN_MODE_KEY);
    window.sessionStorage.removeItem(ADMIN_ORGANISATION_ID_KEY);
    window.sessionStorage.removeItem(ADMIN_WORKSPACE_ID_KEY);
    window.sessionStorage.removeItem(ADMIN_COMPANY_NAME_KEY);

    window.localStorage.removeItem("bantico:selectedProjectId");
    window.localStorage.removeItem("selectedProjectId");

    /*
     * When Elisabeth exits a customer base, restore the exact
     * permanent Bantico home workspace immediately.
     */
    if (isInternalAdminUser(auth.currentUser)) {
      persistNormalWorkspace({
        organisationId: INTERNAL_ADMIN_ORGANISATION_ID,
        workspaceId: INTERNAL_ADMIN_WORKSPACE_ID,
      });
    }

    window.dispatchEvent(new CustomEvent(WORKSPACE_CHANGE_EVENT));
  }, []);

  const refreshWorkspace = useCallback(async () => {
    await resolveWorkspaceForUser(auth.currentUser);
  }, [resolveWorkspaceForUser]);

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      user,
      loading,
      organisationId,
      workspaceId,
      workspaceName,
      mode,
      isInternalAdmin,
      isAdminCustomerMode: mode === "admin_customer",
      enterCustomerBase,
      exitCustomerBase,
      refreshWorkspace,
    }),
    [
      user,
      loading,
      organisationId,
      workspaceId,
      workspaceName,
      mode,
      isInternalAdmin,
      enterCustomerBase,
      exitCustomerBase,
      refreshWorkspace,
    ],
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);

  if (!context) {
    throw new Error("useWorkspace must be used inside WorkspaceProvider.");
  }

  return context;
}