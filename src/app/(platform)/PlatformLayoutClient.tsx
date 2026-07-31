


"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type DocumentData,
} from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { PlatformChromeProvider } from "./PlatformChromeContext";
import { BanticoBillingProvider } from "./BanticoBillingProvider";
import { BanticoScopeProvider, useBanticoScope } from "./BanticoScopeProvider";
import BanticoSidebarShell from "./BanticoSidebarShell";
import BillingUpgradeModal, {
  type CurrentBillingState,
} from "./BillingUpgradeModal";

import { auth, db } from "@/lib/firebaseClient";

declare global {
  interface Window {
    __banticoLastProjectSwitchAt?: number;
  }
}

const PROJECT_SWITCH_SCROLL_LOCK_MS = 900;

/**
 * true = trial banner visible
 * false = trial banner gone
 */
const SHOW_TRIAL_BANNER = true;

const DEFAULT_BILLING_STATE: CurrentBillingState = {
  loading: true,
  planKey: "",
  planName: "Free trial",
  statusLabel: "Free trial",
  status: "",
  billingCycle: "",
  monthlyUsd: null,
  yearlyMonthlyUsd: null,
  eventsUsed: 0,
  eventLimit: null,
  periodLine: "Loading billing information.",
  projectLabel: "Current project",
  cancelAtPeriodEnd: false,
};

function cleanString(value: unknown): string {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return "";

  const clean = value.trim();

  if (!clean) return "";
  if (clean === "null") return "";
  if (clean === "undefined") return "";
  if (clean === "[object Object]") return "";

  return clean;
}

function safeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;

  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

function firstString(
  records: Array<Record<string, unknown>>,
  keys: string[]
): string {
  for (const record of records) {
    for (const key of keys) {
      const value = cleanString(record[key]);
      if (value) return value;
    }
  }

  return "";
}

function firstNumber(
  records: Array<Record<string, unknown>>,
  keys: string[]
): number | null {
  for (const record of records) {
    for (const key of keys) {
      const value = safeNumber(record[key]);
      if (value !== null) return value;
    }
  }

  return null;
}

function firstBoolean(
  records: Array<Record<string, unknown>>,
  keys: string[]
): boolean {
  for (const record of records) {
    for (const key of keys) {
      const value = record[key];

      if (typeof value === "boolean") return value;

      if (typeof value === "string") {
        const normalized = value.toLowerCase().trim();
        if (normalized === "true") return true;
        if (normalized === "false") return false;
      }
    }
  }

  return false;
}

function getMillis(value: unknown): number {
  if (!value) return 0;

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 0 : value.getTime();
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : 0;
  }

  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? 0 : date.getTime();
  }

  if (typeof value === "object") {
    const maybeTimestamp = value as {
      toMillis?: () => number;
      toDate?: () => Date;
      seconds?: number;
    };

    if (typeof maybeTimestamp.toMillis === "function") {
      const ms = maybeTimestamp.toMillis();
      return Number.isFinite(ms) ? ms : 0;
    }

    if (typeof maybeTimestamp.toDate === "function") {
      const date = maybeTimestamp.toDate();
      return Number.isNaN(date.getTime()) ? 0 : date.getTime();
    }

    if (typeof maybeTimestamp.seconds === "number") {
      return maybeTimestamp.seconds * 1000;
    }
  }

  return 0;
}

function normalizePlanKey(value: string) {
  const normalized = value.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (normalized.includes("starter")) return "starter";
  if (normalized.includes("growth")) return "growth";
  if (normalized.includes("agency")) return "agency";
  if (normalized.includes("custom")) return "custom";
  if (normalized.includes("pro")) return "agency";

  return normalized;
}

function getStoredProjectId(ownerUidForReads?: string | null) {
  if (typeof window === "undefined") return "";

  const owner = cleanString(ownerUidForReads);

  const keys = [
    ...(owner ? [`bantico:${owner}:selectedProjectId`] : []),
    "bantico:selectedProjectId",
    "projectIdForReads",
    "selectedProjectId",
    "currentProjectId",
    "activeProjectId",
    "projectId",
  ];

  for (const key of keys) {
    try {
      const value = cleanString(window.localStorage.getItem(key));
      if (value) return value;
    } catch {}
  }

  return "";
}

