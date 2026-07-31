// app/(platform)/components/TrialBanner.tsx

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  collection,
  doc,
  onSnapshot,
  type DocumentData,
} from "firebase/firestore";
import { onAuthStateChanged, type User } from "firebase/auth";

import { auth, db } from "@/lib/firebaseClient";

const FREE_LEAD_LIMIT = 100;

type TrialState = {
  loading: boolean;
  user: User | null;
  businessData: DocumentData | null;
};

type LeadUsageState = {
  loading: boolean;
  projectLeadsCount: number;
  campaignLeadsCount: number;
};

function safeNumber(value: unknown): number {
  const numberValue = Number(value);

  if (!Number.isFinite(numberValue) || numberValue < 0) {
    return 0;
  }

  return Math.floor(numberValue);
}

function sumMapValues(map: Map<string, number>) {
  let total = 0;

  map.forEach((value) => {
    total += safeNumber(value);
  });

  return total;
}

function isPaidOrActive(businessData: DocumentData | null) {
  const billing = businessData?.billing as
    | {
        plan?: {
          state?: string;
          status?: string;
          planKey?: string;
          key?: string;
          name?: string;
          stripeSubscriptionId?: string;
          stripePriceId?: string;
        };
        state?: string;
        status?: string;
        stripeSubscriptionId?: string;
        stripePriceId?: string;
      }
    | undefined;

  const plan = billing?.plan;

  const state = String(
    plan?.state || plan?.status || billing?.state || billing?.status || ""
  ).toLowerCase();

  const planName = String(
    plan?.planKey || plan?.key || plan?.name || ""
  ).toLowerCase();

  const hasStripeSubscription = Boolean(
    plan?.stripeSubscriptionId ||
      billing?.stripeSubscriptionId ||
      plan?.stripePriceId ||
      billing?.stripePriceId
  );

  const isFreeOrTrialPlan =
    planName.includes("trial") || planName.includes("free");

  if (hasStripeSubscription && !isFreeOrTrialPlan) {
    return true;
  }

  if ((state === "active" || state === "trialing") && !isFreeOrTrialPlan) {
    return true;
  }

  return false;
}

function getBusinessAggregateLeadsTracked(
  businessData: DocumentData | null
): number {
  if (!businessData) return 0;

  return Math.max(
    safeNumber(businessData.leadsTracked),
    safeNumber(businessData.usage?.leadsTracked),
    safeNumber(businessData.stats?.leadsTracked),
    safeNumber(businessData.usage?.leadCount),
    safeNumber(businessData.stats?.leadCount),
    safeNumber(businessData.usage?.leadsCount),
    safeNumber(businessData.stats?.leadsCount)
  );
}

function getCampaignLeadCount(campaignData: DocumentData): number {
  return Math.max(
    safeNumber(campaignData.leadsTracked),
    safeNumber(campaignData.leadsCount),
    safeNumber(campaignData.leadCount),
    safeNumber(campaignData.targetedLeads),
    safeNumber(campaignData.targetsCount),
    safeNumber(campaignData.importedLeadsCount),
    safeNumber(campaignData.uploadedLeadsCount),
    safeNumber(campaignData.expectedLeads),
    safeNumber(campaignData.currentLeads)
  );
}

function getLeadsTracked({
  businessData,
  leadUsage,
}: {
  businessData: DocumentData | null;
  leadUsage: LeadUsageState;
}): number {
  return Math.max(
    getBusinessAggregateLeadsTracked(businessData),
    leadUsage.projectLeadsCount,
    leadUsage.campaignLeadsCount
  );
}

