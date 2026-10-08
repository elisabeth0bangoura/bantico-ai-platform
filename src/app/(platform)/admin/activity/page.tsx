"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import {
  formatDay,
  formatUpdated,
  useActivityData,
  type ActivityItem,
  type ActivityStatus,
} from "./useActivityData";

const filters = ["All", "Lead research", "Outbound", "Completed"] as const;
type Filter = (typeof filters)[number];

function Chevron() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="h-5 w-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d="m9 18 6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function StatusPill({ status }: { status: ActivityStatus }) {
  const styles: Record<ActivityStatus, string> = {
    "In progress": "bg-[#fff7e8] text-[#8a5600]",
    Paused: "bg-[#f1f1f1] text-[#5f5f5f]",
    Running: "bg-[#eef4ff] text-[#1f5fbf]",
    Completed: "bg-[#ecf8f1] text-[#087a4b]",
    "Needs attention": "bg-[#fff0f0] text-[#b42318]",
  };

  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${styles[status]}`}>
      {status}
    </span>
  );
}

export default function ActivityPage() {
  const data = useActivityData();
  const [filter, setFilter] = useState<Filter>("All");
  const { organisationId, workspaceId } = useWorkspace();
  const [manualActivityStatuses, setManualActivityStatuses] = useState<
    Record<string, { status: string; note: string; updatedAtMs: number }>
  >({});

  useEffect(() => {
    setManualActivityStatuses({});
    if (!organisationId || !workspaceId) return;
    return onSnapshot(
      doc(db, "Organisation", organisationId, "WorkSpace", workspaceId),
      (snapshot) => {
        const value = snapshot.data()?.manualActivityStatuses;
        if (!value || typeof value !== "object") {
          setManualActivityStatuses({});
          return;
        }
        const next: Record<string, { status: string; note: string; updatedAtMs: number }> = {};
        for (const [activityId, entry] of Object.entries(value as Record<string, unknown>)) {
          if (!entry || typeof entry !== "object") continue;
          const record = entry as Record<string, unknown>;
          const updatedAt = record.updatedAt as { toMillis?: () => number } | undefined;
          if (typeof record.status !== "string") continue;
          next[activityId] = {
            status: record.status,
            note: typeof record.note === "string" ? record.note : "",
            updatedAtMs: typeof updatedAt?.toMillis === "function" ? updatedAt.toMillis() : 0,
          };
        }
        setManualActivityStatuses(next);
      },
      () => setManualActivityStatuses({}),
    );
  }, [organisationId, workspaceId]);

  const visible = data.items.filter((item) =>
    filter === "All"
      ? true
      : filter === "Completed"
        ? item.status === "Completed"
        : item.category === filter,
  );

  const grouped = visible.reduce<Record<string, ActivityItem[]>>((acc, item) => {
    (acc[formatDay(item.updatedAtMs) || "Earlier"] ??= []).push(item);
    return acc;
  }, {});

  // Prefer the running item; otherwise fall back to the latest one so the
  // buttons to the details page are always there.
  const current =
    data.items.find((i) => i.status === "In progress" || i.status === "Running") ||
    data.items[0];

  return (
    <main className="min-h-screen bg-white text-[#111]">
      <div className="min-h-screen">
        {/* Main activity area */}
        <section className="min-w-0 bg-white px-8 py-10 lg:px-12 xl:mr-[32vw] xl:px-14">
          <div className="mx-auto w-full max-w-[900px]">
            <div className="mb-8">
              <h1 className="text-[34px] font-semibold tracking-[-0.03em]">Activity</h1>
              <p className="mt-2 text-[15px] text-[#5f6368]">
                See what Bantico is working on, what&apos;s finished, and what happens next.
              </p>
            </div>

            <div className="mb-8 flex items-center justify-between rounded-[14px] bg-[#eef3ff] px-5 py-4">
              <div className="flex items-start gap-3">
                <div className="mt-0.5 flex h-7 w-7 items-center justify-center rounded-full bg-black text-sm font-semibold text-white">
                  i
                </div>

                <div>
                  <p className="text-sm font-semibold">
                    {data.loading
                      ? "Loading your activity…"
                      : data.summary.activeWork
                        ? "Your outbound is active"
                        : "Nothing running right now"}
                  </p>
                  <p className="mt-0.5 text-sm text-[#4d5561]">
                    {data.error
                      ? data.error
                      : data.summary.activeWork
                        ? `Bantico is currently working on ${data.summary.activeWork} item${data.summary.activeWork === 1 ? "" : "s"} for you.`
                        : "Bantico will show new work here as soon as it starts."}
                  </p>
                </div>
              </div>

              {current ? (
                <Link
                  href={`/admin/activity/${current.id}`}
                  className="shrink-0 rounded-full bg-[#dfe8fb] px-4 py-2 text-sm font-semibold hover:bg-[#d3def5]"
                >
                  {current.status === "In progress" || current.status === "Running"
                    ? "View current work"
                    : "View details"}
                </Link>
              ) : null}
            </div>

            <div className="mb-8 flex flex-wrap gap-2">
              {filters.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setFilter(option)}
                  className={
                    option === filter
                      ? "rounded-full bg-black px-4 py-2 text-sm font-semibold text-white"
                      : "rounded-full border border-[#dedede] bg-white px-4 py-2 text-sm font-medium text-[#343434] hover:bg-[#f7f7f7]"
                  }
                >
                  {option}
                </button>
              ))}
            </div>

            {!data.loading && !visible.length ? (
              <p className="border-y border-[#e6e6e6] py-10 text-center text-sm text-[#7a7a7a]">
                Nothing here yet.
              </p>
            ) : null}

            <div className="space-y-9">
              {Object.entries(grouped).map(([date, items]) => (
                <section key={date}>
                  <h2 className="mb-3 text-[15px] font-semibold">{date}</h2>

                  <div className="border-y border-[#e6e6e6]">
                    {items.map((item, index) => (
                      <Link
                        href={`/admin/activity/${item.id}`}
                        key={item.id}
                        className={`group grid grid-cols-[1fr_auto] gap-6 py-6 ${
                          index !== items.length - 1 ? "border-b border-[#ececec]" : ""
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="mb-2 flex flex-wrap items-center gap-2.5">
                            <span className="text-xs font-medium uppercase tracking-[0.08em] text-[#6c6c6c]">
                              {item.category}
                            </span>
                            <StatusPill status={item.status} />
                          </div>

                          <h3 className="text-[18px] font-semibold tracking-[-0.01em]">
                            {item.title}
                          </h3>

                          <p className="mt-1 text-sm text-[#6b6b6b]">{item.owner}</p>

                          <p className="mt-4 max-w-2xl text-[15px] leading-6 text-[#333]">
                            {item.summary}
                          </p>
                          {manualActivityStatuses[item.id] ? (
                            <div className="mt-3 rounded-lg bg-[#f5f5f5] p-3 text-sm">
                              <p className="font-semibold text-black">
                                Team status: {manualActivityStatuses[item.id].status}
                              </p>
                              {manualActivityStatuses[item.id].note ? (
                                <p className="mt-1 whitespace-pre-wrap leading-5 text-[#555]">
                                  {manualActivityStatuses[item.id].note}
                                </p>
                              ) : null}
                              {manualActivityStatuses[item.id].updatedAtMs ? (
                                <p className="mt-1 text-xs text-[#999]">
                                  Updated {formatUpdated(manualActivityStatuses[item.id].updatedAtMs)}
                                </p>
                              ) : null}
                            </div>
                          ) : null}

                          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                            <span className="font-semibold">{item.primaryMetric}</span>

                            {item.secondaryMetric && (
                              <span className="text-[#6f6f6f]">{item.secondaryMetric}</span>
                            )}

                            {item.updatedAtMs ? (
                              <span className="text-[#9a9a9a]">Updated {formatUpdated(item.updatedAtMs)}</span>
                            ) : null}
                          </div>
                        </div>

                        <div className="flex items-center text-[#b8b8b8] transition group-hover:translate-x-0.5 group-hover:text-black">
                          <Chevron />
                        </div>
                      </Link>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
        </section>

        {/* Full-width right-side panel */}
        <aside className="border-l border-[#e7e7e7] bg-[#f6f6f6] px-10 py-10 xl:fixed xl:inset-y-0 xl:right-0 xl:w-[32vw] xl:overflow-y-auto">
          <div>
            <h2 className="text-[24px] font-semibold tracking-[-0.025em]">Summary</h2>

            <dl className="mt-7 space-y-5 text-[15px]">
              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Active work</dt>
                <dd className="font-medium text-black">{data.loading ? "–" : data.summary.activeWork.toLocaleString("en-US")}</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Leads in list</dt>
                <dd className="font-medium text-black">{data.loading ? "–" : data.summary.found.toLocaleString("en-US")}</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Messages sent</dt>
                <dd className="font-medium text-black">{data.loading ? "–" : data.summary.sent.toLocaleString("en-US")}</dd>
              </div>

              <div className="flex items-center justify-between gap-6">
                <dt className="text-[#606060]">Replies</dt>
                <dd className="font-medium text-black">{data.loading ? "–" : data.summary.replies.toLocaleString("en-US")}</dd>
              </div>
            </dl>

            <div className="my-8 h-px bg-[#dddddd]" />

            <p className="text-sm font-semibold">
              {current && (current.status === "In progress" || current.status === "Running")
                ? "Currently running"
                : "Latest work"}
            </p>

            {current ? (
              <>
                <div className="mt-4">
                  <p className="text-[15px] font-semibold text-black">{current.category}</p>
                  <p className="mt-1 text-sm leading-6 text-[#656565]">{current.title}</p>
                  <p className="mt-3 text-sm leading-6 text-[#656565]">
                    {current.primaryMetric}
                    {current.secondaryMetric ? ` · ${current.secondaryMetric}` : ""}. {current.summary}
                  </p>
                </div>

                <Link
                  href={`/admin/activity/${current.id}`}
                  className="mt-6 inline-flex rounded-full bg-[#e7e7e7] px-4 py-2.5 text-sm font-semibold hover:bg-[#dddddd]"
                >
                  View details
                </Link>
              </>
            ) : (
              <p className="mt-3 text-sm leading-6 text-[#656565]">
                {data.loading ? "Loading…" : "Nothing is running right now."}
              </p>
            )}

            <div className="my-8 h-px bg-[#dddddd]" />

            <div>
              <p className="text-sm font-semibold">Latest update</p>
              <p className="mt-2 text-sm leading-6 text-[#656565]">
                {data.latestUpdate || (data.loading ? "Loading…" : "No updates yet.")}
              </p>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
}