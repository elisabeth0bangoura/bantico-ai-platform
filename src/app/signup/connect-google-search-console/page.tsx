"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, User } from "firebase/auth";
import { app } from "../../../lib/firebaseClient";
import { connectAndSyncSearchConsole } from "@/lib/searchConsoleSync";

export default function OnboardingSetupPage() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const auth = getAuth(app);
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        // router.replace("/signup");
      }
    });

    return () => unsub();
  }, [router]);

  async function onDone() {
    try {
      setLoading(true);
      setError(null);

      await connectAndSyncSearchConsole();

      router.push("/dashboard");
    } catch (err) {
      console.error(err);
      setError(
        err instanceof Error
          ? err.message
          : "Could not connect Google Search Console.",
      );
    } finally {
      setLoading(false);
    }
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <img src="/Logo_SendHug.svg" className="h-7 w-7" alt="bantico" />

        <div className="flex items-center gap-2">
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      <div className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs" />

      {/* Main */}
      <main className="mx-auto z-50 flex w-full max-w-6xl flex-1 items-center justify-center px-6">
        <div className="w-full max-w-[320px] rounded-[20px] bg-white p-6 shadow-[0_2px_24px_rgba(0,0,0,0.06)]">
          {/* Header */}
          <div className="mb-5 text-center">
            <p className="mb-2 inline-flex rounded-full bg-[#F7F7F7] px-2.5 py-1 text-[12px] text-[#9a9a9a]">
              Setup
            </p>

            <h1 className="mb-2.5 text-[20px] font-semibold tracking-[-0.3px] leading-tight text-[#111]">
              Connect Google Search Console
            </h1>

            <p className="text-[13.5px] leading-[1.55] text-[#8a8a8a]">
              See your real search performance inside Bantico, including
              rankings, clicks, impressions, CTR, top pages, and search
              queries.
            </p>
          </div>

          {/* Steps */}
          <div className="mb-3.5 overflow-hidden rounded-xl border-4 border-[#F5F5F5] ring-1 ring-zinc-200/80 bg-white">
            <StepRow number={1} label="Read-only access" />
            <StepRow number={2} label="Sync website search data" border />
          </div>

          {error ? (
            <p className="mb-3 text-center text-[12.5px] leading-5 text-red-500">
              {error}
            </p>
          ) : null}

          {/* Connect button */}
          <button
            onClick={onDone}
            disabled={loading}
            className="w-full rounded-full bg-brand py-3.5 text-[15px] font-medium tracking-[-0.1px] text-white transition-all duration-150 hover:bg-brand/80 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? "Syncing..." : "Connect Search Console"}
          </button>
        </div>
      </main>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <Link href="#" className="hover:text-zinc-600 transition-colors">
            Terms
          </Link>
          <Link href="#" className="hover:text-zinc-600 transition-colors">
            Privacy
          </Link>
        </div>
      </div>
    </div>
  );
}

function StepRow({
  number,
  label,
  border,
}: {
  number: number;
  label: string;
  border?: boolean;
}) {
  return (
    <div
      className={`flex items-center gap-2.5 px-3.5 py-3 ${
        border ? "border-t border-[#e5e5e5]" : ""
      }`}
    >
      <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F7F7F7] text-[11px] font-medium text-[#a6a6a6]">
        {number}
      </span>

      <span className="flex-1 text-[14px] font-[450] tracking-[-0.1px] text-[#1a1a1a]">
        {label}
      </span>

      <span className="text-[18px] leading-none text-[#b8b8b8]">›</span>
    </div>
  );
}