"use client";

import { useEffect, useMemo, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  collection,
  collectionGroup,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  where,
  type DocumentData,
} from "firebase/firestore";
import { CreditCard, Info } from "lucide-react";

import { auth, db } from "@/lib/firebaseClient";

type BanticoWorkspaceContext = {
  organisationId: string;
  workspaceId: string;
};

type WorkspaceBilling = {
  plan?: string;
  interval?: string;
  status?: string;
  currentPeriodEnd?: unknown;
  aiCreditsLimit?: number;
  aiCreditsUsed?: number;
  aiCreditsReserved?: number;
  aiCreditPeriodEnd?: unknown;
  aiCreditsPeriodEnd?: unknown;
  aiCreditUsageByFeature?: Record<string, number>;
  aiCreditsByFeature?: Record<string, number>;
};

type WorkspaceDocument = DocumentData & {
  billing?: WorkspaceBilling;
};

const ORGANISATION_ID_KEY = "bantico.signup.organisationId";
const WORKSPACE_ID_KEY = "bantico.signup.workspaceId";
const SIGNUP_STORAGE_KEY = "bantico_signup_draft";

function cleanWorkspaceValue(value: unknown) {
  return String(value ?? "").trim();
}

function persistWorkspaceContext(context: BanticoWorkspaceContext) {
  if (typeof window === "undefined") return;

  try {
    window.sessionStorage.setItem(
      ORGANISATION_ID_KEY,
      context.organisationId,
    );
    window.sessionStorage.setItem(
      WORKSPACE_ID_KEY,
      context.workspaceId,
    );
    window.localStorage.setItem(
      "banticoOrganisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "organisationId",
      context.organisationId,
    );
    window.localStorage.setItem(
      "bantico:selectedWorkspaceId",
      context.workspaceId,
    );
    window.localStorage.setItem(
      "workspaceId",
      context.workspaceId,
    );
  } catch {
    // Browser storage must never block Settings.
  }
}

function readStoredWorkspaceContext(): BanticoWorkspaceContext {
  if (typeof window === "undefined") {
    return {
      organisationId: "",
      workspaceId: "",
    };
  }

  let organisationId = "";
  let workspaceId = "";

  try {
    organisationId =
      window.sessionStorage.getItem(ORGANISATION_ID_KEY)?.trim() ||
      window.localStorage.getItem("banticoOrganisationId")?.trim() ||
      window.localStorage.getItem("organisationId")?.trim() ||
      "";

    workspaceId =
      window.sessionStorage.getItem(WORKSPACE_ID_KEY)?.trim() ||
      window.localStorage.getItem("bantico:selectedWorkspaceId")?.trim() ||
      window.localStorage.getItem("workspaceId")?.trim() ||
      "";

    if (!organisationId || !workspaceId) {
      const rawDraft =
        window.sessionStorage.getItem(SIGNUP_STORAGE_KEY);

      if (rawDraft) {
        const draft = JSON.parse(rawDraft) as {
          organisationId?: unknown;
          workspaceId?: unknown;
        };

        organisationId =
          organisationId ||
          cleanWorkspaceValue(draft.organisationId);

        workspaceId =
          workspaceId ||
          cleanWorkspaceValue(draft.workspaceId);
      }
    }
  } catch {
    // Ignore malformed browser storage.
  }

  return {
    organisationId,
    workspaceId,
  };
}

