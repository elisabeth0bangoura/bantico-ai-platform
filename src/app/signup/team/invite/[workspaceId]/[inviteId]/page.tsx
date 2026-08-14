"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth } from "@/lib/firebaseClient";

const ACCEPT_TEAM_INVITE_URL =
  process.env.NEXT_PUBLIC_ACCEPT_TEAM_INVITE_URL ||
  "https://acceptteaminvite-d75swaux4a-ey.a.run.app";

function clean(value: unknown) {
  return String(value ?? "").trim();
}

export default function TeamInvitePage() {
  const params = useParams<{
    workspaceId: string;
    inviteId: string;
  }>();
  const searchParams = useSearchParams();
  const router = useRouter();

  const workspaceId = clean(params?.workspaceId);
  const inviteId = clean(params?.inviteId);
  const organisationId = clean(searchParams.get("organisationId"));
  const token = clean(searchParams.get("token"));
  const loginHint = clean(
    searchParams.get("login_hint") ||
      searchParams.get("email"),
  ).toLowerCase();

  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(Boolean(auth.currentUser));
  const [error, setError] = useState("");
  const startedRef = useRef(false);

  const inviteIsComplete = useMemo(
    () =>
      Boolean(
        organisationId &&
          workspaceId &&
          inviteId &&
          token,
      ),
    [organisationId, workspaceId, inviteId, token],
  );

  const thisInvitePath = useMemo(() => {
    const query = new URLSearchParams({
      organisationId,
      token,
    });

    if (loginHint) {
      query.set("login_hint", loginHint);
    }

    return `/team/invite/${encodeURIComponent(
      workspaceId,
    )}/${encodeURIComponent(inviteId)}?${query.toString()}`;
  }, [
    inviteId,
    loginHint,
    organisationId,
    token,
    workspaceId,
  ]);

  useEffect(() => {
    return onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
  }, []);

  useEffect(() => {
    if (!authReady || !inviteIsComplete || startedRef.current) {
      return;
    }

    if (!user) {
      startedRef.current = true;

      router.replace(
        `/login?next=${encodeURIComponent(
          thisInvitePath,
        )}${
          loginHint
            ? `&login_hint=${encodeURIComponent(loginHint)}`
            : ""
        }`,
      );
      return;
    }

    startedRef.current = true;

    void (async () => {
      try {
        const idToken = await user.getIdToken(true);

        const response = await fetch(ACCEPT_TEAM_INVITE_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            organisationId,
            workspaceId,
            businessId: workspaceId,
            inviteId,
            token,
            inviteToken: token,
          }),
        });

        const result = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(
            result?.error ||
              result?.message ||
              "Could not accept this invitation.",
          );
        }

        try {
          window.sessionStorage.setItem(
            "bantico.signup.organisationId",
            organisationId,
          );
          window.sessionStorage.setItem(
            "bantico.signup.workspaceId",
            workspaceId,
          );
          window.localStorage.setItem(
            "banticoOrganisationId",
            organisationId,
          );
          window.localStorage.setItem(
            "organisationId",
            organisationId,
          );
          window.localStorage.setItem(
            "bantico:selectedWorkspaceId",
            workspaceId,
          );
          window.localStorage.setItem(
            "workspaceId",
            workspaceId,
          );
        } catch {
          // Storage is convenience only.
        }

        router.replace(result?.redirectUrl || "/");
      } catch (inviteError) {
        setError(
          inviteError instanceof Error
            ? inviteError.message
            : "Could not accept this invitation.",
        );
      }
    })();
  }, [
    authReady,
    inviteId,
    inviteIsComplete,
    loginHint,
    organisationId,
    router,
    thisInvitePath,
    token,
    user,
    workspaceId,
  ]);

  if (!inviteIsComplete) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#fbfbfb] px-5 text-center">
        <div>
          <h1 className="text-[22px] font-[500]">
            Invalid invitation
          </h1>
          <p className="mt-2 text-[14px] text-black/45">
            This invitation link is missing required information.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main
      className="grid min-h-screen place-items-center bg-[#fbfbfb] px-5 text-[#252525]"
      style={{
        fontFamily:
          '"Inter",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      }}
    >
      <div className="w-full max-w-[420px] text-center">
        <div className="mx-auto mb-5 grid h-[40px] w-[40px] place-items-center rounded-[6px] bg-black/[0.035]">
          <img
            src="/Bantico_logo.svg"
            alt=""
            className="h-[20px] w-[20px] object-contain"
          />
        </div>

        {error ? (
          <>
            <h1 className="text-[22px] font-[500] tracking-[-0.025em]">
              Couldn’t join the workspace
            </h1>
            <p className="mt-2 text-[14px] leading-6 text-black/48">
              {error}
            </p>
          </>
        ) : (
          <>
            <div className="mx-auto h-5 w-5 animate-spin rounded-full border-2 border-black/15 border-t-black/60" />
            <h1 className="mt-5 text-[22px] font-[500] tracking-[-0.025em]">
              Joining workspace
            </h1>
            <p className="mt-2 text-[14px] text-black/45">
              You’ll be redirected automatically.
            </p>
          </>
        )}
      </div>
    </main>
  );
}
