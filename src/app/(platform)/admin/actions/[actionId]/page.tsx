"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { collection, doc, onSnapshot, query, where } from "firebase/firestore";
import { ArrowLeft, ArrowUpRight, Bot, CheckCircle2, Clock3, ExternalLink, ListTodo, MessageSquare, XCircle } from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../../WorkspaceContext";
import { useViewMode } from "../../../useViewMode";

type ActionRecord = {
  id: string;
  title?: string;
  description?: string;
  agentId?: string;
  agentType?: string;
  status?: string;
  sources?: string[];
  visibleToCustomer?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
};

type ActionEvent = {
  id: string;
  type?: string;
  title?: string;
  message?: string;
  text?: string;
  body?: string;
  url?: string;
  sourceUrl?: string;
  postTitle?: string;
  excerpt?: string;
  subreddit?: string;
  authorUsername?: string;
  platform?: string;
  reviewStatus?: string;
  visibleToCustomer?: boolean;
  createdAt?: unknown;
  occurredAt?: unknown;
};

function asText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function timestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e10 ? value * 1000 : value;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "string") return Date.parse(value) || 0;
  if (typeof value === "object") {
    const date = value as { toMillis?: () => number; seconds?: number; _seconds?: number };
    if (typeof date.toMillis === "function") return date.toMillis();
    if (typeof date.seconds === "number") return date.seconds * 1000;
    if (typeof date._seconds === "number") return date._seconds * 1000;
  }
  return 0;
}

function showDate(value: unknown): string {
  const ms = timestampMs(value);
  if (!ms) return "Just now";
  return new Intl.DateTimeFormat("en", { dateStyle: "medium", timeStyle: "short" }).format(new Date(ms));
}

function safeHttpUrl(value: unknown): string {
  const candidate = asText(value);
  if (!candidate) return "";
  try {
    const parsed = new URL(candidate);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
  } catch {
    return "";
  }
}

const TYPE_TITLES: Record<string, string> = {
  signals: "Find opportunities",
  competitors: "Find competitor opportunities",
  brandmentions: "Track my brand",
  keywords: "Track keywords",
};

const STATUS_LABELS: Record<string, string> = {
  paused: "Waiting to start",
  pending: "Waiting to start",
  active: "In progress",
  running: "In progress",
  in_progress: "In progress",
  processing: "In progress",
  completed: "Completed",
  failed: "Needs attention",
  error: "Needs attention",
};

