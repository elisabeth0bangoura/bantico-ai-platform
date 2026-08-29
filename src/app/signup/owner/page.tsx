"use client";

import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { useRouter } from "next/navigation";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithCustomToken,
  signInWithPopup,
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

import {
  app,
  db,
} from "@/lib/firebaseClient";
import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const REQUEST_EMAIL_CODE_URL =
  process.env.NEXT_PUBLIC_REQUEST_EMAIL_CODE_URL ||
  "https://requestemailcode-d75swaux4a-ey.a.run.app";

const GET_AUTH_TOKEN_URL =
  process.env.NEXT_PUBLIC_GET_AUTH_TOKEN_URL ||
  "https://getauthtoken-d75swaux4a-ey.a.run.app";

function GoogleIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4 shrink-0"
      viewBox="0 0 2444 2501"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
    >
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
    </svg>
  );
}

function isValidEmail(
  value: string,
) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(
    value.trim(),
  );
}

type JsonObject =
  Record<string, unknown>;

async function postJson<T extends JsonObject>(
  url: string,
  body: JsonObject,
): Promise<T> {
  const response =
    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type":
          "application/json",
      },
      body: JSON.stringify(body),
    });

  let data:
    | JsonObject
    | null = null;

  try {
    data =
      (await response.json()) as
        JsonObject;
  } catch {
    data = null;
  }

  if (!response.ok) {
    const message =
      typeof data?.error ===
      "string"
        ? data.error
        : typeof data?.details ===
            "string"
          ? data.details
          : `Request failed (${response.status}).`;

    throw new Error(message);
  }

  return (data || {}) as T;
}

function getErrorMessage(
  error: unknown,
) {
  if (error instanceof Error) {
    return error.message;
  }

  return "Something went wrong. Please try again.";
}

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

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

async function resolveBanticoWorkspaceContext(
  uid: string,
): Promise<BanticoWorkspaceContext> {
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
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

  throw new Error(
    "Your Bantico organisation or workspace could not be found.",
  );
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

  return `/discover?${params.toString()}`;
}

