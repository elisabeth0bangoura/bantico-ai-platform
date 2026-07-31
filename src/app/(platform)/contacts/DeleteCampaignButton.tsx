"use client";

import React from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import {
  collection,
  doc,
  getDocs,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type DocumentReference,
} from "firebase/firestore";

import { db } from "@/lib/firebaseClient";

const BRAND_RED = "#FF3B30";

type DeleteClientWorkButtonProps = {
  ownerUidForReads: string;
  projectId: string;
  clientId?: string | null;
  workId: string;
  paymentPageId?: string | null;

  clientName?: string | null;
  workName?: string | null;

  disabled?: boolean;
  className?: string;

  onDeleted?: () => void;
};

function clsx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

function cleanId(value: unknown): string {
  if (Array.isArray(value)) return cleanId(value[0]);

  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;

    return (
      cleanId(record.id) ||
      cleanId(record.workId) ||
      cleanId(record.clientId) ||
      cleanId(record.paymentPageId) ||
      cleanId(record.projectId) ||
      cleanId(record.ownerUidForReads) ||
      cleanId(record.ownerUid) ||
      cleanId(record.businessId) ||
      cleanId(record.workspaceId) ||
      ""
    );
  }

  const raw = String(value ?? "").trim();

  if (
    !raw ||
    raw === "null" ||
    raw === "undefined" ||
    raw === "[object Object]"
  ) {
    return "";
  }

  return raw;
}

function makePaymentDraftIdFromIds(clientId: string, workId: string) {
  const base = [clientId || "client", workId || "work"]
    .join("_")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120);

  return `draft_${base || Date.now()}`;
}

function hasSameRef(refs: DocumentReference[], nextRef: DocumentReference) {
  return refs.some((ref) => ref.path === nextRef.path);
}

function SoftButton({
  children,
  onClick,
  disabled = false,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={clsx(
        "select-none flex h-11 w-full items-center justify-center gap-2 rounded-full bg-black/[0.04] px-5 text-sm font-medium text-[#666666] transition-all hover:bg-black/[0.07] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60",
        className
      )}
    >
      {children}
    </button>
  );
}

function TapAgainDeleteButton({
  onComplete,
  disabled = false,
  loading = false,
}: {
  onComplete: () => void;
  disabled?: boolean;
  loading?: boolean;
}) {
  const RESET_MS = 1800;
  const REQUIRED_TAPS = 3;

  const resetTimerRef = React.useRef<number | null>(null);
  const completeTimerRef = React.useRef<number | null>(null);

  const [tapCount, setTapCount] = React.useState(1);

  const progress = Math.min((tapCount / REQUIRED_TAPS) * 100, 100);
  const rightClip = `${100 - progress}%`;

  const clearTimers = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }

    if (completeTimerRef.current) {
      window.clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
  }, []);

  const scheduleReset = React.useCallback(() => {
    if (resetTimerRef.current) {
      window.clearTimeout(resetTimerRef.current);
    }

    resetTimerRef.current = window.setTimeout(() => {
      setTapCount(1);
      resetTimerRef.current = null;
    }, RESET_MS);
  }, []);

  React.useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  React.useEffect(() => {
    if (!loading) return;
    clearTimers();
  }, [clearTimers, loading]);

  function handleClick() {
    if (disabled || loading) return;

    const nextCount = Math.min(tapCount + 1, REQUIRED_TAPS);

    setTapCount(nextCount);

    if (nextCount >= REQUIRED_TAPS) {
      clearTimers();

      completeTimerRef.current = window.setTimeout(() => {
        onComplete();
      }, 120);

      return;
    }

    scheduleReset();
  }

  const label = loading
    ? "Deleting..."
    : tapCount >= REQUIRED_TAPS - 1
      ? "Delete row"
      : "Tap again";

  return (
    <button
      type="button"
      disabled={disabled || loading}
      onClick={handleClick}
      className="relative flex h-11 w-full cursor-pointer select-none items-center justify-center overflow-hidden rounded-full bg-[#FFE9E7] px-5 text-sm font-medium text-[#D93025] transition-all active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60"
    >
      <div
        className="absolute bottom-0 left-0 top-0 rounded-full transition-[width] duration-200 ease-out"
        style={{
          width: `${progress}%`,
          background: BRAND_RED,
        }}
      />

      <span
        className="absolute inset-0 z-20 flex items-center justify-center text-white transition-[clip-path] duration-200 ease-out"
        style={{
          clipPath: `inset(0px ${rightClip} 0px 0px)`,
          WebkitClipPath: `inset(0px ${rightClip} 0px 0px)`,
        }}
      >
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {label}
      </span>

      <span className="relative z-10 flex items-center justify-center">
        {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
        {label}
      </span>
    </button>
  );
}

