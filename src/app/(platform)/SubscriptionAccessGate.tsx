"use client";

import React, {
  useCallback,
  useEffect,
  useState,
} from "react";
import {
  doc,
  onSnapshot,
} from "firebase/firestore";
import {
  onAuthStateChanged,
} from "firebase/auth";
import {
  CreditCard,
  LoaderCircle,
} from "lucide-react";

import {
  auth,
  db,
} from "@/lib/firebaseClient";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

const INTERNAL_ADMIN_ORGANISATION_ID =
  "LuUuaL9YM31ZVwrbyWpj";

const INTERNAL_ADMIN_WORKSPACE_ID =
  "SqHlkmTgPE0LHIvFOgeB";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

type AccessState =
  | "loading"
  | "allowed"
  | "blocked";

function clean(value: unknown) {
  return typeof value === "string"
    ? value.trim()
    : "";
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
      clean(
        window.sessionStorage.getItem(
          ORGANISATION_ID_KEY,
        ),
      ) ||
      clean(
        window.localStorage.getItem(
          "banticoOrganisationId",
        ),
      ) ||
      clean(
        window.localStorage.getItem(
          "organisationId",
        ),
      );

    workspaceId =
      clean(
        window.sessionStorage.getItem(
          WORKSPACE_ID_KEY,
        ),
      ) ||
      clean(
        window.localStorage.getItem(
          "bantico:selectedWorkspaceId",
        ),
      ) ||
      clean(
        window.localStorage.getItem(
          "workspaceId",
        ),
      );

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(
          SIGNUP_STORAGE_KEY,
        );

      if (rawDraft) {
        const draft =
          JSON.parse(rawDraft) as {
            organisationId?: unknown;
            workspaceId?: unknown;
          };

        organisationId =
          organisationId ||
          clean(draft.organisationId);

        workspaceId =
          workspaceId ||
          clean(draft.workspaceId);
      }
    }
  } catch {
    // Storage failure must not crash the platform shell.
  }

  return {
    organisationId,
    workspaceId,
  };
}

function billingAllowsAccess(
  workspace:
    | Record<string, unknown>
    | undefined,
) {
  if (!workspace) {
    return false;
  }

  const billing =
    workspace.billing &&
    typeof workspace.billing === "object"
      ? (
          workspace.billing as Record<
            string,
            unknown
          >
        )
      : {};

  const status =
    clean(
      billing.status,
    ).toLowerCase();

  /*
   * internalAccess is reserved for Bantico-owned/internal workspaces
   * that should have permanent access without a Stripe subscription.
   *
   * accessAllowed remains the canonical webhook-controlled value
   * for normal paying customers.
   *
   * The status fallback keeps existing paid workspaces working
   * if they were created before accessAllowed was introduced.
   */
  return (
    billing.internalAccess === true ||
    billing.accessAllowed === true ||
    status === "active" ||
    status === "trialing"
  );
}

function roleCanManageBilling(
  member:
    | Record<string, unknown>
    | undefined,
) {
  if (!member) {
    return false;
  }

  const role =
    clean(member.role).toLowerCase();

  return (
    member.isOwner === true ||
    role === "owner" ||
    role === "admin"
  );
}

function internalMemberAllowsAccess(
  member:
    | Record<string, unknown>
    | undefined,
) {
  if (!member) {
    return false;
  }

  const status =
    clean(member.status).toLowerCase();

  return (
    member.active !== false &&
    status !== "disabled" &&
    status !== "inactive" &&
    status !== "deleted"
  );
}

function BanticoMark() {
  return (
    <div className="flex h-[44px] items-center">
      <img
        src="/Bantico_Logo.png"
        alt="Bantico"
        className="h-[32px] w-auto object-contain"
        draggable={false}
      />
    </div>
  );
}