async function resolveWorkspaceContext(
  user: User,
): Promise<BanticoWorkspaceContext> {
  const params =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;

  const urlOrganisationId =
    params?.get("organisationId")?.trim() ||
    params?.get("organizationId")?.trim() ||
    "";

  const urlWorkspaceId =
    params?.get("workspaceId")?.trim() ||
    params?.get("workspaceIdForReads")?.trim() ||
    params?.get("workSpaceId")?.trim() ||
    "";

  if (urlOrganisationId && urlWorkspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        urlOrganisationId,
        "WorkSpace",
        urlWorkspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) {
      const context = {
        organisationId: urlOrganisationId,
        workspaceId: urlWorkspaceId,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  const stored = readStoredWorkspaceContext();

  if (stored.organisationId && stored.workspaceId) {
    const workspaceSnapshot = await getDoc(
      doc(
        db,
        "Organisation",
        stored.organisationId,
        "WorkSpace",
        stored.workspaceId,
      ),
    );

    if (workspaceSnapshot.exists()) {
      persistWorkspaceContext(stored);
      return stored;
    }
  }

  const ownedOrganisations = await getDocs(
    query(
      collection(db, "Organisation"),
      where("ownerUid", "==", user.uid),
      limit(10),
    ),
  );

  for (const organisationDocument of ownedOrganisations.docs) {
    const organisationId = organisationDocument.id;
    const organisationData =
      organisationDocument.data() as Record<string, unknown>;

    const currentWorkspaceId = cleanWorkspaceValue(
      organisationData.currentWorkspaceId,
    );

    if (currentWorkspaceId) {
      const workspaceSnapshot = await getDoc(
        doc(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
          currentWorkspaceId,
        ),
      );

      if (workspaceSnapshot.exists()) {
        const context = {
          organisationId,
          workspaceId: currentWorkspaceId,
        };

        persistWorkspaceContext(context);
        return context;
      }
    }

    const workspaces = await getDocs(
      query(
        collection(
          db,
          "Organisation",
          organisationId,
          "WorkSpace",
        ),
        limit(10),
      ),
    );

    if (!workspaces.empty) {
      const context = {
        organisationId,
        workspaceId: workspaces.docs[0].id,
      };

      persistWorkspaceContext(context);
      return context;
    }
  }

  const memberMatches = await getDocs(
    query(
      collectionGroup(db, "People"),
      where("uid", "==", user.uid),
      limit(20),
    ),
  );

  for (const memberDocument of memberMatches.docs) {
    const data =
      memberDocument.data() as Record<string, unknown>;

    const status =
      cleanWorkspaceValue(data.status).toLowerCase();

    if (
      status === "inactive" ||
      status === "disabled" ||
      status === "removed"
    ) {
      continue;
    }

    const organisationId =
      cleanWorkspaceValue(data.organisationId) ||
      cleanWorkspaceValue(data.organizationId);

    const workspaceId =
      cleanWorkspaceValue(data.workspaceId) ||
      cleanWorkspaceValue(data.workSpaceId);

    if (!organisationId || !workspaceId) continue;

    const context = {
      organisationId,
      workspaceId,
    };

    persistWorkspaceContext(context);
    return context;
  }

  throw new Error(
    "Your Bantico Organisation / WorkSpace could not be resolved.",
  );
}

function timestampToDate(value: unknown): Date | null {
  if (!value) return null;

  if (value instanceof Date) return value;

  if (typeof value === "number") {
    const milliseconds =
      value < 10_000_000_000
        ? value * 1000
        : value;

    const date = new Date(milliseconds);

    return Number.isNaN(date.getTime())
      ? null
      : date;
  }

  if (typeof value === "string") {
    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? null
      : date;
  }

  if (typeof value === "object") {
    const timestamp = value as {
      seconds?: number;
      _seconds?: number;
      toDate?: () => Date;
    };

    if (typeof timestamp.toDate === "function") {
      try {
        return timestamp.toDate();
      } catch {
        // Continue through fallbacks.
      }
    }

    const seconds =
      timestamp.seconds ??
      timestamp._seconds;

    if (typeof seconds === "number") {
      return new Date(seconds * 1000);
    }
  }

  return null;
}

function formatPlanName(plan: string) {
  const normalized = plan.trim().toLowerCase();

  if (
    normalized === "individual" ||
    normalized === "founding"
  ) {
    return "Founding Plan";
  }

  if (normalized === "team") return "Team";
  if (normalized === "business") return "Business";
  if (!normalized) return "Bantico";

  return normalized
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(
      (part) =>
        part.charAt(0).toUpperCase() +
        part.slice(1),
    )
    .join(" ");
}

function formatInterval(interval: string) {
  const normalized = interval.trim().toLowerCase();

  if (
    normalized === "month" ||
    normalized === "monthly"
  ) {
    return "Monthly";
  }

  if (
    normalized === "year" ||
    normalized === "yearly" ||
    normalized === "annual"
  ) {
    return "Yearly";
  }

  return normalized
    ? normalized.charAt(0).toUpperCase() +
        normalized.slice(1)
    : "";
}

function formatNumber(value: number) {
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits: 0,
  }).format(value);
}

