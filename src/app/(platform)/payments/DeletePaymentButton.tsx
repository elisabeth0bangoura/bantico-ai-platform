"use client";

import React from "react";
import { createPortal } from "react-dom";
import { EllipsisVertical, Loader2 } from "lucide-react";

import { auth } from "@/lib/firebaseClient";

const BRAND_RED = "#FF3B30";

const DELETE_PAYMENT_LINK_URL =
  process.env.NEXT_PUBLIC_DELETE_PAYMENT_LINK_URL ||
  "https://deletepaymentlink-snzoakuexq-uc.a.run.app";

type DeletePaymentButtonProps = {
  ownerUidForReads: string;
  projectId: string;
  clientId?: string | null;
  workId?: string | null;
  paymentPageId?: string | null;
  stripePaymentLinkId?: string | null;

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
      cleanId(record.stripePaymentLinkId) ||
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

async function postDeletePaymentLink(body: {
  ownerUidForReads: string;
  projectId: string;
  paymentPageId: string;
  stripePaymentLinkId?: string;
  clientId?: string;
  workId?: string;
}) {
  const user = auth.currentUser;

  if (!user) {
    throw new Error("Please sign in again before deleting this payment link.");
  }

  const idToken = await user.getIdToken();

  const response = await fetch(DELETE_PAYMENT_LINK_URL, {
    method: "POST",
    mode: "cors",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify(body),
  });

  const rawText = await response.text();
  let data: any = null;

  try {
    data = rawText ? JSON.parse(rawText) : null;
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new Error(
      data?.error || data?.message || rawText || "Could not delete this payment link."
    );
  }

  return data;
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
      ? "Delete payment"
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

function DeletePaymentModal({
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
                Delete payment
              </span>

              <h2 className="text-center text-xl font-medium leading-tight text-[#181925]">
                You are about to delete this payment link
              </h2>

              <p className="max-w-xs text-center text-[15px] leading-snug text-[#666666]">
                <strong className="font-medium text-[#181925]">
                  This action cannot be undone.
                </strong>{" "}
                This will remove the payment link from Bantico and deactivate it in Stripe.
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

export default function DeletePaymentButton({
  ownerUidForReads,
  projectId,
  clientId,
  workId,
  paymentPageId,
  stripePaymentLinkId,
  clientName,
  workName,
  disabled = false,
  className,
  onDeleted,
}: DeletePaymentButtonProps) {
  const [open, setOpen] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  const resolvedOwnerUidForReads = cleanId(ownerUidForReads);
  const resolvedProjectId = cleanId(projectId);
  const resolvedClientId = cleanId(clientId);
  const resolvedWorkId = cleanId(workId);
  const resolvedPaymentPageId = cleanId(paymentPageId);
  const resolvedStripePaymentLinkId = cleanId(stripePaymentLinkId);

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

    if (!resolvedPaymentPageId) {
      setError("No payment link selected.");
      return;
    }

    try {
      setLoading(true);

      await postDeletePaymentLink({
        ownerUidForReads: resolvedOwnerUidForReads,
        projectId: resolvedProjectId,
        paymentPageId: resolvedPaymentPageId,
        stripePaymentLinkId: resolvedStripePaymentLinkId || undefined,
        clientId: resolvedClientId || undefined,
        workId: resolvedWorkId || undefined,
      });

      setOpen(false);

      if (onDeleted) {
        onDeleted();
      }
    } catch (deleteError) {
      console.error("Failed to delete payment link:", deleteError);
      setError(
        deleteError instanceof Error
          ? deleteError.message
          : "Could not delete this payment link. Please try again."
      );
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
          "grid h-8 w-8 shrink-0 place-items-center rounded-full bg-zinc-100 p-0 text-zinc-500 transition hover:bg-zinc-200 hover:text-zinc-700 active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        aria-label="Delete payment link"
        title="Delete payment link"
      >
        <EllipsisVertical className="h-4 w-4" strokeWidth={2} />
      </button>

      <DeletePaymentModal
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
