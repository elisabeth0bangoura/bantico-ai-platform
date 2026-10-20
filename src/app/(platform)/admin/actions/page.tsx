"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { collection, limit, onSnapshot, query, where } from "firebase/firestore";
import { ChevronRight, ListTodo } from "lucide-react";
import { db } from "@/lib/firebaseClient";
import { useWorkspace } from "../../WorkspaceContext";
import { useViewMode } from "../../useViewMode";

type Action = {
  id: string;
  title?: string;
  taskTitle?: string;
  name?: string;
  taskName?: string;
  status?: string;
  description?: string;
  visibleToCustomer?: boolean;
  deleted?: boolean;
  archived?: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
  lastEventAt?: unknown;
};

function timestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === "number") return value < 1e10 ? value * 1000 : value;
  if (typeof value === "string") return Date.parse(value) || 0;
  if (value instanceof Date) return value.getTime();
  if (typeof value === "object") {
    const time = value as { toMillis?: () => number; seconds?: number };
    if (typeof time.toMillis === "function") return time.toMillis();
    if (typeof time.seconds === "number") return time.seconds * 1000;
  }
  return 0;
}

function actionTitle(action: Action): string {
  return action.title?.trim() || action.taskTitle?.trim() || action.name?.trim() || action.taskName?.trim() || "Untitled action";
}

function actionStatus(status: unknown): string {
  const key = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (["running", "active", "in_progress", "processing"].includes(key)) return "In progress";
  if (["paused", "pending", "draft"].includes(key)) return "Waiting to start";
  if (key === "completed") return "Completed";
  if (["failed", "error"].includes(key)) return "Needs attention";
  return key ? key.replace(/_/g, " ") : "Saved";
}

export default function ActionsPage() {
  const { organisationId, workspaceId, user, loading: workspaceLoading, isInternalAdmin } = useWorkspace();
  const { viewAsCustomer } = useViewMode();
  const customerMode = !isInternalAdmin || viewAsCustomer;
  const orgId = typeof organisationId === "string" ? organisationId : "";
  const wsId = typeof workspaceId === "string" ? workspaceId : "";

  const [actions, setActions] = useState<Action[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);

  useEffect(() => {
    setActions([]);
    setError(false);
    setLoading(true);
    if (workspaceLoading) return;
    if (!orgId || !wsId || !user?.uid) {
      setLoading(false);
      return;
    }

    const collectionRef = collection(db, "Organisation", orgId, "WorkSpace", wsId, "actions");
    // Customer mode only requests customer-visible records. Firestore Security
    // Rules must independently enforce workspace access and visibility.
    const recordsQuery = customerMode
      ? query(collectionRef, where("visibleToCustomer", "==", true), limit(100))
      : query(collectionRef, limit(100));

    return onSnapshot(recordsQuery, (snapshot) => {
      setActions(snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }) as Action)
        .filter((record) =>
          record.deleted !== true &&
          record.archived !== true &&
          !["deleted", "archived"].includes(String(record.status || "").toLowerCase()) &&
          (!customerMode || record.visibleToCustomer === true)
        )
        .sort((a, b) =>
          timestampMs(b.lastEventAt || b.updatedAt || b.createdAt) -
          timestampMs(a.lastEventAt || a.updatedAt || a.createdAt)
        ));
      setLoading(false);
    }, (err) => {
      console.error("Failed to load Actions:", err);
      setError(true);
      setLoading(false);
    });
  }, [orgId, wsId, user?.uid, customerMode, workspaceLoading]);

  return (
    <main className="min-h-screen bg-[#fafafa] px-5 pb-14 pt-9 text-[#171717] md:px-10">
      <section className="mx-auto max-w-[960px]">
        <h1 className="mb-2 text-[25px] font-semibold tracking-[-0.5px]">Actions</h1>
        <p className="mb-7 text-[14px] text-[#777]">The work we're handling for you, with updates in one place.</p>
        <div className="overflow-hidden rounded-[22px] bg-white shadow-[0_2px_12px_rgba(0,0,0,0.035)]">
          {loading ? (
            <p className="p-7 text-[13px] text-[#888]">Loading actions…</p>
          ) : error ? (
            <p role="alert" className="p-7 text-[13px] text-[#a33]">Unable to load actions. Please try again.</p>
          ) : actions.length === 0 ? (
            <div className="flex min-h-[180px] items-center justify-center" aria-label="No actions yet" />
          ) : (
            <div className="divide-y divide-[#f0f0f0]">
              {actions.map((action) => (
                <Link key={action.id} href={`/admin/actions/${encodeURIComponent(action.id)}`}
                  className="flex items-center gap-3 px-5 py-5 transition-colors hover:bg-[#f8f8f8] md:px-7">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-[#f3f3f3]">
                    <ListTodo size={17} strokeWidth={1.7} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-medium">{actionTitle(action)}</span>
                    {action.description ? <span className="mt-1 block truncate text-[12px] text-[#8a8a8a]">{action.description}</span> : null}
                  </span>
                  <span className="text-[12px] text-[#888]">{actionStatus(action.status)}</span>
                  <ChevronRight size={16} strokeWidth={1.7} className="text-[#a3a3a3]" />
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>
    </main>
  );
}
