"use client";

import Link from "next/link";
import { useState } from "react";

type TimelineState = "done" | "current" | "upcoming";

type TimelineItem = {
  title: string;
  description: string;
  date?: string;
  time?: string;
  state: TimelineState;
};

const timeline: TimelineItem[] = [
  {
    title: "Request received",
    description: "We received the targeting details and campaign requirements.",
    date: "October 6, 2026",
    time: "9:12 AM",
    state: "done",
  },
  {
    title: "Lead research started",
    description:
      "Elisabeth started finding companies and decision-makers that match the target customer.",
    date: "October 6, 2026",
    time: "9:36 AM",
    state: "done",
  },
  {
    title: "120 leads found so far",
    description:
      "Research is still in progress. 93 leads currently meet the qualification criteria.",
    date: "October 6, 2026",
    time: "11:42 AM",
    state: "current",
  },
  {
    title: "Quality review",
    description: "The final lead list will be checked before outreach begins.",
    state: "upcoming",
  },
  {
    title: "Ready for outreach",
    description: "Qualified leads will move into outreach after review.",
    state: "upcoming",
  },
];

function Dot({ state }: { state: TimelineState }) {
  if (state === "done") {
    return <div className="h-3 w-3 rounded-full bg-black ring-4 ring-[#f7f7f7]" />;
  }

  if (state === "current") {
    return (
      <div className="flex h-4 w-4 items-center justify-center rounded-full border-2 border-black bg-[#f7f7f7] ring-4 ring-[#f7f7f7]">
        <div className="h-1.5 w-1.5 rounded-full bg-black" />
      </div>
    );
  }

  return (
    <div className="h-3 w-3 rounded-full border border-[#bdbdbd] bg-[#f7f7f7] ring-4 ring-[#f7f7f7]" />
  );
}

