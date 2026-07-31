"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";

import { app } from "../../../lib/firebaseClient";

type ProviderId = "stripe" | "dodo" | "polar";

type ProviderMeta = {
  id: ProviderId;
  name: string;
  title: string;
  placeholder: string;
  label: string;
  description: string;
  tip: string;
  guideLabel: string;
  guideHref: string;
  endpoint: string;
};

const PROVIDER_META: Record<ProviderId, ProviderMeta> = {
  stripe: {
    id: "stripe",
    name: "Stripe",
    title: "Connect Stripe",
    placeholder: "rk_live_...",
    label: "Stripe restricted key",
    description:
      "Add your Stripe restricted key so Bantico can attribute revenue to your campaigns.",
    tip: "Use a restricted key when possible.",
    guideLabel: "Stripe integration guide",
    guideHref: "https://docs.bantico.com/docs/stripe",
    endpoint: "https://connectstripe-snzoakuexq-ey.a.run.app",
  },

  dodo: {
    id: "dodo",
    name: "Dodo Payments",
    title: "Connect Dodo Payments",
    placeholder: "Enter your Dodo Payments API key",
    label: "Dodo Payments API key",
    description:
      "Add your Dodo Payments API key so Bantico can attribute revenue to your campaigns.",
    tip: "Use your Dodo Payments API key when you are ready to connect revenue data.",
    guideLabel: "Dodo Payments integration guide",
    guideHref: "https://docs.bantico.com/docs/dodo",
    endpoint: "https://connectdodo-snzoakuexq-ey.a.run.app",
  },

  polar: {
    id: "polar",
    name: "Polar",
    title: "Connect Polar",
    placeholder: "Enter your Polar organization access token",
    label: "Polar organization access token",
    description:
      "Add your Polar organization access token so Bantico can attribute revenue to your campaigns.",
    tip: "Use an organization access token from Polar Settings → Developers.",
    guideLabel: "Polar integration guide",
    guideHref: "https://docs.bantico.com/docs/polar",
    endpoint: "https://connectpolar-snzoakuexq-ey.a.run.app",
  },
};

function normalizeProviderId(value: string | null | undefined): ProviderId {
  const cleaned = String(value || "").trim().toLowerCase();

  if (
    cleaned === "dodo" ||
    cleaned === "dodopayments" ||
    cleaned === "dodo_payments" ||
    cleaned === "dodo-payments"
  ) {
    return "dodo";
  }

  if (cleaned === "polar") {
    return "polar";
  }

  return "stripe";
}

function buildNextUrl(path: string, projectId: string, providerId?: ProviderId) {
  const params = new URLSearchParams();

  if (projectId) params.set("projectId", projectId);
  if (providerId) params.set("provider", providerId);

  const query = params.toString();

  return query ? `${path}?${query}` : path;
}

function buildProviderPayload(
  providerId: ProviderId,
  key: string,
  projectId: string
) {
  if (providerId === "stripe") {
    return {
      apiKey: key,
      restrictedKey: key,
      stripeRestrictedKey: key,
      secretKey: key,
      projectId,
      environment: "live_mode",
    };
  }

  if (providerId === "dodo") {
    return {
      apiKey: key,
      dodoApiKey: key,
      secretKey: key,
      projectId,
      environment: "live_mode",
    };
  }

  return {
    apiKey: key,
    polarApiKey: key,
    polarAccessToken: key,
    organizationAccessToken: key,
    accessToken: key,
    projectId,
    environment: "live_mode",
  };
}

function ConnectIntegrationInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const projectId = searchParams.get("projectId") || "";

  const providerIds = useMemo<ProviderId[]>(() => {
    const providersParam =
      searchParams
        .get("providers")
        ?.split(",")
        .map((item) => item.trim())
        .filter(Boolean) ?? [];

    const providerParam = searchParams.get("provider");

    const rawProviders = providersParam.length
      ? providersParam
      : providerParam
        ? [providerParam]
        : [];

    if (!rawProviders.length) return ["stripe"];

    return rawProviders.map((provider) => normalizeProviderId(provider));
  }, [searchParams]);

  const activeProviderId: ProviderId = providerIds[0] ?? "stripe";
  const meta = PROVIDER_META[activeProviderId];

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [secretKey, setSecretKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSecretKey("");
    setError(null);
  }, [activeProviderId]);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
      }
    });

    return () => unsub();
  }, [router]);

  const canConnect = secretKey.trim().length > 0 && !saving;

  function goToNextStep() {
    const remainingProviders = providerIds.slice(1);

    if (remainingProviders.length > 0) {
      router.push(
        `/signup/connect-integration?projectId=${encodeURIComponent(
          projectId
        )}&providers=${encodeURIComponent(remainingProviders.join(","))}`
      );

      return;
    }

    router.push(
      buildNextUrl("/signup/add-currency", projectId, activeProviderId)
    );
  }

  function onClose() {
    router.push(
      buildNextUrl("/signup/add-currency", projectId, activeProviderId)
    );
  }

  async function handleConnect() {
    if (!user) return;
    if (!canConnect) return;

    setError(null);
    setSaving(true);

    try {
      const token = await user.getIdToken(true);

      const res = await fetch(meta.endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(
          buildProviderPayload(activeProviderId, secretKey.trim(), projectId)
        ),
      });

      const data = await res.json().catch(() => null);

      if (!res.ok) {
        setError(
          data?.error || "Couldn’t connect this integration. Please try again."
        );
        return;
      }

      goToNextStep();
    } catch (err) {
      console.error(err);
      setError("Couldn’t connect this integration. Please try again.");
    } finally {
      setSaving(false);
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
    <div className="min-h-screen flex flex-col bg-white">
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



        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      <div className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs" />

      {/* Main */}
      <main className="relative z-50 mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-6">
        <div className="relative w-full max-w-[320px] rounded-[22px] bg-white px-5 pb-5 pt-6 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
          <button
            type="button"
            onClick={onClose}
            className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-[#F7F7F7] text-[#7e8794] transition hover:bg-[#f7f9ff]"
            aria-label="Close"
          >
            <X size={15} strokeWidth={2.2} />
          </button>

          <div className="flex justify-center">
            <span className="inline-flex rounded-full bg-[#F7F7F7] px-3 py-1 text-[12px] font-medium text-[#9a9a9a]">
              Revenue integration
            </span>
          </div>

          <div className="mt-3 text-center">
            <h2 className="text-[17px] font-semibold tracking-[-0.2px] text-[#151515]">
              {meta.title}
            </h2>

            <p className="mx-auto mt-3 max-w-[240px] text-[13px] leading-[1.45] text-[#777]">
              {meta.description}
            </p>
          </div>

          <p className="mx-auto mt-5 max-w-[265px] text-center text-[12px] leading-[1.45] text-[#727272]">
            <span className="font-semibold text-[#3c3c3c]">Tip:</span>{" "}
            {meta.tip} Open the{" "}
            <a
              href={meta.guideHref}
              target="_blank"
              rel="noreferrer"
              className="text-brand underline underline-offset-2"
            >
              {meta.guideLabel}
            </a>{" "}
            if you need help finding the right key.
          </p>

          <div className="mt-5">
            <label className="mb-2 block text-[12.5px] font-medium text-[#5f5f5f]">
              {meta.label}
            </label>

            <input
              type="password"
              value={secretKey}
              onChange={(e) => {
                setSecretKey(e.target.value);
                setError(null);
              }}
              placeholder={meta.placeholder}
              className="h-9 w-full rounded-[10px] bg-[#F7F7F7] px-3 text-[13px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] focus:bg-white focus:ring-1 focus:ring-brand/30"
              autoComplete="off"
              spellCheck={false}
            />
          </div>

          {error ? (
            <p className="mt-2 text-center text-[12px] text-red-500">
              {error}
            </p>
          ) : null}

          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              onClick={goToNextStep}
              disabled={saving}
              className="h-10 flex-1 rounded-full bg-[#F7F7F7] text-[14px] font-medium text-[#5d5d5d] transition hover:bg-[#ebebeb] disabled:cursor-not-allowed disabled:opacity-50"
            >
              Go back
            </button>

            <button
              type="button"
              onClick={handleConnect}
              disabled={!canConnect}
              className="h-10 flex-1 rounded-full bg-brand text-[14px] font-medium text-white transition hover:enabled:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {saving ? (
                <span className="flex items-center justify-center gap-2">
                  <span className="h-3.5 w-3.5 rounded-full border-2 border-white/30 border-t-white animate-spin" />
                  Saving...
                </span>
              ) : (
                "Connect"
              )}
            </button>
          </div>
        </div>
      </main>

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

export default function ConnectIntegrationPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white flex items-center justify-center">
          <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
        </div>
      }
    >
      <ConnectIntegrationInner />
    </Suspense>
  );
}