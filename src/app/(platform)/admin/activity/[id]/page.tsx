"use client";

import Link from "next/link";
import { useState } from "react";
import { useParams } from "next/navigation";
import { addDoc, collection, doc, serverTimestamp, updateDoc } from "firebase/firestore";
import { auth, db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";
import { useViewMode } from "../../../useViewMode";
import {
  formatDate,
  formatTime,
  useActivityData,
  type ActivityId,
  type StageKey,
  type TimelineState,
} from "../useActivityData";

const STATUS_STYLES: Record<string, string> = {
  "In progress": "bg-[#fff7e8] text-[#8a5600]",
  Running: "bg-[#eef4ff] text-[#1f5fbf]",
  Paused: "bg-[#f1f1f1] text-[#5f5f5f]",
  Completed: "bg-[#ecf8f1] text-[#087a4b]",
  "Needs attention": "bg-[#fff0f0] text-[#b42318]",
};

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
  const [reviewState, setReviewState] = useState<"" | "saving" | "saved" | "error">("");
  const params = useParams<{ id: string }>();
  const id = (Array.isArray(params?.id) ? params.id[0] : params?.id) as ActivityId;
  const { organisationId, workspaceId } = useWorkspace();
  const data = useActivityData();
  const item = data.items.find((i) => i.id === id);
  const timeline = data.timelines[id] || [];
  const details = data.details[id] || [];

  const { showAdminTools } = useViewMode();
  const [stageBusy, setStageBusy] = useState("");

  // Admin only: mark a progress stage as done (or undo it).
  const setStageDone = async (key: StageKey, done: boolean) => {
    if (!organisationId || !workspaceId || stageBusy) return;
    setStageBusy(key);
    try {
      await updateDoc(doc(db, "Organisation", organisationId, "WorkSpace", workspaceId), {
        [`researchStages.${key}`]: done ? serverTimestamp() : null,
      });
    } finally {
      setStageBusy("");
    }
  };

  const submitReview = async () => {
    if (!rating || !organisationId || !workspaceId) return;
    setReviewState("saving");
    try {
      await addDoc(
        collection(db, "Organisation", organisationId, "WorkSpace", workspaceId, "ActivityReviews"),
        {
          activityId: id,
          rating,
          feedback: feedback.trim(),
          uid: auth.currentUser?.uid || null,
          createdAt: serverTimestamp(),
        },
      );
      setReviewState("saved");
    } catch {
      setReviewState("error");
    }
  };

  if (!data.loading && !item) {
    return (
      <main className="min-h-screen bg-white px-8 py-8 text-[#111]">
        <Link href="/admin/activity" className="text-sm font-medium text-[#5f5f5f] hover:text-black">
          ← Activity
        </Link>
        <p className="mt-10 text-sm text-[#6b6b6b]">This activity doesn&apos;t exist or hasn&apos;t started yet.</p>
      </main>
    );
  }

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
                  {item?.category || "Loading…"}
                </p>

                {item ? (
                  <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLES[item.status]}`}>
                    {item.status}
                  </span>
                ) : null}
              </div>

              <h1 className="mt-3 text-[36px] font-semibold tracking-[-0.035em]">
                {item?.title || data.title}
              </h1>

              {item?.startedAtMs ? (
                <p className="mt-2 text-[15px] text-[#666]">Started {formatDate(item.startedAtMs)}</p>
              ) : null}
              {item?.updatedAtMs ? (
                <p className="mt-1 text-sm text-[#8a8a8a]">
                  Last updated {formatDate(item.updatedAtMs)} · {formatTime(item.updatedAtMs)}
                </p>
              ) : null}
            </div>

            <section className="border-b border-[#e5e5e5] py-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Request</h2>

              <p className="mt-4 max-w-3xl text-[15px] leading-7 text-[#363636]">
                {data.loading ? "Loading…" : data.requestText}
              </p>
            </section>

            <section className="border-b border-[#e5e5e5] py-8">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Work details</h2>

              <div className="mt-6 space-y-5">
                {details.map((detail) => (
                  <div key={detail.icon} className="flex items-center gap-4">
                    <SmallIcon type={detail.icon} />
                    <div>
                      <p className="text-sm font-semibold">{detail.label}</p>
                      <p className="mt-0.5 text-sm text-[#666]">{detail.note}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-7 flex flex-wrap gap-2.5">
                <Link
                  href="/admin/view-leads"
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
                <button
                  type="button"
                  onClick={() => void submitReview()}
                  disabled={!rating || reviewState === "saving" || reviewState === "saved"}
                  className="rounded-full bg-black px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#222] disabled:opacity-40"
                >
                  {reviewState === "saving" ? "Sending…" : reviewState === "saved" ? "Thanks for your review" : "Submit review"}
                </button>
                {reviewState === "error" ? (
                  <p className="mt-2 text-sm text-[#b42318]">Couldn&apos;t send your review. Please try again.</p>
                ) : null}
              </div>
            </section>
          </section>

          <aside className="xl:sticky xl:top-8 xl:h-fit">
            <div className="bg-[#f7f7f7] p-7">
              <h2 className="text-[22px] font-semibold tracking-[-0.02em]">Progress</h2>
              {item?.updatedAtMs ? (
                <p className="mt-1 text-sm text-[#6b6b6b]">{formatDate(item.updatedAtMs)}</p>
              ) : null}

              <div className="relative mt-8">
                {/* One continuous track keeps every marker perfectly aligned */}
                <div className="absolute bottom-2 left-[7px] top-2 w-px bg-[#cfcfcf]" />

                {timeline.map((step) => (
                  <div
                    key={step.title}
                    className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-4 pb-10 last:pb-0"
                  >
                    <div className="relative z-10 flex w-4 justify-center pt-[5px]">
                      <Dot state={step.state} />
                    </div>

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                        <div className="min-w-0">
                          <h3
                            className={`text-[15px] font-semibold leading-5 ${
                              step.state === "upcoming" ? "text-[#7e7e7e]" : "text-black"
                            }`}
                          >
                            {step.title}
                          </h3>

                          {step.atMs ? (
                            <p className="mt-1 text-xs leading-4 text-[#888]">{formatDate(step.atMs)}</p>
                          ) : null}
                        </div>

                        {step.atMs ? (
                          <span className="shrink-0 pt-0.5 text-xs leading-4 text-[#7d7d7d]">
                            {formatTime(step.atMs)}
                          </span>
                        ) : null}
                      </div>

                      <p
                        className={`mt-2 text-sm leading-6 ${
                          step.state === "upcoming" ? "text-[#919191]" : "text-[#5f5f5f]"
                        }`}
                      >
                        {step.description}
                      </p>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        {step.state === "current" ? (
                          <div className="inline-flex rounded-full bg-black px-3 py-1.5 text-xs font-semibold text-white">
                            Currently in progress
                          </div>
                        ) : null}

                        {showAdminTools && step.stageKey ? (
                          step.state === "done" ? (
                            <button
                              type="button"
                              disabled={Boolean(stageBusy)}
                              onClick={() => void setStageDone(step.stageKey as StageKey, false)}
                              className="rounded-full px-2 py-1 text-xs font-medium text-[#8a8a8a] hover:text-black disabled:opacity-40"
                            >
                              Undo
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={Boolean(stageBusy)}
                              onClick={() => void setStageDone(step.stageKey as StageKey, true)}
                              className="rounded-full border border-[#cfcfcf] bg-white px-3 py-1.5 text-xs font-semibold hover:border-black disabled:opacity-40"
                            >
                              {stageBusy === step.stageKey
                                ? "Saving…"
                                : step.stageKey === "approval"
                                  ? "Mark approved"
                                  : "Mark done"}
                            </button>
                          )
                        ) : null}
                      </div>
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