function SmallIcon({ type }: { type: "leads" | "qualified" | "owner" }) {
  if (type === "owner") {
    return (
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <circle cx="12" cy="8" r="3.5" />
        <path d="M5.5 20c.7-4 3-6 6.5-6s5.8 2 6.5 6" strokeLinecap="round" />
      </svg>
    );
  }

  if (type === "qualified") {
    return (
      <svg
        viewBox="0 0 24 24"
        className="h-5 w-5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      >
        <path d="m5 12 4 4L19 6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
    </svg>
  );
}

export default function ActivityDetailPage() {
  const [rating, setRating] = useState(0);
  const [feedback, setFeedback] = useState("");

  return (
    <main className="min-h-screen bg-white text-[#111]">
      <div className="mx-auto max-w-[1180px] px-8 py-8">
        <div className="mb-7">
          <Link
            href="/admin/activity"
            className="text-sm font-medium text-[#5f5f5f] hover:text-black"
          >
            ← Activity
          </Link>
        </div>

        <div className="grid gap-12 xl:grid-cols-[minmax(0,1fr)_420px]">
          <section className="min-w-0">
            <div className="border-b border-[#e5e5e5] pb-8">
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-xs font-medium uppercase tracking-[0.09em] text-[#6f6f6f]">
                  Lead research
                </p>

                <span className="rounded-full bg-[#fff7e8] px-2.5 py-1 text-xs font-medium text-[#8a5600]">
                  In progress
                </span>
              </div>

              <h1 className="mt-3 text-[36px] font-semibold tracking-[-0.035em]">
                Ask Anthropy
              </h1>

              <p className="mt-2 text-[15px] text-[#666]">
                Started Tuesday, October 6, 2026
              </p>
              <p className="mt-1 text-sm text-[#8a8a8a]">
                Last updated October 6, 2026 · 11:42 AM
              </p>
            </div>

            <section className="border-b border-[#e5e5e5] py-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Request</h2>

              <p className="mt-4 max-w-3xl text-[15px] leading-7 text-[#363636]">
                Find small and growing businesses that may need recruiting or HR consulting support.
                Focus on relevant decision-makers in the United States and prioritize companies that
                appear to be actively hiring or growing.
              </p>
            </section>

            <section className="border-b border-[#e5e5e5] py-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Work details</h2>

              <div className="mt-6 space-y-5">
                <div className="flex items-center gap-4">
                  <SmallIcon type="leads" />
                  <div>
                    <p className="text-sm font-semibold">120 leads found</p>
                    <p className="mt-0.5 text-sm text-[#666]">
                      Updated October 6, 2026 · 11:42 AM
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <SmallIcon type="qualified" />
                  <div>
                    <p className="text-sm font-semibold">93 qualified</p>
                    <p className="mt-0.5 text-sm text-[#666]">27 are still being reviewed</p>
                  </div>
                </div>

                <div className="flex items-center gap-4">
                  <SmallIcon type="owner" />
                  <div>
                    <p className="text-sm font-semibold">Elisabeth</p>
                    <p className="mt-0.5 text-sm text-[#666]">Working on this delivery</p>
                  </div>
                </div>
              </div>

              <div className="mt-7 flex flex-wrap gap-2.5">
                <Link
                  href="/admin/leads"
                  className="rounded-full bg-[#f1f1f1] px-4 py-2.5 text-sm font-semibold hover:bg-[#e8e8e8]"
                >
                  View leads
                </Link>

                <Link
                  href="/admin/inbox"
                  className="rounded-full bg-[#f1f1f1] px-4 py-2.5 text-sm font-semibold hover:bg-[#e8e8e8]"
                >
                  Open inbox
                </Link>
              </div>
            </section>

            <section className="py-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">
                Rate this delivery
              </h2>

              <div className="mt-5 flex gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={`text-[38px] leading-none transition ${
                      star <= rating
                        ? "text-black"
                        : "text-[#d5d5d5] hover:text-[#8a8a8a]"
                    }`}
                    aria-label={`${star} star${star > 1 ? "s" : ""}`}
                  >
                    ★
                  </button>
                ))}
              </div>

              <textarea
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Share feedback (optional)"
                className="mt-5 min-h-28 w-full max-w-2xl resize-none border border-[#d9d9d9] px-4 py-3 text-sm outline-none transition placeholder:text-[#9a9a9a] focus:border-black"
              />

              <div className="mt-4">
                <button className="rounded-full bg-black px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#222]">
                  Submit review
                </button>
              </div>
            </section>
          </section>

          <aside className="xl:sticky xl:top-8 xl:h-fit">
            <div className="bg-[#f7f7f7] p-7">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Progress</h2>
              <p className="mt-1 text-sm text-[#6b6b6b]">Tuesday, October 6, 2026</p>

              <div className="relative mt-8">
                {/* One continuous track keeps every marker perfectly aligned */}
                <div className="absolute bottom-2 left-[7px] top-2 w-px bg-[#cfcfcf]" />

                {timeline.map((item) => (
                  <div
                    key={item.title}
                    className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-4 pb-10 last:pb-0"
                  >
                    <div className="relative z-10 flex w-4 justify-center pt-[5px]">
                      <Dot state={item.state} />
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                        <div className="min-w-0">
                          <h3
                            className={`text-[15px] font-semibold leading-5 ${
                              item.state === "upcoming" ? "text-[#7e7e7e]" : "text-black"
                            }`}
                          >
                            {item.title}
                          </h3>

                          {item.date && (
                            <p className="mt-1 text-xs leading-4 text-[#888]">{item.date}</p>
                          )}
                        </div>

                        {item.time && (
                          <span className="shrink-0 pt-0.5 text-xs leading-4 text-[#7d7d7d]">
                            {item.time}
                          </span>
                        )}
                      </div>

                      <p
                        className={`mt-2 text-sm leading-6 ${
                          item.state === "upcoming" ? "text-[#919191]" : "text-[#5f5f5f]"
                        }`}
                      >
                        {item.description}
                      </p>

                      {item.state === "current" && (
                        <div className="mt-3 inline-flex rounded-full bg-black px-3 py-1.5 text-xs font-semibold text-white">
                          Currently in progress
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-4 border border-[#e2e2e2] p-5">
              <p className="text-sm font-semibold">Need help?</p>
              <p className="mt-1 text-sm leading-6 text-[#666]">
                Contact Bantico if you want to change the request or add more details.
              </p>
              <button className="mt-4 text-sm font-semibold underline underline-offset-4">
                Contact support
              </button>
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
