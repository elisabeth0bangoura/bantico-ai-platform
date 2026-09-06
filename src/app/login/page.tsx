"use client";

import {
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  deleteUser,
  getAdditionalUserInfo,
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithPopup,
  signOut,
} from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  query as firestoreQuery,
  where,
} from "firebase/firestore";
import axios from "axios";

import { app, db } from "../../lib/firebaseClient";

const REQUEST_LOGIN_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_LOGIN_EMAIL_CODE_URL;
const GET_LOGIN_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_LOGIN_AUTH_TOKEN_URL;

const NO_BANTICO_ACCOUNT_MESSAGE =
  "No Bantico account was found for this email. Please create a new account.";


type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

class NoBanticoAccountError extends Error {
  constructor() {
    super(NO_BANTICO_ACCOUNT_MESSAGE);
    this.name = "NoBanticoAccountError";
  }
}

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";
const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

function cleanWorkspaceId(
  value: unknown,
) {
  return typeof value === "string"
    ? value.trim()
    : "";
}

function persistWorkspaceIds(
  ids: BanticoWorkspaceContext,
) {
  if (
    typeof window ===
    "undefined"
  ) {
    return;
  }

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
    // Storage must never block auth routing.
  }
}

function readStoredWorkspaceIds():
  BanticoWorkspaceContext {
  if (
    typeof window ===
    "undefined"
  ) {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  try {
    return {
      organisationId:
        window.sessionStorage
          .getItem(
            ORGANISATION_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "banticoOrganisationId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "organisationId",
          )
          ?.trim() ||
        "",
      workspaceId:
        window.sessionStorage
          .getItem(
            WORKSPACE_ID_KEY,
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "bantico:selectedWorkspaceId",
          )
          ?.trim() ||
        window.localStorage
          .getItem(
            "workspaceId",
          )
          ?.trim() ||
        "",
    };
  } catch {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }
}

function clearStoredWorkspaceIds() {
  if (
    typeof window ===
    "undefined"
  ) {
    return;
  }

  try {
    window.sessionStorage.removeItem(
      ORGANISATION_ID_KEY,
    );
    window.sessionStorage.removeItem(
      WORKSPACE_ID_KEY,
    );
    window.localStorage.removeItem(
      "banticoOrganisationId",
    );
    window.localStorage.removeItem(
      "organisationId",
    );
    window.localStorage.removeItem(
      "bantico:selectedWorkspaceId",
    );
    window.localStorage.removeItem(
      "workspaceId",
    );
  } catch {
    // Storage cleanup must never block auth routing.
  }
}

function isPermissionDenied(
  error: unknown,
) {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error)
  ) {
    return false;
  }

  const code = String(
    (error as { code?: unknown }).code ?? "",
  );

  return code === "permission-denied" ||
    code === "firestore/permission-denied";
}