function isPaidSubscriptionActive(businessData: DocumentData | null) {
  const business = asRecord(businessData);
  const billing = asRecord(business.billing);
  const plan = asRecord(billing.plan || business.plan);

  const records = [plan, billing, business];

  const state = firstString(records, ["state", "status"]).toLowerCase();

  const planLabel = firstString(records, [
    "planKey",
    "key",
    "tier",
    "name",
    "planName",
  ]).toLowerCase();

  const hasStripeSubscription = Boolean(
    firstString(records, [
      "stripeSubscriptionId",
      "subscriptionId",
      "stripePriceId",
      "priceId",
    ])
  );

  const isFreeOrTrial =
    planLabel.includes("free") ||
    planLabel.includes("trial") ||
    planLabel === "";

  const isKnownPaidPlan =
    planLabel.includes("starter") ||
    planLabel.includes("growth") ||
    planLabel.includes("agency") ||
    planLabel.includes("custom") ||
    planLabel.includes("pro");

  if (hasStripeSubscription && !isFreeOrTrial) return true;

  if (
    (state === "active" || state === "trialing") &&
    isKnownPaidPlan &&
    !isFreeOrTrial
  ) {
    return true;
  }

  return false;
}

function buildBillingStateFromBusiness(
  businessData: DocumentData | null
): CurrentBillingState {
  const business = asRecord(businessData);
  const billing = asRecord(business.billing);
  const plan = asRecord(billing.plan || business.plan);
  const usage = asRecord(billing.usage || business.usage);

  const records = [plan, billing, business];

  const planKeyRaw = firstString(records, ["planKey", "key", "tier", "id"]);
  const planNameRaw =
    firstString(records, ["planName", "name"]) || planKeyRaw || "Free trial";

  const planKey = normalizePlanKey(planKeyRaw || planNameRaw);
  const status = firstString(records, ["state", "status"]);
  const statusLabel = status
    ? status.charAt(0).toUpperCase() + status.slice(1).replace(/_/g, " ")
    : "Free trial";

  const billingCycle = firstString(records, [
    "billingCycle",
    "cycle",
    "interval",
  ]);

  const monthlyUsd = firstNumber(records, [
    "monthlyUsd",
    "monthlyPrice",
    "priceMonthly",
    "price",
  ]);

  const yearlyMonthlyUsd = firstNumber(records, [
    "yearlyMonthlyUsd",
    "yearlyMonthlyPrice",
    "annualMonthlyUsd",
  ]);

  const eventsUsed =
    firstNumber([usage, billing, business], [
      "eventsUsed",
      "monthlyEventsUsed",
      "trackedEventsThisPeriod",
      "trackedVisitorsUsed",
      "usedEvents",
      "currentUsage",
      "events",
      "pageviews",
      "visitors",
    ]) ?? 0;

  const eventLimit = firstNumber(records, [
    "monthlyTrackingLimit",
    "trackedVisitorLimitPerMonth",
    "monthlyEvents",
    "monthlyEventLimit",
    "eventLimit",
    "monthlyCreditsPerMonth",
    "monthlyCredits",
  ]);

  const cancelAtPeriodEnd = firstBoolean(records, ["cancelAtPeriodEnd"]);

  return {
    loading: false,
    planKey,
    planName: planNameRaw,
    statusLabel,
    status,
    billingCycle,
    monthlyUsd,
    yearlyMonthlyUsd,
    eventsUsed,
    eventLimit,
    periodLine: isPaidSubscriptionActive(businessData)
      ? "Your subscription is active."
      : "Choose a plan to keep watching returning leads.",
    projectLabel: "Current project",
    cancelAtPeriodEnd,
  };
}

function shouldOpenUpgradeFromUrl(search: string) {
  if (!search) return false;

  const params = new URLSearchParams(search);

  const explicit =
    params.get("upgrade") === "1" ||
    params.get("upgrade") === "true" ||
    params.get("openUpgrade") === "1" ||
    params.get("openUpgrade") === "true" ||
    params.get("showUpgrade") === "1" ||
    params.get("showUpgrade") === "true" ||
    params.get("billing") === "upgrade";

  if (explicit) return true;

  const source = cleanString(
    params.get("from") ||
      params.get("source") ||
      params.get("utm_source") ||
      params.get("notificationSource")
  ).toLowerCase();

  const hasNotificationId = Boolean(
    params.get("notificationId") ||
      params.get("alertId") ||
      params.get("banticoNotification") ||
      params.get("leadAlertId")
  );

  const cameFromNotification =
    source.includes("slack") ||
    source.includes("email") ||
    source.includes("mail");

  return cameFromNotification && hasNotificationId;
}

