"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { app, db } from "../../../lib/firebaseClient";
import { SlidingNumber } from "../../../components/animate-ui/primitives/texts/sliding-number";

type PlanId = "test" | "starter" | "agency" | "pro";
type BillingCycle = "monthly" | "yearly";
type BillingPlanState = "checkout_pending" | "checkout_created";

type Plan = {
  id: PlanId;
  name: string;
  monthlyCredits: number;
  monthlyUsd: number;
  aiPrompts: number;
  projectsCount: number;
  seatsCount: number;
  projects: string;
  seats: string;
  aiChecks: string;
  allowYearly?: boolean;
  internalTest?: boolean;
};

type BanticoTrackerWindow = Window & {
  bantico?: {
    track?: (event: string, payload?: Record<string, unknown>) => void;
  };
};

const YEARLY_DISCOUNT_PCT = 20;

const TEST_PLAN: Plan = {
  id: "test",
  name: "Test_1",
  monthlyCredits: 1,
  monthlyUsd: 1,
  aiPrompts: 1,
  projectsCount: 1,
  seatsCount: 1,
  projects: "1 test project",
  seats: "1 test seat",
  aiChecks: "Production webhook test",
  allowYearly: false,
  internalTest: true,
};

const BASE_PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    monthlyCredits: 3,
    monthlyUsd: 79,
    aiPrompts: 3,
    projectsCount: 1,
    seatsCount: 1,
    projects: "3 active campaigns",
    seats: "1 team seat",
    aiChecks: "Instant lead alerts email",
    allowYearly: true,
  },
  {
    id: "agency",
    name: "Agency",
    monthlyCredits: 10,
    monthlyUsd: 149,
    aiPrompts: 10,
    projectsCount: 3,
    seatsCount: 3,
    projects: "10 active campaigns",
    seats: "3 team seats",
    aiChecks: "Slack + email alerts",
    allowYearly: true,
  },
  {
    id: "pro",
    name: "Pro",
    monthlyCredits: 999,
    monthlyUsd: 249,
    aiPrompts: 999,
    projectsCount: 999,
    seatsCount: 10,
    projects: "Unlimited campaigns",
    seats: "10 team seats",
    aiChecks: "Slack + email alerts",
    allowYearly: true,
  },
];

function clamp(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n));
}

function money(amount: number) {
  return `$${amount.toLocaleString("en-US", {
    maximumFractionDigits: 0,
  })}`;
}

function suffixFor(n: number) {
  if (n >= 1_000_000) return "M";
  if (n >= 1000) return "K";
  return "";
}

function displayScaled(n: number) {
  if (n >= 1_000_000) return Math.round(n / 1_000_000);

  if (n >= 1000) {
    const v = n / 1000;
    const nice = v % 1 === 0 ? v.toFixed(0) : v.toFixed(1);
    return Number(nice);
  }

  return n;
}

function lowerFirst(value: string) {
  if (!value) return value;
  return value.charAt(0).toLowerCase() + value.slice(1);
}

function getUrlParam(name: string) {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(name) || "";
}

function hasUrlFlag(name: string) {
  if (typeof window === "undefined") return false;

  const value = new URLSearchParams(window.location.search).get(name);
  return value === "1" || value === "true" || value === "yes";
}

function buildDashboardSuccessPath(projectId: string, provider: string) {
  const params = new URLSearchParams();

  if (projectId) params.set("projectId", projectId);
  if (provider) params.set("provider", provider);

  const qs = params.toString();

  return qs ? `/dashboard?${qs}` : "/dashboard";
}

function trackBanticoEvent(event: string, payload?: Record<string, unknown>) {
  if (typeof window === "undefined") return;

  const w = window as BanticoTrackerWindow;
  w.bantico?.track?.(event, payload);
}

function getYearlyPricing(plan: Plan) {
  const monthlyUsd = plan.monthlyUsd;
  const yearlyFullUsd = monthlyUsd * 12;

  const yearlyDiscountedMonthlyUsd = Math.round(
    monthlyUsd * (1 - YEARLY_DISCOUNT_PCT / 100)
  );

  const yearlyDiscountedUsd = yearlyDiscountedMonthlyUsd * 12;

  return {
    monthlyUsd,
    yearlyFullUsd,
    yearlyDiscountedMonthlyUsd,
    yearlyDiscountedUsd,
  };
}

