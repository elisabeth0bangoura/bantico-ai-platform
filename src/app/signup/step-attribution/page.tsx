"use client";

import { useEffect, useState } from "react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type StepAttributionProps = {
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

const ATTRIBUTION_OPTIONS = [
  { label: "LinkedIn", icon: "/linkedin.svg" },
  { label: "X (Twitter)", icon: "/XTwitter.jpeg" },
  { label: "Reddit", icon: "/reddit.svg" },
  { label: "Google", icon: "/google.svg" },
  { label: "Instagram", icon: "/ig2.svg" },
  { label: "Facebook", icon: "/fb.png" },
  { label: "Slack", icon: "/sclack3.jpeg" },
  { label: "Friend / referral", icon: null },
  { label: "Newsletter", icon: null },
  { label: "Other", icon: null },
];

function ArrowLeftIcon() {
  return (
    <svg viewBox="0 0 256 256" fill="currentColor" className="h-3 w-3" aria-hidden="true">
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

export default function StepAttribution({ onBack, onContinue }: StepAttributionProps) {
  const [user, setUser] = useState<User | null>(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const auth = getAuth(app);
    const unsub = onAuthStateChanged(auth, (u) => setUser(u));
    return () => unsub();
  }, []);

  async function handleContinue() {
    if (!user) {
      setErr("Not signed in. Please go back and sign in again.");
      return;
    }
    if (!selected) {
      setErr("Please select an option.");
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
            attribution: selected,
            onboarding: {
              step: "attribution",
              attribution: selected,
              attributionCompletedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            attribution: selected,
            onboarding: {
              step: "attribution",
              attribution: selected,
              attributionCompletedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
        setDoc(
          doc(db, "users", ownerUid, "prefs", "bantico"),
          {
            attribution: selected,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);

      if (typeof window !== "undefined") {
        window.localStorage.setItem("bantico.attribution", selected);
      }

      trackBanticoEvent("attribution_selected", {
        userId: ownerUid,
        ownerUid,
        businessId: ownerUid,
        attribution: selected,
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

              How did you hear about Bantico?
            </h1>
          </div>

          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            Just a quick one, helps us know where to focus.
          </p>
        </div>
      </div>

      <form
        className="flex flex-col gap-12"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && selected) handleContinue();
        }}
      >
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap gap-x-2 gap-y-3">
            {ATTRIBUTION_OPTIONS.map(({ label, icon }) => {
              const isSelected = selected === label;
              return (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => {
                    setSelected(label);
                    setErr(null);
                  }}
                  className={`flex h-9 cursor-pointer items-center gap-2 rounded-sm border px-3 text-sm transition-colors select-none focus-visible:outline-2 focus-visible:outline-[#2563eb] ${
                    isSelected
                      ? "border-[#2563eb] bg-[#eff6ff] text-[#111827] hover:border-[#2563eb] hover:bg-[#eff6ff]"
                      : "border-[#dfe3ea] bg-white text-[#111827] hover:border-[#c4cad4] hover:bg-[#f7f8fa]"
                  }`}
                >
                  {icon && (
                    <img
                      src={icon}
                      alt=""
                      className="h-4 w-4 shrink-0 object-contain"
                    />
                  )}
                  {label}
                </button>
              );
            })}
          </div>

          {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}
        </div>

        <button
          type="submit"
          disabled={busy || !selected}
          className="inline-flex h-9 w-fit items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? "Saving..." : "Continue"}
        </button>
      </form>
    </div>
  );
}