function BanticoGlobalScopeBridge() {
  const {
    ownerUidForReads,
    workspaceId,
    businessId,
    projectIdForReads,
    projectId,
    isReady,
  } = useBanticoScope();

  useEffect(() => {
    if (!isReady) return;

    const activeProjectId = projectIdForReads || projectId;
    if (!activeProjectId) return;

    try {
      window.localStorage.setItem("ownerUid", ownerUidForReads || "");
      window.localStorage.setItem("ownerUidForReads", ownerUidForReads || "");

      if (workspaceId) {
        window.localStorage.setItem("workspaceId", workspaceId);
        window.localStorage.setItem("selectedWorkspaceId", workspaceId);
        window.localStorage.setItem("bantico:selectedWorkspaceId", workspaceId);
        window.localStorage.setItem("bantico:workspaceId", workspaceId);
      }

      if (businessId) {
        window.localStorage.setItem("businessId", businessId);
      }

      window.localStorage.setItem("projectId", activeProjectId);
      window.localStorage.setItem("projectIdForReads", activeProjectId);
      window.localStorage.setItem("selectedProjectId", activeProjectId);
      window.localStorage.setItem("currentProjectId", activeProjectId);
      window.localStorage.setItem("activeProjectId", activeProjectId);
      window.localStorage.setItem("bantico:selectedProjectId", activeProjectId);

      if (workspaceId) {
        window.localStorage.setItem(
          `bantico:${workspaceId}:selectedProjectId`,
          activeProjectId
        );
      }

      if (ownerUidForReads) {
        window.localStorage.setItem(
          `bantico:${ownerUidForReads}:selectedProjectId`,
          activeProjectId
        );
      }
    } catch {}

    window.dispatchEvent(
      new CustomEvent("bantico:global-scope-ready", {
        detail: {
          ownerUidForReads,
          workspaceId,
          businessId,
          projectId: activeProjectId,
          projectIdForReads: activeProjectId,
        },
      })
    );
  }, [
    ownerUidForReads,
    workspaceId,
    businessId,
    projectIdForReads,
    projectId,
    isReady,
  ]);

  useEffect(() => {
    function markProjectSwitching() {
      window.__banticoLastProjectSwitchAt = Date.now();
    }

    window.addEventListener("bantico:project-changed", markProjectSwitching);
    window.addEventListener(
      "bantico:selected-project-change",
      markProjectSwitching
    );
    window.addEventListener(
      "bantico:selectedProjectChanged",
      markProjectSwitching
    );

    return () => {
      window.removeEventListener("bantico:project-changed", markProjectSwitching);
      window.removeEventListener(
        "bantico:selected-project-change",
        markProjectSwitching
      );
      window.removeEventListener(
        "bantico:selectedProjectChanged",
        markProjectSwitching
      );
    };
  }, []);

  return null;
}

