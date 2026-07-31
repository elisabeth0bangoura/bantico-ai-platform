"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";

type ProviderId = "stripe" | "dodo" | "polar";

type Provider = {
  id: ProviderId;
  name: string;
  logo: string;
  setupLabel: string;
  endpoint: string;
};

const providers: Provider[] = [
  {
    id: "stripe",
    name: "Stripe",
    logo: "/stripe2.jpeg",
    setupLabel: "Restricted key",
    endpoint: "https://connectstripe-snzoakuexq-ey.a.run.app",
  },
  {
    id: "dodo",
    name: "Dodo Payments",
    logo: "/dod_payments.jpeg",
    setupLabel: "API key",
    endpoint: "https://connectdodo-snzoakuexq-ey.a.run.app",
  },
  {
    id: "polar",
    name: "Polar",
    logo: "/ploar.png",
    setupLabel: "Organization access token",
    endpoint: "https://connectpolar-snzoakuexq-ey.a.run.app",
  },
];

export default function ConnectRevenue() {
  const router = useRouter();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [projectId, setProjectId] = useState("");

  const [connections, setConnections] = useState<Record<ProviderId, boolean>>(
    () =>
      providers.reduce((acc, provider) => {
        acc[provider.id] = false;
        return acc;
      }, {} as Record<ProviderId, boolean>)
  );

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const auth = getAuth(app);

    const urlProjectId =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("projectId") || ""
        : "";

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
        return;
      }

      const storedProjectId =
        typeof window !== "undefined"
          ? window.localStorage.getItem(`bantico.currentProjectId.${u.uid}`) ||
            ""
          : "";

      setProjectId(urlProjectId || storedProjectId);
    });

    return () => unsub();
  }, [router]);

  const selectedProviderIds = useMemo(() => {
    return Object.entries(connections)
      .filter(([, selected]) => selected)
      .map(([providerId]) => providerId as ProviderId);
  }, [connections]);

  const hasSelectedProvider = selectedProviderIds.length > 0;

  function toggle(id: ProviderId) {
    setErr(null);

    // Single-select for onboarding.
    setConnections(
      providers.reduce((acc, provider) => {
        acc[provider.id] = provider.id === id;
        return acc;
      }, {} as Record<ProviderId, boolean>)
    );
  }

  async function saveRevenueSelection(status: "selected" | "skipped") {
    if (!user?.uid) {
      throw new Error("Not signed in.");
    }

    if (!projectId) {
      throw new Error(
        "Missing project. Please go back and set up your project again."
      );
    }

    const ownerUid = user.uid;

    const selectedProviders = selectedProviderIds.map((providerId) => {
      const provider = providers.find((item) => item.id === providerId);

      return {
        id: providerId,
        name: provider?.name || providerId,
        status: "selected",
        setupLabel: provider?.setupLabel || "",
        endpoint: provider?.endpoint || "",
      };
    });

    await Promise.all([
      setDoc(
        doc(
          db,
          "businesses",
          ownerUid,
          "Projects",
          projectId,
          "integrations",
          "revenue"
        ),
        {
          id: "revenue",

          ownerUid,
          businessId: ownerUid,
          projectId,

          status,
          providerIds: selectedProviderIds,
          providers: selectedProviders,
          primaryProviderId: selectedProviderIds[0] || null,

          selectedBy: ownerUid,
          selectedByEmail: user.email ?? null,

          selectedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ),

      setDoc(
        doc(db, "businesses", ownerUid, "Projects", projectId),
        {
          revenueProviderStatus: status,
          revenueProviderIds: selectedProviderIds,
          primaryRevenueProviderId: selectedProviderIds[0] || null,

          onboarding: {
            revenue: {
              status,
              providerIds: selectedProviderIds,
              completedAt: serverTimestamp(),
            },
          },

          updatedAt: serverTimestamp(),
        },
        { merge: true }
      ),
    ]);
  }

  async function onContinue() {
    if (!hasSelectedProvider || busy) return;

    setBusy(true);
    setErr(null);

    try {
      await saveRevenueSelection("selected");

      const selectedProviders = selectedProviderIds.join(",");

      router.push(
        `/signup/connect-integration?projectId=${encodeURIComponent(
          projectId
        )}&providers=${encodeURIComponent(selectedProviders)}`
      );
    } catch (e: any) {
      setErr(e?.message || "Something went wrong.");
    } finally {
      setBusy(false);
    }
  }

  async function onSkip() {
    if (busy) return;

    setBusy(true);
    setErr(null);

    try {
      await saveRevenueSelection("skipped");

      router.push(
        `/signup/add-currency?projectId=${encodeURIComponent(projectId)}`
      );
    } catch (e: any) {
      setErr(e?.message || "Something went wrong.");
    } finally {
      setBusy(false);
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
    <div className="min-h-screen bg-white flex flex-col">
      {/* Top bar */}
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-8 pt-8">
        <img src="/Bantico_logo.svg" className="h-7 w-7" alt="Bantico" />

     
          <div className="flex items-center gap-2">
         <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
          <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
            <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
       
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      {/* Center */}
      <div className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-6">
        <div className="w-full max-w-[320px] text-center">
          <h1 className="text-[20px] font-medium text-zinc-900">
            Connect your payment processor
          </h1>

          <p className="mt-1 text-[13px] leading-[1.45] text-zinc-400">
            Choose the provider you use to collect payments. Bantico will use it
            to attribute revenue to links, campaigns, and outreach.
          </p>

          {/* Provider card */}
          <div className="mt-8 overflow-hidden rounded-3xl bg-white border-4 border-[#F5F5F5] ring-1 ring-zinc-200/80">
            {providers.map((provider, idx) => {
              const isSelected = connections[provider.id];

              return (
                <div key={provider.id}>
                  <div className="flex items-center gap-3 px-4 py-4">
                    <img
                      src={provider.logo}
                      alt={provider.name}
                      className="h-8 w-8 flex-shrink-0 rounded-full object-cover"
                    />

                    <div className="flex-1 text-left">
                      <div className="text-xs font-normal text-zinc-900">
                        {provider.name}
                      </div>

                      <div className="mt-0.5 text-[11px] text-zinc-400">
                        {provider.setupLabel}
                      </div>
                    </div>

                    {isSelected ? (
                      <button
                        type="button"
                        onClick={() => toggle(provider.id)}
                        className="rounded-xl bg-brand/10 px-3.5 py-1.5 text-xs font-medium text-brand transition hover:bg-brand/15"
                      >
                        Selected
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => toggle(provider.id)}
                        className="rounded-xl bg-white px-3.5 py-1.5 text-xs font-normal text-zinc-700 ring-1 ring-zinc-200/80 transition hover:bg-zinc-50"
                      >
                        Select
                      </button>
                    )}
                  </div>

                  {idx < providers.length - 1 ? (
                    <div className="mx-4 h-px bg-zinc-100" />
                  ) : null}
                </div>
              );
            })}
          </div>

          {err ? <p className="mt-3 text-sm text-rose-600">{err}</p> : null}

          <button
            onClick={onContinue}
            disabled={!hasSelectedProvider || busy}
            className="mx-auto mt-5 block w-full rounded-2xl bg-brand py-3.5 text-sm font-medium text-[#F8EBF5] transition disabled:cursor-not-allowed disabled:opacity-40"
          >
            {busy ? "Saving..." : "Continue"}
          </button>

          <button
            type="button"
            onClick={onSkip}
            disabled={busy}
            className="mt-3 text-[12px] font-medium text-zinc-400 transition hover:text-zinc-600 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Skip for now
          </button>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <button className="hover:text-zinc-600" type="button">
            Terms
          </button>

          <button className="hover:text-zinc-600" type="button">
            Privacy
          </button>
        </div>
      </div>
    </div>
  );
}