function formatResetDate(date: Date | null) {
  if (!date) return "—";

  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

const CREDIT_FEATURES = [
  {
    key: "discover_search",
    label: "Discover searches",
    usageType: "AI analysis",
    barColor: "#7C6CF6",
    aliases: [
      "discover_search",
      "discover",
      "discover_searches",
    ],
  },
  {
    key: "opportunity_analysis",
    label: "Opportunity analysis",
    usageType: "Match analysis",
    barColor: "#EE74B7",
    aliases: [
      "opportunity_analysis",
      "opportunity",
      "tracked_result_analysis",
      "tracked_search_analysis",
    ],
  },
  {
    key: "relationship_enrichment",
    label: "Relationship enrichment",
    usageType: "Enrichment",
    barColor: "#F47B72",
    aliases: [
      "relationship_enrichment",
      "relationship_analysis",
      "profile_enrichment",
      "profile_analysis",
    ],
  },
  {
    key: "watchlist_analysis",
    label: "Watchlist analysis",
    usageType: "Refresh analysis",
    barColor: "#F5B84B",
    aliases: [
      "watchlist_analysis",
      "watchlist",
    ],
  },
  {
    key: "reddit_reply",
    label: "Reddit reply drafts",
    usageType: "Generation",
    barColor: "#55CDB8",
    aliases: [
      "reddit_reply",
      "reply_generation",
      "ai_reply",
      "ai_reply_draft",
    ],
  },
  {
    key: "task_automation",
    label: "Task automation",
    usageType: "Task analysis",
    barColor: "#4EA5E8",
    aliases: [
      "task_automation",
      "task_suggestion",
      "task_analysis",
    ],
  },
] as const;

function normalizeCreditCount(value: unknown) {
  return Math.max(0, Number(value) || 0);
}

export default function CreditUsageSettingsPage() {
  const [
    workspaceContext,
    setWorkspaceContext,
  ] =
    useState<BanticoWorkspaceContext | null>(
      null,
    );

  const [
    workspace,
    setWorkspace,
  ] =
    useState<WorkspaceDocument | null>(
      null,
    );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    const unsubscribe =
      onAuthStateChanged(
        auth,
        async (user) => {
          if (cancelled) return;

          setWorkspaceContext(null);
          setWorkspace(null);
          setLoading(true);
          setError("");

          if (!user) {
            setLoading(false);
            setError(
              "Sign in to view credit usage.",
            );
            return;
          }

          try {
            const context =
              await resolveWorkspaceContext(
                user,
              );

            if (cancelled) return;

            setWorkspaceContext(
              context,
            );
          } catch (
            workspaceError
          ) {
            if (cancelled) return;

            console.error(
              "Credit usage workspace could not be resolved:",
              workspaceError,
            );

            setError(
              workspaceError instanceof Error
                ? workspaceError.message
                : "Your Bantico workspace could not be loaded.",
            );

            setLoading(false);
          }
        },
      );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!workspaceContext) return;

    const workspaceRef = doc(
      db,
      "Organisation",
      workspaceContext.organisationId,
      "WorkSpace",
      workspaceContext.workspaceId,
    );

    return onSnapshot(
      workspaceRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setWorkspace(null);
          setLoading(false);
          setError(
            "This workspace no longer exists.",
          );
          return;
        }

        setWorkspace(
          snapshot.data() as WorkspaceDocument,
        );

        setLoading(false);
        setError("");
      },
      (snapshotError) => {
        console.error(
          "Credit usage could not be loaded:",
          snapshotError,
        );

        setWorkspace(null);
        setLoading(false);
        setError(
          "Credit usage could not be loaded.",
        );
      },
    );
  }, [
    workspaceContext?.organisationId,
    workspaceContext?.workspaceId,
  ]);

  const billing = workspace?.billing || {};

  const creditLimit = Math.max(
    0,
    Number(billing.aiCreditsLimit || 0) || 0,
  );

  const creditsUsed = Math.max(
    0,
    Number(billing.aiCreditsUsed || 0) || 0,
  );

  const creditsReserved = Math.max(
    0,
    Number(
      billing.aiCreditsReserved || 0,
    ) || 0,
  );

  const creditsRemaining = Math.max(
    0,
    creditLimit -
      creditsUsed -
      creditsReserved,
  );

  const usagePercent =
    creditLimit > 0
      ? Math.min(
          100,
          Math.max(
            0,
            ((creditsUsed +
              creditsReserved) /
              creditLimit) *
              100,
          ),
        )
      : 0;

  const resetDate = useMemo(
    () =>
      timestampToDate(
        billing.aiCreditPeriodEnd ||
          billing.aiCreditsPeriodEnd ||
          billing.currentPeriodEnd,
      ),
    [
      billing.aiCreditPeriodEnd,
      billing.aiCreditsPeriodEnd,
      billing.currentPeriodEnd,
    ],
  );

  const planName = formatPlanName(
    billing.plan || "",
  );

  const interval = formatInterval(
    billing.interval || "",
  );

  const hasCreditAllowance =
    creditLimit > 0;

  const featureUsageSource =
    billing.aiCreditUsageByFeature ||
    billing.aiCreditsByFeature ||
    {};

  const featureUsage = CREDIT_FEATURES.map((feature) => ({
    key: feature.key,
    label: feature.label,
    usageType: feature.usageType,
    barColor: feature.barColor,
    credits: feature.aliases.reduce(
      (total, alias) =>
        total + normalizeCreditCount(featureUsageSource[alias]),
      0,
    ),
  }));