function BanticoNotificationUpgradeGate({
  pathname,
}: {
  pathname: string | null;
}) {
  const {
    ownerUidForReads,
    businessId,
    projectIdForReads,
    projectId,
    isReady,
  } = useBanticoScope();

  const processedPromptIdsRef = useRef<Set<string>>(new Set());

  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [businessData, setBusinessData] = useState<DocumentData | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [pendingUpgradeTrigger, setPendingUpgradeTrigger] = useState(false);
  const [latestUpgradePromptId, setLatestUpgradePromptId] = useState<
    string | null
  >(null);

  const resolvedOwnerUidForReads = useMemo(() => {
    return cleanString(ownerUidForReads || businessId || currentUser?.uid || "");
  }, [businessId, currentUser?.uid, ownerUidForReads]);

  const resolvedProjectId = useMemo(() => {
    return (
      cleanString(projectIdForReads || projectId) ||
      getStoredProjectId(resolvedOwnerUidForReads)
    );
  }, [projectIdForReads, projectId, resolvedOwnerUidForReads]);

  const currentBilling = useMemo(() => {
    if (billingLoading) return DEFAULT_BILLING_STATE;
    return buildBillingStateFromBusiness(businessData);
  }, [billingLoading, businessData]);

  const hasActivePaidSubscription = useMemo(() => {
    return isPaidSubscriptionActive(businessData);
  }, [businessData]);

  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      setCurrentUser(user);
    });

    return () => unsubscribeAuth();
  }, []);

  useEffect(() => {
    if (!currentUser?.uid || !resolvedOwnerUidForReads) {
      setBusinessData(null);
      setBillingLoading(false);
      return;
    }

    setBillingLoading(true);

    const businessRef = doc(db, "businesses", resolvedOwnerUidForReads);

    return onSnapshot(
      businessRef,
      (snapshot) => {
        setBusinessData(snapshot.exists() ? snapshot.data() : null);
        setBillingLoading(false);
      },
      (error) => {
        console.error("Failed to load billing gate data:", error);
        setBusinessData(null);
        setBillingLoading(false);
      }
    );
  }, [currentUser?.uid, resolvedOwnerUidForReads]);

  useEffect(() => {
    if (!currentUser?.uid || !resolvedOwnerUidForReads) {
      setLatestUpgradePromptId(null);
      return;
    }

    const promptsRef = collection(
      db,
      "businesses",
      resolvedOwnerUidForReads,
      "UpgradePrompts"
    );

    const pendingPromptsQuery = query(
      promptsRef,
      where("status", "==", "pending"),
      limit(10)
    );

    return onSnapshot(
      pendingPromptsQuery,
      (snapshot) => {
        const prompts = snapshot.docs
          .map((promptDoc) => {
            const data = promptDoc.data();

            return {
              id: promptDoc.id,
              createdAtMs: getMillis(data.createdAt),
              updatedAtMs: getMillis(data.updatedAt),
            };
          })
          .filter((prompt) => !processedPromptIdsRef.current.has(prompt.id))
          .sort((a, b) => {
            const bTime = b.createdAtMs || b.updatedAtMs;
            const aTime = a.createdAtMs || a.updatedAtMs;

            return bTime - aTime;
          });

        const newestPrompt = prompts[0];

        if (newestPrompt) {
          setLatestUpgradePromptId(newestPrompt.id);
        }
      },
      (error) => {
        console.error("Failed to listen for upgrade prompts:", error);
      }
    );
  }, [currentUser?.uid, resolvedOwnerUidForReads]);

  useEffect(() => {
    if (!latestUpgradePromptId) return;
    if (billingLoading) return;
    if (!resolvedOwnerUidForReads) return;
    if (processedPromptIdsRef.current.has(latestUpgradePromptId)) return;

    processedPromptIdsRef.current.add(latestUpgradePromptId);

    const promptRef = doc(
      db,
      "businesses",
      resolvedOwnerUidForReads,
      "UpgradePrompts",
      latestUpgradePromptId
    );

    if (hasActivePaidSubscription) {
      void setDoc(
        promptRef,
        {
          status: "ignored_paid_subscription",
          ignoredAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );

      setLatestUpgradePromptId(null);
      return;
    }

    setUpgradeOpen(true);

    void setDoc(
      promptRef,
      {
        status: "shown",
        shownAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    setLatestUpgradePromptId(null);
  }, [
    billingLoading,
    hasActivePaidSubscription,
    latestUpgradePromptId,
    resolvedOwnerUidForReads,
  ]);

  useEffect(() => {
    function requestUpgradeModal() {
      setPendingUpgradeTrigger(true);
    }

    window.addEventListener("bantico:open-upgrade-modal", requestUpgradeModal);
    window.addEventListener(
      "bantico:notification-upgrade-required",
      requestUpgradeModal
    );
    window.addEventListener(
      "bantico:open-billing-upgrade",
      requestUpgradeModal
    );

    return () => {
      window.removeEventListener(
        "bantico:open-upgrade-modal",
        requestUpgradeModal
      );
      window.removeEventListener(
        "bantico:notification-upgrade-required",
        requestUpgradeModal
      );
      window.removeEventListener(
        "bantico:open-billing-upgrade",
        requestUpgradeModal
      );
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;

    if (shouldOpenUpgradeFromUrl(window.location.search)) {
      setPendingUpgradeTrigger(true);
    }
  }, [pathname]);

  useEffect(() => {
    if (!pendingUpgradeTrigger) return;
    if (billingLoading) return;
    if (!isReady && !resolvedOwnerUidForReads) return;

    setPendingUpgradeTrigger(false);

    if (!hasActivePaidSubscription) {
      setUpgradeOpen(true);
    }
  }, [
    billingLoading,
    hasActivePaidSubscription,
    isReady,
    pendingUpgradeTrigger,
    resolvedOwnerUidForReads,
  ]);

  return (
    <BillingUpgradeModal
      open={upgradeOpen}
      currentBilling={currentBilling}
      resolvedProjectId={resolvedProjectId}
      resolvedOwnerUidForReads={resolvedOwnerUidForReads || null}
      onClose={() => setUpgradeOpen(false)}
      onSubscribed={() => {
        setUpgradeOpen(false);

        if (typeof window !== "undefined") {
          window.location.reload();
        }
      }}
    />
  );
}

function PlatformShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const mainRef = useRef<HTMLElement | null>(null);
  const previousPathnameRef = useRef<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState(250);

  useEffect(() => {
    const previousPathname = previousPathnameRef.current;
    previousPathnameRef.current = pathname;

    if (!pathname) return;

    const isInitialLoad = previousPathname === null;
    const routeActuallyChanged =
      previousPathname !== null && previousPathname !== pathname;

    if (!isInitialLoad && !routeActuallyChanged) return;

    const lastProjectSwitchAt = window.__banticoLastProjectSwitchAt || 0;
    const justSwitchedProject =
      Date.now() - lastProjectSwitchAt < PROJECT_SWITCH_SCROLL_LOCK_MS;

    if (justSwitchedProject) return;

    const resetScroll = () => {
      if (mainRef.current) {
        mainRef.current.scrollTo({
          top: 0,
          left: 0,
          behavior: "auto",
        });
      }

      const customScrollTargets = document.querySelectorAll(
        "[data-platform-scroll], [data-dashboard-scroll], [data-page-scroll], [data-scroll-container]"
      );

      customScrollTargets.forEach((node) => {
        const element = node as HTMLElement;
        element.scrollTop = 0;
        element.scrollLeft = 0;
      });
    };

    resetScroll();

    const frame = window.requestAnimationFrame(resetScroll);
    const timeout = window.setTimeout(resetScroll, 80);

    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(timeout);
    };
  }, [pathname]);

  useEffect(() => {
    let resizeObserver: ResizeObserver | null = null;
    let observedSidebar: HTMLElement | null = null;

    const updateSidebarWidth = () => {
      const sidebar = Array.from(
        document.querySelectorAll<HTMLElement>("aside"),
      ).find((element) => {
        const styles = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();

        return (
          styles.position === "fixed" &&
          rect.left <= 1 &&
          rect.width > 0
        );
      });

      if (!sidebar) {
        setSidebarWidth(0);
        return;
      }

      if (sidebar !== observedSidebar) {
        resizeObserver?.disconnect();
        observedSidebar = sidebar;

        resizeObserver = new ResizeObserver(() => {
          const nextWidth = Math.round(
            sidebar.getBoundingClientRect().width,
          );

          setSidebarWidth(nextWidth);
        });

        resizeObserver.observe(sidebar);
      }

      setSidebarWidth(
        Math.round(sidebar.getBoundingClientRect().width),
      );
    };

    updateSidebarWidth();

    const mutationObserver = new MutationObserver(
      updateSidebarWidth,
    );

    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
    });

    window.addEventListener("resize", updateSidebarWidth);

    return () => {
      resizeObserver?.disconnect();
      mutationObserver.disconnect();
      window.removeEventListener(
        "resize",
        updateSidebarWidth,
      );
    };
  }, []);

  return (
    <div className="bantico-square-shell h-screen min-h-0 overflow-hidden bg-white text-[#252525]">
      <style jsx global>{`
        html,
        body {
          background-color: #ffffff;
        }

        .bantico-square-shell,
        .bantico-square-shell *,
        .bantico-square-shell *::before,
        .bantico-square-shell *::after,
        [role="dialog"],
        [role="dialog"] *,
        [role="dialog"] *::before,
        [role="dialog"] *::after,
        [data-radix-popper-content-wrapper],
        [data-radix-popper-content-wrapper] *,
        [data-radix-popper-content-wrapper] *::before,
        [data-radix-popper-content-wrapper] *::after {
         
        }
      `}</style>

      <BanticoGlobalScopeBridge />
      <BanticoNotificationUpgradeGate pathname={pathname} />

      <BanticoSidebarShell />

      <main
        ref={mainRef}
        data-platform-scroll
        className={[
          "h-full min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-y-contain bg-white pt-[48px] md:pt-0",
          "transition-[margin-left] duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)]",
          "md:ml-[var(--bantico-sidebar-width)]",
        ].join(" ")}
        style={
          {
            WebkitOverflowScrolling: "touch",
            willChange: "margin-left",
            backgroundColor: "#ffffff",
            ["--bantico-sidebar-width" as string]: `${sidebarWidth}px`,
          } as React.CSSProperties
        }
      >
        {children}
      </main>
    </div>
  );
}

export default function PlatformLayoutClient({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PlatformChromeProvider>
      <BanticoScopeProvider>
        <BanticoBillingProvider>
          <PlatformShell>{children}</PlatformShell>
        </BanticoBillingProvider>
      </BanticoScopeProvider>
    </PlatformChromeProvider>
  );
}