async function resolveBanticoWorkspaceContext(
  uid: string,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    try {
      const storedWorkspace =
        await getDoc(
          doc(
            db,
            "Organisation",
            stored.organisationId,
            "WorkSpace",
            stored.workspaceId,
          ),
        );

      if (
        storedWorkspace.exists()
      ) {
        return stored;
      }

      clearStoredWorkspaceIds();
    } catch (error: unknown) {
      if (!isPermissionDenied(error)) {
        throw error;
      }

      // IDs can belong to a previous test account or removed workspace.
      // Discard them and securely dashboard this authenticated user's access.
      clearStoredWorkspaceIds();
    }
  }

  const organisations =
    await getDocs(
      firestoreQuery(
        collection(
          db,
          "Organisation",
        ),
        where(
          "ownerUid",
          "==",
          uid,
        ),
        limit(5),
      ),
    );

  const selectedWorkspaceHint =
    typeof window !==
    "undefined"
      ? (
          window.localStorage.getItem(
            "bantico:selectedWorkspaceId",
          ) ||
          window.localStorage.getItem(
            "workspaceId",
          ) ||
          ""
        ).trim()
      : "";

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;
    const organisationData =
      organisationDocument.data() as
        Record<string, unknown>;
    const currentWorkspaceId =
      cleanWorkspaceId(
        organisationData.currentWorkspaceId,
      );

    const workspaceCandidates =
      Array.from(
        new Set(
          [
            selectedWorkspaceHint,
            currentWorkspaceId,
          ].filter(Boolean),
        ),
      );

    for (
      const workspaceId
      of workspaceCandidates
    ) {
      const workspaceSnapshot =
        await getDoc(
          doc(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
            workspaceId,
          ),
        );

      if (
        workspaceSnapshot.exists()
      ) {
        const result = {
          organisationId,
          workspaceId,
        };

        persistWorkspaceIds(
          result,
        );

        return result;
      }
    }

    const workspaces =
      await getDocs(
        firestoreQuery(
          collection(
            db,
            "Organisation",
            organisationId,
            "WorkSpace",
          ),
          where(
            "ownerUid",
            "==",
            uid,
          ),
          limit(5),
        ),
      );

    if (
      !workspaces.empty
    ) {
      const result = {
        organisationId,
        workspaceId:
          workspaces.docs[0].id,
      };

      persistWorkspaceIds(
        result,
      );

      return result;
    }
  }

  const people =
    await getDocs(
      firestoreQuery(
        collectionGroup(
          db,
          "People",
        ),
        where(
          "uid",
          "==",
          uid,
        ),
        limit(10),
      ),
    );

  for (
    const personDocument
    of people.docs
  ) {
    const data =
      personDocument.data() as
        Record<string, unknown>;

    const status =
      cleanWorkspaceId(
        data.status,
      ).toLowerCase();

    if (
      status === "disabled" ||
      status === "inactive"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceId(
        data.organisationId,
      ) ||
      cleanWorkspaceId(
        data.organizationId,
      );

    const workspaceId =
      cleanWorkspaceId(
        data.workspaceId,
      ) ||
      cleanWorkspaceId(
        data.workSpaceId,
      );

    if (
      !organisationId ||
      !workspaceId
    ) {
      continue;
    }

    const result = {
      organisationId,
      workspaceId,
    };

    persistWorkspaceIds(
      result,
    );

    return result;
  }

  throw new NoBanticoAccountError();
}

function buildDiscoverUrl(
  uid: string,
  workspace:
    BanticoWorkspaceContext,
) {
  const params =
    new URLSearchParams({
      organisationId:
        workspace.organisationId,
      workspaceId:
        workspace.workspaceId,
      userId:
        uid,
    });

  return `/dashboard?${params.toString()}`;
}

type WorkspaceMembership = {
  id: string;
  businessId: string;
  ownerUid: string;
  role: string;
  status: string;
  accessScope: string;
  projectIds: string[];
  defaultProjectId: string;
};

type InviteContext = {
  isTeamInvite: boolean;
  businessId: string;
  inviteId: string;
  token: string;
  nextUrl: string;
};

function isValidEmail(value: string) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
}

function safeString(value: unknown) {
  return String(value ?? "").trim();
}

function getAxiosError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = error.response?.data as
      | { error?: string; message?: string }
      | undefined;

    return (
      data?.error ||
      data?.message ||
      error.message ||
      "Something went wrong."
    );
  }

  if (error instanceof Error) return error.message;
  return "Something went wrong.";
}

function normalizeInternalPath(value: string | null) {
  const path = safeString(value);

  if (!path || !path.startsWith("/") || path.startsWith("//")) {
    return "";
  }

  return path;
}

function getInviteContextFromNext(nextValue: string): InviteContext {
  const cleanNext = normalizeInternalPath(nextValue);

  if (!cleanNext) {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: "",
    };
  }

  try {
    const url = new URL(cleanNext, "https://app.bantico.com");
    const parts = url.pathname.split("/").filter(Boolean);
    const inviteIndex = parts.findIndex(
      (part, index) => part === "invite" && parts[index - 1] === "team",
    );

    if (inviteIndex === -1) {
      return {
        isTeamInvite: false,
        businessId: "",
        inviteId: "",
        token: "",
        nextUrl: cleanNext,
      };
    }

    const businessId = safeString(parts[inviteIndex + 1]);
    const inviteId = safeString(parts[inviteIndex + 2]);
    const token = safeString(url.searchParams.get("token"));

    return {
      isTeamInvite: Boolean(businessId && inviteId && token),
      businessId,
      inviteId,
      token,
      nextUrl: `${url.pathname}${url.search}`,
    };
  } catch {
    return {
      isTeamInvite: false,
      businessId: "",
      inviteId: "",
      token: "",
      nextUrl: cleanNext,
    };
  }
}