function FreeBanner({ leadsTracked }: { leadsTracked: number }) {
  const remaining = Math.max(0, FREE_LEAD_LIMIT - leadsTracked);
  const leadLabel = remaining === 1 ? "lead" : "leads";

  return (
    <div className="top-level-banners px-2 pt-2">
      <div className="flex min-h-[44px] flex-row justify-between rounded-[13px] border border-[#A2ABC6] bg-[#C7D1F2] py-2 text-[#1f1b24]">
        <div className="flex min-h-7 w-full flex-row items-center">
          <div className="flex w-full items-center justify-between">
            <div className="ml-4 mr-4 cursor-default text-[14px] font-normal text-[#1f1b24]">
              You've tracked{" "}
              <span className="font-semibold">
                {leadsTracked} of {FREE_LEAD_LIMIT}
              </span>{" "}
              free{" "}
              <span className="underline decoration-[#1f1b24]/50 underline-offset-2">
                leads
              </span>
              .{" "}
              {remaining > 0
                ? `${remaining} ${leadLabel} remaining.`
                : "Upgrade to keep tracking."}
            </div>

            <div className="mr-4 hidden flex-row items-center gap-2 sm:flex">
              <Link
                href="/settings?section=billing#upgrade"
                className="mx-2 rounded-[8px] px-3 py-1.5 text-[13px] font-semibold text-[#1f1b24] underline underline-offset-2 transition hover:bg-black/[0.04] active:scale-[0.98]"
              >
                Join now and lock in $49/mo forever
              </Link>

              <Link
                href="/settings?section=billing"
                className="mr-2 rounded-full bg-[#1f1f1f] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.14)] transition hover:bg-black active:scale-[0.98]"
              >
                Upgrade now
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function LimitReachedBanner() {
  return (
    <div className="top-level-banners px-2 pt-2">
      <div className="flex min-h-[44px] flex-row justify-between rounded-[13px] border border-[#181925] bg-[#fff3f3] py-2 text-[#1f1b24]">
        <div className="flex min-h-7 w-full flex-row items-center">
          <div className="flex w-full items-center justify-between">
            <div className="ml-4 mr-4 cursor-default text-[14px] font-normal text-[#1f1b24]">
              <span className="font-semibold">
                You've used all {FREE_LEAD_LIMIT} free leads.
              </span>{" "}
              Your leads are waiting. Upgrade now to keep watching.
            </div>

            <div className="mr-4 hidden flex-row items-center gap-2 sm:flex">
              <Link
                href="/settings?section=billing"
                className="mr-2 rounded-full bg-[#1f1f1f] px-4 py-2 text-[13px] font-semibold text-white shadow-[0_1px_2px_rgba(0,0,0,0.14)] transition hover:bg-black active:scale-[0.98]"
              >
                Upgrade now
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function TrialBanner() {
  const [trialState, setTrialState] = useState<TrialState>({
    loading: true,
    user: null,
    businessData: null,
  });

  const [leadUsage, setLeadUsage] = useState<LeadUsageState>({
    loading: true,
    projectLeadsCount: 0,
    campaignLeadsCount: 0,
  });

  useEffect(() => {
    let unsubscribeBusiness: (() => void) | undefined;

    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (unsubscribeBusiness) {
        unsubscribeBusiness();
        unsubscribeBusiness = undefined;
      }

      if (!user) {
        setTrialState({ loading: false, user: null, businessData: null });
        setLeadUsage({
          loading: false,
          projectLeadsCount: 0,
          campaignLeadsCount: 0,
        });
        return;
      }

      setTrialState((current) => ({ ...current, loading: true, user }));

      const businessRef = doc(db, "businesses", user.uid);

      unsubscribeBusiness = onSnapshot(
        businessRef,
        (snapshot) => {
          setTrialState({
            loading: false,
            user,
            businessData: snapshot.exists() ? snapshot.data() : null,
          });
        },
        (error) => {
          console.error("Failed to load trial banner data:", error);
          setTrialState({ loading: false, user, businessData: null });
        }
      );
    });

    return () => {
      unsubscribeAuth();
      if (unsubscribeBusiness) unsubscribeBusiness();
    };
  }, []);

  useEffect(() => {
    const ownerUid = trialState.user?.uid;

    if (!ownerUid) {
      setLeadUsage({
        loading: false,
        projectLeadsCount: 0,
        campaignLeadsCount: 0,
      });
      return;
    }

    let childUnsubscribers: Array<() => void> = [];

    const clearChildListeners = () => {
      childUnsubscribers.forEach((unsubscribe) => unsubscribe());
      childUnsubscribers = [];
    };

    setLeadUsage({
      loading: true,
      projectLeadsCount: 0,
      campaignLeadsCount: 0,
    });

    const projectsRef = collection(db, "businesses", ownerUid, "Projects");

    const unsubscribeProjects = onSnapshot(
      projectsRef,
      (projectsSnapshot) => {
        clearChildListeners();

        const projectLeadCounts = new Map<string, number>();
        const campaignLeadCounts = new Map<string, number>();

        const emitLeadUsage = () => {
          setLeadUsage({
            loading: false,
            projectLeadsCount: sumMapValues(projectLeadCounts),
            campaignLeadsCount: sumMapValues(campaignLeadCounts),
          });
        };

        if (projectsSnapshot.empty) {
          emitLeadUsage();
          return;
        }

        projectsSnapshot.docs.forEach((projectDoc) => {
          const projectId = projectDoc.id;

          projectLeadCounts.set(projectId, 0);
          campaignLeadCounts.set(projectId, 0);

          const projectLeadsRef = collection(
            db,
            "businesses",
            ownerUid,
            "Projects",
            projectId,
            "Leads"
          );

          const campaignsRef = collection(
            db,
            "businesses",
            ownerUid,
            "Projects",
            projectId,
            "Campaigns"
          );

          const unsubscribeProjectLeads = onSnapshot(
            projectLeadsRef,
            (leadsSnapshot) => {
              projectLeadCounts.set(projectId, leadsSnapshot.size);
              emitLeadUsage();
            },
            (error) => {
              console.error("Failed to count project leads:", error);
              projectLeadCounts.set(projectId, 0);
              emitLeadUsage();
            }
          );

          const unsubscribeCampaigns = onSnapshot(
            campaignsRef,
            (campaignsSnapshot) => {
              const campaignTotal = campaignsSnapshot.docs.reduce(
                (total, campaignDoc) => {
                  return total + getCampaignLeadCount(campaignDoc.data());
                },
                0
              );

              campaignLeadCounts.set(projectId, campaignTotal);
              emitLeadUsage();
            },
            (error) => {
              console.error("Failed to count campaign leads:", error);
              campaignLeadCounts.set(projectId, 0);
              emitLeadUsage();
            }
          );

          childUnsubscribers.push(unsubscribeProjectLeads);
          childUnsubscribers.push(unsubscribeCampaigns);
        });

        emitLeadUsage();
      },
      (error) => {
        console.error("Failed to load projects for trial banner:", error);

        clearChildListeners();

        setLeadUsage({
          loading: false,
          projectLeadsCount: 0,
          campaignLeadsCount: 0,
        });
      }
    );

    return () => {
      unsubscribeProjects();
      clearChildListeners();
    };
  }, [trialState.user?.uid]);

  const leadsTracked = useMemo(
    () =>
      getLeadsTracked({
        businessData: trialState.businessData,
        leadUsage,
      }),
    [leadUsage, trialState.businessData]
  );

  const paidOrActive = useMemo(
    () => isPaidOrActive(trialState.businessData),
    [trialState.businessData]
  );

  if (
    trialState.loading ||
    leadUsage.loading ||
    !trialState.user ||
    paidOrActive
  ) {
    return null;
  }

  if (leadsTracked >= FREE_LEAD_LIMIT) {
    return <LimitReachedBanner />;
  }

  return <FreeBanner leadsTracked={leadsTracked} />;
}