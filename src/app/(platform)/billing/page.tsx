"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  BarChart3,
  Bell,
  CalendarDays,
  Check,
  Clock3,
  CreditCard,
  Folder,
  MessageSquareText,
  Minus,
  Plus,
  Radar,
  Search,
  Trophy,
  UsersRound,
} from "lucide-react";

type BillingCycle = "monthly" | "yearly";
type PlanId = "starter" | "pro" | "advanced" | "enterprise";

type PlanFeature = {
  label: string;
  included: boolean;
};

type Plan = {
  id: PlanId;
  name: string;
  monthlyPrice: number | null;
  yearlyMonthlyPrice: number | null;
  trackedTopics: string;
  subreddits: string;
  competitors: string;
  projects: string;
  matchedConversations: string;
  monitoringFrequency: string;
  alerts: string;
  history: string;
  cta: string;
  href: string;
  current?: boolean;
  features: PlanFeature[];
};

const PLANS: Plan[] = [
  {
    id: "starter",
    name: "Starter",
    monthlyPrice: 75,
    yearlyMonthlyPrice: 60,
    trackedTopics: "10",
    subreddits: "5",
    competitors: "2",
    projects: "1",
    matchedConversations: "250 / month",
    monitoringFrequency: "Daily",
    alerts: "Daily email digest",
    history: "30 days",
    cta: "Cancel subscription",
    href: "#",
    current: true,
    features: [
      { label: "Find relevant Reddit conversations", included: true },
      { label: "Competitor post monitoring", included: true },
      { label: "Reddit pipeline and saved contacts", included: true },
      { label: "Instant opportunity alerts", included: false },
      { label: "Team assignments", included: false },
      { label: "Reddit SEO visibility insights", included: false },
      { label: "Client-ready reports", included: false },
    ],
  },
  {
    id: "pro",
    name: "Pro",
    monthlyPrice: 195,
    yearlyMonthlyPrice: 156,
    trackedTopics: "30",
    subreddits: "20",
    competitors: "10",
    projects: "3",
    matchedConversations: "1,500 / month",
    monitoringFrequency: "Every 2 hours",
    alerts: "Email + Slack",
    history: "90 days",
    cta: "Upgrade",
    href: "https://app.bantico.com/signup",
    features: [
      { label: "Find relevant Reddit conversations", included: true },
      { label: "Competitor post monitoring", included: true },
      { label: "Reddit pipeline and saved contacts", included: true },
      { label: "Instant opportunity alerts", included: true },
      { label: "Team assignments", included: true },
      { label: "Reddit SEO visibility insights", included: true },
      { label: "Client-ready reports", included: false },
    ],
  },
  {
    id: "advanced",
    name: "Advanced",
    monthlyPrice: 395,
    yearlyMonthlyPrice: 316,
    trackedTopics: "100",
    subreddits: "Unlimited",
    competitors: "50",
    projects: "10",
    matchedConversations: "5,000 / month",
    monitoringFrequency: "Near real-time",
    alerts: "Email + Slack",
    history: "1 year",
    cta: "Upgrade",
    href: "https://app.bantico.com/signup",
    features: [
      { label: "Find relevant Reddit conversations", included: true },
      { label: "Competitor post monitoring", included: true },
      { label: "Reddit pipeline and saved contacts", included: true },
      { label: "Instant opportunity alerts", included: true },
      { label: "Team assignments", included: true },
      { label: "Reddit SEO visibility insights", included: true },
      { label: "Client-ready reports", included: true },
    ],
  },
  {
    id: "enterprise",
    name: "Enterprise",
    monthlyPrice: null,
    yearlyMonthlyPrice: null,
    trackedTopics: "Custom",
    subreddits: "Unlimited",
    competitors: "Unlimited",
    projects: "Unlimited",
    matchedConversations: "Custom volume",
    monitoringFrequency: "Custom",
    alerts: "Custom routing",
    history: "Custom",
    cta: "Talk to sales",
    href: "/book-demo",
    features: [
      { label: "Everything in Advanced", included: true },
      { label: "Custom monitoring volume", included: true },
      { label: "Dedicated onboarding", included: true },
      { label: "Custom retention", included: true },
      { label: "API access", included: true },
      { label: "SSO", included: true },
      { label: "Priority support", included: true },
    ],
  },
];

function getPrice(plan: Plan, cycle: BillingCycle) {
  return cycle === "yearly" ? plan.yearlyMonthlyPrice : plan.monthlyPrice;
}

function MetricRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-3 text-[12px]">
      <div className="flex min-w-0 items-center gap-2 text-[#8f8f8f]">
        <span className="shrink-0 text-[#9a9a9a]">{icon}</span>
        <span className="truncate">{label}</span>
      </div>

      <span className="shrink-0 font-medium text-[#313131]">{value}</span>
    </div>
  );
}