const knownFeatureKeys = new Set<string>(
  CREDIT_FEATURES.flatMap((feature) => [...feature.aliases]),
);

  const unknownFeatureUsage = Object.entries(featureUsageSource)
    .filter(([key]) => !knownFeatureKeys.has(key))
    .reduce(
      (total, [, value]) => total + normalizeCreditCount(value),
      0,
    );

  const recordedFeatureCredits =
    featureUsage.reduce(
      (total, item) => total + item.credits,
      0,
    ) + unknownFeatureUsage;

  const unclassifiedCredits = Math.max(
    0,
    creditsUsed - recordedFeatureCredits,
  );

  const visibleFeatureUsage = [
    ...featureUsage,
    ...(unknownFeatureUsage > 0
      ? [{
          key: "other_feature_usage",
          label: "Other AI usage",
          usageType: "AI usage",
          barColor: "#F5B84B",
          credits: unknownFeatureUsage,
        }]
      : []),
    ...(unclassifiedCredits > 0
      ? [{
          key: "unclassified_usage",
          label: "Earlier / unclassified usage",
          usageType: "Unclassified",
          barColor: "#98A2B3",
          credits: unclassifiedCredits,
        }]
      : []),
  ];

  // Keep the segmented bar saturated. Usage types are plain text with a
  // matching strong color dot, so there are no colored pill backgrounds.
  const usageBarGroups = [
    ...featureUsage.map((item) => ({
      key: item.key,
      credits: item.credits,
      color: item.barColor,
    })),
    ...(unknownFeatureUsage > 0
      ? [{
          key: "other_feature_usage",
          credits: unknownFeatureUsage,
          color: "#FFF5CC",
        }]
      : []),
    ...(unclassifiedCredits > 0
      ? [{
          key: "unclassified_usage",
          credits: unclassifiedCredits,
          color: "#EDF0F4",
        }]
      : []),
  ].filter((group) => group.credits > 0);

  const usageBarRecordedCredits = usageBarGroups.reduce(
    (total, group) => total + group.credits,
    0,
  );

  return (
    <main className="relative flex min-h-screen w-full flex-1 flex-col overflow-hidden bg-[#f6f6f6]">
      <div className="h-full overflow-y-auto">
        <div className="mx-auto flex w-full max-w-[850px] flex-col px-6 pb-[120px] pt-[72px]">
          <div className="flex h-full w-full max-w-[800px] flex-col">
            {loading ? (
              <div className="px-1.5 text-[13px] text-[#8A8A8A]">
                Loading credit usage…
              </div>
            ) : error ? (
              <div className="rounded-lg border border-[#F0D6D2] bg-[#FFF8F7] px-3 py-2 text-[12px] font-medium text-[#9A4F46]">
                {error}
              </div>
            ) : (
              <div className="flex w-full flex-col gap-8">
              <section>
                <div className="mb-5">
                  <h1 className="m-0 text-[16px] font-[600] leading-5 text-[#202020]">
                    Current plan
                  </h1>

                  <p className="m-0 mt-1 text-[13px] font-[425] leading-[18px] text-[#6F6F6F]">
                    Plan limits and billing details
                  </p>
                </div>

                <div className="flex min-h-[58px] items-center justify-between gap-4 rounded-[8px] border border-[#E8E8E8] bg-white/[0.44] px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-[13px] font-[600] leading-[18px] text-[#202020]">
                      {planName}
                    </div>

                    <div className="mt-0.5 text-[12px] font-[425] leading-4 text-[#5F5F5F]">
                      {hasCreditAllowance
                        ? `${formatNumber(
                            creditLimit,
                          )} AI credits / ${
                            interval === "Yearly"
                              ? "year"
                              : "month"
                          }`
                        : interval
                          ? `${interval} billing`
                          : "Bantico subscription"}
                    </div>
                  </div>

                  <a
                    href="/settings/billing"
                    className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-md border border-[#D7D7D7] bg-white px-3 text-[12px] font-[500] text-[#252525] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-colors hover:bg-[#F7F7F7]"
                  >
                    <CreditCard
                      className="h-[13px] w-[13px]"
                      strokeWidth={1.7}
                    />
                    Manage billing
                  </a>
                </div>
              </section>

              <section>
                <div className="mb-6">
                  <h2 className="m-0 text-[16px] font-[600] leading-5 text-[#202020]">
                    Usage
                  </h2>

                  <p className="m-0 mt-1 text-[13px] font-[425] leading-[18px] text-[#6F6F6F]">
                    Track how many AI credits you&apos;ve used
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2.1fr)_minmax(285px,1fr)]">
                  <div className="flex min-h-[145px] flex-col rounded-[10px] border border-[#DDDDDD] bg-white/[0.44] px-4 py-3.5">
                    <div className="flex items-center gap-1.5 text-[13px] font-[425] leading-[18px] text-[#4D4D4D]">
                      AI credits used
                      <span
                        title="AI credits are consumed by AI-powered actions in Bantico."
                        className="inline-flex"
                      >
                        <Info
                          className="h-[14px] w-[14px] text-[#5F5F5F]"
                          strokeWidth={1.7}
                        />
                      </span>
                    </div>

                    <div className="mt-1 flex items-baseline gap-1.5">
                      <span className="text-[27px] font-[600] leading-8 tracking-[-0.02em] text-[#171717]">
                        {hasCreditAllowance
                          ? formatNumber(creditsUsed)
                          : "—"}
                      </span>

                      <span className="text-[17px] font-[425] leading-6 text-[#5F5F5F]">
                        /{" "}
                        {hasCreditAllowance
                          ? formatNumber(creditLimit)
                          : "—"}
                      </span>
                    </div>

                    <div className="mt-auto">
                      <div className="h-[14px] w-full overflow-hidden rounded-[3px] bg-[#E7E7E7]">
                        <div
                          className="flex h-full gap-[3px] transition-[width] duration-300"
                          style={{
                            width: hasCreditAllowance
                              ? `${usagePercent}%`
                              : "0%",
                          }}
                        >
                          {usageBarGroups.map((group) => (
                            <div
                              key={group.key}
                              className="h-full min-w-[3px] first:rounded-l-[3px] last:rounded-r-[3px]"
                              style={{
                                backgroundColor: group.color,
                                flex:
                                  usageBarRecordedCredits > 0
                                    ? group.credits / usageBarRecordedCredits
                                    : 0,
                              }}
                            />
                          ))}
                        </div>
                      </div>

                      <div className="mt-2 text-[11px] font-[425] leading-4 text-[#777777]">
                        {hasCreditAllowance
                          ? `${Math.round(usagePercent)}% of allowance used`
                          : "No AI credit allowance"}
                      </div>
                    </div>
                  </div>

                  <div className="flex min-h-[145px] flex-col rounded-[10px] border border-[#DDDDDD] bg-white/[0.44] px-4 py-3.5">
                    <div className="flex items-center gap-1.5 text-[13px] font-[425] leading-[18px] text-[#4D4D4D]">
                      Credits remaining
                      <span
                        title="Credits available before your next allowance reset."
                        className="inline-flex"
                      >
                        <Info
                          className="h-[14px] w-[14px] text-[#5F5F5F]"
                          strokeWidth={1.7}
                        />
                      </span>
                    </div>

                    <div className="mt-auto text-[27px] font-[600] leading-8 tracking-[-0.02em] text-[#171717]">
                      {hasCreditAllowance
                        ? formatNumber(
                            creditsRemaining,
                          )
                        : "—"}
                    </div>

                    <div className="mt-1 text-[12px] font-[425] leading-4 text-[#777777]">
                      Resets{" "}
                      {formatResetDate(
                        resetDate,
                      )}
                    </div>
                  </div>
                </div>
              </section>

              <section>
                <div className="mb-6">
                  <h2 className="m-0 text-[16px] font-[600] leading-5 text-[#202020]">
                    Where credits are used
                  </h2>

                  <p className="m-0 mt-1 text-[13px] font-[425] leading-[18px] text-[#6F6F6F]">
                    See which Bantico features are using your AI credits
                  </p>
                </div>

                <div className="overflow-hidden rounded-[10px] border border-[#DDDDDD] bg-white/[0.44]">
                  <div className="grid min-h-[40px] grid-cols-[minmax(0,1fr)_180px_120px] items-center border-b border-[#E3E3E3] bg-transparent px-4 text-[12px] font-[425] text-[#858585]">
                    <div>Feature</div>
                    <div className="flex items-center gap-1.5">
                      Usage type
                      <span
                        title="The AI action that consumes credits for this feature."
                        className="inline-flex"
                      >
                        <Info
                          className="h-[13px] w-[13px] text-[#8B8B8B]"
                          strokeWidth={1.7}
                        />
                      </span>
                    </div>
                    <div className="text-right">
                      Credits used
                    </div>
                  </div>

                  {visibleFeatureUsage.map(
                    (item, index) => (
                      <div
                        key={item.key}
                        className={[
                          "grid min-h-[48px] grid-cols-[minmax(0,1fr)_180px_120px] items-center bg-transparent px-4",
                          index !== visibleFeatureUsage.length - 1
                            ? "border-b border-[#E8E8E8]"
                            : "",
                        ].join(" ")}
                      >
                        <div className="truncate pr-4 text-[13px] font-[425] leading-[18px] text-[#303030]">
                          {item.label}
                        </div>

                        <div className="min-w-0">
                          <span className="inline-flex max-w-full items-center gap-1.5 text-[11px] font-[500] leading-[14px] text-[#4D4D4D]">
                            <span
                              aria-hidden="true"
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{
                                backgroundColor: item.barColor,
                              }}
                            />
                            <span className="truncate">
                              {item.usageType}
                            </span>
                          </span>
                        </div>

                        <div className="text-right text-[13px] font-[500] leading-[18px] text-[#303030]">
                          {formatNumber(item.credits)}
                        </div>
                      </div>
                    ),
                  )}

                  <div className="grid min-h-[48px] grid-cols-[minmax(0,1fr)_180px_120px] items-center border-t border-[#E8E8E8] bg-transparent px-4">
                    <div className="text-[13px] font-[600] leading-[18px] text-[#202020]">
                      Total
                    </div>
                    <div />
                    <div className="text-right text-[13px] font-[600] leading-[18px] text-[#202020]">
                      {formatNumber(creditsUsed)}
                    </div>
                  </div>
                </div>

                {creditsReserved > 0 ? (
                  <div className="mt-2 text-[11px] font-[425] leading-4 text-[#888888]">
                    {formatNumber(
                      creditsReserved,
                    )}{" "}
                    credits are currently reserved for AI work in progress.
                  </div>
                ) : null}
              </section>
            </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
