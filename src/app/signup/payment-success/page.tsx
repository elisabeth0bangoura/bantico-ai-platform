"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
} from "firebase/firestore";
import { onAuthStateChanged } from "firebase/auth";

import {
  auth,
  db,
} from "@/lib/firebaseClient";

import {
  identifyMixpanelUser,
  setMixpanelPeople,
  trackMixpanel,
} from "@/components/analytics/MixpanelAnalytics";

const ORGANISATION_ID_KEY =
  "bantico.signup.organisationId";

const WORKSPACE_ID_KEY =
  "bantico.signup.workspaceId";

const SIGNUP_STORAGE_KEY =
  "bantico_signup_draft";

type WorkspaceIds = {
  organisationId: string;
  workspaceId: string;
};

function readStoredWorkspaceIds(): WorkspaceIds {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId =
    window.sessionStorage.getItem(
      ORGANISATION_ID_KEY,
    ) || "";

  let workspaceId =
    window.sessionStorage.getItem(
      WORKSPACE_ID_KEY,
    ) || "";

  if (
    organisationId &&
    workspaceId
  ) {
    return {
      organisationId,
      workspaceId,
    };
  }

  try {
    const raw =
      window.sessionStorage.getItem(
        SIGNUP_STORAGE_KEY,
      );

    if (raw) {
      const draft =
        JSON.parse(raw) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

      if (
        !organisationId &&
        typeof draft.organisationId ===
          "string"
      ) {
        organisationId =
          draft.organisationId;
      }

      if (
        !workspaceId &&
        typeof draft.workspaceId ===
          "string"
      ) {
        workspaceId =
          draft.workspaceId;
      }
    }
  } catch {
    // Ignore malformed onboarding draft.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveOwnerWorkspace(
  uid: string,
): Promise<WorkspaceIds | null> {
  const stored =
    readStoredWorkspaceIds();

  if (
    stored.organisationId &&
    stored.workspaceId
  ) {
    return stored;
  }

  /*
   * Fallback for stale/missing sessionStorage.
   * During Bantico signup the current user is the Organisation/WorkSpace owner.
   */
  const organisations =
    await getDocs(
      query(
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

  for (
    const organisationDocument
    of organisations.docs
  ) {
    const organisationId =
      organisationDocument.id;

    const organisationData =
      organisationDocument.data();

    if (
      typeof organisationData
        .currentWorkspaceId ===
        "string" &&
      organisationData
        .currentWorkspaceId
        .trim()
    ) {
      const workspaceId =
        organisationData
          .currentWorkspaceId
          .trim();

      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        organisationId,
      );

      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        workspaceId,
      );

      return {
        organisationId,
        workspaceId,
      };
    }

    const workspaces =
      await getDocs(
        query(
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

    if (!workspaces.empty) {
      const workspaceId =
        workspaces.docs[0].id;

      window.sessionStorage.setItem(
        ORGANISATION_ID_KEY,
        organisationId,
      );

      window.sessionStorage.setItem(
        WORKSPACE_ID_KEY,
        workspaceId,
      );

      return {
        organisationId,
        workspaceId,
      };
    }
  }

  return null;
}

function billingAllowsAccess(
  data:
    | Record<string, unknown>
    | undefined,
) {
  if (!data) {
    return false;
  }

  const billing =
    data.billing &&
    typeof data.billing ===
      "object"
      ? (
          data.billing as Record<
            string,
            unknown
          >
        )
      : {};

  const status =
    typeof billing.status ===
      "string"
      ? billing.status
          .trim()
          .toLowerCase()
      : "";

  return (
    billing.accessAllowed ===
      true ||
    status === "active" ||
    status === "trialing"
  );
}

function getBillingAnalytics(
  data:
    | Record<string, unknown>
    | undefined,
) {
  const billing =
    data?.billing &&
    typeof data.billing === "object"
      ? (
          data.billing as Record<
            string,
            unknown
          >
        )
      : {};

  const readString = (
    key: string,
  ) =>
    typeof billing[key] === "string"
      ? String(billing[key])
      : "";

  return {
    status:
      readString("status")
        .trim()
        .toLowerCase(),
    plan:
      readString("plan"),
    interval:
      readString("interval"),
    priceId:
      readString("priceId"),
  };
}

function PaymentSuccessContent() {
  const searchParams =
    useSearchParams();

  const sessionId =
    searchParams.get(
      "session_id",
    ) || "";

  const [message, setMessage] =
    useState(
      "Confirming your subscription...",
    );

  const redirected =
    useRef(false);

  useEffect(() => {
    let unsubscribeWorkspace:
      | (() => void)
      | null = null;

    let cancelled = false;

    const redirectToDashboard =
      (
        userId: string,
        organisationId: string,
        workspaceId: string,
        workspaceData:
          Record<string, unknown>,
      ) => {
        if (
          redirected.current ||
          cancelled
        ) {
          return;
        }

        redirected.current = true;

        const billing =
          getBillingAnalytics(
            workspaceData,
          );

        /*
         * Prevent duplicate Mixpanel conversion events if the success
         * page is refreshed. Stripe Checkout gives every successful
         * Checkout a unique session_id.
         */
        const conversionKey =
          `bantico.mixpanel.checkout-success.${
            sessionId ||
            `${organisationId}.${workspaceId}`
          }`;

        const alreadyTracked =
          window.localStorage.getItem(
            conversionKey,
          ) === "1";

        if (!alreadyTracked) {
          identifyMixpanelUser(
            userId,
          );

          setMixpanelPeople({
            organisationId,
            workspaceId,
            onboardingCompleted:
              true,
            subscriptionActive:
              billing.status ===
                "active",
            subscriptionStatus:
              billing.status,
            plan:
              billing.plan,
            billingInterval:
              billing.interval,
          });

          /*
           * Final onboarding conversion.
           * Use this in a Mixpanel funnel after your existing
           * "Onboarding Step Completed" events.
           */
          trackMixpanel(
            "Onboarding Completed",
            {
              organisationId,
              workspaceId,
              userId,
              source:
                "stripe_checkout",
              checkoutSessionId:
                sessionId,
              plan:
                billing.plan,
              billingInterval:
                billing.interval,
              subscriptionStatus:
                billing.status,
              funnel:
                "signup_paid_activation",
            },
          );

          /*
           * Canonical paid-activation conversion.
           * Fire only after the Stripe webhook has updated Firestore to a
           * billing state that actually allows workspace access.
           */
          if (
            billing.status === "active" ||
            billing.status === "trialing"
          ) {
            trackMixpanel(
              "Subscription Started",
              {
                organisationId,
                workspaceId,
                userId,
                source:
                  "stripe_checkout",
                platform:
                  "stripe",
                checkoutSessionId:
                  sessionId,
                plan:
                  billing.plan,
                billingInterval:
                  billing.interval,
                subscriptionStatus:
                  billing.status,
                priceId:
                  billing.priceId,
                funnel:
                  "signup_paid_activation",
              },
            );
          }

          /*
           * Keep the existing paid conversion for historical Mixpanel reports.
           */
          if (
            billing.status ===
            "active"
          ) {
            trackMixpanel(
              "Subscription Payment Successful",
              {
                organisationId,
                workspaceId,
                userId,
                source:
                  "stripe_checkout",
                checkoutSessionId:
                  sessionId,
                plan:
                  billing.plan,
                billingInterval:
                  billing.interval,
                subscriptionStatus:
                  billing.status,
                priceId:
                  billing.priceId,
                funnel:
                  "signup_paid_activation",
              },
            );
          }

          window.localStorage.setItem(
            conversionKey,
            "1",
          );
        }

        setMessage(
          "Subscription confirmed. Finishing your setup...",
        );

        /*
         * Small delay gives Mixpanel time to enqueue/send the conversion
         * events before the hard navigation.
         */
        window.setTimeout(
          () => {
            window.location.replace(
              "/signup/connect-reddit",
            );
          },
          250,
        );
      };

    const unsubscribeAuth =
      onAuthStateChanged(
        auth,
        async (user) => {
          if (
            cancelled ||
            !user
          ) {
            if (!user) {
              setMessage(
                "Please sign in again to finish setting up Bantico.",
              );
            }

            return;
          }

          try {
            const resolved =
              await resolveOwnerWorkspace(
                user.uid,
              );

            if (
              cancelled
            ) {
              return;
            }

            if (!resolved) {
              setMessage(
                "Payment was received, but your Bantico workspace could not be found.",
              );
              return;
            }

            const {
              organisationId,
              workspaceId,
            } = resolved;

            const workspaceRef =
              doc(
                db,
                "Organisation",
                organisationId,
                "WorkSpace",
                workspaceId,
              );

            /*
             * onSnapshot immediately returns the current document and then
             * fires again as soon as the Stripe webhook updates billing.
             * No manual refresh is required.
             */
            unsubscribeWorkspace =
              onSnapshot(
                workspaceRef,
                (
                  snapshot,
                ) => {
                  if (
                    cancelled ||
                    !snapshot.exists()
                  ) {
                    return;
                  }

                  const data =
                    snapshot.data();

                  if (
                    billingAllowsAccess(
                      data,
                    )
                  ) {
                    redirectToDashboard(
                      user.uid,
                      organisationId,
                      workspaceId,
                      data,
                    );
                    return;
                  }

                  setMessage(
                    "Payment received. Finishing your Bantico workspace...",
                  );
                },
                (error) => {
                  console.error(
                    "[Bantico payment success] workspace listener failed:",
                    error,
                  );

                  setMessage(
                    "Payment was received, but Bantico is still confirming access.",
                  );
                },
              );
          } catch (error) {
            console.error(
              "[Bantico payment success]",
              {
                sessionId,
                error,
              },
            );

            setMessage(
              "Payment was received, but Bantico is still confirming access.",
            );
          }
        },
      );

    return () => {
      cancelled = true;
      unsubscribeAuth();
      unsubscribeWorkspace?.();
    };
  }, [
    sessionId,
  ]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-white px-6 text-[#202020]">
      <div className="flex max-w-[520px] flex-col items-center text-center">
        <img
          src="/Bantico_logo.svg"
          alt="Bantico"
          className="h-11 w-11 object-contain"
          draggable={false}
        />

        <h1 className="mt-6 text-[27px] font-semibold tracking-[-0.035em]">
          Setting up Bantico
        </h1>

        <p className="mt-3 max-w-[460px] text-[14px] leading-6 text-[#666666]">
          {message}
        </p>

        <div className="mt-6 h-5 w-5 animate-spin rounded-full border-2 border-[#E4E4E7] border-t-[#202020]" />
      </div>
    </main>
  );
}

export default function PaymentSuccessPage() {
  return (
    <Suspense fallback={null}>
      <PaymentSuccessContent />
    </Suspense>
  );
}