function buildUrl(path: string, params: Record<string, string>) {
  const searchParams = new URLSearchParams();

  Object.entries(params).forEach(([key, value]) => {
    if (safeString(value)) {
      searchParams.set(key, safeString(value));
    }
  });

  const query = searchParams.toString();
  return query ? `${path}?${query}` : path;
}

function isActiveStatus(value: unknown) {
  const status = safeString(value || "active").toLowerCase();

  return (
    status !== "inactive" && status !== "deleted" && status !== "removed"
  );
}

async function getOwnerWorkspace(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const businessSnap = await getDoc(doc(db, "businesses", uid));

  if (!businessSnap.exists()) return null;

  const data = businessSnap.data() as any;

  if (!isActiveStatus(data.status)) return null;

  const projectIds = Array.isArray(data.projectIds)
    ? data.projectIds.map(String)
    : [];

  const defaultProjectId =
    safeString(data.currentProjectId) ||
    safeString(data.lastConnectedProjectId) ||
    safeString(data.lastStripeProjectId) ||
    safeString(data.lastStripeSyncProjectId) ||
    safeString(data.onboarding?.currentProjectId) ||
    (projectIds[0] ? String(projectIds[0]) : "");

  return {
    id: uid,
    businessId: uid,
    ownerUid: uid,
    role: "owner",
    status: safeString(data.status || "active"),
    accessScope: "all_projects",
    projectIds: [],
    defaultProjectId,
  };
}

async function getFirstWorkspaceMembership(
  uid: string,
): Promise<WorkspaceMembership | null> {
  const snap = await getDocs(
    collection(db, "users", uid, "WorkspaceMemberships"),
  );

  const memberships = snap.docs
    .map((membershipDoc) => {
      const data = membershipDoc.data() as any;
      const businessId = safeString(
        data.businessId || data.ownerUid || membershipDoc.id,
      );
      const ownerUid = safeString(
        data.ownerUid || data.businessId || membershipDoc.id,
      );

      return {
        id: membershipDoc.id,
        businessId,
        ownerUid,
        role: safeString(data.role || "member"),
        status: safeString(data.status || "active"),
        accessScope: safeString(data.accessScope || "all_projects"),
        projectIds: Array.isArray(data.projectIds)
          ? data.projectIds.map(String)
          : [],
        defaultProjectId:
          safeString(data.defaultProjectId) ||
          safeString(data.currentProjectId) ||
          (Array.isArray(data.projectIds) && data.projectIds[0]
            ? String(data.projectIds[0])
            : ""),
      } satisfies WorkspaceMembership;
    })
    .filter(
      (membership) =>
        membership.businessId && isActiveStatus(membership.status),
    );

  return memberships[0] || null;
}

function GoogleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      viewBox="0 0 2444 2501"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g clipPath="url(#google-clip)">
        <path
          d="M2443.99 1278.22C2443.99 1175.74 2435.67 1100.95 2417.68 1023.4H1247.42V1485.96H1934.33C1920.49 1600.91 1845.7 1774.03 1679.51 1890.35L1677.18 1905.84L2047.19 2192.48L2072.83 2195.04C2308.26 1977.61 2443.99 1657.69 2443.99 1278.22Z"
          fill="#4285F4"
        />
        <path
          d="M1247.42 2496.95C1583.95 2496.95 1866.47 2386.15 2072.83 2195.04L1679.51 1890.35C1574.26 1963.75 1432.99 2014.99 1247.42 2014.99C917.809 2014.99 638.057 1797.57 538.334 1497.04L523.716 1498.28L138.971 1796.04L133.939 1810.03C338.905 2217.19 759.922 2496.95 1247.42 2496.95Z"
          fill="#34A853"
        />
        <path
          d="M538.334 1497.04C512.021 1419.49 496.792 1336.39 496.792 1250.53C496.792 1164.65 512.021 1081.56 536.949 1004.01L536.252 987.491L146.685 684.949L133.939 691.012C49.4625 859.974 0.989746 1049.71 0.989746 1250.53C0.989746 1451.34 49.4625 1641.07 133.939 1810.03L538.334 1497.04Z"
          fill="#FBBC05"
        />
        <path
          d="M1247.42 486.046C1481.47 486.046 1639.34 587.145 1729.37 671.631L2081.14 328.168C1865.1 127.355 1583.95 4.09668 1247.42 4.09668C759.922 4.09668 338.905 283.849 133.939 691.012L536.949 1004.01C638.058 703.481 917.809 486.046 1247.42 486.046Z"
          fill="#EB4335"
        />
      </g>
      <defs>
        <clipPath id="google-clip">
          <rect
            width="2443"
            height="2500"
            fill="white"
            transform="translate(0.989746 0.525391)"
          />
        </clipPath>
      </defs>
    </svg>
  );
}


function MailIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      className="h-[17px] w-[17px] shrink-0"
      fill="none"
    >
      <rect
        x="3"
        y="5.5"
        width="18"
        height="13"
        rx="2"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="m4.4 7 7.6 5.7L19.6 7"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function LoginFallback() {
  return (
    <div className="flex h-screen w-screen items-center justify-center bg-white text-sm text-zinc-500">
      Loading...
    </div>
  );
}

function LoginPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [step, setStep] = useState<"email" | "verify" | "check_inbox">("email");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [digits, setDigits] = useState<string[]>([
    "",
    "",
    "",
    "",
    "",
    "",
  ]);
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const verifyingRef = useRef(false);

  const auth = useMemo(() => getAuth(app), []);
  const googleProvider = useMemo(() => new GoogleAuthProvider(), []);
  const hasEmailInput = email.trim().length > 0;

  const nextPath = useMemo(
    () => normalizeInternalPath(searchParams.get("next")),
    [searchParams],
  );
  const inviteContext = useMemo(
    () => getInviteContextFromNext(nextPath),
    [nextPath],
  );
  const isTeamInviteLogin = inviteContext.isTeamInvite;

  const loginHint = useMemo(
    () =>
      safeString(
        searchParams.get("login_hint") ||
          searchParams.get("email"),
      ).toLowerCase(),
    [searchParams],
  );

  useEffect(() => {
    let settled = false;
    let unsubscribe =
      () => {};

    unsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          if (settled) {
            return;
          }

          settled = true;
          unsubscribe();

          if (user) {
            if (
              isTeamInviteLogin &&
              inviteContext.nextUrl
            ) {
              router.replace(
                inviteContext.nextUrl,
              );
              return;
            }

            if (
              nextPath &&
              !isTeamInviteLogin
            ) {
              router.replace(
                nextPath,
              );
              return;
            }

            void (
              async () => {
                try {
                  const workspace =
                    await resolveBanticoWorkspaceContext(
                      user.uid,
                    );

                  router.replace(
                    buildDiscoverUrl(
                      user.uid,
                      workspace,
                    ),
                  );
                } catch (
                  workspaceError
                ) {
                  console.error(
                    "Failed to resolve workspace for authenticated login redirect:",
                    workspaceError,
                  );

                  if (
                    workspaceError instanceof
                    NoBanticoAccountError
                  ) {
                    await signOut(auth);
                    setErr(
                      NO_BANTICO_ACCOUNT_MESSAGE,
                    );
                  }

                  setAuthResolved(
                    true,
                  );
                }
              }
            )();

            return;
          }

          setAuthResolved(
            true,
          );
        },
      );

    return () => {
      settled = true;
      unsubscribe();
    };
  }, [
    auth,
    inviteContext.nextUrl,
    isTeamInviteLogin,
    nextPath,
    router,
  ]);

  useEffect(() => {
    if (
      isTeamInviteLogin &&
      loginHint &&
      isValidEmail(loginHint)
    ) {
      setEmail((current) => current || loginHint);
    }
  }, [isTeamInviteLogin, loginHint]);

  async function routeAfterLogin(uid: string) {
    if (isTeamInviteLogin && inviteContext.nextUrl) {
      router.replace(inviteContext.nextUrl);
      return;
    }

    if (nextPath && !isTeamInviteLogin) {
      router.replace(nextPath);
      return;
    }

    const workspace =
      await resolveBanticoWorkspaceContext(
        uid,
      );

    router.replace(
      buildDiscoverUrl(
        uid,
        workspace,
      ),
    );
  }

  async function requestLoginCode() {
    const cleanEmail = email.trim().toLowerCase();

    if (!isValidEmail(cleanEmail)) {
      setErr("Please enter a valid email address.");
      return;
    }

    if (!REQUEST_LOGIN_EMAIL_CODE_URL) {
      setErr("Missing login email code URL.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    setBusy(true);
    setErr(null);
    verifyingRef.current = false;

    try {
      await axios.post(
        REQUEST_LOGIN_EMAIL_CODE_URL,
        {
          email: cleanEmail,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
          next: isTeamInviteLogin ? inviteContext.nextUrl : undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      setEmail(cleanEmail);
      setDigits(["", "", "", "", "", ""]);

      if (isTeamInviteLogin) {
        setStep("check_inbox");
      } else {
        setStep("verify");
        window.setTimeout(() => inputRefs.current[0]?.focus(), 50);
      }
    } catch (error: unknown) {
      setErr(getAxiosError(error));
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (busy) return;

    setBusy(true);
    setErr(null);

    try {
      googleProvider.setCustomParameters({
        prompt: "select_account",
        ...(isTeamInviteLogin && (loginHint || email.trim())
          ? { login_hint: loginHint || email.trim().toLowerCase() }
          : {}),
      });
      const credential = await signInWithPopup(auth, googleProvider);

      /*
       * Firebase creates an Auth identity on the first Google sign-in even
       * from /login. That is not a completed Bantico account. Only /signup
       * may continue into Organisation / WorkSpace / People creation.
       */
      if (
        getAdditionalUserInfo(
          credential,
        )?.isNewUser
      ) {
        try {
          await deleteUser(
            credential.user,
          );
        } catch (cleanupError) {
          console.error(
            "Failed to remove provisional login user:",
            cleanupError,
          );
          await signOut(auth);
        }

        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
        return;
      }

      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      console.error(
        "Google login failed:",
        error,
      );

      if (
        error instanceof
        NoBanticoAccountError
      ) {
        await signOut(auth);
        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
      } else {
        setErr(getAxiosError(error));
      }
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(codeOverride?: string) {
    const enteredCode = (codeOverride ?? digits.join("")).trim();
    const cleanEmail = email.trim().toLowerCase();

    if (verifyingRef.current) return;

    if (!/^\d{6}$/.test(enteredCode)) {
      setErr("Please enter the 6-digit code.");
      return;
    }

    if (!GET_LOGIN_AUTH_TOKEN_URL) {
      setErr("Missing login auth token URL.");
      return;
    }

    if (nextPath.startsWith("/team/invite/") && !isTeamInviteLogin) {
      setErr("Invite link is missing required details.");
      return;
    }

    verifyingRef.current = true;
    setBusy(true);
    setErr(null);

    try {
      const response = await axios.post(
        GET_LOGIN_AUTH_TOKEN_URL,
        {
          email: cleanEmail,
          code: enteredCode,
          authContext: isTeamInviteLogin ? "team_invite" : "login",
          businessId: inviteContext.businessId || undefined,
          ownerUid: inviteContext.businessId || undefined,
          inviteId: inviteContext.inviteId || undefined,
          token: inviteContext.token || undefined,
        },
        {
          headers: {
            "Content-Type": "application/json",
          },
        },
      );

      const credential = await signInWithCustomToken(
        auth,
        response.data.customToken,
      );

      await routeAfterLogin(credential.user.uid);
    } catch (error: unknown) {
      console.error(
        "Email-code login failed:",
        error,
      );

      if (
        error instanceof
        NoBanticoAccountError
      ) {
        await signOut(auth);
        setErr(
          NO_BANTICO_ACCOUNT_MESSAGE,
        );
      } else {
        setErr(getAxiosError(error));
      }
      verifyingRef.current = false;
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (busy) return;

    verifyingRef.current = false;
    setDigits(["", "", "", "", "", ""]);
    await requestLoginCode();
  }

  function handleDigitChange(index: number, value: string) {
    const onlyDigit = value.replace(/\D/g, "").slice(-1);
    const nextDigits = [...digits];

    nextDigits[index] = onlyDigit;
    setDigits(nextDigits);
    setErr(null);

    if (onlyDigit && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }

    const joined = nextDigits.join("");

    if (
      joined.length === 6 &&
      !nextDigits.includes("") &&
      !busy &&
      !verifyingRef.current
    ) {
      void verifyCodeAndContinue(joined);
    }
  }

  function handleKeyDown(
    index: number,
    event: KeyboardEvent<HTMLInputElement>,
  ) {
    if (event.key === "Backspace") {
      if (digits[index]) {
        const nextDigits = [...digits];
        nextDigits[index] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
        return;
      }

      if (index > 0) {
        inputRefs.current[index - 1]?.focus();

        const nextDigits = [...digits];
        nextDigits[index - 1] = "";
        setDigits(nextDigits);
        verifyingRef.current = false;
      }
    }

    if (event.key === "ArrowLeft" && index > 0) {
      inputRefs.current[index - 1]?.focus();
    }

    if (event.key === "ArrowRight" && index < 5) {
      inputRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLInputElement>) {
    event.preventDefault();

    const pasted = event.clipboardData
      .getData("text")
      .replace(/\D/g, "")
      .slice(0, 6);

    if (!pasted) return;

    const nextDigits = ["", "", "", "", "", ""];

    pasted.split("").forEach((character, index) => {
      nextDigits[index] = character;
    });

    setDigits(nextDigits);
    setErr(null);
    verifyingRef.current = false;

    inputRefs.current[
      Math.min(Math.max(pasted.length - 1, 0), 5)
    ]?.focus();

    if (pasted.length === 6 && !busy) {
      void verifyCodeAndContinue(nextDigits.join(""));
    }
  }

  if (!authResolved) {
    return <LoginFallback />;
  }

  if (isTeamInviteLogin && step === "check_inbox") {
    const invitedEmail = email.trim().toLowerCase();

    return (
      <main
        className="relative min-h-screen bg-[#fbfbfb] text-[#252525]"
        style={{
          fontFamily:
            '"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
        }}
      >
        <header className="flex h-[56px] items-center justify-between px-4">
          <button
            type="button"
            onClick={() => router.push("/")}
            className="flex h-7 w-7 items-center justify-center rounded-md outline-none"
            aria-label="Bantico"
          >
            <img
              src="/Bantico_logo.svg"
              alt=""
              className="h-[18px] w-[18px] object-contain"
              draggable={false}
            />
          </button>

          <div className="flex items-center gap-3 text-[12px] text-black/50">
            <span>{invitedEmail}</span>
            <button
              type="button"
              onClick={() => {
                setStep("email");
                setErr(null);
              }}
              className="font-medium text-black/65 transition hover:text-black"
            >
              Log out
            </button>
          </div>
        </header>

        <div className="flex min-h-[calc(100vh-112px)] items-center justify-center px-5 pb-24">
          <div className="w-full max-w-[428px]">
            <h1 className="text-[21px] font-[500] tracking-[-0.025em] text-[#262626]">
              Check your inbox
            </h1>

            <p className="mt-1 max-w-[390px] text-[14px] leading-[1.4] text-black/48">
              To continue, head over to your inbox and click on the verification
              link we just sent you.
            </p>

            {err ? (
              <p
                aria-live="polite"
                className="mt-4 rounded-md bg-red-50 px-3 py-2 text-[12px] leading-5 text-red-600"
              >
                {err}
              </p>
            ) : null}

            <div className="mt-6 flex flex-col gap-2.5">
              <a
                href="https://mail.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="relative flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white px-4 text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                <span className="absolute left-4 flex h-[20px] w-[20px] items-center justify-center overflow-hidden rounded-[3px]">
                  <img
                    src="/Gmail.png"
                    alt=""
                    width={20}
                    height={20}
                    className="h-[20px] w-[20px] object-contain"
                    draggable={false}
                  />
                </span>
                <span>Open Gmail</span>
              </a>

              <a
                href="https://outlook.live.com/mail/"
                target="_blank"
                rel="noopener noreferrer"
                className="relative flex h-[40px] items-center justify-center rounded-[6px] border border-black/[0.09] bg-white px-4 text-[14px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition hover:bg-black/[0.015]"
              >
                <span className="absolute left-4 flex h-[20px] w-[20px] items-center justify-center">
                  <img
                    src="/outlook.png"
                    alt=""
                    width={20}
                    height={20}
                    className="h-[20px] w-[20px] object-contain"
                    draggable={false}
                  />
                </span>
                <span>Open Outlook</span>
              </a>

              <button
                type="button"
                onClick={() => void resendCode()}
                disabled={busy}
                className="relative flex h-[40px] w-full items-center justify-center rounded-[6px] border-[0.5px] border-black bg-black px-4 text-[14px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition hover:bg-[#171717] disabled:cursor-default disabled:opacity-40"
              >
                <span className="absolute left-4 flex items-center justify-center text-white">
                  <MailIcon />
                </span>
                <span>{busy ? "Sending…" : "Resend email"}</span>
              </button>
            </div>
          </div>
        </div>

        <footer className="absolute inset-x-0 bottom-5 flex items-center justify-center gap-8 text-[11px] text-black/40">
          <a
            href="https://bantico.com/terms"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Terms
          </a>
          <a
            href="https://bantico.com/privacy"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Privacy
          </a>
          <a
            href="https://bantico.com"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black/60"
          >
            Support
          </a>
        </footer>
      </main>
    );
  }

  return (
    <main
      className="relative min-h-screen bg-[#F5F5F5] text-[#34343A]"
      style={{
        fontFamily:
          '"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      }}
    >
      <div className="flex min-h-screen w-full items-center justify-center px-6 py-16">
        <div className="flex w-full max-w-[480px] flex-col items-center justify-center">
       <button
  type="button"
  onClick={() => router.push("/")}
  className="flex h-[44px] w-[44px] items-center justify-start self-start rounded-[6px] outline-none transition hover:bg-black/[0.06] focus-visible:ring-2 focus-visible:ring-[#7A74FF]/25"
  aria-label="Go to Bantico home"
>
  <img
    src="/Bantico_logo.svg"
    alt=""
    width={24}
    height={24}
    className="h-6 w-6 object-contain"
    draggable={false}
  />
</button>

<div className="flex w-full flex-col gap-[6px] py-6">
  <div className="text-[28px] font-[500] leading-[1.28] tracking-[-0.015em] text-[#2B2C31]">
    Bantico
  </div>

  <div className="text-[15px] font-[425] leading-6 text-black/50">
    {step === "email"
      ? "Sign up or log in to continue"
      : "Enter the code we sent to your email"}
  </div>
</div>

          {step === "email" ? (
            <>
              <div className="flex w-full flex-col items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void continueWithGoogle()}
                  disabled={busy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-md border-[0.5px] border-black bg-black px-[14px] text-[15px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] focus-visible:border-[#7A74FF]/50 disabled:cursor-default disabled:opacity-40"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                    <GoogleIcon />
                  </span>
                  <span className="leading-6">Continue with Google</span>
                </button>

              </div>

              <div className="relative flex w-full items-center gap-[6px]">
                <div className="grow border-t border-black/[0.12]" />
                <span className="py-6 text-[13px] font-[425] text-black/35">
                  or
                </span>
                <div className="grow border-t border-black/[0.12]" />
              </div>

              <form
                className="grid w-full items-center justify-items-center"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy && hasEmailInput) {
                    void requestLoginCode();
                  }
                }}
              >
                <div className="relative h-[44px] w-full">
                  <input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setErr(null);
                    }}
                    placeholder="Enter your work email…"
                    autoComplete="email"
                    autoFocus
                    disabled={busy}
                    aria-invalid={Boolean(err)}
                    className="flex min-h-11 w-full min-w-0 rounded-md border-[0.5px] border-black/[0.16] bg-transparent py-2 pr-10 pl-3 text-[15px] text-[#2D2E33] outline-none transition placeholder:text-black/35 hover:border-black/30 focus:border-[#7A74FF]/60 focus:ring-1 focus:ring-[#7A74FF]/20 disabled:cursor-not-allowed disabled:opacity-50"
                  />

                  <button
                    type="submit"
                    aria-label="Continue with email"
                    disabled={busy || !hasEmailInput}
                    className="absolute right-2 top-1/2 flex h-6 min-w-6 -translate-y-1/2 items-center justify-center rounded-md border border-transparent bg-transparent px-[7px] text-[#2D2E33] outline-none transition hover:opacity-60 disabled:cursor-default disabled:opacity-30"
                  >
                    <svg
                      aria-hidden="true"
                      width="18"
                      height="18"
                      viewBox="0 0 64 64"
                      className="h-[18px] w-[18px] fill-current"
                    >
                      <path d="M38.4276 48.4568C37.6464 49.239 36.3791 49.2398 35.5969 48.4585C34.8148 47.6773 34.814 46.41 35.5952 45.6278L47.2162 34.0209H12.01C10.9054 34.0209 10.01 33.1255 10.01 32.0209C10.01 30.9164 10.9054 30.0209 12.01 30.0209H47.1823L35.5952 18.4478C34.814 17.6657 34.8148 16.3984 35.5969 15.6171C36.3791 14.8359 37.6464 14.8367 38.4276 15.6188L53.45 30.6233C54.2312 31.403 54.2326 32.6683 53.4529 33.4495C53.452 33.4505 53.451 33.4515 53.45 33.4524L38.4276 48.4568Z" />
                    </svg>
                  </button>

                  <div
                    aria-live="polite"
                    className="mt-1 min-h-4 text-left text-[12px] text-rose-600"
                  >
                    {err || ""}
                  </div>
                </div>
              </form>

              <p className="mt-6 mb-0 w-full text-[13px] leading-5 text-black/45">
                By continuing, you acknowledge that you understand and agree to
                the{" "}
                <a
                  className="font-[500] text-black/60 hover:text-black"
                  href="https://bantico.com/terms"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Terms &amp; Conditions
                </a>{" "}
                and{" "}
                <a
                  className="font-[500] text-black/60 hover:text-black"
                  href="https://bantico.com/privacy"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Privacy Policy
                </a>
                .
              </p>
            </>
          ) : (
            <div className="w-full">
              <p className="text-[13px] leading-5 text-black/50">
                Enter the 6-digit code sent to{" "}
                <span className="font-[500] text-[#2D2E33]">
                  {email.trim().toLowerCase()}
                </span>
                .
              </p>

              <div className="mt-6 grid grid-cols-6 gap-2">
                {digits.map((digit, index) => (
                  <input
                    key={index}
                    ref={(element) => {
                      inputRefs.current[index] = element;
                    }}
                    value={digit}
                    onChange={(event) =>
                      handleDigitChange(index, event.target.value)
                    }
                    onKeyDown={(event) => handleKeyDown(index, event)}
                    onPaste={handlePaste}
                    inputMode="numeric"
                    autoComplete={index === 0 ? "one-time-code" : "off"}
                    maxLength={1}
                    disabled={busy}
                    className="h-11 min-w-0 rounded-md border-[0.5px] border-black/[0.16] bg-transparent text-center text-[17px] font-[500] text-[#2D2E33] outline-none transition hover:border-black/30 focus:border-[#7A74FF]/60 focus:ring-1 focus:ring-[#7A74FF]/20 disabled:opacity-50"
                    aria-label={`Digit ${index + 1}`}
                  />
                ))}
              </div>

              <div
                aria-live="polite"
                className="mt-2 min-h-4 text-[12px] text-rose-600"
              >
                {err || ""}
              </div>

              <button
                type="button"
                onClick={() => void verifyCodeAndContinue()}
                disabled={busy || digits.join("").length !== 6}
                className="mt-4 flex h-11 w-full items-center justify-center rounded-md bg-[#2D2E33] px-[14px] text-[15px] font-[500] text-white outline-none transition hover:bg-black disabled:cursor-default disabled:opacity-35"
              >
                {busy ? "Verifying…" : "Continue"}
              </button>

              <div className="mt-5 flex items-center justify-between text-[12px]">
                <button
                  type="button"
                  onClick={() => {
                    if (busy) return;
                    verifyingRef.current = false;
                    setStep("email");
                    setDigits(["", "", "", "", "", ""]);
                    setErr(null);
                  }}
                  disabled={busy}
                  className="font-[500] text-black/45 transition hover:text-black/70 disabled:opacity-40"
                >
                  Change email
                </button>

                <button
                  type="button"
                  onClick={() => void resendCode()}
                  disabled={busy}
                  className="font-[500] text-black/55 transition hover:text-black disabled:opacity-40"
                >
                  Resend code
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="fixed inset-x-0 bottom-0 flex w-full justify-center gap-8 px-0 py-5 text-[12px]">
        <a
          className="text-black/45 transition hover:text-black/65"
          href="https://bantico.com/terms"
          rel="noopener noreferrer"
          target="_blank"
        >
          Terms
        </a>
        <a
          className="text-black/45 transition hover:text-black/65"
          href="https://bantico.com/privacy"
          rel="noopener noreferrer"
          target="_blank"
        >
          Privacy
        </a>
        <a
          className="text-black/45 transition hover:text-black/65"
          href="https://bantico.com"
          rel="noopener noreferrer"
          target="_blank"
        >
          Support
        </a>
      </footer>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginPageContent />
    </Suspense>
  );
}
