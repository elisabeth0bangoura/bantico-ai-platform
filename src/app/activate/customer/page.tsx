"use client";

import {
  Suspense,
  useMemo,
  useState,
} from "react";
import {
  useRouter,
  useSearchParams,
} from "next/navigation";
import {
  Loader2,
} from "lucide-react";
import {
  signInWithCustomToken,
} from "firebase/auth";
import {
  getFunctions,
  httpsCallable,
} from "firebase/functions";

import {
  auth,
} from "@/lib/firebaseClient";

type ClaimResult = {
  success?: boolean;
  customToken?: string;
  uid?: string;
  email?: string;
  organisationId?: string;
  workspaceId?: string;
  next?: string;
  ownerProfile?: {
    firstName?: string;
    lastName?: string;
    fullName?: string;
    email?: string;
    role?: string;
    professionalRole?: string;
    professionalRoleLabel?: string;
  };
};

const SIGNUP_DRAFT_KEY =
  "bantico_signup_draft";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const SIGNUP_EMAIL_KEY =
  "bantico.signup.email";

const INTERNAL_TEST_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const INTERNAL_TEST_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

function errorMessage(
  error: unknown,
) {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof (
      error as {
        message?: unknown;
      }
    ).message === "string"
  ) {
    return (
      error as {
        message: string;
      }
    ).message
      .replace(
        /^Firebase:\s*/i,
        "",
      )
      .replace(
        /\s*\(functions\/[a-z-]+\)\.?$/i,
        "",
      );
  }

  return (
    "Could not activate this workspace."
  );
}

function readStoredDraft() {
  if (
    typeof window ===
    "undefined"
  ) {
    return {};
  }

  try {
    const stored =
      window.sessionStorage
        .getItem(
          SIGNUP_DRAFT_KEY,
        );

    if (!stored) {
      return {};
    }

    const parsed =
      JSON.parse(
        stored,
      );

    return (
      parsed &&
      typeof parsed === "object" &&
      !Array.isArray(parsed)
    )
      ? parsed as Record<
          string,
          unknown
        >
      : {};
  } catch {
    return {};
  }
}

