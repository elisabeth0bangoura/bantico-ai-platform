"use client";

import { useEffect, useState } from "react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  deleteDoc,
  deleteField,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type StepConnectGmailProps = {
  onBack: () => void;
  onContinue: () => void;
};

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

const CONNECT_GMAIL_FUNCTION_URL =
  "https://connectgmail-snzoakuexq-ey.a.run.app";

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

function GmailIcon() {
  return (
    <img
      src="/Gmail2.jpeg"
      className="h-10 w-10 object-contain"
      alt="Gmail"
      draggable={false}
    />
  );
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
      aria-hidden="true"
    >
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export default function StepConnectGmail({
  onBack,
  onContinue,
}: StepConnectGmailProps) {
  const [user, setUser] = useState<User | null>(null);
  const [connected, setConnected] = useState(false);
  const [gmailEmail, setGmailEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);

      if (!u) return;

      const businessUnsub = onSnapshot(
        doc(db, "businesses", u.uid),
        (snap) => {
          if (!snap.exists()) return;

          const data = snap.data();

          const rootConnected =
            data?.gmailConnected === true ||
            data?.gmail?.connected === true ||
            data?.integrations?.gmail?.connected === true;

          const email =
            data?.gmailEmail ||
            data?.gmail?.email ||
            data?.integrations?.gmail?.email ||
            null;

          if (rootConnected) {
            setConnected(true);
          }

          if (email) {
            setGmailEmail(String(email));
          }
        }
      );

      const integrationUnsub = onSnapshot(
        doc(db, "businesses", u.uid, "integrations", "gmail"),
        (snap) => {
          if (!snap.exists()) return;

          const data = snap.data();

          if (
            data?.connected === true ||
            data?.accessToken ||
            data?.refreshToken ||
            data?.refreshTokenEncrypted
          ) {
            setConnected(true);
          }

          if (data?.email) {
            setGmailEmail(String(data.email));
          }
        }
      );

      return () => {
        businessUnsub();
        integrationUnsub();
      };
    });

    return () => unsub();
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const params = new URLSearchParams(window.location.search);
    const gmailStatus = params.get("gmail");
    const email = params.get("email");
    const reason = params.get("reason");

    if (gmailStatus === "connected") {
      setConnected(true);

      if (email) {
        setGmailEmail(email);
      }

      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}?step=connectGmail`
      );
    }

    if (gmailStatus === "error") {
      setErr(
        reason
          ? `Gmail could not be connected: ${reason}`
          : "Gmail could not be connected. Please try again."
      );

      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}?step=connectGmail`
      );
    }
  }, []);

  function handleConnectGmail() {
    if (!user) {
      setErr("Not signed in.");
      return;
    }

    setBusy(true);
    setErr(null);

    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "https://app.bantico.com";

    const params = new URLSearchParams({
      uid: user.uid,
      from: "onboarding",
      returnTo: `${origin}/signup/add-username?step=connectSlack&gmail=connected`,
      errorReturnTo: `${origin}/signup/add-username?step=connectGmail&gmail=error`,
    });

    window.location.href = `${CONNECT_GMAIL_FUNCTION_URL}?${params.toString()}`;
  }

  async function handleDisconnectGmail() {
    if (!user) {
      setErr("Not signed in.");
      return;
    }

    setDisconnecting(true);
    setErr(null);

    try {
      const ownerUid = user.uid;

      await Promise.all([
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            gmailConnected: false,
            gmailEmail: deleteField(),
            gmailConnectedAt: deleteField(),
            integrations: {
              gmail: deleteField(),
            },
            onboarding: {
              gmailConnected: false,
              step: "connect-gmail",
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "users", ownerUid),
          {
            gmailConnected: false,
            gmailEmail: deleteField(),
            onboarding: {
              gmailConnected: false,
              step: "connect-gmail",
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        deleteDoc(doc(db, "businesses", ownerUid, "integrations", "gmail")),
      ]);

      setConnected(false);
      setGmailEmail(null);

      trackBanticoEvent("gmail_disconnected_from_onboarding", {
        userId: ownerUid,
        ownerUid,
      });
    } catch (e: any) {
      setErr(e?.message || "Could not disconnect Gmail.");
    } finally {
      setDisconnecting(false);
    }
  }

  async function handleContinue(skipped: boolean) {
    if (!user) {
      setErr("Not signed in.");
      return;
    }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;

      await Promise.all([
        setDoc(
          doc(db, "users", ownerUid),
          {
            onboarding: {
              step: "connect-gmail",
              gmailConnected: connected,
              connectGmailCompletedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid),
          {
            onboarding: {
              step: "connect-gmail",
              gmailConnected: connected,
              connectGmailCompletedAt: serverTimestamp(),
            },
            gmailConnected: connected,
            ...(gmailEmail ? { gmailEmail } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "integrations", "gmail"),
          {
            provider: "gmail",
            connected,
            skipped,
            ...(gmailEmail ? { email: gmailEmail } : {}),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      trackBanticoEvent("gmail_onboarding_step_completed", {
        userId: ownerUid,
        ownerUid,
        gmailConnected: connected,
        skipped,
      });

      onContinue();
    } catch (e: any) {
      setErr(e?.message || "Something went wrong");
    } finally {
      setBusy(false);
    }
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
              Connect Gmail
            </h1>
          </div>

          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            Let Bantico’s AI Agent write follow-ups when a lead comes back. You
            approve the email before it gets sent.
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
            <GmailIcon />

            <div>
              <p className="text-sm font-medium text-[#111827]">Gmail</p>

              <p className="text-xs text-[#69707d]">
                {connected
                  ? gmailEmail
                    ? `Connected as ${gmailEmail}`
                    : "Connected — AI follow-ups can be sent from Gmail"
                  : "Send AI-approved follow-up emails from your Gmail"}
              </p>
            </div>
          </div>

          {connected ? (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#22c55e] px-3 py-1 text-xs font-semibold text-white">
                <CheckIcon />
                Connected
              </span>

              <button
                type="button"
                disabled={disconnecting || busy}
                onClick={handleDisconnectGmail}
                className="inline-flex h-8 items-center justify-center rounded border border-[#dfe3ea] bg-white px-3 text-xs font-medium text-[#111827] transition hover:bg-[#f7f8fa] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {disconnecting ? "Disconnecting..." : "Disconnect"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={handleConnectGmail}
              className="inline-flex h-8 items-center justify-center rounded border border-[#dfe3ea] bg-white px-3 text-xs font-medium text-[#111827] transition hover:bg-[#f7f8fa] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Connecting..." : "Connect"}
            </button>
          )}
        </div>

        {!connected ? (
          <ul className="flex flex-col gap-2">
            {[
              "AI writes the follow-up when a lead comes back",
              "You review and approve before sending",
              "The email is sent from your own Gmail account",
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
        ) : null}

        {err ? <p className="text-sm text-rose-600">{err}</p> : null}

        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={busy || disconnecting}
            onClick={() => handleContinue(false)}
            className="inline-flex h-9 items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Saving..." : "Continue →"}
          </button>

          {!connected ? (
            <button
              type="button"
              disabled={busy || disconnecting}
              onClick={() => handleContinue(true)}
              className="text-sm text-[#69707d] transition hover:text-[#111] disabled:cursor-not-allowed"
            >
              Skip for now
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}