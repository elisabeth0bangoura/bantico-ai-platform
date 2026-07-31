"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import {
  doc,
  getDoc,
  getFirestore,
  serverTimestamp,
  setDoc,
} from "firebase/firestore";
import { app } from "../../../lib/firebaseClient";

type ProviderId = "stripe" | "dodo" | "polar";

type ProviderUi = {
  name: string;
  description: string;
  checkoutLabel: string;
  docsHref: string;
};

const PROVIDER_UI: Record<ProviderId, ProviderUi> = {
  stripe: {
    name: "Stripe",
    description:
      "To attribute revenue, pass the Bantico cookie when creating your Stripe Checkout session.",
    checkoutLabel: "Stripe Checkout integration",
    docsHref: "https://docs.bantico.com/docs/stripe",
  },
  dodo: {
    name: "Dodo Payments",
    description:
      "To attribute revenue, pass the Bantico cookie when creating your Dodo Payments checkout session.",
    checkoutLabel: "Dodo Payments checkout integration",
    docsHref: "https://docs.bantico.com/docs/dodo",
  },
  polar: {
    name: "Polar",
    description:
      "To attribute revenue, pass the Bantico cookie when creating your Polar checkout session.",
    checkoutLabel: "Polar checkout integration",
    docsHref: "https://docs.bantico.com/docs/polar",
  },
};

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