export default function SignUpPage() {
  const router = useRouter();

  const auth =
    useMemo(
      () => getAuth(app),
      [],
    );

  const [step, setStep] =
    useState<
      "email" | "verify"
    >("email");

  const [email, setEmail] =
    useState("");

  const [digits, setDigits] =
    useState([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

  const [busy, setBusy] =
    useState(false);

  const [googleBusy, setGoogleBusy] =
    useState(false);

  const [authResolved, setAuthResolved] =
    useState(false);

  const [error, setError] =
    useState<string | null>(
      null,
    );

  const inputRefs =
    useRef<
      Array<HTMLInputElement | null>
    >([]);

  const verifyingRef =
    useRef(false);

  const signupStartedRef =
    useRef(false);

  const signupViewedRef =
    useRef(false);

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
                    "Failed to resolve workspace for authenticated signup redirect:",
                    workspaceError,
                  );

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
    router,
  ]);

  useEffect(() => {
    if (
      !authResolved ||
      typeof window ===
      "undefined"
    ) {
      return;
    }

    window.sessionStorage.removeItem(
      "bantico_signup_progress",
    );

    if (
      !signupViewedRef.current
    ) {
      signupViewedRef.current =
        true;

      trackMixpanel(
        "Sign Up Page Viewed",
        {
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );
    }

    const storedEmail =
      window.sessionStorage.getItem(
        "bantico.signup.email",
      );

    if (storedEmail) {
      setEmail(storedEmail);
    }
  }, [authResolved]);

  const cleanEmail =
    email
      .trim()
      .toLowerCase();

  const canContinue =
    isValidEmail(cleanEmail) &&
    !busy &&
    !googleBusy;

  const enteredCode =
    digits.join("");

  function saveAuthenticatedUser(
    uid: string,
    verifiedEmail: string,
    authMethod:
      | "email"
      | "google",
  ) {
    if (
      typeof window ===
      "undefined"
    ) {
      return;
    }

    const previousUid =
      window.sessionStorage.getItem(
        "bantico.signup.uid",
      );

    /*
     * A different authenticated user must never inherit
     * Organisation / WorkSpace IDs or onboarding state
     * from a previous signup in this browser.
     */
    if (previousUid !== uid) {
      window.sessionStorage.removeItem(
        ORGANISATION_ID_KEY,
      );

      window.sessionStorage.removeItem(
        WORKSPACE_ID_KEY,
      );

      window.sessionStorage.removeItem(
        "bantico_signup_draft",
      );

      window.sessionStorage.removeItem(
        "bantico.signup.ownerProfileImage",
      );

      window.sessionStorage.removeItem(
        "bantico_signup_progress",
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
    }

    window.sessionStorage.setItem(
      "bantico.signup.uid",
      uid,
    );

    window.sessionStorage.setItem(
      "bantico.signup.email",
      verifiedEmail,
    );

    window.sessionStorage.setItem(
      "bantico.signup.authMethod",
      authMethod,
    );

    window.sessionStorage.setItem(
      "bantico_signup_draft",
      JSON.stringify({
        uid,
        email:
          verifiedEmail,
        authMethod,
      }),
    );
  }

  async function requestVerificationCode(
    reason:
      | "initial"
      | "resend" = "initial",
  ) {
    if (
      !isValidEmail(
        cleanEmail,
      )
    ) {
      setError(
        "Please enter a valid email address.",
      );

      return;
    }

    if (busy) return;

    setBusy(true);
    setError(null);

    if (
      reason === "initial" &&
      !signupStartedRef.current
    ) {
      signupStartedRef.current =
        true;

      trackMixpanel(
        "Sign Up Started",
        {
          authMethod:
            "email",
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );
    }

    try {
      await postJson<{
        ok?: boolean;
      }>(
        REQUEST_EMAIL_CODE_URL,
        {
          email:
            cleanEmail,
        },
      );

      window.sessionStorage.setItem(
        "bantico.signup.email",
        cleanEmail,
      );

      setEmail(cleanEmail);

      trackMixpanel(
        reason === "resend"
          ? "Email Code Resent"
          : "Email Code Sent",
        {
          authMethod:
            "email",
        },
      );

      setDigits([
        "",
        "",
        "",
        "",
        "",
        "",
      ]);

      verifyingRef.current =
        false;

      setStep("verify");

      window.setTimeout(
        () =>
          inputRefs.current[
            0
          ]?.focus(),
        50,
      );
    } catch (caught) {
      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function verifyCodeAndContinue(
    codeOverride?: string,
  ) {
    const code =
      (
        codeOverride ??
        digits.join("")
      ).trim();

    if (
      verifyingRef.current ||
      busy
    ) {
      return;
    }

    if (
      !/^\d{6}$/.test(
        code,
      )
    ) {
      setError(
        "Please enter the 6-digit code.",
      );

      return;
    }

    verifyingRef.current =
      true;

    setBusy(true);
    setError(null);

    try {
      const result =
        await postJson<{
          ok?: boolean;
          customToken?: string;
          uid?: string;
          email?: string;
        }>(
          GET_AUTH_TOKEN_URL,
          {
            email:
              cleanEmail,
            code,
          },
        );

      if (
        !result.customToken
      ) {
        throw new Error(
          "Authentication token was not returned.",
        );
      }

      /*
       * getAuthToken already created/loaded the Firebase Auth user.
       * This signs the browser into that exact Firebase account.
       */
      const credential =
        await signInWithCustomToken(
          auth,
          result.customToken,
        );

      const uid =
        credential.user.uid;

      const verifiedEmail =
        credential.user.email
          ?.trim()
          .toLowerCase() ||
        result.email
          ?.trim()
          .toLowerCase() ||
        cleanEmail;

      saveAuthenticatedUser(
        uid,
        verifiedEmail,
        "email",
      );

      identifyMixpanelUser(
        uid,
      );

      setMixpanelPeople({
        $email:
          verifiedEmail,
        authMethod:
          "email",
        signupStatus:
          "email_verified",
      });

      trackMixpanel(
        "Account Created",
        {
          authMethod:
            "email",
          userId: uid,
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );

      trackMixpanel(
        "Email Verified",
        {
          authMethod:
            "email",
          userId: uid,
        },
      );

      /*
       * Do NOT create the People Firestore document here.
       *
       * That document belongs at:
       * Organisation/{OrganisationId}/WorkSpace/{WorkSpaceId}/People/{uid}
       *
       * OrganisationId + WorkSpaceId are created later in onboarding.
       */

      router.push(
        "/signup/owner",
      );
    } catch (caught) {
      verifyingRef.current =
        false;

      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function resendCode() {
    if (busy) return;

    verifyingRef.current =
      false;

    setDigits([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

    await requestVerificationCode("resend");
  }

  function changeEmail() {
    verifyingRef.current =
      false;

    setDigits([
      "",
      "",
      "",
      "",
      "",
      "",
    ]);

    setError(null);
    setStep("email");
  }

  function handleDigitChange(
    index: number,
    value: string,
  ) {
    const digit =
      value
        .replace(/\D/g, "")
        .slice(-1);

    const next = [
      ...digits,
    ];

    next[index] =
      digit;

    setDigits(next);
    setError(null);

    verifyingRef.current =
      false;

    if (
      digit &&
      index < 5
    ) {
      inputRefs.current[
        index + 1
      ]?.focus();
    }

    const joined =
      next.join("");

    if (
      joined.length === 6 &&
      !next.includes("") &&
      !busy
    ) {
      void verifyCodeAndContinue(
        joined,
      );
    }
  }

  function handleKeyDown(
    index: number,
    event:
      KeyboardEvent<HTMLInputElement>,
  ) {
    if (
      event.key ===
      "Backspace"
    ) {
      if (digits[index]) {
        const next = [
          ...digits,
        ];

        next[index] = "";

        setDigits(next);

        verifyingRef.current =
          false;

        return;
      }

      if (index > 0) {
        const next = [
          ...digits,
        ];

        next[
          index - 1
        ] = "";

        setDigits(next);

        inputRefs.current[
          index - 1
        ]?.focus();

        verifyingRef.current =
          false;
      }
    }

    if (
      event.key ===
        "ArrowLeft" &&
      index > 0
    ) {
      inputRefs.current[
        index - 1
      ]?.focus();
    }

    if (
      event.key ===
        "ArrowRight" &&
      index < 5
    ) {
      inputRefs.current[
        index + 1
      ]?.focus();
    }
  }

  function handlePaste(
    event:
      ClipboardEvent<HTMLInputElement>,
  ) {
    event.preventDefault();

    const pasted =
      event.clipboardData
        .getData("text")
        .replace(/\D/g, "")
        .slice(0, 6);

    if (!pasted) return;

    const next = [
      "",
      "",
      "",
      "",
      "",
      "",
    ];

    pasted
      .split("")
      .forEach(
        (
          character,
          index,
        ) => {
          next[index] =
            character;
        },
      );

    setDigits(next);
    setError(null);

    verifyingRef.current =
      false;

    const focusIndex =
      Math.min(
        Math.max(
          pasted.length -
            1,
          0,
        ),
        5,
      );

    inputRefs.current[
      focusIndex
    ]?.focus();

    if (
      pasted.length === 6 &&
      !busy
    ) {
      void verifyCodeAndContinue(
        next.join(""),
      );
    }
  }

  async function continueWithGoogle() {
    if (
      busy ||
      googleBusy
    ) {
      return;
    }

    setGoogleBusy(true);
    setError(null);

    if (
      !signupStartedRef.current
    ) {
      signupStartedRef.current =
        true;

      trackMixpanel(
        "Sign Up Started",
        {
          authMethod:
            "google",
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );
    }

    try {
      const provider =
        new GoogleAuthProvider();

      provider.setCustomParameters({
        prompt:
          "select_account",
      });

      const credential =
        await signInWithPopup(
          auth,
          provider,
        );

      const googleEmail =
        credential.user.email
          ?.trim()
          .toLowerCase();

      if (!googleEmail) {
        throw new Error(
          "Google did not return an email address.",
        );
      }

      saveAuthenticatedUser(
        credential.user.uid,
        googleEmail,
        "google",
      );

      identifyMixpanelUser(
        credential.user.uid,
      );

      setMixpanelPeople({
        $email:
          googleEmail,
        authMethod:
          "google",
        signupStatus:
          "email_verified",
      });

      trackMixpanel(
        "Account Created",
        {
          authMethod:
            "google",
          userId:
            credential.user.uid,
          page: "/signup",
          funnel: "signup_paid_activation",
        },
      );

      trackMixpanel(
        "Email Verified",
        {
          authMethod:
            "google",
          userId:
            credential.user.uid,
        },
      );

      /*
       * Same rule for Google:
       * the People document is created later when OrganisationId
       * and WorkSpaceId exist.
       */

      router.push(
        "/signup/owner",
      );
    } catch (caught) {
      setError(
        getErrorMessage(
          caught,
        ),
      );
    } finally {
      setGoogleBusy(false);
    }
  }

  if (!authResolved) {
    return null;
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
                ? "Sign up to continue"
                : "Enter the code we sent to your email"}
            </div>
          </div>

          {step === "email" ? (
            <>
              <div className="flex w-full flex-col items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => void continueWithGoogle()}
                  disabled={busy || googleBusy}
                  className="flex h-11 w-full items-center justify-center gap-2 rounded-md border-[0.5px] border-black bg-black px-[14px] text-[15px] font-[500] text-white shadow-[0_1px_2px_rgba(0,0,0,0.06)] outline-none transition hover:bg-[#1F1F1F] focus-visible:border-[#7A74FF]/50 disabled:cursor-default disabled:opacity-40"
                >
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center">
                    <GoogleIcon />
                  </span>

                  <span className="leading-6">
                    {googleBusy
                      ? "Connecting…"
                      : "Continue with Google"}
                  </span>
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
                  void requestVerificationCode();
                }}
              >
                <div className="relative h-[44px] w-full">
                  <input
                    id="email"
                    type="email"
                    required
                    autoComplete="email"
                    placeholder="Enter your work email…"
                    value={email}
                    disabled={busy || googleBusy}
                    onChange={(event) => {
                      setEmail(event.target.value);
                      setError(null);
                    }}
                    aria-invalid={Boolean(error)}
                    className="flex min-h-11 w-full min-w-0 rounded-md border-[0.5px] border-black/[0.16] bg-transparent py-2 pr-10 pl-3 text-[15px] text-[#2D2E33] outline-none transition placeholder:text-black/35 hover:border-black/30 focus:border-[#7A74FF]/60 focus:ring-1 focus:ring-[#7A74FF]/20 disabled:cursor-not-allowed disabled:opacity-50"
                  />

                  <button
                    type="submit"
                    aria-label="Continue with email"
                    disabled={!canContinue}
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
                    {error || ""}
                  </div>
                </div>
              </form>

              <p className="mt-6 mb-0 w-full text-[13px] leading-5 text-black/45">
                By continuing, you acknowledge that you understand and agree to
                the{" "}
                <a
                  className="font-[500] text-black/60 hover:text-black"
                  href="https://www.bantico.com/legal/terms"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Terms &amp; Conditions
                </a>{" "}
                and{" "}
                <a
                  className="font-[500] text-black/60 hover:text-black"
                  href="https://www.bantico.com/legal/privacy"
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Privacy Policy
                </a>
                .
              </p>

              <p className="mt-5 w-full text-[13px] text-black/45">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => router.push("/login")}
                  className="font-[500] text-black/65 transition hover:text-black"
                >
                  Log in
                </button>
              </p>
            </>
          ) : (
            <div className="w-full">
              <p className="text-[13px] leading-5 text-black/50">
                Enter the 6-digit code sent to{" "}
                <span className="font-[500] text-[#2D2E33]">
                  {cleanEmail}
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
                    onKeyDown={(event) =>
                      handleKeyDown(index, event)
                    }
                    onPaste={handlePaste}
                    inputMode="numeric"
                    autoComplete={
                      index === 0
                        ? "one-time-code"
                        : "off"
                    }
                    maxLength={1}
                    disabled={busy}
                    aria-label={`Verification digit ${index + 1}`}
                    className="h-11 min-w-0 rounded-md border-[0.5px] border-black/[0.16] bg-transparent text-center text-[17px] font-[500] text-[#2D2E33] outline-none transition hover:border-black/30 focus:border-[#7A74FF]/60 focus:ring-1 focus:ring-[#7A74FF]/20 disabled:opacity-50"
                  />
                ))}
              </div>

              <div
                aria-live="polite"
                className="mt-2 min-h-4 text-[12px] text-rose-600"
              >
                {error || ""}
              </div>

              <button
                type="button"
                onClick={() => void verifyCodeAndContinue()}
                disabled={
                  busy ||
                  enteredCode.length !== 6
                }
                className="mt-4 flex h-11 w-full items-center justify-center rounded-md bg-[#2D2E33] px-[14px] text-[15px] font-[500] text-white outline-none transition hover:bg-black disabled:cursor-default disabled:opacity-35"
              >
                {busy
                  ? "Verifying…"
                  : "Continue"}
              </button>

              <div className="mt-5 flex items-center justify-between text-[12px]">
                <button
                  type="button"
                  onClick={changeEmail}
                  disabled={busy}
                  className="font-[500] text-black/45 transition hover:text-black/70 disabled:opacity-40"
                >
                  Change email
                </button>

                <button
                  type="button"
                  onClick={() =>
                    void resendCode()
                  }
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