function DeleteClientWorkModal({
  open,
  loading,
  error,
  clientName,
  workName,
  onClose,
  onDelete,
}: {
  open: boolean;
  loading: boolean;
  error: string;
  clientName?: string | null;
  workName?: string | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;

    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollbarWidth =
      window.innerWidth - document.documentElement.clientWidth;

    setMounted(true);
    document.body.style.overflow = "hidden";

    if (scrollbarWidth > 0) {
      document.body.style.paddingRight = `${scrollbarWidth}px`;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !loading) {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      setMounted(false);
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [loading, onClose, open]);

  if (!open || !mounted) return null;

  return createPortal(
    <div className="fixed inset-0 z-[9999999]">
      <button
        type="button"
        aria-label="Close delete modal"
        disabled={loading}
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();

          if (!loading) {
            onClose();
          }
        }}
        className="absolute inset-0 h-full w-full cursor-default bg-black/15 p-0 backdrop-blur-[2px] disabled:cursor-default"
      />

      <div className="pointer-events-none absolute inset-0 overflow-y-auto">
        <div className="flex min-h-[100dvh] w-full items-center justify-center px-4 py-8">
          <div
            role="dialog"
            aria-modal="true"
            className="pointer-events-auto grid w-full max-w-[360px] gap-4 rounded-3xl bg-white shadow-[0_16px_45px_rgba(0,0,0,0.12),0_1px_3px_rgba(0,0,0,0.06)] outline-none"
            onPointerDown={(event) => {
              event.stopPropagation();
            }}
          >
            <div className="flex flex-col items-center gap-2.5 px-6 pb-0 pt-6 text-center">
              <span className="flex h-6 items-center justify-center rounded-full bg-black/[0.04] px-2 text-sm font-medium text-[#999999]">
                Delete row
              </span>

              <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                You are about to delete this work row
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                This will remove the work row from your workspace.
              </p>

              {workName || clientName ? (
                <div className="mt-1 max-w-[280px] truncate rounded-full bg-black/[0.04] px-3 py-1 text-sm font-medium text-[#666666]">
                  {[workName, clientName].filter(Boolean).join(" · ")}
                </div>
              ) : null}

              {error ? (
                <p className="mt-1 max-w-xs text-center text-[13px] font-medium text-[#D93025]">
                  {error}
                </p>
              ) : null}
            </div>

            <div className="grid grid-cols-1 gap-3 px-6 pb-6 sm:grid-cols-2">
              <SoftButton onClick={onClose} disabled={loading}>
                Cancel
              </SoftButton>

              <TapAgainDeleteButton
                onComplete={onDelete}
                disabled={loading}
                loading={loading}
              />
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export default function DeleteClientWorkButton({
  ownerUidForReads,
  projectId,
  clientId,
  workId,
  paymentPageId,
  clientName,
  workName,
  disabled = false,
  className,
  onDeleted,
}: DeleteClientWorkButtonProps) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  const resolvedOwnerUidForReads = cleanId(ownerUidForReads);
  const resolvedProjectId = cleanId(projectId);
  const resolvedClientId = cleanId(clientId);
  const resolvedWorkId = cleanId(workId);
  const resolvedPaymentPageId = cleanId(paymentPageId);

  async function getRelatedPaymentPageRefs() {
    const refs: DocumentReference[] = [];

    if (!resolvedOwnerUidForReads || !resolvedProjectId || !resolvedWorkId) {
      return refs;
    }

    const paymentPagesRef = collection(
      db,
      "businesses",
      resolvedOwnerUidForReads,
      "Projects",
      resolvedProjectId,
      "PaymentPages"
    );

    const addRef = (ref: DocumentReference) => {
      if (!hasSameRef(refs, ref)) {
        refs.push(ref);
      }
    };

    if (resolvedPaymentPageId) {
      addRef(
        doc(
          db,
          "businesses",
          resolvedOwnerUidForReads,
          "Projects",
          resolvedProjectId,
          "PaymentPages",
          resolvedPaymentPageId
        )
      );
    }

    if (resolvedClientId && resolvedWorkId) {
      addRef(
        doc(
          db,
          "businesses",
          resolvedOwnerUidForReads,
          "Projects",
          resolvedProjectId,
          "PaymentPages",
          makePaymentDraftIdFromIds(resolvedClientId, resolvedWorkId)
        )
      );
    }

    const sourceClientWorkPath = `businesses/${resolvedOwnerUidForReads}/Projects/${resolvedProjectId}/ClientWorks/${resolvedWorkId}`;
    const sourceNestedWorkPath = resolvedClientId
      ? `businesses/${resolvedOwnerUidForReads}/Projects/${resolvedProjectId}/Clients/${resolvedClientId}/Works/${resolvedWorkId}`
      : "";

    const paymentQueries = [
      query(paymentPagesRef, where("workId", "==", resolvedWorkId)),
      query(paymentPagesRef, where("clientWorkId", "==", resolvedWorkId)),
      query(
        paymentPagesRef,
        where("sourceClientWorkPath", "==", sourceClientWorkPath)
      ),
      ...(sourceNestedWorkPath
        ? [
            query(
              paymentPagesRef,
              where("sourceNestedWorkPath", "==", sourceNestedWorkPath)
            ),
          ]
        : []),
    ];

    const settled = await Promise.allSettled(
      paymentQueries.map((paymentQuery) => getDocs(paymentQuery))
    );

    for (const result of settled) {
      if (result.status !== "fulfilled") {
        console.warn("Could not query related payment pages:", result.reason);
        continue;
      }

      result.value.docs.forEach((paymentDoc) => {
        addRef(paymentDoc.ref);
      });
    }

    return refs;
  }

  async function handleConfirmDelete() {
    setError("");

    if (!resolvedOwnerUidForReads) {
      setError("No workspace selected.");
      return;
    }

    if (!resolvedProjectId) {
      setError("No project selected.");
      return;
    }

    if (!resolvedWorkId) {
      setError("No work row selected.");
      return;
    }

    try {
      setLoading(true);

      const batch = writeBatch(db);

      const deletePayload = {
        active: false,
        archived: true,
        deleted: true,
        status: "deleted",
        state: "deleted",
        workStatus: "deleted",
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const paymentDeletePayload = {
        active: false,
        archived: true,
        deleted: true,
        status: "deleted",
        paymentStatus: "deleted",
        deletedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const flatWorkRef = doc(
        db,
        "businesses",
        resolvedOwnerUidForReads,
        "Projects",
        resolvedProjectId,
        "ClientWorks",
        resolvedWorkId
      );

      batch.set(flatWorkRef, deletePayload, { merge: true });

      if (resolvedClientId) {
        const nestedWorkRef = doc(
          db,
          "businesses",
          resolvedOwnerUidForReads,
          "Projects",
          resolvedProjectId,
          "Clients",
          resolvedClientId,
          "Works",
          resolvedWorkId
        );

        batch.set(nestedWorkRef, deletePayload, { merge: true });

        const clientRef = doc(
          db,
          "businesses",
          resolvedOwnerUidForReads,
          "Projects",
          resolvedProjectId,
          "Clients",
          resolvedClientId
        );

        batch.set(
          clientRef,
          {
            active: false,
            archived: true,
            deleted: true,
            status: "deleted",
            state: "deleted",
            latestWorkStatus: "deleted",
            deletedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
      }

      const paymentPageRefs = await getRelatedPaymentPageRefs();

      paymentPageRefs.forEach((paymentPageRef) => {
        batch.set(paymentPageRef, paymentDeletePayload, { merge: true });
      });

      await batch.commit();

      setOpen(false);

      if (onDeleted) {
        onDeleted();
      }
    } catch (deleteError) {
      console.error("Failed to delete work row:", deleteError);
      setError("Could not delete this row. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled || loading}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();

          setError("");
          setOpen(true);
        }}
        className={clsx(
          "grid h-6 w-6 shrink-0 place-items-center rounded-full bg-transparent p-0 text-[18px] font-medium leading-none text-[var(--fg-2)] transition hover:bg-[var(--bg-a2)] hover:text-[var(--fg-4)] active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        aria-label="Delete row"
        title="Delete row"
      >
        ⋮
      </button>

      <DeleteClientWorkModal
        open={open}
        loading={loading}
        error={error}
        clientName={clientName}
        workName={workName}
        onClose={() => {
          if (loading) return;
          setOpen(false);
        }}
        onDelete={handleConfirmDelete}
      />
    </>
  );
}