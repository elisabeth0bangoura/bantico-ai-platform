"use client";

import React, { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";
import { Check, Loader2, X } from "lucide-react";
import { auth } from "@/lib/firebaseClient";

type PageState =
  | "checking"
  | "signed_out"
  | "accepting"
  | "accepted"
  | "error";

const ACCEPT_TEAM_INVITE_URL =
  process.env.NEXT_PUBLIC_FIREBASE_FUNCTIONS_ACCEPT_TEAM_INVITE_URL || "";

const LOGIN_ROUTE = "/login";

export default function TeamInvitePage() {
  const params = useParams<{ businessId: string; inviteId: string }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [pageState, setPageState] = useState<PageState>("checking");
  const [error, setError] = useState("");

  const businessId = useMemo(
    () => String(params.businessId || ""),
    [params.businessId]
  );

  const inviteId = useMemo(
    () => String(params.inviteId || ""),
    [params.inviteId]
  );

  const token = searchParams.get("token") || "";

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);

      if (!nextUser) {
        setPageState("signed_out");
      }
    });

    return () => unsubscribe();
  }, []);

  useEffect(() => {
    async function acceptInvite() {
      if (!user || !businessId || !inviteId || !token) return;

      if (!ACCEPT_TEAM_INVITE_URL) {
        setPageState("error");
        setError("Missing accept invite function URL.");
        return;
      }

      setPageState("accepting");
      setError("");

      try {
        const idToken = await user.getIdToken(true);

        const response = await fetch(ACCEPT_TEAM_INVITE_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            businessId,
            inviteId,
            token,
          }),
        });

        const result = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(result?.error || "Could not accept invite.");
        }

        setPageState("accepted");

        window.setTimeout(() => {
          router.replace(`/team?projectId=${result?.defaultProjectId || ""}`);
        }, 900);
      } catch (err) {
        setPageState("error");
        setError(err instanceof Error ? err.message : "Could not accept invite.");
      }
    }

    void acceptInvite();
  }, [user, businessId, inviteId, token, router]);

  const currentInvitePath =
    typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}`
      : "";

  const loginHref = `${LOGIN_ROUTE}?next=${encodeURIComponent(
    currentInvitePath
  )}`;

  return (
    <main
      className="flex min-h-screen w-full items-center justify-center bg-white px-5 text-[#181925]"
      style={{
        fontFamily: '"OpenRunde","Inter",ui-sans-serif,system-ui,sans-serif',
        letterSpacing: "-0.02em",
      }}
    >
      <section className="w-full max-w-[380px] rounded-3xl bg-white p-6 text-center shadow-[0px_1px_3px_rgba(0,0,0,0.06),0px_8px_16px_rgba(0,0,0,0.06),0px_0px_0px_1px_rgba(0,0,0,0.04)]">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#F5F5F5]">
          {pageState === "accepted" ? (
            <Check size={22} className="text-[#33C758]" />
          ) : pageState === "error" ? (
            <X size={22} className="text-[#FF2F00]" />
          ) : (
            <Loader2 size={22} className="animate-spin text-[#999999]" />
          )}
        </div>

        <h1 className="text-xl font-medium text-[#181925]">
          {pageState === "signed_out"
            ? "Accept your invite"
            : pageState === "accepted"
              ? "Invite accepted"
              : pageState === "error"
                ? "Invite could not be accepted"
                : "Checking invite"}
        </h1>

        <p className="mt-2 text-[15px] leading-snug text-[#666666]">
          {pageState === "signed_out"
            ? "Sign in or create an account with the email address this invite was sent to."
            : pageState === "accepted"
              ? "You now have access to this workspace."
              : pageState === "error"
                ? error
                : "Please wait while we finish your team invite."}
        </p>

        {pageState === "signed_out" ? (
          <a
            href={loginHref}
            className="mt-6 flex h-11 w-full items-center justify-center rounded-full bg-[#F000C8] px-5 font-medium text-white transition-opacity hover:opacity-90"
          >
            Continue
          </a>
        ) : null}

        {pageState === "error" ? (
          <a
            href={loginHref}
            className="mt-6 flex h-11 w-full items-center justify-center rounded-full bg-[#181925] px-5 font-medium text-white transition-opacity hover:opacity-90"
          >
            Try again
          </a>
        ) : null}
      </section>
    </main>
  );
}