export default function PlanSliderPage() {
  const router = useRouter();

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [billingCycle, setBillingCycle] = useState<BillingCycle>("monthly");

  const [showTestPlan, setShowTestPlan] = useState(false);
  const [idx, setIdx] = useState(0);
  const [dragP, setDragP] = useState<number | null>(null);

  const isDragging = dragP !== null;

  const plans = useMemo(() => {
    return showTestPlan ? [TEST_PLAN] : BASE_PLANS;
  }, [showTestPlan]);

  const safeIdx = useMemo(
    () => clamp(idx, 0, plans.length - 1),
    [idx, plans.length]
  );

  const selectedPlan = useMemo(() => {
    return plans[safeIdx];
  }, [plans, safeIdx]);

  const selectedBillingCycle: BillingCycle =
    selectedPlan.allowYearly === false ? "monthly" : billingCycle;

  const snappedProgress01 = useMemo(() => {
    if (plans.length <= 1) return 0;
    return safeIdx / (plans.length - 1);
  }, [plans.length, safeIdx]);

  const previewIdx = useMemo(() => {
    if (dragP == null) return safeIdx;

    const next = Math.round(dragP * (plans.length - 1));
    return clamp(next, 0, plans.length - 1);
  }, [dragP, plans.length, safeIdx]);

  const displayIdx = dragP == null ? safeIdx : previewIdx;
  const displayPlan = plans[displayIdx];

  const displayBillingCycle: BillingCycle =
    displayPlan.allowYearly === false ? "monthly" : billingCycle;

  const displayPricing = getYearlyPricing(displayPlan);

  const planDescription = displayPlan.internalTest
    ? "Test_1 is a temporary $1 live Stripe test plan. Use it only to verify production checkout, webhook delivery, Firestore billing update, and dashboard unlock."
    : `${displayPlan.name} includes ${displayPlan.projects}, ${
        displayPlan.seats
      }, and ${lowerFirst(displayPlan.aiChecks)}. You can upgrade anytime.`;

  const isYearly = displayBillingCycle === "yearly";
  const isUnlimited = displayPlan.monthlyCredits >= 999;

  const creditValue = isUnlimited
    ? 0
    : displayScaled(displayPlan.monthlyCredits);

  const creditSuffix = isUnlimited
    ? ""
    : suffixFor(displayPlan.monthlyCredits);

  const remainingIdxs = useMemo(() => {
    const out: number[] = [];

    for (let i = displayIdx + 1; i < plans.length; i++) {
      out.push(i);
    }

    return out;
  }, [displayIdx, plans.length]);

  const tokenRef = useRef<string>("");

  useEffect(() => {
    setShowTestPlan(hasUrlFlag("testPlan") || hasUrlFlag("stripeTestPlan"));
  }, []);

  useEffect(() => {
    setIdx((v) => clamp(v, 0, plans.length - 1));
  }, [plans.length]);

  useEffect(() => {
    if (selectedPlan.allowYearly === false && billingCycle === "yearly") {
      setBillingCycle("monthly");
    }
  }, [billingCycle, selectedPlan.allowYearly]);

  useEffect(() => {
    const auth = getAuth(app);

    const unsub = onAuthStateChanged(auth, async (u) => {
      setUser(u);
      setAuthReady(true);

      if (!u) {
        router.replace("/signup");
        return;
      }

      try {
        tokenRef.current = await u.getIdToken();
      } catch {
        tokenRef.current = "";
      }
    });

    return () => unsub();
  }, [router]);

  useEffect(() => {
    trackBanticoEvent("viewed_pricing");
  }, []);

  async function saveBusinessPlan(params: {
    state: BillingPlanState;
    checkoutSessionId?: string;
  }) {
    if (!user) throw new Error("Please sign in again.");

    const yearlyPricing = getYearlyPricing(selectedPlan);

    await setDoc(
      doc(db, "businesses", user.uid),
      {
        billing: {
          plan: {
            id: selectedPlan.id,
            planKey: selectedPlan.id,
            name: selectedPlan.name,

            monthlyCredits: selectedPlan.monthlyCredits,
            monthlyCreditsPerMonth: selectedPlan.monthlyCredits,
            trackedVisitorLimitPerMonth: selectedPlan.monthlyCredits,
            monthlyTrackingLimit: selectedPlan.monthlyCredits,

            aiPromptLimitPerMonth: selectedPlan.aiPrompts,
            aiPromptCheckFrequency: "weekly",

            projects: selectedPlan.projects,
            projectsCount: selectedPlan.projectsCount,

            seats: selectedPlan.seats,
            seatsCount: selectedPlan.seatsCount,

            aiChecks: selectedPlan.aiChecks,

            monthlyUsd: selectedPlan.monthlyUsd,

            yearlyFullUsd: yearlyPricing.yearlyFullUsd,
            yearlyMonthlyUsd: yearlyPricing.yearlyDiscountedMonthlyUsd,
            yearlyUsd: yearlyPricing.yearlyDiscountedUsd,
            yearlyDiscountPct: YEARLY_DISCOUNT_PCT,

            billingCycle: selectedBillingCycle,
            internalTest: selectedPlan.internalTest === true,

            state: params.state,
            checkoutSessionId: params.checkoutSessionId || null,

            selectedAt: serverTimestamp(),
            checkoutStartedAt:
              params.state === "checkout_created" ? serverTimestamp() : null,
          },
        },

        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
  }

  async function continueToPayment() {
    if (busy) return;

    setBusy(true);
    setErr(null);

    try {
      if (!authReady) throw new Error("Auth is still loading.");
      if (!user) throw new Error("Please sign in again.");

      const projectId = getUrlParam("projectId");
      const provider = getUrlParam("provider");

      const cancelParams = new URLSearchParams();

      if (projectId) cancelParams.set("projectId", projectId);
      if (provider) cancelParams.set("provider", provider);
      if (showTestPlan) cancelParams.set("testPlan", "1");

      tokenRef.current = await user.getIdToken(true);

      await saveBusinessPlan({ state: "checkout_pending" });

      const res = await fetch("/api/stripe/create-checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${tokenRef.current}`,
        },
        body: JSON.stringify({
          tier: selectedPlan.id,
          billingCycle: selectedBillingCycle,
          successPath: buildDashboardSuccessPath(projectId, provider),
          cancelPath: `/signup/select-subscription-tier${
            cancelParams.toString() ? `?${cancelParams.toString()}` : ""
          }`,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        sessionId?: string;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data?.error || "Couldn't start checkout.");
      }

      if (!data?.url) {
        throw new Error("Missing Stripe checkout URL.");
      }

      await saveBusinessPlan({
        state: "checkout_created",
        checkoutSessionId: data.sessionId,
      });

      const yearlyPricing = getYearlyPricing(selectedPlan);

      const revenue =
        selectedBillingCycle === "monthly"
          ? selectedPlan.monthlyUsd
          : yearlyPricing.yearlyDiscountedUsd;

      trackBanticoEvent("checkout_started", {
        userId: user.uid,
        plan: selectedPlan.id,
        planName: selectedPlan.name,
        billingCycle: selectedBillingCycle,
        revenue,
        monthlyUsd: selectedPlan.monthlyUsd,
        yearlyFullUsd: yearlyPricing.yearlyFullUsd,
        yearlyUsd: yearlyPricing.yearlyDiscountedUsd,
        yearlyMonthlyUsd: yearlyPricing.yearlyDiscountedMonthlyUsd,
        yearlyDiscountPct: YEARLY_DISCOUNT_PCT,
        aiPrompts: selectedPlan.aiPrompts,
        monthlyCredits: selectedPlan.monthlyCredits,
        projectsCount: selectedPlan.projectsCount,
        seatsCount: selectedPlan.seatsCount,
        internalTest: selectedPlan.internalTest === true,
      });

      window.location.assign(data.url);
    } catch (e: unknown) {
      const message = e instanceof Error ? e.message : "Something went wrong.";
      setErr(message);
    } finally {
      setBusy(false);
    }
  }

  const RAIL_W = 420;
  const KNOB = 40;
  const GAP = 8;
  const DOT = 8;
  const MAGNET_PX = 18;
  const RELEASE_PX = 26;
  const START_X = KNOB + GAP;
  const END_X = RAIL_W - KNOB;
  const TRAVEL = Math.max(1, END_X - START_X);

  const railRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const lastPRef = useRef(0);
  const lockedStepRef = useRef<number | null>(null);

  function knobLeftForP(p: number) {
    return START_X + p * TRAVEL;
  }

  function pFromClientX(clientX: number) {
    const el = railRef.current;
    if (!el) return 0;

    const r = el.getBoundingClientRect();
    const x = clamp(clientX - r.left, 0, RAIL_W);

    return clamp((x - START_X) / TRAVEL, 0, 1);
  }

  const visualP = dragP ?? snappedProgress01;

  const knobLeft = useMemo(() => {
    return START_X + visualP * TRAVEL;
  }, [visualP, START_X, TRAVEL]);

  const fillWidth = useMemo(() => {
    return clamp(knobLeft - GAP, KNOB, RAIL_W);
  }, [knobLeft, GAP, KNOB, RAIL_W]);

  function updateFromClientX(clientX: number) {
    if (plans.length <= 1) return;

    const rawP = pFromClientX(clientX);
    const nearestIndex = Math.round(rawP * (plans.length - 1));
    const stepP = nearestIndex / (plans.length - 1);

    const rawKnobLeft = knobLeftForP(rawP);
    const stepKnobLeft = knobLeftForP(stepP);
    const dist = Math.abs(rawKnobLeft - stepKnobLeft);

    let nextP = rawP;

    if (lockedStepRef.current != null) {
      const lockedP = lockedStepRef.current / (plans.length - 1);
      const lockedLeft = knobLeftForP(lockedP);
      const lockedDist = Math.abs(rawKnobLeft - lockedLeft);

      if (lockedDist <= RELEASE_PX) {
        nextP = lockedP;
      } else {
        lockedStepRef.current = null;
        nextP = rawP;
      }
    }

    if (lockedStepRef.current == null && dist <= MAGNET_PX) {
      lockedStepRef.current = nearestIndex;
      nextP = stepP;
    }

    lastPRef.current = nextP;
    setDragP(nextP);
  }

  function snapToNearestCommit() {
    if (plans.length <= 1) return;

    const p = lastPRef.current;
    const next = Math.round(p * (plans.length - 1));
    const snappedIdx = clamp(next, 0, plans.length - 1);

    setIdx(snappedIdx);

    const plan = plans[snappedIdx];
    const cycle = plan.allowYearly === false ? "monthly" : billingCycle;

    trackBanticoEvent("selected_plan", {
      plan: plan.id,
      planName: plan.name,
      billingCycle: cycle,
      internalTest: plan.internalTest === true,
    });
  }

  function onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    draggingRef.current = true;
    lockedStepRef.current = null;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientX(e.clientX);
  }

  function onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    if (!draggingRef.current) return;
    updateFromClientX(e.clientX);
  }

  function onPointerUp() {
    if (!draggingRef.current) return;

    draggingRef.current = false;
    snapToNearestCommit();
    lockedStepRef.current = null;
    setDragP(null);
  }

  function knobLeftForIndex(i: number) {
    if (plans.length <= 1) return START_X;

    const p = i / (plans.length - 1);
    return START_X + p * TRAVEL;
  }

  return (
    <div className="min-h-screen bg-white flex flex-col">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between px-4 pt-8 sm:px-8">
        <img src="/Bantico_logo.svg" className="h-7 w-7" alt="Bantico" />

        <div className="flex items-center gap-2">
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-8 rounded-full bg-brand" />
          <span className="h-1.5 w-2 rounded-full bg-brand" />
        </div>

        <div className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-xs font-semibold text-zinc-500">
          {user?.email?.[0]?.toUpperCase() ?? "E"}
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-4 py-12 sm:px-6">
        <div className="w-full max-w-[420px] text-center">
          <h1 className="text-[25px] font-medium text-zinc-900">
            Choose your plan
          </h1>

          <p className="mx-auto mt-4 max-w-[360px] h-[100px] text-[18px] leading-[1.38] text-zinc-400">
            {planDescription}
          </p>

          <div className="mt-8 flex items-center justify-center">
            <div className="inline-flex items-center rounded-full bg-white p-1 ring-1 ring-zinc-200">
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                className={[
                  "rounded-full px-4 py-1.5 text-[12px] font-medium transition",
                  displayBillingCycle === "monthly"
                    ? "bg-[#F2F2F2] text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-700",
                ].join(" ")}
              >
                Monthly
              </button>

              <button
                type="button"
                disabled={displayPlan.allowYearly === false}
                onClick={() => setBillingCycle("yearly")}
                className={[
                  "flex items-center gap-2 rounded-full px-4 py-1.5 text-[12px] font-medium transition",
                  displayPlan.allowYearly === false
                    ? "cursor-not-allowed opacity-40"
                    : "",
                  displayBillingCycle === "yearly"
                    ? "bg-[#F2F2F2] text-zinc-900 shadow-sm"
                    : "text-zinc-500 hover:text-zinc-700",
                ].join(" ")}
              >
                Yearly
                <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-emerald-100">
                  20% off
                </span>
              </button>
            </div>
          </div>

          <div className="mt-9">
            <div className="text-[13px] font-medium text-zinc-500">
              {displayPlan.name}
            </div>

            {isYearly ? (
              <div className="mt-2 flex flex-col items-center justify-center gap-1 whitespace-nowrap text-[14px] text-zinc-500">
                <div className="flex items-baseline justify-center gap-1.5">
                  <span>for</span>
                  <span className="text-zinc-400 line-through">
                    {money(displayPricing.yearlyFullUsd)}
                  </span>
                  <span className="font-medium text-zinc-900">
                    {money(displayPricing.yearlyDiscountedUsd)}
                  </span>
                  <span className="text-zinc-500">/year</span>
                </div>

                <div className="text-[13px] text-zinc-400">
                  {money(displayPricing.yearlyDiscountedMonthlyUsd)}/mo billed
                  yearly
                </div>
              </div>
            ) : (
              <div className="mt-2 flex items-baseline justify-center gap-1.5 whitespace-nowrap text-[14px] text-zinc-500">
                <span>for</span>
                <span className="font-medium text-zinc-900">
                  {money(displayPricing.monthlyUsd)}
                </span>
                <span className="text-zinc-500">/mo</span>
              </div>
            )}

            <div className="mt-5 flex items-baseline justify-center gap-1">
              {isUnlimited ? (
                <div className="text-[56px] font-semibold leading-none tracking-[-1px] text-[#FF91F4]">
                  ∞
                </div>
              ) : (
                <div className="text-[56px] font-semibold leading-none tracking-[-1px] text-[#FF91F4]">
                  <SlidingNumber number={creditValue} />
                </div>
              )}

              {!isUnlimited && creditSuffix ? (
                <span className="text-[56px] font-semibold leading-none tracking-[-1px] text-[#FF91F4]">
                  {creditSuffix}
                </span>
              ) : null}
            </div>

            <div className="mt-2 text-[15px] text-zinc-500">
              {isUnlimited ? "unlimited campaigns" : "active campaigns"}
            </div>
          </div>

          <div className="mt-10 flex items-center justify-center">
            <div
              ref={railRef}
              className="relative h-10 cursor-pointer select-none active:cursor-grabbing"
              style={{ width: RAIL_W, touchAction: "none" }}
              role="slider"
              aria-label="Plan slider"
              aria-valuemin={0}
              aria-valuemax={plans.length - 1}
              aria-valuenow={safeIdx}
              tabIndex={0}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerLeave={onPointerUp}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  setIdx((v) => clamp(v - 1, 0, plans.length - 1));
                }

                if (e.key === "ArrowRight") {
                  setIdx((v) => clamp(v + 1, 0, plans.length - 1));
                }
              }}
            >
              <div
                className={[
                  "absolute left-0 top-0 h-10 rounded-full bg-gradient-to-r from-purple-300 to-brand",
                  isDragging ? "" : "transition-[width] duration-150 ease-out",
                ].join(" ")}
                style={{ width: fillWidth }}
              />

              <div
                className={[
                  "pointer-events-none absolute top-0 h-10 w-10 rounded-full bg-white",
                  "ring-1 ring-black/[0.02]",
                  "shadow-[0_8px_24px_rgba(17,24,39,0.10),0_2px_6px_rgba(17,24,39,0.06)]",
                  "will-change-transform",
                  isDragging ? "" : "transition-transform duration-150 ease-out",
                ].join(" ")}
                style={{ transform: `translateX(${knobLeft}px)` }}
                aria-hidden
              />

              {remainingIdxs.map((realIndex) => {
                const dotCenter = knobLeftForIndex(realIndex) + KNOB / 2;
                const dotLeft = dotCenter - DOT / 2;
                const p = plans[realIndex];

                return (
                  <button
                    key={p.id}
                    type="button"
                    className="absolute top-1/2 h-2 w-2 -translate-y-1/2 cursor-pointer rounded-full bg-zinc-200 transition hover:bg-zinc-300"
                    style={{ left: dotLeft }}
                    onPointerDown={(ev) => ev.stopPropagation()}
                    onClick={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();

                      setDragP(null);
                      setIdx(realIndex);

                      const cycle =
                        p.allowYearly === false ? "monthly" : billingCycle;

                      trackBanticoEvent("selected_plan", {
                        plan: p.id,
                        planName: p.name,
                        billingCycle: cycle,
                        internalTest: p.internalTest === true,
                      });
                    }}
                    aria-label={`Select ${p.name}`}
                    title={p.name}
                  />
                );
              })}
            </div>
          </div>

          <button
            type="button"
            onClick={continueToPayment}
            disabled={busy || !authReady || !user}
            className="mx-auto mt-9 block w-[420px] max-w-full rounded-2xl bg-brand py-3.5 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Redirecting..." : "Continue to payment"}
          </button>

          {err ? (
            <div className="mx-auto mt-5 w-[420px] max-w-full rounded-xl bg-rose-50 p-3 text-left">
              <div className="text-[12px] font-medium text-rose-700">
                Error
              </div>

              <div className="text-[12px] text-rose-700">{err}</div>
            </div>
          ) : null}
        </div>
      </div>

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