"use client";

import { useEffect, useState } from "react";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, getDoc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type StepInstallScriptProps = {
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
    <svg viewBox="0 0 256 256" fill="currentColor" className="h-3 w-3" aria-hidden="true">
      <path d="M228,128a12,12,0,0,1-12,12H69l51.52,51.51a12,12,0,0,1-17,17l-72-72a12,12,0,0,1,0-17l72-72a12,12,0,0,1,17,17L69,116H216A12,12,0,0,1,228,128Z" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3.5 w-3.5">
      <path d="M20 6L9 17l-5-5" />
    </svg>
  );
}

export default function StepInstallScript({ onBack, onContinue }: StepInstallScriptProps) {
  const [user, setUser] = useState<User | null>(null);
  const [trackingKey, setTrackingKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const auth = getAuth(app);
    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      if (u) {
        // fetch tracking key from businesses doc
        try {
          const snap = await getDoc(doc(db, "businesses", u.uid));
          if (snap.exists()) {
            const data = snap.data();
            setTrackingKey(data?.trackingKey ?? data?.apiKey ?? u.uid);
          } else {
            setTrackingKey(u.uid);
          }
        } catch {
          setTrackingKey(u.uid);
        }
      }
    });
    return () => unsub();
  }, []);

  const token = trackingKey ?? "YOUR_PROJECT_TOKEN";
  const snippet = `<script>window.__BANTICO_TOKEN__ = "${token}";</script>\n<script src="https://app.bantico.com/bantico.js" data-token="${token}" async></script>`;

  function handleCopy() {
    navigator.clipboard.writeText(snippet).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  async function handleContinue(skipped: boolean) {
    if (!user) { setErr("Not signed in."); return; }

    setBusy(true);
    setErr(null);

    try {
      const ownerUid = user.uid;

      await Promise.all([
        setDoc(doc(db, "users", ownerUid), {
          onboarding: {
            step: "install-script",
            scriptInstalled: !skipped,
            installScriptCompletedAt: serverTimestamp(),
          },
          updatedAt: serverTimestamp(),
        }, { merge: true }),
        setDoc(doc(db, "businesses", ownerUid), {
          onboarding: {
            step: "install-script",
            scriptInstalled: !skipped,
            installScriptCompletedAt: serverTimestamp(),
          },
          updatedAt: serverTimestamp(),
        }, { merge: true }),
      ]);

      trackBanticoEvent("install_script_step", {
        userId: ownerUid,
        ownerUid,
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

              Install your tracking script
            </h1>
          </div>
          <p className="max-w-[420px] font-sans text-sm font-normal leading-[1.45] text-[#69707d]">
            Paste this into the{" "}
            <code className="rounded bg-[#f0f0f0] px-1 py-0.5 font-mono text-xs text-[#111]">
              &lt;head&gt;
            </code>{" "}
            of your website. Bantico will start tracking visits immediately.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-6">
        {/* Code block */}
        <div className="relative rounded-md border-4 pr-4 border-[#F4F4F5] bg-[#f7f8fa]">
          <pre className="overflow-x-auto px-4 py-4 font-mono text-xs leading-relaxed text-[#333]">
            {snippet}
          </pre>
          {/* Copy button below code */}
          <div className="flex items-center justify-between border-t-4 border-[#F4F4F5] px-4 py-2">
            <span className="font-mono text-[10px] text-[#aaa]">bantico.js</span>
            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 mr-[-20px] rounded border border-[#F4F4F5] bg-white px-2.5 py-1.5 text-xs font-medium text-[#333] transition hover:bg-[#f0f0f0]"
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>

        {/* Instruction steps */}
        <ol className="flex flex-col gap-3">
          {[
            "Open your website's HTML or CMS theme editor",
            "Find the <head> section",
            "Paste the snippet before the closing </head> tag",
            "Save and publish your changes",
          ].map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#111827] text-[10px] font-semibold text-white">
                {i + 1}
              </span>
              <span className="text-sm text-[#444]">{step}</span>
            </li>
          ))}
        </ol>

        {err ? <p className="text-sm text-rose-600">{err}</p> : null}

        {/* CTAs */}
        <div className="flex items-center gap-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => handleContinue(false)}
            className="inline-flex h-9 items-center justify-center rounded border border-transparent bg-[#111827] px-3 text-sm font-medium text-white transition hover:bg-[#252f3f] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? "Saving..." : "I've added it"}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => handleContinue(true)}
            className="text-sm text-[#69707d] transition hover:text-[#111] disabled:cursor-not-allowed"
          >
            I'll do this later
          </button>
        </div>
      </div>
    </div>
  );
}