function IntelligenceRow({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string;
}) {
  return (
    <div className="flex min-h-[42px] items-center justify-between gap-3 rounded-[9px] bg-[#f7f7f7] px-3">
      <div className="flex min-w-0 items-center gap-2">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-[7px] bg-white text-[#111111]">
          {icon}
        </span>

        <span className="truncate text-[11px] text-[#6f6f6f]">{label}</span>
      </div>

      <span className="shrink-0 text-right text-[10px] font-medium text-[#303030]">
        {value}
      </span>
    </div>
  );
}

function PlanCard({ plan, cycle }: { plan: Plan; cycle: BillingCycle }) {
  const price = getPrice(plan, cycle);

  return (
    <article
      className={`relative flex min-h-[760px] flex-col rounded-[13px] bg-white p-4 sm:p-5 ${
        plan.current
          ? "border-2 border-[#8677FF] shadow-[0_0_0_1px_rgba(134,119,255,0.06)]"
          : "border border-[#dddddd]"
      }`}
    >
      <div className="min-h-[72px]">
        <p className="text-[13px] text-[#9a9a9a]">{plan.name}</p>

        {price === null ? (
          <h3 className="mt-2 text-[24px] font-semibold tracking-[-0.035em] text-[#1b1b1b]">
            Custom pricing
          </h3>
        ) : (
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-[25px] font-semibold tracking-[-0.04em] text-[#1b1b1b]">
              ${price}
            </span>
            <span className="text-[12px] text-[#9a9a9a]">/per month</span>
          </div>
        )}
      </div>

      <div className="my-3 h-px bg-[#ececec]" />

      <div className="space-y-1">
        <MetricRow
          icon={<Search size={14} strokeWidth={1.7} />}
          label="Tracked topics"
          value={plan.trackedTopics}
        />

        <MetricRow
          icon={<MessageSquareText size={14} strokeWidth={1.7} />}
          label="Subreddits monitored"
          value={plan.subreddits}
        />

        <MetricRow
          icon={<Trophy size={14} strokeWidth={1.7} />}
          label="Competitors tracked"
          value={plan.competitors}
        />

        <MetricRow
          icon={<Folder size={14} strokeWidth={1.7} />}
          label="Projects"
          value={plan.projects}
        />
      </div>

      {plan.current ? (
        <button
          type="button"
          className="mt-3 h-9 rounded-[7px] text-[12px] font-medium text-[#9a9a9a] transition hover:bg-[#f7f7f7] hover:text-[#555]"
        >
          Cancel subscription
        </button>
      ) : (
        <Link
          href={plan.href}
          className="mt-3 inline-flex h-9 items-center justify-center rounded-[7px] bg-[#8677FF] px-4 text-[12px] font-medium text-white shadow-[0_3px_10px_rgba(134,119,255,0.25)] transition hover:bg-[#7565F3]"
        >
          {plan.cta}
        </Link>
      )}

      <div className="my-4 h-px bg-[#ececec]" />

      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#a0a0a0]">
            Reddit intelligence
          </p>

          <span className="rounded-md  bg-[#f8f8f8] px-2 py-1 text-[9px] text-[#969696]">
            {plan.monitoringFrequency}
          </span>
        </div>

        <div className="mt-3 space-y-2">
          <IntelligenceRow
            icon={<Radar size={13} strokeWidth={1.9} />}
            label="Matched conversations"
            value={plan.matchedConversations}
          />

          <IntelligenceRow
            icon={<Bell size={13} strokeWidth={1.9} />}
            label="Opportunity alerts"
            value={plan.alerts}
          />

          <IntelligenceRow
            icon={<Clock3 size={13} strokeWidth={1.9} />}
            label="Activity history"
            value={plan.history}
          />
        </div>
      </div>

      <div className="my-4 h-px bg-[#ececec]" />

      <ul className="space-y-2.5">
        {plan.features.map((feature) => (
          <li
            key={feature.label}
            className={`flex items-center gap-2 text-[12px] ${
              feature.included ? "text-[#303030]" : "text-[#c3c3c3]"
            }`}
          >
            {feature.included ? (
              <Check size={14} strokeWidth={1.8} />
            ) : (
              <Minus size={14} strokeWidth={1.8} />
            )}

            <span>{feature.label}</span>
          </li>
        ))}
      </ul>
    </article>
  );
}

export default function PricingPage() {
  const [billingCycle, setBillingCycle] =
    useState<BillingCycle>("monthly");

  const currentPrice = useMemo(() => {
    const starter = PLANS[0];
    return getPrice(starter, billingCycle) ?? 75;
  }, [billingCycle]);

  return (
    <div className="min-h-full w-full min-w-0 bg-white text-[#1d1d1d]">
      <header className="flex h-12 items-center justify-between border-b border-[#e7e7e7] px-4 sm:px-5">
        <div className="flex items-center gap-2.5 text-[13px] font-medium text-[#3f3f3f]">
          <span className="grid h-4 w-4 place-items-center rounded-[4px] border border-[#bdbdbd] text-[#8f8f8f]">
            <CreditCard size={11} strokeWidth={1.7} />
          </span>

          <span>Plans &amp; Billing</span>
        </div>

        <span className="text-[12px] text-[#3f3f3f]">You&apos;re on trial</span>
      </header>

      <main className="w-full min-w-0 px-4 pb-16 pt-5 sm:px-6">
        <section>
          <h1 className="text-[16px] font-semibold tracking-[-0.02em]">Plans</h1>

          <p className="mt-1 text-[12px] text-[#9a9a9a]">
            Find customers already discussing the problem you solve on Reddit.
          </p>

          <div className="mt-6 grid overflow-hidden rounded-[16px] border border-[#dedede] bg-white p-1 lg:grid-cols-[1.05fr_1fr]">
            <div className="p-4 sm:p-5">
              <div className="flex items-center gap-2">
                <p className="text-[13px] font-semibold">Your plan</p>

                <span className="rounded-full border border-[#dedede] bg-white px-2 py-0.5 text-[10px] text-[#9a9a9a]">
                  Current
                </span>
              </div>

              <div className="mt-4 flex items-baseline gap-2">
                <h2 className="text-[20px] font-semibold tracking-[-0.03em]">
                  Starter
                </h2>

                <span className="text-[12px] text-[#a3a3a3]">
                  ${currentPrice}/mo
                </span>
              </div>

              <div className="mt-4 flex flex-wrap gap-7">
                <div className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-[8px] bg-[#f7f7f7] text-[#9a9a9a]">
                    <CalendarDays size={15} strokeWidth={1.6} />
                  </span>

                  <div>
                    <p className="text-[11px] text-[#9b9b9b]">Billing cycle</p>
                    <p className="text-[12px] font-medium capitalize">
                      {billingCycle}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <span className="grid h-8 w-8 place-items-center rounded-[8px] bg-[#f7f7f7] text-[#9a9a9a]">
                    <CreditCard size={15} strokeWidth={1.6} />
                  </span>

                  <div>
                    <p className="text-[11px] text-[#9b9b9b]">Renews</p>
                    <p className="text-[12px] font-medium">August 2, 2026</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-[14px] bg-[#f7f7f7] p-4 sm:p-5">
              <p className="text-[13px] font-semibold">Reddit monitoring</p>

              <div className="mt-7 flex items-center justify-between text-[12px]">
                <span className="text-[#9a9a9a]">Tracked topics</span>
                <span className="font-medium">10</span>
              </div>

              <div className="mt-3 flex min-h-8 items-center justify-between rounded-[7px] border border-dashed border-[#dddddd] bg-white/60 px-2.5 text-[12px]">
                <span className="text-[#a3a3a3]">Add-on</span>

                <button
                  type="button"
                  className="inline-flex items-center gap-1.5 font-medium text-[#8677FF] transition hover:text-[#7565F3]"
                >
                  <Plus size={15} strokeWidth={2} />
                  Add topics
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="mt-9">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-[14px] font-semibold">Base plan</h2>

              <p className="mt-1 text-[12px] text-[#9a9a9a]">
                Scale conversation discovery, competitor intelligence, and team
                workflows as you grow.
              </p>
            </div>

            <div className="inline-flex w-fit rounded-[13px] bg-[#f5f5f5] p-1 text-[11px]">
              <button
                type="button"
                onClick={() => setBillingCycle("monthly")}
                className={`rounded-[10px] px-3 py-2 transition ${
                  billingCycle === "monthly"
                    ? "bg-white text-[#343434] shadow-[0_1px_4px_rgba(0,0,0,0.12)]"
                    : "text-[#9a9a9a] hover:text-[#666]"
                }`}
              >
                Monthly {billingCycle === "monthly" ? "(current)" : ""}
              </button>

              <button
                type="button"
                onClick={() => setBillingCycle("yearly")}
                className={`rounded-[10px] px-3 py-2 transition ${
                  billingCycle === "yearly"
                    ? "bg-white text-[#343434] shadow-[0_1px_4px_rgba(0,0,0,0.12)]"
                    : "text-[#9a9a9a] hover:text-[#666]"
                }`}
              >
                Yearly {billingCycle === "yearly" ? "(current)" : ""}
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {PLANS.map((plan) => (
              <PlanCard key={plan.id} plan={plan} cycle={billingCycle} />
            ))}
          </div>

          <div className="mt-5 rounded-[12px] bg-[#fafafa] px-4 py-3 text-[11px] leading-5 text-[#777]">
            Bantico helps you find relevant Reddit conversations, understand what
            works for competitors, and manage relationships from first
            conversation to customer. Reddit SEO and AI-search visibility are
            supporting outcomes—not separate model-based products.
          </div>
        </section>
      </main>
    </div>
  );
}