export default function SubscriptionAccessGate({
  children,
}: {
  children: React.ReactNode;
}) {
  const [accessState, setAccessState] =
    useState<AccessState>("loading");

  const [
    canManageBilling,
    setCanManageBilling,
  ] = useState(false);

  const [
    billingLoading,
    setBillingLoading,
  ] = useState(false);

  const [
    workspaceIds,
    setWorkspaceIds,
  ] = useState<WorkspaceIds>({
    organisationId: "",
    workspaceId: "",
  });

  useEffect(() => {
    let workspaceUnsubscribe:
      | (() => void)
      | null = null;

    let memberUnsubscribe:
      | (() => void)
      | null = null;

    let internalTeamUnsubscribe:
      | (() => void)
      | null = null;

    let cancelled = false;

    const authUnsubscribe =
      onAuthStateChanged(
        auth,
        (user) => {
          workspaceUnsubscribe?.();
          memberUnsubscribe?.();
          internalTeamUnsubscribe?.();

          workspaceUnsubscribe = null;
          memberUnsubscribe = null;
          internalTeamUnsubscribe = null;

          if (!user) {
            if (!cancelled) {
              /*
               * Platform auth handling lives elsewhere.
               * Do not turn a signed-out transition into a
               * fake "subscription inactive" state.
               */
              setAccessState("allowed");
              setCanManageBilling(false);
            }

            return;
          }

          const ids =
            readStoredWorkspaceIds();

          if (
            !ids.organisationId ||
            !ids.workspaceId
          ) {
            /*
             * If the workspace context has not been established yet,
             * don't accidentally lock onboarding/recovery screens.
             * The platform shell will re-mount once workspace context
             * is available.
             */
            if (!cancelled) {
              setAccessState("allowed");
              setCanManageBilling(false);
            }

            return;
          }

          if (!cancelled) {
            setWorkspaceIds(ids);
            setAccessState("loading");
          }

          let internalAccessResolved = false;
          let internalAccessAllowed = false;
          let workspaceAccessResolved = false;
          let workspaceAccessAllowed = false;

          const updateAccessState = () => {
            if (cancelled) {
              return;
            }

            if (internalAccessAllowed) {
              setAccessState("allowed");
              return;
            }

            if (
              internalAccessResolved &&
              workspaceAccessResolved
            ) {
              setAccessState(
                workspaceAccessAllowed
                  ? "allowed"
                  : "blocked",
              );
            }
          };

          const workspaceRef =
            doc(
              db,
              "Organisation",
              ids.organisationId,
              "WorkSpace",
              ids.workspaceId,
            );

          const memberRef =
            doc(
              db,
              "Organisation",
              ids.organisationId,
              "WorkSpace",
              ids.workspaceId,
              "People",
              user.uid,
            );

          const internalTeamMemberRef =
            doc(
              db,
              "Organisation",
              INTERNAL_ADMIN_ORGANISATION_ID,
              "WorkSpace",
              INTERNAL_ADMIN_WORKSPACE_ID,
              "People",
              user.uid,
            );

          internalTeamUnsubscribe =
            onSnapshot(
              internalTeamMemberRef,
              (snapshot) => {
                internalAccessResolved = true;
                internalAccessAllowed =
                  snapshot.exists() &&
                  internalMemberAllowsAccess(
                    snapshot.data() as Record<
                      string,
                      unknown
                    >,
                  );

                updateAccessState();
              },
              (error) => {
                console.error(
                  "[SubscriptionAccessGate] internal team listener failed:",
                  error,
                );

                internalAccessResolved = true;
                internalAccessAllowed = false;
                updateAccessState();
              },
            );

          workspaceUnsubscribe =
            onSnapshot(
              workspaceRef,
              (snapshot) => {
                if (cancelled) {
                  return;
                }

                if (!snapshot.exists()) {
                  /*
                   * Missing workspace is not a billing failure.
                   * Let existing workspace/auth recovery logic handle it.
                   */
                  workspaceAccessResolved = true;
                  workspaceAccessAllowed = true;
                  updateAccessState();
                  return;
                }

                const workspace =
                  snapshot.data() as Record<
                    string,
                    unknown
                  >;

                workspaceAccessResolved = true;
                workspaceAccessAllowed =
                  billingAllowsAccess(
                    workspace,
                  );
                updateAccessState();
              },
              (error) => {
                console.error(
                  "[SubscriptionAccessGate] workspace listener failed:",
                  error,
                );

                /*
                 * Fail open for a Firestore/network read error.
                 * Billing state should block only when we successfully
                 * read the workspace and know access is disabled.
                 */
                if (!cancelled) {
                  workspaceAccessResolved = true;
                  workspaceAccessAllowed = true;
                  updateAccessState();
                }
              },
            );

          memberUnsubscribe =
            onSnapshot(
              memberRef,
              (snapshot) => {
                if (cancelled) {
                  return;
                }

                setCanManageBilling(
                  snapshot.exists()
                    ? roleCanManageBilling(
                        snapshot.data() as Record<
                          string,
                          unknown
                        >,
                      )
                    : false,
                );
              },
              (error) => {
                console.error(
                  "[SubscriptionAccessGate] member listener failed:",
                  error,
                );

                if (!cancelled) {
                  setCanManageBilling(
                    false,
                  );
                }
              },
            );
        },
      );

    return () => {
      cancelled = true;
      authUnsubscribe();
      workspaceUnsubscribe?.();
      memberUnsubscribe?.();
      internalTeamUnsubscribe?.();
    };
  }, []);

  const openBillingPortal =
    useCallback(async () => {
      if (
        billingLoading ||
        !canManageBilling
      ) {
        return;
      }

      setBillingLoading(true);

      try {
        const user =
          auth.currentUser;

        if (!user) {
          throw new Error(
            "You must be signed in to manage billing.",
          );
        }

        const ids =
          workspaceIds
            .organisationId &&
          workspaceIds.workspaceId
            ? workspaceIds
            : readStoredWorkspaceIds();

        if (
          !ids.organisationId ||
          !ids.workspaceId
        ) {
          throw new Error(
            "Bantico could not resolve your current workspace.",
          );
        }

        const projectId =
          typeof auth.app.options
            .projectId === "string"
            ? auth.app.options.projectId.trim()
            : "";

        const explicitUrl =
          process.env
            .NEXT_PUBLIC_CREATE_STRIPE_PORTAL_SESSION_URL
            ?.trim() || "";

        const endpoint =
          explicitUrl ||
          (projectId
            ? `https://europe-west3-${projectId}.cloudfunctions.net/createStripePortalSession`
            : "");

        if (!endpoint) {
          throw new Error(
            "Stripe billing function URL could not be resolved.",
          );
        }

        const idToken =
          await user.getIdToken(
            true,
          );

        const response =
          await fetch(
            endpoint,
            {
              method: "POST",
              headers: {
                "Content-Type":
                  "application/json",
                Authorization:
                  `Bearer ${idToken}`,
              },
              body: JSON.stringify({
                organisationId:
                  ids.organisationId,
                workspaceId:
                  ids.workspaceId,
                returnUrl:
                  `${window.location.origin}/discover`,
              }),
            },
          );

        const result =
          await response
            .json()
            .catch(
              () => null,
            );

        if (!response.ok) {
          throw new Error(
            result?.error ||
              result?.message ||
              "Could not open Stripe billing.",
          );
        }

        const url =
          typeof result?.url ===
          "string"
            ? result.url.trim()
            : "";

        if (!url) {
          throw new Error(
            "Stripe did not return a billing portal URL.",
          );
        }

        window.location.assign(
          url,
        );
      } catch (error) {
        console.error(
          "[SubscriptionAccessGate] billing portal failed:",
          error,
        );

        window.alert(
          error instanceof Error
            ? error.message
            : "Could not open billing. Please try again.",
        );

        setBillingLoading(false);
      }
    }, [
      billingLoading,
      canManageBilling,
      workspaceIds,
    ]);

  if (accessState === "loading") {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#FAFAFA] text-[#252525]">
        <LoaderCircle
          className="h-5 w-5 animate-spin text-[#777777]"
          strokeWidth={1.7}
        />
      </div>
    );
  }

  if (accessState === "blocked") {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-[#FAFAFA] px-6 text-[#252525]">
        <div className="flex w-full max-w-[430px] flex-col items-start gap-6">
          <BanticoMark />

          <div className="flex flex-col gap-2">
            <h1 className="text-[21px] font-[500] leading-[1.3] tracking-[-0.02em] text-[#252525]">
              Your Bantico subscription is inactive
            </h1>

            <p className="max-w-[390px] text-[15px] font-[400] leading-[1.5] text-[#777777]">
              {canManageBilling
                ? "Reactivate your plan to continue using your workspace."
                : "This workspace’s Bantico subscription is inactive. Ask a workspace admin to reactivate it."}
            </p>
          </div>

          {canManageBilling ? (
            <button
              type="button"
              onClick={() => {
                void openBillingPortal();
              }}
              disabled={
                billingLoading
              }
              className="inline-flex h-[40px] items-center justify-center gap-2 rounded-[6px] border border-black bg-black px-[14px] text-[14px] font-[500] text-white transition hover:bg-[#171717] disabled:cursor-wait disabled:opacity-65"
            >
              {billingLoading ? (
                <LoaderCircle
                  className="h-4 w-4 animate-spin"
                  strokeWidth={1.8}
                />
              ) : (
                <CreditCard
                  className="h-4 w-4"
                  strokeWidth={1.7}
                />
              )}

              <span>
                {billingLoading
                  ? "Opening billing…"
                  : "Manage billing"}
              </span>
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  return <>{children}</>;
  
}
