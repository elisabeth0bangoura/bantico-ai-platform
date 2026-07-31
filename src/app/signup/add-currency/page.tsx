"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  serverTimestamp,
} from "firebase/firestore";
import { CircleFlag } from "react-circle-flags";
import { Check } from "lucide-react";
import { app } from "../../../lib/firebaseClient";

type ProviderId = "stripe" | "dodo" | "polar";

type ProviderMeta = {
  id: ProviderId;
  name: string;
  pill: string;
  title: string;
  description: string;
};

const PROVIDER_META: Record<ProviderId, ProviderMeta> = {
  stripe: {
    id: "stripe",
    name: "Stripe",
    pill: "Stripe currency",
    title: "Choose your Stripe currency",
    description:
      "This is the currency Bantico will use for this project’s Stripe revenue, payments, and reports.",
  },

  dodo: {
    id: "dodo",
    name: "Dodo Payments",
    pill: "Dodo Payments currency",
    title: "Choose your Dodo Payments currency",
    description:
      "This is the currency Bantico will use for this project’s Dodo Payments revenue, payments, and reports.",
  },

  polar: {
    id: "polar",
    name: "Polar",
    pill: "Polar currency",
    title: "Choose your Polar currency",
    description:
      "This is the currency Bantico will use for this project’s Polar revenue, payments, and reports.",
  },
};

const CURRENCIES = [
  { code: "USD", name: "US Dollar", countryCode: "us" },
  { code: "AUD", name: "Australian Dollar", countryCode: "au" },
  { code: "BRL", name: "Brazilian Real", countryCode: "br" },
  { code: "CAD", name: "Canadian Dollar", countryCode: "ca" },
  { code: "CHF", name: "Swiss Franc", countryCode: "ch" },
  { code: "CNY", name: "Chinese Yuan", countryCode: "cn" },
  { code: "EUR", name: "Euro", countryCode: "eu" },
  { code: "GBP", name: "British Pound", countryCode: "gb" },
  { code: "JPY", name: "Japanese Yen", countryCode: "jp" },
  { code: "SEK", name: "Swedish Krona", countryCode: "se" },
];

