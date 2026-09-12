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
  CheckCircle2,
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
    <main className="activation-page">
      <section className="activation-card">
        <div className="brand">
          Bantico
        </div>

        {activated ? (
          <>
            <div className="success-icon">
              <CheckCircle2
                size={24}
                strokeWidth={1.7}
              />
            </div>

            <h1>
              Continue to Reddit
            </h1>

            <p>
              {isTest
                ? "The invitation step is working. Continue to the real Connect Reddit onboarding step."
                : "Your workspace is activated. Continue to connect your Reddit account."}
            </p>

            <button
              type="button"
              onClick={
                continueToRedditSetup
              }
            >
              Continue
            </button>

            {isTest ? (
              <div className="fine-print">
                Test mode still does not claim or change customer ownership.
              </div>
            ) : null}
          </>
        ) : (
          <>
            <h1>
              {isTest
                ? "Bantico invitation test"
                : "Your Bantico workspace is ready"}
            </h1>

            <p>
              {isTest
                ? "This is the safe internal test page. Clicking below will not claim a workspace or change any customer data."
                : "Activate your account to take ownership of the workspace. Next, you&apos;ll connect your Reddit account from this browser."}
            </p>

            {!linkValid ? (
              <div className="error">
                This invitation link is incomplete. Ask Bantico to send a new invitation.
              </div>
            ) : null}

            {error ? (
              <div className="error">
                {error}
              </div>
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
            >
              {busy ? (
                <>
                  <Loader2
                    size={15}
                    className="spinner"
                  />
                  Activating…
                </>
              ) : (
                isTest
                  ? "Confirm test"
                  : "Activate workspace"
              )}
            </button>

            <div className="fine-print">
              {isTest
                ? "Test mode does not create or claim a customer invitation."
                : "This invitation is single-use and expires after 7 days."}
            </div>
          </>
        )}
      </section>

      <style jsx>{`
        .activation-page {
          width: 100%;
          min-height: 100vh;
          display: flex;
          align-items: center;
          justify-content: center;
          box-sizing: border-box;
          padding: 24px;
          background: #f7f7f8;
          color: #181925;
          font-family: "OpenRunde", "Open Runde", "Inter", sans-serif;
        }

        .activation-card {
          width: 100%;
          max-width: 460px;
          box-sizing: border-box;
          padding: 30px;
          border-radius: 14px;
          background: #fff;
          box-shadow:
            0 1px 2px rgba(0,0,0,.05),
            0 0 0 1px rgba(0,0,0,.08);
        }

        .brand {
          margin-bottom: 34px;
          color: #181925;
          font-size: 18px;
          line-height: 24px;
          font-weight: 700;
          letter-spacing: -.03em;
        }

        h1 {
          margin: 0;
          color: #181925;
          font-size: 27px;
          line-height: 34px;
          font-weight: 600;
          letter-spacing: -.045em;
        }

        p {
          margin: 10px 0 0;
          color: #747b86;
          font-size: 14px;
          line-height: 22px;
        }

        button {
          width: 100%;
          height: 42px;
          margin-top: 26px;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 8px;
          border: 0;
          border-radius: 8px;
          background: #181925;
          color: #fff;
          font: inherit;
          font-size: 14px;
          font-weight: 600;
          cursor: pointer;
        }

        button:disabled {
          opacity: .5;
          cursor: not-allowed;
        }

        .error {
          margin-top: 18px;
          padding: 10px 12px;
          border-radius: 8px;
          background: #fff3f0;
          color: #b42318;
          font-size: 13px;
          line-height: 19px;
        }

        .fine-print {
          margin-top: 13px;
          color: #a0a5ae;
          font-size: 11px;
          line-height: 17px;
          text-align: center;
        }

        .success-icon {
          width: 42px;
          height: 42px;
          margin-bottom: 18px;
          display: flex;
          align-items: center;
          justify-content: center;
          border-radius: 999px;
          background: #effbf2;
          color: #33a852;
        }

        .spinner {
          animation: spin .8s linear infinite;
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </main>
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