function getFirstProviderFromProvidersParam(value: string | null) {
  return (
    value
      ?.split(",")
      .map((item) => item.trim())
      .filter(Boolean)[0] || ""
  );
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

function buildAppUrl(path: string, projectId: string, providerId: ProviderId) {
  const params = new URLSearchParams();

  if (projectId) params.set("projectId", projectId);
  params.set("provider", providerId);

  return `${path}?${params.toString()}`;
}

async function resolveProviderFromFirestore(params: {
  db: ReturnType<typeof getFirestore>;
  ownerUid: string;
  projectId: string;
  urlProvider: string;
}): Promise<ProviderId> {
  const { db, ownerUid, projectId, urlProvider } = params;

  const revenueRef = doc(
    db,
    "businesses",
    ownerUid,
    "Projects",
    projectId,
    "integrations",
    "revenue"
  );

  const dodoRef = doc(
    db,
    "businesses",
    ownerUid,
    "Projects",
    projectId,
    "integrations",
    "dodo"
  );

  const stripeRef = doc(
    db,
    "businesses",
    ownerUid,
    "Projects",
    projectId,
    "integrations",
    "stripe"
  );

  const polarRef = doc(
    db,
    "businesses",
    ownerUid,
    "Projects",
    projectId,
    "integrations",
    "polar"
  );

  const projectRef = doc(db, "businesses", ownerUid, "Projects", projectId);

  const settingsRef = doc(
    db,
    "businesses",
    ownerUid,
    "Projects",
    projectId,
    "settings",
    "general"
  );

  const [revenueSnap, dodoSnap, stripeSnap, polarSnap, projectSnap, settingsSnap] =
    await Promise.all([
      getDoc(revenueRef),
      getDoc(dodoRef),
      getDoc(stripeRef),
      getDoc(polarRef),
      getDoc(projectRef),
      getDoc(settingsRef),
    ]);

  const revenueData = revenueSnap.exists() ? (revenueSnap.data() as any) : {};
  const projectData = projectSnap.exists() ? (projectSnap.data() as any) : {};
  const settingsData = settingsSnap.exists() ? (settingsSnap.data() as any) : {};

  const revenueProvider =
    revenueData.primaryProviderId ||
    revenueData.paymentProcessorId ||
    revenueData.providerIds?.[0] ||
    "";

  if (revenueProvider) {
    return normalizeProviderId(revenueProvider);
  }

  if (dodoSnap.exists() && providerDocLooksConnected(dodoSnap.data())) {
    return "dodo";
  }

  if (stripeSnap.exists() && providerDocLooksConnected(stripeSnap.data())) {
    return "stripe";
  }

  if (polarSnap.exists() && providerDocLooksConnected(polarSnap.data())) {
    return "polar";
  }

  const projectProvider =
    projectData.primaryRevenueProviderId ||
    projectData.paymentProcessorId ||
    projectData.revenueProviderIds?.[0] ||
    "";

  if (projectProvider) {
    return normalizeProviderId(projectProvider);
  }

  const settingsProvider =
    settingsData.primaryRevenueProviderId ||
    settingsData.paymentProcessorId ||
    settingsData.providerIds?.[0] ||
    "";

  if (settingsProvider) {
    return normalizeProviderId(settingsProvider);
  }

  if (urlProvider) {
    return normalizeProviderId(urlProvider);
  }

  return "stripe";
}

function OnboardingSetupInner() {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [pageReady, setPageReady] = useState(false);

  const [projectId, setProjectId] = useState("");
  const [paymentProcessorId, setPaymentProcessorId] =
    useState<ProviderId>("stripe");

  const providerUi = PROVIDER_UI[paymentProcessorId];

  const persistModeHref = useMemo(() => {
    return "https://docs.bantico.com/docs/persist";
  }, []);

  const checkoutHref = useMemo(() => {
    return providerUi.docsHref;
  }, [providerUi.docsHref]);

  useEffect(() => {
    const auth = getAuth(app);
    const db = getFirestore(app);

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (!nextUser) {
        router.replace("/signup");
        return;
      }

      try {
        setPageReady(false);

        const urlProjectId = searchParams.get("projectId") || "";

        const urlProvider =
          searchParams.get("provider") ||
          getFirstProviderFromProvidersParam(searchParams.get("providers"));

        const businessSnap = await getDoc(doc(db, "businesses", nextUser.uid));

        const businessData = businessSnap.exists()
          ? (businessSnap.data() as { currentProjectId?: string })
          : {};

        const resolvedProjectId =
          urlProjectId || businessData.currentProjectId || "";

        setProjectId(resolvedProjectId);

        if (!resolvedProjectId) {
          setPaymentProcessorId(
            urlProvider ? normalizeProviderId(urlProvider) : "stripe"
          );
          return;
        }

        const resolvedProvider = await resolveProviderFromFirestore({
          db,
          ownerUid: nextUser.uid,
          projectId: resolvedProjectId,
          urlProvider,
        });

        setPaymentProcessorId(resolvedProvider);
      } catch (error) {
        console.error("Could not load onboarding setup context:", error);
        setPaymentProcessorId("stripe");
      } finally {
        setPageReady(true);
      }
    });

    return () => unsubscribe();
  }, [router, searchParams]);

  async function onDone() {
    if (user?.uid && projectId) {
      try {
        const db = getFirestore(app);

        await Promise.all([
          setDoc(
            doc(db, "businesses", user.uid),
            {
              currentProjectId: projectId,
              onboarding: {
                step: "setup",
                currentProjectId: projectId,
                completedAt: serverTimestamp(),
              },
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),

          setDoc(
            doc(db, "businesses", user.uid, "Projects", projectId),
            {
              paymentProcessorId,
              paymentProcessorName: providerUi.name,
              primaryRevenueProviderId: paymentProcessorId,
              revenueProviderIds: [paymentProcessorId],
              onboarding: {
                setup: {
                  status: "completed",
                  paymentProcessorId,
                  paymentProcessorName: providerUi.name,
                  completedAt: serverTimestamp(),
                },
              },
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),

          setDoc(
            doc(
              db,
              "businesses",
              user.uid,
              "Projects",
              projectId,
              "integrations",
              "revenue"
            ),
            {
              paymentProcessorId,
              paymentProcessorName: providerUi.name,
              primaryProviderId: paymentProcessorId,
              providerIds: [paymentProcessorId],
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          ),
        ]);
      } catch (error) {
        console.error("Could not save setup step:", error);
      }
    }

    router.replace(
      buildAppUrl("/signup/select-subscription-tier", projectId, paymentProcessorId)
    );
  }

  if (!authReady || !pageReady) {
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
          <span className="h-1.5 w-2 rounded-full bg-brand" />
            <span className="h-1.5 w-2 rounded-full bg-zinc-200" />
            
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-200 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      <div className="fixed inset-0 z-40 bg-black/10 backdrop-blur-xs" />

      {/* Main */}
      <main className="mx-auto z-90 flex w-full max-w-6xl flex-1 items-center justify-center px-6">
        <div className="w-full max-w-[320px] rounded-[20px] bg-white p-6 shadow-[0_2px_24px_rgba(0,0,0,0.06)]">
          {/* Header */}
          <div className="mb-5 text-center">
            <p className="mb-2 inline-flex rounded-full bg-[#F7F7F7] px-2.5 py-1 text-[12px] text-[#9a9a9a]">
              Setup
            </p>

            <h1 className="mb-2.5 text-[20px] font-semibold tracking-[-0.3px] leading-tight text-[#111]">
              You&apos;re almost done
            </h1>

            <p className="text-[13.5px] leading-[1.55] text-[#8a8a8a]">
              {providerUi.description}
            </p>
          </div>

          {/* Steps */}
          <div className="mb-3.5 overflow-hidden rounded-xl border-4 border-[#F5F5F5] ring-1 ring-zinc-200/80 bg-white">
            <a
              href={persistModeHref}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2.5 px-3.5 py-3 transition-colors hover:bg-[#fafafa]"
            >
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F7F7F7] text-[11px] font-medium text-[#a6a6a6]">
                1
              </span>

              <span className="flex-1 text-[14px] font-[450] tracking-[-0.1px] text-[#1a1a1a]">
                Enable persist mode
              </span>

              <span className="text-[18px] leading-none text-[#b8b8b8]">›</span>
            </a>

            <a
              href={checkoutHref}
              target="_blank"
              rel="noreferrer"
              className="flex items-center gap-2.5 border-t border-[#e5e5e5] px-3.5 py-3 transition-colors hover:bg-[#fafafa]"
            >
              <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#F7F7F7] text-[11px] font-medium text-[#a6a6a6]">
                2
              </span>

              <span className="flex-1 text-[14px] font-[450] tracking-[-0.1px] text-[#1a1a1a]">
                {providerUi.checkoutLabel}
              </span>

              <span className="text-[18px] leading-none text-[#b8b8b8]">›</span>
            </a>
          </div>

          {/* Done button */}
          <button
            type="button"
            onClick={onDone}
            className="w-full rounded-full bg-brand py-3.5 text-[15px] font-medium tracking-[-0.1px] text-white transition-all duration-150 hover:bg-brand/80 active:scale-[0.98]"
          >
            Next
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

export default function OnboardingSetupPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-white flex items-center justify-center">
          <div className="h-6 w-6 rounded-full border-2 border-zinc-200 border-t-zinc-500 animate-spin" />
        </div>
      }
    >
      <OnboardingSetupInner />
    </Suspense>
  );
}