function slugify(input: string) {
  return input
    .toLowerCase()
    .trim()
    .replace(/&/g, " and ")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function normalizeProviderId(value: unknown): ProviderId {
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

function getProviderFromUrl(
  providerParam: string | null,
  providersParam: string | null
): ProviderId | "" {
  const directProvider = String(providerParam || "").trim();

  if (directProvider) {
    return normalizeProviderId(directProvider);
  }

  const firstProvider =
    providersParam
      ?.split(",")
      .map((item) => item.trim())
      .filter(Boolean)[0] || "";

  if (firstProvider) {
    return normalizeProviderId(firstProvider);
  }

  return "";
}

function providerDocLooksConnected(data: any) {
  const status = String(data?.status || "").trim().toLowerCase();

  return (
    status === "connected" ||
    status === "active" ||
    status === "selected" ||
    data?.connected === true ||
    data?.requiredReadsVerified === true ||
    typeof data?.keyCiphertext === "string" ||
    typeof data?.apiKeyCiphertext === "string" ||
    typeof data?.accessTokenCiphertext === "string" ||
    typeof data?.keyPreview === "string"
  );
}

async function resolveConnectedProvider(params: {
  db: ReturnType<typeof getFirestore>;
  ownerUid: string;
  projectId: string;
  urlProviderId: ProviderId | "";
  revenueData: any;
  projectData: any;
  settingsData: any;
}): Promise<ProviderId> {
  const {
    db,
    ownerUid,
    projectId,
    urlProviderId,
    revenueData,
    projectData,
    settingsData,
  } = params;

  // Real connected provider docs win first.
  // This prevents old URLs like provider=stripe from overriding a connected Dodo account.
  const dodoSnap = await getDoc(
    doc(db, "businesses", ownerUid, "Projects", projectId, "integrations", "dodo")
  );

  if (dodoSnap.exists() && providerDocLooksConnected(dodoSnap.data())) {
    return "dodo";
  }

  const stripeSnap = await getDoc(
    doc(
      db,
      "businesses",
      ownerUid,
      "Projects",
      projectId,
      "integrations",
      "stripe"
    )
  );

  if (stripeSnap.exists() && providerDocLooksConnected(stripeSnap.data())) {
    return "stripe";
  }

  const polarSnap = await getDoc(
    doc(
      db,
      "businesses",
      ownerUid,
      "Projects",
      projectId,
      "integrations",
      "polar"
    )
  );

  if (polarSnap.exists() && providerDocLooksConnected(polarSnap.data())) {
    return "polar";
  }

  // Then use the project revenue summary.
  const revenueProvider =
    revenueData.primaryProviderId ||
    revenueData.paymentProcessorId ||
    revenueData.providerIds?.[0] ||
    "";

  if (revenueProvider) {
    return normalizeProviderId(revenueProvider);
  }

  // Then project/settings saved values.
  const projectProvider =
    projectData.primaryRevenueProviderId ||
    projectData.revenueProviderIds?.[0] ||
    projectData.paymentProcessorId ||
    "";

  if (projectProvider) {
    return normalizeProviderId(projectProvider);
  }

  const settingsProvider =
    settingsData.paymentProcessorId ||
    settingsData.primaryRevenueProviderId ||
    settingsData.providerIds?.[0] ||
    "";

  if (settingsProvider) {
    return normalizeProviderId(settingsProvider);
  }

  // URL is only fallback now, not source of truth.
  if (urlProviderId) {
    return urlProviderId;
  }

  return "stripe";
}

function ProjectCurrencyInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [projectReady, setProjectReady] = useState(false);

  const [projectId, setProjectId] = useState("");
  const [paymentProcessorId, setPaymentProcessorId] =
    useState<ProviderId>("stripe");

  const [query, setQuery] = useState("");
  const [selectedCurrency, setSelectedCurrency] = useState("USD");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providerMeta = PROVIDER_META[paymentProcessorId];

  useEffect(() => {
    const auth = getAuth(app);
    const db = getFirestore(app);

    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
        return;
      }

      try {
        setProjectReady(false);

        const urlProjectId = searchParams.get("projectId") || "";
        const urlProviderId = getProviderFromUrl(
          searchParams.get("provider"),
          searchParams.get("providers")
        );

        const businessRef = doc(db, "businesses", u.uid);
        const businessSnap = await getDoc(businessRef);

        const businessData = businessSnap.exists()
          ? (businessSnap.data() as {
              currentProjectId?: string;
              businessName?: string;
              slug?: string;
            })
          : {};

        const resolvedProjectId =
          urlProjectId ||
          businessData.currentProjectId ||
          businessData.slug ||
          slugify(businessData.businessName || "") ||
          "default-project";

        setProjectId(resolvedProjectId);

        const projectRef = doc(
          db,
          "businesses",
          u.uid,
          "Projects",
          resolvedProjectId
        );

        const settingsRef = doc(
          db,
          "businesses",
          u.uid,
          "Projects",
          resolvedProjectId,
          "settings",
          "general"
        );

        const revenueIntegrationRef = doc(
          db,
          "businesses",
          u.uid,
          "Projects",
          resolvedProjectId,
          "integrations",
          "revenue"
        );

        const [projectSnap, projectSettingsSnap, revenueIntegrationSnap] =
          await Promise.all([
            getDoc(projectRef),
            getDoc(settingsRef),
            getDoc(revenueIntegrationRef),
          ]);

        const projectData = projectSnap.exists()
          ? (projectSnap.data() as any)
          : {};

        const settingsData = projectSettingsSnap.exists()
          ? (projectSettingsSnap.data() as any)
          : {};

        const revenueData = revenueIntegrationSnap.exists()
          ? (revenueIntegrationSnap.data() as any)
          : {};

        const resolvedProviderId = await resolveConnectedProvider({
          db,
          ownerUid: u.uid,
          projectId: resolvedProjectId,
          urlProviderId,
          revenueData,
          projectData,
          settingsData,
        });

        setPaymentProcessorId(resolvedProviderId);

        const existingCurrency =
          revenueData.paymentProcessorCurrency ||
          revenueData.paymentCurrency ||
          revenueData.revenueCurrency ||
          revenueData.currency ||
          settingsData.paymentProcessorCurrency ||
          settingsData.paymentCurrency ||
          settingsData.revenueCurrency ||
          settingsData.currency ||
          projectData.paymentProcessorCurrency ||
          projectData.paymentCurrency ||
          projectData.revenueCurrency ||
          projectData.currency ||
          "";

        if (existingCurrency) {
          setSelectedCurrency(existingCurrency);
        }
      } catch (err) {
        console.error(err);
        setError("Couldn’t load your project currency.");
      } finally {
        setProjectReady(true);
      }
    });

    return () => unsub();
  }, [router, searchParams]);

  const filteredCurrencies = useMemo(() => {
    const q = query.trim().toLowerCase();

    if (!q) return CURRENCIES;

    return CURRENCIES.filter(
      (item) =>
        item.code.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q)
    );
  }, [query]);

  async function onContinue() {
    if (!selectedCurrency || !user || !projectId) return;

    setError(null);
    setSaving(true);

    try {
      const db = getFirestore(app);
      const ownerUid = user.uid;
      const processorName = providerMeta.name;

      await Promise.all([
        setDoc(
          doc(db, "businesses", ownerUid),
          {
            ownerUid,
            email: user.email ?? null,
            currentProjectId: projectId,
            onboarding: {
              step: "currency",
              currentProjectId: projectId,
              completedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(db, "businesses", ownerUid, "Projects", projectId),
          {
            id: projectId,
            ownerUid,

            currency: selectedCurrency,
            revenueCurrency: selectedCurrency,
            paymentCurrency: selectedCurrency,
            paymentProcessorCurrency: selectedCurrency,

            paymentProcessorId,
            paymentProcessorName: processorName,
            primaryRevenueProviderId: paymentProcessorId,
            revenueProviderIds: [paymentProcessorId],

            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

        setDoc(
          doc(
            db,
            "businesses",
            ownerUid,
            "Projects",
            projectId,
            "settings",
            "general"
          ),
          {
            currency: selectedCurrency,
            revenueCurrency: selectedCurrency,
            paymentCurrency: selectedCurrency,
            paymentProcessorCurrency: selectedCurrency,

            paymentProcessorId,
            paymentProcessorName: processorName,
            primaryRevenueProviderId: paymentProcessorId,
            providerIds: [paymentProcessorId],

            onboarding: {
              step: "currency",
              completedAt: serverTimestamp(),
            },
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),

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
            currency: selectedCurrency,
            revenueCurrency: selectedCurrency,
            paymentCurrency: selectedCurrency,
            paymentProcessorCurrency: selectedCurrency,

            primaryProviderId: paymentProcessorId,
            paymentProcessorId,
            paymentProcessorName: processorName,
            providerIds: [paymentProcessorId],

            updatedAt: serverTimestamp(),
          },
          { merge: true }
        ),
      ]);   
      


      router.push(
        `/signup/your-almost-done?projectId=${encodeURIComponent(
          projectId
        )}&provider=${encodeURIComponent(paymentProcessorId)}`
      );
    } catch (err) {
      console.error(err);
      setError("Couldn’t save your currency. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  if (!authReady || !projectReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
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
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-brand" />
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
        <div className="w-full max-w-[320px] min-h-[372px] rounded-[24px] bg-white px-5 pb-5 pt-6 shadow-[0_4px_24px_rgba(0,0,0,0.08)]">
          <div className="text-center">
            <p className="mb-3 inline-flex rounded-full bg-[#F7F7F7] px-3 py-1 text-[12px] font-medium text-[#9a9a9a]">
              {providerMeta.pill}
            </p>

            <h1 className="text-[17px] font-semibold tracking-[-0.2px] text-[#151515]">
              {providerMeta.title}
            </h1>

            <p className="mx-auto mt-3 max-w-[240px] text-[13px] leading-[1.45] text-[#777]">
              {providerMeta.description}
            </p>
          </div>

          <div className="mt-5">
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search currency"
              className="box-border h-9 min-h-[36px] max-h-[36px] w-full appearance-none rounded-[12px] border border-brand bg-white px-3 py-0 text-[13px] leading-[36px] text-[#4a4a4a] outline-none placeholder:text-[#adadad] transition focus:bg-[#F5F5F5]"
            />
          </div>

          <div className="mt-3 overflow-hidden rounded-[14px] border-4 border-[#F5F5F5] bg-white">
            <div className="h-[218px] overflow-y-auto">
              {filteredCurrencies.length > 0 ? (
                filteredCurrencies.map((currency, idx) => {
                  const isSelected = selectedCurrency === currency.code;

                  return (
                    <button
                      key={currency.code}
                      type="button"
                      onClick={() => setSelectedCurrency(currency.code)}
                      className={`flex w-full items-center gap-3 px-3 py-3 text-left transition hover:bg-[#fafafa] ${
                        idx > 0 ? "border-t border-[#ececef]" : ""
                      }`}
                    >
                      <div className="shrink-0 overflow-hidden rounded-full">
                        <CircleFlag
                          countryCode={currency.countryCode}
                          className="h-[18px] w-[18px]"
                        />
                      </div>

                      <span className="min-w-[34px] text-[13px] font-semibold text-[#3b3b3f]">
                        {currency.code}
                      </span>

                      <span className="flex-1 truncate text-[13px] text-[#98989e]">
                        {currency.name}
                      </span>

                      {isSelected && (
                        <Check
                          size={16}
                          strokeWidth={2.2}
                          className="shrink-0 text-brand"
                        />
                      )}
                    </button>
                  );
                })
              ) : (
                <div className="flex h-full items-center justify-center px-4 text-center text-[13px] text-[#98989e]">
                  No currencies found
                </div>
              )}
            </div>
          </div>

          {error && (
            <p className="mt-2 text-center text-[12px] text-red-500">
              {error}
            </p>
          )}

          <button
            type="button"
            onClick={onContinue}
            disabled={!selectedCurrency || !projectId || saving}
            className="mt-5 h-10 w-full rounded-full bg-brand text-[14px] font-medium text-white transition hover:enabled:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {saving ? (
              <span className="flex items-center justify-center gap-2">
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                Saving...
              </span>
            ) : (
              "Continue"
            )}
          </button>
        </div>
      </main>

      {/* Footer */}
      <div className="mt-auto pb-10">
        <div className="flex items-center justify-center gap-8 text-[12px] text-zinc-400">
          <Link href="#" className="transition-colors hover:text-zinc-600">
            Terms
          </Link>

          <Link href="#" className="transition-colors hover:text-zinc-600">
            Privacy
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function ProjectCurrencyPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-white">
          <div className="h-6 w-6 animate-spin rounded-full border-2 border-zinc-200 border-t-zinc-500" />
        </div>
      }
    >
      <ProjectCurrencyInner />
    </Suspense>
  );
}