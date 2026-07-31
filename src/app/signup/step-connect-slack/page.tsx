"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

const SLACK_CLIENT_ID =
  process.env.NEXT_PUBLIC_SLACK_CLIENT_ID || "11113577406272.11085336651906";

const SLACK_REDIRECT_URI = "https://connectslackv2-snzoakuexq-ey.a.run.app";
const SLACK_SCOPES = "incoming-webhook";
const DEFAULT_PROJECT_ID = "bantico";

type StepConnectSlackProps = {
  onBack: () => void;
  onContinue: () => void;
};

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

function trackBanticoEvent(event: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  const w = window as BanticoTrackerWindow;
  w.bantico?.track?.(event, payload);
}

function ArrowLeftIcon() {
  return (
    <svg
      viewBox="0 0 256 256"
      fill="currentColor"
      className="h-3 w-3"
      aria-hidden="true"
    >
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

function SlackIcon() {
  return <img src="/slack.jpeg" className="h-10 w-10" alt="Slack" />;
}

function CheckIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export default function StepConnectSlack({ onBack }: StepConnectSlackProps) {
  const [user, setUser] = useState<User | null>(null);
  const [connected, setConnected] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [autoCompleteAfterSlack, setAutoCompleteAfterSlack] = useState(false);
  const [slackChannel, setSlackChannel] = useState<string | null>(null);

  const autoCompleteStartedRef = useRef(false);

  useEffect(() => {
    const auth = getAuth(app);
    let unsubBusiness: (() => void) | null = null;

    const unsubAuth = onAuthStateChanged(auth, (u) => {
      setUser(u);

      if (unsubBusiness) {
        unsubBusiness();
        unsubBusiness = null;
      }

      if (!u) {
        setConnected(false);
        return;
      }

      unsubBusiness = onSnapshot(doc(db, "businesses", u.uid), (snap) => {
        if (snap.exists() && snap.data()?.slackWebhookUrl) {
          setConnected(true);
        }
      });
    });

    return () => {
      unsubAuth();

      if (unsubBusiness) {
        unsubBusiness();
      }
    };
  }, []);

  const finishOnboardingAndGoToDashboard = useCallback(
    async (skipped: boolean, forceSlackConnected?: boolean) => {
      if (!user) {
        setErr("Not signed in.");
        return;
      }

      setBusy(true);
      setErr(null);

      try {
        const ownerUid = user.uid;
        const finalSlackConnected = forceSlackConnected ?? connected;

        await Promise.all([
          setDoc(
            doc(db, "users", ownerUid),
            {
              onboarding: {
                step: "connect-slack",
                slackConnected: finalSlackConnected,
                connectSlackCompletedAt: serverTimestamp(),
                onboardingComplete: true,
              },
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
          setDoc(
            doc(db, "businesses", ownerUid),
            {
              onboarding: {
                step: "connect-slack",
                slackConnected: finalSlackConnected,
                connectSlackCompletedAt: serverTimestamp(),
                onboardingComplete: true,
              },
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
        ]);

        trackBanticoEvent("onboarding_complete", {
          userId: ownerUid,
          ownerUid,
          slackConnected: finalSlackConnected,
          skipped,
        });

        const dashboardUrl = new URL("/dashboard", window.location.origin);

        dashboardUrl.searchParams.set("ownerUid", ownerUid);
        dashboardUrl.searchParams.set("ownerUidForReads", ownerUid);
        dashboardUrl.searchParams.set("businessId", ownerUid);
        dashboardUrl.searchParams.set("workspaceId", ownerUid);
        dashboardUrl.searchParams.set("projectId", DEFAULT_PROJECT_ID);
        dashboardUrl.searchParams.set("projectIdForReads", DEFAULT_PROJECT_ID);

        if (finalSlackConnected) {
          dashboardUrl.searchParams.set("slack", "connected");
        }

        if (slackChannel) {
          dashboardUrl.searchParams.set("channel", slackChannel);
        }

        window.location.replace(dashboardUrl.toString());
      } catch (e: any) {
        setErr(e?.message || "Something went wrong");
      } finally {
        setBusy(false);
      }
    },
    [connected, slackChannel, user]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);

    const channel = params.get("channel");

    if (channel) {
      setSlackChannel(channel);
    }

    if (params.get("slack") === "connected") {
      setConnected(true);
      setAutoCompleteAfterSlack(true);

      window.history.replaceState(
        {},
        "",
        window.location.pathname + "?step=connectSlack"
      );
    }

    if (params.get("slack") === "error") {
      const error =
        params.get("error") ||
        params.get("reason") ||
        "Slack connection failed.";

      setErr(error);
    }
  }, []);

  useEffect(() => {
    if (!autoCompleteAfterSlack) return;
    if (!user) return;
    if (autoCompleteStartedRef.current) return;

    autoCompleteStartedRef.current = true;
    void finishOnboardingAndGoToDashboard(false, true);
  }, [autoCompleteAfterSlack, finishOnboardingAndGoToDashboard, user]);

  function handleConnectSlack() {
    if (!user?.uid) {
      setErr("Not signed in.");
      return;
    }

    if (!SLACK_CLIENT_ID) {
      setErr("Missing NEXT_PUBLIC_SLACK_CLIENT_ID.");
      return;
    }

    setErr(null);

    const state = JSON.stringify({
      uid: user.uid,
      from: "onboarding",
    });

    const params = new URLSearchParams({
      client_id: SLACK_CLIENT_ID,
      scope: SLACK_SCOPES,
      redirect_uri: SLACK_REDIRECT_URI,
      state,
    });

    window.location.href = `https://slack.com/oauth/v2/authorize?${params.toString()}`;
  }

  return (
    <div className="mx-auto flex w-full max-w-[520px] flex-col gap-8 px-4 pb-8 pt-[128px]">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="relative inline-flex h-7 items-center justify-center rounded border border-transparent px-2 text-[#111827] transition hover:bg-black/[0.05]"
              aria-label="Go back"
            >
              <ArrowLeftIcon />
            </button>

            <h1 className="font-serif text-3xl font-normal leading-[0.95] tracking-[-0.055em] text-[#111111]">
              Connect Slack
            </h1>
          </div>

          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            Get notified the moment a lead revisits your site. This is the core
            of Bantico, don't skip it.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        <div
          className={`flex items-center justify-between rounded-md border px-4 py-4 transition ${
            connected
              ? "border-[#22c55e] bg-[#f0fdf4]"
              : "border-[#dfe3ea] bg-white"
          }`}
        >
          <div className="flex items-center gap-3">
            <SlackIcon />

            <div>
              <p className="text-sm font-medium text-[#111827]">Slack</p>
              <p className="text-xs text-[#69707d]">
                {connected
                  ? "Connected — you'll get alerts when leads visit"
                  : "Real-time alerts when a lead visits"}
              </p>
            </div>
          </div>

          {connected ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#22c55e] px-3 py-1 text-xs font-semibold text-white">
              <CheckIcon />
              Connected
            </span>
          ) : (
            <button
              type="button"
              onClick={handleConnectSlack}
              className="inline-flex h-8 items-center justify-center rounded border border-[#dfe3ea] bg-white px-3 text-xs font-medium text-[#111827] transition hover:bg-[#f7f8fa]"
            >
              Connect
            </button>
          )}
        </div>

        {!connected && (
          <ul className="flex flex-col gap-2">
            {[
              "Instant alert when a tracked lead visits your site",
              "See which campaign brought them back",
              "One-click follow-up from the notification",
            ].map((item) => (
              <li
                key={item}
                className="flex items-start gap-2.5 text-sm text-[#444]"
              >
                <span className="mt-0.5 text-[#2563eb]">→</span>
                {item}
              </li>
            ))}
          </ul>
        )}

        {err ? <p className="text-sm text-rose-600">{err}</p> : null}

        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => finishOnboardingAndGoToDashboard(false)}
            className="inline-flex h-9 items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Saving..." : "Go to dashboard →"}
          </button>

          {!connected && (
            <button
              type="button"
              disabled={busy}
              onClick={() => finishOnboardingAndGoToDashboard(true)}
              className="text-sm text-[#69707d] transition hover:text-[#111] disabled:cursor-not-allowed"
            >
              Skip for now
            </button>
          )}
        </div>
      </div>
    </div>
  );
}