function CustomerActivationContent() {
  const router =
    useRouter();

  const searchParams =
    useSearchParams();

  const isTest =
    useMemo(
      () =>
        searchParams.get(
          "test",
        ) === "1",
      [
        searchParams,
      ],
    );

  const inviteId =
    useMemo(
      () =>
        (
          searchParams.get(
            "inviteId",
          ) ||
          ""
        ).trim(),
      [
        searchParams,
      ],
    );

  const token =
    useMemo(
      () =>
        (
          searchParams.get(
            "token",
          ) ||
          ""
        ).trim(),
      [
        searchParams,
      ],
    );

  const [busy, setBusy] =
    useState(false);

  const [error, setError] =
    useState("");

  const [activated, setActivated] =
    useState(false);

  const [nextPath, setNextPath] =
    useState(
      "/signup/connect-reddit",
    );

  const linkValid =
    isTest ||
    Boolean(
      inviteId &&
      token,
    );

  async function activateWorkspace() {
    if (
      busy ||
      !linkValid
    ) {
      return;
    }

    if (isTest) {
      setNextPath(
        "/signup/connect-reddit",
      );
      setActivated(true);
      return;
    }

    setBusy(true);
    setError("");

    try {
      const functions =
        getFunctions(
          auth.app,
          "europe-west3",
        );

      const claimInvite =
        httpsCallable<
          {
            inviteId: string;
            token: string;
          },
          ClaimResult
        >(
          functions,
          "claimCustomerBaseInvite",
        );

      const response =
        await claimInvite({
          inviteId,
          token,
        });

      const result =
        response.data;

      const customToken =
        String(
          result.customToken ||
          "",
        ).trim();

      const organisationId =
        String(
          result.organisationId ||
          "",
        ).trim();

      const workspaceId =
        String(
          result.workspaceId ||
          "",
        ).trim();

      const email =
        String(
          result.email ||
          "",
        )
          .trim()
          .toLowerCase();

      if (
        !customToken ||
        !organisationId ||
        !workspaceId
      ) {
        throw new Error(
          "The activation response is incomplete.",
        );
      }

      await signInWithCustomToken(
        auth,
        customToken,
      );

      /*
       * The customer has already been fully created by the admin.
       * These signup keys only tell the existing Reddit onboarding page which
       * Organisation/WorkSpace it should connect from the customer's browser.
       */
      const currentDraft =
        readStoredDraft();

      const ownerProfile =
        result.ownerProfile &&
        typeof result.ownerProfile ===
          "object"
          ? result.ownerProfile
          : {};

      window.sessionStorage
        .setItem(
          ORGANISATION_ID_KEY,
          organisationId,
        );

      window.sessionStorage
        .setItem(
          WORKSPACE_ID_KEY,
          workspaceId,
        );

      if (email) {
        window.sessionStorage
          .setItem(
            SIGNUP_EMAIL_KEY,
            email,
          );
      }

      window.sessionStorage
        .setItem(
          SIGNUP_DRAFT_KEY,
          JSON.stringify({
            ...currentDraft,
            organisationId,
            workspaceId,
            owner: {
              ...(
                currentDraft.owner &&
                typeof currentDraft.owner ===
                  "object" &&
                !Array.isArray(
                  currentDraft.owner,
                )
                  ? currentDraft.owner
                  : {}
              ),
              ...ownerProfile,
              email,
              role:
                "owner",
            },
          }),
        );

      window.sessionStorage
        .removeItem(
          "bantico.demoMode",
        );

      setNextPath(
        result.next ||
        "/signup/connect-reddit",
      );

      setActivated(true);
    } catch (cause) {
      console.error(
        "Customer workspace activation failed:",
        cause,
      );

      setError(
        errorMessage(
          cause,
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  function continueToRedditSetup() {
    if (
      typeof window ===
      "undefined"
    ) {
      return;
    }

    if (isTest) {
      /*
       * Test mode intentionally does not claim or modify any workspace.
       * It only gives the existing Connect Reddit onboarding page the
       * internal Bantico workspace context through sessionStorage.
       */
      window.sessionStorage
        .setItem(
          ORGANISATION_ID_KEY,
          INTERNAL_TEST_ORGANISATION_ID,
        );

      window.sessionStorage
        .setItem(
          WORKSPACE_ID_KEY,
          INTERNAL_TEST_WORKSPACE_ID,
        );

      const currentDraft =
        readStoredDraft();

      window.sessionStorage
        .setItem(
          SIGNUP_DRAFT_KEY,
          JSON.stringify({
            ...currentDraft,
            organisationId:
              INTERNAL_TEST_ORGANISATION_ID,
            workspaceId:
              INTERNAL_TEST_WORKSPACE_ID,
          }),
        );
    }

    router.push(
      nextPath ||
      "/signup/connect-reddit",
    );
  }

  return (
    <div className="relative h-screen overflow-hidden bg-white text-[#414141]">
      <div className="flex min-h-screen bg-white">
        <div className="flex min-w-0 flex-grow flex-col">
          <div className="sticky top-0 z-40 shrink-0 border-b border-black/[0.03] bg-white/95 px-8 pb-0 pt-8 backdrop-blur-sm">
            <button
              type="button"
              aria-label="Bantico home"
              className="inline-flex items-center gap-2.5"
            >
              <img
                src="/Bantico_logo.svg"
                alt=""
                className="h-7 w-7 object-contain"
                draggable={false}
              />
            </button>
          </div>

          <div className="activation-scroll-area min-h-0 flex-1 overflow-y-auto overscroll-contain px-8">
            <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center py-8">
              {activated ? (
                <div className="w-full">
                  <div className="mb-10">
                    <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
                      Continue to Reddit
                    </h1>

                    <p className="mt-4 text-sm leading-6 text-[#69707d]">
                      {isTest
                        ? "The invitation step is working. Continue to the same Reddit connection step your customers will use."
                        : "Your workspace is activated. Continue to connect your Reddit account."}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={
                      continueToRedditSetup
                    }
                    className="inline-flex h-9 items-center rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white transition hover:bg-[#6B64F5]"
                  >
                    Continue
                  </button>

                  {isTest ? (
                    <p className="mt-4 text-[12px] leading-5 text-[#9CA3AF]">
                      Test mode does not claim or change customer ownership.
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="w-full">
                  <div className="mb-10">
                    <h1 className="text-3xl font-semibold leading-[1.08] tracking-[-0.04em] text-[#111111]">
                      {isTest
                        ? "Bantico invitation test"
                        : "Your Bantico workspace is ready"}
                    </h1>

                    <p className="mt-4 text-sm leading-6 text-[#69707d]">
                      {isTest
                        ? "Confirm the invitation flow, then continue to the same Reddit setup your customers will see."
                        : "Activate your account to take ownership of the workspace. Next, you'll connect Reddit from this browser."}
                    </p>
                  </div>

                  {!linkValid ? (
                    <p className="mb-4 text-[12px] leading-5 text-red-600">
                      This invitation link is incomplete. Ask Bantico to send a new invitation.
                    </p>
                  ) : null}

                  {error ? (
                    <p className="mb-4 text-[12px] leading-5 text-red-600">
                      {error}
                    </p>
                  ) : null}

                  <button
                    type="button"
                    onClick={
                      activateWorkspace
                    }
                    disabled={
                      busy ||
                      !linkValid
                    }
                    className="inline-flex h-9 items-center gap-2 rounded-md bg-[#7A74FF] px-4 text-sm font-medium text-white transition hover:bg-[#6B64F5] disabled:cursor-not-allowed disabled:opacity-55"
                  >
                    {busy ? (
                      <>
                        <Loader2
                          size={14}
                          className="animate-spin"
                        />
                        Activating...
                      </>
                    ) : (
                      isTest
                        ? "Confirm test"
                        : "Activate workspace"
                    )}
                  </button>

                  <p className="mt-4 text-[12px] leading-5 text-[#9CA3AF]">
                    {isTest
                      ? "Test mode does not create or claim a customer invitation."
                      : "This invitation is single-use and expires after 7 days."}
                  </p>
                </div>
              )}
            </div>
          </div>

          <footer className="flex w-full shrink-0 flex-col items-center justify-between gap-5 px-8 pb-8 pt-4 text-[12px] text-[#777b79] lg:flex-row">
            <div>
              Already have an account?{" "}
              <button
                type="button"
                onClick={() =>
                  router.push("/login")
                }
                className="text-[#7A74FF] transition hover:text-[#6B64F5]"
              >
                Log In
              </button>
            </div>

            <div className="flex items-center gap-5">
              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Privacy
              </button>

              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Terms
              </button>

              <button
                type="button"
                className="transition hover:text-[#414141]"
              >
                Learn
              </button>
            </div>
          </footer>
        </div>
      </div>

      <style jsx global>{`
        .activation-scroll-area {
          scrollbar-width: none !important;
          -ms-overflow-style: none !important;
        }

        .activation-scroll-area::-webkit-scrollbar {
          display: none !important;
          width: 0 !important;
          height: 0 !important;
        }
      `}</style>
    </div>
  );
}

export default function CustomerActivationPage() {
  return (
    <Suspense
      fallback={
        <main
          style={{
            minHeight:
              "100vh",
            display:
              "grid",
            placeItems:
              "center",
            fontFamily:
              '"OpenRunde", "Inter", sans-serif',
            color:
              "#747b86",
          }}
        >
          Loading invitation…
        </main>
      }
    >
      <CustomerActivationContent />
    </Suspense>
  );
}
