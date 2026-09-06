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

  // Daily AI-credit usage for the Visitors-style usage chart.
  // Recommended key format: YYYY-MM-DD -> credits used that day.
  aiCreditUsageByDay?: Record<string, number>;
  aiCreditsDailyUsage?: Record<string, number>;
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
    key: "flow_discovery",
    label: "Flow discovery",
    usageType: "Reddit search",
    barColor: "#918DF6",
    aliases: [
      "flow_discovery",
      "reddit_discovery",
      "discover_search",
      "discover",
      "discover_searches",
    ],
  },
  {
    key: "lead_analysis",
    label: "Lead analysis",
    usageType: "Intent analysis",
    barColor: "#2C78FC",
    aliases: [
      "lead_analysis",
      "intent_analysis",
      "opportunity_analysis",
      "opportunity",
      "tracked_result_analysis",
      "tracked_search_analysis",
    ],
  },
  {
    key: "outreach_generation",
    label: "Outreach generation",
    usageType: "Generation",
    barColor: "#33C758",
    aliases: [
      "outreach_generation",
      "outreach_draft",
      "reddit_reply",
      "reply_generation",
      "ai_reply",
      "ai_reply_draft",
    ],
  },
  {
    key: "reply_analysis",
    label: "Reply analysis",
    usageType: "AI analysis",
    barColor: "#FFA600",
    aliases: [
      "reply_analysis",
      "response_analysis",
      "conversation_analysis",
    ],
  },
] as const;

function normalizeCreditCount(value: unknown) {
  return Math.max(0, Number(value) || 0);
}


type DailyCreditPoint = {
  date: Date;
  key: string;
  label: string;
  credits: number;
};