export default function ActionDetailPage() {
  const params = useParams<{ actionId: string }>();
  const actionId = Array.isArray(params?.actionId) ? params.actionId[0] : params?.actionId || "";
  const { organisationId, workspaceId, user, loading: workspaceLoading, isInternalAdmin } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const customerMode = !isInternalAdmin || viewAsCustomer;
  const orgId = asText(organisationId);
  const wsId = asText(workspaceId);

  const [action, setAction] = useState<ActionRecord | null>(null);
  const [events, setEvents] = useState<ActionEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [error, setError] = useState("");
  const [eventsError, setEventsError] = useState("");

  useEffect(() => {
    setAction(null);
    setEvents([]);
    setError("");
    setEventsError("");
    setLoading(true);
    setEventsLoading(true);
    if (workspaceLoading || !user?.uid || !orgId || !wsId || !actionId) return;

    const actionRef = doc(db, "Organisation", orgId, "WorkSpace", wsId, "actions", actionId);
    let offEvents: (() => void) | undefined;

    const offAction = onSnapshot(actionRef, (snapshot) => {
      if (!snapshot.exists()) {
        offEvents?.();
        offEvents = undefined;
        setAction(null);
        setLoading(false);
        setError("This Action doesn't exist in the selected workspace.");
        return;
      }
      const record = { ...(snapshot.data() as Omit<ActionRecord, "id">), id: snapshot.id };
      if (customerMode && record.visibleToCustomer !== true) {
        offEvents?.();
        offEvents = undefined;
        setAction(null);
        setLoading(false);
        setError("This Action isn't available in the customer portal.");
        return;
      }
      setAction(record);
      setError("");
      setLoading(false);

      if (!offEvents) {
        // Never load internal-only event documents in customer mode.
        // Firestore Security Rules must enforce the same restriction.
        const eventsCollection = collection(actionRef, "events");
        const eventsQuery = customerMode
          ? query(eventsCollection, where("visibleToCustomer", "==", true))
          : eventsCollection;
        offEvents = onSnapshot(eventsQuery, (eventSnapshot) => {
          const data = eventSnapshot.docs.map((entry) => ({
            ...(entry.data() as Omit<ActionEvent, "id">),
            id: entry.id,
          }));
          setEvents(data.filter((item) => item.reviewStatus !== "excluded")
            .sort((a, b) => timestampMs(a.createdAt || a.occurredAt) - timestampMs(b.createdAt || b.occurredAt)));
          setEventsLoading(false);
          setEventsError("");
        }, (eventError) => {
          console.error("[Bantico Actions] Unable to read events:", eventError);
          setEventsError("Activity isn't available right now.");
          setEventsLoading(false);
        });
      }
    }, (actionError) => {
      console.error("[Bantico Actions] Unable to open action:", actionError);
      offEvents?.();
      offEvents = undefined;
      setAction(null);
      setError("Unable to load this Action. Check your workspace access and try again.");
      setLoading(false);
    });

    return () => {
      offAction();
      offEvents?.();
    };
  }, [orgId, wsId, actionId, user?.uid, workspaceLoading, customerMode]);

  const statusKey = asText(action?.status).toLowerCase().replace(/\W+/g, "_");
  const statusLabel = STATUS_LABELS[statusKey] || (action?.status || "Saved");
  const isRunning = ["active", "running", "in_progress", "processing"].includes(statusKey);
  const isComplete = statusKey === "completed";
  const isError = ["failed", "error"].includes(statusKey);
  const sources = useMemo(() => (Array.isArray(action?.sources) ? action.sources.filter((item): item is string => typeof item === "string") : []), [action?.sources]);

  return (
    <main className="min-h-screen bg-[#fafafa] px-5 pb-16 pt-9 text-[#181818] md:px-10">
      <div className="mx-auto w-full max-w-[960px]">
        <Link href="/admin/actions" className="mb-7 inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-[13px] font-medium shadow-sm hover:bg-[#f0f0f0]">
          <ArrowLeft size={14} /> All Actions
        </Link>

        {loading ? (
          <div className="rounded-[24px] bg-white p-8 text-[14px] text-[#777] shadow-sm">Loading Action…</div>
        ) : error || !action ? (
          <div className="rounded-[24px] bg-white p-8 shadow-sm">
            <h1 className="mb-2 text-[20px] font-semibold">Action unavailable</h1>
            <p className="text-[14px] text-[#777]">{error || "This Action could not be loaded."}</p>
          </div>
        ) : (
          <>
            <section className="mb-5 rounded-[24px] bg-white p-6 shadow-[0_2px_12px_rgba(0,0,0,0.035)] md:p-8">
              <div className="mb-4 flex items-start justify-between gap-4">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f2f1f4]"><ListTodo size={18} /></span>
                <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium ${isRunning ? "bg-[#eaf5ee] text-[#287b45]" : isComplete ? "bg-[#eff7ef] text-[#23723c]" : isError ? "bg-[#fff0ee] text-[#b44134]" : "bg-[#f3f3f3] text-[#696969]"}`}>
                  {isRunning ? <Clock3 size={13} /> : isComplete ? <CheckCircle2 size={13} /> : isError ? <XCircle size={13} /> : <Clock3 size={13} />}
                  {statusLabel}
                </span>
              </div>
              <h1 className="text-[24px] font-semibold leading-snug tracking-[-0.5px] md:text-[28px]">{action.title || "Untitled Action"}</h1>
              {action.description ? <p className="mt-2 max-w-[750px] text-[14px] leading-6 text-[#727272]">{action.description}</p> : null}
              <div className="mt-5 flex flex-wrap items-center gap-2 text-[12px] text-[#777]">
                <span>{TYPE_TITLES[asText(action.agentType)] || "Work"}</span>
                <span aria-hidden="true">·</span>
                <span>Created {showDate(action.createdAt)}</span>
                {sources.map((source) => <span key={source} className="rounded-full bg-[#f4f4f4] px-2.5 py-1 capitalize text-[#555]">{source === "x" ? "X" : source}</span>)}
              </div>
              {!customerMode && action.agentId ? (
                <Link className="mt-5 inline-flex items-center gap-1.5 text-[13px] font-medium text-[#4d39a9] hover:underline" href={`/admin/agents/view?id=${encodeURIComponent(action.agentId)}`}>
                  Manage agent <ArrowUpRight size={14} />
                </Link>
              ) : null}
            </section>

            <section className="min-h-[360px] rounded-[24px] bg-white px-6 pb-9 pt-7 shadow-[0_2px_12px_rgba(0,0,0,0.035)] md:px-8">
              <div className="mb-7 flex items-center gap-2">
                <MessageSquare size={18} strokeWidth={1.8} />
                <h2 className="text-[17px] font-semibold">Activity</h2>
                <span className="rounded-full bg-[#f5f5f5] px-2 py-0.5 text-[12px] text-[#777]">{events.length}</span>
              </div>
              {eventsError ? (
                <p role="alert" className="text-[13px] text-[#ab3c35]">{eventsError}</p>
              ) : eventsLoading ? (
                <p className="text-[13px] text-[#929292]">Loading activity…</p>
              ) : events.length === 0 ? (
                <p className="text-[13px] text-[#929292]">No activity has been recorded yet.</p>
              ) : (
                <div className="space-y-6">
                  {events.map((event) => {
                    const link = safeHttpUrl(event.url || event.sourceUrl);
                    return (
                      <article key={event.id} className="flex items-start gap-3">
                        <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#f3effa] text-[#745da1]"><Bot size={17} strokeWidth={1.7} /></span>
                        <div className="min-w-0 flex-1 rounded-2xl bg-[#f8f8f8] px-4 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <h3 className="text-[13px] font-semibold">{event.title || (event.type === "created" ? "Work saved" : "Work update")}</h3>
                            <span className="text-[11px] text-[#949494]">{showDate(event.createdAt || event.occurredAt)}</span>
                          </div>
                          {event.type === "finding" ? (
                            <>
                              {event.postTitle ? <p className="mt-1 break-words text-[14px] font-semibold leading-6 text-[#202020]">{event.postTitle}</p> : null}
                              {event.subreddit || event.authorUsername ? <p className="mt-0.5 text-[12px] text-[#888]">{event.subreddit ? `r/${event.subreddit}` : "Reddit"}{event.authorUsername ? ` · u/${event.authorUsername}` : ""}</p> : null}
                              {event.excerpt ? <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-6 text-[#555]">{event.excerpt}</p> : !event.postTitle ? <p className="mt-1 text-[13px] leading-6 text-[#555]">{event.message || "Reddit post found."}</p> : null}
                              <p className="mt-2 text-[11px] text-[#888]">Potential match · Not approved for outreach</p>
                            </>
                          ) : (
                            <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-6 text-[#555]">{event.message || event.text || event.body || "An activity update was recorded."}</p>
                          )}
                          {link ? (
                            <a href={link} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex max-w-full items-center gap-1.5 truncate text-[12px] font-medium text-[#6150a7] hover:underline">
                              Open Reddit post <ExternalLink size={12} />
                            </a>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </main>
  );
}