function toDateKey(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function buildDailyCreditSeries(
  source: Record<string, number>,
  periodEnd: Date | null,
  numberOfDays = 15,
): DailyCreditPoint[] {
  const end = periodEnd
    ? new Date(periodEnd)
    : new Date();

  // Treat the period-end date as the final day shown, matching the
  // Visitors billing chart's compact billing-cycle presentation.
  end.setHours(12, 0, 0, 0);

  return Array.from({ length: numberOfDays }, (_, index) => {
    const date = new Date(end);
    date.setDate(
      end.getDate() - (numberOfDays - 1 - index),
    );

    const key = toDateKey(date);

    return {
      date,
      key,
      label: new Intl.DateTimeFormat("en-US", {
        month: "short",
        day: "numeric",
      }).format(date),
      credits: Math.max(
        0,
        Number(source[key] || 0) || 0,
      ),
    };
  });
}

function UsageChart({
  points,
}: {
  points: DailyCreditPoint[];
}) {
  const maxValue = Math.max(
    1,
    ...points.map((point) => point.credits),
  );

  const hasUsage = points.some(
    (point) => point.credits > 0,
  );

  return (
    <div className="w-full">
      <div className="relative h-[260px] w-full">
        <div className="absolute inset-x-0 bottom-7 top-0 flex items-end gap-[2px] border-b border-black/[0.07] px-1">
          {points.map((point) => {
            const height =
              point.credits > 0
                ? Math.max(
                    8,
                    (point.credits / maxValue) * 100,
                  )
                : 0;

            return (
              <div
                key={point.key}
                className="flex h-full min-w-0 flex-1 items-end justify-center"
                title={`${point.label}: ${formatNumber(
                  point.credits,
                )} AI credits`}
              >
                <div
                  className="w-full max-w-[28px] rounded-t-[1px] bg-[#2C78FC] transition-[height] duration-300"
                  style={{
                    height: `${height}%`,
                    opacity:
                      point.credits > 0 ? 1 : 0,
                  }}
                />
              </div>
            );
          })}
        </div>

        {!hasUsage ? (
          <div className="pointer-events-none absolute inset-x-0 top-[42%] text-center text-xs text-black/30">
            No daily usage recorded yet
          </div>
        ) : null}

        <div className="absolute inset-x-0 bottom-0 flex items-center justify-between px-1 text-xs text-black/35">
          <span>
            {points[0]?.label || "—"}
          </span>

          <span>
            {points[points.length - 1]?.label ||
              "—"}
          </span>
        </div>
      </div>
    </div>
  );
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

  const dailyUsageSource =
    billing.aiCreditUsageByDay ||
    billing.aiCreditsDailyUsage ||
    {};

  const dailyCreditSeries = useMemo(
    () =>
      buildDailyCreditSeries(
        dailyUsageSource,
        resetDate,
      ),
    [
      dailyUsageSource,
      resetDate,
    ],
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
    <main className="min-h-screen w-full bg-[#fff] text-[#18181b]">
      <div className="w-full pt-20">
        <div className="flex w-full flex-col items-center justify-center gap-1 px-5">
          <h1 className="text-2xl font-medium tracking-tight text-[#18181b]">
            AI credits
          </h1>

          <p className="max-w-sm text-center text-sm text-black/45">
            Manage your AI credit usage
          </p>
        </div>

        <div className="mx-auto w-full max-w-[520px] px-5 pb-32 pt-12">
          {loading ? (
            <div className="text-center text-sm text-black/45">
              Loading AI credit usage…
            </div>
          ) : error ? (
            <div className="rounded-2xl bg-white px-4 py-4 text-sm text-[#9A4F46] shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
              {error}
            </div>
          ) : (
            <div className="flex w-full flex-col gap-6">
              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex items-start gap-2 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Plan
                  </h2>

                  <span className="inline-flex h-[18px] items-center justify-center rounded bg-black/[0.04] px-1.5 text-xs font-medium text-black/45">
                    {planName}
                  </span>
                </div>

                <div className="flex flex-col gap-2 px-4 pb-4">
                  <div className="flex items-center justify-between gap-4">
                    <h3 className="text-sm font-medium text-black/80">
                      AI credits
                    </h3>

                    <span className="text-sm font-medium text-black/80">
                      {hasCreditAllowance
                        ? formatNumber(creditsUsed + creditsReserved)
                        : "—"}
                      <span className="font-normal text-black/40">
                        {" "}
                        /{" "}
                        {hasCreditAllowance
                          ? formatNumber(creditLimit)
                          : "—"}
                      </span>
                    </span>
                  </div>

                  <div
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(usagePercent)}
                    className="relative h-2 w-full overflow-hidden rounded-full bg-[#f0f0f0]"
                  >
                    <div
                      className="h-full rounded-full bg-[#918DF6] transition-[width] duration-300"
                      style={{
                        width: `${usagePercent}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="flex min-h-12 items-center justify-between gap-4 border-t border-black/[0.06] px-4 py-2">
                  <p className="text-xs text-black/40">
                    {hasCreditAllowance
                      ? `Resets ${formatResetDate(resetDate)}`
                      : interval
                        ? `${interval} billing`
                        : "AI credit allowance is not configured"}
                  </p>

                  <a
                    href="/settings/billing"
                    className="inline-flex h-8 shrink-0 items-center justify-center rounded-full bg-black px-3 text-sm font-medium text-white shadow-[0_1px_1px_rgba(0,0,0,0.08),0_0_0_1px_rgba(0,0,0,0.05)] transition hover:bg-black/80 active:scale-[0.99]"
                  >
                    Manage billing
                  </a>
                </div>
              </section>

              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Usage
                  </h2>

                  <p className="text-sm text-black/45">
                    A breakdown of your AI credit usage over your billing cycle.
                  </p>
                </div>

                <div className="px-4 pb-4">
                  <UsageChart
                    points={dailyCreditSeries}
                  />

                  <div className="mt-3 flex flex-col">
                    <div className="flex h-9 items-center justify-between rounded-md bg-black/[0.045] px-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full bg-[#2C78FC]" />

                        <span className="text-sm font-medium text-black/80">
                          AI credits
                        </span>
                      </div>

                      <span className="text-sm text-black/70">
                        {formatNumber(creditsUsed)}
                      </span>
                    </div>

                    <div className="flex h-9 items-center justify-between px-3">
                      <div className="flex items-center gap-2">
                        <span className="h-2 w-2 rounded-full border border-black/20 bg-transparent" />

                        <span className="text-sm font-medium text-black/80">
                          Total
                        </span>
                      </div>

                      <span className="text-sm text-black/70">
                        {formatNumber(creditsUsed)}
                      </span>
                    </div>
                  </div>
                </div>
              </section>

              <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                <div className="flex flex-col gap-1.5 px-4 py-4">
                  <h2 className="text-[15px] font-medium leading-none text-black/85">
                    Credit breakdown
                  </h2>

                  <p className="text-sm text-black/45">
                    See which AI actions are using your credits.
                  </p>
                </div>

                <div className="border-t border-black/[0.06]">
                  {visibleFeatureUsage.length > 0 ? (
                    visibleFeatureUsage.map((item, index) => (
                      <div
                        key={item.key}
                        className={[
                          "flex min-h-12 items-center justify-between gap-4 px-4 py-2.5",
                          index !== visibleFeatureUsage.length - 1
                            ? "border-b border-black/[0.06]"
                            : "",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden="true"
                            className="h-2 w-2 shrink-0 rounded-full"
                            style={{
                              backgroundColor: item.barColor,
                            }}
                          />

                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-black/80">
                              {item.label}
                            </div>

                            <div className="truncate text-xs text-black/40">
                              {item.usageType}
                            </div>
                          </div>
                        </div>

                        <span className="shrink-0 text-sm font-medium text-black/70">
                          {formatNumber(item.credits)}
                        </span>
                      </div>
                    ))
                  ) : (
                    <div className="px-4 py-4 text-sm text-black/40">
                      No AI credit usage yet.
                    </div>
                  )}
                </div>

                <div className="flex min-h-12 items-center justify-between border-t border-black/[0.06] px-4 py-2">
                  <span className="text-sm font-medium text-black/75">
                    Total
                  </span>

                  <span className="text-sm font-medium text-black/75">
                    {formatNumber(creditsUsed)}
                  </span>
                </div>
              </section>

              {hasCreditAllowance ? (
                <section className="w-full overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06),0_0_0_1px_rgba(0,0,0,0.03)]">
                  <div className="flex flex-col gap-1.5 px-4 py-4">
                    <h2 className="text-[15px] font-medium leading-none text-black/85">
                      Remaining
                    </h2>

                    <p className="text-sm text-black/45">
                      Credits still available in your current billing cycle.
                    </p>
                  </div>

                  <div className="flex items-end justify-between gap-4 border-t border-black/[0.06] px-4 py-4">
                    <div>
                      <div className="text-[28px] font-medium leading-none tracking-[-0.02em] text-black/85">
                        {formatNumber(creditsRemaining)}
                      </div>

                      <div className="mt-1.5 text-xs text-black/40">
                        AI credits remaining
                      </div>
                    </div>

                    {creditsReserved > 0 ? (
                      <div className="text-right text-xs text-black/40">
                        {formatNumber(creditsReserved)} reserved
                      </div>
                    ) : null}
                  </div>
                </section>
              ) : null}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
